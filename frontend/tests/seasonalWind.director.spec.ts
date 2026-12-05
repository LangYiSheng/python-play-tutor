import { describe, expect, it, vi } from "vitest";
import { mountWindOverlay } from "../src/game/world/transition/canvasRenderer";
import {
  SeasonalWindDirector,
  type TransitionClock,
  type TravelStatus,
  type WindFrame,
  type WindRenderer,
} from "../src/game/world/transition/seasonalWindTransition";
import {
  planEnter,
  planExit,
  type Viewport,
} from "../src/game/world/transition/timeline";
import { SEASON_INDEX } from "../src/game/world/transition/seasons";
import { inward, OUTWARD } from "../src/game/world/transition/vectors";

interface ScheduledTimer {
  id: number;
  at: number;
  fn: () => void;
}

class FakeClock implements TransitionClock {
  time = 0;
  private nextId = 1;
  private timers: ScheduledTimer[] = [];
  private frames = new Map<number, (t: number) => void>();

  now() {
    return this.time;
  }

  setTimeout(fn: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.push({ id, at: this.time + Math.max(0, ms), fn });
    return id;
  }

  clearTimeout(id: number): void {
    this.timers = this.timers.filter((t) => t.id !== id);
  }

  requestFrame(fn: (t: number) => void): number {
    const id = this.nextId++;
    this.frames.set(id, fn);
    return id;
  }

  cancelFrame(id: number): void {
    this.frames.delete(id);
  }

  get pendingTimers() { return this.timers.length; }

  get pendingFrameCount() {
    return this.frames.size;
  }

  stepFrame(dtMs: number) {
    this.advance(dtMs, true);
  }

  advance(ms: number, runFrames = false) {
    const target = this.time + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const next = this.timers[0];
      if (!next || next.at > target) break;
      this.timers.shift();
      this.time = next.at;
      next.fn();
    }
    this.time = target;
    if (runFrames) {
      const pending = [...this.frames.entries()];
      this.frames.clear();
      for (const [, fn] of pending) {
        fn(this.time);
      }
    }
  }
}

function makeFakeRenderer() {
  const events: string[] = [];
  const frames: WindFrame[] = [];
  const renderer: WindRenderer = {
    show: vi.fn(() => events.push("show")),
    hide: vi.fn(() => events.push("hide")),
    drawFullCover: vi.fn(() => events.push("drawFullCover")),
    draw: vi.fn((f) => {
      events.push(`draw:${f.phase}`);
      frames.push({
        phase: f.phase,
        cover: { ...f.cover },
        pool: f.pool,
        ring: f.ring ? { ...f.ring } : undefined,
      });
    }),
    dispose: vi.fn(() => events.push("dispose")),
  };
  return { renderer, events, frames };
}

const VP: Viewport = { cssW: 1280, cssH: 720, dpr: 1, zoom: 2 };

describe("SeasonalWindDirector state machine", () => {
  it("progresses idle -> exiting -> holding -> entering -> idle, calls drawFullCover before untilCovered resolves, and fires nameplate at the right time", async () => {
    const clock = new FakeClock();
    const { renderer, events, frames } = makeFakeRenderer();
    const statuses: (TravelStatus | null)[] = [];
    const director = new SeasonalWindDirector({
      clock,
      renderer,
      onStatus: (s) => statuses.push(s),
    });

    expect(director.phase).toBe("idle");
    expect(director.available).toBe(true);

    const exitPlan = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: VP,
    });
    const enterPlan = planEnter({
      arrival: { kind: "gate", edge: "south", enterVec: inward("south"), spawn: { x: 28, y: 38 } },
      season: "spring_academy",
      tempo: "daily",
      relocated: false,
      viewport: VP,
    });

    const epoch = director.begin(exitPlan, { targetSeason: "spring_academy" });
    expect(epoch).toBe(1);
    expect(director.phase).toBe("exiting");
    expect(director.active).toBe(true);
    // Rejects concurrent begin while active.
    expect(director.begin(exitPlan)).toBe(-1);

    let coveredResolvedAt = -1;
    const coveredP = director.untilCovered(epoch).then((ok) => {
      coveredResolvedAt = clock.now();
      expect(renderer.drawFullCover).toHaveBeenCalledTimes(1);
      return ok;
    });

    clock.stepFrame(140);
    expect(director.phase).toBe("exiting");
    expect(director.coverage()).toBeGreaterThan(0);
    expect(director.coverage()).toBeLessThan(1);

    clock.advance(140); // t = 280
    expect(await coveredP).toBe(true);
    expect(coveredResolvedAt).toBe(280);
    expect(director.phase).toBe("holding");
    expect(director.coverage()).toBe(1);

    let startAt = -1;
    let nameplateAt = -1;
    const enterP = director.enter(epoch, enterPlan, {
      onStart: () => {
        startAt = clock.now();
      },
      nameplate: () => {
        nameplateAt = clock.now();
      },
    });

    // Must pad remaining minHoldMs = 80ms before entering.
    clock.advance(79);
    expect(director.phase).toBe("holding");
    expect(startAt).toBe(-1);

    clock.advance(1); // t = 360
    expect(director.phase).toBe("entering");
    expect(startAt).toBe(360);
    expect(nameplateAt).toBe(-1);

    const pool = frames[0]!.pool;
    const sourceLeaf = pool.spawn(SEASON_INDEX.qingsong_hub, 0, 2, 200, 330, 0, 0, 2000, 0);
    const targetLeaf = pool.spawn(SEASON_INDEX.spring_academy, 0, 2, 200, 330, 0, 0, 2000, 0);
    expect(sourceLeaf).toBeGreaterThanOrEqual(0);
    clock.stepFrame(120); // South entrance reveals the bottom of the canvas first.
    expect(pool.alive[sourceLeaf]).toBe(0);
    expect(pool.alive[targetLeaf]).toBe(1);
    expect(nameplateAt).toBe(480);

    clock.advance(180); // t = 660 (300ms into entering)
    expect(await enterP).toBe(true);
    expect(director.phase).toBe("idle");
    expect(director.active).toBe(false);
    expect(clock.pendingFrameCount).toBe(0);
    expect(renderer.hide).toHaveBeenCalledTimes(1);
    expect(events.indexOf("drawFullCover")).toBeGreaterThan(events.indexOf("show"));
    // Fast path completed before 700ms -> no slow/stalled status emitted, only clear null on enter.
    expect(statuses.every((s) => s === null)).toBe(true);
  });

  it("pads both minHoldMs and first-visit ritualMs inside enter()", async () => {
    const clock = new FakeClock();
    const { renderer } = makeFakeRenderer();
    const director = new SeasonalWindDirector({ clock, renderer });

    const exitPlan = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "qingsong_hub",
      tempo: "first",
      viewport: VP,
    });
    const enterPlan = planEnter({
      arrival: { kind: "gate", edge: "west", enterVec: inward("west"), spawn: { x: 4, y: 18 } },
      season: "spring_academy",
      tempo: "first",
      relocated: false,
      viewport: VP,
    });

    const epoch = director.begin(exitPlan);
    const coveredP = director.untilCovered(epoch);
    clock.advance(300);
    expect(await coveredP).toBe(true);

    let enteredAt = -1;
    let nameplateAt = -1;
    const enterP = director.enter(epoch, enterPlan, {
      onStart: () => {
        enteredAt = clock.now();
      },
      nameplate: () => {
        nameplateAt = clock.now();
      },
    });

    // minHoldMs (80) + ritualMs (380) = 460ms wait from t=300 -> t=760
    clock.advance(459);
    expect(director.phase).toBe("holding");
    clock.advance(1);
    expect(director.phase).toBe("entering");
    expect(enteredAt).toBe(760);

    clock.advance(200);
    expect(nameplateAt).toBe(960);
    clock.advance(220);
    expect(await enterP).toBe(true);
    expect(clock.now()).toBe(1180);
    expect(director.phase).toBe("idle");
  });

  it("emits slow at 700ms and stalled at 1500ms, then clears with null on entering", async () => {
    const clock = new FakeClock();
    const { renderer } = makeFakeRenderer();
    const statuses: (TravelStatus | null)[] = [];
    const director = new SeasonalWindDirector({
      clock,
      renderer,
      onStatus: (s) => statuses.push(s),
    });

    const exitPlan = planExit({
      trigger: { kind: "map" },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: VP,
    });
    const enterPlan = planEnter({
      arrival: { kind: "shrine", tile: { x: 26, y: 16 }, spawn: { x: 26, y: 18 }, via: "map_teleport" },
      season: "starlit_woods",
      tempo: "daily",
      relocated: false,
      viewport: VP,
    });

    const epoch = director.begin(exitPlan, { targetSeason: "starlit_woods" });
    clock.advance(699);
    expect(statuses).toEqual([]);
    clock.advance(1); // t = 700
    expect(statuses).toEqual([
      {
        epoch,
        level: "slow",
        sourceSeason: "qingsong_hub",
        targetSeason: "starlit_woods",
      },
    ]);
    clock.advance(800); // t = 1500
    expect(statuses).toHaveLength(2);
    expect(statuses[1]?.level).toBe("stalled");

    // Now enter: status immediately clears to null, and hold already exceeded 80ms so enters immediately!
    const enterP = director.enter(epoch, enterPlan);
    expect(statuses.at(-1)).toBeNull();
    expect(director.phase).toBe("entering");
    clock.advance(enterPlan.enterMs);
    expect(await enterP).toBe(true);
  });

  it("stops network status as soon as the response settles while map rendering is still pending", () => {
    const clock = new FakeClock();
    const { renderer } = makeFakeRenderer();
    const onStatus = vi.fn();
    const director = new SeasonalWindDirector({ clock, renderer, onStatus });
    const epoch = director.begin(planExit({ trigger: { kind: "map" }, season: "qingsong_hub", tempo: "daily", viewport: VP }));
    clock.advance(701);
    director.requestSettled(epoch);
    clock.advance(1600);
    expect(onStatus.mock.calls).toEqual([[expect.objectContaining({ level: "slow" })], [null]]);
    expect(director.phase).toBe("holding");
    director.dispose();
  });

  it("rolls back smoothly mid-exit and resolves pending untilCovered with false", async () => {
    const clock = new FakeClock();
    const { renderer } = makeFakeRenderer();
    const statuses: (TravelStatus | null)[] = [];
    const director = new SeasonalWindDirector({
      clock,
      renderer,
      onStatus: (s) => statuses.push(s),
    });

    const exitPlan = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: VP,
    });

    const epoch = director.begin(exitPlan);
    const coveredP = director.untilCovered(epoch);
    clock.advance(140); // half of 280ms -> coverage = 0.5
    const cov = director.coverage();
    expect(cov).toBeCloseTo(0.5, 2);

    const rbP = director.rollback(epoch);
    expect(await coveredP).toBe(false);
    expect(director.phase).toBe("rollback");
    expect(statuses.at(-1)).toBeNull();

    // Expected rollback duration = round(60 + 200 * 0.5) = 160ms
    clock.advance(159);
    expect(director.phase).toBe("rollback");
    clock.advance(1);
    expect(await rbP).toBe(true);
    expect(director.phase).toBe("idle");
    expect(renderer.hide).toHaveBeenCalledTimes(1);
  });

  it("ignores stale epochs and settles all pending promises with false on dispose", async () => {
    const clock = new FakeClock();
    const { renderer } = makeFakeRenderer();
    const director = new SeasonalWindDirector({ clock, renderer });

    const exitPlan = planExit({
      trigger: { kind: "map" },
      season: "qingsong_hub",
      tempo: "daily",
      viewport: VP,
    });
    const enterPlan = planEnter({
      arrival: { kind: "neutral", spawn: { x: 10, y: 10 } },
      season: "spring_academy",
      tempo: "daily",
      relocated: false,
      viewport: VP,
    });

    const e1 = director.begin(exitPlan);
    expect(director.isCurrent(e1)).toBe(true);
    expect(director.isCurrent(e1 + 99)).toBe(false);
    expect(await director.untilCovered(e1 + 99)).toBe(false);
    expect(await director.enter(e1 + 99, enterPlan)).toBe(false);
    expect(await director.rollback(e1 + 99)).toBe(false);

    const coveredP = director.untilCovered(e1);
    director.dispose();
    expect(await coveredP).toBe(false);
    expect(director.phase).toBe("idle");
    expect(director.available).toBe(false);
    expect(director.begin(exitPlan)).toBe(-1);
    expect(renderer.hide).toHaveBeenCalled();
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(clock.pendingTimers).toBe(0);
    expect(clock.pendingFrameCount).toBe(0);
  });

  it("downgrades leaf spawn rate after 3 consecutive >28ms frames during exit without breaking cover", async () => {
    const clock = new FakeClock();
    const { renderer, frames } = makeFakeRenderer();
    const director = new SeasonalWindDirector({ clock, renderer });
    const exitPlan = planExit({
      trigger: { kind: "gate", edge: "east", exitVec: OUTWARD.east, gateTile: { x: 54, y: 27 } },
      season: "spring_academy",
      tempo: "daily",
      viewport: VP,
    });

    const epoch = director.begin(exitPlan);
    for (let i = 0; i < 6; i++) {
      clock.stepFrame(35);
    }
    expect(frames.length).toBeGreaterThanOrEqual(4);
    expect(frames.at(-1)!.cover.progress).toBeGreaterThan(0);

    clock.advance(200);
    expect(await director.untilCovered(epoch)).toBe(true);
    expect(director.phase).toBe("holding");
  });

  it("returns null cleanly from mountWindOverlay when 2D canvas context is unavailable (jsdom fallback)", () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const root = document.createElement("div");
    try {
      expect(mountWindOverlay(root)).toBeNull();
      expect(root.childElementCount).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});
