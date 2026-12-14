import { useMemo, useState, type FormEvent } from "react";
import { cn } from "cn";
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  FileQuestionMark,
  FileText,
  Inbox,
  Info,
  Layers,
  LoaderCircle,
  NotebookPen,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  School,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { DashboardSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { KIND_LABELS } from "@/features/content-workspace/studio-job-list";
import { api, errorMessage } from "@/lib/api";
import { chapterReleaseState } from "@/lib/chapter-release";
import { releaseMap, type OverviewSummary } from "@/lib/preparation";
import type { Classroom } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import type { GuideTarget } from "./course-guide";

export interface CourseOverviewProps {
  courseId: number;
  courseName?: string;
  courseRevision?: number;
  classroomId: number | null;
  activeClasses?: Classroom[];
  archivedClasses?: Classroom[];
  revision?: number;
  reviewSummary?: ReviewSummary | null;
  openingTown: boolean;
  forceGuideOpen?: boolean;
  onEnterTown: (classroomId: number) => void;
  onCreateClass: () => void;
  onCourseRenamed?: () => void;
  onExportCourse?: () => void;
  exportingCourse?: boolean;
  onOpenStudents: (classroomId: number) => void;
  onOpenSchedule: (classroomId: number) => void;
  onOpenAnalytics: (classroomId: number, target?: "insights" | "judge") => void;
  onOpenReview: (tab?: "review" | "jobs") => void;
  onOpenChapter: (chapterId: number) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  pageHref: (target: GuideTarget, extra?: Record<string, string>) => string;
  onNavigate: (target: GuideTarget, extra?: Record<string, string>) => void;
}

interface ReviewSummary {
  total?: number;
  material_count: number;
  question_count: number;
  narration_count?: number;
}

interface OnboardingStepItem {
  id: number;
  title: string;
  done: boolean;
  summary: string;
  onClick: () => void;
}

const CHAPTER_PREFIX_RE =
  /^第\s*(?:\d+|[零一二三四五六七八九十百千万两]+)\s*章/;

function chapterTitleHasPrefix(title: string): boolean {
  return CHAPTER_PREFIX_RE.test(title.trim());
}

function onboardingCollapsedKey(courseId: number) {
  return `pythontopia_onboard_collapsed_${courseId}`;
}

function readCollapsedPreference(courseId: number): boolean | null {
  try {
    const raw = localStorage.getItem(onboardingCollapsedKey(courseId));
    if (raw === "1" || raw === "true") return true;
    if (raw === "0" || raw === "false") return false;
    return null;
  } catch {
    return null;
  }
}

function writeCollapsedPreference(courseId: number, collapsed: boolean) {
  try {
    localStorage.setItem(
      onboardingCollapsedKey(courseId),
      collapsed ? "1" : "0",
    );
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.add({ title: "班级加入码已复制", type: "success" });
  } catch {
    toast.add({ title: "复制失败，请手动选中复制", type: "error" });
  }
}

export function CourseOverview({
  courseId,
  courseName,
  courseRevision,
  classroomId,
  activeClasses,
  archivedClasses,
  revision = 0,
  reviewSummary: externalReviewSummary,
  forceGuideOpen = false,
  onCreateClass,
  onCourseRenamed,
  onExportCourse,
  exportingCourse = false,
  onOpenStudents,
  onOpenSchedule,
  onOpenAnalytics,
  onOpenReview,
  onOpenChapter,
  onNavigate,
}: CourseOverviewProps) {
  const summary = useResource<OverviewSummary>(
    "/teacher/courses/" + courseId + "/preparation-summary", revision,
  );
  const data = summary.data;
  const d = data?.onboarding;
  const reviewSummary = externalReviewSummary ?? data?.review_summary;
  const releasesByClassroom = useMemo(() => releaseMap(data), [data]);
  const loadedReleaseRoomIds = useMemo(() => new Set(releasesByClassroom.keys()), [releasesByClassroom]);
  const releasesLoaded = Boolean(data);

  // Course rename dialog state (C2)
  const [renamedOverride, setRenamedOverride] = useState<{
    courseId: number;
    baseName?: string;
    name: string;
    revision?: number;
  } | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [fallbackExporting, setFallbackExporting] = useState(false);

  const activeOverride =
    renamedOverride &&
    renamedOverride.courseId === courseId &&
    renamedOverride.baseName === courseName
      ? renamedOverride
      : null;
  const displayCourseName = activeOverride?.name ?? courseName;
  const isExporting = exportingCourse || fallbackExporting;

  function openRenameDialog() {
    setRenameValue(displayCourseName ?? "");
    setRenameError("");
    setRenameOpen(true);
  }

  async function handleRenameSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = renameValue.trim();
    if (!trimmed || renameBusy) return;
    if (trimmed === (displayCourseName ?? "").trim()) {
      setRenameOpen(false);
      return;
    }
    setRenameBusy(true);
    setRenameError("");
    try {
      let expectedRevision =
        typeof activeOverride?.revision === "number" &&
        activeOverride.revision >= 1
          ? activeOverride.revision
          : typeof courseRevision === "number" && courseRevision >= 1
            ? courseRevision
            : null;
      if (expectedRevision === null) {
        const detail = await api.get<{ revision?: number }>(
          `/teacher/courses/${courseId}`,
        );
        expectedRevision =
          typeof detail?.revision === "number" && detail.revision >= 1
            ? detail.revision
            : 1;
      }
      const updated = await api.patch<{ revision?: number }>(
        `/teacher/courses/${courseId}`,
        {
          name: trimmed,
          expected_revision: expectedRevision,
        },
      );
      setRenamedOverride({
        courseId,
        baseName: courseName,
        name: trimmed,
        revision:
          typeof updated?.revision === "number"
            ? updated.revision
            : expectedRevision + 1,
      });
      setRenameOpen(false);
      toast.add({ title: "课程名称已更新", type: "success" });
      onCourseRenamed?.();
    } catch (err) {
      setRenameError(errorMessage(err));
    } finally {
      setRenameBusy(false);
    }
  }

  async function handleExportClick() {
    if (isExporting) return;
    if (onExportCourse) {
      onExportCourse();
      return;
    }
    setFallbackExporting(true);
    const toastId = toast.add({
      type: "loading",
      timeout: 0,
      title: `正在导出课程包 · ${displayCourseName || "当前课程"}`,
      description: "正在打包章节、题库、讲稿与媒体文件…",
    });
    try {
      const result = await api.get<{ directory?: string; path?: string }>(
        `/teacher/courses/${courseId}/export`,
      );
      toast.update(toastId, {
        type: "success",
        timeout: 6000,
        title: "课程包已导出",
        description: result?.path ? `已保存至 ${result.path}` : undefined,
      });
    } catch (err) {
      toast.update(toastId, {
        type: "error",
        timeout: 6000,
        title: "课程包导出失败",
        description: errorMessage(err),
      });
    } finally {
      setFallbackExporting(false);
    }
  }

  const activityStats = useMemo(() => ({
    published: d ? d.published_practice_count + d.published_assessment_count : 0,
    draft: data?.draft_activity_count ?? 0,
  }), [data, d]);

  // Collapsible 7-step onboarding state persisted per courseId (C1)
  const [collapsedPrefState, setCollapsedPrefState] = useState<{
    courseId: number;
    value: boolean | null;
  }>(() => ({
    courseId,
    value: readCollapsedPreference(courseId),
  }));
  const [completeExpandedState, setCompleteExpandedState] = useState<{
    courseId: number;
    expanded: boolean;
  }>(() => ({ courseId, expanded: false }));

  const savedCollapsedPref =
    collapsedPrefState.courseId === courseId
      ? collapsedPrefState.value
      : readCollapsedPreference(courseId);
  const completeExpanded =
    completeExpandedState.courseId === courseId
      ? completeExpandedState.expanded
      : false;

  const onboardingSteps = useMemo<OnboardingStepItem[]>(() => {
    if (!d) return [];
    const firstMissingRosterRoom =
      d.classrooms.find((room) => room.student_count === 0) ??
      d.classrooms[0] ??
      null;
    const scheduleTargetRoomId =
      classroomId ?? d.classrooms[0]?.id ?? activeClasses?.[0]?.id ?? null;

    return [
      {
        id: 1,
        title: "创建教学班",
        done: d.classrooms.length > 0,
        summary:
          d.classrooms.length > 0
            ? `已有 ${d.classrooms.length} 个在教班`
            : "尚未建班",
        onClick: onCreateClass,
      },
      {
        id: 2,
        title: "导入学生名单",
        done: d.student_count > 0,
        summary:
          d.student_count > 0 ? `在籍 ${d.student_count} 人` : "等待导入",
        onClick: () => {
          if (firstMissingRosterRoom) {
            onOpenStudents(firstMissingRosterRoom.id);
          } else {
            onNavigate("classes");
          }
        },
      },
      {
        id: 3,
        title: "上传课件资料",
        done: d.chapter_count > 0 && d.ready_material_count > 0,
        summary:
          d.chapter_count === 0 && d.ready_material_count === 0
            ? "支持批量导入 PPT 自动分章"
            : `${d.chapter_count} 章 · ${d.ready_material_count} 份课件`,
        onClick: () => onNavigate("courseware"),
      },
      {
        id: 4,
        title: "整理讲稿与知识点",
        done:
          d.chapter_count > 0 &&
          d.ready_material_count > 0 &&
          d.knowledge_point_count > 0 &&
          (d.narratable_material_count === 0 ||
            (d.narration_accepted_pages > 0 && d.audio_ready_pages > 0)),
        summary:
          d.narratable_material_count > 0
            ? `已审 ${d.narration_accepted_pages} 页 · ${d.knowledge_point_count} 知识点`
            : `${d.knowledge_point_count} 个知识点`,
        onClick: () => onNavigate("courseware"),
      },
      {
        id: 5,
        title: "准备课程题库",
        done: d.ready_question_count > 0,
        summary:
          d.ready_question_count > 0
            ? `可用 ${d.ready_question_count} 题`
            : d.draft_question_count > 0
              ? `${d.draft_question_count} 题待审`
              : "尚未录入题目",
        onClick: () => onNavigate("assessments", { tab: "bank" }),
      },
      {
        id: 6,
        title: "配置练习与测验",
        done:
          d.published_practice_count > 0 && d.published_assessment_count > 0,
        summary:
          activityStats.draft > 0
            ? `已发布 练习 ${d.published_practice_count} · 测验 ${d.published_assessment_count}（${activityStats.draft} 草稿）`
            : `已发布 练习 ${d.published_practice_count} · 测验 ${d.published_assessment_count}`,
        onClick: () => onNavigate("courseware"),
      },
      {
        id: 7,
        title: "向班级开放章节",
        done: d.open_chapter_count > 0 || d.scheduled_chapter_count > 0,
        summary:
          d.open_chapter_count > 0
            ? `已开放 ${d.open_chapter_count} 章`
            : d.scheduled_chapter_count > 0
              ? `定时 ${d.scheduled_chapter_count} 章`
              : "尚未开放",
        onClick: () => {
          if (scheduleTargetRoomId !== null) {
            onOpenSchedule(scheduleTargetRoomId);
          } else {
            onNavigate("classes");
          }
        },
      },
    ];
  }, [
    d,
    activityStats.draft,
    classroomId,
    activeClasses,
    onCreateClass,
    onOpenStudents,
    onOpenSchedule,
    onNavigate,
  ]);

  const doneCount = useMemo(
    () => onboardingSteps.filter((step) => step.done).length,
    [onboardingSteps],
  );
  const firstPendingStep = useMemo(
    () => onboardingSteps.find((step) => !step.done) ?? null,
    [onboardingSteps],
  );
  const onboardingComplete = Boolean(d && doneCount >= 7);
  const onboardingProgressPct = Math.round((doneCount / 7) * 100);
  const isOnboardingCollapsed = onboardingComplete
    ? forceGuideOpen
      ? false
      : !completeExpanded
    : savedCollapsedPref !== null
      ? savedCollapsedPref
      : false;

  function setOnboardingCollapsed(next: boolean) {
    if (onboardingComplete) {
      setCompleteExpandedState({ courseId, expanded: !next });
      return;
    }
    writeCollapsedPreference(courseId, next);
    setCollapsedPrefState({ courseId, value: next });
  }

  const chapters = useMemo(() => data?.chapters ?? [], [data]);
  const failedJobs = data?.failed_jobs ?? [];
  const attentionCount = data?.failed_job_count ?? 0;

  // Pending review counts (C3)
  const pendingNarrationPages = d
    ? typeof reviewSummary?.narration_count === "number"
      ? reviewSummary.narration_count
      : d.narration_draft_pages
    : 0;
  const pendingDraftQuestions = d
    ? typeof reviewSummary?.question_count === "number"
      ? reviewSummary.question_count
      : d.draft_question_count
    : 0;
  const pendingReviewTotal = pendingNarrationPages + pendingDraftQuestions;

  // New-class launch reminders (C4)
  const roomHints = useMemo(() => {
    if (!d) return [];
    const totalChapters = chapters.length || d.chapter_count;
    const chapterIdSet =
      chapters.length > 0 ? new Set(chapters.map((ch) => ch.id)) : null;

    return d.classrooms
      .map((room) => {
        const missingRoster = room.student_count === 0;
        let missingRelease = false;
        if (totalChapters > 0 && loadedReleaseRoomIds.has(room.id)) {
          const list = releasesByClassroom.get(room.id) ?? [];
          const relevant = chapterIdSet
            ? list.filter((rel) => chapterIdSet.has(rel.chapter_id))
            : list;
          const openedOrScheduled = relevant.filter((rel) => {
            const state = chapterReleaseState(rel);
            return state === "published" || state === "scheduled";
          }).length;
          missingRelease = openedOrScheduled === 0;
        }
        return { room, missingRoster, missingRelease };
      })
      .filter((item) => item.missingRoster || item.missingRelease);
  }, [d, chapters, loadedReleaseRoomIds, releasesByClassroom]);

  // Per-classroom chapter release progress for bottom table (C5)
  const roomOpenProgress = useMemo(() => {
    const map = new Map<
      number,
      { loaded: boolean; published: number; scheduled: number }
    >();
    if (!d) return map;
    const chapterIdSet =
      chapters.length > 0 ? new Set(chapters.map((ch) => ch.id)) : null;

    for (const room of d.classrooms) {
      if (!loadedReleaseRoomIds.has(room.id)) {
        map.set(room.id, { loaded: false, published: 0, scheduled: 0 });
        continue;
      }
      const list = releasesByClassroom.get(room.id) ?? [];
      const relevant = chapterIdSet
        ? list.filter((rel) => chapterIdSet.has(rel.chapter_id))
        : list;
      let published = 0;
      let scheduled = 0;
      for (const rel of relevant) {
        const state = chapterReleaseState(rel);
        if (state === "published") published += 1;
        else if (state === "scheduled") scheduled += 1;
      }
      map.set(room.id, { loaded: true, published, scheduled });
    }
    return map;
  }, [d, chapters, loadedReleaseRoomIds, releasesByClassroom]);

  if (summary.loading && !d) return <DashboardSkeleton />;

  const archivedCount = archivedClasses?.length ?? 0;
  const totalChaptersCount = d ? chapters.length || d.chapter_count : 0;
  const hasTodayUrgentItems =
    attentionCount > 0 ||
    pendingNarrationPages > 0 ||
    pendingDraftQuestions > 0;

  function handleAttentionCardClick() {
    if (attentionCount > 0) {
      onOpenReview("jobs");
      return;
    }
    const targetRoomId =
      classroomId ??
      d?.classrooms[0]?.id ??
      activeClasses?.[0]?.id ??
      archivedClasses?.[0]?.id ??
      null;
    if (targetRoomId !== null) {
      onOpenAnalytics(targetRoomId, "judge");
    } else {
      onOpenReview("jobs");
    }
  }

  return (
    <div className="space-y-4">
      {/* C2: Course Overview Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-bold tracking-tight break-words">
            {displayCourseName || "课程概览"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            备课进度、待处理事项和各班运行情况都在这一页。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={openRenameDialog}>
            <Pencil aria-hidden />
            课程名称
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={isExporting}
            aria-busy={isExporting}
            onClick={() => void handleExportClick()}
          >
            {isExporting ? (
              <LoaderCircle
                className="animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            ) : (
              <Package aria-hidden />
            )}
            {isExporting ? "正在导出…" : "导出课程包"}
          </Button>
          <Button size="sm" onClick={() => onNavigate("courseware")}>
            <Layers aria-hidden />
            去备课
          </Button>
        </div>
      </div>

      {summary.error && (
        <div className="flex items-center gap-3">
          <ErrorNotice message={summary.error} />
          <Button variant="outline" size="sm" onClick={summary.reload}>重新加载概览</Button>
        </div>
      )}

      {d && (
        <>
          {/* C1: Collapsible 7-Step Horizontal Onboarding Strip */}
          {isOnboardingCollapsed ? (
            <div
              data-slot="onboarding-summary-bar"
              data-complete={onboardingComplete ? "true" : undefined}
              className={cn(
                "flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 text-sm shadow-2xs",
                onboardingComplete
                  ? "border-emerald-200/80 bg-emerald-50/75 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100"
                  : "bg-card",
              )}
            >
              <div className="flex items-center gap-2">
                {onboardingComplete ? (
                  <CheckCircle2
                    className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden
                  />
                ) : (
                  <Compass
                    className="size-4 shrink-0 text-primary"
                    aria-hidden
                  />
                )}
                <span className="font-semibold tabular-nums">
                  {onboardingComplete
                    ? `已满足开课条件（${doneCount}/7）`
                    : `开课准备 ${doneCount}/7`}
                </span>
              </div>
              {onboardingComplete ? (
                <span className="text-xs text-emerald-800/85 dark:text-emerald-300/85">
                  基础开课流程已就绪，可按授课进度继续完善各章备课
                </span>
              ) : (
                <>
                  <Progress
                    value={onboardingProgressPct}
                    className="w-32 shrink-0"
                    indicatorClassName="bg-emerald-600"
                    aria-label="开课准备进度"
                  />
                  <span className="text-xs text-muted-foreground">
                    {firstPendingStep
                      ? `下一步：${firstPendingStep.title}`
                      : "已满足开课条件"}
                  </span>
                </>
              )}
              <div className="ml-auto flex items-center gap-1.5">
                {firstPendingStep && (
                  <Button size="xs" onClick={firstPendingStep.onClick}>
                    <ArrowRight aria-hidden />
                    继续
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  className={cn(
                    onboardingComplete &&
                      "text-emerald-800 hover:bg-emerald-100/80 hover:text-emerald-950 dark:text-emerald-200 dark:hover:bg-emerald-900/50",
                  )}
                  onClick={() => setOnboardingCollapsed(false)}
                >
                  <ChevronDown aria-hidden />
                  {onboardingComplete ? "展开查看" : "展开"}
                </Button>
              </div>
            </div>
          ) : (
            <Card size="sm">
              <CardHeader className="border-b pb-3">
                <CardTitle>
                  <h2 className="flex items-center gap-2 text-base font-bold">
                    {onboardingComplete ? (
                      <CheckCircle2
                        className="size-4 shrink-0 text-emerald-600"
                        aria-hidden
                      />
                    ) : (
                      <Compass
                        className="size-4 shrink-0 text-primary"
                        aria-hidden
                      />
                    )}
                    <span className="tabular-nums">
                      开课准备 · 已完成 {doneCount} / 7 步
                    </span>
                  </h2>
                </CardTitle>
                <CardDescription
                  className={cn(
                    "text-xs",
                    !firstPendingStep &&
                      "font-medium text-emerald-700 dark:text-emerald-400",
                  )}
                >
                  {firstPendingStep
                    ? `建议下一步：第 ${firstPendingStep.id} 步「${firstPendingStep.title}」`
                    : "已满足开课条件，可按授课进度继续完善各章备课"}
                </CardDescription>
                <CardAction className="flex flex-wrap items-center gap-1.5">
                  {firstPendingStep && (
                    <Button size="sm" onClick={firstPendingStep.onClick}>
                      <ArrowRight aria-hidden />
                      继续：{firstPendingStep.title}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setOnboardingCollapsed(true)}
                  >
                    <ChevronUp aria-hidden />
                    收起
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-3">
                <Progress
                  value={onboardingProgressPct}
                  indicatorClassName="bg-emerald-600"
                  aria-label="开课准备进度"
                />
                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
                  {onboardingSteps.map((step) => {
                    const isCurrent =
                      !step.done && firstPendingStep?.id === step.id;
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={step.onClick}
                        className={cn(
                          "group flex flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          step.done
                            ? "border-transparent bg-emerald-50/80 hover:bg-emerald-100/70 dark:bg-emerald-950/35"
                            : isCurrent
                              ? "border-primary/50 bg-primary/5 hover:border-primary hover:bg-primary/10"
                              : "border-transparent bg-muted/40 hover:bg-muted/75",
                        )}
                      >
                        <div className="flex items-center gap-1 text-[11px] font-semibold">
                          {step.done ? (
                            <>
                              <CheckCircle2
                                className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                aria-hidden
                              />
                              <span className="text-emerald-700 dark:text-emerald-400">
                                已完成
                              </span>
                            </>
                          ) : (
                            <span
                              className={cn(
                                "tabular-nums",
                                isCurrent
                                  ? "text-primary"
                                  : "text-muted-foreground",
                              )}
                            >
                              步骤 {step.id}
                            </span>
                          )}
                        </div>
                        <div className="text-xs leading-snug font-semibold text-foreground">
                          {step.title}
                        </div>
                        <div
                          className="line-clamp-1 text-[11px] leading-tight text-muted-foreground"
                          title={step.summary}
                        >
                          {step.summary}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {/* C4: New Class Launch Reminder */}
          {roomHints.length > 0 && (
            <Alert variant="info">
              <Info aria-hidden />
              <AlertTitle>新班开课提醒</AlertTitle>
              <AlertDescription className="w-full space-y-2 pt-1 text-blue-950/90 dark:text-blue-100/90">
                {roomHints.map(({ room, missingRoster, missingRelease }) => (
                  <div
                    key={room.id}
                    className="flex w-full flex-wrap items-center justify-between gap-2"
                  >
                    <span>
                      <strong className="font-medium text-blue-950 dark:text-blue-50">
                        {room.name}
                      </strong>{" "}
                      {missingRoster && missingRelease
                        ? "尚未导入学生名单，且未开放任何章节"
                        : missingRoster
                          ? "尚未导入学生名单"
                          : "尚未开放或定时开放任何章节"}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {missingRoster && (
                        <Button
                          size="xs"
                          variant="outline"
                          className="bg-background"
                          onClick={() => onOpenStudents(room.id)}
                        >
                          <Users aria-hidden />
                          导入学生名单
                        </Button>
                      )}
                      {missingRelease && (
                        <Button
                          size="xs"
                          variant="outline"
                          className="bg-background"
                          onClick={() => onOpenSchedule(room.id)}
                        >
                          <CalendarDays aria-hidden />
                          章节安排
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </AlertDescription>
            </Alert>
          )}

          {/* C3: 4 Clickable KPI Action Cards */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => onNavigate("courseware")}
              className="group block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card
                size="sm"
                className="h-full gap-1.5 transition-colors group-hover:bg-muted/35 group-hover:ring-primary/35"
              >
                <CardHeader>
                  <CardDescription className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <Layers className="size-3.5" aria-hidden />
                      章节与课件
                    </span>
                    <ArrowRight
                      className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      aria-hidden
                    />
                  </CardDescription>
                  <CardTitle className="font-mono text-2xl font-bold tabular-nums">
                    {d.chapter_count} 章 · {d.material_count} 份
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  {d.knowledge_point_count} 知识点 · 练习测验 {activityStats.published}{" "}
                  已发布
                  {activityStats.draft > 0 ? ` · ${activityStats.draft} 草稿` : ""}
                </CardContent>
              </Card>
            </button>

            <button
              type="button"
              onClick={() => onOpenReview("review")}
              className="group block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card
                size="sm"
                className="h-full gap-1.5 transition-colors group-hover:bg-muted/35 group-hover:ring-primary/35"
              >
                <CardHeader>
                  <CardDescription className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <NotebookPen className="size-3.5" aria-hidden />
                      待审核内容
                    </span>
                    <ArrowRight
                      className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      aria-hidden
                    />
                  </CardDescription>
                  <CardTitle
                    className={cn(
                      "font-mono text-2xl font-bold tabular-nums",
                      pendingReviewTotal > 0
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-emerald-600 dark:text-emerald-400",
                    )}
                  >
                    {pendingReviewTotal} 项
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  讲稿待审 {pendingNarrationPages} 页 · 题目草稿{" "}
                  {pendingDraftQuestions} 道
                </CardContent>
              </Card>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("classes")}
              className="group block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card
                size="sm"
                className="h-full gap-1.5 transition-colors group-hover:bg-muted/35 group-hover:ring-primary/35"
              >
                <CardHeader>
                  <CardDescription className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <School className="size-3.5" aria-hidden />
                      在教班级与学生
                    </span>
                    <ArrowRight
                      className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      aria-hidden
                    />
                  </CardDescription>
                  <CardTitle className="font-mono text-2xl font-bold tabular-nums">
                    {d.classrooms.length} 班 · {d.student_count} 人
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  {archivedCount > 0
                    ? `另有 ${archivedCount} 个归档班可查历史`
                    : "含全部在教班学生"}
                </CardContent>
              </Card>
            </button>

            <button
              type="button"
              onClick={handleAttentionCardClick}
              className="group block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Card
                size="sm"
                className="h-full gap-1.5 transition-colors group-hover:bg-muted/35 group-hover:ring-primary/35"
              >
                <CardHeader>
                  <CardDescription className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldAlert className="size-3.5" aria-hidden />
                      需要关注
                    </span>
                    <ArrowRight
                      className="size-3.5 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      aria-hidden
                    />
                  </CardDescription>
                  <CardTitle
                    className={cn(
                      "font-mono text-2xl font-bold tabular-nums",
                      attentionCount > 0
                        ? "text-destructive"
                        : "text-emerald-600 dark:text-emerald-400",
                    )}
                  >
                    {attentionCount} 项
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  {attentionCount > 0
                    ? `任务异常 ${attentionCount} 项 · 点击打开后台任务重试`
                    : pendingReviewTotal > 0
                      ? `任务异常 0 项 · 另有 ${pendingReviewTotal} 项待审，可前往判题核查`
                      : "任务异常 0 项 · 可前往判题监控核查"}
                </CardContent>
              </Card>
            </button>
          </div>

          {/* C3 + C5: Balanced 2-Column Section (Left: Chapter Prep Progress; Right: Today's Action Items + Active Classrooms) */}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card className="min-w-0 gap-0 pb-0">
              <CardHeader className="border-b">
                <CardTitle>
                  <h2 className="text-base font-bold">章节备课进度</h2>
                </CardTitle>
                <CardDescription>
                  点击章节即可进入对应备课页补齐缺口
                </CardDescription>
                <CardAction>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onNavigate("courseware")}
                  >
                    <Layers aria-hidden />
                    打开备课
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="divide-y px-0">
                {chapters.length === 0 ? (
                  <div className="space-y-3 px-4 py-8 text-center">
                    <p className="text-sm text-muted-foreground">
                      还没有章节，可在备课页批量导入多份 PPT 自动分章，或手动创建第一章。
                    </p>
                    <Button
                      size="sm"
                      onClick={() => onNavigate("courseware")}
                    >
                      <Plus aria-hidden />
                      创建第一章
                    </Button>
                  </div>
                ) : (
                  chapters.map((chapter, index) => (
                    <button
                      key={chapter.id}
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none"
                      onClick={() => onOpenChapter(chapter.id)}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        {!chapterTitleHasPrefix(chapter.title) && (
                          <Badge
                            variant="secondary"
                            className="shrink-0 font-mono tabular-nums"
                          >
                            第 {chapter.order_index || index + 1} 章
                          </Badge>
                        )}
                        <span className="truncate font-medium">
                          {chapter.title}
                        </span>
                      </div>
                      <Progress
                        value={chapter.percent}
                        className="w-20 shrink-0 sm:w-28"
                        indicatorClassName={
                          chapter.percent === 100 ? "bg-emerald-600" : undefined
                        }
                        aria-label={`${chapter.title}备课完成度`}
                      />
                      <span className="w-9 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {chapter.percent}%
                      </span>
                      <span
                        className={cn(
                          "w-14 shrink-0 text-right text-xs font-medium tabular-nums",
                          chapter.todo_count > 0
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-emerald-700 dark:text-emerald-400",
                        )}
                      >
                        {chapter.todo_count > 0
                          ? `${chapter.todo_count} 待办`
                          : "已就绪"}
                      </span>
                    </button>
                  ))
                )}
              </CardContent>
            </Card>

            <div className="min-w-0 space-y-4">
              <Card>
                <CardHeader className="border-b">
                  <CardTitle>
                    <h2 className="text-base font-bold">今天要处理</h2>
                  </CardTitle>
                  <CardDescription>
                    异常后台任务、待审讲稿与待审题目草稿
                  </CardDescription>
                  <CardAction>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        onOpenReview(attentionCount > 0 ? "jobs" : "review")
                      }
                    >
                      <Inbox aria-hidden />
                      待处理中心
                    </Button>
                  </CardAction>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {failedJobs.slice(0, 2).map((job) => (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/8 px-3 py-2.5 text-sm"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <AlertTriangle
                          className="mt-0.5 size-4 shrink-0 text-destructive"
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-destructive">
                            {job.status === "interrupted"
                              ? "任务中断"
                              : "任务失败"}
                            ：{KIND_LABELS[job.kind] ?? "后台任务"}
                          </p>
                          <p className="mt-0.5 line-clamp-2 text-xs text-destructive/85">
                            {job.message ||
                              job.error ||
                              "请前往后台任务查看详情并重试"}
                          </p>
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant="outline"
                        className="shrink-0 bg-background"
                        onClick={() => onOpenReview("jobs")}
                      >
                        <RotateCcw aria-hidden />
                        处理重试
                      </Button>
                    </div>
                  ))}

                  {attentionCount > 2 && (
                    <p className="text-right text-xs text-muted-foreground">
                      另有 {attentionCount - 2} 条异常任务，可在「待处理」中心查看
                    </p>
                  )}

                  {pendingNarrationPages > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50/80 px-3 py-2.5 text-sm dark:bg-amber-950/30">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <FileText
                          className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-amber-950 dark:text-amber-100">
                            {pendingNarrationPages} 页讲稿待审
                          </p>
                          <p className="mt-0.5 text-xs text-amber-900/80 dark:text-amber-200/80">
                            {reviewSummary && reviewSummary.material_count > 0
                              ? `涉及 ${reviewSummary.material_count} 份课件，审校通过后学生才可收听`
                              : "审校通过后可合成语音并对学生开放"}
                          </p>
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant="outline"
                        className="shrink-0 bg-background"
                        onClick={() => onOpenReview("review")}
                      >
                        <NotebookPen aria-hidden />
                        去审校
                      </Button>
                    </div>
                  )}

                  {pendingDraftQuestions > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50/80 px-3 py-2.5 text-sm dark:bg-amber-950/30">
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <FileQuestionMark
                          className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="font-medium text-amber-950 dark:text-amber-100">
                            {pendingDraftQuestions} 道待审题目草稿
                          </p>
                          <p className="mt-0.5 text-xs text-amber-900/80 dark:text-amber-200/80">
                            审核通过后即可用于课堂练习、单元测验与随堂小测
                          </p>
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant="outline"
                        className="shrink-0 bg-background"
                        onClick={() => onOpenReview("review")}
                      >
                        <CheckSquare aria-hidden />
                        审题
                      </Button>
                    </div>
                  )}

                  {!hasTodayUrgentItems && (
                    <div
                      role="status"
                      className="flex items-start gap-2.5 rounded-lg bg-emerald-50/70 px-3.5 py-3 text-sm text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100"
                    >
                      <CheckCircle2
                        className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                        aria-hidden
                      />
                      <div className="space-y-0.5">
                        <p className="font-medium">
                          当前没有紧急待办，可继续备课或查看学情
                        </p>
                        <p className="text-xs text-emerald-900/80 dark:text-emerald-200/80">
                          待审讲稿、题目草稿与后台任务均已清零。
                        </p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="gap-0 pb-0">
                <CardHeader className="border-b">
                  <CardTitle>
                    <h2 className="text-base font-bold">在教班级</h2>
                  </CardTitle>
                  <CardDescription>
                    点击快捷操作直达该班学生名单、章节安排或学期统计
                  </CardDescription>
                  <CardAction>
                    <Button size="xs" variant="outline" onClick={onCreateClass}>
                      <Plus aria-hidden />
                      新建教学班
                    </Button>
                  </CardAction>
                </CardHeader>
                <CardContent className="divide-y px-0">
                  {d.classrooms.length === 0 ? (
                    <div className="space-y-3 px-6 py-8 text-center">
                      <p className="text-sm font-medium text-foreground">
                        本课程还没有教学班
                      </p>
                      <p className="text-xs text-muted-foreground">
                        创建教学班后可生成加入码、导入学生名单并按节奏开放章节。
                      </p>
                      <Button size="sm" onClick={onCreateClass}>
                        <Plus aria-hidden />
                        创建第一个教学班
                      </Button>
                    </div>
                  ) : (
                    d.classrooms.map((room) => {
                      const openInfo = roomOpenProgress.get(room.id);
                      const openPct =
                        totalChaptersCount > 0 && openInfo?.loaded
                          ? Math.round(
                              (openInfo.published / totalChaptersCount) * 100,
                            )
                          : 0;
                      return (
                        <div key={room.id} className="space-y-2.5 px-4 py-3 text-sm">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-foreground">
                                  {room.name}
                                </span>
                                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                  {room.student_count} 人
                                </span>
                              </div>
                              {room.join_code && (
                                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                  <span>加入码</span>
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-foreground transition-colors hover:bg-muted"
                                    title="点击复制加入码"
                                    aria-label={`复制${room.name}的加入码`}
                                    onClick={() => void copyCode(room.join_code)}
                                  >
                                    {room.join_code}
                                    <Copy
                                      className="size-3 text-muted-foreground"
                                      aria-hidden
                                    />
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => onOpenStudents(room.id)}
                              >
                                <Users aria-hidden />
                                学生名单
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => onOpenSchedule(room.id)}
                              >
                                <CalendarDays aria-hidden />
                                章节安排
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() =>
                                  onOpenAnalytics(room.id, "insights")
                                }
                              >
                                <ChartNoAxesCombined aria-hidden />
                                学期统计
                              </Button>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {totalChaptersCount === 0 ? (
                              <span className="text-xs text-muted-foreground">
                                暂无章节
                              </span>
                            ) : openInfo?.loaded ? (
                              <>
                                <Progress
                                  value={openPct}
                                  className="w-24 shrink-0"
                                  indicatorClassName={
                                    openInfo.published >= totalChaptersCount
                                      ? "bg-emerald-600"
                                      : undefined
                                  }
                                  aria-label={`${room.name}开放进度`}
                                />
                                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                  {openInfo.published} / {totalChaptersCount}{" "}
                                  章已开放
                                </span>
                                {openInfo.scheduled > 0 && (
                                  <Badge
                                    variant="info"
                                    className="tabular-nums"
                                  >
                                    {openInfo.scheduled} 章定时
                                  </Badge>
                                )}
                              </>
                            ) : !releasesLoaded ? (
                              <span className="text-xs text-muted-foreground">
                                加载中…
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                —
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      )}

      {/* C2: Rename Course Dialog */}
      <Dialog
        open={renameOpen}
        onOpenChange={(open) => {
          if (!open && !renameBusy) setRenameOpen(false);
        }}
      >
        <DialogContent showCloseButton={!renameBusy}>
          <DialogHeader>
            <DialogTitle>修改课程名称</DialogTitle>
            <DialogDescription>
              修改后将同步更新课程列表、顶部标题与教学班归属显示。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => void handleRenameSubmit(event)}
          >
            <ErrorNotice message={renameError} />
            <div className="grid gap-2">
              <Label htmlFor="overview-course-name">课程名称</Label>
              <Input
                id="overview-course-name"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                disabled={renameBusy}
                maxLength={200}
                required
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={renameBusy}
                onClick={() => setRenameOpen(false)}
              >
                <X aria-hidden />
                取消
              </Button>
              <Button
                type="submit"
                disabled={renameBusy || !renameValue.trim()}
              >
                {renameBusy ? (
                  <LoaderCircle
                    className="animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : (
                  <Check aria-hidden />
                )}
                {renameBusy ? "保存中…" : "保存名称"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
