import { it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { useSession } from "../src/shared/session";
import GameHUD from "../src/features/GameHUD.vue";
import TeleportWorkspace from "../src/features/TeleportWorkspace.vue";

it("shows real required and optional progress and travels from the crystal pillar when unlocked", async () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.world = { current_chapter_id: 2, default_role: null, player: { map_key: "town_hub", tile_x: 32, tile_y: 23, direction: "down" },
    chapters: [2,3].map(id => ({id, order_index:id, title:`课 ${id}`, available:true})), npcs: [], flags: [] };
  session.taskChapters = [{ id:2, title:"课 2", order_index:2, completed:false, tasks: [
    { id:"a", title:"读", kind:"reading", required:true, completed:true, locked:false, lock_reason:null, current:1, total:1, unit:"页" },
    { id:"b", title:"练", kind:"objective", required:false, completed:false, locked:false, lock_reason:null, current:0, total:1, unit:"题" },
  ] }];
  session.open({ kind: "teleport" });
  const wrapper = mount(TeleportWorkspace);
  const [current, other] = wrapper.findAll("article");
  expect(current!.get("progress").element.value).toBe(1);
  expect(current!.findAll("dd").map(item => item.text())).toEqual(["必做 1 / 1", "无必做 · 选做 0 / 1", "无任务", "无任务"]);
  expect(current!.get("button").element.disabled).toBe(true);
  expect(other!.find("progress").exists()).toBe(false);
  expect(other!.text()).toContain("尚未取得本章任务进度");
  await other!.get("button").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "", chapterId: 3, travelMode: "statue" });
  expect(session.workspace).toBeNull();
  wrapper.unmount();
});

it("blocks teleporting into a later chapter before the previous chapter's required tasks are complete", async () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.world = { current_chapter_id: 1, default_role: null, player: { map_key: "town_hub", tile_x: 32, tile_y: 23, direction: "down" },
    chapters: [1, 2].map(id => ({id, order_index:id, title:`第${id}课`, available:true})), npcs: [], flags: [] };
  session.taskChapters = [
    { id:1, title:"第1课", order_index:1, completed:false, tasks: [
      { id:"a", title:"读", kind:"reading", required:true, completed:false, locked:false, lock_reason:null, current:0, total:1, unit:"页" },
    ] },
    { id:2, title:"第2课", order_index:2, completed:false, tasks: [] },
  ];
  session.open({ kind: "teleport" });
  const wrapper = mount(TeleportWorkspace);
  const [, locked] = wrapper.findAll("article");
  expect(locked!.classes()).toContain("is-locked");
  expect(locked!.find(".teleport-lock-hint").exists()).toBe(false);
  expect(locked!.get("button").element.disabled).toBe(true);
  expect(locked!.get("button").attributes("title")).toContain("请先完成第 1 章「第1课」的全部必做任务");
  expect(locked!.get("button").text()).toContain("尚未解锁");
  await locked!.get("button").trigger("click");
  expect(session.navigationTarget).toBeNull();
  expect(session.workspace).toEqual({ kind: "teleport" });
  wrapper.unmount();
});

it("shows the same empty required-task state in the HUD and teleport list", () => {
  setActivePinia(createPinia());
  const session = useSession();
  session.taskChapters = [{ id: 1, title: "导学", order_index: 1, completed: true, tasks: [] }];
  const hud = mount(GameHUD), teleport = mount(TeleportWorkspace);
  for (const view of [hud, teleport]) expect(view.text()).toContain("本章暂未布置必做任务");
  expect(teleport.text()).not.toContain("已通关");
  hud.unmount();
  teleport.unmount();
});
