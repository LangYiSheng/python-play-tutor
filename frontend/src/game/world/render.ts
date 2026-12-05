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
import { drawTileLayers, mapTextureUrls } from "../config/worldRender";
import { lightingAt, resolveWeatherRain } from "./atmosphere";
import {
  hasMissingTownMetaTextures,
  queueTownMetaTextures,
  textureKey,
} from "./assets";
import { resolveActiveTownMap } from "./chapterMapRuntime";
import { createEffectObjects, createLampGlow } from "./effects";
import { resolveEffectiveTimeOverride } from "./environment";
import { resolveSafeSpawn } from "./safeSpawn";
import { TownHubController } from "./townHub";
import { followPlayer } from "./transition/cinematic";
import type { WorldCallbacks, WorldSceneSurface, WorldState } from "./types";

const buildSequenceByScene = new WeakMap<WorldSceneSurface, number>();

export function buildWorld(
  scene: WorldSceneSurface,
  state: WorldState,
  callbacks: WorldCallbacks,
) {
  const buildSeq = (buildSequenceByScene.get(scene) ?? 0) + 1;
  buildSequenceByScene.set(scene, buildSeq);

  const isOutdoorTown =
    scene.mapKey === "town_hub" &&
    Boolean(scene.townMeta) &&
    Boolean(scene.atlasManifest);
  let resolvedTown: ReturnType<typeof resolveActiveTownMap> | null = null;
  if (isOutdoorTown && scene.townMeta && scene.atlasManifest) {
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
        scene.load.once("complete", () => {
          if (
            !state.destroyed &&
            buildSequenceByScene.get(scene) === buildSeq &&
            scene.mapKey === "town_hub"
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
  }

  scene.tweens.killAll();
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
    state.runtime = {
      ...state.runtime,
      compiledMap: resolvedTown.compiled,
    };
    const meta = resolvedTown.townMeta;
    const now = new Date();
    const raining = resolveWeatherRain(now, state.weatherOverride);
    scene.indoor = false;
    scene.width = meta.width;
    scene.height = meta.height;
    scene.collision = meta.navGrid.map((code) => (code === 9 ? 1 : 0));
    scene.objects = mapTargets("town_hub", state.runtime).flatMap(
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
  scene.collision = data.collision;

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
  const groundKey = `${scene.mapKey}-ground`;
  if (!scene.textures.exists(groundKey)) {
    const ground = scene.textures.createCanvas(
      groundKey,
      bounds.width * 16,
      bounds.height * 16,
    );
    if (!ground) throw new Error("无法创建地图纹理");
    const context = ground.getContext();
    context.translate(-bounds.x * 16, -bounds.y * 16);
    const images = new Map(
      mapTextureUrls(data).map((url) => [
        url,
        scene.textures
          .get(textureKey(url))
          .getSourceImage() as HTMLImageElement,
      ]),
    );
    drawTileLayers(context, data, images);
    ground.refresh();
  }
  scene.add
    .image(bounds.x * 16, bounds.y * 16, groundKey)
    .setOrigin(0)
    .setDepth(-1000);

  for (const prop of data.props) {
    const key = textureKey(prop.textureUrl);
    const texture = scene.textures.get(key);
    const frameKey = prop.frame
      ? `crop:${prop.frame.x}:${prop.frame.y}:${prop.frame.width}:${prop.frame.height}`
      : undefined;
    if (prop.frame && frameKey && !texture.has(frameKey)) {
      texture.add(
        frameKey,
        0,
        prop.frame.x,
        prop.frame.y,
        prop.frame.width,
        prop.frame.height,
      );
    }
    const image = scene.add
      .image(prop.x, prop.y, key, frameKey)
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

  if (worldConfig.portal_marker && scene.textures.exists("portal-marker")) {
    for (const target of scene.objects.filter((item) => item.portal)) {
      const marker = worldConfig.portal_marker;
      const angle: Record<string, number> = {
        up: 0,
        right: 90,
        down: 180,
        left: 270,
      };
      const arrow = scene.add
        .image(target.x * 16 + 8, target.y * 16 + 8, "portal-marker")
        .setDisplaySize(marker.width, marker.height)
        .setAngle(angle[target.portal!.to.direction] ?? 0)
        .setAlpha(
          portalAvailable(target.portal!, state.flags, state.runtime)
            ? 0.92
            : 0.55,
        )
        .setDepth(target.y + 4);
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
    const texture = textureKey(npc.sprite.url);
    if (!scene.textures.exists(texture)) return;
    const baseRow = Math.max(
      0,
      ["down", "left", "right", "up"].indexOf(npc.direction),
    );
    const frame = baseRow * 3 + 1;
    const shadow = scene.add
      .ellipse(x * 16 + 8, y * 16 + 11, 10, 3.5, 0x0a1712, 0.2)
      .setDepth(y + 2);
    const sprite = scene.add
      .sprite(x * 16 + 8, y * 16 + 12, texture, frame)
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

  scene.player = scene.add
    .sprite(scene.tileX * 16 + 8, scene.tileY * 16 + 12, "chara_0", 1)
    .setOrigin(0.5, 1)
    .setDepth(scene.tileY + 3);
  callbacks.mapPosition?.(scene.mapPosition());
  for (const name of ["chara_0"]) {
    for (let d = 0; d < 4; d++) {
      const key = `${name}-${d}`;
      if (!scene.anims.exists(key)) {
        scene.anims.create({
          key,
          frames: scene.anims.generateFrameNumbers(name, {
            start: d * 3,
            end: d * 3 + 2,
          }),
          frameRate: 8,
          repeat: -1,
        });
      }
    }
  }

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
  scene.emitLabels(true);
}
