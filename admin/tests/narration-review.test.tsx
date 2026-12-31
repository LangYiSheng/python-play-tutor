import { useState } from "react";
import { it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CalibrationPanel } from "../src/features/materials/narration/calibration-panel";
import {
  FOCUS_LAYOUT_OPTIONS,
  FOCUS_LAYOUT_STORAGE_KEY,
  readStoredFocusLayout,
} from "../src/features/materials/narration/focus-layout-types";
import {
  FocusSourcePanel,
  diffHighlight,
} from "../src/features/materials/narration/focus-source-panel";
import { useNarrationReview } from "../src/features/materials/narration/use-review";
import { NarrationReview } from "../src/features/materials/narration/review";
import {
  NarrationWorkbench,
  type FocusInspectorPanel,
} from "../src/features/materials/narration/workbench";

afterEach(() => {
  window.localStorage.removeItem(FOCUS_LAYOUT_STORAGE_KEY);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const report = {
  id: 1,
  complete: true,
  windows: 1,
  windows_done: 1,
  pages: 2,
  summary: "整体连贯",
  terms: ["监督学习"],
  issues: [],
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const list = {
  material_id: 7,
  title: "第 1 讲",
  coverage: { pages: 2, covered: 1, missing: 1, draft: 1, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
  pages: [
    {
      page_no: 1,
      title: "划重点",
      has_text: true,
      source_chars: 12,
      source_text: "监督学习的定义",
      raw_text: "监督学习的定义",
      digest: {
        title: "监督学习",
        topic: "这一页讲监督学习的定义",
        tags: ["监督学习"],
        text: "整理后的监督学习定义",
        status: "draft",
        source: "ai",
        image_state: "sent",
        model: "deepseek-flash",
      },
      narration: {
        text: "这一页先看监督学习的定义。",
        bridge_in: "",
        target_seconds: 90,
        status: "draft",
        source: "ai_generated",
        model: "deepseek-flash",
        image_used: true,
        anchors: ["监督学习"],
        edited_by_teacher: false,
        reviewed_at: null,
        stale_reason: null,
      },
    },
    {
      page_no: 2,
      title: "空页",
      has_text: false,
      source_chars: 0,
      source_text: "",
      narration: null,
    },
  ],
};

function stub(
  calls: { url: string; method: string; body?: unknown }[],
  overrides: Record<string, unknown> = {},
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method !== "GET") calls.push({ url, method, body: init.body ? JSON.parse(init.body as string) : undefined });
      if (url.endsWith("/retry") && overrides.retryError) {
        overrides.job = overrides.jobAfterRetry ?? overrides.job;
        return json({ detail: overrides.retryError }, 409);
      }
      if (url.endsWith("/quota")) return json({ used_today: 4, daily_limit: 300, available: true });
      if (url.endsWith("/audio"))
        return json({
          available: true,
          voice: "Meilin",
          model: "zonos3-mini",
          pages: [{ page_no: 1, status: "draft", ready: false, seconds: null }],
        });
      if (url.endsWith("/narrations")) return json(overrides.list ?? list);
      if (url.endsWith("/job"))
        return json(overrides.job ?? {
          running: false,
          queued: false,
          kind: "calibrate",
          status: "done",
          done: 1,
          total: 1,
          message: "",
          failed: [],
        });
      if (url.includes("/calibrate/apply"))
        return json({ regenerated: [], failed: [], awaiting_teacher: [] });
      if (url.includes("/calibrate")) return json(overrides.calibration ?? report);
      return json({ page_no: 1, status: "draft", reused: false, model: "deepseek-flash" });
    }),
  );
}

it("shows coverage, collapsible raw PPT text, draft editor, disabled audio actions, and respects initialPage", async () => {
  stub([]);
  const user = userEvent.setup();
  const { unmount } = render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText("共 2 页")).toBeTruthy());
  expect(screen.getByText("已生成 1")).toBeTruthy();
  expect(screen.getByText("待审 1")).toBeTruthy();
  expect(screen.getByText(/今日已生成 4 \/ 300/)).toBeTruthy();
  await waitFor(() => expect(screen.getByLabelText("讲解稿")).toHaveValue("这一页先看监督学习的定义。"));

  const rawToggle = screen.getByRole("button", { name: /查看整理稿原文/ });
  expect(rawToggle).toHaveTextContent(`${"整理后的监督学习定义".length} 字`);
  expect(rawToggle).toHaveAttribute("aria-expanded", "false");
  await user.click(rawToggle);
  expect(rawToggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText("本页 PPT 原文")).toHaveTextContent("整理后的监督学习定义");
  expect(screen.queryByLabelText("本页标题")).toBeNull();
  expect(screen.queryByLabelText(/整理稿正文/)).toBeNull();
  expect(screen.queryByRole("button", { name: /保存标题与标签/ })).toBeNull();

  await waitFor(() => expect(screen.getByText("音色 Meilin · zonos3-mini")).toBeTruthy());
  expect(screen.getByRole("button", { name: /生成音频/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /生成全文配音/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /试听/ })).toBeDisabled();
  unmount();

  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" initialPage={2} onClose={() => {}} />);
  expect(await screen.findByRole("button", { name: /第 2 页/ })).toHaveAttribute("aria-current", "true");
});

it("只补缺少的原文，不触发重写讲义或清掉未保存的讲稿", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const job = { running: false, queued: false, kind: "digest", status: "done", done: 1, total: 1, message: "", failed: [] };
  stub(calls, { job });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  const box = await screen.findByLabelText("讲解稿");
  await user.type(box, "待保存。");
  await user.click(screen.getByRole("button", { name: "补齐原文 · 1 页" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].url).toContain("/materials/7/narrations/digest?missing_only=true");
  await waitFor(() => expect(screen.getByRole("button", { name: "补齐原文 · 1 页" })).toBeEnabled());
  expect(box).toHaveValue("这一页先看监督学习的定义。待保存。");
});

it("accepting is blocked until an edited draft is saved", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  stub(calls);
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText("讲解稿")).toBeTruthy());

  const accept = screen.getByRole("button", { name: /^接受$/ });
  await waitFor(() => expect(accept).not.toBeDisabled());
  await user.type(screen.getByLabelText("讲解稿"), "再看标签。");
  expect(accept).toBeDisabled();

  await user.click(screen.getByRole("button", { name: /保存修改/ }));
  await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
  const saved = calls.find((call) => call.method === "PUT")!;
  expect(saved.url).toContain("/teacher/courses/3/materials/7/narrations/1");
  expect(saved.body).toEqual({ text: "这一页先看监督学习的定义。再看标签。" });
});

it("queues the one-click pipeline and shows which stage is running", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  stub(calls, {
    job: {
      running: false,
      queued: false,
      kind: "pipeline",
      status: "done",
      stage: "script",
      chain: ["script", "knowledge"],
      done: 2,
      total: 2,
      message: "",
      failed: [],
    },
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByRole("button", { name: /一键生成讲义/ })).toBeTruthy());
  await user.click(screen.getByRole("button", { name: /一键生成讲义/ }));
  await waitFor(() => expect(calls.some((call) => call.url.endsWith("/pipeline"))).toBe(true));
  await waitFor(() => expect(screen.getAllByText(/生成讲义/).length).toBeGreaterThan(0));
  expect(screen.getAllByText(/抽取知识点/).length).toBeGreaterThan(0);
});

it("hides legacy calibration tab in NarrationReview while CalibrationPanel still renders historical reports", async () => {
  stub([]);
  const { unmount } = render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText("讲解稿")).toBeTruthy());
  expect(screen.queryByRole("tab", { name: /校准/ })).toBeNull();
  unmount();

  render(
    <CalibrationPanel
      report={{
        ...report,
        fixes: [
          {
            page_no: 1,
            before: "监督学习的定义是",
            after: "监督学习的定义：",
            reason: "补上漏掉的冒号",
          },
        ],
        tag_map: { "监督学习算法": "监督学习", "监督学习模型": "监督学习" },
        issues: [
          { page_no: 1, kind: "ocr", detail: "import 与实例化不一致", status: "draft" },
          { page_no: 1, kind: "flow", detail: "术语前后不统一", status: "draft" },
        ],
        tag_stats: { before: 2, after: 1, merged: 1 },
      }}
      setPageNo={() => {}}
    />,
  );
  expect(screen.getByText(/校准修正已自动应用/)).toBeTruthy();
  expect(screen.getByText(/原文修正（1 处，已自动应用）/)).toBeTruthy();
  expect(screen.getByText("补上漏掉的冒号")).toBeTruthy();
  expect(screen.getByText(/标签合并（1 个标准名，2 个别名）/)).toBeTruthy();
  expect(screen.getByText("监督学习算法、监督学习模型")).toBeTruthy();
  expect(screen.getByText(/需核对的问题（2 条）/)).toBeTruthy();
  expect(screen.getByText("2 条 · 仅记录，未改整理稿")).toBeTruthy();
  expect(screen.queryByText(/可自动重生成/)).toBeNull();
});

it("falls back to exact single-page /page-pdf when /page-image is unavailable", async () => {
  const getUrls: string[] = [];
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:page-preview"; }
    static revokeObjectURL() {}
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      getUrls.push(url);
      if (url.endsWith("/page-image")) return new Response("missing", { status: 404 });
      if (url.endsWith("/page-pdf")) {
        return new Response("%PDF-1.4", {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (url.endsWith("/quota")) return json({ used_today: 4, daily_limit: 300, available: true });
      if (url.endsWith("/audio"))
        return json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] });
      if (url.endsWith("/narrations")) return json(list);
      if (url.endsWith("/job"))
        return json({ running: false, queued: false, kind: "calibrate", status: "done", done: 1, total: 1, message: "", failed: [] });
      if (url.includes("/calibrate")) return json(report);
      return json({});
    }),
  );
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  await waitFor(() => expect(getUrls).toContain("/api/teacher/courses/3/materials/7/narrations/1/page-pdf"));
  const frame1 = await screen.findByTitle("第 1 页课件预览");
  expect(frame1.getAttribute("src")).toContain("#toolbar=0&navpanes=0&scrollbar=0&view=Fit");
  expect(frame1.getAttribute("src")).not.toContain("#page=");

  await user.click(screen.getByRole("button", { name: /第 2 页/ }));
  const frame2 = await screen.findByTitle("第 2 页课件预览");
  expect(frame2.getAttribute("src")).toContain("#toolbar=0&navpanes=0&scrollbar=0&view=Fit");
  expect(getUrls.filter((u) => u.endsWith("/page-image"))).toHaveLength(1);
  expect(getUrls.some((u) => u.endsWith("/narrations/2/page-pdf"))).toBe(true);
});

it("renders a live progress bar with percentage and position while a job runs", async () => {
  stub([], {
    job: {
      id: 9,
      material_id: 7,
      running: true,
      queued: false,
      kind: "pipeline",
      status: "running",
      stage: "digest",
      chain: ["digest", "calibrate", "apply", "script"],
      done: 3,
      total: 9,
      percent: 33,
      progress_unit: "groups",
      position: "第 4 组 · 第 13–16 页",
      message: "正在处理第 4 组",
      failed: [],
      started_at: new Date().toISOString(),
    },
  });
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  const bar = await screen.findByRole("progressbar", { name: "任务进度" });
  expect(bar).toHaveAttribute("aria-valuenow", "33");
  expect(screen.getByText("3 / 9 组（33%）")).toBeTruthy();
  expect(screen.getByText("第 4 组 · 第 13–16 页")).toBeTruthy();
});

it("offers one-click retry on failed audio jobs and handles stale retry 409 by refreshing cancelled state", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const startedAt = "2026-11-26T02:19:39.715835+00:00";
  const job = {
    id: 20,
    material_id: 7,
    running: false,
    queued: false,
    kind: "audio",
    status: "failed",
    done: 62,
    total: 62,
    percent: 100,
    progress_unit: "pages",
    position: "失败页：第 4、8 页",
    message: "音频完成 60 页，失败 2 页",
    failed: [
      { page_no: 4, error: "语音合成受到限流（HTTP 429），请稍后重试或降低并发" },
      { page_no: 8, error: "语音合成受到限流（HTTP 429），请稍后重试或降低并发" },
    ],
    retryable: true,
    started_at: startedAt,
  };
  stub(calls, { job, jobAfterRetry: { ...job, status: "cancelled", retryable: false }, retryError: "任务已变化，请刷新" });
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const retryBtn = await screen.findByRole("button", { name: /一键重试失败页（2 页）/ });
  expect(screen.getByText(/语音合成受到限流（HTTP 429）/)).toBeTruthy();
  await user.click(retryBtn);

  expect(await screen.findByText("任务已变化，请刷新")).toBeVisible();
  expect(await screen.findByText("全文配音 · 已取消")).toBeVisible();
  expect(screen.queryByRole("button", { name: /重试失败页|重试任务/ })).toBeNull();
  expect(calls).toEqual([{ url: "/api/teacher/courses/3/synthesis/7/retry", method: "POST", body: { expected_started_at: startedAt } }]);
});

it("preserves unsaved per-page narration edits across slide switches and silent refreshes with zero network writes", async () => {
  vi.useFakeTimers();
  try {
    const writes: { url: string; method: string }[] = [];
    let jobPolls = 0;
    const twoPageList = {
      ...list,
      coverage: { pages: 2, covered: 2, missing: 0, draft: 2, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
      pages: [
        list.pages[0],
        {
          page_no: 2,
          title: "无监督学习",
          has_text: true,
          source_chars: 14,
          source_text: "聚类与降维概念",
          raw_text: "聚类与降维概念",
          digest: null,
          narration: {
            text: "第二页讲聚类与降维。",
            bridge_in: "",
            target_seconds: 60,
            status: "draft",
            source: "ai_generated",
            model: "deepseek-flash",
            image_used: false,
            anchors: [],
            edited_by_teacher: false,
            reviewed_at: null,
            stale_reason: null,
          },
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const method = init.method ?? "GET";
        if (method !== "GET") writes.push({ url, method });
        if (url.endsWith("/quota")) return json({ used_today: 4, daily_limit: 300, available: true });
        if (url.endsWith("/audio")) return json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] });
        if (url.endsWith("/narrations")) return json(twoPageList);
        if (url.endsWith("/job")) {
          jobPolls += 1;
          return json({
            id: 31,
            material_id: 7,
            running: jobPolls < 2,
            queued: false,
            kind: "script",
            status: jobPolls < 2 ? "running" : "done",
            done: jobPolls,
            total: 2,
            message: "",
            failed: [],
          });
        }
        if (url.includes("/calibrate")) return json(report);
        return json({});
      }),
    );

    const flush = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    };

    render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
    await flush();

    const editor = screen.getByLabelText("讲解稿");
    expect(editor).toHaveValue("这一页先看监督学习的定义。");

    fireEvent.change(editor, { target: { value: "教师手改后的第一页草稿，暂未保存。" } });
    expect(editor).toHaveValue("教师手改后的第一页草稿，暂未保存。");

    // Switch to page 2 -> shows page 2 text, zero network writes
    fireEvent.click(screen.getByRole("button", { name: /第 2 页/ }));
    await flush();
    expect(screen.getByLabelText("讲解稿")).toHaveValue("第二页讲聚类与降维。");
    expect(writes).toHaveLength(0);

    // Advance 2s background job poll + silentRefresh while on page 2
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(jobPolls).toBeGreaterThanOrEqual(2);

    // Switch back to page 1 -> unsaved hand-edited draft is still intact!
    fireEvent.click(screen.getByRole("button", { name: /第 1 页/ }));
    await flush();
    expect(screen.getByLabelText("讲解稿")).toHaveValue("教师手改后的第一页草稿，暂未保存。");
    expect(writes).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

it("aborts in-flight /page-image on rapid page switch without falsely falling back to /page-pdf, and backs off /job errors", async () => {
  vi.useFakeTimers();
  try {
    const page1Signals: AbortSignal[] = [];
    const pdfUrls: string[] = [];
    const jobTimestamps: number[] = [];
    let nowMs = 0;
    let jobAttempt = 0;

    vi.stubGlobal("URL", class extends URL {
      static createObjectURL() {
        return "blob:slide-img";
      }
      static revokeObjectURL() {}
    });

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit = {}) => {
        if (url.endsWith("/narrations/1/page-image")) {
          if (init.signal) page1Signals.push(init.signal);
          return new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          });
        }
        if (url.endsWith("/narrations/2/page-image")) {
          return Promise.resolve(
            new Response("PNG", { status: 200, headers: { "Content-Type": "image/png" } }),
          );
        }
        if (url.endsWith("/page-pdf")) {
          pdfUrls.push(url);
          return Promise.resolve(new Response("%PDF-1.4", { status: 200 }));
        }
        if (url.endsWith("/quota")) {
          return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
        }
        if (url.endsWith("/audio")) {
          return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
        }
        if (url.endsWith("/narrations")) return Promise.resolve(json(list));
        if (url.endsWith("/job")) {
          jobAttempt += 1;
          jobTimestamps.push(nowMs);
          if (jobAttempt === 1) {
            return Promise.resolve(
              json({
                id: 40,
                material_id: 7,
                running: true,
                queued: false,
                kind: "script",
                status: "running",
                done: 1,
                total: 2,
                message: "",
                failed: [],
              }),
            );
          }
          if (jobAttempt <= 4) {
            return Promise.resolve(json({ detail: "temporary gateway error" }, 503));
          }
          return Promise.resolve(
            json({ running: false, queued: false, kind: "script", status: "done", done: 2, total: 2, message: "", failed: [] }),
          );
        }
        if (url.includes("/calibrate")) return Promise.resolve(json(report));
        return Promise.resolve(json({}));
      }),
    );

    render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(page1Signals).toHaveLength(1);
    expect(page1Signals[0].aborted).toBe(false);

    // Rapidly switch to page 2 while page 1 image is still downloading
    await act(async () => {
      screen.getByRole("button", { name: /第 2 页/ }).click();
      await Promise.resolve();
    });
    expect(page1Signals[0].aborted).toBe(true);
    // AbortError must NEVER trigger /page-pdf fallback!
    expect(pdfUrls).toHaveLength(0);

    // Verify /job error exponential backoff: 2s -> +2s (fail #1) -> +4s (fail #2) -> +8s (fail #3)
    const advance = async (ms: number) => {
      nowMs += ms;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };

    expect(jobTimestamps).toEqual([0]);
    await advance(2000); // t=2000: attempt 2 fails -> schedules +2000ms
    expect(jobTimestamps).toEqual([0, 2000]);
    await advance(2000); // t=4000: attempt 3 fails -> schedules +4000ms
    expect(jobTimestamps).toEqual([0, 2000, 4000]);
    await advance(2000); // t=6000: not yet!
    expect(jobTimestamps).toEqual([0, 2000, 4000]);
    await advance(2000); // t=8000: attempt 4 fails -> schedules +8000ms
    expect(jobTimestamps).toEqual([0, 2000, 4000, 8000]);
    await advance(8000); // t=16000: attempt 5 succeeds (terminal done)
    expect(jobTimestamps).toEqual([0, 2000, 4000, 8000, 16000]);
  } finally {
    vi.useRealTimers();
  }
});

it("retains v2 edits typed while v1 save is in-flight when v1 save settles", async () => {
  let resolvePut!: (res: Response) => void;
  let savedServerText = "这一页先看监督学习的定义。";

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method === "PUT" && url.endsWith("/narrations/1")) {
        const body = JSON.parse(String(init.body)) as { text: string };
        return new Promise<Response>((resolve) => {
          resolvePut = (res) => {
            savedServerText = body.text;
            resolve(res);
          };
        });
      }
      if (url.endsWith("/quota")) {
        return Promise.resolve(json({ used_today: 4, daily_limit: 300, available: true }));
      }
      if (url.endsWith("/audio")) {
        return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
      }
      if (url.endsWith("/narrations")) {
        return Promise.resolve(
          json({
            ...list,
            pages: [
              {
                ...list.pages[0],
                narration: { ...list.pages[0].narration!, text: savedServerText },
              },
              list.pages[1],
            ],
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "script", status: "done", done: 1, total: 1, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json(report));
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const editor = await screen.findByLabelText("讲解稿");
  await waitFor(() => expect(editor).toHaveValue("这一页先看监督学习的定义。"));

  await user.clear(editor);
  await user.type(editor, "第一版提交稿v1");
  await user.click(screen.getByRole("button", { name: /保存修改/ }));

  // While v1 PUT is still in-flight, teacher keeps typing v2 into textarea
  await user.type(editor, " + 继续补充v2");
  expect(editor).toHaveValue("第一版提交稿v1 + 继续补充v2");

  // v1 PUT finishes and triggers reload returning v1 -> v2 local draft MUST remain preserved!
  await act(async () => {
    resolvePut(json({ ok: true }));
    await Promise.resolve();
  });

  await waitFor(() =>
    expect(screen.getByRole("button", { name: /保存修改/ })).not.toBeDisabled(),
  );
  expect(screen.getByLabelText("讲解稿")).toHaveValue("第一版提交稿v1 + 继续补充v2");
});

it("isolates in-flight material A save from overwriting material B UI or draft after switching materials", async () => {
  let resolvePutA!: (res: Response) => void;
  const listB = {
    material_id: 8,
    title: "第 2 讲",
    coverage: { pages: 1, covered: 1, missing: 0, draft: 1, accepted: 0, rejected: 0, unavailable: 0, stale: 0 },
    pages: [
      {
        page_no: 1,
        title: "决策树",
        has_text: true,
        source_chars: 10,
        source_text: "信息增益",
        raw_text: "信息增益",
        digest: null,
        narration: {
          text: "课件B原始讲稿。",
          bridge_in: "",
          target_seconds: 60,
          status: "draft",
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: false,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: null,
          stale_reason: null,
        },
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method === "PUT" && url.includes("/materials/7/narrations/1")) {
        return new Promise<Response>((resolve) => {
          resolvePutA = resolve;
        });
      }
      if (url.includes("/materials/8/narrations") && !url.endsWith("/quota") && !url.endsWith("/audio") && !url.endsWith("/job")) {
        return Promise.resolve(json(listB));
      }
      if (url.endsWith("/narrations")) return Promise.resolve(json(list));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "script", status: "done", done: 1, total: 1, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json(report));
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  const view = render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const editorA = await screen.findByLabelText("讲解稿");
  await waitFor(() => expect(editorA).toHaveValue("这一页先看监督学习的定义。"));
  await user.type(editorA, "A修改");
  await user.click(screen.getByRole("button", { name: /保存修改/ }));

  // Switch component to material B while material A's PUT is still pending
  view.rerender(<NarrationReview courseId={3} materialId={8} title="第 2 讲" onClose={() => {}} />);

  const editorB = await screen.findByLabelText("讲解稿");
  await waitFor(() => expect(editorB).toHaveValue("课件B原始讲稿。"));
  await user.clear(editorB);
  await user.type(editorB, "课件B新草稿");

  // Material A's PUT settles late -> must NOT overwrite Material B's data or clear Material B's draft!
  await act(async () => {
    resolvePutA(json({ ok: true }));
    await Promise.resolve();
  });

  expect(screen.getByLabelText("讲解稿")).toHaveValue("课件B新草稿");
  await user.click(screen.getByRole("button", { name: /查看原始解析文本 · 待整理/ }));
  expect(screen.getByLabelText("本页 PPT 原文")).toHaveTextContent("信息增益");
});

it("initializes pageNo when silentRefresh finishes ahead of initial load and still clears busy=load when load settles", async () => {
  vi.useFakeTimers();
  try {
    let resolveInitialList!: (res: Response) => void;
    let listCalls = 0;
    let jobCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/narrations")) {
          listCalls += 1;
          if (listCalls === 1) {
            // Slow initial load()
            return new Promise<Response>((resolve) => {
              resolveInitialList = resolve;
            });
          }
          // Fast silentRefresh()
          return Promise.resolve(json(list));
        }
        if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
        if (url.endsWith("/audio")) return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
        if (url.endsWith("/job")) {
          jobCalls += 1;
          return Promise.resolve(
            json({
              id: 55,
              material_id: 7,
              running: jobCalls === 1,
              queued: false,
              kind: "script",
              status: jobCalls === 1 ? "running" : "done",
              done: jobCalls,
              total: 2,
              message: "",
              failed: [],
            }),
          );
        }
        if (url.includes("/calibrate")) return Promise.resolve(json(report));
        return Promise.resolve(json({}));
      }),
    );

    render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Advance 2s /job poll -> triggers silentRefresh() while initial load() is still pending!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(listCalls).toBeGreaterThanOrEqual(2);

    // silentRefresh already initialized pageNo=1 and rendered page 1 editor!
    expect(screen.getByLabelText("讲解稿")).toHaveValue("这一页先看监督学习的定义。");

    // Now let the slow initial load() settle -> busy="load" MUST be cleared so buttons become enabled!
    await act(async () => {
      resolveInitialList(json(list));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole("button", { name: /^接受$/ })).not.toBeDisabled();
  } finally {
    vi.useRealTimers();
  }
});

it("dispatches onKnowledgeUpdated at most once per pipeline job.id and retries explicit taskRevision checks on transient errors", async () => {
  vi.useFakeTimers();
  try {
    let phase: "idle" | "running" | "done" | "rev-fail" | "rev-ok" = "idle";
    let failCount = 0;
    const jobHits: number[] = [];
    let nowMs = 0;

    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit = {}) => {
        const method = init.method ?? "GET";
        if (url.endsWith("/pipeline") && method === "POST") {
          phase = "running";
          return Promise.resolve(json({ ok: true }, 202));
        }
        if (url.endsWith("/job")) {
          jobHits.push(nowMs);
          if (phase === "idle") {
            return Promise.resolve(
              json({ id: 70, running: false, queued: false, kind: "pipeline", status: "done", done: 2, total: 2, message: "", failed: [] }),
            );
          }
          if (phase === "running") {
            phase = "done";
            return Promise.resolve(
              json({ id: 71, running: true, queued: false, kind: "pipeline", status: "running", stage: "script", done: 1, total: 2, message: "", failed: [] }),
            );
          }
          if (phase === "done") {
            return Promise.resolve(
              json({ id: 71, running: false, queued: false, kind: "pipeline", status: "done", stage: "knowledge", done: 2, total: 2, message: "", failed: [] }),
            );
          }
          if (phase === "rev-fail") {
            failCount += 1;
            if (failCount <= 2) {
              return Promise.resolve(json({ detail: "network offline" }, 503));
            }
            phase = "rev-ok";
            return Promise.resolve(
              json({ id: 72, running: false, queued: false, kind: "pipeline", status: "done", done: 2, total: 2, message: "", failed: [] }),
            );
          }
          return Promise.resolve(
            json({ id: 72, running: false, queued: false, kind: "pipeline", status: "done", done: 2, total: 2, message: "", failed: [] }),
          );
        }
        if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
        if (url.endsWith("/audio")) return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
        if (url.endsWith("/narrations")) return Promise.resolve(json(list));
        if (url.includes("/calibrate")) return Promise.resolve(json(report));
        return Promise.resolve(json({}));
      }),
    );

    const onKnowledgeUpdated = vi.fn();
    const view = render(
      <NarrationWorkbench
        courseId={3}
        materialId={7}
        title="第 1 讲"
        mode="full"
        onKnowledgeUpdated={onKnowledgeUpdated}
        taskRevision={0}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    // Historical already-done job 70 on mount does NOT fire onKnowledgeUpdated
    expect(onKnowledgeUpdated).toHaveBeenCalledTimes(0);

    // Run pipeline -> job 71 transitions running -> done -> fires onKnowledgeUpdated ONCE (not twice!)
    await act(async () => {
      screen.getByRole("button", { name: /一键生成讲义/ }).click();
      await Promise.resolve();
    });
    nowMs += 2000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(onKnowledgeUpdated).toHaveBeenCalledTimes(1);

    // Now idle: trigger explicit taskRevision=1 while /job fails twice (503) -> backs off 2s -> 4s and recovers!
    phase = "rev-fail";
    const baseHits = jobHits.length;
    view.rerender(
      <NarrationWorkbench
        courseId={3}
        materialId={7}
        title="第 1 讲"
        mode="full"
        onKnowledgeUpdated={onKnowledgeUpdated}
        taskRevision={1}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(jobHits.length).toBe(baseHits + 1); // fail #1 -> schedules +2000ms

    nowMs += 2000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(jobHits.length).toBe(baseHits + 2); // fail #2 -> schedules +4000ms

    nowMs += 4000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(jobHits.length).toBe(baseHits + 3); // attempt #3 succeeds with new job 72!
    expect(onKnowledgeUpdated).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("releases audio listen loading immediately on slide switch and revokes audio ObjectURL when unmounted right on blob return", async () => {
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let resolveAudio1!: (res: Response) => void;
  let unmountOnAudioUrl: (() => void) | null = null;
  let audioCall = 0;

  vi.stubGlobal("URL", class extends URL {
    static createObjectURL(obj: Blob | MediaSource) {
      const mime = typeof (obj as Blob | undefined)?.type === "string" ? (obj as Blob).type : "";
      const isAudio = mime.includes("audio/mpeg");
      const u = isAudio ? `blob:narration-audio-${audioCall}` : `blob:page-${createdUrls.length}`;
      createdUrls.push(u);
      if (isAudio && unmountOnAudioUrl) {
        const fn = unmountOnAudioUrl;
        unmountOnAudioUrl = null;
        // Schedule unmount right in the microtask before React passive effects can commit `clip`
        queueMicrotask(fn);
      }
      return u;
    }
    static revokeObjectURL(u: string) {
      revokedUrls.push(u);
    }
  });

  const acceptedTwoPages = {
    ...list,
    pages: [
      {
        ...list.pages[0],
        narration: { ...list.pages[0].narration!, status: "accepted" as const },
      },
      {
        page_no: 2,
        title: "第二页",
        has_text: true,
        source_chars: 10,
        source_text: "第二页正文",
        raw_text: "第二页正文",
        digest: null,
        narration: {
          text: "第二页已接受讲稿。",
          bridge_in: "",
          target_seconds: 60,
          status: "accepted" as const,
          source: "ai_generated" as const,
          model: "deepseek-flash",
          image_used: false,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: "2026-11-26T12:00:00Z",
          stale_reason: null,
        },
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      if (url.endsWith("/narrations/1/audio/file") && (init.method ?? "GET") === "GET") {
        audioCall += 1;
        if (audioCall === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return new Promise<Response>((resolve) => {
          resolveAudio1 = resolve;
        });
      }
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "Meilin",
            model: "zonos3-mini",
            pages: [
              { page_no: 1, status: "accepted", ready: true, seconds: 10 },
              { page_no: 2, status: "accepted", ready: true, seconds: 12 },
            ],
          }),
        );
      }
      if (url.endsWith("/narrations")) return Promise.resolve(json(acceptedTwoPages));
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "audio", status: "done", done: 2, total: 2, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json(report));
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  const view = render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const listenBtn1 = await screen.findByRole("button", { name: /试听/ });
  await waitFor(() => expect(listenBtn1).not.toBeDisabled());

  // 1) Click 试听 on page 1 -> shows 加载中…, then immediately switch to page 2 -> buttons on page 2 are NOT locked!
  await user.click(listenBtn1);
  expect(await screen.findByRole("button", { name: /加载中/ })).toBeDisabled();

  await user.click(screen.getByRole("button", { name: /第 2 页/ }));
  const listenBtn2 = await screen.findByRole("button", { name: /试听/ });
  expect(listenBtn2).not.toBeDisabled();
  expect(screen.getByRole("button", { name: /重新合成/ })).not.toBeDisabled();

  // 2) Switch back to page 1, click 试听 again, and unmount right as the audio blob URL is created -> URL is still revoked!
  await user.click(screen.getByRole("button", { name: /第 1 页/ }));
  await user.click(await screen.findByRole("button", { name: /试听/ }));
  await waitFor(() => expect(audioCall).toBe(2));

  unmountOnAudioUrl = () => view.unmount();
  await act(async () => {
    resolveAudio1(new Response("ID3audio", { status: 200, headers: { "Content-Type": "audio/mpeg" } }));
  });

  await waitFor(() => expect(createdUrls).toContain("blob:narration-audio-2"));
  expect(revokedUrls).toContain("blob:narration-audio-2");
});

it("preserves reverted draft when teacher edits back to previous saved text while save request is still in-flight", async () => {
  let savedServerText = "这一页先看监督学习的定义。";
  let resolvePutSave!: (res: Response) => void;

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (url.endsWith("/narrations/1") && method === "PUT") {
        const payload = JSON.parse(String(init.body)) as { text: string };
        return new Promise<Response>((resolve) => {
          resolvePutSave = (res) => {
            savedServerText = payload.text;
            resolve(res);
          };
        });
      }
      if (url.endsWith("/narrations") && method === "GET") {
        return Promise.resolve(
          json({
            ...list,
            pages: [
              {
                ...list.pages[0],
                narration: {
                  ...list.pages[0].narration!,
                  text: savedServerText,
                },
              },
            ],
          }),
        );
      }
      if (url.endsWith("/quota")) {
        return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      }
      if (url.endsWith("/audio")) {
        return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "pipeline", status: "done", done: 1, total: 1, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json(report));
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const editor = (await screen.findByLabelText("讲解稿")) as HTMLTextAreaElement;
  await waitFor(() => expect(editor.value).toBe("这一页先看监督学习的定义。"));

  // 1) Edit to v1 and click Save (PUT v1 stays in-flight; `saved` is still the original text)
  await user.clear(editor);
  await user.type(editor, "在途提交的新讲稿v1");
  await user.click(screen.getByRole("button", { name: /保存修改/ }));
  expect(resolvePutSave).toBeTypeOf("function");

  // 2) While PUT v1 is in-flight, revert textarea back to the original `saved` text
  await user.clear(editor);
  await user.type(editor, "这一页先看监督学习的定义。");
  expect(editor.value).toBe("这一页先看监督学习的定义。");

  // 3) Resolve PUT v1 + reload (`saved` becomes "在途提交的新讲稿v1") -> reverted text MUST NOT be lost!
  await act(async () => {
    resolvePutSave(json({ ok: true }));
    await Promise.resolve();
  });

  await waitFor(() =>
    expect(screen.getByRole("button", { name: /保存修改/ })).not.toBeDisabled(),
  );
  expect(editor.value).toBe("这一页先看监督学习的定义。");
});

it("releases silentInFlightRef synchronously on material switch so material B starts its own silent refresh immediately", async () => {
  vi.useFakeTimers();
  try {
    let mat7NarrationsFetches = 0;
    let mat8NarrationsFetches = 0;
    let mat7JobPolls = 0;
    let mat8JobPolls = 0;
    const neverSettlingMat7SilentSignals: AbortSignal[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit = {}) => {
        if (url.includes("/materials/7/narrations/job")) {
          mat7JobPolls += 1;
          return Promise.resolve(
            json({
              id: 801,
              running: true,
              queued: false,
              kind: "pipeline",
              status: "running",
              stage: "script",
              done: mat7JobPolls,
              total: 5,
              message: "",
              failed: [],
            }),
          );
        }
        if (url.includes("/materials/8/narrations/job")) {
          mat8JobPolls += 1;
          return Promise.resolve(
            json({
              id: 802,
              running: true,
              queued: false,
              kind: "pipeline",
              status: "running",
              stage: "script",
              done: mat8JobPolls,
              total: 5,
              message: "",
              failed: [],
            }),
          );
        }
        if (url.endsWith("/materials/7/narrations")) {
          mat7NarrationsFetches += 1;
          if (mat7NarrationsFetches >= 2) {
            if (init.signal) neverSettlingMat7SilentSignals.push(init.signal);
            // Simulate a slow/unsettled silentRefresh promise on Material 7 whose .finally() hasn't run yet
            return new Promise<Response>(() => {});
          }
          return Promise.resolve(json(list));
        }
        if (url.endsWith("/materials/8/narrations")) {
          mat8NarrationsFetches += 1;
          return Promise.resolve(
            json({
              ...list,
              material_id: 8,
              title: "第 2 讲",
              pages: [
                {
                  ...list.pages[0],
                  narration: {
                    ...list.pages[0].narration!,
                    text:
                      mat8NarrationsFetches >= 2
                        ? "课件8静默刷新后的最新讲稿"
                        : "课件8初始讲稿",
                  },
                },
              ],
            }),
          );
        }
        if (url.endsWith("/quota")) {
          return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
        }
        if (url.endsWith("/audio")) {
          return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
        }
        if (url.includes("/calibrate")) return Promise.resolve(json(report));
        return Promise.resolve(json({}));
      }),
    );

    const view = render(
      <NarrationWorkbench courseId={3} materialId={7} title="第 1 讲" mode="script" />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Advance 2000ms so Material 7's job progress changes (done 1 -> 2) and starts silentRefresh (unsettled)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mat7NarrationsFetches).toBe(2);
    expect(neverSettlingMat7SilentSignals).toHaveLength(1);
    expect(neverSettlingMat7SilentSignals[0].aborted).toBe(false);

    // Switch immediately to Material 8 while Material 7's silentRefresh promise has NOT settled!
    view.rerender(
      <NarrationWorkbench courseId={3} materialId={8} title="第 2 讲" mode="script" />,
    );
    expect(neverSettlingMat7SilentSignals[0].aborted).toBe(true);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mat8NarrationsFetches).toBe(1);

    // Advance 2000ms so Material 8's job progress changes (done 1 -> 2): Material 8 MUST run its own silentRefresh!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mat8NarrationsFetches).toBe(2);
    expect((screen.getByLabelText("讲解稿") as HTMLTextAreaElement).value).toBe(
      "课件8静默刷新后的最新讲稿",
    );
  } finally {
    vi.useRealTimers();
  }
});

it("adopts initial load snapshot even when an overlapping background silentRefresh fails with 503", async () => {
  vi.useFakeTimers();
  try {
    let narrationsCall = 0;
    let jobCall = 0;
    let resolveInitialList!: (res: Response) => void;

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/narrations")) {
          narrationsCall += 1;
          if (narrationsCall === 1) {
            return new Promise<Response>((resolve) => {
              resolveInitialList = resolve;
            });
          }
          // Call #2 is silentRefresh -> fails with 503 before initial load resolves!
          return Promise.resolve(json({ detail: "temporary gateway error" }, 503));
        }
        if (url.endsWith("/job")) {
          jobCall += 1;
          return Promise.resolve(
            json({
              id: 901,
              running: true,
              queued: false,
              kind: "pipeline",
              status: "running",
              stage: "script",
              done: jobCall,
              total: 4,
              message: "",
              failed: [],
            }),
          );
        }
        if (url.endsWith("/quota")) {
          return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
        }
        if (url.endsWith("/audio")) {
          return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
        }
        if (url.includes("/calibrate")) return Promise.resolve(json(report));
        return Promise.resolve(json({}));
      }),
    );

    render(<NarrationWorkbench courseId={3} materialId={7} title="第 1 讲" mode="script" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(narrationsCall).toBe(1);

    // Advance 2000ms -> /job advances done 1 -> 2 -> triggers silentRefresh (call #2) which fails with 503
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(narrationsCall).toBe(2);

    // Now initial load (call #1) succeeds -> its valid snapshot MUST still be adopted!
    await act(async () => {
      resolveInitialList(json(list));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect((screen.getByLabelText("讲解稿") as HTMLTextAreaElement).value).toBe(
      "这一页先看监督学习的定义。",
    );
  } finally {
    vi.useRealTimers();
  }
});

it("preserves explicit taskRevision retry backoff when an older in-flight idle /job request resolves first", async () => {
  vi.useFakeTimers();
  try {
    let jobCall = 0;
    let resolveInFlightIdleJob!: (res: Response) => void;
    const onKnowledgeUpdated = vi.fn();

    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/job")) {
          jobCall += 1;
          if (jobCall === 1) {
            // Poll #1 is already in-flight before taskRevision=1 arrives
            return new Promise<Response>((resolve) => {
              resolveInFlightIdleJob = resolve;
            });
          }
          if (jobCall === 2) {
            // Immediate repoll for taskRevision=1 fails with 503
            return Promise.resolve(json({ detail: "service busy" }, 503));
          }
          // Backoff retry (#3) succeeds with newly finished pipeline job 99
          return Promise.resolve(
            json({
              id: 99,
              running: false,
              queued: false,
              kind: "pipeline",
              status: "done",
              stage: "knowledge",
              done: 2,
              total: 2,
              message: "",
              failed: [],
            }),
          );
        }
        if (url.endsWith("/narrations")) return Promise.resolve(json(list));
        if (url.endsWith("/quota")) {
          return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
        }
        if (url.endsWith("/audio")) {
          return Promise.resolve(json({ available: true, voice: "Meilin", model: "zonos3-mini", pages: [] }));
        }
        if (url.includes("/calibrate")) return Promise.resolve(json(report));
        return Promise.resolve(json({}));
      }),
    );

    const view = render(
      <NarrationWorkbench
        courseId={3}
        materialId={7}
        title="第 1 讲"
        mode="full"
        onKnowledgeUpdated={onKnowledgeUpdated}
        taskRevision={0}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(jobCall).toBe(1);

    // Trigger explicit taskRevision=1 WHILE poll #1 is still in-flight!
    view.rerender(
      <NarrationWorkbench
        courseId={3}
        materialId={7}
        title="第 1 讲"
        mode="full"
        onKnowledgeUpdated={onKnowledgeUpdated}
        taskRevision={1}
      />,
    );

    // Resolve older poll #1 with idle historical state -> immediately triggers poll #2 which fails with 503
    await act(async () => {
      resolveInFlightIdleJob(
        json({
          id: 70,
          running: false,
          queued: false,
          kind: "pipeline",
          status: "done",
          done: 2,
          total: 2,
          message: "",
          failed: [],
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(jobCall).toBe(2);
    expect(onKnowledgeUpdated).toHaveBeenCalledTimes(0);

    // Because explicitCheckMinSeq was NOT cleared by poll #1, poll #2's 503 MUST schedule a 2000ms retry!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(jobCall).toBe(3);
    expect(onKnowledgeUpdated).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("shows explicit 补齐 N 页配音 CTA for 3/4 voiced deck in focus mode and updates visibility hint for accepted vs dirty script", async () => {
  const acceptedFourPages = {
    material_id: 11,
    title: "第 2 讲 列表与循环",
    coverage: { pages: 4, covered: 4, missing: 0, draft: 0, accepted: 4, rejected: 0, unavailable: 0, stale: 0 },
    pages: [1, 2, 3, 4].map((n) => ({
      page_no: n,
      title: `内容页 ${n}`,
      has_text: true,
      source_chars: 20,
      source_text: `第 ${n} 页原文`,
      raw_text: `第 ${n} 页原文`,
      digest: null,
      narration: {
        text: `第 ${n} 页已接受口播讲稿。`,
        target_seconds: 20,
        status: "accepted" as const,
        source: "ai_generated",
        model: "deepseek-flash",
        image_used: true,
        anchors: [],
        edited_by_teacher: false,
        reviewed_at: "2026-12-01T00:00:00Z",
        stale_reason: null,
      },
    })),
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.endsWith("/narrations")) return Promise.resolve(json(acceptedFourPages));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "longanhuan_v3.1",
            voice_name: "longanhuan_v3.1",
            system_voice: "longanhuan_v3.1",
            model: "cosyvoice-v3",
            mismatched_count: 0,
            pages: [
              { page_no: 1, status: "accepted", ready: true, seconds: 10 },
              { page_no: 2, status: "accepted", ready: true, seconds: 11 },
              { page_no: 3, status: "accepted", ready: true, seconds: 9 },
              { page_no: 4, status: "accepted", ready: false, seconds: null },
            ],
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "audio", status: "done", done: 3, total: 4, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json({ report: null }));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.endsWith("/course-studio/videos")) return Promise.resolve(json({ ffmpeg_available: true, chapters: [], items: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  render(
    <NarrationWorkbench
      courseId={3}
      materialId={11}
      title="第 2 讲 列表与循环"
      mode="focus"
      focusContext={{
        activePanel: "script",
        onPanelChange: () => undefined,
        hasChapters: true,
        selectedInsertedId: null,
        onSelectInsertedId: () => undefined,
        onInsertedItemsChanged: () => undefined,
        onReloadInserted: async () => undefined,
      }}
    />,
  );

  const coreOps = await screen.findByRole("region", { name: "课件核心操作" });
  const primaryBtns = within(coreOps)
    .getAllByRole("button")
    .filter((btn) => btn.className.includes("bg-primary "));
  expect(primaryBtns).toHaveLength(1);
  expect(primaryBtns[0]).toHaveTextContent("补齐 1 页配音");
  expect(screen.queryByText(/补充完成/)).not.toBeInTheDocument();

  // Accepted clean page shows live student-visibility note instead of pre-acceptance hint
  expect(screen.getByText("当前讲稿已对学生可见，支持配音与视频收录。")).toBeVisible();
  expect(screen.queryByText(/接受后学生才能看到本页讲稿/)).not.toBeInTheDocument();

  // Editing an accepted page replaces the live-visible note with an unsaved-change warning
  const textarea = screen.getByLabelText("第 1 页口播讲稿") as HTMLTextAreaElement;
  await user.type(textarea, "追加一句说明");
  expect(screen.getByText("当前有未保存修改，保存后学生才能看到更新后的本页讲稿。")).toBeVisible();
  expect(screen.queryByText(/当前讲稿已对学生可见/)).not.toBeInTheDocument();

  // Reverting back to saved accepted text restores the clean student-visible state
  await user.clear(textarea);
  await user.type(textarea, "第 1 页已接受口播讲稿。");
  expect(screen.getByText("当前讲稿已对学生可见，支持配音与视频收录。")).toBeVisible();
});

it("shows 补齐 N 页讲稿 / fallback 补齐讲稿 & 补齐配音 and preserves pre-acceptance hint on draft/missing pages", async () => {
  const partialDeck = {
    material_id: 12,
    title: "第 3 讲 函数",
    coverage: { pages: 4, covered: 3, missing: 1, draft: 1, accepted: 2, rejected: 0, unavailable: 0, stale: 0 },
    pages: [
      {
        page_no: 1,
        title: "已接受页 1",
        has_text: true,
        source_chars: 18,
        source_text: "原文 1",
        raw_text: "原文 1",
        digest: null,
        narration: {
          text: "第一页已接受讲稿。",
          target_seconds: 20,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
      {
        page_no: 2,
        title: "已接受页 2",
        has_text: true,
        source_chars: 18,
        source_text: "原文 2",
        raw_text: "原文 2",
        digest: null,
        narration: {
          text: "第二页已接受讲稿。",
          target_seconds: 20,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
      {
        page_no: 3,
        title: "待审页 3",
        has_text: true,
        source_chars: 18,
        source_text: "原文 3",
        raw_text: "原文 3",
        digest: null,
        narration: {
          text: "第三页待审草稿。",
          target_seconds: 20,
          status: "draft" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: null,
          stale_reason: null,
        },
      },
      {
        page_no: 4,
        title: "缺失页 4",
        has_text: true,
        source_chars: 18,
        source_text: "原文 4",
        raw_text: "原文 4",
        digest: null,
        narration: null,
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.endsWith("/narrations")) return Promise.resolve(json(partialDeck));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "longanhuan_v3.1",
            voice_name: "longanhuan_v3.1",
            system_voice: "longanhuan_v3.1",
            model: "cosyvoice-v3",
            mismatched_count: 0,
            pages: [
              { page_no: 1, status: "accepted", ready: true, seconds: 8 },
              { page_no: 2, status: "accepted", ready: true, seconds: 9 },
              { page_no: 3, status: "draft", ready: false, seconds: null },
              { page_no: 4, status: "missing", ready: false, seconds: null },
            ],
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "pipeline", status: "done", done: 3, total: 4, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json({ report: null }));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.endsWith("/course-studio/videos")) return Promise.resolve(json({ ffmpeg_available: true, chapters: [], items: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({}));
    }),
  );

  const user = userEvent.setup();
  const { unmount } = render(
    <NarrationWorkbench
      courseId={3}
      materialId={12}
      title="第 3 讲 函数"
      mode="focus"
      focusContext={{
        activePanel: "script",
        onPanelChange: () => undefined,
        hasChapters: true,
        selectedInsertedId: null,
        onSelectInsertedId: () => undefined,
        onInsertedItemsChanged: () => undefined,
        onReloadInserted: async () => undefined,
      }}
    />,
  );

  const coreOps = await screen.findByRole("region", { name: "课件核心操作" });
  expect(within(coreOps).getByRole("button", { name: "一键生成讲义" })).toHaveTextContent("补齐 1 页讲稿");
  // All accepted pages (2/2) are already voiced while 2 pages are unaccepted -> falls back to 补齐配音
  expect(within(coreOps).getByRole("button", { name: "生成全文配音" })).toHaveTextContent("补齐配音");
  expect(screen.queryByText(/补充完成/)).not.toBeInTheDocument();

  // Page 1 (accepted) -> live visible copy
  expect(screen.getByText("当前讲稿已对学生可见，支持配音与视频收录。")).toBeVisible();

  // Page 3 (draft) -> pre-acceptance hint preserved
  await user.click(screen.getByRole("button", { name: /第 3 页/ }));
  expect(await screen.findByText("接受后学生才能看到本页讲稿，并支持配音与视频收录。")).toBeVisible();
  expect(screen.queryByText(/当前讲稿已对学生可见/)).not.toBeInTheDocument();

  // Page 4 (missing) -> pre-acceptance hint preserved
  await user.click(screen.getByRole("button", { name: /第 4 页/ }));
  expect(screen.getByText("接受后学生才能看到本页讲稿，并支持配音与视频收录。")).toBeVisible();

  unmount();

  // Legacy script mode (NarrationPageEditor) + zero-missing fallback 补齐讲稿
  const noMissingPartialDeck = {
    ...partialDeck,
    material_id: 13,
    coverage: { pages: 4, covered: 4, missing: 0, draft: 2, accepted: 2, rejected: 0, unavailable: 0, stale: 0 },
    pages: [
      partialDeck.pages[0],
      partialDeck.pages[1],
      partialDeck.pages[2],
      {
        ...partialDeck.pages[3],
        narration: {
          text: "第四页待审草稿。",
          target_seconds: 20,
          status: "draft" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: false,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: null,
          stale_reason: null,
        },
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.endsWith("/narrations")) return Promise.resolve(json(noMissingPartialDeck));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "longanhuan_v3.1",
            voice_name: "longanhuan_v3.1",
            system_voice: "longanhuan_v3.1",
            model: "cosyvoice-v3",
            mismatched_count: 0,
            pages: [
              { page_no: 1, status: "accepted", ready: true, seconds: 8 },
              { page_no: 2, status: "accepted", ready: false, seconds: null },
              { page_no: 3, status: "draft", ready: false, seconds: null },
              { page_no: 4, status: "draft", ready: false, seconds: null },
            ],
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "pipeline", status: "done", done: 4, total: 4, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json({ report: null }));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({}));
    }),
  );

  render(<NarrationWorkbench courseId={3} materialId={13} title="第 3 讲 函数" mode="script" />);

  const legacyCoreOps = await screen.findByRole("region", { name: "课件核心操作" });
  expect(within(legacyCoreOps).getByRole("button", { name: "一键生成讲义" })).toHaveTextContent("补齐讲稿");
  expect(within(legacyCoreOps).getByRole("button", { name: "生成全文配音" })).toHaveTextContent("补齐 1 页配音");
  expect(screen.queryByText(/补充完成/)).not.toBeInTheDocument();

  // Page 1 (accepted) in NarrationPageEditor -> live visible copy
  expect(screen.getByText("当前讲稿已对学生可见，支持配音与视频收录。")).toBeVisible();
  expect(screen.queryByText(/接受后学生才能看到本页讲稿/)).not.toBeInTheDocument();

  // Dirty edit on Page 1 switches to unsaved-change hint
  const legacyTextarea = screen.getByLabelText("讲解稿") as HTMLTextAreaElement;
  await user.type(legacyTextarea, "补充");
  expect(screen.getByText("当前有未保存修改，保存后学生才能看到更新后的本页讲稿。")).toBeVisible();

  // Switch to Page 3 (draft) -> pre-acceptance hint shown
  await user.click(screen.getByRole("button", { name: /第 3 页/ }));
  expect(await screen.findByText("接受后学生才能看到本页讲稿，并支持配音与视频收录。")).toBeVisible();
});

it("renders 2 focus layout switcher buttons without 胶片故事板, safely falls back legacy storyboard localStorage to 三栏创作室, and preserves current page & unsaved draft across 三栏创作室 and 讲稿长卷", async () => {
  expect(FOCUS_LAYOUT_OPTIONS.map((o) => o.key)).toEqual(["studio", "scroll"]);
  window.localStorage.setItem(FOCUS_LAYOUT_STORAGE_KEY, "storyboard");
  expect(readStoredFocusLayout()).toBe("studio");

  const fourPageDeck = {
    material_id: 14,
    title: "第一章讲义：欢迎来到代码小镇",
    coverage: { pages: 4, covered: 4, missing: 0, draft: 1, accepted: 3, rejected: 0, unavailable: 0, stale: 0 },
    pages: [
      {
        page_no: 1,
        title: "欢迎与 print 输出",
        has_text: true,
        source_chars: 24,
        source_text: "print('欢迎来到青松学镇')",
        raw_text: "print('欢迎来到青松学镇')",
        digest: {
          title: "欢迎与 print 输出",
          topic: "认识 print 输出语句",
          tags: ["print"],
          text: "使用 print 向控制台输出欢迎词。",
          status: "accepted",
          source: "ai",
          image_state: "sent",
          model: "deepseek-flash",
        },
        narration: {
          text: "第一页口播讲稿：认识 print 输出函数。",
          target_seconds: 18,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: ["print 函数", "英文引号"],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
      {
        page_no: 2,
        title: "f-string 格式化",
        has_text: true,
        source_chars: 28,
        source_text: "print(f'{town}')",
        raw_text: "print(f'{town}')",
        digest: null,
        narration: {
          text: "第二页口播讲稿：使用 f-string 拼接变量。",
          target_seconds: 20,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: ["f-string"],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
      {
        page_no: 3,
        title: "变量命名规则",
        has_text: true,
        source_chars: 22,
        source_text: "score = 10",
        raw_text: "score = 10",
        digest: null,
        narration: {
          text: "第三页待审讲稿：变量只能由字母数字下划线组成。",
          target_seconds: 19,
          status: "draft" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: ["字母数字下划线", "单等号赋值"],
          edited_by_teacher: false,
          reviewed_at: null,
          stale_reason: null,
        },
      },
      {
        page_no: 4,
        title: "input 互动输入",
        has_text: true,
        source_chars: 26,
        source_text: "age = int(input())",
        raw_text: "age = int(input())",
        digest: null,
        narration: {
          text: "第四页口播讲稿：input 返回字符串，需用 int 转换。",
          target_seconds: 21,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: ["input 返回 str"],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
    ],
  };

  const kps = [
    {
      id: 101,
      stable_id: "kp-101",
      chapter_id: 1,
      section: "1.1",
      title: "print 输出与 f-string",
      brief: "",
      question_count: 1,
      sources: [{ material_id: 14, material_title: fourPageDeck.title, pages: [1, 2] }],
    },
    {
      id: 102,
      stable_id: "kp-102",
      chapter_id: 1,
      section: "1.2",
      title: "变量命名与 input",
      brief: "",
      question_count: 1,
      sources: [{ material_id: 14, material_title: fourPageDeck.title, pages: [3, 4] }],
    },
  ];

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (url.endsWith("/narrations") && method === "GET") return Promise.resolve(json(fourPageDeck));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 2, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "longanhuan_v3.1",
            voice_name: "longanhuan_v3.1",
            system_voice: "longanhuan_v3.1",
            model: "cosyvoice-v3",
            mismatched_count: 0,
            pages: [1, 2, 3, 4].map((n) => ({
              page_no: n,
              status: n === 3 ? "draft" : "accepted",
              ready: n !== 3,
              seconds: n !== 3 ? 17 : null,
            })),
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "pipeline", status: "done", done: 4, total: 4, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json({ report: null }));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.endsWith("/course-studio/videos")) return Promise.resolve(json({ ffmpeg_available: true, chapters: [], items: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({ ok: true }));
    }),
  );

  function FocusLayoutHarness() {
    const [activePanel, setActivePanel] = useState<FocusInspectorPanel>("script");
    const [selectedInsertedId, setSelectedInsertedId] = useState<number | null>(null);
    return (
      <NarrationWorkbench
        courseId={3}
        materialId={14}
        title={fourPageDeck.title}
        mode="focus"
        materialPoints={kps}
        insertedPages={[]}
        focusContext={{
          activePanel,
          onPanelChange: setActivePanel,
          hasChapters: true,
          selectedInsertedId,
          onSelectInsertedId: setSelectedInsertedId,
          onInsertedItemsChanged: () => undefined,
          onReloadInserted: async () => undefined,
        }}
      />
    );
  }

  const user = userEvent.setup();
  const view = render(<FocusLayoutHarness />);

  // Legacy "storyboard" in localStorage safely fell back to "studio", and 胶片故事板 button is completely removed
  const switcher = await screen.findByRole("group", { name: "切换精编视图" });
  const studioBtn = within(switcher).getByRole("button", { name: "三栏创作室" });
  const scrollBtn = within(switcher).getByRole("button", { name: "讲稿长卷" });
  expect(within(switcher).queryByRole("button", { name: "胶片故事板" })).not.toBeInTheDocument();
  expect(within(switcher).getAllByRole("button")).toHaveLength(2);
  expect(studioBtn).toHaveAttribute("aria-pressed", "true");
  expect(scrollBtn).toHaveAttribute("aria-pressed", "false");
  expect(document.querySelector('[data-focus-layout="studio"]')).not.toBeNull();
  expect(document.querySelector('[data-focus-layout="storyboard"]')).toBeNull();

  // Switch to Page 3 in Studio View and edit draft without saving yet
  await user.click(screen.getByRole("button", { name: /第 3 页/ }));
  expect(await screen.findByText("第 3 / 4 页")).toBeVisible();
  const studioEditor = screen.getByLabelText("第 3 页口播讲稿") as HTMLTextAreaElement;
  await user.type(studioEditor, "（跨视图保留的手改草稿）");
  expect(studioEditor.value).toContain("（跨视图保留的手改草稿）");

  // Switch to 讲稿长卷 -> persists "scroll" to localStorage and preserves unsaved Page 3 draft
  await user.click(scrollBtn);
  expect(window.localStorage.getItem(FOCUS_LAYOUT_STORAGE_KEY)).toBe("scroll");
  expect(scrollBtn).toHaveAttribute("aria-pressed", "true");
  expect(studioBtn).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByDisplayValue(/（跨视图保留的手改草稿）/)).toBeVisible();

  // Switch back to 三栏创作室 -> Page 3 and unsaved draft are still intact
  await user.click(studioBtn);
  expect(window.localStorage.getItem(FOCUS_LAYOUT_STORAGE_KEY)).toBe("studio");
  expect(document.querySelector('[data-focus-layout="studio"]')).not.toBeNull();
  expect((screen.getByLabelText("第 3 页口播讲稿") as HTMLTextAreaElement).value).toContain(
    "（跨视图保留的手改草稿）",
  );

  // Remounting with "scroll" in localStorage restores 讲稿长卷
  window.localStorage.setItem(FOCUS_LAYOUT_STORAGE_KEY, "scroll");
  view.unmount();
  render(<FocusLayoutHarness />);
  const remountedSwitcher = await screen.findByRole("group", { name: "切换精编视图" });
  expect(within(remountedSwitcher).getByRole("button", { name: "讲稿长卷" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("renders Carbon V1 script panel with 28-bar waveform voice dock, controlled audio playback/seeking, and smart action hierarchy", async () => {
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() {
      return "blob:carbon-page-audio";
    }
    static revokeObjectURL() {}
  });

  const savedCalls: { url: string; method: string; body?: unknown }[] = [];
  const threePageDeck = {
    material_id: 18,
    title: "Carbon V1 讲稿与波形测试",
    coverage: { pages: 3, covered: 3, missing: 0, draft: 1, accepted: 1, rejected: 1, unavailable: 0, stale: 0 },
    pages: [
      {
        page_no: 1,
        title: "print 函数入门",
        has_text: true,
        source_chars: 24,
        source_text: "print('青松学镇')",
        raw_text: "print('青松学镇')",
        digest: null,
        narration: {
          text: "欢迎来到青松学镇的第一节编程课，向屏幕输出信息可直接调用print函数。",
          target_seconds: 20,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: ["青松学镇开场", "print 函数"],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
      {
        page_no: 2,
        title: "变量赋值",
        has_text: true,
        source_chars: 18,
        source_text: "score = 10",
        raw_text: "score = 10",
        digest: null,
        narration: {
          text: "第二页待审口播稿：单等号将右侧计算结果绑定给左侧变量名。",
          target_seconds: 16,
          status: "draft" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: false,
          anchors: ["单等号绑定"],
          edited_by_teacher: false,
          reviewed_at: null,
          stale_reason: null,
        },
      },
      {
        page_no: 3,
        title: "已驳回页",
        has_text: true,
        source_chars: 15,
        source_text: "x = 1",
        raw_text: "x = 1",
        digest: null,
        narration: {
          text: "旧驳回讲稿。",
          target_seconds: 10,
          status: "rejected" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: false,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: null,
          stale_reason: null,
        },
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method !== "GET") {
        savedCalls.push({
          url,
          method,
          body: init.body ? JSON.parse(String(init.body)) : undefined,
        });
      }
      if (url.endsWith("/narrations/1/audio/file")) {
        return Promise.resolve(
          new Response("ID3-audio", { status: 200, headers: { "Content-Type": "audio/mpeg" } }),
        );
      }
      if (url.endsWith("/narrations") && method === "GET") return Promise.resolve(json(threePageDeck));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 1, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "longanhuan_v3.1",
            voice_name: "longanhuan_v3.1",
            system_voice: "longanhuan_v3.1",
            model: "cosyvoice-v3",
            mismatched_count: 0,
            pages: [
              { page_no: 1, status: "accepted", ready: true, seconds: 20 },
              { page_no: 2, status: "draft", ready: false, seconds: null },
              { page_no: 3, status: "rejected", ready: false, seconds: null },
            ],
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "pipeline", status: "done", done: 3, total: 3, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json({ report: null }));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.endsWith("/course-studio/videos")) return Promise.resolve(json({ ffmpeg_available: true, chapters: [], items: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({ ok: true }));
    }),
  );

  const user = userEvent.setup();
  render(
    <NarrationWorkbench
      courseId={3}
      materialId={18}
      title={threePageDeck.title}
      mode="focus"
      focusContext={{
        activePanel: "script",
        onPanelChange: () => undefined,
        hasChapters: true,
        selectedInsertedId: null,
        onSelectInsertedId: () => undefined,
        onInsertedItemsChanged: () => undefined,
        onReloadInserted: async () => undefined,
      }}
    />,
  );

  // 1) Page 1 (accepted + ready audio): shows anchors, char/sec counter, next-pending jump, and 28-bar waveform dock
  const editor1 = (await screen.findByLabelText("第 1 页口播讲稿")) as HTMLTextAreaElement;
  expect(editor1.className).toContain("min-h-[200px]");
  expect(editor1.className).toContain("flex-1");
  expect(screen.getByText("青松学镇开场")).toBeVisible();
  expect(screen.getByText("print 函数")).toBeVisible();
  expect(screen.getByText(/36 字 · 约 9 秒/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /保存草稿/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: /下一待审（P2）/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /AI 重写/ })).toBeVisible();

  const voiceDock = screen.getByTestId("focus-voice-dock");
  expect(within(voiceDock).getByText("龙安欢（女）")).toBeVisible();
  expect(within(voiceDock).getByText("已就绪 20 秒")).toBeVisible();
  expect(within(voiceDock).getByRole("button", { name: /重新合成/ })).toBeEnabled();
  expect(within(voiceDock).getByTestId("voice-time-display")).toHaveTextContent("00:00 / 00:20");

  const waveBars = voiceDock.querySelectorAll<HTMLButtonElement>("[data-wave-bar]");
  expect(waveBars).toHaveLength(28);
  expect(Array.from(waveBars).every((b) => b.dataset.played === "false")).toBe(true);

  // Clicking circular play button loads audio blob into hidden <audio> and switches button to Pause
  await user.click(within(voiceDock).getByRole("button", { name: "试听本页配音" }));
  const hiddenAudio = (await within(voiceDock).findByLabelText("本页配音试听音频")) as HTMLAudioElement;
  expect(hiddenAudio.className).toContain("sr-only");
  expect(within(voiceDock).getByRole("button", { name: "暂停本页配音" })).toBeVisible();

  // Clicking bar #13 (14/28 = 50% of 20s = 10s) seeks audio & colors bars 0..13 played
  await user.click(waveBars[13]);
  expect(within(voiceDock).getByTestId("voice-time-display")).toHaveTextContent("00:10 / 00:20");
  expect(waveBars[13].dataset.played).toBe("true");
  expect(waveBars[14].dataset.played).toBe("false");

  // Typing unsaved edits highlights solid primary 保存草稿 + 还原 and marks voice dock dirty
  await user.type(editor1, "补充一句。");
  expect(screen.getByText("草稿未保存")).toBeVisible();
  const saveDraftBtn = screen.getByRole("button", { name: /保存草稿/ });
  expect(saveDraftBtn.className).toContain("bg-primary");
  expect(within(voiceDock).getByText("讲稿有改动 · 建议重新合成")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /还原/ }));
  expect(screen.queryByRole("button", { name: /保存草稿/ })).not.toBeInTheDocument();

  // 2) Switch to Page 2 (draft + unvoiced): highlights solid primary 接受本页 and unvoiced dock
  await user.click(screen.getByRole("button", { name: /第 2 页/ }));
  expect(await screen.findByLabelText("第 2 页口播讲稿")).toBeVisible();
  const acceptBtn = screen.getByRole("button", { name: /接受本页/ });
  expect(acceptBtn.className).toContain("bg-primary");
  expect(within(screen.getByTestId("focus-voice-dock")).getByText("本页尚未合成配音")).toBeVisible();
  expect(within(screen.getByTestId("focus-voice-dock")).getByRole("button", { name: /生成本页配音/ })).toBeDisabled();

  // 3) Switch to Page 3 (already rejected): hides 拒绝 button
  await user.click(screen.getByRole("button", { name: /第 3 页/ }));
  expect(await screen.findByText("已拒绝")).toBeVisible();
  expect(screen.queryByRole("button", { name: /拒绝/ })).not.toBeInTheDocument();
  expect(savedCalls).toHaveLength(0);
});

it("renders Carbon V1 source panel with 整理稿 | 校准与原文 switcher, word-level diffHighlight, dirty-only save actions, and single-layer collapsible raw text", async () => {
  // Direct pure-function assertions on diffHighlight()
  const longPrefix = "在十七世纪的欧洲科学史上，微积分与机械计算器的早期探索推动了形式化符号系统的诞生，德国哲学家与数学家";
  const longSuffix = "在研究易经六十四卦与算术体系时系统阐述了逢二进一的二进制记数法则，为现代电子计算机奠定了逻辑基石。";
  const cjkDiff = diffHighlight(`${longPrefix}莱布尼兹${longSuffix}`, `${longPrefix}莱布尼茨${longSuffix}`);
  expect(cjkDiff.removed).toBe("兹");
  expect(cjkDiff.added).toBe("茨");
  expect(cjkDiff.truncated).toBe(true);
  expect(cjkDiff.contextPrefix.startsWith("…")).toBe(true);
  expect(cjkDiff.contextSuffix.endsWith("…")).toBe(true);

  const asciiDiff = diffHighlight("请调用 prin('hello') 输出文本", "请调用 print('hello') 输出文本");
  expect(asciiDiff.removed).toBe("prin");
  expect(asciiDiff.added).toBe("print");

  const savedContentCalls: unknown[] = [];
  const calDeck = {
    material_id: 19,
    title: "第一章 计算思维与二进制",
    coverage: { pages: 4, covered: 4, missing: 0, draft: 0, accepted: 4, rejected: 0, unavailable: 0, stale: 0 },
    pages: [1, 2, 3, 4].map((n) => ({
      page_no: n,
      title: `第 ${n} 页标题`,
      has_text: true,
      source_chars: `第 ${n} 页整理稿正文。`.length,
      source_text: `第 ${n} 页整理稿正文。`,
      raw_text: `第 ${n} 页原始 OCR 文本内容`,
      digest: {
        title: n === 1 ? "二进制的起源" : `章节页 ${n}`,
        topic: "认识二进制记数法",
        tags: ["二进制", "计算历史"],
        text: `第 ${n} 页整理稿正文。`,
        status: "accepted",
        source: "ai",
        image_state: "sent",
        model: "deepseek-flash",
      },
      narration: {
        text: `第 ${n} 页已审讲稿。`,
        target_seconds: 15,
        status: "accepted" as const,
        source: "ai_generated",
        model: "deepseek-flash",
        image_used: true,
        anchors: [],
        edited_by_teacher: false,
        reviewed_at: "2026-12-01T00:00:00Z",
        stale_reason: null,
      },
    })),
  };

  const calReport = {
    id: 5,
    complete: true,
    reused: false,
    windows: 3,
    pages: 4,
    summary: "校准完成",
    terms: ["二进制"],
    usage: { cache_hit_tokens: 800, cache_miss_tokens: 200 },
    fixes: [
      {
        page_no: 1,
        before: `${longPrefix}莱布尼兹${longSuffix}`,
        after: `${longPrefix}莱布尼茨${longSuffix}`,
        reason: "统一译名莱布尼茨",
      },
      {
        page_no: 2,
        before: "0 和 l 两个数码",
        after: "0 和 1 两个数码",
        reason: "修正 OCR 字母 l 误识为数字 1",
      },
    ],
    issues: [
      {
        page_no: 1,
        kind: "ocr",
        detail: "页脚公式幂次角标较模糊，请对照原图确认 2^8 是否正确",
        status: "draft" as const,
      },
      {
        page_no: 4,
        kind: "order",
        detail: "双栏排版阅读顺序建议复核",
        status: "draft" as const,
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (url.endsWith("/narrations/1/content") && method === "PUT") {
        const body = JSON.parse(String(init.body));
        savedContentCalls.push(body);
        return Promise.resolve(json({ page_no: 1, ...body, source: "teacher" }));
      }
      if (url.endsWith("/narrations") && method === "GET") return Promise.resolve(json(calDeck));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 0, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({ available: true, voice: "longanhuan_v3.1", model: "cosyvoice-v3", pages: [] }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "calibrate", status: "done", done: 3, total: 3, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json(calReport));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.endsWith("/course-studio/videos")) return Promise.resolve(json({ ffmpeg_available: true, chapters: [], items: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({ ok: true }));
    }),
  );

  function SourcePanelHarness() {
    const review = useNarrationReview(3, 19);
    if (!review.page) return null;
    return (
      <div>
        <span>{`第 ${review.page.page_no} / ${calDeck.pages.length} 页`}</span>
        <FocusSourcePanel
          review={review}
          report={calReport}
          courseId={3}
          materialId={19}
          onSelectPage={review.setPageNo}
        />
      </div>
    );
  }

  const user = userEvent.setup();
  render(<SourcePanelHarness />);

  // 1) Secondary switcher defaults to 整理稿; clean state has NO disabled gray 保存整理稿 button!
  const subSwitcher = await screen.findByRole("group", { name: "原文面板视图切换" });
  const digestSubBtn = within(subSwitcher).getByRole("button", { name: /整理稿/ });
  const calSubBtn = within(subSwitcher).getByRole("button", { name: /校准与原文/ });
  expect(digestSubBtn).toHaveAttribute("aria-pressed", "true");
  expect(calSubBtn).toHaveTextContent("2");

  expect(screen.queryByRole("button", { name: /保存整理稿/ })).not.toBeInTheDocument();
  expect(screen.getByText("修改整理稿后将同步提醒复审本页讲稿")).toBeVisible();

  // Collapsed 核心要点与标签 shows tag capsules; expanding reveals 核心要点 & 标签 inputs
  expect(screen.getByText("计算历史")).toBeVisible();
  expect(screen.queryByLabelText("核心要点")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /核心要点与标签/ }));
  expect(await screen.findByLabelText("核心要点")).toHaveValue("认识二进制记数法");

  // Editing 整理稿正文 reveals solid charcoal 保存整理稿 + 还原
  const bodyInput = screen.getByLabelText("整理稿正文");
  await user.type(bodyInput, "补充进制转换要点。");
  const saveDigestBtn = screen.getByRole("button", { name: /保存整理稿/ });
  expect(saveDigestBtn.className).toContain("bg-primary");
  expect(screen.getByRole("button", { name: /还原/ })).toBeVisible();

  await user.click(saveDigestBtn);
  await waitFor(() => expect(savedContentCalls).toHaveLength(1));

  // 2) Switch to 校准与原文 sub-view: word-level diff, issue card, collapsed single-layer raw text, and other pages strip
  await user.click(calSubBtn);
  expect(calSubBtn).toHaveAttribute("aria-pressed", "true");

  const diffBox = screen.getByTestId("calibration-fix-diff-0");
  const delEl = diffBox.querySelector("del")!;
  expect(delEl).not.toBeNull();
  expect(delEl.textContent).toBe("兹");
  expect(diffBox.querySelector("strong")?.textContent).toBe("茨");

  // Toggle full comparison on demand
  expect(screen.queryByText("修正前：")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "展开完整对比" }));
  expect(screen.getByText("修正前：")).toBeVisible();
  expect(screen.getByText("修正后：")).toBeVisible();

  // Issue card renders category pill & detail
  const issueCard = screen.getByTestId("calibration-issue-card-0");
  expect(within(issueCard).getByText("原文可疑")).toBeVisible();
  expect(within(issueCard).getByText(/页脚公式幂次角标较模糊/)).toBeVisible();

  // Raw source text is collapsed by default and has NO nested max-h / overflow-y-auto scrollbar when opened
  expect(screen.queryByTestId("focus-raw-source-pre")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: `原始解析文本（只读 · ${calDeck.pages[0].raw_text.length} 字）` }));
  const rawPre = await screen.findByTestId("focus-raw-source-pre");
  expect(rawPre).toHaveTextContent("第 1 页原始 OCR 文本内容");
  expect(rawPre.className).not.toContain("overflow-y-auto");
  expect(rawPre.className).not.toContain("max-h-");

  // Compact horizontal other-calibrated-pages bar jumps slide on click
  expect(screen.getByText("其他有校准记录的页面（2 页）")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "P4" }));
  expect(await screen.findByText("第 4 / 4 页")).toBeVisible();
  expect(screen.getByText("第 4 页校准记录")).toBeVisible();
});

it("operates single-row 3-step pipeline controls (一键梳理, 配音, 去配置随堂), 配音设置 drawer, and 更多菜单导出 in focus mode", async () => {
  const calls: { url: string; method: string }[] = [];
  let exportedUrl = "";

  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() {
      return "blob:export-doc";
    }
    static revokeObjectURL() {}
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

  const partialDeck = {
    material_id: 15,
    title: "第二章讲义：条件分支",
    coverage: { pages: 2, covered: 1, missing: 1, draft: 0, accepted: 1, rejected: 0, unavailable: 0, stale: 0 },
    pages: [
      {
        page_no: 1,
        title: "if 分支",
        has_text: true,
        source_chars: 18,
        source_text: "if score >= 60:",
        raw_text: "if score >= 60:",
        digest: null,
        narration: {
          text: "第一页已接受口播稿。",
          target_seconds: 15,
          status: "accepted" as const,
          source: "ai_generated",
          model: "deepseek-flash",
          image_used: true,
          anchors: [],
          edited_by_teacher: false,
          reviewed_at: "2026-12-01T00:00:00Z",
          stale_reason: null,
        },
      },
      {
        page_no: 2,
        title: "if-else 双分支",
        has_text: true,
        source_chars: 20,
        source_text: "else: print('继续加油')",
        raw_text: "else: print('继续加油')",
        digest: null,
        narration: null,
      },
    ],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method !== "GET") calls.push({ url, method });
      if (url.includes("/export?")) {
        exportedUrl = url;
        return Promise.resolve(new Response("# 讲稿导出", { status: 200, headers: { "Content-Type": "text/markdown" } }));
      }
      if (url.endsWith("/recommend") && method === "POST") {
        return Promise.resolve(
          json({ material_id: 15, has_knowledge_points: false, recommendations: [] }),
        );
      }
      if (url.endsWith("/narrations")) return Promise.resolve(json(partialDeck));
      if (url.endsWith("/quota")) return Promise.resolve(json({ used_today: 1, daily_limit: 300, available: true }));
      if (url.endsWith("/audio")) {
        return Promise.resolve(
          json({
            available: true,
            voice: "longanhuan_v3.1",
            voice_name: "longanhuan_v3.1",
            system_voice: "longanhuan_v3.1",
            model: "cosyvoice-v3",
            mismatched_count: 0,
            pages: [
              { page_no: 1, status: "accepted", ready: false, seconds: null },
              { page_no: 2, status: "missing", ready: false, seconds: null },
            ],
          }),
        );
      }
      if (url.endsWith("/job")) {
        return Promise.resolve(
          json({ running: false, queued: false, kind: "pipeline", status: "done", done: 2, total: 2, message: "", failed: [] }),
        );
      }
      if (url.includes("/calibrate")) return Promise.resolve(json({ report: null }));
      if (url.endsWith("/voices")) return Promise.resolve(json({ voices: [] }));
      if (url.endsWith("/course-studio/videos")) return Promise.resolve(json({ ffmpeg_available: true, chapters: [], items: [] }));
      if (url.includes("/page-image")) return Promise.resolve(new Response(new Blob(["img"], { type: "image/png" })));
      return Promise.resolve(json({ ok: true }));
    }),
  );

  function PipelineHarness() {
    const [activePanel, setActivePanel] = useState<FocusInspectorPanel>("script");
    const [selectedInsertedId, setSelectedInsertedId] = useState<number | null>(null);
    return (
      <NarrationWorkbench
        courseId={3}
        materialId={15}
        title={partialDeck.title}
        mode="focus"
        insertedPages={[]}
        focusContext={{
          activePanel,
          onPanelChange: setActivePanel,
          hasChapters: true,
          readingRuleLabel: "必读 · 整份课件",
          onEditReadingRule: () => undefined,
          selectedInsertedId,
          onSelectInsertedId: setSelectedInsertedId,
          onInsertedItemsChanged: () => undefined,
          onReloadInserted: async () => undefined,
          onPreview: () => undefined,
        }}
      />
    );
  }

  const user = userEvent.setup();
  render(<PipelineHarness />);

  const coreOps = await screen.findByRole("region", { name: "课件核心操作" });

  // 1) 一键生成讲义 triggers POST /pipeline
  await user.click(within(coreOps).getByRole("button", { name: "一键生成讲义" }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith("/pipeline") && c.method === "POST")).toBe(true));

  // 2) 生成全文配音 triggers POST /audio-batch
  await user.click(within(coreOps).getByRole("button", { name: "生成全文配音" }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith("/audio-batch") && c.method === "POST")).toBe(true));

  // 3) 配音设置 toggles collapsible drawer
  const voiceSettingsBtn = within(coreOps).getByRole("button", { name: /配音设置/ });
  expect(voiceSettingsBtn).toHaveAttribute("aria-expanded", "false");
  await user.click(voiceSettingsBtn);
  expect(voiceSettingsBtn).toHaveAttribute("aria-expanded", "true");
  expect(within(coreOps).getByLabelText("配音音色")).toBeVisible();

  // 4) 更多课件操作 menu exports script Markdown
  await user.click(within(coreOps).getByRole("button", { name: "更多课件操作" }));
  await user.click(await screen.findByRole("menuitem", { name: /导出讲稿 \(\.md\)/ }));
  await waitFor(() => expect(exportedUrl).toContain("/materials/15/export?kind=script&fmt=md"));

  // 5) 随堂「去配置」 switches panel to 随堂 and opens the recommendation modal dialog
  await user.click(within(coreOps).getByRole("button", { name: /去配置/ }));
  expect(await screen.findByRole("dialog", { name: "按知识点一键推荐随堂练习页" })).toBeVisible();
  await waitFor(() => expect(calls.some((c) => c.url.endsWith("/recommend") && c.method === "POST")).toBe(true));
  await user.keyboard("{Escape}");
  expect(await screen.findByRole("tab", { name: /随堂/ })).toHaveAttribute("aria-selected", "true");
});
