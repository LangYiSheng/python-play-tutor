"""Persist coordinates against the active chapter and its server-verified entrances."""

from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.chapter_maps import geometry, land, outdoor_reachable
from app.models import PlayerPosition, User
from app.market.catalog import MARKET_MAPS
from app.market.models import PlayerMarketAnchor
from app.market.service import market_cell_walkable, market_unlocked, require_unlocked
from app.teaching.world.contracts import ChapterTravelInput, MarketTravelInput, PositionInput, TransitionInput
from app.chapter_tasks.override import is_preview_student, set_stage_override
from app.teaching.world.fixed import load_chapter_world, world_payload
from app.world_config import load_world_config


def _near(player, map_key, x, y, radius):
    return player["map_key"] == map_key and abs(player["tile_x"] - x) + abs(player["tile_y"] - y) <= radius


def _near_stage(player, stage):
    return any(_near(player, "town_hub", stage[x], stage[y], 3)
               for x, y in (("tile_x", "tile_y"), ("spawn_x", "spawn_y"), ("interact_x", "interact_y"))
               if stage.get(x) is not None and stage.get(y) is not None)


def _relocated(db, user, classroom_id, state, reason):
    state.relocate()
    payload = world_payload(db, user, classroom_id, state=state, relocated_reason=reason)
    return {"player": payload["player"], "world": payload, "relocated": True}


def update_position(body: PositionInput, db: Session, user: User):
    state = load_chapter_world(db, user, body.classroom_id)
    active = state.fast_chapter
    active_id = active.id if active else None
    active_rev = active.map_revision if active else 1
    current_map = state.position.map_key if state.position else "town_hub"
    if current_map not in MARKET_MAPS and body.chapter_id is not None and body.chapter_id != active_id:
        if current_map == "town_hub":
            result = _relocated(db, user, body.classroom_id, state, "chapter_changed")
            return {**result["player"], "relocated": True, "relocated_reason": "chapter_changed", "world": result["world"]}
        payload = world_payload(db, user, body.classroom_id, state=state, relocated_reason="chapter_changed")
        return {**payload["player"], "relocated": True, "relocated_reason": "chapter_changed", "world": payload}
    if current_map in MARKET_MAPS and not market_unlocked(state):
        result = _relocated(db, user, body.classroom_id, state, "chapter_changed")
        return {**result["player"], "relocated": True, "relocated_reason": "chapter_changed", "world": result["world"]}
    if current_map != body.map_key:
        if current_map == "town_hub":
            reason = state.outdoor_change(body.map_revision, body.chapter_id, active_chapter=active)
            if reason:
                result = _relocated(db, user, body.classroom_id, state, reason)
                return {**result["player"], "relocated": True, "relocated_reason": reason, "world": result["world"]}
        raise HTTPException(409, "跨地图移动必须通过对应入口")
    if body.map_key == "town_hub":
        reason = state.outdoor_change(body.map_revision, body.chapter_id, active_chapter=active)
        if reason:
            result = _relocated(db, user, body.classroom_id, state, reason)
            return {**result["player"], "relocated": True, "relocated_reason": reason, "world": result["world"]}
        if not outdoor_reachable(active, body.tile_x, body.tile_y):
            raise HTTPException(422, "位置不在当前章节地图的可达区域内")
    elif body.map_key in MARKET_MAPS:
        if not market_unlocked(state):
            result = _relocated(db, user, body.classroom_id, state, "chapter_changed")
            return {**result["player"], "relocated": True, "relocated_reason": "chapter_changed", "world": result["world"]}
        if not market_cell_walkable(db, user.id, body.classroom_id, body.map_key, body.tile_x, body.tile_y):
            raise HTTPException(422, "位置不在当前地图的可达区域内")
    if state.position is None:
        position = PlayerPosition(user_id=user.id, classroom_id=body.classroom_id, map_key=body.map_key,
                                  chapter_id=active_id, map_revision=active_rev)
        db.add(position)
    else:
        position = state.position
    if body.map_key == "town_hub":
        position.chapter_id = active_id
        position.map_revision = active_rev
    elif body.map_key in MARKET_MAPS:
        position.chapter_id = None
    position.tile_x, position.tile_y, position.direction = body.tile_x, body.tile_y, body.direction
    db.commit()
    return {"map_key": position.map_key, "tile_x": position.tile_x, "tile_y": position.tile_y,
            "direction": position.direction, "map_revision": active_rev, "relocated": False}


def transition(body: TransitionInput, db: Session, user: User):
    state = load_chapter_world(db, user, body.classroom_id)
    portal = next((p for p in load_world_config()["portals"] if p["id"] == body.portal_id), None)
    if not portal:
        raise HTTPException(404, "地图入口不存在")
    current, source, destination = state.player(), portal["from"], portal["to"]
    if source["map_key"] in MARKET_MAPS and destination["map_key"] in MARKET_MAPS:
        require_unlocked(state)
        effective_current = current
        if body.source_map_key is not None:
            if current["map_key"] != body.source_map_key:
                raise HTTPException(422, "请先到达对应地图入口附近")
            if not market_cell_walkable(db, user.id, body.classroom_id, body.source_map_key, body.source_tile_x, body.source_tile_y):
                raise HTTPException(422, "位置不在当前地图的可达区域内")
            effective_current = {
                "map_key": body.source_map_key,
                "tile_x": body.source_tile_x,
                "tile_y": body.source_tile_y,
            }
        if not _near(effective_current, source["map_key"], source["tile_x"], source["tile_y"], source["radius"]):
            raise HTTPException(422, "请先到达对应地图入口附近")
        position = state.ensure_position()
        position.chapter_id = None
        for key, value in destination.items():
            setattr(position, key, value)
        payload = world_payload(db, user, body.classroom_id, state=state, sync_progress=False, sync_coins=False)
        return {"player": payload["player"], "world": payload, "relocated": payload["relocated"]}
    entering = source["map_key"] == "town_hub"
    if current["map_key"] == "town_hub":
        reason = state.outdoor_change(body.map_revision, body.chapter_id)
        if reason:
            return _relocated(db, user, body.classroom_id, state, reason)
    elif body.chapter_id is not None and (state.chapter.id if state.chapter else None) != body.chapter_id:
        payload = world_payload(db, user, body.classroom_id, state=state, relocated_reason="chapter_changed")
        return {"player": payload["player"], "world": payload, "relocated": True}
    if current["map_key"] != source["map_key"]:
        raise HTTPException(422, "请先到达对应地图入口附近")
    building_id = portal["building_id"] if entering else source["map_key"]
    anchor = next(b["anchor"] for b in geometry(state.chapter)["buildings"] if b["id"] == building_id)
    x, y = (anchor["x"], anchor["y"]) if entering else (source["tile_x"], source["tile_y"])
    if not _near(current, source["map_key"], x, y, source["radius"]):
        raise HTTPException(422, "请先到达对应地图入口附近")
    position = state.ensure_position()
    reason = None
    if entering:
        position.chapter_id = state.chapter.id if state.chapter else None
        position.map_revision = state.revision
        for key, value in destination.items():
            setattr(position, key, value)
    else:
        if position.map_revision != state.revision:
            reason = "outdoor_map_updated_on_exit"
        land(position, state.chapter, {"tile_x": anchor["x"], "tile_y": anchor["y"], "direction": "down"})
    payload = world_payload(db, user, body.classroom_id, state=state, relocated_reason=reason)
    return {"player": payload["player"], "world": payload, "relocated": False}


def chapter_travel(body: ChapterTravelInput, db: Session, user: User):
    state = load_chapter_world(db, user, body.classroom_id)
    if not state.chapter:
        if body.target_chapter_id is not None and is_preview_student(db, user, body.classroom_id):
            raise HTTPException(403, "目标章节尚未开放或不存在")
        raise HTTPException(409, "当前班级暂无开放章节")
    requested = None
    if body.target_chapter_id is not None:
        requested = next((ch for ch in state.chapters if ch.id == body.target_chapter_id), None)
        if requested is None:
            raise HTTPException(403, "目标章节尚未开放或不存在")
    mode = body.mode
    if state.player()["map_key"] == "town_hub":
        reason = state.outdoor_change(body.map_revision, body.chapter_id)
        if reason:
            return {**_relocated(db, user, body.classroom_id, state, reason), "current_chapter_id": state.chapter.id}
    elif body.chapter_id is not None and body.chapter_id != state.chapter.id:
        payload = world_payload(db, user, body.classroom_id, state=state, relocated_reason="chapter_changed")
        return {"player": payload["player"], "world": payload, "relocated": True, "current_chapter_id": state.chapter.id}
    if mode != "map_teleport":
        if state.player()["map_key"] != "town_hub":
            raise HTTPException(422, "请先到达对应章节交互点附近")
        stage, message = {
            "next_chapter": ("exit", "请先到达章节出口附近"),
            "prev_chapter": ("entry", "请先到达章节入口附近"),
            "statue": ("teleport_shrine", "请先到达广场传送晶柱附近"),
        }[mode]
        if not _near_stage(state.player(), geometry(state.chapter)["stage_points"][stage]):
            raise HTTPException(422, message)
    if mode in ("next_chapter", "prev_chapter"):
        index = state.chapters.index(state.chapter) + (1 if mode == "next_chapter" else -1)
        if not 0 <= index < len(state.chapters):
            raise HTTPException(409, "当前已是最后一个开放章节" if mode == "next_chapter" else "当前已是首个开放章节，没有上一章")
        target = state.chapters[index]
        if body.target_chapter_id is not None and body.target_chapter_id != target.id:
            raise HTTPException(409, "章节顺序已更新，请刷新后重试")
    else:
        if requested is None:
            raise HTTPException(422, "请选择要传送的目标章节")
        target = requested
    if not state.demo_pass and state.pending and target.id != state.pending["chapter_id"]:
        raise HTTPException(409, "请先完成待补答的章节测验")
    if target.id not in state.unlocked and target.id != state.override:
        if mode == "prev_chapter":
            raise HTTPException(422, "请先完成前置章节必做任务，或使用开发工具切换章节")
        blocker = state.blockers[target.id]
        raise HTTPException(422, f"请先完成第 {blocker.order_index} 章「{blocker.title}」的全部必做任务，再进入此章")
    landing = {"next_chapter": "spawn", "prev_chapter": "exit_return_landing"}.get(mode, "shrine_landing")
    position = state.ensure_position()
    land(position, target, geometry(target)[landing])
    if state.override is not None and target.id != state.override:
        set_stage_override(db, user.id, body.classroom_id, None)
    state.chapter = target
    payload = world_payload(db, user, body.classroom_id, state=state)
    return {"player": payload["player"], "current_chapter_id": target.id, "world": payload}


def market_travel(body: MarketTravelInput, db: Session, user: User) -> dict[str, Any]:
    if user.role != "student":
        raise HTTPException(403, "请使用学生或教师体验身份进入松荫集")
    state = load_chapter_world(db, user, body.classroom_id)
    if body.direction == "enter":
        require_unlocked(state)
    position = state.ensure_position()
    anchor = db.get(PlayerMarketAnchor, (user.id, body.classroom_id))
    relocated_reason = None
    if body.direction == "enter":
        if position.map_key == "town_hub":
            reason = state.outdoor_change(body.map_revision, body.chapter_id)
            if reason:
                result = _relocated(db, user, body.classroom_id, state, reason)
                payload = result["world"]
                return {"player": payload["player"], "world": payload, "market": payload["market"],
                        "current_chapter_id": payload["current_chapter_id"], "relocated": True}
        if position.map_key not in MARKET_MAPS:
            if anchor is None:
                anchor = PlayerMarketAnchor(user_id=user.id, classroom_id=body.classroom_id)
                db.add(anchor)
            anchor.chapter_id = position.chapter_id if position.chapter_id is not None else (state.chapter.id if state.chapter else None)
            anchor.map_revision = position.map_revision
            anchor.map_key, anchor.tile_x, anchor.tile_y, anchor.direction = position.map_key, position.tile_x, position.tile_y, position.direction
        position.map_key, position.tile_x, position.tile_y, position.direction = "market_hub", 24, 32, "up"
        position.chapter_id, position.map_revision = None, None
    else:
        if position.map_key not in MARKET_MAPS:
            payload = world_payload(db, user, body.classroom_id, state=state)
            return {"player": payload["player"], "world": payload, "market": payload["market"],
                    "current_chapter_id": payload["current_chapter_id"], "relocated": payload["relocated"]}
        if body.chapter_id is not None:
            target = next((ch for ch in state.released if ch.id == body.chapter_id), None)
            if target is None:
                raise HTTPException(404, "目标章节不存在或尚未开放")
            if target.id not in state.unlocked and target.id != state.override:
                blocker = state.blockers.get(target.id)
                if blocker is not None:
                    raise HTTPException(422, f"请先完成第 {blocker.order_index} 章「{blocker.title}」的全部必做任务，再进入此章")
                raise HTTPException(422, "请先完成前置章节必做任务，再进入此章")
            land(position, target, geometry(target)["shrine_landing"])
            if state.override is not None and target.id != state.override:
                set_stage_override(db, user.id, body.classroom_id, None)
        else:
            target = next((ch for ch in state.released if anchor and ch.id == anchor.chapter_id and ch.id in state.unlocked), None)
            if target is None:
                target = state.released[0] if state.released else None
                land(position, target, geometry(target)["shrine_landing"])
            elif anchor.map_key == "town_hub" and (
                (anchor.map_revision is not None and anchor.map_revision != target.map_revision)
                or not outdoor_reachable(target, anchor.tile_x, anchor.tile_y)
            ):
                land(position, target, geometry(target)["shrine_landing"])
            else:
                position.chapter_id, position.map_revision = target.id, target.map_revision
                position.map_key, position.tile_x, position.tile_y, position.direction = anchor.map_key, anchor.tile_x, anchor.tile_y, anchor.direction
        state.chapter = target
        if not state.demo_pass and state.pending and (not target or target.id != state.pending["chapter_id"]):
            state.chapter = next(ch for ch in state.released if ch.id == state.pending["chapter_id"])
            state.relocate()
            relocated_reason = "assessment_amended"
    payload = world_payload(db, user, body.classroom_id, state=state, relocated_reason=relocated_reason)
    return {"player": payload["player"], "world": payload, "market": payload["market"],
            "current_chapter_id": payload["current_chapter_id"], "relocated": payload["relocated"]}
