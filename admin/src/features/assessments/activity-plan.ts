import type { ActivityAssemblyGoalItem, ActivityInventoryResponse, ActivityPlan, PointQuotaPayload } from "@/lib/course-studio-api";
import type { PracticeCounts } from "./studio-v2-shared";
import { SLOT_TO_OBJECTIVE_API, slotForQuestion, type QuotaRowView } from "./wizard-v2-shared-ui";

type Candidate = {
  id: string;
  kind: string;
  coding_type?: string | null;
  knowledge_point_ids: number[];
  difficulty?: string | null;
};
export type PlanMinutes = 10 | 20 | 30;
export type PlanLevel = "易" | "中" | "难";
type Position = { id: number; slot: string };

function positions(plan: ActivityPlan): Position[] {
  return plan.rows.flatMap(row => row.slots.map(slot => ({ id: row.knowledge_point_id, slot })));
}

export function countSlots(slots: string[]) {
  const counts: Record<string, number> = {};
  for (const slot of slots) counts[slot] = (counts[slot] ?? 0) + 1;
  return counts;
}

export function objectiveWeights(slots: string[]) {
  const counts: PracticeCounts = { single: 0, multiple: 0, true_false: 0, fill_blank: 0 };
  for (const slot of slots) {
    const key = SLOT_TO_OBJECTIVE_API[slot];
    if (key) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

// A question can cover several points. Move an earlier match if that frees
// the only viable question for a later point, keeping the teaching order.
function matchPositions(plan: ActivityPlan, bank: Candidate[]) {
  const places = positions(plan);
  const matches = places.map(({ id, slot }) => bank.filter(q =>
    slotForQuestion(q, true) === slot && q.knowledge_point_ids.includes(id)));
  const used = new Map<string, number>();
  const picked = new Map<number, string>();
  function take(i: number, seen: Set<string>): boolean {
    for (const q of matches[i]) {
      if (seen.has(q.id)) continue;
      seen.add(q.id);
      const prior = used.get(q.id);
      if (prior !== undefined && !take(prior, seen)) continue;
      picked.set(i, q.id);
      used.set(q.id, i);
      return true;
    }
    return false;
  }
  places.forEach((_, i) => take(i, new Set()));
  return places.map((p, i) => ({ ...p, qid: picked.get(i) }));
}

export function applyActivityPlan(plan: ActivityPlan, bank: Candidate[], level: PlanLevel) {
  const selected = plan.rows.filter(r => r.slots.length > 0);
  const goals: Record<number, ActivityAssemblyGoalItem> = {};
  for (const row of selected) {
    goals[row.knowledge_point_id] = {
      knowledge_point_id: row.knowledge_point_id, total: row.slots.length,
      reserve: row.reserve, by_kind: countSlots(row.slots),
    };
  }
  const sorted = [...bank].sort((a, b) => Number(b.difficulty === level) - Number(a.difficulty === level)
    || a.knowledge_point_ids.length - b.knowledge_point_ids.length);
  const slots = selected.flatMap(r => r.slots);
  return {
    goals, slots, quotas: countSlots(slots),
    ids: selected.map(r => r.knowledge_point_id),
    questions: matchPositions(plan, sorted).flatMap(p => p.qid ? [p.qid] : []),
  };
}

export function planGaps(plan: ActivityPlan, occupied: Candidate[], rows: QuotaRowView[]) {
  const remaining = new Map(rows.map(r => [r.slot, r.gap]));
  const objective = new Map<number, string[]>();
  const coding = new Set<number>();
  for (const { id, slot, qid } of matchPositions(plan, occupied)) {
    const n = remaining.get(slot) ?? 0;
    if (qid || !n) continue;
    remaining.set(slot, n - 1);
    if (SLOT_TO_OBJECTIVE_API[slot]) objective.set(id, [...objective.get(id) ?? [], slot]);
    else coding.add(id);
  }
  const quotas: PointQuotaPayload[] = Array.from(objective, ([knowledge_point_id, slots]) => ({
    knowledge_point_id, ...objectiveWeights(slots),
  }));
  return { quotas, coding: Array.from(coding), exact: [...remaining.values()].every(v => !v) };
}

export function estimatePlan(
  costs: NonNullable<ActivityInventoryResponse["seconds_by_slot"]>, level: PlanLevel,
  goals: ActivityAssemblyGoalItem[] | null, occupied: Candidate[], rows: QuotaRowView[],
) {
  const seconds: Record<string, number> = {};
  const counts: Record<string, number> = {};
  function add(slot: string, count: number, difficulty?: string | null) {
    if (count <= 0) return;
    const index = ["易", "中", "难"].indexOf(difficulty || level);
    const cost = costs[slot === "python" ? "design" : slot]?.[index < 0 ? 1 : index] ?? 45;
    seconds[slot] = (seconds[slot] ?? 0) + count * cost;
    counts[slot] = (counts[slot] ?? 0) + count;
  }
  if (goals) {
    for (const goal of goals) {
      let rest = goal.total;
      for (const [slot, n] of Object.entries(goal.by_kind)) {
        add(slot, n ?? 0);
        rest -= n ?? 0;
      }
      add("不限题型", rest);
    }
  } else {
    for (const q of occupied) add(slotForQuestion(q, true), 1, q.difficulty);
    for (const r of rows) add(r.slot, r.gap);
  }
  const minutes = Math.ceil(Object.values(seconds).reduce((a, b) => a + b, 0) / 60);
  return { counts, seconds, minutes };
}
