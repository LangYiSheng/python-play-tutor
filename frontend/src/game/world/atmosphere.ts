/**
 * Pure day/night and weather math for 青松学镇's storybook town.
 *
 * Kept free of Phaser and Vue so lighting stays testable and scenes read a
 * lightweight value object on a low-frequency clock or when user overrides change.
 */

export type TownTimeOverride = "auto" | "dawn" | "day" | "dusk" | "night";
export type TownWeatherOverride = "auto" | "clear" | "rain";
export type TownTimePhase = "dawn" | "day" | "dusk" | "night";

export interface VillageLighting {
  /** Colour of the indoor / fallback MULTIPLY shade. */
  shadeColor: number;
  /** 0 means no tint; night cap keeps the town readable. */
  shadeAlpha: number;
  /** Opacity multiplier for legacy lamp and torch glows. */
  glowAlpha: number;
  /** Opacity of the drifting sunlit dust motes during the day. */
  dustAlpha: number;
  /** Opacity of the fireflies at night. */
  fireflyAlpha: number;
  /** Current outdoor phase bucket for HUD/debug display & glint color. */
  phase: TownTimePhase;
  /** Effective local hour after overrides. Only outdoor lighting casts shadows. */
  solarHour?: number;
  /** V2 storybook NORMAL-blend atmospheric veil colour. */
  veilColor: number;
  /** V2 storybook NORMAL-blend atmospheric veil opacity. */
  veilAlpha: number;
  /** Carved shadow cutout layer opacity (0 during bright daytime/indoors). */
  shadowCutoutAlpha: number;
  /** Secondary warm dawn/dusk/night sky glaze colour. */
  skyTintColor: number;
  /** Secondary sky glaze opacity. */
  skyTintAlpha: number;
  /** Cool rain mist veil colour (outdoor rain only). */
  rainVeilColor: number;
  /** Cool rain mist veil opacity (outdoor rain only). */
  rainVeilAlpha: number;
  /** Warm amber lantern/torch pool intensity (outdoor). */
  lampGlow: number;
  /** Warm house window glow intensity at dusk/night/rain (outdoor). */
  windowGlow: number;
  /** Drifting sakura petal visibility (outdoor). */
  petalAlpha: number;
  /** Camera background fill hex aligned with current time of day. */
  bgHex: string;
}

interface LightingKey extends Omit<VillageLighting, "phase" | "rainVeilColor" | "rainVeilAlpha" | "bgHex"> {
  hour: number;
}

const NIGHT: Omit<VillageLighting, "phase" | "rainVeilColor" | "rainVeilAlpha" | "bgHex"> = {
  shadeColor: 0x17233d,
  shadeAlpha: 0.34,
  glowAlpha: 1,
  dustAlpha: 0,
  fireflyAlpha: 0.85,
  veilColor: 0x162e56,
  veilAlpha: 0.26,
  shadowCutoutAlpha: 0.2,
  skyTintColor: 0x10203a,
  skyTintAlpha: 0,
  lampGlow: 1.0,
  windowGlow: 0.96,
  petalAlpha: 0.14,
};

const DAWN: Omit<VillageLighting, "phase" | "rainVeilColor" | "rainVeilAlpha" | "bgHex"> = {
  shadeColor: 0x6a4630,
  shadeAlpha: 0.16,
  glowAlpha: 0.55,
  dustAlpha: 0.32,
  fireflyAlpha: 0.12,
  veilColor: 0xf4c085,
  veilAlpha: 0.16,
  shadowCutoutAlpha: 0.04,
  skyTintColor: 0xffe2b2,
  skyTintAlpha: 0.06,
  lampGlow: 0.24,
  windowGlow: 0.28,
  petalAlpha: 0.78,
};

const DAY: Omit<VillageLighting, "phase" | "rainVeilColor" | "rainVeilAlpha" | "bgHex"> = {
  shadeColor: 0x17233d,
  shadeAlpha: 0,
  glowAlpha: 0,
  dustAlpha: 0.24,
  fireflyAlpha: 0,
  veilColor: 0x000000,
  veilAlpha: 0,
  shadowCutoutAlpha: 0,
  skyTintColor: 0x000000,
  skyTintAlpha: 0,
  lampGlow: 0,
  windowGlow: 0,
  petalAlpha: 0.88,
};

const DUSK: Omit<VillageLighting, "phase" | "rainVeilColor" | "rainVeilAlpha" | "bgHex"> = {
  shadeColor: 0x6b3c24,
  shadeAlpha: 0.16,
  glowAlpha: 0.5,
  dustAlpha: 0.08,
  fireflyAlpha: 0.34,
  veilColor: 0xb6605d,
  veilAlpha: 0.24,
  shadowCutoutAlpha: 0.07,
  skyTintColor: 0xe89852,
  skyTintAlpha: 0.1,
  lampGlow: 0.66,
  windowGlow: 0.68,
  petalAlpha: 0.56,
};

const INDOOR: VillageLighting = {
  shadeColor: 0x3a2b1f,
  shadeAlpha: 0.06,
  glowAlpha: 0,
  dustAlpha: 0.05,
  fireflyAlpha: 0,
  phase: "day",
  veilColor: 0x3a2b1f,
  veilAlpha: 0,
  shadowCutoutAlpha: 0,
  skyTintColor: 0x000000,
  skyTintAlpha: 0,
  rainVeilColor: 0x2e2a26,
  rainVeilAlpha: 0,
  lampGlow: 0,
  windowGlow: 0,
  petalAlpha: 0,
  bgHex: "#142019",
};

const RAIN_TINT = 0x2f3d46;
const INDOOR_RAIN_TINT = 0x2e2a26;

const OVERRIDE_HOURS: Record<TownTimePhase, number> = {
  dawn: 6.5,
  day: 12,
  dusk: 18.5,
  night: 21.5,
};

const PHASE_BG: Record<TownTimePhase, string> = {
  dawn: "#5c7353",
  day: "#638054",
  dusk: "#4a4341",
  night: "#182636",
};

const PHASE_LABELS: Record<TownTimePhase, string> = {
  dawn: "清晨",
  day: "晴昼",
  dusk: "黄昏",
  night: "星夜",
};

/** Keyframes are local wall-clock hours; values between them are interpolated smoothly. */
const KEYS: LightingKey[] = [
  { hour: 0, ...NIGHT },
  { hour: 5, ...NIGHT },
  { hour: 6.5, ...DAWN },
  { hour: 8, ...DAY },
  { hour: 16.5, ...DAY },
  { hour: 18.5, ...DUSK },
  { hour: 20, ...NIGHT },
  { hour: 24, ...NIGHT },
];

function mixColor(from: number, to: number, amount: number): number {
  const red = Math.round(
    ((from >> 16) & 0xff) + (((to >> 16) & 0xff) - ((from >> 16) & 0xff)) * amount,
  );
  const green = Math.round(
    ((from >> 8) & 0xff) + (((to >> 8) & 0xff) - ((from >> 8) & 0xff)) * amount,
  );
  const blue = Math.round((from & 0xff) + ((to & 0xff) - (from & 0xff)) * amount);
  return (red << 16) | (green << 8) | blue;
}

function mixVeilColor(
  fromColor: number,
  fromAlpha: number,
  toColor: number,
  toAlpha: number,
  amount: number,
): number {
  if (fromAlpha <= 0.001) return toColor;
  if (toAlpha <= 0.001) return fromColor;
  return mixColor(fromColor, toColor, amount);
}

function phaseForHour(hour: number): TownTimePhase {
  if (hour >= 5.25 && hour < 7.75) return "dawn";
  if (hour >= 7.75 && hour < 17) return "day";
  if (hour >= 17 && hour < 19.75) return "dusk";
  return "night";
}

function mixKey(
  from: LightingKey,
  to: LightingKey,
  amount: number,
  phase: TownTimePhase,
): VillageLighting {
  return {
    shadeColor: mixColor(from.shadeColor, to.shadeColor, amount),
    shadeAlpha: from.shadeAlpha + (to.shadeAlpha - from.shadeAlpha) * amount,
    glowAlpha: from.glowAlpha + (to.glowAlpha - from.glowAlpha) * amount,
    dustAlpha: from.dustAlpha + (to.dustAlpha - from.dustAlpha) * amount,
    fireflyAlpha: from.fireflyAlpha + (to.fireflyAlpha - from.fireflyAlpha) * amount,
    phase,
    veilColor: mixVeilColor(from.veilColor, from.veilAlpha, to.veilColor, to.veilAlpha, amount),
    veilAlpha: from.veilAlpha + (to.veilAlpha - from.veilAlpha) * amount,
    shadowCutoutAlpha:
      from.shadowCutoutAlpha + (to.shadowCutoutAlpha - from.shadowCutoutAlpha) * amount,
    skyTintColor: mixVeilColor(
      from.skyTintColor,
      from.skyTintAlpha,
      to.skyTintColor,
      to.skyTintAlpha,
      amount,
    ),
    skyTintAlpha: from.skyTintAlpha + (to.skyTintAlpha - from.skyTintAlpha) * amount,
    rainVeilColor: 0x354a5c,
    rainVeilAlpha: 0,
    lampGlow: from.lampGlow + (to.lampGlow - from.lampGlow) * amount,
    windowGlow: from.windowGlow + (to.windowGlow - from.windowGlow) * amount,
    petalAlpha: from.petalAlpha + (to.petalAlpha - from.petalAlpha) * amount,
    bgHex: PHASE_BG[phase],
  };
}

function withRain(lighting: VillageLighting, indoor: boolean): VillageLighting {
  if (indoor) {
    return {
      ...lighting,
      shadeColor: mixColor(lighting.shadeColor, INDOOR_RAIN_TINT, 0.35),
      shadeAlpha: Math.min(0.42, lighting.shadeAlpha + 0.04),
      glowAlpha: 0,
      dustAlpha: lighting.dustAlpha * 0.4,
      fireflyAlpha: 0,
      shadowCutoutAlpha: 0,
      rainVeilAlpha: 0,
      lampGlow: 0,
      windowGlow: 0,
      petalAlpha: 0,
    };
  }
  const night = lighting.phase === "night";
  return {
    ...lighting,
    shadeColor: mixColor(lighting.shadeColor, RAIN_TINT, 0.35),
    shadeAlpha: Math.min(0.42, lighting.shadeAlpha + 0.04),
    glowAlpha: lighting.glowAlpha * 0.9,
    dustAlpha: 0,
    fireflyAlpha: lighting.fireflyAlpha * 0.35,
    shadowCutoutAlpha: night
      ? Math.min(0.28, lighting.shadowCutoutAlpha + 0.05)
      : lighting.shadowCutoutAlpha,
    rainVeilColor: night ? 0x142a52 : 0x385063,
    rainVeilAlpha: night ? 0.08 : 0.18,
    lampGlow: Math.max(lighting.lampGlow, 0.42),
    windowGlow: Math.max(lighting.windowGlow, 0.52),
    petalAlpha: lighting.petalAlpha * 0.25,
  };
}

export function phaseLabel(phase: TownTimePhase): string {
  return PHASE_LABELS[phase];
}

// Screen displacement per pixel of height above the ground. The sun moves
// east to west; a much fainter moon takes over between sunset and sunrise.
const SHADOW_KEYS = [
  { hour: 0, x: -0.08, y: 0.36, alpha: 0.125 },
  { hour: 4, x: 0.58, y: 0.46, alpha: 0.125 },
  { hour: 5.25, x: 0, y: 0.28, alpha: 0.065 },
  { hour: 6.5, x: -0.84, y: 0.52, alpha: 0.23 },
  { hour: 12, x: -0.12, y: 0.30, alpha: 0.25 },
  { hour: 18.5, x: 0.84, y: 0.52, alpha: 0.23 },
  { hour: 19.75, x: 0, y: 0.28, alpha: 0.065 },
  { hour: 21.5, x: -0.46, y: 0.45, alpha: 0.125 },
  { hour: 24, x: -0.08, y: 0.36, alpha: 0.125 },
];

export function shadowProjection(lighting: VillageLighting, raining: boolean) {
  if (lighting.solarHour === undefined) return { x: 0, y: 0, alpha: 0 };
  // Five-minute buckets keep the ground texture stable across 1 Hz clock ticks.
  const hour = Math.round(lighting.solarHour * 12) / 12;
  let i = 1;
  while (i < SHADOW_KEYS.length - 1 && SHADOW_KEYS[i]!.hour < hour) i++;
  const from = SHADOW_KEYS[i - 1]!;
  const to = SHADOW_KEYS[i]!;
  const t = (hour - from.hour) / (to.hour - from.hour);
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    alpha: (from.alpha + (to.alpha - from.alpha) * t) * (raining ? 0.46 : 1),
  };
}

/**
 * Ambient lighting for the given local time (or explicit student/debug override).
 */
export function lightingAt(
  date: Date,
  options: { indoor?: boolean; rain?: boolean; timeOverride?: TownTimeOverride } = {},
): VillageLighting {
  let lighting: VillageLighting;
  if (options.indoor) {
    lighting = { ...INDOOR };
  } else {
    const override = options.timeOverride;
    const hour =
      override && override !== "auto" && override in OVERRIDE_HOURS
        ? OVERRIDE_HOURS[override]
        : date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
    const phase =
      override && override !== "auto" && override in OVERRIDE_HOURS
        ? override
        : phaseForHour(hour);
    let nextIndex = 1;
    while (nextIndex < KEYS.length - 1 && KEYS[nextIndex]!.hour <= hour) nextIndex++;
    const previous = KEYS[nextIndex - 1]!;
    const next = KEYS[nextIndex]!;
    const span = next.hour - previous.hour;
    const amount = span > 0 ? Math.min(1, Math.max(0, (hour - previous.hour) / span)) : 0;
    lighting = mixKey(previous, next, amount, phase);
    lighting.solarHour = hour;
  }
  return options.rain ? withRain(lighting, options.indoor === true) : lighting;
}

/**
 * Stable per-day weather. Mixing year, month and day avoids monthly clustering
 * while keeping a 1-in-3 rain chance.
 */
export function rainyDay(date: Date): boolean {
  const seed = date.getFullYear() * 372 + date.getMonth() * 31 + date.getDate();
  return seed % 3 === 0;
}

/** Resolve actual outdoor rain state honoring optional user/debug override. */
export function resolveWeatherRain(
  date: Date,
  weatherOverride: TownWeatherOverride = "auto",
): boolean {
  if (weatherOverride === "clear") return false;
  if (weatherOverride === "rain") return true;
  return rainyDay(date);
}
