import { useMemo, useState } from "react";
import { ExternalLink, Layers, LoaderCircle, Plus, RotateCcw, Sparkles, Target, X } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import {
  courseStudioApi,
  type ActivityAssemblyCategory,
  type ActivityAssemblyMode,
  type ActivityDifficultyFilter,
  type CodingExerciseDifficulty,
} from "@/lib/course-studio-api";
import { cn } from "cn";
import {
  allocateStudioCounts,
  buildStudioPointQuotaPlan,
  clampCustomMixRatios,
  QuestionMixRecipeControl,
  STUDIO_MIX_PRESETS,
  type StudioMixPresetKey,
  type StudioMixRatios,
  type StudioObjectiveKey,
} from "./studio-v2-shared";
import {
  CODING_SLOTS,
  defaultFillDiff,
  mapObjectiveDifficulty,
  SLOT_LABELS,
  SLOT_TO_OBJECTIVE_API,
  submitBatchedPointQuotas,
  type CodingSlotKey,
} from "./wizard-v2-shared-ui";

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
