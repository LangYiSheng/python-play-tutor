import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Dices, RefreshCw, Sparkles } from "lucide-react";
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
import { Progress } from "@/components/ui/progress";
import { courseStudioApi, type CourseStudioJob } from "@/lib/course-studio-api";
import { batchSelection, restoreSelection, reviewGroups } from "./batch-review";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { errorMessage, token } from "@/lib/api";
import { requestId as createRequestId } from "@/lib/course-packages";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import { useDraft } from "@/lib/drafts";
import {
  materialBlocksApi,
  type AiDraftDifficulty,
  type ApplyRecommendationItem,
  type ApproveAndInsertPayload,
  type BatchAiDraftTarget,
  type BatchAiDraftResponse,
  type InsertedPageItem,
  type InsertedPageRecommendation,
  type RecommendInsertedPagesResponse,
} from "@/lib/material-blocks-api";
import {
  DIFFICULTY_LABELS,
  NO_CHAPTER_AI_HINT,
  validateAndNormalizeDraft,
  type EditableAiDraft,
} from "./inserted-page-dialogs";
import {
  BATCH_LIMIT,
  NO_EMPTY_SLOT_AI_HINT,
  applyBatchOptionEdit,
  applyGlobalTargetCount,
  bankFirst,
  buildApplyRecommendationItem,
  buildApprovedPagePayload,
  buildBaselineByKp,
  buildInitialRecommendationDrafts,
  clampTargetCount,
  collectReviewedQuestionsByKp,
  getUnusedCandidates,
  hasUnsavedChangesOutsideKp,
  isMainPlanDirty,
  otherSelectedBankIds,
  preferUnshared,
  rerollKpDraftQuestions,
  serializeDraftQuestions,
  shuffleCopy,
  toBankDraftItem,
  type BatchEditableGroup,
  type KpBaselineSnapshot,
  type KpDraftState,
  type SelectedEmptyTarget,
} from "./recommend-inserted-pages-helpers";
import {
  BatchAiReviewGroupRow,
  RecommendKnowledgePointRow,
} from "./recommend-inserted-pages-rows";

const DISCARD_CLOSE_MESSAGE = "有尚未保存的推荐练习调整，关闭后将放弃本次选择，是否继续？";
const DISCARD_BATCH_EDIT_MESSAGE = "当前有尚未采纳的 AI 题目修改，继续操作将放弃这些修改，是否继续？";

const unconfirmedRecommendationRequestIds = new Map<string, string>();
let lastRequestIdCacheToken: string | null = null;

function acquireUnconfirmedBatchRequestId(
  courseId: number,
  materialId: number,
  payloadItems: ApproveAndInsertPayload[],
): { signature: string; id: string } {
  const currentToken = token() ?? "";
  if (lastRequestIdCacheToken !== currentToken) {
    unconfirmedRecommendationRequestIds.clear();
    lastRequestIdCacheToken = currentToken;
  }
  const signature = JSON.stringify({
    token: currentToken,
    courseId,
    materialId,
    items: payloadItems,
  });
  const cached = unconfirmedRecommendationRequestIds.get(signature);
  if (cached) {
    return { signature, id: cached };
  }
  const id = crypto.randomUUID?.() ?? createRequestId();
  unconfirmedRecommendationRequestIds.set(signature, id);
  return { signature, id };
}

export function RecommendInsertedPagesDialog({
  open,
  singleAiOpen = false,
  onOpenChange,
  courseId,
  materialId,
  canUseAi = true,
  syncedSinglePage = null,
  onApplied,
  onTriggerAi,
}: {
  open: boolean;
  singleAiOpen?: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: number;
  materialId: number;
  canUseAi?: boolean;
  syncedSinglePage?: {
    seq: number;
    sourceKpId?: number | null;
    page: InsertedPageItem;
  } | null;
  onApplied: (items: InsertedPageItem[]) => void;
  onTriggerAi: (
    rec: InsertedPageRecommendation,
    hasOtherUnsavedDrafts?: boolean,
  ) => void;
}) {
  const [questionsPerPage, setQuestionsPerPage] = useState("2");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RecommendInsertedPagesResponse | null>(null);
  const [kpDrafts, setKpDrafts] = useState<Map<number, KpDraftState>>(() => new Map());
  const [selectedKpIds, setSelectedKpIds] = useState<Set<number>>(() => new Set());
  const [baselineByKp, setBaselineByKp] = useState<Map<number, KpBaselineSnapshot> | null>(null);

  const [viewMode, setViewMode] = useState<"recommend" | "batch-review">("recommend");
  const [batchDifficulty, setBatchDifficulty] = useState<AiDraftDifficulty>("balanced");
  const [job, setJob] = useState<CourseStudioJob | null>(null);
  const [adoptedJobId, setAdoptedJobId] = useState<string>();
  const [sending, setSending] = useState(false);
  const [pollError, setPollError] = useState("");
  const running = job?.status === "queued" || job?.status === "running";
  const batchGenerating = sending || running;
  const [retryingKpId, setRetryingKpId] = useState<number | null>(null);
  const [batchGroups, setBatchGroups] = useState<BatchEditableGroup[]>([]);
  const [batchDraftEdited, setBatchDraftEdited] = useState(false);

  const loadGenRef = useRef(0);
  const batchGenRef = useRef(0);
  const pendingSingleAiKpIdRef = useRef<number | null>(null);
  const lastSyncedSinglePageSeqRef = useRef<number | null>(null);
  const selectedKpIdsRef = useRef(selectedKpIds);
  selectedKpIdsRef.current = selectedKpIds;
  const kpDraftsRef = useRef(kpDrafts);
  kpDraftsRef.current = kpDrafts;
  const baselineByKpRef = useRef(baselineByKp);
  baselineByKpRef.current = baselineByKp;
  const batchDraftEditedRef = useRef(batchDraftEdited);
  batchDraftEditedRef.current = batchDraftEdited;

  const resetBatchReviewState = useCallback(() => {
    ++batchGenRef.current;
    setBatchGroups([]);
    setBatchDraftEdited(false);
    setSending(false);
    setJob(null);
    setPollError("");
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
        const { initialDraftMap, initialSelected } = buildInitialRecommendationDrafts(
          res.recommendations ?? [],
          normalizedQpp,
        );
        setKpDrafts(initialDraftMap);
        setSelectedKpIds(initialSelected);
        setBaselineByKp(buildBaselineByKp(initialDraftMap, initialSelected));
      } catch (e) {
        if (generation === loadGenRef.current) setError(errorMessage(e));
      } finally {
        if (generation === loadGenRef.current) setLoading(false);
      }
    },
    [courseId, materialId],
  );

  const latestSyncedSinglePageSeqRef = useRef<number | null>(syncedSinglePage?.seq ?? null);
  latestSyncedSinglePageSeqRef.current = syncedSinglePage?.seq ?? null;
  const bumpGenerations = useCallback(() => {
    loadGenRef.current += 1;
    batchGenRef.current += 1;
  }, []);

  useLayoutEffect(() => {
    const generation = ++loadGenRef.current;
    pendingSingleAiKpIdRef.current = null;
    lastSyncedSinglePageSeqRef.current = latestSyncedSinglePageSeqRef.current;
    resetBatchReviewState();
    setResult(null);
    setAdoptedJobId(undefined);
    setBatchDifficulty("balanced");
    setKpDrafts(new Map());
    setSelectedKpIds(new Set());
    setBaselineByKp(null);
    setLoading(open);
    if (open) {
      setQuestionsPerPage("2");
      void loadRecommendations(2, generation);
    }
    return () => {
      bumpGenerations();
    };
  }, [open, loadRecommendations, resetBatchReviewState, bumpGenerations]);

  useEffect(() => {
    if (!open || !syncedSinglePage) return;
    if (lastSyncedSinglePageSeqRef.current === syncedSinglePage.seq) return;
    lastSyncedSinglePageSeqRef.current = syncedSinglePage.seq;
    const savedPage = syncedSinglePage.page;
    const targetKpId = savedPage.knowledge_point_id;
    const expectedKpId =
      syncedSinglePage.sourceKpId !== undefined
        ? syncedSinglePage.sourceKpId
        : pendingSingleAiKpIdRef.current;
    pendingSingleAiKpIdRef.current = null;
    if (targetKpId == null || (expectedKpId != null && targetKpId !== expectedKpId)) {
      return;
    }

    const nextQuestions = savedPage.questions.map(toBankDraftItem);
    const nextTargetCount = clampTargetCount(Math.max(1, savedPage.questions.length));

    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        recommendations: prev.recommendations.map((rec) =>
          rec.knowledge_point_id === targetKpId
            ? {
                ...rec,
                already_exists: true,
                existing_page_id: savedPage.id,
                existing_title: savedPage.title,
                existing_after_page_no: savedPage.after_page_no,
                existing_review_page_no: savedPage.review_page_no,
                existing_questions: savedPage.questions,
                needs_ai_generation: false,
              }
            : rec,
        ),
      };
    });

    setKpDrafts((prev) => {
      const current = prev.get(targetKpId);
      if (!current) return prev;
      const updatedRec: InsertedPageRecommendation = {
        ...current.rec,
        already_exists: true,
        existing_page_id: savedPage.id,
        existing_title: savedPage.title,
        existing_after_page_no: savedPage.after_page_no,
        existing_review_page_no: savedPage.review_page_no,
        existing_questions: savedPage.questions,
        needs_ai_generation: false,
      };
      const next = new Map(prev);
      next.set(targetKpId, {
        ...current,
        rec: updatedRec,
        targetCount: nextTargetCount,
        draftQuestions: nextQuestions,
      });
      return next;
    });

    setSelectedKpIds((prev) => {
      if (!prev.has(targetKpId)) return prev;
      const next = new Set(prev);
      next.delete(targetKpId);
      return next;
    });

    setBaselineByKp((prev) => {
      if (!prev || !prev.has(targetKpId)) return prev;
      const next = new Map(prev);
      next.set(targetKpId, {
        selected: false,
        targetCount: nextTargetCount,
        questionSig: serializeDraftQuestions(nextQuestions),
      });
      return next;
    });
  }, [open, syncedSinglePage]);

  const hasAiReviewedInDrafts = useMemo(() => {
    for (const state of kpDrafts.values()) {
      if (state.draftQuestions.some((item) => item.type === "ai_reviewed")) {
        return true;
      }
    }
    return false;
  }, [kpDrafts]);

  const mainPlanDirty = useMemo(
    () =>
      !loading &&
      isMainPlanDirty(
        kpDrafts,
        selectedKpIds,
        questionsPerPage,
        baselineByKp,
      ),
    [loading, kpDrafts, selectedKpIds, questionsPerPage, baselineByKp],
  );

  const dirty = batchDraftEdited || (!job && (mainPlanDirty || hasAiReviewedInDrafts));
  useDraft(open && dirty);

  const recommendations = useMemo(() => result?.recommendations ?? [], [result]);

  const selectable = useMemo(
    () => recommendations.filter((rec) => !rec.ambiguous_existing_pages),
    [recommendations],
  );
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

  const selectedEmptyTargets = useMemo<SelectedEmptyTarget[]>(() => {
    const targets: SelectedEmptyTarget[] = [];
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
          if (validateAndNormalizeDraft(d).error) invalidSelectedCount += 1;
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
  }, [batchGroups, selectedStates]);

  function handleToggleSelectAll() {
    if (allSelected) {
      setSelectedKpIds(new Set());
    } else {
      setSelectedKpIds(new Set(selectable.map((rec) => rec.knowledge_point_id)));
    }
  }

  const toggleRec = useCallback((kpId: number, checked: boolean) => {
    setSelectedKpIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(kpId);
      else next.delete(kpId);
      return next;
    });
  }, []);

  function handleGlobalQuestionsPerPageChange(value: string) {
    const parsed = Number(value);
    if (!value || !Number.isInteger(parsed) || parsed < 1 || parsed > 5) return;
    if (viewMode !== "recommend") return;
    const nextCount = clampTargetCount(parsed);
    setQuestionsPerPage(String(nextCount));
    setKpDrafts((prev) => applyGlobalTargetCount(prev, selectedKpIdsRef.current, nextCount));
  }

  const updateSingleKpTargetCount = useCallback((kpId: number, rawCount: number) => {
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
  }, []);

  const removeQuestionFromKp = useCallback((kpId: number, index: number) => {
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
  }, []);

  const replaceQuestionInKp = useCallback((kpId: number, index: number) => {
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current || index < 0 || index >= current.draftQuestions.length) return prev;
      const unused = getUnusedCandidates(current.rec, current.draftQuestions);
      if (unused.length === 0) return prev;
      const replacement = preferUnshared(
        shuffleCopy(unused),
        otherSelectedBankIds(prev, selectedKpIdsRef.current, kpId),
      )[0];
      const nextQuestions = [...current.draftQuestions];
      nextQuestions[index] = toBankDraftItem(replacement);
      const next = new Map(prev);
      next.set(kpId, {
        ...current,
        draftQuestions: bankFirst(nextQuestions),
      });
      return next;
    });
  }, []);

  const fillEmptySlotsFromBank = useCallback((kpId: number) => {
    setKpDrafts((prev) => {
      const current = prev.get(kpId);
      if (!current) return prev;
      const missing = current.targetCount - current.draftQuestions.length;
      if (missing <= 0) return prev;
      const unused = preferUnshared(
        shuffleCopy(getUnusedCandidates(current.rec, current.draftQuestions)),
        otherSelectedBankIds(prev, selectedKpIdsRef.current, kpId),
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
  }, []);

  const rerollSingleKp = useCallback((kpId: number) => {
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
          otherSelectedBankIds(prev, selectedKpIdsRef.current, kpId),
        ),
      });
      return next;
    });
  }, []);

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
            otherSelectedBankIds(next, selectedKpIdsRef.current, kpId),
          ),
        });
      }
      return next;
    });
  }

  const receiveReview = useCallback((review: BatchAiDraftResponse, states: Map<number, KpDraftState>) => {
    setJob(review.job);
    setResult((prev) => prev && prev.batch_job_id !== review.job.id ? { ...prev, batch_job_id: review.job.id } : prev);
    setBatchGroups((prev) => reviewGroups(review, states, prev));
    setPollError("");
    setError(review.job.error || "");
  }, []);

  useVisibilityPoll(async (signal) => {
    if (!job) return false;
    const generation = batchGenRef.current;
    try {
      const review = await materialBlocksApi.batchReview(courseId, materialId, job.id, signal);
      if (signal.aborted || generation !== batchGenRef.current) return false;
      receiveReview(review, kpDraftsRef.current);
      return review.job.status === "running" || review.job.status === "queued";
    } catch (e) {
      if (signal.aborted || generation !== batchGenRef.current) return false;
      setPollError(`暂时无法获取进度，正在重连。也可在任务列表查看进度。${errorMessage(e)}`);
      throw e;
    }
  }, {
    enabled: open && running && !sending,
    intervalMs: 1500,
    immediate: false,
    scopeKey: `${courseId}:${materialId}:${job?.id}`,
  });

  async function resumeBatch(id: string) {
    if (batchGenerating || submitting || (dirty && !window.confirm("恢复上次补题会替换当前未保存的选择，是否继续？"))) return;
    const generation = ++batchGenRef.current;
    setSending(true);
    try {
      const review = await materialBlocksApi.batchReview(courseId, materialId, id);
      if (generation !== batchGenRef.current) return;
      const { next, selected } = restoreSelection(kpDrafts, review.plan);
      setKpDrafts(next);
      setSelectedKpIds(selected);
      setBatchDifficulty(review.plan.difficulty ?? "balanced");
      setViewMode("batch-review");
      receiveReview(review, next);
    } catch (e) {
      if (generation === batchGenRef.current) setError(errorMessage(e));
    } finally {
      if (generation === batchGenRef.current) setSending(false);
    }
  }

  async function runBatchAi(targets = selectedEmptyTargets) {
    if (!canUseAi || batchGenerating || submitting || targets.length === 0) return;
    if (
      viewMode === "batch-review" &&
      batchDraftEdited &&
      !window.confirm(DISCARD_BATCH_EDIT_MESSAGE)
    ) {
      return;
    }
    if (targets.length > BATCH_LIMIT || selectedStates.length > BATCH_LIMIT) {
      setError(`每次最多为 ${BATCH_LIMIT} 个知识点补题，请减少勾选数量。`);
      return;
    }
    const generation = ++batchGenRef.current;
    setViewMode("batch-review");
    setSending(true);
    setError("");

    const payloadItems: BatchAiDraftTarget[] = targets.map((target) => ({
      knowledge_point_id: target.kpId,
      page_nos: target.rec.pages.length > 0 ? target.rec.pages : undefined,
      after_page_no: target.rec.after_page_no,
      missing_count: target.missingCount,
    }));

    try {
      const review = await materialBlocksApi.aiDraftBatch(courseId, materialId, {
        items: payloadItems,
        difficulty: batchDifficulty,
        selection: batchSelection(selectedStates),
      });
      if (generation !== batchGenRef.current) return;
      setBatchGroups([]);
      setBatchDraftEdited(false);
      receiveReview(review, kpDrafts);
    } catch (e) {
      if (generation === batchGenRef.current) setError(errorMessage(e));
    } finally {
      if (generation === batchGenRef.current) setSending(false);
    }
  }

  async function retryMissing(group?: BatchEditableGroup) {
    if (!job || !canUseAi || batchGenerating || submitting) return;
    const generation = ++batchGenRef.current;
    setSending(true);
    setRetryingKpId(group?.knowledge_point_id ?? null);
    try {
      const review = await materialBlocksApi.retryBatch(courseId, materialId, job.id, group?.knowledge_point_id);
      if (generation === batchGenRef.current) receiveReview(review, kpDrafts);
    } catch (e) {
      if (generation === batchGenRef.current) setError(errorMessage(e));
    } finally {
      if (generation === batchGenRef.current) {
        setSending(false);
        setRetryingKpId(null);
      }
    }
  }

  async function cancelBatch() {
    if (!job || !running || sending) return;
    const generation = ++batchGenRef.current;
    setSending(true);
    try {
      await courseStudioApi.cancelJob(courseId, job.id);
      const review = await materialBlocksApi.batchReview(courseId, materialId, job.id);
      if (generation === batchGenRef.current) receiveReview(review, kpDrafts);
    } catch (e) {
      if (generation === batchGenRef.current) setError(errorMessage(e));
    } finally {
      if (generation === batchGenRef.current) setSending(false);
    }
  }

  const updateBatchDraft = useCallback(
    (
      kpId: number,
      tempId: string,
      updater: (draft: EditableAiDraft) => EditableAiDraft,
    ) => {
      setBatchDraftEdited(true);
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
    },
    [],
  );

  const updateBatchOption = useCallback(
    (kpId: number, tempId: string, optIndex: number, nextValue: string) => {
      updateBatchDraft(kpId, tempId, (d) => applyBatchOptionEdit(d, optIndex, nextValue));
    },
    [updateBatchDraft],
  );

  function handleReturnToRecommendations() {
    if (busy) return;
    if (batchDraftEdited && !window.confirm(DISCARD_BATCH_EDIT_MESSAGE)) {
      return;
    }
    resetBatchReviewState();
  }

  function adoptBatchApprovedToDraft() {
    if (submitting || batchGenerating) return;
    const { adoptedByKp, error: reviewError } = collectReviewedQuestionsByKp(
      batchGroups,
      kpDrafts,
      selectedKpIds,
    );
    if (reviewError) {
      setError(reviewError);
      return;
    }
    if (!adoptedByKp.size) return;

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

    setAdoptedJobId(job?.id);
    resetBatchReviewState();
  }

  function exceedsSaveLimit(count: number) {
    if (count <= BATCH_LIMIT) return false;
    setError(`每次最多保存 ${BATCH_LIMIT} 个插页，请减少勾选数量。`);
    return true;
  }

  function finishSubmitAndClose(items: InsertedPageItem[]) {
    setBatchDraftEdited(false);
    onApplied(items);
    onOpenChange(false);
  }

  const handleTriggerSingleAi = useCallback(
    (rec: InsertedPageRecommendation) => {
      pendingSingleAiKpIdRef.current = rec.knowledge_point_id;
      const hasOtherUnsaved = hasUnsavedChangesOutsideKp(
        rec.knowledge_point_id,
        kpDraftsRef.current,
        selectedKpIdsRef.current,
        baselineByKpRef.current,
        batchDraftEditedRef.current,
      );
      onTriggerAi(rec, hasOtherUnsaved);
    },
    [onTriggerAi],
  );

  async function applyBatchApprovedDirectly() {
    if (submitting || batchGenerating) return;
    const { adoptedByKp: reviewed, error: reviewError } = collectReviewedQuestionsByKp(
      batchGroups,
      kpDrafts,
      selectedKpIds,
    );
    if (reviewError) {
      setError(reviewError);
      return;
    }
    if (!reviewed.size) return;

    const payloadItems: ApproveAndInsertPayload[] = [];
    let totalNewAiCount = 0;
    for (const { kpId, rec, draftQuestions } of selectedStates) {
      const questions = [...draftQuestions, ...(reviewed.get(kpId) ?? [])];
      if (!questions.length) continue;
      const item = buildApprovedPagePayload(rec, questions);
      payloadItems.push(item);
      totalNewAiCount += item.approved_questions.length;
    }
    if (exceedsSaveLimit(payloadItems.length)) return;

    setSubmitting(true);
    setError("");
    try {
      const { signature, id: reqId } = acquireUnconfirmedBatchRequestId(
        courseId,
        materialId,
        payloadItems,
      );
      const res = await materialBlocksApi.approveAndInsertBatch(
        courseId,
        materialId,
        payloadItems,
        reqId,
        job?.id,
      );
      unconfirmedRecommendationRequestIds.delete(signature);
      toast.add({
        title: `已审核通过 ${res.created_questions?.length ?? totalNewAiCount} 道 AI 新题，并加入 ${res.created_pages?.length ?? payloadItems.length} 页随堂练习`,
        type: "success",
      });
      finishSubmitAndClose(res.items ?? []);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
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
          ({ rec, draftQuestions }) =>
            buildApprovedPagePayload(rec, draftQuestions),
        );
        const { signature, id: reqId } = acquireUnconfirmedBatchRequestId(
          courseId,
          materialId,
          payloadItems,
        );
        const res = await materialBlocksApi.approveAndInsertBatch(
          courseId,
          materialId,
          payloadItems,
          reqId,
          adoptedJobId,
        );
        unconfirmedRecommendationRequestIds.delete(signature);
        toast.add({
          title: `已审核通过 ${res.created_questions?.length ?? selectedAiQuestionCount} 道 AI 新题，并加入 ${res.created_pages?.length ?? payloadItems.length} 页随堂练习`,
          type: "success",
        });
        finishSubmitAndClose(res.items ?? []);
      } else {
        const items: ApplyRecommendationItem[] = selectedStates.map(({ rec, draftQuestions }) =>
          buildApplyRecommendationItem(rec, draftQuestions),
        );
        const res = await materialBlocksApi.applyRecommendations(courseId, materialId, items);
        toast.add({
          title:
            selectedExistingPageCount > 0
              ? `已批量保存 ${items.length} 页随堂练习`
              : `已批量创建 ${res.created?.length ?? items.length} 页随堂练习`,
          type: "success",
        });
        finishSubmitAndClose(res.items ?? []);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  const busy = submitting || batchGenerating || retryingKpId !== null;
  const aiTriggerDisabled = submitting || batchGenerating;

  function requestOpenChange(next: boolean) {
    if (submitting || sending) return;
    if (!next && dirty && !window.confirm(job ? "关闭后会保留已生成的题目，但会丢失未采纳的手动修改。确定关闭？" : DISCARD_CLOSE_MESSAGE)) {
      return;
    }
    if (!next) {
      setBatchDraftEdited(false);
    }
    onOpenChange(next);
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
        : `仅为已勾选的 ${selectedEmptyTargets.length} 个知识点补齐 ${totalMissingInSelected} 个空位题目`;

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

  const primarySubmitLabel = submitting
    ? "正在保存…"
    : selectedExistingPageCount > 0
      ? `批量保存插页（${selectedStates.length}）`
      : `批量创建插页（${selectedStates.length}）`;

  if (!open || singleAiOpen) {
    return <Dialog open={false} onOpenChange={onOpenChange} />;
  }

  return (
    <Dialog open={open} onOpenChange={requestOpenChange}>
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
              确认后加入课件
            </Badge>
          </div>
          <DialogDescription>
            {viewMode === "batch-review"
              ? "逐题核对并编辑 AI 生成的题目；可先「加入当前方案」回推荐列表微调，或直接「审核通过并加入课件」。"
              : "弹窗内的勾选、题数调整、重新选题与 AI 审校均不会立即生效，确认后才会加入课件，取消将放弃本次选择。"}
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

              <div className="ml-auto flex flex-wrap items-center gap-2">
                {recommendations.length > 0 && renderBatchAiButton()}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={loading || busy || recommendations.length === 0}
                  title="为全部知识点从各自题库候选池重新抽取题目（保留已审校 AI 题）"
                  onClick={rerollAllKps}
                >
                  <Dices /> 全部重新选题
                </Button>
              </div>
            </div>

            {result?.batch_job_id && !adoptedJobId && (
              <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3 py-2 text-sm">
                <span>有上次的随堂补题任务，可查看进度或继续审核。</span>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void resumeBatch(result.batch_job_id!)}>
                  查看上次补题
                </Button>
              </div>
            )}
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
                  return (
                    <RecommendKnowledgePointRow
                      key={rec.knowledge_point_id}
                      state={state}
                      checked={selectedKpIds.has(rec.knowledge_point_id)}
                      canUseAi={canUseAi}
                      busy={busy}
                      aiTriggerDisabled={aiTriggerDisabled}
                      onToggleSelect={toggleRec}
                      onUpdateTargetCount={updateSingleKpTargetCount}
                      onRerollSingle={rerollSingleKp}
                      onReplaceQuestion={replaceQuestionInKp}
                      onRemoveQuestion={removeQuestionFromKp}
                      onFillEmptyFromBank={fillEmptySlotsFromBank}
                      onTriggerSingleAi={handleTriggerSingleAi}
                    />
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
                    确认后将加入 {selectedStates.length} 页随堂练习
                    {selectedExistingPageCount > 0
                      ? `（含更新已配置 ${selectedExistingPageCount} 页）`
                      : ""}
                    {selectedAiQuestionCount > 0
                      ? ` · 含 AI 已审校 ${selectedAiQuestionCount} 道新题`
                      : ""}
                  </p>
                ) : (
                  <p className="text-muted-foreground">请至少勾选 1 个知识点插页后再确认加入课件</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => requestOpenChange(false)}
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
                onClick={handleReturnToRecommendations}
              >
                <ArrowLeft /> 返回推荐方案
              </Button>
              <div className="flex items-center gap-1.5">
                <Label htmlFor="batch-ai-difficulty" className="text-xs font-medium">
                  重新生成难度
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
              {running ? (
                <Button className="ml-auto" size="xs" variant="outline" disabled={sending || job.cancel_requested}
                  onClick={() => void cancelBatch()}>
                  {job.cancel_requested ? "正在取消…" : "取消生成"}
                </Button>
              ) : (
                <div className="ml-auto flex flex-wrap gap-2">
                  {job && batchSummary.totalDrafts < totalMissingInSelected && (
                    <Button size="xs" disabled={busy || !canUseAi} onClick={() => void retryMissing()}>
                      只补缺题（{totalMissingInSelected - batchSummary.totalDrafts}）
                    </Button>
                  )}
                  <Button size="xs" variant="outline" disabled={busy || !canUseAi || selectedEmptyTargets.length === 0}
                    onClick={() => void runBatchAi(selectedEmptyTargets)}>
                    <RefreshCw /> {sending ? "正在提交…" : "重新批量生成"}
                  </Button>
                </div>
              )}
            </div>

            <ErrorNotice message={error || pollError} />
            {job && (
              <div role="status" className="space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{{
                    queued: "排队中", running: "生成中", done: "已完成",
                    failed: "生成失败", interrupted: "已中断", cancelled: "已取消",
                  }[job.status]}</Badge>
                  <span>{job.progress.message}</span>
                </div>
                {running && <>
                  <Progress value={100 * job.progress.done / Math.max(1, job.progress.total)} aria-label="随堂补题进度" />
                  <p className="text-xs text-muted-foreground">关闭窗口后任务会继续。重新打开推荐方案，点击「查看上次补题」即可继续审核。</p>
                </>}
              </div>
            )}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
              {batchGenerating && !batchGroups.length ? (
                <DialogSkeleton rows={3} />
              ) : batchGroups.length === 0 ? (
                <Empty
                  title="尚未生成批量补题"
                  description="点击上方「重新批量生成」为已勾选知识点的空位生成待审 AI 题目。"
                />
              ) : (
                batchGroups.map((group) => (
                  <BatchAiReviewGroupRow
                    key={group.knowledge_point_id}
                    group={group}
                    busy={busy}
                    retrying={retryingKpId === group.knowledge_point_id}
                    submitting={submitting || batchGenerating}
                    onRetryGroup={retryMissing}
                    onUpdateDraft={updateBatchDraft}
                    onUpdateOption={updateBatchOption}
                  />
                ))
              )}
            </div>

            <DialogFooter className="flex-wrap items-center gap-2 sm:justify-between">
              <Button
                type="button"
                variant="ghost"
                disabled={sending || submitting}
                onClick={() => running ? requestOpenChange(false) : handleReturnToRecommendations()}
              >
                {running ? "后台继续生成" : "返回推荐方案"}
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
                  加入当前方案（{batchSummary.selectedDraftCount}）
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
                    ? "正在审核并加入…"
                    : `审核通过并加入课件（${batchSummary.totalPageCount} 页 / ${batchSummary.selectedDraftCount} 道新题）`}
                </Button>
              </div>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
