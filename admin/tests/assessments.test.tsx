import { afterEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AssessmentsPage } from "../src/features/assessments/assessments-page";

const chapter = { id: 17, stable_id: "ch-17", title: "基础语法", order_index: 1, materials: [], points: [] };
const point = { id: 81, stable_id: "kp-81", title: "表达式", chapter_id: 17, owner_id: 2 };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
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
      (url) => url.searchParams.get("knowledge_point_id") === "81" && url.searchParams.get("size") === "10",
    ),
  ).toBe(true);
  expect(
    calls
      .filter((u) => !u.pathname.includes("/course-studio/"))
      .every((url) => url.pathname.startsWith("/api/teacher/courses/12/") && !url.searchParams.has("classroom_id")),
  ).toBe(true);

  await user.click(screen.getByRole("tab", { name: "课程组卷" }));
  expect(await screen.findByText("本课程尚未生成试卷")).toBeVisible();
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
    requests.push(url.searchParams);
    const page = Number(url.searchParams.get("page") || 1);
    return json({
      page,
      total: 12,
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
  await user.click(await screen.findByRole("option", { name: "全部状态" }));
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
  await user.click(await screen.findByRole("button", { name: "开始生成草稿" }));
  await waitFor(() => expect(submitted).toHaveLength(1));
  expect(submitted[0].path).toBe("/api/teacher/courses/12/course-studio/chapters/17/exercises/generate");
  expect(submitted[0].body.counts).toEqual({ single: 4, multiple: 2, true_false: 2, fill_blank: 2 });

  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("tab", { name: "课程组卷" }));
  await user.click(await screen.findByRole("button", { name: "新建试卷" }));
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
    if (url.pathname.includes("/questions/") && init?.method === "PUT") {
      updates.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return json({ ok: true });
    }
    if (url.pathname.endsWith("/questions")) {
      return json({
        page: 1,
        total: 2,
        items: [
          { id: "q1", title: "待审第一题", kind: "single_choice", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
          { id: "q2", title: "待审第二题", kind: "boolean", source_type: "ai_generated", status: "draft", chapter_ids: [17] },
        ],
      });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  expect(await screen.findByRole("button", { name: "通过待审第一题" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /AI 出题任务/ })).not.toBeInTheDocument();

  // One-click row approve
  await user.click(await screen.findByRole("button", { name: "通过待审第一题" }));
  await waitFor(() => expect(updates).toHaveLength(1));
  expect(updates[0]).toEqual({ path: "/api/teacher/courses/12/questions/q1", body: { status: "ready" } });

  // Batch approve selected rows
  await user.click(screen.getByRole("checkbox", { name: "选择待审第二题" }));
  await user.click(await screen.findByRole("button", { name: /批量通过审核/ }));
  await waitFor(() => expect(updates).toHaveLength(2));
  expect(updates[1]).toEqual({ path: "/api/teacher/courses/12/questions/q2", body: { status: "ready" } });
});

it("allows collapsing and reopening AI job panel while generation is running", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) {
      return json({
        jobs: [
          {
            id: "j-running",
            course_instance_id: 1,
            kind: "exercises_generate",
            scope_key: "chapter:17:exercises",
            status: "running",
            progress: { done: 3, total: 12, message: "正在按知识点配额生成单选题（3/12 批）…" },
            result: null,
            error: "",
            cancel_requested: false,
            started_at: "2026-11-26T00:00:00Z",
            finished_at: null,
            created_at: "2026-11-26T00:00:00Z",
            updated_at: "2026-11-26T00:00:05Z",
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

  // Header shows running badge without blocking the question bank by default
  const toggleBtn = await screen.findByRole("button", { name: /AI 出题任务（1 进行中）/ });
  expect(toggleBtn).toBeVisible();
  expect(screen.queryByText("AI 创作任务")).not.toBeInTheDocument();

  // Teacher can expand to inspect progress and collapse again while still running
  await user.click(toggleBtn);
  expect(await screen.findByText(/正在按知识点配额生成单选题/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "关闭" }));
  expect(screen.queryByText("AI 创作任务")).not.toBeInTheDocument();

  // Escape closes the task dialog and returns to the question bank
  await user.click(toggleBtn);
  expect(await screen.findByText("AI 创作任务")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByText("AI 创作任务")).not.toBeInTheDocument();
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

it("shows coding_type filter only when kind is python and resets it when switching back", async () => {
  const requests: URLSearchParams[] = [];
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/catalog")) return json({ chapters: [chapter] });
    if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
    if (url.pathname.endsWith("/questions")) {
      requests.push(url.searchParams);
      return json({ page: 1, total: 0, items: [] });
    }
    return json({});
  });

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  await waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(1));
  expect(screen.queryByRole("combobox", { name: "编程形式" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("combobox", { name: "题目类型" }));
  await user.click(await screen.findByRole("option", { name: "编程题" }));
  const codingTypeSelect = await screen.findByRole("combobox", { name: "编程形式" });
  expect(codingTypeSelect).toBeVisible();

  await user.click(codingTypeSelect);
  await user.click(await screen.findByRole("option", { name: "程序填空" }));
  await waitFor(() => expect(requests.at(-1)?.get("coding_type")).toBe("fill_code"));

  await user.click(screen.getByRole("combobox", { name: "题目类型" }));
  await user.click(await screen.findByRole("option", { name: "全部题型" }));
  expect(screen.queryByRole("combobox", { name: "编程形式" })).not.toBeInTheDocument();
  await waitFor(() => expect(requests.at(-1)?.has("coding_type")).toBe(false));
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
  await user.click(await screen.findByRole("button", { name: /Python 编程题（自动验题）/ }));

  await user.click(screen.getByRole("combobox", { name: "目标难度" }));
  await user.click(await screen.findByRole("option", { name: /难（高思维密度与综合逻辑）/ }));
  await user.click(screen.getByRole("combobox", { name: "教学用途" }));
  await user.click(await screen.findByRole("option", { name: "测验专用" }));
  await user.type(screen.getByLabelText("语法范围补充约束（可选）"), "仅限顺序结构");
  await user.click(screen.getByRole("button", { name: "表达式" }));

  await user.click(screen.getByRole("button", { name: /生成并自动验题/ }));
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

  history.replaceState({}, "", "/teacher/assessments?course=12&tab=bank");
  const user = userEvent.setup();
  render(<AssessmentsPage courseId={12} />);

  await user.click(screen.getByRole("tab", { name: "活动组卷" }));
  expect(location.search).toBe("?course=12&tab=assembly");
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
  await user.click(screen.getByRole("button", { name: "创建并发布活动" }));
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
  expect(await screen.findByRole("link", { name: "前往学习任务查看" })).toBeVisible();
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
          { id: 81, title: "表达式", section: "1.1", ready_total: 4, draft_total: 0, ready_by_slot: { single_choice: 4 }, draft_by_slot: {} },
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
        total_requested: 2,
        total_picked: 2,
        total_shortage: 0,
        total_draft_available: 0,
        global_error: "",
        knowledge_coverage: { covered: 1, total: 1 },
        slot_rows: [],
        goal_rows: [
          {
            knowledge_point_id: 81,
            title: "表达式",
            required_total: 2,
            by_kind: {},
            available_ready: 4,
            available_draft: 0,
            shortage: 0,
            by_kind_shortages: {},
            ready_by_kind: { single_choice: 4 },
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
  expect(screen.getByRole("button", { name: /^按知识点出题/ })).toHaveAttribute("aria-pressed", "true");

  await user.click(screen.getByRole("button", { name: "全选" }));
  await user.click(screen.getByRole("button", { name: /下一步：检测知识点配额/ }));
  expect(await screen.findByText("题库数量充足，可创建活动")).toBeVisible();
  expect(previewCalls[0]).toMatchObject({
    chapter_id: 17,
    category: "objective_practice",
    mode: "goals",
    goals: [{ knowledge_point_id: 81, total: 2, by_kind: {} }],
  });

  await user.click(screen.getByRole("button", { name: "创建并发布活动" }));
  await waitFor(() => expect(createdActivities).toHaveLength(1));
  expect(createdActivities[0]).toMatchObject({
    chapter_id: 17,
    title: "基础语法 客观题练习",
    kind: "practice",
    practice_kind: "objective",
    published: true,
    knowledge_point_ids: [81],
    practice_rules: { goals: [{ knowledge_point_id: 81, total: 2, by_kind: {} }] },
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
  expect(screen.getByRole("button", { name: "创建并发布活动" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "保存为草稿" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: /一键 AI 补齐客观题缺口/ }));
  await waitFor(() => expect(aiCalls).toHaveLength(1));
  expect(aiCalls[0]).toEqual({
    path: "/api/teacher/courses/12/course-studio/chapters/17/exercises/generate",
    body: { counts: { single: 2 }, difficulty: "balanced" },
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

  await user.click(screen.getByRole("button", { name: "前往智能题库审核草稿" }));
  await waitFor(() => expect(location.search).toContain("tab=bank"));
  expect(location.search).toContain("status=draft");
});
