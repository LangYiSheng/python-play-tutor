import type { ReactNode } from "react";
import { Code2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { PointQuotaPayload } from "@/lib/course-studio-api";
import { cn } from "cn";

export type StudioObjectiveKey = "single" | "multiple" | "true_false" | "fill_blank";

export type StudioMixPresetKey =
  | "program"
  | "choice_mix"
  | "single_tf"
  | "balanced"
  | "custom"
  | "match_paper";

export type StudioMixRatios = Record<StudioObjectiveKey, number>;

export const STUDIO_OBJ_KEYS: readonly StudioObjectiveKey[] = [
  "single",
  "multiple",
  "true_false",
  "fill_blank",
];

export const PRACTICE_OBJ_KEYS = [...STUDIO_OBJ_KEYS, "code_order", "code_compare", "code_input"] as const;
export type PracticeObjectiveKey = typeof PRACTICE_OBJ_KEYS[number];
export type PracticeCounts = StudioMixRatios & Partial<Record<"code_order" | "code_compare" | "code_input", number>>;

export function practiceTotal(counts: Partial<PracticeCounts>) {
  return PRACTICE_OBJ_KEYS.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
}

/** Tie-breaking priority when remainders & weights are equal: 单选 > 判断 > 多选 > 填空 */
const TIE_ORDER: Record<StudioObjectiveKey, number> = {
  single: 0,
  true_false: 1,
  multiple: 2,
  fill_blank: 3,
};

export const STUDIO_OBJ_META: Record<
  PracticeObjectiveKey,
  { label: string; shortLabel: string; colorVar: string; dotClass: string }
> = {
  single: {
    label: "单选题",
    shortLabel: "单选",
    colorVar: "var(--qtype-single)",
    dotClass: "bg-[var(--qtype-single)]",
  },
  multiple: {
    label: "多选题",
    shortLabel: "多选",
    colorVar: "var(--qtype-multi)",
    dotClass: "bg-[var(--qtype-multi)]",
  },
  true_false: {
    label: "判断题",
    shortLabel: "判断",
    colorVar: "var(--qtype-tf)",
    dotClass: "bg-[var(--qtype-tf)]",
  },
  fill_blank: {
    label: "填空题",
    shortLabel: "填空",
    colorVar: "var(--qtype-fill)",
    dotClass: "bg-[var(--qtype-fill)]",
  },
  code_order: {
    label: "代码排序题",
    shortLabel: "排序",
    colorVar: "var(--qtype-order)",
    dotClass: "bg-[var(--qtype-order)]",
  },
  code_input: {
    label: "输入构造题",
    shortLabel: "构造",
    colorVar: "var(--qtype-input)",
    dotClass: "bg-[var(--qtype-input)]",
  },
  code_compare: {
    label: "代码辨析题",
    shortLabel: "辨析",
    colorVar: "var(--qtype-compare)",
    dotClass: "bg-[var(--qtype-compare)]",
  },
};

export const STUDIO_MIX_PRESETS: Record<
  Exclude<StudioMixPresetKey, "custom" | "match_paper" | "program">,
  { label: string; sub: string; ratios: StudioMixRatios }
> = {
  choice_mix: {
    label: "单选+多选+判断",
    sub: "60 / 20 / 20",
    ratios: { single: 60, multiple: 20, true_false: 20, fill_blank: 0 },
  },
  single_tf: {
    label: "单选+判断",
    sub: "80 / 20",
    ratios: { single: 80, multiple: 0, true_false: 20, fill_blank: 0 },
  },
  balanced: {
    label: "四种都有",
    sub: "40 / 20 / 20 / 20",
    ratios: { single: 40, multiple: 20, true_false: 20, fill_blank: 20 },
  },
};

export type PracticePreset = Exclude<StudioMixPresetKey, "single_tf" | "match_paper">;

export const PRACTICE_PRESETS: Record<Exclude<PracticePreset, "custom">, {
  label: string; sub: string; ratios: PracticeCounts;
}> = {
  choice_mix: { label: "传统练习", sub: "3 : 1 : 1", ratios: STUDIO_MIX_PRESETS.choice_mix.ratios },
  balanced: { label: "基础综合", sub: "2 : 1 : 1 : 1", ratios: STUDIO_MIX_PRESETS.balanced.ratios },
  program: {
    label: "程序锻炼", sub: "2 : 1 : 1 : 1 : 2",
    ratios: {single: 2, multiple: 0, true_false: 1, fill_blank: 0, code_order: 1, code_compare: 1, code_input: 2},
  },
};

export function practiceCounts(total: number, ratios: PracticeCounts) {
  return allocateStudioCounts(total, { code_order: 0, code_compare: 0, code_input: 0, ...ratios }, PRACTICE_OBJ_KEYS);
}

export const MAX_POINT_QUOTAS_PER_BATCH = 60;

/**
 * Largest-remainder allocation matching Opus Final Synthesis HI-18:
 * equal remainders break by larger weight, then 单选 > 判断 > 多选 > 填空.
 */
export function allocateStudioCounts<K extends string>(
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
    .map((v, i) => ({
      i,
      key: keys[i],
      frac: v - floors[i],
      w: eff[i],
      tie: (TIE_ORDER as Record<string, number>)[keys[i]] ?? i,
    }))
    .sort(
      (a, b) =>
        b.frac - a.frac || b.w - a.w || a.tie - b.tie || a.i - b.i,
    );
  for (let j = 0; j < rem; j += 1) {
    floors[order[j].i] += 1;
  }
  keys.forEach((k, i) => {
    result[k] = floors[i];
  });
  return result;
}

export function buildStudioPointQuotaPlan(
  entries: { id: number; count: number }[],
  ratios: StudioMixRatios,
): {
  totals: Record<StudioObjectiveKey, number>;
  quotas: PointQuotaPayload[];
  batches: PointQuotaPayload[][];
  needsBatchSplit: boolean;
} {
  const active = entries.filter((e) => e.count > 0);
  const total = active.reduce((s, e) => s + e.count, 0);
  if (total === 0) {
    return {
      totals: { single: 0, multiple: 0, true_false: 0, fill_blank: 0 },
      quotas: [],
      batches: [],
      needsBatchSplit: false,
    };
  }
  const globalAlloc = allocateStudioCounts(total, ratios, STUDIO_OBJ_KEYS);
  const remaining: Record<StudioObjectiveKey, number> = { ...globalAlloc };
  const quotas: PointQuotaPayload[] = [];

  for (const entry of active) {
    const quota: PointQuotaPayload = {
      knowledge_point_id: entry.id,
      single: 0,
      multiple: 0,
      true_false: 0,
      fill_blank: 0,
    };
    const remTotal = STUDIO_OBJ_KEYS.reduce((s, k) => s + remaining[k], 0);
    if (remTotal <= 0) break;
    const stepAlloc = allocateStudioCounts(
      Math.min(entry.count, remTotal),
      remaining,
      STUDIO_OBJ_KEYS,
    );
    let assigned = 0;
    for (const k of STUDIO_OBJ_KEYS) {
      const take = Math.min(20, remaining[k], stepAlloc[k]);
      quota[k] = take;
      remaining[k] -= take;
      assigned += take;
    }
    while (assigned < entry.count) {
      const best = STUDIO_OBJ_KEYS.filter(
        (k) => remaining[k] > 0 && quota[k] < 20,
      ).sort(
        (a, b) =>
          remaining[b] - remaining[a] || TIE_ORDER[a] - TIE_ORDER[b],
      )[0];
      if (!best) break;
      quota[best] += 1;
      remaining[best] -= 1;
      assigned += 1;
    }
    if (
      quota.single + quota.multiple + quota.true_false + quota.fill_blank >
      0
    ) {
      quotas.push(quota);
    }
  }

  const batches: PointQuotaPayload[][] = [];
  for (let i = 0; i < quotas.length; i += MAX_POINT_QUOTAS_PER_BATCH) {
    batches.push(quotas.slice(i, i + MAX_POINT_QUOTAS_PER_BATCH));
  }

  return {
    totals: globalAlloc,
    quotas,
    batches,
    needsBatchSplit: batches.length > 1,
  };
}

/**
 * Unified exam/practice duration estimate (HI-15):
 * 5 single (0.7) + 2 multi (1.1) + 5 tf (0.5) + 2 fill (0.8) + 1 coding (4.0) = 13.8 -> 14 min.
 */
export function estimateActivityMinutes(counts: {
  single?: number;
  multiple?: number;
  true_false?: number;
  fill_blank?: number;
  coding?: number;
  objectiveGeneric?: number;
}): number {
  const minutes =
    (counts.single ?? 0) * 0.7 +
    (counts.multiple ?? 0) * 1.1 +
    (counts.true_false ?? 0) * 0.5 +
    (counts.fill_blank ?? 0) * 0.8 +
    (counts.coding ?? 0) * 4.0 +
    (counts.objectiveGeneric ?? 0) * 0.62;
  if (minutes <= 0) return 0;
  return Math.max(1, Math.round(minutes));
}

export function clampCustomMixRatios(
  current: PracticeCounts,
  changedField: Exclude<PracticeObjectiveKey, "single">,
  rawValue: number,
): { ratios: PracticeCounts; singleHitZero: boolean } {
  const clampedVal = Math.max(0, Math.min(100, Math.round(Number(rawValue) || 0)));
  const otherSum = PRACTICE_OBJ_KEYS
    .filter((k) => k !== "single" && k !== changedField)
    .reduce((sum, k) => sum + (current[k] ?? 0), 0);
  const maxAllowed = Math.max(0, 100 - otherSum);
  const finalVal = Math.min(clampedVal, maxAllowed);
  const next: PracticeCounts = {
    ...current,
    [changedField]: finalVal,
    single: 0,
  };
  next.single = Math.max(0, 100 - otherSum - finalVal);
  return {
    ratios: next,
    singleHitZero: clampedVal > maxAllowed || next.single === 0,
  };
}

export function formatMixBreakdown(
  counts: Partial<PracticeCounts>,
  codingCount = 0,
): string {
  const parts: string[] = [];
  for (const k of PRACTICE_OBJ_KEYS) {
    const v = counts[k] ?? 0;
    if (v > 0) parts.push(`${STUDIO_OBJ_META[k].shortLabel} ${v}`);
  }
  if (codingCount > 0) {
    parts.push(`Python 编程 ${codingCount}`);
  }
  return parts.join(" · ");
}

export function questionKindMeta(kind: string): {
  label: string;
  shortLabel: string;
  colorVar: string;
  isCoding: boolean;
} {
  if (kind === "code_input" || kind === "code_compare" || kind === "code_order") {
    return { ...STUDIO_OBJ_META[kind], isCoding: false };
  }
  if (kind === "single_choice" || kind === "single") {
    return {
      label: "单选题",
      shortLabel: "单选",
      colorVar: "var(--qtype-single)",
      isCoding: false,
    };
  }
  if (kind === "multiple_choice" || kind === "multiple") {
    return {
      label: "多选题",
      shortLabel: "多选",
      colorVar: "var(--qtype-multi)",
      isCoding: false,
    };
  }
  if (kind === "boolean" || kind === "true_false") {
    return {
      label: "判断题",
      shortLabel: "判断",
      colorVar: "var(--qtype-tf)",
      isCoding: false,
    };
  }
  if (kind === "fill" || kind === "fill_blank") {
    return {
      label: "填空题",
      shortLabel: "填空",
      colorVar: "var(--qtype-fill)",
      isCoding: false,
    };
  }
  if (
    kind === "python" ||
    kind === "fill_code" ||
    kind === "debug" ||
    kind === "design"
  ) {
    const subLabel =
      kind === "fill_code"
        ? "程序填空"
        : kind === "debug"
          ? "程序改错"
          : kind === "design"
            ? "程序设计"
            : "Python 编程";
    return {
      label: subLabel,
      shortLabel: subLabel,
      colorVar: "var(--qtype-coding)",
      isCoding: true,
    };
  }
  return {
    label: "题目",
    shortLabel: "题目",
    colorVar: "var(--muted-foreground)",
    isCoding: false,
  };
}

export function ReadyDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-full bg-[var(--status-ready)]",
        className,
      )}
    />
  );
}

export function HollowDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-full border-[1.5px] border-foreground/70 bg-transparent",
        className,
      )}
    />
  );
}

export function QTypeTag({
  kind,
  className,
}: {
  kind: string;
  className?: string;
}) {
  const meta = questionKindMeta(kind);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-[11px] font-medium text-foreground tabular-nums",
        className,
      )}
    >
      {meta.isCoding ? (
        <Code2 className="size-3 shrink-0 text-foreground" aria-hidden="true" />
      ) : (
        <span
          aria-hidden="true"
          className="inline-block size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: meta.colorVar }}
        />
      )}
      <span>{meta.shortLabel}</span>
    </span>
  );
}

export function QuestionMixBar({
  counts,
  codingCount = 0,
  heightClass = "h-1.5",
  className,
}: {
  counts: Partial<PracticeCounts>;
  codingCount?: number;
  heightClass?: string;
  className?: string;
}) {
  const segments: { key: string; label: string; value: number; color: string }[] = [
    ...PRACTICE_OBJ_KEYS.map((k) => ({
      key: k,
      label: STUDIO_OBJ_META[k].label,
      value: Math.max(0, counts[k] ?? 0),
      color: STUDIO_OBJ_META[k].colorVar,
    })),
    ...(codingCount > 0
      ? [
          {
            key: "coding",
            label: "Python 编程题",
            value: Math.max(0, codingCount),
            color: "var(--qtype-coding)",
          },
        ]
      : []),
  ].filter((s) => s.value > 0);
  const total = segments.reduce((sum, s) => sum + s.value, 0);

  if (total === 0) {
    return (
      <div
        className={cn(
          "w-full overflow-hidden rounded-full bg-muted",
          heightClass,
          className,
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex w-full gap-0.5 overflow-hidden rounded-full bg-muted",
        heightClass,
        className,
      )}
      aria-label="题型占比分布"
    >
      {segments.map((seg) => (
        <span
          key={seg.key}
          title={`${seg.label} ${seg.value} 题`}
          style={{
            flexGrow: seg.value,
            backgroundColor: seg.color,
          }}
          className="block h-full min-w-[3px] first:rounded-l-full last:rounded-r-full transition-all duration-150"
        />
      ))}
    </div>
  );
}

export interface QuestionMixRecipeControlProps {
  preset: StudioMixPresetKey;
  ratios: PracticeCounts;
  totalObjectiveCount: number;
  plannedCounts?: PracticeCounts;
  codingCount?: number;
  includeMatchPaper?: boolean;
  matchPaperLabel?: string;
  matchPaperSub?: string;
  disabled?: boolean;
  singleHitZeroHint?: boolean;
  onSelectPreset: (preset: StudioMixPresetKey, ratios?: StudioMixRatios) => void;
  onChangeCustomField: (
    field: Exclude<StudioObjectiveKey, "single">,
    value: number,
  ) => void;
  onChangeCodeField?: (field: "code_order" | "code_compare" | "code_input", value: number) => void;
}

/** Only practice can include code comprehension questions in the flexible mix. */
export function QuestionMixRecipeControl({
  preset,
  ratios,
  totalObjectiveCount,
  plannedCounts,
  codingCount = 0,
  includeMatchPaper = false,
  matchPaperLabel = "和试卷题型一样",
  matchPaperSub = "按当前卷面补齐",
  disabled = false,
  singleHitZeroHint = false,
  onSelectPreset,
  onChangeCustomField,
  onChangeCodeField,
}: QuestionMixRecipeControlProps) {
  const options: {
    key: StudioMixPresetKey;
    label: string;
    sub: string;
    ratios?: StudioMixRatios;
  }[] = onChangeCodeField
    ? [
        ...Object.entries(PRACTICE_PRESETS).map(([key, value]) => ({key: key as PracticePreset, ...value})),
        {key: "custom", label: "自定义", sub: "按百分比设置"},
      ]
    : includeMatchPaper
    ? [
        {
          key: "match_paper",
          label: matchPaperLabel,
          sub: matchPaperSub,
        },
        {
          key: "single_tf",
          label: STUDIO_MIX_PRESETS.single_tf.label,
          sub: STUDIO_MIX_PRESETS.single_tf.sub,
          ratios: STUDIO_MIX_PRESETS.single_tf.ratios,
        },
        {
          key: "balanced",
          label: STUDIO_MIX_PRESETS.balanced.label,
          sub: STUDIO_MIX_PRESETS.balanced.sub,
          ratios: STUDIO_MIX_PRESETS.balanced.ratios,
        },
        {
          key: "custom",
          label: "自定义",
          sub: "手填各题型 %",
        },
      ]
    : [
        {
          key: "choice_mix",
          label: STUDIO_MIX_PRESETS.choice_mix.label,
          sub: STUDIO_MIX_PRESETS.choice_mix.sub,
          ratios: STUDIO_MIX_PRESETS.choice_mix.ratios,
        },
        {
          key: "single_tf",
          label: STUDIO_MIX_PRESETS.single_tf.label,
          sub: STUDIO_MIX_PRESETS.single_tf.sub,
          ratios: STUDIO_MIX_PRESETS.single_tf.ratios,
        },
        {
          key: "balanced",
          label: STUDIO_MIX_PRESETS.balanced.label,
          sub: STUDIO_MIX_PRESETS.balanced.sub,
          ratios: STUDIO_MIX_PRESETS.balanced.ratios,
        },
        {
          key: "custom",
          label: "自定义",
          sub: "手填各题型 %",
        },
      ];

  const previewCounts = plannedCounts ?? (onChangeCodeField
    ? practiceCounts(totalObjectiveCount, ratios)
    : allocateStudioCounts(totalObjectiveCount, ratios, STUDIO_OBJ_KEYS));
  const summaryText = formatMixBreakdown(previewCounts, codingCount);

  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label="出题题型配方"
        className="grid grid-cols-2 gap-1.5"
      >
        {options.map((opt) => {
          const active = preset === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onSelectPreset(opt.key, opt.ratios)}
              className={cn(
                "flex h-auto min-h-8 flex-col items-start justify-center rounded-lg border px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
                active
                  ? "border-primary bg-muted/60 text-foreground ring-1 ring-primary"
                  : "border-border bg-background text-foreground hover:bg-muted/40",
              )}
            >
              <span className="whitespace-nowrap text-xs font-medium leading-tight">
                {opt.label}
              </span>
              <span className="mt-0.5 whitespace-nowrap text-[11px] leading-tight text-muted-foreground tabular-nums">
                {opt.sub}
              </span>
            </button>
          );
        })}
      </div>

      {onChangeCodeField && preset !== "custom" && (
        <p className="text-xs text-muted-foreground">
          {PRACTICE_OBJ_KEYS.filter(key => ratios[key]).map(key => STUDIO_OBJ_META[key].label).join(" · ")}
        </p>
      )}
      {preset === "custom" && (
        <div className="rounded-lg border border-border bg-muted/30 p-2.5 space-y-2">
          <div className={cn("grid gap-1.5", onChangeCodeField ? "grid-cols-3" : "grid-cols-4")}>
            <div className="space-y-1">
              <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="inline-block size-1.5 rounded-full bg-[var(--qtype-single)]"
                />
                <span>单选%</span>
              </div>
              <div
                aria-label="单选题百分比（自动计算）"
                className="flex h-8 items-center justify-center rounded-md border border-dashed border-border bg-muted/60 text-xs font-semibold text-foreground tabular-nums"
              >
                {ratios.single}%
              </div>
            </div>
            {(onChangeCodeField ? PRACTICE_OBJ_KEYS : STUDIO_OBJ_KEYS).map((key) => key !== "single" && (
              <label key={key} className="space-y-1">
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className={cn("inline-block size-1.5 rounded-full", STUDIO_OBJ_META[key].dotClass)}
                  />
                  <span>{STUDIO_OBJ_META[key].shortLabel}%</span>
                </span>
                <Input
                  aria-label={`${STUDIO_OBJ_META[key].label}百分比`}
                  type="number"
                  min={0}
                  max={100}
                  step={5}
                  disabled={disabled}
                  value={ratios[key] ?? 0}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => {
                    const value = Number(e.target.value) || 0;
                    if (key === "code_input" || key === "code_order" || key === "code_compare") onChangeCodeField?.(key, value);
                    else onChangeCustomField(key, value);
                  }}
                  className="h-8 px-1.5 text-center text-xs tabular-nums"
                />
              </label>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {singleHitZeroHint
              ? "单选已到 0%，其余题型的比例合计不能超过 100%。"
              : "单选比例自动补足至 100%，无需手动凑数。"}
          </p>
        </div>
      )}

      {totalObjectiveCount + codingCount > 0 && (
        <div className="space-y-1.5 pt-0.5">
          <QuestionMixBar counts={previewCounts} codingCount={codingCount} />
          <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            共 <strong className="font-semibold text-foreground">{totalObjectiveCount + codingCount}</strong> 题：
            {summaryText || "暂无"}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Reusable Final V2 split-screen studio body:
 * Left 380–400px clean macro rail + Right fluid live-preview / plan canvas.
 */
export function StudioSplitColumns({
  left,
  right,
  leftClassName,
  rightClassName,
}: {
  left: ReactNode;
  right: ReactNode;
  leftClassName?: string;
  rightClassName?: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
      <aside
        className={cn(
          "flex shrink-0 flex-col gap-3 overflow-y-auto border-b border-border bg-background p-4 lg:w-[clamp(376px,27vw,400px)] lg:border-r lg:border-b-0",
          leftClassName,
        )}
      >
        {left}
      </aside>
      <section
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-muted/30",
          rightClassName,
        )}
      >
        {right}
      </section>
    </div>
  );
}
