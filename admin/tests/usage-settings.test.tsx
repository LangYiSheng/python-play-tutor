import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { UsageSettings } from "../src/features/management/usage-settings";
import { root } from "../src/features/management/usage-data";
import { api } from "../src/lib/api";
import { render } from "./render-with-toasts";

vi.mock("../src/lib/api", () => ({ api: { get: vi.fn(), put: vi.fn() }, errorMessage: (e: Error) => e.message }));
const student = {
  revision: 2, model_revision: 1,
  daily: { class_daily_tokens: 1200000, user_daily_tokens: 120000, class_daily_requests: 100 },
  limits: { enabled: true, user_daily_requests: 12, output_tokens: 2048, compression_threshold: 24576, model_calls: 6,
    context_window: 32768, tool_calls: 12, timeout_seconds: 120, request_tokens: 262144 },
};
const observed = {
  requests: 6, failed: 1, missing: 1, avg_ms: 500, model_calls: 9, retries: 1,
  tokens: 6000, budget: 7600, input: 5000, output: 1000, students: 1, classes: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockImplementation(async path => {
    if (path === root + "/assistant") return student;
    const query = new URL(path, "https://example.invalid").searchParams;
    const teacher = ["features", "models"].includes(query.get("view") ?? "");
    return {
      page: 1, total: 1, as_of: new Date().toISOString(), summary: observed, trend: [], providers: { p: "测试服务商" },
      live: teacher ? { parallel: 10, active: { generate: 2 }, waiting: {}, lanes: { generate: 8, plan: 2, review: 3, revise: 2 } } : undefined,
      rows: [{ ...observed, lane: "generate", model: "测试模型", provider_id: "p", classroom: "设计一班", course: "程序设计",
        classroom_id: 8, user_id: 99, student: "测试同学", student_id: "000209" }],
    };
  });
});

it("starts on usage, drills into a feature and sorts model rows", async () => {
  render(<UsageSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "查看模型" }));
  expect(await screen.findByText("测试模型")).toBeVisible();
  expect(screen.getByText("测试服务商")).toBeVisible();
  expect(screen.getByText(/1 次请求缺少完整/)).toBeVisible();
  expect(screen.queryByRole("spinbutton")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "预算占用" }));
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(expect.stringMatching(/view=models.*sort=budget.*lane=generate/), expect.anything()));
});

it("queries by original class, searches student numbers and saves only quota fields", async () => {
  vi.mocked(api.put).mockResolvedValue(student);
  render(<UsageSettings />);
  fireEvent.click(screen.getByRole("tab", { name: "学生助教" }));
  fireEvent.click(await screen.findByRole("button", { name: "查看学生" }));
  expect(await screen.findByText("测试同学")).toBeVisible();
  expect(screen.getByText("000209")).toBeVisible();
  fireEvent.change(screen.getByLabelText("搜索姓名或学号"), { target: { value: "000209" } });
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith(expect.stringMatching(/view=students.*classroom=8.*search=000209/), expect.anything()));
  fireEvent.click(screen.getByRole("button", { name: "助教额度" }));
  const limit = await screen.findByRole("spinbutton", { name: "每人提问次数" });
  expect(screen.queryByLabelText("API Key")).toBeNull();
  expect(screen.getByRole("button", { name: "保存限额" })).toBeDisabled();
  fireEvent.change(limit, { target: { value: "23" } });
  fireEvent.click(screen.getByRole("button", { name: "保存限额" }));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith(root + "/assistant", {
    ...student, limits: { ...student.limits, user_daily_requests: 23 },
  }));
});

it("keeps per-request settings folded, blocks an invalid compression threshold", async () => {
  render(<UsageSettings/>);
  fireEvent.click(screen.getByRole("tab", {name:"学生助教"}));
  fireEvent.click(await screen.findByRole("button", {name:"助教额度"}));
  expect((await screen.findByText("单次请求与上下文")).closest("details")).not.toHaveAttribute("open");
  fireEvent.click(screen.getByText("单次请求与上下文"));
  fireEvent.change(screen.getByLabelText("压缩阈值 Token"), {target:{value:"32767"}});
  expect(await screen.findByText(/压缩阈值与输出上限之和/)).toBeVisible();
  expect(screen.getByRole("button",{name:"保存限额"})).toBeDisabled();
  expect(api.put).not.toHaveBeenCalled();
});

it("allows retry after a report failure without fabricating empty results", async () => {
  vi.mocked(api.get).mockRejectedValueOnce(new Error("无法获取报表"));
  render(<UsageSettings />);
  expect(await screen.findByRole("alert")).toHaveTextContent("无法获取报表");
  expect(screen.queryByText("所选时段暂无记录")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByText("当前并发")).toBeVisible();
});
