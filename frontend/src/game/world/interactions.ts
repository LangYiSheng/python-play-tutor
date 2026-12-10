import { isTextFocus } from "../pathfinding";
import {
  buildingMessage,
  nearbyWorldTarget,
  portalAvailable,
  portalBlockedMessage,
  portalRoute,
  reachableTargetApproach,
  resolveWorldPortals,
  resolveWorldTargets,
  worldConfig,
  worldTargetHint,
  type WorldTarget,
} from "../config/worldConfig";
import { setSheetSpriteFrame } from "./atlasRuntime";
import { relocateChapterWorld, takeRelocation } from "./chapterTravel";
import { findRoadWeightedPath, nearestWalkableTile } from "./townPathfinding";
import type { WorldCallbacks, WorldSceneSurface, WorldState } from "./types";

export class WorldInteractions {
  constructor(
    private scene: WorldSceneSurface,
    private state: WorldState,
    private callbacks: WorldCallbacks,
  ) {}

  approach(key: string, preferredPoint?: { x: number; y: number }) {
    const { scene, state, callbacks } = this;
    if (state.paused || scene.transitioning) return;
    let targets = resolveWorldTargets(key, state.npcs, state.runtime);
    if (!targets.length) {
      callbacks.error("暂时找不到这个地点。");
      return;
    }
    if ((key === "chapter_entry" || key === "chapter_exit") &&
        !worldTargetHint(targets[0]!, state.flags, state.runtime)) return;
    const local = targets.filter((target) => target.map_key === scene.mapKey);
    if (!local.length) {
      const route = portalRoute(
        scene.mapKey,
        targets[0]!.map_key,
        state.flags,
        worldConfig,
        state.runtime,
      );
      if (!route?.length) {
        const blockedPortal = resolveWorldPortals(state.runtime).find(
          (portal) =>
            portal.from.map_key === scene.mapKey &&
            portal.to.map_key === targets[0]!.map_key &&
            !portalAvailable(portal, state.flags, state.runtime),
        );
        callbacks.error(
          (blockedPortal
            ? portalBlockedMessage(blockedPortal, state.runtime)
            : undefined) ?? "暂时无法前往该地点。",
        );
        return;
      }
      scene.travelTarget = key;
      targets = scene.objects.filter((item) => item.id === route[0]!.id);
    } else {
      scene.travelTarget = null;
      targets = local;
    }

    if (scene.townHub) {
      const meta = scene.townHub.meta;
      const start =
        nearestWalkableTile(
          scene.tileX,
          scene.tileY,
          meta.width,
          meta.height,
          meta.navGrid,
          2,
        ) ?? { x: scene.tileX, y: scene.tileY };
      let best: { target: WorldTarget; path: { x: number; y: number }[] } | null = null;
      for (const target of targets) {
        const goal = nearestWalkableTile(
          target.x,
          target.y,
          meta.width,
          meta.height,
          meta.navGrid,
          Math.max(2, target.radius),
        );
        if (!goal) continue;
        const path = findRoadWeightedPath(
          start,
          goal,
          meta.width,
          meta.height,
          meta.navGrid,
        );
        if (!path.length && (goal.x !== start.x || goal.y !== start.y)) continue;
        if (!best || path.length < best.path.length) best = { target, path };
      }
      if (!best) {
        callbacks.error("暂时无法走到门前，请换个位置再试。");
        return;
      }
      scene.pendingTarget = best.target.id;
      scene.path = [];
      scene.townHub.setTilePath(best.path);
      if (!best.path.length) void scene.interact(best.target.id);
      return;
    }

    const reachable = reachableTargetApproach(
      { x: scene.tileX, y: scene.tileY },
      targets,
      scene.width,
      scene.height,
      (x, y) => scene.blocked(x, y),
      preferredPoint,
    );
    if (!reachable) {
      if (scene.mapKey === "market_cottage" && key === "market_cottage_decor") {
        scene.path = [];
        scene.pendingTarget = null;
        scene.save();
        callbacks.interact("market_cottage_decor", "object");
        return;
      }
      callbacks.error("暂时无法走到门前，请换个位置再试。");
      return;
    }
    scene.pendingTarget = reachable.target.id;
    scene.path = reachable.path;
    if (!scene.path.length) void scene.interact(reachable.target.id);
  }

  nearbyTarget(preferredTarget?: string) {
    const { scene, state } = this;
    const npcTargets: WorldTarget[] = scene.activeNpcs.map((item) => ({
      id: item.npc.key,
      map_key: scene.mapKey,
      label: item.npc.name,
      x: item.homeX,
      y: item.homeY,
      kind: "npc",
      radius: 2,
    }));
    return nearbyWorldTarget(
      {
        map_key: scene.mapKey,
        x: scene.player.x / 16 - 0.5,
        y: scene.player.y / 16 - 0.75,
      },
      [...npcTargets, ...scene.objects],
      state.flags,
      preferredTarget,
      state.runtime,
    );
  }

  refreshHint() {
    const { scene, state, callbacks } = this;
    const active =
      !state.paused &&
      !scene.transitioning &&
      !isTextFocus(document.activeElement);
    const target = active ? scene.nearbyTarget() : undefined;
    scene.focusTarget = target ?? null;

    let hint = "";
    if (target) {
      hint = `{key:interact} · ${worldTargetHint(target, state.flags, state.runtime)}`;
    } else if (active && scene.townHub) {
      const micro = scene.townHub.findNearestMicroTarget();
      if (micro) hint = `{key:interact} · ${micro.actionLabel}`;
    }

    if (hint !== scene.lastHint) {
      scene.lastHint = hint;
      callbacks.hint(hint);
    }
  }

  async interact(preferredTarget?: string) {
    const { scene, state, callbacks } = this;
    if (state.paused || scene.busy || scene.transitioning) return;

    if (preferredTarget) {
      const explicitClosed = scene.objects.find(
        (item) => item.id === preferredTarget && item.building?.status === "closed",
      );
      if (explicitClosed?.building) {
        scene.pendingTarget = null;
        scene.path = [];
        scene.townHub?.clearPath();
        const customDesc = scene.townHub?.describeCottage?.(
          explicitClosed.building.id,
        );
        const message = buildingMessage(explicitClosed.building);
        const prefix = `${explicitClosed.building.label}：`;
        const body =
          customDesc ??
          (message.startsWith(prefix)
            ? `${message.slice(prefix.length)}，暂未开放。`
            : "室内暂未开放。");
        const buildingMeta = scene.townHub?.meta.buildings.find(
          (b) => b.id === explicitClosed.building!.id,
        );
        scene.showSpeech({
          speaker: explicitClosed.building.label,
          text: body,
          kind: "building",
          wx: buildingMeta ? buildingMeta.spriteX : explicitClosed.x * 16 + 8,
          wy: buildingMeta
            ? buildingMeta.spriteY - buildingMeta.height - 18
            : explicitClosed.y * 16 - 16,
        });
        return;
      }
    }

    const explicitLockedPortal = preferredTarget
      ? scene.objects.find(
          (target) =>
            target.id === preferredTarget &&
            target.portal &&
            !portalAvailable(target.portal, state.flags, state.runtime) &&
            Math.abs(target.x - (scene.player.x / 16 - 0.5)) +
              Math.abs(target.y - (scene.player.y / 16 - 0.75)) <=
              target.radius,
        )
      : undefined;
    if (explicitLockedPortal?.portal) {
      scene.pendingTarget = null;
      scene.path = [];
      scene.townHub?.clearPath();
      callbacks.error(
        portalBlockedMessage(explicitLockedPortal.portal, state.runtime),
      );
      return;
    }

    const target = scene.nearbyTarget(preferredTarget);
    const near =
      target?.kind === "npc"
        ? scene.activeNpcs.find((item) => item.npc.key === target.id)
        : undefined;
    if (near) {
      scene.pendingTarget = null;
      scene.path = [];
      const dir =
        scene.tileY > near.homeY
          ? 0
          : scene.tileX < near.homeX
            ? 1
            : scene.tileX > near.homeX
              ? 2
              : 3;
      near.sprite.anims.stop();
      setSheetSpriteFrame(scene, near.sprite, near.npc.sprite.url, dir * 3 + 1);
      scene.save();
      callbacks.interact(near.npc.key, "npc");
      return;
    }

    const obj = target?.kind !== "npc" ? target : undefined;
    if (obj) {
      scene.path = [];
      scene.pendingTarget = null;
      scene.townHub?.clearPath();
      if (obj.id === "chapter_exit" || obj.id === "chapter_entry") {
        const stage = state.runtime?.stageContext;
        if (obj.id === "chapter_exit" && !stage?.exitUnlocked) {
          callbacks.notice?.(stage?.exitBlockedMessage ?? "请先完成本章必做任务。");
          return;
        }
        await scene.travelChapter({ mode: obj.id === "chapter_entry" ? "prev_chapter" : "next_chapter" });
        return;
      }
      if (obj.portal) {
        if (!portalAvailable(obj.portal, state.flags, state.runtime)) {
          callbacks.error(portalBlockedMessage(obj.portal, state.runtime));
          return;
        }
        scene.transitioning = true;
        state.pressed.clear();
        callbacks.hint("正在通过入口…");
        scene.beginMapTransition();
        try {
          const response = await callbacks.transition(
            obj.portal.id,
            scene.position(),
          );
          const player = takeRelocation(state) ?? response;
          if (player && !state.destroyed) {
            if (player.relocated) {
              scene.travelTarget = null;
            }
            await scene.prepareMapAssets?.(player);
            if (!state.destroyed && !state.pendingRelocation) scene.changeMap(player, true);
          } else {
            scene.travelTarget = null;
            scene.abortMapTransition();
          }
        } catch (error) {
          scene.abortMapTransition();
          callbacks.error(
            error instanceof Error
              ? error.message
              : "暂时无法通过入口，请重试。",
          );
        } finally {
          scene.transitioning = false;
          scene.flushPendingVisualSync?.();
          if (state.pendingRelocation && !state.destroyed) {
            scene.cameras.main.fadeEffect.reset();
            await relocateChapterWorld(scene, state, callbacks, state.pendingRelocation);
          }
        }
        return;
      }
      scene.save();
      callbacks.interact(obj.id, "object");
      return;
    }

    // No core NPC/portal nearby: fall back to lightweight outdoor micro-interaction (zero modal/persistence).
    if (!preferredTarget && scene.townHub) {
      scene.townHub.triggerNearbyMicro();
    }
  }
}
