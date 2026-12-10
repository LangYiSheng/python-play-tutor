import { REGION_TILE } from "./layoutSolver";
import {
  BAYER4,
  CRYSTAL_3X6,
  EXCLAM_3X7,
  GLYPHS_7X7,
  STELE_6X8,
  TOWN_THEME_PALETTES,
  U32,
  WINDMILL_5X7,
  drawAscii,
  drawGoldenLBrackets,
  drawPixelSpriteOnCtx,
  fillRectPx,
  packHex,
  setPx,
} from "./palette";
import { TILE_ID } from "./tilesetC";
import type { TerrainFieldResult } from "./terrainField";
import type {
  LayoutNode,
  MapTarget,
  RegionCameraState,
  RegionChapterItem,
  RegionLayout,
  RegionRoute,
  TileBox,
  TilePoint,
} from "./types";

function drawRailSegment(
  buf: Uint32Array,
  pw: number,
  ph: number,
  B: { x0: number; y0: number },
  tiles: readonly TilePoint[],
  field: TerrainFieldResult,
  state: "passed" | "open" | "locked",
): void {
  const isDashedAll = state === "locked";
  const pxPts: { x: number; y: number; onWater: boolean }[] = [];

  for (let i = 0; i < tiles.length; i++) {
    const pt = tiles[i]!;
    const cx = (pt.x - B.x0) * REGION_TILE + 4;
    const cy = (pt.y - B.y0) * REGION_TILE + 4;
    const gx = pt.x - B.x0;
    const gy = pt.y - B.y0;
    const onWater =
      gx >= 0 &&
      gx < field.Bw &&
      gy >= 0 &&
      gy < field.Bh &&
      (field.grid[gy * field.Bw + gx] === TILE_ID.WATER ||
        field.grid[gy * field.Bw + gx] === TILE_ID.WATER_DEEP);

    if (i === 0) {
      pxPts.push({ x: cx, y: cy, onWater });
    } else {
      const prev = tiles[i - 1]!;
      const px0 = (prev.x - B.x0) * REGION_TILE + 4;
      const py0 = (prev.y - B.y0) * REGION_TILE + 4;
      const steps = Math.max(Math.abs(cx - px0), Math.abs(cy - py0));
      const dx = (cx - px0) / steps;
      const dy = (cy - py0) / steps;
      const prevWater = pxPts[pxPts.length - 1]?.onWater ?? false;
      for (let s = 1; s <= steps; s++) {
        pxPts.push({
          x: Math.round(px0 + dx * s),
          y: Math.round(py0 + dy * s),
          onWater: onWater || (s < steps / 2 && prevWater),
        });
      }
    }
  }

  if (!isDashedAll) {
    for (const p of pxPts) {
      fillRectPx(
        buf,
        pw,
        ph,
        p.x - 2,
        p.y - 2,
        5,
        5,
        p.onWater ? U32.bridgeRail : U32.railShoulder,
      );
    }
  }

  for (let i = 0; i < pxPts.length; i++) {
    const p = pxPts[i]!;
    if (isDashedAll) {
      if (((i >> 1) & 1) === 0) {
        fillRectPx(buf, pw, ph, p.x - 1, p.y - 1, 2, 2, U32.railLocked);
      }
    } else if (p.onWater) {
      fillRectPx(buf, pw, ph, p.x - 1, p.y - 1, 3, 3, U32.bridgeDeck);
    } else {
      fillRectPx(
        buf,
        pw,
        ph,
        p.x - 1,
        p.y - 1,
        3,
        3,
        state === "passed" ? U32.railPassed : U32.railOpen,
      );
    }
  }
}

function drawChamferedBox(
  buf: Uint32Array,
  pw: number,
  ph: number,
  cx: number,
  cy: number,
  size: number,
  fill: number,
  border: number,
): void {
  const half = (size - 1) >> 1;
  const x0 = cx - half;
  const y0 = cy - half;
  const x1 = x0 + size - 1;
  const y1 = y0 + size - 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const corner = (x === x0 || x === x1) && (y === y0 || y === y1);
      if (corner) continue;
      const onEdge =
        x === x0 ||
        x === x1 ||
        y === y0 ||
        y === y1 ||
        ((x === x0 + 1 || x === x1 - 1) && (y === y0 + 1 || y === y1 - 1));
      setPx(buf, pw, ph, x, y, onEdge ? border : fill);
    }
  }
}

function drawOctagonalBox(
  buf: Uint32Array,
  pw: number,
  ph: number,
  cx: number,
  cy: number,
  size: number,
  chamfer: number,
  fill: number,
  border: number,
): void {
  const half = (size - 1) >> 1;
  const maxSum = 2 * half - chamfer;
  for (let dy = -half; dy <= half; dy++) {
    const ady = Math.abs(dy);
    for (let dx = -half; dx <= half; dx++) {
      const adx = Math.abs(dx);
      const sum = adx + ady;
      if (sum > maxSum) continue;
      const onEdge = adx === half || ady === half || sum === maxSum;
      setPx(buf, pw, ph, cx + dx, cy + dy, onEdge ? border : fill);
    }
  }
}

function drawSmallCumulusCloud(
  buf: Uint32Array,
  pw: number,
  ph: number,
  cx: number,
  cy: number,
  dissolveStage = 0,
): void {
  if (dissolveStage >= 4) return;
  const thresh = dissolveStage * 4;
  const blocks: readonly [number, number, number, number][] = [
    [2, 1, 6, 1],
    [1, 2, 8, 2],
    [0, 3, 10, 2],
    [1, 5, 8, 1],
  ];
  const ox = cx - 20;
  const oy = cy - 24;
  for (const [bx, by, bw, bh] of blocks) {
    for (let y = by * 4; y < (by + bh) * 4; y++) {
      for (let x = bx * 4; x < (bx + bw) * 4; x++) {
        const px = ox + x;
        const py = oy + y;
        if (dissolveStage > 0) {
          const bv = BAYER4[((py & 3) << 2) | (px & 3)]!;
          if (bv < thresh) continue;
        }
        const col = y < 10 ? U32.cloudTop : y < 20 ? U32.cloudMid : U32.cloudBot;
        setPx(buf, pw, ph, px, py, col);
      }
    }
  }
}

export function bakeRegionStatusLayer(
  field: TerrainFieldResult,
  layout: RegionLayout,
  route: RegionRoute,
  chapters: readonly RegionChapterItem[],
  stateInfo: {
    currentChapterId: number | null;
    currentOrder: number;
    marketUnlocked?: boolean;
    inMarket?: boolean;
  },
  statusBuf: Uint32Array,
  overrideNodes?: readonly LayoutNode[],
): void {
  statusBuf.fill(0);
  const { B, Bw, Bh, stampProps } = field;
  const pw = Bw * REGION_TILE;
  const ph = Bh * REGION_TILE;
  const nodes = overrideNodes ?? layout.nodes;

  for (const prop of stampProps) {
    const px = (prop.tx - B.x0) * REGION_TILE + 2;
    const py = (prop.ty - B.y0) * REGION_TILE + 1;
    if (prop.kind === "crystal") {
      drawAscii(statusBuf, pw, ph, px, py, CRYSTAL_3X6, {
        h: U32.crysHi,
        m: U32.crysMid,
        d: U32.cyanMid,
        k: U32.cyanOut,
      });
    } else if (prop.kind === "windmill") {
      drawAscii(statusBuf, pw, ph, px, py, WINDMILL_5X7, {
        w: U32.paper,
        k: U32.ink,
        H: U32.bridgeDeck,
        W: U32.pedestal,
      });
    } else if (prop.kind === "starcrys") {
      fillRectPx(statusBuf, pw, ph, px, py, 2, 3, U32.crysHi);
      setPx(statusBuf, pw, ph, px + 1, py + 2, U32.cyanMid);
    }
  }

  if (route.steleTile) {
    const sx = (route.steleTile.x - B.x0) * REGION_TILE + 1;
    const sy = (route.steleTile.y - B.y0) * REGION_TILE;
    drawAscii(statusBuf, pw, ph, sx, sy, STELE_6X8, {
      k: U32.ink,
      H: U32.steleHi,
      d: U32.steleDk,
    });
  }

  for (const seg of route.segments) {
    const chTo = chapters[seg.toIdx];
    const segState: "passed" | "open" | "locked" = !chTo?.unlocked
      ? "locked"
      : chTo.order <= stateInfo.currentOrder
        ? "passed"
        : "open";
    drawRailSegment(statusBuf, pw, ph, B, seg.tiles, field, segState);
  }

  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i]!;
    const ch = chapters[i];
    if (!ch) continue;
    const cx = Math.round((nd.x - B.x0) * REGION_TILE + 4);
    const cy = Math.round((nd.y - B.y0) * REGION_TILE + 4);
    const isCurrent = !stateInfo.inMarket && ch.id === stateInfo.currentChapterId;

    if (!ch.unlocked) {
      drawSmallCumulusCloud(statusBuf, pw, ph, cx, cy, 0);
    }

    // Current chapter uses a clean warm-gold-rimmed larger pedestal (no cyan ring, no avatar)
    const pedSize = isCurrent ? 17 : 15;
    drawChamferedBox(
      statusBuf,
      pw,
      ph,
      cx,
      cy,
      pedSize,
      isCurrent ? U32.pedestalCurrent : U32.pedestal,
      isCurrent ? U32.goldDk : U32.pedestalOut,
    );

    const badgeSize = isCurrent ? 15 : 13;
    let fillCol: number = U32.lockBg;
    let outCol: number = U32.lockOut;
    let glyphKey: keyof typeof GLYPHS_7X7 = "lock";
    if (ch.unlocked) {
      const themeSpec = TOWN_THEME_PALETTES[ch.theme] ?? TOWN_THEME_PALETTES.spring_academy;
      fillCol = packHex(themeSpec.badgeColor);
      outCol = isCurrent ? U32.ink : U32.ink;
      glyphKey = ch.theme;
    }
    drawChamferedBox(statusBuf, pw, ph, cx, cy, badgeSize, fillCol, outCol);

    const glyph = GLYPHS_7X7[glyphKey] ?? GLYPHS_7X7.fixed_hub;
    drawAscii(statusBuf, pw, ph, cx - 3, cy - 3, glyph, { "#": U32.paper });

    if (ch.unlocked && ch.completed && !ch.pendingRetry) {
      const sx = cx + ((badgeSize >> 1) - 1);
      const sy = cy - ((badgeSize >> 1) + 1);
      fillRectPx(statusBuf, pw, ph, sx - 1, sy - 1, 5, 5, U32.ink);
      fillRectPx(statusBuf, pw, ph, sx, sy, 3, 3, U32.gold);
    }
  }

  // Detached market island node: 4px-chamfer 17px amber octagonal pedestal + 7x7 lantern glyph
  if (layout.marketNode) {
    const mn = layout.marketNode;
    const cx = Math.round((mn.x - B.x0) * REGION_TILE + 4);
    const cy = Math.round((mn.y - B.y0) * REGION_TILE + 4);
    const unlocked = Boolean(stateInfo.marketUnlocked);
    const isCurrent = Boolean(stateInfo.inMarket);

    if (!unlocked) {
      // Desaturated dim veil over the 9x7 chamfered island body
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.abs(dx) === 4 && Math.abs(dy) === 3) continue;
          const px = (mn.x + dx - B.x0) * REGION_TILE;
          const py = (mn.y + dy - B.y0) * REGION_TILE;
          fillRectPx(statusBuf, pw, ph, px, py, REGION_TILE, REGION_TILE, U32.marketLockedVeil);
        }
      }
      drawSmallCumulusCloud(statusBuf, pw, ph, cx, cy, 0);
    }

    drawOctagonalBox(
      statusBuf,
      pw,
      ph,
      cx,
      cy,
      17,
      4,
      isCurrent ? U32.pedestalCurrent : unlocked ? U32.marketPedFill : U32.pedestal,
      isCurrent ? U32.goldDk : unlocked ? U32.marketPedBorder : U32.lockOut,
    );

    drawOctagonalBox(
      statusBuf,
      pw,
      ph,
      cx,
      cy,
      13,
      2,
      unlocked ? U32.marketBadgeFill : U32.lockBg,
      unlocked ? U32.ink : U32.lockOut,
    );

    const glyph = unlocked ? GLYPHS_7X7.lantern : GLYPHS_7X7.lock;
    drawAscii(statusBuf, pw, ph, cx - 3, cy - 3, glyph, { "#": U32.paper });

    if (unlocked) {
      const sx = cx + 5;
      const sy = cy - 7;
      fillRectPx(statusBuf, pw, ph, sx - 1, sy - 1, 5, 5, U32.ink);
      fillRectPx(statusBuf, pw, ph, sx, sy, 3, 3, U32.gold);
    }
  }
}

/**
 * Region dynamic overlays: ONLY pending-retry amber "!" and selected golden L-brackets.
 * Per user requirement #1: strictly NO cyan blue rings and NO character avatar overlay.
 */
export function renderRegionOverlays(
  ctx: CanvasRenderingContext2D,
  layout: RegionLayout,
  B: TileBox,
  cam: RegionCameraState,
  ox: number,
  oy: number,
  chapters: readonly RegionChapterItem[],
  stateInfo: {
    selectedChapterId?: number | null;
    selectedTarget?: MapTarget | null;
    animHalfSec: number;
    reducedMotion: boolean;
  },
  overrideNodes?: readonly LayoutNode[],
): number {
  const s = cam.s;
  const nodes = overrideNodes ?? layout.nodes;
  const animF = stateInfo.reducedMotion ? 0 : stateInfo.animHalfSec;
  const selectedChapterId =
    stateInfo.selectedTarget !== undefined
      ? stateInfo.selectedTarget?.kind === "chapter"
        ? stateInfo.selectedTarget.id
        : null
      : (stateInfo.selectedChapterId ?? null);
  let animCount = 0;

  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i]!;
    const ch = chapters[i];
    if (!ch) continue;
    const cx = ox + Math.round((nd.x - B.x0) * REGION_TILE + 4) * s;
    const cy = oy + Math.round((nd.y - B.y0) * REGION_TILE + 4) * s;

    if (ch.unlocked && ch.pendingRetry && animCount < 12) {
      const bounce = animF === 1 ? -s : 0;
      const ex = cx + 6 * s;
      const ey = cy - 12 * s + bounce;
      drawPixelSpriteOnCtx(ctx, EXCLAM_3X7, { k: "#513b28", a: "#f2b33d" }, ex, ey, s);
      animCount++;
    }

    if (ch.id === selectedChapterId) {
      drawGoldenLBrackets(ctx, cx, cy, 10, 10, s, animF);
      animCount++;
    }
  }

  if (stateInfo.selectedTarget?.kind === "market" && layout.marketNode) {
    const mx = ox + Math.round((layout.marketNode.x - B.x0) * REGION_TILE + 4) * s;
    const my = oy + Math.round((layout.marketNode.y - B.y0) * REGION_TILE + 4) * s;
    drawGoldenLBrackets(ctx, mx, my, 11, 11, s, animF);
    animCount++;
  }

  return animCount;
}
