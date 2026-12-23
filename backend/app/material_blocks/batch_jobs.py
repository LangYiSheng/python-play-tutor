"""Private, resumable courseware reviews on the shared authoring queue."""

import hashlib
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.course_studio import adapter, exercise_store, jobs
from app.course_studio.models import CourseStudioJob
from app.materials.access import teacher_material
from app.models import User
from app.teacher_scope import own_course

from . import authoring, contracts as c
from .service import Catalog

KIND = "inserted_pages_generate"


def _scope(cat: Catalog) -> str:
    return f"material:{cat.material.id}:inserted_pages:{cat.actor.id}"


def latest(cat: Catalog) -> CourseStudioJob | None:
    row = cat.db.scalar(select(CourseStudioJob).where(
        CourseStudioJob.course_instance_id == cat.course_id,
        CourseStudioJob.kind == KIND,
        CourseStudioJob.requested_by == cat.actor.id,
        CourseStudioJob.scope_key == _scope(cat),
    ).order_by(CourseStudioJob.created_at.desc(), CourseStudioJob.id.desc()).limit(1))
    return row if row and not row.progress.get("applied") else None


def owned(cat: Catalog, job_id: str) -> CourseStudioJob:
    row = jobs.get_job(cat.db, cat.course_id, job_id)
    if row.kind != KIND or row.requested_by != cat.actor.id or row.scope_key != _scope(cat):
        raise HTTPException(404, "未找到这份课件的补题任务")
    return row


def review(job: CourseStudioJob) -> dict[str, Any]:
    return {
        "job": jobs.serialize_job(job),
        "plan": job.payload["plan"],
        "groups": (job.result or {}).get("groups", []),
    }


def previous_approval(cat: Catalog, job: CourseStudioJob, body: c.BatchApproveRequest) -> c.BatchApproval | None:
    # Called under the course write lock. A lost HTTP response must not create new questions or a new revision.
    saved = job.progress.get("applied")
    if saved:
        if saved["signature"] != hashlib.sha256(body.model_dump_json().encode()).hexdigest():
            raise HTTPException(409, "这批题目已审核，请刷新课件")
        return authoring.approval_result(cat, saved["pages"], saved["questions"])
    if job.status in jobs.ACTIVE_STATUSES:
        raise HTTPException(409, "请先等待随堂补题结束")
    if job != latest(cat):
        raise HTTPException(409, "补题方案已更新，请重新打开推荐方案")
    return None


def record_approval(job: CourseStudioJob, body: c.BatchApproveRequest, result: c.BatchApproval) -> None:
    job.progress = {**job.progress, "applied": {
        "signature": hashlib.sha256(body.model_dump_json().encode()).hexdigest(),
        "pages": [page.id for page in result.created_pages],
        "questions": [question.id for question in result.created_questions],
    }}


def _remaining(item: c.BatchDraftTarget, group: c.BatchDraftGroup | None) -> c.BatchDraftTarget | None:
    counts = (item.counts or authoring._default_counts_for(item.missing_count)).model_dump()
    if group:
        for draft in group.drafts:
            counts[exercise_store.REBORN_TO_STUDIO[draft.kind]] -= 1
    if not sum(counts.values()):
        return None
    return item.model_copy(update={"counts": c.Counts.model_validate(counts), "missing_count": sum(counts.values())})


def enqueue(cat: Catalog, plan: c.BatchJobRequest, *, source: CourseStudioJob | None = None,
            point_id: int | None = None) -> CourseStudioJob:
    previous = latest(cat)
    if previous and previous.status in jobs.ACTIVE_STATUSES:
        if not source and previous.payload["plan"] == plan.model_dump():
            return previous
        raise HTTPException(409, "此课件正在补题，请先查看当前任务")
    if source and source != previous:
        raise HTTPException(409, "补题方案已更新，请重新打开推荐方案")
    if len({i.knowledge_point_id for i in plan.items}) != len(plan.items):
        raise HTTPException(422, "补题方案中有重复知识点")
    reason = adapter.authoring_unavailable_reason(cat.db)
    if reason:
        raise HTTPException(409, reason)
    chapters = authoring.chapter_ids(cat)
    initial: dict[str, Any] = source.result if source and source.result else {"material_id": cat.material.id, "created": 0}
    existing = {g["knowledge_point_id"]: c.BatchDraftGroup.model_validate(g) for g in initial.get("groups", [])}
    targets = []
    for item in plan.items:
        if point_id is not None and item.knowledge_point_id != point_id:
            continue
        missing = _remaining(item, existing.get(item.knowledge_point_id))
        if missing:
            targets.append(missing)
    if not targets:
        raise HTTPException(409, "没有需要重试的空位")
    if source and source.status in {"failed", "interrupted"}:
        source.progress = {**source.progress, "retried": True}
    return jobs.enqueue_job(
        cat.db, course_instance_id=cat.course_id, kind=KIND, scope_key=_scope(cat), user=cat.actor,
        total=len(targets), message="随堂补题已排队", initial_result=initial,
        payload={"material_id": cat.material.id, "material_title": cat.material.title, "chapter_id": chapters[0],
                 "plan": plan.model_dump(), "targets": [i.model_dump() for i in targets]},
    )


def _catalog(db: Session, user: User, job: CourseStudioJob) -> Catalog:
    if user.id != job.requested_by or user.disabled or user.role not in {"teacher", "admin"}:
        raise HTTPException(403, "请由发起补题的教师处理")
    own_course(db, user, job.course_instance_id)
    material = teacher_material(db, user, job.payload["material_id"], instance_id=job.course_instance_id)
    return Catalog(db, material, user)


def retry(db: Session, user: User, job: CourseStudioJob, point_id: int | None = None) -> CourseStudioJob:
    cat = _catalog(db, user, job)
    return enqueue(cat, c.BatchJobRequest.model_validate(job.payload["plan"]), source=job, point_id=point_id)


def run(db: Session, job: CourseStudioJob) -> dict[str, Any]:
    job_id = job.id
    user = db.get(User, job.requested_by) if job.requested_by else None
    if not user:
        raise HTTPException(403, "任务发起人不存在")
    cat = _catalog(db, user, job)
    plan = c.BatchJobRequest.model_validate(job.payload["plan"])
    body = c.BatchDraftRequest(items=job.payload["targets"], difficulty=plan.difficulty)
    order = [i.knowledge_point_id for i in plan.items]
    total = sum(sum(i.counts.model_dump().values()) if i.counts else i.missing_count for i in plan.items)
    groups = {g["knowledge_point_id"]: c.BatchDraftGroup.model_validate(g) for g in (job.result or {}).get("groups", [])}
    material_id = cat.material.id
    before = sum(len(g.drafts) for g in groups.values())
    output: dict[str, Any] = {}
    done = 0

    def save(group: c.BatchDraftGroup) -> None:
        nonlocal done, output
        key = group.knowledge_point_id
        previous = groups.get(key)
        if previous:
            group.drafts = previous.drafts + group.drafts
        groups[key] = group
        done += 1
        created = sum(len(g.drafts) for g in groups.values())
        output = {"material_id": material_id, "created": created, "requested": total,
                  "groups": [groups[k].model_dump() for k in order if k in groups]}
        jobs.update_progress(db, job_id, done=done, result=output,
                             message=f"已处理 {done}/{len(body.items)} 个知识点，已生成 {created}/{total} 道题")

    authoring.generate_batch(cat, body, on_group=save, check_cancel=jobs.make_cancel_checker(db, job_id))
    if output.get("created", 0) == before:
        raise HTTPException(422, "本次未生成可用题目，请在课件中查看各知识点的原因")
    return output
