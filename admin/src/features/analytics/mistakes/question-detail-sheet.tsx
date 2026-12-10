import { BookOpen, Bot, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
  return (
    <Sheet open={Boolean(question)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {question && (
          <>
            <SheetHeader>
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

            <div className="space-y-4 px-4 pb-6 text-sm">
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
                <div className="whitespace-pre-wrap break-words rounded-md border bg-muted/20 p-3 leading-relaxed">
                  {question.prompt || "（无题干内容）"}
                </div>
              </div>

              {Array.isArray(question.options) && question.options.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">选项</h3>
                  <ul className="space-y-1.5">
                    {question.options.map((opt, idx) => {
                      const item = formatOption(opt, idx);
                      return (
                        <li
                          key={`${item.label}-${idx}`}
                          className="flex gap-2 rounded-md border bg-background px-3 py-2 text-xs"
                        >
                          <span className="font-mono font-semibold text-muted-foreground">
                            {item.label}.
                          </span>
                          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                            {item.text}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {question.explanation && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">题目解析</h3>
                  <div className="whitespace-pre-wrap break-words rounded-md border bg-muted/15 p-3 text-xs leading-relaxed">
                    {question.explanation}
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

              <div className="flex flex-wrap items-center gap-2 pt-2">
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
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
