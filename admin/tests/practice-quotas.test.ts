import { expect, it } from "vitest";
import { fixedPracticeQuotas } from "@/features/activities/practice-quotas";
import { practiceBatches } from "@/features/assessments/assessment-fill";
import { PRACTICE_PRESETS } from "@/features/assessments/studio-v2-shared";
import { SLOT_TO_OBJECTIVE_API } from "@/features/assessments/wizard-v2-shared-ui";

it("固定题单与按知识点补题使用相同的权重和取整方式", () => {
  for (const [preset, expected] of [
    ["choice_mix", [3,1,1,0,0,0,0]],
    ["balanced", [2,1,1,1,0,0,0]],
    ["program", [2,0,1,0,1,1,2]],
  ] as const) {
    const cycle = expected.reduce<number>((sum, n) => sum + n, 0);
    expect(Object.values(fixedPracticeQuotas({total: cycle, preset}))).toEqual(expected);
    for (const total of [1,3,5,7,10,14,21,80,500]) {
      const counts = fixedPracticeQuotas({total, preset});
      expect(Object.values(counts).reduce((sum, n) => sum + n, 0)).toBe(total);
      const plan = practiceBatches([{id: 1, count: total}], PRACTICE_PRESETS[preset].ratios);
      for (const [kind,n] of Object.entries(counts)) expect(plan.totals[SLOT_TO_OBJECTIVE_API[kind]] ?? 0).toBe(n);
    }
  }
});

it("自定义仅出输入构造题", () => {
  expect(fixedPracticeQuotas({total:9, preset:"custom",
    custom:{single:0, multiple:0, true_false:0, fill_blank:0, code_input:100}}).code_input).toBe(9);
});
