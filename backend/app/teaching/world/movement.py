"""Validate and persist player movement, portal transitions, and chapter-stage travel."""

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.chapter_tasks.service import open_chapters
from app.course_content.access import authorize_classroom
from app.models import PlayerPosition, User, WorldFlag
from app.teaching.world.contracts import ChapterTravelInput, PositionInput, TransitionInput
from app.teaching.world.fixed import _dev_override_chapter_id, chapter_unlock_status, resolve_player_chapter, world_payload
from app.world_config import load_world_config, validate_point

CHAPTER_SHRINE_LANDING = {"map_key": "town_hub", "tile_x": 32, "tile_y": 23, "direction": "down"}
CHAPTER_EXIT_RETURN_LANDING = {"map_key": "town_hub", "tile_x": 52, "tile_y": 27, "direction": "left"}
STAGE_INTERACT_RADIUS = 3


def _within_anchor(current, anchor, radius=STAGE_INTERACT_RADIUS):
    return (
        current["map_key"] == anchor["map_key"]
        and abs(current["tile_x"] - anchor["tile_x"]) + abs(current["tile_y"] - anchor["tile_y"]) <= radius
    )


def update_position(body: PositionInput, db: Session, user: User):
    room = authorize_classroom(db, user, body.classroom_id)
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    position = db.get(PlayerPosition, (user.id, body.classroom_id))
    current_map = position.map_key if position else load_world_config()["default_spawn"]["map_key"]
    if body.map_key != current_map:
        raise HTTPException(409, "跨地图移动必须通过对应入口")
    if not position:
        chapters = open_chapters(db, room)
        position = PlayerPosition(
            user_id=user.id,
            classroom_id=body.classroom_id,
            chapter_id=resolve_player_chapter(chapters, None),
        )
        db.add(position)
    for key in ("map_key", "tile_x", "tile_y", "direction"):
        setattr(position, key, getattr(body, key))
    db.commit()
    return {"map_key": position.map_key, "tile_x": position.tile_x, "tile_y": position.tile_y, "direction": position.direction}


def transition(body: TransitionInput, db: Session, user: User):
    room = authorize_classroom(db, user, body.classroom_id)
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    config = load_world_config()
    portal = next((item for item in config["portals"] if item["id"] == body.portal_id), None)
    if not portal:
        raise HTTPException(404, "地图入口不存在")
    position = db.get(PlayerPosition, (user.id, body.classroom_id))
    current = {"map_key": position.map_key, "tile_x": position.tile_x, "tile_y": position.tile_y} if position else config["default_spawn"]
    source = portal["from"]
    if (
        current["map_key"] != source["map_key"]
        or abs(current["tile_x"] - source["tile_x"]) + abs(current["tile_y"] - source["tile_y"]) > source["radius"]
    ):
        raise HTTPException(422, "请先到达对应地图入口附近")
    if not position:
        chapters = open_chapters(db, room)
        position = PlayerPosition(
            user_id=user.id,
            classroom_id=body.classroom_id,
            chapter_id=resolve_player_chapter(chapters, None),
        )
        db.add(position)
    for key, value in portal["to"].items():
        setattr(position, key, value)
    db.commit()
    payload = world_payload(db, user, body.classroom_id)
    return {"player": payload["player"], "world": payload}


def chapter_travel(body: ChapterTravelInput, db: Session, user: User):
    room = authorize_classroom(db, user, body.classroom_id)
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    config = load_world_config()
    chapters = open_chapters(db, room)
    if not chapters:
        raise HTTPException(409, "当前班级暂无开放章节")

    position = db.get(PlayerPosition, (user.id, body.classroom_id))
    open_ids = {ch.id for ch in chapters}
    unlocked_ids, blockers = chapter_unlock_status(db, user, room, chapters)
    unlocked_set = set(unlocked_ids)
    override_id = _dev_override_chapter_id(db, user, body.classroom_id, open_ids)
    allowed_ids = [*unlocked_ids, override_id] if override_id is not None and override_id not in unlocked_set else unlocked_ids
    current_chapter_id = resolve_player_chapter(chapters, position, allowed_ids)
    current_idx = next(i for i, ch in enumerate(chapters) if ch.id == current_chapter_id)
    current = (
        {"map_key": position.map_key, "tile_x": position.tile_x, "tile_y": position.tile_y}
        if position
        else config["default_spawn"]
    )
    interactions = config["interactions"]

    if body.mode == "next_chapter":
        anchor = interactions.get("chapter_exit")
        if not anchor or not _within_anchor(current, anchor):
            raise HTTPException(422, "请先到达东侧章节出口附近")
        if current_idx + 1 >= len(chapters):
            raise HTTPException(409, "当前已是最后一个开放章节")
        target = chapters[current_idx + 1]
        if body.target_chapter_id is not None and body.target_chapter_id != target.id:
            raise HTTPException(409, "章节顺序已更新，请刷新后重试")
        if target.id not in unlocked_set:
            raise HTTPException(422, "请先完成本章全部必做任务，再经东侧出口前往下一章")
        landing = dict(config["default_spawn"])
    elif body.mode == "prev_chapter":
        anchor = interactions.get("chapter_entry")
        if not anchor or not _within_anchor(current, anchor):
            raise HTTPException(422, "请先到达南侧章节入口附近")
        if current_idx <= 0:
            raise HTTPException(409, "当前已是首个开放章节，没有上一章")
        target = chapters[current_idx - 1]
        if body.target_chapter_id is not None and body.target_chapter_id != target.id:
            raise HTTPException(409, "章节顺序已更新，请刷新后重试")
        if target.id not in unlocked_set:
            raise HTTPException(422, "请先完成前置章节必做任务，或使用开发工具切换章节")
        landing = dict(CHAPTER_EXIT_RETURN_LANDING)
    else:
        if body.mode == "statue":
            anchor = interactions.get("teleport_shrine")
            if not anchor or not _within_anchor(current, anchor):
                raise HTTPException(422, "请先到达广场传送晶柱附近")
        if body.target_chapter_id is None:
            raise HTTPException(422, "请选择要传送的目标章节")
        target = next((ch for ch in chapters if ch.id == body.target_chapter_id), None)
        if not target:
            raise HTTPException(403, "目标章节尚未开放或不存在")
        if target.id not in unlocked_set:
            blocker = blockers[target.id]
            raise HTTPException(
                422,
                f"请先完成第 {blocker.order_index} 章「{blocker.title}」的全部必做任务，再进入此章",
            )
        landing = dict(CHAPTER_SHRINE_LANDING)

    validate_point(landing["map_key"], landing["tile_x"], landing["tile_y"], config)
    if not position:
        position = PlayerPosition(user_id=user.id, classroom_id=body.classroom_id)
        db.add(position)
    position.chapter_id = target.id
    for key, value in landing.items():
        setattr(position, key, value)
    db.execute(
        delete(WorldFlag)
        .where(
            WorldFlag.user_id == user.id,
            WorldFlag.classroom_id == body.classroom_id,
            WorldFlag.key.like("dev_stage_override:%"),
        )
        .execution_options(synchronize_session=False)
    )
    db.commit()
    payload = world_payload(db, user, body.classroom_id)
    return {
        "player": payload["player"],
        "current_chapter_id": payload["current_chapter_id"],
        "world": payload,
    }
