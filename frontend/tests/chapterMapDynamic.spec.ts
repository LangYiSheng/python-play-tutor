import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import atlasManifestRaw from "../public/assets/pixel/tilesets/super-retro-world/town_tiles.json";
import townHubMapRaw from "../public/assets/maps/town_hub.json";
import townHubMetaRaw from "../public/assets/maps/town_hub_meta.json";
import {
  SCALE_POOLS,
  THEME_LIST,
  buildChapterMapBundle,
  type AtlasManifestLike,
  type ChapterMapWorldPayload,
  type GeneratedTiledMap,
} from "../../shared/world/chapterMap";
import * as chapterMapModule from "../../shared/world/chapterMap";
import {
  getWorldMap,
  mapTargets,
  resolveWorldPortals,
  resolveWorldTargets,
  stageContextFor,
  worldTargetHint,
} from "../src/game/config/worldConfig";
import {
  clearChapterMapBundleCache,
  resolveActiveTownMap,
} from "../src/game/world/chapterMapRuntime";
import type { SrwAtlasManifest, TownMeta } from "../src/game/world/townMeta";
import type { WorldCallbacks, WorldHandle } from "../src/game/world/types";
import { paintMapPreview } from "../src/game/config/worldRender";
import { api, notices } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import type { World } from "../src/shared/types";
import MapWorkspace from "../src/features/MapWorkspace.vue";
import WorldCanvas from "../src/features/WorldCanvas.vue";

vi.mock("../src/game/config/worldRender", () => ({
  paintMapPreview: vi.fn(async () => undefined),
}));

let capturedCallbacks: WorldCallbacks | null = null;
const mockGameHandle: WorldHandle = {
  destroy: vi.fn(),
  setPaused: vi.fn(),
  setWelcomeDrift: vi.fn(),
  setReducedMotion: vi.fn(),
  setAutoRun: vi.fn(),
  setEnvironmentOverrides: vi.fn(),
  setDebugConfig: vi.fn(),
  setNpcs: vi.fn(),
  setFlags: vi.fn(),
  setRuntime: vi.fn(),
  setPlayer: vi.fn(),
  relocateWorld: vi.fn(async () => undefined),
  direction: vi.fn(),
  interact: vi.fn(),
  setStageContext: vi.fn(),
  guide: vi.fn(),
  travelChapter: vi.fn(async () => undefined),
  dismissSpeech: vi.fn(),
  mute: vi.fn(),
  setVolume: vi.fn(),
  getMapPosition: vi.fn(),
};

vi.mock("../src/game/adapters/world", () => ({
  createWorld: vi.fn((_root, _initial, _npcs, _flags, callbacks: WorldCallbacks) => {
    capturedCallbacks = callbacks;
    return mockGameHandle;
  }),
}));

const manifest = atlasManifestRaw as unknown as SrwAtlasManifest;
const fixedTownMeta = townHubMetaRaw as unknown as TownMeta;
const fixedTiledMap = townHubMapRaw as unknown as GeneratedTiledMap;

const mounted: VueWrapper[] = [];

function stubMatchMedia() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

beforeEach(() => {
  setActivePinia(createPinia());
  clearChapterMapBundleCache();
  notices.value = [];
  capturedCallbacks = null;
  vi.mocked(paintMapPreview).mockClear();
  for (const fn of Object.values(mockGameHandle)) {
    if (typeof fn === "function" && "mockClear" in fn) {
      (fn as ReturnType<typeof vi.fn>).mockClear();
    }
  }
});

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  await nextTick();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("dynamic procedural chapter map runtime and worldConfig integration", () => {
  it("keeps chapter 1 fixed hub untouched and builds deterministic cached procedural maps across themes and scales", () => {
    const fixed = resolveActiveTownMap({
      chapterMap: {
        chapter_id: 1,
        map_mode: "fixed_hub",
        map_revision: 1,
        map_config: null,
        map_compiled: null,
      },
      chapterOrderIndex: 1,
      manifest,
      fixedTownMeta,
      fixedTiledMap,
    });
    expect(fixed.isProcedural).toBe(false);
    expect(fixed.signature).toBe("fixed_hub");
    expect(fixed.townMeta.width).toBe(56);
    expect(fixed.townMeta.height).toBe(44);
    expect(fixed.compiled).toBeNull();

    for (const theme of THEME_LIST) {
      const payload: ChapterMapWorldPayload = {
        chapter_id: 2,
        map_mode: "procedural",
        map_revision: 1,
        map_config: {
          theme: theme.id,
          scale_mode: theme.id === "starlit_woods" ? "compact" : "standard",
          seed: `CH2-${theme.id.toUpperCase()}-001`,
        },
        map_compiled: null,
      };
      const first = resolveActiveTownMap({
        chapterMap: payload,
        chapterOrderIndex: 2,
        manifest,
        fixedTownMeta,
        fixedTiledMap,
      });
      const second = resolveActiveTownMap({
        chapterMap: payload,
        chapterOrderIndex: 2,
        manifest,
        fixedTownMeta,
        fixedTiledMap,
      });
      expect(first.isProcedural).toBe(true);
      expect(first.townMeta).toBe(second.townMeta);
      expect(first.tiledMap).toBe(second.tiledMap);
      expect(first.compiled).not.toBeNull();
      expect(first.townMeta.width).toBe(first.compiled!.width);
      expect(first.townMeta.height).toBe(first.compiled!.height);
      if (theme.id === "starlit_woods") {
        expect(first.townMeta.defaultTime).toBe("night");
        expect(SCALE_POOLS.compact).toContainEqual([first.townMeta.width, first.townMeta.height]);
      } else {
        expect(SCALE_POOLS.standard).toContainEqual([first.townMeta.width, first.townMeta.height]);
      }
    }
  });

  it("applies procedural compiled dimensions, portal coordinates, and gate edge hints to worldConfig", () => {
    const bundle = buildChapterMapBundle(
      {
        chapterIndex: 3,
        theme: "water_boardwalk",
        scaleMode: "expansive",
        seed: "CH3-WATER-999",
      },
      manifest as unknown as AtlasManifestLike,
    );
    const compiled = bundle.compiled;
    const runtime = {
      compiledMap: compiled,
      stageContext: stageContextFor(
        3,
        [1, 2, 3, 4].map((id) => ({ id, order_index: id, title: `第${id}章`, available: true })),
        undefined,
        compiled,
      ),
    };

    const map = getWorldMap("town_hub", runtime);
    expect(map.width).toBe(compiled.width);
    expect(map.height).toBe(compiled.height);
    expect(SCALE_POOLS.expansive).toContainEqual([map.width, map.height]);

    const portals = resolveWorldPortals(runtime);
    const libDoor = portals.find((p) => p.id === "library_door")!;
    const libAnchor = compiled.buildings.find((b) => b.id === "library")!;
    expect(libDoor.from.tile_x).toBe(libAnchor.anchor.x);
    expect(libDoor.from.tile_y).toBe(libAnchor.anchor.y);

    const targets = mapTargets("town_hub", runtime);
    const shrine = targets.find((t) => t.id === "teleport_shrine")!;
    expect(shrine.x).toBe(compiled.stage_points.teleport_shrine.interact_x);
    expect(shrine.y).toBe(compiled.stage_points.teleport_shrine.interact_y);

    const exitTarget = resolveWorldTargets("chapter_exit", [], runtime)[0]!;
    expect(exitTarget.x).toBe(compiled.stage_points.exit.tile_x);
    expect(exitTarget.y).toBe(compiled.stage_points.exit.tile_y);

    const edgeNames = { north: "北门", south: "南门", east: "东门", west: "西门" } as const;
    const expectedEdge = edgeNames[compiled.stage_points.exit.edge];
    expect(worldTargetHint(exitTarget, [], runtime)).toBe(`查看${expectedEdge}出口`);
  });
});

describe("MapWorkspace procedural preview and cross-chapter switching", () => {
  it("renders procedural chapter dimensions/theme via 2D preview renderer and switches across procedural and fixed chapters", async () => {
    const ch2Bundle = buildChapterMapBundle(
      {
        chapterIndex: 2,
        theme: "water_boardwalk",
        scaleMode: "expansive",
        seed: "CH2-WATER-01",
      },
      manifest as unknown as AtlasManifestLike,
    );
    const ch3Bundle = buildChapterMapBundle(
      {
        chapterIndex: 3,
        theme: "starlit_woods",
        scaleMode: "compact",
        seed: "CH3-STAR-02",
      },
      manifest as unknown as AtlasManifestLike,
    );
    const loadManifestSpy = vi
      .spyOn(chapterMapModule, "loadChapterAtlasManifest")
      .mockResolvedValue(manifest as unknown as AtlasManifestLike);
    const renderPreviewSpy = vi
      .spyOn(chapterMapModule, "renderChapterMapPreview")
      .mockResolvedValue(undefined);
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
      new DOMRect(20, 20, 160, 34),
    ] as unknown as DOMRectList);

    const session = useSession();
    session.user = { id: 1, student_id: "20260001", name: "测试同学", role: "student" };
    session.classroomId = 2;
    session.world = {
      current_chapter_id: 2,
      unlocked_chapter_ids: [1, 2, 3],
      player: {
        map_key: "town_hub",
        tile_x: ch2Bundle.compiled.spawn.tile_x,
        tile_y: ch2Bundle.compiled.spawn.tile_y,
        direction: "down",
        map_revision: 3,
      },
      flags: [],
      quests: [],
      npcs: [],
      chapters: [
        { id: 1, order_index: 1, title: "序章", available: true, map_mode: "fixed_hub", map_revision: 1 },
        {
          id: 2,
          order_index: 2,
          title: "分支与循环",
          available: true,
          map_mode: "procedural",
          map_config: { theme: "water_boardwalk", scale_mode: "expansive", seed: "CH2-WATER-01" },
          map_revision: 3,
        },
        {
          id: 3,
          order_index: 3,
          title: "函数探索",
          available: true,
          map_mode: "procedural",
          map_config: { theme: "starlit_woods", scale_mode: "compact", seed: "CH3-STAR-02" },
          map_revision: 1,
        },
      ],
      chapter_map: {
        chapter_id: 2,
        map_mode: "procedural",
        map_revision: 3,
        map_config: { theme: "water_boardwalk", scale_mode: "expansive", seed: "CH2-WATER-01" },
        map_compiled: ch2Bundle.compiled,
      },
    };
    session.open({ kind: "map" });

    const wrapper = mount(MapWorkspace, { attachTo: document.body });
    mounted.push(wrapper);
    await flushPromises();

    const canvas = wrapper.get('canvas[aria-label="地图预览"]');
    expect(canvas.attributes("width")).toBe(String(ch2Bundle.compiled.width * 16));
    expect(canvas.attributes("height")).toBe(String(ch2Bundle.compiled.height * 16));
    expect(wrapper.get(".map-preview-region").text()).toContain("水乡栈道");
    expect(loadManifestSpy).toHaveBeenCalled();
    expect(renderPreviewSpy).toHaveBeenCalledWith(
      canvas.element,
      expect.objectContaining({ timeOfDay: "day" }),
    );
    expect(paintMapPreview).not.toHaveBeenCalled();

    // Switch preview to Chapter 3 (starlit_woods, compact, night default)
    await wrapper.get('[role="combobox"]').trigger("click");
    await flushPromises();
    await wrapper.findAll('[role="option"]')[2]!.trigger("click");
    await flushPromises();

    expect(canvas.attributes("width")).toBe(String(ch3Bundle.compiled.width * 16));
    expect(canvas.attributes("height")).toBe(String(ch3Bundle.compiled.height * 16));
    expect(wrapper.get(".map-preview-region").text()).toContain("星夜晶林");
    expect(renderPreviewSpy).toHaveBeenLastCalledWith(
      canvas.element,
      expect.objectContaining({ timeOfDay: "night" }),
    );

    // Switch preview back to Chapter 1 (fixed_hub 56x44)
    await wrapper.get('[role="combobox"]').trigger("click");
    await flushPromises();
    await wrapper.findAll('[role="option"]')[0]!.trigger("click");
    await flushPromises();

    expect(canvas.attributes("width")).toBe(String(56 * 16));
    expect(canvas.attributes("height")).toBe(String(44 * 16));
    expect(paintMapPreview).toHaveBeenCalledWith(
      canvas.element,
      "town_hub",
      expect.any(AbortSignal),
      { x: 0, y: 0, width: 56, height: 44 },
    );
  });
});

describe("WorldCanvas map_revision reconciliation and relocation notices", () => {
  it("sends map_revision on position/transition/travel, relocates smoothly, and notifies appropriately", async () => {
    stubMatchMedia();
    const ch2Rev3 = buildChapterMapBundle(
      { chapterIndex: 2, theme: "water_boardwalk", scaleMode: "standard", seed: "SEED-V3" },
      manifest as unknown as AtlasManifestLike,
    );
    const ch2Rev4 = buildChapterMapBundle(
      { chapterIndex: 2, theme: "pastoral_harvest", scaleMode: "standard", seed: "SEED-V4" },
      manifest as unknown as AtlasManifestLike,
    );

    const makeWorld = (rev: number, bundle: typeof ch2Rev3, extra?: Partial<World>): World => ({
      current_chapter_id: 2,
      unlocked_chapter_ids: [1, 2],
      player: {
        map_key: "town_hub",
        tile_x: bundle.compiled.spawn.tile_x,
        tile_y: bundle.compiled.spawn.tile_y,
        direction: "down",
        map_revision: rev,
      },
      flags: [],
      quests: [],
      npcs: [],
      chapters: [
        { id: 1, order_index: 1, title: "序章", available: true, map_mode: "fixed_hub", map_revision: 1 },
        {
          id: 2,
          order_index: 2,
          title: "第二章",
          available: true,
          map_mode: "procedural",
          map_config: {
            theme: rev === 3 ? "water_boardwalk" : "pastoral_harvest",
            scale_mode: "standard",
            seed: rev === 3 ? "SEED-V3" : "SEED-V4",
          },
          map_revision: rev,
        },
      ],
      chapter_map: {
        chapter_id: 2,
        map_mode: "procedural",
        map_revision: rev,
        map_config: {
          theme: rev === 3 ? "water_boardwalk" : "pastoral_harvest",
          scale_mode: "standard",
          seed: rev === 3 ? "SEED-V3" : "SEED-V4",
        },
        map_compiled: bundle.compiled,
      },
      ...extra,
    });

    const session = useSession();
    session.user = { id: 1, student_id: "20260001", name: "测试同学", role: "student" };
    session.classroomId = 9;
    session.world = makeWorld(3, ch2Rev3);

    const wrapper = mount(WorldCanvas, { props: { paused: false }, attachTo: document.body });
    mounted.push(wrapper);
    await flushPromises();
    expect(capturedCallbacks).not.toBeNull();

    // 1. Outdoor position save carries map_revision=3 and handles relocated=true
    const updatedWorld = makeWorld(4, ch2Rev4);
    updatedWorld.chapter_map!.relocated_reason = "map_regenerated";
    const reqSpy = vi.spyOn(api, "request").mockResolvedValueOnce({
      map_key: "town_hub",
      tile_x: ch2Rev4.compiled.spawn.tile_x,
      tile_y: ch2Rev4.compiled.spawn.tile_y,
      direction: "down",
      map_revision: 4,
      relocated: true,
      relocated_reason: "map_regenerated",
      world: updatedWorld,
    });

    capturedCallbacks!.position({
      map_key: "town_hub",
      tile_x: ch2Rev3.compiled.spawn.tile_x + 1,
      tile_y: ch2Rev3.compiled.spawn.tile_y,
      direction: "right",
    });
    await flushPromises();

    expect(reqSpy).toHaveBeenCalledWith(
      "/world/position",
      expect.objectContaining({
        method: "PUT",
        body: expect.stringContaining('"map_revision":3'),
      }),
    );
    expect(mockGameHandle.relocateWorld).toHaveBeenCalledWith(
      expect.objectContaining({
        chapter_map: expect.objectContaining({ map_revision: 4 }),
      }),
    );
    expect(notices.value.some((n) => n.text.includes("老师更新了本章学镇地图"))).toBe(true);

    // 2. Indoor exit transition sends map_revision=4 and shows outdoor_map_updated_on_exit notice
    notices.value = [];
    session.world = {
      ...updatedWorld,
      player: { map_key: "library", tile_x: 9, tile_y: 11, direction: "down", map_revision: 4 },
    };
    await flushPromises();

    reqSpy.mockResolvedValueOnce(undefined);
    const exitWorld = makeWorld(5, ch2Rev4);
    exitWorld.chapter_map!.relocated_reason = "outdoor_map_updated_on_exit";
    const postSpy = vi.spyOn(api, "post").mockResolvedValueOnce({
      player: exitWorld.player,
      world: exitWorld,
    });

    const nextPlayer = await capturedCallbacks!.transition("library_exit", {
      map_key: "library",
      tile_x: 9,
      tile_y: 11,
      direction: "down",
    });
    expect(postSpy).toHaveBeenCalledWith(
      "/world/transition",
      expect.objectContaining({
        classroom_id: 9,
        portal_id: "library_exit",
        map_revision: 4,
      }),
    );
    expect(nextPlayer).toEqual(exitWorld.player);
    expect(mockGameHandle.setRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        chapterMap: expect.objectContaining({ map_revision: 5 }),
      }),
    );
    expect(notices.value.some((n) => n.text === "本章学镇风貌已更新。")).toBe(true);
  });

  it("shows initial load relocation notice and keeps chapter map metadata in orderedChapters after tasks load", async () => {
    const session = useSession();
    api.setToken("test-token");
    const getSpy = vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path === "/auth/me") {
        return { id: 1, student_id: "20260001", name: "测试同学", role: "student" };
      }
      if (path === "/classrooms") {
        return [{ id: 5, name: "一班" }];
      }
      if (path.startsWith("/world")) {
        return {
          current_chapter_id: 2,
          unlocked_chapter_ids: [1, 2],
          player: { map_key: "town_hub", tile_x: 28, tile_y: 22, direction: "down", map_revision: 2 },
          flags: [],
          quests: [],
          npcs: [],
          chapters: [
            { id: 1, order_index: 1, title: "序章", available: true, map_mode: "fixed_hub", map_revision: 1 },
            {
              id: 2,
              order_index: 2,
              title: "函数",
              available: true,
              map_mode: "procedural",
              map_config: { theme: "cascade_foothills", scale_mode: "auto", seed: "CH2-CASCADE-123" },
              map_revision: 2,
            },
          ],
          chapter_map: {
            chapter_id: 2,
            map_mode: "procedural",
            map_revision: 2,
            map_config: { theme: "cascade_foothills", scale_mode: "auto", seed: "CH2-CASCADE-123" },
            map_compiled: null,
            relocated_reason: "map_regenerated",
          },
        };
      }
      if (path.startsWith("/chapter-tasks")) {
        return {
          chapters: [
            { id: 1, order_index: 1, title: "序章", tasks: [] },
            { id: 2, order_index: 2, title: "函数", tasks: [] },
          ],
        };
      }
      throw new Error(`Unexpected GET ${path}`);
    });

    await session.load();
    expect(
      notices.value.some((n) => n.text === "本章学镇地图已更新，已为你定位至中心广场。"),
    ).toBe(true);

    await session.refreshTasks({ force: true });
    expect(session.tasksLoaded).toBe(true);
    const ch2 = session.orderedChapters.find((c) => c.id === 2);
    expect(ch2?.map_mode).toBe("procedural");
    expect(ch2?.map_config).toEqual({
      theme: "cascade_foothills",
      scale_mode: "auto",
      seed: "CH2-CASCADE-123",
    });
    expect(ch2?.map_revision).toBe(2);
    expect(getSpy).toHaveBeenCalled();
  });

  it("uses real chapter title in generated lore and prevents preview_only chapters from blocking published chapters", () => {
    const customBundle = buildChapterMapBundle(
      {
        chapterIndex: 2,
        chapterTitle: "文件读写专章",
        theme: "spring_academy",
        scaleMode: "compact",
        seed: "CH2-TITLE-CHECK",
      },
      manifest as unknown as AtlasManifestLike,
    );
    expect(customBundle.townMeta.chapterTopic.title).toBe("文件读写专章");
    expect(JSON.stringify(customBundle.townMeta)).not.toContain("数据类型与表达式运算");

    const session = useSession();
    session.user = {
      id: 99,
      student_id: "00009999",
      name: "教师体验学生",
      role: "student",
      dev_tools_enabled: true,
      town_preview: true,
    };
    session.classroomId = 5;
    session.world = {
      current_chapter_id: 2,
      unlocked_chapter_ids: [1, 3],
      default_role: null,
      player: { map_key: "town_hub", tile_x: 22, tile_y: 20, direction: "down", map_revision: 1 },
      flags: [],
      npcs: [],
      chapters: [
        { id: 1, order_index: 1, title: "第一章", available: true },
        { id: 2, order_index: 2, title: "未发布预览章", available: true, preview_only: true },
        { id: 3, order_index: 3, title: "第三章", available: true },
      ],
    };
    session.taskChapters = [
      { id: 1, order_index: 1, title: "第一章", completed: true, tasks: [] },
      {
        id: 2,
        order_index: 2,
        title: "未发布预览章",
        completed: false,
        preview_only: true,
        tasks: [
          {
            id: "t2",
            title: "未完必做",
            kind: "reading",
            required: true,
            completed: false,
            locked: false,
            lock_reason: null,
            current: 0,
            total: 1,
            unit: "页",
          },
        ],
      },
      { id: 3, order_index: 3, title: "第三章", completed: false, tasks: [] },
    ];
    session.tasksLoaded = true;

    // Previewing unpublished ch2 unlocks ch2 for preview AND keeps published ch3 unlocked
    expect(session.isChapterUnlocked(2)).toBe(true);
    expect(session.isChapterUnlocked(3)).toBe(true);

    // Leaving ch2 removes preview_only ch2 from orderedChapters immediately
    session.world.current_chapter_id = 1;
    expect(session.orderedChapters.map((c) => c.id)).toEqual([1, 3]);
  });
});
