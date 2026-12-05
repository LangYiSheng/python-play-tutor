import {
  expandFrames,
  SEASONS,
  SEASON_LIST,
  type SeasonKey,
} from "./seasons";

const CELL = 8;
const FRAMES_PER_VARIANT = 5; // 4 animation frames + 1 dissipate 2x2 dot frame
const PINE_R = 0x20;
const PINE_G = 0x3b;
const PINE_B = 0x32;

function parseHexRgba(hex: string): number {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (clean.length !== 6) return 0;
  const num = Number.parseInt(clean, 16);
  if (Number.isNaN(num)) return 0;
  return (((num & 0xffffff) << 8) | 0xff) >>> 0;
}

function darkenRgba(rgba: number): number {
  if ((rgba & 0xff) === 0) return 0;
  const r = (rgba >>> 24) & 0xff;
  const g = (rgba >>> 16) & 0xff;
  const b = (rgba >>> 8) & 0xff;
  const dr = Math.round(r * 0.58 + PINE_R * 0.42);
  const dg = Math.round(g * 0.58 + PINE_G * 0.42);
  const db = Math.round(b * 0.58 + PINE_B * 0.42);
  return ((dr << 24) | (dg << 16) | (db << 8) | 0xff) >>> 0;
}

export function parseSprite(
  rows: readonly string[],
  palette: Readonly<Record<string, string>>,
): Uint32Array {
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  const out = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = rows[y]!;
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      if (!ch || ch === ".") continue;
      const color = palette[ch];
      if (!color) continue;
      out[y * w + x] = parseHexRgba(color);
    }
  }
  return out;
}

function paintPixels(
  ctx: CanvasRenderingContext2D,
  pixels: Uint32Array,
  w: number,
  h: number,
  destX: number,
  destY: number,
  dark: boolean,
) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const raw = pixels[y * w + x]!;
      if (raw === 0) continue;
      const rgba = dark ? darkenRgba(raw) : raw;
      const r = (rgba >>> 24) & 0xff;
      const g = (rgba >>> 16) & 0xff;
      const b = (rgba >>> 8) & 0xff;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(destX + x, destY + y, 1, 1);
    }
  }
}

export interface SpriteAtlas {
  canvas: HTMLCanvasElement;
  rect(
    seasonIdx: number,
    kindIdx: number,
    frame: number,
    dark: boolean,
  ): [number, number, number, number];
}

export function buildAtlas(doc: Document): SpriteAtlas {
  let totalRows = 0;
  const seasonRowOffset: number[] = [];
  for (const spec of SEASON_LIST) {
    seasonRowOffset.push(totalRows);
    totalRows += spec.kinds.length;
  }

  const canvas = doc.createElement("canvas");
  canvas.width = CELL * FRAMES_PER_VARIANT * 2;
  canvas.height = Math.max(CELL, CELL * totalRows);
  const ctx = canvas.getContext("2d");

  const table: [number, number, number, number][][][] = [];
  for (let sIdx = 0; sIdx < SEASON_LIST.length; sIdx++) {
    const spec = SEASON_LIST[sIdx]!;
    const seasonEntry: [number, number, number, number][][] = [];
    const baseRow = seasonRowOffset[sIdx]!;

    for (let kIdx = 0; kIdx < spec.kinds.length; kIdx++) {
      const kind = spec.kinds[kIdx]!;
      const rowY = (baseRow + kIdx) * CELL;
      const frames = expandFrames(kind.sprite);
      const kindRects: [number, number, number, number][] = [];

      // Choose a non-transparent representative color for the 2x2 dissipate dot.
      const f0Pixels = parseSprite(frames[0]!, spec.palette);
      let dotColor = parseHexRgba(spec.accent);
      for (let p = 0; p < f0Pixels.length; p++) {
        if (f0Pixels[p] !== 0) {
          dotColor = f0Pixels[p]!;
          break;
        }
      }
      const dotPixels = new Uint32Array([dotColor, dotColor, dotColor, dotColor]);

      for (let variant = 0; variant < 2; variant++) {
        const dark = variant === 1;
        const variantOffset = variant * FRAMES_PER_VARIANT * CELL;
        for (let f = 0; f < 4; f++) {
          const sx = variantOffset + f * CELL;
          const pixels = f === 0 ? f0Pixels : parseSprite(frames[f]!, spec.palette);
          if (ctx) {
            paintPixels(ctx, pixels, kind.sprite.w, kind.sprite.h, sx, rowY, dark);
          }
          kindRects.push([sx, rowY, kind.sprite.w, kind.sprite.h]);
        }
        const dotX = variantOffset + 4 * CELL;
        if (ctx) {
          paintPixels(ctx, dotPixels, 2, 2, dotX, rowY, dark);
        }
        kindRects.push([dotX, rowY, 2, 2]);
      }
      seasonEntry.push(kindRects);
    }
    table.push(seasonEntry);
  }

  const fallback: [number, number, number, number] = [0, 0, 2, 2];
  return {
    canvas,
    rect(seasonIdx, kindIdx, frame, dark) {
      const s = table[seasonIdx];
      if (!s) return fallback;
      const k = s[kindIdx];
      if (!k) return fallback;
      const f = frame < 0 ? 0 : frame > 4 ? 4 : frame;
      return k[(dark ? FRAMES_PER_VARIANT : 0) + f] ?? fallback;
    },
  };
}

const iconCache = new Map<SeasonKey, string>();

export function seasonIconDataUrl(season: SeasonKey): string {
  const cached = iconCache.get(season);
  if (cached !== undefined) return cached;
  if (typeof document === "undefined") return "";
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    const spec = SEASONS[season];
    const kind =
      spec.kinds.find((k) => k.id === spec.iconKind) ?? spec.kinds[0]!;
    const pixels = parseSprite(kind.sprite.rows3[0], spec.palette);
    const ox = Math.floor((8 - kind.sprite.w) / 2);
    const oy = Math.floor((8 - kind.sprite.h) / 2);
    paintPixels(ctx, pixels, kind.sprite.w, kind.sprite.h, ox, oy, false);
    const url = canvas.toDataURL("image/png");
    iconCache.set(season, url);
    return url;
  } catch {
    return "";
  }
}
