/**
 * Road-weighted 8-direction A* pathfinder for the outdoor town hub.
 *
 * Prefers formal stone plazas and cobblestone lanes over open grass, blocks
 * diagonal corner-cutting across solid tiles, and snaps blocked clicks to the
 * nearest walkable tile.
 */
import type { Tile } from "../pathfinding";

const TERRAIN_COST: Record<number, number> = {
  2: 0.9, // Formal ashlar plaza / civic boulevard
  1: 0.98, // Cobblestone streets & loops
  4: 1.0, // Walkable wooden bridges & lakeside pier
  3: 1.15, // Dirt / sand trails
  0: 1.68, // Open meadow grass
};

const DIRS: readonly [number, number, number][] = [
  [0, -1, 1.0],
  [1, 0, 1.0],
  [0, 1, 1.0],
  [-1, 0, 1.0],
  [1, -1, Math.SQRT2],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

interface HeapNode {
  idx: number;
  x: number;
  y: number;
  f: number;
}

class MinHeap {
  private items: HeapNode[] = [];

  push(node: HeapNode) {
    this.items.push(node);
    this.up(this.items.length - 1);
  }

  pop(): HeapNode | null {
    if (!this.items.length) return null;
    const top = this.items[0]!;
    const last = this.items.pop()!;
    if (this.items.length) {
      this.items[0] = last;
      this.down(0);
    }
    return top;
  }

  get size() {
    return this.items.length;
  }

  private up(index: number) {
    let i = index;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p]!.f <= this.items[i]!.f) break;
      const tmp = this.items[p]!;
      this.items[p] = this.items[i]!;
      this.items[i] = tmp;
      i = p;
    }
  }

  private down(index: number) {
    let i = index;
    const n = this.items.length;
    for (;;) {
      let best = i;
      const l = i * 2 + 1;
      const r = l + 1;
      if (l < n && this.items[l]!.f < this.items[best]!.f) best = l;
      if (r < n && this.items[r]!.f < this.items[best]!.f) best = r;
      if (best === i) break;
      const tmp = this.items[best]!;
      this.items[best] = this.items[i]!;
      this.items[i] = tmp;
      i = best;
    }
  }
}

export function isTileWalkable(
  tx: number,
  ty: number,
  width: number,
  height: number,
  navGrid: readonly number[],
): boolean {
  if (tx < 0 || ty < 0 || tx >= width || ty >= height) return false;
  return navGrid[ty * width + tx] !== 9;
}

export function nearestWalkableTile(
  tx: number,
  ty: number,
  width: number,
  height: number,
  navGrid: readonly number[],
  maxRadius = 4,
): Tile | null {
  const cx = Math.max(0, Math.min(width - 1, tx));
  const cy = Math.max(0, Math.min(height - 1, ty));
  if (isTileWalkable(cx, cy, width, height, navGrid)) return { x: cx, y: cy };
  let best: Tile | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let r = 1; r <= maxRadius; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (!isTileWalkable(nx, ny, width, height, navGrid)) continue;
        const cell = navGrid[ny * width + nx];
        const terrainBias = cell === 1 || cell === 2 || cell === 4 ? -0.35 : 0;
        const d = Math.hypot(dx, dy) + terrainBias;
        if (d < bestDist) {
          bestDist = d;
          best = { x: nx, y: ny };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

export function findRoadWeightedPath(
  start: Tile,
  goal: Tile,
  width: number,
  height: number,
  navGrid: readonly number[],
): Tile[] {
  if (!isTileWalkable(goal.x, goal.y, width, height, navGrid)) return [];
  if (start.x === goal.x && start.y === goal.y) return [];

  const total = width * height;
  const gScore = new Float32Array(total).fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = start.y * width + start.x;
  const goalIdx = goal.y * width + goal.x;

  const heuristic = (x: number, y: number) => {
    const dx = Math.abs(x - goal.x);
    const dy = Math.abs(y - goal.y);
    return (Math.min(dx, dy) * Math.SQRT2 + Math.abs(dx - dy)) * 0.9;
  };

  gScore[startIdx] = 0;
  const heap = new MinHeap();
  heap.push({ idx: startIdx, x: start.x, y: start.y, f: heuristic(start.x, start.y) });

  while (heap.size > 0) {
    const cur = heap.pop()!;
    if (cur.idx === goalIdx) {
      const path: Tile[] = [];
      let k = goalIdx;
      while (k !== -1 && k !== startIdx) {
        path.push({ x: k % width, y: Math.floor(k / width) });
        k = cameFrom[k]!;
      }
      path.reverse();
      return path;
    }
    if (closed[cur.idx]) continue;
    closed[cur.idx] = 1;

    for (let i = 0; i < DIRS.length; i += 1) {
      const [dx, dy, baseStep] = DIRS[i]!;
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!isTileWalkable(nx, ny, width, height, navGrid)) continue;
      if (dx !== 0 && dy !== 0) {
        if (
          !isTileWalkable(cur.x + dx, cur.y, width, height, navGrid) ||
          !isTileWalkable(cur.x, cur.y + dy, width, height, navGrid)
        ) {
          continue;
        }
      }
      const nIdx = ny * width + nx;
      if (closed[nIdx]) continue;
      const cellKind = navGrid[nIdx]!;
      const weight = TERRAIN_COST[cellKind] ?? 1.5;
      const prevIdx = cameFrom[cur.idx]!;
      let turnPenalty = 0;
      if (prevIdx !== -1) {
        const px = prevIdx % width;
        const py = Math.floor(prevIdx / width);
        if (cur.x - px !== dx || cur.y - py !== dy) turnPenalty = 0.03;
      }
      const tentativeG = gScore[cur.idx]! + baseStep * weight + turnPenalty;
      if (tentativeG < gScore[nIdx]!) {
        cameFrom[nIdx] = cur.idx;
        gScore[nIdx] = tentativeG;
        heap.push({ idx: nIdx, x: nx, y: ny, f: tentativeG + heuristic(nx, ny) });
      }
    }
  }
  return [];
}
