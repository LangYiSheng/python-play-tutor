import type Phaser from "phaser";
import type { VillageLighting } from "./atmosphere";
import {
  bridgeBounds, reflectionLayout, waterMaskRects, WAVE_PAD, type SurfacePatch,
} from "./reflectionLayout";
import type { TownMeta } from "./townMeta";
import type { WorldSceneSurface } from "./types";

type Context = CanvasRenderingContext2D;
type Sprite = Phaser.GameObjects.Sprite;
type Frame = Phaser.Textures.Frame;
type Patch = SurfacePatch & { image: Phaser.GameObjects.Image };
type Mirror = { x: number; y: number; w: number; h: number; frame: Frame };
type Glint = { x: number; y: number; color: string; strength: number };

function scratch(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d");
}

function drawMirror(ctx: Context, frame: Frame, x: number, y: number, w: number, h: number, flipX = false) {
  const source = frame.source.image;
  if (!source || source instanceof Uint8Array) return;
  ctx.save();
  ctx.translate(Math.round(x + (flipX ? w : 0)), Math.round(y));
  ctx.scale(flipX ? -1 : 1, -1);
  ctx.drawImage(source, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, -h, w, h);
  ctx.restore();
}

function drawMask(ctx: Context, patches: SurfacePatch[], meta: TownMeta) {
  const bridges = bridgeBounds(meta);
  for (const p of patches) {
    ctx.save();
    ctx.translate(p.u - p.x, p.v - p.y);
    ctx.beginPath();
    ctx.rect(p.x, p.y, p.w, p.h);
    ctx.clip();
    for (const cell of p.cells) {
      for (const r of waterMaskRects(cell)) ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    for (const b of bridges) ctx.clearRect(b.x, b.y, b.w, b.h);
    ctx.restore();
  }
}

// In this orthographic view each object mirrors about its own ground contact.
// Shorelines and decks only clip the result. They never move the image.
function mirroredY(groundY: number, sourceY: number) {
  return 2 * groundY - sourceY;
}

function glints(meta: TownMeta, sky: VillageLighting): Glint[] {
  const points: Glint[] = [];
  for (const b of meta.buildings) {
    for (const w of b.windows) {
      points.push({
        x: Math.round(w.x + w.w / 2), y: Math.round(mirroredY(b.spriteY, w.y + w.h / 2)),
        color: "#ffd68a", strength: sky.windowGlow,
      });
    }
  }
  for (const l of meta.lights) {
    const prop = meta.props.find(p => Math.abs(p.x - l.x) <= 6 && p.y > l.y && p.y - l.y <= 25 &&
      (p.spriteKey.includes("lamp") || p.spriteKey.includes("crystal")));
    const base = prop?.y ?? l.y + (l.kind === "fire" ? 12 : 16);
    points.push({
      x: Math.round(l.x), y: Math.round(mirroredY(base, l.y)),
      color: l.kind === "arcane" ? "#8af4ff" : l.kind === "fire" ? "#ffad5e" : "#ffcf77",
      strength: (l.alwaysOn ? 1 : sky.lampGlow) * Math.min(1, l.alpha * 1.5),
    });
  }
  return points;
}

function paintScenery(ctx: Context, p: SurfacePatch, mirrors: Mirror[], lights: Glint[], sky: VillageLighting) {
  ctx.save();
  ctx.translate(p.u - p.x, p.v - p.y);
  ctx.beginPath();
  ctx.rect(p.x - WAVE_PAD, p.y, p.w + WAVE_PAD * 2, p.h);
  ctx.clip();
  const night = sky.phase === "night";
  const dusk = sky.phase === "dusk";
  ctx.fillStyle = night ? "#1b315c30" : dusk ? "#ffc79425" : "#b0e7f213";
  ctx.fillRect(p.x - WAVE_PAD, p.y, p.w + WAVE_PAD * 2, p.h);
  ctx.globalAlpha = 0.57;
  for (const m of mirrors) {
    if (m.x > p.x + p.w + WAVE_PAD || m.x + m.w < p.x - WAVE_PAD || m.y >= p.y + p.h || m.y + m.h <= p.y) continue;
    drawMirror(ctx, m.frame, m.x, m.y, m.w, m.h);
  }
  ctx.globalCompositeOperation = "screen";
  for (const { x, y, strength, color } of lights) {
    if (strength < 0.01 || x < p.x - 10 || x > p.x + p.w + 10 || y < p.y - 16 || y > p.y + p.h + 10) continue;
    const glow = ctx.createRadialGradient(x, y, 1, x, y, 10);
    glow.addColorStop(0, color);
    glow.addColorStop(1, color + "00");
    ctx.fillStyle = glow;
    ctx.globalAlpha = strength * 0.8;
    ctx.fillRect(x - 10, y - 10, 20, 20);
    ctx.fillStyle = color;
    for (let i = 0; i < 7; i++) {
      ctx.globalAlpha = strength * (0.94 - i * 0.13);
      ctx.fillRect(x - 2 + (i % 2), y - 2 + i * 2, 3 + i % 3, 1);
    }
  }
  ctx.restore();
}

function rainRing(ctx: Context, x: number, y: number, age: number) {
  const rx = Math.round(1 + age * 6);
  const ry = Math.round(rx * 0.43);
  ctx.globalAlpha = (1 - age) * 0.74;
  ctx.fillStyle = "#dcffff";
  ctx.fillRect(x - rx, y, 2, 1);
  ctx.fillRect(x + rx - 1, y, 2, 1);
  ctx.fillRect(x - (rx >> 1), y + ry, rx, 1);
  ctx.fillRect(x - (rx >> 1), y - ry, rx, 1);
  if (age < 0.25) ctx.fillRect(x, y - 2, 1, 2);
}

/** A single packed CanvasTexture for both renderers. No scene capture or per-frame pixel reads. */
export class TownReflections {
  private readonly patches: Patch[] = [];
  private readonly mirrors: Mirror[] = [];
  private readonly texture?: Phaser.Textures.CanvasTexture;
  private readonly mask?: Context;
  private readonly scenery?: Context;
  private raining = false;
  private lightingKey = "";
  private nextFrame = 0;
  private still = false;
  private lastPose = "";

  constructor(private readonly scene: WorldSceneSurface, private readonly meta: TownMeta) {
    const { patches, width, height } = reflectionLayout(meta);
    if (!height || typeof document === "undefined") return;
    const mask = scratch(width, height), scenery = scratch(width, height);
    if (!mask || !scenery) return;
    const key = `town_reflections_${scene.bakedTownSerial}`;
    const texture = scene.textures.createCanvas(key, width, height);
    if (!texture) return;
    this.texture = texture;
    this.mask = mask;
    this.scenery = scenery;
    scenery.imageSmoothingEnabled = texture.context.imageSmoothingEnabled = false;
    drawMask(mask, patches, meta);

    // Only bottom-anchored scenery belongs in the reflection. Exclude the ground,
    // overhead markers, lighting effects and sprites that will move after construction.
    for (const child of scene.children.getChildren()) {
      if (child.type !== "Image") continue;
      const image = child as Phaser.GameObjects.Image;
      if (image.originY !== 1 || image.y < 0 || image.y >= meta.height * 16 ||
          image.x < 0 || image.x >= meta.width * 16) continue;
      const w = image.displayWidth;
      const x = image.x - image.originX * w;
      const crest = meta.buildings.find(b => b.crestKey && b.spriteX === image.x &&
        b.spriteY + (b.crestOffY ?? -30) === image.y);
      this.mirrors.push({
        x, y: crest ? mirroredY(crest.spriteY, image.y) : image.y,
        w, h: image.displayHeight, frame: image.frame,
      });
    }
    this.mirrors.sort((a, b) => a.y - b.y);
    patches.forEach((p, index) => {
      const frame = String(index);
      texture.add(frame, 0, p.u, p.v, p.w, p.h);
      const image = scene.add.image(p.x, p.y, key, frame).setOrigin(0, 0).setDepth(-40);
      this.patches.push({ ...p, image });
    });
  }

  apply(sky: VillageLighting, raining: boolean) {
    if (!this.scenery) return;
    if (this.raining !== raining) this.nextFrame = 0;
    this.raining = raining;
    const key = [sky.phase, Math.round(sky.lampGlow * 32), Math.round(sky.windowGlow * 32)].join("/");
    if (key === this.lightingKey) return;
    this.lightingKey = key;
    this.nextFrame = 0;
    const ctx = this.scenery;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const lights = glints(this.meta, sky);
    for (const p of this.patches) paintScenery(ctx, p, this.mirrors, lights, sky);
  }

  update(time: number, actors: readonly Sprite[], reducedMotion: boolean, lowPower: boolean) {
    if (!this.texture || !this.scenery || !this.mask || !this.lightingKey) return;
    if (this.still === reducedMotion && time < this.nextFrame) return;
    const view = this.scene.cameras.main.worldView;
    const visible = this.patches.filter(p => view.width <= 0 ||
      (p.x + p.w >= view.x - 32 && p.y + p.h >= view.y - 32 &&
        p.x < view.right + 32 && p.y < view.bottom + 32));
    if (reducedMotion) {
      const pose = actors.filter(a => a.visible).map(a =>
        `${Math.round(a.x)},${Math.round(a.y)},${a.frame.name},${a.flipX}`).join("|") +
        visible.map(p => p.image.frame.name).join(",");
      if (this.nextFrame && this.still && this.lastPose === pose) {
        this.nextFrame = time + (lowPower ? 150 : 67);
        return;
      }
      this.lastPose = pose;
    }
    this.nextFrame = time + (lowPower ? 150 : 67);
    this.still = reducedMotion;
    if (!visible.length) return;
    const ctx = this.texture.context;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const scene = this.scenery.canvas;
    const reflected = actors.filter(a => a.visible && a.alpha > 0).map(a => {
      // Flying birds sort 40 units above their ground depth. Pets can hop.
      const rise = a.depth - a.y;
      const altitude = rise >= 40 ? rise - 40 : Math.max(0, rise || 0);
      return { actor: a, base: mirroredY(a.y + altitude, a.y) };
    });
    for (const p of visible) {
      const { u, v, w, h, x, y } = p;
      ctx.globalAlpha = 1;
      if (reducedMotion || lowPower) {
        ctx.drawImage(scene, u, v, w, h, u, v, w, h);
      } else {
        for (let row = 0; row < h; row += 2) {
          const phase = (y + row) * 0.56;
          const dx = Math.round(1.1 * Math.sin(phase + time * 0.0026)
            + 0.56 * Math.cos(phase * 2.7 - time * 0.003));
          const strip = Math.min(2, h - row);
          ctx.drawImage(scene, u + dx, v + row, w, strip, u, v + row, w, strip);
        }
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(u, v, w, h);
      ctx.clip();
      ctx.translate(u - x, v - y);
      for (const { actor: a, base } of reflected) {
        if (base >= y + h || base + a.displayHeight <= y ||
            a.x + a.displayWidth / 2 <= x || a.x - a.displayWidth / 2 >= x + w) continue;
        ctx.globalAlpha = a.alpha * 0.58;
        drawMirror(ctx, a.frame, a.x - a.displayWidth / 2, base, a.displayWidth, a.displayHeight, a.flipX);
      }
      if (!reducedMotion && this.raining) {
        const period = lowPower ? 2150 : 1360;
        const tick = time + x * 31 + y * 17;
        const age = (tick % period) / 570;
        if (age < 1) {
          const seed = Math.floor(tick / period) * 53 + x + y;
          rainRing(ctx, x + 5 + seed % (w - 10), y + Math.floor(h / 2), age);
        }
      }
      ctx.restore();
    }
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(this.mask.canvas, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    this.texture.refresh();
  }

  destroy() {
    for (const p of this.patches) p.image.destroy();
    this.patches.length = this.mirrors.length = 0;
    if (this.texture) this.scene.textures.remove(this.texture.key);
    if (this.scenery) this.scenery.canvas.width = 0;
    if (this.mask) this.mask.canvas.width = 0;
    this.lightingKey = "";
  }
}
