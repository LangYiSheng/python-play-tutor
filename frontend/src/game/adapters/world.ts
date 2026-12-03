import Phaser from "phaser";
import type { Npc, Player, World } from "../../shared/types";
import { chapterMapSignature } from "../world/chapterMapRuntime";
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
    runtime: {
      building_access: runtime?.building_access,
      chapterMap: runtime?.chapterMap ?? null,
      compiledMap:
        runtime?.compiledMap ??
        (runtime?.chapterMap?.map_mode === "procedural"
          ? runtime.chapterMap.map_compiled ?? null
          : null),
      stageContext,
    },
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
      if (scene?.bakedTownTextureKeys?.length && scene.textures) {
        for (const key of scene.bakedTownTextureKeys) {
          if (scene.textures.exists(key)) scene.textures.remove(key);
        }
        scene.bakedTownTextureKeys = [];
      }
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
      const accessChanged =
        value.building_access !== undefined &&
        JSON.stringify(value.building_access) !==
          JSON.stringify(state.runtime?.building_access);
      const nextChapterMap =
        value.chapterMap !== undefined
          ? value.chapterMap
          : state.runtime?.chapterMap;
      const nextCompiled =
        value.compiledMap !== undefined
          ? value.compiledMap
          : value.chapterMap !== undefined
            ? value.chapterMap?.map_mode === "procedural"
              ? value.chapterMap.map_compiled ?? null
              : null
            : state.runtime?.compiledMap;
      const chapterMapChanged =
        chapterMapSignature(nextChapterMap) !==
        chapterMapSignature(state.runtime?.chapterMap);
      if (
        !accessChanged &&
        !chapterMapChanged &&
        nextCompiled === state.runtime?.compiledMap
      ) {
        return;
      }
      state.runtime = {
        ...state.runtime,
        building_access:
          value.building_access !== undefined
            ? value.building_access
            : state.runtime?.building_access,
        chapterMap: nextChapterMap,
        compiledMap: nextCompiled,
      };
      if (accessChanged && scene?.player) scene.refreshPortalMarkers();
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
      const nextSig = chapterMapSignature(state.runtime?.chapterMap);
      const needsOutdoorRebuild =
        value.map_key === "town_hub" &&
        scene.mapKey === "town_hub" &&
        scene.activeTownMapSig !== "" &&
        nextSig !== scene.activeTownMapSig;
      if (value.map_key !== scene.mapKey || needsOutdoorRebuild) {
        void (scene.prepareMapAssets?.(value) ?? Promise.resolve()).then(() => {
          if (!state.destroyed && scene && !scene.transitioning) {
            scene.changeMap(value);
          }
        });
        return;
      }
      const dist =
        Math.abs(value.tile_x - scene.tileX) +
        Math.abs(value.tile_y - scene.tileY);
      if (dist > 2) {
        scene.syncPlayerPosition(value);
      }
    },
    async relocateWorld(world: World) {
      state.flags = world.flags;
      state.npcs = world.npcs;
      state.runtime = {
        ...state.runtime,
        building_access: world.building_access,
        chapterMap: world.chapter_map ?? null,
        compiledMap:
          world.chapter_map?.map_mode === "procedural"
            ? world.chapter_map.map_compiled ?? null
            : null,
      };
      if (!scene?.player || state.destroyed) return;
      const alreadyTransitioning = scene.transitioning;
      scene.transitioning = true;
      state.pressed.clear();
      scene.path = [];
      scene.pendingTarget = null;
      scene.travelTarget = null;
      scene.townHub?.clearPath();
      scene.clearSpeech();
      try {
        if (!alreadyTransitioning && !state.reducedMotion) {
          scene.beginMapTransition();
          await new Promise<void>((resolve) => window.setTimeout(resolve, 150));
        }
        if (state.destroyed) return;
        await scene.prepareMapAssets?.(world.player);
        if (state.destroyed) return;
        scene.changeMap(world.player, !alreadyTransitioning);
      } finally {
        if (!alreadyTransitioning) {
          scene.transitioning = false;
          state.pressed.clear();
          if (!state.destroyed && scene?.player) {
            scene.refreshHint();
            scene.emitLabels(true);
          }
        }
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
