/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/**
 * generator.js — Pythontopia「青松学镇」第 2~N 章多主题、可变尺幅确定性地图生成器（Carbon × Astra 融合精修版 V4）
 *
 * 核心特性：
 *   1. 纯函数确定性：相同 (theme, scaleMode, seed) 100% 产出完全一致的 Tiled 地图与运行时元数据。
 *   2. 可变地图尺幅：支持 auto / compact (44×34~48×38) / standard (54×42~58×46) / expansive (64×50~72×54)，
 *      自动适配外景无缝环林 renderBounds 与副广场/林间微景填充。
 *   3. 跨材质无痕衔接（融合 Astra 优势）：
 *      - 广场 (PLAZA)、石板路 (ROAD) 与桥面板块共享铺装连通掩码，消除广场与道路交界处的硬路缘草缝；
 *      - 跨水桥与观景栈桥 100% 架设于真实水体之上（0% 干地草皮压桥底），桥头双端正交齐平接入石板路/广场；
 *      - 建筑门坪与城门廊道按实际毗邻关系自适应同材质顺接，高转向惩罚 A* 产出顺直街巷与干净正交路口。
 *   4. 田园晴野高密度规整菜畦（融合 Astra 优势）：
 *      - 紧邻街巷排布规整木栅果蔬园，2 格朝街院门直通中央田间步道，内部满铺沃土与逐行隆起菜垄并成带密植缤纷作物。
 */

import {
  CORE_HALL_SPECS,
  COTTAGE_HOUSE_KEYS,
  SCALE_POOLS,
  THEME_COTTAGE_POOLS,
  THEME_LIST,
  THEME_MAP,
  getChapterTopic,
} from './lore';

export const TILE = 16;

export const MAT = {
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

const ORTH_DELTAS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

// 为图集中未标注门窗但像素画自带标准门窗的 4 款房型补齐精确门窗坐标
const HOUSE_DOOR_WINDOW_FALLBACKS = {
  house_01: {
    door: { doorKey: 'door_1', dx: 15, dy: 32 },
    windows: [
      { x: 40, y: 35, w: 4, h: 5 },
      { x: 46, y: 35, w: 4, h: 5 },
    ],
  },
  house_03: {
    door: { doorKey: 'door_1', dx: 32, dy: 32 },
    windows: [
      { x: 13, y: 35, w: 4, h: 5 },
      { x: 19, y: 35, w: 4, h: 5 },
    ],
  },
  house_09: {
    door: { doorKey: 'door_4', dx: 15, dy: 32 },
    windows: [
      { x: 40, y: 35, w: 4, h: 5 },
      { x: 46, y: 35, w: 4, h: 5 },
    ],
  },
  house_11: {
    door: { doorKey: 'door_4', dx: 32, dy: 32 },
    windows: [
      { x: 13, y: 35, w: 4, h: 5 },
      { x: 19, y: 35, w: 4, h: 5 },
    ],
  },
};

const WATER_NAME_REGEX = /临水|听涛|枕水|浮舟|渡口|涟漪|听荷|水榭|湖畔|溪畔|荷风|芦雪/;

export function hashSeed(input) {
  const str = String(input);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mixSeed(base, salt) {
  let z = (base + Math.imul(salt + 1, 0x9e3779b9)) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rectIntersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function canonicalMask(m) {
  const TOP = 0, TR = 1, RIGHT = 2, BR = 3, BOTTOM = 4, BL = 5, LEFT = 6, TL = 7;
  for (const [corner, a, b] of [[TR, TOP, RIGHT], [BR, RIGHT, BOTTOM], [BL, BOTTOM, LEFT], [TL, LEFT, TOP]]) {
    if (!((m & (1 << a)) && (m & (1 << b)))) m &= ~(1 << corner);
  }
  return m;
}

function maskOf(grid, W, H, matchFn, x, y) {
  let m = 0;
  for (let bit = 0; bit < 8; bit += 1) {
    const [dx, dy] = NEIGHBOR_DELTAS[bit];
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < H && matchFn(grid[ny][nx], nx, ny)) {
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

function makeGrid(w, h, fill = 0) {
  return Array.from({ length: h }, () => new Array(w).fill(fill));
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function isWaterTileMat(m) {
  return m === MAT.WATER || m === MAT.POOL;
}

function isPavedTileMat(m) {
  return m === MAT.ROAD || m === MAT.PLAZA;
}

/**
 * 强不变量全量审计函数（生成器内部自检与外部批量校验脚本共用）
 */
export function auditGeneratedMap(tiledMap, townMeta, manifest) {
  const errors = [];
  const W = townMeta.width;
  const H = townMeta.height;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const isFixed = Boolean(townMeta.fixed);

  const groundLayer = tiledMap.layers.find((l) => l.name === 'ground')?.data;
  const detailLayer = tiledMap.layers.find((l) => l.name === 'detail')?.data;
  if (!groundLayer || groundLayer.length !== W * H) {
    errors.push(`Invalid ground layer size: expected ${W * H}`);
    return { ok: false, errors, metrics: {} };
  }

  const S = manifest.tileset.single;
  const grassGid = S.grass + 1;
  const roadGids = new Set(Object.values(manifest.tileset.blob.road).map((v) => v + 1));
  const plazaGids = new Set(Object.values(manifest.tileset.blob.plaza).map((v) => v + 1));
  const dirtGids = new Set(Object.values(manifest.tileset.blob.dirt).map((v) => v + 1));
  const waterGids = new Set([
    ...Object.values(manifest.tileset.blob.water).map((v) => v + 1),
    ...Object.values(manifest.tileset.blob.pool).map((v) => v + 1),
  ]);
  const plankGids = new Set(
    ['plank_h_l', 'plank_h_m', 'plank_h_r', 'plank_stone_l', 'plank_stone_m', 'plank_stone_r', 'plank_v', 'plank_steps']
      .filter((k) => S[k] !== undefined)
      .map((k) => S[k] + 1),
  );

  const bridgeSet = new Set();
  for (const br of townMeta.bridges || []) {
    for (let y = br.y0; y <= br.y1; y += 1) {
      for (let x = br.x0; x <= br.x1; x += 1) {
        if (inBounds(x, y)) bridgeSet.add(y * W + x);
      }
    }
  }
  if (detailLayer) {
    for (let i = 0; i < detailLayer.length; i += 1) {
      if (plankGids.has(detailLayer[i])) bridgeSet.add(i);
    }
  }

  // 1. 4 座核心场馆齐全 + 民居保底配额 + 房型不重复 + 视觉包络 100% 落在纯草地上
  const coreIds = ['mayor_hall', 'library', 'workshop', 'arena'];
  let buildingEnvHits = 0;
  for (const cid of coreIds) {
    if (!townMeta.buildings.some((b) => b.id === cid && b.core)) {
      errors.push(`Missing core building: ${cid}`);
    }
  }

  const cottages = townMeta.buildings.filter((b) => !b.core);
  if (!isFixed) {
    const bucket = townMeta.resolvedScaleBucket || 'standard';
    const minCottages = bucket === 'compact' ? 3 : bucket === 'standard' ? 4 : 5;
    if (cottages.length < minCottages) {
      errors.push(`COTTAGE_QUOTA_LOW: got ${cottages.length}, expected >= ${minCottages} for ${bucket}`);
    }
    const houseKeys = new Set(cottages.map((c) => c.houseKey));
    if (houseKeys.size < cottages.length) {
      errors.push(`COTTAGE_DUPLICATE_HOUSE_KEY: ${cottages.map((c) => c.houseKey).join(',')}`);
    }
  }

  for (const b of townMeta.buildings) {
    const hm = manifest.houses[b.houseKey];
    if (!hm) {
      errors.push(`Unknown houseKey ${b.houseKey}`);
      continue;
    }
    const [bx0, by0, bx1, by1] = hm.visualBbox;
    const left = b.spriteX - hm.width / 2 + bx0;
    const right = b.spriteX - hm.width / 2 + bx1;
    const top = b.spriteY - hm.height + by0;
    const bottom = b.spriteY - hm.height + by1;
    const tx0 = Math.floor(left / TILE);
    const tx1 = Math.floor((right - 1) / TILE);
    const ty0 = Math.floor(top / TILE);
    const ty1 = Math.floor((bottom - 1) / TILE);
    for (let ty = ty0; ty <= ty1; ty += 1) {
      for (let tx = tx0; tx <= tx1; tx += 1) {
        if (!inBounds(tx, ty) || groundLayer[ty * W + tx] !== grassGid) {
          buildingEnvHits += 1;
          errors.push(`Building ${b.id} envelope hits non-grass at (${tx},${ty})`);
        }
      }
    }

    // 涉水屋名近水校验（V3 严格收紧至欧氏距离 ≤ 8.0 格）
    if (!b.core && b.label && WATER_NAME_REGEX.test(b.label)) {
      let minWaterDist = Infinity;
      for (let dy = -8; dy <= 8; dy += 1) {
        for (let dx = -8; dx <= 8; dx += 1) {
          const d = Math.hypot(dx, dy);
          if (d > 8.0) continue;
          const nx = b.cx + dx;
          const ny = b.by + dy;
          if (inBounds(nx, ny) && waterGids.has(groundLayer[ny * W + nx]) && d < minWaterDist) {
            minWaterDist = d;
          }
        }
      }
      if (!(minWaterDist <= 8.0)) {
        errors.push(`WATER_NAME_MISMATCH: ${b.label} at (${b.cx},${b.by}) > 8.0 tiles from water`);
      }
    }
  }

  // 2. 大树遮挡门窗净空检查 + 碎栅栏孤桩检查
  let treeOccludesDoorCount = 0;
  for (const b of townMeta.buildings) {
    const doorBox = { x: (b.cx - 1) * TILE, y: b.by * TILE, w: 3 * TILE, h: 2 * TILE };
    for (const p of townMeta.props || []) {
      if (!String(p.spriteKey).startsWith('tree_')) continue;
      if (p.y <= (b.spriteY ?? (b.by + 1) * TILE)) continue;
      const pw = p.width || 32;
      const ph = p.height || 44;
      const canopyBox = { x: p.x - pw * 0.4, y: p.y - ph, w: pw * 0.8, h: ph - 6 };
      if (rectIntersects(canopyBox, doorBox)) {
        treeOccludesDoorCount += 1;
        if (!isFixed) errors.push(`TREE_OCCLUDES_DOOR: ${p.spriteKey} at (${p.x},${p.y}) over ${b.id}`);
      }
    }
  }

  const fenceSet = new Set();
  for (const p of townMeta.props || []) {
    if (p.kind === 'wood_fence' || p.kind === 'stone_wall' || p.kind === 'stone_fence' || String(p.id).startsWith('fence_')) {
      const tx = Math.floor(p.x / TILE);
      const ty = Math.floor((p.y - 4) / TILE);
      if (inBounds(tx, ty)) fenceSet.add(`${tx},${ty}`);
    }
  }
  let fenceOrphans = 0;
  for (const key of fenceSet) {
    const [tx, ty] = key.split(',').map(Number);
    const nb = ORTH_DELTAS.filter(([dx, dy]) => fenceSet.has(`${tx + dx},${ty + dy}`)).length;
    if (nb === 0) fenceOrphans += 1;
  }
  if (!isFixed && fenceOrphans > 0) {
    errors.push(`FENCE_ORPHAN_POSTS: ${fenceOrphans}`);
  }

  // 3. 非地形碰撞体 0 重叠
  const nonTerrainColliders = townMeta.colliders.filter((c) => c.kind !== 'water' && c.kind !== 'cliff');
  let colliderOverlaps = 0;
  for (let i = 0; i < nonTerrainColliders.length; i += 1) {
    for (let j = i + 1; j < nonTerrainColliders.length; j += 1) {
      if (rectIntersects(nonTerrainColliders[i], nonTerrainColliders[j])) {
        colliderOverlaps += 1;
        errors.push(`OVERLAP: ${nonTerrainColliders[i].label} <-> ${nonTerrainColliders[j].label}`);
      }
    }
  }

  // 4. 路灯与独立摆件 0 占道
  let roadObstructions = 0;
  for (const c of nonTerrainColliders) {
    if (c.kind === 'building_base' || c.kind === 'npc' || c.kind === 'tree_trunk') continue;
    const tx = Math.floor((c.x + c.w / 2) / TILE);
    const ty = Math.floor((c.y + c.h / 2) / TILE);
    if (!inBounds(tx, ty)) continue;
    const g = groundLayer[ty * W + tx];
    if (roadGids.has(g) || (bridgeSet.has(ty * W + tx) && !c.allowOnPlaza)) {
      roadObstructions += 1;
      errors.push(`ON_ROAD: ${c.label} (${c.kind}) at (${tx},${ty})`);
    }
    if (plazaGids.has(g) && (c.kind === 'lamp' || c.kind === 'torch' || !c.allowOnPlaza)) {
      roadObstructions += 1;
      errors.push(`ON_PLAZA: ${c.label} (${c.kind}) at (${tx},${ty})`);
    }
  }

  // 5. 村民巡逻折线全程 0 穿墙
  let villagerHits = 0;
  for (const v of townMeta.villagers) {
    if (!v.waypoints || v.waypoints.length < 2) {
      villagerHits += 1;
      errors.push(`VILLAGER_EMPTY: ${v.id}`);
      continue;
    }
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
        const hit = townMeta.colliders.find((c) => rectIntersects(box, c));
        if (hit) {
          villagerHits += 1;
          errors.push(`VILLAGER_HIT: ${v.id} [${a}]->[${b}] hits "${hit.label}"`);
          break;
        }
      }
    }
  }

  // 6. 小鸟严格锁色 + 橘猫睡眠锁帧 + 严禁宝箱 + 主题纯净度
  let wildlifeColorErrors = 0;
  for (const w of townMeta.wildlife) {
    if (w.species === 'bird') {
      const expected = manifest.animals[w.spriteKey]?.colorIdx;
      if (expected !== w.colorIdx) {
        wildlifeColorErrors += 1;
        errors.push(`BIRD_COLOR: ${w.id} expected ${expected}, got ${w.colorIdx}`);
      }
    }
    if (w.species === 'cat_sleep' && w.sleepFrame !== 0) {
      wildlifeColorErrors += 1;
      errors.push(`CAT_FRAME: ${w.id} sleepFrame=${w.sleepFrame}`);
    }
  }
  if (
    townMeta.props.some((p) => String(p.spriteKey).includes('chest')) ||
    townMeta.animProps.some((a) => String(a.animKey).includes('chest') || a.kind === 'chest')
  ) {
    errors.push('FORBIDDEN_CHEST: Chest prop detected');
  }
  if (townMeta.theme === 'pastoral_harvest') {
    const cropCount = townMeta.props.filter((p) => p.kind === 'crop').length;
    if (cropCount < 10 || (townMeta.farmers || []).length < 1) {
      errors.push(`PASTORAL_THEME_EMPTY: crops=${cropCount}, farmers=${(townMeta.farmers || []).length}`);
    }
  } else if (!isFixed && (townMeta.farmers || []).length > 0) {
    errors.push(`NON_PASTORAL_FARMER: theme=${townMeta.theme}`);
  }

  // 7. 出生点、跨章锚点、全部建筑、全部桥梁与矿洞 100% 严格铺装连通验证
  const sp = townMeta.spawn;
  const nav = townMeta.navGrid;
  if (!inBounds(sp.tileX, sp.tileY) || nav[sp.tileY * W + sp.tileX] === 9) {
    errors.push(`SPAWN_BLOCKED: (${sp.tileX},${sp.tileY})`);
  }

  const isStrictPavedTile = (x, y) => {
    if (!inBounds(x, y)) return false;
    const idx = y * W + x;
    if (nav[idx] === 9) return false;
    const g = groundLayer[idx];
    return bridgeSet.has(idx) || roadGids.has(g) || plazaGids.has(g) || (isFixed && dirtGids.has(g));
  };

  const visitedWalk = new Set();
  const visitedPaved = new Set();
  if (inBounds(sp.tileX, sp.tileY) && nav[sp.tileY * W + sp.tileX] !== 9) {
    visitedWalk.add(sp.tileY * W + sp.tileX);
    const qw = [[sp.tileX, sp.tileY]];
    for (let i = 0; i < qw.length; i += 1) {
      const [cx, cy] = qw[i];
      for (const [dx, dy] of ORTH_DELTAS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inBounds(nx, ny)) continue;
        const k = ny * W + nx;
        if (visitedWalk.has(k) || nav[k] === 9) continue;
        visitedWalk.add(k);
        qw.push([nx, ny]);
      }
    }

    if (isStrictPavedTile(sp.tileX, sp.tileY)) {
      visitedPaved.add(sp.tileY * W + sp.tileX);
      const qp = [[sp.tileX, sp.tileY]];
      for (let i = 0; i < qp.length; i += 1) {
        const [cx, cy] = qp[i];
        for (const [dx, dy] of ORTH_DELTAS) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (!inBounds(nx, ny)) continue;
          const k = ny * W + nx;
          if (visitedPaved.has(k) || !isStrictPavedTile(nx, ny)) continue;
          visitedPaved.add(k);
          qp.push([nx, ny]);
        }
      }
    }
  }

  // 检查是否存在脱离主铺装网的孤立铺装或桥梁
  if (!isFixed) {
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (isStrictPavedTile(x, y) && !visitedPaved.has(y * W + x)) {
          errors.push(`DISCONNECTED_PAVED_TILE: (${x},${y})`);
          break;
        }
      }
      if (errors.some((e) => e.startsWith('DISCONNECTED_PAVED_TILE'))) break;
    }
  }

  let unreachableTargets = 0;
  for (const b of townMeta.buildings) {
    const ak = b.anchor.y * W + b.anchor.x;
    if (!visitedWalk.has(ak) || !visitedPaved.has(ak)) {
      unreachableTargets += 1;
      errors.push(`BUILDING_UNPAVED_OR_UNREACHABLE: ${b.id} at (${b.anchor.x},${b.anchor.y})`);
    }
    if (b.core) {
      const backKey = (b.by - 1) * W + b.cx;
      if (!inBounds(b.cx, b.by - 1) || !visitedWalk.has(backKey)) {
        unreachableTargets += 1;
        errors.push(`BEHIND_ROOF_BLOCKED: ${b.id}`);
      }
    }
  }

  const stg = townMeta.stagePoints;
  if (!stg?.entry || !stg?.exit || !stg?.shrine) {
    errors.push('MISSING_STAGE_POINTS');
  } else {
    const stageChecks = [
      ['entry_tile', stg.entry.tileX, stg.entry.tileY],
      ['entry_spawn', stg.entry.spawnX, stg.entry.spawnY],
      ['exit_tile', stg.exit.tileX, stg.exit.tileY],
      ['exit_spawn', stg.exit.spawnX, stg.exit.spawnY],
      ['shrine_interact', stg.shrine.interactX, stg.shrine.interactY],
      ['shrine_spawn', stg.shrine.spawnX, stg.shrine.spawnY],
    ];
    for (const [name, tx, ty] of stageChecks) {
      const k = ty * W + tx;
      if (!inBounds(tx, ty) || !visitedWalk.has(k) || !visitedPaved.has(k)) {
        unreachableTargets += 1;
        errors.push(`STAGE_POINT_UNPAVED: ${name} at (${tx},${ty})`);
      }
    }
  }

  // 桥梁 100% 主铺装网必达 + 双端陆地铺装校验
  for (const br of townMeta.bridges || []) {
    const isPier = Boolean(br.openEast || br.openWest || (br.label && br.label.includes('栈桥')));
    let anyOnMainPaved = false;
    for (let y = br.y0; y <= br.y1; y += 1) {
      for (let x = br.x0; x <= br.x1; x += 1) {
        if (inBounds(x, y) && visitedPaved.has(y * W + x)) anyOnMainPaved = true;
      }
    }
    if (!anyOnMainPaved) {
      unreachableTargets += 1;
      errors.push(`BRIDGE_DISCONNECTED_FROM_PAVED: ${br.id}`);
    }

    if (!isFixed) {
      const style = br.style || br.orientation || ((br.x1 - br.x0) >= (br.y1 - br.y0) ? 'h' : 'v');
      if (isPier) {
        const shoreCells = br.openWest
          ? Array.from({ length: br.y1 - br.y0 + 1 }, (_, i) => [br.x1 + 1, br.y0 + i])
          : Array.from({ length: br.y1 - br.y0 + 1 }, (_, i) => [br.x0 - 1, br.y0 + i]);
        const okShore = shoreCells.every(
          ([cx, cy]) => inBounds(cx, cy) && (roadGids.has(groundLayer[cy * W + cx]) || plazaGids.has(groundLayer[cy * W + cx])) && nav[cy * W + cx] !== 9,
        );
        if (!okShore) {
          errors.push(`PIER_SHORE_UNPAVED: ${br.id}`);
        }
      } else {
        const endA = style === 'h'
          ? Array.from({ length: br.y1 - br.y0 + 1 }, (_, i) => [br.x0 - 1, br.y0 + i])
          : Array.from({ length: br.x1 - br.x0 + 1 }, (_, i) => [br.x0 + i, br.y0 - 1]);
        const endB = style === 'h'
          ? Array.from({ length: br.y1 - br.y0 + 1 }, (_, i) => [br.x1 + 1, br.y0 + i])
          : Array.from({ length: br.x1 - br.x0 + 1 }, (_, i) => [br.x0 + i, br.y1 + 1]);
        for (const [sideName, cells] of [['endA', endA], ['endB', endB]]) {
          const hasPaved = cells.some(([cx, cy]) => inBounds(cx, cy) && (roadGids.has(groundLayer[cy * W + cx]) || plazaGids.has(groundLayer[cy * W + cx])) && nav[cy * W + cx] !== 9);
          const hasWater = cells.some(([cx, cy]) => inBounds(cx, cy) && waterGids.has(groundLayer[cy * W + cx]) && !bridgeSet.has(cy * W + cx));
          const hasBlocked = cells.some(([cx, cy]) => inBounds(cx, cy) && nav[cy * W + cx] === 9 && !waterGids.has(groundLayer[cy * W + cx]));
          if (!hasPaved || hasWater || hasBlocked) {
            errors.push(`BRIDGE_ABUTMENT_DEFECT: ${br.id} ${sideName} (paved=${hasPaved},water=${hasWater},blocked=${hasBlocked})`);
          }
        }

        // V3 逐桥撤桥两岸真实目的地强审计：移除本桥后，两岸必须各自能沿剩余铺装+其余桥抵达 ≥1 个建筑门或章门且铺装格 > 6
        const otherBridges = new Set();
        for (const other of townMeta.bridges || []) {
          if (other === br) continue;
          for (let oy = other.y0; oy <= other.y1; oy += 1) {
            for (let ox = other.x0; ox <= other.x1; ox += 1) {
              if (inBounds(ox, oy)) otherBridges.add(oy * W + ox);
            }
          }
        }
        const selfDeck = new Set();
        for (let sy = br.y0; sy <= br.y1; sy += 1) {
          for (let sx = br.x0; sx <= br.x1; sx += 1) {
            if (inBounds(sx, sy)) selfDeck.add(sy * W + sx);
          }
        }
        const canStepWithoutSelf = (tx, ty) => {
          if (!inBounds(tx, ty)) return false;
          const k = ty * W + tx;
          if (selfDeck.has(k) || nav[k] === 9) return false;
          const g = groundLayer[k];
          return roadGids.has(g) || plazaGids.has(g) || otherBridges.has(k);
        };
        const stopSet = new Set();
        for (const b of townMeta.buildings || []) {
          if (b.anchor && inBounds(b.anchor.x, b.anchor.y)) stopSet.add(b.anchor.y * W + b.anchor.x);
        }
        for (const gk of ['entry', 'exit']) {
          const gp = townMeta.stagePoints?.[gk];
          if (gp && inBounds(gp.tileX, gp.tileY)) stopSet.add(gp.tileY * W + gp.tileX);
        }
        for (const [sideName, cells] of [['endA', endA], ['endB', endB]]) {
          const seen = new Set();
          const q = [];
          for (const [cx, cy] of cells) {
            if (canStepWithoutSelf(cx, cy)) {
              const k = cy * W + cx;
              if (!seen.has(k)) {
                seen.add(k);
                q.push([cx, cy]);
              }
            }
          }
          let stopsReached = 0;
          for (let qi = 0; qi < q.length; qi += 1) {
            const [cx, cy] = q[qi];
            if (stopSet.has(cy * W + cx)) stopsReached += 1;
            for (const [dx, dy] of ORTH_DELTAS) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (!canStepWithoutSelf(nx, ny)) continue;
              const nk = ny * W + nx;
              if (!seen.has(nk)) {
                seen.add(nk);
                q.push([nx, ny]);
              }
            }
          }
          if (stopsReached < 1 || seen.size <= 6) {
            errors.push(`BRIDGE_BLIND_ABUTMENT: ${br.id} ${sideName} (cells=${seen.size},stops=${stopsReached})`);
          }
        }
      }
    }
  }

  // 闭合街区环数校验（动态图至少 ≥ 2 个闭合街区环）
  let enclosedBlocks = 0;
  {
    const nonPavedVis = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const idx = y * W + x;
        if (visitedPaved.has(idx) || nonPavedVis[idx]) continue;
        let touchesBorder = false;
        let size = 0;
        nonPavedVis[idx] = 1;
        const q = [[x, y]];
        for (let i = 0; i < q.length; i += 1) {
          const [cx, cy] = q[i];
          size += 1;
          if (cx === 0 || cy === 0 || cx === W - 1 || cy === H - 1) touchesBorder = true;
          for (const [dx, dy] of ORTH_DELTAS) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (!inBounds(nx, ny)) continue;
            const nk = ny * W + nx;
            if (visitedPaved.has(nk) || nonPavedVis[nk]) continue;
            nonPavedVis[nk] = 1;
            q.push([nx, ny]);
          }
        }
        if (!touchesBorder && size >= 12) enclosedBlocks += 1;
      }
    }
  }
  if (!isFixed && enclosedBlocks < 2) {
    errors.push(`INSUFFICIENT_ROAD_LOOPS: enclosedBlocks=${enclosedBlocks} (< 2)`);
  }

  for (const it of townMeta.interactables) {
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
    if (!ok) {
      unreachableTargets += 1;
      errors.push(`INTERACTABLE_UNREACHABLE: ${it.id}`);
    }
    if (!isFixed && it.id === 'cascade_mine_mouth') {
      if (!visitedPaved.has(it.tileY * W + it.tileX)) {
        errors.push(`MINE_MOUTH_UNPAVED: (${it.tileX},${it.tileY})`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    metrics: {
      width: W,
      height: H,
      reachableTiles: visitedWalk.size,
      pavedTiles: visitedPaved.size,
      coreBuildings: townMeta.buildings.filter((b) => b.core).length,
      cottageBuildings: cottages.length,
      totalBuildings: townMeta.buildings.length,
      bridges: (townMeta.bridges || []).length,
      enclosedBlocks,
      treeOccludesDoorCount,
      fenceOrphans,
      colliders: townMeta.colliders.length,
      colliderOverlaps,
      roadObstructions,
      buildingEnvHits,
      villagerHits,
      wildlifeColorErrors,
      unreachableTargets,
    },
  };
}

/**
 * 内部单次确定性构造尝试
 */
function buildSingleAttempt(opts, manifest, attemptSeed) {
  const {
    chapterIndex = 2,
    chapterTitle = '',
    theme: rawTheme = 'spring_academy',
    scaleMode = 'auto',
    seed = 'CH2-DEFAULT',
  } = opts;

  const themeSpec = THEME_MAP[rawTheme] || THEME_LIST[0];
  const theme = themeSpec.id;
  const trimmedTitle = typeof chapterTitle === 'string' ? chapterTitle.trim() : '';
  const topic = {
    chapter: chapterIndex,
    title: trimmedTitle || `第 ${chapterIndex} 章课程任务`,
    summary: '按顺序完成本章必读资料、课堂练习与章节测验。',
  };
  const rand = mulberry32(attemptSeed);
  const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  // =========================================================================
  // 1. 决定可变尺幅 (W, H)、水乡子模式与中央广场坐标
  // =========================================================================
  const resolvedScaleBucket =
    scaleMode === 'compact' || scaleMode === 'standard' || scaleMode === 'expansive'
      ? scaleMode
      : pick(['compact', 'standard', 'standard', 'expansive']);
  const [W, H] = pick(SCALE_POOLS[resolvedScaleBucket]);

  const S = manifest.tileset.single;
  const B = manifest.tileset.blob;
  const gid = (idx) => idx + 1;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

  const grid = makeGrid(W, H, MAT.GRASS);
  const detailLayer = new Array(W * H).fill(0);
  const decoration = new Array(W * H).fill(0);

  const hasNorthCliff = theme === 'cascade_foothills';
  const northSafeY = hasNorthCliff ? 9 : 4;
  const waterSubMode =
    theme === 'water_boardwalk'
      ? (H <= 38 ? (rand() < 0.5 ? 'archipelago' : 'grand_canal') : (rand() < 0.54 ? 'archipelago' : 'canals'))
      : 'pond';

  const prx =
    theme === 'starlit_woods'
      ? (W >= 62 ? 4 : 3)
      : W >= 62 ? 5 : W >= 52 ? 4 : 3;
  const pry =
    theme === 'spring_academy'
      ? (H >= 42 ? 3 : 2)
      : H >= 46 ? 3 : 2;

  const starlitEastGlade = rand() < 0.5;
  let pcx = clamp(Math.round(W * 0.5) + randInt(-1, 1), 17, W - 18);
  let pcy;
  if (theme === 'water_boardwalk' && waterSubMode === 'canals') {
    pcy = clamp(Math.round(H * 0.42) + randInt(-1, 1), 13, H - 19);
  } else if (theme === 'water_boardwalk' && waterSubMode === 'grand_canal') {
    pcx = clamp(Math.round(W * 0.56) + randInt(-1, 1), 21, W - 15);
    pcy = clamp(Math.round(H * 0.50) + randInt(-1, 1), 14, H - 13);
  } else if (theme === 'water_boardwalk' && waterSubMode === 'archipelago') {
    pcy = clamp(Math.round(H * 0.50) + randInt(-1, 0), 15, H - 16);
  } else if (hasNorthCliff) {
    pcy = clamp(Math.round(H * 0.57) + randInt(-1, 1), 19, H - 13);
  } else if (theme === 'spring_academy') {
    pcx = clamp(Math.round(W * 0.50) + randInt(-1, 1), 17, W - 18);
    pcy = clamp(Math.round(H * 0.39) + randInt(-1, 1), 12, H - 18);
  } else if (theme === 'starlit_woods') {
    pcx = clamp(Math.round(W * (starlitEastGlade ? 0.60 : 0.40)) + randInt(-1, 1), 16, W - 17);
    pcy = clamp(Math.round(H * (rand() < 0.5 ? 0.42 : 0.58)), 14, H - 14);
  } else if (theme === 'pastoral_harvest') {
    pcx = clamp(Math.round(W * (rand() < 0.5 ? 0.45 : 0.55)) + randInt(-1, 1), 17, W - 18);
    pcy = clamp(Math.round(H * 0.49) + randInt(-2, 2), 14, H - 14);
  } else {
    pcy = clamp(Math.round(H * 0.50) + randInt(-2, 2), 14, H - 13);
  }

  const plazaBox = { x0: pcx - prx, y0: pcy - pry, x1: pcx + prx, y1: pcy + pry };

  // 预约保护集合
  const buildingEnvSet = new Set(); // 建筑视觉包络严格锁死 GRASS
  const buildingHaloSet = new Set(); // 建筑屋侧屋后 1 格缓冲环锁死 GRASS
  const buildingApronSet = new Set(); // 建筑门前铺装坪
  const noTreeSet = new Set(); // 门窗视野与桥口绝对禁树区
  const cliffBlockedCells = new Set();
  const bridgeTiles = new Set();
  const bridgeClearSet = new Set(); // 桥体及桥头引道外延保护区
  const farmCells = new Set();
  const fenceReserveSet = new Set(); // 农田围栏预留环（禁止道路冲断）
  const gateCorridorCells = new Set();
  const plazaCollarSet = new Set(); // 广场四角草岸护圈（引导道路仅从四向正中开口正交汇入广场）

  const fillGrid = (x0, y0, x1, y1, mat) => {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y += 1) {
      for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x += 1) {
        grid[y][x] = mat;
      }
    }
  };

  // 塑造端正大气的核心石砌广场，并在四角加设草岸护圈使所有道路严格正交接入广场四门
  fillGrid(plazaBox.x0, plazaBox.y0, plazaBox.x1, plazaBox.y1, MAT.PLAZA);
  if (theme === 'spring_academy') {
    fillGrid(plazaBox.x0, plazaBox.y0 - 1, plazaBox.x1, plazaBox.y1 + 1, MAT.PLAZA);
  } else if (waterSubMode !== 'archipelago' && theme !== 'starlit_woods' && prx >= 4 && pry >= 2) {
    fillGrid(plazaBox.x0, plazaBox.y0 - 1, plazaBox.x1, plazaBox.y1 + 1, MAT.PLAZA);
  }
  const plazaOuterY0 =
    theme === 'spring_academy' || (waterSubMode !== 'archipelago' && theme !== 'starlit_woods' && prx >= 4 && pry >= 2)
      ? plazaBox.y0 - 1
      : plazaBox.y0;
  const plazaOuterY1 =
    theme === 'spring_academy' || (waterSubMode !== 'archipelago' && theme !== 'starlit_woods' && prx >= 4 && pry >= 2)
      ? plazaBox.y1 + 1
      : plazaBox.y1;

  if (waterSubMode !== 'archipelago') {
    for (let y = plazaOuterY0 - 1; y <= plazaOuterY1 + 1; y += 1) {
      for (let x = plazaBox.x0 - 1; x <= plazaBox.x1 + 1; x += 1) {
        if (!inBounds(x, y) || grid[y][x] === MAT.PLAZA) continue;
        const isNorthMouth = y === plazaOuterY0 - 1 && Math.abs(x - pcx) <= 1;
        const isSouthMouth = y === plazaOuterY1 + 1 && Math.abs(x - pcx) <= 1;
        const isWestMouth = x === plazaBox.x0 - 1 && Math.abs(y - pcy) <= 1;
        const isEastMouth = x === plazaBox.x1 + 1 && Math.abs(y - pcy) <= 1;
        if (!isNorthMouth && !isSouthMouth && !isWestMouth && !isEastMouth) {
          plazaCollarSet.add(y * W + x);
        }
      }
    }
  }

  // =========================================================================
  // 2. 跨章核心锚点（Entry / Exit / Teleport Shrine）
  // =========================================================================
  const entryEdge = hasNorthCliff || waterSubMode === 'archipelago'
    ? 'south'
    : (rand() < 0.72 ? 'south' : 'west');
  let entry;
  if (entryEdge === 'south') {
    const gx = clamp(pcx + randInt(-3, 3), 12, W - 13);
    entry = {
      id: 'chapter_entry',
      edge: 'south',
      tileX: gx,
      tileY: H - 2,
      spawnX: gx,
      spawnY: H - 5,
      direction: 'up',
    };
    for (let y = H - 6; y < H; y += 1) {
      for (let x = gx - 1; x <= gx + 1; x += 1) {
        grid[y][x] = MAT.ROAD;
        gateCorridorCells.add(y * W + x);
      }
    }
  } else {
    const maxWestY = waterSubMode === 'canals' ? plazaBox.y1 : H - 9;
    const gy = clamp(pcy + randInt(-3, 2), northSafeY + 5, Math.max(northSafeY + 5, maxWestY));
    entry = {
      id: 'chapter_entry',
      edge: 'west',
      tileX: 1,
      tileY: gy,
      spawnX: 4,
      spawnY: gy,
      direction: 'right',
    };
    for (let y = gy - 1; y <= gy + 1; y += 1) {
      for (let x = 0; x <= 5; x += 1) {
        grid[y][x] = MAT.ROAD;
        gateCorridorCells.add(y * W + x);
      }
    }
  }

  const exitEdge = !hasNorthCliff && waterSubMode !== 'archipelago' && rand() < 0.22 ? 'north' : 'east';
  let exit;
  if (exitEdge === 'east') {
    const maxEastY = waterSubMode === 'canals' ? plazaBox.y1 : H - 10;
    const ey = clamp(pcy + randInt(-4, 3), northSafeY + 5, Math.max(northSafeY + 5, maxEastY));
    exit = {
      id: 'chapter_exit',
      edge: 'east',
      tileX: W - 2,
      tileY: ey,
      spawnX: W - 5,
      spawnY: ey,
      direction: 'left',
    };
    for (let y = ey - 1; y <= ey + 1; y += 1) {
      for (let x = W - 6; x < W; x += 1) {
        grid[y][x] = MAT.ROAD;
        gateCorridorCells.add(y * W + x);
      }
    }
  } else {
    const ex = clamp(pcx + randInt(-4, 4), 13, W - 14);
    exit = {
      id: 'chapter_exit',
      edge: 'north',
      tileX: ex,
      tileY: 1,
      spawnX: ex,
      spawnY: 4,
      direction: 'down',
    };
    for (let y = 0; y <= 5; y += 1) {
      for (let x = ex - 1; x <= ex + 1; x += 1) {
        grid[y][x] = MAT.ROAD;
        gateCorridorCells.add(y * W + x);
      }
    }
  }

  const shrineX = plazaBox.x1 - 1;
  const shrineY = plazaBox.y0 + 1;
  const shrine = {
    id: 'teleport_shrine',
    tileX: shrineX,
    tileY: shrineY,
    interactX: shrineX,
    interactY: shrineY + 1,
    spawnX: shrineX,
    spawnY: Math.min(plazaBox.y1, shrineY + 2),
    direction: 'up',
  };
  const SPAWN = { tileX: entry.spawnX, tileY: entry.spawnY, direction: entry.direction };

  // =========================================================================
  // 3. 主题标志性地貌雕刻 + 标准跨水桥与观景栈桥（100% 桥头 2×2 陆地铺装引道）
  // =========================================================================
  const bridges = [];
  const waterfallColumns = [];
  let mineOrigin = null;

  const isProtectedFromWater = (x, y, allowNearPlaza = false) => {
    if (x <= 2 || x >= W - 3 || y <= 2 || y >= H - 3) return true;
    if (gateCorridorCells.has(y * W + x)) return true;
    for (const [dx, dy] of ORTH_DELTAS) {
      if (gateCorridorCells.has((y + dy) * W + (x + dx))) return true;
    }
    const pad = allowNearPlaza ? 1 : 2;
    if (x >= plazaBox.x0 - pad && x <= plazaBox.x1 + pad && y >= plazaOuterY0 - pad && y <= plazaOuterY1 + pad) {
      return true;
    }
    return false;
  };

  const stampOrganicWater = (cx, cy, rx, ry, mat, wobSeed = 3, wob = 0.14) => {
    for (let y = Math.max(3, Math.floor(cy - ry - 2)); y <= Math.min(H - 4, Math.ceil(cy + ry + 2)); y += 1) {
      for (let x = Math.max(3, Math.floor(cx - rx - 2)); x <= Math.min(W - 4, Math.ceil(cx + rx + 2)); x += 1) {
        if (isProtectedFromWater(x, y)) continue;
        const ang = Math.atan2(y - cy, x - cx);
        const k = 1 + Math.sin(ang * 3 + wobSeed) * wob * 0.6 + Math.cos(ang * 5 - wobSeed * 1.2) * wob * 0.4;
        if (((x - cx) / (rx * k)) ** 2 + ((y - cy) / (ry * k)) ** 2 <= 1) {
          grid[y][x] = mat;
        }
      }
    }
  };

  const isTooCloseToExistingBridge = (x0, y0, x1, y1, minGap = 3) =>
    bridges.some(
      (b) => !(x1 + minGap < b.x0 || x0 - minGap > b.x1 || y1 + minGap < b.y0 || y0 - minGap > b.y1),
    );

  const paintBridgeDeck = (br) => {
    const isVert = br.orientation === 'v';
    const isStone = br.material === 'stone';
    for (let y = br.y0; y <= br.y1; y += 1) {
      for (let x = br.x0; x <= br.x1; x += 1) {
        if (!inBounds(x, y)) continue;
        bridgeTiles.add(y * W + x);
        if (!isVert) {
          const idx = isStone
            ? (x === br.x0 ? S.plank_stone_l : x === br.x1 ? S.plank_stone_r : S.plank_stone_m)
            : (x === br.x0 ? S.plank_h_l : x === br.x1 ? S.plank_h_r : S.plank_h_m);
          detailLayer[y * W + x] = gid(idx);
        } else {
          // 纵向桥统一使用纵向木板与桥头踏步砖（杜绝横纹石砖竖铺造成梯子横切纹）
          const idx = (y === br.y0 || y === br.y1) ? S.plank_steps : S.plank_v;
          detailLayer[y * W + x] = gid(idx);
        }
      }
    }
  };

  const markBridgeProtection = (x0, y0, x1, y1) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (!inBounds(x, y)) continue;
        bridgeClearSet.add(y * W + x);
        noTreeSet.add(y * W + x);
      }
    }
  };

  /** 注册标准直跨桥：桥板 100% 架设于真实水体之上（0% 干地草缝），两端紧贴河岸齐平铺设 2×2 石板引道 */
  const registerCrossingBridge = (br, waterMat = MAT.WATER) => {
    if (isTooCloseToExistingBridge(br.x0, br.y0, br.x1, br.y1, 3)) return false;
    if (br.orientation === 'h') {
      if (br.x0 - 2 < 2 || br.x1 + 2 > W - 3 || br.y0 < 3 || br.y1 > H - 4) return false;
      for (let y = br.y0; y <= br.y1; y += 1) {
        for (let x = br.x0; x <= br.x1; x += 1) {
          grid[y][x] = waterMat;
        }
        for (const ax of [br.x0 - 2, br.x0 - 1, br.x1 + 1, br.x1 + 2]) {
          if (grid[y][ax] !== MAT.PLAZA) grid[y][ax] = MAT.ROAD;
        }
      }
      for (const ny of [br.y0 - 1, br.y1 + 1]) {
        if (!inBounds(br.x0, ny)) continue;
        for (let x = br.x0; x <= br.x1; x += 1) {
          if (!isProtectedFromWater(x, ny, true)) grid[ny][x] = waterMat;
        }
        for (const ax of [br.x0 - 2, br.x0 - 1, br.x1 + 1, br.x1 + 2]) {
          if (inBounds(ax, ny) && isWaterTileMat(grid[ny][ax]) && !bridgeTiles.has(ny * W + ax)) {
            grid[ny][ax] = MAT.GRASS;
          }
        }
      }
      br.endA = { x: br.x0 - 1, y: br.y0 };
      br.endB = { x: br.x1 + 1, y: br.y0 };
      markBridgeProtection(br.x0 - 3, br.y0 - 1, br.x1 + 3, br.y1 + 1);
    } else {
      if (br.y0 - 2 < 2 || br.y1 + 2 > H - 3 || br.x0 < 3 || br.x1 > W - 4) return false;
      for (let x = br.x0; x <= br.x1; x += 1) {
        for (let y = br.y0; y <= br.y1; y += 1) {
          grid[y][x] = waterMat;
        }
        for (const ay of [br.y0 - 2, br.y0 - 1, br.y1 + 1, br.y1 + 2]) {
          if (grid[ay][x] !== MAT.PLAZA) grid[ay][x] = MAT.ROAD;
        }
      }
      for (const nx of [br.x0 - 1, br.x1 + 1]) {
        if (!inBounds(nx, br.y0)) continue;
        for (let y = br.y0; y <= br.y1; y += 1) {
          if (!isProtectedFromWater(nx, y, true)) grid[y][nx] = waterMat;
        }
        for (const ay of [br.y0 - 2, br.y0 - 1, br.y1 + 1, br.y1 + 2]) {
          if (inBounds(nx, ay) && isWaterTileMat(grid[ay][nx]) && !bridgeTiles.has(ay * W + nx)) {
            grid[ay][nx] = MAT.GRASS;
          }
        }
      }
      br.endA = { x: br.x0, y: br.y0 - 1 };
      br.endB = { x: br.x0, y: br.y1 + 1 };
      markBridgeProtection(br.x0 - 1, br.y0 - 3, br.x1 + 1, br.y1 + 3);
    }
    bridges.push(br);
    paintBridgeDeck(br);
    return true;
  };

  /** 注册临水观景栈桥：栈桥木板 100% 悬挑于真实水体之上，岸口齐平铺设 2×2 石板引道 */
  const registerViewingPier = (br, waterMat = MAT.WATER) => {
    if (isTooCloseToExistingBridge(br.x0, br.y0, br.x1, br.y1, 4)) return false;
    if (br.x0 < 4 || br.x1 > W - 5 || br.y0 < 5 || br.y1 > H - 6) return false;
    if (br.openWest) {
      if (br.x1 + 2 > W - 3) return false;
      for (let y = br.y0; y <= br.y1; y += 1) {
        for (let x = br.x0; x <= br.x1; x += 1) grid[y][x] = waterMat;
        if (inBounds(br.x0 - 1, y) && !isProtectedFromWater(br.x0 - 1, y, true)) grid[y][br.x0 - 1] = waterMat;
        for (const ax of [br.x1 + 1, br.x1 + 2]) {
          if (grid[y][ax] !== MAT.PLAZA) grid[y][ax] = MAT.ROAD;
        }
      }
      for (const ny of [br.y0 - 1, br.y1 + 1]) {
        for (let x = br.x0; x <= br.x1; x += 1) {
          if (inBounds(x, ny) && !isProtectedFromWater(x, ny, true)) grid[ny][x] = waterMat;
        }
        for (const ax of [br.x1 + 1, br.x1 + 2]) {
          if (inBounds(ax, ny) && isWaterTileMat(grid[ny][ax])) grid[ny][ax] = MAT.GRASS;
        }
      }
      br.shoreAnchor = { x: br.x1 + 1, y: br.y0 };
      br.tipTile = { x: br.x0, y: br.y0 };
      markBridgeProtection(br.x0 - 1, br.y0 - 1, br.x1 + 3, br.y1 + 1);
    } else {
      if (br.x0 - 2 < 2) return false;
      for (let y = br.y0; y <= br.y1; y += 1) {
        for (let x = br.x0; x <= br.x1; x += 1) grid[y][x] = waterMat;
        if (inBounds(br.x1 + 1, y) && !isProtectedFromWater(br.x1 + 1, y, true)) grid[y][br.x1 + 1] = waterMat;
        for (const ax of [br.x0 - 2, br.x0 - 1]) {
          if (grid[y][ax] !== MAT.PLAZA) grid[y][ax] = MAT.ROAD;
        }
      }
      for (const ny of [br.y0 - 1, br.y1 + 1]) {
        for (let x = br.x0; x <= br.x1; x += 1) {
          if (inBounds(x, ny) && !isProtectedFromWater(x, ny, true)) grid[ny][x] = waterMat;
        }
        for (const ax of [br.x0 - 2, br.x0 - 1]) {
          if (inBounds(ax, ny) && isWaterTileMat(grid[ny][ax])) grid[ny][ax] = MAT.GRASS;
        }
      }
      br.shoreAnchor = { x: br.x0 - 1, y: br.y0 };
      br.tipTile = { x: br.x1, y: br.y0 };
      markBridgeProtection(br.x0 - 3, br.y0 - 1, br.x1 + 1, br.y1 + 1);
    }
    bridges.push(br);
    paintBridgeDeck(br);
    return true;
  };

  if (theme === 'cascade_foothills') {
    // 北侧阶梯折线起伏悬崖 + 崖顶可读高山源头泉潭（告别一整条死板直尺崖肩）
    const cLeft = 3;
    const cRight = W - 4;
    const fxMain = clamp(Math.round(W * 0.27) + randInt(-1, 1), cLeft + 6, Math.max(cLeft + 7, plazaBox.x0 - 6));
    waterfallColumns.push(fxMain);
    if (W >= 64 && fxMain + 9 <= plazaBox.x0 - 4) {
      waterfallColumns.push(fxMain + 8);
    }
    const chuteSet = new Set();
    for (const fx of waterfallColumns) {
      chuteSet.add(fx);
      chuteSet.add(fx + 1);
    }

    // 计算每列山崖唇口行号 cliffEdgeY(x) ∈ {3, 4, 5}：瀑口峡槽固定为 5（上方留出 4 行高山台地蓄泉），两侧呈阶梯折线起伏
    const cliffEdgeYArr = new Int8Array(W).fill(4);
    const stepPhase = attemptSeed % 5;
    for (let x = cLeft; x <= cRight; x += 1) {
      let ey = 4;
      const seg = Math.floor((x - cLeft + stepPhase * 2) / 7);
      if (seg % 3 === 0) ey = 3;
      else if (seg % 3 === 1) ey = 5;
      else ey = 4;
      if (x >= cRight - 11) ey = 4; // 东段矿洞湾保持规整岩壁以嵌入寒翠矿洞
      for (const fx of waterfallColumns) {
        if (x >= fx - 2 && x <= fx + 3) ey = 5;
      }
      cliffEdgeYArr[x] = ey;
    }

    // 崖顶高山源头泉潭（直接汇入每一道瀑布唇口 y=5，并向北延伸连通山涧上源）
    const headwaterCells = new Set();
    for (const fx of waterfallColumns) {
      for (let y = 1; y <= 4; y += 1) {
        const spanL = y >= 2 && y <= 3 ? fx - 2 : fx - 1;
        const spanR = y >= 2 && y <= 3 ? fx + 3 : fx + 2;
        for (let x = spanL; x <= spanR; x += 1) {
          if (inBounds(x, y) && x > cLeft && x < cRight) {
            grid[y][x] = MAT.POOL;
            headwaterCells.add(y * W + x);
            noTreeSet.add(y * W + x);
          }
        }
      }
      // 北缘源头细溪汇入泉潭
      for (const sx of [fx, fx + 1]) {
        if (inBounds(sx, 0)) {
          grid[0][sx] = MAT.POOL;
          headwaterCells.add(sx);
          noTreeSet.add(sx);
        }
      }
    }

    for (let x = cLeft; x <= cRight; x += 1) {
      const ey = cliffEdgeYArr[x];
      const isOuterL = x === cLeft;
      const isOuterR = x === cRight;
      const isChute = chuteSet.has(x);
      if (!isChute) {
        const leftLower = x > cLeft && cliffEdgeYArr[x - 1] < ey;
        const rightLower = x < cRight && cliffEdgeYArr[x + 1] < ey;
        const useL = isOuterL || chuteSet.has(x - 1) || leftLower;
        const useR = isOuterR || chuteSet.has(x + 1) || rightLower;
        detailLayer[ey * W + x] = gid(useL ? S.cliff_edge_l : useR ? S.cliff_edge_r : S.cliff_edge_c);
        detailLayer[(ey + 1) * W + x] = gid(useL ? S.cliff_face_u_l : useR ? S.cliff_face_u_r : S.cliff_face_u_c);
        detailLayer[(ey + 2) * W + x] = gid(useL ? S.cliff_face_b_l : useR ? S.cliff_face_b_r : S.cliff_face_b_c);
      }
      for (let y = 0; y <= ey + 2; y += 1) {
        if (!headwaterCells.has(y * W + x)) {
          cliffBlockedCells.add(y * W + x);
        }
      }
    }

    // 飞瀑下方深潭与蜿蜒山溪 100% 拓扑连通成一条自然溪流
    for (let i = 0; i < waterfallColumns.length; i += 1) {
      const fx = waterfallColumns[i];
      for (let y = 8; y <= 11; y += 1) {
        for (let x = fx - 1; x <= fx + 2; x += 1) {
          if (!isProtectedFromWater(x, y)) grid[y][x] = MAT.POOL;
        }
      }
      stampOrganicWater(fx + 0.5, 9.8, 3.1, 2.0, MAT.POOL, i + 4, 0.12);
    }
    if (waterfallColumns.length >= 2) {
      for (let x = waterfallColumns[0]; x <= waterfallColumns[1] + 1; x += 1) {
        for (let y = 8; y <= 11; y += 1) {
          if (!isProtectedFromWater(x, y)) grid[y][x] = MAT.POOL;
        }
      }
    }

    // 从主飞瀑深潭 (fxMain, y=10) 连续蜿蜒南流至西南山涧浅潭，绝不脱节或裁成直尺沟（南端留足绕潭山径净空）
    const streamEndY = clamp(pcy + 5, pcy + 2, H - 10);
    const maxStreamX = plazaBox.x0 - 5;
    let curX = clamp(fxMain, 7, maxStreamX - 2);
    const streamTrack = new Map();
    const phase = (attemptSeed % 13) * 0.45;
    for (let y = 10; y <= streamEndY; y += 1) {
      const targetX = clamp(
        fxMain + Math.round(Math.sin((y - 10) * 0.34 + phase) * 2.4 + Math.cos((y - 10) * 0.17) * 1.1),
        7,
        maxStreamX - 2,
      );
      if (targetX > curX) curX += 1;
      else if (targetX < curX) curX -= 1;
      const w = (y + attemptSeed) % 3 === 0 ? 3 : 2;
      streamTrack.set(y, curX);
      for (let dx = -1; dx < w - 1; dx += 1) {
        const sx = clamp(curX + dx, 6, maxStreamX);
        if (!isProtectedFromWater(sx, y)) grid[y][sx] = MAT.POOL;
      }
    }
    stampOrganicWater(curX + 0.5, streamEndY + 0.5, 3.2, 2.2, MAT.POOL, 9, 0.12);

    const brY = clamp(Math.round((13 + streamEndY) / 2), 13, streamEndY - 3);
    const brCenter = streamTrack.get(brY) ?? curX;
    const waterW = W >= 54 ? 4 : 3;
    const brX0 = clamp(brCenter - 1, 6, maxStreamX - waterW);
    for (const ny of [brY - 1, brY + 2]) {
      for (let x = brX0; x <= brX0 + waterW - 1; x += 1) {
        if (inBounds(x, ny) && !isProtectedFromWater(x, ny)) grid[ny][x] = MAT.POOL;
      }
    }
    registerCrossingBridge(
      {
        id: 'bridge_cascade_main',
        x0: brX0,
        y0: brY,
        x1: brX0 + waterW - 1,
        y1: brY + 1,
        orientation: 'h',
        material: rand() < 0.5 ? 'stone' : 'wood',
        style: 'h',
        openEast: false,
        label: '听瀑山涧桥',
      },
      MAT.POOL,
    );

    // 悬崖东侧脚下放置晶石矿洞，并直接铺好门前 3×2 石板引道坪
    const minMineX = Math.max(cLeft + 4, plazaBox.x1 + 1);
    for (let mx = cRight - 6; mx >= minMineX; mx -= 1) {
      let clear = true;
      for (let dy = 0; dy <= 4 && clear; dy += 1) {
        for (let dx = -1; dx <= 3 && clear; dx += 1) {
          const tx = mx + dx;
          const ty = 7 + dy;
          if (!inBounds(tx, ty) || grid[ty][tx] !== MAT.GRASS || chuteSet.has(tx) || bridgeClearSet.has(ty * W + tx)) {
            clear = false;
          }
        }
      }
      if (clear) {
        mineOrigin = { x: mx, y: 7, roadAnchor: { x: mx + 1, y: 10 } };
        const mineLayout = [
          ['rock_mound_tl', 0, 0, true], ['rock_mound_tc', 1, 0, true], ['rock_mound_tr', 2, 0, true],
          ['rock_mound_ml', 0, 1, true], ['rock_mound_mc', 1, 1, true], ['rock_mound_mr', 2, 1, true],
          ['rock_mound_bl', 0, 2, true], ['rock_cave_mouth', 1, 2, false], ['rock_mound_br', 2, 2, true],
        ];
        for (const [mkey, dx, dy, solid] of mineLayout) {
          const tx = mineOrigin.x + dx;
          const ty = mineOrigin.y + dy;
          decoration[ty * W + tx] = gid(S[mkey]);
          if (solid) cliffBlockedCells.add(ty * W + tx);
        }
        fillGrid(mineOrigin.x, mineOrigin.y + 3, mineOrigin.x + 2, mineOrigin.y + 4, MAT.ROAD);
        for (let y = mineOrigin.y; y <= mineOrigin.y + 5; y += 1) {
          for (let x = mineOrigin.x - 1; x <= mineOrigin.x + 3; x += 1) {
            if (inBounds(x, y)) noTreeSet.add(y * W + x);
          }
        }
        break;
      }
    }
  } else if (theme === 'water_boardwalk') {
    if (waterSubMode === 'archipelago') {
      // 广场外留 1 格草岸后开挖 3~4 格宽真实环岛护城河，并在四座桥头内端直接用广场暖石外探齐岸承接
      const islandX0 = plazaBox.x0 - 1;
      const islandX1 = plazaBox.x1 + 1;
      const islandY0 = plazaBox.y0 - 1;
      const islandY1 = plazaBox.y1 + 1;
      const moatWX = W >= 52 ? 4 : 3;
      const moatWY = H >= 42 ? 4 : 3;
      const moatOuterX0 = islandX0 - moatWX;
      const moatOuterX1 = islandX1 + moatWX;
      const moatOuterY0 = islandY0 - moatWY;
      const moatOuterY1 = islandY1 + moatWY;

      for (let y = moatOuterY0; y <= moatOuterY1; y += 1) {
        for (let x = moatOuterX0; x <= moatOuterX1; x += 1) {
          if (!inBounds(x, y) || isProtectedFromWater(x, y, true)) continue;
          const insideIsland = x >= islandX0 && x <= islandX1 && y >= islandY0 && y <= islandY1;
          const isExtremeOuterCorner =
            (x === moatOuterX0 || x === moatOuterX1) && (y === moatOuterY0 || y === moatOuterY1);
          if (!insideIsland && !isExtremeOuterCorner) {
            grid[y][x] = MAT.WATER;
          }
        }
      }

      // 岛内四座桥台直接外延为 MAT.PLAZA，使桥面一端零草缝接入广场暖石、外端零草缝接入石板街
      fillGrid(pcx - 1, islandY0, pcx, plazaBox.y0, MAT.PLAZA);
      fillGrid(pcx, plazaBox.y1, pcx + 1, islandY1, MAT.PLAZA);
      fillGrid(islandX0, pcy - 1, plazaBox.x0, pcy, MAT.PLAZA);
      fillGrid(plazaBox.x1, pcy, islandX1, pcy + 1, MAT.PLAZA);

      registerCrossingBridge(
        {
          id: 'bridge_north_v',
          x0: pcx - 1,
          y0: moatOuterY0,
          x1: pcx,
          y1: islandY0 - 1,
          orientation: 'v',
          material: 'stone',
          style: 'v',
          label: '北屿石拱桥',
        },
        MAT.WATER,
      );
      registerCrossingBridge(
        {
          id: 'bridge_south_v',
          x0: pcx,
          y0: islandY1 + 1,
          x1: pcx + 1,
          y1: moatOuterY1,
          orientation: 'v',
          material: 'wood',
          style: 'v',
          label: '南浦木平桥',
        },
        MAT.WATER,
      );
      registerCrossingBridge(
        {
          id: 'bridge_west_h',
          x0: moatOuterX0,
          y0: pcy - 1,
          x1: islandX0 - 1,
          y1: pcy,
          orientation: 'h',
          material: 'wood',
          style: 'h',
          label: '西汀廊木桥',
        },
        MAT.WATER,
      );
      registerCrossingBridge(
        {
          id: 'bridge_east_h',
          x0: islandX1 + 1,
          y0: pcy,
          x1: moatOuterX1,
          y1: pcy + 1,
          orientation: 'h',
          material: 'stone',
          style: 'h',
          label: '东澜青石桥',
        },
        MAT.WATER,
      );

      // 东南镜湖湾 + 观景木栈桥（桥板全落湖水，岸端齐平 2×2 引道）
      const lakeCx = W - (W <= 48 ? 8 : 9);
      const lakeCy = H - (H <= 38 ? 7 : 8);
      stampOrganicWater(lakeCx, lakeCy, W <= 48 ? 4.0 : 4.8, H <= 38 ? 2.8 : 3.4, MAT.WATER, 7, 0.12);
      const pierY = clamp(lakeCy, Math.max(pcy + 5, moatOuterY1 + 2), H - 6);
      const pierX0 = clamp(lakeCx - 2, 12, W - 9);
      registerViewingPier(
        {
          id: 'pier_scenic',
          x0: pierX0,
          y0: pierY,
          x1: pierX0 + 3,
          y1: pierY + 1,
          orientation: 'h',
          material: 'wood',
          style: 'h',
          openEast: true,
          label: '凌波观景栈桥',
        },
        MAT.WATER,
      );
    } else if (waterSubMode === 'grand_canal') {
      // 紧凑尺幅专属：蜿蜒贯通大运河 + 南北源尾莲湾与外景水脉收口 + 双跨水桥环线 + 东南镜湖栈桥
      const vRiverX = clamp(plazaBox.x0 - 6, 12, W - 22);
      const canalXAt = (y) => clamp(vRiverX + Math.round(Math.sin(y * 0.24) * 1.0), 10, plazaBox.x0 - 4);
      for (let y = 4; y <= H - 5; y += 1) {
        const rx = canalXAt(y);
        for (let dx = 0; dx <= 2; dx += 1) {
          if (!isProtectedFromWater(rx + dx, y)) grid[y][rx + dx] = MAT.WATER;
        }
      }
      const northRx = canalXAt(4);
      stampOrganicWater(northRx + 1.2, 5.4, 3.3, 2.2, MAT.WATER, 4, 0.16);
      const northGateClear = exit.edge !== 'north' || Math.abs(northRx + 1 - exit.tileX) >= 7;
      if (northGateClear) {
        for (let y = 0; y <= 4; y += 1) {
          for (let dx = 0; dx <= 2; dx += 1) {
            const wx = clamp(northRx + dx, 8, W - 9);
            if (!gateCorridorCells.has(y * W + wx)) grid[y][wx] = MAT.WATER;
          }
        }
      }
      const southRx = canalXAt(H - 5);
      stampOrganicWater(southRx + 1.2, H - 5.6, 3.4, 2.2, MAT.WATER, 8, 0.16);
      const southGateClear = entry.edge !== 'south' || Math.abs(southRx + 1 - entry.tileX) >= 7;
      if (southGateClear) {
        for (let y = H - 5; y < H; y += 1) {
          for (let dx = 0; dx <= 2; dx += 1) {
            const wx = clamp(southRx + dx, 8, W - 9);
            if (!gateCorridorCells.has(y * W + wx)) grid[y][wx] = MAT.WATER;
          }
        }
      }
      for (const [idx, byRaw, mat, name] of [
        [0, clamp(pcy - 6, 8, pcy - 4), 'stone', '书院青石桥'],
        [1, clamp(pcy + 5, pcy + 3, H - 10), 'wood', '花津木虹桥'],
      ]) {
        const rx = clamp(canalXAt(byRaw), 9, plazaBox.x0 - 5);
        registerCrossingBridge(
          {
            id: `bridge_canal_h_${idx}`,
            x0: rx,
            y0: byRaw,
            x1: rx + 2,
            y1: byRaw + 1,
            orientation: 'h',
            material: mat,
            style: 'h',
            label: name,
          },
          MAT.WATER,
        );
      }
      const lakeCx = W - 8;
      const lakeCy = H - 7;
      stampOrganicWater(lakeCx, lakeCy, 4.2, 2.9, MAT.POOL, 6, 0.12);
      const pierY = clamp(lakeCy, pcy + 5, H - 6);
      const pierX0 = clamp(lakeCx - 2, plazaBox.x1 + 4, W - 8);
      registerViewingPier(
        {
          id: 'pier_scenic_compact',
          x0: pierX0,
          y0: pierY,
          x1: pierX0 + 3,
          y1: pierY + 1,
          orientation: 'h',
          material: 'wood',
          style: 'h',
          openEast: true,
          label: '凌波观景栈桥',
        },
        MAT.POOL,
      );
    } else {
      // 蜿蜒双河水道（四端远离城门时全部自然延伸出图界，连接外景水脉消除草中截断感）
      const vRiverX = clamp(plazaBox.x0 - 7, 11, W - 26);
      const hRiverY = clamp(plazaOuterY1 + 6, plazaOuterY1 + 5, H - 11);
      const vXAt = (y) => clamp(vRiverX + Math.round(Math.sin(y * 0.22) * 1.0), 8, plazaBox.x0 - 5);
      const hYAt = (x) => clamp(hRiverY + Math.round(Math.cos(x * 0.20) * 1.0), plazaOuterY1 + 5, H - 9);

      for (let y = 4; y <= H - 5; y += 1) {
        const rx = vXAt(y);
        for (let dx = 0; dx <= 2; dx += 1) {
          if (!isProtectedFromWater(rx + dx, y)) grid[y][rx + dx] = MAT.WATER;
        }
      }
      for (let x = 4; x <= W - 5; x += 1) {
        const ry = hYAt(x);
        for (let dy = 0; dy <= 2; dy += 1) {
          if (!isProtectedFromWater(x, ry + dy)) grid[ry + dy][x] = MAT.POOL;
        }
      }
      stampOrganicWater(vRiverX + 1.5, hRiverY + 1, 3.6, 2.8, MAT.WATER, 5, 0.12);
      const nRx = vXAt(4);
      const sRx = vXAt(H - 5);
      const wRy = hYAt(4);
      const eRy = hYAt(W - 5);
      stampOrganicWater(nRx + 1.2, 5.2, 3.2, 2.1, MAT.WATER, 3, 0.15);
      stampOrganicWater(sRx + 1.2, H - 5.5, 3.2, 2.1, MAT.WATER, 7, 0.15);
      stampOrganicWater(5.5, wRy + 1.0, 2.6, 2.2, MAT.POOL, 11, 0.14);
      stampOrganicWater(W - 6.0, eRy + 1.0, 2.8, 2.3, MAT.POOL, 13, 0.14);
      if (exit.edge !== 'north' || Math.abs(nRx + 1 - exit.tileX) >= 7) {
        for (let y = 0; y <= 4; y += 1) {
          for (let dx = 0; dx <= 2; dx += 1) {
            if (!gateCorridorCells.has(y * W + (nRx + dx))) grid[y][nRx + dx] = MAT.WATER;
          }
        }
      }
      if (entry.edge !== 'south' || Math.abs(sRx + 1 - entry.tileX) >= 7) {
        for (let y = H - 5; y < H; y += 1) {
          for (let dx = 0; dx <= 2; dx += 1) {
            if (!gateCorridorCells.has(y * W + (sRx + dx))) grid[y][sRx + dx] = MAT.WATER;
          }
        }
      }
      if (entry.edge !== 'west' || Math.abs(wRy + 1 - entry.tileY) >= 7) {
        for (let x = 0; x <= 4; x += 1) {
          for (let dy = 0; dy <= 2; dy += 1) {
            if (!gateCorridorCells.has((wRy + dy) * W + x)) grid[wRy + dy][x] = MAT.POOL;
          }
        }
      }
      if (exit.edge !== 'east' || Math.abs(eRy + 1 - exit.tileY) >= 7) {
        for (let x = W - 5; x < W; x += 1) {
          for (let dy = 0; dy <= 2; dy += 1) {
            if (!gateCorridorCells.has((eRy + dy) * W + x)) grid[eRy + dy][x] = MAT.POOL;
          }
        }
      }

      // 2 座横向桥跨纵河（3 格纯水跨度）
      for (const [idx, byRaw, mat, name] of [
        [0, clamp(plazaBox.y0 - 4, 7, hRiverY - 6), 'stone', '书院青石桥'],
        [1, clamp(pcy + 1, 12, hRiverY - 4), 'wood', '花津木虹桥'],
      ]) {
        const wob = Math.round(Math.sin(byRaw * 0.22) * 1.0);
        const rx = clamp(vRiverX + wob, 8, plazaBox.x0 - 5);
        registerCrossingBridge(
          {
            id: `bridge_canal_h_${idx}`,
            x0: rx,
            y0: byRaw,
            x1: rx + 2,
            y1: byRaw + 1,
            orientation: 'h',
            material: mat,
            style: 'h',
            label: name,
          },
          MAT.WATER,
        );
      }

      // 2 座纵向桥跨横河（3~4 格纯水跨度）
      const vWaterSpan = H >= 46 ? 4 : 3;
      for (const [idx, bxRaw, mat, name] of [
        [0, clamp(pcx, vRiverX + 6, W - 15), 'wood', '晴澜纵木桥'],
        [1, clamp(pcx + 10, vRiverX + 12, W - 9), 'stone', '听荷石梁桥'],
      ]) {
        const wob = Math.round(Math.cos(bxRaw * 0.20) * 1.0);
        const ry = clamp(hRiverY + wob, plazaOuterY1 + 5, H - 6 - vWaterSpan);
        registerCrossingBridge(
          {
            id: `bridge_canal_v_${idx}`,
            x0: bxRaw,
            y0: ry,
            x1: bxRaw + 1,
            y1: ry + vWaterSpan - 1,
            orientation: 'v',
            material: mat,
            style: 'v',
            label: name,
          },
          MAT.POOL,
        );
      }
    }
  } else if (theme === 'spring_academy') {
    // 春樱书院专属：中轴半月泮池 + 曲水花溪 + 泮池状元桥（3 格纯水跨度）
    const panCy = clamp(plazaOuterY1 + 5, plazaOuterY1 + 4, H - 11);
    const panHalfW = W >= 56 ? 6 : 5;
    for (let y = panCy - 1; y <= panCy + 1; y += 1) {
      for (let x = pcx - panHalfW; x <= pcx + panHalfW; x += 1) {
        if (inBounds(x, y) && !isProtectedFromWater(x, y, true)) grid[y][x] = MAT.POOL;
      }
    }
    for (const side of [-1, 1]) {
      stampOrganicWater(pcx + side * (panHalfW - 0.5), panCy - 0.6, 2.5, 2.0, MAT.POOL, side + 5, 0.14);
    }
    const brookDir = rand() < 0.5 ? 1 : -1;
    let bxCur = pcx + brookDir * panHalfW;
    let byCur = panCy;
    const brookSteps = W >= 58 ? 8 : 5;
    for (let s = 1; s <= brookSteps; s += 1) {
      bxCur = clamp(bxCur + brookDir, 6, W - 7);
      byCur = clamp(panCy + Math.round(Math.sin(s * 0.55) * 1.6), northSafeY + 5, H - 8);
      for (let dy = 0; dy <= 1; dy += 1) {
        if (!isProtectedFromWater(bxCur, byCur + dy, true)) grid[byCur + dy][bxCur] = MAT.POOL;
      }
    }
    stampOrganicWater(bxCur, byCur + 0.5, 2.8, 2.1, MAT.POOL, 12, 0.15);

    registerCrossingBridge(
      {
        id: 'bridge_academy_pan',
        x0: pcx - 1,
        y0: panCy - 1,
        x1: pcx,
        y1: panCy + 1,
        orientation: 'v',
        material: 'stone',
        style: 'v',
        label: '泮池状元桥',
      },
      MAT.POOL,
    );
  } else if (theme === 'starlit_woods') {
    // 星夜晶林专属：偏心林间双星秘潭 + 蜿蜒月影溪涧 + 星溪青石桥（3 格纯水跨度）
    const poolSideWest = pcx > W * 0.5;
    const poolCx = poolSideWest
      ? clamp(Math.round(W * 0.25) + randInt(-1, 1), 10, pcx - 11)
      : clamp(Math.round(W * 0.75) + randInt(-1, 1), pcx + 11, W - 11);
    const poolCy = clamp(Math.round(H * 0.50) + randInt(-2, 2), 13, H - 14);

    stampOrganicWater(poolCx - 0.8, poolCy - 4.2, 3.6, 2.4, MAT.POOL, attemptSeed % 11, 0.18);
    stampOrganicWater(poolCx + 0.8, poolCy + 4.2, 3.8, 2.5, MAT.POOL, (attemptSeed + 5) % 13, 0.18);
    for (let y = poolCy - 4; y <= poolCy + 4; y += 1) {
      const shift = Math.round(Math.sin((y - poolCy) * 0.4) * 1.0);
      for (let dx = -1; dx <= 1; dx += 1) {
        const wx = clamp(poolCx + shift + dx, 6, W - 7);
        if (!isProtectedFromWater(wx, y)) grid[y][wx] = MAT.POOL;
      }
    }
    const brX0 = clamp(poolCx - 1, 7, W - 11);
    registerCrossingBridge(
      {
        id: 'bridge_starlit_glade',
        x0: brX0,
        y0: poolCy - 1,
        x1: brX0 + 2,
        y1: poolCy,
        orientation: 'h',
        material: 'stone',
        style: 'h',
        label: '星溪青石桥',
      },
      MAT.POOL,
    );
  } else {
    // 田园晴野专属：清渠柳岸灌溉塘 + 汲水木栈桥（桥板全落水面）
    const pondOnEast = rand() < 0.55;
    const pondCx = pondOnEast ? W - 9 : 9;
    const pondOnSouth = rand() < 0.55;
    let pondCy = pondOnSouth ? H - 9 : northSafeY + 6;
    if (!pondOnEast && entry.edge === 'west' && Math.abs(pondCy - entry.tileY) < 7) {
      pondCy = entry.tileY > H / 2 ? northSafeY + 6 : H - 9;
    }
    if (pondOnEast && exit.edge === 'east' && Math.abs(pondCy - exit.tileY) < 7) {
      pondCy = exit.tileY > H / 2 ? northSafeY + 6 : H - 9;
    }
    const waterMat = MAT.WATER;
    stampOrganicWater(pondCx, pondCy, 4.4, 3.1, waterMat, attemptSeed % 17, 0.14);

    const pierY = clamp(Math.round(pondCy), 6, H - 7);
    if (pondOnEast) {
      let xEdge = pondCx - 5;
      while (xEdge < pondCx && grid[pierY][xEdge] !== waterMat) xEdge += 1;
      const px0 = clamp(xEdge, 10, W - 9);
      registerViewingPier(
        {
          id: 'pier_pond',
          x0: px0,
          y0: pierY,
          x1: px0 + 3,
          y1: pierY + 1,
          orientation: 'h',
          material: 'wood',
          style: 'h',
          openEast: true,
          label: '清渠汲水栈桥',
        },
        waterMat,
      );
    } else {
      let xEdge = pondCx + 5;
      while (xEdge > pondCx && grid[pierY][xEdge] !== waterMat) xEdge -= 1;
      const px1 = clamp(xEdge, 9, W - 11);
      registerViewingPier(
        {
          id: 'pier_pond',
          x0: px1 - 3,
          y0: pierY,
          x1: px1,
          y1: pierY + 1,
          orientation: 'h',
          material: 'wood',
          style: 'h',
          openEast: false,
          openWest: true,
          label: '西渠汲水栈桥',
        },
        waterMat,
      );
    }
  }

  // 水体后处理：填平三面环水的 1 格草洞，清除 0 邻接孤立水坑（waterIsolatedPuddles === 0）
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 3; y < H - 3; y += 1) {
      for (let x = 3; x < W - 3; x += 1) {
        const idx = y * W + x;
        if (bridgeTiles.has(idx) || bridgeClearSet.has(idx) || isProtectedFromWater(x, y, true)) continue;
        if (grid[y][x] === MAT.GRASS) {
          const waterNbs = ORTH_DELTAS.filter(([dx, dy]) => isWaterTileMat(grid[y + dy][x + dx]));
          if (waterNbs.length >= 3) {
            const [dx, dy] = waterNbs[0];
            grid[y][x] = grid[y + dy][x + dx];
          }
        }
      }
    }
    for (let y = 1; y < H - 1; y += 1) {
      for (let x = 1; x < W - 1; x += 1) {
        const idx = y * W + x;
        if (!isWaterTileMat(grid[y][x]) || bridgeTiles.has(idx)) continue;
        const nb = ORTH_DELTAS.filter(([dx, dy]) => inBounds(x + dx, y + dy) && isWaterTileMat(grid[y + dy][x + dx])).length;
        if (nb === 0) grid[y][x] = MAT.GRASS;
      }
    }
  }

  // =========================================================================
  // 4. 放置 4 座核心教学场馆（真实方位名称对齐 + 门窗视野绝对禁树区）
  // =========================================================================
  const placedBuildings = [];

  const computeBuildingBoxes = (cx, by, houseKey) => {
    const hm = manifest.houses[houseKey];
    const [bx0, by0, bx1, by1] = hm.visualBbox;
    const bottomY = (by + 1) * TILE;
    const centerX = cx * TILE + TILE / 2;
    const spriteLeft = centerX - hm.width / 2;
    const spriteTop = bottomY - hm.height;
    const visBox = {
      x: Math.round(spriteLeft + bx0),
      y: Math.round(spriteTop + by0),
      w: Math.round(bx1 - bx0),
      h: Math.round(by1 - by0),
    };
    const tx0 = Math.floor(visBox.x / TILE);
    const tx1 = Math.floor((visBox.x + visBox.w - 1) / TILE);
    const ty0 = Math.floor(visBox.y / TILE);
    const ty1 = Math.floor((visBox.y + visBox.h - 1) / TILE);
    return { tx0, tx1, ty0, ty1, visBox };
  };

  const canPlaceBuildingAt = (cx, by, houseKey, minCenterDist = 9.5) => {
    const { tx0, tx1, ty0, ty1, visBox } = computeBuildingBoxes(cx, by, houseKey);
    const minTopY = hasNorthCliff ? 9 : 3;
    if (tx0 < 3 || tx1 > W - 4 || ty0 < minTopY || by + 2 > H - 3) return false;

    for (let y = ty0 - 1; y <= by + 2; y += 1) {
      for (let x = tx0 - 1; x <= tx1 + 1; x += 1) {
        const idx = y * W + x;
        if (grid[y][x] !== MAT.GRASS) return false;
        if (cliffBlockedCells.has(idx) || bridgeTiles.has(idx)) return false;
        if (gateCorridorCells.has(idx) || farmCells.has(idx) || fenceReserveSet.has(idx)) return false;
        if (buildingHaloSet.has(idx) || buildingApronSet.has(idx) || buildingEnvSet.has(idx)) return false;
        if (detailLayer[idx] !== 0 || decoration[idx] !== 0) return false;
      }
    }

    const myDoorBox = { x: (cx - 1) * TILE, y: by * TILE, w: 3 * TILE, h: 2 * TILE };
    const expandedVis = { x: visBox.x - 10, y: visBox.y - 10, w: visBox.w + 20, h: visBox.h + 20 };
    for (const other of placedBuildings) {
      if (Math.hypot(other.cx - cx, other.by - by) < minCenterDist) return false;
      if (rectIntersects(expandedVis, other.visBox)) return false;
      const otherDoorBox = { x: (other.cx - 1) * TILE, y: other.by * TILE, w: 3 * TILE, h: 2 * TILE };
      if (by > other.by && rectIntersects(visBox, otherDoorBox)) return false;
      if (other.by > by && rectIntersects(other.visBox, myDoorBox)) return false;
    }
    return { tx0, tx1, ty0, ty1, visBox };
  };

  const commitBuilding = (spec, cx, by, env) => {
    const { tx0, tx1, ty0, ty1, visBox } = env;
    for (let y = ty0; y <= ty1; y += 1) {
      for (let x = tx0; x <= tx1; x += 1) {
        buildingEnvSet.add(y * W + x);
      }
    }
    for (let y = ty0 - 1; y <= by; y += 1) {
      for (let x = tx0 - 1; x <= tx1 + 1; x += 1) {
        buildingHaloSet.add(y * W + x);
      }
    }
    // 绝对禁树净空区：建筑外扩 + 正前方 [tx0-1..tx1+1, by+1..by+3] + 门前视廊 [cx-2..cx+2, by+1..by+4]
    for (let y = ty0 - 1; y <= by + 3; y += 1) {
      for (let x = tx0 - 1; x <= tx1 + 1; x += 1) {
        if (inBounds(x, y)) noTreeSet.add(y * W + x);
      }
    }
    for (let y = by + 1; y <= by + 4; y += 1) {
      for (let x = cx - 2; x <= cx + 2; x += 1) {
        if (inBounds(x, y)) noTreeSet.add(y * W + x);
      }
    }

    let touchesPlaza = false;
    for (let y = by + 1; y <= Math.min(H - 1, by + 3) && !touchesPlaza; y += 1) {
      for (let x = cx - 1; x <= cx + 1; x += 1) {
        if (inBounds(x, y) && grid[y][x] === MAT.PLAZA) {
          touchesPlaza = true;
          break;
        }
      }
    }
    const apronMat = touchesPlaza ? MAT.PLAZA : MAT.ROAD;
    const apronMaxY = touchesPlaza ? Math.max(by + 2, Math.min(H - 2, plazaOuterY0)) : by + 2;
    for (let y = by + 1; y <= apronMaxY; y += 1) {
      for (let x = cx - 1; x <= cx + 1; x += 1) {
        if (inBounds(x, y) && (grid[y][x] === MAT.GRASS || isPavedTileMat(grid[y][x]))) {
          grid[y][x] = apronMat;
          buildingApronSet.add(y * W + x);
        }
      }
    }
    placedBuildings.push({
      ...spec,
      cx,
      by,
      anchor: { x: cx, y: by + 1 },
      env,
      visBox,
    });
  };

  // 4 大方位扇区（按主题构图定制：书院对称礼制两翼，星夜对角错落林间空地，其余灵动四象限）
  const sectorTargets =
    theme === 'spring_academy'
      ? [
          { dirLabel: '北区', tx: pcx, ty: clamp(plazaOuterY0 - 4, 6, Math.max(6, plazaOuterY0 - 3)) },
          { dirLabel: '西区', tx: clamp(pcx - 12, 8, plazaBox.x0 - 5), ty: clamp(pcy + 1, 9, H - 10) },
          { dirLabel: '东区', tx: clamp(pcx + 12, plazaBox.x1 + 5, W - 8), ty: clamp(pcy + 1, 9, H - 10) },
          { dirLabel: '南区', tx: clamp(pcx + (rand() < 0.5 ? 10 : -10), 9, W - 9), ty: clamp(Math.round(H * 0.78), plazaOuterY1 + 7, H - 6) },
        ]
      : theme === 'starlit_woods'
        ? [
            { dirLabel: '北区', tx: clamp(Math.round(W * (starlitEastGlade ? 0.34 : 0.66)), 9, W - 10), ty: clamp(Math.round(H * 0.22), 7, pcy - 6) },
            { dirLabel: '西区', tx: clamp(Math.round(W * 0.20), 8, W - 9), ty: clamp(Math.round(H * (pcy > H * 0.5 ? 0.70 : 0.38)), 9, H - 8) },
            { dirLabel: '东区', tx: clamp(Math.round(W * 0.80), 9, W - 8), ty: clamp(Math.round(H * (pcy > H * 0.5 ? 0.36 : 0.70)), 9, H - 8) },
            { dirLabel: '南区', tx: clamp(Math.round(W * (starlitEastGlade ? 0.44 : 0.56)), 10, W - 10), ty: clamp(Math.round(H * 0.78), pcy + 6, H - 6) },
          ]
        : [
            { dirLabel: '北区', tx: pcx + randInt(-4, 4), ty: clamp(Math.round((northSafeY + plazaBox.y0) / 2), northSafeY + 3, Math.max(northSafeY + 3, plazaBox.y0 - 4)) },
            { dirLabel: '西区', tx: clamp(Math.round(W * 0.21), 8, plazaBox.x0 - 6), ty: clamp(pcy + randInt(-4, 4), northSafeY + 4, H - 9) },
            { dirLabel: '东区', tx: clamp(Math.round(W * 0.79), plazaBox.x1 + 6, W - 8), ty: clamp(pcy + randInt(-5, 3), northSafeY + 4, H - 9) },
            { dirLabel: '南区', tx: clamp(pcx + (rand() < 0.5 ? 9 : -9), 9, W - 9), ty: clamp(Math.round(H * 0.76), Math.min(H - 6, plazaBox.y1 + 5), H - 6) },
          ];

  const otherSectors = shuffle([sectorTargets[1], sectorTargets[2], sectorTargets[3]]);
  const hallAssignments = [
    { hall: CORE_HALL_SPECS[0], sector: sectorTargets[0] },
    { hall: CORE_HALL_SPECS[1], sector: otherSectors[0] },
    { hall: CORE_HALL_SPECS[2], sector: otherSectors[1] },
    { hall: CORE_HALL_SPECS[3], sector: otherSectors[2] },
  ];

  for (const { hall, sector } of hallAssignments) {
    let bestSpot = null;
    let bestScore = Infinity;
    const startBy = hasNorthCliff ? 12 : 7;
    for (const step of [2, 1]) {
      for (let by = startBy; by <= H - 6; by += step) {
        for (let cx = 6; cx <= W - 7; cx += step) {
          const env = canPlaceBuildingAt(cx, by, hall.houseKey, 9.5);
          if (!env) continue;
          const dist = Math.hypot(cx - sector.tx, (by - sector.ty) * 1.12) + rand() * 1.5;
          if (dist < bestScore) {
            bestScore = dist;
            bestSpot = { cx, by, env };
          }
        }
      }
      if (bestSpot) break;
    }
    if (!bestSpot) {
      throw new Error(`Could not place core hall ${hall.id}`);
    }
    const realDir =
      bestSpot.by < pcy - 5 && Math.abs(bestSpot.cx - pcx) <= 9
        ? '北区'
        : bestSpot.by > pcy + 5 && Math.abs(bestSpot.cx - pcx) <= 10
          ? '南区'
          : bestSpot.cx < pcx
            ? '西区'
            : '东区';
    commitBuilding(
      {
        ...hall,
        core: true,
        district: `${realDir} · ${hall.districtSuffix || hall.label}`,
        chapterTopic: topic.title,
      },
      bestSpot.cx,
      bestSpot.by,
      bestSpot.env,
    );
  }

  // =========================================================================
  // 5. 街区化居民房子排布（田园高密度沿街菜畦将在步骤 6.5 路网成型后紧贴街巷生成）
  // =========================================================================
  const farmPlots = [];

  // 街区化民居排布：紧凑 3~4 栋、标准 4~5 栋、开阔 5~6 栋
  const minCottages =
    resolvedScaleBucket === 'compact' ? 3 : resolvedScaleBucket === 'standard' ? 4 : 5;
  const targetCottages =
    resolvedScaleBucket === 'compact'
      ? (W >= 48 && rand() < 0.45 ? 4 : 3)
      : resolvedScaleBucket === 'standard'
        ? (W >= 56 && rand() < 0.50 ? 5 : 4)
        : 6;

  const availableHouseKeys = shuffle(COTTAGE_HOUSE_KEYS);
  const themePool = THEME_COTTAGE_POOLS[theme] || THEME_COTTAGE_POOLS.spring_academy;
  const generalLorePool = shuffle(themePool.general);
  const watersideLorePool = shuffle(themePool.waterside || []);
  let generalCursor = 0;
  let watersideCursor = 0;

  const isNearWaterForNaming = (cx, by) => {
    for (let dy = -8; dy <= 8; dy += 1) {
      for (let dx = -8; dx <= 8; dx += 1) {
        if (Math.hypot(dx, dy) > 7.5) continue;
        if (inBounds(cx + dx, by + dy) && isWaterTileMat(grid[by + dy][cx + dx])) return true;
      }
    }
    return false;
  };

  // 民居双翼围合庭院预规划器：在铺路前锁定左/右连续篱翼与可站立草地院心，告别 2~3 格残段短篱
  const cottageYardPlans = new Map();
  const isCellFreeForYard = (x, y) => {
    if (!inBounds(x, y) || x < 2 || x > W - 3 || y < (hasNorthCliff ? 9 : 3) || y > H - 3) return false;
    const idx = y * W + x;
    if (grid[y][x] !== MAT.GRASS) return false;
    if (cliffBlockedCells.has(idx) || bridgeTiles.has(idx) || bridgeClearSet.has(idx)) return false;
    if (gateCorridorCells.has(idx) || farmCells.has(idx) || fenceReserveSet.has(idx)) return false;
    if (buildingEnvSet.has(idx) || buildingApronSet.has(idx) || buildingHaloSet.has(idx)) return false;
    if (detailLayer[idx] !== 0 || decoration[idx] !== 0) return false;
    return true;
  };

  const evaluateCottageYard = (cx, by, env) => {
    const { tx0, tx1 } = env;
    const leftOptions = [
      {
        mode: 'wide',
        fences: [
          [tx0 - 1, by - 2], [tx0 - 2, by - 2], [tx0 - 2, by - 1],
          [tx0 - 2, by], [tx0 - 2, by + 1], [tx0 - 2, by + 2], [tx0 - 1, by + 2],
        ],
        interiors: [[tx0 - 1, by - 1], [tx0 - 1, by], [tx0 - 1, by + 1], [tx0, by + 1]],
      },
      {
        mode: 'mid',
        fences: [
          [tx0 - 1, by - 2], [tx0 - 2, by - 2], [tx0 - 2, by - 1],
          [tx0 - 2, by], [tx0 - 2, by + 1], [tx0 - 1, by + 1],
        ],
        interiors: [[tx0 - 1, by - 1], [tx0 - 1, by], [tx0, by + 1]],
      },
      {
        mode: 'slim',
        fences: [[tx0 - 1, by - 2], [tx0 - 1, by - 1], [tx0 - 1, by], [tx0 - 1, by + 1]],
        interiors: [[tx0, by + 1]],
      },
    ];
    const rightOptions = [
      {
        mode: 'wide',
        fences: [
          [tx1 + 1, by - 2], [tx1 + 2, by - 2], [tx1 + 2, by - 1],
          [tx1 + 2, by], [tx1 + 2, by + 1], [tx1 + 2, by + 2], [tx1 + 1, by + 2],
        ],
        interiors: [
          [tx1 + 1, by - 1], [tx1 + 1, by], [tx1 + 1, by + 1],
          ...(tx1 >= cx + 2 ? [[tx1, by + 1]] : []),
        ],
      },
      {
        mode: 'mid',
        fences: [
          [tx1 + 1, by - 2], [tx1 + 2, by - 2], [tx1 + 2, by - 1],
          [tx1 + 2, by], [tx1 + 2, by + 1], [tx1 + 1, by + 1],
        ],
        interiors: [
          [tx1 + 1, by - 1], [tx1 + 1, by],
          ...(tx1 >= cx + 2 ? [[tx1, by + 1]] : []),
        ],
      },
      {
        mode: 'slim',
        fences: [[tx1 + 1, by - 2], [tx1 + 1, by - 1], [tx1 + 1, by], [tx1 + 1, by + 1]],
        interiors: tx1 >= cx + 2 ? [[tx1, by + 1]] : [],
      },
    ];

    const chosenL = leftOptions.find((opt) =>
      [...opt.fences, ...opt.interiors].every(([fx, fy]) => isCellFreeForYard(fx, fy)),
    ) || null;
    const chosenR = rightOptions.find((opt) =>
      [...opt.fences, ...opt.interiors].every(([fx, fy]) => isCellFreeForYard(fx, fy)),
    ) || null;

    const frontRowOk = by + 3 <= H - 3 && isCellFreeForYard(cx, by + 3);
    return {
      left: chosenL,
      right: chosenR,
      bilateral: Boolean(chosenL && chosenR),
      wideCount: (chosenL?.mode === 'wide' ? 1 : 0) + (chosenR?.mode === 'wide' ? 1 : 0),
      frontRowOk,
    };
  };

  // 外环街巷理想锚点环（按主题差异化分布：书院东西学舍对称庭巷，星夜错落林间秘院，其余灵动环带）
  const ringTargets = shuffle(
    theme === 'spring_academy'
      ? [
          [Math.round(W * 0.25), Math.round(H * 0.20)],
          [Math.round(W * 0.75), Math.round(H * 0.20)],
          [Math.round(W * 0.22), Math.round(H * 0.62)],
          [Math.round(W * 0.78), Math.round(H * 0.62)],
          [Math.round(W * 0.32), Math.round(H * 0.80)],
          [Math.round(W * 0.68), Math.round(H * 0.80)],
          [Math.round(W * 0.18), Math.round(H * 0.40)],
          [Math.round(W * 0.82), Math.round(H * 0.40)],
        ]
      : theme === 'starlit_woods'
        ? [
            [Math.round(W * 0.18), Math.round(H * 0.24)],
            [Math.round(W * 0.52), Math.round(H * 0.20)],
            [Math.round(W * 0.82), Math.round(H * 0.28)],
            [Math.round(W * 0.24), Math.round(H * 0.76)],
            [Math.round(W * 0.62), Math.round(H * 0.78)],
            [Math.round(W * 0.80), Math.round(H * 0.68)],
            [Math.round(W * 0.34), Math.round(H * 0.48)],
            [Math.round(W * 0.70), Math.round(H * 0.48)],
          ]
        : [
            [Math.round(W * 0.27), Math.round(H * (hasNorthCliff ? 0.35 : 0.21))],
            [Math.round(W * 0.73), Math.round(H * (hasNorthCliff ? 0.35 : 0.21))],
            [Math.round(W * 0.24), Math.round(H * 0.72)],
            [Math.round(W * 0.76), Math.round(H * 0.72)],
            [Math.round(W * 0.40), Math.round(H * 0.78)],
            [Math.round(W * 0.62), Math.round(H * (hasNorthCliff ? 0.33 : 0.22))],
            [Math.round(W * 0.18), Math.round(H * 0.48)],
            [Math.round(W * 0.82), Math.round(H * 0.48)],
          ],
  );

  const cottageStartBy = hasNorthCliff ? 11 : 6;
  let placedCottages = 0;

  for (let slotIdx = 0; slotIdx < ringTargets.length && placedCottages < targetCottages; slotIdx += 1) {
    const [ctx, cty] = ringTargets[slotIdx];
    const houseKey = availableHouseKeys[placedCottages % availableHouseKeys.length];

    // 统计四象限当前建筑数，优先补齐空白象限
    const quadCounts = [0, 0, 0, 0];
    for (const pb of placedBuildings) {
      const q = (pb.by < H / 2 ? 0 : 2) + (pb.cx < W / 2 ? 0 : 1);
      quadCounts[q] += 1;
    }

    let bestSpot = null;
    let bestScore = Infinity;
    for (const minDist of [8.2, 7.0]) {
      for (const step of [2, 1]) {
        for (let by = cottageStartBy; by <= H - 7; by += step) {
          for (let cx = 6; cx <= W - 7; cx += step) {
            const env = canPlaceBuildingAt(cx, by, houseKey, minDist);
            if (!env) continue;
            const yardFit = evaluateCottageYard(cx, by, env);
            const q = (by < H / 2 ? 0 : 2) + (cx < W / 2 ? 0 : 1);
            const emptyQuadBonus = quadCounts[q] === 0 ? -9.5 : quadCounts[q] === 1 ? -2.5 : 0;
            // 鼓励距某座邻近建筑 7.5~11.8 格形成相邻合院/共巷邻里组团，并对同排并列民居给予顺街加分
            let nearestB = Infinity;
            let alignedNeighbor = false;
            for (const pb of placedBuildings) {
              const d = Math.hypot(pb.cx - cx, pb.by - by);
              if (d < nearestB) nearestB = d;
              if (!pb.core && Math.abs(pb.by - by) <= 1 && Math.abs(pb.cx - cx) >= 7 && Math.abs(pb.cx - cx) <= 11) {
                alignedNeighbor = true;
              }
            }
            const clusterBonus =
              (nearestB >= 7.2 && nearestB <= 11.8 ? -4.2 : 0) +
              (alignedNeighbor ? -3.0 : 0);
            const yardBonus =
              (yardFit.bilateral ? -5.8 : (yardFit.left || yardFit.right ? -1.8 : 2.5)) +
              yardFit.wideCount * -1.4 +
              (yardFit.frontRowOk ? -1.2 : 0);
            const northBonus = !hasNorthCliff && placedCottages === 0 && by <= Math.floor(H * 0.22) ? -3.0 : 0;

            const score = Math.hypot(cx - ctx, by - cty) + emptyQuadBonus + clusterBonus + yardBonus + northBonus + rand() * 1.3;
            if (score < bestScore) {
              bestScore = score;
              bestSpot = { cx, by, env, yardFit };
            }
          }
        }
        if (bestSpot) break;
      }
      if (bestSpot) break;
    }

    if (bestSpot) {
      placedCottages += 1;
      const nearWater = isNearWaterForNaming(bestSpot.cx, bestSpot.by);
      let lore;
      if (nearWater && watersideCursor < watersideLorePool.length) {
        lore = watersideLorePool[watersideCursor++];
      } else {
        lore = generalLorePool[generalCursor % generalLorePool.length];
        generalCursor += 1;
      }
      const qDir =
        bestSpot.by < H / 2
          ? (bestSpot.cx < W / 2 ? '西北邻里' : '东北邻里')
          : (bestSpot.cx < W / 2 ? '西南邻里' : '东南邻里');
      const cid = `cottage_${placedCottages}`;

      commitBuilding(
        {
          id: cid,
          objectName: cid,
          core: false,
          houseKey,
          label: lore.label,
          district: `${themeSpec.name} · ${qDir}`,
          purpose: lore.purpose,
          mentor: lore.resident,
          quote: lore.quote,
          chapterTopic: topic.title,
        },
        bestSpot.cx,
        bestSpot.by,
        bestSpot.env,
      );

      // 锁定双翼篱笆与院心保护格（防止后续道路冲断小院围栏或碾压草地院心）
      const yFit = bestSpot.yardFit;
      if (yFit) {
        cottageYardPlans.set(cid, yFit);
        const reserved = [
          ...(yFit.left ? [...yFit.left.fences, ...yFit.left.interiors] : []),
          ...(yFit.right ? [...yFit.right.fences, ...yFit.right.interiors] : []),
        ];
        for (const [rx, ry] of reserved) {
          if (inBounds(rx, ry)) {
            fenceReserveSet.add(ry * W + rx);
            noTreeSet.add(ry * W + rx);
          }
        }
      }
    }
  }

  if (placedCottages < minCottages) {
    throw new Error(`Insufficient cottages placed: ${placedCottages} < ${minCottages}`);
  }

  // 标准与开阔尺幅：布置 1~3 处主题副广场（林间书亭 / 观瀑营地 / 荷风茶歇 / 田园集市 / 星芒石坛）消除荒地
  const pocketPlazas = [];
  const targetPocketPlazas = resolvedScaleBucket === 'expansive' ? 3 : resolvedScaleBucket === 'standard' ? 1 : 0;
  const pocketCandidates = shuffle([
    [Math.round(W * 0.18), Math.round(H * (hasNorthCliff ? 0.36 : 0.22))],
    [Math.round(W * 0.82), Math.round(H * (hasNorthCliff ? 0.36 : 0.22))],
    [Math.round(W * 0.20), Math.round(H * 0.78)],
    [Math.round(W * 0.80), Math.round(H * 0.78)],
    [Math.round(W * 0.50), Math.round(H * 0.82)],
  ]);
  for (const [pxTarget, pyTarget] of pocketCandidates) {
    if (pocketPlazas.length >= targetPocketPlazas) break;
    let foundPocket = null;
    for (let dy = -4; dy <= 4 && !foundPocket; dy += 2) {
      for (let dx = -4; dx <= 4 && !foundPocket; dx += 2) {
        const cx = clamp(pxTarget + dx, 6, W - 7);
        const cy = clamp(pyTarget + dy, northSafeY + 3, H - 6);
        if (placedBuildings.some((b) => Math.hypot(b.cx - cx, b.by - cy) < 7.5)) continue;
        if (pocketPlazas.some((p) => Math.hypot(p.cx - cx, p.cy - cy) < 12)) continue;
        let ok = true;
        for (let y = cy - 2; y <= cy + 2 && ok; y += 1) {
          for (let x = cx - 2; x <= cx + 2 && ok; x += 1) {
            const idx = y * W + x;
            if (!inBounds(x, y) || grid[y][x] !== MAT.GRASS) ok = false;
            if (buildingHaloSet.has(idx) || buildingEnvSet.has(idx) || buildingApronSet.has(idx)) ok = false;
            if (cliffBlockedCells.has(idx) || bridgeTiles.has(idx) || bridgeClearSet.has(idx)) ok = false;
            if (gateCorridorCells.has(idx) || farmCells.has(idx) || fenceReserveSet.has(idx)) ok = false;
          }
        }
        if (ok) foundPocket = { cx, cy };
      }
    }
    if (foundPocket) {
      fillGrid(foundPocket.cx - 1, foundPocket.cy - 1, foundPocket.cx + 1, foundPocket.cy + 1, MAT.PLAZA);
      for (let y = foundPocket.cy - 2; y <= foundPocket.cy + 2; y += 1) {
        for (let x = foundPocket.cx - 2; x <= foundPocket.cx + 2; x += 1) {
          if (!inBounds(x, y)) continue;
          noTreeSet.add(y * W + x);
          if (y === foundPocket.cy - 2 || (Math.abs(x - foundPocket.cx) === 2 && Math.abs(y - foundPocket.cy) === 2)) {
            plazaCollarSet.add(y * W + x);
          }
        }
      }
      pocketPlazas.push(foundPocket);
    }
  }

  // =========================================================================
  // 6. 顺时针街区环网 + 网格 A* 绕障拓宽铺路 + 受控平滑与盲刺清理
  // =========================================================================
  const roadSkeleton = [];
  const canCarveRoadCell = (x, y) => {
    if (!inBounds(x, y)) return false;
    const idx = y * W + x;
    if (gateCorridorCells.has(idx) || buildingApronSet.has(idx)) return true;
    if (x < 2 || x > W - 3 || y < 2 || y > H - 3) return false;
    if (buildingEnvSet.has(idx) || buildingHaloSet.has(idx) || plazaCollarSet.has(idx)) return false;
    if (cliffBlockedCells.has(idx) || farmCells.has(idx) || fenceReserveSet.has(idx)) return false;
    if (isWaterTileMat(grid[y][x]) && !bridgeTiles.has(idx)) return false;
    return true;
  };

  // 为每栋民居院门外铺设宽敞街面（保护院门内侧两翼草地院心，让街道在院门外顺畅贯通）
  for (const b of placedBuildings) {
    if (b.core) continue;
    for (let dx = -2; dx <= 2; dx += 1) {
      const tx = b.cx + dx;
      for (const ty of [b.by + 2, b.by + 3]) {
        if (Math.abs(dx) === 2 && ty === b.by + 2 && !canCarveRoadCell(tx, ty)) continue;
        if (canCarveRoadCell(tx, ty) && !bridgeTiles.has(ty * W + tx)) {
          if (grid[ty][tx] === MAT.GRASS) grid[ty][tx] = MAT.ROAD;
        }
      }
    }
    for (const dx of [-4, -3, 3, 4]) {
      const tx = b.cx + dx;
      if (
        canCarveRoadCell(tx, b.by + 3) &&
        canCarveRoadCell(tx, b.by + 4) &&
        !bridgeTiles.has((b.by + 3) * W + tx) &&
        !bridgeTiles.has((b.by + 4) * W + tx)
      ) {
        if (grid[b.by + 3][tx] === MAT.GRASS) grid[b.by + 3][tx] = MAT.ROAD;
        if (grid[b.by + 4][tx] === MAT.GRASS) grid[b.by + 4][tx] = MAT.ROAD;
      }
    }
  }

  const carveRoadBetween = (start, goal, tier = 'arterial', name = '石板路', options = {}) => {
    const forbiddenTiles = options.forbiddenTiles || null;
    if (!canCarveRoadCell(start.x, start.y) || !canCarveRoadCell(goal.x, goal.y)) return false;
    if (forbiddenTiles && (forbiddenTiles.has(start.y * W + start.x) || forbiddenTiles.has(goal.y * W + goal.x))) {
      return false;
    }
    const total = W * H;
    const gScore = new Float32Array(total).fill(Infinity);
    const cameFrom = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const sIdx = start.y * W + start.x;
    const eIdx = goal.y * W + goal.x;
    gScore[sIdx] = 0;

    const heap = [{ idx: sIdx, x: start.x, y: start.y, f: Math.abs(start.x - goal.x) + Math.abs(start.y - goal.y) }];
    const pushH = (n) => {
      heap.push(n);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].f <= heap[i].f) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const popH = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        while (i < heap.length) {
          let best = i;
          const l = i * 2 + 1;
          const r = l + 1;
          if (l < heap.length && heap[l].f < heap[best].f) best = l;
          if (r < heap.length && heap[r].f < heap[best].f) best = r;
          if (best === i) break;
          [heap[best], heap[i]] = [heap[i], heap[best]];
          i = best;
        }
      }
      return top;
    };

    let reached = false;
    while (heap.length > 0) {
      const cur = popH();
      if (cur.idx === eIdx) {
        reached = true;
        break;
      }
      if (closed[cur.idx]) continue;
      closed[cur.idx] = 1;

      for (const [dx, dy] of ORTH_DELTAS) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (!canCarveRoadCell(nx, ny)) continue;
        const nIdx = ny * W + nx;
        if (closed[nIdx] || (forbiddenTiles && forbiddenTiles.has(nIdx))) continue;

        const m = grid[ny][nx];
        let stepCost = 1.0;
        if (bridgeTiles.has(nIdx)) stepCost = 0.22;
        else if (m === MAT.ROAD) stepCost = 0.32;
        else if (m === MAT.PLAZA) stepCost = tier === 'ring' ? 5.2 : 0.30;
        else if (m === MAT.DIRT) stepCost = 0.55;

        // 星夜晶林林间小径附带轻度有机蜿蜒偏置，拉开与书院方整轴线的路网形态
        if (theme === 'starlit_woods' && m === MAT.GRASS) {
          stepCost += Math.sin(nx * 0.37 + ny * 0.29) * 0.22;
        }

        // 外环街巷主动保持在广场外侧 ≥2 格成环，避免紧贴广场擦边或穿心退化
        if (
          tier === 'ring' &&
          nx >= plazaBox.x0 - 2 &&
          nx <= plazaBox.x1 + 2 &&
          ny >= plazaOuterY0 - 2 &&
          ny <= plazaOuterY1 + 2
        ) {
          stepCost += 4.8;
        }
        // 主干道接近核心广场时优先沿十字正中轴线正交汇入，使路与广场衔接端正利落
        if (
          tier === 'arterial' &&
          nx >= plazaBox.x0 - 3 &&
          nx <= plazaBox.x1 + 3 &&
          ny >= plazaOuterY0 - 3 &&
          ny <= plazaOuterY1 + 3 &&
          (Math.abs(nx - pcx) <= 1 || Math.abs(ny - pcy) <= 1)
        ) {
          stepCost -= 0.14;
        }

        const hasBuddy =
          canCarveRoadCell(nx + (dy !== 0 ? 1 : 0), ny + (dx !== 0 ? 1 : 0)) ||
          canCarveRoadCell(nx - (dy !== 0 ? 1 : 0), ny - (dx !== 0 ? 1 : 0));
        if (!hasBuddy && !bridgeTiles.has(nIdx)) stepCost += 1.05;

        let turnPen = 0;
        const pIdx = cameFrom[cur.idx];
        if (pIdx !== -1) {
          const px = pIdx % W;
          const py = Math.floor(pIdx / W);
          if (cur.x - px !== dx || cur.y - py !== dy) {
            turnPen = theme === 'starlit_woods' ? 1.35 : 2.25;
          }
        }

        const ng = gScore[cur.idx] + stepCost + turnPen;
        if (ng < gScore[nIdx]) {
          cameFrom[nIdx] = cur.idx;
          gScore[nIdx] = ng;
          const h = (Math.abs(nx - goal.x) + Math.abs(ny - goal.y)) * 0.25;
          pushH({ idx: nIdx, x: nx, y: ny, f: ng + h });
        }
      }
    }

    if (!reached) return false;

    const rawCells = [];
    let k = eIdx;
    while (k !== -1) {
      rawCells.push([k % W, Math.floor(k / W)]);
      if (k === sIdx) break;
      k = cameFrom[k];
    }
    rawCells.reverse();

    const paintCell = (tx, ty) => {
      if (!canCarveRoadCell(tx, ty)) return false;
      const idx = ty * W + tx;
      if (bridgeTiles.has(idx)) return false;
      if (grid[ty][tx] === MAT.GRASS || grid[ty][tx] === MAT.DIRT) {
        grid[ty][tx] = MAT.ROAD;
      }
      return grid[ty][tx] === MAT.ROAD || grid[ty][tx] === MAT.PLAZA;
    };

    // 顺着行进法线方向统一拓宽为规整 2 格石板街，转折处自动补齐 2×2 方角，彻底告别 1 格锯齿阶梯
    for (let i = 0; i < rawCells.length; i += 1) {
      const [cx, cy] = rawCells[i];
      if (bridgeTiles.has(cy * W + cx)) continue;
      paintCell(cx, cy);

      const prev = rawCells[Math.max(0, i - 1)];
      const next = rawCells[Math.min(rawCells.length - 1, i + 1)];
      const moveH = prev[1] === cy && next[1] === cy && prev[0] !== next[0];
      const moveV = prev[0] === cx && next[0] === cx && prev[1] !== next[1];

      if (!moveH) {
        const xPlusOk = canCarveRoadCell(cx + 1, cy) && !bridgeTiles.has(cy * W + cx + 1);
        const xMinusOk = canCarveRoadCell(cx - 1, cy) && !bridgeTiles.has(cy * W + cx - 1);
        if (xPlusOk) paintCell(cx + 1, cy);
        else if (xMinusOk) paintCell(cx - 1, cy);
      }
      if (!moveV) {
        const yPlusOk = canCarveRoadCell(cx, cy + 1) && !bridgeTiles.has((cy + 1) * W + cx);
        const yMinusOk = canCarveRoadCell(cx, cy - 1) && !bridgeTiles.has((cy - 1) * W + cx);
        if (yPlusOk) paintCell(cx, cy + 1);
        else if (yMinusOk) paintCell(cx, cy - 1);
      }
    }

    if (rawCells.length >= 2) {
      const simplified = [rawCells[0]];
      for (let i = 1; i < rawCells.length - 1; i += 1) {
        const [x0, y0] = simplified[simplified.length - 1];
        const [x1, y1] = rawCells[i];
        const [x2, y2] = rawCells[i + 1];
        if ((x1 - x0 !== x2 - x1 && y1 - y0 !== y2 - y1) || Math.hypot(x1 - x0, y1 - y0) >= 6) {
          simplified.push(rawCells[i]);
        }
      }
      simplified.push(rawCells[rawCells.length - 1]);
      roadSkeleton.push({ tier: tier === 'arterial' ? 'arterial' : 'loop', name, pts: simplified });
    }
    return true;
  };

  const hubCenter = { x: pcx, y: pcy };
  if (!carveRoadBetween({ x: entry.tileX, y: entry.tileY }, hubCenter, 'arterial', '迎宾主干道')) {
    throw new Error('Failed to route entry road');
  }
  if (!carveRoadBetween(hubCenter, { x: exit.tileX, y: exit.tileY }, 'arterial', '跨章出镇大道')) {
    throw new Error('Failed to route exit road');
  }

  // V3 跨水桥两岸独立目的地连网：临时屏蔽本桥桥面，强制两岸各自连向本岸真实建筑/章门或跨桥大环线，杜绝 2×2 盲台！
  const getBridgeDeckSet = (brList) => {
    const s = new Set();
    for (const b of brList) {
      for (let y = b.y0; y <= b.y1; y += 1) {
        for (let x = b.x0; x <= b.x1; x += 1) {
          if (inBounds(x, y)) s.add(y * W + x);
        }
      }
    }
    return s;
  };

  const allRealStops = [
    ...placedBuildings.map((b) => ({ x: b.anchor.x, y: b.anchor.y, label: b.label })),
    { x: entry.tileX, y: entry.tileY, label: '本章入口' },
    { x: exit.tileX, y: exit.tileY, label: '本章出口' },
  ];

  // 同河并列跨桥优先沿外岸串联成滨水长街（如双横桥西岸漫步道、双纵桥南岸漫步道）
  const hCanalBridges = bridges.filter((b) => !b.shoreAnchor && b.orientation === 'h' && b.id.startsWith('bridge_canal_h_'));
  if (hCanalBridges.length >= 2) {
    const bothDecks = getBridgeDeckSet(hCanalBridges);
    carveRoadBetween(hCanalBridges[0].endA, hCanalBridges[1].endA, 'ring', '西岸临水长街', { forbiddenTiles: bothDecks });
    carveRoadBetween(hCanalBridges[0].endB, hCanalBridges[1].endB, 'loop', '东岸临水街', { forbiddenTiles: bothDecks });
  }
  const vCanalBridges = bridges.filter((b) => !b.shoreAnchor && b.orientation === 'v' && b.id.startsWith('bridge_canal_v_'));
  if (vCanalBridges.length >= 2) {
    const bothDecks = getBridgeDeckSet(vCanalBridges);
    carveRoadBetween(vCanalBridges[0].endB, vCanalBridges[1].endB, 'ring', '南岸临水长街', { forbiddenTiles: bothDecks });
    carveRoadBetween(vCanalBridges[0].endA, vCanalBridges[1].endA, 'loop', '北岸临水街', { forbiddenTiles: bothDecks });
  }

  const routeBridgeAbutmentWithoutSelf = (pt, br, isSideA, labelSuffix) => {
    const selfDeck = getBridgeDeckSet([br]);
    const isHoriz = (br.orientation || br.style) === 'h';
    const sameSideFilter = (st) => (isHoriz ? (isSideA ? st.x <= br.x0 : st.x >= br.x1) : (isSideA ? st.y <= br.y0 : st.y >= br.y1));
    const sameSideStops = allRealStops
      .filter(sameSideFilter)
      .sort((a, b) => Math.hypot(a.x - pt.x, a.y - pt.y) - Math.hypot(b.x - pt.x, b.y - pt.y));
    const fallbackStops = allRealStops
      .filter((st) => !sameSideFilter(st))
      .sort((a, b) => Math.hypot(a.x - pt.x, a.y - pt.y) - Math.hypot(b.x - pt.x, b.y - pt.y));

    for (const cand of [...sameSideStops, ...fallbackStops]) {
      if (carveRoadBetween(pt, cand, 'arterial', `${br.label}${labelSuffix}`, { forbiddenTiles: selfDeck })) {
        return true;
      }
    }
    return carveRoadBetween(pt, hubCenter, 'arterial', `${br.label}${labelSuffix}`, { forbiddenTiles: selfDeck });
  };

  for (const br of bridges) {
    if (br.shoreAnchor) {
      const nearestStop = allRealStops.reduce((best, st) =>
        Math.hypot(st.x - br.shoreAnchor.x, st.y - br.shoreAnchor.y) <
        Math.hypot(best.x - br.shoreAnchor.x, best.y - br.shoreAnchor.y)
          ? st
          : best,
      );
      if (!carveRoadBetween(br.shoreAnchor, nearestStop, 'loop', `${br.label}引道`)) {
        carveRoadBetween(br.shoreAnchor, hubCenter, 'loop', `${br.label}引道`);
      }
    } else if (br.endA && br.endB) {
      routeBridgeAbutmentWithoutSelf(br.endA, br, true, '西/北引道');
      routeBridgeAbutmentWithoutSelf(br.endB, br, false, '东/南引道');
    }
  }

  // 4 座核心场馆放射主干道
  const coreBuildings = placedBuildings.filter((b) => b.core);
  for (const b of coreBuildings) {
    if (!carveRoadBetween(hubCenter, b.anchor, 'arterial', `${b.label}大道`)) {
      throw new Error(`Failed to route core hall ${b.id}`);
    }
  }

  // 顺时针极角排序全部核心场馆、民居与副广场，构建真正闭合的外环邻里街巷！
  const ringNodes = [
    ...placedBuildings.map((b) => ({
      id: b.id,
      label: b.label,
      isCottage: !b.core,
      cx: b.cx,
      by: b.by,
      pt: b.anchor,
      leftPt:
        !b.core && canCarveRoadCell(b.cx - 3, b.by + 3)
          ? { x: b.cx - 3, y: b.by + 3 }
          : canCarveRoadCell(b.cx - 2, b.by + 2)
            ? { x: b.cx - 2, y: b.by + 2 }
            : b.anchor,
      rightPt:
        !b.core && canCarveRoadCell(b.cx + 3, b.by + 3)
          ? { x: b.cx + 3, y: b.by + 3 }
          : canCarveRoadCell(b.cx + 2, b.by + 2)
            ? { x: b.cx + 2, y: b.by + 2 }
            : b.anchor,
    })),
    ...pocketPlazas.map((p, idx) => ({
      id: `pocket_${idx + 1}`,
      label: '街角小广场',
      isCottage: false,
      cx: p.cx,
      by: p.cy,
      pt: { x: p.cx, y: p.cy },
      leftPt: { x: p.cx, y: p.cy },
      rightPt: { x: p.cx, y: p.cy },
    })),
  ];
  ringNodes.sort((a, b) => Math.atan2(a.pt.y - pcy, a.pt.x - pcx) - Math.atan2(b.pt.y - pcy, b.pt.x - pcx));

  for (let i = 0; i < ringNodes.length; i += 1) {
    const cur = ringNodes[i];
    const nxt = ringNodes[(i + 1) % ringNodes.length];
    // 根据顺时针去向从民居门前左翼进、右翼出（或反之），自然形成贯通街巷而非单向死胡同
    const goingEast = nxt.pt.x >= cur.pt.x;
    const departPt = cur.isCottage ? (goingEast ? cur.rightPt : cur.leftPt) : cur.pt;
    const arrivePt = nxt.isCottage ? (goingEast ? nxt.leftPt : nxt.rightPt) : nxt.pt;
    if (!carveRoadBetween(departPt, arrivePt, 'ring', `${cur.label}环街`)) {
      carveRoadBetween(cur.pt, nxt.pt, 'loop', `${cur.label}连巷`);
    }
  }

  // 保底校验每栋民居连入主路网，且尽量补一条径向连廊形成更多街区小环
  const cottageBuildings = placedBuildings.filter((b) => !b.core);
  for (let i = 0; i < cottageBuildings.length; i += 1) {
    const b = cottageBuildings[i];
    if (i % 2 === 0) {
      carveRoadBetween(b.anchor, hubCenter, 'loop', `${b.label}内街`);
    }
  }

  if (mineOrigin?.roadAnchor && canCarveRoadCell(mineOrigin.roadAnchor.x, mineOrigin.roadAnchor.y)) {
    const eastNode = ringNodes.reduce((best, n) =>
      Math.hypot(n.pt.x - mineOrigin.roadAnchor.x, n.pt.y - mineOrigin.roadAnchor.y) <
      Math.hypot(best.pt.x - mineOrigin.roadAnchor.x, best.pt.y - mineOrigin.roadAnchor.y)
        ? n
        : best,
    );
    carveRoadBetween(mineOrigin.roadAnchor, eastNode.pt, 'ring', '矿麓探幽径');
    carveRoadBetween(mineOrigin.roadAnchor, hubCenter, 'loop', '矿麓直道');
  }

  // 道路受控平滑与毛刺清理：消除对角断接、填平 3 邻接草地凹齿、补齐 90° 内折角、削平单格路侧毛刺
  const isPavedOrBridge = (x, y) => inBounds(x, y) && (isPavedTileMat(grid[y][x]) || bridgeTiles.has(y * W + x));
  const protectedPaved = new Set([...gateCorridorCells, ...buildingApronSet]);
  for (const br of bridges) {
    for (let y = br.y0 - 2; y <= br.y1 + 2; y += 1) {
      for (let x = br.x0 - 2; x <= br.x1 + 2; x += 1) {
        if (inBounds(x, y)) protectedPaved.add(y * W + x);
      }
    }
  }

  const smoothRoadNetwork = () => {
    for (let pass = 0; pass < 2; pass += 1) {
      for (let y = 1; y < H - 2; y += 1) {
        for (let x = 1; x < W - 2; x += 1) {
          const a = isPavedOrBridge(x, y);
          const b = isPavedOrBridge(x + 1, y);
          const c = isPavedOrBridge(x, y + 1);
          const d = isPavedOrBridge(x + 1, y + 1);
          if (a && d && !b && !c) {
            if (canCarveRoadCell(x + 1, y) && !bridgeTiles.has(y * W + x + 1)) grid[y][x + 1] = MAT.ROAD;
            else if (canCarveRoadCell(x, y + 1) && !bridgeTiles.has((y + 1) * W + x)) grid[y + 1][x] = MAT.ROAD;
          } else if (b && c && !a && !d) {
            if (canCarveRoadCell(x, y) && !bridgeTiles.has(y * W + x)) grid[y][x] = MAT.ROAD;
            else if (canCarveRoadCell(x + 1, y + 1) && !bridgeTiles.has((y + 1) * W + x + 1)) grid[y + 1][x + 1] = MAT.ROAD;
          }
        }
      }
      // 填平路边三面被铺装包围的 1 格草地凹槽，使街道边缘笔直顺滑
      const notchFills = [];
      for (let y = 2; y < H - 2; y += 1) {
        for (let x = 2; x < W - 2; x += 1) {
          if (grid[y][x] !== MAT.GRASS || !canCarveRoadCell(x, y) || bridgeTiles.has(y * W + x)) continue;
          const deg = ORTH_DELTAS.filter(([dx, dy]) => isPavedOrBridge(x + dx, y + dy)).length;
          if (deg >= 3) notchFills.push([x, y]);
        }
      }
      for (const [fx, fy] of notchFills) grid[fy][fx] = MAT.ROAD;

      // 补齐 L 转角单格阶梯凹口
      const cornerFills = [];
      for (let y = 2; y < H - 2; y += 1) {
        for (let x = 2; x < W - 2; x += 1) {
          if (grid[y][x] !== MAT.ROAD) continue;
          const n = isPavedOrBridge(x, y - 1);
          const s = isPavedOrBridge(x, y + 1);
          const w = isPavedOrBridge(x - 1, y);
          const e = isPavedOrBridge(x + 1, y);
          const deg = (n ? 1 : 0) + (s ? 1 : 0) + (w ? 1 : 0) + (e ? 1 : 0);
          if (deg === 2 && !((n && s) || (e && w))) {
            const dx = e ? 1 : -1;
            const dy = s ? 1 : -1;
            if (!isPavedOrBridge(x + dx, y + dy) && canCarveRoadCell(x + dx, y + dy) && !bridgeTiles.has((y + dy) * W + (x + dx))) {
              cornerFills.push([x + dx, y + dy]);
            }
          }
        }
      }
      for (const [fx, fy] of cornerFills) grid[fy][fx] = MAT.ROAD;
    }

    for (let pass = 0; pass < 2; pass += 1) {
      for (let y = 1; y < H - 1; y += 1) {
        for (let x = 1; x < W - 1; x += 1) {
          const idx = y * W + x;
          if (grid[y][x] !== MAT.ROAD || protectedPaved.has(idx) || bridgeTiles.has(idx)) continue;
          const deg = ORTH_DELTAS.filter(([dx, dy]) => isPavedOrBridge(x + dx, y + dy)).length;
          if (deg <= 1) grid[y][x] = MAT.GRASS;
        }
      }
    }
  };
  smoothRoadNetwork();

  // =========================================================================
  // 6.5 田园晴野高密度沿街木栅菜畦（融合 Astra 菜田：紧贴街巷开门 + 满铺逐行菜垄 + 双行缤纷作物带）
  // =========================================================================
  if (theme === 'pastoral_harvest') {
    const targetFarms = resolvedScaleBucket === 'compact' ? 2 : resolvedScaleBucket === 'standard' ? 3 : 4;
    const sizePool =
      resolvedScaleBucket === 'compact'
        ? [[10, 7], [9, 7], [9, 6], [8, 6], [7, 6]]
        : resolvedScaleBucket === 'standard'
          ? [[11, 8], [10, 7], [9, 7], [9, 6], [8, 6]]
          : [[12, 8], [11, 8], [10, 7], [9, 7], [8, 6]];

    const isGardenBoxFree = (fx, fy, fw, fh) => {
      const minY = hasNorthCliff ? 10 : 3;
      if (fx < 3 || fx + fw - 1 > W - 4 || fy < minY || fy + fh - 1 > H - 4) return false;
      for (const other of farmPlots) {
        if (!(fx + fw + 1 < other.x0 - 1 || fx - 2 > other.x1 + 1 || fy + fh + 1 < other.y0 - 1 || fy - 2 > other.y1 + 1)) {
          return false;
        }
      }
      for (let y = fy - 1; y <= fy + fh; y += 1) {
        for (let x = fx - 1; x <= fx + fw; x += 1) {
          if (!inBounds(x, y)) return false;
          const idx = y * W + x;
          if (buildingEnvSet.has(idx) || isWaterTileMat(grid[y][x]) || cliffBlockedCells.has(idx)) return false;
          const insideFence = x >= fx && x <= fx + fw - 1 && y >= fy && y <= fy + fh - 1;
          if (insideFence) {
            if (grid[y][x] !== MAT.GRASS) return false;
            if (buildingHaloSet.has(idx) || buildingApronSet.has(idx) || bridgeTiles.has(idx) || bridgeClearSet.has(idx)) return false;
            if (gateCorridorCells.has(idx) || farmCells.has(idx) || fenceReserveSet.has(idx)) return false;
            if (detailLayer[idx] !== 0 || decoration[idx] !== 0) return false;
          }
        }
      }
      return true;
    };

    const findRoadsideGateForBox = (fx, fy, fw, fh) => {
      const cxMid = fx + Math.floor(fw / 2) - 1;
      const cyMid = fy + Math.floor(fh / 2) - 1;
      for (const d of [1, 2]) {
        const candidates = [];
        // 北侧与南侧顺街门洞
        for (const [side, fenceY, dirY] of [['north', fy, -1], ['south', fy + fh - 1, 1]]) {
          const streetY = fenceY + dirY * d;
          const stepY = fenceY + dirY;
          if (!inBounds(fx, streetY)) continue;
          for (let gx = fx + 2; gx <= fx + fw - 4; gx += 1) {
            const roadHit = isPavedTileMat(grid[streetY][gx]) && isPavedTileMat(grid[streetY][gx + 1]);
            const stepOk =
              d === 1 ||
              (canCarveRoadCell(gx, stepY) &&
                canCarveRoadCell(gx + 1, stepY) &&
                grid[stepY][gx] === MAT.GRASS &&
                grid[stepY][gx + 1] === MAT.GRASS);
            if (roadHit && stepOk) {
              candidates.push({
                side,
                dist: d,
                score: Math.abs(gx - cxMid),
                gateCells: [[gx, fenceY], [gx + 1, fenceY]],
                approachCells: d === 2 ? [[gx, stepY], [gx + 1, stepY]] : [],
                clearCells: [[gx, stepY], [gx + 1, stepY]],
              });
            }
          }
        }
        // 西侧与东侧顺街门洞
        for (const [side, fenceX, dirX] of [['west', fx, -1], ['east', fx + fw - 1, 1]]) {
          const streetX = fenceX + dirX * d;
          const stepX = fenceX + dirX;
          if (!inBounds(streetX, fy)) continue;
          for (let gy = fy + 2; gy <= fy + fh - 4; gy += 1) {
            const roadHit = isPavedTileMat(grid[gy][streetX]) && isPavedTileMat(grid[gy + 1][streetX]);
            const stepOk =
              d === 1 ||
              (canCarveRoadCell(stepX, gy) &&
                canCarveRoadCell(stepX, gy + 1) &&
                grid[gy][stepX] === MAT.GRASS &&
                grid[gy + 1][stepX] === MAT.GRASS);
            if (roadHit && stepOk) {
              candidates.push({
                side,
                dist: d,
                score: Math.abs(gy - cyMid) + 0.4,
                gateCells: [[fenceX, gy], [fenceX, gy + 1]],
                approachCells: d === 2 ? [[stepX, gy], [stepX, gy + 1]] : [],
                clearCells: [[stepX, gy], [stepX, gy + 1]],
              });
            }
          }
        }
        if (candidates.length > 0) {
          candidates.sort((a, b) => a.score - b.score);
          return candidates[0];
        }
      }
      return null;
    };

    const commitAstraGarden = (fx, fy, fw, fh, gateSpec) => {
      const x0 = fx + 1;
      const x1 = fx + fw - 2;
      const y0 = fy + 1;
      const y1 = fy + fh - 2;
      const fp = {
        x0,
        y0,
        x1,
        y1,
        gateSide: gateSpec.side,
        gateCells: gateSpec.gateCells,
        clearCells: gateSpec.clearCells || [],
        cropBeds: [],
        farmerSpots: [],
      };

      for (const [ax, ay] of gateSpec.approachCells || []) {
        if (inBounds(ax, ay)) {
          grid[ay][ax] = MAT.ROAD;
          protectedPaved.add(ay * W + ax);
          noTreeSet.add(ay * W + ax);
        }
      }
      for (const [cx, cy] of [...fp.gateCells, ...fp.clearCells]) {
        if (inBounds(cx, cy)) noTreeSet.add(cy * W + cx);
      }

      const gateKeySet = new Set(fp.gateCells.map(([gx, gy]) => `${gx},${gy}`));
      for (let x = fx; x <= fx + fw - 1; x += 1) {
        for (const ry of [fy, fy + fh - 1]) {
          noTreeSet.add(ry * W + x);
          if (!gateKeySet.has(`${x},${ry}`)) fenceReserveSet.add(ry * W + x);
        }
      }
      for (let y = fy + 1; y <= fy + fh - 2; y += 1) {
        for (const rx of [fx, fx + fw - 1]) {
          noTreeSet.add(y * W + rx);
          if (!gateKeySet.has(`${rx},${y}`)) fenceReserveSet.add(y * W + rx);
        }
      }

      // 内部 100% 满铺沃土 MAT.EARTH + 逐行连续隆起横垄（仅留 1 列田间劳作步道供农人站立照料）
      const iw = x1 - x0 + 1;
      const walkX =
        iw >= 5
          ? (gateSpec.side === 'north' || gateSpec.side === 'south'
              ? clamp(fp.gateCells[0][0], x0 + 2, x1 - 2)
              : Math.floor((x0 + x1) / 2))
          : -1;

      for (let yy = y0; yy <= y1; yy += 1) {
        for (let xx = x0; xx <= x1; xx += 1) {
          grid[yy][xx] = MAT.EARTH;
          farmCells.add(yy * W + xx);
          noTreeSet.add(yy * W + xx);
          if (xx === walkX) {
            fp.farmerSpots.push([xx, yy]);
            continue;
          }
          const isLeftCap = xx === x0 || xx === walkX + 1;
          const isRightCap = xx === x1 || xx === walkX - 1;
          detailLayer[yy * W + xx] = gid(isLeftCap ? S.soil_hl : isRightCap ? S.soil_hr : S.soil_hm);
          const bandGroup = Math.floor((yy - y0) / 2) * 2 + (walkX !== -1 && xx > walkX ? 1 : 0);
          fp.cropBeds.push({ x: xx, y: yy, group: bandGroup });
        }
      }
      farmPlots.push(fp);
    };

    // 第 1 遍：优先挑选紧贴成型的石板街（d = 1..2）的规整菜园矩形，并兼顾四象限分散度
    for (let pass = 0; pass < targetFarms; pass += 1) {
      let best = null;
      let bestScore = -Infinity;
      for (const [fw, fh] of sizePool) {
        for (let fy = hasNorthCliff ? 10 : 4; fy <= H - fh - 4; fy += 1) {
          for (let fx = 4; fx <= W - fw - 4; fx += 1) {
            if (!isGardenBoxFree(fx, fy, fw, fh)) continue;
            const gateSpec = findRoadsideGateForBox(fx, fy, fw, fh);
            if (!gateSpec) continue;
            let minOtherDist = 28;
            for (const other of farmPlots) {
              const d = Math.hypot((fx + fw / 2) - (other.x0 + other.x1) / 2, (fy + fh / 2) - (other.y0 + other.y1) / 2);
              if (d < minOtherDist) minOtherDist = d;
            }
            const areaScore = fw * fh * 0.55;
            const adjBonus = gateSpec.dist === 1 ? 8.0 : 3.0;
            const spreadBonus = Math.min(18, minOtherDist) * 0.65;
            const score = areaScore + adjBonus + spreadBonus - gateSpec.score * 0.4 + rand() * 2.2;
            if (score > bestScore) {
              bestScore = score;
              best = { fx, fy, fw, fh, gateSpec };
            }
          }
        }
        if (best && fw * fh >= 63) break;
      }
      if (best) {
        commitAstraGarden(best.fx, best.fy, best.fw, best.fh, best.gateSpec);
      }
    }

    // 第 2 遍保底：若极紧凑种子下紧邻街道空位不足，自动择优开辟菜园并以笔直支路接入街网
    let routedFallbackRoad = false;
    for (let fallbackTry = 0; fallbackTry < 2 && farmPlots.length < Math.min(2, targetFarms); fallbackTry += 1) {
      let placedFallback = false;
      for (const [fw, fh] of [[9, 6], [8, 6], [7, 6], [7, 5]]) {
        for (let fy = 4; fy <= H - fh - 5 && !placedFallback; fy += 1) {
          for (let fx = 4; fx <= W - fw - 5 && !placedFallback; fx += 1) {
            if (!isGardenBoxFree(fx, fy, fw, fh)) continue;
            const gx = fx + Math.floor(fw / 2) - 1;
            const openNorth = fy > pcy;
            const fenceY = openNorth ? fy : fy + fh - 1;
            const outY = openNorth ? fy - 1 : fy + fh;
            if (!canCarveRoadCell(gx, outY) || !canCarveRoadCell(gx + 1, outY)) continue;
            const gateSpec = {
              side: openNorth ? 'north' : 'south',
              dist: 2,
              gateCells: [[gx, fenceY], [gx + 1, fenceY]],
              approachCells: [[gx, outY], [gx + 1, outY]],
              clearCells: [[gx, outY], [gx + 1, outY]],
            };
            commitAstraGarden(fx, fy, fw, fh, gateSpec);
            if (!carveRoadBetween({ x: gx, y: outY }, hubCenter, 'loop', '农庄田园道')) {
              carveRoadBetween({ x: gx + 1, y: outY }, hubCenter, 'loop', '农庄田园道');
            }
            routedFallbackRoad = true;
            placedFallback = true;
          }
        }
        if (placedFallback) break;
      }
    }
    if (routedFallbackRoad) smoothRoadNetwork();
  }

  // 二次锁死建筑视觉包络为纯草地
  for (const idx of buildingEnvSet) {
    grid[Math.floor(idx / W)][idx % W] = MAT.GRASS;
  }

  // =========================================================================
  // 7. 烘焙地面 Autotile（广场 PLAZA、道路 ROAD 与桥面共享铺装掩码，消除路/桥/广场交界硬路缘！）
  // =========================================================================
  const ground = new Array(W * H).fill(gid(S.grass));
  const waterAnimCells = [];
  const isPavedMaskMatch = (v, nx, ny) => v === MAT.PLAZA || v === MAT.ROAD || bridgeTiles.has(ny * W + nx);

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const m = grid[y][x];
      if (m === MAT.GRASS) {
        ground[y * W + x] = gid(S.grass);
      } else if (m === MAT.PLAZA) {
        let mask = maskOf(grid, W, H, isPavedMaskMatch, x, y);
        if (entry.edge === 'south' && y === H - 1 && Math.abs(x - entry.tileX) <= 1) {
          mask |= (1 << 4);
          if (x > entry.tileX - 1) mask |= (1 << 5);
          if (x < entry.tileX + 1) mask |= (1 << 3);
        }
        ground[y * W + x] = gid(lookupBlob(B.plaza, mask));
      } else if (m === MAT.ROAD) {
        let mask = maskOf(grid, W, H, isPavedMaskMatch, x, y);
        if (entry.edge === 'south' && y === H - 1 && Math.abs(x - entry.tileX) <= 1) {
          mask |= (1 << 4);
          if (x > entry.tileX - 1) mask |= (1 << 5);
          if (x < entry.tileX + 1) mask |= (1 << 3);
        }
        if (exit.edge === 'east' && x === W - 1 && Math.abs(y - exit.tileY) <= 1) {
          mask |= (1 << 2);
          if (y > exit.tileY - 1) mask |= (1 << 1);
          if (y < exit.tileY + 1) mask |= (1 << 3);
        }
        if (entry.edge === 'west' && x === 0 && Math.abs(y - entry.tileY) <= 1) {
          mask |= (1 << 6);
          if (y > entry.tileY - 1) mask |= (1 << 7);
          if (y < entry.tileY + 1) mask |= (1 << 5);
        }
        if (exit.edge === 'north' && y === 0 && Math.abs(x - exit.tileX) <= 1) {
          mask |= (1 << 0);
          if (x > exit.tileX - 1) mask |= (1 << 7);
          if (x < exit.tileX + 1) mask |= (1 << 1);
        }
        ground[y * W + x] = gid(lookupBlob(B.road, mask));
      } else if (m === MAT.DIRT) {
        const mask = maskOf(grid, W, H, (v) => v === MAT.DIRT, x, y);
        ground[y * W + x] = gid(lookupBlob(B.dirt, mask));
      } else if (m === MAT.EARTH) {
        const mask = maskOf(grid, W, H, (v) => v === MAT.EARTH, x, y);
        ground[y * W + x] = gid(lookupBlob(B.earth, mask));
      } else if (m === MAT.WATER || m === MAT.POOL) {
        // 统一将相邻 WATER 与 POOL 视为连续水体计算岸线掩码，并让触达图界的水脉无缝延伸出界
        let mask = maskOf(grid, W, H, (v) => isWaterTileMat(v), x, y);
        if (y === 0) {
          mask |= (1 << 0);
          if (x > 0 && isWaterTileMat(grid[0][x - 1])) mask |= (1 << 7);
          if (x < W - 1 && isWaterTileMat(grid[0][x + 1])) mask |= (1 << 1);
        }
        if (y === H - 1) {
          mask |= (1 << 4);
          if (x > 0 && isWaterTileMat(grid[H - 1][x - 1])) mask |= (1 << 5);
          if (x < W - 1 && isWaterTileMat(grid[H - 1][x + 1])) mask |= (1 << 3);
        }
        if (x === 0) {
          mask |= (1 << 6);
          if (y > 0 && isWaterTileMat(grid[y - 1][0])) mask |= (1 << 7);
          if (y < H - 1 && isWaterTileMat(grid[y + 1][0])) mask |= (1 << 5);
        }
        if (x === W - 1) {
          mask |= (1 << 2);
          if (y > 0 && isWaterTileMat(grid[y - 1][W - 1])) mask |= (1 << 1);
          if (y < H - 1 && isWaterTileMat(grid[y + 1][W - 1])) mask |= (1 << 3);
        }
        const kind = m === MAT.WATER ? 'water' : 'pool';
        ground[y * W + x] = gid(lookupBlob(B[kind], mask));
        waterAnimCells.push({ x, y, kind, mask: canonicalMask(mask) });
      }
    }
  }

  // 水面睡莲点缀
  const LILY_KEYS = ['lily_pink', 'lily_blue', 'lily_a', 'lily_b', 'lily_small', 'lily_tiny'];
  const lilyChance = theme === 'water_boardwalk' ? 0.22 : 0.14;
  for (const wc of waterAnimCells) {
    const idx = wc.y * W + wc.x;
    if (bridgeTiles.has(idx) || detailLayer[idx] !== 0) continue;
    if (wc.mask === 255 && rand() < lilyChance) {
      detailLayer[idx] = gid(S[pick(LILY_KEYS)]);
    }
  }

  // =========================================================================
  // 8. 构建精细碰撞体、建筑实体（含民居按 E 互动与全房型门窗）、桥头净空保护
  // =========================================================================
  const colliders = [];
  const overhangs = [];
  const props = [];
  const animProps = [];
  const lights = [];
  const interactables = [];
  const tileOccupiedBySolid = new Set();
  let nextPropId = 1;

  const keepClearTiles = new Set();
  const markClearRadius = (cx, cy, r = 1) => {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (inBounds(cx + dx, cy + dy)) keepClearTiles.add((cy + dy) * W + (cx + dx));
      }
    }
  };
  markClearRadius(SPAWN.tileX, SPAWN.tileY, 2);
  markClearRadius(entry.tileX, entry.tileY, 2);
  markClearRadius(exit.tileX, exit.tileY, 2);
  markClearRadius(shrine.interactX, shrine.interactY, 1);
  markClearRadius(shrine.spawnX, shrine.spawnY, 1);

  // 所有桥梁及桥头引道外延 2 格与农田大门通道加入 keepClearTiles，杜绝树木/路灯/围栏/果摊堵口
  for (const br of bridges) {
    const padX = br.orientation === 'h' || br.style === 'h' ? 2 : 1;
    const padY = br.orientation === 'v' || br.style === 'v' ? 2 : 1;
    for (let y = br.y0 - padY; y <= br.y1 + padY; y += 1) {
      for (let x = br.x0 - padX; x <= br.x1 + padX; x += 1) {
        if (inBounds(x, y)) keepClearTiles.add(y * W + x);
      }
    }
  }
  for (const fp of farmPlots) {
    for (const [cx, cy] of [...(fp.gateCells || []), ...(fp.clearCells || [])]) {
      if (inBounds(cx, cy)) keepClearTiles.add(cy * W + cx);
    }
  }

  const buildingRecords = [];
  for (const b of placedBuildings) {
    markClearRadius(b.anchor.x, b.anchor.y, 1);
    markClearRadius(b.cx, b.by - 1, 1);

    const hm = manifest.houses[b.houseKey];
    const fb = HOUSE_DOOR_WINDOW_FALLBACKS[b.houseKey];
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

    const rawDoor = hm.door || fb?.door || null;
    const doorSpec = rawDoor
      ? {
          doorKey: rawDoor.doorKey,
          x: Math.round(spriteLeft + rawDoor.dx),
          y: Math.round(spriteTop + rawDoor.dy),
        }
      : null;

    const rawWindows = hm.windows?.length ? hm.windows : (fb?.windows || []);
    const windows = rawWindows.map((w) => ({
      x: Math.round(spriteLeft + w.x),
      y: Math.round(spriteTop + w.y),
      w: w.w,
      h: w.h,
    }));

    buildingRecords.push({
      id: b.id,
      objectName: b.objectName,
      core: b.core,
      houseKey: b.houseKey,
      crestKey: b.crestKey,
      crestOffY: b.crestOffY,
      label: b.label,
      district: b.district,
      purpose: b.purpose,
      mentor: b.mentor || '',
      quote: b.quote || '',
      chapterTopic: b.chapterTopic || topic.title,
      cx: b.cx,
      by: b.by,
      anchor: b.anchor,
      color: b.color,
      spriteX: centerX,
      spriteY: bottomY,
      width: hm.width,
      height: hm.height,
      visualBox: { x: Math.round(visLeft), y: Math.round(visTop), w: Math.round(visW), h: Math.round(visH) },
      wallBox,
      door: doorSpec,
      windows,
    });

    // 核心场馆与邻里民居全部注册交互（走近按 E 探访场馆或阅读屋主风物志）
    interactables.push({
      id: `building_${b.id}`,
      kind: 'building',
      buildingId: b.id,
      label: b.label,
      actionLabel: b.core ? `探访${b.label} (E)` : `串门探看${b.label} (E)`,
      x: b.anchor.x * TILE + 8,
      y: b.anchor.y * TILE + 6,
      tileX: b.anchor.x,
      tileY: b.anchor.y,
      radius: 30,
    });
  }

  // 山崖与水域碰撞体
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const idx = y * W + x;
      if (cliffBlockedCells.has(idx)) {
        colliders.push({ x: x * TILE, y: y * TILE, w: TILE, h: TILE, kind: 'cliff', label: '山崖岩体' });
        tileOccupiedBySolid.add(idx);
      } else if (isWaterTileMat(grid[y][x]) && !bridgeTiles.has(idx)) {
        colliders.push({ x: x * TILE + 2, y: y * TILE + 2, w: TILE - 4, h: TILE - 4, kind: 'water', label: '水域岸线' });
        tileOccupiedBySolid.add(idx);
      }
    }
  }

  interactables.push({
    id: 'chapter_entry',
    kind: 'chapter_portal',
    portalRole: 'entry',
    label: `第 ${chapterIndex} 章入口 · 返回上一章`,
    actionLabel: '返回上一章 (E)',
    x: entry.tileX * TILE + 8,
    y: entry.tileY * TILE + 8,
    tileX: entry.tileX,
    tileY: entry.tileY,
    radius: 30,
  });
  interactables.push({
    id: 'chapter_exit',
    kind: 'chapter_portal',
    portalRole: 'exit',
    label: `第 ${chapterIndex} 章出口 · 前往下一章`,
    actionLabel: '前往下一章 (E)',
    x: exit.tileX * TILE + 8,
    y: exit.tileY * TILE + 8,
    tileX: exit.tileX,
    tileY: exit.tileY,
    radius: 30,
  });

  // 安全摆件放置器
  const tryPlaceProp = (opts) => {
    const meta = manifest.props[opts.spriteKey];
    if (!meta) return false;
    const px = opts.px ?? (opts.tx * TILE + 8);
    const py = opts.py ?? ((opts.ty + 1) * TILE);
    const tcx = opts.tx ?? Math.floor(px / TILE);
    const tcy = opts.ty ?? Math.floor((py - 4) / TILE);
    if (!inBounds(tcx, tcy)) return false;
    const idx = tcy * W + tcx;
    if (!opts.forceClear && keepClearTiles.has(idx)) return false;
    if (bridgeTiles.has(idx)) return false;

    const mat = grid[tcy][tcx];
    if (isWaterTileMat(mat)) return false;
    if (opts.solid) {
      if (mat === MAT.ROAD) return false;
      if (mat === MAT.PLAZA && !opts.allowOnPlaza) return false;
      if (buildingEnvSet.has(idx)) return false;
    }

    if (opts.noVisualOverlap) {
      const vBox = {
        x: Math.round(px - meta.width / 2 + 1),
        y: Math.round(py - meta.height + 1),
        w: Math.max(2, meta.width - 2),
        h: Math.max(2, meta.height - 2),
      };
      for (const p of props) {
        if (p.spriteKey === 'town_tiles' || String(p.spriteKey).startsWith('tree_') || p.kind === 'crop') continue;
        const pBox = {
          x: Math.round(p.x - p.width / 2 + 1),
          y: Math.round(p.y - p.height + 1),
          w: Math.max(2, p.width - 2),
          h: Math.max(2, p.height - 2),
        };
        if (rectIntersects(vBox, pBox)) return false;
      }
      if (!opts.allowTouchWall) {
        for (const brRec of buildingRecords) {
          if (rectIntersects(vBox, brRec.visualBox)) return false;
        }
      }
    }

    let cBox = null;
    if (opts.solid) {
      const cw = opts.cw ?? Math.max(8, Math.min(meta.width - 4, 24));
      const ch = opts.ch ?? Math.max(6, Math.min(Math.round(meta.height * 0.45), 14));
      cBox = {
        x: Math.round(px - cw / 2),
        y: Math.round(py - ch - (opts.cyOff ?? 1)),
        w: Math.round(cw),
        h: Math.round(ch),
        kind: opts.colliderKind || 'prop',
        label: opts.label || opts.spriteKey,
        ownerId: opts.ownerId || undefined,
        allowOnPlaza: Boolean(opts.allowOnPlaza),
      };
      const checkPts = [
        [cBox.x + cBox.w / 2, cBox.y + cBox.h / 2],
        [cBox.x + 1, cBox.y + 1],
        [cBox.x + cBox.w - 1, cBox.y + cBox.h - 1],
      ];
      for (const [qx, qy] of checkPts) {
        const qtx = Math.floor(qx / TILE);
        const qty = Math.floor(qy / TILE);
        if (!inBounds(qtx, qty)) return false;
        const qm = grid[qty][qtx];
        if (qm === MAT.ROAD || bridgeTiles.has(qty * W + qtx)) return false;
        if (qm === MAT.PLAZA && (!opts.allowOnPlaza || cBox.kind === 'lamp' || cBox.kind === 'torch')) return false;
      }
      const padBox = { x: cBox.x - 2, y: cBox.y - 2, w: cBox.w + 4, h: cBox.h + 4 };
      if (colliders.some((c) => rectIntersects(padBox, c))) return false;
    }

    const id = opts.id || `prop_${nextPropId++}`;
    props.push({
      id,
      spriteKey: opts.spriteKey,
      x: px,
      y: py,
      depthY: opts.depthY ?? py,
      kind: opts.kind || 'prop',
      label: opts.label || undefined,
      ownerId: opts.ownerId || undefined,
      yardRole: opts.yardRole || undefined,
      interactive: Boolean(opts.interact),
      canopyFade: Boolean(opts.canopyFade),
      width: meta.width,
      height: meta.height,
    });

    if (cBox) {
      cBox.propId = id;
      colliders.push(cBox);
      tileOccupiedBySolid.add(idx);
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
    return true;
  };

  // 传送晶柱（核心广场）
  const placedShrine = tryPlaceProp({
    id: 'teleport_shrine',
    spriteKey: themeSpec.shrineSprite || 'crystal_cyan',
    tx: shrine.tileX,
    ty: shrine.tileY,
    px: shrine.tileX * TILE + 8,
    tyOverride: shrine.tileY,
    py: (shrine.tileY + 1) * TILE - 1,
    solid: true,
    cw: 12,
    ch: 9,
    overhang: true,
    overhangKind: 'tall_prop',
    allowOnPlaza: true,
    forceClear: true,
    kind: 'shrine',
    label: '传送晶柱',
    light: {
      radius: 50,
      color: themeSpec.shrineSprite === 'crystal_amber' ? 0xffcb78 : 0x8be4f5,
      alpha: 0.62,
      flicker: 0.08,
      alwaysOn: true,
      kind: themeSpec.shrineSprite === 'crystal_amber' ? 'fire' : 'arcane',
    },
    interact: {
      kind: 'chapter_portal',
      portalRole: 'shrine',
      label: '跨章传送晶柱',
      actionLabel: '开启跨章传送晶柱 (E)',
      radius: 30,
    },
  });
  if (!placedShrine) throw new Error('Failed to place teleport_shrine');

  // 广场核心轻互动（许愿泉井、导览牌、木长椅）
  tryPlaceProp({
    id: 'plaza_well',
    spriteKey: 'well_full',
    tx: pcx,
    ty: pcy,
    px: pcx * TILE + 8,
    py: (pcy + 1) * TILE + 2,
    solid: true,
    cw: 24, // 保留原放置占位，避免改变相同种子的布局。
    ch: 14,
    colliderKind: 'landmark',
    allowOnPlaza: true,
    label: '中心许愿泉井',
    interact: {
      kind: 'well',
      label: `${themeSpec.name}许愿井`,
      actionLabel: '投币许愿',
      radius: 30,
    },
  });

  tryPlaceProp({
    id: 'plaza_noticeboard',
    spriteKey: 'noticeboard',
    tx: plazaBox.x0 + 1,
    ty: plazaBox.y0 + 1,
    px: (plazaBox.x0 + 1) * TILE + 10,
    py: (plazaBox.y0 + 2) * TILE - 1,
    solid: true,
    cw: 24,
    ch: 10,
    allowOnPlaza: true,
    label: '章节导览告示牌',
    interact: {
      kind: 'sign',
      label: `第 ${chapterIndex} 章导览牌`,
      actionLabel: '阅读章节导览',
      radius: 28,
      messages: [
        `第 ${chapterIndex} 章《${topic.title}》· 地貌主题【${themeSpec.name}】（尺幅 ${W}×${H}，种子 ${seed}）。`,
        `学习建议：${topic.summary} 四座核心场馆与邻里民居已由外环石板街串联，点击小地图或名牌即可沿路寻路。`,
        `跨章通行：在广场与「传送晶柱」互动可直达任意章节，走到本章出入口按 {key:interact} 也可无缝连走切换！`,
      ],
    },
  });

  tryPlaceProp({
    id: 'bench_plaza_w',
    spriteKey: 'bench_back',
    tx: plazaBox.x0 + 1,
    ty: plazaBox.y1,
    solid: true,
    cw: 20,
    ch: 8,
    allowOnPlaza: true,
    label: '广场木长椅',
    interact: {
      kind: 'rest',
      label: '广场木长椅',
      actionLabel: '在长椅小憩',
      radius: 26,
      messages: [
        `你在${themeSpec.name}广场的长椅上坐下，微风拂面，刚学过的《${topic.title}》思路渐渐清晰。`,
        '远处的飞鸟轻轻跃动，休息半分钟再继续挑战编程练习吧。',
      ],
    },
  });

  // 出入口界碑灯柱
  for (const [gate, roleLabel] of [[entry, '本章入口界碑'], [exit, '本章出口界碑']]) {
    const offsets = gate.edge === 'south' || gate.edge === 'north'
      ? [[-2, 0], [2, 0], [-2, -1], [2, -1]]
      : [[0, -2], [0, 2], [-1, -2], [-1, 2]];
    for (const [dx, dy] of offsets) {
      const gx = gate.tileX + dx;
      const gy = gate.tileY + dy;
      if (inBounds(gx, gy) && grid[gy][gx] === MAT.GRASS) {
        if (
          tryPlaceProp({
            spriteKey: 'sign_post',
            tx: gx,
            ty: gy,
            solid: true,
            cw: 10,
            ch: 7,
            overhang: true,
            label: roleLabel,
            light: { radius: 40, color: 0x8be4f5, alpha: 0.54, flicker: 0.07, alwaysOn: true, kind: 'arcane' },
          })
        ) {
          break;
        }
      }
    }
  }

  // =========================================================================
  // 9. 围栏院落（农田三面半闭合木栅 + 民居双翼围合庭院 + 0 孤桩强制清理）
  // =========================================================================
  const fenceGrid = makeGrid(W, H, 0);
  const fenceOwnerGrid = makeGrid(W, H, '');
  const themeFenceKind = themeSpec.fenceKind === 2 ? 2 : 1;

  const canMarkFenceAt = (x, y, ignoreHalo = false) => {
    if (!inBounds(x, y)) return false;
    const idx = y * W + x;
    if (grid[y][x] !== MAT.GRASS) return false;
    if (buildingEnvSet.has(idx) || keepClearTiles.has(idx)) return false;
    if (!ignoreHalo && buildingHaloSet.has(idx)) return false;
    if (tileOccupiedBySolid.has(idx) || bridgeTiles.has(idx) || bridgeClearSet.has(idx)) return false;
    const box = { x: x * TILE + 2, y: y * TILE + 5, w: 12, h: 10 };
    if (colliders.some((c) => rectIntersects(box, c))) return false;
    return true;
  };

  const tryMarkFence = (x, y, ftype, ignoreHalo = false, ownerId = '') => {
    if (!canMarkFenceAt(x, y, ignoreHalo)) return false;
    fenceGrid[y][x] = ftype;
    if (ownerId) fenceOwnerGrid[y][x] = ownerId;
    return true;
  };

  // 1) 农田四面完整闭合木栅栏（仅留朝向街道的 2 格顺街院门缺口）
  for (const fp of farmPlots) {
    const gateKeySet = new Set((fp.gateCells || []).map(([gx, gy]) => `${gx},${gy}`));
    for (let x = fp.x0 - 1; x <= fp.x1 + 1; x += 1) {
      if (!gateKeySet.has(`${x},${fp.y0 - 1}`)) tryMarkFence(x, fp.y0 - 1, 1, false, `farm_${fp.x0}_${fp.y0}`);
      if (!gateKeySet.has(`${x},${fp.y1 + 1}`)) tryMarkFence(x, fp.y1 + 1, 1, false, `farm_${fp.x0}_${fp.y0}`);
    }
    for (let y = fp.y0; y <= fp.y1; y += 1) {
      if (!gateKeySet.has(`${fp.x0 - 1},${y}`)) tryMarkFence(fp.x0 - 1, y, 1, false, `farm_${fp.x0}_${fp.y0}`);
      if (!gateKeySet.has(`${fp.x1 + 1},${y}`)) tryMarkFence(fp.x1 + 1, y, 1, false, `farm_${fp.x0}_${fp.y0}`);
    }
  }

  // 2) 星夜晶林广场四角石矮墙
  if (theme === 'starlit_woods') {
    const wx0 = plazaBox.x0 - 2;
    const wx1 = plazaBox.x1 + 2;
    const wy0 = plazaOuterY0 - 2;
    const wy1 = plazaOuterY1 + 2;
    for (const [cxCorner, cyCorner, sx, sy] of [
      [wx0, wy0, 1, 1],
      [wx1, wy0, -1, 1],
      [wx0, wy1, 1, -1],
      [wx1, wy1, -1, -1],
    ]) {
      const cells = [[cxCorner, cyCorner], [cxCorner + sx, cyCorner], [cxCorner, cyCorner + sy]];
      if (cells.every(([fx, fy]) => canMarkFenceAt(fx, fy))) {
        for (const [fx, fy] of cells) {
          fenceGrid[fy][fx] = 2;
          fenceOwnerGrid[fy][fx] = 'plaza_wall';
        }
      }
    }
  }

  // 3) 每栋居民房子配套双翼围合温馨小院（左翼 + 右翼连续 4~7 格篱墙，围出可站立院心与朝路院门）
  for (const b of placedBuildings) {
    if (b.core) continue;
    const { tx0, tx1 } = b.env;
    const plan = cottageYardPlans.get(b.id);

    const leftWingCandidates = [
      ...(plan?.left ? [plan.left.fences] : []),
      [[tx0 - 1, b.by - 2], [tx0 - 2, b.by - 2], [tx0 - 2, b.by - 1], [tx0 - 2, b.by], [tx0 - 2, b.by + 1], [tx0 - 2, b.by + 2], [tx0 - 1, b.by + 2]],
      [[tx0 - 1, b.by - 2], [tx0 - 2, b.by - 2], [tx0 - 2, b.by - 1], [tx0 - 2, b.by], [tx0 - 2, b.by + 1], [tx0 - 1, b.by + 1]],
      [[tx0 - 1, b.by - 2], [tx0 - 1, b.by - 1], [tx0 - 1, b.by], [tx0 - 1, b.by + 1]],
      [[tx0 - 2, b.by - 1], [tx0 - 2, b.by], [tx0 - 2, b.by + 1], [tx0 - 1, b.by + 1]],
      [[tx0 - 1, b.by - 2], [tx0 - 1, b.by - 1], [tx0 - 1, b.by]],
    ];
    for (const pat of leftWingCandidates) {
      if (pat.every(([fx, fy]) => canMarkFenceAt(fx, fy, true) && fenceGrid[fy][fx] === 0)) {
        for (const [fx, fy] of pat) {
          fenceGrid[fy][fx] = themeFenceKind;
          fenceOwnerGrid[fy][fx] = b.id;
        }
        break;
      }
    }

    const rightWingCandidates = [
      ...(plan?.right ? [plan.right.fences] : []),
      [[tx1 + 1, b.by - 2], [tx1 + 2, b.by - 2], [tx1 + 2, b.by - 1], [tx1 + 2, b.by], [tx1 + 2, b.by + 1], [tx1 + 2, b.by + 2], [tx1 + 1, b.by + 2]],
      [[tx1 + 1, b.by - 2], [tx1 + 2, b.by - 2], [tx1 + 2, b.by - 1], [tx1 + 2, b.by], [tx1 + 2, b.by + 1], [tx1 + 1, b.by + 1]],
      [[tx1 + 1, b.by - 2], [tx1 + 1, b.by - 1], [tx1 + 1, b.by], [tx1 + 1, b.by + 1]],
      [[tx1 + 2, b.by - 1], [tx1 + 2, b.by], [tx1 + 2, b.by + 1], [tx1 + 1, b.by + 1]],
      [[tx1 + 1, b.by - 2], [tx1 + 1, b.by - 1], [tx1 + 1, b.by]],
    ];
    for (const pat of rightWingCandidates) {
      if (pat.every(([fx, fy]) => canMarkFenceAt(fx, fy, true) && fenceGrid[fy][fx] === 0)) {
        for (const [fx, fy] of pat) {
          fenceGrid[fy][fx] = themeFenceKind;
          fenceOwnerGrid[fy][fx] = b.id;
        }
        break;
      }
    }
  }

  // 4) 烘焙前循环清理全部 mask === 0（无同类型正交邻居）孤桩，确保孤桩数严格 = 0！
  let removedOrphan = true;
  while (removedOrphan) {
    removedOrphan = false;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const ftype = fenceGrid[y][x];
        if (!ftype) continue;
        const nb = ORTH_DELTAS.filter(([dx, dy]) => inBounds(x + dx, y + dy) && fenceGrid[y + dy][x + dx] === ftype).length;
        if (nb === 0) {
          fenceGrid[y][x] = 0;
          fenceOwnerGrid[y][x] = '';
          removedOrphan = true;
        }
      }
    }
  }

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const ftype = fenceGrid[y][x];
      if (!ftype) continue;
      const mask = maskOf(fenceGrid, W, H, (v) => v === ftype, x, y);
      const table = ftype === 2 ? B.fence_stone : B.fence_wood;
      const tileIdx = lookupBlob(table, mask);
      const ownerId = fenceOwnerGrid[y][x] || undefined;
      props.push({
        id: `fence_${x}_${y}`,
        spriteKey: 'town_tiles',
        tileFrame: tileIdx,
        x: x * TILE + 8,
        y: (y + 1) * TILE,
        depthY: (y + 1) * TILE - 2,
        kind: ftype === 2 ? 'stone_wall' : 'wood_fence',
        ownerId,
        width: TILE,
        height: TILE,
      });
      colliders.push({
        x: x * TILE + 2,
        y: y * TILE + 5,
        w: 12,
        h: 10,
        kind: 'fence',
        ownerId,
        label: ftype === 2 ? '星林石矮墙' : '田园木栅栏',
      });
      tileOccupiedBySolid.add(y * W + x);
    }
  }

  // =========================================================================
  // 10. 民居专属庭院生活配套（独立防叠压槽位：花盆 / 专属院灯 / 信箱 / 庭院家具 + 真实落地记录）
  // =========================================================================
  const LAMP_BULB_OFFSET = {
    lamp_01: { x: 0, y: 18 },
    lamp_02: { x: 0, y: 19 },
    lamp_03: { x: 0, y: 18 },
    hanging_lamp: { x: 0, y: 20 },
  };
  const placedLampPts = [];

  // 所有场馆与民居墙角对称花盆（避开门窗正前方视线，确保夜窗暖光与门扇 100% 无遮挡）
  for (const b of buildingRecords) {
    const pLeftX = b.wallBox.x + 1;
    const pRightX = b.wallBox.x + b.wallBox.w - 1;
    let pots = 0;
    if (
      tryPlaceProp({
        spriteKey: b.core ? 'potted_plant_08' : 'potted_plant_07',
        px: pLeftX,
        py: b.spriteY + 2,
        tx: Math.floor(pLeftX / TILE),
        ty: b.by,
        solid: false,
        forceClear: true,
        noVisualOverlap: true,
        allowTouchWall: true,
        ownerId: b.id,
        yardRole: 'flowerpot',
        label: '门前花盆',
      })
    ) {
      pots += 1;
    }
    if (
      tryPlaceProp({
        spriteKey: b.core ? 'potted_plant_09' : 'potted_plant_08',
        px: pRightX,
        py: b.spriteY + 2,
        tx: Math.floor(pRightX / TILE),
        ty: b.by,
        solid: false,
        forceClear: true,
        noVisualOverlap: true,
        allowTouchWall: true,
        ownerId: b.id,
        yardRole: 'flowerpot',
        label: '门前花盆',
      })
    ) {
      pots += 1;
    }
    b._flowerpotCount = pots;
  }

  // 每栋民居分区配置：1 盏温馨院灯（左后院槽）+ 1 只信箱（院门侧槽）+ 1 件生活微件（右院槽），0 贴图叠压！
  const THEME_YARD_LIFE_PROPS = {
    spring_academy: [
      { key: 'stool', cw: 10, ch: 7, label: '书院木圆凳' },
      { key: 'bench_v', cw: 10, ch: 9, label: '院落长椅' },
      { key: 'barrel_02', cw: 11, ch: 8, label: '春茗茶木桶' },
      { key: 'table_cloth', cw: 20, ch: 9, label: '书院茶桌' },
    ],
    cascade_foothills: [
      { key: 'log_stack', cw: 12, ch: 9, label: '松木柴堆' },
      { key: 'barrel_02', cw: 11, ch: 8, label: '山泉储水桶' },
      { key: 'stool', cw: 10, ch: 7, label: '山居原木凳' },
      { key: 'bench_v', cw: 10, ch: 9, label: '山居木椅' },
    ],
    water_boardwalk: [
      { key: 'bucket_water', cw: 9, ch: 7, label: '汲水木桶' },
      { key: 'barrel_04', cw: 11, ch: 8, label: '水榭储物桶' },
      { key: 'stool', cw: 10, ch: 7, label: '临水圆木凳' },
      { key: 'table_cloth', cw: 20, ch: 9, label: '水乡茶圆桌' },
    ],
    pastoral_harvest: [
      { key: 'barrel_01', cw: 11, ch: 8, label: '丰收果木桶' },
      { key: 'crate_07', cw: 12, ch: 8, label: '果蔬木箱' },
      { key: 'bucket_water', cw: 9, ch: 7, label: '菜畦浇水桶' },
      { key: 'bench_v', cw: 10, ch: 9, label: '农院乘凉椅' },
    ],
    starlit_woods: [
      { key: 'crate_02', cw: 12, ch: 8, label: '晶石储物箱' },
      { key: 'log_stack', cw: 12, ch: 9, label: '林间柴堆' },
      { key: 'stool', cw: 10, ch: 7, label: '观星木圆凳' },
      { key: 'bench_v', cw: 10, ch: 9, label: '观星长椅' },
    ],
  };

  for (let cIdx = 0; cIdx < buildingRecords.length; cIdx += 1) {
    const b = buildingRecords[cIdx];
    if (b.core) continue;
    const pmeta = placedBuildings.find((pb) => pb.id === b.id);
    const { tx0, tx1 } = pmeta.env;

    // 专属分离槽位：灯在左后/侧院、信箱在朝路院门旁、生活家具在右院，全部启用 noVisualOverlap 严控 0 叠压
    const lampSlots = [
      { tx: tx0 - 1, ty: b.by - 1, px: (tx0 - 1) * TILE + 6, py: b.by * TILE },
      { tx: tx0 - 1, ty: b.by, px: (tx0 - 1) * TILE + 6, py: (b.by + 1) * TILE - 1 },
      { tx: tx1 + 1, ty: b.by - 1, px: (tx1 + 1) * TILE + 10, py: b.by * TILE },
      { tx: tx0 - 1, ty: b.by + 1, px: (tx0 - 1) * TILE + 6, py: (b.by + 2) * TILE + 2 },
      { tx: tx1 + 1, ty: b.by + 1, px: (tx1 + 1) * TILE + 10, py: (b.by + 2) * TILE + 2 },
      { tx: tx0 - 2, ty: b.by + 3, px: (tx0 - 2) * TILE + 8, py: (b.by + 4) * TILE },
      { tx: tx1 + 2, ty: b.by + 3, px: (tx1 + 2) * TILE + 8, py: (b.by + 4) * TILE },
      { tx: tx0 - 3, ty: b.by + 1, px: (tx0 - 3) * TILE + 8, py: (b.by + 2) * TILE },
      { tx: tx1 + 3, ty: b.by + 1, px: (tx1 + 3) * TILE + 8, py: (b.by + 2) * TILE },
    ];

    const mailSlots = [
      { tx: tx0, ty: b.by + 1, px: tx0 * TILE + 7, py: (b.by + 2) * TILE + 2 },
      ...(tx1 >= b.cx + 2 ? [{ tx: tx1, ty: b.by + 1, px: tx1 * TILE + 9, py: (b.by + 2) * TILE + 2 }] : []),
      { tx: tx0 - 1, ty: b.by + 1, px: (tx0 - 1) * TILE + 8, py: (b.by + 2) * TILE + 2 },
      { tx: tx1 + 1, ty: b.by + 1, px: (tx1 + 1) * TILE + 8, py: (b.by + 2) * TILE + 2 },
      { tx: b.cx - 2, ty: b.by + 1, px: (b.cx - 2) * TILE + 7, py: (b.by + 2) * TILE + 2 },
      { tx: b.cx + 2, ty: b.by + 1, px: (b.cx + 2) * TILE + 9, py: (b.by + 2) * TILE + 2 },
      { tx: tx0 - 1, ty: b.by + 2, px: (tx0 - 1) * TILE + 8, py: (b.by + 3) * TILE },
      { tx: tx1 + 1, ty: b.by + 2, px: (tx1 + 1) * TILE + 8, py: (b.by + 3) * TILE },
      { tx: tx0 - 2, ty: b.by + 2, px: (tx0 - 2) * TILE + 8, py: (b.by + 3) * TILE },
      { tx: tx1 + 2, ty: b.by + 2, px: (tx1 + 2) * TILE + 8, py: (b.by + 3) * TILE },
    ];

    const lifeSlots = [
      { tx: tx1 + 1, ty: b.by - 1, px: (tx1 + 1) * TILE + 10, py: b.by * TILE },
      { tx: tx1 + 1, ty: b.by, px: (tx1 + 1) * TILE + 10, py: (b.by + 1) * TILE },
      { tx: tx1 + 1, ty: b.by + 1, px: (tx1 + 1) * TILE + 10, py: (b.by + 2) * TILE + 2 },
      { tx: tx0 - 1, ty: b.by, px: (tx0 - 1) * TILE + 6, py: (b.by + 1) * TILE },
      { tx: tx0 - 1, ty: b.by + 1, px: (tx0 - 1) * TILE + 6, py: (b.by + 2) * TILE + 2 },
      { tx: tx0 - 1, ty: b.by - 1, px: (tx0 - 1) * TILE + 6, py: b.by * TILE },
    ];

    // 1) 庭院门灯
    const lampKey = theme === 'water_boardwalk' ? 'hanging_lamp' : pick(['lamp_01', 'lamp_02', 'lamp_03']);
    const bulb = LAMP_BULB_OFFSET[lampKey] || { x: 0, y: 18 };
    let placedLamp = false;
    for (const sl of lampSlots) {
      if (!inBounds(sl.tx, sl.ty) || grid[sl.ty][sl.tx] !== MAT.GRASS) continue;
      if (
        tryPlaceProp({
          spriteKey: lampKey,
          tx: sl.tx,
          ty: sl.ty,
          px: sl.px,
          py: sl.py,
          solid: true,
          cw: 6,
          ch: 6,
          overhang: true,
          overhangKind: 'tall_prop',
          colliderKind: 'lamp',
          noVisualOverlap: true,
          ownerId: b.id,
          yardRole: 'lamp',
          label: `${b.label}院灯`,
          lightXOff: bulb.x,
          lightYOff: bulb.y,
          light: { radius: 44, color: 0xffcf7a, alpha: 0.68, flicker: 0.05, kind: 'lamp' },
        })
      ) {
        placedLampPts.push([sl.tx, sl.ty]);
        placedLamp = true;
        break;
      }
    }

    // 2) 邻里信箱（可交互阅读邻里便签）
    const mailKey = cIdx % 2 === 0 ? 'mailbox_red' : 'mailbox_blue';
    let placedMail = false;
    for (const sl of mailSlots) {
      if (!inBounds(sl.tx, sl.ty) || grid[sl.ty][sl.tx] !== MAT.GRASS) continue;
      if (
        tryPlaceProp({
          spriteKey: mailKey,
          tx: sl.tx,
          ty: sl.ty,
          px: sl.px,
          py: sl.py,
          solid: true,
          cw: 8,
          ch: 6,
          noVisualOverlap: true,
          ownerId: b.id,
          yardRole: 'mailbox',
          label: `${b.label}信箱`,
          interact: {
            kind: 'sign',
            subKind: 'mailbox',
            ownerId: b.id,
            label: `${b.label} · 邻里信箱`,
            actionLabel: `查看${b.label}信箱`,
            radius: 28,
            messages: [
              `信箱里夹着一张来自【${b.mentor || '热心屋主'}】的明信片：“${b.quote || '祝本章代码一遍过！'}”`,
              `背面还抄着第 ${chapterIndex} 章《${topic.title}》的温习小贴士。`,
            ],
          },
        })
      ) {
        placedMail = true;
        break;
      }
    }

    // 3) 庭院生活家具（圆凳 / 长椅 / 茶桌 / 木桶 / 柴堆）
    const lifeCandidates = THEME_YARD_LIFE_PROPS[theme] || THEME_YARD_LIFE_PROPS.spring_academy;
    const placedFurniture = [];
    for (let k = 0; k < lifeCandidates.length; k += 1) {
      const spec = lifeCandidates[(cIdx + k) % lifeCandidates.length];
      let done = false;
      for (const sl of lifeSlots) {
        if (!inBounds(sl.tx, sl.ty) || grid[sl.ty][sl.tx] !== MAT.GRASS) continue;
        if (
          tryPlaceProp({
            spriteKey: spec.key,
            tx: sl.tx,
            ty: sl.ty,
            px: sl.px,
            py: sl.py,
            solid: true,
            cw: spec.cw,
            ch: spec.ch,
            noVisualOverlap: true,
            ownerId: b.id,
            yardRole: 'furniture',
            label: spec.label,
          })
        ) {
          placedFurniture.push(spec.label);
          done = true;
          break;
        }
      }
      if (done) break;
    }

    // 4) 核查本户真实落地的庭院围栏与道具列表，写入 yardFeatures 与动态说明，确保现场与按 E 文案 100% 一致！
    const ownedFences = props.filter((p) => p.ownerId === b.id && (p.kind === 'wood_fence' || p.kind === 'stone_wall'));
    const hasLeftFence = ownedFences.some((p) => Math.floor(p.x / TILE) <= b.cx - 2);
    const hasRightFence = ownedFences.some((p) => Math.floor(p.x / TILE) >= b.cx + 2);
    const fenceMaterialLabel = themeFenceKind === 2 ? '青石矮墙' : '原木围篱';
    b.yardFeatures = {
      fenceCount: ownedFences.length,
      fenceLabel: fenceMaterialLabel,
      bilateral: hasLeftFence && hasRightFence,
      hasLamp: placedLamp,
      hasMailbox: placedMail,
      mailboxColor: mailKey === 'mailbox_red' ? '红色信箱' : '蓝色信箱',
      flowerpots: b._flowerpotCount || 0,
      furniture: placedFurniture,
    };
    delete b._flowerpotCount;

    const sceneBits = [];
    if (ownedFences.length >= 6 && hasLeftFence && hasRightFence) {
      sceneBits.push(`双翼${fenceMaterialLabel}合围出宽敞前院`);
    } else if (ownedFences.length >= 2) {
      sceneBits.push(`院侧配有${fenceMaterialLabel}`);
    }
    if (placedLamp) sceneBits.push('庭院暖灯静静伫立');
    if (placedFurniture.length > 0) sceneBits.push(`院角置有${placedFurniture.join('、')}`);
    b.yardSummary = sceneBits.length ? `${sceneBits.join('，')}。` : '';

    const noteParts = [`小院已接入外环街巷（门前锚点 ${b.anchor.x}, ${b.anchor.y}）`];
    if (placedMail) {
      noteParts.push(`院口${b.yardFeatures.mailboxColor}可走近按 {key:interact} 阅读邻里明信片`);
    } else if (placedLamp || placedFurniture.length > 0) {
      noteParts.push(`可步入小院近观${[placedLamp ? '院灯' : '', ...placedFurniture].filter(Boolean).join('与')}`);
    }
    b.yardNote = `${noteParts.join('，')}。`;
  }

  // =========================================================================
  // 11. 5 大主题专属场景细节 + 副广场口袋微景
  // =========================================================================
  const CROP_KEYS = [
    'crop_sunflower', 'crop_tomato', 'crop_pumpkin', 'crop_wheat',
    'crop_carrot', 'crop_cabbage', 'crop_strawberry', 'crop_blueberry',
  ];
  for (let fIdx = 0; fIdx < farmPlots.length; fIdx += 1) {
    const fp = farmPlots[fIdx];
    const beds = fp.cropBeds && fp.cropBeds.length > 0 ? fp.cropBeds : [];
    for (const bed of beds) {
      const cKey = CROP_KEYS[(fIdx * 3 + bed.group + attemptSeed) % CROP_KEYS.length];
      tryPlaceProp({
        spriteKey: cKey,
        tx: bed.x,
        ty: bed.y,
        px: bed.x * TILE + 8,
        py: (bed.y + 1) * TILE - 2,
        depthY: (bed.y + 1) * TILE + 1,
        solid: false,
        forceClear: true,
        kind: 'crop',
      });
    }
    const stallCandidates = [];
    for (const sy of [fp.y1 + 2, fp.y0 - 2]) {
      for (let sx = fp.x0 - 1; sx <= fp.x1; sx += 1) stallCandidates.push([sx, sy]);
    }
    for (const [sx, sy] of stallCandidates) {
      const nearGate = [...(fp.gateCells || []), ...(fp.clearCells || [])].some(
        ([gx, gy]) => Math.abs(sx - gx) <= 2 && Math.abs(sy - gy) <= 2,
      ) || [...(fp.gateCells || []), ...(fp.clearCells || [])].some(
        ([gx, gy]) => Math.abs(sx + 2 - gx) <= 1 && Math.abs(sy - gy) <= 2,
      );
      if (nearGate) continue;
      if (inBounds(sx, sy) && grid[sy][sx] === MAT.GRASS) {
        if (
          tryPlaceProp({
            id: `market_stall_${fIdx}`,
            spriteKey: 'market_stall',
            tx: sx,
            ty: sy,
            solid: true,
            cw: 22,
            ch: 10,
            overhang: true,
            label: '鲜果市集摊',
            interact: {
              kind: 'sign',
              label: '田园鲜果市集摊',
              actionLabel: '逛逛鲜果摊',
              radius: 30,
              messages: [
                '木摊上整齐摆着刚采摘的向日葵籽、甜草莓与饱满南瓜，果香清甜怡人。',
                '摊边挂着农人手写的小木牌：“写代码累了就来尝颗浆果，补充一点甜度！”',
              ],
            },
          })
        ) {
          for (let my = sy - 1; my <= sy + 3; my += 1) {
            for (let mx = sx - 2; mx <= sx + 2; mx += 1) {
              if (inBounds(mx, my)) noTreeSet.add(my * W + mx);
            }
          }
          tryPlaceProp({ spriteKey: 'barrel_04', tx: sx + 2, ty: sy, solid: true, cw: 11, ch: 8, label: '果园木桶' });
          break;
        }
      }
    }
  }

  // 飞瀑山麓：瀑布三叠动态水流（y=5..7 紧接 y=1..4 崖顶高山源泉潭与 y=8..11 深潭）、水花、矿洞蓝焰火把与晶石
  if (theme === 'cascade_foothills') {
    for (const fx of waterfallColumns) {
      for (const wx of [fx, fx + 1]) {
        for (const wy of [5, 6, 7]) {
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
          y: 9 * TILE,
          depthY: 9 * TILE + 4,
          kind: 'waterfall_splash',
        });
      }
      // 崖顶高山源头泉潭岸畔青苔山石，勾勒自然山涧泉口肌理
      for (const [rx, ry, rKey] of [
        [fx - 3, 2, 'rock_01'],
        [fx + 4, 2, 'rock_02'],
        [fx - 2, 1, 'rock_18'],
        [fx + 3, 1, 'rock_03'],
      ]) {
        if (inBounds(rx, ry) && grid[ry][rx] === MAT.GRASS) {
          tryPlaceProp({ spriteKey: rKey, tx: rx, ty: ry, solid: false, forceClear: true, label: '高山泉畔青石' });
        }
      }
    }
    if (mineOrigin) {
      for (const [tid, tx] of [['mine_torch_l', mineOrigin.x - 1], ['mine_torch_r', mineOrigin.x + 3]]) {
        const ty = mineOrigin.y + 2;
        if (inBounds(tx, ty) && grid[ty][tx] === MAT.GRASS && !tileOccupiedBySolid.has(ty * W + tx)) {
          const px = tx * TILE + 8;
          const py = (ty + 1) * TILE;
          const box = { x: px - 4, y: py - 7, w: 8, h: 7, kind: 'torch', label: '矿洞幽蓝火把' };
          if (!colliders.some((c) => rectIntersects(box, c))) {
            animProps.push({ id: tid, animKey: 'torch_blue', x: px, y: py, depthY: py, kind: 'torch' });
            colliders.push(box);
            lights.push({ x: px, y: py - 18, radius: 44, color: 0x74d8f2, alpha: 0.62, flicker: 0.14, alwaysOn: true, kind: 'arcane' });
            tileOccupiedBySolid.add(ty * W + tx);
          }
        }
      }
      tryPlaceProp({
        spriteKey: 'crystal_cyan',
        tx: mineOrigin.x + 3,
        ty: mineOrigin.y + 1,
        solid: true,
        cw: 11,
        ch: 8,
        overhang: true,
        label: '山麓青晶簇',
        light: { radius: 36, color: 0x8be4f5, alpha: 0.54, flicker: 0.10, alwaysOn: true, kind: 'arcane' },
      });
      interactables.push({
        id: 'cascade_mine_mouth',
        kind: 'sign',
        label: '寒翠晶石矿洞',
        actionLabel: '探望晶石矿洞 (E)',
        x: (mineOrigin.x + 1) * TILE + 8,
        y: (mineOrigin.y + 3) * TILE,
        tileX: mineOrigin.x + 1,
        tileY: mineOrigin.y + 3,
        radius: 28,
        messages: [
          '幽蓝火把映亮了寒翠矿洞岩壁，洞内泉滴清脆回响，宛如层层递进的递归调用。',
          '岩壁边的青蓝晶石散发着柔和微光，沿着门前石板支路可直达山麓环街。',
        ],
      });
      for (let my = mineOrigin.y - 1; my <= mineOrigin.y + 4; my += 1) {
        for (let mx = mineOrigin.x - 2; mx <= mineOrigin.x + 4; mx += 1) {
          if (inBounds(mx, my)) keepClearTiles.add(my * W + mx);
        }
      }
    }
    const ROCK_KEYS = ['rock_01', 'rock_02', 'rock_03', 'rock_18', 'rock_25'];
    for (let r = 0; r < 14; r += 1) {
      const rx = randInt(4, W - 5);
      const ry = randInt(8, 16);
      if (grid[ry][rx] === MAT.GRASS && !buildingHaloSet.has(ry * W + rx) && !noTreeSet.has(ry * W + rx)) {
        tryPlaceProp({ spriteKey: pick(ROCK_KEYS), tx: rx, ty: ry, solid: true, cw: 12, ch: 8, label: '山麓青岩' });
      }
    }
  }

  // 副广场口袋微景布置（让标准与开阔尺幅处处有景可逛）
  for (let pIdx = 0; pIdx < pocketPlazas.length; pIdx += 1) {
    const pp = pocketPlazas[pIdx];
    if (theme === 'spring_academy') {
      tryPlaceProp({
        id: `pocket_read_${pIdx}`,
        spriteKey: 'table_cloth',
        tx: pp.cx,
        ty: pp.cy,
        solid: true,
        cw: 20,
        ch: 9,
        allowOnPlaza: true,
        label: '春樱诗笺茶席',
        interact: {
          kind: 'rest',
          label: '春樱林间茶席',
          actionLabel: '在樱下茶席小坐',
          radius: 28,
          messages: [`春风吹落几瓣粉樱，桌上摊开着《${topic.title}》的晨读讲义。`],
        },
      });
      tryPlaceProp({ spriteKey: 'bookshelf_out', tx: pp.cx - 2, ty: pp.cy - 1, solid: true, cw: 22, ch: 9, overhang: true, label: '林间漂流书架' });
    } else if (theme === 'cascade_foothills') {
      tryPlaceProp({
        id: `pocket_camp_${pIdx}`,
        spriteKey: pIdx % 2 === 0 ? 'tent_blue' : 'bench_back',
        tx: pp.cx,
        ty: pp.cy - 2,
        solid: true,
        cw: 26,
        ch: 10,
        overhang: true,
        label: '山麓歇脚营帐',
      });
      tryPlaceProp({ spriteKey: 'bench_h', tx: pp.cx, ty: pp.cy, solid: true, cw: 20, ch: 8, allowOnPlaza: true, label: '观瀑长椅' });
    } else if (theme === 'water_boardwalk') {
      tryPlaceProp({
        id: `pocket_tea_${pIdx}`,
        spriteKey: 'market_stall',
        tx: pp.cx,
        ty: pp.cy - 2,
        solid: true,
        cw: 22,
        ch: 10,
        overhang: true,
        label: '水乡荷风茶摊',
        interact: {
          kind: 'sign',
          label: '水乡荷风茶摊',
          actionLabel: '品尝荷叶清茶',
          radius: 28,
          messages: ['清甜荷叶茶沁人心脾，远处画桥流水尽收眼底。'],
        },
      });
      tryPlaceProp({ spriteKey: 'bench_h', tx: pp.cx, ty: pp.cy, solid: true, cw: 20, ch: 8, allowOnPlaza: true, label: '临水歇脚椅' });
    } else if (theme === 'pastoral_harvest') {
      tryPlaceProp({
        id: `pocket_barn_${pIdx}`,
        spriteKey: pIdx % 2 === 0 ? 'tent_orange' : 'market_stall',
        tx: pp.cx,
        ty: pp.cy - 2,
        solid: true,
        cw: 26,
        ch: 10,
        overhang: true,
        label: '丰收田间凉棚',
      });
      tryPlaceProp({ spriteKey: 'crate_08', tx: pp.cx + 2, ty: pp.cy - 1, solid: true, cw: 22, ch: 9, label: '谷物货箱' });
    } else {
      tryPlaceProp({
        id: `pocket_star_${pIdx}`,
        spriteKey: pIdx % 2 === 0 ? 'crystal_amber' : 'crystal_green',
        tx: pp.cx,
        ty: pp.cy,
        solid: true,
        cw: 11,
        ch: 8,
        overhang: true,
        allowOnPlaza: true,
        label: '星芒共鸣晶碑',
        light: { radius: 42, color: 0xffcb78, alpha: 0.62, flicker: 0.10, alwaysOn: true, kind: 'arcane' },
      });
      if (pIdx === 0) {
        tryPlaceProp({ spriteKey: 'tent_blue', tx: pp.cx - 3, ty: pp.cy - 1, solid: true, cw: 28, ch: 10, overhang: true, label: '观星学者营帐' });
      }
    }
  }

  // 图书馆旁露天阅读角
  const libRec = buildingRecords.find((b) => b.id === 'library');
  if (libRec) {
    for (const [dx, dy] of [[-4, 0], [4, 0], [-4, 1], [4, 1], [-3, 2], [3, 2]]) {
      const rx = libRec.cx + dx;
      const ry = libRec.by + dy;
      if (inBounds(rx, ry) && grid[ry][rx] === MAT.GRASS) {
        if (
          tryPlaceProp({
            id: 'outdoor_bookshelf',
            spriteKey: 'bookshelf_out',
            tx: rx,
            ty: ry,
            solid: true,
            cw: 24,
            ch: 10,
            overhang: true,
            label: '露天书架',
            interact: {
              kind: 'sign',
              label: '露天伴读书架',
              actionLabel: '翻阅伴读笔记',
              radius: 30,
              messages: [
                `架上整齐摆放着第 ${chapterIndex} 章《${topic.title}》速查手札：“先看清数据形态，再动笔写处理逻辑。”`,
                '书页间夹着一枚书签，记录着同学们互相分享的调试小窍门。',
              ],
            },
          })
        ) {
          tryPlaceProp({ spriteKey: 'table_cloth', tx: rx, ty: ry + 2, solid: true, cw: 20, ch: 9, label: '阅读茶桌' });
          break;
        }
      }
    }
  }

  // 暖心篝火营地
  const wsRec = buildingRecords.find((b) => b.id === 'workshop');
  if (wsRec) {
    for (const [dx, dy] of [[-4, 1], [4, 1], [-5, 0], [5, 0], [0, 4]]) {
      const fx = wsRec.cx + dx;
      const fy = wsRec.by + dy;
      if (!inBounds(fx, fy) || grid[fy][fx] !== MAT.GRASS || keepClearTiles.has(fy * W + fx)) continue;
      const px = fx * TILE + 8;
      const py = (fy + 1) * TILE - 2;
      const cBox = { x: px - 7, y: py - 10, w: 14, h: 10, kind: 'prop', label: '林间篝火' };
      if (!colliders.some((c) => rectIntersects({ x: cBox.x - 2, y: cBox.y - 2, w: 18, h: 14 }, c))) {
        animProps.push({ id: 'town_campfire', animKey: 'campfire', x: px, y: py, depthY: py, kind: 'campfire' });
        colliders.push(cBox);
        tileOccupiedBySolid.add(fy * W + fx);
        lights.push({ x: px, y: py - 12, radius: 58, color: 0xffaa52, alpha: 0.76, flicker: 0.16, alwaysOn: true, kind: 'fire' });
        interactables.push({
          id: 'town_campfire',
          kind: 'campfire',
          label: '暖心篝火营地',
          actionLabel: '在篝火旁烤火小憩',
          x: px,
          y: py - 4,
          tileX: fx,
          tileY: fy,
          radius: 28,
          messages: [
            '温暖的篝火噼啪跃动，把思考代码时的倦意一扫而空。',
            '火星轻盈升起，身旁原木长凳上留着同学们讨论题目的欢声笑语。',
          ],
        });
        tryPlaceProp({ spriteKey: 'stump', tx: fx - 1, ty: fy, solid: true, cw: 11, ch: 8, label: '原木坐墩' });
        break;
      }
    }
  }

  // 星夜晶林专属：发光晶石簇与荧光蘑菇群
  if (theme === 'starlit_woods') {
    const CRYSTAL_SPECS = [
      ['crystal_cyan', 0x8be4f5, 'arcane', '星芒青晶簇'],
      ['crystal_amber', 0xffc46b, 'fire', '琥珀辉晶簇'],
      ['crystal_green', 0x86e8b6, 'arcane', '森语翠晶簇'],
    ];
    let placedCrystals = 0;
    for (let tryC = 0; tryC < 90 && placedCrystals < 9; tryC += 1) {
      const cx = randInt(5, W - 6);
      const cy = randInt(6, H - 6);
      if (grid[cy][cx] !== MAT.GRASS || buildingEnvSet.has(cy * W + cx) || noTreeSet.has(cy * W + cx)) continue;
      const [ckey, col, lkind, lbl] = CRYSTAL_SPECS[placedCrystals % CRYSTAL_SPECS.length];
      if (
        tryPlaceProp({
          spriteKey: ckey,
          tx: cx,
          ty: cy,
          solid: true,
          cw: 11,
          ch: 8,
          overhang: true,
          label: lbl,
          light: { radius: 38, color: col, alpha: 0.58, flicker: 0.11, alwaysOn: true, kind: lkind },
        })
      ) {
        placedCrystals += 1;
      }
    }

    const GLOW_MUSHROOMS = ['mushroom_glow_cyan', 'mushroom_glow_amber', 'mushroom_glow_pink'];
    let mushCount = 0;
    for (let tryM = 0; tryM < 130 && mushCount < 18; tryM += 1) {
      const mx = randInt(4, W - 5);
      const my = randInt(5, H - 5);
      const idx = my * W + mx;
      if (grid[my][mx] !== MAT.GRASS || decoration[idx] !== 0 || detailLayer[idx] !== 0 || tileOccupiedBySolid.has(idx)) continue;
      const mkey = pick(GLOW_MUSHROOMS);
      decoration[idx] = gid(S[mkey]);
      lights.push({
        x: mx * TILE + 8,
        y: my * TILE + 8,
        radius: 22,
        color: mkey.includes('cyan') ? 0x7de6f5 : mkey.includes('amber') ? 0xffc470 : 0xf49ac2,
        alpha: 0.42,
        flicker: 0.09,
        alwaysOn: true,
        kind: 'arcane',
      });
      mushCount += 1;
    }
  }

  // 观景栈桥尽头轻互动木牌（兼容东向栈桥与西向栈桥）
  for (const br of bridges) {
    if (!br.openEast && !br.openWest) continue;
    const sx = br.openWest ? br.x0 : br.x1;
    const sy = br.y0;
    const px = sx * TILE + (br.openWest ? 9 : 7);
    const py = (sy + 1) * TILE + 2;
    const box = { x: px - 5, y: py - 9, w: 10, h: 8, kind: 'prop', label: `${br.label}观景牌`, allowOnPlaza: true };
    if (!colliders.some((c) => rectIntersects(box, c))) {
      const pid = `pier_sign_${br.id}`;
      const smeta = manifest.props.sign_post;
      props.push({
        id: pid,
        spriteKey: 'sign_post',
        x: px,
        y: py,
        depthY: py,
        kind: 'prop',
        interactive: true,
        canopyFade: false,
        width: smeta.width,
        height: smeta.height,
      });
      box.propId = pid;
      colliders.push(box);
      interactables.push({
        id: pid,
        kind: 'sign',
        label: br.label,
        actionLabel: '凭栏远眺清波',
        x: px,
        y: py - 4,
        tileX: sx,
        tileY: sy,
        radius: 26,
        messages: [
          `站在【${br.label}】尽头凭栏远眺，睡莲随清波轻晃，写代码紧绷的思绪也舒展开来。`,
          '水面泛起细碎波光，适合整理完一节新知识后静静放空片刻。',
        ],
      });
    }
  }

  // 水面动态波光精灵
  let waterFxCount = 0;
  for (let i = 0; i < waterAnimCells.length && waterFxCount < 10; i += Math.max(3, Math.floor(waterAnimCells.length / 10))) {
    const wc = waterAnimCells[i];
    if (wc.mask === 255 && !bridgeTiles.has(wc.y * W + wc.x)) {
      animProps.push({
        id: `water_fx_${wc.x}_${wc.y}`,
        animKey: waterFxCount % 2 === 0 ? 'water_shimmer' : 'water_ripple',
        x: wc.x * TILE + 8,
        y: (wc.y + 1) * TILE,
        depthY: -15,
        kind: 'water_fx',
      });
      waterFxCount += 1;
    }
  }

  // =========================================================================
  // 12. 沿街路灯与主题树种（门窗视野 0 遮挡 + 8×8 开阔荒地林带自动丰满化）
  // =========================================================================
  const LAMP_KEYS = ['lamp_01', 'lamp_02', 'lamp_03'];
  for (let y = 4; y < H - 4; y += 2) {
    for (let x = 4; x < W - 4; x += 2) {
      if (grid[y][x] !== MAT.GRASS) continue;
      if (buildingEnvSet.has(y * W + x) || keepClearTiles.has(y * W + x)) continue;
      const touchesPaved = ORTH_DELTAS.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return inBounds(nx, ny) && isPavedTileMat(grid[ny][nx]);
      });
      if (!touchesPaved) continue;
      if (placedLampPts.some(([lx, ly]) => Math.hypot(lx - x, ly - y) < 6.2)) continue;
      const lkey = pick(LAMP_KEYS);
      const bulb = LAMP_BULB_OFFSET[lkey];
      if (
        tryPlaceProp({
          spriteKey: lkey,
          tx: x,
          ty: y,
          solid: true,
          cw: 6,
          ch: 6,
          overhang: true,
          overhangKind: 'tall_prop',
          colliderKind: 'lamp',
          label: '学镇路灯',
          lightXOff: bulb.x,
          lightYOff: bulb.y,
          light: { radius: 48, color: 0xffcf7a, alpha: 0.70, flicker: 0.05, kind: 'lamp' },
        })
      ) {
        placedLampPts.push([x, y]);
      }
    }
  }

  const treeCells = new Set();
  const plantTree = (tx, ty, treeKey, allowCliffCrest = false) => {
    if (!inBounds(tx, ty)) return false;
    if (tx < 1 || tx > W - 2 || ty > H - 2) return false;
    if (!allowCliffCrest && ty < (hasNorthCliff ? 8 : 2)) return false;
    const idx = ty * W + tx;
    if (grid[ty][tx] !== MAT.GRASS) return false;
    if (buildingEnvSet.has(idx) || buildingHaloSet.has(idx) || noTreeSet.has(idx) || keepClearTiles.has(idx)) {
      return false;
    }
    if (bridgeTiles.has(idx) || bridgeClearSet.has(idx) || tileOccupiedBySolid.has(idx) || farmCells.has(idx)) {
      return false;
    }
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (treeCells.has((ty + dy) * W + (tx + dx))) return false;
      }
    }
    const meta = manifest.props[treeKey];
    if (!meta) return false;

    // 像素级复核树冠包围盒绝不遮挡任何建筑门窗视廊
    const px = tx * TILE + 8;
    const py = (ty + 1) * TILE;
    const canopyBox = { x: px - meta.width * 0.45, y: py - meta.height, w: meta.width * 0.9, h: meta.height - 5 };
    for (const b of buildingRecords) {
      if (py <= b.spriteY) continue;
      const frontSight = { x: b.visualBox.x - 2, y: b.by * TILE, w: b.visualBox.w + 4, h: 2.2 * TILE };
      if (rectIntersects(canopyBox, frontSight)) return false;
    }

    const spanW = meta.baseSpan ? meta.baseSpan[1] - meta.baseSpan[0] + 1 : 14;
    const trunkW = Math.max(10, Math.min(15, Math.round(spanW * 0.44)));
    const ok = tryPlaceProp({
      spriteKey: treeKey,
      tx,
      ty,
      solid: true,
      cw: trunkW,
      ch: 8,
      cyOff: 1,
      colliderKind: 'tree_trunk',
      overhang: true,
      overhangKind: 'canopy_overhang',
      canopyFade: true,
      label: treeKey === 'tree_15' || treeKey === 'tree_12' ? '樱花树' : '林木',
    });
    if (ok) treeCells.add(idx);
    return ok;
  };

  const pickThemeTree = () => (rand() < 0.62 ? pick(themeSpec.primaryTrees) : pick(themeSpec.secondaryTrees));

  // 飞瀑山麓：北崖顶部山脊点缀冷杉林（对标第 1 章黄金标杆，柔和遮掩山脊上缘）
  if (hasNorthCliff) {
    for (let x = 4; x <= W - 5; x += 3) {
      if (rand() < 0.78) {
        plantTree(x, 1, pick(['tree_07', 'tree_08', 'tree_06']), true);
      }
    }
  }

  // 四周自然错落边界环林（打破棋盘网格感）
  for (let y = 2; y < H - 1; y += 2) {
    const shift = (y + attemptSeed) % 4 === 0 ? 0 : 1;
    for (let x = 1 + shift; x < W - 1; x += 2) {
      const edgeDist = Math.min(x, y, W - 1 - x, H - 1 - y);
      if (edgeDist > 5) continue;
      const jx = clamp(x + (rand() < 0.35 ? (rand() < 0.5 ? -1 : 1) : 0), 1, W - 2);
      const jy = clamp(y + (rand() < 0.35 ? (rand() < 0.5 ? -1 : 1) : 0), 2, H - 2);
      const prob = edgeDist <= 2 ? 0.76 : edgeDist <= 4 ? 0.44 : 0.24;
      if (rand() < prob) plantTree(jx, jy, pickThemeTree());
    }
  }

  // 镇内主题景树与口袋林丛
  const targetInteriorTrees = Math.round((W * H) / (resolvedScaleBucket === 'expansive' ? 56 : 68));
  let interiorPlanted = 0;
  for (let attemptT = 0; attemptT < targetInteriorTrees * 14 && interiorPlanted < targetInteriorTrees; attemptT += 1) {
    const tx = randInt(4, W - 5);
    const ty = randInt(northSafeY + 1, H - 4);
    if (plantTree(tx, ty, pickThemeTree())) interiorPlanted += 1;
  }

  // 宏观 8×8 空旷草坪扫描补植：将开阔尺幅荒地死角彻底转化成自然口袋树林与苔石微景
  const propTileTracker = new Set();
  for (const p of props) {
    const ptx = Math.floor(p.x / TILE);
    const pty = Math.floor((p.y - 4) / TILE);
    if (inBounds(ptx, pty)) propTileTracker.add(pty * W + ptx);
  }
  const GROVE_ACCENTS = ['rock_01', 'rock_02', 'stump', 'log_hollow'];
  for (let by = 2; by + 8 <= H - 2; by += 8) {
    for (let bx = 2; bx + 8 <= W - 2; bx += 8) {
      let hasFeature = false;
      let propCellsInBlock = 0;
      for (let y = by; y < by + 8; y += 1) {
        for (let x = bx; x < bx + 8; x += 1) {
          const idx = y * W + x;
          if (
            grid[y][x] !== MAT.GRASS ||
            cliffBlockedCells.has(idx) ||
            bridgeTiles.has(idx) ||
            buildingEnvSet.has(idx)
          ) {
            hasFeature = true;
          }
          if (propTileTracker.has(idx)) propCellsInBlock += 1;
        }
      }
      if (!hasFeature && propCellsInBlock < 12) {
        let added = propCellsInBlock;
        for (let gy = by; gy < by + 8 && added < 13; gy += 2) {
          for (let gx = bx + ((gy % 4 === 0) ? 0 : 1); gx < bx + 8 && added < 13; gx += 2) {
            if (plantTree(gx, gy, pickThemeTree())) {
              propTileTracker.add(gy * W + gx);
              added += 1;
            }
          }
        }
        for (let extra = 0; extra < 24 && added < 12; extra += 1) {
          const rx = randInt(bx, bx + 7);
          const ry = randInt(by, by + 7);
          if (propTileTracker.has(ry * W + rx) || noTreeSet.has(ry * W + rx)) continue;
          const aKey = GROVE_ACCENTS[extra % GROVE_ACCENTS.length];
          if (tryPlaceProp({ spriteKey: aKey, tx: rx, ty: ry, solid: true, cw: 12, ch: 8, label: '林间苔石木桩' })) {
            propTileTracker.add(ry * W + rx);
            added += 1;
          }
        }
      }
    }
  }

  // 野花草甸与林间灌木草叶
  const FLOWERS = [S.flower_a, S.flower_b, S.flower_c, S.flower_d, S.flower_e];
  const SOFT_TUFTS = [S.blade_b, S.blade_c, S.bush_a];
  for (let y = 1; y < H - 1; y += 1) {
    for (let x = 1; x < W - 1; x += 1) {
      const idx = y * W + x;
      if (grid[y][x] !== MAT.GRASS || decoration[idx] !== 0 || detailLayer[idx] !== 0) continue;
      if (tileOccupiedBySolid.has(idx) || buildingEnvSet.has(idx)) continue;
      const nearFeature = NEIGHBOR_DELTAS.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return inBounds(nx, ny) && grid[ny][nx] !== MAT.GRASS;
      });
      const r = rand();
      const density = nearFeature ? themeSpec.flowerDensity : themeSpec.flowerDensity * 0.48;
      if (r < density) {
        decoration[idx] = gid(r < density * 0.55 ? pick(FLOWERS) : pick(SOFT_TUFTS));
      }
    }
  }

  // =========================================================================
  // 13. 农夫（仅限田园主题）、沿环街拜访民居与场馆的巡逻村民、离路生态小动物
  // =========================================================================
  const farmers = [];
  if (theme === 'pastoral_harvest' && farmPlots.length > 0) {
    const farmerRoster = [
      { id: 'farmer_water', name: '田伯', spriteKey: 'farm_water', row: 0 },
      { id: 'farmer_hoe', name: '麦青', spriteKey: 'farm_hoe', row: 2 },
    ];
    const allFarmerSpots = [];
    for (let fIdx = 0; fIdx < farmPlots.length; fIdx += 1) {
      const fp = farmPlots[fIdx];
      const spots = fp.farmerSpots && fp.farmerSpots.length > 0 ? fp.farmerSpots : [];
      if (spots.length > 0) {
        const midSpot = spots[Math.floor(spots.length / 2)];
        allFarmerSpots.push(midSpot);
        if (spots.length >= 4) {
          allFarmerSpots.push(spots[Math.min(spots.length - 1, Math.floor((spots.length * 3) / 4))]);
        }
      }
    }
    for (let i = 0; i < farmerRoster.length; i += 1) {
      const spec = farmerRoster[i];
      for (const [fx, fy] of allFarmerSpots) {
        if (!inBounds(fx, fy) || grid[fy][fx] !== MAT.EARTH) continue;
        if (farmers.some((ef) => Math.hypot(ef.tileX - fx, ef.tileY - fy) < 2.2)) continue;
        const px = fx * TILE + 8;
        const py = (fy + 1) * TILE - 2;
        const box = { x: px - 5, y: py - 7, w: 10, h: 7, kind: 'npc', label: spec.name };
        if (colliders.some((c) => rectIntersects(box, c))) continue;
        colliders.push(box);
        const fc = { ...spec, tileX: fx, tileY: fy };
        const lines = [
          `${fc.name}：“第 ${chapterIndex} 章《${topic.title}》就像打理这片菜畦，步骤理顺了自然水到渠成！”`,
          `${fc.name}：“学累了来田埂边吹吹风，鲜果摊上刚摆好新摘的草莓和向日葵。”`,
        ];
        farmers.push({ ...fc, lines });
        interactables.push({
          id: `farmer_${fc.id}`,
          kind: 'villager',
          label: `田园农人 · ${fc.name}`,
          actionLabel: `向${fc.name}打招呼`,
          message: lines[0],
          messages: lines,
          x: px,
          y: py - 2,
          tileX: fc.tileX,
          tileY: fc.tileY,
          radius: 28,
        });
        break;
      }
    }
  }

  // 构建碰撞体空间分桶索引 + 铺装格缓存，实现毫秒级零碰撞巡逻寻路
  const cCell = 48;
  const cBuckets = new Map();
  for (const c of colliders) {
    const gx0 = Math.floor(c.x / cCell);
    const gx1 = Math.floor((c.x + c.w) / cCell);
    const gy0 = Math.floor(c.y / cCell);
    const gy1 = Math.floor((c.y + c.h) / cCell);
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const k = `${gx},${gy}`;
        const arr = cBuckets.get(k);
        if (arr) arr.push(c);
        else cBuckets.set(k, [c]);
      }
    }
  }
  const boxHitsAnyCollider = (box) => {
    const gx0 = Math.floor(box.x / cCell);
    const gx1 = Math.floor((box.x + box.w) / cCell);
    const gy0 = Math.floor(box.y / cCell);
    const gy1 = Math.floor((box.y + box.h) / cCell);
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const list = cBuckets.get(`${gx},${gy}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          if (rectIntersects(box, list[i])) return true;
        }
      }
    }
    return false;
  };

  const isSegmentColliderFree = (ax, ay, bx, by) => {
    const x0 = ax * TILE + 8;
    const y0 = ay * TILE + 12;
    const x1 = bx * TILE + 8;
    const y1 = by * TILE + 12;
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2));
    for (let s = 0; s <= steps; s += 1) {
      const px = x0 + ((x1 - x0) * s) / steps;
      const py = y0 + ((y1 - y0) * s) / steps;
      if (boxHitsAnyCollider({ x: px - 5, y: py - 7, w: 10, h: 7 })) return false;
    }
    return true;
  };

  const safeTileCache = new Int8Array(W * H).fill(-1);
  const safePavedTile = (x, y) => {
    if (!inBounds(x, y)) return false;
    const idx = y * W + x;
    if (safeTileCache[idx] !== -1) return safeTileCache[idx] === 1;
    const ok = isPavedOrBridge(x, y) && isSegmentColliderFree(x, y, x, y);
    safeTileCache[idx] = ok ? 1 : 0;
    return ok;
  };

  const findSafePatrolRoute = (startPt, goalPt, maxSteps = 34) => {
    let sx = startPt.x;
    let sy = startPt.y;
    if (!safePavedTile(sx, sy)) {
      let found = null;
      for (let r = 1; r <= 2 && !found; r += 1) {
        for (let dy = -r; dy <= r && !found; dy += 1) {
          for (let dx = -r; dx <= r && !found; dx += 1) {
            if (safePavedTile(sx + dx, sy + dy)) found = [sx + dx, sy + dy];
          }
        }
      }
      if (!found) return null;
      [sx, sy] = found;
    }

    const prev = new Int32Array(W * H).fill(-1);
    const dist = new Int16Array(W * H).fill(-1);
    const sIdx = sy * W + sx;
    dist[sIdx] = 0;
    const q = [[sx, sy]];
    let bestTargetIdx = -1;
    let bestTargetDist = Infinity;

    for (let i = 0; i < q.length; i += 1) {
      const [cx, cy] = q[i];
      const curIdx = cy * W + cx;
      const d0 = dist[curIdx];
      const dToGoal = Math.hypot(cx - goalPt.x, cy - goalPt.y);
      if (d0 >= 6 && dToGoal < bestTargetDist) {
        bestTargetDist = dToGoal;
        bestTargetIdx = curIdx;
        if (dToGoal <= 1.5) break;
      }
      if (d0 >= maxSteps) continue;
      for (const [dx, dy] of ORTH_DELTAS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!safePavedTile(nx, ny)) continue;
        const nIdx = ny * W + nx;
        if (dist[nIdx] !== -1) continue;
        if (!isSegmentColliderFree(cx, cy, nx, ny)) continue;
        dist[nIdx] = d0 + 1;
        prev[nIdx] = curIdx;
        q.push([nx, ny]);
      }
    }

    if (bestTargetIdx === -1 || bestTargetDist > 4.5) return null;
    const tiles = [];
    let cur = bestTargetIdx;
    while (cur !== -1) {
      tiles.push([cur % W, Math.floor(cur / W)]);
      if (cur === sIdx) break;
      cur = prev[cur];
    }
    tiles.reverse();
    if (tiles.length < 4) return null;

    // 合并共线正交段并校验合并后直线段零碰撞，构造往返闭合巡逻链 [p0..pm..p1]
    const compressed = [tiles[0]];
    for (let i = 1; i < tiles.length - 1; i += 1) {
      const [x0, y0] = compressed[compressed.length - 1];
      const [x1, y1] = tiles[i];
      const [x2, y2] = tiles[i + 1];
      const collinear = (x0 === x1 && x1 === x2) || (y0 === y1 && y1 === y2);
      if (!collinear || !isSegmentColliderFree(x0, y0, x2, y2)) {
        compressed.push(tiles[i]);
      }
    }
    compressed.push(tiles[tiles.length - 1]);
    if (compressed.length < 2) return null;

    const loopWps = [...compressed];
    for (let i = compressed.length - 2; i >= 1; i -= 1) {
      loopWps.push(compressed[i]);
    }
    return loopWps;
  };

  const VILLAGER_CAST = [
    { name: '小禾', spriteKey: 'chara_5' },
    { name: '阿澄', spriteKey: 'chara_12' },
    { name: '知夏', spriteKey: 'chara_15' },
    { name: '林舟', spriteKey: 'chara_21' },
    { name: '清岚', spriteKey: 'chara_11' },
    { name: '周扬', spriteKey: 'chara_19' },
  ];
  const villagers = [];
  const targetVillagers = resolvedScaleBucket === 'compact' ? 4 : 5;
  const patrolTargets = [...cottageBuildings, ...coreBuildings];

  for (let i = 0; i < patrolTargets.length && villagers.length < targetVillagers; i += 1) {
    const fromB = patrolTargets[i];
    const toB = patrolTargets[(i + 1) % patrolTargets.length];
    const wps =
      findSafePatrolRoute(fromB.anchor, toB.anchor, 36) ||
      findSafePatrolRoute(fromB.anchor, hubCenter, 32);
    if (!wps) continue;
    const cast = VILLAGER_CAST[villagers.length % VILLAGER_CAST.length];
    villagers.push({
      id: `villager_${villagers.length + 1}`,
      name: cast.name,
      spriteKey: cast.spriteKey,
      speed: 20 + (villagers.length % 3) * 1.5,
      waypoints: wps,
      lines: [
        `我刚从【${fromB.label}】沿着环街散步去【${toB.label}】，第 ${chapterIndex} 章《${topic.title}》越琢磨越有趣！`,
        '要是想快速跳去别的章节，直接去广场点那根发光的传送晶柱就行啦！',
        '每户邻居家的院子都藏着编程小贴士，走近门口按 {key:interact} 就能串门看看。',
      ],
    });
  }

  // 兜底补足村民数量
  for (let tryV = 0; tryV < 140 && villagers.length < targetVillagers; tryV += 1) {
    const sx = randInt(5, W - 6);
    const sy = randInt(northSafeY + 2, H - 5);
    if (!safePavedTile(sx, sy)) continue;
    let p1 = null;
    for (const [dx, dy] of shuffle(ORTH_DELTAS)) {
      for (let len = 5; len >= 3; len -= 1) {
        const nx = sx + dx * len;
        const ny = sy + dy * len;
        if (safePavedTile(nx, ny) && isSegmentColliderFree(sx, sy, nx, ny)) {
          p1 = [nx, ny];
          break;
        }
      }
      if (p1) break;
    }
    if (!p1) continue;
    const cast = VILLAGER_CAST[villagers.length % VILLAGER_CAST.length];
    villagers.push({
      id: `villager_${villagers.length + 1}`,
      name: cast.name,
      spriteKey: cast.spriteKey,
      speed: 20,
      waypoints: [[sx, sy], p1],
      lines: [
        `正在看第 ${chapterIndex} 章《${topic.title}》呢！${themeSpec.name}的街巷真好逛。`,
      ],
    });
  }

  // 生态小动物（严格落在纯草坪/广场暖石，不压石板主路与桥面；飞鸟严格锁色，橘猫锁帧）
  const wildlife = [];
  const isTileClearForAnimal = (tx, ty, allowPlaza = false) => {
    if (!inBounds(tx, ty)) return false;
    const idx = ty * W + tx;
    const m = grid[ty][tx];
    if (bridgeTiles.has(idx) || cliffBlockedCells.has(idx) || tileOccupiedBySolid.has(idx)) return false;
    if (m !== MAT.GRASS && !(allowPlaza && m === MAT.PLAZA)) return false;
    const px = tx * TILE + 8;
    const py = ty * TILE + 10;
    const box = { x: px - 6, y: py - 8, w: 12, h: 8 };
    return !colliders.some((c) => rectIntersects(box, c));
  };

  const BIRD_NAMES = ['雪羽白鸽', '书苑麻雀', '绯羽红雀', '晴空蓝雀', '翠林绣眼', '云溪灰雀'];
  for (let bIdx = 0; bIdx < 6; bIdx += 1) {
    const spriteKey = `bird${bIdx + 1}`;
    const colorIdx = manifest.animals[spriteKey].colorIdx;
    for (let tryB = 0; tryB < 80; tryB += 1) {
      const bx = randInt(5, W - 6);
      const by = randInt(northSafeY + 1, H - 5);
      if (!isTileClearForAnimal(bx, by, false)) continue;
      wildlife.push({
        id: `bird_${bIdx + 1}`,
        species: 'bird',
        spriteKey,
        colorIdx,
        facingLeft: rand() < 0.5,
        x: bx * TILE + 8,
        y: by * TILE + 8,
        homeX: bx * TILE + 8,
        homeY: by * TILE + 8,
        name: BIRD_NAMES[bIdx],
      });
      break;
    }
  }

  for (const [dx, dy] of [[-2, 1], [2, 1], [-2, -1], [1, 2]]) {
    const cx = pcx + dx;
    const cy = pcy + dy;
    if (isTileClearForAnimal(cx, cy, true)) {
      wildlife.push({
        id: 'cat_tuanzi',
        species: 'cat_sleep',
        spriteKey: 'cat1',
        sleepFrame: 0,
        name: '橘猫团子',
        x: cx * TILE + 8,
        y: cy * TILE + 12,
        petMsg: '橘猫团子眯起琥珀色眼睛蹭了蹭你的掌心，发出满足的呼噜声。',
        petMsgs: [
          '橘猫团子眯起琥珀色眼睛蹭了蹭你的掌心，发出满足的呼噜声。',
          '橘猫团子懒洋洋伸了个懒腰，祝你本章 Python 代码一次跑通！',
        ],
      });
      break;
    }
  }

  const PET_SPECS = [
    { id: 'cat_momo', species: 'cat_roam', spriteKey: 'cat3', name: '花猫墨墨', msg: '花猫墨墨高高竖起尾巴，围着你的脚边轻巧转了半圈。' },
    { id: 'bunny_snow', species: 'bunny', spriteKey: 'bunny1', name: '雪绒白兔', msg: '雪绒白兔竖起长耳朵欢快地蹦了两下，毛球尾巴一晃一晃。' },
    { id: 'bunny_hazel', species: 'bunny', spriteKey: 'bunny2', name: '草甸棕兔', msg: '草甸棕兔用粉嫩鼻尖轻嗅指尖，乖巧地蹲在野花旁。' },
    { id: 'fox_amber', species: 'fox', spriteKey: 'fox1', name: '林间赤狐', msg: '林间赤狐歪头打量你片刻，轻摇蓬松火红的大尾巴向你致意。' },
  ];
  for (const pet of PET_SPECS) {
    for (let tryP = 0; tryP < 90; tryP += 1) {
      const px = randInt(5, W - 6);
      const py = randInt(northSafeY + 1, H - 5);
      if (!isTileClearForAnimal(px, py, false)) continue;
      wildlife.push({
        id: pet.id,
        species: pet.species,
        spriteKey: pet.spriteKey,
        name: pet.name,
        x: px * TILE + 8,
        y: py * TILE + 8,
        roamRadius: 26,
        petMsg: pet.msg,
        petMsgs: [pet.msg],
      });
      break;
    }
  }

  // =========================================================================
  // 14. 生成寻路网格 navGrid、扩幅外景无缝环林 renderBounds 与 Tiled 兼容结构
  // =========================================================================
  const navGrid = new Array(W * H).fill(0);
  const collisionTileLayer = new Array(W * H).fill(0);
  const objColliders = colliders.filter((c) => c.kind !== 'water' && c.kind !== 'cliff');
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const idx = y * W + x;
      const isTerrainBlocked =
        cliffBlockedCells.has(idx) ||
        (isWaterTileMat(grid[y][x]) && !bridgeTiles.has(idx));
      let hits = isTerrainBlocked;
      if (!hits) {
        const probe = { x: x * TILE + 4, y: y * TILE + 6, w: 8, h: 6 };
        hits = objColliders.some((c) => rectIntersects(probe, c));
      }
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

  // 东侧额外扩充外景环林宽度，确保桌面右侧面板背后与侧隙 100% 铺满无缝环林草地
  const renderBounds = { x: -16, y: -14, width: W + 40, height: H + 28 };
  const surroundTrees = [];
  const surRand = mulberry32(mixSeed(attemptSeed, 991));
  const minX = (renderBounds.x + 1) * TILE;
  const maxX = (renderBounds.x + renderBounds.width - 1) * TILE;
  const minY = (renderBounds.y + 1) * TILE;
  const maxY = (renderBounds.y + renderBounds.height - 1) * TILE;

  const isInOuterGateMouth = (tx, ty) => {
    for (const g of [entry, exit]) {
      if (g.edge === 'south' && ty >= H - 1 && Math.abs(tx - (g.tileX + 0.5)) <= 3.2) return true;
      if (g.edge === 'north' && ty <= 1 && Math.abs(tx - (g.tileX + 0.5)) <= 3.2) return true;
      if (g.edge === 'east' && tx >= W - 1 && Math.abs(ty - (g.tileY + 0.5)) <= 3.2) return true;
      if (g.edge === 'west' && tx <= 1 && Math.abs(ty - (g.tileY + 0.5)) <= 3.2) return true;
    }
    if (ty <= 0.5) {
      const ix = clamp(Math.round(tx), 0, W - 1);
      for (let dx = -2; dx <= 2; dx += 1) {
        if (inBounds(ix + dx, 0) && isWaterTileMat(grid[0][ix + dx])) return true;
      }
    }
    if (ty >= H - 1.5) {
      const ix = clamp(Math.round(tx), 0, W - 1);
      for (let dx = -2; dx <= 2; dx += 1) {
        if (inBounds(ix + dx, H - 1) && isWaterTileMat(grid[H - 1][ix + dx])) return true;
      }
    }
    if (tx <= 0.5) {
      const iy = clamp(Math.round(ty), 0, H - 1);
      for (let dy = -2; dy <= 2; dy += 1) {
        if (inBounds(0, iy + dy) && isWaterTileMat(grid[iy + dy][0])) return true;
      }
    }
    if (tx >= W - 1.5) {
      const iy = clamp(Math.round(ty), 0, H - 1);
      for (let dy = -2; dy <= 2; dy += 1) {
        if (inBounds(W - 1, iy + dy) && isWaterTileMat(grid[iy + dy][W - 1])) return true;
      }
    }
    return false;
  };

  const surroundBudget = Math.round((renderBounds.width * renderBounds.height) * 0.48);
  const surCellSize = 36;
  const surBuckets = new Map();
  for (let i = 0; i < surroundBudget; i += 1) {
    const px = Math.round(minX + surRand() * (maxX - minX));
    const py = Math.round(minY + surRand() * (maxY - minY));
    const tx = px / TILE;
    const ty = py / TILE;
    if (tx >= -0.6 && tx <= W - 0.4 && ty >= -0.6 && ty <= H - 0.4) continue;
    if (isInOuterGateMouth(tx, ty)) continue;

    const outX = tx < 0 ? -tx : tx > W ? tx - W : 0;
    const outY = ty < 0 ? -ty : ty > H ? ty - H : 0;
    const edgeD = Math.hypot(outX, outY);
    const wave = 0.5 + 0.28 * Math.sin(tx * 0.25 + ty * 0.19) + 0.22 * Math.cos(tx * 0.17 - ty * 0.29 + 1.2);
    const spacing = edgeD < 4.5 ? 25 + (1 - wave) * 15 : 30 + (1 - wave) * 24;
    if (wave < 0.22 && edgeD > 3.5) continue;

    const gx = Math.floor(px / surCellSize);
    const gy = Math.floor(py / surCellSize);
    let tooClose = false;
    for (let dy = -2; dy <= 2 && !tooClose; dy += 1) {
      for (let dx = -2; dx <= 2 && !tooClose; dx += 1) {
        const list = surBuckets.get(`${gx + dx},${gy + dy}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k += 1) {
          if (Math.hypot(list[k].x - px, list[k].y - py) < spacing) {
            tooClose = true;
            break;
          }
        }
      }
    }
    if (tooClose) continue;

    const tList = surRand() < 0.55 ? themeSpec.primaryTrees : themeSpec.secondaryTrees;
    const entryObj = { spriteKey: tList[Math.floor(surRand() * tList.length)], x: px, y: py };
    surroundTrees.push(entryObj);
    const bKey = `${gx},${gy}`;
    const bucket = surBuckets.get(bKey);
    if (bucket) bucket.push(entryObj);
    else surBuckets.set(bKey, [entryObj]);
  }
  surroundTrees.sort((a, b) => a.y - b.y);

  const districts = [
    { id: 'plaza', name: `${themeSpec.name} · 核心广场`, x: pcx * TILE, y: pcy * TILE, r: 96 },
    ...buildingRecords.map((b) => ({
      id: `dist_${b.id}`,
      name: b.district,
      x: b.spriteX,
      y: b.spriteY - 16,
      r: b.core ? 90 : 62,
    })),
  ];

  const stagePoints = { entry, exit, shrine };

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
    layers: [
      { id: 1, name: 'ground', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, data: ground },
      { id: 2, name: 'detail', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, data: detailLayer },
      { id: 3, name: 'decoration', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: true, data: decoration },
      { id: 4, name: 'collision', type: 'tilelayer', x: 0, y: 0, width: W, height: H, opacity: 1, visible: false, data: collisionTileLayer },
    ],
  };

  const townMeta = {
    version: 4,
    mapKey: `chapter_${chapterIndex}`,
    chapterIndex,
    fixed: false,
    theme,
    themeName: themeSpec.name,
    scaleMode,
    resolvedScaleBucket,
    seed: String(seed),
    label: `第 ${chapterIndex} 章 · ${themeSpec.name}`,
    chapterTopic: topic,
    defaultTime: themeSpec.defaultTime,
    petalMode: themeSpec.petalMode,
    fenceKind: themeSpec.fenceKind,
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
  };

  const audit = auditGeneratedMap(tiledMap, townMeta, manifest);
  if (!audit.ok) {
    throw new Error(`Audit failed: ${audit.errors.slice(0, 4).join(' | ')}`);
  }

  townMeta.stats = {
    totalTiles: W * H,
    reachableTiles: audit.metrics.reachableTiles,
    pavedConnectedTiles: audit.metrics.pavedTiles,
    buildings: buildingRecords.length,
    coreBuildings: buildingRecords.filter((b) => b.core).length,
    cottages: buildingRecords.filter((b) => !b.core).length,
    enclosedBlocks: audit.metrics.enclosedBlocks,
    bridges: bridges.length,
    colliders: colliders.length,
    overhangs: overhangs.length,
    props: props.length,
    animProps: animProps.length,
    wildlife: wildlife.length,
    villagers: villagers.length,
    interactables: interactables.length,
    surroundTrees: surroundTrees.length,
  };

  // 布局、导航和种子校验完成后，给相邻格的角色脚部各留出 1 像素。
  const wellBase = colliders.find((c) => c.propId === 'plaza_well');
  if (wellBase) {
    wellBase.x += 1;
    wellBase.w -= 2;
  }
  return { tiledMap, townMeta, audit };
}

/**
 * 对外公开的确定性章节地图生成纯函数（内置子种子自动重摇兜底，确保 100% 通过强不变量）
 */
export function generateChapterMap(options, manifest) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const theme = THEME_MAP[options?.theme] ? options.theme : 'spring_academy';
  const scaleMode = options?.scaleMode || 'auto';
  const seedStr = String(options?.seed ?? 'PY-CHAPTER-SEED');
  const chapterIndex = Number(options?.chapterIndex ?? 2);
  const chapterTitle = typeof options?.chapterTitle === 'string' ? options.chapterTitle : '';

  const baseSeed = hashSeed(`${theme}|${scaleMode}|${seedStr}`);
  let lastErr = null;

  for (let attempt = 0; attempt < 36; attempt += 1) {
    const subSeed = attempt === 0 ? baseSeed : mixSeed(baseSeed, attempt);
    try {
      const res = buildSingleAttempt(
        { chapterIndex, chapterTitle, theme, scaleMode, seed: seedStr },
        manifest,
        subSeed,
      );
      const elapsedMs = Number(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(2));
      res.townMeta.generation = {
        seed: seedStr,
        numericSeed: baseSeed,
        attemptUsed: attempt,
        elapsedMs,
      };
      return res;
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(
    `[generateChapterMap] Failed after 36 deterministic sub-seed attempts for (${theme}, ${scaleMode}, ${seedStr}): ${lastErr?.message}`,
  );
}

/**
 * 为第 1 章固定主镇补充与动态章节一致的运行时交互锚点（不改动任何原始布局/碰撞/生态）
 */
export function adaptFixedChapter1(rawTiledMap, rawMeta, manifest) {
  const tiledMap = structuredClone(rawTiledMap);
  const townMeta = structuredClone(rawMeta);
  const topic = getChapterTopic(1);

  townMeta.chapterIndex = 1;
  townMeta.fixed = true;
  townMeta.theme = 'qingsong_classic';
  townMeta.themeName = '经典青松主镇';
  townMeta.scaleMode = 'standard';
  townMeta.resolvedScaleBucket = 'standard';
  townMeta.seed = 'CH1-FIXED-OFFICIAL';
  townMeta.label = '第 1 章 · 青松学镇（全站固定主镇）';
  townMeta.chapterTopic = topic;
  townMeta.defaultTime = 'day';
  townMeta.petalMode = 'sakura';
  townMeta.generation = {
    seed: 'CH1-FIXED-OFFICIAL',
    numericSeed: 0x20261129,
    attemptUsed: 0,
    elapsedMs: 0,
  };

  // 扩展东侧外景草地边界，使第 1 章在桌面右栏展开时右侧边缘同样铺满无缝草地
  if (townMeta.renderBounds && townMeta.renderBounds.width < townMeta.width + 38) {
    townMeta.renderBounds.width = townMeta.width + 40;
  }

  const specById = Object.fromEntries(CORE_HALL_SPECS.map((s) => [s.id, s]));
  for (const b of townMeta.buildings) {
    const spec = specById[b.id];
    if (spec) {
      b.mentor = spec.mentor;
      b.quote = spec.quote;
      b.chapterTopic = topic.title;
    } else {
      b.chapterTopic = topic.title;
    }
    if (!townMeta.interactables.some((it) => it.id === `building_${b.id}`)) {
      townMeta.interactables.push({
        id: `building_${b.id}`,
        kind: 'building',
        buildingId: b.id,
        label: b.label,
        actionLabel: b.core ? `探访${b.label} (E)` : `串门探看${b.label} (E)`,
        x: b.anchor.x * TILE + 8,
        y: b.anchor.y * TILE + 6,
        tileX: b.anchor.x,
        tileY: b.anchor.y,
        radius: 30,
      });
    }
  }

  const { entry, exit, shrine } = townMeta.stagePoints;
  entry.edge = 'south';
  exit.edge = 'east';

  if (!townMeta.interactables.some((it) => it.id === 'chapter_entry')) {
    townMeta.interactables.push({
      id: 'chapter_entry',
      kind: 'chapter_portal',
      portalRole: 'entry',
      label: '第 1 章南门入口',
      actionLabel: '查看南门入口 (第 1 章为起点)',
      x: entry.tileX * TILE + 8,
      y: entry.tileY * TILE + 8,
      tileX: entry.tileX,
      tileY: entry.tileY,
      radius: 30,
    });
  }
  if (!townMeta.interactables.some((it) => it.id === 'chapter_exit')) {
    townMeta.interactables.push({
      id: 'chapter_exit',
      kind: 'chapter_portal',
      portalRole: 'exit',
      label: '东门出镇小径 · 前往第 2 章',
      actionLabel: '前往第 2 章 (E)',
      x: exit.tileX * TILE + 8,
      y: exit.tileY * TILE + 8,
      tileX: exit.tileX,
      tileY: exit.tileY,
      radius: 30,
    });
  }
  if (!townMeta.interactables.some((it) => it.id === 'teleport_shrine')) {
    townMeta.interactables.push({
      id: 'teleport_shrine',
      kind: 'chapter_portal',
      portalRole: 'shrine',
      label: '跨章传送晶柱',
      actionLabel: '开启跨章传送晶柱 (E)',
      x: shrine.interactX * TILE + 8,
      y: shrine.interactY * TILE + 4,
      tileX: shrine.interactX,
      tileY: shrine.interactY,
      radius: 30,
    });
    const shProp = townMeta.props.find((p) => p.id === 'teleport_shrine');
    if (shProp) shProp.interactive = true;
  }

  const audit = auditGeneratedMap(tiledMap, townMeta, manifest);
  return { tiledMap, townMeta, audit };
}
