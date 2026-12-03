"""Chapter map allocation, server-validated geometry and outdoor positioning."""

import base64
import hashlib
import json
import math
from collections import deque
from copy import deepcopy
from functools import lru_cache
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.config import ROOT
from app.models import Chapter
from app.teaching.world.rules import reachable_cells
from app.world_config import load_world_config, validate_point

CORE_BUILDINGS = ("mayor_hall", "library", "workshop", "arena")
MAP_FIELDS = ("map_mode", "map_config", "map_compiled")
Direction = Literal["up", "down", "left", "right"]
SCALE_POOLS: dict[str, tuple[tuple[int, int], ...]] = {
    "compact": ((44, 34), (46, 36), (48, 36), (48, 38)),
    "standard": ((54, 42), (56, 44), (58, 44), (58, 46)),
    "expansive": ((64, 50), (66, 50), (68, 52), (72, 54)),
}


@lru_cache(maxsize=1)
def presets():
    return json.loads((ROOT / "shared/world/chapter_map_presets.json").read_text(encoding="utf-8"))


def default_chapter_map(course_instance_id, order_index, stable_id, *, has_fixed_hub):
    if not has_fixed_hub and order_index == 1:
        return "fixed_hub", None, None
    catalog = presets()
    themes = catalog["theme_order"]
    options = catalog["presets_by_theme"][themes[(max(2, order_index) - 2) % len(themes)]]
    digest = hashlib.sha256(f"{course_instance_id}:{stable_id}:{order_index}".encode()).digest()
    preset = options[int.from_bytes(digest, "big") % len(options)]
    return "procedural", deepcopy(preset["map_config"]), deepcopy(preset["map_compiled"])


def assign_new_map(db, chapter):
    has_hub = db.scalar(select(Chapter.id).where(
        Chapter.course_instance_id == chapter.course_instance_id, Chapter.map_mode == "fixed_hub",
        Chapter.deleted_at.is_(None)).limit(1)) is not None
    chapter.map_mode, chapter.map_config, chapter.map_compiled = default_chapter_map(
        chapter.course_instance_id, chapter.order_index, chapter.stable_id, has_fixed_hub=has_hub)
    chapter.map_revision = 1


def reconcile_course_first_chapter_map(db, course_instance_id):
    """Ensure the earliest active chapter of a course is fixed_hub and all subsequent chapters are procedural."""
    chapters = list(
        db.scalars(
            select(Chapter)
            .where(Chapter.course_instance_id == course_instance_id, Chapter.deleted_at.is_(None))
            .order_by(Chapter.order_index, Chapter.id)
        )
    )
    if not chapters:
        return
    first = chapters[0]
    if first.map_mode != "fixed_hub" or first.map_config is not None or first.map_compiled is not None:
        was_persisted = first.map_revision is not None and first.map_mode == "procedural" and first.map_compiled is not None
        first.map_mode = "fixed_hub"
        first.map_config = None
        first.map_compiled = None
        first.map_revision = (first.map_revision or 1) + (1 if was_persisted else 0)
    for idx, ch in enumerate(chapters[1:], start=2):
        if ch.map_mode != "procedural" or not ch.map_config or not ch.map_compiled:
            was_fixed = ch.map_mode == "fixed_hub"
            _, ch.map_config, ch.map_compiled = default_chapter_map(
                course_instance_id, max(2, ch.order_index or idx), ch.stable_id or ch.id, has_fixed_hub=True
            )
            ch.map_mode = "procedural"
            ch.map_revision = (ch.map_revision or 1) + (1 if was_fixed else 0)


class MapObject(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class MapConfig(MapObject):
    theme: Literal["spring_academy", "cascade_foothills", "water_boardwalk", "pastoral_harvest", "starlit_woods"]
    scale_mode: Literal["auto", "compact", "standard", "expansive"]
    seed: str = Field(min_length=1, max_length=64)


class Anchor(MapObject):
    x: int
    y: int


class Bounds(Anchor):
    width: int
    height: int


class Landing(MapObject):
    tile_x: int
    tile_y: int
    direction: Direction


class StagePoint(Landing):
    spawn_x: int
    spawn_y: int


class Gate(StagePoint):
    edge: Literal["north", "south", "east", "west"]
    interact_x: int | None = None
    interact_y: int | None = None


class Shrine(StagePoint):
    interact_x: int
    interact_y: int


class Stages(MapObject):
    entry: Gate
    exit: Gate
    teleport_shrine: Shrine


class Building(MapObject):
    id: str = Field(min_length=1, max_length=64)
    object_name: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=80)
    purpose: str = Field(max_length=200)
    core: bool
    anchor: Anchor
    portal_id: str | None = Field(default=None, max_length=64)


class CompiledMap(MapObject):
    schema_version: int = Field(ge=1, le=1)
    width: int = Field(ge=40, le=80)
    height: int = Field(ge=30, le=60)
    walk_bounds: Bounds
    render_bounds: Bounds
    spawn: Landing
    shrine_landing: Landing
    exit_return_landing: Landing
    stage_points: Stages
    buildings: list[Building] = Field(min_length=4, max_length=24)
    blocked_b64: str = Field(max_length=800)


def _imul32(a: int, b: int) -> int:
    return ((a & 0xFFFFFFFF) * (b & 0xFFFFFFFF)) & 0xFFFFFFFF


def _hash_seed(text: str) -> int:
    raw = text.encode("utf-16-le")
    h = 0x811C9DC5
    for idx in range(0, len(raw), 2):
        h ^= int.from_bytes(raw[idx : idx + 2], "little")
        h = _imul32(h, 0x01000193)
    return h & 0xFFFFFFFF


def _mix_seed(base: int, salt: int) -> int:
    z = (base + _imul32(salt + 1, 0x9E3779B9)) & 0xFFFFFFFF
    z = _imul32(z ^ (z >> 16), 0x85EBCA6B)
    z = _imul32(z ^ (z >> 13), 0xC2B2AE35)
    return (z ^ (z >> 16)) & 0xFFFFFFFF


def _mulberry32(seed: int):
    a = seed & 0xFFFFFFFF

    def rng() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = a
        t = _imul32(t ^ (t >> 15), t | 1)
        t = (t ^ (t + _imul32(t ^ (t >> 7), t | 61))) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return rng


def _js_round(value: float) -> int:
    return math.floor(value + 0.5)


def _clamp(value: int, lo: int, hi: int) -> int:
    return max(lo, min(hi, value))


def _matches_generator_skeleton(config: MapConfig, m: CompiledMap) -> bool:
    """Verify compiled geometry matches one of the 36 deterministic sub-seed skeletons of config."""
    theme = config.theme
    scale_mode = config.scale_mode
    base_seed = _hash_seed(f"{theme}|{scale_mode}|{config.seed}")
    has_north_cliff = theme == "cascade_foothills"
    north_safe_y = 9 if has_north_cliff else 4

    for attempt in range(36):
        sub_seed = base_seed if attempt == 0 else _mix_seed(base_seed, attempt)
        rand = _mulberry32(sub_seed)

        def rand_int(lo: int, hi: int, _r=rand) -> int:
            return lo + math.floor(_r() * (hi - lo + 1))

        def pick(arr, _r=rand):
            return arr[math.floor(_r() * len(arr))]

        bucket = scale_mode if scale_mode in SCALE_POOLS else pick(("compact", "standard", "standard", "expansive"))
        w, h = pick(SCALE_POOLS[bucket])
        if (w, h) != (m.width, m.height):
            continue

        if theme == "water_boardwalk":
            water_sub = ("archipelago" if rand() < 0.5 else "grand_canal") if h <= 38 else ("archipelago" if rand() < 0.54 else "canals")
        else:
            water_sub = "pond"

        prx = (4 if w >= 62 else 3) if theme == "starlit_woods" else (5 if w >= 62 else 4 if w >= 52 else 3)
        pry = (3 if h >= 42 else 2) if theme == "spring_academy" else (3 if h >= 46 else 2)
        starlit_east = rand() < 0.5
        pcx = _clamp(_js_round(w * 0.5) + rand_int(-1, 1), 17, w - 18)
        if theme == "water_boardwalk" and water_sub == "canals":
            pcy = _clamp(_js_round(h * 0.42) + rand_int(-1, 1), 13, h - 19)
        elif theme == "water_boardwalk" and water_sub == "grand_canal":
            pcx = _clamp(_js_round(w * 0.56) + rand_int(-1, 1), 21, w - 15)
            pcy = _clamp(_js_round(h * 0.50) + rand_int(-1, 1), 14, h - 13)
        elif theme == "water_boardwalk" and water_sub == "archipelago":
            pcy = _clamp(_js_round(h * 0.50) + rand_int(-1, 0), 15, h - 16)
        elif has_north_cliff:
            pcy = _clamp(_js_round(h * 0.57) + rand_int(-1, 1), 19, h - 13)
        elif theme == "spring_academy":
            pcx = _clamp(_js_round(w * 0.50) + rand_int(-1, 1), 17, w - 18)
            pcy = _clamp(_js_round(h * 0.39) + rand_int(-1, 1), 12, h - 18)
        elif theme == "starlit_woods":
            pcx = _clamp(_js_round(w * (0.60 if starlit_east else 0.40)) + rand_int(-1, 1), 16, w - 17)
            pcy = _clamp(_js_round(h * (0.42 if rand() < 0.5 else 0.58)), 14, h - 14)
        elif theme == "pastoral_harvest":
            pcx = _clamp(_js_round(w * (0.45 if rand() < 0.5 else 0.55)) + rand_int(-1, 1), 17, w - 18)
            pcy = _clamp(_js_round(h * 0.49) + rand_int(-2, 2), 14, h - 14)
        else:
            pcy = _clamp(_js_round(h * 0.50) + rand_int(-2, 2), 14, h - 13)

        plaza_x1, plaza_y0, plaza_y1 = pcx + prx, pcy - pry, pcy + pry
        entry_edge = "south" if (has_north_cliff or water_sub == "archipelago") else ("south" if rand() < 0.72 else "west")
        if entry_edge == "south":
            gx = _clamp(pcx + rand_int(-3, 3), 12, w - 13)
            entry_tuple = ("south", gx, h - 2, gx, h - 5, "up")
        else:
            max_west_y = plaza_y1 if water_sub == "canals" else h - 9
            gy = _clamp(pcy + rand_int(-3, 2), north_safe_y + 5, max(north_safe_y + 5, max_west_y))
            entry_tuple = ("west", 1, gy, 4, gy, "right")

        exit_edge = "north" if (not has_north_cliff and water_sub != "archipelago" and rand() < 0.22) else "east"
        if exit_edge == "east":
            max_east_y = plaza_y1 if water_sub == "canals" else h - 10
            ey = _clamp(pcy + rand_int(-4, 3), north_safe_y + 5, max(north_safe_y + 5, max_east_y))
            exit_tuple = ("east", w - 2, ey, w - 5, ey, "left")
        else:
            ex = _clamp(pcx + rand_int(-4, 4), 13, w - 14)
            exit_tuple = ("north", ex, 1, ex, 4, "down")

        shrine_x, shrine_y = plaza_x1 - 1, plaza_y0 + 1
        shrine_spawn_y = min(plaza_y1, shrine_y + 2)
        en = m.stage_points.entry
        ex_g = m.stage_points.exit
        sh = m.stage_points.teleport_shrine
        if (
            (en.edge, en.tile_x, en.tile_y, en.spawn_x, en.spawn_y, en.direction) == entry_tuple
            and (ex_g.edge, ex_g.tile_x, ex_g.tile_y, ex_g.spawn_x, ex_g.spawn_y, ex_g.direction) == exit_tuple
            and (sh.tile_x, sh.tile_y, sh.interact_x, sh.interact_y, sh.spawn_x, sh.spawn_y)
            == (shrine_x, shrine_y, shrine_x, shrine_y + 1, shrine_x, shrine_spawn_y)
            and (m.spawn.tile_x, m.spawn.tile_y, m.spawn.direction) == entry_tuple[3:]
            and (m.shrine_landing.tile_x, m.shrine_landing.tile_y) == (shrine_x, shrine_spawn_y)
            and (m.exit_return_landing.tile_x, m.exit_return_landing.tile_y, m.exit_return_landing.direction) == exit_tuple[3:]
        ):
            return True
    return False


@lru_cache(maxsize=32)
def _connected(width, height, bitmap, spawn_x, spawn_y):
    if len(bitmap) != 4 * (((width * height + 7) // 8 + 2) // 3):
        raise ValueError("地图阻挡位图长度无效")
    raw = base64.b64decode(bitmap, validate=True)
    if len(raw) != (width * height + 7) // 8:
        raise ValueError("地图阻挡位图长度无效")
    seen = set()
    queue = deque([(spawn_x, spawn_y)])
    while queue:
        x, y = queue.popleft()
        if not (0 <= x < width and 0 <= y < height) or (x, y) in seen:
            continue
        idx = y * width + x
        if raw[idx >> 3] & (1 << (idx & 7)):
            continue
        seen.add((x, y))
        queue.extend(((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)))
    return frozenset(seen)


def validate_chapter_map_submission(map_config: dict, map_compiled: dict):
    if not isinstance(map_compiled, dict) or len(json.dumps(map_compiled, ensure_ascii=False)) > 16384:
        raise ValueError("预编译地图体积超出限制")
    config = MapConfig.model_validate(map_config)
    if not config.seed.strip():
        raise ValueError("地图种子不能为空白")
    m = CompiledMap.model_validate(map_compiled)
    w, h = m.width, m.height
    if m.walk_bounds != Bounds(x=0, y=0, width=w, height=h):
        raise ValueError("可行走边界与地图尺寸不一致")
    r = m.render_bounds
    if not (-32 <= r.x <= 0 and -32 <= r.y <= 0 and r.x + r.width >= w and r.y + r.height >= h and r.width <= w + 64 and r.height <= h + 64):
        raise ValueError("渲染边界必须覆盖逻辑地图且不超过允许外扩")
    if not _matches_generator_skeleton(config, m):
        raise ValueError("预编译地图与当前地图配置不一致")
    connected = _connected(w, h, m.blocked_b64, m.spawn.tile_x, m.spawn.tile_y)
    required = [(p.tile_x, p.tile_y) for p in (m.spawn, m.shrine_landing, m.exit_return_landing)]
    for stage in (m.stage_points.entry, m.stage_points.exit, m.stage_points.teleport_shrine):
        x, y = stage.tile_x, stage.tile_y
        if not (0 <= x < w and 0 <= y < h):
            raise ValueError("章节交互点超出地图边界")
        if not any((x + dx, y + dy) in connected for dx in range(-2, 3)
                   for dy in range(-2 + abs(dx), 3 - abs(dx))):
            raise ValueError("章节交互点附近没有可达格")
        if stage is m.stage_points.exit and stage.interact_x is None and stage.interact_y is None:
            required.append((x, y))
        required.append((stage.spawn_x, stage.spawn_y))
        if stage.interact_x is not None or stage.interact_y is not None:
            required.append((stage.interact_x, stage.interact_y))
    ids = {b.id for b in m.buildings}
    if len(ids) != len(m.buildings) or not ids.issuperset(CORE_BUILDINGS):
        raise ValueError("地图缺少核心场馆或建筑标识重复")
    for building in m.buildings:
        core = building.id in CORE_BUILDINGS
        if building.core != core or building.portal_id != (f"{building.id}_door" if core else None):
            raise ValueError("场馆入口不匹配")
        required.append((building.anchor.x, building.anchor.y))
    if any(point not in connected for point in required):
        raise ValueError("地图落点、交互点或建筑入口无法从出生点到达")


@lru_cache(maxsize=1)
def _classic_geometry():
    config = load_world_config()
    area = config["maps"]["town_hub"]
    interactions = config["interactions"]
    shrine = {"tile_x": 32, "tile_y": 23, "direction": "down"}
    exit_return = {"tile_x": 52, "tile_y": 27, "direction": "left"}
    spawn = config["default_spawn"]
    stages = {name: {**interactions[marker], "spawn_x": landing["tile_x"], "spawn_y": landing["tile_y"]}
              for name, marker, landing in (("entry", "chapter_entry", spawn), ("exit", "chapter_exit", exit_return),
                                            ("teleport_shrine", "teleport_shrine", shrine))}
    return {**area, "spawn": spawn, "shrine_landing": shrine, "exit_return_landing": exit_return, "stage_points": stages}


def geometry(chapter):
    if chapter and chapter.map_mode == "procedural" and chapter.map_compiled:
        return chapter.map_compiled
    return _classic_geometry()


def outdoor_reachable(chapter, x, y):
    m = geometry(chapter)
    if "blocked_b64" not in m:
        try:
            validate_point("town_hub", x, y)
        except ValueError:
            return False
        return (x, y) in reachable_cells("town_hub")
    spawn = m["spawn"]
    return (x, y) in _connected(m["width"], m["height"], m["blocked_b64"], spawn["tile_x"], spawn["tile_y"])


def map_summary(chapter):
    return {"map_mode": chapter.map_mode if chapter and chapter.map_compiled else "fixed_hub",
            "map_config": chapter.map_config if chapter else None,
            "map_revision": chapter.map_revision if chapter else 1}


def land(position, chapter, point):
    position.map_key = "town_hub"
    position.tile_x, position.tile_y, position.direction = point["tile_x"], point["tile_y"], point["direction"]
    position.chapter_id = chapter.id if chapter else None
    position.map_revision = chapter.map_revision if chapter else 1
