import { ArrowUpRight, BookOpen, Bot, ExternalLink, Eye, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatRate, questionLabel } from "../types";
import { rateBandColor } from "../shared/rate-badge";
import {
  compareSeverity,
  encodeStarPoint,
  pointUnresolved,
  type EncodedStarPoint,
} from "./star-map-encoding";
import type { MistakeKnowledgePoint, MistakeSource, StarFocus } from "./types";

const SOURCES: readonly MistakeSource[] = ["inline", "practice", "assessment"];
const SOURCE_LABELS: Record<MistakeSource, string> = {
  inline: "随堂小测",
  practice: "闯关练习",
  assessment: "章末测验",
};

export function PointDiagnosisPanel({
  points,
  selectedPoint,
  focus,
  onSelectPoint,
  onInspectAllQuestions,
  onInspectSingleQuestion,
  onOpenCoursewarePage,
  onOpenQuestionBank,
  onOpenAssistant,
}: {
  points: MistakeKnowledgePoint[];
  selectedPoint: MistakeKnowledgePoint | null;
  focus: StarFocus;
  onSelectPoint: (id: number) => void;
  onInspectAllQuestions: (kp: MistakeKnowledgePoint) => void;
  onInspectSingleQuestion: (kp: MistakeKnowledgePoint, questionId: string) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenQuestionBank?: (opts?: {
    questionId?: string | null;
    chapterId?: number | null;
    pointId?: number | null;
  }) => void;
  onOpenAssistant?: (opts?: {
    questionId?: string | null;
    chapterId?: number | null;
  }) => void;
}) {
  const topFive: EncodedStarPoint[] = [...points]
    .map((kp) => encodeStarPoint(kp, focus))
    .sort((a, b) => {
      const cmp = compareSeverity(a.severity, b.severity);
      return cmp !== 0 ? cmp : a.point.knowledge_point_id - b.point.knowledge_point_id;
    })
    .slice(0, 5);

  if (!selectedPoint) {
    return (
      <Card className="lg:col-span-4 lg:sticky lg:top-4 lg:self-start" aria-live="polite">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="size-4 text-(--chart-5)" aria-hidden="true" />
            待关注知识点
          </CardTitle>
          <CardDescription>
            点击左侧任意知识点区块，或直接从下方 Top 5 进入诊断。
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-2">
          {topFive.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              暂无待诊断知识点。
            </p>
          ) : (
            <ul className="divide-y" aria-label="待关注知识点排行">
              {topFive.map((enc, idx) => (
                <li key={enc.point.knowledge_point_id} className="py-2 first:pt-1 last:pb-1">
                  <button
                    type="button"
                    onClick={() => onSelectPoint(enc.point.knowledge_point_id)}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs text-muted-foreground">{idx + 1}</span>
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: enc.color }}
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {enc.point.knowledge_point_title}
                        </span>
                      </div>
                      <p className="mt-0.5 pl-6 truncate text-xs text-muted-foreground">
                        {enc.point.chapter_title}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-foreground">
                      {enc.primaryMetricText}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    );
  }

  const enc = encodeStarPoint(selectedPoint, focus);
  const unresolved = pointUnresolved(selectedPoint);
  const rates = selectedPoint.rates;
  const kpPages =
    selectedPoint.pages.length > 0
      ? selectedPoint.pages
      : selectedPoint.review_page_no
        ? [selectedPoint.review_page_no]
        : [];
  const topQuestions = selectedPoint.top_questions ?? [];
  const wrongCount = selectedPoint.wrong_question_count ?? selectedPoint.question_count;

  return (
    <Card className="lg:col-span-4 lg:sticky lg:top-4 lg:self-start" aria-live="polite">
      <CardHeader className="border-b">
        <div className="flex flex-wrap items-center gap-1.5">
          <CardTitle className="text-base break-words">
            {selectedPoint.knowledge_point_title}
            {enc.isRetired ? "（已删除）" : ""}
          </CardTitle>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="text-[11px] font-normal">
            {selectedPoint.chapter_title}
          </Badge>
          {enc.isLowSample && (
            <Badge variant="outline" className="text-[11px] font-normal text-amber-700 dark:text-amber-300">
              样本不足（&lt;5）
            </Badge>
          )}
          {enc.isRetired && (
            <Badge variant="outline" className="text-[11px] font-normal">
              已删除
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-3 text-xs">
        <div className="grid grid-cols-2 gap-2 tabular-nums">
          <div className="rounded-md border bg-muted/20 p-2.5">
            <p className="text-muted-foreground">仍未掌握</p>
            <p className={`mt-1 font-mono text-base font-semibold ${unresolved > 0 ? "text-destructive" : "text-foreground"}`}>
              {unresolved} / {selectedPoint.learners} 人
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 p-2.5">
            <p className="text-muted-foreground">首次通过率</p>
            <p className="mt-1 font-mono text-base font-semibold text-foreground">
              {formatRate(rates?.first_pass_rate)}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 p-2.5">
            <p className="text-muted-foreground">最终掌握率</p>
            <p className="mt-1 font-mono text-base font-semibold text-foreground">
              {formatRate(rates?.final_mastery_rate)}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 p-2.5">
            <p className="text-muted-foreground">错后订正率</p>
            <p className="mt-1 font-mono text-base font-semibold text-foreground">
              {formatRate(rates?.correction_rate)}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <p className="font-medium text-foreground">按来源拆解</p>
          {SOURCES.map((src) => {
            const sr = selectedPoint.by_source_rates?.[src];
            const hasPairs = Boolean(sr && sr.pairs > 0);
            const fp = sr?.first_pass_rate ?? null;
            return (
              <div key={src} className="space-y-1">
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="text-muted-foreground">{SOURCE_LABELS[src]}</span>
                  {hasPairs && sr ? (
                    <span className="font-mono text-foreground">
                      {sr.pairs} 人次 · 首通 {formatRate(fp)} · 最终 {formatRate(sr.final_mastery_rate)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">无作答</span>
                  )}
                </div>
                {hasPairs && (
                  <div
                    role="progressbar"
                    aria-label={`${SOURCE_LABELS[src]}首次通过率`}
                    aria-valuenow={Math.round(fp ?? 0)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300 motion-reduce:transition-none"
                      style={{
                        width: `${Math.max(0, Math.min(100, fp ?? 0))}%`,
                        backgroundColor: rateBandColor(fp),
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <p className="font-medium text-foreground">课件定位</p>
          {selectedPoint.material_id !== null && kpPages.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {kpPages.map((p) => (
                <Button
                  key={p}
                  type="button"
                  size="xs"
                  variant="secondary"
                  className="h-6 rounded-full px-2 text-[11px] tabular-nums"
                  title={
                    selectedPoint.material_title
                      ? `打开「${selectedPoint.material_title}」第 ${p} 页`
                      : `定位到第 ${p} 页 PPT`
                  }
                  onClick={() => onOpenCoursewarePage?.(selectedPoint.material_id!, p)}
                >
                  <BookOpen />
                  第 {p} 页
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">未关联课件页</p>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="font-medium text-foreground">关联错题 Top 3</p>
          {topQuestions.length === 0 ? (
            <p className="text-muted-foreground">暂无关联错题记录</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {topQuestions.map((q) => (
                <li key={q.question_id} className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground" title={q.title}>
                      {q.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {questionLabel(q.kind)} · 仍未掌握 {q.unresolved_learners} 人 · 首通{" "}
                      {formatRate(q.first_pass_rate)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="shrink-0"
                    onClick={() => onInspectSingleQuestion(selectedPoint, q.question_id)}
                  >
                    <Eye aria-hidden="true" />
                    查看
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            onClick={() => onInspectAllQuestions(selectedPoint)}
          >
            在错题明细中查看全部 {wrongCount} 题
            <ArrowUpRight data-icon="inline-end" />
          </Button>
          {onOpenAssistant && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                onOpenAssistant({
                  chapterId: selectedPoint.chapter_id,
                })
              }
            >
              <Bot data-icon="inline-start" />
              看学生提问
            </Button>
          )}
          {onOpenQuestionBank && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                onOpenQuestionBank({
                  pointId: selectedPoint.knowledge_point_id,
                  chapterId: selectedPoint.chapter_id,
                })
              }
            >
              在题库中查看
              <ExternalLink data-icon="inline-end" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
