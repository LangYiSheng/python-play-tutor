import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AssessmentsPage } from "../src/features/assessments/assessments-page";
import { ActivityAssemblyTab, clearAssemblyDraftStorage } from "../src/features/assessments/activity-assembly-tab";
import { allocateStudioCounts } from "../src/features/assessments/studio-v2-shared";
import { ActivityWizardModal } from "../src/features/assessments/activity-wizard-modal";
import { ActivityDraftReviewDialog } from "../src/features/assessments/activity-draft-review-dialog";
import { assemblyDraftKey, readAssemblyDraft } from "../src/features/assessments/assembly-draft-storage";
import { DraftProvider } from "../src/lib/drafts";
import { render as renderWithToasts } from "./render-with-toasts";

const chapter = { id: 17, stable_id: "ch-17", title: "基础语法", order_index: 1, materials: [], points: [] };
const point = { id: 81, stable_id: "kp-81", title: "表达式", chapter_id: 17, owner_id: 2 };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const emptyAssessmentPaper = () => json({ revision: 0, paper: null, jobs: [], questions: [] });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  history.replaceState({}, "", "/");
});

it("pages only the selected knowledge point and switches cleanly to exams tab and back", async () => {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    calls.push(url);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/knowledge-point-labels")) return json([point]);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    const page = Number(url.searchParams.get("page") || 1);
    return json({
      page,
      total: 35,
      items: [
        {
          id: "q" + page,
          title: "测试题 " + page,
          kind: "fill",
          source_type: "imported",
          status: "ready",
          chapter_ids: [chapter.id],
        },
      ],
    });
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank&point=81");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);
  expect(await screen.findByText("知识点 · 表达式")).toBeVisible();
  expect(await screen.findByText("测试题 1")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("测试题 2")).toBeVisible();

  const requests = calls.filter((url) => url.pathname.endsWith("/questions"));
  expect(requests.map((url) => url.searchParams.get("page"))).toEqual(["1", "2"]);
  expect(
    requests.every(
      (url) => url.searchParams.get("knowledge_point_id") === "81" && url.searchParams.get("size") === "25",
    ),
  ).toBe(true);
  expect(
    calls
      .filter((u) => !u.pathname.includes("/course-studio/"))
      .every((url) => url.pathname.startsWith("/api/teacher/courses/12/") && !url.searchParams.has("classroom_id")),
  ).toBe(true);

  await user.click(screen.getByRole("tab", { name: /离线组卷与导出/ }));
  expect(await screen.findByText("本课程尚未生成试卷")).toBeVisible();
  expect(screen.getByText(/离线试卷说明/)).toBeVisible();
  expect(location.search).toBe("?course=12&tab=exams");

  await act(async () => {
    history.back();
  });
  expect(await screen.findByText("知识点 · 表达式")).toBeVisible();
});

it("handles reviewable draft filter and clears back to tab=bank", async () => {
  const requests: URLSearchParams[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (!url.pathname.endsWith("/questions")) return json({});
    requests.push(url.searchParams);
    const page = Number(url.searchParams.get("page") || 1);
    return json({
      page,
      total: 28,
      items: [
        {
          id: "q" + page,
          title: "题目 " + page,
          kind: "fill",
          source_type: "imported",
          status: "draft",
          chapter_ids: [],
        },
      ],
    });
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank&status=draft&reviewable=true");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);
  expect(await screen.findByText("题目 1")).toBeVisible();
  const status = screen.getByRole("combobox", { name: "题目状态" });
  expect(status).toHaveTextContent("待我审核");
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("题目 2")).toBeVisible();
  expect(requests.map((params) => [params.get("page"), params.get("status"), params.get("reviewable")])).toEqual([
    ["1", "draft", "true"],
    ["2", "draft", "true"],
  ]);

  await user.click(status);
  await user.click(await screen.findByRole("option", { name: "全部审核状态" }));
  expect(await screen.findByText("题目 1")).toBeVisible();
  expect(location.search).toBe("?course=12&tab=bank");
  expect(requests.at(-1)?.has("reviewable")).toBe(false);
  expect(requests.at(-1)?.has("status")).toBe(false);
});

it("submits AI objective exercise generation and creates an exam via wizard", async () => {
  const submitted: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) return json({ page: 1, total: 0, items: [] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/chapters/17/exercises/generate")) {
      submitted.push({ path: url.pathname, body: JSON.parse(String(init?.body)) });
      return json(
        {
          id: "job-ex-1",
          course_instance_id: 1,
          kind: "exercises_generate",
          scope_key: "ch:17",
          status: "queued",
          progress: { done: 0, total: 1, message: "queued" },
          result: null,
          error: "",
          cancel_requested: false,
          started_at: null,
          finished_at: null,
          created_at: "2026-11-24T00:00:00Z",
          updated_at: "2026-11-24T00:00:00Z",
        },
        202,
      );
    }
    if (url.pathname.endsWith("/course-studio/exams/gaps")) {
      return json({
        ok: true,
        totalShortage: 0,
        byType: [{ type: "single", label: "单选题", count: 10, needed: 10, available: 15, shortage: 0 }],
      });
    }
    if (url.pathname.endsWith("/course-studio/exams/generate")) {
      return json(
        {
          id: "exam-1",
          stable_id: "ex-1",
          title: "期末综合测试卷",
          subtitle: "",
          examMode: "闭卷",
          durationMinutes: 90,
          totalScore: 80,
          abMode: false,
          maxOverlapRate: 0,
          includeUnreviewed: false,
          chapters: ["第1章 基础语法"],
          chapterWeights: {},
          sections: [],
          variants: {
            A: {
              label: "正式卷",
              totalScore: 80,
              questions: [
                {
                  uid: "u1",
                  sourceId: "q1",
                  chapter: "第1章 基础语法",
                  type: "single",
                  score: 2,
                  question: "Python 变量命名正确的是？",
                  options: { A: "user_1", B: "1_user" },
                  answer: "A",
                  explanation: "标识符不能数字开头",
                  knowledge_points: ["变量"],
                  page: 1,
                },
              ],
            },
          },
          stats: { overlapCount: 0, overlapRate: 0 },
          createdAt: "2026-11-24T00:00:00Z",
          updatedAt: "2026-11-24T00:00:00Z",
        },
        201,
      );
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  await user.click(await screen.findByRole("button", { name: "AI 智能出题" }));
  await user.click(await screen.findByRole("button", { name: /开始生成 10 道草稿/ }));
  await waitFor(() => expect(submitted).toHaveLength(1));
  expect(submitted[0].path).toBe("/api/teacher/courses/12/course-studio/chapters/17/exercises/generate");
  expect(submitted[0].body.counts).toEqual({ single: 6, multiple: 2, true_false: 2, fill_blank: 0 });

  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("tab", { name: /离线组卷与导出/ }));
  await user.click(await screen.findByRole("button", { name: "新建离线试卷" }));
  expect(screen.getByText("已选 0 / 1 章")).toBeVisible();
  expect(screen.getByRole("button", { name: "取消全选" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "全选" }));
  expect(screen.getByText("已选 1 / 1 章")).toBeVisible();
  expect(screen.getByRole("button", { name: "全选" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "取消全选" }));
  expect(screen.getByText("已选 0 / 1 章")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "全选" }));
  await user.click(await screen.findByRole("button", { name: /下一步：检查题库缺口/ }));
  expect(await screen.findByText("题库数量充足，可立即组卷")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "生成试卷" }));
  expect(await screen.findByText("Python 变量命名正确的是？")).toBeVisible();
});

it("supports one-click approve, batch approve, and hides completed AI jobs from the work queue", async () => {
  const updates: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) {
      return json({
        jobs: [
          {
            id: "j-done",
            course_instance_id: 1,
            kind: "exercises_generate",
            scope_key: "chapter:17:exercises",
            status: "done",
            progress: { done: 1, total: 1, message: "正在根据课件内容生成客观题…" },
            result: { created: 2, skipped: 0 },
            error: "",
            cancel_requested: false,
            started_at: "2026-11-24T00:00:00Z",
            finished_at: "2026-11-24T00:01:00Z",
            created_at: "2026-11-24T00:00:00Z",
            updated_at: "2026-11-24T00:01:00Z",
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions/comparison-examples")) {
      return json({ items: [], verified_ids: [], errors: [{ id: "q3", detail: "请填写示例输入" }] });
    }
    if (url.pathname.endsWith("/questions/batch-approve") && init?.method === "POST") {
      updates.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return json({ approved_ids: ["q2"], errors: [] });
    }
    if (url.pathname.includes("/questions/") && init?.method === "PUT") {
      updates.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return json({ ok: true });
    }
    if (url.pathname.endsWith("/questions")) {
      return json({
        page: 1,
        total: 3,
        items: [
          { id: "q1", title: "待审第一题", kind: "single_choice", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
          { id: "q2", title: "待审第二题", kind: "boolean", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
          { id: "q3", title: "反例题", kind: "code_compare", source_type: "ai_generated", status: "draft", chapter_ids: [17], needs_example_run: true },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  expect(await screen.findByRole("button", { name: "通过待审第一题" })).toBeVisible();
  expect(screen.getByText("验证并通过")).toBeVisible();
  expect(screen.getByRole("button", { name: "编辑反例题" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "通过反例题" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: /AI 出题任务/ })).not.toBeInTheDocument();

  // One-click row approve
  await user.click(await screen.findByRole("button", { name: "通过待审第一题" }));
  await waitFor(() => expect(updates).toHaveLength(1));
  expect(updates[0]).toEqual({ path: "/api/teacher/courses/12/questions/q1", body: { status: "ready", expected_status: "draft" } });

  // Batch approve selected rows
  await user.click(screen.getByRole("checkbox", { name: "选择待审第二题" }));
  await user.click(screen.getByRole("checkbox", { name: "选择反例题" }));
  await user.click(await screen.findByRole("button", { name: /批量通过审核/ }));
  await waitFor(() => expect(updates).toHaveLength(2));
  expect(updates[1]).toEqual({ path: "/api/teacher/courses/12/questions/batch-approve", body: { question_ids: ["q2"], expected_status: "draft" } });
  expect(await screen.findByText("反例题：请填写示例输入")).toBeVisible();
  expect(screen.getByRole("link", { name: "修改 反例题" })).toHaveAttribute("href", expect.stringContaining("question=q3"));
});

it("shows partial created counts on interrupted and legacy exercise jobs", async () => {
  let cancelled = false;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/jobs/j-interrupted-zero/cancel") && init.method === "POST") {
      cancelled = true;
      return json({status:"cancelled"});
    }
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) {
      return json({
        jobs: [
          {
            id: "j-interrupted-partial",
            course_instance_id: 1,
            kind: "exercises_generate",
            scope_key: "chapter:17:exercises",
            status: "interrupted",
            progress: { done: 4, total: 12, message: "中断前已生成并入库 12 道待审题目（跳过重复或无效 1 道）" },
            result: { chapter_id: 17, created: 12, skipped: 1 },
            error: "服务重启，任务已中断",
            cancel_requested: false,
            started_at: "2026-11-26T00:00:00Z",
            finished_at: "2026-11-26T00:01:00Z",
            created_at: "2026-11-26T00:00:00Z",
            updated_at: "2026-11-26T00:01:00Z",
          },
          {
            id: "j-interrupted-legacy",
            course_instance_id: 1,
            kind: "exercises_generate",
            scope_key: "chapter:17:exercises",
            status: "interrupted",
            progress: { done: 10, total: 12, message: "正在按知识点配额生成填空题（11/12 批）…" },
            result: null,
            error: "服务重启，任务已中断",
            cancel_requested: false,
            started_at: "2026-11-26T00:00:00Z",
            finished_at: "2026-11-26T00:01:00Z",
            created_at: "2026-11-26T00:00:00Z",
            updated_at: "2026-11-26T00:01:00Z",
          },
          {
            id: "j-interrupted-zero",
            course_instance_id: 1,
            kind: "exercises_generate",
            scope_key: "chapter:17:exercises",
              status: cancelled ? "cancelled" : "interrupted",
            progress: { done: 0, total: 1, message: "已加入智能出题队列" },
            result: null,
            error: "服务重启，任务已中断",
            cancel_requested: false,
            started_at: null,
            finished_at: "2026-11-26T00:01:00Z",
            created_at: "2026-11-26T00:00:00Z",
            updated_at: "2026-11-26T00:01:00Z",
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) return json({ page: 1, total: 0, items: [] });
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  await user.click(await screen.findByRole("button", { name: /AI 出题任务（3）/ }));
  expect(await screen.findByText("中断前已生成并入库 12 道待审题目（跳过重复或无效 1 道）")).toBeVisible();
  expect(screen.getByText(/中断前已执行 10\/12 批/)).toBeVisible();
  expect(screen.getByText("中断前未写入题目")).toBeVisible();
  await user.click(within(screen.getByText("中断前未写入题目").closest("li")!).getByRole("button", {name:"取消任务"}));
  await waitFor(() => expect(screen.queryByText("中断前未写入题目")).not.toBeInTheDocument());
  expect(cancelled).toBe(true);
});

it("filters Questions page by coding_type and usage, renders 通用/测验专用 badges, and resets filters cleanly", async () => {
  const requests: URLSearchParams[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/questions")) {
      requests.push(url.searchParams);
      return json({
        page: 1,
        total: 3,
        items: [
          { id: "q-obj-assess", title: "客观测验题", kind: "single_choice", usage: "assessment", source_type: "imported", status: "ready", chapter_ids: [17] },
          { id: "q-obj-both", title: "客观通用题", kind: "fill", usage: "both", source_type: "imported", status: "ready", chapter_ids: [17] },
          { id: "q-py-legacy", title: "编程历史题", kind: "python", coding_type: "debug", usage: "practice", source_type: "ai_generated", status: "ready", chapter_ids: [17] },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  expect(await screen.findByText("客观测验题")).toBeVisible();
  expect(screen.getByText("测验专用")).toBeVisible();
  expect(screen.getAllByText("通用")).toHaveLength(2);
  expect(screen.queryByText("练习专用")).not.toBeInTheDocument();
  expect(screen.queryByText("随堂专用")).not.toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "编程形式" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("combobox", { name: "题目类型" }));
  const list = await screen.findByRole("listbox");
  expect(within(list).getByText("客观题")).toBeVisible();
  expect(within(list).getByText("编程题")).toBeVisible();
  expect(within(list).getAllByRole("option").map(option => option.textContent)).toEqual([
    "全部题型", "客观题", "单选题", "多选题", "判断题", "填空题", "代码排序题", "代码辨析题", "输入构造题", "编程题", "程序填空", "程序改错", "程序设计",
  ]);
  for (const [label, filter] of [["客观题", "objective"], ["编程题", "python"]]) {
    await user.click(await screen.findByRole("option", {name: label}));
    await waitFor(() => expect(requests.at(-1)?.get("kind")).toBe(filter));
    expect(requests.at(-1)?.has("coding_type")).toBe(false);
    await user.click(screen.getByRole("combobox", { name: "题目类型" }));
  }
  await user.click(await screen.findByRole("option", { name: "程序填空" }));
  await waitFor(() => expect(requests.at(-1)?.get("coding_type")).toBe("fill_code"));
  expect(requests.at(-1)?.get("kind")).toBe("python");
  expect(screen.getByRole("combobox", { name: "题目类型" })).toHaveTextContent("程序填空");

  await user.click(screen.getByRole("combobox", { name: "题目类型" }));
  await user.click(await screen.findByRole("option", { name: "全部题型" }));
  expect(screen.queryByRole("combobox", { name: "编程形式" })).not.toBeInTheDocument();
  await waitFor(() => expect(requests.at(-1)?.has("coding_type")).toBe(false));

  const usageFilter = screen.getByRole("combobox", { name: "教学用途" });
  await user.click(usageFilter);
  expect(await screen.findByRole("option", { name: "通用或仅限练习" })).toBeVisible();
  expect(screen.getByRole("option", { name: "测验专用" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "练习专用" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "随堂专用" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "测验专用" }));
  await waitFor(() => expect(requests.at(-1)?.get("usage")).toBe("assessment"));

  await user.click(usageFilter);
  await user.click(await screen.findByRole("option", { name: "通用或仅限练习" }));
  await waitFor(() => expect(requests.at(-1)?.get("usage")).toBe("both"));

  await user.click(screen.getByRole("button", { name: "重置筛选" }));
  await waitFor(() => expect(requests.at(-1)?.has("usage")).toBe(false));
});

it("submits AI coding exercise generation and displays coding job summary with failures", async () => {
  const submitted: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) {
      return json({
        page: 1,
        total: 1,
        items: [
          {
            id: "q-fresh-py",
            title: "新生成的编程题",
            kind: "python",
            coding_type: "fill_code",
            source_type: "ai_generated",
            status: "draft",
            chapter_ids: [17],
            created_at: new Date().toISOString(),
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            ...chapter,
            materials: [{ id: 5, stable_id: "m-5", title: "第2章课件", kind: "presentation", pages: 12 }],
            points: [{ id: 81, stable_id: "kp-81", chapter_id: 17, title: "表达式", section: "2.1", brief: "", question_count: 0, sources: [] }],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-studio/jobs")) {
      return json({
        jobs: [
          {
            id: "job-coding-done",
            course_instance_id: 12,
            kind: "coding_exercises_generate",
            scope_key: "chapter:17:coding_exercises",
            status: "done",
            progress: { done: 3, total: 3, message: "已完成：新增 2 道已验编程题草稿（1 道未通过自动验题）" },
            result: {
              chapter_id: 17,
              created: 2,
              skipped: 0,
              failed: 1,
              failures: ["第 3 题（程序设计 · 难）：独立盲解输出不一致"],
            },
            error: "",
            cancel_requested: false,
            started_at: "2026-11-27T00:00:00Z",
            finished_at: "2026-11-27T00:01:00Z",
            created_at: "2026-11-27T00:00:00Z",
            updated_at: "2026-11-27T00:01:00Z",
          },
        ],
      });
    }
    if (url.pathname.endsWith("/course-studio/chapters/17/coding-exercises/generate")) {
      submitted.push({ path: url.pathname, body: JSON.parse(String(init?.body)) });
      return json(
        {
          id: "job-coding-1",
          course_instance_id: 12,
          kind: "coding_exercises_generate",
          scope_key: "chapter:17:coding_exercises",
          status: "queued",
          progress: { done: 0, total: 3, message: "已加入 AI 编程出题队列" },
          result: null,
          error: "",
          cancel_requested: false,
          started_at: null,
          finished_at: null,
          created_at: "2026-11-27T00:00:00Z",
          updated_at: "2026-11-27T00:00:00Z",
        },
        202,
      );
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  // Freshly generated question displays the "新生成" badge and relative creation time
  expect(await screen.findByText("新生成的编程题")).toBeVisible();
  expect(screen.getByText("新生成")).toBeVisible();
  expect(screen.getByText(/生成于 刚刚/)).toBeVisible();

  expect(screen.queryByRole("button", { name: /AI 出题任务/ })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "AI 智能出题" }));
  await user.click(await screen.findByRole("button", { name: /Python 编程题/ }));

  await user.click(screen.getByRole("combobox", { name: "难度定位" }));
  await user.click(await screen.findByRole("option", { name: /难（综合逻辑）/ }));
  const usageGroup = screen.getByRole("radiogroup", { name: "教学用途" });
  await user.click(within(usageGroup).getByRole("radio", { name: /测验专用/ }));
  await user.type(screen.getByLabelText(/防超纲语法说明/), "仅限顺序结构");
  await user.click(screen.getByRole("button", { name: /表达式/ }));

  await user.click(screen.getByRole("button", { name: /生成 3 道并自动验题/ }));
  await waitFor(() => expect(submitted).toHaveLength(1));
  expect(submitted[0].path).toBe("/api/teacher/courses/12/course-studio/chapters/17/coding-exercises/generate");
  expect(submitted[0].body).toEqual({
    counts: { fill_code: 1, debug: 1, design: 1 },
    difficulty: "难",
    usage: "assessment",
    knowledge_point_ids: [81],
    allowed_syntax_note: "仅限顺序结构",
    enable_blind_solve: true,
  });
});

it("assembles a fixed assessment in 活动组卷 with default-unselected KPs, swaps a question, and publishes it", async () => {
  const previewCalls: Record<string, unknown>[] = [];
  const candidateCalls: Record<string, unknown>[] = [];
  const createdActivities: Record<string, unknown>[] = [];

  const inventoryResponse = {
    chapter_id: 17,
    chapter_title: "基础语法",
    category: "assessment",
    difficulty: "all",
    total_ready: 4,
    total_draft: 0,
    untagged_ready: 0,
    untagged_draft: 0,
    ready_by_slot: { single_choice: 4, multiple_choice: 0, boolean: 0, fill: 0, python: 0, fill_code: 0, debug: 0, design: 0, unspecified: 0 },
    draft_by_slot: { single_choice: 0, multiple_choice: 0, boolean: 0, fill: 0, python: 0, fill_code: 0, debug: 0, design: 0, unspecified: 0 },
    untagged_ready_by_slot: { single_choice: 0, multiple_choice: 0, boolean: 0, fill: 0, python: 0, fill_code: 0, debug: 0, design: 0, unspecified: 0 },
    untagged_draft_by_slot: { single_choice: 0, multiple_choice: 0, boolean: 0, fill: 0, python: 0, fill_code: 0, debug: 0, design: 0, unspecified: 0 },
    points: [
      { id: 81, title: "表达式", section: "1.1", ready_total: 2, draft_total: 0, ready_by_slot: { single_choice: 2 }, draft_by_slot: {} },
      { id: 82, title: "变量命名", section: "1.2", ready_total: 2, draft_total: 0, ready_by_slot: { single_choice: 2 }, draft_by_slot: {} },
    ],
    existing_activities: [],
  };

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) return json({ page: 1, total: 0, items: [] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) return json(inventoryResponse);
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previewCalls.push(JSON.parse(String(init?.body)));
      return json({
        ok: true,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 2,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 2, total: 2 },
        slot_rows: [
          { slot: "single_choice", label: "单选题", requested: 2, available_ready: 4, available_draft: 0, picked: 2, shortage: 0, ai_supported: true },
        ],
        goal_rows: [],
        questions: [
          {
            id: "q-orig-1",
            title: "原始单选题一",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "易",
            usage: "both",
            has_samples: false,
            prompt_preview: "哪个表达式合法？",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
          },
          {
            id: "q-orig-2",
            title: "原始单选题二",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "中",
            usage: "both",
            has_samples: false,
            prompt_preview: "合法变量名是？",
            knowledge_point_ids: [82],
            knowledge_point_titles: ["变量命名"],
          },
        ],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/candidates")) {
      candidateCalls.push(JSON.parse(String(init?.body)));
      return json({
        candidates: [
          {
            id: "q-swap-3",
            title: "替换候选单选三",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "易",
            usage: "both",
            has_samples: false,
            prompt_preview: "替换后的题干",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      createdActivities.push(JSON.parse(String(init.body)));
      return json({ ok: true }, 201);
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=assembly");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  // Only 2 tabs visible in header; legacy ?tab=assembly deep link remains supported
  expect(screen.getAllByRole("tab")).toHaveLength(2);
  expect(await screen.findByText("已选 0 / 2 个知识点")).toBeVisible();
  expect(screen.getByRole("button", { name: "取消全选" })).toBeDisabled();

  await user.click(screen.getByRole("button", { name: "全选" }));
  expect(screen.getByText("已选 2 / 2 个知识点")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "取消全选" }));
  expect(screen.getByText("已选 0 / 2 个知识点")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "全选" }));

  // Clear other default quotas and keep only single_choice = 2
  const singleInput = screen.getByRole("spinbutton", { name: "单选题抽取题数" });
  await user.clear(singleInput);
  await user.type(singleInput, "2");
  for (const label of ["多选题抽取题数", "判断题抽取题数", "填空题抽取题数", "Python 编程题抽取题数"]) {
    const inp = screen.getByRole("spinbutton", { name: label });
    await user.clear(inp);
    await user.type(inp, "0");
  }

  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
  expect(await screen.findByText("题库数量充足，可创建活动")).toBeVisible();
  expect(previewCalls[0]).toMatchObject({
    chapter_id: 17,
    category: "assessment",
    mode: "fixed",
    knowledge_point_ids: [81, 82],
    quotas: { single_choice: 2 },
  });

  // Swap the first question via ActivitySwapDialog
  await user.click(screen.getByRole("button", { name: "替换 原始单选题一" }));
  expect(await screen.findByText("替换候选单选三")).toBeVisible();
  const swapDialog = screen.getByRole("dialog");
  expect(swapDialog.querySelector('[data-slot="swap-scroll-body"]')).not.toBeNull();
  expect(swapDialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);
  expect(candidateCalls[0]).toMatchObject({
    chapter_id: 17,
    category: "assessment",
    slot: "single_choice",
    exclude_question_ids: ["q-orig-1", "q-orig-2"],
  });
  await user.click(screen.getByRole("button", { name: "选为本题" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByText("替换候选单选三")).toBeVisible();

  // Publish activity
  await user.click(screen.getByRole("button", { name: "创建并发布" }));
  await waitFor(() => expect(createdActivities).toHaveLength(1));
  expect(createdActivities[0]).toMatchObject({
    chapter_id: 17,
    title: "基础语法 测验",
    kind: "assessment",
    required: true,
    published: true,
    question_ids: ["q-swap-3", "q-orig-2"],
    knowledge_point_ids: [81, 82],
  });
  expect(await screen.findByRole("link", { name: "前往备课与章节查看" })).toBeVisible();
});

it("assembles a goal-driven objective practice in 活动组卷 and saves practice_rules", async () => {
  const previewCalls: Record<string, unknown>[] = [];
  const createdActivities: Record<string, unknown>[] = [];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: 6,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 6 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: 5, draft_total: 0, ready_by_slot: { single_choice: 5 }, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previewCalls.push(JSON.parse(String(init?.body)));
      return json({
        ok: true,
        mode: "goals",
        category: "objective_practice",
        chapter_id: 17,
        total_requested: 5,
        total_picked: 5,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [],
        goal_rows: [
          {
            knowledge_point_id: 81,
            title: "表达式",
            required_total: 1,
            reserve: 4,
            target_pool_total: 5,
            by_kind: {},
            available_ready: 5,
            available_draft: 0,
            shortage: 0,
            by_kind_shortages: {},
            ready_by_kind: { single_choice: 5 },
            draft_by_kind: {},
          },
        ],
        questions: [],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      createdActivities.push(JSON.parse(String(init.body)));
      return json({ ok: true }, 201);
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=assembly&chapter=17&category=objective_practice");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  expect(await screen.findByText("已选 0 / 1 个知识点")).toBeVisible();
  expect(screen.getByText(/本章已有/)).toHaveTextContent("本章已有 0 个活动");
  expect(screen.queryByRole("region", { name: "本章已有活动" })).toBeNull();
  expect(screen.getByRole("button", { name: /^知识点练习/ })).toHaveAttribute("aria-pressed", "true");

  await user.click(screen.getByRole("button", { name: "全选" }));
  expect(screen.getByLabelText("表达式每轮出题数")).toHaveValue(1);
  expect(screen.getByLabelText("表达式补充配额")).toHaveValue(4);
  expect(screen.getByLabelText("批量每轮出题数")).toHaveValue(1);
  expect(screen.getByLabelText("批量补充配额")).toHaveValue(4);

  // Quick presets 强化 2+6 and 推荐 1+4 sync both batch inputs and selected KPs
  await user.click(screen.getByRole("button", { name: "强化 2+6" }));
  expect(screen.getByLabelText("表达式每轮出题数")).toHaveValue(2);
  expect(screen.getByLabelText("表达式补充配额")).toHaveValue(6);
  expect(screen.getByLabelText("批量每轮出题数")).toHaveValue(2);
  expect(screen.getByLabelText("批量补充配额")).toHaveValue(6);
  await user.click(screen.getByRole("button", { name: "推荐 1+4" }));
  expect(screen.getByLabelText("表达式每轮出题数")).toHaveValue(1);
  expect(screen.getByLabelText("表达式补充配额")).toHaveValue(4);

  await user.click(screen.getByRole("button", { name: /下一步：检测知识点配额/ }));
  expect(await screen.findByText("题库数量充足，可创建活动")).toBeVisible();
  expect(screen.getByText(/\+4/)).toBeVisible();
  expect(screen.getByText(/池需 5/)).toBeVisible();
  // 重新检测 lives in the top status banner, not inside the frozen bottom action bar
  const actionBar = screen.getByRole("region", { name: "活动组卷操作栏" });
  expect(actionBar).toHaveClass("sticky");
  expect(within(actionBar).queryByRole("button", { name: /重新检测/ })).toBeNull();
  expect(screen.getByRole("button", { name: /重新检测/ })).toBeVisible();

  expect(previewCalls[0]).toMatchObject({
    chapter_id: 17,
    category: "objective_practice",
    mode: "goals",
    goals: [{ knowledge_point_id: 81, total: 1, reserve: 4, by_kind: {} }],
  });

  await user.click(screen.getByRole("button", { name: "创建并发布" }));
  await waitFor(() => expect(createdActivities).toHaveLength(1));
  expect(createdActivities[0]).toMatchObject({
    chapter_id: 17,
    title: "基础语法 客观题练习",
    kind: "practice",
    practice_kind: "objective",
    published: true,
    knowledge_point_ids: [81],
    practice_rules: { goals: [{ knowledge_point_id: 81, total: 1, by_kind: {} }] },
  });
});

it("shows draft review link and submits AI objective & coding gap-fill jobs on shortage in 活动组卷", async () => {
  const aiCalls: { path: string; body: Record<string, unknown> }[] = [];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) return json({ page: 1, total: 0, items: [] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 1,
        total_draft: 2,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 1, python: 0 },
        draft_by_slot: { single_choice: 2, python: 0 },
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: 1, draft_total: 2, ready_by_slot: { single_choice: 1, python: 0 }, draft_by_slot: { single_choice: 2, python: 0 } },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      return json({
        ok: false,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 4,
        total_picked: 1,
        total_shortage: 3,
        total_draft_available: 2,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [
          { slot: "single_choice", label: "单选题", requested: 3, available_ready: 1, available_draft: 2, picked: 1, shortage: 2, ai_supported: true },
          { slot: "python", label: "编程题", requested: 1, available_ready: 0, available_draft: 0, picked: 0, shortage: 1, ai_supported: true },
        ],
        goal_rows: [],
        questions: [
          {
            id: "q-only-1",
            title: "仅有的一道单选",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "易",
            usage: "both",
            has_samples: false,
            prompt_preview: "",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
          },
        ],
        ai_objective_counts: { single: 2 },
        ai_point_quotas: [],
        ai_coding_counts: { fill_code: 1 },
        ai_knowledge_point_ids: [81],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") || url.pathname.endsWith("/coding-exercises/generate")) {
      aiCalls.push({ path: url.pathname, body: JSON.parse(String(init?.body)) });
      return json({
        id: "job-gap",
        course_instance_id: 12,
        kind: url.pathname.includes("coding") ? "coding_exercises_generate" : "exercises_generate",
        scope_key: "ch:17",
        status: "queued",
        progress: { done: 0, total: 1, message: "queued" },
        result: null,
        error: "",
        cancel_requested: false,
        started_at: null,
        finished_at: null,
        created_at: "2026-11-30T00:00:00Z",
        updated_at: "2026-11-30T00:00:00Z",
      }, 202);
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=assembly&chapter=17&category=assessment");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));

  expect(await screen.findByText("存在 3 道题缺口")).toBeVisible();
  expect(screen.getByRole("button", { name: "按现有题池发布" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "保存为草稿" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: /一键 AI 补齐客观题缺口/ }));
  await waitFor(() => expect(aiCalls).toHaveLength(1));
  expect(aiCalls[0]).toEqual({
    path: "/api/teacher/courses/12/course-studio/chapters/17/exercises/generate",
    body: { counts: { single: 2 }, difficulty: "balanced", usage: "assessment" },
  });
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("button", { name: /一键 AI 补齐编程题缺口/ }));
  await waitFor(() => expect(aiCalls).toHaveLength(2));
  expect(aiCalls[1]).toEqual({
    path: "/api/teacher/courses/12/course-studio/chapters/17/coding-exercises/generate",
    body: {
      counts: { fill_code: 1, debug: 0, design: 0 },
      difficulty: "balanced",
      usage: "assessment",
      knowledge_point_ids: [81],
      enable_blind_solve: true,
    },
  });
  await user.keyboard("{Escape}");

  expect(screen.getByRole("button", { name: "审核本范围待审草稿（2）" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "前往智能题库" })).not.toBeInTheDocument();
});

it("auto-refreshes Step 2 on revision change and preserves manually edited draftQuestions when preview was ok", async () => {
  let previewCount = 0;
  let scenario: "shortage_then_ok" | "ok_manual_preserve" = "shortage_then_ok";

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 2,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 2 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: 2, draft_total: 0, ready_by_slot: { single_choice: 2 }, draft_by_slot: {} }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previewCount += 1;
      if (scenario === "shortage_then_ok") {
        if (previewCount === 1) {
          return json({
            ok: false,
            mode: "fixed",
            category: "assessment",
            chapter_id: 17,
            total_requested: 2,
            total_picked: 1,
            total_shortage: 1,
            total_draft_available: 1,
            global_error: "",
            knowledge_coverage: { covered: 1, total: 1 },
            slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 1, available_draft: 1, picked: 1, shortage: 1, ai_supported: true }],
            goal_rows: [],
            questions: [
              { id: "q-1", title: "原有单选一", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
            ],
            ai_objective_counts: { single: 1 },
            ai_point_quotas: [],
            ai_coding_counts: {},
            ai_knowledge_point_ids: [81],
          });
        }
        return json({
          ok: true,
          mode: "fixed",
          category: "assessment",
          chapter_id: 17,
          total_requested: 2,
          total_picked: 2,
          total_shortage: 0,
          total_draft_available: 0,
          global_error: "",
          knowledge_coverage: { covered: 1, total: 1 },
          slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 2, available_draft: 0, picked: 2, shortage: 0, ai_supported: true }],
          goal_rows: [],
          questions: [
            { id: "q-1", title: "原有单选一", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
            { id: "q-2", title: "新过审单选二", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "中", usage: "assessment", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
          ],
          ai_objective_counts: {},
          ai_point_quotas: [],
          ai_coding_counts: {},
          ai_knowledge_point_ids: [],
        });
      }
      // ok_manual_preserve scenario
      if (previewCount === 1) {
        return json({
          ok: true,
          mode: "fixed",
          category: "assessment",
          chapter_id: 17,
          total_requested: 2,
          total_picked: 2,
          total_shortage: 0,
          total_draft_available: 0,
          global_error: "",
          knowledge_coverage: { covered: 1, total: 1 },
          slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 2, available_draft: 0, picked: 2, shortage: 0, ai_supported: true }],
          goal_rows: [],
          questions: [
            { id: "q-a", title: "题目甲", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
            { id: "q-b", title: "题目乙", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "中", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
          ],
          ai_objective_counts: {},
          ai_point_quotas: [],
          ai_coding_counts: {},
          ai_knowledge_point_ids: [],
        });
      }
      return json({
        ok: true,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 2,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 3, available_draft: 0, picked: 2, shortage: 0, ai_supported: true }],
        goal_rows: [],
        questions: [
          { id: "q-x", title: "不应覆盖的题丙", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
          { id: "q-y", title: "不应覆盖的题丁", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
        ],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    return json({});
  });

  const user = userEvent.setup();

  // Case 1: !preview.ok -> revision increments -> auto-refreshes preview AND draftQuestions
  const { rerender, unmount } = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="assessment"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
  expect(await screen.findByText("存在 1 道题缺口")).toBeVisible();
  expect(screen.getByText("原有单选一")).toBeVisible();
  expect(previewCount).toBe(1);

  rerender(
    <ActivityAssemblyTab
      courseId={12}
      revision={1}
      initialChapterId={17}
      initialCategory="assessment"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  expect(await screen.findByText("题库数量充足，可创建活动")).toBeVisible();
  expect(screen.getByText("新过审单选二")).toBeVisible();
  expect(screen.getByText("测验专用")).toBeVisible();
  expect(screen.queryByText(/检测到题库已更新/)).not.toBeInTheDocument();
  expect(previewCount).toBe(2);
  unmount();

  // Case 2: preview.ok + manuallyEdited -> revision increments -> refreshes preview without clobbering draftQuestions
  sessionStorage.clear();
  scenario = "ok_manual_preserve";
  previewCount = 0;

  const second = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="assessment"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
  expect(await screen.findByText("题目甲")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "下移第 1 题" }));
  const itemsBefore = screen.getAllByRole("listitem");
  expect(itemsBefore[0]).toHaveTextContent("题目乙");
  expect(itemsBefore[1]).toHaveTextContent("题目甲");

  second.rerender(
    <ActivityAssemblyTab
      courseId={12}
      revision={1}
      initialChapterId={17}
      initialCategory="assessment"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  await waitFor(() => expect(previewCount).toBe(2));
  const itemsAfter = screen.getAllByRole("listitem");
  expect(itemsAfter[0]).toHaveTextContent("题目乙");
  expect(itemsAfter[1]).toHaveTextContent("题目甲");
  expect(screen.queryByText("不应覆盖的题丙")).not.toBeInTheDocument();
});

it("reviews and approves drafts in place from Step 2 (single & batch) and refreshes Step 2 automatically", async () => {
  const approvedIds: string[] = [];
  const draftRequests: Record<string, unknown>[] = [];
  let previewCalls = 0;

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: approvedIds.length,
        total_draft: Math.max(0, 3 - approvedIds.length),
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: approvedIds.length },
        draft_by_slot: { single_choice: Math.max(0, 3 - approvedIds.length) },
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: approvedIds.length, draft_total: Math.max(0, 3 - approvedIds.length), ready_by_slot: { single_choice: approvedIds.length }, draft_by_slot: { single_choice: Math.max(0, 3 - approvedIds.length) } }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previewCalls += 1;
      const ready = approvedIds.length;
      const remainingDraft = Math.max(0, 3 - ready);
      const shortage = Math.max(0, 3 - ready);
      return json({
        ok: shortage === 0,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 3,
        total_picked: ready,
        total_shortage: shortage,
        total_draft_available: remainingDraft,
        global_error: "",
        knowledge_coverage: { covered: ready > 0 ? 1 : 0, total: 1 },
        slot_rows: [{ slot: "single_choice", label: "单选题", requested: 3, available_ready: ready, available_draft: remainingDraft, picked: ready, shortage, ai_supported: true }],
        goal_rows: [],
        questions: approvedIds.map((id, idx) => ({
          id,
          title: `已过审草稿 ${idx + 1}`,
          kind: "single_choice",
          slot: "single_choice",
          coding_type: "",
          difficulty: "易",
          usage: "assessment",
          has_samples: false,
          prompt_preview: "",
          knowledge_point_ids: [81],
          knowledge_point_titles: ["表达式"],
        })),
        ai_objective_counts: shortage > 0 ? { single: shortage } : {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [81],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/drafts")) {
      draftRequests.push(JSON.parse(String(init?.body)));
      return json({
        chapter_id: 17,
        category: "assessment",
        total: 3,
        items: [
          { id: "d1", title: "草稿题一", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "assessment", has_samples: false, prompt_preview: "表达式 1+2 等于？", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
          { id: "d2", title: "草稿题二", kind: "boolean", slot: "boolean", coding_type: "", difficulty: "中", usage: "both", has_samples: false, prompt_preview: "Python 区分大小写", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
          { id: "d3", title: "草稿题三", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "难", usage: "assessment", has_samples: false, prompt_preview: "第三题题干", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
        ],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/questions/d1") && (!init?.method || init.method === "GET")) {
      return json({
        id: "d1",
        title: "草稿题一",
        kind: "single_choice",
        prompt: "表达式 1+2 的值是？",
        options: ["2", "3"],
        answer: "3",
        samples: [],
        hidden_cases: [],
        source: { explanation: "整数加法 1+2 等于 3" },
        source_type: "ai_generated",
        status: "draft",
        chapter_ids: [17],
        knowledge_point_ids: [81],
        owner_id: 2,
      });
    }
    if (url.pathname.endsWith("/questions/batch-approve") && init?.method === "POST") {
      const ids: string[] = JSON.parse(String(init.body)).question_ids;
      approvedIds.push(...ids);
      return json({ approved_ids: ids, errors: [] });
    }
    if (url.pathname.includes("/teacher/courses/12/questions/") && init?.method === "PUT") {
      const qid = url.pathname.split("/").pop()!;
      const body = JSON.parse(String(init.body));
      if (body.status === "ready" && !approvedIds.includes(qid)) {
        approvedIds.push(qid);
      }
      return json({ ok: true });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="assessment"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );

  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
  expect(await screen.findByText("存在 3 道题缺口")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "审核本范围待审草稿（3）" }));
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("草稿题一")).toBeVisible();
  expect(draftRequests[0]).toMatchObject({
    chapter_id: 17,
    category: "assessment",
    knowledge_point_ids: [81],
    include_untagged: false,
    difficulty: "all",
  });

  // Expand details to verify answer and explanation
  const row1 = within(dialog).getByText("草稿题一").closest("li")!;
  await user.click(within(row1).getByRole("button", { name: "展开详情" }));
  expect(await within(row1).findByText("表达式 1+2 的值是？")).toBeVisible();
  expect(within(row1).getByText(/参考答案：/).parentElement).toHaveTextContent("参考答案：3");
  expect(within(row1).getByText("整数加法 1+2 等于 3")).toBeVisible();

  // Single approve
  await user.click(within(row1).getByRole("button", { name: "通过 草稿题一" }));
  await waitFor(() => expect(within(dialog).queryByText("草稿题一")).not.toBeInTheDocument());
  expect(approvedIds).toEqual(["d1"]);
  await waitFor(() => expect(previewCalls).toBe(2));

  // Batch approve remaining 2 drafts
  await user.click(within(dialog).getByRole("checkbox", { name: "全选本批" }));
  await user.click(within(dialog).getByRole("button", { name: /批量通过所选（2）/ }));
  expect(await within(dialog).findByText("本范围待审草稿已全部审核通过")).toBeVisible();
  expect(approvedIds).toEqual(["d1", "d2", "d3"]);
  await waitFor(() => expect(previewCalls).toBe(3));

  // Close dialog -> Step 2 is already refreshed and publishable
  await user.click(within(dialog).getByRole("button", { name: "返回活动组卷" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByText("题库数量充足，可创建活动")).toBeVisible();
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeEnabled();
});

it("persists 活动组卷 state in sessionStorage across tab switches and clears on save and reset", async () => {
  let previewCalls = 0;
  const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) return json({ page: 1, total: 0, items: [] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 2,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 2 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: 2, draft_total: 0, ready_by_slot: { single_choice: 2 }, draft_by_slot: {} }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previewCalls += 1;
      return json({
        ok: true,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 2,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 2, available_draft: 0, picked: 2, shortage: 0, ai_supported: true }],
        goal_rows: [],
        questions: [
          { id: "q-p1", title: "持久化测试题", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
        ],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      return json({ ok: true }, 201);
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=assembly");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  const titleInput = await screen.findByLabelText("活动名称");
  await user.clear(titleInput);
  await user.type(titleInput, "我的自定义章节测验");
  await user.click(screen.getByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
  expect(await screen.findByText("持久化测试题")).toBeVisible();
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).not.toBeNull();

  // Switch to 智能题库 and back without confirm prompt
  await user.click(screen.getByRole("tab", { name: /智能题库/ }));
  expect(confirmSpy).not.toHaveBeenCalled();
  expect(await screen.findByText("没有匹配的题目")).toBeVisible();

  await act(async () => {
    history.back();
  });
  expect(await screen.findByText(/我的自定义章节测验/)).toBeVisible();
  expect(screen.getByText("持久化测试题")).toBeVisible();
  // Background refresh runs automatically on Step 2 restore
  await waitFor(() => expect(previewCalls).toBe(2));

  // Publishing clears sessionStorage draft
  await user.click(screen.getByRole("button", { name: "创建并发布" }));
  expect(await screen.findByRole("button", { name: "继续组建下一个活动" })).toBeVisible();
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).toBeNull();

  // Resetting keeps sessionStorage clean
  await user.click(screen.getByRole("button", { name: "继续组建下一个活动" }));
  expect(await screen.findByLabelText("活动名称")).toBeVisible();
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).toBeNull();

  // Helper clears only pythontopia-assembly-draft:* keys
  sessionStorage.setItem("pythontopia-assembly-draft:99", "{}");
  sessionStorage.setItem("unrelated-key", "keep");
  clearAssemblyDraftStorage();
  expect(sessionStorage.getItem("pythontopia-assembly-draft:99")).toBeNull();
  expect(sessionStorage.getItem("unrelated-key")).toBe("keep");
});

it("shows conflict exclusion notice and sends usage=both for objective practice gap-fill", async () => {
  const aiBodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: 1,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        excluded_conflict_count: 3,
        ready_by_slot: { single_choice: 1 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: 1, draft_total: 0, ready_by_slot: { single_choice: 1 }, draft_by_slot: {} }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      return json({
        ok: false,
        mode: "goals",
        category: "objective_practice",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 1,
        total_shortage: 1,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [],
        goal_rows: [{ knowledge_point_id: 81, title: "表达式", required_total: 2, by_kind: {}, available_ready: 1, available_draft: 0, shortage: 1, by_kind_shortages: {}, ready_by_kind: { single_choice: 1 }, draft_by_kind: {} }],
        questions: [],
        ai_objective_counts: {},
        ai_point_quotas: [{ knowledge_point_id: 81, single: 1, multiple: 0, true_false: 0, fill_blank: 0 }],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [81],
      });
    }
    if (url.pathname.endsWith("/exercises/generate")) {
      aiBodies.push(JSON.parse(String(init?.body)));
      return json({ id: "job-prac", status: "queued" }, 202);
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="objective_practice"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );

  expect(await screen.findByText("本章另有 3 道可用题已用于本章测验或随堂练习，已自动避开重复。")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测知识点配额/ }));
  await user.click(await screen.findByRole("button", { name: /一键 AI 补齐客观题缺口/ }));
  await waitFor(() => expect(aiBodies).toHaveLength(1));
  expect(aiBodies[0]).toMatchObject({ usage: "both" });
});

it("prunes deleted KPs on restore, prunes invalid_keep_question_ids on refresh, and marks shared drafts read-only", async () => {
  const previewPayloads: Record<string, unknown>[] = [];
  let previewCall = 0;

  // 1) Restored snapshot with deleted KP 999 + existing KP 81 -> prunes 999 before previewing,
  //    and invalid_keep_question_ids prunes q-stale from preserved manual draftQuestions.
  sessionStorage.setItem(
    "pythontopia-assembly-draft:12",
    JSON.stringify({
      v: 1,
      chapterId: 17,
      category: "assessment",
      mode: "fixed",
      difficulty: "all",
      splitCoding: false,
      title: "恢复测验",
      titleEdited: true,
      publishNow: true,
      required: true,
      selectedKpIds: [81, 999],
      includeUntagged: false,
      quotas: { single_choice: 2 },
      goalsMap: {},
      step: 2,
      preview: {
        ok: true,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 2,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 2, available_draft: 0, picked: 2, shortage: 0, ai_supported: true }],
        goal_rows: [],
        questions: [],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      },
      draftQuestions: [
        { id: "q-keep", title: "保留有效题", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
        { id: "q-stale", title: "已互斥失效题", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
      ],
      manuallyEdited: true,
    }),
  );

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 2,
        total_draft: 2,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 2 },
        draft_by_slot: { single_choice: 2 },
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: 2, draft_total: 2, ready_by_slot: { single_choice: 2 }, draft_by_slot: { single_choice: 2 } }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previewCall += 1;
      previewPayloads.push(JSON.parse(String(init?.body)));
      return json({
        ok: previewCall === 1,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 1,
        total_shortage: previewCall === 1 ? 0 : 1,
        total_draft_available: 2,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 2, available_draft: 2, picked: 1, shortage: previewCall === 1 ? 0 : 1, ai_supported: true }],
        goal_rows: [],
        questions: [
          { id: "q-keep", title: "保留有效题", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
        ],
        invalid_keep_question_ids: previewCall === 1 ? ["q-stale"] : [],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/drafts")) {
      return json({
        chapter_id: 17,
        category: "assessment",
        total: 2,
        items: [
          { id: "d-own", title: "教师自有草稿", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "assessment", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"], can_approve: true },
          { id: "d-shared", title: "共享只读草稿", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"], can_approve: false },
        ],
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  const { rerender } = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );

  // Restore refresh sends ONLY pruned KP [81] (never deleted 999) and keep_question_ids
  await waitFor(() => expect(previewPayloads).toHaveLength(1));
  expect(previewPayloads[0].knowledge_point_ids).toEqual([81]);
  expect(previewPayloads[0].keep_question_ids).toEqual(["q-keep", "q-stale"]);
  await waitFor(() => expect(screen.queryByText("已互斥失效题")).toBeNull());
  expect(screen.getByText("保留有效题")).toBeVisible();

  // Trigger revision refresh returning shortage so draft review button appears
  rerender(
    <ActivityAssemblyTab
      courseId={12}
      revision={1}
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  const reviewBtn = await screen.findByRole("button", { name: "审核本范围待审草稿（2）" });
  await user.click(reviewBtn);

  expect(await screen.findByText("共享只读草稿")).toBeVisible();
  expect(screen.getByText("需管理员审核")).toBeVisible();
  expect(screen.getByLabelText("选择 共享只读草稿")).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByText("全选本批（1）")).toBeVisible();
});

it("enforces three-tier publish gate (blocked / degraded / full) in ActivityAssemblyTab goals mode", async () => {
  const createdActivities: Record<string, unknown>[] = [];
  let avail81 = 2;
  let avail82 = 0;

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: avail81 + avail82,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: avail81 + avail82 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: avail81, draft_total: 0, ready_by_slot: { single_choice: avail81 }, draft_by_slot: {} },
          { id: 82, title: "分支结构", section: "1.2", ready_total: avail82, draft_total: 0, ready_by_slot: { single_choice: avail82 }, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      const short81 = Math.max(0, 5 - avail81);
      const short82 = Math.max(0, 5 - avail82);
      const ok = short81 === 0 && short82 === 0;
      const feasibleGoals: { knowledge_point_id: number; total: number; by_kind: Record<string, number> }[] = [];
      if (avail81 >= 1) feasibleGoals.push({ knowledge_point_id: 81, total: 1, by_kind: {} });
      if (avail82 >= 1) feasibleGoals.push({ knowledge_point_id: 82, total: 1, by_kind: {} });
      return json({
        ok,
        mode: "goals",
        category: "objective_practice",
        chapter_id: 17,
        total_requested: 10,
        total_picked: ok ? 10 : 0,
        total_shortage: short81 + short82,
        total_draft_available: 0,
        global_error: ok ? "" : "知识点题量不足",
        knowledge_coverage: { covered: (short81 === 0 ? 1 : 0) + (short82 === 0 ? 1 : 0), total: 2 },
        slot_rows: [],
        goal_rows: [
          { knowledge_point_id: 81, title: "表达式", required_total: 1, reserve: 4, target_pool_total: 5, by_kind: {}, available_ready: avail81, available_draft: 0, shortage: short81, by_kind_shortages: {}, ready_by_kind: { single_choice: avail81 }, draft_by_kind: {} },
          { knowledge_point_id: 82, title: "分支结构", required_total: 1, reserve: 4, target_pool_total: 5, by_kind: {}, available_ready: avail82, available_draft: 0, shortage: short82, by_kind_shortages: {}, ready_by_kind: { single_choice: avail82 }, draft_by_kind: {} },
        ],
        feasible_goals: feasibleGoals,
        questions: [],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      createdActivities.push(JSON.parse(String(init.body)));
      return json({ id: "act-tiered" }, 201);
    }
    return json({});
  });

  const user = userEvent.setup();

  // Tier 1: KP 82 has 0 < base 1 -> publish strictly disabled, draft save stays enabled
  const view1 = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="objective_practice"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测知识点配额/ }));
  expect(await screen.findByRole("button", { name: "创建并发布" })).toBeDisabled();
  expect(screen.getAllByText(/分支结构 仅 0 题 \/ 需基础 1 题/).length).toBeGreaterThanOrEqual(1);
  const draftBtn = screen.getByRole("button", { name: "保存为草稿" });
  expect(draftBtn).toBeEnabled();
  await user.click(draftBtn);
  await waitFor(() => expect(createdActivities).toHaveLength(1));
  expect(createdActivities[0]).toMatchObject({ published: false, knowledge_point_ids: [81, 82] });
  view1.unmount();
  sessionStorage.clear();

  // Tier 2: all KPs satisfy base (>=1), but short of reserve (1+4=5) -> 按现有题池发布 enabled & publishes full KP list
  avail81 = 2;
  avail82 = 1;
  const view2 = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="objective_practice"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测知识点配额/ }));
  const degradedBtn = await screen.findByRole("button", { name: "按现有题池发布" });
  expect(degradedBtn).toBeEnabled();
  expect(screen.getAllByText(/所有知识点均满足基础题数，部分知识点补充池不足/).length).toBeGreaterThanOrEqual(1);
  await user.click(degradedBtn);
  await waitFor(() => expect(createdActivities).toHaveLength(2));
  expect(createdActivities[1]).toMatchObject({
    published: true,
    knowledge_point_ids: [81, 82],
    practice_rules: {
      goals: [
        { knowledge_point_id: 81, total: 1, by_kind: {} },
        { knowledge_point_id: 82, total: 1, by_kind: {} },
      ],
    },
  });
  view2.unmount();
  sessionStorage.clear();

  // Tier 3: all KPs satisfy base + reserve (>=5) -> 创建并发布 enabled
  avail81 = 5;
  avail82 = 6;
  render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      initialChapterId={17}
      initialCategory="objective_practice"
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测知识点配额/ }));
  expect(await screen.findByRole("button", { name: "创建并发布" })).toBeEnabled();
});

it("approves all reviewable drafts across pages including code practice questions", async () => {
  const listQueries: URLSearchParams[] = [];
  const updates: { path: string; body: Record<string, unknown> }[] = [];
  let approvedIds = new Set<string>();

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions/comparison-examples")) {
      return json({ items: [], errors: [], verified_ids: ["q-unverified"] });
    }
    if (url.pathname.endsWith("/questions/batch-approve") && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      for (const id of body.question_ids) approvedIds.add(id);
      updates.push({ path: url.pathname, body });
      return json({ approved_ids: body.question_ids, errors: [] });
    }
    if (url.pathname.endsWith("/questions")) {
      listQueries.push(url.searchParams);
      const size = Number(url.searchParams.get("size") || 10);
      const page = Number(url.searchParams.get("page") || 1);
      if (size === 100 && url.searchParams.get("status") === "draft" && url.searchParams.get("reviewable") === "true") {
        if (page === 1) {
          return json({
            page: 1,
            total: 5,
            items: [
              { id: "q-draft-1", title: "第一页单选草稿", kind: "single_choice", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
              { id: "q-draft-2", title: "第一页编程草稿", kind: "python", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
            ],
          });
        }
        return json({
          page: 2,
          total: 5,
          items: [
            { id: "q-draft-3", title: "第二页填空草稿", kind: "fill", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
            { id: "q-draft-order", title: "第二页代码排序草稿", kind: "code_order", source_type: "imported", status: "draft", chapter_ids: [17] },
            { id: "q-unverified", title: "未验证辨析题", kind: "code_compare", source_type: "ai_generated", status: "draft", needs_example_run: true },
          ],
        });
      }
      return json({
        page: 1,
        total: 5,
        items: [
          {
            id: "q-draft-1",
            title: "第一页单选草稿",
            kind: "single_choice",
            source_type: "ai_generated",
            status: approvedIds.has("q-draft-1") ? "ready" : "draft",
            chapter_ids: [17],
          },
          {
            id: "q-draft-2",
            title: "第一页编程草稿",
            kind: "python",
            source_type: "ai_generated",
            status: approvedIds.has("q-draft-2") ? "ready" : "draft",
            chapter_ids: [17],
          },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  // Initial load renders the approve-all button without issuing extra /questions requests
  expect(await screen.findByRole("button", { name: /快速审题（2）/ })).toBeVisible();
  const approveAllBtn = screen.getByRole("button", { name: "批量通过全部待审" });
  expect(approveAllBtn).toBeVisible();
  expect(listQueries).toHaveLength(1);

  // Opening dialog fetches all pages of reviewable drafts on demand
  await user.click(approveAllBtn);
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("一键通过全部待审核题目")).toBeVisible();
  expect(
    await within(dialog).findByText((_, el) =>
      el?.tagName === "P" && Boolean(el.textContent?.includes("将把当前范围下的 5 道待审核题目全部设为可用")),
    ),
  ).toBeVisible();
  const batchFetchParams = listQueries.filter((p) => p.get("size") === "100");
  expect(within(dialog).getByText(/自动验证代码辨析题的示例/)).toBeVisible();
  expect(batchFetchParams.map((p) => [p.get("page"), p.get("status"), p.get("reviewable")])).toEqual([
    ["1", "draft", "true"],
    ["2", "draft", "true"],
  ]);

  // The comparison draft was verified between opening the list and confirming.
  await user.click(within(dialog).getByRole("button", { name: "确认全部通过" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  expect(batchFetchParams.every((p) => p.get("projection") === "approval")).toBe(true);
  expect(updates).toEqual([{
    path: "/api/teacher/courses/12/questions/batch-approve",
    body: { question_ids: ["q-draft-1", "q-draft-2", "q-draft-3", "q-draft-order", "q-unverified"], expected_status: "draft" },
  }]);
  // Table reloaded after completion
  await waitFor(() => {
    const pageLoads = listQueries.filter((p) => p.get("size") === "25");
    expect(pageLoads.length).toBeGreaterThanOrEqual(2);
  });
  approvedIds = new Set();
});

it("disables confirm when no reviewable drafts exist and keeps dialog open on partial failure", async () => {
  let failSecond = false;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions/batch-approve") && init?.method === "POST") {
      return json({ approved_ids: ["q-ok"], errors: [{ id: "q-fail", detail: "题目选项不足" }] });
    }
    if (url.pathname.endsWith("/questions")) {
      const size = Number(url.searchParams.get("size") || 10);
      if (size === 100 && !failSecond) {
        return json({
          page: 1,
          total: 0,
          items: [],
        });
      }
      if (size === 100 && failSecond) {
        return json({
          page: 1,
          total: 2,
          items: [
            { id: "q-ok", title: "正常待审题", kind: "single_choice", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
            { id: "q-fail", title: "缺选项待审题", kind: "multiple_choice", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
          ],
        });
      }
      return json({
        page: 1,
        total: 1,
        items: [
          { id: "q-order", title: "排序题", kind: "code_order", source_type: "imported", status: "draft", chapter_ids: [17] },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  await user.click(await screen.findByRole("button", { name: "批量通过全部待审" }));
  let dialog = await screen.findByRole("dialog");
  expect(
    await within(dialog).findByText("当前范围下暂无可由您审核的待审核题目。"),
  ).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "确认全部通过" })).toBeDisabled();
  await user.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  // Partial failure keeps dialog open and displays error summary
  failSecond = true;
  await user.click(screen.getByRole("button", { name: "批量通过全部待审" }));
  dialog = await screen.findByRole("dialog");
  const confirmBtn = await within(dialog).findByRole("button", { name: "确认全部通过" });
  await waitFor(() => expect(confirmBtn).toBeEnabled());
  await user.click(confirmBtn);

  expect(
    await within(dialog).findByText(/已通过 1 道，1 道未通过/),
  ).toBeVisible();
  expect(within(dialog).getByText("缺选项待审题：题目选项不足")).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "重试未通过题目" })).toBeEnabled();
});

it("applies chapter filter and opens highlighted target question once from ?tab=bank&chapter=17&question=q-target", async () => {
  const questionRequests: URL[] = [];
  let detailFetches = 0;

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/materials")) return json([]);
    if (url.pathname.endsWith("/questions/q-target")) {
      detailFetches += 1;
      return json({
        id: "q-target",
        title: "print 参数定位题",
        kind: "single_choice",
        prompt: "执行 print(1, 2, sep='-') 输出什么？",
        options: ["1-2", "1 2"],
        answer: "1-2",
        hints: [],
        starter_code: "",
        chapter_ids: [17],
        knowledge_point_ids: [],
        source_type: "imported",
        status: "ready",
        source: {},
      });
    }
    if (url.pathname.endsWith("/questions")) {
      questionRequests.push(url);
      return json({
        page: 1,
        total: 1,
        items: [
          {
            id: "q-target",
            title: "print 参数定位题",
            kind: "single_choice",
            source_type: "imported",
            status: "ready",
            chapter_ids: [17],
          },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank&chapter=17&question=q-target");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  // Opens target question detail dialog automatically and consumes ?question once
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByDisplayValue("print 参数定位题")).toBeVisible();
  expect(detailFetches).toBe(1);
  expect(new URLSearchParams(location.search).has("question")).toBe(false);
  expect(questionRequests.some((u) => u.searchParams.get("chapter_id") === "17")).toBe(true);

  // Close editor dialog -> target row remains highlighted and chapter filter is applied
  await user.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  const row = screen.getByRole("button", { name: "print 参数定位题" }).closest("tr")!;
  expect(row).toHaveAttribute("data-focused", "true");
  expect(within(row).getByText("当前定位")).toBeVisible();

  const chapterSelect = screen.getByRole("combobox", { name: "所属章节" });
  expect(chapterSelect).toHaveTextContent("第 1 章 · 基础语法");

  // Changing chapter filter to all chapters must NOT snap back or re-open the consumed question
  await user.click(chapterSelect);
  await user.click(await screen.findByRole("option", { name: "全部章节" }));
  await waitFor(() => expect(questionRequests.at(-1)?.searchParams.has("chapter_id")).toBe(false));
  expect(detailFetches).toBe(1);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("debounces assembly draft sessionStorage writes by 300ms, flushes synchronously on unmount, and cancels pending timer on publish", async () => {
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 1,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 1 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: 1, draft_total: 0, ready_by_slot: { single_choice: 1 }, draft_by_slot: {} }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      return json({
        ok: true,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 1,
        total_picked: 1,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [{ slot: "single_choice", label: "单选题", requested: 2, available_ready: 2, available_draft: 0, picked: 2, shortage: 0, ai_supported: true }],
        goal_rows: [],
        questions: [
          { id: "q-deb-1", title: "防抖测试题一", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
          { id: "q-deb-2", title: "防抖测试题二", kind: "single_choice", slot: "single_choice", coding_type: "", difficulty: "易", usage: "both", has_samples: false, prompt_preview: "", knowledge_point_ids: [81], knowledge_point_titles: ["表达式"] },
        ],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      return json({ ok: true }, 201);
    }
    return json({});
  });

  const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
  const draftWrites = () =>
    setItemSpy.mock.calls.filter(([k]) => k === "pythontopia-assembly-draft:12");

  const firstMount = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );

  const titleInput = await screen.findByLabelText("活动名称");
  expect(draftWrites()).toHaveLength(0);

  // Rapidly type 5 characters within <300ms: coalesced in memory, 0 immediate setItem calls!
  for (const val of ["防", "防抖", "防抖标", "防抖标题", "防抖标题终稿"]) {
    fireEvent.change(titleInput, { target: { value: val } });
  }
  expect(draftWrites()).toHaveLength(0);
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).toBeNull();

  // Unmounting before 300ms flushes synchronously with ZERO draft loss!
  firstMount.unmount();
  expect(draftWrites()).toHaveLength(1);
  expect(JSON.parse(sessionStorage.getItem("pythontopia-assembly-draft:12")!).title).toBe(
    "防抖标题终稿",
  );

  // Remount restores flushed draft; advance to Step 2, reorder questions (schedules real 300ms trailing write), and immediately publish
  const user = userEvent.setup();
  render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );
  expect(await screen.findByDisplayValue("防抖标题终稿")).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
  expect(await screen.findByText("防抖测试题一")).toBeVisible();
  expect(screen.getByText("防抖测试题二")).toBeVisible();

  // Reordering questions in Step 2 schedules a live 300ms trailing write timer
  vi.useFakeTimers();
  const writesBeforeReorder = draftWrites().length;
  fireEvent.click(screen.getByRole("button", { name: "下移第 1 题" }));
  expect(draftWrites().length).toBe(writesBeforeReorder);

  // Immediately publish before 300ms elapses -> cancels pending timer and clears storage
  fireEvent.click(screen.getByRole("button", { name: "创建并发布" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByRole("button", { name: "继续组建下一个活动" })).toBeVisible();
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).toBeNull();

  // Advance >350ms deterministically to verify cancelled trailing timer NEVER resurrects the cleared draft
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).toBeNull();
  vi.useRealTimers();
  setItemSpy.mockRestore();
});

it("flushes course A draft to course A key and never leaks it into course B key when courseId prop switches", async () => {
  const chapterB = { id: 27, stable_id: "ch-27", title: "函数进阶", order_index: 1, materials: [], points: [] };
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.includes("/courses/12/") && url.pathname.endsWith("/course-studio/knowledge")) {
      return json({ chapters: [chapter] });
    }
    if (url.pathname.includes("/courses/13/") && url.pathname.endsWith("/course-studio/knowledge")) {
      return json({ chapters: [chapterB] });
    }
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      const is13 = url.pathname.includes("/courses/13/");
      return json({
        chapter_id: is13 ? 27 : 17,
        chapter_title: is13 ? "函数进阶" : "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 0,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: {},
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [],
        existing_activities: [],
      });
    }
    return json({});
  });

  const view = render(
    <ActivityAssemblyTab
      courseId={12}
      revision={0}
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );

  const titleA = await screen.findByLabelText("活动名称");
  vi.useFakeTimers();
  fireEvent.change(titleA, { target: { value: "课程A专属草稿标题" } });
  expect(sessionStorage.getItem("pythontopia-assembly-draft:12")).toBeNull();

  // Switch courseId prop directly on the same mounted wrapper before 300ms elapses
  view.rerender(
    <ActivityAssemblyTab
      courseId={13}
      revision={0}
      onJobSubmitted={() => {}}
      onOpenDraftBank={() => {}}
    />,
  );

  // Course A's pending draft was synchronously flushed to key :12, and key :13 stays untouched!
  expect(JSON.parse(sessionStorage.getItem("pythontopia-assembly-draft:12")!).title).toBe(
    "课程A专属草稿标题",
  );
  expect(sessionStorage.getItem("pythontopia-assembly-draft:13")).toBeNull();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByDisplayValue("函数进阶 测验")).toBeVisible();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(sessionStorage.getItem("pythontopia-assembly-draft:13")).toBeNull();
  vi.useRealTimers();
});

it("normalizes legacy programming_practice goals drafts to fixed mode in readAssemblyDraft", () => {
  sessionStorage.setItem(
    assemblyDraftKey(12),
    JSON.stringify({
      v: 1,
      chapterId: 17,
      category: "programming_practice",
      mode: "goals",
      difficulty: "all",
      splitCoding: false,
      title: "历史编程草稿",
      titleEdited: true,
      publishNow: true,
      required: true,
      selectedKpIds: [81],
      includeUntagged: false,
      quotas: { python: 2 },
      goalsMap: { 81: { knowledge_point_id: 81, total: 2, reserve: 1, by_kind: { python: 2, single_choice: 1 } } },
      step: 2,
      preview: {
        ok: true,
        mode: "goals",
        category: "programming_practice",
        chapter_id: 17,
        total_requested: 2,
        total_picked: 0,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [],
        goal_rows: [],
        questions: [],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      },
      draftQuestions: [],
      manuallyEdited: false,
    }),
  );

  const normalized = readAssemblyDraft(12);
  expect(normalized?.mode).toBe("fixed");
  expect(normalized?.step).toBe(1);
  expect(normalized?.preview).toBeNull();
  expect(normalized?.goalsMap[81]?.by_kind).toEqual({ single_choice: 1 });
});

it("renders question sources and usage with deduplicated badges, tooltips, and fallbacks", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/questions")) {
      return json({
        page: 1,
        total: 3,
        items: [
          {
            id: "q-multi",
            title: "多处复用题",
            kind: "single_choice",
            source_type: "imported",
            status: "ready",
            chapter_ids: [17],
            usages: [
              { kind: "assessment", id: "ex-1", title: "第一章测验" },
              { kind: "assessment", id: "ex-2", title: "期中测验" },
              { kind: "practice", id: "pr-1", title: "变量练习" },
              { kind: "inserted_page", id: "ip-1", title: "变量课件", after_page_no: 4 },
            ],
          },
          {
            id: "q-fallback",
            title: "布尔回退题",
            activities: [{ id: "old", title: "旧版活动", chapter_id: 17 }],
            kind: "fill",
            source_type: "imported",
            status: "ready",
            chapter_ids: [17],
            used_in_practice: true,
            used_in_inserted_page: true,
          },
          {
            id: "q-unused",
            title: "尚未应用题",
            kind: "boolean",
            source_type: "ai_generated",
            status: "ready",
            chapter_ids: [17],
            usages: [],
          },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  render(<AssessmentsPage courseId={12} />);

  expect(await screen.findByText("多处复用题")).toBeVisible();
  const headers = screen.getAllByRole("columnheader").map((th) => th.textContent?.trim() ?? "");
  expect(headers).toEqual(["", "题目与知识点", "来源", "题型 / 难度", "用途与占用", "状态", "操作"]);

  const multiRow = screen.getByText("多处复用题").closest("tr")!;
  expect(within(multiRow).getByText("课程导入")).toBeVisible();
  expect(within(multiRow).getByTitle("已用于测验：第一章测验、期中测验")).toHaveTextContent("测验×2");
  expect(within(multiRow).getByLabelText("已用于测验：第一章测验、期中测验")).toHaveAttribute("tabindex", "0");
  expect(within(multiRow).getByTitle("已用于练习：变量练习")).toHaveTextContent("练习");
  expect(within(multiRow).getByTitle("已用于随堂练习：变量课件（第 4 页后）")).toHaveTextContent("随堂练习");

  const fallbackRow = screen.getByText("布尔回退题").closest("tr")!;
  expect(within(fallbackRow).getByTitle("已用于活动：旧版活动")).toHaveTextContent("活动");
  expect(within(fallbackRow).getByTitle("已用于练习活动")).toHaveTextContent("练习");
  expect(within(fallbackRow).getByTitle("已用于课件随堂练习")).toHaveTextContent("随堂练习");

  const unusedRow = screen.getByText("尚未应用题").closest("tr")!;
  expect(within(unusedRow).getByText("未使用")).toBeVisible();
});

it("computes largest-remainder ratios accurately and supports Mode A batch AI fill + dual-pane swap in ActivityWizardModal", async () => {
  expect(
    allocateStudioCounts(
      10,
      { single: 40, multiple: 20, true_false: 20, fill_blank: 20 },
      ["single", "multiple", "true_false", "fill_blank"],
    ),
  ).toEqual({ single: 4, multiple: 2, true_false: 2, fill_blank: 2 });

  const generateCalls: Record<string, unknown>[] = [];
  const createdPayloads: Record<string, unknown>[] = [];
  const onSaved = vi.fn();

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) return emptyAssessmentPaper();
    if (url.pathname.endsWith("/activity-assembly/paper/jobs")) {
      return json({ jobs: [{ id: "job-batch-1", status: "failed", error: "未生成题目" }], questions: [] });
    }
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            ...chapter,
            points: [
              { id: 81, stable_id: "kp-81", chapter_id: 17, title: "表达式", section: "1.1", brief: "", question_count: 1, sources: [] },
              { id: 82, stable_id: "kp-82", chapter_id: 17, title: "变量命名", section: "1.2", brief: "", question_count: 0, sources: [] },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: 2,
        total_draft: 1,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 2 },
        draft_by_slot: { single_choice: 1 },
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: 1, draft_total: 1, ready_by_slot: { single_choice: 1 }, draft_by_slot: { single_choice: 1 } },
          { id: 82, title: "变量命名", section: "1.2", ready_total: 1, draft_total: 0, ready_by_slot: { single_choice: 1 }, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) {
      return json([
        {
          id: "q-c1",
          title: "候选题甲",
          kind: "single_choice",
          status: "ready",
          owner_id: 1,
          knowledge_point_ids: [81],
          has_samples: false,
          prompt_preview: "甲题干",
          difficulty: "易",
          usage: "both",
          usages: [],
          used_in_assessment: false,
          used_in_practice: false,
          used_in_inserted_page: false,
        },
        {
          id: "q-c2",
          title: "候选题乙",
          kind: "single_choice",
          status: "ready",
          owner_id: 1,
          knowledge_point_ids: [82],
          has_samples: false,
          prompt_preview: "乙题干",
          difficulty: "中",
          usage: "both",
          usages: [],
          used_in_assessment: false,
          used_in_practice: false,
          used_in_inserted_page: false,
        },
      ]);
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      generateCalls.push(JSON.parse(String(init.body)));
      return json({ id: "job-batch-1", status: "queued" }, 202);
    }
    if (url.pathname.endsWith("/activity-assembly/candidates")) {
      return json({
        candidates: [
          {
            id: "q-c2",
            title: "候选题乙",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "中",
            usage: "both",
            has_samples: false,
            prompt_preview: "乙题干",
            knowledge_point_ids: [82],
            knowledge_point_titles: ["变量命名"],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      createdPayloads.push(JSON.parse(String(init.body)));
      return json({ ok: true }, 201);
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      onOpenChange={() => {}}
      onSaved={onSaved}
    />,
  );

  // V2 left rail immediately shows inline AI 补题配方 when gaps exist (standard tier 1+4=5/KP, 1 ready/KP -> gap 8)
  expect(await screen.findByText("AI 补题配方")).toBeVisible();
  expect(screen.getByText(/比例只用于本次 AI 补题/)).toBeVisible();
  expect(screen.getByLabelText("所选知识点可用题型分布")).toHaveTextContent("构造 0");
  await user.click(screen.getByRole("button", { name: "开始 AI 补 8 题" }));
  await waitFor(() => expect(generateCalls).toHaveLength(1));
  expect(generateCalls[0]).toMatchObject({ usage: "both", difficulty: "balanced" });
  expect(Array.isArray(generateCalls[0].point_quotas)).toBe(true);

  // Switch to fixed mode, pick a question in right canvas, swap via ActivitySwapDialog, and publish
  await user.click(screen.getByRole("button", { name: /改用固定题单/ }));
  await user.click(screen.getByRole("tab", { name: /从题库挑题/ }));
  const addButtons = await screen.findAllByRole("button", { name: "加入" });
  await user.click(addButtons[0]);
  await user.click(screen.getByRole("tab", { name: /已选题单/ }));
  expect(await screen.findByText("候选题甲")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "换一题" }));
  await user.click(await screen.findByRole("button", { name: /选为本题/ }));
  await user.click(screen.getByRole("button", { name: "按现有题池发布" }));
  await waitFor(() => expect(createdPayloads).toHaveLength(1));
  expect(createdPayloads[0]).toMatchObject({
    chapter_id: 17,
    kind: "practice",
    practice_kind: "objective",
    question_ids: ["q-c2"],
    published: true,
  });
  expect(onSaved).toHaveBeenCalledOnce();
});

it("includes unverified comparisons in the activity review and offers an edit action", async () => {
  const items = [true, false].map((needsRun, i) => ({
    id: `draft-${i}`, title: needsRun ? "待运行" : "已运行", kind: "code_compare", slot: "code_compare",
    coding_type: "", difficulty: "中", usage: "both", has_samples: false, prompt_preview: "选择正确的程序",
    knowledge_point_ids: [81], knowledge_point_titles: ["判断分支"], can_approve: true, needs_example_run: needsRun,
  }));
  vi.stubGlobal("fetch", async () => json({ chapter_id: 17, category: "objective_practice", total: 2, items }));
  render(<ActivityDraftReviewDialog open courseId={12} chapterId={17} category="objective_practice"
    difficulty="all" knowledgePointIds={[81]} includeUntagged={false} onApproved={vi.fn()} onOpenChange={vi.fn()} />);
  expect(await screen.findByText("通过时自动验题")).toBeVisible();
  expect(screen.getByLabelText("选择 待运行")).not.toHaveAttribute("aria-disabled", "true");
  expect(screen.getByLabelText("编辑 待运行")).toBeVisible();
  expect(screen.getByLabelText("通过 待运行")).toBeEnabled();
  expect(screen.getByLabelText("通过 已运行")).toBeEnabled();
  expect(screen.getByText("全选本批（2）")).toBeVisible();
});

it("supports search, kind filter, pagination, and reference page link in ActivityDraftReviewDialog", async () => {
  const onOpenCoursewarePage = vi.fn();
  const drafts = Array.from({ length: 7 }, (_, i) => ({
    id: `draft-${i + 1}`,
    title: i === 0 ? "唯一循环题" : `批量草稿题 ${i + 1}`,
    kind: i === 0 ? "boolean" : "single_choice",
    slot: i === 0 ? "boolean" : "single_choice",
    coding_type: "",
    difficulty: "易",
    usage: "both",
    has_samples: false,
    prompt_preview: `题干预览 ${i + 1}`,
    knowledge_point_ids: [81],
    knowledge_point_titles: ["表达式"],
    can_approve: true,
  }));

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/drafts")) {
      return json({ chapter_id: 17, category: "assessment", total: drafts.length, items: drafts });
    }
    if (url.pathname.endsWith("/questions/draft-1")) {
      return json({
        id: "draft-1",
        title: "唯一循环题",
        kind: "boolean",
        prompt: "for 循环可以遍历列表",
        options: [],
        answer: true,
        samples: [],
        hidden_cases: [],
        source: { explanation: "列表是可迭代对象", material_id: 9, page_no: 4 },
        source_type: "ai_generated",
        status: "draft",
        chapter_ids: [17],
        knowledge_point_ids: [81],
        owner_id: 1,
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityDraftReviewDialog
      open
      courseId={12}
      chapterId={17}
      category="assessment"
      difficulty="all"
      knowledgePointIds={[81]}
      includeUntagged={false}
      onApproved={() => {}}
      onOpenCoursewarePage={onOpenCoursewarePage}
      onOpenChange={() => {}}
    />,
  );

  expect(await screen.findByText("显示第 1–7 条，共 7 条")).toBeVisible();
  const pager = screen.getByRole("combobox", { name: "每页条数" });
  expect(pager).toHaveTextContent("25");
  await user.click(pager);
  await user.click(await screen.findByRole("option", { name: "5" }));
  expect(await screen.findByText("显示第 1–5 条，共 7 条")).toBeVisible();
  expect(screen.queryByText("批量草稿题 6")).not.toBeInTheDocument();

  // Navigate to page 2
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("批量草稿题 6")).toBeVisible();
  expect(screen.getByText("显示第 6–7 条，共 7 条")).toBeVisible();

  // Search narrows down to draft-1, expand and click 参考页 P4
  await user.type(screen.getByRole("textbox", { name: "搜索待审题目" }), "唯一循环");
  expect(await screen.findByText("唯一循环题")).toBeVisible();
  expect(screen.getByText("显示第 1–1 条，共 1 条")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "展开详情" }));
  const refBtn = await screen.findByRole("button", { name: /参考页 P4/ });
  await user.click(refBtn);
  expect(onOpenCoursewarePage).toHaveBeenCalledWith(9, 4);
});

it("defaults goals pool to 1+4 and supports 1+4 / 2+6 quick presets and three-tier publish gate in ActivityWizardModal", async () => {
  const createdPayloads: Record<string, unknown>[] = [];
  let avail81 = 2;
  let avail82 = 0;

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) return emptyAssessmentPaper();
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: avail81 + avail82,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: avail81 + avail82 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: avail81, draft_total: 0, ready_by_slot: { single_choice: avail81 }, draft_by_slot: {} },
          { id: 82, title: "变量命名", section: "1.2", ready_total: avail82, draft_total: 0, ready_by_slot: { single_choice: avail82 }, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) {
      return json([
        {
          id: "q-c1",
          title: "候选题甲",
          kind: "single_choice",
          status: "ready",
          owner_id: 1,
          knowledge_point_ids: [81],
          has_samples: false,
          prompt_preview: "甲题干",
          difficulty: "易",
          usage: "both",
          usages: [],
          used_in_assessment: false,
          used_in_practice: false,
          used_in_inserted_page: false,
        },
      ]);
    }
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      const req = JSON.parse(String(init?.body)) as { goals?: { knowledge_point_id: number; total: number; reserve?: number }[] };
      const goalRows = (req.goals ?? []).map((g) => {
        const avail = g.knowledge_point_id === 81 ? avail81 : avail82;
        const reserve = g.reserve ?? 4;
        const target = g.total + reserve;
        return {
          knowledge_point_id: g.knowledge_point_id,
          title: g.knowledge_point_id === 81 ? "表达式" : "变量命名",
          required_total: g.total,
          reserve,
          target_pool_total: target,
          by_kind: {},
          available_ready: avail,
          available_draft: 0,
          shortage: Math.max(0, target - avail),
          by_kind_shortages: {},
          ready_by_kind: { single_choice: avail },
          draft_by_kind: {},
        };
      });
      const totalShortage = goalRows.reduce((s, r) => s + r.shortage, 0);
      const feasibleGoals = goalRows
        .filter((r) => r.available_ready >= 1)
        .map((r) => ({
          knowledge_point_id: r.knowledge_point_id,
          total: Math.min(r.required_total, r.available_ready),
          by_kind: {},
        }));
      return json({
        ok: totalShortage === 0,
        mode: "goals",
        category: "objective_practice",
        chapter_id: 17,
        total_requested: goalRows.reduce((s, r) => s + r.target_pool_total, 0),
        total_picked: totalShortage === 0 ? goalRows.reduce((s, r) => s + r.target_pool_total, 0) : 0,
        total_shortage: totalShortage,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: goalRows.filter((r) => r.shortage === 0).length, total: goalRows.length },
        slot_rows: [],
        goal_rows: goalRows,
        feasible_goals: feasibleGoals,
        questions: [],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/teacher/courses/12/activities") && init?.method === "POST") {
      createdPayloads.push(JSON.parse(String(init.body)));
      return json({ ok: true }, 201);
    }
    return json({});
  });

  const user = userEvent.setup();

  // Case 1: Defaults to 标准 (1+4=5), switching tiers updates per-KP values in 按知识点细调; KP 82 has 0 < base 1 -> blocked, draft allowed
  const w1 = render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );
  const standardRadio = await screen.findByRole("radio", { name: /标准/ });
  expect(standardRadio).toHaveAttribute("aria-checked", "true");
  await user.click(screen.getByRole("tab", { name: /按知识点细调/ }));
  expect(await screen.findByLabelText("表达式每轮题数")).toHaveValue(1);
  expect(screen.getByLabelText("表达式答错再练题数")).toHaveValue(4);

  // Quick tier 强化 (2+6=8)
  await user.click(screen.getByRole("radio", { name: /强化/ }));
  expect(screen.getByLabelText("表达式每轮题数")).toHaveValue(2);
  expect(screen.getByLabelText("表达式答错再练题数")).toHaveValue(6);
  expect(screen.getByLabelText("变量命名每轮题数")).toHaveValue(2);
  expect(screen.getByLabelText("变量命名答错再练题数")).toHaveValue(6);

  // Quick tier 标准 (1+4=5)
  await user.click(screen.getByRole("radio", { name: /标准/ }));
  expect(screen.getByLabelText("表达式每轮题数")).toHaveValue(1);
  expect(screen.getByLabelText("表达式答错再练题数")).toHaveValue(4);

  // Tier 1 Blocked: publish disabled, blocking alert explains missing KP, save draft enabled
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/「变量命名」没有可用题/);
  expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: "保存草稿" }));
  await waitFor(() => expect(createdPayloads).toHaveLength(1));
  expect(createdPayloads[0]).toMatchObject({ published: false });
  w1.unmount();

  // Case 2: Tier 2 Degraded (all KPs meet base 1, short of 1+4=5) -> 按现有题池发布 enabled
  avail81 = 2;
  avail82 = 1;
  const w2 = render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );
  expect(await screen.findByRole("button", { name: "按现有题池发布" })).toBeEnabled();
  expect(screen.getByText(/答错再练的题不够，不影响发布/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "按现有题池发布" }));
  await waitFor(() => expect(createdPayloads).toHaveLength(2));
  expect(createdPayloads[1]).toMatchObject({
    published: true,
    knowledge_point_ids: [81, 82],
    practice_rules: {
      goals: [
        { knowledge_point_id: 81, total: 1, by_kind: {} },
        { knowledge_point_id: 82, total: 1, by_kind: {} },
      ],
    },
  });
  w2.unmount();

  // Case 3: Tier 3 Full (all KPs satisfy 1+4=5) -> 创建并发布 enabled; switching to 强化 (2+6=8) switches to 按现有题池发布
  avail81 = 5;
  avail82 = 6;
  const w3 = render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );
  expect(await screen.findByRole("button", { name: "创建并发布" })).toBeEnabled();
  await user.click(screen.getByRole("radio", { name: /强化/ }));
  expect(screen.getByRole("button", { name: "按现有题池发布" })).toBeEnabled();
  await user.click(screen.getByRole("radio", { name: /标准/ }));
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeEnabled();

  // Fixed mode 3-tier check: 0 selected -> blocked; 1 selected < quota 10 -> 按现有题池发布; quota lowered to 1 -> 创建并发布
  await user.click(screen.getByRole("button", { name: /改用固定题单/ }));
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();

  await user.click(screen.getByRole("tab", { name: /从题库挑题/ }));
  await user.click(await screen.findByRole("button", { name: "加入" }));
  expect(screen.getByRole("button", { name: "按现有题池发布" })).toBeEnabled();

  // One fixed place uses the preset without manual minima.
  const total = screen.getByRole("spinbutton", { name: "题单总题数" });
  await user.clear(total);
  await user.type(total, "1");
  expect(screen.queryByLabelText("单选题至少")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeEnabled();
  w3.unmount();
});

it("filters Questions page by usage_state (unused/used), forwards usage_state in cross-page select-all, and batch updates assessment-only questions to 通用", async () => {
  const listQueries: URLSearchParams[] = [];
  const batchUsageCalls: { path: string; body: Record<string, unknown> }[] = [];
  let updatedIds = new Set<string>();

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions/batch-usage") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { question_ids: string[]; usage: string };
      batchUsageCalls.push({ path: url.pathname, body });
      body.question_ids.forEach((id) => updatedIds.add(id));
      return json({ updated: body.question_ids.length, skipped: 0, errors: [] });
    }
    if (url.pathname.endsWith("/questions")) {
      listQueries.push(url.searchParams);
      const usageState = url.searchParams.get("usage_state");
      const size = Number(url.searchParams.get("size") || 10);
      if (usageState === "unused") {
        const items = [
          {
            id: "q-unused-assess",
            title: "闲置测验专用题",
            kind: "single_choice",
            usage: updatedIds.has("q-unused-assess") ? "both" : "assessment",
            source_type: "imported",
            status: "ready",
            chapter_ids: [17],
            usages: [],
          },
          {
            id: "q-unused-common",
            title: "闲置通用题",
            kind: "boolean",
            usage: "both",
            source_type: "ai_generated",
            status: "ready",
            chapter_ids: [17],
            usages: [],
          },
        ];
        if (size === 100) {
          return json({
            page: 1,
            total: 3,
            items: [
              ...items,
              {
                id: "q-unused-assess-2",
                title: "第二页闲置测验题",
                kind: "fill",
                usage: updatedIds.has("q-unused-assess-2") ? "both" : "assessment",
                source_type: "imported",
                status: "ready",
                chapter_ids: [17],
                usages: [],
              },
            ],
          });
        }
        return json({ page: 1, total: 3, items });
      }
      if (usageState === "used") {
        return json({
          page: 1,
          total: 1,
          items: [
            {
              id: "q-used-1",
              title: "已用测验题",
              kind: "single_choice",
              usage: "assessment",
              source_type: "imported",
              status: "ready",
              chapter_ids: [17],
              used_in_assessment: true,
              usages: [{ kind: "assessment", id: "ex-1", title: "第一章测验" }],
            },
          ],
        });
      }
      return json({
        page: 1,
        total: 1,
        items: [
          {
            id: "q-default-1",
            title: "全部列表默认题",
            kind: "single_choice",
            usage: "both",
            source_type: "imported",
            status: "ready",
            chapter_ids: [17],
            usages: [],
          },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  renderWithToasts(<AssessmentsPage courseId={12} />);

  expect(await screen.findByText("全部列表默认题")).toBeVisible();

  // Filter by 未被使用（闲置） -> sends usage_state=unused
  const usageStateSelect = screen.getByRole("combobox", { name: "使用状态" });
  expect(usageStateSelect).toHaveTextContent("全部使用状态");
  await user.click(usageStateSelect);
  await user.click(await screen.findByRole("option", { name: "未被使用（闲置）" }));
  expect(await screen.findByText("闲置测验专用题")).toBeVisible();
  expect(listQueries.at(-1)?.get("usage_state")).toBe("unused");

  // Selecting only a 通用 row hides the 设为通用 button
  await user.click(screen.getByRole("checkbox", { name: "选择闲置通用题" }));
  expect(screen.queryByRole("button", { name: /设为通用/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole("checkbox", { name: "选择闲置通用题" }));

  // Select current page + cross-page select all -> forwards usage_state=unused and batches only assessment-only rows
  await user.click(screen.getByRole("checkbox", { name: "选择本页内容" }));
  const selectAll = await screen.findByRole("button", { name: "选中全部可管理题目" });
  expect(selectAll.parentElement).toHaveTextContent("共 3 道筛选结果");
  await user.click(selectAll);
  await waitFor(() =>
    expect(listQueries.some((p) => p.get("size") === "100" && p.get("usage_state") === "unused")).toBe(true),
  );

  const setCommonBtn = await screen.findByRole("button", { name: "设为通用（2）" });
  expect(setCommonBtn).toBeVisible();
  await user.click(setCommonBtn);

  await waitFor(() => expect(batchUsageCalls).toHaveLength(1));
  expect(batchUsageCalls[0]).toEqual({
    path: "/api/teacher/courses/12/questions/batch-usage",
    body: {
      question_ids: ["q-unused-assess", "q-unused-assess-2"],
      usage: "both",
    },
  });
  expect(await screen.findByText("已将 2 道题目设为通用")).toBeVisible();
  await waitFor(() => expect(screen.queryByRole("button", { name: /设为通用/ })).not.toBeInTheDocument());

  // Switch to 已被使用 -> sends usage_state=used
  await user.click(usageStateSelect);
  await user.click(await screen.findByRole("option", { name: "已被使用" }));
  expect(await screen.findByText("已用测验题")).toBeVisible();
  expect(listQueries.at(-1)?.get("usage_state")).toBe("used");

  // Reset filters clears usage_state
  await user.click(screen.getByRole("button", { name: "重置筛选" }));
  expect(await screen.findByText("全部列表默认题")).toBeVisible();
  expect(listQueries.at(-1)?.has("usage_state")).toBe(false);
  updatedIds = new Set();
});

it("renders stem preview, compact KP pills with +N overflow, dynamic practice pool badge, and single empty-state CTA for offline exams", async () => {
  const onOpenChapterActivity = vi.fn();
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/questions")) {
      return json({
        page: 1,
        total: 2,
        items: [
          {
            id: "q-dyn-1",
            title: "变量命名基础",
            prompt_preview: "下列哪一项是合法的 Python 标识符？",
            knowledge_point_titles: ["变量命名", "标识符规则", "关键字", "代码规范"],
            kind: "single_choice",
            source_type: "ai_generated",
            status: "ready",
            chapter_ids: [17],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_dynamic_practice: true,
            dynamic_practice_count: 1,
            used_in_inserted_page: false,
            usages: [
              {
                kind: "dynamic_practice",
                id: "act-dyn-1",
                title: "第1章客观题练习",
                chapter_id: 17,
                material_id: null,
                after_page_no: null,
              },
            ],
          },
          {
            id: "q-idle-1",
            title: "未关联闲置题",
            prompt_preview: "请写出 print 的输出",
            knowledge_point_titles: [],
            kind: "fill",
            source_type: "imported",
            status: "ready",
            chapter_ids: [17],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_dynamic_practice: false,
            dynamic_practice_count: 0,
            used_in_inserted_page: false,
            usages: [],
          },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} onOpenChapterActivity={onOpenChapterActivity} />);

  const dynRow = (await screen.findByText("变量命名基础")).closest("tr")!;
  expect(within(dynRow).getByText("下列哪一项是合法的 Python 标识符？")).toBeVisible();
  expect(within(dynRow).getByText("变量命名")).toBeVisible();
  expect(within(dynRow).getByText("标识符规则")).toBeVisible();
  expect(within(dynRow).getByText("关键字")).toBeVisible();
  expect(within(dynRow).queryByText("代码规范")).not.toBeInTheDocument();
  expect(within(dynRow).getByText("+1")).toHaveAttribute("title", "变量命名、标识符规则、关键字、代码规范");

  const dynBadge = within(dynRow).getByTitle("已纳入动态练习池：第1章客观题练习");
  expect(dynBadge).toHaveTextContent("动态练习池");
  expect(within(dynRow).queryByText("未使用")).not.toBeInTheDocument();
  await user.click(dynBadge);
  expect(onOpenChapterActivity).toHaveBeenCalledWith(17, "act-dyn-1");

  const idleRow = screen.getByText("未关联闲置题").closest("tr")!;
  expect(within(idleRow).getByText("未使用")).toBeVisible();

  // Switch to offline exams empty state: exactly ONE 新建离线试卷 button inside the empty card
  await user.click(screen.getByRole("tab", { name: /离线组卷与导出/ }));
  expect(await screen.findByText("本课程尚未生成试卷")).toBeVisible();
  const createButtons = screen.getAllByRole("button", { name: "新建离线试卷" });
  expect(createButtons).toHaveLength(1);
  expect(createButtons[0].closest("[data-slot='empty']")).not.toBeNull();
});

it("uses natural teaching wording 按现有题池保存并发布 when editing an existing activity with reserve shortage", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: 2,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 2 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: 2, draft_total: 0, ready_by_slot: { single_choice: 2 }, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) return json([]);
    return json({});
  });

  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      editing={{
        id: "act-edit-1",
        chapter_id: 17,
        title: "第1章客观题练习",
        kind: "practice",
        npc_key: null,
        assistant_allowed: true,
        knowledge_point_ids: [81],
        question_ids: [],
        required: true,
        practice_kind: "objective",
        practice_rules: { goals: [{ knowledge_point_id: 81, total: 1, by_kind: {} }] },
        published: true,
        owner_id: 1,
      }}
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  expect(await screen.findByRole("button", { name: "按现有题池保存并发布" })).toBeEnabled();
  expect(screen.queryByText(/降级/)).not.toBeInTheDocument();
});

it("separates existing fixed-paper editing from quota re-assembly in ActivityWizardModal without contradictory gap warnings", async () => {
  const candidates = Array.from({ length: 6 }, (_, idx) => ({
    id: `q-existing-${idx + 1}`,
    title: `第${idx + 1}题标题`,
    kind: idx < 4 ? "single_choice" : "boolean",
    status: "ready",
    owner_id: 1,
    knowledge_point_ids: [81],
    has_samples: false,
    prompt_preview: `题干 ${idx + 1}`,
    difficulty: "易",
    usage: "both",
    usages: [],
    used_in_assessment: idx < 3,
    used_in_practice: false,
    used_in_inserted_page: false,
  }));

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) return emptyAssessmentPaper();
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "第一章：计算工具与计算思维",
        category: "assessment",
        difficulty: "all",
        total_ready: 6,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 4, boolean: 2 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          {
            id: 81,
            title: "计算思维",
            section: "1.1",
            ready_total: 6,
            draft_total: 0,
            ready_by_slot: { single_choice: 4, boolean: 2 },
            draft_by_slot: {},
          },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) return json(candidates);
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="assessment"
      editing={{
        id: "act-quiz-3",
        chapter_id: 17,
        title: "三题小测",
        kind: "assessment",
        npc_key: null,
        assistant_allowed: false,
        knowledge_point_ids: [81],
        question_ids: ["q-existing-1", "q-existing-2", "q-existing-5"],
        required: true,
        practice_kind: undefined,
        practice_rules: null,
        published: true,
        owner_id: 1,
      }}
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  // Initial open focuses on existing 3-question paper without 15-question default gap warning
  expect(await screen.findByText(/当前题单共 3 题/)).toBeVisible();
  expect(screen.getByText("现有题单 (3 题)")).toBeVisible();
  expect(screen.getByText("第1题标题")).toBeVisible();
  expect(screen.getByText("第5题标题")).toBeVisible();
  expect(screen.queryByText(/还差 \d+ 题/)).not.toBeInTheDocument();
  expect(screen.queryByText("AI 补测验专用题")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "整套重抽" })).not.toBeInTheDocument();
  expect(screen.getByText(/当前 3 题.*可直接原样保存/)).toBeVisible();
  expect(screen.getByRole("button", { name: "保存并发布" })).toBeEnabled();

  // Expanding 重新按配额组卷 reveals scale cards, gap fill block, and 整套重抽
  const toggleBtn = screen.getByRole("button", { name: "重新按配额组卷" });
  expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
  await user.click(toggleBtn);
  expect(screen.getByRole("button", { name: "收起重新组卷" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(/还差 12 题/)).toBeVisible();
  expect(screen.getByText("AI 补测验专用题")).toBeVisible();
  expect(screen.getByRole("button", { name: "整套重抽" })).toBeVisible();
  expect(screen.getByRole("button", { name: "按现有题池保存并发布" })).toBeEnabled();

  // Collapsing 重新按配额组卷 restores clean existing-paper state consistently
  await user.click(screen.getByRole("button", { name: "收起重新组卷" }));
  expect(screen.queryByText("AI 补测验专用题")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "保存并发布" })).toBeEnabled();

  // Re-expanding restores quota mode cleanly
  await user.click(screen.getByRole("button", { name: "重新按配额组卷" }));
  expect(screen.getByText(/还差 12 题/)).toBeVisible();
});

it("applies consistent dirty-state leave guard for ExamWizard across tab switch, back, and cancel, and deduplicates chapter prefixes", async () => {
  const prefixedChapters = [
    { id: 17, stable_id: "ch-17", title: "第一章：计算工具与计算思维", order_index: 1, materials: [], points: [] },
    { id: 18, stable_id: "ch-18", title: "数据结构进阶", order_index: 2, materials: [], points: [] },
  ];

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: prefixedChapters });
    if (url.pathname.endsWith("/questions")) return json({ page: 1, total: 0, items: [] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/course-studio/exams")) return json({ exams: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: prefixedChapters });
    if (url.pathname.endsWith("/content-review/summary")) return json({ question_count: 0 });
    return json({});
  });

  const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
  history.replaceState({}, "", "/teacher/assessments?course=12&tab=exams");
  const user = userEvent.setup();
  render(
    <DraftProvider>
      <AssessmentsPage courseId={12} />
    </DraftProvider>,
  );

  // Open wizard from empty state without editing -> chapter labels must be deduplicated
  await user.click(await screen.findByRole("button", { name: "新建离线试卷" }));
  expect(await screen.findByText("第一章：计算工具与计算思维")).toBeVisible();
  expect(screen.queryByText(/第 1 章 · 第一章/)).not.toBeInTheDocument();
  expect(screen.getByText("第 2 章 · 数据结构进阶")).toBeVisible();

  // Switching to 智能题库 without editing must NOT prompt confirmation
  await user.click(screen.getByRole("tab", { name: /智能题库/ }));
  expect(confirmSpy).not.toHaveBeenCalled();
  expect(location.search).toBe("?course=12&tab=bank");

  // Questions page chapter filter & Xuexitong dialog also deduplicate chapter prefixes
  await user.click(screen.getByRole("combobox", { name: "所属章节" }));
  expect(await screen.findByRole("option", { name: "第一章：计算工具与计算思维" })).toBeVisible();
  expect(screen.getByRole("option", { name: "第 2 章 · 数据结构进阶" })).toBeVisible();
  expect(screen.queryByRole("option", { name: /第 1 章 · 第一章/ })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("button", { name: "学习通导出/预检" }));
  const xueChapter = await screen.findByRole("combobox", { name: "章节范围" });
  await user.click(xueChapter);
  expect(await screen.findByRole("option", { name: "第一章：计算工具与计算思维" })).toBeVisible();
  expect(screen.queryByRole("option", { name: /第 1 章 · 第一章/ })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  // Re-enter wizard without editing -> clicking 返回列表 returns cleanly without confirmation
  await user.click(screen.getByRole("tab", { name: /离线组卷与导出/ }));
  await user.click(await screen.findByRole("button", { name: "新建离线试卷" }));
  await user.click(screen.getByRole("button", { name: "返回列表" }));
  expect(confirmSpy).not.toHaveBeenCalled();
  expect(await screen.findByText("本课程尚未生成试卷")).toBeVisible();

  // Re-enter wizard and actually modify title -> 返回列表, 取消, and tab switch ALL trigger confirmation
  await user.click(screen.getByRole("button", { name: "新建离线试卷" }));
  const titleInput = screen.getByLabelText("试卷名称");
  await user.clear(titleInput);
  await user.type(titleInput, "期中测试卷");

  await user.click(screen.getByRole("button", { name: "返回列表" }));
  expect(confirmSpy).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("试卷名称")).toHaveValue("期中测试卷");

  await user.click(screen.getByRole("button", { name: "取消" }));
  expect(confirmSpy).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText("试卷名称")).toHaveValue("期中测试卷");

  await user.click(screen.getByRole("tab", { name: /智能题库/ }));
  expect(confirmSpy).toHaveBeenCalledTimes(3);
  expect(location.search).toBe("?course=12&tab=exams");

  confirmSpy.mockReturnValue(true);
  await user.click(screen.getByRole("tab", { name: /智能题库/ }));
  expect(confirmSpy).toHaveBeenCalledTimes(4);
  expect(location.search).toBe("?course=12&tab=bank");
});

it("deduplicates chapter prefixes in ActivityAssemblyTab chapter selector", async () => {
  const prefixedChapters = [
    { id: 17, stable_id: "ch-17", title: "第一章：计算工具与计算思维", order_index: 1, materials: [], points: [] },
    { id: 18, stable_id: "ch-18", title: "数据结构进阶", order_index: 2, materials: [], points: [] },
  ];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: prefixedChapters });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "第一章：计算工具与计算思维",
        category: "assessment",
        difficulty: "all",
        total_ready: 0,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: {},
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [],
        existing_activities: [],
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<ActivityAssemblyTab courseId={12} revision={0} onJobSubmitted={() => {}} />);

  const chapterSelect = await screen.findByRole("combobox", { name: "目标章节" });
  expect(chapterSelect).toHaveTextContent("第一章：计算工具与计算思维");
  expect(chapterSelect).not.toHaveTextContent("第 1 章 · 第一章");

  await user.click(chapterSelect);
  expect(await screen.findByRole("option", { name: "第一章：计算工具与计算思维" })).toBeVisible();
  expect(screen.getByRole("option", { name: "第 2 章 · 数据结构进阶" })).toBeVisible();
  expect(screen.queryByRole("option", { name: /第 1 章 · 第一章/ })).not.toBeInTheDocument();
});

it("defaults 仅用测验专用题 on for new assessments in ActivityWizardModal, forwards assessment_only, allows unchecking, and falls back when editing legacy mixed assessments", async () => {
  const inventoryUrls: URL[] = [];
  const previewPayloads: Record<string, unknown>[] = [];
  const candidatePayloads: Record<string, unknown>[] = [];

  const mixedCandidates = [
    {
      id: "q-assess-1",
      title: "测验专用单选一",
      kind: "single_choice",
      status: "ready",
      owner_id: 1,
      knowledge_point_ids: [81],
      has_samples: false,
      prompt_preview: "测验专用题干",
      difficulty: "易",
      usage: "assessment",
      usages: [],
      used_in_assessment: false,
      used_in_practice: false,
      used_in_inserted_page: false,
    },
    {
      id: "q-general-1",
      title: "普通通用单选二",
      kind: "single_choice",
      status: "ready",
      owner_id: 1,
      knowledge_point_ids: [81],
      has_samples: false,
      prompt_preview: "通用题干",
      difficulty: "中",
      usage: "both",
      usages: [],
      used_in_assessment: false,
      used_in_practice: false,
      used_in_inserted_page: false,
    },
  ];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) return emptyAssessmentPaper();
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      inventoryUrls.push(url);
      const onlyAssess = url.searchParams.get("assessment_only") === "true";
      const readyCount = onlyAssess ? 1 : 2;
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: readyCount,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: readyCount },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          {
            id: 81,
            title: "表达式",
            section: "1.1",
            ready_total: readyCount,
            draft_total: 0,
            ready_by_slot: { single_choice: readyCount },
            draft_by_slot: {},
          },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) return json(mixedCandidates);
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      previewPayloads.push(body);
      const onlyAssess = body.assessment_only === true;
      const picked = onlyAssess
        ? [
            {
              id: "q-assess-1",
              title: "测验专用单选一",
              kind: "single_choice",
              slot: "single_choice",
              coding_type: "",
              difficulty: "易",
              usage: "assessment",
              has_samples: false,
              prompt_preview: "测验专用题干",
              knowledge_point_ids: [81],
              knowledge_point_titles: ["表达式"],
            },
          ]
        : [
            {
              id: "q-assess-1",
              title: "测验专用单选一",
              kind: "single_choice",
              slot: "single_choice",
              coding_type: "",
              difficulty: "易",
              usage: "assessment",
              has_samples: false,
              prompt_preview: "测验专用题干",
              knowledge_point_ids: [81],
              knowledge_point_titles: ["表达式"],
            },
            {
              id: "q-general-1",
              title: "普通通用单选二",
              kind: "single_choice",
              slot: "single_choice",
              coding_type: "",
              difficulty: "中",
              usage: "both",
              has_samples: false,
              prompt_preview: "通用题干",
              knowledge_point_ids: [81],
              knowledge_point_titles: ["表达式"],
            },
          ];
      return json({
        ok: true,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: picked.length,
        total_picked: picked.length,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [],
        goal_rows: [],
        questions: picked,
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/candidates")) {
      candidatePayloads.push(JSON.parse(String(init?.body)));
      return json({ candidates: [] });
    }
    return json({});
  });

  const user = userEvent.setup();
  const wNew = render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="assessment"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  // New assessment defaults 仅用测验专用题 ON, fetches inventory with assessment_only=true, and auto-assembles on open
  const assessOnlyCheckbox = await screen.findByRole("checkbox", { name: "仅用测验专用题" });
  expect(assessOnlyCheckbox).toBeChecked();
  expect(inventoryUrls[0]?.searchParams.get("assessment_only")).toBe("true");
  expect(screen.getByText(/已自动避开 1 道（仅用测验专用题，已过滤通用题）/)).toBeVisible();
  expect(document.querySelector("details")).toBeNull();

  // Auto-assembly already fired on open with assessment_only: true; swap dialog also forwards assessment_only: true
  await waitFor(() => expect(previewPayloads).toHaveLength(1));
  expect(previewPayloads[0]).toMatchObject({ category: "assessment", assessment_only: true });
  await user.click(await screen.findByRole("button", { name: "换一题" }));
  await waitFor(() => expect(candidatePayloads).toHaveLength(1));
  expect(candidatePayloads[0]).toMatchObject({ category: "assessment", assessment_only: true });
  await user.click(screen.getAllByRole("button", { name: "关闭" })[0]!);

  // Uncheck 仅用测验专用题 -> re-fetches inventory without assessment_only=true & 整套重抽 passes assessment_only: false
  await user.click(screen.getByRole("checkbox", { name: "仅用测验专用题" }));
  await waitFor(() => expect(inventoryUrls).toHaveLength(2));
  expect(inventoryUrls[1]?.searchParams.has("assessment_only")).toBe(false);
  expect(screen.getByRole("checkbox", { name: "仅用测验专用题" })).not.toBeChecked();
  expect(screen.getByText((_, el) => el?.tagName === "P" && /本章\s*2\s*题可用/.test(el.textContent ?? ""))).toBeVisible();

  await user.click(screen.getByRole("button", { name: "整套重抽" }));
  await waitFor(() => expect(previewPayloads).toHaveLength(2));
  expect(previewPayloads[1]).toMatchObject({ category: "assessment", assessment_only: false });
  wNew.unmount();

  // Editing an existing assessment containing a general (usage: "both") question auto-falls back to unchecked
  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="assessment"
      editing={{
        id: "act-legacy-assess",
        chapter_id: 17,
        title: "旧版混排测验",
        kind: "assessment",
        npc_key: null,
        assistant_allowed: false,
        knowledge_point_ids: [81],
        question_ids: ["q-assess-1", "q-general-1"],
        required: true,
        practice_kind: undefined,
        practice_rules: null,
        published: true,
        owner_id: 1,
      }}
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  await screen.findByText("现有题单 (2 题)");
  await waitFor(() =>
    expect(screen.getByRole("checkbox", { name: "仅用测验专用题" })).not.toBeChecked(),
  );
});

it("supports 仅用测验专用题 default ON and calm AI fill running/completion lifecycle in ActivityAssemblyTab", async () => {
  vi.useFakeTimers();
  try {
    const inventoryUrls: URL[] = [];
    const previewPayloads: Record<string, unknown>[] = [];
    const candidatePayloads: Record<string, unknown>[] = [];
    let jobPhase: "idle" | "running" | "done" = "idle";
    let draftTotal = 2;

    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/course-studio/knowledge")) return json({ chapters: [chapter] });
      if (url.pathname.endsWith("/course-studio/jobs")) {
        if (jobPhase === "idle") return json({ jobs: [] });
        return json({
          jobs: [
            {
              id: "job-tab-fill-1",
              course_instance_id: 12,
              kind: "exercises_generate",
              scope_key: "chapter:17:exercises",
              status: jobPhase === "running" ? "running" : "done",
              progress: { done: jobPhase === "running" ? 1 : 2, total: 2, message: "正在补题…" },
              result: jobPhase === "done" ? { chapter_id: 17, created: 3, skipped: 0 } : null,
              error: "",
              cancel_requested: false,
              started_at: "2026-12-11T00:00:00Z",
              finished_at: jobPhase === "done" ? "2026-12-11T00:01:00Z" : null,
              created_at: "2026-12-11T00:00:00Z",
              updated_at: "2026-12-11T00:01:00Z",
            },
          ],
        });
      }
      if (url.pathname.endsWith("/activity-assembly/inventory")) {
        inventoryUrls.push(url);
        const onlyAssess = url.searchParams.get("assessment_only") === "true";
        const ready = onlyAssess ? 1 : 2;
        return json({
          chapter_id: 17,
          chapter_title: "基础语法",
          category: "assessment",
          difficulty: "all",
          total_ready: ready,
          total_draft: draftTotal,
          untagged_ready: 0,
          untagged_draft: 0,
          ready_by_slot: { single_choice: ready },
          draft_by_slot: { single_choice: draftTotal },
          untagged_ready_by_slot: {},
          untagged_draft_by_slot: {},
          points: [
            {
              id: 81,
              title: "表达式",
              section: "1.1",
              ready_total: ready,
              draft_total: draftTotal,
              ready_by_slot: { single_choice: ready },
              draft_by_slot: { single_choice: draftTotal },
            },
          ],
          existing_activities: [],
        });
      }
      if (url.pathname.endsWith("/activity-assembly/preview")) {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        previewPayloads.push(body);
        return json({
          ok: false,
          mode: "fixed",
          category: "assessment",
          chapter_id: 17,
          total_requested: 5,
          total_picked: 1,
          total_shortage: 4,
          total_draft_available: draftTotal,
          global_error: "",
          knowledge_coverage: { covered: 1, total: 1 },
          slot_rows: [
            {
              slot: "single_choice",
              label: "单选题",
              requested: 5,
              available_ready: 1,
              available_draft: draftTotal,
              picked: 1,
              shortage: 4,
              ai_supported: true,
            },
          ],
          goal_rows: [],
          questions: [
            {
              id: "q-tab-1",
              title: "测验专用单选甲",
              kind: "single_choice",
              slot: "single_choice",
              coding_type: "",
              difficulty: "易",
              usage: "assessment",
              has_samples: false,
              prompt_preview: "题干甲",
              knowledge_point_ids: [81],
              knowledge_point_titles: ["表达式"],
            },
          ],
          ai_objective_counts: { single: 4 },
          ai_point_quotas: [],
          ai_coding_counts: {},
          ai_knowledge_point_ids: [81],
        });
      }
      if (url.pathname.endsWith("/activity-assembly/candidates")) {
        candidatePayloads.push(JSON.parse(String(init?.body)));
        return json({ candidates: [] });
      }
      if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
        jobPhase = "running";
        return json({ id: "job-tab-fill-1", status: "queued" }, 202);
      }
      return json({});
    });

    renderWithToasts(
      <ActivityAssemblyTab
        courseId={12}
        revision={0}
        initialChapterId={17}
        initialCategory="assessment"
        onJobSubmitted={() => {}}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // 1. Default 仅用测验专用题 is ON and passes assessment_only=true to inventory
    const assessCheckbox = screen.getByRole("checkbox", { name: "仅用测验专用题" });
    expect(assessCheckbox).toBeChecked();
    expect(inventoryUrls[0]?.searchParams.get("assessment_only")).toBe("true");
    expect(document.querySelector("details")).toBeNull();

    // Select KP and advance to Step 2 -> preview & swap candidates receive assessment_only: true
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    fireEvent.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(previewPayloads[0]).toMatchObject({ category: "assessment", assessment_only: true });
    expect(screen.getByRole("button", { name: "审核本范围待审草稿（2）" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "替换 测验专用单选甲" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(candidatePayloads[0]).toMatchObject({ category: "assessment", assessment_only: true });
    fireEvent.click(screen.getAllByRole("button", { name: "关闭" })[0]!);

    // 2. Submit AI gap fill -> switches to calm info loading banner, hides shortage card & defers draft review
    fireEvent.click(screen.getByRole("button", { name: /一键 AI 补齐客观题缺口/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText(/AI 正在后台批量补题中（1 个任务进行中，已生成 2 道草稿）…/)).toBeVisible();
    expect(screen.getByRole("button", { name: "补题进行中…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();
    expect(screen.queryByText("存在 4 道题缺口")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /审核本范围待审草稿/ })).not.toBeInTheDocument();

    // 3. Complete job -> refreshes preview & inventory, toasts completion, and reopens draft review CTA
    jobPhase = "done";
    draftTotal = 5;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(screen.getByText("AI 批量补题已全部完成，现可统一审校草稿")).toBeVisible();
    expect(screen.getByRole("button", { name: "审核本范围待审草稿（5）" })).toBeVisible();

    // 4. Return to Step 1 and uncheck 仅用测验专用题 -> omits assessment_only=true on inventory & sends false on preview
    fireEvent.click(screen.getByRole("button", { name: "上一步修改配置" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "仅用测验专用题" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(inventoryUrls.at(-1)?.searchParams.has("assessment_only")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /下一步：检测缺口并预览题单/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(previewPayloads.at(-1)).toMatchObject({ category: "assessment", assessment_only: false });
  } finally {
    vi.useRealTimers();
  }
});

it("supports 0-question cold start, 1/5 base-vs-full fill scale toggle, and 80% single / 20% boolean AI fill in ActivityWizardModal", async () => {
  const generateCalls: Record<string, unknown>[] = [];
  let running = false;

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) return emptyAssessmentPaper();
    if (url.pathname.endsWith("/activity-assembly/paper/jobs")) {
      return json({ jobs: [{ id: "job-cold-1", status: "running" }], questions: [] });
    }
    if (url.pathname.endsWith("/course-studio/jobs")) {
      return json({
        jobs: running
          ? [
              {
                id: "job-cold-1",
                course_instance_id: 12,
                kind: "exercises_generate",
                scope_key: "chapter:17:exercises",
                status: "running",
                progress: { done: 1, total: 10, message: "正在为知识点生成题目…" },
                result: null,
                error: "",
                cancel_requested: false,
                started_at: "2026-12-11T00:00:00Z",
                finished_at: null,
                created_at: "2026-12-11T00:00:00Z",
                updated_at: "2026-12-11T00:00:05Z",
              },
            ]
          : [],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: 0,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: {},
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: 0, draft_total: 0, ready_by_slot: {}, draft_by_slot: {} },
          { id: 82, title: "变量命名", section: "1.2", ready_total: 0, draft_total: 0, ready_by_slot: {}, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) return json([]);
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      running = true;
      generateCalls.push(JSON.parse(String(init.body)));
      return json({ id: "job-cold-1", status: "queued" }, 202);
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  // Header metadata stays visible & editable in 0-question cold start
  const titleInput = await screen.findByLabelText("活动名称");
  expect(titleInput).toBeVisible();
  expect(screen.getByRole("switch", { name: /必做任务/ })).toBeChecked();

  // Cold-start subtitle appears once; right canvas shows per-KP fill allocation plan; publish blocked, draft enabled
  expect(await screen.findAllByText(/本章还没有题/)).toHaveLength(1);
  expect(screen.getByRole("tab", { name: /本章草稿.*0/ })).toBeVisible();
  expect(screen.getByRole("tab", { name: /各知识点补题分配计划/ })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("将出 10 题，审核后发布")).toBeVisible();
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();

  // 1/5 scale toggle: switch to 先补保底 2 题 (1 per KP), then back to 一次补满 10 题 (5 per KP)
  await user.click(screen.getByRole("radio", { name: "先补保底 2 题" }));
  expect(screen.getByRole("button", { name: "开始 AI 补 2 题" })).toBeEnabled();
  expect(screen.getByText("将出 2 题，审核后发布")).toBeVisible();

  await user.click(screen.getByRole("radio", { name: "一次补满 10 题" }));
  expect(screen.getByRole("button", { name: "开始 AI 补 10 题" })).toBeEnabled();

  await user.click(screen.getByRole("radio", { name: /基础综合/ }));
  expect(screen.getAllByText("2 单 1 多 1 判 1 填")).toHaveLength(2);

  // Verify custom % auto-remainder calculation as well
  await user.click(screen.getByRole("radio", { name: /自定义/ }));
  const multiInput = screen.getByRole("spinbutton", { name: "多选题百分比" });
  const tfInput = screen.getByRole("spinbutton", { name: "判断题百分比" });
  const fillInput = screen.getByRole("spinbutton", { name: "填空题百分比" });
  await user.clear(multiInput);
  await user.type(multiInput, "0");
  await user.clear(fillInput);
  await user.type(fillInput, "0");
  await user.clear(tfInput);
  await user.type(tfInput, "20");
  expect(screen.getByLabelText("单选题百分比（自动计算）")).toHaveTextContent("80%");
  expect(screen.getAllByText("4 单 1 判")).toHaveLength(2);

  // Submit AI fill and assert exact 80/20 point_quotas payload + calm running transition
  await user.click(screen.getByRole("button", { name: "开始 AI 补 10 题" }));
  await waitFor(() => expect(generateCalls).toHaveLength(1));
  expect(generateCalls[0]).toMatchObject({
    usage: "both",
    difficulty: "balanced",
    point_quotas: [
      { knowledge_point_id: 81, single: 4, multiple: 0, true_false: 1, fill_blank: 0 },
      { knowledge_point_id: 82, single: 4, multiple: 0, true_false: 1, fill_blank: 0 },
    ],
  });

  // Calm running state hides duplicate submit button while keeping header title editable
  expect(await screen.findByText(/AI 正在后台补题中（1 个任务进行中/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /开始 AI 补/ })).not.toBeInTheDocument();
  expect(screen.getByLabelText("活动名称")).toBeVisible();
});

it("fills the current assessment's seven empty slots, then nine after two removals, independent of chapter drafts", async () => {
  const slots = ["single_choice", "single_choice", "single_choice", "multiple_choice", "boolean", "boolean", "fill", "python"];
  const candidates = slots.map((kind, index) => ({
    id: `q-${index + 1}`,
    title: `测验题 ${index + 1}`,
    kind, slot: kind, coding_type: kind === "python" ? "design" : "",
    status: "ready", owner_id: 1, usage: "assessment", difficulty: "易",
    prompt_preview: `题干 ${index + 1}`, has_samples: kind === "python",
    knowledge_point_ids: [81], knowledge_point_titles: ["表达式"],
    usages: [], used_in_assessment: false, used_in_practice: false, used_in_inserted_page: false,
  }));
  const ready = { single_choice: 3, multiple_choice: 1, boolean: 2, fill: 1, python: 1 };
  const drafts = { single_choice: 10 };
  const requests: unknown[] = [];
  const newDraft = { ...candidates[0], id: "new-1", title: "新生成的测验题", status: "draft", can_approve: true };
  const secondDraft = { ...newDraft, id: "new-2", title: "第二道新题" };
  let revision = 0;
  let saved: unknown = null;
  let previews = 0;
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) {
      if (init?.method === "PUT") {
        const payload = JSON.parse(String(init.body));
        expect(payload.revision).toBe(revision);
        saved = payload.paper;
        return json({ revision: ++revision });
      }
      return json({ revision, paper: saved, jobs: [], questions: [...candidates, newDraft, { ...secondDraft, status: "ready" }] });
    }
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17, chapter_title: "基础语法", category: "assessment", difficulty: "all",
        total_ready: 8, total_draft: 10, untagged_ready: 0, untagged_draft: 0,
        ready_by_slot: ready, draft_by_slot: drafts, untagged_ready_by_slot: {}, untagged_draft_by_slot: {},
        points: [{ id: 81, title: "表达式", section: "1.1", ready_total: 8, draft_total: 10,
          ready_by_slot: ready, draft_by_slot: drafts }],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) return json(candidates);
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      previews++;
      return json({ questions: candidates, total_requested: 15, total_picked: 8, total_shortage: 7, ok: false });
    }
    if (url.pathname.endsWith("/exercises/generate")) {
      requests.push(JSON.parse(String(init?.body)));
      return json({ id: "batch-new", status: "queued", kind: "exercises_generate" }, 202);
    }
    if (url.pathname.endsWith("/activity-assembly/paper/jobs")) {
      return json({
        jobs: [{ id: "batch-new", status: "done", result: { requested: 9, created: 2, question_ids: ["new-1", "new-2"] } }],
        questions: [newDraft, secondDraft],
      });
    }
    if (url.pathname.endsWith("/questions/new-2")) {
      return json({ ...secondDraft, prompt: "第二道新题的题干", status: init?.method === "PUT" ? "ready" : "draft" });
    }
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    return json({});
  });
  const user = userEvent.setup();
  const view = render(
    <ActivityWizardModal open courseId={12} chapterId={17} initialKind="assessment"
      onOpenChange={() => {}} onSaved={() => {}} />,
  );
  expect(await screen.findByRole("button", { name: "开始 AI 补 7 道测验题" })).toBeEnabled();
  expect(screen.getByRole("tab", { name: /本章草稿.*10/ })).toBeVisible();
  expect(screen.getAllByText("待补充")).toHaveLength(7);
  await user.click(screen.getByRole("button", { name: "移除 测验题 1" }));
  await user.click(screen.getByRole("button", { name: "移除 测验题 2" }));
  expect(screen.getAllByText("待补充")).toHaveLength(9);
  await user.click(screen.getByRole("button", { name: "开始 AI 补 9 道测验题" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toMatchObject({
    usage: "assessment",
    point_quotas: [{ knowledge_point_id: 81, single: 4, multiple: 1, true_false: 3, fill_blank: 1 }],
  });
  expect(await screen.findByText("新生成的测验题")).toBeVisible();
  expect(screen.getByText("待审核 2 道")).toBeVisible();
  expect(screen.getByRole("button", { name: "重试 7 道" })).toBeEnabled();
  expect(screen.getAllByText("待补充")).toHaveLength(7);
  // Approving the second draft first must keep both questions in their original slots.
  await user.click(screen.getByRole("button", { name: "审核 第二道新题" }));
  await user.click(await screen.findByRole("button", { name: "通过 第二道新题" }));
  expect((await screen.findByText("新生成的测验题")).closest("button")).toHaveTextContent(/^07/);
  expect(screen.getByText("第二道新题").closest("button")).toHaveTextContent(/^08/);
  expect(screen.getByText("待审核 1 道")).toBeVisible();
  expect(screen.getByRole("button", { name: "开始 AI 补 7 道测验题" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "创建并发布" })).toBeDisabled();
  view.unmount();
  render(<ActivityWizardModal open courseId={12} chapterId={17} initialKind="assessment"
    onOpenChange={() => {}} onSaved={() => {}} />);
  expect(await screen.findByText("已恢复上次编辑的试卷")).toBeVisible();
  expect(screen.getByText("新生成的测验题").closest("button")).toHaveTextContent(/^07/);
  expect(screen.getByRole("button", { name: "重试 7 道" })).toBeEnabled();
  expect(previews).toBe(1);
  await user.click(screen.getByRole("button", { name: "移除 新生成的测验题" }));
  expect(screen.getByRole("button", { name: "开始 AI 补 8 道测验题" })).toBeEnabled();
});

it("auto-assembles new assessment on open with zero empty-paper red box, shows partial KP coverage, and re-assembles on preset switch", async () => {
  const previewPayloads: Record<string, unknown>[] = [];
  const generateCalls: Record<string, unknown>[] = [];

  const assessCandidates = [
    {
      id: "q-a1",
      title: "测验专用单选一",
      kind: "single_choice",
      status: "ready",
      owner_id: 1,
      knowledge_point_ids: [81],
      has_samples: false,
      prompt_preview: "单选题干一",
      difficulty: "易",
      usage: "assessment",
      usages: [],
      used_in_assessment: false,
      used_in_practice: false,
      used_in_inserted_page: false,
    },
    {
      id: "q-a2",
      title: "测验专用判断二",
      kind: "boolean",
      status: "ready",
      owner_id: 1,
      knowledge_point_ids: [81],
      has_samples: false,
      prompt_preview: "判断题干二",
      difficulty: "中",
      usage: "assessment",
      usages: [],
      used_in_assessment: false,
      used_in_practice: false,
      used_in_inserted_page: false,
    },
  ];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/activity-assembly/paper")) return emptyAssessmentPaper();
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "assessment",
        difficulty: "all",
        total_ready: 2,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: 1, boolean: 1 },
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          { id: 81, title: "表达式", section: "1.1", ready_total: 2, draft_total: 0, ready_by_slot: { single_choice: 1, boolean: 1 }, draft_by_slot: {} },
          { id: 82, title: "变量命名", section: "1.2", ready_total: 0, draft_total: 0, ready_by_slot: {}, draft_by_slot: {} },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) return json(assessCandidates);
    if (url.pathname.endsWith("/activity-assembly/preview")) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      previewPayloads.push(body);
      return json({
        ok: false,
        mode: "fixed",
        category: "assessment",
        chapter_id: 17,
        total_requested: 15,
        total_picked: 2,
        total_shortage: 13,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 2 },
        slot_rows: [],
        goal_rows: [],
        questions: [
          {
            id: "q-a1",
            title: "测验专用单选一",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "易",
            usage: "assessment",
            has_samples: false,
            prompt_preview: "单选题干一",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
          },
          {
            id: "q-a2",
            title: "测验专用判断二",
            kind: "boolean",
            slot: "boolean",
            coding_type: "",
            difficulty: "中",
            usage: "assessment",
            has_samples: false,
            prompt_preview: "判断题干二",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
          },
        ],
        ai_objective_counts: {},
        ai_point_quotas: [],
        ai_coding_counts: {},
        ai_knowledge_point_ids: [],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      generateCalls.push(JSON.parse(String(init.body)));
      return json({ id: "job-cov-1", status: "queued" }, 202);
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="assessment"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  // Without any click, new assessment auto-assembles immediately & shows questions with zero "已选 0 题" error
  await waitFor(() => expect(previewPayloads).toHaveLength(1));
  expect(previewPayloads[0]).toMatchObject({ category: "assessment", assessment_only: true });
  expect(await screen.findByText("测验专用单选一")).toBeVisible();
  expect(screen.getByText("测验专用判断二")).toBeVisible();
  expect(screen.queryByText(/已选题数为 0/)).not.toBeInTheDocument();
  expect(screen.queryByText(/已选 0 题/)).not.toBeInTheDocument();
  expect(document.querySelector("details")).toBeNull();
  expect(screen.getByRole("button", { name: "按现有题池发布" })).toBeEnabled();

  // Coverage notice highlights uncovered KP 82 and offers targeted assessment generation
  expect(screen.getByText(/未覆盖：变量命名/)).toBeVisible();

  // Switching to 精简 (10题) preset re-assembles automatically with lite quotas
  await user.click(screen.getByRole("radio", { name: /精简/ }));
  await waitFor(() => expect(previewPayloads).toHaveLength(2));
  expect(previewPayloads[1]).toMatchObject({
    category: "assessment",
    assessment_only: true,
    quotas: { single_choice: 4, multiple_choice: 1, boolean: 3, fill: 1, python: 1 },
  });

  // Targeted fill for uncovered KP sends usage: "assessment"
  await user.click(screen.getByRole("button", { name: /为这 1 个知识点出测验题/ }));
  await waitFor(() => expect(generateCalls).toHaveLength(1));
  expect(generateCalls[0]).toMatchObject({
    usage: "assessment",
    point_quotas: [{ knowledge_point_id: 82, single: 1, multiple: 0, true_false: 0, fill_blank: 0 }],
  });
});

it("supports inline draft review and strictly blocks publishing when an enabled KP still lacks base questions", async () => {
  const statusUpdates: { id: string; status: string }[] = [];
  const draftStates: Record<string, "draft" | "ready" | "disabled"> = {
    "draft-81-1": "draft",
    "draft-81-2": "draft",
  };

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      const ready81 = Object.values(draftStates).filter((s) => s === "ready").length;
      const draft81 = Object.values(draftStates).filter((s) => s === "draft").length;
      return json({
        chapter_id: 17,
        chapter_title: "基础语法",
        category: "objective_practice",
        difficulty: "all",
        total_ready: ready81 + 1,
        total_draft: draft81,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: { single_choice: ready81 + 1 },
        draft_by_slot: draft81 > 0 ? { single_choice: draft81 } : {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: [
          {
            id: 81,
            title: "表达式",
            section: "1.1",
            ready_total: ready81,
            draft_total: draft81,
            ready_by_slot: ready81 > 0 ? { single_choice: ready81 } : {},
            draft_by_slot: draft81 > 0 ? { single_choice: draft81 } : {},
          },
          {
            id: 82,
            title: "变量命名",
            section: "1.2",
            ready_total: 1,
            draft_total: 0,
            ready_by_slot: { single_choice: 1 },
            draft_by_slot: {},
          },
        ],
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/question-candidates")) {
      return json([
        {
          id: "q-82-ready",
          title: "变量命名已就绪题",
          kind: "single_choice",
          status: "ready",
          owner_id: 1,
          knowledge_point_ids: [82],
          has_samples: false,
          prompt_preview: "变量命名题干",
          difficulty: "易",
          usage: "both",
          usages: [],
          used_in_assessment: false,
          used_in_practice: false,
          used_in_inserted_page: false,
        },
      ]);
    }
    if (url.pathname.endsWith("/activity-assembly/drafts")) {
      return json({
        chapter_id: 17,
        category: "objective_practice",
        total: 2,
        items: [
          {
            id: "draft-81-1",
            title: "表达式待审题一",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "易",
            usage: "both",
            has_samples: false,
            prompt_preview: "表达式题干一",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
            can_approve: true,
          },
          {
            id: "draft-81-2",
            title: "表达式待审题二",
            kind: "single_choice",
            slot: "single_choice",
            coding_type: "",
            difficulty: "中",
            usage: "both",
            has_samples: false,
            prompt_preview: "表达式题干二",
            knowledge_point_ids: [81],
            knowledge_point_titles: ["表达式"],
            can_approve: true,
          },
        ],
      });
    }
    if (url.pathname.includes("/questions/") && init?.method === "PUT") {
      const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const body = JSON.parse(String(init.body)) as { status: "draft" | "ready" | "disabled" };
      draftStates[id] = body.status;
      statusUpdates.push({ id, status: body.status });
      return json({ ok: true });
    }
    if (url.pathname.includes("/questions/") && (!init?.method || init.method === "GET")) {
      const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      return json({
        id,
        title: id === "draft-81-1" ? "表达式待审题一" : "表达式待审题二",
        kind: "single_choice",
        prompt: "以下哪个表达式合法？",
        options: ["1 + 2", "1 ++ 2"],
        answer: 0,
        samples: [],
        hidden_cases: [],
        source: { explanation: "Python 不支持 ++ 运算符" },
        source_type: "ai_generated",
        status: draftStates[id] ?? "draft",
        chapter_ids: [17],
        knowledge_point_ids: [81],
        owner_id: 1,
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <ActivityWizardModal
      open
      courseId={12}
      chapterId={17}
      initialKind="objective"
      onOpenChange={() => {}}
      onSaved={() => {}}
    />,
  );

  const reviewTab = await screen.findByRole("tab", { name: /本章草稿/ });
  await user.click(reviewTab);
  expect(await screen.findByText("审校进度")).toBeVisible();
  expect(await screen.findByText("表达式待审题一")).toBeVisible();

  // Disable both drafts for KP 81 -> KP 81 stays at 0 ready -> publish MUST remain strictly blocked!
  await user.click(screen.getByRole("button", { name: "停用 表达式待审题一" }));
  await waitFor(() =>
    expect(statusUpdates).toContainEqual({ id: "draft-81-1", status: "disabled" }),
  );
  await user.click(screen.getByRole("button", { name: "停用 表达式待审题二" }));
  await waitFor(() =>
    expect(statusUpdates).toContainEqual({ id: "draft-81-2", status: "disabled" }),
  );

  expect(screen.getByRole("button", { name: "创建并发布" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "保存草稿" })).toBeEnabled();
  const blockingAlert = screen.getByRole("alert");
  expect(blockingAlert).toHaveTextContent("1/2 个知识点可以开练 · 「表达式」没有可用题");
  expect(within(blockingAlert).getByRole("button", { name: "AI 为它补 5 题" })).toBeEnabled();
  expect(within(blockingAlert).getByRole("button", { name: "取消启用该知识点" })).toBeEnabled();

  // Undo first draft and approve it -> KP 81 now has 1 ready (meets base 1) -> unblocks publish!
  const undoButtons = screen.getAllByRole("button", { name: "撤销" });
  await user.click(undoButtons[0]);
  await waitFor(() =>
    expect(statusUpdates).toContainEqual({ id: "draft-81-1", status: "draft" }),
  );
  await user.click(await screen.findByRole("button", { name: "通过 表达式待审题一" }));
  await waitFor(() =>
    expect(statusUpdates).toContainEqual({ id: "draft-81-1", status: "ready" }),
  );

  await waitFor(() =>
    expect(screen.getByRole("button", { name: "按现有题池发布" })).toBeEnabled(),
  );
  expect(screen.queryByText(/「表达式」没有可用题/)).not.toBeInTheDocument();
});
