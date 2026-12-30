"""Read-only cross-class AI statistics. Never join a request to today's roster."""

from datetime import UTC, date, datetime, time, timedelta, timezone
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import Date, and_, case, cast, distinct, func, literal, or_, select
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..db import get_db
from ..integration_models import AssistantCall as Turn
from ..model_catalog import provider_names
from ..models import Classroom, CourseInstance, TownPreviewStudent, User, now
from .limits import LANES, Limits, aware, lane_for
from .models import AuthoringCall as Call
from .models import AuthoringItem as Item

router = APIRouter(dependencies=[Depends(require_admin)])
BEIJING = timezone(timedelta(hours=8))


def _teacher(start: datetime, end: datetime, at: datetime, lane: str, provider: str, search: str) -> Any:
    tokens = Call.input_tokens + Call.output_tokens
    measured = and_(Call.finished_at.is_not(None), tokens > 0)
    running = and_(Call.finished_at.is_(None), Call.expires > at)
    records = select(
        Call.created_at, Call.lane, Call.provider_id, Call.model,
        running.label("running"),
        (~running & or_(Call.status_code.is_(None), Call.status_code >= 400)).label("failed"),
        Call.elapsed_ms, Call.cache_hits, Call.cooldown, Call.attempt,
        literal(1).label("model_calls"),
        case((measured, tokens)).label("tokens"),
        case((measured, Call.input_tokens)).label("incoming"),
        case((measured, Call.output_tokens)).label("outgoing"),
        case((measured, tokens), else_=Call.reserved).label("budget"),
        (~measured & ~running).label("missing"),
    ).where(Call.created_at >= start, Call.created_at < end)
    if lane:
        records = records.where(Call.lane == lane)
    if provider:
        records = records.where(Call.provider_id == provider)
    if search:
        records = records.where(Call.model.icontains(search, autoescape=True))
    return records.subquery()


def _student(start: datetime, end: datetime, classroom: int | None, search: str, students: bool) -> Any:
    running = Turn.status.in_(("running", "cancel_requested"))
    budget = case((running & (Turn.reserved_tokens > Turn.tokens), Turn.reserved_tokens), else_=Turn.tokens)
    # Interrupted turns and historical rows may have only a quota debit.
    incomplete = or_(Turn.reported_tokens.is_(None), Turn.measured_calls.is_(None), Turn.measured_calls < Turn.model_calls)
    records = (
        select(
            Turn.created_at, Turn.classroom_id, Turn.user_id, Turn.model_calls,
            Classroom.name.label("classroom"), CourseInstance.name.label("course"),
            User.name.label("student"), User.student_id,
            running.label("running"), Turn.status.in_(("failed", "interrupted")).label("failed"),
            case((Turn.elapsed_ms > 0, Turn.elapsed_ms)).label("elapsed_ms"),
            Turn.reported_tokens.label("tokens"), Turn.input_tokens.label("incoming"), Turn.output_tokens.label("outgoing"),
            budget.label("budget"), (incomplete & ~running).label("missing"),
        )
        .select_from(Turn)
        .join(User, User.id == Turn.user_id)
        .join(Classroom, Classroom.id == Turn.classroom_id)
        .join(CourseInstance, CourseInstance.id == Classroom.course_id)
        .where(
            Turn.created_at >= start, Turn.created_at < end,
            ~Turn.user_id.in_(select(TownPreviewStudent.student_user_id)),
        )
    )
    if classroom is not None:
        records = records.where(Turn.classroom_id == classroom)
    if search:
        columns = (User.name, User.student_id) if students else (Classroom.name, CourseInstance.name)
        records = records.where(or_(*(c.icontains(search, autoescape=True) for c in columns)))
    return records.subquery()


def _metrics(r: Any, teacher: bool, at: datetime) -> list[Any]:
    metrics = [
        func.count().label("requests"),
        func.coalesce(func.sum(r.model_calls), 0).label("model_calls"),
        func.count().filter(r.running).label("active"),
        func.count().filter(r.failed).label("failed"),
        func.count().filter(r.missing).label("missing"),
        func.avg(r.elapsed_ms).label("avg_ms"),
        func.sum(r.tokens).label("tokens"),
        func.sum(r.incoming).label("input"),
        func.sum(r.outgoing).label("output"),
        func.coalesce(func.sum(r.budget), 0).label("budget"),
    ]
    if teacher:
        metrics.extend([
            func.count().filter(r.attempt == 0).label("untracked"),
            func.count().filter(r.attempt > 1).label("retries"),
            func.sum(r.cache_hits).label("cached"),
            func.max(r.cooldown).filter(r.cooldown > at).label("cooldown"),
        ])
    else:
        metrics.extend([
            func.count(distinct(r.user_id)).label("students"),
            func.count(distinct(r.classroom_id)).label("classes"),
        ])
    return metrics


def _slot(db: Session, r: Any, hourly: bool) -> Any:
    if db.get_bind().dialect.name == "postgresql":
        local = func.timezone("Asia/Shanghai", r.created_at)
        return func.to_char(local, "HH24") if hourly else cast(local, Date)
    return func.strftime("%H" if hourly else "%Y-%m-%d", r.created_at, "+8 hours")


def _row(row: Any) -> dict:
    result = dict(row)
    if result.get("cooldown"):
        result["cooldown"] = aware(result["cooldown"])
    if result.get("avg_ms") is not None:
        result["avg_ms"] = round(result["avg_ms"])
    return result


@router.get("/report")
def report(
    db: Annotated[Session, Depends(get_db)],
    view: Literal["features", "models", "classes", "students"],
    start: date,
    end: date,
    page: Annotated[int, Query(ge=1, le=1000000)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 10,
    sort: Literal["tokens", "budget", "requests", "failed", "avg_ms", "model_calls"] = "tokens",
    order: Literal["desc", "asc"] = "desc",
    lane: str = "",
    provider: Annotated[str, Query(max_length=100)] = "",
    classroom: Annotated[int | None, Query(ge=1)] = None,
    search: Annotated[str, Query(max_length=100)] = "",
) -> dict:
    if end < start or (end - start).days > 365 or start.year < 1970 or end.year > 9998:
        raise HTTPException(422, "请选择不超过 366 天的有效日期范围")
    if lane and lane not in (*LANES, "legacy"):
        raise HTTPException(422, "请选择有效的命题功能")
    begin = datetime.combine(start, time.min, BEIJING).astimezone(UTC)
    until = datetime.combine(end + timedelta(days=1), time.min, BEIJING).astimezone(UTC)
    at = now()
    teacher = view in ("features", "models")
    extra: dict[str, Any] = {}
    if teacher:
        r = _teacher(begin, until, at, lane, provider, search.strip()).c
        groups = [r.lane] if view == "features" else [r.provider_id, r.model, r.lane]
        names = provider_names(db)
        ids = db.scalars(select(Call.provider_id).where(Call.created_at >= begin, Call.created_at < until).distinct())
        extra["providers"] = {pid: names.get(pid, "已移除的服务商") for pid in sorted(ids)}
        limits = Limits.configured(db)
        active = dict(db.execute(
            select(Call.lane, func.count()).where(Call.finished_at.is_(None), Call.expires > at).group_by(Call.lane)
        ).all())
        waiting: dict[str, int] = {}
        for operation, count in db.execute(select(Item.operation, func.count()).where(Item.status == "queued").group_by(Item.operation)):
            key = lane_for(operation)
            waiting[key] = waiting.get(key, 0) + count
        extra["live"] = {
            "active": active, "waiting": waiting, "parallel": limits.parallel,
            "lanes": {key: limits.lane_cap(key) for key in LANES},
        }
    else:
        r = _student(begin, until, classroom, search.strip(), view == "students").c
        groups = [r.classroom_id, r.classroom, r.course]
        if view == "students":
            groups.extend([r.user_id, r.student, r.student_id])
    metrics = _metrics(r, teacher, at)
    summary = _row(db.execute(select(*metrics)).mappings().one())
    bucket = _slot(db, r, start == end)
    series = db.execute(
        select(bucket.label("date"), func.count().label("requests"), func.sum(r.tokens).label("tokens"), func.sum(r.budget).label("budget"))
        .group_by(bucket).order_by(bucket)
    ).mappings()
    trend = [dict(row) for row in series]
    grouped = select(*groups, *metrics).group_by(*groups).subquery()
    priority = grouped.c[sort]
    ranking = priority.desc() if order == "desc" else priority.asc()
    total = int(db.scalar(select(func.count()).select_from(grouped)) or 0)
    page = min(page, max(1, (total + size - 1) // size))
    rows = db.execute(
        select(grouped).order_by(ranking.nulls_last(), *(grouped.c[col.key] for col in groups))
        .offset((page - 1) * size).limit(size)
    ).mappings()
    return {
        "summary": summary, "trend": trend, "rows": [_row(row) for row in rows],
        "page": page, "total": total, "as_of": at, **extra,
    }
