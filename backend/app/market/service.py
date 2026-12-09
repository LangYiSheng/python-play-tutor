"""Market operations run in the learner transaction owned by the caller."""
from __future__ import annotations

from collections import Counter, deque
from collections.abc import Mapping, Sequence
from hashlib import sha256
import json
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException
from sqlalchemy import Select, case, delete, func, select, text, true
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.chapter_tasks.stars import chapter_definitions, chapter_metrics
from app.market.catalog import (
    CATALOG, COINS_PER_STAR, COTTAGE_PRESETS, FRAME_PRICE, FREE_ITEMS, FURNITURE, ITEMS, LEGACY_ANCHORS,
    LOCK_MESSAGE, MARKET_MAPS, SCROLL_IDS, SLOT_LABELS, SPRITES, catalog_payload,
)
from app.market.models import (
    CottageCodeFrame, CottageLayout, CottagePlacement, CurrencyLedger, PlayerMarketAnchor, UserMarketItem, UserMarketProfile,
)
from app.market.pet_name import parse_pet_name
from app.models import (
    Activity, Chapter, ChapterProgressState, Classroom, Membership, Question, Submission, TaskStarBest, TownPreviewStudent, User,
)
from app.teaching.world.rules import reachable_cells

if TYPE_CHECKING:
    from app.teaching.world.fixed import ChapterWorld


def award_star_coins(db: Session, user_id: int, classroom_id: int, chapter_id: int, task_key: str,
                     previous: int, best: int) -> None:
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    rows = [dict(user_id=user_id, classroom_id=classroom_id, source_type="star_gain", amount=COINS_PER_STAR,
                 source_key=f"star:{chapter_id}:{task_key}:{level}", note="任务升星") for level in range(previous + 1, best + 1)]
    if rows:
        db.execute(insert(CurrencyLedger).values(rows).on_conflict_do_nothing(
            index_elements=["user_id", "classroom_id", "source_type", "source_key"]))


def ensure_star_coins_synced(db: Session, user_id: int, classroom_id: int) -> None:
    db.flush()
    db.execute(text("""
        INSERT INTO currency_ledger (user_id, classroom_id, source_type, source_key, amount, note, created_at)
        SELECT :uid, :cid, 'star_gain', earned.star_key, :amount, '任务升星', earned.updated_at
        FROM (
            SELECT 'star:' || CAST(chapter_id AS VARCHAR) || ':' || task_key || ':' || CAST(level AS VARCHAR) AS star_key, updated_at
            FROM task_star_bests CROSS JOIN (SELECT 1 AS level UNION ALL SELECT 2 UNION ALL SELECT 3) AS levels
            WHERE user_id = :uid AND classroom_id = :cid AND level <= best_stars
        ) AS earned
        WHERE NOT EXISTS (
            SELECT 1 FROM currency_ledger
            WHERE user_id = :uid AND classroom_id = :cid AND source_type = 'star_gain' AND source_key = earned.star_key
        )
        ON CONFLICT (user_id, classroom_id, source_type, source_key) DO NOTHING
    """), dict(uid=user_id, cid=classroom_id, amount=COINS_PER_STAR))


def wallet(db: Session, user_id: int, classroom_id: int, *, sync_coins: bool = True) -> dict[str, int]:
    if sync_coins:
        ensure_star_coins_synced(db, user_id, classroom_id)
    earned, spent = db.execute(select(
        func.sum(case((CurrencyLedger.amount > 0, CurrencyLedger.amount), else_=0)),
        func.sum(case((CurrencyLedger.amount < 0, -CurrencyLedger.amount), else_=0)),
    ).filter_by(user_id=user_id, classroom_id=classroom_id)).one()
    earned, spent = earned or 0, spent or 0
    return dict(balance=earned - spent, total_earned=earned, total_spent=spent, coins_per_star=COINS_PER_STAR)


def first_course_chapter(db: Session, room: Classroom) -> Chapter | None:
    return db.scalar(
        select(Chapter)
        .where(
            Chapter.course_instance_id == room.course_id,
            Chapter.owner_id.is_(None) | (Chapter.owner_id == room.teacher_id),
            Chapter.deleted_at.is_(None),
        )
        .order_by(Chapter.order_index, Chapter.id)
        .limit(1)
    )


def first_chapter_cleared(db: Session, user_id: int, room: Classroom) -> bool:
    first = first_course_chapter(db, room)
    if first is None:
        return False
    saved = db.get(ChapterProgressState, (user_id, room.id, first.id))
    if saved and saved.chapter_cleared_at:
        return True
    return bool(chapter_metrics(db, user_id, room, first)[0]["chapter_cleared"])


def first_cleared(state: ChapterWorld) -> bool:
    if getattr(state, "_first_cleared", False):
        return True
    cleared = first_chapter_cleared(state.db, state.user.id, state.room)
    if cleared:
        state._first_cleared = True  # type: ignore[attr-defined]
    return cleared


def market_unlocked(state: ChapterWorld) -> bool:
    return bool(state.demo_pass or first_cleared(state))


def require_unlocked(state: ChapterWorld) -> None:
    if not market_unlocked(state):
        raise HTTPException(403, LOCK_MESSAGE)


def market_cell_walkable(db: Session, user_id: int, classroom_id: int, map_key: str, tile_x: int, tile_y: int) -> bool:
    if (tile_x, tile_y) not in reachable_cells(map_key):
        return False
    if map_key != "market_cottage":
        return True
    row = db.get(CottageLayout, (user_id, classroom_id), populate_existing=True)
    if row is None or not row.items:
        return True
    for item in row.items:
        spec = ITEMS.get(item.get("item_id"), {})
        if not spec.get("blocking"):
            continue
        ix, iy = item.get("x"), item.get("y")
        if ix is None or iy is None:
            continue
        if ix <= tile_x < ix + spec["footprint_w"] and iy - spec["footprint_d"] < tile_y <= iy:
            return False
    return True


def eligible_codes(user_id: int, classroom_id: int) -> Select:
    return (select(Submission.id.label("submission_id"), Submission.code, Submission.created_at.label("submitted_at"),
                   Question.id.label("question_id"), Question.title.label("question_title"), Activity.title.label("activity_title"),
                   Chapter.id.label("chapter_id"), Chapter.order_index.label("chapter_order_index"), Chapter.title.label("chapter_title"))
            .select_from(Submission).join(Activity, Activity.id == Submission.activity_id).join(Question, Question.id == Submission.question_id)
            .join(Chapter, Chapter.id == Activity.chapter_id)
            .where(Submission.user_id == user_id, Submission.classroom_id == classroom_id,
                   Submission.mode == "submit", Submission.status == "accepted", Submission.code.is_not(None),
                   Activity.kind == "practice", Question.kind == "python"))


def eligible_codes_page(db: Session, user_id: int, classroom_id: int, *, page: int = 1, page_size: int = 12,
                        q: str = "") -> dict[str, Any]:
    base = eligible_codes(user_id, classroom_id).where(
        Activity.deleted_at.is_(None), Question.deleted_at.is_(None), Chapter.deleted_at.is_(None)
    ).subquery()
    numbered = select(
        base,
        func.row_number().over(partition_by=base.c.question_id,
                               order_by=(base.c.submitted_at.desc(), base.c.submission_id.desc())).label("rn"),
        func.count().over(partition_by=base.c.question_id).label("attempt_count"),
    ).subquery()
    total_submissions, unique_questions = db.execute(select(
        func.count(), func.coalesce(func.sum(case((numbered.c.rn == 1, 1), else_=0)), 0)
    ).select_from(numbered)).one()
    cond = numbered.c.rn == 1
    if q:
        cond = cond & numbered.c.question_title.icontains(q, autoescape=True)
    total = db.scalar(select(func.count()).select_from(numbered).where(cond)) or 0
    offset = min((page - 1) * page_size, total)
    rows = db.execute(
        select(numbered).where(cond)
        .order_by(numbered.c.submitted_at.desc(), numbered.c.submission_id.desc())
        .offset(offset).limit(page_size)
    ).mappings()
    items = [{k: v for k, v in row.items() if k != "rn"} for row in rows]
    return {
        "items": items,
        "total": total,
        "total_submissions": total_submissions or 0,
        "unique_questions": int(unique_questions or 0),
        "page": page,
        "page_size": page_size,
        "total_pages": (total + page_size - 1) // page_size,
        "chapters": [],
        "q": q,
        "chapter_id": None,
        "latest_per_question": True,
    }


def appearance(profile: UserMarketProfile | None) -> dict[str, Any]:
    outfit_id = profile.outfit_id if profile else "outfit_default"
    dye_id = profile.dye_id if profile else "original"
    sprite = ITEMS[outfit_id]["sprite"]
    dye = {k: ITEMS[dye_id][k] for k in ("hue", "sat", "light")}
    pet = ITEMS[profile.pet_id]["sprite"] if profile and profile.pet_id else None
    return {
        "outfit_id": outfit_id, "sprite_key": sprite, "outfit_sprite_key": sprite, "outfit_sprite_url": f"{SPRITES}characters/{sprite}.png",
        "dye_id": dye_id, "dye": dye, **{f"dye_{k}": v for k, v in dye.items()},
        "pet_id": profile.pet_id if profile else None, "pet_name": profile.pet_name if pet else None,
        "pet_sprite_key": pet, "pet_sprite_url": f"{SPRITES}animals/{pet}.png" if pet else None,
        "title_id": profile.title_id if profile else None,
        "title_label": ITEMS[profile.title_id]["name"] if profile and profile.title_id else None,
        "photo_wall_visible": bool(profile and profile.photo_wall_visible),
    }


def owned_quantities(state: ChapterWorld) -> dict[str, int]:
    rows = state.db.execute(select(UserMarketItem.item_id, UserMarketItem.quantity)
                            .filter_by(user_id=state.user.id, classroom_id=state.room.id))
    return {**dict.fromkeys(FREE_ITEMS, 1), **dict(rows.all())}


def owned_items(state: ChapterWorld) -> set[str]:
    return set(owned_quantities(state))


def _compute_achievements(db: Session, uid: int, cid: int, owned: set[str], cleared: bool) -> tuple[list[str], list[str]]:
    total, perfect = db.execute(select(func.sum(TaskStarBest.best_stars), func.sum(case(
        (TaskStarBest.best_stars == 3, 1), else_=0))).filter_by(user_id=uid, classroom_id=cid)).one()
    passed = db.scalar(eligible_codes(uid, cid).with_only_columns(func.count(Submission.id))) or 0
    all_scrolls = SCROLL_IDS <= owned
    total, perfect = total or 0, perfect or 0
    titles = {"pine_freshman": cleared, "star_collector_15": total >= 15, "star_collector_40": total >= 40,
              "perfectionist_3": perfect >= 3, "coding_artisan": passed >= 3, "zen_pythonista": all_scrolls}
    trophies = {"trophy_ch1_clear": cleared, "trophy_coding_pass": passed >= 1,
                "trophy_star_master": perfect >= 5, "trophy_zen_complete": all_scrolls}
    return [i for i, ok in titles.items() if ok], [i for i, ok in trophies.items() if ok]


def achievements(state: ChapterWorld, owned: set[str], cleared: bool) -> tuple[list[str], list[str]]:
    return _compute_achievements(state.db, state.user.id, state.room.id, owned, cleared)


def prune_invalid_titles(db: Session, room: Classroom, user_ids: Sequence[int]) -> None:
    profiles = list(
        db.scalars(
            select(UserMarketProfile).where(
                UserMarketProfile.user_id.in_(user_ids),
                UserMarketProfile.classroom_id == room.id,
                UserMarketProfile.title_id.is_not(None),
            )
        )
    )
    for profile in profiles:
        owned = set(FREE_ITEMS) | set(
            db.scalars(select(UserMarketItem.item_id).filter_by(user_id=profile.user_id, classroom_id=room.id))
        )
        cleared = first_chapter_cleared(db, profile.user_id, room)
        valid_titles, _ = _compute_achievements(db, profile.user_id, room.id, owned, cleared)
        if profile.title_id not in valid_titles:
            profile.title_id = None


def cottage_decor(state: ChapterWorld, trophies: list[str]) -> dict[str, Any]:
    db, uid, cid = state.db, state.user.id, state.room.id
    placements = dict(db.execute(select(CottagePlacement.slot, CottagePlacement.item_id)
                                 .filter_by(user_id=uid, classroom_id=cid)).all())
    slots = []
    for slot, label in SLOT_LABELS.items():
        item_id = placements.get(slot)
        item = ITEMS.get(item_id, {})
        slots.append(dict(slot=slot, label=label, item_id=item_id, item_name=item.get("name"), sprite_url=item.get("asset")))
    codes = eligible_codes(uid, cid).subquery()
    frames = db.execute(select(CottageCodeFrame.slot, CottageCodeFrame.title, CottageCodeFrame.note, codes)
                        .join(codes, codes.c.submission_id == CottageCodeFrame.submission_id)
                        .where(CottageCodeFrame.user_id == uid, CottageCodeFrame.classroom_id == cid)
                        .order_by(CottageCodeFrame.slot)).mappings()
    return dict(placements=placements, slots=slots, layout=layout_summary(state), code_frames=[dict(r) for r in frames], max_code_frames=3,
                trophies=[dict(item, description=item["condition"], unlocked=item["id"] in trophies, icon=item["asset"])
                          for item in CATALOG["trophies"]])


def market_state(state: ChapterWorld, *, include_catalog: bool = True, sync_coins: bool = True) -> dict[str, Any]:
    db, uid, cid = state.db, state.user.id, state.room.id
    should_sync = sync_coins and not getattr(state, "_coins_synced", False)
    funds = wallet(db, uid, cid, sync_coins=should_sync)
    if should_sync:
        state._coins_synced = True  # type: ignore[attr-defined]
    quantities = owned_quantities(state)
    owned = set(quantities)
    cleared = first_cleared(state)
    unlocked = state.demo_pass or cleared
    titles, trophies = achievements(state, owned, cleared)
    look = appearance(db.get(UserMarketProfile, (uid, cid)))
    if look["title_id"] not in titles:
        look["title_id"] = look["title_label"] = None
    anchor = db.get(PlayerMarketAnchor, (uid, cid)) if state.position and state.position.map_key in MARKET_MAPS else None
    payload = {"market": {"unlocked": unlocked, "enabled": unlocked, "locked_reason": None if unlocked else LOCK_MESSAGE,
                          "in_market": bool(state.position and state.position.map_key in MARKET_MAPS),
                          "return_chapter_id": anchor.chapter_id if anchor else None, "photo_wall_enabled": True},
               "wallet": funds, "appearance": look, "cottage_decor": cottage_decor(state, trophies)}
    if include_catalog:
        payload.update(**catalog_payload(owned, titles, look["title_id"]), classroom_id=cid, owned_item_ids=sorted(owned), owned_quantities=quantities,
                       unlocked_title_ids=titles, unlocked_trophy_ids=trophies, zen_collected_count=len(SCROLL_IDS & owned),
                       zen_total_count=len(SCROLL_IDS), pythonista_unlocked=SCROLL_IDS <= owned,
                       photo_wall_classroom_enabled=True, photo_wall_student_opt_in=look["photo_wall_visible"])
    return payload


def cottage_decor_response(state: ChapterWorld, *, include_wallet: bool = False) -> dict[str, Any]:
    owned = owned_items(state)
    cleared = first_cleared(state)
    _, trophies = achievements(state, owned, cleared)
    decor = cottage_decor(state, trophies)
    if include_wallet:
        should_sync = not getattr(state, "_coins_synced", False)
        decor["wallet"] = wallet(state.db, state.user.id, state.room.id, sync_coins=should_sync)
        if should_sync:
            state._coins_synced = True  # type: ignore[attr-defined]
    return decor


def already_charged(state: ChapterWorld, kind: str, key: str, receipt: str) -> bool:
    existing = state.db.scalar(select(CurrencyLedger).filter_by(user_id=state.user.id, classroom_id=state.room.id,
                                                                 source_type=kind, source_key=f"req:{key}"))
    if existing:
        if existing.note != receipt:
            raise HTTPException(409, "这次请求编号已用于其他内容")
        return True
    return False


def charge(state: ChapterWorld, kind: str, key: str, amount: int, receipt: str) -> None:
    """The caller holds lock_learner and has checked the receipt before changing inventory."""
    db, uid, cid = state.db, state.user.id, state.room.id
    should_sync = not getattr(state, "_coins_synced", False)
    funds = wallet(db, uid, cid, sync_coins=should_sync)
    if should_sync:
        state._coins_synced = True  # type: ignore[attr-defined]
    if funds["balance"] < amount:
        raise HTTPException(409, "松果不足")
    db.add(CurrencyLedger(user_id=uid, classroom_id=cid, source_type=kind, source_key=f"req:{key}", amount=-amount, note=receipt))


def purchase(state: ChapterWorld, item_id: str, key: str) -> None:
    buy_items(state, {item_id: 1}, key, batch=False)


def buy_items(state: ChapterWorld, counts: dict[str, int], key: str, *, batch: bool) -> None:
    require_unlocked(state)
    if not counts or any(i not in ITEMS for i in counts):
        raise HTTPException(422, "请选择可购买的商品")
    receipt = "batch:" + json.dumps(counts, sort_keys=True) if batch else next(iter(counts))
    if already_charged(state, "purchase", key, receipt):
        return
    owned = owned_quantities(state)
    total = 0
    for item_id, count in counts.items():
        item = ITEMS[item_id]
        if count < 1 or "price" not in item or (batch and "layer" not in item):
            raise HTTPException(422, "请选择可购买的商品和数量")
        if not batch and "layer" not in item and item_id in owned:
            return  # Existing single-ownership clients may submit again using a new key.
        limit = item.get("max_owned", 1)
        if owned.get(item_id, 0) + count > limit:
            raise HTTPException(409, f"{item['name']}最多可拥有 {limit} 件")
        total += item["price"] * count
    charge(state, "purchase", key, total, receipt)
    insert = sqlite_insert if state.db.get_bind().dialect.name == "sqlite" else pg_insert
    stmt = insert(UserMarketItem).values([dict(user_id=state.user.id, classroom_id=state.room.id, item_id=i, quantity=n)
                                          for i, n in counts.items()])
    state.db.execute(stmt.on_conflict_do_update(index_elements=["user_id", "classroom_id", "item_id"],
                                               set_={"quantity": UserMarketItem.quantity + stmt.excluded.quantity}))


def change_appearance(state: ChapterWorld, fields: Mapping[str, Any]) -> None:
    if set(fields) != {"photo_wall_visible"} or fields["photo_wall_visible"] is not False:
        require_unlocked(state)
    owned = owned_items(state)
    profile = state.db.get(UserMarketProfile, (state.user.id, state.room.id))
    changes = dict(fields)
    for field, group in (("outfit_id", "outfits"), ("dye_id", "dyes"), ("pet_id", "pets")):
        if field not in changes:
            continue
        item = changes[field]
        if field == "pet_id" and item is None:
            continue
        if item not in owned or not any(i["id"] == item for i in CATALOG[group]):
            raise HTTPException(422, "请先选用已拥有的对应商品")
    if changes.get("title_id") is not None:
        titles, _ = achievements(state, owned, first_cleared(state))
        if changes["title_id"] not in titles:
            raise HTTPException(422, "学习条件尚未达成")
    if "pet_name_statement" in changes:
        if not changes.get("pet_id", profile.pet_id if profile else None):
            raise HTTPException(422, "请先选一只伴宠")
        changes["pet_name"] = parse_pet_name(changes.pop("pet_name_statement"))
    elif "pet_name" in changes:
        if not changes.get("pet_id", profile.pet_id if profile else None):
            raise HTTPException(422, "请先选一只伴宠")
    if "photo_wall_visible" in changes:
        if changes["photo_wall_visible"] is None:
            raise HTTPException(422, "请选择是否加入合影墙")
        if changes["photo_wall_visible"] is True and state.db.get(TownPreviewStudent, state.user.id) is not None:
            raise HTTPException(403, "教师体验身份不参与班级合影墙展示")
    if profile is None:
        profile = UserMarketProfile(user_id=state.user.id, classroom_id=state.room.id)
        state.db.add(profile)
    for field, value in changes.items():
        setattr(profile, field, value)


ROOM_CELLS = frozenset((x, y) for x in range(1, 17) for y in range(2, 13))
WALKABLE_CELLS = frozenset((x, y) for x in range(1, 17) for y in range(3, 13))
RESERVED_CELLS = {(x, y) for x in (8, 9, 10) for y in (11, 12)} | {(9, 4)}
WALL_CELLS = {(x, 2) for x in (1, 2, 3, 4, 13, 14, 15, 16)}


def layout_summary(state: ChapterWorld) -> dict:
    row = state.db.get(CottageLayout, (state.user.id, state.room.id), populate_existing=True)
    if row is None:
        return dict(version=0, preset_key=None, items=[])
    return dict(version=row.version, preset_key=row.preset_key, items=row.items)


def layout_payload(state: ChapterWorld) -> dict:
    inventory = owned_quantities(state)
    furniture_counts = {f["id"]: inventory[f["id"]] for f in FURNITURE if f["id"] in inventory}
    return dict(**layout_summary(state), owned_quantities=furniture_counts,
                furniture_catalog=FURNITURE, presets=COTTAGE_PRESETS)


def check_walkway(blocked: set) -> None:
    reached = {(9, 12)}
    queue = deque(reached)
    while queue:
        x, y = queue.popleft()
        for cell in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if cell in WALKABLE_CELLS and cell not in blocked and cell not in reached:
                reached.add(cell)
                queue.append(cell)
    if not {(9, 4), (9, 11)} <= reached:
        raise HTTPException(422, "家具摆放挡住了通道，请留出通往北墙展馆的走道")


def validate_layout(items: list[dict], owned: dict[str, int]) -> list[dict]:
    if len(items) > 40:
        raise HTTPException(422, "小屋最多可摆放 40 件家具")
    counts: Counter[str] = Counter()
    occupied: dict[str, set] = {layer: set() for layer in ("floor", "furniture", "wall", "tabletop")}
    surfaces: set = set()
    placed = []
    for item in items:
        item_id, x, y, variant = item["item_id"], item["x"], item["y"], item.get("variant")
        spec = ITEMS.get(item_id, {})
        if "layer" not in spec:
            raise HTTPException(422, "请选择家具目录中的物品")
        counts[item_id] += 1
        if counts[item_id] > owned.get(item_id, 0):
            raise HTTPException(422, f"{spec['name']}的摆放数量超出已购数量")
        if variant is not None and variant not in {v["id"] for v in spec["variants"]}:
            raise HTTPException(422, f"{spec['name']}没有这个款式")
        layer = spec["layer"]
        cells = {(x + dx, y - dy) for dx in range(spec["footprint_w"]) for dy in range(spec["footprint_d"])}
        if not cells <= ROOM_CELLS:
            raise HTTPException(422, "家具占地超出小屋边界")
        if layer == "wall" and not cells <= WALL_CELLS:
            raise HTTPException(422, "挂饰只能放在北墙展馆两侧")
        if spec["blocking"] and cells & RESERVED_CELLS:
            raise HTTPException(422, "请留出门口和互动位置")
        if cells & occupied[layer]:
            raise HTTPException(422, "同层家具占地重叠")
        occupied[layer].update(cells)
        if spec["surface"]:
            surfaces.update(cells)
        placed.append(dict(instance_id=f"{item_id}:{counts[item_id]}", item_id=item_id, variant=variant, x=x, y=y, layer=layer))
    if not occupied["tabletop"] <= surfaces:
        raise HTTPException(422, "桌面摆件需要放在支持摆放的家具表面")
    check_walkway(occupied["furniture"])
    return placed


def legacy_slot(item: dict) -> str | None:
    slot = ITEMS[item["item_id"]]["slot"]
    return slot if LEGACY_ANCHORS.get(slot) == (item["x"], item["y"]) else None


def save_layout(state: ChapterWorld, version: int, preset_key: str | None, items: list[dict]) -> None:
    require_unlocked(state)
    db, uid, cid = state.db, state.user.id, state.room.id
    # load_chapter_world holds the learner lock through this check, first insert, and commit.
    row = db.get(CottageLayout, (uid, cid), populate_existing=True)
    if version != (row.version if row else 0):
        raise HTTPException(409, "布局已在其他窗口更新，请刷新最新布局")
    if preset_key is not None and preset_key not in {p["key"] for p in COTTAGE_PRESETS}:
        raise HTTPException(422, "请选择已有的小屋风格")
    placed = validate_layout(items, owned_quantities(state))
    if row is None:
        row = CottageLayout(user_id=uid, classroom_id=cid)
        db.add(row)
    row.version, row.preset_key, row.items = version + 1, preset_key, placed
    # Keep the old slot projection usable for old readers and schema downgrades.
    db.execute(delete(CottagePlacement).filter_by(user_id=uid, classroom_id=cid))
    for item in placed:
        if slot := legacy_slot(item):
            db.add(CottagePlacement(user_id=uid, classroom_id=cid, slot=slot, item_id=item["item_id"]))
    db.flush()


def place(state: ChapterWorld, slot: str, item_id: str | None) -> None:
    require_unlocked(state)
    if slot not in LEGACY_ANCHORS:
        raise HTTPException(422, "请选择小屋里的家具位置")
    if item_id is not None and ITEMS.get(item_id, {}).get("slot") != slot:
        raise HTTPException(422, "请选用适合这个位置的已购家具")
    layout = layout_summary(state)
    items = [item for item in layout["items"] if legacy_slot(item) != slot]
    if item_id is not None:
        x, y = LEGACY_ANCHORS[slot]
        items.append(dict(item_id=item_id, x=x, y=y))
    save_layout(state, layout["version"], None, items)


def frame_code(state: ChapterWorld, slot: str, submission_id: str, title: str, note: str, key: str) -> None:
    require_unlocked(state)
    uid, cid = state.user.id, state.room.id
    if not state.db.scalar(eligible_codes(uid, cid).with_only_columns(Submission.id).where(Submission.id == submission_id)):
        raise HTTPException(404, "找不到可装裱的编程练习提交")
    receipt = sha256(json.dumps([slot, submission_id, title, note], ensure_ascii=False).encode()).hexdigest()
    if already_charged(state, "code_frame", key, receipt):
        return
    charge(state, "code_frame", key, FRAME_PRICE, receipt)
    row = state.db.get(CottageCodeFrame, (uid, cid, slot))
    if row is None:
        row = CottageCodeFrame(user_id=uid, classroom_id=cid, slot=slot)
        state.db.add(row)
    row.submission_id, row.title, row.note = submission_id, title, note


def bounties(state: ChapterWorld) -> list[dict[str, Any]]:
    rewarded_keys = set(
        state.db.scalars(
            select(CurrencyLedger.source_key).filter_by(
                user_id=state.user.id, classroom_id=state.room.id, source_type="star_gain"
            )
        )
    )
    tasks: list[dict[str, Any]] = []
    for chapter in state.released:
        if chapter.id not in state.unlocked:
            continue
        links, acts = chapter_definitions(state.db, chapter, state.room.teacher_id)
        bests = dict(state.db.execute(select(TaskStarBest.task_key, TaskStarBest.best_stars).filter_by(
            user_id=state.user.id, classroom_id=state.room.id, chapter_id=chapter.id)).all())
        candidates = [(f"reading:{chapter.id}:{m.id}", m.title, "reading") for _, m in links]
        candidates.extend((a.id, a.title, a.content.get("practice_kind", "objective")) for a in acts if a.kind == "practice")
        for key, title, kind in candidates:
            stars = bests.get(key, 0)
            if stars < 3:
                reward = sum(
                    COINS_PER_STAR for level in range(stars + 1, 4)
                    if f"star:{chapter.id}:{key}:{level}" not in rewarded_keys
                )
                tasks.append(dict(chapter_id=chapter.id, chapter_title=chapter.title, chapter_order_index=chapter.order_index,
                                  task_id=key, task_key=key, title=title, kind=kind, current_stars=stars, stars=stars,
                                  max_stars=3, potential_coins=reward, potential_pinecones=reward))
                if len(tasks) == 3:
                    return tasks
    return tasks


def roster(classroom_id: int) -> Select:
    return (select(User.id, User.name).select_from(User).join(Membership, Membership.user_id == User.id)
            .where(Membership.classroom_id == classroom_id, User.role == "student", User.disabled.is_(False),
                   ~select(TownPreviewStudent.student_user_id).where(TownPreviewStudent.student_user_id == User.id).exists()))


def star_ranking(state: ChapterWorld, *, page: int = 1, page_size: int = 20, q: str = "") -> dict[str, Any]:
    db, cid, viewer_id = state.db, state.room.id, state.user.id
    students = roster(cid)
    matches = User.name.icontains(q, autoescape=True) if q else true()
    total_students, total = db.execute(students.with_only_columns(
        func.count(), func.count().filter(matches))).one()
    totals = (select(TaskStarBest.user_id, func.sum(TaskStarBest.best_stars).label("stars"),
                     func.sum(case((TaskStarBest.best_stars == 3, 1), else_=0)).label("perfect"))
              .where(TaskStarBest.classroom_id == cid, TaskStarBest.chapter_id.in_([ch.id for ch in state.released]))
              .group_by(TaskStarBest.user_id).subquery())
    stars = func.coalesce(totals.c.stars, 0)
    perfect = func.coalesce(totals.c.perfect, 0)
    # Rank ties on stars alone. The unique position also accounts for perfect tasks and user ID.
    ranked = students.outerjoin(totals, totals.c.user_id == User.id).add_columns(
        stars.label("stars"), perfect.label("perfect"), matches.label("matches"),
        func.rank().over(order_by=stars.desc()).label("rank"),
        func.row_number().over(order_by=(stars.desc(), perfect.desc(), User.id)).label("position"),
    ).cte("ranked")
    page_ids = (select(ranked.c.id).where(ranked.c.matches).order_by(ranked.c.position)
                .offset(min((page - 1) * page_size, total)).limit(page_size).subquery())
    on_page = page_ids.c.id.is_not(None)
    rows = db.execute(select(ranked, on_page.label("on_page"), UserMarketProfile)
                      .outerjoin_from(ranked, page_ids, page_ids.c.id == ranked.c.id)
                      .outerjoin(UserMarketProfile, (UserMarketProfile.user_id == ranked.c.id) & (UserMarketProfile.classroom_id == cid))
                      .where(on_page | (ranked.c.id == viewer_id)).order_by(ranked.c.position))
    entries = []
    mine = my_page = None
    for row in rows:
        profile = row.UserMarketProfile
        is_me = row.id == viewer_id
        visible = is_me or (profile and profile.photo_wall_visible)
        entry = dict(user_id=row.id, student_name=row.name, total_stars=row.stars, max_star_tasks=row.perfect,
                     rank=row.rank, is_me=is_me, appearance=appearance(profile if visible else None))
        if is_me:
            mine = entry
            my_page = (row.position - 1) // page_size + 1
        if row.on_page:
            entries.append(entry)
    return dict(classroom_id=cid, classroom_name=state.room.name, open_chapter_count=len(state.released),
                is_teacher_preview=db.get(TownPreviewStudent, viewer_id) is not None, entries=entries, my_entry=mine, my_rank=mine,
                my_page=my_page, page=page, page_size=page_size, total_pages=(total + page_size - 1) // page_size,
                total=total, total_students=total_students, q=q)


def photo_wall(db: Session, classroom_id: int, user: User, *, page: int = 1, page_size: int = 16, q: str = "",
               wall_filter: str = "all", seed: int | None = None) -> dict[str, Any]:
    own = db.get(UserMarketProfile, (user.id, classroom_id))
    result = dict(classroom_id=classroom_id, classroom_enabled=True, my_enabled=bool(own and own.photo_wall_visible),
                  can_toggle=user.role == "student" and db.get(TownPreviewStudent, user.id) is None,
                  total=0, total_opted_in=0, page=page, page_size=page_size, total_pages=0, cards=[], my_card=None)
    visible = (roster(classroom_id).join(UserMarketProfile, (UserMarketProfile.user_id == User.id) &
                                        (UserMarketProfile.classroom_id == classroom_id)).where(UserMarketProfile.photo_wall_visible.is_(True)))
    matches = User.name.icontains(q, autoescape=True) if q else true()
    if wall_filter == "with_pet":
        matches = matches & UserMarketProfile.pet_id.is_not(None)
    elif wall_filter == "with_title":
        matches = matches & UserMarketProfile.title_id.is_not(None)
    total_opted_in, total = db.execute(visible.with_only_columns(func.count(), func.count().filter(matches))).one()
    ids = visible.with_only_columns(User.id).where(matches)
    offset = min((page - 1) * page_size, total)
    if seed is None:
        page_ids = list(db.scalars(ids.order_by(User.id).offset(offset).limit(page_size)))
    else:
        # Shuffle only identifiers so SQLite and PostgreSQL use the same stable hash order.
        ordered = sorted(db.scalars(ids), key=lambda uid: (sha256(f"{seed}:{uid}".encode()).digest(), uid))
        page_ids = ordered[offset:offset + page_size]
    rows = db.execute(visible.where(User.id.in_([*page_ids, user.id])).add_columns(UserMarketProfile))
    cards = {uid: dict(user_id=uid, student_name=name, is_me=uid == user.id, appearance=appearance(profile)) for uid, name, profile in rows}
    result.update(total=total, total_opted_in=total_opted_in, total_pages=(total + page_size - 1) // page_size,
                  cards=[cards[uid] for uid in page_ids if uid in cards], my_card=cards.get(user.id))
    return result

