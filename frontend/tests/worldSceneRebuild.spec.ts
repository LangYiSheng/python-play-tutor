import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type Phaser from "phaser";
import type { TownScene } from "../src/game/world/scene";
import type { WorldState } from "../src/game/world/types";
import { stageContextFor } from "../src/game/config/worldConfig";
import { WORLD_ATLAS_KEYS, hasSheetSprite } from "../src/game/world/atlasRuntime";
import { TownSfx } from "../src/game/world/townAudio";

// Use the installed browser build, including its real input and scene plugins.
vi.mock("phaser", () => import("phaser/dist/phaser.js"));

function assetPath(url: string) {
  return resolve("public", "." + new URL(url, "http://localhost").pathname);
}

function installHeadlessAssets() {
  // jsdom has neither a canvas renderer nor an image decoder. Phaser only needs
  // PNG dimensions to construct the original texture frames and hit areas.
  vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (this: HTMLImageElement, url: string) {
    const png = url.startsWith("data:")
      ? Buffer.from(url.split(",")[1]!, "base64")
      : readFileSync(assetPath(url));
    this.width = png.readUInt32BE(16);
    this.height = png.readUInt32BE(20);
    queueMicrotask(() => this.dispatchEvent(new Event("load")));
  });
  const noop = () => {};
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    createRadialGradient: () => ({ addColorStop: noop }),
    putImageData: noop, fillRect: noop, drawImage: noop, translate: noop,
    beginPath: noop, ellipse: noop, fill: noop, save: noop, restore: noop, scale: noop, transform: noop,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(window, "focus").mockImplementation(noop);
}

afterEach(() => vi.restoreAllMocks());

it("rebuilds fixed, procedural and indoor maps on one Phaser input plugin without stale targets", async () => {
  installHeadlessAssets();
  const { default: Phaser } = await import("phaser");
  // Headless mode has no GPU texture to refresh after ground baking.
  vi.spyOn(Phaser.Textures.CanvasTexture.prototype, "refresh").mockReturnThis();
  const { createTownScene } = await import("../src/game/world/scene");
  const chapters = [1, 2, 3].map(id => ({ id, title: String(id), order_index: id, available: true }));
  const player = { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "down" };
  const state: WorldState = {
    runtime: { stageContext: stageContextFor(1, chapters) },
    npcs: [{ key: "mayor", name: "镇长", map_key: "mayor_hall", tile_x: 8, tile_y: 6,
      portrait: "", direction: "down", sprite: { id: "mayor", frame_width: 16, frame_height: 32,
        url: "/assets/pixel/sprites/super-retro-world/characters/chara_0.png" } }],
    paused: false, destroyed: false, reducedMotion: true, autoRun: true,
    drifting: false, driftStart: 0, flags: [], pressed: new Set(),
    timeOverride: "day", weatherOverride: "clear", sfx: new TownSfx(),
    debugConfig: { enabled: false, colliders: false, routes: false, anchors: false },
  };
  let scene!: TownScene;
  const Scene = createTownScene(player, state, {
    position: vi.fn(), interact: vi.fn(), transition: vi.fn(), chapterTravel: vi.fn(),
    hint: vi.fn(), progress: vi.fn(), error: message => { throw new Error(message); },
  }, value => { scene = value; });
  class LocalTown extends Scene {
    override preload() {
      // Feed the production loader local JSON instead of making HTTP requests.
      const json = this.load.json.bind(this.load);
      vi.spyOn(this.load, "json").mockImplementation((key, url) =>
        json(key, JSON.parse(readFileSync(assetPath(String(url)), "utf8"))));
      super.preload();
    }
  }
  const game = new Phaser.Game({
    type: Phaser.HEADLESS, width: 1024, height: 768, banner: false, scene: LocalTown,
    audio: { noAudio: true }, loader: { imageLoadType: "HTMLImageElement" },
  });
  try {
    await vi.waitFor(() => expect(scene?.townHub).toBeTruthy(), { timeout: 5000 });
    game.loop.sleep();
    vi.useFakeTimers();
    let rendered = false;
    const renderedTwice = scene.waitForRender(2).then(() => { rendered = true; });
    game.events.emit(Phaser.Core.Events.POST_RENDER);
    await vi.advanceTimersByTimeAsync(180);
    expect(rendered).toBe(false);
    game.events.emit(Phaser.Core.Events.POST_RENDER);
    await renderedTwice;
    vi.useRealTimers();
    const input = scene.input as Phaser.Input.InputPlugin & {
      _list: Phaser.GameObjects.GameObject[];
      update(type: number, pointers: Phaser.Input.Pointer[]): boolean;
    };
    const flush = () => scene.events.emit(Phaser.Scenes.Events.PRE_UPDATE, 0, 0);
    const counts = () => [input._list.length, scene.children.length, scene.sys.updateList.length];
    const snapshot = () => scene.children.getChildren().slice();
    const hits = (x: number, y: number) => {
      const camera = scene.cameras.main;
      camera.stopFollow().removeBounds().setZoom(1).setScroll(0, 0);
      (camera as unknown as { preRender(): void }).preRender();
      input.activePointer.position.set(x, y);
      return input.hitTestPointer(input.activePointer);
    };
    flush();
    const fixed = counts();
    const meta = scene.townHub!.meta;
    const buildings = meta.buildings.filter(b => b.core);
    expect(buildings).toHaveLength(4);
    const targets = input._list as Phaser.GameObjects.Image[];
    for (const b of buildings) {
      expect(targets.some(o => o.x === b.spriteX && o.y === b.spriteY)).toBe(true);
    }
    const shrine = meta.props.find(p => p.id === "teleport_shrine")!;
    expect(targets.some(o => o.x === shrine.x && o.y === shrine.y)).toBe(true);
    expect(targets.some(o => o.type === "Triangle")).toBe(true);
    const mayor = buildings.find(b => b.id === "mayor_hall")!;
    const office = targets.find(o => o.x === mayor.spriteX && o.y === mayor.spriteY)!;
    // This point inside the fixed office becomes walkable ground for this seed.
    const x = office.x, y = office.y - office.height / 2 - 8;
    expect(hits(x, y).includes(office)).toBe(true);
    const approach = vi.spyOn(scene, "approach");
    const press = () => {
      (input.activePointer as unknown as { downElement: unknown }).downElement = game.canvas;
      input.update(Phaser.Input.MOUSE_DOWN, [input.activePointer]);
    };
    press();
    expect(approach).toHaveBeenCalledWith("mayor_hall");
    approach.mockClear();
    const oldObjects = snapshot();
    const goTo = async (chapter: number, map = "town_hub", seed = "rebuild") => {
      state.runtime = {
        stageContext: stageContextFor(chapter, chapters),
        chapterMap: chapter === 1 ? null : {
          chapter_id: 2, map_revision: 1, map_mode: "procedural", map_compiled: null,
          map_config: { theme: "spring_academy", scale_mode: "compact", seed },
        },
      };
      const next = { ...player, map_key: map };
      await scene.prepareMapAssets(next);
      scene.changeMap(next);
    };
    await goTo(2);
    flush();
    expect(scene.activeTownMapSig).toMatch(/^procedural:/);
    expect(scene.blocked(Math.floor(x / 16), Math.floor(y / 16))).toBe(false);
    expect(hits(x, y).length).toBe(0);
    const procedural = counts();
    const walk = vi.spyOn(scene.townHub!, "walkToTile");
    press();
    expect(approach).not.toHaveBeenCalled();
    expect(walk).toHaveBeenCalledWith(Math.floor(x / 16), Math.floor(y / 16), true);
    const assertGone = (objects: Phaser.GameObjects.GameObject[]) => {
      const registered = new Set([...input._list, ...snapshot(), ...scene.sys.updateList.getActive()]);
      expect(objects.every(o => !o.scene && !registered.has(o))).toBe(true);
    };
    assertGone(oldObjects);
    const newSpriteUrl = "/assets/pixel/sprites/super-retro-world/characters/chara_13.png";
    state.npcs[0]!.sprite = { ...state.npcs[0]!.sprite, url: newSpriteUrl };
    // Builtin characters are served from the packed character atlas without creating per-character textures.
    expect(hasSheetSprite(scene, newSpriteUrl)).toBe(true);
    expect(scene.textures.exists(`world-image:${newSpriteUrl}`)).toBe(false);
    await goTo(2, "mayor_hall");
    expect(scene.textures.exists(`world-image:${newSpriteUrl}`)).toBe(false);
    expect(scene.activeNpcs[0]!.sprite.texture.key).toBe(WORLD_ATLAS_KEYS.world_characters);
    expect(scene.activeNpcs[0]!.sprite.frame.name).toBe("chara_13#1");
    flush();
    expect(input._list.includes(scene.activeNpcs[0]!.sprite)).toBe(true);
    expect(input._list.includes(scene.portalMarkers[0]!.image)).toBe(true);
    const room = counts();
    for (let round = 0; round < 4; round++) {
      const indoors = snapshot();
      await goTo(2);
      flush();
      assertGone(indoors);
      expect(counts()).toEqual(procedural);
      await goTo(1);
      flush();
      expect(counts()).toEqual(fixed);
      // Two rebuilds before the next frame also exercise pending input insertion.
      await goTo(2);
      const betweenFrames = snapshot();
      await goTo(2, "mayor_hall");
      flush();
      assertGone(betweenFrames);
      expect(counts()).toEqual(room);
    }
    scene.travelTarget = "mayor";
    await goTo(2);
    await goTo(2, "mayor_hall");
    flush();
    scene.time.update(scene.time.now + 201, 201);
    expect(approach).toHaveBeenCalledExactlyOnceWith("mayor");

    // Real movement, collision and interaction lookup must agree on the gate tile.
    await goTo(1);
    const travel = vi.spyOn(scene, "travelChapter").mockResolvedValue(undefined);
    const walkGate = (key: string, x: number, y: number) => {
      scene.syncPlayerPosition({ ...player, tile_x: x, tile_y: y });
      state.pressed.add(key);
      for (let tick = 1; tick <= 3; tick++) scene.townHub!.update(50 * tick, 50);
      state.pressed.clear();
    };
    state.runtime!.stageContext!.exitUnlocked = false;
    walkGate("d", 53, 27);
    expect(travel).not.toHaveBeenCalled();
    // A later fixed-hub chapter exposes both the south and east gates.
    state.runtime!.stageContext = stageContextFor(2, chapters, undefined, null, true);
    scene.changeMap(player);
    walkGate("d", 53, 27);
    walkGate("s", 28, 41);
    await goTo(2, "town_hub", "gate-38");
    state.runtime!.stageContext!.exitUnlocked = true;
    const gates = scene.townHub!.meta.stagePoints;
    expect([gates.entry.edge, gates.exit.edge]).toEqual(["west", "north"]);
    walkGate("a", gates.entry.tileX + 1, gates.entry.tileY);
    walkGate("w", gates.exit.tileX, gates.exit.tileY + 1);
    expect(travel.mock.calls.map(([options]) => options.mode)).toEqual([
      "next_chapter", "prev_chapter", "prev_chapter", "next_chapter",
    ]);
  } finally {
    game.destroy(true);
    game.headlessStep(0, 0);
  }
}, 20_000);

it("keeps indoor cottage walking animation continuous across tiles, stops cleanly on walls/pause, and layers exit arrow beneath player", async () => {
  installHeadlessAssets();
  const { default: Phaser } = await import("phaser");
  vi.spyOn(Phaser.Textures.CanvasTexture.prototype, "refresh").mockReturnThis();
  const { createTownScene } = await import("../src/game/world/scene");
  const chapters = [1].map((id) => ({ id, title: String(id), order_index: id, available: true }));
  const player = { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "down" };
  const state: WorldState = {
    runtime: { stageContext: stageContextFor(1, chapters) },
    npcs: [],
    paused: false,
    destroyed: false,
    reducedMotion: true,
    autoRun: true,
    drifting: false,
    driftStart: 0,
    flags: [],
    pressed: new Set(),
    timeOverride: "day",
    weatherOverride: "clear",
    sfx: new TownSfx(),
    debugConfig: { enabled: false, colliders: false, routes: false, anchors: false },
  };
  let scene!: TownScene;
  const Scene = createTownScene(
    player,
    state,
    {
      position: vi.fn(),
      interact: vi.fn(),
      transition: vi.fn(),
      chapterTravel: vi.fn(),
      hint: vi.fn(),
      progress: vi.fn(),
      error: (message) => {
        throw new Error(message);
      },
    },
    (value) => {
      scene = value;
    },
  );
  class LocalCottageTown extends Scene {
    override preload() {
      const json = this.load.json.bind(this.load);
      vi.spyOn(this.load, "json").mockImplementation((key, url) =>
        json(key, JSON.parse(readFileSync(assetPath(String(url)), "utf8"))),
      );
      super.preload();
    }
  }
  const game = new Phaser.Game({
    type: Phaser.HEADLESS,
    width: 1024,
    height: 768,
    banner: false,
    scene: LocalCottageTown,
    audio: { noAudio: true },
    loader: { imageLoadType: "HTMLImageElement" },
  });
  try {
    await vi.waitFor(() => expect(scene?.townHub).toBeTruthy(), { timeout: 5000 });
    game.loop.sleep();

    const cottagePos = { map_key: "market_cottage", tile_x: 9, tile_y: 6, direction: "up" };
    await scene.prepareMapAssets(cottagePos);
    scene.changeMap(cottagePos);

    // North wall gallery strip y=2 must be blocked, y=3 remains walkable, and exit arrow sits beneath player.
    expect(scene.blocked(9, 2)).toBe(true);
    expect(scene.blocked(9, 3)).toBe(false);
    expect(scene.portalMarkers).toHaveLength(1);
    expect(scene.portalMarkers[0]!.image.depth).toBe(1);
    expect(scene.portalMarkers[0]!.image.depth).toBeLessThan(scene.player.depth);

    // Indoor walk animation uses symmetric 4-frame stride cycle on the packed character atlas.
    const upAnim = scene.anims.get("chara_0-3");
    expect(upAnim?.frames.map((f) => f.frame.name)).toEqual([
      "chara_0#9",
      "chara_0#10",
      "chara_0#11",
      "chara_0#10",
    ]);

    // Continuous multi-tile walk must NOT snap back to standing frame between tiles.
    // Advance Date.now alongside game.headlessStep so Phaser's TweenManager and AnimationState both step deterministically.
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const stepLoop = (deltaMs: number) => {
      now += deltaMs;
      game.headlessStep(now, deltaMs);
    };

    const setFrameSpy = vi.spyOn(scene.player, "setFrame");
    const observedFrames = new Set<string>();
    state.pressed.add("w");
    stepLoop(16);
    expect(scene.tileY).toBe(5);
    expect(scene.player.anims.isPlaying).toBe(true);
    expect(scene.player.anims.timeScale).toBe(1.25);
    expect(setFrameSpy).not.toHaveBeenCalled();

    // Advance across two full 96ms sprint tiles (y=6 -> 5 -> 4 -> 3) and verify stride frames progress smoothly.
    for (let i = 0; i < 16; i += 1) {
      stepLoop(16);
      observedFrames.add(String(scene.player.frame.name));
    }
    expect(scene.tileY).toBe(3);
    expect(scene.player.anims.isPlaying).toBe(true);
    expect(setFrameSpy).not.toHaveBeenCalled();
    expect([...observedFrames].sort()).toEqual(["chara_0#10", "chara_0#11", "chara_0#9"]);

    // Let y=3 step finish and keep holding "w" against blocked north wall y=2:
    // animation must stop cleanly, reset timeScale, and settle onto standing frame chara_0#10.
    for (let i = 0; i < 10; i += 1) {
      stepLoop(16);
    }
    expect(scene.tileY).toBe(3);
    expect(scene.player.anims.isPlaying).toBe(false);
    expect(scene.player.anims.timeScale).toBe(1);
    expect(setFrameSpy).toHaveBeenLastCalledWith("chara_0#10");

    // Walk south once then pause: animation must stop and reset timeScale + standing frame.
    state.pressed.clear();
    state.pressed.add("s");
    stepLoop(16);
    expect(scene.tileY).toBe(4);
    expect(scene.player.anims.isPlaying).toBe(true);
    setFrameSpy.mockClear();

    state.paused = true;
    stepLoop(16);
    expect(scene.player.anims.isPlaying).toBe(false);
    expect(scene.player.anims.timeScale).toBe(1);
    expect(setFrameSpy).toHaveBeenLastCalledWith("chara_0#1");
  } finally {
    game.destroy(true);
    game.headlessStep(0, 0);
  }
}, 20_000);
