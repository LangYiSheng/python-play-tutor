import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatRate } from "../types";

export type RateBand = 0 | 1 | 2 | 3 | 4 | null;

export const RATE_BAND_COLORS: readonly string[] = [
  "var(--chart-5)",
  "color-mix(in oklch, var(--chart-5) 50%, #f59e0b)",
  "#f59e0b",
  "color-mix(in oklch, #f59e0b 40%, var(--chart-4))",
  "var(--chart-4)",
];

/** High-contrast foreground inks (WCAG AA ≥ 4.5:1) paired with solid star fills. */
export const RATE_BAND_FOREGROUNDS: readonly string[] = [
  "#ffffff",
  "#09090b",
  "#09090b",
  "#09090b",
  "#09090b",
];

export function rateBandForeground(band: RateBand): string {
  return band === null ? "var(--foreground)" : RATE_BAND_FOREGROUNDS[band];
}

export function rateBandSolidFill(band: RateBand, fallbackColor: string): string {
  if (band === 0) return "color-mix(in oklch, var(--chart-5) 82%, #18181b)";
  return fallbackColor;
}

export const RATE_BAND_LABELS: readonly string[] = [
  "< 40%",
  "40–59%",
  "60–74%",
  "75–89%",
  "≥ 90%",
];

export function rateBandIndex(rate: number | null | undefined): RateBand {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return null;
  if (rate < 40) return 0;
  if (rate < 60) return 1;
  if (rate < 75) return 2;
  if (rate < 90) return 3;
  return 4;
}

export function rateBandColor(rate: number | null | undefined): string {
  const band = rateBandIndex(rate);
  return band === null ? "var(--muted)" : RATE_BAND_COLORS[band];
}

export function rateBadgeClass(rate: number | null | undefined): string {
  const band = rateBandIndex(rate);
  if (band === null) return "border-border bg-muted/50 text-muted-foreground";
  if (band === 0) return "border-destructive/40 bg-destructive/10 text-destructive";
  if (band === 1) {
    return "border-orange-400/60 bg-orange-50 text-orange-800 dark:bg-orange-950/30 dark:text-orange-200";
  }
  if (band === 2) {
    return "border-amber-400/60 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200";
  }
  if (band === 3) {
    return "border-lime-500/50 bg-lime-50 text-lime-800 dark:bg-lime-950/30 dark:text-lime-200";
  }
  return "border-emerald-400/60 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200";
}

export function RateBadge({
  rate,
  lowSample = false,
  lowSampleText = "作答不足 5 人，比例仅供参考",
}: {
  rate: number | null | undefined;
  lowSample?: boolean;
  lowSampleText?: string;
}) {
  const text = `${formatRate(rate)}${lowSample && rate !== null && rate !== undefined ? "*" : ""}`;
  const badge = (
    <Badge
      variant="outline"
      className={`h-5 px-1.5 text-[11px] font-mono tabular-nums ${rateBadgeClass(rate)}`}
    >
      {text}
    </Badge>
  );
  if (!lowSample || rate === null || rate === undefined) return badge;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex cursor-help" />}>
        {badge}
      </TooltipTrigger>
      <TooltipContent>{lowSampleText}</TooltipContent>
    </Tooltip>
  );
}
