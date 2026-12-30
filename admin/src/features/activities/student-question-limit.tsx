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
    <label
      className="inline-flex h-8 shrink-0 items-center gap-2 text-sm"
      title={total ? `每轮 ${total} 道基础题，学生题最多 ${cap} 道` : "按每轮基础题总数向下取整"}
    >
      学生题上限
      <span className="relative flex items-center">
      <Input
        aria-label="学生题占比上限"
        className="h-8 w-17 appearance-none bg-muted/50 pr-6 pl-1.5 text-center tabular-nums shadow-none [&::-webkit-inner-spin-button]:appearance-none"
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
        <span className="pointer-events-none absolute right-2 text-xs text-muted-foreground">%</span>
      </span>
    </label>
  );
}
