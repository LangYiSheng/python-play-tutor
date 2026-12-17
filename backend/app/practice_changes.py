"""Course-scoped consequences of changes to current practice definitions."""
from collections.abc import Iterable

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.course_scope import course_class_ids
from app.models import Activity, KnowledgePoint, MaterialChapter, PracticeRound, PracticeRoundItem, QuestionChapter
from app.practice_rules import allocate_initial, candidate_pool


def affected_rounds(
    db: Session,
    course_id: int,
    *,
    question_ids: Iterable[str] = (),
    activity_ids: Iterable[str] = (),
    chapter_ids: Iterable[int] = (),
    point_ids: Iterable[int] = (),
    material_ids: Iterable[int] = (),
) -> list[PracticeRound]:
    """Include regular, recovery, preview and arena rounds. A slot need not have a submission."""
    questions, activities = set(question_ids), set(activity_ids)
    chapters, points, materials = set(chapter_ids), set(point_ids), set(material_ids)
    conditions = []
    if activities:
        conditions.append(PracticeRound.activity_id.in_(activities))
    if chapters:
        conditions.append(PracticeRound.chapter_id.in_(chapters))
    slots = []
    if questions:
        slots.append(PracticeRoundItem.question_id.in_(questions))
    if points:
        slots.append(PracticeRoundItem.knowledge_point_id.in_(points))
    if materials:
        slots.append(PracticeRoundItem.source_material_id.in_(materials))
    if slots:
        conditions.append(PracticeRound.id.in_(select(PracticeRoundItem.round_id).where(or_(*slots))))
    if not conditions and not (chapters or points):
        return []

    query = select(PracticeRound).where(
        PracticeRound.classroom_id.in_(course_class_ids(course_id)),
        PracticeRound.status == "in_progress",
    )
    selected = {row.id: row for row in db.scalars(query.where(or_(*conditions)))}
    if chapters or points:
        # Arena slots have no activity, chapter or knowledge point. Filters can
        # become invalid even before the first matching question has been drawn.
        arena = query.where(PracticeRound.mode == "arena")
        for row in db.scalars(arena):
            filters = row.filters or {}
            if chapters.intersection(filters.get("chapter_ids", ())) or points.intersection(filters.get("knowledge_point_ids", ())):
                selected[row.id] = row
        if chapters:
            # Unfiltered arena rounds also rely on question and source visibility.
            issued = select(PracticeRoundItem.round_id).where(or_(
                PracticeRoundItem.question_id.in_(select(QuestionChapter.question_id).where(QuestionChapter.chapter_id.in_(chapters))),
                PracticeRoundItem.source_material_id.in_(select(MaterialChapter.material_id).where(MaterialChapter.chapter_id.in_(chapters))),
            ))
            for row in db.scalars(arena.where(PracticeRound.id.in_(issued))):
                selected[row.id] = row
    return sorted(selected.values(), key=lambda row: row.id)


def end_rounds(db: Session, round_ids: Iterable[str]) -> int:
    """Call under the course lock. Preserve slots, submissions, unlocks and best stars."""
    ids = sorted(set(round_ids))
    count = 0
    for start in range(0, len(ids), 400):
        result = db.execute(
            update(PracticeRound)
            .where(PracticeRound.id.in_(ids[start:start + 400]), PracticeRound.status == "in_progress")
            .values(status="abandoned", revision=PracticeRound.revision + 1)
        )
        count += result.rowcount
    return count


def practice_shortage(db: Session, activity: Activity, *, rules=None, pool=None) -> str | None:
    """Check the projected bank with the same distinct-question matching as a real draw."""
    if rules is None:
        rules = activity.content.get("practice_rules")
    if not rules or not rules.get("goals"):
        return "没有可用的知识点目标"
    if pool is None:
        pool = candidate_pool(db, activity, rules=rules)
    try:
        allocate_initial(rules, pool, shuffle=False)
    except ValueError:
        titles = dict(db.execute(select(KnowledgePoint.id, KnowledgePoint.title).where(
            KnowledgePoint.course_instance_id == activity.course_instance_id,
            KnowledgePoint.id.in_([goal["knowledge_point_id"] for goal in rules["goals"]]),
        )).all())
        try:
            allocate_initial(rules, pool, shuffle=False, point_titles=titles)
        except ValueError as exc:
            return str(exc)
    return None


def pause_practice(activity: Activity) -> None:
    activity.content = {**activity.content, "published": False}


def practice_quotas(rules):
    if rules is None:
        return None
    # Older updates omitted default fields. A missing or zero minimum draws no questions.
    return [(goal["knowledge_point_id"], goal.get("total", 0),
             {kind: count for kind, count in goal.get("by_kind", {}).items() if count},
             goal.get("pool_by_kind") or {})
            for goal in rules["goals"]]
