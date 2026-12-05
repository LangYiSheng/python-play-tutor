"""Learner-owned, single-verdict objective rounds. Caller owns lock and transaction."""

from collections import Counter
from random import SystemRandom

from fastapi import HTTPException
from sqlalchemy import select

from app.chapter_tasks.stars import g, save_best, sync_chapter_progress_state
from app.course_content.learning import learning_questions
from app.public_questions import public_question
from app.models import (
    Chapter,
    KnowledgePoint,
    PracticeRound,
    PracticeRoundItem,
    Question,
    QuestionExposure,
    QuestionSecret,
    Submission,
    TaskStarBest,
    now,
)
from app.practice_rules import eligible_questions
from app.practice_rules import allocate_initial, candidate_pool
from app.question_types import question_type

rng = SystemRandom()


def items(db, round_id):
    return list(db.scalars(select(PracticeRoundItem).filter_by(round_id=round_id).order_by(PracticeRoundItem.position)))


def report_items(db, round_id):
    rows = db.execute(
        select(PracticeRoundItem, Question.kind)
        .join(Question, Question.id == PracticeRoundItem.question_id)
        .where(PracticeRoundItem.round_id == round_id)
        .order_by(PracticeRoundItem.position)
    )
    return [
        {"question_id": i.question_id, "kind": kind, "knowledge_point_id": i.knowledge_point_id, "status": i.status, "appended": i.depth == 1}
        for i, kind in rows
    ]


def latest(db, uid, cid, aid, **filters):
    return db.scalar(
        select(PracticeRound)
        .filter_by(user_id=uid, classroom_id=cid, activity_id=aid, **filters)
        .order_by(PracticeRound.round_no.desc(), PracticeRound.started_at.desc())
        .limit(1)
    )


def add_item(db, row, course_id, question, point, slot, position, parent=None, depth=0, *, seen=None):
    source = question.source or {}
    item = PracticeRoundItem(
        round_id=row.id,
        position=position,
        slot_index=slot,
        depth=depth,
        parent_item_id=parent,
        knowledge_point_id=point,
        question_id=question.id,
        source_material_id=source.get("material_id"),
        source_page_no=source.get("page_no"),
    )
    db.add(item)
    exposed = question.id in seen if seen is not None else db.get(QuestionExposure, (row.user_id, course_id, question.id))
    if not exposed:
        db.add(QuestionExposure(user_id=row.user_id, course_instance_id=course_id, question_id=question.id))
        if seen is not None:
            seen.add(question.id)
    row.total_count += 1
    db.flush()
    return item


def repaired_ids(db, base):
    return set(
        db.scalars(
            select(PracticeRoundItem.parent_item_id)
            .join(PracticeRound, PracticeRound.id == PracticeRoundItem.round_id)
            .where(PracticeRound.base_round_id == base, PracticeRoundItem.status == "accepted")
        )
    )


def item_payload(item, repaired=(), feedback=None):
    return {
        **{
            name: getattr(item, name)
            for name in (
                "id",
                "position",
                "slot_index",
                "depth",
                "parent_item_id",
                "question_id",
                "knowledge_point_id",
                "source_material_id",
                "source_page_no",
                "status",
                "submission_id",
            )
        },
        "feedback": feedback,
        "repaired": item.id in repaired,
    }


def payload(db, row, *, visible_questions=None, round_items=None):
    if row is None:
        return None
    repaired = repaired_ids(db, row.id)
    all_items = items(db, row.id) if round_items is None else round_items
    feedback = {}
    if any(i.submission_id for i in all_items):
        feedback = dict(db.execute(
            select(Submission.id, Submission.feedback)
            .join(PracticeRoundItem, PracticeRoundItem.submission_id == Submission.id)
            .where(PracticeRoundItem.round_id == row.id)
        ).all())
    entries = [item_payload(i, repaired, feedback.get(i.submission_id)) for i in all_items if visible_questions is None or i.question_id in visible_questions]
    return {
        **{
            k: getattr(row, k)
            for k in ("id", "mode", "round_no", "status", "grants_stars", "base_round_id", "correct_count", "total_count", "stars_earned")
        },
        "items": entries,
        "answered_count": sum(i.status != "unanswered" for i in all_items),
    }


def best_stars(db, uid, cid, activity):
    row = db.get(TaskStarBest, (uid, cid, activity.chapter_id, activity.id))
    return row.best_stars if row else 0


def assigned_questions(db, row, course_id):
    entries = items(db, row.id) if row else []
    by_id = {q.id: q for q in db.scalars(eligible_questions(course_id).where(Question.id.in_([i.question_id for i in entries])))}
    if row and row.status == "in_progress" and any(i.question_id not in by_id for i in entries):
        raise HTTPException(409, "本轮题目已变更，请联系教师")
    return [by_id[i.question_id] for i in entries if i.question_id in by_id]


def seen_ids(db, uid, course_id):
    return set(db.scalars(select(QuestionExposure.question_id).filter_by(user_id=uid, course_instance_id=course_id)))


def alternative(db, item, pool, excluded, goal):
    choices = [q for q in db.scalars(select(Question).where(Question.id.in_(set(pool.get(item.knowledge_point_id, {})) - excluded)))]
    rng.shuffle(choices)

    def priority(q):
        source = q.source or {}
        same = item.source_material_id is not None and source.get("material_id") == item.source_material_id
        distance = abs(source["page_no"] - item.source_page_no) if same and type(source.get("page_no")) is int and item.source_page_no else None
        return (distance is None, distance or 0, -goal.get(q.kind, 0))

    return min(choices, key=priority) if choices else None


def recovery_plan(db, uid, cid, activity):
    rules = activity.content.get("practice_rules")
    base = latest(db, uid, cid, activity.id, mode="standard", status="completed") if rules else None
    if not base:
        return None, [], []
    repaired = repaired_ids(db, base.id)
    gaps = [i for i in items(db, base.id) if i.status == "wrong" and i.id not in repaired]
    excluded = seen_ids(db, uid, activity.course_instance_id)
    pool = candidate_pool(db, activity) if gaps else {}
    draws = []
    for gap in gaps:
        q = alternative(db, gap, pool, excluded, {})
        if q:
            excluded.add(q.id)
            draws.append((gap, q))
    return base, gaps, draws


def activity_detail(db, user, cid, activity, row, questions):
    active = row if row and row.status == "in_progress" else None
    _, gaps, draws = recovery_plan(db, user.id, cid, activity)
    counts = Counter(i.knowledge_point_id for i in gaps)
    points = [
        {"id": k.id, "title": k.title, "wrong_count": counts[k.id]} for k in db.scalars(select(KnowledgePoint).where(KnowledgePoint.id.in_(counts)))
    ]
    view = payload(db, row, visible_questions={q.id for q in questions})
    return {
        "practice_mode": "knowledge" if activity.content.get("practice_rules") else "fixed",
        "best_stars": best_stars(db, user.id, cid, activity),
        "active_round": view if active else None,
        "latest_round": view,
        "can_restart": not active,
        "can_weak_recovery": bool(draws and not active),
        "repairable_count": len(draws),
        "weak_knowledge_points": points,
    }


def fixed_objectives(db, activity, room):
    questions = learning_questions(db, activity, room.teacher_id)
    allowed = set(db.scalars(eligible_questions(room.course_id).where(Question.id.in_([q.id for q in questions])).with_only_columns(Question.id)))
    if any(q.id not in allowed for q in questions):
        raise HTTPException(409, "题单包含不可用于练习的题目")
    return questions


def start(db, user, room, activity, mode):
    previous = latest(db, user.id, room.id, activity.id)
    if previous and previous.status == "in_progress":
        if previous.mode != mode:
            raise HTTPException(409, "请先完成当前轮次")
        return previous
    base = None
    draws = []
    rules = activity.content.get("practice_rules")
    if mode == "weak_recovery":
        base, _, repairs = recovery_plan(db, user.id, room.id, activity)
        if not repairs:
            raise HTTPException(409, "没有未见过的补星题，可开新一轮")
        draws = [(q, gap.knowledge_point_id, gap.id) for gap, q in repairs]
    elif rules:
        pool = candidate_pool(db, activity)
        seen = seen_ids(db, user.id, activity.course_instance_id)
        wrong = set(
            db.scalars(
                select(PracticeRoundItem.question_id)
                .join(PracticeRound)
                .where(PracticeRound.user_id == user.id, PracticeRound.activity_id == activity.id, PracticeRoundItem.status == "wrong")
            )
        )
        for point, choices in pool.items():
            shuffled = list(choices)
            rng.shuffle(shuffled)
            pool[point] = {k: choices[k] for k in sorted(shuffled, key=lambda k: (k in seen, k not in wrong))}
        try:
            selections = allocate_initial(rules, pool, shuffle=False)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        draws = [(db.get(Question, qid), point, None) for point, ids in selections.items() for qid in ids]
    else:
        questions = fixed_objectives(db, activity, room)
        draws = [(q, None, None) for q in questions]
    if not draws:
        raise HTTPException(409, "本轮没有可用题目")
    row = PracticeRound(
        user_id=user.id,
        classroom_id=room.id,
        chapter_id=activity.chapter_id,
        activity_id=activity.id,
        mode=mode,
        base_round_id=base.id if base else None,
        round_no=previous.round_no + 1 if previous else 1,
    )
    db.add(row)
    db.flush()
    for slot, (question, point, parent) in enumerate(draws):
        add_item(db, row, room.course_id, question, point, slot, slot, parent=parent)
    return row


def validate_item(db, user, cid, activity_id, rid, iid, qid=None):
    row = db.get(PracticeRound, rid) if rid else None
    item = db.get(PracticeRoundItem, iid) if iid else None
    if not row or (row.user_id, row.classroom_id, row.activity_id) != (user.id, cid, activity_id) or not item or item.round_id != row.id:
        raise HTTPException(404, "题位不属于当前轮次")
    if qid is not None and qid != item.question_id:
        raise HTTPException(422, "题位与题目不匹配")
    if row.status != "in_progress" or item.status != "unanswered":
        raise HTTPException(409, "本题已锁定")
    return row, item


def grade(db, user, room, activity, row, item, answer, key):
    from app.submission_grading import format_objective_answer, public_submission, stage_submission

    question = db.scalar(eligible_questions(room.course_id).where(Question.id == item.question_id))
    if not question:
        raise HTTPException(409, "该题已不可用于练习")
    if not question_type(question.kind).complete(question, answer, None):
        raise HTTPException(422, "请先完成本题")
    if db.scalar(select(Submission.id).filter_by(user_id=user.id, classroom_id=room.id, idempotency_key=key)):
        raise HTTPException(409, "此幂等标识已用于其他提交")
    sub = stage_submission(db, user, room.id, activity, question, answer, None, key, "submit")
    sub.round_id, sub.round_item_id, sub.practice_mode = row.id, item.id, row.mode
    sub.feedback = {
        **sub.feedback,
        "explanation": str(question.source.get("explanation") or ""),
        "source_material_id": item.source_material_id,
        "source_page_no": item.source_page_no,
    }
    if question.kind != "interactive":
        sub.feedback = {**sub.feedback, "correct_answer": format_objective_answer(question, db.get(QuestionSecret, question.id))}
    item.status = "accepted" if sub.status == "accepted" else "wrong"
    item.submission_id = sub.id
    row.correct_count += int(item.status == "accepted")
    row.revision += 1
    result = public_submission(sub)
    db.flush()
    entries = items(db, row.id)
    if row.mode == "standard" and item.depth == 0 and item.status == "wrong" and activity.content.get("practice_rules"):
        goal = next(g for g in activity.content["practice_rules"]["goals"] if g["knowledge_point_id"] == item.knowledge_point_id)
        pool = candidate_pool(db, activity)
        covered = Counter(
            pool[item.knowledge_point_id].get(i.question_id)
            for i in entries
            if i.knowledge_point_id == item.knowledge_point_id and i.status == "accepted"
        )
        needed = {k: max(0, n - covered[k]) for k, n in goal.get("by_kind", {}).items()}
        q = alternative(db, item, pool, {i.question_id for i in entries}, needed)
        if q:
            for later in reversed(entries):
                if later.position > item.position:
                    later.position += 1
                    db.flush()
            extra = add_item(db, row, room.course_id, q, item.knowledge_point_id, item.slot_index, item.position + 1, item.id, 1)
            entries.append(extra)
            result.update(appended_item=item_payload(extra), appended_question=public_question(q))
    if row.mode == "arena":
        return {**result, "grants_stars": False}
    settled = all(i.status != "unanswered" for i in entries)
    if settled:
        row.status, row.completed_at = "completed", now()
        row.stars_earned = g(row.correct_count, row.total_count)
    if row.mode == "weak_recovery" and item.status == "accepted":
        base = db.get(PracticeRound, row.base_round_id)
        fixed = len(repaired_ids(db, base.id))
        save_best(
            db, user.id, room.id, activity.chapter_id, activity.id, "objective", g(base.correct_count + fixed, base.total_count), evidence=base.id
        )
    elif settled and row.mode == "standard":
        save_best(
            db, user.id, room.id, activity.chapter_id, activity.id, "objective", row.stars_earned, row.correct_count * 100 // row.total_count, row.id
        )
    metrics = sync_chapter_progress_state(db, user.id, room, db.get(Chapter, activity.chapter_id))
    return {
        **result,
        "round_settled": settled,
        "stars_earned": row.stars_earned,
        "best_stars": best_stars(db, user.id, room.id, activity),
        "chapter_stars": metrics["earned_stars"],
    }
