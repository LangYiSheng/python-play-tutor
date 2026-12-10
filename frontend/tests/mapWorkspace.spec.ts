import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { THEME_MAP, clearChapterPreviewCache, renderChapterMapPreview } from "../../shared/world/chapterMap";
import { bakeNearApronN, buildGateConfigs } from "../src/features/map/apronBaker";
import { buildFallbackEdgeSample } from "../src/features/map/edgeSampler";
import MapWorkspace from "../src/features/MapWorkspace.vue";
import {
  computeFittedMapSize,
  computeFittedMapWidth,
  computeMarkerEdgeClasses,
} from "../src/features/mapTargets";
import { clearTownPreviewCache, isOutdoorMapKey } from "../src/features/map/townCache";
import OverlayHost from "../src/features/OverlayHost.vue";
import GameHUD from "../src/features/GameHUD.vue";
import { useSession } from "../src/shared/session";
import { paintMapPreview } from "../src/game/config/worldRender";
import { api } from "../src/shared/api";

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
  setActivePinia(createPinia());
  const session = useSession();
  session.user = { id: 1, student_id: "97590652190498", name: "地图居民", role: "student" };
  session.classroomId = 2;
  session.world = {
    default_role: null,
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    flags: [],
    chapters: [],
    npcs: [
      {
        key: "mayor_py",
        name: "镇长 Py",
        map_key: "town_hub",
        tile_x: 22,
        tile_y: 34,
        portrait: "",
        direction: "down",
        sprite: { id: "builtin:sprite:chara_2", url: "/chara_2.png", frame_width: 16, frame_height: 20 },
      },
      {
        key: "librarian_doc",
        name: "图书管理员",
        map_key: "library",
        tile_x: 9,
        tile_y: 6,
        portrait: "",
        direction: "down",
        sprite: { id: "builtin:sprite:chara_2", url: "/chara_2.png", frame_width: 16, frame_height: 20 },
      },
    ],
  };
  session.open({ kind: "map" });
  vi.mocked(paintMapPreview).mockClear();
});

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  clearTownPreviewCache();
  clearChapterPreviewCache();
  await nextTick();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function map() {
  const wrapper = mount(MapWorkspace, { attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

describe("the map previews places and navigates only on request", () => {
  it.each(["landing", "building"])(
    "previews another unlocked chapter via region map from indoors, then navigates to its %s",
    async (action) => {
      const session = useSession();
      session.world!.current_chapter_id = 1;
      session.world!.unlocked_chapter_ids = [1, 2];
      session.world!.chapters = [1, 2, 3].map((id) => ({
        id,
        order_index: id,
        title: `章节${id}`,
        available: true,
      }));
      session.world!.player = { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" };

      const wrapper = await map();
      expect(wrapper.find(".map-player").exists()).toBe(true);

      // Switch to 青松郡 Region Map via breadcrumb
      await wrapper.get('[aria-label="返回青松郡地区图"]').trigger("click");
      await flushPromises();
      expect(wrapper.find(".map-player").exists()).toBe(false);

      // Select unlocked Chapter 2 and drill into Town preview
      await wrapper.get('[aria-label="选择第 2 章 章节2"]').trigger("click");
      await wrapper.get(".sidebar-detail .town-secondary").trigger("click");
      await flushPromises();

      expect(wrapper.find(".map-player").exists()).toBe(false);
      expect(wrapper.find('[data-target="chapter_entry"].place-row').exists()).toBe(true);
      expect(wrapper.get('[data-target="chapter_exit"].place-row').attributes("data-exit-state")).toBe("locked");
      expect(paintMapPreview).toHaveBeenLastCalledWith(
        expect.anything(),
        "town_hub",
        expect.anything(),
        expect.anything(),
        undefined,
        expect.objectContaining({ cacheBitmap: false }),
      );

      if (action === "landing") {
        expect(wrapper.get(".map-teleport-action").text()).toContain("传送至此章晶柱");
        await wrapper.get(".map-teleport-action").trigger("click");
        expect(session.navigationTarget).toEqual({
          target: "",
          chapterId: 2,
          travelMode: "map_teleport",
        });
      } else {
        await wrapper.get('[aria-label="选择小镇图书馆"]').trigger("click");
        await wrapper.get('[aria-label="前往所选目标"]').trigger("click");
        expect(session.navigationTarget).toEqual({ target: "library", chapterId: 2 });
      }
      expect(session.workspace).toBeNull();
    },
  );

  it("prevents teleporting or previewing a locked chapter before the previous chapter finishes", async () => {
    const session = useSession();
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1];
    session.world!.chapters = [1, 2].map((id) => ({
      id,
      order_index: id,
      title: `章节${id}`,
      available: true,
    }));

    const wrapper = await map();
    await wrapper.get('[aria-label="返回青松郡地区图"]').trigger("click");
    await flushPromises();

    await wrapper.get('[aria-label="选择第 2 章 章节2"]').trigger("click");
    await nextTick();
    const detail = wrapper.get('[aria-label="所选章节详情"]');
    expect(detail.text()).toContain("请先通关第 1 章「章节1」，再进入此章。");
    for (const btn of detail.findAll("button")) {
      expect(btn.attributes("disabled")).toBeDefined();
    }
    expect(session.navigationTarget).toBeNull();
  });

  it("omits decorative cottages, cottage toggles, and procedural theme names from map UI", async () => {
    const session = useSession();
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1, 2];
    session.world!.chapters = [
      { id: 1, order_index: 1, title: "序章", available: true, map_mode: "fixed_hub" },
      {
        id: 2,
        order_index: 2,
        title: "分支与循环",
        available: true,
        map_mode: "procedural",
        map_config: { theme: "cascade_foothills", scale_mode: "standard", seed: "S2" },
      },
    ];

    const wrapper = await map();
    // Core venues + shrine + exit gate present; zero decorative cottages or cottage toggle
    expect(wrapper.find('[data-target="library"]').exists()).toBe(true);
    expect(wrapper.find('[data-target="workshop"]').exists()).toBe(true);
    expect(wrapper.find('[data-target="arena"]').exists()).toBe(true);
    expect(wrapper.find('[data-target="mayor_hall"]').exists()).toBe(true);
    expect(wrapper.find('[data-target="teleport_shrine"]').exists()).toBe(true);
    expect(wrapper.find('[data-target="cottage_south"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("花篱小屋");
    expect(wrapper.text()).not.toContain("民居名牌");
    for (const forbidden of FORBIDDEN_THEME_LABELS) {
      expect(wrapper.text()).not.toContain(forbidden);
    }

    // Switch to Region view and verify zero theme names there too
    await wrapper.get('[aria-label="返回青松郡地区图"]').trigger("click");
    await flushPromises();
    for (const forbidden of FORBIDDEN_THEME_LABELS) {
      expect(wrapper.text()).not.toContain(forbidden);
    }
  });

  it("retains pure fitted-size and edge-class utilities in mapTargets", () => {
    const bounds = { x: 0, y: 0, width: 56, height: 44 };
    expect(computeFittedMapWidth(false, 976.406, 767.8, bounds)).toBe(976);
    expect(Number.isInteger(computeFittedMapWidth(false, 900, 300, bounds))).toBe(true);
    expect(computeFittedMapWidth(false, 900, 300, bounds)).toBe(381);
    expect(computeFittedMapWidth(true, 340.7, 300, bounds)).toBe(560);
    expect(computeFittedMapWidth(true, 620.9, 300, bounds)).toBe(620);
    expect(computeFittedMapSize(false, 976.406, 767.8, bounds)).toEqual({ width: 976, height: 766 });
    expect(computeFittedMapSize(false, 900, 300, bounds)).toEqual({ width: 381, height: 299 });
    expect(computeMarkerEdgeClasses(54, 27, bounds)).toEqual(["edge-right"]);
    expect(computeMarkerEdgeClasses(1, 20, bounds)).toEqual(["edge-left"]);
    expect(computeMarkerEdgeClasses(28, 42, bounds)).toEqual(["edge-bottom"]);
    expect(computeMarkerEdgeClasses(28, 1, bounds)).toEqual(["edge-top"]);
    expect(computeMarkerEdgeClasses(28, 22, bounds)).toEqual([]);
  });

  it("coalesces ResizeObserver notifications with rAF, skips unchanged integer dimensions, and cancels pending frames on unmount", async () => {
    let stageWidth = 900;
    let stageHeight = 700;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("map-stage") ? stageWidth : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("map-stage") ? stageHeight : 0;
    });

    let resizeCallback: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = disconnect;
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const queuedFrames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    const rafSpy = vi.fn((cb: FrameRequestCallback) => {
      const id = nextFrameId++;
      queuedFrames.set(id, cb);
      return id;
    });
    const cafSpy = vi.fn((id: number) => {
      queuedFrames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", rafSpy);
    vi.stubGlobal("cancelAnimationFrame", cafSpy);

    const wrapper = await map();
    expect(paintMapPreview).toHaveBeenCalledTimes(1);
    const canvas = wrapper.get('canvas[aria-label="地图预览"]');
    expect(canvas.attributes("width")).toBe("900");
    expect(canvas.attributes("height")).toBe("700");

    // Multiple identical ResizeObserver notifications coalesce into 1 rAF and do not re-decode canvas
    resizeCallback!([], {} as ResizeObserver);
    resizeCallback!([], {} as ResizeObserver);
    resizeCallback!([], {} as ResizeObserver);
    expect(rafSpy).toHaveBeenCalledTimes(1);
    const firstFrame = [...queuedFrames.entries()][0]!;
    queuedFrames.delete(firstFrame[0]);
    firstFrame[1](16);
    await nextTick();
    expect(canvas.attributes("width")).toBe("900");
    expect(canvas.attributes("height")).toBe("700");
    expect(paintMapPreview).toHaveBeenCalledTimes(1);

    // Real dimension change updates canvas integer pixel dimensions without re-decoding source
    stageWidth = 820.9;
    stageHeight = 640.7;
    resizeCallback!([], {} as ResizeObserver);
    resizeCallback!([], {} as ResizeObserver);
    expect(rafSpy).toHaveBeenCalledTimes(2);
    const secondFrame = [...queuedFrames.entries()][0]!;
    queuedFrames.delete(secondFrame[0]);
    secondFrame[1](32);
    await nextTick();
    expect(canvas.attributes("width")).toBe("820");
    expect(canvas.attributes("height")).toBe("640");
    expect(paintMapPreview).toHaveBeenCalledTimes(1);

    // Unmounting while a measurement frame is pending cancels rAF and disconnects observer
    resizeCallback!([], {} as ResizeObserver);
    expect(rafSpy).toHaveBeenCalledTimes(3);
    const pendingId = [...queuedFrames.keys()][0]!;
    wrapper.unmount();
    mounted.pop();
    expect(cafSpy).toHaveBeenCalledWith(pendingId);
    expect(disconnect).toHaveBeenCalled();
  });

  it("opens player's current indoor map directly without extra metadata or API requests", async () => {
    const session = useSession();
    session.world!.player = { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" };
    const original = { ...session.world!.player };
    const post = vi.spyOn(api, "post");

    const wrapper = await map();
    expect(paintMapPreview).toHaveBeenLastCalledWith(
      expect.any(HTMLCanvasElement),
      "library",
      expect.any(AbortSignal),
      { x: 0, y: 0, width: 18, height: 14 },
      undefined,
      expect.objectContaining({ cacheBitmap: false }),
    );
    expect(wrapper.find("select").exists()).toBe(false);
    expect(wrapper.find(".map-sidebar > .map-filters").exists()).toBe(true);
    const player = wrapper.get('[aria-label="玩家当前位置"]');
    expect(player.attributes("role")).toBe("img");
    expect(player.text()).toBe("你在这里");
    expect(wrapper.find('[aria-label="选择图书管理员"]').exists()).toBe(true);
    expect(wrapper.findAll('[aria-label="选择图书馆书架"]')).toHaveLength(0);
    await wrapper.get('[aria-label="筛选场馆"]').trigger("click");
    expect(wrapper.find('[aria-label="选择返回小镇"]').exists()).toBe(true);
    expect(session.world!.player).toEqual(original);
    expect(session.workspace).toEqual({ kind: "map" });
    expect(session.navigationTarget).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps the warm-gold player dot visible in every filter and reacts to live mapPosition", async () => {
    const wrapper = await map();
    const session = useSession();

    for (const label of ["筛选人物", "筛选场馆", "筛选全部"]) {
      await wrapper.get(`[aria-label="${label}"]`).trigger("click");
      const marker = wrapper.get('[aria-label="玩家当前位置"]');
      expect(marker.isVisible()).toBe(true);
      expect(marker.find(".map-player-dot").exists()).toBe(true);
      expect(wrapper.find('[aria-label="地图目标列表"] [aria-label="玩家当前位置"]').exists()).toBe(false);
    }

    const beforeLeft = (wrapper.get('[aria-label="玩家当前位置"]').element as HTMLElement).style.left;
    const beforeTop = (wrapper.get('[aria-label="玩家当前位置"]').element as HTMLElement).style.top;

    session.setMapPosition({ map_key: "town_hub", tile_x: 44.25, tile_y: 26.25, direction: "right" });
    await nextTick();
    const marker = wrapper.get('[aria-label="玩家当前位置"]');
    expect((marker.element as HTMLElement).style.left).not.toBe(beforeLeft);
    expect((marker.element as HTMLElement).style.top).not.toBe(beforeTop);
    expect(marker.classes()).toContain("label-left");
    session.setMapPosition({ map_key: "town_hub", tile_x: 44, tile_y: 0, direction: "up" });
    await nextTick();
    expect(wrapper.find(".map-player").exists()).toBe(false);
    expect(session.world!.player.tile_x).toBe(22);
    expect(session.navigationTarget).toBeNull();
  });

  it("links map markers with list selection, supports locate without closing, reads building_access lock, and ignores WASD/Arrow keys", async () => {
    const session = useSession();
    session.world!.building_access = {
      library: {
        enabled: true,
        unlocked: false,
        can_enter: false,
        blocked_message: "完成当前班级的欢迎流程后开放",
      },
    };
    const wrapper = await map();

    await wrapper.get('[aria-label="地图标记：小镇图书馆"]').trigger("click");
    expect(wrapper.get('[aria-label="选择小镇图书馆"]').attributes("aria-pressed")).toBe("true");
    expect(wrapper.get('[aria-label="前往所选目标"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[aria-label="所选地图目标"]').text()).toContain("完成当前班级的欢迎流程后开放");

    // WASD / Arrow keys must NOT change selected place
    await wrapper.trigger("keydown", { key: "ArrowDown" });
    await wrapper.trigger("keydown", { key: "w" });
    expect(wrapper.get('[aria-label="选择小镇图书馆"]').attributes("aria-pressed")).toBe("true");
    expect(session.navigationTarget).toBeNull();

    // Locate button pans camera without closing workspace or setting navigationTarget
    const locateBtn = wrapper
      .findAll(".map-target-detail button")
      .find((b) => b.text().includes("在地图上定位"))!;
    await locateBtn.trigger("click");
    expect(session.workspace).toEqual({ kind: "map" });
    expect(session.navigationTarget).toBeNull();

    // Unlocking building access re-enables Go button immediately
    session.world!.building_access.library!.can_enter = true;
    await nextTick();
    expect(wrapper.get('[aria-label="前往所选目标"]').attributes("disabled")).toBeUndefined();
    const original = { ...session.world!.player };
    await wrapper.get('[aria-label="前往所选目标"]').trigger("click");
    expect(session.workspace).toBeNull();
    expect(session.navigationTarget).toBe("library");
    expect(session.world!.player).toEqual(original);
  });

  it("integrates with GameHUD and OverlayHost, returns from Region subview on first Esc, then closes to .world-canvas", async () => {
    const world = document.createElement("div");
    world.className = "world-canvas";
    world.tabIndex = -1;
    document.body.append(world);

    const session = useSession();
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1, 2];
    session.world!.chapters = [1, 2].map((id) => ({
      id,
      order_index: id,
      title: `章节${id}`,
      available: true,
    }));
    session.open(null);

    const hud = mount(GameHUD, { attachTo: document.body });
    mounted.push(hud);
    const buttons = hud.findAll(".hud-dock button");
    expect(buttons.slice(1, 4).map((button) => button.text())).toEqual(["资料总览", "地图", "我的班级"]);

    (buttons[2]!.element as HTMLElement).focus();
    await buttons[2]!.trigger("click");
    const invoker = document.activeElement;

    const host = mount(
      defineComponent({
        setup: () => () => h(OverlayHost, { onClose: () => session.open(null) }),
      }),
      { attachTo: document.body },
    );
    mounted.push(host);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(host.find('[aria-label="地图工作区"]').exists()).toBe(true);
    });

    expect(host.get(".game-workspace-title h2").text()).toBe("小镇地图");
    expect(host.get(".return-to-town").text()).toContain("回到小镇");
    expect(document.activeElement).toBe(invoker);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(host.get(".workspace-shell").element.contains(document.activeElement)).toBe(true);

    // Switch into 青松郡 Region subview -> topbar shows 返回当前地图
    await host.get('[aria-label="返回青松郡地区图"]').trigger("click");
    await flushPromises();
    expect(host.get(".workspace-back").text()).toContain("返回当前地图");

    // First Esc returns to initial Town view without closing workspace
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(session.workspace).toEqual({ kind: "map" });
    expect(host.find(".workspace-back").exists()).toBe(false);

    // Second Esc closes workspace and returns focus to .world-canvas
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(session.workspace).toBeNull();
    expect(document.activeElement).toBe(world);
  });

  it("uses shared back history when Escape leaves a nested map", async () => {
    const session = useSession();
    session.open({ kind: "journal" });
    session.navigate({ kind: "map" });
    const host = mount(OverlayHost, { attachTo: document.body });
    mounted.push(host);
    await flushPromises();
    expect(host.get(".workspace-back").text()).toContain("返回任务日志");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(session.workspace).toEqual({ kind: "journal" });
    expect(host.get(".game-workspace-title h2").text()).toBe("任务日志");
  });

  function stubMarketPreviewAssets(
    customProps: Array<{ id: string; texture: string; tileX: number; tileY: number; width: number; height: number }> = [],
  ) {
    const fakeManifest = {
      tileset: { url: "/assets/tiles.png", columns: 32, single: { grass: 0 } },
      waterAnim: { url: "/assets/water.png", masks: {} },
      houses: {},
      props: {},
      doors: {},
      anims: {},
    };
    const fakeMarketTiled = {
      width: 40,
      height: 32,
      tilewidth: 16,
      tileheight: 16,
      layers: [{ name: "ground", data: new Array(40 * 32).fill(0) }],
    };
    const fakeMarketMeta = {
      width: 40,
      height: 32,
      buildings: [],
      props: [],
      animProps: [],
      bridges: [],
      customProps,
      navGrid: new Array(40 * 32).fill(1),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const href = String(url);
        const body = href.includes("market_hub_meta")
          ? fakeMarketMeta
          : href.includes("market_hub.json")
            ? fakeMarketTiled
            : fakeManifest;
        return { ok: true, json: async () => body } as Response;
      }),
    );
    class InstantImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 64;
      naturalHeight = 64;
      width = 64;
      height = 64;
      set src(_val: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", InstantImage);
  }

  it("previews 松荫集 detailed map with all 3 buildings, 6 plaza landmarks, isolated apron, and enter-and-go actions", async () => {
    expect(isOutdoorMapKey("town_hub")).toBe(true);
    expect(isOutdoorMapKey("market_hub")).toBe(true);
    expect(isOutdoorMapKey("market_tailor")).toBe(false);
    expect(isOutdoorMapKey("library")).toBe(false);

    // Non-empty gateConfigs produce signposts normally, while isolated:true suppresses them
    const edgeSample = buildFallbackEdgeSample(40, 32, "fixed_hub", {
      exit: { edge: "east", x: 39, y: 16, spawnX: 38, spawnY: 16 },
    });
    const gateConfigs = buildGateConfigs(40, 32, edgeSample, {
      entry: { mode: "hidden", passed: false, neighbor: null, lockReason: "" },
      exit: { mode: "open", passed: false, neighbor: null, lockReason: "" },
    });
    const normalApron = bakeNearApronN({
      W: 40,
      H: 32,
      theme: "fixed_hub",
      edgeSample,
      gateConfigs,
      seedHash: 42,
      isolated: false,
    });
    expect(normalApron.signposts.length).toBeGreaterThan(0);

    const isolatedApron = bakeNearApronN({
      W: 40,
      H: 32,
      theme: "fixed_hub",
      edgeSample,
      gateConfigs,
      seedHash: 42,
      isolated: true,
    });
    expect(isolatedApron.signposts).toEqual([]);

    stubMarketPreviewAssets([
      { id: "market_bounty_board", texture: "/assets/bounty.png", tileX: 16, tileY: 11, width: 36, height: 32 },
    ]);

    const session = useSession();
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1];
    session.world!.chapters = [{ id: 1, order_index: 1, title: "序章", available: true }];
    session.world!.market = { enabled: true, unlocked: true } as NonNullable<typeof session.world>["market"];

    const marketTravel = vi.fn(async () => ({
      player: { map_key: "market_hub", tile_x: 20, tile_y: 6, direction: "down" },
      world: {
        ...session.world!,
        player: { map_key: "market_hub", tile_x: 20, tile_y: 6, direction: "down" },
      },
    }));

    const wrapper = mount(MapWorkspace, {
      attachTo: document.body,
      global: { provide: { marketTravel } },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Switch to 青松郡 region map -> click 松荫集 -> click 查看松荫集
    await wrapper.get('[aria-label="返回青松郡地区图"]').trigger("click");
    await flushPromises();
    await wrapper.get(".region-marker--market").trigger("click");
    await nextTick();
    await wrapper.get('[aria-label="松荫集详情"] button.primary').trigger("click");
    await flushPromises();

    // Breadcrumb shows 青松郡 › 松荫集 with NO chapter star chip
    expect(wrapper.get(".crumb-title").text()).toBe("松荫集");
    expect(wrapper.find(".star-chip").exists()).toBe(false);
    expect(wrapper.find(".map-player").exists()).toBe(false);

    // All 3 market buildings + all 6 plaza landmarks exist in sidebar list
    const expectedIds = [
      "market_academy",
      "market_tailor",
      "market_cottage",
      "market_shrine",
      "market_pet_yard",
      "market_zen_stall",
      "market_bounty_board",
      "market_star_ranking",
      "market_photo_wall",
    ];
    for (const id of expectedIds) {
      expect(wrapper.find(`.place-row[data-target="${id}"]`).exists()).toBe(true);
    }
    expect(wrapper.find('[data-target="chapter_entry"]').exists()).toBe(false);
    expect(wrapper.find('[data-target="chapter_exit"]').exists()).toBe(false);

    // Select a plaza landmark -> click 进入松荫集并前往
    await wrapper.get('.place-row[data-target="market_pet_yard"]').trigger("click");
    await nextTick();
    await wrapper.get('[aria-label="进入松荫集并前往"]').trigger("click");
    await flushPromises();
    expect(marketTravel).toHaveBeenCalledWith("enter", undefined);
    expect(session.navigationTarget).toBe("market_pet_yard");
  });

  it("opens directly on 松荫集 detailed map when player is in market_hub with return bar and direct pathfinding", async () => {
    stubMarketPreviewAssets();

    const session = useSession();
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1];
    session.world!.chapters = [{ id: 1, order_index: 1, title: "序章", available: true }];
    session.world!.player = { map_key: "market_hub", tile_x: 20, tile_y: 6, direction: "down" };
    session.world!.market = {
      enabled: true,
      unlocked: true,
      in_market: true,
      return_chapter_id: 1,
    } as NonNullable<typeof session.world>["market"];

    const marketTravel = vi.fn(async () => null);
    const wrapper = mount(MapWorkspace, {
      attachTo: document.body,
      global: { provide: { marketTravel } },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Opens directly into 松荫集 detail map with player dot & top return bar
    expect(wrapper.get(".crumb-title").text()).toBe("松荫集");
    expect(wrapper.find(".map-player").exists()).toBe(true);
    const returnBar = wrapper.get('[aria-label="松荫集往返"]');
    expect(returnBar.text()).toContain("返回第 1 章");

    // Clicking a place shows direct 前往 button and triggers guideTo
    await wrapper.get('.place-row[data-target="market_tailor"]').trigger("click");
    await nextTick();
    await wrapper.get('[aria-label="前往所选目标"]').trigger("click");
    expect(session.navigationTarget).toBe("market_tailor");
    expect(session.workspace).toBeNull();
  });

  it("renders customProps sorted by y+h with soft ground ellipse shadows in previewRenderer", async () => {
    const drawOrder: string[] = [];
    const ellipses: [number, number][] = [];
    const fakeCtx = {
      imageSmoothingEnabled: true,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      globalAlpha: 1,
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      ellipse: vi.fn((x: number, y: number) => {
        ellipses.push([x, y]);
      }),
      fill: vi.fn(),
      stroke: vi.fn(),
      drawImage: vi.fn((img: { tag?: string }) => {
        if (img?.tag) drawOrder.push(img.tag);
      }),
    };
    const fakeCanvas = {
      width: 640,
      height: 512,
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement;

    class TaggedImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      tag = "";
      naturalWidth = 32;
      naturalHeight = 32;
      width = 32;
      height = 32;
      set src(val: string) {
        this.tag = val;
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", TaggedImage);

    await renderChapterMapPreview(fakeCanvas, {
      tiledMap: {
        version: 1.1,
        tiledversion: "1.10.2",
        type: "map",
        orientation: "orthogonal",
        renderorder: "right-down",
        width: 4,
        height: 4,
        tilewidth: 16,
        tileheight: 16,
        infinite: false,
        layers: [
          {
            id: 1,
            name: "ground",
            type: "tilelayer",
            x: 0,
            y: 0,
            width: 4,
            height: 4,
            opacity: 1,
            visible: true,
            data: new Array<number>(16).fill(0),
          },
        ],
      },
      townMeta: {
        width: 4,
        height: 4,
        buildings: [],
        props: [],
        animProps: [],
        bridges: [],
        customProps: [
          { id: "south", texture: "/assets/south.png", tileX: 2, tileY: 3, width: 32, height: 32 },
          { id: "north", texture: "/assets/north.png", tileX: 1, tileY: 1, width: 32, height: 32 },
        ],
      },
      manifest: {
        tileset: { url: "/assets/tiles.png", columns: 32, single: { grass: 0 } },
        waterAnim: { url: "/assets/water.png", masks: {} },
        houses: {},
        props: {},
        doors: {},
        anims: {},
      },
      assetHref: (p) => p,
    });

    const customDraws = drawOrder.filter((t) => t === "/assets/north.png" || t === "/assets/south.png");
    expect(customDraws).toEqual(["/assets/north.png", "/assets/south.png"]);
    expect(ellipses.length).toBeGreaterThanOrEqual(2);
  });
});
