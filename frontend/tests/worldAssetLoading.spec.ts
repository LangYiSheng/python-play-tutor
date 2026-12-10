import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMapPreviewCache, paintMapPreview } from "../../shared/world/mapRender";
import {
  ensureIndoorSprites,
  preloadWorld,
  textureKey,
} from "../src/game/world/assets";
import { CottageDecorController } from "../src/game/world/cottageDecor";
import {
  PlayerVisualsController,
  ensureCharacterWalkAnims,
} from "../src/game/world/playerVisuals";
import type { WorldSceneSurface, WorldState } from "../src/game/world/types";

vi.mock("phaser", () => ({
  default: {
    BlendModes: { ADD: 1 },
    Math: {
      Easing: {
        Quadratic: { Out: () => 0 },
        Cubic: { Out: () => 0 },
        Sine: { InOut: () => 0 },
      },
    },
  },
}));

function createFakeLoaderScene(initialMapKey = "town_hub") {
  const existingTextures = new Set<string>();
  const jsonCache = new Map<string, unknown>();
  const listeners = new Map<string, Map<(...args: unknown[]) => void, (...args: unknown[]) => void>>();
  const queuedImages: Array<{ key: string; url: string }> = [];
  const queuedSheets: Array<{ key: string; url: string }> = [];
  const queuedJsons: Array<{ key: string; url: string }> = [];
  let loading = false;

  const on = (event: string, fn: (...args: unknown[]) => void) => {
    let map = listeners.get(event);
    if (!map) {
      map = new Map();
      listeners.set(event, map);
    }
    map.set(fn, fn);
  };
  const off = (event: string, fn: (...args: unknown[]) => void) => {
    listeners.get(event)?.delete(fn);
  };
  const once = (event: string, fn: (...args: unknown[]) => void) => {
    let map = listeners.get(event);
    if (!map) {
      map = new Map();
      listeners.set(event, map);
    }
    const wrapper = (...args: unknown[]) => {
      off(event, fn);
      fn(...args);
    };
    map.set(fn, wrapper);
  };
  const emit = (event: string, ...args: unknown[]) => {
    for (const handler of [...(listeners.get(event)?.values() ?? [])]) {
      handler(...args);
    }
  };

  const scene = {
    mapKey: initialMapKey,
    direction: "DOWN",
    transitioning: false,
    raining: false,
    atmosphere: { phase: "day" as const },
    renderMaps: new Map(),
    queuedTextures: new Set<string>(),
    atlasManifest: null,
    townMeta: null,
    marketMeta: null,
    textures: {
      exists: vi.fn((key: string) => existingTextures.has(key)),
      get: vi.fn(),
      createCanvas: vi.fn(),
    },
    anims: {
      exists: vi.fn(() => false),
      create: vi.fn(),
    },
    cache: {
      json: {
        exists: vi.fn((key: string) => jsonCache.has(key)),
        get: vi.fn((key: string) => jsonCache.get(key)),
      },
    },
    load: {
      image: vi.fn((key: string, url: string) => {
        queuedImages.push({ key, url });
      }),
      spritesheet: vi.fn((keyOrConfig: string | { key: string; url: string }, url?: string) => {
        if (typeof keyOrConfig === "string") {
          queuedSheets.push({ key: keyOrConfig, url: url ?? "" });
        } else {
          queuedSheets.push({ key: keyOrConfig.key, url: keyOrConfig.url });
        }
      }),
      json: vi.fn((key: string, url: string) => {
        queuedJsons.push({ key, url });
      }),
      isLoading: vi.fn(() => loading),
      start: vi.fn(() => {
        loading = true;
      }),
      on: vi.fn(on),
      once: vi.fn(once),
      off: vi.fn(off),
    },
  } as unknown as WorldSceneSurface;

  return {
    scene,
    existingTextures,
    jsonCache,
    queuedImages,
    queuedSheets,
    queuedJsons,
    setLoading(next: boolean) {
      loading = next;
    },
    emit,
    listenerCount(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}

function makeBaseState(overrides: Partial<WorldState> = {}): WorldState {
  return {
    npcs: [
      {
        key: "professor",
        name: "教授",
        map_key: "library",
        tile_x: 8,
        tile_y: 5,
        portrait: "",
        direction: "down",
        sprite: {
          id: "builtin:sprite:chara_24",
          url: "/assets/pixel/sprites/super-retro-world/characters/chara_24.png",
          frame_width: 16,
          frame_height: 20,
        },
      },
      {
        key: "mayor",
        name: "镇长",
        map_key: "mayor_hall",
        tile_x: 8,
        tile_y: 5,
        portrait: "",
        direction: "down",
        sprite: {
          id: "builtin:sprite:chara_2",
          url: "/assets/pixel/sprites/super-retro-world/characters/chara_2.png",
          frame_width: 16,
          frame_height: 20,
        },
      },
    ],
    flags: [],
    paused: false,
    destroyed: false,
    reducedMotion: true,
    autoRun: true,
    drifting: false,
    driftStart: 0,
    pressed: new Set(),
    timeOverride: "auto",
    weatherOverride: "auto",
    debugConfig: { enabled: false, colliders: false, routes: false, anchors: false },
    sfx: {} as WorldState["sfx"],
    ...overrides,
  };
}

afterEach(() => {
  clearMapPreviewCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("world asset lazy-loading, deduplication, and concurrency bounds", () => {
  it("keeps initial town_hub preload scoped to current map without market, cottage, indoor maps, or indoor NPC bursts", () => {
    const { scene, queuedImages, queuedSheets, queuedJsons, emit } = createFakeLoaderScene("town_hub");
    const errors: string[] = [];
    const state = makeBaseState({
      appearance: {
        outfit_id: "outfit_stargazer",
        outfit_sprite_key: "chara_14",
        dye_id: "original",
        title_id: null,
        pet_id: "pet_fox",
        pet_sprite_key: "fox1",
        pet_name: "赤尾",
        photo_wall_visible: true,
      },
    });

    preloadWorld(scene, state, {
      position: vi.fn(),
      interact: vi.fn(),
      transition: vi.fn(),
      chapterTravel: vi.fn(),
      hint: vi.fn(),
      progress: vi.fn(),
      error: (msg) => errors.push(msg),
    });

    // Equipped outfit + default chara_0 loaded, but not all 32 outfits.
    const sheetKeys = queuedSheets.map((item) => item.key);
    expect(sheetKeys).toContain("chara_0");
    expect(sheetKeys).toContain("chara_14");
    expect(sheetKeys).not.toContain("chara_20");
    expect(sheetKeys).not.toContain("chara_22");
    expect(sheetKeys).not.toContain("chara_31");

    // Indoor NPC sprites (library/mayor_hall) must NOT be queued during outdoor town_hub preload.
    expect(sheetKeys.some((key) => key.startsWith("world-image:"))).toBe(false);

    // Market props, cottage assets, market_hub_meta, and indoor room JSONs stay lazy.
    const jsonKeys = queuedJsons.map((item) => item.key);
    expect(jsonKeys).toEqual(["srw-atlas-manifest", "town-hub-meta", "world-map-town_hub"]);
    expect(queuedImages.some((item) => item.url.includes("/props/market/"))).toBe(false);
    expect(queuedImages.some((item) => item.url.includes("farming_source.png"))).toBe(false);

    // A loaderror clears queuedTextures so subsequent visits can retry cleanly.
    const failedUrl = "/assets/pixel/props/super-retro-world/town/well_full.png";
    scene.queuedTextures.add(failedUrl);
    emit("loaderror", { key: textureKey(failedUrl) });
    expect(scene.queuedTextures.has(failedUrl)).toBe(false);
    expect(errors).toEqual([`素材未能加载：${textureKey(failedUrl)}`]);
  });

  it("loads only placed cottage furniture plus static wall frames when entering market_cottage", async () => {
    const { scene, existingTextures, jsonCache, queuedImages, queuedJsons, setLoading, emit } =
      createFakeLoaderScene("market_hub");
    const state = makeBaseState({
      cottageDecor: {
        layout: {
          version: 1,
          preset_key: null,
          items: [{ item_id: "furn_side_table", x: 4, y: 6 }],
        },
        placements: {},
        code_frames: [],
        trophies: [],
      },
    });

    const rawCottage = {
      width: 2,
      height: 2,
      tilewidth: 16,
      tileheight: 16,
      tilesets: [
        {
          firstgid: 1,
          name: "cottage",
          image: "../pixel/tilesets/super-retro-world/town_tiles.png",
          tilewidth: 16,
          tileheight: 16,
          columns: 2,
          tilecount: 4,
        },
      ],
      layers: [
        { name: "ground", type: "tilelayer", width: 2, height: 2, data: [1, 1, 1, 1] },
        { name: "collision", type: "tilelayer", width: 2, height: 2, data: [0, 0, 0, 0] },
      ],
    };

    (scene.load.start as ReturnType<typeof vi.fn>).mockImplementation(() => {
      setLoading(true);
      queueMicrotask(() => {
        for (const j of queuedJsons) {
          if (j.key === "world-map-market_cottage") {
            jsonCache.set(j.key, rawCottage);
          }
        }
        for (const img of queuedImages) {
          existingTextures.add(img.key);
        }
        existingTextures.add("chara_0");
        setLoading(false);
        emit("complete");
      });
    });

    await ensureIndoorSprites(scene, state, "market_cottage");

    expect(queuedJsons.map((item) => item.key)).toEqual(["world-map-market_cottage"]);
    const loadedUrls = queuedImages.map((item) => item.url);
    expect(loadedUrls.some((u) => u.includes("table_wood.png"))).toBe(true);
    expect(loadedUrls.some((u) => u.includes("code_frame_empty.png"))).toBe(true);
    // Unused catalog items (like potted plants & book variants) are NOT preloaded eagerly.
    expect(loadedUrls.some((u) => u.includes("potted_plant_05.png"))).toBe(false);
    expect(loadedUrls.some((u) => u.includes("book_07.png"))).toBe(false);
  });

  it("lazy-loads newly equipped outfit and pet textures in PlayerVisualsController and cleans up on destroy", () => {
    const { scene, existingTextures, queuedSheets, setLoading, emit, listenerCount } =
      createFakeLoaderScene("town_hub");
    existingTextures.add("chara_0");

    const player = {
      x: 80,
      y: 80,
      depth: 10,
      scene: {},
      texture: { key: "chara_0" },
      anims: { isPlaying: false },
      setTexture: vi.fn((key: string) => {
        player.texture.key = key;
        return player;
      }),
      setFrame: vi.fn().mockReturnThis(),
      play: vi.fn(),
    };
    const createdSprites: string[] = [];
    Object.assign(scene, {
      player,
      game: { canvas: {} },
      add: {
        ellipse: vi.fn(() => ({
          setDepth: vi.fn().mockReturnThis(),
          setAlpha: vi.fn().mockReturnThis(),
          setPosition: vi.fn().mockReturnThis(),
          destroy: vi.fn(),
          scene: {},
          depth: 0,
        })),
        sprite: vi.fn((_x: number, _y: number, key: string) => {
          createdSprites.push(key);
          return {
            scene: {},
            depth: 0,
            setOrigin: vi.fn().mockReturnThis(),
            setDepth: vi.fn().mockReturnThis(),
            setAlpha: vi.fn().mockReturnThis(),
            setPosition: vi.fn().mockReturnThis(),
            setFrame: vi.fn().mockReturnThis(),
            setInteractive: vi.fn().mockReturnThis(),
            on: vi.fn().mockReturnThis(),
            destroy: vi.fn(),
            anims: { stop: vi.fn(), isPlaying: false },
          };
        }),
      },
      time: { delayedCall: vi.fn(() => ({ remove: vi.fn() })) },
    });

    const state = makeBaseState({
      appearance: {
        outfit_id: "outfit_stargazer",
        outfit_sprite_key: "chara_14",
        dye_id: "original",
        title_id: null,
        pet_id: "pet_fox",
        pet_sprite_key: "fox1",
        pet_name: "赤尾",
        photo_wall_visible: true,
      },
    });

    const controller = new PlayerVisualsController(scene, state, false);
    controller.applyAppearance(state.appearance, true);

    expect(queuedSheets.map((s) => s.key)).toEqual(["chara_14", "fox1"]);
    expect(player.texture.key).toBe("chara_0");
    expect(createdSprites).toEqual([]);
    expect(listenerCount("complete")).toBe(1);

    // Complete load: outfit and pet swap in automatically.
    existingTextures.add("chara_14");
    existingTextures.add("fox1");
    setLoading(false);
    emit("complete");

    expect(player.setTexture).toHaveBeenCalledWith("chara_14", 1);
    expect(createdSprites).toEqual(["fox1"]);
    expect(listenerCount("complete")).toBe(0);

    // Switching again before completion and destroying must clean up the pending listener.
    state.appearance = {
      ...state.appearance!,
      outfit_id: "outfit_grand_scholar",
      outfit_sprite_key: "chara_20",
    };
    controller.applyAppearance(state.appearance);
    expect(listenerCount("complete")).toBe(1);
    controller.destroy();
    expect(listenerCount("complete")).toBe(0);
  });

  it("bounds concurrent image downloads in paintMapPreview to at most 6 in flight", async () => {
    const props = Array.from({ length: 18 }, (_, idx) => ({
      name: `prop_${idx}`,
      x: idx * 16,
      y: 16,
      width: 16,
      height: 16,
      properties: [{ name: "texture", value: `/assets/pixel/props/mock_${idx}.png` }],
    }));
    const rawMap = {
      width: 2,
      height: 2,
      tilewidth: 16,
      tileheight: 16,
      tilesets: [
        {
          firstgid: 1,
          name: "tiles",
          image: "../pixel/tiles.png",
          tilewidth: 16,
          tileheight: 16,
          columns: 2,
          tilecount: 4,
        },
      ],
      layers: [
        { name: "ground", type: "tilelayer", width: 2, height: 2, data: [1, 1, 1, 1] },
        { name: "collision", type: "tilelayer", width: 2, height: 2, data: [0, 0, 0, 0] },
        { name: "objects", type: "objectgroup", objects: props },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(rawMap), { status: 200 })),
    );

    let inFlight = 0;
    let maxInFlight = 0;
    let totalLoads = 0;
    class BoundedFakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        totalLoads += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        setTimeout(() => {
          inFlight -= 1;
          this.onload?.();
        }, 5);
      }
    }
    vi.stubGlobal("Image", BoundedFakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      imageSmoothingEnabled: false,
      fillStyle: "",
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D);

    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    await paintMapPreview(canvas, "library");

    expect(totalLoads).toBe(19);
    expect(maxInFlight).toBeLessThanOrEqual(6);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
  });

  it("creates symmetric 4-frame indoor walk animations and stops retrying failed cottage textures", () => {
    const { scene, existingTextures, queuedImages, setLoading, emit } =
      createFakeLoaderScene("market_cottage");
    existingTextures.add("chara_0");

    const createdAnims: Array<{ key: string; frames: Array<{ frame: number }> }> = [];
    (scene.anims.create as ReturnType<typeof vi.fn>).mockImplementation(
      (cfg: { key: string; frames: Array<{ frame: number }> }) => {
        createdAnims.push(cfg);
      },
    );
    ensureCharacterWalkAnims(scene as unknown as Phaser.Scene, "chara_0");
    const indoorDown = createdAnims.find((a) => a.key === "chara_0-0");
    const indoorUp = createdAnims.find((a) => a.key === "chara_0-3");
    expect(indoorDown?.frames.map((f) => f.frame)).toEqual([0, 1, 2, 1]);
    expect(indoorUp?.frames.map((f) => f.frame)).toEqual([9, 10, 11, 10]);

    const addedImages: string[] = [];
    Object.assign(scene, {
      width: 18,
      height: 14,
      collision: new Array(18 * 14).fill(0),
      game: { canvas: {} },
      add: {
        image: vi.fn((_x: number, _y: number, key: string) => {
          addedImages.push(key);
          const img = {
            scene: {},
            setOrigin: vi.fn().mockReturnThis(),
            setDepth: vi.fn().mockReturnThis(),
            setDisplaySize: vi.fn().mockReturnThis(),
            setInteractive: vi.fn().mockReturnThis(),
            on: vi.fn().mockReturnThis(),
            destroy: vi.fn(() => {
              (img as { scene: unknown }).scene = null;
            }),
          };
          return img;
        }),
      },
      tweens: { killTweensOf: vi.fn() },
    });

    // Wall frame assets are already loaded; only the furniture assets below are missing.
    existingTextures.add(textureKey("/assets/pixel/props/market/code_frame_empty.png"));
    existingTextures.add(textureKey("/assets/pixel/props/market/code_frame_filled.png"));

    const state = makeBaseState();
    const controller = new CottageDecorController(scene, state, scene.collision.slice());
    scene.cottageDecor = controller;

    const decorV1 = {
      layout: {
        version: 1,
        preset_key: null,
        items: [
          { item_id: "furn_side_table", x: 4, y: 6 },
          { item_id: "furn_plant_pine_l", x: 2, y: 7 },
        ],
      },
      placements: {},
      code_frames: [],
      trophies: [],
    };
    controller.render(decorV1);
    expect(scene.load.start).toHaveBeenCalledTimes(1);
    expect(queuedImages.length).toBe(2);

    // Simulate both furniture textures failing to load: must NOT re-queue or re-render in a loop.
    setLoading(false);
    emit("complete");
    expect(scene.load.start).toHaveBeenCalledTimes(1);
    expect(scene.queuedTextures.size).toBe(0);

    // A brand-new decor payload allows retrying once; if one succeeds and one fails,
    // the succeeded asset renders once and the failed asset is not re-queued.
    const decorV2 = {
      ...decorV1,
      layout: { ...decorV1.layout, version: 2 },
    };
    controller.render(decorV2);
    expect(scene.load.start).toHaveBeenCalledTimes(2);
    existingTextures.add(textureKey("/assets/pixel/props/super-retro-world/town/table_wood.png"));
    setLoading(false);
    emit("complete");
    expect(scene.load.start).toHaveBeenCalledTimes(2);
    expect(
      addedImages.includes(textureKey("/assets/pixel/props/super-retro-world/town/table_wood.png")),
    ).toBe(true);

    controller.destroy();
  });
});
