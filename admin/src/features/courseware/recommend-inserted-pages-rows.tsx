import { memo, useMemo } from "react";
import {
  ArrowLeftRight,
  Dices,
  FileText,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pageRanges } from "@/features/content-workspace/graph-layout";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import {
  objectiveKindLabel,
  type InsertedPageRecommendation,
} from "@/lib/material-blocks-api";
import {
  NO_CHAPTER_AI_HINT,
  validateAndNormalizeDraft,
  type EditableAiDraft,
} from "./inserted-page-dialogs";
import {
  AMBIGUOUS_PAGE_HINT,
  getCandidatePool,
  getUnusedCandidates,
  pageFields,
  type BankDraftQuestionItem,
  type BatchEditableGroup,
  type KpDraftState,
} from "./recommend-inserted-pages-helpers";

export interface RecommendKnowledgePointRowProps {
  state: KpDraftState;
  checked: boolean;
  canUseAi: boolean;
  busy: boolean;
  aiTriggerDisabled: boolean;
  onToggleSelect: (kpId: number, checked: boolean) => void;
  onUpdateTargetCount: (kpId: number, nextCount: number) => void;
  onRerollSingle: (kpId: number) => void;
  onReplaceQuestion: (kpId: number, index: number) => void;
  onRemoveQuestion: (kpId: number, index: number) => void;
  onFillEmptyFromBank: (kpId: number) => void;
  onTriggerSingleAi: (rec: InsertedPageRecommendation) => void;
}

export const RecommendKnowledgePointRow = memo(function RecommendKnowledgePointRow({
  state,
  checked,
  canUseAi,
  busy,
  aiTriggerDisabled,
  onToggleSelect,
  onUpdateTargetCount,
  onRerollSingle,
  onReplaceQuestion,
  onRemoveQuestion,
  onFillEmptyFromBank,
  onTriggerSingleAi,
}: RecommendKnowledgePointRowProps) {
  const { rec } = state;
  const draftCount = state.draftQuestions.length;
  const missingCount = Math.max(0, state.targetCount - draftCount);
  const candidatePool = useMemo(() => getCandidatePool(rec), [rec]);
  const unusedCandidates = useMemo(
    () => getUnusedCandidates(rec, state.draftQuestions),
    [rec, state.draftQuestions],
  );
  const effectiveBankTotal = Math.max(rec.available_ready_count ?? 0, candidatePool.length);
  const showSingleAiSupplement =
    rec.needs_ai_generation || effectiveBankTotal < state.targetCount;
  const fields = pageFields(rec);
  const sec = rec.section?.trim() ? cleanGraphLabel(rec.section) : "";

  function renderAiTriggerButton(label: string) {
    const currentBankQuestions = state.draftQuestions
      .filter((item): item is BankDraftQuestionItem => item.type === "bank")
      .map((item) => item.question);
    const recWithCurrentBank: InsertedPageRecommendation = {
      ...rec,
      recommended_questions: currentBankQuestions,
    };

    const button = (
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={!canUseAi || aiTriggerDisabled || rec.ambiguous_existing_pages}
        title={!canUseAi ? NO_CHAPTER_AI_HINT : undefined}
        onClick={() => {
          onTriggerSingleAi(recWithCurrentBank);
        }}
      >
        <Sparkles /> {label}
      </Button>
    );
    if (canUseAi) return button;
    return (
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex" title={NO_CHAPTER_AI_HINT} />}>
          {button}
        </TooltipTrigger>
        <TooltipContent>{NO_CHAPTER_AI_HINT}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div
      className={`rounded-xl border p-3.5 text-sm transition-colors ${
        checked && draftCount === 0
          ? "border-amber-400/70 bg-amber-50/20 dark:bg-amber-950/10"
          : checked
            ? "border-primary/50 bg-primary/[0.025]"
            : "border-border bg-background"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Checkbox
            aria-label={`选择知识点「${rec.knowledge_point_title}」的推荐插页`}
            checked={checked}
            disabled={busy || rec.ambiguous_existing_pages}
            onCheckedChange={(v) => onToggleSelect(rec.knowledge_point_id, Boolean(v))}
          />
          <span className="font-semibold text-foreground">{fields.title}</span>
          {sec && (
            <Badge
              variant="outline"
              className="max-w-full h-auto min-h-5 whitespace-normal break-words px-1.5 text-[10px]"
            >
              {sec}
            </Badge>
          )}
          <Badge
            variant="secondary"
            className="max-w-full h-auto min-h-5 whitespace-normal break-words px-1.5 text-[10px] tabular-nums"
          >
            <FileText className="mr-0.5 size-2.5" /> 第 {pageRanges(rec.pages)} 页
          </Badge>
          <span className="text-xs text-muted-foreground">
            插在第 {fields.after_page_no} 页后 · 回溯第 {fields.review_page_no} 页
          </span>
          {rec.already_exists && (
            <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
              已配置
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            已配 {draftCount}/{state.targetCount} 题
          </span>
          <div className="inline-flex items-center rounded-md border bg-background">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="h-6 w-6 rounded-r-none border-0"
              aria-label={`减少知识点「${rec.knowledge_point_title}」题数`}
              title="减少 1 题"
              disabled={busy || state.targetCount <= 1}
              onClick={() => onUpdateTargetCount(rec.knowledge_point_id, state.targetCount - 1)}
            >
              <Minus />
            </Button>
            <input
              type="number"
              min={1}
              max={5}
              aria-label={`知识点「${rec.knowledge_point_title}」题数`}
              disabled={busy}
              value={state.targetCount}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
                  onUpdateTargetCount(rec.knowledge_point_id, Math.round(parsed));
                }
              }}
              className="h-6 w-8 border-x bg-transparent text-center text-xs font-medium tabular-nums outline-none focus-visible:bg-muted/50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="h-6 w-6 rounded-l-none border-0"
              aria-label={`增加知识点「${rec.knowledge_point_title}」题数`}
              title="增加 1 题"
              disabled={busy || state.targetCount >= 5}
              onClick={() => onUpdateTargetCount(rec.knowledge_point_id, state.targetCount + 1)}
            >
              <Plus />
            </Button>
          </div>
          <span
            className="inline-flex"
            title={candidatePool.length === 0 ? "本知识点题库暂无候选题可重新选题" : undefined}
          >
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label={`为知识点「${rec.knowledge_point_title}」重新选题`}
              title={
                candidatePool.length === 0
                  ? "本知识点题库暂无候选题可重新选题"
                  : "从本知识点题库候选池重新抽取题目（保留已审校 AI 题）"
              }
              disabled={busy || candidatePool.length === 0}
              onClick={() => onRerollSingle(rec.knowledge_point_id)}
            >
              <Dices /> 重新选题
            </Button>
          </span>
        </div>
      </div>

      <div className="mt-2.5 space-y-1.5 pl-6">
        {rec.ambiguous_existing_pages && (
          <p className="text-amber-700 dark:text-amber-300">{AMBIGUOUS_PAGE_HINT}</p>
        )}
        {draftCount > 0 && (
          <ul className="space-y-1.5">
            {state.draftQuestions.map((item, idx) => {
              const itemKind = item.type === "bank" ? item.question.kind : item.approved.kind;
              const itemTitle =
                item.type === "bank"
                  ? item.question.title || item.question.prompt
                  : item.approved.title || item.approved.prompt;
              const itemPrompt =
                item.type === "bank" ? item.question.prompt : item.approved.prompt;
              const canReplace = unusedCandidates.length > 0;
              const replaceTooltip = canReplace
                ? `换一题（题库还有 ${unusedCandidates.length} 道候选题）`
                : "暂无可替换候选题";

              return (
                <li
                  key={item.key}
                  className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5 text-xs"
                >
                  <span className="w-4 shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    {idx + 1}.
                  </span>
                  <Badge variant="outline" className="h-4.5 shrink-0 px-1 text-[10px]">
                    {objectiveKindLabel(itemKind)}
                  </Badge>
                  {item.type === "ai_reviewed" && (
                    <Badge
                      variant="secondary"
                      className="h-4.5 shrink-0 border-emerald-500/35 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                    >
                      AI 已审校 · 待保存
                    </Badge>
                  )}
                  <div className="min-w-0 flex-1 truncate" title={itemPrompt || itemTitle}>
                    <span className="font-medium text-foreground">{itemTitle}</span>
                    {itemPrompt && itemPrompt !== itemTitle && (
                      <span className="ml-2 text-muted-foreground">{itemPrompt}</span>
                    )}
                  </div>
                  {item.type === "bank" && (
                    <QuestionUsageBadges
                      source={item.question}
                      prefix="已用于"
                      compact
                      className="shrink-0"
                    />
                  )}
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="inline-flex" title={!canReplace ? replaceTooltip : undefined}>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        aria-label={`换一题（替换）：${itemTitle}`}
                        title={replaceTooltip}
                        disabled={busy || !canReplace}
                        onClick={() => onReplaceQuestion(rec.knowledge_point_id, idx)}
                      >
                        <ArrowLeftRight /> 换一题
                      </Button>
                    </span>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={`删除题目：${itemTitle}`}
                      title="从当前方案移除此题（留出空位）"
                      disabled={busy}
                      onClick={() => onRemoveQuestion(rec.knowledge_point_id, idx)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {missingCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-amber-400/70 bg-amber-50/50 px-3 py-2 text-xs dark:bg-amber-950/20">
            {draftCount === 0 && candidatePool.length === 0 ? (
              <>
                <span className="text-amber-800 dark:text-amber-200">
                  空位 · 还缺 {missingCount} 题 ·{" "}
                  {canUseAi
                    ? "题库暂无就绪客观题（可勾选后用上方批量 AI 补全，或单点 AI 生题并采用）"
                    : `题库暂无就绪客观题（${NO_CHAPTER_AI_HINT}）`}
                </span>
                {renderAiTriggerButton("AI 生题并采用")}
              </>
            ) : unusedCandidates.length > 0 ? (
              <>
                <span className="text-amber-800 dark:text-amber-200">
                  空位 · 还缺 {missingCount} 题（题库还有 {unusedCandidates.length}{" "}
                  道候选题可补入，也可勾选后用上方 AI 补全）
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label={`从题库补入「${rec.knowledge_point_title}」题目`}
                    disabled={busy}
                    onClick={() => onFillEmptyFromBank(rec.knowledge_point_id)}
                  >
                    <Plus /> 从题库补入
                  </Button>
                  {rec.needs_ai_generation && renderAiTriggerButton("去 AI 补题")}
                </div>
              </>
            ) : (
              <>
                <span className="text-amber-800 dark:text-amber-200">
                  {showSingleAiSupplement
                    ? canUseAi
                      ? `空位 · 还缺 ${missingCount} 题（当前题库仅有 ${effectiveBankTotal} 道就绪题，少于设定题数，可用上方批量 AI 补全或单点去 AI 补题）`
                      : `空位 · 还缺 ${missingCount} 题 · 当前题库仅有 ${effectiveBankTotal} 道就绪题（${NO_CHAPTER_AI_HINT}）`
                    : `空位 · 还缺 ${missingCount} 题（可勾选本知识点后用上方批量 AI 补全）`}
                </span>
                {showSingleAiSupplement && renderAiTriggerButton("去 AI 补题")}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export interface BatchAiReviewGroupRowProps {
  group: BatchEditableGroup;
  busy: boolean;
  retrying: boolean;
  submitting: boolean;
  onRetryGroup: (group: BatchEditableGroup) => void;
  onUpdateDraft: (
    kpId: number,
    tempId: string,
    updater: (draft: EditableAiDraft) => EditableAiDraft,
  ) => void;
  onUpdateOption: (kpId: number, tempId: string, optIndex: number, nextValue: string) => void;
}

export const BatchAiReviewGroupRow = memo(function BatchAiReviewGroupRow({
  group,
  busy,
  retrying,
  submitting,
  onRetryGroup,
  onUpdateDraft,
  onUpdateOption,
}: BatchAiReviewGroupRowProps) {
  const chosenCount = group.drafts.filter((d) => d.selected).length;
  const totalForKp = group.existingDraftCount + chosenCount;

  const groupValidationErrors = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const draft of group.drafts) {
      map.set(draft.temp_id, draft.selected ? validateAndNormalizeDraft(draft).error : null);
    }
    return map;
  }, [group.drafts]);

  return (
    <section className="space-y-2.5 rounded-xl border bg-background p-3.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-foreground">{group.knowledge_point_title}</span>
        <Badge
          variant="secondary"
          className="max-w-full h-auto min-h-5 whitespace-normal break-words px-1.5 text-[10px] tabular-nums"
        >
          第 {pageRanges(group.rec.pages)} 页
        </Badge>
        <span className="text-muted-foreground tabular-nums">
          当前已配 {group.existingDraftCount} 题 · 空位缺 {group.missingCount} 题 · 已选新题{" "}
          {chosenCount} 道（合并共 {totalForKp} / 5 题）
        </span>
        {group.error && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="ml-auto"
            disabled={busy}
            onClick={() => onRetryGroup(group)}
          >
            <RefreshCw /> {retrying ? "重试中…" : "重试此知识点"}
          </Button>
        )}
      </div>

      {group.error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/[0.04] px-2.5 py-2 text-xs text-destructive"
        >
          {group.error}
        </p>
      ) : group.drafts.length === 0 ? (
        <p className="text-muted-foreground">本知识点未返回可用草稿。</p>
      ) : (
        group.drafts.map((draft, idx) => {
          const validationError = groupValidationErrors.get(draft.temp_id) ?? null;
          return (
            <div
              key={draft.temp_id}
              className={`space-y-2 rounded-lg border p-3 transition-colors ${
                validationError
                  ? "border-destructive bg-destructive/[0.03]"
                  : draft.selected
                    ? "border-primary/45 bg-background"
                    : "border-border/70 bg-muted/20 opacity-70"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Checkbox
                  aria-label={`勾选「${group.knowledge_point_title}」草稿 ${idx + 1}`}
                  checked={draft.selected}
                  disabled={submitting || (!draft.selected && chosenCount >= group.missingCount)}
                  onCheckedChange={(v) =>
                    onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                      ...d,
                      selected: Boolean(v),
                    }))
                  }
                />
                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                  {objectiveKindLabel(draft.kind)}
                </Badge>
                <Input
                  aria-label={`「${group.knowledge_point_title}」草稿 ${idx + 1} 标题`}
                  className="h-7 min-w-40 flex-1 text-xs font-medium"
                  value={draft.title}
                  disabled={submitting}
                  onChange={(e) =>
                    onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                      ...d,
                      title: e.target.value,
                    }))
                  }
                />
              </div>

              {validationError && (
                <p role="alert" className="text-[11px] font-medium text-destructive">
                  {validationError}
                </p>
              )}

              <div className="space-y-1">
                <Label
                  htmlFor={`batch-prompt-${draft.temp_id}`}
                  className="text-[11px] text-muted-foreground"
                >
                  题干
                </Label>
                <Textarea
                  id={`batch-prompt-${draft.temp_id}`}
                  rows={2}
                  className="min-h-0 text-xs leading-relaxed"
                  disabled={submitting}
                  value={draft.prompt}
                  onChange={(e) =>
                    onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                      ...d,
                      prompt: e.target.value,
                    }))
                  }
                />
              </div>

              {(draft.kind === "single_choice" || draft.kind === "multiple_choice") &&
                draft.options.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[11px] text-muted-foreground">选项与参考答案</span>
                    {draft.options.map((opt, optIdx) => {
                      const trimmedOpt = opt.trim();
                      const isCorrect =
                        trimmedOpt.length > 0 &&
                        (draft.kind === "single_choice"
                          ? typeof draft.answer === "string" && draft.answer.trim() === trimmedOpt
                          : Array.isArray(draft.answer) &&
                            draft.answer.some((a) => String(a).trim() === trimmedOpt));
                      return (
                        <div key={optIdx} className="flex items-center gap-2">
                          <Checkbox
                            aria-label={`「${group.knowledge_point_title}」草稿 ${idx + 1} 选项 ${optIdx + 1} 设为正确答案`}
                            checked={isCorrect}
                            disabled={submitting || trimmedOpt.length === 0}
                            onCheckedChange={(checked) =>
                              onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => {
                                if (d.kind === "single_choice") {
                                  return { ...d, answer: checked ? opt : "" };
                                }
                                const curr = Array.isArray(d.answer) ? d.answer : [];
                                const nextAns = checked
                                  ? Array.from(
                                      new Set([
                                        ...curr.filter((a) => a.trim() !== trimmedOpt),
                                        opt,
                                      ]),
                                    )
                                  : curr.filter((a) => a.trim() !== trimmedOpt);
                                return { ...d, answer: nextAns };
                              })
                            }
                          />
                          <Input
                            aria-label={`「${group.knowledge_point_title}」草稿 ${idx + 1} 选项 ${optIdx + 1}`}
                            className="h-7 flex-1 text-xs"
                            disabled={submitting}
                            value={opt}
                            onChange={(e) =>
                              onUpdateOption(
                                group.knowledge_point_id,
                                draft.temp_id,
                                optIdx,
                                e.target.value,
                              )
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

              {draft.kind === "boolean" && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">参考答案：</span>
                  <Button
                    type="button"
                    size="xs"
                    variant={draft.answer === true ? "default" : "outline"}
                    disabled={submitting}
                    onClick={() =>
                      onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                        ...d,
                        answer: true,
                      }))
                    }
                  >
                    正确
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant={draft.answer === false ? "default" : "outline"}
                    disabled={submitting}
                    onClick={() =>
                      onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                        ...d,
                        answer: false,
                      }))
                    }
                  >
                    错误
                  </Button>
                </div>
              )}

              {draft.kind === "fill" && (
                <div className="space-y-1">
                  <Label
                    htmlFor={`batch-ans-${draft.temp_id}`}
                    className="text-[11px] text-muted-foreground"
                  >
                    参考答案（多个同义答案请按每行一个填写）
                  </Label>
                  <Textarea
                    id={`batch-ans-${draft.temp_id}`}
                    rows={2}
                    className="min-h-0 text-xs leading-relaxed"
                    disabled={submitting}
                    value={
                      Array.isArray(draft.answer)
                        ? draft.answer.join("\n")
                        : String(draft.answer ?? "")
                    }
                    onChange={(e) => {
                      const rawVal = e.target.value;
                      onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                        ...d,
                        answer: rawVal.includes("\n") ? rawVal.split(/\r?\n/) : rawVal,
                      }));
                    }}
                  />
                </div>
              )}

              <div className="space-y-1">
                <Label
                  htmlFor={`batch-exp-${draft.temp_id}`}
                  className="text-[11px] text-muted-foreground"
                >
                  题目解析
                </Label>
                <Textarea
                  id={`batch-exp-${draft.temp_id}`}
                  rows={2}
                  className="min-h-0 text-xs leading-relaxed"
                  disabled={submitting}
                  value={draft.explanation}
                  onChange={(e) =>
                    onUpdateDraft(group.knowledge_point_id, draft.temp_id, (d) => ({
                      ...d,
                      explanation: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
          );
        })
      )}
    </section>
  );
});
