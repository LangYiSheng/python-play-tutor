export type LabelDirection = "up" | "down" | "right" | "left" | "bl" | "br" | "center";

export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelPlacementInput {
  id: string;
  ax: number;
  ay: number;
  w: number;
  h: number;
  compactW?: number;
  compactH?: number;
  prio: number;
  prefOrder: readonly LabelDirection[];
  gap: number;
  topMargin?: number;
  canHide?: boolean;
}

export interface LabelPlacementOutput {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  compact: boolean;
}

export function rectsOverlap(a: LabelRect, b: LabelRect, pad = 3): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

export function placeLabelsGreedy(
  inputs: readonly LabelPlacementInput[],
  stageW: number,
  stageH: number,
  reservedRects: readonly LabelRect[] = [],
): { placements: Map<string, LabelPlacementOutput>; collisions: number; hiddenCount: number } {
  const sorted = [...inputs].sort((a, b) => b.prio - a.prio);
  const placed: LabelRect[] = [...reservedRects];
  const placements = new Map<string, LabelPlacementOutput>();
  let hiddenCount = 0;
  const margin = 6;
  const safeW = Math.max(120, stageW);
  const safeH = Math.max(120, stageH);

  for (const item of sorted) {
    const tryPlace = (w: number, h: number): LabelRect | null => {
      const halfW = w * 0.5;
      const halfH = h * 0.5;
      const gap = item.gap;
      const candidates: Record<LabelDirection, { x: number; y: number }> = {
        up: { x: item.ax - halfW, y: item.ay - gap - h },
        down: { x: item.ax - halfW, y: item.ay + gap },
        right: { x: item.ax + gap, y: item.ay - halfH },
        left: { x: item.ax - gap - w, y: item.ay - halfH },
        bl: { x: item.ax - w + 10, y: item.ay + gap },
        br: { x: item.ax - 10, y: item.ay + gap },
        center: { x: item.ax - halfW, y: item.ay - halfH },
      };
      const topMargin = item.topMargin ?? margin;
      for (const dir of item.prefOrder) {
        const c = candidates[dir];
        const x = Math.round(Math.max(margin, Math.min(safeW - margin - w, c.x)));
        const y = Math.round(Math.max(topMargin, Math.min(safeH - margin - h, c.y)));
        const rect: LabelRect = { x, y, w, h };
        if (placed.every((p) => !rectsOverlap(rect, p, 3))) {
          return rect;
        }
      }
      return null;
    };

    let compact = false;
    let rect = tryPlace(item.w, item.h);
    if (!rect && item.compactW && item.compactH) {
      rect = tryPlace(item.compactW, item.compactH);
      if (rect) compact = true;
    }

    if (rect) {
      placed.push(rect);
      placements.set(item.id, { id: item.id, x: rect.x, y: rect.y, visible: true, compact });
    } else if (item.canHide) {
      hiddenCount++;
      placements.set(item.id, { id: item.id, x: 0, y: 0, visible: false, compact: false });
    } else {
      const useW = item.compactW ?? item.w;
      const useH = item.compactH ?? item.h;
      let found: LabelRect | null = null;
      const offsets: readonly [number, number][] = [
        [0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1],
      ];
      for (let step = 12; step <= 132 && !found; step += 12) {
        const dxStep = Math.max(step, Math.round(useW * 0.55));
        const dyStep = step;
        for (const [ox, oy] of offsets) {
          const x = Math.round(
            Math.max(margin, Math.min(safeW - margin - useW, item.ax - useW * 0.5 + ox * dxStep)),
          );
          const y = Math.round(
            Math.max(margin, Math.min(safeH - margin - useH, item.ay - useH * 0.5 + oy * dyStep)),
          );
          const r: LabelRect = { x, y, w: useW, h: useH };
          if (placed.every((p) => !rectsOverlap(r, p, 2))) {
            found = r;
            break;
          }
        }
      }
      if (found) {
        placed.push(found);
        placements.set(item.id, {
          id: item.id,
          x: found.x,
          y: found.y,
          visible: true,
          compact: Boolean(item.compactW),
        });
      } else {
        hiddenCount++;
        placements.set(item.id, { id: item.id, x: 0, y: 0, visible: false, compact: false });
      }
    }
  }

  let collisions = 0;
  for (let i = reservedRects.length; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      if (rectsOverlap(placed[i]!, placed[j]!, 0)) collisions++;
    }
  }

  return { placements, collisions, hiddenCount };
}
