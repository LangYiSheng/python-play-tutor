/** Bake the Songyin Market outdoor courtyard and indoor maps against authoritative world anchors. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const publicDir = path.join(repo, "frontend/public");
const mapsDir = path.join(publicDir, "assets/maps");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const world = read(path.join(repo, "shared/world/world.json"));
const manifest = read(path.join(publicDir, "assets/pixel/tilesets/super-retro-world/town_tiles.json"));

const W = 48;
const H = 36;
const TILE = 16;
const HUB = "market_hub";
const BOUNDS = { x: -12, y: -10, width: 72, height: 56 };
const SPAWN = { tileX: 24, tileY: 32, direction: "up" };
const SRW_PROPS = "/assets/pixel/props/super-retro-world/";
const MARKET_PROPS = "/assets/pixel/props/market/";
const FARMING_URL = "/assets/pixel/tilesets/super-retro-world/farming_source.png";
const MAYOR_WALL = [1528, 1529, 1530, 1640, 1641, 1642, 1752, 1753, 1754];

const center = (col) => col * TILE + 8;
const bottom = (row) => (row + 1) * TILE;
const idxOf = (x, y) => y * W + x;
const layerOf = (map, name) => map.layers.find((l) => l.name === name);
const touches = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function toTiledProps(values) {
  return Object.entries(values).map(([name, value]) => ({
    name,
    type:
      typeof value === "number"
        ? Number.isInteger(value)
          ? "int"
          : "float"
        : typeof value === "boolean"
          ? "bool"
          : "string",
    value,
  }));
}

function makeObject(name, x, y, width, height, values) {
  return {
    id: 0,
    name,
    type: "prop",
    x,
    y,
    width,
    height,
    rotation: 0,
    visible: true,
    properties: toTiledProps({ collidable: false, ...values }),
  };
}

function cloneMap(base, key) {
  const map = read(path.join(mapsDir, `${base}.json`));
  map.properties = toTiledProps({ mapKey: key, label: world.maps[key].label });
  return map;
}

const pngSizeCache = new Map();
function pngSize(url) {
  if (!pngSizeCache.has(url)) {
    const png = fs.readFileSync(path.join(publicDir, url));
    pngSizeCache.set(url, [png.readUInt32BE(16), png.readUInt32BE(20)]);
  }
  return pngSizeCache.get(url);
}

function makeMarketHub() {
  let seed = 0x531169;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const grid = Array.from({ length: H }, () => Array(W).fill("grass"));
  const rect = (x0, y0, x1, y1, mat) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) grid[y][x] = mat;
    }
  };
  const ellipse = (cx, cy, rx, ry, mat) => {
    for (let y = Math.max(0, Math.ceil(cy - ry)); y <= Math.min(H - 1, Math.floor(cy + ry)); y += 1) {
      for (let x = Math.max(0, Math.ceil(cx - rx)); x <= Math.min(W - 1, Math.floor(cx + rx)); x += 1) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) grid[y][x] = mat;
      }
    }
  };
  const paintRibbon = (points, radius, mat) => {
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = points[i - 1];
      const [c, d] = points[i];
      const steps = Math.ceil(Math.hypot(c - a, d - b) * 4);
      for (let j = 0; j <= steps; j += 1) {
        ellipse(a + ((c - a) * j) / steps, b + ((d - b) * j) / steps, radius, radius, mat);
      }
    }
  };
  const smoothMaterial = (mat) => {
    for (let pass = 0; pass < 2; pass += 1) {
      const prev = grid.map((row) => row.slice());
      for (let y = 1; y < H - 1; y += 1) {
        for (let x = 1; x < W - 1; x += 1) {
          const count = [prev[y - 1][x], prev[y + 1][x], prev[y][x - 1], prev[y][x + 1]].filter((c) => c === mat).length;
          if (count >= 3) grid[y][x] = mat;
          if (prev[y][x] === mat && !count) grid[y][x] = "grass";
        }
      }
    }
  };

  const dirs = [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
  ];
  const maskOf = (x, y, matches) => {
    const around = dirs.map(([dx, dy]) => Boolean(matches(x + dx, y + dy)));
    for (const i of [1, 3, 5, 7]) around[i] &&= around[(i + 7) % 8] && around[(i + 1) % 8];
    return around.reduce((mask, v, i) => mask | (Number(v) << i), 0);
  };

  const single = manifest.tileset.single;
  const blobs = manifest.tileset.blob;
  const singleGid = (key) => {
    assert.ok(Object.hasOwn(single, key), key);
    return single[key] + 1;
  };

  const roadSkeleton = [];
  const road = (name, pts, width = 1.5, mat = "road", tier = "loop") => {
    paintRibbon(pts, width, mat);
    roadSkeleton.push({ name, pts, tier });
  };
  for (const [sign, side] of [
    [-1, "西"],
    [1, "东"],
  ]) {
    const wing = (pts) => pts.map(([d, y]) => [24 + sign * d, y]);
    road(
      `${side}翼回廊`,
      wing([
        [1, 8],
        [5, 8],
        [8, 10],
        [9.5, 13],
        [10, 17],
        [10, 22],
        [8.5, 24],
        [8.5, 26],
        [6, 27],
        [5, 29],
        [1, 30],
      ]),
      1.45,
    );
    road(
      `${side}门前街`,
      wing([
        [10, 18],
        [13, 18],
        [17, 18],
        [19.5, 21],
        [19.5, 27],
        [19, 30],
        [11, 30],
        [6, 30],
      ]),
      1.17,
    );
    road(
      `${side}林下游径`,
      wing([
        [9, 11],
        [13, 9],
        [15, 9],
        [18, 10],
        [19.5, 12],
        [19.5, 16],
        [18, 18],
      ]),
      1.15,
      "dirt",
    );
  }
  road(
    "山门中道",
    [
      [24, 35],
      [24, 30],
      [24, 24],
      [24, 11],
      [24, 6],
    ],
    1.65,
    "road",
    "arterial",
  );
  ellipse(24, 30, 8, 4.4, "plaza");
  rect(19, 25, 29, 29, "plaza");
  rect(18, 5, 30, 10, "plaza");
  ellipse(8.5, 24, 4.5, 3.5, "dirt");
  rect(6, 21, 12, 27, "dirt");
  rect(34, 24, 42, 29, "earth");
  ellipse(7, 6, 4.4, 2.7, "water");
  ellipse(8.5, 5.7, 3.8, 2.5, "water");
  rect(17, 12, 31, 23, "pool");
  for (const mat of ["road", "plaza", "dirt", "earth", "water", "pool"]) smoothMaterial(mat);
  rect(22, 16, 26, 19, "plaza");
  rect(23, 10, 25, 11, "plaza");
  rect(22, 24, 26, 35, "plaza");
  rect(4, 21, 5, 28, "road");
  rect(43, 21, 44, 29, "road");
  rect(7, 18, 13, 19, "road");
  rect(35, 18, 41, 19, "road");
  for (const side of [-1, 1]) {
    const wing = (d) => 24 + d * side;
    paintRibbon(
      [
        [wing(9), 10],
        [wing(11), 10],
        [wing(13), 9],
      ],
      1.1,
      "dirt",
    );
    paintRibbon(
      [
        [wing(19.5), 16],
        [wing(18.5), 18],
        [wing(16), 18],
      ],
      1.15,
      "dirt",
    );
    rect(wing(8), 13, wing(8), 20, "grass");
    rect(wing(7), 24, wing(7), 25, "grass");
    rect(wing(20), 10, wing(20), 11, "dirt");
    grid[17][wing(17)] = "grass";
  }
  rect(11, 31, 15, 32, "road");
  rect(36, 31, 39, 32, "road");
  rect(35, 13, 35, 16, "grass");
  rect(18, 25, 30, 27, "plaza");
  rect(6, 27, 12, 28, "dirt");
  rect(35, 25, 41, 28, "earth");
  rect(36, 29, 39, 29, "road");
  paintRibbon(
    [
      [35, 22],
      [36, 23],
      [40, 23],
      [42, 22],
    ],
    0.8,
    "dirt",
  );

  const hubBuildings = Object.fromEntries(world.maps[HUB].buildings.map((b) => [b.id, b]));
  const roomSpecs = [
    ["market_academy", hubBuildings.market_academy.anchor.x, hubBuildings.market_academy.anchor.y, "house_04", "crest_library", "北庭", "plaza"],
    ["market_tailor", hubBuildings.market_tailor.anchor.x, hubBuildings.market_tailor.anchor.y, "house_08", "crest_workshop", "西廊", "road"],
    ["market_cottage", hubBuildings.market_cottage.anchor.x, hubBuildings.market_cottage.anchor.y, "house_06", "banner_green", "东庭", "road"],
  ];
  for (const [, x, y, , , , apron] of roomSpecs) rect(x - 2, y, x + 2, y + 1, apron);

  const roadGate = {
    id: "market_shrine",
    edge: "south",
    tileX: 24,
    tileY: 35,
    spawnX: SPAWN.tileX,
    spawnY: SPAWN.tileY,
    direction: SPAWN.direction,
  };
  const meta = {
    version: 4,
    mapKey: HUB,
    label: "松林书院 · 庭院市集",
    width: W,
    height: H,
    tileSize: TILE,
    renderBounds: BOUNDS,
    spawn: SPAWN,
    stagePoints: {
      entry: roadGate,
      exit: { ...roadGate },
      shrine: { id: "market_shrine", tileX: 24, tileY: 9, interactX: 24, interactY: 10, spawnX: 24, spawnY: 11, direction: "down" },
    },
    districts: [],
    buildings: [],
    bridges: [],
    roadSkeleton,
    waterAnimCells: [],
    colliders: [],
    overhangs: [],
    props: [],
    customProps: [],
    animProps: [],
    lights: [],
    farmers: [],
    villagers: [],
    wildlife: [],
    interactables: [],
    surroundTrees: [],
    navGrid: [],
    petalMode: "pine",
  };

  const map = cloneMap("town_hub", HUB);
  Object.assign(map, { width: W, height: H, renderBounds: BOUNDS });
  for (const name of ["ground", "detail", "decoration", "collision"]) {
    Object.assign(layerOf(map, name), { width: W, height: H, data: Array(W * H).fill(0) });
  }
  const ground = layerOf(map, "ground").data;
  const detail = layerOf(map, "detail").data;
  const deco = layerOf(map, "decoration").data;
  const surface = { ...layerOf(map, "detail"), id: map.nextlayerid++, name: "water", data: Array(W * H).fill(0) };
  map.layers.splice(map.layers.indexOf(layerOf(map, "detail")), 0, surface);
  Object.assign(layerOf(map, "landscape"), BOUNDS, {
    data: Array(BOUNDS.width * BOUNDS.height).fill(singleGid("grass")),
  });
  const objects = (layerOf(map, "objects").objects = []);
  const outer = (layerOf(map, "landscape_trees").objects = []);

  const isWet = (m) => m === "water" || m === "pool";
  const isPath = (m) => ["road", "plaza", "dirt", "earth"].includes(m);
  const bridgeCells = new Set();
  for (const [id, y0, y1, material, label] of [
    ["north", 12, 15, "stone", "砚台石桥"],
    ["south", 20, 23, "wood", "听荷木桥"],
  ]) {
    meta.bridges.push({ id: `bridge_${id}`, x0: 23, x1: 25, y0, y1, orientation: "v", style: "v", material, label });
    for (let y = y0; y <= y1; y += 1) {
      for (let x = 23; x <= 25; x += 1) {
        const i = idxOf(x, y);
        bridgeCells.add(i);
        const piece = material === "stone" ? "plank_stone_" : "plank_h_";
        detail[i] = singleGid(piece + ["l", "m", "r"][x - 23]);
      }
    }
  }

  const beds = [
    [4, 11, 2.5, "flower_e"],
    [11, 10, 2, "flower_b"],
    [15, 5, 3, "flower_c"],
    [33, 5, 2.5, "flower_c"],
    [34, 11, 2.2, "flower_e"],
    [44, 8, 2.8, "flower_b"],
    [4, 30, 3, "flower_d"],
    [12, 33, 2.6, "flower_b"],
    [36, 33, 2.5, "flower_b"],
    [44, 31, 2.5, "flower_e"],
    [19, 27, 1.5, "flower_a"],
    [29, 27, 1.5, "flower_a"],
    [39, 22, 2, "flower_c"],
  ];
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = idxOf(x, y);
      const mat = grid[y][x];
      ground[i] = singleGid("grass");
      if (mat !== "grass") {
        const mask = maskOf(x, y, (nx, ny) => {
          const other = grid[ny]?.[nx];
          if (other === mat) return true;
          if (!isPath(mat)) return false;
          return isPath(other) || bridgeCells.has(idxOf(nx, ny)) || (ny === H && nx >= 22 && nx <= 26);
        });
        const gid = blobs[mat][String(mask)] + 1;
        assert.ok(Number.isFinite(gid), `${mat} mask ${mask}`);
        if (isWet(mat)) {
          surface.data[i] = gid;
          meta.waterAnimCells.push({ x, y, kind: mat, mask });
          if (!bridgeCells.has(i)) meta.colliders.push({ x: x * TILE, y: y * TILE, w: TILE, h: TILE, kind: "water", label: "荷岸" });
        } else {
          ground[i] = gid;
        }
      } else {
        const bed = beds.find(([cx, cy, r]) => Math.hypot(cx - x, (cy - y) * 1.3) < r);
        if (bed && random() < 0.68) detail[i] = singleGid(bed[3]);
        else if (random() < 0.19) detail[i] = singleGid(random() < 0.65 ? "blade_b" : "blade_c");
      }
    }
  }
  for (const [x, y, k] of [
    [19, 13, "lily_pink"],
    [20, 13, "lily_tiny"],
    [18, 15, "lily_b"],
    [30, 14, "lily_blue"],
    [29, 13, "lily_small"],
    [28, 18, "lily_a"],
    [18, 19, "lily_pink"],
    [19, 20, "lily_a"],
    [21, 22, "lily_pink"],
    [27, 22, "lily_blue"],
    [30, 20, "lily_pink"],
    [29, 21, "lily_b"],
    [6, 6, "lily_pink"],
    [8, 7, "lily_tiny"],
    [10, 5, "lily_blue"],
  ]) {
    detail[idxOf(x, y)] = singleGid(k);
  }

  const box = (x, y, w, h, kind, label, owner = {}) => {
    const record = { x, y, w, h, kind, label, ...owner };
    meta.colliders.push(record);
    return record;
  };
  const overhang = (x, y, w, h, kind, label, owner) => {
    meta.overhangs.push({ x, y, w, h, kind, label, ...owner });
  };
  const light = (x, y, radius = 37, kind = "lamp") => {
    meta.lights.push({ x, y, radius, kind, color: kind === "arcane" ? 0xa7e9d9 : 0xffd298, alpha: 0.46, flicker: 0.045, alwaysOn: kind === "arcane" });
  };

  for (const [id, col, row, houseKey, crestKey, district, apronMat] of roomSpecs) {
    const info = hubBuildings[id];
    const { label, object_name: objectName, purpose } = info;
    const house = manifest.houses[houseKey];
    const { width: w, height: h } = house;
    assert.ok(house.door && house.windows.length && manifest.props[crestKey] && !crestKey.includes("chest"));
    const x = center(col) - house.door.dx - 8;
    const y = row * TILE - h;
    const [l, t, r, b] = house.visualBbox;
    const visualBox = { x: x + l, y: y + t, w: r - l, h: b - t };
    const wallBox = box(x + l + 3, row * TILE - 18, r - l - 6, 18, "building_base", `${label}墙基`, { buildingId: id });
    overhang(x + l, y + t, r - l, h - 18 - t, "roof_overhang", `${label}屋檐`, { buildingId: id });
    const anchor = { x: col, y: row };
    meta.buildings.push({
      id,
      label,
      purpose,
      objectName,
      core: true,
      houseKey,
      crestKey,
      crestOffY: houseKey === "house_06" ? -35 : -h + 22,
      district,
      cx: col,
      by: row - 1,
      anchor,
      apronMat,
      color: { 北庭: "#476658", 西廊: "#af7858", 东庭: "#59775f" }[district],
      spriteX: x + w / 2,
      spriteY: row * TILE,
      x,
      y,
      width: w,
      height: h,
      visualBox,
      wallBox,
      door: { ...house.door, x: x + house.door.dx, y: y + house.door.dy },
      windows: house.windows.map((win) => ({ ...win, x: x + win.x, y: y + win.y })),
    });
    objects.push(makeObject(objectName, x, y, w, h, { sprite: `srw_${houseKey}`, building_id: id, apronMat }));
  }

  const prop = (key, col, row, { id = `${key}_${col}_${row}`, width, depth = 11, lift = 0, offsetX = 0, offsetY = 0, footOffsetX = 0, accessory = false } = {}) => {
    const art = manifest.props[key];
    assert.ok(art, key);
    const x = center(col) + offsetX;
    const base = bottom(row) + offsetY;
    const y = base - lift;
    const isTree = key.startsWith("tree_");
    const w = art.width;
    const h = art.height;
    const footprint = width ?? (isTree ? 11 : Math.max(6, Math.min(w - 4, 30)));
    const canopy = h > 20 && !accessory;
    meta.props.push({ id, spriteKey: key, x, y, width: w, height: h, depthY: accessory ? base + 0.2 : y, kind: isTree ? "tree" : "prop", interactive: id.startsWith("market_"), canopyFade: canopy });
    objects.push(makeObject(id, Math.round(x - w / 2), y - h, w, h, { sprite: `srw_${key}`, depth: row + 1 + (accessory ? 0.2 : 0) }));
    if (footprint) box(Math.round(x + footOffsetX - footprint / 2), base - depth, footprint, depth, "prop", key, { propId: id });
    if (canopy) overhang(Math.round(x - w / 2), y - h, w, h - depth, "canopy_overhang", key, { propId: id });
  };

  const outdoorInteractionLabels = {
    market_shrine: "往返晶柱",
    market_pet_yard: "伴宠小院",
    market_zen_stall: "Python 书卷摊",
    market_bounty_board: "悬赏公告栏",
    market_star_ranking: "青松星榜",
    market_photo_wall: "班级合影墙",
  };
  const registerInteraction = (id, col, row) => {
    const auth = world.interactions[id];
    assert.ok(auth && auth.map_key === HUB, `Missing world interaction: ${id}`);
    assert.equal(auth.tile_x, col, `${id} tile_x mismatch with world.json`);
    assert.equal(auth.tile_y, row, `${id} tile_y mismatch with world.json`);
    const label = outdoorInteractionLabels[id] ?? auth.label;
    meta.interactables.push({
      id,
      label,
      kind: "prop",
      tileX: col,
      tileY: row,
      x: center(col),
      y: bottom(row) - 4,
      radius: 24,
      actionLabel: auth.action_label ?? label,
    });
  };
  const landmark = (id, texture, col, row) => {
    const [w, h] = pngSize(texture);
    const x = center(col);
    const y = bottom(row);
    meta.customProps.push({ id, texture, tileX: col, tileY: row, width: w, height: h, interactionId: id });
    objects.push(makeObject(id, Math.round(x - w / 2), y - h, w, h, { texture, interaction_id: id }));
    box(Math.round(x - w / 2) + 3, y - 10, w - 6, 10, "prop", world.interactions[id].label, { propId: id });
    if (h > 20) overhang(Math.round(x - w / 2), y - h, w, h - 10, "canopy_overhang", id, { propId: id });
    registerInteraction(id, col, row + 1);
  };
  const anim = (key, col, row) => {
    const a = manifest.anims[key];
    const x = center(col);
    const y = bottom(row);
    const id = `${key}_${col}_${row}`;
    meta.animProps.push({ id, animKey: key, x, y, depthY: y, kind: "water_fx" });
    objects.push(makeObject(id, x - a.frameWidth / 2, y - a.frameHeight, a.frameWidth, a.frameHeight, { texture: a.url, frame_x: 0, frame_y: 0, frame_width: a.frameWidth, frame_height: a.frameHeight }));
  };

  for (const [i, [x, y]] of [
    [5, 5],
    [9, 6],
    [20, 15],
    [29, 15],
    [18, 17],
    [30, 18],
    [21, 20],
    [28, 20],
    [19, 22],
    [28, 13],
  ].entries()) {
    anim(i % 3 ? "water_shimmer" : "water_ripple", x, y);
  }

  prop("well_full", 24, 18, { id: "island_well", width: 22 });
  light(center(24), bottom(18) - 12, 34, "arcane");
  prop("crystal_cyan", 24, 9, { id: "market_shrine", width: 12 });
  light(center(24), bottom(9) - 18, 39, "arcane");
  registerInteraction("market_shrine", 24, 10);

  for (const [x, y, key] of [
    [20, 6, "potted_plant_01"],
    [28, 6, "potted_plant_01"],
    [20, 9, "potted_plant_11"],
    [28, 9, "potted_plant_11"],
    [7, 22, "market_stall"],
    [11, 25, "table_cloth"],
    [11, 26, "stool"],
    [13, 16, "mailbox_red"],
    [35, 16, "mailbox_blue"],
    [38, 21, "bench_back"],
    [40, 21, "potted_plant_05"],
    [35, 14, "potted_plant_06"],
    [40, 28, "bucket_water"],
    [39, 27, "log_hollow"],
    [41, 25, "stump"],
    [28, 26, "bench_back"],
    [20, 31, "bench_back"],
    [28, 31, "bench_back"],
  ]) {
    prop(key, x, y);
  }
  prop("potted_plant_10", 20, 33, { offsetX: -4 });
  prop("potted_plant_10", 28, 33, { offsetX: 4 });
  prop("rock_26", 13, 5, { offsetX: 6 });
  prop("book_04", 11, 25, { width: 0, lift: 13, accessory: true });

  landmark("market_bounty_board", `${MARKET_PROPS}bounty_board.png`, 16, 28);
  landmark("market_star_ranking", `${MARKET_PROPS}star_stele.png`, 32, 28);
  light(center(32), bottom(28) - 24, 24, "arcane");
  landmark("market_photo_wall", `${MARKET_PROPS}photo_wall_board.png`, 20, 26);
  landmark("market_zen_stall", `${MARKET_PROPS}scroll_stand.png`, 8, 25);
  landmark("market_pet_yard", manifest.props.welcome_sign.url, 36, 26);

  const walls = new Map();
  const fence = (x0, y0, x1, y1, kind) => {
    const dx = Math.sign(x1 - x0);
    const dy = Math.sign(y1 - y0);
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let j = 0; j <= n; j += 1) walls.set(idxOf(x0 + dx * j, y0 + dy * j), kind);
  };
  for (const [x0, x1] of [
    [17, 21],
    [27, 31],
  ]) {
    fence(x0, 4, x1, 4, "stone");
  }
  fence(8, 11, 12, 11, "wood");
  fence(36, 12, 40, 12, "wood");
  fence(34, 24, 34, 29, "wood");
  fence(34, 24, 42, 24, "wood");
  fence(42, 24, 42, 29, "wood");
  fence(40, 29, 42, 29, "wood");
  fence(34, 29, 35, 29, "wood");
  for (const [i, kind] of walls) {
    const x = i % W;
    const y = Math.floor(i / W);
    const mask = maskOf(x, y, (nx, ny) => nx >= 0 && nx < W && walls.get(idxOf(nx, ny)) === kind);
    deco[i] = blobs[`fence_${kind}`][mask] + 1;
    assert.ok(Number.isFinite(deco[i]));
    box(x * TILE, y * TILE + 7, TILE, 9, "fence", "庭院栏杆");
  }

  const lamps = [
    [18, 7, "lamp_04", 38],
    [30, 7, "lamp_05", 38],
    [16, 13, "lamp_05", 35, -2],
    [32, 13, "lamp_04", 35, 2],
    [16, 18, "lamp_05", 35, -2],
    [32, 18, "lamp_04", 35, 2],
    [17, 25, "lamp_04", 36],
    [31, 25, "lamp_05", 36],
    [18, 29, "lamp_04", 38],
    [30, 29, "lamp_05", 38],
    [21, 34, "lamp_04", 32],
    [27, 34, "lamp_05", 32],
    [7, 17, "lamp_04", 36, -3],
    [41, 17, "lamp_05", 36, 3],
    [3, 24, "lamp_04", 35],
    [45, 24, "lamp_05", 35],
    [10, 32, "lamp_04", 34],
    [40, 32, "lamp_05", 34],
    [3, 10, "lamp_04", 30],
    [45, 10, "lamp_05", 30],
    [12, 8, "lamp_05", 30],
    [36, 8, "lamp_04", 30],
    [6, 26, "lamp_04", 34],
    [35, 28, "lamp_04", 34, 3],
  ];
  for (const [col, row, key, radius, offsetX = 0] of lamps) {
    prop(key, col, row, { width: 10, depth: 9, footOffsetX: key === "lamp_04" ? -4 : 4, offsetX });
    light(center(col) + offsetX + (key === "lamp_04" ? 4 : -6), bottom(row) - 14, radius);
  }
  for (const [x, y, offsetY] of [
    [22, 11, 0],
    [26, 11, 0],
    [21, 24, -5],
    [27, 24, -5],
  ]) {
    prop("potted_plant_09", x, y, { width: 8, depth: 6, offsetY });
  }
  for (const [x, y, key] of [
    [35, 25, "flower_c"],
    [37, 27, "blade_c"],
    [38, 28, "blade_b"],
  ]) {
    detail[idxOf(x, y)] = singleGid(key);
  }
  for (const [x, y, k] of [
    [2, 3, 2],
    [5, 3, 3],
    [11, 3, 4],
    [15, 3, 11],
    [18, 3, 1],
    [20, 2, 3],
    [28, 2, 3],
    [30, 3, 1],
    [33, 3, 4],
    [37, 4, 2],
    [39, 3, 3],
    [42, 4, 4],
    [45, 3, 11],
    [2, 7, 4],
    [13, 2, 3],
    [16, 7, 1],
    [32, 7, 1],
    [34, 7, 3],
    [37, 6, 5],
    [39, 7, 5],
    [41, 7, 5],
    [43, 7, 6],
    [46, 8, 2],
    [1, 12, 3],
    [46, 13, 3],
    [2, 17, 11],
    [46, 18, 4],
    [2, 21, 4],
    [46, 22, 11],
    [9, 35, 3],
    [36, 21, 3],
    [1, 27, 2],
    [2, 29, 3],
    [46, 28, 4],
    [46, 30, 3],
    [2, 34, 11],
    [5, 33, 4],
    [7, 35, 2],
    [12, 34, 3],
    [14, 33, 4],
    [18, 34, 3],
    [30, 34, 3],
    [34, 33, 4],
    [37, 35, 2],
    [41, 35, 4],
    [44, 35, 3],
    [46, 34, 11],
  ]) {
    prop(`tree_${String(k).padStart(2, "0")}`, x, y);
  }
  for (const [x, y] of [
    [3, 8],
    [11, 4],
    [14, 7],
    [16, 4],
    [33, 4],
    [36, 6],
    [40, 7],
    [44, 10],
    [2, 23],
    [4, 32],
    [13, 32],
    [34, 32],
    [44, 33],
    [45, 25],
  ]) {
    if (grid[y][x] === "grass") detail[idxOf(x, y)] = singleGid("bush_a");
  }

  const species = ["tree_01", "tree_02", "tree_03", "tree_04", "tree_08", "tree_10", "tree_11", "tree_14"];
  const minGap = 33;
  const buckets = new Map();
  const acceptedY = new Set();
  for (let i = 0; i < 14500; i += 1) {
    const x = Math.floor((BOUNDS.x + random() * BOUNDS.width) * TILE);
    const y = (BOUNDS.y + random() * BOUNDS.height) * TILE;
    if (x >= -9 && x < W * TILE + 9 && y >= -2 && y < H * TILE + 39) continue;
    if (Math.abs(x - center(24)) < 30 && y > H * TILE) continue;
    const gx = Math.floor(x / minGap);
    const gy = Math.floor(y / minGap);
    const close = dirs
      .concat([[0, 0]])
      .some(([dx, dy]) => (buckets.get(`${gx + dx},${gy + dy}`) ?? []).some((p) => Math.hypot(x - p.x, y - p.y) < minGap));
    if (close || acceptedY.has(y)) continue;
    const tree = { spriteKey: species[Math.floor(random() * species.length)], x, y };
    const bucket = `${gx},${gy}`;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(tree);
    acceptedY.add(y);
    meta.surroundTrees.push(tree);
  }
  meta.surroundTrees.sort((a, b) => a.y - b.y);
  for (const [i, t] of meta.surroundTrees.entries()) {
    const a = manifest.props[t.spriteKey];
    outer.push(makeObject(`outer_pine_${i}`, t.x - a.width / 2, t.y - a.height, a.width, a.height, { sprite: `srw_${t.spriteKey}`, depth: -20 + t.y / 2048 }));
  }

  for (const [id, name, x, y, r] of [
    ["academy", "书院前庭", 24, 6, 80],
    ["pond", "砚池双桥", 24, 18, 110],
    ["tailor", "西廊衣市", 9, 20, 85],
    ["cottage", "竹影小筑", 38, 18, 80],
    ["plaza", "迎松广场", 24, 30, 96],
    ["zen", "书卷西廊", 8, 25, 62],
    ["pets", "伴宠小院", 39, 26, 65],
  ]) {
    meta.districts.push({ id, name, x: center(x), y: bottom(y), r });
  }

  const terrainCodes = { grass: 0, road: 1, plaza: 2, dirt: 3, earth: 4, water: 5, pool: 6 };
  meta.navGrid = grid.flat().map((m, i) => {
    const x = i % W;
    const y = Math.floor(i / W);
    const feet = { x: center(x) - 5, y: y * TILE + 5, w: 10, h: 9 };
    return meta.colliders.some((c) => touches(feet, c)) ? 9 : bridgeCells.has(i) ? 1 : terrainCodes[m];
  });
  layerOf(map, "collision").data = meta.navGrid.map((c) => Number(c === 9));

  for (const [id, name, key, waypoints, lines] of [
    ["weaver", "阿绫", "chara_20", [[8, 19], [12, 19], [12, 20], [8, 20]], ["这匹蓝布刚染好，等檐下的风把它吹干。"]],
    ["reader", "砚秋", "chara_8", [[19, 10], [22, 10], [22, 8], [19, 8]], ["我把书签落在书院了。你要过去？一起走石桥吧。"]],
    ["keeper", "沈伯", "chara_19", [[9, 27], [11, 27], [12, 27], [10, 27]], ["这一卷还没装订好，先翻旁边那本。"]],
    ["gardener", "小竹", "chara_5", [[38, 26], [40, 26], [40, 25], [38, 25]], ["兔子刚钻进木头洞，又从另一头冒出来了。"]],
  ]) {
    meta.villagers.push({ id, name, spriteKey: key, speed: 17, waypoints, lines, x: center(waypoints[0][0]), y: bottom(waypoints[0][1]) - 4 });
  }
  for (const [id, speciesKind, key, x, y, name] of [
    ["heron", "bird", "bird1", 20, 11, "白羽雀"],
    ["blue", "bird", "bird4", 28, 24, "靛蓝雀"],
    ["green", "bird", "bird5", 37, 11, "竹间雀"],
    ["red", "bird", "bird3", 16, 32, "栗羽雀"],
    ["bunny", "bunny", "bunny1", 37, 28, "雪球"],
    ["rabbit", "bunny", "bunny2", 41, 28, "灰耳"],
    ["cat", "cat_roam", "cat3", 13, 19, "墨团"],
    ["fox", "fox", "fox1", 14, 8, "赤尾"],
  ]) {
    meta.wildlife.push({
      id,
      species: speciesKind,
      spriteKey: key,
      x: center(x),
      y: bottom(y) - 4,
      homeX: center(x),
      homeY: bottom(y) - 4,
      name,
      roamRadius: speciesKind === "bunny" ? 4 : 28,
      ...(speciesKind === "bird" ? { colorIdx: Number(key.slice(-1)) - 1, facingLeft: x > 24 } : { petMsg: `${name}凑过来，轻轻碰了碰你的手。` }),
    });
  }
  for (const b of meta.buildings) {
    meta.interactables.push({
      id: b.id,
      buildingId: b.id,
      kind: "building",
      tileX: b.anchor.x,
      tileY: b.anchor.y,
      x: center(b.anchor.x),
      y: bottom(b.anchor.y) - 4,
      label: b.label,
      actionLabel: `进入${b.label}`,
      radius: 24,
    });
  }

  const clearStep = (x, y, nx, ny) => {
    const sweep = {
      x: center(Math.min(x, nx)) - 5,
      y: Math.min(y, ny) * TILE + 8.5,
      w: Math.abs(nx - x) * TILE + 10,
      h: Math.abs(ny - y) * TILE + 7,
    };
    return !meta.colliders.some((c) => touches(c, sweep));
  };
  const sweptSeen = new Set([idxOf(SPAWN.tileX, SPAWN.tileY)]);
  const queue = [[SPAWN.tileX, SPAWN.tileY]];
  for (let head = 0; head < queue.length; head += 1) {
    const [tx, ty] = queue[head];
    for (const [nx, ny] of [
      [tx - 1, ty],
      [tx + 1, ty],
      [tx, ty - 1],
      [tx, ty + 1],
    ]) {
      const i = idxOf(nx, ny);
      if (nx < 0 || nx >= W || ny < 0 || ny >= H || layerOf(map, "collision").data[i] || sweptSeen.has(i)) continue;
      if (!clearStep(tx, ty, nx, ny)) continue;
      sweptSeen.add(i);
      queue.push([nx, ny]);
    }
  }

  const fixtures = [
    ...objects.filter((o) => !o.properties.some((p) => p.name === "frame_width")).map((o) => ({ id: o.name, x: o.x, y: o.y, w: o.width, h: o.height })),
    ...Array.from(walls.keys(), (i) => ({ id: `fence_${i}`, x: (i % W) * TILE, y: Math.floor(i / W) * TILE, w: TILE, h: TILE })),
  ];
  for (const [i, a] of fixtures.entries()) {
    for (const b of fixtures.slice(i + 1)) {
      if (a.id.startsWith("tree_") && b.id.startsWith("tree_")) continue;
      if (a.id === "table_cloth_11_25" && b.id === "book_04_11_25") continue;
      assert.ok(!touches(a, b), `sprite overlap: ${a.id} / ${b.id}`);
    }
  }
  for (const [i, a] of meta.colliders.entries()) {
    for (const b of meta.colliders.slice(i + 1)) {
      assert.ok(!touches(a, b), `solid overlap: ${a.propId ?? a.label} / ${b.propId ?? b.label}`);
    }
  }
  const checkSwept = (x, y, label) => assert.ok(sweptSeen.has(idxOf(x, y)), `${HUB} unreachable ${label} (${x},${y})`);
  for (const [id, a] of Object.entries(world.interactions)) if (a.map_key === HUB) checkSwept(a.tile_x, a.tile_y, id);
  for (const p of world.portals) {
    for (const a of [p.from, p.to]) if (a.map_key === HUB) checkSwept(a.tile_x, a.tile_y, p.id);
  }
  const checkLane = (x0, x1, y0, y1, surfaces) => {
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        checkSwept(x, y, "lane");
        assert.ok(surfaces.includes(grid[y][x]), `lane material at ${x},${y}`);
        if (y > y0) assert.ok(clearStep(x, y - 1, x, y), `lane blocked vertically at ${x},${y}`);
        if (x > x0) assert.ok(clearStep(x - 1, y, x, y), `lane blocked horizontally at ${x},${y}`);
      }
    }
  };
  checkLane(4, 5, 12, 16, ["dirt"]);
  checkLane(43, 44, 12, 16, ["dirt"]);
  checkLane(14, 15, 12, 22, ["road"]);
  checkLane(33, 34, 12, 22, ["road"]);
  checkLane(4, 5, 21, 28, ["road"]);
  checkLane(43, 44, 21, 29, ["road"]);
  checkLane(36, 39, 29, 30, ["road"]);
  checkLane(22, 26, 24, 35, ["plaza"]);
  checkLane(22, 23, 16, 19, ["plaza"]);
  checkLane(25, 26, 16, 19, ["plaza"]);
  checkLane(9, 12, 22, 22, ["dirt"]);
  checkLane(6, 12, 27, 28, ["dirt"]);
  assert.ok(clearStep(19, 8, 29, 8), "academy forecourt");
  for (const b of meta.bridges) for (let y = b.y0; y <= b.y1; y += 1) checkSwept(24, y, b.id);
  for (const v of meta.villagers) {
    for (let i = 0; i < v.waypoints.length; i += 1) {
      const [x, y] = v.waypoints[i];
      const [nx, ny] = v.waypoints[(i + 1) % v.waypoints.length];
      assert.ok((x === nx || y === ny) && clearStep(x, y, nx, ny), `patrol collision: ${v.id}`);
      const steps = Math.max(Math.abs(nx - x), Math.abs(ny - y));
      for (let j = 0; j <= steps; j += 1) checkSwept(Math.round(x + ((nx - x) * j) / steps), Math.round(y + ((ny - y) * j) / steps), v.id);
    }
  }
  for (const w of meta.wildlife) checkSwept(Math.floor(w.x / TILE), Math.floor(w.y / TILE), w.id);

  const collision = layerOf(map, "collision").data;
  const tileSeen = new Set([idxOf(SPAWN.tileX, SPAWN.tileY)]);
  const tileQueue = [[SPAWN.tileX, SPAWN.tileY]];
  for (let head = 0; head < tileQueue.length; head += 1) {
    const [tx, ty] = tileQueue[head];
    for (const [nx, ny] of [
      [tx - 1, ty],
      [tx + 1, ty],
      [tx, ty - 1],
      [tx, ty + 1],
    ]) {
      const i = idxOf(nx, ny);
      if (nx < 0 || nx >= W || ny < 0 || ny >= H || collision[i] || tileSeen.has(i)) continue;
      tileSeen.add(i);
      tileQueue.push([nx, ny]);
    }
  }
  meta.stats = {
    reachableTiles: tileSeen.size,
    sweptReachableTiles: sweptSeen.size,
    totalTiles: W * H,
    buildings: meta.buildings.length,
    colliders: meta.colliders.length,
    overhangs: meta.overhangs.length,
    props: meta.props.length,
    customProps: meta.customProps.length,
    animProps: meta.animProps.length,
    surroundTrees: meta.surroundTrees.length,
  };

  let nextId = 1;
  for (const l of map.layers) for (const o of l.objects ?? []) o.id = nextId++;
  map.nextobjectid = nextId;
  return { map, meta };
}

function buildIndoorRoom(
  key,
  plankBase,
  buildLayout,
  requiredPoints,
  { framingDepth = -10, exitDepth = -9, minWalkableY = 2 } = {},
) {
  const room = cloneMap("library", key);
  room.layers = room.layers.filter((l) => l.name !== "reading_rug");
  const rw = room.width;
  const rh = room.height;
  const cols = room.tilesets[0].columns;
  const timberTile = (tx, ty) => 1 + ty * cols + tx;

  layerOf(room, "ground").data = layerOf(room, "ground").data.map((_, index) => {
    const x = index % rw;
    const y = Math.floor(index / rw);
    return plankBase + [0, 2, 0, 0, 3, 0, 1][(y + 3 * x) % 7];
  });
  layerOf(room, "walls").data = layerOf(room, "walls").data.map((_, index) => {
    const x = index % rw;
    const y = Math.floor(index / rw);
    const col = x === 0 ? 0 : x === rw - 1 ? 2 : 1;
    if (y === 0) return MAYOR_WALL[col];
    if (y === 1) return MAYOR_WALL[3 + col];
    if (y === 2) return MAYOR_WALL[6 + col];
    if (y === rh - 1) return timberTile(74 + col, 7);
    return col === 1 ? 0 : timberTile(74 + col, 8);
  });
  const collision = layerOf(room, "collision").data.map((_, index) => {
    const x = index % rw;
    const y = Math.floor(index / rw);
    return Number(x === 0 || x === rw - 1 || y < minWalkableY || y === rh - 1);
  });
  layerOf(room, "collision").data = collision;

  const prop = (name, col, footRow, texture, width, height, footprintWidth = 0, footprintDepth = 1, extra = {}) => ({
    name,
    col,
    footRow,
    width,
    height,
    footprintWidth,
    footprintDepth,
    properties: { texture, collidable: false, ...extra },
  });
  const frame = (name, col, footRow, [fx, fy, fw, fh], footprintWidth = 0, footprintDepth = 1, extra = {}) =>
    prop(name, col, footRow, FARMING_URL, fw, fh, footprintWidth, footprintDepth, {
      frame_x: fx,
      frame_y: fy,
      frame_width: fw,
      frame_height: fh,
      ...extra,
    });
  const floor = (name, col, footRow, texture, width, height, extra = {}) =>
    prop(name, col, footRow, texture, width, height, 0, 1, { depth: -10, ...extra });
  const floorFrame = (name, col, footRow, area, extra = {}) => frame(name, col, footRow, area, 0, 1, { depth: -8, ...extra });
  const hanging = (name, px, bottomPx, area, extra = {}) => frame(name, px / TILE, bottomPx / TILE - 1, area, 0, 1, extra);
  const warmWindow = (name, xPx) => [
    hanging(`${name}_glass`, xPx + 6, 28, [1668, 120, 24, 15], { depth: 1.1 }),
    hanging(`${name}_left_curtain`, xPx, 30, [1682, 151, 9, 19], { depth: 1.2 }),
    hanging(`${name}_right_curtain`, xPx + 27, 30, [1700, 151, 9, 19], { depth: 1.2 }),
  ];
  const curtainWindow = (name, xPx) => [
    hanging(`${name}_glass`, xPx + 6, 27, [1668, 120, 24, 15], { depth: 1.2 }),
    hanging(`${name}_left_curtain`, xPx, 29, [1618, 151, 9, 19], { depth: 1.6 }),
    hanging(`${name}_right_curtain`, xPx + 27, 29, [1636, 151, 9, 19], { depth: 1.6 }),
  ];
  const wallLantern = (name, xPx, bottomPx = 36) => hanging(name, xPx, bottomPx, [1748, 467, 12, 23], { depth: 2.2 });
  const fullBookcase = (name, col, footRow, extra = {}) => {
    const shelfDepth = footRow + 1 + 0.05;
    const booksDepth = footRow + 1 + 0.25;
    return [
      frame(name, col, footRow, [1696, 576, 32, 32], 2, 1, { depth: shelfDepth, ...extra }),
      frame(`${name}_books_upper`, col, footRow - 1, [1696, 560, 32, 16], 0, 1, { depth: booksDepth }),
      frame(`${name}_books_lower`, col, footRow, [1696, 560, 32, 16], 0, 1, { depth: booksDepth }),
    ];
  };

  const layout = [
    floor("timber_framing", 0, 13, `${SRW_PROPS}teaching-rooms/timber-framing.png`, 288, 224, { depth: framingDepth }),
    ...buildLayout({ prop, frame, floor, floorFrame, hanging, warmWindow, curtainWindow, wallLantern, fullBookcase }),
    floor("exit_door", 8, 13, `${SRW_PROPS}teaching-rooms/threshold.png`, 48, 16, { depth: exitDepth }),
  ];

  const objects = layout.map((item, index) => {
    const { name, col, footRow, width, height, footprintWidth, footprintDepth, properties } = item;
    for (let dy = 0; dy < footprintDepth; dy += 1) {
      for (let dx = 0; dx < footprintWidth; dx += 1) {
        const cx = col + dx;
        const cy = footRow - dy;
        assert.ok(Number.isInteger(cx) && Number.isInteger(cy) && cx >= 0 && cx < rw && cy >= 0 && cy < rh, `Invalid footprint in ${key}: ${name}`);
        collision[cy * rw + cx] = 1;
      }
    }
    return {
      id: index + 1,
      name,
      type: "prop",
      x: Math.round(col * TILE),
      y: Math.round((footRow + 1) * TILE - height),
      width,
      height,
      rotation: 0,
      visible: true,
      properties: toTiledProps(properties),
    };
  });

  layerOf(room, "furniture").objects = objects;
  room.nextobjectid = objects.length + 1;

  const arrival = world.portals.find((p) => p.to.map_key === key).to;
  const visited = new Set();
  const q = [[arrival.tile_x, arrival.tile_y]];
  for (let head = 0; head < q.length; head += 1) {
    const [x, y] = q[head];
    const i = y * rw + x;
    if (x < 0 || y < 0 || x >= rw || y >= rh || collision[i] || visited.has(i)) continue;
    visited.add(i);
    q.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
  }
  const required = [
    ...requiredPoints,
    ...Object.values(world.interactions)
      .filter((a) => a.map_key === key)
      .map((a) => [a.tile_x, a.tile_y]),
    ...world.portals.flatMap((p) => [p.from, p.to]).filter((a) => a.map_key === key).map((a) => [a.tile_x, a.tile_y]),
  ];
  for (const [rx, ry] of required) {
    assert.ok(visited.has(ry * rw + rx), `${key} unreachable point (${rx},${ry})`);
  }
  assert.equal(visited.size, collision.filter((v) => !v).length, `${key} has isolated walkable cells`);
  return room;
}

const buildTailorRoom = () =>
  buildIndoorRoom(
    "market_tailor",
    4818,
    ({ prop, frame, floor, floorFrame, hanging, warmWindow, wallLantern }) => [
      floor("tailor_warm_runner", 127 / 16, 198 / 16 - 1, `${SRW_PROPS}mayor-hall/council-runner.png`, 50, 106, { depth: -8 }),
      floorFrame("tailor_west_fitting_mat", 2, 8, [1653, 675, 22, 11], { depth: -8 }),
      floorFrame("tailor_east_fitting_mat", 14, 8, [1653, 675, 22, 11], { depth: -8 }),
      ...warmWindow("west_window", 22),
      ...warmWindow("east_window", 230),
      hanging("tailor_landscape_art", 136, 30, [1584, 644, 32, 22], { depth: 1.1 }),
      wallLantern("tailor_wall_lantern_w", 114, 36),
      wallLantern("tailor_wall_lantern_e", 176, 36),
      hanging("tailor_wall_clock", 204, 29, [1681, 600, 14, 14], { depth: 1.1 }),
      frame("tailor_wardrobe_w", 5, 3, [1744, 672, 32, 32], 2, 1),
      frame("tailor_dye_shelf_e", 11, 3, [1616, 608, 48, 24], 3, 1),
      frame("tailor_main_counter", 8, 6, [1616, 520, 48, 36], 3, 2, { interaction_id: "market_tailor_counter" }),
      prop("tailor_pattern_book", 8.35, 5.15, `${SRW_PROPS}books/book_06.png`, 23, 11, 0, 1, { depth: 7.4 }),
      prop("tailor_swatch_book", 10.1, 5.15, `${SRW_PROPS}books/book_02.png`, 13, 13, 0, 1, { depth: 7.4 }),
      prop("tailor_rack_robes", 2, 4, `${MARKET_PROPS}tailor_rack_a.png`, 32, 32, 2, 1),
      prop("tailor_mannequin_display", 2, 7, `${MARKET_PROPS}tailor_mannequin.png`, 16, 28, 1, 1),
      frame("tailor_west_candle_stand", 1, 6, [1664, 648, 16, 24], 1, 1),
      prop("tailor_dye_vats", 2, 10, `${MARKET_PROPS}dye_vats.png`, 32, 24, 2, 1),
      frame("tailor_craft_stool", 5, 10, [1552, 512, 16, 16], 1, 1),
      prop("tailor_plant_sw", 1, 11, `${SRW_PROPS}potted_plants/potted_plant_09.png`, 16, 25, 1, 1),
      prop("tailor_plant_nw", 1, 3, `${SRW_PROPS}potted_plants/potted_plant_04.png`, 16, 25, 1, 1),
      prop("tailor_rack_bolts", 14, 4, `${MARKET_PROPS}tailor_rack_b.png`, 32, 32, 2, 1),
      prop("tailor_fitting_mirror", 14, 7, `${MARKET_PROPS}tailor_mirror.png`, 24, 36, 1, 2),
      frame("tailor_east_candle_stand", 16, 7, [1664, 648, 16, 24], 1, 1),
      prop("tailor_waiting_bench", 13, 10, `${SRW_PROPS}mayor-hall/waiting-bench.png`, 48, 24, 3, 1),
      frame("tailor_vase_stand", 16, 10, [1648, 640, 16, 32], 1, 1),
      prop("tailor_plant_ne", 16, 3, `${SRW_PROPS}potted_plants/potted_plant_01.png`, 16, 25, 1, 1),
    ],
    [[9, 7]],
  );

const buildAcademyRoom = () =>
  buildIndoorRoom(
    "market_academy",
    4930,
    ({ prop, frame, floor, hanging, curtainWindow, fullBookcase }) => [
      floor("library_reading_mat", 2, 10, `${SRW_PROPS}practice-hall/demonstration-mat.png`, 80, 43, { depth: -9 }),
      floor("arena_instructor_mat", 11, 6, `${SRW_PROPS}practice-hall/demonstration-mat.png`, 80, 43, { depth: -9 }),
      ...curtainWindow("west_window", 24),
      ...curtainWindow("east_window", 234),
      hanging("district_map", 68, 29, [1584, 580, 32, 24], { depth: 1.5 }),
      hanging("academy_clock", 137, 28, [1681, 600, 14, 14], { depth: 1.5 }),
      prop("academy_slate", 11, 1.35, `${SRW_PROPS}practice-hall/teaching-slate.png`, 48, 28, 0, 1, { depth: 1.8 }),
      ...fullBookcase("academy_shelf_1", 1, 3),
      ...fullBookcase("academy_shelf_2", 3, 3, { interaction_id: "market_academy_library" }),
      ...fullBookcase("academy_shelf_3", 5, 3),
      ...fullBookcase("academy_shelf_4", 7, 3),
      frame("west_archive_shelf", 1, 6, [1552, 608, 32, 32], 2, 1),
      prop("divider_plant_n", 9, 3, `${SRW_PROPS}potted_plants/potted_plant_05.png`, 16, 25, 1, 1),
      frame("reading_table", 2, 9, [1616, 520, 48, 36], 3, 2),
      prop("reading_book_l", 2.25, 8.15, `${SRW_PROPS}books/book_07.png`, 23, 11, 0, 1, { depth: 10.5 }),
      prop("reading_book_r", 3.75, 8.2, `${SRW_PROPS}books/book_02.png`, 13, 13, 0, 1, { depth: 10.5 }),
      frame("reading_teacup", 4.1, 8.05, [1760, 528, 16, 16], 0, 1, { depth: 10.6 }),
      frame("reading_stool_l", 2, 10, [1552, 512, 16, 16], 1, 1),
      frame("reading_stool_r", 4, 10, [1552, 512, 16, 16], 1, 1),
      prop("reading_bench_s", 3, 12, `${SRW_PROPS}mayor-hall/waiting-bench.png`, 48, 24, 3, 1),
      prop("sw_academy_plant", 1, 11, `${SRW_PROPS}potted_plants/potted_plant_01.png`, 16, 25, 1, 1),
      frame("library_lamp_table", 7, 10, [1664, 640, 16, 32], 1, 1),
      frame("arena_supplies_cab", 15, 3, [1728, 640, 32, 32], 2, 1),
      prop("workbench_r1_l", 10, 7, `${SRW_PROPS}practice-hall/student-workbench.png`, 48, 36, 3, 2, { interaction_id: "market_academy_arena" }),
      frame("chair_r1_l", 11, 8, [1664, 592, 16, 16], 1, 1),
      prop("workbench_r1_r", 14, 7, `${SRW_PROPS}practice-hall/student-workbench.png`, 48, 36, 3, 2),
      frame("chair_r1_r", 15, 8, [1664, 592, 16, 16], 1, 1),
      prop("workbench_r2_l", 10, 11, `${SRW_PROPS}practice-hall/student-workbench.png`, 48, 36, 3, 2),
      frame("chair_r2_l", 11, 12, [1664, 592, 16, 16], 1, 1),
      prop("workbench_r2_r", 14, 11, `${SRW_PROPS}practice-hall/student-workbench.png`, 48, 36, 3, 2),
      frame("chair_r2_r", 15, 12, [1664, 592, 16, 16], 1, 1),
      prop("se_academy_plant", 16, 12, `${SRW_PROPS}potted_plants/potted_plant_03.png`, 16, 25, 1, 1),
    ],
    [
      [5, 5],
      [5, 6],
      [13, 5],
      [13, 6],
    ],
    { framingDepth: -12, exitDepth: -11 },
  );

const buildCottageRoom = () =>
  buildIndoorRoom(
    "market_cottage",
    4818,
    ({ warmWindow }) => [...warmWindow("west_window", 22), ...warmWindow("east_window", 230)],
    [
      [9, 4],
      [9, 11],
      [9, 12],
    ],
    { minWalkableY: 3 },
  );

const { map: marketHub, meta } = makeMarketHub();
const maps = new Map([
  [HUB, marketHub],
  ["market_academy", buildAcademyRoom()],
  ["market_tailor", buildTailorRoom()],
  ["market_cottage", buildCottageRoom()],
]);

const index = read(path.join(mapsDir, "index.json"));
index.maps = index.maps.filter((item) => !maps.has(item.key));
const outputs = new Map();
for (const [key, map] of maps) {
  const arrival = world.portals.find((p) => p.to.map_key === key).to;
  const start = key === HUB ? SPAWN : { tileX: arrival.tile_x, tileY: arrival.tile_y, direction: arrival.direction };
  index.maps.push({
    key,
    file: `${key}.json`,
    ...(key === HUB ? { meta: `${key}_meta.json` } : {}),
    label: world.maps[key].label,
    width: map.width,
    height: map.height,
    bgm: "bgm_town_day",
    tileset: map.tilesets[0].name,
    exits: world.portals.filter((p) => p.from.map_key === key).map((p) => p.id),
    spawn: start,
  });
  outputs.set(`${key}.json`, map);
}
outputs.set("market_hub_meta.json", meta);
outputs.set("index.json", index);

for (const [file, data] of outputs) {
  const dest = path.join(mapsDir, file);
  const content = JSON.stringify(data, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    const existing = fs.readFileSync(dest, "utf8").replace(/\r\n/g, "\n");
    assert.equal(existing, content, `${file} differs from its generated layout`);
  } else {
    fs.writeFileSync(dest, content, "utf8");
  }
}
if (!process.argv.includes("--check")) {
  console.log(
    `Generated ${outputs.size} market map files (reachable=${meta.stats.reachableTiles}, swept=${meta.stats.sweptReachableTiles}, trees=${meta.stats.surroundTrees}).`,
  );
}
