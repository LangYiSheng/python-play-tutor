import type { ChartConfig } from "@/components/ui/chart";

/**
 * Harmonized 4-stage learning progression palette with clear hue separation
 * between objective practice (indigo) and formal unit assessment (amber gold).
 *   reading     — 石板蓝 (Slate Blue, hue 242°)
 *   objective   — 靛蓝   (Indigo,     hue 276°)
 *   programming — 青绿   (Teal,       hue 182°)
 *   assessment  — 琥珀金 (Amber Gold, hue 78°)
 */
export const CHAPTER_STAGE_COLORS = {
  reading: "oklch(0.58 0.08 242)",
  objective: "oklch(0.56 0.15 276)",
  programming: "oklch(0.63 0.12 182)",
  assessment: "oklch(0.71 0.14 78)",
} as const;

export const CHAPTER_STAGE_CHART_CONFIG: ChartConfig = {
  reading: { label: "必读资料", color: CHAPTER_STAGE_COLORS.reading },
  objective: { label: "客观练习", color: CHAPTER_STAGE_COLORS.objective },
  programming: { label: "编程练习", color: CHAPTER_STAGE_COLORS.programming },
  assessment: { label: "单元测验", color: CHAPTER_STAGE_COLORS.assessment },
};
