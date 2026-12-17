import { courseStudioApi, type CourseStudioJob, type ExerciseGeneratePayload, type PointQuotaPayload } from "@/lib/course-studio-api";
import { newId } from "@/lib/id";
import {
  allocateStudioCounts, buildStudioPointQuotaPlan, MAX_POINT_QUOTAS_PER_BATCH,
  STUDIO_OBJ_KEYS, PRACTICE_OBJ_KEYS, practiceTotal, practiceCounts, type PracticeCounts, type StudioMixPresetKey, type StudioMixRatios,
} from "./studio-v2-shared";
import {
  CODING_SLOTS, SLOT_TO_OBJECTIVE_API, mapObjectiveDifficulty, type CodingSlotKey, type GoalRowView, type QuotaRowView,
} from "./wizard-v2-shared-ui";
import type { AssessmentFillPlan } from "./wizard-v2-assessment-pane";
import { objectivePracticeKinds } from "../../../../shared/questions";
import { objectiveWeights, type PracticeSlot } from "./activity-plan";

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
  rows: QuotaRowView[], occupied: string[],
): QuotaRowView[] {
  const spaces = Math.max(0, rows.reduce((n, row) => n + row.need, 0) - occupied.length);
  const slots = rows.map((r) => r.slot);
  const deficits = Object.fromEntries(rows.map(({ slot, need }) => [
    slot, Math.max(0, need - occupied.filter(s => s === slot).length),
  ]));
  const gaps = allocateStudioCounts(spaces, deficits, slots);
  return rows.map(row => ({ ...row, gap: gaps[row.slot] }));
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

function boundQuotas(bound: Map<number, string[]>) {
  const entries = Array.from(bound, ([id, kinds]) => ({ id, count: kinds.length, minimum: objectiveWeights(kinds) }));
  return practiceBatches(entries, objectiveWeights([]));
}

export function assessmentBindings(slots: PracticeSlot[], kpIds: number[], plan: AssessmentFillPlan) {
  const objective = slots.filter(s => SLOT_TO_OBJECTIVE_API[s.slot]);
  const bound = new Map<number, string[]>();
  if (objective.some(s => s.pointId)) {
    // Keep mixed bound/free slots in the chapter's single objective job.
    const scope = kpIds.length ? kpIds : objective.flatMap(s => s.pointId ? [s.pointId] : []);
    let next = 0;
    for (const { slot, pointId } of objective) {
      const id = pointId ?? scope[next++ % scope.length];
      bound.set(id, [...bound.get(id) ?? [], slot]);
    }
  }

  const generic = slots.filter(s => s.slot === "python").map(s => s.pointId);
  const targets: Partial<Record<CodingSlotKey, (number | null)[]>> = {};
  const coding = new Set<number>();
  for (const kind of CODING_SLOTS) {
    const ids = generic.length ? generic.splice(0, plan.codingCounts[kind])
      : slots.filter(s => s.slot === kind).map(s => s.pointId);
    if (ids.some(Boolean)) targets[kind] = ids;
    for (const id of ids) if (id) coding.add(id);
  }
  return { quotas: boundQuotas(bound).quotas, coding: [...coding], targets };
}

export function submitAssessmentJobs(
  courseId: number, chapterId: number, plan: AssessmentFillPlan,
  kpIds: number[], difficulty: "易" | "中" | "难",
  allocation?: ReturnType<typeof assessmentBindings>,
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
      ...(allocation?.quotas.length ? { point_quotas: allocation.quotas } : entries.length
        ? { point_quotas: buildStudioPointQuotaPlan(entries, objectiveCounts).quotas }
        : { counts: objectiveCounts }),
      difficulty: mapObjectiveDifficulty(difficulty), usage: "assessment",
    }));
  }
  if (codingTotal > 0) {
    const codingPoints = allocation?.coding.length ? allocation.coding : kpIds;
    requests.push(courseStudioApi.generateCodingExercises(courseId, chapterId, {
      counts: codingCounts, difficulty, usage: "assessment",
      ...(allocation?.coding.length ? { slot_point_ids: allocation.targets } : {}),
      ...(codingPoints.length ? { knowledge_point_ids: codingPoints.slice(0, 20) } : {}),
      enable_blind_solve: true,
    }));
  }
  return Promise.allSettled(requests);
}

type PracticeEntry = { id: number; title?: string; count: number; minimum?: Partial<PracticeCounts> };

export function practiceEntry(row: GoalRowView, count: number): PracticeEntry {
  if (row.poolMissing) {
    return { id: row.pt.id, title: row.pt.title, count, minimum: objectiveWeights(row.poolMissing.slice(0, count)) };
  }
  const minimum: Partial<PracticeCounts> = {};
  for (const [kind, required] of Object.entries(row.goal.by_kind)) {
    const key = SLOT_TO_OBJECTIVE_API[kind];
    if (!key || !required) continue;
    minimum[key] = Math.max(0, required - (row.pt.ready_by_slot[kind] ?? 0)
      - row.pending.filter((q) => q.kind === kind).length);
  }
  return { id: row.pt.id, title: row.pt.title, count, minimum };
}

export function practiceBatches(entries: PracticeEntry[], ratios: PracticeCounts) {
  // Each row is capped at 20 items. Reserve explicit gaps before distributing
  // the remaining places across the chapter with the existing ratio allocator.
  const chunks = entries.flatMap(({ id, title, count, minimum }) => {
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
      // Prefer non-executable questions for topics that need imports or external state.
      const preferCore = /随机数|随机模块|随机抽样|\brandom\b|文件读写|文件操作|网络请求|系统时间/i.test(title ?? "");
      return { id, count: free, reserved, preferCore };
    });
  });
  const flexible = practiceCounts(chunks.reduce((sum, chunk) => sum + chunk.count, 0), ratios);
  // Allocate scarce core slots first, without changing explicit minima, per-point
  // counts, overall type totals or the order in which we submit the rows.
  for (const chunk of chunks) {
    if (!chunk.preferCore || !chunk.count) continue;
    const take = Math.min(chunk.count, STUDIO_OBJ_KEYS.reduce((n, k) => n + flexible[k], 0));
    const core = allocateStudioCounts(take, flexible, STUDIO_OBJ_KEYS);
    for (const key of STUDIO_OBJ_KEYS) {
      chunk.reserved[key] += core[key];
      flexible[key] -= core[key];
    }
    chunk.count -= take;
  }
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

export function submitFixedSlots(
  courseId: number, chapterId: number, activityId: string | undefined,
  difficulty: "易" | "中" | "难", slots: PracticeSlot[],
) {
  const bound = new Map<number, string[]>();
  const free: string[] = [];
  for (const { slot, pointId } of slots) {
    if (!pointId) free.push(slot);
    else bound.set(pointId, [...bound.get(pointId) ?? [], slot]);
  }
  const { batches } = boundQuotas(bound);
  return submitPracticeJobs(courseId, chapterId, activityId, difficulty, objectiveWeights(free), "fixed", batches);
}

export function submitPracticeJobs(
  courseId: number, chapterId: number, activityId: string | undefined,
  difficulty: "易" | "中" | "难", plan: PracticeCounts | PointQuotaPayload[][],
  mode: "fixed" | "goals" = Array.isArray(plan) ? "goals" : "fixed",
  boundBatches: PointQuotaPayload[][] = [],
) {
  const payloads: ExerciseGeneratePayload[] = boundBatches.map(point_quotas => ({point_quotas}));
  if (Array.isArray(plan)) {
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
    paper_mode: mode, paper_activity_id: activityId, paper_batch_id: newId("batch"),
  })));
}
