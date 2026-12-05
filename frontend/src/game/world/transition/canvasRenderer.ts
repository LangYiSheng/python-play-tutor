import { mulberry32 } from "./particles";
import { SEASON_LIST } from "./seasons";
import type { WindFrame, WindRenderer } from "./seasonalWindTransition";
import { buildAtlas } from "./sprites";
import { logicalSize, type Viewport } from "./timeline";
import { MAP_RAIN_VEC, OUTWARD } from "./vectors";

const DEEP_PINE = "#203b32";
const STAR_CORE = "#fff8e2";
const BAND = 6;
const SCALLOP_MAX = 6;
const STRIP = 4;
const IRIS_STEP = 2;

const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

function createBayerPattern(
  doc: Document,
  ctx: CanvasRenderingContext2D,
  color: string,
  threshold: number,
): CanvasPattern | string {
  const tile = doc.createElement("canvas");
  tile.width = 4;
  tile.height = 4;
  const tctx = tile.getContext("2d");
  if (!tctx) return color;
  tctx.fillStyle = color;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      if (BAYER_4X4[y * 4 + x]! < threshold) {
        tctx.fillRect(x, y, 1, 1);
      }
    }
  }
  return ctx.createPattern(tile, "repeat") ?? color;
}

function fillEdgeOffsets(table: Int8Array, seed: number) {
  const rand = mulberry32(Math.imul(seed, 0x9e3779b1) ^ 0x85ebca6b);
  const phase = rand() * Math.PI * 2;
  for (let i = 0; i < table.length; i++) {
    const wave = (Math.sin(i * 0.55 + phase) + 1) * 0.5;
    const jitter = rand();
    table[i] = Math.round((wave * 0.65 + jitter * 0.35) * SCALLOP_MAX);
  }
}

function irisHalfWidth(radius: number, dySquared: number): number {
  return radius <= 0 || dySquared >= radius * radius ? 0 : Math.round(Math.sqrt(radius * radius - dySquared));
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function mountWindOverlay(root: HTMLElement): WindRenderer | null {
  const doc = root.ownerDocument;
  const canvas = doc.createElement("canvas");
  canvas.className = "world-transition-overlay";
  canvas.setAttribute("aria-hidden", "true");
  canvas.hidden = true;

  let ctx: CanvasRenderingContext2D | null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    return null;
  }
  if (!ctx) return null;

  root.appendChild(canvas);

  const atlas = buildAtlas(doc);
  const dither50 = createBayerPattern(doc, ctx, DEEP_PINE, 8);
  const dither75 = createBayerPattern(doc, ctx, DEEP_PINE, 12);
  const accentPatterns = new Map<string, CanvasPattern | string>();
  for (const spec of SEASON_LIST) {
    if (!accentPatterns.has(spec.accent)) {
      accentPatterns.set(spec.accent, createBayerPattern(doc, ctx, spec.accent, 4));
    }
  }
  const fallbackAccent = createBayerPattern(doc, ctx, "#5f9e6e", 4);

  const edgeOffsets = new Int8Array(256);
  let lastSeed = -1;
  let currentViewport: Viewport = {
    cssW: Math.max(1, root.clientWidth || 640),
    cssH: Math.max(1, root.clientHeight || 360),
    dpr: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
    zoom: 2,
  };
  const size = { w: 0, h: 0 };
  let disposed = false;
  let fullCovered = false;

  const applyViewport = (v: Viewport) => {
    currentViewport = { ...v };
    const { w, h, scale } = logicalSize(v);
    const dpr = Number.isFinite(v.dpr) && v.dpr > 0 ? v.dpr : 1;
    size.w = w;
    size.h = h;
    let resized = false;
    if (canvas.width !== w) {
      canvas.width = w;
      resized = true;
    }
    if (canvas.height !== h) {
      canvas.height = h;
      resized = true;
    }
    canvas.style.width = `${(w * scale) / dpr}px`;
    canvas.style.height = `${(h * scale) / dpr}px`;
    ctx.imageSmoothingEnabled = false;
    if (resized && fullCovered && !canvas.hidden) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = DEEP_PINE;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const nextW = root.clientWidth;
      const nextH = root.clientHeight;
      if (nextW > 0 && nextH > 0) {
        currentViewport.cssW = nextW;
        currentViewport.cssH = nextH;
        currentViewport.dpr = window.devicePixelRatio || 1;
        if (!canvas.hidden) {
          applyViewport(currentViewport);
        }
      }
    });
    resizeObserver.observe(root);
  }

  const drawBandH = (
    fill: CanvasPattern | string,
    x0: number,
    x1: number,
    y: number,
    bh: number,
    w: number,
  ) => {
    const lx = clamp(x0, 0, w);
    const rx = clamp(x1, 0, w);
    if (rx > lx) {
      ctx.fillStyle = fill;
      ctx.fillRect(lx, y, rx - lx, bh);
    }
  };

  const drawBandV = (
    fill: CanvasPattern | string,
    x: number,
    bw: number,
    y0: number,
    y1: number,
    h: number,
  ) => {
    const ty = clamp(y0, 0, h);
    const by = clamp(y1, 0, h);
    if (by > ty) {
      ctx.fillStyle = fill;
      ctx.fillRect(x, ty, bw, by - ty);
    }
  };

  const drawHorizontalSweep = (
    w: number,
    h: number,
    progress: number,
    leftCovered: boolean,
    covering: boolean,
    accentFill: CanvasPattern | string,
  ) => {
    const span = w + BAND * 3 + SCALLOP_MAX;
    const base = leftCovered
      ? covering
        ? -(BAND * 3 + SCALLOP_MAX) + span * progress
        : w - span * progress
      : covering
        ? span - span * progress
        : span * progress;

    // Solid bulk rectangle first.
    if (leftCovered) {
      const solidRight = clamp(Math.floor(base), 0, w);
      if (solidRight > 0) {
        ctx.fillStyle = DEEP_PINE;
        ctx.fillRect(0, 0, solidRight, h);
      }
    } else {
      const solidLeft = clamp(Math.ceil(base), 0, w);
      if (solidLeft < w) {
        ctx.fillStyle = DEEP_PINE;
        ctx.fillRect(solidLeft, 0, w - solidLeft, h);
      }
    }

    for (let y = 0; y < h; y += STRIP) {
      const bh = y + STRIP <= h ? STRIP : h - y;
      const off = edgeOffsets[(y >> 2) & 255]!;
      if (leftCovered) {
        const front = Math.round(base + off);
        const solidBase = clamp(Math.floor(base), 0, w);
        drawBandH(DEEP_PINE, solidBase, front, y, bh, w);
        drawBandH(dither75, front, front + BAND, y, bh, w);
        drawBandH(dither50, front + BAND, front + BAND * 2, y, bh, w);
        drawBandH(accentFill, front + BAND * 2, front + BAND * 3, y, bh, w);
      } else {
        const front = Math.round(base - off);
        const solidBase = clamp(Math.ceil(base), 0, w);
        drawBandH(DEEP_PINE, front, solidBase, y, bh, w);
        drawBandH(dither75, front - BAND, front, y, bh, w);
        drawBandH(dither50, front - BAND * 2, front - BAND, y, bh, w);
        drawBandH(accentFill, front - BAND * 3, front - BAND * 2, y, bh, w);
      }
    }
  };

  const drawVerticalSweep = (
    w: number,
    h: number,
    progress: number,
    topCovered: boolean,
    covering: boolean,
    slope: number,
    accentFill: CanvasPattern | string,
  ) => {
    const tiltPad = Math.ceil(Math.abs(slope) * w * 0.5);
    const edgePad = BAND * 3 + SCALLOP_MAX + tiltPad;
    const span = h + edgePad + tiltPad;
    const base = topCovered
      ? covering
        ? -edgePad + span * progress
        : h + tiltPad - span * progress
      : covering
        ? h + edgePad - span * progress
        : -tiltPad + span * progress;

    // Solid bulk rectangle first.
    if (topCovered) {
      const solidBottom = clamp(Math.floor(base - tiltPad), 0, h);
      if (solidBottom > 0) {
        ctx.fillStyle = DEEP_PINE;
        ctx.fillRect(0, 0, w, solidBottom);
      }
    } else {
      const solidTop = clamp(Math.ceil(base + tiltPad), 0, h);
      if (solidTop < h) {
        ctx.fillStyle = DEEP_PINE;
        ctx.fillRect(0, solidTop, w, h - solidTop);
      }
    }

    const halfW = w * 0.5;
    for (let x = 0; x < w; x += STRIP) {
      const bw = x + STRIP <= w ? STRIP : w - x;
      const off = edgeOffsets[(x >> 2) & 255]!;
      const tilt = -(x - halfW) * slope;
      if (topCovered) {
        const front = Math.round(base + tilt + off);
        const solidBase = clamp(Math.floor(base - tiltPad), 0, h);
        drawBandV(DEEP_PINE, x, bw, solidBase, front, h);
        drawBandV(dither75, x, bw, front, front + BAND, h);
        drawBandV(dither50, x, bw, front + BAND, front + BAND * 2, h);
        drawBandV(accentFill, x, bw, front + BAND * 2, front + BAND * 3, h);
      } else {
        const front = Math.round(base + tilt - off);
        const solidBase = clamp(Math.ceil(base + tiltPad), 0, h);
        drawBandV(DEEP_PINE, x, bw, front, solidBase, h);
        drawBandV(dither75, x, bw, front - BAND, front, h);
        drawBandV(dither50, x, bw, front - BAND * 2, front - BAND, h);
        drawBandV(accentFill, x, bw, front - BAND * 3, front - BAND * 2, h);
      }
    }
  };

  const drawIris = (
    w: number,
    h: number,
    ax: number,
    ay: number,
    progress: number,
    closing: boolean,
    accentFill: CanvasPattern | string,
  ) => {
    const cornerR =
      Math.ceil(Math.hypot(Math.max(ax, w - ax), Math.max(ay, h - ay))) + SCALLOP_MAX;
    const bandTotal = BAND * 3;
    const radius = closing
      ? Math.round(cornerR - (cornerR + bandTotal) * progress)
      : Math.round(-bandTotal + (cornerR + bandTotal) * progress);

    const outerBound = radius + bandTotal + SCALLOP_MAX;
    if (outerBound <= 0) {
      ctx.fillStyle = DEEP_PINE;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    const scanTop = clamp(Math.floor(ay - outerBound), 0, h);
    const scanBottom = clamp(Math.ceil(ay + outerBound), 0, h);
    ctx.fillStyle = DEEP_PINE;
    if (scanTop > 0) ctx.fillRect(0, 0, w, scanTop);
    if (scanBottom < h) ctx.fillRect(0, scanBottom, w, h - scanBottom);

    for (let y = scanTop; y < scanBottom; y += IRIS_STEP) {
      const bh = y + IRIS_STEP <= scanBottom ? IRIS_STEP : scanBottom - y;
      const dy = y + bh * 0.5 - ay;
      const dySq = dy * dy;
      const off = edgeOffsets[(y >> 2) & 255]!;
      const r0 = radius + off;
      const r1 = r0 + BAND;
      const r2 = r0 + BAND * 2;
      const r3 = r0 + BAND * 3;
      const hw0 = irisHalfWidth(r0, dySq);
      const hw1 = irisHalfWidth(r1, dySq);
      const hw2 = irisHalfWidth(r2, dySq);
      const hw3 = irisHalfWidth(r3, dySq);

      // Left half
      drawBandH(DEEP_PINE, 0, ax - hw3, y, bh, w);
      drawBandH(dither75, ax - hw3, ax - hw2, y, bh, w);
      drawBandH(dither50, ax - hw2, ax - hw1, y, bh, w);
      drawBandH(accentFill, ax - hw1, ax - hw0, y, bh, w);

      // Right half
      drawBandH(accentFill, ax + hw0, ax + hw1, y, bh, w);
      drawBandH(dither50, ax + hw1, ax + hw2, y, bh, w);
      drawBandH(dither75, ax + hw2, ax + hw3, y, bh, w);
      drawBandH(DEEP_PINE, ax + hw3, w, y, bh, w);
    }
  };

  const drawStarRing = (
    x: number,
    y: number,
    t: number,
    color: string,
    expanding: boolean,
  ) => {
    const cx = Math.round(x);
    const cy = Math.round(y);
    const p = expanding ? t : 1 - t;
    const rad = Math.round(4 + p * 22);
    const diag = Math.round(rad * 0.7071);

    // 8 cardinal & diagonal star rays drawn purely with crisp fillRect pixels.
    ctx.fillStyle = color;
    ctx.fillRect(cx - rad - 2, cy - 1, 5, 2);
    ctx.fillRect(cx + rad - 2, cy - 1, 5, 2);
    ctx.fillRect(cx - 1, cy - rad - 2, 2, 5);
    ctx.fillRect(cx - 1, cy + rad - 2, 2, 5);

    ctx.fillRect(cx - diag - 1, cy - diag - 1, 3, 3);
    ctx.fillRect(cx + diag - 1, cy - diag - 1, 3, 3);
    ctx.fillRect(cx - diag - 1, cy + diag - 1, 3, 3);
    ctx.fillRect(cx + diag - 1, cy + diag - 1, 3, 3);

    const inner = Math.max(2, Math.round(rad * 0.55));
    ctx.fillStyle = STAR_CORE;
    ctx.fillRect(cx - inner, cy, 2, 2);
    ctx.fillRect(cx + inner - 1, cy, 2, 2);
    ctx.fillRect(cx, cy - inner, 2, 2);
    ctx.fillRect(cx, cy + inner - 1, 2, 2);
  };

  const drawParticles = (frame: WindFrame) => {
    const pool = frame.pool;
    if (pool.liveCount === 0) return;
    for (let layer = 0; layer <= 2; layer++) {
      const dark = layer === 0;
      const scale = layer === 2 ? 2 : 1;
      for (let i = 0; i < pool.capacity; i++) {
        if (pool.alive[i] === 0 || pool.layer[i] !== layer) continue;
        const seasonIdx = pool.season[i]!;
        const kindIdx = pool.kind[i]!;
        const spec = SEASON_LIST[seasonIdx];
        const kindSpec = spec?.kinds[kindIdx];
        const fps = kindSpec ? kindSpec.sprite.fps : 8;
        const remaining = pool.life[i]! - pool.age[i]!;
        const frameIdx =
          remaining <= 120
            ? 4
            : Math.floor((pool.age[i]! * 0.001) * fps + pool.phase[i]!) & 3;
        const rect = atlas.rect(seasonIdx, kindIdx, frameIdx, dark);
        const dw = rect[2] * scale;
        const dh = rect[3] * scale;
        const dx = Math.round(pool.x[i]! - dw * 0.5);
        const dy = Math.round(pool.y[i]! - dh * 0.5);
        ctx.drawImage(
          atlas.canvas,
          rect[0],
          rect[1],
          rect[2],
          rect[3],
          dx,
          dy,
          dw,
          dh,
        );
      }
    }
  };

  return {
    size,
    show(v: Viewport) {
      if (disposed) return;
      fullCovered = false;
      applyViewport(v);
      canvas.hidden = false;
    },
    hide() {
      if (disposed) return;
      fullCovered = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = true;
    },
    drawFullCover() {
      if (disposed) return;
      fullCovered = true;
      if (canvas.hidden) {
        applyViewport(currentViewport);
        canvas.hidden = false;
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = DEEP_PINE;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    },
    draw(frame: WindFrame) {
      if (disposed) return;
      const dpr = window.devicePixelRatio || 1;
      if (currentViewport.dpr !== dpr) applyViewport({ ...currentViewport, dpr });
      fullCovered = frame.phase === "holding";
      const w = canvas.width;
      const h = canvas.height;
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, w, h);

      const cover = frame.cover;
      if (cover.seed !== lastSeed) {
        lastSeed = cover.seed;
        fillEdgeOffsets(edgeOffsets, cover.seed);
      }

      const accentFill = accentPatterns.get(cover.accent) ?? fallbackAccent;

      if (cover.shape === "fade") {
        ctx.globalAlpha = clamp(cover.fadeAlpha ?? 1, 0, 1);
        ctx.fillStyle = DEEP_PINE;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
      } else if (frame.phase === "holding") {
        ctx.fillStyle = DEEP_PINE;
        ctx.fillRect(0, 0, w, h);
      } else if (cover.shape === "iris-close" || cover.shape === "iris-open") {
        const ax = Math.round(cover.anchor?.x ?? w * 0.5);
        const ay = Math.round(cover.anchor?.y ?? h * 0.5);
        drawIris(
          w,
          h,
          ax,
          ay,
          cover.progress,
          cover.shape === "iris-close",
          accentFill,
        );
      } else if (cover.shape === "rain") {
        const vec = cover.vec ?? MAP_RAIN_VEC;
        const covering = frame.phase === "exiting";
        const topCovered = (covering && vec.y >= 0) || (!covering && vec.y < 0);
        const slope = vec.y !== 0 ? vec.x / vec.y : 0;
        drawVerticalSweep(
          w,
          h,
          cover.progress,
          topCovered,
          covering,
          slope,
          accentFill,
        );
      } else {
        const vec = cover.vec ?? OUTWARD.east;
        const covering = frame.phase === "exiting";
        if (Math.abs(vec.x) >= Math.abs(vec.y)) {
          const leftCovered = (covering && vec.x > 0) || (!covering && vec.x < 0);
          drawHorizontalSweep(w, h, cover.progress, leftCovered, covering, accentFill);
        } else {
          const topCovered = (covering && vec.y > 0) || (!covering && vec.y < 0);
          drawVerticalSweep(w, h, cover.progress, topCovered, covering, 0, accentFill);
        }
      }

      drawParticles(frame);

      if (frame.ring) {
        drawStarRing(
          frame.ring.x,
          frame.ring.y,
          frame.ring.t,
          frame.ring.color,
          frame.phase === "entering",
        );
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resizeObserver?.disconnect();
      resizeObserver = null;
      canvas.remove();
    },
  };
}
