import { describe, expect, it, vi } from "vitest";
import { buildChapterMapBundle, TILE } from "../../shared/world/chapterMap";
import presets from "../../shared/world/chapter_map_presets.json";
import fixedTownRaw from "../public/assets/maps/town_hub_meta.json";
import manifest from "../public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import {
  computeReachableTownTiles,
  createColliderSpatialGrid,
  hitsColliderGrid,
  hitsColliderLinear,
  hitsTownPlayerCollider,
  pixelToTownTile,
  resolveSafeTilePixel,
  stepSmoothPosition,
  TownHubController,
} from "../src/game/world/townHub";
import type { TownMeta } from "../src/game/world/townMeta";

vi.mock("phaser", () => ({ default: {} }));

function makeCollisionContext(meta: TownMeta) {
  const { width, height, colliders, spawn, navGrid } = meta;
  const grid = createColliderSpatialGrid(colliders, width * TILE, height * TILE);
  const reachable = computeReachableTownTiles(width, height, spawn.tileX, spawn.tileY, navGrid);
  const hits = (x: number, y: number) =>
    hitsTownPlayerCollider(x, y, grid, width, height, reachable);
  return { width, height, grid, reachable, hits };
}

describe("town outdoor edge & boundary movement", () => {
  const fixedTown = fixedTownRaw as unknown as TownMeta;
  const spring06 = buildChapterMapBundle(
    { chapterIndex: 2, theme: "spring_academy", scaleMode: "auto", seed: "PRESET-SPRING-06" },
    manifest,
  ).townMeta as unknown as TownMeta;
  const spring01Bundle = buildChapterMapBundle(
    { chapterIndex: 2, theme: "spring_academy", scaleMode: "auto", seed: "PRESET-SPRING-01" },
    manifest,
  );
  const spring01 = spring01Bundle.townMeta as unknown as TownMeta;

  it("keeps all reachable border tile centers collision-free on fixed and procedural maps", () => {
    for (const meta of [fixedTown, spring06, spring01]) {
      const { width, height, reachable, hits } = makeCollisionContext(meta);
      for (let y = 0; y < height; y += 1) {
        for (const x of [0, width - 1]) {
          if (reachable[y * width + x] !== 1) continue;
          expect(hits(x * TILE + 8, y * TILE + 11)).toBe(false);
          expect(hits(x * TILE + 8, y * TILE + 12)).toBe(false);
        }
      }
      for (let x = 0; x < width; x += 1) {
        for (const y of [0, height - 1]) {
          if (reachable[y * width + x] !== 1) continue;
          expect(hits(x * TILE + 8, y * TILE + 11)).toBe(false);
          expect(hits(x * TILE + 8, y * TILE + 12)).toBe(false);
        }
      }
    }
  });

  it("never traps the player at any map edge across 60Hz, 144Hz, and 240Hz frame steps", () => {
    const cases: {
      name: string;
      meta: TownMeta;
      edgeTile: { x: number; y: number };
      outward: [number, number];
      inward: [number, number];
      slide: [number, number];
    }[] = [
      {
        name: "PRESET-SPRING-06 west edge left of 春风客舍 (0,21)",
        meta: spring06,
        edgeTile: { x: 0, y: 21 },
        outward: [-1, 0],
        inward: [1, 0],
        slide: [0, -1],
      },
      {
        name: "fixed_hub west edge (0,21)",
        meta: fixedTown,
        edgeTile: { x: 0, y: 21 },
        outward: [-1, 0],
        inward: [1, 0],
        slide: [0, 1],
      },
      {
        name: "fixed_hub east edge (55,21)",
        meta: fixedTown,
        edgeTile: { x: 55, y: 21 },
        outward: [1, 0],
        inward: [-1, 0],
        slide: [0, 1],
      },
      {
        name: "fixed_hub north edge (20,0)",
        meta: fixedTown,
        edgeTile: { x: 20, y: 0 },
        outward: [0, -1],
        inward: [0, 1],
        slide: [1, 0],
      },
      {
        name: "fixed_hub south edge (28,43)",
        meta: fixedTown,
        edgeTile: { x: 28, y: 43 },
        outward: [0, 1],
        inward: [0, -1],
        slide: [1, 0],
      },
    ];

    for (const tc of cases) {
      const { width, height, hits } = makeCollisionContext(tc.meta);
      for (const stepPx of [1.9, 0.79, 0.35]) {
        // Spawn/arrive at exact edge tile center
        let px = tc.edgeTile.x * TILE + 8;
        let py = tc.edgeTile.y * TILE + 11;
        expect(hits(px, py)).toBe(false);

        // Push outward into the map edge for 30 frames
        for (let i = 0; i < 30; i += 1) {
          const s = stepSmoothPosition(
            px,
            py,
            tc.outward[0] * stepPx,
            tc.outward[1] * stepPx,
            width,
            height,
            hits,
          );
          px = s.nx;
          py = s.ny;
          expect(hits(px, py)).toBe(false);
        }

        // Sliding parallel along the edge must succeed immediately
        const slideStep = stepSmoothPosition(
          px,
          py,
          tc.slide[0] * stepPx,
          tc.slide[1] * stepPx,
          width,
          height,
          hits,
        );
        expect(slideStep.moved).toBe(true);

        // Walking back inward must succeed immediately on the very first frame
        const backStep = stepSmoothPosition(
          px,
          py,
          tc.inward[0] * stepPx,
          tc.inward[1] * stepPx,
          width,
          height,
          hits,
        );
        expect(backStep.moved).toBe(true);
        expect(hits(backStep.nx, backStep.ny)).toBe(false);
      }
    }
  });

  it("resolves interior tiles whose center clips an adjacent collider strictly inside the same tile", () => {
    const samples: [TownMeta, number, number][] = [
      [fixedTown, 47, 21],
      [fixedTown, 49, 21],
      [spring01, 10, 6],
    ];
    for (const [meta, tx, ty] of samples) {
      const { width, height, hits } = makeCollisionContext(meta);
      for (const pyOff of [11, 12]) {
        const safe = resolveSafeTilePixel(tx, ty, pyOff, hits);
        expect(hits(safe.x, safe.y)).toBe(false);
        expect(pixelToTownTile(safe.x, safe.y, width, height)).toEqual({
          tileX: tx,
          tileY: ty,
        });
      }
    }
  });

  it("escapes shallow overlap cleanly without ever tunneling across a thin wall", () => {
    // 1) Escapes shallow border penetration even with a 240Hz tiny step (0.35px)
    const { width, height, hits } = makeCollisionContext(spring06);
    const stuckX = 5; // 2px past left border (min valid x = 7)
    const stuckY = 21 * TILE + 11;
    expect(hits(stuckX, stuckY)).toBe(true);

    const escaped = stepSmoothPosition(stuckX, stuckY, 0.35, 0, width, height, hits);
    expect(escaped.moved).toBe(true);
    expect(escaped.nx).toBeGreaterThanOrEqual(7);
    expect(hits(escaped.nx, escaped.ny)).toBe(false);

    // 2) Thin 2px vertical barrier: pressing right from 1px inside its left face pushes back LEFT, never tunnels right
    const thinWall = [{ x: 100, y: 40, w: 2, h: 80, kind: "fence", label: "薄墙" }];
    const wallGrid = createColliderSpatialGrid(thinWall, 320, 320);
    const hitWall = (x: number, y: number) => hitsColliderGrid(x, y, wallGrid);
    expect(hitsColliderGrid(96, 80, wallGrid)).toBe(
      hitsColliderLinear(96, 80, 320, 320, thinWall),
    );
    // Hitbox right edge is px + 5; at px = 96, right edge = 101 (1px into wall [100, 102])
    expect(hitWall(96, 80)).toBe(true);
    const recovered = stepSmoothPosition(96, 80, 0.5, 0, 20, 20, hitWall);
    expect(hitWall(recovered.nx, recovered.ny)).toBe(false);
    // Must stay on the left side of the wall (px <= 95), never jump to the right side (px >= 107)
    expect(recovered.nx).toBeLessThanOrEqual(95);
  });

  it("keeps TownHubController click-to-walk edge waypoints collision-free and escapable", () => {
    // On PRESET-SPRING-06, x=2 is 春风客舍's west fence; (1, 20) is open grass right beside the fence.
    let playerX = 1 * TILE + 8;
    let playerY = 20 * TILE + 12;
    const mockPlayer = {
      get x() {
        return playerX;
      },
      get y() {
        return playerY;
      },
      depth: 0,
      setPosition(x: number, y: number) {
        playerX = x;
        playerY = y;
        return this;
      },
      setDepth(d: number) {
        this.depth = d;
        return this;
      },
      setFrame() {
        return this;
      },
      play() {
        return this;
      },
      anims: { stop() {}, timeScale: 1 },
    };
    const mockScene = {
      player: mockPlayer,
      tileX: 1,
      tileY: 20,
      direction: "LEFT",
      transitioning: false,
      path: [],
      pendingTarget: null,
      travelTarget: null,
      atmosphere: { phase: "day" },
      raining: false,
      cameras: { main: { zoom: 2, centerOn() {} } },
      mapPosition: () => ({ map_key: "town_hub", tile_x: 0, tile_y: 21, direction: "left" }),
    };
    const mockState = {
      paused: false,
      reducedMotion: true,
      autoRun: true,
      pressed: new Set<string>(),
      debugConfig: { enabled: false, colliders: false, routes: false, anchors: false },
      runtime: {},
    };
    const hub = new TownHubController(
      mockScene as never,
      mockState as never,
      {} as never,
      spring06,
      manifest as never,
      { layers: [] } as never,
      "procedural:spring06",
    );

    // Click outside the left map edge (-2, 21) -> snaps to reachable edge tile (0, 21)
    expect(hub.walkToTile(-2, 21, false)).toBe(true);
    const subPath = (hub as unknown as { subPath: { x: number; y: number; tx: number; ty: number }[] }).subPath;
    expect(subPath.length).toBeGreaterThan(0);
    const lastWp = subPath[subPath.length - 1]!;
    expect(lastWp.tx).toBe(0);
    expect(lastWp.ty).toBe(21);

    // Walk all frames at 144Hz (dt = 1/144) until arriving at the left edge
    const updatePlayer = (hub as unknown as { updatePlayer: (t: number, dt: number) => void }).updatePlayer.bind(hub);
    for (let i = 0; i < 200 && subPath.length > 0; i += 1) {
      updatePlayer(i * 7, 1 / 144);
    }
    expect(mockScene.tileX).toBe(0);
    expect(mockScene.tileY).toBe(21);

    // Now press Right ("d") at 144Hz — character must move smoothly away from the edge!
    const edgeX = playerX;
    mockState.pressed.add("d");
    for (let i = 0; i < 15; i += 1) {
      updatePlayer(2000 + i * 7, 1 / 144);
    }
    expect(playerX).toBeGreaterThan(edgeX + 5);

    // Also verify clicking the top edge (20, -2) on fixed_hub arrives and escapes cleanly at 60Hz & 144Hz
    playerX = 20 * TILE + 8;
    playerY = 2 * TILE + 12;
    mockScene.tileX = 20;
    mockScene.tileY = 2;
    mockState.pressed.clear();
    const fixedHub = new TownHubController(
      mockScene as never,
      mockState as never,
      {} as never,
      fixedTown,
      manifest as never,
      { layers: [] } as never,
      "fixed_hub",
    );
    expect(fixedHub.walkToTile(20, -2, false)).toBe(true);
    const fixedPath = (fixedHub as unknown as { subPath: { x: number; y: number; tx: number; ty: number }[] }).subPath;
    const fixedUpdate = (fixedHub as unknown as { updatePlayer: (t: number, dt: number) => void }).updatePlayer.bind(fixedHub);
    for (let i = 0; i < 200 && fixedPath.length > 0; i += 1) {
      fixedUpdate(i * 16, 1 / 60);
    }
    expect(mockScene.tileX).toBe(20);
    expect(mockScene.tileY).toBe(0);

    const topY = playerY;
    mockState.pressed.add("s");
    for (let i = 0; i < 15; i += 1) {
      fixedUpdate(3000 + i * 7, 1 / 144);
    }
    expect(playerY).toBeGreaterThan(topY + 5);
  });

  function checkWell(meta: TownMeta, tileX: number, tileY: number, lanes: number[]) {
    const { width, height, colliders, navGrid } = meta;
    const { hits } = makeCollisionContext(meta);
    const well = colliders.find((c) => c.propId === "plaza_well")!;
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
      for (let i = 0; i < 2 * TILE; i += 1) {
        const step = stepSmoothPosition(x, y, 0, 1, width, height, hits);
        expect([step.nx, step.ny]).toEqual([x, y + 1]);
        y = step.ny;
      }
      expect(y).toBe(feetY + TILE);
    }
  }

  it("walks straight past both sides of the fixed town well", () => {
    checkWell(fixedTown, 28, 23, [27, 29]);
  });

  it("walks past the east side of the spring well with its saved obstacle grid", () => {
    const preset = presets.presets_by_theme.spring_academy.find(
      (p) => p.map_config.seed === "PRESET-SPRING-01",
    )!;
    expect(spring01Bundle.compiled.blocked_b64).toBe(preset.map_compiled.blocked_b64);
    checkWell(spring01, 23, 15, [24]);
  });
});
