import { afterEach, describe, expect, it, vi } from "vitest";
import { THEME_MAP } from "../../shared/world/chapterMap";
import { computeApronPadding, buildGateConfigs } from "../src/features/map/apronBaker";
import {
  buildRegionChapters,
  buildTownPlaceItems,
  resolveTownGateStates,
  resolveTownMainGoal,
  taskKindToBuildingId,
} from "../src/features/map/chapterState";
import {
  EDGE_CLASS,
  buildFallbackEdgeSample,
  sampleTownEdgesFromStrips,
} from "../src/features/map/edgeSampler";
import { placeLabelsGreedy, rectsOverlap } from "../src/features/map/labelLayout";
import {
  REGION_TILE,
  buildRouteGeometry,
  clampRegionCamera,
  computeBakingBox,
  getAllowedRegionStops,
  pickRegionDefaultStop,
  solveRegionLayout,
} from "../src/features/map/layoutSolver";
import { classifyTerrainGrid, createRegionFeatures } from "../src/features/map/terrainField";
import { FORBIDDEN_STAGE_HEX } from "../src/features/map/palette";
import {
  MAX_TOWN_LRU,
  cancelPendingTownLoad,
  clearTownPreviewCache,
  getTownCacheSize,
  getTownDecodeCount,
  loadTownPreviewEntry,
  syncMapCacheOwner,
} from "../src/features/map/townCache";
import { clampTownCamera, getAllowedTownStops } from "../src/features/map/townCamera";
import { stageContextFor } from "../src/game/config/worldConfig";
import { paintMapPreview } from "../src/game/config/worldRender";
import type { Chapter, World } from "../src/shared/types";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

vi.mock("../src/game/config/worldRender", () => ({
  paintMapPreview: vi.fn(async () => undefined),
}));

const FORBIDDEN_THEME_LABELS = [
  "青松主镇",
  "星夜林间",
  "丰收田园",
  ...Object.values(THEME_MAP).map((t) => t.name),
];

afterEach(() => {
  clearTownPreviewCache();
  vi.mocked(paintMapPreview).mockClear();
});

describe("v4 region layout solver and camera invariants", () => {
  it.each([1, 2, 3, 4, 6, 8, 12, 14, 20, 24])(
    "solves centered layout and preserves full-bleed camera invariant for %i chapters",
    (count) => {
      const chapters = Array.from({ length: count }, (_, idx) => ({
        id: idx + 1,
        order: idx + 1,
      }));
      for (const dpr of [1, 2]) {
        const vpW = 1120;
        const vpH = 680;
        const layout = solveRegionLayout(chapters, vpW, vpH, dpr, "test-seed");
        expect(layout.nodes).toHaveLength(count);
        expect(layout.nodeCentroid.x).toBeGreaterThanOrEqual(layout.RWithMarket.x0);
        expect(layout.nodeCentroid.x).toBeLessThanOrEqual(layout.RWithMarket.x1);
        expect(layout.nodeCentroid.y).toBeGreaterThanOrEqual(layout.RWithMarket.y0);
        expect(layout.nodeCentroid.y).toBeLessThanOrEqual(layout.RWithMarket.y1);

        const route = buildRouteGeometry(layout);
        expect(route.segments).toHaveLength(Math.max(0, count - 1));

        const devW = vpW * dpr;
        const devH = vpH * dpr;
        const B = computeBakingBox(layout.RWithMarket, devW, devH, dpr);
        const stops = getAllowedRegionStops(layout.S, dpr);

        for (const s of stops) {
          for (const [cx, cy] of [
            [layout.nodeCentroid.x * REGION_TILE, layout.nodeCentroid.y * REGION_TILE],
            [-9999, -9999],
            [9999, 9999],
          ] as const) {
            const cam = { cx, cy, s };
            const tf = clampRegionCamera(cam, layout.RWithMarket, B, devW, devH);
            expect(tf.invariantOk).toBe(true);
            expect(tf.ox).toBeLessThanOrEqual(0);
            expect(tf.oy).toBeLessThanOrEqual(0);
            expect(tf.ox + tf.drawW).toBeGreaterThanOrEqual(devW);
            expect(tf.oy + tf.drawH).toBeGreaterThanOrEqual(devH);
          }
        }
      }
    },
  );

  it.each([1, 2, 3, 4, 6, 8, 12, 14, 20, 24])(
    "keeps identical world topology, nodes, routes, and terrain across all viewport sizes and DPRs for %i chapters",
    (count) => {
      const chapters = Array.from({ length: count }, (_, idx) => ({
        id: idx + 1,
        order: idx + 1,
        theme: (idx === 0 ? "fixed_hub" : "spring_academy") as "fixed_hub" | "spring_academy",
        unlocked: idx < Math.max(2, Math.ceil(count / 2)),
      }));
      const baseline = solveRegionLayout(chapters, 1150, 756, 1, "qingsong-1");
      const baseRoute = buildRouteGeometry(baseline);
      const baseFeatures = createRegionFeatures(baseline, baseRoute, chapters);
      const baseB = computeBakingBox(baseline.RWithMarket, 1150, 756, 1);
      const baseField = classifyTerrainGrid(baseB, baseline.RWithMarket, {
        mode: "region",
        seedHash: baseline.seedHash,
        rotDeg: baseFeatures.rotDeg,
        features: baseFeatures,
        themeBias: null,
      });

      const viewports: readonly [number, number, number][] = [
        [640, 480, 1],
        [960, 700, 1],
        [1560, 940, 1],
        [2200, 1200, 1],
        [960, 700, 2],
        [1560, 940, 2],
      ];

      for (const [vpW, vpH, dpr] of viewports) {
        const next = solveRegionLayout(chapters, vpW, vpH, dpr, "qingsong-1");
        expect(next.pattern).toBe(baseline.pattern);
        expect(next.dx).toBe(baseline.dx);
        expect(next.dy).toBe(baseline.dy);
        expect(next.nodes).toEqual(baseline.nodes);
        expect(next.R).toEqual(baseline.R);
        expect(next.RWithMarket).toEqual(baseline.RWithMarket);
        expect(next.emptyCorner).toEqual(baseline.emptyCorner);
        expect(next.nodeCentroid).toEqual(baseline.nodeCentroid);
        expect(next.S).toBe(pickRegionDefaultStop(next.RWithMarket, vpW, vpH, dpr));

        const nextRoute = buildRouteGeometry(next);
        expect(nextRoute.segments).toEqual(baseRoute.segments);

        const nextFeatures = createRegionFeatures(next, nextRoute, chapters);
        const nextB = computeBakingBox(next.RWithMarket, vpW * dpr, vpH * dpr, dpr);
        const nextField = classifyTerrainGrid(nextB, next.RWithMarket, {
          mode: "region",
          seedHash: next.seedHash,
          rotDeg: nextFeatures.rotDeg,
          features: nextFeatures,
          themeBias: null,
        });

        // Every tile inside RWithMarket (chapters + market clearing) must be identical across viewports/DPRs
        for (let ty = baseline.RWithMarket.y0; ty < baseline.RWithMarket.y1; ty++) {
          for (let tx = baseline.RWithMarket.x0; tx < baseline.RWithMarket.x1; tx++) {
            const baseIdx = (ty - baseB.y0) * baseField.Bw + (tx - baseB.x0);
            const nextIdx = (ty - nextB.y0) * nextField.Bw + (tx - nextB.x0);
            expect(nextField.grid[nextIdx]).toBe(baseField.grid[baseIdx]);
          }
        }
      }
    },
  );
});

describe("v4 town edge sampler, apron padding, and camera invariants", () => {
  it("produces deterministic edge samples, honors blockedBitset, and avoids dark-green fallback hex", () => {
    const W = 12;
    const H = 10;
    const bandPx = 32;
    const topData = new Uint8ClampedArray(W * 16 * bandPx * 4);
    const botData = new Uint8ClampedArray(W * 16 * bandPx * 4);
    const leftData = new Uint8ClampedArray(bandPx * H * 16 * 4);
    const rightData = new Uint8ClampedArray(bandPx * H * 16 * 4);

    // Fill all strips with warm bright meadow grass, plus one dark tile on top row (tile x=3, y=0)
    const fillRgb = (arr: Uint8ClampedArray, r: number, g: number, b: number) => {
      for (let i = 0; i < arr.length; i += 4) {
        arr[i] = r;
        arr[i + 1] = g;
        arr[i + 2] = b;
        arr[i + 3] = 255;
      }
    };
    fillRgb(topData, 140, 185, 118);
    fillRgb(botData, 140, 185, 118);
    fillRgb(leftData, 140, 185, 118);
    fillRgb(rightData, 140, 185, 118);

    // Paint a 2-tile canopy at (3, 0) and (4, 0) in topData dark enough to trigger FOLIAGE unless blockedBitset overrides it
    for (const tx of [3, 4]) {
      for (let ly = 0; ly < 16; ly++) {
        for (let lx = 0; lx < 16; lx++) {
          const idx = (ly * (W * 16) + tx * 16 + lx) * 4;
          topData[idx] = 48;
          topData[idx + 1] = 68;
          topData[idx + 2] = 44;
        }
      }
    }

    const gates = {
      entry: { edge: "south" as const, x: 5, y: H - 1, spawnX: 5, spawnY: H - 2 },
      exit: { edge: "east" as const, x: W - 1, y: 4, spawnX: W - 2, spawnY: 4 },
    };

    const withoutBitset = sampleTownEdgesFromStrips({
      W,
      H,
      theme: "spring_academy",
      gates,
      topData,
      botData,
      leftData,
      rightData,
    });
    expect(withoutBitset.edgeClass.north[3]).toBe(EDGE_CLASS.FOLIAGE);
    expect(withoutBitset.edgeClass.north[4]).toBe(EDGE_CLASS.FOLIAGE);
    expect(withoutBitset.edgeClass.south[5]).toBe(EDGE_CLASS.ROAD);
    expect(withoutBitset.edgeClass.east[4]).toBe(EDGE_CLASS.ROAD);
    expect(FORBIDDEN_STAGE_HEX).not.toContain(withoutBitset.fallbackGrassHex.toLowerCase());

    // Mark tiles (3, 0) and (4, 0) as walkable (0) in blockedBitset -> must correct FOLIAGE to GRASS
    const blockedBitset = new Uint8Array(W * H).fill(1);
    blockedBitset[3] = 0;
    blockedBitset[4] = 0;
    const withBitset = sampleTownEdgesFromStrips({
      W,
      H,
      theme: "spring_academy",
      gates,
      topData,
      botData,
      leftData,
      rightData,
      blockedBitset,
    });
    expect(withBitset.edgeClass.north[3]).toBe(EDGE_CLASS.GRASS);
    expect(withBitset.edgeClass.north[4]).toBe(EDGE_CLASS.GRASS);

    // Determinism check
    const repeat = sampleTownEdgesFromStrips({
      W,
      H,
      theme: "spring_academy",
      gates,
      topData,
      botData,
      leftData,
      rightData,
      blockedBitset,
    });
    expect(repeat.fallbackGrassHex).toBe(withBitset.fallbackGrassHex);
    expect(Array.from(repeat.edgeClass.north)).toEqual(Array.from(withBitset.edgeClass.north));
  });

  it("maintains full-bleed town camera invariant across all stops and extreme pans", () => {
    const W = 56;
    const H = 44;
    for (const dpr of [1, 2]) {
      const vpW = 1280;
      const vpH = 720;
      const stops = getAllowedTownStops(W, H, vpW, vpH, dpr, true);
      const { Ax, Ay } = computeApronPadding(W, H, vpW, vpH, stops[0]!);
      const edgeSample = buildFallbackEdgeSample(W, H, "fixed_hub", {
        entry: { edge: "south", x: 28, y: 42, spawnX: 28, spawnY: 40 },
        exit: { edge: "east", x: 54, y: 27, spawnX: 52, spawnY: 27 },
      });
      const gateConfigs = buildGateConfigs(W, H, edgeSample, {
        entry: { mode: "hidden", passed: false, neighbor: null, lockReason: "" },
        exit: { mode: "open", passed: false, neighbor: null, lockReason: "" },
      });
      const apron = {
        gateSig: "hidden:0|open:0",
        Ax,
        Ay,
        BF: { x0: -Ax, y0: -Ay, x1: W + Ax, y1: H + Ay },
        fCanvas: null,
        nStrips: null,
        signposts: [],
        fireflies: [],
        gateConfigs,
      };

      for (const cssPerTile of stops) {
        for (const [cx, cy] of [
          [W * 0.5, H * 0.5],
          [-500, -500],
          [500, 500],
        ] as const) {
          const cam = { cx, cy, cssPerTile };
          const tf = clampTownCamera(cam, W, H, vpW, vpH, dpr, apron, true);
          expect(tf.invariantOk).toBe(true);
        }
      }
    }
  });
});

describe("v4 town LRU cache and region zero-decode guard", () => {
  it("discards a late town bitmap after switching back to the region", async () => {
    let finish!: () => void;
    vi.mocked(paintMapPreview).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const pending = loadTownPreviewEntry({
      cacheKey: "indoor:library", mapKey: "library", chapterId: 1, theme: "fixed_hub",
      stageContext: stageContextFor(1, [], undefined, null, false), proceduralSpec: null,
    });
    cancelPendingTownLoad();
    expect(vi.mocked(paintMapPreview).mock.lastCall?.[2]?.aborted).toBe(true);
    finish();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(getTownCacheSize()).toBe(0);
    expect(getTownDecodeCount()).toBe(0);
  });

  it("enforces MAX_TOWN_LRU=2, rejects decoding in region view, and clears on owner change", async () => {
    expect(MAX_TOWN_LRU).toBe(2);
    syncMapCacheOwner("user1:class1");

    const stage = stageContextFor(1, [], undefined, null, false);
    await expect(
      loadTownPreviewEntry(
        {
          cacheKey: "fixed:town_hub",
          mapKey: "town_hub",
          chapterId: 1,
          theme: "fixed_hub",
          stageContext: stage,
          proceduralSpec: null,
        },
        { inRegionView: true },
      ),
    ).rejects.toThrow(/禁止解码/);
    expect(getTownDecodeCount()).toBe(0);
    expect(getTownCacheSize()).toBe(0);

    const first = await loadTownPreviewEntry({
      cacheKey: "indoor:library",
      mapKey: "library",
      chapterId: 1,
      theme: "fixed_hub",
      stageContext: stage,
      proceduralSpec: null,
    });
    expect(first.fromCache).toBe(false);
    expect(getTownCacheSize()).toBe(1);

    const second = await loadTownPreviewEntry({
      cacheKey: "indoor:workshop",
      mapKey: "workshop",
      chapterId: 1,
      theme: "fixed_hub",
      stageContext: stage,
      proceduralSpec: null,
    });
    expect(second.fromCache).toBe(false);
    expect(getTownCacheSize()).toBe(2);

    // Loading a 3rd entry evicts oldest (library) and zeroes its canvas
    const third = await loadTownPreviewEntry({
      cacheKey: "indoor:arena",
      mapKey: "arena",
      chapterId: 1,
      theme: "fixed_hub",
      stageContext: stage,
      proceduralSpec: null,
    });
    expect(third.fromCache).toBe(false);
    expect(getTownCacheSize()).toBe(2);
    expect(first.entry.canvas.width).toBe(0);
    expect(first.entry.canvas.height).toBe(0);

    // Cache hit does not decode again
    const hit = await loadTownPreviewEntry({
      cacheKey: "indoor:workshop",
      mapKey: "workshop",
      chapterId: 1,
      theme: "fixed_hub",
      stageContext: stage,
      proceduralSpec: null,
    });
    expect(hit.fromCache).toBe(true);
    expect(getTownDecodeCount()).toBe(3);

    // Switching owner clears cache immediately
    expect(syncMapCacheOwner("user2:class1")).toBe(true);
    expect(getTownCacheSize()).toBe(0);
  });
});

describe("v4 chapter state mapping and simplification rules", () => {
  it("maps real task kinds to actual world.json building IDs, omits cottages, and strips theme names", () => {
    expect(taskKindToBuildingId("reading")).toBe("library");
    expect(taskKindToBuildingId("objective")).toBe("workshop");
    expect(taskKindToBuildingId("programming")).toBe("arena");
    expect(taskKindToBuildingId("assessment")).toBe("mayor_hall");

    const orderedChapters: Chapter[] = [
      { id: 1, order_index: 1, title: "变量与类型", available: true, map_mode: "fixed_hub" },
      {
        id: 2,
        order_index: 2,
        title: "分支与循环",
        available: true,
        map_mode: "procedural",
        map_config: { theme: "water_boardwalk", scale_mode: "standard", seed: "S2" },
      },
      {
        id: 3,
        order_index: 3,
        title: "函数基础",
        available: true,
        map_mode: "procedural",
        map_config: { theme: "starlit_woods", scale_mode: "compact", seed: "S3" },
      },
    ];
    const taskChapters = [
      makeTaskChapter({
        id: 1,
        title: "变量与类型",
        order_index: 1,
        earned_stars: 1,
        threshold_stars: 3,
        tasks: [
          makeChapterTask({
            id: "r1",
            title: "阅读变量讲义",
            kind: "reading",
            stars: 1,
            max_stars: 3,
            completed: false,
          }),
        ],
      }),
    ];
    const world: World = {
      default_role: null,
      current_chapter_id: 1,
      unlocked_chapter_ids: [1, 2],
      player: { map_key: "town_hub", tile_x: 28, tile_y: 34, direction: "down" },
      chapters: orderedChapters,
      npcs: [],
      flags: [],
    };

    const regionChapters = buildRegionChapters({
      orderedChapters,
      taskChapters,
      world,
      isChapterUnlocked: (id) => id <= 2,
      chapterLockReason: (id) => (id > 2 ? "请先通关前置章节" : ""),
    });

    const stage = stageContextFor(1, orderedChapters, taskChapters[0], null, false);
    const gateStates = resolveTownGateStates({
      viewingChapterId: 1,
      currentOrder: 1,
      regionChapters,
      stageContext: stage,
    });
    const goal = resolveTownMainGoal(taskChapters[0], world);
    expect(goal?.buildingId).toBe("library");

    const places = buildTownPlaceItems({
      mapKey: "town_hub",
      world,
      stageContext: stage,
      compiled: null,
      taskChapter: taskChapters[0],
      chapterUnlocked: true,
      chapterLockReason: "",
      otherChapter: false,
      mainGoal: goal,
      gateStates,
    });

    // Strictly NO decorative cottages
    expect(places.some((p) => p.id.startsWith("cottage"))).toBe(false);
    expect(places.some((p) => p.label.includes("小屋") || p.label.includes("茶庐") || p.label.includes("客舍"))).toBe(
      false,
    );

    // Core venues + shrine + exit gate present
    const ids = places.map((p) => p.id);
    expect(ids).toContain("library");
    expect(ids).toContain("workshop");
    expect(ids).toContain("arena");
    expect(ids).toContain("mayor_hall");
    expect(ids).toContain("teleport_shrine");
    expect(ids).toContain("chapter_exit");
    expect(places.find((p) => p.id === "library")?.isMainQuest).toBe(true);

    // Strictly NO procedural theme names anywhere in chapter or place UI copy
    const allUiText = [
      ...regionChapters.flatMap((c) => [c.title, c.shortTitle, c.lockReason]),
      ...places.flatMap((p) => [p.label, p.subtitle, p.shortSub, p.purpose, p.lockReason ?? ""]),
    ].join(" ");
    for (const forbidden of FORBIDDEN_THEME_LABELS) {
      expect(allUiText).not.toContain(forbidden);
    }
  });
});

describe("v4 greedy label layout", () => {
  it("places overlapping anchors without pairwise collisions", () => {
    const inputs = Array.from({ length: 6 }, (_, i) => ({
      id: `item-${i}`,
      ax: 300 + (i % 3) * 18,
      ay: 240 + Math.floor(i / 3) * 16,
      w: 96,
      h: 26,
      prio: 200 - i * 10,
      prefOrder: ["up", "down", "right", "left"] as const,
      gap: 10,
      canHide: false,
    }));
    const { placements, collisions } = placeLabelsGreedy(inputs, 800, 500);
    expect(collisions).toBe(0);
    const rects = [...placements.values()]
      .filter((p) => p.visible)
      .map((p) => ({ x: p.x, y: p.y, w: 96, h: 26 }));
    expect(rects.length).toBe(6);
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(rectsOverlap(rects[i]!, rects[j]!, 0)).toBe(false);
      }
    }
  });
});
