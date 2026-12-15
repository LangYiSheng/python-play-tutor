import { objectivePracticeKinds, structuredKinds } from "../../../../shared/questions";
import type { ObjectivePracticeKind, PracticeGoal } from "@/lib/types";

// Repeat a short cycle so increasing a small paper by one never takes away
// an existing place. A full cycle matches the labelled ratio exactly.
export const fixedPracticePresets = [
  { key: "balanced", label: "四种都有", hint: "单选 40% · 多选、判断、填空各 20%",
    cycle: ["single_choice", "multiple_choice", "boolean", "fill", "single_choice"] },
  { key: "choice_mix", label: "单选+多选+判断", hint: "单选 60% · 多选、判断各 20%",
    cycle: ["single_choice", "multiple_choice", "boolean", "single_choice", "single_choice"] },
  { key: "single_tf", label: "单选+判断", hint: "单选 80% · 判断 20%",
    cycle: ["single_choice", "boolean", "single_choice", "single_choice", "single_choice"] },
  { key: "code", label: "代码理解", hint: "代码排序、代码辨析各 50%",
    cycle: ["code_order", "code_compare"] },
  { key: "inventory", label: "按题库分布", hint: "优先分配给当前有可用题的题型，题库变化时目标会调整。", cycle: [] },
] as const satisfies readonly { key: string; label: string; hint: string; cycle: readonly ObjectivePracticeKind[] }[];

export type PracticeTarget = Pick<PracticeGoal, "total" | "by_kind"> & {
  preset?: typeof fixedPracticePresets[number]["key"];
};

export function minimumCount(minima: PracticeTarget["by_kind"]) {
  return objectivePracticeKinds.reduce((sum, kind) => sum + (minima[kind] ?? 0), 0);
}

export function fixedPreset(target: PracticeTarget) {
  return fixedPracticePresets.find(item => item.key === target.preset) ?? fixedPracticePresets[0];
}

/** Older workspaces used stock-based allocation, independently of the AI
 * recipe and the generic assembly quotas. Retain that choice on reopening. */
export function restoredFixedTarget(target: PracticeTarget | undefined, quotas: Record<string, number>): PracticeTarget {
  if (target) return { ...target, preset: target.preset ?? "inventory" };
  const by_kind = Object.fromEntries(Object.entries(quotas).filter(([, count]) => count > 0));
  return { total: minimumCount(by_kind), by_kind, preset: "balanced" };
}

/** Teacher-entered minima always take priority. The remaining places use
 * the chosen ratio, even when those questions still need to be authored. */
export function fixedPracticeQuotas(target: PracticeTarget, available: Record<string, number>): Record<string, number> {
  const counts = Object.fromEntries(objectivePracticeKinds.map(kind => [kind, target.by_kind[kind] ?? 0]));
  const remaining = Math.min(500, target.total) - minimumCount(target.by_kind);
  const preset = fixedPreset(target);
  if (preset.key !== "inventory") {
    for (let i = 0; i < remaining; i++) {
      const kind = preset.cycle[i % preset.cycle.length]!;
      counts[kind] = counts[kind]! + 1;
    }
    return counts;
  }

  // Only the explicit inventory mode adapts to changes in the scoped bank.
  const weights: Record<string, number> = { single_choice: 4, multiple_choice: 2, boolean: 2, fill: 2 };
  for (const kind of structuredKinds) weights[kind] = 2;
  for (let i = 0; i < remaining; i++) {
    const eligible = objectivePracticeKinds.filter(kind => (available[kind] ?? 0) > counts[kind]!);
    const choices = eligible.length ? eligible : objectivePracticeKinds.filter(kind => weights[kind]);
    const priority = (kind: string) => (weights[kind] ?? 1) / (1 + counts[kind]!);
    const next = choices.reduce((best, kind) => priority(kind) > priority(best) ? kind : best);
    counts[next] = counts[next]! + 1;
  }
  return counts;
}
