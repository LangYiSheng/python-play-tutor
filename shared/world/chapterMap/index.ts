import {
  auditGeneratedMap,
  generateChapterMap as generateRawChapterMap,
  TILE,
} from "./engine";
import {
  CHAPTER_THEME_ORDER,
  defaultThemeForChapterOrder,
  SCALE_MODES,
  SCALE_POOLS,
  THEME_LIST,
  THEME_MAP,
  type ChapterThemeSpec,
} from "./themes";
import type {
  AtlasManifestLike,
  ChapterCompiledMap,
  ChapterDirection,
  ChapterMapBounds,
  ChapterMapConfig,
  ChapterMapMode,
  ChapterMapScaleMode,
  ChapterMapThemeId,
  ChapterMapWorldPayload,
  ChapterTownBuildingMeta,
  ChapterTownMeta,
  CompiledBuildingAnchor,
  GeneratedChapterMapBundle,
  GeneratedTiledMap,
} from "./types";

export {
  TILE,
  CHAPTER_THEME_ORDER,
  THEME_LIST,
  THEME_MAP,
  SCALE_MODES,
  SCALE_POOLS,
  defaultThemeForChapterOrder,
  auditGeneratedMap,
};

export {
  collectDoubleLampProps,
  computeShadowCutouts,
  isDoubleHeadedLamp,
  NIGHT_BASE_VEIL_HEX,
  NIGHT_BASE_VEIL_RGBA,
  NIGHT_SHADOW_CUTOUT_ALPHA,
  NIGHT_SHADOW_CUTOUT_HEX,
  NIGHT_WINDOW_INNER_COLOR,
  NIGHT_WINDOW_PANE_COLOR,
  normalizeNightLightKind,
  resolveLightIntensity,
  resolveLightRenderSpec,
  type NightEmitterSpec,
  type NightLightInput,
  type NightLightKind,
  type NightLightRenderSpec,
  type NightPoolSpec,
  type NightPropAnchor,
  type NightWindowInput,
  type ShadowCutoutCircle,
} from "./nightLighting";

export {
  clearChapterPreviewCache,
  drawHorizontalBridgeRail,
  drawVerticalBridgeDeckAndRails,
  loadChapterAtlasManifest,
  loadChapterPreviewImage,
  loadFixedTownHubPreviewData,
  renderChapterMapPreview,
  type ChapterMapPreviewOptions,
  type FixedTownHubPreviewData,
} from "./previewRenderer";

export type {
  ChapterThemeSpec,
  AtlasManifestLike,
  ChapterCompiledMap,
  ChapterDirection,
  ChapterMapBounds,
  ChapterMapConfig,
  ChapterMapMode,
  ChapterMapScaleMode,
  ChapterMapThemeId,
  ChapterMapWorldPayload,
  ChapterTownMeta,
  CompiledBuildingAnchor,
  GeneratedChapterMapBundle,
  GeneratedTiledMap,
};

const CORE_PORTAL_IDS: Record<string, string> = {
  mayor_hall: "mayor_hall_door",
  library: "library_door",
  workshop: "workshop_door",
  arena: "arena_door",
};

function normalizeDirection(raw: unknown, fallback: ChapterDirection = "down"): ChapterDirection {
  return raw === "up" || raw === "down" || raw === "left" || raw === "right" ? raw : fallback;
}

export function encodeBlockedBitset(navGrid: readonly number[], width: number, height: number): string {
  const total = width * height;
  const bytes = new Uint8Array(Math.ceil(total / 8));
  for (let i = 0; i < total; i += 1) {
    if (navGrid[i] === 9) {
      bytes[i >> 3]! |= 1 << (i & 7);
    }
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function decodeBlockedBitset(b64: string, width: number, height: number): Uint8Array {
  const total = width * height;
  const out = new Uint8Array(total);
  let bytes: Uint8Array;
  if (typeof Buffer !== "undefined") {
    bytes = new Uint8Array(Buffer.from(b64, "base64"));
  } else {
    const raw = atob(b64);
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  }
  for (let i = 0; i < total; i += 1) {
    out[i] = ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
  }
  return out;
}

export function compileChapterMap(townMeta: ChapterTownMeta): ChapterCompiledMap {
  const width = Number(townMeta.width);
  const height = Number(townMeta.height);
  const rb = townMeta.renderBounds ?? { x: -16, y: -14, width: width + 40, height: height + 28 };
  const entry = townMeta.stagePoints?.entry;
  const exit = townMeta.stagePoints?.exit;
  const shrine = townMeta.stagePoints?.shrine;
  const spawn = townMeta.spawn;

  const buildings: CompiledBuildingAnchor[] = (townMeta.buildings ?? []).map(
    (b: ChapterTownBuildingMeta) => {
      const core = Boolean(b.core);
      const portalId = core ? CORE_PORTAL_IDS[String(b.id)] : undefined;
      return {
        id: String(b.id),
        object_name: String(b.objectName || b.id),
        label: String(b.label),
        purpose: String(b.purpose || ""),
        core,
        anchor: { x: Number(b.anchor.x), y: Number(b.anchor.y) },
        ...(portalId ? { portal_id: portalId } : {}),
      };
    },
  );

  return {
    schema_version: 1,
    width,
    height,
    walk_bounds: { x: 0, y: 0, width, height },
    render_bounds: {
      x: Number(rb.x),
      y: Number(rb.y),
      width: Number(rb.width),
      height: Number(rb.height),
    },
    spawn: {
      tile_x: Number(spawn?.tileX),
      tile_y: Number(spawn?.tileY),
      direction: normalizeDirection(spawn?.direction, "up"),
    },
    shrine_landing: {
      tile_x: Number(shrine?.spawnX ?? shrine?.interactX),
      tile_y: Number(shrine?.spawnY ?? shrine?.interactY),
      direction: normalizeDirection(shrine?.direction, "up"),
    },
    exit_return_landing: {
      tile_x: Number(exit?.spawnX),
      tile_y: Number(exit?.spawnY),
      direction: normalizeDirection(exit?.direction, "left"),
    },
    stage_points: {
      entry: {
        edge: (entry?.edge || "south") as "north" | "south" | "east" | "west",
        tile_x: Number(entry?.tileX),
        tile_y: Number(entry?.tileY),
        spawn_x: Number(entry?.spawnX),
        spawn_y: Number(entry?.spawnY),
        direction: normalizeDirection(entry?.direction, "up"),
      },
      exit: {
        edge: (exit?.edge || "east") as "north" | "south" | "east" | "west",
        tile_x: Number(exit?.tileX),
        tile_y: Number(exit?.tileY),
        spawn_x: Number(exit?.spawnX),
        spawn_y: Number(exit?.spawnY),
        direction: normalizeDirection(exit?.direction, "left"),
      },
      teleport_shrine: {
        tile_x: Number(shrine?.tileX),
        tile_y: Number(shrine?.tileY),
        interact_x: Number(shrine?.interactX),
        interact_y: Number(shrine?.interactY),
        spawn_x: Number(shrine?.spawnX ?? shrine?.interactX),
        spawn_y: Number(shrine?.spawnY ?? shrine?.interactY),
        direction: normalizeDirection(shrine?.direction, "up"),
      },
    },
    buildings,
    blocked_b64: encodeBlockedBitset(townMeta.navGrid ?? [], width, height),
  };
}

export function compiledMapMatches(
  a: ChapterCompiledMap | null | undefined,
  b: ChapterCompiledMap | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.blocked_b64 !== b.blocked_b64 ||
    a.spawn.tile_x !== b.spawn.tile_x ||
    a.spawn.tile_y !== b.spawn.tile_y ||
    a.shrine_landing.tile_x !== b.shrine_landing.tile_x ||
    a.shrine_landing.tile_y !== b.shrine_landing.tile_y ||
    a.exit_return_landing.tile_x !== b.exit_return_landing.tile_x ||
    a.exit_return_landing.tile_y !== b.exit_return_landing.tile_y ||
    a.buildings.length !== b.buildings.length
  ) {
    return false;
  }
  const byId = new Map(b.buildings.map((item) => [item.id, item]));
  for (const item of a.buildings) {
    const other = byId.get(item.id);
    if (!other || other.anchor.x !== item.anchor.x || other.anchor.y !== item.anchor.y) {
      return false;
    }
  }
  return true;
}

export function buildChapterMapBundle(
  options: {
    chapterIndex: number;
    chapterTitle?: string;
    theme: ChapterMapThemeId;
    scaleMode: ChapterMapScaleMode;
    seed: string;
  },
  manifest: AtlasManifestLike,
): GeneratedChapterMapBundle {
  const { tiledMap, townMeta, audit } = generateRawChapterMap(options, manifest);
  const typedTownMeta = townMeta as ChapterTownMeta;
  const compiled = compileChapterMap(typedTownMeta);
  return {
    tiledMap: tiledMap as GeneratedTiledMap,
    townMeta: typedTownMeta,
    compiled,
    audit: audit as GeneratedChapterMapBundle["audit"],
  };
}

export function makeRandomChapterMapSeed(chapterOrder: number, theme: ChapterMapThemeId): string {
  const prefix = theme.split("_")[0]!.toUpperCase();
  const token = Math.floor(Math.random() * 0xffffffff)
    .toString(36)
    .toUpperCase()
    .padStart(6, "0")
    .slice(0, 6);
  return `CH${Math.max(2, Math.trunc(chapterOrder))}-${prefix}-${token}`;
}
