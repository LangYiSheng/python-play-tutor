"""Fixed town available to every enrolled learner, independently of authored content."""
from dataclasses import dataclass
from functools import cached_property

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.chapter_maps import geometry, land, map_summary, outdoor_reachable
from app.db_locks import lock_learner
from app.chapter_tasks.override import demo_pass_enabled, dev_override_chapter_id, is_preview_student
from app.chapter_tasks.override import set_stage_override as set_stage_override
from app.chapter_tasks.service import open_chapters, pending_amendment
from app.characters import presentation, world_character
from app.course_content.access import authorize_classroom
from app.models import Chapter, ChapterProgressState, Classroom, PlayerPosition, User
from app.market.catalog import LOCK_MESSAGE, MARKET_MAPS
from app.market.service import market_state, market_unlocked
from app.platform_roles import roles
from app.world_config import load_world_config

_dev_override_chapter_id = dev_override_chapter_id


def chapter_unlock_status(db, user, room, chapters):
    from app.chapter_tasks.stars import chapter_unlock_status as unlock
    return unlock(db, user.id, room, chapters)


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
            return [c.id for c in self.released], {}
        return chapter_unlock_status(self.db, self.user, self.room, self.released)

    @property
    def unlocked(self):
        return self.progression[0]

    @cached_property
    def pending(self):
        return pending_amendment(self.db, self.user.id, self.room, self.unlocked)

    @property
    def blockers(self):
        return self.progression[1]

    @cached_property
    def chapter(self):
        saved = self.position.chapter_id if self.position else None
        first = self.released[0] if self.released else None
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
        first = self.released[0] if self.released else None
        if saved is None or (first and saved == first.id):
            return first
        for chapter in self.released:
            if chapter.id == saved:
                return chapter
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
        if p and p.map_key in MARKET_MAPS:
            return None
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
    override = dev_override_chapter_id(db, user, room.id, open_ids, is_preview=is_preview)
    return ChapterWorld(db, user, room, released, chapters, position, override, demo_pass)


def world_payload(db, user, classroom_id, *, state=None, relocated_reason=None, commit=True,
                  sync_progress=True, sync_coins=True):
    if state is None:
        state = load_chapter_world(db, user, classroom_id)
        pending = state.pending
        if pending and not state.demo_pass and (not state.position or state.position.chapter_id != pending["chapter_id"]):
            state.chapter = next(c for c in state.released if c.id == pending["chapter_id"])
            relocated_reason = "assessment_amended"
        elif state.position and state.position.map_key in MARKET_MAPS and not market_unlocked(state):
            relocated_reason = "chapter_changed"
        else:
            relocated_reason = state.outdoor_change()
        if relocated_reason:
            state.relocate()
        elif state.position and state.position.map_key == "town_hub":
            state.position.map_revision = state.revision
            state.position.chapter_id = state.chapter.id if state.chapter else None
    elif state.position and state.position.map_key in MARKET_MAPS:
        if not state.demo_pass and state.pending:
            state.chapter = next(c for c in state.released if c.id == state.pending["chapter_id"])
            state.relocate()
            relocated_reason = "assessment_amended"
        elif not market_unlocked(state):
            state.relocate()
            relocated_reason = "chapter_changed"
    config = load_world_config()
    chapter = None if state.position and state.position.map_key in MARKET_MAPS else state.chapter
    current_chapter_id = chapter.id if chapter else None
    fixed = roles(db)
    m_unlocked = market_unlocked(state)
    buildings = {}
    for p in config["portals"]:
        bid = p.get("building_id")
        if not bid:
            continue
        if p["to"]["map_key"] in MARKET_MAPS:
            buildings[bid] = {
                "enabled": True,
                "unlocked": m_unlocked,
                "can_enter": m_unlocked,
                "blocked_message": "" if m_unlocked else LOCK_MESSAGE,
            }
        else:
            buildings[bid] = {"enabled": True, "unlocked": True, "can_enter": True, "blocked_message": ""}
    result = {"demo_pass": state.demo_pass, "pending_amendment": state.pending, "relocated_reason": relocated_reason, "story_available": False, "relocated": bool(relocated_reason), "player": state.player(), "current_chapter_id": current_chapter_id,
              "unlocked_chapter_ids": state.unlocked,
              "chapter_map": {"chapter_id": current_chapter_id, **map_summary(chapter),
                              "map_compiled": chapter.map_compiled if chapter else None, "relocated_reason": relocated_reason},
              "npcs": [world_character(db, classroom_id, n) for n in fixed],
              "default_role": presentation(db, classroom_id, next(n for n in fixed if n.key == "librarian")),
              "quests": [], "flags": [], "building_access": buildings, "building_unlock": list(buildings),
              "interactions": [], "chapters": [{"id": c.id, "title": c.title, "available": True, "order_index": c.order_index,
                                                **map_summary(c)} for c in state.chapters]}
    if user.role == "student" and not state.demo_pass and state.unlocked:
        from app.chapter_tasks.stars import sync_chapter_progress_state
        unlocked_set = set(state.unlocked)
        persisted_cleared = set(
            db.scalars(
                select(ChapterProgressState.chapter_id).where(
                    ChapterProgressState.user_id == user.id,
                    ChapterProgressState.classroom_id == state.room.id,
                    ChapterProgressState.chapter_id.in_(state.unlocked),
                    ChapterProgressState.chapter_cleared_at.is_not(None),
                )
            )
        )
        for idx, unlocked in enumerate(state.released):
            if unlocked.id not in unlocked_set or unlocked.id in persisted_cleared:
                continue
            unlocks_next = idx + 1 < len(state.released) and state.released[idx + 1].id in unlocked_set
            if sync_progress or unlocks_next:
                sync_chapter_progress_state(db, user.id, state.room, unlocked, authorized=True)
    result.update(market_state(state, include_catalog=False, sync_coins=sync_coins))
    if commit:
        db.commit()
    return result
