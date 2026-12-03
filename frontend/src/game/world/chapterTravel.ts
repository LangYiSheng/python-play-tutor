import type { ChapterTravel, NavigationRequest } from "../../shared/types";
import type { WorldCallbacks, WorldSceneSurface, WorldState } from "./types";

export function guideChapter(scene: WorldSceneSurface, state: WorldState, request: NavigationRequest) {
  if (state.paused || scene.transitioning) return;
  scene.travelTarget = null;
  if (typeof request !== "string" && request.chapterId != null &&
      (request.travelMode || request.chapterId !== state.runtime?.stageContext?.chapterId)) {
    void scene.travelChapter({ mode: request.travelMode ?? "map_teleport", chapterId: request.chapterId, followUpTarget: request.target });
  } else {
    scene.approach(typeof request === "string" ? request : request.target);
  }
}

function starRing(scene: WorldSceneSurface, arriving: boolean) {
  const { x, y } = scene.player;
  const outer = scene.add.ellipse(x, y - 5, 36, 16, 0x7bdece, .16)
    .setStrokeStyle(1.5, 0xf2d388, .92).setScale(arriving ? .22 : 1).setDepth(5200);
  const inner = scene.add.ellipse(x, y - 5, 24, 10.5, 0xf6df9b, .12)
    .setStrokeStyle(1.1, 0x8ae8da, .86).setScale(arriving ? .16 : .96).setDepth(5200);
  scene.tweens.add({ targets: outer, scale: arriving ? 1.75 : .16, alpha: 0, duration: 340,
    ease: "Cubic.easeOut", onComplete: () => outer.destroy() });
  scene.tweens.add({ targets: inner, scale: arriving ? 1.38 : .12, alpha: 0, duration: 320,
    ease: "Sine.easeOut", onComplete: () => inner.destroy() });
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    const star = scene.add.star(x + Math.cos(angle) * 16, y - 5 + Math.sin(angle) * 7,
      4, .65, 1.9, i % 2 ? 0x86e2d6 : 0xf6df9c).setDepth(5201);
    scene.tweens.add({ targets: star, y: star.y - 15 - (i % 3) * 4, alpha: 0, duration: 340,
      ease: "Sine.easeOut", onComplete: () => star.destroy() });
  }
}

// Wall-clock waits also settle when a classroom change destroys the Phaser scene.
const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

export async function travelChapter(scene: WorldSceneSurface, state: WorldState, callbacks: WorldCallbacks, options: ChapterTravel) {
  if (state.destroyed || state.paused || scene.transitioning || !scene.player) return;
  scene.transitioning = true;
  callbacks.traveling?.(true);
  scene.path = [];
  scene.pendingTarget = null;
  scene.travelTarget = null;
  scene.townHub?.clearPath();
  scene.clearSpeech();
  scene.refreshHint();
  state.pressed.clear();
  const source = scene.position();
  const duration = state.reducedMotion ? 120 : 260;
  let arrived = false;
  try {
    state.sfx.playChime();
    if (!state.reducedMotion) {
      starRing(scene, false);
      await wait(170);
    }
    if (state.destroyed) return;
    scene.cameras.main.fadeOut(duration, 9, 22, 28);
    await wait(duration);
    if (state.destroyed) return;
    const player = await callbacks.chapterTravel(options, source);
    if (state.destroyed || !player) return;
    await scene.prepareMapAssets?.(player);
    if (state.destroyed) return;
    scene.changeMap(player);
    if (!player.relocated) {
      if (!state.reducedMotion) starRing(scene, true);
      callbacks.arrived?.();
      arrived = true;
    }
  } catch (error) {
    if (!state.destroyed) callbacks.error(error instanceof Error ? error.message : "章节传送失败，请重试。");
  } finally {
    if (!state.destroyed) {
      scene.cameras.main.fadeIn(duration, 9, 22, 28);
      await wait(duration);
    }
    scene.transitioning = false;
    state.pressed.clear();
    if (!state.destroyed) {
      callbacks.traveling?.(false);
      scene.refreshHint();
      scene.emitLabels(true);
      if (arrived && options.followUpTarget && !state.paused) scene.approach(options.followUpTarget);
    }
  }
}
