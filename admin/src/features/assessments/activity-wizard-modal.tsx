import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Layers,
  ListChecks,
  Loader2,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Target,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { SelectField } from "@/components/select-field";
import { DialogSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import {
  formatAmendmentSummary,
  parseClearPrompt,
  type ClearRecordsPrompt,
} from "@/features/activities/use-editor";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { codingTypeLabels, kinds, type CodingType } from "@/features/questions/types";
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
  type ExerciseDifficulty,
  type PointQuotaPayload,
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
import { ActivityDraftReviewPanel, DraftQuestionDetail } from "./activity-draft-review-dialog";
import { AiGenerateDialog } from "./ai-generate-dialog";

type ObjectiveRatioKey = "single" | "multiple" | "true_false" | "fill_blank";
type CodingSlotKey = "fill_code" | "debug" | "design";
type WizardSubView = "config" | "paper" | "review";

const OBJ_RATIO_KEYS: readonly ObjectiveRatioKey[] = [
  "single",
  "multiple",
  "true_false",
  "fill_blank",
];

const OBJ_RATIO_LABELS: Record<ObjectiveRatioKey, string> = {
  single: "单选题",
  multiple: "多选题",
  true_false: "判断题",
  fill_blank: "填空题",
};

const RATIO_PRESETS: {
  key: string;
  label: string;
  ratios: Record<ObjectiveRatioKey, number>;
}[] = [
  { key: "balanced", label: "均衡 4:2:2:2", ratios: { single: 40, multiple: 20, true_false: 20, fill_blank: 20 } },
  { key: "choice_bool", label: "单选+判断 5:1:3:1", ratios: { single: 50, multiple: 10, true_false: 30, fill_blank: 10 } },
  { key: "single_heavy", label: "偏单选 7:1:1:1", ratios: { single: 70, multiple: 10, true_false: 10, fill_blank: 10 } },
  { key: "single_only", label: "全单选", ratios: { single: 100, multiple: 0, true_false: 0, fill_blank: 0 } },
];

const SLOT_LABELS: Record<string, string> = {
  single_choice: "单选题",
  multiple_choice: "多选题",
  boolean: "判断题",
  fill: "填空题",
  interactive: "交互练习题",
  python: "Python 编程题",
  fill_code: "程序填空",
  debug: "程序改错",
  design: "程序设计",
  unspecified: "未分类编程题",
};

const SLOT_TO_OBJECTIVE_API: Record<string, ObjectiveRatioKey> = {
  single_choice: "single",
  multiple_choice: "multiple",
  boolean: "true_false",
  fill: "fill_blank",
};

const CODING_SLOTS: readonly CodingSlotKey[] = ["fill_code", "debug", "design"];
const PAPER_PAGE_SIZES = [6, 12, 24] as const;
const MAX_KP_SELECTION = 65;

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
  const result = {} as Record<K, number>;
  for (const k of keys) result[k] = 0;
  const n = Math.max(0, Math.floor(Number(total) || 0));
  if (n === 0 || keys.length === 0) return result;
  const weights = keys.map((k) => Math.max(0, Number(ratios[k] ?? 0)));
  const sumW = weights.reduce((a, b) => a + b, 0);
  const eff = sumW > 0 ? weights : keys.map(() => 1);
  const denom = eff.reduce((a, b) => a + b, 0);
  const exact = eff.map((w) => (n * w) / denom);
  const floors = exact.map((v) => Math.floor(v));
  const rem = n - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - floors[i], w: eff[i] }))
    .sort((a, b) => b.frac - a.frac || b.w - a.w || a.i - b.i);
  for (let j = 0; j < rem; j += 1) {
    floors[order[j].i] += 1;
  }
  keys.forEach((k, i) => {
    result[k] = floors[i];
  });
  return result;
}

function buildPointQuotasFromCounts(
  entries: { id: number; count: number }[],
  ratios: Record<ObjectiveRatioKey, number>,
): PointQuotaPayload[] {
  const active = entries.filter((e) => e.count > 0).slice(0, 60);
  const total = active.reduce((s, e) => s + e.count, 0);
  if (total === 0) return [];
  const globalAlloc = allocateCountsByRatios(total, ratios, OBJ_RATIO_KEYS);
  const remaining: Record<ObjectiveRatioKey, number> = { ...globalAlloc };
  const result: PointQuotaPayload[] = [];

  for (const entry of active) {
    const quota: PointQuotaPayload = {
      knowledge_point_id: entry.id,
      single: 0,
      multiple: 0,
      true_false: 0,
      fill_blank: 0,
    };
    const remTotal = OBJ_RATIO_KEYS.reduce((s, k) => s + remaining[k], 0);
    if (remTotal <= 0) break;
    const stepAlloc = allocateCountsByRatios(Math.min(entry.count, remTotal), remaining, OBJ_RATIO_KEYS);
    let assigned = 0;
    for (const k of OBJ_RATIO_KEYS) {
      const take = Math.min(20, remaining[k], stepAlloc[k]);
      quota[k] = take;
      remaining[k] -= take;
      assigned += take;
    }
    while (assigned < entry.count) {
      const best = OBJ_RATIO_KEYS.filter((k) => remaining[k] > 0 && quota[k] < 20).sort(
        (a, b) => remaining[b] - remaining[a],
      )[0];
      if (!best) break;
      quota[best] += 1;
      remaining[best] -= 1;
      assigned += 1;
    }
    if (quota.single + quota.multiple + quota.true_false + quota.fill_blank > 0) {
      result.push(quota);
    }
  }
  return result;
}

function mapObjectiveDifficulty(diff: "易" | "中" | "难"): ExerciseDifficulty {
  if (diff === "易") return "foundational";
  if (diff === "难") return "challenging";
  return "balanced";
}

function defaultFillDiff(diff?: ActivityDifficultyFilter): "易" | "中" | "难" {
  if (diff === "易" || diff === "中" || diff === "难") return diff;
  return "中";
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
    const splitAlloc = !hasSplitCoding && splitGap > 0
      ? allocateCountsByRatios(splitGap, { fill_code: 1, debug: 1, design: 1 }, CODING_SLOTS)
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
  const [fillDiff, setFillDiff] = useState<"易" | "中" | "难">(() => defaultFillDiff(defaultDifficulty));
  const [ratios, setRatios] = useState<Record<ObjectiveRatioKey, number>>({
    ...RATIO_PRESETS[0].ratios,
  });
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
      [...points].sort(
        (a, b) => b.gap - a.gap || Number(b.selected) - Number(a.selected),
      ),
    [points],
  );
  const totalKpGap = useMemo(() => points.reduce((s, p) => s + p.gap, 0), [points]);
  const kpPlusTotal = useMemo(
    () => (totalKpGap > 0 ? points.reduce((s, p) => s + (p.gap > 0 ? Math.min(15, p.gap + 1) : 0), 0) : 0),
    [points, totalKpGap],
  );
  const kpPlanTotal = useMemo(
    () => points.reduce((s, p) => s + Math.max(0, kpCounts[p.id] ?? 0), 0),
    [points, kpCounts],
  );
  const ratioAlloc = useMemo(
    () => allocateCountsByRatios(kpPlanTotal, ratios, OBJ_RATIO_KEYS),
    [kpPlanTotal, ratios],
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
    const pointQuotas = buildPointQuotasFromCounts(
      orderedPoints.map((p) => ({ id: p.id, count: Math.max(0, kpCounts[p.id] ?? 0) })),
      ratios,
    );
    if (pointQuotas.length === 0) {
      setError("请至少为一个知识点设置补题数量。");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await courseStudioApi.generateExercises(courseId, chapterId, {
        point_quotas: pointQuotas,
        difficulty: mapObjectiveDifficulty(fillDiff),
        usage: "both",
      });
      toast.add({ title: `已提交 AI 批量补题任务（${kpPlanTotal} 道待审题）`, type: "success" });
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
      toast.add({ title: `已提交 AI 批量补题任务（共 ${objSum + codSum} 道待审题）`, type: "success" });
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
    <div className="space-y-3 rounded-lg bg-muted/40 p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          <strong className="text-sm font-semibold">AI 批量补题</strong>
          <Badge variant="info">{modeTag}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={onOpenFullAiDialog}>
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
                  <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={() => applyKpPreset("gap")}>
                    <Target aria-hidden="true" />
                    按缺口精确补齐 ({totalKpGap} 题)
                  </Button>
                )}
                {totalKpGap > 0 && (
                  <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={() => applyKpPreset("plus")}>
                    <Plus aria-hidden="true" />
                    缺口各多备 +1 ({kpPlusTotal} 题)
                  </Button>
                )}
                <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={() => applyKpPreset("each_two")}>
                  <Layers aria-hidden="true" />
                  已选知识点各补 2 题
                </Button>
                <Button type="button" size="xs" variant="ghost" disabled={submitting} onClick={() => applyKpPreset("clear")}>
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
                        pt.gap > 0 && "border-destructive/35 bg-destructive/[0.02]",
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-foreground" title={pt.title}>
                          {pt.title}
                        </div>
                        <div className="mt-0.5">
                          {pt.gap > 0 ? (
                            <Badge variant="destructive" className="h-4 px-1.5 text-[10px] tabular-nums">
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
                              [pt.id]: Math.max(0, Math.min(15, Math.floor(Number(e.target.value) || 0))),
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

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground">
                ② 补充题型与比例（自动按比例折算预计题数）
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {RATIO_PRESETS.map((preset) => {
                  const active = OBJ_RATIO_KEYS.every((k) => ratios[k] === preset.ratios[k]);
                  return (
                    <Button
                      key={preset.key}
                      type="button"
                      size="xs"
                      variant={active ? "secondary" : "outline"}
                      disabled={submitting}
                      onClick={() => setRatios({ ...preset.ratios })}
                    >
                      <SlidersHorizontal aria-hidden="true" />
                      {preset.label}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {OBJ_RATIO_KEYS.map((k) => (
                <div key={k} className="space-y-1.5 rounded-md border bg-background p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-1">
                    <strong className="font-medium text-foreground">{OBJ_RATIO_LABELS[k]}</strong>
                    <Badge
                      variant={ratioAlloc[k] > 0 ? "info" : "secondary"}
                      className="h-4.5 px-1.5 text-[10px] tabular-nums"
                    >
                      预计 {ratioAlloc[k]} 题
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">占比</span>
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      step={5}
                      aria-label={`${OBJ_RATIO_LABELS[k]}占比`}
                      disabled={submitting}
                      className="h-7 w-16 px-1.5 text-center text-xs tabular-nums"
                      value={ratios[k]}
                      onChange={(e) =>
                        setRatios((prev) => ({
                          ...prev,
                          [k]: Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0))),
                        }))
                      }
                    />
                    <span className="text-muted-foreground">%</span>
                  </div>
                </div>
              ))}
            </div>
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
                <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={() => applySlotPreset("gap")}>
                  <Target aria-hidden="true" />
                  按缺口精确补齐 ({totalSlotGap} 题)
                </Button>
              )}
              {totalSlotGap > 0 && (
                <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={() => applySlotPreset("plus")}>
                  <Plus aria-hidden="true" />
                  缺口多备 +50% ({slotPlusTotal} 题)
                </Button>
              )}
              <Button type="button" size="xs" variant="outline" disabled={submitting} onClick={() => applySlotPreset("add_one")}>
                <Layers aria-hidden="true" />
                各题型 +1
              </Button>
              <Button type="button" size="xs" variant="ghost" disabled={submitting} onClick={() => applySlotPreset("clear")}>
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
                    r.gap > 0 && "border-destructive/35 bg-destructive/[0.02]",
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <strong className="font-medium text-foreground">{r.label}</strong>
                    {r.gap > 0 ? (
                      <Badge variant="destructive" className="h-4.5 px-1.5 text-[10px] tabular-nums">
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
                          [r.slot]: Math.max(0, Math.min(cap, Math.floor(Number(e.target.value) || 0))),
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
 * UNIFIED ACTIVITY WIZARD MODAL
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

function categoryFromInputs(
  editing?: Activity | null,
  initialKind?: "objective" | "programming" | "assessment",
): ActivityAssemblyCategory {
  if (editing) {
    if (editing.kind === "assessment") return "assessment";
    if (editing.practice_kind === "programming") return "programming_practice";
    return "objective_practice";
  }
  if (initialKind === "assessment") return "assessment";
  if (initialKind === "programming") return "programming_practice";
  return "objective_practice";
}

function defaultModeForCategory(
  category: ActivityAssemblyCategory,
  editing?: Activity | null,
): ActivityAssemblyMode {
  if (category !== "objective_practice") return "fixed";
  if (editing) return editing.practice_rules ? "goals" : "fixed";
  return "goals";
}

function defaultQuotasForCategory(category: ActivityAssemblyCategory): Record<string, number> {
  if (category === "assessment") {
    return {
      single_choice: 5,
      multiple_choice: 2,
      boolean: 5,
      fill: 2,
      python: 1,
      fill_code: 0,
      debug: 0,
      design: 0,
    };
  }
  if (category === "objective_practice") {
    return {
      single_choice: 4,
      multiple_choice: 2,
      boolean: 2,
      fill: 2,
      interactive: 0,
    };
  }
  return {
    python: 3,
    fill_code: 1,
    debug: 1,
    design: 1,
  };
}

function visibleSlotsForCategory(category: ActivityAssemblyCategory, splitCoding: boolean): string[] {
  if (category === "objective_practice") {
    return ["single_choice", "multiple_choice", "boolean", "fill", "interactive"];
  }
  if (category === "programming_practice") {
    return splitCoding ? ["fill_code", "debug", "design"] : ["python"];
  }
  return splitCoding
    ? ["single_choice", "multiple_choice", "boolean", "fill", "fill_code", "debug", "design"]
    : ["single_choice", "multiple_choice", "boolean", "fill", "python"];
}

function categoryLabel(category: ActivityAssemblyCategory): string {
  if (category === "assessment") return "测验";
  if (category === "programming_practice") return "编程题练习";
  return "客观题练习";
}

function slotForQuestion(q: Pick<QuestionCandidate, "kind" | "coding_type">, splitCoding: boolean): string {
  if (q.kind !== "python") return q.kind;
  if (!splitCoding) return "python";
  if (q.coding_type === "fill_code" || q.coding_type === "debug" || q.coding_type === "design") {
    return q.coding_type;
  }
  return "unspecified";
}

type ExcludedReasonKind = "conflict" | "usage" | "type" | "disabled";

interface ExcludedCandidate {
  q: QuestionCandidate;
  reason: string;
  kind: ExcludedReasonKind;
}

function checkCandidateEligibility(
  q: QuestionCandidate,
  category: ActivityAssemblyCategory,
  editingQuestionIdSet: ReadonlySet<string>,
  assessmentOnly = false,
): { ok: true } | { ok: false; reason: string; kind: ExcludedReasonKind } {
  if (q.status === "disabled") return { ok: false, reason: "题目已停用", kind: "disabled" };
  if (q.status === "draft") return { ok: false, reason: "待审核草稿", kind: "disabled" };

  if (category === "assessment") {
    if (q.kind === "interactive") {
      return { ok: false, reason: "交互练习题仅用于练习活动，不适用于测验", kind: "type" };
    }
    if (
      assessmentOnly
      && !editingQuestionIdSet.has(q.id)
      && q.usage !== "assessment"
    ) {
      return { ok: false, reason: "通用题（已开启「仅用测验专用题」）", kind: "usage" };
    }
    if (
      !editingQuestionIdSet.has(q.id)
      && (q.conflicts_with_assessment ?? (q.used_in_practice || q.used_in_inserted_page))
    ) {
      return { ok: false, reason: "已用于本章练习或随堂练习，自动避开重复", kind: "conflict" };
    }
    return { ok: true };
  }

  if (category === "programming_practice") {
    if (q.kind !== "python") {
      return { ok: false, reason: "非 Python 编程题，不适用于编程题练习", kind: "type" };
    }
    if (!q.has_samples) {
      return { ok: false, reason: "缺少公开样例，暂不可用于编程题练习", kind: "type" };
    }
    if (q.usage === "assessment") {
      return { ok: false, reason: "已设为测验专用，不用于日常练习", kind: "usage" };
    }
    if (
      !editingQuestionIdSet.has(q.id)
      && (q.conflicts_with_practice ?? (q.used_in_assessment || q.used_in_inserted_page))
    ) {
      return { ok: false, reason: "已用于本章测验或随堂练习，自动避开重复", kind: "conflict" };
    }
    return { ok: true };
  }

  // objective_practice
  if (q.kind === "python") {
    return { ok: false, reason: "属于编程题，仅用于编程题练习或测验", kind: "type" };
  }
  if (q.usage === "assessment") {
    return { ok: false, reason: "已设为测验专用，不用于日常练习", kind: "usage" };
  }
  if (
    !editingQuestionIdSet.has(q.id)
    && (q.conflicts_with_practice ?? (q.used_in_assessment || q.used_in_inserted_page))
  ) {
    return { ok: false, reason: "已用于本章测验或随堂练习，自动避开重复", kind: "conflict" };
  }
  return { ok: true };
}

function summarizeAvoidedReasons(
  items: readonly ExcludedCandidate[],
  category: ActivityAssemblyCategory,
): string {
  const peer = category === "assessment" ? "练习/随堂" : "测验/随堂";
  if (items.length === 0) {
    return `已用于本章${peer}，自动避开重复`;
  }
  const hasConflict = items.some((item) => item.kind === "conflict");
  const hasUsage = items.some((item) => item.kind === "usage");
  const hasType = items.some((item) => item.kind === "type");
  const hasDisabled = items.some((item) => item.kind === "disabled");
  const hasOther = hasUsage || hasType || hasDisabled;

  if (hasConflict && hasOther) {
    return category === "assessment"
      ? hasUsage
        ? "已用于本章练习/随堂或非测验专用题"
        : "已用于本章练习/随堂或题型不适用"
      : "已用于本章测验/随堂或用途不适用";
  }
  if (hasConflict) {
    return `已用于本章${peer}，自动避开重复`;
  }
  if (hasUsage && !hasType && !hasDisabled) {
    return category === "assessment" ? "仅用测验专用题，已过滤通用题" : "已设为测验专用，不用于练习";
  }
  if (hasDisabled && !hasUsage && !hasType) {
    return "题目已停用";
  }
  return category === "assessment" ? "题型不适用于测验或已停用" : "用途或题型不适用";
}

function buildClearImpactItems(prompt: ClearRecordsPrompt): { key: string; text: string }[] {
  const items: { key: string; text: string }[] = [];
  if (prompt.student_count > 0) items.push({ key: "students", text: `${prompt.student_count} 名学生` });
  if (prompt.session_count > 0) items.push({ key: "sessions", text: `${prompt.session_count} 轮练习` });
  if (prompt.attempt_count > 0) items.push({ key: "attempts", text: `${prompt.attempt_count} 份试卷` });
  if (prompt.submission_count > 0) items.push({ key: "submissions", text: `${prompt.submission_count} 条提交` });
  if (prompt.star_count > 0) items.push({ key: "stars", text: `${prompt.star_count} 条星级记录` });
  return items;
}

function CompactPager({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (next: number) => void;
  onPageSize: (next: number) => void;
}) {
  if (total <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {start}–{end} / {total}
      </span>
      <div className="flex items-center gap-1.5">
        <SelectField
          aria-label="每页显示数量"
          className="h-6.5 w-16 bg-background text-[11px]"
          value={String(pageSize)}
          onValueChange={(v) => {
            onPageSize(Number(v));
            onPage(1);
          }}
        >
          {PAPER_PAGE_SIZES.map((s) => (
            <option key={s} value={String(s)}>
              {s} 条
            </option>
          ))}
        </SelectField>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="上一页"
          disabled={safePage <= 1}
          onClick={() => onPage(Math.max(1, safePage - 1))}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="tabular-nums text-foreground">
          {safePage}/{totalPages}
        </span>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="下一页"
          disabled={safePage >= totalPages}
          onClick={() => onPage(Math.min(totalPages, safePage + 1))}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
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
  const [subView, setSubView] = useState<WizardSubView>("config");

  const [title, setTitle] = useState(() => editing?.title ?? "");
  const [titleEdited, setTitleEdited] = useState(() => Boolean(editing?.title));
  const [published, setPublished] = useState(() => editing?.published !== false);
  const [required, setRequired] = useState(() => editing?.required !== false);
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
  const [kpSearch, setKpSearch] = useState("");
  const [batchBaseCount, setBatchBaseCount] = useState(String(DEFAULT_GOAL_BASE));
  const [batchReserve, setBatchReserve] = useState(String(DEFAULT_GOAL_RESERVE));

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
        total: g.total || DEFAULT_GOAL_BASE,
        reserve: DEFAULT_GOAL_RESERVE,
        by_kind: cleaned,
      };
    }
    return map;
  });

  const [quotas, setQuotas] = useState<Record<string, number>>(() =>
    defaultQuotasForCategory(initialCategory),
  );
  const [reassembleOpen, setReassembleOpen] = useState(false);
  const [reassembled, setReassembled] = useState(false);
  const reassemblePanelRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollReassembleRef = useRef(false);

  useEffect(() => {
    if (!reassembleOpen || subView !== "config" || !shouldScrollReassembleRef.current) return;
    shouldScrollReassembleRef.current = false;
    const panel = reassemblePanelRef.current;
    if (!panel || typeof panel.scrollIntoView !== "function") return;
    const prefersReducedMotion =
      typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    panel.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }, [reassembleOpen, subView]);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>(
    () => editing?.question_ids ?? [],
  );

  // Loaded data
  const [inventory, setInventory] = useState<ActivityInventoryResponse | null>(null);
  const [candidates, setCandidates] = useState<QuestionCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  // Batch AI fill + full AI dialog
  const [fillOpen, setFillOpen] = useState(false);
  const [fullAiOpen, setFullAiOpen] = useState(false);

  // Step 2 states
  const [assembling, setAssembling] = useState(false);
  const [goalsPreviewState, setGoalsPreviewState] = useState<{
    sig: string;
    data: ActivityAssemblyPreviewResponse | null;
    error: string;
  } | null>(null);
  const [selPage, setSelPage] = useState(1);
  const [selPageSize, setSelPageSize] = useState<number>(6);
  const [poolSearch, setPoolSearch] = useState("");
  const [poolKind, setPoolKind] = useState("all");
  const [poolPage, setPoolPage] = useState(1);
  const [poolPageSize, setPoolPageSize] = useState<number>(6);
  const [expandedQIds, setExpandedQIds] = useState<Set<string>>(() => new Set());
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [swapCandidates, setSwapCandidates] = useState<ActivityPreviewQuestion[]>([]);
  const [swapLoading, setSwapLoading] = useState(false);
  const [swapError, setSwapError] = useState("");

  // Save states
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [clearPrompt, setClearPrompt] = useState<ClearRecordsPrompt | null>(null);
  const [pendingClearPublished, setPendingClearPublished] = useState(true);
  const saveBtnRef = useRef<HTMLButtonElement>(null);

  const [fillSubmittedAtPoll, setFillSubmittedAtPoll] = useState<number | null>(null);
  const sawActiveChapterFillRef = useRef(false);
  const hadCompletedFillJobRef = useRef(false);

  const handleAiJobDone = useCallback(
    (job: CourseStudioJob) => {
      if (isChapterAiFillJob(job, chapterId)) {
        hadCompletedFillJobRef.current = true;
        setRefreshTick((n) => n + 1);
      }
    },
    [chapterId],
  );
  const studioJobs = useCourseStudioJobs(courseId, handleAiJobDone);
  const { pollCount: jobsPollCount, refresh: refreshStudioJobs } = studioJobs;
  const chapterActiveAiJobs = useMemo(
    () =>
      studioJobs.jobs.filter(
        (j) => isChapterAiFillJob(j, chapterId) && (j.status === "queued" || j.status === "running"),
      ),
    [studioJobs.jobs, chapterId],
  );
  const fillSubmittedPending =
    fillSubmittedAtPoll !== null && jobsPollCount <= fillSubmittedAtPoll;
  const isChapterFillRunning = chapterActiveAiJobs.length > 0 || fillSubmittedPending;
  const runningCount =
    chapterActiveAiJobs.length > 0 ? chapterActiveAiJobs.length : fillSubmittedPending ? 1 : 0;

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
      if (completed) {
        toast.add({ title: "AI 批量补题已全部完成，现可统一审校草稿", type: "success" });
      }
    }
  }, [chapterActiveAiJobs.length, fillSubmittedPending, jobsPollCount]);

  const handleFillSubmitted = useCallback(() => {
    setFillOpen(false);
    setFillSubmittedAtPoll(jobsPollCount);
    setSubView((prev) => (prev === "review" ? "config" : prev));
    refreshStudioJobs();
  }, [jobsPollCount, refreshStudioJobs]);

  useEffect(() => {
    onBusyChange(saving || assembling || Boolean(clearPrompt));
  }, [saving, assembling, clearPrompt, onBusyChange]);

  const effectiveDifficulty: ActivityDifficultyFilter = mode === "fixed" ? difficulty : "all";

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
        if (!kpInitialized) {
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
    : [chapterTitle, categoryLabel(category)].filter(Boolean).join(" ") || categoryLabel(category);

  const isExistingFixedPaper = Boolean(
    editing
    && !editing.practice_rules
    && editing.question_ids.length > 0
    && mode === "fixed",
  );
  const quotaModeActive = !isExistingFixedPaper || reassembleOpen || reassembled;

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
      const q = candidateById.get(qid);
      const label = q ? (kinds[q.kind as QuestionKind] ?? q.kind) : "其他题目";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [selectedQuestionIds, candidateById]);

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

  const allGoalRows = useMemo(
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
        const gap = Math.max(0, need - pt.ready_total);
        const localByKindShortage = Object.entries(goal.by_kind).some(([k, cnt]) => {
          if (!cnt || cnt <= 0) return false;
          return (pt.ready_by_slot[k] ?? 0) < cnt;
        });
        return { pt, enabled, goal, base, buffer, need, gap, localByKindShortage };
      }),
    [points, selectedKpSet, goalsMap],
  );

  const filteredGoalRows = useMemo(() => {
    const term = kpSearch.trim().toLowerCase();
    if (!term) return allGoalRows;
    return allGoalRows.filter((r) => `${r.pt.title} ${r.pt.section}`.toLowerCase().includes(term));
  }, [allGoalRows, kpSearch]);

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

  const quotaRows = useMemo(() => {
    return activeSlots.map((slot) => {
      const need = Math.max(0, quotas[slot] ?? 0);
      const avail = eligibleScoped.filter((q) => slotForQuestion(q, splitCoding) === slot).length;
      const draft = inventory?.draft_by_slot[slot] ?? 0;
      const gap = Math.max(0, need - avail);
      return { slot, label: SLOT_LABELS[slot] ?? slot, need, avail, draft, gap };
    });
  }, [activeSlots, quotas, eligibleScoped, splitCoding, inventory]);

  const totalTargetCount =
    mode === "goals"
      ? allGoalRows.reduce((s, r) => (r.enabled ? s + r.goal.total : s), 0)
      : quotaRows.reduce((s, r) => s + r.need, 0);

  const totalGap =
    mode === "goals"
      ? allGoalRows.reduce((s, r) => s + r.gap, 0)
      : quotaRows.reduce((s, r) => s + r.gap, 0);

  const draftCount = inventory?.total_draft ?? 0;
  const allChapterKpIds = useMemo(() => points.map((p) => p.id), [points]);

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

  const publishGate = useMemo<PublishGateState>(() => {
    if (loading && !inventory) {
      return { status: "blocked", reason: "正在加载本章可用题库，请稍候后再发布。" };
    }
    if (loadError || !inventory) {
      return { status: "blocked", reason: "本章题库加载失败，暂不可发布，可先保存草稿或重试。" };
    }
    if (mode === "goals") {
      const selectedRows = allGoalRows.filter((r) => r.enabled);
      if (selectedRows.length === 0) {
        return { status: "blocked", reason: "尚未勾选知识点，暂不可发布，请先选择知识点或保存草稿。" };
      }
      if (subView === "paper" && assembling) {
        return { status: "blocked", reason: "正在核验各知识点抽题可行性，请稍候…" };
      }
      if (activeGoalsPreviewError) {
        return {
          status: "blocked",
          reason: `抽题核验失败（${activeGoalsPreviewError}），暂不可发布，请重新核验或先保存草稿。`,
        };
      }
      if (subView === "paper" && !activeGoalsPreview) {
        return { status: "blocked", reason: "抽题核验尚未返回结果，请稍候或点击「重新核验」。" };
      }

      const evaluated = selectedRows.map((r) => {
        const srv = activeGoalsPreview?.goal_rows.find(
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
          meetsFull: base > 0 && avail >= base + buffer && !hasByKindShortage,
        };
      });

      const baseShort = evaluated.filter((e) => !e.meetsBase);
      if (baseShort.length > 0) {
        const first = baseShort[0];
        const detail =
          first.base <= 0
            ? `${first.title} 基础题数需大于 0`
            : first.hasByKindShortage && first.avail >= first.base
              ? `${first.title} 未满足指定题型数量要求`
              : `${first.title} 仅 ${first.avail} 题 / 需基础 ${first.base} 题`;
        const suffix = baseShort.length > 1 ? `等 ${baseShort.length} 个知识点` : "";
        return {
          status: "blocked",
          reason: `部分知识点可用题不足基础要求（如 ${detail}${suffix}），仅可保存草稿或先 AI 补题。`,
        };
      }

      if (activeGoalsPreview && !activeGoalsPreview.ok && activeGoalsPreview.feasible_goals) {
        const byId = new Map(activeGoalsPreview.feasible_goals.map((fg) => [fg.knowledge_point_id, fg]));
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
            reason: "多个知识点共用了同一批题目，不重复抽题时无法同时满足基础题数要求，可先保存草稿或 AI 补题。",
          };
        }
      }

      const bufferShort = evaluated.filter((e) => !e.meetsFull);
      if (bufferShort.length > 0 || (activeGoalsPreview && !activeGoalsPreview.ok)) {
        return {
          status: "degraded",
          reason: "所有知识点均满足基础题数，部分知识点补充池不足，将按现有题池发布。",
        };
      }

      return {
        status: "full",
        reason: "全部知识点基础题数与补充池均已满足，可直接发布。",
      };
    }

    if (selectedQuestionIds.length === 0) {
      return {
        status: "blocked",
        reason:
          eligibleAll.length === 0
            ? "当前本章暂无可用题目，暂不可发布，仅可保存草稿或先 AI 补题。"
            : "当前已选题数为 0 题，请先自动抽卷或手动选题后再发布，也可先保存草稿。",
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
        reason: `当前题单共 ${selectedQuestionIds.length} 题，可直接原样保存，也可继续调题或调序。`,
      };
    }
    if (totalTargetCount > 0 && selectedQuestionIds.length < totalTargetCount) {
      return {
        status: "degraded",
        reason: `当前已选 ${selectedQuestionIds.length} 题，少于目标配额 ${totalTargetCount} 题，将按现有题单发布。`,
      };
    }
    return {
      status: "full",
      reason: "已选题数满足目标配额，可直接发布。",
    };
  }, [
    loading,
    inventory,
    loadError,
    mode,
    allGoalRows,
    subView,
    assembling,
    activeGoalsPreviewError,
    activeGoalsPreview,
    goalsList,
    selectedQuestionIds.length,
    eligibleAll.length,
    category,
    quotaModeActive,
    totalTargetCount,
  ]);

  function toggleGoalKp(kpId: number, checked: boolean) {
    setSelectedKpIds((prev) => {
      if (checked) return prev.includes(kpId) || prev.length >= MAX_KP_SELECTION ? prev : [...prev, kpId];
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

  function selectAllKps() {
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

  function applyGoalPreset(base: number, reserve: number) {
    setBatchBaseCount(String(base));
    setBatchReserve(String(reserve));
    setGoalsMap((prev) => {
      const next = { ...prev };
      for (const pid of selectedKpIds) {
        const cur = next[pid] ?? { knowledge_point_id: pid, total: base, reserve, by_kind: {} };
        next[pid] = { ...cur, total: base, reserve };
      }
      return next;
    });
  }

  function applyBatchGoals() {
    const base = Math.max(1, Math.min(20, Math.floor(Number(batchBaseCount) || DEFAULT_GOAL_BASE)));
    const resRaw = batchReserve.trim() === "" ? 0 : Number(batchReserve);
    const res = Math.max(0, Math.min(20, Math.floor(Number.isFinite(resRaw) ? resRaw : DEFAULT_GOAL_RESERVE)));
    setBatchBaseCount(String(base));
    setBatchReserve(String(res));
    setGoalsMap((prev) => {
      const next = { ...prev };
      for (const pid of selectedKpIds) {
        const cur = next[pid] ?? { knowledge_point_id: pid, total: base, reserve: res, by_kind: {} };
        next[pid] = { ...cur, total: base, reserve: res };
      }
      return next;
    });
  }

  const runGoalsPreview = useCallback(async () => {
    if (goalsList.length === 0) {
      setError("请至少勾选一个知识点。");
      return;
    }
    const sig = goalsSig;
    setAssembling(true);
    setError("");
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
      const msg = errorMessage(e);
      setGoalsPreviewState({ sig, data: null, error: msg });
      setError(msg);
    } finally {
      setAssembling(false);
    }
  }, [courseId, chapterId, category, selectedKpIds, goalsList, goalsSig]);

  useEffect(() => {
    if (subView !== "paper" || mode !== "goals" || goalsList.length === 0) return;
    if (loading || !inventory || assembling) return;
    if (goalsPreviewState && goalsPreviewState.sig === goalsSig) return;
    void runGoalsPreview();
  }, [subView, mode, goalsList.length, loading, inventory, assembling, goalsPreviewState, goalsSig, runGoalsPreview]);

  async function handleAutoAssemble(reroll = false) {
    if (selectedKpIds.length === 0 && !includeUntagged && points.length > 0) {
      setError("请至少勾选一个知识点，或勾选包含未关联知识点的题目。");
      return;
    }
    const activeQuotas: Record<string, number> = {};
    for (const slot of activeSlots) {
      const val = Math.max(0, Math.floor(quotas[slot] ?? 0));
      if (val > 0) activeQuotas[slot] = val;
    }
    if (Object.keys(activeQuotas).length === 0) {
      setError("请至少设置一种题型的目标抽取题数。");
      return;
    }
    setReassembled(true);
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
        quotas: activeQuotas,
        ...(category === "assessment" ? { assessment_only: assessmentOnly } : {}),
        ...(reroll && selectedQuestionIds.length > 0
          ? { exclude_question_ids: selectedQuestionIds.slice(0, 500) }
          : {}),
      });
      setSelectedQuestionIds(res.questions.map((q) => q.id));
      setSwapIndex(null);
      setSelPage(1);
      setSubView("paper");
      if (!res.ok && res.total_shortage > 0) {
        toast.add({
          title: `已按现有可用题抽入 ${res.questions.length} 题（还缺 ${res.total_shortage} 道，可补题或手动增补）`,
          type: "info",
        });
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setAssembling(false);
    }
  }

  async function openInlineSwap(idx: number) {
    if (swapIndex === idx) {
      setSwapIndex(null);
      return;
    }
    const qid = selectedQuestionIds[idx];
    const q = candidateById.get(qid);
    if (!q) return;
    setSwapIndex(idx);
    setSwapCandidates([]);
    setSwapError("");
    setSwapLoading(true);
    try {
      const slot = slotForQuestion(q, splitCoding);
      const res = await courseStudioApi.listActivityReplacementCandidates(courseId, {
        chapter_id: chapterId,
        category,
        slot,
        knowledge_point_ids: selectedKpIds.slice(0, MAX_KP_SELECTION),
        include_untagged: includeUntagged || points.length === 0,
        difficulty,
        exclude_question_ids: selectedQuestionIds.slice(0, 500),
        prefer_knowledge_point_ids: q.knowledge_point_ids,
        ...(category === "assessment" ? { assessment_only: assessmentOnly } : {}),
      });
      setSwapCandidates(res.candidates.slice(0, 8));
    } catch (e) {
      setSwapError(errorMessage(e));
    } finally {
      setSwapLoading(false);
    }
  }

  function applyInlineSwap(idx: number, candidateId: string) {
    setSelectedQuestionIds((prev) => {
      const copy = [...prev];
      copy[idx] = candidateId;
      return copy;
    });
    setSwapIndex(null);
    toast.add({ title: "已替换为候选题目", type: "success" });
  }

  function moveSelectedQuestion(idx: number, dir: -1 | 1) {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= selectedQuestionIds.length) return;
    setSelectedQuestionIds((prev) => {
      const copy = [...prev];
      [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
      return copy;
    });
    setSwapIndex(null);
  }

  function toggleQuestionInPaper(qid: string) {
    setSelectedQuestionIds((prev) =>
      prev.includes(qid) ? prev.filter((id) => id !== qid) : [...prev, qid],
    );
  }

  async function handleSave(targetPublished: boolean, clearExistingRecords = false) {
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

    const confirmToken = clearExistingRecords ? clearPrompt?.clear_records_token : undefined;
    if (clearExistingRecords && (!editing || !confirmToken)) return;

    setSaving(true);
    setError("");
    try {
      const kind = category === "assessment" ? "assessment" : "practice";
      const practiceKind = category === "programming_practice" ? "programming" : "objective";
      const isGoalPractice = kind === "practice" && practiceKind === "objective" && mode === "goals";

      const runtimeGoals: PracticeGoal[] = isGoalPractice
        ? goalsList.map(({ knowledge_point_id, total, by_kind }) => ({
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
        ...(!isGoalPractice &&
          (!editing
            || editing.practice_rules
            || selectedQuestionIds.length !== editing.question_ids.length
            || selectedQuestionIds.some((qid, i) => qid !== editing.question_ids[i]))
          ? { question_ids: selectedQuestionIds }
          : {}),
        knowledge_point_ids: isGoalPractice
          ? runtimeGoals.map((g) => g.knowledge_point_id)
          : selectedKpIds.slice(0, MAX_KP_SELECTION),
        ...(isGoalPractice ? { practice_rules: { goals: runtimeGoals } } : {}),
        ...(kind === "practice" && !isGoalPractice ? { practice_rules: null } : {}),
        ...(editing && clearExistingRecords && confirmToken
          ? { clear_existing_records: true, clear_records_token: confirmToken }
          : {}),
      };

      if (editing) {
        const res = await api.put<{ amendment_summary?: AssessmentAmendmentSummary | null } | null>(
          scoped(`/teacher/activities/${encodeURIComponent(editing.id)}`, courseId),
          body,
        );
        const notice = formatAmendmentSummary(res?.amendment_summary);
        toast.add({
          title:
            notice
            ?? (clearExistingRecords && clearPrompt?.classrooms.length
              ? "已清除原有记录并保存活动"
              : targetPublished && publishGate.status === "degraded"
                ? "已按现有题池保存并发布"
                : "活动修改已保存"),
          type: "success",
        });
      } else {
        await api.post(scoped("/teacher/activities", courseId), {
          id: newId("activity"),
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
      setClearPrompt(null);
      onSaved();
      onClose();
    } catch (e) {
      const prompt = parseClearPrompt(e);
      if (editing && prompt) {
        setPendingClearPublished(targetPublished);
        setClearPrompt(prompt);
      } else {
        setClearPrompt(null);
        setError(errorMessage(e));
      }
    } finally {
      setSaving(false);
    }
  }

  const poolFiltered = useMemo(() => {
    const term = poolSearch.trim().toLowerCase();
    return eligibleAll.filter((q) => {
      if (poolKind !== "all" && q.kind !== poolKind) return false;
      if (!term) return true;
      return `${q.title} ${q.prompt_preview ?? ""}`.toLowerCase().includes(term);
    });
  }, [eligibleAll, poolKind, poolSearch]);

  const selTotalPages = Math.max(1, Math.ceil(selectedQuestionIds.length / selPageSize));
  const safeSelPage = Math.min(selPage, selTotalPages);
  const selStart = (safeSelPage - 1) * selPageSize;
  const selSlice = selectedQuestionIds.slice(selStart, selStart + selPageSize);

  const poolTotalPages = Math.max(1, Math.ceil(poolFiltered.length / poolPageSize));
  const safePoolPage = Math.min(poolPage, poolTotalPages);
  const poolStart = (safePoolPage - 1) * poolPageSize;
  const poolSlice = poolFiltered.slice(poolStart, poolStart + poolPageSize);

  const clearImpactItems = clearPrompt ? buildClearImpactItems(clearPrompt) : [];

  const batchPoints: BatchAiFillPointItem[] = useMemo(
    () =>
      allGoalRows.map((r) => ({
        id: r.pt.id,
        title: r.pt.title,
        available: r.pt.ready_total,
        gap: r.gap,
        selected: r.enabled,
      })),
    [allGoalRows],
  );

  const batchSlots: BatchAiFillSlotItem[] = useMemo(
    () =>
      quotaRows.map((r) => ({
        slot: r.slot,
        label: r.label,
        available: r.avail,
        gap: r.gap,
      })),
    [quotaRows],
  );

  const fillPanelNode = fillOpen && !isChapterFillRunning ? (
    <BatchAiFillPanel
      courseId={courseId}
      chapterId={chapterId}
      category={category}
      mode={mode}
      defaultDifficulty={difficulty}
      points={batchPoints}
      slots={batchSlots}
      selectedKpIds={selectedKpIds}
      onClose={() => setFillOpen(false)}
      onJobSubmitted={handleFillSubmitted}
      onOpenFullAiDialog={() => setFullAiOpen(true)}
    />
  ) : null;

  const gateBlocked = published && publishGate.status === "blocked";
  const gateDegraded = published && publishGate.status === "degraded";
  const includeGateInInventory = !isExistingFixedPaper && (gateBlocked || gateDegraded);
  const hasInlineGateBanner =
    (subView === "config" && !isExistingFixedPaper)
    || (subView === "paper" && mode === "goals");

  const fillRunningBannerNode = (
    <Alert variant="info">
      <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1 text-xs leading-relaxed">
          <div className="font-medium">
            AI 正在后台批量补题中（{runningCount} 个任务进行中
            {draftCount > 0 ? `，已生成 ${draftCount} 道草稿` : ""}）…
          </div>
          <div className="text-muted-foreground">
            全部生成完成后将自动刷新并统一开放审校。现在可先保存草稿稍后再回来看，或在顶部「待处理」查看进度。
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="bg-background"
            disabled
          >
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            补题进行中…
          </Button>
          <Button
            type="button"
            size="xs"
            variant="default"
            disabled={saving}
            onClick={() => void handleSave(false)}
          >
            <Save aria-hidden="true" />
            保存草稿
          </Button>
        </div>
      </div>
    </Alert>
  );

  const inventoryGapBannerNode = isChapterFillRunning ? (
    fillRunningBannerNode
  ) : (
    <Alert
      variant={
        includeGateInInventory && gateBlocked
          ? "destructive"
          : (includeGateInInventory && gateDegraded) || totalGap > 0 || eligibleAll.length === 0
            ? "warning"
            : "info"
      }
    >
      {(includeGateInInventory && (gateBlocked || gateDegraded)) || totalGap > 0 || eligibleAll.length === 0 ? (
        <AlertTriangle aria-hidden="true" />
      ) : (
        <Info aria-hidden="true" />
      )}
      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1 text-xs leading-relaxed">
          <div>
            本章可用题 <strong>{eligibleAll.length}</strong> 道
            {avoidedCount > 0 ? (
              <>
                {" "}
                · 已自动避开 <strong>{avoidedCount}</strong> 道（{avoidedReasonSummary}）
              </>
            ) : null}
            {draftCount > 0 ? (
              <>
                {" "}
                · 另有 <strong>{draftCount}</strong> 道待审草稿
              </>
            ) : null}
            {totalGap > 0 ? (
              <>
                {" "}
                · <strong className="text-destructive">按当前配额还缺 {totalGap} 道题</strong>
              </>
            ) : null}
          </div>
          {includeGateInInventory ? (
            <div className={gateBlocked ? "text-destructive" : "text-muted-foreground"}>
              {publishGate.reason}
            </div>
          ) : eligibleAll.length === 0 ? (
            <div className="text-muted-foreground">
              当前章节还没有可用题，可直接点右侧「AI 批量补题」成批生成并在此审校。
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {draftCount > 0 && (
            <Button type="button" size="xs" variant="default" onClick={() => setSubView("review")}>
              <ClipboardCheck aria-hidden="true" />
              审校草稿 ({draftCount})
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="bg-background"
            onClick={() => setFillOpen((v) => !v)}
          >
            <Sparkles aria-hidden="true" />
            AI 批量补题
          </Button>
        </div>
      </div>
    </Alert>
  );

  const fixedQuotaSectionNode = (
    <section className={cn("space-y-4", !isExistingFixedPaper && "border-t pt-4")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">命题范围与难度</h3>
        <div className="flex flex-wrap items-center gap-2.5">
          <SelectField
            aria-label="命题难度筛选"
            className="h-7 w-28 text-xs"
            value={difficulty}
            onValueChange={(v) => setDifficulty(v as ActivityDifficultyFilter)}
          >
            <option value="all">全部难度</option>
            <option value="易">难度：易</option>
            <option value="中">难度：中</option>
            <option value="难">难度：难</option>
          </SelectField>
          {category === "assessment" && (
            <label
              className="flex cursor-pointer items-center gap-1.5 text-xs"
              title="默认开启：仅从标记为「测验专用」的题目中抽卷；取消勾选后也可混用本章未用于练习/随堂的通用题"
            >
              <Checkbox
                checked={assessmentOnly}
                onCheckedChange={(c: boolean) => {
                  assessmentOnlyTouchedRef.current = true;
                  setAssessmentOnly(c);
                }}
              />
              <span>仅用测验专用题</span>
            </label>
          )}
          {(category === "assessment" || category === "programming_practice") && (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs">
              <Checkbox
                checked={splitCoding}
                onCheckedChange={(c: boolean) => setSplitCoding(c)}
              />
              <span>细分编程子类（填空/改错/设计）</span>
            </label>
          )}
        </div>
      </div>

      {points.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              覆盖知识点（已选 {selectedKpIds.length} / {points.length}）
            </span>
            <div className="flex items-center gap-1.5">
              {points.length > 6 && (
                <div className="relative w-40">
                  <Search
                    className="pointer-events-none absolute left-2 top-1.5 size-3 text-muted-foreground"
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
              <Button type="button" size="xs" variant="ghost" onClick={selectAllKps}>
                <CheckSquare aria-hidden="true" />
                全选
              </Button>
              <Button type="button" size="xs" variant="ghost" onClick={() => setSelectedKpIds([])}>
                <Square aria-hidden="true" />
                清空
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 py-0.5">
            {filteredGoalRows.map(({ pt }) => {
              const checked = selectedKpSet.has(pt.id);
              return (
                <label
                  key={pt.id}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-colors",
                    checked
                      ? "border-primary bg-primary/10 font-medium text-primary"
                      : "border-border bg-background hover:bg-muted/50",
                  )}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(c: boolean) => toggleGoalKp(pt.id, c)}
                  />
                  <span>{pt.title}</span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    ({pt.ready_total})
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {(inventory?.untagged_ready ?? 0) > 0 && (
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={includeUntagged}
            onCheckedChange={(c: boolean) => setIncludeUntagged(c)}
          />
          <span>
            包含未关联知识点的本章题目（可用 {inventory?.untagged_ready ?? 0} 题）
          </span>
        </label>
      )}

      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground tabular-nums">
          各题型目标题数（合计目标 {totalTargetCount} 题 · 缺口 {totalGap} 题）
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {quotaRows.map((r) => {
            const cap = category === "assessment" ? 100 : 500;
            return (
              <div
                key={r.slot}
                className={cn(
                  "space-y-1.5 rounded-md border bg-background p-2.5 text-xs",
                  r.gap > 0 && "border-destructive/40 bg-destructive/[0.02]",
                )}
              >
                <div className="flex items-center justify-between gap-1">
                  <strong className="font-medium text-foreground">{r.label}</strong>
                  {r.gap > 0 ? (
                    <Badge variant="destructive" className="h-4.5 px-1.5 text-[10px] tabular-nums">
                      缺 {r.gap}
                    </Badge>
                  ) : r.need > 0 ? (
                    <Badge variant="success" className="h-4.5 px-1.5 text-[10px]">
                      充足
                    </Badge>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">不抽</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    max={cap}
                    aria-label={`${r.label}目标题数`}
                    className="h-7 w-16 px-1.5 text-center text-xs tabular-nums"
                    value={r.need}
                    onChange={(e) => {
                      setQuotas((prev) => ({
                        ...prev,
                        [r.slot]: Math.max(0, Math.min(cap, Math.floor(Number(e.target.value) || 0))),
                      }));
                    }}
                  />
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    可用 {r.avail}
                    {r.draft > 0 ? ` +${r.draft}审` : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-xs text-muted-foreground">
          {totalGap > 0
            ? "题库不足时可先点上方「AI 批量补题」，或先按现有可用题抽卷。"
            : "现有题库满足目标题数，点击即可按题型与知识点均衡抽卷。"}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" onClick={() => setSubView("paper")}>
            <ListChecks aria-hidden="true" />
            手动选题 ({selectedQuestionIds.length})
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={assembling}
            onClick={() => void handleAutoAssemble(false)}
          >
            {assembling ? (
              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Wand2 aria-hidden="true" />
            )}
            {totalGap > 0 ? "按现有可用题抽卷" : "按配额自动抽卷并预览"}
          </Button>
        </div>
      </div>
    </section>
  );

  return (
    <>
      <DialogHeader className="shrink-0 pr-8">
        <DialogTitle className="flex flex-wrap items-center gap-2">
          <span>
            {editing ? "编辑学习活动" : "新建学习活动"} · {chapterTitle || `第 ${chapterId} 章`}
          </span>
          <Badge variant="secondary">{categoryLabel(category)}</Badge>
          {isChapterFillRunning && (
            <Badge variant="info" className="gap-1">
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              {runningCount} 个 AI 补题任务运行中
            </Badge>
          )}
        </DialogTitle>
        <DialogDescription>
          {isExistingFixedPaper
            ? "可直接修改名称、发布状态或微调当前题单；如需按新题量重抽整卷，可展开「重新按配额组卷」。"
            : mode === "goals"
              ? "按「1. 规则与配额」「2. 抽题核验」「3. 审校本章草稿」三步完成活动配置；审校通过的题目立即进入本章可用题池。"
              : "按「1. 规则与配额」「2. 题单预览与换题」「3. 审校本章草稿」三步完成活动配置；审校通过的题目立即进入本章可用题池。"}
        </DialogDescription>
      </DialogHeader>

      {/* 3-step capsule switcher */}
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b pb-2.5">
        <Button
          type="button"
          size="sm"
          variant={subView === "config" ? "default" : "ghost"}
          className="h-8 rounded-md"
          onClick={() => setSubView("config")}
        >
          <SlidersHorizontal aria-hidden="true" />
          {isExistingFixedPaper ? "1. 基础设置与现有题单" : "1. 规则与配额"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={subView === "paper" ? "default" : "ghost"}
          className="h-8 rounded-md"
          onClick={() => setSubView("paper")}
        >
          <ListChecks aria-hidden="true" />
          {mode === "goals"
            ? `2. 抽题核验 (${goalsList.length} 知识点)`
            : `2. 题单预览与换题 (${selectedQuestionIds.length} 题)`}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={subView === "review" ? "default" : "ghost"}
          className="h-8 rounded-md"
          disabled={isChapterFillRunning}
          title={isChapterFillRunning ? "补题任务进行中，待全部完成后统一审校" : undefined}
          onClick={() => setSubView("review")}
        >
          <ClipboardCheck aria-hidden="true" />
          3. 审校本章草稿
          <Badge
            variant={!isChapterFillRunning && draftCount > 0 ? "warning" : "secondary"}
            className="h-4.5 px-1.5 text-[10px] tabular-nums"
          >
            {draftCount}
          </Badge>
        </Button>
      </div>

      <div
        data-slot="wizard-scroll-body"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1"
      >
        <ErrorNotice message={error || loadError} />

        {category === "assessment" && editing && (
          <Alert variant="info">
            <Info aria-hidden="true" />
            <AlertDescription>
              <strong>测验安全编辑保护：</strong>保存后仅对新增或实质修改的题目局部重发并开放补答，未变题的原答案与成绩完整保留。
            </AlertDescription>
          </Alert>
        )}

        {category === "objective_practice" && editing && mode !== origMode && (
          <Alert variant="warning">
            <AlertTriangle aria-hidden="true" />
            <AlertDescription>
              <strong>切换出题方式提示：</strong>如本活动已有正式学生记录，保存切换「知识点智能练习 ↔ 固定题单」时将弹出清零确认（已归档班历史不可清零）。
            </AlertDescription>
          </Alert>
        )}

        {loading && !inventory ? (
          <DialogSkeleton rows={4} />
        ) : subView === "review" ? (
          isChapterFillRunning ? (
            fillRunningBannerNode
          ) : (
            <ActivityDraftReviewPanel
              embedded
              courseId={courseId}
              chapterId={chapterId}
              category={category}
              difficulty="all"
              knowledgePointIds={allChapterKpIds}
              includeUntagged
              reloadSignal={refreshTick}
              onApproved={() => setRefreshTick((n) => n + 1)}
              onOpenCoursewarePage={onOpenCoursewarePage}
              toolbarExtra={
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setFillOpen((v) => !v)}
                >
                  <Sparkles aria-hidden="true" />
                  继续 AI 批量补题
                </Button>
              }
              belowToolbar={fillPanelNode}
            />
          )
        ) : subView === "config" ? (
          <div className="space-y-3.5">
            {/* Basic info row */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="field !mb-0">
                <Label htmlFor="aw-title">活动名称</Label>
                <Input
                  id="aw-title"
                  maxLength={200}
                  value={effectiveTitle}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setTitleEdited(true);
                  }}
                />
              </div>
              <div className="field !mb-0">
                <Label>活动定位与发布</Label>
                <div className="flex flex-wrap items-center gap-4 pt-1.5 text-sm">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={published}
                      onCheckedChange={(c: boolean) => setPublished(c)}
                    />
                    <span>立即发布</span>
                  </label>
                  {category !== "assessment" ? (
                    <label className="flex cursor-pointer items-center gap-2">
                      <Checkbox
                        checked={required}
                        onCheckedChange={(c: boolean) => setRequired(c)}
                      />
                      <span>必做任务（计入星级门槛）</span>
                    </label>
                  ) : (
                    <Badge variant="info">章末测验 · 必做</Badge>
                  )}
                </div>
              </div>
            </div>

            {/* Objective practice mode toggle */}
            {category === "objective_practice" && (
              <div className="space-y-1.5">
                <Label>客观题练习模式</Label>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    aria-pressed={mode === "goals"}
                    onClick={() => {
                      setMode("goals");
                      setGoalsPreviewState(null);
                    }}
                    className={cn(
                      "rounded-lg border p-3 text-left transition-colors",
                      mode === "goals"
                        ? "border-primary bg-primary/[0.05] shadow-2xs"
                        : "border-border bg-background hover:bg-muted/40",
                    )}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Target className="size-4 text-primary" aria-hidden="true" />
                      知识点智能练习（推荐）
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      按知识点随机抽题不重复 + 答错同页巩固 + 未见新题补星
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === "fixed"}
                    onClick={() => setMode("fixed")}
                    className={cn(
                      "rounded-lg border p-3 text-left transition-colors",
                      mode === "fixed"
                        ? "border-primary bg-primary/[0.05] shadow-2xs"
                        : "border-border bg-background hover:bg-muted/40",
                    )}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <ListChecks className="size-4 text-primary" aria-hidden="true" />
                      固定题单练习
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      按题型配额自动组卷或手动指定题目与顺序，支持整轮重刷
                    </p>
                  </button>
                </div>
              </div>
            )}

            {isExistingFixedPaper ? (
              <div className="space-y-3.5">
                <Alert
                  variant={
                    selectedQuestionIds.length === 0
                      ? "warning"
                      : category === "assessment" && selectedQuestionIds.length > 100
                        ? "destructive"
                        : "success"
                  }
                >
                  {selectedQuestionIds.length === 0 || (category === "assessment" && selectedQuestionIds.length > 100) ? (
                    <AlertTriangle aria-hidden="true" />
                  ) : (
                    <Check aria-hidden="true" />
                  )}
                  <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5 text-xs leading-relaxed">
                      <div>
                        {selectedQuestionIds.length === 0 ? (
                          <>
                            当前题单已清空（<strong>0 题</strong>），发布前请至少选入 1 道题目，可进入「题单预览与换题」手动选题或展开下方「重新按配额组卷」。
                          </>
                        ) : category === "assessment" && selectedQuestionIds.length > 100 ? (
                          <>
                            当前题单共 <strong>{selectedQuestionIds.length}</strong> 题，超出章末测验 100 题上限，请先减少题目后再发布。
                          </>
                        ) : (
                          <>
                            当前题单共 <strong>{selectedQuestionIds.length}</strong> 题，可直接原样保存
                            {published ? "并发布" : ""}，或进入「题单预览与换题」调题、调序。
                          </>
                        )}
                      </div>
                      <div className="text-muted-foreground">
                        本章题库可用 {eligibleAll.length} 题
                        {draftCount > 0 ? ` · 待审草稿 ${draftCount} 题` : ""}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button type="button" size="xs" variant="outline" onClick={() => setSubView("paper")}>
                        <ListChecks aria-hidden="true" />
                        编辑题单 / 换题调序 ({selectedQuestionIds.length})
                      </Button>
                      {!isChapterFillRunning && draftCount > 0 && (
                        <Button type="button" size="xs" variant="ghost" onClick={() => setSubView("review")}>
                          <ClipboardCheck aria-hidden="true" />
                          审校草稿 ({draftCount})
                        </Button>
                      )}
                    </div>
                  </div>
                </Alert>

                {selectedQuestionIds.length > 0 && (
                  <section className="space-y-2 rounded-lg border bg-background p-3.5" aria-label="现有题单概览">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-semibold text-foreground">
                          现有题单 ({selectedQuestionIds.length} 题)
                        </h3>
                        {selectedKindSummary.map(([label, count]) => (
                          <Badge key={label} variant="secondary" className="h-5 px-1.5 text-[11px] tabular-nums">
                            {label} {count}
                          </Badge>
                        ))}
                      </div>
                      <Button type="button" size="xs" variant="ghost" onClick={() => setSubView("paper")}>
                        <ArrowLeftRight aria-hidden="true" />
                        换题与调序
                      </Button>
                    </div>
                    <ol className="divide-y text-xs">
                      {selectedQuestionIds.slice(0, 5).map((qid, idx) => {
                        const q = candidateById.get(qid);
                        const kindLabel = q ? (kinds[q.kind as QuestionKind] ?? q.kind) : "题目";
                        return (
                          <li key={`${qid}-${idx}`} className="flex items-center gap-2 py-1.5">
                            <span className="w-5 shrink-0 font-semibold tabular-nums text-muted-foreground">
                              {idx + 1}.
                            </span>
                            <Badge variant="secondary" className="h-4.5 shrink-0 px-1.5 text-[10px]">
                              {kindLabel}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                              {q?.title ?? qid}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                    {selectedQuestionIds.length > 5 && (
                      <div className="pt-1 text-xs text-muted-foreground">
                        另有 {selectedQuestionIds.length - 5} 题未展开，可点击「换题与调序」查看全部题单。
                      </div>
                    )}
                  </section>
                )}

                <section
                  className="space-y-3 rounded-lg border border-dashed bg-muted/15 p-3.5"
                  aria-label="重新按配额组卷"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <h3 className="text-sm font-semibold text-foreground">重新按配额组卷</h3>
                      <p className="text-xs text-muted-foreground">
                        如需按新的目标题量重抽整卷、查看题库缺口或 AI 批量补题，可展开此处配置。
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant={reassembleOpen ? "secondary" : "outline"}
                      aria-expanded={reassembleOpen}
                      onClick={() => {
                        const next = !reassembleOpen;
                        if (next) shouldScrollReassembleRef.current = true;
                        else setFillOpen(false);
                        setReassembleOpen(next);
                      }}
                    >
                      <SlidersHorizontal aria-hidden="true" />
                      {reassembleOpen ? "收起重新组卷" : "重新按配额组卷"}
                    </Button>
                  </div>
                  {reassembleOpen && (
                    <div ref={reassemblePanelRef} className="space-y-3.5 border-t pt-3.5">
                      {inventoryGapBannerNode}
                      {fillPanelNode}
                      {fixedQuotaSectionNode}
                    </div>
                  )}
                </section>
              </div>
            ) : (
              <>
                {inventoryGapBannerNode}
                {fillPanelNode}
                {mode === "goals" ? (
              <section className="space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-medium">批量设配额：</span>
                    {GOAL_POOL_PRESETS.map((preset) => {
                      const active =
                        Number(batchBaseCount) === preset.base
                        && Number(batchReserve) === preset.reserve
                        && selectedKpIds.length > 0
                        && selectedKpIds.every((pid) => {
                          const g = goalsMap[pid];
                          return g
                            ? g.total === preset.base && (g.reserve ?? DEFAULT_GOAL_RESERVE) === preset.reserve
                            : preset.base === DEFAULT_GOAL_BASE && preset.reserve === DEFAULT_GOAL_RESERVE;
                        });
                      return (
                        <Button
                          key={preset.key}
                          type="button"
                          size="xs"
                          variant={active ? "secondary" : "outline"}
                          aria-pressed={active}
                          title={preset.description}
                          onClick={() => applyGoalPreset(preset.base, preset.reserve)}
                        >
                          <Layers aria-hidden="true" />
                          {preset.label}
                        </Button>
                      );
                    })}
                    <span className="text-muted-foreground">每轮</span>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      aria-label="批量每轮基础题数"
                      className="h-7 w-14 px-1.5 text-center text-xs tabular-nums"
                      value={batchBaseCount}
                      onChange={(e) => setBatchBaseCount(e.target.value)}
                    />
                    <span className="text-muted-foreground">+ 补充池</span>
                    <Input
                      type="number"
                      min={0}
                      max={20}
                      aria-label="批量补充池题数"
                      className="h-7 w-14 px-1.5 text-center text-xs tabular-nums"
                      value={batchReserve}
                      onChange={(e) => setBatchReserve(e.target.value)}
                    />
                    <Button type="button" size="xs" variant="outline" onClick={applyBatchGoals}>
                      <Check aria-hidden="true" />
                      应用到已选
                    </Button>
                    <Button type="button" size="xs" variant="ghost" onClick={selectAllKps}>
                      <CheckSquare aria-hidden="true" />
                      全选本章知识点
                    </Button>
                  </div>
                  {points.length > 6 && (
                    <div className="relative w-44">
                      <Search
                        className="pointer-events-none absolute left-2 top-1.5 size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        aria-label="筛选知识点"
                        placeholder="筛选知识点…"
                        className="h-7 pl-7 text-xs"
                        value={kpSearch}
                        onChange={(e) => setKpSearch(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                <div className="rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>启用知识点</TableHead>
                        <TableHead className="w-28">每轮基础题数</TableHead>
                        <TableHead className="w-32">巩固/补星补充池</TableHead>
                        <TableHead className="min-w-44">当前题池 / 缺口</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredGoalRows.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={4} className="py-6 text-center text-xs text-muted-foreground">
                            {points.length === 0
                              ? "本章还没有知识点，请先在「备课与章节」中抽取或新增知识点。"
                              : "没有匹配的知识点。"}
                          </TableCell>
                        </TableRow>
                      ) : (
                        filteredGoalRows.map((r) => {
                          const avoidedForKp = avoidedByKpId.get(r.pt.id) ?? [];
                          return (
                          <TableRow key={r.pt.id}>
                            <TableCell className="whitespace-normal">
                              <label className="flex cursor-pointer items-start gap-2">
                                <Checkbox
                                  className="mt-0.5"
                                  checked={r.enabled}
                                  onCheckedChange={(c: boolean) => toggleGoalKp(r.pt.id, c)}
                                />
                                <div className="min-w-0">
                                  <div className="font-medium text-foreground">{r.pt.title}</div>
                                  {r.pt.section && (
                                    <div className="text-[11px] text-muted-foreground">{r.pt.section}</div>
                                  )}
                                </div>
                              </label>
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                min={1}
                                max={20}
                                aria-label={`${r.pt.title}每轮基础题数`}
                                disabled={!r.enabled}
                                className="h-7 w-16 px-1.5 text-center text-xs tabular-nums"
                                value={r.goal.total}
                                onChange={(e) =>
                                  setGoalsMap((prev) => ({
                                    ...prev,
                                    [r.pt.id]: {
                                      ...(prev[r.pt.id] ?? r.goal),
                                      total: Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 1))),
                                    },
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                min={0}
                                max={20}
                                aria-label={`${r.pt.title}补充池`}
                                disabled={!r.enabled}
                                className="h-7 w-16 px-1.5 text-center text-xs tabular-nums"
                                value={r.goal.reserve ?? 0}
                                onChange={(e) =>
                                  setGoalsMap((prev) => ({
                                    ...prev,
                                    [r.pt.id]: {
                                      ...(prev[r.pt.id] ?? r.goal),
                                      reserve: Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0))),
                                    },
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell className="whitespace-normal text-xs tabular-nums">
                              <div className="flex flex-wrap items-center gap-1">
                                <span>可用 {r.pt.ready_total} 题</span>
                                {r.pt.draft_total > 0 && (
                                  <span className="text-muted-foreground">(+{r.pt.draft_total}草稿)</span>
                                )}
                                {r.enabled && (r.pt.ready_total < r.base || r.localByKindShortage) ? (
                                  <Badge variant="destructive" className="h-4.5 px-1.5 text-[10px]">
                                    {r.pt.ready_total < r.base
                                      ? `基础缺 ${r.base - r.pt.ready_total} 题`
                                      : "题型不足"}
                                  </Badge>
                                ) : r.enabled && r.gap > 0 ? (
                                  <Badge variant="warning" className="h-4.5 px-1.5 text-[10px]">
                                    补充池缺 {r.gap} 题
                                  </Badge>
                                ) : r.enabled ? (
                                  <Badge variant="success" className="h-4.5 px-1.5 text-[10px]">
                                    充足
                                  </Badge>
                                ) : null}
                              </div>
                              {avoidedForKp.length > 0 && (
                                <div
                                  className="mt-0.5 text-[11px] font-normal text-muted-foreground"
                                  title={avoidedForKp.map((item) => `${item.q.title}：${item.reason}`).join("\n")}
                                >
                                  另避开 {avoidedForKp.length} 题（{summarizeAvoidedReasons(avoidedForKp, category)}）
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
              </section>
                ) : (
                  fixedQuotaSectionNode
                )}
              </>
            )}
          </div>
        ) : mode === "goals" ? (
          <div className="space-y-3">
            {isChapterFillRunning ? (
              fillRunningBannerNode
            ) : (
              <Alert
                variant={
                  publishGate.status === "blocked"
                    ? "destructive"
                    : publishGate.status === "degraded"
                      ? "warning"
                      : "success"
                }
              >
                {publishGate.status === "full" ? (
                  <Check aria-hidden="true" />
                ) : (
                  <AlertTriangle aria-hidden="true" />
                )}
                <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs leading-relaxed">
                    <strong>动态抽题核验：</strong>已选 <strong>{goalsList.length}</strong> 个知识点，学生每轮作答{" "}
                    <strong>{totalTargetCount}</strong> 题，答错自动追加同知识点巩固题。
                    {" "}
                    {publishGate.status === "blocked"
                      ? publishGate.reason
                      : publishGate.status === "degraded"
                        ? `当前存在 ${activeGoalsPreview?.total_shortage ?? totalGap} 道补充池缺口，${publishGate.reason}`
                        : "全部知识点基础题数与补充池均充足，可稳定支撑多轮练习与补星。"}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button type="button" size="xs" variant="outline" disabled={assembling} onClick={() => void runGoalsPreview()}>
                      <RefreshCw className={assembling ? "animate-spin" : undefined} aria-hidden="true" />
                      重新核验
                    </Button>
                    <Button type="button" size="xs" variant="outline" onClick={() => setSubView("config")}>
                      <ArrowLeft aria-hidden="true" />
                      返回调整配额
                    </Button>
                  </div>
                </div>
              </Alert>
            )}

            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>知识点</TableHead>
                    <TableHead className="w-24">每轮题数</TableHead>
                    <TableHead className="w-24">补充池</TableHead>
                    <TableHead className="w-24">可用题</TableHead>
                    <TableHead className="w-32">状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {allGoalRows.filter((r) => r.enabled).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                        尚未勾选知识点，请返回第 1 步配置。
                      </TableCell>
                    </TableRow>
                  ) : (
                    allGoalRows
                      .filter((r) => r.enabled)
                      .map((r) => {
                        const srv = activeGoalsPreview?.goal_rows.find(
                          (g) => g.knowledge_point_id === r.pt.id,
                        );
                        const avail = srv ? srv.available_ready : r.pt.ready_total;
                        const base = srv ? srv.required_total : r.base;
                        const buffer = srv ? (srv.reserve ?? 0) : r.buffer;
                        const shortage = srv ? srv.shortage : Math.max(0, base + buffer - avail);
                        const hasByKindShortage = srv
                          ? Object.values(srv.by_kind_shortages).some((v) => v > 0)
                          : r.localByKindShortage;
                        const belowBase = avail < base || hasByKindShortage;
                        const avoidedForKp = avoidedByKpId.get(r.pt.id) ?? [];
                        return (
                          <TableRow key={r.pt.id}>
                            <TableCell className="whitespace-normal font-medium">{r.pt.title}</TableCell>
                            <TableCell className="tabular-nums">{base}</TableCell>
                            <TableCell className="tabular-nums">{buffer}</TableCell>
                            <TableCell className="whitespace-normal tabular-nums">
                              <div>{avail} 题</div>
                              {avoidedForKp.length > 0 && (
                                <div
                                  className="mt-0.5 text-[11px] font-normal text-muted-foreground"
                                  title={avoidedForKp.map((item) => `${item.q.title}：${item.reason}`).join("\n")}
                                >
                                  另避开 {avoidedForKp.length} 题
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              {belowBase ? (
                                <Badge variant="destructive" className="tabular-nums">
                                  {avail < base ? `基础缺 ${base - avail} 题` : "题型不足"}
                                </Badge>
                              ) : shortage > 0 ? (
                                <Badge variant="warning" className="tabular-nums">
                                  补充池缺 {shortage} 题
                                </Badge>
                              ) : (
                                <Badge variant="success">题池充足</Badge>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        ) : (
          /* Step 2 Fixed mode: Frameless Dual-Pane Layout */
          <div className="grid items-start gap-5 pt-1 lg:grid-cols-[1.15fr_1fr] lg:gap-0">
            {/* Left Pane: Selected Paper */}
            <section className="min-w-0 lg:border-r lg:pr-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                <h3 className="text-sm font-semibold text-foreground">
                  已选题单与顺序 ({selectedQuestionIds.length} 题)
                </h3>
                <div className="flex items-center gap-1.5">
                  {quotaModeActive ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={assembling}
                      onClick={() => void handleAutoAssemble(true)}
                    >
                      <Wand2 aria-hidden="true" />
                      重抽
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={assembling}
                      onClick={() => {
                        shouldScrollReassembleRef.current = true;
                        setReassembleOpen(true);
                        setSubView("config");
                      }}
                    >
                      <SlidersHorizontal aria-hidden="true" />
                      重新按配额组卷
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={selectedQuestionIds.length === 0}
                    onClick={() => {
                      setSelectedQuestionIds([]);
                      setSwapIndex(null);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    清空
                  </Button>
                </div>
              </div>

              {selSlice.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  还没有选入题目。可点击上方「重抽」或从右侧题库逐题加入。
                </div>
              ) : (
                <div className="divide-y">
                  {selSlice.map((qid, i) => {
                    const realIdx = selStart + i;
                    const q = candidateById.get(qid);
                    const isExp = expandedQIds.has(qid);
                    const isSwapping = swapIndex === realIdx;
                    const kindLabel = q ? kinds[q.kind as QuestionKind] ?? q.kind : "题目";
                    return (
                      <div key={`${qid}-${realIdx}`} className="py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="mr-1 font-semibold tabular-nums">{realIdx + 1}.</span>
                            <Badge variant="secondary" className="mr-1.5 h-4.5 px-1.5 text-[10px]">
                              {kindLabel}
                            </Badge>
                            {q?.kind === "python" && q.coding_type && q.coding_type in codingTypeLabels && (
                              <Badge variant="outline" className="mr-1.5 h-4.5 px-1.5 text-[10px]">
                                {codingTypeLabels[q.coding_type as CodingType]}
                              </Badge>
                            )}
                            <span className="font-medium text-foreground break-words">
                              {q?.title ?? qid}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              title={isExp ? "收起题干与答案" : "展开完整题干与答案"}
                              aria-label={`${isExp ? "收起" : "展开"}${q?.title ?? qid}`}
                              onClick={() =>
                                setExpandedQIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(qid)) next.delete(qid);
                                  else next.add(qid);
                                  return next;
                                })
                              }
                            >
                              {isExp ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant={isSwapping ? "secondary" : "outline"}
                              onClick={() => void openInlineSwap(realIdx)}
                            >
                              <ArrowLeftRight aria-hidden="true" />
                              换题
                            </Button>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`上移第 ${realIdx + 1} 题`}
                              disabled={realIdx === 0}
                              onClick={() => moveSelectedQuestion(realIdx, -1)}
                            >
                              <ArrowUp aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`下移第 ${realIdx + 1} 题`}
                              disabled={realIdx === selectedQuestionIds.length - 1}
                              onClick={() => moveSelectedQuestion(realIdx, 1)}
                            >
                              <ArrowDown aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`移除 ${q?.title ?? qid}`}
                              onClick={() => toggleQuestionInPaper(qid)}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          </div>
                        </div>

                        {isExp && (
                          <div className="mt-2 rounded-md bg-muted/30 p-2.5">
                            <DraftQuestionDetail
                              courseId={courseId}
                              questionId={qid}
                              onOpenCoursewarePage={onOpenCoursewarePage}
                            />
                          </div>
                        )}

                        {isSwapping && (
                          <div className="mt-2 space-y-1.5 rounded-md border border-primary/25 bg-primary/[0.03] p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <strong className="text-xs font-semibold">
                                选择替换候选（优先同知识点/同题型）
                              </strong>
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                onClick={() => setSwapIndex(null)}
                              >
                                <X aria-hidden="true" />
                                关闭
                              </Button>
                            </div>
                            <ErrorNotice message={swapError} />
                            {swapLoading ? (
                              <div className="flex items-center gap-1.5 py-2 text-muted-foreground">
                                <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                                正在加载候选题…
                              </div>
                            ) : swapCandidates.length === 0 ? (
                              <p className="text-muted-foreground">
                                暂无更多未入选的同类型候选题，可回第 1 步 AI 批量补题。
                              </p>
                            ) : (
                              <div className="divide-y divide-dashed">
                                {swapCandidates.map((cand) => (
                                  <div
                                    key={cand.id}
                                    className="flex items-center justify-between gap-2 py-1.5"
                                  >
                                    <div className="min-w-0 flex-1 truncate">
                                      <Badge variant="secondary" className="mr-1.5 h-4 px-1 text-[10px]">
                                        {kinds[cand.kind as QuestionKind] ?? cand.kind}
                                      </Badge>
                                      <span>{cand.title}</span>
                                    </div>
                                    <Button
                                      type="button"
                                      size="xs"
                                      onClick={() => applyInlineSwap(realIdx, cand.id)}
                                    >
                                      <Check aria-hidden="true" />
                                      替换
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <CompactPager
                page={safeSelPage}
                pageSize={selPageSize}
                total={selectedQuestionIds.length}
                onPage={setSelPage}
                onPageSize={setSelPageSize}
              />
            </section>

            {/* Right Pane: Chapter Candidate Pool */}
            <section className="min-w-0 border-t pt-4 lg:border-t-0 lg:pt-0 lg:pl-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
                <h3 className="text-sm font-semibold text-foreground">
                  本章可选题库 ({poolFiltered.length})
                </h3>
                <div className="flex flex-1 items-center justify-end gap-1.5">
                  <div className="relative w-32">
                    <Search
                      className="pointer-events-none absolute left-2 top-1.5 size-3 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      aria-label="搜索可选题库"
                      placeholder="搜题名/题干…"
                      className="h-6.5 bg-background pl-6.5 text-xs"
                      value={poolSearch}
                      onChange={(e) => {
                        setPoolSearch(e.target.value);
                        setPoolPage(1);
                      }}
                    />
                  </div>
                  <SelectField
                    aria-label="按题型筛选可选题库"
                    className="h-6.5 w-24 bg-background text-xs"
                    value={poolKind}
                    onValueChange={(v) => {
                      setPoolKind(v);
                      setPoolPage(1);
                    }}
                  >
                    <option value="all">全题型</option>
                    {(Object.entries(kinds) as [QuestionKind, string][]).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </SelectField>
                </div>
              </div>

              {poolSlice.length === 0 ? (
                <div className="py-6">
                  <Empty title="暂无匹配的可用题目" />
                </div>
              ) : (
                <div className="divide-y">
                  {poolSlice.map((q) => {
                    const picked = selectedQuestionIds.includes(q.id);
                    return (
                      <div
                        key={q.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                              {kinds[q.kind as QuestionKind] ?? q.kind}
                            </Badge>
                            {q.difficulty && (
                              <Badge variant="outline" className="h-4.5 px-1 text-[10px]">
                                {q.difficulty}
                              </Badge>
                            )}
                            <strong className="truncate font-medium text-foreground">{q.title}</strong>
                          </div>
                          {q.prompt_preview && q.prompt_preview !== q.title && (
                            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {q.prompt_preview}
                            </p>
                          )}
                          <QuestionUsageBadges source={q} compact className="mt-0.5" />
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          variant={picked ? "outline" : "default"}
                          className="shrink-0"
                          onClick={() => toggleQuestionInPaper(q.id)}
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
            </section>
          </div>
        )}
      </div>

      <DialogFooter className="shrink-0 flex-col items-stretch gap-2.5 sm:flex-col sm:justify-normal">
        {!isChapterFillRunning && !hasInlineGateBanner && published && publishGate.status === "blocked" && (
          <Alert variant="destructive" className="py-2 text-xs">
            <AlertTriangle aria-hidden="true" />
            <AlertDescription className="text-xs text-destructive">
              {publishGate.reason}
            </AlertDescription>
          </Alert>
        )}
        {!isChapterFillRunning && !hasInlineGateBanner && published && publishGate.status === "degraded" && (
          <Alert variant="warning" className="py-2 text-xs">
            <AlertTriangle aria-hidden="true" />
            <AlertDescription className="text-xs text-amber-900 dark:text-amber-200">
              {publishGate.reason}
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {!published
              ? "将保存为草稿，不会立即向学生开放"
              : publishGate.status === "full"
                ? !quotaModeActive
                  ? `当前 ${selectedQuestionIds.length} 题可直接原样保存，或前往「题单预览与换题」调题、调序`
                  : "全部要求已满足，保存后即时同步至本章活动列表"
                : publishGate.status === "degraded"
                  ? "可按现有题池发布，或保存草稿后续补题"
                  : "暂不满足发布条件，请先保存草稿或补齐题目"}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              取消
            </Button>
            {published && (
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => void handleSave(false)}
              >
                <Save aria-hidden="true" />
                保存草稿
              </Button>
            )}
            <Button
              ref={saveBtnRef}
              type="button"
              disabled={saving || (published && publishGate.status === "blocked")}
              onClick={() => void handleSave(published)}
            >
              {saving ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : !published ? (
                <Save aria-hidden="true" />
              ) : (
                <Check aria-hidden="true" />
              )}
              {saving
                ? "保存中…"
                : !published
                  ? "保存草稿"
                  : publishGate.status === "degraded"
                    ? editing
                      ? "按现有题池保存并发布"
                      : "按现有题池发布"
                    : editing
                      ? "保存并发布"
                      : "创建并发布"}
            </Button>
          </div>
        </div>
      </DialogFooter>

      {/* Nested confirm-clear-records dialog when switching mode with existing records */}
      <Dialog
        open={Boolean(clearPrompt)}
        onOpenChangeComplete={(shown) => {
          if (!shown) saveBtnRef.current?.focus();
        }}
        onOpenChange={(next) => {
          if (!next && !saving) setClearPrompt(null);
        }}
      >
        <DialogContent className="sm:max-w-md" showCloseButton={!saving} forceRenderBackdrop finalFocus={false}>
          <DialogHeader>
            <div className="flex items-start gap-3 pr-6">
              <span
                aria-hidden="true"
                className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 text-destructive"
              >
                <AlertTriangle className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 space-y-1.5">
                <DialogTitle>清除已有记录并保存修改？</DialogTitle>
                {clearPrompt && <DialogDescription>{clearPrompt.message}</DialogDescription>}
              </div>
            </div>
          </DialogHeader>
          {clearPrompt && (
            <div className="space-y-3 text-sm">
              {clearPrompt.stale && (
                <Alert variant="warning">
                  <AlertTriangle aria-hidden="true" />
                  <AlertDescription>影响范围已更新，请重新核对。</AlertDescription>
                </Alert>
              )}
              <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
                <div>
                  <div className="text-xs text-muted-foreground">受影响的在教班级</div>
                  <div className="font-medium">
                    {clearPrompt.classrooms.map((r) => r.name).join("、") || "无"}
                  </div>
                </div>
                {clearImpactItems.length > 0 && (
                  <div className="border-t pt-2">
                    <div className="mb-1 text-xs text-muted-foreground">将清除的学生记录</div>
                    <ul className="flex flex-wrap gap-1.5">
                      {clearImpactItems.map((item) => (
                        <li
                          key={item.key}
                          className="rounded-md border bg-background px-2 py-0.5 text-xs font-medium tabular-nums"
                        >
                          {item.text}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              <p className="text-xs leading-relaxed text-destructive">
                {clearPrompt.classrooms.length > 0
                  ? "确认后将清除该活动在上述班级中的已有作答记录、练习轮次与该项星级并保存本次修改，清除后无法恢复。"
                  : "当前已无受影响的正式学生记录，确认后保存本次修改。"}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setClearPrompt(null)}>
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleSave(pendingClearPublished, true)}
            >
              {saving ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Trash2 aria-hidden="true" />
              )}
              {clearPrompt?.classrooms.length === 0
                ? saving
                  ? "保存中…"
                  : "确认保存"
                : saving
                  ? "正在清除并保存…"
                  : "清除记录并保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Full original AiGenerateDialog with pre-selected chapter & knowledge points */}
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
      <DialogContent className="flex max-h-[90vh] w-[95vw] max-w-5xl flex-col gap-3 overflow-hidden sm:max-w-5xl">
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
