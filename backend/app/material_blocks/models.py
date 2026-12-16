from datetime import datetime
from typing import Any

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, JSON, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models import now, uid


class MaterialInsertedPage(Base):
    __tablename__ = "material_inserted_pages"
    __table_args__ = (
        UniqueConstraint("course_instance_id", "stable_id", name="uq_inserted_page_stable"),
        Index("ix_material_inserted_pages_mat_pos", "material_id", "after_page_no", "sort_order"),
        CheckConstraint("after_page_no >= 1", name="ck_material_inserted_pages_anchor"),
        {"sqlite_autoincrement": True},
    )

    stable_id: Mapped[str | None] = mapped_column(String(100), default=uid)
    id: Mapped[int] = mapped_column(primary_key=True)
    course_instance_id: Mapped[int] = mapped_column(ForeignKey("course_instances.id", ondelete="CASCADE"), index=True)
    material_id: Mapped[int] = mapped_column(ForeignKey("materials.id", ondelete="CASCADE"), index=True)
    after_page_no: Mapped[int]
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    block_type: Mapped[str] = mapped_column(String(32), default="exercise", server_default="exercise")
    title: Mapped[str] = mapped_column(String(200), default="", server_default="")
    knowledge_point_id: Mapped[int | None] = mapped_column(ForeignKey("knowledge_points.id", ondelete="SET NULL"), index=True)
    review_page_no: Mapped[int | None]
    config: Mapped[dict[str, list[str]]] = mapped_column(JSON, default=dict)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class MaterialExerciseAttempt(Base):
    __tablename__ = "material_exercise_attempts"
    __table_args__ = (
        UniqueConstraint("user_id", "classroom_id", "idempotency_key", name="uq_mat_ex_attempt_idem"),
        Index("ix_mat_ex_attempt_class_mat", "classroom_id", "material_id"),
        Index("ix_mat_ex_attempt_lookup", "classroom_id", "user_id", "chapter_id", "inserted_page_id", "question_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"))
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    material_id: Mapped[int] = mapped_column(ForeignKey("materials.id"), index=True)
    inserted_page_id: Mapped[int | None] = mapped_column(ForeignKey("material_inserted_pages.id", ondelete="SET NULL"), index=True)
    after_page_no: Mapped[int]
    knowledge_point_id: Mapped[int | None] = mapped_column(ForeignKey("knowledge_points.id", ondelete="SET NULL"), index=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"), index=True)
    question_revision: Mapped[int | None]
    idempotency_key: Mapped[str] = mapped_column(String(100))
    attempt_no: Mapped[int]
    is_first_attempt: Mapped[bool] = mapped_column(default=True, server_default=text("true"))
    answer: Mapped[str | bool | list[str]] = mapped_column(JSON)
    is_correct: Mapped[bool]
    feedback: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)
    # Preserve the original response to a retry, even after edits or removal of the page.
    receipt: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
