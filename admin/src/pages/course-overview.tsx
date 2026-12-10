import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  ExternalLink,
  FileQuestionMark,
  Layers,
  LoaderCircle,
  Plus,
  School,
  Sparkles,
  Users,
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
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { scoped } from "@/lib/api";
import type { Course } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import {
  CourseGuide,
  type GuideTarget,
  type OnboardingSummary,
} from "./course-guide";

export interface CourseOverviewProps {
  courseId: number;
  courseName?: string;
  classroomId: number | null;
  revision?: number;
  openingTown: boolean;
  forceGuideOpen?: boolean;
  onEnterTown: (classroomId: number) => void;
  onCreateClass: () => void;
  onOpenStudents: (classroomId: number) => void;
  onOpenSchedule: (classroomId: number) => void;
  onOpenAnalytics: (classroomId: number) => void;
  onOpenReview: () => void;
  onOpenChapter: (chapterId: number) => void;
  pageHref: (target: GuideTarget, extra?: Record<string, string>) => string;
  onNavigate: (target: GuideTarget, extra?: Record<string, string>) => void;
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
  classroomId,
  revision = 0,
  openingTown,
  forceGuideOpen = false,
  onEnterTown,
  onCreateClass,
  onOpenStudents,
  onOpenSchedule,
  onOpenAnalytics,
  onOpenReview,
  onOpenChapter,
  pageHref,
  onNavigate,
}: CourseOverviewProps) {
  const summary = useResource<OnboardingSummary>(
    `/teacher/courses/${courseId}/onboarding`,
    revision,
  );
  const catalog = useResource<Course>(
    scoped("/teacher/catalog?view=chapters", courseId),
    revision,
  );

  const d = summary.data;

  const doneCount = useMemo(() => {
    if (!d) return 0;
    const checks = [
      d.classrooms.length > 0,
      d.student_count > 0,
      d.chapter_count > 0 && d.ready_material_count > 0,
      d.chapter_count > 0 &&
        d.ready_material_count > 0 &&
        d.knowledge_point_count > 0 &&
        (d.narratable_material_count === 0 ||
          (d.narration_accepted_pages > 0 && d.audio_ready_pages > 0)),
      d.ready_question_count > 0,
      d.published_practice_count > 0 && d.published_assessment_count > 0,
      d.open_chapter_count > 0 || d.scheduled_chapter_count > 0,
    ];
    return checks.filter(Boolean).length;
  }, [d]);

  const onboardingComplete = Boolean(d && doneCount >= 7);
  const isFreshCourse = Boolean(
    d && d.classrooms.length === 0 && d.chapter_count === 0,
  );

  const [guideExpandedOverride, setGuideExpandedOverride] = useState<
    boolean | null
  >(null);
  const showGuideWizard =
    guideExpandedOverride ?? (forceGuideOpen || isFreshCourse || !onboardingComplete);

  const emptyRosterRooms = useMemo(
    () => (d?.classrooms ?? []).filter((r) => r.student_count === 0),
    [d],
  );

  const chapters = useMemo(
    () =>
      [...(catalog.data?.chapters ?? [])].sort(
        (a, b) => a.order_index - b.order_index || a.id - b.id,
      ),
    [catalog.data],
  );

  if (summary.loading && !d) return <DashboardSkeleton />;

  if (showGuideWizard && isFreshCourse) {
    return (
      <div className="space-y-4">
        <CourseGuide
          courseId={courseId}
          classroomId={classroomId}
          revision={revision}
          openingTown={openingTown}
          onEnterTown={onEnterTown}
          onCreateClass={onCreateClass}
          onOpenStudents={onOpenStudents}
          onOpenReview={onOpenReview}
          pageHref={pageHref}
          onNavigate={onNavigate}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            {courseName ? `${courseName} · 课程概览` : "课程概览"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            总览本课程开课进度、章节备课状态与在教班级
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onNavigate("courseware")}
          >
            <BookOpen aria-hidden />
            进入备课与章节
          </Button>
          <Button size="sm" onClick={onCreateClass}>
            <Plus aria-hidden />
            创建班级
          </Button>
        </div>
      </div>

      <ErrorNotice message={summary.error || catalog.error} />

      {d && (
        <>
          {/* 7-step onboarding strip: auto-collapses when complete, expandable anytime */}
          {onboardingComplete && !showGuideWizard ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-2.5 text-sm shadow-2xs">
              <div className="flex items-center gap-2.5">
                <CheckCircle2
                  className="size-4 shrink-0 text-emerald-600"
                  aria-hidden
                />
                <span className="font-medium">开课 7 步设置已全部完成</span>
                <Badge variant="success">7 / 7</Badge>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setGuideExpandedOverride(true)}
              >
                <Compass aria-hidden />
                展开开课引导
                <ChevronDown aria-hidden />
              </Button>
            </div>
          ) : (
            <Card>
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-2">
                  <Compass className="size-4 text-primary" aria-hidden />
                  开课引导进度
                  <Badge variant={onboardingComplete ? "success" : "info"}>
                    {doneCount} / 7 步已完成
                  </Badge>
                </CardTitle>
                <CardDescription>
                  按步骤完成建班、备课、出题与章节开放；完成后将自动收起为单行提示
                </CardDescription>
                <CardAction>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setGuideExpandedOverride(!showGuideWizard)}
                  >
                    {showGuideWizard ? (
                      <>
                        <ChevronUp aria-hidden />
                        收起引导
                      </>
                    ) : (
                      <>
                        <ChevronDown aria-hidden />
                        展开引导
                      </>
                    )}
                  </Button>
                </CardAction>
                <div className="col-span-full pt-2">
                  <Progress value={Math.round((doneCount / 7) * 100)} />
                </div>
              </CardHeader>
              {showGuideWizard && (
                <CardContent className="pt-4">
                  <CourseGuide
                    courseId={courseId}
                    classroomId={classroomId}
                    revision={revision}
                    openingTown={openingTown}
                    onEnterTown={onEnterTown}
                    onCreateClass={onCreateClass}
                    onOpenStudents={onOpenStudents}
                    onOpenReview={onOpenReview}
                    pageHref={pageHref}
                    onNavigate={onNavigate}
                  />
                </CardContent>
              )}
            </Card>
          )}

          {/* New class reminder when course already has content but a class needs roster or release */}
          {d.chapter_count > 0 && emptyRosterRooms.length > 0 && (
            <Alert variant="warning">
              <AlertCircle />
              <AlertTitle>
                {emptyRosterRooms.length === 1
                  ? `新班级「${emptyRosterRooms[0].name}」尚未导入学生名单`
                  : `有 ${emptyRosterRooms.length} 个班级尚未导入学生名单`}
              </AlertTitle>
              <AlertDescription className="flex w-full flex-wrap items-center justify-between gap-2 pt-1">
                <span>
                  课程内容已就绪，只需为新班导入学生名单并安排章节开放即可开始教学。
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    onClick={() => onOpenStudents(emptyRosterRooms[0].id)}
                  >
                    <Users aria-hidden />
                    导入学生名单
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onOpenSchedule(emptyRosterRooms[0].id)}
                  >
                    <CalendarDays aria-hidden />
                    章节安排
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {/* 4 KPI Summary Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card
              size="sm"
              className="cursor-pointer transition-colors hover:bg-muted/30"
              onClick={() => onNavigate("classes")}
            >
              <CardHeader>
                <CardDescription className="flex items-center gap-1.5">
                  <School className="size-3.5" aria-hidden />
                  在教班级与学生
                </CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {d.classrooms.length} 班 · {d.student_count} 人
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                已开放 {d.open_chapter_count} 章
                {d.scheduled_chapter_count > 0
                  ? ` · 定时开放 ${d.scheduled_chapter_count} 章`
                  : ""}
              </CardContent>
            </Card>

            <Card
              size="sm"
              className="cursor-pointer transition-colors hover:bg-muted/30"
              onClick={() => onNavigate("courseware")}
            >
              <CardHeader>
                <CardDescription className="flex items-center gap-1.5">
                  <Layers className="size-3.5" aria-hidden />
                  章节与课件资料
                </CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {d.chapter_count} 章 · {d.ready_material_count} 份
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                已审讲稿 {d.narration_accepted_pages} 页 · 配音{" "}
                {d.audio_ready_pages} 页
                {d.narration_draft_pages > 0 && (
                  <Badge variant="warning" className="ml-1.5">
                    {d.narration_draft_pages} 页待审
                  </Badge>
                )}
              </CardContent>
            </Card>

            <Card
              size="sm"
              className="cursor-pointer transition-colors hover:bg-muted/30"
              onClick={() => onNavigate("assessments", { tab: "bank" })}
            >
              <CardHeader>
                <CardDescription className="flex items-center gap-1.5">
                  <FileQuestionMark className="size-3.5" aria-hidden />
                  课程题库与知识点
                </CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {d.ready_question_count} 题 · {d.knowledge_point_count} 知识点
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {d.draft_question_count > 0 ? (
                  <Badge variant="warning">
                    {d.draft_question_count} 道草稿待审
                  </Badge>
                ) : (
                  "全部题目草稿均已审核"
                )}
              </CardContent>
            </Card>

            <Card
              size="sm"
              className="cursor-pointer transition-colors hover:bg-muted/30"
              onClick={() => onNavigate("courseware")}
            >
              <CardHeader>
                <CardDescription className="flex items-center gap-1.5">
                  <Sparkles className="size-3.5" aria-hidden />
                  已发布学习任务
                </CardDescription>
                <CardTitle className="font-mono text-2xl tabular-nums">
                  {d.published_practice_count + d.published_assessment_count} 项
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                练习 {d.published_practice_count} 项 · 测验{" "}
                {d.published_assessment_count} 场 · 必读课件{" "}
                {d.required_reading_count} 份
              </CardContent>
            </Card>
          </div>

          {/* 2-Column Overview: Chapter Prep Progress + Active Classrooms */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="border-b">
                <CardTitle>章节备课进度</CardTitle>
                <CardDescription>
                  点击任意章节直接进入「备课与章节」工作台维护资料、任务与地图
                </CardDescription>
                <CardAction>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onNavigate("courseware")}
                  >
                    <ArrowRight aria-hidden />
                    全部章节
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="divide-y px-0">
                {chapters.length === 0 ? (
                  <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                    尚未创建章节，点击「进入备课与章节」开始上传课件并建章。
                  </div>
                ) : (
                  chapters.map((ch, idx) => (
                    <button
                      key={ch.id}
                      type="button"
                      className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm transition-colors hover:bg-muted/50"
                      onClick={() => onOpenChapter(ch.id)}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Badge
                          variant="secondary"
                          className="shrink-0 font-mono"
                        >
                          第 {idx + 1} 章
                        </Badge>
                        <span className="truncate font-medium">{ch.title}</span>
                      </div>
                      <ArrowRight
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </button>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="border-b">
                <CardTitle>在教班级</CardTitle>
                <CardDescription>
                  快速管理学生名单、章节安排或进入青松学镇体验
                </CardDescription>
                <CardAction>
                  <Button size="xs" variant="outline" onClick={onCreateClass}>
                    <Plus aria-hidden />
                    新建班级
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="divide-y px-0">
                {d.classrooms.length === 0 ? (
                  <div className="space-y-3 px-4 py-8 text-center">
                    <p className="text-sm text-muted-foreground">
                      还没有在教班级，可先完成备课或立即建班。
                    </p>
                    <Button size="sm" onClick={onCreateClass}>
                      <Plus aria-hidden />
                      创建第一个教学班
                    </Button>
                  </div>
                ) : (
                  d.classrooms.map((room) => (
                    <div
                      key={room.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{room.name}</span>
                          <Badge variant="secondary" className="tabular-nums">
                            {room.student_count} 人
                          </Badge>
                        </div>
                        {room.join_code && (
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <span>加入码：</span>
                            <code className="font-mono text-foreground">
                              {room.join_code}
                            </code>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`复制${room.name}的加入码`}
                              onClick={() => void copyCode(room.join_code)}
                            >
                              <Copy />
                            </Button>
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
                          onClick={() => onOpenAnalytics(room.id)}
                        >
                          <ChartNoAxesCombined aria-hidden />
                          学期统计
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={openingTown}
                          onClick={() => onEnterTown(room.id)}
                        >
                          {openingTown ? (
                            <LoaderCircle className="animate-spin" aria-hidden />
                          ) : (
                            <ExternalLink aria-hidden />
                          )}
                          体验小镇
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
