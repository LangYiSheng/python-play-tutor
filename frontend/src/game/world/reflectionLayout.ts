import type { TownBox, TownMeta, TownWaterAnimCell } from "./townMeta";

export interface SurfacePatch extends TownBox {
  /** Atlas origin. World coordinates stay unchanged while packing. */
  u: number;
  v: number;
  cells: TownWaterAnimCell[];
}

const TILE = 16;
export const WAVE_PAD = 2;

function waterPatches(meta: TownMeta): SurfacePatch[] {
  const patches: SurfacePatch[] = [];
  const cells = [...meta.waterAnimCells].sort((a, b) => a.y - b.y || a.x - b.x);
  // Pack contiguous runs instead of allocating a transparent texture the size of the town.
  for (const cell of cells) {
    if (cell.x < 0 || cell.x >= meta.width || cell.y < 0 || cell.y >= meta.height) continue;
    if (meta.bridges.some(b => cell.x >= b.x0 && cell.x <= b.x1 &&
        cell.y >= b.y0 && cell.y <= b.y1)) continue;
    const x = cell.x * TILE, y = cell.y * TILE;
    const last = patches.at(-1);
    if (last && last.y === y && last.x + last.w === x) {
      last.cells.push(cell);
      last.w += TILE;
    } else {
      patches.push({ x, y, w: TILE, h: TILE, cells: [cell], u: 0, v: 0 });
    }
  }
  return patches;
}

/** The eight blob bits run clockwise from north. Keep shore, inside corners and rail posts dry. */
export function waterMaskRects(cell: TownWaterAnimCell): TownBox[] {
  const x = cell.x * TILE, y = cell.y * TILE;
  if (cell.mask === 255) return [{ x, y, w: TILE, h: TILE }];
  const boxes: TownBox[] = [];
  for (const [dx, dy, horizontal, vertical, corner] of [
    [0, 0, 64, 1, 128], [8, 0, 4, 1, 2], [0, 8, 64, 16, 32], [8, 8, 4, 16, 8],
  ] as const) {
    const hasX = cell.mask & horizontal, hasY = cell.mask & vertical;
    if (!hasX || !hasY || !(cell.mask & corner)) continue;
    boxes.push({ x: x + dx, y: y + dy, w: 8, h: 8 });
  }
  return boxes;
}

export function bridgeBounds(meta: TownMeta) {
  return meta.bridges.map(b => {
    const vertical = b.orientation === "v" || b.style === "v";
    const top = vertical ? 2 : 10;
    return {
      x: b.x0 * TILE - 2, y: b.y0 * TILE - top,
      w: (b.x1 - b.x0 + 1) * TILE + 4, h: (b.y1 - b.y0 + 1) * TILE + top + 2,
    };
  });
}

export function reflectionLayout(meta: TownMeta) {
  const patches = waterPatches(meta);
  const width = Math.max(320, ...patches.map(p => p.w + 2 * WAVE_PAD + 2));
  const rowHeight = TILE + 2;
  let u = 0, v = 0;
  for (const patch of patches) {
    const stride = patch.w + 2 * WAVE_PAD + 2;
    if (u + stride > width) {
      v += rowHeight;
      u = 0;
    }
    patch.u = u + WAVE_PAD + 1;
    patch.v = v + 1;
    u += stride;
  }
  return { patches, width, height: patches.length ? v + rowHeight : 0 };
}
