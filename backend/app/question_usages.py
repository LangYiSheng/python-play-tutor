"""Current, teacher-visible question placements across one course."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from itertools import batched
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.material_blocks.models import MaterialInsertedPage
from app.models import (
    Activity,
    ActivityQuestion,
    Chapter,
    Material,
    MaterialChapter,
    Question,
    QuestionChapter,
    QuestionKnowledgePoint,
    User,
)
from app.question_types import OBJECTIVE_PRACTICE_KINDS


class QuestionUsage(BaseModel):
    kind: Literal["assessment", "practice", "dynamic_practice", "inserted_page"]
    id: str
    title: str
    chapter_id: int | None
    material_id: int | None
    after_page_no: int | None


class QuestionUsageFields(BaseModel):
    usages: list[QuestionUsage]
    used_in_assessment: bool
    used_in_practice: bool
    used_in_dynamic_practice: bool = False
    dynamic_practice_count: int = 0
    used_in_inserted_page: bool


@dataclass(frozen=True)
class _DynamicPracticeSpec:
    activity_id: str
    title: str
    chapter_id: int
    owner_id: int | None
    kp_allowed_kinds: dict[int, frozenset[str]]


def _goal_allowed_kinds(goal: dict[str, Any]) -> frozenset[str]:
    raw_minima = goal.get("by_kind")
    minima = raw_minima if isinstance(raw_minima, dict) else {}
    positive_kinds: set[str] = set()
    minima_sum = 0
    for kind, count in minima.items():
        if kind in OBJECTIVE_PRACTICE_KINDS and type(count) is int and count > 0:
            positive_kinds.add(kind)
            minima_sum += count
    raw_total = goal.get("total", 0)
    total = raw_total if type(raw_total) is int and raw_total > 0 else 0
    if total > minima_sum:
        return OBJECTIVE_PRACTICE_KINDS
    return frozenset(positive_kinds)


def _parse_dynamic_practice_spec(
    aid: str, title: str, cid: int, owner_id: int | None, content: Any
) -> _DynamicPracticeSpec | None:
    if not isinstance(content, dict) or content.get("practice_kind", "objective") == "programming":
        return None
    rules = content.get("practice_rules")
    if not isinstance(rules, dict):
        return None
    goals = rules.get("goals")
    if not isinstance(goals, list) or not goals:
        return None
    kp_allowed_kinds: dict[int, frozenset[str]] = {}
    for goal in goals:
        if not isinstance(goal, dict):
            continue
        kp_id = goal.get("knowledge_point_id")
        if type(kp_id) is not int or kp_id <= 0:
            continue
        allowed = _goal_allowed_kinds(goal)
        if allowed:
            kp_allowed_kinds[kp_id] = kp_allowed_kinds.get(kp_id, frozenset()) | allowed
    if not kp_allowed_kinds:
        return None
    return _DynamicPracticeSpec(
        activity_id=aid,
        title=title,
        chapter_id=cid,
        owner_id=owner_id,
        kp_allowed_kinds=kp_allowed_kinds,
    )


def _visible_dynamic_practice_specs(db: Session, course_id: int, user: User) -> list[_DynamicPracticeSpec]:
    """Return live goal-driven objective practices (published or draft) visible to the teacher."""
    stmt = (
        select(Activity.id, Activity.title, Activity.chapter_id, Activity.owner_id, Activity.content)
        .join(Chapter, Chapter.id == Activity.chapter_id)
        .where(
            Activity.course_instance_id == course_id,
            Activity.deleted_at.is_(None),
            Activity.kind == "practice",
            Chapter.course_instance_id == course_id,
            Chapter.deleted_at.is_(None),
        )
        .order_by(Activity.title, Activity.id)
    )
    if user.role != "admin":
        stmt = stmt.where(
            Activity.owner_id.is_(None) | (Activity.owner_id == user.id),
            Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id),
        )

    specs: list[_DynamicPracticeSpec] = []
    for aid, title, cid, owner_id, content in db.execute(stmt):
        spec = _parse_dynamic_practice_spec(aid, title, cid, owner_id, content)
        if spec is not None:
            specs.append(spec)
    return specs


def _dynamic_practice_matches(
    db: Session,
    course_id: int,
    specs: list[_DynamicPracticeSpec],
    *,
    question_ids: list[str] | None = None,
    inline_excluded: set[str] | None = None,
) -> dict[str, list[_DynamicPracticeSpec]]:
    """Map each eligible question ID to the dynamic practice pools covering it."""
    if not specs:
        return {}
    excluded_inline = inserted_page_question_ids(db, course_id) if inline_excluded is None else inline_excluded
    specs_by_ch_kp: dict[tuple[int, int], list[_DynamicPracticeSpec]] = defaultdict(list)
    target_chapter_ids: set[int] = set()
    target_kp_ids: set[int] = set()
    for spec in specs:
        target_chapter_ids.add(spec.chapter_id)
        for kp_id in spec.kp_allowed_kinds:
            target_kp_ids.add(kp_id)
            specs_by_ch_kp[(spec.chapter_id, kp_id)].append(spec)

    assessment_bound = (
        select(ActivityQuestion.question_id)
        .join(Activity, Activity.id == ActivityQuestion.activity_id)
        .where(
            Activity.course_instance_id == course_id,
            Activity.kind == "assessment",
            Activity.deleted_at.is_(None),
        )
    )
    usage_col = Question.source["usage"].as_string()
    base_stmt = (
        select(
            Question.id,
            Question.kind,
            Question.owner_id,
            QuestionChapter.chapter_id,
            QuestionKnowledgePoint.knowledge_point_id,
        )
        .join(QuestionChapter, QuestionChapter.question_id == Question.id)
        .join(QuestionKnowledgePoint, QuestionKnowledgePoint.question_id == Question.id)
        .where(
            Question.course_instance_id == course_id,
            Question.deleted_at.is_(None),
            Question.status == "ready",
            Question.kind.in_(tuple(OBJECTIVE_PRACTICE_KINDS)),
            usage_col.is_(None) | (usage_col != "assessment"),
            QuestionChapter.chapter_id.in_(target_chapter_ids),
            QuestionKnowledgePoint.knowledge_point_id.in_(target_kp_ids),
            Question.id.not_in(assessment_bound),
        )
    )

    matches: dict[str, list[_DynamicPracticeSpec]] = defaultdict(list)
    seen: set[tuple[str, str]] = set()
    chunks: Iterable[tuple[str, ...] | None] = batched(question_ids, 500) if question_ids is not None else (None,)
    for chunk in chunks:
        stmt = base_stmt if chunk is None else base_stmt.where(Question.id.in_(chunk))
        for qid, q_kind, q_owner_id, ch_id, kp_id in db.execute(stmt):
            if qid in excluded_inline:
                continue
            for spec in specs_by_ch_kp.get((ch_id, kp_id), ()):
                if q_owner_id is not None and q_owner_id != spec.owner_id:
                    continue
                if q_kind not in spec.kp_allowed_kinds[kp_id]:
                    continue
                key = (qid, spec.activity_id)
                if key not in seen:
                    seen.add(key)
                    matches[qid].append(spec)
    return matches


def dynamic_practice_question_ids(db: Session, course_id: int, user: User) -> set[str]:
    """Return IDs of ready questions currently covered by visible dynamic practice pools."""
    specs = _visible_dynamic_practice_specs(db, course_id, user)
    if not specs:
        return set()
    return set(_dynamic_practice_matches(db, course_id, specs))


def questions_used_by_practices(
    db: Session, course_id: int, activities: Iterable[Activity], question_ids: set[str], inline_ids: set[str],
) -> set[str]:
    """Protect other live draws, including drafts, without disclosing other owners' titles."""
    specs = []
    for activity in activities:
        if activity.course_instance_id != course_id or activity.kind != "practice" or activity.deleted_at is not None:
            continue
        spec = _parse_dynamic_practice_spec(
            activity.id, activity.title, activity.chapter_id, activity.owner_id, activity.content,
        )
        if spec is not None:
            specs.append(spec)
    return set(_dynamic_practice_matches(
        db, course_id, specs, question_ids=sorted(question_ids), inline_excluded=inline_ids,
    ))


def inserted_page_question_ids(db: Session, course_id: int) -> set[str]:
    """All question IDs bound to live exercise inserted pages across one course."""
    rows = db.scalars(
        select(MaterialInsertedPage.config)
        .join(Material, Material.id == MaterialInsertedPage.material_id)
        .where(
            MaterialInsertedPage.course_instance_id == course_id,
            MaterialInsertedPage.block_type == "exercise",
            Material.course_instance_id == course_id,
            Material.deleted_at.is_(None),
        )
    )
    bound: set[str] = set()
    for config in rows:
        if isinstance(config, dict):
            bound.update(qid for qid in (config.get("question_ids") or ()) if isinstance(qid, str))
    return bound


def chapter_question_bindings(db: Session, course_id: int, chapter_id: int) -> dict[str, set[str]]:
    """Check eligibility against all live bindings without exposing private locations."""
    chapter_qids = set(db.scalars(select(QuestionChapter.question_id).where(QuestionChapter.chapter_id == chapter_id)))
    occupied: dict[str, set[str]] = {"assessment": set(), "practice": set(), "inserted_page": set()}
    if not chapter_qids:
        return occupied
    rows = db.execute(
        select(ActivityQuestion.question_id, Activity.kind)
        .join(Activity, Activity.id == ActivityQuestion.activity_id)
        .where(Activity.course_instance_id == course_id, Activity.deleted_at.is_(None),
               Activity.kind.in_(("assessment", "practice")), ActivityQuestion.question_id.in_(
                   select(QuestionChapter.question_id).where(QuestionChapter.chapter_id == chapter_id)
               )).distinct()
    )
    for qid, kind in rows:
        occupied[kind].add(qid)
    occupied["inserted_page"] = inserted_page_question_ids(db, course_id) & chapter_qids
    return occupied


def empty_usage() -> dict[str, Any]:
    return {
        "usages": [],
        "used_in_assessment": False,
        "used_in_practice": False,
        "used_in_dynamic_practice": False,
        "dynamic_practice_count": 0,
        "used_in_inserted_page": False,
    }


def question_usages(
    db: Session, course_id: int, user: User, question_ids: Iterable[str], *, include_activities: bool = False
) -> dict[str, dict[str, Any]]:
    ids = list(dict.fromkeys(question_ids))
    result = {qid: empty_usage() for qid in ids}
    if not ids:
        return result
    if include_activities:
        for info in result.values():
            info["activities"] = []

    first_chunk = ids[:500]
    first_activities = (
        select(
            ActivityQuestion.question_id,
            Activity.id,
            Activity.title,
            Activity.kind,
            Activity.chapter_id,
            Activity.owner_id,
            Activity.content,
        )
        .select_from(Activity)
        .join(Chapter, Chapter.id == Activity.chapter_id)
        .outerjoin(
            ActivityQuestion,
            (ActivityQuestion.activity_id == Activity.id) & (ActivityQuestion.question_id.in_(first_chunk)),
        )
        .where(
            Activity.course_instance_id == course_id,
            Activity.deleted_at.is_(None),
            Chapter.course_instance_id == course_id,
            Chapter.deleted_at.is_(None),
            ActivityQuestion.question_id.is_not(None) | (Activity.kind == "practice"),
        )
        .order_by(Activity.title, Activity.id)
    )
    if not include_activities:
        first_activities = first_activities.where(Activity.kind.in_(("assessment", "practice")))

    chapter = (
        select(func.min(Chapter.id))
        .select_from(MaterialChapter)
        .join(Chapter, Chapter.id == MaterialChapter.chapter_id)
        .where(MaterialChapter.material_id == Material.id, Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
    )
    if user.role != "admin":
        first_activities = first_activities.where(
            Activity.owner_id.is_(None) | (Activity.owner_id == user.id),
            Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id),
        )
        chapter = chapter.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))

    dynamic_specs: list[_DynamicPracticeSpec] = []
    seen_practice_ids: set[str] = set()
    for qid, aid, title, kind, cid, owner_id, content in db.execute(first_activities):
        if kind == "practice" and aid not in seen_practice_ids:
            seen_practice_ids.add(aid)
            spec = _parse_dynamic_practice_spec(aid, title, cid, owner_id, content)
            if spec is not None:
                dynamic_specs.append(spec)
        if qid is None:
            continue
        activity = {"id": aid, "title": title, "kind": kind, "chapter_id": cid}
        if include_activities:
            result[qid]["activities"].append(activity)
        if kind in ("assessment", "practice"):
            result[qid]["usages"].append({**activity, "material_id": None, "after_page_no": None})
            result[qid][f"used_in_{kind}"] = True

    if len(ids) > 500:
        more_activities = (
            select(ActivityQuestion.question_id, Activity.id, Activity.title, Activity.kind, Activity.chapter_id)
            .join(Activity, Activity.id == ActivityQuestion.activity_id)
            .join(Chapter, Chapter.id == Activity.chapter_id)
            .where(
                Activity.course_instance_id == course_id,
                Activity.deleted_at.is_(None),
                Chapter.course_instance_id == course_id,
                Chapter.deleted_at.is_(None),
            )
        )
        if not include_activities:
            more_activities = more_activities.where(Activity.kind.in_(("assessment", "practice")))
        if user.role != "admin":
            more_activities = more_activities.where(
                Activity.owner_id.is_(None) | (Activity.owner_id == user.id),
                Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id),
            )
        for start in range(500, len(ids), 500):
            for qid, aid, title, kind, cid in db.execute(
                more_activities.where(ActivityQuestion.question_id.in_(ids[start : start + 500])).order_by(
                    Activity.title, Activity.id
                )
            ):
                activity = {"id": aid, "title": title, "kind": kind, "chapter_id": cid}
                if include_activities:
                    result[qid]["activities"].append(activity)
                if kind in ("assessment", "practice"):
                    result[qid]["usages"].append({**activity, "material_id": None, "after_page_no": None})
                    result[qid][f"used_in_{kind}"] = True

    page = MaterialInsertedPage
    pages = (
        select(page.id, page.material_id, page.after_page_no, page.config, Material.title, chapter.scalar_subquery())
        .join(Material, Material.id == page.material_id)
        .where(
            page.course_instance_id == course_id,
            Material.course_instance_id == course_id,
            Material.deleted_at.is_(None),
            page.block_type == "exercise",
        )
    )
    if user.role != "admin":
        pages = pages.where(Material.owner_id.is_(None) | (Material.owner_id == user.id))
    all_visible_inline_ids: set[str] = set()
    for pid, mid, after, config, title, cid in db.execute(pages):
        page_qids = {qid for qid in ((config or {}).get("question_ids") or ()) if isinstance(qid, str)}
        all_visible_inline_ids.update(page_qids)
        for qid in page_qids:
            if qid not in result:
                continue
            result[qid]["usages"].append(
                {
                    "kind": "inserted_page",
                    "id": str(pid),
                    "title": f"{title} · 第 {after} 页随堂练习",
                    "chapter_id": cid,
                    "material_id": mid,
                    "after_page_no": after,
                }
            )
            result[qid]["used_in_inserted_page"] = True

    if dynamic_specs:
        inline_excluded = all_visible_inline_ids if user.role == "admin" else inserted_page_question_ids(db, course_id)
        dynamic_matches = _dynamic_practice_matches(
            db,
            course_id,
            dynamic_specs,
            question_ids=ids,
            inline_excluded=inline_excluded,
        )
        for qid, matched_specs in dynamic_matches.items():
            for spec in matched_specs:
                result[qid]["usages"].append(
                    {
                        "kind": "dynamic_practice",
                        "id": spec.activity_id,
                        "title": spec.title,
                        "chapter_id": spec.chapter_id,
                        "material_id": None,
                        "after_page_no": None,
                    }
                )
            result[qid]["used_in_dynamic_practice"] = True
            result[qid]["dynamic_practice_count"] = len(matched_specs)

    order = {"assessment": 0, "practice": 1, "dynamic_practice": 2, "inserted_page": 3}
    for info in result.values():
        info["usages"].sort(key=lambda u: (order[u["kind"]], u["title"], u["id"]))
    return result
