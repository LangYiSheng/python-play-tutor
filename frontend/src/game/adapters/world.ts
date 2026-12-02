import Phaser from "phaser";
import type { Npc, Player } from "../../shared/types";
import { guideChapter } from "../world/chapterTravel";
import type { WorldRuntime, WorldStageContext } from "../config/worldConfig";
import { bindWorldKeyboard } from "../world/keyboard";
import { createTownScene, type TownScene } from "../world/scene";
import { TownSfx } from "../world/townAudio";
import type {
  TownDebugConfig,
  TownEnvironmentOverrides,
  WorldCallbacks,
  WorldHandle,
  WorldState,
} from "../world/types";

let instance: Phaser.Game | null = null;

export function createWorld(
  root: HTMLElement,
  initial: Player,
  npcs: Npc[],
  flags: string[],
  callbacks: WorldCallbacks,
  runtime?: WorldRuntime,
  reducedMotion = false,
  stageContext?: WorldStageContext,
): WorldHandle {
  if (instance) throw new Error("一个游戏会话只能创建一个世界实例");
  const sfx = new TownSfx();
  const state: WorldState = {
    drifting: false,
    driftStart: 0,
    destroyed: false,
    paused: false,
    reducedMotion,
    autoRun: true,
    npcs,
    flags,
    runtime: { building_access: runtime?.building_access, stageContext },
    pressed: new Set(),
    timeOverride: "auto",
    weatherOverride: "auto",
    debugConfig: {
      enabled: false,
      colliders: true,
      routes: true,
      anchors: true,
    },
    sfx,
  };
  const ambient = new Audio("/assets/pixel/bgm/track_01.mp3");
  ambient.loop = true;
  ambient.volume = 0.15;
  let scene: TownScene | undefined;
  const unbindKeyboard = bindWorldKeyboard(root, state, () => {
    void scene?.interact();
  });
  const Scene = createTownScene(initial, state, callbacks, (value) => {
    scene = value;
  });
  instance = new Phaser.Game({
    type: Phaser.AUTO,
    parent: root,
    width: root.clientWidth,
    height: root.clientHeight,
    backgroundColor: "#638054",
    pixelArt: true,
    roundPixels: true,
    banner: false,
    scene: [Scene],
    scale: { mode: Phaser.Scale.RESIZE, autoCenter: Phaser.Scale.CENTER_BOTH },
  });
  return {
    destroy() {
      state.destroyed = true;
      ambient.pause();
      ambient.src = "";
      sfx.destroy();
      unbindKeyboard();
      scene?.townHub?.destroy();
      callbacks.labels?.([]);
      callbacks.speech?.(null);
      callbacks.debugState?.(null);
      instance?.destroy(true);
      instance = null;
    },
    setWelcomeDrift(value) {
      state.drifting = value;
      state.driftStart = 0;
    },
    setReducedMotion(value) {
      state.reducedMotion = value;
      scene?.townHub?.setReducedMotion(value);
    },
    setAutoRun(value) {
      state.autoRun = value;
    },
    setEnvironmentOverrides(overrides: TownEnvironmentOverrides) {
      if (
        state.timeOverride === overrides.timeOverride &&
        state.weatherOverride === overrides.weatherOverride
      ) {
        return;
      }
      state.timeOverride = overrides.timeOverride;
      state.weatherOverride = overrides.weatherOverride;
      if (scene?.player) scene.refreshAtmosphere();
    },
    setDebugConfig(config: TownDebugConfig) {
      state.debugConfig = { ...config };
      scene?.townHub?.setDebugConfig(state.debugConfig);
      if (!config.enabled) callbacks.debugState?.(null);
    },
    setPaused(value) {
      state.paused = value;
      state.pressed.clear();
      if (scene) {
        scene.path = [];
        scene.pendingTarget = null;
        scene.townHub?.clearPath();
        if (value) {
          scene.travelTarget = null;
          scene.clearSpeech();
        }
        scene.refreshHint();
        scene.emitLabels(true);
        scene.emitSpeech(true);
        if (scene.player) callbacks.mapPosition?.(scene.mapPosition());
      }
    },
    setNpcs(value) {
      if (JSON.stringify(value) !== JSON.stringify(state.npcs)) {
        state.npcs = value;
        if (scene?.player && scene.mapKey !== "town_hub") {
          if (scene.queueCharacterSprites()) {
            scene.load.once("complete", () => {
              if (!state.destroyed) scene?.build();
            });
            scene.load.start();
          } else scene.build();
        }
      }
    },
    setFlags(value) {
      if (JSON.stringify(value) !== JSON.stringify(state.flags)) {
        state.flags = value;
        if (scene?.player) scene.refreshPortalMarkers();
      }
    },
    setRuntime(value) {
      if (JSON.stringify(value.building_access) !== JSON.stringify(state.runtime?.building_access)) {
        state.runtime = { ...state.runtime, building_access: value.building_access };
        if (scene?.player) scene.refreshPortalMarkers();
      }
    },
    setStageContext(stage) {
      const previous = state.runtime?.stageContext;
      state.runtime = { ...state.runtime, stageContext: stage };
      if (scene?.player && !scene.transitioning) {
        scene.townHub?.refreshStage(previous?.chapterId !== stage.chapterId || previous?.orderIndex !== stage.orderIndex);
        scene.refreshHint();
        scene.emitLabels(true);
      }
    },
    setPlayer(value) {
      if (!scene?.player || scene.transitioning) return;
      if (value.map_key !== scene.mapKey) {
        scene.changeMap(value);
        return;
      }
      const dist =
        Math.abs(value.tile_x - scene.tileX) +
        Math.abs(value.tile_y - scene.tileY);
      if (dist > 2) {
        scene.syncPlayerPosition(value);
      }
    },
    direction(key, down) {
      if (down) state.pressed.add(key);
      else state.pressed.delete(key);
    },
    interact() {
      void scene?.interact();
    },
    guide(request) {
      if (scene?.player) guideChapter(scene, state, request);
    },
    async travelChapter(options) {
      await scene?.travelChapter(options);
    },
    dismissSpeech() {
      scene?.clearSpeech();
    },
    mute(value) {
      sfx.setEnabled(!value);
      if (value) ambient.pause();
      else {
        void ambient
          .play()
          .catch(() =>
            callbacks.error("浏览器未允许播放音乐，请再次切换音乐选项。"),
          );
      }
    },
    setVolume(value) {
      const clamped = Number.isFinite(value)
        ? Math.min(1, Math.max(0, value))
        : 0.15;
      ambient.volume = clamped;
      sfx.setVolume(clamped);
    },
    getMapPosition() {
      return scene?.player ? scene.mapPosition() : undefined;
    },
  };
}
