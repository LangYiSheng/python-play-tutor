import type { QuestionCandidate } from "@/lib/types";
import type { AssemblyState } from "./authoring-flow";
import { slotForQuestion } from "./wizard-v2-shared-ui";

export interface FixedPosition {
  slot: string;
  pointId: number | null;
  questionId?: string;
  // Keep the teacher's selection attached to its position while drafting a new set.
  // null means the position was already reserved for AI before the switch.
  bankQuestionId?: string | null;
}

type Candidate = Pick<QuestionCandidate, "id" | "kind" | "coding_type" | "knowledge_point_ids">;
export const codingSlots = new Set(["fill_code", "debug", "design"]);

export function fits(position: FixedPosition, q: Candidate) {
  return (
    slotForQuestion(q, true) === position.slot &&
    (position.pointId === null || q.knowledge_point_ids.includes(position.pointId))
  );
}

export function changeSource(
  plan: FixedPosition[],
  freshOnly: boolean,
  bank: readonly Candidate[],
  pool: readonly Candidate[] = bank,
): FixedPosition[] {
  if (freshOnly) {
    return plan.map(({ slot, pointId, questionId }) => ({
      slot,
      pointId,
      bankQuestionId: questionId ?? null,
    }));
  }

  // Reviewed new questions take precedence. Restore all matching manual picks
  // before filling any positions added while the bank was switched off.
  const used = new Set(plan.flatMap((p) => (p.questionId ? [p.questionId] : [])));
  const lookup = new Map(bank.map((q) => [q.id, q]));
  const next: FixedPosition[] = plan.map(({ slot, pointId, bankQuestionId, questionId }) => {
    const cell = { slot, pointId };
    if (questionId) return { ...cell, questionId };
    const prior = bankQuestionId && lookup.get(bankQuestionId);
    if (!prior || used.has(prior.id) || !fits(cell, prior)) return cell;
    used.add(prior.id);
    return { ...cell, questionId: prior.id };
  });
  const order = next.map((cell, i) => ({ cell, i }));
  order.sort((a, b) => Number(a.cell.pointId === null) - Number(b.cell.pointId === null));
  for (const { cell, i } of order) {
    if (cell.questionId || plan[i].bankQuestionId !== undefined) continue;
    const match = pool.find((q) => !used.has(q.id) && fits(cell, q));
    if (!match) continue;
    used.add(match.id);
    cell.questionId = match.id;
  }
  return next;
}

// Reallocation can reorder positions. Match the previous picks by topic and
// question type, so turning the bank back on still recovers compatible choices.
export function newQuestionPlan(plan: FixedPosition[], previous: readonly FixedPosition[]) {
  const saved = previous.filter((p) => p.questionId || p.bankQuestionId);
  return plan.map(({ slot, pointId }) => {
    const i = saved.findIndex((p) => p.slot === slot && p.pointId === pointId);
    if (i < 0) return { slot, pointId };
    const [old] = saved.splice(i, 1);
    return { slot, pointId, bankQuestionId: old.questionId ?? old.bankQuestionId };
  });
}

// Older local worksheets only saved the chosen IDs and per-type deficits.
export function restorePositions(
  snapshot: AssemblyState | undefined,
  chosen: readonly string[],
  bank: ReadonlyMap<string, Candidate>,
  pointIds: readonly number[],
) {
  const result: FixedPosition[] = [];
  const places = snapshot?.assessmentPointIds ?? snapshot?.fixedTarget?.pointIds ?? {};
  const bySlot = new Map<string, (number | null)[]>();
  for (const [slot, ids] of Object.entries(places)) bySlot.set(slot, [...ids]);
  if (!bySlot.size)
    for (const row of snapshot?.allocation?.rows ?? [])
      for (const slot of row.slots) {
        if (!bySlot.has(slot)) bySlot.set(slot, []);
        bySlot.get(slot)!.push(row.knowledge_point_id);
      }
  for (const id of chosen) {
    const q = bank.get(id);
    if (!q) continue;
    const slot = slotForQuestion(q, true);
    const ids = bySlot.get(slot) ?? [];
    const index = ids.findIndex((p) => p != null && q.knowledge_point_ids.includes(p));
    const pointId = index < 0 ? (q.knowledge_point_ids[0] ?? null) : ids.splice(index, 1)[0];
    result.push({ slot, pointId, questionId: id });
  }
  for (const [key, n] of Object.entries(snapshot?.vacancies ?? {})) {
    for (let i = 0; i < n; i++) {
      const slot = key === "python" ? (n === 1 ? "design" : ["fill_code", "debug", "design"][i % 3]) : key;
      result.push({ slot, pointId: bySlot.get(slot)?.shift() ?? pointIds[i % pointIds.length] ?? null });
    }
  }
  return result;
}

export function addQuestion(plan: FixedPosition[], q: Candidate, replace?: number) {
  if (plan.some((p) => p.questionId === q.id)) return plan;
  const available = (p: FixedPosition) => !p.questionId && fits(p, q);
  const exact = plan.findIndex((p) => p.pointId !== null && available(p));
  const index = replace ?? (exact >= 0 ? exact : plan.findIndex(available));
  if (index >= 0) {
    if (!fits(plan[index], q)) return plan;
    return plan.map((p, i) => (i === index ? { ...p, questionId: q.id } : p));
  }
  return [
    ...plan,
    { slot: slotForQuestion(q, true), pointId: q.knowledge_point_ids[0] ?? null, questionId: q.id },
  ];
}

// Grow from matching unused questions first. Shrink empty positions before touching chosen ones.
export function resizeCell(
  plan: FixedPosition[],
  cell: FixedPosition,
  count: number,
  bank: readonly Candidate[],
) {
  const same = (p: FixedPosition) => p.slot === cell.slot && p.pointId === cell.pointId;
  const entries = plan.filter(same);
  if (count < entries.length) {
    const removed = new Set(
      entries
        .reverse()
        .sort(
          (a, b) =>
            Number(!!(a.questionId || a.bankQuestionId)) - Number(!!(b.questionId || b.bankQuestionId)),
        )
        .slice(0, entries.length - count),
    );
    return plan.filter((p) => !removed.has(p));
  }
  const picked = new Set(plan.map((p) => p.questionId));
  const pool = bank.filter((q) => fits(cell, q) && !picked.has(q.id));
  const extra = Array.from({ length: count - entries.length }, (_, i) => ({
    ...cell,
    questionId: pool[i]?.id,
  }));
  const last = plan.lastIndexOf(entries[entries.length - 1]);
  if (last < 0) return [...plan, ...extra];
  return [...plan.slice(0, last + 1), ...extra, ...plan.slice(last + 1)];
}

export function redraw(plan: FixedPosition[], bank: readonly Candidate[]) {
  const used = new Set(plan.map((p) => p.questionId));
  return plan.map((p) => {
    const replacement = bank.find((q) => !used.has(q.id) && fits(p, q));
    if (!replacement) return p;
    used.add(replacement.id);
    if (p.questionId) used.delete(p.questionId);
    return { ...p, questionId: replacement.id };
  });
}
