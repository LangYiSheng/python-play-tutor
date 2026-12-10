import {
  SRW_ATLAS_MANIFEST_URL,
  withWorldAssetVersion,
} from "../srwAssets.config";
import {
  clearSharedWorldImageCache,
  loadSharedWorldImage,
  loadSharedWorldImagesBounded,
  resolveSharedDrawable,
  type ResolvedDrawableRect,
} from "../worldAtlas";
import {
  collectDoubleLampProps,
  computeShadowCutouts,
  isDoubleHeadedLamp,
  NIGHT_BASE_VEIL_RGBA,
  NIGHT_SHADOW_CUTOUT_ALPHA,
  resolveLightRenderSpec,
  type NightLightInput,
  type NightWindowInput,
} from "./nightLighting";
import type {
  AtlasManifestLike,
  ChapterMapBounds,
  ChapterTownMeta,
  GeneratedTiledMap,
} from "./types";

const TILE = 16;
const TOWN_HUB_MAP_URL = "/assets/maps/town_hub.json";
const TOWN_HUB_META_URL = "/assets/maps/town_hub_meta.json";

export interface ChapterMapPreviewOptions {
  tiledMap: GeneratedTiledMap;
  townMeta: ChapterTownMeta;
  manifest: AtlasManifestLike;
  timeOfDay?: "day" | "night";
  bounds?: ChapterMapBounds;
  assetHref?: (path: string) => string;
  signal?: AbortSignal;
}

export interface FixedTownHubPreviewData {
  tiledMap: GeneratedTiledMap;
  townMeta: ChapterTownMeta;
}

const manifestCache = new Map<string, AtlasManifestLike>();
const inFlightManifests = new Map<string, Promise<AtlasManifestLike>>();
const fixedHubCache = new Map<string, FixedTownHubPreviewData>();
const inFlightFixedHub = new Map<string, Promise<FixedTownHubPreviewData>>();

const MAX_PREVIEW_CONCURRENCY = 6;

function createAbortError(): DOMException {
  return new DOMException("章节地图预览已取消", "AbortError");
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function clearChapterPreviewCache() {
  manifestCache.clear();
  inFlightManifests.clear();
  fixedHubCache.clear();
  inFlightFixedHub.clear();
  clearSharedWorldImageCache();
}

export function loadChapterAtlasManifest(
  signal?: AbortSignal,
  assetHref: (path: string) => string = withWorldAssetVersion,
): Promise<AtlasManifestLike> {
  const href = assetHref(SRW_ATLAS_MANIFEST_URL);
  const cached = manifestCache.get(href);
  if (cached) {
    return signal?.aborted ? Promise.reject(createAbortError()) : Promise.resolve(cached);
  }
  let pending = inFlightManifests.get(href);
  if (!pending) {
    const task = (async () => {
      const response = await fetch(href);
      if (!response.ok) throw new Error("无法加载小镇图集清单。");
      const json = (await response.json()) as AtlasManifestLike;
      manifestCache.set(href, json);
      return json;
    })().finally(() => {
      if (inFlightManifests.get(href) === task) inFlightManifests.delete(href);
    });
    pending = task;
    inFlightManifests.set(href, task);
  }
  return raceAbort(pending, signal);
}

export function loadFixedTownHubPreviewData(
  signal?: AbortSignal,
  assetHref: (path: string) => string = withWorldAssetVersion,
): Promise<FixedTownHubPreviewData> {
  const mapHref = assetHref(TOWN_HUB_MAP_URL);
  const metaHref = assetHref(TOWN_HUB_META_URL);
  const cacheKey = `${mapHref}|${metaHref}`;
  const cached = fixedHubCache.get(cacheKey);
  if (cached) {
    return signal?.aborted ? Promise.reject(createAbortError()) : Promise.resolve(cached);
  }
  let pending = inFlightFixedHub.get(cacheKey);
  if (!pending) {
    const task = (async () => {
      const [mapRes, metaRes] = await Promise.all([fetch(mapHref), fetch(metaHref)]);
      if (!mapRes.ok || !metaRes.ok) throw new Error("无法加载青松主镇预览数据。");
      const [tiledMap, townMeta] = (await Promise.all([
        mapRes.json(),
        metaRes.json(),
      ])) as [GeneratedTiledMap, ChapterTownMeta];
      const data: FixedTownHubPreviewData = { tiledMap, townMeta };
      fixedHubCache.set(cacheKey, data);
      return data;
    })().finally(() => {
      if (inFlightFixedHub.get(cacheKey) === task) inFlightFixedHub.delete(cacheKey);
    });
    pending = task;
    inFlightFixedHub.set(cacheKey, task);
  }
  return raceAbort(pending, signal);
}

export function loadChapterPreviewImage(
  url: string,
  signal?: AbortSignal,
): Promise<HTMLImageElement> {
  return loadSharedWorldImage(url, {
    assetHref: (path) => path,
    signal,
    useAtlas: false,
  });
}

/**
 * Horizontal bridge wooden/stone pixel railing (matches fusion-v4 TownScene).
 * Supports openEast / openWest viewing piers and stone vs wooden bridges.
 */
export function drawHorizontalBridgeRail(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  openEast = false,
  isStone = false,
  openWest = false,
) {
  const startX = openWest ? x + 6 : x;
  const span = openEast || openWest ? w - 6 : w;
  if (span <= 4) return;
  const rect = (rx: number, ry: number, rw: number, rh: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(rx), Math.round(ry), rw, rh);
  };
  const dark = isStone ? "#5c584e" : "#5f4736";
  const top = isStone ? "#e4dcc8" : "#deb57f";
  const mid = isStone ? "#b7ad96" : "#b58657";
  const postD = isStone ? "#504c43" : "#574031";

  rect(startX, y - 5, span, 3, dark);
  rect(startX, y - 5, span, 1, top);
  rect(startX, y - 4, span, 1, mid);
  rect(startX, y - 2, span, 1, dark);

  for (let j = 0; j <= span - 3; j += 16) {
    rect(startX + j, y - 8, 3, 9, postD);
    rect(startX + j, y - 8, 3, 2, top);
    rect(startX + j + 1, y - 6, 1, 6, mid);
  }
  const endX = startX + span - 3;
  rect(endX, y - 8, 3, 9, postD);
  rect(endX, y - 8, 3, 2, top);
  rect(endX + 1, y - 6, 1, 6, mid);
}

/**
 * Integral vertical bridge deck and left/right side rails (matches fusion-v4 TownScene).
 */
export function drawVerticalBridgeDeckAndRails(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  isStone = false,
) {
  const rect = (rx: number, ry: number, rw: number, rh: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(rx), Math.round(ry), Math.round(rw), Math.round(rh));
  };
  const innerX = x + 3;
  const innerW = Math.max(8, w - 6);

  if (isStone) {
    rect(innerX, y, innerW, h, "#d8d0be");
    rect(innerX + 2, y + 4, innerW - 4, Math.max(2, h - 8), "#e1dac9");
    for (let rowY = y + 5; rowY < y + h - 5; rowY += 12) {
      const segH = Math.min(11, y + h - 5 - rowY);
      const shift = Math.floor((rowY - y) / 12) % 2 === 0 ? 0 : 4;
      rect(innerX + 7 + shift, rowY, 1, segH, "#beb5a0");
      if (innerW >= 20) rect(innerX + 16 - shift, rowY, 1, segH, "#beb5a0");
      rect(innerX + 1, rowY + segH, innerW - 2, 1, "rgba(148, 138, 118, 0.38)");
    }
    rect(innerX, y, innerW, 2, "#bab09a");
    rect(innerX, y + 2, innerW, 2, "#ece5d6");
    rect(innerX, y + h - 4, innerW, 2, "#ece5d6");
    rect(innerX, y + h - 2, innerW, 2, "#aba18c");
  } else {
    rect(innerX, y, innerW, h, "#cca06d");
    rect(innerX + 2, y + 3, innerW - 4, Math.max(2, h - 6), "#d7ad7b");
    rect(innerX + 2, y + 3, 1, Math.max(2, h - 6), "#b88958");
    rect(innerX + innerW - 3, y + 3, 1, Math.max(2, h - 6), "#b88958");
    for (let py = y + 4; py < y + h - 4; py += 4) {
      rect(innerX + 1, py, innerW - 2, 1, "#f0cb99");
      rect(innerX + 1, py + 3, innerW - 2, 1, "#b58555");
    }
    rect(innerX, y, innerW, 2, "#8f653e");
    rect(innerX, y + 2, innerW, 2, "#e8c391");
    rect(innerX, y + h - 4, innerW, 2, "#e8c391");
    rect(innerX, y + h - 2, innerW, 2, "#8f653e");
  }

  rect(innerX, y + 2, 1, h - 4, "rgba(46, 36, 26, 0.22)");
  rect(innerX + innerW - 1, y + 2, 1, h - 4, "rgba(46, 36, 26, 0.18)");

  const railDark = isStone ? "#585349" : "#594131";
  const railMid = isStone ? "#bdb39d" : "#bc8d5d";
  const railTop = isStone ? "#ebe4d5" : "#eac592";
  const postCap = isStone ? "#f5efe2" : "#f5d7a8";

  for (const rx of [x, x + w - 3]) {
    rect(rx, y, 3, h, railDark);
    rect(rx + 1, y + 1, 1, h - 2, railMid);
    rect(rx + 1, y + 1, 1, 2, railTop);
    const postOffsets = [0, Math.round((h - 6) / 2), h - 6];
    for (const off of postOffsets) {
      if (off < 0 || off > h - 5) continue;
      rect(rx, y + off, 3, 5, railDark);
      rect(rx, y + off, 3, 2, postCap);
      rect(rx + 1, y + off + 2, 1, 2, railTop);
    }
  }
}

function collectPreviewUrls(
  townMeta: ChapterTownMeta,
  manifest: AtlasManifestLike,
  includeSurround: boolean,
): { required: string[]; optional: string[] } {
  const required = new Set<string>();
  const optional = new Set<string>();

  if (manifest.tileset?.url) required.add(String(manifest.tileset.url));
  if (manifest.waterAnim?.url) required.add(String(manifest.waterAnim.url));

  for (const b of townMeta.buildings ?? []) {
    const houseUrl = b.houseKey ? manifest.houses?.[b.houseKey]?.url : undefined;
    if (houseUrl) optional.add(String(houseUrl));
    if (b.crestKey) {
      const crestUrl = manifest.props?.[b.crestKey]?.url;
      if (crestUrl) optional.add(String(crestUrl));
    }
    if (b.door?.doorKey) {
      const doorUrl = manifest.doors?.[b.door.doorKey]?.url;
      if (doorUrl) optional.add(String(doorUrl));
    }
  }
  for (const p of townMeta.props ?? []) {
    if (p.spriteKey && p.spriteKey !== "town_tiles") {
      const propUrl = manifest.props?.[p.spriteKey]?.url;
      if (propUrl) optional.add(String(propUrl));
    }
  }
  for (const a of townMeta.animProps ?? []) {
    const animUrl = manifest.anims?.[a.animKey]?.url;
    if (animUrl) optional.add(String(animUrl));
  }
  for (const cp of townMeta.customProps ?? []) {
    if (cp.texture) optional.add(String(cp.texture));
  }
  if (includeSurround) {
    for (const st of townMeta.surroundTrees ?? []) {
      const treeUrl = manifest.props?.[st.spriteKey]?.url;
      if (treeUrl) optional.add(String(treeUrl));
    }
  }

  for (const r of required) optional.delete(r);
  return { required: [...required], optional: [...optional] };
}

/**
 * Pure 2D <canvas> bird's-eye renderer for any generated (or fixed) chapter town map.
 * Uses zero Phaser/Vue/React dependencies so both frontend and admin can reuse it.
 */
export async function renderChapterMapPreview(
  canvas: HTMLCanvasElement,
  options: ChapterMapPreviewOptions,
): Promise<void> {
  const {
    tiledMap,
    townMeta,
    manifest,
    timeOfDay = "day",
    assetHref = withWorldAssetVersion,
    signal,
  } = options;
  if (signal?.aborted) throw createAbortError();

  const W = Number(townMeta.width) || tiledMap.width;
  const H = Number(townMeta.height) || tiledMap.height;
  const bounds: ChapterMapBounds = options.bounds ?? { x: 0, y: 0, width: W, height: H };
  const includeSurround =
    bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.width > W || bounds.y + bounds.height > H;

  const { required, optional } = collectPreviewUrls(townMeta, manifest, includeSurround);
  const requiredImages = await loadSharedWorldImagesBounded(required, {
    assetHref,
    signal,
    concurrency: MAX_PREVIEW_CONCURRENCY,
    ignoreErrors: false,
  });
  const optionalImages = await loadSharedWorldImagesBounded(optional, {
    assetHref,
    signal,
    concurrency: MAX_PREVIEW_CONCURRENCY,
    ignoreErrors: true,
  });
  const images = new Map<string, HTMLImageElement>(requiredImages);
  for (const [key, img] of optionalImages) {
    if (!images.has(key)) images.set(key, img);
  }

  if (signal?.aborted) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const atlasDrawable = resolveSharedDrawable(String(manifest.tileset?.url ?? ""), images);
  const waterDrawable = resolveSharedDrawable(String(manifest.waterAnim?.url ?? ""), images);
  if (!atlasDrawable) throw new Error("小镇主图集未能加载。");

  const cw = canvas.width || bounds.width * TILE;
  const ch = canvas.height || bounds.height * TILE;
  const scale = Math.min(cw / (bounds.width * TILE), ch / (bounds.height * TILE));
  const offsetX = (cw - bounds.width * TILE * scale) / 2 - bounds.x * TILE * scale;
  const offsetY = (ch - bounds.height * TILE * scale) / 2 - bounds.y * TILE * scale;

  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = timeOfDay === "night" ? "#182636" : "#638054";
  ctx.fillRect(0, 0, cw, ch);

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.imageSmoothingEnabled = false;

  const cols = Number(manifest.tileset?.columns) || 32;
  const grassIdx = Number(manifest.tileset?.single?.grass ?? 0);
  const drawAtlasTile = (idx: number, dx: number, dy: number) => {
    ctx.drawImage(
      atlasDrawable.image,
      atlasDrawable.x + (idx % cols) * TILE,
      atlasDrawable.y + Math.floor(idx / cols) * TILE,
      TILE,
      TILE,
      dx,
      dy,
      TILE,
      TILE,
    );
  };

  // 1. Grass base fill across bounds
  for (let ty = bounds.y; ty < bounds.y + bounds.height; ty += 1) {
    for (let tx = bounds.x; tx < bounds.x + bounds.width; tx += 1) {
      drawAtlasTile(grassIdx, tx * TILE, ty * TILE);
    }
  }

  const groundLayer = tiledMap.layers.find((l) => l.name === "ground")?.data ?? [];
  const detailLayer = tiledMap.layers.find((l) => l.name === "detail")?.data ?? [];
  const decoLayer = tiledMap.layers.find((l) => l.name === "decoration")?.data ?? [];

  // 2. Ground autotile layer
  for (let i = 0; i < groundLayer.length; i += 1) {
    const raw = groundLayer[i] ?? 0;
    if (!raw) continue;
    drawAtlasTile(raw - 1, (i % W) * TILE, Math.floor(i / W) * TILE);
  }

  // 3. Static frame 0 water tiles
  const waterMaskMap = manifest.waterAnim?.masks;
  if (waterDrawable && waterMaskMap) {
    for (const wc of townMeta.waterAnimCells ?? []) {
      const col = waterMaskMap[wc.kind]?.[String(wc.mask)];
      if (col === undefined) continue;
      const row = wc.kind === "pool" ? 4 : 0;
      ctx.drawImage(
        waterDrawable.image,
        waterDrawable.x + col * TILE,
        waterDrawable.y + row * TILE,
        TILE,
        TILE,
        wc.x * TILE,
        wc.y * TILE,
        TILE,
        TILE,
      );
    }
  }

  // 4. Detail and decoration tile layers
  for (const layerData of [detailLayer, decoLayer]) {
    for (let i = 0; i < layerData.length; i += 1) {
      const raw = layerData[i] ?? 0;
      if (!raw) continue;
      drawAtlasTile(raw - 1, (i % W) * TILE, Math.floor(i / W) * TILE);
    }
  }

  // 5. Building doorway limestone stepping stones
  for (const b of townMeta.buildings ?? []) {
    const dx = b.door ? b.door.x + 8 : b.spriteX;
    const dy = b.spriteY;
    const sx = Math.round(dx);
    const sy = Math.round(dy);
    ctx.fillStyle = "#978a71";
    ctx.fillRect(sx - 11, sy, 22, 4);
    ctx.fillStyle = "#d3c3a0";
    ctx.fillRect(sx - 10, sy + 1, 20, 2);
    ctx.fillStyle = "#cbb995";
    ctx.fillRect(sx - 12, sy + 4, 24, 3);
    ctx.fillStyle = "#e5d8b9";
    ctx.fillRect(sx - 11, sy + 4, 22, 1);
    ctx.fillStyle = "#9e8f76";
    ctx.fillRect(sx - 12, sy + 7, 24, 1);
  }

  // 6. Ground shadows under buildings & trees/well
  ctx.fillStyle = "rgba(42, 60, 44, 0.21)";
  for (const b of townMeta.buildings ?? []) {
    if (!b.wallBox) continue;
    ctx.beginPath();
    ctx.ellipse(
      Math.round(b.wallBox.x + b.wallBox.w / 2 + 3),
      Math.round(b.wallBox.y + b.wallBox.h + 1),
      Math.round(b.wallBox.w * 0.54),
      5.5,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  for (const p of townMeta.props ?? []) {
    if (String(p.spriteKey).startsWith("tree_") || p.spriteKey === "well_full") {
      const pm = manifest.props?.[p.spriteKey];
      if (!pm) continue;
      const rx = Math.min(20, Math.round(pm.width * 0.38));
      ctx.beginPath();
      ctx.ellipse(Math.round(p.x + 4), Math.round(p.y - 1), rx, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const resolvedCustomProps: Array<{
    drawable: ResolvedDrawableRect;
    w: number;
    h: number;
    anchorX: number;
    anchorY: number;
    drawX: number;
    drawY: number;
    depth: number;
  }> = [];
  for (const cp of townMeta.customProps ?? []) {
    const drawable = cp.texture ? resolveSharedDrawable(String(cp.texture), images) : null;
    if (!drawable) continue;
    const w = Number(cp.width) || drawable.w || TILE;
    const h = Number(cp.height) || drawable.h || TILE;
    const hasTile = typeof cp.tileX === "number" && typeof cp.tileY === "number";
    const anchorX = hasTile ? Number(cp.tileX) * TILE + 8 : Number(cp.x ?? 0) + w / 2;
    const anchorY = hasTile ? (Number(cp.tileY) + 1) * TILE : Number(cp.y ?? 0) + h;
    const drawX = Math.round(anchorX - w / 2);
    const drawY = Math.round(anchorY - h);
    resolvedCustomProps.push({
      drawable,
      w,
      h,
      anchorX,
      anchorY,
      drawX,
      drawY,
      depth: Number(cp.depthY ?? drawY + h),
    });
  }
  for (const cp of resolvedCustomProps) {
    const rx = Math.max(8, Math.min(24, Math.round(cp.w * 0.42)));
    ctx.beginPath();
    ctx.ellipse(Math.round(cp.anchorX + 2), Math.round(cp.anchorY - 1), rx, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Bridge decks & back rails
  for (const br of townMeta.bridges ?? []) {
    const isVert = br.orientation === "v" || br.style === "v";
    const isStone = br.material === "stone";
    if (isVert) {
      const bx = br.x0 * TILE;
      const by = br.y0 * TILE - 2;
      const bwPx = (br.x1 - br.x0 + 1) * TILE;
      const bhPx = (br.y1 - br.y0 + 1) * TILE + 4;
      drawVerticalBridgeDeckAndRails(ctx, bx, by, bwPx, bhPx, isStone);
    } else {
      const bx = br.x0 * TILE;
      const by = br.y0 * TILE + 2;
      const bwPx = (br.x1 - br.x0 + 1) * TILE;
      const bhDeck = (br.y1 - br.y0 + 1) * TILE - 2;
      const sillDark = isStone ? "#8a816f" : "#8b633d";
      const sillLight = isStone ? "#e2dac8" : "#e4be8b";
      if (!br.openWest) {
        ctx.fillStyle = sillDark;
        ctx.fillRect(bx - 2, br.y0 * TILE + 1, 3, bhDeck);
        ctx.fillStyle = sillLight;
        ctx.fillRect(bx - 1, br.y0 * TILE + 2, 2, bhDeck - 2);
      }
      if (!br.openEast) {
        ctx.fillStyle = sillDark;
        ctx.fillRect(bx + bwPx - 1, br.y0 * TILE + 1, 3, bhDeck);
        ctx.fillStyle = sillLight;
        ctx.fillRect(bx + bwPx - 1, br.y0 * TILE + 2, 2, bhDeck - 2);
      }
      drawHorizontalBridgeRail(
        ctx,
        bx - (br.openWest ? 0 : 2),
        by,
        bwPx + (br.openWest ? 0 : 2) + (br.openEast ? 0 : 2),
        Boolean(br.openEast),
        isStone,
        Boolean(br.openWest),
      );
    }
  }

  // 8. Y-sorted entities: surround trees, buildings, props, animProps, bridge front rails
  type DrawItem = { depth: number; draw: () => void };
  const drawables: DrawItem[] = [];

  if (includeSurround) {
    for (const st of townMeta.surroundTrees ?? []) {
      const pm = manifest.props?.[st.spriteKey];
      const drawable = pm?.url ? resolveSharedDrawable(String(pm.url), images) : null;
      if (!drawable || !pm) continue;
      const sw = drawable.w || pm.width;
      const sh = drawable.h || pm.height;
      drawables.push({
        depth: st.y - 500,
        draw: () => {
          ctx.drawImage(
            drawable.image,
            drawable.x,
            drawable.y,
            sw,
            sh,
            Math.round(st.x - pm.width / 2),
            Math.round(st.y - pm.height),
            pm.width,
            pm.height,
          );
        },
      });
    }
  }

  for (const b of townMeta.buildings ?? []) {
    const hm = b.houseKey ? manifest.houses?.[b.houseKey] : undefined;
    const houseDrawable = hm?.url ? resolveSharedDrawable(String(hm.url), images) : null;
    if (!houseDrawable || !hm) continue;
    const hsw = houseDrawable.w || hm.width;
    const hsh = houseDrawable.h || hm.height;
    drawables.push({
      depth: Number(b.spriteY),
      draw: () => {
        ctx.drawImage(
          houseDrawable.image,
          houseDrawable.x,
          houseDrawable.y,
          hsw,
          hsh,
          Math.round(b.spriteX - hm.width / 2),
          Math.round(b.spriteY - hm.height),
          hm.width,
          hm.height,
        );
        if (b.door?.doorKey) {
          const dm = manifest.doors?.[b.door.doorKey];
          const doorDrawable = dm?.url ? resolveSharedDrawable(String(dm.url), images) : null;
          if (doorDrawable && dm) {
            ctx.drawImage(
              doorDrawable.image,
              doorDrawable.x,
              doorDrawable.y,
              dm.frameWidth,
              dm.frameHeight,
              Math.round(b.door.x),
              Math.round(b.door.y),
              dm.frameWidth,
              dm.frameHeight,
            );
          }
        }
        if (b.crestKey) {
          const cm = manifest.props?.[b.crestKey];
          const crestDrawable = cm?.url ? resolveSharedDrawable(String(cm.url), images) : null;
          if (crestDrawable && cm) {
            const csw = crestDrawable.w || cm.width;
            const csh = crestDrawable.h || cm.height;
            ctx.drawImage(
              crestDrawable.image,
              crestDrawable.x,
              crestDrawable.y,
              csw,
              csh,
              Math.round(b.spriteX - cm.width / 2),
              Math.round(b.spriteY + (b.crestOffY ?? -30) - cm.height),
              cm.width,
              cm.height,
            );
          }
        }
      },
    });
  }

  for (const p of townMeta.props ?? []) {
    if (p.spriteKey === "town_tiles" && typeof p.tileFrame === "number") {
      const tileIdx = p.tileFrame;
      drawables.push({
        depth: Number(p.depthY ?? p.y),
        draw: () => {
          drawAtlasTile(tileIdx, Math.round(p.x - 8), Math.round(p.y - 16));
        },
      });
      continue;
    }
    const pm = manifest.props?.[p.spriteKey];
    const drawable = pm?.url ? resolveSharedDrawable(String(pm.url), images) : null;
    if (!drawable || !pm) continue;
    const sw = drawable.w || pm.width;
    const sh = drawable.h || pm.height;
    drawables.push({
      depth: Number(p.depthY ?? p.y),
      draw: () => {
        if (p.id === "teleport_shrine" || p.id === "market_shrine") {
          const sy = p.y - 2;
          ctx.save();
          ctx.fillStyle = "rgba(53, 105, 103, 0.45)";
          ctx.strokeStyle = "#8be4f5";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(p.x, sy, 11, 4.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        ctx.drawImage(
          drawable.image,
          drawable.x,
          drawable.y,
          sw,
          sh,
          Math.round(p.x - pm.width / 2),
          Math.round(p.y - pm.height),
          pm.width,
          pm.height,
        );
      },
    });
  }

  for (const a of townMeta.animProps ?? []) {
    const am = manifest.anims?.[a.animKey];
    const drawable = am?.url ? resolveSharedDrawable(String(am.url), images) : null;
    if (!drawable || !am) continue;
    const frameIndex = a.animKey === "campfire" ? 6 : 0;
    const amCols = Number(am.cols) || Math.max(1, Math.floor(am.width / am.frameWidth));
    const sx = drawable.x + (frameIndex % amCols) * am.frameWidth;
    const sy = drawable.y + Math.floor(frameIndex / amCols) * am.frameHeight;
    drawables.push({
      depth: Number(a.depthY ?? a.y),
      draw: () => {
        ctx.save();
        if (a.kind === "water_fx") ctx.globalAlpha = 0.62;
        ctx.drawImage(
          drawable.image,
          sx,
          sy,
          am.frameWidth,
          am.frameHeight,
          Math.round(a.x - am.frameWidth / 2),
          Math.round(a.y - am.frameHeight),
          am.frameWidth,
          am.frameHeight,
        );
        ctx.restore();
      },
    });
  }

  for (const cp of resolvedCustomProps) {
    drawables.push({
      depth: cp.depth,
      draw: () => {
        const sw = cp.drawable.w || cp.w;
        const sh = cp.drawable.h || cp.h;
        ctx.drawImage(
          cp.drawable.image,
          cp.drawable.x,
          cp.drawable.y,
          sw,
          sh,
          cp.drawX,
          cp.drawY,
          cp.w,
          cp.h,
        );
      },
    });
  }

  for (const br of townMeta.bridges ?? []) {
    const isVert = br.orientation === "v" || br.style === "v";
    if (isVert) continue;
    const padW = br.openWest ? 0 : 2;
    const padE = br.openEast ? 0 : 2;
    const bwPx = (br.x1 - br.x0 + 1) * TILE + padW + padE;
    const worldX = br.x0 * TILE - padW;
    const worldBottomY = (br.y1 + 1) * TILE + 1;
    drawables.push({
      depth: worldBottomY + 1,
      draw: () => {
        drawHorizontalBridgeRail(
          ctx,
          worldX,
          worldBottomY - 2,
          bwPx,
          Boolean(br.openEast),
          br.material === "stone",
          Boolean(br.openWest),
        );
      },
    });
  }

  drawables.sort((a, b) => a.depth - b.depth);
  for (const item of drawables) item.draw();

  // 9. Optional night lighting: shared two-layer carved cutout + soft ground pools + crisp emitter cores
  if (timeOfDay === "night") {
    const bx = bounds.x * TILE;
    const by = bounds.y * TILE;
    const bw = bounds.width * TILE;
    const bh = bounds.height * TILE;

    const drawElliptical = (
      x: number,
      y: number,
      rx: number,
      ry: number,
      stops: [number, string][],
      blend: GlobalCompositeOperation = "screen",
    ) => {
      if (rx <= 0.5 || ry <= 0.5) return;
      ctx.save();
      ctx.globalCompositeOperation = blend;
      ctx.translate(x, y);
      if (rx !== ry) ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, 0.3, 0, 0, rx);
      for (const [offset, color] of stops) grad.addColorStop(offset, color);
      ctx.fillStyle = grad;
      ctx.fillRect(-rx, -rx, rx * 2, rx * 2);
      ctx.restore();
    };

    const allWindows: NightWindowInput[] = (townMeta.buildings ?? []).flatMap(
      (b: { windows?: NightWindowInput[] }) => b.windows ?? [],
    );
    const allLights: NightLightInput[] = townMeta.lights ?? [];

    // Layer A: uniform moonlit base veil
    ctx.fillStyle = NIGHT_BASE_VEIL_RGBA;
    ctx.fillRect(bx, by, bw, bh);

    // Layer B: carved shadow cutout lifted around lamps & windows
    const cutoutCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const cutoutScale = 0.5;
    const vctx = cutoutCanvas ? cutoutCanvas.getContext("2d") : null;
    if (cutoutCanvas && vctx) {
      cutoutCanvas.width = Math.max(1, Math.ceil(bw * cutoutScale));
      cutoutCanvas.height = Math.max(1, Math.ceil(bh * cutoutScale));
      vctx.fillStyle = `rgba(14, 30, 62, ${NIGHT_SHADOW_CUTOUT_ALPHA})`;
      vctx.fillRect(0, 0, cutoutCanvas.width, cutoutCanvas.height);
      vctx.globalCompositeOperation = "destination-out";

      const cutouts = computeShadowCutouts(allLights, allWindows);
      for (const hole of cutouts.lights) {
        const cx = (hole.x - bx) * cutoutScale;
        const cy = (hole.y - by) * cutoutScale;
        const r = Math.max(1, hole.radius * cutoutScale);
        const grad = vctx.createRadialGradient(cx, cy, 0.5, cx, cy, r);
        grad.addColorStop(0, `rgba(0, 0, 0, ${hole.peak})`);
        grad.addColorStop(0.45, `rgba(0, 0, 0, ${hole.peak * 0.56})`);
        grad.addColorStop(0.78, `rgba(0, 0, 0, ${hole.peak * 0.18})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        vctx.fillStyle = grad;
        vctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      for (const hole of cutouts.windows) {
        const cx = (hole.x - bx) * cutoutScale;
        const cy = (hole.y - by) * cutoutScale;
        const r = Math.max(1, hole.radius * cutoutScale);
        const grad = vctx.createRadialGradient(cx, cy, 0.5, cx, cy, r);
        grad.addColorStop(0, `rgba(0, 0, 0, ${hole.peak})`);
        grad.addColorStop(0.55, `rgba(0, 0, 0, ${hole.peak * 0.42})`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        vctx.fillStyle = grad;
        vctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      vctx.globalCompositeOperation = "source-over";
      ctx.drawImage(cutoutCanvas, bx, by, bw, bh);
    } else {
      ctx.fillStyle = "rgba(14, 30, 62, 0.14)";
      ctx.fillRect(bx, by, bw, bh);
    }

    // Warm windows (amber glass + gentle sill spill)
    for (const win of allWindows) {
      ctx.fillStyle = "rgba(246, 194, 92, 0.78)";
      ctx.fillRect(win.x, win.y, win.w, win.h);
      ctx.fillStyle = "rgba(255, 240, 190, 0.86)";
      ctx.fillRect(win.x + 1, win.y + 1, Math.max(1, win.w - 2), Math.max(1, win.h - 2));
      drawElliptical(win.x + win.w / 2, win.y + win.h / 2 + 2, 22, 22, [
        [0, "rgba(255, 202, 108, 0.17)"],
        [0.48, "rgba(242, 174, 78, 0.07)"],
        [1, "rgba(242, 174, 78, 0)"],
      ]);
    }

    const doubleLampProps = collectDoubleLampProps(townMeta.props);

    // Wide soft ground pools + crisp physical emitter cores (shared spec with Phaser runtime)
    for (const light of allLights) {
      const spec = resolveLightRenderSpec(light, isDoubleHeadedLamp(light, doubleLampProps));
      if (spec.intensity <= 0) continue;

      const { pool } = spec;
      const poolStops: [number, string][] =
        pool.kind === "arcane"
          ? [
              [0, `rgba(62, 218, 255, ${pool.alphaScale * 0.92})`],
              [0.42, `rgba(42, 186, 230, ${pool.alphaScale * 0.42})`],
              [0.78, `rgba(32, 148, 198, ${pool.alphaScale * 0.11})`],
              [1, "rgba(32, 148, 198, 0)"],
            ]
          : pool.kind === "fire"
            ? [
                [0, `rgba(255, 138, 38, ${pool.alphaScale * 0.92})`],
                [0.42, `rgba(238, 102, 28, ${pool.alphaScale * 0.42})`],
                [0.78, `rgba(204, 78, 22, ${pool.alphaScale * 0.13})`],
                [1, "rgba(204, 78, 22, 0)"],
              ]
            : [
                [0, `rgba(255, 186, 72, ${pool.alphaScale * 0.9})`],
                [0.45, `rgba(244, 156, 52, ${pool.alphaScale * 0.4})`],
                [0.78, `rgba(222, 132, 42, ${pool.alphaScale * 0.12})`],
                [1, "rgba(222, 132, 42, 0)"],
              ];
      drawElliptical(pool.x, pool.y, pool.radius, pool.radius, poolStops, "screen");

      for (const em of spec.emitters) {
        if (em.alphaScale <= 0) continue;
        const [r, g, b] = em.rgb;
        const peak = em.alphaScale * (em.role === "core" ? 0.94 : 0.92);
        const midStop = em.role === "core" ? 0.55 : 0.5;
        const mid = em.alphaScale * (em.role === "core" ? 0.42 : 0.4);
        drawElliptical(
          em.x,
          em.y,
          em.rx,
          em.ry,
          [
            [0, `rgba(${r}, ${g}, ${b}, ${peak})`],
            [midStop, `rgba(${r}, ${g}, ${b}, ${mid})`],
            [1, `rgba(${r}, ${g}, ${b}, 0)`],
          ],
          em.blend,
        );
      }
    }
  }

  ctx.restore();
}
