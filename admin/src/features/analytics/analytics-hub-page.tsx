import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Bot,
  ChartNoAxesCombined,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  IdCard,
  ListChecks,
  LoaderCircle,
  Plus,
  RefreshCw,
  School,
  ShieldCheck,
} from "lucide-react";
import { ClassPicker } from "@/components/class-picker";
import { ErrorNotice, PageHeader } from "@/components/common";
import { lazyRoute } from "@/components/route-error-boundary";
import { DashboardSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { AnalyticsScope } from "@/lib/analytics-scope";
import { api, token } from "@/lib/api";
import { judgeDateQuery, recentJudgeDates } from "@/lib/judge-dates";
import type { Classroom } from "@/lib/types";
import { exportActivityReport } from "./export-report";
import type { AttentionDrillTarget } from "./insights/insights-attention-card";
import type { AnalyticsTarget } from "./insights-page";
import { ArchivedScopeNotice } from "./shared/archived-scope-notice";

const InsightsPage = lazyRoute(() =>
  import("./insights-page").then((m) => ({ default: m.InsightsPage })),
);
const TaskDetailsPage = lazyRoute(() =>
  import("./details-page").then((m) => ({ default: m.TaskDetailsPage })),
);
const GradesPage = lazyRoute(() =>
  import("./grades-page").then((m) => ({ default: m.GradesPage })),
);
const MistakesPage = lazyRoute(() =>
  import("./mistakes-page").then((m) => ({ default: m.MistakesPage })),
);
const AssistantStatsPage = lazyRoute(() =>
  import("./assistant-stats-page").then((m) => ({ default: m.AssistantStatsPage })),
);
const Judge = lazyRoute(() =>
  import("@/pages/judge").then((m) => ({ default: m.Judge })),
);

export type AnalyticsHubTab =
  | "insights"
  | "details"
  | "grades"
  | "mistakes"
  | "assistant-stats"
  | "judge";

export interface AnalyticsHubPageProps {
  courseId: number;
  courseName?: string;
  activeTab: AnalyticsHubTab;
  scope: AnalyticsScope;
  scopeNotice?: string;
  classroomsLoading: boolean;
  classError?: string;
  activeClasses: Classroom[];
  archivedClasses: Classroom[];
  selectedClassroomId: number | null;
  onTabChange: (tab: AnalyticsHubTab) => void;
  onScopeChange: (next: AnalyticsScope) => void;
  onSelectClassroom: (classroomId: number) => void;
  onReloadClasses: () => void;
  onCreateClass: () => void;
  onOpenCoursewarePage: (materialId: number, pageNo?: number | null) => void;
  onOpenQuestionBank: (opts?: {
    questionId?: string | null;
    chapterId?: number | null;
    pointId?: number | null;
  }) => void;
  onOpenMistakeQuestion: (questionId: string) => void;
  onJudgeStatusChange?: (status: { paused: boolean; attentionCount: number }) => void;
}

const SCOPE_TABS = new Set<AnalyticsHubTab>(["insights", "mistakes", "assistant-stats"]);

const HUB_TABS: {
  key: AnalyticsHubTab;
  label: string;
  icon: typeof ChartNoAxesCombined;
}[] = [
  { key: "insights", label: "统计总览", icon: ChartNoAxesCombined },
  { key: "details", label: "任务点明细", icon: ListChecks },
  { key: "grades", label: "学生成绩", icon: IdCard },
  { key: "mistakes", label: "错题与薄弱点", icon: AlertTriangle },
  { key: "assistant-stats", label: "AI 助教统计", icon: Bot },
  { key: "judge", label: "判题监控", icon: ShieldCheck },
];

export function AnalyticsHubPage({
  courseId,
  courseName,
  activeTab,
  scope,
  scopeNotice,
  classroomsLoading,
  classError,
  activeClasses,
  archivedClasses,
  selectedClassroomId,
  onTabChange,
  onScopeChange,
  onSelectClassroom,
  onReloadClasses,
  onCreateClass,
  onOpenCoursewarePage,
  onOpenQuestionBank,
  onOpenMistakeQuestion,
  onJudgeStatusChange,
}: AnalyticsHubPageProps) {
  const isScopeTab = SCOPE_TABS.has(activeTab);
  const allClasses = [...activeClasses, ...archivedClasses];
  const isSingleOnlyActive = activeClasses.length === 1 && archivedClasses.length === 0;
  const [exporting, setExporting] = useState(false);
  const [detailsCanExport, setDetailsCanExport] = useState(true);
  const [gradesCanExport, setGradesCanExport] = useState(true);
  const [pendingExamId, setPendingExamId] = useState<string | null>(null);
  const [pendingDetailsDrill, setPendingDetailsDrill] = useState<{
    view: "matrix";
    studentScope?: "all" | "lagging" | "below_threshold";
    query?: string;
  } | null>(null);
  const [pendingAssistantDrill, setPendingAssistantDrill] = useState<{
    questionId?: string | null;
    chapterId?: number | null;
  } | null>(null);
  const [judgeAlert, setJudgeAlert] = useState<{
    paused: boolean;
    attentionCount: number;
  } | null>(null);

  const resolvedRoom =
    (selectedClassroomId !== null
      ? allClasses.find((room) => room.id === selectedClassroomId)
      : undefined) ??
    (scope.kind === "room"
      ? allClasses.find((room) => room.id === scope.id)
      : undefined) ??
    activeClasses[0] ??
    archivedClasses[0] ??
    null;

  const handleJudgeStatus = useCallback(
    (next: { paused: boolean; attentionCount: number }) => {
      setJudgeAlert(next);
      onJudgeStatusChange?.(next);
    },
    [onJudgeStatusChange],
  );

  const probeRoomId = resolvedRoom?.id ?? null;
  useEffect(() => {
    if (!probeRoomId || activeTab === "judge") return;
    const controller = new AbortController();
    const captured = token();
    const dateQuery = judgeDateQuery(recentJudgeDates(7)).slice(1);
    void api
      .get<{ paused?: boolean; counts?: Record<string, number> }>(
        `/teacher/judge/service?classroom_id=${probeRoomId}&${dateQuery}`,
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted || captured !== token()) return;
        if (
          !res ||
          typeof res !== "object" ||
          Array.isArray(res) ||
          typeof res.paused !== "boolean"
        ) {
          return;
        }
        const counts = res.counts ?? {};
        const attentionCount =
          (counts.submission_unknown ?? 0) + (counts.infrastructure_error ?? 0);
        handleJudgeStatus({ paused: res.paused, attentionCount });
      })
      .catch(() => {
        // Non-blocking background probe: ignore errors or unmocked test endpoints.
      });
    return () => controller.abort();
  }, [probeRoomId, activeTab, handleJudgeStatus]);

  function handleNavigateFromInsights(target: AnalyticsTarget, roomId?: number | null) {
    if (target === "details" || target === "grades") {
      if (roomId != null && roomId !== resolvedRoom?.id) {
        onSelectClassroom(roomId);
      }
      onTabChange(target);
      return;
    }
    if (roomId != null && !(scope.kind === "room" && scope.id === roomId)) {
      onScopeChange({ kind: "room", id: roomId });
    }
    onTabChange(target);
  }

  async function handleExport(
    kind: "details" | "grades",
    fmt: "xlsx" | "csv",
    exportView?: "matrix" | "summary",
  ) {
    if (exporting || !resolvedRoom) return;
    setExporting(true);
    try {
      await exportActivityReport({
        classroomId: resolvedRoom.id,
        classroomName: resolvedRoom.name,
        archived: resolvedRoom.status === "archived",
        kind,
        fmt,
        view: exportView,
      });
    } finally {
      setExporting(false);
    }
  }

  function renderClassroomGuard(renderRoom: (room: Classroom) => ReactNode) {
    if (classError && !resolvedRoom) {
      return (
        <div className="space-y-3">
          <ErrorNotice message={classError} />
          <Button type="button" variant="outline" size="sm" onClick={onReloadClasses}>
            <RefreshCw />
            重新加载班级
          </Button>
        </div>
      );
    }
    if (classroomsLoading && !resolvedRoom) {
      return <DashboardSkeleton withHeader={false} />;
    }
    if (!resolvedRoom) {
      return (
        <Card>
          <CardContent className="py-6">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <School aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>本课程尚未创建班级</EmptyTitle>
                <EmptyDescription>
                  创建教学班后，即可查看该班级的任务点明细、学生成绩与判题记录。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button type="button" onClick={onCreateClass}>
                  <Plus />
                  创建班级
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      );
    }
    return renderRoom(resolvedRoom);
  }

  const waitingForInitialClasses =
    isScopeTab && classroomsLoading && !classError && allClasses.length === 0;

  const scopeSummary = isScopeTab
    ? scope.kind === "active"
      ? isSingleOnlyActive
        ? activeClasses[0].name
        : `全部在教班级（${activeClasses.length}）`
      : scope.kind === "all"
        ? `全部班级含归档（${allClasses.length}）`
        : (allClasses.find((room) => room.id === scope.id)?.name ?? "单班视图")
    : (resolvedRoom?.name ?? "未选班级");

  const archivedRoomForBanner = isScopeTab
    ? scope.kind === "room"
      ? (archivedClasses.find((room) => room.id === scope.id) ?? null)
      : null
    : resolvedRoom?.status === "archived"
      ? resolvedRoom
      : null;
  const showArchivedBanner =
    archivedRoomForBanner !== null ||
    (isScopeTab &&
      scope.kind === "all" &&
      activeClasses.length === 0 &&
      archivedClasses.length > 0);

  const supportsExport =
    (activeTab === "details" || activeTab === "grades") && Boolean(resolvedRoom);
  const canExportCurrent =
    activeTab === "details" ? detailsCanExport : activeTab === "grades" ? gradesCanExport : false;

  return (
    <div className="space-y-5">
      <PageHeader
        title="学期统计"
        description={
          courseName
            ? `当前统计范围：${scopeSummary} · ${courseName}`
            : `当前统计范围：${scopeSummary}`
        }
      >
        {classError ? (
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {isScopeTab ? "统计班级" : "当前班级"}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={onReloadClasses}>
              <RefreshCw />
              重新加载班级
            </Button>
          </div>
        ) : classroomsLoading && allClasses.length === 0 ? (
          <Skeleton className="h-8 w-40 rounded-lg" />
        ) : isScopeTab ? (
          allClasses.length > 0 ? (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">统计班级</span>
              {isSingleOnlyActive ? (
                <span
                  aria-label="统计班级"
                  className="inline-flex h-8 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium text-foreground"
                >
                  {activeClasses[0].name}
                </span>
              ) : (
                <ClassPicker
                  allowAll
                  ariaLabel="统计班级"
                  activeClasses={activeClasses}
                  archivedClasses={archivedClasses}
                  value={scope}
                  onChange={onScopeChange}
                />
              )}
            </div>
          ) : null
        ) : resolvedRoom ? (
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">当前班级</span>
            {isSingleOnlyActive ? (
              <span
                aria-label="当前班级"
                className="inline-flex h-8 items-center rounded-lg border border-border bg-muted/40 px-3 text-sm font-medium text-foreground"
              >
                {resolvedRoom.name}
              </span>
            ) : (
              <ClassPicker
                ariaLabel="当前班级"
                activeClasses={activeClasses}
                archivedClasses={archivedClasses}
                value={resolvedRoom.id}
                onChange={onSelectClassroom}
              />
            )}
          </div>
        ) : null}

        {supportsExport && (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={exporting || !canExportCurrent}
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={exporting || !canExportCurrent}
                  aria-busy={exporting}
                />
              }
            >
              {exporting ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" />
              ) : (
                <Download />
              )}
              {exporting ? "导出中…" : "导出当前视角"}
              <ChevronDown data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-56">
              {activeTab === "details" ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>导出本班任务明细</DropdownMenuLabel>
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("details", "xlsx")}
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
                    onClick={() => void handleExport("details", "csv", "matrix")}
                  >
                    <FileText />
                    <span>导出学生矩阵 (.csv)</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("details", "csv", "summary")}
                  >
                    <FileText />
                    <span>导出任务汇总 (.csv)</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              ) : (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>导出本班测验成绩</DropdownMenuLabel>
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("grades", "xlsx")}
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
                    onClick={() => void handleExport("grades", "csv")}
                  >
                    <FileText />
                    <span>导出 CSV 成绩单 (.csv)</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </PageHeader>

      {showArchivedBanner && (
        <ArchivedScopeNotice classroomName={archivedRoomForBanner?.name ?? null} />
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const matched = HUB_TABS.find((t) => t.key === value);
          if (matched && matched.key !== activeTab) {
            onTabChange(matched.key);
          }
        }}
      >
        <TabsList variant="line" aria-label="学期统计视图">
          {HUB_TABS.map(({ key, label, icon: Icon }) => (
            <TabsTrigger key={key} value={key} className="gap-1.5">
              <Icon aria-hidden="true" />
              <span>{label}</span>
              {key === "judge" &&
                judgeAlert &&
                (judgeAlert.paused || judgeAlert.attentionCount > 0) && (
                  <Badge
                    variant="destructive"
                    className="h-4.5 px-1.5 font-mono text-[11px] tabular-nums"
                  >
                    {judgeAlert.paused ? "判题暂停" : judgeAlert.attentionCount}
                  </Badge>
                )}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="insights" className="pt-4">
          {activeTab === "insights" &&
            (waitingForInitialClasses ? (
              <DashboardSkeleton withHeader={false} />
            ) : (
              <Suspense fallback={<DashboardSkeleton withHeader={false} />}>
                <InsightsPage
                  courseId={courseId}
                  courseName={courseName}
                  scope={scope}
                  scopeNotice={scopeNotice}
                  onScopeChange={onScopeChange}
                  onOpenClassAnalytics={(roomId, target) =>
                    handleNavigateFromInsights(target, roomId)
                  }
                  onNavigateAnalytics={handleNavigateFromInsights}
                  onOpenAttentionStudents={(target: AttentionDrillTarget) => {
                    setPendingDetailsDrill({
                      view: "matrix",
                      studentScope: target.studentScope ?? "lagging",
                      query: target.query,
                    });
                    handleNavigateFromInsights("details", target.classroomId);
                  }}
                  onOpenAssessment={(activityId, roomId) => {
                    setPendingExamId(activityId);
                    handleNavigateFromInsights("grades", roomId);
                  }}
                  onOpenMistakeQuestion={onOpenMistakeQuestion}
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>

        <TabsContent value="details" className="pt-4">
          {activeTab === "details" &&
            renderClassroomGuard((room) => (
              <Suspense fallback={<DashboardSkeleton withHeader={false} />}>
                <TaskDetailsPage
                  courseId={courseId}
                  classroomId={room.id}
                  classroomName={room.name}
                  archived={room.status === "archived"}
                  initialDrill={pendingDetailsDrill}
                  onConsumeInitialDrill={() => setPendingDetailsDrill(null)}
                  onExportReady={setDetailsCanExport}
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>

        <TabsContent value="grades" className="pt-4">
          {activeTab === "grades" &&
            renderClassroomGuard((room) => (
              <Suspense fallback={<DashboardSkeleton withHeader={false} />}>
                <GradesPage
                  classroomId={room.id}
                  classroomName={room.name}
                  archived={room.status === "archived"}
                  onOpenJudge={() => onTabChange("judge")}
                  initialExamId={pendingExamId}
                  onConsumeInitialExam={() => setPendingExamId(null)}
                  onExportReady={setGradesCanExport}
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>

        <TabsContent value="mistakes" className="pt-4">
          {activeTab === "mistakes" &&
            (waitingForInitialClasses ? (
              <DashboardSkeleton withHeader={false} />
            ) : (
              <Suspense fallback={<DashboardSkeleton withHeader={false} />}>
                <MistakesPage
                  key={courseId}
                  courseId={courseId}
                  scope={scope}
                  scopeNotice={scopeNotice}
                  onScopeChange={onScopeChange}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                  onOpenQuestionBank={onOpenQuestionBank}
                  onOpenAssistant={(opts) => {
                    setPendingAssistantDrill(opts ?? null);
                    onTabChange("assistant-stats");
                  }}
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>

        <TabsContent value="assistant-stats" className="pt-4">
          {activeTab === "assistant-stats" &&
            (waitingForInitialClasses ? (
              <DashboardSkeleton withHeader={false} />
            ) : (
              <Suspense fallback={<DashboardSkeleton withHeader={false} />}>
                <AssistantStatsPage
                  key={courseId}
                  courseId={courseId}
                  scope={scope}
                  scopeNotice={scopeNotice}
                  onScopeChange={onScopeChange}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                  onOpenMistakeQuestion={onOpenMistakeQuestion}
                  pendingDrill={pendingAssistantDrill}
                  onConsumePendingDrill={() => setPendingAssistantDrill(null)}
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>

        <TabsContent value="judge" className="pt-4">
          {activeTab === "judge" &&
            renderClassroomGuard((room) => (
              <Suspense fallback={<DashboardSkeleton withHeader={false} />}>
                <Judge
                  key={room.id}
                  classroomId={room.id}
                  canManage={false}
                  onStatusChange={handleJudgeStatus}
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
