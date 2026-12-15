import { expect, it } from "vitest";
import { comparisonDraft, comparisonPayload } from "../src/features/questions/code-compare";
import { orderDraft, orderPayload, shuffleOrder } from "../src/features/questions/code-order";
import type { Question } from "../src/lib/types";

it("preserves block ids, indentation, preview order and alternative solutions across edits", () => {
  const q = {
    structure: { blocks: [{ id: "z", code: "    print(n)" }, { id: "a", code: "m = 1" }, { id: "c", code: "n = 2" }, { id: "f", code: "if m:" }] },
    answer: { orders: [["c", "a", "f", "z"], ["a", "c", "f", "z"]] },
  };
  const draft = orderDraft(q as Question);
  expect(draft.alternatives).toBe("2 1 3 4");
  expect(orderPayload(draft)).toEqual(q);
  expect(() => orderPayload({ ...draft, alternatives: "1 1 3 4" })).toThrow("不能重复");
  expect(() => orderPayload({ ...draft, alternatives: "1 2 3 4" })).toThrow("不能重复");
});

it("serializes the public domain separately from the private specification", () => {
  const programs = { A: "def solve(x):\n    return x > 0", B: "def solve(x):\n    return x >= 0" };
  const draft = { ...comparisonDraft(), ...programs, min: "-1", max: "0", program: "B" as const, example: "0" };
  const payload = comparisonPayload(draft);
  expect(payload.structure).toEqual({ input: { type: "integer", min: -1, max: 0 }, programs });
  expect(payload.answer).toEqual({ program: "B", example: { input: 0 } });
  const verified = { A: false, B: true };
  expect(comparisonDraft(comparisonPayload({ ...draft, verified }) as Question)).toEqual({ ...draft, verified });
  expect(() => comparisonPayload({ ...draft, max: "10001" })).toThrow("10000");
  expect(() => comparisonPayload({ ...draft, verified: { A: true, B: true } })).toThrow("不能区分");
  expect(comparisonPayload({ ...draft, type: "integer_list", example: "[]" }).answer?.example).toEqual({ input: [] });
});

it("never shuffles a correct alternative to the front, even if only one choice remains", () => {
  const blocked = ["abc", "acb", "bac", "bca", "cab"].map(s => s.split(""));
  expect(shuffleOrder(["a", "b", "c"], blocked)).toEqual(["c", "b", "a"]);
  expect(() => shuffleOrder(["a", "b"], [["a", "b"], ["b", "a"]])).toThrow("所有排列");
});
