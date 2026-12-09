import { EDGE_CLASS, TOWN_TILE_PX } from "./edgeSampler";
import {
  BAYER4,
  SIGNPOST_10X9,
  TOWN_THEME_PALETTES,
  U32,
  drawAscii,
  fillRectPx,
  hashStr,
  hashU32,
  packHex,
  packRgb,
} from "./palette";
import { classifyTerrainGrid, rasterizeTerrainToBuf } from "./terrainField";
import { getTreeBank, type CanopySprite } from "./tilesetC";
import type {
  EdgeSampleResult,
  GateConfig,
  GateKind,
  GateRoadPath,
  GateSpan,
  GateStateInfo,
  NearApronStrip,
  RegionThemeId,
  TownSignpostPos,
} from "./types";

export const NEAR_TILES = 8;
export const TOWN_EDGE_MARGIN = 6;

export function computeApronPadding(
  W: number,
  H: number,
  vpCssW: number,
  vpCssH: number,
  minCssPerTile: number,
): { Ax: number; Ay: number } {
  const safeCss = Math.max(8, minCssPerTile);
  const Vwmax = Math.ceil((Math.max(1, vpCssW) * 1.15) / safeCss);
  const Vhmax = Math.ceil((Math.max(1, vpCssH) * 1.15) / safeCss);
  const Ax = Math.max(NEAR_TILES + 2, Math.ceil(Math.max((Vwmax - W) / 2, TOWN_EDGE_MARGIN)) + 2);
  const Ay = Math.max(NEAR_TILES + 2, Math.ceil(Math.max((Vhmax - H) / 2, TOWN_EDGE_MARGIN)) + 2);
  return { Ax, Ay };
}

export function computeGateRoadPath(
  span: GateSpan,
  W: number,
  H: number,
  bendDir: -1 | 0 | 1,
): GateRoadPath {
  const tiles: { tx: number; ty: number; step: number }[] = [];
  const { edge, lo, hi, center, width } = span;
  const halfLo = center - lo;
  const halfHi = hi - center;
  let cx = center;
  let cy = center;
  let dx = 0;
  let dy = 0;
  if (edge === "north") {
    cx = center;
    cy = -1;
    dy = -1;
  } else if (edge === "south") {
    cx = center;
    cy = H;
    dy = 1;
  } else if (edge === "west") {
    cx = -1;
    cy = center;
    dx = -1;
  } else {
    cx = W;
    cy = center;
    dx = 1;
  }

  let curX = cx;
  let curY = cy;
  for (let step = 1; step <= NEAR_TILES; step++) {
    const lateral = step >= 5 && step <= 7 ? bendDir : 0;
    const latX = dy !== 0 ? lateral : 0;
    const latY = dx !== 0 ? lateral : 0;
    if (step > 1) {
      curX += dx + latX;
      curY += dy + latY;
    }
    for (let off = -halfLo; off <= halfHi; off++) {
      const tx = dy !== 0 ? curX + off : curX;
      const ty = dx !== 0 ? curY + off : curY;
      tiles.push({ tx, ty, step });
    }
  }

  const spOff = halfHi + 2;
  let spX = cx + dx * 2;
  let spY = cy + dy * 2;
  if (dy !== 0) {
    spX = center < W / 2 ? cx + spOff : cx - (halfLo + 2);
  } else {
    spY = center < H / 2 ? cy + spOff : cy - (halfLo + 2);
  }

  return {
    edge,
    tiles,
    exitPt: { x: curX, y: curY },
    dir: { dx, dy },
    signpost: { x: spX, y: spY },
    barrierStep: 3,
    width,
  };
}

export function buildGateConfigs(
  W: number,
  H: number,
  edgeSample: EdgeSampleResult,
  gateStates: Record<GateKind, GateStateInfo>,
  neighborDirs: Partial<Record<GateKind, -1 | 0 | 1>> = {},
): GateConfig[] {
  const out: GateConfig[] = [];
  for (const kind of ["entry", "exit"] as const) {
    const span = edgeSample.gateSpan[kind];
    if (!span) continue;
    const st = gateStates[kind];
    const bendDir = neighborDirs[kind] ?? 0;
    const roadPath = st.mode === "hidden" ? null : computeGateRoadPath(span, W, H, bendDir);
    out.push({ kind, mode: st.mode, passed: st.passed, span, roadPath });
  }
  return out;
}

export function bakeFarFieldF(params: {
  W: number;
  H: number;
  theme: RegionThemeId;
  cacheKey: string;
  Ax: number;
  Ay: number;
  gateConfigs: readonly GateConfig[];
  seedHash: number;
  isolated?: boolean;
}): {
  fCanvas: HTMLCanvasElement | null;
  BF: { x0: number; y0: number; x1: number; y1: number };
  fireflies: { tx: number; ty: number }[];
} {
  const { W, H, theme, cacheKey, Ax, Ay, gateConfigs, seedHash, isolated = false } = params;
  const spec = TOWN_THEME_PALETTES[theme] ?? TOWN_THEME_PALETTES.spring_academy;
  const BF = { x0: -Ax, y0: -Ay, x1: W + Ax, y1: H + Ay };
  const RT = { x0: 0, y0: 0, x1: W, y1: H };
  const rotDeg = (seedHash % 41) - 20;

  const fieldF = classifyTerrainGrid(BF, RT, {
    mode: "townF",
    seedHash: seedHash ^ hashStr(cacheKey),
    rotDeg,
    features: null,
    themeBias: theme,
    isolated,
  });

  if (typeof document === "undefined") {
    return { fCanvas: null, BF, fireflies: fieldF.fireflies };
  }

  const pw = fieldF.Bw * 8;
  const ph = fieldF.Bh * 8;
  const fCanvas = document.createElement("canvas");
  fCanvas.width = pw;
  fCanvas.height = ph;
  const fCtx = fCanvas.getContext("2d");
  if (!fCtx || typeof fCtx.createImageData !== "function") {
    return { fCanvas: null, BF, fireflies: fieldF.fireflies };
  }

  const imgData = fCtx.createImageData(pw, ph);
  const buf = new Uint32Array(imgData.data.buffer);
  const hazeCfg = { d1: 14, d2: 22, baseTier: spec.isNight ? 3 : 0 };
  rasterizeTerrainToBuf(fieldF, buf, 0, hazeCfg);

  if (!isolated) {
    for (const gc of gateConfigs) {
      if (gc.mode === "hidden" || !gc.roadPath) continue;
      const { exitPt, dir } = gc.roadPath;
      let px = (exitPt.x - BF.x0) * 8 + 4;
      let py = (exitPt.y - BF.y0) * 8 + 4;
      const isLocked = gc.mode === "locked";
      const coreCol = gc.passed ? U32.railPassed : U32.railOpen;
      let step = 0;
      while (px >= -4 && px < pw + 4 && py >= -4 && py < ph + 4 && step < 4000) {
        if (isLocked) {
          if (((step >> 1) & 1) === 0) fillRectPx(buf, pw, ph, px - 1, py - 1, 2, 2, U32.railLocked);
        } else {
          fillRectPx(buf, pw, ph, px - 2, py - 2, 5, 5, U32.railShoulder);
          fillRectPx(buf, pw, ph, px - 1, py - 1, 3, 3, coreCol);
        }
        px += dir.dx;
        py += dir.dy;
        step++;
      }
    }
  }

  fCtx.putImageData(imgData, 0, 0);
  return { fCanvas, BF, fireflies: fieldF.fireflies };
}

export function bakeNearApronN(params: {
  W: number;
  H: number;
  theme: RegionThemeId;
  edgeSample: EdgeSampleResult;
  gateConfigs: readonly GateConfig[];
  seedHash: number;
  isolated?: boolean;
}): {
  nStrips: {
    top: NearApronStrip;
    bottom: NearApronStrip;
    left: NearApronStrip;
    right: NearApronStrip;
  } | null;
  signposts: TownSignpostPos[];
} {
  const { W, H, theme, edgeSample, gateConfigs, seedHash, isolated = false } = params;
  const spec = TOWN_THEME_PALETTES[theme] ?? TOWN_THEME_PALETTES.spring_academy;
  const trees = getTreeBank()[theme] ?? getTreeBank().spring_academy;

  const gw = W + NEAR_TILES * 2 + 2;
  const gh = H + NEAR_TILES * 2 + 2;
  const offX = NEAR_TILES + 1;
  const offY = NEAR_TILES + 1;
  const metaGrid = new Uint8Array(gw * gh);
  const signposts: TownSignpostPos[] = [];

  const setMeta = (tx: number, ty: number, bit: number) => {
    const mx = tx + offX;
    const my = ty + offY;
    if (mx >= 0 && mx < gw && my >= 0 && my < gh) metaGrid[my * gw + mx]! |= bit;
  };
  const getMeta = (tx: number, ty: number): number => {
    const mx = tx + offX;
    const my = ty + offY;
    return mx >= 0 && mx < gw && my >= 0 && my < gh ? metaGrid[my * gw + mx]! : 0;
  };

  if (!isolated) {
    for (const gc of gateConfigs) {
      if (gc.mode === "hidden" || !gc.roadPath) continue;
      for (const rt of gc.roadPath.tiles) {
        setMeta(rt.tx, rt.ty, 3);
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) setMeta(rt.tx + ox, rt.ty + oy, 2);
        }
        if (gc.mode === "locked" && rt.step === 3) setMeta(rt.tx, rt.ty, 4);
      }
      signposts.push({
        kind: gc.kind,
        x: gc.roadPath.signpost.x,
        y: gc.roadPath.signpost.y,
        mode: gc.mode,
      });
      setMeta(gc.roadPath.signpost.x, gc.roadPath.signpost.y, 2);
    }
  }

  if (typeof document === "undefined") {
    return { nStrips: null, signposts };
  }

  const computeWaterExt = (edgeArr: Uint8Array): Uint8Array => {
    const len = edgeArr.length;
    const ext = new Uint8Array(len);
    let i = 0;
    while (i < len) {
      if (edgeArr[i] !== EDGE_CLASS.WATER) {
        i++;
        continue;
      }
      let j = i;
      while (j < len && edgeArr[j] === EDGE_CLASS.WATER) j++;
      const runLen = j - i;
      for (let k = i; k < j; k++) {
        const n = hashU32(k, runLen, seedHash + 11) % 3;
        ext[k] = Math.min(NEAR_TILES, 2 + Math.floor(runLen / 2) + n);
      }
      i = j;
    }
    return ext;
  };

  const wExt = {
    north: computeWaterExt(edgeSample.edgeClass.north),
    south: computeWaterExt(edgeSample.edgeClass.south),
    west: computeWaterExt(edgeSample.edgeClass.west),
    east: computeWaterExt(edgeSample.edgeClass.east),
  };

  const waterCols = edgeSample.refWater.map(([r, g, b]) => packRgb(r, g, b));
  const foamCol = packHex(spec.foamHex);
  const sandCol = packHex(spec.sandHex[0]);
  const g2 = edgeSample.refGrass[2] ?? edgeSample.refGrass[0]!;
  const grassDkCol = packRgb(g2[0], g2[1], g2[2]);
  const p1 = edgeSample.refPath[1] ?? edgeSample.refPath[0]!;
  const pathCurbCol = packRgb(
    Math.max(0, p1[0] - 22),
    Math.max(0, p1[1] - 22),
    Math.max(0, p1[2] - 22),
  );
  const gPool = edgeSample.grassTilePool;
  const gPoolLen = gPool.length;
  const rPool = edgeSample.roadTilePool;
  const rPoolLen = rPool.length;
  const treeLen = trees.length;

  const blitTile16 = (
    buf: Uint32Array,
    pw: number,
    px0: number,
    py0: number,
    patch: Uint32Array,
  ) => {
    let dst = py0 * pw + px0;
    for (let ly = 0; ly < 16; ly++) {
      buf.set(patch.subarray(ly << 4, (ly << 4) + 16), dst);
      dst += pw;
    }
  };

  const blitSprite = (
    buf: Uint32Array,
    pw: number,
    ph: number,
    ox: number,
    oy: number,
    sprite: CanopySprite,
    shadowCol: number,
  ) => {
    const s = sprite.size;
    const sb = sprite.buf;
    const shY = oy + s - 1;
    if (shY >= 0 && shY < ph) {
      const sRow = shY * pw;
      const x0 = Math.max(0, ox + 3);
      const x1 = Math.min(pw, ox + s - 3);
      for (let x = x0; x < x1; x++) buf[sRow + x] = shadowCol;
    }
    const y0 = Math.max(0, -oy);
    const y1 = Math.min(s, ph - oy);
    const x0 = Math.max(0, -ox);
    const x1 = Math.min(s, pw - ox);
    for (let y = y0; y < y1; y++) {
      const dRow = (oy + y) * pw + ox;
      const sRow = y * s;
      for (let x = x0; x < x1; x++) {
        const c = sb[sRow + x]!;
        if (c !== 0) buf[dRow + x] = c;
      }
    }
  };

  const buildStrip = (tx0: number, ty0: number, tw: number, th: number): NearApronStrip | null => {
    const pw = tw * TOWN_TILE_PX;
    const ph = th * TOWN_TILE_PX;
    const canvas = document.createElement("canvas");
    canvas.width = pw;
    canvas.height = ph;
    const ctx = canvas.getContext("2d");
    if (!ctx || typeof ctx.createImageData !== "function") return null;
    const imgData = ctx.createImageData(pw, ph);
    const buf = new Uint32Array(imgData.data.buffer);
    const treePlacements: { ox: number; oy: number; sortY: number; sp: CanopySprite }[] = [];

    for (let ly = 0; ly < th; ly++) {
      const ty = ty0 + ly;
      const dyOut = ty < 0 ? -ty : ty >= H ? ty - H + 1 : 0;
      const py0 = ly * TOWN_TILE_PX;
      for (let lx = 0; lx < tw; lx++) {
        const tx = tx0 + lx;
        const dxOut = tx < 0 ? -tx : tx >= W ? tx - W + 1 : 0;
        const dist = dxOut > dyOut ? dxOut : dyOut;
        const px0 = lx * TOWN_TILE_PX;

        let edgeCls: number = EDGE_CLASS.GRASS;
        let waterDepth = 0;
        if (dyOut >= dxOut) {
          const cx = tx < 0 ? 0 : tx >= W ? W - 1 : tx;
          const side = ty < 0 ? "north" : "south";
          edgeCls = edgeSample.edgeClass[side][cx]!;
          waterDepth = wExt[side][cx]!;
        } else {
          const cy = ty < 0 ? 0 : ty >= H ? H - 1 : ty;
          const side = tx < 0 ? "west" : "east";
          edgeCls = edgeSample.edgeClass[side][cy]!;
          waterDepth = wExt[side][cy]!;
        }

        const mf = getMeta(tx, ty);
        if (mf & 1) {
          blitTile16(buf, pw, px0, py0, rPool[hashU32(tx, ty, seedHash) % rPoolLen]!);
          if (!(getMeta(tx - 1, ty) & 1)) fillRectPx(buf, pw, ph, px0, py0, 1, 16, pathCurbCol);
          if (!(getMeta(tx + 1, ty) & 1)) fillRectPx(buf, pw, ph, px0 + 15, py0, 1, 16, pathCurbCol);
          if (!(getMeta(tx, ty - 1) & 1)) fillRectPx(buf, pw, ph, px0, py0, 16, 1, pathCurbCol);
          if (!(getMeta(tx, ty + 1) & 1)) fillRectPx(buf, pw, ph, px0, py0 + 15, 16, 1, pathCurbCol);
          if (mf & 4) {
            fillRectPx(buf, pw, ph, px0 + 1, py0 + 5, 14, 6, U32.fenceDk);
            fillRectPx(buf, pw, ph, px0 + 2, py0 + 6, 12, 2, U32.fenceHi);
            fillRectPx(buf, pw, ph, px0 + 2, py0 + 9, 12, 1, U32.fenceHi);
          }
          continue;
        }

        if (edgeCls === EDGE_CLASS.WATER && dist <= waterDepth) {
          const isShore = dist === waterDepth;
          const w0 = waterCols[0]!;
          const w1 = waterCols[1] ?? w0;
          const w2 = waterCols[2] ?? w1;
          for (let y = 0; y < 16; y++) {
            const row = (py0 + y) * pw + px0;
            for (let x = 0; x < 16; x++) {
              buf[row + x] =
                (x + y * 3) % 19 === 0 ? w0 : (x * 5 + y) % 23 === 0 ? w2 : w1;
            }
          }
          if (isShore) {
            if (ty < 0) {
              fillRectPx(buf, pw, ph, px0, py0, 16, 2, sandCol);
              fillRectPx(buf, pw, ph, px0, py0 + 2, 16, 1, foamCol);
            } else if (ty >= H) {
              fillRectPx(buf, pw, ph, px0, py0 + 14, 16, 2, sandCol);
              fillRectPx(buf, pw, ph, px0, py0 + 13, 16, 1, foamCol);
            } else if (tx < 0) {
              fillRectPx(buf, pw, ph, px0, py0, 2, 16, sandCol);
              fillRectPx(buf, pw, ph, px0 + 2, py0, 1, 16, foamCol);
            } else {
              fillRectPx(buf, pw, ph, px0 + 14, py0, 2, 16, sandCol);
              fillRectPx(buf, pw, ph, px0 + 13, py0, 1, 16, foamCol);
            }
          }
          continue;
        }

        blitTile16(buf, pw, px0, py0, gPool[hashU32(tx, ty, seedHash + 3) % gPoolLen]!);

        if (!(mf & 2)) {
          const grassPad = 2 + (hashU32(tx, ty, seedHash + 29) % 3);
          const wantsTree =
            (edgeCls === EDGE_CLASS.FOLIAGE && dist >= 1) ||
            (edgeCls !== EDGE_CLASS.FOLIAGE && dist > grassPad);
          if (wantsTree) {
            const h = hashU32(tx, ty, seedHash + 53);
            if (h % 100 < (dist >= 7 ? 56 : 74)) {
              const sp = trees[h % treeLen]!;
              const jx = ((h >>> 8) % 9) - 4;
              const jy = ((h >>> 12) % 9) - 4;
              treePlacements.push({
                ox: px0 + 8 - (sp.size >> 1) + jx,
                oy: py0 + 10 - sp.size + jy,
                sortY: py0 + 10 + jy,
                sp,
              });
            }
          }
        }
      }
    }

    treePlacements.sort((a, b) => a.sortY - b.sortY);
    for (const tp of treePlacements) {
      blitSprite(buf, pw, ph, tp.ox, tp.oy, tp.sp, grassDkCol);
    }

    for (const sp of signposts) {
      if (sp.x >= tx0 && sp.x < tx0 + tw && sp.y >= ty0 && sp.y < ty0 + th) {
        const ox = (sp.x - tx0) * TOWN_TILE_PX + 3;
        const oy = (sp.y - ty0) * TOWN_TILE_PX + 4;
        drawAscii(buf, pw, ph, ox, oy, SIGNPOST_10X9, {
          k: U32.signOut,
          H: U32.signMid,
          h: U32.signHi,
          g: grassDkCol,
        });
      }
    }

    for (let ly = 0; ly < th; ly++) {
      const ty = ty0 + ly;
      const dyOut = ty < 0 ? -ty : ty >= H ? ty - H + 1 : 0;
      for (let lx = 0; lx < tw; lx++) {
        const tx = tx0 + lx;
        const dxOut = tx < 0 ? -tx : tx >= W ? tx - W + 1 : 0;
        const dist = dxOut > dyOut ? dxOut : dyOut;
        if (dist < 6 || (getMeta(tx, ty) & 1)) continue;
        const thresh = dist === 6 ? 2 : dist === 7 ? 6 : 11;
        for (let by = 0; by < 2; by++) {
          const gby = ((ty << 1) + by) & 3;
          const bRow = gby << 2;
          for (let bx = 0; bx < 2; bx++) {
            const gbx = ((tx << 1) + bx) & 3;
            if (BAYER4[bRow | gbx]! < thresh) {
              const px0 = (lx << 4) + (bx << 3);
              const py0 = (ly << 4) + (by << 3);
              for (let y = 0; y < 8; y++) {
                const row = (py0 + y) * pw + px0;
                buf[row] = 0;
                buf[row + 1] = 0;
                buf[row + 2] = 0;
                buf[row + 3] = 0;
                buf[row + 4] = 0;
                buf[row + 5] = 0;
                buf[row + 6] = 0;
                buf[row + 7] = 0;
              }
            }
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return { canvas, tx0, ty0, tw, th };
  };

  const top = buildStrip(-NEAR_TILES, -NEAR_TILES, W + NEAR_TILES * 2, NEAR_TILES);
  const bottom = buildStrip(-NEAR_TILES, H, W + NEAR_TILES * 2, NEAR_TILES);
  const left = buildStrip(-NEAR_TILES, 0, NEAR_TILES, H);
  const right = buildStrip(W, 0, NEAR_TILES, H);
  if (!top || !bottom || !left || !right) {
    return { nStrips: null, signposts };
  }
  return { nStrips: { top, bottom, left, right }, signposts };
}

export function ensureAerialMip(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement | null {
  if (typeof document === "undefined" || sourceCanvas.width < 2 || sourceCanvas.height < 2) {
    return null;
  }
  const srcCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  if (!srcCtx || typeof srcCtx.getImageData !== "function") return null;
  const pw = sourceCanvas.width;
  const ph = sourceCanvas.height;
  const mw = pw >> 1;
  const mh = ph >> 1;
  const mip = document.createElement("canvas");
  mip.width = mw;
  mip.height = mh;
  const mctx = mip.getContext("2d");
  if (!mctx || typeof mctx.createImageData !== "function") return null;

  try {
    const src = new Uint32Array(srcCtx.getImageData(0, 0, pw, ph).data.buffer);
    const mImg = mctx.createImageData(mw, mh);
    const dst = new Uint32Array(mImg.data.buffer);
    for (let y = 0; y < mh; y++) {
      const sy = (y << 1) * pw;
      const dy = y * mw;
      for (let x = 0; x < mw; x++) {
        dst[dy + x] = src[sy + (x << 1)]!;
      }
    }
    mctx.putImageData(mImg, 0, 0);
    return mip;
  } catch {
    return null;
  }
}
