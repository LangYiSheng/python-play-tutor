"""Current, teacher-visible question placements across one course."""

from collections.abc import Iterable
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.material_blocks.models import MaterialInsertedPage
from app.models import Activity, ActivityQuestion, Chapter, Material, MaterialChapter, QuestionChapter, User


class QuestionUsage(BaseModel):
    kind: Literal["assessment", "practice", "inserted_page"]
    id: str
    title: str
    chapter_id: int | None
    material_id: int | None
    after_page_no: int | None


class QuestionUsageFields(BaseModel):
    usages: list[QuestionUsage]
    used_in_assessment: bool
    used_in_practice: bool
    used_in_inserted_page: bool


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
    return {"usages": [], "used_in_assessment": False, "used_in_practice": False, "used_in_inserted_page": False}


def question_usages(
    db: Session, course_id: int, user: User, question_ids: Iterable[str], *, include_activities: bool = False
) -> dict[str, dict[str, Any]]:
    ids = list(dict.fromkeys(question_ids))
    result = {qid: empty_usage() for qid in ids}
    if not ids:
        return result
    activities = (
        select(ActivityQuestion.question_id, Activity.id, Activity.title, Activity.kind, Activity.chapter_id)
        .join(Activity, Activity.id == ActivityQuestion.activity_id)
        .join(Chapter, Chapter.id == Activity.chapter_id)
        .where(Activity.course_instance_id == course_id, Activity.deleted_at.is_(None),
               Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
    )
    if include_activities:
        for info in result.values():
            info["activities"] = []
    else:
        activities = activities.where(Activity.kind.in_(("assessment", "practice")))
    chapter = (
        select(func.min(Chapter.id))
        .select_from(MaterialChapter)
        .join(Chapter, Chapter.id == MaterialChapter.chapter_id)
        .where(MaterialChapter.material_id == Material.id, Chapter.course_instance_id == course_id, Chapter.deleted_at.is_(None))
    )
    if user.role != "admin":
        activities = activities.where(Activity.owner_id.is_(None) | (Activity.owner_id == user.id),
                                      Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))
        chapter = chapter.where(Chapter.owner_id.is_(None) | (Chapter.owner_id == user.id))
    for start in range(0, len(ids), 500):
        for qid, aid, title, kind, cid in db.execute(
            activities.where(ActivityQuestion.question_id.in_(ids[start : start + 500])).order_by(Activity.title, Activity.id)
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
    for pid, mid, after, config, title, cid in db.execute(pages):
        for qid in set((config or {}).get("question_ids", ())):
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
    order = {"assessment": 0, "practice": 1, "inserted_page": 2}
    for info in result.values():
        info["usages"].sort(key=lambda u: (order[u["kind"]], u["title"], u["id"]))
    return result
