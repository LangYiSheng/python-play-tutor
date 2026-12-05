import { describe, expect, it } from "vitest";
import {
  mulberry32,
  ParticlePool,
  type WindField,
} from "../src/game/world/transition/particles";
import { SEASON_INDEX, SEASON_LIST } from "../src/game/world/transition/seasons";

describe("seasonalWind ParticlePool and deterministic PRNG", () => {
  it("keeps TypedArray references identical across 1000 updates (zero allocation)", () => {
    const pool = new ParticlePool(160);
    const refs = {
      x: pool.x,
      y: pool.y,
      vx: pool.vx,
      vy: pool.vy,
      age: pool.age,
      life: pool.life,
      phase: pool.phase,
      kind: pool.kind,
      layer: pool.layer,
      alive: pool.alive,
      season: pool.season,
    };

    const rng = mulberry32(42);
    const field: WindField = {
      mode: "linear",
      vec: { x: 1, y: 0 },
      cx: 320,
      cy: 180,
      speed: 180,
      w: 640,
      h: 360,
    };

    for (let step = 0; step < 1000; step++) {
      if (pool.liveCount < 40) {
        pool.spawn(
          SEASON_INDEX.spring_academy,
          0,
          step % 3,
          rng() * 100,
          rng() * 360,
          20,
          0,
          500,
          rng() * Math.PI * 2,
        );
      }
      pool.update(16, field, SEASON_LIST);
    }

    expect(pool.x).toBe(refs.x);
    expect(pool.y).toBe(refs.y);
    expect(pool.vx).toBe(refs.vx);
    expect(pool.vy).toBe(refs.vy);
    expect(pool.age).toBe(refs.age);
    expect(pool.life).toBe(refs.life);
    expect(pool.phase).toBe(refs.phase);
    expect(pool.kind).toBe(refs.kind);
    expect(pool.layer).toBe(refs.layer);
    expect(pool.alive).toBe(refs.alive);
    expect(pool.season).toBe(refs.season);
  });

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
