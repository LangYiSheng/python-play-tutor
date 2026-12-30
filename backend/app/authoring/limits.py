"""Database-wide permits for actual HTTP calls, independent of worker processes."""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, case, func, select, text
from sqlalchemy.orm import Session, sessionmaker

from ..integration_models import AssistantModelSettings
from ..models import CourseInstance, User, now, uid
from ..teacher_scope import own_course
from .models import AuthoringCall as Call
from .models import AuthoringItem as Item
from .models import AuthoringJob as Job


def setting(name: str, default: int, maximum: int) -> int:
    value = int(os.environ.get(f"REBORN_AUTHORING_{name}", default))
    if not 1 <= value <= maximum:
        raise ValueError(f"REBORN_AUTHORING_{name} must be between 1 and {maximum}")
    return value


SETTINGS_ID = 5
LANES = ("generate", "revise", "plan", "review")


def lane_for(operation: str) -> str:
    if operation in ("revise", "replace"):
        return "revise"
    if operation in ("ai_review", "blind_review", "solve", "review"):
        return "review"
    return "plan" if operation == "plan" else "generate"


class ProviderCap(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)
    parallel: int = Field(default=10, ge=1, le=32)
    rpm: int = Field(default=60, ge=1, le=10000)
    tpm: int = Field(default=2000000, ge=1, le=100000000)


class Limits(ProviderCap):
    teacher: int = Field(default=10, ge=1, le=32)
    job: int = Field(default=8, ge=1, le=32)
    generate: int = Field(default=8, ge=1, le=32)
    revise: int = Field(default=2, ge=1, le=32)
    plan: int = Field(default=2, ge=1, le=32)
    review: int = Field(default=3, ge=1, le=32)
    interactive_reserve: int = Field(default=2, ge=0, le=31)
    teacher_day: int = Field(default=10000000, ge=1, le=100000000)
    course_day: int = Field(default=30000000, ge=1, le=500000000)
    providers: dict[str, ProviderCap] = Field(default_factory=dict, max_length=100)

    def lane_cap(self, lane: str) -> int:
        return {"generate": self.generate, "revise": self.revise, "plan": self.plan, "review": self.review}[lane]

    @classmethod
    def configured(cls, db: Session | None = None) -> Limits:
        if db is not None and (row := db.get(AssistantModelSettings, SETTINGS_ID)) is not None:
            return cls.model_validate(row.configuration)
        parallel = setting("PARALLEL", 10, 32)
        return cls(
            parallel=parallel,
            interactive_reserve=min(2, parallel - 1),
            teacher=setting("TEACHER_PARALLEL", 10, 32),
            job=setting("JOB_PARALLEL", 8, 32),
            rpm=setting("RPM", 60, 10000),
            tpm=setting("TPM", 2000000, 100000000),
            teacher_day=setting("TEACHER_DAILY_TOKENS", 10000000, 100000000),
            course_day=setting("COURSE_DAILY_TOKENS", 30000000, 500000000),
        )


def fence(db: Session) -> None:
    # Serialise only the reservation/claim transaction. Never hold a lock during I/O.
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(41730, 1)"))
    else:
        db.execute(text("UPDATE authoring_jobs SET revision=revision WHERE 1=0"))


def aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def provider_capacity(db: Session, at: datetime, provider_id: str, limit: int) -> int:
    # A throttled provider must not stall independent providers.
    recent = db.scalar(select(func.max(Call.cooldown)).where(Call.provider_id == provider_id, Call.cooldown > at - timedelta(minutes=1)))
    if recent and aware(recent) > at:
        raise Defer(aware(recent))
    return max(1, limit // 2) if recent else limit


class LostLease(RuntimeError):
    pass


class Defer(RuntimeError):
    def __init__(self, until: datetime):
        self.until = until


class BudgetExceeded(RuntimeError):
    pass


@dataclass(frozen=True)
class Work:
    job_id: str
    teacher_id: int
    course_id: int
    lease: str
    keys: tuple[str, ...]
    lane: str = "generate"
    attempt: int = 1


def owner(db: Session, work: Work, *, exclusive: bool = False) -> User:
    user = db.get(User, work.teacher_id)
    if not user or user.disabled or user.role not in ("teacher", "admin"):
        from fastapi import HTTPException

        raise HTTPException(403, "教师账号不可用")
    own_course(db, user, work.course_id, exclusive=exclusive)
    return user


def _allow(db: Session, work: Work, limits: Limits, cost: int, at: datetime, lane: str, provider_id: str) -> None:
    provider = limits.providers.get(provider_id) or limits
    capacity = provider_capacity(db, at, provider_id, min(limits.parallel, provider.parallel))
    active = db.execute(
        select(Call.job_id, Job.teacher_id, Call.lane, Call.provider_id).join(Job).where(Call.finished_at.is_(None), Call.expires > at)
    ).all()
    # Reserve one place per interactive operation when possible. This is
    # evaluated for the resulting mix, so starting them first is safe too.
    interactive = {"plan", "revise"} - {row.lane for row in active} - {lane}
    protected = len(interactive) if limits.interactive_reserve >= 2 else 0
    if lane in ("generate", "review"):
        protected = max(protected, limits.interactive_reserve - sum(row.lane in ("plan", "revise") for row in active))
    if (
        len(active) >= max(1, limits.parallel - protected)
        or sum(row.provider_id == provider_id for row in active) >= capacity
        or sum(row.lane == lane for row in active) >= limits.lane_cap(lane)
        or sum(row.job_id == work.job_id for row in active) >= limits.job
        or sum(row.teacher_id == work.teacher_id for row in active) >= limits.teacher
    ):
        raise Defer(at + timedelta(seconds=1))
    day = at.replace(hour=0, minute=0, second=0, microsecond=0)
    minute = at - timedelta(minutes=1)
    # A request whose usage was not returned, including a crashed worker, remains
    # charged at the reservation. Cache discounts never affect admission.
    actual = Call.input_tokens + Call.output_tokens
    tokens = case((and_(Call.finished_at.is_not(None), actual > 0), actual), else_=Call.reserved)
    recent = Call.created_at > minute
    local = and_(recent, Call.provider_id == provider_id)
    count, used, oldest, provider_count, provider_used, provider_oldest, teacher, course = db.execute(
        select(
            func.count().filter(recent),
            func.sum(tokens).filter(recent),
            func.min(Call.created_at).filter(recent),
            func.count().filter(local),
            func.sum(tokens).filter(local),
            func.min(Call.created_at).filter(local),
            func.sum(tokens).filter(Call.created_at >= day, Job.teacher_id == work.teacher_id),
            func.sum(tokens).filter(Call.created_at >= day, Job.course_instance_id == work.course_id),
        )
        .select_from(Call)
        .join(Job)
        .where(Call.created_at >= min(day, minute))
    ).one()
    if (teacher or 0) + cost > limits.teacher_day or (course or 0) + cost > limits.course_day:
        raise BudgetExceeded("今日出题额度不足，请明日重试或联系管理员")
    if cost > min(limits.tpm, provider.tpm):
        raise BudgetExceeded("本次资料超过每分钟 Token 预算，请减少引用")
    if count >= limits.rpm or (used or 0) + cost > limits.tpm:
        raise Defer(aware(oldest) + timedelta(seconds=61))
    if provider_count >= provider.rpm or (provider_used or 0) + cost > provider.tpm:
        raise Defer(aware(provider_oldest) + timedelta(seconds=61))


def _tokens(value: object) -> int:
    return min(100000000, max(0, value)) if type(value) is int else 0


Factory = Callable[[], Session]


class Observer:
    def __init__(self, factory: Factory, work: Work, limits: Limits | None, ttl: int) -> None:
        self.factory = factory
        self.work = work
        self.limits = limits
        self.ttl = ttl
        self.sent = 0
        self.last_status: int | None = None
        self.call_id: str | None = None
        self.lane = work.lane
        self.provider_id = "legacy"
        self.retry_after: int | None = None

    def set_route(self, task: str, provider_id: str) -> None:
        lane = lane_for(task)
        self.lane = self.work.lane if lane == "generate" else lane
        self.provider_id = provider_id

    def _current(self, db: Session, *, lock: bool = False) -> None:
        query = select(Job.id).where(
            Job.id == self.work.job_id, Job.status == "running", Job.teacher_id == self.work.teacher_id, Job.course_instance_id == self.work.course_id
        )
        if not db.scalar(query.with_for_update() if lock else query):
            raise LostLease()
        active = set(
            db.scalars(
                select(Item.key).where(Item.job_id == self.work.job_id, Item.status == "running", Item.lease == self.work.lease, Item.expires > now())
            )
        )
        if active != set(self.work.keys):
            raise LostLease()

    def check(self) -> None:
        with self.factory() as db:
            self._current(db)

    def before(self, model: str, max_tokens: int, input_chars: int) -> None:
        with self.factory() as db:
            fence(db)
            owner(db, self.work)
            self._current(db, lock=True)
            at = now()
            cost = 256 + input_chars * 2 + max_tokens
            _allow(db, self.work, self.limits or Limits.configured(db), cost, at, self.lane, self.provider_id)
            row = Call(
                job_id=self.work.job_id,
                lease=self.work.lease,
                slot_keys=list(self.work.keys),
                provider_id=self.provider_id,
                lane=self.lane,
                attempt=self.work.attempt + (self.sent if self.work.lane == "plan" else 0),
                model=model[:200],
                reserved=cost,
                created_at=at,
                expires=at + timedelta(seconds=self.ttl),
            )
            db.add(row)
            db.flush()
            self.call_id = row.id
            db.commit()
            self.sent += 1
            self.last_status = None
            self.retry_after = None

    def after(self, status_code: int | None, usage: dict, elapsed: float, retry_after: float | None) -> None:
        self.last_status = status_code
        with self.factory() as db:
            if status_code == 429 or retry_after:
                fence(db)
            row = db.get(Call, self.call_id)
            if row is None:
                return
            row.finished_at = now()
            row.status_code = status_code
            row.elapsed_ms = int(elapsed * 1000)
            row.input_tokens = _tokens(usage.get("prompt_tokens"))
            row.output_tokens = _tokens(usage.get("completion_tokens"))
            if "cache_hit_tokens" in usage:
                row.cache_hits = min(_tokens(usage["cache_hit_tokens"]), row.input_tokens)
            if status_code == 429 or (retry_after and status_code == 503):
                self.retry_after = int(max(1, min(86400, retry_after or 15)))
                row.cooldown = row.finished_at + timedelta(seconds=self.retry_after)
            db.commit()


class AllocationObserver(Observer):
    """A teacher's synchronous planning request shares the same physical permits.

    A non-interactive, zero-slot receipt gives it the same course and teacher
    accounting as background generation. It never appears in the teacher inbox.
    """

    def __init__(self, db: Session, teacher: int, course: int, revision: int, timeout: int) -> None:
        work = Work(uid(), teacher, course, uid(), (), "plan")
        super().__init__(sessionmaker(db.get_bind()), work, None, max(180, timeout + 60))
        self.revision = revision

    def _current(self, db: Session, *, lock: bool = False) -> None:
        course = db.get(CourseInstance, self.work.course_id)
        if course is None or course.revision != self.revision:
            raise LostLease()
        if lock and not self.sent:
            db.add(
                Job(
                    id=self.work.job_id,
                    teacher_id=self.work.teacher_id,
                    course_instance_id=self.work.course_id,
                    request_id=self.work.lease,
                    digest=self.work.lease,
                    origin="allocation",
                    title="智能配题",
                    settings={},
                    status="done",
                )
            )
            db.flush()
