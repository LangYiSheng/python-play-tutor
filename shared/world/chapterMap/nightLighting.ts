/**
 * Pure shared night-lighting layout & intensity spec (zero Phaser / DOM dependency).
 * Consumed by both Phaser TownHubController and 2D Canvas ChapterMap previewRenderer
 * so runtime gameplay and map previews stay visually and structurally identical.
 */

export type NightLightKind = "lamp" | "fire" | "arcane";

export interface NightLightInput {
  x: number;
  y: number;
  radius: number;
  alpha?: number;
  kind?: string;
}

export interface NightWindowInput {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NightPropAnchor {
  spriteKey?: string;
  x: number;
  y: number;
}

export interface ShadowCutoutCircle {
  x: number;
  y: number;
  radius: number;
  peak: number;
}

export interface NightPoolSpec {
  kind: NightLightKind;
  x: number;
  y: number;
  radius: number;
  /** Peak opacity scale applied to the pool gradient (0..1, already scaled by light alpha). */
  alphaScale: number;
}

export interface NightEmitterSpec {
  role: "halo" | "core";
  blend: "screen" | "lighter";
  x: number;
  y: number;
  rx: number;
  ry: number;
  tintHex: number;
  rgb: readonly [number, number, number];
  /** Peak opacity scale applied to the emitter gradient (already scaled by light alpha). */
  alphaScale: number;
  depth: number;
}

export interface NightLightRenderSpec {
  intensity: number;
  pool: NightPoolSpec;
  emitters: NightEmitterSpec[];
}

export const NIGHT_BASE_VEIL_HEX = 0x162e56;
export const NIGHT_BASE_VEIL_RGBA = "rgba(22, 46, 86, 0.26)";
export const NIGHT_SHADOW_CUTOUT_HEX = "#0e1e3e";
export const NIGHT_SHADOW_CUTOUT_ALPHA = 0.2;
export const NIGHT_WINDOW_PANE_COLOR = 0xf6c25c;
export const NIGHT_WINDOW_INNER_COLOR = 0xfff0be;

const REF_LIGHT_ALPHA: Readonly<Record<NightLightKind, number>> = {
  lamp: 0.7,
  arcane: 0.56,
  fire: 0.72,
};

export function normalizeNightLightKind(kind?: string): NightLightKind {
  if (kind === "arcane") return "arcane";
  if (kind === "fire") return "fire";
  return "lamp";
}

export function resolveLightIntensity(light: NightLightInput): number {
  const kind = normalizeNightLightKind(light.kind);
  const rawAlpha = typeof light.alpha === "number" && Number.isFinite(light.alpha)
    ? light.alpha
    : REF_LIGHT_ALPHA[kind];
  if (rawAlpha <= 0) return 0;
  return Math.min(1.5, rawAlpha / REF_LIGHT_ALPHA[kind]);
}

export function collectDoubleLampProps(
  props: readonly NightPropAnchor[] | undefined,
): NightPropAnchor[] {
  return (props ?? []).filter((p) => p.spriteKey === "lamp_01");
}

export function isDoubleHeadedLamp(
  light: Pick<NightLightInput, "x" | "y" | "kind">,
  doubleLampProps: readonly NightPropAnchor[],
): boolean {
  if (normalizeNightLightKind(light.kind) !== "lamp") return false;
  return doubleLampProps.some(
    (p) => Math.abs(p.x - light.x) <= 4 && Math.abs(p.y - 18 - light.y) <= 10,
  );
}

export function computeShadowCutouts(
  lights: readonly NightLightInput[],
  windows: readonly NightWindowInput[],
): { lights: ShadowCutoutCircle[]; windows: ShadowCutoutCircle[] } {
  const lightCutouts: ShadowCutoutCircle[] = [];
  for (const light of lights) {
    const intensity = resolveLightIntensity(light);
    if (intensity <= 0) continue;
    const radius = Math.max(1, Number(light.radius) * 1.48);
    lightCutouts.push({
      x: Number(light.x),
      y: Number(light.y) + 4,
      radius,
      peak: Math.min(0.92, 0.84 * Math.min(1.1, intensity)),
    });
  }
  const windowCutouts: ShadowCutoutCircle[] = windows.map((win) => ({
    x: win.x + win.w / 2,
    y: win.y + win.h / 2 + 2,
    radius: 24,
    peak: 0.72,
  }));
  return { lights: lightCutouts, windows: windowCutouts };
}

export function resolveLightRenderSpec(
  light: NightLightInput,
  doubleHeaded = false,
): NightLightRenderSpec {
  const kind = normalizeNightLightKind(light.kind);
  const lx = Number(light.x);
  const ly = Number(light.y);
  const radius = Math.max(1, Number(light.radius));
  const intensity = resolveLightIntensity(light);
  const clampAlpha = (base: number) => Math.min(1, base * intensity);

  if (kind === "arcane") {
    const pool: NightPoolSpec = {
      kind,
      x: lx,
      y: ly + 4,
      radius: radius * 1.38,
      alphaScale: clampAlpha(0.17),
    };
    const emitters: NightEmitterSpec[] =
      radius >= 45
        ? [
            {
              role: "halo",
              blend: "screen",
              x: lx,
              y: ly + 17,
              rx: 15,
              ry: 6,
              tintHex: 0x60f0ff,
              rgb: [96, 240, 255],
              alphaScale: clampAlpha(0.47),
              depth: 5052,
            },
            {
              role: "halo",
              blend: "screen",
              x: lx,
              y: ly + 1,
              rx: 9.5,
              ry: 15,
              tintHex: 0x70f4ff,
              rgb: [112, 244, 255],
              alphaScale: clampAlpha(0.46),
              depth: 5053,
            },
            {
              role: "core",
              blend: "lighter",
              x: lx - 0.5,
              y: ly - 1,
              rx: 4.2,
              ry: 7.8,
              tintHex: 0xe2feff,
              rgb: [226, 254, 255],
              alphaScale: clampAlpha(0.57),
              depth: 5055,
            },
          ]
        : [
            {
              role: "halo",
              blend: "screen",
              x: lx,
              y: ly,
              rx: 6.5,
              ry: 9.5,
              tintHex: 0xa8f8ff,
              rgb: [168, 248, 255],
              alphaScale: clampAlpha(0.56),
              depth: 5053,
            },
            {
              role: "core",
              blend: "lighter",
              x: lx,
              y: ly,
              rx: 3,
              ry: 4,
              tintHex: 0xe2feff,
              rgb: [226, 254, 255],
              alphaScale: clampAlpha(0.36),
              depth: 5055,
            },
          ];
    return { intensity, pool, emitters };
  }

  if (kind === "fire") {
    return {
      intensity,
      pool: {
        kind,
        x: lx,
        y: ly + 2,
        radius: radius * 1.41,
        alphaScale: clampAlpha(0.185),
      },
      emitters: [
        {
          role: "halo",
          blend: "screen",
          x: lx,
          y: ly - 1,
          rx: 14.5,
          ry: 14.5,
          tintHex: 0xff9226,
          rgb: [255, 146, 38],
          alphaScale: clampAlpha(0.47),
          depth: 5053,
        },
        {
          role: "core",
          blend: "lighter",
          x: lx,
          y: ly - 1,
          rx: 6,
          ry: 6,
          tintHex: 0xffeca2,
          rgb: [255, 236, 162],
          alphaScale: clampAlpha(0.48),
          depth: 5055,
        },
      ],
    };
  }

  const offsets = doubleHeaded ? [-4.5, 4.5] : [0];
  const haloR = doubleHeaded ? 10 : 11.5;
  const coreR = doubleHeaded ? 4.2 : 4.6;
  const dy = doubleHeaded ? 0.5 : 0;
  const haloAlpha = doubleHeaded ? 0.45 : 0.47;
  const coreAlpha = doubleHeaded ? 0.57 : 0.55;

  const emitters: NightEmitterSpec[] = [];
  for (const dx of offsets) {
    emitters.push(
      {
        role: "halo",
        blend: "screen",
        x: lx + dx,
        y: ly + dy,
        rx: haloR,
        ry: haloR,
        tintHex: 0xffc644,
        rgb: [255, 198, 68],
        alphaScale: clampAlpha(haloAlpha),
        depth: 5053,
      },
      {
        role: "core",
        blend: "lighter",
        x: lx + dx,
        y: ly + dy,
        rx: coreR,
        ry: coreR,
        tintHex: 0xfff4bc,
        rgb: [255, 244, 188],
        alphaScale: clampAlpha(coreAlpha),
        depth: 5055,
      },
    );
  }

  return {
    intensity,
    pool: {
      kind,
      x: lx,
      y: ly + 6,
      radius: radius * 1.38,
      alphaScale: clampAlpha(0.15),
    },
    emitters,
  };
}
