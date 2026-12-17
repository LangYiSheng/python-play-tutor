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


from fastapi import Response
from sqlalchemy import JSON
from app.models import Chapter, KnowledgePoint, Material, MaterialChapter, PracticeRound
from app.course_content.access import accessible_chapter_ids, authorize_material
from app.narration.render import render_page


class Work(Base):
    __tablename__ = "student_works"
    id: Mapped[str] = mapped_column(primary_key=True)
    room: Mapped[int]
    author: Mapped[int]
    chapter: Mapped[int]
    data: Mapped[dict] = mapped_column(JSON)
    state: Mapped[str]
    question: Mapped[str | None]
    featured: Mapped[bool] = mapped_column(default=False)


class Draft(BaseModel):
    chapter: int
    point: int
    material: int | None
    page: int = Field(ge=1, le=5000)
    citation: int | None = Field(ge=1, le=5000)
    kind: Literal["single_choice", "multiple_choice", "boolean", "fill"]
    title: str = Field(max_length=80)
    prompt: str = Field(max_length=2000)
    options: str = Field(max_length=1600)
    answer: str = Field(max_length=500)
    explanation: str = Field(max_length=2000)


def unlocked(db, user, room):
    return set(db.scalars(select(PracticeRound.chapter_id).join(Activity, Activity.id == PracticeRound.activity_id)
        .where(PracticeRound.user_id == user.id, PracticeRound.classroom_id == room.id,
               PracticeRound.mode == "standard", PracticeRound.status == "completed",
               Activity.kind == "practice", Activity.course_instance_id == room.course_id,
               Activity.chapter_id == PracticeRound.chapter_id))) & accessible_chapter_ids(db, user, room)


def resources(db, user, room, chapter):
    points = list(db.scalars(select(KnowledgePoint).filter_by(course_instance_id=room.course_id,
                              chapter_id=chapter, deleted_at=None)))
    docs = []
    for m in db.scalars(select(Material).join(MaterialChapter).where(MaterialChapter.chapter_id == chapter,
            Material.course_instance_id == room.course_id, Material.deleted_at.is_(None), Material.status == "ready")):
        try:
            authorize_material(db, user, room.id, m.id)
        except HTTPException:
            continue
        pages = m.content.get("pages", [])
        docs.append(dict(id=m.id, title=m.title, count=m.content.get("page_count") or len(pages) or 1,
                         refs={str(p["id"]): p["page_no"] for p in pages if "id" in p and "page_no" in p}))
    return dict(id=chapter, title=db.get(Chapter, chapter).title, docs=docs,
                points=[dict(id=p.id, title=p.title, refs=p.content.get("page_refs", [])) for p in points])


@router.get("/{cid}/studio")
def studio(cid: int, db: Db, user: Actor):
    room = authorize_classroom(db, user, cid)
    return dict(chapters=[resources(db, user, room, c) for c in sorted(unlocked(db, user, room))],
                works=[dict(id=w.id, data=w.data, state=w.state) for w in
                       db.scalars(select(Work).filter_by(room=cid, author=user.id))])


def validate_draft(db, user, cid, body):
    room = authorize_classroom(db, user, cid)
    if body.chapter not in unlocked(db, user, room):
        raise HTTPException(403, "请先完成本章正式客观练习")
    chapter = resources(db, user, room, body.chapter)
    if body.point not in [p["id"] for p in chapter["points"]]:
        raise HTTPException(403, "知识点不可用")
    if body.material is not None or body.citation:
        if not any(m["id"] == body.material and m["count"] >= max(body.page, body.citation or 1)
                   for m in chapter["docs"]):
            raise HTTPException(403, "课件或引用页不可用")
    return room


@router.put("/{cid}/draft/{wid}")
def save(cid: int, wid: str, body: Draft, db: Db, user: Actor):
    from uuid import UUID
    try:
        wid = str(UUID(wid))
    except ValueError:
        raise HTTPException(422, "作品编号无效")
    validate_draft(db, user, cid, body)
    work = db.get(Work, wid, with_for_update=True)
    if work and (work.author, work.room, work.state) != (user.id, cid, "draft"):
        raise HTTPException(403, "无法修改此稿")
    if not work:
        work = Work(id=wid, author=user.id, room=cid, state="draft")
        db.add(work)
    work.chapter, work.data = body.chapter, body.model_dump()
    db.commit()
    return {"id": wid}


@router.get("/{cid}/page/{chapter}/{mid}/{page}")
def page_image(cid: int, chapter: int, mid: int, page: int, db: Db, user: Actor):
    room = authorize_classroom(db, user, cid)
    if chapter not in unlocked(db, user, room) or not any(m["id"] == mid and 1 <= page <= m["count"]
            for m in resources(db, user, room, chapter)["docs"]):
        raise HTTPException(403, "课件不可用")
    image = render_page(authorize_material(db, user, cid, mid), page)
    if not image:
        raise HTTPException(404, "课件暂不可用")
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})
