#!/usr/bin/env node
/**
 * generate-maps.mjs — 游戏化Python教学智能体「青松学镇」56×44 地图生成器
 *
 * 读取由 scripts/build_srw_assets.py 生成的权威绘本图集清单
 * `frontend/public/assets/pixel/tilesets/super-retro-world/town_tiles.json`，
 * 生成：
 *   - frontend/public/assets/maps/town_hub.json       Tiled 兼容 56×44 地图（含周边林地与完整静态物体，供总览图与入场背景复用）
 *   - frontend/public/assets/maps/town_hub_meta.json  实时运行元数据（精细碰撞体、屋檐/树冠穿透区、桥梁栏杆、动态水面、近门动画、夜间暖窗、光源、小动物、漫步村民、菜圃农夫、户外轻互动、路网与寻路格）
 *   - frontend/public/assets/maps/index.json          地图索引
 *
 * 不会触碰 4 个室内地图（library.json / mayor_hall.json / workshop.json / arena.json）。
 *
 * 用法：
 *   node scripts/generate-maps.mjs [--dry-run]
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const MAPS_DIR = path.join(REPO_ROOT, 'frontend', 'public', 'assets', 'maps');
const MANIFEST_PATH = path.join(
  REPO_ROOT,
  'frontend',
  'public',
  'assets',
  'pixel',
  'tilesets',
  'super-retro-world',
  'town_tiles.json',
);

const TILE = 16;
const W = 56;
const H = 44;

const MAT = {
  GRASS: 0,
  ROAD: 1,
  PLAZA: 2,
  DIRT: 3,
  EARTH: 4,
  WATER: 5,
  POOL: 6,
};

const NEIGHBOR_DELTAS = [
  [0, -1], [1, -1], [1, 0], [1, 1],
  [0, 1], [-1, 1], [-1, 0], [-1, -1],
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGrid(w, h, fill = MAT.GRASS) {
  return Array.from({ length: h }, () => new Array(w).fill(fill));
}

function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < W && y < H;
}

function gridFill(grid, x0, y0, x1, y1, mat) {
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y += 1) {
    for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x += 1) {
      grid[y][x] = mat;
    }
  }
}

function gridStampDisc(grid, cx, cy, r, mat) {
  for (let y = Math.max(0, Math.floor(cy - r - 1)); y <= Math.min(H - 1, Math.ceil(cy + r + 1)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - r - 1)); x <= Math.min(W - 1, Math.ceil(cx + r + 1)); x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) {
        grid[y][x] = mat;
      }
    }
  }
}

function gridPaintRibbon(grid, pts, radius, mat) {
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist * 5));
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      gridStampDisc(grid, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, mat);
    }
  }
}

function gridStampOrganicEllipse(grid, cx, cy, rx, ry, mat, seed = 1, wob = 0.14) {
  for (let y = Math.max(0, Math.floor(cy - ry - 2)); y <= Math.min(H - 1, Math.ceil(cy + ry + 2)); y += 1) {
    for (let x = Math.max(0, Math.floor(cx - rx - 2)); x <= Math.min(W - 1, Math.ceil(cx + rx + 2)); x += 1) {
      const ang = Math.atan2(y - cy, x - cx);
      const k = 1 + Math.sin(ang * 3 + seed) * wob * 0.6 + Math.cos(ang * 5 - seed * 1.3) * wob * 0.4;
      if (((x - cx) / (rx * k)) ** 2 + ((y - cy) / (ry * k)) ** 2 <= 1) {
        grid[y][x] = mat;
      }
    }
  }
}

function smoothMaterial(grid, mat) {
  for (let pass = 0; pass < 2; pass += 1) {
    const copy = grid.map((r) => r.slice());
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const orth = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => copy[y + dy][x + dx] === mat).length;
        if (copy[y][x] !== mat && orth >= 3) grid[y][x] = mat;
        if (copy[y][x] === mat && orth === 0) grid[y][x] = MAT.GRASS;
      }
    }
  }
}

function canonicalMask(m) {
  const TOP = 0, TR = 1, RIGHT = 2, BR = 3, BOTTOM = 4, BL = 5, LEFT = 6, TL = 7;
  for (const [corner, a, b] of [[TR, TOP, RIGHT], [BR, RIGHT, BOTTOM], [BL, BOTTOM, LEFT], [TL, LEFT, TOP]]) {
    if (!((m & (1 << a)) && (m & (1 << b)))) m &= ~(1 << corner);
  }
  return m;
}

function maskOf(grid, matchFn, x, y) {
  let m = 0;
  for (let bit = 0; bit < 8; bit += 1) {
    const [dx, dy] = NEIGHBOR_DELTAS[bit];
    const nx = x + dx;
    const ny = y + dy;
    if (inBounds(nx, ny) && matchFn(grid[ny][nx], nx, ny)) {
      m |= 1 << bit;
    }
  }
  return canonicalMask(m);
}

function lookupBlob(table, m) {
  const key = String(canonicalMask(m));
  if (table[key] !== undefined) return table[key];
  let best = null;
  for (const k of Object.keys(table)) {
    const d = (Number(k) ^ Number(key)).toString(2).split('1').length - 1;
    if (!best || d < best[0]) best = [d, k];
  }
  return best ? table[best[1]] : table['0'];
}

function rectIntersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

async function buildTownHub() {
  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  const S = manifest.tileset.single;
  const B = manifest.tileset.blob;
  const gid = (idx) => idx + 1;

  const rand = mulberry32(0x20261129);
  const grid = makeGrid(W, H, MAT.GRASS);
  const ground = new Array(W * H).fill(gid(S.grass));
  const detailLayer = new Array(W * H).fill(0);
  const decoration = new Array(W * H).fill(0);

  // =========================================================================
  // 1. 路网骨架与水系
  // =========================================================================
  const roadSkeleton = [
    { tier: 'arterial', name: '图书馆大道', pts: [[23, 24], [17, 24], [12, 24]] },
    { tier: 'arterial', name: '练习屋大道', pts: [[33, 23], [38, 23], [43, 23]] },
    { tier: 'loop', name: '听涛湖畔小径', pts: [[43, 23], [44, 26], [47, 27], [49, 27]] },
    { tier: 'arterial', name: '东门出镇大道', pts: [[49, 27], [52, 27], [55, 27]] },
    { tier: 'loop', name: '湖西连廊道', pts: [[44, 26], [43, 29], [41, 32], [41, 35]] },
    { tier: 'arterial', name: '实验室林荫道', pts: [[32, 27], [32, 31], [32, 34], [36, 35]] },
    { tier: 'loop', name: '南东环道', pts: [[36, 35], [32, 36], [29, 36]] },
    { tier: 'loop', name: '湖畔观景道', pts: [[36, 35], [40, 35], [42, 35]] },
    { tier: 'loop', name: '西苑书香巷', pts: [[12, 24], [14, 27], [14, 31], [14, 34], [15, 36], [19, 36], [24, 36], [27, 36]] },
    { tier: 'loop', name: '书香门前径', pts: [[14, 34], [10, 34]] },
    { tier: 'loop', name: '北麓听泉道', pts: [[27, 16], [22, 15], [17, 14], [12, 13], [8, 12]] },
    { tier: 'loop', name: '青松林荫道', pts: [[8, 12], [6, 16], [6, 21], [8, 24], [12, 24]] },
    { tier: 'loop', name: '菜圃田园道', pts: [[29, 16], [33, 15], [36, 13], [39, 13], [39, 17], [39, 21], [41, 23]] },
    { tier: 'loop', name: '农园南门小径', pts: [[39, 16], [45, 16], [45, 15]] },
  ];

  for (const seg of roadSkeleton) {
    const r = seg.tier === 'arterial' ? 1.16 : 1.02;
    gridPaintRibbon(grid, seg.pts, r, MAT.ROAD);
  }

  // 中轴石板大道与星松广场
  gridFill(grid, 27, 27, 29, H - 1, MAT.PLAZA);
  gridFill(grid, 23, 21, 33, 26, MAT.PLAZA);
  gridFill(grid, 24, 20, 32, 27, MAT.PLAZA);
  gridFill(grid, 27, 15, 29, 20, MAT.PLAZA);
  gridFill(grid, 25, 15, 31, 16, MAT.PLAZA);

  // 沙坪与篝火空地
  gridFill(grid, 31, 36, 34, 38, MAT.DIRT);
  gridStampOrganicEllipse(grid, 8.5, 12, 2.4, 1.8, MAT.DIRT, 11, 0.12);
  gridFill(grid, 5, 12, 7, 13, MAT.DIRT);
  gridStampDisc(grid, 36, 19, 1.45, MAT.DIRT);

  // 东北社区菜圃沃土
  gridFill(grid, 41, 8, 50, 14, MAT.EARTH);

  // 西北山泉池、溪流与静泉浅潭
  gridStampOrganicEllipse(grid, 16.5, 10.3, 3.0, 2.2, MAT.POOL, 4, 0.12);
  gridFill(grid, 15, 8, 17, 12, MAT.POOL);
  gridFill(grid, 16, 12, 17, 16, MAT.POOL);
  gridStampOrganicEllipse(grid, 16.8, 17.4, 2.2, 1.45, MAT.POOL, 9, 0.14);

  // 东南镜湖
  gridStampOrganicEllipse(grid, 48.0, 34.5, 5.2, 4.8, MAT.WATER, 7, 0.16);
  gridStampOrganicEllipse(grid, 45.2, 36.2, 3.2, 2.8, MAT.WATER, 13, 0.12);
  for (let y = 0; y < H; y += 1) {
    if (grid[y][W - 1] === MAT.WATER) grid[y][W - 1] = MAT.GRASS;
    if (grid[y][W - 2] === MAT.WATER) grid[y][W - 2] = MAT.GRASS;
  }
  for (let x = 0; x < W; x += 1) {
    if (grid[H - 1][x] === MAT.WATER) grid[H - 1][x] = MAT.GRASS;
    if (grid[H - 2][x] === MAT.WATER) grid[H - 2][x] = MAT.GRASS;
  }

  smoothMaterial(grid, MAT.ROAD);
  smoothMaterial(grid, MAT.PLAZA);
  smoothMaterial(grid, MAT.WATER);
  smoothMaterial(grid, MAT.POOL);

  // =========================================================================
  // 2. 8 栋建筑（4 栋核心教学场馆 + 4 栋民居，与 world.json 严格一致）
  // =========================================================================
  const BUILDINGS = [
    {
      id: 'mayor_hall',
      objectName: 'building_mayor_hall',
      core: true,
      houseKey: 'house_10',
      crestKey: 'crest_mayor',
      crestOffY: -46,
      label: '镇长考场',
      district: '北区 · 镇长考场',
      purpose: '青松学镇接待、章节考试与学习里程碑总览。',
      cx: 28,
      by: 14,
      anchor: { x: 28, y: 15 },
      color: '#345c50',
    },
    {
      id: 'library',
      objectName: 'building_library',
      core: true,
      houseKey: 'house_08',
      crestKey: 'crest_library',
      crestOffY: -31,
      label: '小镇图书馆',
      district: '西区 · 静谧书苑',
      purpose: '查阅课程讲义与伴学资料，与图书管理员交流阅读。',
      cx: 12,
      by: 22,
      anchor: { x: 12, y: 23 },
      color: '#c28647',
    },
    {
      id: 'workshop',
      objectName: 'building_workshop',
      core: true,
      houseKey: 'house_04',
      crestKey: 'crest_workshop',
      crestOffY: -30,
      label: '练习屋',
      district: '东区 · 练习屋与菜圃',
      purpose: '跟随教授辨析知识点并完成客观与互动练习。',
      cx: 43,
      by: 21,
      anchor: { x: 43, y: 22 },
      color: '#b45640',
    },
    {
      id: 'arena',
      objectName: 'building_arena',
      core: true,
      houseKey: 'house_12',
      crestKey: 'crest_arena',
      crestOffY: -25,
      label: '编程实验室',
      district: '东南 · 实验室与镜湖',
      purpose: '动手编写 Python 代码、试跑公开样例并巩固编程实战。',
      cx: 36,
      by: 33,
      anchor: { x: 36, y: 34 },
      color: '#466a78',
    },
    {
      id: 'cottage_north',
      objectName: 'cottage_north',
      core: false,
      houseKey: 'house_06',
      label: '松岚小屋',
      district: '东北 · 田园居所',
      purpose: '青松环抱的山麓木屋，常有松风穿檐，室内暂未开放。',
      cx: 36,
      by: 11,
      anchor: { x: 36, y: 12 },
    },
    {
      id: 'cottage_west',
      objectName: 'cottage_west',
      core: false,
      houseKey: 'house_05',
      label: '书香小屋',
      district: '西南 · 林畔民居',
      purpose: '临近图书馆的静谧民居，窗台常摆着几卷旧书，室内暂未开放。',
      cx: 10,
      by: 32,
      anchor: { x: 10, y: 33 },
    },
    {
      id: 'cottage_south',
      objectName: 'cottage_south',
      core: false,
      houseKey: 'house_07',
      label: '花篱小屋',
      district: '南门 · 花苑民居',
      purpose: '南门花丛掩映的温馨小院，四季繁花不绝，室内暂未开放。',
      cx: 19,
      by: 34,
      anchor: { x: 19, y: 35 },
    },
    {
      id: 'cottage_lake',
      objectName: 'cottage_lake',
      core: false,
      houseKey: 'house_02',
      label: '听涛小屋',
      district: '东南 · 镜湖畔',
      purpose: '坐落镜湖畔的临水居所，推窗可闻湖风轻拍岸石，室内暂未开放。',
      cx: 49,
      by: 25,
      anchor: { x: 49, y: 26 },
    },
  ];

  const buildingProtectedCells = new Set();
  for (const b of BUILDINGS) {
    const hm = manifest.houses[b.houseKey];
    const [bx0, by0, bx1, by1] = hm.visualBbox;
    const bottomY = (b.by + 1) * TILE;
    const centerX = b.cx * TILE + TILE / 2;
    const visLeft = centerX - hm.width / 2 + bx0;
    const visRight = centerX - hm.width / 2 + bx1;
    const visTop = bottomY - hm.height + by0;
    const visBottom = bottomY - hm.height + by1;
    const tx0 = Math.floor(visLeft / TILE);
    const tx1 = Math.floor((visRight - 1) / TILE);
    const ty0 = Math.floor(visTop / TILE);
    const ty1 = Math.floor((visBottom - 1) / TILE);

    const apronMat = b.id === 'mayor_hall' ? MAT.PLAZA : MAT.ROAD;
    gridFill(grid, b.cx - 1, b.by + 1, b.cx + 1, b.by + 2, apronMat);

    const badCells = [];
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        if (inBounds(tx, ty) && grid[ty][tx] !== MAT.GRASS) {
          badCells.push(`(${tx},${ty}:mat=${grid[ty][tx]})`);
        }
      }
    }
    if (badCells.length) {
      throw new Error(`Building ${b.id} visual envelope [${tx0}..${tx1},${ty0}..${ty1}] hit non-grass: ${badCells.join(', ')}`);
    }

    for (let y = ty0 - 1; y <= b.by + 2; y += 1) {
      for (let x = tx0 - 1; x <= tx1 + 1; x += 1) {
        if (inBounds(x, y)) buildingProtectedCells.add(y * W + x);
      }
    }
  }

  gridFill(grid, 27, 36, 29, H - 1, MAT.PLAZA);
  gridFill(grid, 26, 22, 30, 25, MAT.PLAZA);
  // 听涛小屋门前向东延伸的章节出口石板路（保持 y=26..28 三格宽，与东侧林地无缝衔接）
  gridFill(grid, 50, 26, W - 1, 28, MAT.ROAD);
  for (let x = 50; x < W; x += 1) {
    for (let y = 25; y <= 29; y += 1) {
      if (inBounds(x, y)) buildingProtectedCells.add(y * W + x);
    }
  }

  // =========================================================================
  // 3. 木桥与镜湖栈桥
  // =========================================================================
  const bridgeTiles = new Set();
  const bridges = [
    { id: 'bridge_brook', x0: 15, y0: 13, x1: 18, y1: 15, style: 'h', openEast: false, label: '听泉木桥' },
    { id: 'pier_lake', x0: 42, y0: 34, x1: 46, y1: 35, style: 'h', openEast: true, label: '镜湖木栈桥' },
  ];
  for (const br of bridges) {
    for (let y = br.y0; y <= br.y1; y += 1) {
      for (let x = br.x0; x <= br.x1; x += 1) {
        bridgeTiles.add(y * W + x);
        const tileIdx = x === br.x0 ? S.plank_h_l : x === br.x1 ? S.plank_h_r : S.plank_h_m;
        detailLayer[y * W + x] = gid(tileIdx);
      }
    }
  }

  // =========================================================================
  // 4. 北麓悬崖、飞瀑与翡翠矿洞景观
  // =========================================================================
  const cliffBlockedCells = new Set();
  for (let x = 4; x <= 19; x += 1) {
    const isL = x === 4;
    const isR = x === 19;
    const isChute = x === 15 || x === 16;
    detailLayer[3 * W + x] = gid(isL ? S.cliff_top_l : isR ? S.cliff_top_r : S.cliff_top_c);
    detailLayer[4 * W + x] = gid(isL ? S.cliff_mid_l : isR ? S.cliff_mid_r : S.cliff_mid_c);
    if (!isChute) {
      detailLayer[5 * W + x] = gid(isL ? S.cliff_edge_l : isR ? S.cliff_edge_r : S.cliff_edge_c);
      detailLayer[6 * W + x] = gid(isL ? S.cliff_face_u_l : isR ? S.cliff_face_u_r : S.cliff_face_u_c);
      detailLayer[7 * W + x] = gid(isL ? S.cliff_face_b_l : isR ? S.cliff_face_b_r : S.cliff_face_b_c);
    } else {
      grid[3][x] = MAT.POOL;
      grid[4][x] = MAT.POOL;
      grid[5][x] = MAT.POOL;
      detailLayer[3 * W + x] = 0;
      detailLayer[4 * W + x] = 0;
      detailLayer[5 * W + x] = 0;
    }
    for (let y = 3; y <= 7; y += 1) {
      cliffBlockedCells.add(y * W + x);
      buildingProtectedCells.add(y * W + x);
    }
  }
  for (const [cx, cy, skey] of [[6, 4, 'flower_d'], [8, 4, 'flower_a'], [12, 4, 'flower_c'], [18, 4, 'flower_d'], [10, 5, 'bush_a']]) {
    decoration[cy * W + cx] = gid(S[skey]);
  }

  const MINE = { x: 7, y: 8 };
  const mineLayout = [
    ['rock_mound_tl', 0, 0, true], ['rock_mound_tc', 1, 0, true], ['rock_mound_tr', 2, 0, true],
    ['rock_mound_ml', 0, 1, true], ['rock_mound_mc', 1, 1, true], ['rock_mound_mr', 2, 1, true],
    ['rock_mound_bl', 0, 2, true], ['rock_cave_mouth', 1, 2, false], ['rock_mound_br', 2, 2, true],
  ];
  for (const [key, dx, dy, solid] of mineLayout) {
    const tx = MINE.x + dx;
    const ty = MINE.y + dy;
    decoration[ty * W + tx] = gid(S[key]);
    buildingProtectedCells.add(ty * W + tx);
    if (solid) cliffBlockedCells.add(ty * W + tx);
  }
  grid[11][7] = MAT.DIRT;
  grid[11][8] = MAT.DIRT;
  grid[11][9] = MAT.DIRT;

  // =========================================================================
  // 5. 社区菜圃田垄
  // =========================================================================
  const soilRows = [
    [42, 44, 9], [46, 49, 9],
    [42, 44, 11], [46, 49, 11],
    [42, 44, 13], [46, 49, 13],
  ];
  for (const [x0, x1, y] of soilRows) {
    for (let x = x0; x <= x1; x += 1) {
      const idx = x === x0 ? S.soil_hl : x === x1 ? S.soil_hr : S.soil_hm;
      detailLayer[y * W + x] = gid(idx);
      buildingProtectedCells.add(y * W + x);
    }
  }

  // =========================================================================
  // 6. 烘焙地面 Autotile 与动态水面格表
  // =========================================================================
  const waterAnimCells = [];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const m = grid[y][x];
      if (m === MAT.GRASS) {
        ground[y * W + x] = gid(S.grass);
      } else if (m === MAT.PLAZA) {
        const mask = maskOf(grid, (v) => v === MAT.PLAZA, x, y);
        let extMask = mask;
        if (y === H - 1 && x >= 27 && x <= 29) {
          extMask |= (1 << 4);
          if (x > 27) extMask |= (1 << 5);
          if (x < 29) extMask |= (1 << 3);
        }
        ground[y * W + x] = gid(lookupBlob(B.plaza, extMask));
      } else if (m === MAT.ROAD) {
        const mask = maskOf(grid, (v) => v === MAT.ROAD || v === MAT.PLAZA, x, y);
        let extMask = mask;
        if (x === W - 1 && y >= 26 && y <= 28) {
          extMask |= (1 << 2);
          if (y > 26) extMask |= (1 << 1);
          if (y < 28) extMask |= (1 << 3);
        }
        ground[y * W + x] = gid(lookupBlob(B.road, extMask));
      } else if (m === MAT.DIRT) {
        const mask = maskOf(grid, (v) => v === MAT.DIRT, x, y);
        ground[y * W + x] = gid(lookupBlob(B.dirt, mask));
      } else if (m === MAT.EARTH) {
        const mask = maskOf(grid, (v) => v === MAT.EARTH, x, y);
        ground[y * W + x] = gid(lookupBlob(B.earth, mask));
      } else if (m === MAT.WATER || m === MAT.POOL) {
        const mask = maskOf(grid, (v) => v === m, x, y);
        const kind = m === MAT.WATER ? 'water' : 'pool';
        ground[y * W + x] = gid(lookupBlob(B[kind], mask));
        waterAnimCells.push({ x, y, kind, mask: canonicalMask(mask) });
      }
    }
  }

  const lilySpots = [
    [47, 31, 'lily_pink'], [49, 32, 'lily_a'], [50, 34, 'lily_blue'],
    [48, 36, 'lily_b'], [46, 37, 'lily_pink'], [44, 37, 'lily_small'],
    [51, 36, 'lily_tiny'], [45, 31, 'lily_small'],
    [14, 10, 'lily_blue'], [18, 10, 'lily_a'], [18, 11, 'lily_small'],
    [16, 17, 'lily_pink'], [18, 17, 'lily_small'], [15, 18, 'lily_tiny'],
  ];
  for (const [lx, ly, key] of lilySpots) {
    if (inBounds(lx, ly) && (grid[ly][lx] === MAT.WATER || grid[ly][lx] === MAT.POOL) && !bridgeTiles.has(ly * W + lx)) {
      detailLayer[ly * W + lx] = gid(S[key]);
    }
  }

  // =========================================================================
  // 7. 精细碰撞箱、屋檐/树冠穿透区、栅栏与户外道具
  // =========================================================================
  const colliders = [];
  const overhangs = [];
  const props = [];
  const animProps = [];
  const lights = [];
  const interactables = [];

  let nextPropId = 1;
  const tileOccupiedBySolid = new Set();

  const buildingRecords = [];
  const buildingById = new Map();
  for (const b of BUILDINGS) {
    const hm = manifest.houses[b.houseKey];
    const [bx0, by0, bx1, by1] = hm.visualBbox;
    const visW = bx1 - bx0;
    const visH = by1 - by0;
    const bottomY = (b.by + 1) * TILE;
    const centerX = b.cx * TILE + TILE / 2;
    const spriteLeft = centerX - hm.width / 2;
    const spriteTop = bottomY - hm.height;
    const visLeft = spriteLeft + bx0;
    const visTop = spriteTop + by0;

    const wallHeight = 18;
    const wallBox = {
      x: Math.round(visLeft + 3),
      y: Math.round(bottomY - wallHeight),
      w: Math.round(visW - 6),
      h: wallHeight - 1,
      kind: 'building_base',
      label: `${b.label}墙基`,
      buildingId: b.id,
    };
    colliders.push(wallBox);

    overhangs.push({
      x: Math.round(visLeft),
      y: Math.round(visTop),
      w: Math.round(visW),
      h: Math.round(visH - wallHeight),
      kind: 'roof_overhang',
      label: `${b.label}屋檐`,
      buildingId: b.id,
    });

    const doorSpec = hm.door
      ? {
          doorKey: hm.door.doorKey,
          x: Math.round(spriteLeft + hm.door.dx),
          y: Math.round(spriteTop + hm.door.dy),
        }
      : null;

    const windows = (hm.windows || []).map((w) => ({
      x: Math.round(spriteLeft + w.x),
      y: Math.round(spriteTop + w.y),
      w: w.w,
      h: w.h,
    }));

    const rec = {
      ...b,
      spriteX: centerX,
      spriteY: bottomY,
      width: hm.width,
      height: hm.height,
      visualBox: { x: Math.round(visLeft), y: Math.round(visTop), w: Math.round(visW), h: Math.round(visH) },
      wallBox,
      door: doorSpec,
      windows,
    };
    buildingRecords.push(rec);
    buildingById.set(b.id, rec);
  }

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const idx = y * W + x;
      if (cliffBlockedCells.has(idx)) {
        colliders.push({ x: x * TILE, y: y * TILE, w: TILE, h: TILE, kind: 'cliff', label: '山崖/矿丘' });
        tileOccupiedBySolid.add(idx);
      } else if ((grid[y][x] === MAT.WATER || grid[y][x] === MAT.POOL) && !bridgeTiles.has(idx)) {
        colliders.push({ x: x * TILE + 2, y: y * TILE + 2, w: TILE - 4, h: TILE - 4, kind: 'water', label: '水域岸线' });
        tileOccupiedBySolid.add(idx);
      }
    }
  }

  // 木栅栏
  const fenceGrid = makeGrid(W, H, 0);
  const addFenceLine = (x0, y0, x1, y1, type) => {
    const dx = Math.sign(x1 - x0);
    const dy = Math.sign(y1 - y0);
    let x = x0;
    let y = y0;
    while (true) {
      if (inBounds(x, y) && grid[y][x] !== MAT.ROAD && grid[y][x] !== MAT.PLAZA && grid[y][x] !== MAT.WATER && grid[y][x] !== MAT.POOL) {
        fenceGrid[y][x] = type;
      }
      if (x === x1 && y === y1) break;
      x += dx;
      y += dy;
    }
  };
  addFenceLine(40, 7, 51, 7, 1);
  addFenceLine(51, 7, 51, 15, 1);
  addFenceLine(40, 7, 40, 10, 1);
  addFenceLine(40, 13, 40, 15, 1);
  addFenceLine(40, 15, 43, 15, 1);
  addFenceLine(47, 15, 51, 15, 1);
  addFenceLine(6, 31, 6, 34, 1);
  addFenceLine(6, 34, 8, 34, 1);
  addFenceLine(23, 33, 23, 35, 1);

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const ftype = fenceGrid[y][x];
      if (!ftype) continue;
      const mask = maskOf(fenceGrid, (v) => v === ftype, x, y);
      const table = ftype === 2 ? B.fence_stone : B.fence_wood;
      const tileIdx = lookupBlob(table, mask);
      props.push({
        id: `fence_${x}_${y}`,
        spriteKey: 'town_tiles',
        tileFrame: tileIdx,
        x: x * TILE + 8,
        y: (y + 1) * TILE,
        depthY: (y + 1) * TILE - 2,
        kind: ftype === 2 ? 'stone_wall' : 'wood_fence',
        width: TILE,
        height: TILE,
      });
      colliders.push({
        x: x * TILE + 2,
        y: y * TILE + 5,
        w: 12,
        h: 10,
        kind: 'fence',
        label: ftype === 2 ? '石矮墙' : '木栅栏',
      });
      tileOccupiedBySolid.add(y * W + x);
      buildingProtectedCells.add(y * W + x);
    }
  }

  const addProp = (opts) => {
    const meta = manifest.props[opts.spriteKey];
    if (!meta) throw new Error(`Missing prop in manifest: ${opts.spriteKey}`);
    const px = opts.px ?? (opts.tx * TILE + 8);
    const py = opts.py ?? ((opts.ty + 1) * TILE);
    const id = opts.id || `prop_${nextPropId++}`;
    props.push({
      id,
      spriteKey: opts.spriteKey,
      x: px,
      y: py,
      depthY: opts.depthY ?? py,
      kind: opts.kind || 'prop',
      interactive: Boolean(opts.interact),
      canopyFade: Boolean(opts.canopyFade),
      width: meta.width,
      height: meta.height,
    });
    const tcx = opts.tx ?? Math.floor(px / TILE);
    const tcy = opts.ty ?? Math.floor((py - 4) / TILE);
    if (inBounds(tcx, tcy)) buildingProtectedCells.add(tcy * W + tcx);
    if (opts.solid) {
      const cw = opts.cw ?? Math.max(8, Math.min(meta.width - 4, 24));
      const ch = opts.ch ?? Math.max(6, Math.min(Math.round(meta.height * 0.45), 14));
      colliders.push({
        x: Math.round(px - cw / 2),
        y: Math.round(py - ch - (opts.cyOff ?? 1)),
        w: Math.round(cw),
        h: Math.round(ch),
        kind: opts.colliderKind || 'prop',
        label: opts.label || opts.spriteKey,
        propId: id,
        allowOnPlaza: Boolean(opts.allowOnPlaza),
      });
      if (inBounds(tcx, tcy)) tileOccupiedBySolid.add(tcy * W + tcx);
    }
    if (opts.overhang && meta.height > 20) {
      const ch = opts.ch ?? 10;
      overhangs.push({
        x: Math.round(px - meta.width / 2),
        y: Math.round(py - meta.height),
        w: meta.width,
        h: Math.max(8, meta.height - ch - 2),
        kind: opts.overhangKind || 'canopy_overhang',
        label: opts.label ? `${opts.label}上方遮挡` : '树冠遮挡',
        propId: id,
      });
    }
    if (opts.light) {
      lights.push({
        x: px + (opts.lightXOff ?? 0),
        y: py - (opts.lightYOff ?? Math.round(meta.height * 0.65)),
        radius: opts.light.radius ?? 44,
        color: opts.light.color ?? 0xffcc78,
        alpha: opts.light.alpha ?? 0.62,
        flicker: opts.light.flicker ?? 0.06,
        alwaysOn: Boolean(opts.light.alwaysOn),
        kind: opts.light.kind || 'lamp',
      });
    }
    if (opts.interact) {
      interactables.push({
        id,
        ...opts.interact,
        x: px,
        y: py - 4,
        tileX: tcx,
        tileY: tcy,
      });
    }
  };

  // =========================================================================
  // 8. 地标道具、场景细节与户外轻量互动（已彻底移除宝箱与调试/演示文案）
  // =========================================================================
  // 星松广场中央：星松许愿泉井（保留轻互动许愿彩蛋）
  addProp({
    id: 'plaza_well',
    spriteKey: 'well_full',
    tx: 28, ty: 23,
    px: 28 * TILE + 8, py: 24 * TILE + 2,
    solid: true, cw: 22, ch: 15, colliderKind: 'landmark', allowOnPlaza: true, label: '星松许愿泉井',
    interact: {
      kind: 'well',
      label: '星松许愿泉井',
      actionLabel: '投币许愿',
      radius: 30,
    },
  });
  addProp({
    id: 'plaza_noticeboard',
    spriteKey: 'noticeboard',
    tx: 24, ty: 21,
    px: 24 * TILE + 12, py: 22 * TILE - 1,
    solid: true, cw: 26, ch: 10, colliderKind: 'prop', allowOnPlaza: true, label: '小镇告示牌',
    interact: {
      kind: 'sign',
      label: '小镇告示牌',
      actionLabel: '阅读告示牌',
      radius: 28,
      message: '青松学镇导览：广场东侧「传送晶柱」可跨章传送；北行「镇长考场」参加章节考试，西往「小镇图书馆」研读讲义，东入「练习屋」巩固概念，东南「编程实验室」实战编程；完成本章必做任务后可沿听涛小屋门前小路向东前往下一章。',
      messages: [
        '青松学镇导览：广场东侧「传送晶柱」可跨章传送；北行「镇长考场」参加章节考试，西往「小镇图书馆」研读讲义，东入「练习屋」巩固概念，东南「编程实验室」实战编程；完成本章必做任务后可沿听涛小屋门前小路向东前往下一章。',
        '关卡推进路线：先在图书馆完成本章必读资料，再并行挑战练习屋与编程实验室，最后到镇长考场迎接章节考试；全部必做任务达标后，东门出口与下一章即刻解锁！',
        '跨章快速切换：在星松广场与「传送晶柱」互动，或打开底部「地图」切换章节，就能传送到任意已解锁章节；左下角「资料总览」可随时查阅全部开放章节资料。',
        '学镇生活公告：想看清晨薄雾、落日余晖或星夜萤火？打开「设置 → 界面」即可随时切换小镇时辰与晴雨天气。',
        '快捷键小抄：{key:move.up}/{key:move.left}/{key:move.down}/{key:move.right} 或点击道路即可漫步，按 {key:interact} 与人物和景物互动，按 {key:journal} 查看任务日志，按 {key:system.back} 打开设置。',
        '寻猫启事（已找到）：橘猫团子照例在星松广场晒太阳，花猫墨墨今天在西苑图书馆门前巡逻，欢迎轻轻抚摸。',
      ],
    },
  });
  // 星松广场东北侧：跨章节传送晶柱（正式交互对象由 world.json interactions.teleport_shrine 统一声明）
  addProp({
    id: 'teleport_shrine',
    spriteKey: 'crystal_cyan',
    tx: 32, ty: 21,
    px: 32 * TILE + 8, py: 22 * TILE - 1,
    solid: true, cw: 12, ch: 9, overhang: true, overhangKind: 'tall_prop', allowOnPlaza: true, kind: 'shrine', label: '传送晶柱',
    light: { radius: 48, color: 0x8be4f5, alpha: 0.56, flicker: 0.08, alwaysOn: true, kind: 'arcane' },
  });
  addProp({
    id: 'bench_plaza_west',
    spriteKey: 'bench_back',
    tx: 24, ty: 26,
    px: 24 * TILE + 10, py: 27 * TILE - 2,
    solid: true, cw: 22, ch: 9, allowOnPlaza: true, label: '星松长椅（西）',
    interact: {
      kind: 'rest',
      label: '星松长椅',
      actionLabel: '在长椅小憩',
      radius: 26,
      message: '微风拂过星松广场，听着泉井轻响整理一下思路吧。',
      messages: [
        '微风拂过星松广场，听着泉井轻响整理一下思路吧。',
        '你靠在温润的松木椅背上，看橘猫团子在不远处伸了个大懒腰。',
        '几片樱花瓣慢悠悠飘过眼前，刚读过的 Python 概念似乎也在脑海里沉淀下来了。',
        '坐在这里刚好能望见小镇图书馆的暖色屋檐，休息片刻再出发效率更高。',
        '广场上鸟鸣清脆，放空三十秒，给大脑也做一次轻量“内存整理”吧。',
      ],
    },
  });
  addProp({
    id: 'bench_plaza_east',
    spriteKey: 'bench_back',
    tx: 32, ty: 26,
    px: 32 * TILE + 6, py: 27 * TILE - 2,
    solid: true, cw: 22, ch: 9, allowOnPlaza: true, label: '星松长椅（东）',
    interact: {
      kind: 'rest',
      label: '星松长椅',
      actionLabel: '在长椅小憩',
      radius: 26,
      message: '坐在温暖的木长椅上，远眺广场往来的镇民与翩飞小鸟。',
      messages: [
        '坐在温暖的木长椅上，远眺广场往来的镇民与翩飞小鸟。',
        '顺着广场东望，练习屋的灯光与东区菜圃的翠绿尽收眼底。',
        '广场东侧那根传送晶柱泛着温柔的青蓝微光，让你紧绷的肩膀不自觉松弛下来。',
        '有位刚走出编程实验室的同学哼着小调经过，想必是又一次跑通了全部样例。',
        '阳光把木长椅晒得暖洋洋的，在这儿歇口气再挑战下一道题吧。',
      ],
    },
  });

  addProp({
    id: 'south_welcome_sign',
    spriteKey: 'welcome_sign',
    tx: 25, ty: 38,
    px: 25 * TILE + 8, py: 39 * TILE - 2,
    solid: true, cw: 22, ch: 9, label: '南门迎宾牌',
    interact: {
      kind: 'sign',
      label: '南门迎宾牌',
      actionLabel: '查看迎宾路牌',
      radius: 30,
      message: '欢迎来到青松学镇！沿石板大道向北即是星松广场与四大场馆，按 {key:interact} 可与路牌、入口、镇民和小动物互动。',
      messages: [
        '欢迎来到青松学镇！沿石板大道向北即是星松广场与四大场馆，按 {key:interact} 可与路牌、入口、镇民和小动物互动。',
        '青松学镇欢迎每一位 Python 探索者：路旁的行人、林间的小动物和广场许愿泉井，都藏着不一样的日常回应哦。',
        '木牌上刻着一行清秀的字：“一步一个脚印，一行一段代码——愿你在青松学镇收获属于自己的编程乐趣。”',
        '南门小贴士：直接点击建筑名牌或打开底部「地图」，就能沿石板路自动寻路前往任意场馆。',
        '迎宾牌边缀着几朵野花，上面留着往届学长的小纸条：“别忘了去广场投币许愿，也去摸摸橘猫团子！”',
      ],
    },
  });

  // 镇长考场门前石像与信箱
  addProp({ spriteKey: 'statue_front', tx: 25, ty: 14, solid: true, cw: 12, ch: 8, label: '广场石像' });
  addProp({ spriteKey: 'statue_front', tx: 31, ty: 14, solid: true, cw: 12, ch: 8, label: '广场石像' });
  addProp({
    id: 'mayor_mailbox',
    spriteKey: 'mailbox_blue',
    tx: 32, ty: 14,
    solid: true, cw: 8, ch: 6, label: '镇长信箱',
    interact: {
      kind: 'sign',
      label: '镇长信箱',
      actionLabel: '查看镇长信箱',
      radius: 28,
      message: '信箱里叠着镇民写给镇长的感谢卡：“谢谢教授和教练的耐心指引，今天终于自己写出了循环嵌套！”',
      messages: [
        '信箱里叠着镇民写给镇长的感谢卡：“谢谢教授和教练的耐心指引，今天终于自己写出了循环嵌套！”',
        '一张蓝色明信片露出半角：“提议给橘猫团子颁发‘青松学镇最佳解压顾问’奖章——全票通过！”',
        '信箱夹着一张学镇手绘便签：“西北山麓的瀑布和赤狐超治愈，写完章节测验推荐去散心。”',
        '里面有一封菜圃田伯的来信：“本周南瓜大丰收，欢迎同学们做完作业来菜圃边聊天！”',
        '信箱贴着镇长工整的提示条：“测验交卷后由系统认真批改，别忘了随时回来查看逐题反馈。”',
      ],
    },
  });

  // 图书馆露天阅读角
  addProp({
    id: 'library_bookshelf_out',
    spriteKey: 'bookshelf_out',
    tx: 16, ty: 20, px: 16 * TILE + 12, py: 21 * TILE,
    solid: true, cw: 26, ch: 10, overhang: true, label: '露天书架',
    interact: {
      kind: 'sign',
      label: '露天书架',
      actionLabel: '翻阅露天书架',
      radius: 30,
      message: '你随手抽出一本《Python 随身笔记》，折角处写着：“先想清楚输入和输出，再动笔写第一行代码。”',
      messages: [
        '你随手抽出一本《Python 随身笔记》，折角处写着：“先想清楚输入和输出，再动笔写第一行代码。”',
        '书页间夹着一片银杏书签，背面写着：“`for i in range(5)` 会依次取 0、1、2、3、4，一共五次。”',
        '架上有一册《青松学镇图志》，记录着图书馆、练习屋、编程实验室与镇长考场的建镇故事。',
        '一本翻旧的《调试心得集》里画着小猫涂鸦：“遇到 `TypeError`，十有八九是把字符串和数字直接相加了！”',
        '露天书架散发着淡淡纸墨香，空白留言本上写满大家的打卡：“今天也认真读完一章讲义！”',
      ],
    },
  });
  addProp({ spriteKey: 'table_wood', tx: 17, ty: 22, px: 17 * TILE + 12, py: 23 * TILE - 1, solid: true, cw: 26, ch: 11, label: '露天阅读木桌' });
  addProp({ spriteKey: 'book_06', px: 17 * TILE + 7, py: 23 * TILE - 12, depthY: 23 * TILE + 2, solid: false });
  addProp({ spriteKey: 'book_01', px: 17 * TILE + 21, py: 23 * TILE - 12, depthY: 23 * TILE + 2, solid: false });
  addProp({ spriteKey: 'stool', tx: 16, ty: 22, px: 16 * TILE + 4, py: 23 * TILE - 4, solid: false });
  addProp({
    id: 'bench_library',
    spriteKey: 'bench_h',
    tx: 17, ty: 26,
    px: 17 * TILE + 12, py: 27 * TILE - 2,
    solid: true, cw: 22, ch: 8, label: '书苑长椅',
    interact: {
      kind: 'rest',
      label: '书苑长椅',
      actionLabel: '在书苑长椅小憩',
      radius: 28,
      message: '树影婆娑，你在小镇图书馆外的长椅上静静回味刚学过的 Python 语法笔记。',
      messages: [
        '树影婆娑，你在小镇图书馆外的长椅上静静回味刚学过的 Python 语法笔记。',
        '西苑书香巷格外清幽，花猫墨墨偶尔会沿着长椅脚边踱步巡逻。',
        '透过斑驳樱花树影看天空，刚刚还有点绕的概念忽然变得通透起来。',
        '露天木桌上摆着摊开的笔记，微风吹动书页，发出令人安心的沙沙声。',
        '在图书馆外小憩几分钟，让双眼从屏幕里放松一下，再进去阅读会更专注。',
      ],
    },
  });
  addProp({ spriteKey: 'book_07', px: 9 * TILE + 10, py: 23 * TILE - 3, depthY: 23 * TILE - 1, solid: false });

  // 练习屋货区与暖心篝火
  addProp({ spriteKey: 'tent_orange', tx: 48, ty: 19, px: 48 * TILE + 8, py: 20 * TILE + 2, solid: true, cw: 38, ch: 11, overhang: true, label: '练习屋遮阳棚' });
  addProp({ spriteKey: 'crate_08', tx: 48, ty: 21, px: 48 * TILE + 8, py: 22 * TILE, solid: true, cw: 24, ch: 10, label: '练习屋货箱' });
  addProp({
    id: 'farm_market_stall',
    spriteKey: 'market_stall',
    tx: 50, ty: 17, px: 50 * TILE + 4, py: 18 * TILE - 1,
    solid: true, cw: 22, ch: 10, overhang: true, label: '农园鲜果摊',
    interact: {
      kind: 'sign',
      label: '农园鲜果摊',
      actionLabel: '逛逛农园鲜果摊',
      radius: 30,
      message: '木摊上码着刚摘的番茄、蓝莓和脆胡萝卜，还挂着一块小牌子：“学累了来闻闻果香，提神醒脑！”',
      messages: [
        '木摊上码着刚摘的番茄、蓝莓和脆胡萝卜，还挂着一块小牌子：“学累了来闻闻果香，提神醒脑！”',
        '田伯留了一张字条在篮子边：“胡萝卜请留两根给小白兔，剩下的大家做完题随便品尝！”',
        '草莓和蓝莓按颜色整齐分格摆放——简直像一个天然的 Python 字典，按名字就能一眼找到。',
        '鲜果摊飘来清甜的果香，金灿灿的向日葵在微风里轻轻点头，让人心情明朗。',
        '摊位角落放着一只小算盘，麦青在旁写道：“先算清逻辑再写循环，就像种地先理清行距。”',
      ],
    },
  });
  addProp({ spriteKey: 'barrel_04', tx: 46, ty: 19, solid: true, cw: 11, ch: 8, label: '蓄水木桶' });
  addProp({ spriteKey: 'barrel_01', tx: 46, ty: 20, solid: true, cw: 11, ch: 8, label: '练习屋木桶' });
  addProp({
    id: 'workshop_mailbox',
    spriteKey: 'mailbox_red',
    tx: 46, ty: 21,
    solid: true, cw: 8, ch: 6, label: '练习屋信箱',
    interact: {
      kind: 'sign',
      label: '练习屋信箱',
      actionLabel: '查看练习屋信箱',
      radius: 28,
      message: '红色信箱里放着教授手写的思维卡片：“别怕出错，每一次报错都在帮你缩小排查范围。”',
      messages: [
        '红色信箱里放着教授手写的思维卡片：“别怕出错，每一次报错都在帮你缩小排查范围。”',
        '一张来自编程教练的便笺：“概念想明白后记得来东南边的编程实验室敲两段代码，双倍巩固！”',
        '信箱里藏着一道趣味脑筋急转弯卡片：“在 Python 里，为什么 `0.1 + 0.2` 不完全等于 `0.3`？去问问教授吧！”',
        '几张同学留下的打卡纸条叠在一起：“今天终于搞懂了列表推导式，比想象中优雅多了！”',
        '信箱侧壁贴着一句鼓励：“把一个复杂问题拆成三行能看懂的小步骤，就是高手的开始。”',
      ],
    },
  });
  addProp({ spriteKey: 'bucket_water', tx: 41, ty: 14, solid: false });
  addProp({ spriteKey: 'stump', tx: 34, ty: 19, solid: true, cw: 12, ch: 8, label: '篝火木墩' });
  addProp({ spriteKey: 'log_hollow', tx: 36, ty: 17, px: 36 * TILE + 8, py: 18 * TILE - 2, solid: true, cw: 34, ch: 9, label: '原木长凳' });

  const campfireX = 36 * TILE + 8;
  const campfireY = 20 * TILE - 2;
  animProps.push({
    id: 'workshop_campfire',
    animKey: 'campfire',
    x: campfireX,
    y: campfireY,
    depthY: campfireY,
    kind: 'campfire',
  });
  colliders.push({ x: campfireX - 7, y: campfireY - 10, w: 14, h: 10, kind: 'prop', label: '练习屋篝火' });
  lights.push({ x: campfireX, y: campfireY - 12, radius: 56, color: 0xffaa52, alpha: 0.72, flicker: 0.16, alwaysOn: true, kind: 'fire' });
  interactables.push({
    id: 'workshop_campfire',
    kind: 'campfire',
    label: '练习屋篝火',
    actionLabel: '在篝火旁烤火小憩',
    x: campfireX, y: campfireY - 4, tileX: 36, tileY: 19, radius: 28,
    message: '你在练习屋篝火旁拨旺了火星，温暖的光芒驱散了写代码的疲惫。',
    messages: [
      '你在练习屋篝火旁拨旺了火星，温暖的光芒驱散了写代码的疲惫。',
      '松木在火堆里轻轻噼啪作响，暖融融的火光把指尖烘得格外灵活。',
      '盯着跃动的金色火苗发了会儿呆，刚才一直绕不过弯的循环条件忽然灵光一闪！',
      '烤火时飘来淡淡松枝清香，仿佛听见练习屋里同学们讨论解法的欢笑声。',
      '火星一簇簇升向夜空又轻轻消散，就像被你逐个修掉的 bug 一样畅快。',
    ],
  });

  // 编程实验室沙坪与金焰火把（无宝箱）
  addProp({ spriteKey: 'crate_02', tx: 31, ty: 38, solid: true, cw: 12, ch: 9, label: '训练木箱' });
  addProp({ spriteKey: 'crate_07', tx: 34, ty: 38, solid: true, cw: 12, ch: 9, label: '器械箱' });
  addProp({ spriteKey: 'barrel_03', tx: 39, ty: 33, solid: true, cw: 11, ch: 8, label: '饮水桶' });
  addProp({ spriteKey: 'potted_plant_08', px: buildingById.get('arena').wallBox.x - 7, py: buildingById.get('arena').spriteY + 2, solid: false });
  addProp({ spriteKey: 'potted_plant_09', px: buildingById.get('arena').wallBox.x + buildingById.get('arena').wallBox.w + 7, py: buildingById.get('arena').spriteY + 2, solid: false });

  for (const [id, tx, ty] of [['arena_torch_w', 35, 38], ['arena_torch_e', 39, 32]]) {
    const px = tx * TILE + 8;
    const py = (ty + 1) * TILE;
    animProps.push({ id, animKey: 'torch_gold', x: px, y: py, depthY: py, kind: 'torch' });
    colliders.push({ x: px - 4, y: py - 7, w: 8, h: 7, kind: 'torch', label: '实验室火把' });
    lights.push({ x: px, y: py - 18, radius: 42, color: 0xffc66e, alpha: 0.65, flicker: 0.14, kind: 'fire' });
    tileOccupiedBySolid.add(ty * W + tx);
    buildingProtectedCells.add(ty * W + tx);
  }

  // 翡翠矿洞景观与山麓萤光蘑菇（无宝箱）
  for (const [id, tx, ty] of [['mine_torch_w', 6, 10], ['mine_torch_e', 10, 10]]) {
    const px = tx * TILE + 8;
    const py = (ty + 1) * TILE;
    animProps.push({ id, animKey: 'torch_blue', x: px, y: py, depthY: py, kind: 'torch' });
    colliders.push({ x: px - 4, y: py - 7, w: 8, h: 7, kind: 'torch', label: '蓝焰火把' });
    lights.push({ x: px, y: py - 18, radius: 42, color: 0x74d8f2, alpha: 0.56, flicker: 0.14, alwaysOn: true, kind: 'arcane' });
    tileOccupiedBySolid.add(ty * W + tx);
    buildingProtectedCells.add(ty * W + tx);
  }
  addProp({ spriteKey: 'log_stack', tx: 11, ty: 9, solid: true, cw: 13, ch: 10, label: '矿场原木堆' });
  addProp({ spriteKey: 'rock_18', tx: 5, ty: 9, solid: true, cw: 14, ch: 10, label: '山麓矿石' });
  addProp({ spriteKey: 'rock_25', tx: 12, ty: 8, solid: true, cw: 14, ch: 10, label: '山麓巨石' });
  addProp({ spriteKey: 'rock_03', tx: 4, ty: 11, solid: true, cw: 18, ch: 10, label: '苔藓巨岩' });
  addProp({
    spriteKey: 'crystal_amber', tx: 11, ty: 10, solid: true, cw: 11, ch: 8, overhang: true, label: '矿洞琥珀晶石',
    light: { radius: 34, color: 0xffbd66, alpha: 0.52, flicker: 0.12, kind: 'fire' },
  });
  addProp({ spriteKey: 'rock_01', tx: 14, ty: 16, solid: true, cw: 12, ch: 8, label: '溪畔青石' });
  addProp({ spriteKey: 'rock_02', tx: 19, ty: 17, solid: true, cw: 12, ch: 8, label: '溪畔青石' });

  for (const [mx, my, mkey] of [[4, 12, 'mushroom_glow_cyan'], [6, 14, 'mushroom_glow_amber'], [12, 10, 'mushroom_glow_pink'], [13, 11, 'mushroom_glow_cyan']]) {
    decoration[my * W + mx] = gid(S[mkey]);
    lights.push({ x: mx * TILE + 8, y: my * TILE + 8, radius: 20, color: mkey.includes('cyan') ? 0x7de6f5 : 0xffc470, alpha: 0.36, flicker: 0.08, kind: 'arcane' });
  }

  for (let py = 11; py <= 16; py += 1) {
    for (let px = 3; px <= 7; px += 1) {
      buildingProtectedCells.add(py * W + px);
    }
  }

  interactables.push({
    id: 'emerald_mine',
    kind: 'sign',
    label: '翡翠矿洞',
    actionLabel: '探望翡翠矿洞',
    x: 8 * TILE + 8, y: 11 * TILE, tileX: 8, tileY: 10, radius: 28,
    message: '翡翠矿洞洞口燃着幽蓝火把，深处传来山泉滴落的回响；沿东侧听泉木桥可赏悬崖飞瀑与林间赤狐。',
    messages: [
      '翡翠矿洞洞口燃着幽蓝火把，深处传来山泉滴落的回响；沿东侧听泉木桥可赏悬崖飞瀑与林间赤狐。',
      '矿洞深处一层层回荡着水滴声——像极了一个优雅的递归函数，每次回声都更轻柔一点。',
      '幽蓝火焰映照着岩壁旁的琥珀晶石和萤光蘑菇，凉爽的山风扑面而来，令人精神一振。',
      '洞口立着一块小木牌：“矿道深处暂不开放探险，请同学们在悬崖飞瀑与林间小径安全游览。”',
      '听说林间赤狐特别喜欢待在矿洞东边听水声，顺着石阶往前走几步就能遇见它！',
    ],
  });

  // 瀑布、水花与湖面波纹
  for (const wx of [15, 16]) {
    for (const wy of [6, 7]) {
      animProps.push({
        id: `waterfall_${wx}_${wy}`,
        animKey: 'waterfall',
        x: wx * TILE + 8,
        y: (wy + 1) * TILE,
        depthY: -20,
        kind: 'waterfall',
      });
    }
    animProps.push({
      id: `waterfall_splash_${wx}`,
      animKey: 'waterfall_splash',
      x: wx * TILE + 8,
      y: 9 * TILE + 2,
      depthY: -15,
      kind: 'waterfall_splash',
    });
  }
  for (const [rx, ry, akey] of [
    [47, 33, 'water_shimmer'], [49, 35, 'water_shimmer'], [45, 36, 'water_shimmer'],
    [48, 31, 'water_shimmer'], [16, 11, 'water_ripple'], [15, 10, 'water_ripple'], [17, 17, 'water_ripple'],
  ]) {
    animProps.push({
      id: `ripple_${rx}_${ry}`,
      animKey: akey,
      x: rx * TILE + 8,
      y: (ry + 1) * TILE,
      depthY: -30,
      kind: 'water_fx',
    });
  }
  for (const [tx, ty, tkey] of [[6, 3, 'tree_08'], [9, 3, 'tree_07'], [12, 3, 'tree_09'], [18, 3, 'tree_08']]) {
    addProp({ spriteKey: tkey, tx, ty, solid: false, depthY: ty * TILE + 12 });
  }

  // 镜湖观景牌
  addProp({
    id: 'lake_pier_sign',
    spriteKey: 'sign_post',
    tx: 46, ty: 34,
    px: 46 * TILE + 11, py: 35 * TILE - 4,
    solid: true, cw: 10, ch: 8, allowOnPlaza: true, label: '镜湖观景牌',
    interact: {
      kind: 'sign',
      label: '镜湖观景栈桥',
      actionLabel: '眺望镜湖',
      radius: 26,
      message: '微风拂过玉青湖面，睡莲随波轻漾；若想欣赏晨雾、黄昏或星夜萤火，可在「设置 → 界面」中自选小镇时辰与天气。',
      messages: [
        '微风拂过玉青湖面，睡莲随波轻漾；若想欣赏晨雾、黄昏或星夜萤火，可在「设置 → 界面」中自选小镇时辰与天气。',
        '玉青湖水澄澈如镜，倒映着岸边樱花树与听涛小屋的屋檐，风一吹就揉碎成满池光斑。',
        '一只湖畔灰雀掠过水面点出细小涟漪，写代码累了时看一会儿湖景最养眼。',
        '栈桥木板被湖风吹得干爽清凉，许多同学在编程实验室解出难题后，都会来这里听听水声庆祝。',
        '观景牌角落写着一句小诗：“心静如镜湖，代码自清明。”',
      ],
    },
  });

  // 社区菜圃农作物
  const cropPlacements = [
    [42, 9, 'crop_pumpkin'], [43, 9, 'crop_pumpkin'], [44, 9, 'crop_pumpkin'],
    [46, 9, 'crop_wheat'], [47, 9, 'crop_wheat'], [48, 9, 'crop_wheat'], [49, 9, 'crop_wheat'],
    [42, 11, 'crop_carrot'], [43, 11, 'crop_carrot'], [44, 11, 'crop_cabbage'],
    [46, 11, 'crop_tomato'], [47, 11, 'crop_tomato'], [48, 11, 'crop_sunflower'], [49, 11, 'crop_sunflower'],
    [42, 13, 'crop_strawberry'], [43, 13, 'crop_strawberry'], [44, 13, 'crop_strawberry'],
    [46, 13, 'crop_blueberry'], [47, 13, 'crop_blueberry'], [48, 13, 'crop_cabbage'], [49, 13, 'crop_carrot'],
  ];
  for (const [cx, cy, ckey] of cropPlacements) {
    addProp({
      spriteKey: ckey,
      tx: cx, ty: cy,
      px: cx * TILE + 8,
      py: (cy + 1) * TILE - 1,
      solid: false,
      kind: 'crop',
    });
  }

  // 建筑墙角盆栽与广场花盆
  const cornerPlanterSpecs = [
    ['library', 'potted_plant_01', 'potted_plant_03'],
    ['cottage_south', 'potted_plant_07', 'potted_plant_12'],
    ['cottage_west', 'potted_plant_13', 'potted_plant_14'],
    ['cottage_north', 'potted_plant_04', 'potted_plant_15'],
    ['cottage_lake', 'potted_plant_10', 'potted_plant_11'],
  ];
  for (const [bid, leftKey, rightKey] of cornerPlanterSpecs) {
    const rec = buildingById.get(bid);
    const wb = rec.wallBox;
    addProp({ spriteKey: leftKey, px: wb.x - 7, py: rec.spriteY, solid: true, cw: 10, ch: 6, label: '花盆' });
    addProp({ spriteKey: rightKey, px: wb.x + wb.w + 7, py: rec.spriteY, solid: true, cw: 10, ch: 6, label: '花盆' });
  }
  for (const [skey, tx, ty] of [
    ['potted_plant_02', 26, 19], ['potted_plant_02', 30, 19],
    ['potted_plant_04', 26, 28], ['potted_plant_04', 30, 28],
  ]) {
    addProp({ spriteKey: skey, tx, ty, solid: true, cw: 10, ch: 6, label: '花盆' });
  }

  // 路灯（全部位于草地路肩，0 占道）
  const lampPlacements = [
    ['lamp_04', 26, 38], ['lamp_05', 30, 38],
    ['lamp_04', 26, 33], ['lamp_05', 30, 33],
    ['lamp_04', 26, 29], ['lamp_05', 30, 29],
    ['lamp_01', 22, 21], ['lamp_01', 34, 21],
    ['lamp_01', 22, 26], ['lamp_01', 34, 26],
    ['lamp_02', 26, 18], ['lamp_02', 30, 18],
    ['lamp_04', 19, 22], ['lamp_05', 16, 26],
    ['lamp_04', 36, 21], ['lamp_05', 42, 25],
    ['lamp_02', 30, 30], ['lamp_04', 43, 32],
    ['lamp_03', 16, 33], ['lamp_03', 20, 13], ['lamp_03', 37, 15],
    ['lamp_04', 53, 25], ['lamp_05', 53, 29],
  ];
  const LAMP_BULB_OFFSET = {
    lamp_01: { x: 0, y: 18 },
    lamp_02: { x: 0, y: 19 },
    lamp_03: { x: 0, y: 18 },
    lamp_04: { x: 4, y: 14 },
    lamp_05: { x: -4, y: 14 },
  };
  const lampErrors = [];
  for (const [lkey, tx, ty] of lampPlacements) {
    if (grid[ty][tx] !== MAT.GRASS) {
      lampErrors.push(`${lkey} at (${tx},${ty}) mat=${grid[ty][tx]}`);
      continue;
    }
    const bulb = LAMP_BULB_OFFSET[lkey] || { x: 0, y: 18 };
    addProp({
      spriteKey: lkey,
      tx, ty,
      solid: true, cw: 6, ch: 6, overhang: true, overhangKind: 'tall_prop', colliderKind: 'lamp', label: '小镇路灯',
      lightXOff: bulb.x,
      lightYOff: bulb.y,
      light: { radius: 48, color: 0xffcf7a, alpha: 0.70, flicker: 0.05, kind: 'lamp' },
    });
  }
  if (lampErrors.length) throw new Error(`Lamps not on GRASS: ${lampErrors.join('; ')}`);

  // =========================================================================
  // 9. 分区树种栽植（樱花 / 春橡 / 青松 / 山地冷杉）
  // =========================================================================
  const treeCells = new Set();
  const plantTree = (tx, ty, treeKey, force = false) => {
    if (!inBounds(tx, ty)) return false;
    if (tx < 1 || tx > W - 2 || ty < 2 || ty > H - 2) return false;
    const idx = ty * W + tx;
    if (grid[ty][tx] !== MAT.GRASS) return false;
    if (bridgeTiles.has(idx) || tileOccupiedBySolid.has(idx)) return false;
    if (!force && buildingProtectedCells.has(idx)) return false;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (treeCells.has((ty + dy) * W + (tx + dx))) return false;
      }
    }
    const meta = manifest.props[treeKey];
    const spanW = meta.baseSpan ? (meta.baseSpan[1] - meta.baseSpan[0] + 1) : 14;
    const trunkW = Math.max(10, Math.min(16, Math.round(spanW * 0.45)));
    const px = tx * TILE + 8;
    const py = (ty + 1) * TILE;
    const testBox = { x: Math.round(px - trunkW / 2), y: Math.round(py - 9), w: trunkW, h: 8 };
    if (colliders.some((c) => rectIntersects(testBox, c))) return false;

    addProp({
      spriteKey: treeKey,
      tx, ty,
      solid: true,
      cw: trunkW,
      ch: 8,
      cyOff: 1,
      colliderKind: 'tree_trunk',
      overhang: true,
      overhangKind: 'canopy_overhang',
      canopyFade: true,
      label: treeKey === 'tree_15' || treeKey === 'tree_12' ? '樱花树' : '青松/绿树',
    });
    treeCells.add(idx);
    return true;
  };

  const heroTrees = [
    [23, 39, 'tree_15'], [33, 39, 'tree_15'],
    [21, 19, 'tree_15'], [35, 19, 'tree_14'], [21, 28, 'tree_13'], [35, 28, 'tree_12'],
    [8, 21, 'tree_15'], [15, 19, 'tree_14'], [19, 27, 'tree_12'],
    [22, 12, 'tree_02'], [32, 10, 'tree_02'], [26, 9, 'tree_04'], [30, 9, 'tree_04'],
    [40, 29, 'tree_15'], [42, 38, 'tree_12'], [53, 31, 'tree_14'], [53, 37, 'tree_15'],
    [20, 9, 'tree_08'], [21, 11, 'tree_07'], [3, 17, 'tree_09'], [13, 16, 'tree_06'],
    [52, 11, 'tree_14'], [52, 18, 'tree_11'], [34, 17, 'tree_13'],
  ];
  for (const [tx, ty, tkey] of heroTrees) plantTree(tx, ty, tkey, true);

  const pickRegionalTree = (x, y) => {
    const r = rand();
    if (y < 14 && x < 24) {
      return ['tree_07', 'tree_08', 'tree_09', 'tree_10', 'tree_02', 'tree_03'][Math.floor(r * 6)];
    }
    if (x > 38 && y > 24) {
      return r < 0.25 ? 'tree_12' : ['tree_13', 'tree_14', 'tree_04', 'tree_11'][Math.floor(rand() * 4)];
    }
    if (x < 22 && y > 18) {
      return r < 0.22 ? 'tree_15' : ['tree_01', 'tree_04', 'tree_13', 'tree_14'][Math.floor(rand() * 4)];
    }
    return ['tree_01', 'tree_02', 'tree_03', 'tree_04', 'tree_11', 'tree_13', 'tree_14'][Math.floor(r * 7)];
  };

  for (let y = 2; y < H - 1; y += 2) {
    const shift = (y % 4 === 0) ? 0 : 1;
    for (let x = 1 + shift; x < W - 1; x += 2) {
      if (y >= 36 && x >= 24 && x <= 32) continue;
      if (x >= 49 && y >= 24 && y <= 29) continue;
      const edgeDist = Math.min(x, y, W - 1 - x, H - 1 - y);
      if (edgeDist > 5) continue;
      const ty = (y === 2 && rand() < 0.45) ? 3 : (y === H - 2 && rand() < 0.35) ? H - 3 : y;
      const prob = edgeDist <= 2 ? 0.78 : edgeDist <= 4 ? 0.42 : 0.2;
      if (rand() < prob) plantTree(x, ty, pickRegionalTree(x, ty));
    }
  }

  const pocketGroves = [
    [17, 29, 2.8, 2.0], [21, 17, 2.0, 1.5], [34, 17, 1.8, 1.4],
    [25, 8, 5.5, 2.5], [37, 7, 4.0, 2.0], [18, 39, 4.5, 2.0], [38, 40, 4.5, 2.0],
  ];
  for (const [gx, gy, rx, ry] of pocketGroves) {
    for (let y = Math.floor(gy - ry); y <= Math.ceil(gy + ry); y += 2) {
      const shift = Math.abs(y) % 4 === 0 ? 0 : 1;
      for (let x = Math.floor(gx - rx) + shift; x <= Math.ceil(gx + rx); x += 2) {
        const d = Math.hypot((x - gx) / rx, (y - gy) / ry);
        if (d <= 1 && rand() < 0.72 - 0.35 * d) plantTree(x, y, pickRegionalTree(x, y));
      }
    }
  }

  // =========================================================================
  // 10. 野花草甸与细草叶
  // =========================================================================
  const FLOWERS = [S.flower_a, S.flower_b, S.flower_c, S.flower_d, S.flower_e];
  const SOFT_TUFTS = [S.blade_b, S.blade_c];
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      const idx = y * W + x;
      if (grid[y][x] !== MAT.GRASS || decoration[idx] !== 0 || detailLayer[idx] !== 0) continue;
      if (tileOccupiedBySolid.has(idx)) continue;
      const nearPath = NEIGHBOR_DELTAS.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return inBounds(nx, ny) && (grid[ny][nx] === MAT.ROAD || grid[ny][nx] === MAT.PLAZA || grid[ny][nx] === MAT.WATER || grid[ny][nx] === MAT.POOL);
      });
      const r = rand();
      if (nearPath && r < 0.21) {
        decoration[idx] = gid(r < 0.10 ? FLOWERS[Math.floor(rand() * FLOWERS.length)] : SOFT_TUFTS[Math.floor(rand() * SOFT_TUFTS.length)]);
      } else if (!buildingProtectedCells.has(idx) && r < 0.11) {
        decoration[idx] = gid(r < 0.055 ? FLOWERS[Math.floor(rand() * FLOWERS.length)] : SOFT_TUFTS[Math.floor(rand() * SOFT_TUFTS.length)]);
      }
    }
  }

  // =========================================================================
  // 11. 菜圃农夫、漫步村民与严格锁色生态动物（4 位核心教学角色严格留驻室内）
  // =========================================================================
  const farmers = [
    {
      id: 'farmer_water',
      name: '田伯',
      spriteKey: 'farm_water',
      tileX: 45, tileY: 10,
      row: 0,
      lines: [
        '田伯：“哎，小心脚下刚浇过水有点滑！这批南瓜长得贼沉，回头得请教练搭把手帮我搬。”',
        '田伯：“浇菜得每天匀着来，今天忘了明天灌一桶，苗儿可受不了——我猜你们学编程也差不多吧？”',
        '田伯：“东边鲜果摊上刚码了一筐蓝莓和草莓，路过抓一把尝尝，别客气！”',
        '田伯：“菜圃边那只小白兔天天蹲在栅栏外头盯我的胡萝卜，可精着呢，看我一转身就往里凑。”',
        '田伯：“昨晚听见编程实验室那边一片欢呼，估摸着又是好几个娃把难题给跑通咯。”',
        '田伯：“刚浇水差点忘关水闸，把菜垄都漫了——麦青笑我说这跟你们写循环忘停一样，哈哈！”',
        '田伯：“有学生给我看《编程农场》，用像 Python 的代码指挥无人机播种、浇水、收割。看着它自己干活，我都想给咱家的水闸也写个脚本了。”',
        '田伯：“听说收成还能换新科技，后来连多架无人机都能一起调度。可我先想学会循环，别一不留神让它给整片菜地浇个没完。”',
      ],
    },
    {
      id: 'farmer_hoe',
      name: '麦青',
      spriteKey: 'farm_hoe',
      tileX: 45, tileY: 12,
      row: 2,
      lines: [
        '麦青：“刚给练习屋送完一筐番茄，顺嘴蹭了半节教授的课——怪不得大家都爱往她那儿跑，讲得真明白。”',
        '麦青：“你看我这菜垄修得齐不齐？田伯老说我有强迫症，可我看你们写 Python 不也讲究缩进对齐嘛！”',
        '麦青：“一整片地看着大，其实一块块锄过去，太阳还没偏西就收拾利索啦，做长题肯定也是这理儿。”',
        '麦青：“别总闷在屋里盯屏幕呀，什么时候脑子发闷了，来菜圃闻闻刚翻开的泥土香，立马清醒！”',
        '麦青：“这批草莓甜得很！我偷偷藏了几颗大的在鲜果摊篮子底下，考完试记得去翻翻。”',
        '麦青：“听说镇长老爱拉着同学聊天，上次我路过镇长考场，他居然拿着一盘棋想找我杀两盘呢。”',
        '麦青：“《编程农场》挺有意思，写好代码，看无人机下地干活；发现哪步慢了，再回来改。跟种菜一样，不能光顾着播种，还得看收成。”',
        '麦青：“我最想试试多架无人机分头干活。你管播种，我管浇水，再安排一架收菜，这不就是把农活拆开了各自做好嘛？”',
      ],
    },
  ];
  for (const f of farmers) {
    const px = f.tileX * TILE + 8;
    const py = (f.tileY + 1) * TILE - 2;
    colliders.push({ x: px - 5, y: py - 7, w: 10, h: 7, kind: 'npc', label: f.name });
    interactables.push({
      id: `farmer_${f.id}`,
      kind: 'villager',
      label: `菜圃农人 · ${f.name}`,
      actionLabel: `向${f.name}打招呼`,
      message: f.lines[0],
      messages: f.lines,
      x: px, y: py - 2, tileX: f.tileX, tileY: f.tileY, radius: 28,
    });
  }

  const villagers = [
    {
      id: 'villager_plaza',
      name: '小禾',
      spriteKey: 'chara_5',
      speed: 22,
      waypoints: [[26, 25], [26, 22], [30, 22], [30, 25]],
      lines: [
        '哎，你去星松广场那口许愿井投过币没？每次丢进去回声都不重样，我昨天居然抽到个“上上签”！',
        '橘猫团子天天躺广场西边晒肚皮，一动不动活像个大橘枕头——不过摸它下巴它倒是很买账。',
        '广场东边那根传送晶柱一到傍晚就泛起清亮的蓝光，连懒洋洋的橘猫团子都会抬头多看两眼。',
        '刚路过图书馆，管理员姐姐好像在给新讲义夹书签呢，你等会儿顺路可以去打个招呼呀。',
        '我平时老记不住快捷键，还好广场告示牌上写着呢，走过瞄一眼就能想起来。',
        '对了，要是刚做完题头有点晕，千万别急着赶下一场，在广场长椅上发两分钟呆可舒服了！',
      ],
    },
    {
      id: 'villager_south',
      name: '阿远',
      spriteKey: 'chara_13',
      speed: 20,
      waypoints: [[28, 36], [22, 36], [15, 36], [22, 36]],
      lines: [
        '刚从图书馆出来，脑子里塞满新东西，沿着南门这条石板路慢慢溜达回去正好消化消化。',
        '花篱小屋门口那片花开得真好看，我刚才还瞧见草甸里那只棕兔竖着耳朵在偷瞄路人呢。',
        '救命，我刚开始学 Python 那会儿老忘写冒号，盯了十分钟都没找出来……后来被教练一眼看穿，现在手自己都会补上了。',
        '偷偷告诉你，按住 {key:move.pace} 可以小跑起来，不过别在镇长门口跑太猛，他老爱顺手拉人聊两句天。',
        '亲测有效：在图书馆读完一节讲义后，趁热去练习屋做几道小题，比隔两天再刷记得牢太多了！',
        '你在图书馆试过带语音讲解的课件没？戴着耳机边听边看原页，居然一点都不犯困。',
      ],
    },
    {
      id: 'villager_lake',
      name: '清岚',
      spriteKey: 'chara_11',
      speed: 19,
      waypoints: [[37, 35], [44, 35], [44, 34], [40, 35]],
      lines: [
        '写代码卡住的时候我最爱来镜湖栈桥吹风，看着水面一晃一晃的，刚才拧成麻花的思路自己就松开了。',
        '刚才编程实验室里传出一声好大的欢呼，估摸着又有哪位同学一次把全部样例刷绿了。',
        '上次我有一道题死活过不去，气得差点重写，结果点开输出差异对比一看——好家伙，行尾多打了个空格！',
        '玉青湖上的睡莲每次起风都会轻轻打转，晴天清亮，下雨天又雾蒙蒙的，怎么看都看不够。',
        '我给自己定了个小规矩：每过完一组编程题，就来观景栈桥站两分钟听水声，权当发糖奖励自己啦。',
        '实在被哪道题绕晕了别一个人死磕，编程实验室里问教练可省事了——他嘴上挺酷，点拨起来倒是又准又实在。',
      ],
    },
    {
      id: 'villager_west',
      name: '知夏',
      spriteKey: 'chara_15',
      speed: 20,
      waypoints: [[21, 24], [16, 24], [13, 24], [16, 24]],
      lines: [
        '西苑书香巷总是静悄悄的，从图书馆出来顺着主路往东一拐就是练习屋，路线可顺手了。',
        '图书馆门外那个露天书架你翻过没？里面夹着好多前人留下的搞笑小纸条和防踩坑笔记呢。',
        '花猫墨墨可认人了，每次我抱着笔记本走出图书馆，它都要把尾巴竖成问号跟在我脚边走两步。',
        '图书管理员姐姐记性超好，我在阅读页右侧问她问题，她连我正停在那一页的哪段代码都清清楚楚。',
        '长时间看课件眼睛发酸的话，记得去「设置 → 界面」把字号调大一档，舒服不止一点点。',
        '顺着书香巷再往北走，翻过小木桥就能听见瀑布水声，运气好还能在林间撞见那只大尾巴赤狐哦！',
      ],
    },
    {
      id: 'villager_north',
      name: '林溪',
      spriteKey: 'chara_8',
      speed: 19,
      waypoints: [[28, 19], [28, 16], [26, 16], [28, 16], [30, 16], [28, 16]],
      lines: [
        '刚路过镇长考场，听见他在里面边泡茶边哼小调呢——你今天是准备去参加章节考试吗？',
        '考章节考试的时候记得试试「整卷模式」，交卷前一口气扫一遍有没有漏选，特别安心！',
        '从这边往西北走几步就是听泉木桥和悬崖瀑布，我每次考完试都要去那儿找赤狐拍拍心情。',
        '有时候逛小镇逛忘了下一步该干嘛，按一下 {key:journal} 打开任务日志，该找谁、差哪项一眼就清清楚楚。',
        '镇长门口那个蓝色信箱里塞满了镇民写的感谢卡和怪点子，路过按 {key:interact} 偷看两眼还挺乐的。',
        '镇长老爱跟人说“别把测验当上刑场”，结果他自己盯着大家交上来的卷子比谁都上心，哈哈。',
      ],
    },
    {
      id: 'villager_east',
      name: '周扬',
      spriteKey: 'chara_19',
      speed: 21,
      waypoints: [[35, 23], [39, 23], [43, 23], [39, 23]],
      lines: [
        '刚从练习屋出来，教授拿切吐司举了个例子，一下就把困了我半天的切片下标给讲透了，绝了！',
        '练习屋北边那堆篝火天一黑就烧得噼啪响，好几个同学晚饭后爱坐木墩上边烤火边互相出脑筋急转弯。',
        '门口那个红色信箱里常塞着教授手写的小卡片，偶尔还能翻出教练偷偷夹进去的纸条呢。',
        '往东北拐两步就是菜圃，田伯和麦青人可热情了，每次路过都恨不得往我兜里塞两颗刚摘的小番茄。',
        '刚才做客观题手滑错了一道，本来还挺懊恼，结果接着刷出来一道同知识点的新题，做完反倒彻底记牢了。',
        '先找教授把概念理通顺，再下东南边找教练敲代码，那手感丝滑得跟换了副新键盘似的！',
      ],
    },
  ];

  // 严格锁色小鸟（colorIdx === birdN - 1，停歇帧严格使用 colorIdx / colorIdx + 6）
  const wildlife = [
    { id: 'bird_plaza_1', species: 'bird', spriteKey: 'bird4', colorIdx: 3, facingLeft: false, x: 25 * TILE + 6, y: 24 * TILE + 8, homeX: 25 * TILE + 6, homeY: 24 * TILE + 8, name: '小蓝雀' },
    { id: 'bird_plaza_2', species: 'bird', spriteKey: 'bird1', colorIdx: 0, facingLeft: true, x: 31 * TILE + 10, y: 24 * TILE + 4, homeX: 31 * TILE + 10, homeY: 24 * TILE + 4, name: '广场白鸽' },
    { id: 'bird_lib_1', species: 'bird', spriteKey: 'bird2', colorIdx: 1, facingLeft: false, x: 16 * TILE + 8, y: 25 * TILE + 6, homeX: 16 * TILE + 8, homeY: 25 * TILE + 6, name: '书苑麻雀' },
    { id: 'bird_lib_2', species: 'bird', spriteKey: 'bird3', colorIdx: 2, facingLeft: true, x: 13 * TILE + 6, y: 27 * TILE + 8, homeX: 13 * TILE + 6, homeY: 27 * TILE + 8, name: '林间红雀' },
    { id: 'bird_south', species: 'bird', spriteKey: 'bird5', colorIdx: 4, facingLeft: false, x: 25 * TILE + 6, y: 33 * TILE + 10, homeX: 25 * TILE + 6, homeY: 33 * TILE + 10, name: '绿绣眼' },
    { id: 'bird_lake', species: 'bird', spriteKey: 'bird6', colorIdx: 5, facingLeft: true, x: 41 * TILE + 8, y: 31 * TILE + 8, homeX: 41 * TILE + 8, homeY: 31 * TILE + 8, name: '湖畔灰雀' },
    {
      id: 'cat_tuanzi',
      species: 'cat_sleep',
      spriteKey: 'cat1',
      sleepFrame: 0,
      name: '橘猫团子',
      x: 23 * TILE + 8, y: 25 * TILE + 12,
      petMsg: '橘猫团子眯着眼抬头蹭了蹭你的掌心，发出满足的呼噜声，又安心蜷回石板上。',
      petMsgs: [
        '橘猫团子眯着眼抬头蹭了蹭你的掌心，发出满足的呼噜声，又安心蜷回石板上。',
        '橘猫团子懒洋洋地伸了个超长懒腰，露出软乎乎的毛肚皮，好像在祝你今天写代码零报错！',
        '你轻轻挠了挠橘猫团子的下巴，它舒服得耳朵直抖，发出像小马达一样的呼噜声。',
        '橘猫团子慢悠悠眨了眨琥珀色的大眼睛，用粉嫩肉垫轻拍了一下你的手背。',
        '“喵呜——”橘猫团子换了个更圆润的睡姿，继续稳坐青松学镇第一午睡冠军宝座。',
        '橘猫团子被你揉得毛茸茸的，仿佛把满满好运都蹭到了你的衣角上。',
        '团子翻出肚皮晒太阳，一只爪子还勾着你的袖口。',
      ],
    },
    {
      id: 'cat_momo',
      species: 'cat_roam',
      spriteKey: 'cat3',
      name: '花猫墨墨',
      x: 15 * TILE + 8, y: 24 * TILE + 10,
      roamRadius: 30,
      petMsg: '花猫墨墨轻蹭了蹭你的裤脚，尾巴高高竖成一个优雅的问号。',
      petMsgs: [
        '花猫墨墨轻蹭了蹭你的裤脚，尾巴高高竖成一个优雅的问号。',
        '花猫墨墨围着你轻快地绕了半圈，似乎在检查你有没有刚从图书馆借出新笔记。',
        '你揉了揉花猫墨墨的耳尖，它轻声“喵”了一句，又神气地继续巡逻书香巷。',
        '花猫墨墨抬头盯着飘落的樱花瓣出神，被你一摸立刻扭头用脑袋顶了顶你的掌心。',
        '花猫墨墨优雅地坐直身子，冲你缓缓眨眼——这在猫咪语里可是最友好的问候哦！',
        '花猫墨墨蹭过你的脚边，带着一点图书馆门前的草木清香，让人心情格外轻快。',
        '墨墨把刚捡来的小松果推到你脚边，自己蹲着看你。',
      ],
    },
    {
      id: 'bunny_snow',
      species: 'bunny',
      spriteKey: 'bunny1',
      name: '菜圃小白兔',
      x: 44 * TILE + 8, y: 16 * TILE + 8,
      roamRadius: 28,
      petMsg: '小白兔竖起长耳朵蹦了两下，似乎很惦记菜圃里的脆胡萝卜。',
      petMsgs: [
        '小白兔竖起长耳朵蹦了两下，似乎很惦记菜圃里的脆胡萝卜。',
        '菜圃小白兔粉红的小鼻尖一抽一抽地闻了闻你的指尖，确定你是熟人后放松地蹲了下来。',
        '雪白的绒毛摸起来软绵绵的！小白兔开心地抖了抖长耳朵，朝菜圃方向张望了两眼。',
        '小白兔敏捷地原地小跳了一步，毛球似的小尾巴晃来晃去，萌态十足。',
        '小白兔蹭了蹭脚边的三叶草，似乎在用兔子节奏催你：“快去学新一节，学完再来看我呀！”',
        '你轻轻抚摸小白兔的背，它乖巧地伏低耳朵，享受起青松学镇的温柔微风。',
        '小白兔叼来一片嫩叶放在你鞋边，抬头看着你。',
      ],
    },
    {
      id: 'bunny_hazel',
      species: 'bunny',
      spriteKey: 'bunny2',
      name: '草甸棕兔',
      x: 21 * TILE + 8, y: 30 * TILE + 8,
      roamRadius: 26,
      petMsg: '草甸棕兔敏捷地原地转了一圈，毛茸茸的模样让人心情舒畅。',
      petMsgs: [
        '草甸棕兔敏捷地原地转了一圈，毛茸茸的模样让人心情舒畅。',
        '草甸棕兔支起两只毛绒长耳认真听你打招呼，随后欢快地蹦出两小步又回头望你。',
        '暖棕色的绒毛在阳光下泛着柔光，摸上去软得像一团刚晒过的云朵。',
        '草甸棕兔在野花丛里轻巧地嗅了嗅，顺便用小鼻子轻轻碰了碰你的鞋尖。',
        '它抖了抖圆滚滚的身子，仿佛在说：“路过花篱草甸别只顾赶路，也蹲下来歇口气呀！”',
        '草甸棕兔三两下蹦进野花丛里，又探出半个毛茸茸的小脑袋偷偷打量你。',
        '棕兔挨着你的鞋尖坐下，把长耳朵轻轻搭在脚面上。',
      ],
    },
    {
      id: 'fox_amber',
      species: 'fox',
      spriteKey: 'fox1',
      name: '林间赤狐',
      x: 13 * TILE + 8, y: 12 * TILE + 8,
      roamRadius: 28,
      petMsg: '林间赤狐歪着脑袋打量了你一会儿，轻摇蓬松的尾巴向你致意。',
      petMsgs: [
        '林间赤狐歪着脑袋打量了你一会儿，轻摇蓬松的尾巴向你致意。',
        '赤狐抖了抖火红蓬松的大尾巴，迈着轻巧的步子在瀑布溪畔绕了半圈，一点也不怕生。',
        '机灵的林间赤狐竖起尖耳朵听着远处的飞瀑水声，冲你露出一双亮晶晶的琥珀眼睛。',
        '你向林间赤狐挥挥手，它轻轻点了点头，像在欢迎你发现学镇最安静的秘密角落。',
        '赤狐在幽蓝火把映照的山麓小径旁乖巧坐定，蓬松尾巴像条暖烘烘的红围巾围在脚边。',
        '一阵松风吹过，林间赤狐轻盈地甩了甩尾尖，冲你轻轻叫了一声，随后又低头嗅起溪边青苔。',
        '赤狐把尾巴尖递到你手边，想让你摸一下。',
      ],
    },
  ];

  // =========================================================================
  // 12. 强不变量审计（0 碰撞重叠、0 路灯占道、0 村民穿墙、小鸟严格锁色）
  // =========================================================================
  const auditErrors = [];
  const nonTerrainColliders = colliders.filter((c) => c.kind !== 'water' && c.kind !== 'cliff');
  for (let i = 0; i < nonTerrainColliders.length; i += 1) {
    for (let j = i + 1; j < nonTerrainColliders.length; j += 1) {
      if (rectIntersects(nonTerrainColliders[i], nonTerrainColliders[j])) {
        auditErrors.push(`OVERLAP: ${nonTerrainColliders[i].label} <-> ${nonTerrainColliders[j].label}`);
      }
    }
  }
  for (const c of nonTerrainColliders) {
    if (c.kind === 'building_base' || c.kind === 'npc' || c.kind === 'tree_trunk') continue;
    const tx = Math.floor((c.x + c.w / 2) / TILE);
    const ty = Math.floor((c.y + c.h / 2) / TILE);
    if (!inBounds(tx, ty)) continue;
    const mat = grid[ty][tx];
    if (mat === MAT.ROAD) auditErrors.push(`ON_ROAD: "${c.label}" (${c.kind}) at (${tx},${ty})`);
    if (mat === MAT.PLAZA && !c.allowOnPlaza) auditErrors.push(`ON_PLAZA: "${c.label}" (${c.kind}) at (${tx},${ty})`);
  }
  for (const v of villagers) {
    for (let i = 0; i < v.waypoints.length; i += 1) {
      const a = v.waypoints[i];
      const b = v.waypoints[(i + 1) % v.waypoints.length];
      const x0 = a[0] * TILE + 8;
      const y0 = a[1] * TILE + 12;
      const x1 = b[0] * TILE + 8;
      const y1 = b[1] * TILE + 12;
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2));
      for (let s = 0; s <= steps; s += 1) {
        const px = x0 + ((x1 - x0) * s) / steps;
        const py = y0 + ((y1 - y0) * s) / steps;
        const box = { x: px - 5, y: py - 7, w: 10, h: 7 };
        const hit = colliders.find((c) => rectIntersects(box, c));
        if (hit) {
          auditErrors.push(`VILLAGER_HIT: ${v.id} [${a}]->[${b}] hits "${hit.label}"`);
          break;
        }
      }
    }
  }
  for (const w of wildlife) {
    if (w.species === 'bird') {
      const expected = manifest.animals[w.spriteKey]?.colorIdx;
      if (expected !== w.colorIdx) {
        auditErrors.push(`BIRD_COLOR: ${w.id} colorIdx=${w.colorIdx} != ${w.spriteKey} (${expected})`);
      }
    }
  }
  if (auditErrors.length) {
    throw new Error('Invariant audit failed:\n  - ' + auditErrors.join('\n  - '));
  }

  // =========================================================================
  // 13. 寻路网格与连通性校验
  // =========================================================================
  const navGrid = new Array(W * H).fill(0);
  const collisionTileLayer = new Array(W * H).fill(0);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const idx = y * W + x;
      const probe = { x: x * TILE + 4, y: y * TILE + 6, w: 8, h: 6 };
      const hits = colliders.some((c) => rectIntersects(probe, c));
      if (hits) {
        navGrid[idx] = 9;
        collisionTileLayer[idx] = 1;
      } else if (bridgeTiles.has(idx)) {
        navGrid[idx] = 4;
      } else if (grid[y][x] === MAT.PLAZA) {
        navGrid[idx] = 2;
      } else if (grid[y][x] === MAT.ROAD) {
        navGrid[idx] = 1;
      } else if (grid[y][x] === MAT.DIRT || grid[y][x] === MAT.EARTH) {
        navGrid[idx] = 3;
      } else {
        navGrid[idx] = 0;
      }
    }
  }

  const isPaved = (x, y) => {
    if (!inBounds(x, y)) return false;
    const idx = y * W + x;
    if (navGrid[idx] === 9) return false;
    return bridgeTiles.has(idx) || grid[y][x] === MAT.ROAD || grid[y][x] === MAT.PLAZA || grid[y][x] === MAT.DIRT;
  };
  const SPAWN = { tileX: 28, tileY: 38, direction: 'up' };
  if (navGrid[SPAWN.tileY * W + SPAWN.tileX] === 9) throw new Error('Spawn tile is blocked!');

  const visitedWalk = new Set([SPAWN.tileY * W + SPAWN.tileX]);
  const q = [[SPAWN.tileX, SPAWN.tileY]];
  for (let i = 0; i < q.length; i += 1) {
    const [cx, cy] = q[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const k = ny * W + nx;
      if (visitedWalk.has(k) || navGrid[k] === 9) continue;
      visitedWalk.add(k);
      q.push([nx, ny]);
    }
  }

  const visitedPaved = new Set([SPAWN.tileY * W + SPAWN.tileX]);
  const qp = [[SPAWN.tileX, SPAWN.tileY]];
  for (let i = 0; i < qp.length; i += 1) {
    const [cx, cy] = qp[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const k = ny * W + nx;
      if (visitedPaved.has(k) || !isPaved(nx, ny)) continue;
      visitedPaved.add(k);
      qp.push([nx, ny]);
    }
  }

  for (const b of buildingRecords) {
    const ak = b.anchor.y * W + b.anchor.x;
    if (!visitedWalk.has(ak)) throw new Error(`Building anchor unreachable: ${b.id}`);
    if (!visitedPaved.has(ak)) throw new Error(`Building anchor not on paved network: ${b.id}`);
    if (b.core) {
      const backKey = (b.by - 1) * W + b.cx;
      if (!visitedWalk.has(backKey)) throw new Error(`Behind-roof tile blocked for ${b.id}`);
    }
  }
  for (const it of interactables) {
    let ok = false;
    for (let dy = -2; dy <= 2 && !ok; dy += 1) {
      for (let dx = -2; dx <= 2 && !ok; dx += 1) {
        const tx = it.tileX + dx;
        const ty = it.tileY + dy;
        if (inBounds(tx, ty) && visitedWalk.has(ty * W + tx)) {
          if (Math.hypot(tx * TILE + 8 - it.x, ty * TILE + 8 - it.y) <= it.radius) ok = true;
        }
      }
    }
    if (!ok) throw new Error(`Interactable unreachable: ${it.id}`);
  }

  // =========================================================================
  // 14. 周边自然疏密林带（覆盖 renderBounds，确保入场背景与漫游无黑边）
  // =========================================================================
  const renderBounds = { x: -14, y: -12, width: W + 28, height: H + 24 };
  const surroundTrees = [];
  const surRand = mulberry32(0x91827364);
  const placedSurround = [];

  const pickSurroundSpecies = (px, py) => {
    const tx = px / TILE;
    const ty = py / TILE;
    const r = surRand();
    if (ty < 14 && tx < 26) {
      return ['tree_07', 'tree_08', 'tree_09', 'tree_10', 'tree_02', 'tree_03'][Math.floor(r * 6)];
    }
    if (tx > 38 && ty > 22 && r < 0.16) return r < 0.08 ? 'tree_15' : 'tree_12';
    if (tx < 18 && ty > 22 && r < 0.14) return 'tree_12';
    return ['tree_01', 'tree_02', 'tree_03', 'tree_04', 'tree_07', 'tree_08', 'tree_11', 'tree_13', 'tree_14'][Math.floor(r * 9)];
  };

  const minX = (renderBounds.x + 1) * TILE;
  const maxX = (renderBounds.x + renderBounds.width - 1) * TILE;
  const minY = (renderBounds.y + 1) * TILE;
  const maxY = (renderBounds.y + renderBounds.height - 1) * TILE;

  for (let attempt = 0; attempt < 2600; attempt += 1) {
    const px = Math.round(minX + surRand() * (maxX - minX));
    const py = Math.round(minY + surRand() * (maxY - minY));
    const tx = px / TILE;
    const ty = py / TILE;

    if (tx >= -0.6 && tx <= W - 0.4 && ty >= -0.6 && ty <= H - 0.4) continue;
    if (ty >= H - 1 && tx >= 24.5 && tx <= 31.5) continue;
    if (tx >= W - 1 && ty >= 24.5 && ty <= 29.5) continue;

    const outX = tx < 0 ? -tx : tx > W ? tx - W : 0;
    const outY = ty < 0 ? -ty : ty > H ? ty - H : 0;
    const edgeD = Math.hypot(outX, outY);

    const wave =
      0.5 +
      0.28 * Math.sin(tx * 0.27 + ty * 0.19) +
      0.22 * Math.cos(tx * 0.17 - ty * 0.31 + 1.4);
    const desiredSpacing = edgeD < 4.5 ? 25 + (1 - wave) * 16 : 30 + (1 - wave) * 26;
    if (wave < 0.24 && edgeD > 3.5) continue;

    let tooClose = false;
    for (let k = 0; k < placedSurround.length; k += 1) {
      const other = placedSurround[k];
      if (Math.hypot(other.x - px, other.y - py) < desiredSpacing) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const entry = { spriteKey: pickSurroundSpecies(px, py), x: px, y: py };
    placedSurround.push(entry);
    surroundTrees.push(entry);
  }
  surroundTrees.sort((a, b) => a.y - b.y);

  // =========================================================================
  // 15. 组装 Tiled 兼容 town_hub.json（完整支持 mapRender.ts / TownBackdrop / MapWorkspace）
  //     及配套运行时元数据 town_hub_meta.json
  // =========================================================================
  const landscapeData = new Array(renderBounds.width * renderBounds.height).fill(0);
  const pLeft = B.plaza['31'] ?? B.plaza['255'];
  const pMid = B.plaza['255'];
  const pRight = B.plaza['241'] ?? B.plaza['255'];
  const rTop = B.road['124'] ?? B.road['255'];
  const rMid = B.road['255'];
  const rBottom = B.road['199'] ?? B.road['255'];
  for (let ly = 0; ly < renderBounds.height; ly += 1) {
    for (let lx = 0; lx < renderBounds.width; lx += 1) {
      const tx = lx + renderBounds.x;
      const ty = ly + renderBounds.y;
      if (tx >= 0 && ty >= 0 && tx < W && ty < H) continue;
      if (ty >= H && ty < H + 12 && tx >= 27 && tx <= 29) {
        landscapeData[ly * renderBounds.width + lx] = gid(tx === 27 ? pLeft : tx === 29 ? pRight : pMid);
      } else if (tx >= W && tx < W + 14 && ty >= 26 && ty <= 28) {
        landscapeData[ly * renderBounds.width + lx] = gid(ty === 26 ? rTop : ty === 28 ? rBottom : rMid);
      } else {
        landscapeData[ly * renderBounds.width + lx] = gid(S.grass);
      }
    }
  }

  let objId = 1;
  const tiledObjects = [
    {
      id: objId++,
      name: 'spawn',
      type: 'spawn',
      x: SPAWN.tileX * TILE,
      y: SPAWN.tileY * TILE,
      width: TILE,
      height: TILE,
      visible: true,
      rotation: 0,
      properties: [{ name: 'direction', type: 'string', value: SPAWN.direction }],
    },
  ];

  // 8 栋房屋 + 4 栋核心建筑徽饰（严格 bottom-center 对齐 mapRender.ts）
  for (const b of buildingRecords) {
    tiledObjects.push({
      id: objId++,
      name: b.objectName,
      type: b.core ? 'building' : 'prop',
      x: Math.round(b.spriteX - b.width / 2),
      y: Math.round(b.spriteY - b.height),
      width: b.width,
      height: b.height,
      visible: true,
      rotation: 0,
      properties: [
        { name: 'building_id', type: 'string', value: b.id },
        { name: 'label', type: 'string', value: b.label },
        { name: 'sprite', type: 'string', value: `srw_${b.houseKey}` },
        { name: 'depth', type: 'float', value: b.spriteY },
      ],
    });
    if (b.crestKey) {
      const cm = manifest.props[b.crestKey];
      tiledObjects.push({
        id: objId++,
        name: `${b.objectName}_crest`,
        type: 'prop',
        x: Math.round(b.spriteX - cm.width / 2),
        y: Math.round(b.spriteY + (b.crestOffY ?? -30) - cm.height),
        width: cm.width,
        height: cm.height,
        visible: true,
        rotation: 0,
        properties: [
          { name: 'sprite', type: 'string', value: `srw_${b.crestKey}` },
          { name: 'depth', type: 'float', value: b.spriteY + 0.08 },
        ],
      });
    }
  }

  // 所有静态道具与木栅栏（让预览图与实时画面保持一致）
  for (const p of props) {
    const pw = p.width || TILE;
    const ph = p.height || TILE;
    if (p.spriteKey === 'town_tiles') {
      tiledObjects.push({
        id: objId++,
        name: p.id,
        type: 'prop',
        x: Math.round(p.x - pw / 2),
        y: Math.round(p.y - ph),
        width: pw,
        height: ph,
        visible: true,
        rotation: 0,
        properties: [
          { name: 'sprite', type: 'string', value: 'srw_town' },
          { name: 'frame', type: 'int', value: p.tileFrame },
          { name: 'depth', type: 'float', value: p.depthY },
        ],
      });
    } else {
      tiledObjects.push({
        id: objId++,
        name: p.id,
        type: 'prop',
        x: Math.round(p.x - pw / 2),
        y: Math.round(p.y - ph),
        width: pw,
        height: ph,
        visible: true,
        rotation: 0,
        properties: [
          { name: 'sprite', type: 'string', value: `srw_${p.spriteKey}` },
          { name: 'depth', type: 'float', value: p.depthY },
        ],
      });
    }
  }

  // 动画道具首帧（火把、篝火、瀑布、水花）写入预览对象层，便于 TownBackdrop / MapWorkspace 完整展示
  for (const a of animProps) {
    if (a.kind === 'water_fx') continue;
    const am = manifest.anims[a.animKey];
    if (!am) continue;
    const frameIndex = a.animKey === 'campfire' ? 6 : 0;
    const fx = (frameIndex % am.cols) * am.frameWidth;
    const fy = Math.floor(frameIndex / am.cols) * am.frameHeight;
    tiledObjects.push({
      id: objId++,
      name: a.id,
      type: 'prop',
      x: Math.round(a.x - am.frameWidth / 2),
      y: Math.round(a.y - am.frameHeight),
      width: am.frameWidth,
      height: am.frameHeight,
      visible: true,
      rotation: 0,
      properties: [
        { name: 'texture', type: 'string', value: am.url },
        { name: 'frame_x', type: 'int', value: fx },
        { name: 'frame_y', type: 'int', value: fy },
        { name: 'frame_width', type: 'int', value: am.frameWidth },
        { name: 'frame_height', type: 'int', value: am.frameHeight },
        { name: 'depth', type: 'float', value: a.depthY },
      ],
    });
  }

  tiledObjects.sort((a, b) => (a.y + a.height) - (b.y + b.height) || a.x - b.x);

  const landscapeTreeObjects = surroundTrees.map((st, idx) => {
    const pm = manifest.props[st.spriteKey];
    return {
      id: objId++,
      name: `landscape_tree_${idx + 1}`,
      type: 'prop',
      x: Math.round(st.x - pm.width / 2),
      y: Math.round(st.y - pm.height),
      width: pm.width,
      height: pm.height,
      visible: true,
      rotation: 0,
      properties: [
        { name: 'sprite', type: 'string', value: `srw_${st.spriteKey}` },
        { name: 'collidable', type: 'bool', value: false },
        { name: 'depth', type: 'float', value: st.y - 500 },
      ],
    };
  });

  const tiledMap = {
    version: 1,
    tiledversion: '1.10',
    type: 'map',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    width: W,
    height: H,
    tilewidth: TILE,
    tileheight: TILE,
    infinite: false,
    nextlayerid: 8,
    nextobjectid: objId,
    properties: [
      { name: 'mapKey', type: 'string', value: 'town_hub' },
      { name: 'label', type: 'string', value: '青松学镇' },
    ],
    tilesets: [
      {
        firstgid: 1,
        name: 'srw_town',
        tilewidth: TILE,
        tileheight: TILE,
        tilecount: manifest.tileset.tileCount,
        columns: manifest.tileset.columns,
        image: '../pixel/tilesets/super-retro-world/town_tiles.png',
        imagewidth: manifest.tileset.imageWidth,
        imageheight: manifest.tileset.imageHeight,
        margin: 0,
        spacing: 0,
      },
    ],
    layers: [
      {
        id: 1,
        name: 'landscape',
        type: 'tilelayer',
        x: renderBounds.x,
        y: renderBounds.y,
        width: renderBounds.width,
        height: renderBounds.height,
        opacity: 1,
        visible: true,
        data: landscapeData,
      },
      { id: 2, name: 'ground', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, data: ground },
      { id: 3, name: 'detail', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, data: detailLayer },
      { id: 4, name: 'decoration', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, data: decoration },
      { id: 5, name: 'collision', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: false, data: collisionTileLayer },
      { id: 6, name: 'objects', type: 'objectgroup', x: 0, y: 0, opacity: 1, visible: true, draworder: 'topdown', objects: tiledObjects },
      { id: 7, name: 'landscape_trees', type: 'objectgroup', x: 0, y: 0, opacity: 1, visible: true, draworder: 'topdown', objects: landscapeTreeObjects },
    ],
  };

  const districts = [
    { id: 'plaza', name: '星松广场', x: 28 * TILE, y: 23.5 * TILE, r: 96 },
    { id: 'civic', name: '北区 · 镇长考场', x: 28 * TILE, y: 14 * TILE, r: 78 },
    { id: 'scholar', name: '西区 · 静谧书苑', x: 13 * TILE, y: 23 * TILE, r: 86 },
    { id: 'craft', name: '东区 · 练习屋与菜圃', x: 43 * TILE, y: 18 * TILE, r: 96 },
    { id: 'lakeside', name: '东南 · 实验室与镜湖', x: 41 * TILE, y: 34 * TILE, r: 100 },
    { id: 'mine', name: '西北 · 飞瀑矿麓', x: 12 * TILE, y: 11 * TILE, r: 84 },
    { id: 'promenade', name: '南门 · 迎宾大道', x: 28 * TILE, y: 37 * TILE, r: 74 },
  ];

  const stagePoints = {
    entry: { id: 'chapter_entry', tileX: 28, tileY: 42, spawnX: 28, spawnY: 38, direction: 'up' },
    exit: { id: 'chapter_exit', tileX: 54, tileY: 27, spawnX: 52, spawnY: 27, direction: 'left' },
    shrine: { id: 'teleport_shrine', tileX: 32, tileY: 21, interactX: 32, interactY: 22, spawnX: 32, spawnY: 23, direction: 'down' },
  };

  const townMeta = {
    version: 4,
    mapKey: 'town_hub',
    label: '青松学镇',
    width: W,
    height: H,
    tileSize: TILE,
    renderBounds,
    spawn: SPAWN,
    stagePoints,
    districts,
    buildings: buildingRecords,
    bridges,
    roadSkeleton,
    waterAnimCells,
    colliders,
    overhangs,
    props,
    animProps,
    lights,
    farmers,
    villagers,
    wildlife,
    interactables,
    navGrid,
    surroundTrees,
    stats: {
      totalTiles: W * H,
      reachableTiles: visitedWalk.size,
      pavedConnectedTiles: visitedPaved.size,
      buildings: buildingRecords.length,
      coreBuildings: buildingRecords.filter((b) => b.core).length,
      colliders: colliders.length,
      overhangs: overhangs.length,
      props: props.length,
      animProps: animProps.length,
      wildlife: wildlife.length,
      interactables: interactables.length,
      surroundTrees: surroundTrees.length,
    },
  };

  const indexObj = {
    version: 2,
    generatedAt: '2026-11-29T00:00:00.000Z',
    maps: [
      {
        key: 'town_hub',
        file: 'town_hub.json',
        meta: 'town_hub_meta.json',
        label: '青松学镇',
        width: W,
        height: H,
        bgm: 'bgm_town_day',
        tileset: 'srw_town',
        exits: [],
        spawn: { tileX: SPAWN.tileX, tileY: SPAWN.tileY },
      },
    ],
  };

  return { tiledMap, townMeta, indexObj };
}

async function main() {
  await fs.mkdir(MAPS_DIR, { recursive: true });
  const dryRun = process.argv.includes('--dry-run');
  const { tiledMap, townMeta, indexObj } = await buildTownHub();

  const mapStr = JSON.stringify(tiledMap, null, 2) + '\n';
  const metaStr = JSON.stringify(townMeta) + '\n';
  const indexStr = JSON.stringify(indexObj, null, 2) + '\n';

  if (!dryRun) {
    await fs.writeFile(path.join(MAPS_DIR, 'town_hub.json'), mapStr, 'utf8');
    await fs.writeFile(path.join(MAPS_DIR, 'town_hub_meta.json'), metaStr, 'utf8');
    if (!process.argv.includes('--town-only')) {
      await fs.writeFile(path.join(MAPS_DIR, 'index.json'), indexStr, 'utf8');
    }
  }

  console.log('[generate-maps] 青松学镇 56×44 地图生成完成，全部不变量校验通过：');
  console.log(`  - town_hub.json      ${Buffer.byteLength(mapStr, 'utf8')} bytes`);
  console.log(`  - town_hub_meta.json ${Buffer.byteLength(metaStr, 'utf8')} bytes`);
  console.log(`  - stats              ${JSON.stringify(townMeta.stats)}`);
  if (dryRun) console.log('[generate-maps] --dry-run：未写入文件。');
}

main().catch((err) => {
  console.error('[generate-maps] 失败：', err);
  process.exit(1);
});
