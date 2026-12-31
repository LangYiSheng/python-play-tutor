"""Class-scoped active tasks and durable execution history."""
from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy import ColumnElement, Row, Select, String, Subquery, case, cast, func, literal, select, union_all
from sqlalchemy.orm import Session, load_only

from ..auth import as_utc, require_admin, require_teacher
from ..db import get_db
from ..materials.access import teacher_material as visible_material
from ..course_studio.jobs import serialize_job
from ..course_studio.models import CourseStudioJob
from ..models import Chapter, CourseInstance, Material, User, now
from ..teacher_scope import teacher_instance_id
from . import repository, task_progress
from .request_contracts import AudioBatchInput, GenerateInput, PageAudioInput, PageGenerateInput
from .task_commands import (PIPELINE, calibrate_deck, digest_deck, generate_narration, generate_range, pipeline_deck,
                            synthesize_audio, synthesize_audio_batch)
from .models import NarrationJob, NarrationRun

router = APIRouter(prefix="/teacher/courses/{course_id}/synthesis", tags=["narration"])
global_router = APIRouter(tags=["narration"], dependencies=[Depends(require_admin)])
OPERATIONS = {"generate_page", "generate_range", "audio_page", "audio_batch", "calibrate", "digest", "pipeline"}
WORKER_OPERATIONS = OPERATIONS - {"generate_page", "audio_page"}
RunRow = tuple[NarrationRun, Material, str | None, int, str, bool, bool]


def _can_retry(status: str, progress: dict[str, Any], operation: object) -> bool:
    can_resume = status == "cancelled" or (status == "interrupted" and progress.get("never_started"))
    if status == "failed" and operation in {"generate_range", "audio_batch"} and not progress.get("retry_pages"):
        return False
    return bool(not progress.get("queue_dismissed") and (status == "failed" or can_resume)
                and isinstance(operation, str) and operation in OPERATIONS and progress.get("retry_fingerprint"))


def snapshot(material: Material, job: NarrationJob | NarrationRun | None, *, cancel_requested: bool = False,
             latest_db: Session | None = None) -> dict[str, Any]:
    progress = (job.progress or {}) if job else {}
    raw_request = progress.get("request")
    request = raw_request if isinstance(raw_request, dict) else {}
    running = bool(job and repository.job_running(job))
    status = repository.displayed_status(job)
    if running and (cancel_requested or (isinstance(job, NarrationRun) and job.cancel_requested_at)):
        status = "cancelling"
    operation = request.get("operation", "")
    retryable = _can_retry(status, progress, operation)
    cancellable = bool(status == "running" and isinstance(operation, str) and operation in WORKER_OPERATIONS and job and job.started_at)
    dismissed = bool(progress.get("queue_dismissed"))
    if job and job.status in {"failed", "interrupted"} and job.started_at:
        cancellable = not dismissed
    note = ""
    if status == "interrupted" and not retryable:
        note = "任务结果待核查，请打开资料确认"
    elif status in {"failed", "cancelled"} and not retryable:
        note = "请打开资料审校后重新发起"
    elif status == "running" and not cancellable:
        note = "当前请求已执行，等待调用返回"
    original = progress.get("cancelled_from") or (job.status if job else None)
    diagnostic_status = original if dismissed and original in {"failed", "interrupted"} else status
    return {"id": job.id if job else None, "material_id": material.id, "title": material.title, "material_kind": material.kind,
            "kind": job.kind if job else "", "status": status, "running": running,
            **task_progress.describe(job, diagnostic_status, latest_db), "queue_dismissed": dismissed,
            "started_at": as_utc(job.started_at).isoformat() if job and job.started_at else None,
            "finished_at": as_utc(job.finished_at).isoformat() if job and job.finished_at else None,
            "cancellable": cancellable, "retryable": retryable, "retry_note": note}


def run_state(model: type[NarrationRun] | type[NarrationJob] = NarrationRun) -> ColumnElement[str]:
    cutoff = now() - timedelta(seconds=repository.JOB_STALE_SECONDS)
    moment = func.coalesce(model.heartbeat_at, model.started_at)
    unclaimed = func.coalesce(model.progress["queued"].as_boolean(), False)
    dismissed = func.coalesce(model.progress["queue_dismissed"].as_boolean(), False)
    return case((model.status.in_(("failed", "interrupted")) & dismissed, "cancelled"),
                ((model.status == "running") & ~unclaimed & ((moment < cutoff) | moment.is_(None)), "interrupted"), else_=model.status)


def _run_superseded() -> ColumnElement[bool]:
    retried = func.coalesce(NarrationRun.progress["retried"].as_boolean(), False)
    replaced = NarrationJob.started_at.is_not(None) & (
        NarrationRun.started_at.is_(None) | (NarrationJob.started_at != NarrationRun.started_at))
    return retried | replaced


def history_state() -> ColumnElement[str]:
    state = run_state()
    return case((state.in_(("failed", "interrupted")) & _run_superseded(), "superseded"), else_=state)


def visible_runs(db: Session, user: User, course_id: int | None) -> Select[*RunRow]:
    is_current = NarrationJob.id.is_not(None) & func.coalesce(NarrationJob.started_at == NarrationRun.started_at, False)
    statement = (select(NarrationRun, Material, User.name, CourseInstance.id, CourseInstance.name, is_current, _run_superseded())
        .join(Material, NarrationRun.material_id == Material.id)
        .join(CourseInstance, Material.course_instance_id == CourseInstance.id)
        .outerjoin(User, NarrationRun.requested_by == User.id)
        .outerjoin(NarrationJob, NarrationJob.material_id == Material.id)
        .options(load_only(Material.id, Material.title, Material.kind, Material.deleted_at))
        .execution_options(include_deleted=True))
    if course_id is not None:
        statement = statement.where(Material.course_instance_id == teacher_instance_id(db, user, course_id))
    if user.role != "admin":
        statement = statement.where(Material.owner_id.is_(None) | (Material.owner_id == user.id))
    return statement


def history_item(row: Row[*RunRow], db: Session, *, course_view: bool) -> dict[str, Any]:
    record, material, name, course_id, course_name, is_current, attempt_replaced = row
    item = snapshot(material, record, latest_db=db if is_current else None)
    progress = record.progress or {}
    superseded = bool(attempt_replaced and item["status"] in {"failed", "interrupted"})
    item.update(requested_by=name or "—", material_available=material.deleted_at is None,
                course_id=course_id, course_name=course_name, run_id=record.id,
                retried=bool(progress.get("retried")), superseded=superseded)
    if superseded:
        item.update(retryable=False, cancellable=False, retry_note="")
    elif not (course_view and is_current) or material.deleted_at is not None:
        item.update(retryable=False, cancellable=course_view and record.status in {"failed", "interrupted"}
                    and not item["queue_dismissed"], retry_note="")
    raw_request = progress.get("request")
    request = raw_request if isinstance(raw_request, dict) else {}
    only_pages = request.get("only_pages")
    if isinstance(only_pages, list) and only_pages and all(type(page) is int and page >= 1 for page in only_pages):
        ordered = sorted(set(only_pages))
        label = task_progress.page_label(ordered[:6])
        suffix = f"（共 {len(ordered)} 页）" if len(ordered) > 6 else ""
        item["scope"] = f"重试失败页 · {label}{suffix}"
    else:
        body = request.get("body")
        item["scope"] = (f"第 {request['page_no']} 页" if request.get("page_no") else
                         f"第 {body.get('first_page') or 1}–{body['last_page']} 页"
                         if isinstance(body, dict) and body.get("last_page") else "整份资料")
    return item


@global_router.get("/admin/synthesis/runs/{run_id}")
@router.get("/runs/{run_id}")
def get_task(run_id: int, db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
             course_id: int | None = None) -> dict[str, Any]:
    row = db.execute(visible_runs(db, user, course_id).where(NarrationRun.id == run_id)).one_or_none()
    if row is None:
        raise HTTPException(404, "任务记录不存在")
    return history_item(row, db, course_view=course_id is not None)


def _task_queries(db: Session, user: User, course_id: int | None, query: str) -> tuple[Select[*RunRow], Select, Subquery]:
    narration = visible_runs(db, user, course_id)
    studio = (select(CourseStudioJob, CourseInstance.name, Chapter.title, User.name)
              .join(CourseInstance, CourseInstance.id == CourseStudioJob.course_instance_id)
              .outerjoin(Chapter, (Chapter.id == CourseStudioJob.payload["chapter_id"].as_integer())
                         & (Chapter.course_instance_id == CourseInstance.id))
              .outerjoin(User, User.id == CourseStudioJob.requested_by))
    if course_id is not None:
        studio = studio.where(CourseInstance.id == course_id)
    studio_kinds = {"knowledge_extract": "AI 知识点抽取", "exercises_generate": "AI 智能出题",
                    "coding_exercises_generate": "AI 编程出题", "exam_fill_gaps": "AI 试卷补题",
                    "inserted_pages_generate": "AI 随堂补题", "video_export": "课件视频合成"}
    if query.strip():
        term = query.strip()
        narration = narration.where(Material.title.icontains(term, autoescape=True))
        studio = studio.where(Chapter.title.icontains(term, autoescape=True) | CourseInstance.name.icontains(term, autoescape=True)
                              | CourseStudioJob.kind.in_([k for k, name in studio_kinds.items() if term.casefold() in name.casefold()]))
    # Apply counts, filtering and pagination to one ordered index before loading detailed progress.
    studio_ended = CourseStudioJob.status.in_(("failed", "interrupted"))
    index = union_all(
        narration.with_only_columns(literal("narration").label("source"), cast(NarrationRun.id, String).label("key"),
                                    NarrationRun.started_at.label("moment"), history_state().label("state")),
        studio.with_only_columns(literal("studio"), CourseStudioJob.id, CourseStudioJob.created_at,
                                 case((CourseStudioJob.status == "queued", "running"),
                                      (studio_ended
                                       & func.coalesce(CourseStudioJob.progress["queue_dismissed"].as_boolean(), False), "cancelled"),
                                      (studio_ended
                                       & func.coalesce(CourseStudioJob.progress["retried"].as_boolean(), False), "superseded"),
                                      else_=CourseStudioJob.status)),
    ).subquery()
    return narration, studio, index


@global_router.get("/admin/synthesis/inbox")
@router.get("/inbox")
def task_inbox(db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
               course_id: int | None = None, details: bool = False) -> dict[str, Any]:
    from app.course_content.review_catalog import draft_summary

    narration, studio, index = _task_queries(db, user, course_id, "")
    # Count all active jobs, but keep the same detail windows as the drawer.
    running = index.c.state == "running"
    position = func.row_number().over(
        partition_by=running, order_by=[index.c.moment.desc(), index.c.source, index.c.key.desc()]
    )
    ranked = select(index.c.source, index.c.key, index.c.state, position.label("position"),
                    func.count().over(partition_by=running).label("total")).subquery()
    active = ranked.c.state == "running"
    refs = (select(ranked).where((active & (ranked.c.position <= (20 if details else 1)))
                                 | (~active & (ranked.c.position <= 30)))
            .order_by(ranked.c.position).execution_options(include_deleted=True))
    active_count = 0
    failed_keys: list[str] = []
    running_keys, history_keys = [], []
    for source, key, state, _, total in db.execute(refs):
        if state == "running":
            active_count = total
            running_keys.append((source, key))
        else:
            history_keys.append((source, key))
            if state in {"failed", "interrupted"}:
                failed_keys.append(f"{source}:{key}")
    result: dict[str, Any] = {
        "active_count": active_count,
        "failed_keys": failed_keys,
        "review": draft_summary(db, course_id, user) if course_id is not None else None,
    }
    if details:
        rows = _task_details(db, course_id, narration, studio, running_keys + history_keys)
        result["running"] = [rows[key] for key in running_keys if key in rows]
        result["history"] = [rows[key] for key in history_keys if key in rows]
    return result


@global_router.get("/admin/synthesis")
@router.get("")
def list_tasks(db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)],
               course_id: int | None = None,
               query: str = "", status: Literal["all", "running", "done", "failed", "interrupted", "cancelled"] = "all",
               view: Literal["all", "running", "history"] = "all",
               page: Annotated[int, Query(ge=1)] = 1, size: Annotated[int, Query(ge=1, le=100)] = 20) -> dict[str, Any]:
    narration, studio, index = _task_queries(db, user, course_id, query)
    counts: dict[str, int] = dict(db.execute(select(index.c.state, func.count()).group_by(index.c.state)
                             .execution_options(include_deleted=True)).all())
    refs = select(index.c.source, index.c.key)
    if view != "all":
        refs = refs.where(index.c.state == "running" if view == "running" else index.c.state != "running")
    if status != "all":
        refs = refs.where(index.c.state == status)
    total = sum(n for state, n in counts.items()
                if (view == "all" or (view == "running") == (state == "running"))
                and (status == "all" or state == status))
    window = (refs.order_by(index.c.moment.desc(), index.c.source, index.c.key.desc())
              .offset((page - 1) * size).limit(size).execution_options(include_deleted=True))
    keys = [(source, key) for source, key in db.execute(window)]
    rows = _task_details(db, course_id, narration, studio, keys)
    return {"items": [rows[key] for key in keys if key in rows], "total": total,
            "counts": {key: counts.get(key, 0) for key in ("running", "done", "failed", "interrupted", "cancelled")}}


def _task_details(db: Session, course_id: int | None, narration: Select[*RunRow], studio: Select,
                  keys: Sequence[tuple[str, str]]) -> dict[tuple[str, str], dict[str, Any]]:
    rows = {}
    narration_ids = [int(key) for source, key in keys if source == "narration"]
    if narration_ids:
        for row in db.execute(narration.where(NarrationRun.id.in_(narration_ids))):
            rows[("narration", str(row[0].id))] = history_item(row, db, course_view=course_id is not None)
    studio_ids = [key for source, key in keys if source == "studio"]
    if studio_ids:
        for job, course_name, chapter_title, requester in db.execute(studio.where(CourseStudioJob.id.in_(studio_ids))
                                                                     .execution_options(include_deleted=True)):
            mat_title = str((job.payload or {}).get("material_title") or "").strip()
            rows[("studio", job.id)] = {"source": "studio", "job": serialize_job(job), "title": mat_title or chapter_title or course_name,
                                        "course_name": course_name, "requested_by": requester or "—"}
    return rows


def cancel_ended_attempt(db: Session, material_id: int, started_at: datetime | None, *,
                         run_id: int | None = None, require_current: bool = False) -> NarrationJob | NarrationRun:
    # Match the worker's lock order. Re-read both rows after locking to fence a resumed or replaced attempt.
    current = None
    if started_at is not None:
        current = db.scalar(select(NarrationJob).where(NarrationJob.material_id == material_id, NarrationJob.started_at == started_at)
                            .with_for_update().execution_options(populate_existing=True))
    if require_current and current is None:
        raise HTTPException(409, "资料的当前任务已变化，请刷新队列")
    run_query = select(NarrationRun).where(NarrationRun.material_id == material_id)
    run_query = run_query.where(NarrationRun.id == run_id) if run_id is not None else run_query.where(NarrationRun.started_at == started_at)
    record = db.scalar(run_query.with_for_update().execution_options(populate_existing=True))
    attempt = current or record
    if attempt is None:
        raise HTTPException(404, "任务记录不存在")
    if attempt.status == "cancelled":
        return attempt
    raw_status = attempt.status
    if raw_status not in {"failed", "interrupted"}:
        raise HTTPException(409, "任务状态已变化，请刷新任务列表")
    timestamp = now()
    for row in (current, record):
        if row is not None:
            row.progress = {**(row.progress or {}), "queue_dismissed": True, "cancelled_from": raw_status}
            row.status = "cancelled"
            row.finished_at = row.finished_at or timestamp
    if record is not None:
        record.cancel_requested_at = record.cancel_requested_at or timestamp
    elif current is not None:
        repository.sync_run(db, current)
    db.commit()
    return attempt


@router.post("/runs/{run_id}/cancel")
@router.post("/runs/{run_id}/dismiss")
def cancel_run(course_id: int, run_id: int, db: Annotated[Session, Depends(get_db)],
               user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    teacher_instance_id(db, user, course_id, exclusive=True)
    row = db.execute(visible_runs(db, user, course_id).where(NarrationRun.id == run_id)).one_or_none()
    if row is None:
        raise HTTPException(404, "任务记录不存在")
    record = row[0]
    attempt = cancel_ended_attempt(db, record.material_id, record.started_at, run_id=record.id)
    return {"status": attempt.status, "queue_dismissed": True}


class RetryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_started_at: str


@router.post("/{material_id}/cancel")
def cancel_task(course_id: int, material_id: int, body: RetryInput,
                db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = visible_material(db, user, material_id, instance_id=teacher_instance_id(db, user, course_id))
    job = repository.job_of(db, material_id)
    if not job or not repository.same_attempt(job.started_at, body.expected_started_at):
        raise HTTPException(409, "资料的当前任务已变化，请刷新队列")
    if job.status in {"failed", "interrupted"}:
        attempt = cancel_ended_attempt(db, material_id, job.started_at, require_current=True)
        return snapshot(material, attempt)
    # Workers lock the job row while writing a window. Only take it without waiting
    # when we can remove an unclaimed request; an in-flight request uses the run row.
    pending = None
    if (job.progress or {}).get("queued"):
        pending = db.scalar(select(NarrationJob).where(NarrationJob.id == job.id,
            NarrationJob.started_at == job.started_at, NarrationJob.status == "running",
            NarrationJob.progress["queued"].as_boolean().is_(True)).with_for_update(skip_locked=True)
            .execution_options(populate_existing=True))
    record = db.scalar(select(NarrationRun).where(NarrationRun.material_id == material_id,
        NarrationRun.started_at == job.started_at).with_for_update().execution_options(populate_existing=True))
    if not record:
        raise HTTPException(409, "缺少该次执行记录，请刷新队列")
    current = snapshot(material, record)
    if current["status"] in {"cancelled", "cancelling"}:
        return current
    if current["status"] != "running" or not current["cancellable"]:
        raise HTTPException(409, "任务已结束或不支持取消，请刷新队列")
    record.cancel_requested_at = now()
    if pending:
        progress = pending.progress or {}
        pending.status, pending.finished_at, pending.message = "cancelled", now(), "任务已从等待队列移除"
        pending.progress = {**progress, "queued": False, "never_started": True,
                            "retry_fingerprint": progress.get("queued_fingerprint")}
        repository.sync_run(db, pending)
    db.commit()
    return snapshot(material, record)


@router.post("/{material_id}/retry")
def retry_task(course_id: int, material_id: int, body: RetryInput,
               db: Annotated[Session, Depends(get_db)], user: Annotated[User, Depends(require_teacher)]) -> dict[str, Any]:
    material = visible_material(db, user, material_id, instance_id=teacher_instance_id(db, user, course_id))
    job = repository.job_of(db, material_id)
    unavailable = "任务状态已变化或不支持直接重试，请刷新并打开资料核查"
    if not job or not job.started_at or not repository.same_attempt(job.started_at, body.expected_started_at):
        raise HTTPException(409, unavailable)
    progress = job.progress or {}
    args: dict[str, Any] = {"course_id": course_id, "material_id": material_id, "db": db, "user": user}
    command: Callable[..., object]
    try:
        request = progress["request"]
        if not isinstance(request, dict) or not isinstance(request.get("operation"), str):
            raise TypeError("invalid retry request")
        operation = request["operation"]
        if operation not in OPERATIONS:
            raise TypeError("invalid retry operation")
        if not _can_retry(repository.displayed_status(job), progress, operation):
            raise HTTPException(409, unavailable)
        saved_body = request.get("body")
        if saved_body is not None and not isinstance(saved_body, dict):
            raise TypeError("invalid retry body")
        for pages in (progress.get("retry_pages"), request.get("only_pages")):
            if pages is not None and (not isinstance(pages, list) or any(type(page) is not int or page < 1 for page in pages)):
                raise TypeError("invalid retry pages")
        if operation in {"generate_page", "audio_page"}:
            page_no = request["page_no"]
            if type(page_no) is not int or page_no < 1:
                raise TypeError("invalid retry page")
            args["page_no"] = page_no
        if operation == "generate_page":
            command = generate_narration
            args["body"] = PageGenerateInput(**request["body"])
        elif operation == "generate_range":
            command = generate_range
            generate_body = GenerateInput(**request["body"])
            if not 1 <= generate_body.first_page <= generate_body.last_page:
                raise TypeError("invalid retry range")
            args["body"] = generate_body
        elif operation == "audio_page":
            command = synthesize_audio
            args["force"] = PageAudioInput(**(saved_body or {})).force
        elif operation == "audio_batch":
            command = synthesize_audio_batch
            args["body"] = AudioBatchInput(**(saved_body or {}))
        elif operation == "pipeline":
            for saved in (progress, request):
                if "chain" in saved:
                    chain = saved["chain"]
                    if not isinstance(chain, list) or not chain or any(stage not in PIPELINE for stage in chain):
                        raise TypeError("invalid retry chain")
            if saved_body:
                GenerateInput(**saved_body)
            command = pipeline_deck
            args["resume"] = {"chain": progress.get("chain") or request.get("chain"), "body": saved_body}
        else:
            if saved_body:
                raise TypeError("unexpected retry body")
            command = digest_deck if operation == "digest" else calibrate_deck
            if operation == "digest":
                args["missing_only"] = request.get("missing_only") is True
    except (ValidationError, KeyError, TypeError) as exc:
        raise HTTPException(409, "任务参数不兼容或已损坏，请打开资料审校后重新发起") from exc

    raw_retry_pages = progress.get("retry_pages") or request.get("only_pages")
    db.info["narration_retry_expected"] = body.expected_started_at
    db.info["narration_retry_pages"] = sorted(set(raw_retry_pages)) if raw_retry_pages else None
    try:
        command(**args)
        return snapshot(material, repository.job_of(db, material_id))
    finally:
        db.info.pop("narration_retry_expected", None)
        db.info.pop("narration_retry_pages", None)
