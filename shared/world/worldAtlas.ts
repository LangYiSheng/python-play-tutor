import { withWorldAssetVersion } from "./srwAssets.config";
import rawAtlasManifest from "./worldAtlases.json";

export type WorldAtlasId = "world_props" | "world_characters" | "world_creatures";

export interface WorldAtlasMeta {
  key: string;
  url: string;
  width: number;
  height: number;
}

export interface WorldAtlasImageRect {
  atlas: WorldAtlasId;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WorldAtlasSheetRect extends WorldAtlasImageRect {
  url: string;
  fw: number;
  fh: number;
  cols: number;
  rows: number;
}

export interface WorldAtlasManifest {
  version: number;
  atlases: Record<WorldAtlasId, WorldAtlasMeta>;
  images: Record<string, WorldAtlasImageRect>;
  sheets: Record<string, WorldAtlasSheetRect>;
}

export interface ResolvedAtlasImage extends WorldAtlasImageRect {
  canonicalUrl: string;
  atlasKey: string;
  atlasUrl: string;
  atlasWidth: number;
  atlasHeight: number;
}

export interface ResolvedAtlasSheet extends WorldAtlasSheetRect {
  key: string;
  atlasKey: string;
  atlasUrl: string;
  atlasWidth: number;
  atlasHeight: number;
}

export interface ResolvedDrawableRect {
  image: HTMLImageElement;
  x: number;
  y: number;
  w: number;
  h: number;
  packed: boolean;
}

export const WORLD_ATLASES: WorldAtlasManifest =
  rawAtlasManifest as unknown as WorldAtlasManifest;

export const ALL_WORLD_ATLAS_IDS: readonly WorldAtlasId[] = [
  "world_props",
  "world_characters",
  "world_creatures",
] as const;

export const PORTAL_MARKER_CANONICAL_URL = "/assets/pixel/ui/portal-chevron-up.png" as const;
export const GLOW_SOFT_CANONICAL_URL = "/assets/pixel/effects/light/glow_soft.png" as const;

const sheetsByUrl = new Map<string, ResolvedAtlasSheet>();
const sheetsByKey = new Map<string, ResolvedAtlasSheet>();
const imagesByUrl = new Map<string, ResolvedAtlasImage>();

for (const [url, rect] of Object.entries(WORLD_ATLASES.images)) {
  const meta = WORLD_ATLASES.atlases[rect.atlas];
  if (!meta) continue;
  imagesByUrl.set(url, {
    ...rect,
    canonicalUrl: url,
    atlasKey: meta.key,
    atlasUrl: meta.url,
    atlasWidth: meta.width,
    atlasHeight: meta.height,
  });
}

for (const [key, sheet] of Object.entries(WORLD_ATLASES.sheets)) {
  const meta = WORLD_ATLASES.atlases[sheet.atlas];
  if (!meta) continue;
  const resolved: ResolvedAtlasSheet = {
    ...sheet,
    key,
    atlasKey: meta.key,
    atlasUrl: meta.url,
    atlasWidth: meta.width,
    atlasHeight: meta.height,
  };
  sheetsByKey.set(key, resolved);
  sheetsByUrl.set(sheet.url, resolved);
}

export function normalizeWorldAssetUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return trimmed;
  let pathOnly = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathOnly = new URL(trimmed).pathname;
    } catch {
      pathOnly = trimmed;
    }
  } else {
    const queryIdx = trimmed.search(/[?#]/);
    pathOnly = queryIdx >= 0 ? trimmed.slice(0, queryIdx) : trimmed;
  }
  if (pathOnly.startsWith("assets/")) return `/${pathOnly}`;
  return pathOnly;
}

export function lookupAtlasImage(url: string): ResolvedAtlasImage | null {
  const canonical = normalizeWorldAssetUrl(url);
  if (!canonical) return null;
  const direct = imagesByUrl.get(canonical);
  if (direct) return direct;
  const sheet = sheetsByUrl.get(canonical);
  if (sheet) {
    return {
      atlas: sheet.atlas,
      x: sheet.x,
      y: sheet.y,
      w: sheet.w,
      h: sheet.h,
      canonicalUrl: sheet.url,
      atlasKey: sheet.atlasKey,
      atlasUrl: sheet.atlasUrl,
      atlasWidth: sheet.atlasWidth,
      atlasHeight: sheet.atlasHeight,
    };
  }
  return null;
}

export function lookupAtlasSheet(sheetKey: string): ResolvedAtlasSheet | null {
  return sheetsByKey.get(sheetKey) ?? null;
}

export function lookupAtlasSheetByUrl(url: string): ResolvedAtlasSheet | null {
  const canonical = normalizeWorldAssetUrl(url);
  if (!canonical) return null;
  return sheetsByUrl.get(canonical) ?? null;
}

export function atlasSheetFrameName(sheetKey: string, frameIndex: number): string {
  return `${sheetKey}#${frameIndex}`;
}

export function atlasSheetFrameRect(
  sheet: Pick<WorldAtlasSheetRect, "x" | "y" | "fw" | "fh" | "cols">,
  frameIndex: number,
): { x: number; y: number; w: number; h: number } {
  const safeIdx = Math.max(0, Math.trunc(frameIndex));
  const col = safeIdx % sheet.cols;
  const row = Math.floor(safeIdx / sheet.cols);
  return {
    x: sheet.x + col * sheet.fw,
    y: sheet.y + row * sheet.fh,
    w: sheet.fw,
    h: sheet.fh,
  };
}

export function resolveBackingAssetUrl(url: string): string {
  const hit = lookupAtlasImage(url);
  return hit ? hit.atlasUrl : url;
}

export interface AtlasCssSpriteOptions {
  col?: number;
  row?: number;
  scale?: number;
  maxSize?: number;
  assetHref?: (path: string) => string;
}

/**
 * Synchronously computes CSS background-clipping styles for any static sprite
 * or spritesheet frame packed into worldAtlases.json.
 */
export function atlasSpriteCssStyle(
  urlOrSheetKey: string,
  options: AtlasCssSpriteOptions = {},
): Record<string, string> | null {
  const hrefFn = options.assetHref ?? withWorldAssetVersion;
  const sheet =
    lookupAtlasSheet(urlOrSheetKey) ?? lookupAtlasSheetByUrl(urlOrSheetKey);

  let atlasUrl: string;
  let atlasWidth: number;
  let atlasHeight: number;
  let sx: number;
  let sy: number;
  let sw: number;
  let sh: number;

  if (sheet) {
    const col = Math.max(0, Math.min(sheet.cols - 1, Math.trunc(options.col ?? 1)));
    const row = Math.max(0, Math.min(sheet.rows - 1, Math.trunc(options.row ?? 0)));
    atlasUrl = sheet.atlasUrl;
    atlasWidth = sheet.atlasWidth;
    atlasHeight = sheet.atlasHeight;
    sx = sheet.x + col * sheet.fw;
    sy = sheet.y + row * sheet.fh;
    sw = sheet.fw;
    sh = sheet.fh;
  } else {
    const img = lookupAtlasImage(urlOrSheetKey);
    if (!img) return null;
    atlasUrl = img.atlasUrl;
    atlasWidth = img.atlasWidth;
    atlasHeight = img.atlasHeight;
    sx = img.x;
    sy = img.y;
    sw = img.w;
    sh = img.h;
  }

  let scale = options.scale;
  if (scale === undefined) {
    if (options.maxSize && options.maxSize > 0) {
      const maxDim = Math.max(sw, sh, 1);
      scale = Math.max(1, Math.min(3, Math.floor((options.maxSize / maxDim) * 2) / 2));
    } else {
      scale = 1;
    }
  }

  return {
    width: `${Math.round(sw * scale)}px`,
    height: `${Math.round(sh * scale)}px`,
    backgroundImage: `url("${hrefFn(atlasUrl)}")`,
    backgroundRepeat: "no-repeat",
    backgroundPosition: `${-Math.round(sx * scale)}px ${-Math.round(sy * scale)}px`,
    backgroundSize: `${Math.round(atlasWidth * scale)}px ${Math.round(atlasHeight * scale)}px`,
  };
}

// ---------------------------------------------------------------------------
// Shared decoded 2D image cache (used by mapRender, previewRenderer, pixelPreview)
// ---------------------------------------------------------------------------

const MAX_SHARED_IMAGE_CACHE = 160;
const DEFAULT_CONCURRENCY = 6;

const sharedDecodedImages = new Map<string, HTMLImageElement>();
const sharedInFlightImages = new Map<string, Promise<HTMLImageElement>>();
let sharedCacheEpoch = 0;

function createSharedAbortError(): DOMException {
  return new DOMException("地图素材加载已取消", "AbortError");
}

function touchSharedImageLru(key: string, image: HTMLImageElement): void {
  if (sharedDecodedImages.has(key)) sharedDecodedImages.delete(key);
  sharedDecodedImages.set(key, image);
  while (sharedDecodedImages.size > MAX_SHARED_IMAGE_CACHE) {
    const oldest = sharedDecodedImages.keys().next().value;
    if (oldest === undefined) break;
    sharedDecodedImages.delete(oldest);
  }
}

export function getSharedWorldImageCacheEpoch(): number {
  return sharedCacheEpoch;
}

export function clearSharedWorldImageCache(): void {
  sharedCacheEpoch += 1;
  sharedDecodedImages.clear();
  sharedInFlightImages.clear();
}

function raceSharedAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createSharedAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createSharedAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function loadRawSharedImage(
  href: string,
  callerEpoch = sharedCacheEpoch,
): Promise<HTMLImageElement> {
  if (callerEpoch === sharedCacheEpoch) {
    const hit = sharedDecodedImages.get(href);
    if (hit) {
      touchSharedImageLru(href, hit);
      return Promise.resolve(hit);
    }
    const existing = sharedInFlightImages.get(href);
    if (existing) return existing;
  }

  let settleResolve!: (img: HTMLImageElement) => void;
  let settleReject!: (err: Error) => void;
  const pending = new Promise<HTMLImageElement>((resolve, reject) => {
    settleResolve = resolve;
    settleReject = reject;
  });

  if (callerEpoch === sharedCacheEpoch) {
    sharedInFlightImages.set(href, pending);
  }

  const image = new Image();
  if (!href.startsWith("data:") && !href.startsWith("blob:")) {
    image.crossOrigin = "anonymous";
  }
  image.onload = () => {
    image.onload = null;
    image.onerror = null;
    if (sharedInFlightImages.get(href) === pending) {
      sharedInFlightImages.delete(href);
    }
    if (callerEpoch === sharedCacheEpoch) {
      touchSharedImageLru(href, image);
    }
    settleResolve(image);
  };
  image.onerror = () => {
    image.onload = null;
    image.onerror = null;
    if (sharedInFlightImages.get(href) === pending) {
      sharedInFlightImages.delete(href);
    }
    settleReject(new Error(`无法加载像素资源：${href}`));
  };
  image.src = href;
  return pending;
}

export interface LoadSharedImageOptions {
  assetHref?: (path: string) => string;
  signal?: AbortSignal;
  useAtlas?: boolean;
}

export function loadSharedWorldImage(
  rawUrl: string,
  options: LoadSharedImageOptions = {},
): Promise<HTMLImageElement> {
  const backingUrl =
    options.useAtlas === false ? rawUrl : resolveBackingAssetUrl(rawUrl);
  const hrefFn = options.assetHref ?? withWorldAssetVersion;
  const href = hrefFn(backingUrl);
  return raceSharedAbort(loadRawSharedImage(href, sharedCacheEpoch), options.signal);
}

export interface LoadSharedImagesBoundedOptions {
  assetHref?: (path: string) => string;
  signal?: AbortSignal;
  concurrency?: number;
  ignoreErrors?: boolean;
  useAtlas?: boolean;
  cacheEpoch?: number;
}

/**
 * Resolves logical asset URLs onto their packed backing atlas URLs, deduplicates
 * them, and downloads with bounded concurrency (default 6).
 *
 * The returned map is keyed by backing URL (atlas URL when packed, or original
 * logical URL when unpacked). Use `resolveSharedDrawable(logicalUrl, map)` to
 * read the exact source image + rectangle.
 */
export async function loadSharedWorldImagesBounded(
  urls: readonly string[],
  options: LoadSharedImagesBoundedOptions = {},
): Promise<Map<string, HTMLImageElement>> {
  const result = new Map<string, HTMLImageElement>();
  if (!urls.length) return result;
  const callerEpoch = options.cacheEpoch ?? sharedCacheEpoch;
  const hrefFn = options.assetHref ?? withWorldAssetVersion;
  const useAtlas = options.useAtlas !== false;

  const uniqueBackingUrls: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    if (!url) continue;
    const backing = useAtlas ? resolveBackingAssetUrl(url) : url;
    if (!seen.has(backing)) {
      seen.add(backing);
      uniqueBackingUrls.push(backing);
    }
  }
  if (!uniqueBackingUrls.length) return result;

  let nextIndex = 0;
  const concurrency = Math.max(1, Math.trunc(options.concurrency ?? DEFAULT_CONCURRENCY));
  const workerCount = Math.min(concurrency, uniqueBackingUrls.length);

  const runWorker = async () => {
    while (nextIndex < uniqueBackingUrls.length) {
      if (options.signal?.aborted) throw createSharedAbortError();
      const backingUrl = uniqueBackingUrls[nextIndex++]!;
      try {
        const img = await raceSharedAbort(
          loadRawSharedImage(hrefFn(backingUrl), callerEpoch),
          options.signal,
        );
        result.set(backingUrl, img);
      } catch (err) {
        if (
          options.signal?.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          throw err;
        }
        if (!options.ignoreErrors) throw err;
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return result;
}

export function resolveSharedDrawable(
  logicalUrl: string,
  loadedImages: ReadonlyMap<string, HTMLImageElement>,
): ResolvedDrawableRect | null {
  const packed = lookupAtlasImage(logicalUrl);
  if (packed) {
    const atlasImg = loadedImages.get(packed.atlasUrl);
    if (atlasImg) {
      return {
        image: atlasImg,
        x: packed.x,
        y: packed.y,
        w: packed.w,
        h: packed.h,
        packed: true,
      };
    }
  }
  const direct =
    loadedImages.get(logicalUrl) ?? loadedImages.get(normalizeWorldAssetUrl(logicalUrl));
  if (!direct) return null;
  return {
    image: direct,
    x: 0,
    y: 0,
    w: direct.naturalWidth || direct.width,
    h: direct.naturalHeight || direct.height,
    packed: false,
  };
}
