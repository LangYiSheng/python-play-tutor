import { describe, expect, it } from "vitest";
import {
  lightingAt,
  phaseLabel,
  rainyDay,
  resolveWeatherRain,
  type VillageLighting,
} from "../src/game/world/atmosphere";

const at = (hour: number, minute = 0, day = 2) =>
  new Date(2026, 3, day, hour, minute, 0);

function expectAlphaInRange(lighting: VillageLighting) {
  for (const value of [
    lighting.shadeAlpha,
    lighting.glowAlpha,
    lighting.dustAlpha,
    lighting.fireflyAlpha,
  ]) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
}

describe("town lighting", () => {
  it("keeps noon clear, bright and free of night lights", () => {
    const lighting = lightingAt(at(12));
    expect(lighting.shadeAlpha).toBe(0);
    expect(lighting.glowAlpha).toBe(0);
    expect(lighting.fireflyAlpha).toBe(0);
    expect(lighting.dustAlpha).toBeGreaterThan(0);
    expectAlphaInRange(lighting);
  });

  it("turns on the night grade, lamps and fireflies after 20:00", () => {
    const lighting = lightingAt(at(22));
    expect(lighting.shadeAlpha).toBeGreaterThan(0.25);
    expect(lighting.glowAlpha).toBeGreaterThan(0.7);
    expect(lighting.fireflyAlpha).toBeGreaterThan(0.4);
    expect(lighting.dustAlpha).toBe(0);
    expectAlphaInRange(lighting);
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
