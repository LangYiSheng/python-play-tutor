import type { ChapterCompiledMap } from "../../../../../shared/world/chapterMap";
import type { ChapterTravel, Player } from "../../../shared/types";
import type { WorldRuntime } from "../../config/worldConfig";

export type GateEdge = "north" | "south" | "east" | "west";

export interface Vec2 {
  x: number;
  y: number;
}

export interface TilePt {
  x: number;
  y: number;
}

export const OUTWARD: Readonly<Record<GateEdge, Vec2>> = {
  north: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 },
};

export const inward = (e: GateEdge): Vec2 => ({
  x: -OUTWARD[e].x || 0,
  y: -OUTWARD[e].y || 0,
});

export const FIXED_HUB_GATES = {
  entry: "south",
  exit: "east",
} as const;

const FIXED_HUB_GATE_TILES: Readonly<Record<"entry" | "exit", TilePt>> = {
  entry: { x: 28, y: 42 },
  exit: { x: 54, y: 27 },
};

export const FIXED_HUB_SHRINE: TilePt = { x: 32, y: 22 };

const MAP_RAIN_LEN = Math.hypot(0.24, 0.97);
export const MAP_RAIN_VEC: Vec2 = {
  x: 0.24 / MAP_RAIN_LEN,
  y: 0.97 / MAP_RAIN_LEN,
};

function compiledMapOf(runtime?: WorldRuntime): ChapterCompiledMap | null {
  if (runtime?.compiledMap) return runtime.compiledMap;
  if (
    runtime?.chapterMap?.map_mode === "procedural" &&
    runtime.chapterMap.map_compiled
  ) {
    return runtime.chapterMap.map_compiled;
  }
  return null;
}

export function edgeOfTile(x: number, y: number, w: number, h: number): GateEdge {
  const distNorth = y;
  const distSouth = h - 1 - y;
  const distWest = x;
  const distEast = w - 1 - x;
  let best: GateEdge = "north";
  let minDist = distNorth;
  if (distSouth < minDist) {
    minDist = distSouth;
    best = "south";
  }
  if (distWest < minDist) {
    minDist = distWest;
    best = "west";
  }
  if (distEast < minDist) {
    best = "east";
  }
  return best;
}

export function crossedGate(
  gate: { tileX: number; tileY: number; edge?: GateEdge },
  fallback: GateEdge,
  fromX: number, fromY: number, toX: number, toY: number,
): boolean {
  const outward = OUTWARD[gate.edge ?? fallback];
  return toX === gate.tileX && toY === gate.tileY &&
    (toX - fromX) * outward.x + (toY - fromY) * outward.y > 0;
}

export function gateFor(
  runtime: WorldRuntime | undefined,
  which: "entry" | "exit",
): { edge: GateEdge; tile: TilePt } {
  const compiled = compiledMapOf(runtime);
  if (compiled) {
    const gate = compiled.stage_points[which];
    return {
      edge: gate.edge,
      tile: { x: gate.tile_x, y: gate.tile_y },
    };
  }
  return {
    edge: FIXED_HUB_GATES[which],
    tile: { ...FIXED_HUB_GATE_TILES[which] },
  };
}

export function shrineTile(runtime: WorldRuntime | undefined): TilePt {
  const compiled = compiledMapOf(runtime);
  if (compiled) {
    const s = compiled.stage_points.teleport_shrine;
    return { x: s.tile_x, y: s.tile_y };
  }
  return { ...FIXED_HUB_SHRINE };
}

export type TravelTrigger =
  | { kind: "gate"; edge: GateEdge; exitVec: Vec2; gateTile: TilePt }
  | { kind: "shrine"; tile: TilePt }
  | { kind: "map" };

export function departureTrigger(
  mode: ChapterTravel["mode"],
  runtime?: WorldRuntime,
): TravelTrigger {
  if (mode === "next_chapter") {
    const gate = gateFor(runtime, "exit");
    return {
      kind: "gate",
      edge: gate.edge,
      exitVec: OUTWARD[gate.edge],
      gateTile: gate.tile,
    };
  }
  if (mode === "prev_chapter") {
    const gate = gateFor(runtime, "entry");
    return {
      kind: "gate",
      edge: gate.edge,
      exitVec: OUTWARD[gate.edge],
      gateTile: gate.tile,
    };
  }
  if (mode === "statue") {
    return { kind: "shrine", tile: shrineTile(runtime) };
  }
  return { kind: "map" };
}

export type ArrivalShape =
  | { kind: "gate"; edge: GateEdge; enterVec: Vec2; spawn: TilePt }
  | { kind: "shrine"; tile: TilePt; spawn: TilePt; via?: "statue" | "map_teleport" }
  | { kind: "neutral"; spawn: TilePt };

function manhattan(a: TilePt, b: TilePt): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function arrivalShape(
  mode: ChapterTravel["mode"],
  player: Player,
  runtimeAfter: WorldRuntime | undefined,
  relocated: boolean,
): ArrivalShape {
  const spawn: TilePt = { x: player.tile_x, y: player.tile_y };
  if (relocated || player.relocated || player.map_key !== "town_hub") {
    return { kind: "neutral", spawn };
  }
  if (mode === "next_chapter" || mode === "prev_chapter") {
    const gate = gateFor(
      runtimeAfter,
      mode === "next_chapter" ? "entry" : "exit",
    );
    if (manhattan(spawn, gate.tile) > 4) {
      return { kind: "neutral", spawn };
    }
    return {
      kind: "gate",
      edge: gate.edge,
      enterVec: inward(gate.edge),
      spawn,
    };
  }
  const shrine = shrineTile(runtimeAfter);
  if (manhattan(spawn, shrine) > 4) {
    return { kind: "neutral", spawn };
  }
  return {
    kind: "shrine",
    tile: shrine,
    spawn,
    via: mode,
  };
}
