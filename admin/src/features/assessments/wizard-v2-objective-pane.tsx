import { useAuthoringFlow } from "./authoring-flow";
import { PracticeDrawPlan, type DrawView } from "./practice-draw-plan";
import { drawPreview, requiredKinds } from "./practice-preview";
import { objectivePracticeKinds, questionKindLabels } from "../../../../shared/questions";
import type { FixedTarget, PracticeTarget } from "@/features/activities/practice-quotas";
import { Fragment, useMemo, useState } from "react";
import {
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
  Wand2,
  X,
} from "lucide-react";
import { Empty } from "@/components/common";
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
import { AssessmentPaperSummary, usePaperConfirmation, type AssessmentPaper } from "./assessment-paper-preview";
import { FixedDistribution, PracticeQuotaInputs } from "./objective-practice-controls";
import type { AssessmentFillPlan } from "./wizard-v2-assessment-pane";
import { DraftQuestionDetail } from "./activity-draft-review-dialog";
import {
  estimateActivityMinutes,
  QTypeTag,
  QuestionMixBar,
  QuestionMixRecipeControl,
  ReadyDot,
  PRACTICE_OBJ_KEYS,
  practiceTotal,
  type PracticeCounts,
  STUDIO_OBJ_META,
  type StudioMixPresetKey,
  type StudioMixRatios,
  type PracticeObjectiveKey,
} from "./studio-v2-shared";
import {
  SLOT_TO_OBJECTIVE_API,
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
export type ObjectiveRightTab = "preview" | "plan" | "tune" | "review";

export interface ObjectiveFillPlanResult {
  totals: PracticeCounts;
  quotas: PointQuotaPayload[];
  quotaByKpId: Map<number, PointQuotaPayload>;
  batches: PointQuotaPayload[][];
  needsBatchSplit: boolean;
  total: number;
  fullTotal: number;
  baseTotal: number;
}

export interface ObjectiveLeftRailProps {
  paper: AssessmentPaper;
  fixedPlan: AssessmentFillPlan;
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
  onTuneGoals: () => void;
  onFillScaleChange: (scale: ObjectiveFillScale) => void;
  onFillPresetChange: (preset: StudioMixPresetKey, ratios?: StudioMixRatios) => void;
  onFillCustomFieldChange: (field: Exclude<PracticeObjectiveKey, "single">, value: number) => void;
  onFillDiffChange: (diff: "易" | "中" | "难") => void;
  onResetKpFillOverrides: () => void;
  onSubmitAiFill: () => void;
  onAutoAssembleFixed: (reroll: boolean) => void;
  fixedTarget: FixedTarget;
  onTargetChange: (target: FixedTarget) => void;
  onOpenFullAiDialog: () => void;
}

export function ObjectiveLeftRail({
  paper,
  fixedPlan,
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
  onTuneGoals,
  onFillScaleChange,
  onFillPresetChange,
  onFillCustomFieldChange,
  onFillDiffChange,
  onResetKpFillOverrides,
  onSubmitAiFill,
  onAutoAssembleFixed,
  fixedTarget,
  onTargetChange,
  onOpenFullAiDialog,
}: ObjectiveLeftRailProps) {
  const flow = useAuthoringFlow();
  const showRecipe = !isChapterFillRunning && mode === "goals" && totalGap > 0;
  const compactTiers = mode === "goals" && showRecipe && fillPreset === "custom";
  const enabledRows = useMemo(() => allGoalRows.filter((r) => r.enabled), [allGoalRows]);
  const tierKpCount = enabledRows.length || allGoalRows.length;

  const fixedFillTotal = fixedPlan.total;
  const fixedSize = fixedTarget.total;
  const invalidSize = fixedSize < 1 || fixedSize > 500;
  const locked = paper.busy || isChapterFillRunning;
  const { confirm, dialog } = usePaperConfirmation(locked);

  return (
    <fieldset disabled={locked} className={cn("flex min-w-0 flex-col", compactTiers ? "gap-2" : "gap-3")}>
      {dialog}
      <div className="space-y-0.5">
        <h3 className="text-base font-semibold leading-snug text-foreground">
          {mode === "goals" ? "学生每轮练几题？" : "固定题单练习"}
        </h3>
        {mode === "goals" && <p className="text-xs leading-relaxed text-muted-foreground">
          {paper.drafts.length ? (
            `本章 ${eligibleCount} 题可用 · 本次 ${paper.drafts.length} 题待审核`
          ) : isColdStart ? (
            "本章还没有题，先让 AI 出题，审核后就能发布"
          ) : (
            <>
              本章 <strong className="font-medium text-foreground tabular-nums">{eligibleCount}</strong> 题可用
              {avoidedCount > 0 ? ` · 已自动避开 ${avoidedCount} 道（${avoidedReasonSummary}）` : ""}
            </>
          )}
        </p>}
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

              if (activeTier === tier.key && (paper.drafts.length || paper.generating)) {
                statusKind = "warn";
                statusText = paper.generating ? "正在出题" : `${paper.drafts.length} 题待审${totalGap ? ` · 还差 ${totalGap} 题` : ""}`;
              } else if (isColdStart) {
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
          <Button type="button" variant="outline" size="sm" className="w-full" onClick={onTuneGoals}>
            按知识点设置题型
            <ChevronRight aria-hidden="true" />
          </Button>
          <p className="-mt-1.5 text-xs text-muted-foreground">可为每个知识点单独设置每轮各题型的最低题数。</p>
        </>
      ) : (
        <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">全班同一题单</span>
            <button
              type="button"
              onClick={onToggleMode}
              className="inline-flex h-6 items-center gap-0.5 whitespace-nowrap text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>切回按知识点抽题</span>
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <FixedDistribution
            disabled={locked || assembling} target={fixedTarget} onChange={onTargetChange}
          />
          <div className="flex items-center justify-between gap-1 border-t pt-2 text-xs text-muted-foreground">
            <span>题库可用 {quotaRows.reduce((sum, row) => sum + row.avail, 0)} 题</span>
            <span>已选 {selectedQuestionCount} · 待审 {paper.drafts.length}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            disabled={assembling || invalidSize || !quotaRows.some(row => row.need && row.avail)}
            onClick={() => !selectedQuestionCount && !paper.drafts.length ? onAutoAssembleFixed(false) : confirm({
              title: "重新抽取整套题目？",
              description: "将按当前目标从题库重新抽取，替换已选题目。原题保留在题库，待审题保留在本章草稿。",
              label: "确认重抽",
              execute: () => onAutoAssembleFixed(false),
            })}
          >
            {assembling ? (
              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Wand2 aria-hidden="true" />
            )}
            {selectedQuestionCount || paper.drafts.length ? "从题库重新抽取" : "按配额自动抽卷"}
          </Button>
        </div>
      )}

      {paper.generating ? (
        <div role="status" className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs">
          <p className="font-medium">AI 正在后台补题中（{runningCount} 个任务进行中）</p>
          <p className="text-muted-foreground">本轮已生成 {paper.batch?.created ?? 0} / {paper.generating} 道，完成后可直接审核。</p>
        </div>
      ) : isChapterFillRunning ? (
        <FillRunningBanner
          runningCount={runningCount}
          draftCount={draftCount}
          activeJobs={activeJobs}
          compact
        />
      ) : !flow && (showRecipe || mode === "fixed") ? (
        <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">{mode === "goals" ? "AI 补题配方" : "AI 补齐空位"}</span>
            <div className="flex items-center gap-1.5">
              <SelectField
                aria-label="补题目标难度"
                className="h-7 w-28 bg-background text-xs"
                value={fillDiff}
                disabled={fillSubmitting}
                onValueChange={(v) => onFillDiffChange(v as "易" | "中" | "难")}
              >
                <option value="易">难度：易</option>
                <option value="中">难度：中</option>
                <option value="难">难度：难</option>
              </SelectField>
              {mode === "goals" && <button
                type="button"
                disabled={fillSubmitting}
                onClick={onOpenFullAiDialog}
                className="text-[11px] text-muted-foreground hover:text-foreground hover:underline"
              >
                高级
              </button>}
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

          {mode === "goals" && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              比例只用于本次 AI 补题。每轮必出哪些题型，可在「按知识点细调」中设置。
            </p>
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

          {mode === "goals" ? <QuestionMixRecipeControl
            preset={fillPreset}
            ratios={fillRatios}
            totalObjectiveCount={fillPlan.total}
            plannedCounts={fillPlan.totals}
            disabled={fillSubmitting}
            singleHitZeroHint={fillSingleHitZero}
            onSelectPreset={onFillPresetChange}
            onChangeCustomField={onFillCustomFieldChange}
            onChangeCodeField={onFillCustomFieldChange}
          /> : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {!fixedSize ? "请先填写题单总数。"
                : fixedFillTotal ? "按题型配比补齐空位，保留已选题和待审题。"
                : "当前题单没有空位。提高目标或移出题目后可继续补题。"}
            </p>
          )}

          <Button
            type="button"
            size="sm"
            variant={isColdStart ? "default" : "outline"}
            className="w-full"
            disabled={
              fillSubmitting || (mode === "goals" ? fillPlan.total <= 0 : fixedFillTotal <= 0 || invalidSize)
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
              : mode === "fixed" && !fixedFillTotal ? "暂无待补题目"
              : `开始 AI 补 ${mode === "goals" ? fillPlan.total : fixedFillTotal} 题`}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}

function PracticeDraftSlot({ paper, locked, item, point, number }: {
  paper: AssessmentPaper;
  locked: boolean;
  item: ActivityPreviewQuestion;
  point: string;
  number?: number;
}) {
  return (
    <div className="flex min-h-10 items-center gap-2 px-3.5 py-1.5 text-xs">
      <span className="w-5 shrink-0 text-muted-foreground tabular-nums">
        {number ? String(number).padStart(2, "0") : <Sparkles aria-hidden="true" className="size-3.5" />}
      </span>
      <QTypeTag kind={item.kind} />
      <span className="hidden max-w-36 shrink-0 truncate text-muted-foreground sm:inline">{point}</span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title}</span>
      <Badge variant="warning" className="h-5 px-1.5 text-[11px]">AI 待审</Badge>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={locked}
        aria-label={`审核 ${item.title}`}
        onClick={() => paper.onReview([item.id])}
      >
        审核
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        disabled={locked}
        title="从本次补题移除，保留在本章草稿"
        aria-label={`移除 ${item.title}`}
        onClick={() => paper.onRemove(item.id)}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

export interface ObjectiveRightCanvasProps {
  targetSeconds?: number;
  costs?: Record<string, readonly number[]>;
  courseId: number;
  paper: AssessmentPaper;
  rightTab: ObjectiveRightTab;
  isColdStart: boolean;
  isChapterFillRunning: boolean;
  draftCount: number;
  points: readonly ActivityInventoryPoint[];
  allGoalRows: readonly GoalRowView[];
  eligibleAll: readonly QuestionCandidate[];
  avoidedByKpId: ReadonlyMap<number, ExcludedCandidate[]>;
  fillPlan: ObjectiveFillPlanResult;
  activeGoalsPreview: ActivityAssemblyPreviewResponse | null;
  activeGoalsPreviewError: string;
  assembling: boolean;
  reviewNode: React.ReactNode;
  onSelectTab: (tab: ObjectiveRightTab) => void;
  onToggleKp: (kpId: number, checked: boolean) => void;
  onSelectAllKps: () => void;
  onGoalRequirements: (goal: GoalRowView["goal"], target: PracticeTarget) => void;
  onUpdateGoalField: (kpId: number, field: "total" | "reserve", value: number) => void;
  onAdjustKpFillCount: (kpId: number, delta: number) => void;
  onRetryGoalsPreview: () => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}

export function ObjectiveRightCanvas({
  targetSeconds, costs,
  courseId,
  paper,
  rightTab,
  isColdStart,
  isChapterFillRunning,
  draftCount,
  points,
  allGoalRows,
  eligibleAll,
  avoidedByKpId,
  fillPlan,
  activeGoalsPreview,
  activeGoalsPreviewError,
  assembling,
  reviewNode,
  onSelectTab,
  onToggleKp,
  onSelectAllKps,
  onUpdateGoalField,
  onGoalRequirements,
  onAdjustKpFillCount,
  onRetryGoalsPreview,
  onOpenCoursewarePage,
}: ObjectiveRightCanvasProps) {
  const flow = useAuthoringFlow();
  const [previewSeed, setPreviewSeed] = useState(() => Math.floor(Math.random() * 2 ** 32));
  const [showAnswers, setShowAnswers] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [kpSearch, setKpSearch] = useState("");
  const [drawView, setDrawView] = useState<DrawView>("matrix");
  const locked = paper.busy || isChapterFillRunning;
  const { confirm, dialog } = usePaperConfirmation(locked);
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

  const tabs: { key: ObjectiveRightTab; label: string; badge?: number; highlight?: boolean }[] = [
    { key: "preview", label: "抽题预览", badge: totalRoundCount },
  ];
  if (totalGap > 0) {
    tabs.push({ key: "plan", label: isColdStart && !paper.batch ? "各知识点补题分配计划" : "补题计划", badge: fillPlan.total });
  }
  tabs.push({ key: "tune", label: "按知识点细调", badge: enabledRows.length });
  if (!isChapterFillRunning) {
    tabs.push({ key: "review", label: "本章草稿", badge: draftCount, highlight: draftCount > 0 });
  }

  // Sample concrete student round questions from eligibleAll grouped by KP
  const { sampledRound, moreDrafts, reserve, inventory } = useMemo(() => {
    const moreDrafts = new Map(paper.drafts.map((item) => [item.id, item]));
    const reserve: { id: number; title: string; empty: number; generating: number }[] = [];
    const { picks, inventory } = drawPreview(eligibleAll, enabledRows, previewSeed, targetSeconds, costs);
    const rows: {
      slotKey: string;
      kpId: number;
      kpTitle: string;
      question: QuestionCandidate | null;
      draft?: ActivityPreviewQuestion;
      generating: boolean;
    }[] = [];

    for (const row of enabledRows) {
      const pending = [...row.pending];
      const required = requiredKinds(row);
      let missing = 0;
      for (let i = 0; i < row.base; i += 1) {
        const kind = required[i];
        const picked = picks.get(`${row.pt.id}-${i}`) ?? null;
        const draftIndex = picked ? -1 : pending.findIndex(q => !kind || q.kind === kind);
        const draft = draftIndex < 0 ? undefined : pending.splice(draftIndex, 1)[0];
        if (draft) moreDrafts.delete(draft.id);
        if (!picked && !draft) missing++;
        rows.push({
          draft,
          generating: !picked && !draft && missing <= row.generating,
          slotKey: `${row.pt.id}-${i}`,
          kpId: row.pt.id,
          kpTitle: row.pt.title,
          question: picked,
        });
      }
      const generating = Math.max(0, row.generating - missing);
      const empty = row.gap - row.baseGap;
      if (empty || generating) reserve.push({ id: row.pt.id, title: row.pt.title, empty, generating });
    }
    return { inventory, sampledRound: rows, moreDrafts: Array.from(moreDrafts.values()), reserve };
  }, [eligibleAll, enabledRows, paper.drafts, previewSeed, targetSeconds, costs]);

  const filteredGoalRows = useMemo(() => {
    const term = kpSearch.trim().toLowerCase();
    if (!term) return allGoalRows;
    return allGoalRows.filter((r) => `${r.pt.title} ${r.pt.section}`.toLowerCase().includes(term));
  }, [allGoalRows, kpSearch]);

  function toggleExpanded(key: string) {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  if (flow && rightTab !== "review") {
    return (
      <PracticeDrawPlan
        view={rightTab === "tune" ? "settings" : drawView}
        DrawQuestion={flow.DrawQuestion}
        rows={allGoalRows}
        sample={sampledRound}
        roundKey={previewSeed}
        fillPlan={fillPlan}
        activeGoalsPreviewError={activeGoalsPreviewError}
        onRetryGoalsPreview={onRetryGoalsPreview}
        locked={locked}
        showAnswers={showAnswers}
        onShowAnswers={setShowAnswers}
        onRedraw={() => setPreviewSeed(Math.floor(Math.random() * 2 ** 32))}
        onView={next => {
          setDrawView(next === "round" ? "round" : "matrix");
          if (next === "settings") onSelectTab("tune");
          else if (rightTab !== "preview") onSelectTab("preview");
        }}
        onUpdateGoalField={onUpdateGoalField}
        onGoalRequirements={onGoalRequirements}
        onToggleKp={onToggleKp}
        onSelectAllKps={onSelectAllKps}
        onAdjustKpFillCount={onAdjustKpFillCount}
      />
    );
  }

  const rightSlot =
    rightTab === "preview" ? (
      <>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={sampledRound.length === 0}
          onClick={() => setPreviewSeed(Math.floor(Math.random() * 2 ** 32))}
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
        <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={onSelectAllKps}>
          <CheckSquare aria-hidden="true" />
          全选
        </Button>
      </>
    ) : null;

  return (
    <>
      {dialog}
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
                  {PRACTICE_OBJ_KEYS.filter((k) => (fillPlan.totals[k] ?? 0) > 0).map((k) => (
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
                    <TableHead>待补题型</TableHead>
                    <TableHead className="w-32">拆解</TableHead>
                    <TableHead className="w-36 text-right">本次补题</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allGoalRows.map((r, idx) => {
                    const q = fillPlan.quotaByKpId.get(r.pt.id);
                    const kpFillCount = q
                      ? practiceTotal(q)
                      : 0;
                    return (
                      <TableRow key={r.pt.id} className={cn(!r.enabled && "opacity-45")}>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <label className="inline-flex cursor-pointer items-center gap-2">
                            <Checkbox
                              disabled={locked}
                              checked={r.enabled}
                              aria-label={`启用 ${r.pt.title}`}
                              onCheckedChange={(checked: boolean) => onToggleKp(r.pt.id, checked)}
                            />
                            <span className="font-medium text-foreground">{r.pt.title}</span>
                          </label>
                          {r.enabled && r.goal.pool_by_kind && <div className="mt-1 text-xs text-muted-foreground">
                            每轮抽 {r.base} 道 · 题池 {r.need} 道
                            <div>{objectivePracticeKinds.filter(k => r.goal.pool_by_kind?.[k]).map(k =>
                              STUDIO_OBJ_META[SLOT_TO_OBJECTIVE_API[k]].shortLabel + " " + r.goal.pool_by_kind?.[k]).join(" · ")}</div>
                          </div>}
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
                              disabled={locked || !r.enabled || kpFillCount <= 0}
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
                              disabled={locked || !r.enabled || kpFillCount >= 20}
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
                  <TableHead className="w-36">备用题数</TableHead>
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
                      <Fragment key={r.pt.id}>
                      <TableRow className={cn(r.enabled ? "border-b-0" : "opacity-50")}>
                        <TableCell className="whitespace-normal">
                          <label className="flex cursor-pointer items-start gap-2">
                            <Checkbox
                              className="mt-0.5"
                              disabled={locked}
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
                              disabled={locked || !r.enabled || r.goal.total <= 1}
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
                              disabled={locked || !r.enabled}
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
                              disabled={locked || !r.enabled || r.goal.total >= 20 || (!!r.goal.pool_by_kind && !r.buffer)}
                              aria-label={`增加 ${r.pt.title} 每轮题数`}
                              onClick={() => onUpdateGoalField(r.pt.id, "total", r.goal.total + 1)}
                            >
                              <Plus aria-hidden="true" />
                            </Button>
                          </div>
                        </TableCell>
                        <TableCell>
                          {r.goal.pool_by_kind ? <span className="text-xs text-muted-foreground">另备 {r.buffer} 道</span> :
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={locked || !r.enabled || (r.goal.reserve ?? 0) <= 0}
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
                              max={40}
                              aria-label={`${r.pt.title}答错再练题数`}
                              disabled={locked || !r.enabled}
                              value={r.goal.reserve ?? 0}
                              onChange={(e) =>
                                onUpdateGoalField(
                                  r.pt.id,
                                  "reserve",
                                  Math.max(0, Math.min(40, Math.floor(Number(e.target.value) || 0))),
                                )
                              }
                              className="h-7 w-12 px-1 text-center text-xs tabular-nums"
                            />
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              disabled={locked || !r.enabled || (r.goal.reserve ?? 0) >= 40}
                              aria-label={`增加 ${r.pt.title} 答错再练题数`}
                              onClick={() =>
                                onUpdateGoalField(r.pt.id, "reserve", (r.goal.reserve ?? 0) + 1)
                              }
                            >
                              <Plus aria-hidden="true" />
                            </Button>
                          </div>}
                        </TableCell>
                        <TableCell className="whitespace-normal text-xs tabular-nums">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>可用 {r.pt.ready_total} 题</span>
                            {r.pending.length > 0 && <span className="text-amber-700 dark:text-amber-300">本次待审 {r.pending.length} 题</span>}
                            {r.generating > 0 && <span className="text-muted-foreground">生成中 {r.generating} 题</span>}
                            {belowBase ? (
                              <Badge variant="warning" className="h-4.5 px-1.5 text-[10px]">
                                {r.pt.ready_total < r.base
                                  ? `少 ${r.base - r.pt.ready_total} 题`
                                  : "题型不足"}
                              </Badge>
                            ) : r.enabled && r.gap > 0 ? (
                              <span className="text-muted-foreground">题池还缺 {r.gap} 题</span>
                            ) : r.enabled && r.pt.ready_total >= r.need ? (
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
                      {r.enabled && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={4} className="whitespace-normal pt-0">
                            <PracticeQuotaInputs
                              disabled={locked} point={r.pt.title} target={r.goal}
                              available={r.pt.ready_by_slot}
                              onChange={target => onGoalRequirements(r.goal, target)}
                            />
                          </TableCell>
                        </TableRow>
                      )}
                      </Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        ) : rightTab === "preview" ? (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <AssessmentPaperSummary
              paper={paper}
              ready={sampledRound.filter((entry) => entry.question).length}
              quotaMode
              locked={locked}
              confirm={confirm}
            />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3.5 py-2 text-xs tabular-nums" aria-label="所选知识点可用题型分布">
              <span className="font-medium">可抽题库</span>
              {objectivePracticeKinds.map(kind => {
                const count = inventory.get(kind) ?? 0;
                const meta = STUDIO_OBJ_META[SLOT_TO_OBJECTIVE_API[kind]];
                return (
                  <span key={kind} title={questionKindLabels[kind]} className={cn("inline-flex items-center gap-1",
                    count ? "text-foreground" : "text-muted-foreground")}>
                    <span className={cn("size-1.5 rounded-full", count ? meta.dotClass : "border border-current")} />
                    {meta.shortLabel} {count}
                  </span>
                );
              })}
            </div>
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
                  {baseShortRows.length} 个知识点可用题不足每轮要求（如「{baseShortRows[0].pt.title}」），{paper.drafts.length ? "待审题通过后才计入可用题。" : "可在左侧直接 AI 补题或切至「按知识点细调」。"}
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
                  if (entry.draft) {
                    return <PracticeDraftSlot key={entry.slotKey} paper={paper} locked={locked}
                      item={entry.draft} point={entry.kpTitle} number={idx + 1} />;
                  }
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
                          <span aria-hidden="true" className="grow border-t border-dashed" />
                        </div>
                        <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
                          {entry.generating ? "AI 生成中" : "待补题"}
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
            {(moreDrafts.length > 0 || reserve.length > 0) && (
              <div className="divide-y divide-border border-t">
                <div className="bg-muted/35 px-3.5 py-2 text-xs text-muted-foreground">
                  <strong className="mr-2 font-medium text-foreground">备用题与答错再练</strong>
                  审核通过后进入题库，学生按知识点动态抽题。
                </div>
                {moreDrafts.map((item) => (
                  <PracticeDraftSlot key={item.id} paper={paper} locked={locked} item={item}
                    point={points.find((pt) => item.knowledge_point_ids.includes(pt.id))?.title ?? "未关联知识点"} />
                ))}
                {reserve.map((row) => (
                  <div key={row.id} className="flex min-h-10 items-center gap-2 px-3.5 py-2 text-xs text-muted-foreground">
                    <span className="truncate">{row.title}</span>
                    <span className="min-w-4 flex-1 border-t border-dashed" aria-hidden="true" />
                    {row.generating > 0 && <span>AI 生成中 {row.generating} 道</span>}
                    {row.empty > 0 && <span>题池待补 {row.empty} 道</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}
