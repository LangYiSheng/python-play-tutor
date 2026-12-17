import { objectivePracticeKinds } from "../../../../shared/questions";
import type { PracticeGoal } from "@/lib/types";
import { PRACTICE_PRESETS, practiceCounts, type PracticeCounts, type PracticePreset } from "../assessments/studio-v2-shared";
import { SLOT_TO_OBJECTIVE_API } from "../assessments/wizard-v2-shared-ui";

export type PracticeTarget = Pick<PracticeGoal, "total" | "by_kind" | "pool_by_kind">;
export interface FixedTarget {
  total: number;
  preset: PracticePreset;
  custom?: PracticeCounts;
  // Positions within a question type survive removal, reordering and draft restore.
  pointIds?: Record<string, (number | null)[]>;
}

export function minimumCount(minima: PracticeTarget["by_kind"]) {
  return objectivePracticeKinds.reduce((sum, kind) => sum + (minima[kind] ?? 0), 0);
}

export function fixedRatios(target: FixedTarget): PracticeCounts {
  return target.preset === "custom"
    ? target.custom ?? PRACTICE_PRESETS.balanced.ratios
    : PRACTICE_PRESETS[target.preset].ratios;
}

export function fixedPracticeQuotas(target: FixedTarget): Record<string, number> {
  const counts = practiceCounts(target.total, fixedRatios(target));
  return Object.fromEntries(objectivePracticeKinds.map(kind => [kind, counts[SLOT_TO_OBJECTIVE_API[kind]]]));
}
