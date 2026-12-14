import { cn } from "cn";
import type { ChapterPrepCheckItem } from "./chapter-prep-summary";

export interface ChapterPrepSegmentsProps {
  checks?: readonly ChapterPrepCheckItem[];
  doneCount?: number;
  percent?: number;
  variant?: "rail" | "header";
  className?: string;
}

export function ChapterPrepSegments({
  checks,
  doneCount,
  percent,
  variant = "rail",
  className,
}: ChapterPrepSegmentsProps) {
  if (!checks || checks.length !== 6) {
    return <div className="h-[3px] bg-muted" aria-label="备课进度暂不可用" />;
  }
  const items = checks;
  const resolvedDone = doneCount ?? items.filter((item) => item.done).length;
  const resolvedPercent = percent ?? Math.round((resolvedDone / 6) * 100);
  const pendingLabels = items.filter((item) => !item.done).map((item) => item.label);
  const ariaLabel =
    pendingLabels.length === 0
      ? "6 项备课检查：6/6 就绪（100%）"
      : `6 项备课检查：${resolvedDone}/6 就绪（${resolvedPercent}%） · 待办：${pendingLabels.join("、")}`;

  const isHeader = variant === "header";

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={6}
      aria-valuenow={resolvedDone}
      aria-label={ariaLabel}
      data-prep-segments={variant}
      className={cn(
        "grid w-full grid-cols-6",
        isHeader ? "gap-1.5" : "gap-1",
        className,
      )}
    >
      {items.map((item) => (
        <span
          key={item.key}
          data-prep-segment={item.key}
          data-segment-done={item.done ? "true" : "false"}
          title={`${item.label}：${item.done ? "已就绪" : "待处理"}${item.detail ? `（${item.detail}）` : ""}`}
          className={cn(
            "h-[3px] rounded-full transition-colors duration-200",
            item.done
              ? "bg-[#3B7A57] dark:bg-[#529972]"
              : "bg-muted-foreground/18 dark:bg-muted-foreground/22",
          )}
        />
      ))}
    </div>
  );
}
