import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRate, type AssessmentAverage } from "../types";

const VISIBLE_LIMIT = 10;

function scoreBarColor(score: number | null): string {
  if (score === null) return "var(--muted-foreground)";
  if (score >= 80) return "var(--chart-4)";
  if (score >= 60) return "var(--chart-1)";
  return "var(--chart-5)";
}

function ScoreRow({ item }: { item: AssessmentAverage }) {
  const score = item.average_score ?? 0;
  const scorePct = Math.max(0, Math.min(100, score));
  const label = `${item.title}，平均分 ${item.average_score} 分，及格率 ${formatRate(item.pass_rate)}，参考 ${item.graded_students}/${item.expected_students} 人`;

  return (
    <div
      role="listitem"
      tabIndex={0}
      aria-label={label}
      className="grid grid-cols-1 items-center gap-2 rounded-md px-2 py-1.5 text-xs outline-none transition-colors hover:bg-muted/35 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]"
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
      </div>
    </div>
  );
}

export function ScoreBarRows({ averages }: { averages: AssessmentAverage[] }) {
  const [expanded, setExpanded] = useState(false);

  const graded = averages.filter(
    (a) => a.graded_students > 0 && a.average_score !== null,
  );
  const ungraded = averages.filter(
    (a) => !(a.graded_students > 0 && a.average_score !== null),
  );
  const awaiting = ungraded.filter((a) => a.tested_students > 0);
  const awaitingSubmissions = awaiting.reduce((sum, a) => sum + a.tested_students, 0);

  if (averages.length === 0) {
    return (
      <p className="py-1 text-sm text-muted-foreground">
        本课程暂未发布单元测验。
      </p>
    );
  }

  if (graded.length === 0) {
    return (
      <p className="py-1 text-sm text-muted-foreground tabular-nums">
        已发布 {averages.length} 场测验，暂无出分
        {awaitingSubmissions > 0 ? `（已交卷 ${awaitingSubmissions} 份待判定）` : ""}。
      </p>
    );
  }

  const head = graded.slice(0, VISIBLE_LIMIT);
  const tail = graded.slice(VISIBLE_LIMIT);
  const ungradedPreview = ungraded.slice(0, 10);
  const ungradedExtra = Math.max(0, ungraded.length - ungradedPreview.length);

  return (
    <div className="space-y-2">
      <div role="list" aria-label="各测验平均分对比" className="divide-y divide-border/50">
        {head.map((item) => (
          <ScoreRow key={item.activity_id} item={item} />
        ))}
      </div>

      {tail.length > 0 && (
        <Collapsible open={expanded} onOpenChange={setExpanded}>
          <CollapsibleContent className="motion-reduce:transition-none">
            <div role="list" aria-label="更多测验平均分" className="divide-y divide-border/50 border-t border-border/50">
              {tail.map((item) => (
                <ScoreRow key={item.activity_id} item={item} />
              ))}
            </div>
          </CollapsibleContent>
          <div className="pt-1">
            <CollapsibleTrigger
              render={
                <Button type="button" variant="ghost" size="xs" className="text-muted-foreground" />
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
              另有 {ungraded.length} 场测验暂无出分
              {awaiting.length > 0 ? `（其中 ${awaiting.length} 场已交卷待判定）` : ""}
            </TooltipTrigger>
            <TooltipContent className="max-w-sm">
              <ul className="space-y-0.5 text-xs">
                {ungradedPreview.map((item) => (
                  <li key={item.activity_id} className="truncate">
                    {item.title}
                    {item.tested_students > 0 ? `（已交 ${item.tested_students} 份）` : ""}
                  </li>
                ))}
                {ungradedExtra > 0 && (
                  <li className="text-muted-foreground">等 {ungraded.length} 场</li>
                )}
              </ul>
            </TooltipContent>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
