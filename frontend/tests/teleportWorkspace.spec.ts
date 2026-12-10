import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { THEME_MAP } from "../../shared/world/chapterMap";
import {
  MARKET_HALF_H,
  MARKET_HALF_W,
  REGION_TILE,
  STAMP_H,
  STAMP_W,
  buildRouteGeometry,
  clampRegionCamera,
  computeBakingBox,
  getAllowedRegionStops,
  solveRegionLayout,
} from "../src/features/map/layoutSolver";
import {
  classifyTerrainGrid,
  createMarketIsland,
  createRegionFeatures,
} from "../src/features/map/terrainField";
import { TILE_ID } from "../src/features/map/tilesetC";
import { clearTownPreviewCache, getTownDecodeCount } from "../src/features/map/townCache";
import { useSession } from "../src/shared/session";
import GameHUD from "../src/features/GameHUD.vue";
import OverlayHost from "../src/features/OverlayHost.vue";
import TeleportWorkspace from "../src/features/TeleportWorkspace.vue";
import { paintMapPreview } from "../src/game/config/worldRender";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

vi.mock("../src/game/config/worldRender", () => ({
  paintMapPreview: vi.fn(async () => undefined),
}));

vi.mock("../src/features/market/MarketCottageWorkspace.vue", () => ({
  default: defineComponent({ render: () => null }),
}));

const FORBIDDEN_THEME_LABELS = [
  "青松主镇",
  "星夜林间",
  "丰收田园",
  ...Object.values(THEME_MAP).map((t) => t.name),
];

const mounted: VueWrapper[] = [];

beforeEach(() => {
  clearTownPreviewCache();
  vi.mocked(paintMapPreview).mockClear();
});

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  clearTownPreviewCache();
  await nextTick();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("opens on the Region Orbit Map with zero town decodes, shows star progress & task breakdown, and teleports via statue", async () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.world = {
    current_chapter_id: 2,
    default_role: null,
    player: { map_key: "town_hub", tile_x: 32, tile_y: 23, direction: "down" },
    chapters: [2, 3].map((id) => ({
      id,
      order_index: id,
      title: `课 ${id}`,
      available: true,
      map_mode: "procedural",
      map_config: { theme: "spring_academy", scale_mode: "standard", seed: `S${id}` },
    })),
    npcs: [],
    flags: [],
  };
  session.taskChapters = [
    makeTaskChapter({
      id: 2,
      title: "课 2",
      order_index: 2,
      completed: true,
      chapter_cleared: true,
      earned_stars: 5,
      threshold_stars: 2,
      tasks: [
        makeChapterTask({
          id: "a",
          title: "读",
          kind: "reading",
          task_role: "required",
          stars: 2,
          max_stars: 3,
          required: true,
          completed: true,
          current: 1,
          total: 1,
          unit: "页",
        }),
        makeChapterTask({
          id: "b",
          title: "练",
          kind: "objective",
          task_role: "optional",
          stars: 0,
          max_stars: 3,
          required: false,
          completed: false,
          current: 0,
          total: 1,
          unit: "题",
        }),
      ],
    }),
  ];
  session.open({ kind: "teleport" });

  const wrapper = mount(TeleportWorkspace, { attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();

  // Region map must decode ZERO town bitmaps
  expect(getTownDecodeCount()).toBe(0);
  expect(paintMapPreview).not.toHaveBeenCalled();

  // Zero procedural theme names in UI text
  for (const forbidden of FORBIDDEN_THEME_LABELS) {
    expect(wrapper.text()).not.toContain(forbidden);
  }

  // Current chapter 2 selected by default -> shows star progress & 4 task rows
  const detail = wrapper.get('[aria-label="所选章节详情"]');
  const progress = detail.get("progress").element as HTMLProgressElement;
  expect(progress.value).toBe(2);
  expect(progress.max).toBe(2);
  expect(detail.text()).toContain("本章星数 5 / 2 ★");
  expect(detail.text()).not.toContain("+3");
  expect(detail.findAll("dd").map((item) => item.text())).toEqual([
    "2 / 3 ★",
    "0 / 3 ★",
    "无任务",
    "无考核",
  ]);
  expect(detail.text()).toContain("当前所在");
  expect(detail.get("button.primary").text()).toContain("查看小镇");

  // Select chapter 3 (unlocked, no task data yet) -> shows fallback text & 传送至此章
  await wrapper.get('[aria-label="选择第 3 章 课 3"]').trigger("click");
  await nextTick();
  expect(detail.find("progress").exists()).toBe(false);
  expect(detail.text()).toContain("尚未取得本章任务进度");
  expect(detail.get("button.primary").text()).toContain("传送至此章");

  await detail.get("button.primary").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "", chapterId: 3, travelMode: "statue" });
  expect(session.workspace).toBeNull();
});

it("blocks teleporting and town-preview into a locked chapter before the previous chapter is cleared", async () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.world = {
    current_chapter_id: 1,
    default_role: null,
    player: { map_key: "town_hub", tile_x: 32, tile_y: 23, direction: "down" },
    chapters: [1, 2].map((id) => ({ id, order_index: id, title: `第${id}课`, available: true })),
    npcs: [],
    flags: [],
  };
  session.taskChapters = [
    makeTaskChapter({
      id: 1,
      title: "第1课",
      order_index: 1,
      completed: false,
      earned_stars: 0,
      threshold_stars: 2,
      tasks: [
        makeChapterTask({
          id: "a",
          title: "读",
          kind: "reading",
          task_role: "required",
          stars: 0,
          max_stars: 3,
          required: true,
          completed: false,
          current: 0,
          total: 1,
          unit: "页",
        }),
      ],
    }),
    makeTaskChapter({ id: 2, title: "第2课", order_index: 2, completed: false, tasks: [] }),
  ];
  session.open({ kind: "teleport" });

  const wrapper = mount(TeleportWorkspace, { attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();

  const lockedRow = wrapper.get('[aria-label="选择第 2 章 第2课"]');
  expect(lockedRow.classes()).toContain("is-locked");
  await lockedRow.trigger("click");
  await nextTick();

  const detail = wrapper.get('[aria-label="所选章节详情"]');
  expect(detail.text()).toContain("请先通关第 1 章「第1课」，再进入此章。");
  const primaryBtn = detail.get("button.primary");
  expect((primaryBtn.element as HTMLButtonElement).disabled).toBe(true);
  expect(primaryBtn.attributes("title")).toContain("请先通关第 1 章「第1课」，再进入此章。");
  expect(primaryBtn.text()).toContain("尚未解锁");
  expect((detail.get("button.town-secondary").element as HTMLButtonElement).disabled).toBe(true);

  await primaryBtn.trigger("click");
  expect(session.navigationTarget).toBeNull();
  expect(session.workspace).toEqual({ kind: "teleport" });
  expect(getTownDecodeCount()).toBe(0);
});

it("drills into Town view from Region map and unwinds via Esc before closing to .world-canvas", async () => {
  const world = document.createElement("div");
  world.className = "world-canvas";
  world.tabIndex = -1;
  document.body.append(world);

  setActivePinia(createPinia());
  const session = useSession();
  session.world = {
    current_chapter_id: 1,
    unlocked_chapter_ids: [1, 2],
    default_role: null,
    player: { map_key: "town_hub", tile_x: 28, tile_y: 34, direction: "down" },
    chapters: [1, 2].map((id) => ({ id, order_index: id, title: `章节${id}`, available: true })),
    npcs: [],
    flags: [],
  };
  session.open({ kind: "teleport" });

  const host = mount(
    defineComponent({
      setup: () => () => h(OverlayHost, { onClose: () => session.open(null) }),
    }),
    { attachTo: document.body },
  );
  mounted.push(host);
  await flushPromises();

  expect(host.get(".game-workspace-title h2").text()).toBe("章节传送");
  expect(host.find(".workspace-back").exists()).toBe(false);

  // Drill into Chapter 1 Town view
  await host.get('[aria-label="所选章节详情"] button.primary').trigger("click");
  await flushPromises();
  expect(host.get(".workspace-back").text()).toContain("返回青松郡");
  expect(host.find(".map-player").exists()).toBe(true);

  // First Esc returns to Region Map
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await flushPromises();
  expect(session.workspace).toEqual({ kind: "teleport" });
  expect(host.find(".workspace-back").exists()).toBe(false);

  // Second Esc closes workspace and returns focus to .world-canvas
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await flushPromises();
  expect(session.workspace).toBeNull();
  expect(document.activeElement).toBe(world);
});

it("shows empty open-chapters and empty task states cleanly in HUD and teleport workspace", () => {
  setActivePinia(createPinia());
  const session = useSession();

  // No open chapters -> friendly empty state
  const emptyTeleport = mount(TeleportWorkspace, { attachTo: document.body });
  mounted.push(emptyTeleport);
  expect(emptyTeleport.text()).toContain("当前班级暂无开放章节，请等待老师开放课程章节。");

  // Single chapter with no tasks -> shows empty task state cleanly
  session.taskChapters = [
    makeTaskChapter({ id: 1, title: "导学", order_index: 1, completed: true, chapter_cleared: true, tasks: [] }),
  ];
  const hud = mount(GameHUD);
  mounted.push(hud);
  const teleport = mount(TeleportWorkspace, { attachTo: document.body });
  mounted.push(teleport);
  expect(hud.get(".hud-b-eyebrow").text()).toContain("第 1 章 · 自由探索");
  expect(hud.get(".quest-next").text()).toBe("本章暂无主线，随时可去训练场巩固");
  expect(teleport.text()).toContain("本章暂未布置星级任务");
});

it("places detached 松荫集 island stably for n=1..8 without touching chapter mainline routes or stamps", () => {
  for (let n = 1; n <= 8; n++) {
    const chapters = Array.from({ length: n }, (_, idx) => ({
      id: idx + 1,
      order: idx + 1,
      theme: (idx === 0 ? "fixed_hub" : "spring_academy") as "fixed_hub" | "spring_academy",
      unlocked: true,
    }));

    const layout = solveRegionLayout(chapters, 1150, 756, 1, "qingsong-market-test");
    const route = buildRouteGeometry(layout);
    const mn = layout.marketNode;

    expect(mn).not.toBeNull();
    // Mainline route must strictly connect chapters only — never marketNode
    expect(route.segments).toHaveLength(Math.max(0, n - 1));

    // Chebyshev distance >= 3 from routeTileSet ∪ shoulderTileSet to 11x9 occupancy box
    const occX0 = mn!.x - MARKET_HALF_W;
    const occX1 = mn!.x + MARKET_HALF_W;
    const occY0 = mn!.y - MARKET_HALF_H;
    const occY1 = mn!.y + MARKET_HALF_H;
    for (const key of new Set([...route.routeTileSet, ...route.shoulderTileSet])) {
      const [txStr, tyStr] = key.split(",");
      const tx = Number(txStr);
      const ty = Number(tyStr);
      const dx = tx < occX0 ? occX0 - tx : tx > occX1 ? tx - occX1 : 0;
      const dy = ty < occY0 ? occY0 - ty : ty > occY1 ? ty - occY1 : 0;
      expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(3);
    }

    // No overlap with any chapter 9x7 stamp or steleTile
    const stampHalfW = Math.floor(STAMP_W / 2);
    const stampHalfH = Math.floor(STAMP_H / 2);
    for (const nd of layout.nodes) {
      const overlapX = Math.abs(mn!.x - nd.x) <= MARKET_HALF_W + stampHalfW;
      const overlapY = Math.abs(mn!.y - nd.y) <= MARKET_HALF_H + stampHalfH;
      expect(overlapX && overlapY).toBe(false);
    }
    if (route.steleTile) {
      const hitStele =
        route.steleTile.x >= occX0 &&
        route.steleTile.x <= occX1 &&
        route.steleTile.y >= occY0 &&
        route.steleTile.y <= occY1;
      expect(hitStele).toBe(false);
    }

    // RWithMarket covers both R and market box, fits canonical viewport, and preserves camera invariant
    expect(layout.RWithMarket.x0).toBeLessThanOrEqual(Math.min(layout.R.x0, occX0));
    expect(layout.RWithMarket.x1).toBeGreaterThanOrEqual(Math.max(layout.R.x1, occX1 + 1));
    expect(layout.RWithMarket.w).toBeLessThanOrEqual(1150 / (REGION_TILE * 2));
    expect(layout.RWithMarket.h).toBeLessThanOrEqual(756 / (REGION_TILE * 2));

    // Deterministic across viewports and DPRs
    const resized = solveRegionLayout(chapters, 1600, 920, 2, "qingsong-market-test");
    expect(resized.marketNode).toEqual(mn);
    expect(resized.RWithMarket).toEqual(layout.RWithMarket);
    expect(resized.nodeCentroid).toEqual(layout.nodeCentroid);

    // Camera invariant with RWithMarket
    const B = computeBakingBox(layout.RWithMarket, 1150, 756, 1);
    for (const s of getAllowedRegionStops(layout.S, 1)) {
      const cam = { cx: layout.nodeCentroid.x * REGION_TILE, cy: layout.nodeCentroid.y * REGION_TILE, s };
      const tf = clampRegionCamera(cam, layout.RWithMarket, B, 1150, 756);
      expect(tf.invariantOk).toBe(true);
    }

    // Market clearing stamps natural outer grass meadow + inner chamfered PLAZA (no water moat)
    const island = createMarketIsland(mn);
    expect(island).not.toBeNull();
    const features = createRegionFeatures(layout, route, chapters);
    const field = classifyTerrainGrid(B, layout.RWithMarket, {
      mode: "region",
      seedHash: layout.seedHash,
      rotDeg: features.rotDeg,
      features,
      themeBias: null,
    });
    const centerIdx = (mn!.y - B.y0) * field.Bw + (mn!.x - B.x0);
    const outerRingIdx = (mn!.y - MARKET_HALF_H - B.y0) * field.Bw + (mn!.x - B.x0);
    expect(field.grid[centerIdx]).toBe(TILE_ID.PLAZA);
    expect([TILE_ID.GRASS_0, TILE_ID.GRASS_1]).toContain(field.grid[outerRingIdx]);
  }
});

it("removes legacy market bars and renders native locked & unlocked 松荫集 island node in TeleportWorkspace", async () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.world = {
    current_chapter_id: 1,
    unlocked_chapter_ids: [1],
    default_role: null,
    player: { map_key: "town_hub", tile_x: 28, tile_y: 34, direction: "down" },
    chapters: [
      { id: 1, order_index: 1, title: "序章基础", available: true },
      { id: 2, order_index: 2, title: "分支循环", available: true },
    ],
    npcs: [],
    flags: [],
    market: { enabled: false },
  };
  session.taskChapters = [
    makeTaskChapter({
      id: 1,
      title: "序章基础",
      order_index: 1,
      completed: false,
      earned_stars: 1,
      threshold_stars: 3,
      tasks: [
        makeChapterTask({
          id: "t1",
          title: "导读",
          kind: "reading",
          stars: 1,
          max_stars: 3,
          completed: false,
        }),
      ],
    }),
  ];
  const marketTravel = vi.fn<() => Promise<unknown>>(async () => null);
  session.open({ kind: "teleport" });

  const wrapper = mount(TeleportWorkspace, {
    attachTo: document.body,
    global: { provide: { marketTravel } },
  });
  mounted.push(wrapper);
  await flushPromises();

  // Both legacy external market bars must be completely gone
  expect(wrapper.find(".teleport-market-bar").exists()).toBe(false);
  expect(wrapper.find(".region-market-node").exists()).toBe(false);

  // Native region marker for 松荫集 is present in locked state
  const marketMarker = wrapper.get(".region-marker--market");
  expect(marketMarker.classes()).toContain("is-locked");
  expect(marketMarker.text()).toContain("集");
  expect(marketMarker.text()).toContain("松荫集");
  expect(marketMarker.text()).toContain("第 1 章通关后开放");

  // Click market marker -> shows right detail card with 6 facilities, lock hint, Ch 1 progress bar & disabled actions
  await marketMarker.trigger("click");
  await nextTick();
  const detail = wrapper.get('[aria-label="松荫集详情"]');
  expect(detail.text()).toContain("生活区 · 不计入章节进度");
  expect(detail.text()).toContain("通关第 1 章后开放");
  for (const fac of ["松荫书院", "衣装染坊", "学子小屋", "伴宠小院", "禅卷书摊", "星榜合影墙"]) {
    expect(detail.text()).toContain(fac);
  }
  const ch1Progress = detail.get("progress").element as HTMLProgressElement;
  expect(ch1Progress.value).toBe(1);
  expect(ch1Progress.max).toBe(3);
  for (const btn of detail.findAll("button")) {
    expect((btn.element as HTMLButtonElement).disabled).toBe(true);
  }
  expect(getTownDecodeCount()).toBe(0);

  // Unlock market -> enables 查看松荫集 & 前往松荫集
  session.world.market = { enabled: true, unlocked: true } as typeof session.world.market;
  await nextTick();
  expect(wrapper.get(".region-marker--market").classes()).not.toContain("is-locked");
  expect(wrapper.get(".region-marker--market").text()).toContain("生活区");

  const enterBtn = detail.findAll("button").find((b) => b.text().includes("前往松荫集"))!;
  expect((enterBtn.element as HTMLButtonElement).disabled).toBe(false);
  await enterBtn.trigger("click");
  expect(marketTravel).toHaveBeenCalledWith("enter", undefined);

  // When player is inside 松荫集 -> highlights current marker and offers 返回第 2 章
  session.world.player = { map_key: "market_hub", tile_x: 20, tile_y: 6, direction: "down" };
  session.world.market = {
    enabled: true,
    unlocked: true,
    in_market: true,
    return_chapter_id: 2,
  } as typeof session.world.market;
  await nextTick();
  expect(wrapper.get(".region-marker--market").classes()).toContain("is-current");
  expect(wrapper.get(".region-marker--market").text()).toContain("你在这里");
  const returnBtn = detail.findAll("button").find((b) => b.text().includes("返回第 2 章"))!;
  await returnBtn.trigger("click");
  expect(marketTravel).toHaveBeenCalledWith("return", undefined);

  // Inside market_hub, session.currentChapterId is decoupled (null) and choosing Ch1 teleports directly in 1 call (no Ch2 bounce!)
  expect(session.currentChapterId).toBeNull();
  session.world.unlocked_chapter_ids = [1, 2];
  marketTravel.mockResolvedValueOnce({
    player: { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "down" },
    world: { ...session.world, current_chapter_id: 1, player: { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "down" } },
  });
  await wrapper.get('[aria-label="选择第 1 章 序章基础"]').trigger("click");
  await nextTick();
  await wrapper.get('[aria-label="所选章节详情"] button.primary').trigger("click");
  await flushPromises();
  expect(marketTravel).toHaveBeenLastCalledWith("return", { chapterId: 1 });
  expect(session.navigationTarget).toBeNull();
});
