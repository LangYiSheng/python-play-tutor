import {
  THEME_MAP,
  decodeBlockedBitset,
  loadChapterAtlasManifest,
  renderChapterMapPreview,
  type ChapterCompiledMap,
  type ChapterMapConfig,
  type GeneratedTiledMap,
} from "../../../../shared/world/chapterMap";
import { withWorldAssetVersion } from "../../../../shared/world/srwAssets.config";
import { paintMapPreview } from "../../game/config/worldRender";
import { getOrBuildChapterMapBundle } from "../../game/world/chapterMapRuntime";
import { getWorldMap, type WorldStageContext } from "../../game/config/worldConfig";
import { INDOOR_FALLBACK_HEX, TOWN_THEME_PALETTES } from "./palette";
import { TOWN_TILE_PX } from "./edgeSampler";
import type { RegionThemeId, TownCacheEntry } from "./types";

export const MAX_TOWN_LRU = 2;

const MARKET_HUB_MAP_URL = "/assets/maps/market_hub.json";
const MARKET_HUB_META_URL = "/assets/maps/market_hub_meta.json";

export function isOutdoorMapKey(mapKey: string | null | undefined): boolean {
  return mapKey === "town_hub" || mapKey === "market_hub";
}

export interface TownLoadRequest {
  cacheKey: string;
  mapKey: string;
  chapterId: number | null;
  theme: RegionThemeId;
  stageContext: WorldStageContext;
  proceduralSpec: {
    chapterId: number | null;
    mapRevision: number;
    orderIndex: number;
    chapterTitle: string;
    config: ChapterMapConfig;
    serverCompiled: ChapterCompiledMap | null;
  } | null;
}

const cacheMap = new Map<string, TownCacheEntry>();
let cachedMarketHubData: { tiledMap: GeneratedTiledMap; townMeta: Record<string, unknown> } | null =
  null;
let activeOwnerKey = "";
let activeLoadSeq = 0;
let activeController: AbortController | null = null;
let decodedCountForMetrics = 0;

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function disposeEntry(entry: TownCacheEntry | undefined) {
  if (!entry) return;
  releaseCanvas(entry.canvas);
  releaseCanvas(entry.mipCanvas);
  if (entry.apron) {
    releaseCanvas(entry.apron.fCanvas);
    if (entry.apron.nStrips) {
      releaseCanvas(entry.apron.nStrips.top.canvas);
      releaseCanvas(entry.apron.nStrips.bottom.canvas);
      releaseCanvas(entry.apron.nStrips.left.canvas);
      releaseCanvas(entry.apron.nStrips.right.canvas);
    }
    entry.apron = null;
  }
  entry.mipCanvas = null;
  entry.edgeSample = null;
  entry.navGrid = null;
}

export function touchTownLru(key: string, entry: TownCacheEntry): void {
  if (cacheMap.has(key)) cacheMap.delete(key);
  cacheMap.set(key, entry);
  while (cacheMap.size > MAX_TOWN_LRU) {
    const oldestKey = cacheMap.keys().next().value;
    if (oldestKey === undefined) break;
    const old = cacheMap.get(oldestKey);
    cacheMap.delete(oldestKey);
    disposeEntry(old);
  }
}

export function getCachedTownEntry(key: string): TownCacheEntry | null {
  const hit = cacheMap.get(key);
  if (!hit) return null;
  touchTownLru(key, hit);
  return hit;
}

export function getTownCacheKeys(): string[] {
  return [...cacheMap.keys()];
}

export function getTownCacheSize(): number {
  return cacheMap.size;
}

export function getTownDecodeCount(): number {
  return decodedCountForMetrics;
}

export function cancelPendingTownLoad(): void {
  activeLoadSeq++;
  activeController?.abort();
  activeController = null;
}

export function isTownLoadCurrent(seq: number): boolean {
  return seq === activeLoadSeq;
}

export function clearTownPreviewCache(): void {
  cancelPendingTownLoad();
  for (const entry of cacheMap.values()) {
    disposeEntry(entry);
  }
  cacheMap.clear();
  cachedMarketHubData = null;
  decodedCountForMetrics = 0;
}

export function syncMapCacheOwner(ownerKey: string): boolean {
  if (activeOwnerKey === ownerKey) return false;
  activeOwnerKey = ownerKey;
  clearTownPreviewCache();
  return true;
}

async function loadMarketHubPreviewData(
  signal: AbortSignal,
): Promise<{ tiledMap: GeneratedTiledMap; townMeta: Record<string, unknown> }> {
  if (cachedMarketHubData) {
    if (signal.aborted) throw new DOMException("地图预览已取消", "AbortError");
    return cachedMarketHubData;
  }
  const mapHref = withWorldAssetVersion(MARKET_HUB_MAP_URL);
  const metaHref = withWorldAssetVersion(MARKET_HUB_META_URL);
  const [mapRes, metaRes] = await Promise.all([
    fetch(mapHref, { signal }),
    fetch(metaHref, { signal }),
  ]);
  if (!mapRes.ok || !metaRes.ok) {
    throw new Error("无法加载松荫集预览数据。");
  }
  const [tiledMap, townMeta] = (await Promise.all([mapRes.json(), metaRes.json()])) as [
    GeneratedTiledMap,
    Record<string, unknown>,
  ];
  cachedMarketHubData = { tiledMap, townMeta };
  return cachedMarketHubData;
}

export async function loadMarketPreviewEntry(
  options: { inRegionView?: boolean; cacheKey?: string } = {},
): Promise<{ entry: TownCacheEntry; seq: number; fromCache: boolean }> {
  if (options.inRegionView) {
    throw new Error("地区图视图期间禁止解码小镇位图。");
  }

  const cacheKey = options.cacheKey ?? "fixed:market_hub";
  cancelPendingTownLoad();
  const seq = activeLoadSeq;
  const existing = getCachedTownEntry(cacheKey);
  if (existing) {
    return { entry: existing, seq, fromCache: true };
  }

  const controller = new AbortController();
  activeController = controller;
  const signal = controller.signal;

  const [manifest, { tiledMap, townMeta }] = await Promise.all([
    loadChapterAtlasManifest(signal),
    loadMarketHubPreviewData(signal),
  ]);
  if (!isTownLoadCurrent(seq) || signal.aborted) {
    throw new DOMException("地图预览已取消", "AbortError");
  }

  const widthTiles = Number(townMeta.width) || tiledMap.width || 40;
  const heightTiles = Number(townMeta.height) || tiledMap.height || 32;
  const navGrid = Array.isArray(townMeta.navGrid)
    ? Uint8Array.from(townMeta.navGrid as number[])
    : null;

  const offscreen = document.createElement("canvas");
  offscreen.width = widthTiles * TOWN_TILE_PX;
  offscreen.height = heightTiles * TOWN_TILE_PX;

  await renderChapterMapPreview(offscreen, {
    tiledMap,
    townMeta,
    manifest,
    bounds: { x: 0, y: 0, width: widthTiles, height: heightTiles },
    timeOfDay: "day",
    signal,
  });

  if (!isTownLoadCurrent(seq) || signal.aborted) {
    releaseCanvas(offscreen);
    throw new DOMException("地图预览已取消", "AbortError");
  }

  decodedCountForMetrics++;
  const entry: TownCacheEntry = {
    key: cacheKey,
    mapKey: "market_hub",
    chapterId: null,
    theme: "fixed_hub",
    isOutdoor: true,
    W: widthTiles,
    H: heightTiles,
    canvas: offscreen,
    compiled: null,
    navGrid,
    mipCanvas: null,
    edgeSample: null,
    indoorFallbackHex: null,
    apron: null,
  };
  touchTownLru(cacheKey, entry);
  return { entry, seq, fromCache: false };
}

export async function loadTownPreviewEntry(
  req: TownLoadRequest,
  options: { inRegionView?: boolean } = {},
): Promise<{ entry: TownCacheEntry; seq: number; fromCache: boolean }> {
  if (req.mapKey === "market_hub") {
    return loadMarketPreviewEntry({
      inRegionView: options.inRegionView,
      cacheKey: req.cacheKey,
    });
  }

  if (options.inRegionView) {
    throw new Error("地区图视图期间禁止解码小镇位图。");
  }

  cancelPendingTownLoad();
  const seq = activeLoadSeq;
  const existing = getCachedTownEntry(req.cacheKey);
  if (existing) {
    return { entry: existing, seq, fromCache: true };
  }

  const controller = new AbortController();
  activeController = controller;
  const signal = controller.signal;

  const isOutdoor = isOutdoorMapKey(req.mapKey);
  let widthTiles = 56;
  let heightTiles = 44;
  let compiled: ChapterCompiledMap | null = null;
  let navGrid: Uint8Array | null = null;

  const offscreen = document.createElement("canvas");

  if (isOutdoor && req.proceduralSpec) {
    const spec = req.proceduralSpec;
    const manifest = await loadChapterAtlasManifest(signal);
    if (!isTownLoadCurrent(seq) || signal.aborted) {
      throw new DOMException("地图预览已取消", "AbortError");
    }
    const bundle = getOrBuildChapterMapBundle(
      {
        chapterId: spec.chapterId,
        mapRevision: spec.mapRevision,
        chapterIndex: spec.orderIndex >= 2 ? spec.orderIndex : 2,
        chapterTitle: spec.chapterTitle,
        config: spec.config,
      },
      manifest,
    );
    compiled = spec.serverCompiled ?? bundle.compiled;
    widthTiles = bundle.townMeta.width as number;
    heightTiles = bundle.townMeta.height as number;
    if (Array.isArray(bundle.townMeta.navGrid)) {
      navGrid = Uint8Array.from(bundle.townMeta.navGrid as number[]);
      if (compiled?.blocked_b64) {
        const blocked = decodeBlockedBitset(compiled.blocked_b64, widthTiles, heightTiles);
        for (let i = 0; i < Math.min(navGrid.length, blocked.length); i++) {
          if (blocked[i] === 1) navGrid[i] = 9;
        }
      }
    }
    offscreen.width = widthTiles * TOWN_TILE_PX;
    offscreen.height = heightTiles * TOWN_TILE_PX;
    const timeOfDay = THEME_MAP[spec.config.theme]?.defaultTime === "night" ? "night" : "day";
    await renderChapterMapPreview(offscreen, {
      tiledMap: bundle.tiledMap,
      townMeta: bundle.townMeta,
      manifest,
      bounds: { x: 0, y: 0, width: widthTiles, height: heightTiles },
      timeOfDay,
      signal,
    });
  } else {
    const worldMap = getWorldMap(req.mapKey, { stageContext: req.stageContext });
    widthTiles = worldMap.width;
    heightTiles = worldMap.height;
    offscreen.width = widthTiles * TOWN_TILE_PX;
    offscreen.height = heightTiles * TOWN_TILE_PX;
    await paintMapPreview(offscreen, req.mapKey, signal, {
      x: 0,
      y: 0,
      width: widthTiles,
      height: heightTiles,
    }, undefined, {
      cacheBitmap: false,
      background: isOutdoor ? TOWN_THEME_PALETTES[req.theme].grassHex[1] : INDOOR_FALLBACK_HEX,
    });
  }

  if (!isTownLoadCurrent(seq) || signal.aborted) {
    releaseCanvas(offscreen);
    throw new DOMException("地图预览已取消", "AbortError");
  }

  decodedCountForMetrics++;
  const entry: TownCacheEntry = {
    key: req.cacheKey,
    mapKey: req.mapKey,
    chapterId: req.chapterId,
    theme: req.theme,
    isOutdoor,
    W: widthTiles,
    H: heightTiles,
    canvas: offscreen,
    compiled,
    navGrid,
    mipCanvas: null,
    edgeSample: null,
    indoorFallbackHex: null,
    apron: null,
  };
  touchTownLru(req.cacheKey, entry);
  return { entry, seq, fromCache: false };
}
