import type {
  CottageDecorState,
  CottageFurnitureMeta,
  CottageFurnitureVariant,
  CottageLayer,
  CottageLayoutItem,
  CottageSpriteFrame,
} from "../../shared/marketTypes";

export const COTTAGE_ROOM_MIN_X = 1;
export const COTTAGE_ROOM_MAX_X = 16;
export const COTTAGE_ROOM_MIN_Y = 2;
export const COTTAGE_WALKABLE_MIN_Y = 3;
export const COTTAGE_ROOM_MAX_Y = 12;
export const COTTAGE_MAX_ITEMS = 40;

export const COTTAGE_FARMING_ATLAS =
  "/assets/pixel/tilesets/super-retro-world/farming_source.png";
export const COTTAGE_FARMING_ATLAS_WIDTH = 1792;
export const COTTAGE_FARMING_ATLAS_HEIGHT = 1280;

const MARKET_ASSETS = "/assets/pixel/props/market/";
const SRW_PROPS = "/assets/pixel/props/super-retro-world/";
const PLANT_ASSETS = `${SRW_PROPS}potted_plants/`;

export interface GridPoint {
  x: number;
  y: number;
}

export function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

export const COTTAGE_RESERVED_POINTS: readonly GridPoint[] = [
  { x: 8, y: 11 },
  { x: 9, y: 11 },
  { x: 10, y: 11 },
  { x: 8, y: 12 },
  { x: 9, y: 12 },
  { x: 10, y: 12 },
  { x: 9, y: 4 },
];

export const COTTAGE_RESERVED_CELL_SET = new Set<string>(
  COTTAGE_RESERVED_POINTS.map((p) => cellKey(p.x, p.y)),
);

export const COTTAGE_GALLERY_WALL_POINTS: readonly GridPoint[] = [
  { x: 5, y: 2 },
  { x: 6, y: 2 },
  { x: 7, y: 2 },
  { x: 8, y: 2 },
  { x: 9, y: 2 },
  { x: 10, y: 2 },
  { x: 11, y: 2 },
  { x: 12, y: 2 },
];

export const COTTAGE_WALL_CELL_SET = new Set<string>(
  [1, 2, 3, 4, 13, 14, 15, 16].map((x) => cellKey(x, 2)),
);

export const COTTAGE_LEGACY_ANCHORS: Readonly<Record<string, GridPoint>> = {
  rug_center: { x: 8, y: 7 },
  desk_corner: { x: 3, y: 8 },
  plant_left: { x: 2, y: 4 },
  plant_right: { x: 15, y: 4 },
  bookshelf_wall: { x: 14, y: 3 },
  lamp_corner: { x: 15, y: 9 },
};

function makeNumberedVariants(
  folder: string,
  prefix: string,
  label: string,
  start: number,
  endInclusive: number,
): CottageFurnitureVariant[] {
  const result: CottageFurnitureVariant[] = [];
  for (let n = start; n <= endInclusive; n += 1) {
    const padded = String(n).padStart(2, "0");
    result.push({
      id: `${prefix}_${padded}`,
      label: `${label} ${padded}`,
      asset: `${folder}${prefix}_${padded}.png`,
    });
  }
  return result;
}

function defineFurniture(
  key: string,
  name: string,
  price: number,
  category_group: CottageFurnitureMeta["category_group"],
  image: string | [number, number, number, number],
  footprint_w = 1,
  footprint_d = 1,
  opts?: {
    max_owned?: number;
    surface?: boolean;
    slot?: string | null;
    variants?: CottageFurnitureVariant[];
  },
): CottageFurnitureMeta {
  const layer: CottageLayer =
    category_group === "floor"
      ? "floor"
      : category_group === "wall"
        ? "wall"
        : category_group === "decor"
          ? "tabletop"
          : "furniture";
  let asset: string;
  let frame: CottageSpriteFrame | null = null;
  if (Array.isArray(image)) {
    asset = COTTAGE_FARMING_ATLAS;
    frame = { x: image[0], y: image[1], w: image[2], h: image[3] };
  } else {
    asset = image.startsWith("/") ? image : `${SRW_PROPS}${image}.png`;
  }
  return {
    id: `furn_${key}`,
    name,
    price,
    category_group,
    layer,
    footprint_w,
    footprint_d,
    blocking: layer === "furniture",
    max_owned: opts?.max_owned ?? 4,
    surface: Boolean(opts?.surface),
    asset,
    frame,
    variants: opts?.variants ?? [],
    slot: opts?.slot ?? null,
  };
}

export const DEFAULT_COTTAGE_FURNITURE_CATALOG: readonly CottageFurnitureMeta[] = [
  defineFurniture("rug_warm", "暖红大织毯", 60, "floor", "practice-hall/demonstration-mat", 5, 3, {
    slot: "rug_center",
  }),
  defineFurniture("rug_runner", "书院仪式长毯", 70, "floor", "mayor-hall/council-runner", 3, 5),
  defineFurniture("desk_walnut", "宽胡桃木书桌", 80, "desk", "mayor-hall/council-desk", 3, 2, {
    surface: true,
    slot: "desk_corner",
  }),
  defineFurniture("workbench", "工坊实木学习台", 85, "desk", "practice-hall/student-workbench", 3, 2, {
    surface: true,
  }),
  defineFurniture("petition_table", "长条茶水边桌", 65, "desk", "mayor-hall/petition-table", 2, 2, {
    surface: true,
  }),
  defineFurniture("side_table", "简约原木桌", 50, "desk", "town/table_wood", 2, 1, {
    surface: true,
  }),
  defineFurniture("wood_chair", "原木靠背椅", 30, "desk", [1664, 592, 16, 16], 1, 1, {
    max_owned: 6,
  }),
  defineFurniture("stool", "圆木矮凳", 20, "desk", "town/stool", 1, 1, {
    max_owned: 6,
  }),
  defineFurniture("waiting_bench", "双人长木椅", 55, "desk", "mayor-hall/waiting-bench", 3, 1),
  defineFurniture("bookshelf_classic", "松木精装书架", 90, "storage", [1696, 576, 32, 32], 2, 1, {
    slot: "bookshelf_wall",
  }),
  defineFurniture("archive_cabinet", "古典档案木柜", 75, "storage", [1552, 608, 32, 32], 2, 1, {
    surface: true,
  }),
  defineFurniture("specimen_cabinet", "博物标本柜", 80, "storage", [1728, 640, 32, 32], 2, 1),
  defineFurniture("drawer_chest", "床头抽屉柜", 50, "storage", [1760, 640, 16, 32], 1, 1, {
    surface: true,
  }),
  defineFurniture("scroll_stand", "禅卷展示架", 80, "storage", `${MARKET_ASSETS}scroll_stand.png`, 2, 1, {
    slot: "bookshelf_wall",
  }),
  defineFurniture("lamp_warm", "复古暖灯", 50, "lighting", "town/hanging_lamp", 1, 1, {
    slot: "lamp_corner",
  }),
  defineFurniture("crystal_amber", "琥珀晶石灯", 70, "lighting", "town/crystal_amber", 1, 1),
  defineFurniture("crystal_cyan", "青岚晶石灯", 70, "lighting", "town/crystal_cyan", 1, 1),
  defineFurniture("wall_clock", "复古木挂钟", 45, "wall", [1681, 600, 14, 14], 1, 1),
  defineFurniture("wall_painting", "山林风景挂画", 60, "wall", [1584, 644, 32, 22], 2, 1),
  defineFurniture("wall_slate", "随手推演小黑板", 75, "wall", "practice-hall/teaching-slate", 3, 1),
  defineFurniture("book_stack", "彩皮编程书堆", 25, "decor", "books/book_01", 1, 1, {
    max_owned: 6,
    variants: makeNumberedVariants(`${SRW_PROPS}books/`, "book", "书封", 1, 7),
  }),
  defineFurniture("tailor_mirror", "复古穿衣镜", 70, "storage", `${MARKET_ASSETS}tailor_mirror.png`, 1, 1, {
    slot: "lamp_corner",
  }),
  defineFurniture("plant_pine_l", "青松盆景", 30, "plant", `${PLANT_ASSETS}potted_plant_01.png`, 1, 1, {
    max_owned: 6,
    slot: "plant_left",
    variants: makeNumberedVariants(PLANT_ASSETS, "potted_plant", "青松盆景", 1, 3),
  }),
  defineFurniture("plant_fern_l", "翠蕨盆栽", 35, "plant", `${PLANT_ASSETS}potted_plant_04.png`, 1, 1, {
    max_owned: 6,
    slot: "plant_left",
    variants: makeNumberedVariants(PLANT_ASSETS, "potted_plant", "翠蕨盆栽", 4, 6),
  }),
  defineFurniture("plant_bloom_r", "晴花盆栽", 35, "plant", `${PLANT_ASSETS}potted_plant_07.png`, 1, 1, {
    max_owned: 6,
    slot: "plant_right",
    variants: makeNumberedVariants(PLANT_ASSETS, "potted_plant", "晴花盆栽", 7, 9),
  }),
  defineFurniture("plant_bamboo_r", "墨竹盆栽", 40, "plant", `${PLANT_ASSETS}potted_plant_10.png`, 1, 1, {
    max_owned: 6,
    slot: "plant_right",
    variants: makeNumberedVariants(PLANT_ASSETS, "potted_plant", "墨竹盆栽", 10, 12),
  }),
  defineFurniture("plant_moss", "幽苔盆栽", 40, "plant", `${PLANT_ASSETS}potted_plant_13.png`, 1, 1, {
    max_owned: 6,
    variants: makeNumberedVariants(PLANT_ASSETS, "potted_plant", "幽苔盆栽", 13, 15),
  }),
];

export function normalizeCottageAssetUrl(url: string): string {
  return url.replace(
    "/assets/pixel/props/super-retro-world/plants/",
    PLANT_ASSETS,
  );
}

export function buildCatalogMap(
  catalog?: readonly CottageFurnitureMeta[] | null,
): Record<string, CottageFurnitureMeta> {
  const map: Record<string, CottageFurnitureMeta> = {};
  for (const item of DEFAULT_COTTAGE_FURNITURE_CATALOG) {
    map[item.id] = item;
  }
  if (catalog) {
    for (const item of catalog) {
      map[item.id] = {
        ...item,
        asset: normalizeCottageAssetUrl(item.asset),
        variants: (item.variants ?? []).map((v) => ({
          ...v,
          asset: normalizeCottageAssetUrl(v.asset),
        })),
      };
    }
  }
  return map;
}

export function resolveFurnitureAsset(
  spec: CottageFurnitureMeta,
  variant?: string | null,
): { url: string; frame: CottageSpriteFrame | null } {
  if (variant && spec.variants.length > 0) {
    const matched = spec.variants.find((v) => v.id === variant);
    if (matched) {
      return { url: normalizeCottageAssetUrl(matched.asset), frame: null };
    }
  }
  return {
    url: normalizeCottageAssetUrl(spec.asset),
    frame: spec.frame ?? null,
  };
}

export function isRoomCell(x: number, y: number): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= COTTAGE_ROOM_MIN_X &&
    x <= COTTAGE_ROOM_MAX_X &&
    y >= COTTAGE_ROOM_MIN_Y &&
    y <= COTTAGE_ROOM_MAX_Y
  );
}

export function isWallCell(x: number, y: number): boolean {
  return COTTAGE_WALL_CELL_SET.has(cellKey(x, y));
}

export function isReservedCell(x: number, y: number): boolean {
  return COTTAGE_RESERVED_CELL_SET.has(cellKey(x, y));
}

/**
 * Matches backend service.py footprint convention:
 * anchor (x, y) is bottom-left tile; extends right by w and upward (back) by d.
 */
export function getFootprintCells(
  x: number,
  y: number,
  w: number,
  d: number,
): GridPoint[] {
  const cells: GridPoint[] = [];
  for (let dx = 0; dx < w; dx += 1) {
    for (let dy = 0; dy < d; dy += 1) {
      cells.push({ x: x + dx, y: y - dy });
    }
  }
  return cells;
}

export function checkCottageWalkway(blockedCells: ReadonlySet<string>): boolean {
  const startKey = cellKey(9, 12);
  if (blockedCells.has(startKey)) return false;
  const reached = new Set<string>([startKey]);
  const queue: GridPoint[] = [{ x: 9, y: 12 }];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const neighbors: readonly GridPoint[] = [
      { x: cur.x - 1, y: cur.y },
      { x: cur.x + 1, y: cur.y },
      { x: cur.x, y: cur.y - 1 },
      { x: cur.x, y: cur.y + 1 },
    ];
    for (const next of neighbors) {
      if (
        !isRoomCell(next.x, next.y) ||
        next.y < COTTAGE_WALKABLE_MIN_Y
      ) {
        continue;
      }
      const key = cellKey(next.x, next.y);
      if (blockedCells.has(key) || reached.has(key)) continue;
      reached.add(key);
      queue.push(next);
    }
  }
  return reached.has(cellKey(9, 4)) && reached.has(cellKey(9, 11));
}

export interface CottageDraftItem {
  instanceId: string;
  item_id: string;
  variant: string | null;
  x: number;
  y: number;
}

export interface CottageGhostItem {
  key: string;
  item_id: string;
  variant: string | null;
  x: number;
  y: number;
}

export interface PlacementValidationResult {
  valid: boolean;
  reason?: string;
  cells: GridPoint[];
}

export function validatePlacement(
  candidate: {
    item_id: string;
    variant?: string | null;
    x: number;
    y: number;
  },
  existingItems: ReadonlyArray<CottageDraftItem>,
  catalogMap: Record<string, CottageFurnitureMeta>,
  options?: { ignoreInstanceId?: string; maxItems?: number },
): PlacementValidationResult {
  const spec = catalogMap[candidate.item_id];
  if (!spec) {
    return { valid: false, reason: "请选择家具目录中的物品", cells: [] };
  }
  const maxItems = options?.maxItems ?? COTTAGE_MAX_ITEMS;
  const remaining = options?.ignoreInstanceId
    ? existingItems.filter((item) => item.instanceId !== options.ignoreInstanceId)
    : existingItems;
  if (remaining.length + 1 > maxItems) {
    return { valid: false, reason: `小屋最多可摆放 ${maxItems} 件家具`, cells: [] };
  }

  const cells = getFootprintCells(
    candidate.x,
    candidate.y,
    spec.footprint_w,
    spec.footprint_d,
  );
  if (!cells.every((cell) => isRoomCell(cell.x, cell.y))) {
    return { valid: false, reason: "家具占地超出小屋边界", cells };
  }
  if (spec.layer === "wall" && !cells.every((cell) => isWallCell(cell.x, cell.y))) {
    return { valid: false, reason: "挂饰只能放在北墙展馆两侧", cells };
  }
  if (spec.blocking && cells.some((cell) => isReservedCell(cell.x, cell.y))) {
    return { valid: false, reason: "请留出门口与展馆前的互动位置", cells };
  }

  const occupiedByLayer: Record<CottageLayer, Set<string>> = {
    floor: new Set(),
    furniture: new Set(),
    wall: new Set(),
    tabletop: new Set(),
  };
  const surfaces = new Set<string>();
  const remainingTabletops: GridPoint[] = [];

  for (const item of remaining) {
    const itemSpec = catalogMap[item.item_id];
    if (!itemSpec) continue;
    const itemCells = getFootprintCells(
      item.x,
      item.y,
      itemSpec.footprint_w,
      itemSpec.footprint_d,
    );
    for (const cell of itemCells) {
      const k = cellKey(cell.x, cell.y);
      occupiedByLayer[itemSpec.layer].add(k);
      if (itemSpec.surface) surfaces.add(k);
      if (itemSpec.layer === "tabletop") remainingTabletops.push(cell);
    }
  }

  if (cells.some((cell) => occupiedByLayer[spec.layer].has(cellKey(cell.x, cell.y)))) {
    return { valid: false, reason: "同层家具占地重叠", cells };
  }

  if (spec.layer === "tabletop") {
    if (!cells.every((cell) => surfaces.has(cellKey(cell.x, cell.y)))) {
      return { valid: false, reason: "桌面摆件需要放在书桌或木柜表面", cells };
    }
  }

  // If moving a supporting surface item, ensure existing tabletop items remain supported.
  if (options?.ignoreInstanceId && spec.surface) {
    const nextSurfaces = new Set(surfaces);
    for (const cell of cells) nextSurfaces.add(cellKey(cell.x, cell.y));
    const orphaned = remainingTabletops.some(
      (cell) => !nextSurfaces.has(cellKey(cell.x, cell.y)),
    );
    if (orphaned) {
      return { valid: false, reason: "请先移开或收回桌上的摆件", cells };
    }
  }

  if (spec.blocking) {
    const nextBlocked = new Set(occupiedByLayer.furniture);
    for (const cell of cells) nextBlocked.add(cellKey(cell.x, cell.y));
    if (!checkCottageWalkway(nextBlocked)) {
      return {
        valid: false,
        reason: "家具摆放挡住了通道，请留出通往北墙展馆的走道",
        cells,
      };
    }
  }

  return { valid: true, cells };
}

export function findDependentTabletopIds(
  targetInstanceId: string,
  items: ReadonlyArray<CottageDraftItem>,
  catalogMap: Record<string, CottageFurnitureMeta>,
): string[] {
  const remaining = items.filter((item) => item.instanceId !== targetInstanceId);
  const surfaces = new Set<string>();
  for (const item of remaining) {
    const spec = catalogMap[item.item_id];
    if (!spec?.surface) continue;
    for (const cell of getFootprintCells(item.x, item.y, spec.footprint_w, spec.footprint_d)) {
      surfaces.add(cellKey(cell.x, cell.y));
    }
  }
  const orphaned: string[] = [];
  for (const item of remaining) {
    const spec = catalogMap[item.item_id];
    if (spec?.layer !== "tabletop") continue;
    const cells = getFootprintCells(item.x, item.y, spec.footprint_w, spec.footprint_d);
    if (!cells.every((cell) => surfaces.has(cellKey(cell.x, cell.y)))) {
      orphaned.push(item.instanceId);
    }
  }
  return orphaned;
}

export function normalizeLayoutItems(
  rawItems: readonly CottageLayoutItem[] | null | undefined,
): CottageDraftItem[] {
  if (!rawItems?.length) return [];
  const seenIds = new Set<string>();
  const counter: Record<string, number> = {};
  return rawItems.map((item) => {
    counter[item.item_id] = (counter[item.item_id] ?? 0) + 1;
    let instanceId = item.instance_id?.trim() || `${item.item_id}:${counter[item.item_id]}`;
    while (seenIds.has(instanceId)) {
      counter[item.item_id] = (counter[item.item_id] ?? 0) + 1;
      instanceId = `${item.item_id}:${counter[item.item_id]}`;
    }
    seenIds.add(instanceId);
    return {
      instanceId,
      item_id: item.item_id,
      variant: item.variant ?? null,
      x: Math.trunc(item.x),
      y: Math.trunc(item.y),
    };
  });
}

export function layoutItemsFromDecor(
  decor?: CottageDecorState | null,
): CottageDraftItem[] {
  if (!decor) return [];
  if (decor.layout && Array.isArray(decor.layout.items)) {
    const hasLegacyPlacements = Object.values(decor.placements ?? {}).some(Boolean);
    if (
      decor.layout.items.length > 0 ||
      decor.layout.version > 0 ||
      !hasLegacyPlacements
    ) {
      return normalizeLayoutItems(decor.layout.items);
    }
  }
  const placements: Record<string, string | null> = { ...(decor.placements ?? {}) };
  for (const spec of decor.slots ?? []) {
    if (spec.item_id && !placements[spec.slot]) {
      placements[spec.slot] = spec.item_id;
    }
  }
  const converted: CottageLayoutItem[] = [];
  for (const [slot, itemId] of Object.entries(placements)) {
    if (!itemId) continue;
    const anchor = COTTAGE_LEGACY_ANCHORS[slot];
    if (!anchor) continue;
    converted.push({ item_id: itemId, x: anchor.x, y: anchor.y });
  }
  return normalizeLayoutItems(converted);
}

// --- LocalStorage Draft Persistence (isolated by user_id + classroom_id) ---

export const COTTAGE_DRAFT_STORAGE_PREFIX = "pythontopia:cottage-draft:";

export interface SavedCottageDraft {
  baseVersion: number;
  presetKey: string | null;
  items: Array<{
    item_id: string;
    variant: string | null;
    x: number;
    y: number;
  }>;
  updatedAt: number;
}

export function cottageDraftStorageKey(
  userId: number,
  classroomId: number,
): string {
  return `${COTTAGE_DRAFT_STORAGE_PREFIX}${userId}:${classroomId}`;
}

export function loadCottageDraft(
  userId: number,
  classroomId: number,
): SavedCottageDraft | null {
  try {
    const raw = localStorage.getItem(cottageDraftStorageKey(userId, classroomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedCottageDraft>;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return {
      baseVersion: typeof parsed.baseVersion === "number" ? parsed.baseVersion : 0,
      presetKey: typeof parsed.presetKey === "string" ? parsed.presetKey : null,
      items: parsed.items
        .filter(
          (it): it is SavedCottageDraft["items"][number] =>
            Boolean(it) &&
            typeof it.item_id === "string" &&
            typeof it.x === "number" &&
            typeof it.y === "number",
        )
        .map((it) => ({
          item_id: it.item_id,
          variant: typeof it.variant === "string" ? it.variant : null,
          x: Math.trunc(it.x),
          y: Math.trunc(it.y),
        })),
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveCottageDraft(
  userId: number,
  classroomId: number,
  draft: SavedCottageDraft,
): void {
  try {
    localStorage.setItem(
      cottageDraftStorageKey(userId, classroomId),
      JSON.stringify(draft),
    );
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

export function clearCottageDraft(userId: number, classroomId: number): void {
  try {
    localStorage.removeItem(cottageDraftStorageKey(userId, classroomId));
  } catch {
    // Ignore storage failures.
  }
}

export function clearUserCottageDrafts(userId: number): void {
  try {
    const userPrefix = `${COTTAGE_DRAFT_STORAGE_PREFIX}${userId}:`;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(userPrefix)) {
        keys.push(k);
      }
    }
    for (const key of keys) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage failures.
  }
}

export function clearAllCottageDrafts(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(COTTAGE_DRAFT_STORAGE_PREFIX)) {
        keys.push(k);
      }
    }
    for (const key of keys) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage failures.
  }
}

// --- Bidirectional Vue <-> Phaser Editor Bridge (Zero Phaser dependency) ---

export interface CottageEditorSnapshot {
  active: boolean;
  items: CottageDraftItem[];
  ghostItems: CottageGhostItem[];
  placingItemId: string | null;
  placingVariant: string | null;
  selectedInstanceId: string | null;
  movingInstanceId: string | null;
  catalog: Record<string, CottageFurnitureMeta>;
  drawerCollapsed: boolean;
}

export type CottageEditorEvent =
  | {
      type: "place";
      item_id: string;
      variant: string | null;
      x: number;
      y: number;
    }
  | {
      type: "placeRejected";
      reason: string;
      x: number;
      y: number;
    }
  | {
      type: "select";
      instanceId: string | null;
      screenX?: number;
      screenY?: number;
    }
  | {
      type: "move";
      instanceId: string;
      x: number;
      y: number;
    }
  | {
      type: "moveRejected";
      instanceId: string;
      reason: string;
      x: number;
      y: number;
    }
  | {
      type: "hover";
      cell: { x: number; y: number; valid: boolean; reason?: string } | null;
    }
  | {
      type: "cancelTool";
    };

export interface CottageEditorHost {
  enterEditMode(snapshot: CottageEditorSnapshot): void;
  updateEditMode(snapshot: CottageEditorSnapshot): void;
  exitEditMode(committedDecor?: CottageDecorState | null): void;
  playPlaceJuice(instanceId: string, firstTime: boolean): void;
}

type EditorEventListener = (event: CottageEditorEvent) => void;

function createEmptySnapshot(): CottageEditorSnapshot {
  return {
    active: false,
    items: [],
    ghostItems: [],
    placingItemId: null,
    placingVariant: null,
    selectedInstanceId: null,
    movingInstanceId: null,
    catalog: buildCatalogMap(),
    drawerCollapsed: false,
  };
}

class CottageEditorBridge {
  private host: CottageEditorHost | null = null;
  private snapshot: CottageEditorSnapshot = createEmptySnapshot();
  private listeners = new Set<EditorEventListener>();

  getSnapshot(): CottageEditorSnapshot {
    return this.snapshot;
  }

  isActive(): boolean {
    return this.snapshot.active;
  }

  bindHost(host: CottageEditorHost): () => void {
    this.host = host;
    if (this.snapshot.active) {
      host.enterEditMode(this.snapshot);
    }
    return () => {
      if (this.host === host) {
        this.host = null;
      }
    };
  }

  enter(initial: Omit<CottageEditorSnapshot, "active">): void {
    this.snapshot = {
      ...initial,
      active: true,
    };
    this.host?.enterEditMode(this.snapshot);
  }

  update(patch: Partial<Omit<CottageEditorSnapshot, "active">>): void {
    if (!this.snapshot.active) return;
    this.snapshot = {
      ...this.snapshot,
      ...patch,
    };
    this.host?.updateEditMode(this.snapshot);
  }

  exit(committedDecor?: CottageDecorState | null): void {
    const wasActive = this.snapshot.active;
    this.snapshot = createEmptySnapshot();
    if (wasActive) {
      this.host?.exitEditMode(committedDecor);
    }
  }

  playPlaceJuice(instanceId: string, firstTime = false): void {
    if (!this.snapshot.active) return;
    this.host?.playPlaceJuice(instanceId, firstTime);
  }

  subscribeEvents(listener: EditorEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitEvent(event: CottageEditorEvent): void {
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }

  /** Used in tests or logout cleanup to ensure no stale editor state leaks. */
  reset(): void {
    this.exit(null);
    this.listeners.clear();
  }
}

export const cottageEditorBridge = new CottageEditorBridge();
