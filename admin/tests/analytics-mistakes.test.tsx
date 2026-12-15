import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuestionDetailSheet } from "@/features/analytics/mistakes/question-detail-sheet";
import { MistakesPage } from "@/features/analytics/mistakes-page";
import type { MistakeKnowledgePoint, MistakeQuestionItem, MistakesReport } from "@/features/analytics/mistakes/types";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState({}, "", "/teacher/mistakes?course=9");
});

function makePoint(id: number, overrides: Partial<MistakeKnowledgePoint> = {}): MistakeKnowledgePoint {
  return {
    knowledge_point_id: id,
    knowledge_point_title: `知识点${id}`,
    chapter_id: id <= 2 ? 1 : 2,
    chapter_title: id <= 2 ? "第一章 变量" : "第二章 循环",
    chapter_order: id <= 2 ? 1 : 2,
    retired: false,
    low_sample: false,
    material_id: 5,
    material_title: "第一章讲义",
    pages: [2],
    review_page_no: 2,
    total_attempts: 20,
    wrong_attempts: 8,
    error_rate: 40,
    learners: 10,
    wrong_learners: 5,
    question_count: 2,
    wrong_question_count: 2,
    first_wrong_learners: 5,
    unresolved_learners: 3,
    mastered_learners: 7,
    by_source: { inline: 4, practice: 4, assessment: 0 },
    rates: {
      pairs: 10,
      first_pass_pairs: 5,
      mastered_pairs: 7,
      first_wrong_pairs: 5,
      correctable_first_wrong_pairs: 5,
      corrected_pairs: 2,
      unresolved_pairs: 3,
      first_pass_rate: 50,
      final_mastery_rate: 70,
      correction_rate: 40,
    },
    by_source_rates: {
      inline: {
        pairs: 5,
        first_pass_pairs: 2,
        mastered_pairs: 4,
        first_wrong_pairs: 3,
        correctable_first_wrong_pairs: 3,
        corrected_pairs: 2,
        unresolved_pairs: 1,
        first_pass_rate: 40,
        final_mastery_rate: 80,
        correction_rate: 66.7,
      },
      practice: {
        pairs: 5,
        first_pass_pairs: 3,
        mastered_pairs: 3,
        first_wrong_pairs: 2,
        correctable_first_wrong_pairs: 2,
        corrected_pairs: 0,
        unresolved_pairs: 2,
        first_pass_rate: 60,
        final_mastery_rate: 60,
        correction_rate: 0,
      },
      assessment: {
        pairs: 0,
        first_pass_pairs: 0,
        mastered_pairs: 0,
        first_wrong_pairs: 0,
        correctable_first_wrong_pairs: 0,
        corrected_pairs: 0,
        unresolved_pairs: 0,
        first_pass_rate: null,
        final_mastery_rate: null,
        correction_rate: null,
      },
    },
    top_questions: [
      {
        question_id: `q-${id}-1`,
        title: `题目 ${id}-1`,
        kind: "single_choice",
        learners: 10,
        unresolved_learners: 3,
        first_pass_rate: 50,
      },
    ],
    ...overrides,
  };
}

function makeQuestion(id: string, kpId: number): MistakeQuestionItem {
  return {
    question_id: id,
    title: `题目 ${id.replace("q-", "")}`,
    kind: "single_choice",
    prompt: `完整题干 ${id}`,
    options: ["选项A", "选项B"],
    difficulty: "中",
    explanation: "解析内容",
    chapter_id: 1,
    chapter_title: "第一章 变量",
    knowledge_points: kpId > 0 ? [{ id: kpId, title: `知识点${kpId}` }] : [],
    material_id: 5,
    material_title: "第一章讲义",
    page_no: 2,
    total_attempts: 14,
    wrong_attempts: 6,
    error_rate: 42.9,
    learners: 10,
    accepted_learners: 7,
    wrong_learners: 5,
    appended_count: 1,
    sources: ["inline", "practice"],
    by_source: {
      inline: { attempts: 6, wrong: 3 },
      practice: { attempts: 8, wrong: 3 },
      assessment: { attempts: 0, wrong: 0 },
    },
    low_sample: false,
    first_wrong_learners: 5,
    unresolved_learners: 3,
    corrected_learners: 2,
    rates: {
      pairs: 10,
      first_pass_pairs: 5,
      mastered_pairs: 7,
      first_wrong_pairs: 5,
      correctable_first_wrong_pairs: 5,
      corrected_pairs: 2,
      unresolved_pairs: 3,
      first_pass_rate: 50,
      final_mastery_rate: 70,
      correction_rate: 40,
    },
    by_source_rates: {
      inline: {
        pairs: 5,
        first_pass_pairs: 2,
        mastered_pairs: 4,
        first_wrong_pairs: 3,
        correctable_first_wrong_pairs: 3,
        corrected_pairs: 2,
        unresolved_pairs: 1,
        first_pass_rate: 40,
        final_mastery_rate: 80,
        correction_rate: 66.7,
      },
      practice: {
        pairs: 5,
        first_pass_pairs: 3,
        mastered_pairs: 3,
        first_wrong_pairs: 2,
        correctable_first_wrong_pairs: 2,
        corrected_pairs: 0,
        unresolved_pairs: 2,
        first_pass_rate: 60,
        final_mastery_rate: 60,
        correction_rate: 0,
      },
      assessment: {
        pairs: 0,
        first_pass_pairs: 0,
        mastered_pairs: 0,
        first_wrong_pairs: 0,
        correctable_first_wrong_pairs: 0,
        corrected_pairs: 0,
        unresolved_pairs: 0,
        first_pass_rate: null,
        final_mastery_rate: null,
        correction_rate: null,
      },
    },
  };
}

function makeReport(
  points: MistakeKnowledgePoint[],
  questions: MistakeQuestionItem[],
  overrides: Partial<MistakesReport> = {},
): MistakesReport {
  return {
    course_id: 9,
    classroom_id: null,
    scope: "active",
    source: "all",
    classrooms: [{ id: 1, name: "软件一班", status: "active" }],
    chapters: [
      { id: 1, title: "第一章 变量", order_index: 1 },
      { id: 2, title: "第二章 循环", order_index: 2 },
    ],
    summary: {
      total_wrong_attempts: 20,
      total_attempts: 40,
      overall_error_rate: 50,
      affected_students: 6,
      wrong_question_count: questions.length,
      weak_kp_count: points.filter((p) => p.wrong_attempts > 0).length,
      by_source: {
        inline: { attempts: 20, wrong_attempts: 10, error_rate: 50 },
        practice: { attempts: 20, wrong_attempts: 10, error_rate: 50 },
        assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
      },
      students: 10,
      question_count: questions.length,
      first_wrong_students: 6,
      unresolved_students: 4,
      point_count: points.length,
      unresolved_kp_count: points.filter((p) => (p.unresolved_learners ?? 0) > 0).length,
      unlinked_question_count: 1,
      rates: {
        pairs: 20,
        first_pass_pairs: 12,
        mastered_pairs: 16,
        first_wrong_pairs: 8,
        correctable_first_wrong_pairs: 8,
        corrected_pairs: 4,
        unresolved_pairs: 4,
        first_pass_rate: 60,
        final_mastery_rate: 80,
        correction_rate: 50,
      },
      by_source_rates: makePoint(1).by_source_rates!,
    },
    knowledge_points: points,
    questions: { total: questions.length, page: 1, size: 10, items: questions },
    ...overrides,
  };
}

describe("MistakesPage star map & details (F-S01..F-S07, F-Q01..F-Q03)", () => {
  it("F-S01, F-S02, F-S04, F-S05, F-S07: keyboard roving tabindex, aria labels, zero-fetch star select, panel drilldown & auto-open Sheet", async () => {
    const p1 = makePoint(101, {
      chapter_id: 1,
      chapter_title: "第一章 变量",
      chapter_order: 1,
      unresolved_learners: 4,
    });
    const p2 = makePoint(102, {
      chapter_id: 1,
      chapter_title: "第一章 变量",
      chapter_order: 1,
      unresolved_learners: 1,
      low_sample: true,
      learners: 3,
      rates: { ...makePoint(102).rates!, pairs: 3 },
    });
    const q1 = makeQuestion("q-101-1", 101);
    const urls: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const parsed = new URL(url, location.origin);
        const inc = parsed.searchParams.get("include");
        return Response.json(
          makeReport(inc === "questions" ? [] : [p1, p2], inc === "points" ? [] : [q1]),
        );
      }),
    );

    const user = userEvent.setup();
    render(<MistakesPage courseId={9} scope={{ kind: "active" }} />);

    // Wait for star map bubbles
    const star1 = await screen.findByRole("button", { name: /知识点101，第一章 变量/ });
    const star2 = screen.getByRole("button", { name: /知识点102.*作答不足 5 人/ });
    expect(star1).toHaveAttribute("tabindex", "0");
    expect(star2).toHaveAttribute("tabindex", "-1");
    expect(screen.getByText(/另有 1 道题未关联知识点/)).toBeVisible();

    // F-S01: keyboard navigation + Enter select + Escape clear
    const callsBeforeClick = urls.length;
    star1.focus();
    fireEvent.keyDown(star1, { key: "ArrowRight" });
    expect(document.activeElement).toBe(star2);
    fireEvent.keyDown(star2, { key: "Home" });
    expect(document.activeElement).toBe(star1);
    fireEvent.keyDown(star1, { key: "Enter" });
    expect(await screen.findByText("在错题明细中查看全部 2 题")).toBeVisible();
    // F-S04: clicking/selecting star makes ZERO network requests
    expect(urls.length).toBe(callsBeforeClick);

    // F-S05: clicking Top 3 "查看" switches to questions tab & auto-opens detail sheet
    await user.click(screen.getByRole("button", { name: "查看" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("完整题干 q-101-1")).toBeVisible();
    expect(urls.some((u) => u.includes("include=questions") && u.includes("knowledge_point_id=101"))).toBe(true);
  });

  it("F-S06: hides mastered dim stars by default when > 40 knowledge points exist", async () => {
    const manyPoints = Array.from({ length: 45 }, (_, i) =>
      makePoint(i + 1, {
        unresolved_learners: i < 10 ? 2 : 0,
        wrong_attempts: i < 10 ? 3 : 0,
      }),
    );
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(makeReport(manyPoints, []))));

    render(<MistakesPage courseId={9} scope={{ kind: "active" }} />);
    expect(await screen.findByRole("button", { name: /知识点1，/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /知识点25，/ })).not.toBeInTheDocument();
    expect(screen.getByText(/已隐藏 35 个全掌握知识点/)).toBeVisible();
  });

  it("F-Q01, F-Q02, F-Q03, F-S03: restores URL state, handles invalid tab fallback, shows assessment-only note, and search doesn't refetch star map", async () => {
    history.replaceState({}, "", "/teacher/mistakes?course=9&tab=unknown_tab&source=assessment");
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const parsed = new URL(url, location.origin);
        const source = parsed.searchParams.get("source") ?? "all";
        return Response.json(
          makeReport([makePoint(1)], [makeQuestion("q-1-1", 1)], {
            source: source as "all" | "assessment",
          }),
        );
      }),
    );

    const user = userEvent.setup();
    render(<MistakesPage courseId={9} scope={{ kind: "active" }} />);
    // Invalid tab falls back to map
    expect(await screen.findByRole("group", { name: /薄弱知识点矩形树图/ })).toBeVisible();
    // F-Q02: assessment-only KPI note
    expect(screen.getByText(/测验为一次交卷，首次即最终/)).toBeVisible();
    // Search box does NOT appear in map tab
    expect(screen.queryByRole("textbox", { name: "搜索错题或知识点" })).not.toBeInTheDocument();

    // Switch to questions tab and search
    await user.click(screen.getByRole("tab", { name: /错题明细/ }));
    const searchInput = await screen.findByRole("textbox", { name: "搜索错题或知识点" });
    const mapFetchesBefore = urls.filter((u) => u.includes("include=points")).length;
    await user.type(searchInput, "循环{Enter}");
    await waitFor(() =>
      expect(urls.some((u) => u.includes("include=questions") && u.includes("search="))).toBe(true),
    );
    expect(urls.filter((u) => u.includes("include=points")).length).toBe(mapFetchesBefore);
  });

  it("P2-2, P2-4, P2-5, P2-6 & F-S03: clears single-star selection on Escape, resets stale search on Top-3 drilldown, switches focus, marks retired questions, and clamps zero-total page", async () => {
    let returnZeroPage = false;
    const urls: string[] = [];
    const singleKp = makePoint(101, {
      chapter_id: 1,
      chapter_title: "第一章 变量",
      chapter_order: 1,
      unresolved_learners: 4,
      first_wrong_learners: 8,
    });
    const retiredQ = { ...makeQuestion("q-101-1", 101), retired: true };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const parsed = new URL(url, location.origin);
        const inc = parsed.searchParams.get("include");
        const search = parsed.searchParams.get("search") ?? "";
        const page = Number(parsed.searchParams.get("page") ?? 1);
        const matchedQuestions =
          returnZeroPage || (search && !retiredQ.title.includes(search)) ? [] : [retiredQ];
        return Response.json(
          makeReport(inc === "questions" ? [] : [singleKp], inc === "points" ? [] : matchedQuestions, {
            questions: {
              total: returnZeroPage ? 0 : matchedQuestions.length,
              page,
              size: 10,
              items: inc === "points" ? [] : matchedQuestions,
            },
          }),
        );
      }),
    );

    const user = userEvent.setup();
    render(
      <MistakesPage
        courseId={9}
        scope={{ kind: "active" }}
        onOpenQuestionBank={vi.fn()}
      />,
    );

    // Single KP auto-selects once -> pressing Escape clears it and it stays cleared (P2-2)
    const star = await screen.findByRole("button", { name: /知识点101，第一章 变量/ });
    expect(await screen.findByText("在错题明细中查看全部 2 题")).toBeVisible();
    star.focus();
    fireEvent.keyDown(star, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByText("在错题明细中查看全部 2 题")).not.toBeInTheDocument(),
    );

    // F-S03: switch focus metric to first_pass and verify description updates
    await user.click(screen.getByRole("combobox", { name: "关注指标" }));
    await user.click(await screen.findByRole("option", { name: "首次通过率最低" }));
    expect(screen.getByText(/颜色 = 首次通过率/)).toBeVisible();

    // Put a stale search in questions tab, return to map, drill via Top-3 "查看" -> stale search cleared & Sheet opens (P2-2)
    await user.click(screen.getByRole("tab", { name: /错题明细/ }));
    const searchBox = await screen.findByRole("textbox", { name: "搜索错题或知识点" });
    await user.type(searchBox, "不存在的旧词{Enter}");
    expect(await screen.findByText("没有匹配的结果")).toBeVisible();

    await user.click(screen.getByRole("tab", { name: /薄弱知识点分布/ }));
    const starAgain = await screen.findByRole("button", { name: /知识点101，第一章 变量/ });
    fireEvent.click(starAgain);
    await user.click(await screen.findByRole("button", { name: "查看" }));

    // P2-6: retired badge shown in Sheet & Question Bank jump disabled
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("已删除")).toBeVisible();
    expect(within(sheet).getByText("该题已从题库删除，仅保留历史统计")).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: /在题库中查看/ })).not.toBeInTheDocument();

    // P2-4: refresh turning result total to 0 stays clean without stuck out-of-bounds page
    returnZeroPage = true;
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByText("没有匹配的结果")).toBeVisible();
  });

  it("P1-5: aborted 401 request in api.get does not clear token or dispatch session-expired", async () => {
    const { api, setToken, token } = await import("@/lib/api");
    setToken("keep-alive-token");
    const onExpired = vi.fn();
    window.addEventListener("session-expired", onExpired);

    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 401,
        json: async () => {
          controller.abort();
          throw new DOMException("Aborted", "AbortError");
        },
      })),
    );

    try {
      await expect(api.get("/teacher/courses/9/analytics/mistakes", controller.signal)).rejects.toMatchObject({
        name: "AbortError",
      });
      expect(onExpired).not.toHaveBeenCalled();
      expect(token()).toBe("keep-alive-token");
    } finally {
      window.removeEventListener("session-expired", onExpired);
      setToken(null);
    }
  });

  it("P1-3, P1-4 & Back Sheet close: same-scope popstate does not leak kp into next classroom, rejects missing room scope echo, and Back closes detail Sheet", async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        const p = new URL(url, location.origin).searchParams;
        const rid = p.get("classroom_id") ? Number(p.get("classroom_id")) : null;
        if (rid === 13) {
          // P1-4: room response with invalid scope string must be rejected
          return Response.json({
            ...makeReport([], [], { classroom_id: 13 }),
            scope: "typo",
          });
        }
        return Response.json(
          makeReport(
            [makePoint(101), makePoint(102)],
            [makeQuestion("q-1-1", 101)],
            { classroom_id: rid, scope: "active" },
          ),
        );
      }),
    );

    // Start on room 11 with tab=questions&kp=101&question=q-1-1 (Sheet auto-opens)
    history.replaceState({}, "", "/teacher/mistakes?course=9&classroom_id=11&tab=questions&kp=101&question=q-1-1");
    const { rerender } = render(
      <MistakesPage courseId={9} scope={{ kind: "room", id: 11 }} onOpenQuestionBank={vi.fn()} />,
    );
    expect(await screen.findByRole("dialog")).toBeVisible();

    // Browser Back to star map `?course=9&classroom_id=11` (same scope, no question) -> Sheet MUST close!
    history.replaceState({}, "", "/teacher/mistakes?course=9&classroom_id=11&tab=questions&kp=102");
    fireEvent(window, new PopStateEvent("popstate", { state: {} }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(urls.some((u) => u.includes("classroom_id=11") && u.includes("knowledge_point_id=102"))).toBe(true),
    );

    // Now manually switch to classroom 12 -> same-scope popstate MUST NOT leak kp=102 into classroom 12!
    history.replaceState({}, "", "/teacher/mistakes?course=9&classroom_id=12&tab=questions");
    rerender(<MistakesPage courseId={9} scope={{ kind: "room", id: 12 }} onOpenQuestionBank={vi.fn()} />);
    await waitFor(() => expect(urls.some((u) => u.includes("classroom_id=12"))).toBe(true));
    expect(
      urls.some((u) => u.includes("classroom_id=12") && u.includes("knowledge_point_id=102")),
    ).toBe(false);

    // Also test Back from open Sheet directly to star map (?course=9&classroom_id=12)
    history.replaceState({}, "", "/teacher/mistakes?course=9&classroom_id=12&tab=questions&question=q-1-1");
    fireEvent(window, new PopStateEvent("popstate", { state: {} }));
    expect(await screen.findByRole("dialog")).toBeVisible();
    history.replaceState({}, "", "/teacher/mistakes?course=9&classroom_id=12");
    fireEvent(window, new PopStateEvent("popstate", { state: {} }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // P1-4: classroom 13 returns `{ classroom_id: 13, scope: "typo" }` -> rejected with alert
    rerender(<MistakesPage courseId={9} scope={{ kind: "room", id: 13 }} onOpenQuestionBank={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("统计范围与返回数据不一致");
  });

  it("Back with source+question change waits for fresh response and syncs Sheet stats with table", async () => {
    let releaseInline!: () => void;
    const inlineReady = new Promise<void>((resolve) => {
      releaseInline = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const p = new URL(url, location.origin).searchParams;
        const src = p.get("source") ?? "all";
        if (src === "inline") {
          await inlineReady;
          return Response.json(
            makeReport(
              [makePoint(101)],
              [
                { ...makeQuestion("q-1-1", 101), learners: 3, wrong_learners: 2, unresolved_learners: 1 },
                { ...makeQuestion("q-1-2", 101), learners: 3, wrong_learners: 1, unresolved_learners: 1 },
              ],
              { classroom_id: null, scope: "active", source: "inline" },
            ),
          );
        }
        return Response.json(
          makeReport(
            [makePoint(101)],
            [
              { ...makeQuestion("q-1-1", 101), learners: 10, wrong_learners: 6, unresolved_learners: 4 },
              { ...makeQuestion("q-1-2", 101), learners: 10, wrong_learners: 5, unresolved_learners: 3 },
            ],
            { classroom_id: null, scope: "active", source: "all" },
          ),
        );
      }),
    );

    history.replaceState({}, "", "/teacher/mistakes?course=9&tab=questions&source=all&question=q-1-1");
    render(<MistakesPage courseId={9} scope={{ kind: "active" }} onOpenQuestionBank={vi.fn()} />);
    const initialSheet = await screen.findByRole("dialog");
    expect(within(initialSheet).getByText("10 人")).toBeVisible();

    // Navigate Back changing BOTH source (all -> inline) and question (q-1-1 -> q-1-2) while inline response is delayed
    history.replaceState({}, "", "/teacher/mistakes?course=9&tab=questions&source=inline&question=q-1-2");
    fireEvent(window, new PopStateEvent("popstate", { state: {} }));

    // While loading, Sheet must NOT grab stale q-1-2 (10 人) from old source=all list
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // Release fresh source=inline response -> Sheet opens with fresh 3 人 matching the table!
    releaseInline();
    const freshSheet = await screen.findByRole("dialog");
    expect(within(freshSheet).getByText("3 人")).toBeVisible();
    expect(within(freshSheet).queryByText("10 人")).not.toBeInTheDocument();
  });

  it("replaces pair jargon with 人次 across KPIs, diagnosis panel, and treemap focus options while enlarging KPI numbers", async () => {
    const p1 = makePoint(101);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(makeReport([p1], [makeQuestion("q-101-1", 101)]))),
    );
    const user = userEvent.setup();
    render(<MistakesPage courseId={9} scope={{ kind: "active" }} />);

    expect(await screen.findByText("首错 8 人次")).toBeVisible();
    expect(screen.getByText(/4 人次未订正/)).toBeVisible();
    expect(screen.getByText(/20 人次作答/)).toBeVisible();
    expect(document.body.textContent).not.toContain("首错 8 对");
    expect(document.body.textContent).not.toContain("对未订正");
    expect(document.body.textContent).not.toContain("可订正首错对数");

    // Single KP auto-selects -> diagnosis panel uses 人次 instead of 对
    expect(screen.getByText(/5 人次 · 首通 40%/)).toBeVisible();

    // KPI CardTitle uses 24px override inside Card size="sm"
    const firstPassTitle = screen.getByText("60%").closest('[data-slot="card-title"]');
    expect(firstPassTitle?.className).toContain("group-data-[size=sm]/card:text-2xl");

    // Switch focus metric to correction -> description uses 可订正首错人次
    await user.click(screen.getByRole("combobox", { name: "关注指标" }));
    await user.click(await screen.findByRole("option", { name: "订正率最低" }));
    expect(screen.getByText(/区块面积 = 可订正首错人次/)).toBeVisible();
  });

  it("shows the public code blocks and a readable solution in mistake details", async () => {
    const order: MistakeQuestionItem = {
      ...makeQuestion("q-order", 101), kind: "code_order", options: [],
      structure: { blocks: [{ id: "p", code: "    print(2)" }, { id: "q", code: "if True:" }] },
      answer: "if True:\n    print(2)",
    };
    const { rerender } = render(<QuestionDetailSheet question={order} onClose={vi.fn()} />);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("初始代码块")).toBeVisible();
    expect(sheet.querySelector('[data-correct="true"] pre')?.textContent).toBe(order.answer);
    rerender(<QuestionDetailSheet question={{ ...order, structure: {
      version: 2, runner: "stdio", layout: "module", input: { type: "stdin" },
      blocks: [{ id: "p", code: "    print(2)" }, { id: "q", code: "if True:" }],
      tests: [{ id: "one", input: "1", expected: "2" }, { id: "two", input: "0", expected: "2" }],
    } }} onClose={vi.fn()}/>);
    expect(within(sheet).getByRole("table", { name: "公开用例" })).toBeVisible();
    expect(within(sheet).getByText("一种参考解")).toBeVisible();
    expect(within(sheet).queryByText("正确答案")).toBeNull();
    const compare: MistakeQuestionItem = {
      ...makeQuestion("q-compare", 101), kind: "code_compare", options: [],
      structure: { input: { type: "integer", min: -1, max: 1 }, programs: { A: "def solve(x):\n    return x >= 0", B: "def solve(x):\n    return x > 0" } },
      answer: "程序 A。例如输入 0 时，A 返回 True，B 返回 False。",
    };
    rerender(<QuestionDetailSheet question={compare} onClose={vi.fn()} />);
    expect(within(sheet).getByText("程序 A")).toBeVisible();
    expect(within(sheet).getByText("程序 B")).toBeVisible();
    expect(sheet.querySelector('[data-correct="true"]')).toHaveTextContent("输入 0");
    expect(within(sheet).queryByText("初始代码块")).toBeNull();
  });

  it("uses sticky layout with top-close initial focus, renders Markdown in QuestionDetailSheet, and highlights standard answers", async () => {
    const markdownQuestion: MistakeQuestionItem = {
      ...makeQuestion("q-md-1", 101),
      title: "切片与可变类型辨析",
      kind: "multiple_choice",
      prompt: "以下关于 **Python** 中 `list` 与 `tuple` 的说法，哪些是正确的？",
      options: [
        "`list` 支持原地修改元素",
        "**`tuple`** 创建后不可原地修改",
        "`int` 属于可变容器类型",
      ],
      answer: ["`list` 支持原地修改元素", "**`tuple`** 创建后不可原地修改"],
      explanation: "因为 `list` 是**可变对象**，而 `tuple` 是不可变序列。",
    };
    const boolQuestion: MistakeQuestionItem = {
      ...makeQuestion("q-bool-1", 101),
      title: "布尔判断题",
      kind: "boolean",
      prompt: "`None == False` 的结果为 `True`。",
      options: [],
      answer: false,
      explanation: "`None` 与 `False` 类型不同，因此为 **错误**。",
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(makeReport([makePoint(101)], [markdownQuestion, boolQuestion])),
      ),
    );

    const user = userEvent.setup();
    render(
      <MistakesPage
        courseId={9}
        scope={{ kind: "active" }}
        onOpenCoursewarePage={vi.fn()}
        onOpenQuestionBank={vi.fn()}
        onOpenAssistant={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: /错题明细/ }));
    const detailBtns = await screen.findAllByRole("button", { name: /查看详情/ });
    await user.click(detailBtns[0]!);

    const sheet = await screen.findByRole("dialog");
    // Sticky flex-col layout with overflow-hidden on SheetContent and initial focus on close button
    expect(sheet.className).toContain("overflow-hidden");
    expect(sheet.className).toContain("p-0");
    expect(sheet.querySelector('[data-slot="sheet-header"]')?.className).toContain("shrink-0");
    const closeBtn = within(sheet).getByRole("button", { name: "关闭抽屉" });
    const coursewareBtn = within(sheet).getByRole("button", { name: /打开对应课件页/ });
    await waitFor(() => expect(document.activeElement).toBe(closeBtn));
    expect(document.activeElement).not.toBe(coursewareBtn);

    // Markdown rendered safely in prompt, options, and explanation with zero raw ** or backticks
    const mdBlocks = sheet.querySelectorAll('[data-slot="reply-markdown"]');
    expect(mdBlocks.length).toBeGreaterThanOrEqual(5);
    expect(sheet.textContent).not.toContain("**Python**");
    expect(sheet.textContent).not.toContain("`list`");
    expect(sheet.textContent).not.toContain("**可变对象**");
    expect(Array.from(sheet.querySelectorAll("code")).map((el) => el.textContent)).toContain("list");
    expect(Array.from(sheet.querySelectorAll("strong")).map((el) => el.textContent)).toContain("可变对象");

    // Standard answers highlighted in emerald green with 「正确答案」 badges
    const correctOptions = sheet.querySelectorAll('li[data-correct="true"]');
    expect(correctOptions).toHaveLength(2);
    expect(within(sheet).getAllByText("正确答案")).toHaveLength(2);
    expect(correctOptions[0]?.className).toContain("emerald");

    // Switch to boolean question (empty options) -> shows standalone 标准答案 card
    await user.click(closeBtn);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(detailBtns[1]!);
    const boolSheet = await screen.findByRole("dialog");
    expect(within(boolSheet).getByText("标准答案")).toBeVisible();
    const answerBox = boolSheet.querySelector('[data-correct="true"]') as HTMLElement;
    expect(within(answerBox).getByText("正确答案")).toBeVisible();
    expect(within(answerBox).getByText("错误")).toBeVisible();
    expect(boolSheet.textContent).not.toContain("**错误**");
  });

  it("orders treemap color-ramp legend cleanly (< 40% ■ ■ ■ ■ ■ ≥ 90%), spells out 未掌握 in chapter headers, and removes unexplained red tab dot", async () => {
    const p1 = makePoint(101, {
      chapter_id: 1,
      chapter_title: "第一章 变量",
      chapter_order: 1,
      unresolved_learners: 1,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(makeReport([p1], [makeQuestion("q-101-1", 101)]))),
    );

    const { container } = render(<MistakesPage courseId={9} scope={{ kind: "active" }} />);
    await screen.findByRole("group", { name: /薄弱知识点矩形树图/ });

    // Legend order: < 40% comes BEFORE the 5 swatches, ≥ 90% comes AFTER the 5 swatches
    const legend = container.querySelector('[data-slot="treemap-rate-legend"]') as HTMLElement;
    expect(legend).not.toBeNull();
    const children = Array.from(legend.children);
    expect(children).toHaveLength(3);
    expect(children[0]?.textContent).toBe("< 40%");
    expect(children[1]?.querySelectorAll("[data-rate-swatch]")).toHaveLength(5);
    expect(children[2]?.textContent).toBe("≥ 90%");

    // Chapter header uses complete 未掌握 instead of truncated 未掌
    expect(screen.getByText("未掌握 1 人次")).toBeInTheDocument();
    expect(container.textContent).not.toContain("未掌 1 人次");

    // Tab trigger has no unexplained red dot next to 薄弱知识点分布
    const mapTab = screen.getByRole("tab", { name: /薄弱知识点分布/ });
    expect(mapTab.querySelector(".bg-destructive")).toBeNull();
  });
});
