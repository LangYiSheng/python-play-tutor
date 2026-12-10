import { describe, expect, it } from "vitest";
import worldJson from "../../shared/world/world.json";
import { THEME_LIST } from "../../shared/world/chapterMap/themes";
import type { ChapterCompiledMap, ChapterMapThemeId } from "../../shared/world/chapterMap";
import type { WorldRuntime } from "../src/game/config/worldConfig";
import {
  mulberry32,
  ParticlePool,
  type WindField,
} from "../src/game/world/transition/particles";
import {
  expandFrames,
  mirrorX,
  SEASONS,
  SEASON_INDEX,
  SEASON_KEYS,
  SEASON_LIST,
  seasonForChapter,
  seasonForChapterMap,
} from "../src/game/world/transition/seasons";
import { parseSprite } from "../src/game/world/transition/sprites";
import {
  leafBudget,
  logicalSize,
  planEnter,
  planExit,
  planRollback,
  type Viewport,
} from "../src/game/world/transition/timeline";
import {
  arrivalShape,
  crossedGate,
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

const DESKTOP: Viewport = { cssW: 1920, cssH: 1080, dpr: 1, zoom: 3 };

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

describe("seasonalWind ParticlePool and deterministic PRNG", () => {
  it("enforces capacity limit and recycles slots on expiration or out-of-bounds", () => {
    const pool = new ParticlePool(4);
    for (let i = 0; i < 4; i++) {
      expect(pool.spawn(0, 0, 1, 100, 100, 0, 0, 100, 0)).toBeGreaterThanOrEqual(0);
    }
    expect(pool.liveCount).toBe(4);
    expect(pool.spawn(0, 0, 1, 100, 100, 0, 0, 100, 0)).toBe(-1);

    const field: WindField = {
      mode: "linear",
      vec: { x: 1, y: 0 },
      cx: 320,
      cy: 180,
      speed: 0,
      w: 640,
      h: 360,
    };
    pool.update(101, field, SEASON_LIST);
    expect(pool.liveCount).toBe(0);

    // Out-of-bounds recycling
    const idx = pool.spawn(0, 0, 1, 700, 100, 500, 0, 2000, 0);
    expect(idx).toBeGreaterThanOrEqual(0);
    pool.update(50, field, SEASON_LIST);
    expect(pool.liveCount).toBe(0);
  });

  it("produces reproducible trajectories for identical mulberry32 seeds", () => {
    const simulate = (seed: number) => {
      const rng = mulberry32(seed);
      const pool = new ParticlePool(32);
      const field: WindField = {
        mode: "rain",
        vec: { x: 0.24, y: 0.97 },
        cx: 320,
        cy: 180,
        speed: 200,
        w: 640,
        h: 360,
      };
      for (let i = 0; i < 12; i++) {
        pool.spawn(
          SEASON_INDEX.cascade_foothills,
          i % 2,
          1,
          rng() * 640,
          rng() * 120,
          (rng() - 0.5) * 40,
          rng() * 30,
          800,
          rng() * 6,
        );
      }
      for (let f = 0; f < 10; f++) {
        pool.update(16, field, SEASON_LIST);
      }
      return {
        live: pool.liveCount,
        x: Array.from(pool.x),
        y: Array.from(pool.y),
      };
    };

    expect(simulate(12345)).toEqual(simulate(12345));
    expect(simulate(12345).x).not.toEqual(simulate(54321).x);
  });

  it("culls matching particles with optional season filter", () => {
    const pool = new ParticlePool(16);
    pool.spawn(SEASON_INDEX.qingsong_hub, 0, 1, 50, 100, 0, 0, 1000, 0);
    pool.spawn(SEASON_INDEX.qingsong_hub, 0, 1, 400, 100, 0, 0, 1000, 0);
    pool.spawn(SEASON_INDEX.spring_academy, 0, 1, 50, 100, 0, 0, 1000, 0);

    // Only cull qingsong_hub leaves on left side x < 200
    pool.cull((x) => x < 200, SEASON_INDEX.qingsong_hub);
    expect(pool.liveCount).toBe(2);

    // Unfiltered cull clears remaining x < 200 (spring_academy)
    pool.cull((x) => x < 200);
    expect(pool.liveCount).toBe(1);
  });

  it("spirals inward toward center on vortex-in and expands outward on vortex-out", () => {
    const pool = new ParticlePool(8);
    const idxIn = pool.spawn(SEASON_INDEX.starlit_woods, 0, 1, 420, 180, 0, 0, 1000, 0.5);
    const vortexIn: WindField = {
      mode: "vortex-in",
      vec: { x: 0, y: 1 },
      cx: 320,
      cy: 180,
      speed: 200,
      w: 640,
      h: 360,
    };
    const r0 = Math.hypot(pool.x[idxIn]! - 320, pool.y[idxIn]! - 180);
    pool.update(50, vortexIn, SEASON_LIST);
    const r1 = Math.hypot(pool.x[idxIn]! - 320, pool.y[idxIn]! - 180);
    expect(r1).toBeLessThan(r0);
    // Clockwise from 3 o'clock moves downward (+y)
    expect(pool.y[idxIn]!).toBeGreaterThan(180);

    pool.clear();
    const idxOut = pool.spawn(SEASON_INDEX.starlit_woods, 0, 1, 330, 180, 0, 0, 1000, 0.5);
    const vortexOut: WindField = { ...vortexIn, mode: "vortex-out" };
    pool.update(50, vortexOut, SEASON_LIST);
    const rOut = Math.hypot(pool.x[idxOut]! - 320, pool.y[idxOut]! - 180);
    expect(rOut).toBeGreaterThan(10);
  });
});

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

describe("seasonalWind timeline planner", () => {
  it("computes integer-scaled logical canvas size", () => {
    expect(logicalSize(DESKTOP)).toEqual({ w: 640, h: 360, scale: 3 });
    expect(logicalSize({ cssW: 800, cssH: 600, dpr: 2, zoom: 1.5 })).toEqual({
      w: 534,
      h: 400,
      scale: 3,
    });
    expect(logicalSize({ cssW: 400, cssH: 300, dpr: 1, zoom: 1 })).toEqual({
      w: 200,
      h: 150,
      scale: 2,
    });
  });

  it("keeps daily fast-path totals in [620, 720]ms for gate, statue, and map teleport", () => {
    const gateExit = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: DESKTOP,
    });
    const gateEnter = planEnter({
      arrival: { kind: "gate", edge: "south", enterVec: inward("south"), spawn: { x: 28, y: 38 } },
      season: "spring_academy",
      tempo: "daily",
      relocated: false,
      viewport: DESKTOP,
    });
    const gateTotal = gateExit.exitMs + gateExit.minHoldMs + gateEnter.ritualMs + gateEnter.enterMs;
    expect(gateTotal).toBe(660);
    expect(gateTotal).toBeGreaterThanOrEqual(620);
    expect(gateTotal).toBeLessThanOrEqual(720);
    expect(gateExit.shape).toBe("sweep");
    expect(gateEnter.shape).toBe("sweep");
    expect(gateEnter.appear).toBe("walk");

    const statueExit = planExit({
      trigger: { kind: "shrine", tile: { x: 32, y: 22 } },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: DESKTOP,
      anchor: { x: 320, y: 180 },
    });
    const statueEnter = planEnter({
      arrival: { kind: "shrine", tile: { x: 26, y: 16 }, spawn: { x: 26, y: 18 }, via: "statue" },
      season: "starlit_woods",
      tempo: "daily",
      relocated: false,
      viewport: DESKTOP,
      anchor: { x: 300, y: 170 },
    });
    const statueTotal =
      statueExit.exitMs + statueExit.minHoldMs + statueEnter.ritualMs + statueEnter.enterMs;
    expect(statueTotal).toBe(700);
    expect(statueTotal).toBeGreaterThanOrEqual(620);
    expect(statueTotal).toBeLessThanOrEqual(720);
    expect(statueExit.shape).toBe("iris-close");
    expect(statueExit.ring).toBe(true);
    expect(statueEnter.shape).toBe("iris-open");
    expect(statueEnter.ring).toBe(true);
    expect(statueEnter.appear).toBe("flicker");

    const mapExit = planExit({
      trigger: { kind: "map" },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: DESKTOP,
    });
    const mapEnter = planEnter({
      arrival: {
        kind: "shrine",
        tile: { x: 26, y: 16 },
        spawn: { x: 26, y: 18 },
        via: "map_teleport",
      },
      season: "water_boardwalk",
      tempo: "daily",
      relocated: false,
      viewport: DESKTOP,
    });
    const mapTotal = mapExit.exitMs + mapExit.minHoldMs + mapEnter.ritualMs + mapEnter.enterMs;
    expect(mapTotal).toBe(640);
    expect(mapTotal).toBeGreaterThanOrEqual(620);
    expect(mapTotal).toBeLessThanOrEqual(720);
    expect(mapExit.shape).toBe("rain");
    expect(mapExit.vec).toEqual(MAP_RAIN_VEC);
    expect(mapEnter.shape).toBe("rain");
    expect(mapEnter.vec).toEqual(MAP_RAIN_VEC);
    expect(mapEnter.appear).toBe("flicker");
  });

  it("makes first-visit slower than daily with ritual time while staying <= 1250ms", () => {
    const firstExit = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "qingsong_hub",
      tempo: "first",
      viewport: DESKTOP,
    });
    const firstEnter = planEnter({
      arrival: { kind: "gate", edge: "south", enterVec: inward("south"), spawn: { x: 28, y: 38 } },
      season: "spring_academy",
      tempo: "first",
      relocated: false,
      viewport: DESKTOP,
    });
    const total =
      firstExit.exitMs + firstExit.minHoldMs + firstEnter.ritualMs + firstEnter.enterMs;
    expect(firstEnter.ritualMs).toBe(380);
    expect(total).toBeGreaterThan(720);
    expect(total).toBeLessThanOrEqual(1250);
    expect(firstExit.coverStepFps).toBe(20);
    expect(firstEnter.coverStepFps).toBe(20);
  });

  it("enforces reduced-motion 90+90ms fade, zero leaves, and no walking", () => {
    const exit = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "qingsong_hub",
      tempo: "reduced",
      viewport: DESKTOP,
    });
    const enter = planEnter({
      arrival: { kind: "gate", edge: "south", enterVec: inward("south"), spawn: { x: 28, y: 38 } },
      season: "spring_academy",
      tempo: "reduced",
      relocated: false,
      viewport: DESKTOP,
    });
    expect(exit.shape).toBe("fade");
    expect(exit.exitMs).toBe(90);
    expect(exit.leafCount).toBe(0);
    expect(exit.walkOutMs).toBe(0);
    expect(exit.walkOutTiles).toBe(0);
    expect(enter.shape).toBe("fade");
    expect(enter.enterMs).toBe(90);
    expect(enter.ritualMs).toBe(0);
    expect(enter.leafCount).toBe(0);
    expect(enter.appear).toBe("none");
    expect(enter.walkInMs).toBe(0);
  });

  it("disables walk-in, ritual, and halves leaves when relocated", () => {
    const enter = planEnter({
      arrival: { kind: "neutral", spawn: { x: 32, y: 23 } },
      season: "cascade_foothills",
      tempo: "first",
      relocated: true,
      viewport: DESKTOP,
    });
    expect(enter.shape).toBe("iris-open");
    expect(enter.appear).toBe("none");
    expect(enter.ritualMs).toBe(0);
    expect(enter.leafCount).toBe(Math.round(leafBudget("daily", DESKTOP) * 0.5));
  });

  it("clamps leaf budgets cleanly on small and huge viewports", () => {
    const tiny: Viewport = { cssW: 200, cssH: 150, dpr: 1, zoom: 2 };
    const huge: Viewport = { cssW: 3840, cssH: 2160, dpr: 1, zoom: 2 };
    expect(leafBudget("daily", tiny)).toBe(24);
    expect(leafBudget("daily", huge)).toBe(72);
    expect(leafBudget("first", tiny)).toBe(40);
    expect(leafBudget("first", huge)).toBe(120);
    expect(leafBudget("reduced", huge)).toBe(0);
  });

  it("scales rollback duration with coverage and reverses direction / reopens iris", () => {
    const gateExit = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "pastoral_harvest",
      tempo: "daily",
      viewport: DESKTOP,
    });
    const rbLow = planRollback(gateExit, 0.25);
    const rbFull = planRollback(gateExit, 1);
    expect(rbLow.enterMs).toBe(110);
    expect(rbFull.enterMs).toBe(260);
    expect(rbFull.enterMs).toBeGreaterThan(rbLow.enterMs);
    expect(rbFull.vec).toEqual({ x: -1, y: 0 });
    expect(rbFull.season).toBe("pastoral_harvest");

    const shrineExit = planExit({
      trigger: { kind: "shrine", tile: { x: 32, y: 22 } },
      season: "starlit_woods",
      tempo: "daily",
      viewport: DESKTOP,
      anchor: { x: 210, y: 140 },
    });
    const rbShrine = planRollback(shrineExit, 0.5);
    expect(rbShrine.shape).toBe("iris-open");
    expect(rbShrine.anchor).toEqual({ x: 210, y: 140 });
    expect(rbShrine.enterMs).toBe(160);
  });
});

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
