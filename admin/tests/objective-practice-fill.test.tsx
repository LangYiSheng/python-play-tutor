import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ActivityWizardModal } from "@/features/assessments/activity-wizard-modal";
import { paperGaps, planAssessmentFill, practiceBatches, sortPracticeSelection, submitPracticeJobs } from "@/features/assessments/assessment-fill";

type Mode = "fixed" | "goals";
type Draft = { question_ids: string[]; job_ids: string[]; state: Record<string, unknown> };
type Counts = { single: number; multiple: number; true_false: number; fill_blank: number };
type Generation = { paper_mode: Mode; paper_batch_id: string; usage: string; counts?: Counts; point_quotas?: Counts[] };

const kinds = ["single_choice", "single_choice", "single_choice", "single_choice",
  "multiple_choice", "multiple_choice", "boolean", "boolean", "fill", "fill"];

function question(id: string, title: string, kind: string, status: "draft" | "ready") {
  return {
    id, title, kind, status, slot: kind, coding_type: "", can_approve: true,
    usage: "both", difficulty: "易", prompt_preview: title, prompt: title, has_samples: false,
    knowledge_point_ids: [81], knowledge_point_titles: ["表达式"],
    usages: [], used_in_assessment: false, used_in_practice: false, used_in_inserted_page: false,
  };
}

function practiceServer(readyCount: number, outcome: "partial" | "done" | "failure" | "running", bank = kinds) {
  const ready = bank.slice(0, readyCount).map((kind, i) => question(`q${i}`, `原有练习 ${i}`, kind, "ready"));
  const unrelated = question("before", "本章其他批次草稿", "boolean", "draft");
  const generated = [question("x", "本次生成甲", "single_choice", "draft"), question("y", "本次生成乙", "single_choice", "draft")];
  const papers = new Map<Mode, { revision: number; paper: Draft | null }>();
  const generations: Generation[] = [];
  const published: Record<string, unknown>[] = [];
  const polls: { mode: string | null; category: string | null; job_ids: string[] }[] = [];
  const writes: { mode: string | null; category: string | null; chapter: string | null; activity: string | null }[] = [];
  const approved: string[][] = [];
  const activityWrites: string[] = [];
  let latest: Mode = "goals";
  let draws = 0;
  const candidates = () => [...ready, ...generated.filter((q) => q.status === "ready")];
  const pending = () => [unrelated, ...(polls.length ? generated.filter((q) => q.status === "draft") : [])];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const mode = (url.searchParams.get("mode") ?? (papers.size === 1 && papers.has("fixed") ? "fixed" : latest)) as Mode;
    if (url.pathname.endsWith("/activity-assembly/paper")) {
      const existing = papers.get(mode) ?? { revision: 0, paper: null };
      if (init?.method === "PUT") {
        writes.push({ mode: url.searchParams.get("mode"), category: url.searchParams.get("category"),
          chapter: url.searchParams.get("chapter_id"), activity: url.searchParams.get("activity_id") });
        if (existing.revision !== body.revision) return Response.json({ detail: "草稿已更新" }, { status: 409 });
        latest = mode;
        const revision = existing.revision + 1;
        papers.set(mode, { revision, paper: body.paper });
        return Response.json({ revision });
      }
      const questions = [...candidates(), ...pending()].filter((q) => existing.paper?.question_ids.includes(q.id));
      return Response.json({ mode, ...existing, jobs: [], questions });
    }
    if (url.pathname.endsWith("/course-studio/jobs")) return Response.json({ jobs: [] });
    if (url.pathname.endsWith("/question-candidates")) return Response.json(candidates());
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      const counts = (items: typeof ready) => Object.fromEntries(
        [...new Set([...kinds, ...bank])].map((kind) => [kind, items.filter((q) => q.kind === kind).length]),
      );
      const ready_by_slot = counts(candidates());
      const draft_by_slot = counts(pending());
      return Response.json({
        chapter_id: 17, category: "objective_practice", chapter_title: "基础语法", difficulty: "all",
        total_ready: candidates().length, total_draft: pending().length,
        ready_by_slot, draft_by_slot, untagged_ready_by_slot: {}, untagged_draft_by_slot: {},
        untagged_ready: 0, untagged_draft: 0, existing_activities: [],
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: candidates().length,
          draft_total: pending().length, ready_by_slot, draft_by_slot }],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      if (body.mode === "fixed") {
        draws++;
        return Response.json({ questions: ready, total_requested: 10, total_picked: ready.length, total_shortage: 0, ok: true });
      }
      const shortage = Math.max(0, 5 - candidates().length);
      return Response.json({ mode: "goals", category: "objective_practice", ok: !shortage, total_shortage: shortage,
        goal_rows: [{ knowledge_point_id: 81, required_total: 1, reserve: 4, available_ready: candidates().length,
          shortage, by_kind_shortages: {} }], questions: [], slot_rows: [], feasible_goals: [] });
    }
    if (url.pathname.endsWith("/exercises/generate")) {
      generations.push(body);
      if (outcome === "failure") return Response.json({ detail: "出题服务暂时不可用" }, { status: 503 });
      return Response.json({ id: "practice-job", status: "queued", kind: "exercises_generate" }, { status: 202 });
    }
    if (url.pathname.endsWith("/activity-assembly/paper/jobs")) {
      polls.push({ mode: url.searchParams.get("mode"), category: url.searchParams.get("category"), job_ids: body.job_ids });
      if (outcome === "running") return Response.json({
        jobs: [{ id: "practice-job", status: "running", result: { requested: 10 } }], questions: [],
      });
      return Response.json({
        jobs: [{ id: "practice-job", status: outcome === "partial" ? "failed" : "done",
          result: { requested: outcome === "partial" ? 4 : 2, created: 2, question_ids: generated.map((q) => q.id) },
          error: outcome === "partial" ? "部分题目未通过校验" : "" }],
        questions: generated,
      });
    }
    if (url.pathname.endsWith("/activity-assembly/drafts")) return Response.json({ items: pending(), total: pending().length });
    if (url.pathname.endsWith("/questions/batch-approve")) {
      approved.push(body.question_ids);
      for (const item of generated) if (body.question_ids.includes(item.id)) item.status = "ready";
      return Response.json({ approved_ids: body.question_ids, errors: [] });
    }
    if (url.pathname.includes("/questions/")) {
      const q = generated.find((item) => url.pathname.endsWith(`/${item.id}`));
      if (q && init?.method === "PUT") q.status = body.status;
      return Response.json(q ?? unrelated);
    }
    if (url.pathname.includes("/activities/") && init?.method === "PUT") {
      activityWrites.push(url.pathname);
      return Response.json({ ok: true });
    }
    if (url.pathname.endsWith("/activities") && init?.method === "POST") {
      published.push(body);
      return Response.json({ ok: true }, { status: 201 });
    }
    return Response.json({});
  });
  return { generations, published, polls, papers, writes, approved, activityWrites, draws: () => draws };
}

function openPractice() {
  return render(<ActivityWizardModal open courseId={12} chapterId={17} initialKind="objective"
    onOpenChange={vi.fn()} onSaved={vi.fn()} />);
}

function editFixedPractice(published = true) {
  const close = vi.fn();
  render(<ActivityWizardModal open courseId={12} chapterId={17} initialKind="objective"
    editing={{ id: "practice-7", chapter_id: 17, title: "变量练习", kind: "practice",
      practice_kind: "objective", required: true, published, practice_rules: null,
      owner_id: 1, npc_key: null, assistant_allowed: true,
      knowledge_point_ids: [81], question_ids: ["q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9"] }}
    onOpenChange={close} onSaved={vi.fn()} />);
  return close;
}

async function openFixed(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("tab", { name: /本章草稿/ });
  const switcher = screen.queryByRole("button", { name: /改用固定题单/ });
  if (switcher) await user.click(switcher);
  await screen.findByRole("tab", { name: /已选题单/ });
}

afterEach(() => vi.unstubAllGlobals());

it("固定题单按老师删题后的空位补题，部分生成失败时保留待审题，重开后审核并按原顺序发布", async () => {
  const server = practiceServer(10, "partial");
  const user = userEvent.setup();
  const view = openPractice();
  await openFixed(user);
  if (!server.draws()) await user.click(screen.getByRole("button", { name: "按配额自动抽卷" }));
  await screen.findByRole("button", { name: "移除 原有练习 0" });
  for (let i = 0; i < 4; i++) {
    await user.click(screen.getByRole("button", { name: `移除 原有练习 ${i}` }));
    expect(screen.getByRole("tab", { name: /已选题单/ })).toHaveTextContent(String(9 - i));
    expect(screen.getByRole("button", { name: `开始 AI 补 ${i + 1} 题` })).toBeEnabled();
  }
  await user.click(screen.getByRole("button", { name: "开始 AI 补 4 题" }));
  expect(await screen.findByText("本次生成甲")).toBeVisible();
  expect(screen.getByRole("tab", { name: /已选题单/ })).toHaveTextContent("8");
  expect(server.generations).toEqual([expect.objectContaining({ usage: "both", paper_mode: "fixed" })]);
  const [request] = server.generations;
  expect(request.paper_batch_id).toBeTruthy();
  const counts = request.point_quotas?.[0] ?? request.counts;
  expect(counts).toMatchObject({ single: 4, multiple: 0, true_false: 0, fill_blank: 0 });
  expect(server.polls).toContainEqual({ mode: "fixed", category: "objective_practice", job_ids: ["practice-job"] });
  expect(screen.getByRole("button", { name: "重试 2 道" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "开始 AI 补 2 题" })).toBeEnabled();
  expect(screen.queryByText("本章其他批次草稿")).toBeNull();
  expect(screen.getByRole("button", { name: /发布$/ })).toBeDisabled();
  const expected = ["q4", "q5", "q6", "q7", "q8", "q9", "x", "y"];
  await waitFor(() => expect(server.papers.get("fixed")?.paper?.question_ids).toEqual(expected));
  expect(server.writes.every((w) =>
    w.mode === "fixed" && w.category === "objective_practice" && w.chapter === "17" && w.activity === null)).toBe(true);
  view.unmount();
  openPractice();
  expect(await screen.findByRole("tab", { name: /已选题单/ })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByText("本次生成乙")).toBeVisible();
  expect(screen.getByRole("button", { name: "重试 2 道" })).toBeEnabled();
  expect(server.draws()).toBe(1);
  await user.click(screen.getByRole("button", { name: "审核本题单 2 道题" }));
  await user.click(await screen.findByRole("button", { name: "通过本题单 (2)" }));
  await waitFor(() => expect(server.approved).toEqual([["x", "y"]]));
  await user.click(await screen.findByRole("button", { name: "按现有题池发布" }));
  await waitFor(() => expect(server.published).toEqual([expect.objectContaining({
    kind: "practice", practice_kind: "objective", published: true, practice_rules: null, question_ids: expected,
  })]));
});

it("按知识点刷题只审核本次补题，发布时继续按每轮知识点规则抽题", async () => {
  const server = practiceServer(3, "done");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  const review = await screen.findByRole("button", { name: "审核本次 2 道题" });
  expect(server.generations).toMatchObject([{ paper_mode: "goals", usage: "both",
    point_quotas: [{ knowledge_point_id: 81 }] }]);
  expect(server.polls).toContainEqual({ mode: "goals", category: "objective_practice", job_ids: ["practice-job"] });
  expect(screen.queryByRole("button", { name: /开始 AI 补 [1-9]/ })).toBeNull();
  await user.click(review);
  expect(screen.queryByText("本章其他批次草稿")).toBeNull();
  await user.click(await screen.findByRole("button", { name: "通过本次 (2)" }));
  await waitFor(() => expect(server.approved).toEqual([["x", "y"]]));
  const publish = await screen.findByRole("button", { name: "创建并发布" });
  await waitFor(() => expect(publish).toBeEnabled());
  await user.click(publish);
  await waitFor(() => expect(server.published).toHaveLength(1));
  expect(server.published[0]).toMatchObject({ practice_kind: "objective", published: true,
    practice_rules: { goals: [{ knowledge_point_id: 81, total: 1, by_kind: {} }] } });
  expect(server.published[0]).not.toHaveProperty("question_ids");
  expect(server.draws()).toBe(0);
});

it("出题提交失败后保留原有练习和空位，允许再次补题", async () => {
  const server = practiceServer(3, "failure");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  expect(await screen.findByText(/出题服务暂时不可用/)).toBeVisible();
  expect(screen.getByRole("button", { name: "开始 AI 补 2 题" })).toBeEnabled();
  expect(server.polls).toHaveLength(0);
  expect(server.published).toHaveLength(0);
});

it("切换练习模式隔离工作稿，知识点模式的待审题不占用固定题单", async () => {
  const server = practiceServer(3, "done");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  await screen.findByRole("button", { name: "审核本次 2 道题" });
  await waitFor(() => expect(server.papers.get("goals")?.paper?.question_ids).toEqual(["x", "y"]));
  await openFixed(user);
  expect(screen.queryByText("本次生成甲")).toBeNull();
  expect(screen.queryByRole("button", { name: /审核本题单/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /切回按知识点/ }));
  expect(await screen.findByRole("button", { name: "审核本次 2 道题" })).toBeEnabled();
  expect(server.generations).toHaveLength(1);
  expect(server.approved).toHaveLength(0);
});

it("已发布固定练习的待审题绑定原活动，保存工作稿不覆盖学生正在使用的题单", async () => {
  const server = practiceServer(10, "done");
  const user = userEvent.setup();
  const close = editFixedPractice();
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  await screen.findByRole("button", { name: "审核本题单 2 道题" });
  expect(server.generations).toMatchObject([{ paper_activity_id: "practice-7", paper_mode: "fixed", usage: "both" }]);
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(server.papers.get("fixed")?.paper?.question_ids.slice(-2)).toEqual(["x", "y"]);
  expect(server.published).toHaveLength(0);
  expect(server.activityWrites).toHaveLength(0);
});

it("已发布固定练习仅手动删题后可保存工作稿，不改动线上题单或调用 AI", async () => {
  const server = practiceServer(10, "done");
  const user = userEvent.setup();
  const close = editFixedPractice();
  await user.click(await screen.findByRole("button", { name: "移除 原有练习 3" }));
  expect(screen.getByRole("button", { name: "开始 AI 补 3 题" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(server.writes.at(-1)).toEqual({
    chapter: "17", mode: "fixed", category: "objective_practice", activity: "practice-7",
  });
  expect(server.papers.get("fixed")?.paper?.question_ids).toEqual(["q2", "q4", "q5", "q6", "q7", "q8", "q9"]);
  expect(server.generations).toHaveLength(0);
  expect(server.published).toHaveLength(0);
  expect(server.activityWrites).toHaveLength(0);
});

it("大题单按接口上限分批并保留练习归属，每个知识点的题数和各题型总量不变", async () => {
  const server = practiceServer(0, "done");
  const fixed = { single: 63, multiple: 19, true_false: 2, fill_blank: 1 };
  await submitPracticeJobs(12, 17, "practice-7", "中", fixed);
  expect(server.generations).toHaveLength(3);
  for (const key of Object.keys(fixed) as (keyof Counts)[]) {
    const numbers = server.generations.map((req) => req.counts?.[key] ?? 0);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(30);
    expect(numbers.reduce((a, b) => a + b, 0)).toBe(fixed[key]);
  }
  const plan = practiceBatches([{ id: 81, count: 47 }, { id: 82, count: 8 }],
    { single: 100, multiple: 0, true_false: 0, fill_blank: 0 });
  expect(plan.quotaByKpId.get(81)?.single).toBe(47);
  expect(plan.quotaByKpId.get(82)?.single).toBe(8);
  expect(plan.quotas.every((q) => q.single <= 20)).toBe(true);
  await submitPracticeJobs(12, 17, "practice-7", "中", plan.batches);
  expect(server.generations.map((body) => body.paper_mode)).toEqual(["fixed", "fixed", "fixed", "goals"]);
  expect(new Set(server.generations.map((body) => body.paper_batch_id)).size).toBe(4);
  for (const body of server.generations) {
    expect(body).toMatchObject({ usage: "both", paper_activity_id: "practice-7" });
    expect(body.paper_batch_id).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
  }
});

it("固定题位和知识点优先补齐指定的代码题，超限按题型拆批", async () => {
  const server = practiceServer(0, "done");
  const ratios = { single: 100, multiple: 0, true_false: 0, fill_blank: 0 };
  const plan = planAssessmentFill([
    { slot: "single_choice", label: "单选题", need: 2, gap: 2, draft: 0, avail: 0 },
    { slot: "code_order", label: "代码排序题", need: 32, gap: 31, draft: 1, avail: 0 },
    { slot: "code_compare", label: "代码辨析题", need: 2, gap: 1, draft: 0, avail: 1 },
  ], "custom", ratios);
  expect(plan.objectiveTotal).toBe(34);
  await submitPracticeJobs(12, 17, undefined, "中", plan.objectiveCounts);
  expect(server.generations.map((req) => req.counts)).toMatchObject([
    { single: 2, code_order: 30, code_compare: 1 },
    { single: 0, code_order: 1, code_compare: 0 },
  ]);
  const goals = practiceBatches([
    { id: 1, count: 25, minimum: { code_compare: 22, code_order: 1 } },
    { id: 2, count: 4, minimum: { code_order: 1, multiple: 2 } },
  ], ratios);
  expect(goals.quotaByKpId.get(1)).toMatchObject({ single: 2, code_order: 1, code_compare: 22 });
  expect(goals.quotaByKpId.get(2)).toMatchObject({ single: 1, code_order: 1, multiple: 2 });
  expect(goals.quotas.every((row) => (row.code_compare ?? 0) <= 20)).toBe(true);
  expect(goals.totals).toEqual({ single: 3, multiple: 2, true_false: 0, fill_blank: 0, code_compare: 22, code_order: 2 });
});

it("固定题单从同一处指定六类数量，沿用知识点的自定义比例也只补实际缺口", async () => {
  const server = practiceServer(0, "failure");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("radio", { name: /自定义/ }));
  expect(screen.getByLabelText("代码排序题百分比")).toBeVisible();
  await openFixed(user);
  expect(screen.queryByRole("radiogroup", { name: "出题题型配方" })).toBeNull();
  expect(screen.getByRole("combobox", { name: "补题目标难度" })).toBeEnabled();
  const total = screen.getByRole("spinbutton", { name: "题单总题数" });
  await user.clear(total);
  await user.type(total, "8");
  for (const [kind, count] of [["单选题", 1], ["多选题", 3], ["判断题", 1], ["填空题", 1], ["代码排序题", 1], ["代码辨析题", 1]] as const) {
    await user.type(screen.getByLabelText(kind + "至少"), String(count));
  }
  await user.click(screen.getByRole("button", { name: "开始 AI 补 8 题" }));
  await waitFor(() => expect(server.generations).toHaveLength(1));
  expect(server.generations[0]).toMatchObject({ paper_mode: "fixed", difficulty: "balanced",
    counts: { single: 1, multiple: 3, true_false: 1, fill_blank: 1, code_order: 1, code_compare: 1 } });
});

it("按知识点细调直接展示六题型，题库普通题已充足时仍为缺少的代码题出题", async () => {
  const server = practiceServer(5, "failure");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("button", { name: "按知识点设置题型" }));
  for (const kind of ["单选题", "多选题", "判断题", "填空题", "代码排序题", "代码辨析题"]) {
    expect(screen.getByLabelText("表达式" + kind + "至少")).toBeVisible();
  }
  await user.type(screen.getByLabelText("表达式代码排序题至少"), "1");
  await user.type(screen.getByLabelText("表达式代码辨析题至少"), "1");
  await user.click(screen.getByRole("button", { name: "开始 AI 补 2 题" }));
  await waitFor(() => expect(server.generations).toHaveLength(1));
  expect(server.generations[0]).toMatchObject({ paper_mode: "goals", point_quotas: [
    { knowledge_point_id: 81, single: 0, multiple: 0, true_false: 0, fill_blank: 0, code_order: 1, code_compare: 1 },
  ] });
});

it("知识点补题自定义代码题比例可真正进入 AI 任务，单选自动补足余量", async () => {
  const server = practiceServer(0, "failure");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("radio", { name: /自定义/ }));
  const order = screen.getByLabelText("代码排序题百分比");
  const compare = screen.getByLabelText("代码辨析题百分比");
  await user.clear(order);
  await user.type(order, "20");
  await user.clear(compare);
  await user.type(compare, "40");
  expect(screen.getByLabelText("单选题百分比（自动计算）")).toHaveTextContent("0%");
  await user.click(screen.getByRole("button", { name: "开始 AI 补 5 题" }));
  await waitFor(() => expect(server.generations).toHaveLength(1));
  expect(server.generations[0]).toMatchObject({ paper_mode: "goals", point_quotas: [
    { knowledge_point_id: 81, single: 0, multiple: 1, true_false: 1, fill_blank: 0, code_order: 1, code_compare: 2 },
  ] });
});

it("已选和待审题占位后优先满足明确指定的题型，再自动分配", () => {
  const rows = [["single_choice", 4], ["multiple_choice", 3], ["code_compare", 3]] as const;
  const counts = paperGaps(
    rows.map(([slot, need]) => ({ slot, label: slot, need, avail: 0, gap: 0, draft: 0 })),
    ["single_choice", "multiple_choice", "fill", "fill", "boolean", "boolean", "boolean"],
    { code_compare: 3 },
  );
  expect(counts.map((row) => row.gap)).toEqual([0, 0, 3]);
});

it("题型与知识点按章内顺序稳定排序，未关联知识点的题放在末尾，不移动不可用题", () => {
  const selected = ["a", "b", "missing", "c", "d", "e"];
  const questions = new Map([
    ["a", { kind: "code_compare", knowledge_point_ids: [] }],
    ["b", { kind: "code_order", knowledge_point_ids: [3] }],
    ["c", { kind: "single_choice", knowledge_point_ids: [5, 3] }],
    ["d", { kind: "single_choice", knowledge_point_ids: [3] }],
    ["e", { kind: "boolean", knowledge_point_ids: [5] }],
  ]);
  const points = [{ id: 5 }, { id: 3 }];
  expect(sortPracticeSelection(selected, questions, points, "kind")).toEqual(["c", "d", "missing", "e", "b", "a"]);
  expect(sortPracticeSelection(selected, questions, points, "point")).toEqual(["c", "e", "missing", "b", "d", "a"]);
});

it("固定题单排序以后仍可逐题移动，发布采用最终顺序", async () => {
  const server = practiceServer(10, "done");
  const user = userEvent.setup();
  openPractice();
  await openFixed(user);
  await user.click(screen.getByRole("button", { name: "按配额自动抽卷" }));
  await user.click(await screen.findByRole("button", { name: "下移第 4 题" }));
  await user.click(screen.getByRole("button", { name: "按题型排序" }));
  await user.click(screen.getByRole("button", { name: "按知识点排序" }));
  await user.click(screen.getByRole("button", { name: "下移第 1 题" }));
  await user.click(screen.getByRole("button", { name: "创建并发布" }));
  await waitFor(() => expect(server.published).toHaveLength(1));
  expect(server.published[0].question_ids).toEqual(["q1", "q0", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9"]);
});

it("恢复旧固定题单后排序保留待审位置，AI 忽略旧比例并按缺口出题", async () => {
  const server = practiceServer(8, "failure");
  const user = userEvent.setup();
  server.papers.set("fixed", {
    revision: 1,
    paper: {
      question_ids: ["q4", "before", "q2", "q7"], job_ids: [],
      state: {
        title: "旧版练习", quotas: {}, fixedTarget: {
          total: 6, by_kind: { single_choice: 2, multiple_choice: 1, boolean: 2, code_compare: 1 },
        },
        selectedKpIds: [81], includeUntagged: false, splitCoding: false, assessmentOnly: false,
        difficulty: "all", fillPreset: "custom", fillRatios: { single: 0, multiple: 100, true_false: 0, fill_blank: 0 },
        fillDiff: "中", reassembled: true,
      },
    },
  });
  openPractice();
  await openFixed(user);
  await user.click(await screen.findByRole("button", { name: "按题型排序" }));
  await waitFor(() => expect(server.papers.get("fixed")?.paper?.question_ids).toEqual(["q2", "before", "q4", "q7"]));
  await user.click(screen.getByRole("button", { name: "开始 AI 补 2 题" }));
  await waitFor(() => expect(server.generations).toHaveLength(1));
  expect(server.generations[0].counts).toMatchObject({ single: 1, multiple: 0, true_false: 0, fill_blank: 0, code_compare: 1 });
});

const codeBank = [...Array<string>(5).fill("code_order"), ...Array<string>(5).fill("code_compare")];

function targetCount(label: string) {
  return Number(screen.getByLabelText(label + "至少").nextElementSibling?.textContent);
}

it("固定题单预设独立于库存，切换方案保留手填最低数，按目标实际空位生成", async () => {
  const server = practiceServer(10, "failure", codeBank);
  const user = userEvent.setup();
  openPractice();
  await openFixed(user);
  expect(screen.getByRole("radio", { name: "四种都有" })).toBeChecked();
  expect(screen.getByText(/本章可用题与当前题型不匹配/)).toBeVisible();
  expect(["单选题", "多选题", "判断题", "填空题", "代码排序题", "代码辨析题"].map(targetCount)).toEqual([4, 2, 2, 2, 0, 0]);
  await user.click(screen.getByRole("radio", { name: "单选+多选+判断" }));
  expect(targetCount("单选题")).toBe(6);
  await user.click(screen.getByRole("radio", { name: "单选+判断" }));
  expect(targetCount("单选题")).toBe(8);
  await user.type(screen.getByLabelText("填空题至少"), "3");
  await user.click(screen.getByRole("radio", { name: "代码理解" }));
  expect(screen.getByLabelText("填空题至少")).toHaveValue(3);
  expect(["填空题", "代码排序题", "代码辨析题"].map(targetCount)).toEqual([3, 4, 3]);
  await user.click(screen.getByRole("button", { name: "清空最低数" }));
  const total = screen.getByLabelText("题单总题数");
  await user.clear(total);
  await user.type(total, "7");
  expect(["代码排序题", "代码辨析题"].map(targetCount)).toEqual([4, 3]);
  expect(server.draws()).toBe(0);
  await user.click(screen.getByRole("button", { name: "开始 AI 补 7 题" }));
  await waitFor(() => expect(server.generations).toHaveLength(1));
  expect(server.generations[0].counts).toEqual({ single: 0, multiple: 0, true_false: 0, fill_blank: 0, code_order: 4, code_compare: 3 });
});

it("旧工作稿正在生成时恢复题库分配，忽略旧四类配额和 AI 自定义比例", async () => {
  const server = practiceServer(10, "running", codeBank);
  server.papers.set("fixed", {
    revision: 1,
    paper: {
      question_ids: [], job_ids: ["practice-job"],
      state: {
        title: "代码理解", fixedTarget: { total: 10, by_kind: {} },
        quotas: { single_choice: 4, multiple_choice: 2, boolean: 2, fill: 2 },
        selectedKpIds: [81], includeUntagged: false, splitCoding: false, assessmentOnly: false,
        difficulty: "all", fillPreset: "custom", fillRatios: { single: 60, multiple: 20, true_false: 20, fill_blank: 0 },
        fillDiff: "中", reassembled: true, round: { pending: true, requested: 10, created: 0, message: "" },
      },
    },
  });
  render(<ActivityWizardModal open courseId={12} chapterId={17} initialKind="objective"
    onOpenChange={vi.fn()} onSaved={vi.fn()} />);
  const current = await screen.findByRole("radio", { name: "按题库分布" });
  await waitFor(() => expect(server.polls.length).toBeGreaterThan(0));
  expect(current).toBeChecked();
  expect(current).toBeDisabled();
  expect(["单选题", "多选题", "判断题", "填空题", "代码排序题", "代码辨析题"].map(targetCount)).toEqual([0, 0, 0, 0, 5, 5]);
  expect(screen.getByText("生成中 10 道")).toBeVisible();
  expect(server.generations).toHaveLength(0);
});

it("切换预设不移除已选与待审，保存工作稿时一并记录新预设", async () => {
  const server = practiceServer(10, "done");
  const user = userEvent.setup();
  const close = editFixedPractice();
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  await screen.findByRole("button", { name: "审核本题单 2 道题" });
  await user.click(screen.getByRole("radio", { name: "代码理解" }));
  const total = screen.getByLabelText("题单总题数");
  await user.clear(total);
  await user.type(total, "12");
  expect(screen.getByRole("button", { name: "开始 AI 补 2 题" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  const paper = server.papers.get("fixed")?.paper;
  expect(paper?.question_ids).toEqual(["q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9", "x", "y"]);
  expect(paper?.state.fixedTarget).toMatchObject({ total: 12, preset: "code" });
  expect(server.generations).toHaveLength(1);
});

it("读取草稿报错后只能重读，恢复上轮部分成果并展示原因，不会重新生题", async () => {
  const server = practiceServer(10, "partial");
  const user = userEvent.setup();
  const handle = globalThis.fetch;
  const reason = "代码辨析题：自动续补后仍缺 2 道（两段程序在示例输入上的结果相同）";
  let reads = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper") && (init?.method ?? "GET") === "GET" && ++reads === 1) {
      return new Response("Internal Server Error", { status: 500 });
    }
    const response = await handle(path, init);
    if (!url.pathname.endsWith("/activity-assembly/paper/jobs")) return response;
    const data = await response.json();
    data.jobs[0].result.notes = [reason, reason];
    return Response.json(data);
  });
  server.papers.set("fixed", {
    revision: 6,
    paper: {
      question_ids: [], job_ids: ["practice-job"],
      state: {
        title: "分支练习", quotas: {}, fixedTarget: { total: 4, by_kind: { single_choice: 4 } },
        selectedKpIds: [81], includeUntagged: false, splitCoding: false, assessmentOnly: false,
        difficulty: "all", fillPreset: "choice_mix", fillRatios: { single: 60, multiple: 20, true_false: 20, fill_blank: 0 },
        fillDiff: "中", reassembled: true, round: { pending: true, requested: 4, created: 0, message: "" },
      },
    },
  });
  render(<ActivityWizardModal open courseId={12} chapterId={17} initialKind="objective"
    onOpenChange={vi.fn()} onSaved={vi.fn()} />);
  const retry = await screen.findByRole("button", { name: "重新加载草稿" });
  expect(screen.getByRole("button", { name: "保存草稿" })).toBeDisabled();
  expect(server.writes).toHaveLength(0);
  expect(screen.queryByText(/正在核对组卷草稿/)).toBeNull();
  await user.click(retry);
  await screen.findByRole("button", { name: "审核本题单 2 道题" });
  await user.click(screen.getByText("查看未补齐原因"));
  expect(screen.getByText(reason)).toBeVisible();
  await waitFor(() => expect(server.papers.get("fixed")?.paper?.question_ids).toEqual(["x", "y"]));
  expect(server.generations).toHaveLength(0);
  expect(server.polls).toHaveLength(1);
});

it("新建固定练习保存为普通活动草稿，只有已审题进入活动，编辑时保留待审位置", async () => {
  const server = practiceServer(10, "done");
  const user = userEvent.setup();
  const saved = vi.fn();
  render(<ActivityWizardModal open courseId={12} chapterId={17} initialKind="objective"
    onOpenChange={vi.fn()} onSaved={saved} />);
  await openFixed(user);
  if (!server.draws()) await user.click(screen.getByRole("button", { name: "按配额自动抽卷" }));
  for (const i of [0, 1]) await user.click(await screen.findByRole("button", { name: `移除 原有练习 ${i}` }));
  await user.click(screen.getByRole("button", { name: "开始 AI 补 2 题" }));
  await screen.findByRole("button", { name: "审核本题单 2 道题" });
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const copy = server.papers.get("fixed")!;
  expect(copy.paper?.question_ids.slice(-2)).toEqual(["x", "y"]);
  expect(server.published).toMatchObject([{
    kind: "practice", practice_kind: "objective", published: false, practice_rules: null,
    practice_paper_revision: copy.revision, question_ids: copy.paper?.question_ids.slice(0, 8),
  }]);
});

it("按知识点补题也只创建一条未发布活动并保留本轮待审题", async () => {
  const server = practiceServer(3, "done");
  const user = userEvent.setup();
  openPractice();
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  await screen.findByRole("button", { name: "审核本次 2 道题" });
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(server.published).toHaveLength(1));
  const copy = server.papers.get("goals")!;
  expect(copy.paper?.question_ids).toEqual(["x", "y"]);
  expect(server.published[0]).toMatchObject({
    kind: "practice", published: false, practice_paper_revision: copy.revision,
    practice_rules: { goals: [{ knowledge_point_id: 81 }] },
  });
  expect(server.published[0]).not.toHaveProperty("question_ids");
});

it("继续编辑未发布练习只更新原活动，不新建副本", async () => {
  const server = practiceServer(10, "done");
  const user = userEvent.setup();
  const close = editFixedPractice(false);
  await user.click(await screen.findByRole("button", { name: "开始 AI 补 2 题" }));
  await screen.findByRole("button", { name: "审核本题单 2 道题" });
  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  expect(server.activityWrites).toEqual([expect.stringMatching(/activities\/practice-7$/)]);
  expect(server.published).toHaveLength(0);
  expect(server.papers.get("fixed")?.paper?.question_ids.slice(-2)).toEqual(["x", "y"]);
});
