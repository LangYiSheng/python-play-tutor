import type { BatchAiDraftPayload, BatchAiDraftResponse } from "@/lib/material-blocks-api";
import {
  buildApprovedPagePayload, getCandidatePool, toBankDraftItem, toEditableDrafts,
  type BatchEditableGroup, type KpDraftState,
} from "./recommend-inserted-pages-helpers";

export function batchSelection(states: KpDraftState[]): BatchAiDraftPayload["selection"] {
  return states.map(({ rec, kpId, targetCount, draftQuestions }) => {
    const page = buildApprovedPagePayload(rec, draftQuestions);
    return {
      knowledge_point_id: kpId,
      target_count: targetCount,
      inserted_page_id: page.inserted_page_id,
      bank_ids: page.existing_question_ids,
      adopted: page.approved_questions,
    };
  });
}

// Restore selected IDs against the current material, never silently substitute a new random draw.
export function restoreSelection(states: Map<number, KpDraftState>, plan: BatchAiDraftPayload) {
  const next = new Map(states);
  const selected = new Set<number>();
  for (const entry of plan.selection) {
    const id = entry.knowledge_point_id;
    const state = states.get(id);
    if (!state || state.rec.ambiguous_existing_pages ||
        (state.rec.existing_page_id ?? null) !== (entry.inserted_page_id ?? null)) {
      throw new Error("知识点或随堂练习页已变更，请按当前课件重新推荐。");
    }
    const pool = [...getCandidatePool(state.rec), ...(state.rec.existing_questions ?? [])];
    const bank = entry.bank_ids.map((qid) => {
      const question = pool.find((q) => q.id === qid);
      if (!question) throw new Error(`「${state.rec.knowledge_point_title}」的原题已不可用，请重新推荐。`);
      return toBankDraftItem(question);
    });
    const adopted = entry.adopted.map((approved, index) => {
      const tempId = `saved-${id}-${index}`;
      return {
        type: "ai_reviewed" as const, key: tempId, tempId, approved,
        rawDraft: { ...approved, difficulty: approved.difficulty ?? "", temp_id: tempId, selected: true },
      };
    });
    next.set(id, { ...state, targetCount: entry.target_count, draftQuestions: [...bank, ...adopted] });
    selected.add(id);
  }
  for (const item of plan.items) {
    const rec = next.get(item.knowledge_point_id)?.rec;
    if (!rec || !selected.has(item.knowledge_point_id) || rec.after_page_no !== item.after_page_no ||
        rec.pages.join() !== (item.page_nos ?? []).join()) {
      throw new Error("课件页码已变更，请按当前课件重新推荐。");
    }
  }
  return { next, selected };
}

export function reviewGroups(
  review: BatchAiDraftResponse,
  states: Map<number, KpDraftState>,
  previous: BatchEditableGroup[],
): BatchEditableGroup[] {
  const groups = new Map(review.groups.map((group) => [group.knowledge_point_id, group]));
  const edits = new Map(previous.flatMap((g) => g.drafts.map((d) => [d.temp_id, d] as const)));
  const active = ["queued", "running"].includes(review.job.status);
  return review.plan.items.flatMap((item) => {
    const id = item.knowledge_point_id;
    const state = states.get(id);
    const group = groups.get(id);
    if (!state || (!group && active)) return [];
    const existing = state.draftQuestions.length;
    const drafts = toEditableDrafts(group?.drafts ?? [], existing, item.missing_count)
      .map((draft) => edits.get(draft.temp_id) ?? draft);
    return [{
      knowledge_point_id: id,
      knowledge_point_title: state.rec.knowledge_point_title,
      rec: state.rec,
      missingCount: item.missing_count,
      existingDraftCount: existing,
      drafts,
      skipped: group?.skipped ?? 0,
      error: group?.error || (drafts.length < item.missing_count ? "此知识点尚未补齐。" : ""),
    }];
  });
}
