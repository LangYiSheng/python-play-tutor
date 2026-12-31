import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { AssessmentsPage } from "@/features/assessments/assessments-page";
import { AuthoringProvider } from "@/features/authoring/provider";
import { BankPlan } from "@/features/authoring/bank/plan";
import { LessonPlan } from "@/features/authoring/lesson/plan";
import type { PlanSelection } from "@/features/assessments/authoring-flow";

it("opens a populated branch, filters by matrix, and hands an empty cell to the real bank planner", async () => {
  const calls: URL[] = [];
  const chapters = [
    { id: 7, order_index: 1, title: "第一章：导读", materials: [], points: [] },
    {
      id: 9, order_index: 2, title: "第二章：循环", materials: [],
      points: Array.from({ length: 13 }, (_, i) => ({
        id: 50 + i, chapter_id: 9, title: "目标" + (i + 1), sources: [],
      })),
    },
  ];
  const group = { kind: "fill", coding_type: null, count: 1 };
  const q = {
    id: "q1", kind: "fill", title: "循环次数", prompt: "请回答这个循环执行了几次。", answer: ["6"],
    status: "ready", origin: "manual", source_type: "imported", source: { explanation: "每轮计一次。" },
    chapter_ids: [9], knowledge_point_ids: [62], options: [], usages: [], usage: "assessment", used_in_assessment: true,
  };
  vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
    const url = new URL(path, location.origin);
    calls.push(url);
    expect(options?.method ?? "GET").toBe("GET");
    if (url.pathname.endsWith("/question-distribution")) {
      return Response.json({ all: [group], chapters: [{ ...group, id: 9 }], points: [{ ...group, id: 62 }] });
    }
    if (url.pathname.endsWith("/catalog") || url.pathname.endsWith("/course-studio/knowledge")) return Response.json({ chapters });
    if (url.pathname.endsWith("/questions/q1")) return Response.json(q);
    if (url.pathname.endsWith("/questions")) return Response.json({ page: 1, total: 1, items: [q] });
    return Response.json({ jobs: [], exams: [], templates: [] });
  });
  history.replaceState({}, "", "/teacher/assessments?course=12");
  const user = userEvent.setup();
  render(
    <AuthoringProvider courseId={12} viewerId={2}
      queue={{ jobs: [], count: 0, error: "", refresh: vi.fn(), running: [], total: 0, failed: 0 }}>
      <AssessmentsPage courseId={12} />
    </AuthoringProvider>,
  );
  const tree = await screen.findByRole("navigation", { name: "章节与知识点" });
  expect(await within(tree).findByText("目标13")).toBeVisible();
  expect(within(tree).getByText("循环")).toBeVisible();
  await user.click(within(tree).getByText("循环"));
  await user.click(screen.getByRole("button", { name: "题型分布" }));
  const matrix = await screen.findByRole("table", { name: "各知识点题型分布" });
  expect(within(matrix).getAllByRole("row")).toHaveLength(14);
  await user.type(screen.getByRole("textbox", { name: "定位知识点" }), "目标13");
  await user.click(within(matrix).getByRole("button", { name: "目标13 · 填空 · 1 道" }));
  await waitFor(() => expect(calls.some(({ searchParams: p }) => p.get("bank") === "true" && p.get("grouped") === "true"
    && p.get("size") === "25" && p.get("kind") === "fill" && p.get("knowledge_point_id") === "62" && p.get("chapter_id") === "9")).toBe(true));
  const used = await screen.findByText("已使用");
  expect(used).not.toHaveClass("qb-exam");
  expect(used).toHaveAttribute("title", "测验专用");
  await user.click(await screen.findByText("循环次数"));
  expect(await screen.findByText(q.prompt)).toBeVisible();
  await user.click(within(matrix).getByRole("button", { name: "补题 · 目标13 · 单选" }));
  const plan = await screen.findByRole("table", { name: "各知识点出题数量" }, { timeout: 5000 });
  expect(within(plan).getByText("目标13")).toBeVisible();
  expect(within(plan).getByRole("spinbutton", { name: "单选总数" })).toHaveValue(1);
  expect(calls.some((u) => u.pathname.includes("/authoring/jobs"))).toBe(false);
});

it("can clear all points, choose chapters with explicit sources and resume a whole-chapter draft", async () => {
  const chapters = [
    { id: 2, title: "条件", order_index: 1, materials: [{ id: 1, title: "分支课件" }], points: [
      { id: 21, chapter_id: 2, title: "条件判断", sources: [] },
    ] },
    { id: 3, title: "循环", order_index: 2, materials: [{ id: 2, title: "循环课件" }], points: [] },
  ];
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ chapters })));
  const user = userEvent.setup();
  const onNext = vi.fn<(plan: PlanSelection) => void>();
  const props = { courseId: 1, chapterId: 2, onNext, onClose: vi.fn() };
  const view = render(<BankPlan {...props} />);
  await user.click(await screen.findByRole("checkbox", { name: "条件整章" }));
  expect(screen.getByRole("checkbox", { name: "条件判断" })).not.toBeChecked();
  expect(screen.queryByText("至少选择一个知识点。")).not.toBeInTheDocument();
  expect(screen.getByText("未选知识点")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "条件判断" }));
  expect(screen.getByRole("table", { name: "各知识点出题数量" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "取消全选" }));
  await user.click(screen.getByRole("button", { name: "调整章节" }));
  await user.click(screen.getByRole("button", { name: "取消全选" }));
  expect(screen.getByRole("button", { name: "下一步" })).toBeDisabled();
  for (const name of ["条件整章", "循环整章"]) await user.click(screen.getByRole("checkbox", { name }));
  const matrix = screen.getByRole("table", { name: "各章节出题数量" });
  expect(within(matrix).getByText("分支课件")).toBeVisible();
  expect(within(matrix).getByText("循环课件")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "下一步" }));
  const plan = onNext.mock.calls[0][0];
  expect(plan.slots.map((s) => s.chapter_id)).toEqual([2, 2, 2, 3, 3, 3]);
  expect(plan.slots.every((s) => s.point_id === null)).toBe(true);
  view.unmount();
  render(<BankPlan {...props} initial={JSON.parse(JSON.stringify(plan.initial))} />);
  await user.click(await screen.findByRole("button", { name: "下一步" }));
  expect(onNext.mock.calls[1][0].slots).toEqual(plan.slots);
});

it("shows real source ranges, pages by 25 and adds only to checked rows with undo", async () => {
  const points = Array.from({ length: 26 }, (_, i) => ({ id: i + 1, title: "要点" + (i + 1), chapter_id: 1, sources: [] }));
  const recommendations = points.map((pt, i) => ({
    knowledge_point_id: pt.id, knowledge_point_title: pt.title, title: pt.title, review_page_no: i + 3,
    after_page_no: i + 3, pages: i ? [i + 3] : [1, 2, 3], candidate_questions: [],
  }));
  vi.stubGlobal("fetch", async (path: string) => {
    if (path.endsWith("/course-studio/knowledge")) return Response.json({
      chapters: [{ id: 1, title: "循环", materials: [{ id: 7 }], points }],
    });
    if (path.endsWith("/recommend")) return Response.json({ recommendations });
    if (path.endsWith("/inserted-pages")) return Response.json({ items: [] });
    if (path.endsWith("/narrations")) return Response.json({
      pages: [1, 2, 3].map((page_no) => ({ page_no, source_text: `内容${page_no}` })),
    });
    return Response.json({ detail: "没有预览" }, { status: 404 });
  });
  const user = userEvent.setup();
  const onNext = vi.fn<(plan: PlanSelection) => void>();
  render(<LessonPlan courseId={1} materialId={7} pageNo={1} onNext={onNext} onClose={vi.fn()} />);
  const preview = await screen.findByRole("complementary", { name: "课件预览" });
  expect(within(preview).getByText("出题范围 · 第 1–3 页")).toBeVisible();
  expect(within(preview).getByText("插在第 3 页后")).toBeVisible();
  expect(await within(preview).findByText("内容1")).toBeVisible();
  await user.click(within(preview).getByRole("button", { name: "下一张关联页" }));
  expect(await within(preview).findByText("内容2")).toBeVisible();
  expect(screen.getByText("第 1–25 条，共 26 条")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "选择第 3 页 要点1" }));
  await user.click(screen.getByRole("button", { name: "全部展开" }));
  expect(screen.getByRole("checkbox", { name: "选择第 27 页 要点25" })).toBeChecked();
  await user.click(screen.getByRole("button", { name: "全部收起" }));
  await user.click(screen.getByRole("button", { name: "全部展开" }));
  expect(screen.getByRole("checkbox", { name: "选择第 3 页 要点1" })).not.toBeChecked();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByRole("checkbox", { name: "选择第 28 页 要点26" })).toBeChecked();
  expect(screen.queryByRole("button", { name: /全部展开|全部收起/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "上一页" }));
  await user.click(screen.getByRole("button", { name: "批量加题" }));
  await user.click(await screen.findByRole("menuitem", { name: /判断/ }));
  expect(screen.getByText(/已新增 25 道判断/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "撤销批量加题" }));
  await user.click(screen.getByRole("button", { name: /下一步 · 生成 25 道/ }));
  expect(onNext.mock.calls[0][0].slots.every((s) => s.kind === "single_choice" && s.point_id !== 1)).toBe(true);
}, 15000);
