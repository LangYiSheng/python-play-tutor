"""Fixed town available to every enrolled learner, independently of authored content."""
from dataclasses import dataclass
from functools import cached_property

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.chapter_maps import geometry, land, map_summary, outdoor_reachable
from app.practice_sessions import lock_learner
from app.chapter_tasks.service import chapters_state_batch, open_chapters
from app.characters import presentation, world_character
from app.config import dev_tools_enabled
from app.course_content.access import authorize_classroom
from app.models import Chapter, Classroom, PlayerPosition, TownPreviewStudent, User, WorldFlag
from app.platform_roles import roles
from app.world_config import load_world_config

UNLOCK_BATCH_SIZE = 4


def preview_session_hash(user):
    return getattr(user, "_preview_teacher_token_hash", None)


def is_preview_student(db, user, classroom_id):
    if hasattr(user, "_preview_classroom_id"):
        return user._preview_classroom_id == classroom_id
    preview = db.get(TownPreviewStudent, user.id)
    return preview is not None and preview.classroom_id == classroom_id


def demo_pass_enabled(db, user, classroom_id, *, is_preview=None):
    teacher_hash = preview_session_hash(user)
    if is_preview is None:
        is_preview = is_preview_student(db, user, classroom_id)
    if not teacher_hash or not is_preview:
        return False
    return db.get(WorldFlag, (user.id, classroom_id, f"dev_demo_pass:{teacher_hash[:32]}")) is not None


def set_demo_pass(db, user, classroom_id, enabled):
    key = f"dev_demo_pass:{preview_session_hash(user)[:32]}"
    row = db.get(WorldFlag, (user.id, classroom_id, key))
    if enabled and row is None:
        db.add(WorldFlag(user_id=user.id, classroom_id=classroom_id, key=key))
    elif not enabled and row is not None:
        db.delete(row)


def set_stage_override(db, user_id, classroom_id, chapter_id):
    db.execute(delete(WorldFlag).where(WorldFlag.user_id == user_id, WorldFlag.classroom_id == classroom_id,
                                       WorldFlag.key.like("dev_stage_override:%")))
    if chapter_id is not None:
        db.add(WorldFlag(user_id=user_id, classroom_id=classroom_id, key=f"dev_stage_override:{chapter_id}"))


def dev_override_chapter_id(db, user, classroom_id, open_ids: set[int] | None, *, is_preview: bool | None = None) -> int | None:
    if is_preview is None:
        is_preview = is_preview_student(db, user, classroom_id)
    if not dev_tools_enabled() and not is_preview:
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
        if raw.isdigit() and (open_ids is None or int(raw) in open_ids):
            return int(raw)
    return None


_dev_override_chapter_id = dev_override_chapter_id


def chapter_unlock_status(db, user, room, chapters):
    """Return unlocked chapter IDs in order and the first incomplete prerequisite per locked chapter."""
    unlocked_ids: list[int] = []
    blockers = {}
    blocker = None
    chapters_list = list(chapters)
    for start in range(0, len(chapters_list), UNLOCK_BATCH_SIZE):
        chunk = chapters_list[start : start + UNLOCK_BATCH_SIZE]
        if blocker is not None:
            for chapter in chunk:
                blockers[chapter.id] = blocker
            continue
        states = chapters_state_batch(db, user, room, chunk)
        for chapter, state in zip(chunk, states, strict=True):
            if blocker is None:
                unlocked_ids.append(chapter.id)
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


@dataclass
class ChapterWorld:
    db: Session
    user: User
    room: Classroom
    released: list[Chapter]
    chapters: list[Chapter]
    position: PlayerPosition | None
    override: int | None
    demo_pass: bool = False

    @cached_property
    def progression(self):
        if self.demo_pass:
            return [c.id for c in self.chapters], {}
        return chapter_unlock_status(self.db, self.user, self.room, self.released)

    @property
    def unlocked(self):
        return self.progression[0]

    @property
    def blockers(self):
        return self.progression[1]

    @cached_property
    def chapter(self):
        saved = self.position.chapter_id if self.position else None
        first = self.released[0] if self.released else (self.chapters[0] if self.demo_pass and self.chapters else None)
        if saved is None or (first and saved == first.id):
            return first
        if saved == self.override:
            return next((c for c in self.chapters if c.id == saved), first)
        allowed = list(self.unlocked)
        if self.override is not None and self.override not in allowed:
            allowed.append(self.override)
        active_id = resolve_player_chapter(self.chapters, self.position, allowed)
        return next((c for c in self.chapters if c.id == active_id), None)

    @property
    def fast_chapter(self):
        """Resolve active chapter for position saves without task progression queries when saved chapter is still valid."""
        saved = self.position.chapter_id if self.position else None
        first = self.released[0] if self.released else (self.chapters[0] if self.demo_pass and self.chapters else None)
        if saved is None or (first and saved == first.id):
            return first
        if saved == self.override:
            return next((c for c in self.chapters if c.id == saved), None)
        if self.demo_pass and any(c.id == saved for c in self.chapters):
            return next(c for c in self.chapters if c.id == saved)
        if any(c.id == saved for c in self.released):
            return next(c for c in self.released if c.id == saved)
        return self.chapter

    @property
    def revision(self):
        return self.chapter.map_revision if self.chapter else 1

    def ensure_position(self):
        if self.position is None:
            self.position = PlayerPosition(user_id=self.user.id, classroom_id=self.room.id)
            land(self.position, self.chapter, geometry(self.chapter)["spawn"])
            self.db.add(self.position)
        return self.position

    def outdoor_change(self, client_revision=None, client_chapter_id=None, *, active_chapter=None):
        p = self.position
        ch = self.chapter if active_chapter is None else active_chapter
        chapter_id = ch.id if ch else None
        rev = ch.map_revision if ch else 1
        if client_chapter_id is not None and client_chapter_id != chapter_id:
            return "chapter_changed"
        if p and p.chapter_id is not None and p.chapter_id != chapter_id:
            return "chapter_changed"
        if p and p.map_key != "town_hub":
            return None
        if client_revision is not None and client_revision != rev:
            return "map_regenerated"
        if p and ((p.map_revision is not None and p.map_revision != rev)
                  or not outdoor_reachable(ch, p.tile_x, p.tile_y)):
            return "map_regenerated"
        return None

    def relocate(self):
        land(self.ensure_position(), self.chapter, geometry(self.chapter)["shrine_landing"])

    def player(self):
        return {**({key: getattr(self.position, key) for key in ("map_key", "tile_x", "tile_y", "direction")}
                   if self.position else {"map_key": "town_hub", **geometry(self.chapter)["spawn"]}),
                "map_revision": self.revision}


def load_chapter_world(db, user, classroom_id):
    room = authorize_classroom(db, user, classroom_id)
    lock_learner(db, user.id)
    position = db.get(PlayerPosition, (user.id, classroom_id), populate_existing=True)
    return resolve_chapter_world(db, user, room, position)


def resolve_chapter_world(db, user, room, position):
    chapters = open_chapters(db, room)
    released = chapters
    open_ids = {c.id for c in chapters}
    is_preview = is_preview_student(db, user, room.id)
    demo_pass = demo_pass_enabled(db, user, room.id, is_preview=is_preview)
    override = dev_override_chapter_id(db, user, room.id, None if is_preview else open_ids, is_preview=is_preview)
    if is_preview and demo_pass:
        chapters = list(
            db.scalars(
                select(Chapter)
                .where(
                    Chapter.course_instance_id == room.course_id,
                    Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
                    Chapter.deleted_at.is_(None),
                )
                .order_by(Chapter.order_index, Chapter.id)
            )
        )
        if override is not None and not any(c.id == override for c in chapters):
            override = None
    elif is_preview and override is not None and override not in open_ids:
        chapter = db.scalar(
            select(Chapter).where(
                Chapter.id == override,
                Chapter.course_instance_id == room.course_id,
                Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
                Chapter.deleted_at.is_(None),
            )
        )
        if chapter:
            chapters = sorted([*chapters, chapter], key=lambda c: (c.order_index, c.id))
        else:
            override = None
    return ChapterWorld(db, user, room, released, chapters, position, override, demo_pass)


def world_payload(db, user, classroom_id, *, state=None, relocated_reason=None, commit=True):
    if state is None:
        state = load_chapter_world(db, user, classroom_id)
        relocated_reason = state.outdoor_change()
        if relocated_reason:
            state.relocate()
        elif state.position and state.position.map_key == "town_hub":
            state.position.map_revision = state.revision
            state.position.chapter_id = state.chapter.id if state.chapter else None
    config = load_world_config()
    chapter = state.chapter
    current_chapter_id = chapter.id if chapter else None
    fixed = roles(db)
    buildings = {p["building_id"]: {"enabled": True, "unlocked": True, "can_enter": True, "blocked_message": ""}
                 for p in config["portals"] if p.get("building_id")}
    released_ids = {c.id for c in state.released}
    result = {"demo_pass": state.demo_pass, "story_available": False, "relocated": bool(relocated_reason), "player": state.player(), "current_chapter_id": current_chapter_id,
              "unlocked_chapter_ids": state.unlocked,
              "chapter_map": {"chapter_id": current_chapter_id, **map_summary(chapter),
                              "map_compiled": chapter.map_compiled if chapter else None, "relocated_reason": relocated_reason},
              "npcs": [world_character(db, classroom_id, n) for n in fixed],
              "default_role": presentation(db, classroom_id, next(n for n in fixed if n.key == "librarian")),
              "quests": [], "flags": [], "building_access": buildings, "building_unlock": list(buildings),
              "interactions": [], "chapters": [{"id": c.id, "title": c.title, "available": True, "order_index": c.order_index,
                                                **({"preview_only": True} if c.id not in released_ids else {}),
                                                **map_summary(c)} for c in state.chapters]}
    if commit:
        db.commit()
    return result
