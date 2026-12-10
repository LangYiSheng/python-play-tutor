from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import dev_tools_enabled
from app.models import TownPreviewStudent, User, WorldFlag


def preview_session_hash(user: User) -> str | None:
    value = getattr(user, "_preview_teacher_token_hash", None)
    return value if isinstance(value, str) else None


def is_preview_student(db: Session, user: User, classroom_id: int) -> bool:
    if hasattr(user, "_preview_classroom_id"):
        return bool(user._preview_classroom_id == classroom_id)
    preview = db.get(TownPreviewStudent, user.id)
    return preview is not None and preview.classroom_id == classroom_id


def demo_pass_enabled(db: Session, user: User, classroom_id: int, *, is_preview: bool | None = None) -> bool:
    teacher_hash = preview_session_hash(user)
    if is_preview is None:
        is_preview = is_preview_student(db, user, classroom_id)
    if not teacher_hash or not is_preview:
        return False
    return db.get(WorldFlag, (user.id, classroom_id, f"dev_demo_pass:{teacher_hash[:32]}")) is not None


def set_demo_pass(db: Session, user: User, classroom_id: int, enabled: bool) -> None:
    teacher_hash = preview_session_hash(user) or ""
    key = f"dev_demo_pass:{teacher_hash[:32]}"
    row = db.get(WorldFlag, (user.id, classroom_id, key))
    if enabled and row is None:
        db.add(WorldFlag(user_id=user.id, classroom_id=classroom_id, key=key))
    elif not enabled and row is not None:
        db.delete(row)


def set_stage_override(db: Session, user_id: int, classroom_id: int, chapter_id: int | None) -> None:
    db.execute(
        delete(WorldFlag).where(WorldFlag.user_id == user_id, WorldFlag.classroom_id == classroom_id, WorldFlag.key.like("dev_stage_override:%"))
    )
    if chapter_id is not None:
        db.add(WorldFlag(user_id=user_id, classroom_id=classroom_id, key=f"dev_stage_override:{chapter_id}"))


def dev_override_chapter_id(
    db: Session,
    user: User,
    classroom_id: int,
    open_ids: set[int] | None,
    *,
    is_preview: bool | None = None,
) -> int | None:
    if is_preview is None:
        is_preview = is_preview_student(db, user, classroom_id)
    if not dev_tools_enabled() and not is_preview:
        return None
    keys = list(
        db.scalars(
            select(WorldFlag.key).where(
                WorldFlag.user_id == user.id,
                WorldFlag.classroom_id == classroom_id,
                WorldFlag.key.like("dev_stage_override:%"),
            )
        )
    )
    for key in keys:
        raw = key.split(":", 1)[1]
        if raw.isdigit() and (open_ids is None or int(raw) in open_ids):
            return int(raw)
    return None
