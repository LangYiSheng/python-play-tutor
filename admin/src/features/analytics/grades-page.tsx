import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  User,
} from "lucide-react";
import {
  ErrorNotice,
  ListEmpty,
  PageHeader,
  TableSearch,
} from "@/components/common";
import { DashboardSkeleton } from "@/components/skeletons";
import { ManagementTable } from "@/components/management-table";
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
import type { DistributionBin } from "@/components/ui/chart";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { useResource } from "@/lib/use-resource";
import { ScoreDistributionChart } from "./charts/score-distribution-chart";
import { CompactTableHead } from "./compact-table-head";
import { exportActivityReport } from "./export-report";
import { StudentRecordSheet } from "./student-record-sheet";
import {
  pct,
  taskKindLabels,
  type ActivityStudentResult,
  type ClassroomActivityReport,
  type ReportStudent,
} from "./types";

const zhNumericCollator = new Intl.Collator("zh-CN", { numeric: true });

function medianOf(sortedValues: number[]): number | null {
  if (sortedValues.length === 0) return null;
  const mid = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) return sortedValues[mid];
  return Math.round(((sortedValues[mid - 1] + sortedValues[mid]) / 2) * 10) / 10;
}

function isUnsubmittedAssessmentResult(res: ActivityStudentResult): boolean {
  if (res.reopened || res.assessment_status === "reopened") return false;
  if (res.score != null) return false;
  return !res.assessment_status || res.assessment_status === "draft";
}

export function GradeCellContent({
  result,
  opened = true,
}: {
  result?: ActivityStudentResult;
  opened?: boolean;
}) {
  if (result?.assessment_status === "reopened" || result?.reopened) {
    return (
      <Badge
        variant="outline"
        className="border-amber-400/70 bg-amber-50/70 text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
      >
        待补答
        {result.pending_amendment_count ? ` (${result.pending_amendment_count})` : ""}
      </Badge>
    );
  }
  if (result?.score != null) {
    if (result.score < 60) {
      return (
        <Badge variant="destructive" className="font-mono tabular-nums">
          {result.score}
        </Badge>
      );
    }
    if (result.score >= 90) {
      return (
        <Badge
          variant="outline"
          className="border-(--chart-4)/45 font-mono tabular-nums text-(--chart-4)"
        >
          {result.score}
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="font-mono tabular-nums">
        {result.score}
      </Badge>
    );
  }
  if (result?.assessment_status === "attention") {
    return <Badge variant="destructive">评测异常</Badge>;
  }
  if (result?.assessment_status === "grading") {
    return <Badge variant="secondary">待判定</Badge>;
  }
  if (opened === false) {
    return (
      <Badge variant="secondary" className="font-normal text-muted-foreground">
        未开放
      </Badge>
    );
  }
  return <span className="text-xs text-muted-foreground">未交</span>;
}

export function GradesPage({
  classroomId,
  classroomName,
  archived = false,
  onOpenJudge,
  embedded = false,
  initialExamId,
  onConsumeInitialExam,
  onExportReady,
}: {
  classroomId: number;
  classroomName?: string;
  archived?: boolean;
  onOpenJudge?: () => void;
  embedded?: boolean;
  initialExamId?: string | null;
  onConsumeInitialExam?: () => void;
  onExportReady?: (canExport: boolean) => void;
}) {
  const report = useResource<ClassroomActivityReport>(
    `/teacher/classrooms/${classroomId}/activity-report?grades=true`,
  );
  const [selectedExamId, setSelectedExamId] = useState("all");
  const [query, setQuery] = useState("");
  const [openFilter, setOpenFilter] = useState<"open" | "all">("open");
  const [scope, setScope] = useState("all");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [sortBy, setSortBy] = useState("student_id");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const [prevClassroomId, setPrevClassroomId] = useState(classroomId);
  const [learnerId, setLearnerId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  if (prevClassroomId !== classroomId) {
    setPrevClassroomId(classroomId);
    setSelectedExamId("all");
    setOpenFilter("open");
    setSortBy("student_id");
    setPage(1);
    setLearnerId(null);
  }

  const d = report.data;

  const activitiesById = useMemo(
    () => new Map((d?.activities ?? []).map((a) => [a.id, a])),
    [d],
  );

  const openedActivities = useMemo(
    () => (d?.activities ?? []).filter((a) => a.opened !== false),
    [d],
  );
  const unopenedCount = (d?.activities.length ?? 0) - openedActivities.length;
  const visibleActivities = useMemo(
    () => (openFilter === "open" ? openedActivities : (d?.activities ?? [])),
    [d, openFilter, openedActivities],
  );

  useEffect(() => {
    onExportReady?.(Boolean(d && d.activities.length > 0 && d.students.length > 0));
  }, [d, onExportReady]);

  useEffect(() => {
    if (!initialExamId || !d) return;
    const matched = d.activities.find((a) => a.id === initialExamId);
    if (matched) {
      if (matched.opened === false) {
        setOpenFilter("all");
      }
      setSelectedExamId(initialExamId);
    }
    onConsumeInitialExam?.();
  }, [initialExamId, d, onConsumeInitialExam]);

  const studentStats = useMemo(() => {
    const map = new Map<
      number,
      {
        submittedCount: number;
        gradedScores: number[];
        average: number | null;
        hasMissing: boolean;
        hasReopened: boolean;
        hasPendingOrAttention: boolean;
      }
    >();
    if (!d) return map;
    for (const s of d.students) {
      let submittedCount = 0;
      const gradedScores: number[] = [];
      let hasMissing = false;
      let hasReopened = false;
      let hasPendingOrAttention = false;
      for (const a of openedActivities) {
        const res = a.results[s.id];
        if (!res || isUnsubmittedAssessmentResult(res)) {
          hasMissing = true;
          continue;
        }
        submittedCount += 1;
        if (res.assessment_status === "reopened" || res.reopened) {
          hasReopened = true;
          hasPendingOrAttention = true;
        } else if (res.score != null) {
          gradedScores.push(res.score);
        } else if (
          res.assessment_status === "grading" ||
          res.assessment_status === "attention"
        ) {
          hasPendingOrAttention = true;
        }
      }
      const average =
        gradedScores.length > 0
          ? Math.round(
              (gradedScores.reduce((x, y) => x + y, 0) / gradedScores.length) * 10,
            ) / 10
          : null;
      map.set(s.id, {
        submittedCount,
        gradedScores,
        average,
        hasMissing,
        hasReopened,
        hasPendingOrAttention,
      });
    }
    return map;
  }, [d, openedActivities]);

  const distributionStats = useMemo(() => {
    const activeExam =
      selectedExamId === "all" ? null : (activitiesById.get(selectedExamId) ?? null);
    if (!d) {
      return {
        activeExam,
        analysisTotal: 0,
        submittedPairs: 0,
        expectedPairs: 0,
        gradingCount: 0,
        reopenedCount: 0,
        attentionCount: 0,
        pendingStudentsInDist: 0,
        sortedDistScores: [] as number[],
        meanScore: null as number | null,
        medianScore: null as number | null,
        maxScore: null as number | null,
        minScore: null as number | null,
        passCount: 0,
        passRate: null as number | null,
        bins: [] as DistributionBin[],
      };
    }

    const enrolledStudents = d.students.filter((s) => s.enrolled);
    const analysisPopulation =
      enrolledStudents.length > 0 ? enrolledStudents : d.students;

    let submittedPairs = 0;
    let expectedPairs: number;
    let gradingCount = 0;
    let reopenedCount = 0;
    let attentionCount = 0;
    const distributionScores: number[] = [];
    let missingStudentsInDist = 0;
    let pendingStudentsInDist = 0;

    if (activeExam) {
      const isOpened = activeExam.opened !== false;
      expectedPairs = isOpened ? analysisPopulation.length : 0;
      for (const s of analysisPopulation) {
        const res = activeExam.results[s.id];
        if (!res || isUnsubmittedAssessmentResult(res)) {
          if (isOpened) missingStudentsInDist += 1;
          continue;
        }
        submittedPairs += 1;
        if (res.assessment_status === "reopened" || res.reopened) {
          reopenedCount += 1;
          pendingStudentsInDist += 1;
        } else if (res.score != null) {
          distributionScores.push(res.score);
        } else {
          pendingStudentsInDist += 1;
          if (res.assessment_status === "grading") {
            gradingCount += 1;
          } else if (res.assessment_status === "attention") {
            attentionCount += 1;
          }
        }
      }
    } else {
      expectedPairs = analysisPopulation.length * openedActivities.length;
      for (const s of analysisPopulation) {
        const st = studentStats.get(s.id);
        const submittedCount = st?.submittedCount ?? 0;
        submittedPairs += submittedCount;
        if (st?.average != null) {
          distributionScores.push(st.average);
        } else if (submittedCount > 0) {
          pendingStudentsInDist += 1;
        } else if (openedActivities.length > 0) {
          missingStudentsInDist += 1;
        }
        for (const a of openedActivities) {
          const res = a.results[s.id];
          if (res?.assessment_status === "reopened" || res?.reopened) reopenedCount += 1;
          if (res?.assessment_status === "grading") gradingCount += 1;
          if (res?.assessment_status === "attention") attentionCount += 1;
        }
      }
    }

    const sortedDistScores = [...distributionScores].sort((a, b) => a - b);
    const meanScore =
      sortedDistScores.length > 0
        ? Math.round(
            (sortedDistScores.reduce((a, b) => a + b, 0) / sortedDistScores.length) *
              10,
          ) / 10
        : null;
    const medianScore = medianOf(sortedDistScores);
    const maxScore =
      sortedDistScores.length > 0
        ? sortedDistScores[sortedDistScores.length - 1]
        : null;
    const minScore = sortedDistScores.length > 0 ? sortedDistScores[0] : null;
    const passCount = sortedDistScores.filter((v) => v >= 60).length;
    const passRate =
      sortedDistScores.length > 0 ? pct(passCount, sortedDistScores.length) : null;

    const bins: DistributionBin[] = [
      {
        key: "missing",
        label: "未交",
        count: missingStudentsInDist,
        color: "oklch(0.75 0 0)",
        detail: activeExam ? "尚未提交本场测验" : "范围内已开放测验均尚未提交",
      },
      ...(pendingStudentsInDist > 0
        ? [
            {
              key: "pending",
              label: "待出分",
              count: pendingStudentsInDist,
              color: "oklch(0.66 0.10 285)",
              detail: activeExam
                ? "已提交本场测验，正在判分或待核查（待判定 / 待补答 / 评测异常）"
                : "至少已交 1 份测验，尚无已判完成绩（待判定 / 待补答 / 评测异常）",
            },
          ]
        : []),
      {
        key: "fail",
        label: "<60",
        count: sortedDistScores.filter((v) => v < 60).length,
        color: "var(--chart-5)",
        detail: "不及格（低于 60 分，含已判 0 分）",
      },
      {
        key: "pass60",
        label: "60–69",
        count: sortedDistScores.filter((v) => v >= 60 && v < 70).length,
        color: "var(--chart-3)",
        detail: "及格档（60–69 分）",
      },
      {
        key: "good70",
        label: "70–79",
        count: sortedDistScores.filter((v) => v >= 70 && v < 80).length,
        color: "var(--chart-2)",
        detail: "中等档（70–79 分）",
      },
      {
        key: "great80",
        label: "80–89",
        count: sortedDistScores.filter((v) => v >= 80 && v < 90).length,
        color: "var(--chart-1)",
        detail: "良好档（80–89 分）",
      },
      {
        key: "top90",
        label: "90–100",
        count: sortedDistScores.filter((v) => v >= 90).length,
        color: "var(--chart-4)",
        detail: "优秀档（90–100 分）",
      },
    ];

    return {
      activeExam,
      analysisTotal: analysisPopulation.length,
      submittedPairs,
      expectedPairs,
      gradingCount,
      reopenedCount,
      attentionCount,
      pendingStudentsInDist,
      sortedDistScores,
      meanScore,
      medianScore,
      maxScore,
      minScore,
      passCount,
      passRate,
      bins,
    };
  }, [d, selectedExamId, studentStats, activitiesById, openedActivities]);

  const needle = query.trim().toLowerCase();
  const filteredStudents = useMemo(() => {
    if (!d) return [] as ReportStudent[];
    const sortExam = sortBy.startsWith("exam:")
      ? (activitiesById.get(sortBy.slice(5)) ?? null)
      : null;
    return d.students
      .filter((s) => {
        if (needle && !`${s.name} ${s.student_id}`.toLowerCase().includes(needle)) {
          return false;
        }
        if (scope !== "all" && (scope === "active") !== s.enrolled) {
          return false;
        }
        const st = studentStats.get(s.id);
        if (gradeFilter === "missing") return Boolean(st?.hasMissing);
        if (gradeFilter === "below60") return st?.average != null && st.average < 60;
        if (gradeFilter === "reopened") return Boolean(st?.hasReopened);
        if (gradeFilter === "attention") return Boolean(st?.hasPendingOrAttention);
        if (gradeFilter === "passed_all") {
          return !st?.hasMissing && !st?.hasReopened && st?.average != null && st.average >= 60;
        }
        return true;
      })
      .sort((a: ReportStudent, b: ReportStudent) => {
        const sa = studentStats.get(a.id);
        const sb = studentStats.get(b.id);
        if (sortBy === "avg_desc") {
          return (
            (sb?.average ?? -1) - (sa?.average ?? -1) ||
            zhNumericCollator.compare(a.student_id, b.student_id)
          );
        }
        if (sortBy === "avg_asc") {
          return (
            (sa?.average ?? 999) - (sb?.average ?? 999) ||
            zhNumericCollator.compare(a.student_id, b.student_id)
          );
        }
        if (sortBy === "submitted_desc") {
          return (
            (sb?.submittedCount ?? 0) - (sa?.submittedCount ?? 0) ||
            zhNumericCollator.compare(a.student_id, b.student_id)
          );
        }
        if (sortExam) {
          const va = sortExam.results[a.id]?.score ?? -1;
          const vb = sortExam.results[b.id]?.score ?? -1;
          return vb - va || zhNumericCollator.compare(a.student_id, b.student_id);
        }
        return zhNumericCollator.compare(a.student_id, b.student_id);
      });
  }, [d, needle, scope, gradeFilter, sortBy, studentStats, activitiesById]);

  const safePage = Math.min(
    page,
    Math.max(1, Math.ceil(filteredStudents.length / size)),
  );
  const visibleStudents = useMemo(
    () => filteredStudents.slice((safePage - 1) * size, safePage * size),
    [filteredStudents, safePage, size],
  );

  if (!d) return report.loading ? <DashboardSkeleton withHeader={!embedded} /> : <ErrorNotice message={report.error} />;

  const {
    activeExam,
    analysisTotal,
    submittedPairs,
    expectedPairs,
    gradingCount,
    reopenedCount,
    attentionCount,
    pendingStudentsInDist,
    sortedDistScores,
    meanScore,
    medianScore,
    maxScore,
    minScore,
    passCount,
    passRate,
    bins,
  } = distributionStats;

  const isFiltered = Boolean(needle) || scope !== "all" || gradeFilter !== "all";

  function resetFilters() {
    setQuery("");
    setScope("all");
    setGradeFilter("all");
    setPage(1);
  }

  async function handleExport(fmt: "xlsx" | "csv") {
    if (exporting) return;
    setExporting(true);
    try {
      await exportActivityReport({
        classroomId,
        classroomName,
        archived,
        kind: "grades",
        fmt,
      });
    } finally {
      setExporting(false);
    }
  }

  const activeExamFullLabel = activeExam
    ? `${activeExam.chapter} · ${activeExam.title}`
    : unopenedCount > 0
      ? "已开放测验（个人均分）"
      : "全部测验（个人均分）";
  const selectedSortExam = sortBy.startsWith("exam:")
    ? (activitiesById.get(sortBy.slice(5)) ?? null)
    : null;
  const sortLabelMap: Record<string, string> = {
    student_id: "按学号升序",
    avg_desc: "按个人均分从高到低",
    avg_asc: "按个人均分从低到高",
    submitted_desc: "按已交场次从多到少",
  };
  const activeSortTitle = selectedSortExam
    ? `按「${selectedSortExam.title}」从高到低`
    : (sortLabelMap[sortBy] ?? "成绩排序");

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      {d.activities.length > 0 && d.students.length > 0 && (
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
            {exporting ? "导出中…" : "导出成绩"}
            <ChevronDown data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>导出本班全部成绩</DropdownMenuLabel>
              <DropdownMenuItem
                disabled={exporting}
                onClick={() => void handleExport("xlsx")}
              >
                <FileSpreadsheet />
                <div className="flex flex-col">
                  <span>导出 Excel 成绩表 (.xlsx)</span>
                  <span className="text-xs text-muted-foreground">
                    含全班成绩单与测验统计汇总
                  </span>
                </div>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={exporting}
                onClick={() => void handleExport("csv")}
              >
                <FileText />
                <span>导出 CSV 成绩单 (.csv)</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button
        variant="outline"
        size="sm"
        onClick={report.reload}
        disabled={report.loading}
      >
        <RefreshCw className={report.loading ? "animate-spin motion-reduce:animate-none" : ""} />
        刷新
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      {!embedded ? (
        <PageHeader
          title="学生成绩"
          description="汇总本班章节测验交卷情况、待补答/判卷状态、分数段分布与学生个人成绩档案。"
        >
          {headerActions}
        </PageHeader>
      ) : null}

      {archived && !embedded && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
        >
          <Badge variant="secondary" className="gap-1">
            <Archive className="size-3" aria-hidden="true" />
            已归档班级
          </Badge>
          <span>当前查看的是历史归档班级的只读成绩数据，支持筛选查阅与导出。</span>
        </div>
      )}

      {d.activities.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-12">
          <Card className="min-w-0 lg:col-span-5">
            <CardHeader className="border-b">
              <CardTitle>正式考核成绩统计</CardTitle>
              <CardDescription>
                仅统计已开放章节测验；未开放测验不计入应交，未交、待补答与待判定试卷不按 0 分混入已判平均分。
              </CardDescription>
              {(visibleActivities.length > 1 ||
                (selectedExamId !== "all" && visibleActivities.length > 0)) && (
                <CardAction className="max-w-[200px] sm:max-w-[240px]">
                  <Tooltip>
                    <TooltipTrigger render={<div className="max-w-full" />}>
                      <SelectField
                        aria-label="选择统计测验"
                        title={activeExamFullLabel}
                        className="max-w-[200px] sm:max-w-[240px] [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
                        value={selectedExamId}
                        onValueChange={setSelectedExamId}
                      >
                        <option value="all">
                          {unopenedCount > 0 ? "已开放测验（个人均分）" : "全部测验（个人均分）"}
                        </option>
                        {visibleActivities.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.chapter} · {a.title}
                            {a.opened === false ? "（未开放）" : ""}
                          </option>
                        ))}
                      </SelectField>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[min(24rem,var(--available-width))]">
                      <p className="font-medium leading-snug break-words [overflow-wrap:anywhere]">
                        {activeExamFullLabel}
                      </p>
                    </TooltipContent>
                  </Tooltip>
                </CardAction>
              )}
            </CardHeader>
            <CardContent className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground">交卷进度</p>
                  <p className="mt-1 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums">
                    {expectedPairs > 0
                      ? `${pct(submittedPairs, expectedPairs)}%`
                      : "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {expectedPairs > 0
                      ? `${submittedPairs} / ${expectedPairs} 份已交`
                      : activeExam?.opened === false
                        ? "该测验所属章节尚未开放"
                        : "尚无已开放测验"}
                  </p>
                  {!activeExam && unopenedCount > 0 && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      另 {unopenedCount} 场未开放不计应交
                    </p>
                  )}
                </div>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground">已判平均分</p>
                  <p className="mt-1 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums">
                    {meanScore !== null ? `${meanScore} 分` : "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    共 {sortedDistScores.length} 人已有有效成绩
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground">中位数 / 极值</p>
                  <p className="mt-1 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums">
                    {medianScore !== null ? `${medianScore} 分` : "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {maxScore !== null && minScore !== null
                      ? `最高 ${maxScore} · 最低 ${minScore}`
                      : "暂无极值"}
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground">及格率（≥60）</p>
                  <p className="mt-1 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums">
                    {passRate !== null ? `${passRate}%` : "—"}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {sortedDistScores.length > 0
                      ? `及格 ${passCount} / ${sortedDistScores.length} 人`
                      : "等待出分"}
                  </p>
                </div>
              </div>

              {(gradingCount > 0 || reopenedCount > 0 || attentionCount > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle
                      className="size-3.5 text-(--chart-5)"
                      aria-hidden="true"
                    />
                    <span>
                      {[
                        attentionCount > 0 ? `评测异常 ${attentionCount} 份` : null,
                        reopenedCount > 0 ? `待补答 ${reopenedCount} 份` : null,
                        gradingCount > 0 ? `待判定 ${gradingCount} 份` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {onOpenJudge && (
                    <Button variant="outline" size="xs" onClick={onOpenJudge}>
                      <ShieldCheck />
                      判题监控
                      <ArrowUpRight data-icon="inline-end" />
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0 lg:col-span-7">
            <CardHeader className="border-b">
              <CardTitle className="min-w-0">
                {activeExam ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          tabIndex={0}
                          title={`${activeExamFullLabel} 分数段分布`}
                          className="line-clamp-2 break-words rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      }
                    >
                      {activeExamFullLabel} 分数段分布
                    </TooltipTrigger>
                    <TooltipContent className="max-w-sm">
                      <p className="font-medium leading-snug break-words">
                        {activeExamFullLabel} 分数段分布
                      </p>
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  "全班个人测验均分分布"
                )}
              </CardTitle>
              <CardDescription>
                {pendingStudentsInDist > 0
                  ? "按真实交卷状态区分未交、待出分与各已判分数段人数（悬浮柱体查看占比与说明）。"
                  : "直观查看未交人数与各已判分数段人数聚集情况（悬浮柱体查看占比与说明）。"}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2">
              <ScoreDistributionChart
                bins={bins}
                total={analysisTotal}
                dividerAfterKey={pendingStudentsInDist > 0 ? "pending" : "missing"}
                leftGroupLabel={pendingStudentsInDist > 0 ? "未出分" : "未参与"}
                rightGroupLabel="已判分数段"
              />
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <TableSearch
          label="搜索学生姓名或学号"
          placeholder="搜索学号或姓名"
          value={query}
          onValueChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
        />
        {d.activities.length > 0 && (
          <SelectField
            aria-label="章节开放状态"
            value={openFilter}
            onValueChange={(v) => {
              const next = v === "all" ? "all" : "open";
              setOpenFilter(next);
              if (
                next === "open" &&
                selectedExamId !== "all" &&
                activitiesById.get(selectedExamId)?.opened === false
              ) {
                setSelectedExamId("all");
              }
              if (
                next === "open" &&
                sortBy.startsWith("exam:") &&
                activitiesById.get(sortBy.slice(5))?.opened === false
              ) {
                setSortBy("student_id");
              }
              setPage(1);
            }}
          >
            <option value="open">已开放章节</option>
            <option value="all">全部开放状态</option>
          </SelectField>
        )}
        <SelectField
          aria-label="在班状态"
          value={scope}
          onValueChange={(v) => {
            setScope(v);
            setPage(1);
          }}
        >
          <option value="all">全部在班状态</option>
          <option value="active">在班</option>
          <option value="inactive">已离班</option>
        </SelectField>
        {d.activities.length > 0 && (
          <>
            <SelectField
              aria-label="成绩状态筛选"
              value={gradeFilter}
              onValueChange={(v) => {
                setGradeFilter(v);
                setPage(1);
              }}
            >
              <option value="all">全部成绩状态</option>
              <option value="missing">有未交测验</option>
              <option value="reopened">含待补答（改题重发）</option>
              <option value="below60">均分低于 60 分</option>
              <option value="attention">含待补答 / 待判定 / 异常</option>
              <option value="passed_all">全部已交且及格</option>
            </SelectField>
            <SelectField
              aria-label="成绩排序"
              title={activeSortTitle}
              className="max-w-60 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
              value={sortBy}
              onValueChange={(v) => {
                setSortBy(v);
                setPage(1);
              }}
            >
              <option value="student_id">按学号升序</option>
              <option value="avg_desc">按个人均分从高到低</option>
              <option value="avg_asc">按个人均分从低到高</option>
              <option value="submitted_desc">按已交场次从多到少</option>
              {visibleActivities.map((a) => (
                <option key={a.id} value={`exam:${a.id}`}>
                  按「{a.title}」从高到低
                </option>
              ))}
            </SelectField>
          </>
        )}
        <span id="report-columns" className="ml-auto" />
      </div>

      {!d.activities.length || !visibleActivities.length || !filteredStudents.length ? (
        <div className="surface">
          {!d.activities.length ? (
            <ListEmpty title="课程暂无测验" filtered={false} reset={resetFilters} />
          ) : !visibleActivities.length ? (
            <ListEmpty
              title="当前暂无已开放章节的测验"
              description={`本课程已发布 ${d.activities.length} 场测验，均尚未对当前班级开放。可切换为「全部开放状态」查看未开放测验。`}
              filtered={false}
              reset={() => setOpenFilter("all")}
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setOpenFilter("all")}
                >
                  查看全部开放状态
                </Button>
              }
            />
          ) : (
            <ListEmpty title="暂无学生成绩" filtered={isFiltered} reset={resetFilters} />
          )}
        </div>
      ) : (
        <div className="surface overflow-x-auto">
          <ManagementTable
            toolsId="report-columns"
            externalPagination={{
              page: safePage,
              size,
              total: filteredStudents.length,
              onPage: setPage,
              onSize: (s) => {
                setSize(s);
                setPage(1);
              },
            }}
          >
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-44">学生</TableHead>
                <TableHead>已交 / 应交</TableHead>
                <TableHead>个人均分</TableHead>
                {visibleActivities.map((a) => {
                  const meta = [
                    a.kind ? (taskKindLabels[a.kind] ?? a.kind) : null,
                    "章节测验",
                    a.opened === false ? "尚未开放" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <CompactTableHead
                      key={a.id}
                      chapter={a.chapter}
                      chapterOrder={a.chapter_order}
                      title={a.title}
                      meta={meta || undefined}
                    />
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleStudents.map((s) => {
                const st = studentStats.get(s.id);
                return (
                  <TableRow key={s.id}>
                    <TableCell>
                      <Button
                        variant="link"
                        className="h-auto gap-1 p-0 text-left"
                        onClick={() => setLearnerId(s.id)}
                      >
                        <User className="size-3.5 shrink-0" aria-hidden="true" />
                        {s.name} · {s.student_id}
                        {!s.enrolled && "（已离班）"}
                      </Button>
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">
                      {st?.submittedCount ?? 0} / {openedActivities.length}
                    </TableCell>
                    <TableCell className="font-mono text-xs font-medium tabular-nums">
                      {st?.average != null ? (
                        <span
                          className={
                            st.average < 60 ? "text-destructive" : "text-foreground"
                          }
                        >
                          {st.average} 分
                        </span>
                      ) : (st?.submittedCount ?? 0) > 0 ? (
                        <span className="font-sans font-normal text-muted-foreground">
                          待出分
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    {visibleActivities.map((a) => (
                      <TableCell key={a.id} className="px-3">
                        <GradeCellContent result={a.results[s.id]} opened={a.opened} />
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </ManagementTable>
        </div>
      )}

      {learnerId !== null && (
        <StudentRecordSheet
          showGrades
          history={d.students.some((s) => s.id === learnerId && !s.enrolled)}
          classroomId={classroomId}
          studentId={learnerId}
          onClose={() => setLearnerId(null)}
        />
      )}
    </div>
  );
}
