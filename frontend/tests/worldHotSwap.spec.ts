import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

const gameMockState = vi.hoisted(() => ({
  calls: [] as string[],
  relocateWorld: vi.fn(),
  setStageContext: vi.fn(),
  setRuntime: vi.fn(),
  setPlayer: vi.fn(),
  currentMapPos: null as { map_key: string; tile_x: number; tile_y: number; direction: string } | null,
  lastCallbacks: null as {
    position: (player: { map_key: string; tile_x: number; tile_y: number; direction: string }) => unknown;
    chapterTravel: (
      options: { mode: "statue" | "map_teleport" | "next_chapter" | "prev_chapter"; chapterId?: number },
      source: { map_key: string; tile_x: number; tile_y: number; direction: string },
    ) => Promise<unknown>;
    transition: (
      portalId: string,
      source: { map_key: string; tile_x: number; tile_y: number; direction: string },
    ) => Promise<unknown>;
    speech?: (
      bubble: {
        id: string;
        speaker?: string;
        text: string;
        kind: "villager" | "animal" | "prop" | "building";
        screenX: number;
        screenY: number;
        tailOffsetX: number;
      } | null,
    ) => void;
  } | null,
}));

vi.mock("phaser", () => ({
  default: { Scene: class {} },
}));

vi.mock("../src/game/adapters/world", () => ({
  createWorld: vi.fn((_root, _player, _npcs, _flags, callbacks) => {
    gameMockState.lastCallbacks = callbacks;
    return {
      setPaused: vi.fn(),
      setAutoRun: vi.fn(),
      setVolume: vi.fn(),
      mute: vi.fn(),
      direction: vi.fn(),
      setReducedMotion: vi.fn(),
      setEnvironmentOverrides: vi.fn(),
      setDebugConfig: vi.fn(),
      setRuntime: (...args: unknown[]) => {
        gameMockState.calls.push("setRuntime");
        gameMockState.setRuntime(...args);
      },
      setPlayer: (...args: unknown[]) => {
        gameMockState.calls.push("setPlayer");
        gameMockState.setPlayer(...args);
      },
      setNpcs: vi.fn(),
      setFlags: vi.fn(),
      setStageContext: (...args: unknown[]) => {
        gameMockState.calls.push("setStageContext");
        gameMockState.setStageContext(...args);
      },
      relocateWorld: (...args: unknown[]) => {
        gameMockState.calls.push("relocateWorld");
        gameMockState.relocateWorld(...args);
        return Promise.resolve();
      },
      guide: vi.fn(),
      interact: vi.fn(),
      getMapPosition: () => gameMockState.currentMapPos,
      dismissSpeech: vi.fn(),
      destroy: vi.fn(),
    };
  }),
}));

import WorldCanvas from "../src/features/WorldCanvas.vue";
import { api, ApiError } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import type { World } from "../src/shared/types";
import {
  computeReachableTownTiles,
  createColliderSpatialGrid,
  hitsTownPlayerCollider,
  stepSmoothPosition,
} from "../src/game/world/townHub";
import {
  clearChapterMapBundleCache,
  resolveActiveTownMap,
} from "../src/game/world/chapterMapRuntime";
import {
  buildChapterMapBundle,
  encodeBlockedBitset,
  type GeneratedTiledMap,
} from "../../shared/world/chapterMap";
import townHubMapRaw from "../public/assets/maps/town_hub.json";
import townHubMetaRaw from "../public/assets/maps/town_hub_meta.json";
import srwManifestRaw from "../public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import type { SrwAtlasManifest, TownMeta } from "../src/game/world/townMeta";
import { makeTaskChapter } from "./chapterTaskFixtures";

function makeWorld(chapterId: number, x: number, y: number, extraChapters: World["chapters"] = []): World {
  return {
    current_chapter_id: chapterId,
    default_role: null,
    player: { map_key: "town_hub", tile_x: x, tile_y: y, direction: "down", map_revision: 1 },
    npcs: [],
    flags: [],
    chapters: [
      { id: 1, title: "第一章", order_index: 1, available: true, map_mode: "fixed_hub", map_revision: 1 },
      ...extraChapters,
    ],
  };
}

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  setActivePinia(createPinia());
  gameMockState.calls.length = 0;
  gameMockState.relocateWorld.mockReset();
  gameMockState.setStageContext.mockReset();
  gameMockState.setRuntime.mockReset();
  gameMockState.setPlayer.mockReset();
  gameMockState.currentMapPos = { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "down" };

  const session = useSession();
  session.user = {
    id: 7,
    name: "教师体验学生",
    student_id: "0001",
    role: "student",
    dev_tools_enabled: true,
    town_preview: true,
  };
  session.classes = [{ id: 2, name: "演示班", teacher_id: 10 }];
  session.classroomId = 2;
  session.taskChapters = [
    makeTaskChapter({ id: 1, title: "第一章", order_index: 1, completed: false, tasks: [] }),
  ];
  session.tasksLoaded = true;
  session.world = makeWorld(1, 28, 38);
  api.setToken("preview-tok-1");
});

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("WorldCanvas hot-swap relocation", () => {
  it("syncs stageContext before relocateWorld on chapter hot-swap, short same-chapter warp", async () => {
    const session = useSession();
    const wrapper = mount(WorldCanvas, { props: { paused: false } });
    await flushPromises();
    gameMockState.calls.length = 0;
    gameMockState.setStageContext.mockClear();
    gameMockState.relocateWorld.mockClear();

    // Switch to the second open chapter using demo pass.
    session.taskChapters.push(makeTaskChapter({ id: 2, title: "第二章", order_index: 2, completed: false, tasks: [] }));
    const ch2World = makeWorld(2, 20, 30, [
      { id: 2, title: "第二章", order_index: 2, available: true, map_mode: "fixed_hub", map_revision: 1 },
    ]);
    ch2World.demo_pass = true;
    session.world = ch2World;
    await flushPromises();

    expect(gameMockState.relocateWorld).toHaveBeenCalledTimes(1);
    expect(gameMockState.relocateWorld).toHaveBeenCalledWith(ch2World);
    const stageArg = gameMockState.setStageContext.mock.calls.at(-1)![0] as {
      chapterId: number;
      orderIndex: number;
      title: string;
    };
    expect(stageArg.chapterId).toBe(2);
    expect(stageArg.orderIndex).toBe(2);
    expect(stageArg.title).toBe("第二章");
    const lastStageIdx = gameMockState.calls.lastIndexOf("setStageContext");
    const relocateIdx = gameMockState.calls.lastIndexOf("relocateWorld");
    expect(lastStageIdx).toBeGreaterThanOrEqual(0);
    expect(lastStageIdx).toBeLessThan(relocateIdx);

    // 2) Same-chapter short warp (Manhattan distance = 1, <= 2) STILL triggers relocateWorld
    gameMockState.relocateWorld.mockClear();
    gameMockState.currentMapPos = { map_key: "town_hub", tile_x: 20, tile_y: 30, direction: "down" };
    session.world = makeWorld(2, 21, 30, [
      { id: 2, title: "第二章", order_index: 2, available: true, map_mode: "fixed_hub", map_revision: 1 },
    ]);
    await flushPromises();
    expect(gameMockState.relocateWorld).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it("does not trigger duplicate relocateWorld on east-gate, south-gate, or building portal transitions", async () => {
    const session = useSession();
    const ch2Meta = { id: 2, title: "第二章", order_index: 2, available: true, map_mode: "fixed_hub" as const, map_revision: 1 };
    session.world = {
      ...makeWorld(1, 28, 38, [ch2Meta]),

    };

    const postSpy = vi.spyOn(api, "post").mockImplementation(async (path, body) => {
      if (path === "/world/chapter-travel") {
        const mode = (body as { mode?: string }).mode;
        if (mode === "next_chapter") {
          const dest = {
            ...makeWorld(2, 12, 20, [ch2Meta]),

          };
          return { player: dest.player, current_chapter_id: 2, world: dest };
        }
        const dest = {
          ...makeWorld(1, 50, 27, [ch2Meta]),

        };
        return { player: dest.player, current_chapter_id: 1, world: dest };
      }
      if (path === "/world/transition") {
        const dest: World = {
          ...makeWorld(1, 10, 12, [ch2Meta]),

          player: { map_key: "library", tile_x: 10, tile_y: 12, direction: "up", map_revision: 1 },
        };
        return { player: dest.player, world: dest, relocated: false };
      }
      return {};
    });
    vi.spyOn(api, "request").mockResolvedValue({
      map_key: "town_hub",
      tile_x: 28,
      tile_y: 38,
      direction: "down",
      map_revision: 1,
      relocated: false,


    });

    const wrapper = mount(WorldCanvas, { props: { paused: false } });
    await flushPromises();
    gameMockState.relocateWorld.mockClear();

    const cbs = gameMockState.lastCallbacks!;
    // 1) East gate -> chapter 2: travel flow owns map build, watcher MUST skip duplicate relocateWorld
    await cbs.chapterTravel({ mode: "next_chapter" }, { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "right" });
    await flushPromises();
    expect(session.world?.current_chapter_id).toBe(2);
    expect(gameMockState.relocateWorld).not.toHaveBeenCalled();

    // 2) South gate -> chapter 1: travel flow owns map build, watcher MUST skip duplicate relocateWorld
    await cbs.chapterTravel({ mode: "prev_chapter" }, { map_key: "town_hub", tile_x: 12, tile_y: 20, direction: "left" });
    await flushPromises();
    expect(session.world?.current_chapter_id).toBe(1);
    expect(gameMockState.relocateWorld).not.toHaveBeenCalled();

    // 3) Building entrance transition -> library: transition flow owns map build, watcher MUST skip duplicate relocateWorld
    await cbs.transition("library_door", { map_key: "town_hub", tile_x: 50, tile_y: 27, direction: "up" });
    await flushPromises();
    expect(session.world?.player.map_key).toBe("library");
    expect(gameMockState.relocateWorld).not.toHaveBeenCalled();
    expect(postSpy).toHaveBeenCalledTimes(3);

    wrapper.unmount();
  });

  it("aligns fixed chapter 1 smooth movement from (32,23) southward with backend collision so (32,26) is never entered", () => {
    const meta = townHubMetaRaw as unknown as TownMeta;
    const collisionLayer = (
      townHubMapRaw as { layers: { name: string; data: number[] }[] }
    ).layers.find((layer) => layer.name === "collision")!.data;
    const grid = createColliderSpatialGrid(meta.colliders, meta.width * 16, meta.height * 16);
    const reachable = computeReachableTownTiles(
      meta.width,
      meta.height,
      meta.spawn.tileX,
      meta.spawn.tileY,
      meta.navGrid,
    );

    // (32,26) is occupied by bench_plaza_east in town_hub collision layer
    expect(collisionLayer[26 * meta.width + 32]).toBe(1);
    expect(reachable[26 * meta.width + 32]).toBe(0);
    expect(collisionLayer[25 * meta.width + 32]).toBe(0);
    expect(reachable[25 * meta.width + 32]).toBe(1);

    // Walk straight south from crystal pillar landing (32, 23) for 60 frames
    let px = 32 * 16 + 8;
    let py = 23 * 16 + 12;
    let maxTileY = 23;
    for (let i = 0; i < 60; i += 1) {
      const step = stepSmoothPosition(
        px,
        py,
        0,
        2.0,
        meta.width,
        meta.height,
        (x, y) => hitsTownPlayerCollider(x, y, grid, meta.width, meta.height, reachable),
      );
      px = step.nx;
      py = step.ny;
      maxTileY = Math.max(maxTileY, step.tileY);
      expect(collisionLayer[step.tileY * meta.width + step.tileX]).toBe(0);
      expect(reachable[step.tileY * meta.width + step.tileX]).toBe(1);
    }
    expect(maxTileY).toBe(25);
  });

  it.each([409, 422])("drops a rejected position (%i) and allows the next warp", async status => {
    const session = useSession();
    const wrapper = mount(WorldCanvas, { props: { paused: false } });
    await flushPromises();
    const put = vi.spyOn(api, "request").mockRejectedValue(new ApiError(status, "位置不可保存"));
    const blocked = { map_key: "town_hub", tile_x: 32, tile_y: 26, direction: "down" };
    await gameMockState.lastCallbacks!.position(blocked);
    await gameMockState.lastCallbacks!.position(blocked);
    await (wrapper.vm as unknown as { flushSaves(): Promise<void> }).flushSaves();
    expect(put).toHaveBeenCalledTimes(1);
    session.world = makeWorld(1, 12, 23);
    await flushPromises();
    expect(gameMockState.relocateWorld).toHaveBeenCalledWith(session.world);
    wrapper.unmount();
  });

  it("treats server-persisted map_compiled.blocked_b64 as authoritative obstacle truth for procedural maps", () => {
    clearChapterMapBundleCache();
    const manifest = srwManifestRaw as unknown as SrwAtlasManifest;
    const fixedMeta = townHubMetaRaw as unknown as TownMeta;
    const fixedTiled = townHubMapRaw as unknown as GeneratedTiledMap;
    const config = {
      theme: "spring_academy" as const,
      scale_mode: "compact" as const,
      seed: "LIVE-HIGH-1-SEED",
    };

    const baseline = buildChapterMapBundle(
      { chapterIndex: 2, chapterTitle: "第二章", theme: config.theme, scaleMode: config.scale_mode, seed: config.seed },
      manifest,
    );
    const { width, height, spawn, navGrid } = baseline.townMeta as unknown as TownMeta;
    const baseReachable = computeReachableTownTiles(width, height, spawn.tileX, spawn.tileY, navGrid);

    // Pick a walkable, reachable tile other than spawn and flip ONLY that single tile to blocked on the server bitmap
    let targetX = -1;
    let targetY = -1;
    for (let y = 1; y < height - 1 && targetX < 0; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        if (x === spawn.tileX && y === spawn.tileY) continue;
        if (baseReachable[y * width + x] === 1 && navGrid[y * width + x] !== 9) {
          targetX = x;
          targetY = y;
          break;
        }
      }
    }
    expect(targetX).toBeGreaterThan(0);
    const targetIdx = targetY * width + targetX;

    const patchedNav = navGrid.slice();
    patchedNav[targetIdx] = 9;
    const serverCompiled = {
      ...baseline.compiled,
      blocked_b64: encodeBlockedBitset(patchedNav, width, height),
    };

    const resolved = resolveActiveTownMap({
      chapterMap: {
        chapter_id: 20,
        map_mode: "procedural",
        map_config: config,
        map_revision: 5,
        map_compiled: serverCompiled,
        relocated_reason: null,
      },
      chapterOrderIndex: 2,
      chapterTitle: "第二章",
      manifest,
      fixedTownMeta: fixedMeta,
      fixedTiledMap: fixedTiled,
    });

    expect(resolved.isProcedural).toBe(true);
    expect(resolved.compiled?.blocked_b64).toBe(serverCompiled.blocked_b64);
    expect(resolved.townMeta.navGrid[targetIdx]).toBe(9);
    const resolvedReachable = computeReachableTownTiles(
      resolved.townMeta.width,
      resolved.townMeta.height,
      resolved.townMeta.spawn.tileX,
      resolved.townMeta.spawn.tileY,
      resolved.townMeta.navGrid,
    );
    expect(resolvedReachable[targetIdx]).toBe(0);
    // Original cached bundle must NOT have been mutated in place
    expect(navGrid[targetIdx]).not.toBe(9);
  });

  it("emits anyInteract once per ambient speech bubble so world_intro completes on outdoor micro-interactions", async () => {
    const session = useSession();
    session.world = makeWorld(1, 28, 38);
    const wrapper = mount(WorldCanvas, {
      props: { paused: false },
      attachTo: document.body,
    });
    await flushPromises();

    const speech = gameMockState.lastCallbacks?.speech;
    expect(speech).toBeTypeOf("function");

    const makeBubble = (
      id: string,
      overrides: Partial<NonNullable<Parameters<NonNullable<typeof speech>>[0]>> = {},
    ) => ({
      id,
      speaker: "小禾",
      text: "今天风真舒服。",
      kind: "villager" as const,
      screenX: 100,
      screenY: 120,
      tailOffsetX: 0,
      ...overrides,
    });

    speech!(makeBubble("speech-1"));
    // Camera reposition re-emits the same bubble id -> must not emit duplicate anyInteract
    speech!(makeBubble("speech-1", { screenX: 112 }));
    // Dismissing speech does not emit
    speech!(null);
    expect(wrapper.emitted("anyInteract")).toHaveLength(1);

    // Another ambient interaction emits again
    speech!(makeBubble("speech-2", { speaker: "橘猫", text: "喵~", kind: "animal", screenX: 200, screenY: 140 }));
    expect(wrapper.emitted("anyInteract")).toHaveLength(2);
    wrapper.unmount();
  });
});
