"""Course mistake analytics over formal submissions and inline exercise receipts."""
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from types import SimpleNamespace

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.assessment_grades import ACCEPTED, GRADED
from app.material_blocks.models import MaterialExerciseAttempt, MaterialInsertedPage
from app.models import (
    Activity,
    Chapter,
    Classroom,
    KnowledgePoint,
    Material,
    PracticeSession,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    Submission,
)

from .analytics_contracts import (
    AttemptCounts,
    MistakesReport,
    Source,
    SourceCounts,
    SourceFilter,
    SourceRate,
    WeakPoint,
    WrongQuestion,
)
from .analytics_scope import Scope, course_scope, formal_students, paginate

SOURCES: tuple[Source, ...] = ("inline", "practice", "assessment")


def positive_page(value: object) -> int | None:
    if isinstance(value, str) and value.isdecimal():
        try:
            value = int(value)
        except ValueError:
            return None
    return value if type(value) is int and value > 0 else None


@dataclass(frozen=True)
class Evidence:
    source: Source
    qid: str
    user_id: int
    attempts: int
    wrong: int
    chapter: int | None = None
    point: int | None = None
    material: int | None = None
    anchor: int | None = None
    review: int | None = None
    appended: int = 0


def evidence_rows(
    db: Session,
    course_id: int,
    scope: Scope,
    source: SourceFilter,
    classroom_id: int | None = None,
) -> Iterator[Evidence]:
    students = formal_students()
    rooms_subq = (
        select(Classroom.id).where(Classroom.id == classroom_id)
        if classroom_id is not None
        else select(Classroom.id).where(
            Classroom.course_id == course_id,
            Classroom.status.in_(("active", "archived")),
        )
    )
    materials_subq = select(Material.id).where(Material.course_instance_id == course_id)
    if source in ("all", "inline"):
        a = MaterialExerciseAttempt
        for uid, qid, correct, kid, mid, anchor, receipt, review in db.execute(
            select(
                a.user_id,
                a.question_id,
                a.is_correct,
                a.knowledge_point_id,
                a.material_id,
                a.after_page_no,
                a.receipt["review_page_no"],
                MaterialInsertedPage.review_page_no,
            )
            .outerjoin(MaterialInsertedPage, MaterialInsertedPage.id == a.inserted_page_id)
            .where(a.classroom_id.in_(rooms_subq), a.material_id.in_(materials_subq), a.user_id.in_(students))
            .execution_options(include_deleted=True)
        ):
            yield Evidence(
                "inline",
                qid,
                uid,
                1,
                int(not correct),
                point=kid,
                material=mid if mid in scope.materials else None,
                anchor=positive_page(anchor),
                review=positive_page(receipt) or positive_page(review),
            )
    if source != "inline":
        s = Submission
        keys = (Activity.kind, Activity.chapter_id, s.question_id, s.user_id, s.status)
        query = (
            select(*keys, func.count())
            .select_from(s)
            .join(Activity, Activity.id == s.activity_id)
            .where(
                s.mode == "submit",
                s.status.in_(GRADED),
                s.classroom_id.in_(rooms_subq),
                s.user_id.in_(students),
                Activity.course_instance_id == course_id,
                Activity.kind.in_(("practice", "assessment") if source == "all" else (source,)),
            )
            .group_by(*keys)
            .execution_options(include_deleted=True)
        )
        for kind, cid, qid, uid, status, count in db.execute(query):
            yield Evidence(
                "practice" if kind == "practice" else "assessment",
                qid,
                uid,
                count,
                0 if status in ACCEPTED else count,
                chapter=cid,
            )
    if source in ("all", "practice"):
        for uid, cid, items in db.execute(
            select(PracticeSession.user_id, Activity.chapter_id, PracticeSession.items)
            .join(Activity, Activity.id == PracticeSession.activity_id)
            .where(
                PracticeSession.classroom_id.in_(rooms_subq),
                PracticeSession.user_id.in_(students),
                Activity.course_instance_id == course_id,
                Activity.kind == "practice",
            )
            .execution_options(include_deleted=True)
        ):
            for item in items:
                if item.get("appended") and item.get("question_id"):
                    yield Evidence("practice", item["question_id"], uid, 0, 0, chapter=cid, appended=1)


def rate(wrong: int, total: int) -> float:
    return round(100 * wrong / total, 1) if total else 0.0


@dataclass
class Measures:
    attempts: Counter[Source] = field(default_factory=Counter)
    wrong: Counter[Source] = field(default_factory=Counter)
    learners: set[int] = field(default_factory=set)
    accepted_learners: set[int] = field(default_factory=set)
    wrong_learners: set[int] = field(default_factory=set)
    appended: int = 0

    def add(self, row: Evidence) -> None:
        self.appended += row.appended
        if row.attempts:
            self.attempts[row.source] += row.attempts
            self.wrong[row.source] += row.wrong
            self.learners.add(row.user_id)
            if row.wrong:
                self.wrong_learners.add(row.user_id)
            if row.attempts > row.wrong:
                self.accepted_learners.add(row.user_id)

    def counts(self) -> AttemptCounts:
        total, wrong = self.attempts.total(), self.wrong.total()
        return {
            "total_attempts": total,
            "wrong_attempts": wrong,
            "error_rate": rate(wrong, total),
            "learners": len(self.learners),
            "wrong_learners": len(self.wrong_learners),
        }


@dataclass
class Locations:
    pages: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    reviews: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    inline_pages: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))

    def add(self, mid: int | None, page: int | None, row: Evidence) -> None:
        if mid is not None:
            pages = self.pages[mid]
            if page is not None:
                pages.add(page)
            if row.source == "inline" and page is not None:
                self.inline_pages[mid].add(page)
            if row.review is not None:
                self.reviews[mid].add(row.review)

    def material_id(self) -> int | None:
        return min(self.inline_pages or self.pages, default=None)


def mistake_details(
    db: Session,
    course_id: int,
    classroom_id: int | None,
    source: SourceFilter,
    chapter_id: int | None,
    knowledge_point_id: int | None,
    search: str,
    page: int,
    size: int,
) -> MistakesReport:
    scope = course_scope(db, course_id, classroom_id)
    rows = list(evidence_rows(db, course_id, scope, source, classroom_id=classroom_id))
    qids = list({row.qid for row in rows})
    raw_term = search.strip()
    term = raw_term.casefold()
    chunk_size = 400

    questions: dict[str, SimpleNamespace] = {}
    for start in range(0, len(qids), chunk_size):
        chunk = qids[start : start + chunk_size]
        for qid, title, kind, q_source in db.execute(
            select(Question.id, Question.title, Question.kind, Question.source)
            .where(Question.course_instance_id == course_id, Question.id.in_(chunk))
            .execution_options(include_deleted=True)
        ):
            questions[qid] = SimpleNamespace(
                id=qid, title=title, kind=kind, source=q_source
            )

    prompt_matched_qids: set[str] = set()
    if term and questions:
        known_qids = list(questions)
        for start in range(0, len(known_qids), chunk_size):
            chunk = known_qids[start : start + chunk_size]
            prompt_matched_qids.update(
                db.scalars(
                    select(Question.id)
                    .where(
                        Question.course_instance_id == course_id,
                        Question.id.in_(chunk),
                        Question.prompt.icontains(raw_term, autoescape=True),
                    )
                    .execution_options(include_deleted=True)
                )
            )

    sources = {qid: q.source if isinstance(q.source, dict) else {} for qid, q in questions.items()}
    points = {
        pid: (title, cid)
        for pid, title, cid in db.execute(
            select(KnowledgePoint.id, KnowledgePoint.title, KnowledgePoint.chapter_id)
            .where(KnowledgePoint.course_instance_id == course_id)
            .execution_options(include_deleted=True)
        )
        if cid in scope.chapters
    }
    links: dict[str, set[int]] = defaultdict(set)
    chapters: dict[str, set[int]] = defaultdict(set)
    course_chapters_subq = select(Chapter.id).where(Chapter.course_instance_id == course_id)
    if questions:
        known_qids = list(questions)
        for start in range(0, len(known_qids), chunk_size):
            chunk = known_qids[start : start + chunk_size]
            for qid, pid in db.execute(
                select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id).where(
                    QuestionKnowledgePoint.question_id.in_(chunk)
                )
            ):
                if pid in points:
                    links[qid].add(pid)
            for qid, cid in db.execute(
                select(QuestionChapter.question_id, QuestionChapter.chapter_id)
                .where(
                    QuestionChapter.question_id.in_(chunk),
                    QuestionChapter.chapter_id.in_(course_chapters_subq),
                )
                .execution_options(include_deleted=True)
            ):
                if cid in scope.chapters:
                    chapters[qid].add(cid)

    overall = Measures()
    per_question: dict[str, Measures] = defaultdict(Measures)
    per_point: dict[int, Measures] = defaultdict(Measures)
    question_points: dict[str, set[int]] = defaultdict(set)
    question_chapters: dict[str, set[int]] = defaultdict(set)
    point_questions: dict[int, set[str]] = defaultdict(set)
    point_locations: dict[int, Locations] = defaultdict(Locations)
    question_locations: dict[str, Locations] = defaultdict(Locations)
    filter_chapters = scope.current_chapters.copy()
    for row in rows:
        q = questions.get(row.qid)
        if q is None:
            continue
        kids = {row.point} if row.point is not None and row.point in points else links[q.id]
        if row.chapter is not None:
            chapter_ids = {row.chapter}
        else:
            material_chapters = set(scope.material_chapters.get(row.material, [])) if row.material is not None else set()
            point_chapters = {points[k][1] for k in kids}
            chapter_ids = (
                point_chapters & material_chapters
                or chapters[q.id] & material_chapters
                or material_chapters
                or point_chapters
                or chapters[q.id]
            )
        if row.wrong:
            filter_chapters.update(chapter_ids)
        if chapter_id is not None:
            if chapter_id not in chapter_ids:
                continue
            kids = {k for k in kids if points[k][1] == chapter_id}
        if knowledge_point_id is not None:
            if knowledge_point_id not in kids:
                continue
            kids = {knowledge_point_id}
        raw_mid = row.material if row.material is not None else sources[q.id].get("material_id")
        mid = raw_mid if type(raw_mid) is int and raw_mid in scope.materials else None
        if (
            term
            and q.id not in prompt_matched_qids
            and not any(
                term in value.casefold()
                for value in (
                    q.id,
                    q.title,
                    *(points[k][0] for k in kids),
                    scope.materials.get(mid, "") if mid is not None else "",
                )
            )
        ):
            continue
        anchor = row.anchor or positive_page(sources[q.id].get("page_no"))
        overall.add(row)
        per_question[q.id].add(row)
        question_points[q.id].update(kids)
        question_chapters[q.id].update(chapter_ids)
        question_locations[q.id].add(mid, anchor, row)
        if row.attempts:
            for kid in kids:
                per_point[kid].add(row)
                point_questions[kid].add(q.id)
                point_locations[kid].add(mid, anchor, row)

    question_items: list[WrongQuestion] = []
    for qid, measures in per_question.items():
        if not measures.attempts or not (measures.wrong.total() or measures.appended):
            continue
        q = questions[qid]
        loc = question_locations[qid]
        mid = loc.material_id()
        question_cid = chapter_id or next((c for c in scope.chapters if c in question_chapters[qid]), None)
        by_source: dict[Source, SourceCounts] = {
            s: {"attempts": measures.attempts[s], "wrong": measures.wrong[s]} for s in SOURCES
        }
        question_items.append(
            {
                **measures.counts(),
                "question_id": qid,
                "title": q.title,
                "kind": q.kind,
                "prompt": "",
                "options": [],
                "difficulty": str(sources[qid].get("difficulty") or ""),
                "explanation": str(sources[qid].get("explanation") or ""),
                "chapter_id": question_cid,
                "chapter_title": scope.chapters[question_cid]["title"] if question_cid is not None else None,
                "knowledge_points": [{"id": k, "title": points[k][0]} for k in sorted(question_points[qid])],
                "material_id": mid,
                "material_title": scope.materials[mid] if mid is not None else None,
                "page_no": min(loc.inline_pages.get(mid) or loc.pages[mid], default=None) if mid is not None else None,
                "accepted_learners": len(measures.accepted_learners),
                "appended_count": measures.appended,
                "sources": [s for s in SOURCES if measures.attempts[s] or (s == "practice" and measures.appended)],
                "by_source": by_source,
            }
        )
    question_items.sort(key=lambda q: (-q["wrong_attempts"], -q["error_rate"], q["question_id"]))
    wrong_question_count = sum(q["wrong_attempts"] > 0 for q in question_items)
    paged_questions = paginate(question_items, page, size)
    page_items = paged_questions["items"]
    if page_items:
        page_qids = [item["question_id"] for item in page_items]
        detail_map = {
            qid: (prompt, opts)
            for qid, prompt, opts in db.execute(
                select(Question.id, Question.prompt, Question.options)
                .where(Question.course_instance_id == course_id, Question.id.in_(page_qids))
                .execution_options(include_deleted=True)
            )
        }
        for item in page_items:
            prompt_val, opts_val = detail_map.get(item["question_id"], ("", []))
            item["prompt"] = prompt_val
            item["options"] = opts_val

    weak: list[WeakPoint] = []
    for kid, measures in per_point.items():
        if not measures.wrong.total():
            continue
        title, point_chapter_id = points[kid]
        loc = point_locations[kid]
        mid = loc.material_id()
        pages = sorted(loc.pages[mid] | loc.reviews[mid]) if mid is not None else []
        weak.append(
            {
                **measures.counts(),
                "knowledge_point_id": kid,
                "knowledge_point_title": title,
                "chapter_id": point_chapter_id,
                "chapter_title": scope.chapters[point_chapter_id]["title"],
                "material_id": mid,
                "material_title": scope.materials[mid] if mid is not None else None,
                "pages": pages,
                "review_page_no": min(loc.reviews[mid], default=pages[0] if pages else None) if mid is not None else None,
                "question_count": len(point_questions[kid]),
                "by_source": {s: measures.wrong[s] for s in SOURCES},
            }
        )
    weak.sort(key=lambda p: (-p["wrong_attempts"], -p["error_rate"], p["knowledge_point_id"]))
    breakdown: dict[Source, SourceRate] = {
        s: {
            "attempts": overall.attempts[s],
            "wrong_attempts": overall.wrong[s],
            "error_rate": rate(overall.wrong[s], overall.attempts[s]),
        }
        for s in SOURCES
    }
    total, wrong = overall.attempts.total(), overall.wrong.total()
    return {
        "course_id": course_id,
        "classroom_id": classroom_id,
        "source": source,
        "classrooms": scope.classrooms,
        "chapters": [ch for cid, ch in scope.chapters.items() if cid in filter_chapters],
        "knowledge_points": weak,
        "questions": paged_questions,
        "summary": {
            "total_attempts": total,
            "total_wrong_attempts": wrong,
            "overall_error_rate": rate(wrong, total),
            "affected_students": len(overall.wrong_learners),
            "wrong_question_count": wrong_question_count,
            "weak_kp_count": len(weak),
            "by_source": breakdown,
        },
    }
