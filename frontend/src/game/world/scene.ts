import Phaser from "phaser";
import type {
  CottageDecorState,
  MarketAppearance,
} from "../../shared/marketTypes";
import type { Npc, Player } from "../../shared/types";
import { findPath, isTextFocus } from "../pathfinding";
import { startedOnWorldCanvas } from "../pointerBoundary";
import {
  getWorldMap,
  mapCameraBounds,
  portalAvailable,
  resolveWorldPortals,
  withinWalkBounds,
  type WorldTarget,
} from "../config/worldConfig";
import type { RenderMap } from "../config/worldRender";
import { phaseLabel, type VillageLighting } from "./atmosphere";
import {
  ensureIndoorSprites,
  ensureMarketHubAssets,
  ensureTownHubAssets,
  preloadWorld,
  queueCharacterSprites,
  scheduleWorldIdlePrewarm,
} from "./assets";
import {
  ensureAllLoadedWorldAtlasFrames,
  setSheetSpriteFrame,
} from "./atlasRuntime";
import { getOrBuildChapterMapBundle } from "./chapterMapRuntime";
import type { CottageDecorController } from "./cottageDecor";
import { puffDust, showClickRipple, updateEffects } from "./effects";
import { applyCurrentAtmosphere, updateEnvironment } from "./environment";
import type { ChapterTravel } from "../../shared/types";
import { takeRelocation, travelChapter } from "./chapterTravel";
import { WorldInteractions } from "./interactions";
import type { PlayerVisualsController } from "./playerVisuals";
import {
  isMoveDownPressed,
  isMoveLeftPressed,
  isMoveRightPressed,
  isMoveUpPressed,
  isPaceModified,
} from "./keyboard";
import { buildWorld } from "./render";
import { resolveSafeSpawn } from "./safeSpawn";
import { projectSpeechBubble, speechDurationMs } from "./speechProjection";
import type { SrwAtlasManifest, TownMeta } from "./townMeta";
import type {
  ChapterTravelPreview,
  MarketTownMeta,
  PortalMarker,
  TownHubSurface,
  WorldCallbacks,
  WorldLabelAnchor,
  WorldLabelItem,
  WorldLight,
  WorldMote,
  WorldSceneSurface,
  WorldSpeechRequest,
  WorldState,
} from "./types";

import {
  registerActiveSceneSync,
  syncActiveCottageDecor,
  syncActivePlayerAppearance,
  triggerActivePetCelebration,
  unregisterActiveSceneSync,
} from "./activeSceneSync";
import type { PetCelebrationEvent } from "./petCopy";

export {
  syncActiveCottageDecor,
  syncActivePlayerAppearance,
  triggerActivePetCelebration,
};

const DIRECTION_ROWS: Record<string, number> = {
  DOWN: 0,
  LEFT: 1,
  RIGHT: 2,
  UP: 3,
};

const EMPTY_LIGHTING: VillageLighting = {
  shadeColor: 0x17233d,
  shadeAlpha: 0,
  glowAlpha: 0,
  dustAlpha: 0,
  fireflyAlpha: 0,
  phase: "day",
  veilColor: 0x000000,
  veilAlpha: 0,
  shadowCutoutAlpha: 0,
  skyTintColor: 0x000000,
  skyTintAlpha: 0,
  rainVeilColor: 0x354a5c,
  rainVeilAlpha: 0,
  lampGlow: 0,
  windowGlow: 0,
  petalAlpha: 0,
  bgHex: "#638054",
};

export function createTownScene(
  initial: Player,
  state: WorldState,
  callbacks: WorldCallbacks,
  ready: (scene: TownScene) => void,
) {
  class TownScene extends Phaser.Scene implements WorldSceneSurface {
    interactions: WorldInteractions = new WorldInteractions(
      this,
      state,
      callbacks,
    );
    player!: Phaser.GameObjects.Sprite;
    mapKey = initial.map_key;
    tileX = initial.tile_x;
    tileY = initial.tile_y;
    direction = (initial.direction ?? "down").toUpperCase();
    busy = false;
    path: { x: number; y: number }[] = [];
    collision: number[] = [];
    width = getWorldMap(initial.map_key, state.runtime).width;
    height = getWorldMap(initial.map_key, state.runtime).height;
    indoor = false;
    activeNpcs: {
      npc: Npc;
      sprite: Phaser.GameObjects.Sprite;
      homeX: number;
      homeY: number;
      baseRow: number;
      lastRow: number;
      shadow?: Phaser.GameObjects.Ellipse;
    }[] = [];
    shade!: Phaser.GameObjects.Rectangle;
    saveTimer = 0;
    pendingTarget: string | null = null;
    travelTarget: string | null = null;
    private approachTimer?: Phaser.Time.TimerEvent;
    objects: WorldTarget[] = [];
    transitioning = false;
    weather!: Phaser.GameObjects.Graphics;
    renderMaps = new Map<string, RenderMap>();
    queuedTextures = new Set<string>();
    atlasManifest: SrwAtlasManifest | null = null;
    townMeta: TownMeta | null = null;
    marketMeta: MarketTownMeta | null = null;
    townHub: TownHubSurface | null = null;
    playerVisuals: PlayerVisualsController | null = null;
    cottageDecor: CottageDecorController | null = null;
    activeTownMapSig = "";
    bakedTownSig = "";
    bakedTownSerial = 0;
    bakedTownTextureKeys: string[] = [];
    lastHint = "";
    atmosphere: VillageLighting = { ...EMPTY_LIGHTING };
    lightingClock = Number.NEGATIVE_INFINITY;
    lightStep = 0;
    weatherDrawn = false;
    raining = false;
    focusTarget: WorldTarget | null = null;
    hintAt = 0;
    trailKey = "";
    lastGlanceKey = "";
    lampLights: WorldLight[] = [];
    motes: WorldMote[] = [];
    portalMarkers: PortalMarker[] = [];
    playerShadow?: Phaser.GameObjects.Ellipse;
    focusRing?: Phaser.GameObjects.Ellipse;
    pathTrail?: Phaser.GameObjects.Graphics;
    clickRipple?: Phaser.GameObjects.Ellipse;
    private lastLabelsSig = "";
    private labelAnchorEpoch = 0;
    private lastLabelEpoch = -1;
    private lastLabelCamX = Number.NaN;
    private lastLabelCamY = Number.NaN;
    private lastLabelCamZoom = Number.NaN;
    private lastLabelCamW = -1;
    private lastLabelCamH = -1;
    private lastLabelPlayerX = Number.NaN;
    private lastLabelPlayerY = Number.NaN;
    private lastLabelStageChapterId = -2;
    private lastLabelStageBits = -1;
    private lastLabelNpcCount = -1;
    private lastLabelNpcCoords: number[] = [];
    private lastLabelObjCount = -1;
    private cachedPortalAnchors: WorldLabelAnchor[] | null = null;
    private cachedPortalObjRef: WorldTarget[] | null = null;
    private lastSpeechSig = "";
    private speechSeq = 0;
    private activeSpeech: {
      id: string;
      speaker?: string;
      text: string;
      kind: WorldSpeechRequest["kind"];
      wx: number;
      wy: number;
      expiresAt: number;
      follow?: () => { wx: number; wy: number } | null;
    } | null = null;
    private lastIndoorDebugAt = 0;

    constructor() {
      super("town");
    }

    preload() {
      preloadWorld(this, state, callbacks);
    }

    queueCharacterSprites(mapKey?: string) {
      return queueCharacterSprites(this, state, mapKey);
    }

    create() {
      ensureAllLoadedWorldAtlasFrames(this);
      // Phaser 3.87 processes removals before insertions. An interactive object
      // created and destroyed between frames must not be inserted afterwards.
      const input = this.input as Phaser.Input.InputPlugin & {
        pluginEvents: Phaser.Events.EventEmitter;
        _pendingInsertion: Phaser.GameObjects.GameObject[];
      };
      const discardDestroyedInputs = () => {
        for (let i = input._pendingInsertion.length - 1; i >= 0; i--) {
          if (!input._pendingInsertion[i]!.scene) input._pendingInsertion.splice(i, 1);
        }
      };
      input.pluginEvents.on(Phaser.Input.Events.PRE_UPDATE, discardDestroyedInputs);
      const pendingSync = registerActiveSceneSync(this);
      if (pendingSync.appearance !== undefined) {
        state.appearance = pendingSync.appearance;
      }
      if (pendingSync.cottageDecor !== undefined) {
        state.cottageDecor = pendingSync.cottageDecor;
      }
      if (pendingSync.petCelebration) {
        this.pendingPetCelebration = pendingSync.petCelebration;
      }
      const cleanupScene = () => {
        input.pluginEvents.off(Phaser.Input.Events.PRE_UPDATE, discardDestroyedInputs);
        this.playerVisuals?.destroy();
        this.playerVisuals = null;
        this.cottageDecor?.destroy();
        this.cottageDecor = null;
        unregisterActiveSceneSync(this);
      };
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanupScene);
      this.events.once(Phaser.Scenes.Events.DESTROY, cleanupScene);
      ready(this);
      const relocation = takeRelocation(state);
      if (relocation && relocation.map_key !== this.mapKey) {
        this.build();
        void this.prepareMapAssets(relocation)
          .then(() => {
            if (!state.destroyed && !this.transitioning) {
              this.changeMap(relocation);
            }
          })
          .catch((error) => {
            if (!state.destroyed) {
              callbacks.error(
                error instanceof Error ? error.message : "地图资源加载失败",
              );
            }
          });
      } else if (relocation) {
        this.changeMap(relocation);
      } else {
        this.build();
      }
      this.input.on(
        "pointerdown",
        (p: Phaser.Input.Pointer, objects: Phaser.GameObjects.GameObject[]) => {
          if (
            !startedOnWorldCanvas(p, this.game.canvas) ||
            state.paused ||
            this.transitioning || objects.length
          )
            return;
          const world = p.positionToCamera(
            this.cameras.main,
          ) as Phaser.Math.Vector2;
          const tileX = Math.floor(world.x / 16);
          const tileY = Math.floor(world.y / 16);
          this.pendingTarget = null;
          this.travelTarget = null;
          if (this.townHub) {
            this.townHub.clearPath();
            this.townHub.walkToTile(tileX, tileY, true);
            return;
          }
          showClickRipple(
            this,
            tileX,
            tileY,
            this.blocked(tileX, tileY),
            state.reducedMotion,
          );
          this.walkTo(tileX, tileY);
        },
      );
      this.scale.on("resize", () => this.resize());
      callbacks.progress(0.98, "正在对齐小镇镜头视角…");
      this.game.events.once("postrender", () => {
        callbacks.progress(1, "青松学镇准备就绪");
        const camera = this.cameras.main;
        callbacks.cameraReady?.({
          x: camera.worldView.x,
          y: camera.worldView.y,
          zoom: camera.zoom,
          map: this.mapKey,
        });
        this.emitLabels(true);
        scheduleWorldIdlePrewarm(this, state);
      });
    }

    private setPlayerFrame(frameIndex: number) {
      const texKey = this.playerVisuals?.textureKey ?? "chara_0";
      setSheetSpriteFrame(this, this.player, texKey, frameIndex);
    }

    build() {
      ensureAllLoadedWorldAtlasFrames(this);
      this.labelAnchorEpoch += 1;
      this.lastLabelEpoch = -1;
      this.lastLabelNpcCoords.length = 0;
      this.cachedPortalAnchors = null;
      this.cachedPortalObjRef = null;
      this.lastLabelsSig = "";
      this.clearSpeech();
      buildWorld(this, state, callbacks);
    }

    refreshAtmosphere() {
      this.lightingClock = Number.NEGATIVE_INFINITY;
      applyCurrentAtmosphere(this, state);
    }

    resize() {
      if (this.cottageDecor?.isEditMode()) {
        this.cottageDecor.onResize();
        return;
      }
      this.cameras.main.setZoom(
        Math.min(
          3,
          Math.max(
            1.5,
            Math.min(this.scale.width / 380, this.scale.height / 240),
          ),
        ),
      );
      const bounds = this.townHub
        ? this.townHub.meta.renderBounds
        : mapCameraBounds(getWorldMap(this.mapKey, state.runtime));
      const camera = this.cameras.main;
      if (bounds) {
        camera.setBounds(
          bounds.x * 16,
          bounds.y * 16,
          bounds.width * 16,
          bounds.height * 16,
        );
      } else {
        camera.removeBounds();
      }
      if (this.player) {
        camera.centerOn(
          this.player.x - camera.followOffset.x,
          this.player.y - camera.followOffset.y,
        );
      }
      this.emitLabels(true);
      this.emitSpeech(true);
    }

    blocked(x: number, y: number) {
      if (this.townHub) {
        const meta = this.townHub.meta;
        if (x < 0 || y < 0 || x >= meta.width || y >= meta.height) return true;
        return meta.navGrid[y * meta.width + x] === 9;
      }
      return (
        !withinWalkBounds(getWorldMap(this.mapKey, state.runtime), x, y) ||
        Boolean(this.collision[y * this.width + x]) ||
        this.activeNpcs.some((n) => n.homeX === x && n.homeY === y)
      );
    }

    walkTo(x: number, y: number) {
      if (state.paused || this.busy || this.transitioning || this.blocked(x, y))
        return;
      if (this.townHub) {
        this.townHub.walkToTile(x, y, false);
        return;
      }
      this.path = findPath(
        { x: this.tileX, y: this.tileY },
        { x, y },
        this.width,
        this.height,
        (a, b) => this.blocked(a, b),
      );
    }

    approach(key: string, preferredPoint?: { x: number; y: number }) {
      this.interactions.approach(key, preferredPoint);
    }

    nearbyTarget(preferredTarget?: string) {
      return this.interactions.nearbyTarget(preferredTarget);
    }

    refreshHint() {
      this.interactions.refreshHint();
    }

    interact(preferredTarget?: string) {
      return this.interactions.interact(preferredTarget);
    }

    travelChapter(options: ChapterTravel) {
      return travelChapter(this, state, callbacks, options);
    }

    async prepareMapAssets(player?: Player) {
      const targetMap = player?.map_key ?? this.mapKey;
      if (targetMap === "market_hub") {
        return ensureMarketHubAssets(this, state);
      }
      if (targetMap === "town_hub") {
        return ensureTownHubAssets(this, state);
      }
      return ensureIndoorSprites(this, state, targetMap);
    }

    private pendingAppearanceSync = false;
    private pendingCottageDecorSync = false;
    private pendingPetCelebration: PetCelebrationEvent | null = null;

    setPlayerAppearance(appearance: MarketAppearance | null) {
      state.appearance = appearance;
      if (state.destroyed || !this.player) return;
      if (this.transitioning) {
        this.pendingAppearanceSync = true;
        return;
      }
      this.pendingAppearanceSync = false;
      this.playerVisuals?.applyAppearance(appearance);
    }

    setCottageDecor(decor: CottageDecorState | null) {
      this.refreshCottageDecor(decor);
    }

    refreshCottageDecor(decor: CottageDecorState | null) {
      state.cottageDecor = decor;
      if (state.destroyed) return;
      if (this.transitioning) {
        this.pendingCottageDecorSync = true;
        return;
      }
      this.pendingCottageDecorSync = false;
      if (this.mapKey !== "market_cottage") return;
      this.cottageDecor?.render(decor);
    }

    triggerPetCelebration(event: PetCelebrationEvent) {
      if (state.destroyed) return;
      if (this.transitioning || state.paused || !this.playerVisuals) {
        this.pendingPetCelebration = event;
        return;
      }
      this.pendingPetCelebration = null;
      if (!this.playerVisuals.celebrate(event)) {
        this.pendingPetCelebration = event;
      }
    }

    flushPendingVisualSync() {
      if (state.destroyed || this.transitioning) return;
      if (this.pendingAppearanceSync) {
        this.pendingAppearanceSync = false;
        if (this.player) {
          this.playerVisuals?.applyAppearance(state.appearance ?? null);
        }
      }
      if (this.pendingCottageDecorSync) {
        this.pendingCottageDecorSync = false;
        if (this.mapKey === "market_cottage") {
          this.cottageDecor?.render(state.cottageDecor ?? null);
        }
      }
      if (this.pendingPetCelebration && !state.paused && this.playerVisuals) {
        const queued = this.pendingPetCelebration;
        this.pendingPetCelebration = null;
        this.playerVisuals.celebrate(queued);
      }
    }

    waitForRender(frames = 2): Promise<void> {
      const needed = Math.max(1, Math.trunc(frames));
      return new Promise<void>((resolve) => {
        if (state.destroyed || !this.game?.events) {
          resolve();
          return;
        }
        let count = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          state.lifetime?.removeEventListener("abort", finish);
          this.events?.off(Phaser.Scenes.Events.DESTROY, finish);
          this.game?.events?.off(Phaser.Core.Events.POST_RENDER, onPostRender);
          this.events?.off(Phaser.Scenes.Events.SHUTDOWN, finish);
          resolve();
        };
        const onPostRender = () => {
          count += 1;
          if (count >= needed) finish();
        };
        state.lifetime?.addEventListener("abort", finish, { once: true });
        this.events.once(Phaser.Scenes.Events.DESTROY, finish);
        this.game.events.on(Phaser.Core.Events.POST_RENDER, onPostRender);
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, finish);
      });
    }

    prewarmChapterBundle(p: NonNullable<ChapterTravelPreview["prewarm"]>): void {
      if (state.destroyed || !this.atlasManifest) return;
      try {
        getOrBuildChapterMapBundle(
          {
            chapterId: p.chapterId,
            mapRevision: p.mapRevision,
            chapterIndex: p.orderIndex >= 2 ? p.orderIndex : 2,
            chapterTitle: p.title,
            config: p.config,
          },
          this.atlasManifest,
        );
      } catch {
        // Best-effort prewarm while fully covered; ignore any error.
      }
    }

    changeMap(player: Player, fade = false) {
      if (this.approachTimer) {
        this.time.removeEvent(this.approachTimer);
        this.approachTimer = undefined;
      }
      this.mapKey = player.map_key;
      this.tileX = player.tile_x;
      this.tileY = player.tile_y;
      this.direction = player.direction.toUpperCase();
      this.path = [];
      this.pendingTarget = null;
      this.build();
      if (fade && !state.reducedMotion && !state.destroyed) {
        this.cameras.main.fadeIn(140, 6, 12, 10);
      }
      if (this.travelTarget) {
        const finalTarget = this.travelTarget;
        this.approachTimer = this.time.delayedCall(200, () => {
          this.approachTimer = undefined;
          if (this.travelTarget === finalTarget) this.approach(finalTarget);
        });
      }
    }

    syncPlayerPosition(player: Player) {
      if (!this.player) return;
      this.path = [];
      this.pendingTarget = null;
      this.travelTarget = null;
      this.busy = false;
      this.tweens.killTweensOf(this.player);

      if (this.townHub) {
        const meta = this.townHub.meta;
        const safe = resolveSafeSpawn(
          player,
          meta.width,
          meta.height,
          { x: meta.spawn.tileX, y: meta.spawn.tileY },
          (x, y) => meta.navGrid[y * meta.width + x] === 9,
          meta.navGrid,
        );
        this.townHub.syncPlayer(
          safe.player.tile_x,
          safe.player.tile_y,
          safe.player.direction,
        );
        if (safe.adjusted) this.save();
      } else {
        const roomEntry = resolveWorldPortals(state.runtime).find(
          (p) => p.to.map_key === this.mapKey,
        )?.to;
        const safe = roomEntry
          ? resolveSafeSpawn(
              player,
              this.width,
              this.height,
              { x: roomEntry.tile_x, y: roomEntry.tile_y },
              (x, y) => this.blocked(x, y),
            )
          : { player, adjusted: false };
        this.tileX = safe.player.tile_x;
        this.tileY = safe.player.tile_y;
        this.direction = safe.player.direction.toUpperCase();
        const row = DIRECTION_ROWS[this.direction] ?? 0;
        this.player.setPosition(this.tileX * 16 + 8, this.tileY * 16 + 12);
        const nextDepth = this.tileY + 3;
        if (this.player.depth !== nextDepth) {
          this.player.setDepth(nextDepth);
        }
        this.player.anims.timeScale = 1;
        this.player.anims.stop();
        this.setPlayerFrame(row * 3 + 1);
        this.playerVisuals?.resetTrail();
        this.cameras.main.centerOn(this.player.x, this.player.y - 10);
        callbacks.mapPosition?.(this.mapPosition());
        if (safe.adjusted) this.save();
      }
      this.emitLabels(true);
      this.emitSpeech(true);
    }

    beginMapTransition() {
      this.clearSpeech();
      if (state.reducedMotion || state.destroyed) return;
      this.cameras.main.fadeOut(90, 6, 12, 10);
    }

    abortMapTransition() {
      if (state.reducedMotion || state.destroyed) return;
      this.cameras.main.fadeIn(120, 6, 12, 10);
    }

    refreshPortalMarkers() {
      this.labelAnchorEpoch += 1;
      for (const marker of this.portalMarkers) {
        marker.image.setAlpha(
          portalAvailable(marker.portal, state.flags, state.runtime)
            ? 0.92
            : 0.55,
        );
      }
      this.lastHint = "";
      this.refreshHint();
    }

    position(): Player {
      return {
        map_key: this.mapKey,
        tile_x: this.tileX,
        tile_y: this.tileY,
        direction: this.direction.toLowerCase(),
      };
    }

    mapPosition(): Player {
      if (this.transitioning) return this.position();
      return {
        map_key: this.mapKey,
        tile_x: this.player.x / 16 - 0.5,
        tile_y: this.player.y / 16 - 0.75,
        direction: this.direction.toLowerCase(),
      };
    }

    save() {
      if (!this.transitioning) callbacks.position(this.position());
    }

    showSpeech(request: WorldSpeechRequest) {
      if (!callbacks.speech) {
        callbacks.notice?.(
          request.speaker ? `${request.speaker}：${request.text}` : request.text,
        );
        return;
      }
      const duration = request.durationMs ?? speechDurationMs(request.text);
      const id = `speech-${++this.speechSeq}`;
      this.activeSpeech = {
        id,
        speaker: request.speaker,
        text: request.text,
        kind: request.kind,
        wx: request.wx,
        wy: request.wy,
        expiresAt: this.time.now + duration,
        follow: request.follow,
      };
      this.emitSpeech(true);
    }

    clearSpeech() {
      this.activeSpeech = null;
      if (this.lastSpeechSig !== "") {
        this.lastSpeechSig = "";
        callbacks.speech?.(null);
      }
    }

    emitSpeech(force = false) {
      if (!callbacks.speech) return;
      const speech = this.activeSpeech;
      if (!speech || state.paused || this.transitioning || !this.player) {
        if (force || this.lastSpeechSig !== "") {
          this.lastSpeechSig = "";
          callbacks.speech(null);
        }
        return;
      }
      if (this.time.now >= speech.expiresAt) {
        this.clearSpeech();
        return;
      }
      if (speech.follow) {
        const next = speech.follow();
        if (!next) {
          this.clearSpeech();
          return;
        }
        speech.wx = next.wx;
        speech.wy = next.wy;
      }
      if (Math.hypot(this.player.x - speech.wx, this.player.y - speech.wy) > 220) {
        this.clearSpeech();
        return;
      }
      const cam = this.cameras.main;
      if (!cam || cam.width <= 0 || cam.height <= 0) return;
      const bubble = projectSpeechBubble(
        {
          id: speech.id,
          speaker: speech.speaker,
          text: speech.text,
          kind: speech.kind,
          wx: speech.wx,
          wy: speech.wy,
        },
        {
          viewX: cam.worldView.x,
          viewY: cam.worldView.y,
          zoom: cam.zoom,
          width: cam.width,
          height: cam.height,
        },
      );
      const sig = bubble
        ? `${bubble.id}:${bubble.screenX},${bubble.screenY},${bubble.tailOffsetX}`
        : "";
      if (force || sig !== this.lastSpeechSig) {
        this.lastSpeechSig = sig;
        callbacks.speech(bubble);
      }
    }

    emitLabels(force = false) {
      if (!callbacks.labels) return;
      if (state.paused || this.transitioning || !this.player) {
        this.lastLabelEpoch = -1;
        if (force || this.lastLabelsSig !== "") {
          this.lastLabelsSig = "";
          callbacks.labels([]);
        }
        return;
      }

      const cam = this.cameras.main;
      if (!cam || cam.width <= 0 || cam.height <= 0) return;

      const stage = state.runtime?.stageContext;
      const stageChapterId = stage?.chapterId ?? -1;
      const stageBits =
        (stage?.hasPrev ? 1 : 0) |
        (stage?.hasNext ? 2 : 0) |
        (stage?.exitUnlocked ? 4 : 0);

      let indoorNpcsUnchanged = true;
      if (!this.townHub) {
        if (this.lastLabelNpcCoords.length !== this.activeNpcs.length * 2) {
          indoorNpcsUnchanged = false;
        } else {
          for (let i = 0; i < this.activeNpcs.length; i++) {
            const sprite = this.activeNpcs[i]!.sprite;
            if (
              this.lastLabelNpcCoords[i * 2] !== sprite.x ||
              this.lastLabelNpcCoords[i * 2 + 1] !== sprite.y
            ) {
              indoorNpcsUnchanged = false;
              break;
            }
          }
        }
      }

      if (
        !force &&
        indoorNpcsUnchanged &&
        this.lastLabelEpoch === this.labelAnchorEpoch &&
        this.lastLabelCamX === cam.worldView.x &&
        this.lastLabelCamY === cam.worldView.y &&
        this.lastLabelCamZoom === cam.zoom &&
        this.lastLabelCamW === cam.width &&
        this.lastLabelCamH === cam.height &&
        this.lastLabelPlayerX === this.player.x &&
        this.lastLabelPlayerY === this.player.y &&
        this.lastLabelStageChapterId === stageChapterId &&
        this.lastLabelStageBits === stageBits &&
        this.lastLabelNpcCount === this.activeNpcs.length &&
        this.lastLabelObjCount === this.objects.length
      ) {
        return;
      }

      this.lastLabelEpoch = this.labelAnchorEpoch;
      this.lastLabelCamX = cam.worldView.x;
      this.lastLabelCamY = cam.worldView.y;
      this.lastLabelCamZoom = cam.zoom;
      this.lastLabelCamW = cam.width;
      this.lastLabelCamH = cam.height;
      this.lastLabelPlayerX = this.player.x;
      this.lastLabelPlayerY = this.player.y;
      this.lastLabelStageChapterId = stageChapterId;
      this.lastLabelStageBits = stageBits;
      this.lastLabelNpcCount = this.activeNpcs.length;
      this.lastLabelObjCount = this.objects.length;
      if (!this.townHub) {
        this.lastLabelNpcCoords.length = this.activeNpcs.length * 2;
        for (let i = 0; i < this.activeNpcs.length; i++) {
          const sprite = this.activeNpcs[i]!.sprite;
          this.lastLabelNpcCoords[i * 2] = sprite.x;
          this.lastLabelNpcCoords[i * 2 + 1] = sprite.y;
        }
      } else if (this.lastLabelNpcCoords.length > 0) {
        this.lastLabelNpcCoords.length = 0;
      }

      let anchors: WorldLabelAnchor[];
      if (this.townHub) {
        anchors = this.townHub.getLabelAnchors();
      } else {
        if (
          this.cachedPortalObjRef !== this.objects ||
          !this.cachedPortalAnchors
        ) {
          this.cachedPortalObjRef = this.objects;
          this.cachedPortalAnchors = this.objects
            .filter(
              (o) =>
                o.portal ||
                (o.kind === "object" && !o.building && o.id !== "market_cottage_decor"),
            )
            .map((o) => ({
              id: o.portal ? `portal-${o.id}` : `obj-${o.id}`,
              text: o.portal ? o.portal.label : o.label,
              kind: o.portal ? ("portal" as const) : ("npc" as const),
              wx: o.x * 16 + 8,
              wy: o.portal ? o.y * 16 - 4 : o.y * 16 - 14,
              targetKey: o.id,
            }));
        }
        anchors = [
          ...this.activeNpcs.map((item) => ({
            id: `npc-${item.npc.key}`,
            text: item.npc.name,
            kind: "npc" as const,
            wx: item.sprite.x,
            wy: item.sprite.y - 22,
            targetKey: item.npc.key,
            near:
              Math.hypot(
                this.player.x - item.sprite.x,
                this.player.y - item.sprite.y,
              ) <= 44,
          })),
          ...this.cachedPortalAnchors,
        ];
      }

      const projected: WorldLabelItem[] = [];
      for (const anchor of anchors) {
        const screenX = Math.round((anchor.wx - cam.worldView.x) * cam.zoom * 2) / 2;
        const screenY = Math.round((anchor.wy - cam.worldView.y) * cam.zoom * 2) / 2;
        if (
          screenX < -60 ||
          screenX > cam.width + 60 ||
          screenY < -30 ||
          screenY > cam.height + 40
        ) {
          continue;
        }
        projected.push({
          id: anchor.id,
          text: anchor.text,
          kind: anchor.kind,
          screenX,
          screenY,
          targetKey: anchor.targetKey,
          accent: anchor.accent,
          near: anchor.near,
        });
      }

      const sig = projected
        .map((p) => `${p.id}:${p.text}:${p.screenX},${p.screenY},${p.near ? 1 : 0}`)
        .join("|");
      if (force || sig !== this.lastLabelsSig) {
        this.lastLabelsSig = sig;
        callbacks.labels(projected);
      }
    }

    glanceAtPlayer() {
      const key = `${this.tileX},${this.tileY}`;
      if (key === this.lastGlanceKey) return;
      this.lastGlanceKey = key;
      for (const item of this.activeNpcs) {
        const dx = this.tileX - item.homeX;
        const dy = this.tileY - item.homeY;
        const near = Math.abs(dx) + Math.abs(dy) <= 4;
        const row = near
          ? Math.abs(dx) >= Math.abs(dy)
            ? dx > 0
              ? 2
              : 1
            : dy > 0
              ? 0
              : 3
          : item.baseRow;
        if (row !== item.lastRow) {
          item.lastRow = row;
          setSheetSpriteFrame(this, item.sprite, item.npc.sprite.url, row * 3 + 1);
        }
      }
    }

    override update(time: number, delta: number) {
      if (!this.player) return;
      updateEnvironment(this, state, time);

      if (this.townHub) {
        this.townHub.update(time, delta);
        if (!state.paused && time - this.hintAt >= 100) {
          this.hintAt = time;
          this.refreshHint();
        }
        this.emitLabels();
        this.emitSpeech();
        return;
      }

      // Indoor maps: classic tile-grid movement + effects + debug telemetry if enabled
      updateEffects(this, state, time);
      this.playerVisuals?.update(delta);
      this.cottageDecor?.update(time);
      if (!state.paused && time - this.hintAt >= 100) {
        this.hintAt = time;
        this.refreshHint();
      }
      if (state.debugConfig.enabled && time - this.lastIndoorDebugAt >= 160) {
        this.lastIndoorDebugAt = time;
        callbacks.debugState?.({
          mapKey: this.mapKey,
          tileX: this.tileX,
          tileY: this.tileY,
          px: Math.round(this.player.x),
          py: Math.round(this.player.y),
          zoom: this.cameras.main.zoom.toFixed(2),
          district: getWorldMap(this.mapKey, state.runtime).label,
          phaseLabel: phaseLabel(this.atmosphere.phase),
          raining: false,
        });
      }
      this.emitLabels();
      this.emitSpeech();

      if (state.paused || isTextFocus(document.activeElement)) {
        this.path = [];
        this.player.anims.timeScale = 1;
        this.player.anims.stop();
        const row = DIRECTION_ROWS[this.direction] ?? 0;
        this.setPlayerFrame(row * 3 + 1);
        return;
      }
      if (this.busy || this.transitioning) return;
      this.glanceAtPlayer();
      let dx = 0;
      let dy = 0;
      if (isMoveUpPressed(state)) dy = -1;
      else if (isMoveDownPressed(state)) dy = 1;
      else if (isMoveLeftPressed(state)) dx = -1;
      else if (isMoveRightPressed(state)) dx = 1;
      const manualInput = dx !== 0 || dy !== 0;
      if (manualInput) {
        this.path = [];
        this.pendingTarget = null;
        this.travelTarget = null;
      } else {
        const next = this.path.shift();
        if (next) {
          dx = next.x - this.tileX;
          dy = next.y - this.tileY;
        }
      }
      if (!dx && !dy) {
        this.player.anims.timeScale = 1;
        this.player.anims.stop();
        const row = DIRECTION_ROWS[this.direction] ?? 0;
        this.setPlayerFrame(row * 3 + 1);
        if (this.pendingTarget) {
          const target = this.pendingTarget;
          this.pendingTarget = null;
          void this.interact(target);
        }
        return;
      }
      const paceModified = isPaceModified(state);
      const sprinting = !manualInput ? true : state.autoRun ? !paceModified : paceModified;
      this.direction =
        dy < 0 ? "UP" : dy > 0 ? "DOWN" : dx < 0 ? "LEFT" : "RIGHT";
      const row = DIRECTION_ROWS[this.direction]!;
      if (this.blocked(this.tileX + dx, this.tileY + dy)) {
        this.player.anims.timeScale = 1;
        this.player.anims.stop();
        this.setPlayerFrame(row * 3 + 1);
        return;
      }
      this.tileX += dx;
      this.tileY += dy;
      this.busy = true;
      puffDust(this, this.tileX, this.tileY, state.reducedMotion);
      this.player.anims.timeScale = sprinting ? 1.25 : 1;
      const indoorPrefix = this.playerVisuals?.indoorAnimPrefix ?? "chara_0-";
      this.player.play(`${indoorPrefix}${row}`, true);
      const nextDepth = this.tileY + 3;
      if (this.player.depth !== nextDepth) {
        this.player.setDepth(nextDepth);
      }
      this.tweens.add({
        targets: this.player,
        x: this.tileX * 16 + 8,
        y: this.tileY * 16 + 12,
        duration: sprinting ? 96 : 130,
        onComplete: () => {
          callbacks.mapPosition?.(this.mapPosition());
          this.busy = false;
        },
      });
    }
  }

  return TownScene;
}

export type TownScene = InstanceType<ReturnType<typeof createTownScene>>;
