import definition from "../../../../shared/world/world.json";
import { mapRenderBounds, type WorldBounds } from "../../../../shared/world/mapRender";
import {
  THEME_MAP,
  type ChapterCompiledMap,
  type ChapterMapWorldPayload,
} from "../../../../shared/world/chapterMap";
import type { Npc, Player, World } from "../../shared/types";
import { chapterRequirements, type TaskChapter } from "../../shared/chapterTasks";
import type { Chapter } from "../../shared/types";
import { findPath, type Tile } from "../pathfinding";

export interface WorldBuilding {
  id: string;
  object_name: string;
  label: string;
  purpose: string;
  status: "open" | "landmark" | "closed";
  anchor: Tile;
  portal_id?: string;
}
export interface WorldMapConfig {
  label: string;
  width: number;
  height: number;
  renderer: "tiled";
  asset?: string;
  buildings: WorldBuilding[];
  walk_bounds?: WorldBounds;
  render_bounds?: WorldBounds;
  camera_mode?: "centered" | "bounded";
}
export { mapRenderBounds, type WorldBounds };
export interface WorldPortal {
  id: string;
  label: string;
  action_label: string;
  from: { map_key: string; tile_x: number; tile_y: number; radius: number };
  to: Player;
  required_flags: string[];
  blocked_message: string;
  building_id?: string;
}
export interface WorldDefinition {
  schema_version: number;
  default_spawn: Player;
  maps: Record<string, WorldMapConfig>;
  interactions: Record<string, WorldInteraction>;
  portals: WorldPortal[];
  portal_marker?: { asset: string; width: number; height: number };
}
export interface InteractionPoint { map_key: string; tile_x: number; tile_y: number }
export interface WorldInteraction {
  label: string; kind: "object" | "building"; building_id?: string;
  map_key?: string; tile_x?: number; tile_y?: number; points?: InteractionPoint[];
}
export const worldConfig = definition as WorldDefinition;
export const MARKET_MAPS = new Set<string>([
  "market_hub",
  "market_tailor",
  "market_academy",
  "market_cottage",
]);
export function isMarketMap(mapKey?: string | null): boolean {
  return Boolean(mapKey && MARKET_MAPS.has(mapKey));
}

const MARKET_MAP_LABELS: Record<string, string> = {
  market_hub: worldConfig.maps.market_hub?.label ?? "松荫集",
  market_tailor: worldConfig.maps.market_tailor?.label ?? "松荫衣装铺",
  market_academy: worldConfig.maps.market_academy?.label ?? "松荫书院",
  market_cottage: worldConfig.maps.market_cottage?.label ?? "学子小屋",
};

const MARKET_BUILDING_LABELS: Record<string, { label: string; purpose: string }> =
  Object.fromEntries(
    (worldConfig.maps.market_hub?.buildings ?? []).map((b) => [
      b.id,
      { label: b.label, purpose: b.purpose },
    ]),
  );

const MARKET_INTERACTION_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(worldConfig.interactions)
    .filter(([key]) => key.startsWith("market_"))
    .map(([key, item]) => [key, item.label]),
);

const MARKET_INTERACTION_HINTS: Record<string, string> = {
  market_shrine: "使用往返晶柱",
  market_pet_yard: "探望伴宠小院",
  market_zen_stall: "翻阅 Python 之禅",
  market_bounty_board: "查看悬赏委托",
  market_star_ranking: "查看星光榜",
  market_photo_wall: "查看班级合影墙",
  market_tailor_counter: "逛松荫衣装铺",
  market_academy_library: "打开资料总览",
  market_academy_arena: "进入无限训练场",
  market_cottage_decor: "布置学子小屋",
  market_cottage_frames: "装裱精选代码",
};

const MARKET_PORTAL_LABELS: Record<string, { label: string; action_label: string }> = {
  market_academy_door: { label: "松荫书院入口", action_label: "进入松荫书院" },
  market_academy_exit: { label: "返回松荫集", action_label: "离开松荫书院，返回松荫集" },
  market_tailor_door: { label: "青松裁缝铺入口", action_label: "进入青松裁缝铺" },
  market_tailor_exit: { label: "返回松荫集", action_label: "离开青松裁缝铺，返回松荫集" },
  market_cottage_door: { label: "学子小屋入口", action_label: "进入学子小屋" },
  market_cottage_exit: { label: "返回松荫集", action_label: "离开学子小屋，返回松荫集" },
};

function isGarbledLabel(text?: string | null): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  return !trimmed || /^\?+$/.test(trimmed);
}

export function marketLabelOr(raw: string | undefined, fallback: string): string {
  return isGarbledLabel(raw) ? fallback : raw!;
}
export interface WorldStageContext {
  chapterId: number | null;
  orderIndex: number;
  title: string;
  hasPrev: boolean;
  prevLabel: string;
  hasNext: boolean;
  nextLabel: string;
  exitUnlocked: boolean;
  exitBlockedMessage: string;
}
export function gateEdgeName(
  edge?: "north" | "south" | "east" | "west",
  fallback = "东门",
): string {
  if (edge === "north") return "北门";
  if (edge === "south") return "南门";
  if (edge === "east") return "东门";
  if (edge === "west") return "西门";
  return fallback;
}
export function stageContextFor(
  id: number | null,
  chapters: Chapter[],
  tasks?: TaskChapter,
  compiledMap?: ChapterCompiledMap | null,
  demoPass = false,
): WorldStageContext {
  const index = chapters.findIndex(chapter => chapter.id === id);
  const current = chapters[index], previous = chapters[index - 1], next = current && chapters[index + 1];
  const { completed, summary } = chapterRequirements(tasks);
  const gate = gateEdgeName(compiledMap?.stage_points.exit.edge, "东门");
  return {
    chapterId: id, orderIndex: current?.order_index ?? 0, title: current?.title ?? "",
    hasPrev: !!previous, prevLabel: previous?.title ?? "", hasNext: !!next, nextLabel: next?.title ?? "",
    exitUnlocked: !!next && (demoPass || completed),
    exitBlockedMessage: summary ? `${gate}还没开。本章还需：${summary}。` : `通关本章后，${gate}才会开放。`,
  };
}
export type WorldRuntime = Pick<World, "building_access"> & {
  stageContext?: WorldStageContext;
  chapterMap?: ChapterMapWorldPayload | null;
  compiledMap?: ChapterCompiledMap | null;
};
export function activeCompiledTownMap(runtime?: WorldRuntime | null): ChapterCompiledMap | null {
  if (runtime?.compiledMap) return runtime.compiledMap;
  if (runtime?.chapterMap?.map_mode === "procedural" && runtime.chapterMap.map_compiled) {
    return runtime.chapterMap.map_compiled;
  }
  return null;
}
export interface WorldTarget extends Tile {
  id: string;
  map_key: string;
  label: string;
  kind: "npc" | "object" | "building" | "portal";
  radius: number;
  portal?: WorldPortal;
  building?: WorldBuilding;
  points?: Tile[];
}
export function getWorldMap(key: string, runtime?: WorldRuntime | null): WorldMapConfig {
  const rawMap = worldConfig.maps[key];
  if (!rawMap) throw new Error("地图配置不存在，请重新进入小镇。");
  if (isMarketMap(key)) {
    return {
      ...rawMap,
      label: marketLabelOr(rawMap.label, MARKET_MAP_LABELS[key] ?? rawMap.label),
      buildings: rawMap.buildings.map((b) => {
        const fb = MARKET_BUILDING_LABELS[b.id];
        if (!fb) return b;
        return {
          ...b,
          label: marketLabelOr(b.label, fb.label),
          purpose: marketLabelOr(b.purpose, fb.purpose),
        };
      }),
    };
  }
  const map = rawMap;
  if (key !== "town_hub") return map;
  const compiled = activeCompiledTownMap(runtime);
  if (!compiled) return map;
  const themeId = runtime?.chapterMap?.map_config?.theme;
  const themeName = themeId && THEME_MAP[themeId] ? THEME_MAP[themeId].name : "";
  return {
    ...map,
    label: themeName ? `青松学镇 · ${themeName}` : map.label,
    width: compiled.width,
    height: compiled.height,
    walk_bounds: compiled.walk_bounds,
    render_bounds: compiled.render_bounds,
    camera_mode: "bounded",
    buildings: compiled.buildings.map((b) => {
      const canonical = b.core
        ? map.buildings.find((item) => item.id === b.id)
        : undefined;
      return {
        id: b.id,
        object_name: b.object_name,
        label: canonical?.label ?? b.label,
        purpose: canonical?.purpose ?? b.purpose,
        status: b.core ? "open" : "closed",
        anchor: { x: b.anchor.x, y: b.anchor.y },
        ...(b.portal_id ? { portal_id: b.portal_id } : {}),
      };
    }),
  };
}
export function resolveWorldPortals(runtime?: WorldRuntime | null): WorldPortal[] {
  const basePortals = worldConfig.portals.map((portal) => {
    const fb = MARKET_PORTAL_LABELS[portal.id];
    if (!fb) return portal;
    return {
      ...portal,
      label: marketLabelOr(portal.label, fb.label),
      action_label: marketLabelOr(portal.action_label, fb.action_label),
    };
  });
  const compiled = activeCompiledTownMap(runtime);
  if (!compiled) return basePortals;
  return basePortals.map((portal) => {
    if (portal.from.map_key === "town_hub" && portal.building_id) {
      const building = compiled.buildings.find(
        (b) => b.id === portal.building_id || b.portal_id === portal.id,
      );
      if (building) {
        return {
          ...portal,
          from: {
            ...portal.from,
            tile_x: building.anchor.x,
            tile_y: building.anchor.y,
          },
        };
      }
    }
    if (portal.to.map_key === "town_hub" && portal.id.endsWith("_exit")) {
      const buildingId = portal.id.replace(/_exit$/, "");
      const building = compiled.buildings.find((b) => b.id === buildingId);
      if (building) {
        return {
          ...portal,
          to: {
            ...portal.to,
            tile_x: building.anchor.x,
            tile_y: building.anchor.y,
          },
        };
      }
    }
    return portal;
  });
}
export function mapWalkBounds(map: WorldMapConfig): WorldBounds {
  return map.walk_bounds ?? { x: 0, y: 0, width: map.width, height: map.height };
}
export function withinWalkBounds(map: WorldMapConfig, x: number, y: number): boolean {
  const bounds = mapWalkBounds(map);
  return x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height;
}
export function mapCameraBounds(map: WorldMapConfig): WorldBounds | null {
  return map.camera_mode === "centered" ? null : mapRenderBounds(map);
}
export function portalAvailable(portal: WorldPortal, flags: readonly string[], runtime?: WorldRuntime | null) {
  if (runtime?.building_access && portal.building_id) {
    if (isMarketMap(portal.to.map_key) && !(portal.building_id in runtime.building_access)) {
      return portal.required_flags.every(flag => flags.includes(flag));
    }
    return runtime.building_access[portal.building_id]?.can_enter === true;
  }
  return portal.required_flags.every(flag => flags.includes(flag));
}
export function portalBlockedMessage(portal: WorldPortal, runtime?: WorldRuntime | null) {
  return (portal.building_id && runtime?.building_access?.[portal.building_id]?.blocked_message) || portal.blocked_message;
}
export function interactionPoints(interaction: WorldInteraction): InteractionPoint[] {
  return interaction.points ?? [{ map_key: interaction.map_key!, tile_x: interaction.tile_x!, tile_y: interaction.tile_y! }];
}
export function mapTargets(mapKey: string, runtime?: WorldRuntime | null): WorldTarget[] {
  const targets = new Map<string, WorldTarget>();
  const portals = resolveWorldPortals(runtime);
  const compiled = mapKey === "town_hub" ? activeCompiledTownMap(runtime) : null;
  for (const portal of portals.filter(item => item.from.map_key === mapKey)) {
    targets.set(portal.id, { id: portal.id, map_key: mapKey, x: portal.from.tile_x, y: portal.from.tile_y, label: portal.label, kind: "portal", radius: portal.from.radius, portal });
  }
  const buildings = getWorldMap(mapKey, runtime).buildings;
  for (const [id, item] of Object.entries(worldConfig.interactions)) {
    let points = interactionPoints(item).filter(point => point.map_key === mapKey);
    if (compiled && mapKey === "town_hub") {
      if (id === "teleport_shrine") {
        points = [{
          map_key: "town_hub",
          tile_x: compiled.stage_points.teleport_shrine.interact_x,
          tile_y: compiled.stage_points.teleport_shrine.interact_y,
        }];
      } else if (id === "chapter_entry") {
        points = [{
          map_key: "town_hub",
          tile_x: compiled.stage_points.entry.tile_x,
          tile_y: compiled.stage_points.entry.tile_y,
        }];
      } else if (id === "chapter_exit") {
        points = [{
          map_key: "town_hub",
          tile_x: compiled.stage_points.exit.tile_x,
          tile_y: compiled.stage_points.exit.tile_y,
        }];
      }
    }
    if (!points.length || targets.has(id)) continue;
    const building = buildings.find(candidate => candidate.id === (item.building_id ?? id));
    if (building?.portal_id && targets.has(building.portal_id)) continue;
    const label = MARKET_INTERACTION_LABELS[id]
      ? marketLabelOr(item.label, MARKET_INTERACTION_LABELS[id]!)
      : item.label;
    targets.set(id, { id, map_key: mapKey, x: points[0]!.tile_x, y: points[0]!.tile_y, label, kind: item.kind, radius: 2, building,
      points: points.length > 1 ? points.map(point => ({ x: point.tile_x, y: point.tile_y })) : undefined });
  }
  for (const building of buildings) {
    if (building.portal_id || targets.has(building.id)) continue;
    targets.set(building.id, { id: building.id, map_key: mapKey, ...building.anchor, label: building.label, kind: "building", radius: 2, building });
  }
  return [...targets.values()];
}
export function resolveWorldTargets(id: string, npcs: readonly Npc[], runtime?: WorldRuntime | null): WorldTarget[] {
  const npc = npcs.find(item => item.key === id);
  if (npc) return [{ id, map_key: npc.map_key, x: npc.tile_x, y: npc.tile_y, label: npc.name, kind: "npc", radius: 2 }];
  const portals = resolveWorldPortals(runtime);
  const targets: WorldTarget[] = [];
  for (const mapKey of Object.keys(worldConfig.maps)) {
    const map = getWorldMap(mapKey, runtime);
    const portalBuilding = portals.find(item => item.id === id)?.building_id;
    const building = map.buildings.find(item => item.id === id || item.object_name === id || item.id === portalBuilding);
    const options = mapTargets(mapKey, runtime);
    const target = options.find(item => item.id === (building?.portal_id ?? building?.id ?? id));
    if (target) targets.push(...(target.points?.map(point => ({ ...target, ...point })) ?? [target]));
  }
  return targets;
}
export function resolveWorldTarget(id: string, npcs: readonly Npc[], runtime?: WorldRuntime | null): WorldTarget | undefined {
  return resolveWorldTargets(id, npcs, runtime)[0];
}
export function portalRoute(from: string, to: string, flags: readonly string[], config = worldConfig, runtime?: WorldRuntime | null): WorldPortal[] | null {
  if (from === to) return [];
  const portals = config === worldConfig ? resolveWorldPortals(runtime) : config.portals;
  const queue: { map: string; route: WorldPortal[] }[] = [{ map: from, route: [] }];
  const visited = new Set([from]);
  for (const current of queue) {
    for (const portal of portals) {
      if (portal.from.map_key !== current.map || !portalAvailable(portal, flags, runtime) || visited.has(portal.to.map_key)) continue;
      const route = [...current.route, portal];
      if (portal.to.map_key === to) return route;
      visited.add(portal.to.map_key);
      queue.push({ map: portal.to.map_key, route });
    }
  }
  return null;
}
export function buildingMessage(building: WorldBuilding) {
  const purpose = building.purpose.replace(/(?:室内)?暂未开放[。；，]?/g, "").trim().replace(/[，；、]+$/, "");
  return purpose ? `${building.label}：${purpose}` : building.label;
}
export function worldTargetHint(target: WorldTarget, flags: readonly string[], runtime?: WorldRuntime | null) {
  const stage = runtime?.stageContext;
  if (target.id === "teleport_shrine") return "打开章节传送";
  if (MARKET_INTERACTION_HINTS[target.id]) return MARKET_INTERACTION_HINTS[target.id]!;
  if (target.id === "chapter_entry") return stage?.hasPrev ? "返回上一章" : "";
  if (target.id === "chapter_exit") {
    const gate = gateEdgeName(activeCompiledTownMap(runtime)?.stage_points.exit.edge, "东门");
    return stage?.hasNext ? (stage.exitUnlocked ? "前往下一章" : `查看${gate}出口`) : "";
  }
  if (target.kind === "npc") return "交谈";
  if (target.portal) return portalAvailable(target.portal, flags, runtime) ? (/返回|离开/.test(target.portal.action_label) || target.portal.id.endsWith("_exit") ? "返回" : "进入") : "";
  if (target.building) return "";
  return "查看";
}
export function nearbyWorldTarget(position: Tile & { map_key: string }, targets: readonly WorldTarget[], flags: readonly string[], preferredId?: string, runtime?: WorldRuntime | null): WorldTarget | undefined {
  let best: WorldTarget | undefined;
  let bestDistance = Infinity;
  for (const target of targets) {
    if (target.map_key !== position.map_key || (preferredId && target.id !== preferredId) || !worldTargetHint(target, flags, runtime)) continue;
    const distance = Math.abs(target.x - position.x) + Math.abs(target.y - position.y);
    if (distance > target.radius || distance >= bestDistance) continue;
    best = target;
    bestDistance = distance;
  }
  return best;
}
export function reachableTargetApproach(start: Tile, targets: readonly WorldTarget[], width: number, height: number,
  blocked: (x: number, y: number) => boolean, preferredPoint?: Tile) {
  let best: { target: WorldTarget; point: Tile; path: Tile[]; score: number } | null = null;
  for (const target of targets) {
    const approach = reachableApproach(start, target, target.radius, width, height, blocked);
    if (!approach) continue;
    const score = (preferredPoint ? Math.abs(target.x - preferredPoint.x) + Math.abs(target.y - preferredPoint.y) : 0) * width * height + approach.path.length;
    if (!best || score < best.score) best = { target, ...approach, score };
  }
  return best;
}
export function reachableApproach(start: Tile, target: Tile, radius: number, width: number, height: number, blocked: (x: number, y: number) => boolean) {
  let best: { point: Tile; path: Tile[] } | null = null;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > radius) continue;
      const point = { x: target.x + dx, y: target.y + dy };
      if (point.x < 0 || point.y < 0 || point.x >= width || point.y >= height || blocked(point.x, point.y)) continue;
      const path = findPath(start, point, width, height, blocked);
      if (!path.length && (point.x !== start.x || point.y !== start.y)) continue;
      if (!best || path.length < best.path.length) best = { point, path };
    }
  }
  return best;
}
