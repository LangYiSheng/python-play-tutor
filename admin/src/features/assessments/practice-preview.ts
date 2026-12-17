import type { QuestionCandidate } from "@/lib/types";
import type { GoalRowView } from "./wizard-v2-shared-ui";

type Candidate = Pick<QuestionCandidate, "id" | "kind" | "knowledge_point_ids"> & { difficulty?: string | null };
type Point = { pt: Pick<GoalRowView["pt"], "id">; base: number; goal: Pick<GoalRowView["goal"], "by_kind" | "pool_by_kind"> };

export function requiredKinds(row: Point) {
  return Object.entries(row.goal.by_kind).flatMap(([kind, count]) => Array<string>(count ?? 0).fill(kind));
}

/** Keep a draw stable when toggling answers or editing the AI recipe. */
export function drawPreview<T extends Candidate>(
  questions: readonly T[], points: readonly Point[], seed: number,
  target = 0, costs?: Record<string, readonly number[]>,
) {
  const smart = points.some(row => row.goal.pool_by_kind);
  const sample = (i: number) => samplePreview(questions, points, (seed + Math.imul(i, 2654435761)) >>> 0);
  let best = sample(0);
  if (!smart || !target || !costs || !best.picks.size) return best;
  const score = (picks: Map<string, T>) => {
    let elapsed = 0, penalty = 0;
    for (const row of points) {
      const kinds = new Map<string, number>();
      for (let i = 0; i < row.base; i++) {
        const q = picks.get(`${row.pt.id}-${i}`);
        if (!q) continue;
        const index = q.difficulty === "易" ? 0 : q.difficulty === "难" ? 2 : 1;
        elapsed += costs[q.kind]?.[index] ?? 45;
        const n = (kinds.get(q.kind) ?? 0) + 1;
        kinds.set(q.kind,n);
        if (n > 1) penalty += 60;
        if (row.goal.pool_by_kind && n > (row.goal.pool_by_kind[q.kind as keyof typeof row.goal.pool_by_kind] ?? 0)) penalty += 3600;
      }
    }
    return penalty + Math.abs(target - elapsed) + Math.max(0, elapsed - target);
  };
  let lowest = score(best.picks);
  for (let i = 1; i < 24 && lowest; i++) {
    const trial = sample(i);
    const value = score(trial.picks);
    if (value < lowest) { best = trial; lowest = value; }
  }
  return best;
}

function samplePreview<T extends Candidate>(questions: readonly T[], points: readonly Point[], seed: number) {
  const pools = new Map(points.map(row => [row.pt.id, [] as T[]]));
  const inventory = new Map<string, number>();
  for (const q of questions) {
    const tags = q.knowledge_point_ids.filter(id => pools.has(id));
    if (!tags.length) continue;
    inventory.set(q.kind, (inventory.get(q.kind) ?? 0) + 1);
    for (const id of tags) pools.get(id)!.push(q);
  }
  const slots = points.flatMap(row => {
    const pool = pools.get(row.pt.id)!;
    for (let i = pool.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((seed / 2 ** 32) * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const mix = row.goal.pool_by_kind;
    if (mix) {
      const tickets = Object.entries(mix).flatMap(([kind, n]) => Array<string>(n).fill(kind));
      const ranked = new Map<string, number>();
      for (const q of pool) {
        const index = tickets.indexOf(q.kind);
        if (index < 0) { ranked.set(q.id, 1); continue; }
        tickets.splice(index, 1);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        ranked.set(q.id, seed / 2 ** 32);
      }
      pool.sort((a,b) => ranked.get(a.id)! - ranked.get(b.id)!);
    }
    const required = requiredKinds(row);
    return Array.from({length: row.base}, (_, i) => ({
      key: `${row.pt.id}-${i}`, choices: required[i] ? pool.filter(q => q.kind === required[i]) : pool,
    }));
  });
  // A shared question can go to any eligible point. Relocate an earlier pick
  // when a later slot cannot be filled otherwise, keeping each ID unique.
  const owner = new Map<string, typeof slots[number]>();
  const picks = new Map<string, T>();
  function assign(slot: typeof slots[number], visited: Set<string>): boolean {
    const available = slot.choices.find(q => !owner.has(q.id));
    if (available) {
      owner.set(available.id, slot);
      picks.set(slot.key, available);
      return true;
    }
    for (const q of slot.choices) {
      if (visited.has(q.id)) continue;
      visited.add(q.id);
      const previous = owner.get(q.id);
      if (previous && !assign(previous, visited)) continue;
      owner.set(q.id, slot);
      picks.set(slot.key, q);
      return true;
    }
    return false;
  }
  for (const slot of slots.sort((a, b) => a.choices.length - b.choices.length)) assign(slot, new Set());
  return {inventory, picks};
}
