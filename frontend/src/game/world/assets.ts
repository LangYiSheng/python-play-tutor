import type Phaser from "phaser";
import type { CottageDecorState, MarketAppearance } from "../../shared/marketTypes";
import { api } from "../../shared/api";
import type { GeneratedTiledMap } from "../../../../shared/world/chapterMap";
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

export const textureKey = (url: string) => `world-image:${url}`;
export const SRW_WATER_ANIM_KEY = "srw_water_anim";
export const MARKET_HUB_META_URL = "/assets/maps/market_hub_meta.json" as const;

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
}

export function queueCharaSprite(
  scene: WorldSceneSurface,
  charaKey: string,
  retryMissing = false,
): boolean {
  if (!SRW_CHARA_KEY_SET.has(charaKey) || scene.textures.exists(charaKey)) {
    return false;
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
  if (!spec || scene.textures.exists(animalKey)) return false;
  const token = sharedQueueToken(animalKey);
  if (scene.queuedTextures.has(token) && !retryMissing) return false;
  scene.queuedTextures.add(token);
  scene.load.spritesheet(animalKey, withWorldAssetVersion(spec.url), {
    frameWidth: spec.frameWidth,
    frameHeight: spec.frameHeight,
  });
  return true;
}

function queueAppearanceTextures(
  scene: WorldSceneSurface,
  appearance?: MarketAppearance | null,
  retryMissing = false,
): boolean {
  let queued = queueCharaSprite(scene, "chara_0", retryMissing);
  const resolved = resolveAppearanceData(appearance);
  if (resolved.baseSpriteKey !== "chara_0") {
    queued = queueCharaSprite(scene, resolved.baseSpriteKey, retryMissing) || queued;
  }
  if (resolved.petSpriteKey) {
    queued = queueAnimalSprite(scene, resolved.petSpriteKey, retryMissing) || queued;
  }
  return queued;
}

function queueOutdoorSharedSprites(
  scene: WorldSceneSurface,
  includeFarmers: boolean,
  retryMissing = false,
): boolean {
  let queued = false;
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
    if (scene.textures.exists(key)) return;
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
  for (const key of INDOOR_MARKET_CHARAS[mapKey] ?? []) {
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
  for (const url of urls) {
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
    if (!url) return;
    const key = textureKey(url);
    if (scene.textures.exists(key) || (scene.queuedTextures.has(url) && !previouslyQueued?.delete(url))) return;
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
    if (scene.textures.exists(v.spriteKey)) continue;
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
    Boolean(url && !scene.textures.exists(textureKey(url)));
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
    if (!scene.textures.exists(v.spriteKey) && (SRW_CHARA_KEY_SET.has(v.spriteKey) || manifest.characters?.[v.spriteKey])) {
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
  if (worldConfig.portal_marker && !scene.textures.exists("portal-marker")) {
    scene.load.image(
      "portal-marker",
      withWorldAssetVersion(worldConfig.portal_marker.asset),
    );
  }
  if (!scene.textures.exists("glow-soft")) {
    scene.load.image(
      "glow-soft",
      withWorldAssetVersion("/assets/pixel/effects/light/glow_soft.png"),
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

  if (queueJsonAsset(scene, "srw-atlas-manifest", SRW_ATLAS_MANIFEST_URL)) {
    scene.load.once("filecomplete-json-srw-atlas-manifest", () => {
      scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
      queueInitialOutdoorTextures();
    });
  } else if (!scene.atlasManifest && scene.cache.json.exists("srw-atlas-manifest")) {
    scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
  }

  if (isInitialTown) {
    queueOutdoorSharedSprites(scene, true);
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
    queueOutdoorSharedSprites(scene, false);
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
    // Indoor spawn: load only this room's Tiled JSON, tilesets/props, NPCs, and placed cottage decor.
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
  scene.load.on("progress", (n: number) => {
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(0.95, n)) : 0;
    const stage =
      clamped < 0.35
        ? "正在读取青松学镇地图与建筑素材…"
        : clamped < 0.8
          ? "正在载入青松学镇地图与场景…"
          : "正在唤醒小镇居民与四季光影…";
    callbacks.progress(clamped, stage);
  });
  scene.load.once("complete", () => {
    callbacks.progress(0.96, "正在布置青松学镇场景…");
  });
  scene.load.on("loaderror", (file: Phaser.Loader.File) => {
    clearFailedQueueEntry(scene, file.key);
    callbacks.error(`素材未能加载：${file.key}`);
  });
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
  let queued = queueOutdoorSharedSprites(scene, true, retryMissing);
  queued = queueAppearanceTextures(scene, state.appearance, retryMissing) || queued;
  const orderIndex = state.runtime?.stageContext?.orderIndex ?? 1;
  if (orderIndex >= 2) {
    for (const residentKey of chapterResidentTextures) {
      queued = queueCharaSprite(scene, residentKey, retryMissing) || queued;
    }
  }
  queued =
    queueTownMetaTextures(scene, resolved.townMeta, scene.atlasManifest, retryMissing) ||
    queued;
  queued = queueCharacterSprites(scene, state, "town_hub") || queued;

  await waitForTextures(
    scene,
    state,
    queued,
    () =>
      !scene.textures.exists(SRW_TILESET_KEY) ||
      !scene.textures.exists(SRW_WATER_ANIM_KEY) ||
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
  let queued = queueOutdoorSharedSprites(scene, false, retryMissing);
  queued = queueAppearanceTextures(scene, state.appearance, retryMissing) || queued;
  queued =
    queueTownMetaTextures(scene, scene.marketMeta, scene.atlasManifest, retryMissing) ||
    queued;
  queued = queueCharacterSprites(scene, state, "market_hub") || queued;

  await waitForTextures(
    scene,
    state,
    queued,
    () =>
      !scene.textures.exists(SRW_TILESET_KEY) ||
      !scene.textures.exists(SRW_WATER_ANIM_KEY) ||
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
  const npcKeys = state.npcs
    .filter((npc) => npc.map_key === mapKey)
    .map((npc) => textureKey(npc.sprite.url));
  const shopkeeperKeys = INDOOR_MARKET_CHARAS[mapKey] ?? [];
  const retryMissing = !scene.load.isLoading();

  if (retryMissing) {
    for (const key of npcKeys) {
      if (!scene.textures.exists(key)) scene.queuedTextures.delete(key);
    }
    for (const url of allImageUrls) {
      if (!scene.textures.exists(textureKey(url))) scene.queuedTextures.delete(url);
    }
  }

  let queued = queueCharacterSprites(scene, state, mapKey);
  queued = queueImageUrls(scene, allImageUrls, retryMissing) || queued;
  queued = queueIndoorMarketCharas(scene, mapKey, retryMissing) || queued;
  queued = queueAppearanceTextures(scene, state.appearance, retryMissing) || queued;

  await waitForTextures(
    scene,
    state,
    queued,
    () =>
      (Boolean(cfg?.renderer === "tiled" && cfg.asset) && !scene.renderMaps.has(mapKey)) ||
      npcKeys.some((key) => !scene.textures.exists(key)) ||
      allImageUrls.some((url) => !scene.textures.exists(textureKey(url))) ||
      shopkeeperKeys.some((key) => !scene.textures.exists(key)),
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
