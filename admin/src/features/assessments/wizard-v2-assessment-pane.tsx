import { useAuthoringFlow } from "./authoring-flow";
import { DrawSettings, PreviewActions } from "./activity-preview-tools";
import { matchesQuestionKind, QuestionKindSelect } from "@/components/question-kind-select";
import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Code2,
  LoaderCircle,
  Minus,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { Empty, Pager } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { codingTypeLabels, type CodingType } from "@/features/questions/types";
import type {
  ActivityAssemblyCategory,
  ActivityDifficultyFilter,
  ActivityInventoryPoint,
  ActivityPreviewQuestion,
  CourseStudioJob,
} from "@/lib/course-studio-api";
import type { QuestionCandidate } from "@/lib/types";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { cn } from "cn";
import { DraftQuestionDetail } from "./activity-draft-review-dialog";
import { sortPracticeSelection } from "./assessment-fill";
import {
  AssessmentOpenSlots,
  AssessmentPaperSummary,
  usePaperConfirmation,
  type AssessmentPaper,
} from "./assessment-paper-preview";
import {
  allocateStudioCounts,
  estimateActivityMinutes,
  formatMixBreakdown,
  QTypeTag,
  QuestionMixBar,
  QuestionMixRecipeControl,
  STUDIO_OBJ_KEYS,
  type StudioMixPresetKey,
  type StudioMixRatios,
  type StudioObjectiveKey,
  type PracticeCounts,
} from "./studio-v2-shared";
import {
  ASSESSMENT_PRESETS,
  CODING_SLOTS,
  CompactPager,
  estimateMinutesFromQuotas,
  FillRunningBanner,
  PROGRAMMING_PRESETS,
  QuotaBlocks,
  RightToolbarTabs,
  SLOT_LABELS,
  TierOptionCard,
  type AssessmentTierKey,
  type CodingSlotKey,
  type ProgrammingTierKey,
  type QuotaRowView,
} from "./wizard-v2-shared-ui";

export type { AssessmentPaper } from "./assessment-paper-preview";
export type FixedRightTab = "paper" | "blueprint" | "picker" | "custom" | "review";

export interface AssessmentFillPlan {
  objectiveCounts: PracticeCounts;
  objectiveTotal: number;
  codingCounts: Record<CodingSlotKey, number>;
  codingTotal: number;
  total: number;
}

export interface FixedLeftRailProps {
  paper?: AssessmentPaper;
  category: Exclude<ActivityAssemblyCategory, "objective_practice">;
  isColdStart: boolean;
  isExistingFixedPaper: boolean;
  reassembleOpen: boolean;
  reassembled: boolean;
  eligibleCount: number;
  avoidedCount: number;
  avoidedReasonSummary: string;
  selectedQuestionIds: readonly string[];
  selectedKindSummary: readonly [string, number][];
  selectedMinutes: number;
  selectedKpCount: number;
  totalTargetCount: number;
  totalGap: number;
  quotas: Record<string, number>;
  quotaRows: readonly QuotaRowView[];
  splitCoding: boolean;
  assessmentTier: AssessmentTierKey;
  programmingTier: ProgrammingTierKey;
  rightTab: FixedRightTab;
  isChapterFillRunning: boolean;
  runningCount: number;
  draftCount: number;
  activeJobs: readonly CourseStudioJob[];
  fillPreset: StudioMixPresetKey;
  fillRatios: StudioMixRatios;
  fillSingleHitZero: boolean;
  fillDiff: "易" | "中" | "难";
  fillSubmitting: boolean;
  assessmentFillPlan: AssessmentFillPlan;
  codingFillCounts: Record<CodingSlotKey, number>;
  onSelectAssessmentPreset: (key: Exclude<AssessmentTierKey, "custom">) => void;
  onSelectProgrammingPreset: (key: Exclude<ProgrammingTierKey, "custom">) => void;
  onToggleReassemble: () => void;
  onToggleCustomView: () => void;
  onFillPresetChange: (preset: StudioMixPresetKey, ratios?: StudioMixRatios) => void;
  onFillCustomFieldChange: (field: Exclude<StudioObjectiveKey, "single">, value: number) => void;
  onFillDiffChange: (diff: "易" | "中" | "难") => void;
  onCodingFillCountChange: (slot: CodingSlotKey, value: number) => void;
  onSubmitAiFill: () => void;
  onOpenFullAiDialog: () => void;
}

export function FixedActivityLeftRail({
  paper,
  category,
  isColdStart,
  isExistingFixedPaper,
  reassembleOpen,
  reassembled,
  eligibleCount,
  avoidedCount,
  avoidedReasonSummary,
  selectedQuestionIds,
  selectedKindSummary,
  selectedMinutes,
  selectedKpCount,
  totalTargetCount,
  totalGap,
  quotas,
  quotaRows,
  splitCoding,
  assessmentTier,
  programmingTier,
  rightTab,
  isChapterFillRunning,
  runningCount,
  draftCount,
  activeJobs,
  fillPreset,
  fillRatios,
  fillSingleHitZero,
  fillDiff,
  fillSubmitting,
  assessmentFillPlan,
  codingFillCounts,
  onSelectAssessmentPreset,
  onSelectProgrammingPreset,
  onToggleReassemble,
  onToggleCustomView,
  onFillPresetChange,
  onFillCustomFieldChange,
  onFillDiffChange,
  onCodingFillCountChange,
  onSubmitAiFill,
  onOpenFullAiDialog,
}: FixedLeftRailProps) {
  const flow = useAuthoringFlow();
  const isAssessment = category === "assessment";
  const quotaModeActive = !isExistingFixedPaper || reassembleOpen || reassembled;
  const locked = !!paper && (paper.busy || paper.generating > 0 || isChapterFillRunning || fillSubmitting);
  const { confirm, dialog } = usePaperConfirmation(locked);
  const [recipeOpen, setRecipeOpen] = useState(false);
  const showFillBlock =
    !flow && !isChapterFillRunning && quotaModeActive && (isAssessment ? assessmentFillPlan.total > 0 : isColdStart || totalGap > 0);
  const compactCards = isAssessment && showFillBlock && fillPreset === "custom";

  const codingFillTotal =
    codingFillCounts.fill_code + codingFillCounts.debug + codingFillCounts.design;

  function selectAssessmentPreset(key: Exclude<AssessmentTierKey, "custom">) {
    if (key === assessmentTier || locked) return;
    if (!paper?.drafts.length || isColdStart) {
      onSelectAssessmentPreset(key);
      return;
    }
    confirm({
      title: "切换方案并重新组卷？",
      description: `重抽会替换当前题单，${paper.drafts.length} 道待审题仍保留在本章草稿中。`,
      label: "切换方案",
      execute: () => onSelectAssessmentPreset(key),
    });
  }

  return (
    <div className={cn("flex flex-col", compactCards ? "gap-2" : "gap-3")}>
      {dialog}
      <div className="space-y-0.5">
        <h3 className="text-base font-semibold leading-snug text-foreground">
          {isAssessment ? "这次测验考几题？" : "这次编程练习做几题？"}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {!quotaModeActive ? (
            `当前题单共 ${selectedQuestionIds.length} 题，可直接原样保存或右侧微调`
          ) : isColdStart ? (
            isAssessment
              ? `本章暂无可直接选用的测验题，AI 新题审核通过后即可发布。${avoidedCount > 0 ? `已自动避开 ${avoidedCount} 道（${avoidedReasonSummary}）` : ""}`
              : `本章还没有编程题，先让 AI 出题，审核后就能发布${avoidedCount > 0 ? ` · 已自动避开 ${avoidedCount} 道（${avoidedReasonSummary}）` : ""}`
          ) : (
            <>
              本章 <strong className="font-medium text-foreground tabular-nums">{eligibleCount}</strong> 题可用
              {avoidedCount > 0 ? ` · 已自动避开 ${avoidedCount} 道（${avoidedReasonSummary}）` : ""}
            </>
          )}
        </p>
      </div>

      {isExistingFixedPaper && !reassembled && !reassembleOpen ? (
        <div className="space-y-3 rounded-lg border border-border bg-card p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground tabular-nums">
              现有题单 ({selectedQuestionIds.length} 题)
            </span>
            {selectedMinutes > 0 && (
              <span className="text-xs text-muted-foreground tabular-nums">
                约 {selectedMinutes} 分钟
              </span>
            )}
          </div>
          {selectedKindSummary.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selectedKindSummary.map(([label, count]) => (
                <Badge key={label} variant="secondary" className="h-5 px-2 text-xs tabular-nums">
                  {label} {count}
                </Badge>
              ))}
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            可在右侧直接换题、调序或手动增删；如需按新题量重抽整卷或补题，可展开重新组卷。
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={reassembleOpen}
            className="w-full"
            disabled={locked}
            onClick={onToggleReassemble}
          >
            <SlidersHorizontal aria-hidden="true" />
            重新按配额组卷
          </Button>
        </div>
      ) : (
        <>
          {isExistingFixedPaper && !reassembled && (
            <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              <span>重新按配额组卷中</span>
              <button
                type="button"
                aria-expanded={reassembleOpen}
                disabled={locked}
                onClick={onToggleReassemble}
                className="font-medium text-foreground hover:underline"
              >
                收起重新组卷
              </button>
            </div>
          )}

          {isAssessment ? (
            <>
              {assessmentTier === "custom" && (
                <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                  <span>已自定义 · {totalTargetCount} 题</span>
                  <button
                    type="button"
                    className="font-medium text-foreground hover:underline"
                    disabled={locked}
                    onClick={() => selectAssessmentPreset("standard")}
                  >
                    恢复标准
                  </button>
                </div>
              )}

              <fieldset
                disabled={locked}
                role="radiogroup"
                aria-label="测验题量方案"
                className={cn("flex min-w-0 flex-col disabled:opacity-60", compactCards ? "gap-1.5" : "gap-2")}
              >
                {ASSESSMENT_PRESETS.map((preset) => {
                  const selected = assessmentTier === preset.key;
                  const useRecipeCounts =
                    isColdStart && selected && fillPreset !== "match_paper";
                  const objTotal =
                    (preset.quotas.single_choice ?? 0)
                    + (preset.quotas.multiple_choice ?? 0)
                    + (preset.quotas.boolean ?? 0)
                    + (preset.quotas.fill ?? 0);
                  const codingCnt = preset.quotas.python ?? 0;
                  const effectiveObj = useRecipeCounts
                    ? allocateStudioCounts(objTotal, fillRatios, STUDIO_OBJ_KEYS)
                    : {
                        single: preset.quotas.single_choice ?? 0,
                        multiple: preset.quotas.multiple_choice ?? 0,
                        true_false: preset.quotas.boolean ?? 0,
                        fill_blank: preset.quotas.fill ?? 0,
                      };
                  const presetTotal = objTotal + codingCnt;
                  const mins = estimateActivityMinutes({
                    ...effectiveObj,
                    coding: codingCnt,
                  });

                  let statusKind: "ready" | "warn" | "cold";
                  let statusText: string;
                  if (selected && paper) {
                    const gap = paper.emptySlots.length;
                    statusKind = gap > 0 ? "warn" : "ready";
                    const progress = gap > 0 ? `还差 ${gap} 题`
                      : paper.generating > 0 ? "正在出题"
                      : paper.drafts.length ? `${paper.drafts.length} 题待审` : "已选齐";
                    statusText = `${progress} · 约 ${mins} 分钟`;
                  } else if (isColdStart) {
                    statusKind = "cold";
                    statusText = `需先出 ${presetTotal} 题`;
                  } else {
                    const gapForPreset = (
                      ["single_choice", "multiple_choice", "boolean", "fill", "python"] as const
                    ).reduce((sum, slot) => {
                      const need = preset.quotas[slot] ?? 0;
                      const avail =
                        slot === "python" && splitCoding
                          ? quotaRows
                              .filter((r) => CODING_SLOTS.includes(r.slot as CodingSlotKey))
                              .reduce((s, r) => s + r.avail, 0)
                          : (quotaRows.find((r) => r.slot === slot)?.avail ?? 0);
                      return sum + Math.max(0, need - avail);
                    }, 0);
                    if (gapForPreset === 0) {
                      statusKind = "ready";
                      statusText = `题库够用 · 约 ${mins} 分钟`;
                    } else {
                      statusKind = "warn";
                      statusText = `题库差 ${gapForPreset} 题 · 约 ${mins} 分钟`;
                    }
                  }

                  return (
                    <TierOptionCard
                      key={preset.key}
                      selected={selected}
                      compact={compactCards}
                      numberText={presetTotal}
                      unitText="题"
                      name={preset.name}
                      recommended={preset.recommended}
                      description={formatMixBreakdown(effectiveObj, codingCnt)}
                      statusKind={statusKind}
                      statusText={statusText}
                      onSelect={() => selectAssessmentPreset(preset.key)}
                    />
                  );
                })}
              </fieldset>

              <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                <span className="text-muted-foreground tabular-nums">
                  已选 {selectedKpCount} 个知识点
                </span>
                <button
                  type="button"
                  disabled={locked}
                  onClick={onToggleCustomView}
                  className="inline-flex h-6 items-center gap-0.5 whitespace-nowrap font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>{rightTab === "custom" ? "返回试卷视图" : "自己定题型和题量"}</span>
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div
                role="radiogroup"
                aria-label="编程练习题量方案"
                className="flex flex-col gap-2"
              >
                {PROGRAMMING_PRESETS.map((preset) => {
                  const total = preset.quotas.python ?? 0;
                  const mins = estimateActivityMinutes({ coding: total });
                  const gap = Math.max(0, total - eligibleCount);
                  const descParts = CODING_SLOTS.filter((s) => (preset.quotas[s] ?? 0) > 0).map(
                    (s) => `${SLOT_LABELS[s]} ${preset.quotas[s]}`,
                  );
                  return (
                    <TierOptionCard
                      key={preset.key}
                      selected={programmingTier === preset.key}
                      numberText={total}
                      unitText="题"
                      name={preset.name}
                      recommended={preset.recommended}
                      description={descParts.join(" · ") || `${total} 道编程题`}
                      statusKind={isColdStart ? "cold" : gap > 0 ? "warn" : "ready"}
                      statusText={
                        isColdStart
                          ? `需先出 ${total} 题`
                          : gap > 0
                            ? `还差 ${gap} 题 · 约 ${mins} 分钟`
                            : `题库够用 · 约 ${mins} 分钟`
                      }
                      onSelect={() => onSelectProgrammingPreset(preset.key)}
                    />
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                <span className="text-muted-foreground tabular-nums">
                  已选 {selectedKpCount} 个知识点 · 目标 {totalTargetCount} 题
                </span>
                <button
                  type="button"
                  onClick={onToggleCustomView}
                  className="inline-flex h-6 items-center gap-0.5 whitespace-nowrap font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>{rightTab === "custom" ? "返回题单视图" : "调整知识点与子类"}</span>
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </>
      )}

      {isChapterFillRunning && paper ? (
        <div className="flex gap-2 rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed" role="status">
          <LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {paper.generating > 0
            ? `本轮已生成 ${paper.batch?.created ?? 0} / ${paper.generating} 道，完成后可在试卷预览中审核。`
            : "本章有出题任务正在进行，完成后可继续补题。"}
        </div>
      ) : isChapterFillRunning ? (
        <FillRunningBanner
          runningCount={runningCount}
          draftCount={draftCount}
          activeJobs={activeJobs}
          compact
        />
      ) : showFillBlock ? (
        isAssessment ? (
          <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">AI 补测验专用题</span>
              <div className="flex items-center gap-1.5">
                <SelectField
                  aria-label="补题目标难度"
                  className="h-6.5 w-20 bg-background text-xs"
                  value={fillDiff}
                  disabled={locked || fillSubmitting}
                  onValueChange={(v) => onFillDiffChange(v as "易" | "中" | "难")}
                >
                  <option value="易">难度：易</option>
                  <option value="中">难度：中</option>
                  <option value="难">难度：难</option>
                </SelectField>
                <button
                  type="button"
                  disabled={locked || fillSubmitting}
                  onClick={onOpenFullAiDialog}
                  className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                >
                  另出题到题库
                </button>
              </div>
            </div>

            {assessmentFillPlan.objectiveTotal > 0 && (
              <button
                type="button"
                className="flex w-full items-center justify-between gap-1 text-xs font-medium"
                aria-expanded={recipeOpen}
                disabled={locked}
                onClick={() => setRecipeOpen((prev) => !prev)}
              >
                {fillPreset === "match_paper" ? "按试卷空位补齐" : "按指定比例补题"}
                <span className="inline-flex items-center gap-0.5 text-muted-foreground">
                  调整题型
                  {recipeOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                </span>
              </button>
            )}
            {assessmentFillPlan.objectiveTotal > 0 && (recipeOpen ? (
              <QuestionMixRecipeControl
                includeMatchPaper
                preset={fillPreset}
                ratios={fillPreset === "match_paper" ? assessmentFillPlan.objectiveCounts : fillRatios}
                totalObjectiveCount={assessmentFillPlan.objectiveTotal}
                codingCount={assessmentFillPlan.codingTotal}
                disabled={locked || fillSubmitting}
                singleHitZeroHint={fillSingleHitZero}
                onSelectPreset={onFillPresetChange}
                onChangeCustomField={onFillCustomFieldChange}
              />
            ) : (
              <div className="space-y-1.5">
                <QuestionMixBar counts={assessmentFillPlan.objectiveCounts} codingCount={assessmentFillPlan.codingTotal} />
                <p className="text-xs text-muted-foreground tabular-nums">
                  {formatMixBreakdown(assessmentFillPlan.objectiveCounts, assessmentFillPlan.codingTotal)}
                </p>
              </div>
            ))}

            {assessmentFillPlan.codingTotal > 0 && assessmentFillPlan.objectiveTotal === 0 && (
              <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Code2 className="size-3.5" aria-hidden="true" />
                  需补充测验专用编程题
                </span>
                <span className="font-semibold tabular-nums">
                  {assessmentFillPlan.codingTotal} 题
                </span>
              </div>
            )}

            {assessmentFillPlan.codingTotal > 12 && (
              <p className="text-xs text-destructive">
                单次 AI 编程补题上限为 12 道，请先在「自己定题型和题量」中调小编程题目标。
              </p>
            )}

            <Button
              type="button"
              size="sm"
              variant="default"
              className="w-full"
              disabled={
                locked || fillSubmitting
                || assessmentFillPlan.total <= 0
                || assessmentFillPlan.codingTotal > 12
              }
              onClick={onSubmitAiFill}
            >
              {fillSubmitting ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Sparkles aria-hidden="true" />
              )}
              {fillSubmitting
                ? "正在提交补题任务…"
                : `开始 AI 补 ${assessmentFillPlan.total} 道测验题`}
            </Button>
            <p className="text-xs text-muted-foreground">
              仅生成新题，保留已选题。待审题占位，审核通过后才能发布。
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">AI 补充编程题</span>
              <SelectField
                aria-label="编程补题目标难度"
                className="h-6.5 w-20 bg-background text-xs"
                value={fillDiff}
                disabled={fillSubmitting}
                onValueChange={(v) => onFillDiffChange(v as "易" | "中" | "难")}
              >
                <option value="易">难度：易</option>
                <option value="中">难度：中</option>
                <option value="难">难度：难</option>
              </SelectField>
            </div>
            <div className="space-y-1.5">
              {CODING_SLOTS.map((slot) => {
                const count = codingFillCounts[slot] ?? 0;
                return (
                  <div
                    key={slot}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 text-foreground">
                      <Code2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {SLOT_LABELS[slot]}
                    </span>
                    <div className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        disabled={fillSubmitting || count <= 0}
                        aria-label={`减少${SLOT_LABELS[slot]}补题数`}
                        onClick={() => onCodingFillCountChange(slot, Math.max(0, count - 1))}
                      >
                        <Minus aria-hidden="true" />
                      </Button>
                      <span className="min-w-5 text-center font-semibold tabular-nums">
                        {count}
                      </span>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        disabled={fillSubmitting || codingFillTotal >= 12}
                        aria-label={`增加${SLOT_LABELS[slot]}补题数`}
                        onClick={() => onCodingFillCountChange(slot, Math.min(10, count + 1))}
                      >
                        <Plus aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">
              自动生成公开样例与盲解验题，单次上限 12 题（当前 {codingFillTotal} 题）。
            </p>
            <Button
              type="button"
              size="sm"
              variant={isColdStart ? "default" : "outline"}
              className="w-full"
              disabled={fillSubmitting || codingFillTotal <= 0 || codingFillTotal > 12}
              onClick={onSubmitAiFill}
            >
              {fillSubmitting ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Sparkles aria-hidden="true" />
              )}
              {fillSubmitting ? "正在提交…" : `开始 AI 补 ${codingFillTotal} 道编程题`}
            </Button>
          </div>
        )
      ) : null}

      {/* Keep quotas info available for programming non-fill adjustments */}
      {!isAssessment && quotaModeActive && !showFillBlock && splitCoding && (
        <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          细分子类：程序填空 {quotas.fill_code ?? 0} · 程序改错 {quotas.debug ?? 0} · 程序设计{" "}
          {quotas.design ?? 0}
        </div>
      )}
    </div>
  );
}

export interface FixedRightCanvasProps {
  estimatedMinutes?: number;
  paper?: AssessmentPaper;
  courseId: number;
  category: ActivityAssemblyCategory;
  rightTab: FixedRightTab;
  isColdStart: boolean;
  quotaModeActive: boolean;
  isChapterFillRunning: boolean;
  draftCount: number;
  assessmentOnly: boolean;
  difficulty: ActivityDifficultyFilter;
  splitCoding: boolean;
  includeUntagged: boolean;
  untaggedReady: number;
  points: readonly ActivityInventoryPoint[];
  selectedKpIds: readonly number[];
  eligibleAll: readonly QuestionCandidate[];
  candidateById: ReadonlyMap<string, QuestionCandidate>;
  extraQuestionsById: ReadonlyMap<string, ActivityPreviewQuestion>;
  selectedQuestionIds: readonly string[];
  quotas: Record<string, number>;
  quotaRows: readonly QuotaRowView[];
  fillPreset: StudioMixPresetKey;
  fillRatios: StudioMixRatios;
  fillSubmitting: boolean;
  assembling: boolean;
  reviewNode: ReactNode;
  onSelectTab: (tab: FixedRightTab) => void;
  onAssessmentOnlyChange: (checked: boolean) => void;
  onDifficultyChange: (diff: ActivityDifficultyFilter) => void;
  onSplitCodingChange: (checked: boolean) => void;
  onIncludeUntaggedChange: (checked: boolean) => void;
  onToggleKp: (kpId: number, checked: boolean) => void;
  onSelectAllKps: () => void;
  onClearAllKps: () => void;
  onQuotaChange: (slot: string, value: number) => void;
  onAutoAssemble: (reroll: boolean) => void;
  onFillUncoveredKps: (uncoveredKpIds: number[]) => void;
  onOpenSwapDialog: (index: number) => void;
  onMoveSelectedQuestion: (index: number, dir: -1 | 1) => void;
  onReorderPractice: (ids: string[]) => void;
  onToggleQuestionInPaper: (qid: string) => void;
  onClearSelectedQuestions: () => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}

export function FixedActivityRightCanvas({
  estimatedMinutes,
  paper,
  courseId,
  category,
  rightTab: requestedTab,
  isColdStart,
  quotaModeActive,
  isChapterFillRunning,
  draftCount,
  assessmentOnly,
  difficulty,
  splitCoding,
  includeUntagged,
  untaggedReady,
  points,
  selectedKpIds,
  eligibleAll,
  candidateById,
  extraQuestionsById,
  selectedQuestionIds,
  quotas,
  quotaRows,
  fillSubmitting,
  assembling,
  reviewNode,
  onSelectTab,
  onAssessmentOnlyChange,
  onDifficultyChange,
  onSplitCodingChange,
  onIncludeUntaggedChange,
  onToggleKp,
  onSelectAllKps,
  onClearAllKps,
  onQuotaChange,
  onAutoAssemble,
  onFillUncoveredKps,
  onOpenSwapDialog,
  onMoveSelectedQuestion,
  onReorderPractice,
  onToggleQuestionInPaper,
  onClearSelectedQuestions,
  onOpenCoursewarePage,
}: FixedRightCanvasProps) {
  const flow = useAuthoringFlow();
  const isAssessment = category === "assessment";
  const rightTab = paper && requestedTab === "blueprint" ? "paper" : requestedTab;
  const locked = !!paper && (paper.busy || paper.generating > 0 || isChapterFillRunning || fillSubmitting || assembling);
  const { confirm, dialog } = usePaperConfirmation(locked);
  // Mixed rows retain their displayed positions through approval. The existing
  // move and swap callbacks index only the ready questions.
  const paperQuestionIds = paper?.order ?? selectedQuestionIds;
  const draftById = new Map(paper?.drafts.map((item) => [item.id, item]));
  const readyIndexById = new Map(selectedQuestionIds.map((id, index) => [id, index]));
  const fixedPractice = category === "objective_practice";
  const sortable = useMemo(() => {
    const rows = new Map<string, QuestionCandidate | ActivityPreviewQuestion>();
    if (fixedPractice) {
      for (const q of eligibleAll) rows.set(q.id, q);
      for (const [id, q] of extraQuestionsById) {
        if (!candidateById.has(id)) rows.set(id, q);
      }
    }
    return rows;
  }, [fixedPractice, eligibleAll, extraQuestionsById, candidateById]);
  const sortableCount = selectedQuestionIds.filter((id) => sortable.has(id)).length;
  const previewCount = isAssessment && paper && quotaModeActive
    ? Math.max(paper.target, paperQuestionIds.length)
    : paperQuestionIds.length;
  const [showAnswers, setShowAnswers] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [kpSearch, setKpSearch] = useState("");
  const [poolSearch, setPoolSearch] = useState("");
  const [poolKind, setPoolKind] = useState("all");
  const [poolPoint, setPoolPoint] = useState<number | null>(null);
  const [poolPage, setPoolPage] = useState(1);
  const [poolPageSize, setPoolPageSize] = useState(DEFAULT_PAGE_SIZE);
  const poolEligible = useMemo(
    () => flow && difficulty !== "all" ? eligibleAll.filter(q => q.difficulty === difficulty) : eligibleAll,
    [flow, difficulty, eligibleAll],
  );

  const showReviewTab = !flow && !isChapterFillRunning && (paper || draftCount > 0 || rightTab === "review");
  const selectedKpSet = useMemo(() => new Set(selectedKpIds), [selectedKpIds]);
  const kpTitleById = useMemo(() => new Map(points.map((p) => [p.id, p.title])), [points]);

  const totalTargetCount = useMemo(
    () => quotaRows.reduce((s, r) => s + r.need, 0),
    [quotaRows],
  );
  const targetMinutes = useMemo(
    () => estimatedMinutes ?? estimateMinutesFromQuotas(quotas, splitCoding),
    [estimatedMinutes, quotas, splitCoding],
  );

  // The programming practice blueprint remains separate from the assessment paper.
  const blueprintData = useMemo(() => {
    const rawObj = {
      single: quotas.single_choice ?? 0,
      multiple: quotas.multiple_choice ?? 0,
      true_false: quotas.boolean ?? 0,
      fill_blank: quotas.fill ?? 0,
    };
    const codingCount = splitCoding
      ? (quotas.fill_code ?? 0) + (quotas.debug ?? 0) + (quotas.design ?? 0)
      : (quotas.python ?? 0);
    return { objCounts: rawObj, codingCount, total: totalTargetCount, mins: targetMinutes };
  }, [quotas, splitCoding, totalTargetCount, targetMinutes]);

  // Knowledge coverage check for assessment paper (HI-21)
  const coverage = useMemo(() => {
    if (!isAssessment || selectedQuestionIds.length === 0 || points.length === 0) return null;
    const enabledKps = points.filter((p) => selectedKpSet.has(p.id));
    if (enabledKps.length === 0) return null;
    const counts = new Map<number, number>();
    for (const kp of enabledKps) counts.set(kp.id, 0);
    for (const qid of selectedQuestionIds) {
      const q = candidateById.get(qid) ?? extraQuestionsById.get(qid);
      if (!q) continue;
      for (const kid of q.knowledge_point_ids) {
        if (counts.has(kid)) counts.set(kid, (counts.get(kid) ?? 0) + 1);
      }
    }
    const covered = enabledKps.filter((kp) => (counts.get(kp.id) ?? 0) > 0);
    const uncovered = enabledKps.filter((kp) => (counts.get(kp.id) ?? 0) === 0);
    return { total: enabledKps.length, covered, uncovered };
  }, [isAssessment, selectedQuestionIds, points, selectedKpSet, candidateById, extraQuestionsById]);

  const tabs = useMemo(() => {
    const list: { key: FixedRightTab; label: string; badge?: number; highlight?: boolean }[] = [];
    if (!flow && !paper && isColdStart && selectedQuestionIds.length === 0) {
      list.push({
        key: "blueprint",
        label: "练习结构蓝图",
        badge: blueprintData.total,
      });
      list.push({ key: "custom", label: "题型与知识点" });
    } else {
      list.push({
        key: "paper",
        label: isAssessment ? "试卷预览" : "已选题单",
        badge: previewCount,
      });
      list.push({
        key: "picker",
        label: isAssessment && !flow ? "手动选题" : "从题库挑题",
        badge: poolEligible.length,
      });
      if (flow || rightTab === "custom") {
        list.push({ key: "custom", label: "题型与知识点" });
      }
    }
    if (showReviewTab) {
      list.push({
        key: "review",
        label: paper ? "本章草稿" : "待审草稿",
        badge: draftCount,
        highlight: draftCount > 0,
      });
    }
    return list;
  }, [
    isColdStart,
    selectedQuestionIds.length,
    previewCount,
    paper,
    isAssessment,
    blueprintData.total,
    poolEligible.length,
    rightTab,
    showReviewTab,
    flow,
    draftCount,
  ]);

  const filteredPoints = useMemo(() => {
    const term = kpSearch.trim().toLowerCase();
    if (!term) return points;
    return points.filter((p) => `${p.title} ${p.section}`.toLowerCase().includes(term));
  }, [points, kpSearch]);

  const poolFiltered = useMemo(() => {
    const term = poolSearch.trim().toLowerCase();
    return poolEligible.filter((q) => {
      if (!matchesQuestionKind(poolKind, q)) return false;
      if (poolPoint && !q.knowledge_point_ids.includes(poolPoint)) return false;
      if (!term) return true;
      return `${q.title} ${q.prompt_preview ?? ""}`.toLowerCase().includes(term);
    });
  }, [poolEligible, poolKind, poolPoint, poolSearch]);

  const poolTotalPages = Math.max(1, Math.ceil(poolFiltered.length / poolPageSize));
  const safePoolPage = Math.min(poolPage, poolTotalPages);
  const poolStart = (safePoolPage - 1) * poolPageSize;
  const poolSlice = poolFiltered.slice(poolStart, poolStart + poolPageSize);

  function toggleExpanded(qid: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(qid)) next.delete(qid);
      else next.add(qid);
      return next;
    });
  }

  function assemble(reroll: boolean) {
    if (!paper?.drafts.length) {
      onAutoAssemble(reroll);
      return;
    }
    confirm({
      title: "从题库重新抽卷？",
      description: `将替换当前题单，${paper.drafts.length} 道待审题仍保留在本章草稿中。`,
      label: "确认重抽",
      execute: () => onAutoAssemble(reroll),
    });
  }

  function pickSlot(slot: string, pointId?: number | null) {
    setPoolPoint(pointId ?? null);
    setPoolKind(slot);
    setPoolSearch("");
    setPoolPage(1);
    onSelectTab("picker");
  }

  const rightSlot =
    flow && (rightTab === "paper" || rightTab === "picker") ? (
      <>
        <DrawSettings
          locked={locked || assembling}
          assessmentOnly={isAssessment ? assessmentOnly : undefined}
          onAssessmentOnlyChange={value => { setPoolPage(1); onAssessmentOnlyChange(value); }}
          difficulty={difficulty}
          onDifficultyChange={value => { setPoolPage(1); onDifficultyChange(value); }}
        />
        {rightTab === "paper" && (
          <PreviewActions
            redraw={!fixedPractice && quotaModeActive && !isColdStart ? {
              label: selectedQuestionIds.length > 0 ? "整套重抽" : "从题库抽题",
              disabled: locked || poolEligible.length === 0,
              busy: assembling,
              onClick: () => assemble(selectedQuestionIds.length > 0),
            } : undefined}
            showAnswers={showAnswers}
            onShowAnswers={setShowAnswers}
            hasQuestions={paperQuestionIds.length > 0}
          />
        )}
      </>
    ) : rightTab === "paper" || rightTab === "blueprint" ? (
      <>
        {isAssessment && (
          <label
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-foreground"
            title="默认开启：仅从标记为「测验专用」的题目中抽卷；取消勾选后也可混用本章未用于练习/随堂的通用题"
          >
            <Checkbox
              disabled={locked}
              checked={assessmentOnly}
              onCheckedChange={(checked: boolean) => onAssessmentOnlyChange(checked)}
            />
            <span className="whitespace-nowrap">仅用测验专用题</span>
          </label>
        )}
        <SelectField
          aria-label="命题难度筛选"
          disabled={locked}
          className="h-7 w-24 bg-background text-xs"
          value={difficulty}
          onValueChange={(v) => onDifficultyChange(v as ActivityDifficultyFilter)}
        >
          <option value="all">全部难度</option>
          <option value="易">难度：易</option>
          <option value="中">难度：中</option>
          <option value="难">难度：难</option>
        </SelectField>
        {rightTab === "paper" && !fixedPractice && quotaModeActive && !isColdStart && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked || assembling || eligibleAll.length === 0}
            onClick={() => assemble(selectedQuestionIds.length > 0)}
          >
            <RefreshCw className={assembling ? "animate-spin" : undefined} aria-hidden="true" />
            {!isAssessment && !selectedQuestionIds.length ? "自动抽卷" : "整套重抽"}
          </Button>
        )}
        {rightTab === "paper" && (
          <label className="hidden cursor-pointer items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
            <span>答案</span>
            <Switch
              size="sm"
              checked={showAnswers}
              aria-label="显示答案"
              onCheckedChange={(checked: boolean) => setShowAnswers(checked)}
            />
          </label>
        )}
      </>
    ) : rightTab === "custom" ? (
      <Button
        type="button"
        size="sm"
        disabled={locked || assembling}
        onClick={() => {
          if (poolEligible.length > 0) {
            assemble(false);
          } else {
            onSelectTab(!flow && !paper && isColdStart ? "blueprint" : "paper");
          }
        }}
      >
        {assembling ? (
          <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <Wand2 aria-hidden="true" />
        )}
        {poolEligible.length > 0 ? (flow ? "从题库抽题" : "按配额抽卷") : "完成"}
      </Button>
    ) : null;

  return (
    <>
      {dialog}
      <RightToolbarTabs
        tabs={tabs}
        activeKey={rightTab}
        onSelect={(key) => onSelectTab(key as FixedRightTab)}
        rightSlot={rightSlot}
      />

      <div key={rightTab} className="min-h-0 flex-1 overflow-y-auto p-4">
        {rightTab === "review" ? (
          reviewNode
        ) : rightTab === "blueprint" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="space-y-2 border-b border-border px-4 py-3">
              <QuestionMixBar
                counts={blueprintData.objCounts}
                codingCount={blueprintData.codingCount}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground tabular-nums">
                  {formatMixBreakdown(blueprintData.objCounts, blueprintData.codingCount) || "请设置目标题量"}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  共 {blueprintData.total} 题 · 约 {blueprintData.mins} 分钟
                </span>
              </div>
            </div>

            {blueprintData.codingCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs">
                <div className="flex items-center gap-2">
                  <QuotaBlocks codingCount={blueprintData.codingCount} planned={false} />
                  <span className="font-medium text-foreground">
                    {blueprintData.codingCount} 道 Python 编程题
                  </span>
                </div>
                <span className="text-muted-foreground">出题时自动运行沙箱验证</span>
              </div>
            )}

            <div className="border-t border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              生成的编程题将自动携带公开样例并通过盲解验证，审核通过后即可发布练习。
            </div>
          </div>
        ) : rightTab === "custom" ? (
          <fieldset disabled={locked} className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <h4 className="text-sm font-semibold text-foreground">{flow ? "每种题型出几道？" : "题型配额与题量"}</h4>
                {!flow && <p className="text-xs text-muted-foreground tabular-nums">
                  合计目标 {totalTargetCount} 题 · 预计作答约 {targetMinutes} 分钟
                </p>}
              </div>
              {!fixedPractice && <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-foreground">
                <Checkbox
                  checked={splitCoding}
                  onCheckedChange={(checked: boolean) => onSplitCodingChange(checked)}
                />
                <span>细分编程子类（填空/改错/设计）</span>
              </label>}
            </div>

            <div className="divide-y divide-border">
              {quotaRows.map((row) => {
                const cap = isAssessment ? 100 : 20;
                const isCoding =
                  row.slot === "python" || CODING_SLOTS.includes(row.slot as CodingSlotKey);
                return (
                  <div
                    key={row.slot}
                    className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <QTypeTag kind={row.slot} />
                      <span className="font-medium text-foreground">{row.label}</span>
                      <span className="text-muted-foreground tabular-nums">
                        可用 {row.avail} 题{row.draft > 0 ? ` (+${row.draft}待审)` : ""}
                      </span>
                      {row.gap > 0 && (
                        <Badge variant="warning" className="h-4.5 px-1.5 text-[10px] tabular-nums">
                          差 {row.gap}
                        </Badge>
                      )}
                    </div>
                    <div className="inline-flex items-center gap-1">
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        disabled={row.need <= 0}
                        aria-label={`减少${row.label}`}
                        onClick={() => onQuotaChange(row.slot, Math.max(0, row.need - 1))}
                      >
                        <Minus aria-hidden="true" />
                      </Button>
                      <Input
                        type="number"
                        min={0}
                        max={isCoding ? 20 : cap}
                        aria-label={`${row.label}目标题数`}
                        value={row.need}
                        onChange={(e) =>
                          onQuotaChange(
                            row.slot,
                            Math.max(
                              0,
                              Math.min(isCoding ? 20 : cap, Math.floor(Number(e.target.value) || 0)),
                            ),
                          )
                        }
                        className="h-7 w-14 px-1 text-center text-xs tabular-nums"
                      />
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="outline"
                        disabled={row.need >= (isCoding ? 20 : cap)}
                        aria-label={`增加${row.label}`}
                        onClick={() =>
                          onQuotaChange(row.slot, Math.min(isCoding ? 20 : cap, row.need + 1))
                        }
                      >
                        <Plus aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {points.length > 0 && (
              <div className="space-y-2.5 border-t border-border pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground tabular-nums">
                    考查知识点范围（已选 {selectedKpIds.length} / {points.length}）
                  </span>
                  <div className="flex items-center gap-1.5">
                    {points.length > 6 && (
                      <div className="relative w-36">
                        <Search
                          className="pointer-events-none absolute top-1.5 left-2 size-3 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          aria-label="搜索覆盖知识点"
                          placeholder="搜知识点…"
                          className="h-6.5 pl-6.5 text-xs"
                          value={kpSearch}
                          onChange={(e) => setKpSearch(e.target.value)}
                        />
                      </div>
                    )}
                    <Button type="button" size="xs" variant="ghost" onClick={onSelectAllKps}>
                      <CheckSquare aria-hidden="true" />
                      全选
                    </Button>
                    <Button type="button" size="xs" variant="ghost" onClick={onClearAllKps}>
                      <Square aria-hidden="true" />
                      清空
                    </Button>
                  </div>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {filteredPoints.map((pt) => {
                    const checked = selectedKpSet.has(pt.id);
                    return (
                      <label
                        key={pt.id}
                        className={cn(
                          "flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors",
                          checked
                            ? "border-primary bg-accent font-medium text-foreground"
                            : "border-border bg-background hover:bg-muted/40",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(c: boolean) => onToggleKp(pt.id, c)}
                          />
                          <span className="truncate">{pt.title}</span>
                        </span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">
                          {pt.ready_total} 题
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {untaggedReady > 0 && (
              <label className="flex cursor-pointer items-center gap-2 border-t border-border pt-3 text-xs">
                <Checkbox
                  checked={includeUntagged}
                  onCheckedChange={(c: boolean) => onIncludeUntaggedChange(c)}
                />
                <span>包含未关联知识点的本章题目（可用 {untaggedReady} 题）</span>
              </label>
            )}
          </fieldset>
        ) : rightTab === "paper" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            {paper && !(assembling && !paperQuestionIds.length) && (
              <AssessmentPaperSummary
                paper={paper}
                ready={selectedQuestionIds.length}
                quotaMode={quotaModeActive}
                locked={locked}
                onClear={onClearSelectedQuestions}
                confirm={confirm}
              />
            )}
            {fixedPractice && selectedQuestionIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-b px-3.5 py-2">
                <Button type="button" variant="outline" size="xs" disabled={locked || sortableCount < 2}
                  onClick={() => onReorderPractice(sortPracticeSelection(selectedQuestionIds, sortable, points, "kind"))}>
                  按题型排序
                </Button>
                <Button type="button" variant="outline" size="xs" disabled={locked || sortableCount < 2}
                  onClick={() => onReorderPractice(sortPracticeSelection(selectedQuestionIds, sortable, points, "point"))}>
                  按知识点排序
                </Button>
                {!flow && <span className="text-xs text-muted-foreground">
                  {paper?.drafts.length || sortableCount < selectedQuestionIds.length
                    ? "仅调整可用题目的顺序，其他题位保持不变。"
                    : "排序后仍可手动调整。"}
                </span>}
              </div>
            )}
            {coverage && coverage.uncovered.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/45 px-3.5 py-2 text-xs text-muted-foreground">
                <span>
                  已就绪的 {selectedQuestionIds.length} 题覆盖{" "}
                  <strong className="font-medium text-foreground tabular-nums">
                    {coverage.covered.length}/{coverage.total}
                  </strong>{" "}
                  个知识点 · 未覆盖：
                  {coverage.uncovered
                    .slice(0, 2)
                    .map((k) => k.title)
                    .join("、")}
                  {coverage.uncovered.length > 2 ? ` 等 ${coverage.uncovered.length} 个` : ""}
                </span>
                {!flow && !isChapterFillRunning && (
                  <button
                    type="button"
                    disabled={locked || fillSubmitting}
                    onClick={() => onFillUncoveredKps(coverage.uncovered.map((k) => k.id))}
                    className="inline-flex items-center gap-0.5 whitespace-nowrap font-medium text-foreground hover:underline disabled:opacity-50"
                  >
                    <span>为这 {coverage.uncovered.length} 个知识点出测验题，补到本章草稿</span>
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {assembling && !paperQuestionIds.length ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                正在按当前方案自动抽卷…
              </div>
            ) : !paperQuestionIds.length && !(paper && (paper.generating || (quotaModeActive && paper.emptySlots.length))) ? (
              <div className="py-10">
                <Empty
                  title="当前尚未选入题目"
                  description={flow ? "可从题库挑题，或点击「下一步」生成新题。" : isAssessment
                    ? "可从「手动选题」加入题目，或在左侧设置目标题量后补题。"
                    : "可按配额自动抽卷，或切换到「从题库挑题」加入题目。"}
                />
              </div>
            ) : (
              <>
                {!paper && (
                  <div className="flex items-center justify-between border-b border-border bg-muted/35 px-3.5 py-1.5 text-xs text-muted-foreground">
                    <span className="tabular-nums">共 {selectedQuestionIds.length} 道题目</span>
                    <Button type="button" size="xs" variant="ghost" onClick={onClearSelectedQuestions}>
                      <Trash2 aria-hidden="true" />
                      清空题单
                    </Button>
                  </div>
                )}
                <div className="divide-y divide-border">
                  {paperQuestionIds.map((qid, idx) => {
                    const draft = draftById.get(qid);
                    const readyIndex = readyIndexById.get(qid) ?? -1;
                    const ready = candidateById.get(qid) ?? extraQuestionsById.get(qid);
                    const q = draft ?? ready;
                    const kpTitle = q?.knowledge_point_ids?.[0]
                      ? kpTitleById.get(q.knowledge_point_ids[0])
                      : undefined;
                    const expanded = showAnswers || expandedIds.has(qid);
                    const kindKey =
                      q?.kind === "python" && q.coding_type ? q.coding_type : (q?.kind ?? "single_choice");
                    return (
                      <div key={qid} className={cn(draft && "bg-amber-50/70 dark:bg-amber-950/25")}>
                        <div className="flex min-h-10 items-center justify-between gap-2 px-3.5 py-2 hover:bg-muted/35">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => toggleExpanded(qid)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span className="w-5 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            {fixedPractice && !draft && !sortable.has(qid)
                              ? <Badge variant="warning">不可用</Badge>
                              : <QTypeTag kind={kindKey} />}
                            {kpTitle && (
                              <span className="hidden max-w-32 shrink-0 truncate text-xs text-muted-foreground sm:inline">
                                {kpTitle}
                              </span>
                            )}
                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                              {q?.title ?? qid}
                            </span>
                            {draft ? (
                              <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
                                AI 待审
                              </Badge>
                            ) : ready?.difficulty && (
                              <Badge variant="outline" className="hidden h-5 px-1.5 text-[11px] sm:inline-flex">
                                {ready.difficulty}
                              </Badge>
                            )}
                            {expanded ? (
                              <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            )}
                          </button>
                          {draft && paper ? (
                            <div className="flex shrink-0 items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={locked}
                                aria-label={`审核 ${draft.title}`}
                                onClick={() => paper.onReview([qid])}
                              >
                                审核
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                disabled={locked}
                                title={isAssessment ? "从试卷移除，保留在本章草稿" : "从题单移除，保留在本章草稿"}
                                aria-label={`移除 ${draft.title}`}
                                onClick={() => paper.onRemove(qid)}
                              >
                                <X aria-hidden="true" />
                              </Button>
                            </div>
                          ) : (
                            <fieldset disabled={locked || readyIndex < 0} className="flex shrink-0 items-center gap-1 disabled:opacity-60">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => onOpenSwapDialog(readyIndex)}
                              >
                                <ArrowLeftRight aria-hidden="true" />
                                换一题
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                aria-label={`上移第 ${idx + 1} 题`}
                                title={`上移第 ${idx + 1} 题`}
                                disabled={locked || readyIndex === 0}
                                onClick={() => onMoveSelectedQuestion(readyIndex, -1)}
                              >
                                <ArrowUp aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                aria-label={`下移第 ${idx + 1} 题`}
                                title={`下移第 ${idx + 1} 题`}
                                disabled={locked || readyIndex === selectedQuestionIds.length - 1}
                                onClick={() => onMoveSelectedQuestion(readyIndex, 1)}
                              >
                                <ArrowDown aria-hidden="true" />
                              </Button>
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                aria-label={`移除 ${q?.title ?? qid}`}
                                title={`移除 ${q?.title ?? qid}`}
                                onClick={() => onToggleQuestionInPaper(qid)}
                              >
                                <X aria-hidden="true" />
                              </Button>
                            </fieldset>
                          )}
                        </div>
                        {expanded && (
                          <div className="border-t border-border/70 bg-muted/20 px-4 py-3 pl-11">
                            <DraftQuestionDetail
                              courseId={courseId}
                              questionId={qid}
                              onOpenCoursewarePage={onOpenCoursewarePage}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {paper && quotaModeActive && (
                    <AssessmentOpenSlots paper={paper} start={paperQuestionIds.length} locked={locked} onPick={pickSlot} />
                  )}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2">
              <div className="relative min-w-44 flex-1">
                <Search
                  className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  aria-label="搜索可选题库"
                  placeholder="搜题名或题干关键词…"
                  className="h-7 bg-background pl-8 text-xs"
                  value={poolSearch}
                  onChange={(e) => {
                    setPoolSearch(e.target.value);
                    setPoolPage(1);
                  }}
                />
              </div>
              {(paper?.bindings || (flow && points.length > 0)) && (
                <SelectField aria-label="按知识点筛选可选题库" className="h-7 max-w-48 bg-background text-xs"
                  value={String(poolPoint ?? "all")} onValueChange={v => {
                    setPoolPoint(v === "all" ? null : Number(v));
                    setPoolPage(1);
                  }}>
                  <option value="all">全部知识点</option>
                  {points.map(p => <option key={p.id} value={String(p.id)}>{p.title}</option>)}
                </SelectField>
              )}
              {(paper || flow) && (
                <QuestionKindSelect
                  aria-label="按题型筛选可选题库"
                  className="h-7 w-28 bg-background text-xs"
                  value={poolKind}
                  onValueChange={(v) => {
                    setPoolKind(v);
                    setPoolPage(1);
                  }}
                  scope={isAssessment ? "assessment" : fixedPractice ? "objective" : "programming"}
                />
              )}
            </div>
            {poolSlice.length === 0 ? (
              <div className="py-10">
                <Empty
                  title="暂无匹配的可用题目"
                  description={flow ? "可调整抽题设置，或点击「下一步」生成新题。" :
                    paper ? `可调整筛选条件，或返回${isAssessment ? "试卷预览" : "已选题单"}用 AI 补题。` : undefined}
                />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {poolSlice.map((q) => {
                  const picked = selectedQuestionIds.includes(q.id);
                  const kindKey =
                    q.kind === "python" && q.coding_type ? q.coding_type : q.kind;
                  return (
                    <div
                      key={q.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-muted/35"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <QTypeTag kind={kindKey} />
                          {q.kind === "python" &&
                            q.coding_type &&
                            q.coding_type in codingTypeLabels && (
                              <span className="sr-only">
                                {codingTypeLabels[q.coding_type as CodingType]}
                              </span>
                            )}
                          {q.difficulty && (
                            <Badge variant="outline" className="h-4.5 px-1 text-[10px]">
                              {q.difficulty}
                            </Badge>
                          )}
                          {q.usage === "assessment" && (
                            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                              测验专用
                            </Badge>
                          )}
                          <span className="truncate text-sm font-medium text-foreground">
                            {q.title}
                          </span>
                        </div>
                        {q.prompt_preview && q.prompt_preview !== q.title && (
                          <p className="truncate text-xs text-muted-foreground">
                            {q.prompt_preview}
                          </p>
                        )}
                        <QuestionUsageBadges source={q} compact />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={picked ? "outline" : "default"}
                        disabled={locked || (!!paper && !picked && paperQuestionIds.length >= (isAssessment ? 100 : 500))}
                        onClick={() => onToggleQuestionInPaper(q.id)}
                      >
                        {picked ? <X aria-hidden="true" /> : <Plus aria-hidden="true" />}
                        {picked ? "移除" : "加入"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
            {flow ? <Pager
              page={safePoolPage}
              size={poolPageSize}
              total={poolFiltered.length}
              onPage={setPoolPage}
              onSize={size => { setPoolPageSize(size); setPoolPage(1); }}
            /> : <CompactPager
              page={safePoolPage}
              pageSize={poolPageSize}
              total={poolFiltered.length}
              onPage={setPoolPage}
              onPageSize={setPoolPageSize}
            />}
          </div>
        )}
      </div>
    </>
  );
}
