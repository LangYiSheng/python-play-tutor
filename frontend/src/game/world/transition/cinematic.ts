import type Phaser from "phaser";
import { resolveSheetSprite, setSheetSpriteFrame } from "../atlasRuntime";
import type { WorldSceneSurface } from "../types";
import type { EnterPlan } from "./timeline";
import type { ArrivalShape, Vec2 } from "./vectors";

export function followPlayer(scene: WorldSceneSurface) {
  if (!scene.player || !scene.cameras?.main) return;
  scene.cameras.main.startFollow(scene.player, true, 0.14, 0.14, 0, 10);
}

const DIRECTION_ROWS: Readonly<Record<string, number>> = {
  DOWN: 0,
  LEFT: 1,
  RIGHT: 2,
  UP: 3,
};

const WALK_CYCLE = [0, 1, 2, 1] as const;

function rowForVec(vec: Vec2): number {
  if (Math.abs(vec.x) >= Math.abs(vec.y)) {
    return vec.x >= 0 ? 2 : 1;
  }
  return vec.y >= 0 ? 0 : 3;
}

function rowForDirection(direction?: string): number {
  return DIRECTION_ROWS[(direction ?? "down").toUpperCase()] ?? 0;
}

function syncDepthAndShadow(scene: WorldSceneSurface) {
  if (!scene.player) return;
  if (scene.townHub) {
    scene.player.setDepth?.(scene.player.y);
    scene.playerShadow?.setPosition?.(scene.player.x, scene.player.y - 1);
    scene.playerShadow?.setDepth?.(scene.player.y - 0.1);
  }
}

export function worldToScreen(
  scene: WorldSceneSurface,
  wx: number,
  wy: number,
): { x: number; y: number } {
  const cam = scene.cameras?.main;
  if (!cam || !cam.worldView) return { x: 0, y: 0 };
  return {
    x: (wx - cam.worldView.x) * cam.zoom,
    y: (wy - cam.worldView.y) * cam.zoom,
  };
}

export interface WalkHandle {
  restore(): void;
  finish(): void;
}

function playerSheetKey(scene: WorldSceneSurface): string {
  return scene.playerVisuals?.textureKey ?? "chara_0";
}

function setPlayerFrameIndex(scene: WorldSceneSurface, frameIndex: number) {
  setSheetSpriteFrame(scene, scene.player, playerSheetKey(scene), frameIndex);
}

export function walkOut(
  scene: WorldSceneSurface,
  vec: Vec2,
  ms: number,
  tiles: number,
): WalkHandle {
  const player = scene.player;
  if (!player || ms <= 0 || tiles <= 0 || !scene.tweens?.add) {
    return { restore() {}, finish() {} };
  }
  const startX = player.x;
  const startY = player.y;
  const fallbackIdx = rowForDirection(scene.direction) * 3 + 1;
  const resolvedRef = scene.textures
    ? resolveSheetSprite(scene, playerSheetKey(scene))
    : null;
  const startFrame: string | number =
    player.frame?.name !== undefined
      ? player.frame.name
      : resolvedRef
        ? resolvedRef.frameOf(fallbackIdx)
        : fallbackIdx;
  const row = rowForVec(vec);
  let stepIdx = 0;
  setPlayerFrameIndex(scene, row * 3 + WALK_CYCLE[0]);

  const tween = scene.tweens.add({
    targets: player,
    x: startX + vec.x * tiles * 16,
    y: startY + vec.y * tiles * 16,
    duration: ms,
    ease: "Linear",
    onUpdate: (t) => {
      const nextIdx = Math.floor(t.elapsed / 90) % WALK_CYCLE.length;
      if (nextIdx !== stepIdx) {
        stepIdx = nextIdx;
        setPlayerFrameIndex(scene, row * 3 + WALK_CYCLE[stepIdx]!);
      }
      syncDepthAndShadow(scene);
    },
  });

  return {
    restore() {
      tween?.stop?.();
      scene.tweens?.killTweensOf?.(player);
      player.setPosition?.(startX, startY);
      player.setFrame?.(startFrame);
      syncDepthAndShadow(scene);
    },
    finish() {
      tween?.stop?.();
      scene.tweens?.killTweensOf?.(player);
    },
  };
}

export interface AppearHandle {
  start(): void;
  finish(restoreVisuals?: boolean): void;
}

export function stageAppear(
  scene: WorldSceneSurface,
  plan: EnterPlan,
  arrival: ArrivalShape,
): AppearHandle {
  const player = scene.player;
  if (!player || plan.appear === "none") {
    return { start() {}, finish() {} };
  }

  const homeX = player.x;
  const homeY = player.y;
  const finalFrame = rowForDirection(scene.direction) * 3 + 1;

  if (plan.appear === "walk" && arrival.kind === "gate" && plan.walkInMs > 0) {
    const vec = arrival.enterVec;
    const startX = homeX - vec.x * plan.walkInTiles * 16;
    const startY = homeY - vec.y * plan.walkInTiles * 16;
    const row = rowForVec(vec);

    scene.cameras?.main?.stopFollow?.();
    scene.cameras?.main?.centerOn?.(homeX, homeY - 10);
    player.setPosition?.(startX, startY);
    setPlayerFrameIndex(scene, row * 3 + WALK_CYCLE[0]);
    syncDepthAndShadow(scene);

    let tween: Phaser.Tweens.Tween | undefined;
    let finished = false;
    return {
      start() {
        if (finished || !scene.tweens?.add) return;
        let stepIdx = 0;
        tween = scene.tweens.add({
          targets: player,
          x: homeX,
          y: homeY,
          delay: 20,
          duration: plan.walkInMs,
          ease: "Sine.easeOut",
          onUpdate: (t) => {
            const nextIdx = Math.floor(t.elapsed / 90) % WALK_CYCLE.length;
            if (nextIdx !== stepIdx) {
              stepIdx = nextIdx;
              setPlayerFrameIndex(scene, row * 3 + WALK_CYCLE[stepIdx]!);
            }
            syncDepthAndShadow(scene);
          },
        });
      },
      finish(restoreVisuals = true) {
        if (finished) return;
        finished = true;
        tween?.stop?.();
        if (!restoreVisuals) return;
        scene.tweens?.killTweensOf?.(player);
        player.setPosition?.(homeX, homeY);
        player.setVisible?.(true);
        scene.playerShadow?.setVisible?.(true);
        setPlayerFrameIndex(scene, finalFrame);
        syncDepthAndShadow(scene);
        if (!scene.indoor) followPlayer(scene);
      },
    };
  }

  if (plan.appear === "flicker") {
    player.setVisible?.(false);
    scene.playerShadow?.setVisible?.(false);
    const timers: number[] = [];
    let finished = false;
    const stepMs = Math.round(1000 / 15);
    return {
      start() {
        if (finished || typeof window === "undefined") return;
        // 60ms delay, then 3 alternating visible/hidden pixel flickers at 15fps.
        const schedule: readonly [number, boolean][] = [
          [60, true],
          [60 + stepMs, false],
          [60 + stepMs * 2, true],
          [60 + stepMs * 3, false],
          [60 + stepMs * 4, true],
        ];
        for (const [delay, vis] of schedule) {
          timers.push(
            window.setTimeout(() => {
              if (finished) return;
              player.setVisible?.(vis);
              scene.playerShadow?.setVisible?.(vis);
            }, delay),
          );
        }
      },
      finish(restoreVisuals = true) {
        if (finished) return;
        finished = true;
        for (const id of timers) {
          if (typeof window !== "undefined") window.clearTimeout(id);
        }
        timers.length = 0;
        if (!restoreVisuals) return;
        scene.tweens?.killTweensOf?.(player);
        player.setPosition?.(homeX, homeY);
        player.setVisible?.(true);
        scene.playerShadow?.setVisible?.(true);
        setPlayerFrameIndex(scene, finalFrame);
        syncDepthAndShadow(scene);
        if (!scene.indoor) followPlayer(scene);
      },
    };
  }

  return { start() {}, finish() {} };
}
