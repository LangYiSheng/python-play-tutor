import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Flame,
  MessageSquareText,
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
import {
  formatRate,
  pct,
  questionLabel,
  type AssistantHotspot,
  type DifficultQuestion,
} from "../types";
import type { AnalyticsTarget } from "../insights-page";

export function InsightsHotspotsRow({
  difficultQuestions,
  assistantHotspots,
  canNavigate,
  onGo,
}: {
  difficultQuestions: DifficultQuestion[];
  assistantHotspots: AssistantHotspot[];
  canNavigate: boolean;
  onGo: (target: AnalyticsTarget, roomId?: number | null) => void;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="flex flex-col">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-(--chart-5)" aria-hidden="true" />
            高频卡点题目
          </CardTitle>
          <CardDescription>
            按仍未掌握人数与首错人数排序，汇总随堂、练习与测验中的薄弱题目。
          </CardDescription>
          {canNavigate && (
            <CardAction>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onGo("mistakes")}
              >
                查看全部错题与薄弱点
                <ArrowUpRight data-icon="inline-end" />
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="flex-1 pt-1">
          {difficultQuestions.length === 0 ? (
            <div className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              暂无错题或补题记录。学生在随堂练习、普通练习或测验中正式提交后将自动汇总。
            </div>
          ) : (
            <ul className="divide-y">
              {difficultQuestions.map((q, idx) => {
                const hasDenoised = q.unresolved_learners !== undefined;
                const passRateText =
                  q.first_pass_rate !== undefined
                    ? `首次通过率 ${formatRate(q.first_pass_rate)}`
                    : `通过率 ${pct(q.accepted_learners, q.learners)}%`;
                return (
                  <li
                    key={q.question_id}
                    className="flex items-start justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-xs font-medium text-muted-foreground">
                          {idx + 1}
                        </span>
                        <span
                          className="line-clamp-2 break-words font-medium text-foreground"
                          title={q.title}
                        >
                          {q.title}
                        </span>
                        <Badge variant="secondary">{questionLabel(q.kind)}</Badge>
                        {q.chapter_title && (
                          <span className="text-xs text-muted-foreground">{q.chapter_title}</span>
                        )}
                      </div>
                      <p className="pl-6 text-xs text-muted-foreground tabular-nums">
                        作答 {q.learners} 人（{passRateText}） · 共 {q.attempts} 次提交
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                      {hasDenoised ? (
                        <Badge
                          variant="outline"
                          className={
                            (q.unresolved_learners ?? 0) > 0
                              ? "border-destructive/30 text-destructive"
                              : "text-muted-foreground"
                          }
                        >
                          仍未掌握 {q.unresolved_learners} 人
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="border-destructive/30 text-destructive">
                          未通过 {q.failed_attempts} 次
                        </Badge>
                      )}
                      {q.appended_count > 0 && (
                        <span className="text-[11px] text-muted-foreground">
                          关联补题 {q.appended_count} 人次
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="flex flex-col">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2">
            <Flame className="size-4 text-(--chart-3)" aria-hidden="true" />
            AI 助教高频提问源
          </CardTitle>
          <CardDescription>
            统计学生向助教提问最集中的课件与练习，辅助定位需要补充讲解的知识点。
          </CardDescription>
          {canNavigate && (
            <CardAction>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onGo("assistant-stats")}
              >
                查看全部 AI 助教统计
                <ArrowUpRight data-icon="inline-end" />
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="flex-1 pt-1">
          {assistantHotspots.length === 0 ? (
            <div className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              暂无主动提问记录。
            </div>
          ) : (
            <ul className="divide-y">
              {assistantHotspots.map((item, idx) => (
                <li
                  key={item.key}
                  className="flex items-start justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-xs font-medium text-muted-foreground">
                        {idx + 1}
                      </span>
                      <span
                        className="line-clamp-2 break-words font-medium text-foreground"
                        title={item.title}
                      >
                        {item.title}
                      </span>
                      <Badge variant={item.kind === "practice" ? "secondary" : "outline"}>
                        {item.kind === "material" ? (
                          <BookOpen className="mr-0.5 size-3" aria-hidden="true" />
                        ) : (
                          <MessageSquareText className="mr-0.5 size-3" aria-hidden="true" />
                        )}
                        {item.kind === "material"
                          ? "课件资料"
                          : item.kind === "practice"
                            ? "练习辅导"
                            : "学习答疑"}
                      </Badge>
                    </div>
                    <p className="pl-6 text-xs text-muted-foreground">
                      {item.chapter_title ? `${item.chapter_title} · ` : ""}
                      {item.learners} 名学生提问 · {item.sessions} 次会话
                    </p>
                  </div>
                  <Badge variant="outline" className="shrink-0 font-mono tabular-nums">
                    {item.messages} 条消息
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
