import { useMemo } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { PageHistogramPoint } from "../assistant/types";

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
  const { byPage, pageCount, maxQ, tickStep } = useMemo(() => {
    const map = new Map<number, PageHistogramPoint>();
    let maxPage = totalPages;
    let highest = 1;
    for (const pt of points) {
      map.set(pt.page_no, pt);
      if (pt.page_no > maxPage) maxPage = pt.page_no;
      if (pt.question_count > highest) highest = pt.question_count;
    }
    const count = Math.max(1, maxPage);
    const step = count > 120 ? 10 : count > 40 ? 5 : count > 15 ? 2 : 1;
    return { byPage: map, pageCount: count, maxQ: highest, tickStep: step };
  }, [totalPages, points]);

  const height = 132;
  const padTop = 16;
  const padBottom = 22;
  const padX = 12;
  const plotH = height - padTop - padBottom;
  const slotW = Math.max(4, Math.min(18, 680 / pageCount));
  const barW = Math.max(2, slotW - (slotW > 6 ? 2 : 1));
  const viewW = Math.max(320, Math.round(padX * 2 + pageCount * slotW));

  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        role="group"
        aria-label={`课件页码提问热度条带，共 ${pageCount} 页`}
        viewBox={`0 0 ${viewW} ${height}`}
        className="h-36 w-full min-w-[320px] select-none"
      >
        <line
          x1={padX}
          x2={viewW - padX}
          y1={padTop + plotH}
          y2={padTop + plotH}
          stroke="var(--border)"
          strokeWidth={1}
        />

        {pages.map((pno, idx) => {
          const data = byPage.get(pno);
          const qCount = data?.question_count ?? 0;
          const sCount = data?.student_count ?? 0;
          const x = padX + idx * slotW + (slotW - barW) / 2;
          const barH = qCount > 0 ? Math.max(4, (qCount / maxQ) * plotH) : 0;
          const y = padTop + plotH - barH;
          const active = selectedPage === pno;
          const showTick =
            pno === 1 || pno === pageCount || pno % tickStep === 0;
          const interactive = Boolean(onSelectPage && qCount > 0);

          return (
            <Tooltip key={pno}>
              <TooltipTrigger
                render={
                  <g
                    data-page-bar={pno}
                    role={interactive ? "button" : "img"}
                    tabIndex={interactive ? 0 : -1}
                    aria-label={`第 ${pno} 页：提问 ${qCount} 次，${sCount} 名学生`}
                    className={interactive ? "cursor-pointer outline-none" : "outline-none"}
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
                  x={padX + idx * slotW}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill="transparent"
                />
                {qCount > 0 ? (
                  <>
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={barH}
                      rx={1}
                      fill={active ? "var(--primary)" : "var(--chart-1)"}
                    />
                    {sCount > 0 && (
                      <circle
                        cx={x + barW / 2}
                        cy={Math.max(4, y - 4)}
                        r={Math.min(2.5, Math.max(1.5, barW / 2))}
                        fill="var(--chart-2)"
                      />
                    )}
                  </>
                ) : (
                  <rect
                    x={x}
                    y={padTop + plotH - 1.5}
                    width={barW}
                    height={1.5}
                    fill="var(--muted)"
                  />
                )}
                {showTick && (
                  <text
                    x={x + barW / 2}
                    y={height - 6}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill="var(--muted-foreground)"
                    className="font-mono tabular-nums"
                  >
                    {pno}
                  </text>
                )}
              </TooltipTrigger>
              <TooltipContent>
                <p className="font-medium">第 {pno} 页</p>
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
  );
}
