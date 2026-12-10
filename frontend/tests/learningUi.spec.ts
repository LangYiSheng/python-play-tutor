import { describe, it, expect, vi, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import LessonWorkspace from "../src/features/learning/LessonWorkspace.vue";
import PracticeWorkspace from "../src/features/practice/PracticeWorkspace.vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";
function setup(compact = false) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = {
    id: 1,
    name: "fixture",
    student_id: "124639931179929",
    role: "student" };
  session.classroomId = 2;
  session.world = {
    default_role: null,
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    chapters: [],
    flags: [] };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: compact,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn() })),
  );
  return { pinia, session };
}
function mockMaterialGet(material: Record<string, unknown> & { id: number }) {
  return vi.spyOn(api, "get").mockImplementation(async (path: string) => {
    if (path.startsWith(`/materials/${material.id}/inserted-pages`)) {
      return { material_id: material.id, knowledge_segments: [], items: [] } as never;
    }
    if (path.startsWith(`/materials/${material.id}/narrations`)) {
      return { pages: [] } as never;
    }
    if (path.startsWith("/assistant/status")) {
      return { available: true, reason: "" } as never;
    }
    return material as never;
  });
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
});
describe("learning workspace usability", () => {
  it("updates objective round progress and refreshes chapter tasks when a round settles", async () => {
    const { pinia, session } = setup();
    session.taskChapters = [
      makeTaskChapter({
        id: 179,
        title: "第一章",
        order_index: 1,
        completed: false,
        tasks: [
          makeChapterTask({
            id: "practice",
            activity_id: "practice",
            title: "练习",
            kind: "objective",
            task_role: "required",
            stars: 0,
            max_stars: 3,
            required: true,
            completed: false,
            locked: false,
            lock_reason: null,
            current: 0,
            total: 1,
            unit: "题",
          }),
        ],
      }),
    ];
    const initialActivity = {
      id: "practice",
      chapter_id: 179,
      title: "练习",
      kind: "practice" as const,
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed" as const,
      best_stars: 0,
      active_round: {
        id: "round-1",
        mode: "standard" as const,
        round_no: 1,
        status: "in_progress" as const,
        grants_stars: true,
        base_round_id: null,
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        items: [
          {
            id: 101,
            position: 0,
            slot_index: 0,
            depth: 0 as const,
            parent_item_id: null,
            question_id: "q1",
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered" as const,
            submission_id: null,
          },
        ],
      },
      latest_round: null,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [
        { id: "q1", title: "判断题", kind: "boolean" as const, prompt: "请选择", options: [], samples: [] },
      ],
    };
    vi.spyOn(session, "activity")
      .mockResolvedValueOnce(initialActivity)
      .mockResolvedValueOnce({
        ...initialActivity,
        best_stars: 3,
        active_round: null,
        latest_round: {
          ...initialActivity.active_round,
          status: "completed",
          correct_count: 1,
          answered_count: 1,
          stars_earned: 3,
          items: [{ ...initialActivity.active_round.items[0]!, status: "accepted", submission_id: "s1" }],
        },
        can_restart: true,
      });
    const post = vi.spyOn(api, "post").mockResolvedValue({
      id: "s1",
      activity_id: "practice",
      question_id: "q1",
      mode: "submit",
      status: "accepted",
      feedback: {},
      created_at: "2026-11-08T00:00:00Z",
      round_settled: true,
      stars_earned: 3,
      best_stars: 3,
    });
    const refreshTasks = vi.spyOn(session, "refreshTasks").mockResolvedValue();
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "practice" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    const progress = wrapper.get('progress[aria-label="本轮进度"]');
    expect(progress.attributes("value")).toBe("0");
    expect(progress.attributes("max")).toBe("1");
    await wrapper.get('input[value="true"]').setValue();
    await wrapper.findAll("button").find((button) => button.text() === "提交本题")!.trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith(
      "/submissions",
      expect.objectContaining({
        question_id: "q1",
        round_id: "round-1",
        round_item_id: 101,
      }),
    );
    expect(refreshTasks).toHaveBeenCalledWith({ force: true });
    expect(wrapper.get(".round-settlement-card").text()).toContain("100%");
    wrapper.unmount();
  });

  it("preserves a library text position on PDF replacement without writing activity progress", async () => {
    const { pinia } = setup();
    sessionStorage.setItem("read:1:2:material-186", "1");
    mockMaterialGet({ id: 186, title: "课件", kind: "pdf", status: "ready", pages: [
      { id: 10715, page_no: 34, title: "计算", text: "计算" }, { id: 10723, page_no: 42, title: "抽象", text: "抽象" },
    ] });
    const post = vi.spyOn(api, "post");
    const wrapper = mount(LessonWorkspace, { props: { activityId: "", materialId: 186 }, global: { plugins: [pinia], stubs: {
      AssistantPanel: true, PdfReader: { props: ["page"], template: '<div class="pdf-fixture">{{ page }}</div>' },
    } } });
    await flushPromises();
    expect(wrapper.get(".pdf-fixture").text()).toBe("42");
    expect(wrapper.find(".lesson-footer").exists()).toBe(false);
    expect(wrapper.findComponent({ name: "AssistantPanel" }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: "AssistantPanel" }).props("materialId")).toBe(186);
    expect(post).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it("restores a library reader's previous local position after moving to the current material key", async () => {
    const { pinia } = setup();
    sessionStorage.setItem("read:1:2:material-186-2", "1");
    mockMaterialGet({
      id: 186, title: "资料库课件", kind: "text", status: "ready", pages: [
        { id: 1, page_no: 1, title: "第一页", text: "开始阅读" },
        { id: 2, page_no: 2, title: "第二页", text: "上次读到这里" },
      ],
    });
    const wrapper = mount(LessonWorkspace, { props: { activityId: "", materialId: 186 }, global: { plugins: [pinia], stubs: { AssistantPanel: true } } });
    await flushPromises();
    expect(wrapper.get(".lesson-text").text()).toContain("上次读到这里");
    expect(sessionStorage.getItem("read:1:2:material-186")).toBe("1");
    expect(sessionStorage.getItem("read:1:2:material-186-2")).toBeNull();
    wrapper.unmount();
  });

  it("renders a presentation without a PDF preview and records the displayed text pages", async () => {
    const { pinia } = setup();
    mockMaterialGet({
      id: 186, title: "演示文稿", kind: "presentation", status: "ready", media_url: null,
      pages: [
        { id: 101, page_no: 1, title: "变量", text: "为名称赋值" },
        { id: 102, page_no: 2, title: "类型", text: "区分文本和数字" },
      ],
    });
    const record = vi.spyOn(api, "post").mockResolvedValue({ id: "presentation-task" });
    const wrapper = mount(LessonWorkspace, {
      props: { materialId: 186, chapterId: 179 },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(wrapper.get(".lesson-text").text()).toContain("为名称赋值");
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".lesson-text").text()).toContain("区分文本和数字");
    expect(record.mock.calls.map(([path, body]) => {
      const b = body as { classroom_id: number; chapter_id: number; material_id: number; page_id: number };
      return [path, b.classroom_id, b.chapter_id, b.material_id, b.page_id];
    })).toEqual([
      ["/chapter-tasks/reading/heartbeat", 2, 179, 186, 101],
      ["/chapter-tasks/reading/heartbeat", 2, 179, 186, 102],
    ]);
    wrapper.unmount();
  });

  it("makes inactive compact regions hidden and inert while preserving reading position across the assistant view", async () => {
    const { pinia } = setup(true);
    mockMaterialGet({
        id: 186,
        title: "课件",
        kind: "text",
        status: "ready",
        pages: [
          { id: 1, page_no: 41, title: "第一页", text: "原课件文本" },
          { id: 2, page_no: 42, title: "第二页", text: "第二页文本" },
        ] });
    const wrapper = mount(LessonWorkspace, {
      attachTo: document.body,
      props: { materialId:186 },
      global: {
        plugins: [pinia],
        stubs: {
          AssistantPanel: {
            template:
              '<section class="assistant-panel"><textarea aria-label="测试助教问题" /></section>' } } } });
    await flushPromises();
    expect(wrapper.find(".learning-support").attributes("hidden")).toBeDefined();
    expect(wrapper.find(".learning-support").attributes("inert")).toBeDefined();
    await wrapper.get('[aria-label="下一页"]').trigger("click");
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "目标与助教")!
      .trigger("click");
    expect(wrapper.find(".lesson-content").attributes("hidden")).toBeDefined();
    expect(wrapper.find(".lesson-content").attributes("inert")).toBeDefined();
    expect(document.activeElement?.id).toBe("lesson-assistant-region");
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "课程内容")!
      .trigger("click");
    expect(
      wrapper.find(".lesson-content").attributes("hidden"),
    ).toBeUndefined();
    expect(wrapper.find(".lesson-text").text()).toContain("第二页文本");
    expect(document.activeElement?.id).toBe("lesson-reading-region");
    wrapper.unmount();
  });
  it("requires a deliberate boolean choice and sends false only after the student selects it", async () => {
    const { pinia, session } = setup();
    vi.spyOn(session, "activity").mockResolvedValue({id: "practice",
role: null,
chapter_id: 179,
title: "判断题夹具",
kind: "practice",
npc_key: "mayor_py",
assistant_allowed: false,
questions: [
        {
          id: "boolean-q",
          title: "判断一个命题",
          kind: "boolean",
          prompt: "请选择你的判断。",
          options: [],
          samples: [] },
      ]});
    const post = vi
      .spyOn(api, "post")
      .mockResolvedValue({
        id: "s1",
        activity_id: "practice",
        question_id: "boolean-q",
        mode: "submit",
        status: "wrong_answer",
        feedback: { detail: "请重新思考" },
        created_at: "2026-11-03T00:00:00Z" });
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "practice" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } } });
    await flushPromises();
    const submit = wrapper
      .findAll("button")
      .find((b) => b.text() === "提交本题")!;
    expect(submit.attributes("disabled")).toBeDefined();
    await submit.trigger("click");
    expect(post).not.toHaveBeenCalled();
    await wrapper.find('input[value="false"]').setValue();
    expect(submit.attributes("disabled")).toBeUndefined();
    await submit.trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith(
      "/submissions",
      expect.objectContaining({ answer: false, question_id: "boolean-q" }),
    );
    wrapper.unmount();
  });
});
