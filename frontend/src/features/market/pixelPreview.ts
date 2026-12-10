import {
  atlasSpriteCssStyle,
  loadSharedWorldImage,
  lookupAtlasImage,
  type AtlasCssSpriteOptions,
} from "../../../../shared/world/worldAtlas";
import {
  SRW_ANIMALS,
  SRW_CHARA_FRAME,
  SRW_CHARA_KEYS,
  withWorldAssetVersion,
} from "../../game/config/srwAssets.config";
import { applyDyePixels, isNeutralDyeSpec } from "../../shared/dyePixels";

export interface DyeSpec {
  id: string;
  hue: number;
  sat: number;
  light: number;
}

export type SpriteDirection = "down" | "left" | "right" | "up";

export const DEFAULT_DYE: DyeSpec = {
  id: "original",
  hue: 0,
  sat: 1.0,
  light: 1.0,
};

export interface PresetDyeSpec extends DyeSpec {
  name: string;
  price: number;
  swatch: string;
}

export const PRESET_DYES: ReadonlyArray<PresetDyeSpec> = [
  { id: "original", name: "原色", price: 0, hue: 0, sat: 1.0, light: 1.0, swatch: "#7a9e87" },
  { id: "bamboo_mist", name: "竹烟青", price: 50, hue: 145, sat: 0.95, light: 1.04, swatch: "#3c8b6f" },
  { id: "autumn_maple", name: "枫露红", price: 50, hue: -25, sat: 1.15, light: 1.0, swatch: "#c65047" },
  { id: "starry_indigo", name: "星夜靛", price: 50, hue: 215, sat: 1.08, light: 0.96, swatch: "#416fa6" },
  { id: "golden_pine", name: "松金暖", price: 50, hue: 38, sat: 1.18, light: 1.05, swatch: "#d69a38" },
  { id: "sakura_blush", name: "樱霞粉", price: 50, hue: 332, sat: 1.05, light: 1.08, swatch: "#d9849b" },
  { id: "moon_silver", name: "月白银", price: 50, hue: 205, sat: 0.35, light: 1.14, swatch: "#b8c4cf" },
  { id: "turquoise_jade", name: "松石碧", price: 50, hue: 175, sat: 1.12, light: 1.02, swatch: "#2f9ea0" },
  { id: "twilight_plum", name: "暮紫烟", price: 50, hue: 272, sat: 0.96, light: 0.98, swatch: "#7e62a8" },
  { id: "amber_tea", name: "琥珀茶", price: 50, hue: 24, sat: 0.88, light: 0.92, swatch: "#9e6b43" },
  { id: "ink_celadon", name: "黛墨青", price: 50, hue: 192, sat: 0.65, light: 0.78, swatch: "#35535c" },
  { id: "apricot_coral", name: "杏桃橘", price: 50, hue: 12, sat: 1.18, light: 1.06, swatch: "#e07b4f" },
];

const DIRECTIONS: ReadonlyArray<SpriteDirection> = ["down", "left", "right", "up"];

export function directionToRow(direction: SpriteDirection): number {
  const idx = DIRECTIONS.indexOf(direction);
  return idx >= 0 ? idx : 0;
}

export function isNeutralDye(
  dye: Pick<DyeSpec, "hue" | "sat" | "light"> | null | undefined,
): boolean {
  return isNeutralDyeSpec(dye);
}

/**
 * In-place HSL pixel dyeing on RGBA ImageData buffer (delegates to shared PlayerVisuals pixel transform).
 */
export function applyDyeToImageData(
  data: Uint8ClampedArray,
  dye: Pick<DyeSpec, "hue" | "sat" | "light">,
): void {
  applyDyePixels(data, dye);
}

/**
 * Renders an HTMLImageElement or HTMLCanvasElement onto a new Canvas with optional HSL dyeing.
 */
export function renderDyedSpriteCanvas(
  img: HTMLImageElement | HTMLCanvasElement,
  dye: Pick<DyeSpec, "hue" | "sat" | "light">,
): HTMLCanvasElement {
  const width =
    img instanceof HTMLImageElement
      ? img.naturalWidth || img.width || 48
      : img.width || 48;
  const height =
    img instanceof HTMLImageElement
      ? img.naturalHeight || img.height || 80
      : img.height || 80;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, width, height);

  if (!isNeutralDye(dye) && width > 0 && height > 0) {
    const imageData = ctx.getImageData(0, 0, width, height);
    applyDyeToImageData(imageData.data, dye);
    ctx.putImageData(imageData, 0, 0);
  }
  return canvas;
}

const CHARA_KEY_SET = new Set<string>(SRW_CHARA_KEYS);
const ANIMAL_URLS = new Map<string, string>(
  Object.entries(SRW_ANIMALS).map(([k, v]) => [k, v.url]),
);

export function resolveOutfitSpriteUrl(
  idOrKey: string | null | undefined,
  explicitUrl?: string | null,
): string {
  if (explicitUrl) return withWorldAssetVersion(explicitUrl);
  const raw = (idOrKey ?? "").trim();
  if (raw.startsWith("/") || raw.startsWith("http")) {
    return withWorldAssetVersion(raw);
  }
  const stripped = raw.replace(/^outfit[_-]/i, "");
  const charaKey = CHARA_KEY_SET.has(stripped) ? stripped : "chara_0";
  return withWorldAssetVersion(
    `/assets/pixel/sprites/super-retro-world/characters/${charaKey}.png`,
  );
}

export function resolvePetSpriteUrl(
  idOrKey: string | null | undefined,
  explicitUrl?: string | null,
): string {
  if (explicitUrl) return withWorldAssetVersion(explicitUrl);
  const raw = (idOrKey ?? "").trim();
  if (raw.startsWith("/") || raw.startsWith("http")) {
    return withWorldAssetVersion(raw);
  }
  const stripped = raw.replace(/^pet[_-]/i, "");
  const exact = ANIMAL_URLS.get(stripped);
  if (exact) return withWorldAssetVersion(exact);
  const fallback = ANIMAL_URLS.get("cat1") ?? "/assets/pixel/sprites/super-retro-world/animals/cat1.png";
  return withWorldAssetVersion(fallback);
}

export function resolveSpriteThumbStyle(
  urlOrSheetKey: string,
  options: AtlasCssSpriteOptions = {},
): Record<string, string> | null {
  return atlasSpriteCssStyle(urlOrSheetKey, {
    assetHref: withWorldAssetVersion,
    ...options,
  });
}

const croppedByAtlasImage = new WeakMap<
  HTMLImageElement,
  Map<string, HTMLCanvasElement>
>();

export async function loadPixelImage(
  url: string,
): Promise<HTMLImageElement | HTMLCanvasElement> {
  const packed = lookupAtlasImage(url);
  if (packed) {
    const atlasImg = await loadSharedWorldImage(packed.canonicalUrl);
    let crops = croppedByAtlasImage.get(atlasImg);
    if (!crops) {
      crops = new Map<string, HTMLCanvasElement>();
      croppedByAtlasImage.set(atlasImg, crops);
    }
    const cached = crops.get(packed.canonicalUrl);
    if (cached) return cached;

    const canvas = document.createElement("canvas");
    canvas.width = packed.w;
    canvas.height = packed.h;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        atlasImg,
        packed.x,
        packed.y,
        packed.w,
        packed.h,
        0,
        0,
        packed.w,
        packed.h,
      );
    }
    crops.set(packed.canonicalUrl, canvas);
    return canvas;
  }
  return loadSharedWorldImage(url, { assetHref: (path) => path, useAtlas: false });
}

const MAX_DYED_CANVAS_CACHE = 128;
const dyedCanvasCache = new Map<string, HTMLCanvasElement>();

export function getDyedSpriteCacheKey(
  spriteUrl: string,
  dyeId?: string | null,
  dye?: Pick<DyeSpec, "hue" | "sat" | "light"> | null,
): string {
  const normalizedId = dyeId?.trim();
  if (normalizedId) return `${spriteUrl}::${normalizedId}`;
  if (dye) return `${spriteUrl}::hsl(${dye.hue},${dye.sat},${dye.light})`;
  return `${spriteUrl}::original`;
}

/**
 * Returns a cached offscreen dyed Canvas keyed by (spriteUrl, dyeId) so 100-student
 * classroom lists avoid repeating per-pixel HSL passes for identical sprite+dye pairs.
 */
export function getCachedDyedSpriteCanvas(
  spriteUrl: string,
  source: HTMLImageElement | HTMLCanvasElement,
  dye: Pick<DyeSpec, "hue" | "sat" | "light">,
  dyeId?: string | null,
): HTMLCanvasElement {
  const key = getDyedSpriteCacheKey(spriteUrl, dyeId, dye);
  const existing = dyedCanvasCache.get(key);
  if (existing) {
    // Refresh insertion order for lightweight LRU eviction.
    dyedCanvasCache.delete(key);
    dyedCanvasCache.set(key, existing);
    return existing;
  }
  const rendered = renderDyedSpriteCanvas(source, dye);
  if (dyedCanvasCache.size >= MAX_DYED_CANVAS_CACHE) {
    const oldestKey = dyedCanvasCache.keys().next().value;
    if (oldestKey !== undefined) dyedCanvasCache.delete(oldestKey);
  }
  dyedCanvasCache.set(key, rendered);
  return rendered;
}

export function clearDyedSpriteCache(): void {
  dyedCanvasCache.clear();
}

export interface DrawFrameOptions {
  col?: number;
  row?: number;
  frameWidth?: number;
  frameHeight?: number;
  scale?: number;
  dye?: Pick<DyeSpec, "hue" | "sat" | "light"> | null;
  spriteUrl?: string;
  dyeId?: string | null;
}

/**
 * Draws a single frame from a 3x4 pixel spritesheet onto a target canvas at integer scale.
 */
export function drawSpriteFrame(
  target: HTMLCanvasElement,
  source: HTMLImageElement | HTMLCanvasElement,
  options: DrawFrameOptions = {},
): void {
  const fw = options.frameWidth ?? SRW_CHARA_FRAME.frameWidth;
  const fh = options.frameHeight ?? SRW_CHARA_FRAME.frameHeight;
  const scale = Math.max(1, Math.round(options.scale ?? 4));
  const col = options.col ?? 1;
  const row = options.row ?? 0;

  let drawable: HTMLImageElement | HTMLCanvasElement = source;
  if (options.dye && !isNeutralDye(options.dye)) {
    const cacheUrl =
      options.spriteUrl?.trim() ||
      (source instanceof HTMLImageElement ? source.currentSrc || source.src : "");
    drawable = cacheUrl
      ? getCachedDyedSpriteCanvas(cacheUrl, source, options.dye, options.dyeId)
      : renderDyedSpriteCanvas(source, options.dye);
  }

  const outW = fw * scale;
  const outH = fh * scale;
  if (target.width !== outW) target.width = outW;
  if (target.height !== outH) target.height = outH;

  const ctx = target.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(drawable, col * fw, row * fh, fw, fh, 0, 0, outW, outH);
}
