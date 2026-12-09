import { chapterResidentTextures } from "./chapterResidents";
import { api } from "../../shared/api";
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
import type Phaser from "phaser";
import { getOrBuildChapterMapBundle } from "./chapterMapRuntime";
import { COTTAGE_PRELOAD_ASSETS } from "./cottageDecor";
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

const MARKET_PROP_URLS = [
  "/assets/pixel/props/market/bounty_board.png",
  "/assets/pixel/props/market/code_frame_empty.png",
  "/assets/pixel/props/market/code_frame_filled.png",
  "/assets/pixel/props/market/cottage_bookshelf.png",
  "/assets/pixel/props/market/cottage_desk.png",
  "/assets/pixel/props/market/cottage_lamp.png",
  "/assets/pixel/props/market/cottage_rug.png",
  "/assets/pixel/props/market/dye_vats.png",
  "/assets/pixel/props/market/photo_wall_board.png",
  "/assets/pixel/props/market/pinecone_coin.png",
  "/assets/pixel/props/market/scroll_stand.png",
  "/assets/pixel/props/market/star_stele.png",
  "/assets/pixel/props/market/tailor_mannequin.png",
  "/assets/pixel/props/market/tailor_mirror.png",
  "/assets/pixel/props/market/tailor_rack_a.png",
  "/assets/pixel/props/market/tailor_rack_b.png",
  "/assets/pixel/props/market/trophy_diploma.png",
  "/assets/pixel/props/market/trophy_medal.png",
  "/assets/pixel/props/market/trophy_zen_box.png",
] as const;

const ALL_PRELOAD_CHARAS = Array.from(
  new Set([
    ...SRW_CHARA_KEYS,
    "chara_5",
    "chara_13",
    "chara_15",
    "chara_8",
    "chara_19",
    "chara_11",
    ...chapterResidentTextures,
  ]),
);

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
    if (!scene.textures.exists(v.spriteKey) && manifest.characters?.[v.spriteKey]) {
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
) {
  if (!queued && !hasMissing()) return Promise.resolve();
  if (!queued && !scene.load.isLoading()) return Promise.reject(new Error("新章节地图素材未能加载"));
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      state.lifetime?.removeEventListener("abort", finish);
      scene.load.off("complete", finish);
      if (!state.destroyed && hasMissing()) {
        reject(new Error("新章节地图素材未能加载"));
      } else resolve();
    };
    state.lifetime?.addEventListener("abort", finish, { once: true });
    scene.load.once("complete", finish);
    if (!scene.load.isLoading()) {
      scene.load.start();
    }
  });
}

export function preloadWorld(
  scene: WorldSceneSurface,
  state: WorldState,
  callbacks: WorldCallbacks,
) {
  if (worldConfig.portal_marker) {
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
  for (const key of ALL_PRELOAD_CHARAS) {
    if (!scene.textures.exists(key)) {
      scene.load.spritesheet(
        key,
        withWorldAssetVersion(
          `/assets/pixel/sprites/super-retro-world/characters/${key}.png`,
        ),
        SRW_CHARA_FRAME,
      );
    }
  }
  for (const url of new Set([...MARKET_PROP_URLS, ...COTTAGE_PRELOAD_ASSETS])) {
    const key = textureKey(url);
    if (!scene.textures.exists(key) && !scene.queuedTextures.has(url)) {
      scene.queuedTextures.add(url);
      scene.load.image(key, withWorldAssetVersion(url));
    }
  }
  if (!scene.textures.exists(SRW_TILESET_KEY)) {
    scene.load.image(SRW_TILESET_KEY, withWorldAssetVersion(SRW_TILESET_URL));
  }
  if (!scene.textures.exists(SRW_WATER_ANIM_KEY)) {
    scene.load.image(
      SRW_WATER_ANIM_KEY,
      withWorldAssetVersion(SRW_WATER_ANIM_URL),
    );
  }
  for (const [key, spec] of Object.entries(SRW_DOORS)) {
    if (!scene.textures.exists(key)) {
      scene.load.spritesheet(key, withWorldAssetVersion(spec.url), {
        frameWidth: spec.frameWidth,
        frameHeight: spec.frameHeight,
      });
    }
  }
  for (const [key, spec] of Object.entries(SRW_ANIMS)) {
    if (!scene.textures.exists(key)) {
      scene.load.spritesheet(key, withWorldAssetVersion(spec.url), {
        frameWidth: spec.frameWidth,
        frameHeight: spec.frameHeight,
      });
    }
  }
  for (const [key, spec] of Object.entries(SRW_FARMERS)) {
    if (!scene.textures.exists(key)) {
      scene.load.spritesheet(key, withWorldAssetVersion(spec.url), {
        frameWidth: spec.frameWidth,
        frameHeight: spec.frameHeight,
      });
    }
  }
  for (const [key, spec] of Object.entries(SRW_ANIMALS)) {
    if (!scene.textures.exists(key)) {
      scene.load.spritesheet(key, withWorldAssetVersion(spec.url), {
        frameWidth: spec.frameWidth,
        frameHeight: spec.frameHeight,
      });
    }
  }

  const queueInitialTownTextures = () => {
    const manifest = scene.atlasManifest;
    if (!manifest) return;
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
    }
    if (scene.townMeta) {
      queueTownMetaTextures(scene, scene.townMeta, manifest);
    }
    if (scene.marketMeta) {
      queueTownMetaTextures(scene, scene.marketMeta, manifest);
    }
  };

  scene.load.json("srw-atlas-manifest", withWorldAssetVersion(SRW_ATLAS_MANIFEST_URL));
  scene.load.once("filecomplete-json-srw-atlas-manifest", () => {
    scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
    queueInitialTownTextures();
  });

  scene.load.json("town-hub-meta", withWorldAssetVersion(TOWN_HUB_META_URL));
  scene.load.once("filecomplete-json-town-hub-meta", () => {
    scene.townMeta = scene.cache.json.get("town-hub-meta") as TownMeta;
    queueInitialTownTextures();
  });

  if (worldConfig.maps.market_hub) {
    scene.load.json("market-hub-meta", withWorldAssetVersion(MARKET_HUB_META_URL));
    scene.load.once("filecomplete-json-market-hub-meta", () => {
      scene.marketMeta = scene.cache.json.get("market-hub-meta") as MarketTownMeta;
      queueInitialTownTextures();
    });
  }

  queueCharacterSprites(scene, state);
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
  scene.load.on("loaderror", (file: Phaser.Loader.File) =>
    callbacks.error(`素材未能加载：${file.key}`),
  );
  for (const [mapKey, config] of Object.entries(worldConfig.maps)) {
    if (config.renderer !== "tiled" || !config.asset) continue;
    const cacheKey = `world-map-${mapKey}`;
    scene.load.json(cacheKey, withWorldAssetVersion(config.asset));
    scene.load.once(`filecomplete-json-${cacheKey}`, () => {
      const map = parseRenderMap(scene.cache.json.get(cacheKey), config.asset!);
      scene.renderMaps.set(mapKey, map);
      for (const url of mapTextureUrls(map)) {
        if (!scene.queuedTextures.has(url)) {
          scene.queuedTextures.add(url);
          scene.load.image(textureKey(url), withWorldAssetVersion(url));
        }
      }
    });
  }
}

export function ensureMarketHubAssets(
  scene: WorldSceneSurface,
  state: WorldState,
): Promise<void> {
  if (state.destroyed || !scene.atlasManifest) return Promise.resolve();
  if (!scene.marketMeta) {
    const cached = scene.cache.json.get("market-hub-meta") as
      | MarketTownMeta
      | undefined;
    if (cached) scene.marketMeta = cached;
  }
  if (!scene.marketMeta) return Promise.resolve();
  return ensureTownMetaTextures(
    scene,
    state,
    scene.marketMeta,
    scene.atlasManifest,
  );
}

export function ensureIndoorSprites(scene: WorldSceneSurface, state: WorldState, mapKey: string) {
  const npcKeys = state.npcs.filter(npc => npc.map_key === mapKey).map(npc => textureKey(npc.sprite.url));
  const mapData = scene.renderMaps.get(mapKey);
  const tilesetUrls = mapData ? [...new Set(mapData.tilesets.map(ts => ts.imageUrl))] : [];
  const tilesetKeys = tilesetUrls.map(url => textureKey(url));
  if (!scene.load.isLoading()) {
    for (const key of npcKeys) if (!scene.textures.exists(key)) scene.queuedTextures.delete(key);
    for (const url of tilesetUrls) if (!scene.textures.exists(textureKey(url))) scene.queuedTextures.delete(url);
  }
  let queued = queueCharacterSprites(scene, state, mapKey);
  for (const url of tilesetUrls) {
    const key = textureKey(url);
    if (scene.textures.exists(key) || scene.queuedTextures.has(url)) continue;
    scene.queuedTextures.add(url);
    scene.load.image(key, withWorldAssetVersion(url));
    queued = true;
  }
  return waitForTextures(
    scene,
    state,
    queued,
    () =>
      npcKeys.some(key => !scene.textures.exists(key)) ||
      tilesetKeys.some(key => !scene.textures.exists(key)),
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
