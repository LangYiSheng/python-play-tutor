import type Phaser from "phaser";
import type { ChapterMapConfig } from "../../../../shared/world/chapterMap";
import type {
  CottageDecorState,
  MarketAppearance,
} from "../../shared/marketTypes";
import type { ChapterTravel, NavigationRequest, Npc, Player, World } from "../../shared/types";
import type {
  WorldPortal,
  WorldRuntime,
  WorldStageContext,
  WorldTarget,
} from "../config/worldConfig";
import type { RenderMap } from "../config/worldRender";
import type {
  TownTimeOverride,
  TownWeatherOverride,
  VillageLighting,
} from "./atmosphere";
import type { SrwAtlasManifest, TownMeta } from "./townMeta";
import type { PlayerVisualsController } from "./playerVisuals";
import type { CottageDecorController } from "./cottageDecor";
import type { PetCelebrationEvent } from "./petCopy";

export interface TownCustomPropMeta {
  id: string;
  texture: string;
  tileX: number;
  tileY: number;
  width: number;
  height: number;
  interactionId?: string;
}

export type MarketTownMeta = TownMeta & {
  customProps?: TownCustomPropMeta[];
};
import type { TownSfx } from "./townAudio";
import type { SeasonKey } from "./transition/seasons";
import type {
  SeasonalWindDirector,
  TravelStatus,
} from "./transition/seasonalWindTransition";

export interface ChapterArrivalInfo {
  season: SeasonKey;
  firstVisit: boolean;
  subtitle?: string;
}

export interface ChapterTravelPreview {
  targetChapterId: number | null;
  label: string;
  predictedSeason: SeasonKey | null;
  firstVisit: boolean;
  prewarm?: {
    chapterId: number;
    mapRevision: number;
    orderIndex: number;
    title: string;
    config: ChapterMapConfig;
  } | null;
}

export interface TownEnvironmentOverrides {
  timeOverride: TownTimeOverride;
  weatherOverride: TownWeatherOverride;
}

export interface TownDebugConfig {
  enabled: boolean;
  colliders: boolean;
  routes: boolean;
  anchors: boolean;
}

export interface TownDebugSnapshot {
  mapKey: string;
  tileX: number;
  tileY: number;
  px: number;
  py: number;
  zoom: string;
  district: string;
  phaseLabel: string;
  raining: boolean;
}

export interface WorldLabelItem {
  id: string;
  text: string;
  kind: "building-core" | "building-cottage" | "npc" | "portal";
  screenX: number;
  screenY: number;
  targetKey?: string;
  accent?: string;
  near?: boolean;
}

export type WorldSpeechKind = "villager" | "animal" | "prop" | "building";

export interface WorldSpeechRequest {
  speaker?: string;
  text: string;
  kind: WorldSpeechKind;
  wx: number;
  wy: number;
  durationMs?: number;
  follow?: () => { wx: number; wy: number } | null;
}

export interface WorldSpeechBubble {
  id: string;
  speaker?: string;
  text: string;
  kind: WorldSpeechKind;
  screenX: number;
  screenY: number;
  tailOffsetX: number;
}

export interface WorldHandle {
  destroy(): void;
  setPaused(value: boolean): void;
  setWelcomeDrift?(value: boolean): void;
  setReducedMotion?(value: boolean): void;
  setAutoRun?(value: boolean): void;
  setEnvironmentOverrides?(overrides: TownEnvironmentOverrides): void;
  setDebugConfig?(config: TownDebugConfig): void;
  setNpcs(npcs: Npc[]): void;
  setFlags(flags: string[]): void;
  setRuntime(runtime: WorldRuntime): void;
  setPlayer(player: Player): void;
  setPlayerAppearance?(appearance: MarketAppearance | null): void;
  setCottageDecor?(decor: CottageDecorState | null): void;
  relocateWorld?(world: World): Promise<void>;
  direction(key: string, down: boolean): void;
  interact(): void;
  setStageContext(stage: WorldStageContext): void;
  guide(request: NavigationRequest): void;
  travelChapter(options: ChapterTravel): Promise<void>;
  dismissSpeech?(): void;
  mute(value: boolean): void;
  setVolume(value: number): void;
  getMapPosition?(): Player | undefined;
}

export interface WorldCallbacks {
  cameraReady?: (view: {
    x: number;
    y: number;
    zoom: number;
    map: string;
  }) => void;
  position: (player: Player) => void;
  mapPosition?: (player: Player) => void;
  chapterTravel: (options: ChapterTravel, source: Player) => Promise<Player | null>;
  traveling?: (active: boolean) => void;
  arrived?: (info?: ChapterArrivalInfo) => void;
  travelPreview?: (options: ChapterTravel) => ChapterTravelPreview | null;
  travelStatus?: (status: TravelStatus | null) => void;
  transition: (portalId: string, source: Player) => Promise<Player | null>;
  interact: (target: string, type: "npc" | "object") => void;
  hint: (text: string) => void;
  notice?: (text: string) => void;
  speech?: (bubble: WorldSpeechBubble | null) => void;
  labels?: (items: WorldLabelItem[]) => void;
  debugState?: (snapshot: TownDebugSnapshot | null) => void;
  progress: (value: number, stage?: string) => void;
  error: (text: string) => void;
}

export interface WorldState {
  npcs: Npc[];
  flags: string[];
  runtime?: WorldRuntime;
  appearance?: MarketAppearance | null;
  cottageDecor?: CottageDecorState | null;
  paused: boolean;
  destroyed: boolean;
  reducedMotion: boolean;
  autoRun: boolean;
  drifting: boolean;
  driftStart: number;
  pressed: Set<string>;
  timeOverride: TownTimeOverride;
  weatherOverride: TownWeatherOverride;
  debugConfig: TownDebugConfig;
  sfx: TownSfx;
  transition?: SeasonalWindDirector | null;
  pendingRelocation?: World;
  lifetime?: AbortSignal;
}

export interface WorldLight {
  image: Phaser.GameObjects.Image;
  baseAlpha: number;
  phase: number;
  flicker: number;
}

export interface WorldMote {
  image: Phaser.GameObjects.Image;
  baseX: number;
  baseY: number;
  phase: number;
  drift: number;
}

export interface PortalMarker {
  image: Phaser.GameObjects.Image;
  portal: WorldPortal;
}

export interface WorldLabelAnchor {
  id: string;
  text: string;
  kind: WorldLabelItem["kind"];
  wx: number;
  wy: number;
  targetKey?: string;
  accent?: string;
  near?: boolean;
}

export interface TownOutdoorHintTarget {
  id: string;
  actionLabel: string;
  x: number;
  y: number;
}

export interface TownHubSurface {
  readonly meta: TownMeta;
  build(): void;
  destroy(): void;
  update(time: number, delta: number): void;
  applyAtmosphere(atmosphere: VillageLighting, raining: boolean): void;
  setReducedMotion(value: boolean): void;
  setDebugConfig(config: TownDebugConfig): void;
  walkToTile(tx: number, ty: number, showRipple?: boolean): boolean;
  setTilePath(tiles: { x: number; y: number }[], pendingMicro?: boolean): void;
  clearPath(): void;
  syncPlayer(tileX: number, tileY: number, direction: string): void;
  findNearestMicroTarget(): TownOutdoorHintTarget | null;
  triggerNearbyMicro(): boolean;
  describeCottage?(buildingId: string): string | null;
  refreshStage(residentsChanged: boolean): void;
  getLabelAnchors(): WorldLabelAnchor[];
  getCurrentDistrict(): string;
  getDebugSnapshot(): TownDebugSnapshot;
}

// Surface shared by rendering and interaction systems, without importing the
// concrete scene or the Vue-facing adapter back into these systems.
export interface WorldSceneSurface extends Phaser.Scene {
  player: Phaser.GameObjects.Sprite;
  mapKey: string;
  tileX: number;
  tileY: number;
  direction: string;
  busy: boolean;
  path: { x: number; y: number }[];
  collision: number[];
  width: number;
  height: number;
  indoor: boolean;
  activeNpcs: {
    npc: Npc;
    sprite: Phaser.GameObjects.Sprite;
    homeX: number;
    homeY: number;
    baseRow: number;
    lastRow: number;
    shadow?: Phaser.GameObjects.Ellipse;
  }[];
  shade: Phaser.GameObjects.Rectangle;
  weather: Phaser.GameObjects.Graphics;
  saveTimer: number;
  pendingTarget: string | null;
  travelTarget: string | null;
  objects: WorldTarget[];
  transitioning: boolean;
  renderMaps: Map<string, RenderMap>;
  queuedTextures: Set<string>;
  atlasManifest: SrwAtlasManifest | null;
  townMeta: TownMeta | null;
  marketMeta: MarketTownMeta | null;
  townHub: TownHubSurface | null;
  playerVisuals: PlayerVisualsController | null;
  cottageDecor: CottageDecorController | null;
  activeTownMapSig: string;
  bakedTownSig: string;
  bakedTownSerial: number;
  bakedTownTextureKeys: string[];
  lastHint: string;
  atmosphere: VillageLighting;
  lightingClock: number;
  lightStep: number;
  weatherDrawn: boolean;
  raining: boolean;
  focusTarget: WorldTarget | null;
  hintAt: number;
  trailKey: string;
  lastGlanceKey: string;
  lampLights: WorldLight[];
  motes: WorldMote[];
  portalMarkers: PortalMarker[];
  playerShadow?: Phaser.GameObjects.Ellipse;
  focusRing?: Phaser.GameObjects.Ellipse;
  pathTrail?: Phaser.GameObjects.Graphics;
  clickRipple?: Phaser.GameObjects.Ellipse;
  build(): void;
  resize(): void;
  refreshAtmosphere(): void;
  approach(key: string, preferredPoint?: { x: number; y: number }): void;
  nearbyTarget(preferredTarget?: string): WorldTarget | undefined;
  interact(preferredTarget?: string): Promise<void>;
  blocked(x: number, y: number): boolean;
  travelChapter(options: ChapterTravel): Promise<void>;
  prepareMapAssets?(player?: Player): Promise<void>;
  setPlayerAppearance?(appearance: MarketAppearance | null): void;
  setCottageDecor?(decor: CottageDecorState | null): void;
  refreshCottageDecor?(decor: CottageDecorState | null): void;
  triggerPetCelebration?(event: PetCelebrationEvent): void;
  flushPendingVisualSync?(): void;
  waitForRender?(frames?: number): Promise<void>;
  prewarmChapterBundle?(p: NonNullable<ChapterTravelPreview["prewarm"]>): void;
  changeMap(player: Player, fade?: boolean): void;
  syncPlayerPosition(player: Player): void;
  beginMapTransition(): void;
  abortMapTransition(): void;
  refreshPortalMarkers(): void;
  refreshHint(): void;
  emitLabels(force?: boolean): void;
  showSpeech(request: WorldSpeechRequest): void;
  clearSpeech(): void;
  position(): Player;
  mapPosition(): Player;
  save(): void;
}
