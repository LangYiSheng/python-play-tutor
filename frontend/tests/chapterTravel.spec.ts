import { afterEach, describe, expect, it, vi } from "vitest";
import { guideChapter, relocateChapterWorld, travelChapter } from "../src/game/world/chapterTravel";
import { WorldInteractions } from "../src/game/world/interactions";
import type {
  SeasonalWindDirector,
  WindPhase,
} from "../src/game/world/transition/seasonalWindTransition";
import type { EnterPlan, ExitPlan } from "../src/game/world/transition/timeline";
import type {
  ChapterArrivalInfo,
  ChapterTravelPreview,
  WorldCallbacks,
  WorldSceneSurface,
  WorldState,
} from "../src/game/world/types";
import type { ChapterTravel, Player, World } from "../src/shared/types";

function makeFakeDirector() {
  let phase: WindPhase = "idle";
  let epoch = 0;
  let coveredResolve: ((ok: boolean) => void) | null = null;
  let enterResolve: ((ok: boolean) => void) | null = null;
  let lastCues: { onStart?: () => void; nameplate?: () => void } | undefined;
  const order: string[] = [];

  const director = {
    available: true,
    get phase() {
      return phase;
    },
    get epoch() {
      return epoch;
    },
    get active() {
      return phase !== "idle";
    },
    isCurrent: vi.fn((e: number) => e === epoch && phase !== "idle"),
    begin: vi.fn((plan: ExitPlan) => {
      if (phase !== "idle") return -1;
      epoch += 1;
      phase = "exiting";
      order.push(`begin:${plan.shape}:${plan.season}`);
      return epoch;
    }),
    requestSettled: vi.fn(),
    untilCovered: vi.fn((e: number) => {
      if (e !== epoch) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        coveredResolve = (ok) => {
          if (ok) phase = "holding";
          order.push(`covered:${ok}`);
          resolve(ok);
        };
      });
    }),
    enter: vi.fn(
      (
        _e: number,
        plan: EnterPlan,
        cues?: { onStart?: () => void; nameplate?: () => void },
      ) => {
        phase = "entering";
        lastCues = cues;
        order.push(`enter:${plan.tempo}:${plan.shape}:${plan.season}`);
        cues?.onStart?.();
        return new Promise<boolean>((resolve) => {
          enterResolve = (ok) => {
            cues?.nameplate?.();
            phase = "idle";
            order.push(`enterDone:${ok}`);
            resolve(ok);
          };
        });
      },
    ),
    rollback: vi.fn(async () => {
      phase = "rollback";
      order.push("rollback");
      coveredResolve?.(false);
      coveredResolve = null;
      phase = "idle";
      return true;
    }),
    coverage: vi.fn(() => 0.5),
    dispose: vi.fn(() => {
      phase = "idle";
      coveredResolve?.(false);
      enterResolve?.(false);
    }),
  };

  return {
    director: director as unknown as SeasonalWindDirector,
    mocks: director,
    order,
    finishCover: (ok = true) => {
      const fn = coveredResolve;
      coveredResolve = null;
      fn?.(ok);
    },
    finishEnter: (ok = true) => {
      const fn = enterResolve;
      enterResolve = null;
      fn?.(ok);
    },
    triggerNameplate: () => lastCues?.nameplate?.(),
  };
}

function setup(withDirector = true) {
  const player: Player = {
    map_key: "town_hub",
    tile_x: 28,
    tile_y: 38,
    direction: "up",
  };
  const fake = withDirector ? makeFakeDirector() : null;
  const tweenHandle = { stop: vi.fn() };
  const scene = {
    player: {
      x: 54 * 16 + 8,
      y: 27 * 16 + 12,
      frame: { name: 7 },
      setPosition: vi.fn(),
      setFrame: vi.fn(),
      setVisible: vi.fn(),
      setDepth: vi.fn(),
    },
    playerShadow: {
      setPosition: vi.fn(),
      setVisible: vi.fn(),
      setDepth: vi.fn(),
    },
    direction: "RIGHT",
    indoor: false,
    transitioning: false,
    scale: { width: 1280, height: 720 },
    position: () => player,
    approach: vi.fn(),
    travelChapter: vi.fn(),
    prepareMapAssets: vi.fn(async () => undefined),
    waitForRender: vi.fn(async () => undefined),
    prewarmChapterBundle: vi.fn(),
    changeMap: vi.fn(),
    clearSpeech: vi.fn(),
    refreshHint: vi.fn(),
    emitLabels: vi.fn(),
    tweens: {
      add: vi.fn(() => tweenHandle),
      killTweensOf: vi.fn(),
    },
    cameras: {
      main: {
        width: 1280,
        height: 720,
        zoom: 2,
        worldView: { x: 0, y: 0 },
        fadeIn: vi.fn(),
        fadeOut: vi.fn(),
        stopFollow: vi.fn(),
        startFollow: vi.fn(),
        centerOn: vi.fn(),
      },
    },
    townHub: { clearPath: vi.fn() },
  };
  const state = {
    reducedMotion: false,
    paused: false,
    destroyed: false,
    pressed: new Set<string>(),
    sfx: { playChime: vi.fn() },
    transition: fake?.director ?? null,
    runtime: {
      chapterMap: {
        chapter_id: 1,
        map_mode: "fixed_hub" as const,
        map_revision: 1,
        map_config: null,
        map_compiled: null,
      },
      stageContext: {
        chapterId: 1,
        orderIndex: 1,
        title: "第一章",
        hasPrev: false,
        prevLabel: "",
        hasNext: true,
        nextLabel: "第二章",
        exitUnlocked: false,
        exitBlockedMessage: "还差必读资料。",
      },
    },
  };
  const callbacks = {
    position: vi.fn(),
    transition: vi.fn(),
    interact: vi.fn(),
    hint: vi.fn(),
    progress: vi.fn(),
    chapterTravel: vi.fn(async () => player as Player | null),
    travelPreview: vi.fn(
      (): ChapterTravelPreview => ({
        targetChapterId: 2,
        label: "第 2 章 · 春樱书院",
        predictedSeason: "spring_academy",
        firstVisit: false,
        prewarm: null,
      }),
    ),
    arrived: vi.fn((_info?: ChapterArrivalInfo) => undefined),
    traveling: vi.fn(),
    notice: vi.fn(),
    error: vi.fn(),
  };
  const surface = scene as unknown as WorldSceneSurface;
  const runtime = state as unknown as WorldState;
  const travel = (options: ChapterTravel = { mode: "next_chapter", followUpTarget: "professor" }) =>
    travelChapter(surface, runtime, callbacks as unknown as WorldCallbacks, options);
  return { scene, state, callbacks, surface, runtime, travel, fake, player };
}

afterEach(() => vi.useRealTimers());

describe("chapter travel with seasonal wind transition", () => {
  it("preserves same-chapter walking and routes other chapter targets through map teleport", () => {
    const { surface, runtime, scene } = setup();
    guideChapter(surface, runtime, "library");
    guideChapter(surface, runtime, { target: "coach", chapterId: 1 });
    expect(scene.approach.mock.calls).toEqual([["library"], ["coach"]]);
    guideChapter(surface, runtime, { target: "coach", chapterId: 2 });
    expect(scene.travelChapter).toHaveBeenCalledWith({
      mode: "map_teleport",
      chapterId: 2,
      followUpTarget: "coach",
    });
  });

  it("blocks duplicate clicks, fires chapterTravel at t=0 in parallel with exit, changes map only after full cover, and runs followUpTarget once", async () => {
    const { travel, scene, state, callbacks, fake } = setup(true);
    let resolveRequest!: (p: Player | null) => void;
    callbacks.chapterTravel.mockImplementationOnce(
      () =>
        new Promise<Player | null>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    scene.changeMap.mockImplementation(() => {
      fake!.order.push("changeMap");
    });

    const first = travel({ mode: "next_chapter", followUpTarget: "professor" });
    // Second click while transitioning must be ignored
    await travel({ mode: "next_chapter", followUpTarget: "coach" });

    expect(callbacks.chapterTravel).toHaveBeenCalledOnce();
    expect(fake!.mocks.begin).toHaveBeenCalledOnce();
    expect(scene.changeMap).not.toHaveBeenCalled();
    expect(scene.approach).not.toHaveBeenCalled();
    expect(scene.cameras.main.fadeOut).not.toHaveBeenCalled();
    expect(scene.cameras.main.fadeIn).not.toHaveBeenCalled();

    // Mutate runtime as moveChapter does before returning destination player
    state.runtime.chapterMap = {
      chapter_id: 2,
      map_mode: "procedural",
      map_revision: 1,
      map_config: { theme: "spring_academy", scale_mode: "compact", seed: "S" },
      map_compiled: null,
    } as never;
    resolveRequest({ map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" });
    await Promise.resolve();
    // Still NOT covered yet -> changeMap must NOT have been called!
    expect(scene.changeMap).not.toHaveBeenCalled();

    fake!.finishCover(true);
    await vi.waitFor(() => expect(fake!.mocks.enter).toHaveBeenCalledOnce());
    expect(fake!.order.indexOf("covered:true")).toBeLessThan(
      fake!.order.indexOf("changeMap"),
    );
    expect(scene.waitForRender).toHaveBeenCalledWith(2);
    // Source season captured before request (qingsong_hub), target season read after (spring_academy)
    expect(fake!.order[0]).toBe("begin:sweep:qingsong_hub");
    expect(fake!.order.some((e) => e.startsWith("enter:daily:sweep:spring_academy"))).toBe(true);
    expect(scene.approach).not.toHaveBeenCalled();

    fake!.finishEnter(true);
    await first;

    expect(callbacks.arrived).toHaveBeenCalledWith(
      expect.objectContaining({ season: "spring_academy", firstVisit: false }),
    );
    expect(callbacks.traveling.mock.calls).toEqual([[true], [false]]);
    expect(scene.approach).toHaveBeenCalledExactlyOnceWith("professor");
  });

  it("rolls back, restores player position, reports error, and skips changeMap on request rejection", async () => {
    const { travel, scene, callbacks, fake } = setup(true);
    callbacks.chapterTravel.mockRejectedValueOnce(new Error("未完成"));

    const pending = travel({ mode: "next_chapter", followUpTarget: "professor" });
    await pending;

    expect(fake!.mocks.rollback).toHaveBeenCalledOnce();
    expect(scene.changeMap).not.toHaveBeenCalled();
    expect(scene.approach).not.toHaveBeenCalled();
    expect(callbacks.error).toHaveBeenCalledWith("未完成");
    expect(scene.player.setPosition).toHaveBeenCalledWith(54 * 16 + 8, 27 * 16 + 12);
    expect(callbacks.traveling.mock.calls).toEqual([[true], [false]]);
  });

  it("rolls back silently without error when chapterTravel returns null", async () => {
    const { travel, scene, callbacks, fake } = setup(true);
    callbacks.chapterTravel.mockResolvedValueOnce(null);

    const pending = travel({ mode: "next_chapter" });
    fake!.finishCover(true);
    await pending;

    expect(fake!.mocks.rollback).toHaveBeenCalledOnce();
    expect(callbacks.error).not.toHaveBeenCalled();
    expect(scene.changeMap).not.toHaveBeenCalled();
    expect(callbacks.traveling.mock.calls).toEqual([[true], [false]]);
  });

  it.each([true, false])("coalesces authoritative positions under full cover (during a chapter request: %s)", async (duringRequest) => {
    const { travel, scene, callbacks, fake, surface, runtime, player } = setup();
    const redirect = (x: number) => relocateChapterWorld(surface, runtime, callbacks, {
      flags: [], npcs: [], player: { ...player, tile_x: x },
    } as unknown as World);
    let confirm!: (p: Player | null) => void;
    callbacks.chapterTravel.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
    runtime.paused = !duringRequest;
    const pending = duringRequest ? travel() : redirect(12);
    await redirect(14);
    await redirect(18);
    if (duringRequest) confirm(null);
    expect(scene.changeMap).not.toHaveBeenCalled();
    fake!.finishCover();
    await vi.waitFor(() => expect(fake!.mocks.enter).toHaveBeenCalledOnce());
    expect(scene.changeMap).toHaveBeenCalledExactlyOnceWith({ ...player, tile_x: 18, relocated: true });
    expect(fake!.mocks.enter.mock.calls[0]![1].shape).toBe("iris-open");
    expect(scene.waitForRender).toHaveBeenCalledWith(2);
    fake!.finishEnter();
    await pending;
    expect(callbacks.chapterTravel).toHaveBeenCalledTimes(duringRequest ? 1 : 0);
    expect(callbacks.arrived).not.toHaveBeenCalled();
    expect(scene.cameras.main.fadeOut).not.toHaveBeenCalled();
    expect(scene.cameras.main.fadeIn).not.toHaveBeenCalled();
  });

  it("does not call arrived or followUpTarget when server returns relocated=true", async () => {
    const { travel, scene, callbacks, fake } = setup(true);
    callbacks.chapterTravel.mockResolvedValueOnce({
      map_key: "town_hub",
      tile_x: 32,
      tile_y: 23,
      direction: "down",
      relocated: true,
    });

    const pending = travel({ mode: "next_chapter", followUpTarget: "professor" });
    fake!.finishCover(true);
    await vi.waitFor(() => expect(fake!.mocks.enter).toHaveBeenCalledOnce());
    fake!.finishEnter(true);
    await pending;

    expect(scene.changeMap).toHaveBeenCalledOnce();
    expect(callbacks.arrived).not.toHaveBeenCalled();
    expect(scene.approach).not.toHaveBeenCalled();
  });

  it("retries prepareMapAssets once after commit; on repeated failure reports error, still changes map, and enters with reduced fade without rolling back", async () => {
    const { travel, scene, callbacks, fake } = setup(true);
    scene.prepareMapAssets.mockRejectedValue(new Error("texture boom"));

    const pending = travel({ mode: "next_chapter", followUpTarget: "professor" });
    fake!.finishCover(true);
    await vi.waitFor(() => expect(fake!.mocks.enter).toHaveBeenCalledOnce());
    fake!.finishEnter(true);
    await pending;

    expect(scene.prepareMapAssets).toHaveBeenCalledTimes(2);
    expect(fake!.mocks.rollback).not.toHaveBeenCalled();
    expect(scene.changeMap).toHaveBeenCalledOnce();
    expect(callbacks.error).toHaveBeenCalledWith("新章节资源加载失败，可刷新页面重试");
    expect(fake!.order.some((e) => e.startsWith("enter:reduced:fade:"))).toBe(true);
    expect(scene.approach).not.toHaveBeenCalled();
  });

  it("aborts cleanly without changeMap if destroyed mid-transition", async () => {
    const { travel, scene, state, callbacks, fake } = setup(true);
    callbacks.chapterTravel.mockImplementationOnce(async () => {
      state.destroyed = true;
      return { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" };
    });

    const pending = travel({ mode: "next_chapter" });
    fake!.finishCover(true);
    await pending;

    expect(scene.changeMap).not.toHaveBeenCalled();
    expect(callbacks.arrived).not.toHaveBeenCalled();
  });

  it("falls back to legacy camera fadeOut/fadeIn when director is null", async () => {
    vi.useFakeTimers();
    const { travel, scene, state, callbacks } = setup(false);
    state.reducedMotion = true;

    const first = travel({ mode: "map_teleport", chapterId: 2, followUpTarget: "professor" });
    await travel({ mode: "map_teleport", chapterId: 2, followUpTarget: "coach" });
    await vi.runAllTimersAsync();
    await first;

    expect(callbacks.chapterTravel).toHaveBeenCalledOnce();
    expect(scene.cameras.main.fadeOut).toHaveBeenCalledOnce();
    expect(scene.cameras.main.fadeIn).toHaveBeenCalledOnce();
    expect(scene.changeMap).toHaveBeenCalledOnce();
    expect(callbacks.arrived).toHaveBeenCalledOnce();
    expect(scene.approach).toHaveBeenCalledExactlyOnceWith("professor");
    expect(callbacks.traveling.mock.calls).toEqual([[true], [false]]);
  });

  it("shows the outstanding requirement at the locked gate without sending travel", async () => {
    const { surface, runtime, scene, callbacks } = setup(true);
    surface.nearbyTarget = () => ({
      id: "chapter_exit",
      map_key: "town_hub",
      x: 54,
      y: 27,
      radius: 2,
      kind: "object",
      label: "东门出口",
    });
    await new WorldInteractions(
      surface,
      runtime,
      callbacks as unknown as WorldCallbacks,
    ).interact();
    expect(callbacks.notice).toHaveBeenCalledWith("还差必读资料。");
    expect(scene.travelChapter).not.toHaveBeenCalled();
  });

  it("prewarms the target chapter bundle once fully covered while request is still in flight", async () => {
    const { travel, scene, callbacks, fake, player } = setup(true);
    const prewarm = {
      chapterId: 2,
      mapRevision: 1,
      orderIndex: 2,
      title: "春樱书院",
      config: { theme: "spring_academy" as const, scale_mode: "compact" as const, seed: "PW1" },
    };
    callbacks.travelPreview.mockReturnValueOnce({
      targetChapterId: 2,
      label: "第 2 章 · 春樱书院",
      predictedSeason: "spring_academy",
      firstVisit: false,
      prewarm,
    });
    let resolveReq!: (p: Player | null) => void;
    callbacks.chapterTravel.mockImplementationOnce(
      () => new Promise<Player | null>((resolve) => { resolveReq = resolve; }),
    );

    const pending = travel({ mode: "next_chapter" });
    expect(scene.prewarmChapterBundle).not.toHaveBeenCalled();

    fake!.finishCover(true);
    await Promise.resolve();
    expect(scene.prewarmChapterBundle).toHaveBeenCalledExactlyOnceWith(prewarm);

    resolveReq(player);
    await vi.waitFor(() => expect(fake!.mocks.enter).toHaveBeenCalledOnce());
    fake!.finishEnter(true);
    await pending;
  });
});
