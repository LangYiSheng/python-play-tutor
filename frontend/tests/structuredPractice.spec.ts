import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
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
    structure: { programs: { A: "x >= 0", B: "x > 0" }, min: -2, max: 2 },
  };
  for (const input of [-2, 0, 2, -3, 3, 1.1, null]) {
    const draft = restoreDraft(question, { program: "A", input });
    expect(questionType(question.kind).complete(draft, question)).toBe(input === -2 || input === 0 || input === 2);
  }
  const partial = restoreDraft(question, { program: null, input: 0 });
  expect(questionType(question.kind).complete(partial, question)).toBe(false);
  expect(partial.answer).toEqual({ program: null, input: 0 });
});
