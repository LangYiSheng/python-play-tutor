import type Phaser from "phaser";
import {
  ALL_WORLD_ATLAS_IDS,
  GLOW_SOFT_CANONICAL_URL,
  PORTAL_MARKER_CANONICAL_URL,
  WORLD_ATLASES,
  atlasSheetFrameName,
  lookupAtlasImage,
  lookupAtlasSheet,
  lookupAtlasSheetByUrl,
  normalizeWorldAssetUrl,
  type ResolvedAtlasSheet,
  type WorldAtlasId,
} from "../../../../shared/world/worldAtlas";
import { withWorldAssetVersion } from "../config/srwAssets.config";
import type { WorldSceneSurface } from "./types";

export const textureKey = (url: string) => `world-image:${url}`;

export const WORLD_ATLAS_KEYS: Readonly<Record<WorldAtlasId, string>> = {
  world_props: WORLD_ATLASES.atlases.world_props.key,
  world_characters: WORLD_ATLASES.atlases.world_characters.key,
  world_creatures: WORLD_ATLASES.atlases.world_creatures.key,
};

export interface ResolvedStaticSprite {
  key: string;
  frame?: string;
}

export interface ResolvedSheetSprite {
  key: string;
  frameOf: (idx: number) => string | number;
  sheet: ResolvedAtlasSheet | null;
}

const registeredAtlasTextures = new WeakSet<object>();
const identityFrame = (idx: number): number => idx;

export function atlasQueueToken(atlasId: WorldAtlasId): string {
  return `atlas:${atlasId}`;
}

export function registerWorldAtlasFrames(
  scene: Phaser.Scene,
  atlasId: WorldAtlasId,
): boolean {
  const meta = WORLD_ATLASES.atlases[atlasId];
  if (!meta || !scene.textures?.exists(meta.key)) return false;

  const tex = scene.textures.get(meta.key);
  if (!tex || typeof tex.add !== "function") return true;
  if (registeredAtlasTextures.has(tex)) return true;

  const hasFrame =
    typeof tex.has === "function"
      ? (name: string) => tex.has(name)
      : () => false;

  if (atlasId === "world_props") {
    for (const [canonicalUrl, rect] of Object.entries(WORLD_ATLASES.images)) {
      if (rect.atlas !== atlasId) continue;
      if (!hasFrame(canonicalUrl)) {
        tex.add(canonicalUrl, 0, rect.x, rect.y, rect.w, rect.h);
      }
    }
    registeredAtlasTextures.add(tex);
    return true;
  }

  for (const [sheetKey, sheet] of Object.entries(WORLD_ATLASES.sheets)) {
    if (sheet.atlas !== atlasId) continue;
    const total = sheet.cols * sheet.rows;
    for (let idx = 0; idx < total; idx += 1) {
      const frameName = atlasSheetFrameName(sheetKey, idx);
      if (!hasFrame(frameName)) {
        const col = idx % sheet.cols;
        const row = Math.floor(idx / sheet.cols);
        tex.add(
          frameName,
          0,
          sheet.x + col * sheet.fw,
          sheet.y + row * sheet.fh,
          sheet.fw,
          sheet.fh,
        );
      }
    }
  }

  registeredAtlasTextures.add(tex);
  return true;
}

export function ensureAllLoadedWorldAtlasFrames(scene: Phaser.Scene): void {
  for (const atlasId of ALL_WORLD_ATLAS_IDS) {
    registerWorldAtlasFrames(scene, atlasId);
  }
}

export function queueWorldAtlas(
  scene: WorldSceneSurface,
  atlasId: WorldAtlasId,
  retryMissing = false,
): boolean {
  const meta = WORLD_ATLASES.atlases[atlasId];
  if (!meta) return false;
  if (scene.textures.exists(meta.key)) {
    registerWorldAtlasFrames(scene, atlasId);
    return false;
  }
  const token = atlasQueueToken(atlasId);
  if (scene.queuedTextures?.has(token) && !retryMissing) {
    return false;
  }
  scene.queuedTextures?.add(token);
  scene.load.image(meta.key, withWorldAssetVersion(meta.url));
  scene.load.once(`filecomplete-image-${meta.key}`, () => {
    registerWorldAtlasFrames(scene, atlasId);
  });
  return true;
}

export function queueCoreWorldAtlases(
  scene: WorldSceneSurface,
  retryMissing = false,
): boolean {
  let queued = false;
  for (const atlasId of ALL_WORLD_ATLAS_IDS) {
    if (queueWorldAtlas(scene, atlasId, retryMissing)) {
      queued = true;
    }
  }
  return queued;
}

function canonicalStaticUrl(urlOrAlias: string): string {
  if (urlOrAlias === "portal-marker") return PORTAL_MARKER_CANONICAL_URL;
  if (urlOrAlias === "glow-soft") return GLOW_SOFT_CANONICAL_URL;
  return normalizeWorldAssetUrl(urlOrAlias);
}

export function resolveStaticSprite(
  scene: Phaser.Scene,
  urlOrAlias: string,
): ResolvedStaticSprite | null {
  const canonical = canonicalStaticUrl(urlOrAlias);
  if (!canonical) return null;

  const hit = lookupAtlasImage(canonical);
  if (hit && scene.textures.exists(hit.atlasKey)) {
    registerWorldAtlasFrames(scene, hit.atlas);
    const tex = scene.textures.get(hit.atlasKey);
    if (
      tex &&
      typeof tex.add === "function" &&
      (typeof tex.has !== "function" || !tex.has(hit.canonicalUrl))
    ) {
      tex.add(hit.canonicalUrl, 0, hit.x, hit.y, hit.w, hit.h);
    }
    return { key: hit.atlasKey, frame: hit.canonicalUrl };
  }

  if (
    (urlOrAlias === "portal-marker" || urlOrAlias === "glow-soft") &&
    scene.textures.exists(urlOrAlias)
  ) {
    return { key: urlOrAlias };
  }

  const directKey = textureKey(canonical);
  if (scene.textures.exists(directKey)) {
    return { key: directKey };
  }

  if (urlOrAlias !== canonical) {
    const rawKey = textureKey(urlOrAlias);
    if (scene.textures.exists(rawKey)) {
      return { key: rawKey };
    }
  }

  return null;
}

export function resolveStaticCroppedSprite(
  scene: Phaser.Scene,
  url: string,
  crop: { x: number; y: number; width: number; height: number },
): ResolvedStaticSprite | null {
  const canonical = normalizeWorldAssetUrl(url);
  if (!canonical) return null;

  const hit = lookupAtlasImage(canonical);
  if (hit && scene.textures.exists(hit.atlasKey)) {
    registerWorldAtlasFrames(scene, hit.atlas);
    const tex = scene.textures.get(hit.atlasKey);
    const frameKey = `${hit.canonicalUrl}#crop:${crop.x}:${crop.y}:${crop.width}:${crop.height}`;
    if (
      tex &&
      typeof tex.add === "function" &&
      (typeof tex.has !== "function" || !tex.has(frameKey))
    ) {
      tex.add(
        frameKey,
        0,
        hit.x + crop.x,
        hit.y + crop.y,
        crop.width,
        crop.height,
      );
    }
    return { key: hit.atlasKey, frame: frameKey };
  }

  const standaloneKey = scene.textures.exists(textureKey(canonical))
    ? textureKey(canonical)
    : url !== canonical && scene.textures.exists(textureKey(url))
      ? textureKey(url)
      : null;
  if (!standaloneKey) return null;

  const tex = scene.textures.get(standaloneKey);
  const frameKey = `crop:${crop.x}:${crop.y}:${crop.width}:${crop.height}`;
  if (
    tex &&
    typeof tex.add === "function" &&
    (typeof tex.has !== "function" || !tex.has(frameKey))
  ) {
    tex.add(frameKey, 0, crop.x, crop.y, crop.width, crop.height);
  }
  return { key: standaloneKey, frame: frameKey };
}

export function hasStaticSprite(
  scene: Phaser.Scene,
  urlOrAlias: string,
): boolean {
  return resolveStaticSprite(scene, urlOrAlias) !== null;
}

export function resolveSheetSprite(
  scene: Phaser.Scene,
  keyOrUrl: string,
): ResolvedSheetSprite | null {
  if (!keyOrUrl) return null;

  if (keyOrUrl.startsWith("dyed_")) {
    if (scene.textures.exists(keyOrUrl)) {
      return { key: keyOrUrl, frameOf: identityFrame, sheet: null };
    }
    return null;
  }

  const sheet =
    lookupAtlasSheet(keyOrUrl) ?? lookupAtlasSheetByUrl(keyOrUrl);
  if (sheet && scene.textures.exists(sheet.atlasKey)) {
    registerWorldAtlasFrames(scene, sheet.atlas);
    return {
      key: sheet.atlasKey,
      frameOf: (idx: number) => atlasSheetFrameName(sheet.key, idx),
      sheet,
    };
  }

  const isUrl =
    keyOrUrl.includes("/") ||
    keyOrUrl.startsWith("data:") ||
    keyOrUrl.startsWith("blob:");
  if (isUrl) {
    const rawKey = textureKey(keyOrUrl);
    if (scene.textures.exists(rawKey)) {
      return { key: rawKey, frameOf: identityFrame, sheet: null };
    }
    const canonical = normalizeWorldAssetUrl(keyOrUrl);
    if (canonical && canonical !== keyOrUrl) {
      const canonicalKey = textureKey(canonical);
      if (scene.textures.exists(canonicalKey)) {
        return { key: canonicalKey, frameOf: identityFrame, sheet: null };
      }
    }
    return null;
  }

  if (scene.textures.exists(keyOrUrl)) {
    return { key: keyOrUrl, frameOf: identityFrame, sheet: null };
  }

  return null;
}

export function hasSheetSprite(
  scene: Phaser.Scene,
  keyOrUrl: string,
): boolean {
  return resolveSheetSprite(scene, keyOrUrl) !== null;
}

export function setSheetSpriteFrame(
  scene: Phaser.Scene,
  sprite: Phaser.GameObjects.Sprite | null | undefined,
  keyOrUrl: string,
  frameIndex: number,
): void {
  if (!sprite) return;
  const ref = scene.textures ? resolveSheetSprite(scene, keyOrUrl) : null;
  if (ref) {
    const frame = ref.frameOf(frameIndex);
    if (sprite.texture?.key !== ref.key && typeof sprite.setTexture === "function") {
      sprite.setTexture(ref.key, frame);
    } else {
      sprite.setFrame?.(frame);
    }
  } else {
    sprite.setFrame?.(frameIndex);
  }
}
