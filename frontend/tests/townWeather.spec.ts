import { expect, it } from "vitest";
import { visibleRain } from "../src/game/world/rain";
import { EffectBudget } from "../src/game/world/effectBudget";

function overlap(x: number, y: number, time: number, lowPower = false) {
  const drops: string[] = [];
  visibleRain({ x, y, width: 640, height: 360 }, time, lowPower, (dx, dy, near) => {
    if (dx >= 70 && dx < 480 && dy >= 40 && dy < 280) drops.push([dx, dy, near].join(","));
  });
  return drops;
}

it("keeps the same rain at the same world coordinates as the camera follows a moving player", () => {
  for (const time of [0, 741, 65000000]) {
    const reference = overlap(-80, -54, time);
    expect(reference.length).toBeGreaterThan(20);
    expect(overlap(65.5, 38.7, time)).toEqual(reference);
    expect(overlap(0, 0, time, true)).toEqual(reference.filter(drop => drop.endsWith("false")));
  }
  expect(overlap(0, 0, 1000)).not.toEqual(overlap(0, 0, 1100));
});

it("reduces optional effects after sustained slow frames, then waits for a steady recovery", () => {
  const budget = new EffectBudget();
  function sample(ms: number, frames: number) {
    for (let i = 1; i < frames; i++) budget.sample(ms);
    return budget.sample(ms);
  }
  expect(sample(500, 5)).toBe(false);
  expect(sample(30, 49)).toBe(false);
  expect(sample(30, 1)).toBe(true);
  expect(sample(20, 75)).toBe(true);
  expect(sample(15, 299)).toBe(true);
  expect(sample(15, 1)).toBe(false);
});
