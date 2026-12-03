import { useMemo } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { TrendGranularity, TrendPoint } from "../assistant/types";

function formatShortDate(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function isMonday(iso: string): boolean {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return false;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1;
}

export function StackedDayBars({
  items,
  granularity,
  onSelectBucket,
}: {
  items: TrendPoint[];
  granularity: TrendGranularity;
  onSelectBucket?: (dateFrom: string, dateTo: string) => void;
}) {
  const { maxVal, yTicks, tickStep } = useMemo(() => {
    const totals = items.map((pt) => pt.learning + pt.inline + pt.practice);
    const max = Math.max(1, ...totals);
    const mid = Math.ceil(max / 2);
    const step = items.length <= 10 ? 1 : items.length <= 35 ? 5 : 10;
    return { maxVal: max, yTicks: [0, mid, max], tickStep: step };
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        暂无提问趋势数据。
      </div>
    );
  }

  const height = 168;
  const padTop = 14;
  const padBottom = 24;
  const padLeft = 34;
  const padRight = 10;
  const plotH = height - padTop - padBottom;
  const barGap = items.length > 45 ? 1 : 3;
  const slotW = Math.max(6, Math.min(28, 640 / Math.max(items.length, 1)));
  const viewW = Math.max(320, Math.round(padLeft + padRight + items.length * slotW));
  const barW = Math.max(4, slotW - barGap);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        role="group"
        aria-label={`提问趋势柱状图，共 ${items.length} 个${granularity === "week" ? "周" : "日"}区间`}
        viewBox={`0 0 ${viewW} ${height}`}
        className="h-44 w-full min-w-[320px] select-none"
      >
        {yTicks.map((tick) => {
          const y = padTop + plotH - (tick / maxVal) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={viewW - padRight}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={tick === 0 ? undefined : "2 3"}
                strokeWidth={1}
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill="var(--muted-foreground)"
                className="font-mono tabular-nums"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {items.map((pt, idx) => {
          const total = pt.learning + pt.inline + pt.practice;
          const x = padLeft + idx * slotW + (slotW - barW) / 2;
          const hLearn = (pt.learning / maxVal) * plotH;
          const hInline = (pt.inline / maxVal) * plotH;
          const hPrac = (pt.practice / maxVal) * plotH;
          const yPrac = padTop + plotH - hPrac;
          const yInline = yPrac - hInline;
          const yLearn = yInline - hLearn;
          const dateTo = granularity === "week" ? addDaysIso(pt.start, 6) : pt.start;
          const dateLabel =
            granularity === "week" ? `${pt.start} 至 ${dateTo}` : pt.start;
          const showTick =
            items.length > 60
              ? isMonday(pt.start)
              : idx === 0 || idx === items.length - 1 || idx % tickStep === 0;
          const interactive = Boolean(onSelectBucket && total > 0);

          return (
            <Tooltip key={pt.start}>
              <TooltipTrigger
                render={
                  <g
                    role={interactive ? "button" : "img"}
                    tabIndex={0}
                    aria-label={`${dateLabel}：共 ${total} 条提问（阅读 ${pt.learning}、随堂 ${pt.inline}、练习 ${pt.practice}），${pt.students} 名学生`}
                    className={
                      interactive
                        ? "cursor-pointer outline-none focus-visible:opacity-90"
                        : "outline-none"
                    }
                    onClick={() => {
                      if (interactive && onSelectBucket) onSelectBucket(pt.start, dateTo);
                    }}
                    onKeyDown={(e) => {
                      if (interactive && onSelectBucket && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        onSelectBucket(pt.start, dateTo);
                      }
                    }}
                  />
                }
              >
                <rect
                  x={padLeft + idx * slotW}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill="transparent"
                />
                {hPrac > 0 && (
                  <rect
                    x={x}
                    y={yPrac}
                    width={barW}
                    height={hPrac}
                    rx={1.5}
                    fill="var(--chart-3)"
                  />
                )}
                {hInline > 0 && (
                  <rect
                    x={x}
                    y={yInline}
                    width={barW}
                    height={hInline}
                    rx={1.5}
                    fill="var(--chart-2)"
                  />
                )}
                {hLearn > 0 && (
                  <rect
                    x={x}
                    y={yLearn}
                    width={barW}
                    height={hLearn}
                    rx={1.5}
                    fill="var(--chart-1)"
                  />
                )}
                {showTick && (
                  <text
                    x={x + barW / 2}
                    y={height - 6}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--muted-foreground)"
                    className="font-mono tabular-nums"
                  >
                    {formatShortDate(pt.start)}
                  </text>
                )}
              </TooltipTrigger>
              <TooltipContent>
                <p className="font-medium">{dateLabel}</p>
                <p className="mt-0.5 text-muted-foreground tabular-nums">
                  共 {total} 条 · {pt.students} 人（阅读 {pt.learning} · 随堂 {pt.inline} · 练习{" "}
                  {pt.practice}）
                </p>
                {interactive && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    点击查看当日提问原文
                  </p>
                )}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </svg>
    </div>
  );
}
