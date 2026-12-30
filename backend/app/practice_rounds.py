"""Learner-owned, single-verdict objective rounds. Caller owns lock and transaction."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import lru_cache
from itertools import batched
from random import SystemRandom

from fastapi import HTTPException
from sqlalchemy import select

from app.chapter_tasks.stars import objective_stars, save_best, sync_chapter_progress_state
from app.course_content.learning import learning_questions
from app.course_content.page_references import source_pages_batch
from app.question_similarity import is_repetitive_pair, question_fingerprint
from app.public_questions import public_question
from app.question_domain import decode_response, is_envelope
from app.question_history import issued_grading_pair, issued_questions, load_versions, require_version, statement
from app.models import (
    Chapter,
    Classroom,
    CourseInstance,
    KnowledgePoint,
    Material,
    MaterialChapter,
    PracticeRound,
    PracticeRoundItem,
    Question,
    QuestionExposure,
    QuestionSecret,
    Submission,
    TaskStarBest,
    User,
    now,
)
from app.submission_grading import public_feedback
from app.practice_rules import eligible_questions
from app.practice_rules import allocate_initial, candidate_pool
from app.question_types import STRUCTURED_KINDS, question_type
from app.question_pacing import SLOT_SECONDS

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


def _source_number(value):
    if isinstance(value, str) and value.isascii() and value.isdecimal():
        value = value.lstrip("0")
        if 0 < len(value) <= 10:
            value = int(value)
    return value if type(value) is int and 0 < value <= 2_147_483_647 else None


def _direct_location(source):
    source = source if isinstance(source, dict) else {}
    return _source_number(source.get("material_id")), _source_number(source.get("page_no"))


def _accessible_material_ids(db, user, room):
    """Materials linked to at least one chapter the learner is authorized to access in this classroom."""
    if user is None or room is None:
        return set()
    from app.course_content.access import accessible_chapter_ids

    allowed_chapters = accessible_chapter_ids(db, user, room)
    if not allowed_chapters:
        return set()
    stmt = (
        select(Material.id)
        .join(MaterialChapter, MaterialChapter.material_id == Material.id)
        .where(
            Material.course_instance_id == room.course_id,
            Material.deleted_at.is_(None),
            MaterialChapter.chapter_id.in_(allowed_chapters),
        )
    )
    if user.role != "admin":
        stmt = stmt.where(Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id))
    return set(db.scalars(stmt))


def _question_locations(db, course_id, questions, *, allowed_material_ids=None):
    """Resolve a single review page in source order, restricted to authorized materials when provided."""
    locations = {}
    pending = defaultdict(dict)
    for q in questions:
        mid, page = _direct_location(q.source)
        if allowed_material_ids is not None and mid is not None and mid not in allowed_material_ids:
            locations[q.id] = (None, None)
            continue
        locations[q.id] = (mid, page)
        if mid is not None and page is not None:
            continue
        values = q.source.get("page_ids") if isinstance(q.source, dict) else None
        if isinstance(values, list):
            refs = [v for v in values if type(v) is int and v > 0]
            if refs:
                pending[mid][q.id] = refs
    if not pending:
        return locations
    if allowed_material_ids is not None and not allowed_material_ids:
        return locations
    teacher = db.scalar(select(User).join(CourseInstance, CourseInstance.teacher_id == User.id).where(CourseInstance.id == course_id))
    if teacher is None:
        return locations
    all_refs = {ref for group in pending.values() for candidates in group.values() for ref in candidates}
    by_material, global_unique = source_pages_batch(db, course_id, teacher, all_refs, allowed_material_ids=allowed_material_ids)
    for mid, group in pending.items():
        for qid, candidates in group.items():
            page = locations[qid][1]
            for ref in candidates:
                if mid is not None:
                    resolved_page = by_material.get((mid, ref))
                    location = (mid, resolved_page) if resolved_page is not None else None
                else:
                    location = global_unique.get(ref)
                if location and _source_number(location[1]) and page in (None, location[1]):
                    locations[qid] = location
                    break
    return locations


def _page_priority(item, location):
    material_id, page = location
    parent_material = _source_number(item.source_material_id)
    parent_page = _source_number(item.source_page_no)
    if material_id is not None and material_id == parent_material and page is not None and parent_page is not None:
        return (0, abs(page - parent_page))
    return (1, 0)


def add_item(db, row, course_id, question, point, slot, position, parent=None, depth=0, *, seen=None, location=None, allowed_material_ids=None):
    if location is None:
        # Arena visibility checks compare the explicit material ID at draw time.
        if row.mode == "arena":
            location = _direct_location(question.source)
        else:
            if allowed_material_ids is None:
                allowed_material_ids = _accessible_material_ids(db, db.get(User, row.user_id), db.get(Classroom, row.classroom_id))
            location = _question_locations(db, course_id, [question], allowed_material_ids=allowed_material_ids)[question.id]
    item = PracticeRoundItem(
        round_id=row.id,
        position=position,
        slot_index=slot,
        depth=depth,
        parent_item_id=parent,
        knowledge_point_id=point,
        question_id=question.id,
        question_revision=question.definition_revision,
        source_material_id=location[0],
        source_page_no=location[1],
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
            .where(
                PracticeRound.base_round_id == base,
                PracticeRoundItem.status == "accepted",
                PracticeRoundItem.parent_item_id.is_not(None),
            )
        )
    )


def recovery_progress(db, row):
    base = db.get(PracticeRound, row.base_round_id) if row.base_round_id else None
    if not base or base.total_count <= 0:
        return None, 0
    fixed = len(repaired_ids(db, base.id))
    return base, min(base.total_count, base.correct_count + fixed)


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
                "question_revision",
                "knowledge_point_id",
                "source_material_id",
                "source_page_no",
                "status",
                "submission_id",
            )
        },
        "feedback": public_feedback(item.question_id, feedback),
        "repaired": item.id in repaired,
    }


def payload(db, row, *, visible_questions=None, round_items=None):
    if row is None:
        return None
    repaired = repaired_ids(db, row.id) if row.mode == "standard" else ()
    all_items = items(db, row.id) if round_items is None else round_items
    submissions = {}
    if any(i.submission_id for i in all_items):
        submissions = {sub.id: sub for sub in db.execute(
            select(Submission.id, Submission.feedback, Submission.answer)
            .join(PracticeRoundItem, PracticeRoundItem.submission_id == Submission.id)
            .where(
                PracticeRoundItem.round_id == row.id,
                Submission.user_id == row.user_id,
                Submission.classroom_id == row.classroom_id,
                Submission.question_id == PracticeRoundItem.question_id,
            )
        )}
    entries = []
    for item in all_items:
        if visible_questions is not None and item.question_id not in visible_questions:
            continue
        attempt = submissions.get(item.submission_id) if item.status != "unanswered" else None
        feedback = attempt.feedback if attempt else None
        if feedback and isinstance(attempt.answer, dict) and attempt.answer.get("version") == 2:
            feedback = {k: v for k, v in feedback.items() if k != "cases"}
        entry = item_payload(item, repaired, feedback)
        if attempt is not None:
            # Only the learner's own locked selection, never the private grading key.
            entry["submitted_answer"] = attempt.answer
        entries.append(entry)
    result = {
        **{
            k: getattr(row, k)
            for k in ("id", "mode", "round_no", "status", "grants_stars", "base_round_id", "correct_count", "total_count", "stars_earned")
        },
        "items": entries,
        "answered_count": sum(i.status != "unanswered" for i in all_items),
    }
    if row.mode == "weak_recovery":
        base, effective = recovery_progress(db, row)
        if base:
            result.update(base_effective_correct=effective, base_total_count=base.total_count)
            if row.status == "completed":
                # Never award additional stars just by reloading a completed legacy round.
                result["stars_earned"] = min(row.stars_earned, objective_stars(effective, base.total_count))
        elif row.status == "completed":
            result["stars_earned"] = None
    return result


def best_stars(db, uid, cid, activity):
    row = db.get(TaskStarBest, (uid, cid, activity.chapter_id, activity.id))
    return row.best_stars if row else 0


def assigned_questions(db, row, course_id):
    entries = items(db, row.id) if row else []
    by_id = {q.id: q for q in db.scalars(eligible_questions(course_id, audience=(row.user_id, row.classroom_id)).where(Question.id.in_([i.question_id for i in entries])))}
    if row and row.status == "in_progress" and any(i.question_id not in by_id for i in entries):
        raise HTTPException(409, "本轮题目已变更，请联系教师")
    return issued_questions(db, [(i.question_id, i.question_revision) for i in entries], by_id)


def seen_ids(db, uid, course_id):
    return set(db.scalars(select(QuestionExposure.question_id).filter_by(user_id=uid, course_instance_id=course_id)))


def _question_fingerprints(db, qids):
    unique_ids = list(dict.fromkeys(qid for qid in qids if qid))
    if not unique_ids:
        return {}
    rows = []
    answers = {}
    for chunk in batched(unique_ids, 500):
        rows.extend(
            db.execute(
                select(Question.id, Question.title, Question.kind, Question.prompt, Question.options, Question.structure).where(Question.id.in_(chunk))
            )
        )
        for qid, ans in db.execute(
            select(QuestionSecret.question_id, QuestionSecret.answer).where(QuestionSecret.question_id.in_(chunk))
        ):
            answers[qid] = ans
    return {
        qid: question_fingerprint(
            prompt or title or "", kind, title=title or "", options=options, answer=answers.get(qid), structure=structure,
        )
        for qid, title, kind, prompt, options, structure in rows
    }


def alternative(db, course_id, item, pool, excluded, goal, *, allowed_material_ids=None):
    choices = list(db.scalars(select(Question).where(Question.id.in_(set(pool.get(item.knowledge_point_id, {})) - excluded))))
    if not choices:
        return None
    rng.shuffle(choices)
    locations = _question_locations(db, course_id, choices, allowed_material_ids=allowed_material_ids)
    fps = _question_fingerprints(db, [*(q.id for q in choices), *excluded])
    excluded_fps = [fps[qid] for qid in excluded if qid in fps]

    def priority(q):
        q_fp = fps.get(q.id)
        is_dup = 1 if (q_fp is not None and any(is_repetitive_pair(q_fp, ex_fp) for ex_fp in excluded_fps)) else 0
        return (is_dup, *_page_priority(item, locations[q.id]), -goal.get(q.kind, 0))

    question = min(choices, key=priority)
    return question, locations[question.id]


@dataclass
class RecoveryStatus:
    base: PracticeRound | None
    gaps: list[PracticeRoundItem]
    draws: list[tuple[PracticeRoundItem, Question]]
    current_best: int
    can_raise_stars: bool
    blocked_reason: str | None

    @property
    def repairable_count(self):
        return len(self.draws) if self.can_raise_stars else 0


def _match_recovery_draws(db, course_id, gaps, pool, excluded, *, allowed_material_ids=None):
    if not gaps:
        return []
    candidate_ids = {qid for gap in gaps for qid in pool.get(gap.knowledge_point_id, {}) if qid not in excluded}
    if not candidate_ids:
        return []
    by_id = {q.id: q for q in db.scalars(select(Question).where(Question.id.in_(candidate_ids)))}
    locations = _question_locations(db, course_id, by_id.values(), allowed_material_ids=allowed_material_ids)
    adj = []
    for gap in gaps:
        choices = [by_id[qid] for qid in pool.get(gap.knowledge_point_id, {}) if qid in by_id]
        rng.shuffle(choices)

        choices.sort(key=lambda q: _page_priority(gap, locations[q.id]))
        adj.append([q.id for q in choices])

    matched_gap: dict[str, int] = {}

    def augment(u, visited):
        for qid in adj[u]:
            if qid in visited:
                continue
            visited.add(qid)
            owner = matched_gap.get(qid)
            if owner is None or augment(owner, visited):
                matched_gap[qid] = u
                return True
        return False

    for u in range(len(gaps)):
        augment(u, set())
    by_gap = {u: qid for qid, u in matched_gap.items()}
    return [(gaps[u], by_id[by_gap[u]]) for u in range(len(gaps)) if u in by_gap]


def recovery_status(db, uid, cid, activity):
    rules = activity.content.get("practice_rules")
    base = latest(db, uid, cid, activity.id, mode="standard", status="completed") if rules else None
    current_best = best_stars(db, uid, cid, activity)
    if not base or base.total_count <= 0:
        return RecoveryStatus(base, [], [], current_best, False, None)
    repaired = repaired_ids(db, base.id)
    gaps = [i for i in items(db, base.id) if i.status == "wrong" and i.id not in repaired]
    excluded = seen_ids(db, uid, activity.course_instance_id)
    pool = candidate_pool(db, activity) if gaps else {}
    allowed_materials = _accessible_material_ids(db, db.get(User, uid), db.get(Classroom, cid)) if gaps else set()
    draws = _match_recovery_draws(db, activity.course_instance_id, gaps, pool, excluded, allowed_material_ids=allowed_materials)
    max_effective = min(base.total_count, base.correct_count + len(repaired) + len(draws))
    can_raise_stars = bool(draws) and objective_stars(max_effective, base.total_count) > current_best
    reason = None
    if not can_raise_stars and current_best < 3 and gaps:
        reason = "insufficient_for_star" if draws else "no_unseen"
    return RecoveryStatus(base, gaps, draws, current_best, can_raise_stars, reason)


def _round_weak_points(db, cid, activity, view, recovery):
    # A fixed sheet has no draw point. Use the tags at issue time for each visible
    # mistake, including when the teacher has since edited the question.
    if not view or view["status"] != "completed":
        return []
    counts = Counter()
    if activity.content.get("practice_rules"):
        counts.update(gap.knowledge_point_id for gap in recovery.gaps if gap.knowledge_point_id is not None)
    else:
        refs = [(slot["question_id"], slot["question_revision"]) for slot in view["items"] if slot["status"] == "wrong"]
        versions = load_versions(db, refs)
        for ref in refs:
            if ref in versions:
                counts.update(set(versions[ref].knowledge_point_ids))
    if not counts:
        return []
    room = db.get(Classroom, cid)
    query = (
        select(KnowledgePoint.id, KnowledgePoint.title)
        .join(Chapter, Chapter.id == KnowledgePoint.chapter_id)
        .where(
            KnowledgePoint.id.in_(counts),
            KnowledgePoint.course_instance_id == activity.course_instance_id,
            Chapter.course_instance_id == activity.course_instance_id,
            (KnowledgePoint.owner_id == room.teacher_id) | KnowledgePoint.owner_id.is_(None),
            (Chapter.owner_id == room.teacher_id) | Chapter.owner_id.is_(None),
        )
    )
    points = [{"id": key, "title": title, "wrong_count": counts[key]} for key, title in db.execute(query)]
    return sorted(points, key=lambda point: (-point["wrong_count"], point["id"]))


def activity_detail(db, user, cid, activity, row, questions):
    active = row if row and row.status == "in_progress" else None
    recovery = recovery_status(db, user.id, cid, activity)
    view = payload(db, row, visible_questions={q.id for q in questions})
    return {
        "practice_mode": "knowledge" if activity.content.get("practice_rules") else "fixed",
        "best_stars": recovery.current_best,
        "active_round": view if active else None,
        "latest_round": view,
        "can_restart": not active,
        "can_weak_recovery": bool(recovery.can_raise_stars and not active),
        "repairable_count": 0 if active else recovery.repairable_count,
        "recovery_unavailable_reason": None if active else recovery.blocked_reason,
        "recovery_unseen_count": 0 if active else len(recovery.draws),
        "weak_knowledge_points": _round_weak_points(db, cid, activity, view, recovery),
    }


def fixed_objectives(db, activity, room):
    questions = learning_questions(db, activity, room.teacher_id)
    allowed = set(db.scalars(eligible_questions(room.course_id).where(Question.id.in_([q.id for q in questions])).with_only_columns(Question.id)))
    if any(q.id not in allowed for q in questions):
        raise HTTPException(409, "题单包含不可用于练习的题目")
    return questions


def draw_pool_round(rules, pool, seconds, seen, wrong, is_similar=None, *, student_ids=None):
    """Try bounded draws. Teacher minima stay mandatory, pool proportions are preferences."""
    target = rules.get("target_seconds")
    weights = {g["knowledge_point_id"]: g.get("pool_by_kind", {}) for g in rules["goals"]}
    required = {g["knowledge_point_id"]: g.get("by_kind", {}) for g in rules["goals"]}
    count = sum(max(g["total"], sum(g.get("by_kind", {}).values())) for g in rules["goals"])
    practical = {
        kind for pid, choices in pool.items() for kind in set(choices.values())
        if kind in STRUCTURED_KINDS and weights[pid].get(kind)
    }
    # Large manually expanded pools should not turn a round start into an exhaustive search.
    attempts = min(40, max(1, 1600 // max(1, count)), max(1, 60000 // max(1, sum(map(len, pool.values())))))
    similar = lru_cache(maxsize=4096)(is_similar) if is_similar else None
    best = None
    for _ in range(attempts):
        ordered = {}
        for pid, choices in pool.items():
            mix = weights[pid]
            # Draw tickets without replacement. Each additional stock item of a
            # common type must not increase the intended weight of that type.
            tickets = [kind for kind, n in mix.items() for _ in range(n)]
            rng.shuffle(tickets)
            ranks = defaultdict(list)
            for pos, kind in enumerate(tickets):
                ranks[kind].append(pos)
            ids = list(choices)
            rng.shuffle(ids)
            ids.sort(key=lambda q: (q in seen, q not in wrong))

            rank = {}
            for qid in ids:
                kind = choices[qid]
                priority = ranks[kind].pop() if ranks[kind] else len(tickets)
                rank[qid] = (qid in seen, bool(mix) and not mix.get(kind), priority)
            ordered[pid] = {qid: choices[qid] for qid in sorted(ids, key=rank.__getitem__)}
        selection = allocate_initial(rules, ordered, shuffle=False, is_similar=similar, student_ids=student_ids, seen=seen)
        repeats = outside = duplicates = elapsed = 0
        missing = practical.copy()
        for pid, ids in selection.items():
            kinds = Counter(pool[pid][qid] for qid in ids)
            duplicates += sum(max(0, n - max(1, required[pid].get(k, 0))) for k, n in kinds.items())
            if weights[pid]:
                missing.difference_update(k for k in kinds if weights[pid].get(k))
                outside += sum(max(0, n - weights[pid].get(k, 0)) for k, n in kinds.items())
            repeats += sum(qid in seen for qid in ids)
            elapsed += sum(seconds[qid] for qid in ids)
        deviation = abs(elapsed - target) + max(0, elapsed - target) if target else 0
        # One short question of slack for each extra skill covered, never a quota.
        variety = 30 * len(missing) if len(practical) > 1 else 0
        score = (repeats, outside, deviation + 60 * duplicates + variety)
        if best is None or score < best[0]:
            best = (score, selection)
        if score == (0, 0, 0):
            break
    # The attempt budget always includes at least one draw, even for a large pool.
    assert best is not None
    return best[1]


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
        recovery = recovery_status(db, user.id, room.id, activity)
        base = recovery.base
        if not base or not recovery.draws:
            raise HTTPException(409, "没有未见过的补星题，可开新一轮")
        if not recovery.can_raise_stars:
            if recovery.current_best >= 3:
                raise HTTPException(409, "当前练习已达满星，无需补星")
            raise HTTPException(409, "剩余未见新题不足以提升星级，可开新一轮")
        draws = [(q, gap.knowledge_point_id, gap.id) for gap, q in recovery.draws]
    elif rules:
        student_ids = set()
        pool = candidate_pool(db, activity, audience=(user.id, room.id), student_ids=student_ids)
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
        all_pool_ids = [qid for choices in pool.values() for qid in choices]
        pool_fps = _question_fingerprints(db, all_pool_ids)

        def _is_similar_qid(qid_a: str, qid_b: str) -> bool:
            fp_a, fp_b = pool_fps.get(qid_a), pool_fps.get(qid_b)
            return bool(fp_a is not None and fp_b is not None and is_repetitive_pair(fp_a, fp_b))

        try:
            if any(g.get("pool_by_kind") for g in rules["goals"]):
                seconds = {}
                for chunk in batched(set(all_pool_ids), 500):
                    stmt = select(Question.id, Question.kind, Question.source).where(Question.id.in_(chunk))
                    for qid, kind, source in db.execute(stmt):
                        level = (source or {}).get("difficulty")
                        seconds[qid] = SLOT_SECONDS[kind][{"易": 0, "难": 2}.get(level, 1)]
                selections = draw_pool_round(rules, pool, seconds, seen, wrong, _is_similar_qid,
                                             student_ids=student_ids)
            else:
                selections = allocate_initial(rules, pool, shuffle=False, is_similar=_is_similar_qid,
                                              student_ids=student_ids, seen=seen)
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
    allowed_materials = _accessible_material_ids(db, user, room)
    locations = _question_locations(db, room.course_id, (q for q, _, _ in draws), allowed_material_ids=allowed_materials)
    for slot, (question, point, parent) in enumerate(draws):
        add_item(db, row, room.course_id, question, point, slot, slot, parent=parent, location=locations[question.id])
    return row


def validate_item(db, user, cid, activity_id, rid, iid, qid=None):
    row = db.get(PracticeRound, rid) if rid else None
    item = db.get(PracticeRoundItem, iid) if iid else None
    if not row or (row.user_id, row.classroom_id, row.activity_id) != (user.id, cid, activity_id) or not item or item.round_id != row.id:
        raise HTTPException(404, "题位不属于当前轮次")
    if qid is not None and qid != item.question_id:
        raise HTTPException(422, "题位与题目不匹配")
    return row, item


def grade(db, user, room, activity, row, item, answer, key):
    from app.submission_grading import format_objective_answer, public_submission, question_explanation, stage_submission

    from app.answer_values import same_json
    from app.case_contracts import is_v2

    normalized = is_envelope(answer)
    if row.status != "in_progress" or item.status != "unanswered":
        # The response may have been lost after commit. Rebuild it from immutable
        # evidence, never run the grading, consolidation or star transitions again.
        if normalized and item.submission_id:
            answer = decode_response(statement(require_version(db, item.question_id, item.question_revision)), answer)
        if (normalized or is_v2(answer)) and item.submission_id:
            saved = db.get(Submission, item.submission_id)
            if (saved and saved.practice_receipt is not None and saved.idempotency_key == key
                    and (saved.user_id, saved.classroom_id, saved.activity_id, saved.round_id, saved.round_item_id, saved.question_id)
                    == (user.id, room.id, activity.id, row.id, item.id, item.question_id)
                    and same_json(saved.answer, answer)):
                return {**public_submission(saved), **saved.practice_receipt}
        raise HTTPException(409, "本题已锁定")
    question = db.scalar(eligible_questions(room.course_id, audience=(user.id, room.id)).where(Question.id == item.question_id))
    if not question:
        raise HTTPException(409, "该题已不可用于练习")
    question, secret = issued_grading_pair(db, question, item.question_revision)
    answer = decode_response(question, answer)
    if not question_type(question.kind).complete(question, answer, None):
        raise HTTPException(422, "请先完成本题")
    if db.scalar(select(Submission.id).filter_by(user_id=user.id, classroom_id=room.id, idempotency_key=key)):
        raise HTTPException(409, "此幂等标识已用于其他提交")
    sub = stage_submission(db, user, room.id, activity, question, answer, None, key, "submit", secrets_by_qid={question.id: secret})
    sub.round_id, sub.round_item_id, sub.practice_mode = row.id, item.id, row.mode
    sub.feedback = {
        **sub.feedback,
        "explanation": question_explanation(question),
        "source_material_id": _source_number(item.source_material_id),
        "source_page_no": _source_number(item.source_page_no),
    }
    sub.feedback = {**sub.feedback, "correct_answer": format_objective_answer(question, secret, answer)}
    if item.question_id.startswith("student-"):
        from app.creation import Work, nickname
        work = db.scalar(select(Work).filter_by(question=item.question_id, room=room.id))
        if work:
            sub.feedback = {**sub.feedback, "author_nickname": nickname(db, work)}
    item.status = "accepted" if sub.status == "accepted" else "wrong"
    item.submission_id = sub.id
    row.correct_count += int(item.status == "accepted")
    row.revision += 1
    result = public_submission(sub)
    base_keys = set(result)

    def finish(**extra):
        result.update(extra)
        if normalized or is_v2(question.structure):
            sub.practice_receipt = {k: v for k, v in result.items() if k not in base_keys}
        return result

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
        allowed_materials = _accessible_material_ids(db, user, room)
        draw = alternative(db, room.course_id, item, pool, {i.question_id for i in entries}, needed, allowed_material_ids=allowed_materials)
        if draw:
            q, location = draw
            for later in reversed(entries):
                if later.position > item.position:
                    later.position += 1
                    db.flush()
            extra = add_item(db, row, room.course_id, q, item.knowledge_point_id, item.slot_index, item.position + 1, item.id, 1, location=location)
            entries.append(extra)
            result.update(appended_item=item_payload(extra), appended_question=public_question(q))
    if row.mode == "arena":
        return finish(grants_stars=False)
    settled = all(i.status != "unanswered" for i in entries)
    if settled:
        row.status, row.completed_at = "completed", now()
    if row.mode == "weak_recovery":
        base, effective = recovery_progress(db, row)
        repaired_stars = objective_stars(effective, base.total_count) if base else 0
        if not row.correct_count:
            # A pre-upgrade baseline can already cross a new threshold without any repairs.
            repaired_stars = min(repaired_stars, best_stars(db, user.id, room.id, activity))
        if base:
            result.update(base_effective_correct=effective, base_total_count=base.total_count)
            if item.status == "accepted":
                save_best(db, user.id, room.id, activity.chapter_id, activity.id, "objective", repaired_stars, evidence=base.id)
        if settled:
            row.stars_earned = repaired_stars
    elif settled and row.mode == "standard":
        row.stars_earned = objective_stars(row.correct_count, row.total_count)
        save_best(
            db, user.id, room.id, activity.chapter_id, activity.id, "objective", row.stars_earned, row.correct_count * 100 // row.total_count, row.id
        )
    metrics = sync_chapter_progress_state(db, user.id, room, db.get(Chapter, activity.chapter_id))
    return finish(
        round_settled=settled, stars_earned=row.stars_earned,
        best_stars=best_stars(db, user.id, room.id, activity), chapter_stars=metrics["earned_stars"],
    )
