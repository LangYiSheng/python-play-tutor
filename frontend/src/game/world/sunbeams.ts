import type Phaser from "phaser";
import { shadowProjection, type VillageLighting } from "./atmosphere";
import type { WorldSceneSurface } from "./types";
import type { TownMeta } from "./townMeta";

/** A single low-resolution light pass. No frame buffer copy or post-process shader. */
export class Sunbeams {
  private image?: Phaser.GameObjects.Image;
  private signature = "";

  constructor(private scene: WorldSceneSurface, private meta: TownMeta) {}

  apply(atm: VillageLighting, rain: boolean, limited: boolean) {
    const { x, y } = shadowProjection(atm, rain);
    const slope = Math.round(x / Math.max(0.2, y) * 6) / 10;
    const hour = atm.solarHour ?? 12;
    const altitude = Math.max(0, Math.min(1, (hour - 5.3) / 1.2, (19.6 - hour) / 1.2));
    if (limited || rain || !altitude) {
      this.image?.setVisible(false);
      return;
    }
    const warm = Math.abs(hour - 12) > 4;
    const key = "town_sunbeams_" + this.scene.bakedTownSerial;
    const { x: left, y: top, width, height } = this.meta.renderBounds;
    // Four samples per map tile. Only rebuild as the light direction changes.
    const w = width * 4, h = height * 4;
    const signature = slope + ":" + warm;
    if (signature !== this.signature) {
      const tex = this.image
        ? this.image.texture as Phaser.Textures.CanvasTexture
        : this.scene.textures.createCanvas(key, w, h);
      if (!tex) return;
      const ctx = tex.getContext();
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.transform(1, 0, slope, 1, -slope * h / 2, 0);
      const color = warm ? "255,219,139" : "255,250,207";
      for (let i = -5; i < 10; i++) {
        const cx = w / 2 + i * 57 + Math.sin(42 * i) * 15;
        for (const [offset, radius, alpha] of [[0, 17, 0.72], [14, 4, 0.50], [-12, 2, 0.36]] as const) {
          const center = cx + offset;
          const fade = ctx.createLinearGradient(center - radius, 0, center + radius, 0);
          fade.addColorStop(0, "rgba(" + color + ",0)");
          fade.addColorStop(0.5, "rgba(" + color + "," + alpha + ")");
          fade.addColorStop(1, "rgba(" + color + ",0)");
          ctx.fillStyle = fade;
          ctx.fillRect(center - radius, 0, radius * 2, h);
        }
      }
      ctx.restore();
      // Uneven, broken light between canopies instead of stripes across the screen.
      ctx.save();
      ctx.globalCompositeOperation = "destination-in";
      const shade = ctx.createLinearGradient(0, 0, 0, h);
      shade.addColorStop(0, "#0000");
      shade.addColorStop(0.22, "#000");
      shade.addColorStop(0.68, "#0009");
      shade.addColorStop(1, "#0000");
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "destination-out";
      for (const p of this.meta.props) {
        if (!p.canopyFade) continue;
        const px = p.x / 4 - left, py = p.y / 4 - top;
        const gradient = ctx.createRadialGradient(px, py, 1, px, py, 12);
        gradient.addColorStop(0, "#000");
        gradient.addColorStop(1, "#0000");
        ctx.fillStyle = gradient;
        ctx.fillRect(px - 12, py - 12, 24, 24);
      }
      ctx.restore();
      tex.refresh();
      this.image ??= this.scene.add.image(left * 16, top * 16, key)
        .setOrigin(0).setScale(4).setDepth(5012);
      this.signature = signature;
    }
    this.image?.setAlpha(altitude * (warm ? 0.24 : 0.115)).setVisible(true);
  }

  destroy() {
    if (!this.image) return;
    const key = this.image.texture.key;
    this.image.destroy();
    this.scene.textures.remove(key);
    this.image = undefined;
  }
}
