import {
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Info,
  Users,
} from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress, SegmentedProgress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pct, type AssessmentAverage, type ChapterFunnel, type InsightsOverview } from "../types";
import type { AnalyticsTarget } from "../insights-page";

function isAssessmentOpenedInScope(
  item: AssessmentAverage,
  chaptersById: Map<number, ChapterFunnel>,
): boolean {
  const ch = chaptersById.get(item.chapter_id);
  if (ch) return ch.open_classrooms > 0 || item.expected_students > 0;
  return item.expected_students > 0;
}

export function InsightsKpis({
  data,
  isSingleRoom,
  canNavigate,
  defaultRoomId,
  embedded = false,
  onGo,
}: {
  data: InsightsOverview;
  isSingleRoom: boolean;
  canNavigate: boolean;
  defaultRoomId: number | null;
  embedded?: boolean;
  onGo: (target: AnalyticsTarget, roomId?: number | null) => void;
}) {
  const totals = data.totals ?? {};
  const usage = data.usage ?? {};
  const assistant = data.assistant ?? {
    learning: { sessions: 0, messages: 0 },
    practice: { sessions: 0, messages: 0 },
  };
  const totalStudents = totals.students ?? 0;
  const activeStudents = data.active_students ?? 0;
  const coveragePct = pct(activeStudents, totalStudents);

  const reqCompleted = data.completion?.required_completed ?? 0;
  const reqTotal = data.completion?.required_total ?? 0;
  const reqPct = pct(reqCompleted, reqTotal);
  const byStage = data.completion?.by_stage ?? {};
  const chapters = data.chapters ?? [];
  const chaptersById = new Map(chapters.map((ch) => [ch.id, ch]));
  const openChapterCount = chapters.filter((ch) => ch.open_classrooms > 0).length;

  const exam = data.assessment_summary;
  const examSubmitted = exam?.submitted ?? 0;
  const examExpected = exam?.expected ?? 0;
  const examSubmitPct = pct(examSubmitted, examExpected);
  const examPassPct = exam && exam.graded > 0 ? pct(exam.pass_count, exam.graded) : null;
  const assessmentAverages = data.assessment_averages ?? [];
  const publishedExamCount = assessmentAverages.length;
  const openedExamCount = assessmentAverages.filter((a) =>
    isAssessmentOpenedInScope(a, chaptersById),
  ).length;
  const unopenedExamCount = Math.max(0, publishedExamCount - openedExamCount);

  const learningSessions = assistant.learning?.sessions ?? 0;
  const practiceSessions = assistant.practice?.sessions ?? 0;
  const totalSessions = learningSessions + practiceSessions;
  const learningMessages = assistant.learning?.messages ?? 0;
  const practiceMessages = assistant.practice?.messages ?? 0;
  const totalMessages = learningMessages + practiceMessages;
  const hasQuestionCounts = data.assistant_questions != null;
  const learningQuestions = data.assistant_questions?.learning ?? learningMessages;
  const practiceQuestions = data.assistant_questions?.practice ?? practiceMessages;
  const totalQuestions =
    data.assistant_questions?.total ?? learningQuestions + practiceQuestions;

  const interactiveCardClass = canNavigate
    ? "cursor-pointer transition-colors hover:bg-muted/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    : "";

  function cardNavProps(target: AnalyticsTarget, roomId: number | null | undefined, label: string) {
    if (!canNavigate) return {};
    return {
      role: "button" as const,
      tabIndex: 0,
      "aria-label": label,
      onClick: () => onGo(target, roomId),
      onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onGo(target, roomId);
        }
      },
    };
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Card
        size="sm"
        className={cn("flex flex-col", interactiveCardClass)}
        {...cardNavProps("details", defaultRoomId, "查看活跃学生任务点明细")}
      >
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5 whitespace-nowrap">
            <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            活跃学生覆盖率
          </CardDescription>
          <CardAction>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label="参与人次统计口径"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  />
                }
              >
                <Info className="size-3.5" aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>
                统计范围内正式学生中已产生阅读、练习、随堂练习或测验记录的人数占比；下方人次按同一学生在本班参与同一活动计一次。
              </TooltipContent>
            </Tooltip>
          </CardAction>
          <CardTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            <span>{totalStudents > 0 ? `${coveragePct}%` : "—"}</span>
            <span className="text-xs font-normal tracking-normal text-muted-foreground">
              {embedded ? (
                <>
                  <span>{activeStudents}</span> / <span>{totalStudents}</span> 人已学习
                </>
              ) : (
                `${activeStudents} / ${totalStudents} 人已学习`
              )}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex-1 space-y-2.5">
          <Progress
            value={coveragePct}
            indicatorClassName="bg-slate-500/85 dark:bg-slate-400/85"
            aria-label="活跃学生覆盖率"
          />
          <div className="grid grid-cols-3 gap-2 pt-0.5 text-xs">
            <div className="rounded-md bg-muted/50 px-2 py-1">
              <span className="text-muted-foreground">学习 </span>
              <span className="font-mono font-medium tabular-nums">{usage.learning ?? 0}</span>
            </div>
            <div className="rounded-md bg-muted/50 px-2 py-1">
              <span className="text-muted-foreground">练习 </span>
              <span className="font-mono font-medium tabular-nums">{usage.practice ?? 0}</span>
            </div>
            <div className="rounded-md bg-muted/50 px-2 py-1">
              <span className="text-muted-foreground">测验 </span>
              <span className="font-mono font-medium tabular-nums">{usage.assessment ?? 0}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card
        size="sm"
        className={cn("flex flex-col", interactiveCardClass)}
        {...cardNavProps("details", defaultRoomId, "查看开放必做任务点明细")}
      >
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5 whitespace-nowrap">
            <CheckCircle2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            开放必做完成率
          </CardDescription>
          <CardAction>
            <Badge
              variant="outline"
              className="h-5 px-1.5 text-[11px] font-normal whitespace-nowrap tabular-nums"
            >
              {isSingleRoom
                ? `已开放 ${openChapterCount}/${chapters.length} 章`
                : data.completion?.open_classroom_count
                  ? `${data.completion.open_classroom_count} 班已开课`
                  : "待开放章节"}
            </Badge>
          </CardAction>
          <CardTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            <span>{reqTotal > 0 ? `${reqPct}%` : "—"}</span>
            <span className="text-xs font-normal tracking-normal text-muted-foreground">
              {reqTotal > 0 ? `${reqCompleted} / ${reqTotal} 人次` : "暂无开放必做项"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex-1 space-y-2.5">
          <Progress
            value={reqPct}
            indicatorClassName="bg-teal-600/80 dark:bg-teal-400/80"
            aria-label="开放必做完成率"
          />
          <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>
              必读{" "}
              <strong className="font-mono font-medium text-foreground">
                {byStage.reading?.total ? `${pct(byStage.reading.completed, byStage.reading.total)}%` : "—"}
              </strong>
            </span>
            <span>
              客观{" "}
              <strong className="font-mono font-medium text-foreground">
                {byStage.objective?.total ? `${pct(byStage.objective.completed, byStage.objective.total)}%` : "—"}
              </strong>
            </span>
            <span>
              编程{" "}
              <strong className="font-mono font-medium text-foreground">
                {byStage.programming?.total ? `${pct(byStage.programming.completed, byStage.programming.total)}%` : "—"}
              </strong>
            </span>
            <span>
              测验{" "}
              <strong className="font-mono font-medium text-foreground">
                {byStage.assessment?.total ? `${pct(byStage.assessment.completed, byStage.assessment.total)}%` : "—"}
              </strong>
            </span>
          </div>
        </CardContent>
      </Card>

      <Card
        size="sm"
        className={cn("flex flex-col", interactiveCardClass)}
        {...cardNavProps("grades", defaultRoomId, "查看学生成绩详情")}
      >
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5 whitespace-nowrap">
            <ClipboardCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            章节测验表现
          </CardDescription>
          <CardAction>
            {exam && exam.attention > 0 ? (
              <Badge variant="destructive" className="h-5 px-1.5 text-[11px] whitespace-nowrap">
                评测异常 {exam.attention}
              </Badge>
            ) : exam && (exam.reopened ?? 0) > 0 ? (
              <Badge
                variant="outline"
                className="h-5 border-amber-400/70 bg-amber-50/70 px-1.5 text-[11px] whitespace-nowrap text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
              >
                待补答 {exam.reopened}
              </Badge>
            ) : exam && exam.grading > 0 ? (
              <Badge variant="secondary" className="h-5 px-1.5 text-[11px] whitespace-nowrap">
                待判定 {exam.grading}
              </Badge>
            ) : examPassPct !== null ? (
              <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal whitespace-nowrap tabular-nums">
                及格率 {examPassPct}%
              </Badge>
            ) : null}
          </CardAction>
          <CardTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            <span>{exam?.average_score != null ? `${exam.average_score} 分` : "—"}</span>
            <span className="text-xs font-normal tracking-normal text-muted-foreground">已出分均分</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex-1 space-y-2">
          <Progress
            value={examSubmitPct}
            indicatorClassName="bg-amber-500/80 dark:bg-amber-400/80"
            aria-label="测验交卷率"
          />
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{unopenedExamCount > 0 ? "已开放交卷" : "交卷进度"}</span>
            <span className="font-mono text-foreground tabular-nums">
              {examExpected > 0
                ? `${examSubmitted} / ${examExpected} 份（${examSubmitPct}%）`
                : "尚无已开放测验"}
            </span>
          </div>
          {publishedExamCount > 0 && unopenedExamCount > 0 && (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              已开放 {openedExamCount} / 已发布 {publishedExamCount} 场测验
            </p>
          )}
        </CardContent>
      </Card>

      <Card
        size="sm"
        className={cn("flex flex-col", interactiveCardClass)}
        {...cardNavProps("assistant-stats", undefined, "查看 AI 助教活跃度详情")}
      >
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5 whitespace-nowrap">
            <Bot className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            AI 助教答疑活跃度
          </CardDescription>
          <CardAction>
            <Badge
              variant="outline"
              className="h-5 px-1.5 text-[11px] font-normal whitespace-nowrap tabular-nums"
            >
              {data.assistant_students ?? 0} 人提问
            </Badge>
          </CardAction>
          <CardTitle className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            <span>{hasQuestionCounts ? totalQuestions : totalMessages}</span>
            <span className="text-xs font-normal tracking-normal text-muted-foreground">
              {hasQuestionCounts
                ? `条学生提问 · ${totalSessions} 次会话`
                : `条对话消息 · ${totalSessions} 次会话`}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex-1 space-y-2">
          <SegmentedProgress
            total={Math.max(1, hasQuestionCounts ? totalQuestions : totalMessages)}
            aria-label={hasQuestionCounts ? "学生提问场景占比" : "助教消息场景占比"}
            segments={[
              {
                key: "learning",
                label: "学习答疑",
                value: learningQuestions,
                colorClassName: "bg-indigo-500/80 dark:bg-indigo-400/80",
              },
              {
                key: "practice",
                label: "练习辅导",
                value: practiceQuestions,
                colorClassName: "bg-teal-600/80 dark:bg-teal-400/80",
              },
            ]}
          />
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2 shrink-0 rounded-full bg-indigo-500/80 dark:bg-indigo-400/80"
                aria-hidden="true"
              />
              <span>
                学习答疑 <strong className="font-mono font-medium text-foreground">{learningQuestions}</strong>（{learningSessions} 会话）
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2 shrink-0 rounded-full bg-teal-600/80 dark:bg-teal-400/80"
                aria-hidden="true"
              />
              <span>
                练习辅导 <strong className="font-mono font-medium text-foreground">{practiceQuestions}</strong>（{practiceSessions} 会话）
              </span>
            </span>
          </div>
          {hasQuestionCounts && (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              含助教回复共 {totalMessages} 条消息
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
