import { isAssessmentKind, objectivePracticeKinds } from "../../../../shared/questions";
import { type KeyboardEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Loader2,
  LoaderCircle,
  Pencil,
  Trash2,
} from "lucide-react";
import { SelectField } from "@/components/select-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { ClearRecordsPrompt } from "@/features/activities/use-editor";
import {
  courseStudioApi,
  type ActivityAssemblyCategory,
  type ActivityAssemblyGoalItem,
  type ActivityAssemblyMode,
  type ActivityDifficultyFilter,
  type ActivityInventoryPoint,
  type ActivityPreviewQuestion,
  type CodingExerciseUsage,
  type CourseStudioJob,
  type ExerciseDifficulty,
  type PointQuotaPayload,
} from "@/lib/course-studio-api";
import type { Activity, QuestionCandidate } from "@/lib/types";
import { cn } from "cn";
import {
  estimateActivityMinutes,
  HollowDot,
  ReadyDot,
  PRACTICE_OBJ_KEYS,
  STUDIO_OBJ_META,
  type PracticeObjectiveKey,
} from "./studio-v2-shared";

export type CodingSlotKey = "fill_code" | "debug" | "design";
export type PracticeTierKey = "light" | "standard" | "intensive" | "custom";
export type AssessmentTierKey = "lite" | "standard" | "custom";
export type ProgrammingTierKey = "lite" | "standard" | "custom";

export const CODING_SLOTS: readonly CodingSlotKey[] = ["fill_code", "debug", "design"];
export const PAPER_PAGE_SIZES = [8, 16, 30] as const;
export const MAX_KP_SELECTION = 65;

export const SLOT_LABELS: Record<string, string> = {
  single_choice: "单选题",
  multiple_choice: "多选题",
  boolean: "判断题",
  fill: "填空题",
  code_order: "代码排序题",
  code_compare: "代码辨析题",
  interactive: "交互练习题",
  python: "Python 编程题",
  fill_code: "程序填空",
  debug: "程序改错",
  design: "程序设计",
  unspecified: "未分类编程题",
};

export const SLOT_TO_OBJECTIVE_API: Record<string, PracticeObjectiveKey> = {
  single_choice: "single",
  multiple_choice: "multiple",
  boolean: "true_false",
  fill: "fill_blank",
  code_order: "code_order",
  code_compare: "code_compare",
};

export interface PracticeTierDef {
  key: Exclude<PracticeTierKey, "custom">;
  name: string;
  maxPerKp: number;
  base: number;
  reserve: number;
  tip: string;
  recommended?: boolean;
}

export const PRACTICE_TIERS: readonly PracticeTierDef[] = [
  {
    key: "light",
    name: "轻松",
    maxPerKp: 3,
    base: 1,
    reserve: 2,
    tip: "适合课后随手练",
  },
  {
    key: "standard",
    name: "标准",
    maxPerKp: 5,
    base: 1,
    reserve: 4,
    tip: "适合大多数章节",
    recommended: true,
  },
  {
    key: "intensive",
    name: "强化",
    maxPerKp: 8,
    base: 2,
    reserve: 6,
    tip: "适合重点章、考前强化",
  },
];

export interface AssessmentPresetDef {
  key: Exclude<AssessmentTierKey, "custom">;
  name: string;
  recommended?: boolean;
  quotas: Record<string, number>;
  codingSub: Record<CodingSlotKey, number>;
}

export const ASSESSMENT_PRESETS: readonly AssessmentPresetDef[] = [
  {
    key: "lite",
    name: "精简",
    quotas: {
      single_choice: 4,
      multiple_choice: 1,
      boolean: 3,
      fill: 1,
      python: 1,
      fill_code: 0,
      debug: 0,
      design: 0,
    },
    codingSub: { fill_code: 0, debug: 0, design: 1 },
  },
  {
    key: "standard",
    name: "标准",
    recommended: true,
    quotas: {
      single_choice: 5,
      multiple_choice: 2,
      boolean: 5,
      fill: 2,
      python: 1,
      fill_code: 0,
      debug: 0,
      design: 0,
    },
    codingSub: { fill_code: 0, debug: 0, design: 1 },
  },
];

export interface ProgrammingPresetDef {
  key: Exclude<ProgrammingTierKey, "custom">;
  name: string;
  recommended?: boolean;
  quotas: Record<string, number>;
}

export const PROGRAMMING_PRESETS: readonly ProgrammingPresetDef[] = [
  {
    key: "lite",
    name: "精简",
    quotas: { python: 2, fill_code: 1, debug: 0, design: 1 },
  },
  {
    key: "standard",
    name: "标准",
    recommended: true,
    quotas: { python: 3, fill_code: 1, debug: 1, design: 1 },
  },
];

export interface GoalRowView {
  pending: ActivityPreviewQuestion[];
  generating: number;
  pt: ActivityInventoryPoint;
  enabled: boolean;
  goal: ActivityAssemblyGoalItem;
  base: number;
  buffer: number;
  need: number;
  gap: number;
  baseGap: number;
  localByKindShortage: boolean;
}

export interface QuotaRowView {
  slot: string;
  label: string;
  need: number;
  avail: number;
  draft: number;
  gap: number;
}

export type ExcludedReasonKind = "conflict" | "usage" | "type" | "disabled";

export interface ExcludedCandidate {
  q: QuestionCandidate;
  reason: string;
  kind: ExcludedReasonKind;
}

export function categoryFromInputs(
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

export function defaultModeForCategory(
  category: ActivityAssemblyCategory,
  editing?: Activity | null,
): ActivityAssemblyMode {
  if (category !== "objective_practice") return "fixed";
  if (editing) return editing.practice_rules ? "goals" : "fixed";
  return "goals";
}

export function defaultQuotasForCategory(category: ActivityAssemblyCategory): Record<string, number> {
  if (category === "assessment") {
    return { ...ASSESSMENT_PRESETS[1].quotas };
  }
  if (category === "objective_practice") {
    return {
      single_choice: 4,
      multiple_choice: 2,
      boolean: 2,
      fill: 2,
      code_order: 0,
      code_compare: 0,
      interactive: 0,
    };
  }
  return { ...PROGRAMMING_PRESETS[1].quotas };
}

export function visibleSlotsForCategory(
  category: ActivityAssemblyCategory,
  splitCoding: boolean,
): string[] {
  if (category === "objective_practice") {
    return [...objectivePracticeKinds];
  }
  if (category === "programming_practice") {
    return splitCoding ? ["fill_code", "debug", "design"] : ["python"];
  }
  return splitCoding
    ? ["single_choice", "multiple_choice", "boolean", "fill", "fill_code", "debug", "design"]
    : ["single_choice", "multiple_choice", "boolean", "fill", "python"];
}

export function categoryLabel(category: ActivityAssemblyCategory): string {
  if (category === "assessment") return "章末测验";
  if (category === "programming_practice") return "编程题练习";
  return "客观题练习";
}

export function categoryShortDefaultTitle(category: ActivityAssemblyCategory): string {
  if (category === "assessment") return "测验";
  if (category === "programming_practice") return "编程题练习";
  return "客观题练习";
}

export function slotForQuestion(
  q: { kind: string; coding_type?: string | null },
  splitCoding: boolean,
): string {
  if (q.kind !== "python") return q.kind;
  if (!splitCoding) return "python";
  if (q.coding_type === "fill_code" || q.coding_type === "debug" || q.coding_type === "design") {
    return q.coding_type;
  }
  return "unspecified";
}

export function checkCandidateEligibility(
  q: QuestionCandidate,
  category: ActivityAssemblyCategory,
  editingQuestionIdSet: ReadonlySet<string>,
  assessmentOnly = false,
): { ok: true } | { ok: false; reason: string; kind: ExcludedReasonKind } {
  if (q.status === "disabled") return { ok: false, reason: "题目已停用", kind: "disabled" };
  if (q.status === "draft") return { ok: false, reason: "待审核草稿", kind: "disabled" };

  if (category === "assessment") {
    if (!isAssessmentKind(q.kind)) {
      return { ok: false, reason: "该题型仅用于客观练习，不能加入测验", kind: "type" };
    }
    if (assessmentOnly && !editingQuestionIdSet.has(q.id) && q.usage !== "assessment") {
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

export function summarizeAvoidedReasons(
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

export function buildClearImpactItems(prompt: ClearRecordsPrompt): { key: string; text: string }[] {
  const items: { key: string; text: string }[] = [];
  if (prompt.student_count > 0) items.push({ key: "students", text: `${prompt.student_count} 名学生` });
  if (prompt.session_count > 0) items.push({ key: "sessions", text: `${prompt.session_count} 轮练习` });
  if (prompt.attempt_count > 0) items.push({ key: "attempts", text: `${prompt.attempt_count} 份试卷` });
  if (prompt.submission_count > 0) items.push({ key: "submissions", text: `${prompt.submission_count} 条提交` });
  if (prompt.star_count > 0) items.push({ key: "stars", text: `${prompt.star_count} 条星级记录` });
  return items;
}

export function mapObjectiveDifficulty(diff: "易" | "中" | "难"): ExerciseDifficulty {
  if (diff === "易") return "foundational";
  if (diff === "难") return "challenging";
  return "balanced";
}

export function defaultFillDiff(diff?: ActivityDifficultyFilter): "易" | "中" | "难" {
  if (diff === "易" || diff === "中" || diff === "难") return diff;
  return "中";
}

export function formatCompactQuota(q?: Partial<Record<PracticeObjectiveKey, number>>): string {
  if (!q) return "0 题";
  const parts: string[] = [];
  if ((q.single ?? 0) > 0) parts.push(`${q.single} 单`);
  if ((q.multiple ?? 0) > 0) parts.push(`${q.multiple} 多`);
  if ((q.true_false ?? 0) > 0) parts.push(`${q.true_false} 判`);
  if ((q.fill_blank ?? 0) > 0) parts.push(`${q.fill_blank} 填`);
  if ((q.code_order ?? 0) > 0) parts.push(q.code_order + " 排序");
  if ((q.code_compare ?? 0) > 0) parts.push(q.code_compare + " 辨析");
  return parts.join(" ") || "0 题";
}

export function estimateMinutesFromQuotas(
  quotas: Record<string, number>,
  splitCoding: boolean,
): number {
  const codingCount = splitCoding
    ? (quotas.fill_code ?? 0) + (quotas.debug ?? 0) + (quotas.design ?? 0)
    : (quotas.python ?? 0);
  return estimateActivityMinutes({
    single: quotas.single_choice ?? 0,
    multiple: quotas.multiple_choice ?? 0,
    true_false: quotas.boolean ?? 0,
    fill_blank: quotas.fill ?? 0,
    objectiveGeneric: (quotas.interactive ?? 0) + (quotas.code_order ?? 0) + (quotas.code_compare ?? 0),
    coding: codingCount,
  });
}

export function estimateMinutesFromSelectedQuestions(
  questionIds: readonly string[],
  candidateById: ReadonlyMap<string, QuestionCandidate>,
  extraById?: ReadonlyMap<string, ActivityPreviewQuestion>,
): number {
  let single = 0;
  let multiple = 0;
  let true_false = 0;
  let fill_blank = 0;
  let coding = 0;
  let objectiveGeneric = 0;
  for (const qid of questionIds) {
    const q = candidateById.get(qid) ?? extraById?.get(qid);
    if (!q) {
      objectiveGeneric += 1;
      continue;
    }
    if (q.kind === "single_choice") single += 1;
    else if (q.kind === "multiple_choice") multiple += 1;
    else if (q.kind === "boolean") true_false += 1;
    else if (q.kind === "fill") fill_blank += 1;
    else if (q.kind === "python") coding += 1;
    else objectiveGeneric += 1;
  }
  return estimateActivityMinutes({
    single,
    multiple,
    true_false,
    fill_blank,
    coding,
    objectiveGeneric,
  });
}

export async function submitBatchedPointQuotas(
  courseId: number,
  chapterId: number,
  batches: PointQuotaPayload[][],
  opts: { difficulty: ExerciseDifficulty; usage: CodingExerciseUsage },
): Promise<number> {
  let submittedBatches = 0;
  for (const batch of batches) {
    if (batch.length === 0) continue;
    await courseStudioApi.generateExercises(courseId, chapterId, {
      point_quotas: batch,
      difficulty: opts.difficulty,
      usage: opts.usage,
    });
    submittedBatches += 1;
  }
  return submittedBatches;
}

export function WizardStudioHeader({
  editing,
  category,
  chapterTitle,
  chapterId,
  effectiveTitle,
  required,
  isChapterFillRunning,
  runningCount,
  onTitleChange,
  onRequiredChange,
}: {
  editing?: Activity | null;
  category: ActivityAssemblyCategory;
  chapterTitle: string;
  chapterId: number;
  effectiveTitle: string;
  required: boolean;
  isChapterFillRunning: boolean;
  runningCount: number;
  onTitleChange: (next: string) => void;
  onRequiredChange: (next: boolean) => void;
}) {
  return (
    <DialogHeader className="shrink-0 gap-1.5 border-b border-border bg-popover px-5 py-3 pr-12">
      <div className="flex flex-wrap items-center gap-2.5">
        <DialogTitle className="shrink-0 font-heading text-base leading-none font-bold text-foreground">
          {editing ? `编辑${categoryLabel(category)}` : `新建${categoryLabel(category)}`}
        </DialogTitle>
        <div className="relative flex min-w-44 max-w-xs flex-1 items-center">
          <Input
            aria-label="活动名称"
            maxLength={200}
            value={effectiveTitle}
            placeholder="输入活动名称…"
            onChange={(e) => onTitleChange(e.target.value)}
            className="h-7 border-transparent bg-muted/50 pr-7 text-sm font-medium text-foreground shadow-none transition-colors hover:border-border focus-visible:border-input focus-visible:bg-background"
          />
          <Pencil
            className="pointer-events-none absolute right-2 size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
        {category === "assessment" ? (
          <Badge variant="outline" className="h-6 px-2 text-xs font-medium">
            章末测验 · 必做
          </Badge>
        ) : (
          <label className="inline-flex h-7 cursor-pointer items-center gap-2 rounded-md border border-border/80 bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted/40">
            <Switch
              size="sm"
              checked={required}
              aria-label="必做任务（计入星级门槛）"
              onCheckedChange={(checked: boolean) => onRequiredChange(checked)}
            />
            <span className="whitespace-nowrap">必做任务（计入星级门槛）</span>
          </label>
        )}
        {isChapterFillRunning && (
          <Badge variant="info" className="h-6 gap-1 px-2 text-xs">
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            {runningCount} 个 AI 补题进行中
          </Badge>
        )}
      </div>
      <DialogDescription className="text-xs text-muted-foreground">
        {chapterTitle || `第 ${chapterId} 章`} ·{" "}
        {category === "assessment"
          ? "左侧选套卷规模或补题配方，右侧实时核卷、换题与审校。"
          : category === "programming_practice"
            ? "左侧选题量与编程子类，右侧实时核对题单与公开样例。"
            : "左侧选练习档位或补题配方，右侧实时预览抽题、按知识点细调与审校。"}
      </DialogDescription>
    </DialogHeader>
  );
}

export function TierOptionCard({
  selected,
  compact = false,
  numberText,
  unitText,
  name,
  recommended = false,
  description,
  statusKind,
  statusText,
  tip,
  onSelect,
}: {
  selected: boolean;
  compact?: boolean;
  numberText: string | number;
  unitText: string;
  name: string;
  recommended?: boolean;
  description: string;
  statusKind: "ready" | "warn" | "cold";
  statusText: string;
  tip?: string;
  onSelect: () => void;
}) {
  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const group = e.currentTarget.closest('[role="radiogroup"]');
    if (!group) return;
    e.preventDefault();
    const radios = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    const idx = radios.indexOf(e.currentTarget);
    if (idx < 0 || radios.length === 0) return;
    const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
    const next = radios[(idx + delta + radios.length) % radios.length];
    next?.click();
    next?.focus();
  }

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      title={tip}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-lg border text-left transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        compact ? "min-h-9 px-2.5 py-1.5" : "min-h-[62px] px-3 py-2",
        selected
          ? "border-primary bg-accent ring-1 ring-primary"
          : "border-border bg-card hover:bg-muted/50",
      )}
    >
      <div
        className={cn(
          "flex shrink-0 flex-col items-center justify-center text-center",
          compact ? "w-7" : "w-10",
        )}
      >
        <span
          className={cn(
            "font-semibold tabular-nums leading-tight",
            compact ? "text-base" : "text-xl",
            selected ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {numberText}
        </span>
        {!compact && (
          <span className="text-[11px] leading-tight text-muted-foreground">{unitText}</span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="whitespace-nowrap text-sm font-semibold text-foreground">{name}</span>
            {recommended && (
              <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px]">
                推荐
              </Badge>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={cn(
                "inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums",
                statusKind === "warn"
                  ? "font-medium text-amber-700 dark:text-amber-300"
                  : "text-muted-foreground",
              )}
            >
              {statusKind === "ready" ? (
                <ReadyDot className="size-1.5" />
              ) : statusKind === "warn" ? (
                <span
                  aria-hidden="true"
                  className="inline-block size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400"
                />
              ) : (
                <HollowDot className="size-1.5" />
              )}
              <span>{statusText}</span>
            </span>
            <CheckCircle2
              className={cn(
                "size-4 shrink-0 text-primary transition-opacity",
                selected ? "opacity-100" : "opacity-0",
              )}
              aria-hidden="true"
            />
          </div>
        </div>
        {!compact && (
          <p className="truncate text-xs text-muted-foreground tabular-nums">{description}</p>
        )}
      </div>
    </button>
  );
}

export function QuotaBlocks({
  quota,
  codingCount = 0,
  planned = true,
}: {
  quota?: Partial<Record<PracticeObjectiveKey, number>>;
  codingCount?: number;
  planned?: boolean;
}) {
  const items: { key: string; label: string; color: string; isCoding?: boolean }[] = [];
  if (quota) {
    for (const k of PRACTICE_OBJ_KEYS) {
      const count = Math.max(0, Math.min(20, quota[k] ?? 0));
      for (let i = 0; i < count; i += 1) {
        items.push({
          key: `${k}-${i}`,
          label: STUDIO_OBJ_META[k].shortLabel,
          color: STUDIO_OBJ_META[k].colorVar,
        });
      }
    }
  }
  for (let i = 0; i < Math.max(0, Math.min(12, codingCount)); i += 1) {
    items.push({
      key: `coding-${i}`,
      label: "编程",
      color: "var(--qtype-coding)",
      isCoding: true,
    });
  }
  if (items.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  return (
    <div className="inline-flex flex-wrap items-center gap-1" aria-label="题型配额分布">
      {items.map((item) => (
        <span
          key={item.key}
          title={item.label}
          className="inline-block size-3 shrink-0 rounded-[3px]"
          style={
            planned
              ? { border: `1px dashed ${item.color}`, backgroundColor: "transparent" }
              : { backgroundColor: item.color }
          }
        />
      ))}
      {codingCount > 0 && (
        <Code2 className="ml-0.5 size-3.5 text-foreground" aria-hidden="true" />
      )}
    </div>
  );
}

export function FillRunningBanner({
  runningCount,
  draftCount,
  activeJobs,
  compact = false,
}: {
  runningCount: number;
  draftCount: number;
  activeJobs: readonly CourseStudioJob[];
  compact?: boolean;
}) {
  const primaryJob = activeJobs[0];
  const progressText =
    primaryJob && primaryJob.progress.total > 0
      ? `（进度 ${primaryJob.progress.done}/${primaryJob.progress.total}）`
      : "";

  return (
    <Alert variant="info" className={cn("border-border/80 bg-muted/45 text-foreground", compact && "p-3")}>
      <Loader2 className="size-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
      <div className="col-start-2 space-y-1 text-xs leading-relaxed">
        <div className="font-medium text-foreground">
          AI 正在后台补题中（{runningCount} 个任务进行中{progressText}
          {draftCount > 0 ? `，已生成 ${draftCount} 道草稿` : ""}）…
        </div>
        <p className="text-muted-foreground">
          全部生成完成后将自动刷新题库并开放审校。现在可先点击底栏「保存草稿」，稍后再来看。
        </p>
      </div>
    </Alert>
  );
}

export function CompactPager({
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
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3.5 py-2 text-xs text-muted-foreground">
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

export function ConfirmClearRecordsDialog({
  clearPrompt,
  saving,
  onCancel,
  onConfirm,
  onClosed,
}: {
  clearPrompt: ClearRecordsPrompt | null;
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onClosed: () => void;
}) {
  const clearImpactItems = clearPrompt ? buildClearImpactItems(clearPrompt) : [];
  return (
    <Dialog
      open={Boolean(clearPrompt)}
      onOpenChangeComplete={(shown) => {
        if (!shown) onClosed();
      }}
      onOpenChange={(next) => {
        if (!next && !saving) onCancel();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!saving}
        forceRenderBackdrop
        finalFocus={false}
      >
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
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={saving}
            onClick={onConfirm}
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
  );
}

export function RightToolbarTabs({
  tabs,
  activeKey,
  onSelect,
  rightSlot,
}: {
  tabs: { key: string; label: string; badge?: number | string; highlight?: boolean }[];
  activeKey: string;
  onSelect: (key: string) => void;
  rightSlot?: ReactNode;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-4">
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto" role="tablist">
        {tabs.map((tab) => {
          const active = tab.key === activeKey;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelect(tab.key)}
              className={cn(
                "relative inline-flex h-12 shrink-0 items-center gap-1.5 px-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && (
                <Badge
                  variant={tab.highlight ? "warning" : "secondary"}
                  className="h-4.5 px-1.5 text-[11px] tabular-nums"
                >
                  {tab.badge}
                </Badge>
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute right-2 bottom-0 left-2 h-0.5 rounded-full bg-primary"
                />
              )}
            </button>
          );
        })}
      </div>
      {rightSlot && <div className="flex shrink-0 items-center gap-2">{rightSlot}</div>}
    </div>
  );
}
