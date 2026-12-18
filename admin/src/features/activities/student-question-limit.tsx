import { useState } from "react";
import { Input } from "@/components/ui/input";
import type { PracticeGoal } from "@/lib/types";
import { minimumCount } from "./practice-quotas";

interface Props {
  value?: number;
  goals: readonly PracticeGoal[];
  onChange: (value: number) => void;
}

export function StudentQuestionLimit({ value = 40, goals, onChange }: Props) {
  const [empty, setEmpty] = useState(false);
  const total = goals.reduce((n, g) => n + Math.max(g.total, minimumCount(g.by_kind)), 0);
  const cap = Math.floor(total * value / 100);
  return (
    <div className="space-y-1 rounded-md border bg-muted/20 px-3 py-2">
      <label className="flex items-center justify-between gap-2 text-sm font-medium">
        学生题占比上限
        <span className="flex items-center gap-1.5">
          <Input
            aria-label="学生题占比上限"
            className="h-7 w-20 text-right tabular-nums"
            type="number"
            min={0}
            max={100}
            step={1}
            value={empty ? "" : value}
            onChange={(e) => {
              setEmpty(e.target.value === "");
              onChange(Math.max(0, Math.min(100, Math.trunc(Number(e.target.value)))));
            }}
            onBlur={() => setEmpty(false)}
          />
          %
        </span>
      </label>
      <p aria-live="polite" className="text-xs text-muted-foreground">
        {total ? `每轮 ${total} 道基础题，学生题最多 ${cap} 道` : "按每轮基础题总数向下取整"}
        {value > 0 && cap > 0 ? "，不足时用常规题补齐。" : "。"}
      </p>
    </div>
  );
}
