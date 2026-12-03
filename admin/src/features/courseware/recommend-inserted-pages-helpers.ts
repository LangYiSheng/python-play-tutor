import {
  type AiDraftQuestion,
  type ApplyRecommendationItem,
  type ApproveAndInsertPayload,
  type ApprovedQuestionInput,
  type InsertedPageQuestion,
  type InsertedPageRecommendation,
} from "@/lib/material-blocks-api";
import {
  normalizeDraftAnswer,
  validateAndNormalizeDraft,
  type EditableAiDraft,
} from "./inserted-page-dialogs";

export interface BankDraftQuestionItem {
  type: "bank";
  key: string;
  question: InsertedPageQuestion;
}

export interface AiReviewedDraftQuestionItem {
  type: "ai_reviewed";
  key: string;
  tempId: string;
  approved: ApprovedQuestionInput;
  rawDraft: EditableAiDraft;
}

export type DraftQuestionItem = BankDraftQuestionItem | AiReviewedDraftQuestionItem;

export interface KpDraftState {
  kpId: number;
  rec: InsertedPageRecommendation;
  targetCount: number;
  draftQuestions: DraftQuestionItem[];
}

export interface BatchEditableGroup {
  knowledge_point_id: number;
  knowledge_point_title: string;
  rec: InsertedPageRecommendation;
  missingCount: number;
  existingDraftCount: number;
  drafts: EditableAiDraft[];
  skipped: number;
  error: string;
}

export interface SelectedEmptyTarget {
  kpId: number;
  rec: InsertedPageRecommendation;
  state: KpDraftState;
  missingCount: number;
}

export const NO_EMPTY_SLOT_AI_HINT =
  "当前已选知识点暂无空位（调大题数或删除题目留出空位后可 AI 补全）";
export const BATCH_LIMIT = 100;
export const AMBIGUOUS_PAGE_HINT = "该知识点已有多个插页，请先在插页列表中清理重复项后再更新。";

export function clampTargetCount(value: number): number {
  if (!Number.isFinite(value)) return 2;
  return Math.max(1, Math.min(5, Math.round(value)));
}

export function shuffleCopy<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function toBankDraftItem(question: InsertedPageQuestion): BankDraftQuestionItem {
  return {
    type: "bank",
    key: `bank:${question.id}`,
    question,
  };
}

export function getCandidatePool(rec: InsertedPageRecommendation): InsertedPageQuestion[] {
  const rawSource =
    rec.candidate_questions ?? [
      ...(rec.existing_questions ?? []),
      ...(rec.recommended_questions ?? []),
    ];
  const seen = new Set<string>();
  const pool: InsertedPageQuestion[] = [];
  for (const q of rawSource) {
    if (q && q.id && !seen.has(q.id)) {
      seen.add(q.id);
      pool.push(q);
    }
  }
  return pool;
}

export function getUsedBankIds(draftQuestions: readonly DraftQuestionItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of draftQuestions) {
    if (item.type === "bank") {
      ids.add(item.question.id);
    }
  }
  return ids;
}

export function getUnusedCandidates(
  rec: InsertedPageRecommendation,
  draftQuestions: readonly DraftQuestionItem[],
): InsertedPageQuestion[] {
  const usedIds = getUsedBankIds(draftQuestions);
  return getCandidatePool(rec).filter((q) => !usedIds.has(q.id));
}

export function otherSelectedBankIds(
  drafts: Map<number, KpDraftState>,
  selected: Set<number>,
  kpId: number,
): Set<string> {
  const occupied = new Set<string>();
  for (const id of selected) {
    if (id === kpId) continue;
    for (const item of drafts.get(id)?.draftQuestions ?? []) {
      if (item.type === "bank") occupied.add(item.question.id);
    }
  }
  return occupied;
}

export function preferUnshared(
  pool: InsertedPageQuestion[],
  occupied: Set<string>,
): InsertedPageQuestion[] {
  return [...pool.filter((q) => !occupied.has(q.id)), ...pool.filter((q) => occupied.has(q.id))];
}

export function bankFirst(questions: DraftQuestionItem[]): DraftQuestionItem[] {
  return [
    ...questions.filter((q) => q.type === "bank"),
    ...questions.filter((q) => q.type === "ai_reviewed"),
  ];
}

export function rerollKpDraftQuestions(
  rec: InsertedPageRecommendation,
  currentQuestions: readonly DraftQuestionItem[],
  targetCount: number,
  occupied: Set<string>,
): DraftQuestionItem[] {
  const keptAi = currentQuestions
    .filter((item): item is AiReviewedDraftQuestionItem => item.type === "ai_reviewed")
    .slice(0, targetCount);
  const bankSlots = Math.max(0, targetCount - keptAi.length);
  if (bankSlots === 0) return keptAi;

  const pool = getCandidatePool(rec);
  if (pool.length === 0) return keptAi;

  const prevBankIds = getUsedBankIds(currentQuestions);
  const unused = shuffleCopy(pool.filter((q) => !prevBankIds.has(q.id)));
  const used = shuffleCopy(pool.filter((q) => prevBankIds.has(q.id)));
  const picked = preferUnshared([...unused, ...used], occupied)
    .slice(0, bankSlots)
    .map(toBankDraftItem);
  return [...picked, ...keptAi];
}

export function pageFields(rec: InsertedPageRecommendation, defaultRequired: boolean) {
  const existing = rec.existing_page_id != null;
  return {
    ...(existing ? { inserted_page_id: rec.existing_page_id } : {}),
    title:
      (existing && rec.existing_title) || rec.title || `${rec.knowledge_point_title} · 随堂练习`,
    after_page_no: (existing ? rec.existing_after_page_no : null) ?? rec.after_page_no,
    review_page_no:
      (existing ? rec.existing_review_page_no : null) ??
      rec.review_page_no ??
      rec.pages[0] ??
      rec.after_page_no,
    required: (existing ? rec.existing_required : null) ?? defaultRequired,
    knowledge_point_id: rec.knowledge_point_id,
  };
}

export function buildApprovedPagePayload(
  rec: InsertedPageRecommendation,
  questions: readonly DraftQuestionItem[],
  defaultRequired: boolean,
): ApproveAndInsertPayload {
  return {
    ...pageFields(rec, defaultRequired),
    existing_question_ids: [...getUsedBankIds(questions)],
    approved_questions: questions.flatMap((item) =>
      item.type === "ai_reviewed" ? [item.approved] : [],
    ),
  };
}

export function buildApplyRecommendationItem(
  rec: InsertedPageRecommendation,
  questions: readonly DraftQuestionItem[],
  defaultRequired: boolean,
): ApplyRecommendationItem {
  return {
    ...pageFields(rec, defaultRequired),
    question_ids: [...getUsedBankIds(questions)],
  };
}

export function buildInitialRecommendationDrafts(
  recs: readonly InsertedPageRecommendation[],
  normalizedQpp: number,
): {
  initialDraftMap: Map<number, KpDraftState>;
  initialSelected: Set<number>;
} {
  const initialSelected = new Set<number>();
  const initialDraftMap = new Map<number, KpDraftState>();

  for (const rec of recs) {
    const hasExistingQuestions =
      rec.already_exists &&
      Array.isArray(rec.existing_questions) &&
      rec.existing_questions.length > 0;
    const baseQuestions = hasExistingQuestions
      ? rec.existing_questions!
      : (rec.recommended_questions ?? []);
    const targetCount = hasExistingQuestions
      ? clampTargetCount(rec.existing_questions!.length)
      : normalizedQpp;

    initialDraftMap.set(rec.knowledge_point_id, {
      kpId: rec.knowledge_point_id,
      rec,
      targetCount,
      draftQuestions: baseQuestions.slice(0, targetCount).map(toBankDraftItem),
    });

    if (
      !rec.ambiguous_existing_pages &&
      !rec.already_exists &&
      (rec.recommended_questions?.length ?? 0) > 0
    ) {
      initialSelected.add(rec.knowledge_point_id);
    }
  }

  return { initialDraftMap, initialSelected };
}

export function applyGlobalTargetCount(
  prev: Map<number, KpDraftState>,
  selectedKpIds: Set<number>,
  nextCount: number,
): Map<number, KpDraftState> {
  const next = new Map(prev);
  for (const [kpId, state] of prev.entries()) {
    if (state.draftQuestions.length > nextCount) {
      next.set(kpId, {
        ...state,
        targetCount: nextCount,
        draftQuestions: state.draftQuestions.slice(0, nextCount),
      });
    } else if (state.draftQuestions.length < nextCount) {
      const needed = nextCount - state.draftQuestions.length;
      const unused = preferUnshared(
        shuffleCopy(getUnusedCandidates(state.rec, state.draftQuestions)),
        otherSelectedBankIds(next, selectedKpIds, kpId),
      );
      const appended = unused.slice(0, needed).map(toBankDraftItem);
      next.set(kpId, {
        ...state,
        targetCount: nextCount,
        draftQuestions: bankFirst([...state.draftQuestions, ...appended]),
      });
    } else {
      next.set(kpId, { ...state, targetCount: nextCount });
    }
  }
  return next;
}

export function toEditableDrafts(
  drafts: AiDraftQuestion[],
  existingDraftCount: number,
  missingCount: number,
): EditableAiDraft[] {
  const maxSlots = Math.max(0, Math.min(missingCount, 5 - existingDraftCount));
  return drafts.map((item, idx) => ({
    ...item,
    options: Array.isArray(item.options) ? item.options.map((o) => String(o).trim()) : [],
    answer: normalizeDraftAnswer(item),
    explanation: item.explanation ?? "",
    selected: idx < maxSlots,
  }));
}

export function applyBatchOptionEdit(
  draft: EditableAiDraft,
  optIndex: number,
  nextValue: string,
): EditableAiDraft {
  const prevVal = draft.options[optIndex];
  const nextOptions = draft.options.map((opt, idx) => (idx === optIndex ? nextValue : opt));
  let nextAnswer = draft.answer;
  if (prevVal !== undefined && prevVal.trim().length > 0) {
    if (draft.kind === "single_choice" && typeof draft.answer === "string" && draft.answer === prevVal) {
      nextAnswer = nextValue;
    } else if (draft.kind === "multiple_choice" && Array.isArray(draft.answer)) {
      nextAnswer = draft.answer.map((a) => (a === prevVal ? nextValue : a));
    }
  }
  return { ...draft, options: nextOptions, answer: nextAnswer };
}

export function collectReviewedQuestionsByKp(
  batchGroups: readonly BatchEditableGroup[],
  kpDrafts: Map<number, KpDraftState>,
  selectedKpIds: Set<number>,
): {
  adoptedByKp: Map<number, AiReviewedDraftQuestionItem[]>;
  error: string | null;
} {
  const adoptedByKp = new Map<number, AiReviewedDraftQuestionItem[]>();
  for (const group of batchGroups) {
    const state = kpDrafts.get(group.knowledge_point_id);
    if (!state || !selectedKpIds.has(state.kpId) || state.rec.ambiguous_existing_pages) continue;
    const slots = Math.max(0, state.targetCount - state.draftQuestions.length);
    const selectedDrafts = group.drafts.filter((d) => d.selected).slice(0, slots);
    if (selectedDrafts.length === 0) continue;
    const verifiedItems: AiReviewedDraftQuestionItem[] = [];
    for (let i = 0; i < selectedDrafts.length; i += 1) {
      const draft = selectedDrafts[i];
      const checked = validateAndNormalizeDraft(draft);
      if (checked.error || !checked.question) {
        return {
          adoptedByKp,
          error: `「${group.knowledge_point_title}」第 ${i + 1} 道已勾选题目未通过校验：${checked.error ?? "题目格式无效"}`,
        };
      }
      verifiedItems.push({
        type: "ai_reviewed",
        key: `ai:${draft.temp_id}:${Date.now()}:${i}`,
        tempId: draft.temp_id,
        approved: checked.question,
        rawDraft: { ...draft },
      });
    }
    adoptedByKp.set(group.knowledge_point_id, verifiedItems);
  }
  return { adoptedByKp, error: null };
}

export interface KpBaselineSnapshot {
  selected: boolean;
  targetCount: number;
  questionSig: string;
}

export function serializeDraftQuestions(questions: readonly DraftQuestionItem[]): string {
  return JSON.stringify(
    questions.map((q) =>
      q.type === "bank"
        ? `bank:${q.question.id}`
        : `ai:${q.tempId}:${JSON.stringify(q.approved)}`,
    ),
  );
}

export function buildBaselineByKp(
  draftMap: Map<number, KpDraftState>,
  selectedSet: Set<number>,
): Map<number, KpBaselineSnapshot> {
  const out = new Map<number, KpBaselineSnapshot>();
  for (const [kpId, state] of draftMap.entries()) {
    out.set(kpId, {
      selected: selectedSet.has(kpId),
      targetCount: state.targetCount,
      questionSig: serializeDraftQuestions(state.draftQuestions),
    });
  }
  return out;
}

export function isMainPlanDirty(
  draftMap: Map<number, KpDraftState>,
  selectedSet: Set<number>,
  defaultRequired: boolean,
  questionsPerPage: string,
  baselineByKp: Map<number, KpBaselineSnapshot> | null,
): boolean {
  if (!baselineByKp) return false;
  if (defaultRequired !== false) return true;
  if (draftMap.size > 0 && questionsPerPage !== "2") return true;
  if (draftMap.size !== baselineByKp.size) return true;
  for (const [kpId, state] of draftMap.entries()) {
    const base = baselineByKp.get(kpId);
    if (!base) return true;
    if (selectedSet.has(kpId) !== base.selected) return true;
    if (state.targetCount !== base.targetCount) return true;
    if (serializeDraftQuestions(state.draftQuestions) !== base.questionSig) return true;
  }
  return false;
}

export function hasUnsavedChangesOutsideKp(
  excludeKpId: number,
  draftMap: Map<number, KpDraftState>,
  selectedSet: Set<number>,
  defaultRequired: boolean,
  baselineByKp: Map<number, KpBaselineSnapshot> | null,
  batchDraftEdited: boolean,
): boolean {
  if (batchDraftEdited || defaultRequired !== false) return true;
  if (!baselineByKp) return false;
  for (const [kpId, state] of draftMap.entries()) {
    if (kpId === excludeKpId) continue;
    if (state.draftQuestions.some((q) => q.type === "ai_reviewed")) return true;
    const base = baselineByKp.get(kpId);
    if (!base) return true;
    if (selectedSet.has(kpId) !== base.selected) return true;
    if (state.targetCount !== base.targetCount) return true;
    if (serializeDraftQuestions(state.draftQuestions) !== base.questionSig) return true;
  }
  return false;
}
