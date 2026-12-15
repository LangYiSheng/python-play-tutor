import { useEffect, useRef } from "react";
import { BookOpen, Bot, CheckCircle2, ExternalLink } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { StructuredPreview } from "@/features/questions/structured-preview";
import { isStructuredV2 } from "../../../../../shared/structuredQuestions";
import { ReplyMarkdown } from "../assistant/reply-markdown";
import { resolveSheetTopFocus } from "../shared/sheet-focus";
import { formatRate, questionLabel } from "../types";
import { RateBadge } from "../shared/rate-badge";
import type { MistakeQuestionItem, MistakeSource } from "./types";

const SOURCE_ORDER: readonly MistakeSource[] = ["inline", "practice", "assessment"];
const SOURCE_LABELS: Record<MistakeSource, string> = {
  inline: "随堂小测",
  practice: "闯关练习",
  assessment: "章末测验",
};

function formatOption(opt: unknown, index: number): { label: string; text: string } {
  const fallback = String.fromCharCode(65 + index);
  if (typeof opt === "string") return { label: fallback, text: opt };
  if (opt && typeof opt === "object") {
    const record = opt as Record<string, unknown>;
    const label =
      typeof record.key === "string"
        ? record.key
        : typeof record.label === "string"
          ? record.label
          : fallback;
    const text =
      typeof record.text === "string"
        ? record.text
        : typeof record.content === "string"
          ? record.content
          : typeof record.value === "string"
            ? record.value
            : JSON.stringify(opt);
    return { label, text };
  }
  return { label: fallback, text: String(opt ?? "") };
}

function unwrapObjectiveAnswer(raw: unknown): string | boolean | string[] | null {
  if (raw == null) return null;
  const value =
    typeof raw === "object" && !Array.isArray(raw) && "value" in raw
      ? (raw as { value: unknown }).value
      : raw;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.trim() ? value : null;
  if (Array.isArray(value)) {
    const items = value
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    return items.length > 0 ? items : null;
  }
  return null;
}

function resolveCorrectOptionIndexes(
  options: unknown[],
  formatted: { label: string; text: string }[],
  unwrappedAnswer: string | boolean | string[] | null,
  kind: string,
): Set<number> {
  const matched = new Set<number>();
  if (unwrappedAnswer === null || formatted.length === 0) return matched;

  if (typeof unwrappedAnswer === "boolean") {
    const expectedTokens = unwrappedAnswer
      ? new Set(["正确", "对", "true", "是"])
      : new Set(["错误", "错", "false", "否"]);
    formatted.forEach((item, idx) => {
      if (expectedTokens.has(item.text.trim().toLowerCase())) {
        matched.add(idx);
      }
    });
    return matched;
  }

  const targets = (Array.isArray(unwrappedAnswer) ? unwrappedAnswer : [unwrappedAnswer])
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (targets.length === 0) return matched;
  const targetSet = new Set(targets);

  formatted.forEach((item, idx) => {
    const rawOpt = options[idx];
    if (
      targetSet.has(item.text.trim()) ||
      (typeof rawOpt === "string" && targetSet.has(rawOpt.trim()))
    ) {
      matched.add(idx);
    }
  });

  if (matched.size === 0 && kind !== "boolean") {
    const upperTargets = new Set(targets.map((entry) => entry.toUpperCase()));
    formatted.forEach((item, idx) => {
      if (upperTargets.has(item.label.trim().toUpperCase())) {
        matched.add(idx);
      }
    });
  }

  return matched;
}

export function QuestionDetailSheet({
  question,
  onClose,
  onOpenCoursewarePage,
  onOpenQuestionBank,
  onOpenAssistant,
}: {
  question: MistakeQuestionItem | null;
  onClose: () => void;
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
  const headerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (question && bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [question]);

  const rawOptions = Array.isArray(question?.options) ? question.options : [];
  const formattedOptions = rawOptions.map((opt, idx) => formatOption(opt, idx));
  const unwrappedAnswer = question ? unwrapObjectiveAnswer(question.answer) : null;
  const correctOptionIndexes = question
    ? resolveCorrectOptionIndexes(rawOptions, formattedOptions, unwrappedAnswer, question.kind)
    : new Set<number>();
  const multipleOrders = question?.kind === "code_order" && isStructuredV2(question.structure);
  const showStandaloneAnswer =
    unwrappedAnswer !== null && (formattedOptions.length === 0 || correctOptionIndexes.size === 0);
  const hasFooterActions = Boolean(
    question &&
      ((question.material_id !== null && onOpenCoursewarePage) ||
        onOpenAssistant ||
        onOpenQuestionBank),
  );

  return (
    <Sheet open={Boolean(question)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        className="flex h-full w-full flex-col overflow-hidden p-0 sm:max-w-xl"
        initialFocus={() => resolveSheetTopFocus(headerRef)}
      >
        {question && (
          <>
            <SheetHeader ref={headerRef} className="shrink-0 border-b px-6 py-4 pr-12">
              <SheetTitle className="break-words">{question.title}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-1.5 pt-1">
                <Badge variant="secondary">{questionLabel(question.kind)}</Badge>
                {question.retired && (
                  <Badge variant="outline" className="font-normal text-muted-foreground">
                    已删除
                  </Badge>
                )}
                {question.difficulty && <Badge variant="outline">{question.difficulty}</Badge>}
                {question.chapter_title && (
                  <Badge variant="secondary" className="font-normal">
                    {question.chapter_title}
                  </Badge>
                )}
                <RateBadge
                  rate={question.rates?.first_pass_rate}
                  lowSample={question.low_sample}
                />
              </SheetDescription>
            </SheetHeader>

            <div
              ref={bodyRef}
              className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4 text-sm"
            >
              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-4">
                <div className="rounded-md border bg-muted/20 p-2">
                  <p className="text-muted-foreground">作答人数</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold">{question.learners} 人</p>
                </div>
                <div className="rounded-md border bg-muted/20 p-2">
                  <p className="text-muted-foreground">首次通过率</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold">
                    {formatRate(question.rates?.first_pass_rate)}
                  </p>
                </div>
                <div className="rounded-md border bg-muted/20 p-2">
                  <p className="text-muted-foreground">最终掌握率</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold">
                    {formatRate(question.rates?.final_mastery_rate)}
                  </p>
                </div>
                <div className="rounded-md border bg-muted/20 p-2">
                  <p className="text-muted-foreground">仍未掌握</p>
                  <p
                    className={`mt-0.5 font-mono text-sm font-semibold ${
                      (question.unresolved_learners ?? 0) > 0 ? "text-destructive" : ""
                    }`}
                  >
                    {question.unresolved_learners ?? question.wrong_learners} 人
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">题干</h3>
                <div className="min-w-0 rounded-md border bg-muted/20 p-3">
                  {question.prompt?.trim() ? (
                    <ReplyMarkdown content={question.prompt} />
                  ) : (
                    <span className="text-muted-foreground">（无题干内容）</span>
                  )}
                </div>
              </div>

              <StructuredPreview question={question} showAnswer={false} />
              {formattedOptions.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">选项</h3>
                  <ul className="space-y-1.5">
                    {formattedOptions.map((item, idx) => {
                      const isCorrect = correctOptionIndexes.has(idx);
                      return (
                        <li
                          key={`${item.label}-${idx}`}
                          data-correct={isCorrect ? "true" : undefined}
                          className={cn(
                            "flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
                            isCorrect
                              ? "border-emerald-300/80 bg-emerald-50/75 dark:border-emerald-700/70 dark:bg-emerald-950/30"
                              : "bg-background",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 shrink-0 font-mono font-semibold",
                              isCorrect
                                ? "text-emerald-700 dark:text-emerald-300"
                                : "text-muted-foreground",
                            )}
                          >
                            {item.label}.
                          </span>
                          <div className="min-w-0 flex-1">
                            {item.text.trim() ? (
                              <ReplyMarkdown
                                content={item.text}
                                className="space-y-1.5 text-xs leading-relaxed"
                              />
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </div>
                          {isCorrect && (
                            <Badge
                              variant="outline"
                              className="mt-0.5 shrink-0 gap-1 border-emerald-400/70 bg-emerald-100/80 text-[11px] font-medium text-emerald-800 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
                            >
                              <CheckCircle2 className="size-3" aria-hidden="true" />
                              正确答案
                            </Badge>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {showStandaloneAnswer && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">{multipleOrders ? "一种参考解" : question.structure ? "示例答案" : "标准答案"}</h3>
                  {multipleOrders && <p className="text-xs text-muted-foreground">学生排法只要通过全部公开用例就算正确。</p>}
                  <div
                    data-correct="true"
                    className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-300/80 bg-emerald-50/75 px-3 py-2 text-xs dark:border-emerald-700/70 dark:bg-emerald-950/30"
                  >
                    <Badge
                      variant="outline"
                      className="shrink-0 gap-1 border-emerald-400/70 bg-emerald-100/80 text-[11px] font-medium text-emerald-800 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
                    >
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      {multipleOrders ? "参考排法" : "正确答案"}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      {typeof unwrappedAnswer === "boolean" ? (
                        <span className="font-medium text-emerald-900 dark:text-emerald-200">
                          {unwrappedAnswer ? "正确" : "错误"}
                        </span>
                      ) : Array.isArray(unwrappedAnswer) ? (
                        <div className="flex flex-wrap gap-1.5">
                          {unwrappedAnswer.map((ans, idx) => (
                            <code
                              key={`${ans}-${idx}`}
                              className="rounded border border-emerald-300/80 bg-background/80 px-1.5 py-0.5 font-mono text-xs text-foreground"
                            >
                              {ans}
                            </code>
                          ))}
                        </div>
                      ) : question.kind === "code_order" ? (
                        <pre className="whitespace-pre-wrap break-all font-mono">{unwrappedAnswer}</pre>
                      ) : (
                        <ReplyMarkdown
                          content={unwrappedAnswer}
                          className="space-y-1.5 text-xs leading-relaxed"
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}

              {question.explanation?.trim() && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">题目解析</h3>
                  <div className="min-w-0 rounded-md border bg-muted/15 p-3">
                    <ReplyMarkdown
                      content={question.explanation}
                      className="space-y-2 text-xs leading-relaxed"
                    />
                  </div>
                </div>
              )}

              {question.knowledge_points.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">关联知识点</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {question.knowledge_points.map((kp) => (
                      <Badge key={kp.id} variant="secondary">
                        {kp.title}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">各来源表现</h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  {SOURCE_ORDER.map((src) => {
                    const sr = question.by_source_rates?.[src];
                    const raw = question.by_source?.[src] ?? { attempts: 0, wrong: 0 };
                    const hasPairs = Boolean(sr && sr.pairs > 0);
                    return (
                      <div
                        key={src}
                        className="rounded-md border bg-muted/15 p-2.5 text-xs tabular-nums"
                      >
                        <p className="font-medium text-foreground">
                          {SOURCE_LABELS[src]}
                        </p>
                        {hasPairs && sr ? (
                          <div className="mt-1 space-y-0.5 text-[11px] text-foreground">
                            <p>
                              首次通过 {sr.first_pass_pairs}/{sr.pairs}
                            </p>
                            <p>
                              最终掌握 {sr.mastered_pairs}/{sr.pairs}
                            </p>
                            <p>
                              订正{" "}
                              {sr.correctable_first_wrong_pairs > 0
                                ? `${sr.corrected_pairs}/${sr.correctable_first_wrong_pairs}`
                                : "—"}
                            </p>
                          </div>
                        ) : (
                          <p className="mt-1 text-[11px] text-muted-foreground">无作答</p>
                        )}
                        <p className="mt-1.5 border-t pt-1 text-[11px] text-muted-foreground">
                          原始错答 {raw.wrong} / {raw.attempts} 次
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {hasFooterActions && (
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-muted/20 px-6 py-3">
                {question.material_id !== null && onOpenCoursewarePage && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onClose();
                      onOpenCoursewarePage(question.material_id!, question.page_no);
                    }}
                  >
                    <BookOpen data-icon="inline-start" />
                    打开对应课件页
                    {question.page_no ? `（第 ${question.page_no} 页）` : ""}
                  </Button>
                )}
                {onOpenAssistant && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onClose();
                      onOpenAssistant({
                        questionId: question.question_id,
                        chapterId: question.chapter_id,
                      });
                    }}
                  >
                    <Bot data-icon="inline-start" />
                    看学生提问
                  </Button>
                )}
                {onOpenQuestionBank &&
                  (question.retired ? (
                    <span className="text-xs text-muted-foreground">
                      该题已从题库删除，仅保留历史统计
                    </span>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        onClose();
                        onOpenQuestionBank({
                          questionId: question.question_id,
                          chapterId: question.chapter_id,
                          pointId: question.knowledge_points[0]?.id ?? null,
                        });
                      }}
                    >
                      在题库中查看 / 编辑
                      <ExternalLink data-icon="inline-end" />
                    </Button>
                  ))}
              </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
