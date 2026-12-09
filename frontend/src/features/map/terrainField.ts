import { MARKET_HALF_H, MARKET_HALF_W, REGION_TILE } from "./layoutSolver";
import {
  BAYER4,
  MARKET_CAMPFIRE_6X6,
  MARKET_PINE_7X8,
  MARKET_TENT_8X8,
  PAL_TIERS,
  U32,
  WINDMILL_5X7,
  drawAscii,
  fastNoise,
  hashStr,
  hashU32,
  setPx,
} from "./palette";
import { TILE_ID, getTileSetC } from "./tilesetC";
import type {
  EmptyCorner,
  MarketNode,
  RegionChapterItem,
  RegionLayout,
  RegionRoute,
  RegionThemeId,
  TileBox,
} from "./types";

export interface StampMeta {
  idx: number;
  cx: number;
  cy: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  theme: RegionThemeId | "locked";
  unlocked: boolean;
  variant: number;
  mirror: 1 | -1;
  dir: 1 | -1;
}

export interface InterBandSpec {
  midY: number;
  kind: "lakes" | "forest";
  gapIdx: number;
}

export interface MarketIslandSpec {
  cx: number;
  cy: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface RegionFeatures {
  R: TileBox;
  seedHash: number;
  rotDeg: number;
  riverMidY: number | null;
  interBands: InterBandSpec[];
  stamps: StampMeta[];
  emptyCorner: EmptyCorner | null;
  route: RegionRoute;
  marketIsland: MarketIslandSpec | null;
}

export interface StampProp {
  kind: "crystal" | "windmill" | "starcrys";
  tx: number;
  ty: number;
}

export interface TerrainFieldResult {
  B: { x0: number; y0: number; x1: number; y1: number };
  Bw: number;
  Bh: number;
  grid: Uint8Array;
  distArr: Float32Array;
  stampProps: StampProp[];
  fireflies: { tx: number; ty: number }[];
  crystals: { tx: number; ty: number }[];
  windmills: { tx: number; ty: number }[];
  isNight: boolean;
  marketIsland: MarketIslandSpec | null;
}

export function createMarketIsland(marketNode: MarketNode | null): MarketIslandSpec | null {
  if (!marketNode) return null;
  const { x: cx, y: cy } = marketNode;
  return {
    cx,
    cy,
    x0: cx - MARKET_HALF_W,
    x1: cx + MARKET_HALF_W,
    y0: cy - MARKET_HALF_H,
    y1: cy + MARKET_HALF_H,
  };
}

export interface HazeConfig {
  d1: number;
  d2: number;
  baseTier: number;
}

export function createRegionFeatures(
  layout: RegionLayout,
  route: RegionRoute,
  chapters: readonly Pick<RegionChapterItem, "id" | "theme" | "unlocked">[],
): RegionFeatures {
  const { R, nodes, p, seedHash, emptyCorner } = layout;
  const rowYVals: number[] = [];
  if (p.kind === "snake" && p.r >= 2) {
    for (let r = 0; r < p.r; r++) {
      rowYVals.push((p.r - 1 - r) * layout.dy);
    }
  }

  const riverMidY =
    rowYVals.length >= 2 ? Math.round((rowYVals[0]! + rowYVals[1]!) * 0.5) : null;

  const interBands: InterBandSpec[] = [];
  for (let g = 1; g < rowYVals.length - 1; g++) {
    const midY = Math.round((rowYVals[g]! + rowYVals[g + 1]!) * 0.5);
    const kind: "lakes" | "forest" = ((seedHash + g) & 1) === 0 ? "lakes" : "forest";
    interBands.push({ midY, kind, gapIdx: g });
  }

  const stamps: StampMeta[] = nodes.map((nd, idx) => {
    const ch = chapters[idx];
    const unlocked = Boolean(ch?.unlocked);
    const theme: RegionThemeId | "locked" = unlocked ? (ch?.theme ?? "spring_academy") : "locked";
    const h = hashStr(`${ch?.id ?? idx}:${theme}`);
    return {
      idx,
      cx: nd.x,
      cy: nd.y,
      x0: nd.x - 4,
      x1: nd.x + 4,
      y0: nd.y - 3,
      y1: nd.y + 3,
      theme,
      unlocked,
      variant: h % 3,
      mirror: ((h >>> 3) & 1) === 1 ? -1 : 1,
      dir: nd.dir,
    };
  });

  const rotDeg = (seedHash % 41) - 20;
  const marketIsland = createMarketIsland(layout.marketNode);
  return { R, seedHash, rotDeg, riverMidY, interBands, stamps, emptyCorner, route, marketIsland };
}

export function classifyTerrainGrid(
  B: { x0: number; y0: number; x1: number; y1: number },
  R: { x0: number; y0: number; x1: number; y1: number },
  opts: {
    mode: "region" | "townF";
    seedHash: number;
    rotDeg: number;
    features: RegionFeatures | null;
    themeBias: RegionThemeId | null;
    isolated?: boolean;
  },
): TerrainFieldResult {
  const Bw = B.x1 - B.x0;
  const Bh = B.y1 - B.y0;
  const total = Bw * Bh;
  const grid = new Uint8Array(total);
  const distArr = new Float32Array(total);
  const { mode, seedHash, rotDeg, features, themeBias, isolated = false } = opts;
  const chapterR = features?.R ?? R;
  const rcx = (R.x0 + R.x1) * 0.5;
  const rcy = (R.y0 + R.y1) * 0.5;
  const isNight = themeBias === "starlit_woods";
  const isTownF = mode === "townF";
  const fireflies: { tx: number; ty: number }[] = [];
  const crystals: { tx: number; ty: number }[] = [];
  const windmills: { tx: number; ty: number }[] = [];
  const RAD2DEG = 57.29577951308232;
  const s1 = Math.imul(seedHash | 0, 1442695041) | 0;
  const s2 = Math.imul((seedHash + 131) | 0, 1442695041) | 0;
  const hasRiver = !isTownF && features !== null && features.riverMidY !== null;
  const riverMidY = hasRiver ? features.riverMidY! : -99999;
  const riverPhase = (seedHash & 255) * 0.05;

  let riverColY: Float32Array | null = null;
  if (hasRiver) {
    riverColY = new Float32Array(Bw);
    for (let gx = 0; gx < Bw; gx++) {
      const tx = B.x0 + gx;
      let base = riverMidY;
      if (tx < chapterR.x0 + 4) base += (chapterR.x0 + 4 - tx) * 0.52;
      else if (tx > chapterR.x1 - 4) base -= (tx - (chapterR.x1 - 4)) * 0.25;
      riverColY[gx] = base + Math.sin(tx * 0.22 + riverPhase) * 1.4;
    }
  }

  for (let gy = 0; gy < Bh; gy++) {
    const ty = B.y0 + gy;
    const rowOff = gy * Bw;
    const dyOut = ty < R.y0 ? R.y0 - ty : ty >= R.y1 ? ty - (R.y1 - 1) : 0;
    const bRow = (ty & 3) << 2;
    const negDy = -(ty - rcy);

    for (let gx = 0; gx < Bw; gx++) {
      const tx = B.x0 + gx;
      const dxOut = tx < R.x0 ? R.x0 - tx : tx >= R.x1 ? tx - (R.x1 - 1) : 0;
      const idx = rowOff + gx;

      if (dxOut === 0 && dyOut === 0) {
        const dIn = Math.min(tx - R.x0, R.x1 - 1 - tx, ty - R.y0, R.y1 - 1 - ty);
        distArr[idx] = -dIn;
        if (isTownF) {
          grid[idx] = TILE_ID.GRASS_0;
        } else {
          const n1 = fastNoise(tx, ty, 3, s1);
          let tile: number = n1 > 0.54 ? TILE_ID.GRASS_1 : n1 < 0.28 ? TILE_ID.GRASS_2 : TILE_ID.GRASS_0;
          if (n1 > 0.62 && fastNoise(tx, ty, 2, s2) > 0.42) tile = TILE_ID.FOREST;
          grid[idx] = tile;
        }
        continue;
      }

      const d =
        dxOut === 0 ? dyOut : dyOut === 0 ? dxOut : Math.sqrt(dxOut * dxOut + dyOut * dyOut);
      distArr[idx] = d;

      const n1 = fastNoise(tx, ty, 3, s1);
      const n2 = fastNoise(tx, ty, 2, s2);
      const pert = (n1 - 0.5) * 4.0;
      let ang = Math.atan2(negDy, tx - rcx) * RAD2DEG - rotDeg;
      ang += (n2 - 0.5) * 10 + (BAYER4[bRow | (tx & 3)]! - 7.5) * 0.55;
      let a = ang % 360;
      if (a < 0) a += 360;
      const dp = d + pert;
      let tile: number = n1 > 0.52 ? TILE_ID.GRASS_1 : TILE_ID.GRASS_0;

      if (isTownF && isolated) {
        if (dp <= 4.5) {
          tile = n1 > 0.52 ? TILE_ID.GRASS_1 : TILE_ID.GRASS_0;
        } else if (n1 > 0.34 || dp > 7.5) {
          tile = TILE_ID.FOREST;
        } else {
          tile = n2 > 0.5 ? TILE_ID.GRASS_2 : TILE_ID.GRASS_1;
        }
      } else if (isTownF && themeBias) {
        if (themeBias === "fixed_hub") {
          if (a >= 230 && a <= 325)
            tile = n2 > 0.72 ? TILE_ID.FOREST : n1 > 0.5 ? TILE_ID.GRASS_1 : TILE_ID.GRASS_0;
          else tile = n1 > 0.34 || dp > 5 ? TILE_ID.FOREST : TILE_ID.GRASS_2;
        } else if (themeBias === "spring_academy") {
          if (a >= 195 && a <= 255 && dp > 9 && dp < 24)
            tile = dp > 12 ? TILE_ID.WATER : TILE_ID.SAND;
          else if (n1 > 0.38) tile = n2 > 0.58 ? TILE_ID.SAKURA : TILE_ID.FOREST;
          else tile = n1 > 0.22 ? TILE_ID.GRASS_1 : TILE_ID.GRASS_0;
        } else if (themeBias === "cascade_foothills") {
          if (a >= 50 && a <= 135)
            tile = dp > 10 ? TILE_ID.SNOW_MTN : dp > 6 ? TILE_ID.MTN : TILE_ID.HILL;
          else if (a < 50 || a >= 325) tile = n1 > 0.32 ? TILE_ID.FOREST : TILE_ID.HILL;
          else tile = n1 > 0.55 ? TILE_ID.FOREST : n2 > 0.7 ? TILE_ID.HILL : TILE_ID.GRASS_0;
        } else if (themeBias === "water_boardwalk") {
          if (a >= 175 && a <= 280 && dp > 6)
            tile =
              n2 > 0.78 && dp < 18
                ? TILE_ID.SAND
                : dp > 13
                  ? TILE_ID.WATER_DEEP
                  : TILE_ID.WATER;
          else if (a >= 175 && a <= 280 && dp > 4.5) tile = TILE_ID.SAND;
          else tile = n1 > 0.58 ? TILE_ID.FOREST : TILE_ID.GRASS_1;
        } else if (themeBias === "pastoral_harvest") {
          if ((a >= 240 && a <= 355) || (a >= 0 && a <= 45)) {
            const fh = hashU32(((tx + 500) / 3) | 0, ((ty + 500) / 3) | 0, seedHash) % 5;
            tile =
              fh === 0
                ? TILE_ID.WHEAT
                : fh === 1
                  ? TILE_ID.SPROUT
                  : fh === 2
                    ? TILE_ID.SOIL
                    : TILE_ID.GRASS_1;
            if (windmills.length === 0 && dp > 10 && dp < 15 && a > 290 && a < 330) {
              windmills.push({ tx, ty });
            }
          } else {
            tile = n1 > 0.52 ? TILE_ID.FOREST : TILE_ID.GRASS_0;
          }
        } else if (themeBias === "starlit_woods") {
          tile = n1 > 0.38 ? TILE_ID.STAR_FOREST : n2 > 0.5 ? TILE_ID.GRASS_2 : TILE_ID.GRASS_0;
          if (
            tile === TILE_ID.GRASS_0 &&
            dp > 9 &&
            dp < 20 &&
            hashU32(tx, ty, seedHash + 7) % 43 === 0
          ) {
            crystals.push({ tx, ty });
          }
          if (
            fireflies.length < 5 &&
            dp > 9 &&
            dp < 18 &&
            hashU32(tx, ty, seedHash + 19) % 89 === 0
          ) {
            fireflies.push({ tx, ty });
          }
        }
      } else {
        if (a >= 60 && a < 125) {
          if (dp > 12) tile = TILE_ID.SNOW_MTN;
          else if (dp > 8) tile = TILE_ID.MTN;
          else if (dp > 2.5) tile = TILE_ID.HILL;
          else tile = n2 > 0.55 ? TILE_ID.FOREST : TILE_ID.GRASS_0;
        } else if (a >= 330 || a < 60) {
          if (dp > 4 && n2 > 0.66) tile = TILE_ID.HILL;
          else if (n1 > 0.38) tile = TILE_ID.FOREST;
          else tile = TILE_ID.GRASS_0;
        } else if (a >= 250 && a < 330) {
          if (dp > 3.5 && dp < 15 && n1 > 0.42 && n1 < 0.78) {
            const fh = hashU32(((tx + 500) / 3) | 0, ((ty + 500) / 3) | 0, seedHash + 5) % 4;
            tile =
              fh === 0
                ? TILE_ID.WHEAT
                : fh === 1
                  ? TILE_ID.SPROUT
                  : fh === 2
                    ? TILE_ID.SOIL
                    : TILE_ID.GRASS_1;
          } else if (n2 > 0.72) {
            tile = TILE_ID.FOREST;
          } else {
            tile = n1 > 0.5 ? TILE_ID.GRASS_1 : TILE_ID.GRASS_0;
          }
        } else if (a >= 195 && a < 250) {
          if (dp > 7) tile = TILE_ID.WATER_DEEP;
          else if (dp > 3.5) tile = TILE_ID.WATER;
          else if (dp > 2.0) tile = TILE_ID.SAND;
          else tile = TILE_ID.GRASS_1;
        } else {
          tile = n1 > 0.28 || dp > 4 ? TILE_ID.FOREST : TILE_ID.GRASS_2;
        }
      }

      if (hasRiver && riverColY && tx <= chapterR.x1 + 10) {
        const ry = riverColY[gx]!;
        if (ty >= ry - 0.5 && ty <= ry + 1.45) tile = TILE_ID.WATER;
      }
      grid[idx] = tile;
    }
  }

  const stampProps: StampProp[] = [];
  if (!isTownF && features) {
    const { interBands, stamps, emptyCorner, route } = features;
    const flags = new Uint8Array(total);

    for (const seg of route.segments) {
      for (const pt of seg.tiles) {
        const gx0 = pt.x - B.x0;
        const gy0 = pt.y - B.y0;
        for (let oy = -2; oy <= 2; oy++) {
          const gy = gy0 + oy;
          if (gy < 0 || gy >= Bh) continue;
          const row = gy * Bw;
          for (let ox = -2; ox <= 2; ox++) {
            const gx = gx0 + ox;
            if (gx < 0 || gx >= Bw) continue;
            flags[row + gx]! |= Math.abs(ox) <= 1 && Math.abs(oy) <= 1 ? 3 : 2;
          }
        }
      }
    }

    for (const s of stamps) {
      const y0 = Math.max(0, s.y0 - 1 - B.y0);
      const y1 = Math.min(Bh - 1, s.y1 + 1 - B.y0);
      const x0 = Math.max(0, s.x0 - 1 - B.x0);
      const x1 = Math.min(Bw - 1, s.x1 + 1 - B.x0);
      for (let gy = y0; gy <= y1; gy++) {
        const row = gy * Bw;
        for (let gx = x0; gx <= x1; gx++) flags[row + gx]! |= 4;
      }
    }

    const ry0 = Math.max(0, R.y0 - B.y0);
    const ry1 = Math.min(Bh, R.y1 - B.y0);
    const rx0 = Math.max(0, R.x0 - B.x0);
    const rx1 = Math.min(Bw, R.x1 - B.x0);

    for (let gy = ry0; gy < ry1; gy++) {
      const row = gy * Bw;
      for (let gx = rx0; gx < rx1; gx++) {
        const idx = row + gx;
        if (grid[idx] === TILE_ID.FOREST && (flags[idx]! & 6)) grid[idx] = TILE_ID.GRASS_0;
      }
    }

    for (let gy = Math.max(1, ry0); gy < Math.min(Bh - 1, ry1); gy++) {
      const row = gy * Bw;
      for (let gx = Math.max(1, rx0); gx < Math.min(Bw - 1, rx1); gx++) {
        const idx = row + gx;
        if (grid[idx] !== TILE_ID.FOREST) continue;
        let cnt = 0;
        if (grid[idx - 1] === TILE_ID.FOREST) cnt++;
        if (grid[idx + 1] === TILE_ID.FOREST) cnt++;
        if (grid[idx - Bw] === TILE_ID.FOREST) cnt++;
        if (grid[idx + Bw] === TILE_ID.FOREST) cnt++;
        if (cnt < 2) grid[idx] = TILE_ID.GRASS_0;
      }
    }

    if (hasRiver && riverColY) {
      const gxStart = Math.max(0, chapterR.x0 - 2 - B.x0);
      const gxEnd = Math.min(Bw, chapterR.x1 + 10 - B.x0);
      for (let gx = gxStart; gx < gxEnd; gx++) {
        const ry = Math.round(riverColY[gx]!);
        for (let dy = 0; dy <= 1; dy++) {
          const gy = ry + dy - B.y0;
          if (gy >= 0 && gy < Bh) grid[gy * Bw + gx] = TILE_ID.WATER;
        }
      }
    }

    for (const band of interBands) {
      if (band.kind === "lakes") {
        const span = chapterR.x1 - chapterR.x0;
        const lakeCount = span >= 34 ? 3 : 2;
        for (let k = 0; k < lakeCount; k++) {
          const lx = Math.round(chapterR.x0 + (k + 0.5) * (span / lakeCount));
          const ly = band.midY;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -2; ox <= 1; ox++) {
              const gx = lx + ox - B.x0;
              const gy = ly + oy - B.y0;
              if (gx >= 0 && gx < Bw && gy >= 0 && gy < Bh && !(flags[gy * Bw + gx]! & 5)) {
                grid[gy * Bw + gx] = TILE_ID.WATER;
              }
            }
          }
        }
      } else {
        for (let tx = chapterR.x0 + 2; tx < chapterR.x1 - 2; tx++) {
          for (let oy = -1; oy <= 1; oy++) {
            const gx = tx - B.x0;
            const gy = band.midY + oy - B.y0;
            if (gx >= 0 && gx < Bw && gy >= 0 && gy < Bh && !(flags[gy * Bw + gx]! & 5)) {
              if (fastNoise(tx, band.midY + oy, 2, s2 + 77) > 0.34) {
                grid[gy * Bw + gx] = TILE_ID.FOREST;
              }
            }
          }
        }
      }
    }

    const marketBlocksCorner =
      features.marketIsland !== null &&
      emptyCorner !== null &&
      Math.abs(emptyCorner.x - features.marketIsland.cx) <= MARKET_HALF_W + 3 &&
      Math.abs(emptyCorner.y - features.marketIsland.cy) <= MARKET_HALF_H + 3;

    if (emptyCorner && !marketBlocksCorner) {
      const pick = seedHash % 3;
      const tId = pick === 0 ? TILE_ID.WATER : pick === 1 ? TILE_ID.HILL : TILE_ID.FOREST;
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -3; ox <= 3; ox++) {
          if (Math.abs(ox) + Math.abs(oy) > 4) continue;
          const gx = emptyCorner.x + ox - B.x0;
          const gy = emptyCorner.y + oy - B.y0;
          if (gx >= 0 && gx < Bw && gy >= 0 && gy < Bh && !(flags[gy * Bw + gx]! & 5)) {
            grid[gy * Bw + gx] = tId;
          }
        }
      }
    }

    const putT = (tx: number, ty: number, tileId: number) => {
      const gx = tx - B.x0;
      const gy = ty - B.y0;
      if (gx >= 0 && gx < Bw && gy >= 0 && gy < Bh) grid[gy * Bw + gx] = tileId;
    };

    for (const s of stamps) {
      for (let ty = s.y0; ty <= s.y1; ty++) {
        for (let tx = s.x0; tx <= s.x1; tx++) {
          putT(tx, ty, (tx + ty) & 1 ? TILE_ID.GRASS_0 : TILE_ID.GRASS_1);
        }
      }
      const m = s.mirror;
      const v = s.variant;
      if (!s.unlocked) {
        putT(s.cx + m * 2, s.cy - 2, TILE_ID.FOREST);
        putT(s.cx + m * 3, s.cy - 2, TILE_ID.FOREST);
        putT(s.cx + m * 3, s.cy - 1, TILE_ID.FOREST);
        putT(s.cx - m * 3, s.cy + 2, TILE_ID.FOREST);
        continue;
      }
      if (s.theme === "fixed_hub") {
        for (let oy = -1; oy <= 1; oy++)
          for (let ox = -1; ox <= 1; ox++) putT(s.cx + ox, s.cy + oy, TILE_ID.PLAZA);
        const pines: readonly [number, number][] = [
          [-4, -3], [-3, -3], [3, -3], [4, -3], [-4, -2], [4, -2], [-4, 2], [-3, 3], [3, 3], [4, 2],
        ];
        for (const [ox, oy] of pines) putT(s.cx + ox * m, s.cy + oy, TILE_ID.FOREST);
        stampProps.push({ kind: "crystal", tx: s.cx + m * 2, ty: s.cy - 1 });
      } else if (s.theme === "spring_academy") {
        const c1: readonly [number, number][] = [[-3, -2], [-2, -2], [-3, -1], [-4, -2]];
        const c2: readonly [number, number][] = [[2, -2], [3, -2], [3, -1], [2, 2], [3, 2]];
        for (const [ox, oy] of c1) putT(s.cx + ox * m, s.cy + oy, TILE_ID.SAKURA);
        for (const [ox, oy] of c2) putT(s.cx + ox * m, s.cy + oy, TILE_ID.SAKURA);
        const py = v === 1 ? -1 : 2;
        putT(s.cx - m * 2, s.cy + py, TILE_ID.WATER);
        putT(s.cx - m * 1, s.cy + py, TILE_ID.WATER);
      } else if (s.theme === "cascade_foothills") {
        for (let ox = -3; ox <= 3; ox++) {
          putT(s.cx + ox, s.cy - 3, Math.abs(ox) <= 1 ? TILE_ID.MTN : TILE_ID.HILL);
          if (Math.abs(ox) >= 2) putT(s.cx + ox, s.cy - 2, TILE_ID.HILL);
        }
        const wx = s.cx + m * (v - 1);
        putT(wx, s.cy - 2, TILE_ID.WATERFALL);
        putT(wx, s.cy - 1, TILE_ID.WATER);
        putT(s.cx - m * 3, s.cy + 2, TILE_ID.FOREST);
        putT(s.cx + m * 3, s.cy + 2, TILE_ID.FOREST);
      } else if (s.theme === "water_boardwalk") {
        const side = s.cy <= rcy ? -1 : 1;
        const ly0 = side < 0 ? s.cy - 3 : s.cy + 1;
        for (let oy = 0; oy < 3; oy++)
          for (let ox = -2; ox <= 1; ox++) putT(s.cx + ox * m, ly0 + oy, TILE_ID.WATER);
        for (let ox = -2; ox <= 1; ox++) putT(s.cx + ox * m, ly0 + 1, TILE_ID.BOARDWALK);
        putT(s.cx + m * 3, s.cy - 2, TILE_ID.FOREST);
      } else if (s.theme === "pastoral_harvest") {
        const blocks: readonly [number, number, number][] = [
          [-4, -2, TILE_ID.WHEAT],
          [-4, 1, TILE_ID.SPROUT],
          [2, -2, TILE_ID.SOIL],
          [2, 1, TILE_ID.WHEAT],
        ];
        for (const [bx, by, tid] of blocks) {
          for (let oy = 0; oy < 2; oy++)
            for (let ox = 0; ox < 2; ox++) putT(s.cx + (bx + ox) * m, s.cy + by + oy, tid);
        }
        stampProps.push({ kind: "windmill", tx: s.cx + m * 2, ty: s.cy - 2 });
      } else if (s.theme === "starlit_woods") {
        const trees: readonly [number, number][] = [
          [-4, -2], [-3, -3], [-3, -2], [3, -3], [4, -2], [3, -2], [-3, 2], [3, 2],
        ];
        for (const [ox, oy] of trees) putT(s.cx + ox * m, s.cy + oy, TILE_ID.STAR_FOREST);
        stampProps.push({ kind: "starcrys", tx: s.cx - m * 2, ty: s.cy - 1 });
        stampProps.push({ kind: "starcrys", tx: s.cx + m * 2, ty: s.cy + 1 });
      }
    }

    for (let i = 0; i < total; i++) {
      if (flags[i]! & 1) {
        const cur = grid[i]!;
        if (
          cur !== TILE_ID.WATER &&
          cur !== TILE_ID.WATER_DEEP &&
          cur !== TILE_ID.PLAZA &&
          cur !== TILE_ID.BOARDWALK
        ) {
          grid[i] = TILE_ID.GRASS_0;
        }
      }
    }

    // Stamp detached woodland market clearing (natural grass ring + 9x7 chamfered PLAZA courtyard, no water moat)
    if (features.marketIsland) {
      const mi = features.marketIsland;
      for (let dy = -MARKET_HALF_H; dy <= MARKET_HALF_H; dy++) {
        for (let dx = -MARKET_HALF_W; dx <= MARKET_HALF_W; dx++) {
          const tx = mi.cx + dx;
          const ty = mi.cy + dy;
          const gx = tx - B.x0;
          const gy = ty - B.y0;
          if (gx < 0 || gx >= Bw || gy < 0 || gy >= Bh) continue;
          const idx = gy * Bw + gx;
          distArr[idx] = 0;
          const onOuterRing = Math.abs(dx) === MARKET_HALF_W || Math.abs(dy) === MARKET_HALF_H;
          const onInnerChamfer = Math.abs(dx) === MARKET_HALF_W - 1 && Math.abs(dy) === MARKET_HALF_H - 1;
          if (onOuterRing || onInnerChamfer) {
            grid[idx] = ((tx + ty) & 1) === 0 ? TILE_ID.GRASS_1 : TILE_ID.GRASS_0;
          } else {
            grid[idx] = TILE_ID.PLAZA;
          }
        }
      }
    }
  }

  return {
    B,
    Bw,
    Bh,
    grid,
    distArr,
    stampProps,
    fireflies,
    crystals,
    windmills,
    isNight,
    marketIsland: !isTownF && features ? features.marketIsland : null,
  };
}

function drawMarketIslandDetails(
  buf: Uint32Array,
  pw: number,
  ph: number,
  B: { x0: number; y0: number },
  island: MarketIslandSpec,
): void {
  const { cx, cy } = island;
  const tentCmap: Record<string, number> = {
    k: U32.ink,
    w: U32.marketTentCream,
    W: U32.marketTentCreamDk,
    r: U32.marketTentRed,
    R: U32.marketTentRedDk,
    b: U32.bridgeRail,
  };
  // 2 cream-white / vermilion striped market tents
  for (const dx of [-3, 3]) {
    const px = (cx + dx - B.x0) * REGION_TILE;
    const py = (cy - 2 - B.y0) * REGION_TILE;
    drawAscii(buf, pw, ph, px, py, MARKET_TENT_8X8, tentCmap);
  }
  // 1 green pine tree on SW quadrant
  drawAscii(
    buf,
    pw,
    ph,
    (cx - 3 - B.x0) * REGION_TILE,
    (cy + 2 - B.y0) * REGION_TILE,
    MARKET_PINE_7X8,
    {
      k: U32.ink,
      h: U32.marketPineHi,
      m: U32.marketPineMid,
      d: U32.marketPineDk,
      t: U32.marketTrunk,
    },
  );
  // Plaza well / campfire hearth on SE quadrant
  drawAscii(
    buf,
    pw,
    ph,
    (cx + 3 - B.x0) * REGION_TILE + 1,
    (cy + 2 - B.y0) * REGION_TILE + 1,
    MARKET_CAMPFIRE_6X6,
    {
      k: U32.ink,
      s: U32.steleHi,
      b: U32.bridgeRail,
      f: U32.marketFireMid,
      c: U32.marketFireCore,
    },
  );
  // Warm orange lantern accents flanking the plaza
  const lanterns: readonly [number, number][] = [
    [-2, -1],
    [2, -1],
    [-2, 1],
    [2, 1],
  ];
  for (const [dx, dy] of lanterns) {
    const lx = (cx + dx - B.x0) * REGION_TILE + 3;
    const ly = (cy + dy - B.y0) * REGION_TILE + 2;
    setPx(buf, pw, ph, lx, ly - 1, U32.ink);
    setPx(buf, pw, ph, lx + 1, ly - 1, U32.ink);
    setPx(buf, pw, ph, lx - 1, ly, U32.ink);
    setPx(buf, pw, ph, lx, ly, U32.marketLanternCore);
    setPx(buf, pw, ph, lx + 1, ly, U32.marketLanternGlow);
    setPx(buf, pw, ph, lx + 2, ly, U32.ink);
    setPx(buf, pw, ph, lx, ly + 1, U32.marketLanternGlow);
    setPx(buf, pw, ph, lx + 1, ly + 1, U32.marketLanternGlow);
    setPx(buf, pw, ph, lx, ly + 2, U32.ink);
    setPx(buf, pw, ph, lx + 1, ly + 2, U32.ink);
  }
}

function isWaterTile(t: number): boolean {
  return t === TILE_ID.WATER || t === TILE_ID.WATER_DEEP || t === TILE_ID.BOARDWALK;
}

export function rasterizeTerrainToBuf(
  field: TerrainFieldResult,
  buf: Uint32Array,
  frameIdx: 0 | 1,
  hazeCfg: HazeConfig,
): Int32Array {
  const { Bw, Bh, grid, distArr, crystals, windmills } = field;
  const pw = Bw * REGION_TILE;
  const ph = Bh * REGION_TILE;
  const tileset = getTileSetC();
  const set = frameIdx === 0 ? tileset.A : tileset.B;
  const { d1, d2, baseTier } = hazeCfg;
  const d1End = d1 + 2;
  const d2End = d2 + 2;
  const waterTmp = new Int32Array(Bw * Bh);
  let waterCnt = 0;

  for (let gy = 0; gy < Bh; gy++) {
    const rowTile = gy * Bw;
    const py0 = gy * REGION_TILE;
    for (let gx = 0; gx < Bw; gx++) {
      const idx = rowTile + gx;
      const t = grid[idx]!;
      const d = distArr[idx]!;
      const px0 = gx * REGION_TILE;

      if (t === TILE_ID.WATER || t === TILE_ID.WATER_DEEP || t === TILE_ID.WATERFALL) {
        waterTmp[waterCnt++] = idx;
      }

      let tA = baseTier;
      let tB = baseTier;
      let thresh = 0;
      if (d > d1) {
        if (d < d1End) {
          tB = baseTier + 1;
          thresh = ((d - d1) * 8) | 0;
        } else if (d <= d2) {
          tA = baseTier + 1;
        } else if (d < d2End) {
          tA = baseTier + 1;
          tB = baseTier + 2;
          thresh = ((d - d2) * 8) | 0;
        } else {
          tA = baseTier + 2;
        }
      }

      const tileA = set[tA]![t]!;
      if (thresh === 0) {
        let dst = py0 * pw + px0;
        for (let ly = 0; ly < 8; ly++) {
          const src = ly << 3;
          buf[dst] = tileA[src]!;
          buf[dst + 1] = tileA[src + 1]!;
          buf[dst + 2] = tileA[src + 2]!;
          buf[dst + 3] = tileA[src + 3]!;
          buf[dst + 4] = tileA[src + 4]!;
          buf[dst + 5] = tileA[src + 5]!;
          buf[dst + 6] = tileA[src + 6]!;
          buf[dst + 7] = tileA[src + 7]!;
          dst += pw;
        }
      } else {
        const tileB = set[tB]![t]!;
        let dst = py0 * pw + px0;
        for (let ly = 0; ly < 8; ly++) {
          const src = ly << 3;
          const by = ((py0 + ly) & 3) << 2;
          for (let lx = 0; lx < 8; lx++) {
            buf[dst + lx] =
              BAYER4[by | ((px0 + lx) & 3)]! < thresh ? tileB[src + lx]! : tileA[src + lx]!;
          }
          dst += pw;
        }
      }

      if (t === TILE_ID.WATER || t === TILE_ID.WATER_DEEP) {
        const P = PAL_TIERS[thresh >= 8 ? tB : tA]!;
        const wN = gy > 0 ? isWaterTile(grid[idx - Bw]!) : true;
        const wS = gy < Bh - 1 ? isWaterTile(grid[idx + Bw]!) : true;
        const wW = gx > 0 ? isWaterTile(grid[idx - 1]!) : true;
        const wE = gx < Bw - 1 ? isWaterTile(grid[idx + 1]!) : true;
        if (!wN) {
          const r0 = py0 * pw + px0;
          const r1 = r0 + pw;
          for (let lx = 0; lx < 8; lx++) {
            buf[r0 + lx] = P.shore;
            if ((lx + frameIdx) & 1) buf[r1 + lx] = P.foam;
          }
        }
        if (!wS) {
          const r7 = (py0 + 7) * pw + px0;
          for (let lx = 0; lx < 8; lx++) buf[r7 + lx] = P.shore;
        }
        if (!wW) {
          for (let ly = 0; ly < 8; ly++) {
            const p = (py0 + ly) * pw + px0;
            buf[p] = P.shore;
            if ((ly + frameIdx) & 1) buf[p + 1] = P.foam;
          }
        }
        if (!wE) {
          for (let ly = 0; ly < 8; ly++) buf[(py0 + ly) * pw + px0 + 7] = P.shore;
        }
      } else if (t === TILE_ID.FOREST || t === TILE_ID.SAKURA || t === TILE_ID.STAR_FOREST) {
        const fN = gy > 0 ? grid[idx - Bw] === t : true;
        const fS = gy < Bh - 1 ? grid[idx + Bw] === t : true;
        const fW = gx > 0 ? grid[idx - 1] === t : true;
        const fE = gx < Bw - 1 ? grid[idx + 1] === t : true;
        if (!fN || !fS || !fW || !fE) {
          const P = PAL_TIERS[thresh >= 8 ? tB : tA]!;
          const gCol = P.grassMid;
          const rimCol =
            t === TILE_ID.FOREST ? P.canopyRim : t === TILE_ID.SAKURA ? P.sakuraHi : P.starHi;
          if (!fN) {
            const r0 = py0 * pw + px0;
            const r1 = r0 + pw;
            buf[r0] = gCol;
            buf[r0 + 7] = gCol;
            for (let lx = 1; lx < 7; lx++) buf[r0 + lx] = rimCol;
            buf[r1 + 1] = rimCol;
            buf[r1 + 6] = rimCol;
          }
          if (!fS) {
            const r7 = (py0 + 7) * pw + px0;
            buf[r7] = gCol;
            buf[r7 + 7] = gCol;
            for (let lx = 1; lx < 7; lx++) buf[r7 + lx] = P.grassEdge;
          }
          if (!fW) {
            buf[py0 * pw + px0] = gCol;
            buf[(py0 + 7) * pw + px0] = gCol;
            for (let ly = 1; ly < 7; ly++) buf[(py0 + ly) * pw + px0] = gCol;
          }
          if (!fE) {
            buf[py0 * pw + px0 + 7] = gCol;
            buf[(py0 + 7) * pw + px0 + 7] = gCol;
            for (let ly = 1; ly < 7; ly++) buf[(py0 + ly) * pw + px0 + 7] = gCol;
          }
        }
      }
    }
  }

  for (const cr of crystals) {
    const px = (cr.tx - field.B.x0) * REGION_TILE + 3;
    const py = (cr.ty - field.B.y0) * REGION_TILE + 3;
    setPx(buf, pw, ph, px, py, U32.cyan);
    setPx(buf, pw, ph, px, py + 1, U32.cyanMid);
  }
  for (const wm of windmills) {
    const px = (wm.tx - field.B.x0) * REGION_TILE + 1;
    const py = (wm.ty - field.B.y0) * REGION_TILE;
    drawAscii(buf, pw, ph, px, py, WINDMILL_5X7, {
      w: U32.paper,
      k: U32.ink,
      H: U32.bridgeDeck,
      W: U32.pedestal,
    });
  }

  if (field.marketIsland) {
    drawMarketIslandDetails(buf, pw, ph, field.B, field.marketIsland);
  }

  return waterTmp.subarray(0, waterCnt);
}

export function updateWaterFrameB(
  field: TerrainFieldResult,
  bufA: Uint32Array,
  bufB: Uint32Array,
  waterIndices: Int32Array,
  hazeCfg: HazeConfig,
): void {
  bufB.set(bufA);
  const { Bw, Bh, grid, distArr } = field;
  const pw = Bw * REGION_TILE;
  const setB = getTileSetC().B;
  const { d1, d2, baseTier } = hazeCfg;

  for (let k = 0; k < waterIndices.length; k++) {
    const idx = waterIndices[k]!;
    const gy = (idx / Bw) | 0;
    const gx = idx - gy * Bw;
    const t = grid[idx]!;
    const d = distArr[idx]!;
    const px0 = gx * REGION_TILE;
    const py0 = gy * REGION_TILE;
    let tA = baseTier;
    let tB = baseTier;
    let mixFrac = 0;
    if (d > d1 && d < d1 + 2) {
      tB = baseTier + 1;
      mixFrac = (d - d1) * 0.5;
    } else if (d >= d1 + 2 && d <= d2) {
      tA = baseTier + 1;
    } else if (d > d2 && d < d2 + 2) {
      tA = baseTier + 1;
      tB = baseTier + 2;
      mixFrac = (d - d2) * 0.5;
    } else if (d >= d2 + 2) {
      tA = baseTier + 2;
    }

    const tileA = setB[tA]![t]!;
    if (mixFrac <= 0) {
      for (let ly = 0; ly < 8; ly++) {
        const dst = (py0 + ly) * pw + px0;
        const src = ly * 8;
        for (let lx = 0; lx < 8; lx++) bufB[dst + lx] = tileA[src + lx]!;
      }
    } else {
      const tileB = setB[tB]![t]!;
      const thresh = Math.floor(mixFrac * 16);
      for (let ly = 0; ly < 8; ly++) {
        const dst = (py0 + ly) * pw + px0;
        const src = ly * 8;
        const by = ((py0 + ly) & 3) << 2;
        for (let lx = 0; lx < 8; lx++) {
          bufB[dst + lx] =
            BAYER4[by | ((px0 + lx) & 3)]! < thresh ? tileB[src + lx]! : tileA[src + lx]!;
        }
      }
    }

    if (t === TILE_ID.WATER || t === TILE_ID.WATER_DEEP) {
      const P = PAL_TIERS[mixFrac >= 0.5 ? tB : tA]!;
      const wN = gy > 0 ? isWaterTile(grid[idx - Bw]!) : true;
      const wS = gy < Bh - 1 ? isWaterTile(grid[idx + Bw]!) : true;
      const wW = gx > 0 ? isWaterTile(grid[idx - 1]!) : true;
      const wE = gx < Bw - 1 ? isWaterTile(grid[idx + 1]!) : true;
      if (!wN) {
        for (let lx = 0; lx < 8; lx++) {
          bufB[py0 * pw + px0 + lx] = P.shore;
          if ((lx + 1) & 1) bufB[(py0 + 1) * pw + px0 + lx] = P.foam;
        }
      }
      if (!wS) {
        for (let lx = 0; lx < 8; lx++) bufB[(py0 + 7) * pw + px0 + lx] = P.shore;
      }
      if (!wW) {
        for (let ly = 0; ly < 8; ly++) {
          bufB[(py0 + ly) * pw + px0] = P.shore;
          if ((ly + 1) & 1) bufB[(py0 + ly) * pw + px0 + 1] = P.foam;
        }
      }
      if (!wE) {
        for (let ly = 0; ly < 8; ly++) bufB[(py0 + ly) * pw + px0 + 7] = P.shore;
      }
    }
  }
}
