import type { LessonDraft } from "@/features/assessments/authoring-flow";
import {
  materialBlocksApi,
  type ApplyRecommendationItem, type InsertedPageItem, type InsertedPageSnapshot,
} from "@/lib/material-blocks-api";
import { pageLimit, sameQuestions, sameTarget, snapshotOf, type LessonPlanState, type PagePlan } from "./selection";

function matchesSnapshot(actual: InsertedPageSnapshot, before: InsertedPageSnapshot | null) {
  return !!before && sameTarget(actual, before) && sameQuestions(actual.question_ids, before.question_ids);
}

// After partial approval the exact order of a subset may differ from approval
// order. Only accept the teacher's original questions followed by a subsequence
// of the newly approved IDs. Never adopt an unrelated page by point or title.
function previousInsert(actual: InsertedPageSnapshot, page: PagePlan, additions: string[]) {
  if (!sameTarget(actual, page) || actual.question_ids.length <= page.question_ids.length
    || !sameQuestions(page.question_ids, actual.question_ids.slice(0, page.question_ids.length))) return false;
  const previous = actual.question_ids.slice(page.question_ids.length);
  const ids = new Set(previous);
  return sameQuestions(previous, additions.filter((id) => ids.has(id)));
}

export function reconcile(
  plan: LessonPlanState, items: InsertedPageItem[], approved: Record<string, string>,
): { updates: ApplyRecommendationItem[]; target?: { after: number; ids: string[] } } {
  const updates: ApplyRecommendationItem[] = [];
  const seen = new Set<number>();
  const saved = items.filter((p) => p.block_type === "exercise");
  let target: { after: number; ids: string[] } | undefined;
  for (const page of plan.pages) {
    const additions = page.slots.flatMap((slot) => {
      const id = plan.fresh || !slot.pick ? approved[slot.id] : slot.pick;
      return typeof id === "string" && id ? [id] : [];
    });
    if (!additions.length) continue;
    const after = page.after_page_no;
    const ids = [...page.question_ids, ...additions];
    const conflict = () => new Error(`第 ${after} 页的随堂练习已变更，请在课件中核对后重新选题。`);
    if (ids.length > pageLimit || ids.length !== new Set(ids).size || seen.has(after)) throw conflict();
    seen.add(after);
    if (!plan.batch) target = { after, ids };
    const candidates = saved.filter((p) => p.after_page_no === after || p.id === page.targetId);
    const item = candidates[0];
    if (candidates.length > 1 || (page.targetId && item?.id !== page.targetId)) throw conflict();
    const snapshot = item ? snapshotOf(item) : undefined;
    if (snapshot) {
      if (!matchesSnapshot(snapshot, page.before) && !previousInsert(snapshot, page, additions)) throw conflict();
      if (sameTarget(snapshot, page) && sameQuestions(ids, snapshot.question_ids)) continue;
    }
    updates.push({
      inserted_page_id: item?.id ?? null,
      after_page_no: after,
      title: page.title,
      knowledge_point_id: page.knowledge_point_id,
      review_page_no: page.review_page_no,
      question_ids: ids,
      expected_page: snapshot ?? "empty",
    });
  }
  return { updates, target };
}

export async function insertApprovedLesson(
  courseId: number, initial: unknown, accepted: Record<string, string>, draft?: LessonDraft,
): Promise<{ pageId: number | null; ids: string[] }> {
  const plan = initial as LessonPlanState | undefined;
  if (!plan || plan.courseId !== courseId || !Number.isInteger(plan.materialId) || !Array.isArray(plan.pages)
    || !plan.pages.length || (draft && (plan.batch || plan.pages[0].after_page_no !== draft.afterPageNo))) {
    throw new Error("无法确认要插入的随堂练习，请在课件中手动选用已通过的题目。");
  }
  const current = await materialBlocksApi.list(courseId, plan.materialId);
  const { updates, target } = reconcile(plan, current.items, accepted);
  const items = updates.length
    ? (await materialBlocksApi.applyRecommendations(courseId, plan.materialId, updates)).items
    : current.items;
  const inserted = target && items.find((p) => p.block_type === "exercise" && p.after_page_no === target.after
    && sameQuestions(p.config.question_ids, target.ids));
  if (target && !inserted) throw new Error("无法核对已插入的随堂练习，请刷新课件确认。");
  return { pageId: inserted?.id ?? null, ids: inserted?.config.question_ids ?? [] };
}
