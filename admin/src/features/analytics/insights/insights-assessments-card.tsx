import { useState } from "react";
import { ArrowUpRight, BarChart3, ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { cn } from "cn";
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRate, type AssessmentAverage, type ChapterFunnel } from "../types";
import type { AnalyticsTarget } from "../insights-page";

function isAssessmentOpened(
  item: AssessmentAverage,
  chaptersById: Map<number, ChapterFunnel>,
): boolean {
  const ch = chaptersById.get(item.chapter_id);
  if (ch) return ch.open_classrooms > 0 || item.expected_students > 0;
  return item.expected_students > 0;
}

const VISIBLE_LIMIT = 10;

function scoreBarColor(score: number | null): string {
  if (score === null) return "var(--muted-foreground)";
  if (score >= 80) return "var(--chart-4)";
  if (score >= 60) return "var(--chart-1)";
  return "var(--chart-5)";
}

function AssessmentScoreRow({
  item,
  clickable,
  onSelect,
}: {
  item: AssessmentAverage;
  clickable: boolean;
  onSelect?: () => void;
}) {
  const score = item.average_score ?? 0;
  const scorePct = Math.max(0, Math.min(100, score));
  const label = `${item.title}，平均分 ${item.average_score} 分，及格率 ${formatRate(item.pass_rate)}，参考 ${item.graded_students}/${item.expected_students} 人`;

  return (
    <div
      role={clickable ? "button" : "listitem"}
      tabIndex={0}
      aria-label={label}
      onClick={clickable ? onSelect : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect?.();
              }
            }
          : undefined
      }
      className={cn(
        "grid grid-cols-1 items-center gap-2 rounded-md px-2 py-1.5 text-xs outline-none transition-colors hover:bg-muted/35 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]",
        clickable && "cursor-pointer",
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Tooltip>
          <TooltipTrigger
            render={
              <span className="min-w-0 truncate text-sm font-medium text-foreground">
                {item.title}
              </span>
            }
          />
          <TooltipContent className="max-w-sm">
            <p className="font-medium">{item.title}</p>
            <p className="mt-0.5 text-muted-foreground">{item.chapter_title}</p>
          </TooltipContent>
        </Tooltip>
        <Badge
          variant="secondary"
          className="hidden max-w-36 shrink-0 text-[11px] font-normal md:inline-flex"
          title={item.chapter_title}
        >
          <span className="truncate">{item.chapter_title}</span>
        </Badge>
      </div>

      <Tooltip>
        <TooltipTrigger
          render={
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-muted" />
          }
        >
          <div
            className="h-full rounded-full transition-all duration-300 motion-reduce:transition-none"
            style={{
              width: `${scorePct}%`,
              backgroundColor: scoreBarColor(item.average_score),
            }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-0 bottom-0 w-px bg-foreground/35"
            style={{ left: "60%" }}
          />
        </TooltipTrigger>
        <TooltipContent>
          <p className="font-medium">{item.title}</p>
          <p className="mt-0.5 text-muted-foreground">
            已出分 {item.graded_students} 人 · 均分 {item.average_score} 分 · 及格{" "}
            {item.pass_count} 人（{formatRate(item.pass_rate)}）
          </p>
        </TooltipContent>
      </Tooltip>

      <div className="flex shrink-0 items-center justify-end gap-2.5 font-mono tabular-nums">
        <span className="w-14 text-right text-sm font-semibold text-foreground">
          {item.average_score} 分
        </span>
        <span className="w-16 text-right text-muted-foreground">
          及格 {formatRate(item.pass_rate)}
        </span>
        <span className="w-16 text-right text-muted-foreground">
          {item.graded_students}/{item.expected_students} 人
        </span>
        {clickable && (
          <ChevronRight
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );
}

export function InsightsAssessmentsCard({
  averages,
  chapters = [],
  canNavigate,
  defaultRoomId,
  onGo,
  onOpenAssessment,
}: {
  averages: AssessmentAverage[];
  chapters?: ChapterFunnel[];
  canNavigate: boolean;
  defaultRoomId: number | null;
  onGo: (target: AnalyticsTarget, roomId?: number | null) => void;
  onOpenAssessment?: (activityId: string, roomId?: number | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const chaptersById = new Map(chapters.map((ch) => [ch.id, ch]));
  const openedAverages = averages.filter((a) => isAssessmentOpened(a, chaptersById));
  const unopenedAverages = averages.filter((a) => !isAssessmentOpened(a, chaptersById));
  const graded = averages.filter(
    (a) => a.graded_students > 0 && a.average_score !== null,
  );
  const ungraded = averages.filter(
    (a) => !(a.graded_students > 0 && a.average_score !== null),
  );
  const ungradedOpened = ungraded.filter((a) => isAssessmentOpened(a, chaptersById));
  const ungradedUnopened = ungraded.filter((a) => !isAssessmentOpened(a, chaptersById));
  const awaiting = ungradedOpened.filter((a) => a.tested_students > 0);
  const awaitingSubmissions = awaiting.reduce((sum, a) => sum + a.tested_students, 0);
  const head = graded.slice(0, VISIBLE_LIMIT);
  const tail = graded.slice(VISIBLE_LIMIT);
  const ungradedPreview = ungraded.slice(0, 10);
  const ungradedExtra = Math.max(0, ungraded.length - ungradedPreview.length);

  function openRow(activityId: string) {
    if (onOpenAssessment) {
      onOpenAssessment(activityId, defaultRoomId);
    } else {
      onGo("grades", defaultRoomId);
    }
  }

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex flex-wrap items-center gap-2">
          <BarChart3 className="size-4 text-(--chart-1)" aria-hidden="true" />
          <span>各测验平均分对比</span>
          {averages.length > 0 && unopenedAverages.length > 0 && (
            <Badge variant="outline" className="text-xs font-normal tabular-nums">
              已开放 {openedAverages.length} / 已发布 {averages.length} 场
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          已出分测验的平均分、及格率与参考人数，按课程顺序排列
          {canNavigate ? "（点击测验行直达学生成绩）。" : "。"}
        </CardDescription>
        {canNavigate && (
          <CardAction>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onGo("grades", defaultRoomId)}
            >
              查看学生成绩
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="pt-2">
        {averages.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground">
            本课程暂未发布单元测验。
          </p>
        ) : graded.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground tabular-nums">
            {unopenedAverages.length === 0
              ? `已发布 ${averages.length} 场测验，暂无出分${awaitingSubmissions > 0 ? `（已交卷 ${awaitingSubmissions} 份待判定）` : ""}。`
              : openedAverages.length === 0
                ? `已发布 ${averages.length} 场测验，均尚未对当前统计范围开放。`
                : `已开放 ${openedAverages.length} 场测验暂无出分${awaitingSubmissions > 0 ? `（已交卷 ${awaitingSubmissions} 份待判定）` : ""}；另 ${unopenedAverages.length} 场已发布测验所属章节尚未开放。`}
          </p>
        ) : (
          <div className="space-y-2">
            <div role="list" aria-label="各测验平均分对比" className="divide-y divide-border/50">
              {head.map((item) => (
                <AssessmentScoreRow
                  key={item.activity_id}
                  item={item}
                  clickable={canNavigate}
                  onSelect={() => openRow(item.activity_id)}
                />
              ))}
            </div>

            {tail.length > 0 && (
              <Collapsible open={expanded} onOpenChange={setExpanded}>
                <CollapsibleContent className="motion-reduce:transition-none">
                  <div
                    role="list"
                    aria-label="更多测验平均分"
                    className="divide-y divide-border/50 border-t border-border/50"
                  >
                    {tail.map((item) => (
                      <AssessmentScoreRow
                        key={item.activity_id}
                        item={item}
                        clickable={canNavigate}
                        onSelect={() => openRow(item.activity_id)}
                      />
                    ))}
                  </div>
                </CollapsibleContent>
                <div className="pt-1">
                  <CollapsibleTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="text-muted-foreground"
                      />
                    }
                  >
                    {expanded ? (
                      <>
                        <ChevronUp data-icon="inline-start" />
                        收起
                      </>
                    ) : (
                      <>
                        <ChevronDown data-icon="inline-start" />
                        显示全部 {graded.length} 场测验
                      </>
                    )}
                  </CollapsibleTrigger>
                </div>
              </Collapsible>
            )}

            {ungraded.length > 0 && (
              <div className="pt-0.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        className="text-left text-xs text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    }
                  >
                    {ungradedUnopened.length === 0
                      ? `另有 ${ungraded.length} 场测验暂无出分${awaiting.length > 0 ? `（其中 ${awaiting.length} 场已交卷待判定）` : ""}`
                      : ungradedOpened.length === 0
                        ? `另有 ${ungradedUnopened.length} 场已发布测验所属章节尚未开放`
                        : `另有 ${ungradedOpened.length} 场已开放测验暂无出分${awaiting.length > 0 ? `（其中 ${awaiting.length} 场已交卷待判定）` : ""}，${ungradedUnopened.length} 场已发布测验尚未开放`}
                  </TooltipTrigger>
                  <TooltipContent className="max-w-sm">
                    <ul className="space-y-0.5 text-xs">
                      {ungradedPreview.map((item) => {
                        const opened = isAssessmentOpened(item, chaptersById);
                        return (
                          <li key={item.activity_id} className="truncate">
                            {item.title}
                            {!opened
                              ? "（未开放）"
                              : item.tested_students > 0
                                ? `（已交 ${item.tested_students} 份）`
                                : ""}
                          </li>
                        );
                      })}
                      {ungradedExtra > 0 && (
                        <li className="text-muted-foreground">等 {ungraded.length} 场</li>
                      )}
                    </ul>
                  </TooltipContent>
                </Tooltip>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
