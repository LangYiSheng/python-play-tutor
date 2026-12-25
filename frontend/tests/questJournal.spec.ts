import { it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { useSession } from "../src/shared/session";
import QuestJournal from "../src/features/QuestJournal.vue";
import GameHUD from "../src/features/GameHUD.vue";
import ChapterActivityList from "../src/features/ChapterActivityList.vue";
import {
  chapterGoals,
  chapterStarSummary,
  completedObjectiveTask,
  greeting,
  farewell,
  npcKeyToTaskKind,
  taskStars,
  type TaskChapter,
  type ChapterTask,
  type TaskKind,
} from "../src/shared/chapterTasks";
import { stageDirections } from "../src/shared/dialogueCopy";
import { makeBossSummary, makeTaskChapter } from "./chapterTaskFixtures";

const task = (kind: TaskKind, id: string, changes: Partial<ChapterTask> = {}): ChapterTask => ({
  kind,
  id,
  title: "活动 " + id,
  activity_id: id,
  task_role: kind === "assessment" ? "boss" : "required",
  stars: kind === "assessment" ? null : 0,
  max_stars: kind === "assessment" ? null : 3,
  required: true,
  completed: false,
  locked: false,
  lock_reason: null,
  current: 0,
  total: 2,
  unit: "题",
  ...changes,
});

function setup() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.taskChapters = [
    makeTaskChapter({
      id: 1,
      title: "第一章",
      order_index: 1,
      completed: false,
      earned_stars: 3,
      threshold_stars: 6,
      boss_unlocked: false,
      tasks: [
        task("objective", "a", {
          stars: 1,
          round_summary: {
            round_id: "r1",
            round_no: 1,
            status: "completed",
            correct_count: 1,
            total_count: 3,
            wrong_count: 2,
            can_weak_recovery: true,
            repairable_count: 2,
          },
        }),
        task("objective", "b", { stars: 3, completed: true }),
        task("programming", "c", { stars: 0 }),
        task("objective", "extra", { task_role: "optional", required: false, stars: 0 }),
        task("assessment", "boss-1", {
          locked: true,
          lock_reason: "本章还差 3 颗星解锁章节考试",
        }),
      ],
    }),
    makeTaskChapter({
      id: 2,
      title: "第二章",
      order_index: 2,
      completed: false,
      earned_stars: 0,
      threshold_stars: 2,
      tasks: [
        task("reading", "d", { material_id: 2, activity_id: undefined, stars: 0 }),
        task("objective", "e", { stars: 0 }),
      ],
    }),
  ];
  return { session, global: { plugins: [pinia] } };
}

it("partitions journal into mainline/side/boss sections, supports star filters, and locks subsequent chapters until cleared", async () => {
  const { session, global } = setup();
  const w = mount(QuestJournal, { global });

  // Star progress slot & 3 grouped sections (concise titles without parenthetical clutter)
  const sectionHeadings = w.findAll(".journal-checklist h4").map((node) => node.text());
  expect(sectionHeadings).toEqual(["主线3 项", "支线1 项", "章节考试"]);
  expect(w.findAll(".journal-checklist .town-secondary span").map((node) => node.text())).toEqual([
    "去练习",
    "去练习",
    "去编程",
    "去练习",
    "去考试",
  ]);
  expect(w.text()).not.toContain("主线（决定门槛）");
  expect(w.text()).not.toContain("支线（额外星）");
  expect(w.text()).not.toContain("Boss 组");
  expect(w.text()).not.toContain("正式成绩 · 不计星");
  const nextStarBtn = w.get(".journal-next-star > .town-secondary");
  expect(nextStarBtn.get("span").text()).toBe("自动带路");
  expect(nextStarBtn.find(".game-icon").exists()).toBe(true);
  expect(w.text()).toContain("3 / 6 ★");
  expect(w.text()).toContain("寻找下一颗星");
  expect(w.get(".journal-next-star-copy span").text()).toBe(
    "自动带你去练习屋找教授，刷「活动 a」即可拿星",
  );
  expect(w.text()).toContain("需先通关前置章节");
  const progress = w.get('progress[aria-label="本章星数进度"]').element as HTMLProgressElement;
  expect([progress.value, progress.max]).toEqual([3, 6]);

  // Filter: 全部 / 未满星 / 可补星
  const filterBtns = w.findAll(".journal-filter button");
  expect(filterBtns.map((b) => b.text())).toEqual(["全部", "未满星", "可补星"]);
  await filterBtns[2]!.trigger("click");
  expect(w.findAll(".journal-checklist li")).toHaveLength(1);
  expect(w.find(".journal-checklist li")!.text()).toContain("活动 a");
  await filterBtns[0]!.trigger("click");

  // Viewing locked chapter 2 shows lock notice and disables navigation buttons
  await w.findAll(".chapter-title")[1]!.trigger("click");
  expect(w.get("main").text()).toContain("请先通关第 1 章「第一章」，再进入此章。");
  expect(w.findAll(".journal-checklist button").every((btn) => (btn.element as HTMLButtonElement).disabled)).toBe(true);
  await w.findAll(".journal-checklist button")[0]!.trigger("click");
  expect(session.navigationTarget).toBeNull();

  // Once chapter 1 clears, chapter 2 unlocks and its goal can be tracked
  session.taskChapters[0]!.chapter_cleared = true;
  session.taskChapters[0]!.completed = true;
  await w.vm.$nextTick();
  await w.findAll(".journal-goal").at(-1)!.trigger("click");
  expect(session.trackedQuest).toBe("2:objective");
  expect(w.findAll(".journal-checklist button")[0]!.attributes("disabled")).toBeUndefined();
});

it("shows the real chapter number, Boss grading status, full ring for threshold 0, and all-cleared state in HUD", async () => {
  const { session, global } = setup();
  session.taskChapters = [
    makeTaskChapter({
      id: 9,
      title: "算法",
      order_index: 7,
      completed: false,
      earned_stars: 0,
      threshold_stars: 0,
      boss_unlocked: true,
      tasks: [task("assessment", "exam")],
    }),
  ];
  const journal = mount(QuestJournal, { global }),
    hud = mount(GameHUD, { global });
  expect(journal.get("main h3").text()).toContain("第 7 章 算法");
  expect(journal.get(".chapter-title .chapter-number").text()).toBe("第 7 章");
  // threshold === 0 & boss unlocked -> full ring (dashoffset 0) & Style 4 boss ready line
  expect(hud.get(".hud-b-progress").attributes("stroke-dashoffset")).toBe("0");
  expect(hud.get(".quest-next").text()).toBe("镇长备好了章节测验，随时可考");

  const chapter = session.taskChapters[0]!,
    exam = chapter.tasks[0]!;
  Object.assign(exam, { handed_in: true, grading_status: "grading" });
  chapter.boss_summary = makeBossSummary({ total: 1, submitted: 1 });
  await hud.vm.$nextTick();
  expect(hud.get(".hud-b-eyebrow").text()).toContain("第 7 章 · 考核批阅中");
  expect(hud.get(".quest-next").text()).toBe("镇长正在批阅测验，稍候查看结果");
  expect(hud.find(".quest-go").exists()).toBe(false);

  exam.completed = true;
  chapter.completed = true;
  chapter.chapter_cleared = true;
  chapter.boss_completed = true;
  chapter.boss_summary = makeBossSummary({ total: 1, submitted: 1, graded: 1 });
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").classes()).toContain("st-cleared");
  expect(hud.get(".hud-b-eyebrow").text()).toContain("第 7 章 · 已通关");
  expect(hud.get(".quest-next").text()).toBe("本章已通关，随时可去训练场巩固");
  expect(hud.find(".quest-go").exists()).toBe(false);

  session.taskChapters = [];
  await hud.vm.$nextTick();
  expect(hud.find(".quest-tracker").exists()).toBe(false);
  hud.unmount();
  journal.unmount();
});

it("displays Scheme B radial progress ring across collecting, boss_ready, cleared, amendment, and empty chapter states", async () => {
  const { session, global } = setup();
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
  expect(hud.get(".quest-tracker").classes()).toContain("st-collecting");
  expect(hud.get(".quest-tracker").classes()).not.toContain("is-boss-ready");
  expect(hud.get(".hud-b-ring-num").text()).toBe("3/6");
  expect(hud.get(".hud-b-progress").attributes("stroke-dasharray")).toBe("113.1");
  expect(hud.get(".hud-b-progress").attributes("stroke-dashoffset")).toBe("56.5");
  expect(hud.get(".hud-b-eyebrow").text()).toBe("第 1 章 · 收集星星");
  expect(hud.get(".quest-next").text()).toBe("教授在练习屋等你，做练习拿星星");

  const previewBoss = session.taskChapters[0]!.tasks.find((task) => task.kind === "assessment")!;
  previewBoss.locked = false;
  previewBoss.demo_bypassed = true;
  await hud.vm.$nextTick();
  expect(hud.get(".hud-b-eyebrow").text()).toContain("演示通行");
  expect(hud.get(".hud-b-progress").attributes("stroke-dashoffset")).toBe("56.5");
  previewBoss.demo_bypassed = false;

  // Reach threshold with stars exceeding threshold -> Boss unlocked gold ring without "+N" extra badge
  session.taskChapters[0]!.earned_stars = 8;
  session.taskChapters[0]!.boss_unlocked = true;
  session.taskChapters[0]!.tasks.find((t) => t.kind === "assessment")!.locked = false;
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").classes()).toContain("is-boss-ready");
  expect(hud.get(".quest-tracker").classes()).toContain("st-boss_ready");
  expect(hud.get(".hud-b-ring-num").text()).toBe("8/6");
  expect(hud.get(".hud-b-progress").attributes("stroke-dashoffset")).toBe("0");
  expect(hud.find(".hud-b-extra").exists()).toBe(false);
  expect(hud.get(".hud-b-ring-box").attributes("aria-label")).toContain("已获 8 / 6 颗星");
  expect(hud.get(".hud-b-ring-box").attributes("aria-label")).not.toContain("+2");
  expect(hud.get(".hud-b-eyebrow").text()).toBe("第 1 章 · 考核已开启");
  expect(hud.get(".quest-next").text()).toBe("镇长备好了章节测验，随时可考");

  const journalOver = mount(QuestJournal, { global });
  expect(journalOver.get(".journal-chapter-stars").text()).toBe("8/6");
  expect(journalOver.find(".journal-star-extra").exists()).toBe(false);
  expect(journalOver.find(".journal-extra-pill").exists()).toBe(false);
  expect(journalOver.get(".journal-stars-summary").text()).toContain("8 / 6 ★");
  expect(journalOver.get(".journal-stars-summary").text()).not.toContain("+2");
  journalOver.unmount();

  const directions = stageDirections("第一章", {
    stage: {
      chapterCompleted: false,
      hasNext: false,
      remainingRequiredKinds: [],
      earnedStars: 8,
      thresholdStars: 6,
      bossTotal: 1,
      bossUnlocked: true,
      bossCompleted: false,
    },
  });
  expect(directions).toContain("当前本章星数 8/6★。");
  expect(directions).not.toContain("+2");

  // Pending amendment -> amber reminder ring & Style 4 amendment line
  const bossTask = session.taskChapters[0]!.tasks.find((t) => t.kind === "assessment")!;
  bossTask.reopened = true;
  bossTask.pending_amendment_count = 2;
  session.taskChapters[0]!.boss_summary = makeBossSummary({ total: 1, reopened: 1 });
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").classes()).toContain("is-amendment");
  expect(hud.get(".quest-tracker").classes()).toContain("st-amendment");
  expect(hud.get(".hud-b-eyebrow").text()).toBe("第 1 章 · 测验有更新");
  expect(hud.get(".quest-next").text()).toBe("镇长更新了 2 道题，回来补完吧");

  // Clear chapter 1 -> jade cleared ring & Style 4 next-chapter guidance via east exit
  bossTask.reopened = false;
  bossTask.pending_amendment_count = 0;
  bossTask.completed = true;
  session.taskChapters[0]!.boss_summary = makeBossSummary({ total: 1, submitted: 1, graded: 1 });
  session.taskChapters[0]!.boss_completed = true;
  session.taskChapters[0]!.chapter_cleared = true;
  session.taskChapters[0]!.completed = true;
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").classes()).toContain("st-cleared");
  expect(hud.get(".hud-b-eyebrow").text()).toBe("第 1 章 · 已通关");
  expect(hud.get(".quest-next").text()).toBe("第 2 章已开放，去广场出发吧");
  await hud.get(".quest-go").trigger("click");
  expect(hud.emitted("guide")).toEqual([["chapter_exit"]]);

  // Empty open chapters shows friendly waiting status in HUD
  session.world.chapters = [];
  session.world.current_chapter_id = null;
  session.taskChapters = [];
  session.tasksLoaded = true;
  await hud.vm.$nextTick();
  expect(hud.get(".quest-tracker").classes()).toContain("st-no_chapters");
  expect(hud.get(".hud-b-eyebrow").text()).toContain("暂未开放章节");
  expect(hud.get(".quest-next").text()).toBe("老师还没开放章节，先在镇里逛逛吧");
  expect(hud.get(".hud-stage-corner").text()).toContain("暂未开放章节");
  hud.unmount();
});

it("expands and collapses the Scheme B mini checklist drawer, guides to clicked NPC, and opens full journal", async () => {
  const { session, global } = setup();
  session.taskChapters[0]!.title = "街灯与分支：条件判断、循环与动态抽题";
  const w = mount(GameHUD, { global, attachTo: document.body });

  // Collapsed by default, full chapter title preserved in tooltip
  expect(w.get(".hud-b-eyebrow").attributes("title")).toBe(
    "第 1 章 · 街灯与分支：条件判断、循环与动态抽题",
  );
  expect(w.get(".hud-b-ring-box").attributes("aria-expanded")).toBe("false");
  expect(w.find(".hud-b-pop").exists()).toBe(false);

  // Clicking quick compass button triggers guide to current primary target (professor) without opening drawer
  await w.get(".hud-b-nav-btn").trigger("click");
  expect(w.emitted("guide")).toEqual([[{ target: "professor", chapterId: 1 }]]);
  expect(w.find(".hud-b-pop").exists()).toBe(false);

  // Clicking ring badge expands the mini checklist drawer
  await w.get(".hud-b-copy-btn").trigger("click");
  (w.get(".mini-task-item").element as HTMLElement).focus();
  await w.get(".mini-task-item").trigger("keydown", { key: "Escape" });
  expect(document.activeElement).toBe(w.get(".hud-b-copy-btn").element);
  expect(w.find(".hud-b-pop").exists()).toBe(false);
  await w.get(".hud-b-copy-btn").trigger("click");
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await w.vm.$nextTick();
  expect(w.find(".hud-b-pop").exists()).toBe(false);
  await w.get(".hud-b-ring-box").trigger("click");
  expect(w.get(".hud-b-ring-box").attributes("aria-expanded")).toBe("true");
  expect(w.find(".hud-b-pop").exists()).toBe(true);

  const items = w.findAll(".mini-task-item");
  expect(items.map((el) => el.get(".mini-task-name").text())).toEqual([
    "客观题练习 · 教授",
    "编程题练习 · 教练",
    "章节考试 · 镇长",
  ]);
  expect(items[1]!.get(".mini-task-meta").text()).toBe("☆☆☆");
  expect(items[2]!.get(".mini-task-meta").text()).toBe("6★开启");

  // Clicking programming item guides to coach and closes drawer
  await items[1]!.trigger("click");
  expect(w.emitted("guide")).toEqual([
    [{ target: "professor", chapterId: 1 }],
    [{ target: "coach", chapterId: 1 }],
  ]);
  expect(w.find(".hud-b-pop").exists()).toBe(false);

  // Clicking copy area re-expands drawer, and footer button opens full Quest Journal
  await w.get(".hud-b-copy-btn").trigger("click");
  expect(w.find(".hud-b-pop").exists()).toBe(true);
  await w.get(".hud-b-journal-btn").trigger("click");
  expect(session.workspace).toEqual({ kind: "journal" });
  expect(w.find(".hud-b-pop").exists()).toBe(false);

  w.unmount();
});

it("shows permanent Infinite Training Arena banner in objective activity list and opens activities", async () => {
  const { session, global } = setup(),
    w = mount(ChapterActivityList, { global, props: { category: "objective" } });
  const directoryButton = w.findAll(".town-directory-item")[1]!;
  expect(directoryButton.get(".chapter-number").text()).toBe("第 1 章");
  expect(directoryButton.get(".chapter-nav-title").text()).toBe("第一章");
  expect(w.findAll(".chapter-group-progress progress")).not.toHaveLength(0);
  expect(w.get(".arena-entry-banner").text()).toContain("无限训练场");
  expect(w.findAll(".task-row")).toHaveLength(4);
  await w.get(".task-row").trigger("click");
  expect(session.workspace).toEqual({ kind: "practice", activity_id: "a" });
});

it("only shows the current chapter's activities on a role visit", async () => {
  const { global } = setup();
  const wrapper = mount(ChapterActivityList, {
    global,
    props: { category: "objective", chapterId: 2 },
  });
  expect(wrapper.find(".chapter-index-panel").exists()).toBe(false);
  expect(wrapper.findAll(".task-row")).toHaveLength(1);
  expect(wrapper.get(".task-row").text()).toContain("活动 e");
  await wrapper.setProps({ chapterId: 1 });
  expect(wrapper.findAll(".task-row")).toHaveLength(3);
  expect(wrapper.findAll(".task-row strong").map((node) => node.text())).toEqual([
    "活动 a",
    "活动 b",
    "活动 extra",
  ]);
  wrapper.unmount();
});

it.each([
  ["objective", "a", 3],
  ["programming", "c", 1],
] as const)("keeps the %s list scoped to its NPC and returns there after practice", async (category, id, count) => {
  const { session, global } = setup();
  const list = { kind: "taskList", category, chapter_id: 1 } as const;
  session.open(list);
  const wrapper = mount(ChapterActivityList, { global, props: { category, chapterId: 1 } });
  expect(wrapper.find(".chapter-main-panel > .game-panel-header").exists()).toBe(false);
  expect(wrapper.find('[aria-label="练习类别"]').exists()).toBe(false);
  expect(wrapper.findAll(".task-row")).toHaveLength(count);
  expect(wrapper.find(".arena-entry-banner").exists()).toBe(category === "objective");
  await wrapper.get(".task-row").trigger("click");
  expect(session.workspace).toEqual({ kind: "practice", activity_id: id });
  session.back();
  expect(session.workspace).toEqual(list);
  expect(session.canGoBack).toBe(false);
  wrapper.unmount();
});

it("keeps empty practice lists separate even when another NPC has tasks", async () => {
  const { session, global } = setup();
  session.open({ kind: "taskList", category: "programming", chapter_id: 2 });
  const wrapper = mount(ChapterActivityList, { global, props: { category: "programming", chapterId: 2 } });
  expect(greeting([session.taskChapters[1]!], "programming").open).toBe(true);
  expect(wrapper.find(".task-row").exists()).toBe(false);
  expect(wrapper.find(".arena-entry-banner").exists()).toBe(false);
  expect(wrapper.get(".activity-empty").text()).toContain("本章暂时没有发布编程题练习");
  expect(wrapper.find("button").exists()).toBe(false);

  session.taskChapters[1]!.tasks = [];
  session.open({ kind: "taskList", category: "objective", chapter_id: 2 });
  await wrapper.setProps({ category: "objective" });
  expect(wrapper.get(".activity-empty").text()).toContain("本章暂时没有发布客观题练习");
  await wrapper.get(".arena-entry-btn").trigger("click");
  expect(session.workspace).toEqual({ kind: "arena", chapter_id: 2 });
  session.back();
  expect(session.workspace).toEqual({ kind: "taskList", category: "objective", chapter_id: 2 });
  expect(session.canGoBack).toBe(false);
  wrapper.unmount();
});

it("retains the chapter assessment title and count", () => {
  const { global } = setup();
  const wrapper = mount(ChapterActivityList, { global, props: { category: "assessment", chapterId: 1 } });
  expect(wrapper.get(".game-panel-header").text()).toContain("本章章节考试");
  expect(wrapper.get(".chapter-panel-count").text()).toBe("1 项");
  expect(wrapper.find(".arena-entry-banner").exists()).toBe(false);
  wrapper.unmount();
});

it("only offers creation for a completed objective round in the current chapter and activity", () => {
  const { session } = setup();
  const chapter = session.taskChapters[0]!;
  const original = chapter.tasks[0]!;
  const round = original.round_summary!;
  const before = [chapter];
  const current = (changes: Partial<ChapterTask>) => ({ ...chapter, tasks: [{ ...original, ...changes }] });
  expect(completedObjectiveTask(chapter)?.id).toBe("a");
  expect(completedObjectiveTask(chapter, { before })).toBeUndefined();
  for (const status of ["in_progress", "abandoned"] as const) {
    expect(completedObjectiveTask(current({ completed: true, round_summary: { ...round, status } }))).toBeUndefined();
  }
  expect(completedObjectiveTask(current({ completed: true, round_summary: null }))).toBeUndefined();
  expect(completedObjectiveTask(current({ kind: "programming" }))).toBeUndefined();
  expect(completedObjectiveTask(current({ draft_preview: true }))).toBeUndefined();

  const next = current({ round_summary: { ...round, round_id: "r2", round_no: 2 } });
  expect(completedObjectiveTask(next, { before, activityId: "a" })?.id).toBe("a");
  expect(completedObjectiveTask(next, { before, activityId: "b" })).toBeUndefined();
  expect(completedObjectiveTask({ ...next, id: 2 }, { before })).toBeUndefined();
});

it("gives progress-specific greetings and reports when Boss assessment unlocks", () => {
  const { session } = setup();
  expect(greeting([], "reading").open).toBe(false);
  expect(greeting(session.taskChapters, "objective").open).toBe(true);
  expect(greeting([session.taskChapters[0]!], "assessment").text).toContain("3 颗星");
  const after: TaskChapter[] = JSON.parse(JSON.stringify(session.taskChapters));
  after[0]!.earned_stars = 6;
  after[0]!.boss_unlocked = true;
  after[0]!.tasks.find((t) => t.kind === "assessment")!.locked = false;
  expect(farewell(session.taskChapters, after, "objective")).toContain("镇长");
});

it("uses the platform role name in goals, journal navigation and unlock dialogue", async () => {
  const { session, global } = setup();
  session.world = {
    player: { map_key: "town_hub", tile_x: 0, tile_y: 0, direction: "down" },
    flags: [],
    chapters: [],
    default_role: null,
    npcs: [
      {
        key: "professor",
        name: "林老师",
        portrait: "",
        map_key: "workshop",
        tile_x: 2,
        tile_y: 3,
        direction: "down",
        sprite: { id: "chara_24", url: "", frame_width: 16, frame_height: 20 },
      },
      {
        key: "mayor",
        name: "张镇长",
        portrait: "",
        map_key: "town_hall",
        tile_x: 2,
        tile_y: 3,
        direction: "down",
        sprite: { id: "chara_2", url: "", frame_width: 16, frame_height: 20 },
      },
    ],
  };
  const journal = mount(QuestJournal, { global });
  const hud = mount(GameHUD, { global });
  expect(journal.get(".journal-goal").text()).toContain("林老师在练习屋等你，做练习拿星星");
  expect(journal.get(".journal-checklist .town-secondary").text()).toBe("去练习");
  expect(hud.get(".quest-next").text()).toBe("林老师在练习屋等你，做练习拿星星");
  await journal.get(".journal-checklist .town-secondary").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "professor", chapterId: 1 });

  const before = session.taskChapters;
  const after: TaskChapter[] = JSON.parse(JSON.stringify(before));
  after[0]!.earned_stars = 6;
  after[0]!.boss_unlocked = true;
  after[0]!.tasks.find((t) => t.kind === "assessment")!.locked = false;
  expect(farewell(before, after, "objective", session.world.npcs)).toContain("接下来可以去找张镇长了");
  journal.unmount();
  hud.unmount();
});

it("aligns next_star_recommendation npc_key strictly to librarian/professor/coach/mayor without silently falling back to reading", async () => {
  expect(npcKeyToTaskKind("librarian")).toBe("reading");
  expect(npcKeyToTaskKind("professor")).toBe("objective");
  expect(npcKeyToTaskKind("coach")).toBe("programming");
  expect(npcKeyToTaskKind("mayor")).toBe("assessment");
  expect(npcKeyToTaskKind("librarian_doc")).toBeNull();
  expect(npcKeyToTaskKind("arena_guard")).toBeNull();
  expect(npcKeyToTaskKind("")).toBeNull();

  const { session, global } = setup();
  const chapterWithUnknownNpc = makeTaskChapter({
    id: 50,
    title: "严格校验章",
    order_index: 1,
    earned_stars: 0,
    threshold_stars: 2,
    boss_unlocked: false,
    next_star_recommendation: {
      task_id: "ghost-task",
      npc_key: "unknown_npc_key",
      text: "未知 NPC 推荐不应变成阅读",
    },
    tasks: [task("objective", "obj-only", { stars: 0 })],
  });
  const goalsUnknown = chapterGoals([chapterWithUnknownNpc]);
  expect(goalsUnknown.some((g) => g.kind === "reading")).toBe(false);
  expect(goalsUnknown.some((g) => g.title.includes("未知 NPC"))).toBe(false);
  expect(goalsUnknown).toHaveLength(1);
  expect(goalsUnknown[0]!.target).toBe("professor");

  session.taskChapters = [chapterWithUnknownNpc];
  const journalUnknown = mount(QuestJournal, { global });
  expect(journalUnknown.text()).not.toContain("未知 NPC 推荐不应变成阅读");
  expect(journalUnknown.find(".journal-next-star button").exists()).toBe(false);
  journalUnknown.unmount();

  const chapterWithCoach = makeTaskChapter({
    id: 51,
    title: "有效推荐章",
    order_index: 1,
    earned_stars: 1,
    threshold_stars: 4,
    boss_unlocked: false,
    next_star_recommendation: {
      task_id: "prog-1",
      npc_key: "coach",
      text: "前往教练处完成编程题冲星",
    },
    tasks: [task("programming", "prog-1", { stars: 1 })],
  });
  const goalsCoach = chapterGoals([chapterWithCoach]);
  expect(goalsCoach[0]).toMatchObject({
    kind: "programming",
    target: "coach",
    title: "教练在编程实验室等你，写代码拿星星",
  });
  session.taskChapters = [chapterWithCoach];
  const journalCoach = mount(QuestJournal, { global });
  expect(journalCoach.get(".journal-next-star").text()).toContain("寻找下一颗星");
  expect(journalCoach.get(".journal-next-star-copy span").text()).toBe(
    "自动带你去编程实验室找教练，完成「活动 prog-1」即可拿星",
  );
  expect(journalCoach.get(".journal-next-star").text()).not.toContain("前往教练处完成编程题冲星");
  expect(journalCoach.get(".journal-next-star button").text()).toBe("自动带路");
  await journalCoach.get(".journal-next-star button").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "coach", chapterId: 51 });
  journalCoach.unmount();
});

it("renders warm auto-find next-star guidance across reading, inline quiz, objective, programming, and boss states", async () => {
  const { session, global } = setup();

  // 1. Reading task (pages not yet finished)
  session.taskChapters = [
    makeTaskChapter({
      id: 70,
      title: "阅读章",
      order_index: 1,
      earned_stars: 0,
      threshold_stars: 4,
      boss_unlocked: false,
      tasks: [
        task("reading", "r1", {
          title: "变量与表达式",
          material_id: 10,
          activity_id: undefined,
          stars: 0,
          current: 2,
          total: 8,
          inline_exercise_total: 2,
          inline_exercise_answered: 0,
          inline_exercise_correct: 0,
        }),
      ],
    }),
  ];
  const journal = mount(QuestJournal, { global });
  expect(journal.get(".journal-next-star-copy strong").text()).toBe("寻找下一颗星");
  expect(journal.get(".journal-next-star-copy span").text()).toBe(
    "自动带你去图书馆找馆长，阅读《变量与表达式》即可拿星",
  );
  expect(journal.get(".journal-next-star > .town-secondary span").text()).toBe("自动带路");
  expect(journal.get(".journal-checklist .town-secondary span").text()).toBe("去阅读");

  Object.assign(session.taskChapters[0]!.tasks[0]!, {
    stars: 1, current: 4, inline_exercise_answered: 1, inline_exercise_correct: 0,
  });
  await journal.vm.$nextTick();
  expect(journal.get(".journal-next-star-copy span").text()).toContain("阅读《变量与表达式》");
  session.taskChapters[0]!.tasks[0]!.current = 8;
  await journal.vm.$nextTick();
  expect(journal.get(".journal-next-star-copy span").text()).toContain("剩余的随堂小测");

  // 2. Reading pages completed, only inline quiz / retry remaining
  Object.assign(session.taskChapters[0]!.tasks[0]!, {
    stars: 2,
    current: 8,
    total: 8,
    inline_exercise_answered: 2,
    inline_exercise_correct: 1,
  });
  await journal.vm.$nextTick();
  expect(journal.get(".journal-next-star-copy span").text()).toBe(
    "自动带你去图书馆找馆长，改正《变量与表达式》的随堂错题即可满星",
  );

  // 3. Objective task replaces dry backend recommendation copy
  session.taskChapters = [
    makeTaskChapter({
      id: 71,
      title: "练习章",
      order_index: 1,
      earned_stars: 1,
      threshold_stars: 4,
      boss_unlocked: false,
      next_star_recommendation: {
        task_id: "obj-71",
        npc_key: "professor",
        text: "开启新一轮练习，按本轮正确率计星",
      },
      tasks: [
        task("objective", "obj-71", {
          title: "分支语句随堂练",
          stars: 1,
          next_star_hint: "开启新一轮练习，按本轮正确率计星",
        }),
      ],
    }),
  ];
  await journal.vm.$nextTick();
  expect(journal.get(".journal-next-star-copy span").text()).toBe(
    "自动带你去练习屋找教授，刷「分支语句随堂练」即可拿星",
  );
  expect(journal.get(".journal-next-star").text()).not.toContain("开启新一轮练习");
  await journal.get(".journal-next-star > .town-secondary").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "professor", chapterId: 71 });

  // 4. Boss unlocked & ready after threshold met
  session.taskChapters = [
    makeTaskChapter({
      id: 72,
      title: "考核章",
      order_index: 1,
      earned_stars: 6,
      threshold_stars: 6,
      boss_unlocked: true,
      boss_completed: false,
      next_star_recommendation: { task_id: "obj-72", npc_key: "professor", text: "补星" },
      tasks: [
        task("objective", "obj-72", { title: "循环练习", stars: 2, completed: true }),
        task("assessment", "boss-72", { title: "第 1 章测验", locked: false }),
      ],
    }),
  ];
  await journal.vm.$nextTick();
  expect(journal.get(".journal-next-star-copy span").text()).toBe(
    "星星已集齐，自动带你去镇长考场开启章节考试",
  );
  await journal.get(".journal-next-star > .town-secondary").trigger("click");
  expect(session.navigationTarget).toEqual({ target: "mayor", chapterId: 72 });
  session.taskChapters[0]!.tasks[1]!.reopened = true;
  await journal.vm.$nextTick();
  expect(journal.get(".journal-next-star-copy span").text()).toContain("镇长考场补答");
  expect(journal.get(".journal-checklist--boss .town-secondary span").text()).toBe("去补答");

  journal.unmount();
});

it("clean-breaks legacy star fabrication by returning 0 for missing stars and consuming server chapterStarSummary fields directly", () => {
  const completedWithoutStars = task("reading", "legacy-read", {
    completed: true,
    stars: null,
    max_stars: 3,
  });
  expect(taskStars(completedWithoutStars)).toBe(0);
  expect(
    taskStars({
      ...completedWithoutStars,
      stars: undefined as unknown as null,
    }),
  ).toBe(0);

  const serverChapter = makeTaskChapter({
    id: 60,
    title: "服务端真值章",
    order_index: 1,
    completed: true,
    earned_stars: 1,
    threshold_stars: 4,
    required_max_stars: 6,
    total_max_stars: 9,
    required_count: 2,
    optional_count: 1,
    boss_unlocked: false,
    boss_completed: false,
    chapter_cleared: false,
    boss_summary: makeBossSummary({ total: 1, submitted: 0, graded: 0, attention: 0, reopened: 0 }),
    tasks: [
      completedWithoutStars,
      task("objective", "done-obj", { completed: true, stars: null, max_stars: 3 }),
      task("assessment", "boss-60", { locked: true, completed: false }),
    ],
  });

  const summary = chapterStarSummary(serverChapter);
  expect(summary).toEqual({
    earned: 1,
    threshold: 4,
    requiredMax: 6,
    totalMax: 9,
    extraStars: 0,
    requiredCount: 2,
    optionalCount: 1,
    bossTotal: 1,
    bossUnlocked: false,
    bossCompleted: false,
    bossReopened: 0,
    bossPendingGrading: false,
    chapterCleared: false,
  });
});

it("opens a requested completed chapter even when another chapter has the tracked goal", () => {
  const { session, global } = setup();
  const completed = makeTaskChapter({ id: 99, order_index: 2, title: "已结束的章节", chapter_cleared: true, tasks: [] });
  session.taskChapters.push(completed);
  const journal = mount(QuestJournal, { props: { initialChapterId: 99 }, global });
  expect(journal.get('.chapter-title[aria-pressed="true"]').text()).toContain(completed.title);
  journal.unmount();
});
