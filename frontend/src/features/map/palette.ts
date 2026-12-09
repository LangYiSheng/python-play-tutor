import type { RegionThemeId } from "./types";

const IS_LE = new Uint8Array(new Uint32Array([0x11223344]).buffer)[0] === 0x44;

export function packRgb(r: number, g: number, b: number): number {
  const rr = r & 255;
  const gg = g & 255;
  const bb = b & 255;
  return IS_LE
    ? ((255 << 24) | (bb << 16) | (gg << 8) | rr) >>> 0
    : ((rr << 24) | (gg << 16) | (bb << 8) | 255) >>> 0;
}

export function packRgba(r: number, g: number, b: number, a: number): number {
  const rr = r & 255;
  const gg = g & 255;
  const bb = b & 255;
  const aa = a & 255;
  return IS_LE
    ? ((aa << 24) | (bb << 16) | (gg << 8) | rr) >>> 0
    : ((rr << 24) | (gg << 16) | (bb << 8) | aa) >>> 0;
}

export function hexToRgb(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function packHex(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return packRgb(r, g, b);
}

export function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#" +
    ((1 << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255))
      .toString(16)
      .slice(1)
  );
}

export function mixHex(h1: string, h2: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(h1);
  const [r2, g2, b2] = hexToRgb(h2);
  return rgbToHex(
    Math.round(r1 + (r2 - r1) * t),
    Math.round(g1 + (g2 - g1) * t),
    Math.round(b1 + (b2 - b1) * t),
  );
}

export const FORBIDDEN_STAGE_HEX = ["#1f3a31", "#203b32", "#2f4936"] as const;
export const REGION_FALLBACK_HEX = "#c6dba7";
export const INDOOR_FALLBACK_HEX = "#d8cbb2";

const RAW_PAL_V4 = {
  grassHi: ["#d6e6b9", "#dee7c2", "#e5e8ca", "#707f7a"],
  grassMid: ["#c6dba7", "#d3e0b6", "#dee3c2", "#697a73"],
  grassDk: ["#b3cd93", "#c6d6a8", "#d5ddb9", "#61746a"],
  grassEdge: ["#9dbb81", "#b6c99b", "#cbd5b1", "#586d63"],
  forestHi: ["#b5d29b", "#c7d9ad", "#d6dfbd", "#62766e"],
  forestMid: ["#97bb84", "#b2c99d", "#c9d5b2", "#556d64"],
  forestDk: ["#7ca570", "#9fba8f", "#bccba9", "#4a635c"],
  canopyRim: ["#cfe2b4", "#d9e4bf", "#e2e6c8", "#6d7d78"],
  waterHi: ["#cbe6e2", "#d6e7df", "#e0e8dd", "#6b7f8c"],
  waterMid: ["#a9d2d0", "#bfd9d2", "#d1dfd4", "#5d7684"],
  waterDk: ["#8cbfc1", "#aaccc8", "#c4d7ce", "#516e7e"],
  foam: ["#f0f8f3", "#f0f4eb", "#f1f0e4", "#7b8693"],
  shore: ["#7fb0b3", "#a1c1be", "#bed0c7", "#4b6878"],
  sandHi: ["#f1e5c7", "#f1e7cc", "#f1e8d0", "#7b7e80"],
  sandDk: ["#e1cfa8", "#e6d7b6", "#eadec2", "#757573"],
  hillHi: ["#e4d9bf", "#e8dec7", "#ebe2cd", "#76797d"],
  hillMid: ["#d0c2a2", "#daceb2", "#e2d8c0", "#6d7071"],
  hillDk: ["#b6a786", "#c8bb9f", "#d6ccb3", "#626465"],
  snow: ["#f8f5ec", "#f6f2e6", "#f4efe1", "#7e8590"],
  wheat: ["#ecd393", "#eedaa8", "#efe0b9", "#79776a"],
  sprout: ["#c1da9e", "#cfdfaf", "#dbe3be", "#677a6f"],
  soil: ["#dcc09a", "#e2cdad", "#e8d7bc", "#726f6d"],
  sakuraHi: ["#f3cddd", "#f2d6dc", "#f2ddda", "#7c7489"],
  sakuraDk: ["#e4a8c3", "#e8bcc9", "#ebcccf", "#76657f"],
  starHi: ["#c3c9e3", "#d1d3e0", "#dcdbdd", "#68738c"],
  starDk: ["#a3acd2", "#babfd4", "#ceced5", "#5b6685"],
  plazaHi: ["#efe3c8", "#f0e5cd", "#f1e7d2", "#77797c"],
  plazaDk: ["#d9caa8", "#dfd3b6", "#e5dcc4", "#6b6e72"],
  woodHi: ["#e5bd8f", "#e8c8a0", "#ecd4b3", "#746e69"],
  woodDk: ["#9c6d44", "#b5906a", "#cba986", "#58514e"],
} as const;

export type PaletteKey = keyof typeof RAW_PAL_V4;
export type PaletteTier = Record<PaletteKey, number>;

function buildPaletteTiers(): PaletteTier[] {
  const tiers: PaletteTier[] = Array.from({ length: 6 }, () => ({} as PaletteTier));
  for (const key of Object.keys(RAW_PAL_V4) as PaletteKey[]) {
    const arr = RAW_PAL_V4[key];
    const night1 = mixHex(arr[3], "#1a2538", 0.25);
    const night2 = mixHex(arr[3], "#1a2538", 0.45);
    const all = [arr[0], arr[1], arr[2], arr[3], night1, night2] as const;
    for (let t = 0; t < 6; t++) {
      tiers[t]![key] = packHex(all[t]!);
    }
  }
  return tiers;
}

export const PAL_TIERS: readonly PaletteTier[] = buildPaletteTiers();

export const U32 = {
  ink: packHex("#513b28"),
  paper: packHex("#fbf5e9"),
  gold: packHex("#e6be76"),
  goldDk: packHex("#b88a34"),
  amber: packHex("#f2b33d"),
  cyan: packHex("#8be4f5"),
  cyanMid: packHex("#42bdd0"),
  cyanOut: packHex("#284b43"),
  crysHi: packHex("#bfeef6"),
  crysMid: packHex("#8cbfc1"),
  firefly: packHex("#ffd166"),
  railPassed: packHex("#2f5a4e"),
  railOpen: packHex("#4f9a98"),
  railShoulder: packHex("#f4eedc"),
  railLocked: packHex("#b9a991"),
  bridgeDeck: packHex("#e5bd8f"),
  bridgeRail: packHex("#9c6d44"),
  pedestal: packHex("#efe3c8"),
  pedestalOut: packHex("#cdbb98"),
  pedestalCurrent: packHex("#f8ecc8"),
  lockBg: packHex("#c9bba3"),
  lockOut: packHex("#8a7a66"),
  steleHi: packHex("#c9bda0"),
  steleDk: packHex("#867b67"),
  cloudTop: packHex("#f6f4ee"),
  cloudMid: packHex("#e4e6e0"),
  cloudBot: packHex("#cfd5d2"),
  signOut: packHex("#5c3f28"),
  signMid: packHex("#ca9869"),
  signHi: packHex("#e5bd8f"),
  fenceHi: packHex("#9c6d44"),
  fenceDk: packHex("#5c3f28"),
  marketPedBorder: packHex("#c98a3a"),
  marketPedFill: packHex("#f3e2bf"),
  marketBadgeFill: packHex("#c97d2e"),
  marketLockedVeil: packRgba(142, 136, 124, 138),
  marketTentRed: packHex("#c84b3a"),
  marketTentRedDk: packHex("#9e3528"),
  marketTentCream: packHex("#fbf5e9"),
  marketTentCreamDk: packHex("#e6d8be"),
  marketLanternGlow: packHex("#f59e3d"),
  marketLanternCore: packHex("#ffd98a"),
  marketPineHi: packHex("#6aa36e"),
  marketPineMid: packHex("#4f8a5a"),
  marketPineDk: packHex("#2e5a3e"),
  marketTrunk: packHex("#6b4c33"),
  marketFireMid: packHex("#f07c38"),
  marketFireCore: packHex("#ffd166"),
} as const;

export interface TownThemeVisualPalette {
  id: RegionThemeId;
  badgeColor: string;
  grassHex: readonly [string, string, string];
  canopyHex: readonly [string, string, string, string];
  pineHex?: readonly [string, string, string, string];
  sakuraHex?: readonly [string, string, string, string];
  fruitHex?: string;
  crysHex?: readonly [string, string];
  sandHex: readonly [string, string];
  waterHex: readonly [string, string, string];
  foamHex: string;
  isNight: boolean;
}

/** Visual-only palette constants per theme; UI copy never displays procedural theme names. */
export const TOWN_THEME_PALETTES: Record<RegionThemeId, TownThemeVisualPalette> = {
  fixed_hub: {
    id: "fixed_hub",
    badgeColor: "#3f785c",
    grassHex: ["#9cc774", "#8bbb64", "#76a555"],
    canopyHex: ["#7fb85e", "#5f9e4a", "#3f7a3c", "#264d2e"],
    pineHex: ["#6aa36e", "#4f8a5a", "#356b48", "#234a34"],
    sandHex: ["#e5d3a7", "#cdb583"],
    waterHex: ["#8dc9cf", "#68aeb8", "#4e8e9c"],
    foamHex: "#e6f5f2",
    isNight: false,
  },
  spring_academy: {
    id: "spring_academy",
    badgeColor: "#c97b96",
    grassHex: ["#98c56f", "#88b962", "#74a353"],
    canopyHex: ["#7fb85e", "#5f9e4a", "#3f7a3c", "#264d2e"],
    sakuraHex: ["#e59bc8", "#cf74ad", "#a8538c", "#6e3460"],
    sandHex: ["#e7d6ad", "#d0ba8c"],
    waterHex: ["#8dc8cc", "#6aaab2", "#518d98"],
    foamHex: "#eaf5f3",
    isNight: false,
  },
  cascade_foothills: {
    id: "cascade_foothills",
    badgeColor: "#4c7a8c",
    grassHex: ["#8cbd70", "#7cb063", "#689a55"],
    canopyHex: ["#5f9a6a", "#437e58", "#2f6248", "#1d3f31"],
    sandHex: ["#d6cbb2", "#b8aa90"],
    waterHex: ["#83c0cc", "#5ea0b4", "#457e94"],
    foamHex: "#e6f4f5",
    isNight: false,
  },
  water_boardwalk: {
    id: "water_boardwalk",
    badgeColor: "#3f8384",
    grassHex: ["#93c271", "#83b663", "#6fa054"],
    canopyHex: ["#86bd62", "#68a24d", "#4b833d", "#2d5a2c"],
    sandHex: ["#e8d8b0", "#d1bd92"],
    waterHex: ["#7cc0c9", "#5fa8b8", "#4a8fa3"],
    foamHex: "#d8f0ee",
    isNight: false,
  },
  pastoral_harvest: {
    id: "pastoral_harvest",
    badgeColor: "#b57b3c",
    grassHex: ["#a4c86c", "#94bc5e", "#7fa64f"],
    canopyHex: ["#8fbd5c", "#70a248", "#53843a", "#33582a"],
    fruitHex: "#e05a4a",
    sandHex: ["#ebd9ac", "#d4bd8a"],
    waterHex: ["#87c2c4", "#64a4aa", "#4d8690"],
    foamHex: "#e6f2ef",
    isNight: false,
  },
  starlit_woods: {
    id: "starlit_woods",
    badgeColor: "#5c6b9c",
    grassHex: ["#4a6a63", "#3f5f5a", "#33504c"],
    canopyHex: ["#5a6fa0", "#3c4f78", "#2c3b5e", "#1b2640"],
    crysHex: ["#8be4f5", "#42bdd0"],
    sandHex: ["#6e767b", "#586066"],
    waterHex: ["#55778c", "#42627a", "#324d66"],
    foamHex: "#7b9bb0",
    isNight: true,
  },
};

export function hashStr(str: string): number {
  let h = 2166136261 >>> 0;
  const s = str || "qingsong";
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function hashU32(a: number, b: number, c: number): number {
  let h =
    (Math.imul(a | 0, 374761393) +
      Math.imul(b | 0, 668265263) +
      Math.imul(c | 0, 1442695041)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function fastNoise(x: number, y: number, shift: number, seed: number): number {
  const ix = x >> shift;
  const iy = y >> shift;
  const mask = (1 << shift) - 1;
  const tx = (x & mask) / (1 << shift);
  const ty = (y & mask) / (1 << shift);
  const ux = tx * tx * (3 - 2 * tx);
  const uy = ty * ty * (3 - 2 * ty);

  let h00 = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + seed;
  h00 = Math.imul(h00 ^ (h00 >>> 13), 1274126177);
  const v00 = ((h00 ^ (h00 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  let h10 = Math.imul(ix + 1, 374761393) + Math.imul(iy, 668265263) + seed;
  h10 = Math.imul(h10 ^ (h10 >>> 13), 1274126177);
  const v10 = ((h10 ^ (h10 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  let h01 = Math.imul(ix, 374761393) + Math.imul(iy + 1, 668265263) + seed;
  h01 = Math.imul(h01 ^ (h01 >>> 13), 1274126177);
  const v01 = ((h01 ^ (h01 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  let h11 = Math.imul(ix + 1, 374761393) + Math.imul(iy + 1, 668265263) + seed;
  h11 = Math.imul(h11 ^ (h11 >>> 13), 1274126177);
  const v11 = ((h11 ^ (h11 >>> 16)) >>> 0) * 2.3283064365386963e-10;

  const a = v00 + (v10 - v00) * ux;
  return a + (v01 + (v11 - v01) * ux - a) * uy;
}

export const BAYER4 = new Uint8Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]);

export function setPx(buf: Uint32Array, w: number, h: number, x: number, y: number, c: number): void {
  if (c === 0) return;
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  buf[y * w + x] = c;
}

export function fillRectPx(
  buf: Uint32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  rw: number,
  rh: number,
  c: number,
): void {
  if (c === 0) return;
  const x0 = Math.max(0, x | 0);
  const y0 = Math.max(0, y | 0);
  const x1 = Math.min(w, (x + rw) | 0);
  const y1 = Math.min(h, (y + rh) | 0);
  for (let yy = y0; yy < y1; yy++) {
    const row = yy * w;
    for (let xx = x0; xx < x1; xx++) buf[row + xx] = c;
  }
}

export function drawAscii(
  buf: Uint32Array,
  w: number,
  h: number,
  ox: number,
  oy: number,
  lines: readonly string[],
  cmap: Record<string, number>,
): void {
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r]!;
    const yy = (oy + r) | 0;
    if (yy < 0 || yy >= h) continue;
    const row = yy * w;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c]!;
      if (ch === "." || ch === " ") continue;
      const col = cmap[ch];
      if (!col) continue;
      const xx = (ox + c) | 0;
      if (xx >= 0 && xx < w) buf[row + xx] = col;
    }
  }
}

export function drawPixelSpriteOnCtx(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  cmap: Record<string, string>,
  devX: number,
  devY: number,
  s: number,
): void {
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r]!;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c]!;
      if (ch === "." || ch === " ") continue;
      const fill = cmap[ch];
      if (!fill) continue;
      ctx.fillStyle = fill;
      ctx.fillRect(devX + c * s, devY + r * s, s, s);
    }
  }
}

export function drawGoldenLBrackets(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  s: number,
  pulsePx: number,
): void {
  const p = pulsePx | 0;
  const x0 = cx - (halfW + p) * s;
  const y0 = cy - (halfH + p) * s;
  const x1 = cx + (halfW + p) * s;
  const y1 = cy + (halfH + p) * s;
  const arm = 4;
  const corners: readonly [number, number, number, number][] = [
    [x0, y0, 1, 1],
    [x1, y0, -1, 1],
    [x0, y1, 1, -1],
    [x1, y1, -1, -1],
  ];
  for (const [bx, by, dx, dy] of corners) {
    ctx.fillStyle = "#513b28";
    ctx.fillRect(dx > 0 ? bx - s : bx - arm * s, by - s, (arm + 2) * s, 3 * s);
    ctx.fillRect(bx - s, dy > 0 ? by - s : by - arm * s, 3 * s, (arm + 2) * s);
    ctx.fillStyle = "#e6be76";
    ctx.fillRect(dx > 0 ? bx : bx - (arm - 1) * s, by, arm * s, s);
    ctx.fillRect(bx, dy > 0 ? by : by - (arm - 1) * s, s, arm * s);
  }
}

export const GLYPHS_7X7: Record<RegionThemeId | "lock" | "lantern", readonly string[]> = {
  fixed_hub: [
    "...#...",
    "..###..",
    ".#####.",
    "..###..",
    ".#####.",
    "#######",
    "...#...",
  ],
  spring_academy: [
    ".##.##.",
    "#######",
    "#######",
    ".#####.",
    "..###..",
    "...#...",
    "...#...",
  ],
  cascade_foothills: [
    "##.#.##",
    "##.#.##",
    "#..#..#",
    "#..#..#",
    "...#...",
    ".#####.",
    "#######",
  ],
  water_boardwalk: [
    ".......",
    ".#####.",
    "#.#.#.#",
    "#######",
    ".......",
    "#.#.#.#",
    ".#.#.#.",
  ],
  pastoral_harvest: [
    ".#.#.#.",
    "###.###",
    ".#.#.#.",
    ".#.#.#.",
    "#######",
    ".......",
    "#######",
  ],
  starlit_woods: [
    "...#...",
    "..###..",
    "..#.#..",
    ".##.##.",
    ".#...#.",
    ".#####.",
    "#######",
  ],
  lock: [
    "..###..",
    ".#...#.",
    ".#...#.",
    "#######",
    "###.###",
    "###.###",
    "#######",
  ],
  lantern: [
    "..###..",
    ".#####.",
    "##.#.##",
    "##.#.##",
    ".#####.",
    "..###..",
    "...#...",
  ],
};

export const MARKET_TENT_8X8: readonly string[] = [
  ".kkkkkk.",
  "kwrwrwrk",
  "kwrwrwrk",
  "kWRWRWRk",
  "kkkkkkkk",
  "k..bb..k",
  "k..bb..k",
  ".kkkkkk.",
];

export const MARKET_PINE_7X8: readonly string[] = [
  "...k...",
  "..khk..",
  ".khhmk.",
  "..kdk..",
  ".khhmk.",
  "khhmmdk",
  "..ktk..",
  "..kkk..",
];

export const MARKET_CAMPFIRE_6X6: readonly string[] = [
  "..fc..",
  ".fccf.",
  ".kffk.",
  "ksbbks",
  "kssssk",
  ".kkkk.",
];

export const SIGNPOST_10X9: readonly string[] = [
  ".kkkkkkkk.",
  "kHHHHHHHHk",
  "kHhhhhhhHk",
  "kHHHHHHHHk",
  ".kkkkkkkk.",
  "....kk....",
  "....kk....",
  "....kk....",
  "...gkkg...",
];

export const STELE_6X8: readonly string[] = [
  ".kkkk.",
  "kHHHHk",
  "kHddHk",
  "kHHHHk",
  "kHddHk",
  "kddddk",
  "kddddk",
  "kkkkkk",
];

export const WINDMILL_5X7: readonly string[] = [
  "w...w",
  ".wkw.",
  "..k..",
  ".wkw.",
  "wHWHw",
  ".HWH.",
  ".kkk.",
];

export const CRYSTAL_3X6: readonly string[] = [
  ".h.",
  "hmh",
  "hmm",
  "hmh",
  "kdk",
  ".k.",
];

export const EXCLAM_3X7: readonly string[] = [
  "kkk",
  "kak",
  "kak",
  "kak",
  "kkk",
  "kak",
  "kkk",
];
