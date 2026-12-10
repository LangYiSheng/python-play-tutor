import { describe, expect, it } from "vitest";
import worldJson from "../../shared/world/world.json";
import type { ChapterCompiledMap } from "../../shared/world/chapterMap";
import type { WorldRuntime } from "../src/game/config/worldConfig";
import {
  crossedGate,
  arrivalShape,
  departureTrigger,
  edgeOfTile,
  FIXED_HUB_GATES,
  FIXED_HUB_SHRINE,
  gateFor,
  inward,
  MAP_RAIN_VEC,
  OUTWARD,
  shrineTile,
  type GateEdge,
} from "../src/game/world/transition/vectors";

function makeCompiledRuntime(overrides?: Partial<ChapterCompiledMap["stage_points"]>): WorldRuntime {
  const compiled: ChapterCompiledMap = {
    schema_version: 1,
    width: 48,
    height: 36,
    walk_bounds: { x: 0, y: 0, width: 48, height: 36 },
    render_bounds: { x: -8, y: -8, width: 64, height: 52 },
    spawn: { tile_x: 4, tile_y: 18, direction: "right" },
    shrine_landing: { tile_x: 26, tile_y: 18, direction: "down" },
    exit_return_landing: { tile_x: 24, tile_y: 4, direction: "down" },
    stage_points: {
      entry: { edge: "west", tile_x: 1, tile_y: 18, spawn_x: 4, spawn_y: 18, direction: "right" },
      exit: { edge: "north", tile_x: 24, tile_y: 1, spawn_x: 24, spawn_y: 4, direction: "down" },
      teleport_shrine: {
        tile_x: 26,
        tile_y: 16,
        interact_x: 26,
        interact_y: 17,
        spawn_x: 26,
        spawn_y: 18,
        direction: "down",
      },
      ...overrides,
    },
    buildings: [],
    blocked_b64: "",
  };
  return { compiledMap: compiled };
}

describe("seasonalWind direction vectors and gate geometry", () => {
  it("keeps OUTWARD and inward exact opposites for all four edges", () => {
    const edges: GateEdge[] = ["north", "south", "east", "west"];
    for (const edge of edges) {
      const out = OUTWARD[edge];
      const inn = inward(edge);
      expect(out.x + inn.x).toBe(0);
      expect(out.y + inn.y).toBe(0);
      expect(Math.hypot(out.x, out.y)).toBe(1);
      const gate = { tileX: 10, tileY: 7, edge };
      expect(crossedGate(gate, "south", 10 - out.x, 7 - out.y, 10, 7)).toBe(true);
      expect(crossedGate(gate, "south", 10, 7, 10, 7)).toBe(false);
      expect(crossedGate(gate, "south", 10 + out.x, 7 + out.y, 10, 7)).toBe(false);
      expect(Math.hypot(inn.x, inn.y)).toBe(1);
    }
    expect(Math.hypot(MAP_RAIN_VEC.x, MAP_RAIN_VEC.y)).toBeCloseTo(1, 5);
  });

  it("matches FIXED_HUB_GATES and FIXED_HUB_SHRINE with shared/world/world.json", () => {
    const hub = worldJson.maps.town_hub;
    const entry = worldJson.interactions.chapter_entry;
    const exit = worldJson.interactions.chapter_exit;
    const shrine = worldJson.interactions.teleport_shrine;

    expect(edgeOfTile(entry.tile_x, entry.tile_y, hub.width, hub.height)).toBe(
      FIXED_HUB_GATES.entry,
    );
    expect(edgeOfTile(exit.tile_x, exit.tile_y, hub.width, hub.height)).toBe(
      FIXED_HUB_GATES.exit,
    );
    expect(FIXED_HUB_GATES).toEqual({ entry: "south", exit: "east" });
    expect(FIXED_HUB_SHRINE).toEqual({ x: shrine.tile_x, y: shrine.tile_y });
    expect(gateFor(undefined, "entry")).toEqual({
      edge: "south",
      tile: { x: entry.tile_x, y: entry.tile_y },
    });
    expect(gateFor(undefined, "exit")).toEqual({
      edge: "east",
      tile: { x: exit.tile_x, y: exit.tile_y },
    });
    expect(shrineTile(undefined)).toEqual({ x: shrine.tile_x, y: shrine.tile_y });
  });

  it("resolves departureTrigger across all 4 modes for fixed hub and compiled maps", () => {
    expect(departureTrigger("next_chapter", undefined)).toEqual({
      kind: "gate",
      edge: "east",
      exitVec: OUTWARD.east,
      gateTile: { x: 54, y: 27 },
    });
    expect(departureTrigger("prev_chapter", undefined)).toEqual({
      kind: "gate",
      edge: "south",
      exitVec: OUTWARD.south,
      gateTile: { x: 28, y: 42 },
    });
    expect(departureTrigger("statue", undefined)).toEqual({
      kind: "shrine",
      tile: FIXED_HUB_SHRINE,
    });
    expect(departureTrigger("map_teleport", undefined)).toEqual({ kind: "map" });

    const compiled = makeCompiledRuntime();
    expect(departureTrigger("next_chapter", compiled)).toEqual({
      kind: "gate",
      edge: "north",
      exitVec: OUTWARD.north,
      gateTile: { x: 24, y: 1 },
    });
    expect(departureTrigger("prev_chapter", compiled)).toEqual({
      kind: "gate",
      edge: "west",
      exitVec: OUTWARD.west,
      gateTile: { x: 1, y: 18 },
    });
    expect(departureTrigger("statue", compiled)).toEqual({
      kind: "shrine",
      tile: { x: 26, y: 16 },
    });
    expect(departureTrigger("map_teleport", compiled)).toEqual({ kind: "map" });
  });

  it("computes arrivalShape for gates, shrine, map teleport, relocation, and far-off spawns", () => {
    const compiled = makeCompiledRuntime();

    // next_chapter -> arrives at destination entry gate (west)
    expect(
      arrivalShape(
        "next_chapter",
        { map_key: "town_hub", tile_x: 4, tile_y: 18, direction: "right" },
        compiled,
        false,
      ),
    ).toEqual({
      kind: "gate",
      edge: "west",
      enterVec: inward("west"),
      spawn: { x: 4, y: 18 },
    });

    // prev_chapter -> arrives at destination exit gate (north)
    expect(
      arrivalShape(
        "prev_chapter",
        { map_key: "town_hub", tile_x: 24, tile_y: 4, direction: "down" },
        compiled,
        false,
      ),
    ).toEqual({
      kind: "gate",
      edge: "north",
      enterVec: inward("north"),
      spawn: { x: 24, y: 4 },
    });

    // Fixed hub next_chapter entry: gate (28,42), spawn (28,38) -> distance 4 (valid!)
    expect(
      arrivalShape(
        "next_chapter",
        { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" },
        undefined,
        false,
      ),
    ).toEqual({
      kind: "gate",
      edge: "south",
      enterVec: inward("south"),
      spawn: { x: 28, y: 38 },
    });

    // statue & map_teleport -> shrine
    expect(
      arrivalShape(
        "statue",
        { map_key: "town_hub", tile_x: 26, tile_y: 18, direction: "down" },
        compiled,
        false,
      ),
    ).toEqual({
      kind: "shrine",
      tile: { x: 26, y: 16 },
      spawn: { x: 26, y: 18 },
      via: "statue",
    });
    expect(
      arrivalShape(
        "map_teleport",
        { map_key: "town_hub", tile_x: 26, tile_y: 18, direction: "down" },
        compiled,
        false,
      ),
    ).toEqual({
      kind: "shrine",
      tile: { x: 26, y: 16 },
      spawn: { x: 26, y: 18 },
      via: "map_teleport",
    });

    // relocated -> neutral
    expect(
      arrivalShape(
        "next_chapter",
        { map_key: "town_hub", tile_x: 4, tile_y: 18, direction: "right" },
        compiled,
        true,
      ),
    ).toEqual({
      kind: "neutral",
      spawn: { x: 4, y: 18 },
    });

    // Spawn more than 4 tiles away from expected gate -> neutral
    expect(
      arrivalShape(
        "next_chapter",
        { map_key: "town_hub", tile_x: 10, tile_y: 18, direction: "right" },
        compiled,
        false,
      ),
    ).toEqual({
      kind: "neutral",
      spawn: { x: 10, y: 18 },
    });

    // Indoor map -> neutral
    expect(
      arrivalShape(
        "map_teleport",
        { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" },
        compiled,
        false,
      ),
    ).toEqual({
      kind: "neutral",
      spawn: { x: 9, y: 11 },
    });
  });
});
