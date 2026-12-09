import { hashStr } from "./palette";
import type {
  EmptyCorner,
  LayoutNode,
  LayoutPattern,
  MarketNode,
  RegionCameraState,
  RegionCameraTransform,
  RegionLayout,
  RegionRoute,
  RouteSegment,
  TileBox,
  TilePoint,
} from "./types";

export const REGION_TILE = 8;
export const STAMP_W = 9;
export const STAMP_H = 7;
export const LOOP_PAD = 4;
export const LABEL_PAD = 2;

export const MARKET_W = 11;
export const MARKET_H = 9;
export const MARKET_HALF_W = 5;
export const MARKET_HALF_H = 4;
export const MARKET_EXCLUSION_PAD = 2;
const MARKET_EDGE_GAP = 3;
const MARKET_FALLBACK_LEFT_EXPAND = 14;

// Canonical design viewport for deterministic world topology & chapter placement.
// Keeping geography independent of live window size ensures the county never morphs across screens or resizes.
const CANONICAL_VP_W = 1150;
const CANONICAL_VP_H = 756;
const CANONICAL_DPR = 1;
const CANONICAL_MAX_VW = CANONICAL_VP_W / (REGION_TILE * 2);
const CANONICAL_MAX_VH = CANONICAL_VP_H / (REGION_TILE * 2);

const DX_RANGE: readonly [number, number] = [10, 18];
const DY_RANGE: readonly [number, number] = [8, 14];
const AMP_RANGE: readonly [number, number] = [5, 12];
const LABEL_DX_CSS = 132;
const LABEL_DY_CSS = 92;

export function pickRegionDefaultStop(
  R: Pick<TileBox, "w" | "h">,
  vpCssW: number,
  vpCssH: number,
  dpr: number,
): number {
  const safeW = Math.max(240, vpCssW);
  const safeH = Math.max(200, vpCssH);
  const safeDpr = dpr >= 1.5 ? 2 : 1;
  const stops = safeDpr === 1 ? [4, 3, 2] : [8, 6, 5, 4];
  for (const s of stops) {
    const css = s / safeDpr;
    const vw = safeW / (REGION_TILE * css);
    const vh = safeH / (REGION_TILE * css);
    if (R.w / vw <= 0.84 && R.h / vh <= 0.84) {
      return s;
    }
  }
  return stops[stops.length - 1]!;
}

function patternsForCount(n: number): LayoutPattern[] {
  if (n <= 1) return [{ kind: "single", c: 1, r: 1 }];
  const out: LayoutPattern[] = [];
  if (n <= 6) out.push({ kind: n === 2 ? "diag" : "zig", c: n, r: 1 });
  for (let r = 2; r <= 6; r++) {
    const c = Math.ceil(n / r);
    if (c < 2) continue;
    const last = n - (r - 1) * c;
    if (last < Math.ceil(c / 2)) continue;
    out.push({ kind: "snake", c, r });
  }
  return out;
}

export function solveRegionLayout(
  chapters: readonly { id: number; order?: number }[],
  vpCssW: number,
  vpCssH: number,
  dpr: number,
  seedStr = "qingsong-2026",
): RegionLayout {
  const safeW = Math.max(240, vpCssW);
  const safeH = Math.max(200, vpCssH);
  const safeDpr = dpr >= 1.5 ? 2 : 1;
  const n = Math.max(1, chapters.length);
  const canonicalStops = [4, 3, 2];

  interface Candidate {
    n: number;
    S: number;
    css: number;
    p: LayoutPattern;
    pattern: string;
    dx: number;
    dy: number;
    fw: number;
    fh: number;
    Rw: number;
    Rh: number;
    valid: boolean;
    pan: boolean;
    score: number;
  }

  let best: Candidate | null = null;

  for (const S of canonicalStops) {
    const css = S / CANONICAL_DPR;
    const Vw = CANONICAL_VP_W / (REGION_TILE * css);
    const Vh = CANONICAL_VP_H / (REGION_TILE * css);
    const dxMin = Math.max(DX_RANGE[0], Math.ceil(LABEL_DX_CSS / (REGION_TILE * css)));
    const dyMin = Math.max(DY_RANGE[0], Math.ceil(LABEL_DY_CSS / (REGION_TILE * css)));

    for (const p of patternsForCount(n)) {
      if (p.kind === "single") {
        const Rw = STAMP_W;
        const Rh = STAMP_H + LABEL_PAD;
        const fw = Rw / Vw;
        const fh = Rh / Vh;
        const score = (canonicalStops[0]! - S) * 0.15;
        const cand: Candidate = {
          n,
          S,
          css,
          p,
          pattern: "single 1x1",
          dx: 0,
          dy: 0,
          fw,
          fh,
          Rw,
          Rh,
          valid: true,
          pan: fw > 0.85 || fh > 0.85,
          score,
        };
        if (!best || cand.score < best.score) best = cand;
        continue;
      }

      const loop = p.r > 1 ? LOOP_PAD : 0;
      const tw = 0.7 * Vw - STAMP_W - loop;
      const th = 0.66 * Vh - STAMP_H - LABEL_PAD;
      const dx = Math.round(Math.min(DX_RANGE[1], Math.max(dxMin, tw / (p.c - 1))));
      let dy: number;
      let bw: number;
      let bh: number;
      if (p.r === 1) {
        dy = Math.round(
          Math.min(p.kind === "diag" ? 14 : AMP_RANGE[1], Math.max(AMP_RANGE[0], th)),
        );
        bw = (p.c - 1) * dx;
        bh = dy;
      } else {
        dy = Math.round(Math.min(DY_RANGE[1], Math.max(dyMin, th / (p.r - 1))));
        bw = (p.c - 1) * dx;
        bh = (p.r - 1) * dy;
      }
      const fw = (bw + STAMP_W + loop) / Vw;
      const fh = (bh + STAMP_H + LABEL_PAD) / Vh;
      const major = Math.max(fw, fh);
      const minor = Math.min(fw, fh);
      const fits = fw <= 0.82 && fh <= 0.82;
      const valid = fits && major >= 0.55 && minor >= 0.38;
      const score =
        (valid
          ? 0
          : 10 +
            Math.max(0, fw - 0.82) * 20 +
            Math.max(0, fh - 0.82) * 20 +
            Math.max(0, 0.55 - major) * 10) +
        Math.abs(major - 0.68) * 2 +
        (canonicalStops[0]! - S) * 0.15 +
        (p.r - 1) * 0.05;

      const cand: Candidate = {
        n,
        S,
        css,
        p,
        pattern: `${p.kind} ${p.c}x${p.r}`,
        dx,
        dy,
        fw,
        fh,
        Rw: bw + STAMP_W + loop,
        Rh: bh + STAMP_H + LABEL_PAD,
        valid,
        pan: !fits,
        score,
      };
      if (!best || cand.score < best.score) best = cand;
    }
  }

  const chosen = best!;
  const { p, dx, dy } = chosen;
  const stagger = p.kind === "snake" ? Math.min(2, Math.round(dx / 4)) : 0;
  const nodes: LayoutNode[] = [];

  for (let i = 0; i < n; i++) {
    const ch = chapters[i] ?? { id: i + 1, order: i + 1 };
    let tx = 0;
    let ty = 0;
    let row = 0;
    let col = i;
    if (p.kind === "single") {
      tx = 0;
      ty = 0;
      row = 0;
      col = 0;
    } else if (p.kind === "diag") {
      tx = i === 0 ? 0 : dx;
      ty = i === 0 ? dy : 0;
      row = i;
      col = i;
    } else if (p.kind === "zig") {
      tx = i * dx;
      ty = i % 2 === 1 ? 0 : dy;
      row = i % 2 === 1 ? 1 : 0;
      col = i;
    } else {
      row = Math.floor(i / p.c);
      const idxInRow = i % p.c;
      col = row % 2 === 0 ? idxInRow : p.c - 1 - idxInRow;
      const rowShift = row % 2 === 1 ? stagger : 0;
      tx = col * dx + rowShift;
      ty = (p.r - 1 - row) * dy;
    }
    nodes.push({
      index: i,
      chapterId: ch.id,
      order: ch.order ?? i + 1,
      x: tx,
      y: ty,
      baseX: tx,
      baseY: ty,
      row,
      col,
      dir: p.kind === "snake" && row % 2 === 1 ? -1 : 1,
    });
  }

  if (p.kind !== "single") {
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i]!;
      const jx = dx >= 12 ? (hashStr(`${nd.chapterId}:jx`) % 3) - 1 : 0;
      const jy = dy >= 10 ? (hashStr(`${nd.chapterId}:jy`) % 3) - 1 : 0;
      if (jx === 0 && jy === 0) continue;
      const nx = nd.baseX + jx;
      const ny = nd.baseY + jy;
      let ok = true;
      for (let j = 0; j < nodes.length; j++) {
        if (i === j) continue;
        const other = nodes[j]!;
        if (Math.abs(nx - other.x) < STAMP_W && Math.abs(ny - other.y) < STAMP_H) {
          ok = false;
          break;
        }
      }
      if (ok) {
        nd.x = nx;
        nd.y = ny;
      }
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const nd of nodes) {
    if (nd.x < minX) minX = nd.x;
    if (nd.x > maxX) maxX = nd.x;
    if (nd.y < minY) minY = nd.y;
    if (nd.y > maxY) maxY = nd.y;
  }

  const hasEastLoop = p.kind === "snake" && p.r >= 2;
  const hasWestLoop = p.kind === "snake" && p.r >= 3;
  const padL = Math.floor(STAMP_W / 2) + (hasWestLoop ? 2 : 0);
  const padR = Math.floor(STAMP_W / 2) + 1 + (hasEastLoop ? 2 : 0);
  const padT = Math.floor(STAMP_H / 2) + LABEL_PAD;
  const padB = Math.floor(STAMP_H / 2) + 1;

  const x0 = minX - padL;
  const x1 = maxX + padR;
  const y0 = minY - padT;
  const y1 = maxY + padB;
  const R: TileBox = {
    x0,
    x1,
    y0,
    y1,
    w: x1 - x0,
    h: y1 - y0,
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
  };

  let emptyCorner: EmptyCorner | null = null;
  if (p.kind === "snake") {
    const lastCount = n - (p.r - 1) * p.c;
    if (lastCount > 0 && lastCount < p.c) {
      const lastRow = p.r - 1;
      const side: "nw" | "ne" = lastRow % 2 === 1 ? "nw" : "ne";
      emptyCorner = {
        side,
        x: side === "nw" ? R.x0 + 5 : R.x1 - 6,
        y: R.y0 + 5,
      };
    }
  }

  const seedHash = hashStr(seedStr);
  const prelimRoute = buildRouteGeometry({ nodes, p });
  const marketNode = placeMarketNode({ nodes, R, emptyCorner }, prelimRoute);
  const RWithMarket = marketNode ? unionTileBox(R, getMarketTileBox(marketNode)) : R;

  const nodeCentroid = { x: RWithMarket.cx, y: RWithMarket.cy };
  const liveS = pickRegionDefaultStop(RWithMarket, safeW, safeH, safeDpr);
  const liveCss = liveS / safeDpr;
  const actualVw = safeW / (REGION_TILE * liveCss);
  const actualVh = safeH / (REGION_TILE * liveCss);
  const actualFw = RWithMarket.w / actualVw;
  const actualFh = RWithMarket.h / actualVh;

  return {
    ...chosen,
    S: liveS,
    css: liveCss,
    fw: actualFw,
    fh: actualFh,
    actualFw,
    actualFh,
    pan: actualFw > 0.84 || actualFh > 0.84,
    nodes,
    R,
    marketNode,
    RWithMarket,
    emptyCorner,
    nodeCentroid,
    seedHash,
  };
}

export function getMarketTileBox(pt: Pick<TilePoint, "x" | "y">): TileBox {
  const x0 = pt.x - MARKET_HALF_W;
  const x1 = pt.x + MARKET_HALF_W + 1;
  const y0 = pt.y - MARKET_HALF_H - LABEL_PAD;
  const y1 = pt.y + MARKET_HALF_H + 1;
  return {
    x0,
    x1,
    y0,
    y1,
    w: x1 - x0,
    h: y1 - y0,
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
  };
}

function unionTileBox(a: TileBox, b: TileBox): TileBox {
  const x0 = Math.min(a.x0, b.x0);
  const x1 = Math.max(a.x1, b.x1);
  const y0 = Math.min(a.y0, b.y0);
  const y1 = Math.max(a.y1, b.y1);
  return {
    x0,
    x1,
    y0,
    y1,
    w: x1 - x0,
    h: y1 - y0,
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
  };
}

function isValidMarketCandidate(
  mx: number,
  my: number,
  layout: Pick<RegionLayout, "nodes" | "R">,
  route: RegionRoute,
  checkViewport: boolean,
): boolean {
  const ex0 = mx - (MARKET_HALF_W + MARKET_EXCLUSION_PAD);
  const ex1 = mx + (MARKET_HALF_W + MARKET_EXCLUSION_PAD);
  const ey0 = my - (MARKET_HALF_H + MARKET_EXCLUSION_PAD);
  const ey1 = my + (MARKET_HALF_H + MARKET_EXCLUSION_PAD);

  // Hard constraint 1: Chebyshev distance >= 3 from routeTileSet ∪ shoulderTileSet
  // (equivalent to zero route/shoulder tiles inside the 15x13 exclusion zone).
  for (let ty = ey0; ty <= ey1; ty++) {
    for (let tx = ex0; tx <= ex1; tx++) {
      const key = `${tx},${ty}`;
      if (route.routeTileSet.has(key) || route.shoulderTileSet.has(key)) {
        return false;
      }
    }
  }

  // Hard constraint 2: No overlap with any chapter stamp (9x7 vs 11x9 occupancy box).
  const stampHalfW = Math.floor(STAMP_W / 2);
  const stampHalfH = Math.floor(STAMP_H / 2);
  for (const nd of layout.nodes) {
    if (
      Math.abs(mx - nd.x) <= MARKET_HALF_W + stampHalfW &&
      Math.abs(my - nd.y) <= MARKET_HALF_H + stampHalfH
    ) {
      return false;
    }
  }

  // Hard constraint 3: No overlap with steleTile.
  if (route.steleTile) {
    if (
      route.steleTile.x >= mx - MARKET_HALF_W - 1 &&
      route.steleTile.x <= mx + MARKET_HALF_W + 1 &&
      route.steleTile.y >= my - MARKET_HALF_H - 1 &&
      route.steleTile.y <= my + MARKET_HALF_H + 1
    ) {
      return false;
    }
  }

  // Hard constraint 4: Merged RWithMarket fits inside canonical viewport.
  if (checkViewport) {
    const merged = unionTileBox(layout.R, getMarketTileBox({ x: mx, y: my }));
    if (merged.w > CANONICAL_MAX_VW || merged.h > CANONICAL_MAX_VH) {
      return false;
    }
  }

  return true;
}

export function placeMarketNode(
  layout: Pick<RegionLayout, "nodes" | "R" | "emptyCorner">,
  route: RegionRoute,
): MarketNode | null {
  if (!layout.nodes.length) return null;
  const ch1 = layout.nodes[0]!;
  const { R, emptyCorner } = layout;

  // 1. Try emptyCorner center first when available
  if (emptyCorner) {
    if (isValidMarketCandidate(emptyCorner.x, emptyCorner.y, layout, route, true)) {
      return {
        x: emptyCorner.x,
        y: emptyCorner.y,
      };
    }
  }

  // 2. Try 8 compass directions outside R (3 tiles clearance from R's edges)
  const xW = R.x0 - MARKET_EDGE_GAP - MARKET_HALF_W;
  const xE = R.x1 - 1 + MARKET_EDGE_GAP + MARKET_HALF_W;
  const yN = R.y0 - MARKET_EDGE_GAP - MARKET_HALF_H;
  const yS = R.y1 - 1 + MARKET_EDGE_GAP + MARKET_HALF_H;
  const xMid = Math.round(R.cx);
  const yMid = Math.round(R.cy);

  interface MarketCandidate {
    x: number;
    y: number;
    dirPenalty: number;
  }

  const candidates: MarketCandidate[] = [
    { x: xW, y: yS, dirPenalty: 0 },
    { x: xE, y: yS, dirPenalty: 0.5 },
    { x: xMid, y: yS, dirPenalty: 1.8 },
    { x: xW, y: yMid, dirPenalty: 2.0 },
    { x: xE, y: yMid, dirPenalty: 2.6 },
    { x: xW, y: yN, dirPenalty: 4.0 },
    { x: xE, y: yN, dirPenalty: 4.5 },
    { x: xMid, y: yN, dirPenalty: 5.0 },
  ];

  // For wider chapter spans, also include south-edge SW/SE slots that keep total width compact
  if (R.w >= 18) {
    candidates.push(
      { x: R.x0 + MARKET_HALF_W, y: yS, dirPenalty: 0.2 },
      { x: R.x1 - 1 - MARKET_HALF_W, y: yS, dirPenalty: 0.7 },
    );
  }

  let best: { x: number; y: number; score: number } | null = null;
  for (const cand of candidates) {
    if (!isValidMarketCandidate(cand.x, cand.y, layout, route, true)) continue;
    const distCh1 = Math.hypot(cand.x - ch1.x, cand.y - ch1.y);
    const distPenalty = Math.abs(distCh1 - 16) * 0.18;
    const merged = unionTileBox(R, getMarketTileBox(cand));
    const stopAfter = pickRegionDefaultStop(merged, CANONICAL_VP_W, CANONICAL_VP_H, CANONICAL_DPR);
    const zoomPenalty = (4 - stopAfter) * 1.6;
    const score = cand.dirPenalty + distPenalty + zoomPenalty;
    if (!best || score < best.score) {
      best = { x: cand.x, y: cand.y, score };
    }
  }

  if (best) {
    return {
      x: best.x,
      y: best.y,
    };
  }

  // 3. Deterministic fallback: expand left by 14 tiles (left edge at R.x0 - 14)
  const fallbackX = R.x0 - MARKET_FALLBACK_LEFT_EXPAND + MARKET_HALF_W;
  const fallbackY = ch1.y;
  return {
    x: fallbackX,
    y: fallbackY,
  };
}

function buildSegmentTiles(
  a: LayoutNode,
  b: LayoutNode,
  layout: Pick<RegionLayout, "p">,
): TilePoint[] {
  const pts: TilePoint[] = [];
  const pushPt = (x: number, y: number) => {
    const last = pts[pts.length - 1];
    if (last && last.x === x && last.y === y) return;
    pts.push({ x, y });
  };
  const walkOcta = (x0: number, y0: number, x1: number, y1: number) => {
    let x = x0;
    let y = y0;
    pushPt(x, y);
    while (x !== x1 || y !== y1) {
      const dx = x1 - x;
      const dy = y1 - y;
      const sx = dx === 0 ? 0 : dx > 0 ? 1 : -1;
      const sy = dy === 0 ? 0 : dy > 0 ? 1 : -1;
      if (Math.abs(dx) === Math.abs(dy)) {
        x += sx;
        y += sy;
      } else if (Math.abs(dx) > Math.abs(dy)) {
        x += sx;
      } else {
        y += sy;
      }
      pushPt(x, y);
    }
  };

  const p = layout.p;
  if (p.kind === "snake" && a.row !== b.row) {
    const eastLoop = a.row % 2 === 0;
    const dir = eastLoop ? 1 : -1;
    const outerX = eastLoop ? Math.max(a.x, b.x) + 4 : Math.min(a.x, b.x) - 4;
    const chX = outerX - dir * 2;
    const dySign = b.y < a.y ? -1 : 1;
    const midY1 = a.y + dySign * 2;
    const midY2 = b.y - dySign * 2;
    walkOcta(a.x, a.y, chX, a.y);
    walkOcta(chX, a.y, outerX, midY1);
    walkOcta(outerX, midY1, outerX, midY2);
    walkOcta(outerX, midY2, chX, b.y);
    walkOcta(chX, b.y, b.x, b.y);
  } else if (p.kind === "diag" || p.kind === "zig") {
    const ady = Math.abs(b.y - a.y);
    const sx = b.x >= a.x ? 1 : -1;
    const lead = Math.max(1, Math.floor((Math.abs(b.x - a.x) - ady) / 2));
    const m1x = a.x + sx * lead;
    const m2x = m1x + sx * ady;
    walkOcta(a.x, a.y, m1x, a.y);
    walkOcta(m1x, a.y, m2x, b.y);
    walkOcta(m2x, b.y, b.x, b.y);
  } else {
    const dy = b.y - a.y;
    if (dy === 0) {
      walkOcta(a.x, a.y, b.x, b.y);
    } else {
      const sx = b.x >= a.x ? 1 : -1;
      const mid = Math.round((a.x + b.x) * 0.5);
      const ady = Math.abs(dy);
      const m1 = mid - sx * Math.floor(ady / 2);
      const m2 = m1 + sx * ady;
      walkOcta(a.x, a.y, m1, a.y);
      walkOcta(m1, a.y, m2, b.y);
      walkOcta(m2, b.y, b.x, b.y);
    }
  }
  return pts;
}

export function buildRouteGeometry(layout: Pick<RegionLayout, "nodes" | "p">): RegionRoute {
  const segments: RouteSegment[] = [];
  const routeTileSet = new Set<string>();
  const shoulderTileSet = new Set<string>();
  const { nodes } = layout;

  for (let i = 0; i < nodes.length - 1; i++) {
    const tiles = buildSegmentTiles(nodes[i]!, nodes[i + 1]!, layout);
    segments.push({ fromIdx: i, toIdx: i + 1, tiles });
    for (const pt of tiles) {
      routeTileSet.add(`${pt.x},${pt.y}`);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          shoulderTileSet.add(`${pt.x + ox},${pt.y + oy}`);
        }
      }
    }
  }

  const last = nodes[nodes.length - 1];
  const steleTile = last ? { x: last.x + (last.dir >= 0 ? 1 : -1) * 2, y: last.y + 1 } : null;
  return { segments, routeTileSet, shoulderTileSet, steleTile };
}

export function computeBakingBox(R: TileBox, vpDevW: number, vpDevH: number, dpr: number): TileBox {
  const smin = dpr >= 1.5 ? 4 : 2;
  const Vwmax = Math.ceil((Math.max(1, vpDevW) * 1.15) / (REGION_TILE * smin));
  const Vhmax = Math.ceil((Math.max(1, vpDevH) * 1.15) / (REGION_TILE * smin));
  const x0 = R.x0 - Math.ceil(Vwmax / 2) - 1;
  const x1 = R.x1 + Math.ceil(Vwmax / 2) + 1;
  const y0 = R.y0 - Math.ceil(Vhmax / 2) - 1;
  const y1 = R.y1 + Math.ceil(Vhmax / 2) + 1;
  return {
    x0,
    x1,
    y0,
    y1,
    w: x1 - x0,
    h: y1 - y0,
    cx: (x0 + x1) * 0.5,
    cy: (y0 + y1) * 0.5,
  };
}

export function getAllowedRegionStops(defaultS: number, dpr: number): number[] {
  const all = dpr >= 1.5 ? [4, 5, 6, 8] : [2, 3, 4];
  const idx = Math.max(0, all.indexOf(defaultS));
  const lo = Math.max(0, idx - 1);
  const hi = Math.min(all.length - 1, idx + 2);
  return all.slice(lo, hi + 1);
}

export function clampRegionCamera(
  cam: RegionCameraState,
  R: TileBox,
  B: TileBox,
  vpDevW: number,
  vpDevH: number,
): RegionCameraTransform {
  const s = cam.s;
  const Vw = vpDevW / s;
  const Vh = vpDevH / s;
  const minCx = Math.max(R.x0 * REGION_TILE, B.x0 * REGION_TILE + Vw * 0.5);
  const maxCx = Math.min(R.x1 * REGION_TILE, B.x1 * REGION_TILE - Vw * 0.5);
  const minCy = Math.max(R.y0 * REGION_TILE, B.y0 * REGION_TILE + Vh * 0.5);
  const maxCy = Math.min(R.y1 * REGION_TILE, B.y1 * REGION_TILE - Vh * 0.5);

  if (minCx <= maxCx) cam.cx = Math.max(minCx, Math.min(maxCx, cam.cx));
  else cam.cx = (B.x0 + B.x1) * 0.5 * REGION_TILE;

  if (minCy <= maxCy) cam.cy = Math.max(minCy, Math.min(maxCy, cam.cy));
  else cam.cy = (B.y0 + B.y1) * 0.5 * REGION_TILE;

  const ox = Math.round(vpDevW * 0.5 - (cam.cx - B.x0 * REGION_TILE) * s);
  const oy = Math.round(vpDevH * 0.5 - (cam.cy - B.y0 * REGION_TILE) * s);
  const drawW = B.w * REGION_TILE * s;
  const drawH = B.h * REGION_TILE * s;
  const invariantOk = ox <= 0 && oy <= 0 && ox + drawW >= vpDevW && oy + drawH >= vpDevH;

  return {
    ox,
    oy,
    drawW,
    drawH,
    invariantOk,
    margins: {
      left: Number((-ox / (REGION_TILE * s)).toFixed(1)),
      top: Number((-oy / (REGION_TILE * s)).toFixed(1)),
      right: Number(((ox + drawW - vpDevW) / (REGION_TILE * s)).toFixed(1)),
      bottom: Number(((oy + drawH - vpDevH) / (REGION_TILE * s)).toFixed(1)),
    },
  };
}
