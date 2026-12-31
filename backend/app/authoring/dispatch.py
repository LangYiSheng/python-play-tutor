"""Short, serialised claims across all worker processes; no threads per question."""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta

from sqlalchemy import Row, func, select
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import now, uid
from ..question_types import CORE_OBJECTIVE_KINDS
from ..service_connections import configuration
from . import service
from .contracts import MAX_BASIC_BATCH, basic_budget
from .evidence import MAX_BATCH_CHARS, page_lengths
from .limits import Factory, Limits, Work, aware, fence, lane_for
from .models import AuthoringCall as Call
from .models import AuthoringItem as Item
from .models import AuthoringJob as Job

LEASE_SECONDS = 180


def fail(item: Item, reason: str) -> None:
    operation = item.operation
    service.restore(item)
    item.status = "review" if item.result.get("question") else "failed"
    first = item.result.get("retry_reason")
    if first and first != reason:
        reason = f"首次未通过：{first} 重试未通过：{reason}"
    if item.status == "review":
        label = {"ai_review": "AI 复审", "revise": "AI 改题"}.get(operation, "换题")
        kept = "上一稿" if item.result.get("suggestion") else "原题"
        reason = f"{label}未完成，已保留{kept}。{reason}"
    item.result = {**{k: v for k, v in item.result.items() if k not in ("retry_reason", "_resume")}, "error": reason}
    item.version += 1
    item.expires = item.lease = None


def _recover(db: Session, at: datetime) -> None:
    expired = select(Item.job_id).where(Item.status == "running", Item.expires <= at)
    for job in db.scalars(select(Job).where(Job.id.in_(expired)).order_by(Job.id).with_for_update()):
        items = service.items_for(db, job.id)
        changed = False
        for item in items:
            if item.status != "running" or item.expires is None or aware(item.expires) > at:
                continue
            # No call receipt means the process never received a model permit.
            # Once a permit was issued, only an explicit teacher retry can bill again.
            sent = db.scalar(select(Call.id).where(Call.job_id == job.id, Call.lease == item.lease).limit(1))
            if sent:
                fail(item, "生成中断，未能确认模型结果。请核对用量后重试。")
            else:
                item.status = "queued"
                item.lease = item.expires = None
                item.attempts = max(0, item.attempts - 1)
                item.version += 1
            changed = True
        if changed:
            service.refresh(job, items)
    db.flush()


def _fit(first: Item, other: Item) -> bool:
    if (
        other.plan["kind"] not in CORE_OBJECTIVE_KINDS
        or first.plan["kind"] not in CORE_OBJECTIVE_KINDS
        or other.operation != "generate"
        or first.operation != "generate"
        or "_resume" in first.result
        or "_resume" in other.result
    ):
        return False
    return (
        first.plan["chapter_id"] == other.plan["chapter_id"]
        and first.plan.get("_submission") == other.plan.get("_submission")
        and first.plan.get("after_page_no") == other.plan.get("after_page_no")
        and first.evidence["rules"] == other.evidence["rules"]
        and first.attempts == other.attempts
    )


def _size(items: list[Item]) -> int:
    pages = page_lengths(items)
    return int(sum(pages.values())) + sum(len(q) for i, it in enumerate(items) for g, _, _, q, _ in it.evidence["refs"] if i == 0 or g != "batch")


def pack(items: list[Item], max_tokens: int) -> list[Item]:
    first = items[0]
    batch = [first]
    maximum = 2 if first.attempts else MAX_BASIC_BATCH
    for other in items[1:]:
        if len(batch) >= maximum or basic_budget(len(batch) + 1) > max_tokens:
            break
        if _fit(first, other) and _size([*batch, other]) <= MAX_BATCH_CHARS:
            batch.append(other)
    return batch


def _choose(db: Session, at: datetime, limits: Limits) -> tuple[str, str] | None:
    active = db.execute(select(Item.lease, Job.id, Job.teacher_id, Item.operation).join(Job).where(Item.status == "running").distinct()).all()
    if len(active) >= limits.parallel:
        return None
    busy_teacher = Counter(row.teacher_id for row in active)
    busy_job = Counter(row.id for row in active)
    busy_lane = Counter(lane_for(row.operation) for row in active)
    # Teacher round robin (including a teacher with many small jobs). Within a
    # teacher, let a trial/judgment jump a bounded distance ahead of a large batch.
    last = dict(db.execute(select(Job.teacher_id, func.max(Job.dispatched_at)).where(Job.status.in_(service.ACTIVE)).group_by(Job.teacher_id)).all())
    due = db.execute(
        select(Job.id, Job.teacher_id, Job.dispatched_at, func.min(Item.due), func.count(), Item.operation)
        .join(Item)
        .where(Job.status.in_(service.ACTIVE), Item.status == "queued", Item.due <= at)
        .group_by(Job.id, Job.teacher_id, Job.dispatched_at, Item.operation)
    ).all()
    never = datetime.min.replace(tzinfo=UTC)

    def score(row: Row) -> tuple[int, datetime, datetime, str]:
        job, teacher, dispatched, wait, size, operation = row
        recent = last.get(teacher)
        return (
            busy_teacher[teacher],
            aware(recent) if recent else never,
            max(aware(wait), aware(dispatched) if dispatched else never) - timedelta(seconds=15 if operation != "generate" else 10 if size == 1 else 0),
            job,
        )

    eligible = [
        row for row in due
        if busy_teacher[row.teacher_id] < limits.teacher
        and busy_job[row.id] < limits.job
        and busy_lane[lane_for(row.operation)] < limits.lane_cap(lane_for(row.operation))
    ]
    if not eligible:
        return None
    chosen = min(eligible, key=score)
    return chosen.id, chosen.operation


def claim(factory: Factory = SessionLocal, limits: Limits | None = None) -> Work | None:
    with factory() as db:
        # Fast path while idle. No advisory locks and no SQLite write in this case.
        at = now()
        if not db.scalar(
            select(Item.id).where(((Item.status == "queued") & (Item.due <= at)) | ((Item.status == "running") & (Item.expires <= at))).limit(1)
        ):
            return None
        fence(db)
        at = now()
        _recover(db, at)
        choice = _choose(db, at, limits or Limits.configured(db))
        if not choice:
            db.commit()
            return None
        key, operation = choice
        job = db.scalar(select(Job).where(Job.id == key).with_for_update())
        if not job or job.status not in service.ACTIVE:
            db.commit()
            return None
        items = service.items_for(db, key)
        waiting = [it for it in items if it.status == "queued" and it.operation == operation and aware(it.due) <= at]
        if not waiting:
            db.commit()
            return None
        settings = configuration("authoring", db, include_key=False)
        batch = pack(waiting, int(settings.get("max_tokens") or 8000))
        work = Work(job.id, job.teacher_id, job.course_instance_id, uid(), tuple(it.key for it in batch), lane_for(operation), batch[0].attempts + 1)
        for it in batch:
            it.status = "running"
            it.attempts += 1
            it.version += 1
            it.lease = work.lease
            it.expires = at + timedelta(seconds=LEASE_SECONDS)
        job.dispatched_at = at
        service.refresh(job, items)
        db.commit()
        return work
