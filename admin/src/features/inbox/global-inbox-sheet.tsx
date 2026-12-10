import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FileQuestionMark,
  FileText,
  Inbox,
  ListTodo,
  LoaderCircle,
  Pencil,
  Presentation,
  RefreshCw,
  Search,
} from "lucide-react";
import { questionKindLabels } from "../../../../shared/questions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty } from "@/components/common";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import {
  displayMessage,
  KIND_LABELS,
  outstandingJob,
  STATUS_LABELS,
  StudioJobActions,
  studioJobRetried,
} from "@/features/content-workspace/studio-job-list";
import {
  TaskButtons,
  useTaskCommands,
} from "@/features/content-workspace/task-queue";
import {
  taskPercent,
  taskStage,
  taskStatus,
  taskTitle,
  type TaskSnapshot,
} from "@/features/content-workspace/task-presentation";
import type { StudioTaskRow } from "@/features/synthesis/studio-task-detail";
import { api, errorMessage } from "@/lib/api";
import { courseStudioApi, type CourseStudioJob } from "@/lib/course-studio-api";
import { formatTimestamp } from "@/lib/time";
import type { Question } from "@/lib/types";
import { useDebouncedQuery } from "@/lib/use-debounced-query";

export type InboxTab = "review" | "jobs";

interface ReviewSummary {
  material_count: number;
  question_count: number;
}

interface PendingMaterial {
  material_id: number;
  material_title: string;
  material_kind: "presentation" | "pdf";
  narration_count: number;
  first_page_no: number;
}

interface MaterialReviewPage {
  items: PendingMaterial[];
  total: number;
  page: number;
  question_count: number;
}

interface QuestionListRow {
  id: string;
  title: string;
  kind: Question["kind"];
  status: Question["status"];
  source_type?: Question["source_type"];
  prompt_preview?: string;
  prompt?: string;
  difficulty?: string | null;
}

interface QuestionCatalogPage {
  items: QuestionListRow[];
  total: number;
  page: number;
  size: number;
}

type SynthesisNarrationRow = TaskSnapshot & {
  source?: "narration";
  id: number;
  material_id: number;
  title: string;
  material_kind: string;
  kind: string;
  status: string;
  done: number;
  total: number;
  message: string;
  started_at: string | null;
  finished_at: string | null;
  failed: { page_no: number; error?: string }[];
  retryable: boolean;
  retry_note: string;
};

type SynthesisRow = SynthesisNarrationRow | StudioTaskRow;

interface SynthesisOverview {
  items: SynthesisRow[];
  total: number;
  counts: Record<string, number>;
}

export interface CourseInboxBadge {
  materialCount: number;
  questionCount: number;
  reviewCount: number;
  activeJobsCount: number;
  failedJobsCount: number;
  totalBadge: number;
  refresh: () => void;
}

export function useCourseInboxBadge(
  courseId: number | null,
  revision = 0,
): CourseInboxBadge {
  const [summary, setSummary] = useState<ReviewSummary>({
    material_count: 0,
    question_count: 0,
  });
  const [jobs, setJobs] = useState<CourseStudioJob[]>([]);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    if (!courseId) {
      setSummary({ material_count: 0, question_count: 0 });
      setJobs([]);
      return;
    }
    const controller = new AbortController();
    void Promise.allSettled([
      api.get<ReviewSummary>(
        `/teacher/courses/${courseId}/content-review/summary`,
        controller.signal,
      ),
      courseStudioApi.listJobs(courseId, 20, controller.signal),
    ]).then(([sumRes, jobRes]) => {
      if (controller.signal.aborted) return;
      if (
        sumRes.status === "fulfilled" &&
        sumRes.value &&
        typeof sumRes.value.material_count === "number"
      ) {
        setSummary(sumRes.value);
      }
      if (jobRes.status === "fulfilled" && Array.isArray(jobRes.value?.jobs)) {
        setJobs(jobRes.value.jobs);
      }
    });
    return () => controller.abort();
  }, [courseId, revision, tick]);

  useEffect(() => {
    if (!courseId) return;
    const onFocus = () => setTick((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [courseId]);

  const activeJobsCount = jobs.filter(
    (j) => j.status === "queued" || j.status === "running",
  ).length;
  const failedJobsCount = jobs.filter(
    (j) => !studioJobRetried(j) && (j.status === "failed" || j.status === "interrupted"),
  ).length;
  const reviewCount = summary.material_count + summary.question_count;
  const totalBadge = reviewCount + activeJobsCount + failedJobsCount;

  return {
    materialCount: summary.material_count,
    questionCount: summary.question_count,
    reviewCount,
    activeJobsCount,
    failedJobsCount,
    totalBadge,
    refresh,
  };
}

function isStudioRow(row: SynthesisRow): row is StudioTaskRow {
  return row.source === "studio";
}

function formatAnswer(q: Question): string {
  if (q.kind === "boolean") {
    return q.answer === true || q.answer === "true" ? "正确" : "错误";
  }
  if (Array.isArray(q.answer)) {
    return q.answer.join("、");
  }
  if (typeof q.answer === "string") return q.answer;
  if (q.answer == null) return "—";
  try {
    return JSON.stringify(q.answer);
  } catch {
    return String(q.answer);
  }
}

export interface GlobalInboxSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: number | null;
  initialTab?: InboxTab;
  onOpenMaterial: (materialId: number, pageNo?: number) => void;
  onOpenQuestionBank: (opts?: {
    status?: string;
    questionId?: string;
  }) => void;
  onOpenSynthesisPage: () => void;
  onUpdated?: () => void;
}

export function GlobalInboxSheet({
  open,
  onOpenChange,
  courseId,
  initialTab = "review",
  onOpenMaterial,
  onOpenQuestionBank,
  onOpenSynthesisPage,
  onUpdated,
}: GlobalInboxSheetProps) {
  const [tab, setTab] = useState<InboxTab>(initialTab);
  const [refreshTick, setRefreshTick] = useState(0);

  // Pending materials
  const [matPage, setMatPage] = useState<MaterialReviewPage | null>(null);
  const [matLoading, setMatLoading] = useState(false);
  const [matError, setMatError] = useState("");

  // Pending questions (default collapsed!)
  const [qSearch, setQSearch] = useState("");
  const debouncedQSearch = useDebouncedQuery(qSearch, {
    scopeKey: courseId ?? "none",
  });
  const [qPageNum, setQPageNum] = useState(1);
  const [qData, setQData] = useState<QuestionCatalogPage | null>(null);
  const [qLoading, setQLoading] = useState(false);
  const [qError, setQError] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [detailMap, setDetailMap] = useState<Record<string, Question>>({});
  const [detailLoadingIds, setDetailLoadingIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [batchApproving, setBatchApproving] = useState(false);

  // Jobs tab
  const [runningJobs, setRunningJobs] = useState<SynthesisRow[]>([]);
  const [historyJobs, setHistoryJobs] = useState<SynthesisRow[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState("");

  const triggerRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
    onUpdated?.();
  }, [onUpdated]);

  const taskCommands = useTaskCommands(courseId ?? undefined, triggerRefresh);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setExpandedIds(new Set());
    }
  }, [open, initialTab]);

  useEffect(() => {
    setQPageNum(1);
  }, [debouncedQSearch.committed, courseId]);

  // Fetch review tab data when open
  useEffect(() => {
    if (!open || !courseId || tab !== "review") return;
    const controller = new AbortController();
    setMatLoading(true);
    setMatError("");
    api
      .get<MaterialReviewPage>(
        `/teacher/courses/${courseId}/content-review/materials?page=1&size=20`,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) setMatPage(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setMatError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setMatLoading(false);
      });

    setQLoading(true);
    setQError("");
    const params = new URLSearchParams({
      page: String(qPageNum),
      size: "10",
      status: "draft",
      reviewable: "true",
    });
    if (debouncedQSearch.committed.trim()) {
      params.set("search", debouncedQSearch.committed.trim());
    }
    api
      .get<QuestionCatalogPage>(
        `/teacher/courses/${courseId}/questions?${params}`,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) setQData(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setQError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setQLoading(false);
      });

    return () => controller.abort();
  }, [open, courseId, tab, qPageNum, debouncedQSearch.committed, refreshTick]);

  // Fetch jobs tab data when open (+ poll while active)
  useEffect(() => {
    if (!open || !courseId || tab !== "jobs") return;
    let active = true;
    const controller = new AbortController();

    async function loadJobs(silent = false) {
      if (!silent) setJobsLoading(true);
      setJobsError("");
      try {
        const [runRes, histRes] = await Promise.all([
          api.get<SynthesisOverview>(
            `/teacher/courses/${courseId}/synthesis?view=running&page=1&size=20`,
            controller.signal,
          ),
          api.get<SynthesisOverview>(
            `/teacher/courses/${courseId}/synthesis?view=history&page=1&size=20`,
            controller.signal,
          ),
        ]);
        if (!active || controller.signal.aborted) return;
        setRunningJobs(runRes.items ?? []);
        setHistoryJobs(histRes.items ?? []);
      } catch (err) {
        if (active && !controller.signal.aborted) {
          setJobsError(errorMessage(err));
        }
      } finally {
        if (active && !controller.signal.aborted && !silent) {
          setJobsLoading(false);
        }
      }
    }

    void loadJobs(false);
    const timer = window.setInterval(() => void loadJobs(true), 4000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [open, courseId, tab, refreshTick]);

  const loadQuestionDetail = useCallback(
    async (questionId: string) => {
      if (!courseId || detailMap[questionId] || detailLoadingIds.has(questionId)) {
        return;
      }
      setDetailLoadingIds((prev) => new Set(prev).add(questionId));
      try {
        const full = await api.get<Question>(
          `/teacher/courses/${courseId}/questions/${encodeURIComponent(questionId)}`,
        );
        setDetailMap((prev) => ({ ...prev, [questionId]: full }));
      } catch (err) {
        toast.add({
          title: "读取题目详情失败",
          description: errorMessage(err),
          type: "error",
        });
      } finally {
        setDetailLoadingIds((prev) => {
          const next = new Set(prev);
          next.delete(questionId);
          return next;
        });
      }
    },
    [courseId, detailMap, detailLoadingIds],
  );

  function toggleCard(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        void loadQuestionDetail(id);
      }
      return next;
    });
  }

  const visibleDrafts = qData?.items ?? [];
  const allVisibleExpanded =
    visibleDrafts.length > 0 && visibleDrafts.every((q) => expandedIds.has(q.id));

  function toggleAllVisible() {
    if (allVisibleExpanded) {
      setExpandedIds(new Set());
      return;
    }
    const next = new Set<string>();
    for (const q of visibleDrafts) {
      next.add(q.id);
      void loadQuestionDetail(q.id);
    }
    setExpandedIds(next);
  }

  async function approveSingle(q: QuestionListRow) {
    if (!courseId || approvingId) return;
    setApprovingId(q.id);
    try {
      await api.put(
        `/teacher/courses/${courseId}/questions/${encodeURIComponent(q.id)}`,
        { status: "ready", expected_status: "draft" },
      );
      toast.add({ title: "题目已通过并进入题池", type: "success" });
      triggerRefresh();
    } catch (err) {
      toast.add({
        title: "通过失败",
        description: errorMessage(err),
        type: "error",
      });
    } finally {
      setApprovingId(null);
    }
  }

  async function batchApproveAll() {
    if (!courseId || batchApproving) return;
    setBatchApproving(true);
    try {
      const first = await api.get<QuestionCatalogPage>(
        `/teacher/courses/${courseId}/questions?page=1&size=100&status=draft&reviewable=true`,
      );
      const targets = (first.items ?? []).filter(
        (q) => q.kind !== "interactive",
      );
      if (!targets.length) {
        toast.add({ title: "当前没有可批量通过的待审草稿", type: "info" });
        return;
      }
      let okCount = 0;
      let failCount = 0;
      let cursor = 0;
      const workerCount = Math.min(4, targets.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < targets.length) {
            const item = targets[cursor];
            cursor += 1;
            try {
              await api.put(
                `/teacher/courses/${courseId}/questions/${encodeURIComponent(item.id)}`,
                { status: "ready", expected_status: "draft" },
              );
              okCount += 1;
            } catch {
              failCount += 1;
            }
          }
        }),
      );
      toast.add({
        title: `已批量通过 ${okCount} 道待审题目`,
        description: failCount > 0 ? `另有 ${failCount} 道需进题库编辑器核对` : undefined,
        type: failCount > 0 ? "warning" : "success",
      });
      triggerRefresh();
    } catch (err) {
      toast.add({
        title: "批量通过失败",
        description: errorMessage(err),
        type: "error",
      });
    } finally {
      setBatchApproving(false);
    }
  }

  const totalDraftMaterials = matPage?.total ?? 0;
  const totalDraftQuestions = qData?.total ?? matPage?.question_count ?? 0;
  const qTotalPages = Math.max(1, Math.ceil((qData?.total ?? 0) / 10));

  const failedHistoryCount = historyJobs.filter((row) =>
    isStudioRow(row)
      ? outstandingJob(row.job)
      : !row.retried && !row.superseded && (row.status === "failed" || row.status === "interrupted"),
  ).length;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-2xl"
      >
        <SheetHeader className="shrink-0">
          <SheetTitle className="flex items-center gap-2">
            <Inbox className="size-4 text-primary" aria-hidden />
            待处理中心
          </SheetTitle>
          <SheetDescription>
            集中处理本课待审讲稿、待审题目与后台生成任务
          </SheetDescription>
        </SheetHeader>

        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v === "jobs" ? "jobs" : "review")}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b px-5">
            <TabsList variant="line" className="w-auto border-b-0">
              <TabsTrigger value="review">
                <CheckCircle2 className="size-3.5" aria-hidden />
                待审核
                {totalDraftMaterials + totalDraftQuestions > 0 && (
                  <Badge variant="warning" className="ml-1 h-4 px-1.5 text-[11px]">
                    {totalDraftMaterials + totalDraftQuestions}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="jobs">
                <ListTodo className="size-3.5" aria-hidden />
                后台任务
                {runningJobs.length + failedHistoryCount > 0 && (
                  <Badge
                    variant={failedHistoryCount > 0 ? "destructive" : "info"}
                    className="ml-1 h-4 px-1.5 text-[11px]"
                  >
                    {runningJobs.length + failedHistoryCount}
                  </Badge>
                )}
              </TabsTrigger>
            </TabsList>
            <Button
              variant="ghost"
              size="xs"
              onClick={triggerRefresh}
              aria-label="刷新待处理列表"
            >
              <RefreshCw className="size-3.5" aria-hidden />
              刷新
            </Button>
          </div>

          <TabsContent
            value="review"
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  待审讲稿（{totalDraftMaterials} 份课件）
                </h3>
              </div>
              {matError && (
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertTitle>待审讲稿加载失败</AlertTitle>
                  <AlertDescription>{matError}</AlertDescription>
                </Alert>
              )}
              {matLoading && !matPage && (
                <div className="space-y-2">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              )}
              {matPage && matPage.items.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  所有课件讲稿均已审校完成。
                </p>
              )}
              {matPage && matPage.items.length > 0 && (
                <div className="space-y-2">
                  {matPage.items.map((item) => {
                    const Icon =
                      item.material_kind === "presentation"
                        ? Presentation
                        : FileText;
                    return (
                      <Card key={item.material_id} size="sm">
                        <CardContent className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Icon
                              className="size-4 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">
                                {item.material_title}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {item.material_kind === "presentation"
                                  ? "PPT"
                                  : "PDF"}{" "}
                                · {item.narration_count} 页讲稿待审校（从第{" "}
                                {item.first_page_no} 页开始）
                              </p>
                            </div>
                          </div>
                          <Button
                            size="xs"
                            onClick={() => {
                              onOpenChange(false);
                              onOpenMaterial(item.material_id, item.first_page_no);
                            }}
                          >
                            <BookOpen aria-hidden />
                            打开审校
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>

            <Separator className="my-5" />

            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  待审题目（{totalDraftQuestions} 道）
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  {visibleDrafts.length > 0 && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={toggleAllVisible}
                    >
                      {allVisibleExpanded ? (
                        <ChevronUp aria-hidden />
                      ) : (
                        <ChevronDown aria-hidden />
                      )}
                      {allVisibleExpanded ? "全部收起" : "全部展开"}
                    </Button>
                  )}
                  {totalDraftQuestions > 0 && (
                    <Button
                      size="xs"
                      disabled={batchApproving}
                      onClick={() => void batchApproveAll()}
                    >
                      {batchApproving ? (
                        <LoaderCircle className="animate-spin" aria-hidden />
                      ) : (
                        <CheckCircle2 aria-hidden />
                      )}
                      批量全部通过
                    </Button>
                  )}
                  {totalDraftQuestions > 0 && (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenQuestionBank({ status: "reviewable" });
                      }}
                    >
                      <FileQuestionMark aria-hidden />
                      进题库连续审
                    </Button>
                  )}
                </div>
              </div>

              {(totalDraftQuestions > 3 || qSearch) && (
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    value={qSearch}
                    onChange={(e) => setQSearch(e.target.value)}
                    placeholder="搜索待审题名或题干…"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              )}

              {qError && (
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertTitle>待审题目加载失败</AlertTitle>
                  <AlertDescription>{qError}</AlertDescription>
                </Alert>
              )}

              {qLoading && !qData && (
                <div className="space-y-2">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              )}

              {qData && visibleDrafts.length === 0 && (
                <Empty
                  title={
                    qSearch.trim()
                      ? "没有匹配的待审题目"
                      : "当前没有待审题目"
                  }
                />
              )}

              {visibleDrafts.length > 0 && (
                <div className="space-y-2">
                  {visibleDrafts.map((q) => {
                    const expanded = expandedIds.has(q.id);
                    const detail = detailMap[q.id];
                    const detailLoading = detailLoadingIds.has(q.id);
                    const kindLabel =
                      questionKindLabels[q.kind] ?? String(q.kind);

                    return (
                      <Card key={q.id} size="sm" className="gap-2">
                        <CardContent className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              className="min-w-0 flex-1 text-left"
                              onClick={() => toggleCard(q.id)}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="secondary">{kindLabel}</Badge>
                                {q.source_type === "ai_generated" && (
                                  <Badge variant="info">AI 生成</Badge>
                                )}
                                <span className="font-medium text-foreground">
                                  {q.title}
                                </span>
                              </div>
                              {!expanded && (
                                <p className="mt-1 truncate text-xs text-muted-foreground">
                                  {q.prompt_preview || q.prompt || "点击展开查看完整题干与解析"}
                                </p>
                              )}
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                aria-label={expanded ? "收起内容" : "展开完整题目"}
                                onClick={() => toggleCard(q.id)}
                              >
                                {expanded ? <ChevronUp /> : <ChevronDown />}
                              </Button>
                              {q.kind !== "interactive" && (
                                <Button
                                  size="xs"
                                  disabled={approvingId === q.id}
                                  onClick={() => void approveSingle(q)}
                                >
                                  <Check aria-hidden />
                                  通过
                                </Button>
                              )}
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => {
                                  onOpenChange(false);
                                  onOpenQuestionBank({ questionId: q.id });
                                }}
                              >
                                <Pencil aria-hidden />
                                编辑
                              </Button>
                            </div>
                          </div>

                          {expanded && (
                            <div className="space-y-2 border-t border-dashed pt-2.5 text-xs">
                              {detailLoading && !detail && (
                                <div className="space-y-1.5">
                                  <Skeleton className="h-10 w-full" />
                                  <Skeleton className="h-6 w-2/3" />
                                </div>
                              )}
                              {detail && (
                                <>
                                  <div className="rounded-md border bg-muted/40 p-2.5 whitespace-pre-wrap text-foreground">
                                    {detail.prompt}
                                  </div>
                                  {Array.isArray(detail.options) &&
                                    detail.options.length > 0 && (
                                      <ul className="space-y-1">
                                        {detail.options.map((opt, idx) => {
                                          const letter = String.fromCharCode(
                                            65 + idx,
                                          );
                                          const isCorrect = Array.isArray(
                                            detail.answer,
                                          )
                                            ? detail.answer.includes(opt) ||
                                              detail.answer.includes(letter)
                                            : detail.answer === opt ||
                                              detail.answer === letter;
                                          return (
                                            <li
                                              key={idx}
                                              className={`rounded border px-2.5 py-1 ${
                                                isCorrect
                                                  ? "border-emerald-300 bg-emerald-50 font-medium text-emerald-900"
                                                  : "border-border bg-background"
                                              }`}
                                            >
                                              {letter}. {opt}
                                            </li>
                                          );
                                        })}
                                      </ul>
                                    )}
                                  {detail.kind !== "python" && (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Badge variant="success">
                                        答案：{formatAnswer(detail)}
                                      </Badge>
                                    </div>
                                  )}
                                  {detail.kind === "python" && (
                                    <div className="space-y-1.5">
                                      <div className="flex flex-wrap gap-1.5">
                                        <Badge variant="outline">
                                          公开样例 {detail.samples?.length ?? 0} 组
                                        </Badge>
                                        <Badge variant="warning">
                                          隐藏用例 {detail.hidden_cases?.length ?? 0} 组
                                        </Badge>
                                      </div>
                                      {detail.starter_code && (
                                        <pre className="overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[11px] text-slate-100">
                                          {detail.starter_code}
                                        </pre>
                                      )}
                                    </div>
                                  )}
                                  {typeof detail.source?.explanation ===
                                    "string" &&
                                    detail.source.explanation.trim() && (
                                      <p className="text-muted-foreground">
                                        <strong className="text-foreground">
                                          解析：
                                        </strong>
                                        {detail.source.explanation}
                                      </p>
                                    )}
                                </>
                              )}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}

              {qTotalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
                  <span>
                    第 {qPageNum} / {qTotalPages} 页（共 {qData?.total ?? 0} 题）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="icon-xs"
                      variant="outline"
                      disabled={qPageNum <= 1}
                      aria-label="上一页"
                      onClick={() => setQPageNum((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="outline"
                      disabled={qPageNum >= qTotalPages}
                      aria-label="下一页"
                      onClick={() =>
                        setQPageNum((p) => Math.min(qTotalPages, p + 1))
                      }
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                </div>
              )}
            </section>
          </TabsContent>

          <TabsContent
            value="jobs"
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            {taskCommands.feedback}
            {jobsError && (
              <Alert variant="destructive" className="mb-3">
                <AlertTriangle />
                <AlertTitle>任务列表加载失败</AlertTitle>
                <AlertDescription>{jobsError}</AlertDescription>
              </Alert>
            )}

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  正在执行（{runningJobs.length}）
                </h3>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenSynthesisPage();
                  }}
                >
                  <ArrowUpRight aria-hidden />
                  完整任务记录
                </Button>
              </div>
              {jobsLoading && !runningJobs.length && !historyJobs.length && (
                <div className="space-y-2">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              )}
              {!jobsLoading && runningJobs.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  当前没有运行中的后台任务。
                </p>
              )}
              {runningJobs.map((row) => {
                if (isStudioRow(row)) {
                  const j = row.job;
                  const pct =
                    j.progress && j.progress.total > 0
                      ? Math.round((j.progress.done / j.progress.total) * 100)
                      : 15;
                  return (
                    <Card key={`studio-${j.id}`} size="sm">
                      <CardContent className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium">
                            {KIND_LABELS[j.kind] ?? j.kind}
                            {row.title ? ` · ${row.title}` : ""}
                          </span>
                          <Badge variant="info" className="tabular-nums">
                            {STATUS_LABELS[j.status] ?? j.status}
                          </Badge>
                        </div>
                        <Progress value={pct} />
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="truncate">
                            {displayMessage(j) || "正在处理…"}
                          </span>
                          {courseId && (
                            <StudioJobActions
                              job={j}
                              courseId={courseId}
                              refresh={triggerRefresh}
                            />
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  );
                }
                const pct = taskPercent(row);
                return (
                  <Card key={`nar-${row.id}`} size="sm">
                    <CardContent className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {row.title} · {taskTitle(row)}
                        </span>
                        <Badge variant="info" className="tabular-nums">
                          {pct}%
                        </Badge>
                      </div>
                      <Progress value={pct} />
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="truncate">
                          {taskStage(row) || row.message || "处理中…"}
                        </span>
                        <TaskButtons
                          job={row}
                          material={row.title}
                          request={taskCommands.request}
                        />
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </section>

            <Separator className="my-5" />

            <section className="space-y-2.5">
              <h3 className="text-sm font-semibold">
                近期执行记录与异常处理（{historyJobs.length}）
              </h3>
              {!jobsLoading && historyJobs.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  暂无历史任务记录。
                </p>
              )}
              {historyJobs.map((row) => {
                if (isStudioRow(row)) {
                  const j = row.job;
                  const retried = studioJobRetried(j);
                  const isFail =
                    !retried &&
                    (j.status === "failed" || j.status === "interrupted");
                  return (
                    <Card
                      key={`studio-h-${j.id}`}
                      size="sm"
                      className={isFail ? "ring-destructive/40" : undefined}
                    >
                      <CardContent className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium">
                            {KIND_LABELS[j.kind] ?? j.kind}
                            {row.title ? ` · ${row.title}` : ""}
                          </span>
                          <Badge
                            variant={
                              j.status === "done"
                                ? "success"
                                : isFail
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {retried
                              ? "已重试"
                              : (STATUS_LABELS[j.status] ?? j.status)}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {displayMessage(j) || "执行结束"}
                          {j.finished_at && (
                            <span className="ml-2 inline-flex items-center gap-1">
                              <Clock className="size-3" aria-hidden />
                              {formatTimestamp(j.finished_at)}
                            </span>
                          )}
                        </p>
                        {courseId && isFail && (
                          <div className="flex justify-end pt-1">
                            <StudioJobActions
                              job={j}
                              courseId={courseId}
                              refresh={triggerRefresh}
                            />
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                }

                const isFail =
                  !row.retried &&
                  !row.superseded &&
                  (row.status === "failed" || row.status === "interrupted");
                return (
                  <Card
                    key={`nar-h-${row.id}`}
                    size="sm"
                    className={isFail ? "ring-destructive/40" : undefined}
                  >
                    <CardContent className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {row.title} · {taskTitle(row)}
                        </span>
                        <Badge
                          variant={
                            row.status === "done"
                              ? "success"
                              : isFail
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {row.retried
                            ? "已重试"
                            : row.superseded
                              ? "已重新执行"
                              : taskStatus(row)}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {row.message || taskStage(row) || "执行结束"}
                        {row.finished_at && (
                          <span className="ml-2 inline-flex items-center gap-1">
                            <Clock className="size-3" aria-hidden />
                            {formatTimestamp(row.finished_at)}
                          </span>
                        )}
                      </p>
                      {isFail && (
                        <div className="flex justify-end pt-1">
                          <TaskButtons
                            job={row}
                            material={row.title}
                            request={taskCommands.request}
                          />
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </section>
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}
