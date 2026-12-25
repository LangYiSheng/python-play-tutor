import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent, h, nextTick } from "vue";
import { routerKey } from "vue-router";
import { endArrival } from "../src/app/arrival";
import {
  resolveTutorialDisplay,
  TUTORIAL_MODULE_MAP,
  TUTORIAL_MODULES,
  useTutorialGuide,
  type TutorialModuleId,
} from "../src/shared/tutorialGuide";
import { useStudentPreferences } from "../src/shared/studentPreferences";
import { LATEST_RELEASE_SEQ } from "../src/shared/releases";
import { useSession } from "../src/shared/session";
import { api } from "../src/shared/api";
import TutorialOverlay from "../src/features/tutorial/TutorialOverlay.vue";
import TutorialSpotlight from "../src/features/tutorial/TutorialSpotlight.vue";
import ChapterClearStamp from "../src/features/tutorial/ChapterClearStamp.vue";
import ControlsSettingsTab from "../src/features/settings/ControlsSettingsTab.vue";
import GameHUD from "../src/features/GameHUD.vue";
import WorldPage from "../src/features/WorldPage.vue";
import QuestJournal from "../src/features/QuestJournal.vue";
import DialogueLayer from "../src/features/DialogueLayer.vue";
import LibraryWorkspace from "../src/features/LibraryWorkspace.vue";
import ChapterGoals from "../src/features/ChapterGoals.vue";
import OverlayHost from "../src/features/OverlayHost.vue";
import FillCodeWorkbench from "../src/features/practice/FillCodeWorkbench.vue";
import PracticeWorkspace from "../src/features/practice/PracticeWorkspace.vue";
import LearningSplitLayout from "../src/features/support/LearningSplitLayout.vue";
import { createWorkspaceSidebar, provideWorkspaceSidebar } from "../src/shared/workspaceSidebar";
import { useUiPreferences } from "../src/shared/uiPreferences";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

vi.mock("../src/features/practice/monaco", async () => {
  const { createFakeMonacoModule } = await import("./helpers/mockMonaco");
  return createFakeMonacoModule();
});

vi.mock("../src/features/learning/LessonWorkspace.vue", async () => {
  const { defineComponent: defComp, h: createVNode } = await import("vue");
  return {
    __esModule: true,
    default: defComp({
      name: "LessonWorkspace",
      props: { materialId: { type: Number, default: 0 } },
      setup(props) {
        return () =>
          createVNode(
            "div",
            { class: "stub-lesson-workspace", "data-material-id": String(props.materialId) },
            `Lesson ${props.materialId}`,
          );
      },
    }),
  };
});

function mockRect(
  el: HTMLElement,
  rect: Partial<DOMRect> = { top: 220, left: 160, right: 460, bottom: 264, width: 300, height: 44 },
) {
  el.getBoundingClientRect = () =>
    ({
      top: rect.top ?? 220,
      left: rect.left ?? 160,
      right: rect.right ?? 460,
      bottom: rect.bottom ?? 264,
      width: rect.width ?? 300,
      height: rect.height ?? 44,
      x: rect.left ?? 160,
      y: rect.top ?? 220,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe("tutorialGuide registry & version evolution pure logic", () => {
  it("defines all 34 full-chain tutorial modules completely", () => {
    const expectedIds: TutorialModuleId[] = [
      "world_welcome",
      "world_intro",
      "hud_tracker",
      "hud_journal_entry",
      "hud_pinecone_intro",
      "market_welcome",
      "market_cottage_entry",
      "market_plaza_bounty",
      "market_plaza_ranking",
      "market_plaza_photo",
      "market_pets",
      "market_zen",
      "market_tailor",
      "market_gallery",
      "market_cottage_buy",
      "market_cottage_preset",
      "market_cottage_save",
      "journal",
      "journal_guide",
      "dialogue_choice",
      "library_pick",
      "library_overview",
      "arena_start",
      "arena_continue",
      "reading",
      "exercise",
      "coding",
      "coding_fill",
      "goal_done_reading",
      "goal_done_exercise",
      "goal_done_coding",
      "goal_done_assessment",
      "assessment",
      "chapter_clear",
    ];
    expect(TUTORIAL_MODULES.map((m) => m.id)).toEqual(expectedIds);
    for (const mod of TUTORIAL_MODULES) {
      expect(mod.title.trim().length).toBeGreaterThan(0);
      expect(mod.body.trim().length).toBeGreaterThan(0);
      expect(mod.version).toBeGreaterThanOrEqual(1);
      expect(TUTORIAL_MODULE_MAP[mod.id]).toBe(mod);
    }
    expect(TUTORIAL_MODULE_MAP.world_welcome.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.world_intro.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.hud_tracker.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.hud_journal_entry.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.hud_pinecone_intro.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.market_welcome.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.market_cottage_entry.replayableInWorld).toBe(true);
    expect(TUTORIAL_MODULE_MAP.dialogue_choice.allowedPauseReasons).toEqual(["dialogue"]);
    expect(TUTORIAL_MODULE_MAP.exercise.variants?.inline?.body).toContain("随堂练");
    expect(TUTORIAL_MODULE_MAP.exercise.variants?.objective?.body).toContain("30%、60%、80%");
  });

  it("resolves first-time display, skips seen versions, and shows incremental changes on version upgrade", () => {
    // 1. Unseen -> full body
    const first = resolveTutorialDisplay("journal", {}, false, null);
    expect(first).not.toBeNull();
    expect(first?.body).toBe(TUTORIAL_MODULE_MAP.journal.body);
    expect(first?.isUpdateNotice).toBe(false);
    expect(first?.isReplay).toBe(false);

    // Variant selection for exercise module
    const inlineFirst = resolveTutorialDisplay("exercise", {}, false, null, {
      variant: "inline",
    });
    expect(inlineFirst?.body).toContain("随堂练穿插在课件中");
    const objectiveFirst = resolveTutorialDisplay("exercise", {}, false, null, {
      variant: "objective",
    });
    expect(objectiveFirst?.body).toContain("每题提交后就会锁定");

    // 2. Seen current version -> null
    expect(resolveTutorialDisplay("journal", { journal: 1 }, false, null)).toBeNull();

    // 3. Module upgraded to v2 -> shows changes[2] incremental copy with badge
    const upgradedDef = {
      ...TUTORIAL_MODULE_MAP.journal,
      version: 2,
      changes: {
        2: "任务日志新增筛选按钮，可快速查看未满星或可补星任务。",
      },
    };
    const upgraded = resolveTutorialDisplay(
      "journal",
      { journal: 1 },
      false,
      null,
      { moduleOverride: upgradedDef },
    );
    expect(upgraded).toMatchObject({
      moduleId: "journal",
      version: 2,
      body: "任务日志新增筛选按钮，可快速查看未满星或可补星任务。",
      isUpdateNotice: true,
      isReplay: false,
      badgeLabel: "操作有更新",
    });

    // Already saw v2 -> null
    expect(
      resolveTutorialDisplay("journal", { journal: 2 }, false, null, {
        moduleOverride: upgradedDef,
      }),
    ).toBeNull();
  });

  it("respects tutorialsMuted while allowing forced manual replay to override mute and seen state", () => {
    expect(resolveTutorialDisplay("world_intro", {}, true, null)).toBeNull();
    expect(
      resolveTutorialDisplay("world_intro", { world_intro: 1 }, false, null),
    ).toBeNull();

    const replayed = resolveTutorialDisplay(
      "world_intro",
      { world_intro: 1 },
      true,
      "world_intro",
    );
    expect(replayed).not.toBeNull();
    expect(replayed?.body).toBe(TUTORIAL_MODULE_MAP.world_intro.body);
    expect(replayed?.isReplay).toBe(true);
    expect(replayed?.isUpdateNotice).toBe(false);
  });
});

describe("useTutorialGuide store & full-chain UI integration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    useTutorialGuide().resetSession();
    useStudentPreferences().resetForLogout();
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("enforces priority queue, dialogue-only pause exemption, assessment suppression, and auto-completion", () => {
    const guide = useTutorialGuide();
    const prefs = useStudentPreferences();

    const r1 = guide.registerCandidate("hud_tracker");
    const r2 = guide.registerCandidate("world_intro");
    const r3 = guide.registerCandidate("world_welcome");
    // world_welcome (65) > world_intro (60) > hud_tracker (55)
    expect(guide.activeModuleId).toBe("world_welcome");

    guide.completeModule("world_welcome");
    expect(guide.activeModuleId).toBe("world_intro");

    // Dialogue pause blocks world_intro but explicitly allows dialogue_choice
    const rDlg = guide.registerCandidate("dialogue_choice");
    guide.setPaused("dialogue", true);
    expect(guide.isModulePaused("world_intro")).toBe(true);
    expect(guide.isModulePaused("dialogue_choice")).toBe(false);
    expect(guide.activeModuleId).toBe("dialogue_choice");

    // Assessment pause blocks EVERYTHING including dialogue_choice
    guide.setPaused("assessment", true);
    expect(guide.activeDisplay).toBeNull();
    guide.setPaused("assessment", false);
    guide.setPaused("dialogue", false);
    rDlg.unregister();
    expect(guide.activeModuleId).toBe("world_intro");

    // Moving + interacting auto-completes world_intro after ~900ms and promotes hud_tracker
    guide.markWorldMoved();
    expect(guide.activeModuleId).toBe("world_intro");
    guide.markWorldInteracted();
    vi.advanceTimersByTime(650);
    expect(guide.activeModuleId).toBe("world_intro");
    vi.advanceTimersByTime(300);
    expect(prefs.tutorialVersions.world_intro).toBe(1);
    expect(guide.activeModuleId).toBe("hud_tracker");

    r1.unregister();
    r2.unregister();
    r3.unregister();
    expect(guide.activeDisplay).toBeNull();
  });

  it("supports mute, single reset, resetAll, and forced replay", async () => {
    const guide = useTutorialGuide();
    const prefs = useStudentPreferences();

    guide.completeModule("reading");
    guide.completeModule("coding");
    expect(prefs.tutorialVersions).toEqual({ reading: 1, coding: 1 });

    await guide.resetModule("reading");
    expect(prefs.tutorialVersions).toEqual({ coding: 1 });
    expect(guide.getModuleStatus("reading").seen).toBe(false);
    expect(guide.getModuleStatus("coding").seen).toBe(true);

    guide.skipAllTutorials();
    expect(prefs.tutorialsMuted).toBe(true);
    expect(guide.shouldShowModule("reading")).toBe(false);

    guide.requestReplay("world_welcome");
    const reg = guide.registerCandidate("world_welcome");
    expect(guide.activeModuleId).toBe("world_welcome");
    expect(guide.activeDisplay?.isReplay).toBe(true);
    guide.completeModule("world_welcome");
    expect(guide.forcedModuleId).toBeNull();
    reg.unregister();

    await guide.resetAll();
    expect(prefs.tutorialVersions).toEqual({});
    expect(prefs.tutorialsMuted).toBe(false);
    expect(guide.shouldShowModule("reading")).toBe(true);
  });

  it("renders floating TutorialSpotlight with zero skip/mute buttons, dynamic keybindings, and non-intercepting target click", async () => {
    const prefs = useStudentPreferences();
    prefs.updateKeybindings({
      schema: 1,
      bindings: { interact: { primary: "KeyF", secondary: null } },
      pace_mode: "hold",
    });

    const target = document.createElement("button");
    target.setAttribute("data-tutorial-target", "coding-actions");
    mockRect(target);
    let realClickCount = 0;
    target.addEventListener("click", () => {
      realClickCount += 1;
    });
    document.body.appendChild(target);

    const codingWrapper = mount(TutorialSpotlight, {
      props: {
        moduleId: "coding",
        target: '[data-tutorial-target="coding-actions"]',
        placement: "bottom",
        actionLabel: "下一步",
        completeOnTargetClick: true,
      },
      attachTo: document.body,
    });
    await nextTick();

    const popover = document.body.querySelector(".tutorial-spotlight-popover");
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain("运行公开样例");
    expect(popover?.textContent).toContain("提交代码");
    expect(popover?.textContent).not.toContain("不再提示");
    expect(popover?.textContent).not.toContain("跳过引导");
    expect(document.body.querySelectorAll(".tutorial-spotlight-actions button")).toHaveLength(1);
    expect(document.body.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("下一步");

    // Clicking the real target executes its handler AND completes the tutorial
    target.click();
    await nextTick();
    expect(realClickCount).toBe(1);
    expect(prefs.tutorialVersions.coding).toBe(1);
    expect(document.body.querySelector(".tutorial-spotlight-popover")).toBeNull();
    codingWrapper.unmount();

    // Dynamic keybinding placeholder check with world_intro
    const introWrapper = mount(TutorialSpotlight, {
      props: {
        moduleId: "world_intro",
        target: '[data-tutorial-target="coding-actions"]',
      },
      attachTo: document.body,
    });
    await nextTick();
    const introPopover = document.body.querySelector(".tutorial-spotlight-popover");
    expect(introPopover?.textContent).toContain("靠近小镇人物按 F 就能打招呼或交谈");
    introWrapper.unmount();
  });

  it("chains world_welcome (dynamic course name) -> world_intro -> hud_tracker -> hud_journal_entry with zero skip buttons", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.classes = [
      { id: 2, name: "入门一班", course_name: "Python 程序设计", teacher_id: 1 },
    ];
    session.world = {
      current_chapter_id: 1,
      default_role: null,
      player: { map_key: "town_hub", tile_x: 10, tile_y: 10, direction: "down" },
      npcs: [],
      flags: [],
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
    };
    session.taskChapters = [
      makeTaskChapter({
        id: 1,
        title: "第一章",
        order_index: 1,
        tasks: [makeChapterTask({ id: "read-1", kind: "reading", material_id: 10, title: "初识 Python" })],
      }),
    ];

    const hud = mount(GameHUD, { attachTo: document.body });
    const overlay = mount(TutorialOverlay, {
      props: { worldIdle: true, hudTrackerEligible: false },
      attachTo: document.body,
    });
    await nextTick();

    // 1. world_welcome with dynamic course name & only one button "开始探索"
    const welcomeCard = overlay.get('[data-tutorial-module="world_welcome"]');
    expect(welcomeCard.text()).toContain("欢迎来到青松学镇！接下来我们会带你一起学习《Python 程序设计》。");
    expect(welcomeCard.text()).not.toContain("不再提示");
    expect(welcomeCard.text()).not.toContain("跳过引导");
    expect(welcomeCard.findAll("button").map((b) => b.text().trim())).toEqual(["开始探索"]);

    // Click 开始探索 -> seamlessly transitions to world_intro
    await welcomeCard.get("button").trigger("click");
    await nextTick();
    expect(prefs.tutorialVersions.world_welcome).toBe(1);

    // 2. world_intro card has NO 跳过引导 button
    const introCard = overlay.get('[data-tutorial-module="world_intro"]');
    expect(introCard.text()).not.toContain("跳过引导");
    expect(introCard.text()).not.toContain("不再提示");
    expect(introCard.findAll("button").map((b) => b.text().trim())).toEqual(["知道了"]);

    await introCard.get("button").trigger("click");
    await overlay.setProps({ hudTrackerEligible: true });
    await nextTick();
    expect(prefs.tutorialVersions.world_intro).toBe(1);

    // 3. hud_tracker spotlight appears with 下一步 button
    const trackerBubble = document.body.querySelector('[data-tutorial-module="hud_tracker"]');
    expect(trackerBubble).not.toBeNull();
    expect(trackerBubble?.textContent).toContain("左上角是本章任务指引");
    expect(trackerBubble?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("下一步");

    (trackerBubble?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
    await nextTick();
    expect(prefs.tutorialVersions.hud_tracker).toBe(1);

    // 4. hud_journal_entry spotlight appears pointing at dock journal button; clicking real dock button completes it and opens journal
    const dockBubble = document.body.querySelector('[data-tutorial-module="hud_journal_entry"]');
    expect(dockBubble).not.toBeNull();
    expect(dockBubble?.textContent).toContain("任务日志");
    expect(dockBubble?.textContent).toContain("J");

    await hud.get('[data-tutorial-target="hud-dock-journal"]').trigger("click");
    await nextTick();
    expect(prefs.tutorialVersions.hud_journal_entry).toBe(1);
    expect(session.workspace).toEqual({ kind: "journal" });

    overlay.unmount();
    hud.unmount();
  });

  it("falls back cleanly when classroom has no course_name and chains coding -> coding_fill in PracticeWorkspace", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.classes = [{ id: 2, name: "入门一班", course_name: null, teacher_id: 1 }];

    const overlay = mount(TutorialOverlay, {
      props: { worldIdle: true, hudTrackerEligible: false },
      attachTo: document.body,
    });
    await nextTick();
    expect(overlay.get('[data-tutorial-module="world_welcome"]').text()).toContain(
      "欢迎来到青松学镇！接下来我们会带你一起开启这门 Python 课程的学习。",
    );
    overlay.unmount();

    // Verify PracticeWorkspace chains coding (下一步) -> coding_fill on a fill_code question
    const fillStarter = [
      "n = int(input())",
      "# === 填空区 1 开始 ===",
      "pass",
      "# === 填空区 1 结束 ===",
      "print(n)",
    ].join("\n");
    vi.spyOn(session, "activity").mockResolvedValue({
      id: "act-code-fill",
      chapter_id: 1,
      title: "编程填空实战",
      kind: "practice",
      npc_key: "coach",
      role: null,
      assistant_allowed: false,
      questions: [
        {
          id: "q-fill-1",
          kind: "python",
          title: "补全输出",
          prompt: "补全程序",
          options: [],
          samples: [{ input: "3\n", output: "3\n" }],
          starter_code: fillStarter,
          source: { coding_type: "fill_code" },
        },
      ],
    } as never);
    const practiceWrapper = mount(PracticeWorkspace, {
      props: { activityId: "act-code-fill" },
      attachTo: document.body,
      global: { stubs: { AssistantPanel: true, CodeEditor: true } },
    });
    await flushPromises();
    await nextTick();

    const codingBubble = document.body.querySelector('[data-tutorial-module="coding"]');
    expect(codingBubble).not.toBeNull();
    expect(codingBubble?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe(
      "下一步",
    );

    (codingBubble?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
    await flushPromises();
    await nextTick();
    expect(prefs.tutorialVersions.coding).toBe(1);

    const fillBubble = document.body.querySelector('[data-tutorial-module="coding_fill"]');
    expect(fillBubble).not.toBeNull();
    expect(fillBubble?.textContent).toContain("这是程序填空题");
    expect(fillBubble?.textContent).toContain("查看完整代码");
    expect(fillBubble?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe(
      "知道了",
    );
    practiceWrapper.unmount();
  });

  it("chains journal -> journal_guide and completes journal_guide when clicking 自动带路 directly", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.taskChapters = [
      makeTaskChapter({
        id: 1,
        title: "第一章",
        order_index: 1,
        tasks: [
          makeChapterTask({
            id: "r1",
            kind: "reading",
            material_id: 10,
            title: "初识 Python",
            stars: 0,
            max_stars: 3,
          }),
        ],
      }),
    ];

    const journal = mount(QuestJournal, { attachTo: document.body });
    await nextTick();

    const step1 = document.body.querySelector('[data-tutorial-module="journal"]');
    expect(step1).not.toBeNull();
    expect(step1?.textContent).toContain("每一章都包含课件阅读");
    expect(step1?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe("下一步");

    (step1?.querySelector(".tutorial-spotlight-dismiss") as HTMLButtonElement).click();
    await nextTick();
    expect(prefs.tutorialVersions.journal).toBe(1);

    const step2 = document.body.querySelector('[data-tutorial-module="journal_guide"]');
    expect(step2).not.toBeNull();
    expect(step2?.textContent).toContain("自动带路");

    await journal.get('[data-tutorial-target="journal-guide-btn"]').trigger("click");
    await nextTick();
    expect(prefs.tutorialVersions.journal_guide).toBe(1);
    expect(session.navigationTarget).toEqual({ target: "librarian", chapterId: 1 });
    journal.unmount();
  });

  it("shows dialogue_choice during dialogue pause and completes without blocking choice click", async () => {
    const guide = useTutorialGuide();
    const prefs = useStudentPreferences();
    useUiPreferences().reduceMotion = true;
    guide.setPaused("dialogue", true);

    const wrapper = mount(DialogueLayer, {
      props: {
        line: {
          id: "dlg-1",
          speaker: "图书管理员",
          text: "欢迎来到图书馆！",
          choices: [
            { id: "open", label: "查看学习资料" },
            { id: "chat", label: "闲聊几句" },
          ],
        },
      },
      attachTo: document.body,
    });
    await nextTick();

    const bubble = document.body.querySelector('[data-tutorial-module="dialogue_choice"]');
    expect(bubble).not.toBeNull();
    expect(bubble?.textContent).toContain("点击第一个选项");

    await wrapper.get('[data-tutorial-target="dialogue-first-choice"]').trigger("click");
    await nextTick();
    expect(prefs.tutorialVersions.dialogue_choice).toBe(1);
    expect(wrapper.emitted("advance")).toEqual([["open"]]);
    wrapper.unmount();
  });

  it("does not point the learning tutorial at a creation invitation or the leave option", async () => {
    useUiPreferences().reduceMotion = true;
    const wrapper = mount(DialogueLayer, {
      props: { line: {
        id: "settled", text: "这一轮答完了。", choices: [{ id: "create", label: "给同学出题" }],
      } },
      attachTo: document.body,
    });
    await nextTick();
    expect(wrapper.findAll(".dialogue-response")).toHaveLength(2);
    expect(wrapper.find("[data-tutorial-target]").exists()).toBe(false);
    expect(document.querySelector('[data-tutorial-module="dialogue_choice"]')).toBeNull();
    wrapper.unmount();
  });

  it("shows library_pick on the first material card and completes when opening it", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 1, name: "学生", student_id: "01", role: "student" };
    session.classroomId = 2;
    session.world = {
      default_role: null,
      player: { map_key: "town_hub", tile_x: 1, tile_y: 1, direction: "down" },
      npcs: [],
      flags: [],
      unlocked_chapter_ids: [1],
      chapters: [{ id: 1, order_index: 1, title: "第一章", available: true }],
    };
    vi.spyOn(api, "get").mockResolvedValue([
      { id: 101, chapter_id: 1, title: "变量与类型", kind: "pdf", status: "ready", pages: [] },
    ] as never);

    const wrapper = mount(LibraryWorkspace, { attachTo: document.body });
    await flushPromises();
    await nextTick();

    const bubble = document.body.querySelector('[data-tutorial-module="library_pick"]');
    expect(bubble).not.toBeNull();
    expect(bubble?.textContent).toContain("点选一份课件资料");

    await wrapper.get('[data-tutorial-target="library-first-material"]').trigger("click");
    await nextTick();
    expect(prefs.tutorialVersions.library_pick).toBe(1);
    expect(session.workspace).toEqual({ kind: "material", material_id: 101, chapter_id: 1 });
    wrapper.unmount();
  });

  it("anchors reading-goal-card on ChapterGoals card body (not tab), coding-first-slot on first fill slot, and goal_done_* on return-to-town button", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    const guide = useTutorialGuide();
    session.user = { id: 1, name: "学生", student_id: "01", role: "student" };
    session.classroomId = 2;
    session.taskChapters = [
      makeTaskChapter({
        id: 1,
        title: "第一章",
        order_index: 1,
        tasks: [
          makeChapterTask({
            id: "reading:1:101",
            kind: "reading",
            material_id: 101,
            title: "Python 导论",
            completed: true,
            stars: 1,
          }),
          makeChapterTask({
            id: "boss:1:exam-1",
            kind: "assessment",
            activity_id: "exam-1",
            title: "第一章测验",
            completed: true,
          }),
        ],
      }),
    ];

    // ChapterGoals places reading-goal-card on the goal card itself
    const goalsWrapper = mount(ChapterGoals, {
      props: { chapterId: 1, current: "reading:1:101" },
      attachTo: document.body,
    });
    const goalCard = goalsWrapper.get('[data-tutorial-target="reading-goal-card"]');
    expect(goalCard.classes()).toContain("chapter-goal-current-card");
    expect(goalCard.attributes("role")).not.toBe("tab");
    goalsWrapper.unmount();

    // FillCodeWorkbench places coding-first-slot ONLY on the first slot
    const twoSlotStarter = [
      "def calc(n):",
      "    # === 填空区 1 开始 ===",
      "    pass",
      "    # === 填空区 1 结束 ===",
      "    # === 填空区 2 开始 ===",
      "    pass",
      "    # === 填空区 2 结束 ===",
      "    return n",
    ].join("\n");
    const fillWrapper = mount(FillCodeWorkbench, {
      props: { starterCode: twoSlotStarter, modelValue: twoSlotStarter },
      attachTo: document.body,
    });
    await flushPromises();
    const firstSlots = fillWrapper.findAll('[data-tutorial-target="coding-first-slot"]');
    expect(firstSlots).toHaveLength(1);
    expect(firstSlots[0]!.classes()).toContain("fill-slot-card");
    fillWrapper.unmount();

    // OverlayHost shows goal_done_reading when completed reading workspace opens and completes on button click
    session.open({ kind: "material", material_id: 101, chapter_id: 1 });
    const host = mount(OverlayHost, {
      attachTo: document.body,
      global: { stubs: { LessonWorkspace: true, PracticeWorkspace: true } },
    });
    await flushPromises();
    await nextTick();
    expect(host.get(".return-to-town").attributes("data-tutorial-target")).toBe("goal-completed-btn");
    const doneReadingBubble = document.body.querySelector('[data-tutorial-module="goal_done_reading"]');
    expect(doneReadingBubble).not.toBeNull();
    expect(doneReadingBubble?.textContent).toContain("本节阅读目标已完成");

    await host.get(".return-to-town").trigger("click");
    await nextTick();
    expect(prefs.tutorialVersions.goal_done_reading).toBe(1);
    expect(host.emitted("close")).toHaveLength(1);

    // Assessment pause suppresses goal_done_assessment until exam is completed
    session.open({ kind: "practice", activity_id: "exam-1" });
    guide.setPaused("assessment", true);
    await nextTick();
    expect(document.body.querySelector('[data-tutorial-module="goal_done_assessment"]')).toBeNull();

    guide.setPaused("assessment", false);
    await nextTick();
    const doneAssessBubble = document.body.querySelector('[data-tutorial-module="goal_done_assessment"]');
    expect(doneAssessBubble).not.toBeNull();
    expect(doneAssessBubble?.textContent).toContain("本章测验已完成");
    host.unmount();
  });

  it("manages tutorial mute and reset all in ControlsSettingsTab without per-scene list", async () => {
    const prefs = useStudentPreferences();
    const guide = useTutorialGuide();
    guide.completeModule("world_welcome");
    guide.completeModule("journal");

    const wrapper = mount(ControlsSettingsTab, { attachTo: document.body });
    expect(wrapper.find(".tutorial-modules-details").exists()).toBe(false);
    expect(wrapper.find(".tutorial-modules-list").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("按场景管理与重看");
    expect(wrapper.text()).not.toContain("重看单个场景");

    await wrapper.get("#settings-tutorials-muted").setValue(true);
    await flushPromises();
    expect(prefs.tutorialsMuted).toBe(true);
    expect(wrapper.get(".tutorial-settings-status").text()).toContain("已关闭后续新手引导提示");

    await wrapper.get("#settings-tutorials-muted").setValue(false);
    await flushPromises();
    expect(prefs.tutorialsMuted).toBe(false);
    expect(wrapper.get(".tutorial-settings-status").text()).toContain("已重新开启新手引导提示");

    await wrapper.get("#settings-tutorials-muted").setValue(true);
    await flushPromises();
    expect(prefs.tutorialsMuted).toBe(true);

    await wrapper.get(".tutorial-reset-all-btn").trigger("click");
    await flushPromises();
    expect(prefs.tutorialVersions).toEqual({});
    expect(prefs.tutorialsMuted).toBe(false);
    expect(wrapper.get(".tutorial-settings-status").text()).toContain("已重置全部引导");

    wrapper.unmount();
  });

  it("shows hud_pinecone_intro pointing at the HUD pinecone pill when first earning pinecones in town and completes on click", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    const guide = useTutorialGuide();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.world = {
      current_chapter_id: 1,
      default_role: null,
      player: { map_key: "town_hub", tile_x: 10, tile_y: 10, direction: "down" },
      npcs: [],
      flags: [],
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
      wallet: { balance: 0, total_earned: 0, total_spent: 0 },
      market: { unlocked: false, enabled: false },
    };
    guide.completeModule("world_welcome");
    guide.completeModule("world_intro");
    guide.completeModule("hud_tracker");
    guide.completeModule("hud_journal_entry");

    const hud = mount(GameHUD, { attachTo: document.body });
    const overlay = mount(TutorialOverlay, {
      props: { worldIdle: true, hudTrackerEligible: true },
      attachTo: document.body,
    });
    try {
      await nextTick();
      expect(hud.find('[data-tutorial-target="hud-pinecone"]').exists()).toBe(false);
      expect(document.body.querySelector('[data-tutorial-module="hud_pinecone_intro"]')).toBeNull();

      // First star awards 20 pinecones
      session.world.wallet = { balance: 20, total_earned: 20, total_spent: 0 };
      await flushPromises();
      await nextTick();

      const pill = hud.get('[data-tutorial-target="hud-pinecone"]');
      expect(pill.classes()).toContain("hud-pinecone-pill");
      expect(pill.classes()).toContain("is-tutorial-focus");

      const bubble = document.body.querySelector('[data-tutorial-module="hud_pinecone_intro"]');
      expect(bubble).not.toBeNull();
      expect(bubble?.textContent).toContain("松果余额");
      expect(bubble?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe(
        "知道了",
      );

      await pill.trigger("click");
      await nextTick();
      expect(prefs.tutorialVersions.hud_pinecone_intro).toBe(1);
      expect(document.body.querySelector('[data-tutorial-module="hud_pinecone_intro"]')).toBeNull();
      expect(pill.classes()).not.toContain("is-tutorial-focus");
      expect(pill.classes()).toContain("is-open");
    } finally {
      overlay.unmount();
      hud.unmount();
    }
  });

  it("shows market_welcome on first visit to market_hub without triggering town onboarding modules", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.world = {
      current_chapter_id: null,
      default_role: null,
      player: { map_key: "market_hub", tile_x: 24, tile_y: 32, direction: "up" },
      npcs: [],
      flags: [],
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
      wallet: { balance: 120, total_earned: 120, total_spent: 0 },
      market: { unlocked: true, enabled: true, in_market: true },
    };

    const hud = mount(GameHUD, { attachTo: document.body });
    const overlay = mount(TutorialOverlay, {
      props: { worldIdle: true, hudTrackerEligible: true },
      attachTo: document.body,
    });
    try {
      await nextTick();

      const welcomeCard = overlay.get('[data-tutorial-module="market_welcome"]');
      expect(welcomeCard.text()).toContain("欢迎来到松荫集");
      expect(welcomeCard.text()).toContain(TUTORIAL_MODULE_MAP.market_welcome.body);
      expect(welcomeCard.findAll("button").map((b) => b.text().trim())).toEqual([
        "开始逛松荫集",
      ]);

      expect(overlay.find('[data-tutorial-module="world_welcome"]').exists()).toBe(false);
      expect(overlay.find('[data-tutorial-module="world_intro"]').exists()).toBe(false);
      expect(document.body.querySelector('[data-tutorial-module="hud_tracker"]')).toBeNull();
      expect(document.body.querySelector('[data-tutorial-module="hud_journal_entry"]')).toBeNull();
      expect(document.body.querySelector('[data-tutorial-module="hud_pinecone_intro"]')).toBeNull();

      await welcomeCard.get("button").trigger("click");
      await nextTick();
      expect(prefs.tutorialVersions.market_welcome).toBe(1);
      expect(overlay.find('[data-tutorial-module="market_welcome"]').exists()).toBe(false);
      expect(overlay.find('[data-tutorial-module="world_welcome"]').exists()).toBe(false);
      expect(overlay.find('[data-tutorial-module="world_intro"]').exists()).toBe(false);
      expect(document.body.querySelector('[data-tutorial-module="hud_tracker"]')).toBeNull();
      expect(document.body.querySelector('[data-tutorial-module="hud_pinecone_intro"]')).toBeNull();
      session.world!.player.map_key = "town_hub";
      session.world!.wallet = { balance: 0, total_spent: 120, total_earned: 120 };
      await nextTick();
      expect(overlay.find('[data-tutorial-module="world_welcome"]').exists()).toBe(true);
      useTutorialGuide().completeModule("world_welcome");
      useTutorialGuide().completeModule("world_intro");
      await flushPromises();
      expect(hud.get('[data-tutorial-target="hud-pinecone"]').text()).toContain("0");
      expect(document.body.querySelector('[data-tutorial-module="hud_pinecone_intro"]')).not.toBeNull();
    } finally {
      overlay.unmount();
      hud.unmount();
    }
  });

  it("chains market_welcome -> market_cottage_entry pointing at 装修小屋 in market_cottage", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.world = {
      current_chapter_id: null,
      default_role: null,
      player: { map_key: "market_cottage", tile_x: 9, tile_y: 10, direction: "up" },
      npcs: [],
      flags: [],
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
      wallet: { balance: 120, total_earned: 120, total_spent: 0 },
      market: { unlocked: true, enabled: true, in_market: true },
    };

    const hud = mount(GameHUD, { attachTo: document.body });
    const overlay = mount(TutorialOverlay, {
      props: { worldIdle: true, hudTrackerEligible: false },
      attachTo: document.body,
    });
    try {
      await nextTick();

      // Priority 65 (market_welcome) runs before priority 62 (market_cottage_entry)
      const welcomeCard = overlay.get('[data-tutorial-module="market_welcome"]');
      expect(
        document.body.querySelector('[data-tutorial-module="market_cottage_entry"]'),
      ).toBeNull();

      await welcomeCard.get("button").trigger("click");
      await flushPromises();
      await nextTick();
      expect(prefs.tutorialVersions.market_welcome).toBe(1);

      const decorBtn = hud.get('[data-tutorial-target="hud-cottage-decor"]');
      expect(decorBtn.classes()).toContain("hud-cottage-decor-btn");
      expect(decorBtn.classes()).toContain("is-tutorial-focus");

      const cottageBubble = document.body.querySelector(
        '[data-tutorial-module="market_cottage_entry"]',
      );
      expect(cottageBubble).not.toBeNull();
      expect(cottageBubble?.textContent).toContain("装修小屋");
      expect(cottageBubble?.querySelector(".tutorial-spotlight-dismiss")?.textContent?.trim()).toBe(
        "知道了",
      );

      await decorBtn.trigger("click");
      await nextTick();
      expect(prefs.tutorialVersions.market_cottage_entry).toBe(1);
      expect(session.workspace).toEqual({ kind: "marketCottage" });
      expect(
        document.body.querySelector('[data-tutorial-module="market_cottage_entry"]'),
      ).toBeNull();
    } finally {
      overlay.unmount();
      hud.unmount();
    }
  });

  it("offers creation on a newly settled professor visit, never on a pause or a list-only return", async () => {
    const session = useSession();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.world = {
      current_chapter_id: 1, default_role: null, npcs: [], flags: [],
      player: { map_key: "town_hub", tile_x: 10, tile_y: 10, direction: "down" },
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
    };
    const objective = makeChapterTask({
      id: "a", activity_id: "a", kind: "objective", title: "计算工具", completed: true, stars: 1,
      round_summary: {
        round_id: "r2", round_no: 2, status: "in_progress", correct_count: 1, total_count: 2,
        wrong_count: 0, can_weak_recovery: false, repairable_count: 0,
      },
    });
    const chapter = makeTaskChapter({
      id: 1, title: "第一章", order_index: 1, threshold_stars: 3, tasks: [objective],
    });
    vi.spyOn(api, "get").mockImplementation(async (path) =>
      (path === "/chapter-tasks?classroom_id=2" ? { chapters: [chapter] } : {}) as never,
    );
    const canvas = defineComponent({ name: "WorldCanvas", emits: ["ready", "interact"], template: "<div />" });
    const wrapper = shallowMount(WorldPage, {
      global: { provide: { [routerKey as symbol]: {} }, stubs: { WorldCanvas: canvas } },
    });
    const talk = async () => {
      wrapper.getComponent(canvas).vm.$emit("interact", "professor", "npc");
      await flushPromises();
    };
    const dialogue = () => wrapper.getComponent(DialogueLayer);
    const options = () => dialogue().props("line").choices?.map((choice) => choice.id);
    const leave = async () => {
      wrapper.getComponent(OverlayHost).vm.$emit("close");
      await flushPromises();
    };
    try {
      await flushPromises();
      wrapper.getComponent(canvas).vm.$emit("ready", { x: 0, y: 0, zoom: 1 });
      await nextTick();
      wrapper.getComponent({ name: "ArrivalWelcome" }).vm.$emit("enter-direct");
      await nextTick();
      await talk();
      expect(options()).toEqual(["open", "arena", "chat"]);
      dialogue().vm.$emit("advance", "chat");
      await nextTick();
      expect(options()).not.toContain("create");
      dialogue().vm.$emit("advance", "open");
      session.open({ kind: "practice", activity_id: "a" });
      await nextTick();
      await leave();
      expect(options()).toEqual([]);

      dialogue().vm.$emit("close");
      await talk();
      dialogue().vm.$emit("advance", "open");
      session.open({ kind: "practice", activity_id: "a" });
      await nextTick();
      objective.round_summary!.status = "completed";
      await leave();
      expect(options()).toEqual(["create"]);
      expect(dialogue().props("line").text).toContain("这一轮答完了");

      dialogue().vm.$emit("close");
      await talk();
      expect(options()).toContain("create");
      dialogue().vm.$emit("advance", "open");
      await nextTick();
      await leave();
      expect(options()).toEqual([]);
    } finally {
      wrapper.unmount();
      endArrival();
    }
  });

  it("updates wallet via session.refreshTasks() on WorldPage closeWorkspace and returns to idle cleanly", async () => {
    const session = useSession();
    session.user = { id: 7, name: "小林", student_id: "0001", role: "student" };
    session.classroomId = 2;
    session.world = {
      current_chapter_id: 1,
      default_role: null,
      player: { map_key: "town_hub", tile_x: 10, tile_y: 10, direction: "down" },
      npcs: [],
      flags: [],
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
      wallet: { balance: 0, total_earned: 0, total_spent: 0 },
      market: { unlocked: false, enabled: false },
    };
    session.open({ kind: "material", material_id: 101, chapter_id: 1 });

    let tasksCallCount = 0;
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/chapter-tasks?classroom_id=2") {
        tasksCallCount += 1;
        return {
          chapters: [
            makeTaskChapter({
              id: 1,
              title: "第一章",
              order_index: 1,
              earned_stars: tasksCallCount > 1 ? 1 : 0,
              tasks: [
                makeChapterTask({
                  id: "reading:1:101",
                  kind: "reading",
                  material_id: 101,
                  title: "初识 Python",
                  completed: tasksCallCount > 1,
                  stars: tasksCallCount > 1 ? 1 : 0,
                }),
              ],
            }),
          ],
          wallet:
            tasksCallCount > 1
              ? { balance: 20, total_earned: 20, total_spent: 0 }
              : { balance: 0, total_earned: 0, total_spent: 0 },
        } as never;
      }
      return {} as never;
    });

    const canvasStub = defineComponent({
      name: "WorldCanvas",
      emits: ["ready"],
      template: "<div />",
    });
    const wrapper = shallowMount(WorldPage, {
      global: {
        provide: { [routerKey as symbol]: {} },
        stubs: { WorldCanvas: canvasStub },
      },
    });
    try {
      await flushPromises();
      wrapper.getComponent(canvasStub).vm.$emit("ready", { x: 0, y: 0, zoom: 1 });
      await nextTick();
      wrapper.getComponent({ name: "ArrivalWelcome" }).vm.$emit("enter-direct");
      await nextTick();

      expect(session.world?.wallet?.balance).toBe(0);
      expect(wrapper.getComponent(TutorialOverlay).props("worldIdle")).toBe(false);

      wrapper.getComponent({ name: "OverlayHost" }).vm.$emit("close");
      await flushPromises();
      await nextTick();

      expect(session.workspace).toBeNull();
      expect(session.world?.wallet).toEqual({
        balance: 20,
        total_earned: 20,
        total_spent: 0,
      });
      expect(wrapper.getComponent(TutorialOverlay).props("worldIdle")).toBe(true);
    } finally {
      wrapper.unmount();
      endArrival();
    }
  });

  it("removes keycap badges from HUD dock buttons while preserving shortcut titles, tutorial target, and settings unread dot", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = {
      id: 7,
      name: "小林",
      student_id: "0001",
      role: "student",
    };
    session.world = {
      current_chapter_id: 1,
      default_role: null,
      player: { map_key: "town_hub", tile_x: 10, tile_y: 10, direction: "down" },
      npcs: [],
      flags: [],
      chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
    };

    const hud = mount(GameHUD, { attachTo: document.body });
    const dock = hud.get(".hud-dock");
    expect(dock.findAll(".hud-dock-keycap")).toHaveLength(0);
    expect(dock.findAll("kbd")).toHaveLength(0);
    const buttons = dock.findAll("button");
    expect(buttons[0]!.attributes("data-tutorial-target")).toBe("hud-dock-journal");
    expect(buttons[0]!.attributes("title")).toBe("任务日志（J）");
    const settingsBtn = buttons.at(-1)!;
    expect(settingsBtn.attributes("aria-label")).toBe("打开设置");
    expect(settingsBtn.attributes("aria-describedby")).toBe("hud-settings-unread-desc");
    expect(settingsBtn.attributes("title")).toBe("设置 · 有新版本记录（Esc）");
    expect(dock.find(".hud-unread-dot").exists()).toBe(true);

    prefs.markReleaseSeen(LATEST_RELEASE_SEQ);
    await nextTick();
    expect(settingsBtn.attributes("aria-label")).toBe("打开设置");
    expect(settingsBtn.attributes("aria-describedby")).toBeUndefined();
    expect(settingsBtn.attributes("title")).toBe("设置（Esc）");
    expect(dock.find(".hud-unread-dot").exists()).toBe(false);
    hud.unmount();
  });

  it("resets all tutorials in one atomic PATCH and never leaks onto a newly logged-in account", async () => {
    let resolvePatch!: (v: unknown) => void;
    const reqSpy = vi
      .spyOn(api, "request")
      .mockImplementationOnce(() => new Promise((r) => { resolvePatch = r; }));
    const prefs = useStudentPreferences();
    const guide = useTutorialGuide();
    prefs.userId = 101;
    prefs.loaded = true;
    prefs.tutorialVersions = { world_welcome: 1 };
    prefs.tutorialsMuted = true;

    const resetPromise = guide.resetAll();
    expect(reqSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(reqSpy.mock.calls[0]![1]?.body));
    expect(body.tutorial_versions_reset).toBe("all");
    expect(body.tutorials_muted).toBe(false);

    // Account A logs out and Account B logs in with tutorials muted before A's PATCH finishes.
    prefs.resetForLogout();
    prefs.userId = 202;
    prefs.loaded = true;
    prefs.tutorialsMuted = true;

    resolvePatch({
      keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 0,
      revision: 2,
    });
    await resetPromise;
    await flushPromises();

    // Must NOT issue a second PATCH under Account B or mutate Account B's muted flag.
    expect(reqSpy).toHaveBeenCalledTimes(1);
    expect(prefs.userId).toBe(202);
    expect(prefs.tutorialsMuted).toBe(true);
  });

  it("shows completion copy without false next-chapter unlock on the final chapter and teleports spotlight into workspace modal", async () => {
    const guide = useTutorialGuide();
    guide.triggerChapterClear({ chapterTitle: "终章", hasNextChapter: false });
    const stamp = mount(ChapterClearStamp, { props: { worldIdle: true }, attachTo: document.body });
    await nextTick();
    expect(stamp.text()).toContain("「终章」已通关");
    expect(stamp.text()).not.toContain("下一章已解锁");
    stamp.unmount();

    const modal = document.createElement("section");
    modal.className = "workspace-shell";
    modal.setAttribute("aria-modal", "true");
    const portal = document.createElement("div");
    portal.setAttribute("data-tutorial-portal", "");
    const target = document.createElement("button");
    target.setAttribute("data-tutorial-target", "library-first-material");
    mockRect(target);
    modal.appendChild(target);
    modal.appendChild(portal);
    document.body.appendChild(modal);

    const spot = mount(TutorialSpotlight, {
      props: {
        moduleId: "library_pick",
        target: '[data-tutorial-target="library-first-material"]',
        active: true,
      },
      attachTo: modal,
    });
    await flushPromises();
    await nextTick();
    expect(portal.querySelector(".tutorial-spotlight-popover")).not.toBeNull();
    spot.unmount();

    // A bare container without an explicit [data-tutorial-portal] safely falls back to document.body.
    portal.remove();
    const fallbackSpot = mount(TutorialSpotlight, {
      props: {
        moduleId: "library_pick",
        target: '[data-tutorial-target="library-first-material"]',
        active: true,
      },
      attachTo: modal,
    });
    await flushPromises();
    await nextTick();
    expect(modal.querySelector(".tutorial-spotlight-popover")).toBeNull();
    expect(document.body.querySelector(".tutorial-spotlight-popover")).not.toBeNull();
    fallbackSpot.unmount();
    modal.remove();
  });

  it("switches from LibraryWorkspace to LessonWorkspace inside real OverlayHost without NotFoundError whether library_pick is active or dismissed first", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 1, name: "测试同学", student_id: "20260001", role: "student" };
    session.classroomId = 2;
    session.world = {
      default_role: null,
      player: { map_key: "town_hub", tile_x: 1, tile_y: 1, direction: "down" },
      npcs: [],
      flags: [],
      unlocked_chapter_ids: [1],
      chapters: [{ id: 1, order_index: 1, title: "第 1 章", available: true }],
    };
    session.taskChapters = [
      makeTaskChapter({
        id: 1,
        order_index: 1,
        title: "第 1 章",
        tasks: [
          makeChapterTask({
            id: "reading:1:101",
            kind: "reading",
            material_id: 101,
            title: "Python 起步",
            completed: true,
            stars: 3,
            max_stars: 3,
          }),
        ],
      }),
    ];
    prefs.userId = 1;
    prefs.loaded = true;
    prefs.tutorialVersions = {};

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/library")) {
        return [
          {
            id: 101,
            chapter_id: 1,
            title: "Python 起步",
            kind: "pdf",
            status: "ready",
            pages: [],
          },
          {
            id: 102,
            chapter_id: 1,
            title: "变量与类型",
            kind: "pdf",
            status: "ready",
            pages: [],
          },
        ] as never;
      }
      if (path.startsWith("/chapter-tasks")) {
        return { chapters: session.taskChapters } as never;
      }
      return {} as never;
    });

    const vueErrors: unknown[] = [];
    session.open({ kind: "library", scope: "chapter", chapter_id: 1 });
    const host = mount(OverlayHost, {
      attachTo: document.body,
      global: {
        config: {
          errorHandler: (err) => {
            vueErrors.push(err);
          },
        },
      },
    });

    try {
      await flushPromises();
      await nextTick();

      const shell = host.get(".workspace-shell").element as HTMLElement;
      const portal = shell.querySelector<HTMLElement>(":scope > [data-tutorial-portal]");
      expect(portal).not.toBeNull();
      expect(shell.classList.contains("workspace-compact")).toBe(true);
      expect(portal!.querySelector('[data-tutorial-module="library_pick"]')).not.toBeNull();

      // Path A: click material card directly while library_pick is active in the portal
      await host.get('[data-tutorial-target="library-first-material"]').trigger("click");
      await vi.waitFor(() => {
        expect(host.find(".stub-lesson-workspace").exists()).toBe(true);
      });
      await flushPromises();
      await nextTick();

      expect(vueErrors).toEqual([]);
      expect(shell.classList.contains("workspace-material")).toBe(true);
      expect(shell.classList.contains("workspace-compact")).toBe(false);
      expect(host.find(".stub-lesson-workspace").exists()).toBe(true);
      expect(host.get(".stub-lesson-workspace").attributes("data-material-id")).toBe("101");

      // Material A -> Material B replace inside the same OverlayHost
      session.replace({ kind: "material", material_id: 102, chapter_id: 1 });
      await flushPromises();
      await nextTick();
      expect(vueErrors).toEqual([]);
      expect(host.get(".stub-lesson-workspace").attributes("data-material-id")).toBe("102");

      // Round-trip back to LibraryWorkspace restores compact class cleanly
      await host.get(".workspace-back").trigger("click");
      await flushPromises();
      await nextTick();
      expect(vueErrors).toEqual([]);
      expect(shell.classList.contains("workspace-library")).toBe(true);
      expect(shell.classList.contains("workspace-compact")).toBe(true);

      // Path B: reset library_pick, dismiss bubble first, THEN click material card
      prefs.tutorialVersions = {};
      await flushPromises();
      await nextTick();
      expect(portal!.querySelector('[data-tutorial-module="library_pick"]')).not.toBeNull();
      const dismissBtn = portal!.querySelector<HTMLButtonElement>(".tutorial-spotlight-dismiss");
      expect(dismissBtn).not.toBeNull();
      dismissBtn!.click();
      await flushPromises();
      await nextTick();

      await host.get('[data-tutorial-target="library-first-material"]').trigger("click");
      await flushPromises();
      await nextTick();
      expect(vueErrors).toEqual([]);
      expect(shell.classList.contains("workspace-material")).toBe(true);
      expect(shell.classList.contains("workspace-compact")).toBe(false);
      expect(host.find(".stub-lesson-workspace").exists()).toBe(true);
    } finally {
      host.unmount();
    }
  });

  it("switches away from multi-spotlight QuestJournal inside real OverlayHost without NotFoundError", async () => {
    const session = useSession();
    const prefs = useStudentPreferences();
    session.user = { id: 1, name: "测试同学", student_id: "20260001", role: "student" };
    session.classroomId = 2;
    session.taskChapters = [
      makeTaskChapter({
        id: 1,
        order_index: 1,
        title: "第 1 章",
        tasks: [
          makeChapterTask({
            id: "r1",
            kind: "reading",
            material_id: 101,
            title: "Python 起步",
            stars: 0,
            max_stars: 3,
          }),
        ],
      }),
    ];
    prefs.userId = 1;
    prefs.loaded = true;
    prefs.tutorialVersions = {};

    const vueErrors: unknown[] = [];
    session.open({ kind: "journal", chapter_id: 1 });
    const host = mount(OverlayHost, {
      attachTo: document.body,
      global: {
        config: {
          errorHandler: (err) => {
            vueErrors.push(err);
          },
        },
      },
    });
    try {
      await flushPromises();
      await nextTick();
      const portal = host.get(".workspace-shell > [data-tutorial-portal]").element as HTMLElement;
      expect(portal.querySelector('[data-tutorial-module="journal"]')).not.toBeNull();

      // Dismiss first spotlight so the second QuestJournal spotlight (journal_guide) also mounts into the portal
      portal.querySelector<HTMLButtonElement>(".tutorial-spotlight-dismiss")?.click();
      await flushPromises();
      await nextTick();
      expect(portal.querySelector('[data-tutorial-module="journal_guide"]')).not.toBeNull();

      // Now switch workspace to material inside the same OverlayHost
      session.navigate({ kind: "material", material_id: 101, chapter_id: 1 });
      await flushPromises();
      await nextTick();
      expect(vueErrors).toEqual([]);
      expect(host.html()).toContain("stub-lesson-workspace");
      expect(host.get(".workspace-shell").classes()).toContain("workspace-material");
      expect(host.find(".stub-lesson-workspace").exists()).toBe(true);
    } finally {
      host.unmount();
    }
  });

  it("scopes targets and portal into LearningSplitLayout during fullscreen, hides outer topbar spotlights, and survives sidebar collapse", async () => {
    const prefs = useStudentPreferences();
    prefs.userId = 1;
    prefs.loaded = true;
    prefs.tutorialVersions = {};

    const vueErrors: unknown[] = [];
    const Harness = defineComponent({
      props: {
        fullscreen: { type: Boolean, default: true },
        collapsed: { type: Boolean, default: true },
      },
      setup(props) {
        const sidebar = createWorkspaceSidebar(() => document.body);
        sidebar.collapsed.value = props.collapsed;
        provideWorkspaceSidebar(sidebar);
        return { sidebar };
      },
      render() {
        return h("section", { class: "workspace-shell", "aria-modal": "true" }, [
          h("header", { class: "workspace-topbar" }, [
            h("button", {
              id: "outer-expand",
              "data-tutorial-target": "sidebar-expand",
            }, "外层展开"),
            h("button", {
              id: "outer-goal-done",
              "data-tutorial-target": "goal-completed-btn",
            }, "目标已完成"),
          ]),
          h(
            LearningSplitLayout,
            {
              "data-fullscreen-active": this.fullscreen ? "true" : undefined,
            },
            {
              default: () => [
                h("div", { class: "lesson-content" }, [
                  h("button", {
                    id: "inner-expand",
                    "data-tutorial-target": "sidebar-expand",
                  }, "全屏展开"),
                ]),
                h(TutorialSpotlight, {
                  moduleId: "reading",
                  target: '[data-tutorial-target="sidebar-expand"]',
                  active: true,
                }),
              ],
            },
          ),
          h(TutorialSpotlight, {
            moduleId: "goal_done_reading",
            target: '[data-tutorial-target="goal-completed-btn"]',
            active: true,
          }),
          h("div", { class: "tutorial-portal", "data-tutorial-portal": "" }),
        ]);
      },
    });

    const wrapper = mount(Harness, {
      attachTo: document.body,
      global: {
        config: {
          errorHandler: (err) => {
            vueErrors.push(err);
          },
        },
      },
    });
    try {
      mockRect(wrapper.get("#outer-expand").element as HTMLElement, {
        top: 16, left: 600, right: 700, bottom: 48, width: 100, height: 32,
      });
      mockRect(wrapper.get("#outer-goal-done").element as HTMLElement, {
        top: 16, left: 720, right: 860, bottom: 48, width: 140, height: 32,
      });
      mockRect(wrapper.get("#inner-expand").element as HTMLElement, {
        top: 24, left: 900, right: 1000, bottom: 56, width: 100, height: 32,
      });

      await flushPromises();
      await nextTick();

      const layoutPortal = wrapper.get(".learning-layout > [data-tutorial-portal]").element as HTMLElement;
      const shellPortal = wrapper.get(".workspace-shell > [data-tutorial-portal]").element as HTMLElement;
      // Fullscreen active: reading spotlight mounts inside LearningSplitLayout's dedicated portal,
      // and outer topbar goal_done_reading is suppressed until exiting fullscreen.
      expect(layoutPortal.querySelector('[data-tutorial-module="reading"]')).not.toBeNull();
      expect(shellPortal.querySelector('[data-tutorial-module="goal_done_reading"]')).toBeNull();

      // Toggling sidebar divider v-if inside LearningSplitLayout while spotlight is active throws no errors
      wrapper.vm.sidebar.collapsed.value = false;
      await flushPromises();
      await nextTick();
      expect(wrapper.find(".learning-divider").exists()).toBe(true);
      expect(vueErrors).toEqual([]);

      // Dismiss reading spotlight and exit fullscreen -> outer topbar goal_done_reading activates in shell portal
      layoutPortal.querySelector<HTMLButtonElement>(".tutorial-spotlight-dismiss")?.click();
      await wrapper.setProps({ fullscreen: false });
      await flushPromises();
      await nextTick();
      expect(shellPortal.querySelector('[data-tutorial-module="goal_done_reading"]')).not.toBeNull();
      expect(vueErrors).toEqual([]);
    } finally {
      wrapper.unmount();
    }
  });
});
