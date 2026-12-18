"""Endless practice within the learner's unlocked chapters."""

from types import SimpleNamespace
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import current_user
from app.course_content.access import accessible_chapter_ids, authorize_classroom
from app.course_content.presentation import public_question
from app.db import get_db
from app.db_locks import lock_learner
from app.models import Chapter, KnowledgePoint, PracticeRound, PracticeRoundItem, Question, User
from app.arena_access import ARENA_KINDS, Kind, arena_pool, validate_arena_round
from app.question_history import issued_questions
from app.practice_rounds import add_item, grade, items, latest, payload, rng, seen_ids, validate_item

router = APIRouter(prefix="/training-arena", tags=["training arena"])
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(current_user)]


class ClearArena(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int


class Batch(ClearArena):
    batch_size: int = Field(default=5, ge=1, le=50)


class Filters(Batch):
    chapter_ids: list[int] = Field(default_factory=list)
    knowledge_point_ids: list[int] = Field(default_factory=list)
    difficulty: Literal["易", "中", "难"] | None = None
    kinds: list[Kind] = Field(default_factory=list)


class Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    classroom_id: int
    round_item_id: int
    answer: dict | list | str | bool
    idempotency_key: str = Field(min_length=8, max_length=100)


def classroom(db, user, cid):
    room = authorize_classroom(db, user, cid)
    if user.role != "student":
        raise HTTPException(403, "训练场仅供学生使用")
    return room


def append(db, user, room, row, count):
    pool = arena_pool(db, user, room, row.filters)
    existing = items(db, row.id)
    if existing:
        validate_arena_round(db, row, pool)
    questions = list(db.scalars(pool))
    rng.shuffle(questions)
    last = {i.question_id: i.position for i in existing}
    seen = seen_ids(db, user.id, room.course_id)
    questions.sort(key=lambda q: (q.id in last, q.id in seen, last.get(q.id, -1)))
    fresh_count = sum(q.id not in last for q in questions)
    batch = questions[: min(count, fresh_count) if fresh_count else count]
    # Keep the unseen-first ordering. Reserve one place for an eligible classmate
    # within the same exposure tier, without pulling repeats into a fresh batch.
    if len(batch) >= 5 and fresh_count > len(batch) and not any(q.origin == "student" for q in batch):
        peer = next((q for q in questions[len(batch):fresh_count]
                     if q.origin == "student" and (q.id in seen) == (batch[-1].id in seen)), None)
        if peer is not None:
            first = next(i for i, q in enumerate(batch) if (q.id in seen) == (peer.id in seen))
            batch[rng.randrange(first, len(batch))] = peer
    for q in batch:
        add_item(db, row, room.course_id, q, None, row.total_count, row.total_count, seen=seen)
    result = {"session": payload(db, row), "questions": [public_question(q) for q in batch], "exhausted": fresh_count <= count}
    db.commit()
    return result


@router.get("/options")
def options(classroom_id: int, db: Db, user: Actor):
    room = classroom(db, user, classroom_id)
    unlocked_ids = accessible_chapter_ids(db, user, room)
    chapters = db.execute(select(Chapter.id, Chapter.title, Chapter.order_index)
                          .where(Chapter.id.in_(unlocked_ids)).order_by(Chapter.order_index, Chapter.id))
    points = db.scalars(
        select(KnowledgePoint).where(
            KnowledgePoint.chapter_id.in_(unlocked_ids),
            KnowledgePoint.course_instance_id == room.course_id,
            KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == room.teacher_id),
        )
    )
    row = latest(db, user.id, room.id, None, mode="arena", status="in_progress")
    active_questions = []
    entries = []
    if row:
        try:
            entries = items(db, row.id)
            issued = select(PracticeRoundItem.question_id).where(PracticeRoundItem.round_id == row.id)
            pool = arena_pool(db, user, room, row.filters, unlocked_ids=unlocked_ids)
            allowed = {q.id: q for q in db.scalars(pool.where(Question.id.in_(issued)))}
            if all(i.question_id in allowed and str(i.source_material_id) == str(allowed[i.question_id].source.get("material_id"))
                   for i in entries):
                refs = [(i.question_id, i.question_revision) for i in entries]
                active_questions = [public_question(q) for q in issued_questions(db, refs, allowed)]
            else:
                row = None
        except HTTPException:
            row = None
    return {
        "chapters": [{"id": c.id, "title": c.title, "order_index": c.order_index} for c in chapters],
        "knowledge_points": [{"id": p.id, "chapter_id": p.chapter_id, "title": p.title} for p in points],
        "difficulties": ["易", "中", "难"],
        "kinds": ARENA_KINDS,
        "active_session": {
            **payload(db, row, round_items=entries),
            "filters": {key: row.filters[key] for key in ("chapter_ids", "knowledge_point_ids", "difficulty", "kinds") if key in row.filters},
        } if row else None,
        "active_questions": active_questions,
    }


@router.post("/sessions")
def create(body: Filters, db: Db, user: Actor):
    room = classroom(db, user, body.classroom_id)
    lock_learner(db, user.id)
    filters = body.model_dump(exclude={"classroom_id", "batch_size"})
    old = latest(db, user.id, room.id, None, mode="arena", status="in_progress")
    if old:
        old.status = "abandoned"
        db.flush()
    row = PracticeRound(user_id=user.id, classroom_id=room.id, mode="arena", grants_stars=False, filters=filters)
    db.add(row)
    db.flush()
    return append(db, user, room, row, body.batch_size)


@router.post("/sessions/{round_id}/clear")
def clear(round_id: str, body: ClearArena, db: Db, user: Actor):
    room = classroom(db, user, body.classroom_id)
    lock_learner(db, user.id)
    row = db.scalar(select(PracticeRound).where(
        PracticeRound.id == round_id, PracticeRound.mode == "arena", PracticeRound.activity_id.is_(None),
        PracticeRound.user_id == user.id, PracticeRound.classroom_id == room.id,
    ))
    if row is None:
        raise HTTPException(404, "训练场轮次不存在")
    if row.status == "in_progress":
        row.status = "abandoned"
        db.commit()
    return {"cleared": True, "round_id": row.id}


@router.post("/sessions/{round_id}/next")
def next_batch(round_id: str, body: Batch, db: Db, user: Actor):
    room = classroom(db, user, body.classroom_id)
    lock_learner(db, user.id)
    row = latest(db, user.id, room.id, None, mode="arena", status="in_progress")
    if not row or row.id != round_id:
        raise HTTPException(404, "训练场轮次不存在")
    return append(db, user, room, row, body.batch_size)


@router.post("/sessions/{round_id}/submit")
def submit(round_id: str, body: Answer, db: Db, user: Actor):
    room = classroom(db, user, body.classroom_id)
    lock_learner(db, user.id)
    row, item = validate_item(db, user, room.id, None, round_id, body.round_item_id)
    if row.mode != "arena":
        raise HTTPException(404, "训练场轮次不存在")
    pool = arena_pool(db, user, room, row.filters)
    if not db.scalar(pool.where(Question.id == item.question_id)):
        raise HTTPException(403, "题目已移出训练场")
    validate_arena_round(db, row, pool)
    result = grade(db, user, room, SimpleNamespace(id=None, kind="practice"), row, item, body.answer, body.idempotency_key)
    db.commit()
    return result
