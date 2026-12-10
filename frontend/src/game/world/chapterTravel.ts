import { THEME_MAP } from "../../../../shared/world/chapterMap/themes";
import type { ChapterTravel, NavigationRequest, Player, World } from "../../shared/types";
import type { WorldRuntime } from "../config/worldConfig";
import { stageAppear, walkOut, worldToScreen, type WalkHandle } from "./transition/cinematic";
import { seasonForChapterMap } from "./transition/seasons";
import type { SeasonalWindDirector } from "./transition/seasonalWindTransition";
import {
  logicalSize,
  planEnter,
  planExit,
  type ScreenPt,
  type Tempo,
  type Viewport,
} from "./transition/timeline";
import {
  arrivalShape,
  departureTrigger,
  type ArrivalShape,
  type TilePt,
  type TravelTrigger,
} from "./transition/vectors";
import type {
  ChapterArrivalInfo,
  WorldCallbacks,
  WorldSceneSurface,
  WorldState,
} from "./types";

export function guideChapter(
  scene: WorldSceneSurface,
  state: WorldState,
  request: NavigationRequest,
) {
  if (state.paused || scene.transitioning) return;
  scene.travelTarget = null;
  if (
    typeof request !== "string" &&
    request.chapterId != null &&
    (request.travelMode ||
      request.chapterId !== state.runtime?.stageContext?.chapterId)
  ) {
    void scene.travelChapter({
      mode: request.travelMode ?? "map_teleport",
      chapterId: request.chapterId,
      followUpTarget: request.target,
    });
  } else {
    scene.approach(typeof request === "string" ? request : request.target);
  }
}

// Wall-clock waits also settle when a classroom change destroys the Phaser scene.
const wait = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function resetMotion(scene: WorldSceneSurface, state: WorldState) {
  scene.path = [];
  scene.pendingTarget = null;
  scene.travelTarget = null;
  scene.townHub?.clearPath();
  scene.clearSpeech();
  scene.refreshHint();
  state.pressed.clear();
}

function viewportOf(scene: WorldSceneSurface): Viewport {
  const cssW = scene.scale?.width || scene.cameras?.main?.width || 640;
  const cssH = scene.scale?.height || scene.cameras?.main?.height || 360;
  const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const zoom = scene.cameras?.main?.zoom || 2;
  return { cssW, cssH, dpr, zoom };
}

function tileToLogicalAnchor(
  scene: WorldSceneSurface,
  tile: TilePt,
  viewport: Viewport,
): ScreenPt | undefined {
  const cam = scene.cameras?.main;
  if (!cam || !cam.worldView) return undefined;
  const css = worldToScreen(scene, tile.x * 16 + 8, tile.y * 16 + 8);
  const { w, h, scale } = logicalSize(viewport);
  const dpr = viewport.dpr > 0 ? viewport.dpr : 1;
  return {
    x: Math.max(0, Math.min(w, Math.round((css.x * dpr) / scale))),
    y: Math.max(0, Math.min(h, Math.round((css.y * dpr) / scale))),
  };
}

function anchorOf(
  scene: WorldSceneSurface,
  trigger: TravelTrigger,
  viewport: Viewport,
): ScreenPt | undefined {
  if (trigger.kind === "shrine") {
    return tileToLogicalAnchor(scene, trigger.tile, viewport);
  }
  return undefined;
}

function anchorOfArrival(
  scene: WorldSceneSurface,
  arrival: ArrivalShape,
  viewport: Viewport,
): ScreenPt | undefined {
  if (arrival.kind === "shrine") {
    return tileToLogicalAnchor(scene, arrival.tile, viewport);
  }
  if (arrival.kind === "neutral") {
    return tileToLogicalAnchor(scene, arrival.spawn, viewport);
  }
  return undefined;
}

function subtitleFor(
  runtime: WorldRuntime | undefined,
  tempo: Tempo,
  relocated: boolean,
): string | undefined {
  if (tempo !== "first" || relocated) return undefined;
  const season = seasonForChapterMap(runtime?.chapterMap);
  if (season === "qingsong_hub") return undefined;
  return THEME_MAP[season]?.subtitle;
}

async function legacyFadeOut(scene: WorldSceneSurface, state: WorldState) {
  const duration = state.reducedMotion ? 120 : 260;
  scene.cameras.main.fadeOut(duration, 9, 22, 28);
  await wait(duration);
}

async function legacyFadeIn(scene: WorldSceneSurface, state: WorldState) {
  if (state.destroyed) return;
  const duration = state.reducedMotion ? 120 : 260;
  scene.cameras.main.fadeIn(duration, 9, 22, 28);
  await wait(duration);
}

async function prepareWithRetry(
  scene: WorldSceneSurface,
  state: WorldState,
  player: Player,
) {
  if (!scene.prepareMapAssets) return;
  try {
    await scene.prepareMapAssets(player);
  } catch {
    if (state.destroyed) return;
    await scene.prepareMapAssets(player);
  }
}

async function forceArrive(
  scene: WorldSceneSurface,
  state: WorldState,
  wind: SeasonalWindDirector | null,
  epoch: number,
  player: Player,
  mapChanged: boolean,
) {
  if (state.destroyed) return;
  if (!mapChanged) {
    try {
      scene.changeMap(player);
    } catch {
      // Error already surfaced to callbacks.error.
    }
  }
  await scene.waitForRender?.(2);
  if (state.destroyed) return;
  if (wind && wind.isCurrent(epoch)) {
    const season = seasonForChapterMap(state.runtime?.chapterMap);
    const plan = planEnter({
      arrival: {
        kind: "neutral",
        spawn: { x: player.tile_x, y: player.tile_y },
      },
      season,
      tempo: "reduced",
      relocated: true,
      viewport: viewportOf(scene),
    });
    await wind.enter(epoch, plan);
  } else {
    await legacyFadeIn(scene, state);
  }
}

// A save response can arrive inside chapterTravel's own position confirmation.
// The current transition consumes the latest snapshot under its cover.
export function takeRelocation(state: WorldState): Player | undefined {
  const world = state.pendingRelocation;
  if (!world) return;
  state.pendingRelocation = undefined;
  state.flags = world.flags;
  state.npcs = world.npcs;
  const chapterMap = world.chapter_map ?? null;
  state.runtime = {
    ...state.runtime,
    building_access: world.building_access,
    chapterMap,
    compiledMap: chapterMap?.map_mode === "procedural" ? chapterMap.map_compiled ?? null : null,
  };
  return { ...world.player, relocated: true };
}

export async function relocateChapterWorld(
  scene: WorldSceneSurface | undefined,
  state: WorldState,
  callbacks: WorldCallbacks,
  world: World,
) {
  if (state.destroyed) return;
  state.pendingRelocation = world;
  if (!scene?.player) return;
  if (!scene.transitioning) {
    await travelChapter(scene, state, callbacks, { mode: "map_teleport" });
  }
}

export async function travelChapter(
  scene: WorldSceneSurface,
  state: WorldState,
  callbacks: WorldCallbacks,
  options: ChapterTravel,
) {
  const forced = state.pendingRelocation;
  if (state.destroyed || (!forced && state.paused) || scene.transitioning || !scene.player) {
    return;
  }
  scene.transitioning = true;
  const wind = state.transition?.available ? state.transition : null;
  let epoch = -1;
  let walk: WalkHandle | null = null;
  let player: Player | null = null;
  let committed = false;
  let settled = false;
  let mapChanged = false;
  let arrived = false;

  try {
    callbacks.traveling?.(true);
    resetMotion(scene, state);
    scene.emitLabels(true);

    const source = scene.position();
    const preview = forced ? null : callbacks.travelPreview?.(options) ?? null;
    const tempo: Tempo = state.reducedMotion
      ? "reduced"
      : preview?.firstVisit
        ? "first"
        : "daily";
    // Must capture source gate & season BEFORE callbacks.chapterTravel mutates state.runtime.
    const trigger = departureTrigger(options.mode, state.runtime);
    const sourceSeason = seasonForChapterMap(state.runtime?.chapterMap);

    if (!forced && (options.mode === "statue" || options.mode === "map_teleport")) {
      state.sfx.playChime();
    }
    if (wind) {
      const vp = viewportOf(scene);
      const exitPlan = planExit({
        trigger,
        season: sourceSeason,
        tempo,
        viewport: vp,
        anchor: anchorOf(scene, trigger, vp),
      });
      epoch = wind.begin(exitPlan, {
        targetSeason: preview?.predictedSeason ?? null,
      });
      if (epoch < 0) return;
      if (trigger.kind === "gate" && exitPlan.walkOutMs) {
        walk = walkOut(
          scene,
          trigger.exitVec,
          exitPlan.walkOutMs,
          exitPlan.walkOutTiles,
        );
      }
    } else {
      await legacyFadeOut(scene, state);
      if (state.destroyed) return;
    }

    const covered = wind
      ? wind.untilCovered(epoch).then((ok) => {
          if (ok && !settled && !state.pendingRelocation && preview?.prewarm) {
            scene.prewarmChapterBundle?.(preview.prewarm);
          }
          return ok;
        })
      : Promise.resolve(true);
    try {
      if (!forced) player = await callbacks.chapterTravel(options, source);
    } catch (error) {
      if (!state.pendingRelocation) throw error;
    }
    settled = true;
    wind?.requestSettled(epoch);
    if (state.destroyed) return;
    if (!player && !state.pendingRelocation) {
      walk?.restore();
      if (wind) await wind.rollback(epoch);
      else await legacyFadeIn(scene, state);
      return;
    }
    committed = true;
    if (!(await covered) || state.destroyed) return;
    walk?.finish();
    do {
      mapChanged = false;
      player = takeRelocation(state) ?? player;
      if (!player) return;
      try {
        await prepareWithRetry(scene, state, player);
      } catch {
        if (!state.pendingRelocation) throw new Error("新章节资源加载失败，可刷新页面重试");
      }
      if (state.destroyed || (wind && !wind.isCurrent(epoch))) return;
      if (state.pendingRelocation) continue;
      scene.changeMap(player);
      mapChanged = true;
      await scene.waitForRender?.(2);
      if (state.destroyed || (wind && !wind.isCurrent(epoch))) return;
    } while (state.pendingRelocation);

    // Target runtime is already updated by callbacks.chapterTravel / changeMap.
    const season = seasonForChapterMap(state.runtime?.chapterMap);
    const relocated = !!player.relocated;
    const arrival = arrivalShape(options.mode, player, state.runtime, relocated);
    const info: ChapterArrivalInfo = {
      season,
      firstVisit: tempo === "first" && !relocated,
      subtitle: subtitleFor(state.runtime, tempo, relocated),
    };

    if (wind) {
      const enterVp = viewportOf(scene);
      const enterPlan = planEnter({
        arrival,
        season,
        tempo,
        relocated,
        mode: options.mode,
        viewport: enterVp,
        anchor: anchorOfArrival(scene, arrival, enterVp),
      });
      const appear = stageAppear(scene, enterPlan, arrival);
      const entered = await wind.enter(epoch, enterPlan, {
        onStart: appear.start,
        nameplate: () => {
          if (!relocated && !state.destroyed && !state.pendingRelocation) callbacks.arrived?.(info);
        },
      });
      appear.finish(!state.destroyed);
      arrived = entered && !relocated;
    } else {
      if (!relocated) callbacks.arrived?.(info);
      await legacyFadeIn(scene, state);
      arrived = !relocated && !state.destroyed;
    }
  } catch (error) {
    if (state.destroyed) return;
    callbacks.error(
      error instanceof Error ? error.message : "章节传送失败，请重试。",
    );
    if (!committed) {
      if (forced === state.pendingRelocation) state.pendingRelocation = undefined;
      walk?.restore();
      if (wind) await wind.rollback(epoch);
      else await legacyFadeIn(scene, state);
    } else if (player) {
      await forceArrive(scene, state, wind, epoch, player, mapChanged);
    }
  } finally {
    scene.transitioning = false;
    state.pressed.clear();
    if (!state.destroyed) {
      scene.flushPendingVisualSync?.();
      callbacks.traveling?.(false);
      scene.refreshHint();
      scene.emitLabels(true);
      if (state.pendingRelocation) {
        await relocateChapterWorld(scene, state, callbacks, state.pendingRelocation);
      } else if (arrived && options.followUpTarget && !state.paused) {
        scene.approach(options.followUpTarget);
      }
    }
  }
}
