import type Phaser from "phaser";
import { lookupAtlasSheet } from "../../../../shared/world/worldAtlas";
import { applyDyePixels, isNeutralDyeSpec } from "../../shared/dyePixels";
import type { MarketAppearance } from "../../shared/marketTypes";
import {
  SRW_ANIMALS,
  SRW_CHARA_FRAME,
  SRW_CHARA_KEYS,
  withWorldAssetVersion,
} from "../config/srwAssets.config";
import { fromWorldCanvas } from "../pointerBoundary";
import {
  hasSheetSprite,
  queueWorldAtlas,
  resolveSheetSprite,
} from "./atlasRuntime";
import {
  pickPetCelebrationLine,
  pickPetEntryLine,
  pickPetIdleLine,
  pickPetTapLine,
  type PetCelebrationEvent,
} from "./petCopy";
import type { WorldSceneSurface, WorldState } from "./types";

const DIR_ROWS: Record<string, number> = {
  DOWN: 0,
  LEFT: 1,
  RIGHT: 2,
  UP: 3,
};

const DIR_BACK_OFFSET: Record<string, { dx: number; dy: number }> = {
  DOWN: { dx: 0, dy: -20 },
  UP: { dx: 0, dy: 20 },
  LEFT: { dx: 20, dy: 0 },
  RIGHT: { dx: -20, dy: 0 },
};

export const OUTFIT_SPRITE_MAP: Record<string, string> = {
  outfit_default: "chara_0",
  outfit_scribe: "chara_1",
  outfit_apprentice: "chara_3",
  outfit_night_reader: "chara_7",
  outfit_botanist: "chara_9",
  outfit_traveler: "chara_10",
  outfit_stargazer: "chara_14",
  outfit_architect: "chara_16",
  outfit_alchemist: "chara_17",
  outfit_grand_scholar: "chara_20",
};

export const DYE_SPEC_MAP: Record<
  string,
  { hue: number; sat: number; light: number }
> = {
  original: { hue: 0, sat: 1.0, light: 1.0 },
  bamboo_mist: { hue: 145, sat: 0.95, light: 1.04 },
  autumn_maple: { hue: -25, sat: 1.15, light: 1.0 },
  starry_indigo: { hue: 215, sat: 1.08, light: 0.96 },
  golden_pine: { hue: 38, sat: 1.18, light: 1.05 },
  sakura_blush: { hue: 332, sat: 1.05, light: 1.08 },
  moon_silver: { hue: 205, sat: 0.35, light: 1.14 },
  turquoise_jade: { hue: 175, sat: 1.12, light: 1.02 },
  twilight_plum: { hue: 272, sat: 0.96, light: 0.98 },
  amber_tea: { hue: 24, sat: 0.88, light: 0.92 },
  ink_celadon: { hue: 192, sat: 0.65, light: 0.78 },
  apricot_coral: { hue: 12, sat: 1.18, light: 1.06 },
};

export const PET_SPRITE_MAP: Record<string, string> = {
  pet_fox: "fox1",
  pet_cat_orange: "cat1",
  pet_cat_ink: "cat3",
  pet_cat_calico: "cat_extra",
  pet_bunny_snow: "bunny1",
  pet_bunny_chestnut: "bunny2",
  pet_bird_jade: "bird1",
  pet_bird_gold: "bird3",
};

const PET_DEFAULT_NAMES: Record<string, string> = {
  fox1: "赤尾小狐",
  cat1: "橘纹书猫",
  cat3: "墨雪灵猫",
  cat_extra: "三花团子",
  bunny1: "雪耳绒兔",
  bunny2: "松栗小兔",
  bird1: "青羽翠雀",
  bird3: "金冠信雀",
};

// Module-level cooldowns across room transitions so pet chatter feels warm and never spammy.
let lastPetBubbleAt = 0;
let lastPetTapAt = 0;
const PET_ENTRY_COOLDOWN_MS = 20_000;
const PET_TAP_COOLDOWN_MS = 2_800;
const PET_IDLE_DELAY_MS = 28_000;
const PET_IDLE_COOLDOWN_MS = 35_000;
const PET_HOP_DURATION_MS = 300;
const PET_HOP_HEIGHT_PX = 5;

export function resetPetInteractionTimers(): void {
  lastPetBubbleAt = 0;
  lastPetTapAt = 0;
}

export type AppearanceInput = MarketAppearance & {
  sprite_key?: string | null;
  dye_hue?: number | null;
  dye_sat?: number | null;
  dye_light?: number | null;
};

export interface ResolvedAppearance {
  baseSpriteKey: string;
  dyeId: string;
  dyeHue: number;
  dyeSat: number;
  dyeLight: number;
  petSpriteKey: string | null;
  petName: string;
}

export function resolveAppearanceData(
  raw?: MarketAppearance | null,
): ResolvedAppearance {
  const input = raw as AppearanceInput | null | undefined;
  const outfitId = input?.outfit_id || "outfit_default";
  const baseSpriteKey =
    input?.outfit_sprite_key ||
    input?.sprite_key ||
    OUTFIT_SPRITE_MAP[outfitId] ||
    "chara_0";
  const dyeId = input?.dye_id || "original";
  const fallbackDye = DYE_SPEC_MAP[dyeId] ?? DYE_SPEC_MAP.original!;
  const dyeHue =
    typeof input?.dye?.hue === "number"
      ? input.dye.hue
      : typeof input?.dye_hue === "number"
        ? input.dye_hue
        : fallbackDye.hue;
  const dyeSat =
    typeof input?.dye?.sat === "number"
      ? input.dye.sat
      : typeof input?.dye_sat === "number"
        ? input.dye_sat
        : fallbackDye.sat;
  const dyeLight =
    typeof input?.dye?.light === "number"
      ? input.dye.light
      : typeof input?.dye_light === "number"
        ? input.dye_light
        : fallbackDye.light;

  const petSpriteKey =
    input?.pet_sprite_key ||
    (input?.pet_id ? (PET_SPRITE_MAP[input.pet_id] ?? null) : null);
  const petName =
    (input?.pet_name && input.pet_name.trim()) ||
    (petSpriteKey ? (PET_DEFAULT_NAMES[petSpriteKey] ?? "伴学小宠") : "");

  return {
    baseSpriteKey,
    dyeId,
    dyeHue,
    dyeSat,
    dyeLight,
    petSpriteKey,
    petName,
  };
}

export { applyDyePixels, isNeutralDyeSpec };

export function ensureCharacterWalkAnims(
  scene: Phaser.Scene,
  texKey: string,
): void {
  const ref = resolveSheetSprite(scene, texKey);
  if (!ref) return;
  for (let row = 0; row < 4; row += 1) {
    const outdoorKey = `${texKey}_walk_${row}`;
    if (!scene.anims.exists(outdoorKey)) {
      scene.anims.create({
        key: outdoorKey,
        frames: [0, 1, 2, 1].map((col) => ({
          key: ref.key,
          frame: ref.frameOf(row * 3 + col),
        })),
        frameRate: 8,
        repeat: -1,
      });
    }
    const indoorKey = `${texKey}-${row}`;
    if (!scene.anims.exists(indoorKey)) {
      scene.anims.create({
        key: indoorKey,
        frames: [0, 1, 2, 1].map((col) => ({
          key: ref.key,
          frame: ref.frameOf(row * 3 + col),
        })),
        frameRate: 8,
        repeat: -1,
      });
    }
  }
}

export function ensurePetMoveAnims(scene: Phaser.Scene, petKey: string): void {
  const ref = resolveSheetSprite(scene, petKey);
  if (!ref) return;
  const frameRate = petKey.startsWith("bird") ? 10 : 7;
  for (let row = 0; row < 4; row += 1) {
    const key = `${petKey}_pet_move_${row}`;
    if (!scene.anims.exists(key)) {
      scene.anims.create({
        key,
        frames: [0, 1, 2, 1].map((col) => ({
          key: ref.key,
          frame: ref.frameOf(row * 3 + col),
        })),
        frameRate,
        repeat: -1,
      });
    }
  }
}

/**
 * Synchronously resolves or builds the dyed 16×20 spritesheet texture in Phaser's
 * TextureManager (`dyed_${sprite_key}_${dye_id}`), skipping outlines, neutral whites/grays
 * and warm skin pixels so switching outfits or dyes causes zero flicker.
 */
export function resolvePlayerTextureKey(
  scene: Phaser.Scene,
  raw?: MarketAppearance | null,
): string {
  const resolved = resolveAppearanceData(raw);
  const baseKey = hasSheetSprite(scene, resolved.baseSpriteKey)
    ? resolved.baseSpriteKey
    : "chara_0";
  const baseRef = resolveSheetSprite(scene, baseKey);
  if (!baseRef) return "chara_0";

  const isOriginal =
    !resolved.dyeId ||
    resolved.dyeId === "original" ||
    (resolved.dyeHue % 360 === 0 &&
      ((Math.abs(resolved.dyeSat - 1) < 0.01 &&
        Math.abs(resolved.dyeLight - 1) < 0.01) ||
        (resolved.dyeSat === 0 && resolved.dyeLight === 0)));

  if (isOriginal) {
    ensureCharacterWalkAnims(scene, baseKey);
    return baseKey;
  }

  const dyedKey = `dyed_${baseKey}_${resolved.dyeId}`;
  if (!scene.textures.exists(dyedKey)) {
    const sourceTex = scene.textures.get(baseRef.key);
    const sourceImg = sourceTex?.getSourceImage?.() as
      | HTMLImageElement
      | HTMLCanvasElement
      | null;
    if (!sourceImg) {
      ensureCharacterWalkAnims(scene, baseKey);
      return baseKey;
    }
    const sx = baseRef.sheet ? baseRef.sheet.x : 0;
    const sy = baseRef.sheet ? baseRef.sheet.y : 0;
    const width = baseRef.sheet ? baseRef.sheet.w : sourceImg.width || 48;
    const height = baseRef.sheet ? baseRef.sheet.h : sourceImg.height || 80;
    const canvasTex = scene.textures.createCanvas(dyedKey, width, height);
    if (!canvasTex) {
      ensureCharacterWalkAnims(scene, baseKey);
      return baseKey;
    }
    const ctx = canvasTex.getContext();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(sourceImg, sx, sy, width, height, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    applyDyePixels(imageData.data, {
      hue: resolved.dyeHue,
      sat: resolved.dyeSat,
      light: resolved.dyeLight,
    });
    ctx.putImageData(imageData, 0, 0);
    const fw = baseRef.sheet?.fw ?? 16;
    const fh = baseRef.sheet?.fh ?? 20;
    const cols = Math.max(1, Math.floor(width / fw));
    const rows = Math.max(1, Math.floor(height / fh));
    let idx = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        canvasTex.add(idx, 0, col * fw, row * fh, fw, fh);
        idx += 1;
      }
    }
    canvasTex.refresh();
  }

  ensureCharacterWalkAnims(scene, dyedKey);
  return dyedKey;
}

export class PlayerVisualsController {
  private currentTexKey = "chara_0";
  private resolved: ResolvedAppearance;

  private petSprite: Phaser.GameObjects.Sprite | null = null;
  private petShadow: Phaser.GameObjects.Ellipse | null = null;
  private petRow = 0;
  private petKey: string | null = null;
  private petFrameOf: ((idx: number) => string | number) | null = null;
  private petBaseX = 0;
  private petBaseY = 0;
  private hopElapsedMs = 0;
  private hopCyclesLeft = 0;
  private idleElapsedMs = 0;
  private lastPlayerX = Number.NaN;
  private lastPlayerY = Number.NaN;
  private trail: { x: number; y: number }[] = [];
  private speechTimer?: Phaser.Time.TimerEvent;
  private readonly indoor: boolean;
  private dimAlpha = 1;
  private destroyed = false;
  private pendingTextureReloadHandler: (() => void) | null = null;
  private pendingTextureRetryKeys = new Set<string>();

  constructor(
    private readonly scene: WorldSceneSurface,
    private readonly state: WorldState,
    indoor: boolean,
  ) {
    this.indoor = indoor;
    this.resolved = resolveAppearanceData(state.appearance);
  }

  get textureKey(): string {
    return this.currentTexKey;
  }

  get companionSprite() {
    return this.petSprite;
  }

  get walkAnimPrefix(): string {
    return `${this.currentTexKey}_walk_`;
  }

  get indoorAnimPrefix(): string {
    return `${this.currentTexKey}-`;
  }

  attach(): void {
    this.applyAppearance(this.state.appearance, true);
    this.resetTrail();
    this.maybeSchedulePetBubble();
  }

  applyAppearance(
    appearance?: MarketAppearance | null,
    initial = false,
  ): void {
    this.resolved = resolveAppearanceData(appearance);
    const prevTexKey = this.currentTexKey;
    const nextTex = resolvePlayerTextureKey(this.scene, appearance);
    this.currentTexKey = nextTex;

    const player = this.scene.player;
    const playerRef = resolveSheetSprite(this.scene, nextTex);
    if (player && player.scene && playerRef) {
      const row = DIR_ROWS[this.scene.direction] ?? 0;
      const standFrame = playerRef.frameOf(row * 3 + 1);
      const wasPlaying = player.anims?.isPlaying ?? false;
      if (player.texture.key !== playerRef.key) {
        player.setTexture(playerRef.key, standFrame);
      } else if (!wasPlaying && (prevTexKey !== nextTex || initial)) {
        player.setFrame(standFrame);
      }
      if (wasPlaying) {
        const animKey = this.indoor
          ? `${nextTex}-${row}`
          : `${nextTex}_walk_${row}`;
        if (this.scene.anims.exists(animKey)) {
          player.play(animKey, true);
        }
      }
    }

    this.rebuildPet();
    this.ensureAppearanceTexturesLoaded();
  }

  private ensureAppearanceTexturesLoaded(): void {
    if (this.destroyed || this.state.destroyed || !this.scene.load) return;
    const baseKey = this.resolved.baseSpriteKey;
    const petKey = this.resolved.petSpriteKey;
    const needBase =
      Boolean(baseKey) &&
      SRW_CHARA_KEYS.includes(baseKey) &&
      !hasSheetSprite(this.scene, baseKey);
    const petSpec = petKey
      ? (
          SRW_ANIMALS as Readonly<
            Record<string, { url: string; frameWidth: number; frameHeight: number }>
          >
        )[petKey]
      : undefined;
    const needPet = Boolean(petKey && petSpec && !hasSheetSprite(this.scene, petKey));
    if (!needBase && !needPet) return;

    const queuedSet = this.scene.queuedTextures;
    let queued = false;
    if (needBase && !this.pendingTextureRetryKeys.has(baseKey)) {
      const packed = lookupAtlasSheet(baseKey);
      if (packed) {
        if (queueWorldAtlas(this.scene, packed.atlas)) queued = true;
      } else {
        const token = `chara:${baseKey}`;
        if (!queuedSet?.has(token)) {
          queuedSet?.add(token);
          this.scene.load.spritesheet(
            baseKey,
            withWorldAssetVersion(
              `/assets/pixel/sprites/super-retro-world/characters/${baseKey}.png`,
            ),
            SRW_CHARA_FRAME,
          );
          queued = true;
        }
      }
      this.pendingTextureRetryKeys.add(baseKey);
    }
    if (needPet && petKey && petSpec && !this.pendingTextureRetryKeys.has(petKey)) {
      const packed = lookupAtlasSheet(petKey);
      if (packed) {
        if (queueWorldAtlas(this.scene, packed.atlas)) queued = true;
      } else {
        const token = `shared:${petKey}`;
        if (!queuedSet?.has(token)) {
          queuedSet?.add(token);
          this.scene.load.spritesheet(petKey, withWorldAssetVersion(petSpec.url), {
            frameWidth: petSpec.frameWidth,
            frameHeight: petSpec.frameHeight,
          });
          queued = true;
        }
      }
      this.pendingTextureRetryKeys.add(petKey);
    }

    if ((queued || this.scene.load.isLoading()) && !this.pendingTextureReloadHandler) {
      const onComplete = () => {
        this.pendingTextureReloadHandler = null;
        if (this.destroyed || this.state.destroyed) return;
        const latest = resolveAppearanceData(this.state.appearance);
        if (
          (latest.baseSpriteKey && hasSheetSprite(this.scene, latest.baseSpriteKey)) ||
          (latest.petSpriteKey && hasSheetSprite(this.scene, latest.petSpriteKey))
        ) {
          this.applyAppearance(this.state.appearance);
        }
      };
      this.pendingTextureReloadHandler = onComplete;
      this.scene.load.once("complete", onComplete);
      if (!this.scene.load.isLoading()) {
        this.scene.load.start();
      }
    }
  }

  resetTrail(): void {
    const player = this.scene.player;
    if (!player) return;
    const offset = DIR_BACK_OFFSET[this.scene.direction] ?? { dx: 0, dy: 20 };
    const startX = player.x + offset.dx;
    const startY = player.y + offset.dy;
    this.trail = [
      { x: startX, y: startY },
      { x: (startX + player.x) * 0.5, y: (startY + player.y) * 0.5 },
      { x: player.x, y: player.y },
    ];
    if (this.petSprite && this.petSprite.scene) {
      const row = DIR_ROWS[this.scene.direction] ?? 0;
      this.petRow = row;
      this.petBaseX = startX;
      this.petBaseY = startY;
      this.hopElapsedMs = 0;
      this.hopCyclesLeft = 0;
      this.idleElapsedMs = 0;
      this.lastPlayerX = player.x;
      this.lastPlayerY = player.y;
      this.petSprite.setPosition(startX, startY);
      this.petSprite.anims.stop();
      this.petSprite.setFrame(
        this.petFrameOf ? this.petFrameOf(row * 3 + 1) : row * 3 + 1,
      );
      this.syncPetDepth();
    }
  }

  update(delta: number): void {
    this.updatePet(delta);
  }

  setDimAlpha(alpha: number): void {
    this.dimAlpha = Math.max(0.1, Math.min(1, alpha));
    if (this.petSprite?.scene) {
      this.petSprite.setAlpha(this.dimAlpha);
    }
    if (this.petShadow?.scene) {
      this.petShadow.setAlpha(0.22 * this.dimAlpha);
    }
  }

  private rebuildPet(): void {
    const nextKey = this.resolved.petSpriteKey;
    const petRef = nextKey ? resolveSheetSprite(this.scene, nextKey) : null;
    if (!nextKey || !petRef) {
      this.destroyPet();
      return;
    }
    ensurePetMoveAnims(this.scene, nextKey);
    if (
      this.petSprite &&
      this.petSprite.scene &&
      this.petKey === nextKey &&
      this.petSprite.texture?.key === petRef.key
    ) {
      return;
    }

    const prevX = this.petSprite?.x;
    const prevY = this.petSprite?.y;
    this.destroyPet();

    const player = this.scene.player;
    const offset = DIR_BACK_OFFSET[this.scene.direction] ?? { dx: 0, dy: 20 };
    const x = prevX ?? (player ? player.x + offset.dx : 0);
    const y = prevY ?? (player ? player.y + offset.dy : 0);
    const row = DIR_ROWS[this.scene.direction] ?? 0;

    this.petKey = nextKey;
    this.petFrameOf = petRef.frameOf;
    this.petRow = row;
    this.petBaseX = x;
    this.petBaseY = y;
    this.hopElapsedMs = 0;
    this.hopCyclesLeft = 0;
    this.petShadow = this.scene.add
      .ellipse(x, y - 1, 9, 3, 0x1e3025, 0.22)
      .setDepth(0);
    this.petSprite = this.scene.add
      .sprite(x, y, petRef.key, petRef.frameOf(row * 3 + 1))
      .setOrigin(0.5, 1)
      .setDepth(0);
    this.petSprite.setAlpha(this.dimAlpha);
    this.petShadow.setAlpha(0.22 * this.dimAlpha);
    if (typeof this.petSprite.setInteractive === "function") {
      this.petSprite.setInteractive({ useHandCursor: true });
      this.petSprite.on(
        "pointerdown",
        fromWorldCanvas(this.scene.game?.canvas, () => {
          this.petTap();
        }),
      );
    }
    this.syncPetDepth();
  }

  private syncPetDepth(): void {
    if (!this.petSprite || !this.petSprite.scene) return;
    const py = this.petBaseY;
    const spriteDepth = this.indoor ? (py - 12) / 16 + 2.9 : py;
    const shadowDepth = this.indoor ? spriteDepth - 0.5 : py - 0.1;
    if (this.petSprite.depth !== spriteDepth) {
      this.petSprite.setDepth(spriteDepth);
    }
    if (this.petShadow && this.petShadow.scene) {
      this.petShadow.setPosition(this.petBaseX, py - 1);
      if (this.petShadow.depth !== shadowDepth) {
        this.petShadow.setDepth(shadowDepth);
      }
    }
  }

  private startHop(cycles = 1): void {
    if (this.state.reducedMotion || cycles <= 0) return;
    this.hopCyclesLeft = Math.max(this.hopCyclesLeft, cycles);
    if (this.hopElapsedMs <= 0) {
      this.hopElapsedMs = 0.01;
    }
  }

  private currentHopOffset(delta: number): number {
    if (this.state.reducedMotion || this.hopCyclesLeft <= 0) {
      this.hopElapsedMs = 0;
      this.hopCyclesLeft = 0;
      return 0;
    }
    this.hopElapsedMs += Math.max(0, delta);
    while (this.hopElapsedMs >= PET_HOP_DURATION_MS && this.hopCyclesLeft > 0) {
      this.hopElapsedMs -= PET_HOP_DURATION_MS;
      this.hopCyclesLeft -= 1;
    }
    if (this.hopCyclesLeft <= 0) {
      this.hopElapsedMs = 0;
      return 0;
    }
    const progress = this.hopElapsedMs / PET_HOP_DURATION_MS;
    return Math.sin(progress * Math.PI) * PET_HOP_HEIGHT_PX;
  }

  private speakAbovePet(text: string, durationMs = 3600): void {
    if (!text || !this.petSprite || !this.petSprite.scene) return;
    const pet = this.petSprite;
    const speaker = this.resolved.petName || "伴学小宠";
    this.scene.showSpeech({
      speaker,
      text,
      kind: "animal",
      wx: this.petBaseX,
      wy: this.petBaseY - 22,
      durationMs,
      follow: () => (pet.scene ? { wx: this.petBaseX, wy: this.petBaseY - 22 } : null),
    });
  }

  private petTap(): void {
    if (
      this.state.destroyed ||
      this.state.paused ||
      this.scene.transitioning ||
      !this.petSprite ||
      !this.petSprite.scene ||
      !this.petKey
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastPetTapAt < PET_TAP_COOLDOWN_MS) return;
    lastPetTapAt = now;
    lastPetBubbleAt = now;
    this.idleElapsedMs = 0;
    if (this.speechTimer) {
      this.speechTimer.remove();
      this.speechTimer = undefined;
    }
    this.startHop(1);
    const line = pickPetTapLine(this.petKey);
    this.speakAbovePet(line, 3200);
  }

  celebrate(event: PetCelebrationEvent): boolean {
    if (
      this.state.destroyed ||
      this.state.paused ||
      this.scene.transitioning ||
      !this.petSprite ||
      !this.petSprite.scene ||
      !this.petKey
    ) {
      return false;
    }
    if (this.speechTimer) {
      this.speechTimer.remove();
      this.speechTimer = undefined;
    }
    const now = Date.now();
    lastPetBubbleAt = now;
    this.idleElapsedMs = 0;
    this.startHop(event.kind === "chapter_clear" ? 2 : 1);
    const line = pickPetCelebrationLine(event, this.petKey);
    this.speakAbovePet(line, 4200);
    return true;
  }

  private updatePet(delta: number): void {
    if (!this.petSprite || !this.petSprite.scene || !this.scene.player) return;
    const px = this.scene.player.x;
    const py = this.scene.player.y;

    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(px - last.x, py - last.y) >= 2) {
      this.trail.push({ x: px, y: py });
      if (this.trail.length > 48) {
        this.trail.shift();
      }
    }

    // Walk backward along player's trail to find point ~20px behind the player
    let targetX = this.petBaseX;
    let targetY = this.petBaseY;
    const followDist = 20;
    let acc = 0;
    let found = false;
    for (let i = this.trail.length - 1; i > 0; i -= 1) {
      const a = this.trail[i]!;
      const b = this.trail[i - 1]!;
      const seg = Math.hypot(a.x - b.x, a.y - b.y);
      if (acc + seg >= followDist) {
        const ratio = seg > 1e-4 ? (followDist - acc) / seg : 0;
        targetX = a.x + (b.x - a.x) * ratio;
        targetY = a.y + (b.y - a.y) * ratio;
        found = true;
        break;
      }
      acc += seg;
    }
    if (!found && this.trail.length > 0) {
      targetX = this.trail[0]!.x;
      targetY = this.trail[0]!.y;
    }

    // If somehow too far (e.g., teleported), snap closer smoothly
    const distToPlayer = Math.hypot(px - this.petBaseX, py - this.petBaseY);
    if (distToPlayer > 110) {
      this.resetTrail();
      return;
    }

    const dx = targetX - this.petBaseX;
    const dy = targetY - this.petBaseY;
    const dist = Math.hypot(dx, dy);
    const dt = Math.min(0.05, Math.max(0.001, delta / 1000));

    if (dist > 1.2 && !this.state.paused && !this.scene.transitioning) {
      const speed = Math.min(132, Math.max(46, dist * 4.5));
      const step = Math.min(dist, speed * dt);
      this.petBaseX += (dx / dist) * step;
      this.petBaseY += (dy / dist) * step;
      const row =
        Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 2 : 1) : dy >= 0 ? 0 : 3;
      this.petRow = row;
      const animKey = `${this.petKey}_pet_move_${row}`;
      if (!this.state.reducedMotion && this.scene.anims.exists(animKey)) {
        this.petSprite.play(animKey, true);
      } else {
        this.petSprite.anims.stop();
        this.petSprite.setFrame(
          this.petFrameOf ? this.petFrameOf(row * 3 + 1) : row * 3 + 1,
        );
      }
    } else {
      this.petSprite.anims.stop();
      this.petSprite.setFrame(
        this.petFrameOf ? this.petFrameOf(this.petRow * 3 + 1) : this.petRow * 3 + 1,
      );
    }

    const hopOffset = this.currentHopOffset(delta);
    this.petSprite.setPosition(this.petBaseX, this.petBaseY - hopOffset);
    this.syncPetDepth();

    // Gentle low-frequency idle chatter when standing still in open world
    if (this.state.paused || this.scene.transitioning || this.state.destroyed) {
      this.idleElapsedMs = 0;
      this.lastPlayerX = px;
      this.lastPlayerY = py;
      return;
    }
    const playerMoved =
      Number.isNaN(this.lastPlayerX) ||
      Math.hypot(px - this.lastPlayerX, py - this.lastPlayerY) >= 1.5;
    this.lastPlayerX = px;
    this.lastPlayerY = py;
    if (playerMoved || dist > 1.2) {
      this.idleElapsedMs = 0;
      return;
    }
    this.idleElapsedMs += Math.max(0, delta);
    if (this.idleElapsedMs >= PET_IDLE_DELAY_MS) {
      this.idleElapsedMs = 0;
      const now = Date.now();
      if (now - lastPetBubbleAt >= PET_IDLE_COOLDOWN_MS) {
        lastPetBubbleAt = now;
        const line = pickPetIdleLine({
          mapKey: this.scene.mapKey,
          petKey: this.petKey,
          phase: this.scene.atmosphere?.phase,
          raining: this.scene.raining,
        });
        this.speakAbovePet(line, 3600);
      }
    }
  }

  private maybeSchedulePetBubble(): void {
    if (this.speechTimer) {
      this.speechTimer.remove();
      this.speechTimer = undefined;
    }
    if (!this.petSprite || !this.petKey) return;
    const now = Date.now();
    if (now - lastPetBubbleAt < PET_ENTRY_COOLDOWN_MS) return;
    // Occasional gentle greeting (~55% chance on entering any area; zero LLM calls)
    if (Math.random() > 0.55) return;

    const line = pickPetEntryLine({
      mapKey: this.scene.mapKey,
      petKey: this.petKey,
      phase: this.scene.atmosphere?.phase,
      raining: this.scene.raining,
    });
    if (!line) return;

    lastPetBubbleAt = now;
    this.speechTimer = this.scene.time.delayedCall(650, () => {
      this.speechTimer = undefined;
      if (
        this.state.destroyed ||
        this.state.paused ||
        this.scene.transitioning ||
        !this.petSprite ||
        !this.petSprite.scene
      ) {
        return;
      }
      this.speakAbovePet(line, 3600);
    });
  }

  private destroyPet(): void {
    if (this.speechTimer) {
      this.speechTimer.remove();
      this.speechTimer = undefined;
    }
    this.petSprite?.destroy();
    this.petShadow?.destroy();
    this.petSprite = null;
    this.petShadow = null;
    this.petKey = null;
    this.petFrameOf = null;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.pendingTextureReloadHandler && this.scene.load) {
      this.scene.load.off("complete", this.pendingTextureReloadHandler);
      this.pendingTextureReloadHandler = null;
    }
    this.pendingTextureRetryKeys.clear();
    this.destroyPet();
    this.trail = [];
  }
}
