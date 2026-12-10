import type { NightLightInput, NightWindowInput } from "./nightLighting";

export type ChapterMapMode = "fixed_hub" | "procedural";

export type ChapterMapThemeId =
  | "spring_academy"
  | "cascade_foothills"
  | "water_boardwalk"
  | "pastoral_harvest"
  | "starlit_woods";

export type ChapterMapScaleMode = "auto" | "compact" | "standard" | "expansive";

export type ChapterDirection = "up" | "down" | "left" | "right";

export interface ChapterMapBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ChapterMapConfig {
  theme: ChapterMapThemeId;
  scale_mode: ChapterMapScaleMode;
  seed: string;
}

export interface CompiledLandingPoint {
  tile_x: number;
  tile_y: number;
  direction: ChapterDirection;
}

export interface CompiledStageGate {
  edge: "north" | "south" | "east" | "west";
  tile_x: number;
  tile_y: number;
  interact_x?: number | null;
  interact_y?: number | null;
  spawn_x: number;
  spawn_y: number;
  direction: ChapterDirection;
}

export interface CompiledTeleportShrine {
  tile_x: number;
  tile_y: number;
  interact_x: number;
  interact_y: number;
  spawn_x: number;
  spawn_y: number;
  direction: ChapterDirection;
}

export interface CompiledBuildingAnchor {
  id: string;
  object_name: string;
  label: string;
  purpose: string;
  core: boolean;
  anchor: { x: number; y: number };
  portal_id?: string | null;
}

export interface ChapterCompiledMap {
  schema_version: 1;
  width: number;
  height: number;
  walk_bounds: ChapterMapBounds;
  render_bounds: ChapterMapBounds;
  spawn: CompiledLandingPoint;
  shrine_landing: CompiledLandingPoint;
  exit_return_landing: CompiledLandingPoint;
  stage_points: {
    entry: CompiledStageGate;
    exit: CompiledStageGate;
    teleport_shrine: CompiledTeleportShrine;
  };
  buildings: CompiledBuildingAnchor[];
  /** Base64-encoded LSB-first bitset of length ceil(width * height / 8); bit=1 means blocked. */
  blocked_b64: string;
}

export interface ChapterMapWorldPayload {
  chapter_id: number | null;
  map_mode: ChapterMapMode;
  map_revision: number;
  map_config: ChapterMapConfig | null;
  map_compiled: ChapterCompiledMap | null;
  relocated_reason?: string | null;
}

export interface TiledLayerData {
  id: number;
  name: string;
  type: "tilelayer";
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  data: number[];
}

export interface GeneratedTiledMap {
  version: number;
  tiledversion: string;
  type: "map";
  orientation: "orthogonal";
  renderorder: "right-down";
  width: number;
  height: number;
  tilewidth: number;
  tileheight: number;
  infinite: boolean;
  layers: TiledLayerData[];
}

export interface ChapterTownBoxMeta {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ChapterTownDoorMeta {
  doorKey?: string;
  x: number;
  y: number;
}

export interface ChapterTownBuildingMeta {
  id: string;
  objectName?: string;
  label: string;
  purpose?: string;
  core?: boolean;
  anchor: { x: number; y: number };
  houseKey?: string;
  crestKey?: string;
  crestOffY?: number;
  spriteX: number;
  spriteY: number;
  door?: ChapterTownDoorMeta | null;
  wallBox?: ChapterTownBoxMeta;
  windows?: NightWindowInput[];
}

export interface ChapterTownStagePointMeta {
  edge?: "north" | "south" | "east" | "west";
  tileX: number;
  tileY: number;
  interactX?: number;
  interactY?: number;
  spawnX?: number;
  spawnY?: number;
  direction?: string;
}

export interface ChapterTownBridgeMeta {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  orientation?: string;
  style?: string;
  material?: string;
  openEast?: boolean;
  openWest?: boolean;
}

export interface ChapterTownWaterAnimCellMeta {
  x: number;
  y: number;
  kind: "water" | "pool";
  mask: number;
}

export interface ChapterTownPropMeta {
  id?: string;
  spriteKey: string;
  tileFrame?: number;
  x: number;
  y: number;
  depthY?: number;
}

export interface ChapterTownAnimPropMeta {
  id?: string;
  animKey: string;
  x: number;
  y: number;
  depthY?: number;
  kind?: string;
}

export interface ChapterTownCustomPropMeta {
  id?: string;
  texture?: string;
  width?: number;
  height?: number;
  tileX?: number;
  tileY?: number;
  x?: number;
  y?: number;
  depthY?: number;
}

export interface ChapterTownSurroundTreeMeta {
  spriteKey: string;
  x: number;
  y: number;
}

export type ChapterTownMeta = {
  width: number;
  height: number;
  resolvedScaleBucket?: string;
  chapterTopic?: { title: string; summary: string };
  renderBounds?: ChapterMapBounds;
  spawn?: { tileX: number; tileY: number; direction?: string };
  stagePoints?: {
    entry?: ChapterTownStagePointMeta;
    exit?: ChapterTownStagePointMeta;
    shrine?: ChapterTownStagePointMeta;
  };
  buildings?: ChapterTownBuildingMeta[];
  bridges?: ChapterTownBridgeMeta[];
  waterAnimCells?: ChapterTownWaterAnimCellMeta[];
  props?: ChapterTownPropMeta[];
  animProps?: ChapterTownAnimPropMeta[];
  customProps?: ChapterTownCustomPropMeta[];
  surroundTrees?: ChapterTownSurroundTreeMeta[];
  lights?: NightLightInput[];
  navGrid?: number[];
};

export interface GeneratedChapterMapBundle {
  tiledMap: GeneratedTiledMap;
  townMeta: ChapterTownMeta;
  compiled: ChapterCompiledMap;
  audit: {
    ok: boolean;
    errors: string[];
    metrics: Record<string, number>;
  };
}

export interface AtlasTilesetManifestLike {
  url?: string;
  columns?: number;
  tileCount?: number;
  imageWidth?: number;
  imageHeight?: number;
  single?: Record<string, number>;
  blob?: Record<string, Record<string, number>>;
}

export interface AtlasWaterAnimManifestLike {
  url?: string;
  columns?: number;
  rows?: number;
  frames?: number;
  masks?: Partial<Record<"water" | "pool", Record<string, number>>>;
}

export interface AtlasHouseManifestLike {
  url?: string;
  width: number;
  height: number;
}

export interface AtlasDoorManifestLike {
  url?: string;
  frameWidth: number;
  frameHeight: number;
  frames?: number;
}

export interface AtlasPropManifestLike {
  url?: string;
  width: number;
  height: number;
  baseSpan?: readonly number[];
}

export interface AtlasAnimManifestLike {
  url?: string;
  width: number;
  height: number;
  frameWidth: number;
  frameHeight: number;
  cols?: number;
  rows?: number;
}

export interface AtlasManifestLike {
  version?: number;
  tileSize?: number;
  columns?: number;
  tileset?: AtlasTilesetManifestLike;
  waterAnim?: AtlasWaterAnimManifestLike;
  houses?: Record<string, AtlasHouseManifestLike>;
  doors?: Record<string, AtlasDoorManifestLike>;
  props?: Record<string, AtlasPropManifestLike>;
  anims?: Record<string, AtlasAnimManifestLike>;
}
