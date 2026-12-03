import type { WorldBounds } from "../config/worldConfig";

export const TOWN_HUB_META_URL = "/assets/maps/town_hub_meta.json" as const;

export interface TownBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TownCollider extends TownBox {
  kind: string;
  label: string;
  buildingId?: string;
  propId?: string;
  allowOnPlaza?: boolean;
}

export interface TownOverhang extends TownBox {
  kind: string;
  label: string;
  buildingId?: string;
  propId?: string;
}

export interface TownDoorMeta {
  doorKey: string;
  x: number;
  y: number;
}

export interface TownBuildingMeta {
  id: string;
  objectName: string;
  core: boolean;
  houseKey: string;
  crestKey?: string;
  crestOffY?: number;
  label: string;
  district: string;
  purpose: string;
  mentor?: string;
  quote?: string;
  chapterTopic?: string;
  yardSummary?: string;
  yardNote?: string;
  yardFeatures?: {
    hasMailbox?: boolean;
    hasLamp?: boolean;
    fenceCount?: number;
    furniture?: string[];
  };
  cx: number;
  by: number;
  anchor: { x: number; y: number };
  color?: string;
  spriteX: number;
  spriteY: number;
  width: number;
  height: number;
  visualBox: TownBox;
  wallBox: TownCollider;
  door: TownDoorMeta | null;
  windows: TownBox[];
}

export interface TownBridgeMeta {
  id: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  style?: string;
  orientation?: "h" | "v";
  material?: "wood" | "stone";
  openEast?: boolean;
  openWest?: boolean;
  label: string;
}

export interface TownRoadSegment {
  tier: "arterial" | "loop";
  name: string;
  pts: [number, number][];
}

export interface TownWaterAnimCell {
  x: number;
  y: number;
  kind: "water" | "pool";
  mask: number;
}

export interface TownPropMeta {
  id: string;
  spriteKey: string;
  tileFrame?: number;
  x: number;
  y: number;
  depthY: number;
  kind: string;
  interactive?: boolean;
  canopyFade?: boolean;
  width: number;
  height: number;
}

export interface TownAnimPropMeta {
  id: string;
  animKey: string;
  x: number;
  y: number;
  depthY: number;
  kind: "campfire" | "torch" | "waterfall" | "waterfall_splash" | "water_fx";
}

export interface TownLightMeta {
  x: number;
  y: number;
  radius: number;
  color: number;
  alpha: number;
  flicker: number;
  alwaysOn?: boolean;
  kind: "lamp" | "fire" | "arcane";
}

export interface TownFarmerMeta {
  id: string;
  name: string;
  spriteKey: string;
  tileX: number;
  tileY: number;
  row: number;
  lines: string[];
}

export interface TownVillagerMeta {
  id: string;
  name: string;
  spriteKey: string;
  speed: number;
  waypoints: [number, number][];
  lines: string[];
}

export interface TownWildlifeMeta {
  id: string;
  species: "bird" | "cat_sleep" | "cat_roam" | "bunny" | "fox";
  spriteKey: string;
  colorIdx?: number;
  facingLeft?: boolean;
  sleepFrame?: number;
  name: string;
  x: number;
  y: number;
  homeX?: number;
  homeY?: number;
  roamRadius?: number;
  petMsg?: string;
  petMsgs?: string[];
}

export interface TownInteractableMeta {
  id: string;
  kind: "well" | "sign" | "rest" | "campfire" | "villager" | "building" | "chapter_portal" | "prop";
  buildingId?: string;
  portalRole?: string;
  ownerId?: string;
  label: string;
  actionLabel: string;
  x: number;
  y: number;
  tileX: number;
  tileY: number;
  radius: number;
  message?: string;
  messages?: string[];
}

export interface TownDistrictMeta {
  id: string;
  name: string;
  x: number;
  y: number;
  r: number;
}

export interface TownSurroundTreeMeta {
  spriteKey: string;
  x: number;
  y: number;
}

export interface TownStagePointMeta {
  id: string;
  edge?: "north" | "south" | "east" | "west";
  tileX: number;
  tileY: number;
  interactX?: number;
  interactY?: number;
  spawnX?: number;
  spawnY?: number;
  direction?: string;
}

export interface TownMeta {
  version: number;
  mapKey: string;
  label: string;
  chapterIndex?: number;
  fixed?: boolean;
  theme?: string;
  themeName?: string;
  scaleMode?: string;
  resolvedScaleBucket?: string;
  seed?: string;
  defaultTime?: "day" | "night";
  petalMode?: string;
  fenceKind?: number;
  width: number;
  height: number;
  tileSize: number;
  renderBounds: WorldBounds;
  stagePoints: {
    entry: TownStagePointMeta;
    exit: TownStagePointMeta;
    shrine: TownStagePointMeta;
  };
  spawn: { tileX: number; tileY: number; direction: string };
  districts: TownDistrictMeta[];
  buildings: TownBuildingMeta[];
  bridges: TownBridgeMeta[];
  roadSkeleton: TownRoadSegment[];
  waterAnimCells: TownWaterAnimCell[];
  colliders: TownCollider[];
  overhangs: TownOverhang[];
  props: TownPropMeta[];
  animProps: TownAnimPropMeta[];
  lights: TownLightMeta[];
  farmers: TownFarmerMeta[];
  villagers: TownVillagerMeta[];
  wildlife: TownWildlifeMeta[];
  interactables: TownInteractableMeta[];
  navGrid: number[];
  surroundTrees: TownSurroundTreeMeta[];
}

export interface SrwAtlasManifest {
  version: number;
  tileSize: number;
  columns: number;
  tileset: {
    url: string;
    columns: number;
    tileCount: number;
    imageWidth: number;
    imageHeight: number;
    single: Record<string, number>;
    blob: Record<string, Record<string, number>>;
  };
  waterAnim: {
    url: string;
    columns: number;
    rows: number;
    frames: number;
    masks: Record<"water" | "pool", Record<string, number>>;
  };
  houses: Record<string, { url: string; width: number; height: number }>;
  doors: Record<string, { url: string; frameWidth: number; frameHeight: number; frames: number }>;
  props: Record<string, { url: string; width: number; height: number; baseSpan?: [number, number] }>;
  anims: Record<
    string,
    { url: string; width: number; height: number; frameWidth: number; frameHeight: number; cols: number; rows: number }
  >;
  characters: Record<string, { url: string; width: number; height: number; frameWidth: number; frameHeight: number }>;
  farmers: Record<string, { url: string; width: number; height: number; frameWidth: number; frameHeight: number }>;
  animals: Record<
    string,
    {
      url: string;
      width: number;
      height: number;
      frameWidth: number;
      frameHeight: number;
      colorIdx?: number;
      standRightFrame?: number;
      standLeftFrame?: number;
    }
  >;
}

/** Pure color-lock helper for perched birds: right=colorIdx, left=colorIdx+6 (never crosses colors). */
export function birdStandingFrame(colorIdx: number, facingLeft: boolean): number {
  const safe = Math.max(0, Math.min(5, Math.trunc(colorIdx)));
  return facingLeft ? safe + 6 : safe;
}
