import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AiGenerateDialog } from "../src/features/assessments/ai-generate-dialog";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function makePoints(count: number, chapterId = 1, startId = 101) {
  return Array.from({ length: count }, (_, idx) => {
    const num = idx + 1;
    const secIdx = idx < 7 ? 1 : 2;
    return {
      id: startId + idx,
      stable_id: `kp-${startId + idx}`,
      chapter_id: chapterId,
      title: `知识点 ${num}`,
      section: secIdx === 1 ? "1.1 核心概念" : "1.2 实践应用",
      brief: `要点说明 ${num}`,
      question_count: idx % 3,
      sources: [{ material_id: 2, material_title: "主课件", pages: [num] }],
    };
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("renders a single chapter selector in header, deduplicates prefixes, and switches chapter cleanly", async () => {
  const submittedUrls: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "第一章：计算工具与计算思维",
            order_index: 1,
            materials: [
              { id: 2, stable_id: "m-2", title: "第一章课件", kind: "presentation", pages: 20 },
            ],
            points: makePoints(2, 1, 11),
          },
          {
            id: 2,
            stable_id: "ch-2",
            title: "数据结构进阶",
            order_index: 2,
            materials: [
              { id: 3, stable_id: "m-3", title: "第二章课件", kind: "presentation", pages: 24 },
            ],
            points: [
              {
                id: 201,
                stable_id: "kp-201",
                chapter_id: 2,
                title: "列表推导式",
                section: "2.1 列表",
                brief: "",
                question_count: 2,
                sources: [],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedUrls.push(url.pathname);
      return json({ id: "job-ch2", kind: "exercises_generate", status: "queued" });
    }
    return json({}, 404);
  });

  const user = userEvent.setup();
  render(
    <AiGenerateDialog
      open
      courseId={7}
      onOpenChange={() => {}}
      onSubmitted={() => {}}
    />,
  );

  // Only one 目标章节 combobox exists in the dialog (HI-08 / HI-20)
  const chapterSelects = await screen.findAllByRole("combobox", { name: "目标章节" });
  expect(chapterSelects).toHaveLength(1);
  const chapterSelect = chapterSelects[0];
  expect(chapterSelect).toHaveTextContent("第一章：计算工具与计算思维");
  expect(chapterSelect).not.toHaveTextContent("第 1 章 · 第一章");

  await user.click(chapterSelect);
  expect(await screen.findByRole("option", { name: "第一章：计算工具与计算思维" })).toBeVisible();
  const ch2Option = screen.getByRole("option", { name: "第 2 章 · 数据结构进阶" });
  expect(ch2Option).toBeVisible();
  expect(screen.queryByRole("option", { name: /第 1 章 · 第一章/ })).not.toBeInTheDocument();

  // Switch to chapter 2 -> chapter 2 KP appears and submit hits chapter 2 endpoint
  await user.click(ch2Option);
  expect(await screen.findByText("列表推导式")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /开始生成 10 道草稿/ }));
  await waitFor(() => expect(submittedUrls).toHaveLength(1));
  expect(submittedUrls[0]).toContain("/chapters/2/exercises/generate");
});

it("supports single-layer 4-segment recipe presets, custom 3-box auto-remainder clamping, and only both/assessment usage", async () => {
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
            materials: [
              { id: 2, stable_id: "m-2", title: "函数课件", kind: "presentation", pages: 20 },
            ],
            points: [],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedBodies.push(JSON.parse(String(init.body)));
      return json({ id: "job-ch", kind: "exercises_generate", status: "queued" });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <AiGenerateDialog
      open
      courseId={7}
      onOpenChange={() => {}}
      onSubmitted={() => {}}
    />,
  );

  // Default 10 questions under choice_mix (60/20/20/0) -> 6 single, 2 multiple, 2 true_false, 0 fill_blank
  expect(await screen.findByLabelText("单选题")).toHaveValue(6);
  expect(screen.getByLabelText("多选题")).toHaveValue(2);
  expect(screen.getByLabelText("判断题")).toHaveValue(2);
  expect(screen.getByLabelText("填空题")).toHaveValue(0);

  // Usage radiogroup strictly contains only 通用 and 测验专用
  const usageGroup = screen.getByRole("radiogroup", { name: "教学用途" });
  const usageRadios = within(usageGroup).getAllByRole("radio");
  expect(usageRadios).toHaveLength(2);
  expect(within(usageGroup).getByRole("radio", { name: /通用/ })).toHaveAttribute("aria-checked", "true");
  expect(within(usageGroup).getByRole("radio", { name: /测验专用/ })).toHaveAttribute("aria-checked", "false");
  expect(screen.queryByText(/练习专用/)).not.toBeInTheDocument();
  expect(screen.queryByText(/随堂专用/)).not.toBeInTheDocument();

  // Switch scale to 强化 16 题
  await user.click(screen.getByRole("button", { name: "强化 16 题" }));
  expect(screen.getByLabelText("单选题")).toHaveValue(10);
  expect(screen.getByLabelText("多选题")).toHaveValue(3);
  expect(screen.getByLabelText("判断题")).toHaveValue(3);

  // Single-layer 4-segment recipe: click 单选+判断 (80/20) -> 13 single, 0 multiple, 3 true_false
  const recipeGroup = screen.getByRole("radiogroup", { name: "出题题型配方" });
  await user.click(within(recipeGroup).getByRole("radio", { name: /单选\+判断/ }));
  expect(screen.getByLabelText("单选题")).toHaveValue(13);
  expect(screen.getByLabelText("多选题")).toHaveValue(0);
  expect(screen.getByLabelText("判断题")).toHaveValue(3);
  expect(screen.getByLabelText("填空题")).toHaveValue(0);

  // Click 四种都有 (40/20/20/20) -> 7 single, 3 multiple, 3 true_false, 3 fill_blank
  await user.click(within(recipeGroup).getByRole("radio", { name: /四种都有/ }));
  expect(screen.getByLabelText("单选题")).toHaveValue(7);
  expect(screen.getByLabelText("多选题")).toHaveValue(3);
  expect(screen.getByLabelText("判断题")).toHaveValue(3);
  expect(screen.getByLabelText("填空题")).toHaveValue(3);

  // Click 自定义 -> 3 editable ratio inputs, single auto-absorbs remainder and clamps when >100%
  await user.click(within(recipeGroup).getByRole("radio", { name: /自定义/ }));
  const singleAuto = screen.getByLabelText("单选题百分比（自动计算）");
  expect(singleAuto).toHaveTextContent("60%");

  const multiPct = screen.getByLabelText("多选题百分比");
  const tfPct = screen.getByLabelText("判断题百分比");
  const fillPct = screen.getByLabelText("填空题百分比");

  await user.clear(multiPct);
  await user.type(multiPct, "30");
  await user.clear(tfPct);
  await user.type(tfPct, "30");
  await user.clear(fillPct);
  await user.type(fillPct, "50"); // exceeds 100 -> clamped to 40, single hits 0%
  expect(fillPct).toHaveValue(40);
  expect(singleAuto).toHaveTextContent("0%");
  expect(screen.getByText(/单选已到 0%/)).toBeVisible();

  // Adjust custom ratios to 50/20/20/10 -> 16 questions => 8 single, 3 multiple, 3 true_false, 2 fill_blank
  await user.clear(multiPct);
  await user.type(multiPct, "20");
  await user.clear(tfPct);
  await user.type(tfPct, "20");
  await user.clear(fillPct);
  await user.type(fillPct, "10");
  expect(singleAuto).toHaveTextContent("50%");
  expect(screen.getByLabelText("单选题")).toHaveValue(8);
  expect(screen.getByLabelText("多选题")).toHaveValue(3);
  expect(screen.getByLabelText("判断题")).toHaveValue(3);
  expect(screen.getByLabelText("填空题")).toHaveValue(2);

  // Practice-only counts survive a temporary switch, but never enter assessment payloads.
  await user.click(screen.getByRole("button", { name: "增加代码排序题数量" }));
  await user.click(screen.getByRole("button", { name: "增加代码辨析题数量" }));
  expect(screen.getByLabelText("代码排序题")).toHaveValue(1);
  expect(screen.getByLabelText("代码辨析题")).toHaveValue(1);
  await user.click(within(usageGroup).getByRole("radio", { name: /测验专用/ }));
  expect(screen.queryByLabelText("代码排序题")).toBeNull();
  expect(screen.queryByLabelText("代码辨析题")).toBeNull();
  await user.click(within(usageGroup).getByRole("radio", { name: /通用/ }));
  expect(screen.getByLabelText("代码辨析题")).toHaveValue(1);
  await user.click(within(usageGroup).getByRole("radio", { name: /测验专用/ }));
  await user.click(screen.getByLabelText("难度定位"));
  await user.click(await screen.findByRole("option", { name: /综合拔高/ }));

  await user.click(screen.getByRole("button", { name: /开始生成 16 道草稿/ }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));
  expect(submittedBodies[0]).toEqual({
    difficulty: "challenging",
    usage: "assessment",
    counts: { single: 8, multiple: 3, true_false: 3, fill_blank: 2 },
  });
});

it("computes exact 13x5=65 quotas under 80%/20% mix, displays inventory safely, and submits exact point_quotas", async () => {
  const points13 = makePoints(13, 1, 101);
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
            materials: [
              { id: 2, stable_id: "m-2", title: "第一章课件", kind: "presentation", pages: 35 },
            ],
            points: points13,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      return json({
        chapter_id: 1,
        chapter_title: "计算思维",
        category: "objective_practice",
        difficulty: "all",
        total_ready: 26,
        total_draft: 0,
        untagged_ready: 0,
        untagged_draft: 0,
        ready_by_slot: {},
        draft_by_slot: {},
        untagged_ready_by_slot: {},
        untagged_draft_by_slot: {},
        points: points13.map((pt, i) => ({
          id: pt.id,
          title: pt.title,
          section: pt.section,
          ready_total: i % 5,
          draft_total: 0,
          ready_by_slot: {},
          draft_by_slot: {},
        })),
        existing_activities: [],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedBodies.push(JSON.parse(String(init.body)));
      return json({ id: "job-65", kind: "exercises_generate", status: "queued" });
    }
    return json({});
  });

  const onSubmitted = vi.fn();
  const user = userEvent.setup();
  render(
    <AiGenerateDialog
      open
      courseId={7}
      onOpenChange={() => {}}
      onSubmitted={onSubmitted}
    />,
  );

  // Switch to points mode
  await user.click(await screen.findByRole("button", { name: /按知识点配额（13）/ }));
  expect(screen.getByRole("table")).toBeVisible();
  expect(screen.getByText("核心概念")).toBeVisible();
  expect(screen.getByText("实践应用")).toBeVisible();
  expect(screen.queryByText("1.1 核心概念")).not.toBeInTheDocument();

  // Click 每点 5 题（1/5 满配） -> 65 questions
  await user.click(screen.getByRole("button", { name: "每点 5 题（1/5 满配）" }));
  expect(screen.getByText(/已配 13 \/ 13 个知识点 · 共 65 题/)).toBeVisible();

  // Switch recipe to 单选+判断 (80 / 20) -> every single row becomes 4 single, 0 multi, 1 tf, 0 fill => 52 single + 13 tf = 65
  const recipeGroup = screen.getByRole("radiogroup", { name: "出题题型配方" });
  await user.click(within(recipeGroup).getByRole("radio", { name: /单选\+判断/ }));

  expect(screen.getByLabelText("知识点 1 单选题")).toHaveValue(4);
  expect(screen.getByLabelText("知识点 1 多选题")).toHaveValue(0);
  expect(screen.getByLabelText("知识点 1 判断题")).toHaveValue(1);
  expect(screen.getByLabelText("知识点 1 填空题")).toHaveValue(0);
  expect(screen.getByLabelText("知识点 13 单选题")).toHaveValue(4);
  expect(screen.getByLabelText("知识点 13 判断题")).toHaveValue(1);

  await user.click(screen.getByRole("button", { name: /开始生成 65 道草稿/ }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));

  expect(submittedBodies[0]).toEqual({
    point_quotas: points13.map((pt) => ({
      knowledge_point_id: pt.id,
      single: 4,
      multiple: 0,
      true_false: 1,
      fill_blank: 0,
    })),
  });
  expect(onSubmitted).toHaveBeenCalledOnce();
});

it("auto-opens points mode with preselected knowledge points highlighted and supports direct cell edit + row rebalance", async () => {
  const submittedBodies: unknown[] = [];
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
            materials: [
              { id: 2, stable_id: "m-2", title: "循环课件", kind: "presentation", pages: 18 },
            ],
            points: makePoints(3, 1, 11),
          },
        ],
      });
    }
    if (url.pathname.endsWith("/activity-assembly/inventory")) {
      // Simulate 404 -> must gracefully degrade without errors or blocking
      return json({ detail: "Not found" }, 404);
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedBodies.push(JSON.parse(String(init.body)));
      return json({ id: "job-pre", kind: "exercises_generate", status: "queued" });
    }
    return json({});
  });

  const user = userEvent.setup();
  render(
    <AiGenerateDialog
      open
      courseId={7}
      initialChapterId={1}
      initialKnowledgePointIds={[11, 12]}
      onOpenChange={() => {}}
      onSubmitted={() => {}}
    />,
  );

  // Automatically opened in points mode with 2 preselected badges and no error
  expect(await screen.findByRole("table")).toBeVisible();
  expect(screen.getAllByText("已预选")).toHaveLength(2);
  expect(screen.queryByText(/Not found/)).not.toBeInTheDocument();

  // Directly edit point 12 to 5 questions manually (clear its initial 1 true_false first),
  // then rebalance row to current 60/20/20 -> 3/1/1/0
  const kp2Tf = screen.getByLabelText("知识点 2 判断题");
  await user.clear(kp2Tf);
  const kp2Single = screen.getByLabelText("知识点 2 单选题");
  await user.clear(kp2Single);
  await user.type(kp2Single, "5");
  await user.click(screen.getByRole("button", { name: "按当前百分比重算 知识点 2" }));
  expect(screen.getByLabelText("知识点 2 单选题")).toHaveValue(3);
  expect(screen.getByLabelText("知识点 2 多选题")).toHaveValue(1);
  expect(screen.getByLabelText("知识点 2 判断题")).toHaveValue(1);
  expect(screen.getByLabelText("知识点 2 填空题")).toHaveValue(0);

  await user.click(screen.getByRole("button", { name: /开始生成 \d+ 道草稿/ }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));
  expect(submittedBodies[0]).toEqual({
    point_quotas: [
      { knowledge_point_id: 11, single: 1, multiple: 0, true_false: 0, fill_blank: 0 },
      { knowledge_point_id: 12, single: 3, multiple: 1, true_false: 1, fill_blank: 0 },
    ],
  });
});

it("splits >60 knowledge points into sequential batches without dropping any point", async () => {
  const points65 = makePoints(65, 1, 1001);
  const submittedBatches: Array<{ point_quotas: Array<{ knowledge_point_id: number }> }> = [];

  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "全章总复习",
            order_index: 1,
            materials: [
              { id: 2, stable_id: "m-2", title: "总复习课件", kind: "presentation", pages: 80 },
            ],
            points: points65,
          },
        ],
      });
    }
    if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
      submittedBatches.push(JSON.parse(String(init.body)));
      return json({
        id: `job-batch-${submittedBatches.length}`,
        kind: "exercises_generate",
        status: "queued",
      });
    }
    return json({});
  });

  const onSubmitted = vi.fn();
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  render(
    <AiGenerateDialog
      open
      courseId={7}
      onOpenChange={onOpenChange}
      onSubmitted={onSubmitted}
    />,
  );

  await user.click(await screen.findByRole("button", { name: /按知识点配额（65）/ }));
  expect(screen.getByText(/自动按顺序分 2 批发送/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: /开始生成 65 道草稿/ }));
  await waitFor(() => expect(submittedBatches).toHaveLength(2));

  expect(submittedBatches[0].point_quotas).toHaveLength(60);
  expect(submittedBatches[1].point_quotas).toHaveLength(5);
  expect(submittedBatches[0].point_quotas[0].knowledge_point_id).toBe(1001);
  expect(submittedBatches[0].point_quotas[59].knowledge_point_id).toBe(1060);
  expect(submittedBatches[1].point_quotas[0].knowledge_point_id).toBe(1061);
  expect(submittedBatches[1].point_quotas[4].knowledge_point_id).toBe(1065);
  expect(onSubmitted).toHaveBeenCalledOnce();
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("enforces coding 12-question limit and submits allowed_syntax_note, enable_blind_solve, usage, and knowledge_point_ids", async () => {
  const submittedBodies: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const url = new URL(path, location.origin);
    if (url.pathname.endsWith("/course-studio/knowledge")) {
      return json({
        chapters: [
          {
            id: 1,
            stable_id: "ch-1",
            title: "顺序与变量",
            order_index: 1,
            materials: [
              { id: 2, stable_id: "m-2", title: "顺序结构课件", kind: "presentation", pages: 16 },
            ],
            points: [
              {
                id: 21,
                stable_id: "kp-21",
                chapter_id: 1,
                title: "变量赋值",
                section: "1.1 基础语法",
                brief: "",
                question_count: 1,
                sources: [],
              },
              {
                id: 22,
                stable_id: "kp-22",
                chapter_id: 1,
                title: "格式化输出",
                section: "1.1 基础语法",
                brief: "",
                question_count: 0,
                sources: [],
              },
            ],
          },
        ],
      });
    }
    if (url.pathname.endsWith("/coding-exercises/generate") && init?.method === "POST") {
      submittedBodies.push(JSON.parse(String(init.body)));
      return json({ id: "job-code", kind: "coding_exercises_generate", status: "queued" });
    }
    return json({});
  });

  const onSubmitted = vi.fn();
  const user = userEvent.setup();
  render(
    <AiGenerateDialog
      open
      courseId={7}
      onOpenChange={() => {}}
      onSubmitted={onSubmitted}
    />,
  );

  await user.click(await screen.findByRole("button", { name: /Python 编程题/ }));

  // Usage strictly has only 通用 and 测验专用
  const usageGroup = screen.getByRole("radiogroup", { name: "教学用途" });
  expect(within(usageGroup).getAllByRole("radio")).toHaveLength(2);
  await user.click(within(usageGroup).getByRole("radio", { name: /测验专用/ }));

  // Exceed 12-question limit (5 + 5 + 3 = 13) -> live alert + blocks submission
  const fillInput = screen.getByLabelText("程序填空");
  const debugInput = screen.getByLabelText("程序改错");
  const designInput = screen.getByLabelText("程序设计");

  await user.clear(fillInput);
  await user.type(fillInput, "5");
  await user.clear(debugInput);
  await user.type(debugInput, "5");
  await user.clear(designInput);
  await user.type(designInput, "3");

  expect(screen.getByRole("alert")).toHaveTextContent(/最多生成 12 道/);
  await user.click(screen.getByRole("button", { name: /生成 13 道并自动验题/ }));
  expect(submittedBodies).toHaveLength(0);

  // Reduce back to 12 (4 + 4 + 4), set allowed_syntax_note, toggle enable_blind_solve off, select 2 KPs
  await user.clear(fillInput);
  await user.type(fillInput, "4");
  await user.clear(debugInput);
  await user.type(debugInput, "4");
  await user.clear(designInput);
  await user.type(designInput, "4");

  const syntaxInput = screen.getByLabelText(/防超纲语法说明/);
  await user.type(syntaxInput, "仅限顺序结构，禁用 if / for / while");

  const blindSolveCheckbox = screen.getByRole("checkbox");
  expect(blindSolveCheckbox).toBeChecked();
  await user.click(blindSolveCheckbox);
  expect(blindSolveCheckbox).not.toBeChecked();

  await user.click(screen.getByRole("button", { name: /变量赋值/ }));
  await user.click(screen.getByRole("button", { name: /格式化输出/ }));

  await user.click(screen.getByRole("button", { name: /生成 12 道并自动验题/ }));
  await waitFor(() => expect(submittedBodies).toHaveLength(1));
  expect(submittedBodies[0]).toEqual({
    counts: { fill_code: 4, debug: 4, design: 4 },
    difficulty: "balanced",
    usage: "assessment",
    knowledge_point_ids: [21, 22],
    allowed_syntax_note: "仅限顺序结构，禁用 if / for / while",
    enable_blind_solve: false,
  });
  expect(onSubmitted).toHaveBeenCalledOnce();
});
