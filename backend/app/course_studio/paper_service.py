"""Teacher-private assembly work for assessments and both objective practice modes."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import batched
from typing import Any

from fastapi import HTTPException
from sqlalchemy import Select, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..coding_questions import CODING_TYPES
from ..course_content.review_catalog import mark_unverified_comparisons
from ..models import Activity, ActivityQuestion, KnowledgePoint, Question, QuestionChapter, QuestionKnowledgePoint, User, now
from ..question_types import ASSESSMENT_KINDS, OBJECTIVE_PRACTICE_KINDS
from ..question_usages import inserted_page_question_ids, question_usages
from ..teacher_scope import own_course, require_scope
from . import adapter, jobs
from .contracts import ActivityAssemblyMode, PaperCategory, PaperUpdate, PaperWorkspace
from .models import CourseStudioJob, CourseStudioPaper


@dataclass(frozen=True)
class PaperScope:
    course_id: int
    chapter_id: int
    teacher_id: int
    activity_key: str
    owner_id: int | None
    workspace: str

    @property
    def practice(self) -> bool:
        return self.workspace != "assessment"

    @property
    def key(self) -> dict[str, Any]:
        return {
            "course_instance_id": self.course_id,
            "chapter_id": self.chapter_id,
            "teacher_id": self.teacher_id,
            "activity_key": self.activity_key,
            "workspace": self.workspace,
        }


def editable_activity(
    db: Session, user: User, course_id: int, chapter_id: int, activity_id: str, category: PaperCategory,
) -> Activity:
    activity: Activity = require_scope(db.get(Activity, activity_id), course_id)
    if category == "objective_practice":
        matches = activity.kind == "practice" and (activity.content or {}).get("practice_kind", "objective") == "objective"
    else:
        matches = activity.kind == "assessment"
    if activity.chapter_id != chapter_id or not matches:
        raise HTTPException(404, "本章活动不存在或类型不匹配")
    if activity.owner_id != user.id and user.role != "admin":
        raise HTTPException(403, "无权编辑该活动")
    return activity


def scope_for(
    db: Session, user: User, course_id: int, chapter_id: int, activity_id: str | None,
    category: PaperCategory = "assessment", mode: ActivityAssemblyMode | None = None,
) -> PaperScope:
    course = own_course(db, user, course_id)
    adapter.authoring_chapter(db, user, chapter_id, course_id)
    activity = editable_activity(db, user, course_id, chapter_id, activity_id, category) if activity_id else None
    owner_id = activity.owner_id if activity else course.teacher_id
    if category == "assessment":
        if mode == "goals":
            raise HTTPException(422, "章末测验只支持固定题单")
        workspace = "assessment"
    elif mode is not None:
        workspace = mode
    else:
        default = "fixed" if activity and not (activity.content or {}).get("practice_rules") else "goals"
        workspace = _preferred_mode(db, PaperScope(course_id, chapter_id, user.id, activity_id or "", owner_id, default))
    return PaperScope(course_id, chapter_id, user.id, activity_id or "", owner_id, workspace)


def _preferred_mode(db: Session, scope: PaperScope) -> str:
    # Preference only applies to the first read. Explicit mode changes never discard another draft.
    row = CourseStudioPaper
    saved = db.execute(select(row.workspace, row.paper).where(
        row.course_instance_id == scope.course_id, row.chapter_id == scope.chapter_id, row.teacher_id == scope.teacher_id,
        row.activity_key == scope.activity_key, row.workspace.in_(("fixed", "goals")), row.paper.is_not(None),
    ).order_by(row.updated_at.desc(), row.workspace)).all()
    if not saved:
        return scope.workspace
    recent: str = saved[0].workspace
    if len(saved) == 1:
        return recent
    drafts: set[str] = set()
    ids = {qid for _, paper in saved if paper for qid in paper["question_ids"]}
    for batch in batched(ids, 500):
        drafts.update(db.scalars(_eligible_ids(scope, list(batch)).where(Question.status == "draft")))
    if drafts:
        drafts -= inserted_page_question_ids(db, scope.course_id)
    for mode, paper in saved:
        if not paper:
            continue
        last_fill = paper["state"].get("round")
        if drafts.intersection(paper["question_ids"]) or (paper["job_ids"] and isinstance(last_fill, dict) and last_fill.get("pending")):
            return str(mode)
    return recent


def _job_query(scope: PaperScope, ids: list[str]) -> Select[CourseStudioJob]:
    query = select(CourseStudioJob).where(
        CourseStudioJob.course_instance_id == scope.course_id,
        CourseStudioJob.requested_by == scope.teacher_id,
        CourseStudioJob.payload["chapter_id"].as_integer() == scope.chapter_id,
        CourseStudioJob.id.in_(ids),
    )
    if scope.practice:
        activity_id = CourseStudioJob.payload["paper_activity_id"].as_string()
        return query.where(
            CourseStudioJob.kind == "exercises_generate",
            CourseStudioJob.payload["usage"].as_string() == "both",
            CourseStudioJob.payload["paper_mode"].as_string() == scope.workspace,
            activity_id == scope.activity_key if scope.activity_key else activity_id.is_(None),
        )
    return query.where(
        CourseStudioJob.kind.in_(("exercises_generate", "coding_exercises_generate")),
        CourseStudioJob.payload["usage"].as_string() == "assessment",
    )


def _eligible_ids(scope: PaperScope, ids: list[str]) -> Select[str]:
    opposite = (
        select(ActivityQuestion.question_id)
        .join(Activity, Activity.id == ActivityQuestion.activity_id)
        .where(Activity.course_instance_id == scope.course_id, Activity.kind == ("assessment" if scope.practice else "practice"),
               Activity.deleted_at.is_(None))
    )
    query = (
        select(Question.id)
        .join(QuestionChapter, QuestionChapter.question_id == Question.id)
        .where(
            Question.id.in_(ids),
            Question.course_instance_id == scope.course_id,
            QuestionChapter.chapter_id == scope.chapter_id,
            Question.owner_id.is_(None) | (Question.owner_id == scope.owner_id),
            Question.deleted_at.is_(None),
            Question.origin != "student",
            Question.status.in_(("draft", "ready")),
            Question.id.not_in(opposite),
        )
    )
    if scope.practice:
        usage = Question.source["usage"].as_string()
        return query.where(Question.kind.in_(OBJECTIVE_PRACTICE_KINDS), usage.is_(None) | (usage != "assessment"))
    return query.where(Question.kind.in_(ASSESSMENT_KINDS))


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
    mark_unverified_comparisons(db, items)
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
                    raise HTTPException(404, "找不到当前活动的补题任务")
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


def _practice_scope(activity: Activity, user: User, *, creating: bool = False) -> PaperScope:
    if activity.course_instance_id is None:
        raise HTTPException(422, "练习工作稿必须属于一门课程")
    mode = "goals" if activity.content.get("practice_rules") else "fixed"
    return PaperScope(activity.course_instance_id, activity.chapter_id, user.id,
                      "" if creating else activity.id, activity.owner_id, mode)


def attach_practice_paper(db: Session, user: User, activity: Activity, revision: int) -> None:
    """Move just the selected editor session into a new activity in its creation transaction."""
    content = activity.content
    if activity.kind != "practice" or content.get("practice_kind") != "objective" or content["published"]:
        raise HTTPException(422, "仅新建客观练习草稿时可接续题单")
    scope = _practice_scope(activity, user, creating=True)
    source = db.get(CourseStudioPaper, scope.key, with_for_update=True, populate_existing=True)
    if not source or not source.paper or source.revision != revision:
        raise HTTPException(409, "题单已更新，请重新打开后保存")
    paper = PaperWorkspace.model_validate(source.paper)
    if paper.job_ids:
        for job in db.scalars(_job_query(scope, paper.job_ids).with_for_update()):
            job.payload = {**job.payload, "paper_activity_id": activity.id}
    db.add(CourseStudioPaper(**{**scope.key, "activity_key": activity.id}, revision=1, paper=source.paper))
    # Keep the old revision counter so a late autosave cannot recreate a duplicate.
    source.paper = None
    source.revision += 1


def ensure_practice_reviewed(db: Session, user: User, activity: Activity) -> None:
    """The chapter shortcut must not publish a partial fixed paper behind the editor's back."""
    scope = _practice_scope(activity, user)
    row = db.get(CourseStudioPaper, scope.key)
    if not row or not row.paper:
        return
    paper = PaperWorkspace.model_validate(row.paper)
    last = paper.state.get("round")
    if paper.job_ids and isinstance(last, dict) and last.get("pending"):
        raise HTTPException(409, "本次补题结果尚未核对，请进入编辑查看")
    if scope.workspace == "fixed" and paper.question_ids:
        pending = _eligible_ids(scope, paper.question_ids).where(Question.status == "draft")
        if db.scalar(pending.limit(1)):
            raise HTTPException(409, "固定题单还有待审题，请进入编辑审核或移出后再发布")


def read_paper(db: Session, user: User, scope: PaperScope) -> dict[str, Any]:
    row = db.get(CourseStudioPaper, scope.key)
    revision = row.revision if row else 0
    mode = {"mode": scope.workspace} if scope.practice else {}
    if row is None or row.paper is None:
        return {"revision": revision, "paper": None, "jobs": [], "questions": [], **mode}
    paper = PaperWorkspace.model_validate(row.paper)
    results = refresh_jobs(db, user, scope, paper.job_ids, paper=paper)
    visible = {q["id"] for q in results["questions"]}
    paper.question_ids = [qid for qid in paper.question_ids if qid in visible]
    paper.job_ids = [j["id"] for j in results["jobs"]]
    return {"revision": revision, "paper": paper, **results, **mode}


def save_paper(db: Session, scope: PaperScope, body: PaperUpdate) -> dict[str, int]:
    paper = body.paper
    if paper is not None:
        if not scope.practice and len(paper.question_ids) > 100:
            raise HTTPException(422, "章末测验最多选择 100 道题")
        if paper.job_ids:
            found = db.scalars(_job_query(scope, paper.job_ids).with_only_columns(CourseStudioJob.id))
            if set(found) != set(paper.job_ids):
                raise HTTPException(404, "找不到当前活动的补题任务")
        if paper.question_ids:
            allowed = set(db.scalars(_eligible_ids(scope, paper.question_ids)))
            allowed -= inserted_page_question_ids(db, scope.course_id)
            if allowed != set(paper.question_ids):
                raise HTTPException(422, "部分题目已不可用于当前活动，请刷新题单")

    # Keep a revision even after clearing so stale tabs cannot restore a previously saved paper.
    conflict = HTTPException(409, "该活动的编辑内容已更新，请重新打开后继续")
    values = {"revision": body.revision + 1, "paper": paper.model_dump() if paper else None, "updated_at": now()}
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
