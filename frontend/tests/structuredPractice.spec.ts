import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import { parseProbe, differentOutputs, restoreComparison, completeComparison, comparisonSelection } from "../../shared/structuredQuestions";
import { questionType, restoreDraft, submissionAnswer } from "../../shared/questions";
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
