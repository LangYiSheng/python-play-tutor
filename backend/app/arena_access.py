"""Current classroom, round and question visibility for endless practice."""
from typing import get_args

from fastapi import HTTPException
from sqlalchemy import String, cast, select

from app.course_content.access import accessible_chapter_ids, authorize_classroom
from app.models import KnowledgePoint, Material, MaterialChapter, PracticeRound, PracticeRoundItem, Question, QuestionChapter, QuestionKnowledgePoint
from app.practice_rules import practice_eligible_questions
from app.question_types import ArenaKind as Kind
from app.question_history import issued_questions

ARENA_KINDS = get_args(Kind)


def arena_pool(db, user, room, filters=None, *, unlocked_ids=None):
    filters = filters or {}
    if any(kind not in ARENA_KINDS for kind in filters.get("kinds", ())):
        raise HTTPException(409, "轮次包含已停用的训练题型，请重新开启训练")
    if unlocked_ids is None:
        unlocked_ids = accessible_chapter_ids(db, user, room)
    selected = set(filters.get("chapter_ids", ())) or unlocked_ids
    if not selected <= unlocked_ids:
        raise HTTPException(403, "筛选包含未解锁章节")
    # A question and its source material can be linked to different chapters.
    source_id = Question.source["material_id"].as_string()
    visible_sources = (
        select(cast(Material.id, String)).join(MaterialChapter, MaterialChapter.material_id == Material.id)
        .where(
            Material.course_instance_id == room.course_id, Material.deleted_at.is_(None), Material.status == "ready",
            Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id),
            MaterialChapter.chapter_id.in_(unlocked_ids),
        )
    )
    stmt = practice_eligible_questions(db, room.course_id, (user.id, room.id)).where(
        Question.kind.in_(ARENA_KINDS),
        Question.id.in_(select(QuestionChapter.question_id).where(QuestionChapter.chapter_id.in_(selected))),
        Question.owner_id.is_(None) | (Question.owner_id == room.teacher_id),
        source_id.is_(None) | cast(source_id, String).in_(visible_sources),
    )
    points = filters.get("knowledge_point_ids")
    if points:
        valid = select(KnowledgePoint.id).where(
            KnowledgePoint.course_instance_id == room.course_id,
            KnowledgePoint.chapter_id.in_(selected),
            KnowledgePoint.id.in_(points),
            KnowledgePoint.owner_id.is_(None) | (KnowledgePoint.owner_id == room.teacher_id),
        )
        if set(points) != set(db.scalars(valid)):
            raise HTTPException(422, "知识点不属于筛选章节")
        stmt = stmt.where(Question.id.in_(select(QuestionKnowledgePoint.question_id).where(QuestionKnowledgePoint.knowledge_point_id.in_(points))))
    if filters.get("kinds"):
        stmt = stmt.where(Question.kind.in_(filters.get("kinds")))
    if filters.get("difficulty"):
        from app.question_domain import DIFFICULTIES

        level = filters["difficulty"]
        difficulty = Question.source["difficulty"].as_string()
        # Student works accepted before labels were normalized use the AI code.
        stmt = stmt.where((difficulty == level) | (
            (Question.origin == "student") & (difficulty == DIFFICULTIES.get(level, level))
        ))
    return stmt


def validate_arena_round(db, row, pool):
    # The issued slot and its feedback retain the source at draw time.
    matches_slot = pool.with_only_columns(Question.id).where(
        Question.id == PracticeRoundItem.question_id,
        cast(Question.source["material_id"].as_string(), String).is_not_distinct_from(
            cast(PracticeRoundItem.source_material_id, String)
        ),
    ).correlate(PracticeRoundItem).exists()
    stale = select(PracticeRoundItem.id).where(
        PracticeRoundItem.round_id == row.id, ~matches_slot
    ).limit(1)
    if db.scalar(stale) is not None:
        raise HTTPException(409, "题库或开放章节已变更，请重新开启训练")


def arena_question(db, user, classroom_id, round_id, round_item_id):
    room = authorize_classroom(db, user, classroom_id)
    row = db.get(PracticeRound, round_id)
    item = db.get(PracticeRoundItem, round_item_id)
    if (user.role != "student" or not row or row.mode != "arena" or row.status != "in_progress"
            or (row.user_id, row.classroom_id) != (user.id, classroom_id) or not item or item.round_id != row.id):
        raise HTTPException(404, "训练场题位不存在")
    pool = arena_pool(db, user, room, row.filters)
    question = db.scalar(pool.where(Question.id == item.question_id))
    if not question:
        raise HTTPException(403, "题目已移出训练场")
    validate_arena_round(db, row, pool)
    return item, issued_questions(db, [(item.question_id, item.question_revision)], {question.id: question})[0]
