import type Phaser from "phaser";
import { describe, expect, it, vi } from "vitest";
import town from "../public/assets/maps/town_hub_meta.json";
import market from "../public/assets/maps/market_hub_meta.json";
import { lightingAt } from "../src/game/world/atmosphere";
import { reflectionLayout, waterMaskRects, WAVE_PAD } from "../src/game/world/reflectionLayout";
import type { TownBox, TownMeta } from "../src/game/world/townMeta";
import { TownReflections } from "../src/game/world/townReflections";
import type { WorldSceneSurface } from "../src/game/world/types";

const overlaps = (a: TownBox, b: TownBox) =>
  a.x + a.w > b.x && b.x + b.w > a.x && a.y + a.h > b.y && b.y + b.h > a.y;

describe("outdoor reflection surfaces", () => {
  it.each([town, market] as unknown as TownMeta[])("packs $mapKey without painting bridges or solid ground", meta => {
    const { patches, width, height } = reflectionLayout(meta);
    expect(reflectionLayout(meta).patches).toEqual(patches);
    expect(width * height).toBeLessThan(meta.width * meta.height * 16 * 16 / 3);
    const water = meta.waterAnimCells.filter(c => !meta.bridges.some(b =>
      c.x >= b.x0 && c.x <= b.x1 && c.y >= b.y0 && c.y <= b.y1));
    expect(water.length).toBeGreaterThan(0);
    expect(patches.flatMap(p => p.cells)).toEqual(water.sort((a, b) => a.y - b.y || a.x - b.x));
    for (const p of patches) {
      expect(p.w).toBe(p.cells.length * 16);
      expect(p.h).toBe(16);
      expect(p.cells.every((c, i) => c.x * 16 === p.x + i * 16 && c.y * 16 === p.y)).toBe(true);
    }
    const packed = patches.map(p => ({ x: p.u - WAVE_PAD, y: p.v, w: p.w + 2 * WAVE_PAD, h: p.h }));
    expect(packed.every(p => p.x >= 0 && p.y >= 0 && p.x + p.w <= width && p.y + p.h <= height)).toBe(true);
    expect(packed.some((p, i) => packed.slice(i + 1).some(other => overlaps(p, other)))).toBe(false);
  });

  it("allocates no reflection texture on maps without water, even in rain", () => {
    const createCanvas = vi.fn();
    const scene = { textures: { createCanvas } } as unknown as WorldSceneSurface;
    const meta = { ...town, waterAnimCells: [] } as unknown as TownMeta;
    const surface = new TownReflections(scene, meta);
    surface.apply(lightingAt(new Date(2026, 0, 1, 12)), true);
    surface.update(0, [], false, false);
    expect(createCanvas).not.toHaveBeenCalled();
    surface.destroy();
  });

  it("leaves the north-west shore and concave corners outside the water", () => {
    const tile = { x: 2, y: 4, kind: "water" as const };
    expect(waterMaskRects({ ...tile, mask: 28 })).toEqual([{ x: 40, y: 72, w: 8, h: 8 }]);
    expect(waterMaskRects({ ...tile, mask: 127 })).toHaveLength(3);
    expect(waterMaskRects({ ...tile, mask: 255 })).toEqual([{ x: 32, y: 64, w: 16, h: 16 }]);
  });

  function setupReflections() {
    const drawImage = vi.fn(), refresh = vi.fn(), remove = vi.fn(), translate = vi.fn();
    const fillRect = vi.fn();
    const context = {
      drawImage, createRadialGradient: () => ({ addColorStop() {} }),
      save() {}, restore() {}, translate, scale() {}, clearRect() {}, fillRect,
      rect() {}, clip() {}, beginPath() {},
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      return { ...context, canvas: this } as unknown as CanvasRenderingContext2D;
    });
    const image = vi.fn((_x: number, _y: number, _key: string, name: string) => ({
      frame: { name }, destroy: vi.fn(),
      setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
    }));
    const frame = { source: { image: new Image() }, cutX: 12, cutY: 40, cutWidth: 16, cutHeight: 20, name: "player" };
    const player = {
      frame, x: town.spawn.tileX * 16 + 8, y: town.spawn.tileY * 16 + 12,
      visible: true, alpha: 1, displayWidth: 16, displayHeight: 20,
    } as unknown as Phaser.GameObjects.Sprite;
    const cottage = town.buildings.find(house => house.id === "cottage_lake")!;
    const house = {
      type: "Image", x: cottage.spriteX, y: cottage.spriteY, originX: 0.5, originY: 1,
      displayWidth: cottage.width, displayHeight: cottage.height, frame: { ...frame, source: { image: new Image() } },
    };
    const tree = town.props.find(p => p.spriteKey === "tree_14" && p.x === 856 && p.y === 512)!;
    const canopy = {
      type: "Image", x: tree.x, y: tree.y, originX: 0.5, originY: 1,
      displayWidth: tree.width, displayHeight: tree.height, frame: { ...frame, source: { image: new Image() } },
    };
    const scene = {
      player, bakedTownSerial: 7, add: { image }, children: { getChildren: () => [house, canopy] },
      cameras: { main: { worldView: { width: 0 } } },
      textures: {
        createCanvas: (key: string) => ({ key, add: vi.fn(), context: { ...context, canvas: {} }, refresh }),
        remove,
      },
    } as unknown as WorldSceneSurface;
    const surface = new TownReflections(scene, town as unknown as TownMeta);
    const sky = lightingAt(new Date(2026, 0, 1, 21));
    const drawn = (source: HTMLImageElement) => drawImage.mock.calls.some(args => args[0] === source);
    return { surface, sky, player, frame, house, canopy, drawImage, drawn, translate, fillRect, refresh, remove, image };
  }

  it.each([false, true])("reflects the near bank but no distant windows or plaza actors (rain %s)", raining => {
    const { surface, sky, house, canopy, player, frame, drawn, fillRect } = setupReflections();
    surface.apply(sky, raining);
    surface.update(0, [player], false, false);
    expect(drawn(frame.source.image)).toBe(false);
    expect(drawn(house.frame.source.image)).toBe(false);
    expect(drawn(canopy.frame.source.image)).toBe(true);
    const window = town.buildings.find(b => b.id === "cottage_lake")!.windows[0]!;
    const glowX = window.x + window.w / 2;
    const glowY = Math.round(2 * house.y - window.y - window.h / 2);
    expect(fillRect).not.toHaveBeenCalledWith(glowX - 2, glowY - 2, 3, 1);
    surface.destroy();
  });

  it("toggles rain rings without rebuilding scenery when the lighting is unchanged", () => {
    const { surface, sky, canopy, drawImage, fillRect, drawn } = setupReflections();
    surface.apply(sky, false);
    drawImage.mockClear();
    fillRect.mockClear();
    surface.apply(sky, true);
    surface.update(0, [], false, false);
    expect(drawn(canopy.frame.source.image)).toBe(false);
    expect(fillRect).toHaveBeenCalled();
    fillRect.mockClear();
    surface.apply(sky, false);
    surface.update(1, [], false, false);
    expect(fillRect).not.toHaveBeenCalled();
    surface.destroy();
  });

  it("reveals only the part of a moving character that reaches beyond the pier", () => {
    const { surface, sky, player, frame, drawn, translate } = setupReflections();
    surface.apply(sky, false);
    const pier = town.bridges.find(b => b.id === "pier_lake")!;
    player.x = (pier.x1 - 1) * 16 + 8;
    player.y = pier.y0 * 16 + 12;
    surface.update(0, [player], true, false);
    expect(drawn(frame.source.image)).toBe(false);
    player.y += 16;
    surface.update(100, [player], true, false);
    expect(drawn(frame.source.image)).toBe(true);
    expect(translate).toHaveBeenCalledWith(player.x - 8, player.y);
    player.y -= 3;
    surface.update(200, [player], true, false);
    expect(translate).toHaveBeenCalledWith(player.x - 8, player.y);
    surface.destroy();
  });

  it("mirrors a perched bird around its visible feet at the pier", () => {
    const { surface, sky, player, frame, translate } = setupReflections();
    const pier = town.bridges.find(b => b.id === "pier_lake")!;
    const bird = {
      ...player, frame: { ...frame, name: "bird_standing#6" },
      x: (pier.x1 - 1) * 16 + 8, y: (pier.y0 + 1) * 16 + 12,
    } as unknown as Phaser.GameObjects.Sprite;
    bird.depth = bird.y;
    surface.apply(sky, false);
    surface.update(0, [bird], false, false);
    expect(translate).toHaveBeenCalledWith(bird.x - 8, bird.y - 2 * 4);
    surface.destroy();
  });

  it("mirrors live atlas frames at the pier, throttles uploads and frees the sheet", () => {
    const { surface, sky, player, frame, drawImage, refresh, remove, image } = setupReflections();
    const pier = town.bridges.find(b => b.id === "pier_lake")!;
    player.x = (pier.x1 - 1) * 16 + 8;
    player.y = (pier.y0 + 1) * 16 + 12;
    surface.apply(sky, true);
    surface.update(0, [player], false, false);
    expect(drawImage).toHaveBeenCalledWith(frame.source.image, 12, 40, 16, 20, 0, -20, 16, 20);
    surface.update(15, [player], false, false);
    expect(refresh).toHaveBeenCalledOnce();
    surface.update(100, [player], true, false);
    surface.update(400, [player], true, false);
    expect(refresh).toHaveBeenCalledTimes(2);
    player.x++;
    surface.update(600, [player], true, false);
    expect(refresh).toHaveBeenCalledTimes(3);
    surface.apply(sky, false);
    surface.update(650, [player], false, true);
    surface.update(750, [player], false, true);
    expect(refresh).toHaveBeenCalledTimes(4);
    expect(image).toHaveBeenCalledTimes(reflectionLayout(town as unknown as TownMeta).patches.length);
    surface.destroy();
    expect(remove).toHaveBeenCalledWith("town_reflections_7");
    expect(image.mock.results.every(r => r.type === "return" && r.value.destroy.mock.calls.length === 1)).toBe(true);
  });
});
