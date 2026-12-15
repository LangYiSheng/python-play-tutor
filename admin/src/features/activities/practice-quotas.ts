import { objectivePracticeKinds, structuredKinds } from "../../../../shared/questions";
import type { PracticeGoal } from "@/lib/types";

export type PracticeTarget = Pick<PracticeGoal, "total" | "by_kind">;

export function minimumCount(minima: PracticeTarget["by_kind"]) {
  return objectivePracticeKinds.reduce((sum, kind) => sum + (minima[kind] ?? 0), 0);
}

/** Reserve chosen minima before filling spare places from the available bank.
 * When there are too few questions, keep the remaining places for AI/manual fill. */
export function fixedPracticeQuotas(target: PracticeTarget, available: Record<string, number>): Record<string, number> {
  const counts = Object.fromEntries(objectivePracticeKinds.map(kind => [kind, target.by_kind[kind] ?? 0]));
  const remaining = Math.min(500, target.total) - minimumCount(target.by_kind);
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
