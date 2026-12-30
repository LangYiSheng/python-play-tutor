import type { LessonDraft, PlanSelection } from "@/features/assessments/authoring-flow";
import type { AuthoringSlotInput } from "@/lib/authoring-api";
import type { KnowledgeChapter } from "@/lib/course-studio-api";
import type {
  InsertedPageItem, InsertedPageQuestion, InsertedPageRecommendation, InsertedPageSnapshot, ObjectiveQuestionKind,
} from "@/lib/material-blocks-api";

export const kinds = ["single_choice", "multiple_choice", "boolean", "fill"] as const;
export const pageLimit = 5;

interface Place {
  id: string;
  kind: ObjectiveQuestionKind;
  // undefined = find a suitable question, null = teacher explicitly requested AI.
  pick?: string | null;
}

export interface PagePlan extends InsertedPageSnapshot {
  targetId: number | null;
  before: InsertedPageSnapshot | null;
  slots: Place[];
  enabled: boolean;
  serial: number;
}

export interface LessonPlanState {
  courseId: number;
  materialId: number;
  chapterId: number;
  batch: boolean;
  fresh: boolean;
  pages: PagePlan[];
}

export interface LessonRow {
  page: PagePlan;
  sourcePages: number[];
  topic: string;
  candidates: InsertedPageQuestion[];
  existing: InsertedPageQuestion[];
  issue?: string;
}

export interface LessonResources {
  items: InsertedPageItem[];
  recommendations: InsertedPageRecommendation[];
  candidates: InsertedPageQuestion[];
}

export const keyFor = (page: PagePlan) => `${page.after_page_no}-${page.knowledge_point_id ?? 0}`;

// A source can skip slides. Never imply a continuous range for disjoint pages.
export function pageRange(pages: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i];
    while (pages[i + 1] === pages[i] + 1) i++;
    parts.push(first === pages[i] ? String(first) : `${first}–${pages[i]}`);
  }
  return parts.join("、");
}

export function snapshotOf(item: InsertedPageItem): InsertedPageSnapshot {
  return {
    after_page_no: item.after_page_no, title: item.title, knowledge_point_id: item.knowledge_point_id,
    review_page_no: item.review_page_no, question_ids: [...item.config.question_ids],
  };
}

export function sameTarget(a: InsertedPageSnapshot, b: InsertedPageSnapshot) {
  return a.after_page_no === b.after_page_no && a.title === b.title &&
    a.knowledge_point_id === b.knowledge_point_id && a.review_page_no === b.review_page_no;
}

export function sameQuestions(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function place(page: PagePlan, kind: ObjectiveQuestionKind, pick?: string | null): PagePlan {
  if (page.slots.length + page.question_ids.length >= pageLimit) return page;
  return { ...page, enabled: true, serial: page.serial + 1,
    slots: [...page.slots, { id: `l${keyFor(page)}n${page.serial + 1}`, kind, pick }] };
}

function matchesSource(q: InsertedPageQuestion, page: PagePlan) {
  return q.status === "ready" && kinds.includes(q.kind) && !q.used_in_assessment && !q.used_in_practice
    && !q.used_in_inserted_page && (q.source_page_no == null || q.source_page_no <= page.after_page_no)
    && (page.knowledge_point_id == null || q.knowledge_point_ids.includes(page.knowledge_point_id));
}

export function buildRows(
  chapter: KnowledgeChapter, data: LessonResources, draft?: LessonDraft, initial?: LessonPlanState,
): LessonRow[] {
  const items = data.items.filter((item) => item.block_type === "exercise");
  const byId = new Map(items.map((q) => [q.id, q]));
  const byPoint = new Map(chapter.points.map((pt) => [pt.id, pt]));
  const questions = new Map([
    ...data.candidates, ...data.recommendations.flatMap((r) => r.candidate_questions ?? []),
    ...items.flatMap((p) => p.questions),
  ].map((q) => [q.id, q]));
  const active = draft
    ? [data.recommendations.find((r) => r.knowledge_point_id === draft.knowledgePointId)]
    : data.recommendations.filter((r) => byPoint.has(r.knowledge_point_id));
  const reserved = new Set([...items.flatMap((p) => p.config.question_ids), ...(draft?.existingQuestionIds ?? [])]);
  const rows: LessonRow[] = [];
  for (const rec of active) {
    const target = draft ? draft.insertedPageId : rec?.existing_page_id;
    const existing = target ? byId.get(target) : undefined;
    const after = draft?.afterPageNo ?? rec?.after_page_no;
    if (!after) continue;
    const pages = Array.from(new Set([...(rec?.pages ?? []), after].filter((n) => n > 0 && n <= after))).sort((a, b) => a - b);
    const point = draft ? draft.knowledgePointId : rec?.knowledge_point_id ?? null;
    const topic = (point && byPoint.get(point)?.title) || rec?.knowledge_point_title || "本页内容";
    const title = (draft ? draft.title : existing?.title ?? rec?.title)?.trim()
      || (point ? `${topic} · 随堂练习` : `第 ${after} 页随堂练习`);
    const before = draft?.expectedPage ?? (existing ? snapshotOf(existing) : null);
    let page: PagePlan = {
      after_page_no: after, title, knowledge_point_id: point,
      review_page_no: draft?.reviewPageNo ?? existing?.review_page_no ?? rec?.review_page_no ?? after,
      question_ids: draft?.existingQuestionIds ?? existing?.config.question_ids ?? [],
      targetId: target ?? null, before, enabled: false, serial: 0, slots: [],
    };
    const restored = initial?.pages.find((p) => keyFor(p) === keyFor(page));
    if (restored) page = restored;
    const available = (rec?.candidate_questions ?? data.candidates)
      .filter((q) => !reserved.has(q.id) && matchesSource(q, page));
    let issue: string | undefined;
    if (!draft && rec?.ambiguous_existing_pages) issue = "同一知识点有多处随堂，请单独编辑";
    else if (!draft && existing && existing.after_page_no !== after)
      issue = `已有随堂在第 ${existing.after_page_no} 页后，与本知识点末页不同。请在课件中单独编辑。`;
    else if (page.targetId && (!existing || !page.before || !sameTarget(page.before, snapshotOf(existing))
      || !sameQuestions(page.before.question_ids, existing.config.question_ids))) issue = "原随堂已变更，请刷新课件";
    else if (items.some((p) => p.after_page_no === after && p.id !== page.targetId)) issue = "这一页已配置其他随堂练习";
    else if (point && !byPoint.has(point)) issue = "知识点不属于本章";
    else if (rec && !rec.pages.some((n) => n <= after)) issue = "本页尚未讲到该知识点";
    else if (page.question_ids.some((id) => !questions.has(id))) issue = "有题目已不可用，请先调整本页题单";
    if (!issue && !restored && !initial && (draft || !existing) && page.question_ids.length < pageLimit &&
        !rows.some((r) => !r.issue && r.page.after_page_no === after)) {
      page = place(page, "single_choice");
    }
    if (issue) page = { ...page, enabled: false, slots: [] };
    rows.push({
      page, topic, sourcePages: pages, candidates: available, issue,
      existing: page.question_ids.flatMap((id) => {
        const question = questions.get(id);
        return question ? [question] : [];
      }),
    });
  }
  return rows.sort((a, b) => a.page.after_page_no - b.page.after_page_no);
}

// A topic can share its closing slide with another topic. Avoid creating two
// exercises for one slide; the teacher may choose which knowledge point to use.
export function switchPage(rows: LessonRow[], key: string, enabled: boolean): LessonRow[] {
  const active = rows.find((r) => keyFor(r.page) === key);
  if (!active || active.issue || active.page.question_ids.length >= pageLimit) return rows;
  return rows.map((row) => {
    if (row.page.after_page_no !== active.page.after_page_no) return row;
    if (row === active && enabled) {
      if (row.page.enabled) return row;
      return { ...row, page: place(row.page, "single_choice") };
    }
    return row === active || enabled ? { ...row, page: { ...row.page, enabled: false, slots: [] } } : row;
  });
}

export function addToSelected(rows: LessonRow[], kind: ObjectiveQuestionKind) {
  let added = 0;
  let full = 0;
  const result = rows.map((row) => {
    if (!row.page.enabled || row.issue) return row;
    const page = place(row.page, kind);
    if (page === row.page) {
      full++;
      return row;
    }
    added++;
    return { ...row, page };
  });
  return { rows: result, added, full };
}

export function changeAmount(page: PagePlan, kind: ObjectiveQuestionKind, amount: number): PagePlan {
  const slots = page.slots.filter((s) => s.kind === kind);
  const value = Math.min(slots.length + pageLimit - page.question_ids.length - page.slots.length, Math.max(0, Math.floor(amount)));
  if (!Number.isFinite(value) || value === slots.length) return page;
  if (value < slots.length) {
    // Discard empty slots before dropping a question chosen by the teacher.
    const keep = new Set([...slots].sort((a, b) => Number(!!b.pick) - Number(!!a.pick)).slice(0, value));
    return { ...page, slots: page.slots.filter((s) => s.kind !== kind || keep.has(s)) };
  }
  let result = page;
  for (let index = slots.length; index < value; index++) result = place(result, kind);
  return result;
}

export function assign(rows: LessonRow[], fresh: boolean) {
  const picks = new Map<string, string>();
  if (fresh) return picks;
  const taken = new Set(rows.flatMap((r) => r.page.question_ids));
  for (const explicit of [true, false]) {
    for (const { page, candidates } of rows) {
      if (!page.enabled) continue;
      for (const slot of page.slots) {
        if (slot.pick === null || !!slot.pick !== explicit) continue;
        const selected = candidates.find((q) => q.kind === slot.kind && !taken.has(q.id) && (!explicit || q.id === slot.pick));
        if (selected) {
          picks.set(slot.id, selected.id);
          taken.add(selected.id);
        }
      }
    }
  }
  return picks;
}

export function toggleQuestion(page: PagePlan, q: InsertedPageQuestion, picks: Map<string, string>) {
  const selected = page.slots.find((s) => picks.get(s.id) === q.id);
  const target = selected ?? page.slots.find((s) => s.kind === q.kind && !picks.has(s.id));
  if (!target) return place(page, q.kind, q.id);
  return { ...page, slots: page.slots.map((s) => s === target ? { ...s, pick: selected ? null : q.id } : s) };
}

export function lessonSelection(
  courseId: number, materialId: number, chapterId: number, batch: boolean, fresh: boolean, rows: LessonRow[], title: string,
): PlanSelection {
  const picks = assign(rows, fresh);
  const slots: AuthoringSlotInput[] = [];
  const pages = rows.filter((row) => row.page.enabled && row.page.slots.length && !row.issue).map(({ page }) => ({
    ...page, slots: page.slots.map((s) => {
      const bankId = picks.get(s.id);
      if (!bankId) slots.push({
        id: s.id, kind: s.kind, chapter_id: chapterId,
        point_id: page.knowledge_point_id, after_page_no: page.after_page_no,
      });
      return { ...s, pick: fresh ? s.pick : bankId ?? null };
    }),
  }));
  const initial: LessonPlanState = { courseId, materialId, chapterId, batch, fresh, pages };
  return { title: title.slice(0, 180), source: fresh ? "all_new" : "bank_first", slots, initial };
}
