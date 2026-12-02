import {it, expect} from "vitest";
import {mount} from "@vue/test-utils";
import {createPinia, setActivePinia} from "pinia";
import {useSession} from "../src/shared/session";
import QuestJournal from "../src/features/QuestJournal.vue";
import GameHUD from "../src/features/GameHUD.vue";
import ChapterActivityList from "../src/features/ChapterActivityList.vue";
import {greeting, farewell, type TaskChapter, type ChapterTask, type TaskKind} from "../src/shared/chapterTasks";
import {resetCopyHistory, roleChatLabel, roleSmallTalk} from "../src/shared/dialogueCopy";

const task = (kind:TaskKind, id:string, changes: Partial<ChapterTask> = {}):ChapterTask => ({
  kind, id, title:"活动 " + id, activity_id:id, required:true, completed:false, locked:false, lock_reason:null,current:0,total:2,unit:"题",...changes,
});
function setup() {
  const pinia=createPinia();setActivePinia(pinia);
  const session=useSession();
  session.taskChapters=[{id:1,title:"第一章",order_index:1,completed:false,tasks:[task("objective","a"),task("objective","b",{completed:true}),task("programming","c"),task("objective","extra",{required:false})]},
    {id:2,title:"第二章",order_index:2,completed:false,tasks:[task("reading","d",{material_id:2}),task("objective","e",{locked:true,lock_reason:"请先阅读必读资料"})]}];
  return {session, global:{plugins:[pinia]}};
}
it("lists parallel goals per unlocked chapter, locks subsequent chapters until prior required work finishes, and shows details",async()=>{
  const {session,global}=setup();
  const w=mount(QuestJournal,{global});
  expect(w.text()).toContain("拜访教授，完成客观题练习（1/2）");
  expect(w.text()).toContain("拜访练习场教练，完成编程题练习");
  expect(w.text()).toContain("选做");
  expect(w.text()).toContain("需先完成前置章节");
  const progress = w.get('progress[aria-label="必做任务进度"]').element as HTMLProgressElement;
  expect([progress.value, progress.max]).toEqual([1, 3]);
  expect(w.findAll(".task-summary progress")).toHaveLength(4);
  // Viewing locked chapter 2 shows lock notice and disables navigation buttons
  await w.findAll(".chapter-title")[1]!.trigger("click");
  expect(w.get("main").text()).toContain("请先完成第 1 章「第一章」的全部必做任务");
  expect(w.get("main").text()).toContain("请先阅读必读资料");
  expect(w.findAll(".journal-checklist button").every(btn => (btn.element as HTMLButtonElement).disabled)).toBe(true);
  await w.findAll(".journal-checklist button")[0]!.trigger("click");
  expect(session.navigationTarget).toBeNull();
  // Once chapter 1 required tasks complete, chapter 2 unlocks and its goal can be tracked
  session.taskChapters[0]!.tasks.filter(t => t.required).forEach(t => { t.completed = true; });
  await w.vm.$nextTick();
  await w.findAll(".journal-goal").at(-1)!.trigger("click");
  expect(session.trackedQuest).toBe("2:reading");
  expect(w.findAll(".journal-checklist button")[0]!.attributes("disabled")).toBeUndefined();
});
it("shows the real chapter number, guides to next chapter when done, and replaces navigation once all work is done", async () => {
  const {session, global} = setup();
  session.taskChapters = [{id:9, title:"算法", order_index:7, completed:false, tasks:[task("assessment", "exam")]}];
  const journal = mount(QuestJournal,{global}), hud = mount(GameHUD,{global});
  expect(journal.get("main h3").text()).toContain("第 7 章 算法");
  expect(journal.get(".chapter-title .chapter-number").text()).toBe("第 7 章");
  const chapter = session.taskChapters[0]!, exam = chapter.tasks[0]!;
  Object.assign(exam, {handed_in:true, grading_status:"grading"});
  await hud.vm.$nextTick();
  expect(hud.text()).toContain("测验已交卷");
  expect(hud.find(".quest-go").exists()).toBe(false);
  exam.completed = chapter.completed = true;
  await hud.vm.$nextTick();
  expect(hud.text()).toContain("任务已全部完成");
  expect(hud.find(".quest-go").exists()).toBe(false);
  session.taskChapters = [];
  await hud.vm.$nextTick();
  expect(hud.text()).not.toContain("任务已全部完成");
  hud.unmount(); journal.unmount();
});
it("scopes HUD tracker strictly to the current chapter and directs to the next chapter upon completion", async () => {
  const {session, global} = setup();
  session.world = {
    current_chapter_id: 1,
    unlocked_chapter_ids: [1],
    default_role: null,
    player: { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" },
    chapters: [
      { id: 1, title: "第一章", order_index: 1, available: true },
      { id: 2, title: "第二章", order_index: 2, available: true },
    ],
    npcs: [],
    flags: [],
  };
  const hud = mount(GameHUD, { global });
  expect(hud.get(".hud-stage-corner .hud-current-chapter").text()).toContain("第 1 章");
  expect(hud.get(".quest-tracker").text()).not.toContain("第二章");
  // Complete chapter 1 required tasks -> HUD directs student to unlocked chapter 2 via east exit
  session.taskChapters[0]!.tasks.filter(t => t.required).forEach(t => { t.completed = true; });
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").text()).toContain("本章必做已完成");
  expect(hud.get(".quest-tracker").text()).toContain("本章已完成，可完成选做任务");
  expect(hud.get(".quest-tracker").text()).toContain("第二章");
  await hud.get(".quest-go").trigger("click");
  expect(hud.emitted("guide")).toEqual([["chapter_exit"]]);
  // Empty open chapters shows friendly waiting status in HUD
  session.world.chapters = [];
  session.world.current_chapter_id = null;
  session.taskChapters = [];
  session.tasksLoaded = true;
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").text()).toContain("暂未开放章节");
  expect(hud.get(".hud-stage-corner").text()).toContain("暂未开放章节");
  hud.unmount();
});
it("switches the HUD between available targets and guides to its fixed NPC",async()=>{
  const {session,global}=setup();
  session.taskChapters[0]!.title = "街灯与分支：条件判断、循环与动态抽题";
  const w=mount(GameHUD,{global});
  expect(w.get(".quest-chapter-title").attributes("title")).toBe("街灯与分支：条件判断、循环与动态抽题");
  const actionChildren = Array.from(w.get(".quest-actions").element.children);
  expect(actionChildren[0]?.classList.contains("quest-go")).toBe(true);
  expect(actionChildren[1]?.classList.contains("quest-pager")).toBe(true);
  await w.get('[aria-label="切换追踪目标"]').trigger("click");
  expect(w.get(".quest-next").text()).toContain("编程题练习");
  await w.findAll("button").find(b=>b.text()==="立即前往")!.trigger("click");
  expect(w.emitted("guide")).toEqual([[{ target: "coach", chapterId: 1 }]]);
  await w.get('[aria-label="上一个追踪目标"]').trigger("click");
  expect(w.get(".quest-next").text()).toContain("客观题练习");
});
it("offers unlocked practice across chapters and leaves locked items visible",async()=>{
  const {session,global}=setup(),w=mount(ChapterActivityList,{global,props:{category:"objective"}});
  const directoryButton = w.findAll(".town-directory-item")[1]!;
  expect(directoryButton.get(".chapter-number").text()).toBe("第 1 章");
  expect(directoryButton.get(".chapter-nav-title").text()).toBe("第一章");
  expect(w.findAll(".chapter-group-progress progress")).not.toHaveLength(0);
  expect(w.findAll(".task-row")).toHaveLength(4);
  expect(w.get(".task-row:disabled").text()).toContain("请先阅读必读资料");
  await w.get(".task-row").trigger("click");
  expect(session.workspace).toEqual({kind:"practice",activity_id:"a"});
});
it("only shows the current chapter's activities on a role visit", async () => {
  const {global} = setup();
  const wrapper = mount(ChapterActivityList, {global, props: { category: "objective", chapterId: 2 }});
  expect(wrapper.find(".chapter-index-panel").exists()).toBe(false);
  expect(wrapper.findAll(".task-row")).toHaveLength(1);
  expect(wrapper.get(".task-row").text()).toContain("活动 e");
  await wrapper.setProps({ chapterId: 1 });
  expect(wrapper.findAll(".task-row")).toHaveLength(3);
  expect(wrapper.findAll(".task-row strong").map(node => node.text())).toEqual(["活动 a", "活动 b", "活动 extra"]);
  wrapper.unmount();
});

it("gives progress-specific greetings and reports the newly unlocked practice",()=>{
  const {session}=setup();
  expect(greeting([], "reading").open).toBe(false);
  expect(greeting(session.taskChapters,"objective").open).toBe(true);
  expect(greeting([session.taskChapters[1]!],"objective").text).toContain("第二章");
  const after:TaskChapter[]=JSON.parse(JSON.stringify(session.taskChapters));
  after[1]!.tasks[0]!.completed=true;after[1]!.tasks[1]!.locked=false;
  expect(farewell(session.taskChapters,after,"reading")).toContain("教授");
});

it("uses the platform role name in goals, journal navigation and unlock dialogue", async () => {
  const {session, global} = setup();
  session.world = {
    player: {map_key: "town_hub", tile_x: 0, tile_y: 0, direction: "down"}, flags: [], chapters: [], default_role: null,
    npcs: [{key: "professor", name: "林老师", portrait: "", map_key: "workshop", tile_x: 2, tile_y: 3,
      direction: "down", sprite: {id: "chara_24", url: "", frame_width: 16, frame_height: 20}}],
  };
  const journal = mount(QuestJournal, {global});
  const hud = mount(GameHUD, {global});
  expect(journal.get(".journal-goal").text()).toBe("拜访林老师，完成客观题练习（1/2）");
  expect(journal.get(".town-secondary").text()).toBe("前往林老师");
  expect(hud.get(".quest-next").text()).toContain("拜访林老师");
  await journal.get(".town-secondary").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "professor", chapterId: 1 });

  const before = session.taskChapters;
  const after: TaskChapter[] = JSON.parse(JSON.stringify(before));
  after[1]!.tasks[0]!.completed = true;
  after[1]!.tasks[1]!.locked = false;
  expect(farewell(before, after, "reading", session.world.npcs)).toContain("接下来可以去找林老师了");
  journal.unmount();
  hud.unmount();
});

it("varies role greetings and small talk without immediate repeats while honoring atmosphere", () => {
  resetCopyHistory();
  const { session } = setup();
  const seenGreetings = new Set<string>();
  let previous = "";
  for (let i = 0; i < 12; i += 1) {
    const next = greeting(session.taskChapters, "objective", {
      phase: "night",
      raining: true,
      rng: () => (i % 5) / 5,
    }).text;
    expect(next).not.toBe(previous);
    previous = next;
    seenGreetings.add(next);
  }
  expect(seenGreetings.size).toBeGreaterThanOrEqual(4);

  const seenTips = new Set<string>();
  let prevTip = "";
  for (let i = 0; i < 10; i += 1) {
    const tip = roleSmallTalk("assessment", { rng: () => (i % 4) / 4 });
    expect(tip).not.toBe(prevTip);
    prevTip = tip;
    seenTips.add(tip);
  }
  expect(seenTips.size).toBeGreaterThanOrEqual(4);
  expect(roleChatLabel("assessment", false)).toBe("跟镇长闲聊几句");
  expect(roleChatLabel("assessment", true)).toContain("再听");
  const named = greeting(session.taskChapters, "assessment", {
    phase: "dawn",
    studentName: "林同学",
    rng: () => 0,
  }).text;
  expect(named).toContain("林同学");
});
