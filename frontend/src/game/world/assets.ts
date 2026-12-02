import { chapterResidentTextures } from "./chapterResidents";
import { api } from "../../shared/api";
import { worldConfig } from "../config/worldConfig";
import { mapTextureUrls, parseRenderMap } from "../config/worldRender";
import {
  SRW_ANIMALS,
  SRW_ANIMS,
  SRW_ATLAS_MANIFEST_URL,
  SRW_CHARA_FRAME,
  SRW_DOORS,
  SRW_FARMERS,
  SRW_TILESET_KEY,
  SRW_TILESET_URL,
  SRW_WATER_ANIM_URL,
  withWorldAssetVersion,
} from "../config/srwAssets.config";
import type Phaser from "phaser";
import { TOWN_HUB_META_URL, type SrwAtlasManifest, type TownMeta } from "./townMeta";
import type { WorldCallbacks, WorldSceneSurface, WorldState } from "./types";

export const textureKey = (url: string) => `world-image:${url}`;
export const SRW_WATER_ANIM_KEY = "srw_water_anim";
const TOWN_VILLAGER_CHARAS = ["chara_5", "chara_13", "chara_15", "chara_8", "chara_19", "chara_11", ...chapterResidentTextures] as const;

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
  scene.load.spritesheet(
    "chara_0",
    withWorldAssetVersion(
      "/assets/pixel/sprites/super-retro-world/characters/chara_0.png",
    ),
    SRW_CHARA_FRAME,
  );
  for (const key of TOWN_VILLAGER_CHARAS) {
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

  const queueTownMetaTextures = () => {
    const manifest = scene.atlasManifest;
    const meta = scene.townMeta;
    if (!manifest || !meta) return;
    const queueUrl = (url: string | undefined) => {
      if (!url || scene.queuedTextures.has(url)) return;
      scene.queuedTextures.add(url);
      scene.load.image(textureKey(url), withWorldAssetVersion(url));
    };
    for (const b of meta.buildings) {
      queueUrl(manifest.houses[b.houseKey]?.url);
      if (b.crestKey) queueUrl(manifest.props[b.crestKey]?.url);
    }
    for (const p of meta.props) {
      if (p.spriteKey !== "town_tiles") queueUrl(manifest.props[p.spriteKey]?.url);
    }
    for (const st of meta.surroundTrees) {
      queueUrl(manifest.props[st.spriteKey]?.url);
    }
  };

  scene.load.json("srw-atlas-manifest", withWorldAssetVersion(SRW_ATLAS_MANIFEST_URL));
  scene.load.once("filecomplete-json-srw-atlas-manifest", () => {
    scene.atlasManifest = scene.cache.json.get("srw-atlas-manifest") as SrwAtlasManifest;
    queueTownMetaTextures();
  });

  scene.load.json("town-hub-meta", withWorldAssetVersion(TOWN_HUB_META_URL));
  scene.load.once("filecomplete-json-town-hub-meta", () => {
    scene.townMeta = scene.cache.json.get("town-hub-meta") as TownMeta;
    queueTownMetaTextures();
  });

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

export function queueCharacterSprites(
  scene: WorldSceneSurface,
  state: WorldState,
) {
  let queued = false;
  for (const npc of state.npcs) {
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
