import { Fragment } from "react";
import {
  ChartContainer,
  type ChartConfig,
  type DistributionBin,
} from "@/components/ui/chart";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function ScoreDistributionChart({
  bins,
  total,
  dividerAfterKey,
  leftGroupLabel,
  rightGroupLabel = "已判分数段",
  className,
}: {
  bins: DistributionBin[];
  total: number;
  dividerAfterKey?: string;
  leftGroupLabel?: string;
  rightGroupLabel?: string;
  className?: string;
}) {
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const config: ChartConfig = Object.fromEntries(
    bins.map((b) => [b.key, { label: b.label, color: b.color }]),
  );

  const resolvedDividerAfterKey =
    dividerAfterKey ??
    (bins.some((b) => b.key === "pending") ? "pending" : "missing");
  const dividerIndex = resolvedDividerAfterKey
    ? bins.findIndex((b) => b.key === resolvedDividerAfterKey)
    : -1;
  const hasDivider = dividerIndex >= 0 && dividerIndex < bins.length - 1;
  const leftCount = hasDivider ? dividerIndex + 1 : bins.length;
  const rightCount = hasDivider ? bins.length - leftCount : 0;
  const resolvedLeftGroupLabel =
    leftGroupLabel ?? (leftCount > 1 ? "未出分" : "未参与");

  const gridTemplateColumns = hasDivider
    ? `repeat(${leftCount}, minmax(0, 1fr)) auto repeat(${rightCount}, minmax(0, 1fr))`
    : `repeat(${Math.max(1, bins.length)}, minmax(0, 1fr))`;

  return (
    <ChartContainer config={config} className={className}>
      {hasDivider && (
        <div
          aria-hidden="true"
          style={{ gridTemplateColumns }}
          className="grid items-center gap-1.5 text-[11px] text-muted-foreground sm:gap-2"
        >
          <span
            data-slot="distribution-left-group"
            style={{ gridColumn: `span ${leftCount} / span ${leftCount}` }}
            className="text-center"
          >
            {resolvedLeftGroupLabel}
          </span>
          <span className="mx-1 w-0" />
          <span
            data-slot="distribution-right-group"
            style={{ gridColumn: `span ${rightCount} / span ${rightCount}` }}
            className="text-center"
          >
            {rightGroupLabel}
          </span>
        </div>
      )}

      <div
        role="list"
        aria-label="成绩分数段分布"
        style={{ gridTemplateColumns }}
        className="grid h-44 items-end gap-1.5 pt-3 sm:gap-2"
      >
        {bins.map((bin, idx) => {
          const heightPct =
            bin.count > 0 ? Math.max(8, (bin.count / maxCount) * 100) : 0;
          const sharePct = total > 0 ? Math.round((bin.count / total) * 100) : 0;
          const isDividerAfter = hasDivider && idx === dividerIndex;

          return (
            <Fragment key={bin.key}>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <div
                      role="listitem"
                      tabIndex={0}
                      aria-label={`${bin.label}：${bin.count} 人`}
                      className="group flex h-full flex-col items-center justify-end gap-1.5 rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  }
                >
                  <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                    {bin.count}
                  </span>
                  <div className="flex h-28 w-full max-w-12 items-end overflow-hidden rounded-t-md bg-muted/60">
                    <div
                      className="w-full rounded-t-md transition-all duration-300 group-hover:opacity-85 motion-reduce:transition-none"
                      style={{
                        height: `${heightPct}%`,
                        backgroundColor: bin.color,
                      }}
                    />
                  </div>
                  <span className="text-center text-[11px] leading-tight whitespace-nowrap text-muted-foreground">
                    {bin.label}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  <p className="font-medium">
                    {bin.label}：{bin.count} 人（{sharePct}%）
                  </p>
                  {bin.detail && (
                    <p className="mt-0.5 text-muted-foreground">{bin.detail}</p>
                  )}
                </TooltipContent>
              </Tooltip>

              {isDividerAfter && (
                <div
                  data-slot="distribution-divider"
                  aria-hidden="true"
                  className="mx-1 my-2 w-0 self-stretch border-l border-dashed border-muted-foreground/35"
                />
              )}
            </Fragment>
          );
        })}
      </div>
    </ChartContainer>
  );
}
