/* eslint-disable */
/**
 * Super Retro World 运行时资产清单（青松学镇绘本调色版）。
 *
 * 由 scripts/build_srw_assets.py 生成，勿手改：重新切片后请重跑该脚本。
 * 游戏和地图预览按这份表加载贴图，因此切片与运行时不可能走偏。
 *
 * 贴图键统一为 `srw_<文件名>`，与 generate-maps.mjs 地图对象里的 sprite 字段同名。
 */
export const SRW_ASSET_VERSION = '840b5bd87d' as const;
export function withWorldAssetVersion(path: string): string {
  if (!path.startsWith('/assets/pixel/') && !path.startsWith('/assets/maps/')) return path;
  return path.includes('?') ? `${path}&v=${SRW_ASSET_VERSION}` : `${path}?v=${SRW_ASSET_VERSION}`;
}

export const SRW_TILESET_KEY = 'srw_town' as const;
export const SRW_TILESET_URL = '/assets/pixel/tilesets/super-retro-world/town_tiles.png' as const;
export const SRW_WATER_ANIM_URL = '/assets/pixel/tilesets/super-retro-world/water_anim.png' as const;
export const SRW_ATLAS_MANIFEST_URL = '/assets/pixel/tilesets/super-retro-world/town_tiles.json' as const;
export const SRW_TILE_SIZE = 16;
export const SRW_TILE_COLUMNS = 32;
export const SRW_TILE_COUNT = 454;

/** 角色表：48x80 = 3 帧 x 4 朝向，单帧 16x20。 */
export const SRW_CHARA_KEYS = ['chara_0', 'chara_1', 'chara_10', 'chara_11', 'chara_12', 'chara_13', 'chara_14', 'chara_15', 'chara_16', 'chara_17', 'chara_18', 'chara_19', 'chara_2', 'chara_20', 'chara_21', 'chara_22', 'chara_23', 'chara_24', 'chara_25', 'chara_26', 'chara_27', 'chara_28', 'chara_29', 'chara_3', 'chara_30', 'chara_31', 'chara_4', 'chara_5', 'chara_6', 'chara_7', 'chara_8', 'chara_9'];
export const SRW_CHARA_FRAME = { frameWidth: 16, frameHeight: 20 } as const;

/** 整栋房屋精灵（一文件一张，尺寸各异）。 */
export const SRW_HOUSE_KEYS = ['house_01', 'house_02', 'house_03', 'house_04', 'house_05', 'house_06', 'house_07', 'house_08', 'house_09', 'house_10', 'house_11', 'house_12'];

/** 户外道具精灵：按目录分组（目录名参与 URL 拼装）。 */
export const SRW_PROP_GROUPS: ReadonlyArray<{ dir: string; stems: string[] }> = [
  { dir: 'barrels', stems: ['barrel_01', 'barrel_02', 'barrel_03', 'barrel_04', 'barrel_05'] },
  { dir: 'books', stems: ['book_01', 'book_02', 'book_03', 'book_04', 'book_05', 'book_06', 'book_07'] },
  { dir: 'crates', stems: ['crate_01', 'crate_02', 'crate_03', 'crate_04', 'crate_05', 'crate_06', 'crate_07', 'crate_08'] },
  { dir: 'crops', stems: ['crop_blueberry', 'crop_cabbage', 'crop_carrot', 'crop_pumpkin', 'crop_strawberry', 'crop_sunflower', 'crop_tomato', 'crop_wheat'] },
  { dir: 'lamps', stems: ['lamp_01', 'lamp_02', 'lamp_03', 'lamp_04', 'lamp_05'] },
  { dir: 'potted_plants', stems: ['potted_plant_01', 'potted_plant_02', 'potted_plant_03', 'potted_plant_04', 'potted_plant_05', 'potted_plant_06', 'potted_plant_07', 'potted_plant_08', 'potted_plant_09', 'potted_plant_10', 'potted_plant_11', 'potted_plant_12', 'potted_plant_13', 'potted_plant_14', 'potted_plant_15'] },
  { dir: 'rocks', stems: ['rock_01', 'rock_02', 'rock_03', 'rock_04', 'rock_18', 'rock_19', 'rock_20', 'rock_25', 'rock_26', 'rock_27', 'rock_36', 'rock_41', 'rock_46'] },
  { dir: 'town', stems: ['banner_blue', 'banner_green', 'bench_back', 'bench_h', 'bench_v', 'bookshelf_out', 'bucket_water', 'crest_arena', 'crest_library', 'crest_mayor', 'crest_workshop', 'crystal_amber', 'crystal_cyan', 'crystal_green', 'hanging_lamp', 'log_hollow', 'log_stack', 'mailbox_blue', 'mailbox_red', 'market_stall', 'noticeboard', 'sign_post', 'statue_front', 'stool', 'stump', 'table_cloth', 'table_wood', 'tent_blue', 'tent_green', 'tent_orange', 'welcome_sign', 'well_full'] },
  { dir: 'trees', stems: ['tree_01', 'tree_02', 'tree_03', 'tree_04', 'tree_05', 'tree_06', 'tree_07', 'tree_08', 'tree_09', 'tree_10', 'tree_11', 'tree_12', 'tree_13', 'tree_14', 'tree_15'] },
];

/** 建筑门动画表。 */
export const SRW_DOORS = {
  "door_0": {
    "url": "/assets/pixel/props/super-retro-world/doors/door_0.png",
    "frameWidth": 16,
    "frameHeight": 16,
    "frames": 4
  },
  "door_1": {
    "url": "/assets/pixel/props/super-retro-world/doors/door_1.png",
    "frameWidth": 16,
    "frameHeight": 16,
    "frames": 4
  },
  "door_4": {
    "url": "/assets/pixel/props/super-retro-world/doors/door_4.png",
    "frameWidth": 16,
    "frameHeight": 16,
    "frames": 4
  }
} as const;

/** 户外循环动画道具表（不含宝箱）。 */
export const SRW_ANIMS = {
  "torch_red": {
    "url": "/assets/pixel/props/super-retro-world/anims/torch_red.png",
    "width": 48,
    "height": 32,
    "frameWidth": 16,
    "frameHeight": 32,
    "cols": 3,
    "rows": 1
  },
  "torch_gold": {
    "url": "/assets/pixel/props/super-retro-world/anims/torch_gold.png",
    "width": 48,
    "height": 32,
    "frameWidth": 16,
    "frameHeight": 32,
    "cols": 3,
    "rows": 1
  },
  "torch_blue": {
    "url": "/assets/pixel/props/super-retro-world/anims/torch_blue.png",
    "width": 48,
    "height": 32,
    "frameWidth": 16,
    "frameHeight": 32,
    "cols": 3,
    "rows": 1
  },
  "campfire": {
    "url": "/assets/pixel/props/super-retro-world/anims/campfire.png",
    "width": 48,
    "height": 128,
    "frameWidth": 16,
    "frameHeight": 32,
    "cols": 3,
    "rows": 4
  },
  "waterfall": {
    "url": "/assets/pixel/props/super-retro-world/anims/waterfall.png",
    "width": 48,
    "height": 16,
    "frameWidth": 16,
    "frameHeight": 16,
    "cols": 3,
    "rows": 1
  },
  "waterfall_splash": {
    "url": "/assets/pixel/props/super-retro-world/anims/waterfall_splash.png",
    "width": 48,
    "height": 32,
    "frameWidth": 16,
    "frameHeight": 32,
    "cols": 3,
    "rows": 1
  },
  "water_ripple": {
    "url": "/assets/pixel/props/super-retro-world/anims/water_ripple.png",
    "width": 48,
    "height": 16,
    "frameWidth": 16,
    "frameHeight": 16,
    "cols": 3,
    "rows": 1
  },
  "water_shimmer": {
    "url": "/assets/pixel/props/super-retro-world/anims/water_shimmer.png",
    "width": 48,
    "height": 16,
    "frameWidth": 16,
    "frameHeight": 16,
    "cols": 3,
    "rows": 1
  }
} as const;

/** 社区菜圃农夫精灵表。 */
export const SRW_FARMERS = {
  "farm_hoe": {
    "url": "/assets/pixel/sprites/super-retro-world/farmers/farm_hoe.png",
    "width": 96,
    "height": 128,
    "frameWidth": 32,
    "frameHeight": 32
  },
  "farm_water": {
    "url": "/assets/pixel/sprites/super-retro-world/farmers/farm_water.png",
    "width": 96,
    "height": 128,
    "frameWidth": 32,
    "frameHeight": 32
  }
} as const;

/** 户外小动物精灵表（含严格锁色索引）。 */
export const SRW_ANIMALS = {
  "bird1": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird1.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20,
    "colorIdx": 0,
    "standRightFrame": 0,
    "standLeftFrame": 6
  },
  "bird2": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird2.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20,
    "colorIdx": 1,
    "standRightFrame": 1,
    "standLeftFrame": 7
  },
  "bird3": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird3.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20,
    "colorIdx": 2,
    "standRightFrame": 2,
    "standLeftFrame": 8
  },
  "bird4": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird4.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20,
    "colorIdx": 3,
    "standRightFrame": 3,
    "standLeftFrame": 9
  },
  "bird5": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird5.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20,
    "colorIdx": 4,
    "standRightFrame": 4,
    "standLeftFrame": 10
  },
  "bird6": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird6.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20,
    "colorIdx": 5,
    "standRightFrame": 5,
    "standLeftFrame": 11
  },
  "bird_standing": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bird_standing.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  },
  "bunny1": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bunny1.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  },
  "bunny2": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/bunny2.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  },
  "cat1": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/cat1.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  },
  "cat3": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/cat3.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  },
  "cat_extra": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/cat_extra.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  },
  "fox1": {
    "url": "/assets/pixel/sprites/super-retro-world/animals/fox1.png",
    "width": 48,
    "height": 80,
    "frameWidth": 16,
    "frameHeight": 20
  }
} as const;
