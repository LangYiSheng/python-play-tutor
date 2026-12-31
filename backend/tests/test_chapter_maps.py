"""Chapter map authoring, exchange, preview isolation, and saved-position semantics."""

import base64
from copy import deepcopy

import pytest
import yaml
from sqlalchemy import select

from app.chapter_maps import MAP_FIELDS, default_chapter_map, presets, validate_chapter_map_submission
from app.course_packages.apply import import_bundle
from app.course_packages.impact import preview_impact
from app.course_packages.manifest import PackageError
from app.course_packages.reader import load_bundle
from app.course_packages.writer import write_package
from app.models import Chapter, ChapterRelease, Classroom, CourseInstance, PlayerPosition
from test_curriculum import another_teacher


def ok(response):
    assert response.is_success, response.text
    return response.json()


@pytest.fixture
def course(client, teacher):
    return ok(client.post("/api/teacher/courses", json={"name": "地图课"}, headers=teacher["headers"]))["id"]


def add_chapter(client, teacher, course, i):
    return ok(client.post(f"/api/teacher/courses/{course}/chapters", headers=teacher["headers"], json={"title": f"章节{i}"}))


def test_default_rotation_and_validation(client, teacher, course):
    rows = [add_chapter(client, teacher, course, i) for i in range(7)]
    assert rows[0]["map_mode"] == "fixed_hub" and rows[0]["map_config"] is None
    assert [r["map_config"]["theme"] for r in rows[1:]] == [*presets()["theme_order"], "spring_academy"]
    for options in presets()["presets_by_theme"].values():
        for preset in options:
            validate_chapter_map_submission(**preset)


def test_teacher_permissions_revisions_and_invalid_geometry(client, db, teacher, course, student):
    first, second = [add_chapter(client, teacher, course, i)["id"] for i in range(2)]
    base = f"/api/teacher/courses/{course}/chapters"
    url = f"{base}/{second}/map"
    headers = teacher["headers"]
    preset = presets()["presets_by_theme"]["spring_academy"][3]
    other = another_teacher(db)["headers"]
    for forbidden in (student["headers"], other):
        assert client.get(url, headers=forbidden).status_code == 403
        assert client.put(url, headers=forbidden, json={**preset, "expected_revision": 1}).status_code == 403
    assert client.put(url, headers=headers, json=preset).status_code == 422
    assert client.put(f"{base}/{first}/map", headers=headers, json={**preset, "expected_revision": 1}).status_code == 409
    detail = ok(client.get(url, headers=headers))
    assert detail["active_student_count"] == detail["open_classroom_count"] == 0
    mismatched_seed = deepcopy(preset)
    mismatched_seed["map_config"]["seed"] = "TAMPERED-SEED-999"
    assert client.put(url, headers=headers, json={**mismatched_seed, "expected_revision": detail["map_revision"]}).status_code == 422
    for offsets in [[(0, 0)], [(0, 1), (0, -1), (1, 0), (-1, 0)]]:
        broken = deepcopy(preset)
        compiled = broken["map_compiled"]
        anchor = compiled["buildings"][0]["anchor"]
        raw = bytearray(base64.b64decode(compiled["blocked_b64"]))
        for dx, dy in offsets:
            idx = (anchor["y"] + dy) * compiled["width"] + anchor["x"] + dx
            raw[idx >> 3] |= 1 << (idx & 7)
        compiled["blocked_b64"] = base64.b64encode(raw).decode()
        assert client.put(url, headers=headers, json={**broken, "expected_revision": detail["map_revision"]}).status_code == 422
    revision = detail["map_revision"]
    course_revision = detail["course_revision"]
    saved = ok(client.put(url, headers=headers, json={**preset, "expected_revision": revision}))
    assert saved["map_revision"] == revision + 1 and saved["course_revision"] == course_revision + 1
    assert client.put(url, headers=headers, json={**preset, "expected_revision": revision}).status_code == 409
    assert ok(client.get(url, headers=headers)) == saved


def test_first_chapter_invariant_across_order_and_deletion(client, teacher):
    headers = teacher["headers"]
    cid = ok(client.post("/api/teacher/courses", json={"name": "重排课"}, headers=headers))["id"]
    base = f"/api/teacher/courses/{cid}/chapters"
    # Even if the first chapter of an empty course starts at order_index=5, it is fixed_hub
    ch_a = ok(client.post(base, headers=headers, json={"title": "先建章节", "order_index": 5}))
    assert ch_a["map_mode"] == "fixed_hub" and ch_a["map_config"] is None
    # Inserting an earlier chapter at order_index=1 transfers fixed_hub to the new first chapter
    ch_b = ok(client.post(base, headers=headers, json={"title": "新首章", "order_index": 1}))
    assert ch_b["map_mode"] == "fixed_hub"
    catalog = ok(client.get(f"/api/teacher/courses/{cid}/catalog?view=chapters", headers=headers))["chapters"]
    by_id = {c["id"]: c for c in catalog}
    assert by_id[ch_b["id"]]["map_mode"] == "fixed_hub"
    assert by_id[ch_a["id"]]["map_mode"] == "procedural" and by_id[ch_a["id"]]["map_config"] is not None
    # Reordering ch_b to order_index=9 promotes ch_a (order_index=5) back to fixed_hub
    ok(client.put(f"{base}/{ch_b['id']}", headers=headers, json={"order_index": 9}))
    catalog2 = ok(client.get(f"/api/teacher/courses/{cid}/catalog?view=chapters", headers=headers))["chapters"]
    by_id2 = {c["id"]: c for c in catalog2}
    assert by_id2[ch_a["id"]]["map_mode"] == "fixed_hub"
    assert by_id2[ch_b["id"]]["map_mode"] == "procedural"
    # Deleting the current first chapter promotes the remaining chapter to fixed_hub
    del_base = f"/api/teacher/courses/{cid}/content-deletions"
    preview = ok(client.post(f"{del_base}/preview", headers=headers, json={"targets": [{"kind": "chapter", "id": str(ch_a["id"])}]}))
    ok(client.post(f"{del_base}/{preview['id']}/confirm", headers=headers, json={"confirmed": True, "confirmation": preview["confirmation"]}))
    catalog3 = ok(client.get(f"/api/teacher/courses/{cid}/catalog?view=chapters", headers=headers))["chapters"]
    assert len(catalog3) == 1 and catalog3[0]["id"] == ch_b["id"] and catalog3[0]["map_mode"] == "fixed_hub"


@pytest.fixture
def town(client, teacher, student, course):
    cid = course
    chapters = [add_chapter(client, teacher, cid, i)["id"] for i in range(3)]
    room = ok(client.post(f"/api/teacher/courses/{cid}/classrooms", headers=teacher["headers"], json={"name": "地图班"}))
    ok(client.post("/api/classrooms/join", headers=student["headers"], json={"join_code": room["join_code"]}))
    for chapter in chapters[:2]:
        ok(client.put(f"/api/teacher/classrooms/{room['id']}/releases/{chapter}", headers=teacher["headers"],
                      json={"status": "published"}))
    return room["id"], chapters


def test_movement_portals_travel_and_regeneration(client, db, student, teacher, course, town):
    room, (first, second, third) = town
    url = f"/api/teacher/courses/{course}/chapters/{second}/map"
    world_url = f"/api/world?classroom_id={room}"
    headers = student["headers"]
    position_url = "/api/world/position"

    def move(x, y, rev, map_key="town_hub", chapter_id=None):
        payload = {"classroom_id": room, "map_key": map_key, "tile_x": x, "tile_y": y, "map_revision": rev}
        if chapter_id is not None:
            payload["chapter_id"] = chapter_id
        return client.put(position_url, headers=headers, json=payload)

    def travel(mode, target, revision, chapter_id=None):
        payload = {"classroom_id": room, "mode": mode, "target_chapter_id": target, "map_revision": revision}
        if chapter_id is not None:
            payload["chapter_id"] = chapter_id
        return client.post("/api/world/chapter-travel", headers=headers, json=payload)

    def portal(portal_id, rev, chapter_id=None):
        payload = {"classroom_id": room, "portal_id": portal_id, "map_revision": rev}
        if chapter_id is not None:
            payload["chapter_id"] = chapter_id
        return client.post("/api/world/transition", headers=headers, json=payload)

    def save(theme, index):
        cur_rev = ok(client.get(url, headers=teacher["headers"]))["map_revision"]
        return ok(client.put(url, headers=teacher["headers"],
                             json={**presets()["presets_by_theme"][theme][index], "expected_revision": cur_rev}))

    def player_at(point, revision):
        return {"map_key": "town_hub", **point, "map_revision": revision}

    def door(compiled, building):
        return next(b["anchor"] for b in compiled["buildings"] if b["id"] == building)

    large = save("spring_academy", 3)["map_compiled"]
    ok(move(52, 27, 1))
    assert ok(travel("next_chapter", second, 1))["player"] == player_at(large["spawn"], 2)
    assert (large["width"], large["height"]) == (72, 54)
    assert ok(move(64, 45, 2))["relocated"] is False
    assert move(72, 45, 2).status_code == 422
    assert portal("library_door", 2).status_code == 422
    for building in ("arena", "workshop", "mayor_hall", "library"):
        anchor = door(large, building)
        ok(move(anchor["x"], anchor["y"], 2))
        assert ok(portal(building + "_door", 2))["player"]["map_key"] == building
        if building != "library":
            assert ok(portal(building + "_exit", 2))["player"] == player_at(
                {"tile_x": anchor["x"], "tile_y": anchor["y"], "direction": "down"}, 2)
    ok(move(8, 6, 2, "library"))
    new_map = save("water_boardwalk", 2)["map_compiled"]
    inside = ok(client.get(world_url, headers=headers))
    assert inside["player"] == {"map_key": "library", "tile_x": 8, "tile_y": 6, "direction": "down", "map_revision": 3}
    assert inside["chapter_map"]["relocated_reason"] is None
    assert not ok(move(9, 12, 3, "library"))["relocated"]
    assert db.get(PlayerPosition, (student["id"], room)).map_revision == 2
    outside = ok(portal("library_exit", 3))["world"]
    anchor = door(new_map, "library")
    assert anchor != door(large, "library")
    assert outside["player"] == player_at({"tile_x": anchor["x"], "tile_y": anchor["y"], "direction": "down"}, 3)
    assert outside["chapter_map"]["relocated_reason"] == "outdoor_map_updated_on_exit"

    latest = save("cascade_foothills", 0)["map_compiled"]
    refreshed = ok(client.get(world_url, headers=headers))
    expected = player_at(latest["shrine_landing"], 4)
    assert refreshed["player"] == expected and refreshed["chapter_map"]["relocated_reason"] == "map_regenerated"
    assert ok(client.get(world_url, headers=headers))["chapter_map"]["relocated_reason"] is None
    stale = ok(move(79, 55, 3))
    assert stale["relocated"] and stale["world"]["player"] == expected
    assert ok(portal("library_door", 3))["relocated"]
    for mode in ("next_chapter", "prev_chapter", "statue", "map_teleport"):
        result = ok(travel(mode, first, 3))
        assert result["relocated"] and result["current_chapter_id"] == second
    # Cross-tab stale chapter_id must relocate without overwriting active chapter coordinates
    stale_tab = ok(move(28, 38, 1, chapter_id=first))
    assert stale_tab["relocated"] and stale_tab["relocated_reason"] == "chapter_changed"
    assert stale_tab["world"]["current_chapter_id"] == second
    assert travel("prev_chapter", first, 4).status_code == 422
    entry = latest["stage_points"]["entry"]
    ok(move(entry["spawn_x"], entry["spawn_y"], 4, chapter_id=second))
    assert ok(travel("prev_chapter", first, 4, chapter_id=second))["player"] == player_at({"tile_x": 52, "tile_y": 27, "direction": "left"}, 1)
    assert ok(travel("map_teleport", second, 1, chapter_id=first))["player"] == expected
    assert ok(travel("statue", first, 4, chapter_id=second))["player"] == player_at({"tile_x": 32, "tile_y": 23, "direction": "down"}, 1)
    assert travel("map_teleport", third, 1).status_code == 403
    ok(client.put(f"/api/teacher/classrooms/{room}/releases/{third}", headers=teacher["headers"], json={"status": "published"}))
    ok(travel("map_teleport", second, 1))
    exit_gate = latest["stage_points"]["exit"]
    ok(move(exit_gate["spawn_x"], exit_gate["spawn_y"], 4))
    arrived = ok(travel("next_chapter", third, 4))
    third_map = arrived["world"]["chapter_map"]["map_compiled"]
    assert arrived["player"] == player_at(third_map["spawn"], 1)
    assert ok(travel("prev_chapter", second, 1))["player"] == player_at(latest["exit_return_landing"], 4)

    saved = db.get(PlayerPosition, (student["id"], room))
    saved.map_revision = None
    db.commit()
    assert ok(client.get(world_url, headers=headers))["chapter_map"]["relocated_reason"] is None
    assert saved.map_revision == 4
    saved.tile_x = latest["width"]
    db.commit()
    assert ok(client.get(world_url, headers=headers))["player"] == expected


def test_course_preview_without_classes_does_not_publish_or_expose_unreleased_content(client, db, student, teacher, course):
    first, second = [add_chapter(client, teacher, course, i)["id"] for i in (1, 2)]
    headers = teacher["headers"]
    url = f"/api/teacher/courses/{course}/town-session"
    assert client.post(url, headers=student["headers"]).status_code == 403
    assert client.post(url, headers=another_teacher(db)["headers"]).status_code == 403
    session = ok(client.post(url, headers=headers, json={"chapter_id": second}))
    assert session["user"]["town_preview"]
    preview = {"Authorization": "Bearer " + session["access_token"]}
    scope, = ok(client.get("/api/classrooms", headers=preview))
    assert scope["course_id"] == course and "join_code" not in scope
    cid = scope["id"]
    world_url = f"/api/world?classroom_id={cid}"
    world = ok(client.get(world_url, headers=preview))
    assert world["current_chapter_id"] == second
    assert [row["id"] for row in world["chapters"]] == [first, second]
    assert len(ok(client.get(f"/api/chapter-tasks?classroom_id={cid}", headers=preview))["chapters"]) == 2
    assert db.scalar(select(ChapterRelease).where(ChapterRelease.classroom_id == cid)) is None
    assert ok(client.get(f"/api/teacher/courses/{course}/classrooms", headers=headers)) == []
    assert all(row["id"] != cid for row in ok(client.get("/api/classrooms?include_archived=true", headers=headers)))
    assert client.get(world_url, headers=student["headers"]).status_code == 404
    assert client.post(f"/api/teacher/classrooms/{cid}/town-session", headers=headers).status_code == 404
    join = client.post("/api/classrooms/join", headers=student["headers"], json={"join_code": db.get(Classroom, cid).join_code})
    assert not join.is_success
    assert client.post(url, headers=headers, json={"chapter_id": 179}).status_code == 404
    again = ok(client.post(url, headers=headers))
    assert again["user"]["id"] == session["user"]["id"]
    assert ok(client.get(world_url, headers={"Authorization": "Bearer " + again["access_token"]}))["current_chapter_id"] == second


def test_preview_launch_and_checkpoint_are_scoped_to_open_chapters(client, db, student, teacher, course, town):
    room, (first, second, third) = town
    url = f"/api/teacher/classrooms/{room}/town-session"
    assert client.post(url, headers=teacher["headers"], json={"chapter_id": 179}).status_code == 404
    assert client.post(url, headers=student["headers"], json={"chapter_id": third}).status_code == 403
    assert client.post(url, headers=teacher["headers"], json={"chapter_id": third}).status_code == 403
    session = ok(client.post(url, headers=teacher["headers"], json={"chapter_id": second}))
    preview = {"Authorization": "Bearer " + session["access_token"]}
    world_url = f"/api/world?classroom_id={room}"
    world = ok(client.get(world_url, headers=preview))
    assert world["current_chapter_id"] == second and third not in [c["id"] for c in world["chapters"]]
    assert third not in [c["id"] for c in ok(client.get(f"/api/chapter-tasks?classroom_id={room}", headers=preview))["chapters"]]
    assert third not in [c["id"] for c in ok(client.get(f"/api/chapter-tasks?classroom_id={room}", headers=student["headers"]))["chapters"]]
    assert world["player"] == {"map_key": "town_hub", **world["chapter_map"]["map_compiled"]["shrine_landing"], "map_revision": 1}
    dev_url = "/api/teacher-town/experience"
    assert ok(client.get(dev_url, params={"classroom_id": room}, headers=preview))["current_chapter_id"] == second
    warp = ok(client.post(dev_url + "/warp", headers=preview, json={"classroom_id": room, "landmark": "south_gate"}))
    assert warp["chapter_id"] == second and warp["player"] == {"map_key": "town_hub", **world["chapter_map"]["map_compiled"]["spawn"]}
    # A checkpoint in an open chapter restores the preview position.
    cp = ok(client.post(dev_url + "/checkpoints", headers=preview, json={"classroom_id": room, "name": "第二章预览点", "client_state": {}}))
    ok(client.post("/api/world/chapter-travel", headers=preview, json={"classroom_id": room, "mode": "map_teleport", "target_chapter_id": first}))
    assert ok(client.get(world_url, headers=preview))["current_chapter_id"] == first
    pre_restore = ok(client.get(f"{dev_url}/checkpoints/{cp['id']}/preview", params={"classroom_id": room}, headers=preview))
    ok(client.post(f"{dev_url}/checkpoints/{cp['id']}/restore", headers=preview, json={"classroom_id": room, "expected": pre_restore["expected"]}))
    assert ok(client.get(world_url, headers=preview))["current_chapter_id"] == second
    assert third not in [c["id"] for c in ok(client.get(world_url, headers=student["headers"]))["chapters"]]
    detail_url = f"/api/teacher/courses/{course}/chapters"
    detail = ok(client.get(f"{detail_url}/{third}/map", headers=teacher["headers"]))
    assert detail["active_student_count"] == detail["open_classroom_count"] == 0
    ok(client.post("/api/world/chapter-travel", headers=student["headers"],
                   json={"classroom_id": room, "mode": "map_teleport", "target_chapter_id": second}))
    published = ok(client.get(f"{detail_url}/{second}/map", headers=teacher["headers"]))
    assert published["active_student_count"] == published["open_classroom_count"] == 1


def test_package_roundtrip_legacy_defaults_and_diff(client, db, teacher, course, tmp_path):
    for i in range(3):
        add_chapter(client, teacher, course, i)
    source = db.get(CourseInstance, course)
    root = tmp_path / "package"
    write_package(db, source, root)
    bundle = load_bundle(root)
    rows = bundle["data"]["chapter"]
    target = CourseInstance(teacher_id=teacher["id"], name="地图副本", package_id="new", package_version="1")
    db.add(target)
    db.flush()

    def apply(bundle):
        import_bundle(db, target, bundle, root)
        db.commit()
        return list(db.scalars(select(Chapter).where(Chapter.course_instance_id == target.id).order_by(Chapter.order_index)))

    copies = apply(bundle)
    for row, copied in zip(rows, copies, strict=True):
        assert tuple(row[k] for k in MAP_FIELDS) == tuple(getattr(copied, k) for k in MAP_FIELDS)
        assert copied.map_revision == 1
    for path in sorted(root.glob("curriculum/chapters/*/chapter.yaml")):
        row = yaml.safe_load(path.read_text(encoding="utf-8"))
        for field in MAP_FIELDS:
            row.pop(field)
        path.write_text(yaml.safe_dump(row, allow_unicode=True), encoding="utf-8")
    legacy = load_bundle(root)
    copies = apply(legacy)
    assert copies[0].map_mode == "fixed_hub"
    for row in copies[1:]:
        expected = default_chapter_map(target.id, row.order_index, row.stable_id, has_fixed_hub=True)
        assert (row.map_mode, row.map_config, row.map_compiled) == expected
    versions = [row.map_revision for row in copies]
    assert [row.map_revision for row in apply(legacy)] == versions
    assert not preview_impact(db, target, legacy)["diff"]["chapter"]["updated"]
    changed = deepcopy(bundle)
    alt_preset = presets()["presets_by_theme"]["starlit_woods"][4]
    changed["data"]["chapter"][1]["map_config"] = deepcopy(alt_preset["map_config"])
    changed["data"]["chapter"][1]["map_compiled"] = deepcopy(alt_preset["map_compiled"])
    assert apply(changed)[1].map_revision == versions[1] + 1
    # Tampering seed without recompiling map_compiled must fail package validation
    ch2_path = sorted(root.glob("curriculum/chapters/*/chapter.yaml"))[1]
    ch2_yaml = deepcopy(rows[1])
    ch2_yaml["map_config"] = {**ch2_yaml["map_config"], "seed": "MISMATCHED-SEED-ONLY"}
    ch2_path.write_text(yaml.safe_dump(ch2_yaml, allow_unicode=True), encoding="utf-8")
    with pytest.raises(PackageError):
        load_bundle(root)
    # Putting fixed_hub on a non-first chapter must also fail package validation
    ch1_path = sorted(root.glob("curriculum/chapters/*/chapter.yaml"))[0]
    ch1_path.write_text(yaml.safe_dump({**rows[0], "map_mode": "procedural", **alt_preset}, allow_unicode=True), encoding="utf-8")
    ch2_path.write_text(yaml.safe_dump({**rows[1], "map_mode": "fixed_hub", "map_config": None, "map_compiled": None}, allow_unicode=True), encoding="utf-8")
    with pytest.raises(PackageError):
        load_bundle(root)


def test_migration_backfills_each_course_and_template(tmp_path):
    from sqlalchemy import text
    from sqlalchemy.orm import Session
    from migration_helpers import migrate, sqlite_engine

    path = tmp_path / "previous.sqlite3"
    url = "sqlite:///" + path.as_posix()
    migrate(url, "upgrade", "fb261203aa01")
    engine = sqlite_engine(path)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO users(id,name,role,password_hash) VALUES (1,'Teacher','teacher','test'),(2,'Student','student','test')"))
        for course_id in (1, 2):
            conn.execute(text("INSERT INTO course_instances(id,teacher_id,name,package_id,package_version,created_at) "
                              "VALUES (:id,1,'course','package','1',CURRENT_TIMESTAMP)"), {"id": course_id})
        conn.execute(text("INSERT INTO classrooms(id,course_id,name,join_code) VALUES (1,1,'room','map-test')"))
        for group, course_id in enumerate((None, 1, 2)):
            for order in (8, 3, 1):
                conn.execute(text("INSERT INTO chapters(id,course_instance_id,course_id,title,order_index,deleted_at) "
                                  "VALUES (:id,:course,43,'map',:n,:deleted)"),
                             {"id": group * 10 + order, "course": course_id, "n": order,
                              "deleted": "2025-01-01" if order == 1 else None})
        conn.execute(text("INSERT INTO player_positions(user_id,classroom_id,chapter_id,map_key,tile_x,tile_y,direction) "
                          "VALUES (1,1,18,'library',9,5,'up'),(2,1,13,'town_hub',28,38,'up')"))
        # Simulate a previous SQLite attempt interrupted between ALTER TABLE statements.
        conn.execute(text("ALTER TABLE chapters ADD COLUMN map_mode VARCHAR(24) NOT NULL DEFAULT 'procedural'"))
    migrate(url, "upgrade", "head")
    migrate(url, "upgrade", "head")
    with Session(engine) as db:
        for group, course_id in enumerate((None, 1, 2)):
            first = db.get(Chapter, group * 10 + 3)
            second = db.get(Chapter, group * 10 + 8)
            assert (first.map_mode, first.map_config, first.map_compiled, first.map_revision) == ("fixed_hub", None, None, 1)
            assert second.map_revision == 1
            assert (second.map_mode, second.map_config, second.map_compiled) == default_chapter_map(
                course_id, 8, second.id, has_fixed_hub=True)
        # Position on procedural chapter 18 gets map_revision=0 so exit/outdoor detects the switch from classic hub
        position_proc = db.get(PlayerPosition, (1, 1))
        assert (position_proc.chapter_id, position_proc.map_key, position_proc.tile_x, position_proc.tile_y, position_proc.map_revision) == (18, "library", 9, 5, 0)
        # Position on fixed_hub chapter 13 gets map_revision=1
        position_fixed = db.get(PlayerPosition, (2, 1))
        assert (position_fixed.chapter_id, position_fixed.map_key, position_fixed.map_revision) == (13, "town_hub", 1)
        assert not db.execute(text("PRAGMA foreign_key_check")).all()
    engine.dispose()
