import { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  ClipboardCheck,
  Code2,
  Download,
  Eye,
  FileQuestionMark,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  List,
  LoaderCircle,
  Lock,
  RefreshCw,
  Unlock,
  X,
} from "lucide-react";
import {
  ErrorNotice,
  ListEmpty,
  PageHeader,
  TableSearch,
} from "@/components/common";
import { DashboardSkeleton } from "@/components/skeletons";
import { ManagementTable } from "@/components/management-table";
import { PaginatedRows } from "@/components/paginated-rows";
import { SelectField } from "@/components/select-field";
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
import { GroupedBarChart, type GroupedBarRow } from "@/components/ui/chart";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress, SegmentedProgress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { useResource } from "@/lib/use-resource";
import { ChapterStarsSupervisionCard, deriveChapterStarAnalytics } from "./chapter-stars-panel";
import { CompactTableHead, shortChapterLabel } from "./compact-table-head";
import { exportActivityReport } from "./export-report";
import { resolveSheetTopFocus } from "./shared/sheet-focus";
import { CHAPTER_STAGE_CHART_CONFIG } from "./shared/stage-palette";
import { StudentRecordSheet } from "./student-record-sheet";
import { useCourseInsights } from "./use-course-insights";
import {
  activityAvailabilityLabel,
  activityProgressSummary,
  formatChapterLabel,
  formatSeconds,
  formatStarGlyphs,
  gradeLabel,
  isRequiredActivity,
  normalizeChapterTitle,
  pct,
  resolveActivityAvailability,
  resolveActivityRole,
  stripLeadingChapterPrefix,
  taskKindLabels,
  type ActivityStudentResult,
  type ChapterStageCount,
  type ClassroomActivityReport,
  type ReportActivity,
  type ReportActivityAvailability,
} from "./types";

const STAGE_KEYS = ["reading", "objective", "programming", "assessment"] as const;

const PURE_CHAPTER_NUM_RE =
  /^(?:第\s*[0-9一二三四五六七八九十百千两〇零]+\s*(?:章|单元|讲|课)|Chapter\s+\d+)$/i;

function splitChapterBadgeAndTopic(
  chapter: string,
  chapterOrder?: number,
): { badge: string | null; topic: string | null; fullTitle: string } {
  const normalized = normalizeChapterTitle(chapter);
  const fullTitle = formatChapterLabel(chapter, chapterOrder) || normalized;
  const short = shortChapterLabel(normalized, chapterOrder);
  const stripped = stripLeadingChapterPrefix(normalized);
  const isPureNumber =
    stripped === normalized && PURE_CHAPTER_NUM_RE.test(normalized);
  const hasExplicitBadge =
    (typeof chapterOrder === "number" &&
      Number.isFinite(chapterOrder) &&
      chapterOrder > 0) ||
    short !== normalized ||
    isPureNumber;

  if (hasExplicitBadge) {
    return {
      badge: short,
      topic: isPureNumber ? null : stripped,
      fullTitle,
    };
  }
  return {
    badge: null,
    topic: normalized || null,
    fullTitle,
  };
}

function buildStageCells(
  stages: Record<(typeof STAGE_KEYS)[number], ChapterStageCount>,
) {
  return STAGE_KEYS.map((key) => {
    const s = stages[key];
    if (!s || s.task_count === 0) {
      return {
        key,
        value: null,
        mutedLabel: "未设",
        detail: "本章未设置该类型的必做任务",
      };
    }
    if (s.total === 0) {
      return {
        key,
        value: 0,
        detail: `共 ${s.task_count} 项任务，当前班级暂无在籍学生`,
      };
    }
    const rate = (s.completed / s.total) * 100;
    return {
      key,
      value: rate,
      detail: `${s.task_count} 项任务 · 已完成 ${s.completed} / ${s.total} 人次（${Math.round(rate)}%）`,
    };
  });
}

function KindIcon({ kind }: { kind: string }) {
  if (kind === "reading") return <BookOpen className="size-3.5 text-(--chart-1)" aria-hidden="true" />;
  if (kind === "programming") return <Code2 className="size-3.5 text-(--chart-3)" aria-hidden="true" />;
  if (kind === "assessment") return <ClipboardCheck className="size-3.5 text-(--chart-4)" aria-hidden="true" />;
  return <FileQuestionMark className="size-3.5 text-(--chart-2)" aria-hidden="true" />;
}

function studentTaskState(
  result?: ActivityStudentResult,
): "completed" | "in_progress" | "not_started" {
  if (!result) return "not_started";
  return result.completed ? "completed" : "in_progress";
}

function availabilityBadge(
  availability: ReportActivityAvailability,
  { withIcon = false }: { withIcon?: boolean } = {},
) {
  if (availability === "unpublished") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-dashed border-muted-foreground/40 bg-muted/20 font-normal text-muted-foreground"
      >
        {withIcon && <CircleDashed className="size-3" aria-hidden="true" />}
        未发布
      </Badge>
    );
  }
  if (availability === "chapter_unopened") {
    return (
      <Badge variant="secondary" className="gap-1 font-normal text-muted-foreground">
        {withIcon && <Lock className="size-3" aria-hidden="true" />}
        章节未开放
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1">
      {withIcon && <Unlock className="size-3 text-(--chart-4)" aria-hidden="true" />}
      已开放
    </Badge>
  );
}

export function matrixCellStatusLabel(
  activity: ReportActivity,
  result?: ActivityStudentResult,
): string {
  const availability = resolveActivityAvailability(activity);
  if (!result) {
    if (availability === "unpublished") return "未发布";
    if (availability === "chapter_unopened") return "章节未开放";
    return "未开始";
  }
  if (activity.kind === "assessment") {
    if (result.assessment_status === "reopened" || result.reopened) return "待补答";
    if (result.score != null) return `${result.score} 分`;
    if (result.assessment_status === "attention") return "评测异常";
    if (result.assessment_status === "grading") return "待判定";
    if (availability === "unpublished") return "未发布";
    if (availability === "chapter_unopened") return "章节未开放";
    return gradeLabel(result);
  }
  if (result.stars != null) {
    const maxStars = result.max_stars ?? 3;
    return `${result.stars}/${maxStars}★`;
  }
  if (result.completed) return "已完成";
  return activityProgressSummary(result);
}

export function matrixCellBadge(activity: ReportActivity, result?: ActivityStudentResult) {
  const availability = resolveActivityAvailability(activity);
  if (!result) {
    if (availability !== "open") {
      return availabilityBadge(availability);
    }
    return <span className="text-xs text-muted-foreground">未开始</span>;
  }
  if (activity.kind === "assessment") {
    if (result.assessment_status === "reopened" || result.reopened) {
      return (
        <Badge
          variant="outline"
          className="border-amber-400/70 bg-amber-50/70 text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
        >
          待补答
        </Badge>
      );
    }
    if (result.score != null) {
      return (
        <Badge
          variant={result.score >= 60 ? "outline" : "destructive"}
          className="font-mono tabular-nums"
        >
          {result.score} 分
        </Badge>
      );
    }
    if (result.assessment_status === "attention") {
      return <Badge variant="destructive">评测异常</Badge>;
    }
    if (result.assessment_status === "grading") {
      return <Badge variant="secondary">待判定</Badge>;
    }
    if (availability !== "open") {
      return availabilityBadge(availability);
    }
    return <Badge variant="secondary">{gradeLabel(result)}</Badge>;
  }
  if (result.stars != null) {
    const maxStars = result.max_stars ?? 3;
    return (
      <Badge
        variant={result.stars > 0 ? "outline" : "secondary"}
        className={
          result.stars >= maxStars
            ? "border-amber-400/70 bg-amber-50/60 font-mono tabular-nums text-amber-900 dark:border-amber-600/60 dark:bg-amber-950/30 dark:text-amber-200"
            : "font-mono tabular-nums"
        }
      >
        {formatStarGlyphs(result.stars, maxStars)}
      </Badge>
    );
  }
  if (result.completed) {
    return (
      <Badge variant="outline" className="border-(--chart-4)/40 text-(--chart-4)">
        已完成
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="font-mono tabular-nums">
      {activityProgressSummary(result)}
    </Badge>
  );
}

export interface TaskDetailsInitialDrill {
  view?: "overview" | "list" | "matrix";
  studentScope?: "all" | "lagging" | "below_threshold" | "skipped_required";
  query?: string;
}

export function TaskDetailsPage({
  courseId,
  classroomId,
  classroomName,
  archived = false,
  embedded = false,
  initialDrill,
  onConsumeInitialDrill,
  onExportReady,
}: {
  courseId?: number;
  classroomId: number;
  classroomName?: string;
  archived?: boolean;
  embedded?: boolean;
  initialDrill?: TaskDetailsInitialDrill | null;
  onConsumeInitialDrill?: () => void;
  onExportReady?: (canExport: boolean) => void;
}) {
  const report = useResource<ClassroomActivityReport>(
    `/teacher/classrooms/${classroomId}/activity-report?grades=false`,
  );
  const insights = useCourseInsights(embedded ? undefined : courseId);
  const [view, setView] = useState<"overview" | "list" | "matrix">("overview");
  const [chartOpen, setChartOpen] = useState(true);
  const [chartMode, setChartMode] = useState<"class" | "compare">("class");
  const [compareChapter, setCompareChapter] = useState("all");
  const [query, setQuery] = useState("");
  const [chapterFilter, setChapterFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [reqFilter, setReqFilter] = useState("all");
  const [openFilter, setOpenFilter] = useState("all");
  const [studentScope, setStudentScope] = useState<
    "all" | "lagging" | "below_threshold" | "skipped_required"
  >("all");
  const [starChapterKey, setStarChapterKey] = useState<string | null>(null);
  const [listPage, setListPage] = useState(1);
  const [listSize, setListSize] = useState(DEFAULT_PAGE_SIZE);
  const [matrixPage, setMatrixPage] = useState(1);
  const [matrixSize, setMatrixSize] = useState(DEFAULT_PAGE_SIZE);
  const [prevClassroomId, setPrevClassroomId] = useState(classroomId);

  const [selectedActivityId, setSelectedActivityId] = useState("");
  const drawerHeaderRef = useRef<HTMLDivElement>(null);
  const drawerBodyRef = useRef<HTMLDivElement>(null);
  const [drawerTab, setDrawerTab] = useState<"all" | "incomplete" | "in_progress" | "completed">("all");
  const [drawerQuery, setDrawerQuery] = useState("");
  const [learnerId, setLearnerId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (selectedActivityId && drawerBodyRef.current) {
      drawerBodyRef.current.scrollTop = 0;
    }
  }, [selectedActivityId]);

  if (prevClassroomId !== classroomId) {
    setPrevClassroomId(classroomId);
    setListPage(1);
    setMatrixPage(1);
    setSelectedActivityId("");
    setLearnerId(null);
    setStarChapterKey(null);
    setChapterFilter("all");
    setStudentScope("all");
  }

  const d = report.data;

  const taskActivities = useMemo(
    () => (d?.activities ?? []).filter((a) => resolveActivityRole(a) !== "reference"),
    [d],
  );

  useEffect(() => {
    onExportReady?.(taskActivities.length > 0);
  }, [onExportReady, taskActivities.length]);

  useEffect(() => {
    if (!initialDrill) return;
    setView(initialDrill.view ?? "matrix");
    setStudentScope(initialDrill.studentScope ?? "all");
    setQuery(initialDrill.query ?? "");
    setChapterFilter("all");
    setKindFilter("all");
    setReqFilter("all");
    setOpenFilter("all");
    setStarChapterKey(null);
    setListPage(1);
    setMatrixPage(1);
    onConsumeInitialDrill?.();
  }, [initialDrill, onConsumeInitialDrill]);

  const chapterStarAnalytics = useMemo(
    () =>
      deriveChapterStarAnalytics(
        d?.students ?? [],
        taskActivities,
        d?.chapter_stars,
        d?.student_chapter_stars,
      ),
    [d, taskActivities],
  );

  const chapterOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const act of taskActivities) {
      if (!seen.has(act.chapter)) {
        seen.add(act.chapter);
        list.push(act.chapter);
      }
    }
    return list;
  }, [taskActivities]);

  const classroomChapters = useMemo(
    () => insights.data?.classroom_chapters ?? [],
    [insights.data?.classroom_chapters],
  );

  const distinctCompareClassrooms = useMemo(
    () => new Set(classroomChapters.map((item) => item.classroom_id)).size,
    [classroomChapters],
  );
  const canCompareClassrooms = distinctCompareClassrooms > 1;

  const compareChapterOptions = useMemo(() => {
    const seen = new Map<number, { id: number; title: string; order: number }>();
    for (const item of classroomChapters) {
      if (!seen.has(item.chapter_id)) {
        seen.set(item.chapter_id, {
          id: item.chapter_id,
          title: item.chapter_title,
          order: item.chapter_order,
        });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.order - b.order || a.id - b.id);
  }, [classroomChapters]);

  const classChapterChartRows = useMemo<GroupedBarRow[]>(() => {
    const matched = classroomChapters
      .filter((item) => item.classroom_id === classroomId)
      .sort((a, b) => a.chapter_order - b.chapter_order || a.chapter_id - b.chapter_id);
    if (matched.length > 0) {
      return matched.map((item) => ({
        id: `cls:${item.classroom_id}:ch:${item.chapter_id}`,
        label: item.chapter_title,
        sublabel: `${item.student_count} 名学生`,
        cells: buildStageCells(item.stages),
      }));
    }
    if (!d) return [];
    const studentCount = d.students.length;
    const grouped = new Map<
      string,
      {
        title: string;
        order: number;
        opened: boolean;
        stages: Record<(typeof STAGE_KEYS)[number], ChapterStageCount>;
      }
    >();
    for (const act of taskActivities) {
      const key = act.chapter_id !== undefined ? String(act.chapter_id) : act.chapter;
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = {
          title: act.chapter,
          order: act.chapter_order ?? grouped.size,
          opened: false,
          stages: {
            reading: { task_count: 0, completed: 0, total: 0 },
            objective: { task_count: 0, completed: 0, total: 0 },
            programming: { task_count: 0, completed: 0, total: 0 },
            assessment: { task_count: 0, completed: 0, total: 0 },
          },
        };
        grouped.set(key, bucket);
      }
      const isOpen = resolveActivityAvailability(act) === "open";
      if (isOpen) bucket.opened = true;
      if (!isOpen || !isRequiredActivity(act)) continue;
      const stageKey: (typeof STAGE_KEYS)[number] =
        act.kind === "reading"
          ? "reading"
          : act.kind === "programming"
            ? "programming"
            : act.kind === "assessment"
              ? "assessment"
              : "objective";
      const stage = bucket.stages[stageKey];
      stage.task_count += 1;
      stage.completed += act.completed;
      stage.total += studentCount;
    }
    return Array.from(grouped.entries())
      .filter(([, bucket]) => bucket.opened)
      .sort(([, a], [, b]) => a.order - b.order)
      .map(([key, bucket]) => ({
        id: `local:${key}`,
        label: bucket.title,
        sublabel: `${studentCount} 名学生`,
        cells: buildStageCells(bucket.stages),
      }));
  }, [classroomChapters, classroomId, d, taskActivities]);

  const compareChartRows = useMemo<GroupedBarRow[]>(() => {
    const filtered = classroomChapters
      .filter((item) => compareChapter === "all" || String(item.chapter_id) === compareChapter)
      .sort(
        (a, b) =>
          a.chapter_order - b.chapter_order ||
          a.chapter_id - b.chapter_id ||
          a.classroom_id - b.classroom_id,
      );
    return filtered.map((item) => ({
      id: `cmp:${item.chapter_id}:${item.classroom_id}`,
      label: `${item.chapter_title} · ${item.classroom_name}`,
      sublabel: `${item.student_count} 名学生`,
      badge: item.classroom_id === classroomId ? "当前班级" : undefined,
      cells: buildStageCells(item.stages),
    }));
  }, [classroomChapters, compareChapter, classroomId]);

  const insightsFailed = Boolean(courseId) && Boolean(insights.error);
  const refreshing = report.loading || (Boolean(courseId) && insights.loading);
  const effectiveChartMode = canCompareClassrooms ? chartMode : "class";

  const needle = query.trim().toLowerCase();

  const classSummary = useMemo(() => {
    const studentDoneReqCount = new Map<number, number>();
    if (!d) {
      return {
        totalStudents: 0,
        openRequiredTasks: [] as ReportActivity[],
        openReqExpected: 0,
        openReqCompleted: 0,
        openReqPct: 0,
        startedStudents: 0,
        allDoneStudents: 0,
        notStartedStudents: 0,
        inProgressStudents: 0,
        studentDoneReqCount,
      };
    }
    const totalStudents = d.students.length;
    const openTasks = taskActivities.filter((a) => resolveActivityAvailability(a) === "open");
    const openRequiredTasks = openTasks.filter((a) => isRequiredActivity(a));
    const openReqExpected = openRequiredTasks.length * totalStudents;
    const openReqCompleted = openRequiredTasks.reduce((sum, a) => sum + a.completed, 0);
    const openReqPct = pct(openReqCompleted, openReqExpected);

    let allDoneStudents = 0;
    let startedStudents = 0;
    for (const s of d.students) {
      const anyRecord = taskActivities.some((a) => Boolean(a.results[s.id]));
      if (anyRecord) startedStudents += 1;
      let doneReq = 0;
      for (const a of openRequiredTasks) {
        if (a.results[s.id]?.completed) doneReq += 1;
      }
      studentDoneReqCount.set(s.id, doneReq);
      if (openRequiredTasks.length > 0 && doneReq === openRequiredTasks.length) {
        allDoneStudents += 1;
      }
    }
    const notStartedStudents =
      openTasks.length > 0 ? Math.max(0, totalStudents - startedStudents) : 0;
    const inProgressStudents =
      openTasks.length > 0
        ? Math.max(0, totalStudents - allDoneStudents - notStartedStudents)
        : Math.max(0, startedStudents - allDoneStudents);

    return {
      totalStudents,
      openRequiredTasks,
      openReqExpected,
      openReqCompleted,
      openReqPct,
      startedStudents,
      allDoneStudents,
      notStartedStudents,
      inProgressStudents,
      studentDoneReqCount,
    };
  }, [d, taskActivities]);

  const activityMetricsById = useMemo(() => {
    const map = new Map<
      string,
      {
        availability: ReportActivityAvailability;
        inProg: number;
        notStarted: number;
        donePct: number;
        avgScore: number | null;
        avgStars: number | null;
        reopenedCount: number;
        appendedUsers: number;
      }
    >();
    if (!d) return map;
    const totalStudents = d.students.length;
    for (const a of taskActivities) {
      const availability = resolveActivityAvailability(a);
      const values = Object.values(a.results);
      const inProg = a.in_progress ?? values.filter((r) => !r.completed).length;
      const notStarted =
        availability === "open" ? Math.max(0, totalStudents - a.completed - inProg) : 0;
      const donePct = availability === "open" ? pct(a.completed, totalStudents) : 0;
      let avgScore: number | null = null;
      let reopenedCount = 0;
      let avgStars: number | null = a.average_stars ?? null;
      if (a.kind === "assessment") {
        let sum = 0;
        let count = 0;
        for (const r of values) {
          if (r.assessment_status === "reopened" || r.reopened) {
            reopenedCount += 1;
          } else if (r.score != null) {
            sum += r.score;
            count += 1;
          }
        }
        if (count > 0) avgScore = Math.round((sum / count) * 10) / 10;
      } else if (avgStars === null) {
        let starSum = 0;
        let starCount = 0;
        for (const r of values) {
          if (r.stars != null) {
            starSum += r.stars;
            starCount += 1;
          }
        }
        if (starCount > 0) avgStars = Math.round((starSum / starCount) * 10) / 10;
      }
      let appendedUsers = 0;
      for (const r of values) {
        if ((r.appended ?? 0) > 0) appendedUsers += 1;
      }
      map.set(a.id, {
        availability,
        inProg,
        notStarted,
        donePct,
        avgScore,
        avgStars,
        reopenedCount,
        appendedUsers,
      });
    }
    return map;
  }, [d, taskActivities]);

  const filteredActivities = useMemo(() => {
    return taskActivities.filter((a) => {
      const role = resolveActivityRole(a);
      if (chapterFilter !== "all" && a.chapter !== chapterFilter) return false;
      if (kindFilter !== "all" && a.kind !== kindFilter) return false;
      if (reqFilter === "required" && role !== "required") return false;
      if (reqFilter === "optional" && role !== "optional") return false;
      if (reqFilter === "boss" && role !== "boss") return false;
      const availability = resolveActivityAvailability(a);
      if (openFilter === "active" && availability !== "open") return false;
      if (openFilter === "chapter_unopened" && availability !== "chapter_unopened") return false;
      if (openFilter === "unpublished" && availability !== "unpublished") return false;
      if (view === "list" && needle) {
        return `${a.chapter} ${a.title}`.toLowerCase().includes(needle);
      }
      return true;
    });
  }, [taskActivities, chapterFilter, kindFilter, reqFilter, openFilter, view, needle]);

  const starChapterInfo = useMemo(() => {
    if (!starChapterKey) return null;
    const idx = chapterStarAnalytics.chapters.findIndex((row) => row.key === starChapterKey);
    if (idx < 0) return null;
    const row = chapterStarAnalytics.chapters[idx]!;
    return {
      row,
      displayOrder: row.chapterOrder > 0 ? row.chapterOrder : idx + 1,
    };
  }, [chapterStarAnalytics.chapters, starChapterKey]);

  const matrixStudents = useMemo(() => {
    if (!d) return [];
    const reqTotal = classSummary.openRequiredTasks.length;
    const scopedBelowIds = starChapterInfo
      ? new Set(starChapterInfo.row.belowThresholdStudentIds)
      : chapterStarAnalytics.belowThresholdIds;
    const scopedSkippedIds = starChapterInfo
      ? new Set(starChapterInfo.row.skippedRequiredStudentIds)
      : chapterStarAnalytics.skippedRequiredIds;
    return d.students.filter((s) => {
      if (needle && !`${s.name} ${s.student_id}`.toLowerCase().includes(needle)) {
        return false;
      }
      if (studentScope === "below_threshold") {
        return scopedBelowIds.has(s.id);
      }
      if (studentScope === "skipped_required") {
        return scopedSkippedIds.has(s.id);
      }
      if (studentScope === "lagging") {
        return (classSummary.studentDoneReqCount.get(s.id) ?? 0) < reqTotal;
      }
      return true;
    });
  }, [d, needle, studentScope, starChapterInfo, classSummary, chapterStarAnalytics]);

  const safeListPage = Math.min(
    listPage,
    Math.max(1, Math.ceil(filteredActivities.length / listSize)),
  );
  const visibleActivities = useMemo(
    () => filteredActivities.slice((safeListPage - 1) * listSize, safeListPage * listSize),
    [filteredActivities, safeListPage, listSize],
  );

  const safeMatrixPage = Math.min(
    matrixPage,
    Math.max(1, Math.ceil(matrixStudents.length / matrixSize)),
  );
  const visibleMatrixStudents = useMemo(
    () => matrixStudents.slice((safeMatrixPage - 1) * matrixSize, safeMatrixPage * matrixSize),
    [matrixStudents, safeMatrixPage, matrixSize],
  );

  const selectedActivity = useMemo(
    () => taskActivities.find((a) => a.id === selectedActivityId) ?? null,
    [taskActivities, selectedActivityId],
  );

  const selectedAvailability: ReportActivityAvailability = selectedActivity
    ? resolveActivityAvailability(selectedActivity)
    : "open";

  const drawerStudents = useMemo(() => {
    if (!d || !selectedActivity) return [];
    const q = drawerQuery.trim().toLowerCase();
    return d.students.filter((s) => {
      const state = studentTaskState(selectedActivity.results[s.id]);
      if (drawerTab === "completed" && state !== "completed") return false;
      if (drawerTab === "in_progress" && state !== "in_progress") return false;
      if (drawerTab === "incomplete") {
        if (selectedAvailability !== "open") {
          if (state !== "in_progress") return false;
        } else if (state === "completed") {
          return false;
        }
      }
      if (q && !`${s.name} ${s.student_id}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [d, selectedActivity, selectedAvailability, drawerTab, drawerQuery]);

  function reloadAll() {
    report.reload();
    if (courseId) insights.reload();
  }

  if (!d) {
    if (report.loading) return <DashboardSkeleton withHeader={!embedded} />;
    return (
      <div className="space-y-4">
        {!embedded ? (
          <PageHeader
            title="任务点明细"
            description="按章节跟踪当前班级必读资料、客观/编程练习与单元测验的实时推进情况。"
          >
            <Button
              variant="outline"
              size="sm"
              onClick={reloadAll}
              disabled={refreshing}
            >
              <RefreshCw className={refreshing ? "animate-spin motion-reduce:animate-none" : ""} />
              刷新
            </Button>
          </PageHeader>
        ) : null}
        <ErrorNotice message={report.error || "加载任务点明细失败，请稍后重试。"} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={reloadAll}>
            <RefreshCw />
            重试
          </Button>
        </div>
      </div>
    );
  }

  const {
    totalStudents,
    openRequiredTasks,
    openReqExpected,
    openReqCompleted,
    openReqPct,
    startedStudents,
    allDoneStudents,
    notStartedStudents,
    inProgressStudents,
    studentDoneReqCount,
  } = classSummary;

  const isFiltered =
    Boolean(needle) ||
    chapterFilter !== "all" ||
    kindFilter !== "all" ||
    reqFilter !== "all" ||
    openFilter !== "all" ||
    studentScope !== "all" ||
    Boolean(starChapterKey);

  function resetFilters() {
    setQuery("");
    setChapterFilter("all");
    setKindFilter("all");
    setReqFilter("all");
    setOpenFilter("all");
    setStudentScope("all");
    setStarChapterKey(null);
    setListPage(1);
    setMatrixPage(1);
  }

  function openTaskDrawer(activityId: string) {
    setSelectedActivityId(activityId);
    setDrawerTab("all");
    setDrawerQuery("");
  }

  const selectedMetrics = selectedActivity
    ? activityMetricsById.get(selectedActivity.id)
    : undefined;
  const selectedInProgress = selectedMetrics?.inProg ?? 0;
  const selectedNotStarted = selectedMetrics?.notStarted ?? 0;

  async function handleExport(
    fmt: "xlsx" | "csv",
    exportView?: "matrix" | "summary",
  ) {
    if (exporting) return;
    setExporting(true);
    try {
      await exportActivityReport({
        classroomId,
        classroomName,
        archived,
        kind: "details",
        fmt,
        view: exportView,
      });
    } finally {
      setExporting(false);
    }
  }

  const viewTabs = (
    <Tabs
      value={view}
      onValueChange={(v) => {
        resetFilters();
        setView(v === "matrix" ? "matrix" : v === "list" ? "list" : "overview");
      }}
    >
      <TabsList variant="default" aria-label="明细视图切换">
        <TabsTrigger value="overview">
          <BarChart3 className="size-3.5" aria-hidden="true" />
          {embedded ? "星级门槛督学" : "概览"}
        </TabsTrigger>
        <TabsTrigger value="list">
          <List className="size-3.5" aria-hidden="true" />
          任务列表
        </TabsTrigger>
        <TabsTrigger value="matrix">
          <LayoutGrid className="size-3.5" aria-hidden="true" />
          学生矩阵
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );

  const exportAndRefresh = (
    <>
      {taskActivities.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={exporting}
            render={
              <Button
                variant="outline"
                size="sm"
                disabled={exporting}
                aria-busy={exporting}
              />
            }
          >
            {exporting ? (
              <LoaderCircle className="animate-spin motion-reduce:animate-none" />
            ) : (
              <Download />
            )}
            {exporting ? "导出中…" : "导出明细"}
            <ChevronDown data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>导出本班全部任务明细</DropdownMenuLabel>
              <DropdownMenuItem
                disabled={exporting}
                onClick={() => void handleExport("xlsx")}
              >
                <FileSpreadsheet />
                <div className="flex flex-col">
                  <span>导出 Excel 明细表 (.xlsx)</span>
                  <span className="text-xs text-muted-foreground">
                    含全班学生矩阵与任务汇总
                  </span>
                </div>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={exporting}
                onClick={() => void handleExport("csv", "matrix")}
              >
                <FileText />
                <span>导出学生矩阵 (.csv)</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={exporting}
                onClick={() => void handleExport("csv", "summary")}
              >
                <FileText />
                <span>导出任务汇总 (.csv)</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button
        variant="outline"
        size="sm"
        onClick={reloadAll}
        disabled={refreshing}
      >
        <RefreshCw className={refreshing ? "animate-spin motion-reduce:animate-none" : ""} />
        刷新
      </Button>
    </>
  );

  return (
    <div className="space-y-4">
      {!embedded ? (
        <PageHeader
          title="任务点明细"
          description="按章节跟踪当前班级必读资料、客观/编程练习与单元测验的实时推进情况。"
        >
          <div className="flex flex-wrap items-center gap-2">
            {viewTabs}
            {exportAndRefresh}
          </div>
        </PageHeader>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {viewTabs}
        </div>
      )}

      <ErrorNotice message={report.error} />

      {archived && !embedded && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
        >
          <Badge variant="secondary" className="gap-1">
            <Archive className="size-3" aria-hidden="true" />
            已归档班级
          </Badge>
          <span>当前查看的是历史归档班级的只读任务点明细，支持筛选查阅与导出。</span>
        </div>
      )}

      {view === "overview" ? (
        <div className="page-enter space-y-4">
          {!embedded && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Card size="sm">
                <CardHeader>
                  <CardDescription>本班在籍学生</CardDescription>
                  <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
                    {totalStudents} 人
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  已产生学习记录 <strong className="font-mono font-medium text-foreground">{startedStudents}</strong> 人
                </CardContent>
              </Card>

              <Card size="sm">
                <CardHeader>
                  <CardDescription>章节与任务规模</CardDescription>
                  <CardTitle className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
                    {d.open_chapters !== undefined && d.total_chapters !== undefined ? (
                      <>
                        <span>
                          {d.open_chapters} / {d.total_chapters}
                        </span>
                        <span className="text-xs font-normal tracking-normal text-muted-foreground">
                          章已开放
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {taskActivities.filter((a) => resolveActivityAvailability(a) === "open").length}
                        </span>
                        <span className="text-xs font-normal tracking-normal text-muted-foreground">
                          项已开放
                        </span>
                      </>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  过程任务 {taskActivities.filter((a) => resolveActivityRole(a) !== "boss").length} 项 · 章节测验{" "}
                  {taskActivities.filter((a) => resolveActivityRole(a) === "boss").length} 项
                </CardContent>
              </Card>

              <Card size="sm">
                <CardHeader>
                  <CardDescription>开放必做整体完成率</CardDescription>
                  <CardTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
                    <span>{openReqExpected > 0 ? `${openReqPct}%` : "—"}</span>
                    <span className="text-xs font-normal tracking-normal text-muted-foreground">
                      {openReqExpected > 0
                        ? `${openReqCompleted}/${openReqExpected} 人次`
                        : "暂无已开放必做"}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Progress value={openReqPct} indicatorClassName="bg-(--chart-4)" aria-label="开放必做整体完成率" />
                </CardContent>
              </Card>

              <Card size="sm">
                <CardHeader>
                  <CardDescription>学生督学状态</CardDescription>
                  <CardTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
                    <span>{allDoneStudents} 人全通</span>
                    <span className="text-xs font-normal tracking-normal text-muted-foreground">
                      进行中 {inProgressStudents} · 未开始 {notStartedStudents}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <SegmentedProgress
                    total={totalStudents}
                    aria-label="学生督学三态占比"
                    segments={[
                      { key: "done", label: "全部完成", value: allDoneStudents, colorClassName: "bg-(--chart-4)" },
                      { key: "doing", label: "进行中", value: inProgressStudents, colorClassName: "bg-(--chart-1)" },
                      { key: "idle", label: "未开始", value: notStartedStudents, colorClassName: "bg-muted-foreground/25" },
                    ]}
                  />
                </CardContent>
              </Card>
            </div>
          )}

          {chapterStarAnalytics.chapters.length > 0 ? (
            <ChapterStarsSupervisionCard
              key={classroomId}
              analytics={chapterStarAnalytics}
              totalStudents={totalStudents}
              onInspectScope={(scope, chapterKey) => {
                resetFilters();
                setView("matrix");
                setStudentScope(scope);
                setStarChapterKey(chapterKey ?? null);
                if (chapterKey) {
                  const matched = chapterStarAnalytics.chapters.find((row) => row.key === chapterKey);
                  if (matched) setChapterFilter(matched.chapter);
                }
              }}
            />
          ) : embedded ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                当前班级暂无已开放章节的过程星级数据，可切换至「任务列表」查看全部任务点。
              </CardContent>
            </Card>
          ) : null}

          {!embedded && (
            <Collapsible open={chartOpen} onOpenChange={setChartOpen}>
              <Card size="sm">
                <CardHeader className={chartOpen ? "border-b" : undefined}>
                  <CardTitle className="flex items-center gap-2">
                    <span>章节流程推进图表</span>
                    {insightsFailed && (
                      <Badge variant="destructive" className="font-normal">
                        图表加载失败
                      </Badge>
                    )}
                  </CardTitle>
                  <CardDescription>
                    按「必读资料 → 客观练习 → 编程练习 → 单元测验」四阶段展示已开放章节的必做完成率。
                  </CardDescription>
                  <CardAction>
                    <div className="flex flex-wrap items-center gap-2">
                      {!insightsFailed && canCompareClassrooms && chartOpen && (
                        <Tabs
                          value={effectiveChartMode}
                          onValueChange={(v) => setChartMode(v === "compare" ? "compare" : "class")}
                        >
                          <TabsList variant="default" aria-label="章节推进图表范围" className="h-7">
                            <TabsTrigger value="class" className="px-2 text-xs">
                              本班各章进度
                            </TabsTrigger>
                            <TabsTrigger value="compare" className="px-2 text-xs">
                              全课各班对比
                            </TabsTrigger>
                          </TabsList>
                        </Tabs>
                      )}
                      <CollapsibleTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            aria-label={chartOpen ? "收起章节推进图表" : "展开章节推进图表"}
                          />
                        }
                      >
                        <span>{chartOpen ? "收起图表" : "展开图表"}</span>
                        <ChevronDown
                          className={`size-3.5 transition-transform duration-200 motion-reduce:transition-none ${
                            chartOpen ? "rotate-180" : ""
                          }`}
                        />
                      </CollapsibleTrigger>
                    </div>
                  </CardAction>
                </CardHeader>
                <CollapsibleContent>
                  <CardContent className="space-y-3 pt-3">
                    {insightsFailed ? (
                      <div className="space-y-3">
                        <ErrorNotice message={insights.error} />
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3.5 py-2.5 text-xs text-muted-foreground">
                          <span>章节流程推进与跨班对比数据加载失败，请重试以加载最新图表。</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={insights.reload}
                            disabled={insights.loading}
                          >
                            <RefreshCw className={insights.loading ? "animate-spin motion-reduce:animate-none" : ""} />
                            重试
                          </Button>
                        </div>
                      </div>
                    ) : effectiveChartMode === "compare" ? (
                      <>
                        {compareChapterOptions.length > 1 && (
                          <div className="flex items-center gap-2">
                            <SelectField
                              aria-label="对比章节筛选"
                              title={
                                compareChapter === "all"
                                  ? "全部已开放章节"
                                  : (() => {
                                      const found = compareChapterOptions.find(
                                        (ch) => String(ch.id) === compareChapter,
                                      );
                                      return found
                                        ? formatChapterLabel(found.title, found.order)
                                        : "对比章节筛选";
                                    })()
                              }
                              value={compareChapter}
                              onValueChange={setCompareChapter}
                              className="h-7 max-w-64 text-xs [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                            >
                              <option value="all">全部已开放章节</option>
                              {compareChapterOptions.map((ch) => (
                                <option key={ch.id} value={String(ch.id)}>
                                  {formatChapterLabel(ch.title, ch.order)}
                                </option>
                              ))}
                            </SelectField>
                          </div>
                        )}
                        {compareChartRows.length === 0 ? (
                          <p className="py-6 text-center text-xs text-muted-foreground">
                            暂无可对比的在教班级章节推进数据。
                          </p>
                        ) : (
                          <GroupedBarChart config={CHAPTER_STAGE_CHART_CONFIG} rows={compareChartRows} />
                        )}
                      </>
                    ) : classChapterChartRows.length === 0 ? (
                      <p className="py-6 text-center text-xs text-muted-foreground">
                        当前班级尚未开放包含必做任务点的章节，开放章节后将自动呈现四阶段推进图。
                      </p>
                    ) : (
                      <GroupedBarChart config={CHAPTER_STAGE_CHART_CONFIG} rows={classChapterChartRows} />
                    )}
                  </CardContent>
                </CollapsibleContent>
              </Card>
            </Collapsible>
          )}
        </div>
      ) : (
        <>
      <div className="flex flex-wrap items-center gap-2">
        <TableSearch
          label={view === "matrix" ? "搜索学生姓名或学号" : "搜索章节或活动"}
          placeholder={view === "matrix" ? "搜索学号或姓名" : "搜索章节或任务点"}
          value={query}
          onValueChange={(v) => {
            setQuery(v);
            setListPage(1);
            setMatrixPage(1);
          }}
        />
        <SelectField
          aria-label="筛选章节"
          title={chapterFilter === "all" ? "全部章节" : chapterFilter}
          className="max-w-56 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
          value={chapterFilter}
          onValueChange={(v) => {
            setChapterFilter(v);
            setStarChapterKey(null);
            setMatrixPage(1);
            setListPage(1);
          }}
        >
          <option value="all">全部章节</option>
          {chapterOptions.map((ch) => (
            <option key={ch} value={ch}>
              {normalizeChapterTitle(ch)}
            </option>
          ))}
        </SelectField>
        <SelectField
          aria-label="任务类型"
          value={kindFilter}
          onValueChange={(v) => {
            setKindFilter(v);
            setListPage(1);
          }}
        >
          <option value="all">全部类型</option>
          <option value="reading">资料阅读</option>
          <option value="objective">客观练习</option>
          <option value="programming">编程练习</option>
          <option value="assessment">单元测验</option>
        </SelectField>
        <SelectField
          aria-label="任务要求"
          value={reqFilter}
          onValueChange={(v) => {
            setReqFilter(v);
            setListPage(1);
          }}
        >
          <option value="all">全部要求</option>
          <option value="required">过程必做（0–3★）</option>
          <option value="optional">过程选做（+3★）</option>
          <option value="boss">章节测验（正式成绩）</option>
        </SelectField>
        <SelectField
          aria-label="教学状态"
          value={openFilter}
          onValueChange={(v) => {
            setOpenFilter(v);
            setListPage(1);
          }}
        >
          <option value="all">全部状态</option>
          <option value="active">已开放</option>
          <option value="chapter_unopened">章节未开放</option>
          <option value="unpublished">未发布</option>
        </SelectField>
        {view === "matrix" && (
          <>
            <SelectField
              aria-label="学生督学筛选"
              value={studentScope}
              onValueChange={(v) => {
                if (
                  v === "lagging" ||
                  v === "below_threshold" ||
                  v === "skipped_required"
                ) {
                  setStudentScope(v);
                } else {
                  setStudentScope("all");
                }
                if (starChapterKey) setChapterFilter("all");
                setStarChapterKey(null);
                setMatrixPage(1);
              }}
            >
              <option value="all">全部在班学生</option>
              <option value="below_threshold">仅看未达章节门槛</option>
              <option value="skipped_required">仅看跳过主线（必做未完成）</option>
              <option value="lagging">仅看有未完成必做</option>
            </SelectField>
            {starChapterInfo &&
              (studentScope === "below_threshold" || studentScope === "skipped_required") && (
                <Badge variant="secondary" className="gap-1 pr-1 font-normal">
                  <span>限第 {starChapterInfo.displayOrder} 章</span>
                  <button
                    type="button"
                    aria-label="取消章节限定"
                    onClick={() => {
                      setChapterFilter("all");
                      setStarChapterKey(null);
                      setMatrixPage(1);
                    }}
                    className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}
          </>
        )}
      </div>

      {!taskActivities.length ? (
        <div className="surface">
          <ListEmpty title="课程暂无活动" filtered={false} reset={resetFilters} />
        </div>
      ) : view === "list" ? (
        filteredActivities.length === 0 ? (
          <div className="surface">
            <ListEmpty title="未找到匹配的任务点" filtered={isFiltered} reset={resetFilters} />
          </div>
        ) : (
          <div key="activity-list" className="page-enter surface overflow-hidden">
            <ManagementTable
              key="activity-list"
              columnTools={false}
              externalPagination={{
                page: safeListPage,
                size: listSize,
                total: filteredActivities.length,
                onPage: setListPage,
                onSize: (s) => {
                  setListSize(s);
                  setListPage(1);
                },
              }}
            >
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[152px] min-w-[140px] max-w-48 px-2.5 first:pl-3.5">
                    章节
                  </TableHead>
                  <TableHead className="min-w-44 max-w-64 px-2.5">任务点</TableHead>
                  <TableHead className="px-2.5">类型 / 要求</TableHead>
                  <TableHead className="px-2.5">教学状态</TableHead>
                  <TableHead className="min-w-52 px-2.5">
                    班级推进
                    <span className="ml-1 text-xs font-normal text-muted-foreground">
                      （已完成 / 进行中 / 未开始）
                    </span>
                  </TableHead>
                  <TableHead className="px-2 text-right last:pr-3.5">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleActivities.map((a) => {
                  const chapterDisplay = splitChapterBadgeAndTopic(a.chapter, a.chapter_order);
                  const role = resolveActivityRole(a);
                  const roleLabel =
                    role === "boss"
                      ? "章节测验 · 正式成绩"
                      : role === "required"
                        ? "必做 · 0–3★"
                        : "选做 · +3★";
                  const metrics = activityMetricsById.get(a.id);
                  const availability = metrics?.availability ?? resolveActivityAvailability(a);
                  const availabilityText = activityAvailabilityLabel(availability);
                  const inProg = metrics?.inProg ?? 0;
                  const notStarted = metrics?.notStarted ?? 0;
                  const donePct = metrics?.donePct ?? 0;
                  const avgScore = metrics?.avgScore ?? null;
                  const avgStars = metrics?.avgStars ?? null;
                  const reopenedCount = metrics?.reopenedCount ?? 0;
                  const appendedUsers = metrics?.appendedUsers ?? 0;

                  return (
                    <TableRow key={a.id}>
                      <TableCell className="w-[152px] min-w-[140px] max-w-48 px-2.5 first:pl-3.5 whitespace-normal text-muted-foreground">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <div
                                tabIndex={0}
                                title={chapterDisplay.fullTitle}
                                className="flex min-w-0 flex-col items-start gap-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              />
                            }
                          >
                            {chapterDisplay.badge && (
                              <Badge
                                variant="secondary"
                                className="h-5 shrink-0 px-1.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums"
                              >
                                {chapterDisplay.badge}
                              </Badge>
                            )}
                            {chapterDisplay.topic && (
                              <span className="block w-full text-xs leading-snug text-foreground/85 line-clamp-2 break-words">
                                {chapterDisplay.topic}
                              </span>
                            )}
                          </TooltipTrigger>
                          <TooltipContent className="max-w-sm">
                            <p className="leading-snug break-words">{chapterDisplay.fullTitle}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TableCell>
                      <TableCell className="min-w-44 max-w-64 px-2.5 whitespace-normal">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                title={`${normalizeChapterTitle(a.chapter)} · ${a.title}`}
                                onClick={() => openTaskDrawer(a.id)}
                                className="flex w-full min-w-0 items-start gap-2 text-left font-medium text-foreground underline-offset-4 hover:underline"
                              />
                            }
                          >
                            <span className="mt-0.5 shrink-0">
                              <KindIcon kind={a.kind} />
                            </span>
                            <span className="min-w-0 flex-1 text-left line-clamp-2 break-words">{a.title}</span>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-sm space-y-1">
                            <p className="font-medium leading-snug break-words">
                              {normalizeChapterTitle(a.chapter)} · {a.title}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {taskKindLabels[a.kind] ?? a.kind} · {roleLabel} · {availabilityText}
                            </p>
                          </TooltipContent>
                        </Tooltip>
                      </TableCell>
                      <TableCell className="px-2.5 whitespace-normal">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant="secondary">{taskKindLabels[a.kind] ?? a.kind}</Badge>
                          <Badge variant={role === "optional" ? "ghost" : "outline"}>
                            {roleLabel}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="px-2.5">
                        {availabilityBadge(availability, { withIcon: true })}
                      </TableCell>
                      <TableCell className="min-w-52 px-2.5 whitespace-normal">
                        {availability !== "open" ? (
                          <div className="space-y-1 text-xs text-muted-foreground">
                            <p className="font-medium text-muted-foreground">
                              {availability === "unpublished"
                                ? "未发布 · 学生暂不可见"
                                : "章节未开放 · 学生暂不可见"}
                            </p>
                            {(a.completed > 0 || inProg > 0) && (
                              <p className="font-mono tabular-nums">
                                历史记录：已完成 {a.completed} 人
                                {inProg > 0 ? ` · 进行中 ${inProg} 人` : ""}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                              <span className="font-mono font-medium whitespace-nowrap tabular-nums text-foreground">
                                {a.completed} / {totalStudents} 人完成（{donePct}%）
                              </span>
                              <span className="text-muted-foreground">
                                {inProg > 0 ? `进行中 ${inProg}` : `未开始 ${notStarted}`}
                                {avgStars !== null ? ` · 均星 ${avgStars}★` : ""}
                                {avgScore !== null ? ` · 均分 ${avgScore}` : ""}
                                {reopenedCount > 0 ? ` · 待补答 ${reopenedCount}` : ""}
                                {appendedUsers > 0 ? ` · 补题 ${appendedUsers} 人` : ""}
                              </span>
                            </div>
                            <SegmentedProgress
                              total={totalStudents}
                              aria-label={`${a.title}完成分布`}
                              segments={[
                                { key: "done", label: "已完成", value: a.completed, colorClassName: "bg-(--chart-4)" },
                                { key: "doing", label: "进行中", value: inProg, colorClassName: "bg-(--chart-1)" },
                              ]}
                            />
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="px-2 text-right last:pr-3.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="px-2"
                          onClick={() => openTaskDrawer(a.id)}
                        >
                          <Eye />
                          查看学生
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </ManagementTable>
          </div>
        )
      ) : filteredActivities.length === 0 || matrixStudents.length === 0 ? (
        <ListEmpty
          title={!d.students.length ? "本班暂无在籍学生" : "未找到匹配的学生或任务点"}
          filtered={isFiltered}
          reset={resetFilters}
        />
      ) : (
        <div key="student-matrix" className="page-enter surface overflow-x-auto">
          <ManagementTable
            key="student-matrix"
            columnTools={false}
            externalPagination={{
              page: safeMatrixPage,
              size: matrixSize,
              total: matrixStudents.length,
              onPage: setMatrixPage,
              onSize: (s) => {
                setMatrixSize(s);
                setMatrixPage(1);
              },
            }}
          >
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-44">学生</TableHead>
                <TableHead className="min-w-40">过程星级 / 门槛</TableHead>
                {filteredActivities.map((a) => {
                  const role = resolveActivityRole(a);
                  return (
                    <CompactTableHead
                      key={a.id}
                      chapter={a.chapter}
                      chapterOrder={a.chapter_order}
                      title={a.title}
                      meta={[
                        taskKindLabels[a.kind] ?? a.kind,
                        role === "boss" ? "章节测验" : role === "required" ? "必做" : "选做",
                        activityAvailabilityLabel(resolveActivityAvailability(a)),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      onClick={() => openTaskDrawer(a.id)}
                    />
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleMatrixStudents.map((s) => {
                const doneCount = studentDoneReqCount.get(s.id) ?? 0;
                const donePct = pct(doneCount, openRequiredTasks.length);
                const starOv = chapterStarAnalytics.studentOverview.get(s.id);
                return (
                  <TableRow key={s.id}>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setLearnerId(s.id)}
                        className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        <span>{s.name}</span>
                        <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">
                          {s.student_id}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>
                      {starOv && starOv.requiredMaxStars > 0 ? (
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-mono font-medium tabular-nums">
                              {starOv.earnedStars} / {starOv.thresholdStars}★
                            </span>
                            {starOv.belowThreshold && (
                              <Badge
                                variant="outline"
                                className="border-amber-400/70 bg-amber-50/70 text-[10px] text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
                              >
                                未达门槛
                              </Badge>
                            )}
                            {starOv.skippedRequiredTitles.length > 0 && (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Badge
                                      variant="outline"
                                      className="cursor-help border-amber-400/70 bg-amber-50/70 text-[10px] text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
                                    />
                                  }
                                >
                                  跳过必做 {starOv.skippedRequiredTitles.length}
                                </TooltipTrigger>
                                <TooltipContent className="max-w-xs">
                                  <p className="text-xs">
                                    未完成必做：{starOv.skippedRequiredTitles.join("、")}
                                  </p>
                                </TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                          <Progress
                            value={
                              starOv.thresholdStars > 0
                                ? Math.min(100, pct(starOv.earnedStars, starOv.thresholdStars))
                                : 100
                            }
                            indicatorClassName={
                              starOv.belowThreshold
                                ? "bg-amber-500/80 dark:bg-amber-400/80"
                                : "bg-(--chart-4)"
                            }
                          />
                        </div>
                      ) : openRequiredTasks.length > 0 ? (
                        <div className="space-y-1">
                          <span className="font-mono text-xs tabular-nums">
                            {doneCount} / {openRequiredTasks.length}（{donePct}%）
                          </span>
                          <Progress value={donePct} indicatorClassName="bg-(--chart-4)" />
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    {filteredActivities.map((a) => {
                      const result = a.results[s.id];
                      const statusLabel = matrixCellStatusLabel(a, result);
                      const cellLabel = `${s.name} · ${a.title} · ${statusLabel}`;
                      return (
                        <TableCell key={a.id} className="px-3">
                          <button
                            type="button"
                            aria-label={cellLabel}
                            title={cellLabel}
                            onClick={() => openTaskDrawer(a.id)}
                            className="rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {matrixCellBadge(a, result)}
                          </button>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </ManagementTable>
        </div>
      )}
        </>
      )}

      <Sheet
        open={Boolean(selectedActivity)}
        onOpenChange={(open) => {
          if (!open) setSelectedActivityId("");
        }}
      >
        <SheetContent
          className="flex h-full w-full flex-col overflow-hidden p-0 sm:max-w-2xl"
          initialFocus={() => resolveSheetTopFocus(drawerHeaderRef)}
        >
          {selectedActivity && (
            <>
              <SheetHeader ref={drawerHeaderRef} className="shrink-0 border-b px-6 py-4 pr-12">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">
                    {taskKindLabels[selectedActivity.kind] ?? selectedActivity.kind}
                  </Badge>
                  <Badge variant="outline">
                    {resolveActivityRole(selectedActivity) === "boss"
                      ? "章节测验 · 正式成绩"
                      : resolveActivityRole(selectedActivity) === "required"
                        ? "必做 · 0–3★"
                        : "选做 · +3★"}
                  </Badge>
                  {availabilityBadge(selectedAvailability)}
                  <span className="text-xs text-muted-foreground">
                    {normalizeChapterTitle(selectedActivity.chapter)}
                  </span>
                </div>
                <SheetTitle>{selectedActivity.title}</SheetTitle>
                <SheetDescription>
                  {selectedAvailability === "open" ? (
                    <>
                      已完成 {selectedActivity.completed} 人 · 进行中 {selectedInProgress} 人 · 未开始{" "}
                      {selectedNotStarted} 人（全班共 {totalStudents} 人）
                    </>
                  ) : (
                    <>
                      {selectedAvailability === "unpublished"
                        ? "未发布 · 学生暂不可见"
                        : "章节未开放 · 学生暂不可见"}
                      {selectedActivity.completed > 0 || selectedInProgress > 0
                        ? ` · 历史已完成 ${selectedActivity.completed} 人 · 进行中 ${selectedInProgress} 人`
                        : " · 不计入待督促人数"}
                      （全班共 {totalStudents} 人）
                    </>
                  )}
                </SheetDescription>
              </SheetHeader>

              <div className="flex shrink-0 flex-col gap-3 border-b bg-muted/20 px-6 py-3">
                {(selectedAvailability === "open" ||
                  selectedActivity.completed > 0 ||
                  selectedInProgress > 0) && (
                  <SegmentedProgress
                    total={totalStudents}
                    aria-label="任务点学生状态分布"
                    segments={[
                      {
                        key: "done",
                        label: "已完成",
                        value: selectedActivity.completed,
                        colorClassName: "bg-(--chart-4)",
                      },
                      {
                        key: "doing",
                        label: "进行中",
                        value: selectedInProgress,
                        colorClassName: "bg-(--chart-1)",
                      },
                    ]}
                  />
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Tabs
                    value={drawerTab}
                    onValueChange={(v) =>
                      setDrawerTab(
                        v as "all" | "incomplete" | "in_progress" | "completed",
                      )
                    }
                  >
                    <TabsList aria-label="按完成状态筛选学生">
                      <TabsTrigger value="all">全部 ({totalStudents})</TabsTrigger>
                      <TabsTrigger value="incomplete">
                        未完成 ({selectedInProgress + selectedNotStarted})
                      </TabsTrigger>
                      <TabsTrigger value="in_progress">
                        进行中 ({selectedInProgress})
                      </TabsTrigger>
                      <TabsTrigger value="completed">
                        已完成 ({selectedActivity.completed})
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <TableSearch
                    label="在任务中搜索学生"
                    placeholder="搜索姓名或学号"
                    value={drawerQuery}
                    onValueChange={setDrawerQuery}
                  />
                </div>
              </div>

              <div ref={drawerBodyRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                {drawerStudents.length === 0 ? (
                  <div className="py-12 text-center text-sm text-muted-foreground">
                    当前筛选条件下没有学生记录。
                  </div>
                ) : (
                  <PaginatedRows rows={drawerStudents}>
                    {(visible) => (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>学生</TableHead>
                            <TableHead>状态</TableHead>
                            <TableHead>学习证据明细</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {visible.map((s) => {
                            const res = selectedActivity.results[s.id];
                            const state = studentTaskState(res);
                            return (
                              <TableRow key={s.id}>
                                <TableCell>
                                  <button
                                    type="button"
                                    onClick={() => setLearnerId(s.id)}
                                    className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                                  >
                                    <span>{s.name}</span>
                                    <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">
                                      {s.student_id}
                                    </span>
                                  </button>
                                </TableCell>
                                <TableCell>
                                  {res?.assessment_status === "reopened" || res?.reopened ? (
                                    <Badge
                                      variant="outline"
                                      className="border-amber-400/70 bg-amber-50/70 text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
                                    >
                                      待补答
                                    </Badge>
                                  ) : state === "completed" ? (
                                    <Badge
                                      variant="outline"
                                      className="gap-1 border-(--chart-4)/40 text-(--chart-4)"
                                    >
                                      <CheckCircle2 className="size-3" aria-hidden="true" />
                                      已完成
                                    </Badge>
                                  ) : state === "in_progress" ? (
                                    <Badge variant="secondary">进行中</Badge>
                                  ) : selectedAvailability !== "open" ? (
                                    availabilityBadge(selectedAvailability)
                                  ) : (
                                    <span className="text-xs text-muted-foreground">未开始</span>
                                  )}
                                </TableCell>
                                <TableCell className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    {!res && selectedAvailability !== "open" ? (
                                      <span className="text-muted-foreground">学生暂不可见</span>
                                    ) : (
                                      <span className="font-medium">
                                        {activityProgressSummary(res)}
                                      </span>
                                    )}
                                    {res?.rounds_count ? (
                                      <Badge variant="outline" className="text-[11px] tabular-nums">
                                        已练 {res.rounds_count} 轮
                                      </Badge>
                                    ) : null}
                                    {res?.repaired_count ? (
                                      <Badge variant="outline" className="text-[11px] tabular-nums">
                                        薄弱补星 +{res.repaired_count}
                                      </Badge>
                                    ) : null}
                                    {res?.appended ? (
                                      <Badge variant="outline" className="text-[11px]">
                                        含错题补题 +{res.appended}
                                      </Badge>
                                    ) : null}
                                    {res?.inline_exercise_total ? (
                                      <span className="text-muted-foreground tabular-nums">
                                        随堂小测对 {res.inline_exercise_correct ?? 0}/
                                        {res.inline_exercise_total} 题
                                      </span>
                                    ) : null}
                                    {res?.correct_count !== undefined && res.total ? (
                                      <span className="text-muted-foreground">
                                        （答对 {res.correct_count}/{res.total} 题）
                                      </span>
                                    ) : null}
                                  </div>
                                  {res?.resources?.map((r) => (
                                    <div
                                      className="space-y-1 text-xs text-muted-foreground"
                                      key={r.material_id}
                                    >
                                      {r.read_total > 0 && (
                                        <div className="flex items-center gap-2">
                                          <Progress
                                            value={pct(r.read_count, r.read_total)}
                                            className="max-w-28"
                                          />
                                          <span className="font-mono tabular-nums">
                                            已读 {r.read_count} / {r.read_total} 页
                                          </span>
                                        </div>
                                      )}
                                      {r.required_seconds > 0 && (
                                        <p>
                                          有效阅读 {formatSeconds(r.seconds)} / 要求{" "}
                                          {formatSeconds(r.required_seconds)}
                                        </p>
                                      )}
                                    </div>
                                  ))}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    )}
                  </PaginatedRows>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {learnerId !== null && (
        <StudentRecordSheet
          classroomId={classroomId}
          studentId={learnerId}
          history={d.students.some((s) => s.id === learnerId && !s.enrolled)}
          onClose={() => setLearnerId(null)}
        />
      )}
    </div>
  );
}
