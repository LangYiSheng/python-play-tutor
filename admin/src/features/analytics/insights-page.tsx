import { RefreshCw } from "lucide-react";
import { ErrorNotice, PageHeader } from "@/components/common";
import { DashboardSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AnalyticsScope } from "@/lib/analytics-scope";
import { InsightsAssessmentsCard } from "./insights/insights-assessments-card";
import {
  InsightsAttentionCard,
  type AttentionDrillTarget,
} from "./insights/insights-attention-card";
import { InsightsChaptersCard } from "./insights/insights-chapters-card";
import { InsightsClassroomsCard } from "./insights/insights-classrooms-card";
import { InsightsHotspotsRow } from "./insights/insights-hotspots-row";
import { InsightsKpis } from "./insights/insights-kpis";
import { AnalyticsLoadError } from "./shared/analytics-load-error";
import { ArchivedScopeNotice } from "./shared/archived-scope-notice";
import { useCourseInsights } from "./use-course-insights";

export type AnalyticsTarget = "details" | "grades" | "mistakes" | "assistant-stats";

const DEFAULT_SCOPE: AnalyticsScope = { kind: "active" };

export function InsightsPage({
  courseId,
  courseName,
  scope = DEFAULT_SCOPE,
  scopeNotice,
  onScopeChange,
  onOpenClassAnalytics,
  onNavigateAnalytics,
  onOpenAttentionStudents,
  onOpenAssessment,
  onOpenMistakeQuestion,
  embedded = false,
}: {
  courseId: number;
  courseName?: string;
  scope?: AnalyticsScope;
  scopeNotice?: string;
  onScopeChange?: (next: AnalyticsScope) => void;
  onOpenClassAnalytics?: (classroomId: number, target: AnalyticsTarget) => void;
  onNavigateAnalytics?: (target: AnalyticsTarget, classroomId?: number | null) => void;
  onOpenAttentionStudents?: (target: AttentionDrillTarget) => void;
  onOpenAssessment?: (activityId: string, classroomId?: number | null) => void;
  onOpenMistakeQuestion?: (questionId: string) => void;
  embedded?: boolean;
}) {
  const report = useCourseInsights(courseId, scope);
  const d = report.data;

  const isSingleRoomScope = scope.kind === "room";
  const classrooms = d?.classrooms ?? [];
  const defaultRoomId = isSingleRoomScope ? scope.id : (classrooms[0]?.id ?? null);
  const singleLayout = isSingleRoomScope || classrooms.length <= 1;
  const isArchivedOnly = Boolean(
    d?.scope?.archived_only ||
      (isSingleRoomScope && classrooms[0]?.status === "archived"),
  );
  const archivedRoomName = isArchivedOnly ? classrooms[0]?.name : null;

  const canNavigate = Boolean(onNavigateAnalytics || onOpenClassAnalytics);

  function go(target: AnalyticsTarget, roomId?: number | null) {
    if (onNavigateAnalytics) {
      onNavigateAnalytics(target, roomId);
      return;
    }
    if (onOpenClassAnalytics) {
      const resolved = roomId ?? defaultRoomId;
      if (resolved !== null) onOpenClassAnalytics(resolved, target);
    }
  }

  const totals = d?.totals ?? {};
  const scaleItems = d
    ? [
        ...(!isSingleRoomScope
          ? [
              {
                label: scope.kind === "all" ? "统计班级" : "在教班级",
                value: totals.classrooms ?? 0,
              },
            ]
          : []),
        { label: isSingleRoomScope ? "本班学生" : "在籍学生", value: totals.students ?? 0 },
        ...(totals.chapters !== undefined ? [{ label: "章节", value: totals.chapters }] : []),
        { label: "资料", value: totals.materials ?? 0 },
        { label: "知识点", value: totals.points ?? 0 },
        { label: "题目", value: totals.questions ?? 0 },
      ]
    : [];

  const title = d?.name || courseName || "学情统计";
  const description = d?.teacher
    ? `负责教师 · ${d.teacher}`
    : "总览课程班级进度、测验表现与 AI 助教活跃度。";

  if (!d && !courseName && report.loading) {
    return <DashboardSkeleton withHeader={!embedded} />;
  }

  const refreshButton = (
    <Button
      variant="outline"
      size="sm"
      onClick={report.reload}
      disabled={report.loading}
    >
      <RefreshCw className={report.loading ? "animate-spin motion-reduce:animate-none" : ""} />
      刷新
    </Button>
  );

  return (
    <div className="space-y-5">
      {!embedded ? (
        <PageHeader title={title} description={description}>
          <div className="flex flex-wrap items-center gap-1.5">
            {scaleItems.map((item) => (
              <Badge key={item.label} variant="secondary" className="gap-1 px-2.5 py-1 font-normal">
                <span className="text-muted-foreground">{item.label}</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {item.value}
                </span>
              </Badge>
            ))}
            {refreshButton}
          </div>
        </PageHeader>
      ) : null}

      {scopeNotice && (
        <div
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3.5 py-2 text-sm text-muted-foreground"
        >
          {scopeNotice}
        </div>
      )}

      {!embedded && isArchivedOnly && <ArchivedScopeNotice classroomName={archivedRoomName} />}

      {d && <ErrorNotice message={report.error} />}

      {!d ? (
        report.loading ? (
          <DashboardSkeleton withHeader={false} />
        ) : (
          <AnalyticsLoadError
            message={report.error}
            fallbackMessage="加载学情统计失败，请稍后重试。"
            scope={scope}
            onRetry={report.reload}
            onResetScope={onScopeChange}
          />
        )
      ) : (
        <div className={report.loading ? "space-y-5 opacity-65 transition-opacity motion-reduce:transition-none" : "space-y-5"}>
          <InsightsKpis
            data={d}
            isSingleRoom={isSingleRoomScope}
            canNavigate={canNavigate}
            defaultRoomId={defaultRoomId}
            embedded={embedded}
            onGo={go}
          />

          <InsightsAttentionCard
            attention={d.attention_students}
            totalClassrooms={totals.classrooms ?? classrooms.length}
            totalStudents={totals.students ?? 0}
            openChapterCount={(d.chapters ?? []).filter((ch) => ch.open_classrooms > 0).length}
            showClassroomName={!singleLayout}
            canNavigate={canNavigate}
            defaultRoomId={defaultRoomId}
            onOpenMatrix={(target) => {
              if (onOpenAttentionStudents) {
                onOpenAttentionStudents(target);
              } else {
                go("details", target.classroomId ?? defaultRoomId);
              }
            }}
          />

          <InsightsAssessmentsCard
            averages={d.assessment_averages ?? []}
            chapters={d.chapters ?? []}
            canNavigate={canNavigate}
            defaultRoomId={defaultRoomId}
            onGo={go}
            onOpenAssessment={onOpenAssessment}
          />

          <div className="grid gap-4 lg:grid-cols-12">
            <InsightsChaptersCard
              chapters={d.chapters ?? []}
              totalClassrooms={totals.classrooms ?? 0}
              singleLayout={singleLayout}
            />

            {!singleLayout && (
              <InsightsClassroomsCard
                classrooms={classrooms}
                includeArchived={scope.kind === "all"}
                canNavigate={canNavigate}
                onGo={go}
              />
            )}
          </div>

          <InsightsHotspotsRow
            difficultQuestions={(d.difficult_questions ?? []).slice(0, 5)}
            assistantHotspots={(d.assistant_hotspots ?? []).slice(0, 5)}
            canNavigate={canNavigate}
            onGo={go}
            onOpenMistakeQuestion={onOpenMistakeQuestion}
          />
        </div>
      )}
    </div>
  );
}
