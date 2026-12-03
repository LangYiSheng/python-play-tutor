import { describe, expect, it } from "vitest";
import {
  bubbleDisplayTier,
  encodeStarPoint,
  estimateTextWidthPx,
  MIN_SAMPLE,
  truncateLabelToWidth,
  wrapLabelToLines,
} from "@/features/analytics/mistakes/star-map-encoding";
import {
  layoutTreemap,
  quantizeTreemapWidth,
  squarify,
  type TreemapInput,
} from "@/features/analytics/mistakes/treemap-layout";
import type { MistakeKnowledgePoint } from "@/features/analytics/mistakes/types";

function makeInputs(n: number, clusterCount: number): TreemapInput[] {
  return Array.from({ length: n }, (_, idx) => {
    const clusterId = (idx % clusterCount) + 1;
    const size = Math.max(0, (n - idx) % 17);
    return {
      id: idx + 1,
      clusterId,
      clusterOrder: clusterId,
      clusterLabel: `第 ${clusterId} 章 主题`,
      size,
      unresolved: size,
      severity: [-size, idx],
    };
  });
}

describe("treemap-layout & encoding", () => {
  it("locks MIN_SAMPLE constant to 5 matching backend", () => {
    expect(MIN_SAMPLE).toBe(5);
  });

  it("is deterministic and invariant to input array order", () => {
    const base = makeInputs(24, 4);
    const reversed = [...base].reverse();
    const layoutA = layoutTreemap(base, 640);
    const layoutB = layoutTreemap(reversed, 640);
    expect(layoutA).toEqual(layoutB);
  });

  it.each([1, 5, 18, 60, 120])(
    "produces zero overlapping tiles and keeps every tile inside its chapter box for n=%i",
    (n) => {
      const clusterCount = n === 1 ? 1 : Math.min(6, Math.max(2, Math.ceil(n / 8)));
      const inputs = makeInputs(n, clusterCount);
      const t0 = performance.now();
      const layout = layoutTreemap(inputs, 680);
      const elapsed = performance.now() - t0;

      expect(layout.tiles).toHaveLength(n);
      expect(layout.clusters).toHaveLength(clusterCount);
      if (n <= 120) expect(elapsed).toBeLessThan(80);

      const clusterMap = new Map(layout.clusters.map((c) => [c.id, c]));

      // Chapters stay inside canvas and never overlap each other
      for (let i = 0; i < layout.clusters.length; i += 1) {
        const c = layout.clusters[i];
        expect(c.w).toBeGreaterThan(0);
        expect(c.h).toBeGreaterThan(0);
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.y).toBeGreaterThanOrEqual(0);
        expect(c.x + c.w).toBeLessThanOrEqual(layout.width + 0.05);
        expect(c.y + c.h).toBeLessThanOrEqual(layout.height + 0.05);
        for (let j = i + 1; j < layout.clusters.length; j += 1) {
          const d = layout.clusters[j];
          const overlapX = Math.min(c.x + c.w, d.x + d.w) - Math.max(c.x, d.x);
          const overlapY = Math.min(c.y + c.h, d.y + d.h) - Math.max(c.y, d.y);
          expect(overlapX > 0.1 && overlapY > 0.1).toBe(false);
        }
      }

      // Every tile stays strictly inside its chapter's innerRect (below header) and never overlaps another tile
      for (let i = 0; i < layout.tiles.length; i += 1) {
        const a = layout.tiles[i];
        const ch = clusterMap.get(a.clusterId)!;
        expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
        expect(a.w).toBeGreaterThan(0);
        expect(a.h).toBeGreaterThan(0);
        expect(a.x).toBeGreaterThanOrEqual(ch.innerRect.x - 0.05);
        expect(a.y).toBeGreaterThanOrEqual(ch.innerRect.y - 0.05);
        expect(a.x + a.w).toBeLessThanOrEqual(ch.innerRect.x + ch.innerRect.w + 0.05);
        expect(a.y + a.h).toBeLessThanOrEqual(ch.innerRect.y + ch.innerRect.h + 0.05);

        for (let j = i + 1; j < layout.tiles.length; j += 1) {
          const b = layout.tiles[j];
          const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          expect(overlapX > 0.1 && overlapY > 0.1).toBe(false);
        }
      }
    },
  );

  it("allocates monotonically larger areas for heavier items and preserves mastered items visibly", () => {
    const placed = squarify(
      [
        { payload: "heavy", weight: 16 },
        { payload: "mid", weight: 8 },
        { payload: "light", weight: 2 },
      ],
      { x: 0, y: 0, w: 400, h: 200 },
    );
    const areas = Object.fromEntries(placed.map((p) => [p.payload, p.w * p.h]));
    expect(areas.heavy).toBeGreaterThan(areas.mid * 1.8);
    expect(areas.mid).toBeGreaterThan(areas.light * 3.5);

    // Zero-size mastered KP still receives a visible tile
    const masteredLayout = layoutTreemap(
      [
        { id: 1, clusterId: 1, clusterOrder: 1, clusterLabel: "第一章", size: 10, unresolved: 10, severity: [-10] },
        { id: 2, clusterId: 1, clusterOrder: 1, clusterLabel: "第一章", size: 0, unresolved: 0, severity: [0] },
      ],
      640,
    );
    const zeroTile = masteredLayout.tiles.find((t) => t.id === 2)!;
    expect(zeroTile.w * zeroTile.h).toBeGreaterThan(100);
  });

  it("quantizes widths in 40px steps within [300, 1200]", () => {
    expect(quantizeTreemapWidth(665)).toBe(640);
    expect(quantizeTreemapWidth(642)).toBe(640);
    expect(quantizeTreemapWidth(200)).toBe(300);
    expect(quantizeTreemapWidth(2400)).toBe(1200);
  });

  it("estimates mixed CJK/ASCII widths accurately and wraps wide uppercase letters without overflow", () => {
    expect(estimateTextWidthPx("列表", 12)).toBeCloseTo(24, 2);
    expect(estimateTextWidthPx("for", 12)).toBeLessThan(estimateTextWidthPx("列表", 12));
    expect(estimateTextWidthPx("WWW", 12)).toBeGreaterThan(estimateTextWidthPx("for", 12) * 1.8);

    const truncated = truncateLabelToWidth("列表推导式与字典解析", 60, 12);
    expect(truncated.endsWith("…")).toBe(true);
    expect(estimateTextWidthPx(truncated, 12)).toBeLessThanOrEqual(60.01);

    const wideLines = wrapLabelToLines("WWWWWWWWW", 45, 2, 9.5, 600);
    expect(wideLines).toHaveLength(2);
    expect(wideLines[1]).toContain("…");
    for (const ln of wideLines) {
      expect(estimateTextWidthPx(ln, 9.5, 600)).toBeLessThanOrEqual(45.1);
    }

    expect(bubbleDisplayTier(52)).toBe("large");
    expect(bubbleDisplayTier(30)).toBe("medium");
    expect(bubbleDisplayTier(18)).toBe("small");
    expect(bubbleDisplayTier(17.9)).toBe("none");
  });

  it("encodes semantic primaryDetailText and secondaryMetaText across all focus modes", () => {
    const basePoint: MistakeKnowledgePoint = {
      knowledge_point_id: 101,
      knowledge_point_title: "print 输出与 f-string 格式化",
      chapter_id: 1,
      chapter_title: "第一章 变量",
      chapter_order: 1,
      total_attempts: 20,
      wrong_attempts: 8,
      error_rate: 40,
      learners: 10,
      wrong_learners: 5,
      first_wrong_learners: 6,
      unresolved_learners: 3,
      question_count: 2,
      low_sample: false,
      retired: false,
      material_id: 5,
      material_title: "讲义",
      pages: [1],
      review_page_no: 1,
      by_source: { inline: 4, practice: 4, assessment: 0 },
      rates: {
        pairs: 10,
        first_pass_pairs: 0,
        mastered_pairs: 7,
        first_wrong_pairs: 10,
        correctable_first_wrong_pairs: 3,
        corrected_pairs: 2,
        unresolved_pairs: 3,
        first_pass_rate: 0,
        final_mastery_rate: 70,
        correction_rate: 50,
      },
      top_questions: [],
    };
    expect(encodeStarPoint(basePoint, "unresolved").primaryDetailText).toBe("未掌握 3/10 人");
    expect(encodeStarPoint(basePoint, "first_wrong").primaryDetailText).toBe("首错 6/10 人");
    expect(encodeStarPoint(basePoint, "first_pass").primaryDetailText).toBe("首通 0%");
    expect(encodeStarPoint(basePoint, "correction").primaryDetailText).toBe("订正 50%");
  });
});
