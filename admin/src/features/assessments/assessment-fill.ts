import { courseStudioApi, type CourseStudioJob, type ExerciseGeneratePayload, type PointQuotaPayload } from "@/lib/course-studio-api";
import { newId } from "@/lib/id";
import {
  allocateStudioCounts, buildStudioPointQuotaPlan, MAX_POINT_QUOTAS_PER_BATCH,
  STUDIO_OBJ_KEYS, PRACTICE_OBJ_KEYS, practiceTotal, type PracticeCounts, type StudioMixPresetKey, type StudioMixRatios,
} from "./studio-v2-shared";
import {
  CODING_SLOTS, SLOT_TO_OBJECTIVE_API, mapObjectiveDifficulty, type CodingSlotKey, type GoalRowView, type QuotaRowView,
} from "./wizard-v2-shared-ui";
import type { AssessmentFillPlan } from "./wizard-v2-assessment-pane";
import { objectivePracticeKinds } from "../../../../shared/questions";

type SortQuestion = { kind: string; knowledge_point_ids: number[] };

/** Sort only resolved ready questions. Missing and disabled IDs retain their
 * positions, and paperOrder keeps the pending drafts in their original slots. */
export function sortPracticeSelection(
  selected: readonly string[], questions: ReadonlyMap<string, SortQuestion>,
  points: readonly { id: number }[], by: "kind" | "point",
): string[] {
  const kinds = new Map<string, number>(objectivePracticeKinds.map((kind, index) => [kind, index]));
  const pointOrder = new Map(points.map((point, index) => [point.id, index]));
  const rank = (id: string) => {
    const question = questions.get(id)!;
    if (by === "kind") return kinds.get(question.kind) ?? kinds.size;
    return pointOrder.get(question.knowledge_point_ids[0]) ?? pointOrder.size;
  };
  const sorted = selected.filter((id) => questions.has(id)).sort((a, b) => rank(a) - rank(b));
  let index = 0;
  return selected.map((id) => questions.has(id) ? sorted[index++] : id);
}

// When a teacher intentionally keeps more questions of one kind, scale the
// remaining deficits to the number of actual spaces on the paper.
export function paperGaps(
  rows: QuotaRowView[], occupied: string[], minima: Partial<Record<string, number>> = {},
): QuotaRowView[] {
  const spaces = Math.max(0, rows.reduce((n, row) => n + row.need, 0) - occupied.length);
  const slots = rows.map((r) => r.slot);
  const reserved: Record<string, number> = {};
  const flexible: Record<string, number> = {};
  for (const { slot, need } of rows) {
    const filled = occupied.filter((s) => s === slot).length;
    const missing = Math.max(0, need - filled);
    reserved[slot] = Math.min(missing, Math.max(0, (minima[slot] ?? 0) - filled));
    flexible[slot] = missing - reserved[slot];
  }
  // A manual selection may consume an automatically allocated place of another
  // kind. Keep explicit minima ahead of automatic allocation in the remaining slots.
  const priority = Math.min(spaces, Object.values(reserved).reduce((sum, n) => sum + n, 0));
  const required = allocateStudioCounts(priority, reserved, slots);
  const remaining = allocateStudioCounts(spaces - priority, flexible, slots);
  return rows.map((row) => ({ ...row, gap: required[row.slot] + remaining[row.slot] }));
}

export function planAssessmentFill(
  rows: QuotaRowView[], preset: StudioMixPresetKey, ratios: StudioMixRatios,
): AssessmentFillPlan {
  const gap = (slot: string) => rows.find((row) => row.slot === slot)?.gap ?? 0;
  const deficits = {
    single: gap("single_choice"), multiple: gap("multiple_choice"),
    true_false: gap("boolean"), fill_blank: gap("fill"),
  };
  const coreTotal = practiceTotal(deficits);
  const objectiveCounts: PracticeCounts = preset === "match_paper"
    ? deficits : allocateStudioCounts(coreTotal, ratios, STUDIO_OBJ_KEYS);
  // The mix controls only ordinary slots. Never convert code slots into choice questions.
  if (gap("code_order")) objectiveCounts.code_order = gap("code_order");
  if (gap("code_input")) objectiveCounts.code_input = gap("code_input");
  if (gap("code_compare")) objectiveCounts.code_compare = gap("code_compare");
  const objectiveTotal = practiceTotal(objectiveCounts);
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

type PracticeEntry = { id: number; count: number; minimum?: Partial<PracticeCounts> };

export function practiceEntry(row: GoalRowView, count: number): PracticeEntry {
  const minimum: Partial<PracticeCounts> = {};
  for (const [kind, required] of Object.entries(row.goal.by_kind)) {
    const key = SLOT_TO_OBJECTIVE_API[kind];
    if (!key || !required) continue;
    minimum[key] = Math.max(0, required - (row.pt.ready_by_slot[kind] ?? 0)
      - row.pending.filter((q) => q.kind === kind).length);
  }
  return { id: row.pt.id, count, minimum };
}

export function practiceBatches(entries: PracticeEntry[], ratios: PracticeCounts) {
  // Each row is capped at 20 items. Reserve explicit gaps before distributing
  // the remaining places across the chapter with the existing ratio allocator.
  const chunks = entries.flatMap(({ id, count, minimum }) => {
    const left = { ...minimum };
    return Array.from({ length: Math.ceil(count / 20) }, (_, index) => {
      let free = Math.min(20, count - index * 20);
      const reserved: PointQuotaPayload = {
        knowledge_point_id: id, single: 0, multiple: 0, true_false: 0, fill_blank: 0,
      };
      for (const key of PRACTICE_OBJ_KEYS) {
        const take = Math.min(free, left[key] ?? 0);
        if (take <= 0) continue;
        reserved[key] = take;
        left[key] = (left[key] ?? 0) - take;
        free -= take;
      }
      return { id, count: free, reserved };
    });
  });
  const flexible = allocateStudioCounts(
    chunks.reduce((sum, chunk) => sum + chunk.count, 0),
    { code_order: 0, code_compare: 0, code_input: 0, ...ratios }, PRACTICE_OBJ_KEYS,
  );
  const quotas: PointQuotaPayload[] = [];
  const quotaByKpId = new Map<number, PointQuotaPayload>();
  const totals: PracticeCounts = { single: 0, multiple: 0, true_false: 0, fill_blank: 0 };
  for (const { count, reserved, id } of chunks) {
    if (count > 0) {
      const extra = allocateStudioCounts(count, flexible, PRACTICE_OBJ_KEYS);
      for (const key of PRACTICE_OBJ_KEYS) {
        if (!extra[key]) continue;
        reserved[key] = (reserved[key] ?? 0) + extra[key];
        flexible[key] -= extra[key];
      }
    }
    quotas.push(reserved);
    const row = quotaByKpId.get(id) ?? {
      knowledge_point_id: id, single: 0, multiple: 0, true_false: 0, fill_blank: 0,
    };
    for (const key of PRACTICE_OBJ_KEYS) {
      const amount = reserved[key] ?? 0;
      if (amount === 0) continue;
      totals[key] = (totals[key] ?? 0) + amount;
      row[key] = (row[key] ?? 0) + amount;
    }
    quotaByKpId.set(id, row);
  }
  const batches: PointQuotaPayload[][] = [];
  for (let i = 0; i < quotas.length; i += MAX_POINT_QUOTAS_PER_BATCH) {
    batches.push(quotas.slice(i, i + MAX_POINT_QUOTAS_PER_BATCH));
  }
  return { totals, quotas, batches, needsBatchSplit: batches.length > 1, quotaByKpId };
}

export function submitPracticeJobs(
  courseId: number, chapterId: number, activityId: string | undefined,
  difficulty: "易" | "中" | "难", plan: PracticeCounts | PointQuotaPayload[][],
) {
  const goals = Array.isArray(plan);
  const payloads: ExerciseGeneratePayload[] = [];
  if (goals) {
    for (const point_quotas of plan) payloads.push({ point_quotas });
  } else {
    const size = Math.max(...PRACTICE_OBJ_KEYS.map((key) => Math.ceil((plan[key] ?? 0) / 30)));
    for (let i = 0; i < size; i++) {
      const counts = { ...plan };
      for (const key of PRACTICE_OBJ_KEYS) {
        if (plan[key]) counts[key] = Math.max(0, Math.min(30, (plan[key] ?? 0) - 30 * i));
      }
      payloads.push({ counts });
    }
  }
  return Promise.allSettled(payloads.map((body) => courseStudioApi.generateExercises(courseId, chapterId, {
    ...body, difficulty: mapObjectiveDifficulty(difficulty), usage: "both",
    paper_mode: goals ? "goals" : "fixed", paper_activity_id: activityId, paper_batch_id: newId("batch"),
  })));
}
