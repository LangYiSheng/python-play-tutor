import { act, render, renderHook, screen } from "@testing-library/react";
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
      expect(received).toEqual([null, null, null]);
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
        if (url.includes("/content-review/summary")) {
          summaryCalls += 1;
          return Response.json({
            material_count: 0,
            question_count: questionCount,
            narration_count: 0,
          });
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
        if (url.includes("/content-review/summary")) {
          summaryCalls += 1;
          return Response.json({
            material_count: 0,
            question_count: questionCount,
            narration_count: 0,
          });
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

  it("polls every 4s while activeJobsCount > 0, performs one 600ms post-completion catch-up refresh, and then stops", async () => {
    vi.useFakeTimers();
    let runningCalls = 0;
    let summaryCalls = 0;
    let phase: "running" | "just_finished" | "persisted" = "running";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/synthesis?view=running")) {
          runningCalls += 1;
          return Response.json({
            items: phase === "running" ? [runningStudioRow("job-1", 9)] : [],
            total: phase === "running" ? 1 : 0,
            counts: {},
          });
        }
        if (url.includes("/content-review/summary")) {
          summaryCalls += 1;
          const qCount = phase === "persisted" ? 3 : 0;
          return Response.json({
            material_count: 0,
            question_count: qCount,
            narration_count: 0,
          });
        }
        return Response.json({ items: [], total: 0, counts: {} });
      }),
    );

    const { result } = renderHook(() => useCourseInboxBadge(9));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(runningCalls).toBe(1);
    expect(result.current.activeJobsCount).toBe(1);
    expect(result.current.questionCount).toBe(0);

    // 4s later: still running -> polls again
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(runningCalls).toBe(2);
    expect(result.current.activeJobsCount).toBe(1);

    // Next 4s poll observes job finished (0 active), drafts not yet visible in parallel summary
    phase = "just_finished";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(runningCalls).toBe(3);
    expect(result.current.activeJobsCount).toBe(0);
    expect(result.current.questionCount).toBe(0);

    // Drafts finish committing; 600ms catch-up refresh captures the new draft questions
    phase = "persisted";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(runningCalls).toBe(4);
    expect(summaryCalls).toBe(4);
    expect(result.current.questionCount).toBe(3);
    expect(result.current.totalBadge).toBe(3);

    // Now idle: advancing 20s must NOT perform any further polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(runningCalls).toBe(4);
    expect(summaryCalls).toBe(4);
  });
});

describe("useAdminInboxBadge", () => {
  it("refreshes on global inbox event, polls while running, and stops when idle", async () => {
    vi.useFakeTimers();
    let runningCalls = 0;
    let isRunning = false;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/admin/synthesis?view=running")) {
          runningCalls += 1;
          return Response.json({
            items: isRunning ? [runningStudioRow("admin-job-1", 12)] : [],
            total: isRunning ? 1 : 0,
            counts: {},
          });
        }
        return Response.json({ items: [], total: 0, counts: {} });
      }),
    );

    const { result } = renderHook(() => useAdminInboxBadge(true));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(runningCalls).toBe(1);
    expect(result.current.activeJobsCount).toBe(0);

    // Idle -> no polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(runningCalls).toBe(1);

    // Mutation starts a job -> event triggers refresh -> polling activates
    isRunning = true;
    act(() => {
      notifyInboxRefresh(12);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(runningCalls).toBe(2);
    expect(result.current.activeJobsCount).toBe(1);

    // 4s later job finishes -> 600ms catch-up -> stops polling
    isRunning = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(runningCalls).toBe(3);
    expect(result.current.activeJobsCount).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(runningCalls).toBe(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(runningCalls).toBe(4);
  });
});

describe("GlobalInboxSheet synchronization", () => {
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
        if (url.includes("/synthesis?view=history")) {
          return Response.json({
            items: [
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
