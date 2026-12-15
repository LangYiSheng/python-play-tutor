import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fixedPracticePresets, fixedPreset, minimumCount, type PracticeTarget } from "@/features/activities/practice-quotas";
import { objectivePracticeKinds, questionKindLabels } from "../../../../shared/questions";
import type { QuotaRowView } from "./wizard-v2-shared-ui";

interface QuotaInputsProps {
  target: PracticeTarget;
  onChange: (next: PracticeTarget) => void;
  disabled: boolean;
  point?: string;
  available?: Record<string, number>;
  rows?: readonly QuotaRowView[];
  generating?: boolean;
}

function boundedCount(raw: string, max: number) {
  return Math.max(0, Math.min(max, Math.floor(Number(raw) || 0)));
}

function FixedDistribution({ target, onChange, disabled }: Pick<QuotaInputsProps, "target" | "onChange" | "disabled">) {
  const name = useId();
  const selected = fixedPreset(target);
  const required = minimumCount(target.by_kind);
  return (
    <fieldset className="min-w-0 space-y-1.5" disabled={disabled}>
      <legend className="font-medium">题型预设</legend>
      <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="固定题单题型预设">
        {fixedPracticePresets.map((preset) => (
          <label key={preset.key} className={preset.key === "inventory" ? "relative col-span-2" : "relative"}>
            <input type="radio" className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
              name={name} checked={selected.key === preset.key}
              value={preset.key} onChange={() => onChange({ ...target, preset: preset.key })} />
            <span className="flex min-h-7 items-center justify-center rounded-md border px-1 py-1 text-muted-foreground peer-hover:bg-muted peer-checked:border-primary peer-checked:bg-muted peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
              {preset.label}
            </span>
          </label>
        ))}
      </div>
      <p className="leading-relaxed text-muted-foreground">{selected.hint}</p>
      <div className="flex items-center justify-between gap-1 border-t pt-1.5">
        <span className="font-medium">手动设置最低数（可选）</span>
        <Button type="button" variant="ghost" size="xs" disabled={!required || disabled}
          onClick={() => onChange({ ...target, by_kind: {} })}>清空最低数</Button>
      </div>
    </fieldset>
  );
}

/** The same six minimum counts apply to a fixed paper or to one knowledge point. */
export function PracticeQuotaInputs({
  target, onChange, disabled, point, available, rows, generating,
}: QuotaInputsProps) {
  const required = minimumCount(target.by_kind);
  const rest = target.total - required;
  const summary = rest > 0 ? `剩余 ${rest} 题自动分配`
    : target.total && rest < 0 ? `分项超出总数，按 ${required} 题计算`
    : `按分项合计 ${required} 题`;
  const limit = rows ? 500 : 20;

  const inputs = objectivePracticeKinds.map((kind) => {
    const label = questionKindLabels[kind];
    const value = target.by_kind[kind] ?? 0;
    const row = rows?.find((r) => r.slot === kind);
    const ready = available?.[kind] ?? 0;
    const field = (
      <Input
        aria-label={(point ?? "") + label + "至少"}
        type="number" min={0} max={limit} disabled={disabled}
        value={value || ""} placeholder="0"
        className="h-7 min-w-0 bg-background px-1.5 text-center text-xs tabular-nums"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const next = boundedCount(e.currentTarget.value, limit);
          const by_kind = { ...target.by_kind };
          if (next) by_kind[kind] = next;
          else delete by_kind[kind];
          onChange({ ...target, by_kind });
        }}
      />
    );
    if (rows) {
      return (
        <label key={kind} className="grid grid-cols-[1fr_3.5rem_2.75rem_2.75rem] items-center gap-1 tabular-nums">
          <span>{label}</span>
          {field}
          <span className="text-center">{row?.need ?? 0}</span>
          <span className={row?.gap && !generating ? "text-center font-semibold text-primary" : "text-center text-muted-foreground"}>
            {generating ? "—" : (row?.gap ?? 0)}
          </span>
        </label>
      );
    }
    return (
      <label key={kind} className="grid min-w-0 gap-1">
        <span className="whitespace-nowrap">{label}</span>
        {field}
        {ready < value && <span className="text-[11px] text-amber-700 dark:text-amber-300">可用 {ready} 题</span>}
      </label>
    );
  });

  if (!rows) {
    return (
      <div className="space-y-1.5 px-2 pb-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-3">
          <span className="font-medium">每轮各题型至少</span>
          <span className={target.total && rest < 0 ? "text-destructive" : "text-muted-foreground"}>{summary}</span>
        </div>
        <div className="grid grid-cols-3 gap-2 lg:grid-cols-6">{inputs}</div>
      </div>
    );
  }
  return (
    <div className="space-y-2 text-xs">
      <label className="flex items-center justify-between gap-2 text-sm font-medium">
        题单总题数
        <Input type="number" min={0} max={limit} className="h-8 w-20 text-center"
          value={target.total || ""} placeholder="按分项" disabled={disabled}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onChange({ ...target, total: boundedCount(e.currentTarget.value, limit) })}
        />
      </label>
      <FixedDistribution target={target} onChange={onChange} disabled={disabled} />
      <div className="grid grid-cols-[1fr_3.5rem_2.75rem_2.75rem] gap-1 text-center text-muted-foreground">
        <span className="text-left">题型</span><span>至少</span><span>目标</span><span>待补</span>
      </div>
      <div className="space-y-1">{inputs}</div>
      <p className={required > 500 || (target.total && rest < 0) ? "text-destructive" : "text-muted-foreground"}>
        {required > 500 ? "题单最多 500 题，请减少分项数量。"
          : rest > 0 ? (required ? "优先保留最低数，剩余 " + rest + " 题按预设分配" : "按预设分配 " + rest + " 题")
          : required > 0 && rest === 0 ? "最低数已占满题单，预设只分配剩余题位。"
          : summary}
      </p>
      {rest > 0 && !required && rows.some(row => row.avail) && !rows.some(row => row.need && row.avail) && (
        <p className="text-xs text-muted-foreground">
          本章可用题与当前题型不匹配。可切换到「按题库分布」抽题，或由 AI 按当前目标出题。
        </p>
      )}
    </div>
  );
}
