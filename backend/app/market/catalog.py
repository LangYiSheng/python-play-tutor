"""Stable item identifiers shared by inventory, appearance and the town maps."""
from typing import Any

from app.market.zen_scrolls import ZEN_SCROLLS

COINS_PER_STAR = 20
FRAME_PRICE = 40
MARKET_MAPS = frozenset({"market_hub", "market_tailor", "market_academy", "market_cottage"})
LOCK_MESSAGE = "完成第 1 章通关后即可解锁松荫集"
MARKET_ASSETS = "/assets/pixel/props/market/"
PLANT_ASSETS = "/assets/pixel/props/super-retro-world/potted_plants/"

OUTFITS = [
    ("outfit_default", "chara_0", "青松初生装", 0),
    ("outfit_scribe", "chara_1", "书院抄经生", 120),
    ("outfit_apprentice", "chara_3", "工坊学徒服", 140),
    ("outfit_night_reader", "chara_7", "夜读青衫", 160),
    ("outfit_botanist", "chara_9", "松林采风装", 160),
    ("outfit_traveler", "chara_10", "远方游学袍", 200),
    ("outfit_stargazer", "chara_14", "观星长袍", 240),
    ("outfit_architect", "chara_16", "营造巧匠装", 260),
    ("outfit_alchemist", "chara_17", "炼码术士袍", 300),
    ("outfit_grand_scholar", "chara_20", "翰林松风礼服", 360),
]
DYES = [
    ("original", "原色", 0, 0, 1.0, 1.0, "#7a9e87"),
    ("bamboo_mist", "竹烟青", 50, 145, 0.95, 1.04, "#3c8b6f"),
    ("autumn_maple", "枫露红", 50, -25, 1.15, 1.0, "#c65047"),
    ("starry_indigo", "星夜靛", 50, 215, 1.08, 0.96, "#416fa6"),
    ("golden_pine", "松金暖", 50, 38, 1.18, 1.05, "#d69a38"),
    ("sakura_blush", "樱霞粉", 50, 332, 1.05, 1.08, "#d9849b"),
    ("moon_silver", "月白银", 50, 205, 0.35, 1.14, "#b8c4cf"),
    ("turquoise_jade", "松石碧", 50, 175, 1.12, 1.02, "#2f9ea0"),
    ("twilight_plum", "暮紫烟", 50, 272, 0.96, 0.98, "#7e62a8"),
    ("amber_tea", "琥珀茶", 50, 24, 0.88, 0.92, "#9e6b43"),
    ("ink_celadon", "黛墨青", 50, 192, 0.65, 0.78, "#35535c"),
    ("apricot_coral", "杏桃橘", 50, 12, 1.18, 1.06, "#e07b4f"),
]
PETS = [
    ("pet_fox", "fox1", "赤尾小狐", 180, "蓬松大尾巴总在风里晃，爱陪你钻研巧妙的代码写法。"),
    ("pet_cat_orange", "cat1", "橘纹书猫", 140, "最喜欢趴在讲义旁晒暖阳，看你写题时会轻轻打呼噜。"),
    ("pet_cat_ink", "cat3", "墨雪灵猫", 160, "步子轻巧又沉静，偏爱工整清爽的缩进和变量名。"),
    ("pet_cat_calico", "cat_extra", "三花团子", 160, "软乎乎的粘人小跟班，一听见拿星就开心地蹭过来。"),
    ("pet_bunny_snow", "bunny1", "雪耳绒兔", 120, "耳朵一动一动很认真，解出难题时会高兴得原地蹦跳。"),
    ("pet_bunny_chestnut", "bunny2", "松栗小兔", 120, "元气满满的松果小管家，最期待和你一起装点学子小屋。"),
    ("pet_bird_jade", "bird1", "青羽翠雀", 140, "落在肩旁清脆报喜，总在你敲完代码时第一个拍拍翅膀。"),
    ("pet_bird_gold", "bird3", "金冠信雀", 200, "带着一点小神气的林间信使，专程为你见证每一次通关。"),
]
SRW_PROPS = "/assets/pixel/props/super-retro-world/"
FARMING_ATLAS = "/assets/pixel/tilesets/super-retro-world/farming_source.png"
LEGACY_ANCHORS = {
    "rug_center": (8, 7), "desk_corner": (3, 8), "plant_left": (2, 4),
    "plant_right": (15, 4), "bookshelf_wall": (14, 3), "lamp_corner": (15, 9),
}


def furniture(key: str, name: str, price: int, group: str, image: str | tuple[int, int, int, int],
              w: int = 1, d: int = 1, *, limit: int = 4, surface: bool = False,
              slot: str | None = None, variants: list[dict] | None = None) -> dict:
    layer = {"floor": "floor", "wall": "wall", "decor": "tabletop"}.get(group, "furniture")
    frame = None
    if isinstance(image, tuple):
        asset = FARMING_ATLAS
        frame = dict(zip(("x", "y", "w", "h"), image, strict=True))
    else:
        asset = image if image.startswith("/") else SRW_PROPS + image + ".png"
    return dict(id="furn_" + key, name=name, price=price, category_group=group, layer=layer,
                footprint_w=w, footprint_d=d, blocking=layer == "furniture", max_owned=limit,
                surface=surface, asset=asset, frame=frame, variants=variants or [], slot=slot)


def numbered_variants(folder: str, prefix: str, label: str, numbers: range) -> list[dict]:
    return [dict(id=f"{prefix}_{n:02}", label=f"{label} {n:02}", asset=f"{folder}{prefix}_{n:02}.png") for n in numbers]


# Source rectangles use native pixels from the library, workshop and mayor's hall.
FURNITURE = [
    furniture("rug_warm", "暖红大织毯", 60, "floor", "practice-hall/demonstration-mat", 5, 3, slot="rug_center"),
    furniture("rug_runner", "书院仪式长毯", 70, "floor", "mayor-hall/council-runner", 3, 5),
    furniture("desk_walnut", "宽胡桃木书桌", 80, "desk", "mayor-hall/council-desk", 3, 2, surface=True, slot="desk_corner"),
    furniture("workbench", "工坊实木学习台", 85, "desk", "practice-hall/student-workbench", 3, 2, surface=True),
    furniture("petition_table", "长条茶水边桌", 65, "desk", "mayor-hall/petition-table", 2, 2, surface=True),
    furniture("side_table", "简约原木桌", 50, "desk", "town/table_wood", 2, 1, surface=True),
    furniture("wood_chair", "原木靠背椅", 30, "desk", (1664, 592, 16, 16), limit=6),
    furniture("stool", "圆木矮凳", 20, "desk", "town/stool", limit=6),
    furniture("waiting_bench", "双人长木椅", 55, "desk", "mayor-hall/waiting-bench", 3, 1),
    furniture("bookshelf_classic", "松木精装书架", 90, "storage", (1696, 576, 32, 32), 2, 1, slot="bookshelf_wall"),
    furniture("archive_cabinet", "古典档案木柜", 75, "storage", (1552, 608, 32, 32), 2, 1, surface=True),
    furniture("specimen_cabinet", "博物标本柜", 80, "storage", (1728, 640, 32, 32), 2, 1),
    furniture("drawer_chest", "床头抽屉柜", 50, "storage", (1760, 640, 16, 32), surface=True),
    furniture("scroll_stand", "禅卷展示架", 80, "storage", MARKET_ASSETS + "scroll_stand.png", 2, 1, slot="bookshelf_wall"),
    furniture("lamp_warm", "复古暖灯", 50, "lighting", "town/hanging_lamp", slot="lamp_corner"),
    furniture("crystal_amber", "琥珀晶石灯", 70, "lighting", "town/crystal_amber"),
    furniture("crystal_cyan", "青岚晶石灯", 70, "lighting", "town/crystal_cyan"),
    furniture("wall_clock", "复古木挂钟", 45, "wall", (1681, 600, 14, 14)),
    furniture("wall_painting", "山林风景挂画", 60, "wall", (1584, 644, 32, 22), 2, 1),
    furniture("wall_slate", "随手推演小黑板", 75, "wall", "practice-hall/teaching-slate", 3, 1),
    furniture("book_stack", "彩皮编程书堆", 25, "decor", "books/book_01", limit=6,
              variants=numbered_variants(SRW_PROPS + "books/", "book", "书封", range(1, 8))),
    # Kept for owners of the original mirror and for old slot clients.
    furniture("tailor_mirror", "复古穿衣镜", 70, "storage", MARKET_ASSETS + "tailor_mirror.png", slot="lamp_corner"),
]
for key, name, price, first, slot in [
    ("plant_pine_l", "青松盆景", 30, 1, "plant_left"), ("plant_fern_l", "翠蕨盆栽", 35, 4, "plant_left"),
    ("plant_bloom_r", "晴花盆栽", 35, 7, "plant_right"), ("plant_bamboo_r", "墨竹盆栽", 40, 10, "plant_right"),
    ("plant_moss", "幽苔盆栽", 40, 13, None),
]:
    variants = numbered_variants(PLANT_ASSETS, "potted_plant", name, range(first, first + 3))
    FURNITURE.append(furniture(key, name, price, "plant", variants[0]["asset"], variants=variants, slot=slot, limit=6))


def preset(key: str, name: str, *placements: tuple[str, int, int]) -> dict:
    return dict(key=key, name=name, items=[dict(item_id="furn_" + item, x=x, y=y) for item, x, y in placements])


COTTAGE_PRESETS = [
    preset("minimal_warm", "极简暖木", ("rug_warm", 3, 8), ("desk_walnut", 3, 7), ("wood_chair", 4, 8),
           ("bookshelf_classic", 14, 3), ("lamp_warm", 6, 6), ("plant_pine_l", 2, 4), ("book_stack", 4, 6)),
    preset("botanical_forest", "绿植森系", ("rug_runner", 7, 10), ("workbench", 2, 7), ("waiting_bench", 13, 8),
           ("plant_pine_l", 2, 4), ("plant_fern_l", 4, 4), ("plant_bloom_r", 13, 4), ("plant_bamboo_r", 15, 4),
           ("crystal_cyan", 14, 7), ("wall_painting", 2, 2)),
    preset("midnight_study", "深夜书房", ("rug_warm", 3, 8), ("desk_walnut", 3, 7), ("bookshelf_classic", 14, 3),
           ("archive_cabinet", 12, 5), ("crystal_amber", 6, 6), ("wall_clock", 4, 2), ("wall_slate", 13, 2),
           ("book_stack", 4, 6)),
]
TITLES = [
    ("pine_freshman", "青松行者", "通关第 1 章"),
    ("star_collector_15", "摘星学徒", "本班累计 15 星"),
    ("star_collector_40", "星辉大师", "本班累计 40 星"),
    ("perfectionist_3", "满星执着者", "本班有 3 个任务达到 3 星"),
    ("coding_artisan", "代码匠人", "通过 3 次编程练习提交"),
    ("zen_pythonista", "Pythonista", "集齐 19 卷《Python 之禅》"),
]
TROPHIES = [
    ("trophy_ch1_clear", "首章结业书", "通关第 1 章", "trophy_diploma.png"),
    ("trophy_coding_pass", "编程初航徽章", "通过 1 次编程练习提交", "trophy_medal.png"),
    ("trophy_star_master", "满星荣光牌", "本班有 5 个任务达到 3 星", "trophy_medal.png"),
    ("trophy_zen_complete", "Python 之禅卷轴匣", "集齐 19 卷《Python 之禅》", "trophy_zen_box.png"),
]

CATALOG: dict[str, list[dict[str, Any]]] = {
    "outfits": [dict(id=i, name=n, price=p, sprite=s) for i, s, n, p in OUTFITS],
    "pets": [dict(id=i, name=n, price=p, sprite=s, description=desc) for i, s, n, p, desc in PETS],
    "dyes": [dict(id=i, name=n, price=p, hue=h, sat=s, light=light, swatch=swatch) for i, n, p, h, s, light, swatch in DYES],
    "furniture": FURNITURE,
    "scrolls": ZEN_SCROLLS,
    "titles": [dict(id=i, name=n, condition=c) for i, n, c in TITLES],
    "trophies": [dict(id=i, name=n, condition=c, asset=MARKET_ASSETS + a) for i, n, c, a in TROPHIES],
}
ITEMS = {item["id"]: item for group in CATALOG.values() for item in group}
FREE_ITEMS = frozenset({"outfit_default", "original"})
SCROLL_IDS = frozenset(item["id"] for item in ZEN_SCROLLS)

SLOT_LABELS = {"rug_center": "中央地毯", "plant_left": "左侧盆栽", "plant_right": "右侧盆栽",
               "desk_corner": "书桌角", "bookshelf_wall": "靠墙书架", "lamp_corner": "灯饰角"}
SPRITES = "/assets/pixel/sprites/super-retro-world/"


def catalog_payload(owned: set[str], titles: list[str], equipped_title: str | None) -> dict[str, Any]:
    groups: dict[str, list[dict[str, Any]]] = {}
    categories = {"outfits": "outfit", "dyes": "dye", "pets": "pet", "furniture": "furniture", "scrolls": "zen_scroll", "titles": "title"}
    for group, category in categories.items():
        rows = []
        for index, item in enumerate(CATALOG[group], 1):
            item_id = item["id"]
            is_owned = item_id in owned
            if group == "scrolls" and not is_owned:
                rows.append(dict(id=item_id, name=item["name"], price=item["price"], category=category,
                                 owned=False, description="", order_index=index))
                continue
            row = dict(item, category=category, owned=is_owned, description=item.get("description") or item.get("condition", ""))
            if group in ("outfits", "pets"):
                folder = "characters" if group == "outfits" else "animals"
                row.update(sprite_key=item["sprite"], sprite_url=f"{SPRITES}{folder}/{item['sprite']}.png", frame_width=16, frame_height=20)
            elif group == "dyes":
                row["dye"] = {k: item[k] for k in ("hue", "sat", "light", "swatch")}
            elif group == "furniture":
                slot = item["slot"]
                row.update(sprite_url=item["asset"], slot_types=[slot] if slot else [], description=SLOT_LABELS.get(slot, ""))
            elif group == "titles":
                row.update(unlocked=item_id in titles, equipped=item_id == equipped_title, unlock_condition=item["condition"])
            elif group == "scrolls":
                row.update(order_index=index, en_line=item["english"], zh_line=item["chinese"], explanation=item["chinese"])
            rows.append(row)
        groups["zen_scrolls" if group == "scrolls" else group] = rows
    return {**groups, "catalog": [item for group in groups.values() for item in group if item["category"] != "title"]}
