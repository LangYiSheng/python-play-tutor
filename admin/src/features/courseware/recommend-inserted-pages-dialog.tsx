import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Dices,
  FileText,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { DialogSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pageRanges } from "@/features/content-workspace/graph-layout";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import { errorMessage } from "@/lib/api";
import { requestId as createRequestId } from "@/lib/course-packages";
import {
  materialBlocksApi,
  objectiveKindLabel,
  type AiDraftDifficulty,
  type AiDraftQuestion,
  type ApplyRecommendationItem,
  type ApproveAndInsertPayload,
  type ApprovedQuestionInput,
  type BatchAiDraftTarget,
  type InsertedPageItem,
  type InsertedPageQuestion,
  type InsertedPageRecommendation,
  type RecommendInsertedPagesResponse,
} from "@/lib/material-blocks-api";
import {
  DIFFICULTY_LABELS,
  NO_CHAPTER_AI_HINT,
  normalizeDraftAnswer,
  validateAndNormalizeDraft,
  type EditableAiDraft,
} from "./inserted-page-dialogs";

interface BankDraftQuestionItem {
  type: "bank";
  key: string;
  question: InsertedPageQuestion;
}

interface AiReviewedDraftQuestionItem {
  type: "ai_reviewed";
  key: string;
  tempId: string;
  approved: ApprovedQuestionInput;
  rawDraft: EditableAiDraft;
}

type DraftQuestionItem = BankDraftQuestionItem | AiReviewedDraftQuestionItem;

interface KpDraftState {
  kpId: number;
  rec: InsertedPageRecommendation;
  targetCount: number;
  draftQuestions: DraftQuestionItem[];
}

interface BatchEditableGroup {
  knowledge_point_id: number;
  knowledge_point_title: string;
  rec: InsertedPageRecommendation;
  missingCount: number;
  existingDraftCount: number;
  drafts: EditableAiDraft[];
  skipped: number;
  error: string;
}

const NO_EMPTY_SLOT_AI_HINT =
  "当前已选知识点暂无空位（调大题数或删除题目留出空位后可 AI 补全）";
const BATCH_LIMIT = 100;
const AMBIGUOUS_PAGE_HINT = "该知识点已有多个插页，请先在插页列表中清理重复项后再更新。";

function clampTargetCount(value: number): number {
  if (!Number.isFinite(value)) return 2;
  return Math.max(1, Math.min(5, Math.round(value)));
}

function shuffleCopy<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function toBankDraftItem(question: InsertedPageQuestion): BankDraftQuestionItem {
  return {
    type: "bank",
    key: `bank:${question.id}`,
    question,
  };
}

function getCandidatePool(rec: InsertedPageRecommendation): InsertedPageQuestion[] {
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

function getUsedBankIds(draftQuestions: readonly DraftQuestionItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of draftQuestions) {
    if (item.type === "bank") {
      ids.add(item.question.id);
    }
  }
  return ids;
}

function getUnusedCandidates(
  rec: InsertedPageRecommendation,
  draftQuestions: readonly DraftQuestionItem[],
): InsertedPageQuestion[] {
  const usedIds = getUsedBankIds(draftQuestions);
  return getCandidatePool(rec).filter((q) => !usedIds.has(q.id));
}

function otherSelectedBankIds(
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

function preferUnshared(pool: InsertedPageQuestion[], occupied: Set<string>) {
  return [...pool.filter((q) => !occupied.has(q.id)), ...pool.filter((q) => occupied.has(q.id))];
}

function bankFirst(questions: DraftQuestionItem[]) {
  return [...questions.filter((q) => q.type === "bank"), ...questions.filter((q) => q.type === "ai_reviewed")];
}

function rerollKpDraftQuestions(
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
  const picked = preferUnshared([...unused, ...used], occupied).slice(0, bankSlots).map(toBankDraftItem);
  return [...picked, ...keptAi];
}

function pageFields(rec: InsertedPageRecommendation, defaultRequired: boolean) {
  const existing = rec.existing_page_id != null;
  return {
    ...(existing ? { inserted_page_id: rec.existing_page_id } : {}),
    title: (existing && rec.existing_title) || rec.title || `${rec.knowledge_point_title} · 随堂练习`,
    after_page_no: (existing ? rec.existing_after_page_no : null) ?? rec.after_page_no,
    review_page_no: (existing ? rec.existing_review_page_no : null) ?? rec.review_page_no ?? rec.pages[0] ?? rec.after_page_no,
    required: (existing ? rec.existing_required : null) ?? defaultRequired,
    knowledge_point_id: rec.knowledge_point_id,
  };
}

export function RecommendInsertedPagesDialog({
  open,
  singleAiOpen = false,
  onOpenChange,
  courseId,
  materialId,
  canUseAi = true,
  onApplied,
  onTriggerAi,
}: {
  open: boolean;
  singleAiOpen?: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: number;
  materialId: number;
  canUseAi?: boolean;
  onApplied: (items: InsertedPageItem[]) => void;
  onTriggerAi: (rec: InsertedPageRecommendation, defaultRequired: boolean) => void;
}) {
  const [questionsPerPage, setQuestionsPerPage] = useState("2");
  const [defaultRequired, setDefaultRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RecommendInsertedPagesResponse | null>(null);
  const [kpDrafts, setKpDrafts] = useState<Map<number, KpDraftState>>(() => new Map());
  const [selectedKpIds, setSelectedKpIds] = useState<Set<number>>(() => new Set());

  const [viewMode, setViewMode] = useState<"recommend" | "batch-review">("recommend");
  const [batchDifficulty, setBatchDifficulty] = useState<AiDraftDifficulty>("balanced");
  const [batchGenerating, setBatchGenerating] = useState(false);
  const [retryingKpId, setRetryingKpId] = useState<number | null>(null);
  const [batchGroups, setBatchGroups] = useState<BatchEditableGroup[]>([]);
  const loadGenRef = useRef(0);
  const batchGenRef = useRef(0);
  const confirmationId = useRef<string | null>(null);

  useLayoutEffect(() => {
    confirmationId.current = null;
  }, [kpDrafts, selectedKpIds, batchGroups, defaultRequired, batchDifficulty, questionsPerPage]);

  function getConfirmationId() {
    return confirmationId.current ??= crypto.randomUUID?.() ?? createRequestId();
  }

  const returnToRecommendations = useCallback(() => {
    ++batchGenRef.current;
    setBatchGroups([]);
    setBatchGenerating(false);
    setRetryingKpId(null);
    setError("");
    setViewMode("recommend");
  }, []);

  const loadRecommendations = useCallback(
    async (normalizedQpp: number, generation: number) => {
      try {
        const res = await materialBlocksApi.recommend(courseId, materialId, {
          questions_per_page: normalizedQpp,
          randomize: true,
        });
        if (generation !== loadGenRef.current) return;
        setResult(res);
        const recs = res.recommendations ?? [];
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

          if (!rec.ambiguous_existing_pages && !rec.already_exists && (rec.recommended_questions?.length ?? 0) > 0) {
            initialSelected.add(rec.knowledge_point_id);
          }
        }

        setKpDrafts(initialDraftMap);
        setSelectedKpIds(initialSelected);
      } catch (e) {
        if (generation === loadGenRef.current) setError(errorMessage(e));
      } finally {
        if (generation === loadGenRef.current) setLoading(false);
      }
    },
    [courseId, materialId],
  );

  useLayoutEffect(() => {
    const generation = ++loadGenRef.current;
    returnToRecommendations();
    setResult(null);
    setKpDrafts(new Map());
    setSelectedKpIds(new Set());
    setLoading(open);
    if (open) {
      setQuestionsPerPage("2");
      setDefaultRequired(false);
      void loadRecommendations(2, generation);
    }
    return () => {
      ++loadGenRef.current;
      ++batchGenRef.current;
    };
  }, [open, loadRecommendations, returnToRecommendations]);

  const recommendations = useMemo(() => result?.recommendations ?? [], [result]);

  const selectable = recommendations.filter((rec) => !rec.ambiguous_existing_pages);
  const allSelected = selectable.length > 0 && selectedKpIds.size === selectable.length;
  const someSelected = selectedKpIds.size > 0 && !allSelected;

  const selectedStates = useMemo(() => {
    const list: KpDraftState[] = [];
    for (const rec of recommendations) {
      if (!selectedKpIds.has(rec.knowledge_point_id)) continue;
      const state = kpDrafts.get(rec.knowledge_point_id);
      if (state) list.push(state);
    }
    return list;
  }, [recommendations, selectedKpIds, kpDrafts]);

  const zeroQuestionSelectedStates = useMemo(
    () => selectedStates.filter((state) => state.draftQuestions.length === 0),
    [selectedStates],
  );

  const selectedExistingPageCount = useMemo(
    () => selectedStates.filter((state) => state.rec.already_exists).length,
    [selectedStates],
  );

  const selectedAiQuestionCount = useMemo(
    () =>
      selectedStates.reduce(
        (sum, state) =>
          sum + state.draftQuestions.filter((item) => item.type === "ai_reviewed").length,
        0,
      ),
    [selectedStates],
  );

  const selectedEmptyTargets = useMemo(() => {
    const targets: Array<{
      kpId: number;
      rec: InsertedPageRecommendation;
      state: KpDraftState;
      missingCount: number;
    }> = [];
    for (const state of selectedStates) {
      const missingCount = state.targetCount - state.draftQuestions.length;
      if (missingCount >= 1) {
        targets.push({
          kpId: state.kpId,
          rec: state.rec,
          state,
          missingCount,
        });
      }
    }
    return targets;
  }, [selectedStates]);

  const totalMissingInSelected = useMemo(
    () => selectedEmptyTargets.reduce((sum, item) => sum + item.missingCount, 0),
    [selectedEmptyTargets],
  );

  const batchValidationMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof validateAndNormalizeDraft>>();
    for (const group of batchGroups) {
      for (const draft of group.drafts) {
        map.set(draft.temp_id, validateAndNormalizeDraft(draft));
      }
    }
    return map;
  }, [batchGroups]);

  const batchSummary = useMemo(() => {
    let totalDrafts = 0;
    let selectedDraftCount = 0;
    let invalidSelectedCount = 0;
    let overLimitGroups = 0;
    const activeKpIds = new Set<number>();

    for (const group of batchGroups) {
      totalDrafts += group.drafts.length;
      const chosen = group.drafts.filter((d) => d.selected);
      selectedDraftCount += chosen.length;
      if (chosen.length > 0) {
        activeKpIds.add(group.knowledge_point_id);
        if (group.existingDraftCount + chosen.length > 5) {
          overLimitGroups += 1;
        }
        for (const d of chosen) {
          if (batchValidationMap.get(d.temp_id)?.error) invalidSelectedCount += 1;
        }
      }
    }

    for (const state of selectedStates) {
      if (state.draftQuestions.length > 0) {
        activeKpIds.add(state.kpId);
      }
    }

    return {
      totalDrafts,
      selectedDraftCount,
      invalidSelectedCount,
      overLimitGroups,
      totalPageCount: activeKpIds.size,
    };
  }, [batchGroups, batchValidationMap, selectedStates]);

  function handleToggleSelectAll() {
    if (allSelected) {
      setSelectedKpIds(new Set());
    } else {
      setSelectedKpIds(new Set(selectable.map((rec) => rec.knowledge_point_id)));
    }
  }

  function toggleRec(kpId: number, checked: boolean) {
    setSelectedKpIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(kpId);
      else next.delete(kpId);
      return next;
    });
  }

  function handleGlobalQuestionsPerPageChange(value: string) {
    const parsed = Number(value);
    if (!value || !Number.isInteger(parsed) || parsed < 1 || parsed > 5) return;
    if (viewMode !== "recommend") return;
    const nextCount = clampTargetCount(parsed);
    setQuestionsPerPage(String(nextCount));
    setKpDrafts((prev) => {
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
    });
  }

  function updateSingleKpTargetCount(kpId: number, rawCount: number) {
    const nextCount = clampTargetCount(rawCount);
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current || current.targetCount === nextCount) return prev;
      const next = new Map(prev);
      next.set(kpId, {
        ...current,
        targetCount: nextCount,
        draftQuestions:
          current.draftQuestions.length > nextCount
            ? current.draftQuestions.slice(0, nextCount)
            : current.draftQuestions,
      });
      return next;
    });
  }

  function removeQuestionFromKp(kpId: number, index: number) {
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current || index < 0 || index >= current.draftQuestions.length) return prev;
      const next = new Map(prev);
      next.set(kpId, {
        ...current,
        draftQuestions: current.draftQuestions.filter((_, idx) => idx !== index),
      });
      return next;
    });
  }

  function replaceQuestionInKp(kpId: number, index: number) {
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current || index < 0 || index >= current.draftQuestions.length) return prev;
      const unused = getUnusedCandidates(current.rec, current.draftQuestions);
      if (unused.length === 0) return prev;
      const replacement = preferUnshared(shuffleCopy(unused), otherSelectedBankIds(prev, selectedKpIds, kpId))[0];
      const nextQuestions = [...current.draftQuestions];
      nextQuestions[index] = toBankDraftItem(replacement);
      const next = new Map(prev);
      next.set(kpId, {
        ...current,
        draftQuestions: bankFirst(nextQuestions),
      });
      return next;
    });
  }

  function fillEmptySlotsFromBank(kpId: number) {
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current) return prev;
      const missing = current.targetCount - current.draftQuestions.length;
      if (missing <= 0) return prev;
      const unused = preferUnshared(
        shuffleCopy(getUnusedCandidates(current.rec, current.draftQuestions)),
        otherSelectedBankIds(prev, selectedKpIds, kpId),
      );
      if (unused.length === 0) return prev;
      const appended = unused.slice(0, missing).map(toBankDraftItem);
      const next = new Map(prev);
      next.set(kpId, {
        ...current,
        draftQuestions: bankFirst([...current.draftQuestions, ...appended]),
      });
      return next;
    });
  }

  function rerollSingleKp(kpId: number) {
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current) return prev;
      const next = new Map(prev);
      next.set(kpId, {
        ...current,
        draftQuestions: rerollKpDraftQuestions(
          current.rec,
          current.draftQuestions,
          current.targetCount,
          otherSelectedBankIds(prev, selectedKpIds, kpId),
        ),
      });
      return next;
    });
  }

  function rerollAllKps() {
    setKpDrafts((prev) => {
      const next = new Map(prev);
      for (const [kpId, state] of prev.entries()) {
        next.set(kpId, {
          ...state,
          draftQuestions: rerollKpDraftQuestions(
            state.rec,
            state.draftQuestions,
            state.targetCount,
            otherSelectedBankIds(next, selectedKpIds, kpId),
          ),
        });
      }
      return next;
    });
  }

  function toEditableDrafts(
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

  async function runBatchAi(targets = selectedEmptyTargets) {
    if (!canUseAi || batchGenerating || submitting || targets.length === 0) return;
    const generation = ++batchGenRef.current;
    setBatchGroups([]);
    if (targets.length > BATCH_LIMIT) {
      setError(`每次最多为 ${BATCH_LIMIT} 个知识点补题，请减少勾选数量。`);
      return;
    }
    setViewMode("batch-review");
    setBatchGenerating(true);
    setError("");

    const payloadItems: BatchAiDraftTarget[] = targets.map((target) => ({
      knowledge_point_id: target.kpId,
      page_nos: target.rec.pages.length > 0 ? target.rec.pages : undefined,
      after_page_no: target.rec.after_page_no,
      missing_count: target.missingCount,
    }));

    const targetMap = new Map(targets.map((t) => [t.kpId, t]));

    try {
      const res = await materialBlocksApi.aiDraftBatch(courseId, materialId, {
        items: payloadItems,
        difficulty: batchDifficulty,
      });
      if (generation !== batchGenRef.current) return;
      const groups: BatchEditableGroup[] = (res.groups ?? [])
        .map((g) => {
          const target = targetMap.get(g.knowledge_point_id);
          if (!target) return null;
          const existingDraftCount = target.state.draftQuestions.length;
          return {
            knowledge_point_id: g.knowledge_point_id,
            knowledge_point_title: g.knowledge_point_title || target.rec.knowledge_point_title,
            rec: target.rec,
            missingCount: target.missingCount,
            existingDraftCount,
            drafts: toEditableDrafts(g.drafts ?? [], existingDraftCount, target.missingCount),
            skipped: g.skipped ?? 0,
            error: g.error ?? "",
          };
        })
        .filter((g): g is BatchEditableGroup => g !== null);
      setBatchGroups(groups);
    } catch (e) {
      if (generation === batchGenRef.current) setError(errorMessage(e));
    } finally {
      if (generation === batchGenRef.current) setBatchGenerating(false);
    }
  }

  async function retrySingleGroup(group: BatchEditableGroup) {
    if (!canUseAi || batchGenerating || submitting || retryingKpId !== null) return;
    const generation = batchGenRef.current;
    setRetryingKpId(group.knowledge_point_id);
    setError("");
    try {
      const res = await materialBlocksApi.aiDraftBatch(courseId, materialId, {
        items: [
          {
            knowledge_point_id: group.knowledge_point_id,
            page_nos: group.rec.pages.length > 0 ? group.rec.pages : undefined,
            after_page_no: group.rec.after_page_no,
            missing_count: group.missingCount,
          },
        ],
        difficulty: batchDifficulty,
      });
      if (generation !== batchGenRef.current) return;
      const updated = res.groups?.find((g) => g.knowledge_point_id === group.knowledge_point_id);
      if (updated) {
        setBatchGroups((prev) =>
          prev.map((g) =>
            g.knowledge_point_id === group.knowledge_point_id
              ? {
                  ...g,
                  drafts: toEditableDrafts(
                    updated.drafts ?? [],
                    g.existingDraftCount,
                    g.missingCount,
                  ),
                  skipped: updated.skipped ?? 0,
                  error: updated.error ?? "",
                }
              : g,
          ),
        );
      }
    } catch (e) {
      if (generation === batchGenRef.current) setError(errorMessage(e));
    } finally {
      if (generation === batchGenRef.current) setRetryingKpId(null);
    }
  }

  function updateBatchDraft(
    kpId: number,
    tempId: string,
    updater: (draft: EditableAiDraft) => EditableAiDraft,
  ) {
    setBatchGroups((prev) =>
      prev.map((group) =>
        group.knowledge_point_id === kpId
          ? {
              ...group,
              drafts: group.drafts.map((d) => (d.temp_id === tempId ? updater(d) : d)),
            }
          : group,
      ),
    );
  }

  function updateBatchOption(kpId: number, tempId: string, optIndex: number, nextValue: string) {
    updateBatchDraft(kpId, tempId, (d) => {
      const prevVal = d.options[optIndex];
      const nextOptions = d.options.map((opt, idx) => (idx === optIndex ? nextValue : opt));
      let nextAnswer = d.answer;
      if (prevVal.trim().length > 0) {
        if (d.kind === "single_choice" && typeof d.answer === "string" && d.answer === prevVal) {
          nextAnswer = nextValue;
        } else if (d.kind === "multiple_choice" && Array.isArray(d.answer)) {
          nextAnswer = d.answer.map((a) => (a === prevVal ? nextValue : a));
        }
      }
      return { ...d, options: nextOptions, answer: nextAnswer };
    });
  }

  function reviewedQuestionsByKp() {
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
          setError(
            `「${group.knowledge_point_title}」第 ${i + 1} 道已勾选题目未通过校验：${checked.error ?? "题目格式无效"}`,
          );
          return;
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

    return adoptedByKp;
  }

  function adoptBatchApprovedToDraft() {
    if (submitting || batchGenerating) return;
    const adoptedByKp = reviewedQuestionsByKp();
    if (!adoptedByKp?.size) return;

    setKpDrafts((prev) => {
      const next = new Map(prev);
      for (const [kpId, newItems] of adoptedByKp.entries()) {
        const current = next.get(kpId);
        if (!current) continue;
        const slots = Math.max(0, current.targetCount - current.draftQuestions.length);
        next.set(kpId, {
          ...current,
          draftQuestions: [...current.draftQuestions, ...newItems.slice(0, slots)],
        });
      }
      return next;
    });

    returnToRecommendations();
  }

  async function applyBatchApprovedDirectly() {
    if (submitting || batchGenerating) return;
    const reviewed = reviewedQuestionsByKp();
    if (!reviewed?.size) return;
    const payloadItems: ApproveAndInsertPayload[] = [];
    let totalNewAiCount = 0;
    for (const { kpId, rec, draftQuestions } of selectedStates) {
      const questions = [...draftQuestions, ...(reviewed.get(kpId) ?? [])];
      if (!questions.length) continue;
      const item = approvedPage(rec, questions);
      payloadItems.push(item);
      totalNewAiCount += item.approved_questions.length;
    }
    if (exceedsSaveLimit(payloadItems.length)) return;

    setSubmitting(true);
    setError("");
    try {
      const res = await materialBlocksApi.approveAndInsertBatch(courseId, materialId, payloadItems, getConfirmationId());
      toast.add({
        title: `已审核通过 ${res.created_questions?.length ?? totalNewAiCount} 道 AI 新题，并落库 ${res.created_pages?.length ?? payloadItems.length} 页随堂练习`,
        type: "success",
      });
      onApplied(res.items ?? []);
      onOpenChange(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  function exceedsSaveLimit(count: number) {
    if (count <= BATCH_LIMIT) return false;
    setError(`每次最多保存 ${BATCH_LIMIT} 个插页，请减少勾选数量。`);
    return true;
  }

  function approvedPage(rec: InsertedPageRecommendation, questions: DraftQuestionItem[]) {
    return {
      ...pageFields(rec, defaultRequired),
      existing_question_ids: [...getUsedBankIds(questions)],
      approved_questions: questions.flatMap((item) => item.type === "ai_reviewed" ? [item.approved] : []),
    };
  }

  async function handleSubmitMainDraft() {
    if (submitting || selectedStates.length === 0) return;
    if (exceedsSaveLimit(selectedStates.length)) return;
    if (zeroQuestionSelectedStates.length > 0) {
      const names = zeroQuestionSelectedStates
        .map((s) => s.rec.knowledge_point_title)
        .join("、");
      setError(`已选知识点「${names}」当前为 0 题（随堂练习每页需 1–5 题），请先补题或取消勾选。`);
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      if (selectedAiQuestionCount > 0) {
        const payloadItems: ApproveAndInsertPayload[] = selectedStates.map(
          ({ rec, draftQuestions }) => approvedPage(rec, draftQuestions),
        );
        const res = await materialBlocksApi.approveAndInsertBatch(
          courseId,
          materialId,
          payloadItems,
          getConfirmationId(),
        );
        toast.add({
          title: `已审核通过 ${res.created_questions?.length ?? selectedAiQuestionCount} 道 AI 新题，并落库 ${res.created_pages?.length ?? payloadItems.length} 页随堂练习`,
          type: "success",
        });
        onApplied(res.items ?? []);
        onOpenChange(false);
      } else {
        const items: ApplyRecommendationItem[] = selectedStates.map(({ rec, draftQuestions }) => ({
          ...pageFields(rec, defaultRequired),
          question_ids: [...getUsedBankIds(draftQuestions)],
        }));
        const res = await materialBlocksApi.applyRecommendations(courseId, materialId, items);
        toast.add({
          title:
            selectedExistingPageCount > 0
              ? `已批量保存 ${items.length} 页随堂练习`
              : `已批量创建 ${res.created?.length ?? items.length} 页随堂练习`,
          type: "success",
        });
        onApplied(res.items ?? []);
        onOpenChange(false);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  function renderAiTriggerButton(state: KpDraftState, label: string) {
    const currentBankQuestions = state.draftQuestions
      .filter((item): item is BankDraftQuestionItem => item.type === "bank")
      .map((item) => item.question);
    const recWithCurrentBank: InsertedPageRecommendation = {
      ...state.rec,
      recommended_questions: currentBankQuestions,
    };

    const button = (
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={!canUseAi || submitting || batchGenerating || state.rec.ambiguous_existing_pages}
        title={!canUseAi ? NO_CHAPTER_AI_HINT : undefined}
        onClick={() => {
          onTriggerAi(recWithCurrentBank, defaultRequired);
        }}
      >
        <Sparkles /> {label}
      </Button>
    );
    if (canUseAi) return button;
    return (
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex" title={NO_CHAPTER_AI_HINT} />}>
          {button}
        </TooltipTrigger>
        <TooltipContent>{NO_CHAPTER_AI_HINT}</TooltipContent>
      </Tooltip>
    );
  }

  function renderBatchAiButton() {
    const hasEmptyTargets = selectedEmptyTargets.length > 0;
    const label = hasEmptyTargets
      ? `批量 AI 补全题目（${selectedEmptyTargets.length} 个知识点，缺 ${totalMissingInSelected} 题）`
      : "批量 AI 补全题目";
    const disabled = !canUseAi || loading || busy || !hasEmptyTargets;
    const tooltipText = !canUseAi
      ? NO_CHAPTER_AI_HINT
      : !hasEmptyTargets
        ? NO_EMPTY_SLOT_AI_HINT
        : `仅为已勾选的 ${selectedEmptyTargets.length} 个知识点补齐 ${totalMissingInSelected} 个空位草稿`;

    const button = (
      <Button
        type="button"
        size="xs"
        variant={hasEmptyTargets && canUseAi ? "default" : "secondary"}
        disabled={disabled}
        title={tooltipText}
        onClick={() => void runBatchAi(selectedEmptyTargets)}
      >
        <Sparkles /> {label}
      </Button>
    );

    if (!disabled) return button;
    return (
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex" title={tooltipText} />}>
          {button}
        </TooltipTrigger>
        <TooltipContent>{tooltipText}</TooltipContent>
      </Tooltip>
    );
  }

  const busy = submitting || batchGenerating || retryingKpId !== null;
  const primarySubmitLabel = submitting
    ? "正在落库…"
    : selectedExistingPageCount > 0
      ? `批量保存插页（${selectedStates.length}）`
      : `批量创建插页（${selectedStates.length}）`;

  if (!open || singleAiOpen) {
    return <Dialog open={false} onOpenChange={onOpenChange} />;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[90vh] w-[min(94vw,68rem)] flex-col overflow-x-hidden sm:max-w-5xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle>
              {viewMode === "batch-review"
                ? "批量 AI 补全题目与审核"
                : "按知识点一键推荐随堂练习页"}
            </DialogTitle>
            <Badge
              variant="outline"
              className="h-5 border-primary/30 bg-primary/[0.04] px-2 text-[11px] font-normal text-primary"
            >
              本地临时草稿 · 确认后落库
            </Badge>
          </div>
          <DialogDescription>
            {viewMode === "batch-review"
              ? "逐题核对并编辑待审草稿；可先「采用已审题目到草稿」回工作台继续微调，或直接「审核通过并批量落库」。"
              : "弹窗内的勾选、题数设置、换题重摇与 AI 审校均为本地临时草稿，点「取消」或关闭不修改课件；确认无误后点击底部按钮一次性落库。"}
          </DialogDescription>
        </DialogHeader>

        {viewMode === "recommend" ? (
          <div key="recommend-workbench" className="flex min-h-0 flex-1 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/25 px-3.5 py-2.5 text-xs">
              {recommendations.length > 0 && (
                <>
                  <label className="flex cursor-pointer items-center gap-1.5 select-none">
                    <Checkbox
                      aria-label="全选知识点"
                      checked={allSelected}
                      indeterminate={someSelected}
                      disabled={loading || busy || !selectable.length}
                      onCheckedChange={handleToggleSelectAll}
                    />
                    <span className="font-medium text-foreground tabular-nums">
                      全选（已选 {selectedKpIds.size}/{selectable.length}）
                    </span>
                  </label>
                  <span aria-hidden="true" className="hidden h-4 w-px bg-border sm:inline-block" />
                </>
              )}

              <div className="flex items-center gap-1.5">
                <Label htmlFor="rec-qpp" className="text-xs font-medium">
                  每页推荐题数
                </Label>
                <SelectField
                  key="rec-qpp-select"
                  id="rec-qpp"
                  aria-label="每页推荐题数"
                  value={questionsPerPage}
                  disabled={loading || busy}
                  onValueChange={handleGlobalQuestionsPerPageChange}
                  className="h-7 w-24 text-xs"
                >
                  <option value="1">1 题 / 页</option>
                  <option value="2">2 题 / 页</option>
                  <option value="3">3 题 / 页</option>
                  <option value="4">4 题 / 页</option>
                  <option value="5">5 题 / 页</option>
                </SelectField>
              </div>

              <label className="flex cursor-pointer items-center gap-1.5 select-none">
                <Checkbox
                  checked={defaultRequired}
                  disabled={loading || busy}
                  onCheckedChange={(v) => setDefaultRequired(Boolean(v))}
                />
                <span>新插页默认设为必答</span>
              </label>

              <div className="ml-auto flex flex-wrap items-center gap-2">
                {recommendations.length > 0 && renderBatchAiButton()}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={loading || busy || recommendations.length === 0}
                  title="为全部知识点从各自题库候选池重新随机抽取题目（保留已审校 AI 题）"
                  onClick={rerollAllKps}
                >
                  <Dices /> 全部重摇
                </Button>
              </div>
            </div>

            <ErrorNotice message={error} />

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
              {loading ? (
                <DialogSkeleton rows={3} />
              ) : !result?.has_knowledge_points || recommendations.length === 0 ? (
                <Empty
                  title="本课件暂未关联知识点"
                  description="请先在「知识点」页签抽取本课件知识点，或使用「手动插入练习页」自行编排。"
                />
              ) : (
                recommendations.map((rec) => {
                  const state = kpDrafts.get(rec.knowledge_point_id);
                  if (!state) return null;

                  const checked = selectedKpIds.has(rec.knowledge_point_id);
                  const draftCount = state.draftQuestions.length;
                  const missingCount = Math.max(0, state.targetCount - draftCount);
                  const candidatePool = getCandidatePool(rec);
                  const unusedCandidates = getUnusedCandidates(rec, state.draftQuestions);
                  const effectiveBankTotal = Math.max(
                    rec.available_ready_count ?? 0,
                    candidatePool.length,
                  );
                  const showSingleAiSupplement =
                    rec.needs_ai_generation || effectiveBankTotal < state.targetCount;
                  const fields = pageFields(rec, defaultRequired);
                  const sec = rec.section?.trim() ? cleanGraphLabel(rec.section) : "";

                  return (
                    <div
                      key={rec.knowledge_point_id}
                      className={`rounded-xl border p-3.5 text-sm transition-colors ${
                        checked && draftCount === 0
                          ? "border-amber-400/70 bg-amber-50/20 dark:bg-amber-950/10"
                          : checked
                            ? "border-primary/50 bg-primary/[0.025]"
                            : "border-border bg-background"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <Checkbox
                            aria-label={`选择知识点「${rec.knowledge_point_title}」的推荐插页`}
                            checked={checked}
                            disabled={busy || rec.ambiguous_existing_pages}
                            onCheckedChange={(v) => toggleRec(rec.knowledge_point_id, Boolean(v))}
                          />
                          <span className="font-semibold text-foreground">
                            {fields.title}
                          </span>
                          {sec && (
                            <Badge variant="outline" className="max-w-full h-auto min-h-5 whitespace-normal break-words px-1.5 text-[10px]">
                              {sec}
                            </Badge>
                          )}
                          <Badge
                            variant="secondary"
                            className="max-w-full h-auto min-h-5 whitespace-normal break-words px-1.5 text-[10px] tabular-nums"
                          >
                            <FileText className="mr-0.5 size-2.5" /> 第 {pageRanges(rec.pages)} 页
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            插在第 {fields.after_page_no} 页后 · 回溯第 {fields.review_page_no} 页
                          </span>
                          {rec.already_exists && (
                            <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                              已配置
                            </Badge>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <span className="text-xs text-muted-foreground tabular-nums">
                            已配 {draftCount}/{state.targetCount} 题
                          </span>
                          <div className="inline-flex items-center rounded-md border bg-background">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              className="h-6 w-6 rounded-r-none border-0"
                              aria-label={`减少知识点「${rec.knowledge_point_title}」题数`}
                              title="减少 1 题"
                              disabled={busy || state.targetCount <= 1}
                              onClick={() =>
                                updateSingleKpTargetCount(
                                  rec.knowledge_point_id,
                                  state.targetCount - 1,
                                )
                              }
                            >
                              <Minus />
                            </Button>
                            <input
                              type="number"
                              min={1}
                              max={5}
                              aria-label={`知识点「${rec.knowledge_point_title}」题数`}
                              disabled={busy}
                              value={state.targetCount}
                              onChange={(e) => {
                                const parsed = Number(e.target.value);
                                if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
                                  updateSingleKpTargetCount(
                                    rec.knowledge_point_id,
                                    Math.round(parsed),
                                  );
                                }
                              }}
                              className="h-6 w-8 border-x bg-transparent text-center text-xs font-medium tabular-nums outline-none focus-visible:bg-muted/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              className="h-6 w-6 rounded-l-none border-0"
                              aria-label={`增加知识点「${rec.knowledge_point_title}」题数`}
                              title="增加 1 题"
                              disabled={busy || state.targetCount >= 5}
                              onClick={() =>
                                updateSingleKpTargetCount(
                                  rec.knowledge_point_id,
                                  state.targetCount + 1,
                                )
                              }
                            >
                              <Plus />
                            </Button>
                          </div>
                          <span
                            className="inline-flex"
                            title={
                              candidatePool.length === 0
                                ? "本知识点题库暂无候选题可重摇"
                                : undefined
                            }
                          >
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              aria-label={`重摇知识点「${rec.knowledge_point_title}」题目`}
                              title={
                                candidatePool.length === 0
                                  ? "本知识点题库暂无候选题可重摇"
                                  : "从本知识点题库候选池随机重抽题目（保留已审校 AI 题）"
                              }
                              disabled={busy || candidatePool.length === 0}
                              onClick={() => rerollSingleKp(rec.knowledge_point_id)}
                            >
                              <Dices /> 重摇
                            </Button>
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1.5 pl-6">
                        {rec.ambiguous_existing_pages && <p className="text-amber-700 dark:text-amber-300">{AMBIGUOUS_PAGE_HINT}</p>}
                        {draftCount > 0 && (
                          <ul className="space-y-1.5">
                            {state.draftQuestions.map((item, idx) => {
                              const itemKind =
                                item.type === "bank" ? item.question.kind : item.approved.kind;
                              const itemTitle =
                                item.type === "bank"
                                  ? item.question.title || item.question.prompt
                                  : item.approved.title || item.approved.prompt;
                              const itemPrompt =
                                item.type === "bank"
                                  ? item.question.prompt
                                  : item.approved.prompt;
                              const canReplace = unusedCandidates.length > 0;
                              const replaceTooltip = canReplace
                                ? `换一题（题库还有 ${unusedCandidates.length} 道候选题）`
                                : "暂无可替换候选题";

                              return (
                                <li
                                  key={item.key}
                                  className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5 text-xs"
                                >
                                  <span className="w-4 shrink-0 text-[11px] text-muted-foreground tabular-nums">
                                    {idx + 1}.
                                  </span>
                                  <Badge
                                    variant="outline"
                                    className="h-4.5 shrink-0 px-1 text-[10px]"
                                  >
                                    {objectiveKindLabel(itemKind)}
                                  </Badge>
                                  {item.type === "ai_reviewed" && (
                                    <Badge
                                      variant="secondary"
                                      className="h-4.5 shrink-0 border-emerald-500/35 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                                    >
                                      AI 已审校 · 待入库
                                    </Badge>
                                  )}
                                  <div
                                    className="min-w-0 flex-1 truncate"
                                    title={itemPrompt || itemTitle}
                                  >
                                    <span className="font-medium text-foreground">{itemTitle}</span>
                                    {itemPrompt && itemPrompt !== itemTitle && (
                                      <span className="ml-2 text-muted-foreground">
                                        {itemPrompt}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    <span
                                      className="inline-flex"
                                      title={!canReplace ? replaceTooltip : undefined}
                                    >
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="ghost"
                                        aria-label={`换一题（替换）：${itemTitle}`}
                                        title={replaceTooltip}
                                        disabled={busy || !canReplace}
                                        onClick={() =>
                                          replaceQuestionInKp(rec.knowledge_point_id, idx)
                                        }
                                      >
                                        <ArrowLeftRight /> 换一题
                                      </Button>
                                    </span>
                                    <Button
                                      type="button"
                                      size="icon-xs"
                                      variant="ghost"
                                      className="text-muted-foreground hover:text-destructive"
                                      aria-label={`删除题目：${itemTitle}`}
                                      title="从当前草稿移除此题（留出空位）"
                                      disabled={busy}
                                      onClick={() =>
                                        removeQuestionFromKp(rec.knowledge_point_id, idx)
                                      }
                                    >
                                      <Trash2 />
                                    </Button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {missingCount > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-amber-400/70 bg-amber-50/50 px-3 py-2 text-xs dark:bg-amber-950/20">
                            {draftCount === 0 && candidatePool.length === 0 ? (
                              <>
                                <span className="text-amber-800 dark:text-amber-200">
                                  空位 · 还缺 {missingCount} 题 ·{" "}
                                  {canUseAi
                                    ? "题库暂无就绪客观题（可勾选后用上方批量 AI 补全，或单点 AI 生题并采用）"
                                    : `题库暂无就绪客观题（${NO_CHAPTER_AI_HINT}）`}
                                </span>
                                {renderAiTriggerButton(state, "AI 生题并采用")}
                              </>
                            ) : unusedCandidates.length > 0 ? (
                              <>
                                <span className="text-amber-800 dark:text-amber-200">
                                  空位 · 还缺 {missingCount} 题（题库还有 {unusedCandidates.length}{" "}
                                  道候选题可补入，也可勾选后用上方 AI 补全）
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    aria-label={`从题库补入「${rec.knowledge_point_title}」题目`}
                                    disabled={busy}
                                    onClick={() => fillEmptySlotsFromBank(rec.knowledge_point_id)}
                                  >
                                    <Plus /> 从题库补入
                                  </Button>
                                  {rec.needs_ai_generation &&
                                    renderAiTriggerButton(state, "去 AI 补题")}
                                </div>
                              </>
                            ) : (
                              <>
                                <span className="text-amber-800 dark:text-amber-200">
                                  {showSingleAiSupplement
                                    ? canUseAi
                                      ? `空位 · 还缺 ${missingCount} 题（当前题库仅有 ${effectiveBankTotal} 道就绪题，少于设定题数，可用上方批量 AI 补全或单点去 AI 补题）`
                                      : `空位 · 还缺 ${missingCount} 题 · 当前题库仅有 ${effectiveBankTotal} 道就绪题（${NO_CHAPTER_AI_HINT}）`
                                    : `空位 · 还缺 ${missingCount} 题（可勾选本知识点后用上方批量 AI 补全）`}
                                </span>
                                {showSingleAiSupplement &&
                                  renderAiTriggerButton(state, "去 AI 补题")}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <DialogFooter className="items-center sm:justify-between">
              <div className="min-w-0 flex-1 text-xs">
                {zeroQuestionSelectedStates.length > 0 ? (
                  <p role="status" className="text-amber-700 dark:text-amber-300">
                    已选知识点「
                    {zeroQuestionSelectedStates
                      .map((s) => s.rec.knowledge_point_title)
                      .join("、")}
                    」尚未配置任何题目（每页需 1–5 题），请先 AI 补全、从题库补入或取消勾选。
                  </p>
                ) : selectedStates.length > 0 ? (
                  <p className="text-muted-foreground tabular-nums">
                    将落库 {selectedStates.length} 页随堂练习
                    {selectedExistingPageCount > 0
                      ? `（含更新已配置 ${selectedExistingPageCount} 页）`
                      : ""}
                    {selectedAiQuestionCount > 0
                      ? ` · 含 AI 已审校待入库 ${selectedAiQuestionCount} 道新题`
                      : ""}
                  </p>
                ) : (
                  <p className="text-muted-foreground">请至少勾选 1 个知识点插页后确认落库</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onOpenChange(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  disabled={
                    loading ||
                    busy ||
                    selectedStates.length === 0 ||
                    zeroQuestionSelectedStates.length > 0
                  }
                  onClick={() => void handleSubmitMainDraft()}
                >
                  <Check /> {primarySubmitLabel}
                </Button>
              </div>
            </DialogFooter>
          </div>
        ) : (
          <div key="batch-ai-review" className="flex min-h-0 flex-1 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/25 px-3.5 py-2.5 text-xs">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={returnToRecommendations}
              >
                <ArrowLeft /> 返回推荐方案
              </Button>
              <div className="flex items-center gap-1.5">
                <Label htmlFor="batch-ai-difficulty" className="text-xs font-medium">
                  题目难度
                </Label>
                <SelectField
                  key="batch-ai-difficulty-select"
                  id="batch-ai-difficulty"
                  aria-label="批量补题难度"
                  value={batchDifficulty}
                  disabled={busy}
                  onValueChange={(v) => {
                    if (v === "easy" || v === "balanced" || v === "hard") {
                      setBatchDifficulty(v);
                    }
                  }}
                  className="h-7 w-24 text-xs"
                >
                  {(Object.keys(DIFFICULTY_LABELS) as AiDraftDifficulty[]).map((key) => (
                    <option key={key} value={key}>
                      {DIFFICULTY_LABELS[key]}
                    </option>
                  ))}
                </SelectField>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="ml-auto"
                disabled={busy || selectedEmptyTargets.length === 0}
                onClick={() => void runBatchAi(selectedEmptyTargets)}
              >
                <RefreshCw /> {batchGenerating ? "正在批量生成…" : "重新批量生成"}
              </Button>
            </div>

            <ErrorNotice message={error} />

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
              {batchGenerating ? (
                <div className="space-y-2 py-2">
                  <p className="text-xs text-muted-foreground">
                    正在为已选的 {selectedEmptyTargets.length} 个知识点生成随堂补题草稿，请稍候…
                  </p>
                  <DialogSkeleton rows={3} />
                </div>
              ) : batchGroups.length === 0 ? (
                <Empty
                  title="尚未生成批量草稿"
                  description="点击上方「重新批量生成」为已勾选知识点的空位生成待审 AI 题目。"
                />
              ) : (
                batchGroups.map((group) => {
                  const chosenCount = group.drafts.filter((d) => d.selected).length;
                  const totalForKp = group.existingDraftCount + chosenCount;
                  const retrying = retryingKpId === group.knowledge_point_id;
                  return (
                    <section
                      key={group.knowledge_point_id}
                      className="space-y-2.5 rounded-xl border bg-background p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {group.knowledge_point_title}
                        </span>
                        <Badge
                          variant="secondary"
                          className="max-w-full h-auto min-h-5 whitespace-normal break-words px-1.5 text-[10px] tabular-nums"
                        >
                          第 {pageRanges(group.rec.pages)} 页
                        </Badge>
                        <span className="text-muted-foreground tabular-nums">
                          草稿已有 {group.existingDraftCount} 题 · 空位缺 {group.missingCount} 题 ·
                          已选新题 {chosenCount} 道（合并共 {totalForKp} / 5 题）
                        </span>
                        {group.error && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="ml-auto"
                            disabled={busy}
                            onClick={() => void retrySingleGroup(group)}
                          >
                            <RefreshCw /> {retrying ? "重试中…" : "重试此知识点"}
                          </Button>
                        )}
                      </div>

                      {group.error ? (
                        <p
                          role="alert"
                          className="rounded-md border border-destructive/40 bg-destructive/[0.04] px-2.5 py-2 text-xs text-destructive"
                        >
                          {group.error}
                        </p>
                      ) : group.drafts.length === 0 ? (
                        <p className="text-muted-foreground">本知识点未返回可用草稿。</p>
                      ) : (
                        group.drafts.map((draft, idx) => {
                          const validationError = draft.selected
                            ? (batchValidationMap.get(draft.temp_id)?.error ?? null)
                            : null;
                          return (
                            <div
                              key={draft.temp_id}
                              className={`space-y-2 rounded-lg border p-3 transition-colors ${
                                validationError
                                  ? "border-destructive bg-destructive/[0.03]"
                                  : draft.selected
                                    ? "border-primary/45 bg-background"
                                    : "border-border/70 bg-muted/20 opacity-70"
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <Checkbox
                                  aria-label={`勾选「${group.knowledge_point_title}」草稿 ${idx + 1}`}
                                  checked={draft.selected}
                                  disabled={submitting || (!draft.selected && chosenCount >= group.missingCount)}
                                  onCheckedChange={(v) =>
                                    updateBatchDraft(
                                      group.knowledge_point_id,
                                      draft.temp_id,
                                      (d) => ({
                                        ...d,
                                        selected: Boolean(v),
                                      }),
                                    )
                                  }
                                />
                                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                                  {objectiveKindLabel(draft.kind)}
                                </Badge>
                                <Input
                                  aria-label={`「${group.knowledge_point_title}」草稿 ${idx + 1} 标题`}
                                  className="h-7 min-w-40 flex-1 text-xs font-medium"
                                  value={draft.title}
                                  disabled={submitting}
                                  onChange={(e) =>
                                    updateBatchDraft(
                                      group.knowledge_point_id,
                                      draft.temp_id,
                                      (d) => ({
                                        ...d,
                                        title: e.target.value,
                                      }),
                                    )
                                  }
                                />
                              </div>

                              {validationError && (
                                <p role="alert" className="text-[11px] font-medium text-destructive">
                                  {validationError}
                                </p>
                              )}

                              <div className="space-y-1">
                                <Label
                                  htmlFor={`batch-prompt-${draft.temp_id}`}
                                  className="text-[11px] text-muted-foreground"
                                >
                                  题干
                                </Label>
                                <Textarea
                                  id={`batch-prompt-${draft.temp_id}`}
                                  rows={2}
                                  className="min-h-0 text-xs leading-relaxed"
                                  disabled={submitting}
                                  value={draft.prompt}
                                  onChange={(e) =>
                                    updateBatchDraft(
                                      group.knowledge_point_id,
                                      draft.temp_id,
                                      (d) => ({
                                        ...d,
                                        prompt: e.target.value,
                                      }),
                                    )
                                  }
                                />
                              </div>

                              {(draft.kind === "single_choice" ||
                                draft.kind === "multiple_choice") &&
                                draft.options.length > 0 && (
                                  <div className="space-y-1">
                                    <span className="text-[11px] text-muted-foreground">
                                      选项与参考答案
                                    </span>
                                    {draft.options.map((opt, optIdx) => {
                                      const trimmedOpt = opt.trim();
                                      const isCorrect =
                                        trimmedOpt.length > 0 &&
                                        (draft.kind === "single_choice"
                                          ? typeof draft.answer === "string" &&
                                            draft.answer.trim() === trimmedOpt
                                          : Array.isArray(draft.answer) &&
                                            draft.answer.some(
                                              (a) => String(a).trim() === trimmedOpt,
                                            ));
                                      return (
                                        <div key={optIdx} className="flex items-center gap-2">
                                          <Checkbox
                                            aria-label={`「${group.knowledge_point_title}」草稿 ${idx + 1} 选项 ${optIdx + 1} 设为正确答案`}
                                            checked={isCorrect}
                                            disabled={submitting || trimmedOpt.length === 0}
                                            onCheckedChange={(checked) =>
                                              updateBatchDraft(
                                                group.knowledge_point_id,
                                                draft.temp_id,
                                                (d) => {
                                                  if (d.kind === "single_choice") {
                                                    return { ...d, answer: checked ? opt : "" };
                                                  }
                                                  const curr = Array.isArray(d.answer)
                                                    ? d.answer
                                                    : [];
                                                  const nextAns = checked
                                                    ? Array.from(
                                                        new Set([
                                                          ...curr.filter(
                                                            (a) => a.trim() !== trimmedOpt,
                                                          ),
                                                          opt,
                                                        ]),
                                                      )
                                                    : curr.filter((a) => a.trim() !== trimmedOpt);
                                                  return { ...d, answer: nextAns };
                                                },
                                              )
                                            }
                                          />
                                          <Input
                                            aria-label={`「${group.knowledge_point_title}」草稿 ${idx + 1} 选项 ${optIdx + 1}`}
                                            className="h-7 flex-1 text-xs"
                                            disabled={submitting}
                                            value={opt}
                                            onChange={(e) =>
                                              updateBatchOption(
                                                group.knowledge_point_id,
                                                draft.temp_id,
                                                optIdx,
                                                e.target.value,
                                              )
                                            }
                                          />
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                              {draft.kind === "boolean" && (
                                <div className="flex items-center gap-2">
                                  <span className="text-[11px] text-muted-foreground">
                                    参考答案：
                                  </span>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant={draft.answer === true ? "default" : "outline"}
                                    disabled={submitting}
                                    onClick={() =>
                                      updateBatchDraft(
                                        group.knowledge_point_id,
                                        draft.temp_id,
                                        (d) => ({
                                          ...d,
                                          answer: true,
                                        }),
                                      )
                                    }
                                  >
                                    正确
                                  </Button>
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant={draft.answer === false ? "default" : "outline"}
                                    disabled={submitting}
                                    onClick={() =>
                                      updateBatchDraft(
                                        group.knowledge_point_id,
                                        draft.temp_id,
                                        (d) => ({
                                          ...d,
                                          answer: false,
                                        }),
                                      )
                                    }
                                  >
                                    错误
                                  </Button>
                                </div>
                              )}

                              {draft.kind === "fill" && (
                                <div className="space-y-1">
                                  <Label
                                    htmlFor={`batch-ans-${draft.temp_id}`}
                                    className="text-[11px] text-muted-foreground"
                                  >
                                    参考答案（多个同义答案请按每行一个填写）
                                  </Label>
                                  <Textarea
                                    id={`batch-ans-${draft.temp_id}`}
                                    rows={2}
                                    className="min-h-0 text-xs leading-relaxed"
                                    disabled={submitting}
                                    value={
                                      Array.isArray(draft.answer)
                                        ? draft.answer.join("\n")
                                        : String(draft.answer ?? "")
                                    }
                                    onChange={(e) => {
                                      const rawVal = e.target.value;
                                      updateBatchDraft(
                                        group.knowledge_point_id,
                                        draft.temp_id,
                                        (d) => ({
                                          ...d,
                                          answer: rawVal.includes("\n")
                                            ? rawVal.split(/\r?\n/)
                                            : rawVal,
                                        }),
                                      );
                                    }}
                                  />
                                </div>
                              )}

                              <div className="space-y-1">
                                <Label
                                  htmlFor={`batch-exp-${draft.temp_id}`}
                                  className="text-[11px] text-muted-foreground"
                                >
                                  题目解析
                                </Label>
                                <Textarea
                                  id={`batch-exp-${draft.temp_id}`}
                                  rows={2}
                                  className="min-h-0 text-xs leading-relaxed"
                                  disabled={submitting}
                                  value={draft.explanation}
                                  onChange={(e) =>
                                    updateBatchDraft(
                                      group.knowledge_point_id,
                                      draft.temp_id,
                                      (d) => ({
                                        ...d,
                                        explanation: e.target.value,
                                      }),
                                    )
                                  }
                                />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </section>
                  );
                })
              )}
            </div>

            <DialogFooter className="flex-wrap items-center gap-2 sm:justify-between">
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={returnToRecommendations}
              >
                返回推荐方案
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    busy ||
                    batchSummary.selectedDraftCount === 0 ||
                    batchSummary.invalidSelectedCount > 0 ||
                    batchSummary.overLimitGroups > 0
                  }
                  onClick={adoptBatchApprovedToDraft}
                >
                  采用已审题目到草稿（{batchSummary.selectedDraftCount}）
                </Button>
                <Button
                  type="button"
                  disabled={
                    busy ||
                    batchSummary.selectedDraftCount === 0 ||
                    batchSummary.invalidSelectedCount > 0 ||
                    batchSummary.overLimitGroups > 0
                  }
                  onClick={() => void applyBatchApprovedDirectly()}
                >
                  <Check />{" "}
                  {submitting
                    ? "正在审核落库…"
                    : `审核通过并批量落库（${batchSummary.totalPageCount} 页 / ${batchSummary.selectedDraftCount} 道新题）`}
                </Button>
              </div>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
