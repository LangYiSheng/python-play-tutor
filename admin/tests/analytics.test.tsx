import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InsightsPage } from "@/features/analytics/insights-page";
import { TaskDetailsPage } from "@/features/analytics/details-page";
import { GradesPage } from "@/features/analytics/grades-page";
import { clearCourseInsightsCache, useCourseInsights } from "@/features/analytics/use-course-insights";
import { setToken } from "@/lib/api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setToken(null);
  clearCourseInsightsCache();
  window.history.replaceState(null, "", "/");
});

describe("learning analytics pages", () => {
  it("renders course insights KPIs, funnel, class comparison and hotspots", async () => {
    const onOpenClass = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          name: "Python小镇：计算工具与计算思维",
          teacher: "王老师",
          totals: { classrooms: 2, students: 100, chapters: 2, materials: 10, points: 20, questions: 30 },
          usage: { learning: 45, practice: 30, assessment: 20 },
          assistant: { learning: { sessions: 4, messages: 12 }, practice: { sessions: 3, messages: 9 } },
          active_students: 60,
          assistant_students: 5,
          completion: {
            required_completed: 90,
            required_total: 150,
            open_classroom_count: 2,
            by_stage: {
              reading: { completed: 40, total: 50 },
              objective: { completed: 30, total: 50 },
              programming: { completed: 0, total: 0 },
              assessment: { completed: 20, total: 50 },
            },
          },
          assessment_summary: {
            expected: 50,
            submitted: 22,
            graded: 20,
            grading: 2,
            attention: 0,
            average_score: 82.5,
            pass_count: 18,
          },
          assessment_averages: [
            {
              activity_id: "exam-1",
              title: "第一单元测验",
              chapter_id: 1,
              chapter_title: "第一章 初识计算",
              expected_students: 50,
              tested_students: 22,
              graded_students: 20,
              average_score: 84.5,
              pass_count: 18,
              pass_rate: 90,
            },
          ],
          chapters: [
            {
              id: 1,
              title: "第一章 初识计算",
              order_index: 1,
              open_classrooms: 2,
              target_students: 100,
              stages: {
                reading: { task_count: 1, completed: 40, total: 50 },
                objective: { task_count: 1, completed: 30, total: 50 },
                programming: { task_count: 0, completed: 0, total: 0 },
                assessment: { task_count: 1, completed: 20, total: 50 },
              },
            },
            {
              id: 2,
              title: "第二章 尚未开放章节",
              order_index: 2,
              open_classrooms: 0,
              target_students: 0,
              stages: {
                reading: { task_count: 1, completed: 0, total: 0 },
                objective: { task_count: 0, completed: 0, total: 0 },
                programming: { task_count: 0, completed: 0, total: 0 },
                assessment: { task_count: 0, completed: 0, total: 0 },
              },
            },
          ],
          classrooms: [
            {
              id: 11,
              name: "计科一班",
              status: "active",
              student_count: 50,
              active_students: 35,
              open_chapters: 1,
              total_chapters: 2,
              required_completed: 60,
              required_total: 75,
              assessment_submitted: 15,
              assessment_expected: 25,
              average_score: 86,
              assistant_messages: 14,
            },
            {
              id: 12,
              name: "计科二班",
              status: "active",
              student_count: 50,
              active_students: 25,
              open_chapters: 1,
              total_chapters: 2,
              required_completed: 30,
              required_total: 75,
              assessment_submitted: 7,
              assessment_expected: 25,
              average_score: 79,
              assistant_messages: 7,
            },
          ],
          difficult_questions: [
            {
              question_id: "q1",
              title: "二进制进位计算",
              kind: "single_choice",
              chapter_title: "第一章 初识计算",
              attempts: 40,
              learners: 25,
              failed_attempts: 18,
              accepted_learners: 15,
              appended_count: 6,
            },
          ],
          assistant_hotspots: [
            {
              key: "material:3",
              kind: "material",
              title: "计算机简史课件",
              chapter_title: "第一章 初识计算",
              learners: 4,
              sessions: 4,
              messages: 12,
            },
          ],
        }),
      ),
    );

    const onNavigate = vi.fn();
    const user = userEvent.setup();
    render(
      <InsightsPage
        courseId={1}
        onOpenClassAnalytics={onOpenClass}
        onNavigateAnalytics={onNavigate}
      />,
    );

    expect(await screen.findByText("82.5 分")).toBeVisible();
    expect(screen.getByText("各测验平均分对比")).toBeVisible();
    expect(screen.getByText("第一单元测验")).toBeVisible();
    expect(screen.getByText("84.5 分")).toBeVisible();
    expect(screen.getByText("及格 90%")).toBeVisible();
    expect(screen.getByText("章节推进总览")).toBeVisible();
    expect(screen.getAllByText("第一章 初识计算").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("第二章 尚未开放章节")).toBeNull();
    expect(screen.getByText("二进制进位计算")).toBeVisible();
    expect(screen.getByText("计算机简史课件")).toBeVisible();
    expect(screen.getByText("计科一班")).toBeVisible();

    await user.click(screen.getAllByRole("button", { name: /成绩册/ })[0]!);
    expect(onNavigate).toHaveBeenCalledWith("grades", 11);

    await user.click(screen.getAllByRole("button", { name: /^错题$/ })[0]!);
    expect(onNavigate).toHaveBeenCalledWith("mistakes", 11);

    await user.click(screen.getByRole("button", { name: /查看全部错题与薄弱点/ }));
    expect(onNavigate).toHaveBeenCalledWith("mistakes", undefined);

    await user.click(screen.getByRole("button", { name: "查看全部 AI 助教统计" }));
    expect(onNavigate).toHaveBeenCalledWith("assistant-stats", undefined);

    await user.click(screen.getByRole("button", { name: "查看活跃学生任务点明细" }));
    expect(onNavigate).toHaveBeenCalledWith("details", 11);

    await user.click(screen.getByRole("button", { name: /第一单元测验/ }));
    expect(onNavigate).toHaveBeenCalledWith("grades", 11);

    await user.click(screen.getByRole("button", { name: /二进制进位计算/ }));
    expect(onNavigate).toHaveBeenCalledWith("mistakes", undefined);
  });

  it("renders chapter stage progression chart in TaskDetailsPage and supports cross-class comparison tabs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/insights")) {
          return Response.json({
            name: "Python程序设计",
            teacher: "王老师",
            totals: { classrooms: 2, students: 60 },
            usage: {},
            assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
            classroom_chapters: [
              {
                classroom_id: 9,
                classroom_name: "计科一班",
                student_count: 30,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                chapter_order: 1,
                stages: {
                  reading: { task_count: 1, completed: 24, total: 30 },
                  objective: { task_count: 1, completed: 18, total: 30 },
                  programming: { task_count: 1, completed: 15, total: 30 },
                  assessment: { task_count: 1, completed: 12, total: 30 },
                },
              },
              {
                classroom_id: 10,
                classroom_name: "计科二班",
                student_count: 30,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                chapter_order: 1,
                stages: {
                  reading: { task_count: 1, completed: 27, total: 30 },
                  objective: { task_count: 1, completed: 21, total: 30 },
                  programming: { task_count: 1, completed: 12, total: 30 },
                  assessment: { task_count: 1, completed: 9, total: 30 },
                },
              },
            ],
          });
        }
        return Response.json({
          total_chapters: 1,
          open_chapters: 1,
          students: [{ id: 1, student_id: "20260001", name: "张同学", enrolled: true }],
          activities: [
            {
              id: "prac-1",
              title: "变量随堂练习",
              chapter: "第一章 变量",
              chapter_id: 1,
              chapter_order: 1,
              kind: "objective",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 0,
              results: { 1: { completed: true, accepted: 5, assigned: 5 } },
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage courseId={1} classroomId={9} classroomName="计科一班" />);

    expect(await screen.findByText("章节流程推进图表")).toBeVisible();
    expect(await screen.findByRole("tab", { name: "本班各章进度" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "全课各班对比" })).toBeVisible();
    expect(screen.getByText("80%")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: "全课各班对比" }));
    expect(await screen.findByText("第一章 变量 · 计科一班")).toBeVisible();
    expect(screen.getByText("第一章 变量 · 计科二班")).toBeVisible();
    expect(screen.getByText("当前班级")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "收起章节推进图表" }));
    expect(screen.queryByText("第一章 变量 · 计科二班")).not.toBeInTheDocument();
  });

  it("switches across overview, task list and student matrix tabs without duplicating overview cards and opens task sheet drawer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 2,
          open_chapters: 1,
          students: [
            { id: 1, student_id: "20260001", name: "张同学", enrolled: true },
            { id: 2, student_id: "20260002", name: "李同学", enrolled: true },
          ],
          activities: [
            {
              id: "prac-1",
              title: "变量随堂练习",
              chapter: "第一章",
              kind: "objective",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 1,
              results: {
                1: { completed: true, accepted: 5, assigned: 5 },
                2: { completed: false, accepted: 2, assigned: 6, appended: 1 },
              },
            },
          ],
        }),
      ),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage classroomId={9} />);

    // Defaults to 概览 tab with KPI cards, star supervision, and chapter chart only
    expect(await screen.findByText("过程星级与门槛督学")).toBeVisible();
    expect(screen.getByText("各章过程星级的门槛达标情况，点击人数查看名单。")).toBeVisible();
    expect(screen.queryByText(/必做未完成不会拦截学生/)).not.toBeInTheDocument();
    expect(screen.getByText("章节流程推进图表")).toBeVisible();
    expect(screen.queryByText("1 / 2 人完成（50%）")).not.toBeInTheDocument();

    // Switching to 任务列表 hides overview modules cleanly
    await user.click(screen.getByRole("tab", { name: /任务列表/ }));
    expect(await screen.findByText("1 / 2 人完成（50%）")).toBeVisible();
    expect(screen.queryByText("过程星级与门槛督学")).not.toBeInTheDocument();
    expect(screen.queryByText("章节流程推进图表")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /列设置/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: /查看学生/ }));
    expect(await screen.findByText("含错题补题 +1")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "关闭抽屉" }));
    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));
    expect(await screen.findByText("张同学")).toBeVisible();
    expect(screen.getByText("已通过 2 / 6 题")).toBeVisible();
    expect(screen.queryByText("过程星级与门槛督学")).not.toBeInTheDocument();
    expect(screen.queryByText("章节流程推进图表")).not.toBeInTheDocument();

    // Switching back to 概览 restores KPI cards and chart
    await user.click(screen.getByRole("tab", { name: /概览/ }));
    expect(await screen.findByText("章节流程推进图表")).toBeVisible();
  });

  it("computes exam distribution, sorts students by average and opens student sheet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/activity-report")) {
          return Response.json({
            students: [
              { id: 1, student_id: "20260001", name: "甲同学", enrolled: true },
              { id: 2, student_id: "20260002", name: "乙同学", enrolled: true },
              { id: 3, student_id: "20260003", name: "丙同学", enrolled: true },
            ],
            activities: [
              {
                id: "exam-1",
                title: "第一单元测验",
                chapter: "第一章",
                kind: "assessment",
                required: true,
                material_titles: {},
                opened: true,
                completed: 2,
                results: {
                  1: { completed: true, score: 50, assessment_status: "graded" },
                  2: { completed: true, score: 80, assessment_status: "graded" },
                  3: { completed: false, score: null, assessment_status: "grading" },
                },
              },
            ],
          });
        }
        return Response.json({
          student: { name: "乙同学", student_id: "20260002" },
          assessments: [
            { id: "a1", activity_id: "exam-1", activity_title: "第一单元测验", score: 90, max_score: 100, status: "graded" },
          ],
          chapters: [],
          participation: [],
          submissions: [
            {
              id: "s1",
              question_id: "q-uuid",
              question_title: "求列表偶数和",
              question_kind: "python",
              activity_title: "第一单元测验",
              mode: "submit",
              status: "accepted",
              answer: null,
              code: "print(sum(x for x in nums if x % 2 == 0))",
              feedback: {},
              created_at: "2026-11-27T02:00:00Z",
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    render(<GradesPage classroomId={9} classroomName="计科一班" />);

    expect((await screen.findAllByText("65 分")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: /导出成绩/ })).toBeVisible();

    screen.getByRole("combobox", { name: "成绩排序" }).focus();
    await user.keyboard("{ArrowDown}");
    await user.click(await screen.findByRole("option", { name: "按个人均分从高到低" }));
    const rows = screen.getAllByRole("row");
    expect(within(rows[1]).getByText(/乙同学/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: /乙同学 · 20260002/ }));
    expect(await screen.findByText("乙同学的学习记录")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "作答记录" }));
    expect(await screen.findByText("求列表偶数和")).toBeVisible();
  });

  it("exports grades as Excel and CSV from backend and displays archived indicator", async () => {
    const downloads: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-export");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/activity-report/export")) {
        return new Response("mock-binary", { status: 200 });
      }
      return Response.json({
        students: [{ id: 1, student_id: "20260001", name: "甲同学", enrolled: true }],
        activities: [
          {
            id: "exam-1",
            title: "第一单元测验",
            chapter: "第一章",
            kind: "assessment",
            required: true,
            material_titles: {},
            opened: true,
            completed: 1,
            results: { 1: { completed: true, score: 90, assessment_status: "graded" } },
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<GradesPage classroomId={9} classroomName="计科一班" archived />);

    expect(await screen.findByText("已归档班级")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("只读成绩数据");

    await user.click(screen.getByRole("button", { name: /导出成绩/ }));
    await user.click(await screen.findByRole("menuitem", { name: /导出 Excel 成绩表/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/teacher/classrooms/9/activity-report/export?kind=grades&fmt=xlsx",
        expect.anything(),
      ),
    );
    expect(downloads[0]).toMatch(/^成绩表-计科一班-已归档-\d{8}\.xlsx$/);

    await user.click(screen.getByRole("button", { name: /导出成绩/ }));
    await user.click(await screen.findByRole("menuitem", { name: /导出 CSV 成绩单/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/teacher/classrooms/9/activity-report/export?kind=grades&fmt=csv",
        expect.anything(),
      ),
    );
    expect(downloads[1]).toMatch(/^成绩单-计科一班-已归档-\d{8}\.csv$/);
  });

  it("exports task details as Excel, matrix CSV, and summary CSV and displays archived indicator", async () => {
    const downloads: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-details");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/activity-report/export")) {
        return new Response("mock-binary", { status: 200 });
      }
      return Response.json({
        total_chapters: 1,
        open_chapters: 1,
        students: [{ id: 1, student_id: "20260001", name: "张同学", enrolled: true }],
        activities: [
          {
            id: "prac-1",
            title: "变量随堂练习",
            chapter: "第一章",
            kind: "objective",
            required: true,
            material_titles: {},
            opened: true,
            completed: 1,
            in_progress: 0,
            results: { 1: { completed: true, accepted: 5, assigned: 5 } },
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<TaskDetailsPage classroomId={12} classroomName="软工二班" archived />);

    expect(await screen.findByText("已归档班级")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("只读任务点明细");

    await user.click(screen.getByRole("button", { name: /导出明细/ }));
    await user.click(await screen.findByRole("menuitem", { name: /导出 Excel 明细表/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/teacher/classrooms/12/activity-report/export?kind=details&fmt=xlsx",
        expect.anything(),
      ),
    );
    expect(downloads[0]).toMatch(/^任务点明细表-软工二班-已归档-\d{8}\.xlsx$/);

    await user.click(screen.getByRole("button", { name: /导出明细/ }));
    await user.click(await screen.findByRole("menuitem", { name: /导出学生矩阵/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/teacher/classrooms/12/activity-report/export?kind=details&fmt=csv&view=matrix",
        expect.anything(),
      ),
    );
    expect(downloads[1]).toMatch(/^学生任务矩阵-软工二班-已归档-\d{8}\.csv$/);

    await user.click(screen.getByRole("button", { name: /导出明细/ }));
    await user.click(await screen.findByRole("menuitem", { name: /导出任务汇总/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/teacher/classrooms/12/activity-report/export?kind=details&fmt=csv&view=summary",
        expect.anything(),
      ),
    );
    expect(downloads[2]).toMatch(/^任务点汇总-软工二班-已归档-\d{8}\.csv$/);
  });

  it("reloads both activity-report and insights on refresh and shows chart error with retry when insights fails", async () => {
    let insightsCalls = 0;
    let reportCalls = 0;
    let failInsights = true;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/insights")) {
          insightsCalls += 1;
          if (failInsights) {
            return Response.json({ detail: "章节图表聚合失败" }, { status: 500 });
          }
          return Response.json({
            name: "Python程序设计",
            teacher: "王老师",
            totals: { classrooms: 2, students: 60 },
            usage: {},
            assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
            classroom_chapters: [
              {
                classroom_id: 9,
                classroom_name: "计科一班",
                student_count: 30,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                chapter_order: 1,
                stages: {
                  reading: { task_count: 1, completed: 24, total: 30 },
                  objective: { task_count: 1, completed: 18, total: 30 },
                  programming: { task_count: 0, completed: 0, total: 0 },
                  assessment: { task_count: 0, completed: 0, total: 0 },
                },
              },
              {
                classroom_id: 10,
                classroom_name: "计科二班",
                student_count: 30,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                chapter_order: 1,
                stages: {
                  reading: { task_count: 1, completed: 27, total: 30 },
                  objective: { task_count: 1, completed: 21, total: 30 },
                  programming: { task_count: 0, completed: 0, total: 0 },
                  assessment: { task_count: 0, completed: 0, total: 0 },
                },
              },
            ],
          });
        }
        reportCalls += 1;
        return Response.json({
          total_chapters: 1,
          open_chapters: 1,
          students: [{ id: 1, student_id: "20260001", name: "张同学", enrolled: true }],
          activities: [
            {
              id: "prac-1",
              title: "变量随堂练习",
              chapter: "第一章 变量",
              chapter_id: 1,
              chapter_order: 1,
              kind: "objective",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 0,
              results: { 1: { completed: true, accepted: 5, assigned: 5 } },
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage courseId={1} classroomId={9} classroomName="计科一班" />);

    expect(await screen.findByText("图表加载失败")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("章节图表聚合失败");
    expect(screen.queryByRole("tab", { name: "全课各班对比" })).not.toBeInTheDocument();

    // Retry chart directly
    failInsights = false;
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("tab", { name: "全课各班对比" })).toBeVisible();

    const beforeReport = reportCalls;
    const beforeInsights = insightsCalls;
    await user.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() => {
      expect(reportCalls).toBe(beforeReport + 1);
      expect(insightsCalls).toBe(beforeInsights + 1);
    });
  });

  it("constructs only current-page 25 × 5 = 125 grade cells for a 30-student × 5-exam classroom while preserving full-class stats", async () => {
    const students = Array.from({ length: 30 }, (_, idx) => ({
      id: idx + 1,
      student_id: `2026${String(idx + 1).padStart(4, "0")}`,
      name: `学生${idx + 1}`,
      enrolled: true,
    }));

    const readsByStudent = new Map<number, number>();
    let totalResultReads = 0;
    const activities = Array.from({ length: 5 }, (_, examIdx) => {
      const rawResults: Record<number, { completed: boolean; score: number | null; assessment_status?: "graded" | "grading" }> = {};
      for (let s = 1; s <= 30; s += 1) {
        rawResults[s] =
          s % 10 === 0
            ? { completed: false, score: null, assessment_status: "grading" }
            : { completed: true, score: (s + examIdx * 3) % 101, assessment_status: "graded" };
      }
      const proxiedResults = new Proxy(rawResults, {
        get(target, prop, receiver) {
          const id = Number(prop);
          if (Number.isInteger(id) && id > 0) {
            totalResultReads += 1;
            readsByStudent.set(id, (readsByStudent.get(id) ?? 0) + 1);
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return {
        id: `exam-${examIdx + 1}`,
        title: `第${examIdx + 1}次测验`,
        chapter: `第 ${Math.floor(examIdx / 2) + 1} 章`,
        chapter_id: Math.floor(examIdx / 2) + 1,
        chapter_order: Math.floor(examIdx / 2) + 1,
        kind: "assessment",
        required: true,
        material_titles: {},
        opened: true,
        completed: 27,
        results: proxiedResults,
      };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          students,
          activities,
        }),
      }) as unknown as Response),
    );

    const user = userEvent.setup();
    const { container } = render(<GradesPage classroomId={9} classroomName="三十人测试班" />);

    expect(await screen.findByText("第 1–25 条，共 30 条")).toBeVisible();

    // DOM mounts 25 student rows and 25 × 5 = 125 grade cells
    const bodyRows = container.querySelectorAll("tbody tr");
    expect(bodyRows).toHaveLength(25);
    const mountedGradeCells = container.querySelectorAll("tbody td.px-3");
    expect(mountedGradeCells).toHaveLength(125);

    // Off-page students (26..30) were ONLY read during the 2 memoized stats passes (5 × 2 = 10 reads/student, 0 GradeCellContent constructed);
    // Page 1 students (1..25) had 1 extra read per exam for GradeCellContent = 25 × 5 = 125 GradeCellContent constructions!
    expect(readsByStudent.get(1)).toBe(15);
    expect(readsByStudent.get(26)).toBe(10);
    expect(readsByStudent.get(30)).toBe(10);
    const constructedCellsInitial = totalResultReads - 30 * 5 * 2;
    expect(constructedCellsInitial).toBe(125);

    // Flipping to page 2 reuses memoized stats (0 stats reads) and constructs ONLY 5 × 5 = 25 GradeCellContent cells!
    totalResultReads = 0;
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 26–30 条，共 30 条")).toBeVisible();
    expect(totalResultReads).toBe(25);
  });

  it("shares in-flight and 30s cached course insights across classrooms while clearing previous class rows and invalidating on token change", async () => {
    setToken("teacher-one");
    let insightsCalls = 0;
    let resolveFirstInsights!: (res: Response) => void;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/insights")) {
          insightsCalls += 1;
          const payload = {
            name: "Python程序设计",
            teacher: "王老师",
            totals: { classrooms: 2, students: 60 },
            usage: {},
            assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
            classroom_chapters: [
              {
                classroom_id: 9,
                classroom_name: "计科一班",
                student_count: 30,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                chapter_order: 1,
                stages: {
                  reading: { task_count: 1, completed: 24, total: 30 },
                  objective: { task_count: 0, completed: 0, total: 0 },
                  programming: { task_count: 0, completed: 0, total: 0 },
                  assessment: { task_count: 0, completed: 0, total: 0 },
                },
              },
              {
                classroom_id: 10,
                classroom_name: "计科二班",
                student_count: 30,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                chapter_order: 1,
                stages: {
                  reading: { task_count: 1, completed: 27, total: 30 },
                  objective: { task_count: 0, completed: 0, total: 0 },
                  programming: { task_count: 0, completed: 0, total: 0 },
                  assessment: { task_count: 0, completed: 0, total: 0 },
                },
              },
            ],
          };
          if (insightsCalls === 1) {
            return new Promise<Response>((resolve) => {
              resolveFirstInsights = resolve;
            });
          }
          return Response.json(payload);
        }

        const isRoom9 = url.includes("/classrooms/9/");
        return Response.json({
          total_chapters: 1,
          open_chapters: 1,
          students: [
            {
              id: isRoom9 ? 1 : 2,
              student_id: isRoom9 ? "20260001" : "20260002",
              name: isRoom9 ? "一班专属张同学" : "二班专属李同学",
              enrolled: true,
            },
          ],
          activities: [
            {
              id: isRoom9 ? "act-9" : "act-10",
              title: isRoom9 ? "一班专属必读讲义" : "二班专属必读讲义",
              chapter: "第一章 变量",
              chapter_id: 1,
              chapter_order: 1,
              kind: "reading",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 0,
              results: isRoom9 ? { 1: { completed: true } } : { 2: { completed: true } },
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    const view = render(
      <TaskDetailsPage key={9} courseId={77} classroomId={9} classroomName="计科一班" />,
    );
    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
    expect(await screen.findByText("一班专属必读讲义")).toBeVisible();
    expect(insightsCalls).toBe(1);

    // Switch to classroom 10 while first /insights request is STILL IN FLIGHT:
    // Classroom 9 rows must clear immediately, and in-flight /insights Promise is shared (still 1 call)
    view.rerender(
      <TaskDetailsPage key={10} courseId={77} classroomId={10} classroomName="计科二班" />,
    );
    expect(screen.queryByText("一班专属必读讲义")).toBeNull();
    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
    expect(await screen.findByText("二班专属必读讲义")).toBeVisible();
    expect(insightsCalls).toBe(1);

    await user.click(screen.getByRole("tab", { name: /概览/ }));
    await act(async () => {
      resolveFirstInsights(
        Response.json({
          name: "Python程序设计",
          teacher: "王老师",
          totals: { classrooms: 2, students: 60 },
          usage: {},
          assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
          classroom_chapters: [
            {
              classroom_id: 9,
              classroom_name: "计科一班",
              student_count: 30,
              chapter_id: 1,
              chapter_title: "第一章 变量",
              chapter_order: 1,
              stages: {
                reading: { task_count: 1, completed: 24, total: 30 },
                objective: { task_count: 0, completed: 0, total: 0 },
                programming: { task_count: 0, completed: 0, total: 0 },
                assessment: { task_count: 0, completed: 0, total: 0 },
              },
            },
            {
              classroom_id: 10,
              classroom_name: "计科二班",
              student_count: 30,
              chapter_id: 1,
              chapter_title: "第一章 变量",
              chapter_order: 1,
              stages: {
                reading: { task_count: 1, completed: 27, total: 30 },
                objective: { task_count: 0, completed: 0, total: 0 },
                programming: { task_count: 0, completed: 0, total: 0 },
                assessment: { task_count: 0, completed: 0, total: 0 },
              },
            },
          ],
        }),
      );
    });
    expect(await screen.findByRole("tab", { name: "全课各班对比" })).toBeVisible();

    // Switch back to classroom 9 within 30s soft TTL -> reuses cached insights (still 1 call!)
    view.rerender(
      <TaskDetailsPage key={9} courseId={77} classroomId={9} classroomName="计科一班" />,
    );
    expect(screen.queryByText("二班专属必读讲义")).toBeNull();
    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
    expect(await screen.findByText("一班专属必读讲义")).toBeVisible();
    expect(insightsCalls).toBe(1);

    // Changing teacher token invalidates identity scope and re-fetches /insights
    setToken("teacher-two");
    view.rerender(
      <TaskDetailsPage key={11} courseId={77} classroomId={10} classroomName="计科二班" />,
    );
    await waitFor(() => expect(insightsCalls).toBe(2));
  });

  it("does not abort consumer B or overwrite cache with stale response when consumer A calls reload() during shared insights load", async () => {
    setToken("shared-teacher");
    let callCount = 0;
    let firstSignal: AbortSignal | undefined;
    let resolveFirst!: (res: Response) => void;
    let resolveSecond!: (res: Response) => void;

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        callCount += 1;
        if (callCount === 1) {
          firstSignal = init?.signal ?? undefined;
          return new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveSecond = resolve;
        });
      }),
    );

    function InsightsConsumer({ id }: { id: string }) {
      const { data, error, loading, reload } = useCourseInsights(88);
      return (
        <div>
          <span>{`name-${id}:${data?.name ?? "none"}`}</span>
          <span>{`err-${id}:${error}`}</span>
          <span>{`load-${id}:${String(loading)}`}</span>
          <button type="button" onClick={reload}>{`reload-${id}`}</button>
        </div>
      );
    }

    const view = render(
      <div>
        <InsightsConsumer id="A" />
        <InsightsConsumer id="B" />
      </div>,
    );

    expect(callCount).toBe(1);
    expect(screen.getByText("load-A:true")).toBeInTheDocument();
    expect(screen.getByText("load-B:true")).toBeInTheDocument();

    // Consumer A forces reload while Consumer B is still awaiting shared request #1
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "reload-A" }));
    });
    expect(callCount).toBe(2);
    expect(firstSignal?.aborted).toBe(false);
    expect(screen.getByText("err-B:")).toBeInTheDocument();

    const makePayload = (name: string) => ({
      name,
      teacher: "王老师",
      totals: { classrooms: 1, students: 30 },
      usage: {},
      assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
      classroom_chapters: [],
    });

    // Stale request #1 finishes first -> MUST NOT overwrite entry #2 or surface stale data
    await act(async () => {
      resolveFirst(Response.json(makePayload("过期快照")));
      await Promise.resolve();
    });
    expect(screen.getByText("name-A:none")).toBeInTheDocument();
    expect(screen.getByText("name-B:none")).toBeInTheDocument();
    expect(screen.getByText("err-B:")).toBeInTheDocument();

    // Fresh request #2 resolves -> BOTH Consumer A and Consumer B receive latest data with zero AbortError
    await act(async () => {
      resolveSecond(Response.json(makePayload("最新洞察数据")));
      await Promise.resolve();
    });
    expect(await screen.findByText("name-A:最新洞察数据")).toBeInTheDocument();
    expect(screen.getByText("name-B:最新洞察数据")).toBeInTheDocument();
    expect(screen.getByText("err-A:")).toBeInTheDocument();
    expect(screen.getByText("err-B:")).toBeInTheDocument();

    // Subsequent consumer within 30s TTL reads "最新洞察数据" from cache without extra fetch
    view.unmount();
    render(<InsightsConsumer id="C" />);
    expect(screen.getByText("name-C:最新洞察数据")).toBeInTheDocument();
    expect(callCount).toBe(2);
  });

  it("ignores 401 session-expired side effect from a superseded course insights request", async () => {
    clearCourseInsightsCache();
    setToken("token-stale-401-guard");
    let expiredEvents = 0;
    const onExpired = () => {
      expiredEvents += 1;
    };
    window.addEventListener("session-expired", onExpired);
    let resolveFirst!: (res: Response) => void;
    let resolveSecond!: (res: Response) => void;
    let callCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        callCount += 1;
        return new Promise<Response>((resolve) => {
          if (callCount === 1) resolveFirst = resolve;
          else resolveSecond = resolve;
        });
      }),
    );

    function InsightsViewer({ id }: { id: string }) {
      const { data, reload } = useCourseInsights(88);
      return (
        <div>
          <span>{`${id}:${data?.name ?? "none"}`}</span>
          <button type="button" onClick={reload}>{`reload-${id}`}</button>
        </div>
      );
    }

    try {
      render(
        <div>
          <InsightsViewer id="A" />
          <InsightsViewer id="B" />
        </div>,
      );
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "reload-A" }));
      });
      await act(async () => {
        resolveSecond(
          Response.json({
            name: "有效课程",
            teacher: "王老师",
            totals: { classrooms: 1, students: 10 },
            usage: {},
            assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
            classroom_chapters: [],
          }),
        );
        await Promise.resolve();
      });
      expect(await screen.findByText("A:有效课程")).toBeInTheDocument();
      expect(screen.getByText("B:有效课程")).toBeInTheDocument();

      // Superseded request #1 resolves late with 401 -> must NOT clear session token or emit session-expired
      await act(async () => {
        resolveFirst(Response.json({ detail: "expired" }, { status: 401 }));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(expiredEvents).toBe(0);
      expect(sessionStorage.getItem("pythontopia-reborn-session")).toBe("token-stale-401-guard");
    } finally {
      window.removeEventListener("session-expired", onExpired);
    }
  });

  it("separates process star supervision (below threshold, skipped mainline, 0–3★) from Boss formal grades (reopened 待补答) and hides video references", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("grades=true")) {
          return Response.json({
            students: [
              { id: 1, student_id: "20260001", name: "甲同学", enrolled: true },
              { id: 2, student_id: "20260002", name: "乙同学", enrolled: true },
            ],
            activities: [
              {
                id: "boss-1",
                title: "第一章 Boss 考核",
                chapter: "第一章",
                chapter_id: 1,
                chapter_order: 1,
                kind: "assessment",
                required: true,
                material_titles: {},
                opened: true,
                completed: 1,
                results: {
                  1: { completed: true, score: 88, assessment_status: "graded" },
                  2: { completed: false, score: null, assessment_status: "reopened", pending_amendment_count: 1 },
                },
              },
            ],
          });
        }
        return Response.json({
          total_chapters: 1,
          open_chapters: 1,
          students: [
            { id: 1, student_id: "20260001", name: "达标跳主线生", enrolled: true },
            { id: 2, student_id: "20260002", name: "未达门槛生", enrolled: true },
          ],
          activities: [
            {
              id: "reading:1:10",
              title: "第一章主课件",
              chapter: "第一章",
              chapter_id: 1,
              chapter_order: 1,
              kind: "reading",
              material_kind: "pdf",
              task_role: "required",
              chapter_threshold_stars: 2,
              material_titles: { 10: "第一章主课件" },
              opened: true,
              completed: 0,
              in_progress: 0,
              results: {},
            },
            {
              id: "reading:1:99",
              title: "参考视频资料",
              chapter: "第一章",
              chapter_id: 1,
              chapter_order: 1,
              kind: "reading",
              material_kind: "video",
              task_role: "reference",
              material_titles: { 99: "参考视频资料" },
              opened: true,
              completed: 0,
              in_progress: 0,
              results: {},
            },
            {
              id: "opt-prac-1",
              title: "选做加星练习",
              chapter: "第一章",
              chapter_id: 1,
              chapter_order: 1,
              kind: "objective",
              task_role: "optional",
              required: false,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 1,
              results: {
                1: { completed: true, stars: 3, max_stars: 3 },
                2: { completed: true, stars: 1, max_stars: 3 },
              },
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    const { unmount } = render(<TaskDetailsPage classroomId={9} />);

    expect(await screen.findByText("过程星级与门槛督学")).toBeVisible();
    expect(screen.getByText("各章过程星级的门槛达标情况，点击人数查看名单。")).toBeVisible();
    expect(screen.queryByText("参考视频资料")).not.toBeInTheDocument();
    expect(screen.getByText("2/3★")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /查看跳过主线名单（1 人）/ }));
    expect(await screen.findByText("达标跳主线生")).toBeVisible();
    expect(screen.queryByText("未达门槛生")).not.toBeInTheDocument();
    expect(screen.queryByText("过程星级与门槛督学")).not.toBeInTheDocument();
    expect(screen.getByText("★★★")).toBeVisible();
    expect(screen.getByText("跳过必做 1")).toBeVisible();
    await user.type(screen.getByPlaceholderText("搜索学号或姓名"), "无匹配姓名");

    await user.click(screen.getByRole("tab", { name: /概览/ }));
    await user.click(await screen.findByRole("button", { name: /查看未达门槛名单（1 人）/ }));
    expect(await screen.findByText("未达门槛生")).toBeVisible();
    expect(screen.getByPlaceholderText("搜索学号或姓名")).toHaveValue("");
    expect(screen.queryByText("达标跳主线生")).not.toBeInTheDocument();
    expect(screen.getByText("★☆☆")).toBeVisible();
    unmount();

    render(<GradesPage classroomId={9} classroomName="计科一班" />);
    expect(await screen.findByText("待补答 (1)")).toBeVisible();
    expect(screen.getByText(/待补答 1 份/)).toBeVisible();
    // Reopened paper is NOT averaged as 0 into 88
    expect(screen.getAllByText("88 分").length).toBeGreaterThanOrEqual(1);
  });

  it("supports per-chapter star drilldown into the matrix and defaults attention filter on >8 chapters", async () => {
    const chapters = Array.from({ length: 9 }, (_, i) => ({
      chapter_id: i + 1,
      chapter: `第${i + 1}章 主题${i + 1}`,
      chapter_order: i + 1,
    }));

    const activities = chapters.map((ch) => ({
      id: `req-${ch.chapter_id}`,
      title: `任务${ch.chapter_id}`,
      chapter: ch.chapter,
      chapter_id: ch.chapter_id,
      chapter_order: ch.chapter_order,
      kind: "objective",
      task_role: ch.chapter_id === 9 ? "optional" : "required",
      required: ch.chapter_id !== 9,
      chapter_threshold_stars: ch.chapter_id === 8 ? 0 : ch.chapter_id === 9 ? 0 : 2,
      material_titles: {},
      opened: true,
      completed: ch.chapter_id <= 2 ? 1 : 2,
      in_progress: ch.chapter_id <= 2 ? 1 : 0,
      results:
        ch.chapter_id === 1
          ? {
              1: { completed: true, stars: 1, max_stars: 3 },
              2: { completed: true, stars: 3, max_stars: 3 },
            }
          : ch.chapter_id === 2
            ? {
                1: { completed: true, stars: 3, max_stars: 3 },
                2: { completed: true, stars: 1, max_stars: 3 },
              }
            : {
                1: { completed: true, stars: 3, max_stars: 3 },
                2: { completed: true, stars: 3, max_stars: 3 },
              },
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 9,
          open_chapters: 9,
          students: [
            { id: 1, student_id: "20260001", name: "一章卡住生", enrolled: true },
            { id: 2, student_id: "20260002", name: "二章卡住生", enrolled: true },
          ],
          activities,
        }),
      ),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage classroomId={19} />);

    // >8 chapters defaults 只看需关注 to on, showing only chapters 1 and 2 + revealing link for 7 cleared chapters
    const toggle = await screen.findByRole("button", { name: "只看需关注（2）" });
    const starCard = screen.getByLabelText("过程星级与门槛督学");
    expect(starCard.className).toContain("max-w-5xl");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(within(starCard).getByText("主题1")).toBeVisible();
    expect(within(starCard).getByText("主题2")).toBeVisible();
    expect(within(starCard).queryByText("主题8")).not.toBeInTheDocument();

    await user.click(within(starCard).getByRole("button", { name: "另有 7 章全部达标" }));
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(within(starCard).getByText("主题8")).toBeVisible();
    expect(within(starCard).getByText("无门槛")).toBeVisible();
    expect(within(starCard).getByText("无必做")).toBeVisible();

    // Clicking chapter 2 below-threshold count drills into matrix scoped ONLY to chapter 2
    await user.click(within(starCard).getByRole("button", { name: "查看第2章未达门槛的 1 名学生" }));
    expect(await screen.findByText("二章卡住生")).toBeVisible();
    expect(screen.queryByText("一章卡住生")).not.toBeInTheDocument();
    expect(screen.getByText("限第 2 章")).toBeVisible();

    expect(screen.getByLabelText("筛选章节")).toHaveAttribute("title", chapters[1]!.chapter);

    // Clearing the chapter scope chip broadens back to all below-threshold students
    await user.click(screen.getByRole("button", { name: "取消章节限定" }));
    expect(await screen.findByText("一章卡住生")).toBeVisible();
    expect(screen.getByText("二章卡住生")).toBeVisible();
    expect(screen.queryByText("限第 2 章")).not.toBeInTheDocument();
    expect(screen.getByLabelText("筛选章节")).toHaveAttribute("title", "全部章节");
  });

  it("strips duplicate chapter number prefixes in ChapterStarsSupervisionCard and supports initialDrill into matrix", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 1,
          open_chapters: 1,
          students: [
            { id: 1, student_id: "20260001", name: "甲同学", enrolled: true },
            { id: 2, student_id: "20260002", name: "乙同学", enrolled: true },
          ],
          activities: [
            {
              id: "req-dup",
              title: "变量课件",
              chapter: "第 1 章 第一章：计算工具与计算思维",
              chapter_id: 1,
              chapter_order: 1,
              kind: "reading",
              task_role: "required",
              required: true,
              chapter_threshold_stars: 2,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 0,
              results: {
                1: { completed: true, stars: 3, max_stars: 3 },
              },
            },
          ],
        }),
      ),
    );

    const { rerender } = render(<TaskDetailsPage classroomId={21} />);
    const starCard = await screen.findByLabelText("过程星级与门槛督学");
    expect(within(starCard).getByText("计算工具与计算思维")).toBeVisible();
    expect(starCard.textContent).not.toContain("第 1 章 第一章");

    const onConsume = vi.fn();
    rerender(
      <TaskDetailsPage
        classroomId={21}
        initialDrill={{ view: "matrix", studentScope: "lagging", query: "20260002" }}
        onConsumeInitialDrill={onConsume}
      />,
    );
    expect(await screen.findByText("乙同学")).toBeVisible();
    expect(screen.queryByText("甲同学")).not.toBeInTheDocument();
    expect(onConsume).toHaveBeenCalledTimes(1);
  });

  it("aligns GradesPage expected denominator to opened chapters only and marks unopened exams as 未开放", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          students: [
            { id: 1, student_id: "20260001", name: "甲同学", enrolled: true },
            { id: 2, student_id: "20260002", name: "乙同学", enrolled: true },
          ],
          activities: [
            {
              id: "exam-1",
              title: "第一章测验",
              chapter: "第一章",
              chapter_id: 1,
              chapter_order: 1,
              kind: "assessment",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              results: {
                1: { completed: true, score: 92, assessment_status: "graded" },
              },
            },
            {
              id: "exam-2",
              title: "第二章测验",
              chapter: "第二章",
              chapter_id: 2,
              chapter_order: 2,
              kind: "assessment",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              results: {
                1: { completed: true, score: 88, assessment_status: "graded" },
              },
            },
            {
              id: "exam-4",
              title: "第四章未开放测验",
              chapter: "第四章",
              chapter_id: 4,
              chapter_order: 4,
              kind: "assessment",
              required: true,
              material_titles: {},
              opened: false,
              completed: 0,
              results: {},
            },
          ],
        }),
      ),
    );

    const user = userEvent.setup();
    render(<GradesPage classroomId={9} classroomName="计科一班" />);

    // Defaults to 已开放章节: only 2 open exams × 2 students = 4 expected pairs, unopened column hidden
    expect(await screen.findByText("2 / 4 份已交")).toBeVisible();
    expect(screen.getByText("另 1 场未开放不计应交")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "章节开放状态" })).toHaveTextContent("已开放章节");
    expect(screen.getByRole("combobox", { name: "在班状态" })).toHaveTextContent("全部在班状态");
    expect(screen.queryByText("第四章未开放测验")).not.toBeInTheDocument();
    expect(screen.getByText("2 / 2")).toBeVisible();
    expect(screen.getByText("0 / 2")).toBeVisible();

    // Switching to 全部开放状态 reveals exam-4 with 未开放 badges, while denominator stays 2 (never 3)!
    await user.click(screen.getByRole("combobox", { name: "章节开放状态" }));
    await user.click(await screen.findByRole("option", { name: "全部开放状态" }));
    expect(await screen.findByText("第四章未开放测验")).toBeVisible();
    expect(screen.getAllByText("未开放")).toHaveLength(2);
    expect(screen.getByText("2 / 4 份已交")).toBeVisible();
    expect(screen.getByText("2 / 2")).toBeVisible();
    expect(screen.getByText("0 / 2")).toBeVisible();

    // Filtering 有未交测验 only shows 乙同学, NEVER 甲同学 (whose only unsubmitted exam is unopened!)
    await user.click(screen.getByRole("combobox", { name: "成绩状态筛选" }));
    await user.click(await screen.findByRole("option", { name: "有未交测验" }));
    expect(screen.queryByText(/甲同学/)).not.toBeInTheDocument();
    expect(screen.getByText(/乙同学/)).toBeVisible();
  });

  it("polishes TaskDetailsPage labels/alignment/amber threshold bar and StudentRecordSheet fallback tab, rose error badge, and clean 0 / 3★", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/students/2")) {
          return Response.json({
            student: { id: 2, name: "未达门槛生", student_id: "20260002" },
            assessments: [],
            participation: [],
            submissions: [],
            chapters: [
              {
                id: 1,
                title: "第一章 变量",
                completed: false,
                earned_stars: 0,
                threshold_stars: 2,
                boss_unlocked: false,
                tasks: [
                  {
                    id: "t-zero",
                    title: "基础阅读",
                    kind: "reading",
                    required: true,
                    completed: false,
                    locked: false,
                    stars: 0,
                    max_stars: 3,
                    current: 0,
                    total: 3,
                    unit: "页",
                  },
                ],
              },
            ],
          });
        }
        if (url.includes("/students/1")) {
          return Response.json({
            student: { id: 1, name: "已提交生", student_id: "20260001" },
            assessments: [],
            participation: [],
            chapters: [],
            submissions: [
              {
                id: "sub-wrong",
                question_id: "q-1",
                question_title: "变量赋值题",
                question_kind: "single_choice",
                mode: "submit",
                status: "wrong_answer",
                answer: "B",
                code: null,
                feedback: {},
                created_at: "2026-12-01T08:00:00Z",
              },
            ],
          });
        }
        return Response.json({
          total_chapters: 1,
          open_chapters: 1,
          students: [
            { id: 1, student_id: "20260001", name: "已提交生", enrolled: true },
            { id: 2, student_id: "20260002", name: "未达门槛生", enrolled: true },
          ],
          activities: [
            {
              id: "req-long",
              title: "第一章非常长的多线程与变量作用域基础综合练习任务标题",
              chapter: "第一章 变量",
              chapter_id: 1,
              chapter_order: 1,
              kind: "objective",
              task_role: "required",
              required: true,
              chapter_threshold_stars: 2,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 0,
              results: {
                1: { completed: true, stars: 3, max_stars: 3 },
                2: { completed: false, stars: 1, max_stars: 3 },
              },
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage classroomId={9} />);

    // Task list: 全部要求 (never 全部角色) & left-aligned multi-line task button
    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
    expect(screen.getByRole("combobox", { name: "任务要求" })).toHaveTextContent("全部要求");
    expect(screen.queryByText("全部角色")).not.toBeInTheDocument();
    const taskBtn = screen.getByRole("button", { name: /第一章非常长的多线程/ });
    expect(taskBtn.className).toContain("text-left");
    expect(taskBtn.className).toContain("w-full");

    // Task drawer uses sticky layout and focuses top-right close button
    await user.click(taskBtn);
    const taskSheet = await screen.findByRole("dialog");
    expect(taskSheet.className).toContain("overflow-hidden");
    const taskCloseBtn = within(taskSheet).getByRole("button", { name: "关闭抽屉" });
    await waitFor(() => expect(document.activeElement).toBe(taskCloseBtn));
    await user.click(taskCloseBtn);

    // Student matrix: 未达门槛 row progress indicator uses amber, met-threshold row uses chart-4 green
    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));
    const rows = await screen.findAllByRole("row");
    const metIndicator = rows[1]!.querySelector('[data-slot="progress-indicator"]') as HTMLElement;
    const belowIndicator = rows[2]!.querySelector('[data-slot="progress-indicator"]') as HTMLElement;
    expect(metIndicator.className).toContain("bg-(--chart-4)");
    expect(belowIndicator.className).toContain("bg-amber-500/80");
    expect(belowIndicator.className).not.toContain("bg-(--chart-4)");

    // Open 未达门槛生 (0 submissions, 1 chapter) -> auto-selects 章节任务 tab and renders clean 0 / 3★
    await user.click(screen.getByRole("button", { name: /未达门槛生.*20260002/ }));
    const recordSheet = await screen.findByRole("dialog");
    expect(recordSheet.className).toContain("overflow-hidden");
    const recordCloseBtn = within(recordSheet).getByRole("button", { name: "关闭抽屉" });
    await waitFor(() => expect(document.activeElement).toBe(recordCloseBtn));
    expect(await within(recordSheet).findByText("基础阅读")).toBeVisible();
    expect(within(recordSheet).getByRole("tab", { name: /章节任务/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(recordSheet).getByText("0 / 3★")).toBeVisible();
    expect(recordSheet.textContent).not.toContain("0★（0/3★）");
    await user.click(recordCloseBtn);

    // Open 已提交生 -> 解答错误 badge uses soft rose semantic classes
    await user.click(screen.getByRole("button", { name: /已提交生.*20260001/ }));
    const subSheet = await screen.findByRole("dialog");
    const wrongBadge = await within(subSheet).findByText("解答错误");
    expect(wrongBadge.className).toContain("rose");
  });

  it("prioritizes 未发布 and 章节未开放 teaching states in task list, matrix, and drawer without counting 未开始, and adds contextual aria-label on matrix cells", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 4,
          open_chapters: 1,
          students: [
            { id: 1, student_id: "20260001", name: "张同学", enrolled: true },
            { id: 2, student_id: "20260002", name: "李同学", enrolled: true },
          ],
          activities: [
            {
              id: "ch1-prac",
              title: "第一章变量练习",
              chapter: "第一章 变量",
              chapter_id: 1,
              chapter_order: 1,
              kind: "objective",
              task_role: "required",
              required: true,
              chapter_threshold_stars: 2,
              material_titles: {},
              published: true,
              opened: true,
              completed: 1,
              in_progress: 0,
              results: {
                1: { completed: true, stars: 3, max_stars: 3 },
              },
            },
            {
              id: "ch4-draft-prac",
              title: "第四章草稿练习",
              chapter: "第四章 函数",
              chapter_id: 4,
              chapter_order: 4,
              kind: "objective",
              task_role: "required",
              required: true,
              material_titles: {},
              published: false,
              opened: false,
              completed: 0,
              in_progress: 0,
              results: {},
            },
            {
              id: "ch4-exam",
              title: "第四章单元测验",
              chapter: "第四章 函数",
              chapter_id: 4,
              chapter_order: 4,
              kind: "assessment",
              task_role: "boss",
              required: true,
              material_titles: {},
              published: true,
              opened: false,
              completed: 0,
              in_progress: 0,
              results: {},
            },
            {
              id: "reading:4:40",
              title: "第四章函数讲义",
              chapter: "第四章 函数",
              chapter_id: 4,
              chapter_order: 4,
              kind: "reading",
              material_kind: "pdf",
              task_role: "required",
              required: true,
              material_titles: { 40: "第四章函数讲义" },
              opened: false,
              completed: 0,
              in_progress: 0,
              results: {},
            },
          ],
        }),
      ),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage classroomId={9} />);

    // Switch to 任务列表
    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));

    const rows = screen.getAllByRole("row");
    // Row 1: open task still shows normal completion and 未开始 1
    expect(within(rows[1]!).getByText("已开放")).toBeVisible();
    expect(within(rows[1]!).getByText("1 / 2 人完成（50%）")).toBeVisible();
    expect(within(rows[1]!).getByText(/未开始 1/)).toBeVisible();

    // Row 2: draft practice shows neutral dashed 未发布 badge & 未发布 · 学生暂不可见 (never 0/2 or 未开始)
    const draftBadge = within(rows[2]!).getByText("未发布");
    expect(draftBadge).toBeVisible();
    expect(draftBadge).toHaveAttribute("data-variant", "outline");
    expect(draftBadge.className).toContain("border-dashed");
    expect(draftBadge.className).not.toMatch(/bg-destructive|text-destructive|amber|red|rose|orange/);
    expect(within(rows[2]!).getByText("未发布 · 学生暂不可见")).toBeVisible();
    expect(rows[2]!.textContent).not.toContain("0 / 2");
    expect(rows[2]!.textContent).not.toContain("未开始");

    // Row 3: published assessment in unopened chapter shows 章节未开放 & 章节未开放 · 学生暂不可见
    const closedExamBadge = within(rows[3]!).getByText("章节未开放");
    expect(closedExamBadge).toBeVisible();
    expect(closedExamBadge).toHaveAttribute("data-variant", "secondary");
    expect(closedExamBadge.className).not.toMatch(/bg-destructive|text-destructive|amber|red|rose|orange/);
    expect(within(rows[3]!).getByText("章节未开放 · 学生暂不可见")).toBeVisible();
    expect(rows[3]!.textContent).not.toContain("0 / 2");
    expect(rows[3]!.textContent).not.toContain("未开始");

    // Row 4: reading material in unopened chapter shows 章节未开放 & 章节未开放 · 学生暂不可见
    expect(within(rows[4]!).getByText("章节未开放")).toBeVisible();
    expect(within(rows[4]!).getByText("章节未开放 · 学生暂不可见")).toBeVisible();
    expect(rows[4]!.textContent).not.toContain("未开始");

    // Filter by 教学状态 -> 未发布 shows only draft practice
    await user.click(screen.getByRole("combobox", { name: "教学状态" }));
    await user.click(await screen.findByRole("option", { name: "未发布" }));
    expect(screen.getByText("第四章草稿练习")).toBeVisible();
    expect(screen.queryByText("第一章变量练习")).not.toBeInTheDocument();
    expect(screen.queryByText("第四章单元测验")).not.toBeInTheDocument();

    // Open task drawer on draft practice -> shows 未发布 · 学生暂不可见 & 未完成 (0), never 未开始
    await user.click(screen.getByRole("button", { name: /查看学生/ }));
    const draftSheet = await screen.findByRole("dialog");
    expect(within(draftSheet).getByText(/未发布 · 学生暂不可见/)).toBeVisible();
    expect(within(draftSheet).getByRole("tab", { name: "未完成 (0)" })).toBeVisible();
    expect(within(draftSheet).getAllByText("学生暂不可见")).toHaveLength(2);
    expect(draftSheet.textContent).not.toContain("未开始");
    await user.click(within(draftSheet).getByRole("button", { name: "关闭抽屉" }));

    // Switch to 学生矩阵 (view tab switch resets filters)
    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));

    // Matrix cell buttons have contextual aria-label: `${student.name} · ${task.title} · ${statusLabel}`
    expect(
      await screen.findByRole("button", { name: "张同学 · 第一章变量练习 · 3/3★" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "李同学 · 第一章变量练习 · 未开始" }),
    ).toBeVisible();

    const draftCellBtn = screen.getByRole("button", {
      name: "张同学 · 第四章草稿练习 · 未发布",
    });
    expect(draftCellBtn).toBeVisible();
    expect(within(draftCellBtn).getByText("未发布").className).toContain("border-dashed");
    expect(
      screen.getByRole("button", { name: "李同学 · 第四章草稿练习 · 未发布" }),
    ).toBeVisible();

    const closedExamCellBtn = screen.getByRole("button", {
      name: "张同学 · 第四章单元测验 · 章节未开放",
    });
    expect(closedExamCellBtn).toBeVisible();
    expect(within(closedExamCellBtn).getByText("章节未开放")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "张同学 · 第四章函数讲义 · 章节未开放" }),
    ).toBeVisible();

    // Filtering lagging students ("仅看有未完成必做") excludes 张同学 because draft & unopened chapter tasks don't count!
    await user.click(screen.getByRole("combobox", { name: "学生督学筛选" }));
    await user.click(await screen.findByRole("option", { name: "仅看有未完成必做" }));
    expect(screen.queryByRole("button", { name: /张同学.*20260001/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /李同学.*20260002/ })).toBeVisible();
  });

  it("reports 0 未开始 and 0 进行中 on overview when no tasks are open yet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 1,
          open_chapters: 0,
          students: [{ id: 1, student_id: "20260001", name: "张同学", enrolled: true }],
          activities: [
            {
              id: "ch1-draft",
              title: "第一章草稿练习",
              chapter: "第一章",
              chapter_id: 1,
              chapter_order: 1,
              kind: "objective",
              task_role: "required",
              required: true,
              material_titles: {},
              published: false,
              opened: false,
              completed: 0,
              in_progress: 0,
              results: {},
            },
          ],
        }),
      ),
    );

    render(<TaskDetailsPage classroomId={9} />);
    expect(await screen.findByText("0 人全通")).toBeVisible();
    expect(screen.getByText("进行中 0 · 未开始 0")).toBeVisible();
  });

  it("remounts ManagementTable when switching from task list to student matrix (no sticky right last column) and keeps compact min-w-[140px] chapter cells", async () => {
    const activities = Array.from({ length: 5 }, (_, idx) => ({
      id: `act-${idx + 1}`,
      title: `任务点 ${idx + 1}`,
      chapter:
        idx === 0
          ? "第一章 计算工具与计算思维基础概论"
          : `第 ${idx + 1} 章 主题 ${idx + 1}`,
      chapter_id: idx + 1,
      chapter_order: idx + 1,
      kind: idx % 2 === 0 ? "reading" : "objective",
      task_role: "required" as const,
      required: true,
      chapter_threshold_stars: 2,
      material_titles: {},
      published: true,
      opened: true,
      completed: 1,
      in_progress: 0,
      results: {
        1: { completed: true, stars: 3, max_stars: 3 },
      },
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 5,
          open_chapters: 5,
          students: [{ id: 1, student_id: "20260001", name: "张同学", enrolled: true }],
          activities,
        }),
      ),
    );

    const user = userEvent.setup();
    const { container } = render(<TaskDetailsPage classroomId={9} />);

    // 1. Open 任务列表: verify min-w-[140px] chapter column, compact badge, line-clamp-2 topic & full title
    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
    const listTable = await screen.findByRole("table");
    const chapterHeader = within(listTable).getByRole("columnheader", { name: "章节" });
    expect(chapterHeader.className).toContain("min-w-[140px]");

    const listRows = within(listTable).getAllByRole("row");
    const firstChapterCell = listRows[1]!.querySelector("td") as HTMLElement;
    expect(firstChapterCell.className).toContain("min-w-[140px]");
    expect(within(firstChapterCell).getByText("第 1 章")).toBeVisible();
    const clampedTopic = within(firstChapterCell).getByText("计算工具与计算思维基础概论");
    expect(clampedTopic.className).toContain("line-clamp-2");
    expect(clampedTopic.closest("[title]")).toHaveAttribute(
      "title",
      "第一章 计算工具与计算思维基础概论",
    );

    // Last column in 任务列表 is sticky right ("操作")
    const listLastHead = listTable.querySelector("thead th:last-child") as HTMLElement;
    expect(listLastHead.style.position).toBe("sticky");
    expect(listLastHead.style.right).toBe("0px");
    expect(listLastHead.className).toContain("fixed-cell");
    expect(listLastHead.className).toContain("action-cell");

    // 2. Switch directly to 学生矩阵: ManagementTable must remount with right=0 so last column is NOT sticky right
    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));
    const matrixTable = await screen.findByRole("table");
    const matrixLastHead = matrixTable.querySelector("thead th:last-child") as HTMLElement;
    const matrixLastBodyCell = matrixTable.querySelector("tbody tr td:last-child") as HTMLElement;
    expect(matrixLastHead.style.position).not.toBe("sticky");
    expect(matrixLastHead.style.right).toBe("");
    expect(matrixLastHead.className).not.toContain("fixed-cell");
    expect(matrixLastHead.className).not.toContain("action-cell");
    expect(matrixLastBodyCell.style.position).not.toBe("sticky");
    expect(matrixLastBodyCell.style.right).toBe("");
    expect(matrixLastBodyCell.className).not.toContain("fixed-cell");
    expect(container.querySelectorAll("td.right-edge, th.right-edge")).toHaveLength(0);
  });

  it("renders a dashed structural divider separating 未交 from <60 in GradesPage score distribution", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          students: [
            { id: 1, student_id: "20260001", name: "甲同学", enrolled: true },
            { id: 2, student_id: "20260002", name: "乙同学", enrolled: true },
            { id: 3, student_id: "20260003", name: "丙同学", enrolled: true },
          ],
          activities: [
            {
              id: "exam-1",
              title: "第一单元测验",
              chapter: "第一章",
              kind: "assessment",
              required: true,
              material_titles: {},
              opened: true,
              completed: 2,
              results: {
                1: { completed: true, score: 52, assessment_status: "graded" },
                2: { completed: true, score: 91, assessment_status: "graded" },
              },
            },
          ],
        }),
      ),
    );

    render(<GradesPage classroomId={9} classroomName="计科一班" />);
    const distList = await screen.findByRole("list", { name: "成绩分数段分布" });
    const divider = distList.querySelector('[data-slot="distribution-divider"]') as HTMLElement;
    expect(divider).not.toBeNull();
    expect(divider.className).toContain("border-dashed");

    const missingBin = within(distList).getByRole("listitem", { name: "未交：1 人" });
    const failBin = within(distList).getByRole("listitem", { name: "<60：1 人" });
    expect(
      missingBin.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      divider.compareDocumentPosition(failBin) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("未参与")).toBeInTheDocument();
    expect(screen.getByText("已判分数段")).toBeInTheDocument();
  });

  it("separates 未交, 待出分, and graded 0-score (<60) across both personal-average and single-exam modes with aligned tooltips, KPIs, and table rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          students: [
            { id: 1, student_id: "20260001", name: "学生A未交", enrolled: true },
            { id: 2, student_id: "20260002", name: "学生B待判", enrolled: true },
            { id: 3, student_id: "20260003", name: "学生C零分", enrolled: true },
          ],
          activities: [
            {
              id: "exam-1",
              title: "第一章测验",
              chapter: "第一章",
              chapter_id: 1,
              chapter_order: 1,
              kind: "assessment",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              results: {
                2: { completed: false, score: null, assessment_status: "grading" },
                3: { completed: true, score: 0, assessment_status: "graded" },
              },
            },
            {
              id: "exam-2",
              title: "第二章测验",
              chapter: "第二章",
              chapter_id: 2,
              chapter_order: 2,
              kind: "assessment",
              required: true,
              material_titles: {},
              opened: true,
              completed: 0,
              results: {
                1: { completed: false, score: null, assessment_status: "draft" },
              },
            },
          ],
        }),
      ),
    );

    const user = userEvent.setup();
    render(<GradesPage classroomId={9} classroomName="计科一班" />);

    // 1. Personal-average mode ("全部测验（个人均分）"): KPIs, bins, divider, tooltips, and student rows align
    expect(await screen.findByText("2 / 6 份已交")).toBeVisible();
    expect(screen.getByText("共 1 人已有有效成绩")).toBeVisible();
    expect(screen.getByText("待判定 1 份")).toBeVisible();

    const distList = screen.getByRole("list", { name: "成绩分数段分布" });
    const missingBin = within(distList).getByRole("listitem", { name: "未交：1 人" });
    const pendingBin = within(distList).getByRole("listitem", { name: "待出分：1 人" });
    const failBin = within(distList).getByRole("listitem", { name: "<60：1 人" });
    const divider = distList.querySelector('[data-slot="distribution-divider"]') as HTMLElement;
    expect(divider).not.toBeNull();
    expect(
      missingBin.compareDocumentPosition(pendingBin) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      pendingBin.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      divider.compareDocumentPosition(failBin) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("未出分")).toBeInTheDocument();
    expect(screen.getByText("已判分数段")).toBeInTheDocument();

    // Hover/focus tooltips match exact counts, shares, and personal-average descriptions
    await user.hover(missingBin);
    expect(await screen.findByText("未交：1 人（33%）")).toBeVisible();
    expect(screen.getByText("范围内已开放测验均尚未提交")).toBeVisible();
    await user.unhover(missingBin);

    await user.hover(pendingBin);
    expect(await screen.findByText("待出分：1 人（33%）")).toBeVisible();
    expect(
      screen.getByText("至少已交 1 份测验，尚无已判完成绩（待判定 / 待补答 / 评测异常）"),
    ).toBeVisible();
    await user.unhover(pendingBin);

    await user.hover(failBin);
    expect(await screen.findByText("<60：1 人（33%）")).toBeVisible();
    expect(screen.getByText("不及格（低于 60 分，含已判 0 分）")).toBeVisible();
    await user.unhover(failBin);

    // Student detail rows match: Student A -> 0 / 2 & —; Student B -> 1 / 2 & 待出分 & 待判定; Student C -> 1 / 2 & 0 分 & 0
    const tableRows = screen.getAllByRole("row");
    expect(within(tableRows[1]!).getByText(/学生A未交/)).toBeVisible();
    expect(within(tableRows[1]!).getByText("0 / 2")).toBeVisible();
    expect(within(tableRows[1]!).getByText("—")).toBeVisible();

    expect(within(tableRows[2]!).getByText(/学生B待判/)).toBeVisible();
    expect(within(tableRows[2]!).getByText("1 / 2")).toBeVisible();
    expect(within(tableRows[2]!).getByText("待出分")).toBeVisible();
    expect(within(tableRows[2]!).getByText("待判定")).toBeVisible();

    expect(within(tableRows[3]!).getByText(/学生C零分/)).toBeVisible();
    expect(within(tableRows[3]!).getByText("1 / 2")).toBeVisible();
    expect(within(tableRows[3]!).getByText("0 分")).toBeVisible();
    expect(within(tableRows[3]!).getByRole("cell", { name: "0" })).toBeVisible();

    // 2. Single-exam mode ("第一章 · 第一章测验"): Student A -> 未交, Student B -> 待出分, Student C -> <60
    await user.click(screen.getByRole("combobox", { name: "选择统计测验" }));
    await user.click(await screen.findByRole("option", { name: "第一章 · 第一章测验" }));

    expect(await screen.findByText("2 / 3 份已交")).toBeVisible();
    expect(screen.getByText("67%")).toBeVisible();
    const singleDistList = screen.getByRole("list", { name: "成绩分数段分布" });
    const singleMissing = within(singleDistList).getByRole("listitem", { name: "未交：1 人" });
    const singlePending = within(singleDistList).getByRole("listitem", { name: "待出分：1 人" });
    const singleFail = within(singleDistList).getByRole("listitem", { name: "<60：1 人" });

    await user.hover(singleMissing);
    expect(await screen.findByText("尚未提交本场测验")).toBeVisible();
    await user.unhover(singleMissing);

    await user.hover(singlePending);
    expect(
      await screen.findByText("已提交本场测验，正在判分或待核查（待判定 / 待补答 / 评测异常）"),
    ).toBeVisible();
    await user.unhover(singlePending);

    await user.hover(singleFail);
    expect(await screen.findByText("<60：1 人（33%）")).toBeVisible();
    await user.unhover(singleFail);

    // 3. Single-exam mode with 0 pending ("第二章 · 第二章测验"): 待出分 bin hides and group reverts to 未参与
    await user.click(screen.getByRole("combobox", { name: "选择统计测验" }));
    await user.click(await screen.findByRole("option", { name: "第二章 · 第二章测验" }));
    expect(await screen.findByText("0 / 3 份已交")).toBeVisible();
    expect(within(singleDistList).queryByRole("listitem", { name: /待出分/ })).toBeNull();
    expect(within(singleDistList).getByRole("listitem", { name: "未交：3 人" })).toBeVisible();
    expect(screen.getByText("未参与")).toBeInTheDocument();
  });

  it("tightens task list column widths and cell padding for 1280px zero-overflow while keeping min-w-[140px] chapter, full 查看学生 button, and independent matrix scroll", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          total_chapters: 2,
          open_chapters: 1,
          students: [
            { id: 1, student_id: "20260001", name: "张同学", enrolled: true },
            { id: 2, student_id: "20260002", name: "李同学", enrolled: true },
          ],
          activities: [
            {
              id: "exam-1",
              title: "第一章综合测验任务点",
              chapter: "第一章 计算工具与计算思维",
              chapter_id: 1,
              chapter_order: 1,
              kind: "assessment",
              task_role: "boss",
              required: true,
              material_titles: {},
              published: true,
              opened: true,
              completed: 1,
              in_progress: 1,
              results: {
                1: { completed: true, score: 85, assessment_status: "graded" },
                2: { completed: false, score: null, assessment_status: "grading" },
              },
            },
          ],
        }),
      ),
    );

    const user = userEvent.setup();
    render(<TaskDetailsPage classroomId={9} />);

    await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
    const listTable = await screen.findByRole("table");
    const headers = within(listTable).getAllByRole("columnheader");
    expect(headers).toHaveLength(6);

    // Chapter column keeps min-w-[140px] with tightened w-[152px] and compact px-2.5 / first:pl-3.5 padding
    const chapterHeaderClasses = headers[0]!.className.split(/\s+/);
    expect(chapterHeaderClasses).toContain("min-w-[140px]");
    expect(chapterHeaderClasses).toContain("w-[152px]");
    expect(chapterHeaderClasses).toContain("px-2.5");
    expect(chapterHeaderClasses).toContain("first:pl-3.5");
    expect(chapterHeaderClasses).not.toContain("w-48");
    expect(chapterHeaderClasses).not.toContain("px-4");
    expect(chapterHeaderClasses).not.toContain("first:pl-5");

    // Task title & class progress columns reclaim width without sacrificing readability
    expect(headers[1]!.className.split(/\s+/)).toContain("min-w-44");
    expect(headers[1]!.className.split(/\s+/)).toContain("px-2.5");
    expect(headers[1]!.className.split(/\s+/)).not.toContain("min-w-52");
    expect(headers[2]!.className.split(/\s+/)).toContain("px-2.5");
    expect(headers[3]!.className.split(/\s+/)).toContain("px-2.5");
    expect(headers[4]!.className.split(/\s+/)).toContain("min-w-52");
    expect(headers[4]!.className.split(/\s+/)).toContain("px-2.5");
    expect(headers[4]!.className.split(/\s+/)).not.toContain("min-w-64");
    expect(headers[5]!.className.split(/\s+/)).toContain("px-2");
    expect(headers[5]!.className.split(/\s+/)).toContain("last:pr-3.5");
    expect(headers[5]!.className.split(/\s+/)).not.toContain("last:pr-5");

    // Body cells mirror tightened horizontal padding and allow graceful wrapping on dense badges/metrics
    const bodyCells = Array.from(listTable.querySelectorAll("tbody tr:first-child td"));
    expect(bodyCells).toHaveLength(6);
    expect(bodyCells[0]!.className.split(/\s+/)).toContain("min-w-[140px]");
    expect(bodyCells[0]!.className.split(/\s+/)).toContain("px-2.5");
    expect(bodyCells[2]!.className.split(/\s+/)).toContain("whitespace-normal");
    expect(bodyCells[4]!.className.split(/\s+/)).toContain("whitespace-normal");
    expect(bodyCells[5]!.className.split(/\s+/)).toContain("last:pr-3.5");

    // Full 查看学生 button remains visible and intact inside compact action cell
    const viewBtn = within(listTable).getByRole("button", { name: /查看学生/ });
    expect(viewBtn).toBeVisible();
    expect(viewBtn).toHaveTextContent("查看学生");
    expect(viewBtn.className.split(/\s+/)).toContain("px-2");

    // Student matrix retains independent horizontal scroll wrapper untouched
    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));
    const matrixTable = await screen.findByRole("table");
    expect(matrixTable.closest(".overflow-x-auto")).not.toBeNull();
  });
});
