"""Adapters bridging pure Course Studio engine logic with Reborn settings, scoping, and storage."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, cast

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import service_connections
from ..models import Chapter, Material, User
from ..narration import repository
from ..teacher_scope import commit_content, require_scope
from .engine.llm import LLMClient


def visible_query(model: Any, instance_id: int, user: User) -> Any:
    """Build course-scoped SELECT filtering private rows for non-admin teachers."""
    stmt = select(model).where(model.course_instance_id == instance_id)
    if model.__tablename__ == "questions":
        stmt = stmt.where(model.origin != "student")
    if user.role != "admin" and hasattr(model, "owner_id"):
        stmt = stmt.where(model.owner_id.is_(None) | (model.owner_id == user.id))
    return stmt


def authoring_chapter(db: Session, user: User, chapter_id: int, instance_id: int) -> Chapter:
    """Resolve one chapter inside instance_id and enforce teacher authoring access."""
    chapter = cast(Chapter, require_scope(db.get(Chapter, chapter_id), instance_id))
    if user.role != "admin" and chapter.owner_id not in {None, user.id}:
        raise HTTPException(403, "无权使用其他教师的私有章节")
    return chapter


def authoring_settings(db: Session | None = None, *, group: str = "authoring") -> dict[str, Any]:
    """Read encrypted authoring AI settings from Reborn service_settings."""
    from ..model_catalog import authoring_config
    return authoring_config(db, dict(service_connections.configuration("authoring", db)), group)


def authoring_unavailable_reason(db: Session | None = None) -> str | None:
    """Return a teacher-facing reason when authoring LLM credentials are incomplete."""
    cfg = authoring_settings(db)
    if not str(cfg.get("base_url") or "").strip():
        return "未配置作者期模型地址，AI 创作不可用"
    if not str(cfg.get("api_key") or "").strip():
        return "未配置作者期模型凭据，AI 创作不可用"
    if not str(cfg.get("model") or "").strip():
        return "未配置作者期模型名称，AI 创作不可用"
    return None


def build_llm_client(
    db: Session | None = None,
    *,
    check_cancel: Callable[[], None] | None = None,
) -> LLMClient:
    """Instantiate an authoring LLMClient or raise HTTP 409 when unconfigured."""
    reason = authoring_unavailable_reason(db)
    if reason:
        raise HTTPException(409, reason)
    return LLMClient(authoring_settings(db), check_cancel=check_cancel)


def commit_course_content(db: Session, instance_id: int) -> None:
    """Increment CourseInstance revision and commit transaction."""
    commit_content(db, instance_id)


def material_pages(db: Session, material: Material) -> list[dict[str, Any]]:
    """逐页取整理后的原文，缺稿时用该页解析文本，保留原始层供比对。"""
    contents = repository.content_map(db, material.id)
    result: list[dict[str, Any]] = []
    for no, page in sorted(repository.page_map(material, include_notes=False).items()):
        if type(no) is not int or no <= 0:
            continue
        raw = str(page.get("text") or "")
        text, content = repository.original_page(material, page, contents.get(no))
        title = content.title.strip() if content and content.title.strip() else str(page.get("title") or "")
        result.append({
            "page_no": no, "title": title, "text": text, "raw_text": raw,
        })
    return result
