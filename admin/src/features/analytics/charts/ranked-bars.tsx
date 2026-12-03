import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface RankedBarItem {
  key: string;
  label: string;
  sublabel?: string;
  value: number;
  valueLabel: string;
  meta?: string;
  color?: string;
  active?: boolean;
  onClick?: () => void;
}

export function RankedBars({
  items,
  ariaLabel,
  emptyText = "暂无分布数据。",
}: {
  items: RankedBarItem[];
  ariaLabel: string;
  emptyText?: string;
}) {
  if (items.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>;
  }
  const maxVal = Math.max(1, ...items.map((item) => item.value));

  return (
    <ul aria-label={ariaLabel} className="space-y-1.5">
      {items.map((item) => {
        const pct = Math.max(0, Math.min(100, (item.value / maxVal) * 100));
        const body = (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-1.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="truncate font-medium text-foreground">
                        {item.label}
                      </span>
                    }
                  />
                  <TooltipContent className="max-w-sm">
                    <p className="font-medium">{item.label}</p>
                    {item.sublabel && (
                      <p className="mt-0.5 text-muted-foreground">{item.sublabel}</p>
                    )}
                  </TooltipContent>
                </Tooltip>
                {item.sublabel && (
                  <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
                    {item.sublabel}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                <span className="font-semibold text-foreground">{item.valueLabel}</span>
                {item.meta && <span className="text-muted-foreground">{item.meta}</span>}
              </div>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              {pct > 0 && (
                <div
                  className="h-full rounded-full transition-all duration-300 motion-reduce:transition-none"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: item.color ?? "var(--chart-1)",
                  }}
                />
              )}
            </div>
          </div>
        );

        return (
          <li key={item.key}>
            {item.onClick ? (
              <button
                type="button"
                aria-pressed={item.active}
                onClick={item.onClick}
                className={`w-full rounded-md px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
                  item.active ? "bg-primary/10 ring-1 ring-primary/40" : "hover:bg-muted/40"
                }`}
              >
                {body}
              </button>
            ) : (
              <div className="rounded-md px-2 py-1.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
