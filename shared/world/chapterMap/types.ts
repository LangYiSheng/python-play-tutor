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
  portal_id?: string;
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

export interface GeneratedChapterMapBundle {
  tiledMap: GeneratedTiledMap;
  townMeta: Record<string, any>;
  compiled: ChapterCompiledMap;
  audit: {
    ok: boolean;
    errors: string[];
    metrics: Record<string, number>;
  };
}

export type AtlasManifestLike = Record<string, any>;
