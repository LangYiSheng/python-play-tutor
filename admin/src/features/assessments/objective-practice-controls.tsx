import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { fixedRatios, minimumCount, type FixedTarget, type PracticeTarget } from "@/features/activities/practice-quotas";
import { objectivePracticeKinds, questionKindLabels } from "../../../../shared/questions";
import { questionKindMeta, clampCustomMixRatios, practiceCounts, QuestionMixRecipeControl, type PracticeObjectiveKey } from "./studio-v2-shared";

interface QuotaInputsProps {
  target: PracticeTarget;
  onChange: (next: PracticeTarget) => void;
  disabled: boolean;
  point: string;
  available?: Record<string, number>;
  compact?: boolean;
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
  target, onChange, disabled, point, available, compact,
}: QuotaInputsProps) {
  const required = minimumCount(target.by_kind);
  const rest = target.total - required;
  const summary = rest > 0 ? `剩余 ${rest} 题自动分配`
    : target.total && rest < 0 ? `分项超出总数，按 ${required} 题计算`
    : `按分项合计 ${required} 题`;
  const limit = 20;

  const pool = target.pool_by_kind;
  const [minimum, setMinimum] = useState(false);
  const field = pool && !minimum ? "pool_by_kind" : "by_kind";
  const update = (key: "by_kind" | "pool_by_kind", kind: typeof objectivePracticeKinds[number], next: number) => {
    const counts = { ...target[key] };
    if (next) counts[kind] = next;
    else delete counts[kind];
    if (key === "pool_by_kind") {
      if (next < (target.by_kind[kind] ?? 0) || !minimumCount(counts)) return;
      onChange({ ...target, pool_by_kind: counts });
    } else {
      const updated = { ...target, by_kind: counts };
      if (pool && next > (pool[kind] ?? 0)) updated.pool_by_kind = { ...pool, [kind]: next };
      onChange(updated);
    }
  };

  if (compact) return (
    <div className="wf-quota" role="group" aria-label={point + "题型"}>
      <div className="wf-quota-head">
        {pool ? <div>
          <button type="button" aria-pressed={!minimum} onClick={() => setMinimum(false)}>备题数量</button>
          <button type="button" aria-pressed={minimum} onClick={() => setMinimum(true)}>每轮必抽</button>
        </div> : <b>每轮必抽</b>}
        <span>{field === "pool_by_kind" && pool ? `共备 ${minimumCount(pool)} 道，每轮抽 ${target.total} 道`
          : rest > 0 ? `其余 ${rest} 道随机抽取` : `每轮抽 ${required} 道`}</span>
      </div>
      <div className="wf-quota-grid">
        {objectivePracticeKinds.map(kind => {
          const meta = questionKindMeta(kind);
          const count = target[field]?.[kind] ?? 0;
          const min = field === "by_kind" ? 0 : Math.max(target.by_kind[kind] ?? 0, pool && minimumCount(pool) === count ? 1 : 0);
          const label = point + questionKindLabels[kind] + (field === "by_kind" ? "每轮必抽" : "备题数量");
          return <div key={kind}>
            <span title={`题库有 ${available?.[kind] ?? 0} 道`}><i style={{background:meta.colorVar}}/>{meta.shortLabel}</span>
            <div className="wf-adjust">
              <button type="button" aria-label={"减少" + label} disabled={disabled || count <= min} onClick={() => update(field,kind,count-1)}><Minus/></button>
              <input type="number" min={min} max={limit} aria-label={label} value={count}
                onFocus={e=>e.currentTarget.select()} disabled={disabled}
                onChange={e=>update(field,kind,boundedCount(e.target.value,limit))}/>
              <button type="button" aria-label={"增加" + label} disabled={disabled || count >= limit} onClick={() => update(field,kind,count+1)}><Plus/></button>
            </div>
          </div>;
        })}
      </div>
    </div>
  );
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
          update(fieldName, kind, boundedCount(e.currentTarget.value, limit));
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
