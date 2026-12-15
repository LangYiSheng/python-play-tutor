import type Phaser from "phaser";
import { SRW_TILESET_KEY } from "../config/srwAssets.config";
import { footInset, groundOffset } from "./actorGround";
import { shadowProjection, type VillageLighting } from "./atmosphere";
import { resolveStaticSprite } from "./atlasRuntime";
import type { TownMeta } from "./townMeta";
import type { MarketTownMeta, WorldSceneSurface } from "./types";

type Projection = ReturnType<typeof shadowProjection>;
type Surface = { texture: Phaser.Textures.Texture; ctx: CanvasRenderingContext2D };
type Slot = { image: Phaser.GameObjects.Image; frame?: Phaser.Textures.Frame; flipX?: boolean; inset: number };

// A 32×32 farmer is the largest actor. Padding keeps the longest sunrise
// silhouette clear of adjacent frames even when filtering is enabled.
const SLOT_W = 96;
const SLOT_H = 24;
const INK = "#15273d";

function createSurface(scene: WorldSceneSurface, name: string, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  // A plain texture keeps only the canvas, avoiding CanvasTexture's CPU pixel copy.
  const texture = scene.textures.create(`town_cast_${name}_${scene.bakedTownSerial}`, canvas);
  if (!texture) return;
  texture.add("__BASE", 0, 0, 0, width, height);
  return { texture, ctx };
}

function cast(
  ctx: CanvasRenderingContext2D,
  light: Projection,
  frame: Phaser.Textures.Frame,
  x: number,
  y: number,
  flipX = false,
) {
  const { cutX, cutY, cutWidth: w, cutHeight: h, source } = frame;
  if (source.image instanceof Uint8Array) return;
  ctx.save();
  // Project the extracted atlas rectangle about its bottom centre. Only the
  // source's horizontal axis flips when the actor turns, never the light.
  ctx.transform(flipX ? -1 : 1, 0, -light.x, -light.y, x, y);
  ctx.drawImage(source.image, cutX, cutY, w, h, -w / 2, -h, w, h);
  ctx.restore();
}

function tint(ctx: CanvasRenderingContext2D, y: number, height: number) {
  ctx.globalCompositeOperation = "source-atop";
  ctx.fillStyle = INK;
  ctx.fillRect(0, y, ctx.canvas.width, height);
  ctx.globalCompositeOperation = "source-over";
}

/** The sole outdoor shadow pass, split into scenery and moving actors. */
export class TownShadows {
  private readonly ground?: Surface;
  private readonly scenery?: Phaser.GameObjects.Image;
  private readonly sheet?: Surface;
  private readonly slots: Slot[] = [];
  private light?: Projection;

  constructor(private readonly scene: WorldSceneSurface, private readonly meta: TownMeta) {
    if (!scene.game.renderer) return;
    const { renderBounds: bounds, tileSize } = meta;
    const width = bounds.width * tileSize;
    const height = bounds.height * tileSize;
    const limit = "gl" in scene.game.renderer ? 1536 : 1024;
    const scale = Math.min(1, limit / Math.max(width, height));
    this.ground = createSurface(scene, "ground", Math.ceil(width * scale), Math.ceil(height * scale));
    if (this.ground) {
      this.scenery = scene.add.image(bounds.x * tileSize, bounds.y * tileSize, this.ground.texture)
        .setOrigin(0, 0).setDisplaySize(width, height).setDepth(-900).setVisible(false);
    }

    // One small shared strip, one row per moving sprite, including player and pet.
    const count = meta.villagers.length + meta.farmers.length + meta.wildlife.length + 2;
    this.sheet = createSurface(scene, "actors", SLOT_W, SLOT_H * count);
    if (!this.sheet) return;
    for (let i = 0; i < count; i++) {
      this.sheet.texture.add(i, 0, 0, i * SLOT_H, SLOT_W, SLOT_H);
      const image = scene.add.image(0, 0, this.sheet.texture, i)
        .setOrigin(0.5, 0).setDepth(-800).setVisible(false);
      this.slots.push({ image, inset: 0 });
    }
  }

  apply(atmosphere: VillageLighting, raining: boolean) {
    const next = shadowProjection(atmosphere, raining);
    const changed = !this.light || next.x !== this.light.x || next.y !== this.light.y;
    this.light = next;
    this.scenery?.setAlpha(next.alpha).setVisible(next.alpha > 0);
    if (!changed) return;
    for (const slot of this.slots) slot.frame = undefined;
    if (this.ground && next.alpha > 0) this.bake(this.ground, next);
  }

  private bake({ texture, ctx }: Surface, light: Projection) {
    const { scene, meta } = this;
    const manifest = scene.atlasManifest;
    if (!manifest) return;
    const { renderBounds: bounds, tileSize } = meta;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.scale(width / (bounds.width * tileSize), height / (bounds.height * tileSize));
    ctx.translate(-bounds.x * tileSize, -bounds.y * tileSize);

    const draw = (url: string | undefined, x: number, y: number) => {
      if (!url) return;
      const ref = resolveStaticSprite(scene, url);
      if (ref) cast(ctx, light, scene.textures.get(ref.key).get(ref.frame), x, y);
    };
    for (const house of meta.buildings) {
      draw(manifest.houses[house.houseKey]?.url, house.spriteX, house.spriteY);
    }
    for (const tree of meta.surroundTrees) draw(manifest.props[tree.spriteKey]?.url, tree.x, tree.y);
    for (const prop of meta.props) {
      if (prop.spriteKey === "town_tiles" && prop.tileFrame !== undefined) {
        const tiles = scene.textures.get(SRW_TILESET_KEY);
        const key = `t_${prop.tileFrame}`;
        if (tiles.has(key)) cast(ctx, light, tiles.get(key), prop.x, prop.y);
      } else {
        draw(manifest.props[prop.spriteKey]?.url, prop.x, prop.y);
      }
    }
    for (const prop of (meta as MarketTownMeta).customProps ?? []) {
      draw(prop.texture, (prop.tileX + 0.5) * tileSize, (prop.tileY + 1) * tileSize);
    }
    ctx.restore();
    // Colour the union once, so overlapping crowns never black out the ground.
    tint(ctx, 0, height);
    texture.source[0]!.update();
  }

  update(actors: readonly Phaser.GameObjects.Sprite[]) {
    const { light, sheet } = this;
    if (!light || !sheet) return;
    const view = this.scene.cameras.main.worldView;
    let dirty = false;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      const actor = actors[i];
      if (!actor?.visible || !light.alpha || actor.alpha <= 0 ||
          actor.x < view.x - 64 || actor.x > view.right + 64 ||
          actor.y < view.y - 80 || actor.y > view.bottom + 64) {
        slot.image.setVisible(false);
        continue;
      }
      if (slot.frame !== actor.frame || slot.flipX !== actor.flipX) {
        const top = i * SLOT_H;
        sheet.ctx.clearRect(0, top, SLOT_W, SLOT_H);
        cast(sheet.ctx, light, actor.frame, SLOT_W / 2, top, actor.flipX);
        tint(sheet.ctx, top, SLOT_H);
        slot.frame = actor.frame;
        slot.flipX = actor.flipX;
        slot.inset = footInset(actor);
        dirty = true;
      }
      // Shift both axes of the projected frame to its foot line. Unpadded
      // walkers overlap their shadow by one pixel to keep steps connected.
      const offset = groundOffset(actor, slot.inset);
      const groundY = actor.y + offset - (slot.inset ? 0 : 1);
      slot.image.setVisible(true)
        .setPosition(actor.x + offset * light.x, groundY + offset * light.y)
        .setAlpha(light.alpha * actor.alpha * 1.18);
    }
    // Moving a shadow is only a transform. Upload once when poses actually change.
    if (dirty) sheet.texture.source[0]!.update();
  }

  destroy() {
    this.scenery?.destroy();
    for (const slot of this.slots) slot.image.destroy();
    this.slots.length = 0;
    if (this.ground) this.scene.textures.remove(this.ground.texture.key);
    if (this.sheet) this.scene.textures.remove(this.sheet.texture.key);
  }
}
