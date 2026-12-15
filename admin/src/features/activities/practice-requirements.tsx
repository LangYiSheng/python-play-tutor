import { X } from "lucide-react";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { objectivePracticeKinds, questionKindLabels } from "../../../../shared/questions";
import { minimumCount, type PracticeTarget } from "./practice-quotas";

interface Props {
  target: PracticeTarget;
  onChange: (next: PracticeTarget) => void;
  available?: Partial<Record<string, number>>;
  disabled?: boolean;
  scope?: string;
  limit?: number;
  fixed?: boolean;
}

/** Only explicitly chosen constraints occupy rows. Zero while editing keeps the field focused. */
export function PracticeRequirements({ target, onChange, available, disabled, scope = "", limit = 500, fixed }: Props) {
  const { total, by_kind: counts } = target;
  const specified = objectivePracticeKinds.filter(kind => counts[kind] !== undefined);
  const other = objectivePracticeKinds.filter(kind => counts[kind] === undefined);
  const required = minimumCount(counts);
  const excess = total > 0 && required > total;
  return <div className="min-w-0 space-y-2 text-xs">
    {fixed && <label className="flex items-center justify-between gap-2 text-sm">
      题单总题数
      <Input type="number" min={0} max={limit} className="h-8 w-20 text-center" value={total || ""}
        placeholder="按分项" disabled={disabled}
        onChange={e => onChange({ ...target, total: Math.max(0, Math.min(limit, Math.floor(Number(e.target.value)))) })}/>
    </label>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={excess ? "text-destructive" : "text-muted-foreground"}>
        {excess ? "分项超出总数，实际按 " + required + " 题计算" :
          required === 0 ? "智能分配" : total > required ? "剩余 " + (total - required) + " 题自动分配" : "按分项合计 " + required + " 题"}
      </span>
      {other.length > 0 && <SelectField
        aria-label={scope + "添加题型要求"} placeholder="添加题型要求" value="" disabled={disabled}
        className="h-8 w-auto max-w-full text-xs"
        onValueChange={kind => onChange({ ...target, by_kind: { ...counts, [kind]: 1 } })}
      >
        {other.map(kind => <option key={kind} value={kind}>{questionKindLabels[kind]}</option>)}
      </SelectField>}
    </div>
    {specified.map(kind => {
      const value = counts[kind] ?? 0, ready = available?.[kind] ?? 0;
      const label = questionKindLabels[kind];
      return <div key={kind} className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label className="flex flex-1 items-center justify-between gap-2 whitespace-nowrap">
          {label}至少
          <Input aria-label={scope + label + "至少"} type="number" min={0} max={limit}
            className="h-7 w-16 text-center text-xs" value={value || ""} placeholder="0" disabled={disabled}
            onChange={e => onChange({ ...target, by_kind: { ...counts, [kind]: Math.max(0, Math.min(limit, Math.floor(Number(e.target.value)))) } })}/>
        </label>
        <Button type="button" size="icon-xs" variant="ghost" aria-label={scope + "移除" + label + "要求"} disabled={disabled}
          onClick={() => {
            const next = { ...counts };
            delete next[kind];
            onChange({ ...target, by_kind: next });
          }}><X aria-hidden="true"/></Button>
        {available && ready < value && <span className="text-destructive">可用 {ready} 题，还缺 {value - ready} 题</span>}
      </div>;
    })}
  </div>;
}
