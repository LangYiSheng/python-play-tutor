import { cn } from "cn";
import { Check, Clock3 } from "lucide-react";
import type { ChapterPrepCheckItem } from "./chapter-prep-summary";

export interface ChapterPrepSegmentsProps {
  checks?: readonly ChapterPrepCheckItem[];
  doneCount?: number;
  percent?: number;
  variant?: "rail" | "header";
  onLocateTodo?: (key: string) => void;
  className?: string;
}

function segment(item: ChapterPrepCheckItem, title?: string) {
  return (
    <span
      key={item.key}
      data-prep-segment={item.key}
      data-segment-done={item.done ? "true" : "false"}
      title={title}
      aria-hidden="true"
      className={cn(
        "block h-[3px] rounded-full transition-colors duration-200",
        item.done
          ? "bg-[#3B7A57] dark:bg-[#529972]"
          : "bg-muted-foreground/18 dark:bg-muted-foreground/22",
      )}
    />
  );
}

export function ChapterPrepSegments({
  checks,
  doneCount,
  percent,
  variant = "rail",
  onLocateTodo,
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

  const progress = {
    role: "progressbar",
    "aria-valuemin": 0,
    "aria-valuemax": 6,
    "aria-valuenow": resolvedDone,
    "aria-label": ariaLabel,
  };

  if (variant === "rail") {
    return (
      <div {...progress} data-prep-segments="rail" className={cn("grid w-full grid-cols-6 gap-1", className)}>
        {items.map((item) =>
          segment(
            item,
            `${item.label}：${item.done ? "已就绪" : "待处理"}${item.detail ? `（${item.detail}）` : ""}`,
          ),
        )}
      </div>
    );
  }

  return (
    <div className={cn("@container", className)} data-prep-segments="header">
      {/* Keep controls outside the progressbar so assistive technology exposes them. */}
      <span {...progress} className="sr-only" />
      <ul
        aria-label="6 项备课检查清单"
        className="grid grid-cols-2 gap-x-1.5 gap-y-3 @min-[371px]:grid-cols-3 @min-[686px]:grid-cols-6"
      >
        {items.map((item) => {
          const todo = !item.done && item.todo?.actionKind && item.todo.actionLabel ? item.todo : null;
          const Icon = item.done ? Check : Clock3;
          const label = (
            <span
              className={cn(
                "flex items-center gap-[5px] pt-[5px] pb-0.5 text-[13px] leading-5 font-semibold @min-[796px]:text-sm",
                !item.done && "text-amber-800 dark:text-amber-400",
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn("size-[15px] shrink-0", item.done ? "text-[#3B7A57] dark:text-[#529972]" : "text-amber-700 dark:text-amber-400")}
              />
              {item.label}
            </span>
          );
          return (
            <li key={item.key} title={item.detail} aria-description={item.detail}>
              {todo && onLocateTodo ? (
                <button
                  type="button"
                  className="block w-full rounded-t text-left hover:bg-amber-50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:hover:bg-amber-950/40"
                  aria-label={`定位待办：${item.label}`}
                  onClick={() => onLocateTodo(todo.key)}
                >
                  {label}
                </button>
              ) : label}
              {segment(item)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
