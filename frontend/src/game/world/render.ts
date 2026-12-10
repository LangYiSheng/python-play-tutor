import Phaser from "phaser";
import type { GeneratedTiledMap } from "../../../../shared/world/chapterMap";
import { fromWorldCanvas } from "../pointerBoundary";
import {
  getWorldMap,
  mapCameraBounds,
  mapRenderBounds,
  mapTargets,
  portalAvailable,
  resolveWorldPortals,
  worldConfig,
} from "../config/worldConfig";
import { drawTileLayers } from "../config/worldRender";
import { lightingAt, resolveWeatherRain } from "./atmosphere";
import {
  hasMissingTownMetaTextures,
  queueTownMetaTextures,
  textureKey,
} from "./assets";
import {
  resolveSheetSprite,
  resolveStaticCroppedSprite,
  resolveStaticSprite,
} from "./atlasRuntime";
import { resolveActiveTownMap } from "./chapterMapRuntime";
import { CottageDecorController } from "./cottageDecor";
import { createEffectObjects, createLampGlow } from "./effects";
import { resolveEffectiveTimeOverride } from "./environment";
import {
  PlayerVisualsController,
  resolvePlayerTextureKey,
} from "./playerVisuals";
import { resolveSafeSpawn } from "./safeSpawn";
import { TownHubController } from "./townHub";
import { followPlayer } from "./transition/cinematic";
import type {
  MarketTownMeta,
  WorldCallbacks,
  WorldSceneSurface,
  WorldState,
} from "./types";

const DIRECTION_ROWS: Record<string, number> = {
  DOWN: 0,
  LEFT: 1,
  RIGHT: 2,
  UP: 3,
};

interface IndoorMarketNpcSpec {
  spriteKey: string;
  tileX: number;
  tileY: number;
  direction: "down" | "left" | "right" | "up";
  interactionId: string;
}

const INDOOR_MARKET_NPCS: Record<string, readonly IndoorMarketNpcSpec[]> = {
  market_tailor: [
    {
      spriteKey: "chara_22",
      tileX: 9,
      tileY: 5,
      direction: "down",
      interactionId: "market_tailor_counter",
    },
  ],
  market_academy: [
    {
      spriteKey: "chara_23",
      tileX: 5,
      tileY: 5,
      direction: "down",
      interactionId: "market_academy_library",
    },
    {
      spriteKey: "chara_25",
      tileX: 13,
      tileY: 5,
      direction: "down",
      interactionId: "market_academy_arena",
    },
  ],
};

function normalizeMarketTownMeta(
  raw: MarketTownMeta,
  runtime: WorldState["runtime"],
): MarketTownMeta {
  const cfg = getWorldMap("market_hub", runtime);
  return {
    ...raw,
    label: cfg.label,
    buildings: raw.buildings.map((b) => {
      const match = cfg.buildings.find((item) => item.id === b.id);
      if (!match) return b;
      return {
        ...b,
        label: match.label,
        purpose: match.purpose,
      };
    }),
  };
}

const buildSequenceByScene = new WeakMap<WorldSceneSurface, number>();

function ensureIndoorGroundTexture(
  scene: WorldSceneSurface,
  mapKey: string,
  runtime: WorldState["runtime"],
): string | null {
  const groundKey = `${mapKey}-ground`;
  if (scene.textures.exists(groundKey)) return groundKey;
  const data = scene.renderMaps.get(mapKey);
  if (!data) return null;
  const tilesetUrls = [...new Set(data.tilesets.map((ts) => ts.imageUrl))];
  if (tilesetUrls.some((url) => !scene.textures.exists(textureKey(url)))) return null;
  const config = getWorldMap(mapKey, runtime);
  const bounds = mapRenderBounds(config);
  const ground = scene.textures.createCanvas(
    groundKey,
    bounds.width * 16,
    bounds.height * 16,
  );
  if (!ground) throw new Error("无法创建地图纹理");
  try {
    const context = ground.getContext();
    context.translate(-bounds.x * 16, -bounds.y * 16);
    const images = new Map(
      tilesetUrls.map((url) => [
        url,
        scene.textures.get(textureKey(url)).getSourceImage() as HTMLImageElement,
      ]),
    );
    drawTileLayers(context, data, images);
    ground.refresh();
    return groundKey;
  } catch (error) {
    if (scene.textures.exists(groundKey)) {
      scene.textures.remove(groundKey);
    }
    throw error;
  }
}

export function scheduleMarketCottagePrewarm(
  scene: WorldSceneSurface,
  state: WorldState,
  delayMs = 180,
): void {
  if (
    state.destroyed ||
    scene.mapKey !== "market_hub" ||
    scene.textures.exists("market_cottage-ground") ||
    !scene.renderMaps.has("market_cottage")
  ) {
    return;
  }
  const runPrewarm = () => {
    if (
      state.destroyed ||
      scene.mapKey !== "market_hub" ||
      scene.textures.exists("market_cottage-ground")
    ) {
      return;
    }
    if (scene.transitioning) {
      // Wait for relocate/entrance animation to settle before prewarming.
      scheduleMarketCottagePrewarm(scene, state, 220);
      return;
    }
    const cottageData = scene.renderMaps.get("market_cottage");
    if (!cottageData) return;
    const urls = [...new Set(cottageData.tilesets.map((ts) => ts.imageUrl))];
    const images: HTMLImageElement[] = [];
    for (const url of urls) {
      const key = textureKey(url);
      if (!scene.textures.exists(key)) return;
      const source = scene.textures.get(key).getSourceImage() as
        | HTMLImageElement
        | undefined;
      if (source) images.push(source);
    }
    const bake = () => {
      if (
        state.destroyed ||
        scene.transitioning ||
        scene.mapKey !== "market_hub"
      ) {
        return;
      }
      try {
        ensureIndoorGroundTexture(scene, "market_cottage", state.runtime);
      } catch {
        // Best-effort idle prewarm; failed canvas is removed and entering will bake on demand.
      }
    };
    const decodes = images
      .map((img) =>
        typeof img.decode === "function" ? img.decode().catch(() => undefined) : null,
      )
      .filter((promise): promise is Promise<undefined> => promise !== null);
    if (decodes.length) {
      void Promise.all(decodes).then(bake);
    } else {
      bake();
    }
  };
  const timer = setTimeout(() => {
    state.lifetime?.removeEventListener("abort", cancel);
    runPrewarm();
  }, delayMs);
  const cancel = () => clearTimeout(timer);
  state.lifetime?.addEventListener("abort", cancel, { once: true });
}

export function buildWorld(
  scene: WorldSceneSurface,
  state: WorldState,
  callbacks: WorldCallbacks,
) {
  const buildSeq = (buildSequenceByScene.get(scene) ?? 0) + 1;
  buildSequenceByScene.set(scene, buildSeq);

  const isTownHub =
    scene.mapKey === "town_hub" &&
    Boolean(scene.townMeta) &&
    Boolean(scene.atlasManifest);
  const isMarketHub =
    scene.mapKey === "market_hub" &&
    Boolean(scene.marketMeta) &&
    Boolean(scene.atlasManifest);
  const isOutdoorTown = isTownHub || isMarketHub;

  let resolvedTown: ReturnType<typeof resolveActiveTownMap> | null = null;
  if (isTownHub && scene.townMeta && scene.atlasManifest) {
    const fixedTiledMap = scene.cache.json.get("world-map-town_hub") as
      | GeneratedTiledMap
      | undefined;
    if (fixedTiledMap) {
      resolvedTown = resolveActiveTownMap({
        chapterMap: state.runtime?.chapterMap,
        chapterOrderIndex: state.runtime?.stageContext?.orderIndex,
        chapterTitle: state.runtime?.stageContext?.title,
        manifest: scene.atlasManifest,
        fixedTownMeta: scene.townMeta,
        fixedTiledMap,
      });
    }
  } else if (isMarketHub && scene.marketMeta && scene.atlasManifest) {
    const fixedMarketMap = scene.cache.json.get("world-map-market_hub") as
      | GeneratedTiledMap
      | undefined;
    if (fixedMarketMap) {
      resolvedTown = {
        isProcedural: false,
        signature: "market_hub",
        townMeta: normalizeMarketTownMeta(scene.marketMeta, state.runtime),
        tiledMap: fixedMarketMap,
        compiled: null,
      };
    }
  }

  if (isOutdoorTown && resolvedTown && scene.atlasManifest) {
    const queued = queueTownMetaTextures(
      scene,
      resolvedTown.townMeta,
      scene.atlasManifest,
    );
    if (
      queued ||
      (scene.load.isLoading() &&
        hasMissingTownMetaTextures(
          scene,
          resolvedTown.townMeta,
          scene.atlasManifest,
        ))
    ) {
      const targetMapKey = scene.mapKey;
      scene.load.once("complete", () => {
        if (
          !state.destroyed &&
          buildSequenceByScene.get(scene) === buildSeq &&
          scene.mapKey === targetMapKey
        ) {
          scene.build();
        }
      });
      if (!scene.load.isLoading()) {
        scene.load.start();
      }
      return;
    }
  }

  scene.tweens.killAll();
  scene.playerVisuals?.destroy();
  scene.playerVisuals = null;
  scene.cottageDecor?.destroy();
  scene.cottageDecor = null;
  scene.townHub?.destroy();
  scene.townHub = null;
  scene.busy = false;
  // destroy() unregisters input and updates, and mutates the live display list.
  for (const child of scene.children.getChildren().slice()) child.destroy();
  scene.activeNpcs = [];
  scene.objects = [];
  scene.lampLights = [];
  scene.motes = [];
  scene.portalMarkers = [];
  scene.lastHint = "";
  scene.hintAt = 0;
  scene.trailKey = "";
  scene.focusTarget = null;
  scene.clickRipple = undefined;
  scene.pathTrail = undefined;
  scene.focusRing = undefined;
  scene.lastGlanceKey = "";
  scene.weatherDrawn = false;
  scene.raining = false;
  scene.lightingClock = Number.NEGATIVE_INFINITY;
  scene.lightStep = 0;
  callbacks.hint("");

  if (resolvedTown && scene.atlasManifest) {
    if (scene.mapKey === "town_hub") {
      state.runtime = {
        ...state.runtime,
        compiledMap: resolvedTown.compiled,
      };
    }
    const meta = resolvedTown.townMeta;
    const now = new Date();
    const raining = resolveWeatherRain(now, state.weatherOverride);
    scene.indoor = false;
    scene.width = meta.width;
    scene.height = meta.height;
    scene.collision = meta.navGrid.map((code) => (code === 9 ? 1 : 0));
    scene.objects = mapTargets(scene.mapKey, state.runtime).flatMap(
      (target) =>
        target.points?.map((point) => ({ ...target, ...point })) ?? [target],
    );
    scene.raining = raining;
    scene.atmosphere = lightingAt(now, {
      indoor: false,
      rain: raining,
      timeOverride: resolveEffectiveTimeOverride(state, false, meta.defaultTime),
    });

    const safe = resolveSafeSpawn(
      scene.position(),
      meta.width,
      meta.height,
      { x: meta.spawn.tileX, y: meta.spawn.tileY },
      (x, y) => meta.navGrid[y * meta.width + x] === 9,
      meta.navGrid,
    );
    if (safe.adjusted) {
      scene.tileX = safe.player.tile_x;
      scene.tileY = safe.player.tile_y;
    }

    const controller = new TownHubController(
      scene,
      state,
      callbacks,
      meta,
      scene.atlasManifest,
      resolvedTown.tiledMap,
      resolvedTown.signature,
    );
    scene.townHub = controller;
    scene.activeTownMapSig = resolvedTown.signature;
    controller.build();

    scene.cameras.main.removeBounds();
    scene.cameras.main.setBackgroundColor(scene.atmosphere.bgHex);
    followPlayer(scene);
    scene.resize();
    callbacks.mapPosition?.(scene.mapPosition());
    if (safe.adjusted) {
      scene.save();
    }
    scene.emitLabels(true);
    if (scene.mapKey === "market_hub") {
      scheduleMarketCottagePrewarm(scene, state);
    }
    return;
  }

  scene.activeTownMapSig = "";
  const config = getWorldMap(scene.mapKey, state.runtime);
  const indoor = mapCameraBounds(config) === null;
  scene.indoor = indoor;
  scene.width = config.width;
  scene.height = config.height;
  scene.objects = mapTargets(scene.mapKey, state.runtime).flatMap(
    (target) =>
      target.points?.map((point) => ({ ...target, ...point })) ?? [target],
  );
  const data = scene.renderMaps.get(scene.mapKey);
  if (!data) throw new Error("地图素材尚未准备好。");
  scene.collision = data.collision.slice();

  const now = new Date();
  const raining = !indoor && resolveWeatherRain(now, state.weatherOverride);
  scene.raining = raining;
  scene.atmosphere = lightingAt(now, {
    indoor,
    rain: raining,
    timeOverride: resolveEffectiveTimeOverride(state, indoor),
  });

  // Indoor maps (library / mayor_hall / workshop / arena): preserve classic grid room rendering
  // with crisp DOM labels (no pixelated Phaser.Text).
  const bounds = mapRenderBounds(config);
  const groundKey = ensureIndoorGroundTexture(scene, scene.mapKey, state.runtime);
  if (!groundKey) throw new Error("地图素材尚未准备好。");
  scene.add
    .image(bounds.x * 16, bounds.y * 16, groundKey)
    .setOrigin(0)
    .setDepth(-1000);

  for (const prop of data.props) {
    const resolved = prop.frame
      ? resolveStaticCroppedSprite(scene, prop.textureUrl, prop.frame)
      : resolveStaticSprite(scene, prop.textureUrl);
    if (!resolved) continue;
    const image = scene.add
      .image(prop.x, prop.y, resolved.key, resolved.frame)
      .setOrigin(0.5, 1)
      .setDepth(prop.depth);
    const light = createLampGlow(scene, prop);
    if (light) scene.lampLights.push(light);
    const building = config.buildings.find(
      (item) => item.object_name === prop.name,
    );
    if (building) {
      image.setInteractive({ useHandCursor: true });
      image.on(
        "pointerdown",
        fromWorldCanvas(scene.game.canvas, () => scene.approach(building.id)),
      );
    }
  }

  const portalMarkerRef = worldConfig.portal_marker
    ? resolveStaticSprite(scene, "portal-marker")
    : null;
  if (worldConfig.portal_marker && portalMarkerRef) {
    for (const target of scene.objects.filter((item) => item.portal)) {
      const marker = worldConfig.portal_marker;
      const angle: Record<string, number> = {
        up: 0,
        right: 90,
        down: 180,
        left: 270,
      };
      const arrow = scene.add
        .image(
          target.x * 16 + 8,
          target.y * 16 + 8,
          portalMarkerRef.key,
          portalMarkerRef.frame,
        )
        .setDisplaySize(marker.width, marker.height)
        .setAngle(angle[target.portal!.to.direction] ?? 0)
        .setAlpha(
          portalAvailable(target.portal!, state.flags, state.runtime)
            ? 0.92
            : 0.55,
        )
        // Floor exit indicator: above rugs/threshold/edit grid (<=0.85), below characters and pets (>=2.4).
        .setDepth(1);
      arrow.setInteractive({
        useHandCursor: true,
        hitArea: new Phaser.Geom.Rectangle(
          -arrow.width / 2,
          -arrow.height / 2,
          arrow.width * 2,
          arrow.height * 2,
        ),
        hitAreaCallback: Phaser.Geom.Rectangle.Contains,
      });
      arrow.on(
        "pointerdown",
        fromWorldCanvas(scene.game.canvas, () => scene.approach(target.id)),
      );
      scene.portalMarkers.push({ image: arrow, portal: target.portal! });
    }
  }

  const available = state.npcs.filter((n) => n.map_key === scene.mapKey);
  available.forEach((npc) => {
    const x = npc.tile_x;
    const y = npc.tile_y;
    const ref = resolveSheetSprite(scene, npc.sprite.url);
    if (!ref) return;
    const baseRow = Math.max(
      0,
      ["down", "left", "right", "up"].indexOf(npc.direction),
    );
    const frame = ref.frameOf(baseRow * 3 + 1);
    const shadow = scene.add
      .ellipse(x * 16 + 8, y * 16 + 11, 10, 3.5, 0x0a1712, 0.2)
      .setDepth(y + 2);
    const sprite = scene.add
      .sprite(x * 16 + 8, y * 16 + 12, ref.key, frame)
      .setOrigin(0.5, 1)
      .setDepth(y + 3)
      .setInteractive({ useHandCursor: true });
    sprite.on(
      "pointerdown",
      fromWorldCanvas(scene.game.canvas, () => scene.approach(npc.key)),
    );
    scene.activeNpcs.push({
      npc,
      sprite,
      homeX: x,
      homeY: y,
      baseRow,
      lastRow: baseRow,
      shadow,
    });
  });

  // Render friendly shopkeeper / academy mentor sprites in market indoor rooms
  const indoorMarketNpcs = INDOOR_MARKET_NPCS[scene.mapKey] ?? [];
  for (const spec of indoorMarketNpcs) {
    const ref = resolveSheetSprite(scene, spec.spriteKey);
    if (!ref) continue;
    const baseRow = Math.max(
      0,
      ["down", "left", "right", "up"].indexOf(spec.direction),
    );
    scene.add
      .ellipse(spec.tileX * 16 + 8, spec.tileY * 16 + 11, 10, 3.5, 0x0a1712, 0.2)
      .setDepth(spec.tileY + 2);
    const sp = scene.add
      .sprite(
        spec.tileX * 16 + 8,
        spec.tileY * 16 + 12,
        ref.key,
        ref.frameOf(baseRow * 3 + 1),
      )
      .setOrigin(0.5, 1)
      .setDepth(spec.tileY + 3)
      .setInteractive({ useHandCursor: true });
    sp.on(
      "pointerdown",
      fromWorldCanvas(scene.game.canvas, () => {
        if (!state.paused) scene.approach(spec.interactionId);
      }),
    );
  }

  // Real-time cottage furniture, trophies, and 3 north-wall code frames
  if (scene.mapKey === "market_cottage") {
    scene.cottageDecor = new CottageDecorController(
      scene,
      state,
      data.collision.slice(),
    );
    scene.cottageDecor.render(state.cottageDecor);
  }

  // Safe spawn check for indoor rooms too (e.g. if a saved point is somehow blocked)
  const roomEntry = resolveWorldPortals(state.runtime).find(
    (p) => p.to.map_key === scene.mapKey,
  )?.to;
  if (roomEntry) {
    const safeRoom = resolveSafeSpawn(
      scene.position(),
      scene.width,
      scene.height,
      { x: roomEntry.tile_x, y: roomEntry.tile_y },
      (x, y) => scene.blocked(x, y),
    );
    if (safeRoom.adjusted) {
      scene.tileX = safeRoom.player.tile_x;
      scene.tileY = safeRoom.player.tile_y;
    }
  }

  const playerTex = resolvePlayerTextureKey(scene, state.appearance);
  const playerRef = resolveSheetSprite(scene, playerTex);
  const startRow = DIRECTION_ROWS[scene.direction] ?? 0;
  const startFrame = startRow * 3 + 1;
  scene.player = scene.add
    .sprite(
      scene.tileX * 16 + 8,
      scene.tileY * 16 + 12,
      playerRef?.key ?? playerTex,
      playerRef ? playerRef.frameOf(startFrame) : startFrame,
    )
    .setOrigin(0.5, 1)
    .setDepth(scene.tileY + 3);
  scene.playerVisuals = new PlayerVisualsController(scene, state, true);
  scene.playerVisuals.attach();
  callbacks.mapPosition?.(scene.mapPosition());

  scene.shade = scene.add
    .rectangle(
      bounds.x * 16,
      bounds.y * 16,
      bounds.width * 16,
      bounds.height * 16,
      scene.atmosphere.shadeColor,
      scene.atmosphere.shadeAlpha,
    )
    .setOrigin(0)
    .setDepth(100)
    .setBlendMode(Phaser.BlendModes.MULTIPLY);
  scene.weather = scene.add.graphics().setDepth(101);
  scene.cameras.main.removeBounds();
  scene.cameras.main.setBackgroundColor(indoor ? "#142019" : "#324c36");
  scene.cameras.main.startFollow(
    scene.player,
    true,
    indoor ? 1 : 0.18,
    indoor ? 1 : 0.18,
    0,
    10,
  );
  scene.resize();
  createEffectObjects(scene, indoor);
  scene.cottageDecor?.attachEditorBridge();
  scene.emitLabels(true);
}
