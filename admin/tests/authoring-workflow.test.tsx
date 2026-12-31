import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssemblyState } from "@/features/assessments/authoring-flow";
import {
  activitySelection, canApprove, createInput, fillActivity, planFor, restoreSheet, sheetContext, startPlan, stepFor,
  type Sheet,
} from "@/features/authoring/plan";
import { Review } from "@/features/authoring/review";
import { QuestionView } from "@/features/authoring/question";
import { SourceProvider } from "@/features/authoring/sources";
import { useWorkflow } from "@/features/authoring/use-workflow";
import { authoringApi, type AuthoringJob, type AuthoringSlot } from "@/lib/authoring-api";

afterEach(() => { vi.restoreAllMocks(); });

function paper(): AssemblyState {
  return {
    mode: "fixed", title: "第五章测验", assessmentTier: "custom", splitCoding: true, assessmentOnly: true,
    selectedKpIds: [15, 16], difficulty: "all", includeUntagged: false, fillDiff: "中",
    fillPreset: "match_paper", fillRatios: { single: 1, multiple: 0, true_false: 0, fill_blank: 0 },
    reassembled: true, manual: false, allocation: null, programmingTier: "custom",
    codingFillCounts: { fill_code: 0, debug: 1, design: 0 }, estimated: 10, minutes: 10, totalTargetCount: 4,
    selected: ["old-1", "old-2"], vacancies: { debug: 1, boolean: 1 }, quotas: { single_choice: 2, debug: 1, boolean: 1 },
    fixedPlan: [
      { pointId: 15, slot: "single_choice", questionId: "old-1" },
      { pointId: 15, slot: "debug" },
      { pointId: 16, slot: "single_choice", questionId: "old-2" },
      { pointId: 16, slot: "boolean" },
    ],
  };
}

function slot(id: string, extra: Partial<AuthoringSlot> = {}): AuthoringSlot {
  return {
    id, chapter_id: 5, point_id: 16, kind: "boolean", version: 2, topic: "循环", angle: "判断结果",
    checked: false, skipped: false, error: "", warnings: [], status: "review",
    question: {
      id: "q-" + id, prompt: "判断表达式 " + id, title: "循环题", kind: "boolean", options: [], samples: [],
      source: { explanation: "初始条件成立" }, answer: true, chapter_ids: [5], knowledge_point_ids: [16],
    },
    ...extra,
  };
}

function updateSlots(slots: AuthoringSlot[], ...updates: AuthoringSlot[]) {
  return slots.map(s => updates.find(next => next.id === s.id) ?? s);
}

function job(extra: Partial<AuthoringJob> = {}): AuthoringJob {
  return {
    id: "test-batch", title: "循环练习", origin: "bank", request_id: "initial", created_at: "", updated_at: "",
    status: "review", source: "all_new", requirements: "考查边界", refs: [], difficulty: "medium", revision: 9,
    total: 2, review: 2, completed: 2, failed: 0, checked: 0, approved: 0,
    slots: [slot("a"), slot("b")], usage: { requests: 1, input: 10, cached: 8, output: 20 }, ...extra,
  };
}

function callbacks() {
  return { courseId: 7, viewerId: 10, changed: vi.fn(), refresh: vi.fn(), close: vi.fn(), reopen: vi.fn() };
}

function ReviewSession({ initial, cb }: { initial: AuthoringJob; cb: ReturnType<typeof callbacks> }) {
  const session = useWorkflow(cb, restoreSheet(initial), initial);
  return <SourceProvider courseId={cb.courseId} viewerId={cb.viewerId} sheet={session.sheet} enabled={false}>
    <Review session={session} job={session.job!} />
  </SourceProvider>;
}

describe("出题计划和回填", () => {
  it("按原题位补齐空缺，保留已有题目、顺序与编程子类型", () => {
    const state = paper();
    const choice = activitySelection(5, state, {});
    expect(choice.source).toBe("bank_first");
    expect(choice.slots).toEqual([
      { id: "p-1", point_id: 15, chapter_id: 5, kind: "python", coding_type: "debug" },
      { id: "p-3", point_id: 16, chapter_id: 5, kind: "boolean" },
    ]);
    const partial = fillActivity(state, { slots: [
      slot("p-1", { status: "review" }),
      slot("p-3", { status: "approved", question_id: "new" }),
    ] });
    expect(partial.selected).toEqual(["old-1", "old-2", "new"]);
    expect(partial.vacancies).toEqual({ debug: 1 });
    expect(partial.fixedPlan?.[3].questionId).toBe("new");
    expect(state.fixedPlan?.[3].questionId).toBeUndefined();
    const fresh = activitySelection(5, state, { replace: true });
    expect(fresh.source).toBe("all_new");
    expect(fresh.slots).toHaveLength(4);
  });

  it("按知识点的每个题型生成固定题位，多题不共用编号", () => {
    const state = { ...paper(), mode: "goals" as const, kpFillOverrides: { 16: 2 } };
    const selection = activitySelection(5, state, { goals: [
      [15, { single: 2, code_input: 1 }], [16, { true_false: 1, fill_blank: 1, code_order: 1, code_compare: 1 }],
    ] });
    expect(selection.slots.map(s => s.kind)).toEqual([
      "single_choice", "single_choice", "code_input", "boolean", "fill", "code_order", "code_compare",
    ]);
    expect(new Set(selection.slots.map(s => s.id)).size).toBe(7);
    expect(fillActivity(state, job()).kpFillOverrides).toEqual({});
  });

  it("随堂草稿包含插入位置和课件，恢复后不把服务器验题内容发回模型", () => {
    const initial = { materialId: 8, pageNo: 12 };
    const sheet: Sheet = {
      entry: { type: "lesson", ...initial },
      selection: { title: "第 12 页", source: "all_new", initial,
        slots: [{ id: "a", chapter_id: 5, point_id: 16, kind: "boolean", after_page_no: 12 }] },
    };
    const input = createInput(sheet, startPlan(sheet), "save", []);
    expect(input).toMatchObject({ material_id: 8, origin: "lesson", generate_ids: [], context: { pending_return: true, initial } });
    const task = job({ ...input, slots: [slot("a", { after_page_no: 12 })] });
    expect(restoreSheet(task).entry).toEqual(sheet.entry);
    expect(restoreSheet({ ...task, material_id: 9 }).entry).toEqual({ type: "bank" });
    expect(planFor(task).slots[0]).not.toHaveProperty("question");
    expect(planFor(task).slots[0]).toMatchObject({ after_page_no: 12 });
  });

  it("只对未跳过、未命中重复、无待采用建议的完整待审题开放入库", () => {
    const s = slot("a");
    expect(canApprove(s)).toBe(true);
    expect(canApprove({ ...s, skipped: true })).toBe(false);
    expect(canApprove({ ...s, blocked_reason: "答案不符合程序输出" })).toBe(false);
    expect(canApprove({ ...s, duplicate: { exact: false, prompt: "相似" } })).toBe(false);
    expect(canApprove({ ...s, suggestion: s.question })).toBe(false);
    expect(canApprove({ ...s, status: "approved" })).toBe(false);
    expect(canApprove({ ...s, question: null })).toBe(false);
  });
});

describe("教师出题操作", () => {
  it("确认框中待通过的题已变更或重新验算失败时，不提交过期勾选", async () => {
    const draft = job({ slots: [slot("a", { version: 3 }), slot("b", { blocked_reason: "输出错误" })] });
    const cb = callbacks();
    const send = vi.spyOn(authoringApi, "act");
    const { result } = renderHook(() => useWorkflow(cb, restoreSheet(draft), draft));
    await act(async () => { await result.current.action("approve", [slot("a")]); });
    expect(result.current.error).toContain("审核状态已变化");
    await act(async () => { await result.current.action("check", [slot("b")]); });
    expect(result.current.error).toContain("审核状态已变化");
    expect(send).not.toHaveBeenCalled();
  });

  it("草稿过期后允许重新读取或退出，不反复保存覆盖新版本", async () => {
    const draft = job({ status: "draft", completed: 0, review: 0,
      slots: [slot("a", { status: "pending", question: null })] });
    const cb = callbacks();
    const send = vi.spyOn(authoringApi, "act").mockRejectedValue(new Error("任务已更新，请刷新后再试"));
    const { result } = renderHook(() => useWorkflow(cb, restoreSheet(draft), draft));
    act(() => result.current.change({ ...result.current.plan, requirements: "改成阅读代码" }));
    act(() => result.current.suspend(true));
    await waitFor(() => expect(result.current.error).toContain("任务已更新"));
    act(() => result.current.suspend());
    expect(result.current.recovery).toBe("exit");
    expect(cb.close).not.toHaveBeenCalled();
    act(() => result.current.askRecovery("reload"));
    act(() => result.current.recover());
    expect(cb.reopen).toHaveBeenCalledWith(draft.id);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][2]).toMatchObject({ action: "save", expected_revision: 9 });
  });
  it("明确暂存时不请求生成，短时间内连续提交只生成一个任务", async () => {
    const api = vi.spyOn(authoringApi, "create").mockResolvedValue(job({ status: "draft", review: 0, completed: 0 }));
    const cb = callbacks();
    const { result } = renderHook(() => useWorkflow(cb, { entry: { type: "bank" } }));
    act(() => result.current.next({ title: "测试", source: "all_new", slots: planFor(job()).slots }));
    expect(api).not.toHaveBeenCalled();
    act(() => { result.current.suspend(true); result.current.suspend(true); });
    await waitFor(() => expect(cb.close).toHaveBeenCalledOnce());
    expect(api).toHaveBeenCalledOnce();
    expect(api.mock.calls[0][1]).toMatchObject({ generate_ids: [], origin: "bank" });
  });

  it("试出只发指定题，丢失响应后复用请求编号，继续生成仅提交剩余题位与最新版本", async () => {
    const partial = job({ review: 1, completed: 1, slots: [slot("a"), slot("b", { status: "pending", version: 6, question: null })] });
    const api = vi.spyOn(authoringApi, "create").mockRejectedValueOnce(new Error("超时")).mockResolvedValue(partial);
    const send = vi.spyOn(authoringApi, "act").mockResolvedValue(job());
    const cb = callbacks();
    const { result } = renderHook(() => useWorkflow(cb, { entry: { type: "bank" } }));
    act(() => result.current.next({ title: "标题", source: "all_new", slots: planFor(partial).slots }));
    await act(async () => { await result.current.generate(["a"]); });
    expect(result.current.error).toContain("超时");
    await act(async () => { await result.current.generate(["a"]); });
    expect(api.mock.calls[0][1]).toEqual(api.mock.calls[1][1]);
    expect(api.mock.calls[1][1].generate_ids).toEqual(["a"]);
    expect(result.current.step).toBe("work");
    await act(async () => { await result.current.generate(["b"]); });
    expect(send).toHaveBeenCalledWith(7, "test-batch", expect.objectContaining({
      action: "generate", slots: [{ id: "b", version: 6 }], expected_revision: 9,
    }));
    expect(result.current.step).toBe("work");
  });

  it("第 9 题出题期间可直接启动第 10 题、审核第 1 题，新结果不抢走当前题目", async () => {
    const user = userEvent.setup();
    const slots = Array.from({ length: 41 }, (_, i) => slot(String(i + 1),
      i === 0 ? {} : { status: "pending", question: null }));
    const initial = job({ slots, total: 41, completed: 1, review: 1, plan_revision: 5 });
    const ninth = slot("9", { status: "running", question: null, version: 4, note: "只考赋值" });
    const tenth = slot("10", { status: "queued", question: null, version: 3 });
    const first = slot("1", { checked: true, version: 3 });
    const active = { ...initial, revision: 12, plan_revision: 11, status: "running" as const, slots: updateSlots(slots, ninth) };
    const both = { ...active, revision: 14, slots: updateSlots(active.slots, tenth) };
    const ready = { ...both, completed: 2, review: 2, checked: 1, revision: 16,
      slots: updateSlots(both.slots, first, slot("10", { version: 5 })) };
    vi.spyOn(authoringApi, "detail").mockResolvedValue(active);
    const send = vi.spyOn(authoringApi, "act").mockResolvedValueOnce(active).mockResolvedValueOnce(both)
      .mockResolvedValueOnce(ready).mockResolvedValueOnce({
        ...ready, approved: 1, checked: 0, review: 2, completed: 3, status: "review", revision: 18,
        slots: updateSlots(ready.slots, { ...first, status: "approved", question_id: "q-1" }, slot("9")),
      });
    const cb = callbacks();
    render(<ReviewSession initial={initial} cb={cb} />);
    const row = (i: number) => document.querySelectorAll<HTMLButtonElement>(".wf-task > .wf-item")[i - 1];
    await user.click(row(9));
    await user.type(screen.getByRole("textbox", { name: "这道题的补充要求" }), "只考赋值");
    await user.click(screen.getByRole("button", { name: "生成本题" }));
    expect(send.mock.calls[0][2]).toMatchObject({
      action: "generate", slots: [{ id: "9", version: 2 }], expected_plan_revision: 5,
    });
    expect(send.mock.calls[0][2].plan?.slots[8].note).toBe("只考赋值");
    expect(screen.getByRole("button", { name: "停止本题" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "生成第 10 题" }));
    expect(send.mock.calls[1][2]).toMatchObject({
      action: "generate", slots: [{ id: "10", version: 2 }], expected_plan_revision: 11,
    });
    expect(screen.getByRole("heading", { name: "第 9 题" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "生成第 10 题" })).toBeNull();
    await user.click(row(1));
    expect(screen.getByRole("button", { name: "AI 改题" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /通过本题/ }));
    expect(send.mock.calls[2][2]).toMatchObject({ action: "check", slots: [{ id: "1", version: 2 }] });
    expect(screen.getByRole("heading", { name: "第 10 题" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /入库已通过的题/ }));
    await user.click(await screen.findByRole("button", { name: "确认入库" }));
    expect(send.mock.calls[3][2]).toMatchObject({ action: "approve", slots: [{ id: "1", version: 3 }] });
    expect(screen.getByRole("heading", { name: "第 10 题" })).toBeVisible();
    expect(cb.close).not.toHaveBeenCalled();
  });

  it("整批继续生成跳过已提交、待审和失败的题，逐题审核会回到下一道未生成题", async () => {
    const user = userEvent.setup();
    const slots = [slot("ready"), slot("waiting", { status: "queued", question: null }),
      slot("failed", { status: "failed", question: null, error: "生成失败" }),
      slot("a", { status: "pending", question: null }), slot("b", { status: "pending", question: null })];
    const initial = job({ slots, status: "running", total: 5, completed: 1, failed: 1, review: 1, plan_revision: 7 });
    const checked = { ...initial, checked: 1, revision: 10, slots: updateSlots(slots, slot("ready", { checked: true })) };
    vi.spyOn(authoringApi, "detail").mockResolvedValue(initial);
    const send = vi.spyOn(authoringApi, "act").mockResolvedValueOnce(checked).mockResolvedValueOnce({
      ...checked, revision: 11, slots: checked.slots.map(s => s.status === "pending" ? { ...s, status: "queued" } : s),
    });
    render(<ReviewSession initial={initial} cb={callbacks()} />);
    await user.click(screen.getByRole("button", { name: /通过本题/ }));
    expect(screen.getByRole("heading", { name: "第 4 题" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "整批命题要求" }));
    await user.click(screen.getByRole("button", { name: "生成剩余 2 题" }));
    expect(send.mock.calls[1][2]).toMatchObject({
      action: "generate", expected_plan_revision: 7, slots: [{ id: "a", version: 2 }, { id: "b", version: 2 }],
    });
    expect(screen.getByRole("button", { name: "重试第 3 题" })).toBeEnabled();
  });

  it("任务进度更新不覆盖草稿，发出第二题之前启动的旧轮询不能提前停止刷新", async () => {
    vi.useFakeTimers();
    try {
      const current = job({ status: "running", completed: 0, review: 0, plan_revision: 1,
        slots: [slot("a", { status: "running", question: null }), slot("b", { status: "pending", question: null })] });
      const saved = { ...current, plan_revision: 11, revision: 11, requirements: "只考表达式" };
      const running = { ...saved, revision: 13, slots: [slot("a"), slot("b", { status: "queued", question: null })] };
      const late = { ...saved, revision: 12, status: "review" as const, slots: [slot("a"), current.slots[1]] };
      let resolve!: (job: AuthoringJob) => void;
      const pending = new Promise<AuthoringJob>(r => { resolve = r; });
      const detail = vi.spyOn(authoringApi, "detail").mockReturnValueOnce(pending)
        .mockResolvedValue(job({ ...saved, status: "review", revision: 15, slots: [slot("a"), slot("b")] }));
      const send = vi.spyOn(authoringApi, "act").mockResolvedValueOnce(saved).mockResolvedValueOnce(running);
      const { result } = renderHook(() => useWorkflow(callbacks(), restoreSheet(current), current));
      act(() => result.current.change({ ...result.current.plan, requirements: "只考表达式" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(send.mock.calls[0][2]).toMatchObject({ action: "save", expected_plan_revision: 1, plan: { requirements: "只考表达式" } });
      await act(async () => { await result.current.generate(["b"]); });
      expect(send.mock.calls[1][2].expected_plan_revision).toBe(11);
      await act(async () => { resolve(late); });
      expect(result.current.job?.revision).toBe(13);
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(detail).toHaveBeenCalledTimes(2);
      expect(result.current.job?.revision).toBe(15);
      expect(result.current.active).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("查看题目时展示当时发出的整批要求，后续修改只出现在还未生成的题目上", async () => {
    const user = userEvent.setup();
    const initial = job({ slots: [slot("a"), slot("b", { status: "pending", question: null })],
      earlier_requirements: [{ slot_ids: ["a"], requirements: "只考循环", refs: [], difficulty: "easy" }] });
    render(<ReviewSession initial={initial} cb={callbacks()} />);
    await user.click(screen.getByRole("button", { name: /命题要求与课件/ }));
    expect(screen.getByText("只考循环")).toBeVisible();
    expect(screen.queryByText("考查边界")).toBeNull();
    await user.click(screen.getByRole("button", { name: "下一题" }));
    expect(screen.getByText("整批要求 · 适中")).toBeVisible();
    expect(screen.getByText("考查边界")).toBeVisible();
  });

  it("转入后台不会停止生成，显式停止保留已出的题并可重试其余题", async () => {
    const first = slot("a");
    const active = job({ status: "running", review: 1, completed: 1, slots: [first, slot("b", { status: "running", question: null })] });
    const stopped = job({ revision: 10, review: 1, completed: 1, slots: [first, slot("b", { status: "cancelled", version: 3, question: null })] });
    const send = vi.spyOn(authoringApi, "act").mockResolvedValueOnce(stopped).mockResolvedValueOnce(job({ revision: 11 }));
    const cb = callbacks();
    const { result } = renderHook(() => useWorkflow(cb, restoreSheet(active), active));
    act(() => result.current.suspend(true));
    expect(cb.close).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    await act(async () => { await result.current.action("stop", []); });
    expect(send.mock.calls[0][2]).toMatchObject({ action: "stop", slots: [] });
    expect(result.current.job?.slots[0]).toBe(first);
    await act(async () => { await result.current.action("retry", [stopped.slots[1]]); });
    expect(send.mock.calls[1][2]).toMatchObject({ action: "retry", slots: [{ id: "b", version: 3 }] });
  });

  it("逐题通过自动前进，入库确认只提交已经检查过的题目", async () => {
    const user = userEvent.setup();
    const initial = job();
    const checked = slot("a", { version: 3, checked: true });
    const send = vi.spyOn(authoringApi, "act")
      .mockResolvedValueOnce(job({ revision: 10, slots: [checked, slot("b")], checked: 1 }))
      .mockResolvedValueOnce(job({ revision: 11, approved: 1, review: 1,
        slots: [{ ...checked, status: "approved", question_id: "Q1" }, slot("b")] }));
    const cb = callbacks();
    render(<ReviewSession initial={initial} cb={cb} />);
    await user.click(screen.getByRole("button", { name: /通过本题/ }));
    await screen.findByText("第 2 题");
    expect(send.mock.calls[0][2]).toMatchObject({ action: "check", slots: [{ id: "a", version: 2 }] });
    await user.click(screen.getByRole("button", { name: /入库已通过的题/ }));
    expect(send).toHaveBeenCalledOnce();
    await user.click(await screen.findByRole("button", { name: "确认入库" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][2]).toMatchObject({ action: "approve", slots: [{ id: "a", version: 3 }] });
    expect(cb.close).not.toHaveBeenCalled();
    expect(cb.changed).toHaveBeenCalledOnce();
  });

  it("组合改题要求时难度互斥，取消后恢复保留答案和只补解析的范围", async () => {
    const user = userEvent.setup();
    render(<ReviewSession initial={job()} cb={callbacks()} />);
    const button = (name: string) => screen.getByRole("button", { name });
    await user.click(button("AI 改题"));
    const field = screen.getByRole("textbox", { name: "修改要求" });
    await user.click(button("补充解析"));
    expect(field).toHaveTextContent("只补充解析");
    await user.click(button("换个场景"));
    expect(field).not.toHaveTextContent("只补充解析");
    await user.click(button("提高难度"));
    await user.click(button("降低难度"));
    expect(button("提高难度")).toHaveAttribute("aria-pressed", "false");
    expect(button("降低难度")).toHaveAttribute("aria-pressed", "true");
    expect(field).toHaveTextContent("降低难度");
    expect(field).not.toHaveTextContent(/提高难度|保留原答案/);
    await user.click(button("降低难度"));
    await user.click(button("换个场景"));
    expect(field).toHaveTextContent("只补充解析中的关键推理步骤和常见易错点，保留原答案。");
  });

  it("复审有分歧的题显示具体原因，只能人工单独通过或重新复审", async () => {
    const user = userEvent.setup();
    const draft = slot("a", { verification: "manual", ai_review: { status: "attention", reason: "A 项的条件与题意不符。" } });
    const initial = job({ slots: [draft, slot("b")] });
    const send = vi.spyOn(authoringApi, "act").mockResolvedValueOnce(job({ revision: 10, slots: [
      { ...draft, version: 3, ai_review: { status: "matched" } }, slot("b"),
    ] }));
    render(<ReviewSession initial={initial} cb={callbacks()} />);
    expect(screen.getByText(/A 项的条件/)).toBeVisible();
    expect(screen.getByRole("button", { name: "原标答案" })).toBeVisible();
    expect(screen.queryByLabelText("正确选项")).toBeNull();
    expect(screen.getByRole("button", { name: /批量通过并入库.*1 题/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /通过本题/ })).toBeEnabled();
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "重新复审" }));
    await screen.findByText("AI 复审一致");
    expect(send.mock.calls[0][2]).toMatchObject({ action: "ai_review", slots: [{ id: "a", version: 2 }] });
    expect(screen.queryByText(/A 项的条件/)).toBeNull();
    expect(screen.getByRole("button", { name: /整批通过并入库.*2 题/ })).toBeEnabled();
  });

  it("旧草稿复验错误仍可改题，逐题和批量通过都跳过有明确错误的题", async () => {
    const user = userEvent.setup();
    const old = slot("a", { checked: true, verification: "manual", blocked_reason: "程序实际输出 2，参考答案为 3。",
      warnings: ["请人工核对", "请核对本题的答案和解析。", "包含未讲授的语法"] });
    const initial = job({ checked: 1, slots: [old, slot("b", { verification: "manual" })] });
    const cb = callbacks();
    const send = vi.spyOn(authoringApi, "act").mockResolvedValue(initial);
    render(<ReviewSession initial={initial} cb={cb} />);
    expect(screen.getByText(/程序实际输出 2/)).toBeInTheDocument();
    expect(screen.getByText("包含未讲授的语法")).toBeInTheDocument();
    expect(screen.queryByText(/请人工核对|请核对本题/)).toBeNull();
    expect(screen.getByRole("button", { name: "原标答案" })).toBeVisible();
    expect(screen.queryByLabelText("正确选项")).toBeNull();
    expect(screen.queryByLabelText("已通过")).toBeNull();
    expect(screen.getByRole("button", { name: /通过本题/ })).toBeDisabled();
    for (const name of ["手动改题", "AI 改题", "换一道"]) expect(screen.getByRole("button", { name })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /批量通过并入库.*1 题/ }));
    expect(screen.queryByText(/需要人工核对/)).toBeNull();
    await user.click(await screen.findByRole("button", { name: "确认入库" }));
    expect(send.mock.calls[0][2]).toMatchObject({ action: "approve", slots: [{ id: "b", version: 2 }] });
  });

  it("生成和换题只展示轮廓，连续改题扫过最近稿，独立复审不扫字", () => {
    const active = (props: Partial<AuthoringSlot>) => <ReviewSession initial={job({
      status: "running", total: 1, slots: [slot("a", { status: "running", ...props })],
    })} cb={callbacks()} key={JSON.stringify(props)} />;
    const view = render(active({ question: null }));
    expect(view.container.querySelector(".wf-outline")).toBeVisible();
    expect(view.container.querySelectorAll(".wf-outline-option")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "停止本题" })).toBeEnabled();
    view.rerender(active({ revising: true, replacement: true }));
    expect(view.container.querySelector(".wf-outline")).toBeVisible();
    expect(view.container.querySelector(".wf-question")).toBeNull();
    view.rerender(active({ revising: true, replacement: true, suggestion: slot("换题新稿").question }));
    expect(view.container.querySelector(".wf-outline")).toBeNull();
    expect(view.container.querySelector(".wf-question[data-sweeping]")).toHaveTextContent("判断表达式 换题新稿");
    view.rerender(active({ revising: true, retrying: true, attempts: 3 }));
    expect(view.container.querySelector(".wf-question[data-sweeping]")).toHaveTextContent("判断表达式 a");
    expect(view.container.querySelector(".wf-working")).toHaveTextContent("第 2 次重试中");
    view.rerender(active({ reviewing: true }));
    expect(view.container.querySelector(".wf-question")).not.toHaveAttribute("data-sweeping");
    expect(screen.getByRole("button", { name: "停止复审" })).toBeEnabled();
  });

  it("换一道从空白命题框开始，不带出原题和旧要求，确认才发起单题替换", async () => {
    const user = userEvent.setup();
    const first = slot("a", { note: "保留校园场景" });
    const initial = job({ slots: [first, slot("b")] });
    const send = vi.spyOn(authoringApi, "act").mockResolvedValue(initial);
    render(<ReviewSession initial={initial} cb={callbacks()} />);
    await user.click(screen.getByRole("button", { name: "换一道" }));
    expect(screen.getByRole("textbox", { name: "换题要求" })).toBeEmptyDOMElement();
    expect(screen.queryByText("参考答案")).not.toBeInTheDocument();
    expect(screen.getByText("新题命题要求")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "换一道" }));
    await user.type(screen.getByRole("textbox", { name: "换题要求" }), "改考列表边界");
    await user.click(screen.getByRole("button", { name: "生成新题" }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]).toMatchObject({
      action: "replace", slots: [{ id: "a", version: 2 }], note: "改考列表边界", refs: [],
    });
  });

  it("切题后回到上次修改稿，默认对比上一稿，再调整历史要求并继续修改", async () => {
    const user = userEvent.setup();
    const first = slot("a", {
      revision_round: 2, revision_history: [{ round: 1, note: "去掉括号" }, { round: 2, note: "加一句说明" }],
      revision_refs: [{ kind: "point", point_id: 72 }],
      previous_suggestion: slot("上一稿").question, suggestion: slot("最新稿").question,
      suggestion_checks: { verification: "computed", warnings: [] },
    });
    const initial = job({ slots: [slot("b"), first] });
    const send = vi.spyOn(authoringApi, "act").mockResolvedValue(initial);
    render(<ReviewSession initial={initial} cb={callbacks()} />);
    expect(screen.getByRole("region", { name: "题目修改差异" })).toHaveTextContent("上一稿");
    await user.click(screen.getByRole("button", { name: "对比原题" }));
    expect(screen.getByRole("region", { name: "题目修改差异" })).toHaveTextContent("判断表达式 a");
    await user.click(screen.getByRole("button", { name: /01.*判断/ }));
    expect(screen.getByText("判断表达式 b")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /02.*判断/ }));
    await user.click(screen.getByRole("button", { name: "继续改题" }));
    expect(screen.getByText("判断表达式 最新稿")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "修改要求" })).toHaveTextContent("知识点 72");
    await user.click(screen.getByTitle("移除引用"));
    await user.click(screen.getByText(/沿用要求/));
    await user.click(screen.getByRole("button", { name: "移除第 1 轮要求" }));
    await user.click(screen.getByRole("button", { name: "补充解析" }));
    await user.click(screen.getByRole("button", { name: "生成修改建议" }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][2]).toMatchObject({
      action: "revise", slots: [{ id: "a", version: 2 }], note: expect.stringContaining("补充解析"), omit_rounds: [1], refs: [],
    });
  });

  it("上百题时分开查看自动重试、未完成和需处理的题，标注题源可定位课件", async () => {
    const user = userEvent.setup();
    const slots = Array.from({ length: 102 }, (_, i) => slot(String(i + 1)));
    slots[91] = slot("92", { status: "queued", retrying: true, attempts: 2, question: null });
    slots[96] = slot("97", { status: "failed", error: "多次重试失败", question: null });
    slots[100] = slot("101", { error: "AI 复审失败", question: {
      ...slot("101").question!, source: { material_id: 18, page_no: 4, explanation: "循环" },
    } });
    const initial = job({ total: slots.length, review: 100, slots });
    const locate = vi.fn();
    window.addEventListener("authoring-locate-slide", locate);
    try {
      render(<ReviewSession initial={initial} cb={callbacks()} />);
      expect(screen.getByText("102 题")).toBeVisible();
      expect(screen.getByRole("button", { name: "未完成 1" })).toBeVisible();
      const filter = async (name: string) => {
        await user.click(screen.getByRole("button", { name: "切换题目状态" }));
        await user.click(await screen.findByRole("menuitem", { name }));
      };
      await filter("重试中 1");
      expect(screen.getByText("等待第 2 次重试", { selector: "[role=status]" })).toBeVisible();
      await filter("未完成 1");
      expect(screen.getByText("第 97 题 · 生成失败")).toBeVisible();
      await filter("需处理 1");
      await user.click(screen.getByRole("button", { name: "课件第 4 页" }));
      expect(locate.mock.calls[0][0].detail).toEqual({ materialId: 18, page: 4 });
    } finally {
      window.removeEventListener("authoring-locate-slide", locate);
    }
  });

  it("旧题的列表删除程序单独显示为代码，普通题干和原有代码块不重复转换", () => {
    const code = "ls = [1, 2, 3]\nls.pop(1)\ndel ls[0]\nprint(ls)";
    const q = slot("a").question!;
    const { container, rerender } = render(<QuestionView question={{ ...q, prompt: "以下代码会删除什么？\n" + code }} />);
    expect(container.querySelector("pre")?.textContent).toContain(code);
    expect(screen.getByLabelText("正确选项")).toBeVisible();
    rerender(<QuestionView question={{ ...q, prompt: "ls = [1, 2] 时，调用 ls.pop() 会返回什么？" }} />);
    expect(container.querySelector("pre")).toBeNull();
    rerender(<QuestionView question={{ ...q, prompt: "~~~python\n" + code + "\n~~~" }} />);
    expect(container.querySelectorAll("pre")).toHaveLength(1);
    expect(container.querySelector("pre")?.textContent).toContain(code);
  });

  it("完成的测验重开后使用原题序，活动保存只归档一次，不再新建待办", async () => {
    const context = sheetContext({ entry: { type: "activity", kind: "assessment", chapterId: 5 }, assembly: paper() });
    const completed = job({ status: "done", origin: "assessment", review: 0, approved: 2, context, slots: [
      slot("p-1", { status: "approved", question_id: "Q1" }), slot("p-3", { status: "approved", question_id: "Q2" }),
    ] });
    expect(stepFor(completed)).toBe("final");
    const send = vi.spyOn(authoringApi, "act").mockResolvedValue(completed);
    const create = vi.spyOn(authoringApi, "create");
    const cb = callbacks();
    const { result } = renderHook(() => useWorkflow(cb, restoreSheet(completed), completed));
    expect(result.current.sheet.assembly?.selected).toEqual(["old-1", "Q1", "old-2", "Q2"]);
    await act(async () => {
      const request = result.current.saved();
      result.current.suspend();
      await request;
    });
    expect(cb.close).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][2]).toMatchObject({ action: "save", expected_revision: 9, context: { pending_return: false } });
    const returned = { ...completed, context: send.mock.calls[0][2].context };
    expect(restoreSheet(returned).entry).toEqual({ type: "bank" });
  });
});
