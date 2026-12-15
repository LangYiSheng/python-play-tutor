"""Market HTTP and migration regressions on isolated course fixtures."""
import ast
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from threading import Barrier
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import assistant_settings
from app.chapter_maps import geometry
from app.chapter_tasks.stars import save_best
from app.market import ledger, router as market_router, service
from app.market.catalog import CATALOG
from app.market.models import CottageLayout, CurrencyLedger, PlayerMarketAnchor, UserMarketItem, UserMarketProfile
from app.market.pet_name import clear_moderation_cache, parse_pet_name
from app.models import (
    Activity, AssessmentAttempt, Chapter, ChapterProgressState, ChapterRelease, Classroom, Membership, PlayerPosition, Question,
    Submission, TaskStarBest, User, now,
)
from app.progress_reset import reset_students_progress
from app.teaching.world.fixed import load_chapter_world
from app.world_config import load_world_config
from migration_helpers import migrate, sqlite_engine
from test_chapter_stars import bank  # noqa: F401 -- isolated authoring fixture


def mark_first_chapter_cleared(db: Session, uid: int, cid: int) -> None:
    db.merge(ChapterProgressState(user_id=uid, classroom_id=cid, chapter_id=179, chapter_cleared_at=now()))
    db.commit()


def _clone_fixture_sqlite(tmp_path: Path, db: Session, filename: str):
    db.commit()
    path = tmp_path / filename
    engine = sqlite_engine(path)
    raw = engine.raw_connection()
    try:
        db.connection().connection.driver_connection.backup(raw.driver_connection)
    finally:
        raw.close()
    engine.dispose()
    return path, "sqlite:///" + path.as_posix(), engine


def add_stars(db: Session, uid: int, cid: int, *, tasks: int, chapter_id: int = 179) -> None:
    for i in range(tasks):
        db.add(TaskStarBest(user_id=uid, classroom_id=cid, chapter_id=chapter_id, task_key=f"old:{i}", best_stars=3, task_kind="reading"))
    db.commit()


def test_star_gain_and_reconciliation(db: Session, client: TestClient, classroom: dict, student: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    args = db, uid, cid, 179, "a:1", "coding"
    for stars in (0, 1, 1, 3, 2, 3):
        save_best(*args, stars, accuracy=stars * 30)
    save_best(*args, 3, accuracy=100)
    assert list(db.scalars(select(CurrencyLedger.source_key).order_by(CurrencyLedger.id))) == [f"star:179:a:1:{i}" for i in (1, 2, 3)]
    add_stars(db, uid, cid, tasks=1)
    for _ in range(2):
        state = client.get("/api/market/state", params={"classroom_id": cid}, headers=student["headers"]).json()
        assert state["wallet"]["balance"] == state["wallet"]["total_earned"] == 120
        assert state["wallet"]["total_spent"] == 0
        assert set(state["owned_item_ids"]) == {"original", "outfit_default"}
    assert db.scalar(select(func.count()).select_from(CurrencyLedger)) == 6


def test_lock_purchase_appearance_cottage_and_scrolls(
    db: Session, client: TestClient, classroom: dict, student: dict, monkeypatch: pytest.MonkeyPatch,
) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    monkeypatch.setattr(market_router, "moderate_pet_name", lambda name, config: None)

    def post(route: str, **fields: Any) -> Any:
        return client.post("/api/" + route, headers=headers, json={"classroom_id": cid, **fields})

    # An explicit unfinished assessment keeps the first chapter locked even in an empty course.
    db.add(Activity(id="pending-market-boss", chapter_id=179, kind="assessment", title="测验", content={"published": True}))
    db.commit()
    for response in (post("world/market-travel", direction="enter"), post("market/purchase", item_id="zen_01", idempotency_key="locked"),
                     post("market/purchase-batch", items=[dict(item_id="furn_stool", count=1)], idempotency_key="locked-batch"),
                     client.get("/api/market/cottage/layout", params={"classroom_id": cid}, headers=headers),
                     client.put("/api/market/cottage/layout", json=dict(classroom_id=cid, version=0, items=[]), headers=headers)):
        assert response.status_code == 403 and response.json()["detail"] == "完成第 1 章通关后即可解锁松荫集"
    mark_first_chapter_cleared(db, uid, cid)
    assert post("market/purchase", item_id="zen_01", idempotency_key="empty").status_code == 409
    add_stars(db, uid, cid, tasks=15)

    def buy(item: str, key: str) -> dict:
        response = post("market/purchase", item_id=item, idempotency_key=key)
        assert response.status_code == 200, response.text
        return response.json()

    assert buy("outfit_scribe", "one")["wallet"]["balance"] == 780
    assert buy("outfit_scribe", "one")["wallet"]["balance"] == buy("outfit_scribe", "two")["wallet"]["balance"] == 780
    assert post("market/purchase", item_id="zen_01", idempotency_key="one").status_code == 409
    for item in ("bamboo_mist", "pet_bunny_snow", "furn_rug_warm"):
        buy(item, item)
    assert post("market/appearance", outfit_id="outfit_architect").status_code == 422
    dressed = post("market/appearance", outfit_id="outfit_scribe", dye_id="bamboo_mist", pet_id="pet_bunny_snow",
                   pet_name_statement='name = "团子"', title_id="star_collector_40").json()["appearance"]
    assert (dressed["sprite_key"], dressed["dye_hue"], dressed["pet_sprite_key"], dressed["pet_name"]) == ("chara_1", 145, "bunny1", "团子")
    assert post("market/cottage/place", slot="plant_left", item_id="furn_rug_warm").status_code == 422
    assert post("market/cottage/place", slot="rug_center", item_id="furn_rug_warm").json()["placements"] == {"rug_center": "furn_rug_warm"}
    assert post("market/cottage/place", slot="rug_center", item_id=None).json()["placements"] == {}
    assert post("market/appearance", title_id="zen_pythonista").status_code == 422
    for i in range(1, 20):
        result = buy(f"zen_{i:02}", f"scroll-{i}")
        assert result["zen_collected_count"] == i
        assert result["pythonista_unlocked"] == (i == 19)
    assert "trophy_zen_complete" in result["unlocked_trophy_ids"]
    assert post("market/appearance", title_id="zen_pythonista").json()["appearance"]["title_label"] == "Pythonista"


@pytest.mark.parametrize(("statement", "detail"), [
    ("团子", "等号"), ("pet = '团子'", "变量名"), ("name = 团子", "引号"),
    ("name = ''", "12"), ("name = 'abcdefghijklm'", "12"), ("name = 'a\\nb'", "控制字符"),
    ("name = 'a\\0b'", "控制字符"), ("name = f'{1}'", "引号"), ("name = str(1)", "引号"),
    ("name = a = '团子'", "一条"), ("name = '团子'; pass", "一条"),
    ("name = '团子😀'", "仅支持"), ("name = '<b>团子</b>'", "仅支持"),
])
def test_invalid_literal_pet_names(statement: str, detail: str) -> None:
    with pytest.raises(HTTPException) as error:
        parse_pet_name(statement)
    assert error.value.status_code == 422 and detail in error.value.detail


def test_valid_literal_pet_names() -> None:
    assert parse_pet_name("name = '松栗'") == "松栗"
    assert parse_pet_name('name = "团子"') == "团子"


def test_market_travel_and_indoor_portals(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    db.merge(PlayerPosition(user_id=uid, classroom_id=cid, chapter_id=180, map_key="library", tile_x=6, tile_y=5, direction="left"))
    db.commit()

    def travel(direction: str) -> dict:
        response = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": direction}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    for _ in range(2):
        entry = travel("enter")
        assert entry["world"]["current_chapter_id"] is None
        assert entry["market"]["return_chapter_id"] == 180
        player = entry["player"]
        assert (player["map_key"], player["tile_x"], player["tile_y"], player["direction"]) == ("market_hub", 24, 32, "up")
    portal = next(p for p in load_world_config()["portals"] if p["from"]["map_key"] == "market_hub" and p["to"]["map_key"] == "market_tailor")
    transition = {"classroom_id": cid, "portal_id": portal["id"], "chapter_id": 180}
    assert client.post("/api/world/transition", json=transition, headers=headers).status_code == 422
    source = {k: v for k, v in portal["from"].items() if k != "radius"}
    step = client.put("/api/world/position", json={"classroom_id": cid, "chapter_id": 180, **source}, headers=headers)
    assert step.status_code == 200 and not step.json()["relocated"]
    indoor = client.post("/api/world/transition", json=transition, headers=headers)
    assert indoor.status_code == 200 and indoor.json()["player"]["map_key"] == "market_tailor", indoor.text
    assert db.get(PlayerPosition, (uid, cid)).chapter_id is None
    assert client.get("/api/world", params={"classroom_id": cid}, headers=headers).json()["player"]["map_key"] == "market_tailor"
    restored = travel("return")
    assert restored["current_chapter_id"] == 180
    assert {k: restored["player"][k] for k in ("map_key", "tile_x", "tile_y", "direction")} == dict(map_key="library", tile_x=6, tile_y=5, direction="left")
    # Entering from Ch2 and returning with explicit chapter_id=179 lands DIRECTLY in Ch1 in one request (no bounce through Ch2).
    travel("enter")
    assert client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "return", "chapter_id": 999999}, headers=headers).status_code == 404
    direct_ch1 = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "return", "chapter_id": 179}, headers=headers)
    assert direct_ch1.status_code == 200, direct_ch1.text
    direct_body = direct_ch1.json()
    landing = geometry(db.get(Chapter, 179))["shrine_landing"]
    assert direct_body["current_chapter_id"] == 179
    assert direct_body["world"]["current_chapter_id"] == 179
    assert all(direct_body["player"][k] == v for k, v in landing.items())
    # Move back to Ch2 and test paused-chapter anchor fallback.
    db.merge(PlayerPosition(user_id=uid, classroom_id=cid, chapter_id=180, map_key="library", tile_x=6, tile_y=5, direction="left"))
    db.commit()
    travel("enter")
    release = db.get(ChapterRelease, (cid, 180))
    release.status = "paused"
    db.commit()
    fallback = travel("return")
    assert fallback["current_chapter_id"] == 179
    assert all(fallback["player"][k] == v for k, v in landing.items())
    travel("enter")
    anchor = db.get(PlayerMarketAnchor, (uid, cid))
    anchor.tile_x = 999
    db.commit()
    assert travel("return")["player"]["tile_x"] == landing["tile_x"]


def test_code_framing_and_privacy(db: Session, client: TestClient, student: dict, teacher: dict, classroom: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=2)
    question = Question(id="market-python", title="编程练习", kind="python", prompt="打印一行文字")
    db.add(question)
    for kind in ("assessment", "practice"):
        db.add(Activity(id=f"market-{kind}", chapter_id=179, kind=kind, title="代码", content={}))
    db.flush()
    for key, actor, kind, mode, status in [
        ("mine", uid, "practice", "submit", "accepted"), ("test", uid, "assessment", "submit", "accepted"),
        ("other", teacher["id"], "practice", "submit", "accepted"), ("run", uid, "practice", "run", "accepted"),
        ("wrong", uid, "practice", "submit", "wrong_answer"),
    ]:
        db.add(Submission(id=key, user_id=actor, classroom_id=cid, activity_id=f"market-{kind}", question_id=question.id,
                          mode=mode, status=status, code=key + " code", idempotency_key=key, feedback={"private": "hidden"}))
    db.commit()
    headers, scope = student["headers"], {"classroom_id": cid}
    found = client.get("/api/market/cottage/eligible-codes", params=scope, headers=headers)
    assert [r["submission_id"] for r in found.json()["items"]] == ["mine"]
    assert "hidden" not in found.text
    route = "/api/market/cottage/frame-code"
    body = {**scope, "slot": "frame_1", "title": "我的第一个程序", "idempotency_key": "frame"}
    for sid in ("test", "other", "wrong", "run"):
        assert client.post(route, json={**body, "submission_id": sid}, headers=headers).status_code == 404
    for _ in range(2):
        result = client.post(route, json={**body, "submission_id": "mine"}, headers=headers)
        assert result.status_code == 200, result.text
        assert result.json()["code_frames"][0]["code"] == "mine code"
    assert client.post(route, json={**body, "submission_id": "mine", "title": "更换作品"}, headers=headers).status_code == 409
    assert client.delete(route, params={**scope, "slot": "frame_1"}, headers=headers).json()["code_frames"] == []
    assert client.post(route, json={**body, "submission_id": "mine"}, headers=headers).json()["code_frames"] == []
    assert service.wallet(db, uid, cid)["balance"] == 80


def test_social_class_scope_and_reset(db: Session, client: TestClient, classroom: dict, teacher: dict, student: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    headers, scope = student["headers"], {"classroom_id": cid}
    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=1)
    add_stars(db, uid, cid, tasks=2, chapter_id=181)
    other = Classroom(name="另班", course_id=classroom["course_id"], join_code="market-test-other")
    db.add(other)
    db.flush()
    add_stars(db, uid, other.id, tasks=3)
    for resource in ("state", "photo-wall", "star-ranking", "bounties", "cottage/layout"):
        assert client.get("/api/market/" + resource, params={"classroom_id": other.id}, headers=headers).status_code == 403
    preview = client.post(f"/api/teacher/classrooms/{cid}/town-session", headers=teacher["headers"]).json()
    preview_headers = {"Authorization": "Bearer " + preview["access_token"]}
    preview_id = preview["user"]["id"]
    db.merge(Membership(user_id=preview_id, classroom_id=cid))
    add_stars(db, preview_id, cid, tasks=3)
    off = User(name="停用", password_hash="test", role="student", disabled=True)
    db.add(off)
    db.flush()
    db.add(Membership(user_id=off.id, classroom_id=cid))
    db.commit()
    def get(path: str, actor: dict = headers) -> dict:
        response = client.get("/api/market/" + path, params=scope, headers=actor)
        assert response.status_code == 200, response.text
        return response.json()
    ranking = get("star-ranking")
    assert ranking["entries"] == [ranking["my_entry"]] and ranking["my_entry"]["total_stars"] == 3
    assert "balance" not in str(ranking)
    assert get("star-ranking", preview_headers)["my_entry"] is None
    assert get("photo-wall")["cards"] == []
    client.post("/api/market/appearance", json={**scope, "photo_wall_visible": True}, headers=headers).raise_for_status()
    client.post("/api/teacher-town/experience/demo-pass", json={**scope, "enabled": True}, headers=preview_headers).raise_for_status()
    client.post("/api/world/market-travel", json={**scope, "direction": "enter"}, headers=preview_headers).raise_for_status()
    preview_wall_toggle = client.post("/api/market/appearance", json={**scope, "photo_wall_visible": True}, headers=preview_headers)
    assert preview_wall_toggle.status_code == 403
    wall = get("photo-wall", preview_headers)
    assert wall["classroom_enabled"] is True and wall["can_toggle"] is False and [r["user_id"] for r in wall["cards"]] == [uid]
    for forbidden in ("balance", "total_stars", "rank"):
        assert forbidden not in str(wall)
    client.post("/api/market/appearance", json={**scope, "photo_wall_visible": False}, headers=headers).raise_for_status()
    assert get("photo-wall")["cards"] == []
    jobs = get("bounties")["items"]
    assert 0 < len(jobs) <= 3 and all(j["potential_coins"] == (3 - j["current_stars"]) * 20 for j in jobs)
    ledger.ensure_star_coins_synced(db, uid, other.id)
    reset_students_progress(db, db.get(Classroom, cid), [uid])
    db.commit()
    assert get("state")["wallet"]["balance"] == 0
    assert ledger.wallet(db, uid, other.id)["balance"] == 180
    assert ledger.wallet(db, preview_id, cid)["balance"] == 180


def test_catalog_examples() -> None:
    assert [len(CATALOG[g]) for g in ("outfits", "dyes", "pets", "furniture", "scrolls", "titles", "trophies")] == [10, 12, 8, 27, 19, 6, 4]
    for i, scroll in enumerate(CATALOG["scrolls"], 1):
        assert scroll["id"] == f"zen_{i:02}" and scroll["price"] == 25
        for key in ("bad_code", "good_code"):
            assert len(scroll[key].splitlines()) <= 5
            ast.parse(scroll[key])


def test_all_dyes_can_be_bought_and_equipped(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    palette = [
        ("original", "原色", 0, 0, 1.0, 1.0, "#7a9e87"),
        ("bamboo_mist", "竹烟青", 50, 145, .95, 1.04, "#3c8b6f"),
        ("autumn_maple", "枫露红", 50, -25, 1.15, 1.0, "#c65047"),
        ("starry_indigo", "星夜靛", 50, 215, 1.08, .96, "#416fa6"),
        ("golden_pine", "松金暖", 50, 38, 1.18, 1.05, "#d69a38"),
        ("sakura_blush", "樱霞粉", 50, 332, 1.05, 1.08, "#d9849b"),
        ("moon_silver", "月白银", 50, 205, .35, 1.14, "#b8c4cf"),
        ("turquoise_jade", "松石碧", 50, 175, 1.12, 1.02, "#2f9ea0"),
        ("twilight_plum", "暮紫烟", 50, 272, .96, .98, "#7e62a8"),
        ("amber_tea", "琥珀茶", 50, 24, .88, .92, "#9e6b43"),
        ("ink_celadon", "黛墨青", 50, 192, .65, .78, "#35535c"),
        ("apricot_coral", "杏桃橘", 50, 12, 1.18, 1.06, "#e07b4f"),
    ]
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=10)
    scope = {"classroom_id": cid}
    state = client.get("/api/market/state", params=scope, headers=headers).json()
    assert state["wallet"]["balance"] == 600
    assert state["dyes"] == [item for item in state["catalog"] if item["category"] == "dye"]
    balance = 600
    for item, (key, name, price, hue, sat, light, swatch) in zip(state["dyes"], palette, strict=True):
        transform = dict(hue=hue, sat=sat, light=light)
        assert (item["id"], item["name"], item["price"], item["owned"]) == (key, name, price, price == 0)
        assert item["dye"] == dict(transform, swatch=swatch) == {k: item[k] for k in item["dye"]}
        purchase = client.post("/api/market/purchase", headers=headers, json={**scope, "item_id": key, "idempotency_key": key})
        purchase.raise_for_status()
        balance -= price
        assert purchase.json()["wallet"]["balance"] == balance
        assert key in purchase.json()["owned_item_ids"]
        equipped = client.post("/api/market/appearance", headers=headers, json={**scope, "dye_id": key})
        equipped.raise_for_status()
        look = equipped.json()["appearance"]
        assert look["dye_id"] == key and all(look["dye"][k] == look[f"dye_{k}"] == v for k, v in transform.items())


@pytest.fixture
def large_roster(db: Session, student: dict, classroom: dict) -> list[int]:
    peers = [User(name=f"同学{i:03}", role="student", password_hash="unused") for i in range(1, 120)]
    db.add_all(peers)
    db.flush()
    ids = [student["id"], *(peer.id for peer in peers)]
    db.add_all(Membership(user_id=uid, classroom_id=classroom["id"]) for uid in ids[1:])
    db.commit()
    return ids


def test_large_class_ranking(db: Session, client: TestClient, student: dict, classroom: dict, large_roster: list[int]) -> None:
    cid, uid = classroom["id"], student["id"]
    for i, peer_id in enumerate(large_roster[:71]):
        # 40 leaders on 6 stars, then 30 perfect-task peers and the viewer tied on 3.
        scores = (2, 1) if i == 0 else (3, 3) if i <= 40 else (3,)
        for task, stars in enumerate(scores):
            db.add(TaskStarBest(user_id=peer_id, classroom_id=cid, chapter_id=179, task_kind="reading",
                                task_key=f"task:{task}", best_stars=stars))
    db.commit()

    def ranking(**params: Any) -> dict:
        reply = client.get("/api/market/star-ranking", headers=student["headers"], params={"classroom_id": cid, **params})
        reply.raise_for_status()
        return reply.json()

    pages = [ranking(page=n) for n in range(1, 7)]
    mine = pages[0]["my_entry"]
    assert (mine["user_id"], mine["rank"], mine["total_stars"], mine["max_star_tasks"]) == (uid, 41, 3, 0)
    for n, result in enumerate(pages, 1):
        assert (result["total"], result["total_students"], result["total_pages"], result["page"], result["page_size"]) == (120, 120, 6, n, 20)
        assert result["my_entry"] == result["my_rank"] == mine and result["my_page"] == 4
        assert len(result["entries"]) == 20 and "balance" not in str(result)
    entries = [entry for result in pages for entry in result["entries"]]
    assert [entry["user_id"] for entry in entries] == [*large_roster[1:71], uid, *large_roster[71:]]
    assert [entry["rank"] for entry in entries] == [1] * 40 + [41] * 31 + [72] * 49
    found = ranking(q="  学103  ", page_size=12)
    assert (found["q"], found["total"], found["total_students"], found["total_pages"]) == ("学103", 1, 120, 1)
    assert found["entries"] == [entries[103]] and found["my_entry"] == mine and found["my_page"] == 6
    for empty in (ranking(q="%"), ranking(page=7)):
        assert empty["entries"] == [] and empty["my_entry"] == mine and empty["my_page"] == 4


def test_large_class_photo_wall(db: Session, client: TestClient, student: dict, classroom: dict, large_roster: list[int]) -> None:
    cid = classroom["id"]
    for i, uid in enumerate(large_roster):
        db.add(UserMarketProfile(user_id=uid, classroom_id=cid, photo_wall_visible=i < 100,
                                 pet_id="pet_fox" if i % 3 == 1 else None, title_id="pine_freshman" if i % 4 == 0 else None))
    db.commit()

    def wall(**params: Any) -> dict:
        reply = client.get("/api/market/photo-wall", headers=student["headers"], params={"classroom_id": cid, **params})
        reply.raise_for_status()
        return reply.json()

    first = wall()
    mine = first["my_card"]
    assert (first["total"], first["total_opted_in"], first["total_pages"], first["page"], first["page_size"]) == (100, 100, 7, 1, 16)
    assert mine == first["cards"][0] and mine["is_me"]
    assert [c["user_id"] for c in wall(page=7)["cards"]] == large_roster[96:100]
    pets = wall(filter="with_pet", page=2, page_size=20)
    assert (pets["total"], pets["total_opted_in"], pets["total_pages"], pets["my_card"]) == (33, 100, 2, mine)
    assert [c["user_id"] for c in pets["cards"]] == large_roster[1:100:3][20:]
    titled = wall(filter="with_title", q="  学09  ")
    assert [c["user_id"] for c in titled["cards"]] == [large_roster[92], large_roster[96]]
    absent = wall(q="学103")
    assert absent["cards"] == [] and absent["total_pages"] == absent["total"] == 0 and absent["my_card"] == mine
    shuffled = [wall(seed=71, page=n) for n in range(1, 8)]
    assert shuffled[2] == wall(page=3, seed=71)
    assert shuffled[0]["cards"] != wall(seed=72)["cards"]
    assert sorted(c["user_id"] for batch in shuffled for c in batch["cards"]) == sorted(large_roster[:100])
    for batch in shuffled:
        assert batch["my_card"] == mine and batch["total_opted_in"] == 100
        assert all(key not in str(batch) for key in ("balance", "total_stars", "rank", "score"))


def test_market_social_query_limits(client: TestClient, classroom: dict, student: dict) -> None:
    for route, invalid in (("star-ranking", [{"page": 0}, {"page_size": 51}, {"q": "松" * 41}]),
                           ("photo-wall", [{"page_size": 0}, {"page_size": 49}, {"filter": "private"}, {"seed": 0}])):
        for params in invalid:
            response = client.get("/api/market/" + route, headers=student["headers"], params={"classroom_id": classroom["id"], **params})
            assert response.status_code == 422


def test_arena_answer_and_chapter_clear_do_not_mint_coins(client: TestClient, db: Session, bank: tuple, student: dict) -> None:  # noqa: F811
    room, make_question = bank
    question = make_question("market-arena-only", kind="fill")
    mark_first_chapter_cleared(db, student["id"], room.id)
    scope = {"classroom_id": room.id}
    route = "/api/training-arena/sessions"
    headers = student["headers"]
    result = client.post(route, headers=headers, json={**scope, "kinds": ["fill"], "chapter_ids": [179]})
    result.raise_for_status()
    row = result.json()["session"]
    item = next(i for i in row["items"] if i["question_id"] == question.id)
    reply = client.post(f"{route}/{row['id']}/submit", headers=headers,
                        json={**scope, "round_item_id": item["id"], "answer": "A", "idempotency_key": "arena-market-zero"})
    reply.raise_for_status()
    assert client.get("/api/market/state", params=scope, headers=headers).json()["wallet"]["balance"] == 0
    assert db.scalar(select(func.count()).select_from(CurrencyLedger)) == 0


def test_market_relocates_for_pending_amendment(client: TestClient, db: Session, classroom: dict, student: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    db.add(Activity(id="reopened-market-boss", chapter_id=179, kind="assessment", title="补答", content={"published": True}))
    db.flush()
    db.add(AssessmentAttempt(user_id=uid, classroom_id=cid, activity_id="reopened-market-boss", state="reopened", question_ids=["new"]))
    db.merge(PlayerPosition(user_id=uid, classroom_id=cid, chapter_id=None, map_key="market_cottage", tile_x=9, tile_y=9, direction="down"))
    db.commit()
    world = client.get("/api/world", params={"classroom_id": cid}, headers=headers).json()
    assert (world["player"]["map_key"], world["current_chapter_id"], world["relocated_reason"]) == ("town_hub", 179, "assessment_amended")
    again = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "enter"}, headers=headers).json()["world"]
    assert again["relocated_reason"] == "assessment_amended" and again["player"]["map_key"] == "town_hub"


def test_market_upgrade_and_concurrent_spending(tmp_path: Path, db: Session, student: dict, classroom: dict) -> None:
    # Recreate the pre-market schema before replaying all later migrations.
    _, url, engine = _clone_fixture_sqlite(tmp_path, db, "pre-market.sqlite")
    uid, cid = student["id"], classroom["id"]
    with engine.begin() as conn:
        for table in ("student_preferences", "currency_ledger", "user_market_profiles", "user_market_items",
                      "player_market_anchors", "cottage_code_frames", "cottage_placements", "cottage_layouts", "course_studio_papers"):
            conn.exec_driver_sql(f"DROP TABLE IF EXISTS {table}")
        conn.exec_driver_sql("CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)")
        conn.exec_driver_sql("INSERT INTO alembic_version VALUES ('fd261205aa01')")
    with Session(engine) as session:
        mark_first_chapter_cleared(session, uid, cid)
        add_stars(session, uid, cid, tasks=1)
    with engine.begin() as conn:
        conn.exec_driver_sql("ALTER TABLE questions DROP COLUMN structure")
        conn.exec_driver_sql("ALTER TABLE questions ADD COLUMN interactive JSON")
    migrate(url, "upgrade", "head")
    with Session(engine) as session:
        # Verify the migration itself backfilled ledger rows before calling ledger.wallet/sync.
        assert session.scalar(text("select count(*) from currency_ledger where source_type = 'star_gain'")) == 3
        assert ledger.wallet(session, uid, cid)["balance"] == 60
        ledger.ensure_star_coins_synced(session, uid, cid)
        session.commit()
        assert session.scalar(text("select count(*) from currency_ledger")) == 3
    start = Barrier(2)
    def buy(item_id: str) -> int:
        with Session(engine) as session:
            user = session.get(User, uid)
            start.wait(timeout=10)
            state = load_chapter_world(session, user, cid)
            try:
                service.purchase(state, item_id, item_id)
            except HTTPException as exc:
                return exc.status_code
            session.commit()
            return 200
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(buy, ["bamboo_mist", "autumn_maple"])) == [200, 409]
    with Session(engine) as session:
        assert service.wallet(session, uid, cid)["balance"] == 10
        assert session.scalar(select(func.count()).select_from(UserMarketItem)) == 1
        assert not session.execute(text("PRAGMA foreign_key_check")).all()
    engine.dispose()


def test_furniture_assets_and_variants() -> None:
    root = Path(__file__).resolve().parents[2] / "frontend/public"
    catalog = CATALOG["furniture"]
    assert len({f["id"] for f in catalog}) == len(catalog)
    plants = [v["id"] for f in catalog if f["category_group"] == "plant" for v in f["variants"]]
    assert sorted(plants) == [f"potted_plant_{n:02}" for n in range(1, 16)]
    assert [v["id"] for f in catalog if f["id"] == "furn_book_stack" for v in f["variants"]] == [f"book_{n:02}" for n in range(1, 8)]
    for spec in catalog:
        assert 1 <= spec["max_owned"] <= 6 and spec["footprint_w"] > 0 and spec["footprint_d"] > 0
        for art in [spec, *spec["variants"]]:
            with Image.open(root / art["asset"].lstrip("/")) as image:
                assert image.format == "PNG"
                if frame := art.get("frame"):
                    x, y, w, h = (frame[k] for k in ("x", "y", "w", "h"))
                    assert 0 <= x < x + w <= image.width and 0 <= y < y + h <= image.height
                    assert image.crop((x, y, x + w, y + h)).convert("RGBA").getchannel("A").getbbox()


def test_presets_purchase_apply_and_world(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=40)
    scope = {"classroom_id": cid}
    route = "/api/market/cottage/layout"
    state = client.get(route, headers=headers, params=scope).json()
    assert (state["version"], state["preset_key"], state["items"]) == (0, None, [])
    assert state["owned_quantities"] == {}
    assert [p["key"] for p in state["presets"]] == ["minimal_warm", "botanical_forest", "midnight_study"]
    prices = {f["id"]: f["price"] for f in state["furniture_catalog"]}
    for version, preset in enumerate(state["presets"]):
        counts = Counter(i["item_id"] for i in preset["items"])
        missing = [{"item_id": i, "count": n - state["owned_quantities"].get(i, 0)}
                   for i, n in counts.items() if n > state["owned_quantities"].get(i, 0)]
        body = {**scope, "version": version, "preset_key": preset["key"], "items": preset["items"]}
        assert client.put(route, headers=headers, json=body).status_code == 422
        order = {**scope, "items": missing, "idempotency_key": preset["key"]}
        balance = service.wallet(db, uid, cid)["balance"]
        bought = client.post("/api/market/purchase-batch", headers=headers, json=order)
        assert bought.status_code == 200, bought.text
        assert bought.json()["wallet"]["balance"] == balance - sum(prices[i["item_id"]] * i["count"] for i in missing)
        replay = client.post("/api/market/purchase-batch", headers=headers, json={**order, "items": list(reversed(missing))})
        assert replay.json()["wallet"] == bought.json()["wallet"]
        saved = client.put(route, headers=headers, json=body)
        assert saved.status_code == 200, saved.text
        state = saved.json()
        assert state["version"] == version + 1 and state["preset_key"] == preset["key"]
        assert [(i["item_id"], i["x"], i["y"]) for i in state["items"]] == [(i["item_id"], i["x"], i["y"]) for i in preset["items"]]
        stale = client.put(route, headers=headers, json={**body, "items": []})
        assert stale.status_code == 409 and stale.json()["detail"] == "布局已在其他窗口更新，请刷新最新布局"
        decor = client.get("/api/world", headers=headers, params=scope).json()["cottage_decor"]
        assert decor["layout"] == {k: state[k] for k in ("version", "preset_key", "items")}
        assert decor["code_frames"] == [] and "trophy_ch1_clear" in [t["id"] for t in decor["trophies"] if t["unlocked"]]
    before_reset = db.get(CottageLayout, (uid, cid))
    assert before_reset.version == 3
    assert reset_students_progress(db, db.get(Classroom, cid), [uid])["cottage_layouts"] == 1
    db.commit()
    assert db.get(CottageLayout, (uid, cid)) is None


def test_quantity_limits_and_batch_rollback(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=3)

    def post(path: str, key: str, **values: Any):
        return client.post("/api/market/" + path, headers=student["headers"], json=dict(classroom_id=cid, idempotency_key=key, **values))

    chair = "furn_wood_chair"
    for key, expected in [("first", 1), ("first", 1), ("second", 2)]:
        assert post("purchase", key, item_id=chair).json()["owned_quantities"][chair] == expected
    batch = [dict(item_id=chair, count=2), dict(item_id=chair, count=2)]
    assert post("purchase-batch", "batch", items=[*batch, dict(item_id="furn_stool", count=1)]).status_code == 409
    assert ledger.wallet(db, uid, cid)["balance"] == 120
    assert post("purchase-batch", "batch", items=batch).json()["owned_quantities"][chair] == 6
    assert post("purchase-batch", "batch", items=[dict(item_id=chair, count=4)]).json()["wallet"]["balance"] == 0
    assert post("purchase-batch", "batch", items=[dict(item_id=chair, count=3)]).status_code == 409
    response = post("purchase", "over-limit", item_id=chair)
    assert response.status_code == 409 and "最多可拥有 6 件" in response.json()["detail"]
    assert post("purchase", "first", item_id=chair).json()["owned_quantities"][chair] == 6
    assert post("purchase-batch", "free", items=[dict(item_id="original", count=1)]).status_code == 422
    assert post("purchase-batch", "zero", items=[dict(item_id=chair, count=0)]).status_code == 422
    assert post("purchase-batch", "cap", items=[dict(item_id="furn_stool", count=1), dict(item_id=chair, count=1)]).status_code == 409
    assert db.get(UserMarketItem, (uid, cid, "furn_stool")) is None
    assert db.scalar(select(func.count()).select_from(CurrencyLedger).filter_by(source_type="purchase")) == 3


def test_grid_rules_and_blocked_walkway(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    mark_first_chapter_cleared(db, uid, cid)
    for item in CATALOG["furniture"]:
        db.add(UserMarketItem(user_id=uid, classroom_id=cid, item_id=item["id"], quantity=item["max_owned"]))
    db.commit()
    def tile(key, x, y, variant=None):
        return dict(item_id="furn_" + key, x=x, y=y, variant=variant)

    def save(items, version=0):
        return client.put("/api/market/cottage/layout", headers=student["headers"], json=dict(classroom_id=cid, version=version, items=items))

    # All four sides of the gallery are sealed, but no reserved cell is occupied.
    sealed = [tile("stool", x, y) for x, y in [(8, 4), (10, 4), (9, 3), (9, 5)]]
    result = save(sealed)
    assert result.status_code == 422 and result.json()["detail"] == "家具摆放挡住了通道，请留出通往北墙展馆的走道"
    for invalid in (
        [tile("stool", 8, 11)], [tile("side_table", 9, 12)], [tile("stool", 9, 4)], [tile("workbench", 6, 11)],
        [tile("rug_warm", 0, 7)], [tile("rug_warm", 14, 7)], [tile("rug_warm", 4, 3)], [tile("stool", 16, 13)],
        [tile("wall_painting", 4, 2)], [tile("wall_clock", 13, 3)], [tile("wall_slate", 12, 2)],
        [tile("wall_clock", 2, 2), tile("wall_painting", 1, 2)],
        [tile("rug_warm", 1, 7), tile("rug_runner", 5, 7)], [tile("side_table", 3, 7), tile("stool", 4, 7)],
        [tile("book_stack", 4, 7)], [tile("stool", 4, 7), tile("book_stack", 4, 7)],
        [tile("book_stack", 4, 7), tile("side_table", 3, 7), tile("book_stack", 4, 7)],
        [tile("plant_pine_l", 4, 7, "potted_plant_04")], [tile("stool", 4, 7, "unused")],
        [tile("stool", x, 7) for x in range(1, 8)], [tile("stool", 1, 7)] * 41,
        [dict(item_id="trophy_ch1_clear", x=1, y=2)], [tile("stool", True, 6)],
    ):
        assert save(invalid).status_code == 422, invalid
    valid = [tile("book_stack", 4, 6, "book_07"), tile("desk_walnut", 3, 7), tile("rug_warm", 3, 7),
             tile("plant_pine_l", 2, 7, "potted_plant_03"), tile("stool", 1, 2), tile("stool", 16, 12),
             tile("wall_clock", 1, 2)]
    saved = save(valid)
    assert saved.status_code == 200, saved.text
    placed = saved.json()["items"]
    assert len({i["instance_id"] for i in placed}) == len(placed)
    assert [i["layer"] for i in placed[:3]] == ["tabletop", "furniture", "floor"]
    assert placed[0]["variant"] == "book_07"
    # An old client editing one slot must preserve the free layout in the other cells.
    legacy = client.post("/api/market/cottage/place", headers=student["headers"],
                         json=dict(classroom_id=cid, slot="lamp_corner", item_id="furn_lamp_warm")).json()
    assert legacy["placements"] == {"lamp_corner": "furn_lamp_warm"}
    assert legacy["layout"]["items"][:-1] == placed
    assert save([], version=2).json()["items"] == []


def test_old_slots_migrate_and_two_windows_save(tmp_path: Path, db: Session, student: dict, classroom: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    mark_first_chapter_cleared(db, uid, cid)
    other = Classroom(name="迁移对照班", course_id=classroom["course_id"], join_code="cottage-migrate")
    db.add(other)
    db.commit()
    _, url, engine = _clone_fixture_sqlite(tmp_path, db, "occupied-cottage.sqlite")
    migrate(url, "stamp", "ff261208aa02")
    migrate(url, "downgrade", "fe261208aa01")
    old = {
        "rug_center": ("furn_rug_warm", 8, 7), "desk_corner": ("furn_desk_walnut", 3, 8),
        "plant_left": ("furn_plant_pine_l", 2, 4), "plant_right": ("furn_plant_bloom_r", 15, 4),
        "bookshelf_wall": ("furn_scroll_stand", 14, 3), "lamp_corner": ("furn_tailor_mirror", 15, 9),
    }
    with engine.begin() as conn:
        for scope, slots in [(cid, old), (other.id, {"lamp_corner": ("furn_lamp_warm", 15, 9)})]:
            for slot, (item_id, _, _) in slots.items():
                conn.exec_driver_sql("INSERT INTO user_market_items (user_id,classroom_id,item_id) VALUES (?,?,?)", (uid, scope, item_id))
                conn.exec_driver_sql("INSERT INTO cottage_placements (user_id,classroom_id,slot,item_id) VALUES (?,?,?,?)",
                                     (uid, scope, slot, item_id))
    migrate(url, "upgrade", "ff261208aa02")
    with Session(engine) as session:
        state = load_chapter_world(session, session.get(User, uid), cid)
        layout = service.layout_payload(state)
        assert layout["version"] == 0 and layout["preset_key"] is None
        assert {(i["item_id"], i["x"], i["y"]) for i in layout["items"]} == set(old.values())
        assert all(layout["owned_quantities"][item_id] == 1 for item_id, _, _ in old.values())
        assert service.validate_layout(layout["items"], layout["owned_quantities"]) == layout["items"]
        assert session.get(CottageLayout, (uid, other.id)).items[0]["item_id"] == "furn_lamp_warm"
        assert not session.execute(text("PRAGMA foreign_key_check")).all()

    start = Barrier(2)
    def move(x: int) -> int:
        with Session(engine) as session:
            user = session.get(User, uid)
            start.wait(timeout=10)
            state = load_chapter_world(session, user, cid)
            try:
                service.save_layout(state, 0, None, [dict(item_id="furn_rug_warm", x=x, y=6)])
            except HTTPException as exc:
                return exc.status_code
            session.commit()
            return 200
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(move, [1, 5])) == [200, 409]
    with Session(engine) as session:
        row = session.get(CottageLayout, (uid, cid))
        assert row.version == 1 and len(row.items) == 1 and row.items[0]["x"] in (1, 5)
        assert session.get(CottageLayout, (uid, other.id)).version == 0
    engine.dispose()


def test_eligible_codes_pagination_search_and_dedup(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    ch1 = db.get(Chapter, 179)
    ch2 = db.get(Chapter, 180)
    act1 = Activity(id="elig-act-1", chapter_id=ch1.id, kind="practice", title="第一章编程练习", content={"practice_kind": "programming"})
    act2 = Activity(id="elig-act-2", chapter_id=ch2.id, kind="practice", title="第二章编程练习", content={"practice_kind": "programming"})
    db.add_all([act1, act2])
    for i in range(1, 26):
        chapter_act = act1 if i <= 15 else act2
        q = Question(id=f"elig-q-{i:02}", title=f"练习题 {i:02}" + (" 递归" if i == 20 else ""), kind="python", prompt="p")
        db.add(q)
        db.add(Submission(id=f"elig-sub-{i:02}-a", user_id=uid, classroom_id=cid, activity_id=chapter_act.id,
                          question_id=q.id, idempotency_key=f"elig-sub-{i:02}-a", mode="submit", status="accepted", code=f"print('v1-{i}')"))
        if i <= 10:
            db.add(Submission(id=f"elig-sub-{i:02}-b", user_id=uid, classroom_id=cid, activity_id=chapter_act.id,
                              question_id=q.id, idempotency_key=f"elig-sub-{i:02}-b", mode="submit", status="accepted", code=f"print('v2-{i}')"))
    db.commit()

    def fetch(**params):
        resp = client.get("/api/market/cottage/eligible-codes", params={"classroom_id": cid, **params}, headers=headers)
        assert resp.status_code == 200, resp.text
        return resp.json()

    p1 = fetch(page=1, page_size=10)
    p3 = fetch(page=3, page_size=10)
    assert p1["total"] == 25 and p1["total_submissions"] == 35 and p1["unique_questions"] == 25
    assert p1["total_pages"] == 3 and len(p1["items"]) == 10 and len(p3["items"]) == 5
    by_q = {it["question_id"]: it for it in (*p1["items"], *fetch(page=2, page_size=10)["items"], *p3["items"])}
    assert by_q["elig-q-01"]["attempt_count"] == 2 and by_q["elig-q-01"]["submission_id"] == "elig-sub-01-b"
    assert by_q["elig-q-20"]["attempt_count"] == 1

    # Search matches question_title only (not code body or chapter title).
    searched = fetch(q="递归")
    assert [it["question_id"] for it in searched["items"]] == ["elig-q-20"]
    assert fetch(q="v2-5")["items"] == []
    assert fetch(q="第二章")["items"] == []


def test_market_transition_inline_source_position_and_fast_path(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    # Locked market still rejects inline source transitions with 403.
    locked = client.post(
        "/api/world/transition",
        json={
            "classroom_id": cid,
            "portal_id": "market_cottage_door",
            "source_map_key": "market_hub",
            "source_tile_x": 38,
            "source_tile_y": 17,
            "source_direction": "up",
        },
        headers=headers,
    )
    assert locked.status_code == 403

    mark_first_chapter_cleared(db, uid, cid)
    enter = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "enter"}, headers=headers)
    assert enter.status_code == 200 and enter.json()["player"]["map_key"] == "market_hub"

    # Incomplete source fields fail validation.
    incomplete = client.post(
        "/api/world/transition",
        json={"classroom_id": cid, "portal_id": "market_cottage_door", "source_map_key": "market_hub"},
        headers=headers,
    )
    assert incomplete.status_code == 422

    # Out-of-range source coordinates still fail proximity check.
    far = client.post(
        "/api/world/transition",
        json={
            "classroom_id": cid,
            "portal_id": "market_cottage_door",
            "source_map_key": "market_hub",
            "source_tile_x": 24,
            "source_tile_y": 32,
            "source_direction": "up",
        },
        headers=headers,
    )
    assert far.status_code == 422

    # Spoofing a different source map while persisted on market_hub is rejected.
    wrong_map = client.post(
        "/api/world/transition",
        json={
            "classroom_id": cid,
            "portal_id": "market_cottage_exit",
            "source_map_key": "market_cottage",
            "source_tile_x": 9,
            "source_tile_y": 12,
            "source_direction": "down",
        },
        headers=headers,
    )
    assert wrong_map.status_code == 422

    # Valid inline source enters market_cottage in a single POST without a preceding PUT /world/position.
    entered = client.post(
        "/api/world/transition",
        json={
            "classroom_id": cid,
            "portal_id": "market_cottage_door",
            "source_map_key": "market_hub",
            "source_tile_x": 38,
            "source_tile_y": 17,
            "source_direction": "up",
        },
        headers=headers,
    )
    assert entered.status_code == 200, entered.text
    assert entered.json()["player"]["map_key"] == "market_cottage"
    assert entered.json()["world"]["market"]["in_market"] is True

    # Valid inline source exits market_cottage back to market_hub in a single POST.
    exited = client.post(
        "/api/world/transition",
        json={
            "classroom_id": cid,
            "portal_id": "market_cottage_exit",
            "source_map_key": "market_cottage",
            "source_tile_x": 9,
            "source_tile_y": 12,
            "source_direction": "down",
        },
        headers=headers,
    )
    assert exited.status_code == 200, exited.text
    assert exited.json()["player"]["map_key"] == "market_hub"
    assert db.get(PlayerPosition, (uid, cid)).map_key == "market_hub"


def test_zen_scrolls_redact_unowned_and_unlock_on_purchase(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=1)
    state = client.get("/api/market/state", params={"classroom_id": cid}, headers=headers).json()
    first = state["zen_scrolls"][0]
    assert first["id"] == "zen_01" and first["owned"] is False
    for secret_key in ("en_line", "zh_line", "explanation", "bad_code", "good_code"):
        assert secret_key not in first or first[secret_key] == ""
    catalog_zen = next(item for item in state["catalog"] if item["id"] == "zen_01")
    assert catalog_zen["description"] == "" and "en_line" not in (catalog_zen.get("meta") or {})

    bought = client.post(
        "/api/market/purchase",
        json={"classroom_id": cid, "item_id": "zen_01", "idempotency_key": "zen-unlock-1"},
        headers=headers,
    )
    assert bought.status_code == 200, bought.text
    scrolls = {s["id"]: s for s in bought.json()["zen_scrolls"]}
    assert scrolls["zen_01"]["owned"] is True and scrolls["zen_01"]["en_line"] and scrolls["zen_01"]["good_code"]
    assert scrolls["zen_02"]["owned"] is False and not scrolls["zen_02"].get("en_line")


def test_true_first_chapter_lock_and_revoked_demo_pass_relocation(db: Session, client: TestClient, teacher: dict, classroom: dict) -> None:
    cid = classroom["id"]
    preview = client.post(f"/api/teacher/classrooms/{cid}/town-session", headers=teacher["headers"]).json()
    p_headers = {"Authorization": "Bearer " + preview["access_token"]}
    p_uid = preview["user"]["id"]
    # Pause chapter 1 while chapter 2 is open and cleared; market must stay locked without demo_pass.
    db.get(ChapterRelease, (cid, 179)).status = "paused"
    db.merge(ChapterProgressState(user_id=p_uid, classroom_id=cid, chapter_id=180, chapter_cleared_at=now()))
    db.commit()
    locked_travel = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "enter"}, headers=p_headers)
    assert locked_travel.status_code == 403

    # Enable demo_pass, enter market, then revoke demo_pass and verify /world relocates cleanly out of market.
    client.post("/api/teacher-town/experience/demo-pass", json={"classroom_id": cid, "enabled": True}, headers=p_headers).raise_for_status()
    entered = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "enter"}, headers=p_headers)
    assert entered.status_code == 200 and entered.json()["player"]["map_key"] == "market_hub"

    client.post("/api/teacher-town/experience/demo-pass", json={"classroom_id": cid, "enabled": False}, headers=p_headers).raise_for_status()
    world = client.get("/api/world", params={"classroom_id": cid}, headers=p_headers).json()
    assert world["player"]["map_key"] == "town_hub"
    assert world["market"]["unlocked"] is False
    assert all(not access["can_enter"] for key, access in world["building_access"].items() if key.startswith("market_"))


def test_chapter_reset_prunes_frames_titles_and_paid_bounties(db: Session, client: TestClient, student: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    ch1 = db.get(Chapter, 179)
    ch2 = db.get(Chapter, 180)
    act1 = Activity(id="rst-act-1", chapter_id=ch1.id, kind="practice", title="第一章编程", content={"practice_kind": "programming", "published": True})
    act2 = Activity(id="rst-act-2", chapter_id=ch2.id, kind="practice", title="第二章编程", content={"practice_kind": "programming", "published": True})
    q1 = Question(id="rst-q-1", title="题一", kind="python", prompt="p1")
    q2 = Question(id="rst-q-2", title="题二", kind="python", prompt="p2")
    db.add_all([act1, act2, q1, q2])
    db.flush()
    save_best(db, uid, cid, ch1.id, act1.id, "programming", 3, accuracy=100)
    add_stars(db, uid, cid, tasks=5, chapter_id=ch2.id)
    db.add_all([
        Submission(id="rst-sub-1", user_id=uid, classroom_id=cid, activity_id=act1.id, question_id=q1.id,
                   mode="submit", status="accepted", code="print(1)", idempotency_key="rst-sub-1"),
        Submission(id="rst-sub-2", user_id=uid, classroom_id=cid, activity_id=act2.id, question_id=q2.id,
                   mode="submit", status="accepted", code="print(2)", idempotency_key="rst-sub-2"),
    ])
    db.commit()

    # Frame one Ch1 submission and one Ch2 submission, and equip pine_freshman title.
    f1 = client.post("/api/market/cottage/frame-code", headers=headers, json=dict(
        classroom_id=cid, slot="frame_1", submission_id="rst-sub-1", title="一章代码", idempotency_key="f1",
    ))
    f2 = client.post("/api/market/cottage/frame-code", headers=headers, json=dict(
        classroom_id=cid, slot="frame_2", submission_id="rst-sub-2", title="二章代码", idempotency_key="f2",
    ))
    assert f1.status_code == 200 and f2.status_code == 200
    assert "wallet" in f1.json()
    client.post("/api/market/appearance", headers=headers, json=dict(classroom_id=cid, title_id="pine_freshman")).raise_for_status()
    client.post("/api/world/market-travel", headers=headers, json=dict(classroom_id=cid, direction="enter")).raise_for_status()
    balance_before = service.wallet(db, uid, cid)["balance"]

    # Reset ONLY chapter 1 (keeping chapter 2 & wallet intact).
    reset_students_progress(db, db.get(Classroom, cid), [uid], chapter_ids=[ch1.id])
    db.commit()

    assert service.wallet(db, uid, cid)["balance"] == balance_before
    # Ch1 frame removed, Ch2 frame survives, invalidated pine_freshman title pruned, player relocated out of market.
    frames = client.get("/api/market/state", params={"classroom_id": cid}, headers=headers).json()["cottage_decor"]["code_frames"]
    assert [f["slot"] for f in frames] == ["frame_2"]
    assert db.get(UserMarketProfile, (uid, cid)).title_id is None
    assert db.get(PlayerPosition, (uid, cid)).map_key == "town_hub"

    # Re-earning already-paid act1 stars must not advertise duplicate bounty reward.
    bounties = client.get("/api/market/bounties", params={"classroom_id": cid}, headers=headers).json()["items"]
    act1_bounty = next((b for b in bounties if b["task_key"] == act1.id), None)
    assert act1_bounty is None or act1_bounty["potential_coins"] == 0


def test_market_walkability_and_travel_guards(db: Session, client: TestClient, student: dict, teacher: dict, classroom: dict) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    mark_first_chapter_cleared(db, uid, cid)
    # Teacher cannot use student market-travel endpoint.
    assert client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "enter"}, headers=teacher["headers"]).status_code == 403
    # Return when already outside market is idempotent.
    outside_return = client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "return"}, headers=headers)
    assert outside_return.status_code == 200 and outside_return.json()["player"]["map_key"] == "town_hub"

    client.post("/api/world/market-travel", json={"classroom_id": cid, "direction": "enter"}, headers=headers).raise_for_status()
    # Blocked collision tile (13, 2) in market_hub rejected by PUT /world/position.
    blocked_pos = client.put(
        "/api/world/position",
        json={"classroom_id": cid, "map_key": "market_hub", "tile_x": 13, "tile_y": 2, "direction": "down"},
        headers=headers,
    )
    assert blocked_pos.status_code == 422

    # Place a blocking desk in cottage and verify moving onto its footprint is rejected.
    db.add(UserMarketItem(user_id=uid, classroom_id=cid, item_id="furn_desk_walnut", quantity=1))
    db.commit()
    client.put(
        "/api/market/cottage/layout",
        json={"classroom_id": cid, "version": 0, "items": [{"item_id": "furn_desk_walnut", "x": 5, "y": 7}]},
        headers=headers,
    ).raise_for_status()
    client.post(
        "/api/world/transition",
        json={"classroom_id": cid, "portal_id": "market_cottage_door", "source_map_key": "market_hub",
              "source_tile_x": 38, "source_tile_y": 17, "source_direction": "up"},
        headers=headers,
    ).raise_for_status()
    assert client.put(
        "/api/world/position",
        json={"classroom_id": cid, "map_key": "market_cottage", "tile_x": 5, "tile_y": 7, "direction": "up"},
        headers=headers,
    ).status_code == 422
    # North wall gallery row y=2 is non-walkable in market_cottage, while y=3 directly in front is walkable.
    assert client.put(
        "/api/world/position",
        json={"classroom_id": cid, "map_key": "market_cottage", "tile_x": 9, "tile_y": 2, "direction": "up"},
        headers=headers,
    ).status_code == 422
    assert client.put(
        "/api/world/position",
        json={"classroom_id": cid, "map_key": "market_cottage", "tile_x": 9, "tile_y": 3, "direction": "up"},
        headers=headers,
    ).status_code == 200


def test_market_migration_downgrade_safety(tmp_path: Path, db: Session, student: dict, classroom: dict) -> None:
    uid, cid = student["id"], classroom["id"]
    mark_first_chapter_cleared(db, uid, cid)
    # ff261208aa02 blocks lossy downgrade when multi-item or quantity>1 exists,
    # and fe261208aa01 restores players parked in market back to their anchor!
    _, url, engine = _clone_fixture_sqlite(tmp_path, db, "downgrade-check.sqlite")
    migrate(url, "stamp", "ff261208aa02")
    with Session(engine) as session:
        session.merge(UserMarketItem(user_id=uid, classroom_id=cid, item_id="furn_stool", quantity=2))
        session.commit()
    engine.dispose()
    blocked = migrate(url, "downgrade", "fe261208aa01", check=False)
    assert blocked.returncode != 0 and "无法无损降级" in blocked.stderr
    with Session(engine) as session:
        session.get(UserMarketItem, (uid, cid, "furn_stool")).quantity = 1
        session.merge(PlayerMarketAnchor(user_id=uid, classroom_id=cid, chapter_id=179, map_key="library", tile_x=6, tile_y=5, direction="left"))
        session.merge(PlayerPosition(user_id=uid, classroom_id=cid, chapter_id=None, map_key="market_cottage", tile_x=9, tile_y=9, direction="down"))
        session.commit()
    engine.dispose()
    migrate(url, "downgrade", "fd261205aa01")
    with Session(engine) as session:
        pos = session.get(PlayerPosition, (uid, cid))
        assert (pos.chapter_id, pos.map_key, pos.tile_x, pos.tile_y, pos.direction) == (179, "library", 6, 5, "left")
    engine.dispose()


def test_chapter_tasks_returns_synced_wallet_idempotently(
    db: Session, client: TestClient, classroom: dict, student: dict, teacher: dict
) -> None:
    uid, cid = student["id"], classroom["id"]
    headers = student["headers"]
    scope = {"classroom_id": cid}

    initial = client.get("/api/chapter-tasks", params=scope, headers=headers)
    assert initial.status_code == 200, initial.text
    assert initial.json()["wallet"] == {
        "balance": 0,
        "total_earned": 0,
        "total_spent": 0,
        "coins_per_star": 20,
    }

    # Unsynced stars in TaskStarBest are reconciled and returned immediately by GET /api/chapter-tasks.
    add_stars(db, uid, cid, tasks=1)
    for _ in range(2):
        after_unsynced = client.get("/api/chapter-tasks", params=scope, headers=headers)
        assert after_unsynced.status_code == 200, after_unsynced.text
        wallet = after_unsynced.json()["wallet"]
        assert wallet["balance"] == 60
        assert wallet["total_earned"] == 60
        assert wallet["total_spent"] == 0
    assert db.scalar(select(func.count()).select_from(CurrencyLedger).filter_by(user_id=uid, classroom_id=cid)) == 3

    # Additional stars earned via save_best are reflected right away without duplicate minting.
    save_best(db, uid, cid, 179, "ch1-live-coin", "coding", 2, accuracy=80)
    db.commit()
    for _ in range(2):
        after_save = client.get("/api/chapter-tasks", params=scope, headers=headers)
        assert after_save.status_code == 200, after_save.text
        wallet = after_save.json()["wallet"]
        assert wallet["balance"] == 100
        assert wallet["total_earned"] == 100
    assert db.scalar(select(func.count()).select_from(CurrencyLedger).filter_by(user_id=uid, classroom_id=cid)) == 5

    # Demo-pass preview student also commits synced star coins and receives wallet.
    preview = client.post(f"/api/teacher/classrooms/{cid}/town-session", headers=teacher["headers"]).json()
    p_headers = {"Authorization": "Bearer " + preview["access_token"]}
    p_uid = preview["user"]["id"]
    client.post("/api/teacher-town/experience/demo-pass", json={**scope, "enabled": True}, headers=p_headers).raise_for_status()
    add_stars(db, p_uid, cid, tasks=1)
    for _ in range(2):
        demo_resp = client.get("/api/chapter-tasks", params=scope, headers=p_headers)
        assert demo_resp.status_code == 200, demo_resp.text
        body = demo_resp.json()
        assert body["demo_pass"] is True
        assert body["wallet"]["balance"] == 60
        assert body["wallet"]["total_earned"] == 60
    assert db.scalar(select(func.count()).select_from(CurrencyLedger).filter_by(user_id=p_uid, classroom_id=cid)) == 3

    # Non-student role (teacher) does not mint coins or fail.
    teacher_resp = client.get("/api/chapter-tasks", params=scope, headers=teacher["headers"])
    assert teacher_resp.status_code == 200, teacher_resp.text
    assert teacher_resp.json().get("wallet") is None
    assert db.scalar(select(func.count()).select_from(CurrencyLedger).filter_by(user_id=teacher["id"], classroom_id=cid)) == 0


def test_pet_name_llm_moderation_allow_reject_cache_and_fail_closed(
    db: Session, client: TestClient, classroom: dict, student: dict, monkeypatch: pytest.MonkeyPatch,
) -> None:
    uid, cid, headers = student["id"], classroom["id"], student["headers"]
    clear_moderation_cache()
    calls: list[dict[str, Any]] = []
    outcomes: list[Any] = []

    class FakeClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        def __enter__(self) -> "FakeClient":
            return self

        def __exit__(self, *args: Any) -> None:
            return None

        def post(self, url: str, *, headers: dict[str, str], json: dict[str, Any]) -> Any:
            calls.append({"url": url, "headers": headers, "json": json})
            outcome = outcomes.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            status_code, body = outcome
            return httpx.Response(status_code, json=body) if isinstance(body, dict) else httpx.Response(status_code, text=body)

    monkeypatch.setattr(httpx, "Client", FakeClient)

    def post_appearance(**fields: Any) -> Any:
        return client.post("/api/market/appearance", headers=headers, json={"classroom_id": cid, **fields})

    # Locked student cannot invoke LLM moderation.
    db.add(Activity(id="mod-lock-boss", chapter_id=179, kind="assessment", title="测验", content={"published": True}))
    db.commit()
    assert post_appearance(pet_name_statement='name = "团子"').status_code == 403
    assert len(calls) == 0

    mark_first_chapter_cleared(db, uid, cid)
    add_stars(db, uid, cid, tasks=10)
    db.add(UserMarketItem(user_id=uid, classroom_id=cid, item_id="pet_bunny_snow", quantity=1))
    db.commit()

    # Student without an equipped/selected pet is rejected with 422 before calling LLM.
    assert post_appearance(pet_name_statement='name = "团子"').status_code == 422
    assert len(calls) == 0

    # Equipping a pet without naming does NOT require LLM configuration.
    monkeypatch.setattr(
        assistant_settings,
        "configuration",
        lambda _db=None, **kw: {"base_url": "https://llm.example/v1", "api_key": "", "model": ""},
    )
    assert post_appearance(pet_id="pet_bunny_snow").status_code == 200
    assert len(calls) == 0

    # Unconfigured LLM fails closed with 503 when attempting to set a pet name.
    unconfigured = post_appearance(pet_name_statement='name = "团子"')
    assert unconfigured.status_code == 503 and "未配置" in unconfigured.json()["detail"]
    assert len(calls) == 0

    # Configure LLM and verify allowed name -> 200, JSON data isolation, and cache reuse.
    monkeypatch.setattr(
        assistant_settings,
        "configuration",
        lambda _db=None, **kw: {"base_url": "https://llm.example/v1/", "api_key": "sk-test", "model": "fast-chat"},
    )
    outcomes.append((200, {"choices": [{"message": {"content": '{"ok": true}'}}]}))
    ok_resp = post_appearance(pet_name_statement='name = "Mochi"')
    assert ok_resp.status_code == 200, ok_resp.text
    assert ok_resp.json()["appearance"]["pet_name"] == "Mochi"
    assert len(calls) == 1
    assert calls[0]["url"] == "https://llm.example/v1/chat/completions"
    assert calls[0]["headers"] == {"Authorization": "Bearer sk-test"}
    assert "reasoning_effort" not in calls[0]["json"]
    assert json.loads(calls[0]["json"]["messages"][1]["content"]) == {"pet_name": "Mochi"}

    # Resubmitting identical name skips moderation completely (0 new calls).
    assert post_appearance(pet_name_statement='name = "Mochi"').status_code == 200
    assert len(calls) == 1

    # Case/NFKC equivalent name hits LRU cache (0 new calls).
    assert post_appearance(pet_name_statement='name = "mochi"').status_code == 200
    assert len(calls) == 1

    # Blocked name returns 422 friendly message (including markdown-fenced JSON) and caches rejection.
    outcomes.append((200, {"choices": [{"message": {"content": '```json\n{"ok": false}\n```'}}]}))
    blocked = post_appearance(pet_name_statement='name = "坏蛋名字"')
    assert blocked.status_code == 422 and "友善可爱" in blocked.json()["detail"]
    assert len(calls) == 2
    assert post_appearance(pet_name_statement='name = "坏蛋名字"').status_code == 422
    assert len(calls) == 2

    # Upstream safety filter (content_filter / refusal / HTTP 400 Content Exists Risk) rejects with 422.
    outcomes.extend([
        (200, {"choices": [{"finish_reason": "content_filter", "message": {"content": ""}}]}),
        (400, {"error": {"message": "Content Exists Risk"}}),
    ])
    assert post_appearance(pet_name_statement='name = "违禁词一"').status_code == 422
    assert post_appearance(pet_name_statement='name = "违禁词二"').status_code == 422
    assert len(calls) == 4

    # Transient timeout / HTTP 500 / malformed JSON fail closed with 503 and are NOT cached.
    outcomes.extend([
        httpx.ReadTimeout("timeout"),
        (500, {"error": "server error"}),
        (200, {"choices": [{"message": {"content": "not-json"}}]}),
        (200, {"choices": [{"message": {"content": '{"ok": "yes"}'}}]}),
        (200, {"choices": [{"message": {"content": '{"ok": true}'}}]}),
    ])
    for _ in range(4):
        assert post_appearance(pet_name_statement='name = "糯米团"').status_code == 503
    recovered = post_appearance(pet_name_statement='name = "糯米团"')
    assert recovered.status_code == 200 and recovered.json()["appearance"]["pet_name"] == "糯米团"
    assert len(calls) == 9
    assert calls[0]["json"]["max_tokens"] == 512
    clear_moderation_cache()
