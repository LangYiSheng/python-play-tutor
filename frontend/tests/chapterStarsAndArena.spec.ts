import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import TrainingArenaWorkspace from "../src/features/practice/TrainingArenaWorkspace.vue";
import PracticeWorkspace from "../src/features/practice/PracticeWorkspace.vue";
import LessonWorkspace from "../src/features/learning/LessonWorkspace.vue";
import WorldPage from "../src/features/WorldPage.vue";
import { api, ApiError, notices } from "../src/shared/api";
import { activeCelebration, clearStarCelebration } from "../src/shared/starCelebration";
import { useSession } from "../src/shared/session";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";
import { evaluateBrowserSubmission } from "../src/features/practice/browserSubmission";
import type { ArenaOptionsResponse, Question } from "../src/shared/types";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("../src/features/practice/browserSubmission", () => ({
  evaluateBrowserSubmission: vi.fn(),
}));
vi.mock("../src/features/WorldCanvas.vue", () => ({
  default: {
    name: "WorldCanvas",
    emits: ["ready", "load-progress", "traveling", "position", "interact"],
    template: '<div class="world-canvas-stub" />',
    methods: {
      guide: vi.fn(),
      flushSaves: vi.fn(async () => {}),
    },
  },
}));
vi.mock("../src/features/ArrivalWelcome.vue", () => ({
  default: {
    name: "ArrivalWelcome",
    emits: ["continue", "retry", "enter-direct"],
    template: '<div class="arrival-welcome-stub" />',
  },
}));
vi.mock("../src/features/OverlayHost.vue", () => ({
  default: { name: "OverlayHost", template: '<div class="overlay-host-stub" />' },
}));
const compareRun = vi.hoisted(() => vi.fn());
const runBatch = vi.hoisted(() => vi.fn());
vi.mock("../src/features/practice/pythonRunner", () => ({
  createStructuredRunner: () => ({ run: runBatch, ready: vi.fn(), dispose: vi.fn() }),
  createComparisonRunner: () => ({ run: compareRun, ready: vi.fn(), dispose: vi.fn() }),
  createPythonRunner: vi.fn(() => ({
    run: vi.fn(async () => ({ stdout: "ok\n", stderr: "" })),
    ready: vi.fn(async () => []),
    dispose: vi.fn(),
  })),
}));

const mounted: VueWrapper[] = [];
let pinia: Pinia;

const qChoice: Question = {
  id: "q-arena-1",
  title: "切片范围",
  kind: "single_choice",
  prompt: "列表 a = [10, 20, 30, 40]，a[1:3] 的值是？",
  options: ["[10, 20]", "[20, 30]", "[20, 30, 40]", "[10, 20, 30]"],
  samples: [],
};

const qNext: Question = {
  id: "q-arena-2",
  title: "布尔逻辑",
  kind: "boolean",
  prompt: "bool([]) 的结果为 False。",
  options: [],
  samples: [],
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  notices.value = [];
  clearStarCelebration();
  vi.clearAllMocks();
  pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = { id: 7, student_id: "20260007", name: "林青", role: "student" };
  session.classroomId = 5;
  session.world = {
    default_role: null,
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    chapters: [{ id: 10, title: "变量与表达式", order_index: 1, available: true }],
    flags: [],
    current_chapter_id: 10,
    unlocked_chapter_ids: [10],
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  clearStarCelebration();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("multi-case objective submissions", () => {
  const order: Question = {
    ...qChoice, id: "sort", title: "双倍", kind: "code_order", options: [], content_revision: 7,
    structure: {
      version: 2, runner: "solve", layout: "body", parameter: "n", input: { type: "integer" },
      blocks: [{ id: "x", code: "m = n + n" }, { id: "y", code: "return m" }],
      tests: [{ id: "a", input: 0, expected: 0 }, { id: "b", input: -1, expected: -2 }],
    },
  };
  const compare: Question = {
    ...qChoice, id: "pair", title: "非负数", kind: "code_compare", options: [], content_revision: 4,
    structure: {
      version: 2, runner: "solve", input: { type: "integer" },
      programs: { A: "def solve(x): return x > 0", B: "def solve(x): return x >= 0" },
    },
  };
  const orderResult = {
    version: 2, revision: 7, order: ["x", "y"],
    results: [{ id: "a", status: "ok", actual: 0 }, { id: "b", status: "ok", actual: -2 }],
  } as const;
  const pairResult = {
    version: 2, revision: 4, program: "B", probe: { input: 0, A: false, B: true },
  };
  const item = {
    id: 301, position: 0, slot_index: 0, depth: 0, parent_item_id: null, question_id: "sort",
    knowledge_point_id: 7, source_material_id: null, source_page_no: null, status: "unanswered", submission_id: null,
  } as const;
  const round = {
    id: "r1", mode: "standard" as const, round_no: 1, status: "in_progress" as const, grants_stars: true,
    base_round_id: null, correct_count: 0, total_count: 1, answered_count: 0, stars_earned: 0, items: [item],
  };
  const activity = {
    id: "practice", title: "练习", chapter_id: 10, kind: "practice" as const, npc_key: "professor", role: null,
    assistant_allowed: true, practice_mode: "fixed" as const, questions: [order], active_round: round,
  };
  const button = ".submission-actions .primary";
  async function visit(arena = false) {
    const global = { plugins: [pinia], stubs: { AssistantPanel: true } };
    const wrapper = arena ? mount(TrainingArenaWorkspace, { global }) :
      mount(PracticeWorkspace, { props: { activityId: activity.id }, global });
    mounted.push(wrapper);
    await flushPromises();
    return wrapper;
  }

  it("freezes submission during a drag and releases it on cancel, drop and stopped execution", async () => {
    vi.spyOn(useSession(), "activity").mockResolvedValue(activity);
    const post = vi.spyOn(api, "post");
    const wrapper = await visit();
    const down = () => wrapper.get(".order-grab").element.dispatchEvent(new MouseEvent("pointerdown", { button: 0 }));
    down();
    await flushPromises();
    expect(wrapper.get(button).attributes("disabled")).toBeDefined();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();
    expect(wrapper.get(button).attributes("disabled")).toBeUndefined();
    down();
    window.dispatchEvent(new MouseEvent("pointerup"));
    await flushPromises();
    expect(wrapper.get(button).attributes("disabled")).toBeUndefined();
    runBatch.mockImplementationOnce((_revision, _selection, signal: AbortSignal, progress) => {
      progress(2, 3);
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("已停止")), { once: true });
      });
    });
    await wrapper.get(button).trigger("click");
    expect(wrapper.get(button).text()).toBe("运行中 2/3");
    expect(wrapper.get(button).attributes("disabled")).toBeDefined();
    await wrapper.get(".submission-actions .town-secondary").trigger("click");
    await flushPromises();
    expect(wrapper.get(button).attributes("disabled")).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("已停止运行，本题未提交");
  });

  it("discards a pending batch and its stale order when the question revision changes", async () => {
    const current = { ...activity, questions: [{ ...order, content_revision: 8 }] };
    vi.spyOn(useSession(), "activity").mockResolvedValueOnce(activity).mockResolvedValueOnce(current);
    runBatch.mockResolvedValueOnce({ ...orderResult, order: ["y", "x"] });
    vi.spyOn(api, "post").mockRejectedValueOnce(new Error("网络中断"));
    const first = await visit();
    await first.get('[aria-label="下移第 1 个代码块"]').trigger("click");
    await first.get(button).trigger("click");
    await flushPromises();
    expect(first.get(button).text()).toBe("重试提交");
    mounted.pop()?.unmount();
    const refreshed = await visit();
    expect(refreshed.get(button).text()).toBe("提交");
    expect(refreshed.get(".order-grab code").text()).toBe("m = n + n");
  });

  it.each([false, true])("accepts an untouched order and resends the exact receipt after reopening (arena=%s)", async arena => {
    vi.spyOn(useSession(), "activity").mockResolvedValue(activity);
    vi.spyOn(api, "get").mockResolvedValue({
      chapters: [{ id: 10, title: "变量与表达式", order_index: 1 }], knowledge_points: [],
      difficulties: ["易", "中", "难"], kinds: ["code_order"], active_questions: [order],
      active_session: { ...round, mode: "arena", grants_stars: false },
    });
    const post = vi.spyOn(api, "post").mockRejectedValueOnce(new Error("网络超时"))
      .mockResolvedValueOnce({ id: "saved", mode: "submit", status: "accepted", feedback: {} });
    runBatch.mockResolvedValueOnce(orderResult);
    const first = await visit(arena);
    expect(first.get(".order-signature").text()).toBe("def solve(n):");
    expect(first.get(".casebook").text()).toContain("公开示例");
    expect(first.get(button).attributes("disabled")).toBeUndefined();
    expect(runBatch).not.toHaveBeenCalled();
    await first.get(button).trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1]).toMatchObject({ round_item_id: 301, answer: orderResult });
    expect(post.mock.calls[0]?.[1]).not.toHaveProperty("browser_cases");
    mounted.pop()?.unmount();
    const retry = await visit(arena);
    expect(retry.get(button).text()).toBe("重试提交");
    await retry.get(button).trigger("click");
    await flushPromises();
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(runBatch).toHaveBeenCalledTimes(1);
    expect(retry.get(".casebook").text()).toContain("通过 2 / 2 个用例");
    if (!arena) {
      expect(retry.getComponent({ name: "LearningSupportPanel" }).props("assistantState").answer)
        .toEqual({ order: ["x", "y"] });
    }
  });

  it("preserves the probe on runtime failure and settles it without public examples", async () => {
    const parent = { ...item, status: "wrong" as const, submission_id: "parent" };
    const extra = { ...item, id: 302, question_id: "pair", position: 1, depth: 1 as const, parent_item_id: 301 };
    const active = { ...round, items: [parent, extra], answered_count: 1, total_count: 2 };
    const loaded = { ...activity, questions: [order, compare], practice_mode: "knowledge" as const,
      knowledge_points: [{ id: 7, title: "条件判断" }], active_round: active };
    vi.spyOn(useSession(), "activity").mockResolvedValueOnce(loaded).mockResolvedValueOnce({
      ...loaded, active_round: null, latest_round: { ...active, status: "completed", answered_count: 2, correct_count: 1 },
    });
    vi.spyOn(useSession(), "refreshTasks").mockResolvedValue(undefined);
    const post = vi.spyOn(api, "post").mockResolvedValue({
      id: "new", mode: "submit", status: "accepted", feedback: { program_correct: true, probe_valid: true }, round_settled: true,
    });
    runBatch.mockRejectedValueOnce(new Error("程序 B 运行失败"))
      .mockResolvedValueOnce(pairResult);
    const wrapper = await visit();
    const child = wrapper.get(".consolidation-followup-card");
    await child.findAll(".program input")[1]!.setValue();
    await child.get(".counterexample input").setValue("0");
    await child.get(button).trigger("click");
    await flushPromises();
    expect(post).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("程序 B 运行失败");
    expect(child.text()).not.toContain("公开示例");
    expect(child.get<HTMLInputElement>(".counterexample input").element.value).toBe("0");
    await child.get(button).trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1]).toMatchObject({ round_item_id: 302, answer: pairResult });
    const summary = wrapper.get(".round-settlement-card");
    expect(summary.text()).not.toContain("程序选择正确");
    expect(summary.get(".round-mistakes button").text()).toBe("第 1 题");
    await summary.get(".round-mistakes button").trigger("click");
    await flushPromises();
    expect(wrapper.find(".round-settlement-card").exists()).toBe(false);
    expect(wrapper.get(".case-probe").text()).toContain("输入 0");
    expect(wrapper.get(".case-probe").text()).toContain("False");
    const support = wrapper.getComponent({name:"LearningSupportPanel"});
    await wrapper.get(".consolidation-followup-card .submission-review-btn").trigger("click");
    await flushPromises();
    expect(support.props("assistantState").round_item_id).toBe(302);
    await wrapper.get(".practice-question-card .submission-review-btn").trigger("click");
    await flushPromises();
    expect(support.props("assistantState").round_item_id).toBe(301);
  });

  it("uses the server's submitted attempt on a conflict and never forwards test outputs to the tutor", async () => {
    vi.spyOn(useSession(), "activity").mockResolvedValueOnce(activity).mockResolvedValueOnce({
      ...activity, active_round: { ...round, items: [{
        ...item, status: "wrong", submission_id: "another-tab",
        submitted_answer: { version: 2, revision: 7, order: ["y", "x"], compile_error: "SyntaxError" },
      }] },
    });
    runBatch.mockResolvedValueOnce(orderResult);
    vi.spyOn(api, "post").mockRejectedValueOnce(new ApiError(409, "本题已锁定"));
    const wrapper = await visit();
    await wrapper.get(button).trigger("click");
    await flushPromises();
    expect(wrapper.get(".casebook").text()).toContain("编译失败（SyntaxError）");
    expect(wrapper.get(".order-grab code").text()).toBe("return m");
    expect(wrapper.getComponent({ name: "LearningSupportPanel" }).props("assistantState").answer).toEqual({ order: ["y", "x"] });
  });
});

describe("TrainingArenaWorkspace permanent free practice", () => {
  it("loads options, filters by chapter/KP/difficulty/kind, submits without stars, and draws next batch", async () => {
    const optionsPayload: ArenaOptionsResponse = {
      chapters: [{ id: 10, title: "变量与表达式", order_index: 1 }],
      knowledge_points: [{ id: 101, chapter_id: 10, title: "列表切片" }],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice", "boolean", "code_order", "code_compare"],
      active_session: null,
    };
    const getSpy = vi.spyOn(api, "get").mockResolvedValue(optionsPayload as never);
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/training-arena/sessions") {
        return {
          session: {
            id: "arena-r1",
            mode: "arena",
            round_no: 1,
            status: "in_progress",
            grants_stars: false,
            base_round_id: null,
            correct_count: 0,
            total_count: 1,
            answered_count: 0,
            stars_earned: 0,
            items: [
              {
                id: 901,
                position: 0,
                slot_index: 0,
                depth: 0,
                parent_item_id: null,
                question_id: qChoice.id,
                knowledge_point_id: 101,
                source_material_id: 21,
                source_page_no: 4,
                status: "unanswered",
                submission_id: null,
              },
            ],
          },
          questions: [qChoice],
          exhausted: false,
        } as never;
      }
      if (path === "/training-arena/sessions/arena-r1/submit") {
        // Matches live backend flat submission response + grants_stars: false
        return {
          id: "sub-arena-1",
          activity_id: "",
          question_id: qChoice.id,
          mode: "submit",
          status: "accepted",
          feedback: { detail: "回答正确", explanation: "切片左闭右开。" },
          created_at: "2026-12-04T00:00:00Z",
          grants_stars: false,
        } as never;
      }
      if (path === "/training-arena/sessions/arena-r1/next") {
        return {
          session: {
            id: "arena-r1",
            mode: "arena",
            round_no: 1,
            status: "in_progress",
            grants_stars: false,
            base_round_id: null,
            correct_count: 1,
            total_count: 2,
            answered_count: 1,
            stars_earned: 0,
            items: [
              {
                id: 901,
                position: 0,
                slot_index: 0,
                depth: 0,
                parent_item_id: null,
                question_id: qChoice.id,
                knowledge_point_id: 101,
                source_material_id: 21,
                source_page_no: 4,
                status: "accepted",
                submission_id: "sub-arena-1",
              },
              {
                id: 902,
                position: 1,
                slot_index: 1,
                depth: 0,
                parent_item_id: null,
                question_id: qNext.id,
                knowledge_point_id: 101,
                source_material_id: null,
                source_page_no: null,
                status: "unanswered",
                submission_id: null,
              },
            ],
          },
          questions: [qNext],
          exhausted: true,
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const wrapper = mount(TrainingArenaWorkspace, {
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(getSpy).toHaveBeenCalledWith("/training-arena/options?classroom_id=5");
    // Both code practice kinds can be filtered, without a legacy script option.
    expect(wrapper.find(".arena-banner").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("交互练习题");
    // Current chapter 10 is pre-selected by default
    expect(
      wrapper.get('[aria-label="章节范围筛选"] .arena-scope-toggle').attributes("aria-pressed"),
    ).toBe("true");

    // Pick KP 101, difficulty 中, kind single_choice (chapter 10 already selected & expanded by default)
    await wrapper.findAll(".arena-kp-chip")[0]!.trigger("click");
    await wrapper.findAll('[aria-label="难度筛选"] button').find((b) => b.text() === "中")!.trigger("click");
    await wrapper.findAll('[aria-label="题型筛选"] button').find((b) => b.text() === "单选题")!.trigger("click");
    await wrapper.get(".arena-start-btn").trigger("click");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith("/training-arena/sessions", {
      classroom_id: 5,
      chapter_ids: [10],
      knowledge_point_ids: [101],
      difficulty: "中",
      kinds: ["single_choice"],
      batch_size: 5,
    });

    // Submit answer and verify exact backend Answer payload (no extra question_id)
    await wrapper.get('input[value="[20, 30]"]').setValue();
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();

    const submitCall = postSpy.mock.calls.find(([p]) => p === "/training-arena/sessions/arena-r1/submit");
    expect(submitCall).toBeDefined();
    expect(submitCall![1]).toEqual({
      classroom_id: 5,
      round_item_id: 901,
      answer: "[20, 30]",
      idempotency_key: expect.any(String),
    });
    expect(submitCall![1]).not.toHaveProperty("question_id");
    expect(wrapper.get(".arena-nav-stats").text()).toContain("已答 1 / 1 · 答对 1");
    expect(wrapper.get(".submission-result").text()).toContain("回答正确");

    // Draw next batch
    await wrapper.get(".arena-header-next-btn").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith("/training-arena/sessions/arena-r1/next", {
      classroom_id: 5,
      batch_size: 5,
    });
    expect(wrapper.get(".practice-question-heading h3").text()).toContain("布尔逻辑");
    expect(wrapper.get(".arena-exhausted-notice").text()).toContain("循环复习");
    // Leave a redraw in flight while the previous question card still exists.
    let finishRedraw!: () => void;
    postSpy.mockImplementationOnce(() => new Promise((_, reject) => {
      finishRedraw = () => reject(new Error("抽题失败"));
    }));
    await wrapper.get('input[value="true"]').setValue();
    await wrapper.get(".arena-start-btn").trigger("click");
    expect(wrapper.get(".submission-actions button").attributes("disabled")).toBeDefined();
    wrapper.getComponent({ name: "PracticeQuestionCard" }).vm.$emit("submit");
    await flushPromises();
    expect(postSpy.mock.calls.filter(([path]) => path.endsWith("/submit"))).toHaveLength(1);
    finishRedraw();
    await flushPromises();
    expect(wrapper.get(".practice-question-heading h3").text()).toContain("布尔逻辑");
    const savedSession = {
      id: "arena-r1", mode: "arena", status: "in_progress", answered_count: 2, correct_count: 2, total_count: 2,
      items: [
        { id: 901, position: 0, question_id: qChoice.id, status: "accepted" },
        { id: 902, position: 1, question_id: qNext.id, status: "accepted", feedback: { detail: "已判定" } },
      ],
    };
    getSpy.mockResolvedValueOnce({ active_session: savedSession, active_questions: [qChoice, qNext] } as never);
    postSpy.mockRejectedValueOnce(new ApiError(409, "本题已锁定"));
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".arena-nav-stats").text()).toContain("已答 2 / 2");
    expect(wrapper.get(".submission-result").text()).toContain("已判定");

    await wrapper.get(".arena-header-next-btn").trigger("click");
    await flushPromises();
    getSpy.mockResolvedValueOnce({ ...optionsPayload, active_session: null, active_questions: [] } as never);
    postSpy.mockRejectedValueOnce(new ApiError(409, "题库已变更"));
    await wrapper.get('input[value="true"]').setValue();
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();
    expect(wrapper.find(".arena-question-wrap").exists()).toBe(false);
    expect(wrapper.text()).toContain("题库已变更");

    await wrapper.get(".arena-start-btn").trigger("click");
    await flushPromises();
    getSpy.mockResolvedValueOnce({ ...optionsPayload, active_session: null, active_questions: [] } as never);
    postSpy.mockRejectedValueOnce(new ApiError(403, "课程访问范围已变更"));
    await wrapper.get(".arena-header-next-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find(".arena-question-wrap").exists()).toBe(false);
    expect(wrapper.text()).toContain("课程访问范围已变更");
  });

  it("renders a graceful resume prompt when options returns an active_session without preloaded questions", async () => {
    vi.spyOn(api, "get").mockResolvedValue({
      chapters: [{ id: 10, title: "变量与表达式" }],
      knowledge_points: [],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice"],
      active_session: {
        id: "arena-prev",
        mode: "arena",
        round_no: 1,
        status: "in_progress",
        grants_stars: false,
        base_round_id: null,
        correct_count: 2,
        total_count: 5,
        answered_count: 3,
        stars_earned: 0,
        items: [
          {
            id: 1,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: "q-unloaded",
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
    } as never);

    const wrapper = mount(TrainingArenaWorkspace, { global: { plugins: [pinia] } });
    mounted.push(wrapper);
    await flushPromises();
    expect(wrapper.text()).toContain("已恢复上次自由训练场进度（已答 3 / 5 题）");
    expect(wrapper.find(".arena-resume-actions button.primary").text()).toContain("继续抽下一批");
  });

  it("recovers active Training Arena prompts from active_questions on exit and re-entry, and gracefully skips expired historical questions", async () => {
    const session = useSession();
    session.world!.chapters = [
      { id: 10, title: "变量与表达式", order_index: 1, available: true },
      { id: 20, title: "函数", order_index: 2, available: true },
    ];
    session.world!.unlocked_chapter_ids = [10, 20];
    const recoveryPayload: ArenaOptionsResponse = {
      chapters: [{ id: 10, title: "变量与表达式", order_index: 1 }, { id: 20, title: "函数", order_index: 2 }],
      knowledge_points: [{ id: 101, chapter_id: 10, title: "列表切片" }],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice", "boolean"],
      active_session: {
        id: "arena-recover-1",
        filters: { chapter_ids: [20], kinds: ["boolean"], difficulty: "中" },
        mode: "arena",
        round_no: 1,
        status: "in_progress",
        grants_stars: false,
        base_round_id: null,
        correct_count: 1,
        total_count: 3,
        answered_count: 1,
        stars_earned: 0,
        items: [
          {
            id: 901,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: qChoice.id,
            knowledge_point_id: 101,
            source_material_id: 21,
            source_page_no: 4,
            status: "accepted",
            submission_id: "sub-901",
            feedback: {
              status: "accepted",
              detail: "回答正确",
              explanation: "切片左闭右开。",
            },
          },
          {
            id: 902,
            position: 1,
            slot_index: 1,
            depth: 0,
            parent_item_id: null,
            question_id: "q-expired-history",
            knowledge_point_id: 101,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
          {
            id: 903,
            position: 2,
            slot_index: 2,
            depth: 0,
            parent_item_id: null,
            question_id: qNext.id,
            knowledge_point_id: 101,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      active_questions: [qChoice, qNext],
    };
    const getSpy = vi.spyOn(api, "get").mockResolvedValue(recoveryPayload as never);

    // First entry
    const firstVisit = mount(TrainingArenaWorkspace, { global: { plugins: [pinia] } });
    mounted.push(firstVisit);
    await flushPromises();
    expect(firstVisit.get(".practice-question-heading h3").text()).toContain("布尔逻辑");
    expect(firstVisit.text()).toContain("bool([]) 的结果为 False。");
    expect(firstVisit.get(".arena-unavailable-notice").text()).toContain("1 道历史题目已调整或失效");
    expect(firstVisit.find(".arena-resume-card").exists()).toBe(false);

    // Simulate leaving Training Arena and re-entering fresh
    firstVisit.unmount();
    mounted.pop();

    const reentered = mount(TrainingArenaWorkspace, { global: { plugins: [pinia] } });
    mounted.push(reentered);
    await flushPromises();

    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(reentered.get('[aria-label="章节范围筛选"] [aria-pressed="true"]').text()).toContain("函数");
    expect(reentered.get('[aria-label="题型筛选"] [aria-pressed="true"]').text()).toBe("判断题");
    // Lands directly on first unanswered available item (item 3: qNext), skipping expired item 2
    expect(reentered.get(".practice-question-heading h3").text()).toContain("布尔逻辑");
    expect(reentered.text()).toContain("bool([]) 的结果为 False。");

    const pills = reentered.findAll(".arena-item-pill");
    expect(pills).toHaveLength(3);
    expect(pills[1]!.attributes("data-unavailable")).toBe("true");

    // Clicking the expired pill shows a graceful expired-item state with a one-click skip action
    await pills[1]!.trigger("click");
    await flushPromises();
    expect(reentered.get(".arena-empty-state").text()).toContain("历史题目已失效或已移出题库");
    await reentered.get(".arena-skip-unavailable-btn").trigger("click");
    await flushPromises();
    expect(reentered.get(".practice-question-heading h3").text()).toContain("布尔逻辑");

    // Switching back to answered item 1 restores its prompt and feedback
    await pills[0]!.trigger("click");
    await flushPromises();
    expect(reentered.get(".practice-question-heading h3").text()).toContain("切片范围");
    expect(reentered.get(".submission-result").text()).toContain("回答正确");
  });

  it("restores the counterexample per learner and slot, then gives the locked server attempt priority", async () => {
    const question: Question = {
      ...qChoice, id: "compare", kind: "code_compare", title: "非负数", options: [],
      structure: { input: { type: "integer", min: -2, max: 2 }, programs: { A: "def solve(x):\n    return x > 0", B: "def solve(x):\n    return x >= 0" } },
    };
    const item = {
      id: 501, position: 0, slot_index: 0, depth: 0, parent_item_id: null, question_id: question.id,
      knowledge_point_id: null, source_material_id: null, source_page_no: null,
      status: "unanswered", submission_id: null,
    } as const;
    const initial: ArenaOptionsResponse = {
      chapters: [{ id: 10, title: "变量与表达式", order_index: 1 }], knowledge_points: [],
      difficulties: ["易", "中", "难"], kinds: ["code_compare"], active_questions: [question],
      active_session: {
        id: "round-code", mode: "arena", round_no: 1, status: "in_progress", grants_stars: false,
        base_round_id: null, correct_count: 0, total_count: 2, answered_count: 0, stars_earned: 0,
        items: [item, { ...item, id: 502, position: 1, slot_index: 1 }],
      },
    };
    vi.spyOn(api, "get").mockImplementation(async () => structuredClone(initial));
    async function visit() {
      const wrapper = mount(TrainingArenaWorkspace, { global: { plugins: [pinia] } });
      mounted.push(wrapper);
      await flushPromises();
      return wrapper;
    }
    const first = await visit();
    await first.findAll(".program input")[1]!.setValue();
    await first.get('.counterexample input').setValue("0");
    await first.findAll(".arena-item-pill")[1]!.trigger("click");
    expect(first.get<HTMLInputElement>(".counterexample input").element.value).toBe("");
    mounted.pop()?.unmount();
    const next = await visit();
    expect(next.get<HTMLInputElement>(".counterexample input").element.value).toBe("0");
    expect(next.findAll<HTMLInputElement>(".program input")[1]!.element.checked).toBe(true);
    const post = vi.spyOn(api, "post").mockRejectedValueOnce(new Error("网络超时"))
      .mockResolvedValueOnce({ id: "sub", mode: "submit", status: "accepted", feedback: {} });
    let fail!: (error: Error) => void;
    compareRun.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }))
      .mockResolvedValueOnce({ A: false, B: true });
    const submit = ".submission-actions .primary";
    expect(next.get(submit).text()).toBe("提交");
    expect(next.text()).not.toContain("运行即提交");
    await next.get(submit).trigger("click");
    expect(next.get(submit).text()).toBe("运行中");
    expect(next.get(submit).attributes("disabled")).toBeDefined();
    expect(next.get(submit).find(".is-spinning").exists()).toBe(true);
    fail(new Error("程序超时"));
    await flushPromises();
    expect(post).not.toHaveBeenCalled();
    expect(next.get(submit).text()).toBe("提交");
    await next.get(submit).trigger("click");
    await flushPromises();
    expect(post.mock.calls[0]?.[1]).toMatchObject({ answer: { program: "B", input: 0, A: false, B: true } });
    mounted.pop()?.unmount();
    const retry = await visit();
    expect(retry.get(submit).text()).toBe("重试提交");
    await retry.get(submit).trigger("click");
    await flushPromises();
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
    expect(compareRun).toHaveBeenCalledTimes(2);
    expect(retry.findAll(".comparison-result pre").map(el => el.text())).toEqual(["False", "True"]);
    mounted.pop()?.unmount();

    const session = useSession();
    session.classroomId = 6;
    const other = await visit();
    expect(other.get<HTMLInputElement>(".counterexample input").element.value).toBe("");
    mounted.pop()?.unmount();
    session.classroomId = 5;
    initial.active_session!.items[0] = {
      ...item, status: "wrong", submission_id: "sub-other-tab", submitted_answer: { program: "A", input: -1 },
    };
    const locked = await visit();
    await locked.findAll(".arena-item-pill")[0]!.trigger("click");
    expect(locked.get<HTMLInputElement>(".counterexample input").element.value).toBe("-1");
    expect(locked.findAll<HTMLInputElement>(".program input")[0]!.element.checked).toBe(true);
    expect(locked.get("fieldset.compare-answer").attributes("disabled")).toBeDefined();
  });

  it("integrates professor AssistantPanel in Training Arena, avoids unsolicited calls on mount, and forwards round_id + round_item_id per question", async () => {
    const encoder = new TextEncoder();
    const sentMessages: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/assistant/sessions/") && url.endsWith("/messages")) {
          sentMessages.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: meta\ndata: {"request_id":"req-arena-1","revision":1}\n\nevent: token\ndata: {"text":"先想想切片起止下标包含哪一端。"}\n\n',
                  ),
                );
                controller.close();
              },
            }),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const getSpy = vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/training-arena/options?classroom_id=5") {
        return {
          chapters: [{ id: 10, title: "变量与表达式", order_index: 1 }],
          knowledge_points: [{ id: 101, chapter_id: 10, title: "列表切片" }],
          difficulties: ["易", "中", "难"],
          kinds: ["single_choice", "boolean"],
          active_session: {
            id: "arena-ai-1",
            mode: "arena",
            round_no: 1,
            status: "in_progress",
            grants_stars: false,
            base_round_id: null,
            correct_count: 0,
            total_count: 2,
            answered_count: 0,
            stars_earned: 0,
            items: [
              {
                id: 901,
                position: 0,
                slot_index: 0,
                depth: 0,
                parent_item_id: null,
                question_id: qChoice.id,
                knowledge_point_id: 101,
                source_material_id: 21,
                source_page_no: 4,
                status: "unanswered",
                submission_id: null,
              },
              {
                id: 902,
                position: 1,
                slot_index: 1,
                depth: 0,
                parent_item_id: null,
                question_id: qNext.id,
                knowledge_point_id: 101,
                source_material_id: null,
                source_page_no: null,
                status: "unanswered",
                submission_id: null,
              },
            ],
          },
          active_questions: [qChoice, qNext],
        } as never;
      }
      if (path === "/assistant/status") {
        return { available: true, reason: "" } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    let createdSeq = 0;
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/sessions") {
        createdSeq += 1;
        return { id: `sess-arena-${createdSeq}` } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const wrapper = mount(TrainingArenaWorkspace, { global: { plugins: [pinia] } });
    mounted.push(wrapper);
    await flushPromises();

    // Zero assistant calls on mount until student explicitly clicks "问教授"
    expect(getSpy.mock.calls.filter(([p]) => p.startsWith("/assistant/"))).toHaveLength(0);
    expect(postSpy).not.toHaveBeenCalled();

    // Open professor assistant sidebar
    await wrapper.get(".arena-assistant-toggle").trigger("click");
    await flushPromises();
    expect(wrapper.get(".arena-assistant-toggle").text()).toContain("收起教授");
    expect(wrapper.get("#arena-assistant-region").isVisible()).toBe(true);

    // Select an answer on item 901 and ask professor
    await wrapper.get('input[value="[20, 30]"]').setValue();
    await wrapper.get("#arena-assistant-region textarea").setValue("切片右边界包含吗？");
    await wrapper.get("#arena-assistant-region form.assistant-composer").trigger("submit");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith("/assistant/sessions", {
      classroom_id: 5,
      round_id: "arena-ai-1",
      round_item_id: 901,
    });
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.url).toContain("/api/assistant/sessions/sess-arena-1/messages");
    expect(sentMessages[0]!.body.state).toEqual({
      question_id: qChoice.id,
      round_id: "arena-ai-1",
      round_item_id: 901,
      answer: "[20, 30]",
    });

    // Switch to item 902 -> starts an isolated session bound to (arena-ai-1, 902)
    await wrapper.findAll(".arena-item-pill")[1]!.trigger("click");
    await flushPromises();
    await wrapper.get("#arena-assistant-region textarea").setValue("空列表的布尔值怎么判断？");
    await wrapper.get("#arena-assistant-region form.assistant-composer").trigger("submit");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith("/assistant/sessions", {
      classroom_id: 5,
      round_id: "arena-ai-1",
      round_item_id: 902,
    });
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[1]!.url).toContain("/api/assistant/sessions/sess-arena-2/messages");
    expect(sentMessages[1]!.body.state).toMatchObject({
      question_id: qNext.id,
      round_id: "arena-ai-1",
      round_item_id: 902,
    });
  });

  it("defaults to current chapter, supports compact chapter/KP filter controls, expandable multi-item jump grid, and clearing the session", async () => {
    const session = useSession();
    session.world!.chapters = [
      { id: 10, title: "第一章 变量", order_index: 1, available: true },
      { id: 20, title: "第二章 分支与循环", order_index: 2, available: true },
      { id: 30, title: "第三章 函数", order_index: 3, available: true },
    ];
    session.world!.current_chapter_id = 20;
    session.world!.unlocked_chapter_ids = [10, 20, 30];
    const manyQuestions: Question[] = Array.from({ length: 65 }, (_, idx) => ({
      id: `q-many-${idx + 1}`,
      title: `题库第 ${idx + 1} 题`,
      kind: "boolean",
      prompt: `第 ${idx + 1} 题判断内容`,
      options: [],
      samples: [],
    }));
    const manyItems = manyQuestions.map((q, idx) => ({
      id: 2000 + idx,
      position: idx,
      slot_index: idx,
      depth: 0 as const,
      parent_item_id: null,
      question_id: q.id,
      knowledge_point_id: 201,
      source_material_id: null,
      source_page_no: null,
      status: idx < 2 ? ("accepted" as const) : ("unanswered" as const),
      submission_id: idx < 2 ? `sub-${idx}` : null,
    }));

    vi.spyOn(api, "get").mockResolvedValue({
      chapters: [
        { id: 10, title: "第一章 变量", order_index: 1 },
        { id: 20, title: "第二章 分支与循环", order_index: 2 },
        { id: 30, title: "第三章 函数", order_index: 3 },
      ],
      knowledge_points: [
        { id: 101, chapter_id: 10, title: "变量命名" },
        { id: 102, chapter_id: 10, title: "print 输出" },
        { id: 103, chapter_id: 10, title: "input 读取" },
        { id: 104, chapter_id: 10, title: "类型转换" },
        { id: 201, chapter_id: 20, title: "if 条件判断" },
        { id: 202, chapter_id: 20, title: "while 循环" },
        { id: 203, chapter_id: 20, title: "for 遍历" },
        { id: 204, chapter_id: 20, title: "break 与 continue" },
        { id: 205, chapter_id: 20, title: "布尔逻辑" },
        { id: 301, chapter_id: 30, title: "函数参数" },
        { id: 302, chapter_id: 30, title: "返回值" },
        { id: 303, chapter_id: 30, title: "作用域" },
        { id: 304, chapter_id: 30, title: "默认参数" },
      ],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice", "multiple_choice", "boolean", "fill", "code_order", "code_compare"],
      active_session: null,
    } as never);

    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/training-arena/sessions") {
        return {
          session: {
            id: "arena-many-1",
            mode: "arena",
            round_no: 1,
            status: "in_progress",
            grants_stars: false,
            base_round_id: null,
            correct_count: 2,
            total_count: manyItems.length,
            answered_count: 2,
            stars_earned: 0,
            items: manyItems,
          },
          questions: manyQuestions,
          exhausted: false,
        } as never;
      }
      if (path === "/training-arena/sessions/arena-many-1/clear") {
        return { cleared: true, round_id: "arena-many-1" } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const wrapper = mount(TrainingArenaWorkspace, {
      props: { defaultChapterId: 20 },
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Defaults strictly to current chapter 20 (1/3), expanding chapter 20's KP chips only
    expect(wrapper.find(".arena-banner").exists()).toBe(false);
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/3 章");
    expect(wrapper.get(".arena-filter-summary").text()).toBe("第2章 · 全部知识点 · 难度不限 · 全部题型");
    expect(wrapper.get(".arena-start-btn").text()).toContain("每批 5 题");
    const defaultKpTexts = wrapper.findAll(".arena-kp-chip").map((b) => b.text());
    expect(defaultKpTexts).toContain("if 条件判断");
    expect(defaultKpTexts).toContain("while 循环");
    expect(defaultKpTexts).not.toContain("变量命名");
    expect(defaultKpTexts).not.toContain("函数参数");
    expect(wrapper.findAll('[aria-label="题型筛选"] .arena-chip').map((b) => b.text())).toEqual([
      "全部",
      "单选题",
      "多选题",
      "判断题",
      "填空题",
      "代码排序题",
      "代码辨析题",
    ]);

    // Quick action "全部已解锁" selects all 3 chapters and KP search (>12 KPs) filters & auto-expands matches
    await wrapper.findAll('[aria-label="章节范围快捷选择"] button').find((b) => b.text() === "全部已解锁")!.trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 3/3 章");
    await wrapper.get('input[aria-label="搜索知识点"]').setValue("函数参数");
    expect(wrapper.findAll(".arena-kp-chip")).toHaveLength(1);
    expect(wrapper.get(".arena-kp-chip").text()).toBe("函数参数");
    await wrapper.get('input[aria-label="搜索知识点"]').setValue("while");
    expect(wrapper.findAll(".arena-kp-chip")).toHaveLength(1);
    expect(wrapper.get(".arena-kp-chip").text()).toContain("while 循环");

    // Quick action "仅本章" restores only default chapter 20
    await wrapper.get('input[aria-label="搜索知识点"]').setValue("");
    await wrapper.findAll('[aria-label="章节范围快捷选择"] button').find((b) => b.text() === "仅本章")!.trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/3 章");

    // A long round keeps one current item across the strip, drawer and question card.
    await wrapper.get(".arena-start-btn").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith(
      "/training-arena/sessions",
      expect.objectContaining({ classroom_id: 5, chapter_ids: [20] }),
    );
    expect(wrapper.get(".arena-nav-step").text()).toBe("第 1 / 65 题");
    expect(wrapper.get(".arena-nav-stats").text()).toContain("已答 2 / 65 · 答对 2");

    // Jump to the final item beyond the visible strip.
    await wrapper.get(".arena-all-pills-btn").trigger("click");
    expect(wrapper.find(".arena-jump-drawer").exists()).toBe(true);
    const drawerPills = wrapper.findAll(".arena-jump-grid .arena-jump-pill");
    expect(drawerPills).toHaveLength(65);
    await drawerPills[64]!.trigger("click");
    expect(wrapper.find(".arena-jump-drawer").exists()).toBe(false);
    expect(wrapper.get(".arena-nav-step").text()).toBe("第 65 / 65 题");
    expect(wrapper.get(".practice-question-heading h3").text()).toContain("题库第 65 题");
    expect(wrapper.get('.arena-item-pills [aria-current="step"]').text()).toBe("65");
    expect(document.activeElement).toBe(wrapper.get('.arena-item-pills [aria-current="step"]').element);
    sessionStorage.setItem("assistant:7:5:round:arena-many-1:2064", "history");
    sessionStorage.setItem("assistant:7:5:round:other:2064", "other");

    // Click "清空题单" -> calls POST /clear, clears session & returns to empty state with default chapter
    await wrapper.get(".arena-clear-session-btn").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith("/training-arena/sessions/arena-many-1/clear", {
      classroom_id: 5,
    });
    expect(wrapper.find(".arena-nav-bar").exists()).toBe(false);
    expect(sessionStorage.getItem("assistant:7:5:round:arena-many-1:2064")).toBeNull();
    expect(sessionStorage.getItem("assistant:7:5:round:other:2064")).toBe("other");
    expect(wrapper.find(".arena-empty-state").exists()).toBe(true);
    expect(wrapper.text()).toContain("已选 1/3 章");
  });

  it("refreshes server-authorized chapters and prunes knowledge points when demo pass changes", async () => {
    const session = useSession();
    session.world!.chapters = [
      { id: 10, title: "初入代码小镇", order_index: 1, available: true },
      { id: 20, title: "街灯与分支", order_index: 2, available: true },
      { id: 30, title: "背包与容器", order_index: 3, available: true },
      { id: 40, title: "函数封装", order_index: 4, available: true },
    ];
    session.world!.current_chapter_id = 20;
    session.world!.unlocked_chapter_ids = [10, 20];
    session.taskChapters = [
      makeTaskChapter({ id: 10, title: "初入代码小镇", order_index: 1, completed: true, chapter_cleared: true, tasks: [] }),
      makeTaskChapter({ id: 20, title: "街灯与分支", order_index: 2, completed: false, chapter_cleared: false, tasks: [] }),
      makeTaskChapter({ id: 30, title: "背包与容器", order_index: 3, completed: false, chapter_cleared: false, tasks: [] }),
      makeTaskChapter({ id: 40, title: "函数封装", order_index: 4, completed: false, chapter_cleared: false, tasks: [] }),
    ];

    vi.spyOn(api, "get").mockImplementation(async () => ({
      chapters: [
        { id: 10, title: "初入代码小镇", order_index: 1 },
        { id: 20, title: "街灯与分支", order_index: 2 },
        { id: 30, title: "背包与容器", order_index: 3 },
        { id: 40, title: "函数封装", order_index: 4 },
      ].filter(ch => session.demoPass || ch.id <= 20),
      knowledge_points: [
        { id: 101, chapter_id: 10, title: "变量与输入输出" },
        { id: 201, chapter_id: 20, title: "if 分支判断" },
        { id: 301, chapter_id: 30, title: "列表与栈" },
        { id: 401, chapter_id: 40, title: "函数返回值" },
      ],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice", "boolean"],
      active_session: null,
    }) as never);

    const postSpy = vi.spyOn(api, "post").mockResolvedValue({
      session: {
        id: "arena-unlocked-1",
        mode: "arena",
        round_no: 1,
        status: "in_progress",
        grants_stars: false,
        base_round_id: null,
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        items: [
          {
            id: 951,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: qChoice.id,
            knowledge_point_id: 201,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      questions: [qChoice],
      exhausted: false,
    } as never);

    const wrapper = mount(TrainingArenaWorkspace, {
      props: { defaultChapterId: 20 },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Only unlocked chapters (10, 20) are visible; future chapters (30, 40) are never shown
    const chapterButtons = wrapper.findAll('[aria-label="章节范围筛选"] .arena-scope-toggle');
    expect(chapterButtons).toHaveLength(2);
    expect(wrapper.get('[aria-label="章节范围筛选"]').text()).toContain("初入代码小镇");
    expect(wrapper.get('[aria-label="章节范围筛选"]').text()).toContain("街灯与分支");
    expect(wrapper.text()).not.toContain("背包与容器");
    expect(wrapper.text()).not.toContain("函数封装");
    expect(wrapper.text()).not.toContain("全部开放");
    // Search box stays hidden when accessible KPs <= 12
    expect(wrapper.find('input[aria-label="搜索知识点"]').exists()).toBe(false);

    // Defaults to current chapter 20 (1/2)
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/2 章");
    expect(chapterButtons[0]!.attributes("aria-pressed")).toBe("false");
    expect(chapterButtons[1]!.attributes("aria-pressed")).toBe("true");

    // Clicking "全部已解锁" selects both unlocked chapters and scopes KPs to unlocked chapters only
    const selectAllBtn = wrapper
      .findAll('[aria-label="章节范围快捷选择"] button')
      .find((b) => b.text() === "全部已解锁")!;
    await selectAllBtn.trigger("click");
    expect(selectAllBtn.attributes("aria-pressed")).toBe("true");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 2/2 章");
    // Expand chapter 10 to inspect its KPs alongside chapter 20
    await wrapper.findAll(".arena-scope-disclosure")[0]!.trigger("click");
    const kpChipTexts = wrapper.findAll(".arena-kp-chip").map((b) => b.text());
    expect(kpChipTexts).toContain("变量与输入输出");
    expect(kpChipTexts).toContain("if 分支判断");
    expect(kpChipTexts).not.toContain("列表与栈");
    expect(kpChipTexts).not.toContain("函数返回值");

    // Manually unchecking all chapters avoids confusing "已选 0/2 章" and shows "全部 2 章"
    await chapterButtons[0]!.trigger("click");
    await chapterButtons[1]!.trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("全部 2 章");
    expect(wrapper.text()).not.toContain("已选 0/");
    expect(wrapper.get(".arena-filter-summary").text()).toContain("全部已解锁 2 章");

    // Drawing when unchecked draws from unlocked chapters only and syncs checkboxes to checked
    await wrapper.get(".arena-start-btn").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith(
      "/training-arena/sessions",
      expect.objectContaining({ classroom_id: 5, chapter_ids: [10, 20] }),
    );
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 2/2 章");
    expect(
      wrapper
        .findAll('[aria-label="章节范围筛选"] .arena-scope-toggle')
        .every((b) => b.attributes("aria-pressed") === "true"),
    ).toBe(true);

    // Teacher preview demoPass exposes all chapters; turning demoPass off prunes locked chapters immediately
    session.user!.town_preview = true;
    session.world!.demo_pass = true;
    await flushPromises();
    expect(wrapper.findAll('[aria-label="章节范围筛选"] .arena-scope-toggle')).toHaveLength(4);
    await wrapper
      .findAll('[aria-label="章节范围快捷选择"] button')
      .find((b) => b.text() === "全部已解锁")!
      .trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 4/4 章");
    await wrapper.findAll(".arena-scope-disclosure")[3]!.trigger("click");
    expect(wrapper.findAll(".arena-kp-chip").map((b) => b.text())).toContain("函数返回值");

    session.world!.demo_pass = false;
    await flushPromises();
    expect(wrapper.findAll('[aria-label="章节范围筛选"] .arena-scope-toggle')).toHaveLength(2);
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/2 章");
    expect(wrapper.findAll(".arena-kp-chip").map((b) => b.text())).not.toContain("函数返回值");
  });

  it("maps empty restored chapter_ids ([]) to all visible unlocked chapters without showing 0/N", async () => {
    const session = useSession();
    session.world!.chapters = [
      { id: 10, title: "初入代码小镇", order_index: 1, available: true },
      { id: 20, title: "街灯与分支", order_index: 2, available: true },
      { id: 30, title: "背包与容器", order_index: 3, available: true },
      { id: 40, title: "函数封装", order_index: 4, available: true },
    ];
    session.world!.current_chapter_id = 20;
    session.world!.unlocked_chapter_ids = [10, 20];
    session.taskChapters = [
      makeTaskChapter({ id: 10, title: "初入代码小镇", order_index: 1, completed: true, chapter_cleared: true, tasks: [] }),
      makeTaskChapter({ id: 20, title: "街灯与分支", order_index: 2, completed: false, chapter_cleared: false, tasks: [] }),
      makeTaskChapter({ id: 30, title: "背包与容器", order_index: 3, completed: false, chapter_cleared: false, tasks: [] }),
      makeTaskChapter({ id: 40, title: "函数封装", order_index: 4, completed: false, chapter_cleared: false, tasks: [] }),
    ];

    vi.spyOn(api, "get").mockResolvedValue({
      chapters: [
        { id: 10, title: "初入代码小镇", order_index: 1 },
        { id: 20, title: "街灯与分支", order_index: 2 },
        { id: 30, title: "背包与容器", order_index: 3 },
        { id: 40, title: "函数封装", order_index: 4 },
      ].filter(ch => ch.id <= 20),
      knowledge_points: [
        { id: 101, chapter_id: 10, title: "变量与输入输出" },
        { id: 201, chapter_id: 20, title: "if 分支判断" },
        { id: 301, chapter_id: 30, title: "列表与栈" },
      ],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice", "boolean"],
      active_session: {
        id: "arena-all-unlocked-1",
        filters: { chapter_ids: [], knowledge_point_ids: [], difficulty: null, kinds: [] },
        mode: "arena",
        round_no: 1,
        status: "in_progress",
        grants_stars: false,
        base_round_id: null,
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        items: [
          {
            id: 961,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: qChoice.id,
            knowledge_point_id: 101,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      active_questions: [qChoice],
    } as never);

    const wrapper = mount(TrainingArenaWorkspace, {
      props: { defaultChapterId: 20 },
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Restoring chapter_ids: [] checks all visible unlocked chapters (2/2), never "已选 0/4 章"
    const chapterButtons = wrapper.findAll('[aria-label="章节范围筛选"] .arena-scope-toggle');
    expect(chapterButtons).toHaveLength(2);
    expect(chapterButtons.every((b) => b.attributes("aria-pressed") === "true")).toBe(true);
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 2/2 章");
    expect(wrapper.text()).not.toContain("已选 0/");
    expect(
      wrapper
        .findAll('[aria-label="章节范围快捷选择"] button')
        .find((b) => b.text() === "全部已解锁")!
        .attributes("aria-pressed"),
    ).toBe("true");
    expect(
      wrapper
        .findAll('[aria-label="章节范围快捷选择"] button')
        .find((b) => b.text() === "仅本章")!
        .attributes("aria-pressed"),
    ).toBe("false");
    await wrapper.findAll(".arena-scope-disclosure")[1]!.trigger("click");
    const restoredKps = wrapper.findAll(".arena-kp-chip").map((b) => b.text());
    expect(restoredKps).toContain("变量与输入输出");
    expect(restoredKps).toContain("if 分支判断");
    expect(restoredKps).not.toContain("列表与栈");

    // Quick buttons toggle cleanly between "仅本章" and "全部已解锁"
    await wrapper
      .findAll('[aria-label="章节范围快捷选择"] button')
      .find((b) => b.text() === "仅本章")!
      .trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/2 章");
    expect(chapterButtons[0]!.attributes("aria-pressed")).toBe("false");
    expect(chapterButtons[1]!.attributes("aria-pressed")).toBe("true");

    await wrapper
      .findAll('[aria-label="章节范围快捷选择"] button')
      .find((b) => b.text() === "全部已解锁")!
      .trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 2/2 章");
    expect(chapterButtons.every((b) => b.attributes("aria-pressed") === "true")).toBe(true);
  });

  it("honors a single authorized override even when the world snapshot only knows the first chapter", async () => {
    const session = useSession();
    session.taskChapters = [];
    session.world!.chapters = [
      { id: 10, title: "初入代码小镇", order_index: 1, available: true },
      { id: 20, title: "街灯与分支", order_index: 2, available: true },
      { id: 30, title: "背包与容器", order_index: 3, available: true },
    ];
    session.world!.current_chapter_id = 10;
    session.world!.unlocked_chapter_ids = [10];

    vi.spyOn(api, "get").mockResolvedValue({
      chapters: [
        { id: 10, title: "初入代码小镇", order_index: 1 },
        { id: 20, title: "街灯与分支", order_index: 2 },
        { id: 30, title: "背包与容器", order_index: 3 },
      ].filter(ch => ch.id !== 20),
      knowledge_points: [
        { id: 101, chapter_id: 10, title: "变量与输入输出" },
        { id: 201, chapter_id: 20, title: "if 分支判断" },
      ],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice"],
      active_session: null,
    } as never);

    const wrapper = mount(TrainingArenaWorkspace, {
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(wrapper.findAll('[aria-label="章节范围筛选"] .arena-scope-toggle')).toHaveLength(2);
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/2 章");
    expect(wrapper.text()).toContain("初入代码小镇");
    expect(wrapper.text()).not.toContain("街灯与分支");
    expect(wrapper.text()).toContain("背包与容器");
    expect(wrapper.findAll(".arena-kp-chip").map((b) => b.text())).toContain("变量与输入输出");
    expect(wrapper.findAll(".arena-kp-chip").map((b) => b.text())).not.toContain("if 分支判断");
  });

  it("auto-selects parent chapter when picking a KP under an unselected chapter, supports collapse toggle, and guards against flex compression", async () => {
    const session = useSession();
    session.world!.chapters = [
      { id: 10, title: "初入代码小镇", order_index: 1, available: true },
      { id: 20, title: "街灯与分支", order_index: 2, available: true },
    ];
    session.world!.current_chapter_id = 10;
    session.world!.unlocked_chapter_ids = [10, 20];

    vi.spyOn(api, "get").mockResolvedValue({
      chapters: [
        { id: 10, title: "初入代码小镇", order_index: 1 },
        { id: 20, title: "街灯与分支", order_index: 2 },
      ],
      knowledge_points: [
        { id: 101, chapter_id: 10, title: "print 输出与 f-string 格式化" },
        { id: 201, chapter_id: 20, title: "if 条件分支判断" },
        { id: 202, chapter_id: 20, title: "while 循环控制" },
      ],
      difficulties: ["易", "中", "难"],
      kinds: ["single_choice", "boolean"],
      active_session: null,
    } as never);

    const postSpy = vi.spyOn(api, "post").mockResolvedValue({
      session: {
        id: "arena-auto-chapter-1",
        mode: "arena",
        round_no: 1,
        status: "in_progress",
        grants_stars: false,
        base_round_id: null,
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        items: [
          {
            id: 971,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: qChoice.id,
            knowledge_point_id: 201,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      questions: [qChoice],
      exhausted: false,
    } as never);

    const wrapper = mount(TrainingArenaWorkspace, {
      props: { defaultChapterId: 10 },
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Chapter 10 selected & expanded by default; chapter 20 unselected & collapsed; Reset button disabled at default
    const chapterToggles = wrapper.findAll(".arena-scope-toggle");
    expect(chapterToggles[0]!.attributes("aria-pressed")).toBe("true");
    expect(chapterToggles[1]!.attributes("aria-pressed")).toBe("false");
    const resetBtn = wrapper.findAll(".arena-header-btn").find((b) => b.text() === "重置")!;
    expect(resetBtn.attributes("disabled")).toBeDefined();

    // Expand unselected chapter 20 and select its KP 201 -> chapter 20 auto-checks to prevent 422
    const disclosures = wrapper.findAll(".arena-scope-disclosure");
    await disclosures[1]!.trigger("click");
    const kp201 = wrapper.findAll(".arena-kp-chip").find((b) => b.text() === "if 条件分支判断")!;
    await kp201.trigger("click");

    expect(chapterToggles[1]!.attributes("aria-pressed")).toBe("true");
    expect(kp201.attributes("aria-pressed")).toBe("true");
    expect(resetBtn.attributes("disabled")).toBeUndefined();
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 2/2 章 · 1 点");
    // Chapter 10 now shows dimmed 0/1 badge with honest cross-chapter intersection tooltip
    expect(disclosures[0]!.get(".arena-scope-kp-count").text()).toBe("0/1");
    expect(disclosures[0]!.get(".arena-scope-kp-count").classes()).toContain("is-dimmed");
    expect(disclosures[0]!.attributes("title")).toContain("已在其他章节限定知识点");

    // Submitting sends both chapter IDs alongside KP 201
    await wrapper.get(".arena-start-btn").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith(
      "/training-arena/sessions",
      expect.objectContaining({
        classroom_id: 5,
        chapter_ids: [10, 20],
        knowledge_point_ids: [201],
        batch_size: 5,
      }),
    );

    // Active session exposes collapse/expand toggle for the filter body, and Reset restores default scope
    const collapseBtn = wrapper.findAll(".arena-header-btn").find((b) => b.text() === "收起")!;
    expect(collapseBtn.attributes("aria-expanded")).toBe("true");
    await collapseBtn.trigger("click");
    expect(wrapper.get("#arena-filters-body").attributes("hidden")).toBeDefined();
    expect(collapseBtn.text()).toBe("修改筛选");
    await collapseBtn.trigger("click");
    expect(wrapper.get("#arena-filters-body").attributes("hidden")).toBeUndefined();
    await resetBtn.trigger("click");
    expect(wrapper.get(".arena-filter-count").text()).toBe("已选 1/2 章");
    expect(resetBtn.attributes("disabled")).toBeDefined();

    // Compact viewport auto-collapses the filter body once a session starts
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    const compactWrapper = mount(TrainingArenaWorkspace, {
      props: { defaultChapterId: 10 },
      global: { plugins: [pinia] },
    });
    mounted.push(compactWrapper);
    await flushPromises();
    expect(compactWrapper.get("#arena-filters-body").attributes("hidden")).toBeUndefined();
    await compactWrapper.get(".arena-start-btn").trigger("click");
    await flushPromises();
    expect(compactWrapper.get("#arena-filters-body").attributes("hidden")).toBeDefined();
    expect(compactWrapper.findAll(".arena-header-btn").some((b) => b.text() === "修改筛选")).toBe(true);
  });
});

describe("WorldPage pending_amendment auto-relocation banner", () => {
  it("shows non-panic relocation banner with preserved progress notice and direct Mayor action", async () => {
    const session = useSession();
    session.world!.pending_amendment = {
      chapter_id: 10,
      chapter_title: "变量与表达式",
      activity_ids: ["boss-10"],
      pending_question_count: 2,
    };
    session.amendmentRelocated = true;
    vi.spyOn(session, "refreshTasks").mockResolvedValue();

    const wrapper = mount(WorldPage, { global: { plugins: [pinia] } });
    mounted.push(wrapper);
    await flushPromises();

    // Complete arrival flow so WorldPage exits welcome screen
    wrapper.getComponent({ name: "WorldCanvas" }).vm.$emit("ready", {
      worldX: 100,
      worldY: 100,
      zoom: 1,
    });
    await flushPromises();
    wrapper.getComponent({ name: "ArrivalWelcome" }).vm.$emit("enter-direct");
    await flushPromises();

    const banner = wrapper.get(".amendment-banner");
    expect(banner.text()).toContain("变量与表达式");
    expect(banner.text()).toContain("2 道题更新");
    expect(banner.text()).toContain("你后续章节的星级与解锁进度均已完整保留");

    await banner.get("button.primary").trigger("click");
    await flushPromises();
    expect(session.workspace).toEqual({ kind: "practice", activity_id: "boss-10" });
  });
});

describe("PracticeWorkspace fixed shuffle & programming star hints", () => {
  it("shuffles fixed objective options deterministically on round_no > 1 and updates programming stars with trial hint", async () => {
    const session = useSession();
    const baseOptions = ["选项A", "选项B", "选项C", "选项D", "选项E"];
    const multiOptQuestion: Question = {
      id: "q-shuffle",
      title: "固定单选",
      kind: "single_choice",
      prompt: "请选择",
      options: baseOptions,
      samples: [],
    };
    vi.spyOn(session, "activity").mockResolvedValueOnce({
      id: "obj-fixed",
      chapter_id: 10,
      title: "固定题单",
      kind: "practice",
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed",
      best_stars: 1,
      active_round: {
        id: "round-shuffle-2",
        mode: "standard",
        round_no: 2,
        status: "in_progress",
        grants_stars: true,
        base_round_id: null,
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        items: [
          {
            id: 701,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: "q-shuffle",
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      latest_round: null,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [multiOptQuestion],
    });

    const wObj = mount(PracticeWorkspace, {
      props: { activityId: "obj-fixed" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wObj);
    await flushPromises();
    const renderedValues = wObj.findAll('input[type="radio"]').map((el) => el.attributes("value"));
    expect([...renderedValues].sort()).toEqual([...baseOptions].sort());
    expect(renderedValues).not.toEqual(baseOptions);
    wObj.unmount();

    // Programming practice shows trial-run star hint and updates coding_progress & best_stars
    vi.spyOn(session, "activity").mockResolvedValueOnce({
      id: "prog-1",
      chapter_id: 10,
      title: "编程实战",
      kind: "practice",
      npc_key: "coach",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed",
      best_stars: 0,
      coding_progress: {
        passed_ratio: 0,
        accepted_count: 0,
        total_count: 1,
        by_question: { py1: { passed_count: 0, total_count: 2, accepted: false } },
      },
      questions: [
        {
          id: "py1",
          title: "两数之和",
          kind: "python",
          prompt: "输出两数之和",
          options: [],
          starter_code: "print(1 + 2)",
          samples: [
            { input: "", output: "3" },
            { input: "", output: "3" },
          ],
        },
      ],
    });
    vi.mocked(evaluateBrowserSubmission).mockResolvedValue([
      { input: "", output: "3", stdout: "3\n", stderr: "" },
      { input: "", output: "3", stdout: "3\n", stderr: "" },
    ]);
    vi.spyOn(api, "post").mockResolvedValue({
      id: "sub-py1",
      activity_id: "prog-1",
      question_id: "py1",
      mode: "submit",
      status: "accepted",
      feedback: { source: "browser_practice", passed_count: 2, total_count: 2 },
      created_at: "2026-12-04T00:00:00Z",
      best_stars: 3,
      coding_progress: {
        passed_ratio: 1,
        accepted_count: 1,
        total_count: 1,
        by_question: { py1: { passed_count: 2, total_count: 2, accepted: true } },
      },
    });

    const wProg = mount(PracticeWorkspace, {
      props: { activityId: "prog-1" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true, CodeEditor: true } },
    });
    mounted.push(wProg);
    await flushPromises();
    expect(wProg.text()).not.toContain("试运行不计星，提交本题才计");
    expect(wProg.find(".coding-trial-star-hint").exists()).toBe(false);
    await wProg.findAll("button").find((b) => b.text() === "提交代码")!.trigger("click");
    await flushPromises();
    expect(wProg.text()).toContain("已通过 1 / 1 题");
    expect(wProg.text()).toContain("100%");
    expect(activeCelebration.value).toMatchObject({
      source: "programming",
      tier: "star3",
      stars: 3,
      prevStars: 0,
      bossUnlocked: false,
      title: "编程练习 · 升至 ★★★",
    });
    expect(notices.value.some((n) => n.text.includes("编程练习升星"))).toBe(false);
  });

  it("triggers a single merged boss_unlock celebration when objective settlement crosses the chapter star threshold", async () => {
    const session = useSession();
    const qBossTrigger: Question = {
      id: "q-boss-trigger",
      title: "达标最后一题",
      kind: "boolean",
      prompt: "len([1, 2]) == 2",
      options: [],
      samples: [],
    };
    const chapterBefore = makeTaskChapter({
      id: 10,
      title: "变量与表达式",
      order_index: 1,
      earned_stars: 4,
      threshold_stars: 6,
      boss_unlocked: false,
      tasks: [
        makeChapterTask({
          id: "obj-threshold",
          activity_id: "obj-threshold",
          title: "客观题冲刺",
          kind: "objective",
          stars: 1,
        }),
        makeChapterTask({
          id: "boss-10",
          activity_id: "boss-10",
          title: "第一章镇长考核",
          kind: "assessment",
          locked: true,
        }),
      ],
    });
    session.taskChapters = [chapterBefore];

    const settledActivityPayload = {
      id: "obj-threshold",
      chapter_id: 10,
      title: "客观题冲刺",
      kind: "practice" as const,
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed" as const,
      best_stars: 3,
      active_round: null,
      latest_round: {
        id: "round-boss-1",
        mode: "standard" as const,
        round_no: 1,
        status: "completed" as const,
        grants_stars: true,
        base_round_id: null,
        correct_count: 1,
        total_count: 1,
        answered_count: 1,
        stars_earned: 3,
        items: [
          {
            id: 951,
            position: 0,
            slot_index: 0,
            depth: 0 as const,
            parent_item_id: null,
            question_id: qBossTrigger.id,
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "accepted" as const,
            submission_id: "sub-boss-1",
          },
        ],
      },
      can_restart: true,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [qBossTrigger],
    };
    vi.spyOn(session, "activity")
      .mockResolvedValueOnce({
        ...settledActivityPayload,
        best_stars: 1,
        active_round: {
          id: "round-boss-1",
          mode: "standard",
          round_no: 1,
          status: "in_progress",
          grants_stars: true,
          base_round_id: null,
          correct_count: 0,
          total_count: 1,
          answered_count: 0,
          stars_earned: 0,
          items: [
            {
              id: 951,
              position: 0,
              slot_index: 0,
              depth: 0,
              parent_item_id: null,
              question_id: qBossTrigger.id,
              knowledge_point_id: null,
              source_material_id: null,
              source_page_no: null,
              status: "unanswered",
              submission_id: null,
            },
          ],
        },
        latest_round: null,
        can_restart: false,
      })
      .mockResolvedValue(settledActivityPayload);
    vi.spyOn(session, "refreshTasks").mockImplementation(async () => {
      session.taskChapters = [
        makeTaskChapter({
          ...chapterBefore,
          earned_stars: 6,
          threshold_stars: 6,
          boss_unlocked: true,
          tasks: [
            makeChapterTask({
              id: "obj-threshold",
              activity_id: "obj-threshold",
              title: "客观题冲刺",
              kind: "objective",
              stars: 3,
              completed: true,
            }),
            makeChapterTask({
              id: "boss-10",
              activity_id: "boss-10",
              title: "第一章镇长考核",
              kind: "assessment",
              locked: false,
            }),
          ],
        }),
      ];
    });
    vi.spyOn(api, "post").mockResolvedValue({
      id: "sub-boss-1",
      activity_id: "obj-threshold",
      question_id: qBossTrigger.id,
      mode: "submit",
      status: "accepted",
      feedback: { detail: "回答正确" },
      created_at: "2026-12-05T00:00:00Z",
      round_settled: true,
      stars_earned: 3,
      best_stars: 3,
      chapter_stars: 6,
    } as never);

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "obj-threshold" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wrapper);
    await flushPromises();

    await wrapper.get('input[value="true"]').setValue();
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();

    expect(activeCelebration.value).toMatchObject({
      source: "objective",
      tier: "boss_unlock",
      stars: 3,
      prevStars: 1,
      bossUnlocked: true,
      title: "章节考试已开启",
      subtitle: "客观题练习升至 ★★★ · 本章星数 6 / 6★",
    });
    expect(notices.value).toHaveLength(0);
  });

  it("auto-starts a fresh round with updated questions and preserves best_stars when entering fixed practice with latest_round abandoned", async () => {
    const session = useSession();
    const staleQuestion: Question = {
      id: "q-old-1",
      title: "旧题单题目",
      kind: "boolean",
      prompt: "这是改题前的旧题干",
      options: [],
      samples: [],
    };
    const updatedQuestion: Question = {
      id: "q-new-1",
      title: "新题单题目",
      kind: "single_choice",
      prompt: "教师更新后的最新题目，请选择正确答案",
      options: ["Python 3", "Python 1"],
      samples: [],
    };

    vi.spyOn(session, "activity").mockResolvedValueOnce({
      id: "obj-fixed-edited",
      chapter_id: 10,
      title: "固定客观题练习",
      kind: "practice",
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed",
      best_stars: 2,
      active_round: null,
      latest_round: {
        id: "round-abandoned-1",
        mode: "standard",
        round_no: 1,
        status: "abandoned",
        grants_stars: true,
        base_round_id: null,
        correct_count: 1,
        total_count: 2,
        answered_count: 1,
        stars_earned: 0,
        items: [
          {
            id: 801,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: staleQuestion.id,
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      can_restart: true,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [staleQuestion],
    });

    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/activities/obj-fixed-edited/rounds") {
        return {
          round: {
            id: "round-fresh-2",
            mode: "standard",
            round_no: 2,
            status: "in_progress",
            grants_stars: true,
            base_round_id: null,
            correct_count: 0,
            total_count: 1,
            answered_count: 0,
            stars_earned: 0,
            items: [
              {
                id: 811,
                position: 0,
                slot_index: 0,
                depth: 0,
                parent_item_id: null,
                question_id: updatedQuestion.id,
                knowledge_point_id: null,
                source_material_id: null,
                source_page_no: null,
                status: "unanswered",
                submission_id: null,
              },
            ],
          },
          questions: [updatedQuestion],
          best_stars: 2,
        } as never;
      }
      if (path === "/submissions") {
        return {
          id: "sub-fresh-1",
          activity_id: "obj-fixed-edited",
          question_id: updatedQuestion.id,
          mode: "submit",
          status: "accepted",
          feedback: { detail: "回答正确" },
          created_at: "2026-12-04T00:00:00Z",
          round_settled: true,
          stars_earned: 3,
          best_stars: 3,
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "obj-fixed-edited" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wrapper);
    await flushPromises();

    // Automatically opens a new standard round with latest questions
    expect(postSpy).toHaveBeenCalledWith("/activities/obj-fixed-edited/rounds", {
      classroom_id: 5,
      mode: "standard",
    });
    expect(wrapper.get(".round-restart-banner").text()).toContain("题单已更新，已为你开启新一轮");
    expect(notices.value.some((n) => n.text === "题单已更新，已为你开启新一轮")).toBe(true);
    expect(wrapper.text()).toContain("教师更新后的最新题目");
    expect(wrapper.text()).not.toContain("这是改题前的旧题干");
    expect(wrapper.get(".practice-goal-summary .star-rating").attributes("aria-label")).toBe(
      "已获 2 / 3 星",
    );
    expect(wrapper.get(".practice-goal-summary").text()).toContain("2/3");

    // Answering submits against the fresh round & item
    await wrapper.get('input[value="Python 3"]').setValue();
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();
    expect(postSpy).toHaveBeenCalledWith(
      "/submissions",
      expect.objectContaining({
        classroom_id: 5,
        activity_id: "obj-fixed-edited",
        question_id: updatedQuestion.id,
        round_id: "round-fresh-2",
        round_item_id: 811,
      }),
    );
  });

  it("hides stale abandoned items and allows manual retry when auto-opening a new round fails", async () => {
    const session = useSession();
    const staleQuestion: Question = {
      id: "q-old-err",
      title: "已废弃旧题",
      kind: "boolean",
      prompt: "不应展示的废弃轮次旧题",
      options: [],
      samples: [],
    };
    const updatedQuestion: Question = {
      id: "q-new-retry",
      title: "重试后新题",
      kind: "boolean",
      prompt: "手动重试后加载出的最新题目",
      options: [],
      samples: [],
    };

    vi.spyOn(session, "activity").mockResolvedValueOnce({
      id: "obj-fixed-retry",
      chapter_id: 10,
      title: "改题重试练习",
      kind: "practice",
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed",
      best_stars: 1,
      active_round: null,
      latest_round: {
        id: "round-abandoned-err",
        mode: "standard",
        round_no: 1,
        status: "abandoned",
        grants_stars: true,
        base_round_id: null,
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        items: [
          {
            id: 821,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: staleQuestion.id,
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "unanswered",
            submission_id: null,
          },
        ],
      },
      can_restart: true,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [staleQuestion],
    });

    const postSpy = vi
      .spyOn(api, "post")
      .mockRejectedValueOnce(new Error("网络波动，开轮失败"))
      .mockResolvedValueOnce({
        round: {
          id: "round-retried-2",
          mode: "standard",
          round_no: 2,
          status: "in_progress",
          grants_stars: true,
          base_round_id: null,
          correct_count: 0,
          total_count: 1,
          answered_count: 0,
          stars_earned: 0,
          items: [
            {
              id: 822,
              position: 0,
              slot_index: 0,
              depth: 0,
              parent_item_id: null,
              question_id: updatedQuestion.id,
              knowledge_point_id: null,
              source_material_id: null,
              source_page_no: null,
              status: "unanswered",
              submission_id: null,
            },
          ],
        },
        questions: [updatedQuestion],
        best_stars: 1,
      } as never);

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "obj-fixed-retry" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(postSpy).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain("网络波动，开轮失败");
    expect(wrapper.text()).not.toContain("不应展示的废弃轮次旧题");
    expect(wrapper.text()).toContain("按最新题单开始新一轮");

    await wrapper.get(".learning-empty button.primary").trigger("click");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain("手动重试后加载出的最新题目");
  });

  it("auto-starts a fresh round if mid-round submission hits 409 because teacher updated the fixed list", async () => {
    const session = useSession();
    const oldQuestion: Question = {
      id: "q-mid-old",
      title: "进行中旧题",
      kind: "boolean",
      prompt: "旧题内容",
      options: [],
      samples: [],
    };
    const newQuestion: Question = {
      id: "q-mid-new",
      title: "热更新新题",
      kind: "boolean",
      prompt: "教师中途改题后的新题内容",
      options: [],
      samples: [],
    };

    const baseActivity = {
      id: "obj-mid-edit",
      chapter_id: 10,
      title: "中途改题练习",
      kind: "practice" as const,
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed" as const,
      best_stars: 1,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [oldQuestion],
    };

    vi.spyOn(session, "activity")
      .mockResolvedValueOnce({
        ...baseActivity,
        active_round: {
          id: "round-mid-1",
          mode: "standard",
          round_no: 1,
          status: "in_progress",
          grants_stars: true,
          base_round_id: null,
          correct_count: 0,
          total_count: 1,
          answered_count: 0,
          stars_earned: 0,
          items: [
            {
              id: 831,
              position: 0,
              slot_index: 0,
              depth: 0,
              parent_item_id: null,
              question_id: oldQuestion.id,
              knowledge_point_id: null,
              source_material_id: null,
              source_page_no: null,
              status: "unanswered",
              submission_id: null,
            },
          ],
        },
        latest_round: null,
      })
      .mockResolvedValueOnce({
        ...baseActivity,
        active_round: null,
        latest_round: {
          id: "round-mid-1",
          mode: "standard",
          round_no: 1,
          status: "abandoned",
          grants_stars: true,
          base_round_id: null,
          correct_count: 0,
          total_count: 1,
          answered_count: 0,
          stars_earned: 0,
          items: [],
        },
        can_restart: true,
      });

    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/submissions") {
        throw new ApiError(409, "本题已锁定");
      }
      if (path === "/activities/obj-mid-edit/rounds") {
        return {
          round: {
            id: "round-mid-2",
            mode: "standard",
            round_no: 2,
            status: "in_progress",
            grants_stars: true,
            base_round_id: null,
            correct_count: 0,
            total_count: 1,
            answered_count: 0,
            stars_earned: 0,
            items: [
              {
                id: 832,
                position: 0,
                slot_index: 0,
                depth: 0,
                parent_item_id: null,
                question_id: newQuestion.id,
                knowledge_point_id: null,
                source_material_id: null,
                source_page_no: null,
                status: "unanswered",
                submission_id: null,
              },
            ],
          },
          questions: [newQuestion],
          best_stars: 1,
        } as never;
      }
      throw new Error(`Unexpected POST ${path}`);
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "obj-mid-edit" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wrapper);
    await flushPromises();

    await wrapper.get('input[value="true"]').setValue();
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();

    expect(postSpy).toHaveBeenCalledWith("/activities/obj-mid-edit/rounds", {
      classroom_id: 5,
      mode: "standard",
    });
    expect(wrapper.find(".error").exists()).toBe(false);
    expect(wrapper.get(".round-restart-banner").text()).toContain("题单已更新，已为你开启新一轮");
    expect(wrapper.text()).toContain("教师中途改题后的新题内容");
  });

  it("keeps showing settlement card without auto-opening a new round when latest_round is completed", async () => {
    const session = useSession();
    const doneQuestion: Question = {
      id: "q-done-1",
      title: "已完成题",
      kind: "boolean",
      prompt: "已结算题目",
      options: [],
      samples: [],
    };
    vi.spyOn(session, "activity").mockResolvedValueOnce({
      id: "obj-completed-1",
      chapter_id: 10,
      title: "已结算练习",
      kind: "practice",
      npc_key: "professor",
      role: null,
      assistant_allowed: false,
      practice_mode: "fixed",
      best_stars: 3,
      active_round: null,
      latest_round: {
        id: "round-done-1",
        mode: "standard",
        round_no: 1,
        status: "completed",
        grants_stars: true,
        base_round_id: null,
        correct_count: 1,
        total_count: 1,
        answered_count: 1,
        stars_earned: 3,
        items: [
          {
            id: 841,
            position: 0,
            slot_index: 0,
            depth: 0,
            parent_item_id: null,
            question_id: doneQuestion.id,
            knowledge_point_id: null,
            source_material_id: null,
            source_page_no: null,
            status: "accepted",
            submission_id: "sub-done-1",
          },
        ],
      },
      can_restart: true,
      can_weak_recovery: false,
      repairable_count: 0,
      questions: [doneQuestion],
    });
    const postSpy = vi.spyOn(api, "post");

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "obj-completed-1" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(postSpy).not.toHaveBeenCalled();
    expect(wrapper.find(".round-settlement-card").exists()).toBe(true);
    expect(wrapper.find(".round-restart-banner").exists()).toBe(false);
  });
});

describe("LessonWorkspace video reference isolation", () => {
  it("renders video player without sending any reading heartbeats", async () => {
    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/301?")) {
        return {
          id: 301,
          chapter_id: 10,
          title: "导学视频",
          kind: "video",
          status: "ready",
          media_url: "/materials/301/file",
          duration_seconds: 120,
          pages: [],
        } as never;
      }
      if (path.startsWith("/assistant/status")) {
        return { available: true, reason: "" } as never;
      }
      throw new Error(`Unexpected GET ${path}`);
    });
    vi.spyOn(api, "blob").mockResolvedValue(new Blob(["video"]));
    URL.createObjectURL = vi.fn(() => "blob:video-url");
    URL.revokeObjectURL = vi.fn();
    const postSpy = vi.spyOn(api, "post");

    const wrapper = mount(LessonWorkspace, {
      props: { materialId: 301, chapterId: 10 },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    mounted.push(wrapper);
    await flushPromises();

    expect(wrapper.find("video").exists()).toBe(true);
    expect(postSpy).not.toHaveBeenCalled();
  });
});
