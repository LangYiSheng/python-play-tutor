import { compareSeverity } from "./star-map-encoding";

export interface TreemapInput {
  id: number;
  clusterId: number;
  clusterOrder: number;
  clusterLabel: string;
  size: number;
  unresolved: number;
  severity: number[];
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TreemapTile {
  id: number;
  clusterId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  weight: number;
  severity: number[];
}

export interface TreemapCluster {
  id: number;
  order: number;
  label: string;
  count: number;
  unresolvedSum: number;
  x: number;
  y: number;
  w: number;
  h: number;
  headerH: number;
  innerRect: Rect;
}

export interface TreemapLayout {
  width: number;
  height: number;
  clusters: TreemapCluster[];
  tiles: TreemapTile[];
}

export const CHAPTER_HEADER_H = 26;
export const CHAPTER_GAP = 6;
export const TILE_GAP = 3;
const OUTER_PAD = 6;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function quantizeTreemapWidth(rawWidth: number): number {
  const safe = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 640;
  const clamped = Math.max(300, Math.min(1200, safe));
  return Math.max(300, Math.floor(clamped / 40) * 40);
}

export function computeTreemapHeight(
  tileCount: number,
  clusterCount: number,
  width: number,
): number {
  if (tileCount <= 0) return 220;
  if (tileCount === 1) return 200;
  const narrowBoost = width < 480 ? 60 : 0;
  if (tileCount <= 4) return Math.min(270, Math.max(220, Math.round(width * 0.4))) + narrowBoost;
  if (tileCount <= 10) return Math.min(340, Math.max(270, Math.round(width * 0.48))) + narrowBoost;
  if (tileCount <= 24) {
    // Keep landscape aspect (~1.85:1) so 3-4 chapter blocks avoid narrow vertical strips
    return Math.min(380, Math.max(300, Math.round(width * 0.54))) + narrowBoost;
  }
  if (tileCount <= 60) {
    return Math.min(520, Math.max(380, Math.round(width * 0.65) + clusterCount * 8)) + narrowBoost;
  }
  return Math.min(620, 500 + Math.round((tileCount - 60) * 1.6)) + narrowBoost;
}

interface WeightedItem<T> {
  payload: T;
  weight: number;
}

interface PlacedItem<T> extends Rect {
  payload: T;
}

function worstAspectRatio(rowAreas: number[], shortSide: number): number {
  if (rowAreas.length === 0 || shortSide <= 0) return Infinity;
  let sum = 0;
  let minA = Infinity;
  let maxA = 0;
  for (const a of rowAreas) {
    sum += a;
    if (a < minA) minA = a;
    if (a > maxA) maxA = a;
  }
  if (minA <= 0 || sum <= 0) return Infinity;
  const s2 = shortSide * shortSide;
  const sum2 = sum * sum;
  return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
}

/**
 * Bruls-Huizing-van Wijk Squarified Treemap layout.
 * Strictly preserves input order (caller sorts deterministically) and bounds all
 * output rectangles inside `bounds`.
 */
export function squarify<T>(items: WeightedItem<T>[], bounds: Rect): PlacedItem<T>[] {
  if (items.length === 0 || bounds.w <= 0 || bounds.h <= 0) return [];
  const totalWeight = items.reduce((acc, it) => acc + Math.max(0.001, it.weight), 0);
  if (totalWeight <= 0) return [];

  const totalArea = bounds.w * bounds.h;
  const scaled = items.map((it) => ({
    payload: it.payload,
    area: (Math.max(0.001, it.weight) / totalWeight) * totalArea,
  }));

  const placed: PlacedItem<T>[] = [];
  let rx = bounds.x;
  let ry = bounds.y;
  let rw = bounds.w;
  let rh = bounds.h;
  let idx = 0;

  while (idx < scaled.length && rw > 0.01 && rh > 0.01) {
    const horizontalStrip = rw >= rh;
    const shortSide = Math.min(rw, rh);
    const row: typeof scaled = [scaled[idx]];
    const rowAreas: number[] = [scaled[idx].area];
    let bestWorst = worstAspectRatio(rowAreas, shortSide);
    idx += 1;

    while (idx < scaled.length) {
      const next = scaled[idx];
      const trialAreas = [...rowAreas, next.area];
      const trialWorst = worstAspectRatio(trialAreas, shortSide);
      if (trialWorst <= bestWorst + 1e-6) {
        row.push(next);
        rowAreas.push(next.area);
        bestWorst = trialWorst;
        idx += 1;
      } else {
        break;
      }
    }

    const rowAreaSum = rowAreas.reduce((a, b) => a + b, 0);
    if (horizontalStrip) {
      const stripW = idx >= scaled.length ? rw : Math.min(rw, rowAreaSum / Math.max(0.01, rh));
      let curY = ry;
      for (let i = 0; i < row.length; i += 1) {
        const isLast = i === row.length - 1;
        const itemH = isLast
          ? Math.max(0, ry + rh - curY)
          : Math.min(Math.max(0, ry + rh - curY), row[i].area / Math.max(0.01, stripW));
        placed.push({
          payload: row[i].payload,
          x: rx,
          y: curY,
          w: stripW,
          h: itemH,
        });
        curY += itemH;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      const stripH = idx >= scaled.length ? rh : Math.min(rh, rowAreaSum / Math.max(0.01, rw));
      let curX = rx;
      for (let i = 0; i < row.length; i += 1) {
        const isLast = i === row.length - 1;
        const itemW = isLast
          ? Math.max(0, rx + rw - curX)
          : Math.min(Math.max(0, rx + rw - curX), row[i].area / Math.max(0.01, stripH));
        placed.push({
          payload: row[i].payload,
          x: curX,
          y: ry,
          w: itemW,
          h: stripH,
        });
        curX += itemW;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  }

  return placed;
}

export function layoutTreemap(
  inputs: readonly TreemapInput[],
  targetWidth: number,
): TreemapLayout {
  const width = quantizeTreemapWidth(targetWidth);
  if (inputs.length === 0) {
    return { width, height: 220, clusters: [], tiles: [] };
  }

  const byCluster = new Map<number, TreemapInput[]>();
  for (const item of inputs) {
    const list = byCluster.get(item.clusterId);
    if (list) list.push(item);
    else byCluster.set(item.clusterId, [item]);
  }

  const clusterGroups = [...byCluster.entries()].map(([clusterId, items]) => {
    const sortedItems = [...items].sort((a, b) => {
      const weightDiff = Math.max(1.2, b.size) - Math.max(1.2, a.size);
      if (Math.abs(weightDiff) > 1e-6) return weightDiff;
      const sevCmp = compareSeverity(a.severity, b.severity);
      if (sevCmp !== 0) return sevCmp;
      return a.id - b.id;
    });
    const order = Math.min(...sortedItems.map((it) => it.clusterOrder));
    const label = sortedItems[0]?.clusterLabel ?? `章节 ${clusterId}`;
    const unresolvedSum = sortedItems.reduce((sum, it) => sum + Math.max(0, it.unresolved), 0);
    const totalWeight = sortedItems.reduce((sum, it) => sum + Math.max(1.2, it.size), 0);
    return {
      id: clusterId,
      order,
      label,
      items: sortedItems,
      unresolvedSum,
      // Weight combines inner tile mass plus small chapter header baseline so small chapters stay readable
      chapterWeight: totalWeight + 1.5,
    };
  });

  // Sort chapters deterministically by weight desc, then course chapter order asc, then id asc
  clusterGroups.sort((a, b) => {
    if (Math.abs(b.chapterWeight - a.chapterWeight) > 1e-6) {
      return b.chapterWeight - a.chapterWeight;
    }
    if (a.order !== b.order) return a.order - b.order;
    return a.id - b.id;
  });

  const height = computeTreemapHeight(inputs.length, clusterGroups.length, width);
  const outerBounds: Rect = {
    x: OUTER_PAD,
    y: OUTER_PAD,
    w: Math.max(40, width - OUTER_PAD * 2),
    h: Math.max(40, height - OUTER_PAD * 2),
  };

  const placedChapters = squarify(
    clusterGroups.map((g) => ({ payload: g, weight: g.chapterWeight })),
    outerBounds,
  );

  const clusters: TreemapCluster[] = [];
  const tiles: TreemapTile[] = [];
  const halfChGap = CHAPTER_GAP / 2;
  const halfTileGap = TILE_GAP / 2;

  for (const chRect of placedChapters) {
    const grp = chRect.payload;
    const bx = round2(chRect.x + halfChGap);
    const by = round2(chRect.y + halfChGap);
    const bw = round2(Math.max(4, chRect.w - CHAPTER_GAP));
    const bh = round2(Math.max(4, chRect.h - CHAPTER_GAP));
    const headerH = bh >= 52 ? CHAPTER_HEADER_H : Math.min(CHAPTER_HEADER_H, Math.max(16, Math.floor(bh * 0.35)));
    const innerPad = bw >= 40 ? 4 : 2;
    const innerRect: Rect = {
      x: round2(bx + innerPad),
      y: round2(by + headerH + 2),
      w: round2(Math.max(2, bw - innerPad * 2)),
      h: round2(Math.max(2, bh - headerH - innerPad - 2)),
    };

    clusters.push({
      id: grp.id,
      order: grp.order,
      label: grp.label,
      count: grp.items.length,
      unresolvedSum: grp.unresolvedSum,
      x: bx,
      y: by,
      w: bw,
      h: bh,
      headerH,
      innerRect,
    });

    const placedTiles = squarify(
      grp.items.map((it) => ({ payload: it, weight: Math.max(1.2, it.size) })),
      innerRect,
    );

    for (const tr of placedTiles) {
      const it = tr.payload;
      const insetX = tr.w > TILE_GAP + 4 ? halfTileGap : 0.5;
      const insetY = tr.h > TILE_GAP + 4 ? halfTileGap : 0.5;
      const tx = round2(tr.x + insetX);
      const ty = round2(tr.y + insetY);
      const tw = round2(Math.max(1, tr.w - insetX * 2));
      const th = round2(Math.max(1, tr.h - insetY * 2));
      tiles.push({
        id: it.id,
        clusterId: grp.id,
        x: tx,
        y: ty,
        w: tw,
        h: th,
        cx: round2(tx + tw / 2),
        cy: round2(ty + th / 2),
        weight: Math.max(1.2, it.size),
        severity: it.severity,
      });
    }
  }

  return { width, height, clusters, tiles };
}
