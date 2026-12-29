import { useAuthoringFlow } from "./authoring-flow";
import { types } from "@/features/authoring/bank/distribution";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Database,
  ArrowRightLeft,
  ChevronDown,
  Download,
  FileSpreadsheet,
  ListTodo,
  Loader2,
  Plus,
  Sparkles,
  Upload,
} from "lucide-react";
import { Empty, ErrorNotice, PageHeader } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { outstandingJob, StudioJobList } from "@/features/content-workspace/studio-job-list";
import { Questions, type QuestionsActionsHandle } from "@/features/questions/questions-page";
import { statuses } from "@/features/questions/types";
import { api, errorMessage } from "@/lib/api";
import { useCanLeave } from "@/lib/drafts";
import {
  courseStudioApi,
  useCourseStudioJobs,
  type ActivityAssemblyCategory,
  type CourseStudioJob,
} from "@/lib/course-studio-api";
import type { QuestionUsageEntry } from "@/components/question-usage-badges";
import { ActivityAssemblyTab } from "./activity-assembly-tab";
import { AiGenerateDialog } from "./ai-generate-dialog";
import { ExamsTab } from "./exams-tab";
import { XuexitongDialog } from "./xuexitong-dialog";

type AssessmentTab = "bank" | "exams" | "assembly";

interface RouteParams {
  tab: AssessmentTab;
  point?: string;
  status: string;
  chapter?: number;
  question?: string;
  category?: ActivityAssemblyCategory;
  matrix: boolean;
  filter: string;
}

const ASSEMBLY_CATEGORIES: readonly ActivityAssemblyCategory[] = [
  "assessment",
  "objective_practice",
  "programming_practice",
];

function readParams(search: string = location.search): RouteParams {
  const params = new URLSearchParams(search);
  const rawTab = params.get("tab");
  const tab: AssessmentTab =
    rawTab === "exams" ? "exams" : rawTab === "assembly" ? "assembly" : "bank";
  const rawPoint = Number(params.get("point"));
  const rawStatus = params.get("status") ?? "all";
  const status =
    rawStatus === "draft" && params.get("reviewable") === "true"
      ? "reviewable"
      : Object.hasOwn(statuses, rawStatus)
        ? rawStatus
        : "all";
  const rawChapter = Number(params.get("chapter"));
  const rawKind = params.get("kind") ?? "";
  const rawQuestion = params.get("question")?.trim() ?? "";
  const rawCategory = params.get("category");
  const category = ASSEMBLY_CATEGORIES.includes(rawCategory as ActivityAssemblyCategory)
    ? (rawCategory as ActivityAssemblyCategory)
    : undefined;
  return {
    tab,
    matrix: params.get("view") === "matrix",
    filter: types.find((k, i) => k === rawKind || String(i) === rawKind)
      ?? (rawKind === "python" || rawKind === "objective" ? rawKind : "all"),
    point: Number.isSafeInteger(rawPoint) && rawPoint > 0 ? String(rawPoint) : undefined,
    status,
    chapter: Number.isSafeInteger(rawChapter) && rawChapter > 0 ? rawChapter : undefined,
    question: rawQuestion || undefined,
    category,
  };
}

interface AssessmentsPageProps {
  courseId: number;
  routeSearch?: string;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenChapterActivity?: (chapterId: number, activityId?: string | null) => void;
}

export function AssessmentsPage(props: AssessmentsPageProps) {
  const flow = useAuthoringFlow();
  if (flow) return <flow.Bank {...props} />;
  return <AssessmentWorkspace {...props} />;
}

export function AssessmentWorkspace({
  courseId,
  routeSearch,
  onOpenCoursewarePage,
  onOpenChapterActivity,
}: AssessmentsPageProps) {
  const flow = useAuthoringFlow();
  const [route, setRoute] = useState<RouteParams>(() => readParams(routeSearch ?? location.search));
  const modern = flow?.production && route.tab === "bank";
  const lastRouteSearchRef = useRef<string | undefined>(routeSearch);
  const [aiOpen, setAiOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [examRevision, setExamRevision] = useState(0);
  const [examCreateSignal, setExamCreateSignal] = useState(0);
  const [examsInSubView, setExamsInSubView] = useState(false);
  const [jobsVisible, setJobsVisible] = useState(false);
  const [recentQuestionIds, setRecentQuestionIds] = useState<string[]>([]);
  const [bankTotal, setBankTotal] = useState<number | null>(null);
  const [draftTotal, setDraftTotal] = useState<number>(0);
  const [examCount, setExamCount] = useState<number | null>(null);
  const [summaryTick, setSummaryTick] = useState(0);
  const [dismissedJobIds, setDismissedJobIds] = useState<Set<string>>(() => new Set());
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const reloadBankRef = useRef<(() => void) | null>(null);
  const questionsActionsRef = useRef<QuestionsActionsHandle | null>(null);
  const canLeave = useCanLeave();
  const revision = flow?.revision;
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    reloadBankRef.current?.();
    setSummaryTick((value) => value + 1);
  }, [revision]);

  const captureJobQuestionIds = useCallback((job: CourseStudioJob) => {
    const rawIds = job.result?.question_ids;
    if (Array.isArray(rawIds)) {
      const ids = rawIds.filter((id): id is string => typeof id === "string" && id.length > 0);
      if (ids.length > 0) setRecentQuestionIds(ids);
    }
  }, []);

  const handleJobDone = useCallback((job: CourseStudioJob) => {
    if (
      job.kind === "exercises_generate"
      || job.kind === "coding_exercises_generate"
      || job.kind === "exam_fill_gaps"
    ) {
      captureJobQuestionIds(job);
      reloadBankRef.current?.();
      setExamRevision((n) => n + 1);
      setSummaryTick((n) => n + 1);
      const created = typeof job.result?.created === "number" ? job.result.created : null;
      const isCoding = job.kind === "coding_exercises_generate";
      const summary =
        created === null
          ? isCoding
            ? "AI 编程出题任务已完成，已刷新题库草稿"
            : "AI 出题任务已完成，已刷新题库草稿"
          : created > 0
            ? isCoding
              ? `AI 编程出题已完成，新增 ${created} 道已验草稿，已刷新题库`
              : `AI 出题已完成，新增 ${created} 道待审题目，已刷新题库`
            : isCoding
              ? "AI 编程出题已完成（未新增题目，可在任务管理查看原因）"
              : "AI 出题已完成（无新增不重复题目）";
      toast.add({ title: summary, type: "success" });
    }
  }, [captureJobQuestionIds]);

  const handleJobEnded = useCallback((job: CourseStudioJob) => {
    if (
      job.kind === "exercises_generate"
      || job.kind === "coding_exercises_generate"
      || job.kind === "exam_fill_gaps"
    ) {
      const created = typeof job.result?.created === "number" ? job.result.created : 0;
      if (created > 0) {
        captureJobQuestionIds(job);
        reloadBankRef.current?.();
        setExamRevision((n) => n + 1);
        setSummaryTick((n) => n + 1);
      }
    }
  }, [captureJobQuestionIds]);

  const studioJobs = useCourseStudioJobs(courseId, handleJobDone, handleJobEnded);
  const assessmentJobs = studioJobs.jobs.filter(
    (j) =>
      j.kind === "exercises_generate"
      || j.kind === "coding_exercises_generate"
      || j.kind === "exam_fill_gaps",
  );
  const recentIdSet = useMemo(() => {
    const ids = new Set<string>(recentQuestionIds);
    const latestFinished = assessmentJobs.find(
      (j) => Array.isArray(j.result?.question_ids) && (j.result?.question_ids as unknown[]).length > 0,
    );
    if (latestFinished && latestFinished.finished_at) {
      const finMs = Date.parse(latestFinished.finished_at);
      if (!Number.isNaN(finMs) && Date.now() - finMs <= 2 * 60 * 60 * 1000) {
        for (const item of latestFinished.result?.question_ids as unknown[]) {
          if (typeof item === "string" && item) ids.add(item);
        }
      }
    }
    return ids;
  }, [assessmentJobs, recentQuestionIds]);
  const outstanding = assessmentJobs.filter(outstandingJob);
  const activeCount = outstanding.filter(
    (j) => j.status === "queued" || j.status === "running",
  ).length;
  const inlineFailedJobs = useMemo(
    () =>
      assessmentJobs.filter(
        (j) =>
          !j.retried
          && (j.status === "failed" || j.status === "interrupted")
          && !dismissedJobIds.has(j.id),
      ),
    [assessmentJobs, dismissedJobIds],
  );

  // Load draft summary & exam count for tab badges
  useEffect(() => {
    const controller = new AbortController();
    void api.get<{ question_count: number; exam_count: number }>(
      "/teacher/courses/" + courseId + "/course-studio/assessment-counts", controller.signal,
    ).then((counts) => {
      if (controller.signal.aborted) return;
      if (typeof counts?.question_count === "number") setDraftTotal(counts.question_count);
      if (typeof counts?.exam_count === "number") setExamCount(counts.exam_count);
    }).catch(() => {
      // Badges are optional. The list retains its own error and retry actions.
    });
    return () => controller.abort();
  }, [courseId, summaryTick, examRevision]);

  useEffect(() => {
    setBankTotal(null);
    setDraftTotal(0);
    setExamCount(null);
    setDismissedJobIds(new Set());
  }, [courseId]);

  useEffect(() => {
    if (routeSearch !== undefined && routeSearch !== lastRouteSearchRef.current) {
      lastRouteSearchRef.current = routeSearch;
      setRoute(readParams(routeSearch));
    }
  }, [routeSearch]);

  useEffect(() => {
    const sync = () => setRoute(readParams());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const updateSearch = useCallback(
    (mutate: (params: URLSearchParams) => void, mode: "push" | "replace" = "replace") => {
      const params = new URLSearchParams(location.search);
      mutate(params);
      const qs = params.toString();
      const target = `${location.pathname}${qs ? `?${qs}` : ""}`;
      if (mode === "push") history.pushState({}, "", target);
      else history.replaceState(history.state, "", target);
      setRoute(readParams());
    },
    [],
  );

  function switchTab(next: string) {
    if (next !== "bank" && next !== "exams" && next !== "assembly") return;
    if (next === route.tab) return;
    if (!canLeave()) return;
    setExamsInSubView(false);
    updateSearch((params) => {
      params.set("tab", next);
      if (next !== "bank") {
        params.delete("view");
        params.delete("kind");
        params.delete("point");
        params.delete("pointName");
        params.delete("status");
        params.delete("reviewable");
        params.delete("question");
      }
      if (next !== "assembly") {
        params.delete("chapter");
        params.delete("category");
      }
    }, "push");
  }

  function clearPoint() {
    updateSearch((params) => {
      params.set("tab", "bank");
      params.delete("point");
      params.delete("pointName");
    });
  }

  function changeChapter(value: string) {
    updateSearch((params) => {
      params.set("tab", "bank");
      if (value === "all") params.delete("chapter");
      else params.set("chapter", value);
    });
  }

  const consumeQuestion = useCallback(() => {
    updateSearch((params) => {
      params.delete("question");
    });
  }, [updateSearch]);

  function changeStatus(value: string) {
    updateSearch((params) => {
      params.set("tab", "bank");
      params.delete("reviewable");
      if (value === "reviewable") {
        params.set("status", "draft");
        params.set("reviewable", "true");
      } else if (value === "all") {
        params.delete("status");
      } else {
        params.set("status", value);
      }
    });
  }

  const handleBankStatsChange = useCallback(
    ({ total, filtered }: { total: number; filtered: boolean }) => {
      if (!filtered) setBankTotal(total);
      else setBankTotal((prev) => (prev === null ? total : prev));
    },
    [],
  );

  const handleBankMutated = useCallback(() => {
    setSummaryTick((n) => n + 1);
  }, []);

  const handleRetryJob = useCallback(
    async (jobId: string) => {
      if (retryingJobId) return;
      setRetryingJobId(jobId);
      try {
        await courseStudioApi.retryJob(courseId, jobId);
        toast.add({ title: "已重新提交失败出题任务", type: "success" });
        studioJobs.refresh();
      } catch (e) {
        toast.add({ title: errorMessage(e), type: "error" });
      } finally {
        setRetryingJobId(null);
      }
    },
    [courseId, retryingJobId, studioJobs],
  );

  const handleDismissJob = useCallback((jobId: string) => {
    setDismissedJobIds((prev) => {
      const next = new Set(prev);
      next.add(jobId);
      return next;
    });
  }, []);

  const handleUsageClick = useCallback(
    (ref: QuestionUsageEntry) => {
      if (ref.kind === "inserted_page" && ref.material_id) {
        if (onOpenCoursewarePage) {
          onOpenCoursewarePage(ref.material_id, ref.after_page_no);
        } else {
          const pageQuery = ref.after_page_no ? `&page=${ref.after_page_no}` : "";
          window.location.assign(
            `/teacher/courseware?course=${courseId}&material=${ref.material_id}${pageQuery}`,
          );
        }
        return;
      }
      if (
        (ref.kind === "assessment" || ref.kind === "practice" || ref.kind === "dynamic_practice")
        && ref.chapter_id
      ) {
        if (onOpenChapterActivity) {
          onOpenChapterActivity(ref.chapter_id, ref.id || null);
        } else {
          window.location.assign(
            `/teacher/courseware?course=${courseId}&chapter=${ref.chapter_id}`,
          );
        }
      }
    },
    [courseId, onOpenCoursewarePage, onOpenChapterActivity],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={modern ? "智能题库" : "题库与试卷"}
        description={modern ? undefined : "统一管理课程题目，以及用于纸质考试与学习通导出的跨章离线试卷。"}
      >
        {(outstanding.length > 0 || studioJobs.error) && (
          <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setJobsVisible(true)}>
            {activeCount > 0 ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <ListTodo aria-hidden="true" />
            )}
            AI 出题任务（{activeCount === outstanding.length && activeCount ? `${activeCount} 进行中` : outstanding.length}）
          </Button>
        )}

        {modern && (
          <>
            <Button variant="ghost" size="sm" onClick={() => switchTab("exams")}>
              <FileSpreadsheet /> 离线组卷{examCount ? `（${examCount}）` : ""}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                <ArrowRightLeft /> 导入与导出 <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="qb-menu">
                <DropdownMenuItem onClick={() => questionsActionsRef.current?.openImportCoding()}>
                  <Upload /> 导入编程题
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setExportOpen(true)}>
                  <Download /> 学习通导出与预检
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" onClick={() => questionsActionsRef.current?.openNewQuestion()}>
              <Plus /> 新建题目
            </Button>
            <Button size="sm" onClick={() => flow.launch("bank", route.point ? Number(route.point) : undefined,
              { chapterId: route.chapter, kind: route.filter })}>
              <Sparkles /> AI 智能出题
            </Button>
          </>
        )}

        {!modern && route.tab === "bank" && (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setExportOpen(true)}>
              <Download aria-hidden="true" />
              学习通导出/预检
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => questionsActionsRef.current?.openImportCoding()}
            >
              <Upload aria-hidden="true" />
              导入编程题
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setAiOpen(true)}>
              <Sparkles aria-hidden="true" />
              AI 智能出题
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => questionsActionsRef.current?.openNewQuestion()}
            >
              <Plus aria-hidden="true" />
              新建题目
            </Button>
          </>
        )}

        {route.tab === "exams" && !examsInSubView && (examCount ?? 0) > 0 && (
          <Button
            type="button"
            size="sm"
            onClick={() => setExamCreateSignal((n) => n + 1)}
          >
            <Plus aria-hidden="true" />
            新建离线试卷
          </Button>
        )}
      </PageHeader>

      <Dialog open={jobsVisible} onOpenChange={setJobsVisible}>
        <DialogContent className="sm:max-w-lg max-h-[80vh] overflow-y-auto" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ListTodo className="size-4 text-primary" aria-hidden="true" />
              AI 创作任务
            </DialogTitle>
          </DialogHeader>
          <ErrorNotice message={studioJobs.error} />
          {outstanding.length > 0
            ? <StudioJobList jobs={outstanding} courseId={courseId} refresh={studioJobs.refresh} />
            : <Empty title="当前没有进行中或待处理的出题任务" />}
        </DialogContent>
      </Dialog>

      <Tabs value={route.tab} onValueChange={switchTab} className="space-y-4">
        {!modern && <TabsList variant="line">
          <TabsTrigger value="bank">
            <Database aria-hidden="true" />
            <span>智能题库</span>
            {bankTotal !== null && (
              <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                {bankTotal}
              </Badge>
            )}
            {draftTotal > 0 && (
              <Badge variant="warning" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                {draftTotal} 待审
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="exams">
            <FileSpreadsheet aria-hidden="true" />
            <span>离线组卷与导出</span>
            {examCount !== null && (
              <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                {examCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>}

        <TabsContent value="bank">
          <Questions
            key={courseId}
            courseId={courseId}
            catalog={modern ? {
              chapter: route.chapter, point: route.point ? Number(route.point) : undefined,
              matrix: route.matrix, kind: route.filter, revision: summaryTick,
              select: ({ chapter, point, matrix, kind }) => updateSearch((params) => {
                if (chapter) params.set("chapter", String(chapter));
                else params.delete("chapter");
                if (point) params.set("point", String(point));
                else params.delete("point");
                params.delete("pointName");
                if (matrix) params.set("view", "matrix");
                else params.delete("view");
                if (kind !== "all") params.set("kind", kind);
                else params.delete("kind");
              }),
            } : undefined}
            chapterId={route.chapter ? String(route.chapter) : "all"}
            onChapterChange={changeChapter}
            initialQuestionId={route.question}
            onConsumeQuestion={consumeQuestion}
            pointId={route.point}
            clearPoint={clearPoint}
            status={route.status}
            onStatusChange={changeStatus}
            hidePrimaryActions
            actionsRef={questionsActionsRef}
            reloadRef={reloadBankRef}
            recentIds={recentIdSet}
            failedJobs={inlineFailedJobs}
            retryingJobId={retryingJobId}
            onRetryJob={(id) => void handleRetryJob(id)}
            onDismissJob={handleDismissJob}
            onStatsChange={handleBankStatsChange}
            onMutated={handleBankMutated}
            onOpenCoursewarePage={onOpenCoursewarePage}
            onUsageClick={handleUsageClick}
          />
        </TabsContent>

        <TabsContent value="exams">
          <ExamsTab
            key={courseId}
            courseId={courseId}
            revision={examRevision}
            createSignal={examCreateSignal}
            hideInlineCreateButton
            onCountChange={setExamCount}
            onSubViewChange={setExamsInSubView}
            onJobSubmitted={() => {
              studioJobs.refresh();
              setJobsVisible(true);
            }}
          />
        </TabsContent>

        {/* Backward-compatible deep link support for ?tab=assembly */}
        {route.tab === "assembly" && (
          <TabsContent value="assembly">
            <ActivityAssemblyTab
              key={courseId}
              courseId={courseId}
              revision={examRevision}
              initialChapterId={route.chapter}
              initialCategory={route.category}
              onJobSubmitted={() => {
                studioJobs.refresh();
                setJobsVisible(true);
              }}
              onOpenCoursewarePage={onOpenCoursewarePage}
              onOpenDraftBank={() => {
                updateSearch((params) => {
                  params.set("tab", "bank");
                  params.set("status", "draft");
                  params.delete("reviewable");
                  params.delete("point");
                  params.delete("pointName");
                  params.delete("chapter");
                  params.delete("category");
                  params.delete("question");
                }, "push");
              }}
              onEditDraftQuestion={(questionId, targetChapterId) => {
                updateSearch((params) => {
                  params.set("tab", "bank");
                  if (targetChapterId > 0) params.set("chapter", String(targetChapterId));
                  else params.delete("chapter");
                  params.set("question", questionId);
                  params.delete("category");
                  params.delete("point");
                  params.delete("pointName");
                  params.delete("status");
                  params.delete("reviewable");
                }, "push");
              }}
            />
          </TabsContent>
        )}
      </Tabs>

      <AiGenerateDialog
        open={aiOpen}
        courseId={courseId}
        initialChapterId={route.chapter}
        onOpenChange={setAiOpen}
        onSubmitted={() => {
          studioJobs.refresh();
          setJobsVisible(true);
        }}
      />

      <XuexitongDialog open={exportOpen} courseId={courseId} onOpenChange={setExportOpen} />
    </div>
  );
}
