import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "./render-with-toasts";
import { api } from "@/lib/api";
import type { Question } from "@/lib/types";
import { InputGoalFields } from "@/features/questions/input-goal-fields";
import { QuestionDialog } from "@/features/questions/editor-dialog";
import { useQuestionEditor } from "@/features/questions/use-editor";
import { approveDrafts } from "@/features/questions/approve-drafts";
import { casebookPayload, parseExpected, readCasebook } from "@/features/questions/casebook";
import { StructuredPreview } from "@/features/questions/structured-preview";
import { toggleIndent } from "@/features/questions/indent-order";
import { trialReport } from "@/features/questions/case-results";
import { CaseSubmission } from "@/features/analytics/case-submission";
import * as runner from "../../shared/pythonRunner";
import type { ComparisonStructureV2, OrderStructureV2 } from "../../shared/structuredQuestions";

afterEach(() => vi.restoreAllMocks());

const blocks = [
  { id: "b", code: "bonus = len(nums)" },
  { id: "a", code: "total = sum(nums)" },
  { id: "c", code: "return max(0, total) + bonus" },
];
const order: OrderStructureV2 = {
  version: 2, runner: "solve", layout: "body", parameter: "nums", blocks, input: { type: "integer_list" },
  tests: [{ id: "t1", input: [-4, 1], expected: 2 }, { id: "t2", input: [0], expected: 1 }],
};
const compare: ComparisonStructureV2 = {
  version: 2, runner: "solve", input: { type: "integer_list" },
  programs: { A: "def solve(nums):\n    return nums[0] if nums else None", B: "def solve(nums):\n    return nums[-1] if nums else None" },
};
const question: Question = {
  id: "q", title: "活动积分", prompt: "按得分计算积分。", status: "draft", source_type: "ai_generated",
  kind: "code_order", structure: order, answer: { reference_order: ["a", "b", "c"], verification: "proof" },
  usages: [], used_in_assessment: false, used_in_practice: true, used_in_inserted_page: false, source: {},
  chapter_ids: [9], knowledge_point_ids: [], hidden_cases: [], samples: [], options: [], owner_id: 1,
};
const compareQuestion: Question = {
  ...question, kind: "code_compare", structure: compare, prompt: "返回栈顶元素。",
  answer: { program: "B", example: { input: [2, 5], A: 2, B: 5 }, verification: "proof" },
};

function Host({ initial }: { initial: Question }) {
  const editor = useQuestionEditor(1, () => {});
  return <><button onClick={() => editor.edit(initial)}>打开</button>
    <QuestionDialog editor={editor} courseId={1} course={{ data: null }} materials={{ data: [] }}/></>;
}
async function start(initial: Question) {
  const user = userEvent.setup();
  render(<Host initial={initial}/>);
  await user.click(screen.getByText("打开"));
  return user;
}

it("保留纯类型、测试标识、输入域默认值、参考顺序和签名，拒绝重复输入", () => {
  for (const value of [false, 0, null, "", "中文", ["None", false, 0, null]]) {
    expect(parseExpected(JSON.stringify(value), "测试")).toEqual(value);
  }
  for (const bad of ["", "1.25", "{}", "[[0]]", "9007199254740993"]) expect(() => parseExpected(bad, "测试")).toThrow();
  for (const [kind, q] of [["code_order", question], ["code_compare", compareQuestion]] as const) {
    const draft = readCasebook(kind, q)!;
    expect(casebookPayload(draft)).toEqual({ structure: q.structure, answer: q.answer });
    if (draft.kind === "code_order") {
      expect(() => casebookPayload({ ...draft, tests: [draft.tests[0], draft.tests[0]] })).toThrow("重复");
    } else {
      expect(casebookPayload(draft, { forRun: true }).answer).toEqual({
        program: "B", example: { input: [2, 5] },
      });
    }
  }
});

it("拆分循环保留私有层级，题面顶格，往返和合并都保持语义", () => {
  const draft=readCasebook('code_order',question)!;
  if(draft.kind!=='code_order') throw new Error();
  const blocks=[{id:'a',code:'for n in nums:\n    if n > 0:\n        result.append(n)'},{id:'b',code:'result.sort()'}];
  const split=toggleIndent({...draft,blocks,setup:'result = []'});
  expect(split.verification).toBeUndefined();
  expect(split.blocks.map(b=>split.indents?.[b.id])).toEqual([0,1,2,0]);
  expect(split.blocks.every(b=>b.code.trimStart()===b.code)).toBe(true);
  const data=casebookPayload(split);
  expect(data.structure).toMatchObject({can_indent:true});
  expect(data.answer).toMatchObject({reference_indents:split.indents});
  expect(casebookPayload(readCasebook('code_order',{...question,...data})!)).toEqual(data);
  expect(toggleIndent(split).blocks.map(b=>b.code)).toEqual(blocks.map(b=>b.code));
});

it("教师试答从零级开始，调整试答不改变参考缩进",async()=>{
  const user=await start({...question,structure:{...order,can_indent:true,blocks:[{id:'a',code:'if nums:'},{id:'b',code:'return 1'},{id:'c',code:'return 0'}]},
    answer:{reference_order:['a','b','c'],reference_indents:{a:0,b:1,c:0}}});
  const inc=screen.getByRole('button',{name:'增加试答块 2缩进'});
  expect(inc).toHaveAttribute('title',expect.stringContaining('0 级'));
  await user.click(inc);
  await user.click(inc);
  expect(inc).toBeDisabled();
  expect(screen.getByRole('button',{name:'增加参考块 2缩进'})).toHaveAttribute('title',expect.stringContaining('1 级'));
  await user.click(screen.getByText('重置试答'));
  expect(inc).toHaveAttribute('title',expect.stringContaining('0 级'));
});

it("完整模块不附参数名，标准输入输出原样保留空字符串、缩进和多行文本", () => {
  const body = readCasebook("code_order", question)!;
  if (body.kind !== "code_order") throw new Error();
  const module = casebookPayload({ ...body, mode: "module" }, { forRun: true });
  expect(module.structure).toMatchObject({ layout: "module", runner: "solve" });
  expect(module.structure).not.toHaveProperty("parameter");
  const script: OrderStructureV2 = {
    version: 2, layout: "module", runner: "stdio", input: { type: "stdin" },
    blocks: [{ id: "y", code: "    print(x)" }, { id: "x", code: "x = input()\nif x:" }],
    tests: [{ id: "p", input: "", expected: "" }, { id: "q", input: " 两行\n文字 ", expected: " 两行\n" }],
  };
  const saved = casebookPayload(readCasebook("code_order", { ...question, structure: script, answer: { reference_order: ["x", "y"] } })!);
  expect(saved.structure).toEqual(script);
  expect(saved.structure).not.toHaveProperty("parameter");
  expect(trialReport(script, { order: ["x", "y"], version: 2, revision: 1, results: [
    { id: "p", status: "ok", actual: "" }, { id: "q", status: "ok", actual: " 两行 \r\n" },
  ] }).success).toBe(true);
});

it("没有答案的草稿保留空答案，题面仍须包含所有程序与合法用例", () => {
  for (const [kind, q] of [["code_order", question], ["code_compare", compareQuestion]] as const) {
    const draft = readCasebook(kind, { ...q, answer: null })!;
    expect(casebookPayload(draft, { allowEmptyAnswer: true })).toEqual({ structure: q.structure, answer: null });
    if (draft.kind === "code_order") {
      expect(() => casebookPayload({ ...draft, tests: [] }, { allowEmptyAnswer: true })).toThrow("公开用例");
      const blocks = draft.blocks.map(block => ({ ...block, code: " " }));
      expect(() => casebookPayload({ ...draft, blocks }, { allowEmptyAnswer: true })).toThrow("代码块");
    }
  }
});

it("学情作答记录使用当次判定并保留空值、布尔值、参考答案与学生排法", () => {
  const { rerender } = render(<CaseSubmission receipt={{
    version: 2, revision: 1, program: "A", results: [{ id: "t1", A: null, B: null }, { id: "t2", A: 0, B: 0 }],
    probe: { input: [3, 7], A: false, B: 0 },
  }} feedback={{ cases: [{ id: "t1", input: [], expected: null }, { id: "t2", input: [0], expected: 0 }].map(test => ({ ...test, status: "accepted" })), program_correct: false, probe_valid: true }}/>);
  expect(screen.getByText(/选择程序 A.*选项错误.*反例有效/)).toBeVisible();
  const table = within(screen.getByRole("table", { name: "提交时的运行结果" }));
  expect(table.getAllByText("None")).toHaveLength(3);
  expect(table.getByText("False")).toBeVisible();
  rerender(<CaseSubmission receipt={{ version: 2, revision: 1, order: ["b", "a", "c"], compile_error: "SyntaxError" }}
    feedback={{ order_numbers: [1, 2, 3], correct_answer: "def solve(nums):\n    return sum(nums)" }}/>);
  expect(screen.getByText("学生排法 1 → 2 → 3")).toBeVisible();
  expect(screen.getByText(/无法编译.*SyntaxError/)).toBeVisible();
  expect(screen.getByText("一种参考解")).toBeVisible();
  expect(screen.queryByRole("table")).toBeNull();
});

it("排序试答接受未移动的另一正确排法，按测试 ID 展示回执，改动后作废旧验题结果", async () => {
  const run = vi.spyOn(runner, "runStructuredTests").mockResolvedValue({
    version: 2, revision: 1, order: ["b", "a", "c"],
    results: [{ id: "t2", status: "ok", actual: 1 }, { id: "t1", status: "ok", actual: 2 }],
  });
  const put = vi.spyOn(api, "put").mockResolvedValue({});
  const user = await start(question);
  expect(screen.getByLabelText("代码块 1")).toHaveValue("total = sum(nums)");
  expect(screen.queryByLabelText("其他正确顺序")).toBeNull();
  expect(run).not.toHaveBeenCalled();
  await user.click(screen.getByText("运行试答"));
  expect(run).toHaveBeenCalledWith(order, 1, { order: ["b", "a", "c"] }, expect.any(AbortSignal), expect.any(Function));
  expect(await screen.findByText(/试答通过/)).toBeVisible();
  expect(screen.getByRole("table", { name: "试答结果" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("公开用例 2 预期"), { target: { value: "False" } });
  expect(screen.queryByText(/验题通过/)).toBeNull();
  expect(screen.queryByText(/试答通过/)).toBeNull();
  await user.click(screen.getByText("保存题目"));
  expect(put.mock.calls[0][1]).toMatchObject({ structure: { tests: [order.tests[0], { id: "t2", input: [0], expected: false }] } });
  expect((put.mock.calls[0][1] as Question).answer).toEqual({ reference_order: ["a", "b", "c"] });
});

it("辨析试答不预填私有反例，选对且有效才通过，试答不修改草稿或写入验题回执", async () => {
  const run = vi.spyOn(runner, "runStructuredTests").mockResolvedValue({
    version: 2, revision: 1, program: "A",
    probe: { input: [3, 7], A: 3, B: 7 },
  });
  const put = vi.spyOn(api, "put").mockResolvedValue({});
  const post = vi.spyOn(api, "post").mockResolvedValue({});
  const user = await start(compareQuestion);
  expect(screen.getByLabelText("试答反例输入")).toHaveValue("");
  expect(screen.getByLabelText("参考反例输入")).toHaveValue("[2, 5]");
  await user.click(screen.getByLabelText("试答选择程序 A"));
  fireEvent.change(screen.getByLabelText("试答反例输入"), { target: { value: "[3,7]" } });
  await user.click(screen.getByText("运行试答"));
  expect(await screen.findByText(/试答未通过.*选项错误.*反例有效/)).toBeVisible();
  expect(run).toHaveBeenCalledWith(compare, 1, { program: "A", input: [3, 7] }, expect.any(AbortSignal), expect.any(Function));
  await user.click(screen.getByText("通过审核"));
  expect(post).not.toHaveBeenCalled();
  expect(put).toHaveBeenCalledWith("/teacher/courses/1/questions/q", { status: "ready", expected_status: "draft" }, expect.any(AbortSignal));
});

it("旧辨析题升级时只迁移私有反例，另存会保留原题及其历史", async () => {
  const put = vi.spyOn(api, "put").mockResolvedValue({});
  const post = vi.spyOn(api, "post").mockResolvedValue({});
  const user = await start({
    ...compareQuestion, structure: { input: compare.input, programs: compare.programs },
    answer: { program: "B", example: { input: [2, 5], A: 2, B: 5 } },
  });
  expect(screen.getByLabelText("示例输入")).toHaveValue("[2, 5]");
  await user.click(screen.getByText("升级辨析题"));
  expect(screen.getByLabelText("参考反例输入")).toHaveValue("[2, 5]");
  expect(screen.queryByLabelText("公开用例 1 输入")).toBeNull();
  await user.click(screen.getByText("另存为新题"));
  expect(put).not.toHaveBeenCalled();
  const data = post.mock.calls[0][1] as Question;
  expect(data.id).not.toBe("q");
  expect(data.structure).toMatchObject(compare);
  expect(data.structure).not.toHaveProperty("tests");
  expect(data.answer).toEqual({ program: "B", example: { input: [2, 5] } });
});

it("旧排序题沿用备选顺序，主动升级后保留块 ID 和首组参考解", async () => {
  const user = await start({
    ...question, structure: { blocks }, answer: { orders: [["a", "b", "c"], ["a", "c", "b"]] },
  });
  expect(screen.getByLabelText("其他正确顺序")).toHaveValue("1 3 2");
  await user.click(screen.getByText("升级为多用例题"));
  expect(screen.getByLabelText("代码块 1")).toHaveValue("total = sum(nums)");
  expect(screen.getByLabelText("运行方式")).toHaveTextContent("标准输入输出");
  expect(screen.queryByLabelText("其他正确顺序")).toBeNull();
});

it("验题失败保留输入，停止后丢弃迟到的结果", async () => {
  const post = vi.spyOn(api, "post").mockRejectedValueOnce(new Error("公开用例 2 预期不一致"))
    .mockImplementationOnce(() => new Promise(() => {}));
  const user = await start({ ...question, answer: { reference_order: ["a", "b", "c"] } });
  await user.click(screen.getByText("一键验证全部用例"));
  expect(await screen.findByText("公开用例 2 预期不一致")).toBeVisible();
  expect(screen.getByLabelText("公开用例 1 输入")).toHaveValue("[-4, 1]");
  await user.click(screen.getByText("一键验证全部用例"));
  expect(screen.getByText("保存题目")).toBeDisabled();
  await user.click(screen.getByText("停止运行"));
  expect(post.mock.calls[1][2]?.aborted).toBe(true);
  expect(screen.queryByText(/验题通过/)).toBeNull();
  expect(screen.getByText("保存题目")).toBeEnabled();
});

it("预览按授权显示参考解，批量审批只向服务端提交题号，单题失败可保留原因", async () => {
  const { rerender } = render(<StructuredPreview question={compareQuestion} showAnswer={false}/>);
  expect(screen.queryByRole("table", { name: "公开用例" })).toBeNull();
  expect(screen.queryByText(/教师验例/)).toBeNull();
  expect(screen.queryByText("[2, 5]")).toBeNull();
  rerender(<StructuredPreview question={compareQuestion} showAnswer/>);
  expect(screen.getByText("[2, 5]")).toBeVisible();
  rerender(<StructuredPreview question={question} showAnswer/>);
  expect(screen.getByText(/一种参考解/)).toHaveTextContent("2 → 1 → 3");
  const post = vi.spyOn(api, "post").mockResolvedValue({
    approved_ids: ["q"], errors: [{ id: "bad", detail: "公开用例 1 的结果不同" }],
  });
  const result = await approveDrafts(1, [question, { ...compareQuestion, id: "bad" }]);
  expect(result.failed[0].message).toBe("公开用例 1 的结果不同");
  expect(post).toHaveBeenCalledExactlyOnceWith("/teacher/courses/1/questions/batch-approve",
    { question_ids: ["q", "bad"], expected_status: "draft" }, expect.any(AbortSignal));
});

it("编辑已给代码时保留输入变量和空前置代码", () => {
  for (const [kind, q, setup] of [["code_order", question, "result = nums[:]"], ["code_compare", compareQuestion, ""]] as const) {
    const structure = { ...q.structure!, parameter: "nums", setup };
    const draft = readCasebook(kind, { ...q, structure })!;
    expect(casebookPayload(draft).structure).toEqual(structure);
    draft.parameter = "result";
    expect(() => casebookPayload(draft)).toThrow("变量名");
  }
});

it("输入构造题保存标准程序和私有输入，试答可用另一组输入", () => {
  const base = readCasebook("code_input");
  if (!base || base.kind !== "code_input") throw new Error("缺少输入构造配置");
  const draft = {...base, mode: "bug" as const, code: "result = x > 60", reference: "result = x >= 60",
    domain: {...base.domain, min: "0", max: "100"}, witness: "60"};
  const payload = casebookPayload(draft);
  expect(payload.answer).toEqual({witness: 60});
  expect(payload.structure).not.toHaveProperty("witness");
  expect(trialReport(payload.structure, {version: 2, revision: 1, input: 60, observation: {actual: false, reference: true}}).success).toBe(true);
  expect(trialReport(payload.structure, {version: 2, revision: 1, input: 70, observation: {actual: true, reference: true}}).success).toBe(false);
  expect(() => casebookPayload({...draft, witness: ""})).toThrow("参考输入");
  const question = {kind: "code_input", ...payload} as Question;
  const saved = readCasebook("code_input", question);
  expect(saved).toMatchObject({mode: "bug", reference: "result = x >= 60", witness: "60"});
  const view = render(<StructuredPreview question={question} showAnswer={false}/>);
  expect(screen.queryByText(/参考输入/)).not.toBeInTheDocument();
  expect(screen.queryByText("标准程序")).not.toBeInTheDocument();
  view.rerender(<StructuredPreview question={question} showAnswer/>);
  expect(screen.getByText("标准程序")).toBeInTheDocument();
  expect(screen.getByText(/参考输入/)).toBeInTheDocument();
});

it.each(["target", "exception", "bug"] as const)("输入构造题 %s 只要求一组参考输入", mode => {
  const base = readCasebook("code_input");
  if (!base || base.kind !== "code_input") throw new Error("缺少输入构造配置");
  const draft = {...base, mode, witness: "0", code: "result = x", reference: "result = x + 1", target: "0"};
  render(<InputGoalFields draft={draft} change={vi.fn()}/>);
  expect(screen.getByLabelText("参考输入")).toHaveValue("0");
  expect(screen.queryByText(/对照输入/)).toBeNull();
  expect(casebookPayload(draft).answer).toEqual({witness: 0});
  expect(casebookPayload({...draft, witness: ""}, {allowEmptyAnswer: true}).answer).toBeNull();
});
