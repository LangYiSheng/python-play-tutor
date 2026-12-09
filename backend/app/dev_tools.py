"""Self-only replay for local development and isolated teacher town saves."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import current_user, preview_classroom
from .config import dev_tools_enabled
from .db import get_db
from .models import Membership, StudentPreference, TownPreviewStudent, User
from .progress_reset import PENDING_SUBMISSIONS as PENDING_SUBMISSIONS, delete_rows, reset_students_progress
from .student_preferences import snapshot as preference_snapshot

router = APIRouter(prefix="/dev", tags=["development"])
preview_router = APIRouter(prefix="/teacher-town", tags=["town preview"])


def require_dev_tools():
    # Registration is checked at startup; retain a runtime guard as defense in depth.
    if not dev_tools_enabled():
        raise HTTPException(404, "开发工具未启用")


class ResetProgressInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    classroom_id: int = Field(gt=0)
    confirmed: bool

    @field_validator("confirmed")
    @classmethod
    def must_confirm(cls, value):
        if not value:
            raise ValueError("请先确认重新开始")
        return value


@router.post("/progress/reset", dependencies=[Depends(require_dev_tools)])
def reset_progress(
    body: ResetProgressInput,
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_db)],
):
    return reset_classroom_progress(body, user, db, town_preview=False)


@preview_router.post("/progress/reset")
def reset_preview_progress(
    body: ResetProgressInput,
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_db)],
):
    return reset_classroom_progress(body, user, db, town_preview=True)


def reset_classroom_progress(body: ResetProgressInput, user: User, db: Session, *, town_preview: bool):
    try:
        from .course_scope import lock_course
        lock_course(db, body.classroom_id)
        # Serialize repeated resets for this actor, and share the assistant reservation lock.
        actor = db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
        if not actor or actor.role != "student":
            raise HTTPException(403, "只有学生可以重新开始自己的学习")
        if town_preview:
            preview = db.get(TownPreviewStudent, actor.id)
            if not preview or preview_classroom(db, preview).id != body.classroom_id:
                raise HTTPException(403, "只能重新开始本班的教师体验存档")
        else:
            membership = db.scalar(
                select(Membership).where(Membership.user_id == actor.id, Membership.classroom_id == body.classroom_id).with_for_update()
            )
            if not membership:
                raise HTTPException(403, "只能重新开始已加入班级的学习")

        from .course_content.access import authorize_classroom
        room = authorize_classroom(db, actor, body.classroom_id)
        user_id, classroom_id = actor.id, body.classroom_id
        deleted = reset_students_progress(
            db,
            room,
            [user_id],
            chapter_ids=None,
            clear_question_exposures=True,
            delete_rows=delete_rows,
        )
        pref = db.get(StudentPreference, user_id, populate_existing=True)
        if pref is not None and (pref.tutorial_versions or pref.tutorials_muted):
            pref.tutorial_versions = {}
            pref.tutorials_muted = False
            pref.revision += 1
            db.flush()
        preferences = preference_snapshot(pref)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"ok": True, "user_id": user_id, "classroom_id": classroom_id, "deleted": deleted, "preferences": preferences}
