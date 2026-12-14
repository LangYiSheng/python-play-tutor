"""Teacher-private work in progress for fixed chapter assessments."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import batched
from typing import Any

from fastapi import HTTPException
from sqlalchemy import Select, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..coding_questions import CODING_TYPES
from ..models import Activity, ActivityQuestion, KnowledgePoint, Question, QuestionChapter, QuestionKnowledgePoint, User
from ..question_usages import inserted_page_question_ids, question_usages
from ..teacher_scope import own_course, require_scope
from . import adapter, jobs
from .contracts import PaperUpdate, PaperWorkspace
from .models import CourseStudioJob, CourseStudioPaper


@dataclass(frozen=True)
class PaperScope:
    course_id: int
    chapter_id: int
    teacher_id: int
    activity_key: str
    owner_id: int | None

    @property
    def key(self) -> dict[str, Any]:
        return {
            "course_instance_id": self.course_id,
            "chapter_id": self.chapter_id,
            "teacher_id": self.teacher_id,
            "activity_key": self.activity_key,
        }


def scope_for(
    db: Session, user: User, course_id: int, chapter_id: int, activity_id: str | None,
) -> PaperScope:
    course = own_course(db, user, course_id)
    adapter.authoring_chapter(db, user, chapter_id, course_id)
    owner_id = course.teacher_id
    if activity_id is not None:
        activity = require_scope(db.get(Activity, activity_id), course_id)
        if activity.chapter_id != chapter_id or activity.kind != "assessment":
            raise HTTPException(404, "本章测验不存在")
        if activity.owner_id != user.id and user.role != "admin":
            raise HTTPException(403, "无权编辑该测验")
        owner_id = activity.owner_id
    return PaperScope(course_id, chapter_id, user.id, activity_id or "", owner_id)


def _job_query(scope: PaperScope, ids: list[str]) -> Select[CourseStudioJob]:
    return select(CourseStudioJob).where(
        CourseStudioJob.course_instance_id == scope.course_id,
        CourseStudioJob.requested_by == scope.teacher_id,
        CourseStudioJob.kind.in_(("exercises_generate", "coding_exercises_generate")),
        CourseStudioJob.payload["chapter_id"].as_integer() == scope.chapter_id,
        CourseStudioJob.payload["usage"].as_string() == "assessment",
        CourseStudioJob.id.in_(ids),
    )


def _eligible_ids(scope: PaperScope, ids: list[str]) -> Select[str]:
    practice = (
        select(ActivityQuestion.question_id)
        .join(Activity, Activity.id == ActivityQuestion.activity_id)
        .where(Activity.course_instance_id == scope.course_id, Activity.kind == "practice", Activity.deleted_at.is_(None))
    )
    return (
        select(Question.id)
        .join(QuestionChapter, QuestionChapter.question_id == Question.id)
        .where(
            Question.id.in_(ids),
            Question.course_instance_id == scope.course_id,
            QuestionChapter.chapter_id == scope.chapter_id,
            Question.owner_id.is_(None) | (Question.owner_id == scope.owner_id),
            Question.deleted_at.is_(None),
            Question.status.in_(("draft", "ready")),
            Question.kind.in_(("single_choice", "multiple_choice", "boolean", "fill", "python")),
            Question.id.not_in(practice),
        )
    )


def _questions(db: Session, user: User, scope: PaperScope, ids: list[str]) -> list[dict[str, Any]]:
    # Restoration and polling need only the selected rows and never load grading secrets.
    if not ids:
        return []
    inline = inserted_page_question_ids(db, scope.course_id)
    by_id = {q.id: q for q in db.scalars(select(Question).where(Question.id.in_(_eligible_ids(scope, ids)))) if q.id not in inline}
    if not by_id:
        return []
    links = (
        adapter.visible_query(KnowledgePoint, scope.course_id, user)
        .join(QuestionKnowledgePoint, QuestionKnowledgePoint.knowledge_point_id == KnowledgePoint.id)
        .where(
            KnowledgePoint.chapter_id == scope.chapter_id, KnowledgePoint.deleted_at.is_(None),
            QuestionKnowledgePoint.question_id.in_(by_id),
        )
        .with_only_columns(QuestionKnowledgePoint.question_id, KnowledgePoint.id, KnowledgePoint.title)
        .order_by(KnowledgePoint.id)
    )
    points: dict[str, dict[int, str]] = {qid: {} for qid in by_id}
    for qid, pid, title in db.execute(links):
        points[qid][pid] = title
    usages = question_usages(db, scope.course_id, user, by_id)
    items: list[dict[str, Any]] = []
    for qid in ids:
        q = by_id.get(qid)
        if q is None:
            continue
        source = q.source or {}
        subtype = str(source.get("coding_type") or "")
        coding_type = subtype if q.kind == "python" and subtype in CODING_TYPES else ""
        items.append({
            "id": q.id,
            "title": q.title,
            "kind": q.kind,
            "slot": (coding_type or "unspecified") if q.kind == "python" else q.kind,
            "status": q.status,
            "coding_type": coding_type,
            "difficulty": str(source.get("difficulty") or ""),
            "usage": "assessment" if source.get("usage") == "assessment" else "",
            "has_samples": bool(q.samples),
            "prompt_preview": " ".join((q.prompt or "").split())[:160],
            "knowledge_point_ids": list(points[qid]),
            "knowledge_point_titles": list(points[qid].values()),
            "can_approve": user.role == "admin" or q.owner_id == user.id,
            **usages[qid],
        })
    return items


def refresh_jobs(
    db: Session, user: User, scope: PaperScope, job_ids: list[str], *, paper: PaperWorkspace | None = None,
) -> dict[str, Any]:
    snapshots: list[dict[str, Any]] = []
    ids = dict.fromkeys(paper.question_ids if paper else [])
    if job_ids:
        by_id = {j.id: j for j in db.scalars(_job_query(scope, job_ids))}
        for jid in job_ids:
            job = by_id.get(jid)
            if job is None:
                if paper is None:
                    raise HTTPException(404, "找不到本章的测验补题任务")
                continue
            snapshots.append(jobs.serialize_job(job))
            for qid in (job.result or {}).get("question_ids") or []:
                ids[qid] = None
    questions = [question for batch in batched(ids, 500) for question in _questions(db, user, scope, list(batch))]
    visible = {question["id"] for question in questions}
    for snapshot in snapshots:
        result = snapshot.get("result")
        if result and "question_ids" in result:
            snapshot["result"] = {**result, "question_ids": [qid for qid in result["question_ids"] if qid in visible]}
    return {"jobs": snapshots, "questions": questions}


def read_paper(db: Session, user: User, scope: PaperScope) -> dict[str, Any]:
    row = db.get(CourseStudioPaper, scope.key)
    revision = row.revision if row else 0
    if row is None or row.paper is None:
        return {"revision": revision, "paper": None, "jobs": [], "questions": []}
    paper = PaperWorkspace.model_validate(row.paper)
    results = refresh_jobs(db, user, scope, paper.job_ids, paper=paper)
    visible = {q["id"] for q in results["questions"]}
    paper.question_ids = [qid for qid in paper.question_ids if qid in visible]
    paper.job_ids = [j["id"] for j in results["jobs"]]
    return {"revision": revision, "paper": paper, **results}


def save_paper(db: Session, scope: PaperScope, body: PaperUpdate) -> dict[str, int]:
    paper = body.paper
    if paper is not None:
        if paper.job_ids:
            found = db.scalars(_job_query(scope, paper.job_ids).with_only_columns(CourseStudioJob.id))
            if set(found) != set(paper.job_ids):
                raise HTTPException(404, "找不到本章的测验补题任务")
        if paper.question_ids:
            allowed = set(db.scalars(_eligible_ids(scope, paper.question_ids)))
            allowed -= inserted_page_question_ids(db, scope.course_id)
            if allowed != set(paper.question_ids):
                raise HTTPException(422, "部分题目已不可用于本章测验，请刷新题单")

    # Keep a revision even after clearing so stale tabs cannot restore a previously saved paper.
    conflict = HTTPException(409, "本卷编辑内容已更新，请重新打开后继续")
    values = {"revision": body.revision + 1, "paper": paper.model_dump() if paper else None}
    if body.revision == 0:
        db.add(CourseStudioPaper(**scope.key, **values))
        try:
            db.flush()
        except IntegrityError as exc:
            db.rollback()
            raise conflict from exc
    else:
        stmt = (
            update(CourseStudioPaper)
            .filter_by(**scope.key, revision=body.revision)
            .values(**values)
            .returning(CourseStudioPaper.revision)
        )
        if db.scalar(stmt) is None:
            raise conflict
    db.commit()
    return {"revision": body.revision + 1}
