import {
  FORBIDDEN_STAGE_HEX,
  INDOOR_FALLBACK_HEX,
  TOWN_THEME_PALETTES,
  hashU32,
  hexToRgb,
  packRgb,
  rgbToHex,
} from "./palette";
import type { EdgeSampleResult, GateKind, GatePointSpec, GateSpan, RegionThemeId } from "./types";

export const TOWN_TILE_PX = 16;

export const EDGE_CLASS = {
  GRASS: 0,
  FOLIAGE: 1,
  WATER: 2,
  ROAD: 3,
} as const;

const hCnt = new Int32Array(4096);
const hSumR = new Int32Array(4096);
const hSumG = new Int32Array(4096);
const hSumB = new Int32Array(4096);
const hTouched = new Int32Array(4096);

function sqDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

function topModeFromHist(
  touchedLen: number,
  count: number,
  fallbackHexes: readonly string[],
): [number, number, number][] {
  const arr: { cnt: number; r: number; g: number; b: number }[] = [];
  for (let i = 0; i < touchedLen; i++) {
    const k = hTouched[i]!;
    const c = hCnt[k]!;
    arr.push({
      cnt: c,
      r: Math.round(hSumR[k]! / c),
      g: Math.round(hSumG[k]! / c),
      b: Math.round(hSumB[k]! / c),
    });
    hCnt[k] = 0;
    hSumR[k] = 0;
    hSumG[k] = 0;
    hSumB[k] = 0;
  }
  arr.sort((a, b) => b.cnt - a.cnt);
  const picked: [number, number, number][] = [];
  for (const c of arr) {
    if (picked.every((p) => sqDist(p[0], p[1], p[2], c.r, c.g, c.b) >= 100)) {
      picked.push([c.r, c.g, c.b]);
      if (picked.length >= count) break;
    }
  }
  let fi = 0;
  while (picked.length < count) {
    picked.push(hexToRgb(fallbackHexes[fi % fallbackHexes.length]!));
    fi++;
  }
  return picked;
}

function buildProceduralGrassPool(refGrass: readonly [number, number, number][]): Uint32Array[] {
  const g0 = refGrass[0]!;
  const g1 = refGrass[1] ?? g0;
  const g2 = refGrass[2] ?? g1;
  const gU32: [number, number, number] = [
    packRgb(g0[0], g0[1], g0[2]),
    packRgb(g1[0], g1[1], g1[2]),
    packRgb(g2[0], g2[1], g2[2]),
  ];
  const pool: Uint32Array[] = [];
  for (let v = 0; v < 6; v++) {
    const patch = new Uint32Array(256);
    patch.fill(gU32[1]);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const h = hashU32(x, y, v * 31 + 7) & 15;
        if (h === 0 || h === 1) patch[y * 16 + x] = gU32[0];
        else if (h === 15) patch[y * 16 + x] = gU32[2];
      }
    }
    pool.push(patch);
  }
  return pool;
}

function buildProceduralRoadPool(refPath: readonly [number, number, number][]): Uint32Array[] {
  const p0 = refPath[0] ?? [201, 184, 152];
  const p1 = refPath[1] ?? [158, 141, 112];
  const c0 = packRgb(p0[0], p0[1], p0[2]);
  const c1 = packRgb(p1[0], p1[1], p1[2]);
  const patch = new Uint32Array(256);
  patch.fill(c0);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      if ((hashU32(x, y, 41) & 7) === 0) patch[y * 16 + x] = c1;
    }
  }
  return [patch];
}

export function buildFallbackEdgeSample(
  W: number,
  H: number,
  theme: RegionThemeId,
  gates: Partial<Record<GateKind, GatePointSpec>>,
): EdgeSampleResult {
  const spec = TOWN_THEME_PALETTES[theme] ?? TOWN_THEME_PALETTES.spring_academy;
  const refPath: [number, number, number][] = [hexToRgb("#c9b898"), hexToRgb("#9e8d70")];
  const refGrass: [number, number, number][] = spec.grassHex.map(hexToRgb);
  const refWater: [number, number, number][] = spec.waterHex.map(hexToRgb);
  const edgeClass = {
    north: new Uint8Array(W),
    south: new Uint8Array(W),
    west: new Uint8Array(H),
    east: new Uint8Array(H),
  };
  const gateSpan: Partial<Record<GateKind, GateSpan>> = {};
  for (const kind of ["entry", "exit"] as const) {
    const g = gates[kind];
    if (!g) continue;
    const arr = edgeClass[g.edge];
    const len = arr.length;
    const coord = g.edge === "north" || g.edge === "south" ? g.x : g.y;
    const lo = Math.max(0, Math.min(len - 1, coord));
    const hi = Math.min(len - 1, lo + 1);
    for (let k = lo; k <= hi; k++) arr[k] = EDGE_CLASS.ROAD;
    gateSpan[kind] = { edge: g.edge, lo, hi, center: Math.round((lo + hi) * 0.5), width: hi - lo + 1 };
  }
  return {
    refPath,
    refGrass,
    refWater,
    fallbackGrassHex: spec.grassHex[1],
    edgeClass,
    gateSpan,
    grassTilePool: buildProceduralGrassPool(refGrass),
    roadTilePool: buildProceduralRoadPool(refPath),
  };
}

export function sampleTownEdgesFromStrips(params: {
  W: number;
  H: number;
  theme: RegionThemeId;
  gates: Partial<Record<GateKind, GatePointSpec>>;
  topData: Uint8ClampedArray;
  botData: Uint8ClampedArray;
  leftData: Uint8ClampedArray;
  rightData: Uint8ClampedArray;
  blockedBitset?: Uint8Array | null;
}): EdgeSampleResult {
  const { W, H, theme, gates, topData, botData, leftData, rightData, blockedBitset } = params;
  const pw = W * TOWN_TILE_PX;
  const bandPx = TOWN_TILE_PX * 2;
  const spec = TOWN_THEME_PALETTES[theme] ?? TOWN_THEME_PALETTES.spring_academy;

  let tLen = 0;
  const roadTilePool: Uint32Array[] = [];

  const extractStripPatch = (
    data: Uint8ClampedArray,
    stripW: number,
    ox: number,
    oy: number,
    accumHist: boolean,
  ): Uint32Array => {
    const patch = new Uint32Array(256);
    for (let ly = 0; ly < 16; ly++) {
      const srcRow = ((oy + ly) * stripW + ox) * 4;
      const dstRow = ly * 16;
      for (let lx = 0; lx < 16; lx++) {
        const r = data[srcRow + lx * 4] ?? 0;
        const g = data[srcRow + lx * 4 + 1] ?? 0;
        const b = data[srcRow + lx * 4 + 2] ?? 0;
        patch[dstRow + lx] = packRgb(r, g, b);
        if (accumHist) {
          const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          if (hCnt[k] === 0) hTouched[tLen++] = k;
          hCnt[k]!++;
          hSumR[k]! += r;
          hSumG[k]! += g;
          hSumB[k]! += b;
        }
      }
    }
    return patch;
  };

  for (const kind of ["entry", "exit"] as const) {
    const g = gates[kind];
    if (!g) continue;
    const gx = Math.max(0, Math.min(W - 1, g.x));
    const gy = Math.max(0, Math.min(H - 1, g.y));
    if (g.edge === "north") {
      roadTilePool.push(extractStripPatch(topData, pw, gx * 16, 0, true));
      roadTilePool.push(extractStripPatch(topData, pw, gx * 16, 16, true));
    } else if (g.edge === "south") {
      roadTilePool.push(extractStripPatch(botData, pw, gx * 16, 16, true));
      roadTilePool.push(extractStripPatch(botData, pw, gx * 16, 0, true));
    } else if (g.edge === "west") {
      roadTilePool.push(extractStripPatch(leftData, bandPx, 0, gy * 16, true));
      roadTilePool.push(extractStripPatch(leftData, bandPx, 16, gy * 16, true));
    } else {
      roadTilePool.push(extractStripPatch(rightData, bandPx, 16, gy * 16, true));
      roadTilePool.push(extractStripPatch(rightData, bandPx, 0, gy * 16, true));
    }
  }
  const refPath = topModeFromHist(tLen, 2, ["#c9b898", "#9e8d70"]);
  if (roadTilePool.length === 0) {
    roadTilePool.push(...buildProceduralRoadPool(refPath));
  }

  tLen = 0;
  const strips = [topData, botData, leftData, rightData];
  for (const data of strips) {
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (spec.isNight) {
        if (g >= r - 2 && lum >= 42 && lum <= 130 && b - g < 22) {
          const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          if (hCnt[k] === 0) hTouched[tLen++] = k;
          hCnt[k]!++;
          hSumR[k]! += r;
          hSumG[k]! += g;
          hSumB[k]! += b;
        }
      } else if (g > r && g > b && lum > 72) {
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        if (hCnt[k] === 0) hTouched[tLen++] = k;
        hCnt[k]!++;
        hSumR[k]! += r;
        hSumG[k]! += g;
        hSumB[k]! += b;
      }
    }
  }
  const refGrass = topModeFromHist(tLen, 3, spec.grassHex);
  refGrass.sort((a, b) => b[0] + b[1] * 2 + b[2] - (a[0] + a[1] * 2 + a[2]));

  tLen = 0;
  for (const data of strips) {
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      if (b >= g && b > r + 16) {
        const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        if (hCnt[k] === 0) hTouched[tLen++] = k;
        hCnt[k]!++;
        hSumR[k]! += r;
        hSumG[k]! += g;
        hSumB[k]! += b;
      }
    }
  }
  const refWater = topModeFromHist(tLen, 3, spec.waterHex);
  refWater.sort((a, b) => b[0] + b[1] + b[2] - (a[0] + a[1] + a[2]));

  const midGrass = refGrass[1]!;
  let fallbackGrassHex = rgbToHex(midGrass[0], midGrass[1], midGrass[2]);
  const fgLum = (midGrass[0] * 77 + midGrass[1] * 150 + midGrass[2] * 29) >> 8;
  if (
    (!spec.isNight && fgLum < 95) ||
    (FORBIDDEN_STAGE_HEX as readonly string[]).includes(fallbackGrassHex.toLowerCase())
  ) {
    fallbackGrassHex = spec.grassHex[1];
  }
  const refGrassLum = Math.max(55, fgLum);
  const darkThresh = Math.round(refGrassLum * 0.85);
  const rp0 = refPath[0]!;
  const rg0 = refGrass[0]!;
  const rg1 = refGrass[1]!;
  const rg2 = refGrass[2]!;

  const classifyEdgeTile = (
    data: Uint8ClampedArray,
    stripW: number,
    ox: number,
    oy: number,
    tileX: number,
    tileY: number,
  ) => {
    let waterCnt = 0;
    let darkCnt = 0;
    let pathCnt = 0;
    let pureGrassCnt = 0;
    for (let ly = 0; ly < 16; ly += 2) {
      const rowOff = ((oy + ly) * stripW + ox) * 4;
      for (let lx = 0; lx < 16; lx += 2) {
        const idx = rowOff + (lx << 2);
        const r = data[idx]!;
        const g = data[idx + 1]!;
        const b = data[idx + 2]!;
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        if (b >= g && b > r + 16) {
          waterCnt++;
        } else if (sqDist(r, g, b, rp0[0], rp0[1], rp0[2]) <= 1600) {
          pathCnt++;
        }
        if (lum < darkThresh) {
          darkCnt++;
        } else {
          const isG = spec.isNight ? g >= r - 2 && b - g < 22 : g > r + 6 && g > b + 6;
          if (
            isG &&
            (sqDist(r, g, b, rg0[0], rg0[1], rg0[2]) <= 900 ||
              sqDist(r, g, b, rg1[0], rg1[1], rg1[2]) <= 900 ||
              sqDist(r, g, b, rg2[0], rg2[1], rg2[2]) <= 900)
          ) {
            pureGrassCnt++;
          }
        }
      }
    }
    let cls: number = EDGE_CLASS.GRASS;
    if (waterCnt >= 32) cls = EDGE_CLASS.WATER;
    else if (darkCnt >= 20) cls = EDGE_CLASS.FOLIAGE;

    // Production blocked_b64 correction: walkable non-road tiles are never misclassified as FOLIAGE
    if (cls === EDGE_CLASS.FOLIAGE && blockedBitset) {
      const bIdx = tileY * W + tileX;
      if (bIdx >= 0 && bIdx < blockedBitset.length && blockedBitset[bIdx] === 0) {
        cls = EDGE_CLASS.GRASS;
      }
    }

    const isSpotlessGrass = darkCnt === 0 && waterCnt === 0 && pathCnt === 0 && pureGrassCnt >= 61;
    return { cls, pathRatio: pathCnt / 64, isSpotlessGrass };
  };

  const grassTilePool: Uint32Array[] = [];
  const edgeClass = {
    north: new Uint8Array(W),
    south: new Uint8Array(W),
    west: new Uint8Array(H),
    east: new Uint8Array(H),
  };
  const edgePathRatio = {
    north: new Float32Array(W),
    south: new Float32Array(W),
    west: new Float32Array(H),
    east: new Float32Array(H),
  };

  for (let x = 0; x < W; x++) {
    const nInfo = classifyEdgeTile(topData, pw, x * 16, 0, x, 0);
    edgeClass.north[x] = nInfo.cls;
    edgePathRatio.north[x] = nInfo.pathRatio;
    if (nInfo.isSpotlessGrass && grassTilePool.length < 12) {
      grassTilePool.push(extractStripPatch(topData, pw, x * 16, 0, false));
    }
    const sInfo = classifyEdgeTile(botData, pw, x * 16, 16, x, H - 1);
    edgeClass.south[x] = sInfo.cls;
    edgePathRatio.south[x] = sInfo.pathRatio;
    if (sInfo.isSpotlessGrass && grassTilePool.length < 12) {
      grassTilePool.push(extractStripPatch(botData, pw, x * 16, 16, false));
    }
  }
  for (let y = 0; y < H; y++) {
    const wInfo = classifyEdgeTile(leftData, bandPx, 0, y * 16, 0, y);
    edgeClass.west[y] = wInfo.cls;
    edgePathRatio.west[y] = wInfo.pathRatio;
    if (wInfo.isSpotlessGrass && grassTilePool.length < 12) {
      grassTilePool.push(extractStripPatch(leftData, bandPx, 0, y * 16, false));
    }
    const eInfo = classifyEdgeTile(rightData, bandPx, 16, y * 16, W - 1, y);
    edgeClass.east[y] = eInfo.cls;
    edgePathRatio.east[y] = eInfo.pathRatio;
    if (eInfo.isSpotlessGrass && grassTilePool.length < 12) {
      grassTilePool.push(extractStripPatch(rightData, bandPx, 16, y * 16, false));
    }
  }

  const gateSpan: Partial<Record<GateKind, GateSpan>> = {};
  for (const kind of ["entry", "exit"] as const) {
    const g = gates[kind];
    if (!g) continue;
    const edge = g.edge;
    const arr = edgeClass[edge];
    const pr = edgePathRatio[edge];
    const coord = edge === "north" || edge === "south" ? g.x : g.y;
    const len = arr.length;
    let lo = Math.max(0, Math.min(len - 1, coord));
    let hi = lo;
    while (lo > 0 && pr[lo - 1]! >= 0.28 && hi - lo < 2) lo--;
    while (hi < len - 1 && pr[hi + 1]! >= 0.28 && hi - lo < 2) hi++;
    if (hi === lo) {
      if (hi + 1 < len) hi++;
      else if (lo > 0) lo--;
    }
    for (let k = lo; k <= hi; k++) arr[k] = EDGE_CLASS.ROAD;
    gateSpan[kind] = { edge, lo, hi, center: Math.round((lo + hi) * 0.5), width: hi - lo + 1 };
  }

  for (const side of ["north", "south", "west", "east"] as const) {
    const arr = edgeClass[side];
    for (let i = 1; i < arr.length - 1; i++) {
      if (arr[i] === EDGE_CLASS.ROAD) continue;
      if (arr[i] !== arr[i - 1] && arr[i] !== arr[i + 1] && arr[i - 1] === arr[i + 1]) {
        arr[i] = arr[i - 1]!;
      }
    }
  }

  if (grassTilePool.length < 3) {
    grassTilePool.push(...buildProceduralGrassPool(refGrass));
  }

  return {
    refPath,
    refGrass,
    refWater,
    fallbackGrassHex,
    edgeClass,
    gateSpan,
    grassTilePool,
    roadTilePool,
  };
}

export function sampleTownEdges(
  canvas: HTMLCanvasElement,
  W: number,
  H: number,
  theme: RegionThemeId,
  gates: Partial<Record<GateKind, GatePointSpec>>,
  blockedBitset?: Uint8Array | null,
): EdgeSampleResult {
  const pw = W * TOWN_TILE_PX;
  const ph = H * TOWN_TILE_PX;
  const bandPx = TOWN_TILE_PX * 2;
  if (canvas.width < pw || canvas.height < ph || pw < bandPx || ph < bandPx) {
    return buildFallbackEdgeSample(W, H, theme, gates);
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || typeof ctx.getImageData !== "function") {
    return buildFallbackEdgeSample(W, H, theme, gates);
  }
  try {
    const topData = ctx.getImageData(0, 0, pw, bandPx).data;
    const botData = ctx.getImageData(0, ph - bandPx, pw, bandPx).data;
    const leftData = ctx.getImageData(0, 0, bandPx, ph).data;
    const rightData = ctx.getImageData(pw - bandPx, 0, bandPx, ph).data;
    return sampleTownEdgesFromStrips({
      W,
      H,
      theme,
      gates,
      topData,
      botData,
      leftData,
      rightData,
      blockedBitset,
    });
  } catch {
    return buildFallbackEdgeSample(W, H, theme, gates);
  }
}

export function sampleIndoorFallbackHex(canvas: HTMLCanvasElement): string {
  if (canvas.width <= 0 || canvas.height <= 0) return INDOOR_FALLBACK_HEX;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || typeof ctx.getImageData !== "function") return INDOOR_FALLBACK_HEX;
  try {
    const rowH = Math.min(16, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, rowH).data;
    let tLen = 0;
    for (let i = 0; i < data.length; i += 8) {
      const a = data[i + 3] ?? 0;
      if (a < 200) continue;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const hex = rgbToHex(r, g, b).toLowerCase();
      if ((FORBIDDEN_STAGE_HEX as readonly string[]).includes(hex)) continue;
      if (r < 28 && g < 40 && b < 36) continue;
      const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      if (hCnt[k] === 0) hTouched[tLen++] = k;
      hCnt[k]!++;
      hSumR[k]! += r;
      hSumG[k]! += g;
      hSumB[k]! += b;
    }
    const [picked] = topModeFromHist(tLen, 1, [INDOOR_FALLBACK_HEX]);
    const out = rgbToHex(picked![0], picked![1], picked![2]);
    if ((FORBIDDEN_STAGE_HEX as readonly string[]).includes(out.toLowerCase())) {
      return INDOOR_FALLBACK_HEX;
    }
    return out;
  } catch {
    return INDOOR_FALLBACK_HEX;
  }
}
