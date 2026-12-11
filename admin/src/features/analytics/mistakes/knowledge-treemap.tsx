import { useEffect, useId, useMemo, useRef, useState } from "react";
import { HelpCircle, LayoutGrid } from "lucide-react";
import { Empty } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatRate } from "../types";
import {
  RATE_BAND_COLORS,
  RATE_BAND_LABELS,
  rateBandForeground,
  rateBandSolidFill,
} from "../shared/rate-badge";
import {
  bubbleAriaLabel,
  encodeStarPoint,
  estimateTextWidthPx,
  pointUnresolved,
  STAR_FOCUS_OPTIONS,
  truncateLabelToWidth,
  wrapLabelToLines,
  type EncodedStarPoint,
} from "./star-map-encoding";
import {
  layoutTreemap,
  quantizeTreemapWidth,
  type TreemapInput,
  type TreemapTile,
} from "./treemap-layout";
import type { MistakeKnowledgePoint, MistakeSourceFilter, StarFocus } from "./types";

const CHAPTER_DOT_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
] as const;

function findDirectionalNeighbor(
  tiles: TreemapTile[],
  currentIdx: number,
  axis: "x" | "y",
  direction: -1 | 1,
): number {
  const current = tiles[currentIdx];
  if (!current) return currentIdx;
  let bestIdx = -1;
  let bestScore = Infinity;
  for (let i = 0; i < tiles.length; i += 1) {
    if (i === currentIdx) continue;
    const cand = tiles[i];
    const primary = axis === "y" ? (cand.cy - current.cy) * direction : (cand.cx - current.cx) * direction;
    if (primary <= 2) continue;
    const cross = axis === "y" ? Math.abs(cand.cx - current.cx) : Math.abs(cand.cy - current.cy);
    if (cross > primary * 2.2) continue;
    const score = primary + cross * 1.4;
    if (score < bestScore - 0.01) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx >= 0 ? bestIdx : currentIdx;
}

interface TileTextLine {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontWeight: number;
  kind: "title" | "metric" | "secondary";
  centered?: boolean;
}

function buildTileLines(
  tile: TreemapTile,
  enc: EncodedStarPoint,
  titleText: string,
): TileTextLine[] {
  const padX = tile.w >= 72 ? 8 : 5;
  const padY = tile.h >= 54 ? 7 : 5;
  const availW = tile.w - padX * 2;
  const availH = tile.h - padY * 2;
  if (availW < 22 || availH < 13) return [];

  const leftX = tile.x + padX;
  const lines: TileTextLine[] = [];

  // Tier XL: generous block (single-KP or dominant weak point)
  if (availW >= 150 && availH >= 74) {
    const titleFont = availW >= 220 && availH >= 110 ? 13 : 11.5;
    const titleLH = titleFont + 4;
    const wrapped = wrapLabelToLines(titleText, availW, 2, titleFont, 600);
    let y = tile.y + padY + titleFont * 0.55;
    for (const ln of wrapped) {
      lines.push({ text: ln, x: leftX, y, fontSize: titleFont, fontWeight: 600, kind: "title" });
      y += titleLH;
    }
    const metricFont = titleFont >= 13 ? 11.5 : 10;
    const metricY = y + 4;
    if (metricY + metricFont * 0.5 <= tile.y + tile.h - padY) {
      lines.push({
        text: truncateLabelToWidth(enc.primaryDetailText, availW, metricFont, 500),
        x: leftX,
        y: metricY,
        fontSize: metricFont,
        fontWeight: 500,
        kind: "metric",
      });
      const secFont = titleFont >= 13 ? 10.5 : 9.5;
      const secY = metricY + metricFont + 6;
      if (enc.secondaryMetaText && secY + secFont * 0.5 <= tile.y + tile.h - padY) {
        lines.push({
          text: truncateLabelToWidth(enc.secondaryMetaText, availW, secFont, 400),
          x: leftX,
          y: secY,
          fontSize: secFont,
          fontWeight: 400,
          kind: "secondary",
        });
      }
    }
    return lines;
  }

  // Tier L: standard desktop block
  if (availW >= 78 && availH >= 38) {
    const titleFont = availW >= 116 && availH >= 54 ? 10.5 : 10;
    const titleLH = titleFont + 3;
    const maxTitleLines = availH >= 52 ? 2 : 1;
    const wrapped = wrapLabelToLines(titleText, availW, maxTitleLines, titleFont, 600);
    let y = tile.y + padY + titleFont * 0.55;
    for (const ln of wrapped) {
      lines.push({ text: ln, x: leftX, y, fontSize: titleFont, fontWeight: 600, kind: "title" });
      y += titleLH;
    }
    const metricFont = 9.5;
    const metricY = y + 2.5;
    if (metricY + metricFont * 0.5 <= tile.y + tile.h - padY) {
      const combined =
        availW >= 136 && enc.secondaryMetaText && availH < 66
          ? `${enc.primaryDetailText} · ${enc.secondaryMetaText}`
          : enc.primaryDetailText;
      const metricText =
        estimateTextWidthPx(combined, metricFont, 500) <= availW
          ? combined
          : truncateLabelToWidth(enc.primaryDetailText, availW, metricFont, 500);
      lines.push({
        text: metricText,
        x: leftX,
        y: metricY,
        fontSize: metricFont,
        fontWeight: 500,
        kind: "metric",
      });
      const secFont = 9;
      const secY = metricY + metricFont + 4.5;
      if (
        availH >= 66 &&
        enc.secondaryMetaText &&
        secY + secFont * 0.5 <= tile.y + tile.h - padY
      ) {
        lines.push({
          text: truncateLabelToWidth(enc.secondaryMetaText, availW, secFont, 400),
          x: leftX,
          y: secY,
          fontSize: secFont,
          fontWeight: 400,
          kind: "secondary",
        });
      }
    }
    return lines;
  }

  // Tier M: compact tile (1-line title + compact metric)
  if (availW >= 44 && availH >= 26) {
    const titleFont = 9.5;
    const titleY = tile.y + padY + 5;
    lines.push({
      text: truncateLabelToWidth(titleText, availW, titleFont, 600),
      x: leftX,
      y: titleY,
      fontSize: titleFont,
      fontWeight: 600,
      kind: "title",
    });
    const metricFont = 9;
    const metricY = titleY + 12;
    if (metricY + 4 <= tile.y + tile.h - padY + 1) {
      lines.push({
        text: truncateLabelToWidth(enc.primaryMetricText, availW, metricFont, 500),
        x: leftX,
        y: metricY,
        fontSize: metricFont,
        fontWeight: 500,
        kind: "metric",
      });
    }
    return lines;
  }

  // Tier S: centered compact metric
  const fontSize = availW >= 32 ? 9.5 : 8.5;
  lines.push({
    text: truncateLabelToWidth(enc.primaryMetricText, availW, fontSize, 600),
    x: tile.cx,
    y: tile.cy,
    fontSize,
    fontWeight: 600,
    kind: "metric",
    centered: true,
  });
  return lines;
}

export function KnowledgeTreemap({
  points,
  source,
  focus,
  onlyOpen,
  selectedId,
  unlinkedCount,
  isFiltered,
  onFocusChange,
  onOnlyOpenChange,
  onSelectId,
  onInspectQuestions,
  onOpenUnlinked,
  onResetFilters,
}: {
  points: MistakeKnowledgePoint[];
  source: MistakeSourceFilter;
  focus: StarFocus;
  onlyOpen: boolean;
  selectedId: number | null;
  unlinkedCount: number;
  isFiltered: boolean;
  onFocusChange: (next: StarFocus) => void;
  onOnlyOpenChange: (next: boolean) => void;
  onSelectId: (id: number | null) => void;
  onInspectQuestions: (kp: MistakeKnowledgePoint) => void;
  onOpenUnlinked: () => void;
  onResetFilters: () => void;
}) {
  const clipPrefix = useId().replace(/:/g, "");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tileRefs = useRef<Map<number, SVGGElement>>(new Map());
  const [rawWidth, setRawWidth] = useState(640);
  const [focusedId, setFocusedId] = useState<number | null>(selectedId);
  const [hovered, setHovered] = useState<{
    encoded: EncodedStarPoint;
    corner: "top-right" | "bottom-left";
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const nextW = entries[0]?.contentRect.width;
      if (nextW && nextW > 0) setRawWidth(nextW);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const quantizedWidth = quantizeTreemapWidth(rawWidth);

  const visiblePoints = useMemo(
    () => (onlyOpen ? points.filter((kp) => pointUnresolved(kp) > 0) : points),
    [points, onlyOpen],
  );

  const encodedMap = useMemo(() => {
    const map = new Map<number, EncodedStarPoint>();
    for (const kp of visiblePoints) {
      map.set(kp.knowledge_point_id, encodeStarPoint(kp, focus));
    }
    return map;
  }, [visiblePoints, focus]);

  const layout = useMemo(() => {
    const inputs: TreemapInput[] = visiblePoints.map((kp) => {
      const enc = encodedMap.get(kp.knowledge_point_id)!;
      return {
        id: kp.knowledge_point_id,
        clusterId: kp.chapter_id,
        clusterOrder: kp.chapter_order ?? kp.chapter_id,
        clusterLabel: kp.chapter_title,
        size: enc.size,
        unresolved: pointUnresolved(kp),
        severity: enc.severity,
      };
    });
    return layoutTreemap(inputs, quantizedWidth);
  }, [visiblePoints, encodedMap, quantizedWidth]);

  const activeFocusId = useMemo(() => {
    if (selectedId !== null && layout.tiles.some((t) => t.id === selectedId)) {
      return selectedId;
    }
    if (focusedId !== null && layout.tiles.some((t) => t.id === focusedId)) {
      return focusedId;
    }
    return layout.tiles[0]?.id ?? null;
  }, [selectedId, focusedId, layout.tiles]);

  const focusMeta =
    STAR_FOCUS_OPTIONS.find((item) => item.value === focus) ?? STAR_FOCUS_OPTIONS[0];
  const hiddenMasteredCount = points.length - visiblePoints.length;

  function pickTooltipCorner(tile: TreemapTile): "top-right" | "bottom-left" {
    return tile.cx > layout.width * 0.55 && tile.cy < layout.height * 0.55
      ? "bottom-left"
      : "top-right";
  }

  function focusTileByIndex(nextIdx: number) {
    const target = layout.tiles[nextIdx];
    if (!target) return;
    setFocusedId(target.id);
    tileRefs.current.get(target.id)?.focus();
    const enc = encodedMap.get(target.id);
    if (enc) {
      setHovered({ encoded: enc, corner: pickTooltipCorner(target) });
    }
  }

  function handleTileKeyDown(
    event: React.KeyboardEvent<SVGGElement>,
    idx: number,
    kp: MistakeKnowledgePoint,
  ) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusTileByIndex((idx + 1) % layout.tiles.length);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusTileByIndex((idx - 1 + layout.tiles.length) % layout.tiles.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusTileByIndex(findDirectionalNeighbor(layout.tiles, idx, "y", -1));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      focusTileByIndex(findDirectionalNeighbor(layout.tiles, idx, "y", 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTileByIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusTileByIndex(layout.tiles.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectId(kp.knowledge_point_id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onSelectId(null);
      setHovered(null);
    }
  }

  return (
    <Card className="lg:col-span-8 lg:self-start">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <LayoutGrid className="size-4 text-(--chart-1)" aria-hidden="true" />
          薄弱知识点矩形树图
        </CardTitle>
        <CardDescription>
          按章节分块展示，{focusMeta.sizeLabel}，{focusMeta.colorLabel}。单击选中诊断，双击直达错题明细。
        </CardDescription>
        <CardAction>
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              aria-label="关注指标"
              className="h-8 text-xs"
              value={focus}
              onValueChange={(val) => onFocusChange(val as StarFocus)}
            >
              {STAR_FOCUS_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  disabled={opt.value === "correction" && source === "assessment"}
                >
                  {opt.value === "correction" && source === "assessment"
                    ? `${opt.label}（测验为一次交卷）`
                    : opt.label}
                </option>
              ))}
            </SelectField>

            <Popover>
              <PopoverTrigger
                render={
                  <Button type="button" variant="outline" size="xs" aria-label="矩形树图图例">
                    <HelpCircle data-icon="inline-start" />
                    图例
                  </Button>
                }
              />
              <PopoverContent align="end" className="w-72 space-y-3 text-xs">
                <div>
                  <p className="font-medium text-foreground">区块面积（{focusMeta.label}）</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    外层按章节分块，内部矩形面积越大表示该知识点当前关注的薄弱规模越大。
                  </p>
                </div>
                <div>
                  <p className="font-medium text-foreground">5 档通过/掌握率色带</p>
                  <div className="mt-1.5 grid grid-cols-5 gap-1">
                    {RATE_BAND_COLORS.map((c, idx) => (
                      <div key={RATE_BAND_LABELS[idx]} className="space-y-1 text-center">
                        <div className="h-2.5 rounded-sm" style={{ backgroundColor: c }} />
                        <span className="block text-[10px] text-muted-foreground">
                          {RATE_BAND_LABELS[idx]}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <ul className="space-y-1 text-[11px] text-muted-foreground">
                  <li>· 浅底虚线框 = 作答不足 5 人（小样本，比例仅供参考）</li>
                  <li>· 柔和浅绿块 = 全部已掌握（0 人未掌握）</li>
                  <li>· 标注「已删除」= 已从知识图谱移除，仅保留历史统计</li>
                </ul>
              </PopoverContent>
            </Popover>
          </div>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-2.5 pt-3">
        {points.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <Checkbox
                checked={onlyOpen}
                onCheckedChange={(checked) => onOnlyOpenChange(Boolean(checked))}
                aria-label="只看仍有未掌握的知识点"
              />
              <span>
                只看仍有未掌握的知识点
                {hiddenMasteredCount > 0 ? `（已隐藏 ${hiddenMasteredCount} 个全掌握知识点）` : ""}
              </span>
            </label>
            <div
              data-slot="treemap-rate-legend"
              className="hidden items-center gap-1.5 text-[11px] sm:flex"
              aria-label="通过/掌握率色带：从低于 40% 到 90% 及以上"
            >
              <span>{RATE_BAND_LABELS[0]}</span>
              <span className="inline-flex items-center gap-1" aria-hidden="true">
                {RATE_BAND_COLORS.map((c, idx) => (
                  <span
                    key={RATE_BAND_LABELS[idx]}
                    data-rate-swatch={RATE_BAND_LABELS[idx]}
                    className="size-2.5 rounded-[2px]"
                    style={{ backgroundColor: c }}
                    title={RATE_BAND_LABELS[idx]}
                  />
                ))}
              </span>
              <span>{RATE_BAND_LABELS[RATE_BAND_LABELS.length - 1]}</span>
            </div>
          </div>
        )}

        <div ref={containerRef} className="relative">
          {points.length === 0 ? (
            <div className="py-6">
              <Empty
                title={isFiltered ? "当前筛选下没有作答记录" : "暂无知识点作答记录"}
                description={
                  isFiltered
                    ? "调整来源、章节或统计范围后可重新查看知识点分布。"
                    : "学生完成随堂练习、普通练习或测验后，这里会按知识点汇总。"
                }
              />
              {isFiltered && (
                <div className="mt-2 flex justify-center">
                  <Button type="button" variant="outline" size="sm" onClick={onResetFilters}>
                    重置筛选
                  </Button>
                </div>
              )}
            </div>
          ) : visiblePoints.length === 0 ? (
            <div className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              当前范围内所有 {points.length} 个知识点均已掌握。
              <Button
                type="button"
                variant="link"
                size="sm"
                className="ml-1"
                onClick={() => onOnlyOpenChange(false)}
              >
                显示全部知识点
              </Button>
            </div>
          ) : (
            <div className="max-h-[660px] overflow-auto rounded-lg border border-border/70 bg-muted/10 p-1">
              <svg
                role="group"
                aria-label={`薄弱知识点矩形树图，共 ${visiblePoints.length} 个知识点，按章节分组`}
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                className="block h-auto w-full select-none"
                style={{ minHeight: `${Math.min(layout.height, 220)}px` }}
                onMouseLeave={() => setHovered(null)}
              >
                <defs>
                  {layout.tiles.map((tile) => (
                    <clipPath key={tile.id} id={`${clipPrefix}-tile-${tile.id}`}>
                      <rect
                        x={tile.x + 1}
                        y={tile.y + 1}
                        width={Math.max(0, tile.w - 2)}
                        height={Math.max(0, tile.h - 2)}
                        rx={4}
                      />
                    </clipPath>
                  ))}
                </defs>

                {layout.clusters.map((cluster, clusterIdx) => {
                  const clusterTiles = layout.tiles.filter((t) => t.clusterId === cluster.id);
                  const dotColor =
                    CHAPTER_DOT_COLORS[(Math.max(0, cluster.order - 1) || clusterIdx) % CHAPTER_DOT_COLORS.length];
                  const countText =
                    cluster.unresolvedSum > 0
                      ? `未掌握 ${cluster.unresolvedSum} 人次`
                      : `${cluster.count} 项`;
                  const showCount = cluster.w >= 136;
                  const countW = showCount ? estimateTextWidthPx(countText, 9.5, 500) + 12 : 0;
                  const titleBudget = Math.max(20, cluster.w - 22 - countW);
                  const shortClusterLabel = truncateLabelToWidth(
                    cluster.label,
                    titleBudget,
                    10.5,
                    600,
                  );

                  return (
                    <g
                      key={cluster.id}
                      role="group"
                      aria-label={`${cluster.label}，${cluster.count} 个知识点`}
                    >
                      <rect
                        x={cluster.x}
                        y={cluster.y}
                        width={cluster.w}
                        height={cluster.h}
                        rx={8}
                        fill="var(--muted)"
                        fillOpacity={0.22}
                        stroke="var(--border)"
                        strokeOpacity={0.85}
                        strokeWidth={1}
                      />

                      <circle
                        cx={cluster.x + 10}
                        cy={cluster.y + cluster.headerH / 2}
                        r={3.2}
                        fill={dotColor}
                      />

                      <text
                        x={cluster.x + 18}
                        y={cluster.y + cluster.headerH / 2}
                        dominantBaseline="central"
                        fontSize={10.5}
                        fontWeight={600}
                        fill="var(--foreground)"
                        data-cluster-label={cluster.id}
                      >
                        <title>{cluster.label}</title>
                        {shortClusterLabel}
                      </text>

                      {showCount && (
                        <text
                          x={cluster.x + cluster.w - 8}
                          y={cluster.y + cluster.headerH / 2}
                          textAnchor="end"
                          dominantBaseline="central"
                          fontSize={9.5}
                          fill="var(--muted-foreground)"
                          className="font-mono tabular-nums"
                        >
                          {countText}
                        </text>
                      )}

                      {clusterTiles.map((tile) => {
                        const globalIdx = layout.tiles.findIndex((t) => t.id === tile.id);
                        const enc = encodedMap.get(tile.id);
                        if (!enc) return null;
                        const kp = enc.point;
                        const isSelected = selectedId === tile.id;
                        const isMuted = selectedId !== null && !isSelected;
                        const titleText = enc.isRetired
                          ? `${kp.knowledge_point_title}（已删除）`
                          : kp.knowledge_point_title;
                        const isLightSurface = enc.isLowSample || enc.isDim;
                        const tileFill = isLightSurface
                          ? enc.color
                          : rateBandSolidFill(enc.colorBand, enc.color);
                        const textFill = isLightSurface
                          ? "var(--foreground)"
                          : rateBandForeground(enc.colorBand);
                        const secondaryTextFill = isLightSurface
                          ? "var(--muted-foreground)"
                          : textFill;
                        const ariaText = bubbleAriaLabel(enc);
                        const tileLines = buildTileLines(tile, enc, titleText);

                        return (
                          <g
                            key={tile.id}
                            ref={(el) => {
                              if (el) tileRefs.current.set(tile.id, el);
                              else tileRefs.current.delete(tile.id);
                            }}
                            role="button"
                            tabIndex={activeFocusId === tile.id ? 0 : -1}
                            aria-pressed={isSelected}
                            aria-label={ariaText}
                            data-star-id={tile.id}
                            data-tile-id={tile.id}
                            style={{ opacity: isMuted ? 0.6 : 1 }}
                            className="cursor-pointer outline-none transition-opacity duration-150 motion-reduce:transition-none"
                            onClick={() => {
                              setHovered(null);
                              onSelectId(isSelected ? null : kp.knowledge_point_id);
                            }}
                            onDoubleClick={() => onInspectQuestions(kp)}
                            onMouseEnter={() =>
                              setHovered({
                                encoded: enc,
                                corner: pickTooltipCorner(tile),
                              })
                            }
                            onFocus={(e) => {
                              setFocusedId(tile.id);
                              if (e.currentTarget.matches?.(":focus-visible")) {
                                setHovered({
                                  encoded: enc,
                                  corner: pickTooltipCorner(tile),
                                });
                              }
                            }}
                            onBlur={() => setHovered(null)}
                            onKeyDown={(e) => handleTileKeyDown(e, globalIdx, kp)}
                          >
                            <title>{ariaText}</title>

                            {enc.isLowSample && (
                              <rect
                                x={tile.x}
                                y={tile.y}
                                width={tile.w}
                                height={tile.h}
                                rx={5}
                                fill="var(--card)"
                                data-layer="low-sample-base"
                                pointerEvents="none"
                              />
                            )}

                            <rect
                              x={tile.x}
                              y={tile.y}
                              width={tile.w}
                              height={tile.h}
                              rx={5}
                              fill={tileFill}
                              fillOpacity={
                                enc.isLowSample ? 0.14 : enc.isDim ? 0.28 : 0.94
                              }
                              stroke={isSelected ? "var(--ring)" : enc.color}
                              strokeOpacity={isSelected ? 1 : enc.isLowSample ? 0.9 : 0.55}
                              strokeWidth={isSelected ? 2.4 : enc.isLowSample ? 1.6 : 0.9}
                              strokeDasharray={
                                !isSelected && (enc.isLowSample || enc.isRetired)
                                  ? "4 3"
                                  : undefined
                              }
                            />

                            {tileLines.length > 0 && (
                              <g
                                pointerEvents="none"
                                clipPath={`url(#${clipPrefix}-tile-${tile.id})`}
                              >
                                {tileLines.map((line, lineIdx) => (
                                  <text
                                    key={`${line.kind}-${lineIdx}`}
                                    x={line.x}
                                    y={line.y}
                                    textAnchor={line.centered ? "middle" : "start"}
                                    dominantBaseline="central"
                                    fontSize={line.fontSize}
                                    fontWeight={line.fontWeight}
                                    fill={
                                      line.kind === "secondary"
                                        ? secondaryTextFill
                                        : textFill
                                    }
                                    fillOpacity={
                                      line.kind === "title"
                                        ? 1
                                        : line.kind === "metric"
                                          ? isLightSurface
                                            ? 0.92
                                            : 0.98
                                          : isLightSurface
                                            ? 0.95
                                            : 0.9
                                    }
                                    className={
                                      line.kind === "metric"
                                        ? "font-mono tabular-nums"
                                        : line.kind === "secondary"
                                          ? "tabular-nums"
                                          : undefined
                                    }
                                  >
                                    {line.text}
                                  </text>
                                ))}
                              </g>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </svg>
            </div>
          )}

          {hovered && (
            <div
              role="tooltip"
              className={`pointer-events-none absolute z-10 max-w-xs rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md ${
                hovered.corner === "bottom-left" ? "bottom-2 left-2" : "top-2 right-2"
              }`}
            >
              <p className="font-medium text-foreground">
                {hovered.encoded.point.knowledge_point_title}
                {hovered.encoded.isRetired ? "（已删除）" : ""} ·{" "}
                <span className="text-muted-foreground">
                  {hovered.encoded.point.chapter_title}
                </span>
              </p>
              <p className="mt-0.5 text-muted-foreground tabular-nums">
                仍未掌握 {pointUnresolved(hovered.encoded.point)} /{" "}
                {hovered.encoded.point.learners} 人 · 首次通过率{" "}
                {formatRate(hovered.encoded.point.rates?.first_pass_rate)} · 订正率{" "}
                {formatRate(hovered.encoded.point.rates?.correction_rate)}
              </p>
              {hovered.encoded.isLowSample && (
                <p className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                  作答不足 5 人，比例仅供参考
                </p>
              )}
            </div>
          )}
        </div>

        {unlinkedCount > 0 && (
          <div className="flex items-center justify-between rounded-md bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
            <span>另有 {unlinkedCount} 道题未关联知识点，未计入上方矩形树图。</span>
            <Button type="button" variant="link" size="xs" onClick={onOpenUnlinked}>
              在错题明细中查看
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
