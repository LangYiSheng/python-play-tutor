import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { queuedAllocation } from "@/features/assessments/allocation-queue";
import { ChapterJobs } from "@/features/chapter-studio/chapter-jobs";
import type { AuthoringSummary } from "@/lib/authoring-api";
import { ApiError } from "@/lib/api";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("短暂限流后按服务给出的倒计时重试，额度用完时停止", async () => {
  vi.useFakeTimers();
  const run = vi.fn().mockRejectedValueOnce(new ApiError(429, "排队", undefined, 2)).mockResolvedValue("plan");
  const assertWait = vi.fn();
  const request = queuedAllocation(run, new AbortController().signal, assertWait);
  await vi.advanceTimersByTimeAsync(2000);
  await expect(request).resolves.toBe("plan");
  expect(assertWait.mock.calls.flat()).toEqual([2,1,0]);
  const exhausted = vi.fn().mockRejectedValue(new ApiError(429, "额度用尽"));
  await expect(queuedAllocation(exhausted, new AbortController().signal, assertWait)).rejects.toThrow("额度用尽");
  expect(exhausted).toHaveBeenCalledTimes(1);
});

it("取消排队及忽略未遵守中断信号的迟到结果", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const run = vi.fn().mockRejectedValue(new ApiError(429, "排队", undefined, 5));
  const request = queuedAllocation(run, controller.signal, () => {});
  await vi.advanceTimersByTimeAsync(1500);
  controller.abort();
  await expect(request).rejects.toMatchObject({ name:"AbortError" });
  expect(run).toHaveBeenCalledTimes(1);
  const next = new AbortController();
  const plan = queuedAllocation(async () => "old", next.signal, () => {});
  next.abort();
  await expect(plan).rejects.toMatchObject({ name:"AbortError" });
});

it("章节内可返回正在出题的练习", () => {
  const resume = vi.fn();
  render(<ChapterJobs jobs={[{id: "j1", origin:"objective", status: "running", title:"本章练习", completed: 90, total:102} as AuthoringSummary]} resume={resume}/>);
  expect(screen.getByText("已完成 90 / 102 题")).toBeTruthy();
  fireEvent.click(screen.getByText("出题与审题"));
  expect(resume).toHaveBeenCalledWith("j1");
});

it("逐题入库后仍能从章节接着出剩余的题", () => {
  const resume = vi.fn();
  const partial = {id: "j2", origin: "goals", status: "draft", title: "本章练习",
    completed: 2, approved: 2, total: 55} as AuthoringSummary;
  render(<ChapterJobs jobs={[partial]} resume={resume}/>);
  expect(screen.getByText("已入库 2 题 · 53 题未生成")).toBeTruthy();
  expect(screen.queryByText("待确认")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "继续出题" }));
  expect(resume).toHaveBeenCalledWith("j2");
});
