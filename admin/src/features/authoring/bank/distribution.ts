import type { AuthoringSlotInput } from "@/lib/authoring-api";
import type { KnowledgeChapter } from "@/lib/course-studio-api";
import { questionKindMeta } from "@/features/assessments/studio-v2-shared";

export const types = [
  "single_choice", "multiple_choice", "boolean", "fill", "code_order", "code_compare", "code_input",
  "fill_code", "debug", "design",
] as const;
export type BankKind = (typeof types)[number];
export const kindName = (kind: string) => questionKindMeta(kind).shortLabel;
const codingColors: Record<string, string> = { fill_code: "#478899", debug: "#9063a4", design: "#4662b5" };
export const kindColor = (kind: string) => codingColors[kind] ?? questionKindMeta(kind).colorVar;
export const sum = (amounts: readonly number[]) => amounts.reduce((value, amount) => value + amount, 0);

export interface Topic {
  point: number;
  chapter: number;
  label: string;
  number: string;
}

// Persist the plan, not copies of the course tree, questions or answers.
export interface Distribution {
  // A chapter and a point can share an ID. Persist which set the row keys belong to.
  byChapter?: boolean;
  scope: number[];
  rows: Record<number, number[]>;
  manual: boolean;
}
export const maxBatch = 120;
export const maxCoding = 12;
export const maxColumn = 30;

export function topicsOf(chapters: KnowledgeChapter[]): Topic[] {
  return chapters.flatMap((chapter, c) =>
    chapter.points.map((point, i) => ({
      chapter: chapter.id,
      point: point.id,
      label: point.title,
      number: `${chapter.order_index || c + 1}.${i + 1}`,
    })),
  );
}

export function chapterRows(chapters: KnowledgeChapter[]): Topic[] {
  return chapters.map((chapter, i) => ({
    chapter: chapter.id, point: chapter.id, label: chapter.title, number: String(chapter.order_index || i + 1),
  }));
}

export function totalsOf(plan: Distribution): number[] {
  return types.map((_, kind) => plan.scope.reduce((n, id) => n + plan.rows[id][kind], 0));
}

export function remaining(amounts: number[], kind: number) {
  return Math.min(
    maxBatch - sum(amounts),
    maxColumn - amounts[kind],
    kind >= 7 ? maxCoding - sum(amounts.slice(7)) : Infinity,
  );
}

const blank = () => types.map(() => 0);

// Round-robin over the whole batch, carrying the cursor across column boundaries.
export function spread(scope: number[], amounts: readonly number[], byChapter = false): Distribution {
  const rows = Object.fromEntries(scope.map((id) => [id, blank()]));
  let cursor = 0;
  if (scope.length) {
    types.forEach((_, k) => {
      for (let i = 0; i < amounts[k]; i++) rows[scope[cursor++ % scope.length]][k]++;
    });
  }
  return { scope, rows, manual: false, byChapter };
}

export function updateScope(plan: Distribution, scope: number[]): Distribution {
  if (!plan.manual) return spread(scope, totalsOf(plan), plan.byChapter);
  return { ...plan, scope, rows: Object.fromEntries(scope.map((id) => [id, plan.rows[id] ?? blank()])) };
}

// Clearing the points broadens the scope within each original chapter. Keep
// chapter totals even when the teacher assigned different kinds to each point.
export function asChapterPlan(plan: Distribution, topics: Topic[]): Distribution {
  if (plan.byChapter) return plan;
  const scope: number[] = [];
  const rows: Distribution["rows"] = {};
  for (const { point, chapter } of topics) {
    if (!plan.rows[point]) continue;
    if (!rows[chapter]) {
      scope.push(chapter);
      rows[chapter] = blank();
    }
    plan.rows[point].forEach((n, i) => { rows[chapter][i] += n; });
  }
  return { scope, rows, byChapter: true, manual: plan.manual && scope.length > 1 };
}

export function resize(plan: Distribution, k: number, n: number, point?: number): Distribution {
  const amounts = totalsOf(plan);
  const old = point == null ? amounts[k] : plan.rows[point][k];
  const amount = Math.max(0, Math.min(old + remaining(amounts, k), Math.floor(n)));
  if (!Number.isFinite(amount) || amount === old || !plan.scope.length) return plan;
  if (point == null && !plan.manual) {
    amounts[k] = amount;
    return spread(plan.scope, amounts, plan.byChapter);
  }
  const rows = Object.fromEntries(plan.scope.map((id) => [id, [...plan.rows[id]]]));
  if (point != null) rows[point][k] = amount;
  else {
    // Editing a total after a manual change touches that column only.
    const direction = amount > old ? 1 : -1;
    for (let i = 0; i < Math.abs(amount - old); i++) {
      const target = plan.scope.reduce((a, b) => (rows[a][k] - rows[b][k]) * direction <= 0 ? a : b);
      rows[target][k] += direction;
    }
  }
  return { ...plan, rows, manual: true };
}

export function initialDistribution(
  topics: Topic[], chapterId?: number, pointId?: number, kind?: string, initial?: unknown, byChapter = false,
): Distribution {
  const assigned = initial as Distribution | undefined;
  if (assigned && Array.isArray(assigned.scope) && assigned.rows) {
    const scope = topics.map((t) => t.point).filter((id) => assigned.scope.includes(id)
      && Array.isArray(assigned.rows[id]) && assigned.rows[id].length === types.length
      && assigned.rows[id].every((n) => Number.isInteger(n) && n >= 0 && n <= maxColumn));
    if (scope.length) return {
      scope, rows: Object.fromEntries(scope.map((id) => [id, assigned.rows[id]])),
      manual: !!assigned.manual, byChapter: !!assigned.byChapter,
    };
  }
  const point = topics.find((t) => t.point === pointId);
  const chapter = point?.chapter ?? chapterId ?? topics[0]?.chapter;
  const scope = point ? [point.point] : topics.filter((t) => t.chapter === chapter).map((t) => t.point);
  const selected = types.find((k) => k === kind);
  return spread(scope, selected ? types.map((k) => Number(k === selected)) : [2, 1, 1, 1, 1], byChapter);
}

export function initialBankPlan(
  chapters: KnowledgeChapter[], chapterId?: number, pointId?: number, kind?: string, initial?: unknown,
): Distribution {
  const topics = topicsOf(chapters);
  const assigned = initial as Distribution | undefined;
  const target = chapters.find((c) => c.id === chapterId);
  const byChapter = assigned ? !!assigned.byChapter : !topics.length || (!!target && !target.points.length && !pointId);
  return initialDistribution(byChapter ? chapterRows(chapters) : topics, target?.id,
    byChapter ? undefined : pointId, kind, initial, byChapter);
}

export function slotsOf(plan: Distribution, topics: Topic[]): AuthoringSlotInput[] {
  const byId = new Map(topics.map((topic) => [topic.point, topic]));
  const slots: AuthoringSlotInput[] = [];
  for (const id of plan.scope) {
    const topic = byId.get(id);
    if (!topic) continue;
    types.forEach((kind, k) => {
      for (let i = 0; i < plan.rows[id][k]; i++) {
        slots.push({
          id: `b${plan.byChapter ? "c" : ""}${id}k${k}n${i}`,
          chapter_id: topic.chapter,
          point_id: plan.byChapter ? null : id,
          ...(kind === "fill_code" || kind === "debug" || kind === "design"
            ? { kind: "python", coding_type: kind }
            : { kind }),
        });
      }
    });
  }
  return slots;
}
