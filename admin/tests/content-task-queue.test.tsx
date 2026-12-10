import { render } from "./render-with-toasts";
import { afterEach, expect, it, vi } from "vitest";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskDetail, TaskQueue, useTaskCommands } from "../src/features/content-workspace/task-queue";
import { useCourseStudioJobs } from "../src/lib/course-studio-api";
import type { Job } from "../src/features/content-workspace/graph-layout";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const job: Job = {kind: "generate", stage: "script", material_id: 3, done: 2, total: 8,
  percent: 25, queued: false, status: "running", cancellable: true, started_at: "2026-11-20T16:00:00Z"};

function Queue({ jobs, reload }: { jobs: Job[]; reload: () => void }) {
  const commands = useTaskCommands(1, reload);
  return <>{commands.feedback}<TaskQueue jobs={jobs} onSelect={() => {}} titleOf={() => "循环语句"} request={commands.request}/></>;
}

it("reports actual progress and confirms cancellation for exactly the displayed run", async () => {
  const user = userEvent.setup(), reload = vi.fn();
  const fetch = vi.fn(async () => Response.json({status:"cancelling"}));
  vi.stubGlobal("fetch", fetch);
  render(<Queue jobs={[job]} reload={reload}/>);
  expect(screen.getByText("25%")).toBeInTheDocument();
  await user.click(screen.getByRole("button", {name: "取消任务"}));
  expect(fetch).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/循环语句/)).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", {name: "确认取消任务"}));
  expect(await screen.findByText("已请求取消")).toBeVisible();
  expect(fetch).toHaveBeenCalledWith("/api/teacher/courses/1/synthesis/3/cancel",
    expect.objectContaining({method:"POST", body:JSON.stringify({expected_started_at:job.started_at})}));
  expect(reload).toHaveBeenCalledOnce();
});

it("shows interrupted jobs and offers retry only for a retryable attempt", async () => {
  const user = userEvent.setup(), request = vi.fn();
  const interrupted = {...job, run_id:42, status:"interrupted", percent:null, cancellable:false, retryable:false, retry_note:"需核查执行结果"};
  const view = render(<TaskDetail job={interrupted} material="判断语句" request={request}/>);
  expect(screen.getByText("已中断").closest(".inspector-task")).toHaveAttribute("data-failed", "true");
  expect(screen.getByText("未记录百分比")).toBeInTheDocument();
  expect(screen.queryByRole("button", {name:"重试"})).not.toBeInTheDocument();
  expect(screen.queryByRole("button", {name:"取消任务"})).not.toBeInTheDocument();
  expect(screen.getByText("需核查执行结果")).toBeInTheDocument();
  const failed = {...interrupted, status:"failed", retryable:true};
  view.rerender(<TaskDetail job={failed} material="判断语句" request={request}/>);
  await user.click(screen.getByRole("button", {name:"重试"}));
  expect(request).toHaveBeenCalledWith({command:"retry", job:failed, material:"判断语句"});
});

it.each([
  {status:"failed", run_id:42, path:"/runs/42/cancel", body:{}},
  {status:"interrupted", run_id:43, path:"/runs/43/cancel", body:{}},
  {status:"failed", run_id:undefined, path:"/3/cancel", body:{expected_started_at:job.started_at}},
])("cancels an authorized $status task via $path and refreshes the queue", async ({status, run_id, path, body}) => {
  const user = userEvent.setup(), reload = vi.fn();
  const fetch = vi.fn(async () => Response.json({status:"cancelled"}));
  vi.stubGlobal("fetch", fetch);
  render(<Queue jobs={[{...job, status, run_id, retryable:true, cancellable:true}]} reload={reload}/>);
  await user.click(screen.getByRole("button", {name:"取消任务"}));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/已生成的内容会保留/)).toBeVisible();
  await user.click(within(dialog).getByRole("button", {name:"确认取消任务"}));
  expect(await screen.findByText("任务已取消")).toBeVisible();
  expect(fetch).toHaveBeenCalledWith("/api/teacher/courses/1/synthesis"+path,
    expect.objectContaining({method:"POST", body:JSON.stringify(body)}));
  expect(reload).toHaveBeenCalledOnce();
});

it("fires onDone and stops polling useCourseStudioJobs once all jobs reach terminal state without POST replay", async () => {
  vi.useFakeTimers();
  const onDone = vi.fn();
  let studioCallIndex = 0;
  const methods: string[] = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    studioCallIndex += 1;
    const done = studioCallIndex >= 2;
    return Response.json({
      jobs: [
        {
          id: "job-1",
          kind: "knowledge_extract",
          course_instance_id: 7,
          scope_key: "ch:1",
          status: done ? "done" : "running",
          cancel_requested: false,
          progress: { done: done ? 3 : 1, total: 3, message: done ? "已完成" : "抽取中" },
          result: done ? { created: 4 } : null,
          error: null,
          created_at: "2026-12-01T00:00:00Z",
          started_at: "2026-12-01T00:00:01Z",
          finished_at: done ? "2026-12-01T00:00:09Z" : null,
          updated_at: "2026-12-01T00:00:09Z",
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetchMock);

  function StudioProbe() {
    const state = useCourseStudioJobs(7, onDone);
    return <div>active:{state.activeCount}</div>;
  }

  render(<StudioProbe />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByText("active:1")).toBeInTheDocument();

  // Next poll transitions job to terminal -> fires onDone once and stops further polling
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(onDone).toHaveBeenCalledOnce();
  expect(screen.getByText("active:0")).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(methods.every((m) => m === "GET")).toBe(true);
});

it("immediately returns empty jobs, activeCount 0, and empty error when switching courseId before the next course response arrives", async () => {
  let callIndex = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      callIndex += 1;
      if (url.includes("/courses/7/") && callIndex === 1) {
        return Promise.resolve(
          Response.json({
            jobs: [
              {
                id: "job-c7",
                kind: "knowledge_extract",
                course_instance_id: 7,
                scope_key: "ch:1",
                status: "running",
                cancel_requested: false,
                progress: { done: 1, total: 2, message: "处理中" },
                result: null,
                error: "",
                created_at: "2026-12-01T00:00:00Z",
                started_at: "2026-12-01T00:00:01Z",
                finished_at: null,
                updated_at: "2026-12-01T00:00:01Z",
              },
            ],
          }),
        );
      }
      if (url.includes("/courses/7/") && callIndex === 2) {
        return Promise.reject(new Error("课程7轮询失败"));
      }
      // Course 8 and subsequent return to course 7 stay pending so we inspect synchronous render output
      return new Promise<Response>(() => {});
    }),
  );

  function CourseJobsView({ courseId }: { courseId: number }) {
    const state = useCourseStudioJobs(courseId);
    return (
      <div>
        <span>{`jobs:${state.jobs.length}`}</span>
        <span>{`active:${state.activeCount}`}</span>
        <span>{`err:${state.error}`}</span>
        <button type="button" onClick={state.refresh}>刷新</button>
      </div>
    );
  }

  const view = render(<CourseJobsView courseId={7} />);
  expect(await screen.findByText("jobs:1")).toBeInTheDocument();
  expect(screen.getByText("active:1")).toBeInTheDocument();

  await act(async () => {
    view.getByRole("button", { name: "刷新" }).click();
    await Promise.resolve();
  });
  expect(await screen.findByText("err:课程7轮询失败")).toBeInTheDocument();
  expect(screen.getByText("jobs:1")).toBeInTheDocument();

  // Switch to course 8 while course 8 fetch is still pending -> zero flash of course 7 jobs or error
  view.rerender(<CourseJobsView courseId={8} />);
  expect(screen.getByText("jobs:0")).toBeInTheDocument();
  expect(screen.getByText("active:0")).toBeInTheDocument();
  expect(screen.getByText("err:")).toBeInTheDocument();

  // Switch back to course 7 before course 8 returns -> must stay empty until new course 7 response arrives
  view.rerender(<CourseJobsView courseId={7} />);
  expect(screen.getByText("jobs:0")).toBeInTheDocument();
  expect(screen.getByText("active:0")).toBeInTheDocument();
  expect(screen.getByText("err:")).toBeInTheDocument();
});
