import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AiGenerateDialog } from "../src/features/assessments/ai-generate-dialog";

const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

it("renders section-grouped quota matrix with custom quick-add steps, cell edits, and submits point quotas", async () => {
  const submittedBodies: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "计算思维",
            order_index: 1,
            materials: [{ id: 2, stable_id: "m-2", title: "第一章课件", kind: "presentation", pages: 35 }],
            points: [
              {
                id: 11,
                stable_id: "kp-11",
                chapter_id: 1,
                title: "早期计算工具演变",
                section: "1.1 计算工具演变",
                brief: "算筹与算盘",
                question_count: 3,
                sources: [{ material_id: 2, material_title: "第一章课件", pages: [4, 5] }],
              },
              {
                id: 12,
                stable_id: "kp-12",
                chapter_id: 1,
                title: "机械式计算工具",
                section: "1.1 计算工具演变",
                brief: "帕斯卡加法器",
                question_count: 0,
                sources: [{ material_id: 2, material_title: "第一章课件", pages: [7, 8] }],
              },
              {
                id: 13,
                stable_id: "kp-13",
                chapter_id: 1,
                title: "计算思维的特征",
                section: "1.2 计算思维概述",
                brief: "抽象与自动化",
                question_count: 1,
                sources: [{ material_id: 2, material_title: "第一章课件", pages: [34, 35] }],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedBodies.push(JSON.parse(String(init.body)));
      return json({ id: "job-1", kind: "exercise_generate", status: "queued" });
    }
    return json({});
  });

  const onSubmitted = vi.fn();
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  render(<AiGenerateDialog open courseId={7} onOpenChange={onOpenChange} onSubmitted={onSubmitted} />);

  await user.click(await screen.findByRole("button", { name: /按知识点配额（3）/ }));

  // Grouped section headers render without numeric prefixes
  expect(screen.getByRole("table")).toBeVisible();
  expect(screen.getByText("计算工具演变")).toBeVisible();
  expect(screen.getByText("计算思维概述")).toBeVisible();
  expect(screen.queryByText("1.1 计算工具演变")).not.toBeInTheDocument();

  // Filter by section -> only the 2 points in 计算工具演变 remain visible
  await user.click(screen.getByRole("combobox", { name: "按小节筛选" }));
  await user.click(await screen.findByRole("option", { name: "计算工具演变" }));
  expect(screen.queryByText("计算思维的特征")).not.toBeInTheDocument();

  // Edit single choice quick-add step to 3 and click button
  const singleStepInput = screen.getByLabelText("每知识点新增单选题数量");
  expect(singleStepInput).toHaveValue(1);
  await user.clear(singleStepInput);
  await user.type(singleStepInput, "3");
  await user.click(screen.getByRole("button", { name: "各加 3 单选" }));
  expect(screen.getByText("已配 2 个知识点 · 共 6 题")).toBeVisible();

  // Edit true/false quick-add step to 2 and press Enter (must NOT submit the form)
  const tfStepInput = screen.getByLabelText("每知识点新增判断题数量");
  await user.clear(tfStepInput);
  await user.type(tfStepInput, "2{Enter}");
  expect(submittedBodies).toHaveLength(0);
  expect(screen.getByText("已配 2 个知识点 · 共 10 题")).toBeVisible();

  // Clear multiple choice step -> blur falls back to 1 -> click right-side label button
  const multiStepInput = screen.getByLabelText("每知识点新增多选题数量");
  await user.clear(multiStepInput);
  expect(multiStepInput).toHaveValue(null);
  await user.tab();
  expect(multiStepInput).toHaveValue(1);
  await user.click(screen.getByRole("button", { name: "添加 1 道多选" }));
  expect(screen.getByText("已配 2 个知识点 · 共 12 题")).toBeVisible();

  // Directly edit one cell (multiple choice for 机械式计算工具)
  const multiInput = screen.getByLabelText("机械式计算工具 多选题");
  await user.clear(multiInput);
  await user.type(multiInput, "2");
  expect(screen.getByText("已配 2 个知识点 · 共 13 题")).toBeVisible();

  // Submit sends exact combined point_quotas only for filtered section points
  await user.click(screen.getByRole("button", { name: "开始生成草稿" }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));
  expect(submittedBodies[0]).toEqual({
    point_quotas: [
      { knowledge_point_id: 11, single: 3, multiple: 1, true_false: 2, fill_blank: 0 },
      { knowledge_point_id: 12, single: 3, multiple: 2, true_false: 2, fill_blank: 0 },
    ],
  });
  expect(onSubmitted).toHaveBeenCalledOnce();
});

it("defaults chapter mode to 10 questions, applies presets, and sends chosen difficulty", async () => {
  const submittedBodies: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "函数与作用域",
            order_index: 1,
            materials: [{ id: 2, stable_id: "m-2", title: "函数课件", kind: "presentation", pages: 20 }],
            points: [],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedBodies.push(JSON.parse(String(init.body)));
      return json({ id: "job-2", kind: "exercises_generate", status: "queued" });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<AiGenerateDialog open courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />);

  expect(await screen.findByLabelText("单选题")).toHaveValue(4);
  await user.click(screen.getByRole("button", { name: "强化 16 题" }));
  expect(screen.getByLabelText("单选题")).toHaveValue(6);

  await user.click(screen.getByLabelText("难度定位"));
  await user.click(await screen.findByRole("option", { name: /综合拔高/ }));

  await user.click(screen.getByRole("button", { name: "开始生成草稿" }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));
  expect(submittedBodies[0]).toEqual({
    difficulty: "challenging",
    counts: { single: 6, multiple: 4, true_false: 3, fill_blank: 3 },
  });
});

it("shows 教学用途 selector with only 通用 and 测验专用 in objective and coding modes", async () => {
  const submittedBodies: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "分支与循环",
            order_index: 1,
            materials: [{ id: 2, stable_id: "m-2", title: "循环课件", kind: "presentation", pages: 12 }],
            points: [
              {
                id: 21,
                stable_id: "kp-21",
                chapter_id: 1,
                title: "for 循环",
                section: "2.1 循环",
                brief: "",
                question_count: 0,
                sources: [],
              },
            ],
          },
        ],
      });
    }
    if (
      (url.pathname.endsWith("/exercises/generate") || url.pathname.endsWith("/coding-exercises/generate"))
      && init?.method === "POST"
    ) {
      submittedBodies.push({ path: url.pathname, body: JSON.parse(String(init.body)) });
      return json({ id: "job-usage", kind: "exercises_generate", status: "queued" });
    }
    return json({});
  });

  const user = userEvent.setup();
  const { rerender } = render(
    <AiGenerateDialog open courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />,
  );

  // Chapter mode: only 通用 and 测验专用 options exist; select 测验专用
  const usageSelect = await screen.findByRole("combobox", { name: "教学用途" });
  expect(usageSelect).toBeVisible();
  expect(usageSelect).toHaveTextContent("通用");
  await user.click(usageSelect);
  expect(await screen.findByRole("option", { name: "通用" })).toBeVisible();
  expect(screen.getByRole("option", { name: "测验专用" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "练习专用" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "随堂专用" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "测验专用" }));
  await user.click(screen.getByRole("button", { name: "开始生成草稿" }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));
  expect(submittedBodies[0].body).toEqual({
    usage: "assessment",
    counts: { single: 4, multiple: 2, true_false: 2, fill_blank: 2 },
  });

  // Reopen and switch to points mode: select 测验专用
  rerender(<AiGenerateDialog open={false} courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />);
  rerender(<AiGenerateDialog open courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />);

  await user.click(await screen.findByRole("button", { name: /按知识点配额（1）/ }));
  const pointsUsageSelect = screen.getByRole("combobox", { name: "教学用途" });
  expect(pointsUsageSelect).toBeVisible();
  await user.click(pointsUsageSelect);
  expect(screen.queryByRole("option", { name: "练习专用" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("option", { name: "测验专用" }));
  await user.click(screen.getByRole("button", { name: /各加 1 单选/ }));
  await user.click(screen.getByRole("button", { name: "开始生成草稿" }));
  await waitFor(() => expect(submittedBodies).toHaveLength(2));
  expect(submittedBodies[1].body).toEqual({
    usage: "assessment",
    point_quotas: [{ knowledge_point_id: 21, single: 1, multiple: 0, true_false: 0, fill_blank: 0 }],
  });

  // Reopen and switch to coding mode: only 通用 and 测验专用 exist, default 通用 submits usage="both"
  rerender(<AiGenerateDialog open={false} courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />);
  rerender(<AiGenerateDialog open courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />);

  await user.click(await screen.findByRole("button", { name: /Python 编程题（自动验题）/ }));
  const codingUsageSelect = screen.getByRole("combobox", { name: "教学用途" });
  expect(codingUsageSelect).toHaveTextContent("通用");
  await user.click(codingUsageSelect);
  expect(await screen.findByRole("option", { name: "测验专用" })).toBeVisible();
  expect(screen.queryByRole("option", { name: "练习专用" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "通用" }));
  await user.click(screen.getByRole("button", { name: /生成并自动验题/ }));
  await waitFor(() => expect(submittedBodies).toHaveLength(3));
  expect(submittedBodies[2].path).toContain("/coding-exercises/generate");
  expect(submittedBodies[2].body).toMatchObject({ usage: "both" });
});

it("deduplicates chapter prefixes in AiGenerateDialog chapter selector", async () => {
  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "第一章：计算工具与计算思维",
            order_index: 1,
            materials: [{ id: 2, stable_id: "m-2", title: "第一章课件", kind: "presentation", pages: 20 }],
            points: [],
          },
          {
            id: 2,
            stable_id: "ch-2",
            title: "数据结构进阶",
            order_index: 2,
            materials: [],
            points: [],
          },
        ],
      });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(<AiGenerateDialog open courseId={7} onOpenChange={() => {}} onSubmitted={() => {}} />);

  const chapterSelect = await screen.findByRole("combobox", { name: "目标章节" });
  expect(chapterSelect).toHaveTextContent("第一章：计算工具与计算思维");
  expect(chapterSelect).not.toHaveTextContent("第 1 章 · 第一章");

  await user.click(chapterSelect);
  expect(await screen.findByRole("option", { name: "第一章：计算工具与计算思维" })).toBeVisible();
  expect(screen.getByRole("option", { name: "第 2 章 · 数据结构进阶" })).toBeVisible();
  expect(screen.queryByRole("option", { name: /第 1 章 · 第一章/ })).not.toBeInTheDocument();
});
