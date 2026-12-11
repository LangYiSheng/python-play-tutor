import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  UserRoundX,
} from "lucide-react";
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
import type {
  AttentionReason,
  AttentionStudentItem,
  AttentionStudentsSummary,
} from "../types";

export interface AttentionDrillTarget {
  classroomId?: number | null;
  studentScope?: "all" | "lagging" | "below_threshold";
  query?: string;
}

function reasonBadge(item: AttentionStudentItem) {
  if (item.reason === "not_started") {
    return (
      <Badge
        variant="outline"
        className="border-destructive/35 bg-destructive/5 text-destructive"
      >
        未开始
      </Badge>
    );
  }
  if (item.reason === "below_threshold") {
    return (
      <Badge
        variant="outline"
        className="border-amber-400/70 bg-amber-50/70 text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
      >
        未达门槛
        {item.below_threshold_chapters > 0
          ? `（${item.below_threshold_chapters} 章）`
          : ""}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="text-muted-foreground">
      进度落后
    </Badge>
  );
}

function scopeForReason(reason: AttentionReason): "lagging" | "below_threshold" {
  return reason === "below_threshold" ? "below_threshold" : "lagging";
}

export function InsightsAttentionCard({
  attention,
  totalClassrooms,
  totalStudents,
  openChapterCount,
  showClassroomName,
  canNavigate,
  defaultRoomId,
  onOpenMatrix,
}: {
  attention?: AttentionStudentsSummary;
  totalClassrooms: number;
  totalStudents: number;
  openChapterCount: number;
  showClassroomName: boolean;
  canNavigate: boolean;
  defaultRoomId: number | null;
  onOpenMatrix: (target: AttentionDrillTarget) => void;
}) {
  const summary: AttentionStudentsSummary = attention ?? {
    total: 0,
    not_started: 0,
    below_threshold: 0,
    lagging: 0,
    items: [],
  };
  const items = summary.items.slice(0, 5);
  const hasRoster = totalClassrooms > 0 && totalStudents > 0;
  const hasOpenChapters = openChapterCount > 0;
  const hasAttention = summary.total > 0 && items.length > 0;

  const defaultDrillScope: "all" | "lagging" | "below_threshold" =
    summary.not_started > 0 || summary.lagging > 0
      ? "lagging"
      : summary.below_threshold > 0
        ? "below_threshold"
        : "all";

  const breakdownParts = [
    summary.not_started > 0 ? `未开始 ${summary.not_started} 人` : null,
    summary.below_threshold > 0 ? `未达开放章门槛 ${summary.below_threshold} 人` : null,
    summary.lagging > 0 ? `必做进度落后 ${summary.lagging} 人` : null,
  ].filter(Boolean);

  return (
    <Card size="sm" aria-label="需关注学生">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2 text-base group-data-[size=sm]/card:text-base">
          <UserRoundX
            className={`size-4 ${hasAttention ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}
            aria-hidden="true"
          />
          <span>需关注学生</span>
          {hasAttention ? (
            <Badge
              variant="outline"
              className="border-amber-400/70 bg-amber-50/70 font-mono text-xs font-normal tabular-nums text-amber-800 dark:border-amber-600/70 dark:bg-amber-950/30 dark:text-amber-200"
            >
              共 {summary.total} 人
            </Badge>
          ) : hasRoster && hasOpenChapters ? (
            <Badge
              variant="outline"
              className="border-(--chart-4)/40 font-normal text-(--chart-4)"
            >
              全部跟上
            </Badge>
          ) : null}
        </CardTitle>
        <CardDescription>
          {hasAttention
            ? `${breakdownParts.join(" · ")}（按滞后程度优先展示前 ${items.length} 名）。`
            : "汇总未开始学习、未达开放章星级门槛或必做任务滞后的学生，便于课前快速提醒。"}
        </CardDescription>
        {canNavigate && hasRoster && (
          <CardAction>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() =>
                onOpenMatrix({
                  classroomId: defaultRoomId,
                  studentScope: defaultDrillScope,
                })
              }
            >
              前往学生矩阵
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          </CardAction>
        )}
      </CardHeader>

      <CardContent className="pt-1">
        {!hasRoster ? (
          <p className="py-2 text-sm text-muted-foreground">
            {totalClassrooms === 0
              ? "当前范围暂无教学班级，创建班级并导入学生后将自动识别掉队情况。"
              : "当前统计范围暂无在籍学生，导入学生名单后将自动汇总学习进度。"}
          </p>
        ) : !hasOpenChapters ? (
          <p className="py-2 text-sm text-muted-foreground">
            当前统计范围尚未开放章节，开放章节后将自动追踪未开始与未达门槛的学生。
          </p>
        ) : !hasAttention ? (
          <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <CheckCircle2
              className="size-4 shrink-0 text-(--chart-4)"
              aria-hidden="true"
            />
            <span>
              当前范围内全部在籍学生均已跟上已开放章节进度，暂无需重点提醒的掉队学生。
            </span>
          </div>
        ) : (
          <div className="space-y-2">
            <ul className="divide-y" aria-label="需关注学生前 5 名">
              {items.map((student, idx) => {
                const rowBody = (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-xs font-medium text-muted-foreground tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium text-foreground">
                            {student.name}
                          </span>
                          {student.student_id && (
                            <span className="font-mono text-xs text-muted-foreground tabular-nums">
                              {student.student_id}
                            </span>
                          )}
                          {showClassroomName && (
                            <Badge
                              variant="secondary"
                              className="h-4.5 px-1.5 text-[11px] font-normal"
                            >
                              {student.classroom_name}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      {reasonBadge(student)}
                      <span className="min-w-20 text-right font-mono text-xs text-muted-foreground tabular-nums">
                        {student.required_total > 0
                          ? `必做 ${student.required_completed}/${student.required_total}`
                          : `开放 ${student.open_chapters} 章`}
                      </span>
                      {canNavigate && (
                        <ChevronRight
                          className="size-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </>
                );

                return (
                  <li
                    key={`${student.classroom_id}:${student.user_id}`}
                    className="py-1 first:pt-0 last:pb-0"
                  >
                    {canNavigate ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenMatrix({
                            classroomId: student.classroom_id,
                            studentScope: scopeForReason(student.reason),
                            query: student.student_id || student.name,
                          })
                        }
                        className="flex w-full items-center justify-between gap-3 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {rowBody}
                      </button>
                    ) : (
                      <div className="flex items-center justify-between gap-3 px-1.5 py-1.5">
                        {rowBody}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {summary.total > items.length && (
              <p className="text-xs text-muted-foreground tabular-nums">
                另有 {summary.total - items.length} 名需关注学生，可点击右上角「前往学生矩阵」查看完整名单。
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
