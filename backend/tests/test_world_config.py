from course_fixtures import create_test_class
import app.teaching.world.rules as teaching_world_rules
from copy import deepcopy

import pytest
from pydantic import ValidationError

from app import world_config

from app.models import PlayerPosition, WorldFlag
from app.teaching.world.contracts import PositionInput
from app.world_config import interaction_points, load_world_config, validate_world_config


def position(client, student, classroom, map_key, x, y):
    return client.put("/api/world/position", json={"classroom_id": classroom["id"], "map_key": map_key, "tile_x": x, "tile_y": y,
                                                  "direction": "down"}, headers=student["headers"])


def transition(client, student, classroom, portal_id):
    return client.post("/api/world/transition", json={"classroom_id": classroom["id"], "portal_id": portal_id}, headers=student["headers"])


def test_canonical_world_and_portal_anchors_have_one_source():
    config = load_world_config()
    assert validate_world_config(config) is config
    town = config["maps"]["town_hub"]
    assert (town["width"], town["height"]) == (56, 44)
    assert config["default_spawn"] == {"map_key": "town_hub", "tile_x": 28, "tile_y": 38, "direction": "up"}
    assert len(town["buildings"]) == 8
    points = interaction_points()
    assert points["library_door"] == ("town_hub", 12, 23)
    assert points["library_exit"] == ("library", 9, 12)
    assert not {"library_shelf", "practice_plaza", "town_square"}.intersection(points)
    assert points["library"] == ("town_hub", 12, 23)
    assert points["cottage_north"] == ("town_hub", 36, 12)
    assert points["teleport_shrine"] == ("town_hub", 32, 22)
    assert points["chapter_entry"] == ("town_hub", 28, 42)
    assert points["chapter_exit"] == ("town_hub", 54, 27)


@pytest.mark.parametrize("mutation", ["dimension", "spawn", "anchor", "portal", "duplicate_portal", "required_flags", "building_portal", "unknown_map",
                                      "building_anchor_conflict", "building_portal_conflict", "extra_map_key", "extra_building_key"])
def test_invalid_world_configuration_is_rejected(mutation):
    config = deepcopy(load_world_config())
    if mutation == "dimension":
        config["maps"]["library"]["width"] = True
    elif mutation == "spawn":
        config["default_spawn"]["tile_x"] = 56
    elif mutation == "anchor":
        config["interactions"]["marker"] = {"label": "测试", "kind": "object", "map_key": "library", "tile_x": 1, "tile_y": 14}
    elif mutation == "portal":
        config["portals"][0]["to"]["tile_x"] = 18
    elif mutation == "duplicate_portal":
        config["portals"].append(deepcopy(config["portals"][0]))
    elif mutation == "required_flags":
        config["portals"][0]["required_flags"] = ["library_unlocked", "library_unlocked"]
    elif mutation == "building_portal":
        config["maps"]["town_hub"]["buildings"][0]["portal_id"] = "missing"
    elif mutation == "unknown_map":
        config["portals"][0]["to"]["map_key"] = "missing"
    elif mutation == "building_anchor_conflict":
        config["interactions"]["library"] = {"map_key": "town_hub", "tile_x": 13, "tile_y": 23, "kind": "building", "label": "Conflict", "building_id": "library"}
    elif mutation == "building_portal_conflict":
        config["portals"][0]["from"]["tile_x"] = 9
    elif mutation == "extra_map_key":
        config["maps"]["town_hub"]["meta"] = "/assets/maps/town_hub_meta.json"
    elif mutation == "extra_building_key":
        config["maps"]["town_hub"]["buildings"][0]["color"] = "#ffffff"
    with pytest.raises(ValueError):
        validate_world_config(config)


def test_position_and_npc_dtos_take_map_names_and_dimensions_from_configuration(monkeypatch):
    config = deepcopy(load_world_config())
    config["maps"]["town_hub"]["width"] = 60
    config["maps"]["town_hub"]["walk_bounds"] = {"x": 0, "y": 0, "width": 60, "height": 40}
    config["maps"]["annex"] = {"label": "Annex", "width": 6, "height": 5, "renderer": "tiled", "asset": "/assets/maps/annex.json", "buildings": []}
    monkeypatch.setattr(world_config, "load_world_config", lambda: config)
    monkeypatch.setattr(teaching_world_rules, "reachable_cells", lambda _: {(5, 4)})
    assert PositionInput(classroom_id=1, map_key="town_hub", tile_x=59, tile_y=39).tile_x == 59
    assert PositionInput(classroom_id=1, map_key="annex", tile_x=5, tile_y=4).map_key == "annex"
    with pytest.raises(ValidationError):
        PositionInput(classroom_id=1, map_key="annex", tile_x=6, tile_y=4)


def test_cross_map_put_cannot_bypass_entrance_and_initial_spawn_is_enforced(client, db, student, classroom):
    assert position(client, student, classroom, "library", 9, 5).status_code == 409
    assert db.get(PlayerPosition, (student["id"], classroom["id"])) is None
    assert transition(client, student, classroom, "library_door").status_code == 422
    assert position(client, student, classroom, "town_hub", 12, 23).status_code == 200
    assert transition(client, student, classroom, "missing").status_code == 404
    assert position(client, student, classroom, "library", 9, 5).status_code == 409
    assert db.get(PlayerPosition, (student["id"], classroom["id"])).map_key == "town_hub"


def test_transition_requires_correct_source_then_uses_exact_configured_spawn(client, db, student, classroom):
    assert transition(client, student, classroom, "library_door").status_code == 422
    assert position(client, student, classroom, "town_hub", 12, 23).status_code == 200
    response = transition(client, student, classroom, "library_door")
    assert response.status_code == 200, response.text
    expected = {"map_key": "library", "tile_x": 9, "tile_y": 11, "direction": "up", "map_revision": 1}
    assert response.json()["player"] == response.json()["world"]["player"] == expected
    assert transition(client, student, classroom, "library_door").status_code == 422
    assert position(client, student, classroom, "library", 18, 4).status_code == 422
    assert position(client, student, classroom, "library", 9, 5).status_code == 200
    assert transition(client, student, classroom, "library_exit").status_code == 422
    assert position(client, student, classroom, "library", 9, 12).status_code == 200
    response = transition(client, student, classroom, "library_exit")
    assert response.status_code == 200 and response.json()["player"]["map_key"] == "town_hub"
    assert (response.json()["player"]["tile_x"], response.json()["player"]["tile_y"]) == (12, 23)
    from sqlalchemy import func, select
    from app.integration_models import AssistantCall

    assert db.scalar(select(func.count()).select_from(AssistantCall)) == 0


def test_historical_library_save_without_old_flag_loads_moves_and_exits_without_reset(client, db, student, classroom):
    saved = PlayerPosition(user_id=student["id"], classroom_id=classroom["id"], map_key="library", tile_x=9, tile_y=5, direction="up")
    db.add(saved)
    db.commit()
    assert not db.get(WorldFlag, (student["id"], classroom["id"], "library_unlocked"))
    response = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"])
    assert response.status_code == 200 and response.json()["player"]["map_key"] == "library"
    assert response.json()["player"]["tile_y"] == 5
    assert position(client, student, classroom, "library", 9, 12).status_code == 200
    assert transition(client, student, classroom, "library_exit").status_code == 200
    assert transition(client, student, classroom, "library_door").status_code == 200


def test_transition_does_not_accept_another_classroom(client, student, teacher, classroom):
    other = create_test_class(client, json={"name": "Other"}, headers=teacher["headers"]).json()
    response = client.post("/api/world/transition", json={"classroom_id": other["id"], "portal_id": "library_door"}, headers=student["headers"])
    assert response.status_code == 403


def test_walk_bounds_exclude_decoration_from_player_and_npc_positions(client, student, classroom, monkeypatch):
    config = deepcopy(load_world_config())
    config["maps"]["town_hub"]["walk_bounds"] = {"x": 1, "y": 1, "width": 48, "height": 38}
    config["maps"]["town_hub"]["render_bounds"] = {"x": -18, "y": -14, "width": 86, "height": 68}
    monkeypatch.setattr(world_config, "load_world_config", lambda: config)
    assert position(client, student, classroom, "town_hub", 0, 10).status_code == 422
    assert position(client, student, classroom, "town_hub", -1, 10).status_code == 422
    assert position(client, student, classroom, "town_hub", 1, 10).status_code == 200


@pytest.mark.parametrize("invalid", ["empty", "duplicate", "too_many", "unknown_map", "mixed"])
def test_multi_point_interactions_reject_unbounded_duplicate_or_invalid_geometry(invalid):
    config = deepcopy(load_world_config())
    shelf = config["interactions"]["marker"] = {"kind": "object", "label": "测试", "points": [{"map_key": "library", "tile_x": 1, "tile_y": 1}]}
    if invalid == "empty":
        shelf["points"] = []
    elif invalid == "duplicate":
        shelf["points"].append(deepcopy(shelf["points"][0]))
    elif invalid == "too_many":
        shelf["points"] = [deepcopy(shelf["points"][0]) for _ in range(65)]
    elif invalid == "unknown_map":
        shelf["points"][0]["map_key"] = "missing"
    elif invalid == "mixed":
        shelf["map_key"] = "library"
    with pytest.raises(ValueError):
        validate_world_config(config)


def test_chapter_travel_gating_teleports_and_persistence(client, db, student, teacher, classroom):
    from app.models import Chapter, ChapterRelease, MaterialChapter, Activity

    def travel(mode, target_chapter_id=None):
        body = {"classroom_id": classroom["id"], "mode": mode}
        if target_chapter_id is not None:
            body["target_chapter_id"] = target_chapter_id
        return client.post("/api/world/chapter-travel", json=body, headers=student["headers"])

    # Ensure two open chapters plus one unpublished chapter in this classroom
    chapters = db.query(Chapter).filter(Chapter.course_instance_id == classroom["course_id"]).order_by(Chapter.order_index).all()
    assert len(chapters) >= 2
    ch1, ch2 = chapters[0], chapters[1]
    rel2 = db.get(ChapterRelease, (classroom["id"], ch2.id))
    if rel2:
        rel2.status = "published"
        rel2.opens_at = None
    else:
        db.add(ChapterRelease(classroom_id=classroom["id"], chapter_id=ch2.id, status="published"))
    ch3 = Chapter(course_instance_id=classroom["course_id"], title="未开放测试章", order_index=999)
    db.add(ch3)
    db.commit()

    world = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert world["current_chapter_id"] == ch1.id
    assert world["unlocked_chapter_ids"] == [ch1.id]

    # Cannot walk through next_chapter exit or teleport into ch2 before completing ch1 required tasks
    assert travel("next_chapter", ch2.id).status_code == 422
    assert position(client, student, classroom, "town_hub", 54, 27).status_code == 200
    blocked = travel("next_chapter", ch2.id)
    assert blocked.status_code == 422 and "必做任务" in blocked.json()["detail"]

    assert travel("map_teleport", ch3.id).status_code == 403
    blocked_map = travel("map_teleport", ch2.id)
    assert blocked_map.status_code == 422 and "必做任务" in blocked_map.json()["detail"]
    assert position(client, student, classroom, "town_hub", 32, 23).status_code == 200
    blocked_statue = travel("statue", ch2.id)
    assert blocked_statue.status_code == 422 and "必做任务" in blocked_statue.json()["detail"]

    # If saved position points to a locked chapter, /api/world falls back to the highest unlocked chapter
    saved = db.get(PlayerPosition, (student["id"], classroom["id"]))
    saved.chapter_id = ch2.id
    db.commit()
    fallback_world = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert fallback_world["current_chapter_id"] == ch1.id
    assert fallback_world["unlocked_chapter_ids"] == [ch1.id]

    # Mark all required ch1 items optional so ch1 has zero pending required tasks, unlocking ch2!
    for link in db.query(MaterialChapter).filter(MaterialChapter.chapter_id == ch1.id).all():
        link.required = False
    for act in db.query(Activity).filter(Activity.chapter_id == ch1.id).all():
        act.content = {**(act.content or {}), "published": False}
    db.commit()

    unlocked_world = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert unlocked_world["unlocked_chapter_ids"] == [ch1.id, ch2.id]

    # Teleport via crystal pillar requires proximity; map_teleport works from anywhere (even indoors)
    assert position(client, student, classroom, "town_hub", 12, 23).status_code == 200
    assert travel("statue", ch2.id).status_code == 422
    assert transition(client, student, classroom, "library_door").status_code == 200
    jumped = travel("map_teleport", ch2.id)
    assert jumped.status_code == 200, jumped.text
    assert jumped.json()["current_chapter_id"] == ch2.id
    assert jumped.json()["player"] == {"map_key": "town_hub", "tile_x": 32, "tile_y": 23, "direction": "down", "map_revision": 1}

    # Crystal pillar teleport back to ch1 succeeds from (32, 23) (distance 1 from crystal anchor (32, 22))
    back_statue = travel("statue", ch1.id)
    assert back_statue.status_code == 200 and back_statue.json()["current_chapter_id"] == ch1.id

    assert position(client, student, classroom, "town_hub", 54, 27).status_code == 200
    next_res = travel("next_chapter", ch2.id)
    assert next_res.status_code == 200, next_res.text
    assert next_res.json()["current_chapter_id"] == ch2.id
    assert next_res.json()["player"] == {"map_key": "town_hub", "tile_x": 28, "tile_y": 38, "direction": "up", "map_revision": 1}

    # South entry returns to ch1 east inner landing (52, 27) facing left
    assert position(client, student, classroom, "town_hub", 28, 42).status_code == 200
    prev_res = travel("prev_chapter", ch1.id)
    assert prev_res.status_code == 200, prev_res.text
    assert prev_res.json()["current_chapter_id"] == ch1.id
    assert prev_res.json()["player"] == {"map_key": "town_hub", "tile_x": 52, "tile_y": 27, "direction": "left", "map_revision": 1}

    # In ch1, prev_chapter is rejected cleanly
    assert position(client, student, classroom, "town_hub", 28, 42).status_code == 200
    assert travel("prev_chapter").status_code == 409


def test_paused_chapter_skipped_first_chapter_and_empty_open_chapters(client, db, student, classroom):
    from app.models import Chapter, ChapterRelease, MaterialChapter, Activity

    chapters = db.query(Chapter).filter(Chapter.course_instance_id == classroom["course_id"]).order_by(Chapter.order_index).all()
    assert len(chapters) >= 2
    ch1, ch2 = chapters[0], chapters[1]

    # Case 1: Chapter 1 is paused/unpublished while Chapter 2 is published -> Ch2 is the first open chapter and immediately unlocked
    rel1 = db.get(ChapterRelease, (classroom["id"], ch1.id))
    rel1.status = "paused"
    rel2 = db.get(ChapterRelease, (classroom["id"], ch2.id))
    if rel2:
        rel2.status = "published"
        rel2.opens_at = None
    else:
        db.add(ChapterRelease(classroom_id=classroom["id"], chapter_id=ch2.id, status="published"))
    db.commit()

    world = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert world["current_chapter_id"] == ch2.id
    assert world["unlocked_chapter_ids"] == [ch2.id]
    assert [c["id"] for c in world["chapters"]] == [ch2.id]
    assert position(client, student, classroom, "town_hub", 28, 42).status_code == 200
    prev_blocked = client.post("/api/world/chapter-travel", json={"classroom_id": classroom["id"], "mode": "prev_chapter"}, headers=student["headers"])
    assert prev_blocked.status_code == 409 and "首个开放章节" in prev_blocked.json()["detail"]

    # Case 2: Student is currently inside Ch2, then teacher pauses Ch2 while Ch1 is open -> falls back cleanly to Ch1
    saved = db.get(PlayerPosition, (student["id"], classroom["id"]))
    saved.chapter_id = ch2.id
    rel1.status = "published"
    rel2.status = "paused"
    db.commit()

    fallback = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert fallback["current_chapter_id"] == ch1.id
    assert fallback["unlocked_chapter_ids"] == [ch1.id]

    # If Ch1 is done and Ch3 is also open while Ch2 is paused, student falls back to active frontier Ch3
    for link in db.query(MaterialChapter).filter(MaterialChapter.chapter_id == ch1.id).all():
        link.required = False
    for act in db.query(Activity).filter(Activity.chapter_id == ch1.id).all():
        act.content = {**(act.content or {}), "published": False}
    ch3 = Chapter(course_instance_id=classroom["course_id"], title="第三章测试", order_index=99)
    db.add(ch3)
    db.flush()
    db.add(ChapterRelease(classroom_id=classroom["id"], chapter_id=ch3.id, status="published"))
    db.commit()

    # Simulate a second save in the paused chapter. The first fallback already persisted ch1.
    saved.chapter_id = ch2.id
    db.commit()
    frontier = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert frontier["unlocked_chapter_ids"] == [ch1.id, ch3.id]
    assert frontier["current_chapter_id"] == ch3.id

    # Case 3: Zero open chapters in the classroom -> world still loads cleanly, walking/indoors work, chapter-travel returns 409
    for rel in db.query(ChapterRelease).filter(ChapterRelease.classroom_id == classroom["id"]).all():
        rel.status = "paused"
    db.commit()

    empty_world = client.get(f"/api/world?classroom_id={classroom['id']}", headers=student["headers"]).json()
    assert empty_world["current_chapter_id"] is None
    assert empty_world["unlocked_chapter_ids"] == []
    assert empty_world["chapters"] == []
    assert position(client, student, classroom, "town_hub", 12, 23).status_code == 200
    assert transition(client, student, classroom, "library_door").status_code == 200
    empty_travel = client.post(
        "/api/world/chapter-travel",
        json={"classroom_id": classroom["id"], "mode": "map_teleport", "target_chapter_id": ch1.id},
        headers=student["headers"],
    )
    assert empty_travel.status_code == 409 and "暂无开放章节" in empty_travel.json()["detail"]


def test_fixed_town_hub_collision_and_meta_navgrid_match_at_crystal_pillar_south(client, student, classroom):
    import json
    from app.chapter_maps import outdoor_reachable
    from app.config import ROOT

    tmap = json.loads((ROOT / "frontend/public/assets/maps/town_hub.json").read_text(encoding="utf-8"))
    meta = json.loads((ROOT / "frontend/public/assets/maps/town_hub_meta.json").read_text(encoding="utf-8"))
    w, h = tmap["width"], tmap["height"]
    assert (meta["width"], meta["height"]) == (w, h)
    coll = next(layer["data"] for layer in tmap["layers"] if layer["name"] == "collision")
    nav = meta["navGrid"]
    for idx in range(w * h):
        assert bool(coll[idx]) == (nav[idx] == 9), f"Mismatch at tile ({idx % w}, {idx // w})"

    # Crystal pillar landing (32,23) walking south: (32,23..25) reachable, (32,26) blocked by plaza bench
    for ty in (23, 24, 25):
        assert outdoor_reachable(None, 32, ty) is True
    assert outdoor_reachable(None, 32, 26) is False
    assert position(client, student, classroom, "town_hub", 32, 25).status_code == 200
    assert position(client, student, classroom, "town_hub", 32, 26).status_code == 422
