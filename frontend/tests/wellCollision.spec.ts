import { expect, it, vi } from "vitest";
import { buildChapterMapBundle, TILE } from "../../shared/world/chapterMap";
import presets from "../../shared/world/chapter_map_presets.json";
import fixedTown from "../public/assets/maps/town_hub_meta.json";
import manifest from "../public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import {
  computeReachableTownTiles,
  createColliderSpatialGrid,
  hitsColliderGrid,
  hitsTownPlayerCollider,
  stepSmoothPosition,
} from "../src/game/world/townHub";
import type { TownMeta } from "../src/game/world/townMeta";

vi.mock("phaser", () => ({ default: {} }));

function checkWell(meta: TownMeta, tileX: number, tileY: number, lanes: number[]) {
  const { width, height, colliders, spawn, navGrid } = meta;
  const grid = createColliderSpatialGrid(colliders, width * TILE, height * TILE);
  const reachable = computeReachableTownTiles(width, height, spawn.tileX, spawn.tileY, navGrid);
  const hits = (x: number, y: number) => hitsTownPlayerCollider(x, y, grid, width, height, reachable);
  const well = colliders.find(c => c.propId === "plaza_well")!;
  const wellGrid = createColliderSpatialGrid([well], width * TILE, height * TILE);
  const centerX = tileX * TILE + 8;
  const feetY = tileY * TILE + 11;
  expect(navGrid[tileY * width + tileX]).toBe(9);
  expect(hitsColliderGrid(centerX, feetY, wellGrid)).toBe(true);
  expect(hitsColliderGrid(centerX - TILE, feetY, wellGrid)).toBe(false);
  expect(hitsColliderGrid(centerX + TILE, feetY, wellGrid)).toBe(false);

  for (const lane of lanes) {
    const x = lane * TILE + 8;
    let y = feetY - TILE;
    for (let i = 0; i < 2 * TILE; i++) {
      const step = stepSmoothPosition(x, y, 0, 1, width, height, hits);
      expect([step.nx, step.ny]).toEqual([x, y + 1]);
      y = step.ny;
    }
    expect(y).toBe(feetY + TILE);
  }
}

it("walks straight past both sides of the fixed town well", () => {
  checkWell(fixedTown as unknown as TownMeta, 28, 23, [27, 29]);
});

it("walks past the east side of the spring well with its saved obstacle grid", () => {
  const seed = "PRESET-SPRING-01";
  const preset = presets.presets_by_theme.spring_academy.find(p => p.map_config.seed === seed)!;
  const bundle = buildChapterMapBundle({ chapterIndex: 2, theme: "spring_academy", scaleMode: "auto", seed }, manifest);
  expect(bundle.compiled.blocked_b64).toBe(preset.map_compiled.blocked_b64);
  checkWell(bundle.townMeta as TownMeta, 23, 15, [24]);
});
