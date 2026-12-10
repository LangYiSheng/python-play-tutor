/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */
// @ts-nocheck
/**
 * pathfinding.js — 道路加权 8 方向 A* 寻路与网格连通工具（浏览器与 Node 校验脚本同构复用）
 */

const TERRAIN_COST = {
  2: 0.88, // 石板广场 / 主轴大道
  1: 0.96, // 铺装石板路
  4: 0.98, // 木栈桥 / 石桥
  3: 1.16, // 泥地 / 田埂
  0: 1.72, // 草地（可通行，长距离自动优先走道路）
};

const DIRS = [
  [0, -1, 1.0],
  [1, 0, 1.0],
  [0, 1, 1.0],
  [-1, 0, 1.0],
  [1, -1, Math.SQRT2],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

class MinHeap {
  constructor() {
    this.items = [];
  }
  push(node) {
    this.items.push(node);
    this._up(this.items.length - 1);
  }
  pop() {
    if (!this.items.length) return null;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length) {
      this.items[0] = last;
      this._down(0);
    }
    return top;
  }
  get size() {
    return this.items.length;
  }
  _up(i) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.items[p].f <= this.items[i].f) break;
      [this.items[p], this.items[i]] = [this.items[i], this.items[p]];
      i = p;
    }
  }
  _down(i) {
    const n = this.items.length;
    while (i < n) {
      let best = i;
      const l = i * 2 + 1;
      const r = l + 1;
      if (l < n && this.items[l].f < this.items[best].f) best = l;
      if (r < n && this.items[r].f < this.items[best].f) best = r;
      if (best === i) break;
      [this.items[best], this.items[i]] = [this.items[i], this.items[best]];
      i = best;
    }
  }
}

export function isTileWalkable(tx, ty, width, height, navGrid) {
  if (tx < 0 || ty < 0 || tx >= width || ty >= height) return false;
  return navGrid[ty * width + tx] !== 9;
}

export function nearestWalkableTile(tx, ty, width, height, navGrid, maxRadius = 5) {
  const cx = Math.max(0, Math.min(width - 1, tx));
  const cy = Math.max(0, Math.min(height - 1, ty));
  if (isTileWalkable(cx, cy, width, height, navGrid)) return { x: cx, y: cy };
  let best = null;
  let bestDist = Infinity;
  for (let r = 1; r <= maxRadius; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (!isTileWalkable(nx, ny, width, height, navGrid)) continue;
        const nav = navGrid[ny * width + nx];
        const terrainBias = nav === 1 || nav === 2 || nav === 4 ? -0.35 : 0;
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

export function findRoadWeightedPath(start, goal, width, height, navGrid) {
  if (!isTileWalkable(goal.x, goal.y, width, height, navGrid)) return [];
  if (start.x === goal.x && start.y === goal.y) return [];

  const total = width * height;
  const gScore = new Float32Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = start.y * width + start.x;
  const goalIdx = goal.y * width + goal.x;

  const heuristic = (x, y) => {
    const dx = Math.abs(x - goal.x);
    const dy = Math.abs(y - goal.y);
    return (Math.min(dx, dy) * Math.SQRT2 + Math.abs(dx - dy)) * 0.88;
  };

  gScore[startIdx] = 0;
  const heap = new MinHeap();
  heap.push({ idx: startIdx, x: start.x, y: start.y, f: heuristic(start.x, start.y) });

  while (heap.size > 0) {
    const cur = heap.pop();
    if (cur.idx === goalIdx) {
      const path = [];
      let k = goalIdx;
      while (k !== -1 && k !== startIdx) {
        path.push({ x: k % width, y: Math.floor(k / width) });
        k = cameFrom[k];
      }
      path.reverse();
      return path;
    }
    if (closed[cur.idx]) continue;
    closed[cur.idx] = 1;

    for (let i = 0; i < DIRS.length; i += 1) {
      const [dx, dy, baseStep] = DIRS[i];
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
      const cellKind = navGrid[nIdx];
      const weight = TERRAIN_COST[cellKind] ?? 1.5;
      const prevIdx = cameFrom[cur.idx];
      let turnPenalty = 0;
      if (prevIdx !== -1) {
        const px = prevIdx % width;
        const py = Math.floor(prevIdx / width);
        if (cur.x - px !== dx || cur.y - py !== dy) turnPenalty = 0.03;
      }
      const tentativeG = gScore[cur.idx] + baseStep * weight + turnPenalty;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = cur.idx;
        gScore[nIdx] = tentativeG;
        heap.push({ idx: nIdx, x: nx, y: ny, f: tentativeG + heuristic(nx, ny) });
      }
    }
  }
  return [];
}
