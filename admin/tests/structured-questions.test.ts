import { expect, it } from "vitest";
import { orderDraft, orderPayload } from "../src/features/questions/code-order";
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
});
