import { Suspense, type ReactNode } from "react";
import {
  AlertTriangle,
  Bot,
  ChartNoAxesCombined,
  IdCard,
  ListChecks,
  Plus,
  RefreshCw,
  School,
  ShieldCheck,
} from "lucide-react";
import { ClassPicker } from "@/components/class-picker";
import { ErrorNotice, PageHeader } from "@/components/common";
import { lazyRoute } from "@/components/route-error-boundary";
import { DashboardSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import type { Classroom } from "@/lib/types";
import type { AnalyticsTarget } from "./insights-page";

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
}: AnalyticsHubPageProps) {
  const isScopeTab = SCOPE_TABS.has(activeTab);
  const allClasses = [...activeClasses, ...archivedClasses];
  const isSingleOnlyActive = activeClasses.length === 1 && archivedClasses.length === 0;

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

  return (
    <div className="space-y-5">
      <PageHeader
        title="学期统计"
        description={
          courseName
            ? `${courseName} · 查看进度、成绩、错题与助教数据。`
            : "查看课程进度、学生成绩、错题分布、AI 助教与判题运行情况。"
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
      </PageHeader>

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
            <TabsTrigger key={key} value={key}>
              <Icon aria-hidden="true" />
              {label}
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
                  embedded
                />
              </Suspense>
            ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
