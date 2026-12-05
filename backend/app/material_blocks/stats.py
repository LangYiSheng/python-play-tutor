"""Aggregate real classroom attempts, including those referring to retired content."""

from collections import defaultdict
from dataclasses import dataclass, field

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import load_only

from app.course_content.reports import formal_students
from app.models import Classroom, KnowledgePoint, Membership, Question

from .models import MaterialExerciseAttempt as Attempt
from .service import Catalog


class Accuracy(BaseModel):
    attempt_students: int
    first_attempts: int
    first_wrong_count: int
    first_accuracy: float | None
    first_error_rate: float | None
    total_attempts: int
    retry_count: int
    latest_accuracy: float | None


class PointStats(Accuracy):
    knowledge_point_id: int | None
    knowledge_point_title: str | None
    pages: list[int]
    review_page_no: int | None
    after_page_no: int


class QuestionStats(Accuracy):
    inserted_page_id: int | None
    inserted_page_title: str
    after_page_no: int
    review_page_no: int | None
    knowledge_point_id: int | None
    knowledge_point_title: str | None
    question_id: str
    question_title: str
    question_kind: str
    first_correct_count: int
    latest_correct_count: int


class PointResult(PointStats):
    wrong_attempts: int


class Summary(BaseModel):
    inserted_page_count: int
    question_count: int
    participating_students: int
    total_students: int
    total_attempts: int
    first_attempt_count: int
    first_attempt_correct_rate: float | None
    latest_correct_rate: float | None


class Report(BaseModel):
    classroom_id: int
    classroom_name: str
    classroom_status: str
    material_id: int
    material_title: str
    summary: Summary
    knowledge_points: list[PointResult]
    questions: list[QuestionStats]


@dataclass
class Measures:
    users: set[int] = field(default_factory=set)
    latest: dict[tuple[int, int | None, str], tuple[int, bool]] = field(default_factory=dict)
    total: int = 0
    first: int = 0
    first_correct: int = 0
    wrong: int = 0

    def add(self, attempt: Attempt, page_id: int | None) -> None:
        self.users.add(attempt.user_id)
        key = (attempt.user_id, page_id, attempt.question_id)
        self.latest[key] = max(self.latest.get(key, (0, False)), (attempt.attempt_no, attempt.is_correct))
        self.total += 1
        self.first += int(attempt.is_first_attempt)
        self.first_correct += int(attempt.is_first_attempt and attempt.is_correct)
        self.wrong += int(not attempt.is_correct)

    @property
    def latest_correct(self) -> int:
        return sum(correct for _, correct in self.latest.values())

    def accuracy(self) -> Accuracy:
        return Accuracy(
            attempt_students=len(self.users),
            first_attempts=self.first,
            first_wrong_count=self.first - self.first_correct,
            first_accuracy=ratio(self.first_correct, self.first),
            first_error_rate=ratio(self.first - self.first_correct, self.first),
            total_attempts=self.total,
            retry_count=self.total - self.first,
            latest_accuracy=ratio(self.latest_correct, len(self.latest)),
        )


def ratio(n: int, total: int) -> float | None:
    return round(n / total, 4) if total else None


def report(cat: Catalog, classroom: Classroom, chapter_id: int) -> Report:
    students = formal_students()
    roster = set(cat.db.scalars(select(Membership.user_id).where(Membership.classroom_id == classroom.id, Membership.user_id.in_(students))))
    rows = cat.db.scalars(
        select(Attempt)
        .where(Attempt.chapter_id == chapter_id, Attempt.classroom_id == classroom.id, Attempt.material_id == cat.material.id, Attempt.user_id.in_(students))
        .options(
            load_only(
                Attempt.user_id,
                Attempt.inserted_page_id,
                Attempt.after_page_no,
                Attempt.knowledge_point_id,
                Attempt.question_id,
                Attempt.attempt_no,
                Attempt.is_first_attempt,
                Attempt.is_correct,
                Attempt.receipt,
            )
        )
    )
    pages = {p.id: p for p in cat.pages() if p.block_type == "exercise"}
    segments = {s.knowledge_point_id: s for s in cat.segments}
    overall = Measures()
    per_question: dict[tuple[int | None, str], Measures] = defaultdict(Measures)
    per_point: dict[int | None, Measures] = defaultdict(Measures)
    anchors: dict[int | None, set[int]] = defaultdict(set)
    review_pages: dict[int | None, set[int]] = defaultdict(set)
    # Keep enough placement information to display rows after the teacher removes a page.
    placements: dict[tuple[int | None, str], tuple[int, int | None, int | None]] = {}
    names = {kid: point.title for kid, point in cat.points.items()}
    for p in pages.values():
        per_point.setdefault(p.knowledge_point_id, Measures())
        anchors[p.knowledge_point_id].add(p.after_page_no)
        if p.review_page_no is not None:
            review_pages[p.knowledge_point_id].add(p.review_page_no)
        for qid in p.config.get("question_ids", []):
            placements[p.id, qid] = (p.after_page_no, p.review_page_no, p.knowledge_point_id)
    current_count = len(placements)
    for a in rows:
        pid = a.inserted_page_id
        if pid is None:
            pid = a.receipt.get("attempt", {}).get("inserted_page_id")
        overall.add(a, pid)
        per_question[pid, a.question_id].add(a, pid)
        per_point[a.knowledge_point_id].add(a, pid)
        anchors[a.knowledge_point_id].add(a.after_page_no)
        review_no = a.receipt.get("review_page_no")
        if review_no is not None:
            review_pages[a.knowledge_point_id].add(review_no)
        placements.setdefault((pid, a.question_id), (a.after_page_no, review_no, a.knowledge_point_id))
        if a.knowledge_point_id is not None and a.receipt.get("knowledge_point_title"):
            names.setdefault(a.knowledge_point_id, a.receipt["knowledge_point_title"])

    missing_names = {kid for kid in per_point if kid is not None and kid not in names}
    if missing_names:
        for point_id, title in cat.db.execute(
            select(KnowledgePoint.id, KnowledgePoint.title)
            .where(
                KnowledgePoint.course_instance_id == cat.course_id,
                KnowledgePoint.id.in_(missing_names),
                KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == cat.owner_id),
            )
            .execution_options(include_deleted=True)
        ):
            names[point_id] = title

    qids = {qid for _, qid in placements}
    labels = {
        qid: (title, kind)
        for qid, title, kind in cat.db.execute(
            select(Question.id, Question.title, Question.kind)
            .where(Question.course_instance_id == cat.course_id, Question.id.in_(qids))
            .execution_options(include_deleted=True)
        )
    }
    questions = []
    for (pid, qid), (anchor, review, kid) in placements.items():
        measures = per_question[pid, qid]
        title, kind = labels.get(qid, ("已删除题目", ""))
        page = pages.get(pid) if pid is not None else None
        questions.append(
            QuestionStats(
                **measures.accuracy().model_dump(),
                inserted_page_id=page.id if page else None,
                inserted_page_title=page.title if page else f"第 {anchor} 页随堂练习（已移除）",
                after_page_no=anchor,
                review_page_no=review,
                knowledge_point_id=kid,
                knowledge_point_title=names.get(kid) if kid is not None else None,
                question_id=qid,
                question_title=title,
                question_kind=kind,
                first_correct_count=measures.first_correct,
                latest_correct_count=measures.latest_correct,
            )
        )
    points = []
    for kid, measures in per_point.items():
        segment = segments.get(kid) if kid is not None else None
        numbers = segment.pages if segment else sorted(anchors[kid] | review_pages[kid])
        points.append(
            PointResult(
                **measures.accuracy().model_dump(),
                knowledge_point_id=kid,
                knowledge_point_title=names.get(kid) if kid is not None else None,
                pages=numbers,
                review_page_no=min(review_pages[kid], default=numbers[0]),
                after_page_no=max(anchors[kid]),
                wrong_attempts=measures.wrong,
            )
        )
    return Report(
        classroom_id=classroom.id,
        classroom_name=classroom.name,
        classroom_status=classroom.status,
        material_id=cat.material.id,
        material_title=cat.material.title,
        summary=Summary(
            inserted_page_count=len(pages),
            question_count=current_count,
            participating_students=len(overall.users),
            total_students=len(roster | overall.users),
            total_attempts=overall.total,
            first_attempt_count=overall.first,
            first_attempt_correct_rate=ratio(overall.first_correct, overall.first),
            latest_correct_rate=ratio(overall.latest_correct, len(overall.latest)),
        ),
        knowledge_points=sorted(
            points,
            key=lambda r: (r.first_error_rate is None, -(r.first_error_rate or 0), -r.first_wrong_count, r.after_page_no, r.knowledge_point_id or 0),
        ),
        questions=sorted(
            questions, key=lambda r: (r.first_error_rate is None, -(r.first_error_rate or 0), -r.first_wrong_count, r.after_page_no, r.question_id)
        ),
    )
