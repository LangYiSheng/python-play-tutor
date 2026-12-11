import { AlertTriangle, CheckCircle2, Info, Target, Users } from "lucide-react";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRate } from "../types";
import type { MistakeSourceFilter, MistakeSummary } from "./types";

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

export function MistakeKpis({
  summary,
  source,
}: {
  summary: MistakeSummary;
  source: MistakeSourceFilter;
}) {
  const rates = summary.rates;
  const students = summary.students ?? summary.affected_students;
  const pairs = rates?.pairs ?? summary.total_attempts;
  const questionCount = summary.question_count ?? summary.wrong_question_count;
  const firstWrongPairs = rates?.first_wrong_pairs ?? 0;
  const unresolvedStudents = summary.unresolved_students ?? summary.affected_students;
  const unresolvedPairs = rates?.unresolved_pairs ?? 0;
  const isAssessmentOnly = source === "assessment";

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
            作答覆盖
          </CardDescription>
          <CardAction>
            <KpiInfo
              label="作答覆盖口径"
              content="同一学生同一题无论提交几次都只计 1 人次（已排除体验学生）。"
            />
          </CardAction>
          <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            {students} 人
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          {pairs} 人次作答 · 涉及 {questionCount} 题
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <Target className="size-3.5 text-(--chart-1)" aria-hidden="true" />
            首次通过率
          </CardDescription>
          <CardAction>
            <KpiInfo
              label="首次通过率口径"
              content="学生第一次正式作答即通过的比例，按每人每题去重计算。"
            />
          </CardAction>
          <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            {formatRate(rates?.first_pass_rate)}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          首错 {firstWrongPairs} 人次
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <CheckCircle2 className="size-3.5 text-(--chart-4)" aria-hidden="true" />
            最终掌握率
          </CardDescription>
          <CardAction>
            <KpiInfo
              label="最终掌握率口径"
              content="以最近一次正式作答为准；订正率只统计可以重做的随堂与练习。"
            />
          </CardAction>
          <CardTitle className="font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl">
            {formatRate(rates?.final_mastery_rate)}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          {isAssessmentOnly ? (
            <span>错后订正率 — · 测验为一次交卷，首次即最终</span>
          ) : rates && rates.correctable_first_wrong_pairs > 0 ? (
            <span>
              错后订正率 {formatRate(rates.correction_rate)}（{rates.corrected_pairs}/
              {rates.correctable_first_wrong_pairs}）
            </span>
          ) : (
            <span>错后订正率 —</span>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardDescription className="flex items-center gap-1.5">
            <AlertTriangle className="size-3.5 text-destructive" aria-hidden="true" />
            仍未掌握
          </CardDescription>
          <CardAction>
            <KpiInfo
              label="仍未掌握口径"
              content="最近一次正式作答仍未通过的学生数；原始错答含重复提交次数。"
            />
          </CardAction>
          <CardTitle
            className={`font-sans text-2xl leading-tight font-semibold tracking-tight tabular-nums group-data-[size=sm]/card:text-2xl ${
              unresolvedStudents > 0 ? "text-destructive" : ""
            }`}
          >
            {unresolvedStudents} 人
          </CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground tabular-nums">
          {unresolvedPairs} 人次未订正 · 原始错答 {summary.total_wrong_attempts} 次
        </CardContent>
      </Card>
    </div>
  );
}
