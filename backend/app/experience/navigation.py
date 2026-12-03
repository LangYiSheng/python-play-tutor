"""Locate chapters, landmarks, materials and activities without granting completion."""

from fastapi import HTTPException, Request
from sqlalchemy import delete, select

from app.chapter_maps import geometry
from app.chapter_tasks.service import chapter_state, open_chapters
from app.content_relations import activity_questions
from app.course_content.access import authorize_activity, authorize_classroom, authorize_material, chapter_available
from app.course_scope import course_clause
from app.experience.access import guard
from app.experience.contracts import Actor, ChapterInput, Db, LandmarkKey, OpenInput, ResetChaptersInput, Scope, WarpInput
from app.experience.state import definition_hash
from app.models import (
    Activity,
    Chapter,
    ChapterRelease,
    Classroom,
    ExperienceCheckpoint,
    Material,
    MaterialChapter,
    PlayerPosition,
    PracticeSession,
)
from app.progress_reset import reset_students_progress
from app.teaching.world.fixed import chapter_unlock_status, resolve_chapter_world, set_stage_override
from app.world_config import load_world_config

LANDMARK_LABELS: tuple[tuple[LandmarkKey, str, str], ...] = (
    ("south_gate", "南门出生点", "城镇广场南侧入镇口"),
    ("crystal_pillar", "传送晶柱", "广场中央章节传送晶柱"),
    ("east_gate", "东门出口", "听涛小屋东侧通往下一章出口"),
    ("library", "小镇图书馆", "图书管理员 · 阅读资料"),
    ("workshop", "教学工坊", "教授 · 客观题与互动练习"),
    ("arena", "练习会馆", "教练 · 编程题实战"),
    ("mayor_hall", "镇长办公室", "镇长 · 章节测验"),
)


def _landmark_point(landmark: LandmarkKey, chapter) -> dict:
    config = load_world_config()
    outdoor = geometry(chapter)
    if landmark == "south_gate":
        return {"map_key": "town_hub", **outdoor["spawn"]}
    if landmark == "crystal_pillar":
        return {"map_key": "town_hub", **outdoor["shrine_landing"], "direction": "up"}
    if landmark == "east_gate":
        return {"map_key": "town_hub", **outdoor["exit_return_landing"], "direction": "right"}
    portal_id = {
        "library": "library_door",
        "workshop": "workshop_door",
        "arena": "arena_door",
        "mayor_hall": "mayor_hall_door",
    }[landmark]
    portal = next((item for item in config["portals"] if item["id"] == portal_id), None)
    if not portal:
        raise HTTPException(404, "目标地点不存在")
    return dict(portal["to"])


def _question_count(db, user, classroom_id, activity):
    rules = activity.content.get("practice_rules")
    if not rules:
        return len(activity_questions(db, activity))
    session = db.get(PracticeSession, (user.id, classroom_id, activity.id))
    if session:
        return len(session.items)
    return sum(max(goal["total"], sum(goal["by_kind"].values())) for goal in rules["goals"])


def _require_open_chapter(db, classroom_id: int, chapter_id: int) -> Chapter:
    chapter = db.scalar(select(Chapter).where(Chapter.id == chapter_id, course_clause(db, Chapter, classroom_id)))
    release = db.get(ChapterRelease, (classroom_id, chapter_id))
    from app.auth import as_utc
    from app.models import now

    if not chapter or not release or release.status != "published" or (release.opens_at and as_utc(release.opens_at) > now()):
        raise HTTPException(403, "章节尚未发布或未到开放时间，不能定位")
    return chapter


def switch_chapter(body: ChapterInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    chapter = _require_open_chapter(db, body.classroom_id, body.chapter_id)
    room = authorize_classroom(db, user, body.classroom_id)
    target = _landmark_point(body.landmark, chapter)

    chapters = open_chapters(db, room)
    unlocked_ids, _ = chapter_unlock_status(db, user, room, chapters)
    set_stage_override(db, user.id, body.classroom_id, chapter.id if chapter.id not in unlocked_ids else None)

    db.execute(delete(PlayerPosition).where(PlayerPosition.user_id == user.id, PlayerPosition.classroom_id == body.classroom_id))
    db.add(PlayerPosition(user_id=user.id, classroom_id=body.classroom_id, chapter_id=chapter.id, map_revision=chapter.map_revision, **target))
    db.commit()
    return {"ok": True, "user_id": user.id, "classroom_id": body.classroom_id, "chapter_id": chapter.id, "player": target}


def warp_landmark(body: WarpInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    room = authorize_classroom(db, user, body.classroom_id)

    position = db.get(PlayerPosition, (user.id, body.classroom_id))
    state = resolve_chapter_world(db, user, room, position)
    chapter = state.chapter
    if body.chapter_id is not None and body.chapter_id != state.override:
        chapter = _require_open_chapter(db, body.classroom_id, body.chapter_id)
        set_stage_override(db, user.id, room.id, chapter.id if chapter.id not in state.unlocked else None)
    elif body.chapter_id is not None:
        chapter = next(c for c in state.chapters if c.id == body.chapter_id)
    chapter_id = chapter.id if chapter else None
    db.execute(delete(PlayerPosition).where(PlayerPosition.user_id == user.id, PlayerPosition.classroom_id == body.classroom_id))
    target = _landmark_point(body.landmark, chapter)
    db.add(PlayerPosition(user_id=user.id, classroom_id=body.classroom_id, chapter_id=chapter_id,
                          map_revision=chapter.map_revision if chapter else 1, **target))
    db.commit()
    return {"ok": True, "user_id": user.id, "classroom_id": body.classroom_id, "chapter_id": chapter_id, "player": target}


def reset_chapters(body: ResetChaptersInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    room = authorize_classroom(db, user, body.classroom_id)
    try:
        cleared_scope = {}
        deleted = reset_students_progress(db, room, [user.id], chapter_ids=body.chapter_ids, cleared_scope=cleared_scope)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"ok": True, "user_id": user.id, "classroom_id": body.classroom_id, "deleted": deleted, "cleared_scope": cleared_scope}


def overview(classroom_id: int, request: Request, db: Db, user: Actor):
    guard(db, user, classroom_id, request)
    room = authorize_classroom(db, user, classroom_id)
    position = db.get(PlayerPosition, (user.id, classroom_id))
    state = resolve_chapter_world(db, user, room, position)
    open_list = state.released
    unlocked_set = set(state.unlocked)
    active_chapter = state.chapter
    current_chapter_id = active_chapter.id if active_chapter else None

    state_by_id = {ch.id: chapter_state(db, user, room, ch) for ch in open_list}
    chapters = []
    for chapter in db.scalars(select(Chapter).where(course_clause(db, Chapter, classroom_id)).order_by(Chapter.order_index)):
        release = db.get(ChapterRelease, (classroom_id, chapter.id))
        state = state_by_id.get(chapter.id)
        required_tasks = [t for t in (state["tasks"] if state else []) if t["required"]]
        chapters.append(
            {
                "id": chapter.id,
                "order_index": chapter.order_index,
                "title": chapter.title,
                "available": chapter_available(db, user, classroom_id, chapter.id),
                "status": release.status if release else "unpublished",
                "unlocked": chapter.id in unlocked_set,
                "required_done": sum(1 for t in required_tasks if t["completed"]),
                "required_total": len(required_tasks),
                "completed": bool(state["completed"]) if state else False,
            }
        )
    materials = [
        {
            "id": row.id,
            "title": row.title,
            "kind": row.kind,
            "status": row.status,
            "pages": max(1, len((row.content or {}).get("pages", []))),
            "chapters": list(db.scalars(select(MaterialChapter.chapter_id).where(MaterialChapter.material_id == row.id))),
        }
        for row in db.scalars(select(Material).where(course_clause(db, Material, classroom_id)))
    ]
    activities = [
        {
            "id": row.id,
            "chapter_id": row.chapter_id,
            "title": row.title,
            "kind": row.kind,
            "published": row.content.get("published") is not False,
            "questions": _question_count(db, user, classroom_id, row),
        }
        for row in db.scalars(select(Activity).where(course_clause(db, Activity, classroom_id)))
    ]
    current_hash = definition_hash(db, classroom_id)
    checkpoints = [
        {"id": row.id, "name": row.name, "created_at": row.created_at.isoformat(), "valid": row.definition_hash == current_hash}
        for row in db.scalars(
            select(ExperienceCheckpoint)
            .where(ExperienceCheckpoint.user_id == user.id, ExperienceCheckpoint.classroom_id == classroom_id)
            .order_by(ExperienceCheckpoint.created_at.desc())
        )
    ]
    player = (
        {k: getattr(position, k) for k in ("map_key", "tile_x", "tile_y", "direction")}
        if position
        else {"map_key": "town_hub", **geometry(active_chapter)["spawn"]}
    )
    landmarks = [{"key": key, "label": label, "description": desc} for key, label, desc in LANDMARK_LABELS]
    return {
        "current_chapter_id": current_chapter_id,
        "player": player,
        "landmarks": landmarks,
        "chapters": chapters,
        "materials": materials,
        "activities": activities,
        "checkpoints": checkpoints,
    }


def open_content(body: OpenInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request)
    if body.kind == "material":
        if not body.target.isdigit():
            raise HTTPException(422, "资料编号无效")
        material = authorize_material(db, user, body.classroom_id, int(body.target))
        if material.status != "ready":
            raise HTTPException(409, "资料尚未就绪")
        if body.page_no > max(1, len(material.content.get("pages", []))):
            raise HTTPException(422, "页码超出资料范围")
        return {"workspace": {"kind": "material", "material_id": material.id, "page_no": body.page_no, "video_time": body.video_time}}
    activity = authorize_activity(db, user, body.classroom_id, body.target)
    kind = "lesson" if activity.kind in {"lesson", "reading"} else "practice"
    if kind == "practice" and body.question_no > _question_count(db, user, body.classroom_id, activity):
        raise HTTPException(422, "题号超出活动范围")
    return {
        "workspace": {
            "kind": kind,
            "activity_id": activity.id,
            "page_no": body.page_no,
            "question_no": body.question_no,
            "video_time": body.video_time,
        }
    }


def return_to_spawn(body: Scope, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    room = db.get(Classroom, body.classroom_id)
    chapters = open_chapters(db, room) if room else []
    set_stage_override(db, user.id, body.classroom_id, None)
    db.execute(delete(PlayerPosition).where(PlayerPosition.user_id == user.id, PlayerPosition.classroom_id == body.classroom_id))
    chapter = chapters[0] if chapters else None
    db.add(PlayerPosition(user_id=user.id, classroom_id=body.classroom_id, chapter_id=chapter.id if chapter else None,
                          map_revision=chapter.map_revision if chapter else 1, **_landmark_point("south_gate", chapter)))
    db.commit()
    return {"ok": True, "user_id": user.id, "classroom_id": body.classroom_id}
