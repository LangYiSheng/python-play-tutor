import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GlobalInboxSheet,
  useAdminInboxBadge,
  useCourseInboxBadge,
} from "@/features/inbox/global-inbox-sheet";
import { api } from "@/lib/api";
import {
  INBOX_REFRESH_EVENT,
  notifyInboxRefresh,
  shouldRefreshInboxForMutation,
  subscribeInboxRefresh,
} from "@/lib/inbox-events";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function runningStudioRow(id = "job-1", courseId = 9) {
  return {
    source: "studio" as const,
    job: {
      id,
      course_instance_id: courseId,
      kind: "exercises_generate" as const,
      scope_key: "chapter:1",
      status: "running" as const,
      progress: { done: 1, total: 3, message: "正在生成题目" },
      result: null,
      error: "",
      cancel_requested: false,
      created_at: "2026-12-11T01:00:00Z",
      started_at: "2026-12-11T01:00:01Z",
      finished_at: null,
      updated_at: "2026-12-11T01:00:05Z",
    },
  };
}

describe("inbox-events", () => {
  it("matches only mutation paths that affect inbox review counts or background jobs", () => {
    const positivePaths = [
      "/teacher/courses/9/materials/1/narrations/pipeline",
      "/teacher/courses/9/materials/1/narrations/3/accept",
      "/teacher/courses/9/questions/q1",
      "/teacher/courses/9/course-studio/chapters/2/exercises/generate",
      "/teacher/courses/9/course-studio/chapters/2/coding-exercises/generate",
      "/teacher/courses/9/course-studio/jobs/job-1/cancel",
      "/teacher/courses/9/course-studio/exams/fill-gaps",
      "/teacher/courses/9/synthesis/12/retry",
      "/admin/synthesis/runs/run-1/cancel",
      "/teacher/courses/9/course-studio/videos/export-batch",
      "/teacher/courses/9/course-studio/materials/1/video/export",
      "/teacher/courses/9/course-studio/chapters/2/knowledge/extract",
      "/teacher/courses/9/content-review/batch",
      "/teacher/courses/9/materials/1/inserted-pages/approve-and-insert",
      "/teacher/courses/9/materials",
      "/teacher/courses/9/materials/5/retry?force=1",
      "/teacher/courses/9/content-deletions/del-1/confirm",
    ];
    for (const p of positivePaths) {
      expect(shouldRefreshInboxForMutation(p), p).toBe(true);
    }

    const negativePaths = [
      "",
      "/auth/login",
      "/auth/logout",
      "/teacher/courses/9/activities",
      "/teacher/courses/9/activities/act-1",
      "/teacher/classrooms/14/chapters/1/release",
      "/teacher/chapters/1/material-tasks/5",
      "/teacher/courses/9/chapters/1/progression",
      "/teacher/courses/9/course-studio/activity-assembly/preview",
      "/teacher/courses/9/course-studio/exams/gaps",
      "/teacher/courses/9/content-deletions/preview",
      "/student/courses/9/progress",
      "/student/questions/q1/submit",
      "/admin/teachers",
      "/teacher/voices/3",
    ];
    for (const p of negativePaths) {
      expect(shouldRefreshInboxForMutation(p), p).toBe(false);
    }
  });

  it("broadcasts inbox refresh from api mutations only when successful and relevant", async () => {
    const received: (number | null)[] = [];
    const unsubscribe = subscribeInboxRefresh((cid) => received.push(cid));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/fail")) {
          return Response.json({ detail: "boom" }, { status: 500 });
        }
        if (init?.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        return Response.json({ ok: true });
      }),
    );

    try {
      // GET on matching path must NOT broadcast
      await api.get("/teacher/courses/9/questions");
      expect(received).toHaveLength(0);

      // Unrelated mutation must NOT broadcast
      await api.post("/teacher/courses/9/activities", { title: "练习一" });
      await api.post("/auth/logout", {});
      expect(received).toHaveLength(0);

      // Failed mutation must NOT broadcast
      await expect(
        api.post("/teacher/courses/9/questions/fail", {}),
      ).rejects.toThrow("boom");
      expect(received).toHaveLength(0);

      // Successful JSON & 204 mutations on matching paths DO broadcast
      await api.put("/teacher/courses/9/questions/q1", { status: "ready" });
      await api.delete("/teacher/courses/9/questions/q2");
      await api.post("/teacher/courses/9/course-studio/chapters/1/exercises/generate", {});
      expect(received).toEqual([9, 9, 9]);
    } finally {
      unsubscribe();
    }
  });
});

describe("useCourseInboxBadge", () => {
  it("coalesces notifyInboxRefresh events with 200ms debounce without needing window focus, and ignores unrelated courses", async () => {
    vi.useFakeTimers();
    let summaryCalls = 0;
    let questionCount = 2;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/synthesis/inbox")) {
          summaryCalls += 1;
          return Response.json({ active_count: 0, failed_keys: [], review: {
            material_count: 0, question_count: questionCount, narration_count: 0,
          } });
        }
        if (url.includes("/content-review/materials")) {
          return Response.json({ items: [], total: 0, page: 1, question_count: questionCount });
        }
        return Response.json({ items: [], total: 0, counts: {} });
      }),
    );

    const { result } = renderHook(() => useCourseInboxBadge(9));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(summaryCalls).toBe(1);
    expect(result.current.questionCount).toBe(2);
    expect(result.current.totalBadge).toBe(2);

    // Event for another course must be ignored
    questionCount = 5;
    act(() => {
      notifyInboxRefresh(99);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(summaryCalls).toBe(1);
    expect(result.current.questionCount).toBe(2);

    // Multiple burst events for matching / global scope coalesce into ONE fetch after 200ms
    act(() => {
      notifyInboxRefresh();
      notifyInboxRefresh(9);
      notifyInboxRefresh(null);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(summaryCalls).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(summaryCalls).toBe(2);
    expect(result.current.questionCount).toBe(5);
    expect(result.current.totalBadge).toBe(5);

    // Idle state: advancing 20s must trigger ZERO background polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(summaryCalls).toBe(2);
  });

  it("refreshes immediately when tab becomes visible via visibilitychange", async () => {
    let summaryCalls = 0;
    let questionCount = 1;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/synthesis/inbox")) {
          summaryCalls += 1;
          return Response.json({ active_count: 0, failed_keys: [], review: {
            material_count: 0, question_count: questionCount, narration_count: 0,
          } });
        }
        return Response.json({ items: [], total: 0, counts: {} });
      }),
    );

    const { result } = renderHook(() => useCourseInboxBadge(9));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(summaryCalls).toBe(1);
    expect(result.current.questionCount).toBe(1);

    questionCount = 4;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(summaryCalls).toBe(2);
    expect(result.current.questionCount).toBe(4);
  });

  it("shares one request per 4s tick between the badge and the open jobs drawer until idle", async () => {
    vi.useFakeTimers();
    let active = 21;
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requested.push(url);
      return Response.json({
        active_count: active, failed_keys: [],
        review: { material_count: 1, narration_count: 58, question_count: active ? 0 : 3 },
        running: active ? [runningStudioRow()] : [],
        history: [],
      });
    });
    function Screen() {
      const feed = useCourseInboxBadge(9, 0, true);
      return <>
        <output data-testid="count">{feed.totalBadge}</output>
        <GlobalInboxSheet open feed={feed} onOpenChange={vi.fn()} courseId={9} initialTab="jobs"
          onOpenMaterial={vi.fn()} onOpenQuestionBank={vi.fn()} />
      </>;
    }
    render(<Screen />);
    await act(async () => { await Promise.resolve(); });
    expect(requested).toEqual(["/api/teacher/courses/9/synthesis/inbox?details=true"]);
    expect(screen.getByTestId("count")).toHaveTextContent("79");
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    active = 0;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(requested).toHaveLength(3);
    expect(screen.getByTestId("count")).toHaveTextContent("61");
    await act(async () => { await vi.advanceTimersByTimeAsync(20000); });
    expect(requested).toHaveLength(3);
  });

  it("keeps the last valid counts on failure and isolates the next course", async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      if (calls > 1) return Response.json({ detail: "读取失败" }, { status: 500 });
      return Response.json({ active_count: 2, failed_keys: ["studio:1"],
        review: { material_count: 1, narration_count: 4, question_count: 5 } });
    });
    const { result, rerender } = renderHook((id: number) => useCourseInboxBadge(id), { initialProps: 9 });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.totalBadge).toBe(12);
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(result.current.totalBadge).toBe(12);
    expect(result.current.jobsError).toBe("读取失败");
    rerender(10);
    expect(result.current.totalBadge).toBe(0);
    expect(result.current.reviewSummary).toBeNull();
    await act(async () => { await Promise.resolve(); });
  });
});

describe("useAdminInboxBadge", () => {
  it("uses one admin summary per active poll and wakes on course changes", async () => {
    vi.useFakeTimers();
    let active = 0;
    const fetch = vi.fn(async () => Response.json({ active_count: active, failed_keys: [], review: null }));
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useAdminInboxBadge(true));
    await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/admin/synthesis/inbox", expect.anything());
    active = 1;
    act(() => { notifyInboxRefresh(12); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(result.current.activeJobsCount).toBe(1);
    active = 0;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(result.current.activeJobsCount).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(16000); });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("GlobalInboxSheet synchronization", () => {
  it("collects all matching drafts before a paged approval and never reloads course materials for a search", async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const batches: string[][] = [];
    const rows = Array.from({ length: 103 }, (_, n) => ({
      id: `q${n}`, title: `变量题 ${n}`, kind: n === 0 || n === 100 ? "code_compare" : "single_choice", status: "draft",
      needs_example_run: n === 0,
    }));
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      const url = new URL(path, location.origin);
      requests.push(path);
      if (url.pathname.endsWith("/synthesis/inbox")) {
        return Response.json({ active_count: 0, failed_keys: [],
          review: { material_count: 0, narration_count: 0, question_count: rows.length } });
      }
      if (url.pathname.endsWith("/content-review/materials")) {
        return Response.json({ items: [], total: 0, page: 1, question_count: rows.length });
      }
      if (url.pathname.endsWith("/questions/comparison-examples")) {
        expect(JSON.parse(String(init?.body))).toEqual({ question_ids: ["q0"] });
        return Response.json({ items: [], verified_ids: ["q0"], errors: [] });
      }
      if (url.pathname.endsWith("/questions/batch-approve")) {
        const ids: string[] = JSON.parse(String(init?.body)).question_ids;
        batches.push(ids);
        return Response.json({
          approved_ids: ids.filter((id) => id !== "q101"),
          errors: ids.includes("q101") ? [{ id: "q101", detail: "题目状态已变更" }] : [],
        });
      }
      const size = Number(url.searchParams.get("size"));
      const page = Number(url.searchParams.get("page"));
      return Response.json({ items: rows.slice((page - 1) * size, page * size), total: rows.length, page, size });
    });
    render(<GlobalInboxSheet open onOpenChange={vi.fn()} courseId={9} initialTab="review"
      onOpenMaterial={vi.fn()} onOpenQuestionBank={vi.fn()} />);
    await screen.findByText("变量题 0");
    expect(screen.getByText("通过时自动验题")).toBeVisible();
    await user.type(screen.getByRole("searchbox"), "变量");
    const button = await screen.findByRole("button", { name: "通过全部匹配题目" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(await screen.findByText("变量题 101：题目状态已变更")).toBeVisible();
    expect(screen.getByText(/已通过 102 道，1 道未通过/)).toBeVisible();
    expect(batches.map((ids) => ids.length)).toEqual([100, 3]);
    expect(batches.flat()).toContain("q0");
    expect(batches.flat()).toContain("q100");
    const previews = requests.filter((path) => path.includes("projection=approval"));
    expect(previews).toHaveLength(2);
    expect(previews.every((path) => new URL(path, location.origin).searchParams.get("search") === "变量")).toBe(true);
    expect(requests.filter((path) => path.includes("/content-review/materials"))).toHaveLength(1);
    expect(requests.some((path) => path.endsWith("/catalog"))).toBe(false);
    expect(requests.indexOf(previews[1])).toBeLessThan(requests.findIndex((path) => path.endsWith("/batch-approve")));
  });

  it("dispatches inbox refresh event when approving a draft question or dismissing a failed job", async () => {
    const events: (number | null)[] = [];
    const listener = (event: Event) => {
      events.push(
        (event as CustomEvent<{ courseId?: number | null }>).detail?.courseId ??
          null,
      );
    };
    window.addEventListener(INBOX_REFRESH_EVENT, listener);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT" && url.includes("/questions/q-1")) {
          return Response.json({ id: "q-1", status: "ready" });
        }
        if (url.includes("/content-review/materials")) {
          return Response.json({ items: [], total: 0, page: 1, question_count: 1 });
        }
        if (url.includes("/questions?")) {
          return Response.json({
            items: [
              {
                id: "q-1",
                title: "变量命名规范",
                kind: "single_choice",
                status: "draft",
                source_type: "ai_generated",
                prompt_preview: "哪个变量名合法？",
              },
            ],
            total: 1,
            page: 1,
            size: 10,
          });
        }
        if (url.includes("/synthesis/inbox")) {
          return Response.json({
            review: { question_count: 1, material_count: 0, narration_count: 0 },
            active_count: 0, failed_keys: ["studio:job-fail-1"], running: [], history: [
              {
                source: "studio",
                job: {
                  id: "job-fail-1",
                  course_instance_id: 9,
                  kind: "exercises_generate",
                  scope_key: "chapter:1",
                  status: "failed",
                  progress: { done: 0, total: 1, message: "生成失败" },
                  result: null,
                  error: "请求超时",
                  cancel_requested: false,
                  retried: false,
                  created_at: "2026-12-11T01:00:00Z",
                  started_at: "2026-12-11T01:00:01Z",
                  finished_at: "2026-12-11T01:00:10Z",
                  updated_at: "2026-12-11T01:00:10Z",
                },
              },
            ],
            total: 1,
            counts: {},
          });
        }
        return Response.json({ items: [], total: 0, counts: {}, knowledge_points: [] });
      }),
    );

    try {
      const user = userEvent.setup();
      render(
        <GlobalInboxSheet
          open
          onOpenChange={vi.fn()}
          courseId={9}
          initialTab="review"
          onOpenMaterial={vi.fn()}
          onOpenQuestionBank={vi.fn()}
        />,
      );

      // Approve single draft question
      const approveBtn = await screen.findByRole("button", { name: "通过" });
      await user.click(approveBtn);
      expect(events).toContain(9);

      events.length = 0;
      // Switch to jobs tab and dismiss failed job
      await user.click(screen.getByRole("tab", { name: /后台任务/ }));
      const dismissBtn = await screen.findByRole("button", { name: "忽略并归档" });
      await user.click(dismissBtn);
      expect(events).toContain(9);
    } finally {
      window.removeEventListener(INBOX_REFRESH_EVENT, listener);
    }
  });
});
