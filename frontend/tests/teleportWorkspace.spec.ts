import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { THEME_MAP } from "../../shared/world/chapterMap";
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
