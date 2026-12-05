import type { ChapterTravel } from "../../../shared/types";
import type { SeasonKey } from "./seasons";
import {
  MAP_RAIN_VEC,
  type ArrivalShape,
  type TravelTrigger,
  type Vec2,
} from "./vectors";

export type Tempo = "daily" | "first" | "reduced";
export type CoverShape = "sweep" | "iris-close" | "iris-open" | "rain" | "fade";

export interface Viewport {
  cssW: number;
  cssH: number;
  dpr: number;
  zoom: number;
}

export interface ScreenPt {
  x: number;
  y: number;
}

export interface ExitPlan {
  tempo: Tempo;
  shape: CoverShape;
  vec?: Vec2;
  anchor?: ScreenPt;
  season: SeasonKey;
  exitMs: number;
  minHoldMs: number;
  leafCount: number;
  coverStepFps: 0 | 15 | 20 | 30;
  walkOutMs: number;
  walkOutTiles: number;
  ring: boolean;
  viewport: Viewport;
}

export interface EnterPlan {
  tempo: Tempo;
  shape: CoverShape;
  vec?: Vec2;
  anchor?: ScreenPt;
  season: SeasonKey;
  ritualMs: number;
  enterMs: number;
  leafCount: number;
  coverStepFps: 0 | 15 | 20 | 30;
  appear: "walk" | "flicker" | "none";
  walkInMs: number;
  walkInTiles: number;
  nameplateAtMs: number;
  ring: boolean;
  viewport: Viewport;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function logicalSize(v: Viewport): { w: number; h: number; scale: number } {
  const dpr = Number.isFinite(v.dpr) && v.dpr > 0 ? v.dpr : 1;
  const zoom = Number.isFinite(v.zoom) && v.zoom > 0 ? v.zoom : 2;
  const cssW = Number.isFinite(v.cssW) && v.cssW > 0 ? v.cssW : 1;
  const cssH = Number.isFinite(v.cssH) && v.cssH > 0 ? v.cssH : 1;
  const scale = Math.max(2, Math.round(zoom * dpr));
  return {
    w: Math.max(1, Math.ceil((cssW * dpr) / scale)),
    h: Math.max(1, Math.ceil((cssH * dpr) / scale)),
    scale,
  };
}

export function leafBudget(tempo: Tempo, v: Viewport): number {
  if (tempo === "reduced") return 0;
  const { w, h } = logicalSize(v);
  const area = w * h;
  if (tempo === "first") {
    return clamp(Math.round(area / 1900), 40, 120);
  }
  return clamp(Math.round(area / 3200), 24, 72);
}

function centerAnchor(v: Viewport): ScreenPt {
  const { w, h } = logicalSize(v);
  return { x: Math.round(w / 2), y: Math.round(h / 2) };
}

export function planExit(i: {
  trigger: TravelTrigger;
  season: SeasonKey;
  tempo: Tempo;
  viewport: Viewport;
  anchor?: ScreenPt;
}): ExitPlan {
  if (i.tempo === "reduced") {
    return {
      tempo: "reduced",
      shape: "fade",
      season: i.season,
      exitMs: 90,
      minHoldMs: 80,
      leafCount: 0,
      coverStepFps: 0,
      walkOutMs: 0,
      walkOutTiles: 0,
      ring: false,
      viewport: i.viewport,
    };
  }

  const isFirst = i.tempo === "first";
  const coverStepFps: 0 | 15 | 20 | 30 = isFirst ? 20 : 30;
  const leafCount = leafBudget(i.tempo, i.viewport);

  if (i.trigger.kind === "gate") {
    const exitMs = isFirst ? 300 : 280;
    return {
      tempo: i.tempo,
      shape: "sweep",
      vec: i.trigger.exitVec,
      season: i.season,
      exitMs,
      minHoldMs: 80,
      leafCount,
      coverStepFps,
      walkOutMs: exitMs,
      walkOutTiles: 2,
      ring: false,
      viewport: i.viewport,
    };
  }

  if (i.trigger.kind === "shrine") {
    return {
      tempo: i.tempo,
      shape: "iris-close",
      anchor: i.anchor ?? centerAnchor(i.viewport),
      season: i.season,
      exitMs: 300,
      minHoldMs: 80,
      leafCount,
      coverStepFps,
      walkOutMs: 0,
      walkOutTiles: 0,
      ring: true,
      viewport: i.viewport,
    };
  }

  return {
    tempo: i.tempo,
    shape: "rain",
    vec: MAP_RAIN_VEC,
    season: i.season,
    exitMs: isFirst ? 300 : 260,
    minHoldMs: 80,
    leafCount,
    coverStepFps,
    walkOutMs: 0,
    walkOutTiles: 0,
    ring: false,
    viewport: i.viewport,
  };
}

export function planEnter(i: {
  arrival: ArrivalShape;
  season: SeasonKey;
  tempo: Tempo;
  relocated: boolean;
  viewport: Viewport;
  anchor?: ScreenPt;
  mode?: ChapterTravel["mode"];
}): EnterPlan {
  if (i.tempo === "reduced") {
    return {
      tempo: "reduced",
      shape: "fade",
      season: i.season,
      ritualMs: 0,
      enterMs: 90,
      leafCount: 0,
      coverStepFps: 0,
      appear: "none",
      walkInMs: 0,
      walkInTiles: 0,
      nameplateAtMs: 0,
      ring: false,
      viewport: i.viewport,
    };
  }

  const isFirst = i.tempo === "first" && !i.relocated;
  const effectiveTempo: Tempo = isFirst ? "first" : "daily";
  const coverStepFps: 0 | 15 | 20 | 30 = isFirst ? 20 : 30;
  const baseLeaves = leafBudget(effectiveTempo, i.viewport);
  const ritualMs = isFirst ? 380 : 0;

  if (i.arrival.kind === "gate" && !i.relocated) {
    return {
      tempo: effectiveTempo,
      shape: "sweep",
      vec: i.arrival.enterVec,
      season: i.season,
      ritualMs,
      enterMs: isFirst ? 420 : 300,
      leafCount: baseLeaves,
      coverStepFps,
      appear: "walk",
      walkInMs: isFirst ? 380 : 280,
      walkInTiles: 2,
      nameplateAtMs: isFirst ? 200 : 120,
      ring: false,
      viewport: i.viewport,
    };
  }

  if (i.arrival.kind === "shrine" && !i.relocated) {
    const isMap = i.mode === "map_teleport" || i.arrival.via === "map_teleport";
    if (isMap) {
      return {
        tempo: effectiveTempo,
        shape: "rain",
        vec: MAP_RAIN_VEC,
        season: i.season,
        ritualMs,
        enterMs: isFirst ? 420 : 300,
        leafCount: baseLeaves,
        coverStepFps,
        appear: "flicker",
        walkInMs: 0,
        walkInTiles: 0,
        nameplateAtMs: isFirst ? 200 : 120,
        ring: false,
        viewport: i.viewport,
      };
    }
    return {
      tempo: effectiveTempo,
      shape: "iris-open",
      anchor: i.anchor ?? centerAnchor(i.viewport),
      season: i.season,
      ritualMs,
      enterMs: isFirst ? 420 : 320,
      leafCount: baseLeaves,
      coverStepFps,
      appear: "flicker",
      walkInMs: 0,
      walkInTiles: 0,
      nameplateAtMs: isFirst ? 200 : 140,
      ring: true,
      viewport: i.viewport,
    };
  }

  return {
    tempo: effectiveTempo,
    shape: "iris-open",
    anchor: i.anchor ?? centerAnchor(i.viewport),
    season: i.season,
    ritualMs,
    enterMs: isFirst ? 420 : 300,
    leafCount: Math.round(baseLeaves * 0.5),
    coverStepFps,
    appear: "none",
    walkInMs: 0,
    walkInTiles: 0,
    nameplateAtMs: isFirst ? 200 : 120,
    ring: false,
    viewport: i.viewport,
  };
}

export function planRollback(exit: ExitPlan, coverage: number): EnterPlan {
  const c = clamp(Number.isFinite(coverage) ? coverage : 0, 0, 1);
  const enterMs = Math.round(60 + 200 * c);
  if (exit.shape === "fade") {
    return {
      tempo: exit.tempo,
      shape: "fade",
      season: exit.season,
      ritualMs: 0,
      enterMs,
      leafCount: 0,
      coverStepFps: 0,
      appear: "none",
      walkInMs: 0,
      walkInTiles: 0,
      nameplateAtMs: 0,
      ring: false,
      viewport: exit.viewport,
    };
  }
  if (exit.shape === "iris-close") {
    return {
      tempo: exit.tempo,
      shape: "iris-open",
      anchor: exit.anchor ?? centerAnchor(exit.viewport),
      season: exit.season,
      ritualMs: 0,
      enterMs,
      leafCount: Math.round(exit.leafCount * 0.5),
      coverStepFps: exit.coverStepFps,
      appear: "none",
      walkInMs: 0,
      walkInTiles: 0,
      nameplateAtMs: 0,
      ring: false,
      viewport: exit.viewport,
    };
  }
  const reverseVec: Vec2 | undefined = exit.vec
    ? { x: -exit.vec.x || 0, y: -exit.vec.y || 0 }
    : undefined;
  return {
    tempo: exit.tempo,
    shape: exit.shape,
    vec: reverseVec,
    season: exit.season,
    ritualMs: 0,
    enterMs,
    leafCount: Math.round(exit.leafCount * 0.5),
    coverStepFps: exit.coverStepFps,
    appear: "none",
    walkInMs: 0,
    walkInTiles: 0,
    nameplateAtMs: 0,
    ring: false,
    viewport: exit.viewport,
  };
}
