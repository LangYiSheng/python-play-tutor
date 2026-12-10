import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssistantStatsPage } from "@/features/analytics/assistant-stats-page";
import { ReplyMarkdown } from "@/features/analytics/assistant/reply-markdown";
import type { AssistantStatsReport } from "@/features/analytics/assistant/types";
import { StackedDayBars } from "@/features/analytics/charts/stacked-day-bars";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState({}, "", "/teacher/assistant-stats?course=9");
});

function makeBase(url: string): AssistantStatsReport {
  const p = new URL(url, location.origin).searchParams;
  const view = (p.get("view") ?? "overview") as AssistantStatsReport["view"];
  const room = p.get("classroom_id") ? Number(p.get("classroom_id")) : null;
  const scope = (p.get("scope") ?? "active") as "active" | "all";
  const base: AssistantStatsReport = {
    course_id: 9,
    classroom_id: room,
    scope,
    scene: "all",
    view,
    classrooms: [
      { id: 1, name: "软件一班", status: "active" },
      { id: 2, name: "软件二班", status: "active" },
    ],
    chapter_options: [{ id: 1, title: "第一章 变量", order_index: 1 }],
    summary: {
      total_questions: 24,
      total_sessions: 8,
      asking_students: 6,
      enrolled_asking_students: 6,
      learning_questions: 16,
      practice_questions: 8,
      inline_exercise_questions: 4,
      roster_students: 20,
      recent_7d_questions: 10,
      page_hotspot_count: 12,
      question_hotspot_count: 5,
    },
  };

  if (view === "overview") {
    return {
      ...base,
      trend: {
        granularity: "day",
        items: [
          { start: "2026-12-02", learning: 2, inline: 1, practice: 1, students: 2 },
          { start: "2026-12-03", learning: 3, inline: 0, practice: 2, students: 3 },
        ],
      },
      chapters: [
        { chapter_id: 1, chapter_title: "第一章 变量", chapter_order: 1, question_count: 24, student_count: 6 },
      ],
      page_hotspots: [
        {
          material_id: 5,
          material_title: "第一章讲义",
          page_no: 4,
          chapter_title: "第一章 变量",
          question_count: 6,
          student_count: 3,
          session_count: 3,
        },
      ],
      question_hotspots: [],
    };
  }
  if (view === "pages") {
    const mid = p.get("material_id") ? Number(p.get("material_id")) : null;
    return {
      ...base,
      materials: [
        {
          material_id: 5,
          material_title: "超长讲义",
          chapter_id: 1,
          chapter_title: "第一章 变量",
          question_count: 12,
          student_count: 4,
          page_count: 2,
          total_pages: 150,
        },
      ],
      page_histogram: mid
        ? [
            { page_no: 4, question_count: 6, student_count: 3 },
            { page_no: 80, question_count: 3, student_count: 2 },
          ]
        : null,
      page_items: {
        total: 1,
        page: 1,
        size: 10,
        items: [
          {
            material_id: 5,
            material_title: "超长讲义",
            page_no: 4,
            chapter_id: 1,
            chapter_title: "第一章 变量",
            question_count: 6,
            student_count: 3,
            session_count: 3,
            last_asked_at: "2026-12-03T02:00:00Z",
          },
        ],
      },
    };
  }
  if (view === "questions") {
    return {
      ...base,
      question_items: {
        total: 2,
        page: 1,
        size: 10,
        items: [
          {
            question_id: "q-shared",
            question_title: "循环边界题",
            question_kind: "single_choice",
            source: "inline",
            activity_id: null,
            activity_title: null,
            material_id: 5,
            page_no: 4,
            chapter_id: 1,
            chapter_title: "第一章 变量",
            question_count: 5,
            student_count: 3,
            session_count: 3,
            last_asked_at: "2026-12-03T02:00:00Z",
          },
          {
            question_id: "q-shared",
            question_title: "循环边界题",
            question_kind: "single_choice",
            source: "practice",
            activity_id: "act-1",
            activity_title: "第一章练习",
            material_id: null,
            page_no: null,
            chapter_id: 1,
            chapter_title: "第一章 变量",
            question_count: 3,
            student_count: 2,
            session_count: 2,
            last_asked_at: "2026-12-03T01:00:00Z",
          },
        ],
      },
    };
  }
  if (view === "students") {
    return {
      ...base,
      buckets: [
        { key: "1", label: "1 次", count: 2 },
        { key: "2-5", label: "2–5 次", count: 3 },
        { key: "6-10", label: "6–10 次", count: 1 },
        { key: "11-20", label: "11–20 次", count: 0 },
        { key: "20+", label: "20 次以上", count: 0 },
      ],
      student_items: {
        total: 1,
        page: 1,
        size: 10,
        items: [
          {
            user_id: 101,
            student_id: "2026001",
            name: "张三",
            classroom_id: 1,
            classroom_name: "软件一班",
            question_count: 6,
            session_count: 2,
            learning_count: 4,
            practice_count: 2,
            inline_count: 1,
            last_asked_at: "2026-12-03T02:00:00Z",
          },
        ],
      },
    };
  }
  return {
    ...base,
    messages: {
      total: 1,
      page: 1,
      size: 10,
      items: [
        {
          id: "m-1",
          session_id: "s-1",
          created_at: "2026-12-03T02:00:00Z",
          user_id: 101,
          student_id: "2026001",
          student_name: "张三",
          classroom_id: 1,
          classroom_name: "软件一班",
          scene: "learning",
          material_id: 5,
          material_title: "超长讲义",
          page_no: 4,
          activity_id: null,
          activity_title: null,
          question_id: "q-shared",
          question_title: "循环边界题",
          is_inline_exercise: true,
          content: "请问第 4 页的切片为什么不含右端点？",
          reply: "Python 切片采用左闭右开区间，这样 s[a:b] 的长度恰好是 b - a，拼接 s[:k] + s[k:] 也不会重复边界元素。",
          reply_status: "complete",
        },
      ],
    },
  };
}

describe("AssistantStatsPage 5-tab redesign (F-A01..F-A09)", () => {
  it("F-A01, F-A02, F-A03, F-A06, F-A08: fetches per-view, caches visited tabs, removes disclaimers, drills from 150-page strip and returns stably", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return Response.json(makeBase(url));
      }),
    );
    const user = userEvent.setup();
    render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);

    // F-A02: KPI shows avg, recent 7d, coverage — no mechanical disclaimers
    expect(await screen.findByText(/人均 4.0 条 · 近 7 天 10 条/)).toBeVisible();
    expect(screen.getByText(/占在籍 20 人的 30%/)).toBeVisible();
    expect(document.body.textContent).not.toContain("不计翻页与走路");
    expect(document.body.textContent).not.toContain("已排除教师体验账号");
    expect(urls[0]).toContain("view=overview");

    // Switch to Pages tab -> selects material -> F-A08 renders 150 bars
    await user.click(screen.getByRole("tab", { name: /课件页码/ }));
    expect((await screen.findAllByText("超长讲义"))[0]).toBeVisible();
    await user.click(screen.getByRole("button", { name: /超长讲义/ }));
    await waitFor(() => expect(document.querySelectorAll("[data-page-bar]").length).toBe(150));

    // F-A03: drill into messages from page row & return to pages tab without refetching cached view (F-A01 & F-A06)
    const pageCallsBeforeDrill = urls.filter((u) => u.includes("view=pages")).length;
    await user.click(screen.getByRole("button", { name: "查看原文" }));
    expect(await screen.findByText("请问第 4 页的切片为什么不含右端点？")).toBeVisible();
    expect(screen.getByText(/课件页：超长讲义 · 第 4 页/)).toBeVisible();
    expect(urls.some((u) => u.includes("view=messages") && u.includes("material_id=5") && u.includes("page_no=4"))).toBe(true);

    // Click student name in messages -> appends student drilldown (F-A05)
    await user.click(screen.getByRole("button", { name: "张三" }));
    await waitFor(() =>
      expect(urls.some((u) => u.includes("student_id=101") && u.includes("material_id=5"))).toBe(true),
    );

    // Return to pages tab -> hits in-scope cache, zero extra pages request
    await user.click(screen.getByRole("button", { name: /返回课件页码/ }));
    expect(await screen.findByText(/页码热度条带/)).toBeVisible();
    expect(urls.filter((u) => u.includes("view=pages")).length).toBe(pageCallsBeforeDrill);
  });

  it("F-A04 & F-A07 & F-A09: distinguishes inline/practice questions, clears drilldowns on scope switch, and drills date trend", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return Response.json(makeBase(url));
      }),
    );
    const user = userEvent.setup();
    const { rerender } = render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);

    // F-A09: click trend bar -> drills into messages with date_from & date_to
    const dayBar = await screen.findByRole("button", { name: /2026-12-03：共 5 条提问/ });
    await user.click(dayBar);
    await waitFor(() =>
      expect(urls.some((u) => u.includes("view=messages") && u.includes("date_from=2026-12-03"))).toBe(true),
    );
    expect(screen.getByText(/日期：2026-12-03/)).toBeVisible();

    // F-A07: scope switch clears drilldown chips while keeping current tab
    rerender(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 2 }} />);
    await waitFor(() => expect(screen.queryByText(/日期：2026-12-03/)).not.toBeInTheDocument());
    expect(screen.getByRole("tab", { name: /提问原文/ })).toHaveAttribute("aria-selected", "true");

    // F-A04: questions tab shows both inline & practice rows for same question_id
    await user.click(screen.getByRole("tab", { name: /练习题目/ }));
    const buttons = await screen.findAllByRole("button", { name: "查看原文" });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0]);
    await waitFor(() =>
      expect(urls.some((u) => u.includes("question_id=q-shared") && u.includes("question_source=inline"))).toBe(true),
    );
  });

  it("P1-2, P1-3, P2-3, P2-4 & F-A09: enrolled coverage excludes withdrawn students, Back restores student A label, cross-page strip pinpoints page_no, clamps p_page=10001 and trend toggles", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const p = new URL(url, location.origin).searchParams;
        const view = p.get("view") ?? "overview";
        const base = makeBase(url);
        base.summary = {
          ...base.summary,
          asking_students: 2,
          enrolled_asking_students: 0,
          roster_students: 1,
        };
        if (view === "pages") {
          const pno = p.get("page_no");
          if (base.page_histogram) {
            base.page_histogram = [
              ...base.page_histogram,
              { page_no: 15, question_count: 2, student_count: 1 },
            ];
          }
          const pageItems = pno === "15"
            ? [
                {
                  material_id: 5,
                  material_title: "超长讲义",
                  page_no: 15,
                  chapter_id: 1,
                  chapter_title: "第一章",
                  question_count: 2,
                  student_count: 1,
                  session_count: 1,
                  last_asked_at: "2026-12-03T08:00:00Z",
                },
              ]
            : base.page_items!.items;
          base.page_items = {
            total: pno === "15" ? 1 : 25,
            page: Number(p.get("page") ?? 1),
            size: 10,
            items: Number(p.get("page") ?? 1) > 3 ? [] : pageItems,
          };
        }
        if (view === "students") {
          base.student_items = {
            total: 2,
            page: 1,
            size: 10,
            items: [
              {
                user_id: 101,
                student_id: "20260001",
                name: "甲同学",
                classroom_id: 1,
                classroom_name: "软件一班",
                question_count: 6,
                session_count: 2,
                learning_count: 4,
                practice_count: 2,
                inline_count: 1,
                last_asked_at: "2026-12-03T08:00:00Z",
              },
              {
                user_id: 102,
                student_id: "20260002",
                name: "乙同学",
                classroom_id: 1,
                classroom_name: "软件一班",
                question_count: 4,
                session_count: 1,
                learning_count: 2,
                practice_count: 2,
                inline_count: 0,
                last_asked_at: "2026-12-02T08:00:00Z",
              },
            ],
          };
        }
        if (view === "messages") {
          const sid = Number(p.get("student_id") ?? 0);
          base.messages = {
            total: 1,
            page: 1,
            size: 10,
            items: [
              {
                id: `m-${sid || 1}`,
                session_id: "s-1",
                created_at: "2026-12-03T08:00:00Z",
                user_id: sid || 101,
                student_id: sid === 102 ? "20260002" : "20260001",
                student_name: sid === 102 ? "乙同学" : "甲同学",
                classroom_id: 1,
                classroom_name: "软件一班",
                scene: "learning",
                material_id: 5,
                material_title: "超长讲义",
                page_no: 4,
                activity_id: null,
                activity_title: null,
                question_id: null,
                question_title: null,
                is_inline_exercise: false,
                content: sid === 102 ? "乙同学的提问" : "甲同学的提问",
              },
            ],
          };
        }
        return Response.json(base);
      }),
    );

    const user = userEvent.setup();
    history.replaceState({}, "", "/teacher/assistant-stats?course=9&tab=overview");
    render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);

    // P1-2: 2 withdrawn asking students, 1 unasked enrolled -> 0% coverage (never 200%)
    expect(await screen.findByText(/占在籍 1 人的 0%（含 2 名已退班）/)).toBeVisible();

    // F-A09: toggle trend 7天 and 全部
    await user.click(screen.getByRole("combobox", { name: "趋势时间范围" }));
    await user.click(await screen.findByRole("option", { name: "近 7 天" }));
    await waitFor(() => expect(urls.some((u) => u.includes("trend=7"))).toBe(true));
    await user.click(screen.getByRole("combobox", { name: "趋势时间范围" }));
    await user.click(await screen.findByRole("option", { name: "全部" }));
    await waitFor(() => expect(urls.some((u) => u.includes("trend=all"))).toBe(true));

    // P1-2 & P1-3: Students tab shows 未提问 1 人; drill 甲同学 then 乙同学, then popstate back to 甲同学 -> shows 甲同学 label!
    await user.click(screen.getByRole("tab", { name: /学生/ }));
    expect(await screen.findByText("未提问 1 人")).toBeVisible();
    const drillBtns = await screen.findAllByRole("button", { name: "查看原文" });
    await user.click(drillBtns[0]);
    expect(await screen.findByText(/学生：甲同学（20260001）/)).toBeVisible();
    const urlA = location.href;

    await user.click(screen.getByRole("tab", { name: /学生/ }));
    const drillBtns2 = await screen.findAllByRole("button", { name: "查看原文" });
    await user.click(drillBtns2[1]);
    expect(await screen.findByText(/学生：乙同学（20260002）/)).toBeVisible();

    // Simulate browser back to Student A URL
    history.replaceState(history.state, "", urlA);
    fireEvent(window, new PopStateEvent("popstate", { state: history.state }));
    expect(await screen.findByText(/学生：甲同学（20260001）/)).toBeVisible();
    expect(screen.queryByText(/学生：乙同学/)).not.toBeInTheDocument();

    // P2-3: Pages tab -> select material -> click page 15 bar (not in current table page 1) -> requests page_no=15 and shows chip
    await user.click(screen.getByRole("tab", { name: /课件页码/ }));
    expect((await screen.findAllByText("超长讲义"))[0]).toBeVisible();
    await user.click(screen.getByRole("button", { name: /超长讲义/ }));
    const bar15 = await screen.findByRole("button", { name: /第 15 页/ });
    await user.click(bar15);
    await waitFor(() =>
      expect(urls.some((u) => u.includes("view=pages") && u.includes("page_no=15"))).toBe(true),
    );
    expect(await screen.findByText("已定位：第 15 页")).toBeVisible();
  });

  it("P2-4: clamps out-of-range URL p_page=10001 to 10000, auto-resets when empty, and canonicalizes URL when rows exist", async () => {
    const urls: string[] = [];
    let hasRows = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const base = makeBase(url);
        base.page_items = hasRows
          ? { total: 200000, page: 10000, size: 10, items: base.page_items!.items }
          : { total: 0, page: Number(new URL(url, location.origin).searchParams.get("page") ?? 1), size: 10, items: [] };
        return Response.json(base);
      }),
    );

    history.replaceState({}, "", "/teacher/assistant-stats?course=9&tab=pages&p_page=10001");
    const { unmount } = render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);
    await waitFor(() => expect(urls.some((u) => u.includes("page=10000"))).toBe(true));
    expect(urls.some((u) => u.includes("page=10001"))).toBe(false);
    expect(location.search).not.toContain("p_page=10001");
    await waitFor(() => expect(urls.some((u) => u.includes("page=1&size=10"))).toBe(true));
    unmount();

    hasRows = true;
    history.replaceState({}, "", "/teacher/assistant-stats?course=9&tab=pages&p_page=10001");
    render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);
    await waitFor(() => expect(location.search).toBe("?course=9&tab=pages&p_page=10000"));
    expect(await screen.findByRole("button", { name: "下一页" })).toBeDisabled();
  });

  it("P1-3, P1-4, P1-2 edge, P2-3 search-clear & P2-4 Pager cap: blocks stale student after same-scope popstate, rejects missing room scope echo, clears pSearch on strip click, and caps Pager at 10000", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const p = new URL(url, location.origin).searchParams;
        const rid = p.get("classroom_id") ? Number(p.get("classroom_id")) : null;
        const base = makeBase(url);
        if (rid === 13) {
          // P1-4: missing scope field on room echo must fail validation
          const { scope: _omitted, ...broken } = base;
          void _omitted;
          return Response.json({ ...broken, classroom_id: 13 });
        }
        if (rid === 14) {
          // P1-2 edge: missing enrolled_asking_students never renders 200%
          base.summary = {
            ...base.summary,
            asking_students: 2,
            enrolled_asking_students: undefined,
            roster_students: 1,
          };
          return Response.json(base);
        }
        if (rid === 15) {
          // P1-2 edge: roster=0 with withdrawn asking students still surfaces withdrawn count
          base.summary = {
            ...base.summary,
            asking_students: 2,
            enrolled_asking_students: 0,
            roster_students: 0,
          };
          return Response.json(base);
        }
        if (p.get("view") === "pages") {
          if (base.page_histogram) {
            base.page_histogram = [
              ...base.page_histogram,
              { page_no: 15, question_count: 2, student_count: 1 },
            ];
          }
          base.page_items = {
            total: 200000,
            page: Number(p.get("page") ?? 1),
            size: 10,
            items: base.page_items!.items,
          };
        }
        return Response.json(base);
      }),
    );

    const user = userEvent.setup();
    // P1-3: start on room 11, student 1 -> same-scope popstate to student 2 -> manually switch to room 12
    history.replaceState({}, "", "/teacher/assistant-stats?course=9&classroom_id=11&tab=messages&m_student=1");
    const { rerender } = render(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 11 }} />);
    await waitFor(() =>
      expect(urls.some((u) => u.includes("classroom_id=11") && u.includes("student_id=1"))).toBe(true),
    );

    history.replaceState({}, "", "/teacher/assistant-stats?course=9&classroom_id=11&tab=messages&m_student=2");
    fireEvent(window, new PopStateEvent("popstate", { state: {} }));
    await waitFor(() =>
      expect(urls.some((u) => u.includes("classroom_id=11") && u.includes("student_id=2"))).toBe(true),
    );

    // Manual switch to classroom 12 (strip m_student from URL as App.tsx does) -> MUST NOT request classroom_id=12&student_id=2
    history.replaceState({}, "", "/teacher/assistant-stats?course=9&classroom_id=12&tab=messages");
    rerender(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 12 }} />);
    await waitFor(() => expect(urls.some((u) => u.includes("classroom_id=12"))).toBe(true));
    expect(
      urls.some((u) => u.includes("classroom_id=12") && u.includes("student_id=2")),
    ).toBe(false);

    // P2-3 & P2-4: go to Pages tab with stale pSearch="第1页" and pPage=10000 -> Next disabled; click bar 15 clears pSearch!
    history.replaceState(
      {},
      "",
      "/teacher/assistant-stats?course=9&classroom_id=12&tab=pages&p_material=5&p_search=%E7%AC%AC1%E9%A1%B5&p_page=10000",
    );
    fireEvent(window, new PopStateEvent("popstate", { state: {} }));
    const nextBtn = await screen.findByRole("button", { name: "下一页" });
    expect(nextBtn).toBeDisabled();
    const bar15 = await screen.findByRole("button", { name: /第 15 页/ });
    await user.click(bar15);
    await waitFor(() =>
      expect(
        urls.some(
          (u) =>
            u.includes("view=pages") &&
            u.includes("page_no=15") &&
            !u.includes("search="),
        ),
      ).toBe(true),
    );

    // P1-4: room 13 missing scope echo -> rejected with alert
    rerender(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 13 }} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("统计范围与返回数据不一致");

    // P1-2 edge: room 14 missing enrolled_asking_students -> shows unavailable, never 200%
    rerender(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 14 }} />);
    expect(await screen.findByText("在籍覆盖率暂不可用")).toBeVisible();
    expect(document.body.textContent).not.toContain("200%");

    // P1-2 edge: room 15 roster=0 with 2 withdrawn asking students -> shows withdrawn count
    rerender(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 15 }} />);
    expect(await screen.findByText("当前范围暂无在籍学生（含 2 名已退班）")).toBeVisible();
  });

  it("opens a Sheet drawer displaying the full AI assistant reply when clicking a message row and closes on scope switch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const base = makeBase(url);
        const p = new URL(url, location.origin).searchParams;
        if (p.get("view") === "messages") {
          base.messages = {
            total: 2,
            page: 1,
            size: 10,
            items: [
              ...base.messages!.items,
              {
                id: "m-2",
                session_id: "s-2",
                created_at: "2026-12-03T01:00:00Z",
                user_id: 102,
                student_id: "2026002",
                student_name: "李四",
                classroom_id: 1,
                classroom_name: "软件一班",
                scene: "practice",
                material_id: null,
                material_title: null,
                page_no: null,
                activity_id: "act-1",
                activity_title: "第一章练习",
                question_id: "q-shared",
                question_title: "循环边界题",
                is_inline_exercise: false,
                content: "为什么这题超时了？",
                reply: null,
                reply_status: "failed",
              },
            ],
          };
        }
        return Response.json(base);
      }),
    );

    const user = userEvent.setup();
    history.replaceState({}, "", "/teacher/assistant-stats?course=9&tab=messages");
    const { rerender } = render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);

    // Enlarged 24px KPI CardTitle
    const totalQuestionsTitle = (await screen.findByText("24 条")).closest('[data-slot="card-title"]');
    expect(totalQuestionsTitle?.className).toContain("group-data-[size=sm]/card:text-2xl");

    // Click 查看回复 on first message -> Sheet opens with student question and AI reply
    const viewButtons = await screen.findAllByRole("button", { name: "查看回复" });
    await user.click(viewButtons[0]);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("师生问答详情");
    expect(dialog).toHaveTextContent("请问第 4 页的切片为什么不含右端点？");
    expect(dialog).toHaveTextContent("Python 切片采用左闭右开区间");

    // Close and inspect failed/missing reply row
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(viewButtons[1]);
    const failedDialog = await screen.findByRole("dialog");
    expect(failedDialog).toHaveTextContent("回复失败");
    expect(failedDialog).toHaveTextContent("本次助教回复未正常完成");

    // Switching classroom scope automatically closes open Sheet
    rerender(<AssistantStatsPage courseId={9} scope={{ kind: "room", id: 2 }} />);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("enforces compact column widths, clamps long location/question cells, and renders Markdown Python replies in Sheet", async () => {
    const longMaterial =
      "第 02 章 Python 程序设计与变量命名规范进阶综合讲义（2026秋季修订版）";
    const longQuestionTitle = "变量命名与切片右端点边界条件综合练习题";
    const longStudentQuestion =
      "老师，为什么我在循环里用切片截取列表元素的时候，最后一位总是取不到，而且改成负步长之后顺序全反过来了，这里边界到底是怎么算的？";
    const markdownReply = [
      "### 切片边界规则",
      "",
      "在 Python 中，**切片**遵循左闭右开规则，比如 `s[a:b]` 包含 `a` 但不含 `b`。",
      "",
      "```python",
      'name = "Python"',
      "print(name[0:2])  # 输出 Py",
      "print(name[::-1]) # 倒序输出",
      "```",
      "",
      "- 省略起点默认从 `0` 开始",
      "- 负步长会从右向左遍历",
    ].join("\n");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const base = makeBase(url);
        const p = new URL(url, location.origin).searchParams;
        if (p.get("view") === "messages") {
          base.messages = {
            total: 1,
            page: 1,
            size: 10,
            items: [
              {
                ...base.messages!.items[0]!,
                material_title: longMaterial,
                question_title: longQuestionTitle,
                content: longStudentQuestion,
                reply: markdownReply,
                reply_status: "complete",
              },
            ],
          };
        }
        return Response.json(base);
      }),
    );

    const onOpenCoursewarePage = vi.fn();
    const user = userEvent.setup();
    history.replaceState({}, "", "/teacher/assistant-stats?course=9&tab=messages");
    render(
      <AssistantStatsPage
        courseId={9}
        scope={{ kind: "active" }}
        onOpenCoursewarePage={onOpenCoursewarePage}
      />,
    );

    const table = await screen.findByRole("table");
    expect(table.className).toContain("table-fixed");
    expect(table.className).toContain("min-w-[830px]");

    const cols = Array.from(table.querySelectorAll("colgroup col"));
    expect(cols.map((c) => c.className)).toEqual([
      "w-[124px]",
      "w-[144px]",
      "w-[220px]",
      "min-w-[260px]",
      "w-[78px]",
    ]);

    const sceneHead = screen.getByRole("columnheader", { name: "场景与位置" });
    expect(sceneHead.className).toContain("w-[220px]");
    expect(sceneHead.className).toContain("max-w-[240px]");

    const questionHead = screen.getByRole("columnheader", { name: "提问原文" });
    expect(questionHead.className).toContain("min-w-[260px]");

    const actionHead = screen.getByRole("columnheader", { name: "操作" });
    expect(actionHead.className).toContain("w-[78px]");

    const fullLocation = `${longMaterial} · ${longQuestionTitle}`;
    const locationNode = screen.getByText(fullLocation);
    expect(locationNode).toHaveAttribute("title", fullLocation);
    expect(locationNode.className).toContain("line-clamp-2");
    expect(locationNode.className).toContain("break-words");
    expect(locationNode.closest("td")?.className).toContain("whitespace-normal");
    expect(locationNode.closest("td")?.className).toContain("max-w-[240px]");

    const previewSpan = screen.getByText(longStudentQuestion);
    expect(previewSpan.className).toContain("line-clamp-3");
    expect(previewSpan.className).toContain("break-words");

    const viewBtn = screen.getByRole("button", { name: "查看回复" });
    expect(viewBtn).toHaveTextContent("查看");

    // Clicking nested courseware page button triggers page navigation without opening Sheet
    await user.click(screen.getByRole("button", { name: /第 4 页/ }));
    expect(onOpenCoursewarePage).toHaveBeenCalledWith(5, 4);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Clicking the table row itself opens the Sheet drawer with formatted Markdown reply
    const bodyRow = table.querySelector("tbody tr")!;
    await user.click(bodyRow.querySelector("td")!);
    const dialog = await screen.findByRole("dialog");

    // Sticky drawer layout + initial focus stabilized on close button (never bottom courseware action)
    expect(dialog.className).toContain("overflow-hidden");
    expect(dialog.className).toContain("p-0");
    const header = dialog.querySelector('[data-slot="sheet-header"]') as HTMLElement;
    expect(header.className).toContain("shrink-0");
    const closeBtn = within(dialog).getByRole("button", { name: "关闭抽屉" });
    const coursewareBtn = within(dialog).getByRole("button", { name: /打开对应课件页/ });
    await waitFor(() => expect(document.activeElement).toBe(closeBtn));
    expect(document.activeElement).not.toBe(coursewareBtn);

    const mdRoot = dialog.querySelector('[data-slot="reply-markdown"]') as HTMLElement;
    expect(mdRoot).not.toBeNull();
    expect(within(mdRoot).getByRole("heading", { name: "切片边界规则" })).toBeVisible();
    expect(mdRoot.querySelector("strong")?.textContent).toBe("切片");
    expect(Array.from(mdRoot.querySelectorAll("p code")).map((el) => el.textContent)).toEqual([
      "s[a:b]",
      "a",
      "b",
    ]);
    expect(mdRoot.querySelector('[data-slot="code-language"]')?.textContent).toBe("python");
    const pre = mdRoot.querySelector("pre")!;
    expect(pre.className).toContain("overflow-x-auto");
    expect(pre.textContent).toContain('name = "Python"');
    expect(pre.textContent).toContain("print(name[0:2])");
    expect(mdRoot.querySelectorAll("ul li")).toHaveLength(2);
    expect(mdRoot.textContent).not.toContain("**切片**");
    expect(mdRoot.textContent).not.toContain("```python");
  });

  it("places global filters above KPI cards, deduplicates scene breakdown numbers with color dots, aligns trend & sparse page strip with Y-axis/labels/legend, and uses 打开课件页", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const base = makeBase(url);
        const p = new URL(url, location.origin).searchParams;
        if (p.get("view") === "pages") {
          const mid = p.get("material_id") ? Number(p.get("material_id")) : null;
          base.materials = [
            {
              material_id: 5,
              material_title: "精简四页讲义.pdf",
              chapter_id: 1,
              chapter_title: "第一章 变量",
              question_count: 5,
              student_count: 3,
              page_count: 2,
              total_pages: 4,
            },
          ];
          base.page_histogram = mid
            ? [
                { page_no: 2, question_count: 4, student_count: 2 },
                { page_no: 4, question_count: 1, student_count: 1 },
              ]
            : null;
          base.page_items = {
            total: 1,
            page: 1,
            size: 10,
            items: [
              {
                material_id: 5,
                material_title: "精简四页讲义.pdf",
                page_no: 2,
                chapter_id: 1,
                chapter_title: "第一章 变量",
                question_count: 4,
                student_count: 2,
                session_count: 2,
                last_asked_at: "2026-12-03T02:00:00Z",
              },
            ],
          };
        }
        return Response.json(base);
      }),
    );

    const onOpenCoursewarePage = vi.fn();
    const user = userEvent.setup();
    const { container } = render(
      <AssistantStatsPage
        courseId={9}
        scope={{ kind: "active" }}
        onOpenCoursewarePage={onOpenCoursewarePage}
      />,
    );

    // 1. Global filters sit ABOVE KPI cards (consistent with MistakesPage)
    expect(await screen.findByText("累计提问")).toBeVisible();
    const filters = container.querySelector('[data-slot="assistant-global-filters"]') as HTMLElement;
    const kpis = container.querySelector('[data-slot="assistant-kpis"]') as HTMLElement;
    expect(filters).not.toBeNull();
    expect(kpis).not.toBeNull();
    expect(filters.compareDocumentPosition(kpis) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // 2. Scene breakdown KPI card replaces repeated bottom numbers with compact color-dot legend
    const sceneLegend = container.querySelector('[data-slot="scene-breakdown-legend"]') as HTMLElement;
    expect(sceneLegend).not.toBeNull();
    expect(sceneLegend.textContent).toContain("课件阅读");
    expect(sceneLegend.textContent).toContain("随堂练习");
    expect(sceneLegend.textContent).toContain("练习辅导");
    expect(sceneLegend.textContent).not.toMatch(/\d/);
    expect(sceneLegend.querySelectorAll(".rounded-full")).toHaveLength(3);

    // 3. Trend chart aligns left (never centered into middle of wide card) with capped bar width
    const trendSvg = screen.getByRole("group", { name: /提问趋势柱状图/ });
    expect(trendSvg).toHaveAttribute("preserveAspectRatio", "xMinYMid meet");
    const trendBars = Array.from(trendSvg.querySelectorAll('rect[fill^="var(--chart-"]'));
    expect(trendBars.length).toBeGreaterThan(0);
    for (const bar of trendBars) {
      expect(Number(bar.getAttribute("width"))).toBeLessThanOrEqual(32);
    }

    // 4. Switch to Pages tab -> select sparse 4-page deck -> verify Y-axis, value labels, hotspot legend & 打开课件页
    await user.click(screen.getByRole("tab", { name: /课件页码/ }));
    await user.click(await screen.findByRole("button", { name: /精简四页讲义\.pdf/ }));

    const stripSvg = await screen.findByRole("group", { name: "课件页码提问热度条带，共 4 页" });
    expect(stripSvg).toHaveAttribute("preserveAspectRatio", "xMinYMid meet");
    expect(stripSvg.querySelectorAll("[data-y-tick]").length).toBeGreaterThanOrEqual(2);
    expect(stripSvg.querySelector('[data-page-value="2"]')?.textContent).toBe("4");
    expect(stripSvg.querySelector('[data-page-value="4"]')?.textContent).toBe("1");
    expect(stripSvg.querySelector('[data-hotspot-dot="2"]')).not.toBeNull();

    const stripLegend = container.querySelector('[data-slot="page-strip-legend"]') as HTMLElement;
    expect(stripLegend).not.toBeNull();
    expect(stripLegend).toHaveTextContent("单页提问次数");
    expect(stripLegend).toHaveTextContent("高关注 / 热点提问页");

    // Button copy updated from 打开 PPT 页 -> 打开课件页
    expect(screen.queryByRole("button", { name: /打开 PPT 页/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /打开课件页/ }));
    expect(onOpenCoursewarePage).toHaveBeenCalledWith(5, 2);
  });

  it("removes zero-question trend dates from keyboard Tab order, renders visible SVG focus rings for interactive bars, and uses ArrowRight for same-page hotspot drilldown links", async () => {
    const onSelectBucket = vi.fn();
    const user = userEvent.setup();
    const trendHarness = render(
      <div>
        <button type="button">图表前控件</button>
        <StackedDayBars
          granularity="day"
          onSelectBucket={onSelectBucket}
          items={[
            { start: "2026-12-01", learning: 0, inline: 0, practice: 0, students: 0 },
            { start: "2026-12-02", learning: 2, inline: 1, practice: 0, students: 2 },
            { start: "2026-12-03", learning: 0, inline: 0, practice: 0, students: 0 },
            { start: "2026-12-04", learning: 0, inline: 0, practice: 2, students: 1 },
            { start: "2026-12-05", learning: 0, inline: 0, practice: 0, students: 0 },
          ]}
        />
        <button type="button">图表后控件</button>
      </div>,
    );

    const zeroDay1 = screen.getByRole("img", { name: /2026-12-01：共 0 条提问/ });
    const zeroDay3 = screen.getByRole("img", { name: /2026-12-03：共 0 条提问/ });
    const zeroDay5 = screen.getByRole("img", { name: /2026-12-05：共 0 条提问/ });
    expect(zeroDay1).not.toHaveAttribute("tabindex");
    expect(zeroDay3).not.toHaveAttribute("tabindex");
    expect(zeroDay5).not.toHaveAttribute("tabindex");
    expect(zeroDay1.querySelector('[data-slot="trend-focus-ring"]')).toBeNull();

    const activeDay2 = screen.getByRole("button", { name: /2026-12-02：共 3 条提问/ });
    const activeDay4 = screen.getByRole("button", { name: /2026-12-04：共 2 条提问/ });
    expect(activeDay2).toHaveAttribute("tabindex", "0");
    expect(activeDay4).toHaveAttribute("tabindex", "0");

    const focusRing2 = activeDay2.querySelector('[data-slot="trend-focus-ring"]');
    expect(focusRing2).not.toBeNull();
    expect(focusRing2?.getAttribute("stroke")).toBe("var(--primary)");
    expect(focusRing2?.getAttribute("class")).toContain("group-focus-visible/slot:opacity-100");

    // Tab traversal visits ONLY non-zero dates, drills on Enter & Space, then exits cleanly to next control
    const beforeBtn = screen.getByRole("button", { name: "图表前控件" });
    const afterBtn = screen.getByRole("button", { name: "图表后控件" });
    beforeBtn.focus();
    expect(document.activeElement).toBe(beforeBtn);

    await user.tab();
    expect(document.activeElement).toBe(activeDay2);
    await user.keyboard("{Enter}");
    expect(onSelectBucket).toHaveBeenNthCalledWith(1, "2026-12-02", "2026-12-02");

    await user.tab();
    expect(document.activeElement).toBe(activeDay4);
    await user.keyboard(" ");
    expect(onSelectBucket).toHaveBeenNthCalledWith(2, "2026-12-04", "2026-12-04");

    await user.tab();
    expect(document.activeElement).toBe(afterBtn);
    trendHarness.unmount();

    // Overview hotspot card's two same-page "查看全部" buttons use ArrowRight (not external ArrowUpRight)
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => Response.json(makeBase(url))),
    );
    render(<AssistantStatsPage courseId={9} scope={{ kind: "active" }} />);
    const viewAllBtns = await screen.findAllByRole("button", { name: "查看全部" });
    expect(viewAllBtns).toHaveLength(2);
    for (const btn of viewAllBtns) {
      expect(btn.querySelector("svg.lucide-arrow-right")).not.toBeNull();
      expect(btn.querySelector("svg.lucide-arrow-up-right")).toBeNull();
    }

    // Clicking first "查看全部" switches in-page to 课件页码 tab
    await user.click(viewAllBtns[0]!);
    expect(screen.getByRole("tab", { name: /课件页码/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("ReplyMarkdown safe rendering", () => {
  it("renders paragraphs, headings, lists, inline code/bold, Python code fences, and preserves Python identifiers", () => {
    const content = [
      "## 核心思路",
      "",
      "第一段第一行",
      "第一段第二行，包含 **使用 `range()` 函数** 与 `__init__` 以及 2 ** 3 + 4 ** 5。",
      "",
      "1. 先写循环骨架：",
      "```python",
      "for i in range(3):",
      "    print(i)",
      "```",
      "2. 再核对 `a ** 2` 的结果。",
      "",
      "- 检查缩进",
      "- 检查边界",
      "",
      "```python",
      "# 未闭合代码块也应安全渲染",
      "x = 42",
    ].join("\n");

    const { container } = render(<ReplyMarkdown content={content} />);
    const root = container.querySelector('[data-slot="reply-markdown"]') as HTMLElement;
    expect(root).not.toBeNull();

    // Compact heading
    expect(screen.getByRole("heading", { level: 3, name: "核心思路" })).toBeVisible();

    // Paragraph with hard line break, nested bold+code, intact Python dunder & exponent spaces
    const firstPara = root.querySelector("p")!;
    expect(firstPara.querySelector("br")).not.toBeNull();
    const strong = firstPara.querySelector("strong")!;
    expect(strong.textContent).toBe("使用 range() 函数");
    expect(strong.querySelector("code")?.textContent).toBe("range()");
    expect(firstPara.textContent).toContain("__init__");
    expect(firstPara.textContent).toContain("2 ** 3 + 4 ** 5");

    // Ordered lists preserve numbering across intervening code fence
    const orderedLists = root.querySelectorAll("ol");
    expect(orderedLists).toHaveLength(2);
    expect(orderedLists[0]).not.toHaveAttribute("start");
    expect(orderedLists[1]).toHaveAttribute("start", "2");
    expect(orderedLists[1]?.querySelector("code")?.textContent).toBe("a ** 2");

    // Unordered list
    expect(Array.from(root.querySelectorAll("ul li")).map((el) => el.textContent)).toEqual([
      "检查缩进",
      "检查边界",
    ]);

    // Fenced code blocks (closed & unclosed) preserve indentation and language labels
    const codeBlocks = root.querySelectorAll('[data-slot="code-block"]');
    expect(codeBlocks).toHaveLength(2);
    expect(codeBlocks[0]?.querySelector('[data-slot="code-language"]')?.textContent).toBe(
      "python",
    );
    expect(codeBlocks[0]?.querySelector("pre code")?.textContent).toBe(
      "for i in range(3):\n    print(i)",
    );
    expect(codeBlocks[1]?.querySelector("pre code")?.textContent).toBe(
      "# 未闭合代码块也应安全渲染\nx = 42",
    );
  });

  it("escapes HTML and XSS payloads without creating script, img, or anchor nodes", () => {
    const xssPayload = [
      '<script>alert("xss")</script>',
      '<img src=x onerror="alert(1)" />',
      "**[点击执行](javascript:alert(1))**",
      "",
      "```<script>alert(2)</script>",
      'print("<iframe src=javascript:alert(3)></iframe>")',
      "```",
    ].join("\n");

    const { container } = render(<ReplyMarkdown content={xssPayload} />);
    expect(container.querySelectorAll("script, img, iframe, a")).toHaveLength(0);
    expect(container.textContent).toContain('<script>alert("xss")</script>');
    expect(container.textContent).toContain('<img src=x onerror="alert(1)" />');
    expect(container.textContent).toContain("[点击执行](javascript:alert(1))");
    expect(container.textContent).toContain(
      'print("<iframe src=javascript:alert(3)></iframe>")',
    );
  });
});
