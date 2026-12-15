import { afterEach, expect, it, vi } from "vitest";
import type Phaser from "phaser";
import { lightingAt } from "../src/game/world/atmosphere";
import type { TownMeta } from "../src/game/world/townMeta";
import { TownShadows } from "../src/game/world/townShadows";
import type { WorldSceneSurface } from "../src/game/world/types";

afterEach(() => vi.restoreAllMocks());

it("caches static lighting, shares pose uploads, culls offscreen actors and releases both textures", () => {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this, drawImage,
      save: vi.fn(), restore: vi.fn(), transform: vi.fn(), scale: vi.fn(), translate: vi.fn(),
      clearRect: vi.fn(), fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
  });
  const image = () => ({
    setOrigin: vi.fn().mockReturnThis(), setDisplaySize: vi.fn().mockReturnThis(),
    setDepth: vi.fn().mockReturnThis(), setVisible: vi.fn().mockReturnThis(),
    setAlpha: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(), destroy: vi.fn(),
  });
  const create = vi.fn((key: string, canvas: HTMLCanvasElement) => ({
    key, canvas, add: vi.fn(), source: [{ update: vi.fn() }] as const,
  }));
  const frame = { source: { image: new Image() }, cutX: 2, cutY: 3, cutWidth: 16, cutHeight: 20 };
  const remove = vi.fn();
  const addImage = vi.fn(image);
  const scene = {
    game: { renderer: {} }, bakedTownSerial: 1,
    cameras: { main: { worldView: { x: 0, y: 0, right: 100, bottom: 100 } } },
    textures: { create, remove, exists: () => true, get: () => ({ get: () => frame }) },
    add: { image: addImage },
    atlasManifest: { props: { pine: { url: "/pine.png" } } },
  } as unknown as WorldSceneSurface;
  const meta = {
    tileSize: 16, renderBounds: { x: -12, y: -8, width: 100, height: 72 },
    buildings: [], props: [{ spriteKey: "pine", x: 70, y: 30 }], surroundTrees: [],
    villagers: [], farmers: [], wildlife: [],
  } as unknown as TownMeta;
  const shadows = new TownShadows(scene, meta);
  const ground = create.mock.results[0]!.value!;
  const actors = create.mock.results[1]!.value!;
  expect(ground.canvas.width).toBeLessThanOrEqual(1024);
  const now = new Date(2026, 0, 1, 12, 0);
  shadows.apply(lightingAt(now), false);
  shadows.apply(lightingAt(now, { rain: true }), true);
  expect(ground.source[0].update).toHaveBeenCalledTimes(1);
  expect(drawImage).toHaveBeenCalledWith(frame.source.image, 2, 3, 16, 20, -8, -20, 16, 20);

  const actor = { frame, visible: true, alpha: 1, x: 4, y: 5, depth: 5 } as unknown as Phaser.GameObjects.Sprite;
  const pet = { ...actor, x: 25 } as Phaser.GameObjects.Sprite;
  shadows.update([actor, pet]);
  actor.x = 33;
  shadows.update([actor, pet]);
  expect(actors.source[0].update).toHaveBeenCalledTimes(1);
  expect(addImage.mock.results[1]!.value!.setPosition).toHaveBeenLastCalledWith(33, 4);
  actor.x = 500;
  actor.flipX = true;
  shadows.update([actor]);
  expect(actors.source[0].update).toHaveBeenCalledTimes(1);
  expect(addImage.mock.results[1]!.value!.setVisible).toHaveBeenLastCalledWith(false);
  expect(addImage.mock.results[2]!.value!.setVisible).toHaveBeenLastCalledWith(false);

  actor.x = 44;
  shadows.apply(lightingAt(now, { timeOverride: "dusk" }), false);
  shadows.update([actor]);
  expect(ground.source[0].update).toHaveBeenCalledTimes(2);
  expect(actors.source[0].update).toHaveBeenCalledTimes(2);
  shadows.destroy();
  expect(remove).toHaveBeenCalledWith(ground.key);
  expect(remove).toHaveBeenCalledWith(actors.key);
  for (const result of addImage.mock.results) expect(result.value!.destroy).toHaveBeenCalledOnce();
});
