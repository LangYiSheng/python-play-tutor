import { fixedPracticeQuotas, type FixedTarget } from "@/features/activities/practice-quotas";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ExternalLink,
  Info,
  Layers,
  Loader2,
  LoaderCircle,
  Plus,
  RotateCcw,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { DialogSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { formatAmendmentSummary } from "@/features/activities/use-editor";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { kinds } from "@/features/questions/types";
import { api, errorMessage, scoped } from "@/lib/api";
import {
  courseStudioApi,
  isChapterAiFillJob,
  useCourseStudioJobs,
  type ActivityAssemblyCategory,
  type ActivityAssemblyGoalItem,
  type ActivityAssemblyMode,
  type ActivityAssemblyPreviewResponse,
  type ActivityDifficultyFilter,
  type ActivityInventoryResponse,
  type ActivityPreviewQuestion,
  type CodingExerciseDifficulty,
  type CourseStudioJob,
} from "@/lib/course-studio-api";
import { newId } from "@/lib/id";
import type {
  Activity,
  AssessmentAmendmentSummary,
  ObjectivePracticeKind,
  PracticeGoal,
  QuestionCandidate,
} from "@/lib/types";
import { cn } from "cn";
import type { QuestionKind } from "../../../../shared/questions";
import { assessmentBindings, paperGaps, planAssessmentFill, practiceBatches, practiceEntry, submitAssessmentJobs, submitFixedSlots, submitPracticeJobs } from "./assessment-fill";
import { useAssessmentPaper } from "./use-assessment-paper";
import { ActivityPlanSidebar, ChapterStock } from "./activity-plan-sidebar";
import { applyActivityPlan, estimatePlan, objectiveWeights, openPracticeSlots, planGaps, poolShortages, type PlanMinutes } from "./activity-plan";
import type { ActivityPlan } from "@/lib/course-studio-api";
import { ActivitySwapDialog } from "./activity-swap-dialog";
import { AiGenerateDialog } from "./ai-generate-dialog";
import {
  allocateStudioCounts,
  buildStudioPointQuotaPlan,
  clampCustomMixRatios,
  estimateActivityMinutes,
  HollowDot,
  QuestionMixRecipeControl,
  ReadyDot,
  STUDIO_MIX_PRESETS,
  practiceCounts,
  practiceTotal,
  StudioSplitColumns,
  type StudioMixPresetKey,
  type StudioMixRatios,
  type StudioObjectiveKey,
  type PracticeCounts,
  type PracticeObjectiveKey,
} from "./studio-v2-shared";
import {
  FixedActivityLeftRail,
  FixedActivityRightCanvas,
  type AssessmentPaper,
  type FixedRightTab,
} from "./wizard-v2-assessment-pane";
import {
  ObjectiveLeftRail,
  ObjectiveRightCanvas,
  type ObjectiveFillPlanResult,
  type ObjectiveFillScale,
  type ObjectiveRightTab,
} from "./wizard-v2-objective-pane";
import {
  DraftReviewRightCanvas,
  ReviewLeftStatsPanel,
  useDraftReviewSession,
} from "./wizard-v2-review-pane";
import {
  ASSESSMENT_PRESETS,
  categoryFromInputs,
  categoryShortDefaultTitle,
  checkCandidateEligibility,
  CODING_SLOTS,
  defaultFillDiff,
  defaultModeForCategory,
  defaultQuotasForCategory,
  estimateMinutesFromQuotas,
  estimateMinutesFromSelectedQuestions,
  mapObjectiveDifficulty,
  MAX_KP_SELECTION,
  PRACTICE_TIERS,
  PROGRAMMING_PRESETS,
  SLOT_LABELS,
  SLOT_TO_OBJECTIVE_API,
  slotForQuestion,
  submitBatchedPointQuotas,
  summarizeAvoidedReasons,
  visibleSlotsForCategory,
  WizardStudioHeader,
  type AssessmentTierKey,
  type CodingSlotKey,
  type ExcludedCandidate,
  type GoalRowView,
  type PracticeTierKey,
  type ProgrammingTierKey,
  type QuotaRowView,
} from "./wizard-v2-shared-ui";

export const DEFAULT_GOAL_BASE = 1;
export const DEFAULT_GOAL_RESERVE = 4;
export const GOAL_POOL_PRESETS: readonly {
  key: string;
  label: string;
  base: number;
  reserve: number;
  description: string;
}[] = [
  { key: "recommended", label: "推荐 1+4", base: 1, reserve: 4, description: "每轮 1 题 + 补充池 4 题" },
  { key: "intensive", label: "强化 2+6", base: 2, reserve: 6, description: "每轮 2 题 + 补充池 6 题" },
];

export type PublishGateStatus = "blocked" | "degraded" | "full";
export interface PublishGateState {
  status: PublishGateStatus;
  reason: string;
}

export function allocateCountsByRatios<K extends string>(
  total: number,
  ratios: Record<K, number>,
  keys: readonly K[],
): Record<K, number> {
  return allocateStudioCounts(total, ratios, keys);
}

export interface BatchAiFillPointItem {
  id: number;
  title: string;
  available: number;
  gap: number;
  selected: boolean;
}

export interface BatchAiFillSlotItem {
  slot: string;
  label: string;
  available: number;
  gap: number;
}

export interface BatchAiFillPanelProps {
  courseId: number;
  chapterId: number;
  category: ActivityAssemblyCategory;
  mode: ActivityAssemblyMode;
  defaultDifficulty?: ActivityDifficultyFilter;
  points: BatchAiFillPointItem[];
  slots: BatchAiFillSlotItem[];
  selectedKpIds: number[];
  onClose: () => void;
  onJobSubmitted: () => void;
  onOpenFullAiDialog: () => void;
}

function normalizeFixedFillSlots(
  category: ActivityAssemblyCategory,
  rawSlots: BatchAiFillSlotItem[],
): BatchAiFillSlotItem[] {
  const bySlot = new Map(rawSlots.map((s) => [s.slot, s]));
  const out: BatchAiFillSlotItem[] = [];

  if (category !== "programming_practice") {
    for (const s of ["single_choice", "multiple_choice", "boolean", "fill"] as const) {
      const found = bySlot.get(s);
      out.push({
        slot: s,
        label: found?.label ?? SLOT_LABELS[s],
        available: found?.available ?? 0,
        gap: found?.gap ?? 0,
      });
    }
  }
  if (category === "programming_practice" || category === "assessment") {
    const hasSplitCoding = CODING_SLOTS.some((s) => bySlot.has(s));
    const unifiedPython = bySlot.get("python");
    const splitGap = unifiedPython?.gap ?? 0;
    const splitAlloc =
      !hasSplitCoding && splitGap > 0
        ? allocateStudioCounts(splitGap, { fill_code: 1, debug: 1, design: 1 }, CODING_SLOTS)
        : { fill_code: 0, debug: 0, design: 0 };
    for (const cs of CODING_SLOTS) {
      const found = bySlot.get(cs);
      out.push({
        slot: cs,
        label: found?.label ?? SLOT_LABELS[cs],
        available: found?.available ?? unifiedPython?.available ?? 0,
        gap: found ? found.gap : splitAlloc[cs],
      });
    }
  }
  return out;
}

export function BatchAiFillPanel({
  courseId,
  chapterId,
  category,
  mode,
  defaultDifficulty,
  points,
  slots,
  selectedKpIds,
  onClose,
  onJobSubmitted,
  onOpenFullAiDialog,
}: BatchAiFillPanelProps) {
  const fixedSlots = useMemo(() => normalizeFixedFillSlots(category, slots), [category, slots]);
  const [fillDiff, setFillDiff] = useState<"易" | "中" | "难">(() =>
    defaultFillDiff(defaultDifficulty),
  );
  const [mixPreset, setMixPreset] = useState<StudioMixPresetKey>("choice_mix");
  const [ratios, setRatios] = useState<StudioMixRatios>({
    ...STUDIO_MIX_PRESETS.choice_mix.ratios,
  });
  const [customRatios, setCustomRatios] = useState<StudioMixRatios>({
    ...STUDIO_MIX_PRESETS.choice_mix.ratios,
  });
  const [singleHitZeroHint, setSingleHitZeroHint] = useState(false);

  const [kpCounts, setKpCounts] = useState<Record<number, number>>(() => {
    const next: Record<number, number> = {};
    const totalGap = points.reduce((s, p) => s + p.gap, 0);
    if (totalGap > 0) {
      for (const p of points) next[p.id] = Math.min(15, p.gap);
    } else {
      const targets = points.filter((p) => p.selected);
      for (const p of targets.length ? targets : points.slice(0, 3)) {
        next[p.id] = 2;
      }
    }
    return next;
  });

  const [slotCounts, setSlotCounts] = useState<Record<string, number>>(() => {
    const next: Record<string, number> = {};
    const totalGap = fixedSlots.reduce((s, r) => s + r.gap, 0);
    if (totalGap > 0) {
      for (const r of fixedSlots) {
        const cap = CODING_SLOTS.includes(r.slot as CodingSlotKey) ? 10 : 20;
        next[r.slot] = Math.min(cap, r.gap);
      }
    } else if (category === "programming_practice") {
      for (const r of fixedSlots) next[r.slot] = 1;
    } else {
      for (const r of fixedSlots) {
        next[r.slot] = r.slot === "single_choice" || r.slot === "boolean" ? 2 : 1;
      }
    }
    return next;
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const orderedPoints = useMemo(
    () =>
      [...points].sort((a, b) => b.gap - a.gap || Number(b.selected) - Number(a.selected)),
    [points],
  );
  const totalKpGap = useMemo(() => points.reduce((s, p) => s + p.gap, 0), [points]);
  const kpPlusTotal = useMemo(
    () =>
      totalKpGap > 0
        ? points.reduce((s, p) => s + (p.gap > 0 ? Math.min(15, p.gap + 1) : 0), 0)
        : 0,
    [points, totalKpGap],
  );
  const kpPlanTotal = useMemo(
    () => points.reduce((s, p) => s + Math.max(0, kpCounts[p.id] ?? 0), 0),
    [points, kpCounts],
  );

  const totalSlotGap = useMemo(() => fixedSlots.reduce((s, r) => s + r.gap, 0), [fixedSlots]);
  const slotPlusTotal = useMemo(
    () =>
      totalSlotGap > 0
        ? fixedSlots.reduce((s, r) => {
            if (r.gap <= 0) return s;
            const cap = CODING_SLOTS.includes(r.slot as CodingSlotKey) ? 10 : 20;
            return s + Math.min(cap, Math.ceil(r.gap * 1.5));
          }, 0)
        : 0,
    [fixedSlots, totalSlotGap],
  );
  const slotPlanTotal = useMemo(
    () => fixedSlots.reduce((s, r) => s + Math.max(0, slotCounts[r.slot] ?? 0), 0),
    [fixedSlots, slotCounts],
  );
  const codingPlanTotal = useMemo(
    () => CODING_SLOTS.reduce((s, k) => s + Math.max(0, slotCounts[k] ?? 0), 0),
    [slotCounts],
  );

  function handleSelectPreset(nextPreset: StudioMixPresetKey, presetRatios?: StudioMixRatios) {
    setMixPreset(nextPreset);
    setSingleHitZeroHint(false);
    if (nextPreset === "custom") {
      setRatios({ ...customRatios });
    } else if (presetRatios) {
      setRatios({ ...presetRatios });
    }
  }

  function handleCustomFieldChange(field: Exclude<StudioObjectiveKey, "single">, value: number) {
    const { ratios: clamped, singleHitZero } = clampCustomMixRatios(customRatios, field, value);
    setCustomRatios(clamped);
    setRatios(clamped);
    setSingleHitZeroHint(singleHitZero);
  }

  function applyKpPreset(preset: "gap" | "plus" | "each_two" | "clear") {
    const next: Record<number, number> = {};
    for (const p of points) next[p.id] = 0;
    if (preset === "gap") {
      for (const p of points) next[p.id] = Math.min(15, p.gap);
    } else if (preset === "plus") {
      for (const p of points) {
        if (p.gap > 0) next[p.id] = Math.min(15, p.gap + 1);
      }
    } else if (preset === "each_two") {
      const targets = points.filter((p) => p.selected);
      for (const p of targets.length ? targets : points.slice(0, 4)) next[p.id] = 2;
    }
    setKpCounts(next);
  }

  function applySlotPreset(preset: "gap" | "plus" | "add_one" | "clear") {
    const next: Record<string, number> = {};
    for (const r of fixedSlots) next[r.slot] = 0;
    if (preset === "gap") {
      for (const r of fixedSlots) {
        const cap = CODING_SLOTS.includes(r.slot as CodingSlotKey) ? 10 : 20;
        next[r.slot] = Math.min(cap, r.gap);
      }
    } else if (preset === "plus") {
      for (const r of fixedSlots) {
        if (r.gap > 0) {
          const cap = CODING_SLOTS.includes(r.slot as CodingSlotKey) ? 10 : 20;
          next[r.slot] = Math.min(cap, Math.ceil(r.gap * 1.5));
        }
      }
    } else if (preset === "add_one") {
      for (const r of fixedSlots) {
        const cap = CODING_SLOTS.includes(r.slot as CodingSlotKey) ? 10 : 20;
        next[r.slot] = Math.min(cap, Math.max(0, slotCounts[r.slot] ?? 0) + 1);
      }
    }
    setSlotCounts(next);
  }

  async function submitGoalsFill() {
    if (submitting || kpPlanTotal <= 0) return;
    const plan = buildStudioPointQuotaPlan(
      orderedPoints.map((p) => ({ id: p.id, count: Math.max(0, kpCounts[p.id] ?? 0) })),
      ratios,
    );
    if (plan.quotas.length === 0) {
      setError("请至少为一个知识点设置补题数量。");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const batchCount = await submitBatchedPointQuotas(courseId, chapterId, plan.batches, {
        difficulty: mapObjectiveDifficulty(fillDiff),
        usage: "both",
      });
      toast.add({
        title:
          batchCount > 1
            ? `已分 ${batchCount} 批提交 AI 补题任务（共 ${kpPlanTotal} 道待审题）`
            : `已提交 AI 批量补题任务（${kpPlanTotal} 道待审题）`,
        type: "success",
      });
      onJobSubmitted();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  async function submitFixedFill() {
    if (submitting || slotPlanTotal <= 0) return;
    const objCounts: Record<string, number> = {};
    for (const [slot, apiKey] of Object.entries(SLOT_TO_OBJECTIVE_API)) {
      const cnt = Math.max(0, Math.floor(slotCounts[slot] ?? 0));
      if (cnt > 0) objCounts[apiKey] = cnt;
    }
    const codCounts: Record<CodingSlotKey, number> = {
      fill_code: Math.max(0, Math.floor(slotCounts.fill_code ?? 0)),
      debug: Math.max(0, Math.floor(slotCounts.debug ?? 0)),
      design: Math.max(0, Math.floor(slotCounts.design ?? 0)),
    };
    const objSum = Object.values(objCounts).reduce((a, b) => a + b, 0);
    const codSum = codCounts.fill_code + codCounts.debug + codCounts.design;
    if (objSum <= 0 && codSum <= 0) {
      setError("请至少设置一种题型的补题数量。");
      return;
    }
    if (codSum > 12) {
      setError("单次 AI 编程补题最多生成 12 道，请调小编程题补题数量。");
      return;
    }
    const usage = category === "assessment" ? "assessment" : "both";
    setSubmitting(true);
    setError("");
    try {
      if (objSum > 0) {
        await courseStudioApi.generateExercises(courseId, chapterId, {
          counts: objCounts,
          difficulty: mapObjectiveDifficulty(fillDiff),
          usage,
        });
      }
      if (codSum > 0) {
        await courseStudioApi.generateCodingExercises(courseId, chapterId, {
          counts: codCounts,
          difficulty: fillDiff as CodingExerciseDifficulty,
          usage,
          ...(selectedKpIds.length > 0 ? { knowledge_point_ids: selectedKpIds.slice(0, 20) } : {}),
          enable_blind_solve: true,
        });
      }
      toast.add({
        title: `已提交 AI 批量补题任务（共 ${objSum + codSum} 道待审题）`,
        type: "success",
      });
      onJobSubmitted();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  }

  const modeTag =
    mode === "goals"
      ? "知识点练习 · 按缺口知识点 + 题型比例"
      : category === "assessment"
        ? "章末测验 · 按题型缺口补题"
        : category === "programming_practice"
          ? "编程练习 · 按编程题缺口补题"
          : "固定题单 · 按题型缺口补题";

  const breakdown = fixedSlots
    .filter((r) => (slotCounts[r.slot] ?? 0) > 0)
    .map((r) => `${r.label} ${slotCounts[r.slot]}`)
    .join(" · ");

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          <strong className="text-sm font-semibold">AI 批量补题</strong>
          <Badge variant="secondary">{modeTag}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={submitting}
            onClick={onOpenFullAiDialog}
          >
            <ExternalLink aria-hidden="true" />
            打开完整 AI 出题界面
          </Button>
          <Button type="button" size="xs" variant="ghost" disabled={submitting} onClick={onClose}>
            <X aria-hidden="true" />
            收起
          </Button>
        </div>
      </div>

      <ErrorNotice message={error} />

      {mode === "goals" ? (
        <div className="space-y-3">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                ① 各知识点补题数量（共 <strong className="tabular-nums">{kpPlanTotal}</strong> 道）
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {totalKpGap > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => applyKpPreset("gap")}
                  >
                    <Target aria-hidden="true" />
                    按缺口精确补齐 ({totalKpGap} 题)
                  </Button>
                )}
                {totalKpGap > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => applyKpPreset("plus")}
                  >
                    <Plus aria-hidden="true" />
                    缺口各多备 +1 ({kpPlusTotal} 题)
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => applyKpPreset("each_two")}
                >
                  <Layers aria-hidden="true" />
                  已选知识点各补 2 题
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => applyKpPreset("clear")}
                >
                  <RotateCcw aria-hidden="true" />
                  清零
                </Button>
              </div>
            </div>

            {orderedPoints.length === 0 ? (
              <p className="rounded-md border border-dashed bg-background p-3 text-xs text-muted-foreground">
                本章暂无知识点，请先在「备课与章节」中抽取或新增知识点。
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {orderedPoints.map((pt) => {
                  const val = Math.max(0, kpCounts[pt.id] ?? 0);
                  return (
                    <div
                      key={pt.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2 text-xs",
                        pt.gap > 0 && "border-amber-300/80 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-foreground" title={pt.title}>
                          {pt.title}
                        </div>
                        <div className="mt-0.5">
                          {pt.gap > 0 ? (
                            <Badge variant="warning" className="h-4 px-1.5 text-[10px] tabular-nums">
                              缺 {pt.gap} 题
                            </Badge>
                          ) : (
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              可用 {pt.available} 题
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Input
                          type="number"
                          min={0}
                          max={15}
                          aria-label={`${pt.title}补题数量`}
                          disabled={submitting}
                          className="h-7 w-14 px-1.5 text-center text-xs tabular-nums"
                          value={val}
                          onChange={(e) =>
                            setKpCounts((prev) => ({
                              ...prev,
                              [pt.id]: Math.max(
                                0,
                                Math.min(15, Math.floor(Number(e.target.value) || 0)),
                              ),
                            }))
                          }
                        />
                        <span className="text-muted-foreground">道</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-card p-3">
            <span className="text-xs font-medium text-foreground">② 补充题型配方</span>
            <QuestionMixRecipeControl
              preset={mixPreset}
              ratios={ratios}
              totalObjectiveCount={kpPlanTotal}
              disabled={submitting}
              singleHitZeroHint={singleHitZeroHint}
              onSelectPreset={handleSelectPreset}
              onChangeCustomField={handleCustomFieldChange}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">目标难度</span>
              <SelectField
                aria-label="补题目标难度"
                className="h-7 w-20 bg-background text-xs"
                value={fillDiff}
                disabled={submitting}
                onValueChange={(v) => setFillDiff(v as "易" | "中" | "难")}
              >
                <option value="易">易</option>
                <option value="中">中</option>
                <option value="难">难</option>
              </SelectField>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={submitting || kpPlanTotal <= 0}
              onClick={() => void submitGoalsFill()}
            >
              {submitting ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Sparkles aria-hidden="true" />
              )}
              {submitting ? "正在提交…" : `按知识点与比例生成 ${kpPlanTotal} 道待审题`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              按各题型分别设定补题数量（覆盖已选 {selectedKpIds.length || points.length} 个知识点）
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {totalSlotGap > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => applySlotPreset("gap")}
                >
                  <Target aria-hidden="true" />
                  按缺口精确补齐 ({totalSlotGap} 题)
                </Button>
              )}
              {totalSlotGap > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => applySlotPreset("plus")}
                >
                  <Plus aria-hidden="true" />
                  缺口多备 +50% ({slotPlusTotal} 题)
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={submitting}
                onClick={() => applySlotPreset("add_one")}
              >
                <Layers aria-hidden="true" />
                各题型 +1
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={submitting}
                onClick={() => applySlotPreset("clear")}
              >
                <RotateCcw aria-hidden="true" />
                清零
              </Button>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {fixedSlots.map((r) => {
              const isCoding = CODING_SLOTS.includes(r.slot as CodingSlotKey);
              const cap = isCoding ? 10 : 20;
              const val = Math.max(0, slotCounts[r.slot] ?? 0);
              return (
                <div
                  key={r.slot}
                  className={cn(
                    "space-y-1.5 rounded-md border bg-background p-2.5 text-xs",
                    r.gap > 0 && "border-amber-300/80 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20",
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <strong className="font-medium text-foreground">{r.label}</strong>
                    {r.gap > 0 ? (
                      <Badge variant="warning" className="h-4.5 px-1.5 text-[10px] tabular-nums">
                        缺 {r.gap}
                      </Badge>
                    ) : (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        可用 {r.available}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">补</span>
                    <Input
                      type="number"
                      min={0}
                      max={cap}
                      aria-label={`${r.label}补题数量`}
                      disabled={submitting}
                      className="h-7 w-16 px-1.5 text-center text-xs tabular-nums"
                      value={val}
                      onChange={(e) =>
                        setSlotCounts((prev) => ({
                          ...prev,
                          [r.slot]: Math.max(
                            0,
                            Math.min(cap, Math.floor(Number(e.target.value) || 0)),
                          ),
                        }))
                      }
                    />
                    <span className="text-muted-foreground">道</span>
                  </div>
                </div>
              );
            })}
          </div>

          {codingPlanTotal > 12 && (
            <p className="text-xs text-destructive">
              单次编程题补题上限为 12 道（当前合计 {codingPlanTotal} 道），请分批生成。
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">目标难度</span>
              <SelectField
                aria-label="补题目标难度"
                className="h-7 w-20 bg-background text-xs"
                value={fillDiff}
                disabled={submitting}
                onValueChange={(v) => setFillDiff(v as "易" | "中" | "难")}
              >
                <option value="易">易</option>
                <option value="中">中</option>
                <option value="难">难</option>
              </SelectField>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {breakdown && <span className="text-xs text-muted-foreground">{breakdown}</span>}
              <Button
                type="button"
                size="sm"
                disabled={submitting || slotPlanTotal <= 0 || codingPlanTotal > 12}
                onClick={() => void submitFixedFill()}
              >
                {submitting ? (
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Sparkles aria-hidden="true" />
                )}
                {submitting ? "正在提交…" : `按题型生成 ${slotPlanTotal} 道待审题`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * FINAL V2 WIDE-SCREEN WYSIWYG ACTIVITY STUDIO MODAL
 * ========================================================================== */

export interface ActivityWizardModalProps {
  open: boolean;
  courseId: number;
  chapterId: number;
  editing?: Activity | null;
  initialKind?: "objective" | "programming" | "assessment";
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}

function ActivityWizardBody({
  courseId,
  chapterId,
  editing,
  initialKind,
  onClose,
  onSaved,
  onOpenCoursewarePage,
  onBusyChange,
}: Omit<ActivityWizardModalProps, "open" | "onOpenChange"> & {
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const initialCategory = categoryFromInputs(editing, initialKind);
  const origMode = defaultModeForCategory(initialCategory, editing);

  const [category] = useState<ActivityAssemblyCategory>(initialCategory);
  const [mode, setMode] = useState<ActivityAssemblyMode>(origMode);
  const [requestedMode, setRequestedMode] = useState<ActivityAssemblyMode | undefined>(
    initialCategory === "objective_practice" && !editing ? origMode : undefined,
  );
  const isObjective = category === "objective_practice";
  const isGoals = isObjective && mode === "goals";

  // Core metadata (always visible & editable in Header across all 5 states)
  const [title, setTitle] = useState(() => editing?.title ?? "");
  const [titleEdited, setTitleEdited] = useState(() => Boolean(editing?.title));
  const [required, setRequired] = useState(() => editing?.required !== false);

  // Scope & assembly config
  const [difficulty, setDifficulty] = useState<ActivityDifficultyFilter>("all");
  const [splitCoding, setSplitCoding] = useState(false);
  const [assessmentOnly, setAssessmentOnly] = useState(initialCategory === "assessment");
  const assessmentOnlyTouchedRef = useRef(false);
  const assessmentOnlyAutoResolvedRef = useRef(false);

  const [selectedKpIds, setSelectedKpIds] = useState<number[]>(() => {
    if (editing?.practice_rules?.goals?.length) {
      return editing.practice_rules.goals.map((g) => g.knowledge_point_id);
    }
    return editing?.knowledge_point_ids ?? [];
  });
  const [kpInitialized, setKpInitialized] = useState(() => Boolean(editing));
  const [includeUntagged, setIncludeUntagged] = useState(false);

  const [goalsMap, setGoalsMap] = useState<Record<number, ActivityAssemblyGoalItem>>(() => {
    const map: Record<number, ActivityAssemblyGoalItem> = {};
    for (const g of editing?.practice_rules?.goals ?? []) {
      const cleaned: PracticeGoal["by_kind"] = {};
      for (const [k, v] of Object.entries(g.by_kind ?? {})) {
        if (k !== "python" && typeof v === "number" && v > 0) {
          cleaned[k as ObjectivePracticeKind] = v;
        }
      }
      map[g.knowledge_point_id] = {
        knowledge_point_id: g.knowledge_point_id,
        total: g.total ?? DEFAULT_GOAL_BASE,
        reserve: g.pool_by_kind ? Math.max(0, Object.values(g.pool_by_kind).reduce((s,n) => s+n,0) - g.total) : DEFAULT_GOAL_RESERVE,
        pool_by_kind: g.pool_by_kind, by_kind: cleaned,
      };
    }
    return map;
  });

  const [assessmentPointIds, setAssessmentPointIds] = useState<FixedTarget["pointIds"]>();
  const [fixedTarget, setFixedTarget] = useState<FixedTarget>({ total: 10, preset: "balanced" });
  const [quotas, setQuotas] = useState<Record<string, number>>(() =>
    defaultQuotasForCategory(initialCategory),
  );
  const [assessmentTier, setAssessmentTier] = useState<AssessmentTierKey>("standard");
  const [programmingTier, setProgrammingTier] = useState<ProgrammingTierKey>("standard");
  const [reassembleOpen, setReassembleOpen] = useState(false);
  const [reassembled, setReassembled] = useState(false);

  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>(
    () => editing?.question_ids ?? [],
  );
  const [extraQuestionsById, setExtraQuestionsById] = useState<
    Map<string, ActivityPreviewQuestion>
  >(() => new Map());

  // Loaded inventory & candidates
  const [inventory, setInventory] = useState<ActivityInventoryResponse | null>(null);
  // The teacher chooses the panel for this dialog. A restored paper only owns
  // its questions and settings, never the panel shown around it.
  const [manual, setManual] = useState(false);
  const initialSeconds = editing?.practice_rules?.target_seconds;
  const [poolMinutes, setPoolMinutes] = useState<PlanMinutes>(initialSeconds === 600 ? 10 : initialSeconds === 1800 ? 30 : 20);
  const [minutes, setMinutes] = useState<PlanMinutes>(poolMinutes);
  const [planAdvice, setPlanAdvice] = useState("");
  const [allocation, setAllocation] = useState<ActivityPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const planRequest = useRef<AbortController | null>(null);
  useEffect(() => () => planRequest.current?.abort(), []);
  const [candidates, setCandidates] = useState<QuestionCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [reviewReloadSignal, setReviewReloadSignal] = useState(0);

  // Right-canvas tabs
  const [objRightTab, setObjRightTab] = useState<ObjectiveRightTab | null>(null);
  const [fixedRightTab, setFixedRightTab] = useState<FixedRightTab>("paper");

  // AI Fill recipe state
  const [fillScale, setFillScale] = useState<ObjectiveFillScale>("full");
  const [fillPreset, setFillPreset] = useState<StudioMixPresetKey>(
    initialCategory === "assessment" ? "match_paper" : "choice_mix",
  );
  const [fillRatios, setFillRatios] = useState<PracticeCounts>(() =>
    initialCategory === "assessment"
      ? {
          single: ASSESSMENT_PRESETS[1].quotas.single_choice ?? 5,
          multiple: ASSESSMENT_PRESETS[1].quotas.multiple_choice ?? 2,
          true_false: ASSESSMENT_PRESETS[1].quotas.boolean ?? 5,
          fill_blank: ASSESSMENT_PRESETS[1].quotas.fill ?? 2,
        }
      : { ...STUDIO_MIX_PRESETS.choice_mix.ratios },
  );
  const [customMixRatios, setCustomMixRatios] = useState<PracticeCounts>({
    ...STUDIO_MIX_PRESETS.choice_mix.ratios,
  });
  const [fillSingleHitZero, setFillSingleHitZero] = useState(false);
  const [fillDiff, setFillDiff] = useState<"易" | "中" | "难">("中");
  const [kpFillOverrides, setKpFillOverrides] = useState<Record<number, number>>({});
  const [codingFillCounts, setCodingFillCounts] = useState<Record<CodingSlotKey, number>>({
    fill_code: 1,
    debug: 1,
    design: 1,
  });
  const [fillSubmitting, setFillSubmitting] = useState(false);
  const [fullAiOpen, setFullAiOpen] = useState(false);

  // Assembly & swap state
  const [assembling, setAssembling] = useState(false);
  const autoAssembledRef = useRef(false);
  const [goalsPreviewState, setGoalsPreviewState] = useState<{
    sig: string;
    data: ActivityAssemblyPreviewResponse | null;
    error: string;
  } | null>(null);
  const [swapIndex, setSwapIndex] = useState<number | null>(null);

  // Save state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const isAssessment = category === "assessment";
  const [reviewIds, setReviewIds] = useState<string[] | null>(null);
  const work = useAssessmentPaper({
    enabled: isAssessment || isObjective, courseId, chapterId, activityId: editing?.id,
    practice: isObjective, requestedMode, mode,
    selected: selectedQuestionIds, setSelected: setSelectedQuestionIds,
    settings: {
      title, quotas, splitCoding, assessmentOnly, difficulty, assessmentTier, assessmentPointIds,
      selectedKpIds, includeUntagged, fillDiff, fillPreset, fillRatios,
      reassembled: reassembled || reassembleOpen,
      ...(isObjective ? { required, goalsMap, fillScale, kpFillOverrides, fixedTarget, poolMinutes } : {}),
    },
    restore: (saved, restoredMode) => {
      setAllocation(null);
      if (isObjective) {
        setMode(restoredMode);
        if (restoredMode === "goals" && saved.poolMinutes) {
          setPoolMinutes(saved.poolMinutes);
          setMinutes(saved.poolMinutes);
        }
        if (restoredMode === "fixed" && saved.fixedTarget) setFixedTarget(saved.fixedTarget);
        setRequired(editing?.published === false ? editing.required !== false : (saved.required ?? editing?.required !== false));
        if (saved.goalsMap) setGoalsMap(saved.goalsMap);
        setFillScale(saved.fillScale ?? "full");
        setKpFillOverrides(saved.kpFillOverrides ?? {});
        setObjRightTab("preview");
        setFixedRightTab("paper");
      }
      autoAssembledRef.current = true;
      assessmentOnlyTouchedRef.current = true;
      setTitle(saved.title);
      setTitleEdited(Boolean(saved.title));
      setQuotas(saved.quotas);
      if (isAssessment) setAssessmentPointIds(saved.assessmentPointIds);
      setSplitCoding(saved.splitCoding);
      setAssessmentTier(saved.assessmentTier);
      setAssessmentOnly(saved.assessmentOnly);
      setDifficulty(saved.difficulty);
      setSelectedKpIds(saved.selectedKpIds);
      setKpInitialized(true);
      setIncludeUntagged(saved.includeUntagged);
      setFillDiff(saved.fillDiff);
      const oldPracticePreset = isObjective && saved.fillPreset === "match_paper";
      setFillPreset(oldPracticePreset ? "choice_mix" : saved.fillPreset);
      setFillRatios(oldPracticePreset ? STUDIO_MIX_PRESETS.choice_mix.ratios : saved.fillRatios);
      if (saved.fillPreset === "custom") setCustomMixRatios(saved.fillRatios);
      setReassembled(saved.reassembled);
    },
    onComplete: (questions) => {
      setExtraQuestionsById((prev) => {
        const next = new Map(prev);
        for (const q of questions) next.set(q.id, q);
        return next;
      });
      setRefreshTick((n) => n + 1);
    },
  });
  const paperBlocked = work.loading || Boolean(work.loadError);
  const smart = Boolean(inventory?.seconds_by_slot && !manual);
  const choosingPlan = smart && !allocation && !editing && !work.restored && !work.tracking;
  // Studio jobs polling (calm AI fill running lifecycle)
  const [fillSubmittedAtPoll, setFillSubmittedAtPoll] = useState<number | null>(null);
  const sawActiveChapterFillRef = useRef(false);
  const hadCompletedFillJobRef = useRef(false);

  const handleAiJobDone = useCallback(
    (job: CourseStudioJob) => {
      if (!isAssessment && !work.jobIds?.includes(job.id) && isChapterAiFillJob(job, chapterId)) {
        hadCompletedFillJobRef.current = true;
      }
    },
    [isAssessment, work.jobIds, chapterId],
  );
  const studioJobs = useCourseStudioJobs(courseId, handleAiJobDone);
  const { pollCount: jobsPollCount, refresh: refreshStudioJobs } = studioJobs;
  const chapterActiveAiJobs = useMemo(
    () =>
      studioJobs.jobs.filter(
        (j) =>
          !work.jobIds?.includes(j.id) && isChapterAiFillJob(j, chapterId)
          && (j.status === "queued" || j.status === "running"),
      ),
    [studioJobs.jobs, chapterId, work.jobIds],
  );
  const fillSubmittedPending =
    fillSubmittedAtPoll !== null && jobsPollCount <= fillSubmittedAtPoll;
  const isChapterFillRunning = work.generating > 0 || chapterActiveAiJobs.length > 0 || fillSubmittedPending;
  const runningCount =
    chapterActiveAiJobs.length + (work.generating ? work.jobIds?.length || 1 : 0)
    || (fillSubmittedPending ? 1 : 0);

  useEffect(() => {
    if (chapterActiveAiJobs.length > 0) {
      sawActiveChapterFillRef.current = true;
      return;
    }
    if (!fillSubmittedPending && (sawActiveChapterFillRef.current || hadCompletedFillJobRef.current)) {
      const completed = hadCompletedFillJobRef.current;
      sawActiveChapterFillRef.current = false;
      hadCompletedFillJobRef.current = false;
      setRefreshTick((n) => n + 1);
      setReviewReloadSignal((n) => n + 1);
      if (completed && !isObjective) {
        toast.add({ title: "AI 批量补题已全部完成，现可统一审校草稿", type: "success" });
      }
    }
  }, [chapterActiveAiJobs.length, fillSubmittedPending, jobsPollCount, isObjective]);

  const handleFillSubmitted = useCallback(() => {
    setFillSubmittedAtPoll(jobsPollCount);
    setObjRightTab((prev) => (prev === "review" ? "plan" : prev));
    setFixedRightTab((prev) => (prev === "review" ? "paper" : prev));
    refreshStudioJobs();
  }, [jobsPollCount, refreshStudioJobs]);

  const effectiveDifficulty: ActivityDifficultyFilter = mode === "fixed" ? difficulty : "all";

  // Fetch chapter inventory & candidate questions
  useEffect(() => {
    const controller = new AbortController();
    setLoading((prev) => prev && !inventory);
    setLoadError("");
    Promise.all([
      courseStudioApi.getActivityInventory(
        courseId,
        chapterId,
        category,
        effectiveDifficulty,
        controller.signal,
        category === "assessment" ? assessmentOnly : undefined,
      ),
      api.get<QuestionCandidate[]>(
        scoped(`/teacher/chapters/${chapterId}/question-candidates`, courseId),
        controller.signal,
      ),
    ])
      .then(([invRes, candRes]) => {
        if (controller.signal.aborted) return;
        const candList = Array.isArray(candRes) ? candRes : [];
        setInventory(invRes);
        setCandidates(candList);
        setLoading(false);
        if (
          category === "assessment"
          && editing
          && !assessmentOnlyTouchedRef.current
          && !assessmentOnlyAutoResolvedRef.current
        ) {
          assessmentOnlyAutoResolvedRef.current = true;
          if (editing.question_ids.length > 0) {
            const existingIds = new Set(editing.question_ids);
            const hasGeneralQuestion = candList.some(
              (q) => existingIds.has(q.id) && q.usage !== "assessment",
            );
            if (hasGeneralQuestion) {
              setAssessmentOnly(false);
            }
          }
        }
        if (!kpInitialized && !autoAssembledRef.current) {
          setKpInitialized(true);
          const allIds = invRes.points.slice(0, MAX_KP_SELECTION).map((p) => p.id);
          setSelectedKpIds(allIds);
          if (allIds.length > 0) {
            setGoalsMap((prev) => {
              const next = { ...prev };
              for (const pid of allIds) {
                if (!next[pid]) {
                  next[pid] = {
                    knowledge_point_id: pid,
                    total: DEFAULT_GOAL_BASE,
                    reserve: DEFAULT_GOAL_RESERVE,
                    by_kind: {},
                  };
                }
              }
              return next;
            });
          } else if (invRes.untagged_ready > 0) {
            setIncludeUntagged(true);
          }
        }
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(cause));
        setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, chapterId, category, effectiveDifficulty, assessmentOnly, refreshTick]);

  const chapterTitle = formatChapterLabel(inventory?.chapter_title, null);
  const effectiveTitle = titleEdited
    ? title
    : [chapterTitle, categoryShortDefaultTitle(category)].filter(Boolean).join(" ")
      || categoryShortDefaultTitle(category);

  const isExistingFixedPaper = Boolean(
    editing
    && !editing.practice_rules
    && editing.question_ids.length > 0
    && mode === "fixed",
  );
  const quotaModeActive = isObjective || !isExistingFixedPaper || reassembleOpen || reassembled;

  const editingQuestionIdSet = useMemo(
    () => new Set(editing?.question_ids ?? []),
    [editing],
  );
  const candidateById = useMemo(
    () => new Map(candidates.map((q) => [q.id, q])),
    [candidates],
  );

  const selectedKindSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const qid of selectedQuestionIds) {
      const q = candidateById.get(qid) ?? extraQuestionsById.get(qid);
      const label = q ? (kinds[q.kind as QuestionKind] ?? q.kind) : "其他题目";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [selectedQuestionIds, candidateById, extraQuestionsById]);

  const { eligibleAll, excludedList } = useMemo(() => {
    const ok: QuestionCandidate[] = [];
    const excluded: ExcludedCandidate[] = [];
    const onlyAssessment = category === "assessment" && assessmentOnly;
    for (const q of candidates) {
      if (q.status === "draft") continue;
      const chk = checkCandidateEligibility(q, category, editingQuestionIdSet, onlyAssessment);
      if (chk.ok) ok.push(q);
      else excluded.push({ q, reason: chk.reason, kind: chk.kind });
    }
    return { eligibleAll: ok, excludedList: excluded };
  }, [candidates, category, editingQuestionIdSet, assessmentOnly]);

  const avoidedByKpId = useMemo(() => {
    const map = new Map<number, ExcludedCandidate[]>();
    for (const item of excludedList) {
      for (const kid of item.q.knowledge_point_ids) {
        const list = map.get(kid);
        if (list) list.push(item);
        else map.set(kid, [item]);
      }
    }
    return map;
  }, [excludedList]);

  const avoidedCount =
    excludedList.length > 0 ? excludedList.length : (inventory?.excluded_conflict_count ?? 0);
  const avoidedReasonSummary = useMemo(
    () => summarizeAvoidedReasons(excludedList, category),
    [excludedList, category],
  );

  const activeSlots = useMemo(
    () => visibleSlotsForCategory(category, splitCoding),
    [category, splitCoding],
  );
  const points = useMemo(() => inventory?.points ?? [], [inventory]);
  const selectedKpSet = useMemo(() => new Set(selectedKpIds), [selectedKpIds]);
  const allChapterKpIds = useMemo(() => points.map((p) => p.id), [points]);
  const cappedSelectedKpIds = useMemo(
    () => selectedKpIds.slice(0, MAX_KP_SELECTION),
    [selectedKpIds],
  );

  // A pending question may have multiple knowledge tags. Reserve it once,
  // while keeping published availability and readiness checks based on ready items.
  const pendingByPoint = useMemo(() => {
    const map = new Map<number, ActivityPreviewQuestion[]>();
    if (isGoals) {
      for (const draft of work.drafts) {
        const id = draft.knowledge_point_ids.find((kid) => selectedKpSet.has(kid));
        if (id === undefined) continue;
        const pending = map.get(id) ?? [];
        pending.push(draft);
        map.set(id, pending);
      }
    }
    return map;
  }, [isGoals, work.drafts, selectedKpSet]);

  const poolMissing = useMemo(() => {
    if (!isGoals) return new Map<number, string[]>();
    return poolShortages(points.flatMap(pt => selectedKpSet.has(pt.id) && goalsMap[pt.id] ? [goalsMap[pt.id]] : []),
      [...eligibleAll, ...work.drafts]);
  }, [isGoals, points, selectedKpSet, goalsMap, eligibleAll, work.drafts]);

  const allGoalRows = useMemo<GoalRowView[]>(
    () =>
      points.map((pt) => {
        const enabled = selectedKpSet.has(pt.id);
        const goal = goalsMap[pt.id] ?? {
          knowledge_point_id: pt.id,
          total: DEFAULT_GOAL_BASE,
          reserve: DEFAULT_GOAL_RESERVE,
          by_kind: {},
        };
        const byKindSum = Object.values(goal.by_kind).reduce((acc, n) => acc + (n ?? 0), 0);
        const base = Math.max(goal.total, byKindSum);
        const buffer = Math.max(0, goal.reserve ?? DEFAULT_GOAL_RESERVE);
        const need = enabled ? base + buffer : 0;
        const pending = pendingByPoint.get(pt.id) ?? [];
        const generating = work.generatingByPoint?.[pt.id] ?? 0;
        const reserved = pt.ready_total + pending.length + generating;
        const kindGap = Object.entries(goal.by_kind).reduce((sum, [kind, count]) =>
          sum + Math.max(0, (count ?? 0) - (pt.ready_by_slot[kind] ?? 0)
            - pending.filter((q) => q.kind === kind).length), 0);
        const baseGap = enabled ? Math.max(0, base - reserved, kindGap - generating) : 0;
        const missing = poolMissing.get(pt.id);
        const gap = Math.max(baseGap, missing ? missing.length - generating : need - reserved);
        const localByKindShortage = Object.entries(goal.by_kind).some(([k, cnt]) => {
          if (!cnt || cnt <= 0) return false;
          return (pt.ready_by_slot[k] ?? 0) < cnt;
        });
        return { pt, enabled, goal, base, buffer, need, gap, baseGap, localByKindShortage, pending, generating, poolMissing: missing };
      }),
    [points, selectedKpSet, goalsMap, pendingByPoint, work.generatingByPoint, poolMissing],
  );

  const activePracticeTier = useMemo<PracticeTierKey>(() => {
    const enabled = allGoalRows.filter((r) => r.enabled);
    if (enabled.length === 0 || enabled.some(r => r.goal.pool_by_kind)) return "custom";
    const match = PRACTICE_TIERS.find((t) =>
      enabled.every((r) => r.goal.total === t.base && (r.goal.reserve ?? DEFAULT_GOAL_RESERVE) === t.reserve),
    );
    return match ? match.key : "custom";
  }, [allGoalRows]);

  const eligibleScoped = useMemo(() => {
    return eligibleAll.filter((q) => {
      if (difficulty !== "all" && (q.difficulty ?? "") !== difficulty) return false;
      if (points.length === 0) return true;
      if (selectedKpSet.size === 0 && !includeUntagged) return false;
      const inKp = q.knowledge_point_ids.some((kid) => selectedKpSet.has(kid));
      if (inKp) return true;
      return includeUntagged && q.knowledge_point_ids.length === 0;
    });
  }, [eligibleAll, difficulty, points.length, selectedKpSet, includeUntagged]);

  const paperQuotas = useMemo(() => isObjective ? fixedPracticeQuotas(fixedTarget) : quotas,
    [isObjective, quotas, fixedTarget]);

  const inventoryRows = useMemo<QuotaRowView[]>(() => {
    return activeSlots.map((slot) => {
      const need = Math.max(0, paperQuotas[slot] ?? 0);
      const avail = eligibleScoped.filter((q) => slotForQuestion(q, splitCoding) === slot).length;
      const draft = inventory?.draft_by_slot[slot] ?? 0;
      const gap = Math.max(0, need - avail);
      return { slot, label: SLOT_LABELS[slot] ?? slot, need, avail, draft, gap };
    });
  }, [activeSlots, paperQuotas, eligibleScoped, splitCoding, inventory]);

  const quotaRows = useMemo(() => {
    if (!isAssessment && !isObjective && !allocation) return inventoryRows;
    const occupied = selectedQuestionIds.map((id) => {
      const item = candidateById.get(id) ?? extraQuestionsById.get(id);
      return item ? slotForQuestion(item, splitCoding) : "";
    });
    for (const item of work.drafts) occupied.push(slotForQuestion(item, splitCoding));
    return paperGaps(inventoryRows, occupied);
  }, [isAssessment, isObjective, allocation, selectedQuestionIds, work.drafts, candidateById, extraQuestionsById, splitCoding, inventoryRows]);

  const totalTargetCount =
    mode === "goals"
      ? allGoalRows.reduce((s, r) => (r.enabled ? s + r.base : s), 0)
      : quotaRows.reduce((s, r) => s + r.need, 0);

  const totalGap =
    mode === "goals"
      ? allGoalRows.reduce((s, r) => s + r.gap, 0)
      : Math.max(0, quotaRows.reduce((s, r) => s + r.gap, 0) - work.generating);

  const draftCount = Math.max(inventory?.total_draft ?? 0, work.drafts.length);
  const totalReadyCount =
    eligibleAll.length > 0 ? eligibleAll.length : (inventory?.total_ready ?? 0);
  const isColdStart = Boolean(
    inventory && !loading && totalReadyCount === 0 && !isExistingFixedPaper,
  );

  // Compute effective right tab safely
  const activeReviewView =
    isGoals ? objRightTab === "review" : fixedRightTab === "review";

  const reviewSession = useDraftReviewSession({
    enabled: Boolean(!isChapterFillRunning && activeReviewView),
    courseId,
    chapterId,
    category,
    allChapterKpIds,
    reloadSignal: reviewReloadSignal,
    onInventoryMutated: () => setRefreshTick((n) => n + 1),
    onReviewed: category === "programming_practice" && smart && allocation ? (items, status) => {
      if (status !== "approved") {
        setSelectedQuestionIds(prev => prev.filter(id => !items.some(item => item.id === id)));
        return;
      }
      // Only fill remaining programming slots. A chapter review can include
      // other drafts, and must not replace manually selected questions.
      const available = items.filter(q => q.has_samples && q.knowledge_point_ids.some(id => selectedKpSet.has(id)));
      const additions = quotaRows.flatMap(row => available.filter(q => slotForQuestion(q, splitCoding) === row.slot)
        .slice(0, row.gap));
      setExtraQuestionsById(prev => new Map([...prev, ...additions.map(q => [q.id, q] as const)]));
      setSelectedQuestionIds(prev => [...new Set([...prev, ...additions.map(q => q.id)])]);
    } : undefined,
    paper: isAssessment || isObjective ? {
      practiceMode: isObjective ? mode : undefined,
      scope: reviewIds ? "paper" : "chapter",
      draftIds: work.drafts.map((q) => q.id),
      drafts: work.drafts,
      focusId: reviewIds?.length === 1 ? reviewIds[0] : null,
      assessmentOnly: isAssessment ? assessmentOnly : undefined, canAdd: !isGoals && !paperBlocked && !work.generating && (!quotaModeActive || totalGap > 0),
      onStatus: (ids, status) => {
        if (isGoals) {
          if (status !== "pending") work.setDrafts((prev) => prev.filter((q) => !ids.includes(q.id)));
          return;
        }
        const affected = work.drafts.filter((q) => ids.includes(q.id));
        if (status === "approved") {
          setSelectedQuestionIds((prev) => {
            const ready = new Set([...prev, ...affected.map((q) => q.id)]);
            return work.order.filter((id) => ready.has(id));
          });
          setExtraQuestionsById((prev) => new Map([...prev, ...affected.map((q) => [q.id, q] as const)]));
        } else {
          setSelectedQuestionIds((prev) => prev.filter((id) => !ids.includes(id)));
        }
        if (status !== "pending") work.setDrafts((prev) => prev.filter((q) => !ids.includes(q.id)));
      },
      onAdd: (item) => {
        if (quotaModeActive && !totalGap) return;
        setExtraQuestionsById((prev) => new Map(prev).set(item.id, item));
        setSelectedQuestionIds((prev) => prev.includes(item.id) ? prev : [...prev, item.id]);
      },
      onRemove: (id) => work.setDrafts((prev) => prev.filter((q) => q.id !== id)),
      onRefresh: work.reload,
      onBack: () => {
        setReviewIds(null);
        if (isGoals) setObjRightTab("preview");
        else setFixedRightTab("paper");
      },
    } : undefined,
  });

  const reviewBusy = reviewSession.summary.busy;
  useEffect(() => {
    onBusyChange(planning || saving || assembling || fillSubmitting || reviewBusy);
  }, [planning, saving, assembling, fillSubmitting, reviewBusy, onBusyChange]);

  const effectiveObjRightTab: ObjectiveRightTab =
    objRightTab === "review" && !isChapterFillRunning ? "review" :
    objRightTab === "tune" ? "tune" :
    objRightTab === "plan" && totalGap > 0 ? "plan" :
    !objRightTab && isColdStart && !work.tracking && totalGap > 0 ? "plan" : "preview";

  const effectiveFixedRightTab = useMemo<FixedRightTab>(() => {
    const canKeepReview =
      !isChapterFillRunning && (draftCount > 0 || reviewSession.items.length > 0);
    if (fixedRightTab === "review" && (isAssessment || isObjective || canKeepReview)) return "review";
    if (fixedRightTab === "custom") return "custom";
    if (!isAssessment && !isObjective && isColdStart && selectedQuestionIds.length === 0) return "blueprint";
    if (fixedRightTab === "picker") return "picker";
    return "paper";
  }, [
    fixedRightTab,
    isAssessment,
    isObjective,
    isChapterFillRunning,
    draftCount,
    reviewSession.items.length,
    isColdStart,
    selectedQuestionIds.length,
  ]);

  const inReviewMode =
    isGoals
      ? effectiveObjRightTab === "review"
      : effectiveFixedRightTab === "review";

  // Objective fill plan (supports full vs base scale & per-KP overrides, unified with submit payload!)
  const objectiveFillPlan = useMemo<ObjectiveFillPlanResult>(() => {
    const enabled = allGoalRows.filter((r) => r.enabled);
    const fullTotal = enabled.reduce((s, r) => s + r.gap, 0);
    const baseTotal = enabled.reduce((s, r) => s + r.baseGap, 0);
    const useBaseScale = fillScale === "base" && baseTotal > 0;
    const entries = enabled.map((r) => {
      const override = kpFillOverrides[r.pt.id];
      const count =
        override !== undefined
          ? Math.max(0, Math.min(20, override))
          : useBaseScale
            ? r.baseGap
            : r.gap;
      return practiceEntry(r, count);
    });
    const plan = practiceBatches(entries, fillRatios);
    const { quotaByKpId } = plan;
    const total = practiceTotal(plan.totals);
    return {
      totals: plan.totals,
      quotas: plan.quotas,
      quotaByKpId,
      batches: plan.batches,
      needsBatchSplit: plan.needsBatchSplit,
      total,
      fullTotal,
      baseTotal,
    };
  }, [allGoalRows, fillScale, kpFillOverrides, fillRatios]);

  // Fixed practice has one source of truth: its actual open slots. Never apply
  // a mix restored from an older draft or from the knowledge point editor.
  const fixedPreset = isObjective ? "match_paper" : fillPreset;
  const assessmentFillPlan = planAssessmentFill(quotaRows, fixedPreset, fillRatios);

  const goalsList = useMemo<ActivityAssemblyGoalItem[]>(
    () =>
      points
        .filter((pt) => selectedKpSet.has(pt.id))
        .slice(0, MAX_KP_SELECTION)
        .map((pt) => {
          const raw = goalsMap[pt.id] ?? {
            knowledge_point_id: pt.id,
            total: DEFAULT_GOAL_BASE,
            reserve: DEFAULT_GOAL_RESERVE,
            by_kind: {},
          };
          return {
            knowledge_point_id: pt.id,
            total: Math.max(0, Math.min(500, Math.floor(raw.total || 0))),
            reserve: Math.max(0, Math.min(500, Math.floor(raw.reserve ?? DEFAULT_GOAL_RESERVE))),
            by_kind: raw.by_kind ?? {},
            pool_by_kind: raw.pool_by_kind,
          };
        }),
    [points, selectedKpSet, goalsMap],
  );

  const goalsSig = useMemo(
    () => `${refreshTick}:${JSON.stringify(goalsList)}`,
    [refreshTick, goalsList],
  );
  const activeGoalsPreview =
    goalsPreviewState && goalsPreviewState.sig === goalsSig ? goalsPreviewState.data : null;
  const activeGoalsPreviewError =
    goalsPreviewState && goalsPreviewState.sig === goalsSig ? goalsPreviewState.error : "";

  const baseShortGoalRows = useMemo(
    () =>
      allGoalRows.filter(
        (r) => r.enabled && (r.base <= 0 || r.pt.ready_total < r.base || r.localByKindShortage),
      ),
    [allGoalRows],
  );

  const reserveShortGoalRows = useMemo(
    () =>
      allGoalRows.filter(
        (r) => r.enabled && r.base > 0 && r.pt.ready_total >= r.base && !r.localByKindShortage && r.gap > 0,
      ),
    [allGoalRows],
  );

  // Strict three-tier Publish Gate (HI-17)
  const publishGate = useMemo<PublishGateState>(() => {
    if (work.loadError) return { status: "blocked", reason: "草稿读取失败，重新加载后可继续编辑" };
    if (paperBlocked || work.generating || (!isGoals && work.drafts.length) || work.error) {
      const label = isObjective ? "本次练习" : "本卷";
      return { status: "blocked", reason: work.error || (paperBlocked ? "正在核对组卷草稿，请稍后再发布"
        : work.generating ? label + "正在生成题目" : label + "有 " + work.drafts.length + " 道题待审，审核或移出后可发布") };
    }
    if (loading && !inventory) {
      return { status: "blocked", reason: "正在加载本章可用题库，请稍候后再发布。" };
    }
    if (loadError || !inventory) {
      return { status: "blocked", reason: "本章题库加载失败，暂不可发布，可先保存草稿或重试。" };
    }
    if (mode === "goals") {
      const selectedRows = allGoalRows.filter((r) => r.enabled);
      if (selectedRows.length === 0) {
        return { status: "blocked", reason: "尚未勾选知识点，请先选择知识点或保存草稿。" };
      }

      const evaluated = selectedRows.map((r) => {
        const srv = activeGoalsPreview?.goal_rows?.find(
          (g) => g.knowledge_point_id === r.pt.id,
        );
        const avail = srv ? srv.available_ready : r.pt.ready_total;
        const base = srv ? srv.required_total : r.base;
        const buffer = srv ? (srv.reserve ?? 0) : r.buffer;
        const hasByKindShortage = srv
          ? Object.values(srv.by_kind_shortages).some((v) => v > 0)
          : r.localByKindShortage;
        return {
          title: r.pt.title,
          avail,
          base,
          buffer,
          hasByKindShortage,
          meetsBase: base > 0 && avail >= base && !hasByKindShortage,
          meetsFull: base > 0 && avail >= base + buffer && !hasByKindShortage && !r.gap,
        };
      });

      const baseShort = evaluated.filter((e) => !e.meetsBase);
      if (baseShort.length > 0) {
        const first = baseShort[0];
        const detail =
          first.base <= 0
            ? `${first.title} 每轮题数需大于 0`
            : first.hasByKindShortage && first.avail >= first.base
              ? `${first.title} 未满足指定题型要求`
              : `${first.title} 仅 ${first.avail} 题 / 需基础 ${first.base} 题`;
        const suffix = baseShort.length > 1 ? ` 等 ${baseShort.length} 个知识点` : "";
        return {
          status: "blocked",
          reason: `部分知识点基础题不足（如 ${detail}${suffix}），请先 AI 补题、取消启用或保存草稿。`,
        };
      }

      if (activeGoalsPreview && !activeGoalsPreview.ok && activeGoalsPreview.feasible_goals) {
        const byId = new Map(
          activeGoalsPreview.feasible_goals.map((fg) => [fg.knowledge_point_id, fg]),
        );
        const baseFeasible = goalsList.every((g) => {
          const f = byId.get(g.knowledge_point_id);
          if (!f || f.total < g.total) return false;
          return Object.entries(g.by_kind).every(([k, cnt]) => {
            if (!cnt || cnt <= 0) return true;
            return (f.by_kind[k as ObjectivePracticeKind] ?? 0) >= cnt;
          });
        });
        if (!baseFeasible) {
          return {
            status: "blocked",
            reason: "多个知识点共用了同一批题目，不重复抽题时无法同时满足基础题数，请先补题或保存草稿。",
          };
        }
      }

      const bufferShort = evaluated.filter((e) => !e.meetsFull);
      if (bufferShort.length > 0 || (activeGoalsPreview && !activeGoalsPreview.ok)) {
        return {
          status: "degraded",
          reason: `${Math.max(1, bufferShort.length)} 个知识点答错再练的题不够，不影响发布。`,
        };
      }

      return {
        status: "full",
        reason: "全部知识点题库充足，可以直接发布。",
      };
    }

    if (selectedQuestionIds.length === 0) {
      return {
        status: "blocked",
        reason:
          eligibleAll.length === 0
            ? "本章暂无可用题，请先 AI 补题或保存草稿。"
            : "当前已选题数为 0 题，请先自动抽卷或手动选题，也可保存草稿。",
      };
    }
    if (category === "assessment" && selectedQuestionIds.length > 100) {
      return {
        status: "blocked",
        reason: `章末测验最多 100 题（当前已选 ${selectedQuestionIds.length} 题），请减少题目后再发布。`,
      };
    }
    if (!quotaModeActive) {
      return {
        status: "full",
        reason: `当前 ${selectedQuestionIds.length} 题可直接保存，也可继续换题或调序。`,
      };
    }
    if (totalTargetCount > 0 && selectedQuestionIds.length < totalTargetCount) {
      return {
        status: "degraded",
        reason: `当前已选 ${selectedQuestionIds.length} 题，少于目标 ${totalTargetCount} 题，将按现有题池发布。`,
      };
    }
    return {
      status: "full",
      reason: "已选题数满足目标配额，可直接发布。",
    };
  }, [
    loading,
    paperBlocked, work.loadError, work.generating, work.drafts.length, work.error, isObjective, isGoals,
    inventory,
    loadError,
    mode,
    allGoalRows,
    activeGoalsPreview,
    goalsList,
    selectedQuestionIds.length,
    eligibleAll.length,
    category,
    quotaModeActive,
    totalTargetCount,
  ]);

  const { resetRound } = work;
  // Run fixed auto-assemble
  const runFixedAssemble = useCallback(
    async (
      targetQuotas: Record<string, number>,
      opts?: { reroll?: boolean; silentShortageToast?: boolean; markReassembled?: boolean },
    ) => {
      if (selectedKpIds.length === 0 && !includeUntagged && points.length > 0) {
        setError("请至少勾选一个知识点，或勾选包含未关联知识点的题目。");
        return;
      }
      const activeQuotas: Record<string, number> = {};
      for (const slot of activeSlots) {
        const val = Math.max(0, Math.floor(targetQuotas[slot] ?? 0));
        if (val > 0) activeQuotas[slot] = val;
      }
      if (Object.keys(activeQuotas).length === 0) {
        setError("请至少设置一种题型的目标抽取题数。");
        return;
      }

      // Smart fallback: if requested slots have 0 eligible matches while other eligible slots > 0,
      // draw up to preset total from available eligible slots so new exams never open with 0 questions.
      const requestedTotal = Object.values(activeQuotas).reduce((a, b) => a + b, 0);
      const matchedAvail = Object.keys(activeQuotas).reduce(
        (sum, slot) =>
          sum + eligibleScoped.filter((q) => slotForQuestion(q, splitCoding) === slot).length,
        0,
      );
      let effectiveQuotas = activeQuotas;
      if (category !== "objective_practice" && matchedAvail === 0 && eligibleScoped.length > 0) {
        const fallback: Record<string, number> = {};
        let budget = requestedTotal;
        for (const slot of activeSlots) {
          if (budget <= 0) break;
          const cnt = eligibleScoped.filter((q) => slotForQuestion(q, splitCoding) === slot).length;
          if (cnt > 0) {
            const take = Math.min(cnt, budget);
            fallback[slot] = take;
            budget -= take;
          }
        }
        if (Object.keys(fallback).length > 0) effectiveQuotas = fallback;
      }

      if (opts?.markReassembled) setReassembled(true);
      setAssembling(true);
      setError("");
      try {
        const res = await courseStudioApi.previewActivityAssembly(courseId, {
          chapter_id: chapterId,
          category,
          mode: "fixed",
          difficulty,
          knowledge_point_ids: selectedKpIds.slice(0, MAX_KP_SELECTION),
          include_untagged: includeUntagged || points.length === 0,
          quotas: effectiveQuotas,
          ...(category === "assessment" ? { assessment_only: assessmentOnly } : {}),
          ...(opts?.reroll && selectedQuestionIds.length > 0
            ? { exclude_question_ids: selectedQuestionIds.slice(0, 500) }
            : {}),
        });
        const pickedQuestions = Array.isArray(res?.questions) ? res.questions : [];
        if (category !== "programming_practice") resetRound();
        setSelectedQuestionIds(pickedQuestions.map((q) => q.id));
        if (pickedQuestions.length > 0) {
          setExtraQuestionsById((prev) => {
            const next = new Map(prev);
            for (const q of pickedQuestions) next.set(q.id, q);
            return next;
          });
        }
        setSwapIndex(null);
        setFixedRightTab("paper");

        if (!opts?.silentShortageToast && !res.ok && res.total_shortage > 0) {
          toast.add({
            title: `已按现有可用题抽入 ${pickedQuestions.length} 题（还缺 ${res.total_shortage} 道）`,
            type: "info",
          });
        }
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setAssembling(false);
      }
    },
    [
      selectedKpIds,
      resetRound,
      includeUntagged,
      points.length,
      activeSlots,
      eligibleScoped,
      splitCoding,
      courseId,
      chapterId,
      category,
      difficulty,
      assessmentOnly,
      selectedQuestionIds,
    ],
  );

  // Auto-assemble on open for new Assessment & Programming Practice (zero "已选 0 题" red wall!)
  useEffect(() => {
    if (editing || paperBlocked || smart) return;
    if (category !== "assessment" && category !== "programming_practice") return;
    if (loading || !inventory || !kpInitialized || assembling) return;
    if (autoAssembledRef.current || selectedQuestionIds.length > 0) return;
    if (eligibleScoped.length === 0) return;
    autoAssembledRef.current = true;
    void runFixedAssemble(quotas, { reroll: false, silentShortageToast: true });
  }, [
    editing,
    paperBlocked,
    smart,
    category,
    loading,
    inventory,
    kpInitialized,
    assembling,
    selectedQuestionIds.length,
    eligibleScoped.length,
    quotas,
    runFixedAssemble,
  ]);

  // Background goals feasibility verification when ready > 0
  const runGoalsPreview = useCallback(async () => {
    if (goalsList.length === 0) return;
    const sig = goalsSig;
    setAssembling(true);
    try {
      const res = await courseStudioApi.previewActivityAssembly(courseId, {
        chapter_id: chapterId,
        category,
        mode: "goals",
        difficulty: "all",
        knowledge_point_ids: selectedKpIds.slice(0, MAX_KP_SELECTION),
        include_untagged: false,
        goals: goalsList,
      });
      setGoalsPreviewState({ sig, data: res, error: "" });
    } catch (e) {
      setGoalsPreviewState({ sig, data: null, error: errorMessage(e) });
    } finally {
      setAssembling(false);
    }
  }, [courseId, chapterId, category, selectedKpIds, goalsList, goalsSig]);

  function togglePracticeMode() {
    const next = isGoals ? "fixed" : "goals";
    setAllocation(null);
    setRequestedMode(next);
    setMode(next);
    setReviewIds(null);
    setFixedRightTab("paper");
    setObjRightTab("preview");
    setError("");
  }

  async function allocateActivity() {
    if (planRequest.current || work.drafts.length || isChapterFillRunning || paperBlocked) return;
    const request = new AbortController();
    planRequest.current = request;
    setPlanning(true);
    setError("");
    try {
      const result = await courseStudioApi.planActivity(courseId, {
        chapter_id: chapterId, category, mode, minutes, difficulty: fillDiff, assessment_only: assessmentOnly,
      }, request.signal);
      if (request.signal.aborted) return;
      if (category === "programming_practice" && result.rows.length === 0 && result.estimated_seconds === 0) {
        setPlanAdvice(result.strategy);
        return;
      }
      setPlanAdvice("");
      const plan = applyActivityPlan(result, isGoals ? [] : eligibleAll, fillDiff);
      if (!plan.ids.length || plan.ids.some(id => !allChapterKpIds.includes(id))) {
        throw new Error("章节知识点已变更，请重新打开工作台。");
      }
      autoAssembledRef.current = true;
      resetRound();
      setAllocation(result);
      setSelectedKpIds(plan.ids);
      setIncludeUntagged(false);
      setReassembled(true);
      setReviewIds(null);
      setDifficulty("all");
      if (isGoals) {
        setPoolMinutes(minutes);
        setGoalsMap(plan.goals);
        setKpFillOverrides({});
        setFillScale("full");
        setObjRightTab("preview");
      } else {
        setSelectedQuestionIds(plan.questions);
        setFixedRightTab("paper");
        if (isObjective) {
          setFixedTarget({ total: plan.slots.length, preset: "custom", pointIds: plan.pointIds,
            custom: practiceCounts(100, objectiveWeights(plan.slots)) });
        } else {
          setSplitCoding(true);
          setQuotas(plan.quotas);
          if (isAssessment) setAssessmentPointIds(plan.pointIds);
          setFillPreset("match_paper");
          setAssessmentTier("custom");
          setProgrammingTier("custom");
          const missing = (k: CodingSlotKey) => (plan.quotas[k] ?? 0) -
            plan.questions.filter(id => candidateById.get(id)?.coding_type === k).length;
          setCodingFillCounts({ fill_code: missing("fill_code"), debug: missing("debug"), design: missing("design") });
        }
      }
    } catch (cause) {
      if (!request.signal.aborted) setError(errorMessage(cause));
    } finally {
      planRequest.current = null;
      if (!request.signal.aborted) setPlanning(false);
    }
  }

  // Handlers
  function handleSelectPracticeTier(tierKey: Exclude<PracticeTierKey, "custom">) {
    const def = PRACTICE_TIERS.find((t) => t.key === tierKey);
    if (!def) return;
    setKpFillOverrides({});
    setGoalsMap((prev) => {
      const next = { ...prev };
      const targetIds = selectedKpIds.length > 0 ? selectedKpIds : points.map((p) => p.id);
      for (const pid of targetIds) {
        const cur = next[pid] ?? {
          knowledge_point_id: pid,
          total: def.base,
          reserve: def.reserve,
          by_kind: {},
        };
        next[pid] = { ...cur, pool_by_kind: undefined, total: def.base, reserve: def.reserve };
      }
      return next;
    });
  }

  function handleSelectAssessmentPreset(key: Exclude<AssessmentTierKey, "custom">) {
    const preset = ASSESSMENT_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    setAssessmentTier(key);
    setAssessmentPointIds(undefined);
    setSplitCoding(false);
    const nextQuotas = { ...preset.quotas };
    setQuotas(nextQuotas);
    if (fillPreset === "match_paper") {
      setFillRatios({
        single: nextQuotas.single_choice ?? 0,
        multiple: nextQuotas.multiple_choice ?? 0,
        true_false: nextQuotas.boolean ?? 0,
        fill_blank: nextQuotas.fill ?? 0,
      });
    }
    if (!isColdStart && eligibleScoped.length > 0) {
      void runFixedAssemble(nextQuotas, {
        reroll: false,
        silentShortageToast: true,
        markReassembled: isExistingFixedPaper,
      });
    }
  }

  function handleSelectProgrammingPreset(key: Exclude<ProgrammingTierKey, "custom">) {
    const preset = PROGRAMMING_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    setProgrammingTier(key);
    const nextQuotas = { ...preset.quotas };
    setQuotas(nextQuotas);
    setCodingFillCounts({
      fill_code: nextQuotas.fill_code ?? 0,
      debug: nextQuotas.debug ?? 0,
      design: nextQuotas.design ?? 0,
    });
    if (!isColdStart && eligibleScoped.length > 0) {
      void runFixedAssemble(nextQuotas, {
        reroll: false,
        silentShortageToast: true,
        markReassembled: isExistingFixedPaper,
      });
    }
  }

  function handleToggleKp(kpId: number, checked: boolean) {
    setSelectedKpIds((prev) => {
      if (checked) {
        return prev.includes(kpId) || prev.length >= MAX_KP_SELECTION ? prev : [...prev, kpId];
      }
      return prev.filter((id) => id !== kpId);
    });
    if (checked) {
      setGoalsMap((prev) =>
        prev[kpId]
          ? prev
          : {
              ...prev,
              [kpId]: {
                knowledge_point_id: kpId,
                total: DEFAULT_GOAL_BASE,
                reserve: DEFAULT_GOAL_RESERVE,
                by_kind: {},
              },
            },
      );
    }
  }

  function handleSelectAllKps() {
    const ids = points.slice(0, MAX_KP_SELECTION).map((p) => p.id);
    setSelectedKpIds(ids);
    setGoalsMap((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (!next[id]) {
          next[id] = {
            knowledge_point_id: id,
            total: DEFAULT_GOAL_BASE,
            reserve: DEFAULT_GOAL_RESERVE,
            by_kind: {},
          };
        }
      }
      return next;
    });
  }

  function handleUpdateGoalField(kpId: number, field: "total" | "reserve", value: number) {
    setKpFillOverrides((prev) => {
      if (prev[kpId] === undefined) return prev;
      const next = { ...prev };
      delete next[kpId];
      return next;
    });
    setGoalsMap((prev) => {
      const cur = prev[kpId] ?? {
        knowledge_point_id: kpId,
        total: DEFAULT_GOAL_BASE,
        reserve: DEFAULT_GOAL_RESERVE,
        by_kind: {},
      };
      if (cur.pool_by_kind && field === "total") {
        const size = Object.values(cur.pool_by_kind).reduce((sum,n) => sum+n,0);
        const total = Math.min(size, Math.max(1, value, Object.values(cur.by_kind).reduce((s,n) => s+n,0)));
        return { ...prev, [kpId]: { ...cur, total, reserve: size - total } };
      }
      return {
        ...prev,
        [kpId]: { ...cur, [field]: value },
      };
    });
  }

  function handleAdjustKpFillCount(kpId: number, delta: number) {
    const curQuota = objectiveFillPlan.quotaByKpId.get(kpId);
    const curCount = curQuota
      ? practiceTotal(curQuota)
      : 0;
    const next = Math.max(0, Math.min(20, curCount + delta));
    setKpFillOverrides((prev) => ({ ...prev, [kpId]: next }));
  }

  function handleFillPresetChange(nextPreset: StudioMixPresetKey, presetRatios?: StudioMixRatios) {
    if (isGoals) setGoalsMap(prev => Object.fromEntries(Object.entries(prev).map(([id, goal]) =>
      [id, { ...goal, pool_by_kind: undefined }])));
    if (isAssessment && nextPreset !== "match_paper" && assessmentPointIds) {
      setAssessmentPointIds(Object.fromEntries(Object.entries(assessmentPointIds)
        .filter(([slot]) => !SLOT_TO_OBJECTIVE_API[slot])));
    }
    setFillPreset(nextPreset);
    setFillSingleHitZero(false);
    if (nextPreset === "custom") {
      setFillRatios({ ...customMixRatios });
    } else if (nextPreset === "match_paper") {
      setFillRatios({
        single: quotas.single_choice ?? 0,
        multiple: quotas.multiple_choice ?? 0,
        true_false: quotas.boolean ?? 0,
        fill_blank: quotas.fill ?? 0,
      });
    } else if (presetRatios) {
      setFillRatios({ ...presetRatios });
    }
  }

  function handleFillCustomFieldChange(
    field: Exclude<PracticeObjectiveKey, "single">,
    value: number,
  ) {
    const { ratios: clamped, singleHitZero } = clampCustomMixRatios(customMixRatios, field, value);
    setCustomMixRatios(clamped);
    setFillRatios(clamped);
    setFillSingleHitZero(singleHitZero);
  }

  function handleQuotaChange(slot: string, value: number) {
    setQuotas((prev) => ({ ...prev, [slot]: value }));
    if (category === "assessment") setAssessmentTier("custom");
    if (category === "programming_practice") setProgrammingTier("custom");
  }

  async function submitGoalFill(single?: GoalRowView, retry = false) {
    if (paperBlocked || fillSubmitting || isChapterFillRunning) return;
    const entries = single
      ? [practiceEntry(single, single.gap)]
      : allGoalRows.filter((r) => r.enabled).map((r) => {
          const quota = objectiveFillPlan.quotaByKpId.get(r.pt.id);
          return practiceEntry(r, quota ? practiceTotal(quota) : 0);
        });
    if (retry && work.batch) {
      let remaining = work.batch.failed;
      for (const entry of entries) {
        entry.count = Math.min(remaining, entry.count);
        remaining -= entry.count;
      }
    }
    const plan = practiceBatches(entries, fillRatios);
    const requested = entries.reduce((n, entry) => n + entry.count, 0);
    if (!requested) return;
    if (requested + work.drafts.length > 500) {
      setError("一次最多保留 500 道待审题，请先审核已有题目或减少补题数。");
      return;
    }
    setFillSubmitting(true);
    setError("");
    try {
      const results = await submitPracticeJobs(courseId, chapterId, editing?.id, fillDiff, plan.batches);
      const ids = results.flatMap((r) => r.status === "fulfilled" ? [r.value.id] : []);
      const errors = results.flatMap((r) => r.status === "rejected" ? [errorMessage(r.reason)] : []);
      if (!ids.length) {
        setError(errors.join("，") || "补题任务提交失败");
        return;
      }
      setKpFillOverrides({});
      setObjRightTab("preview");
      setReviewIds(null);
      setReassembled(true);
      await work.start(requested, ids, errors.join("，"), false, Object.fromEntries(
        entries.filter((e) => e.count).map((entry) => [entry.id, entry.count]),
      ));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setFillSubmitting(false);
    }
  }

  async function handleSubmitFixedAiFill(replace = false, retry = false) {
    if (fillSubmitting || isChapterFillRunning) return;
    setFillSubmitting(true);
    setError("");
    try {
      if (isAssessment || isObjective) {
        let rows = replace ? paperGaps(inventoryRows, []) : quotaRows;
        if (retry && work.batch && work.batch.failed < totalGap) {
          const gaps = Object.fromEntries(rows.map((r) => [r.slot, r.gap]));
          const counts = allocateStudioCounts(work.batch.failed, gaps, activeSlots);
          rows = rows.map((row) => ({ ...row, gap: counts[row.slot] }));
        }
        const plan = planAssessmentFill(rows, fixedPreset, fillRatios);
        if (paperBlocked || plan.total <= 0) return;
        if (isObjective && totalTargetCount > 500) {
          setError("固定题单最多 500 道题，请减少题量。");
          return;
        }
        if (isAssessment && (totalTargetCount > 100 || plan.codingTotal > 12)) {
          setError("章末测验最多 100 题，单次 AI 编程补题最多 12 道。");
          return;
        }
        const slots = openPracticeSlots(slotPoints, rows, replace ? [] : occupiedQuestions, validPoints);
        const exact = isAssessment ? assessmentBindings(slots, selectedKpIds, plan) : undefined;
        if (isAssessment && exact && exact.quotas.length > 60) {
          setError("单次测验补题最多覆盖 60 个知识点，请减少题量。");
          return;
        }
        const results = isObjective
          ? await submitFixedSlots(courseId, chapterId, editing?.id, fillDiff, slots)
          : await submitAssessmentJobs(courseId, chapterId, plan, selectedKpIds, fillDiff, exact);
        const ids = results.flatMap((r) => r.status === "fulfilled" ? [r.value.id] : []);
        const failures = results.flatMap((r) => r.status === "rejected" ? [errorMessage(r.reason)] : []);
        if (!ids.length) {
          setError(failures.join("，") || "补题任务提交失败");
          return;
        }
        autoAssembledRef.current = true;
        setFixedRightTab("paper");
        setReassembled(true);
        await work.start(plan.total, ids, failures.join("，"), replace);
        return;
      } else {
        const smartGaps = allocation && !manual ? planGaps(allocation, occupiedQuestions, quotaRows) : null;
        const counts = smartGaps ? assessmentFillPlan.codingCounts : codingFillCounts;
        const pointIds = smartGaps?.exact ? smartGaps.coding : selectedKpIds;
        const codingTotal = counts.fill_code + counts.debug + counts.design;
        if (codingTotal <= 0 || codingTotal > 12) return;
        await courseStudioApi.generateCodingExercises(courseId, chapterId, {
          counts,
          difficulty: fillDiff as CodingExerciseDifficulty,
          usage: "both",
          ...(pointIds.length > 0 ? { knowledge_point_ids: pointIds.slice(0, 20) } : {}),
          enable_blind_solve: true,
        });
        toast.add({
          title: `已提交 AI 编程补题任务（${codingTotal} 道待审题）`,
          type: "success",
        });
      }
      handleFillSubmitted();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setFillSubmitting(false);
    }
  }

  async function handleFillUncoveredAssessmentKps(uncoveredKpIds: number[]) {
    if (fillSubmitting || isChapterFillRunning || uncoveredKpIds.length === 0) return;
    const plan = buildStudioPointQuotaPlan(
      uncoveredKpIds.map((id) => ({ id, count: 1 })),
      STUDIO_MIX_PRESETS.choice_mix.ratios,
    );
    if (plan.batches.length === 0) return;
    setFillSubmitting(true);
    setError("");
    try {
      const batchCount = await submitBatchedPointQuotas(courseId, chapterId, plan.batches, {
        difficulty: mapObjectiveDifficulty(fillDiff),
        usage: "assessment",
      });
      toast.add({
        title:
          batchCount > 1
            ? `已分 ${batchCount} 批为 ${uncoveredKpIds.length} 个未覆盖知识点提交测验出题任务`
            : `已为 ${uncoveredKpIds.length} 个未覆盖知识点提交测验专用出题任务`,
        type: "success",
      });
      handleFillSubmitted();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setFillSubmitting(false);
    }
  }

  function moveSelectedQuestion(idx: number, dir: -1 | 1) {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= selectedQuestionIds.length) return;
    setSelectedQuestionIds((prev) => {
      const copy = [...prev];
      [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
      return copy;
    });
  }

  function toggleQuestionInPaper(qid: string) {
    setSelectedQuestionIds((prev) =>
      prev.includes(qid) ? prev.filter((id) => id !== qid) : [...prev, qid],
    );
  }

  // Construct swap target for ActivitySwapDialog
  const swapTarget = useMemo<ActivityPreviewQuestion | null>(() => {
    if (swapIndex === null) return null;
    const qid = selectedQuestionIds[swapIndex];
    if (!qid) return null;
    const extra = extraQuestionsById.get(qid);
    if (extra) return extra;
    const cand = candidateById.get(qid);
    if (!cand) return null;
    return {
      id: cand.id,
      title: cand.title,
      kind: cand.kind,
      slot: slotForQuestion(cand, splitCoding),
      coding_type: cand.coding_type ?? "",
      difficulty: cand.difficulty ?? "",
      usage: cand.usage ?? "both",
      has_samples: cand.has_samples,
      prompt_preview: cand.prompt_preview ?? "",
      knowledge_point_ids: cand.knowledge_point_ids,
      knowledge_point_titles: cand.knowledge_point_ids
        .map((id) => points.find((p) => p.id === id)?.title ?? "")
        .filter(Boolean),
      usages: cand.usages,
      used_in_assessment: cand.used_in_assessment,
      used_in_practice: cand.used_in_practice,
      used_in_inserted_page: cand.used_in_inserted_page,
    };
  }, [swapIndex, selectedQuestionIds, extraQuestionsById, candidateById, splitCoding, points]);

  async function handleSave(targetPublished: boolean) {
    if (paperBlocked || reviewBusy || fillSubmitting || assembling) return;
    const trimmed = effectiveTitle.trim();
    if (!trimmed) {
      setError("请填写活动名称。");
      return;
    }
    if (targetPublished && publishGate.status === "blocked") {
      setError(publishGate.reason);
      return;
    }
    if (mode === "goals") {
      if (goalsList.length === 0) {
        setError("请至少选择一个知识点。");
        return;
      }
      const empty = goalsList.find(
        (g) => g.total <= 0 && !Object.values(g.by_kind).some((v) => (v ?? 0) > 0),
      );
      if (empty) {
        setError("每个已选知识点的每轮基础题数需大于 0。");
        return;
      }
    } else if (targetPublished && selectedQuestionIds.length === 0) {
      setError("固定题单发布前请至少选入 1 道题目，或先保存草稿。");
      return;
    }


    setSaving(true);
    setError("");
    try {
      // A saved activity stores question IDs only. Keep unfilled exam slots in the teacher's workspace.
      const savePrivately = isAssessment
        ? work.tracking || editing?.published || (totalGap > 0 && assessmentPointIds)
        : isObjective && editing?.published;
      if (!targetPublished && savePrivately) {
        await work.save();
        toast.add({ title: isObjective ? "修改已暂存，已发布的练习保持不变" : "已保存组卷草稿，可在此继续编辑", type: "success" });
        onClose();
        return;
      }
      // The activity owns the draft. Its private editor state retains pending slots and job progress.
      const keepPaper = !targetPublished && isObjective && (work.tracking || mode === "fixed");
      const paperRevision = keepPaper ? await work.save() : undefined;
      if (targetPublished && isObjective && editing?.published === false && work.tracking) {
        // Flush the last review or removal before the server checks for pending slots.
        await work.save();
      }
      const kind = category === "assessment" ? "assessment" : "practice";
      const practiceKind = category === "programming_practice" ? "programming" : "objective";
      const isGoalPractice = kind === "practice" && practiceKind === "objective" && mode === "goals";

      const runtimeGoals: PracticeGoal[] = isGoalPractice
        ? goalsList.map(({ knowledge_point_id, total, by_kind, pool_by_kind }) => ({
            pool_by_kind,
            knowledge_point_id,
            total,
            by_kind,
          }))
        : [];

      const body = {
        title: trimmed,
        ...(kind === "practice" ? { practice_kind: practiceKind } : {}),
        published: targetPublished,
        required: kind === "assessment" ? true : required,
        ...(!isGoalPractice
        && (!editing
          || editing.practice_rules
          || selectedQuestionIds.length !== editing.question_ids.length
          || selectedQuestionIds.some((qid, i) => qid !== editing.question_ids[i]))
          ? { question_ids: selectedQuestionIds }
          : {}),
        knowledge_point_ids: isGoalPractice
          ? runtimeGoals.map((g) => g.knowledge_point_id)
          : selectedKpIds.slice(0, MAX_KP_SELECTION),
        ...(isGoalPractice ? { practice_rules: { goals: runtimeGoals, ...(runtimeGoals.some(g => g.pool_by_kind) ? { target_seconds: poolMinutes * 60 } : {}) } } : {}),
        ...(kind === "practice" && !isGoalPractice ? { practice_rules: null } : {}),
      };

      if (editing) {
        const res = await api.put<{
          amendment_summary?: AssessmentAmendmentSummary | null;
        } | null>(scoped(`/teacher/activities/${encodeURIComponent(editing.id)}`, courseId), body);
        const notice = formatAmendmentSummary(res?.amendment_summary);
        toast.add({
          title:
            notice
            ?? (targetPublished && publishGate.status === "degraded"
                ? "已按现有题池保存并发布"
                : !targetPublished
                  ? "活动草稿已保存"
                  : "活动修改已保存"),
          type: "success",
        });
      } else {
        await api.post(scoped("/teacher/activities", courseId), {
          id: newId("activity"),
          ...(keepPaper ? { practice_paper_revision: paperRevision } : {}),
          chapter_id: chapterId,
          kind,
          ...body,
        });
        toast.add({
          title: !targetPublished
            ? "活动草稿已保存"
            : publishGate.status === "degraded"
              ? "活动已按现有题池发布"
              : "活动已创建并发布",
          type: "success",
        });
      }
      if (work.tracking && !keepPaper) {
        try { await work.clear(); }
        catch { toast.add({ title: isObjective ? "练习已保存，但工作草稿未清除，请重新打开核对" : "试卷已保存，但组卷草稿未清除，请重新打开核对", type: "info" }); }
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  // Unified duration calculation (HI-15)
  const selectedPaperMinutes = useMemo(
    () =>
      selectedQuestionIds.length > 0
        ? estimateMinutesFromSelectedQuestions(selectedQuestionIds, candidateById, extraQuestionsById)
        : estimateMinutesFromQuotas(paperQuotas, splitCoding),
    [selectedQuestionIds, candidateById, extraQuestionsById, paperQuotas, splitCoding],
  );
  const practiceRoundMinutes = useMemo(
    () =>
      mode === "goals"
        ? estimateActivityMinutes({ objectiveGeneric: totalTargetCount })
        : selectedPaperMinutes,
    [mode, totalTargetCount, selectedPaperMinutes],
  );
  const occupiedQuestions = [
    ...selectedQuestionIds.flatMap(id => {
      const q = candidateById.get(id) ?? extraQuestionsById.get(id);
      return q ? [q] : [];
    }),
    ...work.drafts,
  ];
  const estimate = inventory?.seconds_by_slot && estimatePlan(
    inventory.seconds_by_slot, fillDiff, isGoals ? goalsList : null, occupiedQuestions,
    quotaModeActive ? quotaRows : [],
  );
  const footerMinutes = estimate?.minutes ??
    (category === "objective_practice" ? practiceRoundMinutes : selectedPaperMinutes);
  const planBusy = planning || paperBlocked || saving || fillSubmitting || assembling || reviewBusy || isChapterFillRunning;
  const programming = category === "programming_practice";
  const reviewCount = programming ? draftCount : work.drafts.length;
  const validPoints = new Set(allChapterKpIds);
  const slotPoints = isAssessment ? assessmentPointIds : fixedTarget.pointIds;
  const fillCount = isGoals ? objectiveFillPlan.total : assessmentFillPlan.total;

  const paper: AssessmentPaper | undefined = isAssessment || isObjective ? {
    bindings: !isGoals && points.length ? {
      slots: openPracticeSlots(slotPoints, quotaRows, occupiedQuestions, validPoints),
      points,
      change: ({slot, index}, pointId) => {
        const update = (prev: FixedTarget["pointIds"]) => {
          const ids = [...prev?.[slot] ?? []];
          ids[index] = pointId;
          return { ...prev, [slot]: ids };
        };
        if (isAssessment) {
          setAssessmentPointIds(update);
          if (pointId) {
            if (SLOT_TO_OBJECTIVE_API[slot]) setFillPreset("match_paper");
            setSelectedKpIds(prev => prev.includes(pointId) ? prev : [...prev, pointId]);
          }
        } else {
          setFixedTarget(prev => ({ ...prev, pointIds: update(prev.pointIds) }));
        }
      },
    } : undefined,
    practiceMode: isObjective ? mode : undefined,
    target: quotaModeActive ? totalTargetCount : selectedQuestionIds.length + work.drafts.length,
    emptySlots: isGoals ? Array<string>(totalGap).fill("goal") : quotaModeActive
      ? quotaRows.flatMap((row) => Array<string>(row.gap).fill(row.slot)).slice(work.generating)
      : [],
    order: work.order, drafts: work.drafts, generating: work.generating, batch: work.batch,
    restored: work.restored, busy: paperBlocked || saving || assembling || fillSubmitting || Boolean(work.generating),
    onRemove: (id) => work.setDrafts((prev) => prev.filter((q) => q.id !== id)),
    onReview: (ids) => {
      setReviewIds(ids);
      if (isGoals) setObjRightTab("review");
      else setFixedRightTab("review");
    },
    onRegenerate: () => void handleSubmitFixedAiFill(true),
    onRetry: () => isGoals ? void submitGoalFill(undefined, true) : void handleSubmitFixedAiFill(false, true),
    onDiscard: () => {
      setSaving(true);
      void work.clear().then(() => {
        toast.add({ title: isObjective ? "已放弃上次编辑，已保存的活动和题库内容不变" : "已放弃本次组卷草稿，题库中的题目仍保留", type: "info" });
        onClose();
      }).catch((cause) => setError(errorMessage(cause))).finally(() => setSaving(false));
    },
  } : undefined;
  const reviewCanvasNode = (
    <DraftReviewRightCanvas
      courseId={courseId}
      points={points}
      session={reviewSession}
      onOpenCoursewarePage={onOpenCoursewarePage}
    />
  );

  // Publish-blocking safety bar (HI-17): shown above footer when enabled KP lacks base questions
  const firstMissingGoalRow = baseShortGoalRows[0] ?? null;
  const showGoalBlockingBar =
    category === "objective_practice"
    && mode === "goals"
    && !loading
    && !isChapterFillRunning
    && publishGate.status === "blocked"
    && firstMissingGoalRow !== null
    && (inReviewMode || !isColdStart);

  const enabledGoalCount = allGoalRows.filter((r) => r.enabled).length;
  const readyGoalCount = enabledGoalCount - baseShortGoalRows.length;
  const isCompactCustomLeft =
    !choosingPlan
    && !inReviewMode
    && !isChapterFillRunning
    && fillPreset === "custom"
    && (isColdStart || totalGap > 0)
    && (category === "assessment" || (category === "objective_practice" && mode === "goals"));

  return (
    <>
      <WizardStudioHeader
        controls={inventory?.seconds_by_slot && !inReviewMode ? (
          <Button size="sm" variant="outline" className="ml-auto" disabled={planning || paperBlocked || saving || fillSubmitting || reviewBusy}
            onClick={() => { setManual(smart); setError(""); }}>
            {smart ? "手动配置" : <><Sparkles /> AI 智能配题</>}
          </Button>
        ) : undefined}
        editing={editing}
        category={category}
        chapterTitle={chapterTitle}
        chapterId={chapterId}
        effectiveTitle={effectiveTitle}
        required={required}
        isChapterFillRunning={isChapterFillRunning}
        runningCount={runningCount}
        onTitleChange={(next) => {
          setTitle(next);
          setTitleEdited(true);
        }}
        onRequiredChange={setRequired}
      />

      {!work.loadError && work.error && (
        <div className="flex items-center gap-2 px-5 py-2">
          <ErrorNotice message={work.error} />
          <Button size="sm" variant="outline" onClick={() => {
            if (work.pollError) work.retryPoll();
            else void work.save().catch((e) => setError(errorMessage(e)));
          }}>{work.pollError ? "刷新补题结果" : "重试保存"}</Button>
        </div>
      )}
      {(error || loadError || (category === "assessment" && editing) || (category === "objective_practice" && editing && mode !== origMode)) && (
        <div className="shrink-0 space-y-2 border-b border-border bg-background px-5 py-2">
          <ErrorNotice message={error || loadError} />
          {category === "assessment" && editing && (
            <Alert variant="info" className="py-2">
              <Info aria-hidden="true" />
              <AlertDescription className="text-xs">
                <strong>测验安全编辑保护：</strong>
                保存后仅对新增或实质修改的题目局部重发并开放补答，未变题的原答案与成绩完整保留。
              </AlertDescription>
            </Alert>
          )}
          {category === "objective_practice" && editing && mode !== origMode && (
            <Alert variant="warning" className="py-2">
              <AlertTriangle aria-hidden="true" />
              <AlertDescription className="text-xs">
                <strong>切换出题方式提示：</strong>
                如本活动已有正式学生记录，保存切换「知识点智能练习 ↔ 固定题单」时将弹出清零确认（已归档班历史不可清零）。
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}

      {work.loadError && !work.loading ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto px-5 py-6">
          <div className="max-w-md space-y-3 text-center">
            <h3 className="font-semibold">{isObjective ? "练习" : "组卷"}草稿暂时无法读取</h3>
            <p className="text-sm text-muted-foreground">重新加载只会读取已保存的内容和补题结果，不会再次发起 AI 出题。</p>
            {work.loadError !== "请求失败，请重试" && <ErrorNotice message={work.loadError} />}
            <Button type="button" variant="outline" onClick={work.reload}>重新加载草稿</Button>
          </div>
        </div>
      ) : paperBlocked || (loading && !inventory) ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <DialogSkeleton rows={5} />
        </div>
      ) : (
        <StudioSplitColumns
          leftClassName={isCompactCustomLeft ? "gap-2 py-2.5" : undefined}
          left={
            inReviewMode ? (
              <ReviewLeftStatsPanel
                category={category}
                mode={mode}
                summary={reviewSession.summary}
                goalRows={allGoalRows}
                targetQuestionCount={totalTargetCount}
                selectedQuestionCount={selectedQuestionIds.length}
                eligibleCount={eligibleAll.length}
                estimatedMinutes={footerMinutes}
                onScrollToKp={(kpId) => {
                  const el = document.getElementById(`wizard-review-group-${kpId}`);
                  if (el && typeof el.scrollIntoView === "function") {
                    el.scrollIntoView({ behavior: "smooth", block: "start" });
                  }
                }}
                onBackToConfig={() => {
                  setReviewIds(null);
                  if (isGoals) {
                    setObjRightTab("preview");
                  } else {
                    setFixedRightTab(!isAssessment && !isObjective && isColdStart && selectedQuestionIds.length === 0 ? "blueprint" : "paper");
                  }
                }}
              />
            ) : smart && inventory && estimate ? (
              <ActivityPlanSidebar
                inventory={inventory} goals={isGoals} minutes={minutes} level={fillDiff}
                only={assessmentOnly} advice={planAdvice} plan={allocation} estimate={estimate} showSummary={!choosingPlan}
                reserve={isGoals ? goalsList.reduce((n,g) => n + (g.reserve ?? 0), 0) : 0}
                blocked={planBusy} pending={planning} reviewing={reviewCount}
                gap={!quotaModeActive ? 0 : fillCount}
                onOnly={setAssessmentOnly} onMinutes={setMinutes} onLevel={setFillDiff}
                onPlan={() => void allocateActivity()}
                onFill={() => isGoals ? void submitGoalFill() : void handleSubmitFixedAiFill()}
                onReview={() => {
                  if (programming) setFixedRightTab("review");
                  else paper?.onReview(work.drafts.map(q => q.id));
                }}
                onTune={() => setObjRightTab("tune")}
                onMode={togglePracticeMode}
              />
            ) : category === "objective_practice" ? (
              <ObjectiveLeftRail
                paper={paper!}
                fixedPlan={assessmentFillPlan}
                mode={mode}
                isColdStart={isColdStart}
                eligibleCount={eligibleAll.length}
                avoidedCount={avoidedCount}
                avoidedReasonSummary={avoidedReasonSummary}
                activeTier={activePracticeTier}
                enabledKpCount={enabledGoalCount}
                totalRoundCount={totalTargetCount}
                totalGap={totalGap}
                allGoalRows={allGoalRows}
                quotaRows={quotaRows}
                selectedQuestionCount={selectedQuestionIds.length}
                isChapterFillRunning={isChapterFillRunning}
                runningCount={runningCount}
                draftCount={draftCount}
                activeJobs={chapterActiveAiJobs}
                fillScale={fillScale}
                fillPreset={fillPreset}
                fillRatios={fillRatios}
                fillSingleHitZero={fillSingleHitZero}
                fillDiff={fillDiff}
                fillSubmitting={fillSubmitting}
                hasKpFillOverrides={Object.keys(kpFillOverrides).length > 0}
                fillPlan={objectiveFillPlan}
                assembling={assembling}
                onSelectTier={handleSelectPracticeTier}
                onTuneGoals={() => setObjRightTab("tune")}
                onToggleMode={togglePracticeMode}
                onFillScaleChange={(scale) => {
                  setFillScale(scale);
                  setKpFillOverrides({});
                }}
                onFillPresetChange={handleFillPresetChange}
                onFillCustomFieldChange={handleFillCustomFieldChange}
                onFillDiffChange={setFillDiff}
                onResetKpFillOverrides={() => setKpFillOverrides({})}
                onSubmitAiFill={() => isGoals ? void submitGoalFill() : void handleSubmitFixedAiFill()}
                onAutoAssembleFixed={(reroll) =>
                  void runFixedAssemble(paperQuotas, { reroll, markReassembled: isExistingFixedPaper })
                }
                fixedTarget={fixedTarget}
                onTargetChange={setFixedTarget}
                onOpenFullAiDialog={() => setFullAiOpen(true)}
              />
            ) : (
              <FixedActivityLeftRail
                paper={paper}
                category={category}
                isColdStart={isColdStart}
                isExistingFixedPaper={isExistingFixedPaper}
                reassembleOpen={reassembleOpen}
                reassembled={reassembled}
                eligibleCount={eligibleAll.length}
                avoidedCount={avoidedCount}
                avoidedReasonSummary={avoidedReasonSummary}
                selectedQuestionIds={selectedQuestionIds}
                selectedKindSummary={selectedKindSummary}
                selectedMinutes={selectedPaperMinutes}
                selectedKpCount={selectedKpIds.length}
                totalTargetCount={totalTargetCount}
                totalGap={totalGap}
                quotas={paperQuotas}
                quotaRows={quotaRows}
                splitCoding={splitCoding}
                assessmentTier={assessmentTier}
                programmingTier={programmingTier}
                rightTab={effectiveFixedRightTab}
                isChapterFillRunning={isChapterFillRunning}
                runningCount={runningCount}
                draftCount={draftCount}
                activeJobs={chapterActiveAiJobs}
                fillPreset={fillPreset}
                fillRatios={fillRatios}
                fillSingleHitZero={fillSingleHitZero}
                fillDiff={fillDiff}
                fillSubmitting={fillSubmitting}
                assessmentFillPlan={assessmentFillPlan}
                codingFillCounts={codingFillCounts}
                onSelectAssessmentPreset={handleSelectAssessmentPreset}
                onSelectProgrammingPreset={handleSelectProgrammingPreset}
                onToggleReassemble={() => setReassembleOpen((v) => !v)}
                onToggleCustomView={() =>
                  setFixedRightTab((prev) =>
                    prev === "custom"
                      ? !isAssessment && isColdStart && selectedQuestionIds.length === 0
                        ? "blueprint"
                        : "paper"
                      : "custom",
                  )
                }
                onFillPresetChange={handleFillPresetChange}
                onFillCustomFieldChange={handleFillCustomFieldChange}
                onFillDiffChange={setFillDiff}
                onCodingFillCountChange={(slot, value) =>
                  setCodingFillCounts((prev) => ({ ...prev, [slot]: value }))
                }
                onSubmitAiFill={() => void handleSubmitFixedAiFill()}
                onOpenFullAiDialog={() => setFullAiOpen(true)}
              />
            )
          }
          right={
            choosingPlan && inventory ? <ChapterStock inventory={inventory} /> : isGoals ? (
              <ObjectiveRightCanvas
                targetSeconds={poolMinutes * 60} costs={inventory?.seconds_by_slot}
                paper={paper!}
                courseId={courseId}
                rightTab={effectiveObjRightTab}
                isColdStart={isColdStart}
                isChapterFillRunning={isChapterFillRunning}
                draftCount={draftCount}
                points={points}
                allGoalRows={allGoalRows}
                eligibleAll={eligibleAll}
                avoidedByKpId={avoidedByKpId}
                fillPlan={objectiveFillPlan}
                activeGoalsPreview={activeGoalsPreview}
                activeGoalsPreviewError={activeGoalsPreviewError}
                assembling={assembling}
                reviewNode={reviewCanvasNode}
                onSelectTab={(next) => { setReviewIds(null); setObjRightTab(next); }}
                onToggleKp={handleToggleKp}
                onSelectAllKps={handleSelectAllKps}
                onUpdateGoalField={handleUpdateGoalField}
                onGoalRequirements={(goal, target) => {
                  setKpFillOverrides({});
                  setGoalsMap(prev => {
                    const next = { ...goal, ...target };
                    if (next.pool_by_kind) {
                      const size = Object.values(next.pool_by_kind).reduce((s,n) => s+n,0);
                      const min = Object.values(next.by_kind).reduce((s,n) => s+n,0);
                      next.total = Math.min(size, Math.max(min, next.total));
                      next.reserve = size - next.total;
                    }
                    return { ...prev, [goal.knowledge_point_id]: next };
                  });
                }}
                onAdjustKpFillCount={handleAdjustKpFillCount}
                onRetryGoalsPreview={() => void runGoalsPreview()}
                onOpenCoursewarePage={onOpenCoursewarePage}
              />
            ) : (
              <FixedActivityRightCanvas
                estimatedMinutes={estimate?.minutes}
                paper={paper}
                courseId={courseId}
                category={category}
                rightTab={effectiveFixedRightTab}
                isColdStart={isColdStart}
                quotaModeActive={quotaModeActive}
                isChapterFillRunning={isChapterFillRunning}
                draftCount={draftCount}
                assessmentOnly={assessmentOnly}
                difficulty={difficulty}
                splitCoding={splitCoding}
                includeUntagged={includeUntagged}
                untaggedReady={inventory?.untagged_ready ?? 0}
                points={points}
                selectedKpIds={selectedKpIds}
                eligibleAll={eligibleAll}
                candidateById={candidateById}
                extraQuestionsById={extraQuestionsById}
                selectedQuestionIds={selectedQuestionIds}
                quotas={paperQuotas}
                quotaRows={quotaRows}
                fillPreset={fillPreset}
                fillRatios={fillRatios}
                fillSubmitting={fillSubmitting}
                assembling={assembling}
                reviewNode={reviewCanvasNode}
                onSelectTab={(next) => { setReviewIds(null); setFixedRightTab(next); }}
                onAssessmentOnlyChange={(checked) => {
                  assessmentOnlyTouchedRef.current = true;
                  setAssessmentOnly(checked);
                }}
                onDifficultyChange={setDifficulty}
                onSplitCodingChange={setSplitCoding}
                onIncludeUntaggedChange={setIncludeUntagged}
                onToggleKp={handleToggleKp}
                onSelectAllKps={handleSelectAllKps}
                onClearAllKps={() => setSelectedKpIds([])}
                onQuotaChange={handleQuotaChange}
                onAutoAssemble={(reroll) =>
                  void runFixedAssemble(paperQuotas, {
                    reroll,
                    markReassembled: isExistingFixedPaper,
                  })
                }
                onFillUncoveredKps={(ids) => void handleFillUncoveredAssessmentKps(ids)}
                onOpenSwapDialog={setSwapIndex}
                onMoveSelectedQuestion={moveSelectedQuestion}
                onReorderPractice={setSelectedQuestionIds}
                onToggleQuestionInPaper={toggleQuestionInPaper}
                onClearSelectedQuestions={() => { resetRound(); setSelectedQuestionIds([]); }}
                onOpenCoursewarePage={onOpenCoursewarePage}
              />
            )
          }
        />
      )}

      {!smart && showGoalBlockingBar && firstMissingGoalRow && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-amber-200/80 bg-amber-50 px-5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <div className="flex min-w-0 items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>
              {readyGoalCount}/{enabledGoalCount} 个知识点可以开练 · 「{firstMissingGoalRow.pt.title}」
              {firstMissingGoalRow.pt.ready_total === 0
                ? "没有可用题"
                : firstMissingGoalRow.localByKindShortage && firstMissingGoalRow.pt.ready_total >= firstMissingGoalRow.base
                  ? "尚未满足指定题型要求"
                  : `可用 ${firstMissingGoalRow.pt.ready_total} 题，不足每轮 ${firstMissingGoalRow.base} 题`}
              {baseShortGoalRows.length > 1 ? `（另有 ${baseShortGoalRows.length - 1} 个知识点不足）` : ""}
            </span>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="bg-background"
              disabled={fillSubmitting || firstMissingGoalRow.gap <= 0}
              onClick={() => void submitGoalFill(firstMissingGoalRow)}
            >
              <Sparkles aria-hidden="true" />
              {firstMissingGoalRow.gap > 0 ? `AI 为它补 ${firstMissingGoalRow.gap} 题` : "请先审核待审题"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="bg-background"
              onClick={() => {
                handleToggleKp(firstMissingGoalRow.pt.id, false);
                toast.add({
                  title: `已取消启用「${firstMissingGoalRow.pt.title}」`,
                  type: "info",
                });
              }}
            >
              取消启用该知识点
            </Button>
          </div>
        </div>
      )}

      <DialogFooter className="m-0 shrink-0 flex-row flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-border bg-muted/50 px-5 py-3 sm:flex-row sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {choosingPlan || planning ? (
            <span role="status">{planning ? "正在根据课件和现有题库分配题型…" : (smart && planAdvice) ? "可以返回章节新建客观练习，或切换到手动配置。" : "选择答题时长后点击「AI 智能分配」，也可切换到手动配置。"}</span>
          ) : isChapterFillRunning ? (
            <>
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
              <span className="truncate">AI 正在后台补题中 · 关闭窗口不影响任务</span>
            </>
          ) : publishGate.status === "full" ? (
            <>
              <ReadyDot />
              <span className="truncate">
                {mode === "goals"
                  ? `学生每轮 ${totalTargetCount} 题 · 约 ${footerMinutes} 分钟`
                  : !quotaModeActive
                    ? `当前 ${selectedQuestionIds.length} 题 · 约 ${footerMinutes} 分钟 · 可直接原样保存`
                    : `共 ${selectedQuestionIds.length} 题 · 约 ${footerMinutes} 分钟 · 已就绪`}
              </span>
            </>
          ) : publishGate.status === "degraded" ? (
            <>
              <ReadyDot />
              <span className="truncate">
                {mode === "goals"
                  ? `${Math.max(1, reserveShortGoalRows.length)} 个知识点答错再练的题不够，不影响发布 · 约 ${footerMinutes} 分钟`
                  : `${selectedQuestionIds.length} 题（目标 ${totalTargetCount} 题）· 约 ${footerMinutes} 分钟 · 可按现有题池发布`}
              </span>
            </>
          ) : isColdStart && !work.drafts.length ? (
            <>
              <HollowDot />
              <span className="truncate">
                {category === "assessment"
                  ? `将出 ${assessmentFillPlan.total} 道测验专用题，审核后发布`
                  : category === "programming_practice"
                    ? `将出 ${codingFillCounts.fill_code + codingFillCounts.debug + codingFillCounts.design} 道编程题，审核后发布`
                    : `将出 ${isGoals ? objectiveFillPlan.total : assessmentFillPlan.total} 题，审核后发布`}
              </span>
            </>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="inline-block size-2 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400"
              />
              <span className="truncate text-amber-800 dark:text-amber-300">
                {publishGate.reason}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" size="lg" variant="ghost" disabled={planning || saving || reviewBusy || fillSubmitting || assembling} onClick={onClose}>
            {work.tracking ? "关闭" : "取消"}
          </Button>
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={choosingPlan || planning || saving || reviewBusy || fillSubmitting || assembling || paperBlocked}
            onClick={() => void handleSave(false)}
          >
            保存草稿
          </Button>
          <Button
            type="button"
            size="lg"
            disabled={choosingPlan || planning || saving || reviewBusy || fillSubmitting || assembling || publishGate.status === "blocked"}
            title={publishGate.status === "blocked" ? publishGate.reason : undefined}
            onClick={() => void handleSave(true)}
          >
            {saving ? (
              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Check aria-hidden="true" />
            )}
            {saving
              ? "保存中…"
              : publishGate.status === "degraded"
                ? editing
                  ? "按现有题池保存并发布"
                  : "按现有题池发布"
                : editing
                  ? "保存并发布"
                  : "创建并发布"}
          </Button>
        </div>
      </DialogFooter>

      {/* Single-question swap dialog (passing assessmentOnly for assessment category) */}
      <ActivitySwapDialog
        target={swapTarget}
        courseId={courseId}
        chapterId={chapterId}
        category={category}
        difficulty={difficulty}
        knowledgePointIds={cappedSelectedKpIds}
        includeUntagged={includeUntagged || points.length === 0}
        excludeQuestionIds={selectedQuestionIds}
        assessmentOnly={category === "assessment" ? assessmentOnly : undefined}
        onPick={(picked) => {
          if (swapIndex === null) return;
          setSelectedQuestionIds((prev) => {
            const copy = [...prev];
            copy[swapIndex] = picked.id;
            return copy;
          });
          setExtraQuestionsById((prev) => {
            const next = new Map(prev);
            next.set(picked.id, picked);
            return next;
          });
          toast.add({ title: "已替换为同题型候选题", type: "success" });
        }}
        onClose={() => setSwapIndex(null)}
      />

      {/* Full AiGenerateDialog fallback */}
      <AiGenerateDialog
        open={fullAiOpen}
        courseId={courseId}
        initialChapterId={chapterId}
        initialKnowledgePointIds={selectedKpIds}
        onOpenChange={setFullAiOpen}
        onSubmitted={handleFillSubmitted}
      />
    </>
  );
}

export function ActivityWizardModal(props: ActivityWizardModalProps) {
  const { open, onOpenChange } = props;
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="flex h-[min(88dvh,960px)] w-[96vw] max-w-[1440px] flex-col gap-0 overflow-hidden bg-popover p-0 sm:max-w-[1440px]">
        {open && (
          <ActivityWizardBody
            key={`${props.courseId}:${props.chapterId}:${props.editing?.id ?? props.initialKind ?? "new"}`}
            courseId={props.courseId}
            chapterId={props.chapterId}
            editing={props.editing}
            initialKind={props.initialKind}
            onClose={() => {
              if (!busy) onOpenChange(false);
            }}
            onSaved={props.onSaved}
            onOpenCoursewarePage={props.onOpenCoursewarePage}
            onBusyChange={setBusy}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
