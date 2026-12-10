import { it, expect, vi, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NarrationReview } from "../src/features/materials/narration/review";
import { NarrationWorkbench } from "../src/features/materials/narration/workbench";

afterEach(() => vi.unstubAllGlobals());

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

it("shows coverage and the generated draft with collapsible read-only PPT source", async () => {
  stub([]);
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText("共 2 页")).toBeTruthy());
  expect(screen.getByText("已生成 1")).toBeTruthy();
  expect(screen.getByText("待审 1")).toBeTruthy();
  expect(screen.getByText(/今日已生成 4 \/ 300/)).toBeTruthy();
  await waitFor(() => expect(screen.getByLabelText("讲解稿")).toHaveValue("这一页先看监督学习的定义。"));
  const toggle = screen.getByRole("button", { name: /查看 PPT 原文/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  expect(screen.getByText("监督学习的定义")).toBeTruthy();
});

it("opens the source page requested by the approval queue", async () => {
  stub([]);
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" initialPage={2} onClose={() => {}} />);
  expect(await screen.findByRole("button", { name: /第 2 页/ })).toHaveAttribute("aria-current", "true");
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

it("keeps audio generation disabled until the page is accepted", async () => {
  stub([]);
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByText("音色 Meilin · zonos3-mini")).toBeTruthy());
  const audio = screen.getByRole("button", { name: /生成音频/ });
  expect(audio).toBeDisabled();
  expect(screen.getByRole("button", { name: /生成全文配音/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /试听/ })).toBeDisabled();
});

it("queues the one-click lecture pipeline and shows 2-stage progress", async () => {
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
      message: "讲义与知识点已生成",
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
  expect(screen.queryByText(/整册校准/)).toBeNull();
  expect(screen.queryByText(/整理原文/)).toBeNull();
});

it("removes calibration tab and digest/tag inputs while preserving read-only PPT source toggle", async () => {
  stub([]);
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText("讲解稿")).toBeTruthy());
  expect(screen.queryByRole("tab", { name: /校准/ })).toBeNull();
  expect(screen.queryByRole("tab", { name: /原文整理/ })).toBeNull();
  expect(screen.queryByLabelText("本页标题")).toBeNull();
  expect(screen.queryByLabelText(/标签/)).toBeNull();
  expect(screen.queryByLabelText(/整理稿正文/)).toBeNull();
  expect(screen.queryByRole("button", { name: /导出整理稿/ })).toBeNull();

  const toggle = screen.getByRole("button", { name: /查看 PPT 原文/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("监督学习的定义")).toBeTruthy();
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
});

it("still renders legacy 5-stage progress badges for historical pipeline jobs", async () => {
  stub([], {
    job: {
      running: false,
      queued: false,
      kind: "pipeline",
      status: "done",
      stage: "knowledge",
      chain: ["digest", "calibrate", "apply", "script", "knowledge"],
      done: 2,
      total: 2,
      message: "",
      failed: [],
    },
  });
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);
  await waitFor(() => expect(screen.getAllByText(/整理原文/).length).toBeGreaterThan(0));
  expect(screen.getAllByText(/整册校准/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/生成讲义/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/抽取知识点/).length).toBeGreaterThan(0);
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

it("shows stale retry errors without starting a full audio generation and refreshes the cancelled task", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const job = { id: 20, material_id: 7, kind: "audio", status: "failed", running: false, queued: false,
    failed: [{ page_no: 2, error: "服务超时" }], done: 1, total: 2, retryable: true, started_at: "2026-11-26T02:00:00Z" };
  stub(calls, { job, jobAfterRetry: { ...job, status: "cancelled", retryable: false }, retryError: "任务已变化，请刷新" });
  render(<NarrationReview courseId={3} materialId={7} title="测试" onClose={() => {}} />);
  await userEvent.click(await screen.findByRole("button", { name: /一键重试失败页/ }));
  expect(await screen.findByText("任务已变化，请刷新")).toBeVisible();
  expect(await screen.findByText("全文配音 · 已取消")).toBeVisible();
  expect(screen.queryByRole("button", { name: /重试失败页|重试任务/ })).toBeNull();
  expect(calls).toEqual([{ url: "/api/teacher/courses/3/synthesis/7/retry", method: "POST", body: { expected_started_at: job.started_at } }]);
});

it("offers a one-click retry failed pages button on failed audio jobs", async () => {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const startedAt = "2026-11-26T02:19:39.715835+00:00";
  stub(calls, {
    job: {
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
    },
  });
  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const retryBtn = await screen.findByRole("button", { name: /一键重试失败页（2 页）/ });
  expect(screen.getByText(/语音合成受到限流（HTTP 429）/)).toBeTruthy();
  await user.click(retryBtn);

  await waitFor(() =>
    expect(
      calls.some(
        (call) =>
          call.url.endsWith("/teacher/courses/3/synthesis/7/retry") &&
          call.method === "POST" &&
          (call.body as { expected_started_at?: string })?.expected_started_at === startedAt,
      ),
    ).toBe(true),
  );
});

it("preserves unsaved per-page narration edits across slide switches and silent refreshes with zero network writes", async () => {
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

  const user = userEvent.setup();
  render(<NarrationReview courseId={3} materialId={7} title="第 1 讲" onClose={() => {}} />);

  const editor = await screen.findByLabelText("讲解稿");
  await waitFor(() => expect(editor).toHaveValue("这一页先看监督学习的定义。"));

  await user.clear(editor);
  await user.type(editor, "教师手改后的第一页草稿，暂未保存。");
  expect(editor).toHaveValue("教师手改后的第一页草稿，暂未保存。");

  // Switch to page 2 -> shows page 2 text, zero network writes
  await user.click(screen.getByRole("button", { name: /第 2 页/ }));
  await waitFor(() => expect(screen.getByLabelText("讲解稿")).toHaveValue("第二页讲聚类与降维。"));
  expect(writes).toHaveLength(0);

  // Wait for background job poll + silentRefresh to complete while on page 2
  await waitFor(() => expect(jobPolls).toBeGreaterThanOrEqual(2), { timeout: 4000 });

  // Switch back to page 1 -> unsaved hand-edited draft is still intact!
  await user.click(screen.getByRole("button", { name: /第 1 页/ }));
  await waitFor(() =>
    expect(screen.getByLabelText("讲解稿")).toHaveValue("教师手改后的第一页草稿，暂未保存。"),
  );
  expect(writes).toHaveLength(0);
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
  await user.click(screen.getByRole("button", { name: /查看 PPT 原文/ }));
  expect(screen.getByText("信息增益")).toBeVisible();
});

it("initializes pageNo when silentRefresh finishes ahead of initial load and still clears busy=load when load settles", async () => {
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

  // Wait for 2s /job poll to complete -> triggers silentRefresh() while initial load() is still pending!
  await waitFor(() => expect(listCalls).toBeGreaterThanOrEqual(2), { timeout: 4000 });

  // silentRefresh already initialized pageNo=1 and rendered page 1 editor!
  expect(await screen.findByLabelText("讲解稿")).toHaveValue("这一页先看监督学习的定义。");

  // Now let the slow initial load() settle -> busy="load" MUST be cleared so buttons become enabled!
  await act(async () => {
    resolveInitialList(json(list));
    await Promise.resolve();
  });

  await waitFor(() =>
    expect(screen.getByRole("button", { name: /^接受$/ })).not.toBeDisabled(),
  );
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
