import Phaser from "phaser";
import { applyDyePixels, isNeutralDyeSpec } from "../../shared/dyePixels";
import type { MarketAppearance } from "../../shared/marketTypes";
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

const PET_ROOM_QUOTES: Record<string, readonly string[]> = {
  mayor_hall: [
    "稳住节奏，平时练过的都派得上用场！",
    "镇长考场气氛好认真，我就在一旁陪你。",
  ],
  library: [
    "书香真好闻，翻一页讲义就多一分底气。",
    "慢慢看，把概念理顺最省力啦。",
  ],
  workshop: [
    "每做对一道小题，思维就更锋利一点！",
    "遇到卡壳别急，换个角度再读一遍题干。",
  ],
  arena: [
    "写代码像搭积木，先跑通最小样例吧！",
    "报错信息都是线索，我们一行一行看。",
  ],
  market_hub: [
    "松荫集真热闹呀，风里都是松果香！",
    "逛完集市别忘了回小屋看看摆设哦。",
  ],
  market_cottage: [
    "回到自己的小屋最放松啦，暖烘烘的！",
    "墙上的代码画框挂得真气派呀。",
  ],
};

// Module-level cooldown across room transitions so pet chatter feels natural and never spammy.
let lastPetBubbleAt = 0;
const PET_BUBBLE_COOLDOWN_MS = 22_000;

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
  if (!scene.textures.exists(texKey)) return;
  for (let row = 0; row < 4; row += 1) {
    const outdoorKey = `${texKey}_walk_${row}`;
    if (!scene.anims.exists(outdoorKey)) {
      scene.anims.create({
        key: outdoorKey,
        frames: [
          { key: texKey, frame: row * 3 + 0 },
          { key: texKey, frame: row * 3 + 1 },
          { key: texKey, frame: row * 3 + 2 },
          { key: texKey, frame: row * 3 + 1 },
        ],
        frameRate: 8,
        repeat: -1,
      });
    }
    const indoorKey = `${texKey}-${row}`;
    if (!scene.anims.exists(indoorKey)) {
      scene.anims.create({
        key: indoorKey,
        frames: [
          { key: texKey, frame: row * 3 + 0 },
          { key: texKey, frame: row * 3 + 1 },
          { key: texKey, frame: row * 3 + 2 },
        ],
        frameRate: 8,
        repeat: -1,
      });
    }
  }
}

export function ensurePetMoveAnims(scene: Phaser.Scene, petKey: string): void {
  if (!scene.textures.exists(petKey)) return;
  const frameRate = petKey.startsWith("bird") ? 10 : 7;
  for (let row = 0; row < 4; row += 1) {
    const key = `${petKey}_pet_move_${row}`;
    if (!scene.anims.exists(key)) {
      scene.anims.create({
        key,
        frames: [
          { key: petKey, frame: row * 3 + 0 },
          { key: petKey, frame: row * 3 + 1 },
          { key: petKey, frame: row * 3 + 2 },
          { key: petKey, frame: row * 3 + 1 },
        ],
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
  const baseKey = scene.textures.exists(resolved.baseSpriteKey)
    ? resolved.baseSpriteKey
    : "chara_0";
  if (!scene.textures.exists(baseKey)) return "chara_0";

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
    const sourceTex = scene.textures.get(baseKey);
    const sourceImg = sourceTex.getSourceImage() as
      | HTMLImageElement
      | HTMLCanvasElement
      | null;
    if (!sourceImg) {
      ensureCharacterWalkAnims(scene, baseKey);
      return baseKey;
    }
    const width = sourceImg.width || 48;
    const height = sourceImg.height || 80;
    const canvasTex = scene.textures.createCanvas(dyedKey, width, height);
    if (!canvasTex) {
      ensureCharacterWalkAnims(scene, baseKey);
      return baseKey;
    }
    const ctx = canvasTex.getContext();
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(sourceImg, 0, 0);
    const imageData = ctx.getImageData(0, 0, width, height);
    applyDyePixels(imageData.data, {
      hue: resolved.dyeHue,
      sat: resolved.dyeSat,
      light: resolved.dyeLight,
    });
    ctx.putImageData(imageData, 0, 0);
    const cols = Math.max(1, Math.floor(width / 16));
    const rows = Math.max(1, Math.floor(height / 20));
    let idx = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        canvasTex.add(idx, 0, col * 16, row * 20, 16, 20);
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
  private trail: { x: number; y: number }[] = [];
  private speechTimer?: Phaser.Time.TimerEvent;
  private readonly indoor: boolean;
  private dimAlpha = 1;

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
    const nextTex = resolvePlayerTextureKey(this.scene, appearance);
    this.currentTexKey = nextTex;

    const player = this.scene.player;
    if (player && player.scene) {
      const row = DIR_ROWS[this.scene.direction] ?? 0;
      const wasPlaying = player.anims?.isPlaying ?? false;
      if (player.texture.key !== nextTex) {
        player.setTexture(nextTex, row * 3 + 1);
      }
      if (wasPlaying) {
        const animKey = this.indoor
          ? `${nextTex}-${row}`
          : `${nextTex}_walk_${row}`;
        if (this.scene.anims.exists(animKey)) {
          player.play(animKey, true);
        }
      } else if (initial) {
        player.setFrame(row * 3 + 1);
      }
    }

    this.rebuildPet();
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
      this.petSprite.setPosition(startX, startY);
      this.petSprite.anims.stop();
      this.petSprite.setFrame(row * 3 + 1);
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
    if (!nextKey || !this.scene.textures.exists(nextKey)) {
      this.destroyPet();
      return;
    }
    ensurePetMoveAnims(this.scene, nextKey);
    if (this.petSprite && this.petSprite.scene && this.petKey === nextKey) {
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
    this.petRow = row;
    this.petShadow = this.scene.add
      .ellipse(x, y - 1, 9, 3, 0x1e3025, 0.22)
      .setDepth(0);
    this.petSprite = this.scene.add
      .sprite(x, y, nextKey, row * 3 + 1)
      .setOrigin(0.5, 1)
      .setDepth(0);
    this.petSprite.setAlpha(this.dimAlpha);
    this.petShadow.setAlpha(0.22 * this.dimAlpha);
    this.syncPetDepth();
  }

  private syncPetDepth(): void {
    if (!this.petSprite || !this.petSprite.scene) return;
    const py = this.petSprite.y;
    const spriteDepth = this.indoor ? (py - 12) / 16 + 2.9 : py;
    const shadowDepth = this.indoor ? spriteDepth - 0.5 : py - 0.1;
    if (this.petSprite.depth !== spriteDepth) {
      this.petSprite.setDepth(spriteDepth);
    }
    if (this.petShadow && this.petShadow.scene) {
      this.petShadow.setPosition(this.petSprite.x, py - 1);
      if (this.petShadow.depth !== shadowDepth) {
        this.petShadow.setDepth(shadowDepth);
      }
    }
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
    let targetX = this.petSprite.x;
    let targetY = this.petSprite.y;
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
    const distToPlayer = Math.hypot(px - this.petSprite.x, py - this.petSprite.y);
    if (distToPlayer > 110) {
      this.resetTrail();
      return;
    }

    const dx = targetX - this.petSprite.x;
    const dy = targetY - this.petSprite.y;
    const dist = Math.hypot(dx, dy);
    const dt = Math.min(0.05, Math.max(0.001, delta / 1000));

    if (dist > 1.2 && !this.state.paused && !this.scene.transitioning) {
      const speed = Math.min(132, Math.max(46, dist * 4.5));
      const step = Math.min(dist, speed * dt);
      this.petSprite.setPosition(
        this.petSprite.x + (dx / dist) * step,
        this.petSprite.y + (dy / dist) * step,
      );
      const row =
        Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 2 : 1) : dy >= 0 ? 0 : 3;
      this.petRow = row;
      const animKey = `${this.petKey}_pet_move_${row}`;
      if (!this.state.reducedMotion && this.scene.anims.exists(animKey)) {
        this.petSprite.play(animKey, true);
      } else {
        this.petSprite.anims.stop();
        this.petSprite.setFrame(row * 3 + 1);
      }
    } else {
      this.petSprite.anims.stop();
      this.petSprite.setFrame(this.petRow * 3 + 1);
    }

    this.syncPetDepth();
  }

  private maybeSchedulePetBubble(): void {
    if (this.speechTimer) {
      this.speechTimer.remove();
      this.speechTimer = undefined;
    }
    if (!this.petSprite || !this.petKey) return;
    const quotes = PET_ROOM_QUOTES[this.scene.mapKey];
    if (!quotes || !quotes.length) return;
    const now = Date.now();
    if (now - lastPetBubbleAt < PET_BUBBLE_COOLDOWN_MS) return;
    // Occasional gentle encouragement (~45% chance on room entry; zero LLM calls)
    if (Math.random() > 0.45) return;

    lastPetBubbleAt = now;
    const line = quotes[Math.floor(Math.random() * quotes.length)]!;
    const speaker = this.resolved.petName || "伴学小宠";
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
      const pet = this.petSprite;
      this.scene.showSpeech({
        speaker,
        text: line,
        kind: "animal",
        wx: pet.x,
        wy: pet.y - 22,
        durationMs: 3600,
        follow: () => (pet.scene ? { wx: pet.x, wy: pet.y - 22 } : null),
      });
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
  }

  destroy(): void {
    this.destroyPet();
    this.trail = [];
  }
}
