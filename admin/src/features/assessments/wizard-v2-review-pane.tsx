import { matchesQuestionKind, QuestionKindSelect } from "@/components/question-kind-select";
import { approveDraft, approveDrafts } from "@/features/questions/approve-drafts";
import { ApprovalNotice, approvalIssue, type ApprovalError } from "@/features/questions/approval-notice";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { Empty } from "@/components/common";
import { DialogSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { kinds } from "@/features/questions/types";
import { api, errorMessage, scoped } from "@/lib/api";
import {
  courseStudioApi,
  type ActivityAssemblyCategory,
  type ActivityAssemblyMode,
  type ActivityInventoryPoint,
  type ActivityPreviewQuestion,
} from "@/lib/course-studio-api";
import { cn } from "cn";
import type { QuestionKind } from "../../../../shared/questions";
import { DraftQuestionDetail } from "./activity-draft-review-dialog";
import { QTypeTag } from "./studio-v2-shared";
import type { GoalRowView } from "./wizard-v2-shared-ui";

export type DraftReviewStatus = "pending" | "approved" | "rejected";

export interface PaperDraftReview {
  scope: "chapter" | "paper";
  draftIds: readonly string[];
  drafts: readonly ActivityPreviewQuestion[];
  focusId?: string | null;
  assessmentOnly?: boolean;
  practiceMode?: "goals" | "fixed";
  canAdd: boolean;
  onStatus: (ids: string[], status: DraftReviewStatus) => void;
  onAdd: (item: ActivityPreviewQuestion & { status: "ready" }) => void;
  onRemove: (id: string) => void;
  onRefresh: () => void;
  onBack: () => void;
}

export interface ReviewSessionSummary {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  pendingApprovable: number;
  busy: boolean;
}

export interface UseDraftReviewSessionResult {
  paper?: PaperDraftReview;
  items: ActivityPreviewQuestion[];
  totalAvailable: number;
  statuses: Record<string, DraftReviewStatus>;
  loading: boolean;
  error: ApprovalError;
  actingId: string | null;
  batchBusy: boolean;
  verification: string;
  summary: ReviewSessionSummary;
  approveOne: (item: ActivityPreviewQuestion, addToPaper?: boolean) => Promise<void>;
  rejectOne: (item: ActivityPreviewQuestion) => Promise<void>;
  undoOne: (item: ActivityPreviewQuestion) => Promise<void>;
  approveBatch: (targets: ActivityPreviewQuestion[], label?: string) => Promise<number>;
  approveAllPending: () => Promise<number>;
  reload: () => void;
}

function isQuickApprovable(item: ActivityPreviewQuestion): boolean {
  return item.can_approve !== false;
}

export function useDraftReviewSession({
  enabled,
  courseId,
  chapterId,
  category,
  allChapterKpIds,
  reloadSignal,
  onInventoryMutated,
  onReviewed,
  paper,
}: {
  enabled: boolean;
  courseId: number;
  chapterId: number;
  category: ActivityAssemblyCategory;
  allChapterKpIds: readonly number[];
  reloadSignal: number;
  onInventoryMutated: () => void;
  onReviewed?: (items: ActivityPreviewQuestion[], status: DraftReviewStatus) => void;
  paper?: PaperDraftReview;
}): UseDraftReviewSessionResult {
  const [chapterItems, setChapterItems] = useState<ActivityPreviewQuestion[]>([]);
  const [chapterTotal, setChapterTotal] = useState(0);
  const [statuses, setStatuses] = useState<Record<string, DraftReviewStatus>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApprovalError>("");
  const [actingId, setActingId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [verification, setVerification] = useState("");
  const [manualTick, setManualTick] = useState(0);

  // The chapter list is capped at 100. A saved paper may reference older drafts.
  const reviewPaper = paper?.scope === "paper";
  const assessmentOnly = paper?.assessmentOnly;
  const items = useMemo(() => {
    if (paper?.scope !== "paper") return chapterItems;
    const byId = new Map(paper.drafts.map((item) => [item.id, item]));
    const visible: ActivityPreviewQuestion[] = [];
    for (const id of new Set(paper.draftIds)) {
      if (paper.focusId && paper.focusId !== id) continue;
      const item = byId.get(id);
      if (item) visible.push(item);
    }
    return visible;
  }, [chapterItems, paper]);

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const opAbortRef = useRef<AbortController | null>(null);
  const onMutatedRef = useRef(onInventoryMutated);
  useEffect(() => {
    onMutatedRef.current = onInventoryMutated;
  }, [onInventoryMutated]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      busyRef.current = false;
      opAbortRef.current?.abort();
      opAbortRef.current = null;
    };
  }, []);

  const kpKey = allChapterKpIds.join(",");
  const stableKpIds = useMemo(
    () => (kpKey ? kpKey.split(",").map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : []),
    [kpKey],
  );

  useEffect(() => {
    if (!enabled) return;
    setError("");
    if (reviewPaper) {
      setLoading(false);
      setStatuses({});
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setChapterItems([]);
    setChapterTotal(0);
    courseStudioApi
      .listActivityAssemblyDrafts(
        courseId,
        {
          chapter_id: chapterId,
          category,
          knowledge_point_ids: stableKpIds,
          include_untagged: true,
          difficulty: "all",
          assessment_only: assessmentOnly,
        },
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(res?.items) ? res.items : [];
        setChapterItems(list);
        setChapterTotal(res.total ?? list.length);
        setStatuses({});
        setLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(cause));
        setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, courseId, chapterId, category, stableKpIds, reloadSignal, manualTick, reviewPaper, assessmentOnly]);

  const summary = useMemo<ReviewSessionSummary>(() => {
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    let pendingApprovable = 0;
    for (const item of items) {
      const st = statuses[item.id] ?? "pending";
      if (st === "approved") approved += 1;
      else if (st === "rejected") rejected += 1;
      else {
        pending += 1;
        if (isQuickApprovable(item)) pendingApprovable += 1;
      }
    }
    return {
      total: items.length,
      approved,
      pending,
      rejected,
      pendingApprovable,
      busy: Boolean(actingId || batchBusy),
    };
  }, [items, statuses, actingId, batchBusy]);

  const recordChanges = useCallback(
    (ids: string[], status: DraftReviewStatus) => {
      setStatuses((prev) => {
        const next = { ...prev };
        for (const id of ids) next[id] = status;
        return next;
      });
      paper?.onStatus(ids, status);
      onReviewed?.(items.filter(item => ids.includes(item.id)), status);
      onMutatedRef.current();
      if (paper?.scope === "paper" && status === "approved"
        && (paper.focusId ? ids.includes(paper.focusId) : paper.draftIds.every((id) => ids.includes(id)))) {
        paper.onBack();
      }
    },
    [paper, onReviewed, items],
  );

  const updateQuestionStatus = useCallback(
    async (
      item: ActivityPreviewQuestion,
      targetApiStatus: "ready" | "disabled" | "draft",
      nextLocalStatus: DraftReviewStatus,
      toastText: string,
      addToPaper = false,
    ) => {
      if (busyRef.current || !items.some((row) => row.id === item.id)) return;
      if (addToPaper && (!paper?.canAdd || paper.draftIds.includes(item.id))) return;
      if (targetApiStatus === "ready" && !isQuickApprovable(item)) return;
      if (item.can_approve === false) return;
      busyRef.current = true;
      const controller = new AbortController();
      opAbortRef.current = controller;
      setActingId(item.id);
      setError("");
      try {
        if (targetApiStatus === "ready") {
          await approveDraft(courseId, item, controller.signal);
        } else {
          await api.put(
            scoped(`/teacher/questions/${encodeURIComponent(item.id)}`, courseId),
            { status: targetApiStatus },
            controller.signal,
          );
        }
        if (!mountedRef.current || controller.signal.aborted) return;
        recordChanges([item.id], nextLocalStatus);
        if (addToPaper) paper?.onAdd({ ...item, status: "ready" });
        toast.add({ title: toastText, type: "success" });
      } catch (cause) {
        if (!mountedRef.current || controller.signal.aborted) return;
        const msg = errorMessage(cause);
        setError(targetApiStatus === "ready" ? approvalIssue(item, msg) : msg);
        toast.add({ title: msg, type: "error" });
      } finally {
        if (opAbortRef.current === controller) opAbortRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) setActingId(null);
      }
    },
    [courseId, items, paper, recordChanges],
  );

  const approveOne = useCallback(
    (item: ActivityPreviewQuestion, addToPaper = false) =>
      updateQuestionStatus(item, "ready", "approved",
        `${addToPaper ? paper?.practiceMode ? "已通过并加入题单" : "已通过并加入试卷" : "已通过"}：${item.title.slice(0, 24)}`, addToPaper),
    [updateQuestionStatus, paper?.practiceMode],
  );

  const rejectOne = useCallback(
    (item: ActivityPreviewQuestion) =>
      updateQuestionStatus(item, "disabled", "rejected", `已停用：${item.title.slice(0, 24)}`),
    [updateQuestionStatus],
  );

  const undoOne = useCallback(
    (item: ActivityPreviewQuestion) =>
      updateQuestionStatus(item, "draft", "pending", `已撤销，恢复待审：${item.title.slice(0, 20)}`),
    [updateQuestionStatus],
  );

  const approveBatch = useCallback(
    async (targets: ActivityPreviewQuestion[], label?: string): Promise<number> => {
      const targetIds = new Set(targets.map((t) => t.id));
      const valid = items.filter((t) => targetIds.has(t.id)
        && (statuses[t.id] ?? "pending") === "pending" && isQuickApprovable(t));
      if (busyRef.current || valid.length === 0) return 0;
      busyRef.current = true;
      const controller = new AbortController();
      opAbortRef.current = controller;
      setBatchBusy(true);
      setError("");
      try {
        const { approved: succeededIds, failed } = await approveDrafts(
          courseId, valid, controller.signal, (_, message) => setVerification(message),
        );
        if (!mountedRef.current || controller.signal.aborted) return succeededIds.length;
        if (succeededIds.length > 0) {
          recordChanges(succeededIds, "approved");
        }
        if (failed.length === 0) {
          toast.add({
            title: label ?? `已通过 ${succeededIds.length} 道待审题目`,
            type: "success",
          });
        } else {
          const summary = `已通过 ${succeededIds.length} 道，${failed.length} 道失败`;
          setError({ summary, failed });
          toast.add({
            title: summary,
            type: "error",
          });
        }
        return succeededIds.length;
      } finally {
        if (opAbortRef.current === controller) opAbortRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) setBatchBusy(false);
      }
    },
    [courseId, statuses, items, recordChanges],
  );

  const approveAllPending = useCallback(
    () => approveBatch(items, undefined),
    [approveBatch, items],
  );

  const reload = useCallback(() => {
    setError("");
    if (paper?.scope === "paper") {
      paper.onRefresh();
      return;
    }
    setStatuses({});
    setManualTick((n) => n + 1);
  }, [paper]);

  return {
    paper,
    items,
    totalAvailable: reviewPaper ? items.length : chapterTotal,
    statuses,
    loading,
    error,
    actingId,
    batchBusy,
    verification,
    summary,
    approveOne,
    rejectOne,
    undoOne,
    approveBatch,
    approveAllPending,
    reload,
  };
}

export function ReviewLeftStatsPanel({
  category,
  mode,
  summary,
  goalRows,
  targetQuestionCount,
  selectedQuestionCount,
  eligibleCount,
  estimatedMinutes,
  onScrollToKp,
  onBackToConfig,
}: {
  category: ActivityAssemblyCategory;
  mode: ActivityAssemblyMode;
  summary: ReviewSessionSummary;
  goalRows: readonly GoalRowView[];
  targetQuestionCount: number;
  selectedQuestionCount: number;
  eligibleCount: number;
  estimatedMinutes: number;
  onScrollToKp: (kpId: number) => void;
  onBackToConfig: () => void;
}) {
  const handled = summary.approved + summary.rejected;
  const pct = summary.total > 0 ? Math.round((handled / summary.total) * 100) : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">审校进度</h3>
        <Button type="button" size="xs" variant="ghost" onClick={onBackToConfig}>
          <ArrowLeft aria-hidden="true" />
          {category === "assessment" ? "返回试卷" : "返回配置"}
        </Button>
      </div>

      <div className="space-y-2 rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
          <span>
            已通过 <strong className="font-semibold text-foreground">{summary.approved}</strong> · 待审{" "}
            <strong className="font-semibold text-foreground">{summary.pending}</strong> · 已停用{" "}
            <strong className="font-semibold text-foreground">{summary.rejected}</strong>
          </span>
          <span>{pct}%</span>
        </div>
        <Progress value={pct} className="[&_[data-slot=progress-track]]:h-1.5" />
      </div>

      {category === "objective_practice" && mode === "goals" ? (
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
          <div className="text-xs font-medium text-muted-foreground">
            各知识点可用情况（点击定位右栏）
          </div>
          <div className="space-y-0.5">
            {goalRows.map((row, idx) => {
              const avail = row.pt.ready_total;
              const meetsBase = row.base > 0 && avail >= row.base && !row.localByKindShortage;
              const meetsFull = meetsBase && avail >= row.need;
              return (
                <button
                  key={row.pt.id}
                  type="button"
                  disabled={!row.enabled}
                  onClick={() => onScrollToKp(row.pt.id)}
                  className={cn(
                    "flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors hover:bg-muted disabled:opacity-45",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="w-4 shrink-0 text-muted-foreground tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="truncate text-foreground">{row.pt.title}</span>
                  </span>
                  {!row.enabled ? (
                    <span className="shrink-0 text-muted-foreground">未启用</span>
                  ) : !meetsBase ? (
                    <span className="shrink-0 font-medium text-amber-700 tabular-nums dark:text-amber-300">
                      {avail}/{row.need} 缺基础题
                    </span>
                  ) : meetsFull ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-foreground tabular-nums">
                      {avail}/{row.need}
                      <Check className="size-3.5 text-[var(--status-ready)]" aria-hidden="true" />
                    </span>
                  ) : (
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {avail}/{row.need} 可开练
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
          <div className="font-medium text-foreground">{category === "assessment" ? "试卷" : "题单"}与题库核对</div>
          <div className="flex items-center justify-between text-muted-foreground">
            <span>目标题数</span>
            <span className="font-semibold text-foreground tabular-nums">
              {targetQuestionCount} 题
            </span>
          </div>
          <div className="flex items-center justify-between text-muted-foreground">
            <span>当前可用题</span>
            <span className="font-semibold text-foreground tabular-nums">
              {eligibleCount} 题
            </span>
          </div>
          <div className="flex items-center justify-between text-muted-foreground">
            <span>当前已选题单</span>
            <span className="font-semibold text-foreground tabular-nums">
              {selectedQuestionCount} 题
            </span>
          </div>
          {estimatedMinutes > 0 && (
            <div className="flex items-center justify-between text-muted-foreground">
              <span>预计作答</span>
              <span className="tabular-nums">约 {estimatedMinutes} 分钟</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function DraftReviewRightCanvas({
  courseId,
  points,
  session,
  onOpenCoursewarePage,
}: {
  courseId: number;
  points: readonly ActivityInventoryPoint[];
  session: UseDraftReviewSessionResult;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}) {
  const [kindFilter, setKindFilter] = useState("all");
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [allExpanded, setAllExpanded] = useState(false);
  const { paper } = session;
  const reviewingPaper = paper?.scope === "paper";
  const goals = paper?.practiceMode === "goals";
  const subject = goals ? "本次补题" : paper?.practiceMode ? "题单" : "试卷";
  const scope = goals ? "本次" : paper?.practiceMode ? "本题单" : "本卷";
  const reviewingOne = reviewingPaper && Boolean(paper.focusId);
  const partialList = session.totalAvailable > session.items.length;
  const paperDraftIds = new Set(paper?.draftIds);

  useEffect(() => {
    setKindFilter("all");
    setExpandedMap({});
    setAllExpanded(false);
  }, [paper?.scope, paper?.focusId]);

  const availableKinds = useMemo(() => {
    const present = new Set(session.items.map((item) => item.kind));
    return (Object.keys(kinds) as QuestionKind[]).filter((k) => present.has(k));
  }, [session.items]);

  const filteredItems = useMemo(
    () =>
      kindFilter === "all"
        ? session.items
        : session.items.filter((item) => matchesQuestionKind(kindFilter, item)),
    [session.items, kindFilter],
  );

  const grouped = useMemo(() => {
    const kpOrder = new Map<number, number>();
    const kpTitleById = new Map<number, string>();
    points.forEach((pt, idx) => {
      kpOrder.set(pt.id, idx + 1);
      kpTitleById.set(pt.id, pt.title);
    });

    const map = new Map<number, { kpId: number; idx: number; title: string; items: ActivityPreviewQuestion[] }>();
    for (const item of filteredItems) {
      const primaryId = item.knowledge_point_ids[0] ?? 0;
      const existing = map.get(primaryId);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(primaryId, {
          kpId: primaryId,
          idx: kpOrder.get(primaryId) ?? 999,
          title:
            kpTitleById.get(primaryId)
            ?? item.knowledge_point_titles[0]
            ?? "未关联知识点",
          items: [item],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.idx - b.idx);
  }, [filteredItems, points]);

  function toggleAllExpanded() {
    const next = !allExpanded;
    setAllExpanded(next);
    const map: Record<string, boolean> = {};
    for (const item of session.items) {
      map[item.id] = next;
    }
    setExpandedMap(map);
  }

  function isRowExpanded(item: ActivityPreviewQuestion, idxInGroup: number): boolean {
    if (expandedMap[item.id] !== undefined) return expandedMap[item.id];
    return idxInGroup === 0;
  }

  return (
    <div className="space-y-3">
      {paper && (
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="text-sm font-semibold">
            {reviewingOne ? "审核本题" : reviewingPaper ? `审核${scope}待审题` : "本章草稿"}
          </h3>
          <span className="text-xs text-muted-foreground">
            {goals ? "审核通过的题目会进入练习题库，学生按知识点动态抽题。" : reviewingPaper
              ? `通过后留在原题位。移出${subject}后，题目仍保留在本章草稿。`
              : paper.canAdd
                ? `选择「通过并加入」可补到${scope}空位。`
                : `${scope}暂无空位，审核通过的题目可在手动选题中使用。`}
          </span>
        </div>
      )}
      {!reviewingOne && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3.5 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={filteredItems.length === 0}
              onClick={toggleAllExpanded}
            >
              {allExpanded ? (
                <ChevronsDownUp aria-hidden="true" />
              ) : (
                <ChevronsUpDown aria-hidden="true" />
              )}
              {allExpanded ? "全部收起" : "全部展开"}
            </Button>
            <QuestionKindSelect
              aria-label="按题型筛选待审草稿"
              className="h-7 w-28 bg-background text-xs"
              value={kindFilter}
              onValueChange={setKindFilter}
              available={availableKinds}
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="刷新待审列表"
              disabled={session.loading || session.summary.busy}
              onClick={session.reload}
            >
              <RefreshCw className={session.loading ? "animate-spin" : undefined} aria-hidden="true" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              {partialList ? `共 ${session.totalAvailable} 道 · 本批 ${session.items.length} 道` : `待审 ${session.summary.pending} 道`}
            </span>
            {partialList && session.summary.approved + session.summary.rejected > 0 && (
              <Button type="button" size="sm" variant="outline"
                disabled={session.loading || session.summary.busy}
                onClick={session.reload}
              >
                载入更多草稿
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              disabled={session.summary.busy || session.summary.pendingApprovable === 0}
              onClick={() => void session.approveAllPending()}
            >
              {session.batchBusy ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <CheckCheck aria-hidden="true" />
              )}
              {session.batchBusy
                ? session.verification || "正在通过…"
                : `${reviewingPaper ? `通过${scope}` : partialList ? "通过本批" : paper ? "通过本章" : "一键全部通过"} (${session.summary.pendingApprovable})`}
            </Button>
          </div>
        </div>
      )}

      <ApprovalNotice courseId={courseId} error={session.error} />

      {session.loading ? (
        <div className="rounded-lg border border-border bg-card p-4">
          <DialogSkeleton rows={3} />
        </div>
      ) : session.error && session.items.length === 0 ? null : grouped.length === 0 ? (
        <div className="rounded-lg border border-border bg-card py-10">
          <Empty
            title={session.items.length === 0
              ? reviewingPaper ? `${scope}没有可审核的草稿` : "当前本章没有待审草稿"
              : "当前筛选下没有待审题目"}
            description={reviewingPaper ? `可返回${goals ? "抽题预览" : subject}查看题目状态。` : "通过审核的题目已立即进入可用题库。"}
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {grouped.map((group) => {
            const pendingInGroup = group.items.filter(
              (item) => (session.statuses[item.id] ?? "pending") === "pending" && isQuickApprovable(item),
            );
            const waiting = group.items.filter(
              (item) => (session.statuses[item.id] ?? "pending") === "pending",
            ).length;
            return (
              <section
                key={group.kpId}
                id={`wizard-review-group-${group.kpId}`}
                className="border-b border-border last:border-b-0"
              >
                <div className="flex min-h-10 items-center justify-between gap-2 border-b border-border bg-muted/45 px-3.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    {group.idx < 999 && (
                      <span className="font-medium text-muted-foreground tabular-nums">
                        {String(group.idx).padStart(2, "0")}
                      </span>
                    )}
                    <span className="truncate font-semibold text-foreground">{group.title}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {group.items.length} 道 · 待审 {waiting}
                    </span>
                  </div>
                  {reviewingOne ? null : pendingInGroup.length > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={session.summary.busy}
                      onClick={() =>
                        void session.approveBatch(
                          pendingInGroup,
                          `已通过「${group.title}」${pendingInGroup.length} 道题`,
                        )
                      }
                    >
                      通过本组 ({pendingInGroup.length})
                    </Button>
                  ) : waiting > 0 ? null : (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-ready)]">
                      <Check className="size-3.5" aria-hidden="true" />
                      已处理
                    </span>
                  )}
                </div>

                <div className="divide-y divide-border">
                  {group.items.map((item, idxInGroup) => {
                    const st = session.statuses[item.id] ?? "pending";
                    const expanded = isRowExpanded(item, idxInGroup);
                    const isActing = session.actingId === item.id;
                    const quickOk = isQuickApprovable(item);
                    const onPaper = paperDraftIds.has(item.id);

                    return (
                      <div key={item.id} className="bg-card">
                        <div className="flex min-h-10 items-center justify-between gap-2 px-3.5 py-2">
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-expanded={expanded}
                            onClick={() =>
                              setExpandedMap((prev) => ({ ...prev, [item.id]: !expanded }))
                            }
                          >
                            <QTypeTag
                              kind={
                                item.kind === "python" && item.coding_type
                                  ? item.coding_type
                                  : item.kind
                              }
                            />
                            <span
                              className={cn(
                                "min-w-0 flex-1 truncate text-sm font-medium text-foreground",
                                st === "rejected" && "text-muted-foreground line-through",
                              )}
                            >
                              {item.title}
                            </span>
                            {item.difficulty && (
                              <Badge variant="outline" className="hidden h-5 px-1.5 text-[11px] sm:inline-flex">
                                {item.difficulty}
                              </Badge>
                            )}
                            {item.usage === "assessment" && (
                              <Badge variant="secondary" className="hidden h-5 px-1.5 text-[11px] sm:inline-flex">
                                测验专用
                              </Badge>
                            )}
                            {onPaper && !reviewingPaper && st === "pending" && (
                              <Badge variant="warning">{scope}待审</Badge>
                            )}
                            {quickOk && item.needs_example_run && st === "pending" && (
                              <Badge variant="outline">通过时自动验题</Badge>
                            )}
                            {expanded ? (
                              <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            )}
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {st === "approved" ? (
                              <>
                                <Badge variant="success" className="h-6 px-2 text-xs">
                                  <Check aria-hidden="true" />
                                  已通过
                                </Badge>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={session.summary.busy}
                                  onClick={() => void session.undoOne(item)}
                                >
                                  <RotateCcw aria-hidden="true" />
                                  撤销
                                </Button>
                              </>
                            ) : st === "rejected" ? (
                              <>
                                <Badge variant="outline" className="h-6 px-2 text-xs text-muted-foreground">
                                  已停用
                                </Badge>
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  disabled={session.summary.busy}
                                  onClick={() => void session.undoOne(item)}
                                >
                                  <RotateCcw aria-hidden="true" />
                                  撤销
                                </Button>
                              </>
                            ) : (
                              <>
                                {paper && !onPaper && quickOk && paper.canAdd && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={session.summary.busy}
                                    aria-label={`通过并加入${subject} ${item.title}`}
                                    onClick={() => void session.approveOne(item, true)}
                                  >
                                    通过并加入
                                  </Button>
                                )}
                                {quickOk ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={session.summary.busy}
                                    aria-label={`通过 ${item.title}`}
                                    onClick={() => void session.approveOne(item)}
                                  >
                                    {isActing ? (
                                      <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                                    ) : (
                                      <Check className="text-[var(--status-ready)]" aria-hidden="true" />
                                    )}
                                    通过
                                  </Button>
                                ) : (
                                  <Badge variant="outline" className="text-muted-foreground">
                                    需管理员审核
                                  </Badge>

                                )}
                                {onPaper && paper ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={session.summary.busy}
                                    aria-label={`移出${subject} ${item.title}`}
                                    onClick={() => {
                                      paper.onRemove(item.id);
                                      if (reviewingOne || (reviewingPaper && paper.draftIds.length === 1)) paper.onBack();
                                    }}
                                  >
                                    <X aria-hidden="true" />
                                    移出{subject}
                                  </Button>
                                ) : item.can_approve !== false && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={session.summary.busy}
                                    aria-label={`停用 ${item.title}`}
                                    className="text-muted-foreground hover:text-destructive"
                                    onClick={() => void session.rejectOne(item)}
                                  >
                                    <X aria-hidden="true" />
                                    停用
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        {expanded && (
                          <div className="border-t border-border/70 bg-muted/20 px-4 py-3">
                            <DraftQuestionDetail
                              courseId={courseId}
                              questionId={item.id}
                              onOpenCoursewarePage={onOpenCoursewarePage}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
