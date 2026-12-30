"""Admin-only limits and aggregate usage. No material or credential data."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session

from .. import assistant_limits
from ..auth import require_admin
from ..db import get_db
from ..integration_models import AssistantModelSettings
from ..model_catalog import GROUPS, provider_for, provider_names
from ..models import now
from . import usage
from .limits import SETTINGS_ID, Limits, aware, fence, lane_for
from .models import AuthoringCall as Call
from .models import AuthoringItem as Item

router = APIRouter(prefix="/teacher/authoring-limits", tags=["service-settings"], dependencies=[Depends(require_admin)])
router.include_router(assistant_limits.router)
router.include_router(usage.router)
Database = Annotated[Session, Depends(get_db)]


class Update(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0)
    limits: Limits


def _usage(db: Session) -> list[dict]:
    at = now()
    today = Call.created_at >= at.replace(hour=0, minute=0, second=0, microsecond=0)
    running = and_(Call.finished_at.is_(None), Call.expires > at)
    failure = or_(Call.status_code.is_(None), Call.status_code >= 400)
    tokens = Call.input_tokens + Call.output_tokens
    # Missing usage (timeout, expired lease, etc.) counts at reservation value.
    charged = case((and_(Call.finished_at.is_not(None), tokens > 0), tokens), else_=Call.reserved)
    rows = db.execute(
        select(
            Call.lane, Call.provider_id, Call.model,
            func.count().filter(running).label("running"),
            func.count().filter(today).label("requests"),
            func.count().filter(today, failure, ~running).label("failed"),
            func.count().filter(today, Call.attempt == 0).label("untracked"),
            func.count().filter(today, Call.attempt > 1).label("retry_calls"),
            func.coalesce(func.sum(charged).filter(today), 0).label("tokens"),
            func.coalesce(func.sum(charged).filter(today, tokens == 0), 0).label("reserved"),
            func.sum(Call.cache_hits).filter(today).label("cached"),
            func.count(Call.elapsed_ms).filter(today).label("timed"),
            func.coalesce(func.sum(Call.elapsed_ms).filter(today), 0).label("elapsed_ms"),
            func.max(Call.cooldown).filter(Call.cooldown > at).label("cooldown"),
        )
        .where(or_(today, running, Call.cooldown > at))
        .group_by(Call.lane, Call.provider_id, Call.model)
        .order_by(Call.lane, Call.provider_id, Call.model)
    )
    return [{**row, "cooldown": aware(row["cooldown"]) if row["cooldown"] else None} for row in rows.mappings()]


@router.get("")
def read_limits(db: Database) -> dict:
    row = db.get(AssistantModelSettings, SETTINGS_ID)
    limits = Limits.configured(db)
    names = provider_names(db)
    active = {provider_for(db, task) for task in GROUPS["authoring"][1]}
    usage = _usage(db)
    providers = active | set(limits.providers) | {r["provider_id"] for r in usage}
    waiting: dict[str, int] = {}
    for operation, count in db.execute(select(Item.operation, func.count()).where(Item.status == "queued").group_by(Item.operation)):
        lane = lane_for(operation)
        waiting[lane] = waiting.get(lane, 0) + count
    return {
        "revision": row.revision if row else 0,
        "limits": limits.model_copy(update={"providers": {k: v for k, v in limits.providers.items() if k in names}}),
        "providers": {pid: names[pid] for pid in sorted(providers) if pid in names},
        "usage": usage,
        "waiting": waiting,
    }


@router.put("")
def save_limits(body: Update, db: Database) -> dict:
    if body.limits.interactive_reserve >= body.limits.parallel:
        raise HTTPException(422, "请至少为生成和复审留出 1 个并发位置。")
    fence(db)
    row = db.get(AssistantModelSettings, SETTINGS_ID)
    if (row.revision if row else 0) != body.revision:
        raise HTTPException(409, "其他管理员已修改命题限额，请刷新后再保存")
    if set(body.limits.providers) - provider_names(db).keys():
        raise HTTPException(409, "服务商列表已变化，请刷新后再保存")
    if row is None:
        row = AssistantModelSettings(id=SETTINGS_ID)
        db.add(row)
    row.revision = body.revision + 1
    row.configuration = body.limits.model_dump()
    db.commit()
    return read_limits(db)
