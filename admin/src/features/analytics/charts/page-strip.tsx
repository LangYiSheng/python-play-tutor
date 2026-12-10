import { useEffect, useMemo, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PageHistogramPoint } from "../assistant/types";

function buildYTicks(maxVal: number): number[] {
  if (maxVal <= 1) return [0, 1];
  if (maxVal === 2) return [0, 1, 2];
  const mid = Math.ceil(maxVal / 2);
  return mid === maxVal ? [0, maxVal] : [0, mid, maxVal];
}

export function PageStrip({
  totalPages,
  points,
  selectedPage,
  onSelectPage,
}: {
  totalPages: number;
  points: PageHistogramPoint[];
  selectedPage?: number | null;
  onSelectPage?: (pageNo: number) => void;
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

  const { byPage, pageCount, maxQ, yTicks } = useMemo(() => {
    const map = new Map<number, PageHistogramPoint>();
    let maxPage = totalPages;
    let highest = 1;
    for (const pt of points) {
      map.set(pt.page_no, pt);
      if (pt.page_no > maxPage) maxPage = pt.page_no;
      if (pt.question_count > highest) highest = pt.question_count;
    }
    const count = Math.max(1, maxPage);
    return {
      byPage: map,
      pageCount: count,
      maxQ: highest,
      yTicks: buildYTicks(highest),
    };
  }, [totalPages, points]);

  const height = 172;
  const padTop = 30;
  const padBottom = 26;
  const padLeft = 36;
  const padRight = 16;
  const plotH = height - padTop - padBottom;
  const minSlotW = 6;
  const maxSlotW = 72;
  const maxBarW = 36;
  const availablePlotW = Math.max(240, containerWidth - padLeft - padRight);
  const slotW = Math.max(minSlotW, Math.min(maxSlotW, availablePlotW / pageCount));
  const contentW = Math.round(padLeft + padRight + pageCount * slotW);
  const viewW = Math.max(containerWidth, contentW);
  const barGap = slotW > 20 ? 12 : slotW > 10 ? 4 : slotW > 6 ? 2 : 1;
  const barW = Math.max(3, Math.min(maxBarW, slotW - barGap));
  const minLabelGap = slotW >= 44 ? 44 : 26;
  const tickStep = Math.max(1, Math.ceil(minLabelGap / slotW));
  const needsHorizontalScroll = contentW > containerWidth;

  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);

  return (
    <div className="space-y-2.5">
      <div
        data-slot="page-strip-legend"
        className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-[3px] bg-(--chart-1)"
            />
            <span>单页提问次数</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-(--chart-2)"
            />
            <span>高关注 / 热点提问页</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-0.5 w-3 shrink-0 rounded-full bg-muted-foreground/35"
            />
            <span>暂无提问</span>
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">单位：次提问</span>
      </div>

      <div ref={containerRef} className="w-full overflow-x-auto">
        <svg
          role="group"
          aria-label={`课件页码提问热度条带，共 ${pageCount} 页`}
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
            const y = padTop + plotH - (tick / maxQ) * plotH;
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
                  data-y-tick={tick}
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

          {pages.map((pno, idx) => {
            const data = byPage.get(pno);
            const qCount = data?.question_count ?? 0;
            const sCount = data?.student_count ?? 0;
            const slotX = padLeft + idx * slotW;
            const x = slotX + (slotW - barW) / 2;
            const barH = qCount > 0 ? Math.max(4, (qCount / maxQ) * plotH) : 0;
            const y = padTop + plotH - barH;
            const active = selectedPage === pno;
            const isHotspot = qCount > 0 && (sCount >= 2 || qCount === maxQ);
            const showValueLabel =
              qCount > 0 && (slotW >= 18 || active || qCount === maxQ);
            const showTick =
              pno === 1 || pno === pageCount || pno % tickStep === 0;
            const tickLabel =
              slotW >= 44 ? `第 ${pno} 页` : slotW >= 20 ? `P${pno}` : String(pno);
            const interactive = Boolean(onSelectPage && qCount > 0);
            const dotCy = Math.max(18, y - 6);
            const valueY = isHotspot ? Math.max(10, dotCy - 7) : Math.max(10, y - 6);

            return (
              <Tooltip key={pno}>
                <TooltipTrigger
                  render={
                    <g
                      data-page-bar={pno}
                      role={interactive ? "button" : "img"}
                      tabIndex={interactive ? 0 : -1}
                      aria-label={`第 ${pno} 页：提问 ${qCount} 次，${sCount} 名学生`}
                      className={
                        interactive
                          ? "group/slot cursor-pointer outline-none"
                          : "group/slot outline-none"
                      }
                      onClick={() => {
                        if (interactive && onSelectPage) onSelectPage(pno);
                      }}
                      onKeyDown={(e) => {
                        if (interactive && onSelectPage && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          onSelectPage(pno);
                        }
                      }}
                    />
                  }
                >
                  <rect
                    x={slotX + 0.5}
                    y={padTop}
                    width={Math.max(1, slotW - 1)}
                    height={plotH}
                    rx={3}
                    fill="var(--muted)"
                    className="opacity-0 transition-opacity duration-150 group-hover/slot:opacity-45 motion-reduce:transition-none"
                  />
                  {qCount > 0 ? (
                    <>
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={barW >= 10 ? 2.5 : 1}
                        fill={active ? "var(--primary)" : "var(--chart-1)"}
                      />
                      {isHotspot && (
                        <circle
                          data-hotspot-dot={pno}
                          cx={x + barW / 2}
                          cy={dotCy}
                          r={Math.min(3, Math.max(1.8, barW / 5))}
                          fill="var(--chart-2)"
                        />
                      )}
                      {showValueLabel && (
                        <text
                          data-page-value={pno}
                          x={x + barW / 2}
                          y={valueY}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={600}
                          fill={active ? "var(--foreground)" : "var(--muted-foreground)"}
                          className="font-mono tabular-nums"
                        >
                          {qCount}
                        </text>
                      )}
                    </>
                  ) : (
                    <rect
                      x={x}
                      y={padTop + plotH - 2}
                      width={barW}
                      height={2}
                      rx={1}
                      fill="var(--muted-foreground)"
                      fillOpacity={0.28}
                    />
                  )}
                  {showTick && (
                    <text
                      x={x + barW / 2}
                      y={height - 7}
                      textAnchor="middle"
                      fontSize={9.5}
                      fill="var(--muted-foreground)"
                      className="font-mono tabular-nums"
                    >
                      {tickLabel}
                    </text>
                  )}
                </TooltipTrigger>
                <TooltipContent>
                  <p className="font-medium">
                    第 {pno} 页{isHotspot ? " · 高关注热点页" : ""}
                  </p>
                  <p className="mt-0.5 text-muted-foreground tabular-nums">
                    {qCount > 0
                      ? `提问 ${qCount} 次 · ${sCount} 名学生`
                      : "暂无提问记录"}
                  </p>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
