import { describe, expect, it } from "vitest";
import { THEME_LIST } from "../../shared/world/chapterMap/themes";
import type { ChapterMapThemeId } from "../../shared/world/chapterMap";
import {
  expandFrames,
  mirrorX,
  SEASONS,
  SEASON_KEYS,
  seasonForChapter,
  seasonForChapterMap,
} from "../src/game/world/transition/seasons";
import { parseSprite } from "../src/game/world/transition/sprites";

describe("seasonalWind seasons registry and pixel sprite definitions", () => {
  it("defines a season for every theme in THEME_LIST plus qingsong_hub", () => {
    expect(SEASON_KEYS[0]).toBe("qingsong_hub");
    expect(SEASONS.qingsong_hub).toBeDefined();
    for (const theme of THEME_LIST) {
      expect(SEASON_KEYS).toContain(theme.id);
      const spec = SEASONS[theme.id];
      expect(spec).toBeDefined();
      expect(spec.key).toBe(theme.id);
      expect(spec.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(spec.windScale).toBeGreaterThan(0);
    }
  });

  it("falls back to qingsong_hub for fixed_hub, procedural without config, and unknown themes", () => {
    expect(seasonForChapterMap(null)).toBe("qingsong_hub");
    expect(seasonForChapterMap(undefined)).toBe("qingsong_hub");
    expect(
      seasonForChapterMap({
        chapter_id: 1,
        map_mode: "fixed_hub",
        map_revision: 1,
        map_config: null,
        map_compiled: null,
      }),
    ).toBe("qingsong_hub");
    expect(
      seasonForChapterMap({
        chapter_id: 2,
        map_mode: "procedural",
        map_revision: 1,
        map_config: null,
        map_compiled: null,
      }),
    ).toBe("qingsong_hub");
    expect(
      seasonForChapterMap({
        chapter_id: 2,
        map_mode: "procedural",
        map_revision: 1,
        map_config: {
          theme: "unknown_future_theme" as ChapterMapThemeId,
          scale_mode: "compact",
          seed: "S1",
        },
        map_compiled: null,
      }),
    ).toBe("qingsong_hub");
    expect(
      seasonForChapterMap({
        chapter_id: 3,
        map_mode: "procedural",
        map_revision: 1,
        map_config: {
          theme: "starlit_woods",
          scale_mode: "compact",
          seed: "S2",
        },
        map_compiled: null,
      }),
    ).toBe("starlit_woods");

    expect(seasonForChapter(undefined)).toBeNull();
    expect(seasonForChapter({})).toBeNull();
    expect(seasonForChapter({ map_mode: "fixed_hub" })).toBe("qingsong_hub");
    expect(seasonForChapter({ map_mode: "procedural" })).toBeNull();
    expect(
      seasonForChapter({ map_mode: "procedural", map_config: null }),
    ).toBe("qingsong_hub");
    expect(
      seasonForChapter({
        map_mode: "procedural",
        map_config: {
          theme: "water_boardwalk",
          scale_mode: "standard",
          seed: "S3",
        },
      }),
    ).toBe("water_boardwalk");
  });

  it("validates consistent 3-frame dimensions, non-empty pixels, and defined palette letters", () => {
    for (const key of SEASON_KEYS) {
      const spec = SEASONS[key];
      expect(spec.kinds.length).toBeGreaterThan(0);
      expect(spec.kinds.some((k) => k.id === spec.iconKind)).toBe(true);
      const totalWeight = spec.kinds.reduce((sum, k) => sum + k.weight, 0);
      expect(totalWeight).toBeCloseTo(1, 5);

      for (const kind of spec.kinds) {
        const { w, h, rows3, fps } = kind.sprite;
        expect(w).toBeGreaterThan(0);
        expect(h).toBeGreaterThan(0);
        expect(w).toBeLessThanOrEqual(8);
        expect(h).toBeLessThanOrEqual(8);
        expect(fps).toBeGreaterThan(0);
        expect(rows3).toHaveLength(3);

        for (const frame of rows3) {
          expect(frame).toHaveLength(h);
          let nonEmpty = 0;
          for (const row of frame) {
            expect(row).toHaveLength(w);
            for (const ch of row) {
              if (ch === ".") continue;
              nonEmpty += 1;
              expect(spec.palette[ch]).toMatch(/^#[0-9a-f]{6}$/i);
            }
          }
          expect(nonEmpty).toBeGreaterThan(0);
        }
      }
    }
  });

  it("mirrors rows horizontally and expands 3 frames into 4 with F3 = mirrorX(F1)", () => {
    expect(mirrorX(["ab.", ".cd"])).toEqual([".ba", "dc."]);
    const sprite = SEASONS.spring_academy.kinds[0]!.sprite;
    const expanded = expandFrames(sprite);
    expect(expanded).toHaveLength(4);
    expect(expanded[0]).toEqual(sprite.rows3[0]);
    expect(expanded[1]).toEqual(sprite.rows3[1]);
    expect(expanded[2]).toEqual(sprite.rows3[2]);
    expect(expanded[3]).toEqual(mirrorX(sprite.rows3[1]));
  });

  it("parses pixel rows into RGBA Uint32Array", () => {
    const data = parseSprite([".a", "b."], { a: "#112233", b: "#ff00aa" });
    expect(data).toBeInstanceOf(Uint32Array);
    expect(Array.from(data)).toEqual([0, 0x112233ff, 0xff00aaff, 0]);
  });
});
