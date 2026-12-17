import { expect, it } from "vitest";
import { fixedPracticeQuotas } from "@/features/activities/practice-quotas";
import { drawPreview } from "@/features/assessments/practice-preview";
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

it("外部依赖知识点优先分配基础题，保留总比例与教师指定的题型", () => {
  const ratios = {single: 50, multiple: 0, true_false: 0, fill_blank: 0, code_input: 50};
  const list = {id: 1, title: "列表排序", count: 1};
  const random = {id: 2, title: "随机数模块应用", count: 1};
  const plan = practiceBatches([list, random], ratios);
  expect(plan.quotas).toMatchObject([{knowledge_point_id: 1, code_input: 1}, {knowledge_point_id: 2, single: 1}]);
  expect(practiceBatches([{...random,minimum:{code_input:1}}], ratios).totals.code_input).toBe(1);
  expect(practiceBatches([random], {...ratios, single: 0, code_input: 100}).totals.code_input).toBe(1);
});

it("抽题预览给共享的构造题机会，按所选知识点去重并优先满足限定题位", () => {
  const bank: Parameters<typeof drawPreview>[0] = [
    {id: "input", kind: "code_input", knowledge_point_ids: [1,2]},
    {id: "local", kind: "single_choice", knowledge_point_ids: [1]},
    {id: "extra", kind: "fill", knowledge_point_ids: [2]},
    {id: "outside", kind: "boolean", knowledge_point_ids: [3]},
  ];
  const points = [1,2].map(id => ({pt:{id}, base:1, goal:{by_kind:{}}}));
  const seen = new Set<string>();
  for (const seed of [1, 50000, 100000, 267303]) {
    const {picks, inventory} = drawPreview(bank, points, seed);
    expect(inventory.get("code_input")).toBe(1);
    expect(inventory.has("boolean")).toBe(false);
    expect(new Set(Array.from(picks.values(), q => q.id)).size).toBe(2);
    seen.add(picks.get("1-0")!.id);
  }
  expect(seen).toEqual(new Set(["local","input"]));
  const constrained = drawPreview(bank, [points[0], {...points[1],goal:{by_kind:{code_input:1}}}], 1);
  expect(constrained.picks.get("2-0")?.id).toBe("input");
  expect(constrained.picks.get("1-0")?.id).toBe("local");
});
