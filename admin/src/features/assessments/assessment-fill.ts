import { courseStudioApi, type CourseStudioJob, type ExerciseGeneratePayload, type PointQuotaPayload } from "@/lib/course-studio-api";
import { newId } from "@/lib/id";
import {
  allocateStudioCounts, buildStudioPointQuotaPlan, MAX_POINT_QUOTAS_PER_BATCH,
  STUDIO_OBJ_KEYS, type StudioMixPresetKey, type StudioMixRatios,
} from "./studio-v2-shared";
import {
  CODING_SLOTS, mapObjectiveDifficulty, type CodingSlotKey, type QuotaRowView,
} from "./wizard-v2-shared-ui";
import type { AssessmentFillPlan } from "./wizard-v2-assessment-pane";

// When a teacher intentionally keeps more questions of one kind, scale the
// remaining deficits to the number of actual spaces on the paper.
export function paperGaps(rows: QuotaRowView[], occupied: string[]): QuotaRowView[] {
  const spaces = Math.max(0, rows.reduce((n, row) => n + row.need, 0) - occupied.length);
  const bySlot = Object.fromEntries(rows.map(({ slot, need }) =>
    [slot, Math.max(0, need - occupied.filter((s) => s === slot).length)]));
  const counts = allocateStudioCounts(spaces, bySlot, rows.map((r) => r.slot));
  return rows.map((row) => ({ ...row, gap: counts[row.slot] }));
}

export function planAssessmentFill(
  rows: QuotaRowView[], preset: StudioMixPresetKey, ratios: StudioMixRatios,
): AssessmentFillPlan {
  const gap = (slot: string) => rows.find((row) => row.slot === slot)?.gap ?? 0;
  const deficits = {
    single: gap("single_choice"), multiple: gap("multiple_choice"),
    true_false: gap("boolean"), fill_blank: gap("fill"),
  };
  const objectiveTotal = STUDIO_OBJ_KEYS.reduce((n, k) => n + deficits[k], 0);
  const objectiveCounts = preset === "match_paper"
    ? deficits : allocateStudioCounts(objectiveTotal, ratios, STUDIO_OBJ_KEYS);
  const codingCounts: Record<CodingSlotKey, number> = gap("python") === 1
    ? { fill_code: 0, debug: 0, design: 1 }
    : gap("python") > 1
      ? allocateStudioCounts(gap("python"), { fill_code: 1, debug: 1, design: 1 }, CODING_SLOTS)
      : { fill_code: gap("fill_code"), debug: gap("debug"), design: gap("design") };
  const codingTotal = CODING_SLOTS.reduce((n, slot) => n + codingCounts[slot], 0);
  return { objectiveCounts, objectiveTotal, codingCounts, codingTotal, total: objectiveTotal + codingTotal };
}

export function submitAssessmentJobs(
  courseId: number, chapterId: number, plan: AssessmentFillPlan,
  kpIds: number[], difficulty: "易" | "中" | "难",
) {
  const { objectiveCounts, objectiveTotal, codingCounts, codingTotal } = plan;
  const requests: Promise<CourseStudioJob>[] = [];
  if (objectiveTotal > 0) {
    // A chapter can run one objective job at a time. Keep all point quotas
    // in that job, splitting high per-kind counts into valid rows.
    const ids = kpIds.slice(0, MAX_POINT_QUOTAS_PER_BATCH);
    const entries = ids.map((id, i) => ({
      id, count: Math.floor(objectiveTotal / ids.length) + Number(i < objectiveTotal % ids.length),
    })).flatMap(({id, count}) => Array.from({length: Math.ceil(count / 20)}, (_, i) => ({
      id, count: Math.min(20, count - i * 20),
    })));
    requests.push(courseStudioApi.generateExercises(courseId, chapterId, {
      ...(entries.length
        ? { point_quotas: buildStudioPointQuotaPlan(entries, objectiveCounts).quotas }
        : { counts: objectiveCounts }),
      difficulty: mapObjectiveDifficulty(difficulty), usage: "assessment",
    }));
  }
  if (codingTotal > 0) {
    requests.push(courseStudioApi.generateCodingExercises(courseId, chapterId, {
      counts: codingCounts, difficulty, usage: "assessment",
      ...(kpIds.length ? { knowledge_point_ids: kpIds.slice(0, 20) } : {}),
      enable_blind_solve: true,
    }));
  }
  return Promise.allSettled(requests);
}

export function practiceBatches(entries: { id: number; count: number }[], ratios: StudioMixRatios) {
  const chunks = entries.flatMap(({ id, count }) => Array.from({ length: Math.ceil(count / 20) },
    (_, index) => ({ id, count: Math.min(20, count - index * 20) })));
  const plan = buildStudioPointQuotaPlan(chunks, ratios);
  const quotaByKpId = new Map<number, PointQuotaPayload>();
  for (const quota of plan.quotas) {
    const row = quotaByKpId.get(quota.knowledge_point_id);
    if (!row) quotaByKpId.set(quota.knowledge_point_id, { ...quota });
    else for (const key of STUDIO_OBJ_KEYS) row[key] += quota[key];
  }
  return { ...plan, quotaByKpId };
}

export function submitPracticeJobs(
  courseId: number, chapterId: number, activityId: string | undefined,
  difficulty: "易" | "中" | "难", plan: StudioMixRatios | PointQuotaPayload[][],
) {
  const goals = Array.isArray(plan);
  const payloads: ExerciseGeneratePayload[] = [];
  if (goals) {
    for (const point_quotas of plan) payloads.push({ point_quotas });
  } else {
    const size = Math.max(...STUDIO_OBJ_KEYS.map((key) => Math.ceil(plan[key] / 30)));
    for (let i = 0; i < size; i++) {
      const counts = { ...plan };
      for (const key of STUDIO_OBJ_KEYS) counts[key] = Math.max(0, Math.min(30, counts[key] - 30 * i));
      payloads.push({ counts });
    }
  }
  return Promise.allSettled(payloads.map((body) => courseStudioApi.generateExercises(courseId, chapterId, {
    ...body, difficulty: mapObjectiveDifficulty(difficulty), usage: "both",
    paper_mode: goals ? "goals" : "fixed", paper_activity_id: activityId, paper_batch_id: newId("batch"),
  })));
}
