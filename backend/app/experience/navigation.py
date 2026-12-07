"""Locate chapters, landmarks, materials and activities without granting completion."""

from fastapi import HTTPException, Request
from sqlalchemy import delete, select

from app.chapter_maps import geometry, land
from app.chapter_tasks.service import chapters_state_batch, open_chapters
from app.content_relations import activity_questions
from app.course_content.access import authorize_activity, authorize_classroom, authorize_material
from app.course_content.learning import bound_activity_questions_batch
from app.course_scope import course_clause
from app.experience.access import guard, is_teacher_town_request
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
)
from app.progress_reset import reset_students_progress
from app.world_config import load_world_config
from app.chapter_tasks.override import set_stage_override
from app.teaching.world.fixed import resolve_chapter_world, world_payload

EDGE_LABELS = {"north": "北门", "south": "南门", "east": "东门", "west": "西门"}


def _landmarks_for_chapter(chapter: Chapter | None) -> list[dict]:
    outdoor = geometry(chapter)
    stages = outdoor.get("stage_points") or {}
    entry_edge = EDGE_LABELS.get((stages.get("entry") or {}).get("edge", "south"), "南门")
    exit_edge = EDGE_LABELS.get((stages.get("exit") or {}).get("edge", "east"), "东门")
    return [
        {"key": "south_gate", "label": f"{entry_edge}入口", "description": "本章入镇口 / 出生点"},
        {"key": "crystal_pillar", "label": "传送晶柱", "description": "广场中央章节传送晶柱"},
        {"key": "east_gate", "label": f"{exit_edge}出口", "description": "通往下一章的关卡出口"},
        {"key": "library", "label": "小镇图书馆", "description": "图书管理员 · 阅读资料"},
        {"key": "workshop", "label": "练习屋", "description": "教授 · 客观题与互动练习"},
        {"key": "arena", "label": "编程实验室", "description": "编程教练 · 编程题实战"},
        {"key": "mayor_hall", "label": "镇长考场", "description": "镇长 · 章节考试"},
    ]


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
    from app.practice_rounds import latest
    session = latest(db, user.id, classroom_id, activity.id)
    if session:
        return session.total_count
    return sum(max(goal["total"], sum(goal["by_kind"].values())) for goal in rules["goals"])


def _require_open_chapter(chapters, chapter_id: int) -> Chapter:
    chapter = next((item for item in chapters if item.id == chapter_id), None)
    if chapter is None:
        raise HTTPException(403, "章节尚未开放或不属于当前课程")
    return chapter


def _move_to_landmark(body, request, db, user):
    guard(db, user, body.classroom_id, request, mutate=True)
    room = authorize_classroom(db, user, body.classroom_id)
    position = db.get(PlayerPosition, (user.id, room.id))
    state = resolve_chapter_world(db, user, room, position)
    chapter = state.chapter
    if body.chapter_id is not None:
        chapter = _require_open_chapter(state.chapters, body.chapter_id)
        set_stage_override(db, user.id, room.id, chapter.id if chapter.id not in state.unlocked else None)
    point = _landmark_point(body.landmark, chapter)
    position = state.ensure_position()
    position.chapter_id = chapter.id if chapter else None
    position.map_revision = chapter.map_revision if chapter else 1
    for key, value in point.items():
        setattr(position, key, value)
    db.flush()
    world = world_payload(db, user, room.id)
    return {"ok": True, "user_id": user.id, "classroom_id": room.id, "chapter_id": position.chapter_id,
            "player": point, "world": world}


def switch_chapter(body: ChapterInput, request: Request, db: Db, user: Actor):
    return _move_to_landmark(body, request, db, user)


def warp_landmark(body: WarpInput, request: Request, db: Db, user: Actor):
    return _move_to_landmark(body, request, db, user)


def reset_chapters(body: ResetChaptersInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    room = authorize_classroom(db, user, body.classroom_id)
    try:
        cleared_scope = {}
        deleted = reset_students_progress(
            db,
            room,
            [user.id],
            chapter_ids=body.chapter_ids,
            cleared_scope=cleared_scope,
            clear_question_exposures=True,
        )
        payload = world_payload(db, user, body.classroom_id, commit=False)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {
        "ok": True,
        "user_id": user.id,
        "classroom_id": body.classroom_id,
        "deleted": deleted,
        "cleared_scope": cleared_scope,
        "world": payload,
    }


def overview(classroom_id: int, request: Request, db: Db, user: Actor):
    guard(db, user, classroom_id, request)
    room = authorize_classroom(db, user, classroom_id)
    is_preview = is_teacher_town_request(db, user, classroom_id, request)
    position = db.get(PlayerPosition, (user.id, classroom_id))
    state = resolve_chapter_world(db, user, room, position)
    open_list = state.released
    released_ids = {c.id for c in open_list}
    unlocked_set = set(state.unlocked)
    active_chapter = state.chapter
    current_chapter_id = active_chapter.id if active_chapter else None

    if is_preview:
        visible_chapters = list(
            db.scalars(
                select(Chapter)
                .where(
                    course_clause(db, Chapter, classroom_id),
                    Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
                )
                .order_by(Chapter.order_index, Chapter.id)
            )
        )
    else:
        visible_chapters = open_list
    chapter_ids = [chapter.id for chapter in visible_chapters]
    releases_by_cid = (
        {
            rel.chapter_id: rel
            for rel in db.scalars(
                select(ChapterRelease).where(
                    ChapterRelease.classroom_id == classroom_id,
                    ChapterRelease.chapter_id.in_(chapter_ids),
                )
            )
        }
        if chapter_ids
        else {}
    )
    chapter_states = chapters_state_batch(
        db,
        user,
        room,
        open_list,
        include_draft_activities=is_preview,
        bypass_locks=state.demo_pass,
    )
    state_by_id = {item["id"]: item for item in chapter_states}
    task_by_aid = {
        task["activity_id"]: task
        for item in chapter_states
        for task in item["tasks"]
        if task.get("activity_id")
    }

    chapters = []
    for chapter in visible_chapters:
        release = releases_by_cid.get(chapter.id)
        ch_state = state_by_id.get(chapter.id)
        required_tasks = [t for t in (ch_state["tasks"] if ch_state else []) if t["required"]]
        available = chapter.id in released_ids
        chapters.append(
            {
                "id": chapter.id,
                "order_index": chapter.order_index,
                "title": chapter.title,
                "available": available,
                "accessible": available,
                "status": release.status if release else "unpublished",
                "unlocked": chapter.id in unlocked_set,
                "earned_stars": ch_state["earned_stars"] if ch_state else 0,
                "threshold_stars": ch_state["threshold_stars"] if ch_state else None,
                "required_done": sum(1 for t in required_tasks if t["completed"]),
                "required_total": len(required_tasks),
                "completed": bool(ch_state["completed"]) if ch_state else False,
            }
        )

    material_rows = db.execute(
        select(Material, MaterialChapter.chapter_id)
        .join(MaterialChapter, MaterialChapter.material_id == Material.id)
        .where(
            course_clause(db, Material, classroom_id),
            Material.owner_id.is_(None) | (Material.owner_id == room.teacher_id),
            MaterialChapter.chapter_id.in_(released_ids),
        )
        .order_by(Material.id, MaterialChapter.chapter_id)
    )
    materials_by_id = {}
    for row, chapter_id in material_rows:
        if row.id not in materials_by_id:
            materials_by_id[row.id] = {
                "id": row.id,
                "title": row.title,
                "kind": row.kind,
                "status": row.status,
                "pages": max(1, len((row.content or {}).get("pages", []))),
                "chapters": [],
            }
        materials_by_id[row.id]["chapters"].append(chapter_id)

    activity_rows = list(
        db.scalars(
            select(Activity).where(
                Activity.chapter_id.in_(released_ids),
                course_clause(db, Activity, classroom_id),
                Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
            )
        )
    )
    if not is_preview:
        activity_rows = [
            row
            for row in activity_rows
            if row.content.get("published") is not False
        ]
    fixed_questions, _ = bound_activity_questions_batch(db, activity_rows, course_id=room.course_id, teacher_id=room.teacher_id)
    activities = []
    for row in activity_rows:
        task = task_by_aid.get(row.id, {})
        published = row.content.get("published") is not False
        activities.append(
            {
                "id": row.id,
                "chapter_id": row.chapter_id,
                "title": row.title,
                "kind": row.kind,
                "published": published,
                "draft_preview": not published,
                "questions": (_question_count(db, user, classroom_id, row) if row.content.get("practice_rules")
                              else len(fixed_questions.get(row.id, ()))),
                "locked": bool(task.get("locked")),
                "demo_bypassed": bool(task.get("demo_bypassed")),
                "lock_reason": task.get("lock_reason"),
            }
        )

    checkpoint_rows = list(
        db.scalars(
            select(ExperienceCheckpoint)
            .where(ExperienceCheckpoint.user_id == user.id, ExperienceCheckpoint.classroom_id == classroom_id)
            .order_by(ExperienceCheckpoint.created_at.desc())
        )
    )
    current_hash = definition_hash(db, classroom_id) if checkpoint_rows else None
    checkpoints = [
        {"id": row.id, "name": row.name, "created_at": row.created_at.isoformat(), "valid": row.definition_hash == current_hash}
        for row in checkpoint_rows
    ]
    player = (
        {k: getattr(position, k) for k in ("map_key", "tile_x", "tile_y", "direction")}
        if position is not None and (position.chapter_id is None or position.chapter_id == current_chapter_id)
        else {"map_key": "town_hub", **geometry(active_chapter)["spawn"]}
    )
    return {
        "demo_pass": bool(state.demo_pass),
        "current_chapter_id": current_chapter_id,
        "player": player,
        "landmarks": _landmarks_for_chapter(active_chapter),
        "chapters": chapters,
        "materials": list(materials_by_id.values()),
        "activities": activities,
        "checkpoints": checkpoints,
    }


def _sync_open_chapter(db, user, room, state, chapter_id, *, is_preview):
    if chapter_id is None:
        return
    chapter = _require_open_chapter(state.chapters, chapter_id)
    position = state.position
    if is_preview:
        set_stage_override(db, user.id, room.id, chapter_id if chapter_id not in state.unlocked else None)
    elif chapter_id != state.override and chapter_id not in state.unlocked:
        return
    if position is None or position.chapter_id != chapter_id:
        land(state.ensure_position(), chapter, geometry(chapter)["spawn"])
    db.flush()


def open_content(body: OpenInput, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    is_preview = is_teacher_town_request(db, user, body.classroom_id, request)
    room = authorize_classroom(db, user, body.classroom_id)
    try:
        position = db.get(PlayerPosition, (user.id, room.id))
        state = resolve_chapter_world(db, user, room, position)
        if body.chapter_id is not None:
            _require_open_chapter(state.chapters, body.chapter_id)
        if body.kind == "material":
            if not body.target.isdigit():
                raise HTTPException(422, "资料编号无效")
            mat_id = int(body.target)
            mat_chapters = list(db.scalars(select(MaterialChapter.chapter_id).where(MaterialChapter.material_id == mat_id)))
            target_chapter_id: int | None = None
            if body.chapter_id is not None:
                if mat_chapters and body.chapter_id not in mat_chapters:
                    raise HTTPException(422, "资料不属于所选章节")
                target_chapter_id = body.chapter_id
            elif mat_chapters:
                open_ids = {c.id for c in state.chapters}
                if position and position.chapter_id in mat_chapters and position.chapter_id in open_ids:
                    target_chapter_id = position.chapter_id
                else:
                    target_chapter_id = next((cid for cid in mat_chapters if cid in open_ids), mat_chapters[0])
            _sync_open_chapter(db, user, room, state, target_chapter_id, is_preview=is_preview)
            material = authorize_material(db, user, body.classroom_id, mat_id, open_chapter_ids={c.id for c in state.chapters})
            if material.status != "ready":
                raise HTTPException(409, "资料尚未就绪")
            if body.page_no > max(1, len(material.content.get("pages", []))):
                raise HTTPException(422, "页码超出资料范围")
            workspace = {
                "kind": "material",
                "material_id": material.id,
                "page_no": body.page_no,
                "video_time": body.video_time,
                **({"chapter_id": target_chapter_id} if target_chapter_id is not None else {}),
            }
        else:
            act_row = db.scalar(
                select(Activity).where(
                    Activity.id == body.target,
                    Activity.course_instance_id == room.course_id,
                    Activity.owner_id.is_(None) | (Activity.owner_id == room.teacher_id),
                    Activity.deleted_at.is_(None),
                )
            )
            target_chapter_id = act_row.chapter_id if act_row else None
            _sync_open_chapter(db, user, room, state, target_chapter_id, is_preview=is_preview)
            activity = authorize_activity(db, user, body.classroom_id, body.target)
            kind = "lesson" if activity.kind in {"lesson", "reading"} else "practice"
            if kind == "practice" and body.question_no > max(1, _question_count(db, user, body.classroom_id, activity)):
                raise HTTPException(422, "题号超出活动范围")
            workspace = {"kind": kind, "activity_id": activity.id, "page_no": body.page_no,
                         "question_no": body.question_no, "video_time": body.video_time}
        world = world_payload(db, user, room.id, commit=False)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"workspace": workspace, "world": world}


def return_to_spawn(body: Scope, request: Request, db: Db, user: Actor):
    guard(db, user, body.classroom_id, request, mutate=True)
    room = db.get(Classroom, body.classroom_id)
    chapters = open_chapters(db, room) if room else []
    set_stage_override(db, user.id, body.classroom_id, None)
    db.execute(delete(PlayerPosition).where(PlayerPosition.user_id == user.id, PlayerPosition.classroom_id == body.classroom_id))
    chapter = chapters[0] if chapters else None
    db.add(PlayerPosition(user_id=user.id, classroom_id=body.classroom_id, chapter_id=chapter.id if chapter else None,
                          map_revision=chapter.map_revision if chapter else 1, **_landmark_point("south_gate", chapter)))
    db.flush()
    world = world_payload(db, user, body.classroom_id)
    return {"ok": True, "user_id": user.id, "classroom_id": body.classroom_id, "world": world}
