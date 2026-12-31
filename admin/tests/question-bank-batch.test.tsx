import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTableDelete } from "@/components/table-delete";
import { AssessmentsPage } from "@/features/assessments/assessments-page";
import { AuthoringProvider } from "@/features/authoring/provider";
import { render } from "./render-with-toasts";

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState({}, "", "/");
});

const bank = Array.from({ length: 1170 }, (_, i) => ({
  id: "copy-" + i, title: "副本题目" + i, kind: "boolean", status: "ready",
  origin: "imported", source_type: "imported", usage: "both", chapter_ids: [9],
  knowledge_point_ids: [], options: [], usages: [],
}));

it("keeps earlier selections, caps partial pages and permits deselection at the limit", () => {
  const { result } = renderHook(() => useTableDelete<typeof bank[number]>(() => "", vi.fn(),
    { courseId: 12, kind: () => "question", selectionLimit: 1000 }));
  act(() => result.current.toggle(bank[1169], true));
  act(() => result.current.togglePage(bank.slice(0, 1000), true));
  expect(result.current.selected).toHaveLength(1000);
  expect(result.current.isSelected(bank[1169])).toBe(true);
  expect(result.current.isSelected(bank[999])).toBe(false);
  act(() => result.current.toggle(bank[999], true));
  expect(result.current.isSelected(bank[999])).toBe(false);
  act(() => result.current.toggle(bank[1], false));
  act(() => result.current.togglePage(bank.slice(996, 1021), true));
  expect(result.current.atLimit).toBe(true);
  expect(result.current.isSelected(bank[1])).toBe(false);
  expect(result.current.isSelected(bank[999])).toBe(true);
  expect(result.current.isSelected(bank[1000])).toBe(false);
});

async function selectFirstBatch() {
  history.replaceState({}, "", "/teacher/assessments?course=12");
  render(
    <AuthoringProvider courseId={12} viewerId={2}
      queue={{ jobs: [], count: 0, error: "", refresh: vi.fn(), running: [], total: 0, failed: 0 }}>
      <AssessmentsPage courseId={12} />
    </AuthoringProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "批量操作" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "选择本页内容" }));
  fireEvent.click(await screen.findByRole("button", { name: "跨页选至 1000 道" }));
}

it("leaves just the original page selected if the bank changes while selecting across pages", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/questions")) {
      const page = Number(url.searchParams.get("page"));
      const size = Number(url.searchParams.get("size"));
      const total = page > 1 ? bank.length - 1 : bank.length;
      return Response.json({ page, total, items: bank.slice((page - 1) * size, page * size) });
    }
    if (url.pathname.endsWith("/question-distribution")) return Response.json({ all: [], chapters: [], points: [] });
    return Response.json({ chapters: [], jobs: [], exams: [], templates: [] });
  });
  await selectFirstBatch();
  expect(await screen.findByText("筛选结果已变化，请刷新题库后重新选择。")).toBeVisible();
  expect(screen.getByText("已选择 25 条")).toBeVisible();
  expect(screen.getByRole("button", { name: "跨页选至 1000 道" })).toBeEnabled();
});

it("previews exactly one group of 1000, keeps affected activities visible and refreshes the remaining 170", async () => {
  const pages: number[] = [];
  const requests: string[] = [];
  let remaining = bank;
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/questions")) {
      const page = Number(url.searchParams.get("page"));
      const size = Number(url.searchParams.get("size"));
      if (size === 100) pages.push(page);
      return Response.json({ page, total: remaining.length, items: remaining.slice((page - 1) * size, page * size) });
    }
    if (url.pathname.endsWith("/question-distribution")) return Response.json({ all: [], chapters: [], points: [] });
    if (url.pathname.includes("/content-deletions/")) {
      requests.push(url.pathname);
      const body = JSON.parse(String(options?.body));
      if (url.pathname.endsWith("/preview")) {
        expect(body.targets).toEqual(bank.slice(0, 1000).map(q => ({ kind: "question", id: q.id })));
        return Response.json({
          id: "first", confirmation: "删除所选1000项",
          remove: [...body.targets.map((t: {id: string}, i: number) => ({...t, title: bank[i].title})),
            {kind: "activity", id: "quiz", title: "关联测验", reason: "删除所选题目后活动将为空"}],
          detach: [], preserve: [], blockers: [], history_policy: "学生历史记录保留",
        });
      }
      expect(body).toEqual({ confirmation: "删除所选1000项", confirmed: true });
      remaining = bank.slice(1000);
      return Response.json({ok: true, removed: 1001});
    }
    return Response.json({ chapters: [], jobs: [], exams: [], templates: [] });
  });
  await selectFirstBatch();
  expect(await screen.findByText(/另有 170 道未选/)).toBeVisible();
  expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  fireEvent.click(screen.getByRole("button", { name: "批量删除" }));
  expect(await screen.findByText("查看 1000 道题")).toBeVisible();
  expect(screen.getByText("删除所选题目后活动将为空")).toBeVisible();
  expect(screen.queryByText("副本题目999")).toBeNull();
  expect(requests).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "确认级联删除" }));
  await waitFor(() => expect(screen.getByText("筛选结果共 170 道")).toBeVisible());
  expect(screen.queryByRole("button", { name: "批量删除" })).toBeNull();
  expect(requests).toEqual([
    "/api/teacher/courses/12/content-deletions/preview",
    "/api/teacher/courses/12/content-deletions/first/confirm",
  ]);
});
