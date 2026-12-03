import type { ChapterMapScaleMode, ChapterMapThemeId } from "./types";

export interface ChapterThemeSpec {
  id: ChapterMapThemeId;
  name: string;
  subtitle: string;
  badgeColor: string;
  defaultTime: "day" | "night";
  shrineSprite: string;
  fenceKind: 1 | 2;
  primaryTrees: string[];
  secondaryTrees: string[];
  flowerDensity: number;
  petalMode: string;
}

export const CHAPTER_THEME_ORDER: readonly ChapterMapThemeId[] = [
  "spring_academy",
  "cascade_foothills",
  "water_boardwalk",
  "pastoral_harvest",
  "starlit_woods",
] as const;

export const THEME_LIST: readonly ChapterThemeSpec[] = [
  {
    id: "spring_academy",
    name: "春樱书院",
    subtitle: "樱花春橡 · 暖石广场 · 露天阅读角 · 清浅泮池",
    badgeColor: "#c97b96",
    defaultTime: "day",
    shrineSprite: "crystal_cyan",
    fenceKind: 1,
    primaryTrees: ["tree_15", "tree_12", "tree_13", "tree_14"],
    secondaryTrees: ["tree_01", "tree_04", "tree_11", "tree_13", "tree_14"],
    flowerDensity: 0.24,
    petalMode: "sakura",
  },
  {
    id: "cascade_foothills",
    name: "飞瀑山麓",
    subtitle: "北侧高差悬崖 · 蜿蜒山涧溪流 · 冷杉松林 · 晶石矿洞",
    badgeColor: "#4c7a8c",
    defaultTime: "day",
    shrineSprite: "crystal_cyan",
    fenceKind: 1,
    primaryTrees: ["tree_07", "tree_08", "tree_09", "tree_10", "tree_06"],
    secondaryTrees: ["tree_02", "tree_03", "tree_01", "tree_07", "tree_08"],
    flowerDensity: 0.13,
    petalMode: "pine",
  },
  {
    id: "water_boardwalk",
    name: "水乡栈道",
    subtitle: "阔水护城河湾 · 纵横木栈石桥 · 睡莲波光 · 临水观景台",
    badgeColor: "#3f8384",
    defaultTime: "day",
    shrineSprite: "crystal_cyan",
    fenceKind: 1,
    primaryTrees: ["tree_13", "tree_14", "tree_04", "tree_11"],
    secondaryTrees: ["tree_01", "tree_03", "tree_11", "tree_13", "tree_14"],
    flowerDensity: 0.19,
    petalMode: "water_breeze",
  },
  {
    id: "pastoral_harvest",
    name: "田园晴野",
    subtitle: "沿街围合菜畦 · 木栅院落 · 鲜果市集摊 · 耕耘农人",
    badgeColor: "#b57b3c",
    defaultTime: "day",
    shrineSprite: "crystal_amber",
    fenceKind: 1,
    primaryTrees: ["tree_13", "tree_14", "tree_04", "tree_11"],
    secondaryTrees: ["tree_01", "tree_03", "tree_13", "tree_14", "tree_11"],
    flowerDensity: 0.21,
    petalMode: "meadow",
  },
  {
    id: "starlit_woods",
    name: "星夜晶林",
    subtitle: "石矮墙秘院 · 荧光林地 · 琥珀青晶簇 · 篝火浅潭",
    badgeColor: "#5c6b9c",
    defaultTime: "night",
    shrineSprite: "crystal_cyan",
    fenceKind: 2,
    primaryTrees: ["tree_07", "tree_09", "tree_10", "tree_08", "tree_06"],
    secondaryTrees: ["tree_06", "tree_08", "tree_02", "tree_03", "tree_12"],
    flowerDensity: 0.16,
    petalMode: "firefly_woods",
  },
];

export const THEME_MAP: Record<ChapterMapThemeId, ChapterThemeSpec> = Object.fromEntries(
  THEME_LIST.map((t) => [t.id, t]),
) as Record<ChapterMapThemeId, ChapterThemeSpec>;

export const SCALE_MODES: readonly { id: ChapterMapScaleMode; label: string; desc: string }[] = [
  { id: "auto", label: "随机尺幅", desc: "按种子自动选取紧凑 / 标准 / 开阔尺幅" },
  { id: "compact", label: "紧凑", desc: "44×34 ~ 48×38 · 节奏明快" },
  { id: "standard", label: "标准", desc: "54×42 ~ 58×46 · 均衡舒展" },
  { id: "expansive", label: "开阔", desc: "64×50 ~ 72×54 · 宏大水陆景观" },
];

export const SCALE_POOLS: Record<"compact" | "standard" | "expansive", [number, number][]> = {
  compact: [
    [44, 34],
    [46, 36],
    [48, 36],
    [48, 38],
  ],
  standard: [
    [54, 42],
    [56, 44],
    [58, 44],
    [58, 46],
  ],
  expansive: [
    [64, 50],
    [66, 50],
    [68, 52],
    [72, 54],
  ],
};

export function defaultThemeForChapterOrder(orderIndex: number): ChapterMapThemeId {
  const idx = Math.max(0, (Math.max(2, Math.trunc(orderIndex)) - 2)) % CHAPTER_THEME_ORDER.length;
  return CHAPTER_THEME_ORDER[idx]!;
}
