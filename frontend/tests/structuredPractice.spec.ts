import { mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import {
  inspectProbe, parseProbe, differentOutputs, restoreComparison, completeComparison, comparisonSelection, isReturnValue,
  isStructuredReceipt, orderSource, displayOrderSolution, type ComparisonStructureV2, type OrderStructureV2,
} from "../../shared/structuredQuestions";
import { executeTests } from "../../shared/structuredRuns";
import { questionType, restoreDraft, submissionAnswer } from "../../shared/questions";
import StructuredCases from "../src/features/practice/StructuredCases.vue";
import CodeInputAnswer from "../src/features/practice/questions/CodeInputAnswer.vue";
import CodeCompareAnswer from "../src/features/practice/questions/CodeCompareAnswer.vue";
import CodeOrderAnswer from "../src/features/practice/questions/CodeOrderAnswer.vue";
import type { Question } from "../src/shared/types";

const orderQuestion: Question = {
  kind: "code_order", title: "排出顺序", id: "blocks", prompt: "先初始化", options: [], samples: [],
  structure: { blocks: [{ id: "t", code: "print(x)" }, { id: "p", code: "x = 1" }] },
};

it("requires a complete permutation different from the initial view, even after restoring", () => {
  const policy = questionType(orderQuestion.kind);
  for (const order of [["p"], ["p", "p"], ["t", "p"], ["x", "t"]]) {
    expect(policy.complete(restoreDraft(orderQuestion, { order }), orderQuestion)).toBe(false);
  }
  const draft = restoreDraft(orderQuestion, { order: ["p", "t"] });
  expect(policy.complete(draft, orderQuestion)).toBe(true);
  expect(submissionAnswer(orderQuestion, draft)).toEqual({ answer: { order: ["p", "t"] } });
});

it("moves blocks with the keyboard buttons and locks all movement after hand-in", async () => {
  const wrapper = mount(CodeOrderAnswer, { props: { question: orderQuestion, disabled: false, answer: null, headingId: "title" } });
  await wrapper.get('[aria-label="下移第 1 个代码块"]').trigger("click");
  expect(wrapper.emitted("update:answer")?.[0]).toEqual([{ order: ["p", "t"] }]);
  await wrapper.setProps({ disabled: true, answer: { order: ["p", "t"] } });
  expect(wrapper.findAll("code").map(el => el.text())).toEqual(["x = 1", "print(x)"]);
  expect(wrapper.find("button").exists()).toBe(false);
  expect(wrapper.get("li").attributes("draggable")).toBe("false");
});

it("keeps zero, negative values and partial comparisons in restored drafts", () => {
  const question = {
    ...orderQuestion, kind: "code_compare" as const,
    structure: { programs: { A: "def solve(x):\n    return x >= 0", B: "def solve(x):\n    return x > 0" }, input: { type: "integer" as const, min: -2, max: 2 } },
  };
  for (const input of [-2, 0, 2, -3, 3, 1.1, null]) {
    const draft = restoreDraft(question, { program: "A", input });
    expect(questionType(question.kind).complete(draft, question)).toBe(input === -2 || input === 0 || input === 2);
  }
  const partial = restoreDraft(question, { program: null, input: 0 });
  expect(questionType(question.kind).complete(partial, question)).toBe(false);
  expect(partial.answer).toEqual({ program: null, input: 0 });
});

it("parses typed data without evaluating student code or losing empty values", () => {
  expect(parseProbe('""', { type: "string" })).toBe("");
  expect(parseProbe('" 零😊 "', { type: "string", max_length: 4 })).toBe(" 零😊 ");
  expect(parseProbe('"\\u0000"', { type: "string" })).toBeNull();
  expect(parseProbe('[1, "2"]', { type: "integer_list" })).toBeNull();
  expect(parseProbe("[]", { type: "integer_list" })).toEqual([]);
  expect(parseProbe("[]", { type: "integer_list", min_length: 1 })).toBeNull();
  expect(parseProbe("(1，-2)", { type: "integer_pair" })).toEqual([1, -2]);
  expect(parseProbe("[1]", { type: "integer_pair" })).toBeNull();
  expect(parseProbe("sum([1,2])", { type: "integer" })).toBeNull();
  expect(parseProbe("1e3", { type: "integer" })).toBeNull();
  expect(differentOutputs({ A: [false], B: [0] })).toBe(true);
  const incomplete = { input: null, text: "[1,", program: "B" };
  expect(restoreComparison(incomplete)).toEqual(incomplete);
  expect(completeComparison({ programs: { A: "", B: "" }, input: { type: "integer_list" } }, incomplete)).toBe(false);
  const saved = { program: "A", input: [], A: null, B: [false, ""] };
  expect(restoreComparison(saved)).toEqual(saved);
  expect(comparisonSelection(saved)).toEqual({ program: "A", input: [] });
});

const order: OrderStructureV2 = {
  version: 2, runner: "solve", input: { type: "integer" }, layout: "body", parameter: "x",
  blocks: [{ id: "a", code: "if x:\r\n    return x" }, { id: "b", code: "return 0" }],
  tests: [{ id: "pos", input: 1, expected: 1 }, { id: "zero", input: 0, expected: 0 }],
};

it("accepts the initial order only on v2, indents blocks once and rejects unknown versions", () => {
  const question = { ...orderQuestion, structure: order };
  const policy = questionType("code_order");
  const untouched = restoreDraft(question, null);
  expect(untouched.answer).toBeNull();
  expect(policy.complete(untouched, question)).toBe(true);
  expect(policy.complete(restoreDraft(question, { order: ["a", "a"] }), question)).toBe(false);
  expect(orderSource(order, ["a", "b"])).toBe("def solve(x):\n    if x:\n        return x\n    return 0");
  const unsupported = { ...question, structure: { ...order, version: 3 } } as unknown as Question;
  expect(policy.complete(restoreDraft(unsupported, { order: ["b", "a"] }), unsupported)).toBe(false);
  expect(isReturnValue(["x".repeat(1000), "🐍".repeat(1000)])).toBe(false);
  expect(isReturnValue([null, false, 0, ""])).toBe(true);
  expect(isReturnValue([["nested"]])).toBe(false);
});

it("preserves complete typed receipts on reload, while sending only the learner's selection to the assistant", () => {
  const receipt = {
    version: 2, revision: 4, program: "A", probe: { input: [], A: false, B: 0 },
    results: [{ id: "a", A: null, B: null }, { id: "b", A: "", B: "" }],
  };
  expect(isStructuredReceipt(receipt)).toBe(true);
  expect(isStructuredReceipt({ ...receipt, results: [receipt.results[0], receipt.results[0]] })).toBe(false);
  const comparison = questionType("code_compare");
  expect(comparison.restore(receipt)).toEqual(receipt);
  expect(comparison.serialize(comparison.restore(receipt))).toEqual({ program: "A", input: [] });
  const syntax = { version: 2, revision: 2, order: ["b", "a"], compile_error: "IndentationError" };
  const sorting = questionType("code_order");
  expect(sorting.restore(syntax)).toEqual(syntax);
  expect(sorting.serialize(sorting.restore(syntax))).toEqual({ order: ["b", "a"] });
  expect(isStructuredReceipt({ ...syntax, results: [] })).toBe(false);
});

it("reconstructs nested statements for the worker and keeps the exact layout on errors and draft restore", async () => {
  const body: OrderStructureV2 = { ...order, runner:'solve', layout:'body', parameter:'x', input:{type:'integer'}, can_indent:true, setup:'result = 0',
    blocks:[{id:'b',code:'result = x'},{id:'a',code:'if x:'}] };
  const layout = {order:['a','b'],indents:{a:0,b:1}};
  const run = vi.fn().mockResolvedValue([{stdout:'{"status":"ok","actual":1}'}]);
  const receipt = await executeTests(run,body,3,layout,new AbortController().signal);
  expect(run.mock.calls[0]![0][0].code).toBe('def solve(x):\n    result = 0\n    if x:\n        result = x\n    return result');
  const policy = questionType('code_order');
  expect(policy.serialize(policy.restore(receipt))).toEqual(layout);
  expect(policy.restore({...layout,indents:{a:0,b:3}})).toBeNull();
  expect(() => orderSource(body,layout.order)).toThrow();
  run.mockResolvedValue([{stdout:'{"status":"compile_error","error_type":"IndentationError"}'}]);
  const invalid = {...layout,indents:{a:0,b:0}};
  const error = await executeTests(run,body,3,invalid,new AbortController().signal);
  expect(policy.restore(error)).toEqual({...invalid,version:2,revision:3,compile_error:'IndentationError'});
});

it("rejects missing or duplicate cases before execution and does not score an exception in a candidate", async () => {
  const signal = new AbortController().signal;
  const schedule = vi.fn();
  for (const tests of [[], [order.tests[0]!, order.tests[0]!]]) {
    await expect(executeTests(schedule, { ...order, tests }, 1, { order: ["a", "b"] }, signal)).rejects.toThrow("测试用例");
  }
  expect(schedule).not.toHaveBeenCalled();
  const compare: ComparisonStructureV2 = {
    version: 2, runner: "solve", programs: { A: "A", B: "B" }, input: order.input,
  };
  schedule.mockResolvedValueOnce([
    { stdout: '{"status":"ok","actual":0}' },
    { stdout: '{"status":"runtime_error","error_type":"ValueError"}' },
  ]);
  await expect(executeTests(schedule, compare, 1, { program: "A", input: 2 }, signal))
    .rejects.toThrow("程序 B 运行失败（ValueError）");
  expect(schedule).toHaveBeenCalledOnce();
});

it("runs only the learner's input once per side and restores a probe-only comparison receipt", async () => {
  const schedule = vi.fn().mockResolvedValue([
    { stdout: '{"status":"ok","actual":false}' },
    { stdout: '{"status":"ok","actual":0}' },
  ]);
  const structure: ComparisonStructureV2 = {
    version: 2, runner: "solve", programs: { A: "A", B: "B" }, input: { type: "integer" },
  };
  const receipt = await executeTests(schedule, structure, 1, { program: "B", input: 0 }, new AbortController().signal);
  expect(schedule).toHaveBeenCalledOnce();
  expect(schedule.mock.calls[0]![0]).toMatchObject([{ side: "A", input: "0" }, { side: "B", input: "0" }]);
  expect(receipt).toEqual({ version: 2, revision: 1, program: "B", probe: { input: 0, A: false, B: 0 } });
  expect(isStructuredReceipt(receipt)).toBe(true);
  expect(questionType("code_compare").restore(receipt)).toEqual(receipt);
});

it("runs only the displayed statements with the given setup and reads result", async () => {
  const body: OrderStructureV2 = {
    version: 2, layout: "body", runner: "solve", parameter: "nums", setup: "result = nums[:]",
    blocks: [{ id: "a", code: "result.pop()" }, { id: "b", code: "result.sort()" }],
    input: { type: "integer_list" }, tests: [],
  };
  expect(orderSource(body, ["a", "b"])).toBe("def solve(nums):\n    result = nums[:]\n    result.pop()\n    result.sort()\n    return result");
  const wrapper = mount(CodeOrderAnswer, { props: {
    question: { ...orderQuestion, structure: body }, disabled: false, answer: null, headingId: "test",
  } });
  expect(wrapper.get(".order-fixed .position").text()).toBe("0");
  expect(wrapper.get(".order-fixed").find("button").exists()).toBe(false);
  expect(wrapper.findAll(".order-stack li")).toHaveLength(2);
  const source = orderSource(body, ["a", "b"]);
  const visible = "result = nums[:]\nresult.pop()\nresult.sort()";
  expect(displayOrderSolution(body, source)).toBe(visible);
  expect(displayOrderSolution(body, visible)).toBe(visible);
  expect(displayOrderSolution({ ...body, setup: undefined }, source)).toBe(source);
  expect(wrapper.text()).toContain("result = nums[:]");
  expect(wrapper.text()).not.toContain("def solve");
  const pair: ComparisonStructureV2 = {
    version: 2, runner: "solve", parameter: "x", setup: "",
    programs: { A: "result = x", B: "result = -x" }, input: { type: "integer" },
  };
  await executeTests(async requests => {
    expect(requests.map(r => r.code)).toEqual(["def solve(x):\n    result = x\n    return result",
      "def solve(x):\n    result = -x\n    return result"]);
    return [2, -2].map(actual => ({ stdout: JSON.stringify({ status: "ok", actual }), stderr: "" }));
  }, pair, 1, { program: "A", input: 2 }, new AbortController().signal);
});

it("shows only the first example before submission and all results afterwards", async () => {
  const structure: OrderStructureV2 = {
    version: 2, layout: "body", runner: "solve", parameter: "x", setup: "result = x",
    blocks: [{ id: "a", code: "result += 2" }, { id: "b", code: "result *= 2" }],
    input: { type: "integer" }, tests: [{ id: "a", input: 1, expected: 6 }, { id: "b", input: 23, expected: 50 }],
  };
  const view = mount(StructuredCases, { props: { structure } });
  expect(view.text()).toContain("x = 1 → result = 6");
  expect(view.text()).not.toContain("23");
  expect(view.find("details").exists()).toBe(false);
  await view.setProps({ feedback: { cases: structure.tests.map(row => ({
    ...row, actual: row.expected, status: "accepted" as const,
  })) } });
  expect(view.findAll("tbody tr")).toHaveLength(2);
});

it("shows setup exactly once within each program and prompts beside the input", () => {
  const structure: ComparisonStructureV2 = {
    version: 2, runner: "solve", input: { type: "integer" }, parameter: "x", setup: "n = x\nresult = 0",
    programs: { A: "result += n", B: "result -= n" },
  };
  const view = mount(CodeCompareAnswer, { props: {
    question: { ...orderQuestion, kind: "code_compare", structure }, answer: null, disabled: false, headingId: "test",
  } });
  expect(view.findAll("pre").map(el => el.text())).toEqual(["n = x\nresult = 0\nresult += n", "n = x\nresult = 0\nresult -= n"]);
  expect(view.get(".counterexample").element.previousElementSibling?.textContent).toContain("不同的结果");
});

const construct = {
  version: 2, runner: "solve", parameter: "nums", setup: "", input: { type: "integer_list" },
  code: "result = nums[0]", goal: { type: "exception", error_type: "IndexError" },
} as const;
const inputQuestion: Question = { ...orderQuestion, kind: "code_input", structure: construct };
it("keeps partial input, runs only the fixed program, and can restore the receipt", async () => {
  const view = mount(CodeInputAnswer, { props: { question: inputQuestion, headingId: "item", answer: null, disabled: false } });
  expect(view.text()).toContain("IndexError");
  await view.get("input").setValue("[]");
  expect(view.emitted("update:answer")?.[0]?.[0]).toEqual({text: "[]", input: []});
  const policy = questionType("code_input");
  expect(policy.complete(restoreDraft(inputQuestion, {input: [], text: "["}), inputQuestion)).toBe(false);
  expect(policy.complete(restoreDraft(inputQuestion, {input: [], text: "[]"}), inputQuestion)).toBe(true);
  const schedule = vi.fn().mockResolvedValue([{stdout: '{"status":"runtime_error","error_type":"IndexError"}'}]);
  const saved = await executeTests(schedule, construct, 3, {input: []}, new AbortController().signal);
  expect(schedule.mock.calls[0]?.[0]).toHaveLength(1);
  expect(schedule.mock.calls[0]?.[0][0].input).toEqual("[]");
  expect(saved).toEqual({version: 2, revision: 3, input: [], observation: {error_type: "IndexError"}});
  expect(restoreDraft(inputQuestion, saved).answer).toEqual(saved);
  view.unmount();
});

it("accepts false and zero as results but never submits a failed run", async () => {
  const ready = new AbortController();
  const schedule = vi.fn().mockResolvedValue([{stdout: '{"status":"ok","actual":false}'}]);
  const receipt = await executeTests(schedule, construct, 1, {input: [0]}, ready.signal);
  expect(receipt).toMatchObject({observation: {actual: false}});
  ready.abort();
  await expect(executeTests(schedule, construct, 1, {input: [0]}, ready.signal)).rejects.toThrow();
  expect(schedule).toHaveBeenCalledTimes(1);
});

it("compares independent programs on the same input and discards a failed oracle", async () => {
  const spec = {...construct, setup: "nums.pop()", code: "result = len(nums)",
    goal: { type: "bug", reference: "result = len(nums)" }} as const;
  const signal = new AbortController().signal;
  const schedule = vi.fn().mockResolvedValue([
    { stdout: '{"status":"ok","actual":1}' }, { stdout: '{"status":"ok","actual":2}' },
  ]);
  const receipt = await executeTests(schedule, spec, 1, {input: [1,2]}, signal);
  expect(schedule.mock.calls[0]?.[0]).toMatchObject([
    {side: "A", input: "[1,2]", code: expect.stringContaining("nums.pop()")},
    {side: "B", input: "[1,2]", code: expect.not.stringContaining("nums.pop()")},
  ]);
  expect(receipt).toMatchObject({observation: {actual: 1, reference: 2}});
  expect(isStructuredReceipt(receipt)).toBe(true);
  expect(restoreDraft({...inputQuestion, structure: spec}, receipt).answer).toEqual(receipt);
  schedule.mockResolvedValue([{ stdout: '{"status":"ok","actual":0}' },
    {stdout: '{"status":"runtime_error","error_type":"IndexError"}'}]);
  await expect(executeTests(schedule, spec, 1, {input: [1]}, signal)).rejects.toThrow("标准程序");
});

it("shows one actionable message with an example inside the allowed range", async () => {
  const spec = {type: "string" as const, min_length: 3, max_length: 8};
  const question = { ...inputQuestion, structure: { ...construct, parameter: "s", input: spec } };
  const view = mount(CodeInputAnswer, {props:{question, headingId:"s", disabled:false, answer:{text:"baaa",input:null}}});
  expect(view.get('[role="alert"]').text()).toContain('字符串要用英文双引号括起来。例如 s = "python"');
  expect(view.get("input").attributes("aria-describedby")).toBe(view.get("small").attributes("id"));
  await view.setProps({answer:{text:'"aa"',input:null}});
  expect(view.get("small").text()).toContain("现在有 2 个字符，请填 3 至 8 个字符");
  await view.setProps({answer:{text:'"baaa"',input:"baaa"}});
  expect(view.find('[role="alert"]').exists()).toBe(false);
  expect(view.get("input").attributes("aria-invalid")).toBe("false");
  expect(inspectProbe('"abc',spec).error).toContain("末尾");
  expect(inspectProbe('s = "abc"',spec).error).toContain("等号右边");
  const list = {type:"integer_list" as const, min:1, max:5, min_length:2};
  expect(inspectProbe("[1,6]",list).error).toContain("第 2 项超出范围");
  expect(inspectProbe("[1,]",list).error).toContain("第 2 项为空");
  expect(inspectProbe("[1,2.5]",list).error).toContain("第 2 项应为整数");
  expect(inspectProbe("[1]",list).error).toContain("现在有 1 项");
  expect(inspectProbe("(1)",{type:"integer_pair"}).error).toContain("2 个整数");
  expect(inspectProbe("6",{type:"integer",max:5}).error).toContain("至 5");
  view.unmount();
});
