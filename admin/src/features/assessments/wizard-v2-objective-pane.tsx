import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  LoaderCircle,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { Empty } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { kinds } from "@/features/questions/types";
import type {
  ActivityAssemblyMode,
  ActivityAssemblyPreviewResponse,
  ActivityInventoryPoint,
  ActivityPreviewQuestion,
  CourseStudioJob,
  PointQuotaPayload,
} from "@/lib/course-studio-api";
import type { QuestionCandidate } from "@/lib/types";
import { cn } from "cn";
import type { QuestionKind } from "../../../../shared/questions";
import { DraftQuestionDetail } from "./activity-draft-review-dialog";
import {
  estimateActivityMinutes,
  QTypeTag,
  QuestionMixBar,
  QuestionMixRecipeControl,
  ReadyDot,
  STUDIO_OBJ_KEYS,
  STUDIO_OBJ_META,
  type StudioMixPresetKey,
  type StudioMixRatios,
  type StudioObjectiveKey,
} from "./studio-v2-shared";
import {
  CompactPager,
  FillRunningBanner,
  formatCompactQuota,
  PRACTICE_TIERS,
  QuotaBlocks,
  RightToolbarTabs,
  summarizeAvoidedReasons,
  TierOptionCard,
  type ExcludedCandidate,
  type GoalRowView,
  type PracticeTierKey,
  type QuotaRowView,
} from "./wizard-v2-shared-ui";

export type ObjectiveFillScale = "full" | "base";
export type ObjectiveRightTab = "preview" | "plan" | "tune" | "paper" | "picker" | "review";

export interface ObjectiveFillPlanResult {
  totals: Record<StudioObjectiveKey, number>;
  quotas: PointQuotaPayload[];
  quotaByKpId: Map<number, PointQuotaPayload>;
  batches: PointQuotaPayload[][];
  needsBatchSplit: boolean;
  total: number;
  fullTotal: number;
  baseTotal: number;
}

export interface ObjectiveLeftRailProps {
  mode: ActivityAssemblyMode;
  isColdStart: boolean;
  eligibleCount: number;
  avoidedCount: number;
  avoidedReasonSummary: string;
  activeTier: PracticeTierKey;
  enabledKpCount: number;
  totalRoundCount: number;
  totalGap: number;
  allGoalRows: readonly GoalRowView[];
  quotaRows: readonly QuotaRowView[];
  selectedQuestionCount: number;
  isChapterFillRunning: boolean;
  runningCount: number;
  draftCount: number;
  activeJobs: readonly CourseStudioJob[];
  fillScale: ObjectiveFillScale;
  fillPreset: StudioMixPresetKey;
  fillRatios: StudioMixRatios;
  fillSingleHitZero: boolean;
  fillDiff: "易" | "中" | "难";
  fillSubmitting: boolean;
  hasKpFillOverrides: boolean;
  fillPlan: ObjectiveFillPlanResult;
  assembling: boolean;
  onSelectTier: (tier: Exclude<PracticeTierKey, "custom">) => void;
  onToggleMode: () => void;
  onFillScaleChange: (scale: ObjectiveFillScale) => void;
  onFillPresetChange: (preset: StudioMixPresetKey, ratios?: StudioMixRatios) => void;
  onFillCustomFieldChange: (field: Exclude<StudioObjectiveKey, "single">, value: number) => void;
  onFillDiffChange: (diff: "易" | "中" | "难") => void;
  onResetKpFillOverrides: () => void;
  onSubmitAiFill: () => void;
  onAutoAssembleFixed: (reroll: boolean) => void;
  onQuotaChange: (slot: string, value: number) => void;
  onOpenFullAiDialog: () => void;
}

export function ObjectiveLeftRail({
  mode,
  isColdStart,
  eligibleCount,
  avoidedCount,
  avoidedReasonSummary,
  activeTier,
  enabledKpCount,
  totalRoundCount,
  totalGap,
  allGoalRows,
  quotaRows,
  selectedQuestionCount,
  isChapterFillRunning,
  runningCount,
  draftCount,
  activeJobs,
  fillScale,
  fillPreset,
  fillRatios,
  fillSingleHitZero,
  fillDiff,
  fillSubmitting,
  hasKpFillOverrides,
  fillPlan,
  assembling,
  onSelectTier,
  onToggleMode,
  onFillScaleChange,
  onFillPresetChange,
  onFillCustomFieldChange,
  onFillDiffChange,
  onResetKpFillOverrides,
  onSubmitAiFill,
  onAutoAssembleFixed,
  onQuotaChange,
  onOpenFullAiDialog,
}: ObjectiveLeftRailProps) {
  const showRecipe =
    !isChapterFillRunning && (isColdStart || (mode === "goals" ? totalGap > 0 : quotaRows.some((r) => r.gap > 0)));
  const compactTiers = mode === "goals" && showRecipe && fillPreset === "custom";
  const enabledRows = useMemo(() => allGoalRows.filter((r) => r.enabled), [allGoalRows]);
  const tierKpCount = enabledRows.length || allGoalRows.length;

  const fixedGap = useMemo(() => quotaRows.reduce((s, r) => s + r.gap, 0), [quotaRows]);
  const fixedFillTotal = isColdStart
    ? Math.max(10, quotaRows.reduce((s, r) => s + r.need, 0))
    : fixedGap;

  return (
    <div className={cn("flex flex-col", compactTiers ? "gap-2" : "gap-3")}>
      <div className="space-y-0.5">
        <h3 className="text-base font-semibold leading-snug text-foreground">
          {mode === "goals" ? "学生每轮练几题？" : "固定题单练习"}
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {isColdStart ? (
            "本章还没有题，先让 AI 出题，审核后就能发布"
          ) : (
            <>
              本章 <strong className="font-medium text-foreground tabular-nums">{eligibleCount}</strong> 题可用
              {avoidedCount > 0 ? ` · 已自动避开 ${avoidedCount} 道（${avoidedReasonSummary}）` : ""}
            </>
          )}
        </p>
      </div>

      {mode === "goals" ? (
        <>
          {activeTier === "custom" && (
            <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground">
              <span>已按知识点自定义题量</span>
              <button
                type="button"
                className="font-medium text-foreground hover:underline"
                onClick={() => onSelectTier("standard")}
              >
                恢复标准
              </button>
            </div>
          )}

          <div
            role="radiogroup"
            aria-label="练习档位"
            className={cn("flex flex-col", compactTiers ? "gap-1.5" : "gap-2")}
          >
            {PRACTICE_TIERS.map((tier) => {
              const roundTotal = tier.base * Math.max(1, tierKpCount);
              const mins = estimateActivityMinutes({ objectiveGeneric: roundTotal });
              let statusKind: "ready" | "warn" | "cold";
              let statusText: string;

              if (isColdStart) {
                statusKind = "cold";
                statusText = `需先出 ${tier.maxPerKp * Math.max(1, tierKpCount)} 题`;
              } else {
                let tierGap = 0;
                let baseMissing = false;
                for (const row of enabledRows) {
                  if (row.pt.ready_total < tier.base) baseMissing = true;
                  tierGap += Math.max(0, tier.maxPerKp - row.pt.ready_total);
                }
                if (tierGap === 0) {
                  statusKind = "ready";
                  statusText = `题库够用 · 约 ${mins} 分钟/轮`;
                } else if (!baseMissing) {
                  statusKind = "ready";
                  statusText = `可以发布 · 约 ${mins} 分钟/轮`;
                } else {
                  statusKind = "warn";
                  statusText = `还差 ${tierGap} 题 · 约 ${mins} 分钟/轮`;
                }
              }

              const desc =
                tierKpCount > 0
                  ? `每轮 ${tier.base * tierKpCount} 题 · 答错最多再练 ${tier.reserve} 题`
                  : `每点每轮 ${tier.base} 题 · 答错最多再练 ${tier.reserve} 题`;

              return (
                <TierOptionCard
                  key={tier.key}
                  selected={activeTier === tier.key}
                  compact={compactTiers}
                  numberText={tier.maxPerKp}
                  unitText="最多"
                  name={tier.name}
                  recommended={tier.recommended}
                  description={desc}
                  statusKind={statusKind}
                  statusText={statusText}
                  tip={tier.tip}
                  onSelect={() => onSelectTier(tier.key)}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
            <span className="text-muted-foreground tabular-nums">
              已选 {enabledKpCount} 个知识点 · 每轮 {totalRoundCount} 题
            </span>
            <button
              type="button"
              onClick={onToggleMode}
              className="inline-flex h-6 items-center gap-0.5 whitespace-nowrap font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>改用固定题单</span>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </>
      ) : (
        <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              已选 {selectedQuestionCount} 道固定题
            </span>
            <button
              type="button"
              onClick={onToggleMode}
              className="inline-flex h-6 items-center gap-0.5 whitespace-nowrap text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>切回按知识点智能刷题</span>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            所有学生做相同的固定题单，可在右侧直接增删、换题或调序。
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {quotaRows
              .filter((r) => r.slot !== "interactive")
              .map((r) => (
                <label
                  key={r.slot}
                  className="flex items-center justify-between gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs"
                >
                  <span className="truncate text-foreground">{r.label}</span>
                  <Input
                    type="number"
                    min={0}
                    max={500}
                    aria-label={`${r.label}目标题数`}
                    value={r.need}
                    onChange={(e) =>
                      onQuotaChange(
                        r.slot,
                        Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))),
                      )
                    }
                    className="h-6 w-12 px-1 text-center text-xs tabular-nums"
                  />
                </label>
              ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={assembling || eligibleCount === 0}
            onClick={() => onAutoAssembleFixed(false)}
          >
            {assembling ? (
              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Wand2 aria-hidden="true" />
            )}
            按配额自动抽卷
          </Button>
        </div>
      )}

      {isChapterFillRunning ? (
        <FillRunningBanner
          runningCount={runningCount}
          draftCount={draftCount}
          activeJobs={activeJobs}
          compact
        />
      ) : showRecipe ? (
        <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">AI 补题配方</span>
            <div className="flex items-center gap-1.5">
              <SelectField
                aria-label="补题目标难度"
                className="h-6.5 w-20 bg-background text-xs"
                value={fillDiff}
                disabled={fillSubmitting}
                onValueChange={(v) => onFillDiffChange(v as "易" | "中" | "难")}
              >
                <option value="易">难度：易</option>
                <option value="中">难度：中</option>
                <option value="难">难度：难</option>
              </SelectField>
              <button
                type="button"
                disabled={fillSubmitting}
                onClick={onOpenFullAiDialog}
                className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
              >
                高级
              </button>
            </div>
          </div>

          {mode === "goals" && fillPlan.baseTotal > 0 && fillPlan.baseTotal < fillPlan.fullTotal && (
            <div
              role="radiogroup"
              aria-label="补题规模"
              className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-0.5"
            >
              <button
                type="button"
                role="radio"
                aria-checked={fillScale === "full"}
                disabled={fillSubmitting}
                onClick={() => onFillScaleChange("full")}
                className={cn(
                  "h-7 rounded-md px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-colors",
                  fillScale === "full"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                一次补满 {fillPlan.fullTotal} 题
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={fillScale === "base"}
                disabled={fillSubmitting}
                onClick={() => onFillScaleChange("base")}
                className={cn(
                  "h-7 rounded-md px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-colors",
                  fillScale === "base"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                先补保底 {fillPlan.baseTotal} 题
              </button>
            </div>
          )}

          {mode === "goals" && hasKpFillOverrides && (
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>已按知识点微调补题数</span>
              <button
                type="button"
                className="font-medium text-foreground hover:underline"
                onClick={onResetKpFillOverrides}
              >
                恢复默认
              </button>
            </div>
          )}

          <QuestionMixRecipeControl
            preset={fillPreset}
            ratios={fillRatios}
            totalObjectiveCount={mode === "goals" ? fillPlan.total : fixedFillTotal}
            disabled={fillSubmitting}
            singleHitZeroHint={fillSingleHitZero}
            onSelectPreset={onFillPresetChange}
            onChangeCustomField={onFillCustomFieldChange}
          />

          <Button
            type="button"
            size="sm"
            variant={isColdStart ? "default" : "outline"}
            className="w-full"
            disabled={
              fillSubmitting || (mode === "goals" ? fillPlan.total <= 0 : fixedFillTotal <= 0)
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
              : `开始 AI 补 ${mode === "goals" ? fillPlan.total : fixedFillTotal} 题`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export interface ObjectiveRightCanvasProps {
  courseId: number;
  mode: ActivityAssemblyMode;
  rightTab: ObjectiveRightTab;
  isColdStart: boolean;
  isChapterFillRunning: boolean;
  draftCount: number;
  points: readonly ActivityInventoryPoint[];
  allGoalRows: readonly GoalRowView[];
  eligibleAll: readonly QuestionCandidate[];
  candidateById: ReadonlyMap<string, QuestionCandidate>;
  extraQuestionsById: ReadonlyMap<string, ActivityPreviewQuestion>;
  avoidedByKpId: ReadonlyMap<number, ExcludedCandidate[]>;
  fillPlan: ObjectiveFillPlanResult;
  activeGoalsPreview: ActivityAssemblyPreviewResponse | null;
  activeGoalsPreviewError: string;
  assembling: boolean;
  selectedQuestionIds: readonly string[];
  reviewNode: React.ReactNode;
  onSelectTab: (tab: ObjectiveRightTab) => void;
  onToggleKp: (kpId: number, checked: boolean) => void;
  onSelectAllKps: () => void;
  onUpdateGoalField: (kpId: number, field: "total" | "reserve", value: number) => void;
  onAdjustKpFillCount: (kpId: number, delta: number) => void;
  onRetryGoalsPreview: () => void;
  onOpenSwapDialog: (index: number) => void;
  onMoveSelectedQuestion: (index: number, dir: -1 | 1) => void;
  onToggleQuestionInPaper: (qid: string) => void;
  onClearSelectedQuestions: () => void;
  onAutoAssembleFixed: (reroll: boolean) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}

export function ObjectiveRightCanvas({
  courseId,
  mode,
  rightTab,
  isColdStart,
  isChapterFillRunning,
  draftCount,
  points,
  allGoalRows,
  eligibleAll,
  candidateById,
  extraQuestionsById,
  avoidedByKpId,
  fillPlan,
  activeGoalsPreview,
  activeGoalsPreviewError,
  assembling,
  selectedQuestionIds,
  reviewNode,
  onSelectTab,
  onToggleKp,
  onSelectAllKps,
  onUpdateGoalField,
  onAdjustKpFillCount,
  onRetryGoalsPreview,
  onOpenSwapDialog,
  onMoveSelectedQuestion,
  onToggleQuestionInPaper,
  onClearSelectedQuestions,
  onAutoAssembleFixed,
  onOpenCoursewarePage,
}: ObjectiveRightCanvasProps) {
  const [previewSeed, setPreviewSeed] = useState(0);
  const [showAnswers, setShowAnswers] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [kpSearch, setKpSearch] = useState("");
  const [poolSearch, setPoolSearch] = useState("");
  const [poolKind, setPoolKind] = useState("all");
  const [poolPage, setPoolPage] = useState(1);
  const [poolPageSize, setPoolPageSize] = useState(8);

  const showReviewTab = !isChapterFillRunning && (draftCount > 0 || rightTab === "review");
  const enabledRows = useMemo(() => allGoalRows.filter((r) => r.enabled), [allGoalRows]);
  const totalRoundCount = useMemo(
    () => enabledRows.reduce((s, r) => s + r.base, 0),
    [enabledRows],
  );
  const totalGap = useMemo(() => enabledRows.reduce((s, r) => s + r.gap, 0), [enabledRows]);
  const baseShortRows = useMemo(
    () => enabledRows.filter((r) => r.base <= 0 || r.pt.ready_total < r.base || r.localByKindShortage),
    [enabledRows],
  );

  const tabs = useMemo(() => {
    const list: { key: ObjectiveRightTab; label: string; badge?: number; highlight?: boolean }[] = [];
    if (mode === "goals") {
      if (isColdStart) {
        list.push({ key: "plan", label: "各知识点补题分配计划", badge: fillPlan.total });
        list.push({ key: "tune", label: "按知识点细调", badge: enabledRows.length });
      } else {
        list.push({ key: "preview", label: "抽题预览", badge: totalRoundCount });
        if (totalGap > 0) {
          list.push({ key: "plan", label: "补题计划", badge: fillPlan.total });
        }
        list.push({ key: "tune", label: "按知识点细调", badge: enabledRows.length });
      }
    } else {
      list.push({ key: "paper", label: "已选题单", badge: selectedQuestionIds.length });
      list.push({ key: "picker", label: "从题库挑题", badge: eligibleAll.length });
    }
    if (showReviewTab) {
      list.push({ key: "review", label: "待审草稿", badge: draftCount, highlight: true });
    }
    return list;
  }, [
    mode,
    isColdStart,
    fillPlan.total,
    enabledRows.length,
    totalRoundCount,
    totalGap,
    selectedQuestionIds.length,
    eligibleAll.length,
    showReviewTab,
    draftCount,
  ]);

  // Sample concrete student round questions from eligibleAll grouped by KP
  const sampledRound = useMemo(() => {
    const byKp = new Map<number, QuestionCandidate[]>();
    for (const q of eligibleAll) {
      for (const kid of q.knowledge_point_ids) {
        const arr = byKp.get(kid);
        if (arr) arr.push(q);
        else byKp.set(kid, [q]);
      }
    }
    const usedIds = new Set<string>();
    const rows: {
      slotKey: string;
      kpId: number;
      kpTitle: string;
      question: QuestionCandidate | null;
    }[] = [];

    for (const row of enabledRows) {
      const pool = byKp.get(row.pt.id) ?? [];
      for (let i = 0; i < row.base; i += 1) {
        let picked: QuestionCandidate | null = null;
        if (pool.length > 0) {
          const offset = (previewSeed + i) % pool.length;
          for (let tries = 0; tries < pool.length; tries += 1) {
            const cand = pool[(offset + tries) % pool.length];
            if (!usedIds.has(cand.id)) {
              picked = cand;
              usedIds.add(cand.id);
              break;
            }
          }
          if (!picked && i < row.pt.ready_total) {
            picked = pool[offset];
          }
        }
        rows.push({
          slotKey: `${row.pt.id}-${i}`,
          kpId: row.pt.id,
          kpTitle: row.pt.title,
          question: picked,
        });
      }
    }
    return rows;
  }, [eligibleAll, enabledRows, previewSeed]);

  const filteredGoalRows = useMemo(() => {
    const term = kpSearch.trim().toLowerCase();
    if (!term) return allGoalRows;
    return allGoalRows.filter((r) => `${r.pt.title} ${r.pt.section}`.toLowerCase().includes(term));
  }, [allGoalRows, kpSearch]);

  const poolFiltered = useMemo(() => {
    const term = poolSearch.trim().toLowerCase();
    return eligibleAll.filter((q) => {
      if (poolKind !== "all" && q.kind !== poolKind) return false;
      if (!term) return true;
      return `${q.title} ${q.prompt_preview ?? ""}`.toLowerCase().includes(term);
    });
  }, [eligibleAll, poolKind, poolSearch]);

  const poolTotalPages = Math.max(1, Math.ceil(poolFiltered.length / poolPageSize));
  const safePoolPage = Math.min(poolPage, poolTotalPages);
  const poolStart = (safePoolPage - 1) * poolPageSize;
  const poolSlice = poolFiltered.slice(poolStart, poolStart + poolPageSize);

  function toggleExpanded(key: string) {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const rightSlot =
    rightTab === "preview" ? (
      <>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={sampledRound.length === 0}
          onClick={() => setPreviewSeed((s) => s + 1)}
        >
          <RefreshCw aria-hidden="true" />
          重新抽一轮
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <span>显示答案</span>
          <Switch
            size="sm"
            checked={showAnswers}
            aria-label="显示答案"
            onCheckedChange={(checked: boolean) => setShowAnswers(checked)}
          />
        </label>
      </>
    ) : rightTab === "tune" ? (
      <>
        {points.length > 5 && (
          <div className="relative w-40">
            <Search
              className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="筛选知识点"
              placeholder="搜知识点…"
              className="h-7 bg-background pl-7 text-xs"
              value={kpSearch}
              onChange={(e) => setKpSearch(e.target.value)}
            />
          </div>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onSelectAllKps}>
          <CheckSquare aria-hidden="true" />
          全选
        </Button>
      </>
    ) : rightTab === "paper" ? (
      <>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={assembling || eligibleAll.length === 0}
          onClick={() => onAutoAssembleFixed(selectedQuestionIds.length > 0)}
        >
          <RefreshCw className={assembling ? "animate-spin" : undefined} aria-hidden="true" />
          {selectedQuestionIds.length > 0 ? "整套重抽" : "自动抽卷"}
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <span>显示答案</span>
          <Switch
            size="sm"
            checked={showAnswers}
            aria-label="显示答案"
            onCheckedChange={(checked: boolean) => setShowAnswers(checked)}
          />
        </label>
        {selectedQuestionIds.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onClearSelectedQuestions}
          >
            <Trash2 aria-hidden="true" />
            清空
          </Button>
        )}
      </>
    ) : null;

  return (
    <>
      <RightToolbarTabs
        tabs={tabs}
        activeKey={rightTab}
        onSelect={(key) => onSelectTab(key as ObjectiveRightTab)}
        rightSlot={rightSlot}
      />

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {rightTab === "review" ? (
          reviewNode
        ) : rightTab === "plan" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="space-y-2 border-b border-border px-4 py-3">
              <QuestionMixBar counts={fillPlan.totals} />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-foreground tabular-nums">
                  {STUDIO_OBJ_KEYS.filter((k) => fillPlan.totals[k] > 0).map((k) => (
                    <span key={k} className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn("inline-block size-2 rounded-full", STUDIO_OBJ_META[k].dotClass)}
                      />
                      <span>
                        {STUDIO_OBJ_META[k].shortLabel} {fillPlan.totals[k]}
                      </span>
                    </span>
                  ))}
                  {fillPlan.total === 0 && (
                    <span className="text-muted-foreground">当前没有需要补充的题目</span>
                  )}
                </div>
                <span className="text-muted-foreground tabular-nums">
                  计划补齐 <strong className="font-semibold text-foreground">{fillPlan.total}</strong> 题
                  {fillPlan.needsBatchSplit ? `（将自动分 ${fillPlan.batches.length} 批提交）` : ""}
                </span>
              </div>
            </div>

            {points.length === 0 ? (
              <div className="py-10">
                <Empty
                  title="本章还没有知识点"
                  description="请先在「备课与章节」中抽取或新增知识点。"
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40">
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>知识点</TableHead>
                    <TableHead>题型配额</TableHead>
                    <TableHead className="w-32">拆解</TableHead>
                    <TableHead className="w-36 text-right">本次补题</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allGoalRows.map((r, idx) => {
                    const q = fillPlan.quotaByKpId.get(r.pt.id);
                    const kpFillCount = q
                      ? q.single + q.multiple + q.true_false + q.fill_blank
                      : 0;
                    return (
                      <TableRow key={r.pt.id} className={cn(!r.enabled && "opacity-45")}>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <label className="inline-flex cursor-pointer items-center gap-2">
                            <Checkbox
                              checked={r.enabled}
                              aria-label={`启用 ${r.pt.title}`}
                              onCheckedChange={(checked: boolean) => onToggleKp(r.pt.id, checked)}
                            />
                            <span className="font-medium text-foreground">{r.pt.title}</span>
                          </label>
                        </TableCell>
                        <TableCell>
                          {r.enabled ? (
                            <QuotaBlocks quota={q} planned />
                          ) : (
                            <span className="text-xs text-muted-foreground">未启用</span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {r.enabled ? formatCompactQuota(q) : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {r.pt.ready_total} →
                            </span>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={!r.enabled || kpFillCount <= 0}
                              aria-label={`减少 ${r.pt.title} 补题数`}
                              onClick={() => onAdjustKpFillCount(r.pt.id, -1)}
                            >
                              <Minus aria-hidden="true" />
                            </Button>
                            <span className="min-w-5 text-center text-xs font-semibold tabular-nums">
                              {kpFillCount}
                            </span>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={!r.enabled || kpFillCount >= 20}
                              aria-label={`增加 ${r.pt.title} 补题数`}
                              onClick={() => onAdjustKpFillCount(r.pt.id, 1)}
                            >
                              <Plus aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        ) : rightTab === "tune" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40">
                  <TableHead>启用知识点</TableHead>
                  <TableHead className="w-36">每轮题数</TableHead>
                  <TableHead className="w-36">答错再练</TableHead>
                  <TableHead className="min-w-44">当前题库</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredGoalRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-8 text-center text-xs text-muted-foreground">
                      {points.length === 0
                        ? "本章还没有知识点，请先在「备课与章节」中抽取或新增知识点。"
                        : "没有匹配的知识点。"}
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredGoalRows.map((r) => {
                    const avoidedForKp = avoidedByKpId.get(r.pt.id) ?? [];
                    const belowBase = r.enabled && (r.pt.ready_total < r.base || r.localByKindShortage);
                    return (
                      <TableRow key={r.pt.id} className={cn(!r.enabled && "opacity-50")}>
                        <TableCell className="whitespace-normal">
                          <label className="flex cursor-pointer items-start gap-2">
                            <Checkbox
                              className="mt-0.5"
                              checked={r.enabled}
                              onCheckedChange={(checked: boolean) => onToggleKp(r.pt.id, checked)}
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">{r.pt.title}</div>
                              {r.pt.section && (
                                <div className="text-[11px] text-muted-foreground">
                                  {r.pt.section}
                                </div>
                              )}
                            </div>
                          </label>
                        </TableCell>
                        <TableCell>
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={!r.enabled || r.goal.total <= 1}
                              aria-label={`减少 ${r.pt.title} 每轮题数`}
                              onClick={() => onUpdateGoalField(r.pt.id, "total", r.goal.total - 1)}
                            >
                              <Minus aria-hidden="true" />
                            </Button>
                            <Input
                              type="number"
                              min={1}
                              max={20}
                              aria-label={`${r.pt.title}每轮题数`}
                              disabled={!r.enabled}
                              value={r.goal.total}
                              onChange={(e) =>
                                onUpdateGoalField(
                                  r.pt.id,
                                  "total",
                                  Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 1))),
                                )
                              }
                              className="h-7 w-12 px-1 text-center text-xs tabular-nums"
                            />
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={!r.enabled || r.goal.total >= 20}
                              aria-label={`增加 ${r.pt.title} 每轮题数`}
                              onClick={() => onUpdateGoalField(r.pt.id, "total", r.goal.total + 1)}
                            >
                              <Plus aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={!r.enabled || (r.goal.reserve ?? 0) <= 0}
                              aria-label={`减少 ${r.pt.title} 答错再练题数`}
                              onClick={() =>
                                onUpdateGoalField(r.pt.id, "reserve", (r.goal.reserve ?? 0) - 1)
                              }
                            >
                              <Minus aria-hidden="true" />
                            </Button>
                            <Input
                              type="number"
                              min={0}
                              max={20}
                              aria-label={`${r.pt.title}答错再练题数`}
                              disabled={!r.enabled}
                              value={r.goal.reserve ?? 0}
                              onChange={(e) =>
                                onUpdateGoalField(
                                  r.pt.id,
                                  "reserve",
                                  Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0))),
                                )
                              }
                              className="h-7 w-12 px-1 text-center text-xs tabular-nums"
                            />
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={!r.enabled || (r.goal.reserve ?? 0) >= 20}
                              aria-label={`增加 ${r.pt.title} 答错再练题数`}
                              onClick={() =>
                                onUpdateGoalField(r.pt.id, "reserve", (r.goal.reserve ?? 0) + 1)
                              }
                            >
                              <Plus aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal text-xs tabular-nums">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>可用 {r.pt.ready_total} 题</span>
                            {r.pt.draft_total > 0 && (
                              <span className="text-muted-foreground">
                                (+{r.pt.draft_total}待审)
                              </span>
                            )}
                            {belowBase ? (
                              <Badge variant="warning" className="h-4.5 px-1.5 text-[10px]">
                                {r.pt.ready_total < r.base
                                  ? `少 ${r.base - r.pt.ready_total} 题`
                                  : "题型不足"}
                              </Badge>
                            ) : r.enabled && r.gap > 0 ? (
                              <span className="text-muted-foreground">再练少 {r.gap} 题</span>
                            ) : r.enabled ? (
                              <ReadyDot />
                            ) : null}
                          </div>
                          {avoidedForKp.length > 0 && (
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              另避开 {avoidedForKp.length} 题（
                              {summarizeAvoidedReasons(avoidedForKp, "objective_practice")}）
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        ) : rightTab === "preview" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            {activeGoalsPreviewError ? (
              <div className="flex items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <span>抽题核验失败：{activeGoalsPreviewError}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={assembling}
                  onClick={onRetryGoalsPreview}
                >
                  <RotateCcw aria-hidden="true" />
                  重试核验
                </Button>
              </div>
            ) : baseShortRows.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                <span>
                  {baseShortRows.length} 个知识点可用题不足每轮要求（如「{baseShortRows[0].pt.title}」），可在左侧直接 AI 补题或切至「按知识点细调」。
                </span>
              </div>
            ) : totalGap > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
                <span>
                  所有知识点均满足每轮基础题数，部分知识点答错再练的题还少 {totalGap} 道，不影响发布。
                </span>
                <button
                  type="button"
                  onClick={() => onSelectTab("plan")}
                  className="inline-flex items-center gap-0.5 font-medium text-foreground hover:underline"
                >
                  查看补题计划
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {activeGoalsPreview && !activeGoalsPreview.ok && baseShortRows.length === 0 && (
              <div className="border-b border-border bg-muted/35 px-3.5 py-2 text-xs text-muted-foreground">
                服务端核验提示：部分知识点共用题目或再练题有缺口，共缺 {activeGoalsPreview.total_shortage} 道题。
              </div>
            )}

            {sampledRound.length === 0 ? (
              <div className="py-10">
                <Empty title="尚未勾选知识点" description="请切至「按知识点细调」勾选至少一个知识点。" />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {sampledRound.map((entry, idx) => {
                  const q = entry.question;
                  if (!q) {
                    return (
                      <div
                        key={entry.slotKey}
                        className="flex min-h-10 items-center justify-between gap-2 bg-muted/20 px-3.5 py-2 text-xs text-muted-foreground"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="w-5 shrink-0 tabular-nums">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span className="truncate font-medium text-foreground">
                            {entry.kpTitle}
                          </span>
                          <span className="truncate">缺少可用题，待 AI 补题后补入</span>
                        </div>
                        <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
                          待补题
                        </Badge>
                      </div>
                    );
                  }
                  const expanded = showAnswers || expandedKeys.has(entry.slotKey);
                  return (
                    <div key={entry.slotKey}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggleExpanded(entry.slotKey)}
                        className="flex min-h-10 w-full items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-muted/40"
                      >
                        <span className="w-5 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <QTypeTag kind={q.kind} />
                        <span className="hidden max-w-36 shrink-0 truncate text-xs text-muted-foreground sm:inline">
                          {entry.kpTitle}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                          {q.title}
                        </span>
                        {q.difficulty && (
                          <Badge variant="outline" className="h-5 px-1.5 text-[11px]">
                            {q.difficulty}
                          </Badge>
                        )}
                        {expanded ? (
                          <ChevronUp className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                      </button>
                      {expanded && (
                        <div className="border-t border-border/70 bg-muted/20 px-4 py-3 pl-11">
                          <DraftQuestionDetail
                            courseId={courseId}
                            questionId={q.id}
                            onOpenCoursewarePage={onOpenCoursewarePage}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : rightTab === "paper" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            {selectedQuestionIds.length === 0 ? (
              <div className="py-10">
                <Empty
                  title="当前固定题单为空"
                  description="可点击右上角「自动抽卷」，或切换到「从题库挑题」逐题加入。"
                />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {selectedQuestionIds.map((qid, idx) => {
                  const q = candidateById.get(qid) ?? extraQuestionsById.get(qid);
                  const expKey = `fixed-${qid}-${idx}`;
                  const expanded = showAnswers || expandedKeys.has(expKey);
                  return (
                    <div key={expKey}>
                      <div className="flex min-h-10 items-center justify-between gap-2 px-3.5 py-2 hover:bg-muted/35">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => toggleExpanded(expKey)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span className="w-5 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <QTypeTag kind={q?.kind ?? "single_choice"} />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                            {q?.title ?? qid}
                          </span>
                          {q?.difficulty && (
                            <Badge variant="outline" className="hidden h-5 px-1.5 text-[11px] sm:inline-flex">
                              {q.difficulty}
                            </Badge>
                          )}
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => onOpenSwapDialog(idx)}
                          >
                            <ArrowLeftRight aria-hidden="true" />
                            换一题
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`上移第 ${idx + 1} 题`}
                            disabled={idx === 0}
                            onClick={() => onMoveSelectedQuestion(idx, -1)}
                          >
                            <ArrowUp aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`下移第 ${idx + 1} 题`}
                            disabled={idx === selectedQuestionIds.length - 1}
                            onClick={() => onMoveSelectedQuestion(idx, 1)}
                          >
                            <ArrowDown aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`移除 ${q?.title ?? qid}`}
                            onClick={() => onToggleQuestionInPaper(qid)}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        </div>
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
              </div>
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
              <SelectField
                aria-label="按题型筛选可选题库"
                className="h-7 w-28 bg-background text-xs"
                value={poolKind}
                onValueChange={(v) => {
                  setPoolKind(v);
                  setPoolPage(1);
                }}
              >
                <option value="all">全部题型</option>
                {(Object.entries(kinds) as [QuestionKind, string][])
                  .filter(([k]) => k !== "python")
                  .map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
              </SelectField>
            </div>
            {poolSlice.length === 0 ? (
              <div className="py-10">
                <Empty title="暂无匹配的可用题目" />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {poolSlice.map((q) => {
                  const picked = selectedQuestionIds.includes(q.id);
                  return (
                    <div
                      key={q.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-muted/35"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <QTypeTag kind={q.kind} />
                          {q.difficulty && (
                            <Badge variant="outline" className="h-4.5 px-1 text-[10px]">
                              {q.difficulty}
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
            <CompactPager
              page={safePoolPage}
              pageSize={poolPageSize}
              total={poolFiltered.length}
              onPage={setPoolPage}
              onPageSize={setPoolPageSize}
            />
          </div>
        )}
      </div>
    </>
  );
}
