import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InsightsPage } from "@/features/analytics/insights-page";
import { hasChapterProgress } from "@/features/analytics/insights/insights-chapters-card";
import { clearCourseInsightsCache, useCourseInsights } from "@/features/analytics/use-course-insights";
import type { AnalyticsScope } from "@/lib/analytics-scope";
import { setToken } from "@/lib/api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setToken(null);
  clearCourseInsightsCache();
});

function makeOverview(overrides: Record<string, unknown> = {}) {
  return {
    name: "Python 程序设计",
    teacher: "王老师",
    scope: { classroom_id: null, scope: "active", room_count: 2, archived_only: false },
    totals: { classrooms: 2, students: 60, chapters: 2, materials: 4, points: 10, questions: 20 },
    usage: { learning: 40, practice: 30, assessment: 15 },
    assistant: { learning: { sessions: 4, messages: 12 }, practice: { sessions: 2, messages: 6 } },
    active_students: 45,
    assistant_students: 10,
    completion: {
      required_completed: 60,
      required_total: 100,
      open_classroom_count: 2,
      by_stage: {
        reading: { completed: 20, total: 30 },
        objective: { completed: 20, total: 30 },
        programming: { completed: 10, total: 20 },
        assessment: { completed: 10, total: 20 },
      },
    },
    assessment_summary: {
      expected: 40,
      submitted: 20,
      graded: 18,
      grading: 2,
      attention: 0,
      average_score: 78.5,
      pass_count: 15,
    },
    assessment_averages: [
      {
        activity_id: "exam-1",
        title: "第一章测验",
        chapter_id: 1,
        chapter_title: "第一章",
        expected_students: 30,
        tested_students: 20,
        graded_students: 18,
        average_score: 78.5,
        pass_count: 15,
        pass_rate: 83.3,
      },
    ],
    chapters: [
      {
        id: 1,
        title: "第一章 变量",
        order_index: 1,
        open_classrooms: 2,
        target_students: 60,
        stages: {
          reading: { task_count: 1, completed: 30, total: 60 },
          objective: { task_count: 1, completed: 24, total: 60 },
          programming: { task_count: 0, completed: 0, total: 0 },
          assessment: { task_count: 1, completed: 18, total: 60 },
        },
      },
    ],
    classrooms: [
      {
        id: 11,
        name: "计科一班",
        status: "active",
        student_count: 30,
        active_students: 25,
        open_chapters: 1,
        total_chapters: 2,
        required_completed: 35,
        required_total: 50,
        assessment_submitted: 10,
        assessment_expected: 20,
        average_score: 82.0,
        assistant_messages: 10,
      },
      {
        id: 12,
        name: "计科二班",
        status: "active",
        student_count: 30,
        active_students: 20,
        open_chapters: 1,
        total_chapters: 2,
        required_completed: 25,
        required_total: 50,
        assessment_submitted: 10,
        assessment_expected: 20,
        average_score: 75.0,
        assistant_messages: 8,
      },
    ],
    difficult_questions: [],
    assistant_hotspots: [
      {
        key: "material:1",
        kind: "material",
        title: "第一章讲义",
        chapter_title: "第一章 变量",
        learners: 5,
        sessions: 6,
        messages: 12,
      },
    ],
    ...overrides,
  };
}

describe("InsightsPage redesign (F-I01..F-I09)", () => {
  it("F-I01 & F-I06: requests scope=active by default, supports single room, and removes disclaimer text", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const isRoom = url.includes("classroom_id=11");
        return Response.json(
          makeOverview(
            isRoom
              ? {
                  scope: { classroom_id: 11, scope: "active", room_count: 1, archived_only: false },
                  totals: { classrooms: 1, students: 30, chapters: 2, materials: 4, points: 10, questions: 20 },
                  classrooms: [makeOverview().classrooms[0]],
                }
              : {},
          ),
        );
      }),
    );

    const { rerender } = render(
      <InsightsPage courseId={9} courseName="Python 程序设计" scope={{ kind: "active" }} />,
    );
    expect(await screen.findByText("计科二班")).toBeVisible();
    expect(urls[0]).toContain("/insights?scope=active");
    expect(document.body.textContent).not.toContain("走路、剧情与翻页");

    rerender(
      <InsightsPage courseId={9} courseName="Python 程序设计" scope={{ kind: "room", id: 11 }} />,
    );
    await waitFor(() => expect(urls.some((u) => u.includes("classroom_id=11"))).toBe(true));
  });

  it("F-I02: single-room layout hides class comparison and supports clickable KPI cards without duplicate chapter shortcut buttons", async () => {
    const onNav = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeOverview({
            scope: { classroom_id: 11, scope: "active", room_count: 1, archived_only: false },
            totals: { classrooms: 1, students: 30, chapters: 2, materials: 4, points: 10, questions: 20 },
            classrooms: [makeOverview().classrooms[0]],
          }),
        ),
      ),
    );

    const user = userEvent.setup();
    render(
      <InsightsPage
        courseId={9}
        courseName="Python 程序设计"
        scope={{ kind: "room", id: 11 }}
        onNavigateAnalytics={onNav}
      />,
    );
    expect(await screen.findByText("第一章 变量")).toBeVisible();
    expect(screen.queryByText("在教班级横向对比")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "任务明细" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "成绩册" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "错题" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "助教统计" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "查看活跃学生任务点明细" }));
    expect(onNav).toHaveBeenCalledWith("details", 11);
    await user.click(screen.getByRole("button", { name: "查看学生成绩详情" }));
    expect(onNav).toHaveBeenCalledWith("grades", 11);
    await user.click(screen.getByRole("button", { name: "查看 AI 助教活跃度详情" }));
    expect(onNav).toHaveBeenCalledWith("assistant-stats", undefined);
  });

  it("F-I03 & F-I05: renders only graded assessments, folds ungraded footnote, and collapses >10 graded rows", async () => {
    const averages = [
      ...Array.from({ length: 12 }, (_, i) => ({
        activity_id: `g-${i}`,
        title: `已出分测验 ${i + 1}`,
        chapter_id: 1,
        chapter_title: "第一章",
        expected_students: 30,
        tested_students: 25,
        graded_students: 25,
        average_score: 70 + i,
        pass_count: 20,
        pass_rate: 80,
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        activity_id: `u-${i}`,
        title: `未出分测验 ${i + 1}`,
        chapter_id: 2,
        chapter_title: "第二章",
        expected_students: 30,
        tested_students: i < 2 ? 3 : 0,
        graded_students: 0,
        average_score: null,
        pass_count: 0,
        pass_rate: null,
      })),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(makeOverview({ assessment_averages: averages }))));
    const user = userEvent.setup();

    render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    expect(await screen.findByText("已出分测验 1")).toBeVisible();
    expect(screen.queryByText("已出分测验 11")).not.toBeInTheDocument();
    expect(screen.queryByText("未出分测验 1")).not.toBeInTheDocument();
    expect(screen.getByText(/另有 4 场测验暂无出分（其中 2 场已交卷待判定）/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: /显示全部 12 场测验/ }));
    expect(await screen.findByText("已出分测验 12")).toBeVisible();
  });

  it("F-I04: renders compact single-line empty state when unpublished or all ungraded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(makeOverview({ assessment_averages: [] }))));
    const { unmount } = render(
      <InsightsPage courseId={9} courseName="Python 程序设计" onNavigateAnalytics={vi.fn()} />,
    );
    expect(await screen.findByText("本课程暂未发布单元测验。")).toBeVisible();
    expect(screen.getByRole("button", { name: "查看学生成绩" })).toBeVisible();
    unmount();

    clearCourseInsightsCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeOverview({
            assessment_averages: [
              {
                activity_id: "u1",
                title: "测验一",
                chapter_id: 1,
                chapter_title: "第一章",
                expected_students: 30,
                tested_students: 5,
                graded_students: 0,
                average_score: null,
                pass_count: 0,
                pass_rate: null,
              },
            ],
          }),
        ),
      ),
    );
    render(<InsightsPage courseId={9} courseName="Python 程序设计" onNavigateAnalytics={vi.fn()} />);
    expect(await screen.findByText("已发布 1 场测验，暂无出分（已交卷 5 份待判定）。")).toBeVisible();
  });

  it("F-I07 & F-I08: keeps header mounted, never shows stale numbers on switch/error, and ignores out-of-order response", async () => {
    let resolveRoom12!: (res: Response) => void;
    let resolveRoom11!: (res: Response) => void;
    const onScopeChange = vi.fn();

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("classroom_id=11")) {
          return new Promise<Response>((resolve) => {
            resolveRoom11 = resolve;
          });
        }
        if (url.includes("classroom_id=12")) {
          return new Promise<Response>((resolve) => {
            resolveRoom12 = resolve;
          });
        }
        if (url.includes("classroom_id=99")) {
          return Promise.resolve(
            new Response(JSON.stringify({ detail: "班级不存在" }), {
              status: 404,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return Promise.resolve(Response.json(makeOverview()));
      }),
    );

    const { rerender } = render(
      <InsightsPage
        courseId={9}
        courseName="Python 程序设计"
        scope={{ kind: "room", id: 11 }}
        onScopeChange={onScopeChange}
      />,
    );
    // Header stays visible while loading
    expect(screen.getByRole("heading", { name: "Python 程序设计" })).toBeVisible();

    // Switch immediately to room 12 (resolves fast), then stale room 11 resolves later
    rerender(
      <InsightsPage
        courseId={9}
        courseName="Python 程序设计"
        scope={{ kind: "room", id: 12 }}
        onScopeChange={onScopeChange}
      />,
    );
    resolveRoom12(
      Response.json(
        makeOverview({
          scope: { classroom_id: 12, scope: "active", room_count: 1, archived_only: false },
          totals: { classrooms: 1, students: 88, chapters: 1, materials: 1, points: 1, questions: 1 },
          classrooms: [{ ...makeOverview().classrooms[1], student_count: 88 }],
        }),
      ),
    );
    expect(await screen.findByText("88")).toBeVisible();

    // Stale room 11 arrives late -> must NOT overwrite room 12!
    resolveRoom11(
      Response.json(
        makeOverview({
          scope: { classroom_id: 11, scope: "active", room_count: 1, archived_only: false },
          totals: { classrooms: 1, students: 33, chapters: 1, materials: 1, points: 1, questions: 1 },
        }),
      ),
    );
    await waitFor(() => expect(screen.getByText("88")).toBeVisible());
    expect(screen.queryByText("33")).not.toBeInTheDocument();

    // Switch to failing room 99 -> clears old numbers and offers reset to active
    rerender(
      <InsightsPage
        courseId={9}
        courseName="Python 程序设计"
        scope={{ kind: "room", id: 99 }}
        onScopeChange={onScopeChange}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("班级不存在");
    expect(screen.queryByText("88")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "切回全部在教班级" }));
    expect(onScopeChange).toHaveBeenCalledWith({ kind: "active" });
  });

  it("F-I09: isolates useCourseInsights cache entries across scopes", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const isRoom = url.includes("classroom_id=11");
      return Response.json(
        makeOverview({
          scope: { classroom_id: isRoom ? 11 : null, scope: "active", room_count: isRoom ? 1 : 2, archived_only: false },
          totals: { classrooms: isRoom ? 1 : 2, students: isRoom ? 19 : 60 },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    function Probe({ scope }: { scope?: AnalyticsScope }) {
      const { data } = useCourseInsights(9, scope);
      return <div data-testid="students">{data?.totals.students ?? "loading"}</div>;
    }

    const { rerender } = render(<Probe />);
    expect(await screen.findByTestId("students")).toHaveTextContent("60");

    rerender(<Probe scope={{ kind: "room", id: 11 }} />);
    expect(await screen.findByTestId("students")).toHaveTextContent("19");

    // Switching back to default hits cache without extra fetch
    const callsBefore = fetchMock.mock.calls.length;
    rerender(<Probe />);
    expect(screen.getByTestId("students")).toHaveTextContent("60");
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it("P1-4: rejects missing or mismatched scope echo on room/all scopes and notifies subscribers with retryable error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("classroom_id=2")) {
          // Legacy response omitting `scope` entirely
          const { scope: _omitted, ...raw } = makeOverview();
          void _omitted;
          return Response.json(raw);
        }
        if (url.includes("classroom_id=4")) {
          // Same classroom_id but missing inner `scope` string
          return Response.json(
            makeOverview({
              scope: { classroom_id: 4, scope: undefined as unknown as "active", room_count: 1, archived_only: false },
            }),
          );
        }
        // Mismatched classroom_id=1 returned for classroom_id=3
        return Response.json(
          makeOverview({
            scope: { classroom_id: 1, scope: "active", room_count: 1, archived_only: false },
          }),
        );
      }),
    );

    const { rerender } = render(
      <InsightsPage
        courseId={9}
        courseName="Python 程序设计"
        scope={{ kind: "room", id: 2 }}
        onScopeChange={vi.fn()}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("统计范围与返回数据不一致");
    expect(screen.getByRole("button", { name: "重试" })).toBeVisible();

    for (const roomId of [3, 4]) {
      rerender(
        <InsightsPage
          courseId={9}
          courseName="Python 程序设计"
          scope={{ kind: "room", id: roomId }}
          onScopeChange={vi.fn()}
        />,
      );
      expect(await screen.findByRole("alert")).toHaveTextContent("统计范围与返回数据不一致");
    }
  });

  it("hides 0-progress open chapters behind a tooltip footnote when mixed or all zero-progress", async () => {
    const emptyStages = {
      reading: { task_count: 1, completed: 0, total: 60 },
      objective: { task_count: 1, completed: 0, total: 60 },
      programming: { task_count: 1, completed: 0, total: 60 },
      assessment: { task_count: 1, completed: 0, total: 60 },
    };
    const closedStages = {
      reading: { task_count: 1, completed: 0, total: 0 },
      objective: { task_count: 0, completed: 0, total: 0 },
      programming: { task_count: 0, completed: 0, total: 0 },
      assessment: { task_count: 0, completed: 0, total: 0 },
    };
    const mixedChapters = [
      {
        id: 1,
        title: "第一章 变量与输出",
        order_index: 1,
        open_classrooms: 2,
        target_students: 60,
        stages: {
          reading: { task_count: 1, completed: 30, total: 60 },
          objective: { task_count: 1, completed: 0, total: 60 },
          programming: { task_count: 0, completed: 0, total: 0 },
          assessment: { task_count: 1, completed: 0, total: 60 },
        },
      },
      { id: 2, title: "第二章 分支结构", order_index: 2, open_classrooms: 2, target_students: 60, stages: emptyStages },
      { id: 3, title: "第三章 循环语句", order_index: 3, open_classrooms: 1, target_students: 30, stages: emptyStages },
      { id: 4, title: "第四章 未开放章节", order_index: 4, open_classrooms: 0, target_students: 0, stages: closedStages },
    ];

    expect(hasChapterProgress(mixedChapters[0])).toBe(true);
    expect(hasChapterProgress(mixedChapters[1])).toBe(false);

    vi.stubGlobal("fetch", vi.fn(async () => Response.json(makeOverview({ chapters: mixedChapters }))));
    const user = userEvent.setup();

    const { unmount } = render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    expect(await screen.findByText("第一章 变量与输出")).toBeVisible();
    expect(screen.getByText("已开放 3 / 4 章")).toBeVisible();
    expect(screen.queryByText("第二章 分支结构")).not.toBeInTheDocument();
    expect(screen.queryByText("第四章 未开放章节")).not.toBeInTheDocument();

    const footnoteBtn = screen.getByRole("button", { name: "另有 2 个已开放章节暂无必做任务完成记录" });
    await user.hover(footnoteBtn);
    expect(await screen.findByText("第二章 分支结构")).toBeVisible();
    expect(screen.getByText("第三章 循环语句")).toBeVisible();
    expect(screen.queryByText("第四章 未开放章节")).not.toBeInTheDocument();
    unmount();

    // All open chapters have 0 progress -> compact single-line empty state with tooltip
    clearCourseInsightsCache();
    const zeroChapters = [
      { id: 1, title: "第一章 零进度变量", order_index: 1, open_classrooms: 2, target_students: 60, stages: emptyStages },
      { id: 2, title: "第二章 零进度循环", order_index: 2, open_classrooms: 1, target_students: 30, stages: emptyStages },
      { id: 3, title: "第三章 尚未开放", order_index: 3, open_classrooms: 0, target_students: 0, stages: closedStages },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(makeOverview({ chapters: zeroChapters }))));

    render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    const emptyTrigger = await screen.findByRole("button", { name: "已开放 2 个章节，暂无必做任务完成记录。" });
    expect(screen.getByText("已开放 2 / 3 章")).toBeVisible();
    expect(document.querySelector('[data-slot="chart"]')).toBeNull();
    expect(screen.queryByText("第一章 零进度变量")).not.toBeInTheDocument();

    await user.hover(emptyTrigger);
    expect(await screen.findByText("第一章 零进度变量")).toBeVisible();
    expect(screen.getByText("第二章 零进度循环")).toBeVisible();
    expect(screen.queryByText("第三章 尚未开放")).not.toBeInTheDocument();
  });

  it("displays threshold_stars, required_max_stars, average_stars, and unlocked_boss_count in InsightsChaptersCard", async () => {
    const chapters = [
      {
        id: 1,
        title: "第一章 星级推进",
        order_index: 1,
        open_classrooms: 2,
        target_students: 60,
        threshold_stars: 4,
        required_max_stars: 6,
        average_stars: 3.84,
        unlocked_boss_count: 42,
        stages: {
          reading: { task_count: 1, completed: 50, total: 60 },
          objective: { task_count: 1, completed: 45, total: 60 },
          programming: { task_count: 0, completed: 0, total: 0 },
          assessment: { task_count: 1, completed: 30, total: 60 },
        },
      },
      {
        id: 2,
        title: "第二章 零门槛无解锁",
        order_index: 2,
        open_classrooms: 1,
        target_students: 30,
        threshold_stars: 0,
        required_max_stars: 6,
        average_stars: 4,
        unlocked_boss_count: 0,
        stages: {
          reading: { task_count: 1, completed: 10, total: 30 },
          objective: { task_count: 1, completed: 10, total: 30 },
          programming: { task_count: 0, completed: 0, total: 0 },
          assessment: { task_count: 1, completed: 0, total: 30 },
        },
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(makeOverview({ chapters }))),
    );

    render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    expect(
      await screen.findByText("覆盖 60 名学生 · 门槛 4/6★ · 均星 3.8★ · 已解锁考核 42/60 人"),
    ).toBeVisible();
    expect(
      screen.getByText("覆盖 30 名学生 · 门槛 0/6★ · 均星 4★ · 已解锁考核 0/30 人"),
    ).toBeVisible();
  });

  it("unifies assistant question metric with message footnote, renders Top 5 attention students with matrix jump, and enlarges KPI numbers", async () => {
    const onOpenAttention = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeOverview({
            assistant: { learning: { sessions: 2, messages: 4 }, practice: { sessions: 1, messages: 2 } },
            assistant_questions: { learning: 2, practice: 1, total: 3 },
            assistant_hotspots: [
              {
                key: "material:1",
                kind: "material",
                title: "第一章讲义",
                chapter_title: "第一章 变量",
                learners: 2,
                sessions: 2,
                messages: 4,
                questions: 2,
              },
            ],
            attention_students: {
              total: 6,
              not_started: 2,
              below_threshold: 2,
              lagging: 2,
              items: [
                {
                  user_id: 201,
                  student_id: "2026011",
                  name: "赵未开",
                  classroom_id: 11,
                  classroom_name: "计科一班",
                  reason: "not_started",
                  required_completed: 0,
                  required_total: 3,
                  below_threshold_chapters: 1,
                  open_chapters: 1,
                },
                {
                  user_id: 202,
                  student_id: "2026012",
                  name: "钱未达",
                  classroom_id: 12,
                  classroom_name: "计科二班",
                  reason: "below_threshold",
                  required_completed: 1,
                  required_total: 3,
                  below_threshold_chapters: 1,
                  open_chapters: 1,
                },
              ],
            },
          }),
        ),
      ),
    );

    const user = userEvent.setup();
    render(
      <InsightsPage
        courseId={9}
        courseName="Python 程序设计"
        onNavigateAnalytics={vi.fn()}
        onOpenAttentionStudents={onOpenAttention}
      />,
    );

    // Unified student question count as primary KPI + total messages note
    expect(await screen.findByText(/条学生提问 · 3 次会话/)).toBeVisible();
    expect(screen.getByText("含助教回复共 6 条消息")).toBeVisible();
    expect(screen.getByText("2 条提问")).toBeVisible();

    // KPI CardTitle overrides Card size="sm" text-sm shrink with 24px text-2xl
    const coverageTitle = screen.getByText("75%").closest('[data-slot="card-title"]');
    expect(coverageTitle?.className).toContain("group-data-[size=sm]/card:text-2xl");
    expect(coverageTitle?.className).toContain("tracking-tight");

    // Attention students card renders Top 5 breakdown, overflow note, and drills to student matrix
    expect(screen.getByText("需关注学生")).toBeVisible();
    expect(screen.getByText("共 6 人")).toBeVisible();
    expect(screen.getByText("赵未开")).toBeVisible();
    expect(screen.getByText("钱未达")).toBeVisible();
    expect(screen.getByText(/另有 4 名需关注学生/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: /前往学生矩阵/ }));
    expect(onOpenAttention).toHaveBeenCalledWith({
      classroomId: 11,
      studentScope: "lagging",
    });

    await user.click(screen.getByRole("button", { name: /钱未达/ }));
    expect(onOpenAttention).toHaveBeenCalledWith({
      classroomId: 12,
      studentScope: "below_threshold",
      query: "2026012",
    });
  });

  it("renders positive empty state on attention card when all students are on track and empty state when no classrooms", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeOverview({
            attention_students: { total: 0, not_started: 0, below_threshold: 0, lagging: 0, items: [] },
          }),
        ),
      ),
    );
    const { unmount } = render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    expect(await screen.findByText("全部跟上")).toBeVisible();
    expect(screen.getByText(/全部在籍学生均已跟上已开放章节进度/)).toBeVisible();
    unmount();

    clearCourseInsightsCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeOverview({
            totals: { classrooms: 0, students: 0, chapters: 1, materials: 1, points: 1, questions: 1 },
            classrooms: [],
            attention_students: { total: 0, not_started: 0, below_threshold: 0, lagging: 0, items: [] },
          }),
        ),
      ),
    );
    render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    expect(await screen.findByText(/当前范围暂无教学班级/)).toBeVisible();
  });

  it("uses concise 开放必做完成率 KPI label and clearly distinguishes opened vs published assessments", async () => {
    const chapters = [
      { id: 1, title: "第一章", order_index: 1, open_classrooms: 1, target_students: 1, stages: { reading: { task_count: 1, completed: 0, total: 1 }, objective: { task_count: 0, completed: 0, total: 0 }, programming: { task_count: 0, completed: 0, total: 0 }, assessment: { task_count: 1, completed: 0, total: 1 } } },
      { id: 2, title: "第二章", order_index: 2, open_classrooms: 1, target_students: 1, stages: { reading: { task_count: 1, completed: 0, total: 1 }, objective: { task_count: 0, completed: 0, total: 0 }, programming: { task_count: 0, completed: 0, total: 0 }, assessment: { task_count: 1, completed: 0, total: 1 } } },
      { id: 3, title: "第三章", order_index: 3, open_classrooms: 1, target_students: 1, stages: { reading: { task_count: 1, completed: 0, total: 1 }, objective: { task_count: 0, completed: 0, total: 0 }, programming: { task_count: 0, completed: 0, total: 0 }, assessment: { task_count: 1, completed: 0, total: 1 } } },
      { id: 4, title: "第四章 未开放", order_index: 4, open_classrooms: 0, target_students: 0, stages: { reading: { task_count: 1, completed: 0, total: 0 }, objective: { task_count: 0, completed: 0, total: 0 }, programming: { task_count: 0, completed: 0, total: 0 }, assessment: { task_count: 1, completed: 0, total: 0 } } },
      { id: 5, title: "第五章", order_index: 5, open_classrooms: 1, target_students: 1, stages: { reading: { task_count: 1, completed: 0, total: 1 }, objective: { task_count: 0, completed: 0, total: 0 }, programming: { task_count: 0, completed: 0, total: 0 }, assessment: { task_count: 1, completed: 0, total: 1 } } },
    ];
    const averages = chapters.map((ch) => ({
      activity_id: `exam-${ch.id}`,
      title: `${ch.title}测验`,
      chapter_id: ch.id,
      chapter_title: ch.title,
      expected_students: ch.open_classrooms > 0 ? 1 : 0,
      tested_students: 0,
      graded_students: 0,
      average_score: null,
      pass_count: 0,
      pass_rate: null,
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          makeOverview({
            scope: { classroom_id: 11, scope: "active", room_count: 1, archived_only: false },
            totals: { classrooms: 1, students: 1, chapters: 5, materials: 5, points: 10, questions: 20 },
            classrooms: [makeOverview().classrooms[0]],
            chapters,
            assessment_summary: {
              expected: 4,
              submitted: 0,
              graded: 0,
              grading: 0,
              attention: 0,
              average_score: null,
              pass_count: 0,
            },
            assessment_averages: averages,
          }),
        ),
      ),
    );

    render(<InsightsPage courseId={9} courseName="Python 程序设计" scope={{ kind: "room", id: 11 }} />);

    // Concise label avoids single-character wrap at 1280px
    const reqDesc = await screen.findByText("开放必做完成率");
    expect(reqDesc).toBeVisible();
    expect(reqDesc.className).toContain("whitespace-nowrap");
    expect(screen.queryByText("开放必做总完成率")).not.toBeInTheDocument();

    // KPI and Assessments card reconcile opened (4) vs published (5) exams clearly
    expect(screen.getByText("0 / 4 份（0%）")).toBeVisible();
    expect(screen.getByText("已开放 4 / 已发布 5 场测验")).toBeVisible();
    expect(screen.getByText("已开放 4 / 已发布 5 场")).toBeVisible();
    expect(
      screen.getByText("已开放 4 场测验暂无出分；另 1 场已发布测验所属章节尚未开放。"),
    ).toBeVisible();
  });

  it("harmonizes KPI progress bar colors and separates objective practice from unit assessment hues in chapter overview", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(makeOverview())),
    );

    const { container } = render(<InsightsPage courseId={9} courseName="Python 程序设计" />);
    await screen.findByText("章节推进总览");

    // Card 1 progress bar softened from harsh bg-primary to slate blue
    const coverageBar = screen.getByRole("progressbar", { name: "活跃学生覆盖率" });
    const coverageIndicator = coverageBar.querySelector('[data-slot="progress-indicator"]') as HTMLElement;
    expect(coverageIndicator.className).toContain("bg-slate-500/85");
    expect(coverageIndicator.className).not.toContain("bg-primary");

    const reqBar = screen.getByRole("progressbar", { name: "开放必做完成率" });
    expect(reqBar.querySelector('[data-slot="progress-indicator"]')?.className).toContain("bg-teal-600/80");

    const examBar = screen.getByRole("progressbar", { name: "测验交卷率" });
    expect(examBar.querySelector('[data-slot="progress-indicator"]')?.className).toContain("bg-amber-500/80");

    // 4-stage chapter chart defines 4 distinct hues separating 客观练习 (indigo) & 单元测验 (amber gold)
    const chartEl = container.querySelector('[data-slot="chart"]') as HTMLElement;
    expect(chartEl).not.toBeNull();
    const readingColor = chartEl.style.getPropertyValue("--color-reading");
    const objectiveColor = chartEl.style.getPropertyValue("--color-objective");
    const programmingColor = chartEl.style.getPropertyValue("--color-programming");
    const assessmentColor = chartEl.style.getPropertyValue("--color-assessment");
    expect(new Set([readingColor, objectiveColor, programmingColor, assessmentColor]).size).toBe(4);
    expect(objectiveColor).toContain("276");
    expect(assessmentColor).toContain("78");
  });
});
