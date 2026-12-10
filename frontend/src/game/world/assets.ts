import type Phaser from "phaser";
import type { CottageDecorState, MarketAppearance } from "../../shared/marketTypes";
import { api } from "../../shared/api";
import type { GeneratedTiledMap } from "../../../../shared/world/chapterMap";
import {
  ALL_WORLD_ATLAS_IDS,
  lookupAtlasImage,
  lookupAtlasSheet,
  lookupAtlasSheetByUrl,
} from "../../../../shared/world/worldAtlas";
import { worldConfig } from "../config/worldConfig";
import { mapTextureUrls, parseRenderMap } from "../config/worldRender";
import {
  SRW_ANIMALS,
  SRW_ANIMS,
  SRW_ATLAS_MANIFEST_URL,
  SRW_CHARA_FRAME,
  SRW_CHARA_KEYS,
  SRW_DOORS,
  SRW_FARMERS,
  SRW_TILESET_KEY,
  SRW_TILESET_URL,
  SRW_WATER_ANIM_URL,
  withWorldAssetVersion,
} from "../config/srwAssets.config";
import {
  WORLD_ATLAS_KEYS,
  atlasQueueToken,
  hasSheetSprite,
  hasStaticSprite,
  queueCoreWorldAtlases,
  queueWorldAtlas,
  textureKey,
} from "./atlasRuntime";
import {
  getOrBuildChapterMapBundle,
  resolveActiveTownMap,
} from "./chapterMapRuntime";
import { chapterResidentTextures } from "./chapterResidents";
import {
  buildCatalogMap,
  layoutItemsFromDecor,
  normalizeCottageAssetUrl,
  resolveFurnitureAsset,
} from "./cottageEditorBridge";
import { resolveAppearanceData } from "./playerVisuals";
import { TOWN_HUB_META_URL, type SrwAtlasManifest, type TownMeta } from "./townMeta";
import type {
  MarketTownMeta,
  WorldCallbacks,
  WorldSceneSurface,
  WorldState,
} from "./types";

export { textureKey } from "./atlasRuntime";
export const SRW_WATER_ANIM_KEY = "srw_water_anim";
export const MARKET_HUB_META_URL = "/assets/maps/market_hub_meta.json" as const;

const FARMING_TILESET_URL =
  "/assets/pixel/tilesets/super-retro-world/farming_source.png" as const;
const SRW_CHARA_KEY_SET = new Set<string>(SRW_CHARA_KEYS);
const COTTAGE_WALL_ASSETS = [
  "/assets/pixel/props/market/code_frame_empty.png",
  "/assets/pixel/props/market/code_frame_filled.png",
  "/assets/pixel/props/market/trophy_diploma.png",
  "/assets/pixel/props/market/trophy_medal.png",
  "/assets/pixel/props/market/trophy_zen_box.png",
] as const;

const INDOOR_MARKET_CHARAS: Readonly<Record<string, readonly string[]>> = {
  market_tailor: ["chara_22"],
  market_academy: ["chara_23", "chara_25"],
};

const IDLE_PREWARM_MAP_KEYS = [
  "library",
  "workshop",
  "arena",
  "mayor_hall",
  "market_hub",
  "market_tailor",
  "market_academy",
  "market_cottage",
  "town_hub",
] as const;

const idlePrewarmKeys = new WeakMap<WorldSceneSurface, Set<string>>();

function charaQueueToken(key: string): string {
  return `chara:${key}`;
}

function sharedQueueToken(key: string): string {
  return `shared:${key}`;
}

function jsonQueueToken(key: string): string {
  return `json:${key}`;
}

function clearFailedQueueEntry(scene: WorldSceneSurface, fileKey: string): void {
  scene.queuedTextures.delete(fileKey);
  if (fileKey.startsWith("world-image:")) {
    scene.queuedTextures.delete(fileKey.slice("world-image:".length));
  }
  scene.queuedTextures.delete(charaQueueToken(fileKey));
  scene.queuedTextures.delete(sharedQueueToken(fileKey));
  scene.queuedTextures.delete(jsonQueueToken(fileKey));
  for (const atlasId of ALL_WORLD_ATLAS_IDS) {
    const token = atlasQueueToken(atlasId);
    if (fileKey === WORLD_ATLAS_KEYS[atlasId] || fileKey === token) {
      scene.queuedTextures.delete(token);
    }
  }
}

function unmarkIdlePrewarmKeys(
  scene: WorldSceneSurface,
  keys: Iterable<string>,
): void {
  const tracked = idlePrewarmKeys.get(scene);
  if (!tracked || tracked.size === 0) return;
  for (const key of keys) {
    tracked.delete(key);
  }
}

export function queueCharaSprite(
  scene: WorldSceneSurface,
  charaKey: string,
  retryMissing = false,
): boolean {
  if (!SRW_CHARA_KEY_SET.has(charaKey) || hasSheetSprite(scene, charaKey)) {
    return false;
  }
  const packed = lookupAtlasSheet(charaKey);
  if (packed) {
    return queueWorldAtlas(scene, packed.atlas, retryMissing);
  }
  const token = charaQueueToken(charaKey);
  if (scene.queuedTextures.has(token) && !retryMissing) return false;
  scene.queuedTextures.add(token);
  scene.load.spritesheet(
    charaKey,
    withWorldAssetVersion(
      `/assets/pixel/sprites/super-retro-world/characters/${charaKey}.png`,
    ),
    SRW_CHARA_FRAME,
  );
  return true;
}

function queueAnimalSprite(
  scene: WorldSceneSurface,
  animalKey: string,
  retryMissing = false,
): boolean {
  const spec = (
    SRW_ANIMALS as Readonly<
      Record<string, { url: string; frameWidth: number; frameHeight: number }>
    >
  )[animalKey];
  if (!spec || hasSheetSprite(scene, animalKey)) return false;
  const packed = lookupAtlasSheet(animalKey);
  if (packed) {
    return queueWorldAtlas(scene, packed.atlas, retryMissing);
  }
  const token = sharedQueueToken(animalKey);
  if (scene.queuedTextures.has(token) && !retryMissing) return false;
  scene.queuedTextures.add(token);
  scene.load.spritesheet(animalKey, withWorldAssetVersion(spec.url), {
    frameWidth: spec.frameWidth,
    frameHeight: spec.frameHeight,
  });
  return true;
}

function clearMissingAtlasQueueTokens(scene: WorldSceneSurface): void {
  for (const atlasId of ALL_WORLD_ATLAS_IDS) {
    if (!scene.textures.exists(WORLD_ATLAS_KEYS[atlasId])) {
      scene.queuedTextures.delete(atlasQueueToken(atlasId));
    }
  }
}

function clearMissingOutdoorTilesetTokens(scene: WorldSceneSurface): void {
  if (!scene.textures.exists(SRW_TILESET_KEY)) {
    scene.queuedTextures.delete(sharedQueueToken(SRW_TILESET_KEY));
  }
  if (!scene.textures.exists(SRW_WATER_ANIM_KEY)) {
    scene.queuedTextures.delete(sharedQueueToken(SRW_WATER_ANIM_KEY));
  }
}

function queueAppearanceTextures(
  scene: WorldSceneSurface,
  appearance?: MarketAppearance | null,
  retryMissing = false,
): boolean {
  const queuedAtlases = new Set<string>();
  const queueCharaOnce = (key: string) => {
    const packed = lookupAtlasSheet(key);
    if (packed) {
      if (queuedAtlases.has(packed.atlas)) return false;
      queuedAtlases.add(packed.atlas);
    }
    return queueCharaSprite(scene, key, retryMissing);
  };
  let queued = queueCharaOnce("chara_0");
  const resolved = resolveAppearanceData(appearance);
  if (resolved.baseSpriteKey !== "chara_0") {
    queued = queueCharaOnce(resolved.baseSpriteKey) || queued;
  }
  if (resolved.petSpriteKey) {
    const packed = lookupAtlasSheet(resolved.petSpriteKey);
    if (!packed || !queuedAtlases.has(packed.atlas)) {
      if (packed) queuedAtlases.add(packed.atlas);
      queued = queueAnimalSprite(scene, resolved.petSpriteKey, retryMissing) || queued;
    }
  }
  return queued;
}

function queueOutdoorSharedSprites(
  scene: WorldSceneSurface,
  includeFarmers: boolean,
  retryMissing = false,
): boolean {
  let queued = false;
  const queuedAtlases = new Set<string>();
  const queueImage = (key: string, url: string) => {
    if (scene.textures.exists(key)) return;
    const token = sharedQueueToken(key);
    if (scene.queuedTextures.has(token) && !retryMissing) return;
    scene.queuedTextures.add(token);
    scene.load.image(key, withWorldAssetVersion(url));
    queued = true;
  };
  const queueSheet = (
    key: string,
    spec: { url: string; frameWidth: number; frameHeight: number },
  ) => {
    if (hasSheetSprite(scene, key)) return;
    const packed = lookupAtlasSheet(key);
    if (packed) {
      if (!queuedAtlases.has(packed.atlas)) {
        queuedAtlases.add(packed.atlas);
        if (queueWorldAtlas(scene, packed.atlas, retryMissing)) queued = true;
      }
      return;
    }
    const token = sharedQueueToken(key);
    if (scene.queuedTextures.has(token) && !retryMissing) return;
    scene.queuedTextures.add(token);
    scene.load.spritesheet(key, withWorldAssetVersion(spec.url), {
      frameWidth: spec.frameWidth,
      frameHeight: spec.frameHeight,
    });
    queued = true;
  };

  queueImage(SRW_TILESET_KEY, SRW_TILESET_URL);
  queueImage(SRW_WATER_ANIM_KEY, SRW_WATER_ANIM_URL);
  for (const [key, spec] of Object.entries(SRW_DOORS)) queueSheet(key, spec);
  for (const [key, spec] of Object.entries(SRW_ANIMS)) queueSheet(key, spec);
  if (includeFarmers) {
    for (const [key, spec] of Object.entries(SRW_FARMERS)) queueSheet(key, spec);
  }
  for (const [key, spec] of Object.entries(SRW_ANIMALS)) queueSheet(key, spec);
  return queued;
}

function queueIndoorMarketCharas(
  scene: WorldSceneSurface,
  mapKey: string,
  retryMissing = false,
): boolean {
  let queued = false;
  const queuedAtlases = new Set<string>();
  for (const key of INDOOR_MARKET_CHARAS[mapKey] ?? []) {
    const packed = lookupAtlasSheet(key);
    if (packed) {
      if (queuedAtlases.has(packed.atlas)) continue;
      queuedAtlases.add(packed.atlas);
    }
    if (queueCharaSprite(scene, key, retryMissing)) queued = true;
  }
  return queued;
}

function collectPlacedCottageUrls(decor?: CottageDecorState | null): string[] {
  const urls = new Set<string>(COTTAGE_WALL_ASSETS);
  if (!decor) return Array.from(urls);
  const catalog = buildCatalogMap();
  for (const item of layoutItemsFromDecor(decor)) {
    const spec = catalog[item.item_id];
    if (!spec) continue;
    const asset = resolveFurnitureAsset(spec, item.variant);
    urls.add(normalizeCottageAssetUrl(asset.url));
  }
  return Array.from(urls);
}

function queueImageUrls(
  scene: WorldSceneSurface,
  urls: Iterable<string>,
  retryMissing = false,
): boolean {
  let queued = false;
  const queuedAtlases = new Set<string>();
  for (const url of urls) {
    if (!url || hasStaticSprite(scene, url)) continue;
    const packed = lookupAtlasImage(url);
    if (packed) {
      if (!queuedAtlases.has(packed.atlas)) {
        queuedAtlases.add(packed.atlas);
        if (queueWorldAtlas(scene, packed.atlas, retryMissing)) queued = true;
      }
      continue;
    }
    const key = textureKey(url);
    if (scene.textures.exists(key)) continue;
    if (scene.queuedTextures.has(url) && !retryMissing) continue;
    scene.queuedTextures.add(url);
    scene.load.image(key, withWorldAssetVersion(url));
    queued = true;
  }
  return queued;
}

function queueJsonAsset(
  scene: WorldSceneSurface,
  cacheKey: string,
  url: string,
  retryMissing = false,
): boolean {
  if (scene.cache.json.exists(cacheKey)) return false;
  const token = jsonQueueToken(cacheKey);
  if (scene.queuedTextures.has(token) && !retryMissing) return false;
  scene.queuedTextures.add(token);
  scene.load.json(cacheKey, withWorldAssetVersion(url));
  return true;
}

export function queueTownMetaTextures(
  scene: WorldSceneSurface,
  meta: TownMeta | null,
  manifest: SrwAtlasManifest | null,
  retryMissing = false,
): boolean {
  if (!manifest || !meta) return false;
  const previouslyQueued = retryMissing ? new Set(scene.queuedTextures) : undefined;
  let queued = false;
  const queueUrl = (url: string | undefined) => {
    if (!url || hasStaticSprite(scene, url)) return;
    const packed = lookupAtlasImage(url);
    if (packed) {
      const token = atlasQueueToken(packed.atlas);
      const allowRetry = Boolean(previouslyQueued?.delete(token));
      if (queueWorldAtlas(scene, packed.atlas, allowRetry)) queued = true;
      return;
    }
    const key = textureKey(url);
    if (
      scene.textures.exists(key) ||
      (scene.queuedTextures.has(url) && !previouslyQueued?.delete(url))
    ) {
      return;
    }
    scene.queuedTextures.add(url);
    scene.load.image(key, withWorldAssetVersion(url));
    queued = true;
  };
  for (const b of meta.buildings) {
    queueUrl(manifest.houses[b.houseKey]?.url);
    if (b.crestKey) queueUrl(manifest.props[b.crestKey]?.url);
  }
  for (const p of meta.props) {
    if (p.spriteKey !== "town_tiles") queueUrl(manifest.props[p.spriteKey]?.url);
  }
  for (const cp of (meta as MarketTownMeta).customProps ?? []) {
    queueUrl(cp.texture);
  }
  for (const st of meta.surroundTrees) {
    queueUrl(manifest.props[st.spriteKey]?.url);
  }
  for (const v of meta.villagers ?? []) {
    if (hasSheetSprite(scene, v.spriteKey)) continue;
    const packed = lookupAtlasSheet(v.spriteKey);
    if (packed) {
      const token = atlasQueueToken(packed.atlas);
      const allowRetry = Boolean(previouslyQueued?.delete(token));
      if (queueWorldAtlas(scene, packed.atlas, allowRetry)) queued = true;
      continue;
    }
    if (SRW_CHARA_KEY_SET.has(v.spriteKey)) {
      if (queueCharaSprite(scene, v.spriteKey, retryMissing)) queued = true;
      continue;
    }
    const cm = manifest.characters?.[v.spriteKey];
    if (!cm || (scene.queuedTextures.has(cm.url) && !previouslyQueued?.delete(cm.url))) continue;
    scene.queuedTextures.add(cm.url);
    scene.load.spritesheet(v.spriteKey, withWorldAssetVersion(cm.url), {
      frameWidth: cm.frameWidth,
      frameHeight: cm.frameHeight,
    });
    queued = true;
  }
  return queued;
}

export function hasMissingTownMetaTextures(
  scene: WorldSceneSurface,
  meta: TownMeta | null,
  manifest: SrwAtlasManifest | null,
): boolean {
  if (!manifest || !meta) return false;
  const missingUrl = (url: string | undefined) =>
    Boolean(url && !hasStaticSprite(scene, url));
  for (const b of meta.buildings) {
    if (missingUrl(manifest.houses[b.houseKey]?.url)) return true;
    if (b.crestKey && missingUrl(manifest.props[b.crestKey]?.url)) return true;
  }
  for (const p of meta.props) {
    if (p.spriteKey !== "town_tiles" && missingUrl(manifest.props[p.spriteKey]?.url)) {
      return true;
    }
  }
  for (const cp of (meta as MarketTownMeta).customProps ?? []) {
    if (missingUrl(cp.texture)) return true;
  }
  for (const st of meta.surroundTrees) {
    if (missingUrl(manifest.props[st.spriteKey]?.url)) return true;
  }
  for (const v of meta.villagers ?? []) {
    if (
      !hasSheetSprite(scene, v.spriteKey) &&
      (SRW_CHARA_KEY_SET.has(v.spriteKey) || Boolean(manifest.characters?.[v.spriteKey]))
    ) {
      return true;
    }
  }
  return false;
}

export function ensureTownMetaTextures(
  scene: WorldSceneSurface,
  state: WorldState,
  meta: TownMeta | null,
  manifest: SrwAtlasManifest | null,
): Promise<void> {
  if (state.destroyed || !meta || !manifest) return Promise.resolve();
  const queued = queueTownMetaTextures(scene, meta, manifest, !scene.load.isLoading());
  return waitForTextures(scene, state, queued, () => hasMissingTownMetaTextures(scene, meta, manifest));
}

function waitForTextures(
  scene: WorldSceneSurface,
  state: WorldState,
  queued: boolean,
  hasMissing: () => boolean,
  errorMessage = "新章节地图素材未能加载",
) {
  if (!queued && !hasMissing()) return Promise.resolve();
  if (!queued && !scene.load.isLoading()) return Promise.reject(new Error(errorMessage));
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      state.lifetime?.removeEventListener("abort", finish);
      scene.load.off("complete", finish);
      if (!state.destroyed && hasMissing()) {
        reject(new Error(errorMessage));
      } else resolve();
    };
    state.lifetime?.addEventListener("abort", finish, { once: true });
    scene.load.once("complete", finish);
    if (!scene.load.isLoading()) {
      scene.load.start();
    }
  });
}

async function ensureJsonBatch(
  scene: WorldSceneSurface,
  state: WorldState,
  entries: ReadonlyArray<{ key: string; url: string }>,
): Promise<void> {
  if (state.destroyed) return;
  unmarkIdlePrewarmKeys(
    scene,
    entries.map((entry) => entry.key),
  );
  const retryMissing = !scene.load.isLoading();
  let queued = false;
  for (const entry of entries) {
    if (queueJsonAsset(scene, entry.key, entry.url, retryMissing)) {
      queued = true;
    }
  }
  await waitForTextures(
    scene,
    state,
    queued,
    () => entries.some((entry) => !scene.cache.json.exists(entry.key)),
    "地图配置素材未能加载",
  );
}

function ensureParsedRenderMap(
  scene: WorldSceneSurface,
  mapKey: string,
  assetUrl: string,
) {
  const existing = scene.renderMaps.get(mapKey);
  if (existing) return existing;
  const raw = scene.cache.json.get(`world-map-${mapKey}`);
  if (!raw) return null;
  const parsed = parseRenderMap(raw, assetUrl);
  scene.renderMaps.set(mapKey, parsed);
  return parsed;
}

export function preloadWorld(
  scene: WorldSceneSurface,
  state: WorldState,
  callbacks: WorldCallbacks,
) {
  // L0 Core World Package: 3 packed runtime atlases cover all props, houses,
  // portal-marker, glow-soft, 32 characters, 13 animals, 2 farmers, 3 doors, and 8 anims.
  queueCoreWorldAtlases(scene);
  if (
    worldConfig.portal_marker &&
    !lookupAtlasImage(worldConfig.portal_marker.asset) &&
    !scene.textures.exists("portal-marker")
  ) {
    scene.load.image(
      "portal-marker",
      withWorldAssetVersion(worldConfig.portal_marker.asset),
    );
  }

  queueAppearanceTextures(scene, state.appearance);

  const initialMapKey = scene.mapKey;
  const isInitialTown = initialMapKey === "town_hub";
  const isInitialMarket = initialMapKey === "market_hub";

  const queueInitialOutdoorTextures = () => {
    const manifest = scene.atlasManifest;
    if (!manifest) return;
    if (isInitialTown) {
      const chapterMap = state.runtime?.chapterMap;
      if (chapterMap?.map_mode === "procedural" && chapterMap.map_config) {
        const orderIndex = state.runtime?.stageContext?.orderIndex ?? 2;
        const bundle = getOrBuildChapterMapBundle(
          {
            chapterId: chapterMap.chapter_id,
            mapRevision: chapterMap.map_revision,
            chapterIndex: orderIndex >= 2 ? orderIndex : 2,
            config: chapterMap.map_config,
          },
          manifest,
        );
        queueTownMetaTextures(scene, bundle.townMeta as unknown as TownMeta, manifest);
      } else if (scene.townMeta) {
        queueTownMetaTextures(scene, scene.townMeta, manifest);
      }
    } else if (isInitialMarket && scene.marketMeta) {
      queueTownMetaTextures(scene, scene.marketMeta, manifest);
    }
  };

  // Always load core outdoor tilesets + atlas manifest in L0 so moving outdoors is instant.
  queueOutdoorSharedSprites(scene, isInitialTown);

  if (queueJsonAsset(scene, "srw-atlas-manifest", SRW_ATLAS_MANIFEST_URL)) {
    scene.load.once("filecomplete-json-srw-atlas-manifest", () => {
      scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
      queueInitialOutdoorTextures();
    });
  } else if (!scene.atlasManifest && scene.cache.json.exists("srw-atlas-manifest")) {
    scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
  }

  if (isInitialTown) {
    const orderIndex = state.runtime?.stageContext?.orderIndex ?? 1;
    if (orderIndex >= 2) {
      for (const residentKey of chapterResidentTextures) {
        queueCharaSprite(scene, residentKey);
      }
    }
    if (queueJsonAsset(scene, "town-hub-meta", TOWN_HUB_META_URL)) {
      scene.load.once("filecomplete-json-town-hub-meta", () => {
        scene.townMeta = scene.cache.json.get("town-hub-meta") as TownMeta;
        queueInitialOutdoorTextures();
      });
    } else if (!scene.townMeta && scene.cache.json.exists("town-hub-meta")) {
      scene.townMeta = scene.cache.json.get("town-hub-meta") as TownMeta;
    }
    const townCfg = worldConfig.maps.town_hub;
    if (townCfg?.asset) {
      queueJsonAsset(scene, "world-map-town_hub", townCfg.asset);
    }
  } else if (isInitialMarket) {
    if (queueJsonAsset(scene, "market-hub-meta", MARKET_HUB_META_URL)) {
      scene.load.once("filecomplete-json-market-hub-meta", () => {
        scene.marketMeta = scene.cache.json.get("market-hub-meta") as MarketTownMeta;
        queueInitialOutdoorTextures();
      });
    } else if (!scene.marketMeta && scene.cache.json.exists("market-hub-meta")) {
      scene.marketMeta = scene.cache.json.get("market-hub-meta") as MarketTownMeta;
    }
    const marketCfg = worldConfig.maps.market_hub;
    if (marketCfg?.asset) {
      queueJsonAsset(scene, "world-map-market_hub", marketCfg.asset);
    }
  } else {
    // Indoor spawn: load this room's Tiled JSON and indoor tileset in parallel with L0 atlases.
    queueImageUrls(scene, [FARMING_TILESET_URL]);
    const cfg = worldConfig.maps[initialMapKey];
    if (cfg?.renderer === "tiled" && cfg.asset) {
      const cacheKey = `world-map-${initialMapKey}`;
      if (queueJsonAsset(scene, cacheKey, cfg.asset)) {
        scene.load.once(`filecomplete-json-${cacheKey}`, () => {
          const map = ensureParsedRenderMap(scene, initialMapKey, cfg.asset!);
          if (map) queueImageUrls(scene, mapTextureUrls(map));
        });
      } else {
        const map = ensureParsedRenderMap(scene, initialMapKey, cfg.asset);
        if (map) queueImageUrls(scene, mapTextureUrls(map));
      }
    }
    queueIndoorMarketCharas(scene, initialMapKey);
    if (initialMapKey === "market_cottage") {
      queueImageUrls(scene, collectPlacedCottageUrls(state.cottageDecor));
    }
  }

  queueCharacterSprites(scene, state, initialMapKey);
  callbacks.progress(0.06, "正在读取青松学镇地图与素材清单…");
  const onProgress = (n: number) => {
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(0.95, n)) : 0;
    const stage =
      clamped < 0.35
        ? "正在读取青松学镇地图与建筑素材…"
        : clamped < 0.8
          ? "正在载入青松学镇地图与场景…"
          : "正在唤醒小镇居民与四季光影…";
    callbacks.progress(clamped, stage);
  };
  scene.load.on("progress", onProgress);
  scene.load.once("complete", () => {
    scene.load.off("progress", onProgress);
    callbacks.progress(0.96, "正在布置青松学镇场景…");
  });
  scene.load.on("loaderror", (file: Phaser.Loader.File) => {
    clearFailedQueueEntry(scene, file.key);
    if (idlePrewarmKeys.get(scene)?.delete(file.key)) {
      return;
    }
    callbacks.error(`素材未能加载：${file.key}`);
  });
}

/**
 * L1 Non-blocking Background Prewarm scheduled after the first rendered frame.
 * Silently warms the indoor tileset, remaining map JSONs, and active builtin NPC
 * portraits during idle slices without blocking gameplay or touching private APIs.
 */
export function scheduleWorldIdlePrewarm(
  scene: WorldSceneSurface,
  state: WorldState,
): void {
  if (state.destroyed || state.lifetime?.aborted || typeof window === "undefined") {
    return;
  }

  let cancelled = false;
  let idleHandle: number | null = null;
  let timerHandle: number | null = null;
  let loadCompleteHandler: (() => void) | null = null;
  const prefetchedPortraits: HTMLImageElement[] = [];

  const clearScheduled = () => {
    if (idleHandle !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleHandle);
      idleHandle = null;
    }
    if (timerHandle !== null) {
      window.clearTimeout(timerHandle);
      timerHandle = null;
    }
    if (loadCompleteHandler) {
      scene.load?.off("complete", loadCompleteHandler);
      loadCompleteHandler = null;
    }
  };

  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    clearScheduled();
    idlePrewarmKeys.delete(scene);
    state.lifetime?.removeEventListener("abort", cleanup);
    scene.events?.off("shutdown", cleanup);
    scene.events?.off("destroy", cleanup);
    for (const img of prefetchedPortraits) {
      img.onload = null;
      img.onerror = null;
    }
    prefetchedPortraits.length = 0;
  };

  state.lifetime?.addEventListener("abort", cleanup, { once: true });
  scene.events?.once("shutdown", cleanup);
  scene.events?.once("destroy", cleanup);

  const isUsable = () =>
    !cancelled &&
    !state.destroyed &&
    !state.lifetime?.aborted &&
    Boolean(scene.load && scene.textures && scene.cache?.json);

  const scheduleNext = (fn: () => void, delayMs = 600) => {
    if (!isUsable()) return;
    clearScheduled();
    if (typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(
        () => {
          idleHandle = null;
          if (isUsable()) fn();
        },
        { timeout: Math.max(delayMs, 2000) },
      );
    } else {
      timerHandle = window.setTimeout(() => {
        timerHandle = null;
        if (isUsable()) fn();
      }, delayMs);
    }
  };

  const waitUntilLoaderIdle = (next: () => void) => {
    if (!isUsable()) return;
    if (scene.transitioning) {
      scheduleNext(() => waitUntilLoaderIdle(next), 800);
      return;
    }
    if (scene.load.isLoading()) {
      loadCompleteHandler = () => {
        loadCompleteHandler = null;
        scheduleNext(next, 600);
      };
      scene.load.once("complete", loadCompleteHandler);
      return;
    }
    next();
  };

  const markIdleKey = (fileKey: string) => {
    let tracked = idlePrewarmKeys.get(scene);
    if (!tracked) {
      tracked = new Set<string>();
      idlePrewarmKeys.set(scene, tracked);
    }
    tracked.add(fileKey);
  };

  const pendingJsons = (): Array<{ key: string; url: string }> => {
    const entries: Array<{ key: string; url: string }> = [];
    for (const mapKey of IDLE_PREWARM_MAP_KEYS) {
      const asset = worldConfig.maps[mapKey]?.asset;
      if (!asset) continue;
      const cacheKey = `world-map-${mapKey}`;
      if (
        !scene.cache.json.exists(cacheKey) &&
        !scene.queuedTextures.has(jsonQueueToken(cacheKey))
      ) {
        entries.push({ key: cacheKey, url: asset });
      }
    }
    if (
      !scene.cache.json.exists("market-hub-meta") &&
      !scene.queuedTextures.has(jsonQueueToken("market-hub-meta"))
    ) {
      entries.push({ key: "market-hub-meta", url: MARKET_HUB_META_URL });
    }
    if (
      !scene.cache.json.exists("town-hub-meta") &&
      !scene.queuedTextures.has(jsonQueueToken("town-hub-meta"))
    ) {
      entries.push({ key: "town-hub-meta", url: TOWN_HUB_META_URL });
    }
    return entries;
  };

  const runStep3Portraits = () => {
    if (!isUsable()) return;
    if (scene.transitioning) {
      scheduleNext(runStep3Portraits, 800);
      return;
    }
    const seen = new Set<string>();
    for (const npc of state.npcs) {
      const portrait = npc.portrait?.trim() ?? "";
      // Only prefetch static builtin portraits; never touch private /api/ endpoints.
      if (!portrait.startsWith("/assets/pixel/portraits/")) continue;
      if (seen.has(portrait)) continue;
      seen.add(portrait);
      const img = new Image();
      try {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "low";
      } catch {
        // Ignore browsers without fetchPriority support.
      }
      img.decoding = "async";
      img.src = withWorldAssetVersion(portrait);
      prefetchedPortraits.push(img);
    }
    cleanup();
  };

  const runStep2Jsons = () => {
    waitUntilLoaderIdle(() => {
      if (!isUsable()) return;
      const remaining = pendingJsons();
      if (!remaining.length) {
        scheduleNext(runStep3Portraits, 600);
        return;
      }
      const batch = remaining.slice(0, 4);
      let queued = false;
      for (const entry of batch) {
        if (queueJsonAsset(scene, entry.key, entry.url, false)) {
          markIdleKey(entry.key);
          queued = true;
        }
      }
      if (!queued) {
        scheduleNext(runStep3Portraits, 600);
        return;
      }
      const hasMore = remaining.length > batch.length;
      loadCompleteHandler = () => {
        loadCompleteHandler = null;
        unmarkIdlePrewarmKeys(
          scene,
          batch.map((entry) => entry.key),
        );
        if (!isUsable()) return;
        scheduleNext(hasMore ? runStep2Jsons : runStep3Portraits, 600);
      };
      scene.load.once("complete", loadCompleteHandler);
      scene.load.start();
    });
  };

  const runStep1Farming = () => {
    waitUntilLoaderIdle(() => {
      if (!isUsable()) return;
      const farmingKey = textureKey(FARMING_TILESET_URL);
      if (
        scene.textures.exists(farmingKey) ||
        scene.queuedTextures.has(FARMING_TILESET_URL)
      ) {
        scheduleNext(runStep2Jsons, 600);
        return;
      }
      scene.queuedTextures.add(FARMING_TILESET_URL);
      markIdleKey(farmingKey);
      scene.load.image(farmingKey, withWorldAssetVersion(FARMING_TILESET_URL));
      loadCompleteHandler = () => {
        loadCompleteHandler = null;
        unmarkIdlePrewarmKeys(scene, [farmingKey]);
        if (!isUsable()) return;
        scheduleNext(runStep2Jsons, 600);
      };
      scene.load.once("complete", loadCompleteHandler);
      scene.load.start();
    });
  };

  scheduleNext(runStep1Farming, 600);
}

export async function ensureTownHubAssets(
  scene: WorldSceneSurface,
  state: WorldState,
): Promise<void> {
  if (state.destroyed) return;
  const townCfg = worldConfig.maps.town_hub;
  const jsonEntries: { key: string; url: string }[] = [
    { key: "srw-atlas-manifest", url: SRW_ATLAS_MANIFEST_URL },
    { key: "town-hub-meta", url: TOWN_HUB_META_URL },
  ];
  if (townCfg?.asset) {
    jsonEntries.push({ key: "world-map-town_hub", url: townCfg.asset });
  }
  await ensureJsonBatch(scene, state, jsonEntries);
  if (state.destroyed) return;

  if (!scene.atlasManifest) {
    scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
  }
  if (!scene.townMeta) {
    scene.townMeta = scene.cache.json.get("town-hub-meta") as TownMeta;
  }
  const fixedTiledMap = scene.cache.json.get("world-map-town_hub") as
    | GeneratedTiledMap
    | undefined;
  if (!scene.atlasManifest || !scene.townMeta || !fixedTiledMap) return;

  const resolved = resolveActiveTownMap({
    chapterMap: state.runtime?.chapterMap,
    chapterOrderIndex: state.runtime?.stageContext?.orderIndex,
    chapterTitle: state.runtime?.stageContext?.title,
    manifest: scene.atlasManifest,
    fixedTownMeta: scene.townMeta,
    fixedTiledMap,
  });

  const retryMissing = !scene.load.isLoading();
  if (retryMissing) {
    clearMissingAtlasQueueTokens(scene);
    clearMissingOutdoorTilesetTokens(scene);
  }
  let queued = queueCoreWorldAtlases(scene, false);
  queued = queueOutdoorSharedSprites(scene, true, false) || queued;
  queued = queueAppearanceTextures(scene, state.appearance, false) || queued;
  const orderIndex = state.runtime?.stageContext?.orderIndex ?? 1;
  if (orderIndex >= 2) {
    for (const residentKey of chapterResidentTextures) {
      queued = queueCharaSprite(scene, residentKey, false) || queued;
    }
  }
  queued =
    queueTownMetaTextures(scene, resolved.townMeta, scene.atlasManifest, false) ||
    queued;
  queued = queueCharacterSprites(scene, state, "town_hub") || queued;

  await waitForTextures(
    scene,
    state,
    queued,
    () =>
      !scene.textures.exists(SRW_TILESET_KEY) ||
      !scene.textures.exists(SRW_WATER_ANIM_KEY) ||
      !hasSheetSprite(scene, "chara_0") ||
      hasMissingTownMetaTextures(scene, resolved.townMeta, scene.atlasManifest),
  );
}

export async function ensureMarketHubAssets(
  scene: WorldSceneSurface,
  state: WorldState,
): Promise<void> {
  if (state.destroyed) return;
  const marketCfg = worldConfig.maps.market_hub;
  const jsonEntries: { key: string; url: string }[] = [
    { key: "srw-atlas-manifest", url: SRW_ATLAS_MANIFEST_URL },
    { key: "market-hub-meta", url: MARKET_HUB_META_URL },
  ];
  if (marketCfg?.asset) {
    jsonEntries.push({ key: "world-map-market_hub", url: marketCfg.asset });
  }
  await ensureJsonBatch(scene, state, jsonEntries);
  if (state.destroyed) return;

  if (!scene.atlasManifest) {
    scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
  }
  if (!scene.marketMeta) {
    scene.marketMeta = scene.cache.json.get("market-hub-meta") as MarketTownMeta;
  }
  if (!scene.atlasManifest || !scene.marketMeta) return;

  const retryMissing = !scene.load.isLoading();
  if (retryMissing) {
    clearMissingAtlasQueueTokens(scene);
    clearMissingOutdoorTilesetTokens(scene);
  }
  let queued = queueCoreWorldAtlases(scene, false);
  queued = queueOutdoorSharedSprites(scene, false, false) || queued;
  queued = queueAppearanceTextures(scene, state.appearance, false) || queued;
  queued =
    queueTownMetaTextures(scene, scene.marketMeta, scene.atlasManifest, false) ||
    queued;
  queued = queueCharacterSprites(scene, state, "market_hub") || queued;

  await waitForTextures(
    scene,
    state,
    queued,
    () =>
      !scene.textures.exists(SRW_TILESET_KEY) ||
      !scene.textures.exists(SRW_WATER_ANIM_KEY) ||
      !hasSheetSprite(scene, "chara_0") ||
      hasMissingTownMetaTextures(scene, scene.marketMeta, scene.atlasManifest),
  );
}

export async function ensureIndoorSprites(
  scene: WorldSceneSurface,
  state: WorldState,
  mapKey: string,
): Promise<void> {
  if (state.destroyed) return;
  const cfg = worldConfig.maps[mapKey];
  if (cfg?.renderer === "tiled" && cfg.asset && !scene.renderMaps.has(mapKey)) {
    const cacheKey = `world-map-${mapKey}`;
    await ensureJsonBatch(scene, state, [{ key: cacheKey, url: cfg.asset }]);
    if (state.destroyed) return;
    ensureParsedRenderMap(scene, mapKey, cfg.asset);
  }

  const mapData = scene.renderMaps.get(mapKey);
  const mapUrls = mapData ? mapTextureUrls(mapData) : [];
  const cottageUrls =
    mapKey === "market_cottage"
      ? collectPlacedCottageUrls(state.cottageDecor)
      : [];
  const allImageUrls = Array.from(new Set([...mapUrls, ...cottageUrls]));
  unmarkIdlePrewarmKeys(
    scene,
    allImageUrls.map((url) => textureKey(url)),
  );
  const npcUrls = state.npcs
    .filter((npc) => npc.map_key === mapKey)
    .map((npc) => npc.sprite.url);
  const shopkeeperKeys = INDOOR_MARKET_CHARAS[mapKey] ?? [];
  const retryMissing = !scene.load.isLoading();

  if (retryMissing) {
    clearMissingAtlasQueueTokens(scene);
    for (const url of npcUrls) {
      if (!hasSheetSprite(scene, url) && !lookupAtlasSheetByUrl(url)) {
        scene.queuedTextures.delete(textureKey(url));
      }
    }
    for (const url of allImageUrls) {
      if (!hasStaticSprite(scene, url) && !lookupAtlasImage(url)) {
        scene.queuedTextures.delete(url);
      }
    }
  }

  let queued = queueCharacterSprites(scene, state, mapKey);
  queued = queueImageUrls(scene, allImageUrls, false) || queued;
  queued = queueIndoorMarketCharas(scene, mapKey, false) || queued;
  queued = queueAppearanceTextures(scene, state.appearance, false) || queued;

  await waitForTextures(
    scene,
    state,
    queued,
    () =>
      (Boolean(cfg?.renderer === "tiled" && cfg.asset) && !scene.renderMaps.has(mapKey)) ||
      npcUrls.some((url) => !hasSheetSprite(scene, url)) ||
      allImageUrls.some((url) => !hasStaticSprite(scene, url)) ||
      shopkeeperKeys.some((key) => !hasSheetSprite(scene, key)),
  );
}

export function queueCharacterSprites(
  scene: WorldSceneSurface,
  state: WorldState,
  mapKey?: string,
) {
  let queued = false;
  for (const npc of state.npcs) {
    if (mapKey && npc.map_key !== mapKey) continue;
    if (hasSheetSprite(scene, npc.sprite.url)) continue;
    const packed = lookupAtlasSheetByUrl(npc.sprite.url);
    if (packed) {
      if (queueWorldAtlas(scene, packed.atlas)) queued = true;
      continue;
    }
    const key = textureKey(npc.sprite.url);
    if (scene.textures.exists(key) || scene.queuedTextures.has(key)) continue;
    scene.queuedTextures.add(key);
    scene.load.spritesheet({
      key,
      url: withWorldAssetVersion(npc.sprite.url),
      frameConfig: {
        frameWidth: npc.sprite.frame_width,
        frameHeight: npc.sprite.frame_height,
      },
      xhrSettings: npc.sprite.url.startsWith("/api/")
        ? {
            responseType: "blob",
            headers: { Authorization: `Bearer ${api.token() ?? ""}` },
          }
        : undefined,
    });
    queued = true;
  }
  return queued;
}
