import { decodeBlockedBitset } from "../../../../shared/world/chapterMap";
import { TOWN_EDGE_MARGIN } from "./apronBaker";
import { TOWN_TILE_PX } from "./edgeSampler";
import { drawGoldenLBrackets } from "./palette";
import type {
  EdgeSampleResult,
  RouteDotPhases,
  TilePoint,
  TownApronData,
  TownCacheEntry,
  TownCameraState,
  TownCameraTransform,
  TownPlaceItem,
} from "./types";

export function getAllowedTownStops(
  W: number,
  H: number,
  vpCssW: number,
  vpCssH: number,
  dpr: number,
  isOutdoor = true,
): number[] {
  const safeDpr = dpr >= 1.5 ? 2 : 1;
  if (!isOutdoor) {
    return safeDpr === 1 ? [16, 32, 48] : [16, 24, 32, 48];
  }
  const needsAerial = W * TOWN_TILE_PX > vpCssW || H * TOWN_TILE_PX > vpCssH;
  if (safeDpr === 1) {
    return needsAerial ? [8, 16, 32, 48] : [16, 32, 48];
  }
  return needsAerial ? [8, 16, 24, 32, 48] : [16, 24, 32, 48];
}

export function pickDefaultIndoorCssPerTile(
  W: number,
  H: number,
  vpCssW: number,
  vpCssH: number,
  dpr: number,
): number {
  const stops = getAllowedTownStops(W, H, vpCssW, vpCssH, dpr, false);
  let chosen = stops[0] ?? 16;
  for (const s of stops) {
    if (W * s <= vpCssW * 0.88 && H * s <= vpCssH * 0.88) {
      chosen = s;
    }
  }
  return chosen;
}

export function clampTownCamera(
  cam: TownCameraState,
  W: number,
  H: number,
  vpCssW: number,
  vpCssH: number,
  dpr: number,
  apron: TownApronData | null,
  isOutdoor = true,
): TownCameraTransform {
  const safeW = Math.max(1, vpCssW);
  const safeH = Math.max(1, vpCssH);
  const safeDpr = dpr >= 1.5 ? 2 : 1;
  const css = cam.cssPerTile;
  const Vw = safeW / css;
  const Vh = safeH / css;
  const margin = isOutdoor ? TOWN_EDGE_MARGIN : 2;
  const minCx = Math.min(W * 0.5, Vw * 0.5 - margin);
  const maxCx = Math.max(W * 0.5, W - Vw * 0.5 + margin);
  const minCy = Math.min(H * 0.5, Vh * 0.5 - margin);
  const maxCy = Math.max(H * 0.5, H - Vh * 0.5 + margin);

  cam.cx = Math.max(minCx, Math.min(maxCx, cam.cx));
  cam.cy = Math.max(minCy, Math.min(maxCy, cam.cy));

  const devW = Math.round(safeW * safeDpr);
  const devH = Math.round(safeH * safeDpr);
  const devTile = Math.round(css * safeDpr);
  const oxTown = Math.round(devW * 0.5 - cam.cx * devTile);
  const oyTown = Math.round(devH * 0.5 - cam.cy * devTile);

  let invariantOk = true;
  let margins = { left: 0, top: 0, right: 0, bottom: 0 };
  if (isOutdoor && apron?.BF) {
    const oxF = oxTown + apron.BF.x0 * devTile;
    const oyF = oyTown + apron.BF.y0 * devTile;
    const fw = (apron.BF.x1 - apron.BF.x0) * devTile;
    const fh = (apron.BF.y1 - apron.BF.y0) * devTile;
    invariantOk = oxF <= 0 && oyF <= 0 && oxF + fw >= devW && oyF + fh >= devH;
    margins = {
      left: Number((-oxF / devTile).toFixed(1)),
      top: Number((-oyF / devTile).toFixed(1)),
      right: Number(((oxF + fw - devW) / devTile).toFixed(1)),
      bottom: Number(((oyF + fh - devH) / devTile).toFixed(1)),
    };
  }

  return { devW, devH, devTile, oxTown, oyTown, invariantOk, margins };
}

function sqDistRgb(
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

export function buildWalkGridFromEntry(
  entry: TownCacheEntry,
  edgeSample: EdgeSampleResult | null,
  importantPoints: readonly TilePoint[],
): Uint8Array {
  if (entry.navGrid && entry.navGrid.length === entry.W * entry.H) {
    return entry.navGrid;
  }

  const { W, H } = entry;
  const total = W * H;

  if (entry.compiled?.blocked_b64) {
    const blocked = decodeBlockedBitset(entry.compiled.blocked_b64, W, H);
    const grid = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      grid[i] = blocked[i] === 1 ? 9 : 1;
    }
    entry.navGrid = grid;
    return grid;
  }

  const grid = new Uint8Array(total);
  const ctx = entry.canvas.getContext("2d", { willReadFrequently: true });
  const pw = W * TOWN_TILE_PX;
  const ph = H * TOWN_TILE_PX;

  if (!ctx || typeof ctx.getImageData !== "function" || entry.canvas.width < pw || entry.canvas.height < ph || !edgeSample) {
    grid.fill(1);
    entry.navGrid = grid;
    return grid;
  }

  try {
    const data = ctx.getImageData(0, 0, pw, ph).data;
    const rp = edgeSample.refPath[0] ?? [201, 184, 152];
    const rg = edgeSample.refGrass;
    const rg0 = rg[0]!;
    const rg1 = rg[1] ?? rg0;
    const rg2 = rg[2] ?? rg1;

    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        let roadCnt = 0;
        let grassCnt = 0;
        for (let ly = 2; ly < 16; ly += 4) {
          for (let lx = 2; lx < 16; lx += 4) {
            const idx = ((ty * 16 + ly) * pw + (tx * 16 + lx)) * 4;
            const r = data[idx]!;
            const g = data[idx + 1]!;
            const b = data[idx + 2]!;
            if (sqDistRgb(r, g, b, rp[0], rp[1], rp[2]) <= 2116) roadCnt++;
            else if (
              sqDistRgb(r, g, b, rg0[0], rg0[1], rg0[2]) <= 2116 ||
              sqDistRgb(r, g, b, rg1[0], rg1[1], rg1[2]) <= 2116 ||
              sqDistRgb(r, g, b, rg2[0], rg2[1], rg2[2]) <= 2116
            ) {
              grassCnt++;
            }
          }
        }
        if (roadCnt >= 6) grid[ty * W + tx] = 1;
        else if (grassCnt >= 8) grid[ty * W + tx] = 3;
        else grid[ty * W + tx] = 9;
      }
    }

    for (const pt of importantPoints) {
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = Math.round(pt.x) + ox;
          const ny = Math.round(pt.y) + oy;
          if (nx >= 0 && nx < W && ny >= 0 && ny < H && grid[ny * W + nx] === 9) {
            grid[ny * W + nx] = 3;
          }
        }
      }
    }
  } catch {
    grid.fill(1);
  }

  entry.navGrid = grid;
  return grid;
}

function nearestWalkableTile(
  tx: number,
  ty: number,
  W: number,
  H: number,
  grid: Uint8Array,
): TilePoint {
  const cx = Math.max(0, Math.min(W - 1, Math.round(tx)));
  const cy = Math.max(0, Math.min(H - 1, Math.round(ty)));
  if (grid[cy * W + cx] !== 9) return { x: cx, y: cy };
  for (let r = 1; r <= 6; r++) {
    for (let oy = -r; oy <= r; oy++) {
      for (let ox = -r; ox <= r; ox++) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
        const nx = cx + ox;
        const ny = cy + oy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H && grid[ny * W + nx] !== 9) {
          return { x: nx, y: ny };
        }
      }
    }
  }
  return { x: cx, y: cy };
}

function terrainWeight(code: number): number {
  if (code === 2) return 0.88;
  if (code === 1) return 0.96;
  if (code === 4) return 0.98;
  if (code === 3) return 1.72;
  if (code === 0) return 1.72;
  return 1.5;
}

export function findTownPreviewPath(
  startPt: TilePoint,
  goalPt: TilePoint,
  W: number,
  H: number,
  grid: Uint8Array,
): TilePoint[] {
  if (W <= 0 || H <= 0 || grid.length < W * H) return [];
  const start = nearestWalkableTile(startPt.x, startPt.y, W, H, grid);
  const goal = nearestWalkableTile(goalPt.x, goalPt.y, W, H, grid);
  if (start.x === goal.x && start.y === goal.y) return [start];

  const total = W * H;
  const gScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const dirs: readonly [number, number, number][] = [
    [0, -1, 1],
    [1, 0, 1],
    [0, 1, 1],
    [-1, 0, 1],
    [1, -1, Math.SQRT2],
    [1, 1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  const heap: { idx: number; f: number }[] = [];
  const hPush = (node: { idx: number; f: number }) => {
    heap.push(node);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]!.f <= heap[i]!.f) break;
      const tmp = heap[p]!;
      heap[p] = heap[i]!;
      heap[i] = tmp;
      i = p;
    }
  };
  const hPop = () => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      for (;;) {
        let best = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && heap[l]!.f < heap[best]!.f) best = l;
        if (r < n && heap[r]!.f < heap[best]!.f) best = r;
        if (best === i) break;
        const tmp = heap[best]!;
        heap[best] = heap[i]!;
        heap[i] = tmp;
        i = best;
      }
    }
    return top;
  };

  const sIdx = start.y * W + start.x;
  const gIdx = goal.y * W + goal.x;
  gScore[sIdx] = 0;
  hPush({ idx: sIdx, f: Math.hypot(goal.x - start.x, goal.y - start.y) * 0.88 });

  let found = false;
  while (heap.length) {
    const cur = hPop();
    if (cur.idx === gIdx) {
      found = true;
      break;
    }
    if (closed[cur.idx]) continue;
    closed[cur.idx] = 1;
    const cy = (cur.idx / W) | 0;
    const cx = cur.idx - cy * W;
    const curG = gScore[cur.idx]!;

    for (const [dx, dy, stepCost] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (dx !== 0 && dy !== 0) {
        if (grid[cy * W + nx] === 9 || grid[ny * W + cx] === 9) continue;
      }
      const nIdx = ny * W + nx;
      if (closed[nIdx]) continue;
      const cell = grid[nIdx]!;
      if (cell === 9) continue;
      const ng = curG + stepCost * terrainWeight(cell);
      if (ng < gScore[nIdx]!) {
        gScore[nIdx] = ng;
        cameFrom[nIdx] = cur.idx;
        const adx = Math.abs(goal.x - nx);
        const ady = Math.abs(goal.y - ny);
        const h = (Math.min(adx, ady) * Math.SQRT2 + Math.abs(adx - ady)) * 0.88;
        hPush({ idx: nIdx, f: ng + h });
      }
    }
  }

  const path: TilePoint[] = [];
  if (found) {
    let idx = gIdx;
    while (idx !== -1) {
      const y = (idx / W) | 0;
      const x = idx - y * W;
      path.push({ x, y });
      idx = cameFrom[idx]!;
    }
    path.reverse();
  }
  return path;
}

export function sampleRouteDots(pathTiles: readonly TilePoint[]): RouteDotPhases {
  const phase0: TilePoint[] = [];
  const phase1: TilePoint[] = [];
  if (pathTiles.length < 2) return { phase0, phase1 };
  let accum = 0;
  let next0 = 4;
  let next1 = 8;
  for (let i = 0; i < pathTiles.length - 1; i++) {
    const x0 = pathTiles[i]!.x * TOWN_TILE_PX + 8;
    const y0 = pathTiles[i]!.y * TOWN_TILE_PX + 8;
    const x1 = pathTiles[i + 1]!.x * TOWN_TILE_PX + 8;
    const y1 = pathTiles[i + 1]!.y * TOWN_TILE_PX + 8;
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    if (segLen < 0.01) continue;
    while (next0 <= accum + segLen) {
      const t = (next0 - accum) / segLen;
      phase0.push({ x: Math.round(x0 + (x1 - x0) * t), y: Math.round(y0 + (y1 - y0) * t) });
      next0 += 8;
    }
    while (next1 <= accum + segLen) {
      const t = (next1 - accum) / segLen;
      phase1.push({ x: Math.round(x0 + (x1 - x0) * t), y: Math.round(y0 + (y1 - y0) * t) });
      next1 += 8;
    }
    accum += segLen;
  }
  return { phase0, phase1 };
}

/**
 * Town dynamic overlays: starlit fireflies, main quest golden diamond aura, selected L-brackets,
 * and golden dotted route preview.
 * Per user requirement #1: strictly NO cyan blue ring, NO facing blue arrow, NO chara_0 sprite!
 */
export function renderTownOverlays(
  ctx: CanvasRenderingContext2D,
  entry: TownCacheEntry,
  tf: TownCameraTransform,
  opts: {
    showRoute: boolean;
    mainQuestAnchor: TilePoint | null;
    selectedPlace: TownPlaceItem | null;
    routeDots: RouteDotPhases | null;
    animHalfSec: number;
    animQuarterSec: number;
    reducedMotion: boolean;
  },
): number {
  const { oxTown, oyTown, devTile } = tf;
  const pxScale = devTile / TOWN_TILE_PX;
  const drawUnit = Math.max(1, Math.round(pxScale));
  const anim2 = opts.reducedMotion ? 0 : opts.animHalfSec;
  const anim4 = opts.reducedMotion ? 0 : opts.animQuarterSec;
  let animCount = 0;

  // 1. Starlit fireflies in Far-Field F (3-5 crisp dots)
  const fireflies = entry.apron?.fireflies;
  if (fireflies && fireflies.length) {
    for (let i = 0; i < fireflies.length && animCount < 12; i++) {
      const ff = fireflies[i]!;
      const on = opts.reducedMotion || ((anim2 + i) & 1) === 0;
      if (on) {
        const fx = oxTown + Math.round((ff.tx + 0.5) * devTile);
        const fy = oyTown + Math.round((ff.ty + 0.5) * devTile);
        ctx.fillStyle = "#ffd166";
        ctx.fillRect(fx, fy, Math.max(2, drawUnit), Math.max(2, drawUnit));
      }
      animCount++;
    }
  }

  // 2. Main quest venue front-door golden pixel diamond aura
  if (opts.mainQuestAnchor) {
    const gx = oxTown + Math.round((opts.mainQuestAnchor.x + 0.5) * devTile);
    const gy = oyTown + Math.round((opts.mainQuestAnchor.y + 0.6) * devTile);
    const rPx = (anim2 === 0 ? 5 : 6) * drawUnit;
    const col = anim2 === 0 ? "#e6be76" : "#f2b33d";
    ctx.fillStyle = "#513b28";
    for (let k = -rPx; k <= rPx; k += drawUnit) {
      const w = rPx - Math.abs(k);
      ctx.fillRect(gx - w - drawUnit, gy + k, drawUnit, drawUnit);
      ctx.fillRect(gx + w + drawUnit, gy + k, drawUnit, drawUnit);
    }
    ctx.fillStyle = col;
    for (let k = -rPx; k <= rPx; k += drawUnit) {
      const w = rPx - Math.abs(k);
      ctx.fillRect(gx - w, gy + k, drawUnit, drawUnit);
      ctx.fillRect(gx + w, gy + k, drawUnit, drawUnit);
    }
    animCount++;
  }

  // 3. Selected place golden L-brackets
  if (opts.selectedPlace) {
    const a = opts.selectedPlace.anchor;
    const cx = oxTown + Math.round((a.x + 0.5) * devTile);
    const cy = oyTown + Math.round((a.y + 0.2) * devTile);
    const hw =
      opts.selectedPlace.kind === "building"
        ? Math.round(2.4 * TOWN_TILE_PX)
        : Math.round(1.2 * TOWN_TILE_PX);
    const hh =
      opts.selectedPlace.kind === "building"
        ? Math.round(1.8 * TOWN_TILE_PX)
        : Math.round(1.2 * TOWN_TILE_PX);
    drawGoldenLBrackets(ctx, cx, cy, hw, hh, drawUnit, anim2);
    animCount++;
  }

  // 4. Route preview golden pixel dots
  if (opts.showRoute && opts.routeDots) {
    const dots = (anim4 & 1) === 0 ? opts.routeDots.phase0 : opts.routeDots.phase1;
    const dSize = Math.max(2, 2 * drawUnit);
    const shH = Math.max(1, drawUnit);
    for (const dot of dots) {
      const dx = oxTown + Math.round(dot.x * pxScale);
      const dy = oyTown + Math.round(dot.y * pxScale);
      ctx.fillStyle = "#513b28";
      ctx.fillRect(dx, dy + dSize, dSize, shH);
      ctx.fillStyle = "#e6be76";
      ctx.fillRect(dx, dy, dSize, dSize);
    }
    if (dots.length) animCount++;
  }

  return animCount;
}
