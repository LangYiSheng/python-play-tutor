import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import MapWorkspace from "../src/features/MapWorkspace.vue";
import {
  computeFittedMapSize,
  computeFittedMapWidth,
  computeMarkerEdgeClasses,
} from "../src/features/mapTargets";
import OverlayHost from "../src/features/OverlayHost.vue";
import GameHUD from "../src/features/GameHUD.vue";
import { useSession } from "../src/shared/session";
import { worldConfig } from "../src/game/config/worldConfig";
import { paintMapPreview } from "../src/game/config/worldRender";
import { api } from "../src/shared/api";

vi.mock("../src/game/config/worldRender", () => ({ paintMapPreview: vi.fn(async () => undefined) }));
const mounted: VueWrapper[] = [];
beforeEach(() => {
  setActivePinia(createPinia());
  const session = useSession();
  session.user = { id: 1, student_id: "97590652190498", name: "地图居民", role: "student" };
  session.classroomId = 2;
  session.world = {
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" }, flags: [], chapters: [], quests: [],
    npcs: [
      { key: "mayor_py", name: "镇长 Py", map_key: "town_hub", tile_x: 22, tile_y: 34, portrait: "", direction: "down", sprite: { id: "builtin:sprite:chara_2", url: "/chara_2.png", frame_width: 16, frame_height: 20 } },
      { key: "librarian_doc", name: "图书管理员", map_key: "library", tile_x: 9, tile_y: 6, portrait: "", direction: "down", sprite: { id: "builtin:sprite:chara_2", url: "/chara_2.png", frame_width: 16, frame_height: 20 } },
    ],
  };
  session.open({ kind: "map" });
  vi.mocked(paintMapPreview).mockClear();
});
afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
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
  it.each(["landing", "building"])("previews another unlocked chapter from indoors, then navigates to its %s", async action => {
    const session = useSession();
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect(20, 20, 160, 34)] as unknown as DOMRectList);
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1, 2];
    session.world!.chapters = [1, 2, 3].map(id => ({id, order_index:id, title:"章节" + id, available:true}));
    session.world!.player.map_key = "library";
    const wrapper = await map();
    expect(wrapper.get(".map-player").exists()).toBe(true);
    await wrapper.get('[role="combobox"]').trigger("click");
    await flushPromises();
    await wrapper.findAll('[role="option"]')[1]!.trigger("click");
    await flushPromises();
    expect(wrapper.find(".map-player").exists()).toBe(false);
    expect(wrapper.get('[aria-label="选择返回上一章"]').exists()).toBe(true);
    expect(wrapper.get('[aria-label="选择东门出口 · 未解锁"]').exists()).toBe(true);
    expect(paintMapPreview).toHaveBeenLastCalledWith(expect.anything(), "town_hub", expect.anything(), expect.anything());
    if (action === "landing") {
      expect(wrapper.get(".map-teleport-action").text()).toContain("传送至此章晶柱");
      await wrapper.get(".map-teleport-action").trigger("click");
      expect(session.navigationTarget).toEqual({ target: "", chapterId: 2, travelMode: "map_teleport" });
    } else {
      await wrapper.get('[aria-label="选择小镇图书馆"]').trigger("click");
      await wrapper.get('[aria-label="前往所选目标"]').trigger("click");
      expect(session.navigationTarget).toEqual({ target: "library", chapterId: 2 });
    }
    expect(session.workspace).toBeNull();
  });
  it("prevents teleporting or routing to a locked chapter before the previous chapter finishes", async () => {
    const session = useSession();
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([new DOMRect(20, 20, 160, 34)] as unknown as DOMRectList);
    session.world!.current_chapter_id = 1;
    session.world!.unlocked_chapter_ids = [1];
    session.world!.chapters = [1, 2].map(id => ({id, order_index:id, title:"章节" + id, available:true}));
    const wrapper = await map();
    await wrapper.get('[role="combobox"]').trigger("click");
    await flushPromises();
    await wrapper.findAll('[role="option"]')[1]!.trigger("click");
    await flushPromises();
    expect(wrapper.get(".map-teleport-action").attributes("disabled")).toBeDefined();
    await wrapper.get('[aria-label="选择小镇图书馆"]').trigger("click");
    expect(wrapper.get('[aria-label="前往所选目标"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[aria-label="所选地图目标"]').text()).toContain("请先通关第 1 章「章节1」，再进入此章。");
    expect(session.navigationTarget).toBeNull();
  });
  it("fits the full desktop map into integer pixels without desktop scrollbars and switches to scrollable compact mode", async () => {
    let stageWidth = 900;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("map-stage") ? stageWidth : 0; });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("map-stage") ? 300 : 0; });
    const wrapper = await map();
    const bounds = worldConfig.maps.town_hub!;
    const expectedWidth = Math.floor(Math.min(900, (300 * bounds.width) / bounds.height));
    const expectedHeight = Math.floor((expectedWidth * bounds.height) / bounds.width);
    expect(wrapper.get(".map-stage").classes()).not.toContain("is-compact");
    const desktopStyle = wrapper.get(".map-sheet").attributes("style") ?? "";
    expect(desktopStyle).toContain(`width: ${expectedWidth}px`);
    expect(desktopStyle).toContain(`height: ${expectedHeight}px`);
    const playerStyle = wrapper.get('[aria-label="玩家当前位置"]').attributes("style");
    stageWidth = 340;
    vi.stubGlobal("innerWidth", 390);
    window.dispatchEvent(new Event("resize"));
    await vi.waitFor(() => {
      expect(wrapper.get(".map-stage").classes()).toContain("is-compact");
      expect(wrapper.get(".map-sheet").attributes("style")).toContain("width: 560px");
    });
    expect(wrapper.get(".map-sheet").attributes("style")).toContain(
      `height: ${Math.floor((560 * bounds.height) / bounds.width)}px`,
    );
    expect(wrapper.get('[aria-label="玩家当前位置"]').attributes("style")).toBe(playerStyle);
    const stage = wrapper.get(".map-stage").element as HTMLElement;
    expect(stage.scrollLeft).toBeGreaterThan(0);
    expect(stage.scrollTop).toBeGreaterThan(0);
    const playerX = 22.5 / bounds.width * 560, playerY = 36.5 / bounds.height * 560 * bounds.height / bounds.width;
    expect(playerX - stage.scrollLeft).toBeGreaterThan(0);
    expect(playerX - stage.scrollLeft).toBeLessThan(stage.clientWidth);
    expect(playerY - stage.scrollTop).toBeGreaterThan(0);
    expect(playerY - stage.scrollTop).toBeLessThan(stage.clientHeight);
    stageWidth = 900;
    vi.stubGlobal("innerWidth", 1024);
    window.dispatchEvent(new Event("resize"));
    await vi.waitFor(() => expect(wrapper.get(".map-sheet").attributes("style")).toBe(desktopStyle));
    expect(wrapper.get(".map-stage").classes()).not.toContain("is-compact");
    expect(paintMapPreview).toHaveBeenCalledTimes(1);
  });
  it("floors fitted map dimensions to integers, disables desktop stage overflow, and aligns edge markers inside the canvas", async () => {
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
    expect(computeMarkerEdgeClasses(54, 42, bounds)).toEqual(["edge-right", "edge-bottom"]);
    expect(computeMarkerEdgeClasses(28, 22, bounds)).toEqual([]);

    const sfcSource = readFileSync(resolve(process.cwd(), "src/features/MapWorkspace.vue"), "utf8");
    expect(sfcSource).toMatch(/\.map-stage\s*\{[^}]*overflow:\s*hidden;/s);
    expect(sfcSource).toMatch(/\.map-stage\.is-compact\s*\{[^}]*overflow:\s*auto;/s);

    const session = useSession();
    session.world!.current_chapter_id = 2;
    session.world!.unlocked_chapter_ids = [1, 2];
    session.world!.chapters = [1, 2, 3].map(id => ({ id, order_index: id, title: "章节" + id, available: true }));
    const wrapper = await map();
    expect(wrapper.get('[data-target="chapter_exit"].map-marker').classes()).toContain("edge-right");
    expect(wrapper.get('[data-target="chapter_entry"].map-marker').classes()).toContain("edge-bottom");
    expect(wrapper.get('[data-target="teleport_shrine"].map-marker').classes()).not.toContain("edge-right");
  });
  it("coalesces ResizeObserver notifications with rAF, skips unchanged integer dimensions, and cancels pending frames on unmount", async () => {
    let stageWidth = 900;
    let stageHeight = 700;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("map-stage") ? stageWidth : 0; });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("map-stage") ? stageHeight : 0; });

    let resizeCallback: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) { resizeCallback = cb; }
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
    const initialStyle = wrapper.get(".map-sheet").attributes("style");
    expect(initialStyle).toContain("width: 890px");
    expect(initialStyle).toContain("height: 699px");

    // Multiple ResizeObserver notifications with identical dimensions coalesce into 1 rAF and do not change layout or redraw canvas
    resizeCallback!([], {} as ResizeObserver);
    resizeCallback!([], {} as ResizeObserver);
    resizeCallback!([], {} as ResizeObserver);
    expect(rafSpy).toHaveBeenCalledTimes(1);
    const firstFrame = [...queuedFrames.entries()][0]!;
    queuedFrames.delete(firstFrame[0]);
    firstFrame[1](16);
    await nextTick();
    expect(wrapper.get(".map-sheet").attributes("style")).toBe(initialStyle);
    expect(paintMapPreview).toHaveBeenCalledTimes(1);

    // Real dimension change updates to new floored integer dimensions in a single coalesced frame without re-painting canvas
    stageWidth = 820.9;
    stageHeight = 640.7;
    resizeCallback!([], {} as ResizeObserver);
    resizeCallback!([], {} as ResizeObserver);
    expect(rafSpy).toHaveBeenCalledTimes(2);
    const secondFrame = [...queuedFrames.entries()][0]!;
    queuedFrames.delete(secondFrame[0]);
    secondFrame[1](32);
    await nextTick();
    const resizedStyle = wrapper.get(".map-sheet").attributes("style") ?? "";
    expect(resizedStyle).toContain("width: 814px");
    expect(resizedStyle).toContain("height: 639px");
    expect(paintMapPreview).toHaveBeenCalledTimes(1);

    // Unmounting while a measurement frame is pending cancels rAF and disconnects observer
    resizeCallback!([], {} as ResizeObserver);
    expect(rafSpy).toHaveBeenCalledTimes(3);
    const pendingId = [...queuedFrames.keys()][0]!;
    wrapper.unmount();
    mounted.pop();
    expect(cafSpy).toHaveBeenCalledWith(pendingId);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
  it("crops the town preview to its logical map and keeps marker placement aligned", async () => {
    const wrapper = await map();
    const bounds = { x: 0, y: 0, width: 56, height: 44 };
    const canvas = wrapper.get('canvas[aria-label="地图预览"]');
    expect(canvas.attributes("width")).toBe(String(bounds.width * 16));
    expect(canvas.attributes("height")).toBe(String(bounds.height * 16));
    expect(paintMapPreview).toHaveBeenCalledWith(canvas.element, "town_hub", expect.any(AbortSignal), bounds);
    expect(wrapper.text()).not.toMatch(/南侧广场|东侧练习场/);
    expect(wrapper.findAll('.map-marker.building')).toHaveLength(8);
    const marker = wrapper.get('[aria-label="地图标记：镇长 Py"]');
    expect(marker.attributes("style")).toContain(`--tile-x: ${(22.5 - bounds.x) / bounds.width * 100}%`);
    await wrapper.get('[aria-label="筛选人物"]').trigger("click");
    expect(wrapper.findAll(".map-marker")).toHaveLength(1);
    expect(wrapper.get('[aria-label="地图标记：镇长 Py"]').attributes("style")).toBe(marker.attributes("style"));
  });
  it("opens only the player's current map without a picker or auxiliary map metadata", async () => {
    const session = useSession();
    session.world!.player = { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" };
    const original = { ...session.world!.player };
    const post = vi.spyOn(api, "post");
    const wrapper = await map();
    expect(paintMapPreview).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), "library", expect.any(AbortSignal), { x: 0, y: 0, width: 18, height: 14 });
    expect(wrapper.find("select").exists()).toBe(false);
    expect(wrapper.find(".map-legend").exists()).toBe(false);
    expect(wrapper.find(".map-current").exists()).toBe(false);
    expect(wrapper.find(".map-sidebar > .map-filters").exists()).toBe(true);
    const player = wrapper.get('[aria-label="玩家当前位置"]');
    expect(player.attributes("role")).toBe("img");
    expect(player.text()).toBe("你在这里");
    expect(player.attributes("style")).toContain(`left: ${9.5 / 18 * 100}%`);
    expect(player.attributes("style")).toContain(`top: ${11.5 / 14 * 100}%`);
    expect(wrapper.get('[aria-label="选择图书管理员"]').exists()).toBe(true);
    expect(wrapper.findAll('[aria-label="选择图书馆书架"]')).toHaveLength(0);
    expect(wrapper.text()).not.toContain("西侧");
    await wrapper.get('[aria-label="筛选建筑"]').trigger("click");
    expect(wrapper.get('[aria-label="选择返回小镇"]').exists()).toBe(true);
    expect(session.world!.player).toEqual(original);
    expect(session.workspace).toEqual({ kind: "map" });
    expect(session.navigationTarget).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });
  it("keeps the player visible in every filter and reacts to the latest position without becoming a destination", async () => {
    const wrapper = await map(), session = useSession();
    for (const label of ["筛选人物", "筛选建筑", "筛选全部"]) {
      await wrapper.get(`[aria-label="${label}"]`).trigger("click");
      const marker = wrapper.get('[aria-label="玩家当前位置"]');
      expect(marker.isVisible()).toBe(true);
      expect(marker.classes()).not.toContain("map-marker");
      expect(Number.parseFloat((marker.element as HTMLElement).style.left)).toBeCloseTo(22.5 / 56 * 100);
      expect(Number.parseFloat((marker.element as HTMLElement).style.top)).toBeCloseTo(36.5 / 44 * 100);
      expect(wrapper.find('[aria-label="地图目标列表"] [aria-label="玩家当前位置"]').exists()).toBe(false);
    }
    session.setMapPosition({ map_key: "town_hub", tile_x: 44.25, tile_y: 2.25, direction: "right" });
    await nextTick();
    const marker = wrapper.get('[aria-label="玩家当前位置"]');
    expect(Number.parseFloat((marker.element as HTMLElement).style.left)).toBeCloseTo(44.75 / 56 * 100);
    expect(Number.parseFloat((marker.element as HTMLElement).style.top)).toBeCloseTo(2.75 / 44 * 100);
    expect(marker.classes()).toContain("label-left");
    expect(marker.classes()).toContain("label-below");
    expect(session.world!.player.tile_x).toBe(22);
    expect(session.navigationTarget).toBeNull();
  });
  it("links map markers with list selection and reads locked-entry feedback from configuration", async () => {
    const session = useSession();
    session.world!.building_access = { library: { enabled: true, unlocked: false, can_enter: false, blocked_message: "完成当前班级的欢迎流程后开放" } };
    const wrapper = await map();
    await wrapper.get('[aria-label="地图标记：小镇图书馆"]').trigger("click");
    expect(wrapper.get('[aria-label="选择小镇图书馆"]').attributes("aria-pressed")).toBe("true");
    expect(wrapper.get('[aria-label="前往所选目标"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[aria-label="所选地图目标"]').text()).toContain("完成当前班级的欢迎流程后开放");
    expect(session.navigationTarget).toBeNull();
    session.world!.building_access.library!.can_enter = true;
    await nextTick();
    expect(wrapper.get('[aria-label="前往所选目标"]').attributes("disabled")).toBeUndefined();
    const original = { ...session.world!.player };
    await wrapper.get('[aria-label="前往所选目标"]').trigger("click");
    expect(session.workspace).toBeNull();
    expect(session.navigationTarget).toBe("library");
    expect(session.world!.player).toEqual(original);
  });
  it("allows walking to a closed building's exterior and does not use movement keys to choose targets", async () => {
    const wrapper = await map(), session = useSession();
    await wrapper.get('[aria-label="选择花篱小屋"]').trigger("click");
    expect(wrapper.get('[aria-label="所选地图目标"]').text()).toContain("南门花丛掩映的温馨小院");
    await wrapper.trigger("keydown", { key: "ArrowDown" });
    await wrapper.trigger("keydown", { key: "w" });
    expect(wrapper.get('[aria-label="选择花篱小屋"]').attributes("aria-pressed")).toBe("true");
    expect(session.navigationTarget).toBeNull();
    await wrapper.get('[aria-label="前往所选目标"]').trigger("click");
    expect(session.navigationTarget).toBe("cottage_south");
  });
  it("adds the map between materials and classroom, and returns focus to the world after closing", async () => {
    const world = document.createElement("div");
    world.className = "world-canvas"; world.tabIndex = -1;
    document.body.append(world);
    const session = useSession(); session.open(null);
    const hud = mount(GameHUD, { attachTo: document.body }); mounted.push(hud);
    const buttons = hud.findAll(".hud-dock button");
    expect(buttons.slice(1, 4).map(button => button.text())).toEqual(["资料总览", "地图", "我的班级"]);
    await buttons[1]!.trigger("click");
    expect(session.workspace).toEqual({ kind: "library", scope: "all" });
    buttons[2]!.element.focus();
    await buttons[2]!.trigger("click");
    const invoker = document.activeElement;
    const host = mount(defineComponent({ setup: () => () => h(OverlayHost, { onClose: () => session.open(null) }) }), { attachTo: document.body });
    mounted.push(host);
    await vi.waitFor(async () => { await flushPromises(); expect(host.find('[aria-label="地图工作区"]').exists()).toBe(true); });
    expect(host.get(".workspace-topbar").text()).toContain("小镇地图");
    expect(host.get(".game-workspace-title h2").text()).toBe("小镇地图");
    expect(host.get(".game-workspace-title svg").exists()).toBe(true);
    expect(host.get(".workspace-topbar").text()).not.toContain("已暂停");
    expect(host.get(".return-to-town").text()).toContain("回到小镇");
    expect(document.activeElement).toBe(invoker);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(session.workspace).toBeNull();
    expect(document.activeElement).toBe(world);
  });
  it("uses the shared back history when Escape leaves a nested map", async () => {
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
});
