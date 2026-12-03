import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InsightsPage } from "@/features/analytics/insights-page";
import { TaskDetailsPage } from "@/features/analytics/details-page";
import { GradesPage } from "@/features/analytics/grades-page";
import { MistakesPage } from "@/features/analytics/mistakes-page";
import { AssistantStatsPage } from "@/features/analytics/assistant-stats-page";
import { clearCourseInsightsCache, useCourseInsights } from "@/features/analytics/use-course-insights";
import { setToken } from "@/lib/api";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setToken(null);
  clearCourseInsightsCache();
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
    expect(screen.getByText("及格率 90%")).toBeVisible();
    expect(screen.getByText("章节推进总览")).toBeVisible();
    expect(screen.getAllByText("第一章 初识计算").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("第二章 尚未开放章节")).toBeNull();
    expect(screen.getByText("二进制进位计算")).toBeVisible();
    expect(screen.getByText("计算机简史课件")).toBeVisible();
    expect(screen.getByText("计科一班")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /成绩册/ }));
    expect(onNavigate).toHaveBeenCalledWith("grades", 11);

    await user.click(screen.getByRole("button", { name: /^错题$/ }));
    expect(onNavigate).toHaveBeenCalledWith("mistakes", 11);

    await user.click(screen.getByRole("button", { name: /查看全部错题与薄弱点/ }));
    expect(onNavigate).toHaveBeenCalledWith("mistakes", undefined);

    await user.click(screen.getByRole("button", { name: "查看 AI 助教详细统计" }));
    expect(onNavigate).toHaveBeenCalledWith("assistant-stats", undefined);

    await user.click(screen.getByRole("button", { name: /前往任务点明细图表/ }));
    expect(onNavigate).toHaveBeenCalledWith("details", 11);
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

  it("switches between task list and student matrix and opens task sheet drawer", async () => {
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

    expect(await screen.findByText("1 / 2 人完成（50%）")).toBeVisible();
    expect(screen.queryByRole("button", { name: /列设置/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /查看学生/ }));
    expect(await screen.findByText("含错题补题 +1")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "关闭抽屉" }));
    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));
    expect(await screen.findByText("张同学")).toBeVisible();
    expect(screen.getByText("已通过 2 / 6 题")).toBeVisible();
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

  it("renders unified MistakesPage with filters, KP cross-filtering, PPT jump, and detail sheet", async () => {
    const requestedUrls: string[] = [];
    const onOpenCourseware = vi.fn();
    const onOpenBank = vi.fn();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requestedUrls.push(url);
        const parsed = new URL(url, location.origin);
        const kpFilter = parsed.searchParams.get("knowledge_point_id");
        const roomFilter = parsed.searchParams.get("classroom_id");
        return Response.json({
          course_id: 9,
          classroom_id: roomFilter ? Number(roomFilter) : null,
          source: parsed.searchParams.get("source") ?? "all",
          classrooms: [
            { id: 10, name: "2026春一班", status: "active" },
            { id: 20, name: "2025秋历史班", status: "archived" },
          ],
          chapters: [{ id: 1, title: "第一章 基础语法", order_index: 1 }],
          summary: {
            total_wrong_attempts: 15,
            total_attempts: 30,
            overall_error_rate: 50,
            affected_students: 8,
            wrong_question_count: 2,
            weak_kp_count: 1,
            by_source: {
              inline: { attempts: 12, wrong_attempts: 6, error_rate: 50 },
              practice: { attempts: 10, wrong_attempts: 5, error_rate: 50 },
              assessment: { attempts: 8, wrong_attempts: 4, error_rate: 50 },
            },
          },
          knowledge_points: [
            {
              knowledge_point_id: 81,
              knowledge_point_title: "print 输出格式",
              chapter_id: 1,
              chapter_title: "第一章 基础语法",
              material_id: 5,
              material_title: "第一章讲义",
              pages: [2, 3],
              review_page_no: 2,
              total_attempts: 20,
              wrong_attempts: 11,
              error_rate: 55,
              learners: 10,
              wrong_learners: 7,
              question_count: 2,
              by_source: { inline: 6, practice: 3, assessment: 2 },
            },
          ],
          questions: {
            total: kpFilter ? 1 : 12,
            page: Number(parsed.searchParams.get("page") ?? 1),
            size: 10,
            items: [
              {
                question_id: "q-print-1",
                title: "print 分隔符 sep 用法",
                kind: "single_choice",
                prompt: "执行 print(1, 2, sep='-') 的输出是？",
                options: ["1-2", "1 2", "1,2"],
                difficulty: "中",
                explanation: "sep 参数指定多项输出之间的分隔符。",
                chapter_id: 1,
                chapter_title: "第一章 基础语法",
                knowledge_points: [{ id: 81, title: "print 输出格式" }],
                material_id: 5,
                material_title: "第一章讲义",
                page_no: 2,
                total_attempts: 20,
                wrong_attempts: 11,
                error_rate: 55,
                learners: 10,
                accepted_learners: 6,
                wrong_learners: 7,
                appended_count: 3,
                sources: ["inline", "practice"],
                by_source: {
                  inline: { attempts: 12, wrong: 6 },
                  practice: { attempts: 8, wrong: 5 },
                  assessment: { attempts: 0, wrong: 0 },
                },
              },
            ],
          },
        });
      }),
    );

    const user = userEvent.setup();
    render(
      <MistakesPage
        courseId={9}
        onOpenCoursewarePage={onOpenCourseware}
        onOpenQuestionBank={onOpenBank}
      />,
    );

    expect(await screen.findByRole("heading", { name: "错题与薄弱点" })).toBeVisible();
    expect(screen.getByText("15 次")).toBeVisible();
    expect(screen.getByRole("button", { name: "print 输出格式" })).toBeVisible();
    expect(screen.getByText("print 分隔符 sep 用法")).toBeVisible();

    // Clicking PPT page pill jumps straight to courseware slide
    await user.click(screen.getByRole("button", { name: /第 2 页/ }));
    expect(onOpenCourseware).toHaveBeenCalledWith(5, 2);

    // Clicking knowledge point cross-filters table and shows clearable chip
    await user.click(screen.getByRole("button", { name: "print 输出格式" }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes("knowledge_point_id=81"))).toBe(true),
    );
    expect(screen.getByText("知识点：print 输出格式")).toBeVisible();

    // Switch to archived classroom displays archived badge
    await user.click(screen.getByRole("combobox", { name: "统计班级" }));
    await user.click(await screen.findByRole("option", { name: "2025秋历史班（已归档）" }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes("classroom_id=20"))).toBe(true),
    );
    expect(screen.getByText("已归档")).toBeVisible();

    // Switch source tab to '随堂练习'
    await user.click(screen.getByRole("tab", { name: "随堂练习" }));
    await waitFor(() => expect(requestedUrls.some((u) => u.includes("source=inline"))).toBe(true));

    // Open question detail Sheet and check full prompt, options, explanation, and jumps
    await user.click(screen.getByRole("button", { name: /查看详情/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("执行 print(1, 2, sep='-') 的输出是？")).toBeVisible();
    expect(within(sheet).getByText("1-2")).toBeVisible();
    expect(within(sheet).getByText("sep 参数指定多项输出之间的分隔符。")).toBeVisible();

    await user.click(within(sheet).getByRole("button", { name: /在题库中查看/ }));
    expect(onOpenBank).toHaveBeenCalledWith({
      questionId: "q-print-1",
      chapterId: 1,
      pointId: 81,
    });
  });

  it("renders AssistantStatsPage with page/question hotspots, student ranking, drill-down filters, and full messages", async () => {
    const requestedUrls: string[] = [];
    const onOpenCourseware = vi.fn();
    const longQuestion =
      "老师，我在做这道关于 print 函数 sep 和 end 参数的随堂练习题时，不太明白为什么默认的换行符会自动加在末尾，如果同时设置了 sep 和 end 两个参数会怎么影响最终输出结果呢？另外当连续调用两次 print 且第一次把 end 设为空字符串时，第二次的输出是不是会紧接着同一行继续打印？请结合本页课件里的例子给我详细讲一下。";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requestedUrls.push(url);
        const parsed = new URL(url, location.origin);
        return Response.json({
          course_id: 9,
          classroom_id: parsed.searchParams.get("classroom_id")
            ? Number(parsed.searchParams.get("classroom_id"))
            : null,
          scene: parsed.searchParams.get("scene") ?? "all",
          classrooms: [
            { id: 10, name: "2026春一班", status: "active" },
            { id: 20, name: "2025秋历史班", status: "archived" },
          ],
          summary: {
            total_questions: 14,
            total_sessions: 6,
            asking_students: 4,
            learning_questions: 9,
            practice_questions: 5,
            inline_exercise_questions: 3,
          },
          page_hotspots: [
            {
              material_id: 5,
              material_title: "第一章讲义",
              page_no: 2,
              chapter_title: "第一章",
              question_count: 6,
              student_count: 3,
              session_count: 4,
            },
          ],
          question_hotspots: [
            {
              question_id: "q-inline-1",
              question_title: "print 参数辨析",
              question_kind: "single_choice",
              source: "inline",
              activity_title: null,
              material_id: 5,
              page_no: 2,
              chapter_title: "第一章",
              question_count: 3,
              student_count: 2,
              session_count: 2,
            },
          ],
          students: [
            {
              user_id: 101,
              student_id: "20260001",
              name: "林同学",
              classroom_id: 10,
              classroom_name: "2026春一班",
              question_count: 5,
              session_count: 2,
              learning_count: 3,
              practice_count: 2,
              last_asked_at: "2026-12-01T04:00:00Z",
            },
          ],
          messages: {
            total: 14,
            page: Number(parsed.searchParams.get("page") ?? 1),
            size: 10,
            items: [
              {
                id: "m-1",
                session_id: "s-1",
                created_at: "2026-12-01T04:00:00Z",
                user_id: 101,
                student_id: "20260001",
                student_name: "林同学",
                classroom_id: 10,
                classroom_name: "2026春一班",
                scene: "learning",
                material_id: 5,
                material_title: "第一章讲义",
                page_no: 2,
                activity_id: null,
                activity_title: null,
                question_id: "q-inline-1",
                question_title: "print 参数辨析",
                is_inline_exercise: true,
                content: longQuestion,
              },
            ],
          },
        });
      }),
    );

    const user = userEvent.setup();
    render(<AssistantStatsPage courseId={9} onOpenCoursewarePage={onOpenCourseware} />);

    expect(await screen.findByRole("heading", { name: "AI 助教统计" })).toBeVisible();
    expect(screen.getByText("14 条")).toBeVisible();
    expect(screen.getByText("课件页码提问热点")).toBeVisible();
    expect(screen.getByText("题目提问热点")).toBeVisible();
    expect(screen.getByText("学生提问排行")).toBeVisible();
    expect(screen.getByText("提问内容明细")).toBeVisible();

    // Jump straight to PPT page from page hotspot
    await user.click(screen.getByRole("button", { name: "查看该 PPT 页" }));
    expect(onOpenCourseware).toHaveBeenCalledWith(5, 2);

    // Click page hotspot filters by material_id & page_no
    const pageList = screen.getByRole("list", { name: "课件页码提问热点" });
    await user.click(within(pageList).getByRole("button", { name: /第一章讲义/ }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes("material_id=5") && u.includes("page_no=2"))).toBe(true),
    );
    expect(screen.getByText("课件页：第一章讲义 · 第 2 页")).toBeVisible();

    // Click student in ranking filters by student_id
    await user.click(screen.getByRole("button", { name: /林同学\s*20260001/ }));
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes("student_id=101"))).toBe(true),
    );
    expect(screen.getByText("学生：林同学（20260001）")).toBeVisible();

    // Expand long message content
    await user.click(screen.getByRole("button", { name: /展开全文/ }));
    expect(screen.getByText(longQuestion)).toBeVisible();

    // Clear all filters removes drilldown chips
    await user.click(screen.getByRole("button", { name: /清除全部筛选/ }));
    expect(screen.queryByText("当前下钻筛选：")).not.toBeInTheDocument();
  });

  it("clears previous classroom student data on classroom-switch error in AssistantStatsPage and supports recovery & maxLength=200", async () => {
    let failRoom20 = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const parsed = new URL(url, location.origin);
        const roomId = parsed.searchParams.get("classroom_id");
        if (roomId === "20" && failRoom20) {
          return Response.json({ detail: "二班统计服务超时" }, { status: 500 });
        }
        const isRoom10 = roomId === "10";
        return Response.json({
          course_id: 9,
          classroom_id: roomId ? Number(roomId) : null,
          scene: "all",
          classrooms: [
            { id: 10, name: "甲班", status: "active" },
            { id: 20, name: "乙班", status: "active" },
          ],
          summary: {
            total_questions: isRoom10 ? 5 : 8,
            total_sessions: 2,
            asking_students: 1,
            learning_questions: isRoom10 ? 5 : 8,
            practice_questions: 0,
            inline_exercise_questions: 0,
          },
          page_hotspots: [],
          question_hotspots: [],
          students: [
            {
              user_id: isRoom10 ? 101 : 202,
              student_id: isRoom10 ? "20260001" : "20260002",
              name: isRoom10 ? "甲班张同学" : "全课李同学",
              classroom_id: isRoom10 ? 10 : 20,
              classroom_name: isRoom10 ? "甲班" : "乙班",
              question_count: isRoom10 ? 5 : 8,
              session_count: 2,
              learning_count: isRoom10 ? 5 : 8,
              practice_count: 0,
              last_asked_at: "2026-12-01T04:00:00Z",
            },
          ],
          messages: {
            total: 1,
            page: 1,
            size: 10,
            items: [
              {
                id: isRoom10 ? "m-a" : "m-all",
                session_id: "s-1",
                created_at: "2026-12-01T04:00:00Z",
                user_id: isRoom10 ? 101 : 202,
                student_id: isRoom10 ? "20260001" : "20260002",
                student_name: isRoom10 ? "甲班张同学" : "全课李同学",
                classroom_id: isRoom10 ? 10 : 20,
                classroom_name: isRoom10 ? "甲班" : "乙班",
                scene: "learning",
                material_id: null,
                material_title: null,
                page_no: null,
                activity_id: null,
                activity_title: null,
                question_id: null,
                question_title: null,
                is_inline_exercise: false,
                content: isRoom10 ? "甲班学生私密提问原文" : "全课公共提问原文",
              },
            ],
          },
        });
      }),
    );

    const user = userEvent.setup();
    render(<AssistantStatsPage courseId={9} initialClassroomId={10} />);

    expect(await screen.findByText("甲班学生私密提问原文")).toBeVisible();
    expect(screen.getAllByText("甲班张同学").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("textbox", { name: "搜索提问内容、学生或题目" })).toHaveAttribute(
      "maxLength",
      "200",
    );

    // Switch to classroom 20 which fails -> MUST NOT leak classroom 10 student name, ID, metrics, or message
    await user.click(screen.getByRole("combobox", { name: "统计班级" }));
    await user.click(await screen.findByRole("option", { name: "乙班" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("二班统计服务超时");
    expect(screen.queryByText("甲班张同学")).not.toBeInTheDocument();
    expect(screen.queryByText("20260001")).not.toBeInTheDocument();
    expect(screen.queryByText("甲班学生私密提问原文")).not.toBeInTheDocument();
    expect(screen.queryByText("5 条")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "统计班级" })).toHaveTextContent("乙班");
    expect(screen.getByRole("button", { name: "重试" })).toBeVisible();

    // Recover by switching back to all classrooms
    await user.click(screen.getByRole("button", { name: "切回全部班级" }));
    expect(await screen.findByText("全课公共提问原文")).toBeVisible();

    // Retry on classroom 20 once backend recovers
    failRoom20 = false;
    await user.click(screen.getByRole("combobox", { name: "统计班级" }));
    await user.click(await screen.findByRole("option", { name: "乙班" }));
    expect(await screen.findByText("8 条")).toBeVisible();
  });

  it("clears previous classroom data on switch error in MistakesPage and supports initial-load error recovery", async () => {
    let failInitial = true;
    let failRoom20 = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const parsed = new URL(url, location.origin);
        const roomId = parsed.searchParams.get("classroom_id");
        if (roomId === "999" && failInitial) {
          return Response.json({ detail: "班级不存在或无权限" }, { status: 404 });
        }
        if (roomId === "20" && failRoom20) {
          return Response.json({ detail: "乙班错题查询超时" }, { status: 500 });
        }
        const isRoom10 = roomId === "10";
        return Response.json({
          course_id: 9,
          classroom_id: roomId ? Number(roomId) : null,
          source: "all",
          classrooms: [
            { id: 10, name: "甲班", status: "active" },
            { id: 20, name: "乙班", status: "active" },
          ],
          chapters: [{ id: 1, title: "第一章", order_index: 1 }],
          summary: {
            total_wrong_attempts: isRoom10 ? 15 : 4,
            total_attempts: 20,
            overall_error_rate: isRoom10 ? 75 : 20,
            affected_students: isRoom10 ? 7 : 2,
            wrong_question_count: 1,
            weak_kp_count: 1,
            by_source: {
              inline: { attempts: 20, wrong_attempts: isRoom10 ? 15 : 4, error_rate: isRoom10 ? 75 : 20 },
              practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
              assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
            },
          },
          knowledge_points: [
            {
              knowledge_point_id: isRoom10 ? 81 : 82,
              knowledge_point_title: isRoom10 ? "甲班薄弱点" : "全课薄弱点",
              chapter_id: 1,
              chapter_title: "第一章",
              material_id: null,
              material_title: null,
              pages: [],
              review_page_no: null,
              total_attempts: 20,
              wrong_attempts: isRoom10 ? 15 : 4,
              error_rate: isRoom10 ? 75 : 20,
              learners: 10,
              wrong_learners: isRoom10 ? 7 : 2,
              question_count: 1,
              by_source: { inline: isRoom10 ? 15 : 4, practice: 0, assessment: 0 },
            },
          ],
          questions: {
            total: 1,
            page: 1,
            size: 10,
            items: [
              {
                question_id: isRoom10 ? "q-a" : "q-all",
                title: isRoom10 ? "甲班专属错题" : "全课错题",
                kind: "single_choice",
                prompt: "题干",
                options: ["A", "B"],
                difficulty: "中",
                explanation: "",
                chapter_id: 1,
                chapter_title: "第一章",
                knowledge_points: [],
                material_id: null,
                material_title: null,
                page_no: null,
                total_attempts: 20,
                wrong_attempts: isRoom10 ? 15 : 4,
                error_rate: isRoom10 ? 75 : 20,
                learners: 10,
                accepted_learners: 3,
                wrong_learners: isRoom10 ? 7 : 2,
                appended_count: 0,
                sources: ["inline"],
                by_source: {
                  inline: { attempts: 20, wrong: isRoom10 ? 15 : 4 },
                  practice: { attempts: 0, wrong: 0 },
                  assessment: { attempts: 0, wrong: 0 },
                },
              },
            ],
          },
        });
      }),
    );

    const user = userEvent.setup();
    render(<MistakesPage courseId={9} initialClassroomId={999} />);

    // Initial load error with invalid classroom shows PageHeader refresh, retry, and switch-to-all button
    expect(await screen.findByRole("alert")).toHaveTextContent("班级不存在或无权限");
    expect(screen.getByRole("button", { name: "刷新" })).toBeVisible();
    expect(screen.getByRole("button", { name: "重试" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "切回全部班级" }));
    expect(await screen.findByText("全课错题")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "搜索错题或知识点" })).toHaveAttribute("maxLength", "200");

    // Load classroom 10
    await user.click(screen.getByRole("combobox", { name: "统计班级" }));
    await user.click(await screen.findByRole("option", { name: "甲班" }));
    expect(await screen.findByText("甲班专属错题")).toBeVisible();
    expect(screen.getByText("15 次")).toBeVisible();

    // Switch to classroom 20 which fails -> must NOT leave classroom 10 data behind
    await user.click(screen.getByRole("combobox", { name: "统计班级" }));
    await user.click(await screen.findByRole("option", { name: "乙班" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("乙班错题查询超时");
    expect(screen.queryByText("甲班专属错题")).not.toBeInTheDocument();
    expect(screen.queryByText("甲班薄弱点")).not.toBeInTheDocument();
    expect(screen.queryByText("15 次")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "切回全部班级" })).toBeVisible();

    // Retry succeeds after backend recovers
    failInitial = false;
    failRoom20 = false;
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("全课错题")).toBeVisible();
  });

  it("provides in-page retry when InsightsPage initial load fails", async () => {
    let shouldFail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (shouldFail) return Response.json({ detail: "学情总览服务暂不可用" }, { status: 503 });
        return Response.json({
          name: "Python基础",
          teacher: "王老师",
          totals: { classrooms: 1, students: 20 },
          usage: {},
          assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
        });
      }),
    );

    const user = userEvent.setup();
    render(<InsightsPage courseId={1} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("学情总览服务暂不可用");
    expect(screen.getByRole("button", { name: "刷新" })).toBeVisible();
    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("heading", { name: "Python基础" })).toBeVisible();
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

  it("auto-clamps out-of-bounds page to the last valid page in MistakesPage and AssistantStatsPage", async () => {
    let mistakesShrink = false;
    const mistakePages: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const parsed = new URL(url, location.origin);
        const page = Number(parsed.searchParams.get("page") ?? 1);
        const size = Number(parsed.searchParams.get("size") ?? 10);
        if (url.includes("/analytics/mistakes")) {
          mistakePages.push(String(page));
          const total = mistakesShrink ? 12 : 25;
          const items =
            page > Math.ceil(total / size)
              ? []
              : [
                  {
                    question_id: `q-p${page}`,
                    title: `第${page}页错题`,
                    kind: "single_choice",
                    prompt: "题干",
                    options: [],
                    difficulty: "易",
                    explanation: "",
                    chapter_id: 1,
                    chapter_title: "第一章",
                    knowledge_points: [],
                    material_id: null,
                    material_title: null,
                    page_no: null,
                    total_attempts: 5,
                    wrong_attempts: 2,
                    error_rate: 40,
                    learners: 5,
                    accepted_learners: 3,
                    wrong_learners: 2,
                    appended_count: 0,
                    sources: ["inline"],
                    by_source: {
                      inline: { attempts: 5, wrong: 2 },
                      practice: { attempts: 0, wrong: 0 },
                      assessment: { attempts: 0, wrong: 0 },
                    },
                  },
                ];
          return Response.json({
            course_id: 9,
            classroom_id: null,
            source: "all",
            classrooms: [{ id: 10, name: "一班", status: "active" }],
            chapters: [],
            summary: {
              total_wrong_attempts: 2,
              total_attempts: 5,
              overall_error_rate: 40,
              affected_students: 2,
              wrong_question_count: total,
              weak_kp_count: 0,
              by_source: {
                inline: { attempts: 5, wrong_attempts: 2, error_rate: 40 },
                practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
                assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
              },
            },
            knowledge_points: [],
            questions: { total, page, size, items },
          });
        }
        // Assistant stats out-of-bounds test
        const total = mistakesShrink ? 12 : 25;
        const items =
          page > Math.ceil(total / size)
            ? []
            : [
                {
                  id: `msg-p${page}`,
                  session_id: "s-1",
                  created_at: "2026-12-01T04:00:00Z",
                  user_id: 101,
                  student_id: "20260001",
                  student_name: "林同学",
                  classroom_id: 10,
                  classroom_name: "一班",
                  scene: "learning",
                  material_id: null,
                  material_title: null,
                  page_no: null,
                  activity_id: null,
                  activity_title: null,
                  question_id: null,
                  question_title: null,
                  is_inline_exercise: false,
                  content: `第${page}页提问内容`,
                },
              ];
        return Response.json({
          course_id: 9,
          classroom_id: null,
          scene: "all",
          classrooms: [{ id: 10, name: "一班", status: "active" }],
          summary: {
            total_questions: total,
            total_sessions: 1,
            asking_students: 1,
            learning_questions: total,
            practice_questions: 0,
            inline_exercise_questions: 0,
          },
          page_hotspots: [],
          question_hotspots: [],
          students: [],
          messages: { total, page, size, items },
        });
      }),
    );

    const user = userEvent.setup();
    const { unmount } = render(<MistakesPage courseId={9} />);
    expect(await screen.findByText("第1页错题")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第2页错题")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第3页错题")).toBeVisible();

    // Results shrink to 12 total -> refresh on page 3 returns empty items, auto-clamps to page 2
    mistakesShrink = true;
    await user.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByText("第2页错题")).toBeVisible();
    expect(screen.queryByText("暂无错题记录")).not.toBeInTheDocument();
    expect(mistakePages.at(-1)).toBe("2");
    unmount();

    // Same check for AssistantStatsPage
    mistakesShrink = false;
    render(<AssistantStatsPage courseId={9} />);
    expect(await screen.findByText("第1页提问内容")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第2页提问内容")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第3页提问内容")).toBeVisible();

    mistakesShrink = true;
    await user.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByText("第2页提问内容")).toBeVisible();
    expect(screen.queryByText("暂无提问明细")).not.toBeInTheDocument();
  });

  it("handles same question across inline & practice hotspots without key conflict and updates student ranking page size", async () => {
    const requestedUrls: string[] = [];
    const students = Array.from({ length: 15 }, (_, idx) => ({
      user_id: 200 + idx,
      student_id: `2026${String(idx + 1).padStart(4, "0")}`,
      name: `学生${idx + 1}号`,
      classroom_id: 10,
      classroom_name: "一班",
      question_count: 20 - idx,
      session_count: 2,
      learning_count: 10,
      practice_count: 10 - idx,
      last_asked_at: "2026-12-01T04:00:00Z",
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requestedUrls.push(url);
        const parsed = new URL(url, location.origin);
        return Response.json({
          course_id: 9,
          classroom_id: null,
          scene: parsed.searchParams.get("scene") ?? "all",
          classrooms: [{ id: 10, name: "一班", status: "active" }],
          summary: {
            total_questions: 10,
            total_sessions: 4,
            asking_students: 15,
            learning_questions: 6,
            practice_questions: 4,
            inline_exercise_questions: 6,
          },
          page_hotspots: [],
          question_hotspots: [
            {
              question_id: "q-shared",
              question_title: "循环条件判断",
              question_kind: "single_choice",
              source: "inline",
              activity_title: null,
              material_id: 5,
              page_no: 2,
              chapter_title: "第二章",
              question_count: 6,
              student_count: 4,
              session_count: 3,
            },
            {
              question_id: "q-shared",
              question_title: "循环条件判断",
              question_kind: "single_choice",
              source: "practice",
              activity_title: "循环练习",
              material_id: null,
              page_no: null,
              chapter_title: "第二章",
              question_count: 4,
              student_count: 3,
              session_count: 2,
            },
          ],
          students,
          messages: { total: 0, page: 1, size: 10, items: [] },
        });
      }),
    );

    const user = userEvent.setup();
    render(<AssistantStatsPage courseId={9} />);

    const questionList = await screen.findByRole("list", { name: "题目提问热点" });
    const inlineBtn = within(questionList).getByRole("button", { name: /循环条件判断.*随堂练习/ });
    const practiceBtn = within(questionList).getByRole("button", { name: /循环条件判断.*普通练习/ });
    expect(inlineBtn).toBeVisible();
    expect(practiceBtn).toBeVisible();

    // Clicking inline hotspot syncs scene=learning and only marks inline row pressed
    await user.click(inlineBtn);
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes("question_id=q-shared") && u.includes("scene=learning"))).toBe(true),
    );
    expect(screen.getByText("题目：循环条件判断（随堂练习）")).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: "题目提问热点" })).getByRole("button", {
        name: /循环条件判断.*随堂练习/,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(screen.getByRole("list", { name: "题目提问热点" })).getByRole("button", {
        name: /循环条件判断.*普通练习/,
      }),
    ).toHaveAttribute("aria-pressed", "false");

    // Clicking practice hotspot switches to scene=practice and only marks practice row pressed
    await user.click(
      within(screen.getByRole("list", { name: "题目提问热点" })).getByRole("button", {
        name: /循环条件判断.*普通练习/,
      }),
    );
    await waitFor(() =>
      expect(requestedUrls.some((u) => u.includes("question_id=q-shared") && u.includes("scene=practice"))).toBe(true),
    );
    expect(screen.getByText("题目：循环条件判断（普通练习）")).toBeVisible();

    // Student ranking page size selector actually expands visible rows from 10 to all 15
    expect(screen.getByText("学生10号")).toBeVisible();
    expect(screen.queryByText("学生11号")).not.toBeInTheDocument();
    const pageSizeSelect = screen.getByRole("combobox", { name: "每页条数" });
    await user.click(pageSizeSelect);
    await user.click(await screen.findByRole("option", { name: "25" }));
    expect(await screen.findByText("学生11号")).toBeVisible();
    expect(screen.getByText("学生15号")).toBeVisible();
  });

  it("renders compact constrained headers with full-title tooltips for ultra-long exam and task titles in GradesPage and TaskDetailsPage", async () => {
    const longChapter =
      "第1章 Python程序设计基础与计算思维核心导论完整超长章节标题示例";
    const longExamTitle =
      "面向大一新生的变量类型运算符表达式与标准输入输出综合阶段性单元测试卷";
    const secondExamTitle = "第二单元分支循环综合测验";
    const longTaskTitle =
      "必读讲义：计算工具演进与图灵机模型以及现代计算机体系结构全景梳理";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("grades=true")) {
          return Response.json({
            students: [{ id: 1, student_id: "20260001", name: "甲同学", enrolled: true }],
            activities: [
              {
                id: "exam-long",
                title: longExamTitle,
                chapter: longChapter,
                chapter_id: 1,
                chapter_order: 1,
                kind: "assessment",
                required: true,
                material_titles: {},
                opened: true,
                completed: 1,
                results: { 1: { completed: true, score: 95, assessment_status: "graded" } },
              },
              {
                id: "exam-short",
                title: secondExamTitle,
                chapter: "第二章 流程控制",
                chapter_id: 2,
                chapter_order: 2,
                kind: "assessment",
                required: true,
                material_titles: {},
                opened: true,
                completed: 1,
                results: { 1: { completed: true, score: 88, assessment_status: "graded" } },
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
              id: "task-long",
              title: longTaskTitle,
              chapter: longChapter,
              chapter_id: 1,
              chapter_order: 1,
              kind: "reading",
              required: true,
              material_titles: {},
              opened: true,
              completed: 1,
              in_progress: 0,
              results: { 1: { completed: true } },
            },
          ],
        });
      }),
    );

    const user = userEvent.setup();
    const { unmount } = render(<GradesPage classroomId={9} classroomName="计科一班" />);

    expect(await screen.findByText("95")).toBeVisible();
    const gradeHeaders = document.querySelectorAll<HTMLTableCellElement>(
      'th[data-slot="compact-table-head"]',
    );
    expect(gradeHeaders).toHaveLength(2);
    const longGradeHeader = gradeHeaders[0]!;
    expect(longGradeHeader).toHaveClass("w-[156px]", "max-w-[168px]", "whitespace-normal");
    expect(longGradeHeader).toHaveAttribute(
      "title",
      `${longChapter} · ${longExamTitle}（单元测验 · 必做）`,
    );
    expect(within(longGradeHeader).getByText("第 1 章")).toBeVisible();
    expect(within(longGradeHeader).queryByText(longChapter)).not.toBeInTheDocument();

    // Hover/focus compact header reveals full untruncated chapter + title in shadcn Tooltip
    const triggerDiv = longGradeHeader.querySelector<HTMLElement>("[data-slot='tooltip-trigger']")!;
    await user.hover(triggerDiv);
    expect(await screen.findByText(`${longChapter} · ${longExamTitle}`)).toBeVisible();

    // ManagementTable column settings reads full label instead of falling back to "选择"
    await user.click(screen.getByRole("button", { name: /列设置/ }));
    expect(
      await screen.findByRole("checkbox", { name: `${longChapter} · ${longExamTitle}` }),
    ).toBeChecked();

    // Switching the exam selector constrains trigger width & chart title with full title fallback
    await user.click(screen.getByRole("combobox", { name: "选择统计测验" }));
    await user.click(
      await screen.findByRole("option", { name: `${longChapter} · ${longExamTitle}` }),
    );
    const examSelect = screen.getByRole("combobox", { name: "选择统计测验" });
    expect(examSelect).toHaveClass("max-w-[200px]");
    expect(examSelect).toHaveAttribute("title", `${longChapter} · ${longExamTitle}`);
    expect(
      screen.getByTitle(`${longChapter} · ${longExamTitle} 分数段分布`),
    ).toHaveClass("line-clamp-2");
    unmount();

    // TaskDetailsPage: list view + student matrix compact headers
    render(<TaskDetailsPage classroomId={9} classroomName="计科一班" />);
    const listTitleBtn = await screen.findByRole("button", { name: longTaskTitle });
    expect(listTitleBtn).toHaveAttribute("title", `${longChapter} · ${longTaskTitle}`);
    expect(listTitleBtn.closest("td")).toHaveClass("max-w-72", "whitespace-normal");

    await user.click(screen.getByRole("tab", { name: /学生矩阵/ }));
    const matrixHeader = await waitFor(() => {
      const th = document.querySelector<HTMLTableCellElement>(
        'th[data-slot="compact-table-head"]',
      );
      expect(th).not.toBeNull();
      return th!;
    });
    expect(matrixHeader).toHaveClass("w-[156px]", "max-w-[168px]", "whitespace-normal");
    expect(matrixHeader).toHaveAttribute(
      "title",
      `${longChapter} · ${longTaskTitle}（资料阅读 · 必做 · 已开放）`,
    );
    expect(within(matrixHeader).getByText("第 1 章")).toBeVisible();
    const matrixHeaderBtn = within(matrixHeader).getByRole("button");
    await user.hover(matrixHeaderBtn);
    expect(await screen.findByText(`${longChapter} · ${longTaskTitle}`)).toBeVisible();

    // Clicking compact matrix header still opens the task detail drawer
    await user.click(matrixHeaderBtn);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(longTaskTitle)).toBeVisible();
  });

  it("hides inline class selector in controlled mode and syncs classroom reset, drawer close, and pagination reset", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requestedUrls.push(url);
        const parsed = new URL(url, location.origin);
        const roomId = parsed.searchParams.get("classroom_id");
        const page = Number(parsed.searchParams.get("page") ?? 1);
        if (roomId === "20") {
          return Response.json({ detail: "二班统计暂不可用" }, { status: 500 });
        }
        if (url.includes("/analytics/mistakes")) {
          return Response.json({
            course_id: 9,
            classroom_id: roomId ? Number(roomId) : null,
            source: "all",
            classrooms: [
              { id: 10, name: "甲班", status: "active" },
              { id: 20, name: "乙班", status: "active" },
            ],
            chapters: [{ id: 1, title: "第一章", order_index: 1 }],
            summary: {
              total_wrong_attempts: 5,
              total_attempts: 10,
              overall_error_rate: 50,
              affected_students: 2,
              wrong_question_count: 1,
              weak_kp_count: 0,
              by_source: {
                inline: { attempts: 10, wrong_attempts: 5, error_rate: 50 },
                practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
                assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
              },
            },
            knowledge_points: [],
            questions: {
              total: 15,
              page,
              size: 10,
              items: [
                {
                  question_id: `q-r${roomId ?? "all"}-p${page}`,
                  title: `第${page}页错题-${roomId ?? "all"}`,
                  kind: "single_choice",
                  prompt: "题干内容",
                  options: ["A", "B"],
                  difficulty: "中",
                  explanation: "",
                  chapter_id: 1,
                  chapter_title: "第一章",
                  knowledge_points: [],
                  material_id: null,
                  material_title: null,
                  page_no: null,
                  total_attempts: 10,
                  wrong_attempts: 5,
                  error_rate: 50,
                  learners: 4,
                  accepted_learners: 2,
                  wrong_learners: 2,
                  appended_count: 0,
                  sources: ["inline"],
                  by_source: {
                    inline: { attempts: 10, wrong: 5 },
                    practice: { attempts: 0, wrong: 0 },
                    assessment: { attempts: 0, wrong: 0 },
                  },
                },
              ],
            },
          });
        }
        return Response.json({
          course_id: 9,
          classroom_id: roomId ? Number(roomId) : null,
          scene: "all",
          classrooms: [
            { id: 10, name: "甲班", status: "active" },
            { id: 20, name: "乙班", status: "active" },
          ],
          summary: {
            total_questions: 3,
            total_sessions: 1,
            asking_students: 1,
            learning_questions: 3,
            practice_questions: 0,
            inline_exercise_questions: 0,
          },
          page_hotspots: [],
          question_hotspots: [],
          students: [
            {
              user_id: 101,
              student_id: "20260001",
              name: "甲班张同学",
              classroom_id: 10,
              classroom_name: "甲班",
              question_count: 3,
              session_count: 1,
              learning_count: 3,
              practice_count: 0,
              last_asked_at: "2026-12-01T04:00:00Z",
            },
          ],
          messages: {
            total: 1,
            page: 1,
            size: 10,
            items: [
              {
                id: "m-10",
                session_id: "s-1",
                created_at: "2026-12-01T04:00:00Z",
                user_id: 101,
                student_id: "20260001",
                student_name: "甲班张同学",
                classroom_id: 10,
                classroom_name: "甲班",
                scene: "learning",
                material_id: null,
                material_title: null,
                page_no: null,
                activity_id: null,
                activity_title: null,
                question_id: null,
                question_title: null,
                is_inline_exercise: false,
                content: "甲班专属提问",
              },
            ],
          },
        });
      }),
    );

    const user = userEvent.setup();
    const onMistakeRoomChange = vi.fn();
    const { rerender, unmount } = render(
      <MistakesPage
        courseId={9}
        classroomId={10}
        onClassroomChange={onMistakeRoomChange}
      />,
    );

    expect(await screen.findByText("第1页错题-10")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "统计班级" })).not.toBeInTheDocument();

    // Go to page 2 and open detail sheet, then switch controlled classroomId -> closes sheet & resets to page 1
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第2页错题-10")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /查看详情/ }));
    expect(await screen.findByRole("dialog")).toBeVisible();

    rerender(
      <MistakesPage
        courseId={9}
        classroomId={20}
        onClassroomChange={onMistakeRoomChange}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("二班统计暂不可用");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("第2页错题-10")).not.toBeInTheDocument();
    expect(
      requestedUrls.some((u) => u.includes("classroom_id=20") && u.includes("page=1")),
    ).toBe(true);
    expect(
      requestedUrls.some((u) => u.includes("classroom_id=20") && u.includes("page=2")),
    ).toBe(false);

    await user.click(screen.getByRole("button", { name: "切回全部班级" }));
    expect(onMistakeRoomChange).toHaveBeenCalledWith(null);
    unmount();

    // AssistantStatsPage controlled mode: hides inline selector, clears student drilldown on class switch
    const onAssistantRoomChange = vi.fn();
    const view = render(
      <AssistantStatsPage
        courseId={9}
        classroomId={10}
        onClassroomChange={onAssistantRoomChange}
      />,
    );
    expect(await screen.findByText("甲班专属提问")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "统计班级" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /甲班张同学\s*20260001/ }));
    expect(await screen.findByText("学生：甲班张同学（20260001）")).toBeVisible();

    view.rerender(
      <AssistantStatsPage
        courseId={9}
        classroomId={20}
        onClassroomChange={onAssistantRoomChange}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("二班统计暂不可用");
    expect(screen.queryByText(/甲班张同学/)).not.toBeInTheDocument();
    expect(screen.queryByText("甲班专属提问")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "切回全部班级" }));
    expect(onAssistantRoomChange).toHaveBeenCalledWith(null);
  });

  it("constructs only current-page 10 × 20 = 200 grade cells for a 2,000-student × 20-exam classroom while preserving full-class export", async () => {
    const students = Array.from({ length: 2000 }, (_, idx) => ({
      id: idx + 1,
      student_id: `2026${String(idx + 1).padStart(4, "0")}`,
      name: `学生${idx + 1}`,
      enrolled: true,
    }));

    const readsByStudent = new Map<number, number>();
    let totalResultReads = 0;
    const activities = Array.from({ length: 20 }, (_, examIdx) => {
      const rawResults: Record<number, { completed: boolean; score: number | null; assessment_status?: "graded" | "grading" }> = {};
      for (let s = 1; s <= 2000; s += 1) {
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
        chapter: `第 ${Math.floor(examIdx / 4) + 1} 章`,
        chapter_id: Math.floor(examIdx / 4) + 1,
        chapter_order: Math.floor(examIdx / 4) + 1,
        kind: "assessment",
        required: true,
        material_titles: {},
        opened: true,
        completed: 1800,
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
    const { container } = render(<GradesPage classroomId={9} classroomName="两千人大班" />);

    expect(await screen.findByText("第 1–10 条，共 2000 条")).toBeVisible();

    // DOM mounts 1 header row + 10 student rows = 11 rows, and 10 × 20 = 200 grade cells
    const bodyRows = container.querySelectorAll("tbody tr");
    expect(bodyRows).toHaveLength(10);
    const mountedGradeCells = container.querySelectorAll("tbody td.px-3");
    expect(mountedGradeCells).toHaveLength(200);

    // Off-page students (11..2000) were ONLY read during the 2 memoized stats passes (20 × 2 = 40 reads/student, 0 GradeCellContent constructed);
    // Page 1 students (1..10) had 1 extra read per exam for GradeCellContent = 10 × 20 = 200 GradeCellContent constructions!
    expect(readsByStudent.get(1)).toBe(60);
    expect(readsByStudent.get(11)).toBe(40);
    expect(readsByStudent.get(2000)).toBe(40);
    const constructedCellsInitial = totalResultReads - 2000 * 20 * 2;
    expect(constructedCellsInitial).toBe(200);

    // Flipping to page 2 reuses memoized stats (0 stats reads) and constructs ONLY 10 × 20 = 200 GradeCellContent cells!
    totalResultReads = 0;
    await user.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 11–20 条，共 2000 条")).toBeVisible();
    expect(totalResultReads).toBe(200);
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

    const view = render(
      <TaskDetailsPage key={9} courseId={77} classroomId={9} classroomName="计科一班" />,
    );
    expect(await screen.findByText("一班专属必读讲义")).toBeVisible();
    expect(insightsCalls).toBe(1);

    // Switch to classroom 10 while first /insights request is STILL IN FLIGHT:
    // Classroom 9 rows must clear immediately, and in-flight /insights Promise is shared (still 1 call)
    view.rerender(
      <TaskDetailsPage key={10} courseId={77} classroomId={10} classroomName="计科二班" />,
    );
    expect(screen.queryByText("一班专属必读讲义")).toBeNull();
    expect(await screen.findByText("二班专属必读讲义")).toBeVisible();
    expect(insightsCalls).toBe(1);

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
    expect(await screen.findByText("一班专属必读讲义")).toBeVisible();
    expect(insightsCalls).toBe(1);

    // Changing teacher token invalidates identity scope and re-fetches /insights
    setToken("teacher-two");
    view.rerender(
      <TaskDetailsPage key={11} courseId={77} classroomId={10} classroomName="计科二班" />,
    );
    await waitFor(() => expect(insightsCalls).toBe(2));
  });

  it("debounces 10 rapid search inputs with IME guard and atomic page=1 reset in MistakesPage and AssistantStatsPage", async () => {
    vi.useFakeTimers();
    const mistakeUrls: string[] = [];
    const assistantUrls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/analytics/mistakes")) {
          mistakeUrls.push(url);
          return Response.json({
            course_id: 9,
            classroom_id: null,
            source: "all",
            classrooms: [{ id: 10, name: "一班", status: "active" }],
            chapters: [],
            summary: {
              total_wrong_attempts: 5,
              total_attempts: 10,
              overall_error_rate: 50,
              affected_students: 2,
              wrong_question_count: 15,
              weak_kp_count: 0,
              by_source: {
                inline: { attempts: 10, wrong_attempts: 5, error_rate: 50 },
                practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
                assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
              },
            },
            knowledge_points: [],
            questions: {
              total: 15,
              page: Number(new URL(url, location.origin).searchParams.get("page") ?? 1),
              size: 10,
              items: [
                {
                  question_id: "q-1",
                  title: "列表推导式错题",
                  kind: "single_choice",
                  prompt: "题干",
                  options: ["A", "B"],
                  difficulty: "易",
                  explanation: "",
                  chapter_id: 1,
                  chapter_title: "第一章",
                  knowledge_points: [],
                  material_id: null,
                  material_title: null,
                  page_no: null,
                  total_attempts: 10,
                  wrong_attempts: 5,
                  error_rate: 50,
                  learners: 4,
                  accepted_learners: 2,
                  wrong_learners: 2,
                  appended_count: 0,
                  sources: ["inline"],
                  by_source: {
                    inline: { attempts: 10, wrong: 5 },
                    practice: { attempts: 0, wrong: 0 },
                    assessment: { attempts: 0, wrong: 0 },
                  },
                },
              ],
            },
          });
        }
        assistantUrls.push(url);
        return Response.json({
          course_id: 9,
          classroom_id: null,
          scene: "all",
          classrooms: [{ id: 10, name: "一班", status: "active" }],
          summary: {
            total_questions: 15,
            total_sessions: 3,
            asking_students: 2,
            learning_questions: 15,
            practice_questions: 0,
            inline_exercise_questions: 0,
          },
          page_hotspots: [],
          question_hotspots: [],
          students: [],
          messages: {
            total: 15,
            page: Number(new URL(url, location.origin).searchParams.get("page") ?? 1),
            size: 10,
            items: [
              {
                id: "m-1",
                session_id: "s-1",
                created_at: "2026-12-01T04:00:00Z",
                user_id: 101,
                student_id: "20260001",
                student_name: "林同学",
                classroom_id: 10,
                classroom_name: "一班",
                scene: "learning",
                material_id: null,
                material_title: null,
                page_no: null,
                activity_id: null,
                activity_title: null,
                question_id: null,
                question_title: null,
                is_inline_exercise: false,
                content: "提问原文",
              },
            ],
          },
        });
      }),
    );

    const { unmount } = render(<MistakesPage courseId={9} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mistakeUrls).toHaveLength(1);

    // Go to page 2
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "下一页" }));
      await Promise.resolve();
    });
    expect(mistakeUrls).toHaveLength(2);
    expect(mistakeUrls[1]).toContain("page=2");

    const mistakeInput = screen.getByRole("textbox", { name: "搜索错题或知识点" });
    for (let i = 1; i <= 10; i += 1) {
      fireEvent.change(mistakeInput, { target: { value: `切片-${i}` } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(40);
      });
    }
    // Zero intermediate requests while typing
    expect(mistakeUrls).toHaveLength(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(mistakeUrls).toHaveLength(3);
    expect(mistakeUrls[2]).toContain("search=" + encodeURIComponent("切片-10"));
    expect(mistakeUrls[2]).toContain("page=1");
    unmount();

    // AssistantStatsPage: IME guard + rapid input debounce
    render(<AssistantStatsPage courseId={9} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(assistantUrls).toHaveLength(1);

    const assistantInput = screen.getByRole("textbox", { name: "搜索提问内容、学生或题目" });
    fireEvent.compositionStart(assistantInput);
    fireEvent.change(assistantInput, { target: { value: "xunhuan" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(assistantUrls).toHaveLength(1);

    fireEvent.change(assistantInput, { target: { value: "循环" } });
    fireEvent.compositionEnd(assistantInput);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(assistantUrls).toHaveLength(2);
    expect(assistantUrls[1]).toContain("search=" + encodeURIComponent("循环"));

    // Already-committed query -> enter IME composition & temporarily become "" -> finish selecting candidate:
    // MUST NOT send any intermediate empty search request!
    fireEvent.compositionStart(assistantInput);
    fireEvent.change(assistantInput, { target: { value: "" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(assistantUrls).toHaveLength(2);

    fireEvent.change(assistantInput, { target: { value: "列表" } });
    fireEvent.compositionEnd(assistantInput);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(assistantUrls).toHaveLength(3);
    expect(assistantUrls[2]).toContain("search=" + encodeURIComponent("列表"));
    expect(assistantUrls.slice(1).some((u) => !u.includes("search="))).toBe(false);

    // Ordinary clear outside IME still commits "" immediately without waiting 250ms
    await act(async () => {
      fireEvent.change(assistantInput, { target: { value: "" } });
      await Promise.resolve();
    });
    expect(assistantUrls).toHaveLength(4);
    expect(assistantUrls[3]).not.toContain("search=");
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
});
