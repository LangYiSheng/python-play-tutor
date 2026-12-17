import { Input } from "@/components/ui/input";
import { fixedRatios, minimumCount, type FixedTarget, type PracticeTarget } from "@/features/activities/practice-quotas";
import { objectivePracticeKinds, questionKindLabels } from "../../../../shared/questions";
import { clampCustomMixRatios, practiceCounts, QuestionMixRecipeControl, type PracticeObjectiveKey } from "./studio-v2-shared";

interface QuotaInputsProps {
  target: PracticeTarget;
  onChange: (next: PracticeTarget) => void;
  disabled: boolean;
  point: string;
  available?: Record<string, number>;
}

function boundedCount(raw: string, max: number) {
  return Math.max(0, Math.min(max, Math.floor(Number(raw) || 0)));
}

export function FixedDistribution({target, onChange, disabled}: {
  target: FixedTarget; onChange: (next: FixedTarget) => void; disabled: boolean;
}) {
  const ratios = fixedRatios(target);
  const update = (field: Exclude<PracticeObjectiveKey, "single">, value: number) => {
    onChange({...target, custom: clampCustomMixRatios(ratios, field, value).ratios});
  };
  return (
    <div className="space-y-2 text-xs">
      <label className="flex items-center justify-between gap-2 text-sm font-medium">
        题单总题数
        <Input type="number" min={1} max={500} className="h-8 w-20 text-center"
          value={target.total || ""} placeholder="1–500" disabled={disabled}
          onFocus={e => e.currentTarget.select()}
          onChange={e => onChange({...target, total: boundedCount(e.currentTarget.value, 500)})}/>
      </label>
      <QuestionMixRecipeControl
        preset={target.preset} ratios={ratios} totalObjectiveCount={target.total} disabled={disabled}
        singleHitZeroHint={ratios.single === 0}
        onSelectPreset={preset => {
          if (preset === "match_paper" || preset === "single_tf") return;
          if (preset === "custom") {
            onChange({...target, preset, custom: target.custom ?? practiceCounts(100, ratios)});
          } else onChange({...target, preset});
        }}
        onChangeCustomField={update} onChangeCodeField={update}
      />
    </div>
  );
}

export function PracticeQuotaInputs({
  target, onChange, disabled, point, available,
}: QuotaInputsProps) {
  const required = minimumCount(target.by_kind);
  const rest = target.total - required;
  const summary = rest > 0 ? `剩余 ${rest} 题自动分配`
    : target.total && rest < 0 ? `分项超出总数，按 ${required} 题计算`
    : `按分项合计 ${required} 题`;
  const limit = 20;

  const pool = target.pool_by_kind;
  const inputs = (fieldName: "by_kind" | "pool_by_kind") => objectivePracticeKinds.map((kind) => {
    const label = questionKindLabels[kind];
    const value = target[fieldName]?.[kind] ?? 0;
    const ready = available?.[kind] ?? 0;
    const field = (
      <Input
        aria-label={point + label + (fieldName === "by_kind" ? "至少" : "题池数量")}
        type="number" min={0} max={limit} disabled={disabled}
        value={value || ""} placeholder="0"
        className="h-7 min-w-0 bg-background px-1.5 text-center text-xs tabular-nums"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const next = boundedCount(e.currentTarget.value, limit);
          const counts = { ...target[fieldName] };
          if (next) counts[kind] = next;
          else delete counts[kind];
          if (fieldName === "pool_by_kind") {
            if (next < (target.by_kind[kind] ?? 0) || !minimumCount(counts)) return;
            onChange({ ...target, pool_by_kind: counts });
          } else {
            const updated = { ...target, by_kind: counts };
            if (pool && next > (pool[kind] ?? 0)) updated.pool_by_kind = { ...pool, [kind]: next };
            onChange(updated);
          }
        }}
      />
    );
    return (
      <label key={kind} className="grid min-w-0 gap-1">
        <span className="whitespace-nowrap">{label}</span>
        {field}
        {ready < value && <span className="text-[11px] text-amber-700 dark:text-amber-300">可用 {ready} 题</span>}
      </label>
    );
  });

  if (pool) return (
    <div className="space-y-2 px-2 pb-2 text-xs">
      <div className="flex flex-wrap items-baseline gap-2">
        <b>题池共 {minimumCount(pool)} 道</b>
        <span className="text-muted-foreground">每轮从中抽 {target.total} 道，题型可变</span>
      </div>
      <div className="grid grid-cols-4 gap-2 xl:grid-cols-7">{inputs("pool_by_kind")}</div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">每轮各题型至少（可选） · {summary}</summary>
        <div className="mt-2 grid grid-cols-4 gap-2 xl:grid-cols-7">{inputs("by_kind")}</div>
      </details>
    </div>
  );

  return (
    <div className="space-y-1.5 px-2 pb-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-x-3">
        <span className="font-medium">每轮各题型至少</span>
        <span className={target.total && rest < 0 ? "text-destructive" : "text-muted-foreground"}>{summary}</span>
      </div>
      <div className="grid grid-cols-3 gap-2 lg:grid-cols-4">{inputs("by_kind")}</div>
    </div>
  );
}
