import { expect, it } from "vitest";
import { practiceResponse, type PublicQuestionDefinition } from "../../shared/questionDefinition";

const base = { schema_version: 1, revision: 12, content_revision: 5, origin: "manual", usage: "both", difficulty: "easy" } as const;
const slot = (d: PublicQuestionDefinition) => ({ kind: d.kind, definition: d });
const choices = [{ id: "c1", text: "青" }, { id: "c2", text: "松" }];

it("uses stable ids even after display order changes, rejects stale options", () => {
  const single = slot({ ...base, kind: "single_choice", body: { choices: [...choices].reverse() } });
  expect(practiceResponse(single, "青")).toEqual({ schema_version: 1, revision: 12, kind: single.kind, response: { choice_id: "c1" } });
  const multi = slot({ ...base, kind: "multiple_choice", body: { choices } });
  expect(practiceResponse(multi, ["松", "青"])).toMatchObject({ response: { choice_ids: ["c2", "c1"] } });
  expect(() => practiceResponse(single, "旧选项")).toThrow();
  expect(() => practiceResponse({ ...single, kind: "boolean" }, false)).toThrow();
});

it("keeps false and whitespace unmodified and can still submit old questions", () => {
  expect(practiceResponse(slot({ ...base, kind: "boolean", body: {} }), false)).toMatchObject({ response: { value: false } });
  const blank = slot({ ...base, kind: "fill", body: { blanks: [{id: "b1"}], normalization: "python_fill_v1" } });
  expect(practiceResponse(blank, " 0 ")).toMatchObject({ response: { blanks: { b1: " 0 " } } });
  expect(practiceResponse({ kind: "boolean" }, false)).toBe(false);
});

it("keeps the receipt revision distinct from the issued edition", () => {
  const receipt = { order: ["a", "b"], revision: 5, version: 2 as const, results: [{id:"t1", status:"ok" as const, actual:4}] };
  expect(practiceResponse(slot({ ...base, kind: "code_order", body: {} }), receipt)).toMatchObject({
    schema_version: 1, revision: 12, response: receipt,
  });
  const coding = slot({ ...base, kind: "python", body: {runner:"stdio",coding_type:"debug",starter_code:"",samples:[]} });
  expect(() => practiceResponse(coding, null)).toThrow();
});
