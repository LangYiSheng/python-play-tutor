"""Fixed town available to every enrolled learner, independently of authored content."""
from sqlalchemy import select

from app.chapter_tasks.service import chapter_state, open_chapters
from app.characters import presentation, world_character
from app.config import dev_tools_enabled
from app.course_content.access import authorize_classroom
from app.models import PlayerPosition, TownPreviewStudent, WorldFlag
from app.platform_roles import roles
from app.world_config import load_world_config


def _dev_override_chapter_id(db, user, classroom_id, open_ids: set[int]) -> int | None:
    if not dev_tools_enabled() and db.get(TownPreviewStudent, user.id) is None:
        return None
    keys = list(
        db.scalars(
            select(WorldFlag.key).where(
                WorldFlag.user_id == user.id,
                WorldFlag.classroom_id == classroom_id,
                WorldFlag.key.like("dev_stage_override:%"),
            )
        )
    )
    for key in keys:
        raw = key.split(":", 1)[1]
        if raw.isdigit() and int(raw) in open_ids:
            return int(raw)
    return None


def chapter_unlock_status(db, user, room, chapters):
    """Return unlocked chapter IDs in order and the first incomplete prerequisite per locked chapter."""
    unlocked_ids: list[int] = []
    blockers = {}
    blocker = None
    for chapter in chapters:
        if blocker is None:
            unlocked_ids.append(chapter.id)
            state = chapter_state(db, user, room, chapter)
            if any(task["required"] and not task["completed"] for task in state["tasks"]):
                blocker = chapter
        else:
            blockers[chapter.id] = blocker
    return unlocked_ids, blockers


def resolve_player_chapter(chapters, position, unlocked_ids=None):
    open_ids = {c.id for c in chapters}
    allowed = set(unlocked_ids) if unlocked_ids is not None else open_ids
    if position and position.chapter_id in allowed:
        return position.chapter_id
    if unlocked_ids:
        if position and position.chapter_id is not None:
            return unlocked_ids[-1]
        return unlocked_ids[0]
    return chapters[0].id if chapters else None


def world_payload(db, user, classroom_id):
    room = authorize_classroom(db, user, classroom_id)
    config = load_world_config()
    position = db.get(PlayerPosition, (user.id, classroom_id))
    player = ({k: getattr(position, k) for k in ("map_key", "tile_x", "tile_y", "direction")}
              if position else dict(config["default_spawn"]))
    chapters = open_chapters(db, room)
    open_ids = {c.id for c in chapters}
    unlocked_ids, _ = chapter_unlock_status(db, user, room, chapters)
    override_id = _dev_override_chapter_id(db, user, classroom_id, open_ids)
    allowed_ids = (
        [*unlocked_ids, override_id]
        if override_id is not None and override_id not in unlocked_ids
        else unlocked_ids
    )
    current_chapter_id = resolve_player_chapter(chapters, position, allowed_ids)
    fixed = roles(db)
    buildings = {p["building_id"]: {"enabled": True, "unlocked": True, "can_enter": True, "blocked_message": ""}
                 for p in config["portals"] if p.get("building_id")}
    return {"story_available": False, "player": player, "current_chapter_id": current_chapter_id,
            "unlocked_chapter_ids": unlocked_ids,
            "npcs": [world_character(db, classroom_id, n) for n in fixed],
            "default_role": presentation(db, classroom_id, next(n for n in fixed if n.key == "librarian")),
            "quests": [], "flags": [], "building_access": buildings, "building_unlock": list(buildings),
            "interactions": [], "chapters": [{"id": c.id, "title": c.title, "available": True, "order_index": c.order_index}
                                             for c in chapters]}
