import type {
  ChapterCompiledMap,
  ChapterMapConfig,
  ChapterMapMode,
  ChapterMapThemeId,
} from "../../../../shared/world/chapterMap";
import type { ChapterStarSummary, TaskKind } from "../../shared/chapterTasks";

export type RegionThemeId = "fixed_hub" | ChapterMapThemeId;

export type MapEntryMode = "map" | "teleport";
export type MapViewKind = "region" | "town";
export type MapFilterKind = "all" | "buildings" | "people";

export interface MarketNode {
  x: number;
  y: number;
}

export type MapTarget = { kind: "chapter"; id: number } | { kind: "market" };

export interface ChapterTaskBreakdownRow {
  kind: TaskKind;
  label: string;
  icon: "book" | "practice" | "code" | "shield";
  status: string;
  done: number;
  total: number;
  hasBar: boolean;
  tone: "done" | "active" | "none" | "warn";
}

export interface RegionChapterItem {
  id: number;
  order: number;
  title: string;
  shortTitle: string;
  theme: RegionThemeId;
  mapMode: ChapterMapMode;
  mapConfig: ChapterMapConfig | null;
  mapRevision: number;
  unlocked: boolean;
  completed: boolean;
  pendingRetry: boolean;
  lockReason: string;
  stars: ChapterStarSummary | null;
  details: ChapterTaskBreakdownRow[];
}

export interface LayoutPattern {
  kind: "single" | "diag" | "zig" | "snake";
  c: number;
  r: number;
}

export interface LayoutNode {
  index: number;
  chapterId: number;
  order: number;
  x: number;
  y: number;
  baseX: number;
  baseY: number;
  row: number;
  col: number;
  dir: 1 | -1;
}

export interface TileBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface EmptyCorner {
  side: "nw" | "ne";
  x: number;
  y: number;
}

export interface RegionLayout {
  n: number;
  S: number;
  css: number;
  p: LayoutPattern;
  pattern: string;
  dx: number;
  dy: number;
  fw: number;
  fh: number;
  actualFw: number;
  actualFh: number;
  Rw: number;
  Rh: number;
  valid: boolean;
  pan: boolean;
  score: number;
  nodes: LayoutNode[];
  R: TileBox;
  marketNode: MarketNode | null;
  RWithMarket: TileBox;
  emptyCorner: EmptyCorner | null;
  nodeCentroid: { x: number; y: number };
  seedHash: number;
}

export interface TilePoint {
  x: number;
  y: number;
}

export interface RouteSegment {
  fromIdx: number;
  toIdx: number;
  tiles: TilePoint[];
}

export interface RegionRoute {
  segments: RouteSegment[];
  routeTileSet: Set<string>;
  shoulderTileSet: Set<string>;
  steleTile: TilePoint | null;
}

export interface RegionCameraState {
  cx: number;
  cy: number;
  s: number;
}

export interface CameraMargins {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RegionCameraTransform {
  ox: number;
  oy: number;
  drawW: number;
  drawH: number;
  invariantOk: boolean;
  margins: CameraMargins;
}

export interface GatePointSpec {
  edge: "north" | "south" | "east" | "west";
  x: number;
  y: number;
  spawnX: number;
  spawnY: number;
}

export interface GateSpan {
  edge: "north" | "south" | "east" | "west";
  lo: number;
  hi: number;
  center: number;
  width: number;
}

export type GateKind = "entry" | "exit";
export type GateMode = "open" | "locked" | "hidden";

export interface GateStateInfo {
  mode: GateMode;
  passed: boolean;
  neighbor: RegionChapterItem | null;
  lockReason: string;
}

export interface GateRoadPath {
  edge: "north" | "south" | "east" | "west";
  tiles: { tx: number; ty: number; step: number }[];
  exitPt: TilePoint;
  dir: { dx: number; dy: number };
  signpost: TilePoint;
  barrierStep: number;
  width: number;
}

export interface GateConfig {
  kind: GateKind;
  mode: GateMode;
  passed: boolean;
  span: GateSpan;
  roadPath: GateRoadPath | null;
}

export interface EdgeSampleResult {
  refPath: [number, number, number][];
  refGrass: [number, number, number][];
  refWater: [number, number, number][];
  fallbackGrassHex: string;
  edgeClass: {
    north: Uint8Array;
    south: Uint8Array;
    west: Uint8Array;
    east: Uint8Array;
  };
  gateSpan: Partial<Record<GateKind, GateSpan>>;
  grassTilePool: Uint32Array[];
  roadTilePool: Uint32Array[];
}

export interface NearApronStrip {
  canvas: HTMLCanvasElement;
  tx0: number;
  ty0: number;
  tw: number;
  th: number;
}

export interface TownSignpostPos {
  kind: GateKind;
  x: number;
  y: number;
  mode: GateMode;
}

export interface TownApronData {
  gateSig: string;
  Ax: number;
  Ay: number;
  BF: { x0: number; y0: number; x1: number; y1: number };
  fCanvas: HTMLCanvasElement | null;
  nStrips: {
    top: NearApronStrip;
    bottom: NearApronStrip;
    left: NearApronStrip;
    right: NearApronStrip;
  } | null;
  signposts: TownSignpostPos[];
  fireflies: { tx: number; ty: number }[];
  gateConfigs: GateConfig[];
}

export interface TownCacheEntry {
  key: string;
  mapKey: string;
  chapterId: number | null;
  theme: RegionThemeId;
  isOutdoor: boolean;
  W: number;
  H: number;
  canvas: HTMLCanvasElement;
  compiled: ChapterCompiledMap | null;
  navGrid: Uint8Array | null;
  mipCanvas: HTMLCanvasElement | null;
  edgeSample: EdgeSampleResult | null;
  indoorFallbackHex: string | null;
  apron: TownApronData | null;
}

export interface TownCameraState {
  cx: number;
  cy: number;
  cssPerTile: number;
}

export interface TownCameraTransform {
  devW: number;
  devH: number;
  devTile: number;
  oxTown: number;
  oyTown: number;
  invariantOk: boolean;
  margins: CameraMargins;
}

export interface RouteDotPhases {
  phase0: TilePoint[];
  phase1: TilePoint[];
}

export type CoreVenueId = "library" | "workshop" | "arena" | "mayor_hall";

export type VenueStatus = "in_progress" | "done" | "retry" | "locked" | "shrine";

export interface VenueDetailRow {
  name: string;
  done?: number;
  total?: number;
  text?: string;
}

export interface TownMainGoal {
  buildingId: CoreVenueId;
  kind: TaskKind;
  target: string;
  title: string;
  priority: "amendment" | "boss" | "star";
}

export interface TownPlaceItem {
  key: string;
  id: string;
  targetId: string;
  kind: "building" | "shrine" | "gate" | "person" | "exit" | "landmark";
  label: string;
  purpose: string;
  anchor: TilePoint;
  spawn?: TilePoint;
  icon: "book" | "practice" | "code" | "shield" | "sparkles" | "building" | "people" | "compass" | "arrowLeft" | "arrowRight" | "arrowUp" | "arrowDown" | "lock" | "star" | "trophy" | "award" | "leaf" | "journal" | "list";
  status: VenueStatus;
  badgeText: string;
  badgeIcon?: "check" | "lock" | "alertCircle" | "shield" | "star";
  subtitle: string;
  shortSub: string;
  isMainQuest?: boolean;
  lockReason?: string;
  navigationBlock?: string;
  details?: VenueDetailRow[];
  gateKind?: GateKind;
  gateEdgeLabel?: string;
  gateState?: GateStateInfo;
}

export interface SubviewBackAction {
  label: string;
  back: () => void;
}
