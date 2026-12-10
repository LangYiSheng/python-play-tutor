import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearChapterPreviewCache,
  renderChapterMapPreview,
  type AtlasManifestLike,
  type ChapterTownMeta,
  type GeneratedTiledMap,
} from "../../shared/world/chapterMap";
import { clearMapPreviewCache, paintMapPreview } from "../../shared/world/mapRender";
import {
  ALL_WORLD_ATLAS_IDS,
  WORLD_ATLASES,
  atlasSheetFrameName,
  clearSharedWorldImageCache,
} from "../../shared/world/worldAtlas";
import {
  ensureIndoorSprites,
  preloadWorld,
  scheduleWorldIdlePrewarm,
  textureKey,
} from "../src/game/world/assets";
import { WORLD_ATLAS_KEYS } from "../src/game/world/atlasRuntime";
import { CottageDecorController } from "../src/game/world/cottageDecor";
import {
  PlayerVisualsController,
  ensureCharacterWalkAnims,
} from "../src/game/world/playerVisuals";
import type { WorldSceneSurface, WorldState } from "../src/game/world/types";
import realAtlasManifest from "../public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import realTownMap from "../public/assets/maps/town_hub.json";
import realTownMeta from "../public/assets/maps/town_hub_meta.json";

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
  const sceneEventListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const queuedImages: Array<{ key: string; url: string }> = [];
  const queuedSheets: Array<{ key: string; url: string; hasAuth?: boolean }> = [];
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
    events: {
      once: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        let set = sceneEventListeners.get(event);
        if (!set) {
          set = new Set();
          sceneEventListeners.set(event, set);
        }
        set.add(fn);
      }),
      off: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
        sceneEventListeners.get(event)?.delete(fn);
      }),
    },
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
      spritesheet: vi.fn(
        (
          keyOrConfig: string | { key: string; url: string; xhrSettings?: { headers?: Record<string, string> } },
          url?: string,
        ) => {
          if (typeof keyOrConfig === "string") {
            queuedSheets.push({ key: keyOrConfig, url: url ?? "" });
          } else {
            queuedSheets.push({
              key: keyOrConfig.key,
              url: keyOrConfig.url,
              hasAuth: Boolean(keyOrConfig.xhrSettings?.headers?.Authorization),
            });
          }
        },
      ),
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
        portrait: "/assets/pixel/portraits/galgame/professor.webp",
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
        portrait: "/api/teaching-roles/mayor/image/portrait?v=2",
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
  clearChapterPreviewCache();
  clearSharedWorldImageCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("world asset atlas packing, L0/L1 tiered loading, deduplication, and concurrency bounds", () => {
  it("loads town_hub L0 in exactly 8 packed requests with zero loose sprite/prop PNG bursts", () => {
    const { scene, jsonCache, queuedImages, queuedSheets, queuedJsons, emit } =
      createFakeLoaderScene("town_hub");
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

    // Simulate town_tiles.json & town_hub_meta.json completing during preload:
    // must NOT queue any individual building/prop/character/animal PNGs!
    jsonCache.set("srw-atlas-manifest", realAtlasManifest);
    jsonCache.set("town-hub-meta", realTownMeta);
    emit("filecomplete-json-srw-atlas-manifest");
    emit("filecomplete-json-town-hub-meta");

    const imageKeys = queuedImages.map((item) => item.key);
    const jsonKeys = queuedJsons.map((item) => item.key);

    // Exactly 5 images (3 packed atlases + town_tiles + water_anim) + 3 JSONs = 8 files total!
    expect(imageKeys).toEqual([
      WORLD_ATLAS_KEYS.world_props,
      WORLD_ATLAS_KEYS.world_characters,
      WORLD_ATLAS_KEYS.world_creatures,
      "srw_town",
      "srw_water_anim",
    ]);
    expect(jsonKeys).toEqual(["srw-atlas-manifest", "town-hub-meta", "world-map-town_hub"]);
    expect(queuedSheets).toEqual([]);
    expect(queuedImages.length + queuedSheets.length + queuedJsons.length).toBe(8);

    // No loose prop/building/market/farming_source requests during L0 town_hub preload.
    expect(queuedImages.some((item) => item.url.includes("/props/"))).toBe(false);
    expect(queuedImages.some((item) => item.url.includes("/buildings/"))).toBe(false);
    expect(queuedImages.some((item) => item.url.includes("farming_source.png"))).toBe(false);

    // A loaderror clears the atlas queue token so subsequent retries succeed.
    emit("loaderror", { key: WORLD_ATLAS_KEYS.world_props });
    expect(scene.queuedTextures.has("atlas:world_props")).toBe(false);
    expect(errors).toEqual([`素材未能加载：${WORLD_ATLAS_KEYS.world_props}`]);
  });

  it("serves packed cottage furniture and wall frames from world_props with zero loose PNG requests", async () => {
    const { scene, existingTextures, jsonCache, queuedImages, queuedJsons, setLoading, emit } =
      createFakeLoaderScene("market_hub");
    // Core atlases already loaded from L0
    for (const id of ALL_WORLD_ATLAS_IDS) {
      existingTextures.add(WORLD_ATLAS_KEYS[id]);
    }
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
        setLoading(false);
        emit("complete");
      });
    });

    await ensureIndoorSprites(scene, state, "market_cottage");

    expect(queuedJsons.map((item) => item.key)).toEqual(["world-map-market_cottage"]);
    // Only unpacked tileset town_tiles.png is fetched; all cottage props/wall frames come from world_props atlas.
    expect(queuedImages.map((item) => item.url)).toEqual([
      expect.stringContaining("/assets/pixel/tilesets/super-retro-world/town_tiles.png"),
    ]);
  });

  it("queues custom /api/ uploaded NPC sprites independently while serving builtin NPCs from atlas", async () => {
    const { scene, existingTextures, jsonCache, queuedSheets, setLoading, emit } =
      createFakeLoaderScene("town_hub");
    for (const id of ALL_WORLD_ATLAS_IDS) {
      existingTextures.add(WORLD_ATLAS_KEYS[id]);
    }
    existingTextures.add(textureKey("/assets/pixel/tilesets/super-retro-world/town_tiles.png"));
    jsonCache.set("world-map-mayor_hall", {
      width: 2,
      height: 2,
      tilewidth: 16,
      tileheight: 16,
      tilesets: [
        {
          firstgid: 1,
          name: "tiles",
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
    });
    const customUrl = "/api/teaching-roles/mayor/image/sprite?v=3";
    const state = makeBaseState({
      npcs: [
        {
          key: "mayor",
          name: "镇长",
          map_key: "mayor_hall",
          tile_x: 8,
          tile_y: 5,
          portrait: "",
          direction: "down",
          sprite: {
            id: "custom",
            url: customUrl,
            frame_width: 16,
            frame_height: 20,
          },
        },
      ],
    });

    (scene.load.start as ReturnType<typeof vi.fn>).mockImplementation(() => {
      setLoading(true);
      queueMicrotask(() => {
        for (const s of queuedSheets) existingTextures.add(s.key);
        setLoading(false);
        emit("complete");
      });
    });

    await ensureIndoorSprites(scene, state, "mayor_hall");
    expect(queuedSheets).toEqual([
      {
        key: textureKey(customUrl),
        url: customUrl,
        hasAuth: true,
      },
    ]);
  });

  it("lazy-loads backing atlases in PlayerVisualsController when absent and swaps in with atlas frame names", () => {
    const { scene, existingTextures, queuedImages, queuedSheets, setLoading, emit, listenerCount } =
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
    const createdSprites: Array<{ key: string; frame?: string | number }> = [];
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
        sprite: vi.fn((_x: number, _y: number, key: string, frame?: string | number) => {
          createdSprites.push({ key, frame });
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

    expect(queuedSheets).toEqual([]);
    expect(queuedImages.map((img) => img.key)).toEqual([
      WORLD_ATLAS_KEYS.world_characters,
      WORLD_ATLAS_KEYS.world_creatures,
    ]);
    expect(player.texture.key).toBe("chara_0");
    expect(createdSprites).toEqual([]);
    expect(listenerCount("complete")).toBe(1);

    // Complete atlas load: outfit and pet resolve straight from packed atlases.
    existingTextures.add(WORLD_ATLAS_KEYS.world_characters);
    existingTextures.add(WORLD_ATLAS_KEYS.world_creatures);
    setLoading(false);
    emit("complete");

    expect(player.setTexture).toHaveBeenCalledWith(
      WORLD_ATLAS_KEYS.world_characters,
      atlasSheetFrameName("chara_14", 1),
    );
    expect(createdSprites).toEqual([
      {
        key: WORLD_ATLAS_KEYS.world_creatures,
        frame: atlasSheetFrameName("fox1", 1),
      },
    ]);
    expect(listenerCount("complete")).toBe(0);

    // Switching outfits once world_characters is loaded requires ZERO new loads.
    const prevImages = queuedImages.length;
    state.appearance = {
      ...state.appearance!,
      outfit_id: "outfit_grand_scholar",
      outfit_sprite_key: "chara_20",
    };
    controller.applyAppearance(state.appearance);
    expect(queuedImages.length).toBe(prevImages);
    expect(player.setFrame).toHaveBeenCalledWith(atlasSheetFrameName("chara_20", 1));
    controller.destroy();
    expect(listenerCount("complete")).toBe(0);
  });

  it("deduplicates 92 town_hub preview textures into 3 atlas/tileset requests and bounds unpacked concurrency to 6", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      ellipse: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      imageSmoothingEnabled: false,
      fillStyle: "",
      strokeStyle: "",
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
    } as unknown as CanvasRenderingContext2D);

    // 1. Real town_hub.json (92 logical texture refs) collapses to ONLY 2 backing PNG loads!
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(realTownMap), { status: 200 })),
    );
    const loadedSrcs: string[] = [];
    class InstantFakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      width = 640;
      height = 512;
      naturalWidth = 640;
      naturalHeight = 512;
      set src(value: string) {
        loadedSrcs.push(value);
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", InstantFakeImage);

    const townCanvas = document.createElement("canvas");
    townCanvas.width = 64;
    townCanvas.height = 64;
    await paintMapPreview(townCanvas, "town_hub");

    expect(loadedSrcs).toHaveLength(3);
    expect(loadedSrcs.some((u) => u.includes("town_tiles.png"))).toBe(true);
    expect(loadedSrcs.some((u) => u.includes(WORLD_ATLASES.atlases.world_props.url))).toBe(true);
    expect(loadedSrcs.some((u) => u.includes(WORLD_ATLASES.atlases.world_creatures.url))).toBe(true);

    // 2. Real renderChapterMapPreview collapses ~90+ logical props/houses/doors/anims to ONLY 4 PNGs!
    clearMapPreviewCache();
    clearChapterPreviewCache();
    clearSharedWorldImageCache();
    loadedSrcs.length = 0;

    await renderChapterMapPreview(townCanvas, {
      tiledMap: realTownMap as unknown as GeneratedTiledMap,
      townMeta: realTownMeta as unknown as ChapterTownMeta,
      manifest: realAtlasManifest as unknown as AtlasManifestLike,
      bounds: { x: -4, y: -4, width: 64, height: 52 },
    });
    expect(loadedSrcs).toHaveLength(4);
    expect(loadedSrcs.some((u) => u.includes("town_tiles.png"))).toBe(true);
    expect(loadedSrcs.some((u) => u.includes("water_anim.png"))).toBe(true);
    expect(loadedSrcs.some((u) => u.includes(WORLD_ATLASES.atlases.world_props.url))).toBe(true);
    expect(loadedSrcs.some((u) => u.includes(WORLD_ATLASES.atlases.world_creatures.url))).toBe(true);

    // 3. Unpacked synthetic URLs are strictly bounded to <= 6 concurrent downloads.
    clearMapPreviewCache();
    clearSharedWorldImageCache();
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

    await paintMapPreview(townCanvas, "library");

    expect(totalLoads).toBe(19);
    expect(maxInFlight).toBeLessThanOrEqual(6);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
  });

  it("creates symmetric 4-frame indoor walk animations and deduplicates missing cottage props onto 1 atlas retry", () => {
    const { scene, existingTextures, queuedImages, setLoading, emit } =
      createFakeLoaderScene("market_cottage");
    existingTextures.add("chara_0");

    const createdAnims: Array<{ key: string; frames: Array<{ frame: number | string }> }> = [];
    (scene.anims.create as ReturnType<typeof vi.fn>).mockImplementation(
      (cfg: { key: string; frames: Array<{ frame: number | string }> }) => {
        createdAnims.push(cfg);
      },
    );
    ensureCharacterWalkAnims(scene as unknown as Phaser.Scene, "chara_0");
    const indoorDown = createdAnims.find((a) => a.key === "chara_0-0");
    const indoorUp = createdAnims.find((a) => a.key === "chara_0-3");
    expect(indoorDown?.frames.map((f) => f.frame)).toEqual([0, 1, 2, 1]);
    expect(indoorUp?.frames.map((f) => f.frame)).toEqual([9, 10, 11, 10]);

    const addedImages: Array<{ key: string; frame?: string }> = [];
    Object.assign(scene, {
      width: 18,
      height: 14,
      collision: new Array(18 * 14).fill(0),
      game: { canvas: {} },
      add: {
        image: vi.fn((_x: number, _y: number, key: string, frame?: string) => {
          addedImages.push({ key, frame });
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

    // Wall frame assets are already loaded; both missing furniture items map to ONE world_props atlas!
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
    expect(queuedImages.map((i) => i.key)).toEqual([WORLD_ATLAS_KEYS.world_props]);

    // Simulate atlas failing to load: must NOT re-queue or re-render in a loop.
    setLoading(false);
    emit("complete");
    expect(scene.load.start).toHaveBeenCalledTimes(1);
    expect(scene.queuedTextures.size).toBe(0);

    // A brand-new decor payload allows retrying once; once world_props loads, BOTH items render from it.
    const decorV2 = {
      ...decorV1,
      layout: { ...decorV1.layout, version: 2 },
    };
    controller.render(decorV2);
    expect(scene.load.start).toHaveBeenCalledTimes(2);
    existingTextures.add(WORLD_ATLAS_KEYS.world_props);
    setLoading(false);
    emit("complete");
    expect(scene.load.start).toHaveBeenCalledTimes(2);
    expect(
      addedImages.some(
        (img) =>
          img.key === WORLD_ATLAS_KEYS.world_props &&
          img.frame === "/assets/pixel/props/super-retro-world/town/table_wood.png",
      ),
    ).toBe(true);
    expect(
      addedImages.some(
        (img) =>
          img.key === WORLD_ATLAS_KEYS.world_props &&
          img.frame === "/assets/pixel/props/super-retro-world/potted_plants/potted_plant_01.png",
      ),
    ).toBe(true);

    controller.destroy();
  });

  it("prewarms farming_source, remaining map JSONs, and builtin WebP portraits during L1 idle time without touching /api/ portraits", () => {
    vi.useFakeTimers();
    const { scene, existingTextures, jsonCache, queuedImages, queuedJsons, setLoading, emit } =
      createFakeLoaderScene("town_hub");
    jsonCache.set("world-map-town_hub", realTownMap);
    jsonCache.set("town-hub-meta", realTownMeta);

    const prefetchedPortraits: string[] = [];
    class PortraitSpyImage {
      decoding = "";
      set src(url: string) {
        prefetchedPortraits.push(url);
      }
    }
    vi.stubGlobal("Image", PortraitSpyImage);
    // Force deterministic setTimeout fallback path in jsdom.
    vi.stubGlobal("requestIdleCallback", undefined);

    (scene.load.start as ReturnType<typeof vi.fn>).mockImplementation(() => {
      setLoading(true);
      for (const img of queuedImages) existingTextures.add(img.key);
      for (const j of queuedJsons) jsonCache.set(j.key, {});
      setLoading(false);
      emit("complete");
    });

    const controller = new AbortController();
    const state = makeBaseState({ lifetime: controller.signal });
    scheduleWorldIdlePrewarm(scene, state);

    // Run through all idle prewarm ticks.
    vi.advanceTimersByTime(5000);

    expect(queuedImages.some((img) => img.url.includes("farming_source.png"))).toBe(true);
    expect(queuedJsons.map((j) => j.key)).toContain("world-map-library");
    expect(queuedJsons.map((j) => j.key)).toContain("world-map-market_cottage");
    expect(queuedJsons.map((j) => j.key)).toContain("market-hub-meta");
    // Builtin WebP portrait is prefetched with version hash, while /api/ private portrait is strictly skipped.
    expect(prefetchedPortraits).toHaveLength(1);
    expect(prefetchedPortraits[0]).toContain("/assets/pixel/portraits/galgame/professor.webp?v=");
    expect(prefetchedPortraits.some((u) => u.startsWith("/api/"))).toBe(false);

    controller.abort();
    vi.useRealTimers();
  });
});
