"""The queue stores candidates privately until the teacher approves a version.

A work lease covers one small batch. A call row covers one physical model request.
The two lifetimes differ for isolated execution and independent blind solving.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..models import now, uid


class AuthoringJob(Base):
    __tablename__ = "authoring_jobs"
    __table_args__ = (
        UniqueConstraint("course_instance_id", "teacher_id", "request_id", name="uq_authoring_request"),
        Index("ix_authoring_inbox", "course_instance_id", "teacher_id", "status"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    course_instance_id: Mapped[int] = mapped_column(ForeignKey("course_instances.id", ondelete="CASCADE"))
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    request_id: Mapped[str] = mapped_column(String(100))
    digest: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(200))
    origin: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20))
    revision: Mapped[int] = mapped_column(default=1)
    counts: Mapped[dict[str, int]] = mapped_column(JSON, default=dict)
    settings: Mapped[dict[str, Any]] = mapped_column(JSON)
    context: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    pending_return: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AuthoringItem(Base):
    __tablename__ = "authoring_items"
    __table_args__ = (
        UniqueConstraint("job_id", "key", name="uq_authoring_slot"),
        Index("ix_authoring_due", "status", "due"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("authoring_jobs.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(100))
    ordinal: Mapped[int]
    version: Mapped[int] = mapped_column(default=1)
    status: Mapped[str] = mapped_column(String(20))
    plan: Mapped[dict[str, Any]] = mapped_column(JSON)
    evidence: Mapped[dict[str, Any]] = mapped_column(JSON)
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    checked: Mapped[bool] = mapped_column(default=False)
    skipped: Mapped[bool] = mapped_column(default=False)
    question_id: Mapped[str | None] = mapped_column(String(100))
    operation: Mapped[str] = mapped_column(String(20), default="generate")
    attempts: Mapped[int] = mapped_column(default=0)
    lease: Mapped[str | None] = mapped_column(String(36), index=True)
    expires: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    due: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuthoringAction(Base):
    __tablename__ = "authoring_actions"
    job_id: Mapped[str] = mapped_column(ForeignKey("authoring_jobs.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64))


class AuthoringCall(Base):
    __tablename__ = "authoring_calls"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    job_id: Mapped[str] = mapped_column(ForeignKey("authoring_jobs.id", ondelete="CASCADE"), index=True)
    lease: Mapped[str] = mapped_column(String(36))
    slot_keys: Mapped[list[str]] = mapped_column(JSON)
    provider_id: Mapped[str] = mapped_column(String(100), default="legacy", server_default="legacy")
    lane: Mapped[str] = mapped_column(String(20), default="generate", server_default="generate")
    attempt: Mapped[int] = mapped_column(default=1, server_default="1")
    model: Mapped[str] = mapped_column(String(200))
    reserved: Mapped[int]
    input_tokens: Mapped[int] = mapped_column(default=0)
    output_tokens: Mapped[int] = mapped_column(default=0)
    cache_hits: Mapped[int | None]
    status_code: Mapped[int | None]
    elapsed_ms: Mapped[int | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
    expires: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cooldown: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AuthoringTemplate(Base):
    __tablename__ = "authoring_templates"
    __table_args__ = (UniqueConstraint("course_instance_id", "teacher_id", "title", name="uq_authoring_template"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    course_instance_id: Mapped[int] = mapped_column(ForeignKey("course_instances.id", ondelete="CASCADE"))
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(80))
    text: Mapped[str] = mapped_column(String(3000))
    revision: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
