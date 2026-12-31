import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent, h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import PracticeWorkspace from "../src/features/practice/PracticeWorkspace.vue";
import ToastLayer from "../src/shared/ToastLayer.vue";
import { useUiPreferences } from "../src/shared/uiPreferences";
import { useSession } from "../src/shared/session";
import { api, ApiError, notices } from "../src/shared/api";
import * as pythonRunner from "../src/features/practice/pythonRunner";
import type {
  ActivityKind,
  AssessmentAttempt,
  AssessmentAnswer,
  PracticeRoundPayload,
  Submission,
} from "../src/shared/types";

function setup(kind: ActivityKind = "assessment") {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  vi.spyOn(session, "refreshTasks").mockResolvedValue();
  session.user = { id: 1, name: "测试居民", student_id: "124639931179929", role: "student" };
  session.classroomId = 2;
  session.world = {
    default_role: null,
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    chapters: [],
    flags: [],
  };
  const questions = ["q1", "q2"].map((id) => ({
    id,
    title: id,
    kind: "boolean" as const,
    prompt: `判断 ${id}`,
    options: [],
    samples: [],
  }));
  vi.spyOn(session, "activity").mockResolvedValue({
    id: "test",
    chapter_id: 179,
    title: "测验",
    kind,
    npc_key: kind === "assessment" ? "mayor" : "professor",
    role: null,
    assistant_allowed: false,
    practice_mode: kind === "practice" ? "fixed" : undefined,
    best_stars: 0,
    questions,
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  return { pinia, session };
}

function makeRound(
  items: Partial<PracticeRoundPayload["items"][number]>[] = [],
  overrides: Partial<PracticeRoundPayload> = {},
): PracticeRoundPayload {
  const full = items.map((partial, idx) => ({
    id: 100 + idx,
    position: idx,
    slot_index: idx,
    depth: 0 as const,
    parent_item_id: null,
    question_id: `q${idx + 1}`,
    knowledge_point_id: null,
    source_material_id: null,
    source_page_no: null,
    status: "unanswered" as const,
    submission_id: null,
    ...partial,
  }));
  return {
    id: "round-1",
    mode: "standard",
    round_no: 1,
    status: full.every((i) => i.status !== "unanswered") ? "completed" : "in_progress",
    grants_stars: true,
    base_round_id: null,
    correct_count: full.filter((i) => i.status === "accepted").length,
    total_count: full.length,
    answered_count: full.filter((i) => i.status !== "unanswered").length,
    stars_earned: 0,
    items: full,
    ...overrides,
  };
}

function paper(overrides: Partial<AssessmentAttempt> = {}): AssessmentAttempt {
  return {
    id: null,
    status: "draft",
    revision: 0,
    locked: false,
    question_ids: ["q1", "q2"],
    answers: [],
    results: [],
    correct_count: 0,
    total: 2,
    score: null,
    max_score: 100,
    completed: false,
    passed: false,
    ...overrides,
  };
}

function result(id: string, status: Submission["status"], extra: Partial<Submission> = {}): Submission {
  return {
    id: `submission-${id}`,
    activity_id: "test",
    question_id: id,
    mode: "submit",
    status,
    feedback: { detail: status === "accepted" ? "回答正确" : "请重新思考" },
    created_at: "2026-11-08T00:00:00Z",
    ...extra,
  };
}

async function ackBossBriefing(wrapper: VueWrapper) {
  if (wrapper.find(".boss-briefing-card").exists()) {
    await wrapper.get(".boss-ack-checkbox input").setValue(true);
    await wrapper.get(".boss-briefing-actions button.primary").trigger("click");
    await flushPromises();
  }
}

afterEach(async () => {
  await flushPromises();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("assessment and practice presentation", () => {
  it("discards pending assistant hydration when switching from practice to a reopened assessment", async () => {
    const { pinia, session } = setup("practice");
    const practice = await session.activity("test");
    vi.mocked(session.activity).mockImplementation(async id => id === "test"
      ? { ...practice, active_round: makeRound([{}]), assistant_allowed: true }
      : { ...practice, id, kind: "assessment", assistant_allowed: true });
    sessionStorage.setItem("assistant:1:2:test", "previous-conversation");
    let finishStatus!: (value: unknown) => void;
    const get = vi.spyOn(api, "get").mockImplementation(async path => {
      if (path === "/assistant/status") return new Promise(resolve => { finishStatus = resolve; }) as never;
      return paper({ id: "amended", status: "reopened", editable_question_ids: ["q2"] }) as never;
    });
    const post = vi.spyOn(api, "post");
    const wrapper = mount(PracticeWorkspace, { props: { activityId: "test" }, global: { plugins: [pinia] } });
    try {
      await flushPromises();
      await wrapper.get("#learning-support-test-assistant-tab").trigger("click");
      await flushPromises();
      await wrapper.setProps({ activityId: "exam" });
      await flushPromises();
      finishStatus({ available: true, reason: "" });
      await flushPromises();
      expect(wrapper.find(".reopened-assessment-banner").exists()).toBe(true);
      expect(wrapper.find('[id$="-assistant-tab"]').exists()).toBe(false);
      expect([...get.mock.calls, ...post.mock.calls].some(([path]) => path.startsWith("/assistant/sessions"))).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
  it.each([false, true])(
    "allows the next practice question after a correct answer (automatic %s)",
    async (automatic) => {
      const { pinia, session } = setup("practice");
      if (!automatic) useUiPreferences().autoAdvancePractice = false;
      const base = await session.activity("test");
      vi.mocked(session.activity).mockResolvedValue({
        ...base,
        active_round: makeRound([
          { id: 101, question_id: "q1" },
          { id: 102, question_id: "q2" },
        ]),
      });
      vi.spyOn(api, "post").mockResolvedValue(result("q1", "accepted"));
      const w = mount(PracticeWorkspace, {
        props: { activityId: "test" },
        global: { plugins: [pinia], stubs: { AssistantPanel: true } },
      });
      try {
        await flushPromises();
        await w.get('input[value="true"]').setValue();
        await w.get(".submission-actions button").trigger("click");
        await flushPromises();
        if (!automatic) {
          expect(w.get(".practice-question-heading h3").text()).toContain("q1");
          const next = w.findAll(".practice-question-card button").filter(button => button.text().trim() === "下一题");
          expect(next).toHaveLength(1);
          await next[0]!.trigger("click");
        }
        expect(w.get(".practice-question-heading h3").text()).toContain("q2");
      } finally {
        w.unmount();
      }
    },
  );

  it("mounts depth-1 same-page consolidation right below a wrong knowledge item, locks parent, and settles with weak-recovery option", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const [first, extra] = activity.questions;
    const initialRound = makeRound([
      {
        id: 201,
        position: 0,
        slot_index: 0,
        depth: 0,
        question_id: first!.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 5,
      },
    ]);
    const settledRound = makeRound(
      [
        {
          id: 201,
          position: 0,
          slot_index: 0,
          depth: 0,
          question_id: first!.id,
          knowledge_point_id: 7,
          source_material_id: 30,
          source_page_no: 5,
          status: "wrong",
          submission_id: "submission-q1",
        },
        {
          id: 202,
          position: 1,
          slot_index: 0,
          depth: 1,
          parent_item_id: 201,
          question_id: extra!.id,
          knowledge_point_id: 7,
          source_material_id: 30,
          source_page_no: 5,
          status: "accepted",
          submission_id: "submission-q2",
        },
      ],
      { status: "completed", stars_earned: 1 },
    );
    const initial = {
      ...activity,
      practice_mode: "knowledge" as const,
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [first!],
      active_round: initialRound,
      latest_round: null,
      best_stars: 0,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      weak_knowledge_points: [],
    };
    vi.mocked(session.activity)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({
        ...initial,
        questions: [first!, extra!],
        active_round: null,
        latest_round: settledRound,
        best_stars: 1,
        can_restart: true,
        can_weak_recovery: true,
        repairable_count: 1,
        weak_knowledge_points: [{ id: 7, title: "条件判断", wrong_count: 1 }],
      });

    vi.spyOn(api, "post")
      .mockResolvedValueOnce(
        result(first!.id, "wrong_answer", {
          feedback: {
            detail: "回答错误",
            correct_answer: "错误",
            explanation: "条件判断注意边界",
            source_material_id: 30,
            source_page_no: 5,
          },
          appended_item: {
            id: 202,
            position: 1,
            slot_index: 0,
            depth: 1,
            parent_item_id: 201,
            question_id: extra!.id,
            knowledge_point_id: 7,
            source_material_id: 30,
            source_page_no: 5,
            status: "unanswered",
            submission_id: null,
          },
          appended_question: extra!,
          round_settled: false,
          stars_earned: 0,
          best_stars: 0,
        }),
      )
      .mockResolvedValueOnce(
        result(extra!.id, "accepted", {
          round_settled: true,
          stars_earned: 1,
          best_stars: 1,
        }),
      );

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      await wrapper.get('input[value="true"]').setValue();
      await wrapper.get(".submission-actions button").trigger("click");
      await flushPromises();

      // Parent item is now locked, shows explanation + review slide CTA, and depth-1 consolidation mounts right below!
      expect(wrapper.get(".submission-explanation").text()).toContain("正确答案：错误");
      expect(wrapper.get(".submission-review-btn").text()).toContain("回看第 5 页课件");
      const consolidation = wrapper.get(".consolidation-followup-card");
      expect(consolidation.text()).toContain("第 5 页同页巩固");
      expect(consolidation.text()).toContain("继续做巩固题");
      expect(wrapper.get('nav[aria-label="条件判断题目列表"]').findAll(".question-list-title").map((row) => row.text())).toEqual([
        "1. q1",
        "q2",
      ]);
      expect(consolidation.get("h3").text()).toBe("q2");

      // Answer the inline consolidation item -> settles round and renders settlement card
      await consolidation.get('input[value="true"]').setValue();
      await consolidation.get(".submission-actions button").trigger("click");
      await flushPromises();

      const settlement = wrapper.get(".round-settlement-card");
      expect(settlement.text()).toContain("50%");
      expect(settlement.text()).toContain("薄弱知识点");
      expect(settlement.text()).toContain("条件判断");
      expect(settlement.text()).toContain("薄弱点补星（修复 1 道错题 → 冲更高星）");
    } finally {
      wrapper.unmount();
    }
  });

  it("distinguishes same-KP fallback consolidation copy, syncs assistantState to inline consolidation, routes review CTA, and shows fallback badge standalone", async () => {
    const { pinia, session } = setup("practice");
    const navigateSpy = vi.spyOn(session, "navigate");
    const activity = await session.activity("test");
    const [first, fallbackExtra] = activity.questions;
    const third = { ...first!, id: "q3", title: "后续原题", prompt: "判断 q3" };
    const initialRound = makeRound([
      {
        id: 201,
        position: 0,
        slot_index: 0,
        depth: 0,
        question_id: first!.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 5,
      },
      {
        id: 203,
        position: 1,
        slot_index: 1,
        depth: 0,
        question_id: third.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 6,
      },
    ]);
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      assistant_allowed: true,
      practice_mode: "knowledge",
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [first!, third],
      active_round: initialRound,
      latest_round: null,
      best_stars: 0,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      weak_knowledge_points: [],
    });

    vi.spyOn(api, "post")
      .mockResolvedValueOnce(
        result(first!.id, "wrong_answer", {
          feedback: {
            detail: "回答错误",
            correct_answer: "错误",
            explanation: "先复习第 5 页概念",
            source_material_id: 30,
            source_page_no: 5,
          },
          appended_item: {
            id: 202,
            position: 1,
            slot_index: 0,
            depth: 1,
            parent_item_id: 201,
            question_id: fallbackExtra!.id,
            knowledge_point_id: 7,
            source_material_id: 30,
            source_page_no: 9,
            status: "unanswered",
            submission_id: null,
          },
          appended_question: fallbackExtra!,
          round_settled: false,
          stars_earned: 0,
          best_stars: 0,
        }),
      )
      .mockResolvedValueOnce(
        result(fallbackExtra!.id, "wrong_answer", {
          feedback: {
            detail: "回答错误",
            correct_answer: "正确",
            explanation: "请回看第 9 页例题",
            source_material_id: 30,
            source_page_no: 9,
          },
          round_settled: false,
          stars_earned: 0,
          best_stars: 0,
        }),
      );

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      await wrapper.get('input[value="true"]').setValue();
      await wrapper.get(".submission-actions button").trigger("click");
      await flushPromises();

      const consolidation = wrapper.get(".consolidation-followup-card");
      expect(consolidation.attributes("aria-label")).toBe("同知识点巩固题");
      expect(consolidation.get(".consolidation-followup-badge").text()).toBe("同知识点巩固 · 第 9 页");
      expect(consolidation.get(".consolidation-followup-prompt").text()).toBe(
        "本页暂无更多题目，换一道同知识点的关联题（第 9 页）巩固一下吧！",
      );
      expect(consolidation.text()).not.toContain("同页巩固");

      // Right-side LearningSupportPanel receives assistantState bound to the inline consolidation item
      const support = wrapper.getComponent({ name: "LearningSupportPanel" });
      expect(support.props("assistantState")).toEqual({
        question_id: fallbackExtra!.id,
        round_id: "round-1",
        round_item_id: 202,
        answer: "",
        code: "",
      });

      // Focusing back on the parent card while consolidation is still unanswered switches assistantState back to parent
      await wrapper.findAll(".practice-question-card")[0]!.trigger("focusin");
      expect(support.props("assistantState")).toMatchObject({
        question_id: first!.id,
        round_item_id: 201,
      });

      // Focusing or answering inside the inline consolidation card switches assistantState right back to consolidation
      await consolidation.trigger("focusin");
      expect(support.props("assistantState")).toMatchObject({
        question_id: fallbackExtra!.id,
        round_item_id: 202,
      });

      // Selecting an answer and submitting wrong keeps assistantState on the consolidation item and shows review CTA
      await consolidation.get('input[value="false"]').setValue();
      expect(support.props("assistantState")).toEqual({
        question_id: fallbackExtra!.id,
        round_id: "round-1",
        round_item_id: 202,
        answer: "false",
        code: "",
      });

      await consolidation.get(".submission-actions button").trigger("click");
      await flushPromises();

      expect(support.props("assistantState")).toEqual({
        question_id: fallbackExtra!.id,
        round_id: "round-1",
        round_item_id: 202,
        answer: "false",
        code: "",
      });

      const actions = consolidation.findAll(".submission-review-actions button");
      expect(actions.map((action) => action.text())).toEqual(
        expect.arrayContaining(["再问问 AI 助教", "回看第 9 页课件"]),
      );
      await actions.find((action) => action.text() === "回看第 9 页课件")!.trigger("click");
      expect(navigateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "material",
          material_id: 30,
          page_no: 9,
        }),
      );

      // Consolidation stays attached to parent Q1 (not a standalone page); Q2 keeps number 2.
      const listButtons = wrapper.get('nav[aria-label="条件判断题目列表"]').findAll("button");
      expect(listButtons.map((btn) => btn.get(".question-list-title").text())).toEqual([
        "1. q1",
        "q2",
        "2. 后续原题",
      ]);

      // Clicking Next on Q1 skips inline consolidation and goes directly to Q2; Prev on Q2 returns directly to Q1.
      await wrapper.get('.question-footer-actions button:last-child').trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-card h3").text()).toBe("2. 后续原题");
      expect(wrapper.find(".consolidation-followup-card").exists()).toBe(false);

      await wrapper.get('.question-footer-actions button:first-child').trigger("click");
      await flushPromises();
      expect(wrapper.findAll(".practice-question-card")[0]!.get("h3").text()).toBe("1. q1");
      expect(wrapper.find(".consolidation-followup-card").exists()).toBe(true);

      // Jump to Q2, then click the consolidation item in the right sidebar -> switches to Q1 and scrolls/focuses inline consolidation!
      await listButtons[2]!.trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-card h3").text()).toBe("2. 后续原题");

      const scrollSpy = vi.fn();
      const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = scrollSpy;
      try {
        await listButtons[1]!.trigger("click");
        await flushPromises();

        expect(wrapper.findAll(".practice-question-card")[0]!.get("h3").text()).toBe("1. q1");
        const focusedConsolidation = wrapper.get(".consolidation-followup-card");
        expect(focusedConsolidation.get(".consolidation-followup-badge").text()).toBe("同知识点巩固 · 第 9 页");
        expect(focusedConsolidation.get(".consolidation-followup-badge").text()).not.toContain("同页巩固");
        expect(scrollSpy).toHaveBeenCalled();
        expect(listButtons[1]!.attributes("aria-current")).toBe("step");
        expect(listButtons[0]!.attributes("aria-current")).toBeUndefined();
        expect(support.props("assistantState")).toMatchObject({
          question_id: fallbackExtra!.id,
          round_item_id: 202,
        });
      } finally {
        HTMLElement.prototype.scrollIntoView = origScrollIntoView;
      }

      // Clicking parent Q1 in the sidebar highlights Q1 and binds assistantState back to parent; focusin on consolidation re-binds it.
      await listButtons[0]!.trigger("click");
      await flushPromises();
      expect(listButtons[0]!.attributes("aria-current")).toBe("step");
      expect(listButtons[1]!.attributes("aria-current")).toBeUndefined();
      expect(support.props("assistantState")).toMatchObject({
        question_id: first!.id,
        round_item_id: 201,
      });
      await wrapper.get(".consolidation-followup-card").trigger("focusin");
      expect(listButtons[1]!.attributes("aria-current")).toBe("step");
      expect(support.props("assistantState")).toMatchObject({
        question_id: fallbackExtra!.id,
        round_item_id: 202,
      });
    } finally {
      wrapper.unmount();
    }
  });

  it("does not label cross-material same page number consolidation as same-page", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const [first, crossMaterialExtra] = activity.questions;
    const round = makeRound([
      {
        id: 211,
        position: 0,
        slot_index: 0,
        depth: 0,
        question_id: first!.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 5,
        status: "wrong",
        submission_id: "sub-211",
      },
      {
        id: 212,
        position: 1,
        slot_index: 0,
        depth: 1,
        parent_item_id: 211,
        question_id: crossMaterialExtra!.id,
        knowledge_point_id: 7,
        source_material_id: 31,
        source_page_no: 5,
        status: "unanswered",
        submission_id: null,
      },
    ]);
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      practice_mode: "knowledge",
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [first!, crossMaterialExtra!],
      active_round: round,
      latest_round: null,
      best_stars: 0,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      weak_knowledge_points: [],
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test", initialQuestion: 1 },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();

      const consolidation = wrapper.get(".consolidation-followup-card");
      expect(consolidation.attributes("aria-label")).toBe("同知识点巩固题");
      expect(consolidation.get(".consolidation-followup-badge").text()).toBe("同知识点巩固 · 第 5 页");
      expect(consolidation.get(".consolidation-followup-prompt").text()).toBe(
        "本页暂无更多题目，换一道同知识点的关联题（第 5 页）巩固一下吧！",
      );
      expect(consolidation.text()).not.toContain("同页巩固");

      // Clicking the depth-1 consolidation item in the sidebar keeps it inline on parent Q1 and avoids false "同页巩固"
      const listButtons = wrapper.get('nav[aria-label="条件判断题目列表"]').findAll("button");
      await listButtons[1]!.trigger("click");
      await flushPromises();

      const inlineAfterClick = wrapper.get(".consolidation-followup-card");
      expect(inlineAfterClick.get(".consolidation-followup-badge").text()).toBe("同知识点巩固 · 第 5 页");
      expect(inlineAfterClick.get(".consolidation-followup-badge").text()).not.toContain("同页巩固");
      expect(listButtons[1]!.attributes("aria-current")).toBe("step");
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps primary numbering 1..3 across toolbar, quick-jump, auto-advance, and resume focus when consolidation is unanswered", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const q1 = { ...activity.questions[0]!, id: "q1", title: "第一题原题" };
    const q1Fix = { ...activity.questions[1]!, id: "q1-fix", title: "第一题巩固题" };
    const q2 = { ...activity.questions[0]!, id: "q2", title: "第二题原题" };
    const q3 = { ...activity.questions[0]!, id: "q3", title: "第三题原题" };
    const round = makeRound([
      {
        id: 301,
        position: 0,
        slot_index: 0,
        depth: 0,
        question_id: q1.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 5,
        status: "wrong",
        submission_id: "sub-301",
      },
      {
        id: 302,
        position: 1,
        slot_index: 0,
        depth: 1,
        parent_item_id: 301,
        question_id: q1Fix.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 5,
        status: "unanswered",
        submission_id: null,
      },
      {
        id: 303,
        position: 2,
        slot_index: 1,
        depth: 0,
        question_id: q2.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 6,
        status: "unanswered",
        submission_id: null,
      },
      {
        id: 304,
        position: 3,
        slot_index: 2,
        depth: 0,
        question_id: q3.id,
        knowledge_point_id: 7,
        source_material_id: 30,
        source_page_no: 7,
        status: "unanswered",
        submission_id: null,
      },
    ]);
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      practice_mode: "knowledge",
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [q1, q1Fix, q2, q3],
      active_round: round,
      latest_round: null,
      best_stars: 0,
      can_restart: false,
      can_weak_recovery: false,
      repairable_count: 0,
      weak_knowledge_points: [],
    });
    vi.spyOn(api, "post").mockResolvedValueOnce(
      result(q1Fix.id, "accepted", {
        round_settled: false,
        stars_earned: 0,
        best_stars: 0,
      }),
    );

    const Host = defineComponent({
      setup: () => () =>
        h("section", [
          h("div", { id: "test-consolidation-toolbar" }),
          h(PracticeWorkspace, {
            activityId: "test",
            toolbarTarget: "#test-consolidation-toolbar",
          }),
        ]),
    });
    const scrollSpy = vi.fn();
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    const wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();

      // Re-opening with Q1's consolidation unanswered lands on Q1 (1/3) and scrolls/focuses the consolidation block
      expect(wrapper.get(".practice-question-location").text()).toContain("1/3");
      expect(wrapper.findAll(".practice-question-card")[0]!.get("h3").text()).toBe("1. 第一题原题");
      expect(wrapper.get(".consolidation-followup-card h3").text()).toBe("第一题巩固题");
      expect(scrollSpy).toHaveBeenCalled();

      // Sidebar keeps 1, unnumbered consolidation, 2, 3 and quick-jump grid uses 1, 1固, 2, 3
      const listButtons = wrapper.get('nav[aria-label="条件判断题目列表"]').findAll("button");
      expect(listButtons.map((btn) => btn.get(".question-list-title").text())).toEqual([
        "1. 第一题原题",
        "第一题巩固题",
        "2. 第二题原题",
        "3. 第三题原题",
      ]);
      expect(listButtons[1]!.attributes("aria-current")).toBe("step");
      expect(
        wrapper
          .get('nav[aria-label="题目快速跳转"]')
          .findAll(".question-jump-grid button")
          .map((btn) => btn.text()),
      ).toEqual(["1", "1固", "2", "3"]);

      // Toolbar Next goes directly from 1/3 -> 2/3 -> 3/3; Prev goes 3/3 -> 2/3 -> 1/3
      await wrapper.get('#test-consolidation-toolbar button[aria-label="下一题"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("2/3");
      expect(wrapper.get(".practice-question-card h3").text()).toBe("2. 第二题原题");
      await wrapper.get('#test-consolidation-toolbar button[aria-label="下一题"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("3/3");
      expect(wrapper.get(".practice-question-card h3").text()).toBe("3. 第三题原题");
      await wrapper.get('#test-consolidation-toolbar button[aria-label="上一题"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("2/3");
      await wrapper.get('#test-consolidation-toolbar button[aria-label="上一题"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("1/3");

      // Jumping from Q3 via quick-jump "1固" returns to Q1 and focuses the inline consolidation block
      await listButtons[3]!.trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("3/3");
      scrollSpy.mockClear();
      await wrapper.get('nav[aria-label="题目快速跳转"]').findAll(".question-jump-grid button")[1]!.trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("1/3");
      expect(wrapper.find(".consolidation-followup-card").exists()).toBe(true);
      expect(scrollSpy).toHaveBeenCalled();

      // Submitting the inline consolidation correctly with autoAdvancePractice enabled advances directly to Q2 (2/3)
      const { useUiPreferences } = await import("../src/shared/uiPreferences");
      useUiPreferences(pinia).autoAdvancePractice = true;
      const consolidation = wrapper.get(".consolidation-followup-card");
      await consolidation.get('input[value="true"]').setValue();
      await consolidation.get(".submission-actions button").trigger("click");
      await flushPromises();
      expect(wrapper.get(".practice-question-location").text()).toContain("2/3");
      expect(wrapper.get(".practice-question-card h3").text()).toBe("2. 第二题原题");
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView;
      wrapper.unmount();
      wrapper.element.remove();
    }
  });

  it("shows insufficient-for-star recovery notice and restart primary button when unseen items cannot raise stars", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const sixQuestions = Array.from({ length: 6 }, (_, idx) => ({
      id: `q${idx + 1}`,
      title: `条件题 ${idx + 1}`,
      kind: "boolean" as const,
      prompt: `判断 q${idx + 1}`,
      options: [],
      samples: [],
    }));
    const settledBase = makeRound(
      sixQuestions.map((q, idx) => ({
        id: 210 + idx,
        position: idx,
        slot_index: idx,
        depth: 0 as const,
        question_id: q.id,
        knowledge_point_id: 7,
        status: "wrong" as const,
        submission_id: `sub-${q.id}`,
      })),
      { status: "completed", correct_count: 0, total_count: 6, answered_count: 6, stars_earned: 0 },
    );
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      practice_mode: "knowledge",
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: sixQuestions,
      active_round: null,
      latest_round: settledBase,
      best_stars: 0,
      can_restart: true,
      can_weak_recovery: false,
      repairable_count: 0,
      recovery_unavailable_reason: "insufficient_for_star",
      recovery_unseen_count: 1,
      weak_knowledge_points: [{ id: 7, title: "条件判断", wrong_count: 6 }],
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      const settlement = wrapper.get(".round-settlement-card");
      expect(settlement.text()).not.toContain("薄弱点补星");
      expect(settlement.get(".round-recovery-exhausted-note").text()).toContain(
        "当前剩余未见新题最多可修复 1 处错题，即使全对也无法提升当前星级，请点击「重新挑战一轮」继续冲更高星级。",
      );
      const primaryBtn = settlement.get(".round-settlement-actions button.primary");
      expect(primaryBtn.text()).toContain("重新挑战一轮");
    } finally {
      wrapper.unmount();
    }
  });

  it("renders weak-recovery settled stars, base cumulative progress, exhausted note at full score, and review-bar label", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const [q1, q2] = activity.questions;
    const inProgressRecovery = makeRound(
      [
        {
          id: 251,
          position: 0,
          slot_index: 0,
          depth: 0,
          question_id: q1!.id,
          knowledge_point_id: 7,
          status: "accepted",
          submission_id: "sub-rec-1",
        },
        {
          id: 252,
          position: 1,
          slot_index: 1,
          depth: 0,
          question_id: q2!.id,
          knowledge_point_id: 7,
          status: "unanswered",
          submission_id: null,
        },
      ],
      {
        id: "round-recovery-1",
        mode: "weak_recovery",
        round_no: 2,
        base_round_id: "round-base-1",
        status: "in_progress",
        correct_count: 1,
        total_count: 2,
        answered_count: 1,
        stars_earned: 0,
        base_effective_correct: 1,
        base_total_count: 6,
      },
    );
    const settledRecovery = makeRound(
      [
        {
          id: 251,
          position: 0,
          slot_index: 0,
          depth: 0,
          question_id: q1!.id,
          knowledge_point_id: 7,
          status: "accepted",
          submission_id: "sub-rec-1",
        },
        {
          id: 252,
          position: 1,
          slot_index: 1,
          depth: 0,
          question_id: q2!.id,
          knowledge_point_id: 7,
          status: "accepted",
          submission_id: "submission-q2",
        },
      ],
      {
        id: "round-recovery-1",
        mode: "weak_recovery",
        round_no: 2,
        base_round_id: "round-base-1",
        status: "completed",
        correct_count: 2,
        total_count: 2,
        answered_count: 2,
        stars_earned: 1,
        base_effective_correct: 2,
        base_total_count: 6,
      },
    );

    const basePayload = {
      ...activity,
      practice_mode: "knowledge" as const,
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [q1!, q2!],
    };
    let resolveSummary!: (value: typeof basePayload) => void;
    const summaryPromise = new Promise<typeof basePayload>((resolve) => {
      resolveSummary = resolve;
    });
    vi.mocked(session.activity)
      .mockResolvedValueOnce({
        ...basePayload,
        active_round: inProgressRecovery,
        latest_round: null,
        best_stars: 0,
        can_restart: false,
        can_weak_recovery: false,
        repairable_count: 0,
      })
      .mockReturnValueOnce(summaryPromise as never);

    vi.spyOn(api, "post").mockResolvedValueOnce(
      result(q2!.id, "accepted", {
        round_settled: true,
        stars_earned: 1,
        best_stars: 1,
        base_effective_correct: 2,
        base_total_count: 6,
      }),
    );

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      const meters = wrapper.findAll(".practice-goal-summary .objective-progress");
      expect(meters).toHaveLength(2);
      expect(meters[0]!.findAll(".tick")).toHaveLength(0);
      expect(meters[1]!.get("progress").attributes("max")).toBe("6");
      expect(meters[1]!.findAll(".tick.reached")).toHaveLength(0);
      await wrapper.get('input[value="true"]').setValue();
      await wrapper.get(".submission-actions button").trigger("click");
      await Promise.resolve();
      await wrapper.vm.$nextTick();

      // Even before refreshActivitySummary completes, nextRound reflects updated base_effective_correct / stars_earned
      // and does not falsely claim the pool is exhausted while summary sync is still in flight.
      const settlementBeforeRefresh = wrapper.get(".round-settlement-card");
      expect(settlementBeforeRefresh.text()).toContain("修复后星级");
      expect(settlementBeforeRefresh.text()).toContain("基准轮累计答对");
      expect(settlementBeforeRefresh.text()).toContain("2 / 6 题");
      expect(settlementBeforeRefresh.text()).toContain("正在整理本轮练习结果");
      expect(settlementBeforeRefresh.text()).not.toContain("已无未见过的新题可抽");

      resolveSummary({
        ...basePayload,
        active_round: null,
        latest_round: settledRecovery,
        best_stars: 1,
        can_restart: true,
        can_weak_recovery: false,
        repairable_count: 0,
        recovery_unavailable_reason: "no_unseen",
        recovery_unseen_count: 0,
      });
      await flushPromises();

      const settlement = wrapper.get(".round-settlement-card");
      const starBlocks = settlement.findAll(".round-star-block");
      expect(starBlocks[0]!.get("small").text()).toBe("修复后星级");
      expect(starBlocks[0]!.get(".star-rating").attributes("aria-label")).toBe("已获 1 / 3 星");
      expect(starBlocks[0]!.findAll(".star-rating-icon.is-filled")).toHaveLength(1);

      const statItems = settlement.findAll(".round-stat-item");
      expect(statItems.map((el) => [el.get(".round-stat-label").text(), el.get(".round-stat-value").text()])).toEqual([
        ["本轮修复", "2 / 2 题"],
        ["基准轮累计答对", "2 / 6 题"],
        ["历史最佳", "1 / 3 ★"],
      ]);

      expect(settlement.get(".round-recovery-exhausted-note").text()).toContain(
        "当前错题缺口已无未见过的新题可抽，可点击「重新挑战一轮」继续冲更高星级。",
      );

      // Switch back to question review -> top review bar shows "修复后 1★ · 历史最高 1★"
      await settlement
        .findAll(".round-settlement-actions button")
        .find((b) => b.text().includes("返回题目"))!
        .trigger("click");
      await flushPromises();
      expect(wrapper.get(".round-review-bar").text()).toContain("修复后 1★ · 历史最高 1★");
    } finally {
      wrapper.unmount();
    }
  });

  it("marks missing-base weak recovery stars as unavailable in settlement and review bar", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const [q1] = activity.questions;
    const orphanRecovery = makeRound(
      [
        {
          id: 291,
          position: 0,
          slot_index: 0,
          depth: 0,
          question_id: q1!.id,
          knowledge_point_id: 7,
          status: "accepted",
          submission_id: "sub-orphan-1",
        },
      ],
      {
        id: "round-orphan-1",
        mode: "weak_recovery",
        round_no: 2,
        base_round_id: null,
        status: "completed",
        correct_count: 1,
        total_count: 1,
        answered_count: 1,
        stars_earned: null,
        base_effective_correct: null,
        base_total_count: null,
      },
    );
    vi.mocked(session.activity).mockResolvedValueOnce({
      ...activity,
      practice_mode: "knowledge",
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [q1!],
      active_round: null,
      latest_round: orphanRecovery,
      best_stars: 0,
      can_restart: true,
      can_weak_recovery: false,
      repairable_count: 0,
      recovery_unavailable_reason: "no_unseen",
      recovery_unseen_count: 0,
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      const settlement = wrapper.get(".round-settlement-card");
      const starBlocks = settlement.findAll(".round-star-block");
      expect(starBlocks[0]!.text()).toContain("无法核算");
      expect(starBlocks[0]!.find(".star-rating").exists()).toBe(false);

      await settlement
        .findAll(".round-settlement-actions button")
        .find((b) => b.text().includes("返回题目"))!
        .trigger("click");
      await flushPromises();
      expect(wrapper.get(".round-review-bar").text()).toContain("星级无法核算 · 历史最高 0★");
    } finally {
      wrapper.unmount();
    }
  });

  it("shows sync-error state with retry instead of false exhaustion when summary refresh fails", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const [q1] = activity.questions;
    const inProgress = makeRound(
      [
        {
          id: 295,
          position: 0,
          slot_index: 0,
          depth: 0,
          question_id: q1!.id,
          knowledge_point_id: 7,
          status: "unanswered",
          submission_id: null,
        },
      ],
      {
        id: "round-rec-fail",
        mode: "weak_recovery",
        round_no: 2,
        base_round_id: "round-base-fail",
        status: "in_progress",
        correct_count: 0,
        total_count: 1,
        answered_count: 0,
        stars_earned: 0,
        base_effective_correct: 0,
        base_total_count: 6,
      },
    );
    const settledPayload = {
      ...activity,
      practice_mode: "knowledge" as const,
      knowledge_points: [{ id: 7, title: "条件判断" }],
      questions: [q1!],
      active_round: null,
      latest_round: { ...inProgress, status: "completed" as const, correct_count: 1, answered_count: 1, stars_earned: 1, base_effective_correct: 2 },
      best_stars: 1,
      can_restart: true,
      can_weak_recovery: true,
      repairable_count: 1,
    };
    vi.mocked(session.activity)
      .mockResolvedValueOnce({
        ...activity,
        practice_mode: "knowledge",
        knowledge_points: [{ id: 7, title: "条件判断" }],
        questions: [q1!],
        active_round: inProgress,
        latest_round: null,
        best_stars: 0,
        can_restart: false,
        can_weak_recovery: false,
        repairable_count: 0,
      })
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(settledPayload);

    vi.spyOn(api, "post").mockResolvedValueOnce(
      result(q1!.id, "accepted", {
        round_settled: true,
        stars_earned: 1,
        best_stars: 1,
        base_effective_correct: 2,
        base_total_count: 6,
      }),
    );

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      await wrapper.get('input[value="true"]').setValue();
      await wrapper.get(".submission-actions button").trigger("click");
      await flushPromises();

      const settlement = wrapper.get(".round-settlement-card");
      expect(settlement.text()).toContain("结算状态同步失败");
      expect(settlement.text()).not.toContain("已无未见过的新题可抽");

      await settlement.get(".round-recovery-exhausted-note button").trigger("click");
      await flushPromises();
      expect(wrapper.get(".round-settlement-card").text()).toContain("薄弱点补星（修复 1 道错题 → 冲更高星）");
    } finally {
      wrapper.unmount();
    }
  });

  it("groups the knowledge round outline by knowledge point and navigates using original item numbers", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    const questions = [
      ...activity.questions,
      { ...activity.questions[0]!, id: "q3", title: "追加判断" },
    ];
    const points = [
      { id: 7, title: "条件判断" },
      { id: 8, title: "循环" },
    ];
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      practice_mode: "knowledge",
      questions,
      knowledge_points: points,
      active_round: makeRound([
        { id: 301, position: 0, depth: 0, question_id: "q1", knowledge_point_id: 7, status: "wrong" },
        { id: 302, position: 1, depth: 0, question_id: "q2", knowledge_point_id: 8, status: "accepted" },
        { id: 303, position: 2, depth: 1, parent_item_id: 301, question_id: "q3", knowledge_point_id: 7, status: "unanswered" },
      ]),
    });
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      const groups = wrapper.findAll(".practice-skill");
      expect(groups.map((group) => group.get("h3").text())).toEqual(["条件判断", "循环"]);
      expect(groups.map((group) => group.get("progress").element.value)).toEqual([0, 1]);
      const meter = wrapper.get(".practice-goal-summary .objective-progress");
      expect(meter.get("progress").attributes("max")).toBe("3");
      expect(meter.get("progress").attributes("aria-valuetext")).toContain("答对 1 题，答错 1 题，未答 1 题");
      expect(meter.findAll(".tick.reached").map((tick) => tick.text())).toEqual(["30%"]);
      expect(groups.map((group) => group.findAll(".question-list-title").map((row) => row.text()))).toEqual([
        ["1. q1", "追加判断"],
        ["2. q2"],
      ]);
      expect(groups[0]!.findAll("button")[1]!.get(".question-list-badge").text()).toBe("巩固");
      await groups[0]!.findAll("button")[1]!.trigger("click");
      await flushPromises();
      expect(wrapper.findAll(".practice-question-heading")[0]!.text()).toContain("1. q1");
      expect(wrapper.get(".consolidation-followup-card .practice-question-heading").text()).toContain("追加判断");
    } finally {
      wrapper.unmount();
    }
  });

  it("opens the selected programming summary in single mode without losing its draft", async () => {
    const { pinia, session } = setup();
    const activity = await session.activity("test");
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      questions: [
        ...activity.questions.slice(0, 1),
        { id: "q2", title: "编程", kind: "python", prompt: "输入名字", options: [], samples: [], starter_code: "name = input()" },
      ],
    });
    vi.spyOn(api, "get").mockResolvedValue(paper({ answers: [{ question_id: "q2", code: "print('saved')" }] }));
    const post = vi.spyOn(api, "post"),
      put = vi.spyOn(api, "put");
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true, ProgrammingQuestion: true } },
    });
    await flushPromises();
    expect(wrapper.find(".boss-briefing-card").exists()).toBe(true);
    await ackBossBriefing(wrapper);
    await wrapper.findAll("button").find((button) => button.text() === "试卷模式")!.trigger("click");
    expect(wrapper.find(".programming-paper-summary").exists()).toBe(true);
    expect(wrapper.findComponent({ name: "ProgrammingQuestion" }).exists()).toBe(false);
    await wrapper.get(".programming-paper-summary button").trigger("click");
    await flushPromises();
    const editor = wrapper.findComponent({ name: "ProgrammingQuestion" });
    expect(editor.props("question").id).toBe("q2");
    expect(editor.props("code")).toBe("print('saved')");
    expect(wrapper.find(".question-paper").exists()).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("mounts and reopens a draft Boss workspace showing the pre-exam briefing every time and toolbar in the same render", async () => {
    const { pinia } = setup();
    vi.spyOn(api, "get").mockResolvedValue(paper());
    const warn = vi.spyOn(console, "warn");
    const Host = defineComponent({
      setup: () => () =>
        h("section", [
          h("div", { id: "test-practice-toolbar" }),
          h("div", { id: "test-mode-toolbar" }),
          h(PracticeWorkspace, {
            activityId: "test",
            toolbarTarget: "#test-practice-toolbar",
            modeTarget: "#test-mode-toolbar",
          }),
        ]),
    });
    for (let visit = 0; visit < 2; visit++) {
      const wrapper = mount(Host, {
        attachTo: document.body,
        global: { plugins: [pinia], stubs: { AssistantPanel: true } },
      });
      try {
        await flushPromises();
        expect(wrapper.find(".boss-briefing-card").exists()).toBe(true);
        await ackBossBriefing(wrapper);
        expect(wrapper.find(".boss-briefing-card").exists()).toBe(false);
        expect(sessionStorage.getItem("boss-ack:1:2:test")).toBeNull();
        expect(wrapper.find("#test-practice-toolbar .practice-navigation").exists()).toBe(true);
        expect(wrapper.findAll("#test-mode-toolbar button")).toHaveLength(1);
        expect(wrapper.find(".practice-heading .assessment-mode-toggle").exists()).toBe(false);
        await wrapper.get("#test-mode-toolbar button").trigger("click");
        expect(wrapper.get("#test-mode-toolbar button").text()).toBe("单题模式");
        await wrapper.get("#test-mode-toolbar button:first-child").trigger("click");
        await wrapper.get('#test-practice-toolbar [aria-label="下一题"]').trigger("click");
        expect(wrapper.get(".practice-question-card h3").text()).toContain("q2");
      } finally {
        wrapper.unmount();
        wrapper.element.remove();
      }
    }
    expect(warn.mock.calls.some((args) => args.some((arg) => String(arg).includes("Teleport")))).toBe(false);
  });

  it("resumes server draft saves after a locked grading attempt returns to draft", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { pinia } = setup();
    localStorage.setItem("draft:1:2:q2", JSON.stringify({ answer: "false", code: "" }));
    const priorAnswers: AssessmentAnswer[] = [{ question_id: "q1", answer: true }];
    vi.spyOn(api, "get")
      .mockResolvedValueOnce(
        paper({ status: "grading", locked: true, answers: priorAnswers, results: [result("q1", "queued")] }),
      )
      .mockResolvedValueOnce(paper({ id: "attempt", revision: 3, answers: priorAnswers }));
    const put = vi
      .spyOn(api, "put")
      .mockImplementation(
        async (_path, body) =>
          paper({ id: "attempt", revision: 4, answers: (body as { answers: AssessmentAnswer[] }).answers }) as never,
      );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      expect(wrapper.get('input[value="true"]').attributes("disabled")).toBeDefined();
      expect(wrapper.find(".assessment-score").exists()).toBe(false);
      await vi.advanceTimersByTimeAsync(1850);
      await flushPromises();
      await ackBossBriefing(wrapper);
      expect(wrapper.get('input[value="true"]').attributes("disabled")).toBeUndefined();
      await wrapper.findAll("button").find((button) => button.text().includes("下一题"))!.trigger("click");
      expect(wrapper.get('input[value="false"]').element).toHaveProperty("checked", false);
      await wrapper.get('input[value="true"]').setValue();
      await vi.advanceTimersByTimeAsync(450);
      await flushPromises();
      expect(put).toHaveBeenCalledWith("/activities/test/assessment", {
        classroom_id: 2,
        revision: 3,
        answers: [
          { question_id: "q1", answer: true },
          { question_id: "q2", answer: true },
        ],
      });
    } finally {
      wrapper.unmount();
      await flushPromises();
      vi.useRealTimers();
    }
  });

  it("keeps sealed question identities when the current teacher question list changes and links graded Boss to Arena review", async () => {
    const { pinia, session } = setup();
    vi.spyOn(api, "get").mockResolvedValue(
      paper({
        status: "graded",
        locked: true,
        completed: true,
        question_ids: ["removed-question"],
        total: 1,
        score: 0,
        answers: [{ question_id: "removed-question", answer: "original answer" }],
        results: [result("removed-question", "wrong_answer")],
        knowledge_point_scores: [{ id: 9, title: "循环控制", correct_count: 0, total_count: 1 }],
      }),
    );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(wrapper.findAll(".practice-question-card")).toHaveLength(1);
    expect(wrapper.findAll(".assessment-actions button").some((b) => b.text().includes("提交试卷"))).toBe(false);
    expect(wrapper.get(".practice-question-card").attributes("data-question-id")).toBe("removed-question");
    expect(wrapper.get(".practice-question-card h3").text()).toContain("题目已调整");
    expect(wrapper.get('input[placeholder="输入你的答案"]').element).toHaveProperty("value", "original answer");
    expect(wrapper.find(".question-body .assessment-graded-summary").exists()).toBe(false);
    expect(wrapper.findAll(".assessment-score")).toHaveLength(1);
    const summary = wrapper.get(".support-goals .assessment-graded-summary");
    expect(summary.text()).toContain("0 / 100 分");
    expect(summary.text()).toContain("答案已锁定");
    expect(summary.get("details").text()).toContain("循环控制");
    expect(wrapper.find(".support-goals .support-goal-progress").exists()).toBe(false);
    await wrapper.get(".assessment-review-arena-btn").trigger("click");
    expect(session.workspace).toEqual({
      kind: "arena",
      chapter_id: 179,
      knowledge_point_ids: [9],
    });
    wrapper.unmount();
    await flushPromises();
  });

  it("handles reopened Boss assessment by locking preserved questions and submitting only editable amended questions", async () => {
    const { pinia } = setup();
    vi.spyOn(api, "get").mockResolvedValue(
      paper({
        id: "attempt-reopen",
        status: "reopened",
        revision: 2,
        locked: false,
        question_ids: ["q1", "q2"],
        locked_question_ids: ["q1"],
        editable_question_ids: ["q2"],
        amended_reasons: { q2: "modified" },
        answers: [{ question_id: "q1", answer: true }],
        results: [result("q1", "accepted")],
      }),
    );
    const post = vi.spyOn(api, "post").mockImplementation(async (_path, body) =>
      paper({
        id: "attempt-reopen",
        status: "graded",
        revision: 3,
        locked: true,
        completed: true,
        score: 100,
        correct_count: 2,
        answers: [
          { question_id: "q1", answer: true },
          ...(body as { answers: AssessmentAnswer[] }).answers,
        ],
        results: [result("q1", "accepted"), result("q2", "accepted")],
      }),
    );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    // Skips pre-exam briefing for reopened papers and lands directly on editable q2!
    expect(wrapper.find(".boss-briefing-card").exists()).toBe(false);
    expect(wrapper.get(".reopened-assessment-banner").text()).toContain("共 1 题");
    expect(wrapper.get(".practice-question-heading h3").text()).toContain("q2");
    expect(wrapper.get(".amendment-tag").text()).toBe("已更新");

    // Switching to q1 shows locked preserved state
    await wrapper.get(".question-footer-actions button").trigger("click");
    expect(wrapper.get(".practice-question-heading h3").text()).toContain("q1");
    expect(wrapper.get(".amendment-tag").text()).toBe("已锁定保留");
    expect(wrapper.get('input[name="answer-q1"][value="true"]').attributes("disabled")).toBeDefined();

    // Return to q2, answer it, and submit ONLY editable q2
    await wrapper.findAll(".question-footer-actions button")[1]!.trigger("click");
    await wrapper.get('input[name="answer-q2"][value="false"]').setValue();
    await wrapper.get(".support-goals .assessment-actions button").trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith(
      "/activities/test/assessment/submit",
      expect.objectContaining({
        classroom_id: 2,
        answers: [{ question_id: "q2", answer: false }],
      }),
    );
    expect(wrapper.get(".assessment-score").text()).toBe("100 / 100 分");
    wrapper.unmount();
  });

  it("shares answers between single and paper views, submits one paper and locks the marked result", async () => {
    const { pinia } = setup();
    vi.spyOn(api, "get").mockResolvedValue(paper());
    vi.spyOn(api, "put").mockImplementation(
      async (_path, body) =>
        paper({ id: "attempt", revision: 1, answers: (body as { answers: AssessmentAnswer[] }).answers }) as never,
    );
    const post = vi.spyOn(api, "post").mockImplementation(
      async (_path, body) =>
        paper({
          id: "attempt",
          status: "graded",
          revision: 2,
          locked: true,
          answers: (body as { answers: AssessmentAnswer[] }).answers,
          results: [result("q1", "wrong_answer"), result("q2", "accepted")],
          correct_count: 1,
          score: 50,
          completed: true,
        }) as never,
    );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    await ackBossBriefing(wrapper);
    expect(wrapper.findAll(".practice-question-card")).toHaveLength(1);
    expect(wrapper.find(".question-list,.question-position,.learning-meta,.answer-hint,.draft-note").exists()).toBe(false);
    expect(wrapper.find(".assessment-actions button").exists()).toBe(false);
    await wrapper.get('input[name="answer-q1"][value="false"]').setValue();
    expect(wrapper.find(".assessment-actions button").exists()).toBe(false);
    await wrapper.findAll("button").find((button) => button.text() === "试卷模式")!.trigger("click");
    expect(wrapper.findAll(".practice-question-card")).toHaveLength(2);
    expect(wrapper.get('input[name="answer-q1"][value="false"]').element).toHaveProperty("checked", true);
    await wrapper.get('input[name="answer-q2"][value="true"]').setValue();
    expect(post).not.toHaveBeenCalled();
    const submit = wrapper.get(".support-goals .assessment-actions button");
    expect(submit.text()).toBe("提交试卷");
    expect(wrapper.get(".support-detailed-questions").element.previousElementSibling).toBe(
      wrapper.get(".support-question-actions").element,
    );
    await wrapper.get('[role="tab"][id$="-questions-tab"]').trigger("click");
    expect(wrapper.get(".support-goals").attributes("hidden")).toBeDefined();
    await wrapper.get(".support-questions .assessment-actions button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".support-goals").attributes("hidden")).toBeUndefined();
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe("成绩与题目");
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(
      "/activities/test/assessment/submit",
      expect.objectContaining({
        classroom_id: 2,
        answers: [
          { question_id: "q1", answer: false },
          { question_id: "q2", answer: true },
        ],
      }),
    );
    expect(wrapper.get(".assessment-score").text()).toBe("50 / 100 分");
    expect(wrapper.get(".assessment-actions .assessment-answer-count").text()).toBe("答对 1 / 2 题");
    expect(wrapper.findAll("input").every((input) => input.attributes("disabled") !== undefined)).toBe(true);
    expect(wrapper.findAll(".submission-result")).toHaveLength(2);
    expect(wrapper.find(".question-footer-actions").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("submission-q1");
    expect(wrapper.emitted("complete")).toBeUndefined();
    expect(wrapper.find(".practice-complete").exists()).toBe(false);
    wrapper.unmount();
    await flushPromises();
  });

  it("restores a locked graded paper without creating or modifying grades", async () => {
    const { pinia } = setup();
    vi.spyOn(api, "get").mockResolvedValue(
      paper({
        status: "graded",
        locked: true,
        completed: true,
        correct_count: 1,
        score: 50,
        answers: [
          { question_id: "q1", answer: true },
          { question_id: "q2", answer: false },
        ],
        results: [result("q1", "accepted"), result("q2", "wrong_answer")],
      }),
    );
    const post = vi.spyOn(api, "post"),
      put = vi.spyOn(api, "put");
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(wrapper.get('input[value="true"]').attributes("disabled")).toBeDefined();
    expect(wrapper.findAll("button").some((button) => button.text() === "提交试卷")).toBe(false);
    expect(wrapper.find(".question-footer-actions").exists()).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    wrapper.unmount();
    await flushPromises();
  });

  it("shows bottom navigation on objective questions, prompts unanswered items on the last assessment question, and hides footer controls after submission", async () => {
    const { pinia } = setup();
    vi.spyOn(api, "get").mockResolvedValue(paper());
    vi.spyOn(api, "put").mockImplementation(
      async (_path, body) =>
        paper({ id: "attempt", revision: 1, answers: (body as { answers: AssessmentAnswer[] }).answers }) as never,
    );
    const post = vi.spyOn(api, "post").mockImplementation(
      async (_path, body) =>
        paper({
          id: "attempt",
          status: "graded",
          revision: 2,
          locked: true,
          answers: (body as { answers: AssessmentAnswer[] }).answers,
          results: [result("q1", "accepted"), result("q2", "accepted")],
          correct_count: 2,
          score: 100,
          completed: true,
        }) as never,
    );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      await ackBossBriefing(wrapper);
      const footerButtons = () => wrapper.findAll(".question-footer-actions button");
      expect(footerButtons().map((b) => b.text())).toEqual(["上一题", "下一题"]);
      expect(footerButtons()[0]!.attributes("disabled")).toBeDefined();
      expect(footerButtons()[1]!.attributes("disabled")).toBeUndefined();
      // Navigate to the last question without answering q1
      await footerButtons()[1]!.trigger("click");
      expect(wrapper.get(".practice-question-heading h3").text()).toContain("q2");
      expect(footerButtons().map((b) => b.text())).toEqual(["上一题", "提交试卷"]);
      expect(footerButtons()[1]!.attributes("disabled")).toBeDefined();
      expect(wrapper.get(".question-unanswered-hint").text()).toContain("还有 2 题未作答");
      // Answer q2: still missing q1
      await wrapper.get('input[name="answer-q2"][value="true"]').setValue();
      expect(footerButtons()[1]!.attributes("disabled")).toBeDefined();
      expect(wrapper.get(".question-unanswered-hint").text()).toContain("还有 1 题未作答");
      // Jump to unanswered q1 via hint button, answer q1, return to q2
      await wrapper.get(".question-jump-unanswered").trigger("click");
      expect(wrapper.get(".practice-question-heading h3").text()).toContain("q1");
      await wrapper.get('input[name="answer-q1"][value="false"]').setValue();
      await footerButtons()[1]!.trigger("click");
      expect(wrapper.find(".question-unanswered-hint").exists()).toBe(false);
      expect(footerButtons()[1]!.text()).toBe("提交试卷");
      expect(footerButtons()[1]!.attributes("disabled")).toBeUndefined();
      await footerButtons()[1]!.trigger("click");
      await flushPromises();
      expect(post).toHaveBeenCalledOnce();
      expect(wrapper.find(".question-footer-actions").exists()).toBe(false);
      expect(wrapper.find(".question-unanswered-hint").exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps practice single-question only and preserves independent answers for navigation", async () => {
    const { pinia, session } = setup("practice");
    const base = await session.activity("test");
    vi.mocked(session.activity).mockResolvedValue({
      ...base,
      active_round: makeRound([
        { id: 101, question_id: "q1" },
        { id: 102, question_id: "q2" },
      ]),
    });
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(wrapper.find('[aria-label="答题模式"]').exists()).toBe(false);
    await wrapper.get('input[value="false"]').setValue();
    await wrapper.findAll("button").find((button) => button.text().includes("下一题"))!.trigger("click");
    expect(wrapper.findAll("input:checked")).toHaveLength(0);
    await wrapper.get('input[value="true"]').setValue();
    await wrapper.findAll("button").find((button) => button.text().includes("上一题"))!.trigger("click");
    expect(wrapper.get('input[value="false"]').element).toHaveProperty("checked", true);
    wrapper.unmount();
  });

  it("freezes an unconfirmed practice answer, retries the exact original submission, and locks after verdict", async () => {
    const { pinia, session } = setup("practice");
    const base = await session.activity("test");
    vi.mocked(session.activity).mockResolvedValue({
      ...base,
      active_round: makeRound([
        { id: 101, question_id: "q1" },
        { id: 102, question_id: "q2" },
      ]),
    });
    const post = vi
      .spyOn(api, "post")
      .mockRejectedValueOnce(new Error("网络中断，请重试"))
      .mockResolvedValueOnce(result("q1", "wrong_answer"));
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    await wrapper.get('input[value="false"]').setValue();
    await wrapper.findAll("button").find((button) => button.text() === "提交本题")!.trigger("click");
    await flushPromises();
    expect(wrapper.get('input[value="true"]').attributes("disabled")).toBeDefined();
    const firstBody = post.mock.calls[0]![1];
    await wrapper.findAll("button").find((button) => button.text() === "重试提交")!.trigger("click");
    await flushPromises();
    expect(post.mock.calls[1]![1]).toEqual(firstBody);
    // Single-verdict lock: once graded in the round, the card stays locked
    expect(wrapper.get('input[value="true"]').attributes("disabled")).toBeDefined();
    expect(wrapper.find(".submission-actions").exists()).toBe(false);
    wrapper.unmount();
  });

  it("waits for an in-flight paper submission after leaving the workspace before development reset", async () => {
    const { pinia, session } = setup();
    session.user!.dev_tools_enabled = true;
    session.classes = [{ id: 2, name: "验收班级", teacher_id: 4 }];
    let resolveSubmission!: (attempt: AssessmentAttempt) => void;
    const submission = new Promise<AssessmentAttempt>((resolve) => {
      resolveSubmission = resolve;
    });
    vi.spyOn(api, "get").mockResolvedValue(paper());
    vi.spyOn(api, "put").mockImplementation(
      async (_path, body) =>
        paper({ revision: 1, answers: (body as { answers: AssessmentAnswer[] }).answers }) as never,
    );
    const post = vi.spyOn(api, "post").mockImplementation(async (path) =>
      path === "/dev/progress/reset" ? { ok: true, user_id: 1, classroom_id: 2 } : (submission as never),
    );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    await ackBossBriefing(wrapper);
    await wrapper.get('input[value="false"]').setValue();
    await wrapper.findAll("button").find((button) => button.text().includes("下一题"))!.trigger("click");
    await wrapper.get('input[value="true"]').setValue();
    await wrapper.findAll("button").find((button) => button.text() === "提交试卷")!.trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledOnce();
    wrapper.unmount();
    const restarting = session.restartCurrentClassroom();
    await flushPromises();
    expect(post.mock.calls.some(([path]) => path === "/dev/progress/reset")).toBe(false);
    resolveSubmission(paper({ status: "graded", locked: true, completed: true }));
    expect(await restarting).toBe(true);
    expect(post).toHaveBeenLastCalledWith("/dev/progress/reset", { classroom_id: 2, confirmed: true });
  });
});

it("keeps submission below goals and disables it while public samples are running", async () => {
  const { pinia, session } = setup();
  const activity = await session.activity("test");
  vi.mocked(session.activity).mockResolvedValue({
    ...activity,
    questions: [
      {
        id: "q1",
        title: "编程题",
        kind: "python",
        prompt: "输出",
        options: [],
        starter_code: "print(1)",
        samples: [{ input: "", output: "1" }],
      },
      activity.questions[1]!,
    ],
  });
  localStorage.setItem("draft:1:2:q1", JSON.stringify({ code: "print(99)" }));
  vi.spyOn(api, "get").mockResolvedValue(paper({ answers: [{ question_id: "q2", answer: true }] }));
  let finish!: (value: { stdout: string; stderr: string }) => void;
  vi.spyOn(pythonRunner, "createPythonRunner").mockReturnValue({
    run: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    ready: async () => [],
    dispose: vi.fn(),
  });
  const wrapper = mount(PracticeWorkspace, {
    props: { activityId: "test" },
    global: { plugins: [pinia], stubs: { CodeEditor: true, AssistantPanel: true } },
  });
  await flushPromises();
  expect(wrapper.find(".boss-briefing-card").exists()).toBe(true);
  await ackBossBriefing(wrapper);
  expect(wrapper.find(".assessment-actions button").exists()).toBe(false);
  expect(wrapper.text()).toContain("已作答 1 / 2 题");
  wrapper.getComponent({ name: "ProgrammingQuestion" }).vm.$emit("update:code", "print(2)");
  await wrapper.vm.$nextTick();
  expect(wrapper.get(".support-goals .assessment-actions button").attributes("disabled")).toBeUndefined();
  await wrapper.findAll("button").find((button) => button.text() === "运行公开样例")!.trigger("click");
  expect(wrapper.get(".support-goals .assessment-actions button").attributes("disabled")).toBeDefined();
  expect(wrapper.find(".judging-action").exists()).toBe(true);
  finish({ stdout: "1", stderr: "" });
  await flushPromises();
  expect(wrapper.get(".support-goals .assessment-actions button").attributes("disabled")).toBeUndefined();
  wrapper.unmount();
});

describe("multiple-choice answers", () => {
  it("keeps array drafts across questions and remounts and submits an independent copy", async () => {
    const { pinia, session } = setup("practice");
    const activity = await session.activity("test");
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      practice_mode: "fixed",
      active_round: makeRound([
        { id: 401, question_id: "q1" },
        { id: 402, question_id: "q2" },
      ]),
      questions: [
        {
          id: "q1",
          title: "多选",
          kind: "multiple_choice",
          prompt: "选择数字类型",
          options: ["int", "float", "str"],
          samples: [],
        },
        activity.questions[1]!,
      ],
    });
    const post = vi.spyOn(api, "post").mockResolvedValue(result("q1", "wrong_answer"));
    const options = {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    };
    let wrapper = mount(PracticeWorkspace, options);
    await flushPromises();
    await wrapper.get('input[value="float"]').setValue(true);
    await wrapper.get('input[value="int"]').setValue(true);
    await wrapper.get('button[aria-label="下一题"]').trigger("click");
    await wrapper.get('button[aria-label="上一题"]').trigger("click");
    expect((wrapper.get('input[value="float"]').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
    wrapper = mount(PracticeWorkspace, options);
    await flushPromises();
    expect((wrapper.get('input[value="int"]').element as HTMLInputElement).checked).toBe(true);
    await wrapper.get(".submission-actions button").trigger("click");
    await flushPromises();
    expect(post.mock.calls[0]![1]).toMatchObject({
      answer: ["float", "int"],
      round_id: "round-1",
      round_item_id: 401,
    });
    wrapper.unmount();
  });

  it("shares multi-select drafts between paper modes and disables every checkbox after hand-in", async () => {
    const { pinia, session } = setup();
    const activity = await session.activity("test");
    vi.mocked(session.activity).mockResolvedValue({
      ...activity,
      questions: [
        {
          id: "q1",
          title: "多选",
          kind: "multiple_choice",
          prompt: "选择数字类型",
          options: ["int", "float", "str"],
          samples: [],
        },
        activity.questions[1]!,
      ],
    });
    vi.spyOn(api, "get").mockResolvedValue(
      paper({
        answers: [
          { question_id: "q1", answer: ["float", "int"] },
          { question_id: "q2", answer: false },
        ],
      }),
    );
    const post = vi.spyOn(api, "post").mockImplementation(async (_url, body) =>
      paper({
        locked: true,
        status: "graded",
        score: 50,
        correct_count: 1,
        completed: true,
        answers: (body as { answers: AssessmentAnswer[] }).answers,
        results: [result("q1", "wrong_answer"), result("q2", "accepted")],
      }),
    );
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    await flushPromises();
    expect(wrapper.find(".boss-briefing-card").exists()).toBe(true);
    await ackBossBriefing(wrapper);
    expect(wrapper.findAll('input[type="checkbox"]:checked')).toHaveLength(2);
    await wrapper.findAll("button").find((button) => button.text() === "试卷模式")!.trigger("click");
    expect(wrapper.findAll('input[type="checkbox"]:checked')).toHaveLength(2);
    await wrapper.get(".assessment-actions button").trigger("click");
    await flushPromises();
    expect(post.mock.calls[0]![1]).toMatchObject({
      answers: [
        { question_id: "q1", answer: ["float", "int"] },
        { question_id: "q2", answer: false },
      ],
    });
    expect(
      wrapper.findAll('input[type="checkbox"]').every((input) => (input.element as HTMLInputElement).disabled),
    ).toBe(true);
    expect(wrapper.findAll('input[type="checkbox"]:checked')).toHaveLength(2);
    wrapper.unmount();
  });

  it("sends expected_question_revisions and revision on PUT/POST and auto-reloads latest questions on 409 submit conflict", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    notices.value = [];
    const { pinia, session } = setup();
    const baseActivity = await session.activity("test");
    let activityVersion = 1;
    vi.mocked(session.activity).mockImplementation(async () => ({
      ...baseActivity,
      questions: [
        baseActivity.questions[0]!,
        {
          ...baseActivity.questions[1]!,
          prompt: activityVersion === 1 ? "旧版第二题题干" : "教师已更新的最新第二题题干",
        },
      ],
    }));

    let assessmentCalls = 0;
    const getSpy = vi.spyOn(api, "get").mockImplementation(async () => {
      assessmentCalls += 1;
      if (assessmentCalls === 1) {
        return paper({
          id: "attempt-rev",
          status: "reopened",
          revision: 2,
          locked: false,
          question_ids: ["q1", "q2"],
          locked_question_ids: ["q1"],
          editable_question_ids: ["q2"],
          amended_reasons: { q2: "modified" },
          expected_question_revisions: { q1: 1, q2: 1 },
          answers: [{ question_id: "q1", answer: true }],
          results: [result("q1", "accepted")],
        }) as never;
      }
      return paper({
        id: "attempt-rev",
        status: "reopened",
        revision: 3,
        locked: false,
        question_ids: ["q1", "q2"],
        locked_question_ids: ["q1"],
        editable_question_ids: ["q2"],
        amended_reasons: { q2: "modified" },
        expected_question_revisions: { q1: 1, q2: 2 },
        answers: [{ question_id: "q1", answer: true }],
        results: [result("q1", "accepted")],
      }) as never;
    });

    const putSpy = vi.spyOn(api, "put").mockImplementation(async (_path, body) =>
      paper({
        id: "attempt-rev",
        status: "reopened",
        revision: activityVersion === 1 ? 2 : 3,
        locked: false,
        question_ids: ["q1", "q2"],
        locked_question_ids: ["q1"],
        editable_question_ids: ["q2"],
        expected_question_revisions: { q1: 1, q2: activityVersion },
        answers: [{ question_id: "q1", answer: true }, ...(body as { answers: AssessmentAnswer[] }).answers],
        results: [result("q1", "accepted")],
      }) as never,
    );

    let submitCount = 0;
    const postSpy = vi.spyOn(api, "post").mockImplementation(async (_path, body) => {
      submitCount += 1;
      if (submitCount === 1) {
        activityVersion = 2;
        throw new ApiError(409, "试卷题目版本已变化");
      }
      return paper({
        id: "attempt-rev",
        status: "graded",
        revision: 4,
        locked: true,
        completed: true,
        score: 100,
        correct_count: 2,
        expected_question_revisions: { q1: 1, q2: 2 },
        answers: [{ question_id: "q1", answer: true }, ...(body as { answers: AssessmentAnswer[] }).answers],
        results: [result("q1", "accepted"), result("q2", "accepted")],
      }) as never;
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      expect(wrapper.text()).toContain("旧版第二题题干");

      // Answer q2 -> debounced PUT sends revision & expected_question_revisions
      await wrapper.get('input[name="answer-q2"][value="false"]').setValue();
      await vi.advanceTimersByTimeAsync(450);
      await flushPromises();
      expect(putSpy).toHaveBeenCalledWith("/activities/test/assessment", {
        classroom_id: 2,
        revision: 2,
        answers: [{ question_id: "q2", answer: false }],
        expected_question_revisions: { q1: 1, q2: 1 },
      });

      // Submit hits 409 -> notifies & auto-reloads latest activity questions + GET /assessment
      await wrapper.get(".support-goals .assessment-actions button").trigger("click");
      await flushPromises();
      expect(postSpy.mock.calls[0]![1]).toMatchObject({
        classroom_id: 2,
        revision: 2,
        expected_question_revisions: { q1: 1, q2: 1 },
        answers: [{ question_id: "q2", answer: false }],
      });
      expect(getSpy).toHaveBeenCalledTimes(2);
      expect(notices.value.some((n) => n.text === "试卷题目已更新，已为你刷新最新题目")).toBe(true);
      expect(wrapper.text()).toContain("试卷题目已更新，已为你刷新最新题目");
      expect(wrapper.text()).toContain("教师已更新的最新第二题题干");

      // Answer updated q2 and resubmit with refreshed revision & fingerprint
      await wrapper.get('input[name="answer-q2"][value="true"]').setValue();
      await vi.advanceTimersByTimeAsync(450);
      await flushPromises();
      await wrapper.get(".support-goals .assessment-actions button").trigger("click");
      await flushPromises();
      expect(postSpy.mock.calls[1]![1]).toMatchObject({
        classroom_id: 2,
        revision: 3,
        expected_question_revisions: { q1: 1, q2: 2 },
        answers: [{ question_id: "q2", answer: true }],
      });
      expect(wrapper.get(".assessment-score").text()).toBe("100 / 100 分");
    } finally {
      wrapper.unmount();
      await flushPromises();
      vi.useRealTimers();
    }
  });

  it("auto-refreshes assessment and notifies when draft save PUT receives 409 conflict", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    notices.value = [];
    const { pinia, session } = setup();
    const baseActivity = await session.activity("test");
    let questionUpdated = false;
    vi.mocked(session.activity).mockImplementation(async () => ({
      ...baseActivity,
      questions: [
        {
          ...baseActivity.questions[0]!,
          prompt: questionUpdated ? "草稿冲突后刷新出的新题干" : "初始题干",
        },
        baseActivity.questions[1]!,
      ],
    }));

    let getCount = 0;
    const getSpy = vi.spyOn(api, "get").mockImplementation(async () => {
      getCount += 1;
      return paper({
        id: "attempt-put-409",
        revision: getCount === 1 ? 1 : 2,
        expected_question_revisions: { q1: getCount === 1 ? 1 : 2, q2: 1 },
      }) as never;
    });

    const putSpy = vi.spyOn(api, "put").mockImplementationOnce(async () => {
      questionUpdated = true;
      throw new ApiError(409, "题目已变更");
    });

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      await ackBossBriefing(wrapper);
      expect(wrapper.text()).toContain("初始题干");

      await wrapper.get('input[name="answer-q1"][value="true"]').setValue();
      await vi.advanceTimersByTimeAsync(450);
      await flushPromises();

      expect(putSpy).toHaveBeenCalledWith("/activities/test/assessment", {
        classroom_id: 2,
        revision: 1,
        answers: [
          { question_id: "q1", answer: true },
          { question_id: "q2", answer: null },
        ],
        expected_question_revisions: { q1: 1, q2: 1 },
      });
      expect(getSpy).toHaveBeenCalledTimes(2);
      expect(notices.value.some((n) => n.text === "试卷题目已更新，已为你刷新最新题目")).toBe(true);
      expect(wrapper.text()).toContain("草稿冲突后刷新出的新题干");
    } finally {
      wrapper.unmount();
      await flushPromises();
      vi.useRealTimers();
    }
  });

  it("hides AI assistant tab completely during assessments, aligns town-secondary and boss checkbox horizontally, and positions star toasts below the topbar", async () => {
    const { pinia, session } = setup("assessment");
    const base = await session.activity("test");
    // Even if assistant_allowed were true on an assessment payload, assessment mode MUST hide the assistant tab
    vi.mocked(session.activity).mockResolvedValue({
      ...base,
      assistant_allowed: true,
      role: {
        key: "mayor",
        name: "镇长",
        portrait: "",
        sprite: { id: "chara_2", url: "", frame_width: 16, frame_height: 20 },
      },
    });
    vi.spyOn(api, "get").mockResolvedValue(paper());

    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      // Boss briefing checkbox has checkbox input and text span for horizontal flex row layout
      const ackLabel = wrapper.get("label.boss-ack-checkbox");
      expect(ackLabel.find('input[type="checkbox"]').exists()).toBe(true);
      expect(ackLabel.find("span").text()).toContain("我已了解正式考核规则");

      await ackBossBriefing(wrapper);
      // Support panel tabs contain ONLY "题目列表" & "快速跳转" — zero assistant tab / panel
      expect(wrapper.findAll('[role="tab"]').map((t) => t.text())).toEqual(["题目列表", "快速跳转"]);
      expect(wrapper.find("#learning-support-test-assistant-tab").exists()).toBe(false);
      expect(wrapper.find("#learning-support-test-assistant").exists()).toBe(false);
      expect(wrapper.get('[role="tablist"]').text()).not.toContain("镇长");
    } finally {
      wrapper.unmount();
      await flushPromises();
    }

    // Graded assessment post-exam secondary CTA wraps text in <span> next to GameIcon
    vi.spyOn(api, "get").mockResolvedValue(
      paper({
        status: "graded",
        locked: true,
        completed: true,
        correct_count: 1,
        score: 50,
        answers: [
          { question_id: "q1", answer: true },
          { question_id: "q2", answer: false },
        ],
        results: [result("q1", "accepted"), result("q2", "wrong_answer")],
      }),
    );
    const gradedWrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true } },
    });
    try {
      await flushPromises();
      const reviewBtn = gradedWrapper.get(".assessment-actions > .town-secondary");
      expect(reviewBtn.find(".game-icon").exists()).toBe(true);
      expect(reviewBtn.get("span").text()).toBe("考后去训练场复盘");
    } finally {
      gradedWrapper.unmount();
      await flushPromises();
    }

    // ToastLayer marks star-up notifications and worldUi.css keeps toasts out of topbar center
    notices.value = [
      { id: 1, text: "编程练习升星：已达 ★★★" },
      { id: 2, text: "普通提示" },
    ];
    const toastWrapper = mount(ToastLayer);
    const toastItems = toastWrapper.findAll(".toast-layer p");
    expect(toastItems[0]!.classes()).toContain("is-star-notice");
    expect(toastItems[1]!.classes()).not.toContain("is-star-notice");
    toastWrapper.unmount();
    notices.value = [];
  });

  it("blocks full-paper submission with question number when a fill_code draft violates slot boundaries", async () => {
    const starter = "x = int(input())\n# === 填空区 1 开始 ===\ny = 0\n# === 填空区 1 结束 ===\nprint(y)\n";
    const badCode = "x = int(input())\n# === 填空区 1 开始 ===\ny = (x * 2\n# === 填空区 1 结束 ===\nprint(y)\n";
    const { pinia, session } = setup();
    const baseActivity = await session.activity("test");
    vi.mocked(session.activity).mockResolvedValue({
      ...baseActivity,
      questions: [
        {
          id: "q1",
          title: "程序填空",
          kind: "python",
          prompt: "补全代码",
          options: [],
          starter_code: starter,
          samples: [{ input: "2", output: "4" }],
          source: { coding_type: "fill_code" },
        },
      ],
    });
    vi.spyOn(api, "get").mockResolvedValue(
      paper({
        question_ids: ["q1"],
        total: 1,
        answers: [{ question_id: "q1", answer: null, code: badCode }],
      }),
    );
    const post = vi.spyOn(api, "post");
    const wrapper = mount(PracticeWorkspace, {
      props: { activityId: "test" },
      global: { plugins: [pinia], stubs: { AssistantPanel: true, ProgrammingQuestion: true } },
    });
    try {
      await flushPromises();
      await ackBossBriefing(wrapper);
      const submitBtn = wrapper.findAll("button").find((b) => b.text() === "提交试卷");
      expect(submitBtn).toBeDefined();
      await submitBtn!.trigger("click");
      await flushPromises();
      expect(post).not.toHaveBeenCalled();
      expect(wrapper.text()).toContain("第 1 题无法交卷");
      expect(wrapper.text()).toContain("未闭合的括号");
    } finally {
      wrapper.unmount();
    }
  });
});
