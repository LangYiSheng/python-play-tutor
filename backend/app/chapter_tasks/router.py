"""Chapter catalogues, material authoring and foreground reading participation."""
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import current_user, require_teacher
from app.chapter_maps import geometry
from app.chapter_tasks.rules import validate_rule
from app.chapter_tasks.stars import reading_quiz_slots, refresh_reading, required_count, sync_chapter_progress_state
from app.chapter_tasks.service import chapter_materials, chapters_state_batch
from app.course_content.access import authorize_chapter, authorize_classroom
from app.course_scope import lock_course
from app.db import get_db
from app.market import service as market_service
from app.models import Chapter, Material, MaterialChapter, MaterialParticipation, PlayerPosition, User, now
from app.db_locks import lock_learner
from app.teacher_scope import commit_content, own_course, require_scope
from app.teaching.world.fixed import is_preview_student, resolve_chapter_world

router = APIRouter(tags=["chapter tasks"])
Db = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(current_user)]
Teacher = Annotated[User, Depends(require_teacher)]
AUTHOR_PATH = "/teacher/courses/{course_id}/chapters/{chapter_id}/material-tasks"


@router.get("/chapter-tasks")
def tasks(classroom_id: int, db: Db, user: Viewer):
    room = authorize_classroom(db, user, classroom_id)
    if user.role == "student":
        lock_learner(db, user.id)
    position = db.get(PlayerPosition, (user.id, room.id))
    state = resolve_chapter_world(db, user, room, position)
    chapters = state.chapters
    initial = state.chapter
    if position and position.chapter_id is not None and position.chapter_id != (initial.id if initial else None):
        position = None
    player = ({key: getattr(position, key) for key in ("map_key", "tile_x", "tile_y", "direction", "chapter_id", "map_revision")}
              if position else {"map_key": "town_hub", **geometry(initial)["spawn"], "chapter_id": None,
                                "map_revision": initial.map_revision if initial else 1})
    items = chapters_state_batch(db, user, room, chapters,
                                include_draft_activities=is_preview_student(db, user, room.id),
                                bypass_locks=state.demo_pass)
    pending = state.pending
    wallet = None
    if user.role == "student":
        if not state.demo_pass:
            for chapter in chapters:
                if chapter.id in state.unlocked:
                    sync_chapter_progress_state(db, user.id, room, chapter, authorized=True)
        wallet = market_service.wallet(db, user.id, room.id)
        db.commit()
    payload = {
        "demo_pass": state.demo_pass,
        "pending_amendment": pending,
        "chapters": items,
        "player_position": player,
    }
    if wallet is not None:
        payload["wallet"] = wallet
    return payload


def material_item(row, material):
    return {"material_id": material.id, "title": material.title, "kind": material.kind,
            "task_role": row.task_role, "rule": row.rule, "order_index": row.order_index}


@router.get(AUTHOR_PATH)
def material_tasks(course_id: int, chapter_id: int, db: Db, user: Teacher):
    course = own_course(db, user, course_id)
    chapter = require_scope(db.get(Chapter, chapter_id), course_id)
    if chapter.owner_id not in (None, course.teacher_id):
        raise HTTPException(403, "只能查看本课程教师的章节")
    rows = db.execute(chapter_materials(chapter, course.teacher_id)).all()
    slots = reading_quiz_slots(db, course.id, course.teacher_id, rows)
    return {"items": [{**material_item(link, material), "inline_question_count": len(slots.get(material.id, ()))}
                      for link, material in rows]}


class MaterialRequirement(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    task_role: Literal["required", "optional", "reference"]
    rule: dict = Field(default_factory=dict)
    order_index: int | None = Field(default=None, ge=0, le=100000)


class MaterialOrder(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    previous: list[int]
    ordered: list[int]


@router.put(AUTHOR_PATH + "/order")
def reorder_materials(course_id: int, chapter_id: int, body: MaterialOrder, db: Db, user: Teacher):
    course = own_course(db, user, course_id, exclusive=True)
    chapter = require_scope(db.get(Chapter, chapter_id), course.id)
    if chapter.owner_id not in (None, course.teacher_id):
        raise HTTPException(403, "只能设置本课程教师的章节")
    links = {link.material_id: link for link, _ in db.execute(chapter_materials(chapter, course.teacher_id))}
    current = list(links)
    if len(body.ordered) != len(current) or set(body.ordered) != set(current):
        raise HTTPException(409, "章节资料已变更，请按最新列表重新排序")
    if current == body.ordered:
        return {"ok": True}
    if current != body.previous:
        raise HTTPException(409, "资料顺序已变更，请按最新列表重新排序")
    for position, material_id in enumerate(body.ordered):
        links[material_id].order_index = position
    commit_content(db, course.id)
    return {"ok": True}


@router.put("/teacher/chapters/{chapter_id}/material-tasks/{material_id}")
def save_material_task(chapter_id: int, material_id: int, body: MaterialRequirement, db: Db, user: Teacher):
    target = db.get(Chapter, chapter_id)
    if not target or target.course_instance_id is None:
        raise HTTPException(404, "章节不存在")
    course_id = target.course_instance_id
    course = own_course(db, user, course_id, exclusive=True)
    chapter = require_scope(db.get(Chapter, chapter_id), course_id)
    material = require_scope(db.get(Material, material_id), course_id)
    if any(item.owner_id not in (None, course.teacher_id) for item in (chapter, material)):
        raise HTTPException(403, "只能设置本课程教师的章节和资料")
    try:
        validate_rule(body.rule, material, body.task_role)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    row = db.get(MaterialChapter, (material_id, chapter_id))
    if row is None:
        row = MaterialChapter(material_id=material_id, chapter_id=chapter_id)
        db.add(row)
    row.task_role, row.rule = body.task_role, body.rule
    if body.order_index is not None:
        row.order_index = body.order_index
    commit_content(db, course_id)
    return material_item(row, material)


class Heartbeat(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)
    session_id: str = Field(min_length=1, max_length=100)
    sequence: int = Field(ge=1)
    visible: bool
    discard_previous: bool = False
    page_id: int | None = None


def update_evidence(state: dict[str, Any], body: Heartbeat, material: Material) -> dict[str, Any]:
    timestamp = now()
    signature = body.model_dump(exclude={"sequence", "session_id"})
    same = state.get("session_id") == body.session_id
    elapsed = (timestamp - datetime.fromisoformat(state["received_at"])).total_seconds() if state.get("received_at") else 0
    if same and body.sequence == state["sequence"]:
        # Stored signatures from older clients predate the optional discard flag.
        previous_signature = {"discard_previous": False, **state.get("signature", {})}
        if previous_signature == signature:
            return state
    if body.sequence != (state["sequence"] + 1 if same else 1):
        raise ValueError("参与记录序号不连续")
    if not same and state.get("visible") and elapsed < 15:
        raise ValueError("此资料已有阅读窗口，请稍后继续")
    result = dict(state)
    if material.kind not in {"pdf", "presentation"}:
        raise ValueError("仅课件支持阅读心跳")
    valid = {p["id"] for p in material.content.get("pages", [])}
    if body.page_id not in valid:
        raise ValueError("此页不属于当前资料")
    page_since = timestamp.isoformat() if body.visible else None
    if same and state.get("visible") and 0 < elapsed <= 20:
        result["seconds"] = round(state.get("seconds", 0) + elapsed, 3)
        if not body.discard_previous:
            prev_since = state.get("page_since") or state["received_at"]
            page_dwell = (timestamp - datetime.fromisoformat(prev_since)).total_seconds()
            if page_dwell >= 1 and state.get("page_id") in valid:
                result["pages"] = sorted(set(state.get("pages", [])) | {state["page_id"]})
            if body.visible and state.get("page_id") == body.page_id:
                page_since = prev_since
    result["page_since"] = page_since
    result.update(session_id=body.session_id, sequence=body.sequence, signature=signature, visible=body.visible,
                  page_id=body.page_id, received_at=timestamp.isoformat())
    return result


class ReadingHeartbeat(Heartbeat):
    classroom_id: int
    chapter_id: int
    material_id: int


@router.post("/chapter-tasks/reading/heartbeat")
def reading_heartbeat(body: ReadingHeartbeat, db: Db, user: Viewer):
    heartbeat = Heartbeat.model_validate(body.model_dump(include=set(Heartbeat.model_fields)))
    return participate(body.chapter_id, body.material_id, body.classroom_id, heartbeat, db, user)


@router.post("/chapters/{chapter_id}/materials/{material_id}/progress")
def participate(chapter_id: int, material_id: int, classroom_id: int, body: Heartbeat, db: Db, user: Viewer):
    if user.role != "student":
        raise HTTPException(403, "教师预览不可写入阅读进度")
    if db.get_bind().dialect.name == "postgresql":
        lock_course(db, classroom_id)
    lock_learner(db, user.id)
    try:
        room = authorize_chapter(db, user, classroom_id, chapter_id)
        pair = db.execute(
            select(MaterialChapter, Material)
            .join(Material, Material.id == MaterialChapter.material_id)
            .where(
                MaterialChapter.chapter_id == chapter_id,
                Material.id == material_id,
                Material.course_instance_id == room.course_id,
                Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id),
                Material.deleted_at.is_(None),
            )
            .execution_options(populate_existing=True)
        ).first()
        if not pair:
            raise HTTPException(404, "资料不属于此章")
        link, material = pair
        if material.status != "ready":
            raise HTTPException(409, "资料尚不可读")
        all_rows = list(
            db.scalars(
                select(MaterialParticipation)
                .where(
                    MaterialParticipation.user_id == user.id,
                    MaterialParticipation.classroom_id == classroom_id,
                )
                .execution_options(populate_existing=True)
            )
        )
        row = next(
            (item for item in all_rows if item.chapter_id == chapter_id and item.material_id == material_id),
            None,
        )
        current_evidence = row.evidence if row is not None else {}
        try:
            updated = update_evidence(current_evidence, body, material)
            if row is not None and updated is row.evidence:
                result = refresh_reading(db, user, room, link, material, updated)
                db.commit()
                return result
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
    except HTTPException:
        db.rollback()
        raise
    if row is None:
        row = MaterialParticipation(
            user_id=user.id,
            classroom_id=classroom_id,
            chapter_id=chapter_id,
            material_id=material_id,
            evidence=updated,
        )
        db.add(row)
    else:
        row.evidence = updated
    if body.visible:
        # A learner can accrue foreground time in only one chapter/material at a time.
        for other in all_rows:
            if (other.chapter_id != chapter_id or other.material_id != material_id) and (other.evidence or {}).get("visible") is True:
                inactive = {**other.evidence, "visible": False, "page_since": None}
                other.evidence = inactive
    result = refresh_reading(db, user, room, link, material, row.evidence)
    db.commit()
    return result

class Progression(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    boss_star_threshold: int | None = Field(ge=0)


@router.put("/teacher/chapters/{chapter_id}/progression")
def save_progression(chapter_id: int, body: Progression, db: Db, user: Teacher):
    chapter = db.get(Chapter, chapter_id)
    if not chapter or chapter.course_instance_id is None:
        raise HTTPException(404, "章节不存在")
    course = own_course(db, user, chapter.course_instance_id, exclusive=True)
    db.refresh(chapter)
    if chapter.owner_id not in (None, course.teacher_id):
        raise HTTPException(403, "无权编辑此章")
    value = body.boss_star_threshold
    if value is not None and value > 3 * required_count(db, chapter, course.teacher_id):
        raise HTTPException(422, "门槛超过本章必做任务满星")
    chapter.content = {**chapter.content, "boss_star_threshold": value}
    commit_content(db, course.id)
    return {"boss_star_threshold": value}
