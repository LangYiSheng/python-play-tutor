import { judgeDateQuery, recentJudgeDates } from "../src/lib/judge-dates";
import { render } from "./render-with-toasts";
import { afterEach, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Judge } from "../src/pages/judge";

afterEach(() => {
  vi.unstubAllGlobals();
});
const row = { id: "submission-1", student_name: "小林", student_id: "123456", question_title: "打招呼", activity_title: "练习",
  status: "wrong_answer", created_at: "2026-11-14T00:00:00Z", passed_count: 1, total_count: 2 };
const service = { paused: false, health: { status: "healthy", detail: "连接与隔离检查通过", latency_ms: 2 }, checked_at: "2026-11-14T00:00:00Z",
  worker_seen_at: "2026-11-14T00:00:00Z", worker_alive: true, counts: { prepared: 2 }, global_counts: { prepared: 4 }, events: [] };
const detail = { ...row, code: "print(input())", feedback: {}, diagnostic: { started_at: "2026-11-14T00:00:00Z", finished_at: "2026-11-14T00:00:01Z", detail: "" },
  cases: [{ index: 0, public: false, input: "小林", expected_output: "你好，小林！", result: { status: "wrong_answer", stdout: "你好，小林", stderr: "", time_ns: 12000000, memory_bytes: 1048576, output_truncated: false } }] };
const response = (data: unknown) => new Response(JSON.stringify(data));

it("applies the same inclusive dates to statistics and submissions and allows all history", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    return response(url.includes("/service?") ? service : { items: [], total: 0 });
  }));
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage />);
  await screen.findByText("近 7 天暂无服务器判题提交记录");
  expect(screen.getByRole("combobox", { name: "统计日期范围" })).toHaveTextContent("统计时段：近 7 天");
  expect(screen.queryByRole("region", {name: "评测日期筛选"})).toBeNull();
  await user.click(screen.getByRole("button", {name: "更多筛选"}));
  expect(screen.getByRole("button", { name: "近七天" })).toHaveAttribute("aria-pressed", "true");
  expect(urls.every(url => url.includes("since=") && url.includes("until="))).toBe(true);
  await user.click(screen.getByRole("button", { name: /至/ }));
  await user.click(screen.getByRole("button", { name: "最近30天" }));
  await user.click(screen.getByRole("button", { name: "应用日期" }));
  await waitFor(() => expect(urls.length).toBe(4));
  const expected = new URLSearchParams(judgeDateQuery(recentJudgeDates(30)).slice(1));
  for (const url of urls.slice(-2)) {
    const params = new URL(url, "http://test").searchParams;
    expect(params.get("since")).toBe(expected.get("since"));
    expect(params.get("until")).toBe(expected.get("until"));
  }
  await user.click(screen.getByRole("button", { name: "全部时间" }));
  await waitFor(() => expect(urls.length).toBe(6));
  expect(urls.slice(-2).every(url => !url.includes("since=") && !url.includes("until="))).toBe(true);
});

it("shows private submitted evidence and handles missing historical diagnostics", async () => {
  let historical = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/service?")) return response(service);
    if (url.includes("/submissions/")) return response(historical ? { ...detail, diagnostic: null, cases: [{ ...detail.cases[0], result: null }] } : detail);
    return response({ items: [row], total: 1 });
  }));
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} />);
  await user.click(await screen.findByRole("button", { name: /查看 小林 的提交/ }));
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("print(input())")).toBeVisible();
  expect(within(dialog).getByText("你好，小林！")).toBeVisible();
  expect(within(dialog).getByText("你好，小林")).toBeVisible();
  expect(within(dialog).getByText(/CPU 耗时：12.00 ms/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "暂停派发" })).not.toBeInTheDocument();
  await user.keyboard("{Escape}");
  historical = true;
  await user.click(screen.getByRole("button", { name: /查看 小林 的提交/ }));
  expect(await screen.findByText("当时未记录执行诊断；历史提交不会自动重跑。")).toBeVisible();
  expect(screen.getByText(/没有执行记录/)).toBeVisible();
});

it("requires a reason and shows global scope before administrator pauses dispatch", async () => {
  const mutations: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "PUT") { mutations.push(JSON.parse(init.body as string)); return response({ paused: true }); }
    return response(url.includes("/service") ? service : { items: [], total: 0 });
  }));
  const user = userEvent.setup();
  render(<Judge canManage />);
  await screen.findByText(/连接正常/);
  await user.click(screen.getByRole("button", { name: "暂停派发" }));
  expect(screen.getByText(/此操作影响所有班级/)).toBeVisible();
  expect(screen.getByRole("button", { name: "确认" })).toBeDisabled();
  await user.type(screen.getByLabelText("操作原因"), "计划维护");
  await user.click(screen.getByRole("button", { name: "确认" }));
  expect(await screen.findByText(/派发设置已保存/)).toBeVisible();
  expect(mutations).toEqual([{ paused: true, reason: "计划维护" }]);
});

it("discards pending private detail and cancels its request when switching classes", async () => {
  let finish!: (r: Response) => void;
  let detailSignal: AbortSignal | undefined;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/service")) return response(service);
    if (url.includes("/submissions/")) { detailSignal = init.signal as AbortSignal; return new Promise<Response>(resolve => { finish = resolve; }); }
    return response({ items: url.includes("classroom_id=1&") ? [row] : [], total: 1 });
  }));
  const user = userEvent.setup();
  const { rerender } = render(<Judge classroomId={1} canManage={false} />);
  await user.click(await screen.findByRole("button", { name: /查看 小林 的提交/ }));
  rerender(<Judge classroomId={2} canManage={false} />);
  expect(detailSignal?.aborted).toBe(true);
  await act(() => finish(response(detail)));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByText("print(input())")).not.toBeInTheDocument();
  expect(await screen.findByText("近 7 天暂无服务器判题提交记录")).toBeVisible();
});

it("shows request errors and supports a refresh", async () => {
  let fail = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => fail ? new Response(JSON.stringify({ detail: "数据库暂不可用" }), { status: 503 }) : response(url.includes("/service") ? service : { items: [], total: 0 })));
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("数据库暂不可用");
  expect(within(screen.getByRole("region", { name: "评测服务状态" })).queryByRole("status")).not.toBeInTheDocument();
  fail = false;
  await user.click(screen.getByRole("button", { name: "刷新" }));
  expect(await screen.findByText("近 7 天暂无服务器判题提交记录")).toBeVisible();
});

it("loads the next page of submissions after ten results", async () => {
  const records = Array.from({ length: 13 }, (_, i) => ({
    ...row, id: String(i + 1), question_title: `题目 ${i + 1}`,
  }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/service?")) return response(service);
    const params = new URL(url, "http://test").searchParams;
    const size = Number(params.get("size"));
    const offset = (Number(params.get("page")) - 1) * size;
    return response({ items: records.slice(offset, offset + size), total: records.length });
  }));
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} />);
  expect(await screen.findByText("第 1–10 条，共 13 条")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("题目 11")).toBeVisible();
  expect(screen.queryByText("题目 1")).toBeNull();
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
});

it("filters submissions via clickable metric cards, surfaces global queue triage, and fills pause reason presets", async () => {
  const urls: string[] = [];
  const alertService = {
    ...service,
    health: { status: "unavailable", detail: "无法连接评测服务" },
    worker_alive: false,
    counts: { prepared: 1, dispatching: 0, submission_unknown: 2, infrastructure_error: 1 },
    global_counts: { prepared: 3, dispatching: 1, submission_unknown: 4, infrastructure_error: 2 },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    urls.push(url);
    if (init?.method === "PUT") return response({ paused: true });
    return response(url.includes("/service") ? alertService : { items: [row], total: 1 });
  }));
  const user = userEvent.setup();
  render(<Judge canManage />);
  expect(await screen.findByText(/无法连接评测服务/)).toBeVisible();
  expect(screen.getByText(/全站实时队列（全部日期）/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: /结果待核查/ }));
  await waitFor(() => expect(urls.some(url => url.includes("status=submission_unknown"))).toBe(true));
  await user.click(screen.getByRole("button", { name: "查看全站异常" }));
  await waitFor(() => expect(urls.some(url => url.includes("status=infrastructure_error") && !url.includes("since="))).toBe(true));
  await user.click(screen.getByRole("button", { name: "暂停派发" }));
  await user.click(screen.getByRole("button", { name: "评测服务异常排查" }));
  expect(screen.getByLabelText("操作原因")).toHaveValue("评测服务异常排查");
  expect(screen.getByRole("button", { name: "确认" })).toBeEnabled();
});

it("treats legacy queued and running statuses as pending instead of wrong-answer failures", async () => {
  const queuedRow = { ...row, id: "legacy-q", status: "queued" };
  const runningRow = { ...row, id: "legacy-r", student_name: "小周", status: "running" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/service?")) return response(service);
    if (url.includes("/submissions/legacy-q")) {
      return response({ ...detail, id: "legacy-q", status: "queued", cases: [] });
    }
    if (url.includes("/submissions/legacy-r")) {
      return response({ ...detail, id: "legacy-r", student_name: "小周", status: "running", cases: [] });
    }
    return response({ items: [queuedRow, runningRow], total: 2 });
  }));
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} />);

  const queuedBadge = await screen.findByText("历史排队", { selector: "span.judge-status" });
  const runningBadge = screen.getByText("历史执行中", { selector: "span.judge-status" });
  expect(queuedBadge).toHaveClass("judge-pending");
  expect(queuedBadge).not.toHaveClass("judge-fail");
  expect(runningBadge).toHaveClass("judge-pending");
  expect(runningBadge).not.toHaveClass("judge-fail");

  await user.click(screen.getByRole("button", { name: /查看 小林 的提交 legacy-q/ }));
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByText("当前不是代码正确性的最终结论。请先查看服务连接、队列状态和时间记录。")).toBeVisible();
  expect(within(dialog).getByText("排查提示").closest(".judge-advice")).toHaveAttribute("data-tone", "warn");
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("button", { name: /查看 小周 的提交 legacy-r/ }));
  const runningDialog = await screen.findByRole("dialog");
  expect(await within(runningDialog).findByText("当前不是代码正确性的最终结论。请先查看服务连接、队列状态和时间记录。")).toBeVisible();
  expect(within(runningDialog).getByText("排查提示").closest(".judge-advice")).toHaveAttribute("data-tone", "warn");
});

it("surfaces active date range in embedded Judge toolbar and offers one-click switch to all history from empty state", async () => {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    return response(url.includes("/service?") ? service : { items: [], total: 0 });
  }));
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} embedded />);

  expect(await screen.findByText("近 7 天暂无服务器判题提交记录")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "统计日期范围" })).toHaveTextContent("统计时段：近 7 天");

  // Embedded KPI CardTitle uses 24px override
  const statusTitle = screen.getByText("连接正常").closest('[data-slot="card-title"]');
  expect(statusTitle?.className).toContain("group-data-[size=sm]/card:text-2xl");

  // Card 1 (服务连接状态) is static while Cards 2-4 have clear clickable filter affordances
  const statusCard = screen.getByText("服务连接状态").closest('[data-slot="card"]') as HTMLElement;
  expect(statusCard).not.toHaveAttribute("role", "button");
  expect(statusCard.className).not.toContain("cursor-pointer");

  const pendingCard = screen.getByRole("button", { name: /排队 \/ 评测中/ });
  expect(pendingCard.className).toContain("cursor-pointer");
  expect(pendingCard.className).toContain("hover:shadow-sm");
  expect(within(pendingCard).getByText("筛选")).toBeVisible();

  await user.click(pendingCard);
  expect(pendingCard).toHaveAttribute("aria-pressed", "true");
  expect(pendingCard.className).toContain("ring-primary");
  expect(within(pendingCard).getByText("已筛选")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("排队 / 评测中（全部）");
  expect(urls.some((url) => url.includes("status=in_progress"))).toBe(true);
  await user.click(pendingCard);
  expect(pendingCard).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("全部状态");

  // One-click switch to all time clears since/until query params
  await user.click(screen.getByRole("button", { name: "切换为全部时间" }));
  await waitFor(() => expect(urls.length).toBe(6));
  expect(urls.slice(-2).every((url) => !url.includes("since=") && !url.includes("until="))).toBe(true);
  expect(await screen.findByText("暂无服务器判题提交记录")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "统计日期范围" })).toHaveTextContent("统计时段：全部时间");
});

function filterRowsByStatus<T extends { status: string }>(items: T[], statusParam: string): T[] {
  if (!statusParam) return items;
  const expanded = new Set<string>();
  for (const part of statusParam.split(",")) {
    if (part === "attention") {
      expanded.add("submission_unknown");
      expanded.add("infrastructure_error");
    } else if (part === "in_progress" || part === "active") {
      expanded.add("prepared");
      expanded.add("dispatching");
      expanded.add("queued");
      expanded.add("running");
    } else {
      expanded.add(part);
    }
  }
  return items.filter((item) => expanded.has(item.status));
}

it("matches infrastructure_error-only samples when clicking the composite attention card in embedded mode", async () => {
  const urls: string[] = [];
  const infraRow = {
    ...row,
    id: "sub-infra-1",
    student_name: "小陈",
    question_title: "异常排查题",
    status: "infrastructure_error",
  };
  const okRow = {
    ...row,
    id: "sub-ok-1",
    student_name: "小林",
    question_title: "正常通过题",
    status: "accepted",
  };
  const allRows = [infraRow, okRow];
  const infraOnlyService = {
    ...service,
    counts: { infrastructure_error: 1, accepted: 1 },
    global_counts: null,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.includes("/service?")) return response(infraOnlyService);
    const statusParam = new URL(url, "http://test").searchParams.get("status") ?? "";
    const filtered = filterRowsByStatus(allRows, statusParam);
    return response({ items: filtered, total: filtered.length });
  }));

  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} embedded />);

  expect(await screen.findByText("异常排查题")).toBeVisible();
  expect(screen.getByText("正常通过题")).toBeVisible();

  const issueCard = screen.getByRole("button", { name: /待核查 \/ 异常数/ });
  expect(within(issueCard).getByText("1")).toBeVisible();
  expect(within(issueCard).getByText("待核查 0 · 服务异常 1")).toBeVisible();

  await user.click(issueCard);
  expect(issueCard).toHaveAttribute("aria-pressed", "true");
  expect(within(issueCard).getByText("已筛选")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("待核查 / 服务异常（全部）");
  await waitFor(() => expect(urls.some((url) => url.includes("status=attention"))).toBe(true));
  expect(await screen.findByText("异常排查题")).toBeVisible();
  expect(screen.queryByText("正常通过题")).not.toBeInTheDocument();

  await user.click(issueCard);
  expect(issueCard).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("全部状态");
  expect(await screen.findByText("正常通过题")).toBeVisible();
  expect(screen.getByText("异常排查题")).toBeVisible();
});

it("matches dispatching-only samples when clicking the composite in-progress card and preserves single-status dropdown filtering", async () => {
  const urls: string[] = [];
  const dispatchingRow = {
    ...row,
    id: "sub-disp-1",
    student_name: "小周",
    question_title: "正在评测题",
    status: "dispatching",
  };
  const wrongRow = {
    ...row,
    id: "sub-wa-1",
    student_name: "小林",
    question_title: "解答错误题",
    status: "wrong_answer",
  };
  const allRows = [dispatchingRow, wrongRow];
  const dispatchingOnlyService = {
    ...service,
    counts: { dispatching: 1, wrong_answer: 1 },
    global_counts: null,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.includes("/service?")) return response(dispatchingOnlyService);
    const statusParam = new URL(url, "http://test").searchParams.get("status") ?? "";
    const filtered = filterRowsByStatus(allRows, statusParam);
    return response({ items: filtered, total: filtered.length });
  }));

  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} embedded />);

  expect(await screen.findByText("正在评测题")).toBeVisible();
  expect(screen.getByText("解答错误题")).toBeVisible();

  const pendingCard = screen.getByRole("button", { name: /排队 \/ 评测中/ });
  expect(within(pendingCard).getByText("1")).toBeVisible();
  expect(within(pendingCard).getByText("等待 0 · 评测中 1")).toBeVisible();

  await user.click(pendingCard);
  expect(pendingCard).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("排队 / 评测中（全部）");
  await waitFor(() => expect(urls.some((url) => url.includes("status=in_progress"))).toBe(true));
  expect(await screen.findByText("正在评测题")).toBeVisible();
  expect(screen.queryByText("解答错误题")).not.toBeInTheDocument();

  // Single-status fine-grained filtering remains available in the dropdown
  await user.click(screen.getByRole("combobox", { name: "评测状态" }));
  await user.click(await screen.findByRole("option", { name: "等待评测" }));
  expect(pendingCard).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("等待评测");
  expect(await screen.findByText("没有匹配的提交")).toBeVisible();
  expect(urls.some((url) => url.includes("status=prepared"))).toBe(true);

  await user.click(screen.getByRole("combobox", { name: "评测状态" }));
  await user.click(await screen.findByRole("option", { name: "正在评测" }));
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("正在评测");
  expect(await screen.findByText("正在评测题")).toBeVisible();
  expect(urls.some((url) => url.includes("status=dispatching"))).toBe(true);

  // Clicking the composite card again re-applies in_progress, then toggles back to all
  await user.click(pendingCard);
  expect(pendingCard).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("排队 / 评测中（全部）");
  await user.click(pendingCard);
  expect(pendingCard).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("全部状态");
  expect(await screen.findByText("解答错误题")).toBeVisible();
});

it("uses composite filters on alert quick-jump buttons across global embedded, classroom embedded, and standalone modes", async () => {
  const infraRow = {
    ...row,
    id: "sub-global-infra",
    student_name: "小陈",
    question_title: "全站异常题",
    status: "infrastructure_error",
  };
  const dispRow = {
    ...row,
    id: "sub-global-disp",
    student_name: "小周",
    question_title: "全站评测中题",
    status: "dispatching",
  };
  const allRows = [infraRow, dispRow];

  // 1) Global embedded mode (AdminOpsHub): global_counts has only infrastructure_error + dispatching outside 7d
  const globalUrls: string[] = [];
  const globalAlertService = {
    ...service,
    paused: true,
    health: { status: "unavailable", detail: "无法连接评测服务" },
    worker_alive: false,
    counts: {},
    global_counts: { infrastructure_error: 1, dispatching: 1 },
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    globalUrls.push(url);
    if (url.includes("/service?")) return response(globalAlertService);
    const params = new URL(url, "http://test").searchParams;
    const isAllDates = !params.has("since") && !params.has("until");
    const scoped = isAllDates ? allRows : [];
    const filtered = filterRowsByStatus(scoped, params.get("status") ?? "");
    return response({ items: filtered, total: filtered.length });
  }));

  const user = userEvent.setup();
  const { unmount: unmountGlobal } = render(<Judge embedded canManage />);
  await user.click(await screen.findByRole("button", { name: "查看待核查与异常提交" }));
  expect(await screen.findByText("全站异常题")).toBeVisible();
  expect(screen.queryByText("全站评测中题")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("待核查 / 服务异常（全部）");
  expect(globalUrls.some((url) => url.includes("status=attention") && !url.includes("since="))).toBe(true);

  await user.click(screen.getByRole("button", { name: "查看积压队列" }));
  expect(await screen.findByText("全站评测中题")).toBeVisible();
  expect(screen.queryByText("全站异常题")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("排队 / 评测中（全部）");
  expect(globalUrls.some((url) => url.includes("status=in_progress") && !url.includes("since="))).toBe(true);
  unmountGlobal();

  // 2) Classroom embedded mode: unhealthy + paused alert quick-jump buttons use composite filters
  const classUrls: string[] = [];
  const classAlertService = {
    ...service,
    paused: true,
    health: { status: "unavailable", detail: "无法连接评测服务" },
    worker_alive: false,
    counts: { infrastructure_error: 1, dispatching: 1 },
    global_counts: null,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    classUrls.push(url);
    if (url.includes("/service?")) return response(classAlertService);
    const statusParam = new URL(url, "http://test").searchParams.get("status") ?? "";
    const filtered = filterRowsByStatus(allRows, statusParam);
    return response({ items: filtered, total: filtered.length });
  }));

  const { unmount: unmountClass } = render(<Judge classroomId={1} canManage={false} embedded />);
  await user.click(await screen.findByRole("button", { name: "查看待核查与异常提交" }));
  expect(await screen.findByText("全站异常题")).toBeVisible();
  expect(screen.queryByText("全站评测中题")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("待核查 / 服务异常（全部）");
  expect(classUrls.some((url) => url.includes("status=attention"))).toBe(true);

  await user.click(screen.getByRole("button", { name: "查看排队 / 评测中提交" }));
  expect(await screen.findByText("全站评测中题")).toBeVisible();
  expect(screen.queryByText("全站异常题")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("排队 / 评测中（全部）");
  expect(classUrls.some((url) => url.includes("status=in_progress"))).toBe(true);
  unmountClass();

  // 3) Standalone global mode: global queue banner offers composite attention & in-progress triage
  const standaloneUrls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    standaloneUrls.push(url);
    if (url.includes("/service?")) return response(globalAlertService);
    const params = new URL(url, "http://test").searchParams;
    const isAllDates = !params.has("since") && !params.has("until");
    const filtered = filterRowsByStatus(isAllDates ? allRows : [], params.get("status") ?? "");
    return response({ items: filtered, total: filtered.length });
  }));

  render(<Judge canManage />);
  await user.click(await screen.findByRole("button", { name: "查看待核查与异常提交" }));
  expect(await screen.findByText("全站异常题")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("待核查 / 服务异常（全部）");
  expect(standaloneUrls.some((url) => url.includes("status=attention") && !url.includes("since="))).toBe(true);

  await user.click(screen.getByRole("button", { name: "查看积压队列" }));
  expect(await screen.findByText("全站评测中题")).toBeVisible();
  expect(screen.getByRole("combobox", { name: "评测状态" })).toHaveTextContent("排队 / 评测中（全部）");
  expect(standaloneUrls.some((url) => url.includes("status=in_progress") && !url.includes("since="))).toBe(true);
});

it("aligns embedded Judge filter cards keyboard/aria-pressed state, 32px 更多筛选 button height, and corner quotes in empty copy", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      response(url.includes("/service?") ? service : { items: [], total: 0 }),
    ),
  );
  const user = userEvent.setup();
  render(<Judge classroomId={1} canManage={false} embedded />);

  expect(await screen.findByText("近 7 天暂无服务器判题提交记录")).toBeVisible();

  // Corner quotes 「全部时间」 instead of curly quotes “全部时间”
  expect(screen.getByText(/可切换为「全部时间」查看历史记录/)).toBeVisible();
  expect(document.body.textContent).not.toContain("“全部时间”");

  // 更多筛选 button uses h-8 (32px) matching adjacent search input and select triggers
  const moreFiltersBtn = screen.getByRole("button", { name: "更多筛选" });
  expect(moreFiltersBtn.className).toContain("h-8");
  expect(moreFiltersBtn.className).not.toContain("h-7");

  // All 3 clickable filter KPI cards expose aria-pressed, distinct focus-visible outline, and keyboard toggle
  const filterCards = [
    screen.getByRole("button", { name: /待核查 \/ 异常数/ }),
    screen.getByRole("button", { name: /排队 \/ 评测中/ }),
    screen.getByRole("button", { name: /通过率/ }),
  ];
  for (const card of filterCards) {
    expect(card).toHaveAttribute("aria-pressed", "false");
    expect(card).toHaveAttribute("tabindex", "0");
    expect(card.className).toContain("focus-visible:outline-2");
  }

  // Keyboard Enter and Space toggle aria-pressed accurately
  filterCards[2]!.focus();
  await user.keyboard("{Enter}");
  expect(filterCards[2]).toHaveAttribute("aria-pressed", "true");
  await user.keyboard(" ");
  expect(filterCards[2]).toHaveAttribute("aria-pressed", "false");
});
