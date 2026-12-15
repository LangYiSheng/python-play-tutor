import { describe, expect, it } from "vitest";
import {
  lightingAt,
  phaseLabel,
  rainyDay,
  resolveWeatherRain,
  shadowProjection,
  type VillageLighting,
} from "../src/game/world/atmosphere";
import {
  collectDoubleLampProps,
  computeShadowCutouts,
  isDoubleHeadedLamp,
  resolveLightIntensity,
  resolveLightRenderSpec,
} from "../../shared/world/chapterMap/nightLighting";

const at = (hour: number, minute = 0, day = 2) =>
  new Date(2026, 3, day, hour, minute, 0);

function expectAlphaInRange(lighting: VillageLighting) {
  for (const value of [
    lighting.shadeAlpha,
    lighting.glowAlpha,
    lighting.dustAlpha,
    lighting.fireflyAlpha,
    lighting.veilAlpha,
    lighting.shadowCutoutAlpha,
    lighting.skyTintAlpha,
    lighting.rainVeilAlpha,
  ]) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
}

describe("town lighting", () => {
  it("casts long opposing dawn and dusk shadows, with a shorter noon silhouette and weak moonlight", () => {
    const dawn = shadowProjection(lightingAt(at(12), { timeOverride: "dawn" }), false);
    const noon = shadowProjection(lightingAt(at(12)), false);
    const dusk = shadowProjection(lightingAt(at(18, 30)), false);
    const night = shadowProjection(lightingAt(at(21, 30)), false);
    expect(dawn.x).toBeLessThan(0);
    expect(dusk.x).toBeGreaterThan(0);
    expect(Math.abs(noon.x)).toBeLessThan(Math.abs(dawn.x));
    expect(noon.y).toBeLessThan(dusk.y);
    expect(night.alpha).toBeGreaterThan(0);
    expect(night.alpha).toBeLessThan(noon.alpha);
    expect(shadowProjection(lightingAt(at(12), { indoor: true }), false).alpha).toBe(0);
  });

  it("keeps one projection per five-minute bucket and dims rain without changing direction", () => {
    const clear = shadowProjection(lightingAt(at(11)), false);
    const rain = shadowProjection(lightingAt(at(11), { rain: true }), true);
    expect(shadowProjection(lightingAt(at(11, 1)), false)).toEqual(clear);
    expect(shadowProjection(lightingAt(at(11, 5)), false).x).toBeGreaterThan(clear.x);
    expect(rain.x).toBe(clear.x);
    expect(rain.y).toBe(clear.y);
    expect(rain.alpha).toBeLessThan(clear.alpha);
    expect(shadowProjection(lightingAt(at(23, 59)), false).x).toBeCloseTo(
      shadowProjection(lightingAt(at(0)), false).x,
    );
  });

  it("keeps noon clear, bright and free of night lights", () => {
    const lighting = lightingAt(at(12));
    expect(lighting.shadeAlpha).toBe(0);
    expect(lighting.glowAlpha).toBe(0);
    expect(lighting.fireflyAlpha).toBe(0);
    expect(lighting.dustAlpha).toBeGreaterThan(0);
    expectAlphaInRange(lighting);
  });

  it("turns on the balanced two-layer night grade, lamps and fireflies after 20:00", () => {
    const lighting = lightingAt(at(22));
    expect(lighting.shadeAlpha).toBeGreaterThan(0.25);
    expect(lighting.veilAlpha).toBeGreaterThan(0.2);
    expect(lighting.veilAlpha).toBeLessThan(0.35);
    expect(lighting.shadowCutoutAlpha).toBeCloseTo(0.2, 5);
    expect(lighting.skyTintAlpha).toBe(0);
    expect(lighting.glowAlpha).toBeGreaterThan(0.7);
    expect(lighting.fireflyAlpha).toBeGreaterThan(0.4);
    expect(lighting.dustAlpha).toBe(0);
    expectAlphaInRange(lighting);

    const rainyNight = lightingAt(at(22), { rain: true });
    expect(rainyNight.shadowCutoutAlpha).toBeCloseTo(0.25, 5);
    expect(rainyNight.rainVeilAlpha).toBeLessThanOrEqual(0.1);
    expectAlphaInRange(rainyNight);
  });

  it("interpolates dawn and dusk instead of jumping between states", () => {
    const dawn = lightingAt(at(6, 30));
    expect(dawn.shadeAlpha).toBeGreaterThan(0);
    expect(dawn.shadeAlpha).toBeLessThan(0.25);
    expect(dawn.glowAlpha).toBeGreaterThan(0);
    expect(dawn.glowAlpha).toBeLessThan(1);

    const beforeDusk = lightingAt(at(19, 59));
    const afterDusk = lightingAt(at(20, 1));
    expect(Math.abs(beforeDusk.shadeAlpha - afterDusk.shadeAlpha)).toBeLessThan(0.02);
    expect(Math.abs(beforeDusk.shadowCutoutAlpha - afterDusk.shadowCutoutAlpha)).toBeLessThan(0.02);
    expectAlphaInRange(dawn);
    expectAlphaInRange(beforeDusk);
    expectAlphaInRange(afterDusk);
  });

  it("uses a warm indoor grade at night and hides outdoor lights", () => {
    const lighting = lightingAt(at(22), { indoor: true });
    expect(lighting.shadeAlpha).toBeLessThan(0.1);
    expect(lighting.glowAlpha).toBe(0);
    expect(lighting.fireflyAlpha).toBe(0);
    expectAlphaInRange(lighting);
  });

  it("darkens the grade on rainy days without flooding the town", () => {
    const clear = lightingAt(at(12));
    const rainy = lightingAt(at(12), { rain: true });
    expect(rainy.shadeAlpha).toBeGreaterThan(clear.shadeAlpha);
    expect(rainy.shadeAlpha).toBeLessThan(0.1);
    expect(rainy.shadeColor).not.toBe(clear.shadeColor);
    expect(rainy.glowAlpha).toBeLessThanOrEqual(clear.glowAlpha);
    expectAlphaInRange(rainy);

    const indoorRain = lightingAt(at(22), { indoor: true, rain: true });
    expect(indoorRain.glowAlpha).toBe(0);
    expect(indoorRain.shadowCutoutAlpha).toBe(0);
    expectAlphaInRange(indoorRain);
  });

  it("stays within bounds for every hour of the day and is stable across calls", () => {
    for (let hour = 0; hour < 24; hour++) {
      const lighting = lightingAt(at(hour));
      expectAlphaInRange(lighting);
      expect(lightingAt(at(hour))).toEqual(lighting);
    }
  });
});

describe("town weather and overrides", () => {
  it("keeps one stable 1-in-3 rain calendar without repeating within the day", () => {
    const rainy = new Date(2026, 3, 3, 9, 0, 0);
    expect(rainyDay(rainy)).toBe(true);
    expect(rainyDay(new Date(2026, 3, 3, 21, 0, 0))).toBe(true);
    expect(rainyDay(new Date(2026, 3, 2, 12, 0, 0))).toBe(false);
    expect(rainyDay(new Date(2026, 3, 4, 12, 0, 0))).toBe(false);
  });

  it("applies student time overrides while keeping auto anchored to the real clock", () => {
    const noon = at(12);
    expect(lightingAt(noon, { timeOverride: "auto" })).toEqual(lightingAt(noon));

    const night = lightingAt(noon, { timeOverride: "night" });
    expect(night.phase).toBe("night");
    expect(phaseLabel(night.phase)).toBe("星夜");
    expect(night.windowGlow).toBeGreaterThan(0.5);
    expect(night.lampGlow).toBeGreaterThan(0.7);
    expect(night.fireflyAlpha).toBeGreaterThan(0.4);
    expectAlphaInRange(night);

    const dusk = lightingAt(noon, { timeOverride: "dusk" });
    expect(dusk.phase).toBe("dusk");
    expect(phaseLabel(dusk.phase)).toBe("黄昏");
    expect(dusk.lampGlow).toBeGreaterThan(0.3);
    expectAlphaInRange(dusk);

    const dawn = lightingAt(at(22), { timeOverride: "dawn" });
    expect(dawn.phase).toBe("dawn");
    expect(phaseLabel(dawn.phase)).toBe("清晨");
    expectAlphaInRange(dawn);

    const day = lightingAt(at(22), { timeOverride: "day" });
    expect(day.phase).toBe("day");
    expect(day.shadeAlpha).toBe(0);
    expect(day.windowGlow).toBe(0);
    expectAlphaInRange(day);
  });

  it("resolves weather override for clear, rain, and auto modes", () => {
    const clearDate = new Date(2026, 3, 2, 12, 0, 0);
    const rainyDate = new Date(2026, 3, 3, 12, 0, 0);
    expect(resolveWeatherRain(clearDate, "auto")).toBe(false);
    expect(resolveWeatherRain(rainyDate, "auto")).toBe(true);
    expect(resolveWeatherRain(clearDate, "rain")).toBe(true);
    expect(resolveWeatherRain(rainyDate, "clear")).toBe(false);
  });
});

describe("shared night lighting spec & shadow cutouts", () => {
  it("respects per-light alpha including alpha=0 and scales intensity within the same kind", () => {
    const off = resolveLightRenderSpec({ x: 100, y: 100, radius: 48, alpha: 0, kind: "lamp" });
    expect(off.intensity).toBe(0);
    expect(off.pool.alphaScale).toBe(0);
    expect(off.emitters.every((e) => e.alphaScale === 0)).toBe(true);

    const dimCrystal = resolveLightRenderSpec({ x: 50, y: 50, radius: 20, alpha: 0.36, kind: "arcane" });
    const brightCrystal = resolveLightRenderSpec({ x: 50, y: 50, radius: 20, alpha: 0.56, kind: "arcane" });
    expect(resolveLightIntensity({ x: 0, y: 0, radius: 20, alpha: 0.36, kind: "arcane" })).toBeLessThan(
      resolveLightIntensity({ x: 0, y: 0, radius: 20, alpha: 0.56, kind: "arcane" }),
    );
    expect(dimCrystal.pool.alphaScale).toBeLessThan(brightCrystal.pool.alphaScale);
    expect(dimCrystal.emitters[0]!.alphaScale).toBeLessThan(brightCrystal.emitters[0]!.alphaScale);
    // Both runtime and preview share small crystal halo + core emitters.
    expect(dimCrystal.emitters.map((e) => e.role)).toEqual(["halo", "core"]);
  });

  it("distinguishes double-headed lamps, single lamps, tall shrine crystals, and fires", () => {
    const doubleProps = collectDoubleLampProps([
      { spriteKey: "lamp_01", x: 360, y: 352 },
      { spriteKey: "lamp_03", x: 328, y: 224 },
    ]);
    expect(isDoubleHeadedLamp({ x: 360, y: 334, kind: "lamp" }, doubleProps)).toBe(true);
    expect(isDoubleHeadedLamp({ x: 328, y: 206, kind: "lamp" }, doubleProps)).toBe(false);

    const doubleLamp = resolveLightRenderSpec({ x: 360, y: 334, radius: 48, alpha: 0.7, kind: "lamp" }, true);
    expect(doubleLamp.emitters).toHaveLength(4);
    expect(new Set(doubleLamp.emitters.map((e) => e.x))).toEqual(new Set([355.5, 364.5]));

    const singleLamp = resolveLightRenderSpec({ x: 328, y: 206, radius: 48, alpha: 0.7, kind: "lamp" }, false);
    expect(singleLamp.emitters).toHaveLength(2);

    const shrine = resolveLightRenderSpec({ x: 520, y: 330, radius: 48, alpha: 0.56, kind: "arcane" });
    expect(shrine.emitters).toHaveLength(3); // base rune halo + tall body halo + facet core
    expect(shrine.emitters.some((e) => e.y > 340 && e.rx > e.ry)).toBe(true);
    expect(shrine.emitters.some((e) => e.role === "core" && e.ry > e.rx)).toBe(true);
  });

  it("computes shadow cutouts omitting zero-alpha lights and preserving window holes", () => {
    const cutouts = computeShadowCutouts(
      [
        { x: 200, y: 200, radius: 48, alpha: 0.7, kind: "lamp" },
        { x: 400, y: 400, radius: 48, alpha: 0, kind: "lamp" },
      ],
      [{ x: 100, y: 120, w: 4, h: 5 }],
    );
    expect(cutouts.lights).toHaveLength(1);
    expect(cutouts.lights[0]!.radius).toBeCloseTo(48 * 1.48, 3);
    expect(cutouts.lights[0]!.peak).toBeGreaterThan(0.7);
    expect(cutouts.windows).toHaveLength(1);
    expect(cutouts.windows[0]!.x).toBe(102);
  });
});
