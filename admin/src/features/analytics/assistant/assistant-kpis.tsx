import { Bot, Info, MessageSquareText, MessagesSquare, Users } from "lucide-react";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SegmentedProgress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pct } from "../types";
import type { AssistantStatsSummary } from "./types";

function KpiInfo({ label, content }: { label: string; content: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          />
        }
      >
        <Info className="size-3.5" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{content}</TooltipContent>
    </Tooltip>
  );
}

export function AssistantKpis({ summary }: { summary: AssistantStatsSummary }) {
  const pureReading = Math.max(
    0,
    summary.learning_questions - summary.inline_exercise_questions,
  );
  const avgPerStudent =
    summary.asking_students > 0
      ? (summary.total_questions / summary.asking_students).toFixed(1)
      : "0.0";
  const avgPerSession =
    summary.total_sessions > 0
      ? (summary.total_questions / summary.total_sessions).toFixed(1)
      : "0.0";
  const roster = summary.roster_students ?? 0;
  const recent7d = summary.recent_7d_questions ?? 0;
  const hasEnrolledAsking = typeof summary.enrolled_asking_students === "number";
  const enrolledAsking = hasEnrolledAsking ? summary.enrolled_asking_students! : null;
  const withdrawnAsking =
    enrolledAsking !== null ? Math.max(0, summary.asking_students - enrolledAsking) : 0;
  const coverage = enrolledAsking !== null ? pct(enrolledAsking, roster) : null;

  return (
    <div data-slot="assistant-kpis" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <MessageSquareText className="size-3.5 text-muted-foreground" aria-hidden="true" />
            累计提问
          </CardDescription>
          <CardAction>
            <KpiInfo
              label="累计提问统计口径"
              content="统计当前班级范围与场景下学生主动向 AI 助教发送的提问总数。"
            />
          </CardAction>
          <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            {summary.total_questions} 条
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          人均 {avgPerStudent} 条 · 近 7 天 {recent7d} 条
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
            提问学生
          </CardDescription>
          <CardAction>
            <KpiInfo
              label="提问学生统计口径"
              content="主数值统计当前范围内至少向助教发送过 1 次提问的学生总人数（含已退班历史记录）；覆盖率按当前在籍学生人数计算。"
            />
          </CardAction>
          <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            {summary.asking_students} 人
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          {!hasEnrolledAsking
            ? "在籍覆盖率暂不可用"
            : roster > 0
              ? `占在籍 ${roster} 人的 ${coverage}%${withdrawnAsking > 0 ? `（含 ${withdrawnAsking} 名已退班）` : ""}`
              : withdrawnAsking > 0
                ? `当前范围暂无在籍学生（含 ${withdrawnAsking} 名已退班）`
                : "当前范围暂无在籍学生"}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <MessagesSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
            有效会话
          </CardDescription>
          <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            {summary.total_sessions} 次
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          {summary.total_sessions > 0
            ? `平均每次会话 ${avgPerSession} 条`
            : "暂无有效会话"}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <Bot className="size-3.5 text-muted-foreground" aria-hidden="true" />
            场景构成
          </CardDescription>
          <CardTitle className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            <span className="inline-flex items-baseline gap-1">
              <span>{pureReading}</span>
              <span className="text-xs font-normal tracking-normal text-muted-foreground">阅读</span>
            </span>
            <span className="inline-flex items-baseline gap-1">
              <span>{summary.inline_exercise_questions}</span>
              <span className="text-xs font-normal tracking-normal text-muted-foreground">随堂</span>
            </span>
            <span className="inline-flex items-baseline gap-1">
              <span>{summary.practice_questions}</span>
              <span className="text-xs font-normal tracking-normal text-muted-foreground">练习</span>
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <SegmentedProgress
            total={Math.max(1, summary.total_questions)}
            aria-label="提问场景构成"
            segments={[
              {
                key: "reading",
                label: "课件阅读",
                value: pureReading,
                colorClassName: "bg-(--chart-1)",
              },
              {
                key: "inline",
                label: "随堂练习",
                value: summary.inline_exercise_questions,
                colorClassName: "bg-(--chart-2)",
              },
              {
                key: "practice",
                label: "练习辅导",
                value: summary.practice_questions,
                colorClassName: "bg-(--chart-3)",
              },
            ]}
          />
          <div
            data-slot="scene-breakdown-legend"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground"
          >
            <span className="inline-flex items-center gap-1">
              <span className="size-2 shrink-0 rounded-full bg-(--chart-1)" aria-hidden="true" />
              <span>课件阅读</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2 shrink-0 rounded-full bg-(--chart-2)" aria-hidden="true" />
              <span>随堂练习</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-2 shrink-0 rounded-full bg-(--chart-3)" aria-hidden="true" />
              <span>练习辅导</span>
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
