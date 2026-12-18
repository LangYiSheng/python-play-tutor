"""Chapter-scoped activity assembly: inventory, balanced preview, and replacement candidates."""

from __future__ import annotations

import random
from collections import defaultdict, deque
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import batched
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..case_contracts import is_v2
from ..code_compare import has_comparison_example
from ..coding_questions import CODING_TYPES, normalize_question_usage
from ..models import (
    Activity,
    ActivityQuestion,
    KnowledgePoint,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    QuestionSecret,
    User,
)
from ..practice_rules import allocate_initial
from ..question_types import ASSESSMENT_KINDS, CORE_OBJECTIVE_KINDS, OBJECTIVE_KINDS
from ..question_usages import chapter_question_bindings, question_usages
from ..teacher_scope import own_course
from . import adapter, exercise_store
from .contracts import (
    ActivityAssemblyCategory,
    ActivityAssemblyDraftsRequest,
    ActivityAssemblyPreviewRequest,
    ActivityDifficultyFilter,
    ActivityReplacementCandidatesRequest,
)
from ..question_pacing import SLOT_SECONDS as SLOT_SECONDS
from .engine import coding_exercises as coding_exercises_engine
from .engine import exercises as exercises_engine

OBJECTIVE_SLOTS = OBJECTIVE_KINDS
CODING_SUBTYPE_SLOTS: tuple[str, ...] = CODING_TYPES
CODING_SLOTS: tuple[str, ...] = ("python", *CODING_SUBTYPE_SLOTS)

SLOT_ORDER: tuple[str, ...] = (*OBJECTIVE_SLOTS, *CODING_SLOTS)

CATEGORY_SLOTS: dict[ActivityAssemblyCategory, tuple[str, ...]] = {
    "assessment": (*CORE_OBJECTIVE_KINDS, *CODING_SLOTS),
    "objective_practice": OBJECTIVE_SLOTS,
    "programming_practice": CODING_SLOTS,
}

SLOT_LABELS: dict[str, str] = {
    "single_choice": "单选题",
    "multiple_choice": "多选题",
    "boolean": "判断题",
    "fill": "填空题",
    "code_order": "代码排序题",
    "code_compare": "代码辨析题",
    "code_input": "输入构造题",
    "python": "编程题",
    "fill_code": "程序填空",
    "debug": "程序改错",
    "design": "程序设计",
}

AI_SUPPORTED_SLOTS: frozenset[str] = frozenset(
    {
        *exercise_store.REBORN_TO_STUDIO,
        "python",
        "fill_code",
        "debug",
        "design",
    }
)

MAX_ASSESSMENT_QUESTIONS = 100
MAX_REPLACEMENT_CANDIDATES = 60
MAX_AI_POINT_QUOTAS = 60
MAX_AI_CODING_KPS = 20
_UNTYPED_OBJECTIVE_AI_ORDER: tuple[str, ...] = ("single", "true_false", "fill_blank")


@dataclass(frozen=True)
class _QuestionRecord:
    id: str
    title: str
    kind: str
    status: str
    coding_type: str
    difficulty: str
    usage: str
    has_samples: bool
    prompt_preview: str
    stem_key: str
    fingerprint: exercises_engine.QuestionFingerprint
    kp_ids: tuple[int, ...]
    kp_titles: tuple[str, ...]
    usage_fields: dict[str, Any]
    needs_example_run: bool = False
    created_at: str = ""
    owner_id: int | None = None


def _empty_slot_counts(category: ActivityAssemblyCategory) -> dict[str, int]:
    return dict.fromkeys(CATEGORY_SLOTS[category], 0)


def _prompt_preview(prompt: str) -> str:
    return " ".join((prompt or "").split())[:160]


def _kp_section(point: KnowledgePoint) -> str:
    studio_meta = (point.content or {}).get("course_studio")
    if isinstance(studio_meta, dict):
        return str(studio_meta.get("section") or "")
    return ""


def _slots_for_record(record: _QuestionRecord, category: ActivityAssemblyCategory) -> tuple[str, ...]:
    allowed = CATEGORY_SLOTS[category]
    if record.kind == "python":
        return tuple(slot for slot in ("python", record.coding_type) if slot in allowed)
    return (record.kind,) if record.kind in allowed else ()


def _matches_slot(record: _QuestionRecord, slot: str) -> bool:
    if slot in OBJECTIVE_SLOTS:
        return record.kind == slot
    if slot == "python":
        return record.kind == "python"
    if slot in CODING_TYPES:
        return record.kind == "python" and record.coding_type == slot
    return False


def _is_eligible_for_category(
    record: _QuestionRecord,
    category: ActivityAssemblyCategory,
    *,
    assessment_only: bool = False,
    assessment_occupied: frozenset[str] = frozenset(),
    practice_occupied: frozenset[str] = frozenset(),
    inserted_page_occupied: frozenset[str] = frozenset(),
) -> bool:
    if category == "assessment":
        return (
            record.kind in ASSESSMENT_KINDS
            and (not assessment_only or record.usage == "assessment")
            and record.id not in practice_occupied
            and record.id not in inserted_page_occupied
        )
    if category == "objective_practice":
        return (
            record.kind in OBJECTIVE_SLOTS
            and record.usage != "assessment"
            and record.id not in assessment_occupied
            and record.id not in inserted_page_occupied
        )
    return (
        record.kind == "python"
        and record.has_samples
        and record.usage != "assessment"
        and record.id not in assessment_occupied
        and record.id not in inserted_page_occupied
    )


def _matches_difficulty(record: _QuestionRecord, difficulty: ActivityDifficultyFilter) -> bool:
    return difficulty == "all" or record.difficulty == difficulty


def _in_kp_scope(record: _QuestionRecord, selected_kp_set: set[int], include_untagged: bool) -> bool:
    if selected_kp_set and any(kid in selected_kp_set for kid in record.kp_ids):
        return True
    if include_untagged and not record.kp_ids:
        return True
    return False


def _serialize_question(record: _QuestionRecord, *, slot: str, can_approve: bool = True) -> dict[str, Any]:
    return {
        "id": record.id,
        "title": record.title,
        "kind": record.kind,
        "slot": slot,
        "coding_type": record.coding_type,
        "difficulty": record.difficulty,
        "usage": record.usage,
        "has_samples": record.has_samples,
        "prompt_preview": record.prompt_preview,
        "knowledge_point_ids": list(record.kp_ids),
        "knowledge_point_titles": list(record.kp_titles),
        "can_approve": can_approve,
        **record.usage_fields,
    }


def _validate_chapter_points(
    db: Session,
    user: User,
    instance_id: int,
    chapter_id: int,
    point_ids: Sequence[int],
) -> list[KnowledgePoint]:
    if not point_ids:
        return []
    unique_ids = list(dict.fromkeys(point_ids))
    rows = list(db.scalars(select(KnowledgePoint).where(KnowledgePoint.id.in_(unique_ids))))
    by_id = {pt.id: pt for pt in rows}
    resolved: list[KnowledgePoint] = []
    for pid in unique_ids:
        pt = by_id.get(pid)
        if pt is None or pt.deleted_at is not None or pt.course_instance_id != instance_id or pt.chapter_id != chapter_id:
            raise HTTPException(422, "知识点必须存在且属于所选章节")
        if user.role != "admin" and pt.owner_id not in {None, user.id}:
            raise HTTPException(403, "无权使用其他教师的私有知识点")
        resolved.append(pt)
    return resolved


def _load_chapter_records(
    db: Session,
    user: User,
    instance_id: int,
    chapter_id: int,
    *,
    activity_owner_id: int,
) -> tuple[list[KnowledgePoint], list[_QuestionRecord], frozenset[str], frozenset[str], frozenset[str]]:
    points = list(
        db.scalars(
            adapter.visible_query(KnowledgePoint, instance_id, user)
            .where(KnowledgePoint.chapter_id == chapter_id, KnowledgePoint.deleted_at.is_(None))
            .order_by(KnowledgePoint.id)
        )
    )
    kp_by_id: dict[int, KnowledgePoint] = {pt.id: pt for pt in points}

    q_rows = list(
        db.scalars(
            select(Question)
            .join(QuestionChapter, QuestionChapter.question_id == Question.id)
            .where(
                Question.course_instance_id == instance_id,
                Question.owner_id.is_(None) | (Question.owner_id == activity_owner_id),
                QuestionChapter.chapter_id == chapter_id,
                Question.origin != "student",
                Question.status.in_(("ready", "draft")),
                Question.deleted_at.is_(None),
            )
            .order_by(Question.id)
        )
    )
    if not q_rows:
        return points, [], frozenset(), frozenset(), frozenset()

    seen_qids: set[str] = set()
    unique_questions: list[Question] = []
    for q in q_rows:
        if q.id not in seen_qids:
            seen_qids.add(q.id)
            unique_questions.append(q)

    qids = [q.id for q in unique_questions]
    usage_by_id = question_usages(db, instance_id, user, qids)
    occupied = chapter_question_bindings(db, instance_id, chapter_id)
    q_kp_map: dict[str, list[int]] = defaultdict(list)
    answer_by_qid: dict[str, Any] = {}
    for chunk in batched(qids, 500):
        links = db.execute(
            select(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id)
            .where(
                QuestionKnowledgePoint.question_id.in_(chunk),
            )
            .order_by(QuestionKnowledgePoint.question_id, QuestionKnowledgePoint.knowledge_point_id)
        )
        for qid, kid in links:
            if kid in kp_by_id:
                q_kp_map[str(qid)].append(int(kid))
        for qid, ans in db.execute(
            select(QuestionSecret.question_id, QuestionSecret.answer).where(QuestionSecret.question_id.in_(chunk))
        ):
            answer_by_qid[str(qid)] = ans

    records: list[_QuestionRecord] = []
    for q in unique_questions:
        source = q.source if isinstance(q.source, dict) else {}
        raw_coding_type = str(source.get("coding_type") or "").strip()
        coding_type = raw_coding_type if (q.kind == "python" and raw_coding_type in CODING_TYPES) else ""
        difficulty = str(source.get("difficulty") or "").strip()
        raw_usage = normalize_question_usage(source.get("usage"))
        usage = raw_usage if raw_usage == "assessment" else ""
        created_at = str(source.get("created_at") or "").strip()
        has_samples = isinstance(q.samples, list) and len(q.samples) > 0
        kp_ids = tuple(q_kp_map.get(q.id, ()))
        kp_titles = tuple(kp_by_id[kid].title for kid in kp_ids if kid in kp_by_id)
        fp = exercises_engine.question_fingerprint(
            q.prompt or q.title or "",
            q.kind,
            title=q.title or "",
            options=q.options,
            answer=answer_by_qid.get(q.id),
            structure=q.structure,
        )
        records.append(
            _QuestionRecord(
                id=q.id,
                title=q.title,
                kind=q.kind,
                status=q.status,
                coding_type=coding_type,
                difficulty=difficulty,
                usage=usage,
                usage_fields=usage_by_id[q.id],
                needs_example_run=q.kind == "code_compare" and not is_v2(q.structure) and not has_comparison_example(answer_by_qid.get(q.id)),
                has_samples=has_samples,
                prompt_preview=_prompt_preview(q.prompt),
                stem_key=fp.stem_key,
                fingerprint=fp,
                kp_ids=kp_ids,
                kp_titles=kp_titles,
                created_at=created_at,
                owner_id=q.owner_id,
            )
        )
    return (
        points,
        records,
        frozenset(occupied["assessment"]),
        frozenset(occupied["practice"]),
        frozenset(occupied["inserted_page"]),
    )


def _load_existing_activities(
    db: Session,
    user: User,
    instance_id: int,
    chapter_id: int,
) -> list[dict[str, Any]]:
    rows = list(
        db.scalars(
            adapter.visible_query(Activity, instance_id, user)
            .where(
                Activity.chapter_id == chapter_id,
                Activity.kind.in_(("practice", "assessment")),
                Activity.deleted_at.is_(None),
            )
            .order_by(Activity.id)
        )
    )
    rows.sort(key=lambda item: (int((item.content or {}).get("order_index") or 0), item.id))
    q_counts: dict[str, int] = {}
    if rows:
        act_ids = adapter.visible_query(Activity, instance_id, user).with_only_columns(Activity.id).where(Activity.chapter_id == chapter_id)
        count_rows = db.execute(
            select(ActivityQuestion.activity_id, func.count(Question.id))
            .join(Question, Question.id == ActivityQuestion.question_id)
            .where(
                ActivityQuestion.activity_id.in_(act_ids),
                Question.deleted_at.is_(None),
            )
            .group_by(ActivityQuestion.activity_id)
        )
        q_counts = {str(aid): int(cnt) for aid, cnt in count_rows}

    result: list[dict[str, Any]] = []
    for row in rows:
        content = row.content if isinstance(row.content, dict) else {}
        practice_rules = content.get("practice_rules")
        is_goals = practice_rules is not None
        goal_count = len(practice_rules.get("goals") or []) if isinstance(practice_rules, dict) else 0
        raw_practice_kind = content.get("practice_kind", "objective")
        practice_kind: str | None = None
        if row.kind == "practice":
            practice_kind = raw_practice_kind if raw_practice_kind in {"objective", "programming"} else "objective"
        result.append(
            {
                "id": row.id,
                "title": row.title,
                "kind": row.kind,
                "practice_kind": practice_kind,
                "required": True if row.kind == "assessment" else bool(content.get("required", True)),
                "published": bool(content.get("published", True)),
                "mode": "goals" if is_goals else "fixed",
                "question_count": 0 if is_goals else q_counts.get(row.id, 0),
                "goal_count": goal_count,
            }
        )
    return result


def _distribute_count(
    total: int,
    keys: tuple[str, ...],
    *,
    cap_total: int,
    cap_each: int,
) -> dict[str, int]:
    need = min(max(0, total), cap_total)
    if need <= 0 or not keys:
        return {}
    counts: dict[str, int] = dict.fromkeys(keys, 0)
    idx = 0
    while need > 0 and any(counts[key] < cap_each for key in keys):
        key = keys[idx % len(keys)]
        if counts[key] < cap_each:
            counts[key] += 1
            need -= 1
        idx += 1
    return {key: val for key, val in counts.items() if val > 0}


def _scale_coding_counts(raw_counts: dict[str, int]) -> dict[str, int]:
    positive: dict[str, int] = {}
    for key in CODING_TYPES:
        val = int(raw_counts.get(key, 0))
        if val > 0:
            positive[key] = min(coding_exercises_engine.MAX_PER_CODING_TYPE, val)
    if not positive:
        return {}
    cap = coding_exercises_engine.MAX_TOTAL_CODING_PER_JOB
    if sum(positive.values()) <= cap:
        return positive

    scaled: dict[str, int] = dict.fromkeys(positive, 1)
    budget = cap - len(scaled)
    extras = {key: positive[key] - 1 for key in positive}
    extra_sum = sum(extras.values())
    if budget > 0 and extra_sum > 0:
        remainders: list[tuple[float, int, str]] = []
        for key in positive:
            exact = budget * (extras[key] / extra_sum)
            add = min(extras[key], int(exact), coding_exercises_engine.MAX_PER_CODING_TYPE - scaled[key])
            scaled[key] += add
            remainders.append((exact - add, positive[key], key))
        left = cap - sum(scaled.values())
        for _, _, key in sorted(remainders, key=lambda item: (-item[0], -item[1], CODING_TYPES.index(item[2]))):
            if left <= 0:
                break
            if scaled[key] < positive[key] and scaled[key] < coding_exercises_engine.MAX_PER_CODING_TYPE:
                scaled[key] += 1
                left -= 1
    return scaled


def _pick_balanced_for_slot(
    candidates: Sequence[_QuestionRecord],
    need: int,
    *,
    selected_kp_set: set[int],
    kp_usage_counts: dict[int, int],
    used_fps: list[exercises_engine.QuestionFingerprint],
    avoid_dup_stems: bool,
    rng: random.Random,
) -> list[_QuestionRecord]:
    if need <= 0 or not candidates:
        return []

    ordered_kps = list(selected_kp_set)
    rng.shuffle(ordered_kps)
    kp_rank: dict[int, int] = {kid: idx for idx, kid in enumerate(ordered_kps)}

    buckets: dict[int, list[_QuestionRecord]] = defaultdict(list)
    for rec in candidates:
        matching_kps = [kid for kid in rec.kp_ids if kid in selected_kp_set]
        if matching_kps:
            target_kp = min(
                matching_kps,
                key=lambda kid: (kp_usage_counts.get(kid, 0), len(buckets[kid]), kp_rank.get(kid, 0)),
            )
            buckets[target_kp].append(rec)
        else:
            buckets[0].append(rec)

    for items in buckets.values():
        rng.shuffle(items)

    bucket_tie: dict[int, float] = {bkey: rng.random() for bkey in buckets}
    picked: list[_QuestionRecord] = []
    while len(picked) < need:
        active_keys = [bkey for bkey, items in buckets.items() if items]
        if not active_keys:
            break
        active_keys.sort(key=lambda bkey: (kp_usage_counts.get(bkey, 0), 1 if bkey == 0 else 0, bucket_tie[bkey]))
        progressed = False
        for bkey in active_keys:
            if len(picked) >= need:
                break
            items = buckets[bkey]
            chosen: _QuestionRecord | None = None
            while items:
                candidate = items.pop()
                if avoid_dup_stems and any(
                    exercises_engine.is_near_duplicate_question(candidate.fingerprint, used_fp)
                    for used_fp in used_fps
                ):
                    continue
                chosen = candidate
                break
            if chosen is not None:
                picked.append(chosen)
                used_fps.append(chosen.fingerprint)
                matched = [kid for kid in chosen.kp_ids if kid in selected_kp_set]
                if matched:
                    for kid in matched:
                        kp_usage_counts[kid] = kp_usage_counts.get(kid, 0) + 1
                else:
                    kp_usage_counts[0] = kp_usage_counts.get(0, 0) + 1
                progressed = True
        if not progressed:
            break
    return picked


def _find_unmatched_goal_groups(
    rules: dict[str, Any],
    pool: dict[int, dict[str, str]],
) -> list[tuple[int, str | None, int]]:
    """Run bipartite matching across all goals without short-circuiting to quantify cross-KP shortages."""
    quotas: dict[tuple[int, str | None], int] = {}
    candidates: dict[tuple[int, str | None], list[str]] = {}
    for goal in rules["goals"]:
        point = int(goal["knowledge_point_id"])
        minima: dict[str, int] = dict(goal.get("by_kind") or {})
        remaining = max(0, int(goal.get("total") or 0) - sum(minima.values()))
        choices = pool.get(point, {})
        for kind, count in [*minima.items(), (None, remaining)]:
            if count > 0:
                group = (point, kind)
                quotas[group] = count
                if kind is None:
                    candidates[group] = list(choices.keys())
                else:
                    candidates[group] = [qid for qid, actual in choices.items() if actual == kind]

    assigned: dict[str, tuple[int, str | None]] = {}
    unmatched: list[tuple[int, str | None, int]] = []

    def augment(start_group: tuple[int, str | None]) -> bool:
        queue: deque[tuple[int, str | None]] = deque([start_group])
        parents: dict[tuple[int, str | None], tuple[tuple[int, str | None], str] | None] = {start_group: None}
        while queue:
            current = queue.popleft()
            for qid in candidates[current]:
                owner = assigned.get(qid)
                if owner is None:
                    while current != start_group:
                        assigned[qid] = current
                        prev = parents[current]
                        assert prev is not None
                        current, qid = prev
                    assigned[qid] = start_group
                    return True
                if owner not in parents:
                    parents[owner] = (current, qid)
                    queue.append(owner)
        return False

    for group in sorted(quotas, key=lambda g: len(candidates[g]) - quotas[g]):
        needed = quotas[group]
        for qid in candidates[group]:
            if qid not in assigned:
                assigned[qid] = group
                needed -= 1
                if needed == 0:
                    break
        for remaining in range(needed, 0, -1):
            if not augment(group):
                unmatched.append((group[0], group[1], remaining))
                break
    return unmatched


def _compute_feasible_goals(
    base_rules: dict[str, Any],
    pool: dict[int, dict[str, str]],
) -> list[dict[str, Any]]:
    """Compute maximal lowered PracticeGoals guaranteed to pass allocate_initial without reserve."""
    try:
        allocate_initial(base_rules, pool, shuffle=False)
        return [
            {
                "knowledge_point_id": int(goal["knowledge_point_id"]),
                "total": int(goal.get("total") or 0),
                "by_kind": dict(goal.get("by_kind") or {}),
            }
            for goal in base_rules["goals"]
        ]
    except ValueError:
        pass

    typed_quotas: dict[tuple[int, str | None], int] = {}
    candidates: dict[tuple[int, str | None], list[str]] = {}
    for goal in base_rules["goals"]:
        point = int(goal["knowledge_point_id"])
        choices = pool.get(point, {})
        candidates[(point, None)] = list(choices.keys())
        for kind, count in (goal.get("by_kind") or {}).items():
            if int(count) > 0:
                group = (point, str(kind))
                typed_quotas[group] = int(count)
                candidates[group] = [qid for qid, actual in choices.items() if actual == kind]

    assigned: dict[str, tuple[int, str | None]] = {}

    def augment(start_group: tuple[int, str | None]) -> bool:
        queue: deque[tuple[int, str | None]] = deque([start_group])
        parents: dict[tuple[int, str | None], tuple[tuple[int, str | None], str] | None] = {start_group: None}
        while queue:
            current = queue.popleft()
            for qid in candidates[current]:
                owner = assigned.get(qid)
                if owner is None:
                    while current != start_group:
                        assigned[qid] = current
                        prev = parents[current]
                        assert prev is not None
                        current, qid = prev
                    assigned[qid] = start_group
                    return True
                if owner not in parents:
                    parents[owner] = (current, qid)
                    queue.append(owner)
        return False

    def match_group(group: tuple[int, str | None], needed: int) -> None:
        for qid in candidates[group]:
            if needed <= 0:
                break
            if qid not in assigned:
                assigned[qid] = group
                needed -= 1
        while needed > 0 and augment(group):
            needed -= 1

    # Pass 1: maximize typed by_kind quotas first.
    for typed_group in sorted(typed_quotas, key=lambda g: len(candidates[g]) - typed_quotas[g]):
        match_group(typed_group, typed_quotas[typed_group])

    # Pass 2: fill remaining total demand per KP using any available kind in its pool.
    matched_by_point: dict[int, int] = defaultdict(int)
    for point, _ in assigned.values():
        matched_by_point[point] += 1

    any_quotas: dict[tuple[int, str | None], int] = {}
    for goal in base_rules["goals"]:
        point = int(goal["knowledge_point_id"])
        want_total = int(goal.get("total") or 0)
        still_needed = max(0, want_total - matched_by_point[point])
        if still_needed > 0:
            any_quotas[(point, None)] = still_needed

    for any_group in sorted(any_quotas, key=lambda g: len(candidates[g]) - any_quotas[g]):
        match_group(any_group, any_quotas[any_group])

    group_counts: dict[tuple[int, str | None], int] = defaultdict(int)
    for assigned_group in assigned.values():
        group_counts[assigned_group] += 1

    feasible: list[dict[str, Any]] = []
    for goal in base_rules["goals"]:
        point = int(goal["knowledge_point_id"])
        lowered_by_kind = {
            str(kind): cnt
            for kind in (goal.get("by_kind") or {})
            if (cnt := group_counts.get((point, str(kind)), 0)) > 0
        }
        matched_any = group_counts.get((point, None), 0)
        matched_total = sum(lowered_by_kind.values()) + matched_any
        if matched_total <= 0:
            continue
        lowered_total = min(int(goal.get("total") or 0), matched_total)
        feasible.append(
            {
                "knowledge_point_id": point,
                "total": lowered_total,
                "by_kind": lowered_by_kind,
            }
        )

    if feasible:
        allocate_initial({"goals": feasible}, pool, shuffle=False)
    return feasible


def get_inventory(
    db: Session,
    user: User,
    course_id: int,
    *,
    chapter_id: int,
    category: ActivityAssemblyCategory,
    difficulty: ActivityDifficultyFilter = "all",
    assessment_only: bool = False,
) -> dict[str, Any]:
    """Return chapter question inventory by slot and knowledge point plus existing activities."""
    course = own_course(db, user, course_id)
    instance_id = course.id
    chapter = adapter.authoring_chapter(db, user, chapter_id, instance_id)
    points, all_records, assessment_occupied, practice_occupied, inserted_page_occupied = _load_chapter_records(
        db,
        user,
        instance_id,
        chapter_id,
        activity_owner_id=course.teacher_id,
    )

    total_ready = 0
    total_draft = 0
    untagged_ready = 0
    untagged_draft = 0
    excluded_conflict_count = 0
    ready_by_slot = _empty_slot_counts(category)
    draft_by_slot = _empty_slot_counts(category)
    untagged_ready_by_slot = _empty_slot_counts(category)
    untagged_draft_by_slot = _empty_slot_counts(category)

    point_stats: dict[int, dict[str, Any]] = {
        pt.id: {
            "id": pt.id,
            "title": pt.title,
            "section": _kp_section(pt),
            "ready_total": 0,
            "draft_total": 0,
            "ready_by_slot": _empty_slot_counts(category),
            "draft_by_slot": _empty_slot_counts(category),
        }
        for pt in points
    }

    for rec in all_records:
        if not _matches_difficulty(rec, difficulty):
            continue
        if not _is_eligible_for_category(rec, category, assessment_only=assessment_only):
            continue
        if not _is_eligible_for_category(
            rec,
            category,
            assessment_only=assessment_only,
            assessment_occupied=assessment_occupied,
            practice_occupied=practice_occupied,
            inserted_page_occupied=inserted_page_occupied,
        ):
            if rec.status == "ready":
                excluded_conflict_count += 1
            continue
        slots = _slots_for_record(rec, category)
        if not slots:
            continue
        is_ready = rec.status == "ready"
        if is_ready:
            total_ready += 1
            for slot in slots:
                ready_by_slot[slot] += 1
        else:
            total_draft += 1
            for slot in slots:
                draft_by_slot[slot] += 1

        if not rec.kp_ids:
            if is_ready:
                untagged_ready += 1
                for slot in slots:
                    untagged_ready_by_slot[slot] += 1
            else:
                untagged_draft += 1
                for slot in slots:
                    untagged_draft_by_slot[slot] += 1
        else:
            for kid in rec.kp_ids:
                stat = point_stats.get(kid)
                if stat is None:
                    continue
                if is_ready:
                    stat["ready_total"] += 1
                    for slot in slots:
                        stat["ready_by_slot"][slot] += 1
                else:
                    stat["draft_total"] += 1
                    for slot in slots:
                        stat["draft_by_slot"][slot] += 1

    return {
        "chapter_id": chapter.id,
        "chapter_title": chapter.title,
        "category": category,
        "difficulty": difficulty,
        "total_ready": total_ready,
        "total_draft": total_draft,
        "untagged_ready": untagged_ready,
        "untagged_draft": untagged_draft,
        "excluded_conflict_count": excluded_conflict_count,
        "ready_by_slot": ready_by_slot,
        "draft_by_slot": draft_by_slot,
        "untagged_ready_by_slot": untagged_ready_by_slot,
        "untagged_draft_by_slot": untagged_draft_by_slot,
        "points": [point_stats[pt.id] for pt in points],
        "seconds_by_slot": SLOT_SECONDS,
        "existing_activities": _load_existing_activities(db, user, instance_id, chapter_id),
    }


def _preview_fixed(
    db: Session,
    user: User,
    instance_id: int,
    activity_owner_id: int,
    body: ActivityAssemblyPreviewRequest,
) -> dict[str, Any]:
    if not body.knowledge_point_ids and not body.include_untagged:
        raise HTTPException(422, "请至少选择一个知识点，或勾选包含未关联知识点的题目")

    selected_points = _validate_chapter_points(db, user, instance_id, body.chapter_id, body.knowledge_point_ids)
    selected_kp_ids = [pt.id for pt in selected_points]
    selected_kp_set = set(selected_kp_ids)

    allowed_slots = set(CATEGORY_SLOTS[body.category])
    for slot_key in body.quotas:
        if slot_key not in allowed_slots:
            raise HTTPException(422, f"当前活动类别不支持题型配额：{slot_key}")

    if body.quotas.get("python", 0) > 0 and any(body.quotas.get(sub, 0) > 0 for sub in CODING_SUBTYPE_SLOTS):
        raise HTTPException(422, "请勿同时设置通用编程题数量与细分编程形式数量")

    requested_slots = [(slot, int(body.quotas.get(slot, 0))) for slot in SLOT_ORDER if int(body.quotas.get(slot, 0)) > 0]
    total_requested = sum(cnt for _, cnt in requested_slots)
    if total_requested <= 0:
        raise HTTPException(422, "请至少设置一种题型的抽题数量")
    if body.category == "assessment" and total_requested > MAX_ASSESSMENT_QUESTIONS:
        raise HTTPException(422, "章节测验最多选择 100 道题")

    _, all_records, assessment_occupied, practice_occupied, inserted_page_occupied = _load_chapter_records(
        db,
        user,
        instance_id,
        body.chapter_id,
        activity_owner_id=activity_owner_id,
    )
    scoped_ready: list[_QuestionRecord] = []
    scoped_draft: list[_QuestionRecord] = []
    for rec in all_records:
        if not _is_eligible_for_category(
            rec,
            body.category,
            assessment_only=body.assessment_only,
            assessment_occupied=assessment_occupied,
            practice_occupied=practice_occupied,
            inserted_page_occupied=inserted_page_occupied,
        ):
            continue
        if not _matches_difficulty(rec, body.difficulty):
            continue
        if not _in_kp_scope(rec, selected_kp_set, body.include_untagged):
            continue
        if rec.status == "ready":
            scoped_ready.append(rec)
        else:
            scoped_draft.append(rec)

    rng = random.Random(body.seed) if body.seed is not None else random.Random()
    exclude_set = set(body.exclude_question_ids)
    picked_ids: set[str] = set()
    used_fps: list[exercises_engine.QuestionFingerprint] = []
    kp_usage_counts: dict[int, int] = dict.fromkeys(selected_kp_ids, 0)

    slot_rows: list[dict[str, Any]] = []
    picked_questions: list[dict[str, Any]] = []
    covered_kps: set[int] = set()

    for slot, requested in requested_slots:
        slot_ready = [rec for rec in scoped_ready if _matches_slot(rec, slot) and rec.id not in picked_ids]
        slot_draft = [rec for rec in scoped_draft if _matches_slot(rec, slot)]

        fresh = [rec for rec in slot_ready if rec.id not in exclude_set]
        excluded = [rec for rec in slot_ready if rec.id in exclude_set]

        chosen: list[_QuestionRecord] = []
        chosen_ids: set[str] = set()

        def _take(
            pool_slice: list[_QuestionRecord],
            *,
            avoid_dups: bool,
            _requested: int = requested,
            _chosen: list[_QuestionRecord] = chosen,
            _chosen_ids: set[str] = chosen_ids,
        ) -> None:
            remaining_need = _requested - len(_chosen)
            if remaining_need <= 0 or not pool_slice:
                return
            remaining_pool = [rec for rec in pool_slice if rec.id not in _chosen_ids]
            batch = _pick_balanced_for_slot(
                remaining_pool,
                remaining_need,
                selected_kp_set=selected_kp_set,
                kp_usage_counts=kp_usage_counts,
                used_fps=used_fps,
                avoid_dup_stems=avoid_dups,
                rng=rng,
            )
            for item in batch:
                _chosen.append(item)
                _chosen_ids.add(item.id)

        # Tier 1: fresh & unique stem -> Tier 2: excluded & unique stem -> Tier 3/4: allow duplicate stems.
        _take(fresh, avoid_dups=True)
        _take(excluded, avoid_dups=True)
        _take(fresh, avoid_dups=False)
        _take(excluded, avoid_dups=False)

        for item in chosen:
            picked_ids.add(item.id)
            covered_kps.update(kid for kid in item.kp_ids if kid in selected_kp_set)
            picked_questions.append(_serialize_question(item, slot=slot))

        shortage = max(0, requested - len(chosen))
        slot_rows.append(
            {
                "slot": slot,
                "label": SLOT_LABELS[slot],
                "requested": requested,
                "available_ready": len(slot_ready),
                "available_draft": len(slot_draft),
                "picked": len(chosen),
                "shortage": shortage,
                "ai_supported": slot in AI_SUPPORTED_SLOTS,
            }
        )

    total_picked = len(picked_questions)
    total_shortage = sum(int(row["shortage"]) for row in slot_rows)

    ai_objective_counts: dict[str, int] = {}
    raw_coding_shortages: dict[str, int] = {}
    generic_python_shortage = 0
    for row in slot_rows:
        short = int(row["shortage"])
        if short <= 0:
            continue
        slot = str(row["slot"])
        if slot in exercise_store.REBORN_TO_STUDIO:
            studio_key = exercise_store.REBORN_TO_STUDIO[slot]
            ai_objective_counts[studio_key] = min(exercises_engine.MAX_PER_TYPE, short)
        elif slot == "python":
            generic_python_shortage = short
        elif slot in CODING_TYPES:
            raw_coding_shortages[slot] = short

    if generic_python_shortage > 0:
        ai_coding_counts = _distribute_count(
            generic_python_shortage,
            CODING_TYPES,
            cap_total=coding_exercises_engine.MAX_TOTAL_CODING_PER_JOB,
            cap_each=coding_exercises_engine.MAX_PER_CODING_TYPE,
        )
    else:
        ai_coding_counts = _scale_coding_counts(raw_coding_shortages)

    ai_knowledge_point_ids = selected_kp_ids[:MAX_AI_CODING_KPS] if (ai_objective_counts or ai_coding_counts) else []
    valid_ready_ids = {rec.id for rec in scoped_ready}
    invalid_keep_question_ids = [qid for qid in body.keep_question_ids if qid not in valid_ready_ids]

    return {
        "ok": total_shortage == 0,
        "mode": "fixed",
        "category": body.category,
        "chapter_id": body.chapter_id,
        "total_requested": total_requested,
        "total_picked": total_picked,
        "total_shortage": total_shortage,
        "total_draft_available": len(scoped_draft),
        "global_error": "",
        "knowledge_coverage": {"covered": len(covered_kps), "total": len(selected_kp_ids)},
        "slot_rows": slot_rows,
        "goal_rows": [],
        "feasible_goals": [],
        "questions": picked_questions,
        "invalid_keep_question_ids": invalid_keep_question_ids,
        "ai_objective_counts": ai_objective_counts,
        "ai_point_quotas": [],
        "ai_coding_counts": ai_coding_counts,
        "ai_knowledge_point_ids": ai_knowledge_point_ids,
    }


def _preview_goals(
    db: Session,
    user: User,
    instance_id: int,
    activity_owner_id: int,
    body: ActivityAssemblyPreviewRequest,
) -> dict[str, Any]:
    if body.category != "objective_practice":
        raise HTTPException(422, "仅客观题练习支持知识点目标")
    if not body.goals:
        raise HTTPException(422, "请至少配置一个知识点练习目标")

    goal_kp_ids = [goal.knowledge_point_id for goal in body.goals]
    if len(set(goal_kp_ids)) != len(goal_kp_ids):
        raise HTTPException(422, "练习知识点不能重复")

    allowed_kinds = set(OBJECTIVE_SLOTS)
    for goal in body.goals:
        for kind_key in goal.by_kind:
            if kind_key not in allowed_kinds:
                raise HTTPException(422, "客观题练习目标不能包含编程题")

    resolved_points = _validate_chapter_points(db, user, instance_id, body.chapter_id, goal_kp_ids)
    point_titles: dict[int, str] = {pt.id: pt.title for pt in resolved_points}
    goal_kp_set = set(goal_kp_ids)

    # Evaluate against the full runtime pool (without difficulty filter) for 100% parity with configure_practice.
    _, all_records, assessment_occupied, practice_occupied, inserted_page_occupied = _load_chapter_records(
        db,
        user,
        instance_id,
        body.chapter_id,
        activity_owner_id=activity_owner_id,
    )
    record_by_id: dict[str, _QuestionRecord] = {}
    runtime_pool: dict[int, dict[str, str]] = {pid: {} for pid in goal_kp_ids}
    ready_by_kp: dict[int, list[_QuestionRecord]] = {pid: [] for pid in goal_kp_ids}
    draft_by_kp: dict[int, list[_QuestionRecord]] = {pid: [] for pid in goal_kp_ids}
    distinct_draft_ids: set[str] = set()

    for rec in all_records:
        if not _is_eligible_for_category(
            rec,
            body.category,
            assessment_only=body.assessment_only,
            assessment_occupied=assessment_occupied,
            practice_occupied=practice_occupied,
            inserted_page_occupied=inserted_page_occupied,
        ):
            continue
        matched_kps = [kid for kid in rec.kp_ids if kid in goal_kp_set]
        if not matched_kps:
            continue
        record_by_id[rec.id] = rec
        if rec.status == "ready":
            for kid in matched_kps:
                runtime_pool[kid][rec.id] = rec.kind
                ready_by_kp[kid].append(rec)
        else:
            distinct_draft_ids.add(rec.id)
            for kid in matched_kps:
                draft_by_kp[kid].append(rec)

    kind_keys = OBJECTIVE_SLOTS
    goal_rows: list[dict[str, Any]] = []
    base_rules_goals: list[dict[str, Any]] = []
    rules_goals: list[dict[str, Any]] = []

    for goal in body.goals:
        pid = goal.knowledge_point_id
        clean_by_kind = {k: int(v) for k, v in goal.by_kind.items() if int(v) > 0}
        required_total = max(int(goal.total), sum(clean_by_kind.values()))
        target_kinds = {k: n for k, n in goal.pool_by_kind.items() if n} or clean_by_kind
        target_pool_total = sum(target_kinds.values()) if goal.pool_by_kind else required_total + int(goal.reserve)
        reserve = target_pool_total - required_total
        ready_counts: dict[str, int] = dict.fromkeys(kind_keys, 0)
        draft_counts: dict[str, int] = dict.fromkeys(kind_keys, 0)
        for rec in ready_by_kp[pid]:
            if rec.kind in ready_counts:
                ready_counts[rec.kind] += 1
        for rec in draft_by_kp[pid]:
            if rec.kind in draft_counts:
                draft_counts[rec.kind] += 1

        by_kind_shortages: dict[str, int] = {}
        for kind_key, need_cnt in clean_by_kind.items():
            have_cnt = ready_counts.get(kind_key, 0)
            if need_cnt > have_cnt:
                by_kind_shortages[kind_key] = need_cnt - have_cnt

        available_ready = len(ready_by_kp[pid])
        available_draft = len(draft_by_kp[pid])
        typed_gap = sum(max(0, n - ready_counts.get(k, 0)) for k, n in target_kinds.items())
        shortage = max(0, target_pool_total - available_ready, typed_gap)

        goal_rows.append(
            {
                "knowledge_point_id": pid,
                "title": point_titles[pid],
                "required_total": required_total,
                "reserve": reserve,
                "target_pool_total": target_pool_total,
                "by_kind": clean_by_kind,
                "available_ready": available_ready,
                "available_draft": available_draft,
                "shortage": shortage,
                "by_kind_shortages": by_kind_shortages,
                "ready_by_kind": ready_counts,
                "draft_by_kind": draft_counts,
            }
        )
        base_rules_goals.append(
            {
                "knowledge_point_id": pid,
                "total": int(goal.total),
                "by_kind": clean_by_kind,
            }
        )
        rules_goals.append(
            {
                "knowledge_point_id": pid,
                "total": target_pool_total,
                "by_kind": target_kinds,
            }
        )

    rules_dict: dict[str, Any] = {"goals": rules_goals}
    base_rules_dict: dict[str, Any] = {"goals": base_rules_goals}
    ok = True
    global_error = ""
    sample_questions: list[dict[str, Any]] = []
    unmatched_groups: list[tuple[int, str | None, int]] = []

    def _is_similar_record(qid_a: str, qid_b: str) -> bool:
        rec_a, rec_b = record_by_id.get(qid_a), record_by_id.get(qid_b)
        return bool(
            rec_a is not None
            and rec_b is not None
            and exercises_engine.is_near_duplicate_question(rec_a.fingerprint, rec_b.fingerprint)
        )

    try:
        allocated = allocate_initial(
            rules_dict,
            runtime_pool,
            shuffle=False,
            point_titles=point_titles,
            is_similar=_is_similar_record,
        )
    except ValueError as exc:
        ok = False
        global_error = str(exc)
        unmatched_groups = _find_unmatched_goal_groups(rules_dict, runtime_pool)
        feasible_goals = _compute_feasible_goals(base_rules_dict, runtime_pool)
    else:
        feasible_goals = base_rules_goals
        for pid in goal_kp_ids:
            for qid in allocated.get(pid, []):
                found_rec = record_by_id.get(qid)
                if found_rec is not None:
                    slot = found_rec.kind
                    sample_questions.append(_serialize_question(found_rec, slot=slot))

    total_requested = sum(int(row["target_pool_total"]) for row in goal_rows)
    individual_shortage = sum(int(row["shortage"]) for row in goal_rows)
    global_unmatched_total = sum(cnt for _, _, cnt in unmatched_groups)
    total_shortage = 0 if ok else max(individual_shortage, global_unmatched_total, 1)

    ai_point_quotas: list[dict[str, int]] = []
    ai_coding_counts: dict[str, int] = {}
    ai_knowledge_point_ids: list[int] = []

    if not ok:
        unmatched_by_kp: dict[int, dict[str | None, int]] = defaultdict(lambda: defaultdict(int))
        for pid, kind_opt, cnt in unmatched_groups:
            unmatched_by_kp[pid][kind_opt] += cnt

        for row in goal_rows:
            pid = int(row["knowledge_point_id"])
            local_short = int(row["shortage"])
            typed_short: dict[str, int] = dict(row["by_kind_shortages"])
            if any(goal.knowledge_point_id == pid and goal.pool_by_kind for goal in body.goals):
                # The global match accounts for multi-tagged questions exactly once.
                typed_short = {k: n for k, n in unmatched_by_kp[pid].items() if k is not None}
                local_short = sum(typed_short.values())
            unmatched_for_kp = unmatched_by_kp.get(pid, {})
            quota_counts: dict[str, int] = dict.fromkeys(exercises_engine.OBJECTIVE_TYPES, 0)

            typed_need_by_studio: dict[str, int] = {}
            for short_kind, need_cnt in typed_short.items():
                studio_key = exercise_store.REBORN_TO_STUDIO.get(short_kind)
                if studio_key is not None:
                    typed_need_by_studio[studio_key] = max(typed_need_by_studio.get(studio_key, 0), need_cnt)
            for kind_opt, cnt in unmatched_for_kp.items():
                if kind_opt is not None:
                    studio_key = exercise_store.REBORN_TO_STUDIO.get(kind_opt)
                    if studio_key is not None:
                        typed_need_by_studio[studio_key] = max(typed_need_by_studio.get(studio_key, 0), cnt)

            for studio_key, cnt in typed_need_by_studio.items():
                quota_counts[studio_key] += cnt

            local_untyped = max(0, local_short - sum(typed_short.values()))
            unmatched_untyped = unmatched_for_kp.get(None, 0)
            total_kp_demand = max(local_short, sum(unmatched_for_kp.values()))
            untyped_short = max(
                local_untyped,
                unmatched_untyped,
                max(0, total_kp_demand - sum(typed_need_by_studio.values())),
            )
            if untyped_short > 0:
                dist = _distribute_count(
                    untyped_short,
                    _UNTYPED_OBJECTIVE_AI_ORDER,
                    cap_total=exercises_engine.MAX_PER_POINT_TYPE * len(_UNTYPED_OBJECTIVE_AI_ORDER),
                    cap_each=exercises_engine.MAX_PER_POINT_TYPE,
                )
                for key, val in dist.items():
                    quota_counts[key] += val

            clamped = {
                key: min(exercises_engine.MAX_PER_POINT_TYPE, val)
                for key, val in quota_counts.items()
            }
            if sum(clamped.values()) > 0:
                ai_point_quotas.append({"knowledge_point_id": pid, **clamped})
                if len(ai_point_quotas) >= MAX_AI_POINT_QUOTAS:
                    break
        ai_knowledge_point_ids = [item["knowledge_point_id"] for item in ai_point_quotas][:MAX_AI_CODING_KPS]

    covered_goals = len(goal_rows) if ok else sum(1 for row in goal_rows if int(row["shortage"]) == 0)
    return {
        "ok": ok,
        "mode": "goals",
        "category": body.category,
        "chapter_id": body.chapter_id,
        "total_requested": total_requested,
        "total_picked": len(sample_questions),
        "total_shortage": total_shortage,
        "total_draft_available": len(distinct_draft_ids),
        "global_error": global_error,
        "knowledge_coverage": {"covered": covered_goals, "total": len(goal_rows)},
        "slot_rows": [],
        "goal_rows": goal_rows,
        "feasible_goals": feasible_goals,
        "questions": sample_questions,
        "invalid_keep_question_ids": [],
        "ai_objective_counts": {},
        "ai_point_quotas": ai_point_quotas,
        "ai_coding_counts": ai_coding_counts,
        "ai_knowledge_point_ids": ai_knowledge_point_ids,
    }


def preview_assembly(
    db: Session,
    user: User,
    course_id: int,
    body: ActivityAssemblyPreviewRequest,
) -> dict[str, Any]:
    """Preview fixed-set balanced sampling or goal-driven practice feasibility for one chapter."""
    course = own_course(db, user, course_id)
    instance_id = course.id
    adapter.authoring_chapter(db, user, body.chapter_id, instance_id)
    if body.mode == "goals":
        return _preview_goals(db, user, instance_id, course.teacher_id, body)
    return _preview_fixed(db, user, instance_id, course.teacher_id, body)


def list_replacement_candidates(
    db: Session,
    user: User,
    course_id: int,
    body: ActivityReplacementCandidatesRequest,
) -> dict[str, Any]:
    """List eligible ready replacement candidates for one slot in the chapter."""
    course = own_course(db, user, course_id)
    instance_id = course.id
    adapter.authoring_chapter(db, user, body.chapter_id, instance_id)

    if body.slot not in CATEGORY_SLOTS[body.category]:
        raise HTTPException(422, f"当前活动类别不支持题型槽位：{body.slot}")

    selected_points = _validate_chapter_points(db, user, instance_id, body.chapter_id, body.knowledge_point_ids)
    selected_kp_set = {pt.id for pt in selected_points}
    filter_by_scope = bool(selected_kp_set) or body.include_untagged
    exclude_set = set(body.exclude_question_ids)

    chapter_points, all_records, assessment_occupied, practice_occupied, inserted_page_occupied = _load_chapter_records(
        db,
        user,
        instance_id,
        body.chapter_id,
        activity_owner_id=course.teacher_id,
    )
    valid_kp_ids = {pt.id for pt in chapter_points}
    prefer_kp_set = {pid for pid in body.prefer_knowledge_point_ids if pid in valid_kp_ids}
    matched: list[_QuestionRecord] = []
    for rec in all_records:
        if rec.status != "ready":
            continue
        if rec.id in exclude_set:
            continue
        if not _is_eligible_for_category(
            rec,
            body.category,
            assessment_only=body.assessment_only,
            assessment_occupied=assessment_occupied,
            practice_occupied=practice_occupied,
            inserted_page_occupied=inserted_page_occupied,
        ):
            continue
        if not _matches_slot(rec, body.slot):
            continue
        if not _matches_difficulty(rec, body.difficulty):
            continue
        if filter_by_scope and not _in_kp_scope(rec, selected_kp_set, body.include_untagged):
            continue
        matched.append(rec)

    exclude_fps = [rec.fingerprint for rec in all_records if rec.id in exclude_set]
    matched.sort(
        key=lambda rec: (
            1
            if exclude_fps
            and any(exercises_engine.is_near_duplicate_question(rec.fingerprint, ex_fp) for ex_fp in exclude_fps)
            else 0,
            0 if (prefer_kp_set and any(kid in prefer_kp_set for kid in rec.kp_ids)) else 1,
            rec.title,
            rec.id,
        )
    )
    return {
        "candidates": [_serialize_question(rec, slot=body.slot) for rec in matched[:MAX_REPLACEMENT_CANDIDATES]],
    }


def list_scoped_drafts(
    db: Session,
    user: User,
    course_id: int,
    body: ActivityAssemblyDraftsRequest,
) -> dict[str, Any]:
    """List chapter-scoped draft questions eligible for the selected category and scope."""
    course = own_course(db, user, course_id)
    instance_id = course.id
    adapter.authoring_chapter(db, user, body.chapter_id, instance_id)

    selected_points = _validate_chapter_points(db, user, instance_id, body.chapter_id, body.knowledge_point_ids)
    selected_kp_set = {pt.id for pt in selected_points}
    if not selected_kp_set and not body.include_untagged:
        return {
            "chapter_id": body.chapter_id,
            "category": body.category,
            "total": 0,
            "items": [],
        }

    _, all_records, assessment_occupied, practice_occupied, inserted_page_occupied = _load_chapter_records(
        db,
        user,
        instance_id,
        body.chapter_id,
        activity_owner_id=course.teacher_id,
    )
    matched: list[_QuestionRecord] = []
    for rec in all_records:
        if rec.status != "draft":
            continue
        if not _is_eligible_for_category(
            rec,
            body.category,
            assessment_only=body.assessment_only,
            assessment_occupied=assessment_occupied,
            practice_occupied=practice_occupied,
            inserted_page_occupied=inserted_page_occupied,
        ):
            continue
        if not _matches_difficulty(rec, body.difficulty):
            continue
        if not _in_kp_scope(rec, selected_kp_set, body.include_untagged):
            continue
        matched.append(rec)

    matched.sort(key=lambda rec: rec.id)
    matched.sort(key=lambda rec: rec.created_at, reverse=True)
    return {
        "chapter_id": body.chapter_id,
        "category": body.category,
        "total": len(matched),
        "items": [
            dict(_serialize_question(
                rec,
                slot=rec.coding_type if rec.kind == "python" else rec.kind,
                can_approve=(user.role == "admin") or (rec.owner_id == user.id),
            ), needs_example_run=rec.needs_example_run)
            for rec in matched[:100]
        ],
    }
