import { CHAPTER_THEME_ORDER, THEME_MAP } from "../../../../../shared/world/chapterMap/themes";
import type {
  ChapterMapConfig,
  ChapterMapMode,
  ChapterMapThemeId,
  ChapterMapWorldPayload,
} from "../../../../../shared/world/chapterMap";

export type SeasonKey = "qingsong_hub" | ChapterMapThemeId;

export const SEASON_KEYS: readonly SeasonKey[] = [
  "qingsong_hub",
  ...CHAPTER_THEME_ORDER,
];

export interface PixelSprite {
  w: number;
  h: number;
  rows3: readonly [readonly string[], readonly string[], readonly string[]];
  fps: number;
}

export interface ParticleKindSpec {
  id: string;
  sprite: PixelSprite;
  weight: number;
  flutterPx: number;
  flutterHz: number;
  gravity: number;
  speedScale: number;
  lifeMs: readonly [number, number];
  farOnly?: boolean;
}

export interface SeasonSpec {
  key: SeasonKey;
  palette: Readonly<Record<string, string>>;
  accent: string;
  windScale: number;
  kinds: readonly ParticleKindSpec[];
  iconKind: string;
}

const PINE_ROWS3: readonly [readonly string[], readonly string[], readonly string[]] = [
  [
    "........",
    "........",
    ".....bc.",
    ".abbb...",
    ".a..bbbc",
    "........",
    "........",
    "........",
  ],
  [
    "........",
    "......c.",
    ".....b..",
    "....b.c.",
    "...bbb..",
    "..ab....",
    ".a......",
    "........",
  ],
  [
    "........",
    "...c.c..",
    "...b.b..",
    "...b.b..",
    "....bb..",
    "....a...",
    "....a...",
    "........",
  ],
];

const SAKURA_PETAL_ROWS3: readonly [readonly string[], readonly string[], readonly string[]] = [
  [
    "........",
    "..bb.b..",
    ".baebb..",
    ".baaab..",
    "..baab..",
    "...bb...",
    "........",
    "........",
  ],
  [
    "........",
    "........",
    "...bbb..",
    "..baab..",
    ".baacb..",
    "..bbc...",
    "........",
    "........",
  ],
  [
    "........",
    "........",
    "........",
    "..dbbbc.",
    "....bcc.",
    "........",
    "........",
    "........",
  ],
];

function remapRows(
  rows3: readonly [readonly string[], readonly string[], readonly string[]],
  map: Readonly<Record<string, string>>,
): readonly [readonly string[], readonly string[], readonly string[]] {
  const convert = (rows: readonly string[]) =>
    rows.map((row) =>
      row
        .split("")
        .map((ch) => (ch === "." ? "." : (map[ch] ?? ch)))
        .join(""),
    );
  return [convert(rows3[0]), convert(rows3[1]), convert(rows3[2])];
}

export const SEASONS: Readonly<Record<SeasonKey, SeasonSpec>> = {
  qingsong_hub: {
    key: "qingsong_hub",
    palette: {
      a: "#2f6b4f",
      b: "#5f9e6e",
      c: "#a9d18e",
      d: "#f6f1dc",
      e: "#c9c3a3",
      f: "#f1a9c0",
      g: "#fbd3df",
    },
    accent: "#5f9e6e",
    windScale: 1.0,
    iconKind: "pine",
    kinds: [
      {
        id: "pine",
        sprite: { w: 8, h: 8, rows3: PINE_ROWS3, fps: 11 },
        weight: 0.6,
        flutterPx: 2.5,
        flutterHz: 4.5,
        gravity: 60,
        speedScale: 1.0,
        lifeMs: [500, 900],
      },
      {
        id: "dandelion",
        sprite: {
          w: 6,
          h: 6,
          rows3: [
            ["d.d.d.", ".ddd..", "..e...", "..e...", "..e...", "......"],
            [".d.d.d", "..ddd.", "..e...", ".e....", ".e....", "......"],
            ["d.d.d.", ".ddd..", "...e..", "...e..", "..e...", "......"],
          ],
          fps: 4,
        },
        weight: 0.28,
        flutterPx: 4,
        flutterHz: 2,
        gravity: -20,
        speedScale: 1.0,
        lifeMs: [700, 1000],
      },
      {
        id: "sakura_petal",
        sprite: {
          w: 8,
          h: 8,
          rows3: remapRows(SAKURA_PETAL_ROWS3, {
            a: "g",
            b: "f",
            c: "f",
            d: "f",
            e: "g",
          }),
          fps: 12,
        },
        weight: 0.12,
        flutterPx: 5,
        flutterHz: 3,
        gravity: 60,
        speedScale: 1.0,
        lifeMs: [600, 900],
      },
    ],
  },
  spring_academy: {
    key: "spring_academy",
    palette: {
      a: "#fbd3df",
      b: "#f1a9c0",
      c: "#e58aa2",
      d: "#c96f8a",
      e: "#fff4f7",
    },
    accent: "#f1a9c0",
    windScale: 0.9,
    iconKind: "petal",
    kinds: [
      {
        id: "petal",
        sprite: { w: 8, h: 8, rows3: SAKURA_PETAL_ROWS3, fps: 12 },
        weight: 0.85,
        flutterPx: 5,
        flutterHz: 3,
        gravity: 60,
        speedScale: 1.0,
        lifeMs: [600, 900],
      },
      {
        id: "blossom",
        sprite: {
          w: 7,
          h: 5,
          rows3: [
            ["...b...", ".b.a.b.", "..aea..", ".baaab.", "..b.b.."],
            ["..b....", ".baa.b.", "..aeab.", "..aaab.", "...b.b."],
            [".......", "..bbb..", ".baebb.", "..ccc..", "......."],
          ],
          fps: 12,
        },
        weight: 0.15,
        flutterPx: 5,
        flutterHz: 3,
        gravity: 60,
        speedScale: 1.0,
        lifeMs: [600, 900],
      },
    ],
  },
  cascade_foothills: {
    key: "cascade_foothills",
    palette: {
      a: "#2f5a57",
      b: "#3f6f6a",
      c: "#6f9f95",
      d: "#c5e3db",
      e: "#9fd3e0",
      f: "#dff3f7",
    },
    accent: "#9fd3e0",
    windScale: 1.1,
    iconKind: "fir",
    kinds: [
      {
        id: "fir",
        sprite: {
          w: 8,
          h: 8,
          rows3: [
            [
              "........",
              "..c.c.c.",
              ".abbbbbd",
              "..c.c.c.",
              "........",
              "........",
              "........",
              "........",
            ],
            [
              ".......d",
              "....c.b.",
              ".....b..",
              "..c.b.c.",
              "...b....",
              ".cb.c...",
              ".a......",
              "........",
            ],
            [
              "...d....",
              "..cbc...",
              "...b....",
              "..cbc...",
              "...b....",
              "..cbc...",
              "...a....",
              "........",
            ],
          ],
          fps: 11,
        },
        weight: 0.65,
        flutterPx: 2.5,
        flutterHz: 4.5,
        gravity: 70,
        speedScale: 1.0,
        lifeMs: [500, 900],
      },
      {
        id: "droplet",
        sprite: {
          w: 3,
          h: 4,
          rows3: [
            [".f.", "eff", "eee", ".e."],
            [".f.", ".f.", "eff", ".e."],
            [".f.", ".f.", ".ef", ".e."],
          ],
          fps: 8,
        },
        weight: 0.35,
        flutterPx: 0,
        flutterHz: 0,
        gravity: 900,
        speedScale: 1.0,
        lifeMs: [300, 300],
      },
    ],
  },
  water_boardwalk: {
    key: "water_boardwalk",
    palette: {
      a: "#4f8a5a",
      b: "#6fa36b",
      c: "#a8cf8a",
      d: "#dcf4ec",
      e: "#f7e9ef",
      f: "#e9b9cb",
      g: "#f2fbf8",
    },
    accent: "#a8cf8a",
    windScale: 0.8,
    iconKind: "willow",
    kinds: [
      {
        id: "willow",
        sprite: {
          w: 8,
          h: 8,
          rows3: [
            [
              "........",
              "........",
              "...bccd.",
              ".abbbc..",
              "........",
              "........",
              "........",
              "........",
            ],
            [
              "........",
              "......d.",
              ".....c..",
              "....cb..",
              "...bb...",
              "..bb....",
              ".a......",
              "........",
            ],
            [
              "........",
              "........",
              "....cd..",
              "...b....",
              "..b.....",
              ".ab.....",
              "........",
              "........",
            ],
          ],
          fps: 8,
        },
        weight: 0.7,
        flutterPx: 6,
        flutterHz: 2,
        gravity: 30,
        speedScale: 1.0,
        lifeMs: [700, 1000],
      },
      {
        id: "lotus",
        sprite: {
          w: 4,
          h: 3,
          rows3: [
            [".ee.", "effe", ".ff."],
            ["..ee", ".ef.", "ff.."],
            ["....", "eff.", ".ff."],
          ],
          fps: 8,
        },
        weight: 0.18,
        flutterPx: 6,
        flutterHz: 2,
        gravity: 30,
        speedScale: 1.0,
        lifeMs: [700, 1000],
      },
      {
        id: "glint",
        sprite: {
          w: 3,
          h: 3,
          rows3: [
            [".g.", "ggg", ".g."],
            ["...", ".g.", "..."],
            ["...", "ggg", "..."],
          ],
          fps: 10,
        },
        weight: 0.12,
        flutterPx: 0,
        flutterHz: 0,
        gravity: 0,
        speedScale: 0.3,
        lifeMs: [400, 400],
      },
    ],
  },
  pastoral_harvest: {
    key: "pastoral_harvest",
    palette: {
      a: "#b57b3c",
      b: "#e2b85a",
      c: "#f7e39c",
      d: "#fff4c8",
      e: "#8fbf5a",
      f: "#c9e08a",
    },
    accent: "#e2b85a",
    windScale: 1.0,
    iconKind: "wheat",
    kinds: [
      {
        id: "wheat",
        sprite: {
          w: 8,
          h: 8,
          rows3: [
            [
              "....c...",
              "...cbc..",
              "....b...",
              "...cbc..",
              "....b...",
              "...cba..",
              "....a...",
              "........",
            ],
            [
              "......c.",
              "....cbc.",
              ".....b..",
              "...cbc..",
              "....b...",
              "..cb....",
              ".a......",
              "........",
            ],
            [
              "........",
              "........",
              "..c.c.c.",
              "aabbbbbc",
              "..c.c.c.",
              "........",
              "........",
              "........",
            ],
          ],
          fps: 11,
        },
        weight: 0.5,
        flutterPx: 2.5,
        flutterHz: 4.5,
        gravity: 60,
        speedScale: 1.0,
        lifeMs: [500, 900],
      },
      {
        id: "grass",
        sprite: {
          w: 6,
          h: 6,
          rows3: [
            [".....f", "....f.", "...e..", "..e...", ".e....", "e....."],
            ["......", "...ff.", "..e..f", ".e....", "e.....", "......"],
            ["......", "......", "eeff..", "..eef.", "......", "......"],
          ],
          fps: 10,
        },
        weight: 0.5,
        flutterPx: 3,
        flutterHz: 4,
        gravity: 40,
        speedScale: 1.0,
        lifeMs: [500, 900],
      },
    ],
  },
  starlit_woods: {
    key: "starlit_woods",
    palette: {
      a: "#2b3557",
      b: "#5c6b9c",
      c: "#9ef0ff",
      d: "#ffffff",
      e: "#ffe07a",
      f: "#8a7a3a",
    },
    accent: "#5c6b9c",
    windScale: 0.6,
    iconKind: "crystal",
    kinds: [
      {
        id: "firefly",
        sprite: {
          w: 3,
          h: 3,
          rows3: [
            [".f.", "fef", ".f."],
            ["...", ".e.", "..."],
            [".f.", ".e.", ".f."],
          ],
          fps: 6,
        },
        weight: 0.55,
        flutterPx: 6,
        flutterHz: 1.2,
        gravity: 0,
        speedScale: 0.5,
        lifeMs: [800, 1200],
      },
      {
        id: "crystal",
        sprite: {
          w: 5,
          h: 5,
          rows3: [
            ["..d..", ".dcb.", ".ccb.", ".cbb.", "..b.."],
            ["...d.", "..dc.", ".ccb.", ".cb..", ".b..."],
            ["..d..", "..c..", "..c..", "..b..", "..b.."],
          ],
          fps: 10,
        },
        weight: 0.3,
        flutterPx: 1,
        flutterHz: 6,
        gravity: 120,
        speedScale: 1.0,
        lifeMs: [500, 800],
      },
      {
        id: "dark_leaf",
        sprite: {
          w: 8,
          h: 8,
          rows3: remapRows(PINE_ROWS3, { a: "a", b: "b", c: "b" }),
          fps: 10,
        },
        weight: 0.15,
        flutterPx: 2.5,
        flutterHz: 4,
        gravity: 50,
        speedScale: 0.9,
        lifeMs: [600, 900],
        farOnly: true,
      },
    ],
  },
};

export const SEASON_LIST: readonly SeasonSpec[] = SEASON_KEYS.map(
  (key) => SEASONS[key],
);

export const SEASON_INDEX: Readonly<Record<SeasonKey, number>> = Object.fromEntries(
  SEASON_KEYS.map((key, idx) => [key, idx]),
) as Record<SeasonKey, number>;

function isKnownTheme(theme: unknown): theme is ChapterMapThemeId {
  return (
    typeof theme === "string" &&
    Object.prototype.hasOwnProperty.call(THEME_MAP, theme)
  );
}

export function seasonForChapterMap(
  map?: ChapterMapWorldPayload | null,
): SeasonKey {
  if (
    map?.map_mode === "procedural" &&
    map.map_config &&
    isKnownTheme(map.map_config.theme)
  ) {
    return map.map_config.theme;
  }
  return "qingsong_hub";
}

export function seasonForChapter(
  ch?: { map_mode?: ChapterMapMode; map_config?: ChapterMapConfig | null } | null,
): SeasonKey | null {
  if (!ch || !ch.map_mode) return null;
  if (ch.map_mode === "fixed_hub") return "qingsong_hub";
  if (ch.map_mode === "procedural") {
    if (ch.map_config === undefined) return null;
    if (ch.map_config && isKnownTheme(ch.map_config.theme)) {
      return ch.map_config.theme;
    }
    return "qingsong_hub";
  }
  return null;
}

export function mirrorX(rows: readonly string[]): string[] {
  return rows.map((row) => row.split("").reverse().join(""));
}

export function expandFrames(s: PixelSprite): readonly (readonly string[])[] {
  return [s.rows3[0], s.rows3[1], s.rows3[2], mirrorX(s.rows3[1])];
}
