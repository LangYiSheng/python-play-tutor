import { describe, expect, it } from "vitest";
import {
  isFirstVisit,
  prewarmFor,
} from "../src/features/world/travelPresentation";
import {
  chapterMapBundleCacheKey,
  clearChapterMapBundleCache,
  getOrBuildChapterMapBundle,
  resolveActiveTownMap,
} from "../src/game/world/chapterMapRuntime";
import type { SrwAtlasManifest, TownMeta } from "../src/game/world/townMeta";
import type { GeneratedTiledMap } from "../../shared/world/chapterMap";
import type { Chapter } from "../src/shared/types";
import atlasManifestRaw from "../public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import townHubMapRaw from "../public/assets/maps/town_hub.json";
import townHubMetaRaw from "../public/assets/maps/town_hub_meta.json";

describe("travelPresentation helpers", () => {
  it("evaluates every branch of isFirstVisit", () => {
    const emptySeen = new Set<number>();
    const unseenTask = { earned_stars: 0, chapter_cleared: false };

    // True only for forward/teleport to unseen, different chapter with 0 stars and not cleared
    expect(
      isFirstVisit({
        mode: "next_chapter",
        targetId: 2,
        currentId: 1,
        seen: emptySeen,
        task: unseenTask,
      }),
    ).toBe(true);
    expect(
      isFirstVisit({
        mode: "statue",
        targetId: 3,
        currentId: 1,
        seen: emptySeen,
        task: unseenTask,
      }),
    ).toBe(true);
    expect(
      isFirstVisit({
        mode: "map_teleport",
        targetId: 3,
        currentId: 1,
        seen: emptySeen,
        task: unseenTask,
      }),
    ).toBe(true);

    // prev_chapter -> false
    expect(
      isFirstVisit({
        mode: "prev_chapter",
        targetId: 1,
        currentId: 2,
        seen: emptySeen,
        task: unseenTask,
      }),
    ).toBe(false);

    // Missing target -> false
    expect(
      isFirstVisit({
        mode: "next_chapter",
        targetId: null,
        currentId: 1,
        seen: emptySeen,
        task: unseenTask,
      }),
    ).toBe(false);

    // Same chapter -> false
    expect(
      isFirstVisit({
        mode: "statue",
        targetId: 2,
        currentId: 2,
        seen: emptySeen,
        task: unseenTask,
      }),
    ).toBe(false);

    // Already seen in current session -> false
    expect(
      isFirstVisit({
        mode: "next_chapter",
        targetId: 2,
        currentId: 1,
        seen: new Set([2]),
        task: unseenTask,
      }),
    ).toBe(false);

    // Missing task -> conservative false
    expect(
      isFirstVisit({
        mode: "next_chapter",
        targetId: 2,
        currentId: 1,
        seen: emptySeen,
        task: null,
      }),
    ).toBe(false);

    // Already earned stars -> false
    expect(
      isFirstVisit({
        mode: "next_chapter",
        targetId: 2,
        currentId: 1,
        seen: emptySeen,
        task: { earned_stars: 1, chapter_cleared: false },
      }),
    ).toBe(false);

    // Already cleared -> false
    expect(
      isFirstVisit({
        mode: "next_chapter",
        targetId: 2,
        currentId: 1,
        seen: emptySeen,
        task: { earned_stars: 0, chapter_cleared: true },
      }),
    ).toBe(false);
  });

  it("builds prewarm parameters whose cache key matches resolveActiveTownMap exactly", () => {
    clearChapterMapBundleCache();
    expect(prewarmFor(undefined)).toBeNull();
    expect(
      prewarmFor({
        id: 1,
        title: "序章",
        order_index: 1,
        available: true,
        map_mode: "fixed_hub",
        map_revision: 1,
      }),
    ).toBeNull();
    expect(
      prewarmFor({
        id: 2,
        title: "缺配置",
        order_index: 2,
        available: true,
        map_mode: "procedural",
        map_config: null,
        map_revision: 1,
      }),
    ).toBeNull();

    const ch: Chapter = {
      id: 20,
      title: "列表与循环",
      order_index: 3,
      available: true,
      map_mode: "procedural",
      map_revision: 4,
      map_config: {
        theme: "spring_academy",
        scale_mode: "compact",
        seed: "PREWARM-KEY-SYNC",
      },
    };
    const prewarm = prewarmFor(ch)!;
    expect(prewarm).toEqual({
      chapterId: 20,
      mapRevision: 4,
      orderIndex: 3,
      title: "列表与循环",
      config: ch.map_config,
    });

    const manifest = atlasManifestRaw as unknown as SrwAtlasManifest;
    const fixedMeta = townHubMetaRaw as unknown as TownMeta;
    const fixedTiled = townHubMapRaw as unknown as GeneratedTiledMap;

    const prewarmKey = chapterMapBundleCacheKey({
      chapterId: prewarm.chapterId,
      mapRevision: prewarm.mapRevision,
      chapterIndex: prewarm.orderIndex >= 2 ? prewarm.orderIndex : 2,
      chapterTitle: prewarm.title,
      config: prewarm.config,
    });
    const runtimeKey = chapterMapBundleCacheKey({
      chapterId: ch.id,
      mapRevision: ch.map_revision,
      chapterIndex: ch.order_index >= 2 ? ch.order_index : 2,
      chapterTitle: ch.title,
      config: ch.map_config!,
    });
    expect(prewarmKey).toBe(runtimeKey);

    const warmed = getOrBuildChapterMapBundle(
      {
        chapterId: prewarm.chapterId,
        mapRevision: prewarm.mapRevision,
        chapterIndex: prewarm.orderIndex >= 2 ? prewarm.orderIndex : 2,
        chapterTitle: prewarm.title,
        config: prewarm.config,
      },
      manifest,
    );
    const resolved = resolveActiveTownMap({
      chapterMap: {
        chapter_id: ch.id,
        map_mode: "procedural",
        map_revision: ch.map_revision!,
        map_config: ch.map_config!,
        map_compiled: null,
      },
      chapterOrderIndex: ch.order_index,
      chapterTitle: ch.title,
      manifest,
      fixedTownMeta: fixedMeta,
      fixedTiledMap: fixedTiled,
    });
    expect(resolved.tiledMap).toBe(warmed.tiledMap);
    expect(resolved.townMeta).toBe(warmed.townMeta);
  });
});
