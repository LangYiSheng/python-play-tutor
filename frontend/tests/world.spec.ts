import { chapterResidents } from "../src/game/world/chapterResidents";
import { describe, it, expect } from "vitest";
import townMeta from "../public/assets/maps/town_hub_meta.json";
import { findPath, isTextFocus } from "../src/game/pathfinding";
import { findSafeTownTile, resolveSafeSpawn } from "../src/game/world/safeSpawn";
import { findRoadWeightedPath } from "../src/game/world/townPathfinding";
import { birdStandingFrame, type TownMeta } from "../src/game/world/townMeta";
import {
  pickAnimalLine,
  pickInteractableLine,
  pickVillagerLine,
  pickWishLine,
  resetTownCopyHistory,
} from "../src/game/world/townCopy";
import {
  projectSpeechBubble,
  speechDurationMs,
} from "../src/game/world/speechProjection";

const meta = townMeta as unknown as TownMeta;

describe("world movement boundary", () => {
  it("walks around a collision barrier and cannot reach sealed destinations", () => {
    const path = findPath(
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      4,
      3,
      (x, y) => x === 1 && y < 2,
    );
    expect(path).toContainEqual({ x: 1, y: 2 });
    expect(path.at(-1)).toEqual({ x: 3, y: 0 });
    expect(
      findPath({ x: 0, y: 0 }, { x: 3, y: 0 }, 4, 3, (x) => x === 1),
    ).toEqual([]);
  });
  it("prevents world shortcuts while editing code or inputs", () => {
    document.body.innerHTML =
      '<div class="monaco-editor"><div contenteditable="true" id="code"></div></div><input id="input"><button id="button"></button>';
    expect(isTextFocus(document.querySelector("#code"))).toBe(true);
    expect(isTextFocus(document.querySelector("#input"))).toBe(true);
    expect(isTextFocus(document.querySelector("#button"))).toBe(false);
  });
});

describe("V2 town safe spawn recovery and road-weighted routing", () => {
  it("snaps out-of-bounds, blocked, or disconnected old saves to the nearest reachable paved tile", () => {
    const blocked = (x: number, y: number) =>
      meta.navGrid[y * meta.width + x] === 9;
    const spawn = { x: meta.spawn.tileX, y: meta.spawn.tileY };

    // Valid reachable tile stays untouched.
    const valid = resolveSafeSpawn(
      { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" },
      meta.width,
      meta.height,
      spawn,
      blocked,
      meta.navGrid,
    );
    expect(valid.adjusted).toBe(false);
    expect(valid.player).toEqual({
      map_key: "town_hub",
      tile_x: 28,
      tile_y: 38,
      direction: "up",
    });

    // Out-of-bounds save snaps to a reachable tile.
    const oob = resolveSafeSpawn(
      { map_key: "town_hub", tile_x: 99, tile_y: -4, direction: "left" },
      meta.width,
      meta.height,
      spawn,
      blocked,
      meta.navGrid,
    );
    expect(oob.adjusted).toBe(true);
    expect(blocked(oob.player.tile_x, oob.player.tile_y)).toBe(false);
    expect(oob.player.direction).toBe("left");

    // Solid obstacle coordinate (e.g. old 50x40 coordinate now inside a wall/lake) snaps to nearest paved road.
    const onWall = findSafeTownTile({
      tileX: 22,
      tileY: 34,
      width: meta.width,
      height: meta.height,
      anchorSpawn: spawn,
      blocked,
      navGrid: meta.navGrid,
    });
    expect(onWall.adjusted).toBe(true);
    expect(blocked(onWall.tileX, onWall.tileY)).toBe(false);
    const navCode = meta.navGrid[onWall.tileY * meta.width + onWall.tileX];
    expect(navCode === 1 || navCode === 2).toBe(true);

    // Enclosed isolated pocket snaps back to the spawn's connected component.
    const isolatedGrid = new Array<number>(5 * 5).fill(0);
    // Wall ring around (4, 4)
    isolatedGrid[3 * 5 + 3] = 9;
    isolatedGrid[3 * 5 + 4] = 9;
    isolatedGrid[4 * 5 + 3] = 9;
    // Paved tile at (2, 4)
    isolatedGrid[4 * 5 + 2] = 1;
    const recovered = findSafeTownTile({
      tileX: 4,
      tileY: 4,
      width: 5,
      height: 5,
      anchorSpawn: { x: 0, y: 0 },
      blocked: (x, y) => isolatedGrid[y * 5 + x] === 9,
      navGrid: isolatedGrid,
    });
    expect(recovered.adjusted).toBe(true);
    expect(recovered.tileX).toBe(2);
    expect(recovered.tileY).toBe(4);
  });

  it("prefers paved roads over grass and blocks diagonal corner-cutting in 8-direction A*", () => {
    // 7x5 grid: L-shaped paved stone corridor along row 1 (cost 0.98) vs cutting diagonally across open grass (cost 1.68*sqrt2)
    const w = 7;
    const h = 5;
    const nav = new Array<number>(w * h).fill(0);
    for (let x = 0; x < w; x++) nav[2 * w + x] = 1;
    const path = findRoadWeightedPath({ x: 0, y: 2 }, { x: 6, y: 2 }, w, h, nav);
    expect(path.length).toBeGreaterThan(0);
    expect(path.at(-1)).toEqual({ x: 6, y: 2 });
    expect(path.every((step) => step.y === 2)).toBe(true);

    // Diagonal corner cutting across solid blocks at (1,0) and (0,1) must be forbidden.
    const cornerGrid = [
      0, 9, 0,
      9, 0, 0,
      0, 0, 0,
    ];
    expect(findRoadWeightedPath({ x: 0, y: 0 }, { x: 1, y: 1 }, 3, 3, cornerGrid)).toEqual([]);
  });
});

describe("V2 town metadata invariants and color-locked wildlife", () => {
  it("contains zero chests, zero outdoor core NPCs, and zero demo/debug copy leaks", () => {
    const serialized = JSON.stringify(meta);
    expect(serialized.toLowerCase()).not.toContain("chest");
    expect(serialized).not.toMatch(/宝箱|优化后的青松学镇|本展示版|按\s*F2|右上角|V2/u);
    expect(meta.interactables.some((item) => (item.kind as string) === "chest")).toBe(false);

    // Core teaching NPCs remain strictly indoors, never spawned in outdoor town_hub_meta.
    const villagerIds = new Set([
      ...meta.villagers.map((v) => v.id),
      ...meta.farmers.map((f) => f.id),
    ]);
    for (const coreId of ["mayor", "librarian", "professor", "coach"]) {
      expect(villagerIds.has(coreId)).toBe(false);
    }
  });

  it("changes residents by chapter without modifying the original routes or indoor teachers", () => {
    const original = structuredClone(meta.villagers);
    const second = chapterResidents(meta.villagers, 2);
    expect(second.map(v => v.waypoints)).toEqual(original.map(v => v.waypoints));
    expect(second[0]!.name).not.toBe(original[0]!.name);
    expect(second[0]!.spriteKey).not.toBe(original[0]!.spriteKey);
    expect(second[0]!.lines).not.toEqual(original[0]!.lines);
    expect(meta.villagers).toEqual(original);
  });
  it("strictly locks every bird to its own color column and keeps cat_tuanzi on sleep frame 0", () => {
    const birds = meta.wildlife.filter((w) => w.species === "bird");
    expect(birds).toHaveLength(6);
    for (const bird of birds) {
      const expectedColor = Number(bird.spriteKey.replace("bird", "")) - 1;
      expect(bird.colorIdx).toBe(expectedColor);
      expect(birdStandingFrame(bird.colorIdx!, false)).toBe(expectedColor);
      expect(birdStandingFrame(bird.colorIdx!, true)).toBe(expectedColor + 6);
    }
    const tuanzi = meta.wildlife.find((w) => w.id === "cat_tuanzi");
    expect(tuanzi).toBeDefined();
    expect(tuanzi?.sleepFrame).toBe(0);
  });

  it("uses 青松学镇 branding and provides non-repeating varied outdoor copy for villagers, animals and props", () => {
    resetTownCopyHistory();
    expect(meta.label).toBe("青松学镇");
    expect(JSON.stringify(meta).toLowerCase()).not.toContain("pythontopia");
    expect(meta.villagers.length).toBeGreaterThanOrEqual(6);
    for (const villager of meta.villagers) {
      expect(villager.lines.length).toBeGreaterThanOrEqual(5);
      const a = pickVillagerLine(villager.id, villager.lines, "day", false, () => 0);
      const b = pickVillagerLine(villager.id, villager.lines, "day", false, () => 0);
      expect(a).not.toBe(b);
    }
    const pettable = meta.wildlife.filter((w) => w.species !== "bird");
    expect(pettable.length).toBeGreaterThanOrEqual(5);
    for (const animal of pettable) {
      expect(animal.petMsgs?.length).toBeGreaterThanOrEqual(5);
      const first = pickAnimalLine(animal, "night", true, () => 0);
      const second = pickAnimalLine(animal, "night", true, () => 0);
      expect(first).not.toBe(second);
    }
    const sign = meta.interactables.find((it) => it.id === "south_welcome_sign")!;
    expect(sign.messages?.length).toBeGreaterThanOrEqual(4);
    expect(pickInteractableLine(sign, "day", false, () => 0)).not.toBe(
      pickInteractableLine(sign, "day", false, () => 0),
    );
    expect(pickWishLine(() => 0)).not.toBe(pickWishLine(() => 0));
  });
});

describe("in-world speech bubble projection", () => {
  const camera = {
    viewX: 100,
    viewY: 200,
    zoom: 2,
    width: 1000,
    height: 700,
  };

  it("projects centered anchors with zero tail offset and bounds reading duration", () => {
    const bubble = projectSpeechBubble(
      {
        id: "speech-1",
        speaker: "阿林",
        text: "早安！欢迎来到青松学镇。",
        kind: "villager",
        wx: 350,
        wy: 360,
      },
      camera,
    );
    expect(bubble).toEqual({
      id: "speech-1",
      speaker: "阿林",
      text: "早安！欢迎来到青松学镇。",
      kind: "villager",
      screenX: 500,
      screenY: 320,
      tailOffsetX: 0,
    });
    expect(speechDurationMs("短句")).toBe(4800);
    expect(speechDurationMs("青".repeat(36))).toBe(6020);
    expect(speechDurationMs("青".repeat(80))).toBe(8200);
  });

  it("clamps near viewport edges while shifting the tail toward the object and hides far off-screen bubbles", () => {
    const leftEdge = projectSpeechBubble(
      {
        id: "speech-2",
        speaker: "橘猫团子",
        text: "喵呜~",
        kind: "animal",
        wx: 120,
        wy: 220,
      },
      camera,
    );
    expect(leftEdge).not.toBeNull();
    expect(leftEdge!.screenX).toBeGreaterThan(40);
    expect(leftEdge!.screenY).toBeGreaterThanOrEqual(136);
    expect(leftEdge!.tailOffsetX).toBeLessThan(0);

    const rightEdge = projectSpeechBubble(
      {
        id: "speech-3",
        speaker: "星松许愿泉井",
        text: "叮咚~",
        kind: "prop",
        wx: 585,
        wy: 400,
      },
      camera,
    );
    expect(rightEdge).not.toBeNull();
    expect(rightEdge!.screenX).toBeLessThan(camera.width - 100);
    expect(rightEdge!.tailOffsetX).toBeGreaterThan(0);

    const offscreen = projectSpeechBubble(
      {
        id: "speech-4",
        speaker: "田伯",
        text: "听不见了",
        kind: "villager",
        wx: -200,
        wy: 300,
      },
      camera,
    );
    expect(offscreen).toBeNull();
  });
});
