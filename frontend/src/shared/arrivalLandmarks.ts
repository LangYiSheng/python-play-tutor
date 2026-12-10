import { projectBackdropTile, type ProjectedBackdropPoint } from "../app/arrival";

export type ArrivalLandmarkPriority = "core" | "ambient";

export interface ArrivalLandmark {
  id: string;
  name: string;
  note: string;
  tileX: number;
  tileY: number;
  fallbackX: number;
  fallbackY: number;
  priority: ArrivalLandmarkPriority;
}

export interface ResolvedLandmarkPosition {
  x: number;
  y: number;
  xPct: number;
  yPct: number;
  flipLeft: boolean;
  inSafeViewport: boolean;
  usingFallback: boolean;
}

export type BackdropTileProjector = (
  tileX: number,
  tileY: number,
) => ProjectedBackdropPoint | null;

export const LANDMARK_SAFE_VIEWPORT = {
  minXPct: 10,
  maxXPct: 90,
  minYPct: 16,
  maxYPct: 62,
  topClearancePx: 64,
  flipLeftXPct: 66,
} as const;

/**
 * Verified town_hub.json & shared/world/world.json landmarks:
 * 4 core learning buildings + 6 ambient town buildings/scenery.
 * Every (tileX, tileY) points to the upper-center of the real sprite roof/canopy.
 */
export const ARRIVAL_LANDMARKS: readonly ArrivalLandmark[] = [
  {
    id: "mayor_hall",
    name: "镇长考场",
    note: "章节测验与学习进度都在这里看",
    tileX: 28.5,
    tileY: 11.4,
    fallbackX: 52,
    fallbackY: 36,
    priority: "core",
  },
  {
    id: "library",
    name: "小镇图书馆",
    note: "翻讲义、查例题，找管理员聊聊",
    tileX: 12.5,
    tileY: 19.6,
    fallbackX: 24,
    fallbackY: 44,
    priority: "core",
  },
  {
    id: "workshop",
    name: "练习屋",
    note: "跟着教授理清概念，随堂练一练",
    tileX: 43.5,
    tileY: 18.8,
    fallbackX: 76,
    fallbackY: 42,
    priority: "core",
  },
  {
    id: "arena",
    name: "编程实验室",
    note: "亲手写段代码，跑通公开样例",
    tileX: 36.5,
    tileY: 31.5,
    fallbackX: 64,
    fallbackY: 54,
    priority: "core",
  },
  {
    id: "cottage_north",
    name: "松岚小屋",
    note: "北坡青松旁的木屋，常听松风过檐",
    tileX: 36.53,
    tileY: 9.5,
    fallbackX: 65,
    fallbackY: 31,
    priority: "ambient",
  },
  {
    id: "waterfall",
    name: "北坡瀑布",
    note: "山涧清泉顺着石壁落进林间小溪",
    tileX: 16.0,
    tileY: 6.8,
    fallbackX: 30,
    fallbackY: 24,
    priority: "ambient",
  },
  {
    id: "north_farm",
    name: "镇东菜畦",
    note: "菜畦里种着南瓜和向日葵",
    tileX: 46.0,
    tileY: 10.6,
    fallbackX: 78,
    fallbackY: 28,
    priority: "ambient",
  },
  {
    id: "teleport_shrine",
    name: "传送晶柱",
    note: "走到晶柱旁，可以直接切换章节",
    tileX: 32.5,
    tileY: 20.1,
    fallbackX: 59,
    fallbackY: 46,
    priority: "ambient",
  },
  {
    id: "plaza_well",
    name: "广场古井",
    note: "石板路交汇处，井边摆着木长椅",
    tileX: 28.5,
    tileY: 22.6,
    fallbackX: 52,
    fallbackY: 50,
    priority: "ambient",
  },
  {
    id: "cottage_lake",
    name: "听涛小屋",
    note: "靠着镜湖边的小屋，推窗就能吹风",
    tileX: 49.53,
    tileY: 23.5,
    fallbackX: 84,
    fallbackY: 49,
    priority: "ambient",
  },
];

export function shouldFlipLandmarkLeft(xPct: number): boolean {
  return xPct > LANDMARK_SAFE_VIEWPORT.flipLeftXPct;
}

export function isWithinSafeViewport(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return false;
  }
  const xPct = (x / viewportWidth) * 100;
  const yPct = (y / viewportHeight) * 100;
  if (
    xPct < LANDMARK_SAFE_VIEWPORT.minXPct ||
    xPct > LANDMARK_SAFE_VIEWPORT.maxXPct ||
    yPct < LANDMARK_SAFE_VIEWPORT.minYPct ||
    yPct > LANDMARK_SAFE_VIEWPORT.maxYPct
  ) {
    return false;
  }
  if (
    viewportHeight >= 360 &&
    y < LANDMARK_SAFE_VIEWPORT.topClearancePx
  ) {
    return false;
  }
  return true;
}

export function resolveLandmarkPosition(
  landmark: ArrivalLandmark,
  viewportWidth: number,
  viewportHeight: number,
  projector: BackdropTileProjector = projectBackdropTile,
): ResolvedLandmarkPosition {
  const projected = projector(landmark.tileX, landmark.tileY);
  const usingFallback = projected === null;
  const x = projected
    ? projected.x
    : (landmark.fallbackX / 100) * viewportWidth;
  const y = projected
    ? projected.y
    : (landmark.fallbackY / 100) * viewportHeight;
  const xPct =
    viewportWidth > 0 ? (x / viewportWidth) * 100 : landmark.fallbackX;
  const yPct =
    viewportHeight > 0 ? (y / viewportHeight) * 100 : landmark.fallbackY;

  return {
    x,
    y,
    xPct,
    yPct,
    flipLeft: shouldFlipLandmarkLeft(xPct),
    inSafeViewport: isWithinSafeViewport(x, y, viewportWidth, viewportHeight),
    usingFallback,
  };
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Prioritizes core learning buildings first, then interleaves ambient town spots.
 */
export function buildArrivalLandmarkQueue(
  landmarks: readonly ArrivalLandmark[] = ARRIVAL_LANDMARKS,
  rng: () => number = Math.random,
): ArrivalLandmark[] {
  const core = shuffleWithRng(
    landmarks.filter((item) => item.priority === "core"),
    rng,
  );
  const ambient = shuffleWithRng(
    landmarks.filter((item) => item.priority !== "core"),
    rng,
  );
  const queue: ArrivalLandmark[] = [];
  const maxLen = Math.max(core.length, ambient.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (i < core.length) queue.push(core[i]!);
    if (i < ambient.length) queue.push(ambient[i]!);
  }
  return queue;
}

export function pickInitialVisibleLandmarkIndex(
  queue: readonly ArrivalLandmark[],
  viewportWidth: number,
  viewportHeight: number,
  projector: BackdropTileProjector = projectBackdropTile,
): number {
  let firstAmbientIndex = -1;
  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i]!;
    const pos = resolveLandmarkPosition(
      item,
      viewportWidth,
      viewportHeight,
      projector,
    );
    if (!pos.inSafeViewport) continue;
    if (item.priority === "core") return i;
    if (firstAmbientIndex === -1) firstAmbientIndex = i;
  }
  return firstAmbientIndex;
}

export function findNextVisibleLandmarkIndex(
  queue: readonly ArrivalLandmark[],
  currentIndex: number,
  delta: 1 | -1,
  viewportWidth: number,
  viewportHeight: number,
  projector: BackdropTileProjector = projectBackdropTile,
): number {
  const len = queue.length;
  if (len === 0) return -1;
  const start = currentIndex < 0 ? (delta > 0 ? -1 : 0) : currentIndex;
  for (let step = 1; step <= len; step += 1) {
    const candidate = (((start + step * delta) % len) + len) % len;
    const pos = resolveLandmarkPosition(
      queue[candidate]!,
      viewportWidth,
      viewportHeight,
      projector,
    );
    if (pos.inSafeViewport) return candidate;
  }
  return -1;
}

export function collectVisibleLandmarkPositions(
  landmarks: readonly ArrivalLandmark[],
  viewportWidth: number,
  viewportHeight: number,
  projector: BackdropTileProjector = projectBackdropTile,
): Array<{ id: string; x: number; y: number }> {
  const result: Array<{ id: string; x: number; y: number }> = [];
  for (const landmark of landmarks) {
    const pos = resolveLandmarkPosition(
      landmark,
      viewportWidth,
      viewportHeight,
      projector,
    );
    if (pos.inSafeViewport) {
      result.push({ id: landmark.id, x: pos.x, y: pos.y });
    }
  }
  return result;
}
