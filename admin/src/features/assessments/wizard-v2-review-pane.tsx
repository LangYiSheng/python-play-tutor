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
import { Empty, ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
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

export interface ReviewSessionSummary {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  pendingApprovable: number;
  busy: boolean;
}

export interface UseDraftReviewSessionResult {
  items: ActivityPreviewQuestion[];
  statuses: Record<string, DraftReviewStatus>;
  loading: boolean;
  error: string;
  actingId: string | null;
  batchBusy: boolean;
  summary: ReviewSessionSummary;
  approveOne: (item: ActivityPreviewQuestion) => Promise<void>;
  rejectOne: (item: ActivityPreviewQuestion) => Promise<void>;
  undoOne: (item: ActivityPreviewQuestion) => Promise<void>;
  approveBatch: (targets: ActivityPreviewQuestion[], label?: string) => Promise<number>;
  approveAllPending: () => Promise<number>;
  reload: () => void;
}

function isQuickApprovable(item: ActivityPreviewQuestion): boolean {
  return item.can_approve !== false && item.kind !== "interactive";
}

export function useDraftReviewSession({
  enabled,
  courseId,
  chapterId,
  category,
  allChapterKpIds,
  reloadSignal,
  onInventoryMutated,
}: {
  enabled: boolean;
  courseId: number;
  chapterId: number;
  category: ActivityAssemblyCategory;
  allChapterKpIds: readonly number[];
  reloadSignal: number;
  onInventoryMutated: () => void;
}): UseDraftReviewSessionResult {
  const [items, setItems] = useState<ActivityPreviewQuestion[]>([]);
  const [statuses, setStatuses] = useState<Record<string, DraftReviewStatus>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [manualTick, setManualTick] = useState(0);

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
    const controller = new AbortController();
    setLoading(true);
    setError("");
    courseStudioApi
      .listActivityAssemblyDrafts(
        courseId,
        {
          chapter_id: chapterId,
          category,
          knowledge_point_ids: stableKpIds,
          include_untagged: true,
          difficulty: "all",
        },
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(res?.items) ? res.items : [];
        setItems(list);
        setStatuses((prev) => {
          const next: Record<string, DraftReviewStatus> = {};
          for (const item of list) {
            next[item.id] = prev[item.id] ?? "pending";
          }
          return next;
        });
        setLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(cause));
        setLoading(false);
      });
    return () => controller.abort();
  }, [enabled, courseId, chapterId, category, stableKpIds, reloadSignal, manualTick]);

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

  const updateQuestionStatus = useCallback(
    async (
      item: ActivityPreviewQuestion,
      targetApiStatus: "ready" | "disabled" | "draft",
      nextLocalStatus: DraftReviewStatus,
      toastText: string,
    ) => {
      if (busyRef.current) return;
      if (targetApiStatus === "ready" && !isQuickApprovable(item)) return;
      if (item.can_approve === false) return;
      busyRef.current = true;
      const controller = new AbortController();
      opAbortRef.current = controller;
      setActingId(item.id);
      setError("");
      try {
        await api.put(
          scoped(`/teacher/questions/${encodeURIComponent(item.id)}`, courseId),
          { status: targetApiStatus },
          controller.signal,
        );
        if (!mountedRef.current || controller.signal.aborted) return;
        setStatuses((prev) => ({ ...prev, [item.id]: nextLocalStatus }));
        toast.add({ title: toastText, type: "success" });
        onMutatedRef.current();
      } catch (cause) {
        if (!mountedRef.current || controller.signal.aborted) return;
        const msg = errorMessage(cause);
        setError(msg);
        toast.add({ title: msg, type: "error" });
      } finally {
        if (opAbortRef.current === controller) opAbortRef.current = null;
        busyRef.current = false;
        if (mountedRef.current) setActingId(null);
      }
    },
    [courseId],
  );

  const approveOne = useCallback(
    (item: ActivityPreviewQuestion) =>
      updateQuestionStatus(item, "ready", "approved", `已通过：${item.title.slice(0, 24)}`),
    [updateQuestionStatus],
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
      const valid = targets.filter((t) => (statuses[t.id] ?? "pending") === "pending" && isQuickApprovable(t));
      if (busyRef.current || valid.length === 0) return 0;
      busyRef.current = true;
      const controller = new AbortController();
      opAbortRef.current = controller;
      setBatchBusy(true);
      setError("");
      const succeededIds: string[] = [];
      const failures: string[] = [];
      try {
        for (const row of valid) {
          if (!mountedRef.current || controller.signal.aborted) break;
          try {
            await api.put(
              scoped(`/teacher/questions/${encodeURIComponent(row.id)}`, courseId),
              { status: "ready" },
              controller.signal,
            );
            succeededIds.push(row.id);
          } catch (cause) {
            if (controller.signal.aborted) break;
            failures.push(`${row.title.slice(0, 18)}：${errorMessage(cause)}`);
          }
        }
        if (!mountedRef.current || controller.signal.aborted) return succeededIds.length;
        if (succeededIds.length > 0) {
          setStatuses((prev) => {
            const next = { ...prev };
            for (const id of succeededIds) next[id] = "approved";
            return next;
          });
          onMutatedRef.current();
        }
        if (failures.length === 0) {
          toast.add({
            title: label ?? `已通过 ${succeededIds.length} 道待审题目`,
            type: "success",
          });
        } else {
          setError(`已通过 ${succeededIds.length} 道，${failures.length} 道失败：${failures[0]}`);
          toast.add({
            title: `已通过 ${succeededIds.length} 道，${failures.length} 道失败`,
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
    [courseId, statuses],
  );

  const approveAllPending = useCallback(
    () => approveBatch(items, undefined),
    [approveBatch, items],
  );

  const reload = useCallback(() => {
    setStatuses({});
    setManualTick((n) => n + 1);
  }, []);

  return {
    items,
    statuses,
    loading,
    error,
    actingId,
    batchBusy,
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
          返回配置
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
          <div className="font-medium text-foreground">试卷与题库核对</div>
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

  const availableKinds = useMemo(() => {
    const present = new Set(session.items.map((item) => item.kind));
    return (Object.keys(kinds) as QuestionKind[]).filter((k) => present.has(k));
  }, [session.items]);

  const filteredItems = useMemo(
    () =>
      kindFilter === "all"
        ? session.items
        : session.items.filter((item) => item.kind === kindFilter),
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
          <SelectField
            aria-label="按题型筛选待审草稿"
            className="h-7 w-28 bg-background text-xs"
            value={kindFilter}
            onValueChange={setKindFilter}
          >
            <option value="all">全部题型</option>
            {availableKinds.map((k) => (
              <option key={k} value={k}>
                {kinds[k]}
              </option>
            ))}
          </SelectField>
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
            待审 {session.summary.pending} 道
          </span>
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
              ? "正在通过…"
              : `一键全部通过 (${session.summary.pendingApprovable})`}
          </Button>
        </div>
      </div>

      <ErrorNotice message={session.error} />

      {session.loading ? (
        <div className="rounded-lg border border-border bg-card p-4">
          <DialogSkeleton rows={3} />
        </div>
      ) : grouped.length === 0 ? (
        <div className="rounded-lg border border-border bg-card py-10">
          <Empty
            title={session.items.length === 0 ? "当前本章没有待审草稿" : "当前筛选下没有待审题目"}
            description="通过审核的题目已立即进入可用题库。"
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {grouped.map((group) => {
            const pendingInGroup = group.items.filter(
              (item) => (session.statuses[item.id] ?? "pending") === "pending" && isQuickApprovable(item),
            );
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
                      {group.items.length} 道 · 待审 {pendingInGroup.length}
                    </span>
                  </div>
                  {pendingInGroup.length > 0 ? (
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
                  ) : (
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
                                ) : item.can_approve === false ? (
                                  <Badge variant="outline" className="text-muted-foreground">
                                    需管理员审核
                                  </Badge>
                                ) : (
                                  <Badge variant="warning">需编辑器校验</Badge>
                                )}
                                {item.can_approve !== false && (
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
