import {
  buildChapterMapBundle,
  compiledMapMatches,
  type AtlasManifestLike,
  type ChapterCompiledMap,
  type ChapterMapConfig,
  type ChapterMapWorldPayload,
  type GeneratedChapterMapBundle,
  type GeneratedTiledMap,
} from "../../../../shared/world/chapterMap";
import type { SrwAtlasManifest, TownMeta } from "./townMeta";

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
    const compiled =
      chapterMap.map_compiled && compiledMapMatches(chapterMap.map_compiled, bundle.compiled)
        ? chapterMap.map_compiled
        : bundle.compiled;
    return {
      isProcedural: true,
      signature: chapterMapSignature(chapterMap),
      townMeta: bundle.townMeta as unknown as TownMeta,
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
