import { describe, expect, it } from "vitest";
import {
  leafBudget,
  logicalSize,
  planEnter,
  planExit,
  planRollback,
  type Viewport,
} from "../src/game/world/transition/timeline";
import {
  inward,
  MAP_RAIN_VEC,
  OUTWARD,
} from "../src/game/world/transition/vectors";

const DESKTOP: Viewport = { cssW: 1920, cssH: 1080, dpr: 1, zoom: 3 };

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
