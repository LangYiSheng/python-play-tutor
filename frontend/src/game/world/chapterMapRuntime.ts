import {
  buildChapterMapBundle,
  compiledMapMatches,
  decodeBlockedBitset,
  type AtlasManifestLike,
  type ChapterCompiledMap,
  type ChapterMapConfig,
  type ChapterMapWorldPayload,
  type GeneratedChapterMapBundle,
  type GeneratedTiledMap,
} from "../../../../shared/world/chapterMap";
import type { SrwAtlasManifest, TownMeta } from "./townMeta";

function serverBlockedTiles(compiled: ChapterCompiledMap | null | undefined, meta: TownMeta) {
  if (!compiled || compiled.width !== meta.width || compiled.height !== meta.height) return null;
  const encoded = compiled.blocked_b64;
  const bytes = Math.ceil(meta.width * meta.height / 8);
  if (typeof encoded !== "string" || encoded.length !== 4 * Math.ceil(bytes / 3)
      || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
      || encoded.replace(/=+$/, "").length !== Math.ceil(bytes * 8 / 6)) return null;
  return decodeBlockedBitset(encoded, meta.width, meta.height);
}

const MAX_BUNDLE_CACHE = 16;
const bundleCache = new Map<string, GeneratedChapterMapBundle>();

function getCachedBundle(key: string): GeneratedChapterMapBundle | undefined {
  const hit = bundleCache.get(key);
  if (hit) {
    bundleCache.delete(key);
    bundleCache.set(key, hit);
  }
  return hit;
}

function setCachedBundle(key: string, bundle: GeneratedChapterMapBundle) {
  if (bundleCache.has(key)) bundleCache.delete(key);
  bundleCache.set(key, bundle);
  while (bundleCache.size > MAX_BUNDLE_CACHE) {
    const oldest = bundleCache.keys().next().value;
    if (oldest === undefined) break;
    bundleCache.delete(oldest);
  }
}

export function clearChapterMapBundleCache() {
  bundleCache.clear();
}

export function chapterMapBundleCacheKey(params: {
  chapterId?: number | null;
  mapRevision?: number | null;
  chapterIndex: number;
  chapterTitle?: string;
  config: ChapterMapConfig;
}): string {
  const { chapterId, mapRevision, chapterIndex, chapterTitle, config } = params;
  return `${chapterId ?? "none"}:${chapterIndex}:${(chapterTitle ?? "").trim()}:${mapRevision ?? 0}:${config.theme}:${config.scale_mode}:${config.seed}`;
}

export function chapterMapSignature(chapterMap?: ChapterMapWorldPayload | null): string {
  if (!chapterMap || chapterMap.map_mode !== "procedural" || !chapterMap.map_config) {
    return "fixed_hub";
  }
  const cfg = chapterMap.map_config;
  return `procedural:${chapterMap.chapter_id ?? "none"}:${chapterMap.map_revision}:${cfg.theme}:${cfg.scale_mode}:${cfg.seed}`;
}

export function getOrBuildChapterMapBundle(
  params: {
    chapterId?: number | null;
    mapRevision?: number | null;
    chapterIndex: number;
    chapterTitle?: string;
    config: ChapterMapConfig;
  },
  manifest: SrwAtlasManifest | AtlasManifestLike,
): GeneratedChapterMapBundle {
  const key = chapterMapBundleCacheKey(params);
  const cached = getCachedBundle(key);
  if (cached) return cached;
  const bundle = buildChapterMapBundle(
    {
      chapterIndex: Math.max(2, Math.trunc(params.chapterIndex || 2)),
      chapterTitle: params.chapterTitle,
      theme: params.config.theme,
      scaleMode: params.config.scale_mode,
      seed: params.config.seed,
    },
    manifest,
  );
  setCachedBundle(key, bundle);
  return bundle;
}

export interface ResolvedActiveTownMap {
  isProcedural: boolean;
  signature: string;
  townMeta: TownMeta;
  tiledMap: GeneratedTiledMap;
  compiled: ChapterCompiledMap | null;
}

export function resolveActiveTownMap(params: {
  chapterMap?: ChapterMapWorldPayload | null;
  chapterOrderIndex?: number;
  chapterTitle?: string;
  manifest: SrwAtlasManifest;
  fixedTownMeta: TownMeta;
  fixedTiledMap: GeneratedTiledMap;
}): ResolvedActiveTownMap {
  const { chapterMap, chapterOrderIndex, chapterTitle, manifest, fixedTownMeta, fixedTiledMap } = params;
  if (chapterMap?.map_mode === "procedural" && chapterMap.map_config) {
    const bundle = getOrBuildChapterMapBundle(
      {
        chapterId: chapterMap.chapter_id,
        mapRevision: chapterMap.map_revision,
        chapterIndex: chapterOrderIndex && chapterOrderIndex >= 2 ? chapterOrderIndex : 2,
        chapterTitle,
        config: chapterMap.map_config,
      },
      manifest,
    );
    const baseMeta = bundle.townMeta as unknown as TownMeta;
    const serverCompiled = chapterMap.map_compiled;
    const serverBlocked = serverBlockedTiles(serverCompiled, baseMeta);
    const compiled =
      serverCompiled && compiledMapMatches(serverCompiled, bundle.compiled)
        ? serverCompiled
        : serverCompiled && serverBlocked
          ? { ...bundle.compiled, blocked_b64: serverCompiled.blocked_b64 }
          : bundle.compiled;
    const townMeta: TownMeta = serverBlocked
      ? {
          ...baseMeta,
          navGrid: baseMeta.navGrid.map((cell, i) => serverBlocked[i] ? 9 : cell),
        }
      : baseMeta;
    return {
      isProcedural: true,
      signature: chapterMapSignature(chapterMap),
      townMeta,
      tiledMap: bundle.tiledMap,
      compiled,
    };
  }
  return {
    isProcedural: false,
    signature: "fixed_hub",
    townMeta: fixedTownMeta,
    tiledMap: fixedTiledMap,
    compiled: null,
  };
}
