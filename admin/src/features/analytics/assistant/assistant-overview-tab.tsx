import { ArrowRight, BookOpen, FileQuestionMark, TrendingUp } from "lucide-react";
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
import { ChartLegend, type ChartConfig } from "@/components/ui/chart";
import { RankedBars } from "../charts/ranked-bars";
import { StackedDayBars } from "../charts/stacked-day-bars";
import { formatChapterLabel } from "../types";
import type {
  AssistantPageHotspot,
  AssistantQuestionHotspot,
  ChapterAskSummary,
  TrendRange,
  TrendSeries,
} from "./types";

const trendLegendConfig: ChartConfig = {
  learning: { label: "课件阅读", color: "var(--chart-1)" },
  inline: { label: "随堂练习", color: "var(--chart-2)" },
  practice: { label: "练习辅导", color: "var(--chart-3)" },
};

export function AssistantOverviewTab({
  trend,
  trendRange,
  chapters,
  pageHotspots,
  questionHotspots,
  onTrendRangeChange,
  onSelectDateBucket,
  onSelectChapter,
  onDrillPage,
  onDrillQuestion,
  onOpenPagesTab,
  onOpenQuestionsTab,
}: {
  trend: TrendSeries | undefined;
  trendRange: TrendRange;
  chapters: ChapterAskSummary[];
  pageHotspots: AssistantPageHotspot[];
  questionHotspots: AssistantQuestionHotspot[];
  onTrendRangeChange: (next: TrendRange) => void;
  onSelectDateBucket: (dateFrom: string, dateTo: string) => void;
  onSelectChapter: (chapterId: number) => void;
  onDrillPage: (spot: AssistantPageHotspot) => void;
  onDrillQuestion: (spot: AssistantQuestionHotspot) => void;
  onOpenPagesTab: () => void;
  onOpenQuestionsTab: () => void;
}) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="size-4 text-(--chart-1)" aria-hidden="true" />
            提问趋势
          </CardTitle>
          <CardDescription>
            按自然日（跨度超过 90 天按周）统计各场景提问量，点击柱条查看当日提问原文。
          </CardDescription>
          <CardAction>
            <SelectField
              aria-label="趋势时间范围"
              className="h-8 text-xs"
              value={trendRange}
              onValueChange={(v) => onTrendRangeChange(v as TrendRange)}
            >
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
              <option value="all">全部</option>
            </SelectField>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-2.5 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ChartLegend config={trendLegendConfig} />
            <span className="text-[11px] text-muted-foreground">单位：条提问</span>
          </div>
          <StackedDayBars
            items={trend?.items ?? []}
            granularity={trend?.granularity ?? "day"}
            onSelectBucket={onSelectDateBucket}
          />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader className="border-b">
            <CardTitle>章节分布</CardTitle>
            <CardDescription>
              按课程顺序统计各章提问量与提问学生数，点击章节直接查看对应课件页码热点。
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-3">
            <RankedBars
              ariaLabel="各章节助教提问分布"
              emptyText="暂无按章节归属的提问记录。"
              items={chapters.map((ch) => ({
                key: String(ch.chapter_id),
                label: formatChapterLabel(ch.chapter_title, ch.chapter_order),
                value: ch.question_count,
                valueLabel: `${ch.question_count} 条`,
                meta: `${ch.student_count} 人`,
                color: "var(--chart-1)",
                onClick: () => onSelectChapter(ch.chapter_id),
              }))}
            />
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader className="border-b">
            <CardTitle>热点速览</CardTitle>
            <CardDescription>
              点击单项直接下钻查看提问原文，或进入对应页签检索全部长尾。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <BookOpen className="size-3.5 text-(--chart-1)" aria-hidden="true" />
                  高频课件页 Top 5
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={onOpenPagesTab}>
                  查看全部
                  <ArrowRight data-icon="inline-end" aria-hidden="true" />
                </Button>
              </div>
              {pageHotspots.length === 0 ? (
                <p className="py-2 text-muted-foreground">暂无课件页码提问</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {pageHotspots.map((spot) => (
                    <li key={`${spot.material_id}:${spot.page_no}`}>
                      <button
                        type="button"
                        onClick={() => onDrillPage(spot)}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-muted/40"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-foreground">
                            {spot.material_title || `课件 #${spot.material_id}`}
                          </span>
                          <Badge variant="secondary" className="shrink-0 font-mono text-[11px]">
                            第 {spot.page_no} 页
                          </Badge>
                        </div>
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                          {spot.question_count} 次 · {spot.student_count} 人
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <FileQuestionMark className="size-3.5 text-(--chart-3)" aria-hidden="true" />
                  高频练习题 Top 5
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={onOpenQuestionsTab}>
                  查看全部
                  <ArrowRight data-icon="inline-end" aria-hidden="true" />
                </Button>
              </div>
              {questionHotspots.length === 0 ? (
                <p className="py-2 text-muted-foreground">暂无题目提问记录</p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {questionHotspots.map((spot) => (
                    <li key={`${spot.question_id}-${spot.source}`}>
                      <button
                        type="button"
                        onClick={() => onDrillQuestion(spot)}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-muted/40"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-foreground">
                            {spot.question_title || spot.question_id}
                          </span>
                          <Badge variant="outline" className="shrink-0 text-[10px]">
                            {spot.source === "inline" ? "随堂" : "练习"}
                          </Badge>
                        </div>
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                          {spot.question_count} 次 · {spot.student_count} 人
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
