import { useEffect, useMemo, useRef, useState } from "react";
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

function buildYTicks(maxVal: number): number[] {
  if (maxVal <= 1) return [0, 1];
  if (maxVal === 2) return [0, 1, 2];
  const mid = Math.ceil(maxVal / 2);
  return mid === maxVal ? [0, maxVal] : [0, mid, maxVal];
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(720);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const sync = (w: number) => {
      if (w > 0) setContainerWidth(Math.max(320, Math.floor(w)));
    };
    sync(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const nextW = entries[0]?.contentRect.width;
      if (nextW && nextW > 0) sync(nextW);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { maxVal, yTicks } = useMemo(() => {
    const totals = items.map((pt) => pt.learning + pt.inline + pt.practice);
    const max = Math.max(1, ...totals);
    return { maxVal: max, yTicks: buildYTicks(max) };
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        暂无提问趋势数据。
      </div>
    );
  }

  const height = 180;
  const padTop = 22;
  const padBottom = 26;
  const padLeft = 36;
  const padRight = 16;
  const plotH = height - padTop - padBottom;
  const minSlotW = 10;
  const maxSlotW = 84;
  const maxBarW = 32;
  const availablePlotW = Math.max(240, containerWidth - padLeft - padRight);
  const slotW = Math.max(minSlotW, Math.min(maxSlotW, availablePlotW / items.length));
  const contentW = Math.round(padLeft + padRight + items.length * slotW);
  const viewW = Math.max(containerWidth, contentW);
  const barGap = slotW > 18 ? 8 : slotW > 10 ? 3 : 2;
  const barW = Math.max(4, Math.min(maxBarW, slotW - barGap));
  const tickStep = Math.max(1, Math.ceil(44 / slotW));
  const needsHorizontalScroll = contentW > containerWidth;

  return (
    <div ref={containerRef} className="w-full overflow-x-auto">
      <svg
        role="group"
        aria-label={`提问趋势柱状图，共 ${items.length} 个${granularity === "week" ? "周" : "日"}区间`}
        width={viewW}
        height={height}
        viewBox={`0 0 ${viewW} ${height}`}
        preserveAspectRatio="xMinYMid meet"
        style={{
          width: needsHorizontalScroll ? `${viewW}px` : "100%",
          height: `${height}px`,
        }}
        className="block select-none"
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
                strokeOpacity={tick === 0 ? 1 : 0.75}
                strokeWidth={1}
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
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
          const slotX = padLeft + idx * slotW;
          const x = slotX + (slotW - barW) / 2;
          const hLearn = (pt.learning / maxVal) * plotH;
          const hInline = (pt.inline / maxVal) * plotH;
          const hPrac = (pt.practice / maxVal) * plotH;
          const yPrac = padTop + plotH - hPrac;
          const yInline = yPrac - hInline;
          const yLearn = yInline - hLearn;
          const topY = Math.min(yLearn, yInline, yPrac);
          const dateTo = granularity === "week" ? addDaysIso(pt.start, 6) : pt.start;
          const dateLabel =
            granularity === "week" ? `${pt.start} 至 ${dateTo}` : pt.start;
          const showTick =
            items.length > 60
              ? isMonday(pt.start)
              : idx === 0 || idx === items.length - 1 || idx % tickStep === 0;
          const interactive = Boolean(onSelectBucket && total > 0);
          const showValueLabel = total > 0 && slotW >= 24;

          return (
            <Tooltip key={pt.start}>
              <TooltipTrigger
                render={
                  <g
                    role={interactive ? "button" : "img"}
                    tabIndex={interactive ? 0 : undefined}
                    aria-label={`${dateLabel}：共 ${total} 条提问（阅读 ${pt.learning}、随堂 ${pt.inline}、练习 ${pt.practice}），${pt.students} 名学生`}
                    className={
                      interactive
                        ? "group/slot cursor-pointer outline-none"
                        : "group/slot"
                    }
                    onClick={
                      interactive && onSelectBucket
                        ? () => onSelectBucket(pt.start, dateTo)
                        : undefined
                    }
                    onKeyDown={
                      interactive && onSelectBucket
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectBucket(pt.start, dateTo);
                            }
                          }
                        : undefined
                    }
                  />
                }
              >
                <rect
                  x={slotX + 1}
                  y={padTop}
                  width={Math.max(1, slotW - 2)}
                  height={plotH}
                  rx={3}
                  fill="var(--muted)"
                  className={
                    interactive
                      ? "opacity-0 transition-opacity duration-150 group-hover/slot:opacity-45 group-focus-visible/slot:opacity-55 motion-reduce:transition-none"
                      : "opacity-0 transition-opacity duration-150 group-hover/slot:opacity-45 motion-reduce:transition-none"
                  }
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
                {showValueLabel && (
                  <text
                    x={x + barW / 2}
                    y={Math.max(11, topY - 5)}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={500}
                    fill="var(--muted-foreground)"
                    className="font-mono tabular-nums"
                  >
                    {total}
                  </text>
                )}
                {showTick && (
                  <text
                    x={x + barW / 2}
                    y={height - 7}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--muted-foreground)"
                    className="font-mono tabular-nums"
                  >
                    {formatShortDate(pt.start)}
                  </text>
                )}
                {interactive && (
                  <rect
                    data-slot="trend-focus-ring"
                    x={slotX + 1}
                    y={padTop + 1}
                    width={Math.max(2, slotW - 2)}
                    height={Math.max(2, plotH - 2)}
                    rx={4}
                    fill="none"
                    stroke="var(--primary)"
                    strokeWidth={2}
                    className="pointer-events-none opacity-0 transition-opacity duration-150 group-focus-visible/slot:opacity-100 motion-reduce:transition-none"
                  />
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
