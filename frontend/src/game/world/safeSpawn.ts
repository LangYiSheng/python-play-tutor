/**
 * Pure historical-save coordinate recovery for town map upgrades.
 *
 * When a learner loads an older save or checkpoint whose (tile_x, tile_y) now
 * falls out of bounds, on a solid collider, or inside an isolated pocket
 * disconnected from the main road network, silently snap to the nearest
 * reachable walkable tile (preferring paved stone lanes/plazas) with zero data
 * loss and zero modal interruption.
 */
import type { Player } from "../../shared/types";
import type { Tile } from "../pathfinding";

export interface SafeTileResult {
  tileX: number;
  tileY: number;
  adjusted: boolean;
}

export interface SafeTileInput {
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  anchorSpawn: Tile;
  blocked: (x: number, y: number) => boolean;
  navGrid?: readonly number[];
}

export function reachableFromAnchor(
  anchor: Tile,
  width: number,
  height: number,
  blocked: (x: number, y: number) => boolean,
): Set<number> {
  const visited = new Set<number>();
  if (
    anchor.x < 0 ||
    anchor.y < 0 ||
    anchor.x >= width ||
    anchor.y >= height ||
    blocked(anchor.x, anchor.y)
  ) {
    return visited;
  }
  const startKey = anchor.y * width + anchor.x;
  visited.add(startKey);
  const queue: Tile[] = [{ x: anchor.x, y: anchor.y }];
  for (let i = 0; i < queue.length; i += 1) {
    const cur = queue[i]!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const key = ny * width + nx;
      if (visited.has(key) || blocked(nx, ny)) continue;
      visited.add(key);
      queue.push({ x: nx, y: ny });
    }
  }
  return visited;
}

function isPavedCell(navGrid: readonly number[] | undefined, idx: number): boolean {
  if (!navGrid) return false;
  const kind = navGrid[idx];
  return kind === 1 || kind === 2 || kind === 4;
}

/**
 * Validate (tileX, tileY) against map bounds, solidity, and 4-way connectivity
 * to `anchorSpawn`. If invalid or isolated, return the nearest reachable tile
 * with a gentle preference for paved stone roads/plazas.
 */
export function findSafeTownTile(input: SafeTileInput): SafeTileResult {
  const { tileX, tileY, width, height, anchorSpawn, blocked, navGrid } = input;
  const reachable = reachableFromAnchor(anchorSpawn, width, height, blocked);

  const inBounds =
    Number.isInteger(tileX) &&
    Number.isInteger(tileY) &&
    tileX >= 0 &&
    tileY >= 0 &&
    tileX < width &&
    tileY < height;

  if (inBounds && !blocked(tileX, tileY) && reachable.has(tileY * width + tileX)) {
    return { tileX, tileY, adjusted: false };
  }

  if (!reachable.size) {
    return {
      tileX: Math.max(0, Math.min(width - 1, Math.round(anchorSpawn.x))),
      tileY: Math.max(0, Math.min(height - 1, Math.round(anchorSpawn.y))),
      adjusted: true,
    };
  }

  const cx = Number.isFinite(tileX) ? Math.max(0, Math.min(width - 1, tileX)) : anchorSpawn.x;
  const cy = Number.isFinite(tileY) ? Math.max(0, Math.min(height - 1, tileY)) : anchorSpawn.y;

  let bestX = anchorSpawn.x;
  let bestY = anchorSpawn.y;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestEuclid = Number.POSITIVE_INFINITY;

  for (const key of reachable) {
    const x = key % width;
    const y = Math.floor(key / width);
    const euclid = Math.hypot(x - cx, y - cy);
    // Prefer paved stone roads/plazas when candidates are comparably close.
    const pavedBias = isPavedCell(navGrid, key) ? -0.45 : 0;
    const score = euclid + pavedBias;
    if (
      score < bestScore - 1e-6 ||
      (Math.abs(score - bestScore) <= 1e-6 &&
        (euclid < bestEuclid - 1e-6 ||
          (Math.abs(euclid - bestEuclid) <= 1e-6 && (y < bestY || (y === bestY && x < bestX)))))
    ) {
      bestScore = score;
      bestEuclid = euclid;
      bestX = x;
      bestY = y;
    }
  }

  return { tileX: bestX, tileY: bestY, adjusted: true };
}

export function resolveSafeSpawn(
  player: Player,
  width: number,
  height: number,
  anchorSpawn: Tile,
  blocked: (x: number, y: number) => boolean,
  navGrid?: readonly number[],
): { player: Player; adjusted: boolean } {
  const resolved = findSafeTownTile({
    tileX: player.tile_x,
    tileY: player.tile_y,
    width,
    height,
    anchorSpawn,
    blocked,
    navGrid,
  });
  if (!resolved.adjusted) return { player, adjusted: false };
  return {
    player: {
      ...player,
      tile_x: resolved.tileX,
      tile_y: resolved.tileY,
    },
    adjusted: true,
  };
}
