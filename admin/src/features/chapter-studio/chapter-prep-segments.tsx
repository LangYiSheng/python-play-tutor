import { cn } from "cn";
import type { ChapterPrepCheckItem } from "./chapter-prep-summary";

const FALLBACK_CHECKS: readonly ChapterPrepCheckItem[] = [
  { key: "deck", label: "课件就绪", done: false, detail: "尚未导入 PPT / PDF 课件", stage: 1 },
  { key: "script", label: "讲稿梳理", done: false, detail: "待导入课件", stage: 1 },
  { key: "audio", label: "语音配音", done: false, detail: "待导入课件", stage: 1 },
  { key: "inserted", label: "随堂测试", done: false, detail: "待导入课件", stage: 1 },
  { key: "practice", label: "闯关练习", done: false, detail: "尚未创建闯关练习", stage: 2 },
  { key: "assessment", label: "章末测验", done: false, detail: "尚未创建章末测验", stage: 2 },
];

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
  const items = checks && checks.length === 6 ? checks : FALLBACK_CHECKS;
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
            "rounded-full transition-colors duration-200",
            isHeader
              ? cn(
                  "h-[3px]",
                  item.done
                    ? "bg-[#C8C4BC] dark:bg-foreground/25"
                    : "bg-[#B4691F] dark:bg-amber-500",
                )
              : cn(
                  "h-1.5",
                  item.done
                    ? "bg-slate-400/75 dark:bg-slate-500/80"
                    : resolvedDone === 0
                      ? "bg-muted-foreground/20"
                      : "bg-[#BE5A32] dark:bg-[#d97752]",
                ),
          )}
        />
      ))}
    </div>
  );
}
