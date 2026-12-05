import { it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { useSession } from "../src/shared/session";
import GameHUD from "../src/features/GameHUD.vue";
import TeleportWorkspace from "../src/features/TeleportWorkspace.vue";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

it("shows star threshold progress per chapter and travels from the crystal pillar when unlocked", async () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.world = {
    current_chapter_id: 2,
    default_role: null,
    player: { map_key: "town_hub", tile_x: 32, tile_y: 23, direction: "down" },
    chapters: [2, 3].map((id) => ({ id, order_index: id, title: `课 ${id}`, available: true })),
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
      earned_stars: 2,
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
  const wrapper = mount(TeleportWorkspace);
  const [current, other] = wrapper.findAll("article");
  expect(current!.get("progress").element.value).toBe(2);
  expect(current!.get("progress").element.max).toBe(2);
  expect(current!.findAll("dd").map((item) => item.text())).toEqual([
    "2 / 3 ★",
    "0 / 3 ★",
    "无任务",
    "无考核",
  ]);
  expect(current!.get("button").element.disabled).toBe(true);
  expect(other!.find("progress").exists()).toBe(false);
  expect(other!.text()).toContain("尚未取得本章任务进度");
  await other!.get("button").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "", chapterId: 3, travelMode: "statue" });
  expect(session.workspace).toBeNull();
  wrapper.unmount();
});

it("blocks teleporting into a later chapter before the previous chapter is cleared", async () => {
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
  const wrapper = mount(TeleportWorkspace);
  const [, locked] = wrapper.findAll("article");
  expect(locked!.classes()).toContain("is-locked");
  expect(locked!.find(".teleport-lock-hint").exists()).toBe(false);
  expect(locked!.get("button").element.disabled).toBe(true);
  expect(locked!.get("button").attributes("title")).toContain("请先通关第 1 章「第1课」，再进入此章。");
  expect(locked!.get("button").text()).toContain("尚未解锁");
  await locked!.get("button").trigger("click");
  expect(session.navigationTarget).toBeNull();
  expect(session.workspace).toEqual({ kind: "teleport" });
  wrapper.unmount();
});

it("shows empty task states cleanly in HUD and teleport list", () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.taskChapters = [
    makeTaskChapter({ id: 1, title: "导学", order_index: 1, completed: true, chapter_cleared: true, tasks: [] }),
  ];
  const hud = mount(GameHUD),
    teleport = mount(TeleportWorkspace);
  expect(hud.get(".hud-b-eyebrow").text()).toContain("第 1 章 · 自由探索");
  expect(hud.get(".quest-next").text()).toBe("本章暂无主线，随时可去训练场巩固");
  expect(teleport.text()).toContain("本章暂未布置星级任务");
  hud.unmount();
  teleport.unmount();
});
