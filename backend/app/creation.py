"""Classroom practice feedback and student workshop."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Mapped, Session

from app.auth import current_user, require_teacher
from app.classrooms.access import own_classroom
from app.course_content.access import authorize_classroom
from app.db import Base, get_db
from app.models import Activity, Question, Submission, TownPreviewStudent, User
from app.practice_changes import affected_rounds, end_rounds
from sqlalchemy.orm import mapped_column

router = APIRouter(prefix="/creation")
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(current_user)]
Teacher = Annotated[User, Depends(require_teacher)]


class Rating(Base):
    __tablename__ = "practice_ratings"
    room: Mapped[int] = mapped_column(primary_key=True)
    learner: Mapped[int] = mapped_column(primary_key=True)
    question: Mapped[str] = mapped_column(primary_key=True)
    submission: Mapped[str]
    revision: Mapped[int | None]
    vote: Mapped[int]
    reason: Mapped[str]
    note: Mapped[str]
    report: Mapped[bool]
    preview: Mapped[bool]
    resolved: Mapped[bool]


class Feedback(BaseModel):
    vote: Literal[-1, 0, 1]
    reason: str = Field(max_length=40)
    note: str = Field(max_length=500)
    report: bool


@router.put("/{cid}/feedback/{sid}")
def rate(cid: int, sid: str, body: Feedback, db: Db, user: Actor):
    room = authorize_classroom(db, user, cid)
    sub = db.get(Submission, sid)
    if not sub or (sub.user_id, sub.classroom_id, sub.mode) != (user.id, cid, "submit") or sub.status not in (
        "accepted", "wrong_answer", "time_limit", "memory_limit", "compile_error", "runtime_error"
    ):
        raise HTTPException(403, "请先完成本班练习")
    activity = db.get(Activity, sub.activity_id) if sub.activity_id else None
    if not (activity and activity.kind == "practice" or sub.practice_mode == "arena"):
        raise HTTPException(403, "仅支持练习评价")
    q = db.scalar(select(Question).filter_by(id=sub.question_id, course_instance_id=room.course_id).with_for_update())
    if not q:
        raise HTTPException(404, "题目不存在")
    preview = bool(db.get(TownPreviewStudent, user.id)) or user.role != "student"
    db.merge(Rating(room=cid, learner=user.id, question=q.id, submission=sid, revision=sub.question_revision,
                    preview=preview, resolved=False, **body.model_dump()))
    db.commit()
    return {"preview": preview}


@router.get("/{cid}/feedback")
def feedback(cid: int, db: Db, user: Teacher):
    room = own_classroom(db, user, cid)
    rows = db.execute(select(Rating, Question).join(Question, Question.id == Rating.question).where(
        Rating.room == cid, Rating.preview.is_(False), Question.course_instance_id == room.course_id))
    return [dict(title=q.title, status=q.status, **{k: getattr(r, k) for k in
            ("question", "revision", "vote", "reason", "note", "report", "resolved")}) for r, q in rows]


@router.post("/{cid}/moderate")
def moderate(cid: int, qid: str, action: Literal["pause", "resolve", "resume"], db: Db, user: Teacher):
    room = own_classroom(db, user, cid, exclusive=True)
    rows = list(db.scalars(select(Rating).filter_by(room=cid, question=qid, preview=False)))
    q = db.get(Question, qid)
    if not rows or not q or q.course_instance_id != room.course_id or q.deleted_at or q.status == "draft":
        raise HTTPException(404, "无可处理题目")
    if action == "resolve":
        for row in rows:
            row.resolved = True
    elif action == "pause":
        q.status = "disabled"
        end_rounds(db, [r.id for r in affected_rounds(db, room.course_id, question_ids=[qid])])
    elif all(row.resolved for row in rows):
        q.status = "ready"
    else:
        raise HTTPException(409, "请先在题库修正并完成复核")
    db.commit()
    return {"status": q.status}
