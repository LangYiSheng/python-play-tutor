#!/usr/bin/env python3
"""把 Super Retro World 源素材切成 Pythontopia「青松学镇」绘本调色运行资产集。

用法：
    python scripts/build_srw_assets.py --source <源素材目录>
    python scripts/build_srw_assets.py --source <源素材目录> --check

产物（全部入库；源素材默认位于 assets/inbox/incoming/super-retro-world，不入库）：
  frontend/public/assets/pixel/tilesets/super-retro-world/town_tiles.png
      绘本调色 16px 合成图集：单格地面/山崖/木桥/农田/装饰 + 8 套 47-blob 岸线块
  frontend/public/assets/pixel/tilesets/super-retro-world/water_anim.png
      绘本调色 4 帧湖面与山泉动态水面图集
  frontend/public/assets/pixel/tilesets/super-retro-world/town_tiles.json
      权威图集与道具元数据清单（供 generate-maps.mjs 与运行时读取）
  frontend/public/assets/pixel/buildings/super-retro-world/house_NN.png
  frontend/public/assets/pixel/props/super-retro-world/<group>/<name>.png
  frontend/public/assets/pixel/sprites/super-retro-world/characters/chara_N.png
  frontend/public/assets/pixel/sprites/super-retro-world/farmers/*.png
  frontend/public/assets/pixel/sprites/super-retro-world/animals/*.png
  shared/world/srwAssets.config.ts

不会修改或删除室内地图依赖的 farming_source.png、props/super-retro-world/{library,
mayor-hall,practice-hall,teaching-rooms}、ui/portal-chevron-up.png 及 bgm 资源。
"""
import argparse
import colorsys
import hashlib
import json
import re
import shutil
from collections import defaultdict
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / 'assets/inbox/incoming/super-retro-world'
PIXEL = REPO / 'frontend/public/assets/pixel'
OUT_TILESET = PIXEL / 'tilesets/super-retro-world'
OUT_HOUSES = PIXEL / 'buildings/super-retro-world'
OUT_PROPS = PIXEL / 'props/super-retro-world'
OUT_CHARS = PIXEL / 'sprites/super-retro-world/characters'
OUT_FARMERS = PIXEL / 'sprites/super-retro-world/farmers'
OUT_ANIMALS = PIXEL / 'sprites/super-retro-world/animals'
RUNTIME_TS = REPO / 'shared/world/srwAssets.config.ts'

T = 16
ATLAS_COLS = 32

SIDES = [
    'top_side', 'top_right_corner', 'right_side', 'bottom_right_corner',
    'bottom_side', 'bottom_left_corner', 'left_side', 'top_left_corner',
]

# 统一绘本调色映射（柔和草地、玉青湖泉、暖石灰石道与广场，去除紫偏和荧光绿）
STORYBOOK_PALETTE = {
    (113, 171, 49): (144, 181, 111),
    (113, 170, 52): (144, 181, 111),
    (114, 171, 50): (144, 181, 111),
    (57, 120, 168): (73, 126, 136),
    (54, 120, 169): (73, 126, 136),
    (40, 204, 223): (103, 171, 165),
    (43, 234, 242): (130, 193, 185),
    (223, 246, 245): (218, 237, 230),
    (244, 205, 162): (222, 195, 148),
    (244, 204, 161): (222, 195, 148),
    (238, 161, 96): (202, 152, 105),
    (180, 169, 165): (212, 194, 158),
    (161, 148, 143): (192, 176, 142),
    (138, 130, 126): (167, 151, 121),
    (122, 113, 109): (148, 133, 106),
    (107, 99, 130): (134, 123, 103),
    (78, 83, 107): (110, 104, 89),
    (205, 216, 233): (225, 214, 190),
    (170, 168, 206): (201, 189, 160),
    (140, 126, 163): (168, 154, 128),
    (104, 126, 122): (138, 134, 112),
}

_TONE_CACHE = {}


def tone_image(im: Image.Image, sat_scale: float = 0.74, l_lift: float = 0.045, l_scale: float = 0.915) -> Image.Image:
    """应用统一绘本像素调色滤镜，保留原始像素透明通道。"""
    src = im.convert('RGBA')
    data = list(src.get_flattened_data() if hasattr(src, 'get_flattened_data') else src.getdata())
    cache_key_base = (sat_scale, l_lift, l_scale)
    out = []
    for px in data:
        a = px[3]
        if a == 0:
            out.append(px)
            continue
        rgb = px[:3]
        ck = (cache_key_base, rgb)
        mapped = _TONE_CACHE.get(ck)
        if mapped is None:
            if rgb in STORYBOOK_PALETTE:
                mapped = STORYBOOK_PALETTE[rgb]
            else:
                r, g, b = rgb[0] / 255.0, rgb[1] / 255.0, rgb[2] / 255.0
                h, l, s = colorsys.rgb_to_hls(r, g, b)
                if 0.21 <= h <= 0.34 and s > 0.32:
                    h = h + 0.015
                    s = s * (sat_scale * 0.88)
                else:
                    s = s * sat_scale
                nl = min(1.0, max(0.0, l_lift + l * l_scale))
                nr, ng, nb = colorsys.hls_to_rgb(h % 1.0, nl, min(1.0, max(0.0, s)))
                mapped = (round(nr * 255), round(ng * 255), round(nb * 255))
            _TONE_CACHE[ck] = mapped
        out.append((mapped[0], mapped[1], mapped[2], a))
    res = Image.new('RGBA', src.size)
    res.putdata(out)
    return res


def image_to_png_bytes(im: Image.Image) -> bytes:
    buf = BytesIO()
    im.save(buf, format='PNG')
    return buf.getvalue()


SINGLES = [
    ('grass', (55, 2)),
    ('flower_a', (17, 9)),
    ('flower_b', (18, 9)),
    ('flower_c', (19, 9)),
    ('flower_d', (20, 9)),
    ('flower_e', (21, 9)),
    ('bush_a', (17, 2)),
    ('bush_b', (22, 1)),
    ('blade_b', (8, 1)),
    ('blade_c', (1, 6)),
    ('mushroom_red', (20, 10)),
    ('mushroom_orange', (19, 10)),
    ('mushroom_glow_amber', (17, 11)),
    ('mushroom_glow_cyan', (18, 11)),
    ('mushroom_glow_pink', (19, 11)),
    ('lily_blue', (20, 11)),
    ('lily_pink', (20, 12)),
    ('lily_a', (21, 11)),
    ('lily_b', (21, 12)),
    ('lily_small', (20, 13)),
    ('lily_tiny', (21, 13)),
    ('rock_mound_tl', (49, 9)),
    ('rock_mound_tc', (50, 9)),
    ('rock_mound_tr', (51, 9)),
    ('rock_mound_ml', (49, 10)),
    ('rock_mound_mc', (50, 10)),
    ('rock_mound_mr', (51, 10)),
    ('rock_mound_bl', (49, 11)),
    ('rock_mound_bc', (50, 11)),
    ('rock_mound_br', (51, 11)),
    ('rock_cave_mouth', (52, 11)),
    ('cliff_top_l', (49, 1)),
    ('cliff_top_c', (50, 1)),
    ('cliff_top_r', (51, 1)),
    ('cliff_mid_l', (49, 2)),
    ('cliff_mid_c', (50, 2)),
    ('cliff_mid_r', (51, 2)),
    ('cliff_edge_l', (49, 3)),
    ('cliff_edge_c', (50, 3)),
    ('cliff_edge_r', (51, 3)),
    ('cliff_face_u_l', (49, 4)),
    ('cliff_face_u_c', (50, 4)),
    ('cliff_face_u_r', (51, 4)),
    ('cliff_face_b_l', (49, 5)),
    ('cliff_face_b_c', (50, 5)),
    ('cliff_face_b_r', (51, 5)),
    ('stairs_tl', (61, 1)),
    ('stairs_tr', (62, 1)),
    ('stairs_ml', (61, 2)),
    ('stairs_mr', (62, 2)),
    ('stairs_bl', (61, 3)),
    ('stairs_br', (62, 3)),
    ('plank_h_l', (60, 4)),
    ('plank_h_m', (61, 4)),
    ('plank_h_r', (62, 4)),
    ('plank_stone_l', (60, 5)),
    ('plank_stone_m', (61, 5)),
    ('plank_stone_r', (62, 5)),
    ('plank_v', (61, 7)),
    ('plank_steps', (62, 7)),
    ('soil_hl', (10, 59)),
    ('soil_hm', (11, 59)),
    ('soil_hr', (12, 59)),
    ('soil_vl', (13, 59)),
    ('soil_vm', (13, 60)),
    ('soil_vb', (13, 61)),
    ('soil_single', (11, 61)),
    ('pad_l', (8, 58)),
    ('pad_r', (9, 58)),
    ('pad_dot', (8, 59)),
    ('rail_tl', (16, 58)),
    ('rail_h', (17, 58)),
    ('rail_tr', (18, 58)),
    ('rail_v', (16, 59)),
    ('rail_bl', (16, 60)),
    ('rail_br', (18, 60)),
    ('rail_post', (19, 58)),
    ('rail_short', (21, 60)),
]

BLOBS = [
    ('road', ('autotile', 2, 0, 2)),
    ('plaza', ('autotile', 2, 0, 3)),
    ('dirt', ('autotile', 2, 0, 0)),
    ('earth', ('autotile', 2, 0, 1)),
    ('fence_wood', ('autotile', 2, 3, 0)),
    ('fence_stone', ('autotile', 2, 3, 1)),
    ('water', ('anim', 1, 4, 1)),
    ('pool', ('anim', 1, 4, 0)),
]

TOWN_PROP_CROPS = {
    'well_full': (22 * 16, 56 * 16, 24 * 16, 58 * 16),
    'noticeboard': (1602, 26 * 16, 1632, 28 * 16),
    'bench_back': (97 * 16, 28 * 16 + 8, 99 * 16, 30 * 16),
    'bench_h': (103 * 16, 30 * 16, 105 * 16, 31 * 16),
    'bench_v': (99 * 16, 30 * 16, 100 * 16, 32 * 16),
    'table_wood': (101 * 16, 30 * 16, 103 * 16, 32 * 16),
    'table_cloth': (99 * 16, 32 * 16, 101 * 16, 34 * 16),
    'stool': (1554, 32 * 16, 1566, 33 * 16),
    'bookshelf_out': (97 * 16, 30 * 16, 99 * 16, 32 * 16),
    'sign_post': (100 * 16, 24 * 16, 101 * 16, 25 * 16),
    'mailbox_red': (1699, 24 * 16, 1710, 25 * 16),
    'mailbox_blue': (1715, 24 * 16, 1726, 25 * 16),
    'statue_front': (105 * 16, 25 * 16, 106 * 16, 27 * 16),
    'crystal_amber': (105 * 16, 27 * 16, 106 * 16, 29 * 16),
    'crystal_cyan': (106 * 16, 27 * 16, 107 * 16, 29 * 16),
    'crystal_green': (107 * 16, 27 * 16, 108 * 16, 29 * 16),
    'tent_orange': (102 * 16, 17 * 16, 105 * 16, 19 * 16),
    'tent_blue': (102 * 16, 23 * 16, 105 * 16, 25 * 16),
    'tent_green': (102 * 16, 25 * 16, 105 * 16, 27 * 16),
    'market_stall': (21 * 16, 53 * 16, 23 * 16, 55 * 16 + 4),
    'bucket_water': (17 * 16, 55 * 16, 18 * 16, 56 * 16),
    'stump': (25 * 16, 4 * 16, 26 * 16, 5 * 16),
    'log_hollow': (22 * 16, 5 * 16, 25 * 16, 6 * 16),
    'log_stack': (27 * 16, 4 * 16, 28 * 16, 6 * 16),
    'hanging_lamp': (106 * 16, 29 * 16, 107 * 16, 31 * 16),
    'banner_blue': (99 * 16, 29 * 16, 100 * 16, 30 * 16),
    'banner_green': (101 * 16, 29 * 16, 102 * 16, 30 * 16),
}

CROP_SPECS = {
    'crop_tomato': ('crop_02.png', 9),
    'crop_pumpkin': ('crop_07.png', 4),
    'crop_sunflower': ('crop_08.png', 5),
    'crop_wheat': ('crop_09.png', 5),
    'crop_carrot': ('crop_15.png', 5),
    'crop_cabbage': ('crop_16.png', 5),
    'crop_strawberry': ('crop_18.png', 5),
    'crop_blueberry': ('crop_19.png', 5),
}

HOUSE_DOORS = {
    'house_04': {'doorKey': 'door_1', 'dx': 32, 'dy': 45},
    'house_08': {'doorKey': 'door_0', 'dx': 32, 'dy': 48},
    'house_10': {'doorKey': 'door_4', 'dx': 32, 'dy': 48},
    'house_12': {'doorKey': 'door_4', 'dx': 32, 'dy': 32},
    'house_02': {'doorKey': 'door_1', 'dx': 32, 'dy': 32},
    'house_05': {'doorKey': 'door_0', 'dx': 16, 'dy': 32},
    'house_06': {'doorKey': 'door_0', 'dx': 32, 'dy': 32},
    'house_07': {'doorKey': 'door_0', 'dx': 32, 'dy': 32},
}

HOUSE_WINDOWS = {
    'house_02': [{'x': 13, 'y': 35, 'w': 4, 'h': 5}, {'x': 19, 'y': 35, 'w': 4, 'h': 5}, {'x': 56, 'y': 20, 'w': 6, 'h': 5}],
    'house_04': [{'x': 13, 'y': 48, 'w': 4, 'h': 5}, {'x': 19, 'y': 48, 'w': 4, 'h': 5}],
    'house_05': [{'x': 41, 'y': 35, 'w': 4, 'h': 5}, {'x': 47, 'y': 35, 'w': 4, 'h': 5}],
    'house_06': [{'x': 13, 'y': 35, 'w': 4, 'h': 5}, {'x': 19, 'y': 35, 'w': 4, 'h': 5}, {'x': 56, 'y': 20, 'w': 6, 'h': 5}],
    'house_07': [{'x': 13, 'y': 35, 'w': 4, 'h': 5}, {'x': 19, 'y': 35, 'w': 4, 'h': 5}],
    'house_08': [{'x': 13, 'y': 51, 'w': 4, 'h': 5}, {'x': 19, 'y': 51, 'w': 4, 'h': 5}],
    'house_10': [{'x': 13, 'y': 51, 'w': 4, 'h': 5}, {'x': 19, 'y': 51, 'w': 4, 'h': 5}],
    'house_12': [{'x': 13, 'y': 35, 'w': 4, 'h': 5}, {'x': 19, 'y': 35, 'w': 4, 'h': 5}],
}

DOOR_SOURCES = {
    'door_0': 'Props/Door/door_0_16x16.png',
    'door_1': 'Props/Door/door_1_16x16.png',
    'door_4': 'Props/Door/door_4_16x16 1.png',
}

STANDARD_PROPS = [
    # (output_dir, src_folder, prefix, stem_out, keep_filter, sat_scale)
    ('trees', 'Trees', 'tree', 'tree', None, 0.76),
    ('rocks', 'Rocks', 'rock', 'rock', {1, 2, 3, 4, 18, 19, 20, 25, 26, 27, 36, 41, 46}, 0.72),
    ('lamps', 'Lamps', 'lamp', 'lamp', None, 0.80),
    ('barrels', 'Barrels', 'barrel', 'barrel', None, 0.76),
    ('crates', 'Crates', 'crate', 'crate', None, 0.76),
    ('books', 'Books', 'book', 'book', None, 0.82),
    ('potted_plants', 'Potted plants', 'potted_plant', 'potted_plant', None, 0.80),
]

# 注意：不包含任何宝箱 (chest) 素材
ANIM_SOURCES = {
    'torch_red': ('Props/Torches/Sprites/Torch_01.png', 16, 32, 0.86),
    'torch_gold': ('Props/Torches/Sprites/Torch_05.png', 16, 32, 0.86),
    'torch_blue': ('Props/Torches/Sprites/Torch_09.png', 16, 32, 0.84),
    'campfire': ('Props/Fire/campfire_16x32.png', 16, 32, 0.88),
    'waterfall': ('Props/Water/waterfall_16x16.png', 16, 16, 0.74),
    'waterfall_splash': ('Props/Water/waterfall_effect_01_16x32.png', 16, 32, 0.74),
    'water_ripple': ('Props/Water/water_01_16x16.png', 16, 16, 0.74),
    'water_shimmer': ('Props/Water/water_02_16x16.png', 16, 16, 0.74),
}

FARMER_SOURCES = {
    'farm_hoe': ('Characters/Farm/farm_hoe_01_32x32.png', 32, 32),
    'farm_water': ('Characters/Farm/farm_watering_02_32x32.png', 32, 32),
}

ANIMAL_SOURCES = {
    'bird1': ('Characters/Animals/bird1_16x20.png', 16, 20, 0),
    'bird2': ('Characters/Animals/bird2_16x20.png', 16, 20, 1),
    'bird3': ('Characters/Animals/bird3_16x20.png', 16, 20, 2),
    'bird4': ('Characters/Animals/bird4_16x20.png', 16, 20, 3),
    'bird5': ('Characters/Animals/bird5_16x20.png', 16, 20, 4),
    'bird6': ('Characters/Animals/bird6_16x20.png', 16, 20, 5),
    'bird_standing': ('Characters/Animals/bird_standing_16x20.png', 16, 20, None),
    'bunny1': ('Characters/Animals/bunny1_16x20.png', 16, 20, None),
    'bunny2': ('Characters/Animals/bunny2_16x20.png', 16, 20, None),
    'cat1': ('Characters/Animals/cat1_16x20.png', 16, 20, None),
    'cat3': ('Characters/Animals/cat3_16x20.png', 16, 20, None),
    'cat_extra': ('Characters/Animals/cat_mouse_additionnal_16x20.png', 16, 20, None),
    'fox1': ('Characters/Animals/fox1_16x20.png', 16, 20, None),
}

OUTDOOR_PROP_DIRS = (
    'barrels', 'books', 'crates', 'crops', 'lamps',
    'potted_plants', 'rocks', 'town', 'trees',
)

OBSOLETE_PROP_DIRS = ('pots', 'torches')


def draw_welcome_sign() -> Image.Image:
    im = Image.new('RGBA', (28, 30), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    ink = '#384a42'
    wood_d = '#6f4e3c'
    wood_m = '#a57450'
    wood_l = '#d3a472'
    roof_d = '#2d5347'
    roof_l = '#4a7a6a'
    paper = '#f5ead0'
    paper_s = '#dfd0ae'
    gold = '#e5bd6c'
    for lx in (6, 20):
        d.rectangle((lx, 18, lx + 2, 29), fill=ink)
        d.rectangle((lx + 1, 19, lx + 1, 28), fill=wood_m)
    d.rectangle((2, 6, 25, 21), fill=ink)
    d.rectangle((3, 7, 24, 20), fill=wood_m)
    d.rectangle((3, 7, 24, 8), fill=wood_l)
    d.rectangle((3, 19, 24, 20), fill=wood_d)
    d.rectangle((5, 9, 22, 18), fill=paper)
    d.rectangle((5, 17, 22, 18), fill=paper_s)
    d.rectangle((7, 11, 9, 13), fill=roof_l)
    d.rectangle((8, 10, 8, 15), fill=roof_d)
    d.rectangle((11, 11, 20, 11), fill='#564538')
    d.rectangle((11, 13, 19, 13), fill='#7b6651')
    d.rectangle((11, 15, 17, 15), fill='#7b6651')
    d.rectangle((1, 4, 26, 6), fill=ink)
    d.rectangle((2, 3, 25, 5), fill=roof_d)
    d.rectangle((3, 2, 24, 4), fill=roof_l)
    d.rectangle((12, 1, 15, 2), fill=gold)
    return im


def draw_core_building_overlays() -> dict:
    overlays = {}

    im = Image.new('RGBA', (24, 34), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle((11, 1, 12, 14), fill='#5e5243')
    d.rectangle((11, 1, 11, 13), fill='#c7b084')
    d.rectangle((11, 0, 12, 1), fill='#e8c373')
    d.polygon([(13, 2), (22, 3), (20, 6), (22, 9), (13, 9)], fill='#345c50')
    d.rectangle((13, 3, 20, 4), fill='#e8c373')
    d.rectangle((13, 7, 19, 7), fill='#26453c')
    d.rectangle((4, 20, 19, 31), fill='#3b4d46')
    d.rectangle((5, 21, 18, 30), fill='#d7bc7f')
    d.rectangle((6, 22, 17, 29), fill='#33584d')
    d.rectangle((11, 23, 12, 28), fill='#f5dca0')
    d.rectangle((9, 25, 14, 26), fill='#f5dca0')
    overlays['crest_mayor'] = im

    im = Image.new('RGBA', (22, 14), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle((1, 1, 20, 12), fill='#4a3b30')
    d.rectangle((2, 2, 19, 11), fill='#c9a56e')
    d.rectangle((3, 3, 18, 10), fill='#3e6456')
    d.rectangle((5, 4, 9, 8), fill='#f7ebd2')
    d.rectangle((12, 4, 16, 8), fill='#eee0c2')
    d.rectangle((10, 4, 11, 9), fill='#a8875a')
    d.rectangle((6, 5, 8, 5), fill='#8e7a62')
    d.rectangle((13, 5, 15, 5), fill='#8e7a62')
    d.rectangle((6, 7, 8, 7), fill='#8e7a62')
    d.rectangle((13, 7, 15, 7), fill='#8e7a62')
    overlays['crest_library'] = im

    im = Image.new('RGBA', (26, 24), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle((6, 10, 19, 21), fill='#523b32')
    d.rectangle((7, 11, 18, 20), fill='#a95b42')
    d.rectangle((8, 12, 17, 19), fill='#f2d699')
    d.rectangle((10, 14, 15, 15), fill='#485a50')
    d.rectangle((11, 16, 14, 17), fill='#34463e')
    d.rectangle((9, 17, 16, 18), fill='#485a50')
    overlays['crest_workshop'] = im

    im = Image.new('RGBA', (22, 14), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle((2, 1, 19, 11), fill='#384752')
    d.rectangle((3, 2, 18, 10), fill='#d7b875')
    d.rectangle((4, 3, 17, 9), fill='#415f6c')
    d.rectangle((7, 5, 14, 6), fill='#f7e3a8')
    d.rectangle((9, 4, 12, 8), fill='#f7e3a8')
    d.rectangle((10, 5, 11, 7), fill='#c7684e')
    overlays['crest_arena'] = im

    return overlays


def source_files(directory: Path, prefix: str):
    if not directory.is_dir():
        return []
    return sorted(
        (p for p in directory.glob('*.png') if p.name.casefold().startswith(prefix.casefold() + '_')),
        key=lambda p: p.name.casefold(),
    )


def parse_blob_tables(src_root: Path):
    text = (src_root / 'Tilesets/Super_Retro_Tilesets.tres').read_text(encoding='utf-8', errors='ignore')
    tiles = defaultdict(dict)
    src_index, in_src = -1, False
    for line in text.splitlines():
        if line.startswith('[sub_resource type="TileSetAtlasSource"'):
            src_index += 1
            in_src = True
            continue
        if line.startswith('['):
            in_src = False
            continue
        if not in_src:
            continue
        m = re.match(r'^(\d+):(\d+)/(\d+)(?:/(.+?))? = (-?\d+)$', line)
        if m:
            tiles[(src_index, int(m.group(1)), int(m.group(2)), int(m.group(3)))][
                m.group(4) or '_exists'
            ] = int(m.group(5))

    out = {}
    for name, (_sheet, source, tset, terrain) in BLOBS:
        table = defaultdict(list)
        for (si, x, y, _alt), f in tiles.items():
            if si != source or f.get('terrain_set') != tset or f.get('terrain') != terrain:
                continue
            mask = 0
            for bit, side in enumerate(SIDES):
                if f.get(f'terrains_peering_bit/{side}') == terrain:
                    mask |= 1 << bit
            table[mask].append((x, y))
        out[name] = {int(k): v[0] for k, v in table.items()}
    return out


def crop_tile(im: Image.Image, cx: int, cy: int) -> Image.Image:
    return im.crop((cx * T, cy * T, (cx + 1) * T, (cy + 1) * T))


def compute_asset_version() -> str:
    digest = hashlib.sha256()
    for name in ('town_tiles.png', 'water_anim.png', 'town_tiles.json'):
        digest.update((OUT_TILESET / name).read_bytes())
    portraits_dir = PIXEL / 'portraits/galgame'
    if portraits_dir.is_dir():
        for portrait in sorted(portraits_dir.glob('*.png')):
            digest.update(portrait.name.encode('utf-8'))
            digest.update(portrait.read_bytes())
    maps_dir = REPO / 'frontend/public/assets/maps'
    if maps_dir.is_dir():
        for map_file in sorted(maps_dir.glob('*.json')):
            digest.update(map_file.name.encode('utf-8'))
            digest.update(map_file.read_bytes())
    return digest.hexdigest()[:10]


def emit_runtime_manifest(manifest: dict, asset_version: str):
    def stems(directory: Path):
        return sorted(f.stem for f in directory.glob('*.png'))

    chars = stems(OUT_CHARS)
    houses = stems(OUT_HOUSES)
    prop_groups = [(d, stems(OUT_PROPS / d)) for d in OUTDOOR_PROP_DIRS if (OUT_PROPS / d).is_dir()]

    def ts_list(items):
        return '[' + ', '.join(f"'{n}'" for n in items) + ']'

    body = [
        '/* eslint-disable */',
        '/**',
        ' * Super Retro World 运行时资产清单（青松学镇绘本调色版）。',
        ' *',
        ' * 由 scripts/build_srw_assets.py 生成，勿手改：重新切片后请重跑该脚本。',
        ' * 游戏和地图预览按这份表加载贴图，因此切片与运行时不可能走偏。',
        ' *',
        ' * 贴图键统一为 `srw_<文件名>`，与 generate-maps.mjs 地图对象里的 sprite 字段同名。',
        ' */',
        f"export const SRW_ASSET_VERSION = '{asset_version}' as const;",
        'export function withWorldAssetVersion(path: string): string {',
        "  if (!path.startsWith('/assets/pixel/') && !path.startsWith('/assets/maps/')) return path;",
        "  return path.includes('?') ? `${path}&v=${SRW_ASSET_VERSION}` : `${path}?v=${SRW_ASSET_VERSION}`;",
        '}',
        '',
        "export const SRW_TILESET_KEY = 'srw_town' as const;",
        "export const SRW_TILESET_URL = '/assets/pixel/tilesets/super-retro-world/town_tiles.png' as const;",
        "export const SRW_WATER_ANIM_URL = '/assets/pixel/tilesets/super-retro-world/water_anim.png' as const;",
        "export const SRW_ATLAS_MANIFEST_URL = '/assets/pixel/tilesets/super-retro-world/town_tiles.json' as const;",
        f"export const SRW_TILE_SIZE = {int(manifest['tileSize'])};",
        f"export const SRW_TILE_COLUMNS = {int(manifest['tileset']['columns'])};",
        f"export const SRW_TILE_COUNT = {int(manifest['tileset']['tileCount'])};",
        '',
        '/** 角色表：48x80 = 3 帧 x 4 朝向，单帧 16x20。 */',
        f'export const SRW_CHARA_KEYS = {ts_list(chars)};',
        'export const SRW_CHARA_FRAME = { frameWidth: 16, frameHeight: 20 } as const;',
        '',
        '/** 整栋房屋精灵（一文件一张，尺寸各异）。 */',
        f'export const SRW_HOUSE_KEYS = {ts_list(houses)};',
        '',
        '/** 户外道具精灵：按目录分组（目录名参与 URL 拼装）。 */',
        'export const SRW_PROP_GROUPS: ReadonlyArray<{ dir: string; stems: string[] }> = [',
    ]
    for d, items in prop_groups:
        body.append(f"  {{ dir: '{d}', stems: {ts_list(items)} }},")
    body += [
        '];',
        '',
        '/** 建筑门动画表。 */',
        f"export const SRW_DOORS = {json.dumps(manifest['doors'], ensure_ascii=False, indent=2)} as const;",
        '',
        '/** 户外循环动画道具表（不含宝箱）。 */',
        f"export const SRW_ANIMS = {json.dumps(manifest['anims'], ensure_ascii=False, indent=2)} as const;",
        '',
        '/** 社区菜圃农夫精灵表。 */',
        f"export const SRW_FARMERS = {json.dumps(manifest['farmers'], ensure_ascii=False, indent=2)} as const;",
        '',
        '/** 户外小动物精灵表（含严格锁色索引）。 */',
        f"export const SRW_ANIMALS = {json.dumps(manifest['animals'], ensure_ascii=False, indent=2)} as const;",
        '',
    ]
    RUNTIME_TS.write_text('\n'.join(body), encoding='utf-8', newline='\n')
    print(
        f'运行时清单 -> {RUNTIME_TS.relative_to(REPO)} '
        f'(角色 {len(chars)} / 房屋 {len(houses)} / 道具目录 {len(prop_groups)})'
    )


def main():
    parser = argparse.ArgumentParser(
        description='Prepare storybook-toned SRW slices, or validate a source pack without writing files.'
    )
    parser.add_argument('--source', type=Path, default=SRC, help='Source asset directory (read-only)')
    parser.add_argument('--check', action='store_true', help='Validate and compare against current outputs without writing')
    args = parser.parse_args()
    src_root = args.source.resolve()

    chars_dir = src_root / 'Characters'
    if not source_files(chars_dir, 'chara'):
        chars_dir = chars_dir / 'Characters'
    characters = source_files(chars_dir, 'chara')
    houses = source_files(src_root / 'Props/Houses/Sprites', 'house')
    std_props = {
        sub: source_files(src_root / 'Props' / src_folder / 'Sprites', prefix)
        for sub, src_folder, prefix, _stem, _keep, _sat in STANDARD_PROPS
    }
    if not characters or not houses or any(not files for files in std_props.values()):
        raise SystemExit('源包缺少角色、房屋或必需道具；未修改任何输出。')

    raw_sheets = {
        'tileset': Image.open(src_root / 'Tilesets/SuperRetroWorld_Farming_Tileset.png').convert('RGBA'),
        'autotile': Image.open(src_root / 'Tilesets/SuperRetroWorld_Farming_Autotile.png').convert('RGBA'),
        'anim': Image.open(src_root / 'Tilesets/SuperRetroWorld_Farming_Autotile_Anim.png').convert('RGBA'),
    }
    blobs = parse_blob_tables(src_root)

    # 1. 合成绘本调色主图集 town_tiles.png（单版本，无 vivid 副本）
    entries_raw = []
    single_map = {}
    for key, (cx, cy) in SINGLES:
        single_map[key] = len(entries_raw)
        entries_raw.append((key, crop_tile(raw_sheets['tileset'], cx, cy)))

    blob_map = {}
    for name, (sheet_name, _s, _t, _e) in BLOBS:
        maskmap = {}
        for mask, (ax, ay) in sorted(blobs[name].items()):
            maskmap[str(mask)] = len(entries_raw)
            entries_raw.append((f'{name}_{mask}', crop_tile(raw_sheets[sheet_name], ax, ay)))
        blob_map[name] = maskmap

    rows = -(-len(entries_raw) // ATLAS_COLS)
    atlas_w, atlas_h = ATLAS_COLS * T, rows * T
    atlas_raw = Image.new('RGBA', (atlas_w, atlas_h), (0, 0, 0, 0))
    for i, (_key, tile_im) in enumerate(entries_raw):
        ox, oy = (i % ATLAS_COLS) * T, (i // ATLAS_COLS) * T
        atlas_raw.paste(tile_im, (ox, oy))
    atlas_toned = tone_image(atlas_raw, sat_scale=0.74)

    # 2. 合成绘本调色 4 帧动态水面图集 water_anim.png
    water_masks = sorted(blobs['water'].keys())
    pool_masks = sorted(blobs['pool'].keys())
    wa_cols = max(len(water_masks), len(pool_masks))
    water_anim_raw = Image.new('RGBA', (wa_cols * T, 8 * T), (0, 0, 0, 0))
    water_anim_index = {'water': {}, 'pool': {}}
    for col, mask in enumerate(water_masks):
        ax, ay = blobs['water'][mask]
        water_anim_index['water'][str(mask)] = col
        for f in range(4):
            water_anim_raw.paste(crop_tile(raw_sheets['anim'], ax + f * 12, ay), (col * T, f * T))
    for col, mask in enumerate(pool_masks):
        ax, ay = blobs['pool'][mask]
        water_anim_index['pool'][str(mask)] = col
        for f in range(4):
            water_anim_raw.paste(crop_tile(raw_sheets['anim'], ax + f * 12, ay), (col * T, (4 + f) * T))
    water_anim_toned = tone_image(water_anim_raw, sat_scale=0.74)

    if args.check:
        def pixels(im: Image.Image):
            rgba = im.convert('RGBA')
            return list(rgba.get_flattened_data() if hasattr(rgba, 'get_flattened_data') else rgba.getdata())

        def matches(path: Path, expected: Image.Image) -> bool:
            if not path.exists():
                return False
            with Image.open(path) as existing:
                return existing.size == expected.size and pixels(existing) == pixels(expected)

        atlas_matches = matches(OUT_TILESET / 'town_tiles.png', atlas_toned)
        water_matches = matches(OUT_TILESET / 'water_anim.png', water_anim_toned)
        print(json.dumps({
            'source': str(src_root),
            'characters': len(characters),
            'houses': len(houses),
            'props': {k: len(v) for k, v in std_props.items()},
            'atlas': [atlas_w, atlas_h],
            'tile_count': len(entries_raw),
            'water_anim': [wa_cols * T, 8 * T],
            'atlas_matches_current': atlas_matches,
            'water_anim_matches_current': water_matches,
            'writes': False,
        }, ensure_ascii=False))
        return

    # 清理不再使用的静态 pots / torches 目录，避免残留悬空旧资产
    for obsolete in OBSOLETE_PROP_DIRS:
        obsolete_dir = OUT_PROPS / obsolete
        if obsolete_dir.is_dir():
            shutil.rmtree(obsolete_dir)

    for d in [
        OUT_TILESET, OUT_HOUSES, OUT_CHARS, OUT_FARMERS, OUT_ANIMALS,
        OUT_PROPS / 'doors', OUT_PROPS / 'crops', OUT_PROPS / 'town', OUT_PROPS / 'anims',
        *(OUT_PROPS / sub for sub, *_ in STANDARD_PROPS),
    ]:
        d.mkdir(parents=True, exist_ok=True)

    atlas_toned.save(OUT_TILESET / 'town_tiles.png')
    water_anim_toned.save(OUT_TILESET / 'water_anim.png')

    # 3. 建筑（12 栋绘本调色）
    for old in OUT_HOUSES.glob('*.png'):
        old.unlink()
    houses_meta = {}
    for p in houses:
        im = Image.open(p).convert('RGBA')
        toned = tone_image(im, sat_scale=0.76)
        toned.save(OUT_HOUSES / p.name)
        bb = im.getbbox() or (0, 0, im.width, im.height)
        stem = p.stem
        houses_meta[stem] = {
            'url': f'/assets/pixel/buildings/super-retro-world/{p.name}',
            'width': im.width,
            'height': im.height,
            'visualBbox': list(bb),
            'door': HOUSE_DOORS.get(stem),
            'windows': HOUSE_WINDOWS.get(stem, []),
        }

    # 4. 门动画表
    doors_dir = OUT_PROPS / 'doors'
    for old in doors_dir.glob('*.png'):
        old.unlink()
    doors_meta = {}
    for key, rel in DOOR_SOURCES.items():
        im = tone_image(Image.open(src_root / rel).convert('RGBA'), sat_scale=0.76)
        im.save(doors_dir / f'{key}.png')
        doors_meta[key] = {
            'url': f'/assets/pixel/props/super-retro-world/doors/{key}.png',
            'frameWidth': 16,
            'frameHeight': 16,
            'frames': im.height // 16,
        }

    # 5. 标准户外道具
    props_meta = {}
    for sub, _src_folder, _prefix, stem_out, keep_filter, sat_scale in STANDARD_PROPS:
        dst_dir = OUT_PROPS / sub
        for old in dst_dir.glob('*.png'):
            old.unlink()
        for i, src in enumerate(std_props[sub], 1):
            if keep_filter and i not in keep_filter:
                continue
            key = f'{stem_out}_{i:02d}'
            im = tone_image(Image.open(src).convert('RGBA'), sat_scale=sat_scale)
            im.save(dst_dir / f'{key}.png')
            w, h = im.size
            xs = [x for y in range(max(0, h - 10), h) for x in range(w) if im.getpixel((x, y))[3] > 20]
            props_meta[key] = {
                'url': f'/assets/pixel/props/super-retro-world/{sub}/{key}.png',
                'group': sub,
                'width': w,
                'height': h,
                'baseSpan': [min(xs), max(xs)] if xs else [0, w - 1],
            }

    # 6. 菜圃作物
    crops_dir = OUT_PROPS / 'crops'
    for old in crops_dir.glob('*.png'):
        old.unlink()
    for key, (fname, frame_idx) in CROP_SPECS.items():
        im = Image.open(src_root / 'Props/Crops/Sprites' / fname).convert('RGBA')
        fw = 18
        sub_im = im.crop((frame_idx * fw, 0, (frame_idx + 1) * fw, im.height))
        bb = sub_im.getbbox()
        trimmed = tone_image(sub_im.crop(bb) if bb else sub_im, sat_scale=0.82)
        trimmed.save(crops_dir / f'{key}.png')
        props_meta[key] = {
            'url': f'/assets/pixel/props/super-retro-world/crops/{key}.png',
            'group': 'crops',
            'width': trimmed.width,
            'height': trimmed.height,
        }

    # 7. 小镇切片道具 + 手绘欢迎牌与四馆徽饰
    town_dir = OUT_PROPS / 'town'
    for old in town_dir.glob('*.png'):
        old.unlink()
    for key, box in TOWN_PROP_CROPS.items():
        sub_im = raw_sheets['tileset'].crop(box)
        bb = sub_im.getbbox()
        trimmed = tone_image(sub_im.crop(bb) if bb else sub_im, sat_scale=0.78)
        trimmed.save(town_dir / f'{key}.png')
        props_meta[key] = {
            'url': f'/assets/pixel/props/super-retro-world/town/{key}.png',
            'group': 'town',
            'width': trimmed.width,
            'height': trimmed.height,
        }
    for key, pim in {'welcome_sign': draw_welcome_sign(), **draw_core_building_overlays()}.items():
        pim.save(town_dir / f'{key}.png')
        props_meta[key] = {
            'url': f'/assets/pixel/props/super-retro-world/town/{key}.png',
            'group': 'town',
            'width': pim.width,
            'height': pim.height,
        }

    # 8. 动画精灵表（火把、篝火、瀑布与水花波纹；不含宝箱）
    anims_dir = OUT_PROPS / 'anims'
    for old in anims_dir.glob('*.png'):
        old.unlink()
    anims_meta = {}
    for key, (rel, fw, fh, sat) in ANIM_SOURCES.items():
        im = tone_image(Image.open(src_root / rel).convert('RGBA'), sat_scale=sat)
        assert im.width % fw == 0 and im.height % fh == 0, f'Invalid frame split for {key}: {im.size}'
        im.save(anims_dir / f'{key}.png')
        anims_meta[key] = {
            'url': f'/assets/pixel/props/super-retro-world/anims/{key}.png',
            'width': im.width,
            'height': im.height,
            'frameWidth': fw,
            'frameHeight': fh,
            'cols': im.width // fw,
            'rows': im.height // fh,
        }

    # 9. 全量 32 名角色表（保留 characters.json 全部引用，绘本调色）
    for old in OUT_CHARS.glob('*.png'):
        old.unlink()
    chars_meta = {}
    for p in characters:
        im = tone_image(Image.open(p).convert('RGBA'), sat_scale=0.84)
        assert im.size == (48, 80), f'Unexpected character sprite size for {p.name}: {im.size}'
        im.save(OUT_CHARS / p.name)
        chars_meta[p.stem] = {
            'url': f'/assets/pixel/sprites/super-retro-world/characters/{p.name}',
            'width': im.width,
            'height': im.height,
            'frameWidth': 16,
            'frameHeight': 20,
        }

    # 10. 社区菜圃农夫精灵表
    for old in OUT_FARMERS.glob('*.png'):
        old.unlink()
    farmers_meta = {}
    for key, (rel, fw, fh) in FARMER_SOURCES.items():
        im = tone_image(Image.open(src_root / rel).convert('RGBA'), sat_scale=0.84)
        assert im.width % fw == 0 and im.height % fh == 0, f'Invalid farmer frame split {key}: {im.size}'
        im.save(OUT_FARMERS / f'{key}.png')
        farmers_meta[key] = {
            'url': f'/assets/pixel/sprites/super-retro-world/farmers/{key}.png',
            'width': im.width,
            'height': im.height,
            'frameWidth': fw,
            'frameHeight': fh,
        }

    # 11. 户外小动物精灵表（严格锁色 colorIdx = 0..5）
    for old in OUT_ANIMALS.glob('*.png'):
        old.unlink()
    animals_meta = {}
    for key, (rel, fw, fh, color_idx) in ANIMAL_SOURCES.items():
        im = tone_image(Image.open(src_root / rel).convert('RGBA'), sat_scale=0.84)
        assert im.width % fw == 0 and im.height % fh == 0, f'Invalid animal frame split {key}: {im.size}'
        im.save(OUT_ANIMALS / f'{key}.png')
        entry = {
            'url': f'/assets/pixel/sprites/super-retro-world/animals/{key}.png',
            'width': im.width,
            'height': im.height,
            'frameWidth': fw,
            'frameHeight': fh,
        }
        if color_idx is not None:
            entry['colorIdx'] = color_idx
            entry['standRightFrame'] = color_idx
            entry['standLeftFrame'] = color_idx + 6
        animals_meta[key] = entry

    manifest = {
        'comment': 'Super Retro World 绘本调色单图集清单。生成器与运行时读此文件，不直接读源包。',
        'authoritative': '由 scripts/build_srw_assets.py 生成，勿手改',
        'version': 2,
        'tileSize': T,
        'columns': ATLAS_COLS,
        'image': 'town_tiles.png',
        'tileset': {
            'url': '/assets/pixel/tilesets/super-retro-world/town_tiles.png',
            'columns': ATLAS_COLS,
            'tileCount': len(entries_raw),
            'imageWidth': atlas_w,
            'imageHeight': atlas_h,
            'single': single_map,
            'blob': blob_map,
        },
        'waterAnim': {
            'url': '/assets/pixel/tilesets/super-retro-world/water_anim.png',
            'columns': wa_cols,
            'rows': 8,
            'frames': 4,
            'masks': water_anim_index,
        },
        'houses': houses_meta,
        'doors': doors_meta,
        'props': props_meta,
        'anims': anims_meta,
        'characters': chars_meta,
        'farmers': farmers_meta,
        'animals': animals_meta,
        'charSheet': {
            'size': [48, 80],
            'frame': [16, 20],
            'framesPerDir': 3,
            'dirRowOrder': ['DOWN', 'LEFT', 'RIGHT', 'UP'],
            'idleFrame': 0,
        },
    }

    (OUT_TILESET / 'town_tiles.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
        newline='\n',
    )
    emit_runtime_manifest(manifest, compute_asset_version())
    # Rebuild packed runtime atlases and refresh full-scope SRW_ASSET_VERSION.
    import build_world_atlases  # noqa: PLC0415
    build_world_atlases.main()

    print(
        f'已生成绘本调色图集 {atlas_w}x{atlas_h} ({len(entries_raw)} 格), '
        f'water_anim {wa_cols * T}x{8 * T}, {len(houses_meta)} 房屋, {len(props_meta)} 道具, '
        f'{len(anims_meta)} 动画, {len(chars_meta)} 角色, {len(farmers_meta)} 农夫, {len(animals_meta)} 动物。'
    )


if __name__ == '__main__':
    main()
