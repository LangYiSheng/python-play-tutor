import type { ChapterCompiledMap } from "../../../shared/world/chapterMap";
import { chapterStarSummary, type TaskChapter } from "../shared/chapterTasks";
import type { Chapter, World } from "../shared/types";
import {
  buildingMessage,
  gateEdgeName,
  getWorldMap,
  mapTargets,
  portalAvailable,
  portalBlockedMessage,
  portalRoute,
  worldConfig,
  worldTargetHint,
  type WorldBounds,
  type WorldRuntime,
  type WorldStageContext,
  type WorldTarget,
} from "../game/config/worldConfig";

export type MapFilterKind = "all" | "buildings" | "people";

export type MapTargetIconName =
  | "star"
  | "arrowDown"
  | "arrowRight"
  | "people"
  | "building"
  | "compass";

export interface MapChoice {
  key: string;
  id: string;
  label: string;
  mapKey: string;
  x: number;
  y: number;
  category: "building" | "person" | "place";
  description: string;
  target?: WorldTarget;
}

export interface ChapterMapOption {
  value: number;
  label: string;
}

export function targetIcon(
  target: Pick<MapChoice, "id" | "category">,
): MapTargetIconName {
  if (target.id === "teleport_shrine") return "star";
  if (target.id === "chapter_entry") return "arrowDown";
  if (target.id === "chapter_exit") return "arrowRight";
  if (target.category === "person") return "people";
  if (target.category === "building") return "building";
  return "compass";
}

export function buildChapterMapOptions(
  orderedChapters: readonly Chapter[],
  taskChapters: readonly TaskChapter[],
  currentChapterId: number | null | undefined,
  isChapterUnlocked: (chapterId: number) => boolean,
): ChapterMapOption[] {
  return orderedChapters.map((chapter) => {
    const unlocked = isChapterUnlocked(chapter.id);
    const summary = chapterStarSummary(
      taskChapters.find((item) => item.id === chapter.id),
    );
    const status = !unlocked
      ? "未解锁"
      : !summary
        ? "进度待载入"
        : summary.bossReopened > 0
          ? "测验待补答"
          : summary.threshold > 0
            ? `${summary.earned}/${summary.threshold}★`
            : summary.chapterCleared
              ? "已通关"
              : "探索中";
    return {
      value: chapter.id,
      label: `第 ${chapter.order_index} 章 · ${chapter.title} · ${status}${chapter.id === currentChapterId ? " · 当前所在" : ""}`,
    };
  });
}

export function buildMapChoices(
  previewMapKey: string,
  world: World | null | undefined,
  previewStage: WorldStageContext,
  compiledMap?: ChapterCompiledMap | null,
): MapChoice[] {
  const runtime: WorldRuntime = {
    building_access: world?.building_access,
    stageContext: previewStage,
    compiledMap: compiledMap ?? null,
    chapterMap:
      compiledMap !== undefined ? undefined : (world?.chapter_map ?? null),
  };
  const currentMap = getWorldMap(previewMapKey, runtime);
  const exitEdge = gateEdgeName(
    compiledMap?.stage_points.exit.edge ??
      (compiledMap === undefined &&
      world?.chapter_map?.map_mode === "procedural"
        ? world.chapter_map.map_compiled?.stage_points.exit.edge
        : undefined),
    "东门",
  );
  const places: MapChoice[] = mapTargets(previewMapKey, runtime)
    .filter((target) => {
      if (
        (target.id === "chapter_entry" || target.id === "chapter_exit") &&
        !worldTargetHint(target, [], runtime)
      ) {
        return false;
      }
      const building =
        target.building ??
        currentMap.buildings.find((item) => item.id === target.portal?.building_id);
      if (building && building.status === "closed" && !building.portal_id) {
        return false;
      }
      return true;
    })
    .map((target) => {
      const building =
        target.building ??
        currentMap.buildings.find((item) => item.id === target.portal?.building_id);
      return {
        key: `place:${target.id}`,
        id: building?.id ?? target.id,
        label:
          target.id === "chapter_exit"
            ? previewStage.exitUnlocked
              ? `${exitEdge}出口 · 已解锁`
              : `${exitEdge}出口 · 未解锁`
            : (building?.label ?? target.label),
        mapKey: previewMapKey,
        x: target.x,
        y: target.y,
        target,
        category: building || target.portal ? "building" : "place",
        description: building
          ? buildingMessage(building)
          : target.id === "chapter_exit" && !previewStage.exitUnlocked
            ? previewStage.exitBlockedMessage
            : target.portal
              ? target.portal.action_label
              : target.label,
      };
    });

  const people: MapChoice[] = (world?.npcs ?? [])
    .filter((npc) => npc.map_key === previewMapKey)
    .map((npc) => ({
      key: `person:${npc.key}`,
      id: npc.key,
      label: npc.name,
      mapKey: npc.map_key,
      x: npc.tile_x,
      y: npc.tile_y,
      category: "person",
      description: `前往${npc.name}身边交谈。`,
    }));

  return [...places, ...people];
}

export function filterMapChoices(
  choices: readonly MapChoice[],
  filter: MapFilterKind,
): MapChoice[] {
  return choices.filter(
    (target) =>
      filter === "all" ||
      (filter === "people"
        ? target.category === "person"
        : target.category === "building"),
  );
}

export function resolveMapNavigationBlock(options: {
  selected: MapChoice | undefined;
  world: World | null | undefined;
  otherChapter: boolean;
  selectedChapterUnlocked: boolean;
  selectedChapterLockReason: string;
}): string {
  const {
    selected,
    world,
    otherChapter,
    selectedChapterUnlocked,
    selectedChapterLockReason,
  } = options;
  const player = world?.player;
  const flags = world?.flags ?? [];
  if (!selected || !player) return "";
  if (otherChapter && !selectedChapterUnlocked) return selectedChapterLockReason;
  if (selected.target?.portal && !portalAvailable(selected.target.portal, flags, world ?? undefined)) {
    return (
      portalBlockedMessage(selected.target.portal, world ?? undefined) ||
      "这个入口尚未开放。"
    );
  }
  if (otherChapter || player.map_key === selected.mapKey) return "";
  if (portalRoute(player.map_key, selected.mapKey, flags, worldConfig, world ?? undefined)) {
    return "";
  }
  const allFlags = [
    ...new Set(worldConfig.portals.flatMap((portal) => portal.required_flags)),
  ];
  const route = portalRoute(player.map_key, selected.mapKey, allFlags);
  const blocked = route?.find(
    (portal) => !portalAvailable(portal, flags, world ?? undefined),
  );
  return (
    (blocked && portalBlockedMessage(blocked, world ?? undefined)) ||
    "暂时没有可通行的路线。"
  );
}

export type MarkerEdgeClass = "edge-left" | "edge-right" | "edge-top" | "edge-bottom";

export interface FittedMapSize {
  width: number;
  height: number;
}

export function computeMarkerPercentPosition(
  x: number,
  y: number,
  bounds: WorldBounds,
): { left: string; top: string } {
  return {
    left: `${((x + 0.5 - bounds.x) / bounds.width) * 100}%`,
    top: `${((y + 0.5 - bounds.y) / bounds.height) * 100}%`,
  };
}

export function computeMarkerEdgeClasses(
  x: number,
  y: number,
  bounds: WorldBounds,
): MarkerEdgeClass[] {
  if (bounds.width <= 0 || bounds.height <= 0) return [];
  const rx = (x + 0.5 - bounds.x) / bounds.width;
  const ry = (y + 0.5 - bounds.y) / bounds.height;
  const classes: MarkerEdgeClass[] = [];
  if (rx > 0.85) classes.push("edge-right");
  else if (rx < 0.15) classes.push("edge-left");
  if (ry > 0.88) classes.push("edge-bottom");
  else if (ry < 0.12) classes.push("edge-top");
  return classes;
}

export function computeFittedMapWidth(
  compact: boolean,
  stageWidth: number,
  stageHeight: number,
  bounds: WorldBounds,
): number {
  const safeWidth = Math.floor(Math.max(0, stageWidth));
  if (compact) return Math.max(560, safeWidth);
  const safeHeight = Math.floor(Math.max(0, stageHeight));
  if (safeWidth > 0 && safeHeight > 0 && bounds.width > 0 && bounds.height > 0) {
    return Math.max(0, Math.floor(Math.min(safeWidth, (safeHeight * bounds.width) / bounds.height)));
  }
  return 0;
}

export function computeFittedMapSize(
  compact: boolean,
  stageWidth: number,
  stageHeight: number,
  bounds: WorldBounds,
): FittedMapSize | null {
  const width = computeFittedMapWidth(compact, stageWidth, stageHeight, bounds);
  if (width <= 0 || bounds.width <= 0 || bounds.height <= 0) return null;
  const rawHeight = (width * bounds.height) / bounds.width;
  const safeStageHeight = Math.floor(Math.max(0, stageHeight));
  const height = compact
    ? Math.max(1, Math.floor(rawHeight))
    : Math.max(1, Math.min(safeStageHeight, Math.floor(rawHeight)));
  return { width, height };
}
