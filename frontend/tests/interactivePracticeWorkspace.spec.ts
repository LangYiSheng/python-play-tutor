import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { mountInteractivePractice, type InteractiveResult } from "../../shared/interactivePractice";
import PracticeWorkspace from "../src/features/practice/PracticeWorkspace.vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import type { Activity, ActivityKind, PracticeRoundPayload } from "../src/shared/types";

vi.mock("../../shared/interactivePractice", () => ({ mountInteractivePractice: vi.fn() }));
const mountFrame = vi.mocked(mountInteractivePractice);

function makeRound(
  items: Partial<PracticeRoundPayload["items"][number]>[] = [],
): PracticeRoundPayload {
  const full = items.map((partial, idx) => ({
    id: 500 + idx,
    position: idx,
    slot_index: idx,
    depth: 0 as const,
    parent_item_id: null,
    question_id: idx === 0 ? "lamps" : "other",
    knowledge_point_id: null,
    source_material_id: null,
    source_page_no: null,
    status: "unanswered" as const,
    submission_id: null,
    ...partial,
  }));
  return {
    id: "round-interactive",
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
  };
}

const practice: Activity = {
  id: "workshop",
  chapter_id: 1,
  title: "小镇工坊",
  kind: "practice",
  npc_key: null,
  role: null,
  assistant_allowed: true,
  practice_mode: "fixed",
  best_stars: 0,
  active_round: makeRound([{ id: 500, question_id: "lamps" }, { id: 501, question_id: "other" }]),
  latest_round: null,
  can_restart: false,
  can_weak_recovery: false,
  repairable_count: 0,
  questions: [
    {
      id: "lamps",
      kind: "interactive",
      title: "巡灯",
      prompt: "点亮奇数路灯",
      options: [],
      samples: [],
      interactive: { html: "<div>lamp</div>", css: "", js: "private-author-script" },
    },
    { id: "other", kind: "boolean", title: "判断", prompt: "请选择", options: [], samples: [] },
  ],
};

const key = "draft:1:2:practice:workshop:item:500";

function start(kind: ActivityKind = "practice", realAssistant = false, activity = practice) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = { id: 1, name: "Test", student_id: "123", role: "student" };
  session.classroomId = 2;
  vi.spyOn(session, "activity").mockResolvedValue({ ...activity, kind });
  return mount(PracticeWorkspace, {
    props: { activityId: practice.id },
    global: { plugins: [pinia], stubs: { AssistantPanel: !realAssistant } },
  });
}

function options() {
  return mountFrame.mock.lastCall![2]!;
}

const accepted = {
  id: "receipt",
  activity_id: "workshop",
  question_id: "lamps",
  mode: "submit" as const,
  status: "accepted" as const,
  feedback: { detail: "四盏路灯亮了" },
  created_at: "2026-11-08T00:00:00Z",
};

afterEach(() => {
  vi.restoreAllMocks();
  mountFrame.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});

it("restores the practice draft across navigation and reload and forwards round_item_id to assistant without author script", async () => {
  const dispose = vi.fn();
  const getState = vi.fn();
  mountFrame.mockReturnValue({ check: vi.fn(), getState, dispose });
  const post = vi.spyOn(api, "post");
  let wrapper = start();
  await flushPromises();
  options().onReady?.();
  options().onDraft?.({ start: 1 });
  await flushPromises();
  expect(JSON.parse(localStorage.getItem(key)!).answer).toEqual({ interactiveDraft: { start: 1 } });
  expect(wrapper.findComponent({ name: "LearningSupportPanel" }).props("assistantState")).toEqual({
    question_id: "lamps",
    round_id: "round-interactive",
    round_item_id: 500,
  });
  expect(post).not.toHaveBeenCalled();
  await wrapper.get('button[aria-label="下一题"]').trigger("click");
  expect(dispose).toHaveBeenCalledOnce();
  await wrapper.get('button[aria-label="上一题"]').trigger("click");
  expect(options().initialDraft).toEqual({ start: 1 });
  wrapper.unmount();
  wrapper = start();
  await flushPromises();
  expect(options().initialDraft).toEqual({ start: 1 });
  expect(post).not.toHaveBeenCalled();
  expect(getState).not.toHaveBeenCalled();
  wrapper.unmount();
});

it("checks only on explicit submission, retries frozen receipt with round_item_id, and locks item after verdict", async () => {
  const result: InteractiveResult = { value: [1, 3, 5, 7], correct: true, message: "四盏路灯亮了" };
  const check = vi.fn().mockResolvedValue(result);
  mountFrame.mockReturnValue({ check, getState: vi.fn(), dispose: vi.fn() });
  const post = vi
    .spyOn(api, "post")
    .mockRejectedValueOnce(new Error("网络断开"))
    .mockResolvedValue(accepted);
  let wrapper = start();
  await flushPromises();
  expect(wrapper.get(".submission-actions button").attributes()).toHaveProperty("disabled");
  options().onReady?.();
  await flushPromises();
  expect(check).not.toHaveBeenCalled();
  await wrapper.get(".submission-actions button").trigger("click");
  await flushPromises();
  expect(wrapper.text()).toContain("网络断开");
  expect(wrapper.get(".submission-actions button:not(.primary)").attributes()).toHaveProperty(
    "disabled",
  );
  const request = post.mock.calls[0]![1];
  expect(request).toMatchObject({
    question_id: "lamps",
    mode: "submit",
    answer: result,
    round_id: "round-interactive",
    round_item_id: 500,
    idempotency_key: expect.any(String),
  });
  expect(JSON.stringify(request)).not.toContain("private-author-script");
  wrapper.unmount();
  wrapper = start();
  await flushPromises();
  expect(wrapper.get(".submission-actions button").text()).toBe("重试提交");
  expect(wrapper.get(".submission-actions button:not(.primary)").attributes()).toHaveProperty(
    "disabled",
  );
  await wrapper.get(".submission-actions button").trigger("click");
  await flushPromises();
  expect(check).toHaveBeenCalledOnce();
  expect(post.mock.calls[1]![1]).toEqual(request);
  expect(wrapper.get(".practice-question-heading h3").text()).toContain("2. 判断");
  await wrapper.get('button[aria-label="上一题"]').trigger("click");
  expect(wrapper.get(".submission-result").text()).toContain("回答正确");
  expect(wrapper.get(".submission-result").text()).toContain("四盏路灯亮了");
  // Single-verdict lock: once graded in this round, submit button is hidden
  expect(wrapper.find(".submission-actions").exists()).toBe(false);
  wrapper.unmount();
});

it("keeps local failures and late checks out of submissions", async () => {
  let resolve!: (result: InteractiveResult) => void;
  const check = vi.fn(
    () =>
      new Promise<InteractiveResult>((done) => {
        resolve = done;
      }),
  );
  mountFrame.mockReturnValue({ check, getState: vi.fn(), dispose: vi.fn() });
  const post = vi.spyOn(api, "post");
  const wrapper = start();
  await flushPromises();
  options().onError?.("脚本初始化失败");
  await flushPromises();
  expect(wrapper.text()).toContain("脚本初始化失败");
  expect(wrapper.get(".submission-actions button").attributes()).toHaveProperty("disabled");
  await wrapper.get(".error button").trigger("click");
  options().onReady?.();
  await flushPromises();
  await wrapper.get(".submission-actions button").trigger("click");
  expect(wrapper.get(".submission-actions button:not(.primary)").attributes()).toHaveProperty(
    "disabled",
  );
  wrapper.unmount();
  resolve({ value: null, correct: false, message: "稍后返回的回执" });
  await flushPromises();
  expect(post).not.toHaveBeenCalled();
});

it("resets only an unanswered interactive exercise with a fresh frame while preserving sibling drafts", async () => {
  const mountOptions = { check: vi.fn(), getState: vi.fn(), dispose: vi.fn() };
  mountFrame.mockReturnValue(mountOptions);
  const post = vi.spyOn(api, "post");
  const other = { ...practice.questions[0]!, id: "backpack", title: "整理背包" };
  const activity: Activity = {
    ...practice,
    questions: [...practice.questions, other],
    active_round: makeRound([
      { id: 500, question_id: "lamps" },
      { id: 501, question_id: "other" },
      { id: 502, question_id: "backpack" },
    ]),
  };
  const otherKey = "draft:1:2:practice:workshop:item:502";
  const otherDraft = { items: ["宝石"] };
  localStorage.setItem(key, JSON.stringify({ answer: { interactiveDraft: { start: 1 } }, code: "" }));
  const otherSaved = JSON.stringify({ answer: { interactiveDraft: otherDraft }, code: "" });
  localStorage.setItem(otherKey, otherSaved);
  let wrapper = start("practice", false, activity);
  await flushPromises();
  expect(options().initialDraft).toEqual({ start: 1 });
  const oldFrame = wrapper.get("iframe").element;
  const oldCallbacks = options();
  oldCallbacks.onError?.("载入此前的草稿失败");
  await flushPromises();
  expect(wrapper.text()).toContain("载入此前的草稿失败");
  await wrapper.get(".submission-actions button:not(.primary)").trigger("click");
  expect(mountOptions.dispose).toHaveBeenCalledOnce();
  expect(mountFrame).toHaveBeenCalledTimes(2);
  expect(wrapper.get("iframe").element).not.toBe(oldFrame);
  expect(options().initialDraft).toBeUndefined();
  expect(wrapper.text()).not.toContain("载入此前的草稿失败");
  oldCallbacks.onDraft?.({ start: 9 });
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ answer: null });
  expect(localStorage.getItem(otherKey)).toBe(otherSaved);
  expect(post).not.toHaveBeenCalled();
  expect(mountOptions.check).not.toHaveBeenCalled();
  expect(mountOptions.getState).not.toHaveBeenCalled();

  await wrapper.get(".submission-actions button:not(.primary)").trigger("click");
  expect(mountFrame).toHaveBeenCalledTimes(3);
  await wrapper.get('button[aria-label="下一题"]').trigger("click");
  expect(wrapper.find(".submission-actions button:not(.primary)").exists()).toBe(false);
  await wrapper.get('button[aria-label="下一题"]').trigger("click");
  expect(options().initialDraft).toEqual(otherDraft);
  wrapper.unmount();
  wrapper = start("practice", false, activity);
  await flushPromises();
  expect(options().initialDraft).toBeUndefined();
  wrapper.unmount();
});

it("waits for the new frame before accepting submissions after reset", async () => {
  const check = vi.fn().mockResolvedValue({ correct: false, value: 0, message: "再试一次" });
  mountFrame.mockReturnValue({ check, getState: vi.fn(), dispose: vi.fn() });
  const post = vi
    .spyOn(api, "post")
    .mockResolvedValue({ ...accepted, id: "new-receipt", status: "wrong_answer" });
  localStorage.setItem(key, JSON.stringify({ answer: { interactiveDraft: { start: 5 } }, code: "" }));
  const wrapper = start();
  await flushPromises();
  const previous = options();
  previous.onReady?.();
  await flushPromises();
  const submit = wrapper.get(".submission-actions button.primary");
  expect(submit.attributes()).not.toHaveProperty("disabled");

  await wrapper.get(".submission-actions button:not(.primary)").trigger("click");
  expect(options()).not.toBe(previous);
  expect(options().initialDraft).toBeUndefined();
  previous.onReady?.();
  await flushPromises();
  expect(submit.attributes()).toHaveProperty("disabled");
  await submit.trigger("click");
  expect(check).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  options().onReady?.();
  await flushPromises();
  expect(submit.attributes()).not.toHaveProperty("disabled");
  await submit.trigger("click");
  await flushPromises();
  expect(check).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledOnce();
  wrapper.unmount();
});

it("hides interactive correct_answer while displaying public feedback and explanation on wrong answer", async () => {
  const check = vi.fn().mockResolvedValue({ correct: false, value: [2], message: "第 2 盏灯未亮" });
  mountFrame.mockReturnValue({ check, getState: vi.fn(), dispose: vi.fn() });
  vi.spyOn(api, "post").mockResolvedValue({
    ...accepted,
    status: "wrong_answer",
    feedback: {
      detail: "第 2 盏灯未亮",
      correct_answer: "SECRET_SHOULD_NOT_SHOW",
      explanation: "注意检查循环的奇偶条件。",
    },
  });
  const wrapper = start();
  await flushPromises();
  options().onReady?.();
  await flushPromises();
  await wrapper.get(".submission-actions button.primary").trigger("click");
  await flushPromises();
  expect(wrapper.get(".submission-result").text()).toContain("第 2 盏灯未亮");
  expect(wrapper.get(".submission-result").text()).toContain("注意检查循环的奇偶条件");
  expect(wrapper.get(".submission-result").text()).not.toContain("SECRET_SHOULD_NOT_SHOW");
  wrapper.unmount();
});

it("rejects a misconfigured assessment before loading a frame or creating an attempt", async () => {
  const get = vi.spyOn(api, "get");
  const wrapper = start("assessment");
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("交互练习题仅可用于练习");
  expect(mountFrame).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
  wrapper.unmount();
});

function mockChat() {
  vi.spyOn(api, "get").mockResolvedValue({ available: true, reason: "" });
  const post = vi.spyOn(api, "post").mockResolvedValue({ id: "chat" });
  const stream = vi.spyOn(globalThis, "fetch").mockImplementation(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
      ),
  );
  return { post, stream };
}

it("reads the mounted exercise only on Send, keeping its question ID and round_item_id if the student navigates while reading", async () => {
  const { post, stream } = mockChat();
  const check = vi.fn();
  let resolve!: (state: { lit: number[] }) => void;
  const getState = vi.fn(
    () =>
      new Promise<{ lit: number[] }>((done) => {
        resolve = done;
      }),
  );
  mountFrame.mockReturnValue({ check, getState, dispose: vi.fn() });
  const wrapper = start("practice", true);
  await flushPromises();
  options().onReady?.();
  options().onDraft?.({ privateDraft: "only on this device" });
  await wrapper.get('[role="tab"][aria-controls$="-assistant"]').trigger("click");
  const draftBefore = localStorage.getItem(key);
  await wrapper.get("textarea").setValue("哪些路灯亮着？");
  expect(getState).not.toHaveBeenCalled();
  await wrapper.get(".assistant-composer").trigger("submit");
  expect(getState).toHaveBeenCalledOnce();
  expect(stream).not.toHaveBeenCalled();
  await wrapper.get('button[aria-label="下一题"]').trigger("click");
  resolve({ lit: [0, 2, 4, 6] });
  await flushPromises();
  const body = JSON.parse(stream.mock.calls[0]![1]!.body as string);
  expect(body.state).toEqual({
    question_id: "lamps",
    round_id: "round-interactive",
    round_item_id: 500,
    interactive_state: { available: true, value: { lit: [0, 2, 4, 6] } },
  });
  expect(check).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe(draftBefore);
  expect(post.mock.calls.map((call) => call[0])).toEqual(["/assistant/sessions"]);
  await wrapper.get("textarea").setValue("我在做哪一题？");
  await wrapper.get(".assistant-composer").trigger("submit");
  await flushPromises();
  expect(JSON.parse(stream.mock.calls[1]![1]!.body as string).state).toEqual({
    question_id: "other",
    round_id: "round-interactive",
    round_item_id: 501,
    answer: "",
    code: "",
  });
  expect(getState).toHaveBeenCalledOnce();
  wrapper.unmount();
});

it("still sends the question and round_item_id when the exercise has no readable state, without using the local draft as a fallback", async () => {
  const { stream } = mockChat();
  const check = vi.fn();
  mountFrame.mockReturnValue({
    check,
    getState: vi.fn().mockRejectedValue(new Error("未注册 getState")),
    dispose: vi.fn(),
  });
  const wrapper = start("practice", true);
  await flushPromises();
  options().onReady?.();
  options().onDraft?.({ privateDraft: "only on this device" });
  await wrapper.get("textarea").setValue("怎样开始？");
  await wrapper.get(".assistant-composer").trigger("submit");
  await flushPromises();
  expect(JSON.parse(stream.mock.calls[0]![1]!.body as string).state).toEqual({
    question_id: "lamps",
    round_id: "round-interactive",
    round_item_id: 500,
    interactive_state: { available: false },
  });
  expect(check).not.toHaveBeenCalled();
  wrapper.unmount();
});
