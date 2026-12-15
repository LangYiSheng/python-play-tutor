import { expect, it } from "vitest";
import { fixedPracticeQuotas } from "@/features/activities/practice-quotas";

it("retains explicit shortages and spends automatic places on available kinds", () => {
  const quotas = fixedPracticeQuotas({ total: 10, by_kind: { code_compare: 1, code_order: 2 } }, { single_choice: 12 });
  expect(quotas).toMatchObject({ single_choice: 7, code_order: 2, code_compare: 1 });
  expect(Object.values(quotas).reduce((a, b) => a + b, 0)).toBe(10);
});

it("allows minima alone and never treats the input as mutable state", () => {
  const target = { total: 0, by_kind: { code_order: 2, code_compare: 3 } };
  expect(fixedPracticeQuotas(target, { boolean: 10 })).toMatchObject({ ...target.by_kind, boolean: 0 });
  expect(target.by_kind).toEqual({ code_order: 2, code_compare: 3 });
});

it("plans all places even for an empty bank", () => {
  const quotas = fixedPracticeQuotas({ total: 10, by_kind: {} }, {});
  expect(Object.values(quotas).reduce((a, b) => a + b, 0)).toBe(10);
  expect(quotas.code_order).toBeGreaterThan(0);
  expect(quotas.code_compare).toBeGreaterThan(0);
});
