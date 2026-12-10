import Phaser from "phaser";
import { lookupAtlasImage } from "../../../../shared/world/worldAtlas";
import type {
  CottageDecorState,
  CottageFurnitureMeta,
  CottageLayer,
  CottageSpriteFrame,
} from "../../shared/marketTypes";
import { withWorldAssetVersion } from "../config/srwAssets.config";
import { fromWorldCanvas, startedOnWorldCanvas } from "../pointerBoundary";
import { lightingAt } from "./atmosphere";
import { textureKey } from "./assets";
import {
  atlasQueueToken,
  hasStaticSprite,
  queueWorldAtlas,
  registerWorldAtlasFrames,
  resolveStaticCroppedSprite,
  resolveStaticSprite,
} from "./atlasRuntime";
import {
  COTTAGE_GALLERY_WALL_POINTS,
  COTTAGE_RESERVED_POINTS,
  COTTAGE_ROOM_MAX_X,
  COTTAGE_ROOM_MAX_Y,
  COTTAGE_ROOM_MIN_X,
  COTTAGE_ROOM_MIN_Y,
  buildCatalogMap,
  cellKey,
  cottageEditorBridge,
  getFootprintCells,
  layoutItemsFromDecor,
  normalizeCottageAssetUrl,
  resolveFurnitureAsset,
  validatePlacement,
  type CottageDraftItem,
  type CottageEditorHost,
  type CottageEditorSnapshot,
  type GridPoint,
} from "./cottageEditorBridge";
import { resolveSafeSpawn } from "./safeSpawn";
import type { WorldSceneSurface, WorldState } from "./types";

const MARKET_ASSET_BASE = "/assets/pixel/props/market/";
const ROOM_WORLD_CENTER_X = 144;
const ROOM_WORLD_CENTER_Y_OPEN = 128;
const ROOM_WORLD_CENTER_Y_COLLAPSED = 114;
const EDIT_CAMERA_ZOOM_MULTIPLIER = 1.15;
const DRAG_THRESHOLD_PX = 5;

export const CODE_FRAME_SLOTS: ReadonlyArray<{
  slot: string;
  tileX: number;
  tileY: number;
}> = [
  { slot: "frame_1", tileX: 6, tileY: 2 },
  { slot: "frame_2", tileX: 9, tileY: 2 },
  { slot: "frame_3", tileX: 12, tileY: 2 },
];

const TROPHY_SLOTS: ReadonlyArray<{
  id: string;
  asset: string;
  tileX: number;
  tileY: number;
}> = [
  {
    id: "trophy_ch1_clear",
    asset: `${MARKET_ASSET_BASE}trophy_diploma.png`,
    tileX: 2,
    tileY: 2,
  },
  {
    id: "trophy_coding_pass",
    asset: `${MARKET_ASSET_BASE}trophy_medal.png`,
    tileX: 4,
    tileY: 2,
  },
  {
    id: "trophy_star_master",
    asset: `${MARKET_ASSET_BASE}trophy_medal.png`,
    tileX: 14,
    tileY: 2,
  },
  {
    id: "trophy_zen_complete",
    asset: `${MARKET_ASSET_BASE}trophy_zen_box.png`,
    tileX: 15,
    tileY: 2,
  },
];

const LAMP_GLOW_SPECS: Readonly<
  Record<string, { tint: number; size: number; yOffset: number; baseAlpha: number }>
> = {
  furn_lamp_warm: { tint: 0xffcf88, size: 46, yOffset: 18, baseAlpha: 0.36 },
  furn_crystal_amber: { tint: 0xffbe63, size: 48, yOffset: 16, baseAlpha: 0.4 },
  furn_crystal_cyan: { tint: 0x7ee6ee, size: 48, yOffset: 16, baseAlpha: 0.38 },
};

const HIT_LAYER_ORDER: readonly CottageLayer[] = [
  "tabletop",
  "wall",
  "furniture",
  "floor",
];

interface PlacedVisualEntry {
  item: CottageDraftItem;
  spec: CottageFurnitureMeta;
  sprite: Phaser.GameObjects.Image;
  cells: GridPoint[];
}

interface CottageGlowEntry {
  image: Phaser.GameObjects.Image;
  baseAlpha: number;
  phase: number;
  flicker: number;
}

interface DragCandidate {
  instanceId: string;
  startScreenX: number;
  startScreenY: number;
  offsetTileX: number;
  offsetTileY: number;
  dragging: boolean;
  lastTargetX: number;
  lastTargetY: number;
  lastValid: boolean;
  lastReason: string;
}

interface ItemPlacementTransform {
  px: number;
  py: number;
  originY: number;
  depth: number;
  displayWidth?: number;
  displayHeight?: number;
}

function computeIndoorBaseZoom(scene: WorldSceneSurface): number {
  return Math.min(
    3,
    Math.max(
      1.5,
      Math.min(scene.scale.width / 380, scene.scale.height / 240),
    ),
  );
}

function computeItemTransform(
  item: { item_id: string; x: number; y: number },
  spec: CottageFurnitureMeta,
  allItems: ReadonlyArray<{ item_id: string; x: number; y: number }>,
  catalog: Record<string, CottageFurnitureMeta>,
): ItemPlacementTransform {
  const px = (item.x + spec.footprint_w / 2) * 16;

  if (spec.layer === "floor") {
    const py = (item.y + 1 - spec.footprint_d / 2) * 16;
    // Keep the tall council-runner snug inside its 3x5 tile grid so it never pokes into walls or doorway.
    if (spec.id === "furn_rug_runner") {
      return {
        px,
        py,
        originY: 0.5,
        depth: 0.5,
        displayWidth: spec.footprint_w * 16,
        displayHeight: spec.footprint_d * 16,
      };
    }
    return { px, py, originY: 0.5, depth: 0.5 };
  }

  if (spec.layer === "wall") {
    return {
      px,
      py: item.y * 16 + 10,
      originY: 1,
      depth: item.y + 1.5,
    };
  }

  if (spec.layer === "tabletop") {
    let supportBottomY = item.y;
    let supportDepth = 2;
    const targetKey = cellKey(item.x, item.y);
    for (const candidate of allItems) {
      const cSpec = catalog[candidate.item_id];
      if (!cSpec?.surface) continue;
      const cells = getFootprintCells(
        candidate.x,
        candidate.y,
        cSpec.footprint_w,
        cSpec.footprint_d,
      );
      if (cells.some((c) => cellKey(c.x, c.y) === targetKey)) {
        supportBottomY = candidate.y;
        supportDepth = cSpec.footprint_d;
        break;
      }
    }
    const liftPx = supportDepth <= 1 ? 13 : item.y < supportBottomY ? 6 : 11;
    return {
      px,
      py: (item.y + 1) * 16 - liftPx,
      originY: 1,
      depth: Math.max(item.y, supportBottomY) + 2.85,
    };
  }

  return {
    px,
    py: (item.y + 1) * 16,
    originY: 1,
    depth: item.y + 2.6,
  };
}

export class CottageDecorController implements CottageEditorHost {
  private managedFurniture: Phaser.GameObjects.GameObject[] = [];
  private managedStaticWall: Phaser.GameObjects.GameObject[] = [];
  private managedEditChrome: Phaser.GameObjects.GameObject[] = [];
  private managedPresetGhosts: Phaser.GameObjects.GameObject[] = [];
  private hoverGraphics: Phaser.GameObjects.Graphics | null = null;
  private hoverSprite: Phaser.GameObjects.Image | null = null;
  private selectionGraphics: Phaser.GameObjects.Graphics | null = null;

  private placedEntries = new Map<string, PlacedVisualEntry>();
  private lightGlows: CottageGlowEntry[] = [];
  private latestDecor: CottageDecorState | null | undefined = null;
  private catalogMap: Record<string, CottageFurnitureMeta> = buildCatalogMap();
  private reloadBound = false;
  private loadCompleteHandler: (() => void) | null = null;
  private pendingMissingUrls = new Set<string>();
  private failedAssetUrls = new Set<string>();
  private destroyed = false;

  private editActive = false;
  private editSnapshot: CottageEditorSnapshot | null = null;
  private pointerBound = false;
  private dragCandidate: DragCandidate | null = null;
  private cameraTween: Phaser.Tweens.Tween | null = null;
  private lastGlowUpdateAt = -Infinity;
  private unbindBridge: (() => void) | null = null;
  private readonly baseCollision: number[];

  constructor(
    private readonly scene: WorldSceneSurface,
    private readonly state: WorldState,
    baseCollision?: number[],
  ) {
    this.baseCollision = (baseCollision ?? scene.collision).slice();
  }

  attachEditorBridge(): void {
    if (this.unbindBridge) return;
    this.unbindBridge = cottageEditorBridge.bindHost(this);
  }

  isEditMode(): boolean {
    return this.editActive;
  }

  render(decor?: CottageDecorState | null): void {
    if (decor !== this.latestDecor) {
      this.failedAssetUrls.clear();
    }
    this.latestDecor = decor;
    this.renderCurrent();
  }

  private renderCurrent(): void {
    if (this.state.destroyed || this.scene.mapKey !== "market_cottage") return;

    this.renderWallGallery(this.latestDecor);

    if (this.editActive && this.editSnapshot) {
      this.renderEditContents(this.editSnapshot);
      return;
    }

    const items = layoutItemsFromDecor(this.latestDecor);
    this.renderFurnitureItems(items, this.catalogMap, false);
    this.syncCollision(items, this.catalogMap);
  }

  enterEditMode(snapshot: CottageEditorSnapshot): void {
    if (this.state.destroyed || this.scene.mapKey !== "market_cottage") return;
    this.failedAssetUrls.clear();
    const wasEdit = this.editActive;
    this.editActive = true;
    this.editSnapshot = snapshot;
    this.catalogMap = { ...buildCatalogMap(), ...snapshot.catalog };
    this.dragCandidate = null;

    // Stop any walking / pending interaction
    this.scene.path = [];
    this.scene.pendingTarget = null;
    this.scene.focusTarget = null;
    if (this.scene.focusRing?.scene) this.scene.focusRing.setVisible(false);
    if (this.scene.pathTrail?.scene) this.scene.pathTrail.clear();

    // Fade player & companion pet to 40%
    this.setPlayerDimmed(true);

    // Draw 16x11 grid + reserved area hatching
    this.rebuildEditChrome();
    this.renderEditContents(snapshot);
    this.bindEditPointerHandlers();

    if (!wasEdit) {
      this.tweenCameraForEdit(snapshot.drawerCollapsed, true);
    }
  }

  updateEditMode(snapshot: CottageEditorSnapshot): void {
    if (this.state.destroyed || this.scene.mapKey !== "market_cottage") return;
    if (!this.editActive) {
      this.enterEditMode(snapshot);
      return;
    }
    const drawerChanged =
      this.editSnapshot?.drawerCollapsed !== snapshot.drawerCollapsed;
    this.editSnapshot = snapshot;
    this.catalogMap = { ...buildCatalogMap(), ...snapshot.catalog };

    this.renderEditContents(snapshot);
    if (drawerChanged) {
      this.tweenCameraForEdit(snapshot.drawerCollapsed, false);
    }
    if (!snapshot.placingItemId && !snapshot.movingInstanceId && !this.dragCandidate?.dragging) {
      this.clearHoverPreview();
    }
  }

  exitEditMode(committedDecor?: CottageDecorState | null): void {
    if (!this.editActive) return;
    this.editActive = false;
    this.editSnapshot = null;
    this.dragCandidate = null;
    this.unbindEditPointerHandlers();
    this.clearEditChrome();
    this.clearPresetGhosts();
    this.clearHoverPreview();
    this.clearSelectionHighlight();

    if (committedDecor !== undefined && committedDecor !== null) {
      this.latestDecor = committedDecor;
      this.state.cottageDecor = committedDecor;
    }

    if (this.state.destroyed || this.scene.mapKey !== "market_cottage") return;

    // Restore player & pet to 100% opacity
    this.setPlayerDimmed(false);

    // Re-render real committed decor, rebuild collision & lamp glows
    const items = layoutItemsFromDecor(this.latestDecor);
    this.renderWallGallery(this.latestDecor);
    this.renderFurnitureItems(items, this.catalogMap, false);
    this.syncCollision(items, this.catalogMap);

    // Ensure player isn't standing inside newly placed blocking furniture
    if (this.scene.blocked(this.scene.tileX, this.scene.tileY)) {
      const safe = resolveSafeSpawn(
        this.scene.position(),
        this.scene.width,
        this.scene.height,
        { x: 9, y: 11 },
        (x, y) => this.scene.blocked(x, y),
      );
      if (safe.adjusted) {
        this.scene.tileX = safe.player.tile_x;
        this.scene.tileY = safe.player.tile_y;
        if (this.scene.player?.scene) {
          this.scene.player.setPosition(
            this.scene.tileX * 16 + 8,
            this.scene.tileY * 16 + 12,
          );
          this.scene.player.setDepth(this.scene.tileY + 3);
          this.scene.playerVisuals?.resetTrail();
          this.scene.save();
        }
      }
    }

    this.restoreCameraAfterEdit();
    this.scene.emitLabels(true);
  }

  playPlaceJuice(instanceId: string, firstTime: boolean): void {
    if (this.state.destroyed || this.scene.mapKey !== "market_cottage") return;
    const entry = this.placedEntries.get(instanceId);
    if (!entry || !entry.sprite.scene) return;

    const { sprite, spec, item } = entry;
    const baseScaleX = sprite.scaleX;
    const baseScaleY = sprite.scaleY;

    if (!this.state.reducedMotion) {
      // 180ms Back.Out bounce on drop
      this.scene.tweens.killTweensOf(sprite);
      sprite.setScale(baseScaleX * 0.72, baseScaleY * 1.28);
      this.scene.tweens.add({
        targets: sprite,
        scaleX: baseScaleX,
        scaleY: baseScaleY,
        duration: 180,
        ease: Phaser.Math.Easing.Back.Out,
      });

      // 6 dust puffs around the base footprint
      const cx = (item.x + spec.footprint_w / 2) * 16;
      const cy =
        spec.layer === "wall"
          ? item.y * 16 + 10
          : (item.y + 1) * 16 - 2;
      const spreadX = Math.max(8, spec.footprint_w * 7);
      for (let i = 0; i < 6; i += 1) {
        const angle = (Math.PI * 2 * i) / 6 + (i % 2 === 0 ? 0.15 : -0.15);
        const startX = cx + Math.cos(angle) * (spreadX * 0.35);
        const startY = cy + Math.sin(angle) * 2.5;
        const dust = this.scene.add
          .ellipse(startX, startY, 4.5, 2.8, 0xf2e4c4, 0.58)
          .setDepth(95);
        this.scene.tweens.add({
          targets: dust,
          x: startX + Math.cos(angle) * (spreadX * 0.85),
          y: startY - 4 - (i % 3) * 2.5,
          scaleX: 1.65,
          scaleY: 1.4,
          alpha: 0,
          duration: 320,
          ease: Phaser.Math.Easing.Quadratic.Out,
          onComplete: () => dust.destroy(),
        });
      }

      // First-time placement golden starlight burst
      if (firstTime) {
        const starY = sprite.y - sprite.displayHeight * 0.45;
        for (let i = 0; i < 6; i += 1) {
          const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
          const dist = 10 + (i % 2) * 7;
          const star = this.scene.add
            .star(
              cx + Math.cos(angle) * 3,
              starY + Math.sin(angle) * 3,
              4,
              1.4,
              3.6,
              i % 2 === 0 ? 0xffe28a : 0xfff7d6,
              0.95,
            )
            .setBlendMode(Phaser.BlendModes.ADD)
            .setDepth(97);
          this.scene.tweens.add({
            targets: star,
            x: cx + Math.cos(angle) * dist,
            y: starY + Math.sin(angle) * dist - 7,
            angle: 110,
            scale: 0.25,
            alpha: 0,
            duration: 480,
            delay: i * 25,
            ease: Phaser.Math.Easing.Cubic.Out,
            onComplete: () => star.destroy(),
          });
        }
      }
    }
  }

  onResize(): void {
    if (!this.editActive || this.state.destroyed || this.scene.mapKey !== "market_cottage") {
      return;
    }
    const cam = this.scene.cameras.main;
    const targetZoom = computeIndoorBaseZoom(this.scene) * EDIT_CAMERA_ZOOM_MULTIPLIER;
    const centerY = this.editSnapshot?.drawerCollapsed
      ? ROOM_WORLD_CENTER_Y_COLLAPSED
      : ROOM_WORLD_CENTER_Y_OPEN;
    cam.removeBounds();
    cam.setZoom(targetZoom);
    cam.centerOn(ROOM_WORLD_CENTER_X, centerY);
    this.emitSelectedScreenCoords();
  }

  update(time: number): void {
    if (!this.lightGlows.length || this.state.destroyed) return;
    if (time - this.lastGlowUpdateAt < 90) return;
    this.lastGlowUpdateAt = time;

    const outdoorLight = lightingAt(new Date(), {
      indoor: false,
      timeOverride: this.state.timeOverride,
    });
    // Cozy warm halo indoors at all times, noticeably richer during dusk/night.
    const intensity = 0.65 + outdoorLight.lampGlow * 0.65;
    for (const entry of this.lightGlows) {
      if (!entry.image.scene) continue;
      const flicker = this.state.reducedMotion
        ? 1
        : 1 -
          entry.flicker +
          entry.flicker * (0.5 + 0.5 * Math.sin(time * 0.004 + entry.phase));
      entry.image.setAlpha(Math.min(0.62, entry.baseAlpha * intensity * flicker));
    }
  }

  private renderEditContents(snapshot: CottageEditorSnapshot): void {
    this.renderFurnitureItems(snapshot.items, this.catalogMap, true);
    this.renderPresetGhosts(snapshot);
    this.drawSelectionHighlight(snapshot.selectedInstanceId);
    this.emitSelectedScreenCoords();
  }

  private ensureAssetTexture(
    url: string,
    frame: CottageSpriteFrame | null,
    missingUrls: Set<string>,
  ): { key: string; frameKey?: string } | null {
    const normalized = normalizeCottageAssetUrl(url);
    const resolved = frame
      ? resolveStaticCroppedSprite(this.scene, normalized, {
          x: frame.x,
          y: frame.y,
          width: frame.w,
          height: frame.h,
        })
      : resolveStaticSprite(this.scene, normalized);
    if (!resolved) {
      missingUrls.add(normalized);
      return null;
    }
    return { key: resolved.key, frameKey: resolved.frame };
  }

  private queueMissingTextures(missingUrls: Set<string>): void {
    if (missingUrls.size === 0 || this.state.destroyed || this.destroyed) return;
    let queued = false;
    let waitingForPending = false;
    for (const url of missingUrls) {
      if (this.failedAssetUrls.has(url)) continue;
      this.pendingMissingUrls.add(url);
      const packed = lookupAtlasImage(url);
      if (packed) {
        if (this.scene.textures.exists(packed.atlasKey)) {
          registerWorldAtlasFrames(this.scene, packed.atlas);
          continue;
        }
        const token = atlasQueueToken(packed.atlas);
        if (this.scene.queuedTextures.has(token)) {
          waitingForPending = true;
          continue;
        }
        if (queueWorldAtlas(this.scene, packed.atlas)) {
          queued = true;
        }
        continue;
      }
      if (this.scene.queuedTextures.has(url)) {
        waitingForPending = true;
        continue;
      }
      this.scene.queuedTextures.add(url);
      this.scene.load.image(textureKey(url), withWorldAssetVersion(url));
      queued = true;
    }
    if ((queued || (waitingForPending && this.scene.load.isLoading())) && !this.reloadBound) {
      this.reloadBound = true;
      const onComplete = () => {
        this.reloadBound = false;
        this.loadCompleteHandler = null;
        const trackedUrls = [...this.pendingMissingUrls];
        this.pendingMissingUrls.clear();
        let loadedAny = false;
        for (const url of trackedUrls) {
          if (hasStaticSprite(this.scene, url)) {
            this.failedAssetUrls.delete(url);
            loadedAny = true;
          } else {
            const packed = lookupAtlasImage(url);
            if (packed) {
              this.scene.queuedTextures.delete(atlasQueueToken(packed.atlas));
            } else {
              this.scene.queuedTextures.delete(url);
            }
            this.failedAssetUrls.add(url);
          }
        }
        if (
          !loadedAny ||
          this.destroyed ||
          this.state.destroyed ||
          this.scene.mapKey !== "market_cottage" ||
          this.scene.cottageDecor !== this
        ) {
          return;
        }
        this.renderCurrent();
      };
      this.loadCompleteHandler = onComplete;
      this.scene.load.once("complete", onComplete);
      if (!this.scene.load.isLoading()) {
        this.scene.load.start();
      }
    }
  }

  private renderFurnitureItems(
    items: readonly CottageDraftItem[],
    catalog: Record<string, CottageFurnitureMeta>,
    inEditMode: boolean,
  ): void {
    this.clearFurnitureObjects();
    const missingUrls = new Set<string>();
    const movingId =
      inEditMode
        ? this.dragCandidate?.dragging
          ? this.dragCandidate.instanceId
          : this.editSnapshot?.movingInstanceId ?? null
        : null;

    for (const item of items) {
      const spec = catalog[item.item_id];
      if (!spec) continue;
      const asset = resolveFurnitureAsset(spec, item.variant);
      const tex = this.ensureAssetTexture(asset.url, asset.frame, missingUrls);
      if (!tex) continue;

      const xform = computeItemTransform(item, spec, items, catalog);
      const img = this.scene.add
        .image(xform.px, xform.py, tex.key, tex.frameKey)
        .setOrigin(0.5, xform.originY)
        .setDepth(xform.depth);

      if (xform.displayWidth && xform.displayHeight) {
        img.setDisplaySize(xform.displayWidth, xform.displayHeight);
      }

      if (inEditMode && movingId === item.instanceId) {
        img.setAlpha(0.32);
      }

      if (!inEditMode && spec.layer !== "floor") {
        img.setInteractive({ useHandCursor: true });
        img.on(
          "pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (!this.state.paused) this.scene.approach("market_cottage_decor");
          }),
        );
      }

      this.managedFurniture.push(img);
      this.placedEntries.set(item.instanceId, {
        item,
        spec,
        sprite: img,
        cells: getFootprintCells(
          item.x,
          item.y,
          spec.footprint_w,
          spec.footprint_d,
        ),
      });

      const glowSpec = LAMP_GLOW_SPECS[spec.id];
      const glowRef = glowSpec
        ? resolveStaticSprite(this.scene, "glow-soft")
        : null;
      if (glowSpec && glowRef) {
        const glow = this.scene.add
          .image(
            xform.px,
            xform.py - glowSpec.yOffset,
            glowRef.key,
            glowRef.frame,
          )
          .setDisplaySize(glowSpec.size, glowSpec.size)
          .setTint(glowSpec.tint)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setAlpha(inEditMode ? glowSpec.baseAlpha * 0.45 : glowSpec.baseAlpha)
          .setDepth(96);
        this.managedFurniture.push(glow);
        this.lightGlows.push({
          image: glow,
          baseAlpha: glowSpec.baseAlpha,
          phase: (xform.px * 0.11 + xform.py * 0.07) % (Math.PI * 2),
          flicker: 0.08,
        });
      }
    }

    this.queueMissingTextures(missingUrls);
  }

  private renderWallGallery(decor?: CottageDecorState | null): void {
    this.clearWallGallery();
    const missingUrls = new Set<string>();

    // 1. Render 3 north-wall code frames (click opens Scholar Gallery)
    const filledSlots = new Set(
      (decor?.code_frames ?? []).map((frame) => frame.slot),
    );
    const emptyFrameTex = this.ensureAssetTexture(
      `${MARKET_ASSET_BASE}code_frame_empty.png`,
      null,
      missingUrls,
    );
    const filledFrameTex = this.ensureAssetTexture(
      `${MARKET_ASSET_BASE}code_frame_filled.png`,
      null,
      missingUrls,
    );

    for (const spec of CODE_FRAME_SLOTS) {
      const filled = filledSlots.has(spec.slot);
      const tex = filled ? filledFrameTex : emptyFrameTex;
      if (!tex) continue;
      const x = spec.tileX * 16 + 8;
      const y = spec.tileY * 16 + 14;
      const img = this.scene.add
        .image(x, y, tex.key, tex.frameKey)
        .setOrigin(0.5, 1)
        .setDepth(spec.tileY + 1.5);
      if (!this.editActive) {
        img.setInteractive({ useHandCursor: true });
        img.on(
          "pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (!this.state.paused) this.scene.approach("market_cottage_frames");
          }),
        );
      }
      this.managedStaticWall.push(img);
    }

    // 2. Render auto-unlocked trophies along wall display area
    const rawTrophies = decor?.trophies ?? [];
    const unlockedIds = new Set<string>();
    const customAssets = new Map<string, string>();
    for (const entry of rawTrophies as Array<
      | string
      | { id: string; unlocked?: boolean; icon?: string | null; asset?: string | null }
    >) {
      if (typeof entry === "string") {
        unlockedIds.add(entry);
      } else if (entry && entry.unlocked !== false) {
        unlockedIds.add(entry.id);
        const asset = entry.asset || entry.icon;
        if (asset && asset.startsWith("/")) {
          customAssets.set(entry.id, asset);
        }
      }
    }

    for (const slot of TROPHY_SLOTS) {
      if (!unlockedIds.has(slot.id)) continue;
      const url = customAssets.get(slot.id) ?? slot.asset;
      const tex = this.ensureAssetTexture(url, null, missingUrls);
      if (!tex) continue;
      const x = slot.tileX * 16 + 8;
      const y = slot.tileY * 16 + 14;
      const img = this.scene.add
        .image(x, y, tex.key, tex.frameKey)
        .setOrigin(0.5, 1)
        .setDepth(slot.tileY + 1.6);
      this.managedStaticWall.push(img);
    }

    this.queueMissingTextures(missingUrls);
  }

  private renderPresetGhosts(snapshot: CottageEditorSnapshot): void {
    this.clearPresetGhosts();
    if (!snapshot.ghostItems.length) return;
    const missingUrls = new Set<string>();
    const combinedItems = [
      ...snapshot.items,
      ...snapshot.ghostItems.map((g) => ({
        item_id: g.item_id,
        x: g.x,
        y: g.y,
      })),
    ];

    const tileOutline = this.scene.add.graphics().setDepth(90);
    this.managedPresetGhosts.push(tileOutline);

    for (const ghost of snapshot.ghostItems) {
      const spec = this.catalogMap[ghost.item_id];
      if (!spec) continue;
      const asset = resolveFurnitureAsset(spec, ghost.variant);
      const tex = this.ensureAssetTexture(asset.url, asset.frame, missingUrls);
      const cells = getFootprintCells(
        ghost.x,
        ghost.y,
        spec.footprint_w,
        spec.footprint_d,
      );

      tileOutline.fillStyle(0xf6ce62, 0.14);
      tileOutline.lineStyle(1, 0xf6ce62, 0.65);
      for (const cell of cells) {
        tileOutline.fillRect(cell.x * 16 + 1, cell.y * 16 + 1, 14, 14);
        tileOutline.strokeRect(cell.x * 16 + 0.5, cell.y * 16 + 0.5, 15, 15);
      }

      if (!tex) continue;
      const xform = computeItemTransform(ghost, spec, combinedItems, this.catalogMap);
      const img = this.scene.add
        .image(xform.px, xform.py, tex.key, tex.frameKey)
        .setOrigin(0.5, xform.originY)
        .setDepth(Math.max(xform.depth, 1) + 0.05)
        .setTint(0xffe08a)
        .setAlpha(0.54);
      if (xform.displayWidth && xform.displayHeight) {
        img.setDisplaySize(xform.displayWidth, xform.displayHeight);
      }
      if (!this.state.reducedMotion) {
        this.scene.tweens.add({
          targets: img,
          alpha: 0.34,
          duration: 950,
          yoyo: true,
          repeat: -1,
          ease: Phaser.Math.Easing.Sine.InOut,
        });
      }
      this.managedPresetGhosts.push(img);
    }

    this.queueMissingTextures(missingUrls);
  }

  private rebuildEditChrome(): void {
    this.clearEditChrome();

    // 1. 16x11 subtle glowing grid lines (alpha 0.14)
    const grid = this.scene.add.graphics().setDepth(0.8);
    const left = COTTAGE_ROOM_MIN_X * 16;
    const top = COTTAGE_ROOM_MIN_Y * 16;
    const width = (COTTAGE_ROOM_MAX_X - COTTAGE_ROOM_MIN_X + 1) * 16;
    const height = (COTTAGE_ROOM_MAX_Y - COTTAGE_ROOM_MIN_Y + 1) * 16;

    grid.lineStyle(0.75, 0xfff4d6, 0.14);
    for (let x = COTTAGE_ROOM_MIN_X; x <= COTTAGE_ROOM_MAX_X + 1; x += 1) {
      grid.lineBetween(x * 16, top, x * 16, top + height);
    }
    for (let y = COTTAGE_ROOM_MIN_Y; y <= COTTAGE_ROOM_MAX_Y + 1; y += 1) {
      grid.lineBetween(left, y * 16, left + width, y * 16);
    }
    // Gentle border separating north wall strip (y=2) and room perimeter
    grid.lineStyle(1, 0xf6dc9c, 0.26);
    grid.strokeRect(left, top, width, height);
    grid.lineStyle(0.8, 0xf6dc9c, 0.2);
    grid.lineBetween(left, (COTTAGE_ROOM_MIN_Y + 1) * 16, left + width, (COTTAGE_ROOM_MIN_Y + 1) * 16);
    this.managedEditChrome.push(grid);

    // 2. Reserved cells hatching (doorway 3x2, gallery stand (9,4), (3,11), and gallery north wall (5..12,2))
    const reserved = this.scene.add.graphics().setDepth(0.85);
    const drawHatchedCell = (p: GridPoint, tint: number, fillAlpha: number, stripeAlpha: number) => {
      const rx = p.x * 16;
      const ry = p.y * 16;
      reserved.fillStyle(tint, fillAlpha);
      reserved.fillRect(rx + 0.5, ry + 0.5, 15, 15);
      reserved.lineStyle(0.8, tint, stripeAlpha);
      reserved.lineBetween(rx + 2, ry + 14, rx + 14, ry + 2);
      reserved.lineBetween(rx + 2, ry + 8, rx + 8, ry + 2);
      reserved.lineBetween(rx + 8, ry + 14, rx + 14, ry + 8);
    };

    for (const p of COTTAGE_RESERVED_POINTS) {
      drawHatchedCell(p, 0xe6be76, 0.1, 0.28);
    }
    for (const p of COTTAGE_GALLERY_WALL_POINTS) {
      drawHatchedCell(p, 0xd9c290, 0.09, 0.24);
    }

    // Subtle crisp outline around doorway 3x2 reserve & gallery wall
    reserved.lineStyle(0.9, 0xe6be76, 0.34);
    reserved.strokeRect(8 * 16 + 0.5, 11 * 16 + 0.5, 3 * 16 - 1, 2 * 16 - 1);
    reserved.strokeRect(5 * 16 + 0.5, 2 * 16 + 0.5, 8 * 16 - 1, 16 - 1);
    this.managedEditChrome.push(reserved);
  }

  private drawSelectionHighlight(instanceId: string | null): void {
    this.clearSelectionHighlight();
    if (!instanceId) return;
    const entry = this.placedEntries.get(instanceId);
    if (!entry) return;

    const { item, spec } = entry;
    const g = this.scene.add.graphics().setDepth(92);
    const rx = item.x * 16;
    const ry = (item.y - spec.footprint_d + 1) * 16;
    const rw = spec.footprint_w * 16;
    const rh = spec.footprint_d * 16;

    g.fillStyle(0xf6ce62, 0.16);
    g.fillRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
    g.lineStyle(1.4, 0xffe494, 0.95);
    g.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);

    // Corner brackets for crisp modern furniture editor focus
    const corner = 4;
    g.lineStyle(2, 0xfff6d6, 1);
    // Top-left
    g.lineBetween(rx - 1, ry - 1, rx + corner, ry - 1);
    g.lineBetween(rx - 1, ry - 1, rx - 1, ry + corner);
    // Top-right
    g.lineBetween(rx + rw + 1, ry - 1, rx + rw - corner, ry - 1);
    g.lineBetween(rx + rw + 1, ry - 1, rx + rw + 1, ry + corner);
    // Bottom-left
    g.lineBetween(rx - 1, ry + rh + 1, rx + corner, ry + rh + 1);
    g.lineBetween(rx - 1, ry + rh + 1, rx - 1, ry + rh - corner);
    // Bottom-right
    g.lineBetween(rx + rw + 1, ry + rh + 1, rx + rw - corner, ry + rh + 1);
    g.lineBetween(rx + rw + 1, ry + rh + 1, rx + rw + 1, ry + rh - corner);

    this.selectionGraphics = g;
  }

  private emitSelectedScreenCoords(): void {
    const selectedId = this.editSnapshot?.selectedInstanceId;
    if (!selectedId) return;
    const entry = this.placedEntries.get(selectedId);
    if (!entry || !entry.sprite.scene) return;
    const cam = this.scene.cameras.main;
    if (!cam) return;
    const wx = entry.sprite.x;
    const wy =
      entry.spec.layer === "floor"
        ? entry.sprite.y - entry.sprite.displayHeight * 0.5
        : entry.sprite.y - entry.sprite.displayHeight;
    const screenX = Math.round((wx - cam.worldView.x) * cam.zoom);
    const screenY = Math.round((wy - cam.worldView.y) * cam.zoom);
    cottageEditorBridge.emitEvent({
      type: "select",
      instanceId: selectedId,
      screenX,
      screenY,
    });
  }

  private renderHoverGhost(
    itemId: string,
    variant: string | null,
    anchorX: number,
    anchorY: number,
    valid: boolean,
    cells: readonly GridPoint[],
  ): void {
    const spec = this.catalogMap[itemId];
    if (!spec) {
      this.clearHoverPreview();
      return;
    }

    if (!this.hoverGraphics || !this.hoverGraphics.scene) {
      this.hoverGraphics = this.scene.add.graphics().setDepth(93);
    }
    const g = this.hoverGraphics;
    g.clear();

    const fill = valid ? 0x46c97b : 0xe05248;
    const stroke = valid ? 0x8af2b0 : 0xff948a;
    g.fillStyle(fill, valid ? 0.28 : 0.34);
    g.lineStyle(1.2, stroke, 0.92);
    for (const cell of cells) {
      g.fillRect(cell.x * 16 + 0.5, cell.y * 16 + 0.5, 15, 15);
      g.strokeRect(cell.x * 16 + 0.5, cell.y * 16 + 0.5, 15, 15);
    }

    const missingUrls = new Set<string>();
    const asset = resolveFurnitureAsset(spec, variant);
    const tex = this.ensureAssetTexture(asset.url, asset.frame, missingUrls);
    if (!tex) {
      this.queueMissingTextures(missingUrls);
      this.hoverSprite?.setVisible(false);
      return;
    }

    const xform = computeItemTransform(
      { item_id: itemId, x: anchorX, y: anchorY },
      spec,
      this.editSnapshot?.items ?? [],
      this.catalogMap,
    );

    if (!this.hoverSprite || !this.hoverSprite.scene) {
      this.hoverSprite = this.scene.add
        .image(xform.px, xform.py, tex.key, tex.frameKey)
        .setDepth(94);
    } else {
      this.hoverSprite
        .setTexture(tex.key, tex.frameKey)
        .setPosition(xform.px, xform.py)
        .setVisible(true);
    }

    this.hoverSprite.setOrigin(0.5, xform.originY);
    if (xform.displayWidth && xform.displayHeight) {
      this.hoverSprite.setDisplaySize(xform.displayWidth, xform.displayHeight);
    } else {
      this.hoverSprite.setScale(1);
    }
    this.hoverSprite
      .setAlpha(valid ? 0.72 : 0.58)
      .setTint(valid ? 0xdfffe9 : 0xffb3ad);
  }

  private flashInvalidHover(): void {
    if (!this.hoverSprite?.scene || this.state.reducedMotion) return;
    const baseX = this.hoverSprite.x;
    this.scene.tweens.killTweensOf(this.hoverSprite);
    this.scene.tweens.add({
      targets: this.hoverSprite,
      x: baseX + 3,
      duration: 45,
      yoyo: true,
      repeat: 2,
      onComplete: () => {
        if (this.hoverSprite?.scene) this.hoverSprite.x = baseX;
      },
    });
  }

  private computeAnchorForPointer(
    tileX: number,
    tileY: number,
    spec: CottageFurnitureMeta,
  ): GridPoint {
    const anchorX = tileX - Math.floor((spec.footprint_w - 1) / 2);
    const anchorY =
      spec.layer === "wall" && tileY <= 4 ? 2 : tileY;
    return { x: anchorX, y: anchorY };
  }

  private hitTestPlacedItem(worldX: number, worldY: number): PlacedVisualEntry | null {
    const tileX = Math.floor(worldX / 16);
    const tileY = Math.floor(worldY / 16);

    for (const layer of HIT_LAYER_ORDER) {
      let best: PlacedVisualEntry | null = null;
      for (const entry of this.placedEntries.values()) {
        if (entry.spec.layer !== layer) continue;
        const inFootprint = entry.cells.some(
          (cell) => cell.x === tileX && cell.y === tileY,
        );
        const bounds = entry.sprite.getBounds();
        const inVisual =
          worldX >= bounds.left &&
          worldX <= bounds.right &&
          worldY >= bounds.top &&
          worldY <= bounds.bottom;
        if (!inFootprint && !inVisual) continue;
        if (!best || entry.sprite.depth >= best.sprite.depth) {
          best = entry;
        }
      }
      if (best) return best;
    }
    return null;
  }

  private pointerToWorld(pointer: Phaser.Input.Pointer): { wx: number; wy: number; tileX: number; tileY: number } {
    const world = pointer.positionToCamera(
      this.scene.cameras.main,
    ) as Phaser.Math.Vector2;
    return {
      wx: world.x,
      wy: world.y,
      tileX: Math.floor(world.x / 16),
      tileY: Math.floor(world.y / 16),
    };
  }

  private readonly handlePointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (!this.editActive || !this.editSnapshot || this.state.destroyed) return;

    // Hide hover ghost if cursor moved onto a Vue toolbar/drawer overlay (unless actively dragging)
    const domTarget = (pointer.event as Event | undefined)?.target;
    if (
      !this.dragCandidate?.dragging &&
      domTarget &&
      domTarget !== this.scene.game.canvas
    ) {
      this.clearHoverPreview();
      cottageEditorBridge.emitEvent({ type: "hover", cell: null });
      return;
    }

    const { tileX, tileY } = this.pointerToWorld(pointer);
    const snap = this.editSnapshot;

    // 1. Direct drag of an already-placed item
    if (this.dragCandidate) {
      const entry = this.placedEntries.get(this.dragCandidate.instanceId);
      if (!entry) {
        this.dragCandidate = null;
        return;
      }
      if (!this.dragCandidate.dragging) {
        const movedPx = Math.hypot(
          pointer.x - this.dragCandidate.startScreenX,
          pointer.y - this.dragCandidate.startScreenY,
        );
        if (movedPx < DRAG_THRESHOLD_PX) return;
        this.dragCandidate.dragging = true;
        entry.sprite.setAlpha(0.32);
      }

      const rawX = tileX - this.dragCandidate.offsetTileX;
      const rawY =
        entry.spec.layer === "wall" && tileY <= 4
          ? 2
          : tileY - this.dragCandidate.offsetTileY;
      const result = validatePlacement(
        {
          item_id: entry.item.item_id,
          variant: entry.item.variant,
          x: rawX,
          y: rawY,
        },
        snap.items,
        this.catalogMap,
        { ignoreInstanceId: entry.item.instanceId },
      );
      this.dragCandidate.lastTargetX = rawX;
      this.dragCandidate.lastTargetY = rawY;
      this.dragCandidate.lastValid = result.valid;
      this.dragCandidate.lastReason = result.reason ?? "";
      this.renderHoverGhost(
        entry.item.item_id,
        entry.item.variant,
        rawX,
        rawY,
        result.valid,
        result.cells,
      );
      cottageEditorBridge.emitEvent({
        type: "hover",
        cell: { x: rawX, y: rawY, valid: result.valid, reason: result.reason },
      });
      return;
    }

    // 2. Placing a catalog furniture item
    if (snap.placingItemId) {
      const spec = this.catalogMap[snap.placingItemId];
      if (!spec) return;
      const anchor = this.computeAnchorForPointer(tileX, tileY, spec);
      const result = validatePlacement(
        {
          item_id: spec.id,
          variant: snap.placingVariant,
          x: anchor.x,
          y: anchor.y,
        },
        snap.items,
        this.catalogMap,
      );
      this.renderHoverGhost(
        spec.id,
        snap.placingVariant,
        anchor.x,
        anchor.y,
        result.valid,
        result.cells,
      );
      cottageEditorBridge.emitEvent({
        type: "hover",
        cell: { x: anchor.x, y: anchor.y, valid: result.valid, reason: result.reason },
      });
      return;
    }

    // 3. Explicit click-to-move mode
    if (snap.movingInstanceId) {
      const moving = snap.items.find((it) => it.instanceId === snap.movingInstanceId);
      const spec = moving ? this.catalogMap[moving.item_id] : undefined;
      if (!moving || !spec) return;
      const anchor = this.computeAnchorForPointer(tileX, tileY, spec);
      const result = validatePlacement(
        {
          item_id: moving.item_id,
          variant: moving.variant,
          x: anchor.x,
          y: anchor.y,
        },
        snap.items,
        this.catalogMap,
        { ignoreInstanceId: moving.instanceId },
      );
      this.renderHoverGhost(
        moving.item_id,
        moving.variant,
        anchor.x,
        anchor.y,
        result.valid,
        result.cells,
      );
      cottageEditorBridge.emitEvent({
        type: "hover",
        cell: { x: anchor.x, y: anchor.y, valid: result.valid, reason: result.reason },
      });
      return;
    }

    this.clearHoverPreview();
  };

  private readonly handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
    if (!this.editActive || !this.editSnapshot || this.state.destroyed) return;
    if (!startedOnWorldCanvas(pointer, this.scene.game.canvas)) return;

    // Right click cancels current placing/moving tool
    if (pointer.rightButtonDown()) {
      this.clearHoverPreview();
      this.dragCandidate = null;
      cottageEditorBridge.emitEvent({ type: "cancelTool" });
      return;
    }

    const { wx, wy, tileX, tileY } = this.pointerToWorld(pointer);
    const snap = this.editSnapshot;

    // 1. Click to place selected catalog item
    if (snap.placingItemId) {
      const spec = this.catalogMap[snap.placingItemId];
      if (!spec) return;
      const anchor = this.computeAnchorForPointer(tileX, tileY, spec);
      const result = validatePlacement(
        {
          item_id: spec.id,
          variant: snap.placingVariant,
          x: anchor.x,
          y: anchor.y,
        },
        snap.items,
        this.catalogMap,
      );
      if (result.valid) {
        cottageEditorBridge.emitEvent({
          type: "place",
          item_id: spec.id,
          variant: snap.placingVariant,
          x: anchor.x,
          y: anchor.y,
        });
      } else {
        this.flashInvalidHover();
        cottageEditorBridge.emitEvent({
          type: "placeRejected",
          reason: result.reason ?? "此处无法摆放该家具",
          x: anchor.x,
          y: anchor.y,
        });
      }
      return;
    }

    // 2. Click to confirm move-mode destination
    if (snap.movingInstanceId) {
      const moving = snap.items.find((it) => it.instanceId === snap.movingInstanceId);
      const spec = moving ? this.catalogMap[moving.item_id] : undefined;
      if (!moving || !spec) return;
      const anchor = this.computeAnchorForPointer(tileX, tileY, spec);
      const result = validatePlacement(
        {
          item_id: moving.item_id,
          variant: moving.variant,
          x: anchor.x,
          y: anchor.y,
        },
        snap.items,
        this.catalogMap,
        { ignoreInstanceId: moving.instanceId },
      );
      if (result.valid) {
        this.clearHoverPreview();
        cottageEditorBridge.emitEvent({
          type: "move",
          instanceId: moving.instanceId,
          x: anchor.x,
          y: anchor.y,
        });
      } else {
        this.flashInvalidHover();
        cottageEditorBridge.emitEvent({
          type: "moveRejected",
          instanceId: moving.instanceId,
          reason: result.reason ?? "无法移动到此处",
          x: anchor.x,
          y: anchor.y,
        });
      }
      return;
    }

    // 3. Hit-test existing placed furniture to select & prepare direct drag
    const hit = this.hitTestPlacedItem(wx, wy);
    if (hit) {
      this.dragCandidate = {
        instanceId: hit.item.instanceId,
        startScreenX: pointer.x,
        startScreenY: pointer.y,
        offsetTileX: tileX - hit.item.x,
        offsetTileY: tileY - hit.item.y,
        dragging: false,
        lastTargetX: hit.item.x,
        lastTargetY: hit.item.y,
        lastValid: true,
        lastReason: "",
      };
      const cam = this.scene.cameras.main;
      const topY =
        hit.spec.layer === "floor"
          ? hit.sprite.y - hit.sprite.displayHeight * 0.5
          : hit.sprite.y - hit.sprite.displayHeight;
      cottageEditorBridge.emitEvent({
        type: "select",
        instanceId: hit.item.instanceId,
        screenX: Math.round((hit.sprite.x - cam.worldView.x) * cam.zoom),
        screenY: Math.round((topY - cam.worldView.y) * cam.zoom),
      });
      return;
    }

    // Clicked empty room space: deselect
    this.dragCandidate = null;
    cottageEditorBridge.emitEvent({ type: "select", instanceId: null });
  };

  private readonly handlePointerUp = (): void => {
    if (!this.editActive || !this.dragCandidate) return;
    const candidate = this.dragCandidate;
    this.dragCandidate = null;

    const entry = this.placedEntries.get(candidate.instanceId);
    if (entry?.sprite.scene) {
      entry.sprite.setAlpha(1);
    }
    this.clearHoverPreview();

    if (!candidate.dragging || !entry) return;

    if (
      candidate.lastValid &&
      (candidate.lastTargetX !== entry.item.x ||
        candidate.lastTargetY !== entry.item.y)
    ) {
      cottageEditorBridge.emitEvent({
        type: "move",
        instanceId: candidate.instanceId,
        x: candidate.lastTargetX,
        y: candidate.lastTargetY,
      });
    } else if (!candidate.lastValid) {
      cottageEditorBridge.emitEvent({
        type: "moveRejected",
        instanceId: candidate.instanceId,
        reason: candidate.lastReason || "无法移动到此处",
        x: candidate.lastTargetX,
        y: candidate.lastTargetY,
      });
    }
  };

  private readonly handleGameOut = (): void => {
    if (!this.editActive || this.dragCandidate?.dragging) return;
    this.clearHoverPreview();
    cottageEditorBridge.emitEvent({ type: "hover", cell: null });
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    if (!this.editActive) return;
    event.preventDefault();
  };

  private bindEditPointerHandlers(): void {
    if (this.pointerBound) return;
    this.pointerBound = true;
    this.scene.input.on("pointermove", this.handlePointerMove);
    this.scene.input.on("pointerdown", this.handlePointerDown);
    this.scene.input.on("pointerup", this.handlePointerUp);
    this.scene.input.on("gameout", this.handleGameOut);
    this.scene.game.canvas?.addEventListener("contextmenu", this.handleContextMenu);
  }

  private unbindEditPointerHandlers(): void {
    if (!this.pointerBound) return;
    this.pointerBound = false;
    this.scene.input.off("pointermove", this.handlePointerMove);
    this.scene.input.off("pointerdown", this.handlePointerDown);
    this.scene.input.off("pointerup", this.handlePointerUp);
    this.scene.input.off("gameout", this.handleGameOut);
    this.scene.game.canvas?.removeEventListener("contextmenu", this.handleContextMenu);
  }

  private setPlayerDimmed(dimmed: boolean): void {
    const alpha = dimmed ? 0.4 : 1;
    if (this.scene.player?.scene) {
      this.scene.player.setAlpha(alpha);
    }
    if (this.scene.playerShadow?.scene) {
      this.scene.playerShadow.setAlpha(0.22 * alpha);
    }
    this.scene.playerVisuals?.setDimAlpha(alpha);
  }

  private tweenCameraForEdit(drawerCollapsed: boolean, zoomIn: boolean): void {
    const cam = this.scene.cameras.main;
    if (!cam) return;
    cam.stopFollow();
    cam.removeBounds();

    const targetZoom = computeIndoorBaseZoom(this.scene) * EDIT_CAMERA_ZOOM_MULTIPLIER;
    const centerY = drawerCollapsed
      ? ROOM_WORLD_CENTER_Y_COLLAPSED
      : ROOM_WORLD_CENTER_Y_OPEN;
    const targetScrollX = ROOM_WORLD_CENTER_X - cam.width * 0.5;
    const targetScrollY = centerY - cam.height * 0.5;

    this.stopCameraTween();
    if (this.state.reducedMotion) {
      cam.setZoom(targetZoom);
      cam.setScroll(targetScrollX, targetScrollY);
      this.emitSelectedScreenCoords();
      return;
    }

    this.cameraTween = this.scene.tweens.add({
      targets: cam,
      zoom: zoomIn ? targetZoom : cam.zoom,
      scrollX: targetScrollX,
      scrollY: targetScrollY,
      duration: 200,
      ease: Phaser.Math.Easing.Cubic.Out,
      onComplete: () => {
        this.cameraTween = null;
        if (this.editActive) {
          this.emitSelectedScreenCoords();
        }
      },
    });
  }

  private restoreCameraAfterEdit(): void {
    const cam = this.scene.cameras.main;
    if (!cam) return;
    const baseZoom = computeIndoorBaseZoom(this.scene);
    this.stopCameraTween();

    const finishRestore = () => {
      this.cameraTween = null;
      if (this.state.destroyed || this.editActive) return;
      cam.setZoom(baseZoom);
      if (this.scene.player?.scene) {
        cam.startFollow(this.scene.player, true, 1, 1, 0, 10);
        cam.centerOn(this.scene.player.x, this.scene.player.y - 10);
      }
      this.scene.emitLabels(true);
    };

    if (this.state.reducedMotion || !this.scene.player?.scene) {
      finishRestore();
      return;
    }

    const targetScrollX = this.scene.player.x - cam.width * 0.5;
    const targetScrollY = this.scene.player.y - 10 - cam.height * 0.5;
    this.cameraTween = this.scene.tweens.add({
      targets: cam,
      zoom: baseZoom,
      scrollX: targetScrollX,
      scrollY: targetScrollY,
      duration: 200,
      ease: Phaser.Math.Easing.Cubic.Out,
      onComplete: finishRestore,
    });
  }

  private stopCameraTween(): void {
    if (this.cameraTween) {
      this.cameraTween.stop();
      this.cameraTween = null;
    }
  }

  private syncCollision(
    items: readonly CottageDraftItem[],
    catalog: Record<string, CottageFurnitureMeta>,
  ): void {
    const next = this.baseCollision.slice();
    const width = this.scene.width;
    const height = this.scene.height;

    for (const item of items) {
      const spec = catalog[item.item_id];
      if (!spec?.blocking) continue;
      for (const cell of getFootprintCells(
        item.x,
        item.y,
        spec.footprint_w,
        spec.footprint_d,
      )) {
        if (cell.x >= 0 && cell.y >= 0 && cell.x < width && cell.y < height) {
          next[cell.y * width + cell.x] = 1;
        }
      }
    }

    this.scene.collision = next;
  }

  private clearFurnitureObjects(): void {
    for (const obj of this.managedFurniture) {
      if (obj && obj.scene) obj.destroy();
    }
    this.managedFurniture = [];
    this.placedEntries.clear();
    this.lightGlows = [];
  }

  private clearWallGallery(): void {
    for (const obj of this.managedStaticWall) {
      if (obj && obj.scene) obj.destroy();
    }
    this.managedStaticWall = [];
  }

  private clearEditChrome(): void {
    for (const obj of this.managedEditChrome) {
      if (obj && obj.scene) obj.destroy();
    }
    this.managedEditChrome = [];
  }

  private clearPresetGhosts(): void {
    for (const obj of this.managedPresetGhosts) {
      if (obj && obj.scene) {
        this.scene.tweens.killTweensOf(obj);
        obj.destroy();
      }
    }
    this.managedPresetGhosts = [];
  }

  private clearHoverPreview(): void {
    if (this.hoverGraphics?.scene) {
      this.hoverGraphics.clear();
    }
    if (this.hoverSprite?.scene) {
      this.scene.tweens.killTweensOf(this.hoverSprite);
      this.hoverSprite.setVisible(false);
    }
  }

  private clearSelectionHighlight(): void {
    if (this.selectionGraphics?.scene) {
      this.selectionGraphics.destroy();
    }
    this.selectionGraphics = null;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.loadCompleteHandler) {
      this.scene.load.off("complete", this.loadCompleteHandler);
      this.loadCompleteHandler = null;
    }
    for (const url of this.pendingMissingUrls) {
      if (!hasStaticSprite(this.scene, url)) {
        const packed = lookupAtlasImage(url);
        if (packed) {
          this.scene.queuedTextures.delete(atlasQueueToken(packed.atlas));
        } else {
          this.scene.queuedTextures.delete(url);
        }
      }
    }
    this.pendingMissingUrls.clear();
    this.failedAssetUrls.clear();
    this.unbindEditPointerHandlers();
    this.stopCameraTween();
    this.unbindBridge?.();
    this.unbindBridge = null;
    this.clearFurnitureObjects();
    this.clearWallGallery();
    this.clearEditChrome();
    this.clearPresetGhosts();
    if (this.hoverGraphics?.scene) this.hoverGraphics.destroy();
    this.hoverGraphics = null;
    if (this.hoverSprite?.scene) this.hoverSprite.destroy();
    this.hoverSprite = null;
    this.clearSelectionHighlight();
    this.editActive = false;
    this.editSnapshot = null;
    this.dragCandidate = null;
    this.latestDecor = null;
    this.reloadBound = false;
  }
}
