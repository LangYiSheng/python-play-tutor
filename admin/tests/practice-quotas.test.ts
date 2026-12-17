import { expect, it } from "vitest";
import { fixedPracticeQuotas, restoredFixedTarget } from "@/features/activities/practice-quotas";

it("retains explicit shortages and spends automatic places on available kinds", () => {
  const quotas = fixedPracticeQuotas({ total: 10, by_kind: { code_compare: 1, code_order: 2 }, preset: "inventory" }, { single_choice: 12 });
  expect(quotas).toMatchObject({ single_choice: 7, code_order: 2, code_compare: 1 });
  expect(Object.values(quotas).reduce((a, b) => a + b, 0)).toBe(10);
});

it("allows minima alone and never treats the input as mutable state", () => {
  const target = { total: 0, by_kind: { code_order: 2, code_compare: 3 } };
  expect(fixedPracticeQuotas(target, { boolean: 10 })).toMatchObject({ ...target.by_kind, boolean: 0 });
  expect(target.by_kind).toEqual({ code_order: 2, code_compare: 3 });
});

it("plans all places even for an empty bank", () => {
  const quotas = fixedPracticeQuotas({ total: 10, by_kind: {}, preset: "inventory" }, {});
  expect(Object.values(quotas).reduce((a, b) => a + b, 0)).toBe(10);
  expect(quotas.code_order).toBeGreaterThan(0);
  expect(quotas.code_compare).toBeGreaterThan(0);
  expect(quotas.code_input).toBeGreaterThan(0);
});

it("默认预设不随库存改成两种代码题，也不会因没有题而改变", () => {
  const target = { total: 10, by_kind: {} };
  const expected = { single_choice: 4, multiple_choice: 2, boolean: 2, fill: 2, code_order: 0, code_compare: 0, code_input: 0 };
  expect(fixedPracticeQuotas(target, { code_order: 9, code_compare: 9 })).toEqual(expected);
  expect(fixedPracticeQuotas(target, {})).toEqual(expected);
  expect(fixedPracticeQuotas(target, { multiple_choice: 10 })).toEqual(expected);
});

it("旧固定工作稿优先恢复原题库分配或明确数量，新预设可跨次编辑", () => {
  const previous = { single_choice: 4, multiple_choice: 2, boolean: 2, fill: 2 };
  const original = restoredFixedTarget({ total: 10, by_kind: {} }, previous);
  expect(original.preset).toBe("inventory");
  expect(fixedPracticeQuotas(original, { code_order: 6, code_compare: 6 })).toMatchObject({ code_order: 5, code_compare: 5 });
  expect(restoredFixedTarget(undefined, previous)).toMatchObject({ total: 10, by_kind: previous });
  const saved = { total: 8, by_kind: { code_order: 1 }, preset: "choice_mix" } as const;
  expect(restoredFixedTarget(saved, previous)).toEqual(saved);
});

it("三种常用配比、代码理解配比与小题单都按题量精确分配", () => {
  for (const [preset, expected] of [
    ["balanced", [4, 2, 2, 2, 0, 0, 0]],
    ["choice_mix", [6, 2, 2, 0, 0, 0, 0]],
    ["single_tf", [8, 0, 2, 0, 0, 0, 0]],
    ["code", [0, 0, 0, 0, 5, 5, 0]],
  ] as const) {
    let previous = [0, 0, 0, 0, 0, 0, 0];
    for (let total = 1; total <= 10; total++) {
      const counts = Object.values(fixedPracticeQuotas({ total, by_kind: {}, preset }, {}));
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(total);
      expect(counts.every((n, i) => n >= previous[i])).toBe(true);
      previous = counts;
    }
    expect(previous).toEqual(expected);
  }
  expect(fixedPracticeQuotas({ total: 7, by_kind: {}, preset: "code" }, {})).toMatchObject({ code_order: 4, code_compare: 3 });
  expect(fixedPracticeQuotas({ total: 7, by_kind: { fill: 3 }, preset: "code" }, {}))
    .toMatchObject({ fill: 3, code_order: 2, code_compare: 2 });
});
