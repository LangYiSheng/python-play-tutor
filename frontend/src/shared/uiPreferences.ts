import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";

const key = "pythontopia-reborn-interface";
export const textScales = [1, 1.25, 1.5, 2] as const;
export const subtitleSizes = [0.875, 1, 1.125, 1.25, 1.5] as const;
export const townTimeOverrides = ["auto", "dawn", "day", "dusk", "night"] as const;
export const townWeatherOverrides = ["auto", "clear", "rain"] as const;
export type TownTimeOverride = (typeof townTimeOverrides)[number];
export type TownWeatherOverride = (typeof townWeatherOverrides)[number];

export const townTimeOptions: ReadonlyArray<{ value: TownTimeOverride; label: string }> = [
  { value: "auto", label: "跟随本机" },
  { value: "dawn", label: "清晨" },
  { value: "day", label: "晴昼" },
  { value: "dusk", label: "黄昏" },
  { value: "night", label: "星夜" },
];

export const townWeatherOptions: ReadonlyArray<{ value: TownWeatherOverride; label: string }> = [
  { value: "auto", label: "自动轮换" },
  { value: "clear", label: "晴朗" },
  { value: "rain", label: "细雨" },
];

function normalizeTimeOverride(value: unknown): TownTimeOverride {
  return townTimeOverrides.some((item) => item === value)
    ? (value as TownTimeOverride)
    : "auto";
}

function normalizeWeatherOverride(value: unknown): TownWeatherOverride {
  return townWeatherOverrides.some((item) => item === value)
    ? (value as TownWeatherOverride)
    : "auto";
}

export const useUiPreferences = defineStore("ui-preferences", () => {
  let saved: {
    textScale?: number;
    subtitleSize?: number;
    reduceMotion?: boolean;
    musicVolume?: number;
    autoExpandTranscript?: boolean;
    autoAdvancePractice?: boolean;
    autoRun?: boolean;
    townTimeOverride?: unknown;
    townWeatherOverride?: unknown;
  } = {};
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? "{}");
  } catch {
    /* Optional device preference. */
  }
  const textScale = ref(
    textScales.some((scale) => scale === saved?.textScale)
      ? saved.textScale!
      : 1,
  );
  const autoExpandTranscript = ref(saved?.autoExpandTranscript !== false);
  const autoAdvancePractice = ref(saved?.autoAdvancePractice !== false);
  const autoRun = ref(saved?.autoRun !== false);
  const reduceMotion = ref(saved?.reduceMotion === true);
  const subtitleSize = ref(
    subtitleSizes.some((size) => size === saved?.subtitleSize)
      ? saved.subtitleSize!
      : 1,
  );
  const boundedVolume = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.min(1, value))
      : 0.15;
  const musicVolume = ref(boundedVolume(saved?.musicVolume));
  const townTimeOverride = ref<TownTimeOverride>(
    normalizeTimeOverride(saved?.townTimeOverride),
  );
  const townWeatherOverride = ref<TownWeatherOverride>(
    normalizeWeatherOverride(saved?.townWeatherOverride),
  );
  const systemMotion = ref(false);
  const reducedMotion = computed(
    () => reduceMotion.value || systemMotion.value,
  );
  function connect() {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    systemMotion.value = media.matches;
    const update = () => {
      systemMotion.value = media.matches;
    };
    media.addEventListener("change", update);
    const stop = watch(
      [
        textScale,
        subtitleSize,
        reduceMotion,
        reducedMotion,
        musicVolume,
        autoExpandTranscript,
        autoAdvancePractice,
        autoRun,
        townTimeOverride,
        townWeatherOverride,
      ],
      () => {
        musicVolume.value = boundedVolume(musicVolume.value);
        townTimeOverride.value = normalizeTimeOverride(townTimeOverride.value);
        townWeatherOverride.value = normalizeWeatherOverride(
          townWeatherOverride.value,
        );
        document.documentElement.style.setProperty(
          "--text-scale",
          String(textScale.value),
        );
        document.documentElement.dataset.reducedMotion = String(
          reducedMotion.value,
        );
        try {
          localStorage.setItem(
            key,
            JSON.stringify({
              textScale: textScale.value,
              subtitleSize: subtitleSize.value,
              reduceMotion: reduceMotion.value,
              musicVolume: musicVolume.value,
              autoExpandTranscript: autoExpandTranscript.value,
              autoAdvancePractice: autoAdvancePractice.value,
              autoRun: autoRun.value,
              townTimeOverride: townTimeOverride.value,
              townWeatherOverride: townWeatherOverride.value,
            }),
          );
        } catch {
          /* Browsing still works when storage is unavailable. */
        }
      },
      { immediate: true },
    );
    return () => {
      stop();
      media.removeEventListener("change", update);
    };
  }
  return {
    textScale,
    subtitleSize,
    reduceMotion,
    reducedMotion,
    musicVolume,
    autoExpandTranscript,
    autoAdvancePractice,
    autoRun,
    townTimeOverride,
    townWeatherOverride,
    connect,
  };
});
