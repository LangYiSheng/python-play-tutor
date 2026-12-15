import { chapterResidents, chapterResidentTextures } from "./chapterResidents";
import Phaser from "phaser";
import {
  collectDoubleLampProps,
  computeShadowCutouts,
  drawHorizontalBridgeRail,
  drawVerticalBridgeDeckAndRails,
  isDoubleHeadedLamp,
  NIGHT_BASE_VEIL_HEX,
  NIGHT_SHADOW_CUTOUT_HEX,
  NIGHT_WINDOW_INNER_COLOR,
  NIGHT_WINDOW_PANE_COLOR,
  resolveLightRenderSpec,
  type GeneratedTiledMap,
} from "../../../../shared/world/chapterMap";
import { SRW_TILESET_KEY } from "../config/srwAssets.config";
import {
  gateEdgeName,
  getWorldMap,
  portalAvailable,
  resolveWorldPortals,
  worldConfig,
  type WorldPortal,
} from "../config/worldConfig";
import { crossedGate, FIXED_HUB_GATES } from "./transition/vectors";
import { reachableFromAnchor } from "./safeSpawn";
import { fromWorldCanvas } from "../pointerBoundary";
import { phaseLabel, type VillageLighting } from "./atmosphere";
import { TownShadows } from "./townShadows";
import { TownReflections } from "./townReflections";
import { Sunbeams } from "./sunbeams";
import { drawRain } from "./rain";
import { EffectBudget } from "./effectBudget";
import { SRW_WATER_ANIM_KEY } from "./assets";
import {
  resolveSheetSprite,
  resolveStaticSprite,
  setSheetSpriteFrame,
} from "./atlasRuntime";
import {
  birdStandingFrame,
  type SrwAtlasManifest,
  type TownBox,
  type TownInteractableMeta,
  type TownMeta,
  type TownVillagerMeta,
  type TownWildlifeMeta,
} from "./townMeta";
import {
  isMoveDownPressed,
  isMoveLeftPressed,
  isMoveRightPressed,
  isMoveUpPressed,
  isPaceModified,
} from "./keyboard";
import { findRoadWeightedPath, nearestWalkableTile } from "./townPathfinding";
import {
  pickAnimalLine,
  pickInteractableLine,
  pickVillagerLine,
  pickWishLine,
} from "./townCopy";
import {
  PlayerVisualsController,
  resolvePlayerTextureKey,
} from "./playerVisuals";
import type {
  MarketTownMeta,
  TownDebugConfig,
  TownDebugSnapshot,
  TownHubSurface,
  TownOutdoorHintTarget,
  WorldCallbacks,
  WorldLabelAnchor,
  WorldSceneSurface,
  WorldState,
} from "./types";

const MARKET_LANDMARKS: ReadonlyArray<{
  id: string;
  text: string;
  accent: string;
  offsetY: number;
}> = [
  { id: "market_shrine", text: "往返晶柱", accent: "#7bd5c7", offsetY: -18 },
  { id: "market_bounty_board", text: "悬赏委托", accent: "#e5ca87", offsetY: -18 },
  { id: "market_star_ranking", text: "星光榜", accent: "#f2cf78", offsetY: -22 },
  { id: "market_photo_wall", text: "班级合影墙", accent: "#e5b887", offsetY: -18 },
  { id: "market_pet_yard", text: "伴宠小院", accent: "#a8d99a", offsetY: -16 },
  { id: "market_zen_stall", text: "禅卷书摊", accent: "#d7b97c", offsetY: -18 },
];

const TILE = 16;
const DIR_ROWS: Record<string, number> = { DOWN: 0, LEFT: 1, RIGHT: 2, UP: 3 };

interface RuntimeDoor {
  buildingId: string;
  core: boolean;
  portal?: WorldPortal;
  sprite: Phaser.GameObjects.Sprite;
  frameOf: (idx: number) => string | number;
  glow: Phaser.GameObjects.Image;
  doorX: number;
  doorY: number;
  frame: number;
  open: boolean;
  timer: number;
}

interface LoopSpriteEntry {
  sprite: Phaser.GameObjects.Sprite;
  animKey: string;
  idleFrame: string | number;
}

interface RuntimeWindowGlow {
  pane: Phaser.GameObjects.Rectangle;
  inner: Phaser.GameObjects.Rectangle;
  spill: Phaser.GameObjects.Image;
  phase: number;
}

interface RuntimeOccluder {
  rect: TownBox;
  baseY: number;
  targets: Phaser.GameObjects.Image[];
  minAlpha: number;
  alpha: number;
}

interface RuntimeLampEmitter {
  image: Phaser.GameObjects.Image;
  alphaScale: number;
}

interface RuntimeLampGlow {
  x: number;
  y: number;
  radius: number;
  alpha: number;
  flicker: number;
  alwaysOn?: boolean;
  pool: Phaser.GameObjects.Image;
  poolAlphaScale: number;
  emitters: RuntimeLampEmitter[];
  phase: number;
}

interface RuntimeVillager extends TownVillagerMeta {
  sprite: Phaser.GameObjects.Sprite;
  frameOf: (idx: number) => string | number;
  shadow: Phaser.GameObjects.Ellipse;
  x: number;
  y: number;
  wpIdx: number;
  pauseMs: number;
  curRow: number;
}

interface RuntimeAnimal extends TownWildlifeMeta {
  sprite: Phaser.GameObjects.Sprite;
  frameOf: (idx: number) => string | number;
  shadow: Phaser.GameObjects.Ellipse;
  state: string;
  colorIdx: number;
  facingLeft: boolean;
  peckTimer: number;
  hopMs: number;
  flyT: number;
  flyDur: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  cooldownMs: number;
  zzzTimer: number;
  awakeMs: number;
  breathPhase: number;
  homeX: number;
  homeY: number;
  targetX: number;
  targetY: number;
  timerMs: number;
  curRow: number;
  speed: number;
}

type AmbientParticle =
  | {
      kind: "petal";
      obj: Phaser.GameObjects.Rectangle;
      originX: number;
      originY: number;
      phase: number;
      speed: number;
      driftX: number;
      fallH: number;
    }
  | {
      kind: "firefly";
      obj: Phaser.GameObjects.Image;
      dot: Phaser.GameObjects.Rectangle;
      baseX: number;
      baseY: number;
      phase: number;
      drift: number;
    };

type MicroAction =
  | { kind: "static"; item: TownInteractableMeta }
  | { kind: "animal"; animal: RuntimeAnimal }
  | { kind: "villager"; villager: RuntimeVillager };

function rectIntersects(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

export const COLLIDER_GRID_CELL = 64;

export interface ColliderSpatialGrid {
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  readonly worldW: number;
  readonly worldH: number;
  readonly colliders: readonly TownBox[];
  readonly buckets: readonly (readonly number[])[];
  readonly seen: Uint32Array;
  stamp: number;
}

export function createColliderSpatialGrid(
  colliders: readonly TownBox[],
  worldW: number,
  worldH: number,
  cellSize = COLLIDER_GRID_CELL,
): ColliderSpatialGrid {
  const safeCell = Math.max(8, Math.floor(cellSize));
  const cols = Math.max(1, Math.ceil(worldW / safeCell) + 1);
  const rows = Math.max(1, Math.ceil(worldH / safeCell) + 1);
  const buckets: number[][] = Array.from({ length: cols * rows }, () => []);

  for (let i = 0; i < colliders.length; i += 1) {
    const c = colliders[i]!;
    const minCol = Math.max(0, Math.floor(c.x / safeCell));
    const maxCol = Math.min(cols - 1, Math.floor((c.x + Math.max(0, c.w)) / safeCell));
    const minRow = Math.max(0, Math.floor(c.y / safeCell));
    const maxRow = Math.min(rows - 1, Math.floor((c.y + Math.max(0, c.h)) / safeCell));
    for (let gy = minRow; gy <= maxRow; gy += 1) {
      const rowOffset = gy * cols;
      for (let gx = minCol; gx <= maxCol; gx += 1) {
        buckets[rowOffset + gx]!.push(i);
      }
    }
  }

  return {
    cellSize: safeCell,
    cols,
    rows,
    worldW,
    worldH,
    colliders,
    buckets,
    seen: new Uint32Array(colliders.length),
    stamp: 0,
  };
}

const PLAYER_HITBOX_HW = 5;
const PLAYER_HITBOX_HH = 3.5;
const PLAYER_HITBOX_W = PLAYER_HITBOX_HW * 2;
const PLAYER_HITBOX_H = PLAYER_HITBOX_HH * 2;
// Keep all walkable edge tile centers (x=8, x=worldW-8, y=11/12, y=worldH-5/-4) strictly inside bounds.
const WORLD_BORDER_PAD_X = 2;
const WORLD_BORDER_PAD_TOP = 3;
const WORLD_BORDER_PAD_BOTTOM = 2;
const MAX_UNSTICK_RADIUS = 6;

function hitsWorldBounds(
  bx: number,
  by: number,
  worldW: number,
  worldH: number,
): boolean {
  return (
    bx < WORLD_BORDER_PAD_X ||
    by < WORLD_BORDER_PAD_TOP ||
    bx + PLAYER_HITBOX_W > worldW - WORLD_BORDER_PAD_X ||
    by + PLAYER_HITBOX_H > worldH - WORLD_BORDER_PAD_BOTTOM
  );
}

export function hitsColliderLinear(
  px: number,
  py: number,
  worldW: number,
  worldH: number,
  colliders: readonly TownBox[],
): boolean {
  const bx = px - PLAYER_HITBOX_HW;
  const by = py - PLAYER_HITBOX_H;
  if (hitsWorldBounds(bx, by, worldW, worldH)) {
    return true;
  }
  for (let i = 0; i < colliders.length; i += 1) {
    const c = colliders[i]!;
    if (rectIntersects(bx, by, PLAYER_HITBOX_W, PLAYER_HITBOX_H, c.x, c.y, c.w, c.h)) return true;
  }
  return false;
}

export function hitsColliderGrid(
  px: number,
  py: number,
  grid: ColliderSpatialGrid,
): boolean {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  const bx = px - PLAYER_HITBOX_HW;
  const by = py - PLAYER_HITBOX_H;
  if (hitsWorldBounds(bx, by, grid.worldW, grid.worldH)) {
    return true;
  }

  const minCol = Math.max(0, Math.floor(bx / grid.cellSize));
  const maxCol = Math.min(grid.cols - 1, Math.floor((bx + PLAYER_HITBOX_W) / grid.cellSize));
  const minRow = Math.max(0, Math.floor(by / grid.cellSize));
  const maxRow = Math.min(grid.rows - 1, Math.floor((by + PLAYER_HITBOX_H) / grid.cellSize));

  let stamp = (grid.stamp + 1) >>> 0;
  if (stamp === 0) {
    grid.seen.fill(0);
    stamp = 1;
  }
  grid.stamp = stamp;

  for (let gy = minRow; gy <= maxRow; gy += 1) {
    const rowOffset = gy * grid.cols;
    for (let gx = minCol; gx <= maxCol; gx += 1) {
      const bucket = grid.buckets[rowOffset + gx]!;
      for (let k = 0; k < bucket.length; k += 1) {
        const idx = bucket[k]!;
        if (grid.seen[idx] === stamp) continue;
        grid.seen[idx] = stamp;
        const c = grid.colliders[idx]!;
        if (rectIntersects(bx, by, PLAYER_HITBOX_W, PLAYER_HITBOX_H, c.x, c.y, c.w, c.h)) return true;
      }
    }
  }
  return false;
}

export function pixelToTownTile(
  px: number,
  py: number,
  metaWidth: number,
  metaHeight: number,
): { tileX: number; tileY: number } {
  const tileX = Math.max(0, Math.min(metaWidth - 1, Math.floor(px / TILE)));
  const tileY = Math.max(0, Math.min(metaHeight - 1, Math.floor((py - 3) / TILE)));
  return { tileX, tileY };
}

/**
 * 4-way BFS connectivity from spawn over walkable navGrid cells (`cell !== 9`),
 * mirroring backend `outdoor_reachable` / `reachable_cells` / `_connected`.
 */
export function computeReachableTownTiles(
  width: number,
  height: number,
  spawnX: number,
  spawnY: number,
  navGrid: readonly number[],
): Uint8Array {
  const cells = reachableFromAnchor({ x: spawnX, y: spawnY }, width, height, (x, y) => navGrid[y * width + x] === 9);
  const reachable = new Uint8Array(width * height);
  for (const index of cells) reachable[index] = 1;
  return reachable;
}

export function hitsTownPlayerCollider(
  px: number,
  py: number,
  grid: ColliderSpatialGrid,
  metaWidth: number,
  metaHeight: number,
  reachableTiles: Uint8Array,
): boolean {
  if (hitsColliderGrid(px, py, grid)) return true;
  const { tileX, tileY } = pixelToTownTile(px, py, metaWidth, metaHeight);
  return reachableTiles[tileY * metaWidth + tileX] !== 1;
}

export function resolveSafeTilePixel(
  tileX: number,
  tileY: number,
  preferredOffsetY: number,
  hits: (x: number, y: number) => boolean,
): { x: number; y: number } {
  const baseX = tileX * TILE + 8;
  const baseY = tileY * TILE + preferredOffsetY;
  if (!hits(baseX, baseY)) return { x: baseX, y: baseY };

  // Prefer a collision-free pixel within the exact same tile so tileX/tileY stay stable.
  const minX = tileX * TILE;
  const maxX = tileX * TILE + TILE - 1;
  const minY = tileY * TILE + 3;
  const maxY = tileY * TILE + TILE + 2;
  let found = false;
  let bestX = baseX;
  let bestY = baseY;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let r = 1; r <= 7; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = baseX + dx;
        const cy = baseY + dy;
        if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue;
        if (hits(cx, cy)) continue;
        const dist = Math.hypot(dx, dy);
        if (dist < bestDist - 1e-6) {
          found = true;
          bestX = cx;
          bestY = cy;
          bestDist = dist;
        }
      }
    }
    if (found && bestDist <= r) return { x: bestX, y: bestY };
  }
  if (found) return { x: bestX, y: bestY };

  for (let r = 1; r <= 16; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const cx = baseX + dx;
        const cy = baseY + dy;
        if (hits(cx, cy)) continue;
        const dist = Math.hypot(dx, dy);
        if (dist < bestDist - 1e-6) {
          found = true;
          bestX = cx;
          bestY = cy;
          bestDist = dist;
        }
      }
    }
    if (found && bestDist <= r) return { x: bestX, y: bestY };
  }
  return found ? { x: bestX, y: bestY } : { x: baseX, y: baseY };
}

function findNearestSafeEscape(
  px: number,
  py: number,
  dx: number,
  dy: number,
  hits: (x: number, y: number) => boolean,
): { x: number; y: number } | null {
  const dirLen = Math.hypot(dx, dy);
  const ux = dirLen > 1e-6 ? dx / dirLen : 0;
  const uy = dirLen > 1e-6 ? dy / dirLen : 0;
  let found = false;
  let bestX = px;
  let bestY = py;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestAlign = Number.NEGATIVE_INFINITY;
  // MAX_UNSTICK_RADIUS (6) < min hitbox dimension (7), so recovery can only push back out
  // of a shallow overlap and can never tunnel across a collider.
  for (let r = 1; r <= MAX_UNSTICK_RADIUS; r += 1) {
    for (let oy = -r; oy <= r; oy += 1) {
      for (let ox = -r; ox <= r; ox += 1) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
        const cx = px + ox;
        const cy = py + oy;
        if (hits(cx, cy)) continue;
        const dist = Math.hypot(ox, oy);
        const align = (ox * ux + oy * uy) / dist;
        if (
          dist < bestDist - 1e-6 ||
          (Math.abs(dist - bestDist) <= 1e-6 && align > bestAlign + 1e-6)
        ) {
          found = true;
          bestX = cx;
          bestY = cy;
          bestDist = dist;
          bestAlign = align;
        }
      }
    }
    if (found && bestDist <= r) return { x: bestX, y: bestY };
  }
  return found ? { x: bestX, y: bestY } : null;
}

export function stepSmoothPosition(
  px: number,
  py: number,
  dx: number,
  dy: number,
  metaWidth: number,
  metaHeight: number,
  hits: (x: number, y: number) => boolean,
): { nx: number; ny: number; tileX: number; tileY: number; moved: boolean } {
  let nx = px;
  let ny = py;

  if ((dx !== 0 || dy !== 0) && hits(nx, ny)) {
    const escaped = findNearestSafeEscape(nx, ny, dx, dy, hits);
    if (escaped) {
      nx = escaped.x;
      ny = escaped.y;
    }
  }

  if (dx !== 0) {
    if (!hits(nx + dx, ny)) {
      nx += dx;
    } else if (dy === 0) {
      for (let nudge = 1; nudge <= 5; nudge += 1) {
        if (!hits(nx + dx, ny - nudge)) {
          const nextNy = ny - Math.min(Math.abs(dx) * 0.85, nudge);
          if (!hits(nx, nextNy)) ny = nextNy;
          break;
        }
        if (!hits(nx + dx, ny + nudge)) {
          const nextNy = ny + Math.min(Math.abs(dx) * 0.85, nudge);
          if (!hits(nx, nextNy)) ny = nextNy;
          break;
        }
      }
    }
  }

  if (dy !== 0) {
    if (!hits(nx, ny + dy)) {
      ny += dy;
    } else if (dx === 0) {
      for (let nudge = 1; nudge <= 5; nudge += 1) {
        if (!hits(nx - nudge, ny + dy)) {
          const nextNx = nx - Math.min(Math.abs(dy) * 0.85, nudge);
          if (!hits(nextNx, ny)) nx = nextNx;
          break;
        }
        if (!hits(nx + nudge, ny + dy)) {
          const nextNx = nx + Math.min(Math.abs(dy) * 0.85, nudge);
          if (!hits(nextNx, ny)) nx = nextNx;
          break;
        }
      }
    }
  }

  const moved = Math.hypot(nx - px, ny - py) > 0.05;
  const { tileX, tileY } = pixelToTownTile(nx, ny, metaWidth, metaHeight);
  return { nx, ny, tileX, tileY, moved };
}

function setDepthIfChanged<
  T extends { depth: number; setDepth: (value: number) => T },
>(target: T | undefined | null, depth: number): void {
  if (target && target.depth !== depth) {
    target.setDepth(depth);
  }
}

interface BuildingLabelBase {
  id: string;
  text: string;
  kind: "building-core" | "building-cottage";
  wx: number;
  wy: number;
  targetKey: string;
  accent?: string;
  anchorPxX: number;
  anchorPxY: number;
}

interface CachedTownNav {
  colliders: TownMeta["colliders"];
  width: number;
  height: number;
  spawnX: number;
  spawnY: number;
  colliderGrid: ColliderSpatialGrid;
  reachableTiles: Uint8Array;
  reachableNavGrid: number[];
}

const townNavCache = new WeakMap<number[], CachedTownNav>();

function getOrBuildTownNav(
  meta: TownMeta,
  worldW: number,
  worldH: number,
): CachedTownNav {
  const cached = townNavCache.get(meta.navGrid);
  if (
    cached &&
    cached.colliders === meta.colliders &&
    cached.width === meta.width &&
    cached.height === meta.height &&
    cached.spawnX === meta.spawn.tileX &&
    cached.spawnY === meta.spawn.tileY
  ) {
    return cached;
  }
  const colliderGrid = createColliderSpatialGrid(meta.colliders, worldW, worldH);
  const reachableTiles = computeReachableTownTiles(
    meta.width,
    meta.height,
    meta.spawn.tileX,
    meta.spawn.tileY,
    meta.navGrid,
  );
  const reachableNavGrid = meta.navGrid.map((cell, idx) =>
    reachableTiles[idx] === 1 ? cell : 9,
  );
  const entry: CachedTownNav = {
    colliders: meta.colliders,
    width: meta.width,
    height: meta.height,
    spawnX: meta.spawn.tileX,
    spawnY: meta.spawn.tileY,
    colliderGrid,
    reachableTiles,
    reachableNavGrid,
  };
  townNavCache.set(meta.navGrid, entry);
  return entry;
}

function createScratchCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx };
}

export class TownHubController implements TownHubSurface {
  readonly meta: TownMeta;
  private readonly manifest: SrwAtlasManifest;
  private readonly tiledMap: GeneratedTiledMap;
  private readonly mapSig: string;
  private readonly worldW: number;
  private readonly worldH: number;
  private readonly colliderGrid: ColliderSpatialGrid;
  private readonly reachableTiles: Uint8Array;
  private readonly reachableNavGrid: number[];
  private buildingLabelBases: BuildingLabelBase[] = [];
  private pathVersion = 0;
  private lastTrailSig = "";

  private groundFrames: string[] = [];
  private groundImage: Phaser.GameObjects.Image | null = null;
  private stageArrows: Phaser.GameObjects.Triangle[] = [];
  private shrineGlow?: Phaser.GameObjects.Image;
  private groundFrameIdx = 0;
  private groundAnimTimer = 0;

  private doors: RuntimeDoor[] = [];
  private windowGlows: RuntimeWindowGlow[] = [];
  private occluders: RuntimeOccluder[] = [];
  private villagers: RuntimeVillager[] = [];
  private animals: RuntimeAnimal[] = [];
  private lampGlows: RuntimeLampGlow[] = [];
  private ambientParticles: AmbientParticle[] = [];
  private loopSprites: LoopSpriteEntry[] = [];
  private chimneyTimers: { x: number; y: number; nextAt: number }[] = [];

  private veilRect!: Phaser.GameObjects.Rectangle;
  private shadowCutoutImage: Phaser.GameObjects.Image | null = null;
  private skyTintRect!: Phaser.GameObjects.Rectangle;
  private rainVeilRect!: Phaser.GameObjects.Rectangle;
  private waterGlintGraphics!: Phaser.GameObjects.Graphics;
  private weatherGraphics!: Phaser.GameObjects.Graphics;
  private shadows?: TownShadows;
  private reflections?: TownReflections;
  private sunbeams?: Sunbeams;
  private readonly farmers: Phaser.GameObjects.Sprite[] = [];
  private readonly actors: Phaser.GameObjects.Sprite[] = [];
  private readonly budget = new EffectBudget();
  private lowPower = false;
  private lastRain = -Infinity;
  private lastGlint = -Infinity;
  private debugStaticGraphics!: Phaser.GameObjects.Graphics;
  private debugDynamicGraphics!: Phaser.GameObjects.Graphics;
  private debugStaticDirty = true;
  private lastDebugPlayerX = Number.NaN;
  private lastDebugPlayerY = Number.NaN;
  private lastDebugSig = "";
  private pathGraphics!: Phaser.GameObjects.Graphics;
  private focusRing!: Phaser.GameObjects.Ellipse;

  private subPath: { x: number; y: number; tx: number; ty: number }[] = [];
  private pendingMicro: MicroAction | null = null;
  private dustNext = 0;
  private fireSparkTimer = 0;
  private lastMapReportX = -1;
  private lastMapReportY = -1;
  private currentDistrict = "青松学镇";
  private campfirePos: { x: number; y: number } | null = null;

  constructor(
    private readonly scene: WorldSceneSurface,
    private readonly state: WorldState,
    private readonly callbacks: WorldCallbacks,
    meta: TownMeta,
    manifest: SrwAtlasManifest,
    tiledMap: GeneratedTiledMap,
    mapSig = "fixed_hub",
  ) {
    this.meta = meta;
    this.manifest = manifest;
    this.tiledMap = tiledMap;
    this.mapSig = mapSig;
    this.worldW = this.meta.width * TILE;
    this.worldH = this.meta.height * TILE;
    const nav = getOrBuildTownNav(this.meta, this.worldW, this.worldH);
    this.colliderGrid = nav.colliderGrid;
    this.reachableTiles = nav.reachableTiles;
    this.reachableNavGrid = nav.reachableNavGrid;
  }

  build() {
    this.doors = [];
    this.windowGlows = [];
    this.occluders = [];
    this.villagers = [];
    this.animals = [];
    this.lampGlows = [];
    this.ambientParticles = [];
    this.loopSprites = [];
    this.chimneyTimers = [];
    this.subPath = [];
    this.pendingMicro = null;
    this.pathVersion = 0;
    this.lastTrailSig = "";
    this.buildingLabelBases = this.meta.buildings.map((b) => ({
      id: `building-${b.id}`,
      text: b.label,
      kind: b.core ? "building-core" : "building-cottage",
      wx: b.spriteX,
      wy: b.spriteY - b.height - (b.id === "mayor_hall" ? 12 : 4),
      targetKey: b.id,
      accent: b.color,
      anchorPxX: b.anchor.x * TILE + 8,
      anchorPxY: b.anchor.y * TILE + 12,
    }));
    this.groundFrameIdx = 0;
    this.groundAnimTimer = 0;
    this.shadowCutoutImage = null;
    this.debugStaticDirty = true;
    this.lastDebugPlayerX = Number.NaN;
    this.lastDebugPlayerY = Number.NaN;
    this.lastDebugSig = "";

    this.createLightTextures();
    this.createAnimations();
    this.bakeAnimatedGround();
    this.buildBridgeFrontRailings();
    this.buildSurroundForest();
    this.buildBuildingsAndDoors();
    this.buildProps();
    this.buildCustomProps();
    this.buildStageArrows();
    this.buildAnimProps();
    this.buildFarmersAndVillagers();
    this.buildWildlife();
    this.buildPlayer();
    this.buildAtmosphereAndEffects();
    if (this.scene.game.renderer) {
      this.shadows = new TownShadows(this.scene, this.meta);
      this.reflections = new TownReflections(this.scene, this.meta);
      this.sunbeams = new Sunbeams(this.scene, this.meta);
    }
    this.debugStaticGraphics = this.scene.add.graphics().setDepth(9500);
    this.debugDynamicGraphics = this.scene.add.graphics().setDepth(9501);
    this.applyAtmosphere(this.scene.atmosphere, this.scene.raining);
    this.updateDistrict();
  }

  destroy() {
    this.shadows?.destroy();
    this.reflections?.destroy();
    this.sunbeams?.destroy();
    this.shadows = this.reflections = this.sunbeams = undefined;
    this.farmers.length = this.actors.length = 0;
    this.subPath = [];
    this.pendingMicro = null;
    this.pathVersion = 0;
    this.lastTrailSig = "";
    this.buildingLabelBases = [];
    this.doors = [];
    this.windowGlows = [];
    this.occluders = [];
    this.villagers = [];
    this.animals = [];
    this.lampGlows = [];
    this.ambientParticles = [];
    this.loopSprites = [];
    this.chimneyTimers = [];
    this.groundImage = null;
    this.shadowCutoutImage = null;
  }

  private setPlayerFrame(frameIndex: number) {
    const texKey = this.scene.playerVisuals?.textureKey ?? "chara_0";
    setSheetSpriteFrame(this.scene, this.scene.player, texKey, frameIndex);
  }

  private createLightTextures() {
    const makeRadial = (key: string, size: number, stops: [number, string][]) => {
      if (this.scene.textures.exists(key)) return;
      const tex = this.scene.textures.createCanvas(key, size, size);
      if (!tex) return;
      const ctx = tex.getContext();
      const half = size / 2;
      const grad = ctx.createRadialGradient(half, half, 0.5, half, half, half - 1);
      for (const [offset, color] of stops) grad.addColorStop(offset, color);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      tex.refresh();
    };

    makeRadial("town_glow_amber", 128, [
      [0.0, "rgba(255, 186, 72, 0.90)"],
      [0.45, "rgba(244, 156, 52, 0.40)"],
      [0.78, "rgba(222, 132, 42, 0.12)"],
      [1.0, "rgba(222, 132, 42, 0.0)"],
    ]);
    makeRadial("town_glow_fire", 128, [
      [0.0, "rgba(255, 138, 38, 0.92)"],
      [0.42, "rgba(238, 102, 28, 0.42)"],
      [0.78, "rgba(204, 78, 22, 0.13)"],
      [1.0, "rgba(204, 78, 22, 0.0)"],
    ]);
    makeRadial("town_glow_arcane", 128, [
      [0.0, "rgba(62, 218, 255, 0.92)"],
      [0.42, "rgba(42, 186, 230, 0.42)"],
      [0.78, "rgba(32, 148, 198, 0.11)"],
      [1.0, "rgba(32, 148, 198, 0.0)"],
    ]);
    makeRadial("town_glow_bulb_halo", 64, [
      [0.0, "rgba(255, 255, 255, 0.92)"],
      [0.5, "rgba(255, 255, 255, 0.40)"],
      [1.0, "rgba(255, 255, 255, 0.0)"],
    ]);
    makeRadial("town_glow_core", 64, [
      [0.0, "rgba(255, 255, 255, 0.94)"],
      [0.55, "rgba(255, 255, 255, 0.42)"],
      [1.0, "rgba(255, 255, 255, 0.0)"],
    ]);
  }

  private createAnimations() {
    const charKeys = ["chara_0", ...chapterResidentTextures, ...this.meta.villagers.map((v) => v.spriteKey)];
    for (const ck of new Set(charKeys)) {
      const ref = resolveSheetSprite(this.scene, ck);
      if (!ref) continue;
      for (let row = 0; row < 4; row += 1) {
        const key = `${ck}_walk_${row}`;
        if (!this.scene.anims.exists(key)) {
          this.scene.anims.create({
            key,
            frames: [0, 1, 2, 1].map((col) => ({
              key: ref.key,
              frame: ref.frameOf(row * 3 + col),
            })),
            frameRate: 8,
            repeat: -1,
          });
        }
      }
    }

    for (const fk of Object.keys(this.manifest.farmers)) {
      const ref = resolveSheetSprite(this.scene, fk);
      if (!ref) continue;
      for (let row = 0; row < 4; row += 1) {
        const key = `${fk}_work_${row}`;
        if (!this.scene.anims.exists(key)) {
          this.scene.anims.create({
            key,
            frames: [0, 1, 2].map((col) => ({
              key: ref.key,
              frame: ref.frameOf(row * 3 + col),
            })),
            frameRate: 4.5,
            repeat: -1,
          });
        }
      }
    }

    for (const ak of [
      "bird1",
      "bird2",
      "bird3",
      "bird4",
      "bird5",
      "bird6",
      "bunny1",
      "bunny2",
      "cat1",
      "cat3",
      "fox1",
    ]) {
      const ref = resolveSheetSprite(this.scene, ak);
      if (!ref) continue;
      for (let row = 0; row < 4; row += 1) {
        const key = `${ak}_move_${row}`;
        if (!this.scene.anims.exists(key)) {
          this.scene.anims.create({
            key,
            frames: [0, 1, 2].map((col) => ({
              key: ref.key,
              frame: ref.frameOf(row * 3 + col),
            })),
            frameRate: ak.startsWith("bird") ? 10 : 6,
            repeat: -1,
          });
        }
      }
    }

    const loops: [string, number, number, number][] = [
      ["torch_red", 0, 2, 7],
      ["torch_gold", 0, 2, 7],
      ["torch_blue", 0, 2, 7],
      ["campfire", 6, 8, 7],
      ["waterfall", 0, 2, 8],
      ["waterfall_splash", 0, 2, 7],
      ["water_ripple", 0, 2, 4],
      ["water_shimmer", 0, 2, 4],
    ];
    for (const [k, s, e, fps] of loops) {
      const animKey = `${k}_loop`;
      const ref = resolveSheetSprite(this.scene, k);
      if (ref && !this.scene.anims.exists(animKey)) {
        const frames: Phaser.Types.Animations.AnimationFrame[] = [];
        for (let idx = s; idx <= e; idx += 1) {
          frames.push({ key: ref.key, frame: ref.frameOf(idx) });
        }
        this.scene.anims.create({
          key: animKey,
          frames,
          frameRate: fps,
          repeat: -1,
        });
      }
    }
  }

  private bakeAnimatedGround() {
    const rb = this.meta.renderBounds;
    const bw = rb.width * TILE;
    const bh = rb.height * TILE;
    const offX = -rb.x * TILE;
    const offY = -rb.y * TILE;

    const sameSig = this.scene.bakedTownSig === this.mapSig;
    if (!sameSig) {
      for (const oldKey of this.scene.bakedTownTextureKeys) {
        if (this.scene.textures.exists(oldKey)) {
          this.scene.textures.remove(oldKey);
        }
      }
      this.scene.bakedTownTextureKeys = [];
      this.scene.bakedTownSerial += 1;
      this.scene.bakedTownSig = this.mapSig;
    }

    const serial = this.scene.bakedTownSerial;
    this.groundFrames = [0, 1, 2, 3].map((f) => `town_baked_ground_${serial}_${f}`);
    const alreadyBaked = sameSig && this.groundFrames.every((k) => this.scene.textures.exists(k));

    if (!alreadyBaked) {
      const groundLayer = this.tiledMap.layers.find((l) => l.name === "ground")?.data ?? [];
      const detailLayer = this.tiledMap.layers.find((l) => l.name === "detail")?.data ?? [];
      const decoLayer = this.tiledMap.layers.find((l) => l.name === "decoration")?.data ?? [];

      const atlasImg = this.scene.textures
        .get(SRW_TILESET_KEY)
        .getSourceImage() as HTMLImageElement;
      const waterImg = this.scene.textures
        .get(SRW_WATER_ANIM_KEY)
        .getSourceImage() as HTMLImageElement;
      const cols = this.manifest.tileset.columns;
      const grassIdx = this.manifest.tileset.single.grass!;
      const gx = (grassIdx % cols) * TILE;
      const gy = Math.floor(grassIdx / cols) * TILE;
      const W = this.meta.width;
      const H = this.meta.height;
      const waterMaskMap = this.manifest.waterAnim.masks;
      const pBlob = this.manifest.tileset.blob.plaza!;
      const rBlob = this.manifest.tileset.blob.road!;
      const plazaGidSet = new Set(Object.values(pBlob).map((v) => v + 1));
      const stg = this.meta.stagePoints;
      const gates =
        this.mapSig === "market_hub"
          ? []
          : [stg?.entry, stg?.exit].filter((g): g is NonNullable<typeof g> => Boolean(g));

      const drawAtlasTileTo = (
        targetCtx: CanvasRenderingContext2D,
        idx: number,
        dx: number,
        dy: number,
      ) => {
        targetCtx.drawImage(
          atlasImg,
          (idx % cols) * TILE,
          Math.floor(idx / cols) * TILE,
          TILE,
          TILE,
          dx,
          dy,
          TILE,
          TILE,
        );
      };

      const drawStaticBelowWater = (targetCtx: CanvasRenderingContext2D) => {
        // 1. Seamless grass surround fill
        for (let ty = 0; ty < rb.height; ty += 1) {
          for (let tx = 0; tx < rb.width; tx += 1) {
            targetCtx.drawImage(
              atlasImg,
              gx,
              gy,
              TILE,
              TILE,
              tx * TILE,
              ty * TILE,
              TILE,
              TILE,
            );
          }
        }

        // 4-direction extended cross-chapter gate roads into outer surround forest
        for (const g of gates) {
          const edge =
            g.edge ||
            (g.tileY >= H - 3
              ? "south"
              : g.tileX >= W - 3
                ? "east"
                : g.tileX <= 2
                  ? "west"
                  : "north");
          if (edge === "south") {
            const southSample = groundLayer[(H - 1) * W + g.tileX] ?? 0;
            const blob = plazaGidSet.has(southSample) ? pBlob : rBlob;
            const pL = blob["31"] ?? blob["255"]!;
            const pM = blob["255"]!;
            const pR = blob["241"] ?? blob["255"]!;
            for (let ty = H; ty < H + 12; ty += 1) {
              drawAtlasTileTo(targetCtx, pL, offX + (g.tileX - 1) * TILE, offY + ty * TILE);
              drawAtlasTileTo(targetCtx, pM, offX + g.tileX * TILE, offY + ty * TILE);
              drawAtlasTileTo(targetCtx, pR, offX + (g.tileX + 1) * TILE, offY + ty * TILE);
            }
          } else if (edge === "north") {
            const rL = rBlob["31"] ?? rBlob["255"]!;
            const rM = rBlob["255"]!;
            const rR = rBlob["241"] ?? rBlob["255"]!;
            for (let ty = rb.y; ty < 0; ty += 1) {
              drawAtlasTileTo(targetCtx, rL, offX + (g.tileX - 1) * TILE, offY + ty * TILE);
              drawAtlasTileTo(targetCtx, rM, offX + g.tileX * TILE, offY + ty * TILE);
              drawAtlasTileTo(targetCtx, rR, offX + (g.tileX + 1) * TILE, offY + ty * TILE);
            }
          } else if (edge === "east") {
            const rT = rBlob["124"] ?? rBlob["255"]!;
            const rM = rBlob["255"]!;
            const rB = rBlob["199"] ?? rBlob["255"]!;
            for (let tx = W; tx < W + 14; tx += 1) {
              drawAtlasTileTo(targetCtx, rT, offX + tx * TILE, offY + (g.tileY - 1) * TILE);
              drawAtlasTileTo(targetCtx, rM, offX + tx * TILE, offY + g.tileY * TILE);
              drawAtlasTileTo(targetCtx, rB, offX + tx * TILE, offY + (g.tileY + 1) * TILE);
            }
          } else if (edge === "west") {
            const rT = rBlob["124"] ?? rBlob["255"]!;
            const rM = rBlob["255"]!;
            const rB = rBlob["199"] ?? rBlob["255"]!;
            for (let tx = rb.x; tx < 0; tx += 1) {
              drawAtlasTileTo(targetCtx, rT, offX + tx * TILE, offY + (g.tileY - 1) * TILE);
              drawAtlasTileTo(targetCtx, rM, offX + tx * TILE, offY + g.tileY * TILE);
              drawAtlasTileTo(targetCtx, rB, offX + tx * TILE, offY + (g.tileY + 1) * TILE);
            }
          }
        }

        // 2. Ground autotile layer
        for (let i = 0; i < groundLayer.length; i += 1) {
          const raw = groundLayer[i]!;
          if (!raw) continue;
          drawAtlasTileTo(
            targetCtx,
            raw - 1,
            offX + (i % W) * TILE,
            offY + Math.floor(i / W) * TILE,
          );
        }
      };

      const drawStaticAboveWater = (targetCtx: CanvasRenderingContext2D) => {
        // 4. Detail and decoration layers
        for (const layerData of [detailLayer, decoLayer]) {
          for (let i = 0; i < layerData.length; i += 1) {
            const raw = layerData[i]!;
            if (!raw) continue;
            drawAtlasTileTo(
              targetCtx,
              raw - 1,
              offX + (i % W) * TILE,
              offY + Math.floor(i / W) * TILE,
            );
          }
        }

        // 5. Doorway warm limestone stepping stones
        for (const b of this.meta.buildings) {
          const dx = b.door ? b.door.x + 8 : b.spriteX;
          const dy = b.spriteY;
          const sx = offX + Math.round(dx);
          const sy = offY + Math.round(dy);
          targetCtx.fillStyle = "#978a71";
          targetCtx.fillRect(sx - 11, sy, 22, 4);
          targetCtx.fillStyle = "#d3c3a0";
          targetCtx.fillRect(sx - 10, sy + 1, 20, 2);
          targetCtx.fillStyle = "#cbb995";
          targetCtx.fillRect(sx - 12, sy + 4, 24, 3);
          targetCtx.fillStyle = "#e5d8b9";
          targetCtx.fillRect(sx - 11, sy + 4, 22, 1);
          targetCtx.fillStyle = "#9e8f76";
          targetCtx.fillRect(sx - 12, sy + 7, 24, 1);
        }

        // Contact occlusion stays under each base. TownShadows casts the moving silhouette.
        targetCtx.fillStyle = "rgba(42, 60, 44, 0.16)";
        for (const b of this.meta.buildings) {
          targetCtx.beginPath();
          targetCtx.ellipse(
            offX + Math.round(b.wallBox.x + b.wallBox.w / 2),
            offY + Math.round(b.wallBox.y + b.wallBox.h + 1),
            Math.round(b.wallBox.w * 0.54),
            5.5,
            0,
            0,
            Math.PI * 2,
          );
          targetCtx.fill();
        }
        for (const p of this.meta.props) {
          if (p.spriteKey.startsWith("tree_") || p.spriteKey === "well_full") {
            const pm = this.manifest.props[p.spriteKey];
            if (!pm) continue;
            const rx = Math.min(20, Math.round(pm.width * 0.38));
            targetCtx.beginPath();
            targetCtx.ellipse(
              offX + Math.round(p.x),
              offY + Math.round(p.y - 1),
              rx,
              5,
              0,
              0,
              Math.PI * 2,
            );
            targetCtx.fill();
          }
        }

        // 7. Horizontal bridge back rails + abutment sills & integral vertical bridge decks/rails
        for (const br of this.meta.bridges) {
          const isVert = br.orientation === "v" || br.style === "v";
          const isStone = br.material === "stone";
          if (isVert) {
            const bx = offX + br.x0 * TILE;
            const by = offY + br.y0 * TILE - 2;
            const bwPx = (br.x1 - br.x0 + 1) * TILE;
            const bhPx = (br.y1 - br.y0 + 1) * TILE + 4;
            drawVerticalBridgeDeckAndRails(targetCtx, bx, by, bwPx, bhPx, isStone);
          } else {
            const bx = offX + br.x0 * TILE;
            const by = offY + br.y0 * TILE + 2;
            const bwPx = (br.x1 - br.x0 + 1) * TILE;
            const bhDeck = (br.y1 - br.y0 + 1) * TILE - 2;
            const sillDark = isStone ? "#8a816f" : "#8b633d";
            const sillLight = isStone ? "#e2dac8" : "#e4be8b";
            if (!br.openWest) {
              targetCtx.fillStyle = sillDark;
              targetCtx.fillRect(bx - 2, offY + br.y0 * TILE + 1, 3, bhDeck);
              targetCtx.fillStyle = sillLight;
              targetCtx.fillRect(bx - 1, offY + br.y0 * TILE + 2, 2, bhDeck - 2);
            }
            if (!br.openEast) {
              targetCtx.fillStyle = sillDark;
              targetCtx.fillRect(bx + bwPx - 1, offY + br.y0 * TILE + 1, 3, bhDeck);
              targetCtx.fillStyle = sillLight;
              targetCtx.fillRect(bx + bwPx - 1, offY + br.y0 * TILE + 2, 2, bhDeck - 2);
            }
            drawHorizontalBridgeRail(
              targetCtx,
              bx - (br.openWest ? 0 : 2),
              by,
              bwPx + (br.openWest ? 0 : 2) + (br.openEast ? 0 : 2),
              Boolean(br.openEast),
              isStone,
              Boolean(br.openWest),
            );
          }
        }
      };

      // Precompute water cell draw ops once so all 4 frames reuse O(1) neighbor masks.
      const waterCoordSet = new Set<string>(
        this.meta.waterAnimCells.map((wc) => `${wc.x},${wc.y}`),
      );
      const waterDraws: { sx: number; rowBase: number; dx: number; dy: number }[] = [];
      for (const wc of this.meta.waterAnimCells) {
        const col = waterMaskMap[wc.kind]?.[String(wc.mask)];
        if (col !== undefined) {
          waterDraws.push({
            sx: col * TILE,
            rowBase: wc.kind === "pool" ? 4 : 0,
            dx: offX + wc.x * TILE,
            dy: offY + wc.y * TILE,
          });
        }
      }
      for (const wc of this.meta.waterAnimCells) {
        const rowBase = wc.kind === "pool" ? 4 : 0;
        if (wc.y === 0) {
          const hasL = waterCoordSet.has(`${wc.x - 1},0`);
          const hasR = waterCoordSet.has(`${wc.x + 1},0`);
          const mKey = hasL && hasR ? "255" : hasR ? "31" : hasL ? "241" : "17";
          const col = waterMaskMap[wc.kind]?.[mKey] ?? waterMaskMap[wc.kind]?.["255"];
          if (col !== undefined) {
            for (let ty = rb.y; ty < 0; ty += 1) {
              waterDraws.push({ sx: col * TILE, rowBase, dx: offX + wc.x * TILE, dy: offY + ty * TILE });
            }
          }
        } else if (wc.y === H - 1) {
          const hasL = waterCoordSet.has(`${wc.x - 1},${H - 1}`);
          const hasR = waterCoordSet.has(`${wc.x + 1},${H - 1}`);
          const mKey = hasL && hasR ? "255" : hasR ? "31" : hasL ? "241" : "17";
          const col = waterMaskMap[wc.kind]?.[mKey] ?? waterMaskMap[wc.kind]?.["255"];
          if (col !== undefined) {
            for (let ty = H; ty < rb.y + rb.height; ty += 1) {
              waterDraws.push({ sx: col * TILE, rowBase, dx: offX + wc.x * TILE, dy: offY + ty * TILE });
            }
          }
        } else if (wc.x === W - 1) {
          const hasU = waterCoordSet.has(`${W - 1},${wc.y - 1}`);
          const hasD = waterCoordSet.has(`${W - 1},${wc.y + 1}`);
          const mKey = hasU && hasD ? "255" : hasD ? "124" : hasU ? "199" : "68";
          const col = waterMaskMap[wc.kind]?.[mKey] ?? waterMaskMap[wc.kind]?.["255"];
          if (col !== undefined) {
            for (let tx = W; tx < rb.x + rb.width; tx += 1) {
              waterDraws.push({ sx: col * TILE, rowBase, dx: offX + tx * TILE, dy: offY + wc.y * TILE });
            }
          }
        } else if (wc.x === 0) {
          const hasU = waterCoordSet.has(`0,${wc.y - 1}`);
          const hasD = waterCoordSet.has(`0,${wc.y + 1}`);
          const mKey = hasU && hasD ? "255" : hasD ? "124" : hasU ? "199" : "68";
          const col = waterMaskMap[wc.kind]?.[mKey] ?? waterMaskMap[wc.kind]?.["255"];
          if (col !== undefined) {
            for (let tx = rb.x; tx < 0; tx += 1) {
              waterDraws.push({ sx: col * TILE, rowBase, dx: offX + tx * TILE, dy: offY + wc.y * TILE });
            }
          }
        }
      }

      const belowScratch = createScratchCanvas(bw, bh);
      const aboveScratch = createScratchCanvas(bw, bh);
      if (belowScratch && aboveScratch) {
        drawStaticBelowWater(belowScratch.ctx);
        drawStaticAboveWater(aboveScratch.ctx);
      }

      for (let frame = 0; frame < 4; frame += 1) {
        const texKey = this.groundFrames[frame]!;
        if (this.scene.textures.exists(texKey)) this.scene.textures.remove(texKey);
        const canvasTex = this.scene.textures.createCanvas(texKey, bw, bh);
        if (!canvasTex) continue;
        this.scene.bakedTownTextureKeys.push(texKey);
        const ctx = canvasTex.getContext();
        ctx.imageSmoothingEnabled = false;

        if (belowScratch && aboveScratch) {
          ctx.drawImage(belowScratch.canvas, 0, 0);
        } else {
          drawStaticBelowWater(ctx);
        }

        // 3. 4-frame animated water & pools + 4-direction border water extensions
        for (const wd of waterDraws) {
          ctx.drawImage(
            waterImg,
            wd.sx,
            (wd.rowBase + frame) * TILE,
            TILE,
            TILE,
            wd.dx,
            wd.dy,
            TILE,
            TILE,
          );
        }

        if (belowScratch && aboveScratch) {
          ctx.drawImage(aboveScratch.canvas, 0, 0);
        } else {
          drawStaticAboveWater(ctx);
        }

        canvasTex.refresh();
      }

      if (belowScratch) {
        belowScratch.canvas.width = 0;
        belowScratch.canvas.height = 0;
      }
      if (aboveScratch) {
        aboveScratch.canvas.width = 0;
        aboveScratch.canvas.height = 0;
      }
    }

    this.groundImage = this.scene.add
      .image(rb.x * TILE, rb.y * TILE, this.groundFrames[0]!)
      .setOrigin(0, 0)
      .setDepth(-1000);
  }

  private buildBridgeFrontRailings() {
    const serial = this.scene.bakedTownSerial;
    for (const br of this.meta.bridges) {
      const isVert = br.orientation === "v" || br.style === "v";
      if (isVert) continue;
      const padW = br.openWest ? 0 : 2;
      const padE = br.openEast ? 0 : 2;
      const bwPx = (br.x1 - br.x0 + 1) * TILE + padW + padE;
      const bhPx = 12;
      const key = `town_bridge_front_${serial}_${br.id}`;
      if (!this.scene.textures.exists(key)) {
        const tex = this.scene.textures.createCanvas(key, bwPx, bhPx);
        if (tex) {
          this.scene.bakedTownTextureKeys.push(key);
          const ctx = tex.getContext();
          ctx.imageSmoothingEnabled = false;
          drawHorizontalBridgeRail(
            ctx,
            0,
            bhPx - 2,
            bwPx,
            Boolean(br.openEast),
            br.material === "stone",
            Boolean(br.openWest),
          );
          tex.refresh();
        }
      }
      const worldX = br.x0 * TILE - padW;
      const worldBottomY = (br.y1 + 1) * TILE + 1;
      this.scene.add
        .image(worldX, worldBottomY, key)
        .setOrigin(0, 1)
        .setDepth(worldBottomY + 1);
    }
  }

  private buildSurroundForest() {
    for (const st of this.meta.surroundTrees) {
      const pm = this.manifest.props[st.spriteKey];
      if (!pm) continue;
      const ref = resolveStaticSprite(this.scene, pm.url);
      if (!ref) continue;
      this.scene.add
        .image(st.x, st.y, ref.key, ref.frame)
        .setOrigin(0.5, 1)
        .setDepth(st.y - 500);
    }
  }

  private get isMarketHub(): boolean {
    return this.scene.mapKey === "market_hub" || this.meta.mapKey === "market_hub";
  }

  private buildBuildingsAndDoors() {
    const worldMap = getWorldMap(
      this.isMarketHub ? "market_hub" : "town_hub",
      this.state.runtime,
    );
    const portals = resolveWorldPortals(this.state.runtime);
    const markerRef = worldConfig.portal_marker
      ? resolveStaticSprite(this.scene, "portal-marker")
      : null;
    for (const b of this.meta.buildings) {
      const hm = this.manifest.houses[b.houseKey];
      if (!hm) continue;
      const houseRef = resolveStaticSprite(this.scene, hm.url);
      if (!houseRef) continue;
      const img = this.scene.add
        .image(b.spriteX, b.spriteY, houseRef.key, houseRef.frame)
        .setOrigin(0.5, 1)
        .setDepth(b.spriteY);
      const linkedSprites: Phaser.GameObjects.Image[] = [img];

      if (b.crestKey) {
        const cm = this.manifest.props[b.crestKey];
        if (cm) {
          const crestRef = resolveStaticSprite(this.scene, cm.url);
          if (crestRef) {
            const crest = this.scene.add
              .image(
                b.spriteX,
                b.spriteY + (b.crestOffY ?? -30),
                crestRef.key,
                crestRef.frame,
              )
              .setOrigin(0.5, 1)
              .setDepth(b.spriteY + 0.08);
            linkedSprites.push(crest);
          }
        }
      }

      const cfgBuilding = worldMap.buildings.find((item) => item.id === b.id);
      const buildingPortal = cfgBuilding?.portal_id
        ? portals.find((p) => p.id === cfgBuilding.portal_id)
        : undefined;

      const doorRef = b.door ? resolveSheetSprite(this.scene, b.door.doorKey) : null;
      if (b.door && doorRef) {
        const doorSprite = this.scene.add
          .sprite(b.door.x, b.door.y, doorRef.key, doorRef.frameOf(0))
          .setOrigin(0, 0)
          .setDepth(b.spriteY + 0.05);
        const doorGlow = this.scene.add
          .image(b.door.x + 8, b.door.y + 12, "town_glow_amber")
          .setDisplaySize(28, 22)
          .setAlpha(0)
          .setDepth(b.spriteY + 0.04);
        linkedSprites.push(doorSprite);
        this.doors.push({
          buildingId: b.id,
          core: b.core,
          portal: buildingPortal,
          sprite: doorSprite,
          frameOf: doorRef.frameOf,
          glow: doorGlow,
          doorX: b.door.x + 8,
          doorY: b.door.y + 16,
          frame: 0,
          open: false,
          timer: 0,
        });
      }

      for (const win of b.windows) {
        const pane = this.scene.add
          .rectangle(win.x, win.y, win.w, win.h, 0xffd26e, 0)
          .setOrigin(0, 0)
          .setDepth(5035);
        const inner = this.scene.add
          .rectangle(
            win.x + 1,
            win.y + 1,
            Math.max(1, win.w - 2),
            Math.max(1, win.h - 2),
            0xfff2c2,
            0,
          )
          .setOrigin(0, 0)
          .setDepth(5036);
        const spill = this.scene.add
          .image(win.x + win.w / 2, win.y + win.h / 2 + 2, "town_glow_amber")
          .setDisplaySize(44, 44)
          .setBlendMode(Phaser.BlendModes.SCREEN)
          .setAlpha(0)
          .setDepth(5045);
        this.windowGlows.push({
          pane,
          inner,
          spill,
          phase: (win.x * 0.13 + win.y * 0.09) % (Math.PI * 2),
        });
      }

      const roofOh = this.meta.overhangs.find((o) => o.buildingId === b.id);
      if (roofOh) {
        this.occluders.push({
          rect: roofOh,
          baseY: b.wallBox.y + 2,
          targets: linkedSprites,
          minAlpha: 0.72,
          alpha: 1,
        });
      }

      if (!b.core || b.id === "workshop") {
        this.chimneyTimers.push({
          x: b.spriteX + 18,
          y: b.spriteY - b.height + 5,
          nextAt: Math.random() * 1400,
        });
      }

      img.setInteractive({ useHandCursor: true });
      img.on(
        "pointerdown",
        fromWorldCanvas(this.scene.game.canvas, () => {
          if (this.state.paused) return;
          this.pendingMicro = null;
          this.scene.approach(b.id);
        }),
      );

      // Doorway portal chevron marker for core buildings
      if (b.core && worldConfig.portal_marker && markerRef) {
        const portal = buildingPortal;
        if (portal) {
          const chevron = this.scene.add
            .image(
              b.anchor.x * TILE + 8,
              b.anchor.y * TILE + 7,
              markerRef.key,
              markerRef.frame,
            )
            .setDisplaySize(worldConfig.portal_marker.width, worldConfig.portal_marker.height)
            .setTint(0xf2d180)
            .setAlpha(portalAvailable(portal, this.state.flags, this.state.runtime) ? 0.92 : 0.55)
            .setDepth(-8);
          chevron.setInteractive({
            useHandCursor: true,
            hitArea: new Phaser.Geom.Rectangle(
              -chevron.width / 2,
              -chevron.height / 2,
              chevron.width * 2,
              chevron.height * 2,
            ),
            hitAreaCallback: Phaser.Geom.Rectangle.Contains,
          });
          chevron.on(
            "pointerdown",
            fromWorldCanvas(this.scene.game.canvas, () => {
              if (this.state.paused) return;
              this.pendingMicro = null;
              this.scene.approach(portal.id);
            }),
          );
          if (!this.state.reducedMotion) {
            this.scene.tweens.add({
              targets: chevron,
              y: chevron.y - 2,
              duration: 900,
              yoyo: true,
              repeat: -1,
              ease: "Sine.easeInOut",
            });
          }
          this.scene.portalMarkers.push({ image: chevron, portal });
        }
      }
    }
  }

  private buildProps() {
    const tilesTex = this.scene.textures.get(SRW_TILESET_KEY);
    const cols = this.manifest.tileset.columns;

    for (const p of this.meta.props) {
      let img: Phaser.GameObjects.Image;
      if (p.spriteKey === "town_tiles" && typeof p.tileFrame === "number") {
        const fKey = `t_${p.tileFrame}`;
        if (!tilesTex.has(fKey)) {
          tilesTex.add(
            fKey,
            0,
            (p.tileFrame % cols) * TILE,
            Math.floor(p.tileFrame / cols) * TILE,
            TILE,
            TILE,
          );
        }
        img = this.scene.add
          .image(p.x, p.y, SRW_TILESET_KEY, fKey)
          .setOrigin(0.5, 1)
          .setDepth(p.depthY);
      } else {
        const pm = this.manifest.props[p.spriteKey];
        if (!pm) continue;
        const ref = resolveStaticSprite(this.scene, pm.url);
        if (!ref) continue;
        img = this.scene.add
          .image(p.x, p.y, ref.key, ref.frame)
          .setOrigin(0.5, 1)
          .setDepth(p.depthY);
        if (p.canopyFade) {
          const oh = this.meta.overhangs.find((o) => o.propId === p.id);
          if (oh) {
            this.occluders.push({
              rect: oh,
              baseY: p.y - 6,
              targets: [img],
              minAlpha: 0.62,
              alpha: 1,
            });
          }
        }
      }

      if (p.id === "teleport_shrine" || p.id === "market_shrine") {
        const y = p.y - 2;
        this.shrineGlow = this.scene.add.image(p.x, y, "town_glow_arcane")
          .setDisplaySize(38, 16).setDepth(p.depthY - .4);
        this.scene.add.ellipse(p.x, y, 20, 8, 0x356967, .42)
          .setStrokeStyle(1, 0x8be4f5).setDepth(p.depthY - .3);
        for (let i = 0; i < 6; i++) {
          const angle = i * Math.PI / 3;
          this.scene.add.rectangle(p.x + 8.5 * Math.cos(angle), y + 3.5 * Math.sin(angle), 2, 2, 0xafefdc)
            .setAngle(45).setDepth(p.depthY - .2);
        }
        img.setInteractive({ useHandCursor: true }).on("pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => this.scene.approach(p.id)));
      } else if (this.scene.objects.some((o) => o.id === p.id)) {
        img.setInteractive({ useHandCursor: true }).on("pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (this.state.paused) return;
            this.pendingMicro = null;
            this.scene.approach(p.id);
          }));
      } else if (p.interactive) {
        const target = this.meta.interactables.find(
          (it) => it.id === p.id && it.kind !== "chapter_portal" && it.kind !== "building",
        );
        if (target) {
          img.setInteractive({ useHandCursor: true });
          img.on(
            "pointerdown",
            fromWorldCanvas(this.scene.game.canvas, () => {
              if (this.state.paused) return;
              this.approachMicro({ kind: "static", item: target });
            }),
          );
        }
      }
    }
  }

  private buildCustomProps() {
    const customProps = (this.meta as MarketTownMeta).customProps ?? [];
    for (const cp of customProps) {
      const ref = resolveStaticSprite(this.scene, cp.texture);
      if (!ref) continue;
      const x = cp.tileX * TILE + 8;
      const y = (cp.tileY + 1) * TILE;
      const img = this.scene.add
        .image(x, y, ref.key, ref.frame)
        .setOrigin(0.5, 1)
        .setDepth(y);
      if (cp.interactionId) {
        const targetId = cp.interactionId;
        img.setInteractive({ useHandCursor: true });
        img.on(
          "pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (this.state.paused) return;
            this.pendingMicro = null;
            this.scene.approach(targetId);
          }),
        );
      }
    }
  }

  private buildAnimProps() {
    this.campfirePos = null;
    for (const a of this.meta.animProps) {
      const ref = resolveSheetSprite(this.scene, a.animKey);
      if (!ref) continue;
      const startFrameIdx = a.animKey === "campfire" ? 6 : 0;
      const startFrame = ref.frameOf(startFrameIdx);
      const sp = this.scene.add
        .sprite(a.x, a.y, ref.key, startFrame)
        .setOrigin(0.5, 1)
        .setDepth(a.depthY);
      if (a.kind === "water_fx") sp.setAlpha(0.62);
      const loopKey = `${a.animKey}_loop`;
      if (this.scene.anims.exists(loopKey)) {
        this.loopSprites.push({ sprite: sp, animKey: loopKey, idleFrame: startFrame });
        if (!this.state.reducedMotion) {
          sp.play(loopKey);
        }
      }
      if (a.kind === "campfire") {
        this.campfirePos = { x: a.x, y: a.y };
        const target = this.meta.interactables.find((it) => it.id === a.id);
        if (target) {
          sp.setInteractive({ useHandCursor: true });
          sp.on(
            "pointerdown",
            fromWorldCanvas(this.scene.game.canvas, () => {
              if (this.state.paused) return;
              this.approachMicro({ kind: "static", item: target });
            }),
          );
        }
      }
    }
  }

  private buildFarmersAndVillagers() {
    for (const f of this.meta.farmers) {
      const ref = resolveSheetSprite(this.scene, f.spriteKey);
      if (!ref) continue;
      const idleFrame = ref.frameOf(f.row * 3);
      const px = f.tileX * TILE + 8;
      const py = (f.tileY + 1) * TILE + 4;
      this.scene.add.ellipse(px, py - 6, 11, 4, 0x26382b, 0.22).setDepth(py - 6.1);
      const sp = this.scene.add
        .sprite(px, py, ref.key, idleFrame)
        .setOrigin(0.5, 1)
        .setDepth(py - 5);
      this.farmers.push(sp);
      const workKey = `${f.spriteKey}_work_${f.row}`;
      if (this.scene.anims.exists(workKey)) {
        this.loopSprites.push({ sprite: sp, animKey: workKey, idleFrame });
        if (!this.state.reducedMotion) {
          sp.play(workKey);
        }
      }
      const target = this.meta.interactables.find((it) => it.id === `farmer_${f.id}`);
      if (target) {
        sp.setInteractive({ useHandCursor: true });
        sp.on(
          "pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (this.state.paused) return;
            this.approachMicro({ kind: "static", item: target });
          }),
        );
      }
    }

    this.buildVillagers();
  }

  private buildVillagers() {
    const stage = this.state.runtime?.stageContext;
    for (const v of chapterResidents(this.meta.villagers, stage?.orderIndex || stage?.chapterId || 1)) {
      const ref = resolveSheetSprite(this.scene, v.spriteKey);
      if (!ref) continue;
      const start = v.waypoints[0]!;
      const px = start[0] * TILE + 8;
      const py = start[1] * TILE + 12;
      const shadow = this.scene.add.ellipse(px, py - 1, 10, 3.5, 0x26382b, 0.22).setDepth(py - 0.1);
      const sprite = this.scene.add
        .sprite(px, py, ref.key, ref.frameOf(1))
        .setOrigin(0.5, 1)
        .setDepth(py);
      const runtimeV: RuntimeVillager = {
        ...v,
        sprite,
        frameOf: ref.frameOf,
        shadow,
        x: px,
        y: py,
        wpIdx: 1 % v.waypoints.length,
        pauseMs: 800 + Math.random() * 1400,
        curRow: 0,
      };
      sprite.setInteractive({ useHandCursor: true });
      sprite.on(
        "pointerdown",
        fromWorldCanvas(this.scene.game.canvas, () => {
          if (this.state.paused) return;
          this.approachMicro({ kind: "villager", villager: runtimeV });
        }),
      );
      this.villagers.push(runtimeV);
    }
  }

  private stageLandmarks(px: number, py: number): WorldLabelAnchor[] {
    if (this.isMarketHub) {
      const labels: WorldLabelAnchor[] = [];
      for (const item of MARKET_LANDMARKS) {
        const target = this.scene.objects.find((o) => o.id === item.id);
        const tx =
          target?.x ??
          (item.id === "market_shrine" ? this.meta.stagePoints.shrine.tileX : undefined);
        const ty =
          target?.y ??
          (item.id === "market_shrine" ? this.meta.stagePoints.shrine.tileY : undefined);
        if (tx === undefined || ty === undefined) continue;
        const wx = tx * TILE + 8;
        const wy = ty * TILE + item.offsetY;
        labels.push({
          id: item.id,
          targetKey: item.id,
          text: item.text,
          accent: item.accent,
          kind: "portal",
          wx,
          wy,
          near: Math.hypot(px - wx, py - (ty * TILE + 12)) <= 44,
        });
      }
      return labels;
    }
    const { shrine, entry, exit } = this.meta.stagePoints;
    const stage = this.state.runtime?.stageContext;
    const landmark = (point: typeof entry, text: string, accent: string, offset: number): WorldLabelAnchor => ({
      id: point.id, targetKey: point.id, text, accent, kind: "portal",
      wx: point.tileX * TILE + 8, wy: point.tileY * TILE + offset,
      near: Math.hypot(px - (point.tileX * TILE + 8), py - (point.tileY * TILE + 12)) <= 44,
    });
    const labels = [landmark(shrine, "传送晶柱", "#7bd5c7", -18)];
    if (stage?.hasPrev) labels.push(landmark(entry, "返回上一章", "#e5ca87", -4));
    if (stage?.hasNext) {
      const exitGate = gateEdgeName(exit.edge, "东门");
      labels.push(landmark(exit, stage.exitUnlocked ? "前往下一章" : `${exitGate} · 未解锁`,
        stage.exitUnlocked ? "#e5ca87" : "#bfab96", -4));
    }
    return labels;
  }

  private buildStageArrows() {
    for (const arrow of this.stageArrows) arrow.destroy();
    this.stageArrows = [];
    if (this.isMarketHub) return;
    const { entry, exit } = this.meta.stagePoints;
    const stage = this.state.runtime?.stageContext;
    const angleMap: Record<string, number> = { east: 0, south: 90, west: 180, north: -90 };
    for (const point of [entry, exit]) {
      const isEntry = point === entry;
      if (isEntry ? !stage?.hasPrev : !stage?.hasNext) continue;
      const locked = !isEntry && !stage?.exitUnlocked;
      const edge = point.edge || (isEntry ? "south" : "east");
      const arrow = this.scene.add.triangle(point.tileX * TILE + 8, point.tileY * TILE + 9,
        0, 0, 10, 5, 0, 10, locked ? 0x827265 : 0xf0d28b)
        .setStrokeStyle(1, locked ? 0xd0bfb1 : 0x4e7f70).setAngle(angleMap[edge] ?? (isEntry ? 90 : 0)).setDepth(2);
      arrow.setInteractive({ useHandCursor: true }).on("pointerdown",
        fromWorldCanvas(this.scene.game.canvas, () => this.scene.approach(point.id)));
      this.stageArrows.push(arrow);
    }
  }

  refreshStage(residentsChanged: boolean) {
    this.buildStageArrows();
    if (residentsChanged) {
      this.pendingMicro = null;
      this.scene.clearSpeech();
      for (const villager of this.villagers) {
        villager.sprite.destroy();
        villager.shadow.destroy();
      }
      this.villagers = [];
      this.buildVillagers();
    }
  }

  private buildWildlife() {
    for (const w of this.meta.wildlife) {
      if (w.species === "bird") {
        const standRef = resolveSheetSprite(this.scene, "bird_standing");
        if (!standRef) continue;
        const shadow = this.scene.add.ellipse(w.x, w.y - 1, 9, 3, 0x26382b, 0.22).setDepth(w.y - 0.1);
        const colorIdx = w.colorIdx ?? 0;
        const facingLeft = Boolean(w.facingLeft);
        const initFrame = birdStandingFrame(colorIdx, facingLeft);
        const sprite = this.scene.add
          .sprite(w.x, w.y, standRef.key, standRef.frameOf(initFrame))
          .setOrigin(0.5, 1)
          .setDepth(w.y);
        this.animals.push({
          ...w,
          sprite,
          frameOf: standRef.frameOf,
          shadow,
          state: "perched",
          colorIdx,
          facingLeft,
          peckTimer: 900 + Math.random() * 1500,
          hopMs: 0,
          flyT: 0,
          flyDur: 1300,
          startX: w.x,
          startY: w.y,
          endX: w.x,
          endY: w.y,
          cooldownMs: 0,
          zzzTimer: 0,
          awakeMs: 0,
          breathPhase: 0,
          homeX: w.homeX ?? w.x,
          homeY: w.homeY ?? w.y,
          targetX: w.x,
          targetY: w.y,
          timerMs: 0,
          curRow: 0,
          speed: 0,
        });
      } else if (w.species === "cat_sleep") {
        const sleepRef = resolveSheetSprite(this.scene, "cat_extra");
        if (!sleepRef) continue;
        const shadow = this.scene.add.ellipse(w.x, w.y - 1, 9, 3, 0x26382b, 0.22).setDepth(w.y - 0.1);
        const sprite = this.scene.add
          .sprite(w.x, w.y, sleepRef.key, sleepRef.frameOf(0))
          .setOrigin(0.5, 1)
          .setDepth(w.y);
        const animal: RuntimeAnimal = {
          ...w,
          sprite,
          frameOf: sleepRef.frameOf,
          shadow,
          state: "sleeping",
          colorIdx: 0,
          facingLeft: false,
          peckTimer: 0,
          hopMs: 0,
          flyT: 0,
          flyDur: 0,
          startX: w.x,
          startY: w.y,
          endX: w.x,
          endY: w.y,
          cooldownMs: 0,
          zzzTimer: 1800,
          awakeMs: 0,
          breathPhase: Math.random() * Math.PI * 2,
          homeX: w.x,
          homeY: w.y,
          targetX: w.x,
          targetY: w.y,
          timerMs: 0,
          curRow: 0,
          speed: 0,
        };
        sprite.setInteractive({ useHandCursor: true });
        sprite.on(
          "pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (this.state.paused) return;
            this.approachMicro({ kind: "animal", animal });
          }),
        );
        this.animals.push(animal);
      } else {
        const animalRef = resolveSheetSprite(this.scene, w.spriteKey);
        if (!animalRef) continue;
        const shadow = this.scene.add.ellipse(w.x, w.y - 1, 9, 3, 0x26382b, 0.22).setDepth(w.y - 0.1);
        const sprite = this.scene.add
          .sprite(w.x, w.y, animalRef.key, animalRef.frameOf(1))
          .setOrigin(0.5, 1)
          .setDepth(w.y);
        const animal: RuntimeAnimal = {
          ...w,
          sprite,
          frameOf: animalRef.frameOf,
          shadow,
          state: "idle",
          colorIdx: 0,
          facingLeft: false,
          peckTimer: 0,
          hopMs: 0,
          flyT: 0,
          flyDur: 0,
          startX: w.x,
          startY: w.y,
          endX: w.x,
          endY: w.y,
          cooldownMs: 0,
          zzzTimer: 0,
          awakeMs: 0,
          breathPhase: 0,
          homeX: w.x,
          homeY: w.y,
          targetX: w.x,
          targetY: w.y,
          timerMs: 900 + Math.random() * 1800,
          curRow: 0,
          speed: w.species === "bunny" ? 28 : w.species === "fox" ? 24 : 18,
        };
        sprite.setInteractive({ useHandCursor: true });
        sprite.on(
          "pointerdown",
          fromWorldCanvas(this.scene.game.canvas, () => {
            if (this.state.paused) return;
            this.approachMicro({ kind: "animal", animal });
          }),
        );
        this.animals.push(animal);
      }
    }
  }

  private buildPlayer() {
    const { x: px, y: py } = this.safeTilePixel(this.scene.tileX, this.scene.tileY, 12);
    const startRow = DIR_ROWS[this.scene.direction] ?? 3;
    const startFrame = startRow * 3 + 1;
    const playerTex = resolvePlayerTextureKey(this.scene, this.state.appearance);
    const playerRef = resolveSheetSprite(this.scene, playerTex);
    this.scene.playerShadow = this.scene.add
      .ellipse(px, py - 1, 11, 4, 0x26382b, 0.25)
      .setDepth(py - 0.1);
    this.scene.player = this.scene.add
      .sprite(
        px,
        py,
        playerRef?.key ?? playerTex,
        playerRef ? playerRef.frameOf(startFrame) : startFrame,
      )
      .setOrigin(0.5, 1)
      .setDepth(py);

    this.scene.playerVisuals = new PlayerVisualsController(this.scene, this.state, false);
    this.scene.playerVisuals.attach();

    this.pathGraphics = this.scene.add.graphics().setDepth(-12);
    this.focusRing = this.scene.add
      .ellipse(0, 0, 22, 9, 0x000000, 0)
      .setStrokeStyle(1.6, 0xf2d180, 0.92)
      .setVisible(false)
      .setDepth(-11);
    this.lastMapReportX = px;
    this.lastMapReportY = py;
  }

  private bakeShadowCutoutTexture(rx: number, ry: number, rw: number, rh: number): string | null {
    const shadowKey = `town_baked_shadow_${this.scene.bakedTownSerial}`;
    if (!this.scene.textures.exists(shadowKey)) {
      const scale = 0.5;
      const cw = Math.max(1, Math.ceil(rw * scale));
      const ch = Math.max(1, Math.ceil(rh * scale));
      const tex = this.scene.textures.createCanvas(shadowKey, cw, ch);
      if (!tex) return null;
      this.scene.bakedTownTextureKeys.push(shadowKey);
      const ctx = tex.getContext();
      ctx.fillStyle = NIGHT_SHADOW_CUTOUT_HEX;
      ctx.fillRect(0, 0, cw, ch);
      ctx.globalCompositeOperation = "destination-out";

      const allWindows = this.meta.buildings.flatMap((b) => b.windows);
      const cutouts = computeShadowCutouts(this.meta.lights, allWindows);

      for (const hole of cutouts.lights) {
        const cx = (hole.x - rx) * scale;
        const cy = (hole.y - ry) * scale;
        const r = Math.max(1, hole.radius * scale);
        const grad = ctx.createRadialGradient(cx, cy, 0.5, cx, cy, r);
        grad.addColorStop(0, `rgba(0, 0, 0, ${hole.peak})`);
        grad.addColorStop(0.45, `rgba(0, 0, 0, ${hole.peak * 0.56})`);
        grad.addColorStop(0.78, `rgba(0, 0, 0, ${hole.peak * 0.18})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }

      for (const hole of cutouts.windows) {
        const cx = (hole.x - rx) * scale;
        const cy = (hole.y - ry) * scale;
        const r = Math.max(1, hole.radius * scale);
        const grad = ctx.createRadialGradient(cx, cy, 0.5, cx, cy, r);
        grad.addColorStop(0, `rgba(0, 0, 0, ${hole.peak})`);
        grad.addColorStop(0.55, `rgba(0, 0, 0, ${hole.peak * 0.42})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }

      ctx.globalCompositeOperation = "source-over";
      tex.refresh();
    }
    return shadowKey;
  }

  private buildAtmosphereAndEffects() {
    const rb = this.meta.renderBounds;
    const rx = rb.x * TILE;
    const ry = rb.y * TILE;
    const rw = rb.width * TILE;
    const rh = rb.height * TILE;

    this.veilRect = this.scene.add
      .rectangle(rx, ry, rw, rh, NIGHT_BASE_VEIL_HEX, 0)
      .setOrigin(0, 0)
      .setDepth(5000);
    const shadowKey = this.bakeShadowCutoutTexture(rx, ry, rw, rh);
    if (shadowKey) {
      this.shadowCutoutImage = this.scene.add
        .image(rx, ry, shadowKey)
        .setOrigin(0, 0)
        .setDisplaySize(rw, rh)
        .setAlpha(0)
        .setVisible(false)
        .setDepth(5002);
    }
    this.skyTintRect = this.scene.add
      .rectangle(rx, ry, rw, rh, 0xe89852, 0)
      .setOrigin(0, 0)
      .setDepth(5004);
    this.rainVeilRect = this.scene.add
      .rectangle(rx, ry, rw, rh, 0x385063, 0)
      .setOrigin(0, 0)
      .setDepth(5010);
    this.scene.shade = this.veilRect;

    const doubleLampProps = collectDoubleLampProps(this.meta.props);

    for (const l of this.meta.lights) {
      const spec = resolveLightRenderSpec(l, isDoubleHeadedLamp(l, doubleLampProps));
      const poolTex =
        spec.pool.kind === "arcane"
          ? "town_glow_arcane"
          : spec.pool.kind === "fire"
            ? "town_glow_fire"
            : "town_glow_amber";
      const pool = this.scene.add
        .image(spec.pool.x, spec.pool.y, poolTex)
        .setDisplaySize(spec.pool.radius * 2, spec.pool.radius * 2)
        .setBlendMode(Phaser.BlendModes.SCREEN)
        .setAlpha(0)
        .setDepth(5050);

      const emitters: RuntimeLampEmitter[] = spec.emitters.map((em) => ({
        image: this.scene.add
          .image(em.x, em.y, em.role === "core" ? "town_glow_core" : "town_glow_bulb_halo")
          .setDisplaySize(em.rx * 2, em.ry * 2)
          .setBlendMode(em.blend === "lighter" ? Phaser.BlendModes.ADD : Phaser.BlendModes.SCREEN)
          .setTint(em.tintHex)
          .setAlpha(0)
          .setDepth(em.depth),
        alphaScale: em.alphaScale,
      }));

      this.lampGlows.push({
        ...l,
        pool,
        poolAlphaScale: spec.pool.alphaScale,
        emitters,
        phase: (l.x * 0.11 + l.y * 0.07) % (Math.PI * 2),
      });
    }

    const petalMode = this.meta.petalMode || "sakura";
    if (petalMode === "sakura") {
      if (this.meta.fixed === false) {
        const sakuraTrees = this.meta.props.filter(
          (p) => p.spriteKey === "tree_15" || p.spriteKey === "tree_12",
        );
        if (sakuraTrees.length > 0) {
          const petalCount = Math.min(24, sakuraTrees.length * 3);
          for (let i = 0; i < petalCount; i += 1) {
            const anchor = sakuraTrees[i % sakuraTrees.length]!;
            const petal = this.scene.add
              .rectangle(anchor.x, anchor.y - 20, 2.5, 2, i % 2 === 0 ? 0xf1a9c0 : 0xfbd3df, 0.85)
              .setDepth(4500);
            this.ambientParticles.push({
              kind: "petal",
              obj: petal,
              originX: anchor.x + (Math.random() - 0.5) * 40,
              originY: anchor.y - 26 + (Math.random() - 0.5) * 20,
              phase: Math.random() * Math.PI * 2,
              speed: 0.36 + Math.random() * 0.42,
              driftX: 15 + Math.random() * 16,
              fallH: 26 + Math.random() * 22,
            });
          }
        }
      } else {
        const sakuraSpots: [number, number][] = [
          [23 * TILE, 39 * TILE],
          [33 * TILE, 39 * TILE],
          [21 * TILE, 19 * TILE],
          [8 * TILE, 21 * TILE],
          [40 * TILE, 29 * TILE],
          [35 * TILE, 28 * TILE],
        ];
        for (let i = 0; i < 18; i += 1) {
          const anchor = sakuraSpots[i % sakuraSpots.length]!;
          const petal = this.scene.add
            .rectangle(anchor[0], anchor[1], 2.5, 2, i % 2 === 0 ? 0xf1a9c0 : 0xfbd3df, 0.85)
            .setDepth(4500);
          this.ambientParticles.push({
            kind: "petal",
            obj: petal,
            originX: anchor[0] + (Math.random() - 0.5) * 44,
            originY: anchor[1] - 24 + (Math.random() - 0.5) * 28,
            phase: Math.random() * Math.PI * 2,
            speed: 0.38 + Math.random() * 0.42,
            driftX: 16 + Math.random() * 18,
            fallH: 26 + Math.random() * 24,
          });
        }
      }
    } else if (petalMode === "water_breeze" || petalMode === "meadow" || petalMode === "pine") {
      const hostTrees = this.meta.props.filter((p) => String(p.spriteKey).startsWith("tree_"));
      if (hostTrees.length > 0) {
        const count = Math.min(18, Math.max(10, Math.floor(hostTrees.length / 4)));
        const colA = petalMode === "water_breeze" ? 0xdcf4ec : petalMode === "meadow" ? 0xf7e39c : 0xc5e3db;
        const colB = petalMode === "water_breeze" ? 0xf2fbf8 : petalMode === "meadow" ? 0xfff4c8 : 0x9bc4b9;
        for (let i = 0; i < count; i += 1) {
          const anchor = hostTrees[(i * 3) % hostTrees.length]!;
          const leaf = this.scene.add
            .rectangle(anchor.x, anchor.y - 18, 2.2, 1.8, i % 2 === 0 ? colA : colB, 0.72)
            .setDepth(4500);
          this.ambientParticles.push({
            kind: "petal",
            obj: leaf,
            originX: anchor.x + (Math.random() - 0.5) * 38,
            originY: anchor.y - 24 + (Math.random() - 0.5) * 18,
            phase: Math.random() * Math.PI * 2,
            speed: 0.28 + Math.random() * 0.34,
            driftX: 18 + Math.random() * 14,
            fallH: 20 + Math.random() * 18,
          });
        }
      }
    }

    const isStarlit = this.meta.theme === "starlit_woods";
    const moteCount = Math.min(42, Math.max(24, Math.round((this.meta.width * this.meta.height) / 80)));
    for (let i = 0; i < moteCount; i += 1) {
      const fx = ((i * 157 + 64) % Math.max(64, this.worldW - 64)) + 32;
      const fy = ((i * 109 + 48) % Math.max(64, this.worldH - 64)) + 32;
      const halo = this.scene.add
        .image(fx, fy, "town_glow_core")
        .setDisplaySize(7, 7)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTint(isStarlit ? 0x9ef0ff : 0xf5df82)
        .setAlpha(0)
        .setDepth(5080);
      const dot = this.scene.add
        .rectangle(fx, fy, 1.8, 1.8, isStarlit ? 0xc8f6ff : 0xf7e698, 0)
        .setDepth(5082);
      this.ambientParticles.push({
        kind: "firefly",
        obj: halo,
        dot,
        baseX: fx,
        baseY: fy,
        phase: i * 0.73,
        drift: 6 + (i % 6) * 1.4,
      });
    }

    this.waterGlintGraphics = this.scene.add.graphics().setDepth(-25);
    this.weatherGraphics = this.scene.add.graphics().setDepth(5200);
    this.scene.weather = this.weatherGraphics;
  }

  applyAtmosphere(atmosphere: VillageLighting, raining: boolean) {
    this.shadows?.apply(atmosphere, raining);
    this.reflections?.apply(atmosphere, raining);
    this.sunbeams?.apply(atmosphere, raining, this.lowPower);
    this.veilRect?.setFillStyle(atmosphere.veilColor, atmosphere.veilAlpha);
    this.shadowCutoutImage
      ?.setAlpha(atmosphere.shadowCutoutAlpha)
      .setVisible(atmosphere.shadowCutoutAlpha > 0.001);
    this.skyTintRect?.setFillStyle(atmosphere.skyTintColor, atmosphere.skyTintAlpha);
    this.rainVeilRect?.setFillStyle(atmosphere.rainVeilColor, atmosphere.rainVeilAlpha);
    this.scene.cameras.main.setBackgroundColor(atmosphere.bgHex);
    if (!raining) this.weatherGraphics?.clear();
  }

  setReducedMotion(value: boolean) {
    this.lastRain = this.lastGlint = -Infinity;
    for (const entry of this.loopSprites) {
      if (!entry.sprite.scene) continue;
      if (value) {
        entry.sprite.anims.stop();
        entry.sprite.setFrame(entry.idleFrame);
      } else {
        entry.sprite.play(entry.animKey, true);
      }
    }
  }

  setDebugConfig(config: TownDebugConfig) {
    this.debugStaticDirty = true;
    this.lastDebugPlayerX = Number.NaN;
    this.lastDebugPlayerY = Number.NaN;
    this.lastDebugSig = "";
    if (!config.enabled) {
      this.debugStaticGraphics?.clear();
      this.debugDynamicGraphics?.clear();
      this.callbacks.debugState?.(null);
    }
  }

  syncPlayer(tileX: number, tileY: number, direction: string) {
    this.clearPath();
    this.scene.tileX = tileX;
    this.scene.tileY = tileY;
    this.scene.direction = direction.toUpperCase();
    const { x: px, y: py } = this.safeTilePixel(tileX, tileY, 12);
    const row = DIR_ROWS[this.scene.direction] ?? 3;
    this.scene.player.setPosition(px, py).setDepth(py);
    this.scene.player.anims.stop();
    this.setPlayerFrame(row * 3 + 1);
    this.scene.playerShadow?.setPosition(px, py - 1).setDepth(py - 0.1);
    this.scene.playerVisuals?.resetTrail();
    this.scene.cameras.main.centerOn(px, py - 10);
    this.lastMapReportX = px;
    this.lastMapReportY = py;
    this.updateDistrict();
    this.callbacks.mapPosition?.(this.scene.mapPosition());
  }

  clearPath() {
    this.pathVersion += 1;
    this.subPath = [];
    this.pendingMicro = null;
    this.drawPathTrail();
  }

  setTilePath(tiles: { x: number; y: number }[], keepPendingMicro = false) {
    this.pathVersion += 1;
    if (!keepPendingMicro) this.pendingMicro = null;
    this.subPath = tiles.map((t) => {
      const pos = this.safeTilePixel(t.x, t.y, 11);
      return {
        x: pos.x,
        y: pos.y,
        tx: t.x,
        ty: t.y,
      };
    });
    this.drawPathTrail();
  }

  walkToTile(tx: number, ty: number, showRipple = false): boolean {
    if (this.state.paused || this.scene.transitioning) return false;
    const W = this.meta.width;
    const H = this.meta.height;
    const snapped = nearestWalkableTile(tx, ty, W, H, this.reachableNavGrid, 4);
    if (!snapped) {
      if (showRipple) this.spawnClickRipple(tx * TILE + 8, ty * TILE + 8, true);
      return false;
    }
    const start = {
      x: Math.max(0, Math.min(W - 1, Math.floor(this.scene.player.x / TILE))),
      y: Math.max(0, Math.min(H - 1, Math.floor((this.scene.player.y - 3) / TILE))),
    };
    const startSafe = nearestWalkableTile(start.x, start.y, W, H, this.reachableNavGrid, 2) ?? start;
    const rawPath = findRoadWeightedPath(startSafe, snapped, W, H, this.reachableNavGrid);
    if (!rawPath.length && (startSafe.x !== snapped.x || startSafe.y !== snapped.y)) {
      if (showRipple) this.spawnClickRipple(tx * TILE + 8, ty * TILE + 8, true);
      return false;
    }
    this.setTilePath(rawPath, Boolean(this.pendingMicro));
    if (showRipple) this.spawnClickRipple(snapped.x * TILE + 8, snapped.y * TILE + 10, false);
    return true;
  }

  private approachMicro(action: MicroAction) {
    if (this.state.paused || this.scene.transitioning) return;
    this.scene.pendingTarget = null;
    this.scene.travelTarget = null;
    const targetPoint = this.microActionPoint(action);
    const dist = Math.hypot(
      this.scene.player.x - targetPoint.x,
      this.scene.player.y - 4 - targetPoint.y,
    );
    if (dist <= targetPoint.radius + 4) {
      this.clearPath();
      this.executeMicro(action);
      return;
    }
    this.pendingMicro = action;
    const tx = Math.floor(targetPoint.x / TILE);
    const ty = Math.floor(targetPoint.y / TILE);
    if (!this.walkToTile(tx, ty, true)) {
      this.pendingMicro = null;
      return;
    }
    if (!this.subPath.length) {
      this.onPathArrived();
    }
  }

  private microActionPoint(action: MicroAction): { x: number; y: number; radius: number } {
    if (action.kind === "static") {
      return { x: action.item.x, y: action.item.y, radius: action.item.radius };
    }
    if (action.kind === "animal") {
      return { x: action.animal.sprite.x, y: action.animal.sprite.y - 4, radius: 28 };
    }
    return { x: action.villager.x, y: action.villager.y - 4, radius: 26 };
  }

  private normalizeActionLabel(raw: string): string {
    return raw.replace(/\s*\(E\)\s*$/i, "").trim();
  }

  describeCottage(buildingId: string): string | null {
    const b = this.meta.buildings.find((item) => item.id === buildingId);
    if (!b || b.core) return null;
    const purpose = b.purpose
      .replace(/(?:室内)?暂未开放[。；，]?/g, "")
      .trim()
      .replace(/[，；、]+$/, "");
    const parts: string[] = [];
    if (purpose) parts.push(purpose.endsWith("。") ? purpose : `${purpose}。`);
    if (b.yardSummary) parts.push(b.yardSummary);
    if (b.mentor && b.quote) {
      parts.push(`${b.mentor}：“${b.quote}”`);
    } else if (!parts.length) {
      parts.push("邻里小院收拾得温馨整洁，屋顶正升起袅袅炊烟。");
    }
    return parts.join(" ");
  }

  findNearestMicroTarget(): TownOutdoorHintTarget | null {
    const action = this.findNearestMicroAction();
    if (!action) return null;
    if (action.kind === "static") {
      return {
        id: action.item.id,
        actionLabel: this.normalizeActionLabel(action.item.actionLabel),
        x: action.item.x,
        y: action.item.y,
      };
    }
    if (action.kind === "animal") {
      return {
        id: `animal_${action.animal.id}`,
        actionLabel:
          action.animal.species === "fox"
            ? `向${action.animal.name}打招呼`
            : `轻抚${action.animal.name}`,
        x: action.animal.sprite.x,
        y: action.animal.sprite.y - 4,
      };
    }
    return {
      id: `villager_${action.villager.id}`,
      actionLabel: `向${action.villager.name}打招呼`,
      x: action.villager.x,
      y: action.villager.y - 4,
    };
  }

  private findNearestMicroAction(): MicroAction | null {
    if (!this.scene.player) return null;
    const px = this.scene.player.x;
    const py = this.scene.player.y - 4;
    let best: MicroAction | null = null;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const item of this.meta.interactables) {
      if (item.kind === "chapter_portal") continue;
      if (this.scene.objects.some((o) => o.id === item.id)) continue;
      if (item.kind === "building") {
        const b = this.meta.buildings.find((entry) => entry.id === item.buildingId);
        if (!b || b.core) continue;
      }
      const d = Math.hypot(px - item.x, py - item.y);
      if (d <= item.radius && d < bestDist) {
        bestDist = d;
        best = { kind: "static", item };
      }
    }

    for (const animal of this.animals) {
      if (animal.species === "bird") continue;
      const d = Math.hypot(px - animal.sprite.x, py - (animal.sprite.y - 4));
      if (d <= 26 && d < bestDist) {
        bestDist = d;
        best = { kind: "animal", animal };
      }
    }

    for (const villager of this.villagers) {
      const d = Math.hypot(px - villager.x, py - (villager.y - 4));
      if (d <= 24 && d < bestDist) {
        bestDist = d;
        best = { kind: "villager", villager };
      }
    }

    return best;
  }

  triggerNearbyMicro(): boolean {
    const action = this.findNearestMicroAction();
    if (!action) return false;
    this.executeMicro(action);
    return true;
  }

  private interactableSpeechAnchor(
    item: TownInteractableMeta,
    fallbackOffset: number,
  ): { wx: number; wy: number } {
    const exact = this.meta.props.find((p) => p.id === item.id);
    if (exact) {
      return { wx: exact.x, wy: exact.y - exact.height - 6 };
    }
    const nearby = this.meta.props.find(
      (p) => Math.hypot(p.x - item.x, p.y - item.y) <= 20,
    );
    if (nearby) {
      return { wx: nearby.x, wy: nearby.y - nearby.height - 6 };
    }
    return { wx: item.x, wy: item.y - fallbackOffset };
  }

  private stripSpeakerQuotes(line: string, speaker: string): string {
    let text = line.trim();
    const prefixes = [`${speaker}：`, `${speaker}:`];
    for (const prefix of prefixes) {
      if (text.startsWith(prefix)) {
        text = text.slice(prefix.length).trim();
        break;
      }
    }
    if (text.startsWith("“") && text.endsWith("”") && text.indexOf("”") === text.length - 1) {
      text = text.slice(1, -1).trim();
    }
    return text;
  }

  private executeMicro(action: MicroAction) {
    const sfx = this.state.sfx;
    if (action.kind === "animal") {
      this.petAnimal(action.animal);
      return;
    }
    if (action.kind === "villager") {
      const v = action.villager;
      v.pauseMs = 2600;
      v.sprite.anims.stop();
      const row = this.dirRowToward(v.x, v.y, this.scene.player.x, this.scene.player.y);
      v.curRow = row;
      v.sprite.setFrame(v.frameOf(row * 3 + 1));
      sfx.playUi();
      const line = pickVillagerLine(
        v.id,
        v.lines,
        this.scene.atmosphere.phase,
        this.scene.raining,
      );
      this.scene.showSpeech({
        speaker: v.name,
        text: line,
        kind: "villager",
        wx: v.x,
        wy: v.y - 24,
        follow: () => ({ wx: v.x, wy: v.y - 24 }),
      });
      return;
    }

    const item = action.item;
    const phase = this.scene.atmosphere.phase;
    const raining = this.scene.raining;
    if (item.kind === "well") {
      sfx.playSplash();
      this.spawnWaterSplash(item.x, item.y - 6);
      const anchor = this.interactableSpeechAnchor(item, 32);
      this.scene.showSpeech({
        speaker: item.label,
        text: pickWishLine(),
        kind: "prop",
        ...anchor,
      });
    } else if (item.kind === "campfire") {
      sfx.playCampfire();
      this.spawnCampfireSparks(item.x, item.y - 6, 12);
      this.spawnSparkleDot(this.scene.player.x, this.scene.player.y - 20, 0xffb85c);
      this.scene.showSpeech({
        speaker: item.label,
        text: pickInteractableLine(item, phase, raining),
        kind: "prop",
        wx: item.x,
        wy: item.y - 22,
      });
    } else if (item.kind === "rest") {
      sfx.playUi();
      this.scene.direction = "DOWN";
      this.scene.player.anims.stop();
      this.setPlayerFrame(DIR_ROWS.DOWN! * 3 + 1);
      this.spawnSparkleDot(this.scene.player.x, this.scene.player.y - 20, 0xf2d180);
      const anchor = this.interactableSpeechAnchor(item, 20);
      this.scene.showSpeech({
        speaker: item.label,
        text: pickInteractableLine(item, phase, raining),
        kind: "prop",
        ...anchor,
      });
    } else if (item.kind === "building") {
      sfx.playUi();
      const b = this.meta.buildings.find((entry) => entry.id === item.buildingId);
      const lore = item.buildingId ? this.describeCottage(item.buildingId) : null;
      this.scene.showSpeech({
        speaker: b?.label ?? item.label,
        text: lore ?? "室内暂未开放。",
        kind: "building",
        wx: b ? b.spriteX : item.x,
        wy: b ? b.spriteY - b.height - 18 : item.y - 24,
      });
    } else if (item.kind === "villager") {
      sfx.playUi();
      const farmer = this.meta.farmers.find((f) => `farmer_${f.id}` === item.id);
      const speaker =
        farmer?.name ?? (item.label.replace(/^[\u4e00-\u9fff]+农人\s*·\s*/, "").trim() || item.label);
      const rawLine = pickInteractableLine(item, phase, raining);
      this.scene.showSpeech({
        speaker,
        text: this.stripSpeakerQuotes(rawLine, speaker),
        kind: "villager",
        wx: farmer ? farmer.tileX * TILE + 8 : item.x,
        wy: farmer ? (farmer.tileY + 1) * TILE - 22 : item.y - 22,
      });
    } else {
      sfx.playUi();
      const anchor = this.interactableSpeechAnchor(item, 24);
      this.scene.showSpeech({
        speaker: item.label,
        text: pickInteractableLine(item, phase, raining),
        kind: "prop",
        ...anchor,
      });
    }
  }

  private petAnimal(a: RuntimeAnimal) {
    this.state.sfx.playPet();
    this.spawnPixelHeart(a.sprite.x, a.sprite.y - 17);
    if (a.species === "cat_sleep") {
      // Strictly wake into matching ginger cat1 (never cross-color cat_extra frame 1)
      a.awakeMs = 1900;
      const row = this.dirRowToward(a.sprite.x, a.sprite.y, this.scene.player.x, this.scene.player.y);
      const wakeRef = resolveSheetSprite(this.scene, a.spriteKey);
      if (wakeRef) {
        a.sprite.setTexture(wakeRef.key, wakeRef.frameOf(row * 3 + 1));
      }
      if (!this.state.reducedMotion) {
        this.scene.tweens.add({
          targets: a.sprite,
          scaleY: 1.12,
          scaleX: 0.94,
          duration: 140,
          yoyo: true,
          ease: "Sine.easeOut",
        });
      }
    } else {
      a.state = "idle";
      a.timerMs = 2000;
      a.sprite.anims.stop();
      const row = this.dirRowToward(a.sprite.x, a.sprite.y, this.scene.player.x, this.scene.player.y);
      a.sprite.setFrame(a.frameOf(row * 3 + 1));
    }
    this.scene.showSpeech({
      speaker: a.name,
      text: pickAnimalLine(a, this.scene.atmosphere.phase, this.scene.raining),
      kind: "animal",
      wx: a.sprite.x,
      wy: a.sprite.y - 20,
      follow: () => ({ wx: a.sprite.x, wy: a.sprite.y - 20 }),
    });
  }

  private hitsCollider(px: number, py: number): boolean {
    return hitsColliderGrid(px, py, this.colliderGrid);
  }

  private hitsPlayerCollider(px: number, py: number): boolean {
    return hitsTownPlayerCollider(
      px,
      py,
      this.colliderGrid,
      this.meta.width,
      this.meta.height,
      this.reachableTiles,
    );
  }

  private safeTilePixel(tileX: number, tileY: number, preferredOffsetY: number): { x: number; y: number } {
    return resolveSafeTilePixel(tileX, tileY, preferredOffsetY, (x, y) => this.hitsPlayerCollider(x, y));
  }

  private movePlayerSmooth(dx: number, dy: number): boolean {
    const step = stepSmoothPosition(
      this.scene.player.x,
      this.scene.player.y,
      dx,
      dy,
      this.meta.width,
      this.meta.height,
      (x, y) => this.hitsPlayerCollider(x, y),
    );
    this.scene.player.setPosition(step.nx, step.ny);
    this.scene.tileX = step.tileX;
    this.scene.tileY = step.tileY;
    return step.moved;
  }

  update(time: number, delta: number) {
    const dt = Math.min(0.05, delta / 1000);

    this.shrineGlow?.setAlpha(this.state.reducedMotion ? .72 : .72 + Math.sin(time / 840) * .15);
    if (!this.state.reducedMotion && this.groundImage) {
      this.groundAnimTimer += delta;
      if (this.groundAnimTimer >= 310) {
        this.groundAnimTimer = 0;
        this.groundFrameIdx = (this.groundFrameIdx + 1) % this.groundFrames.length;
        this.groundImage.setTexture(this.groundFrames[this.groundFrameIdx]!);
      }
    }

    this.updatePlayer(time, dt);
    this.updateOccluderFade(dt);
    this.updateDoors(delta);
    this.updateVillagers(dt, delta);
    this.updateWildlife(dt, delta, time);
    this.updateGroundEffects(time, delta);
    this.updateAtmosphereFx(time, delta);
    this.updateFocusRing(time);
    this.updateDistrict();

    if (this.state.debugConfig.enabled) {
      this.drawDebugOverlay();
      const snap = this.getDebugSnapshot();
      const sig = `${snap.tileX},${snap.tileY},${snap.district},${snap.phaseLabel},${snap.raining ? 1 : 0},${snap.zoom}`;
      if (sig !== this.lastDebugSig) {
        this.lastDebugSig = sig;
        this.callbacks.debugState?.(snap);
      }
    }
  }

  private updatePlayer(time: number, dt: number) {
    if (this.state.paused || this.scene.transitioning) {
      this.scene.player.anims.stop();
      return;
    }

    let vx = 0;
    let vy = 0;
    if (isMoveUpPressed(this.state)) vy -= 1;
    if (isMoveDownPressed(this.state)) vy += 1;
    if (isMoveLeftPressed(this.state)) vx -= 1;
    if (isMoveRightPressed(this.state)) vx += 1;

    const manualInput = vx !== 0 || vy !== 0;
    const paceModified = isPaceModified(this.state);
    const autoWalking = !manualInput && this.subPath.length > 0;
    const sprinting = autoWalking ? true : this.state.autoRun ? !paceModified : paceModified;
    const speed = sprinting ? 114 : 84;
    let moving = false;

    if (vx !== 0 || vy !== 0) {
      if (this.subPath.length || this.scene.pendingTarget || this.pendingMicro) {
        this.subPath = [];
        this.scene.path = [];
        this.scene.pendingTarget = null;
        this.scene.travelTarget = null;
        this.pendingMicro = null;
        this.drawPathTrail();
      }
      const len = Math.hypot(vx, vy);
      const dx = (vx / len) * speed * dt;
      const dy = (vy / len) * speed * dt;
      this.scene.direction =
        Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? "RIGHT" : "LEFT") : vy > 0 ? "DOWN" : "UP";
      const fromX = this.scene.tileX;
      const fromY = this.scene.tileY;
      moving = this.movePlayerSmooth(dx, dy);
      const { tileX, tileY } = this.scene;
      if (!this.isMarketHub && (tileX !== fromX || tileY !== fromY)) {
        const stage = this.state.runtime?.stageContext;
        const gates = this.meta.stagePoints;
        if (stage?.hasNext && crossedGate(gates.exit, FIXED_HUB_GATES.exit, fromX, fromY, tileX, tileY)) {
          void this.scene.interact("chapter_exit");
          return;
        }
        if (stage?.hasPrev && crossedGate(gates.entry, FIXED_HUB_GATES.entry, fromX, fromY, tileX, tileY)) {
          void this.scene.interact("chapter_entry");
          return;
        }
      }
    } else if (this.subPath.length > 0) {
      const next = this.subPath[0]!;
      const dx = next.x - this.scene.player.x;
      const dy = next.y - this.scene.player.y;
      const dist = Math.hypot(dx, dy);
      const step = speed * dt;
      if (dist <= step + 1.2) {
        if (!this.hitsPlayerCollider(next.x, next.y)) {
          this.scene.player.setPosition(next.x, next.y);
          const snapped = pixelToTownTile(next.x, next.y, this.meta.width, this.meta.height);
          this.scene.tileX = snapped.tileX;
          this.scene.tileY = snapped.tileY;
          this.subPath.shift();
          this.drawPathTrail();
          moving = true;
          if (!this.subPath.length) {
            this.onPathArrived();
          }
        } else {
          const moved = this.movePlayerSmooth(dx, dy);
          moving = moved;
          if (!moved) {
            this.subPath = [];
            this.scene.pendingTarget = null;
            this.pendingMicro = null;
          }
          this.drawPathTrail();
        }
      } else {
        this.scene.direction =
          Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "RIGHT" : "LEFT") : dy > 0 ? "DOWN" : "UP";
        const moved = this.movePlayerSmooth((dx / dist) * step, (dy / dist) * step);
        moving = moved;
        if (!moved) {
          this.subPath = [];
          this.scene.pendingTarget = null;
          this.pendingMicro = null;
          this.drawPathTrail();
        } else {
          this.drawPathTrail();
        }
      }
    }

    const row = DIR_ROWS[this.scene.direction] ?? 0;
    const walkPrefix = this.scene.playerVisuals?.walkAnimPrefix ?? "chara_0_walk_";
    if (moving) {
      this.scene.player.anims.timeScale = sprinting ? 1.25 : 1;
      this.scene.player.play(`${walkPrefix}${row}`, true);
      if (time > this.dustNext) {
        this.dustNext = time + (sprinting ? 140 : 210);
        this.spawnDustPuff(this.scene.player.x, this.scene.player.y - 1);
      }
      if (
        Math.hypot(
          this.scene.player.x - this.lastMapReportX,
          this.scene.player.y - this.lastMapReportY,
        ) >= 4
      ) {
        this.lastMapReportX = this.scene.player.x;
        this.lastMapReportY = this.scene.player.y;
        this.callbacks.mapPosition?.(this.scene.mapPosition());
      }
    } else {
      this.scene.player.anims.timeScale = 1;
      this.scene.player.anims.stop();
      this.setPlayerFrame(row * 3 + 1);
    }

    setDepthIfChanged(this.scene.player, this.scene.player.y);
    const shadow = this.scene.playerShadow;
    if (shadow) {
      const sx = this.scene.player.x;
      const sy = this.scene.player.y - 1;
      if (shadow.x !== sx || shadow.y !== sy) {
        shadow.setPosition(sx, sy);
      }
      setDepthIfChanged(shadow, this.scene.player.y - 0.1);
    }
    this.scene.playerVisuals?.update(dt * 1000);
  }

  private onPathArrived() {
    this.callbacks.mapPosition?.(this.scene.mapPosition());
    if (this.scene.pendingTarget) {
      const target = this.scene.pendingTarget;
      this.scene.pendingTarget = null;
      void this.scene.interact(target);
      return;
    }
    if (this.pendingMicro) {
      const micro = this.pendingMicro;
      this.pendingMicro = null;
      this.executeMicro(micro);
    }
  }

  private updateOccluderFade(dt: number) {
    const px = this.scene.player.x - 6;
    const py = this.scene.player.y - 18;
    const pw = 12;
    const ph = 18;
    const lerpFactor = Math.min(1, dt * 10);

    for (const occ of this.occluders) {
      const r = occ.rect;
      const behind =
        this.scene.player.y < occ.baseY && rectIntersects(px, py, pw, ph, r.x, r.y, r.w, r.h);
      const targetAlpha = behind ? occ.minAlpha : 1.0;
      if (Math.abs(occ.alpha - targetAlpha) > 0.005) {
        occ.alpha += (targetAlpha - occ.alpha) * lerpFactor;
        for (const sp of occ.targets) {
          if (sp && sp.scene) sp.setAlpha(occ.alpha);
        }
      }
    }
  }

  private updateDoors(delta: number) {
    const lampGlow = this.scene.atmosphere.lampGlow;
    for (const d of this.doors) {
      const dist = Math.hypot(this.scene.player.x - d.doorX, this.scene.player.y - d.doorY);
      // Only unlocked enterable halls swing open when player approaches; locked halls & closed cottages stay shut.
      const unlocked = d.portal
        ? portalAvailable(d.portal, this.state.flags, this.state.runtime)
        : true;
      const shouldOpen = d.core && unlocked && dist <= 26;
      if (shouldOpen !== d.open) {
        d.open = shouldOpen;
        this.state.sfx.playDoor(shouldOpen);
      }
      const targetFrame = shouldOpen ? 3 : 0;
      if (d.frame !== targetFrame) {
        d.timer += delta;
        if (d.timer >= 65) {
          d.timer = 0;
          d.frame += d.frame < targetFrame ? 1 : -1;
          d.sprite.setFrame(d.frameOf(d.frame));
        }
      }
      const targetGlow = d.frame > 0 ? (d.frame / 3) * (0.28 + lampGlow * 0.45) : 0;
      d.glow.setAlpha(targetGlow);
    }
  }

  private updateVillagers(dt: number, delta: number) {
    for (const v of this.villagers) {
      const pDist = Math.hypot(this.scene.player.x - v.x, this.scene.player.y - v.y);
      if (pDist < 22) {
        v.sprite.anims.stop();
        const row = this.dirRowToward(v.x, v.y, this.scene.player.x, this.scene.player.y);
        v.sprite.setFrame(v.frameOf(row * 3 + 1));
        continue;
      }
      if (v.pauseMs > 0) {
        v.pauseMs -= delta;
        v.sprite.anims.stop();
        v.sprite.setFrame(v.frameOf(v.curRow * 3 + 1));
        continue;
      }
      const wp = v.waypoints[v.wpIdx]!;
      const tx = wp[0] * TILE + 8;
      const ty = wp[1] * TILE + 12;
      const dx = tx - v.x;
      const dy = ty - v.y;
      const dist = Math.hypot(dx, dy);
      const step = v.speed * dt;
      if (dist <= step + 0.8) {
        v.x = tx;
        v.y = ty;
        v.wpIdx = (v.wpIdx + 1) % v.waypoints.length;
        v.pauseMs = 1500 + Math.random() * 2000;
      } else {
        v.x += (dx / dist) * step;
        v.y += (dy / dist) * step;
        const row = this.dirRowToward(0, 0, dx, dy);
        v.curRow = row;
        if (!this.state.reducedMotion) v.sprite.play(`${v.spriteKey}_walk_${row}`, true);
      }
      v.sprite.setPosition(v.x, v.y);
      setDepthIfChanged(v.sprite, v.y);
      v.shadow.setPosition(v.x, v.y - 1);
      setDepthIfChanged(v.shadow, v.y - 0.1);
    }
  }

  private updateWildlife(dt: number, delta: number, time: number) {
    for (const a of this.animals) {
      if (a.species === "bird") {
        if (a.cooldownMs > 0) a.cooldownMs -= delta;
        if (a.state === "perched") {
          if (!this.state.reducedMotion) {
            if (a.hopMs > 0) {
              a.hopMs = Math.max(0, a.hopMs - delta);
              const lift = Math.sin((a.hopMs / 160) * Math.PI) * 2.0;
              a.sprite.setPosition(a.x, a.y - lift);
            } else {
              a.sprite.setPosition(a.x, a.y);
            }
            a.peckTimer -= delta;
            if (a.peckTimer <= 0) {
              a.peckTimer = 950 + Math.random() * 1450;
              if (Math.random() < 0.55) {
                a.facingLeft = !a.facingLeft;
                a.sprite.setFrame(a.frameOf(birdStandingFrame(a.colorIdx, a.facingLeft)));
              } else {
                a.hopMs = 160;
              }
            }
          }
          const pDist = Math.hypot(this.scene.player.x - a.x, this.scene.player.y - a.y);
          if (pDist < 36 && a.cooldownMs <= 0 && !this.state.reducedMotion) {
            a.state = "flying";
            a.hopMs = 0;
            a.flyT = 0;
            a.flyDur = 1150 + Math.random() * 450;
            a.startX = a.x;
            a.startY = a.y;
            const awayAng =
              Math.atan2(a.y - this.scene.player.y, a.x - this.scene.player.x) +
              (Math.random() - 0.5) * 1.1;
            const ex = Phaser.Math.Clamp(
              a.homeX + Math.cos(awayAng) * (36 + Math.random() * 32),
              40,
              this.worldW - 40,
            );
            const ey = Phaser.Math.Clamp(
              a.homeY + Math.sin(awayAng) * (28 + Math.random() * 24),
              40,
              this.worldH - 40,
            );
            const snapped = nearestWalkableTile(
              Math.floor(ex / TILE),
              Math.floor(ey / TILE),
              this.meta.width,
              this.meta.height,
              this.meta.navGrid,
              3,
            );
            a.endX = snapped ? snapped.x * TILE + 8 : a.homeX;
            a.endY = snapped ? snapped.y * TILE + 10 : a.homeY;
            const flyRow = this.dirRowToward(a.startX, a.startY, a.endX, a.endY);
            const flyRef = resolveSheetSprite(this.scene, a.spriteKey);
            if (flyRef) {
              a.sprite.setTexture(flyRef.key, flyRef.frameOf(flyRow * 3 + 1));
            }
            a.sprite.play(`${a.spriteKey}_move_${flyRow}`, true);
            this.state.sfx.playBirdFlap();
          }
        } else if (a.state === "flying") {
          a.flyT += delta / a.flyDur;
          if (a.flyT >= 1) {
            a.state = "perched";
            a.x = a.endX;
            a.y = a.endY;
            a.cooldownMs = 2600;
            a.facingLeft = a.endX < a.startX;
            a.sprite.anims.stop();
            const standRef = resolveSheetSprite(this.scene, "bird_standing");
            if (standRef) {
              a.frameOf = standRef.frameOf;
              a.sprite.setTexture(
                standRef.key,
                standRef.frameOf(birdStandingFrame(a.colorIdx, a.facingLeft)),
              );
            }
            a.sprite.setPosition(a.x, a.y);
            setDepthIfChanged(a.sprite, a.y);
            a.shadow
              .setPosition(a.x, a.y - 1)
              .setScale(1)
              .setAlpha(0.22);
            setDepthIfChanged(a.shadow, a.y - 0.1);
          } else {
            const t = a.flyT;
            const gx = Phaser.Math.Linear(a.startX, a.endX, t);
            const gy = Phaser.Math.Linear(a.startY, a.endY, t);
            const alt = Math.sin(t * Math.PI) * 30;
            a.x = gx;
            a.y = gy;
            a.sprite.setPosition(gx, gy - alt);
            setDepthIfChanged(a.sprite, gy + 40);
            a.shadow
              .setPosition(gx, gy - 1)
              .setScale(Math.max(0.45, 1 - alt / 46))
              .setAlpha(0.18);
            setDepthIfChanged(a.shadow, gy - 0.1);
          }
        }
      } else if (a.species === "cat_sleep") {
        if (a.awakeMs > 0) {
          a.awakeMs -= delta;
          if (a.awakeMs <= 0) {
            const sleepRef = resolveSheetSprite(this.scene, "cat_extra");
            if (sleepRef) {
              a.sprite.setTexture(sleepRef.key, sleepRef.frameOf(0));
            }
            a.sprite.setScale(1, 1);
          }
        } else if (!this.state.reducedMotion) {
          const breath = 1 + Math.sin(time * 0.0022 + a.breathPhase) * 0.03;
          a.sprite.setScale(1, breath);
          a.zzzTimer -= delta;
          if (a.zzzTimer <= 0) {
            a.zzzTimer = 3600 + Math.random() * 2000;
            this.spawnSleepPulse(a.sprite.x + 5, a.sprite.y - 12);
          }
        }
      } else if (a.state === "idle") {
        a.timerMs -= delta;
        const pDist = Math.hypot(
          this.scene.player.x - a.sprite.x,
          this.scene.player.y - a.sprite.y,
        );
        const spook = a.species === "bunny" && pDist < 24 && !this.state.reducedMotion;
        if ((a.timerMs <= 0 && !this.state.reducedMotion) || spook) {
          const ang = spook
            ? Math.atan2(a.sprite.y - this.scene.player.y, a.sprite.x - this.scene.player.x) +
              (Math.random() - 0.5) * 0.7
            : Math.random() * Math.PI * 2;
          const r = 14 + Math.random() * (a.roamRadius ?? 28);
          const tx = Phaser.Math.Clamp(a.homeX + Math.cos(ang) * r, 32, this.worldW - 32);
          const ty = Phaser.Math.Clamp(a.homeY + Math.sin(ang) * r, 32, this.worldH - 32);
          if (!this.hitsCollider(tx, ty)) {
            a.targetX = tx;
            a.targetY = ty;
            a.state = "move";
            const row = this.dirRowToward(a.sprite.x, a.sprite.y, tx, ty);
            a.curRow = row;
            a.sprite.play(`${a.spriteKey}_move_${row}`, true);
          } else {
            a.timerMs = 900;
          }
        } else if (a.species === "fox" && pDist < 54) {
          const row = this.dirRowToward(
            a.sprite.x,
            a.sprite.y,
            this.scene.player.x,
            this.scene.player.y,
          );
          a.sprite.setFrame(a.frameOf(row * 3 + 1));
        }
      } else {
        const dx = a.targetX - a.sprite.x;
        const dy = a.targetY - a.sprite.y;
        const dist = Math.hypot(dx, dy);
        const step = a.speed * dt;
        if (dist <= step + 0.8) {
          a.sprite.setPosition(a.targetX, a.targetY);
          a.state = "idle";
          a.timerMs = 1600 + Math.random() * 2600;
          a.sprite.anims.stop();
          a.sprite.setFrame(a.frameOf(a.curRow * 3 + 1));
        } else {
          const nx = a.sprite.x + (dx / dist) * step;
          const ny = a.sprite.y + (dy / dist) * step;
          if (!this.hitsCollider(nx, ny)) {
            a.sprite.setPosition(nx, ny);
          } else {
            a.state = "idle";
            a.timerMs = 1200;
            a.sprite.anims.stop();
            a.sprite.setFrame(a.frameOf(a.curRow * 3 + 1));
          }
        }
        setDepthIfChanged(a.sprite, a.sprite.y);
        a.shadow.setPosition(a.sprite.x, a.sprite.y - 1);
        setDepthIfChanged(a.shadow, a.sprite.y - 0.1);
      }
    }
  }

  private updateGroundEffects(time: number, delta: number) {
    const limited = this.budget.sample(delta);
    if (this.lowPower !== limited) {
      this.lowPower = limited;
      this.sunbeams?.apply(this.scene.atmosphere, this.scene.raining, limited);
    }
    const actors = this.actors;
    actors.length = 0;
    actors.push(this.scene.player, ...this.farmers);
    const companion = this.scene.playerVisuals?.companionSprite;
    if (companion) actors.push(companion);
    for (const resident of this.villagers) actors.push(resident.sprite);
    for (const animal of this.animals) actors.push(animal.sprite);
    this.shadows?.update(actors);
    this.reflections?.update(time, actors, this.state.reducedMotion, limited);
  }

  private updateAtmosphereFx(time: number, delta: number) {
    const atm = this.scene.atmosphere;

    for (const l of this.lampGlows) {
      const base = l.alwaysOn ? Math.max(0.36, atm.lampGlow) : atm.lampGlow;
      const flick = this.state.reducedMotion
        ? 1
        : 1 - l.flicker + l.flicker * (0.5 + 0.5 * Math.sin(time * 0.0048 + l.phase));
      const intensity = base * flick;
      l.pool.setAlpha(l.poolAlphaScale * intensity);
      for (const em of l.emitters) {
        em.image.setAlpha(em.alphaScale * intensity);
      }
    }

    for (const wg of this.windowGlows) {
      const wFlick = this.state.reducedMotion ? 1 : 0.94 + 0.06 * Math.sin(time * 0.003 + wg.phase);
      const wAlpha = atm.windowGlow * wFlick;
      wg.pane.setFillStyle(NIGHT_WINDOW_PANE_COLOR, wAlpha * 0.78);
      wg.inner.setFillStyle(NIGHT_WINDOW_INNER_COLOR, wAlpha * 0.86);
      wg.spill.setAlpha(wAlpha * 0.19);
    }

    const wg = this.waterGlintGraphics;
    if (this.state.reducedMotion) {
      if (this.lastGlint !== 0) wg.clear();
      this.lastGlint = 0;
    } else if (time - this.lastGlint >= (this.lowPower ? 280 : 120)) {
      this.lastGlint = time;
      wg.clear();
      const cells = this.meta.waterAnimCells;
      const glintColor =
        atm.phase === "night" ? 0x8fb8c9 : atm.phase === "dusk" ? 0xeac0a4 : 0xd0e8df;
      const glintAlpha = atm.phase === "night" ? 0.35 : 0.58;
      wg.fillStyle(glintColor, glintAlpha);
      for (let i = 0; i < cells.length; i += 3) {
        const c = cells[i]!;
        if (c.mask !== 255) continue;
        if ((Math.floor(time / 540) + i) % 7 < 2) {
          const dx = Math.floor(time / 280 + i) % 3;
          wg.fillRect(c.x * TILE + 3 + dx, c.y * TILE + 7 + (i % 4), 4, 1);
          wg.fillRect(c.x * TILE + 8 + dx, c.y * TILE + 6 + (i % 4), 2, 1);
        }
      }
    }

    if (!this.state.reducedMotion && this.campfirePos) {
      this.fireSparkTimer += delta;
      if (this.fireSparkTimer >= 380) {
        this.fireSparkTimer = 0;
        this.spawnCampfireSparks(this.campfirePos.x, this.campfirePos.y - 8, 1);
      }
    }

    if (!this.state.reducedMotion) {
      for (const ch of this.chimneyTimers) {
        ch.nextAt -= delta;
        if (ch.nextAt <= 0) {
          ch.nextAt = 1400 + Math.random() * 1300;
          const puff = this.scene.add.rectangle(ch.x, ch.y, 4, 3, 0xeae4d3, 0.44).setDepth(4300);
          this.scene.tweens.add({
            targets: puff,
            x: ch.x + 8 + Math.random() * 7,
            y: ch.y - 20 - Math.random() * 10,
            scaleX: 1.9,
            scaleY: 1.7,
            alpha: 0,
            duration: 2100,
            ease: "Sine.easeOut",
            onComplete: () => puff.destroy(),
          });
        }
      }
    }

    for (const p of this.ambientParticles) {
      if (p.kind === "petal") {
        if (this.state.reducedMotion) {
          p.obj.setAlpha(0);
          continue;
        }
        const t = (time * 0.00033 * p.speed + p.phase) % 1;
        const x = p.originX + Math.sin(t * Math.PI * 2 + p.phase) * p.driftX + t * 14;
        const y = p.originY + t * p.fallH;
        const fade = Math.sin(t * Math.PI);
        p.obj.setPosition(x, y).setAlpha(atm.petalAlpha * fade).setAngle(t * 180);
      } else {
        const firefly = atm.fireflyAlpha > 0.05;
        const targetAlpha = firefly ? atm.fireflyAlpha : atm.dustAlpha;
        if (targetAlpha <= 0.01) {
          p.obj.setAlpha(0);
          p.dot.setAlpha(0);
          continue;
        }
        if (this.state.reducedMotion) {
          p.obj.setPosition(p.baseX, p.baseY).setAlpha(targetAlpha * 0.55);
          p.dot.setPosition(p.baseX, p.baseY).setAlpha(targetAlpha * 0.75);
        } else {
          const isStarlit = this.meta.theme === "starlit_woods";
          const ph = time * (firefly ? 0.0012 : 0.00038) + p.phase;
          const mx = p.baseX + Math.sin(ph) * p.drift;
          const my = p.baseY + Math.cos(ph * 0.85) * p.drift * 0.65;
          const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(ph * 2.1));
          p.obj
            .setPosition(mx, my)
            .setTint(firefly ? (isStarlit ? 0x9ef0ff : 0xf3d974) : 0xfce7b8)
            .setAlpha(targetAlpha * pulse * (firefly ? 0.75 : 0.4));
          p.dot
            .setPosition(mx, my)
            .setFillStyle(
              firefly ? (isStarlit ? 0xc8f6ff : 0xfaea9a) : 0xfff3d4,
              targetAlpha * pulse * (firefly ? 0.92 : 0.58),
            );
        }
      }
    }

    if (this.scene.raining) {
      const reduced = this.state.reducedMotion;
      if (time - this.lastRain >= (reduced ? 120 : this.lowPower ? 48 : 24)) {
        this.lastRain = time;
        drawRain(this.weatherGraphics, this.scene.cameras.main.worldView,
          reduced ? 0 : time, atm.phase === "night", this.lowPower);
      }
    }
  }

  private updateFocusRing(time: number) {
    if (this.state.paused || this.scene.transitioning) {
      this.focusRing.setVisible(false);
      return;
    }
    const core = this.scene.focusTarget;
    const micro = !core ? this.findNearestMicroTarget() : null;
    if (core) {
      const pulse = this.state.reducedMotion ? 1 : 1 + Math.sin(time * 0.005) * 0.07;
      this.focusRing
        .setVisible(true)
        .setPosition(core.x * TILE + 8, core.y * TILE + 12)
        .setScale(pulse);
    } else if (micro) {
      const pulse = this.state.reducedMotion ? 1 : 1 + Math.sin(time * 0.005) * 0.07;
      this.focusRing
        .setVisible(true)
        .setPosition(micro.x, micro.y + 4)
        .setScale(pulse);
    } else {
      this.focusRing.setVisible(false);
    }
  }

  private updateDistrict() {
    let best = this.isMarketHub ? "松荫集" : "青松学镇";
    let bestD = Number.POSITIVE_INFINITY;
    for (const d of this.meta.districts) {
      const dist = Math.hypot(this.scene.player.x - d.x, this.scene.player.y - d.y);
      if (dist <= d.r && dist < bestD) {
        bestD = dist;
        best = d.name;
      }
    }
    this.currentDistrict = best;
  }

  getCurrentDistrict(): string {
    return this.currentDistrict;
  }

  getDebugSnapshot(): TownDebugSnapshot {
    return {
      mapKey: this.scene.mapKey,
      tileX: this.scene.tileX,
      tileY: this.scene.tileY,
      px: Math.round(this.scene.player.x),
      py: Math.round(this.scene.player.y),
      zoom: this.scene.cameras.main.zoom.toFixed(2),
      district: this.currentDistrict,
      phaseLabel: phaseLabel(this.scene.atmosphere.phase),
      raining: this.scene.raining,
    };
  }

  getLabelAnchors(): WorldLabelAnchor[] {
    const px = this.scene.player.x;
    const py = this.scene.player.y;
    const bases =
      this.buildingLabelBases.length > 0
        ? this.buildingLabelBases
        : this.meta.buildings.map((b) => ({
            id: `building-${b.id}`,
            text: b.label,
            kind: (b.core ? "building-core" : "building-cottage") as
              | "building-core"
              | "building-cottage",
            wx: b.spriteX,
            wy: b.spriteY - b.height - (b.id === "mayor_hall" ? 12 : 4),
            targetKey: b.id,
            accent: b.color,
            anchorPxX: b.anchor.x * TILE + 8,
            anchorPxY: b.anchor.y * TILE + 12,
          }));
    return [
      ...this.stageLandmarks(px, py),
      ...bases.map(
        (b): WorldLabelAnchor => ({
          id: b.id,
          text: b.text,
          kind: b.kind,
          wx: b.wx,
          wy: b.wy,
          targetKey: b.targetKey,
          accent: b.accent,
          near: Math.hypot(px - b.anchorPxX, py - b.anchorPxY) <= 44,
        }),
      ),
    ];
  }

  private drawDebugOverlay() {
    const cfg = this.state.debugConfig;
    if (!cfg.enabled) return;

    if (this.debugStaticDirty) {
      this.debugStaticDirty = false;
      const g = this.debugStaticGraphics;
      g.clear();

      if (cfg.routes) {
        const W = this.meta.width;
        const H = this.meta.height;
        const nav = this.meta.navGrid;
        for (let y = 0; y < H; y += 1) {
          for (let x = 0; x < W; x += 1) {
            const v = nav[y * W + x];
            if (v === 2) {
              g.fillStyle(0xffe07d, 0.16);
              g.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
            } else if (v === 1 || v === 4) {
              g.fillStyle(0x7be0a5, 0.15);
              g.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
            }
          }
        }
        for (const seg of this.meta.roadSkeleton) {
          g.lineStyle(
            seg.tier === "arterial" ? 2.2 : 1.4,
            seg.tier === "arterial" ? 0xf6cf6b : 0x7ef0b2,
            0.85,
          );
          g.beginPath();
          seg.pts.forEach(([tx, ty], idx) => {
            const px = tx * TILE + 8;
            const py = ty * TILE + 8;
            if (idx === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          });
          g.strokePath();
          for (const [tx, ty] of seg.pts) {
            g.fillStyle(0xf6cf6b, 0.95);
            g.fillCircle(tx * TILE + 8, ty * TILE + 8, 2.2);
          }
        }
      }

      if (cfg.colliders) {
        for (const c of this.meta.colliders) {
          const isWater = c.kind === "water";
          g.fillStyle(isWater ? 0x3b82f6 : 0xef4444, isWater ? 0.22 : 0.28);
          g.fillRect(c.x, c.y, c.w, c.h);
          g.lineStyle(1, isWater ? 0x60a5fa : 0xff6b6b, 0.85);
          g.strokeRect(c.x, c.y, c.w, c.h);
        }
        for (const o of this.meta.overhangs) {
          g.fillStyle(0x22d3ee, 0.12);
          g.fillRect(o.x, o.y, o.w, o.h);
          g.lineStyle(1, 0x67e8f9, 0.72);
          g.strokeRect(o.x, o.y, o.w, o.h);
        }
      }

      if (cfg.anchors) {
        for (const target of this.scene.objects) {
          const cx = target.x * TILE + 8;
          const cy = target.y * TILE + 8;
          const color = target.portal ? 0x5eead4 : 0xcbd5e1;
          g.lineStyle(1.3, color, 0.85);
          g.strokeCircle(cx, cy, target.radius * TILE);
          g.fillStyle(color, 0.95);
          g.fillCircle(cx, cy, 2.6);
        }
        for (const it of this.meta.interactables) {
          g.lineStyle(1.1, 0xf5d06e, 0.72);
          g.strokeCircle(it.x, it.y, it.radius);
          g.fillStyle(0xf5d06e, 0.92);
          g.fillCircle(it.x, it.y, 2.2);
        }
      }
    }

    const dg = this.debugDynamicGraphics;
    if (!cfg.colliders) {
      if (!Number.isNaN(this.lastDebugPlayerX)) {
        dg.clear();
        this.lastDebugPlayerX = Number.NaN;
        this.lastDebugPlayerY = Number.NaN;
      }
      return;
    }

    const px = Math.round(this.scene.player.x - 5);
    const py = Math.round(this.scene.player.y - 7);
    if (px !== this.lastDebugPlayerX || py !== this.lastDebugPlayerY) {
      this.lastDebugPlayerX = px;
      this.lastDebugPlayerY = py;
      dg.clear();
      dg.fillStyle(0x22c55e, 0.45);
      dg.fillRect(px, py, 10, 7);
      dg.lineStyle(1.4, 0x86efac, 1);
      dg.strokeRect(px, py, 10, 7);
    }
  }

  private drawPathTrail() {
    const g = this.pathGraphics;
    if (!g) return;
    if (!this.subPath.length) {
      if (this.lastTrailSig !== "") {
        this.lastTrailSig = "";
        g.clear();
      }
      return;
    }
    const first = this.subPath[0]!;
    const last = this.subPath[this.subPath.length - 1]!;
    const qx = Math.round(this.scene.player.x * 2);
    const qy = Math.round((this.scene.player.y - 2) * 2);
    const sig = `${this.pathVersion}:${this.subPath.length}:${first.tx},${first.ty}:${last.tx},${last.ty}:${qx},${qy}`;
    if (sig === this.lastTrailSig) return;
    this.lastTrailSig = sig;
    g.clear();
    g.lineStyle(3, 0x6b5236, 0.36);
    g.beginPath();
    g.moveTo(this.scene.player.x, this.scene.player.y - 2);
    for (const pt of this.subPath) g.lineTo(pt.x, pt.y);
    g.strokePath();

    g.lineStyle(1.6, 0xf2d180, 0.78);
    g.beginPath();
    g.moveTo(this.scene.player.x, this.scene.player.y - 2);
    for (const pt of this.subPath) g.lineTo(pt.x, pt.y);
    g.strokePath();

    const step = Math.max(1, Math.ceil(this.subPath.length / 16));
    for (let i = 0; i < this.subPath.length; i += step) {
      const pt = this.subPath[i]!;
      const isLast = i === this.subPath.length - 1;
      g.fillStyle(0xf8dc8c, isLast ? 0.94 : 0.65);
      g.fillCircle(pt.x, pt.y, isLast ? 2.8 : 1.7);
    }
    g.lineStyle(1.5, 0xfae29c, 0.92);
    g.strokeCircle(last.x, last.y, 4.5);
  }

  private spawnClickRipple(x: number, y: number, blocked: boolean) {
    if (this.state.reducedMotion) return;
    const ring = this.scene.add
      .ellipse(x, y, 8, 4, 0x000000, 0)
      .setStrokeStyle(1.4, blocked ? 0xc27b68 : 0xf2d180, blocked ? 0.65 : 0.9)
      .setDepth(-10);
    this.scene.tweens.add({
      targets: ring,
      scaleX: 2.3,
      scaleY: 2.3,
      alpha: 0,
      duration: 360,
      ease: "Quad.easeOut",
      onComplete: () => ring.destroy(),
    });
  }

  private spawnDustPuff(x: number, y: number) {
    if (this.state.reducedMotion) return;
    const puff = this.scene.add
      .ellipse(x + (Math.random() - 0.5) * 4, y, 4, 2, 0xe2d3b3, 0.34)
      .setDepth(y - 0.2);
    this.scene.tweens.add({
      targets: puff,
      y: puff.y - 3,
      scaleX: 1.8,
      alpha: 0,
      duration: 280,
      ease: "Quad.easeOut",
      onComplete: () => puff.destroy(),
    });
  }

  private spawnPixelHeart(x: number, y: number) {
    const heart = this.scene.add.graphics({ x, y }).setDepth(6000);
    heart.fillStyle(0xe57b8f, 1);
    heart.fillRect(-3, -2, 2, 2);
    heart.fillRect(1, -2, 2, 2);
    heart.fillRect(-3, -1, 6, 2);
    heart.fillRect(-2, 1, 4, 1);
    heart.fillRect(-1, 2, 2, 1);
    if (this.state.reducedMotion) {
      const timer = this.scene.time.delayedCall(800, () => heart.destroy());
      heart.once("destroy", () => timer.remove());
      return;
    }
    this.scene.tweens.add({
      targets: heart,
      y: y - 12,
      alpha: 0,
      duration: 900,
      ease: "Cubic.easeOut",
      onComplete: () => heart.destroy(),
    });
  }

  private spawnSleepPulse(x: number, y: number) {
    const dot = this.scene.add.rectangle(x, y, 2, 2, 0xfbf5e9, 0.85).setDepth(5900);
    this.scene.tweens.add({
      targets: dot,
      x: x + 4,
      y: y - 10,
      alpha: 0,
      duration: 1100,
      ease: "Sine.easeOut",
      onComplete: () => dot.destroy(),
    });
  }

  private spawnSparkleDot(x: number, y: number, color: number) {
    if (this.state.reducedMotion) return;
    for (let i = 0; i < 6; i += 1) {
      const ang = (Math.PI * 2 * i) / 6;
      const dot = this.scene.add.rectangle(x, y, 2, 2, color, 0.95).setDepth(6000);
      this.scene.tweens.add({
        targets: dot,
        x: x + Math.cos(ang) * 10,
        y: y + Math.sin(ang) * 8 - 6,
        alpha: 0,
        duration: 620,
        ease: "Cubic.easeOut",
        onComplete: () => dot.destroy(),
      });
    }
  }

  private spawnWaterSplash(x: number, y: number) {
    if (this.state.reducedMotion) return;
    for (let i = 0; i < 2; i += 1) {
      const r = this.scene.add
        .ellipse(x, y, 6, 3, 0x000000, 0)
        .setStrokeStyle(1.4, 0xa8e0dc, 0.9)
        .setDepth(4400);
      this.scene.tweens.add({
        targets: r,
        scaleX: 3.4,
        scaleY: 3.4,
        alpha: 0,
        delay: i * 160,
        duration: 620,
        ease: "Quad.easeOut",
        onComplete: () => r.destroy(),
      });
    }
  }

  private spawnCampfireSparks(x: number, y: number, count = 4) {
    if (this.state.reducedMotion) return;
    for (let i = 0; i < count; i += 1) {
      const spark = this.scene.add
        .rectangle(
          x + (Math.random() - 0.5) * 7,
          y,
          1.8,
          1.8,
          i % 2 === 0 ? 0xf7cf74 : 0xe88b48,
          0.95,
        )
        .setDepth(5100);
      this.scene.tweens.add({
        targets: spark,
        x: spark.x + (Math.random() - 0.5) * 12,
        y: spark.y - 16 - Math.random() * 14,
        alpha: 0,
        duration: 650 + Math.random() * 420,
        ease: "Quad.easeOut",
        onComplete: () => spark.destroy(),
      });
    }
  }

  private dirRowToward(fx: number, fy: number, tx: number, ty: number): number {
    const dx = tx - fx;
    const dy = ty - fy;
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? DIR_ROWS.RIGHT! : DIR_ROWS.LEFT!;
    return dy >= 0 ? DIR_ROWS.DOWN! : DIR_ROWS.UP!;
  }
}
