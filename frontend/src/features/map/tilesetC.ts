import {
  BAYER4,
  PAL_TIERS,
  TOWN_THEME_PALETTES,
  drawAscii,
  packHex,
} from "./palette";
import type { RegionThemeId } from "./types";

export const TILE_ID = {
  GRASS_0: 0,
  GRASS_1: 1,
  GRASS_2: 2,
  FOREST: 3,
  SAKURA: 4,
  STAR_FOREST: 5,
  WATER: 6,
  WATER_DEEP: 7,
  SAND: 8,
  HILL: 9,
  MTN: 10,
  SNOW_MTN: 11,
  WHEAT: 12,
  SPROUT: 13,
  SOIL: 14,
  PLAZA: 15,
  BOARDWALK: 16,
  WATERFALL: 17,
  COUNT: 18,
} as const;

export interface TileSetCBank {
  A: Uint32Array[][];
  B: Uint32Array[][];
}

export interface CanopySprite {
  size: number;
  buf: Uint32Array;
}

let cachedTileSetC: TileSetCBank | null = null;
let cachedTreeBank: Record<RegionThemeId, CanopySprite[]> | null = null;

function makeTile(fn: (b: Uint32Array) => void): Uint32Array {
  const b = new Uint32Array(64);
  fn(b);
  return b;
}

export function getTileSetC(): TileSetCBank {
  if (cachedTileSetC) return cachedTileSetC;
  const setsA: Uint32Array[][] = [];
  const setsB: Uint32Array[][] = [];

  for (let tier = 0; tier < 6; tier++) {
    const P = PAL_TIERS[tier]!;
    const arrA: Uint32Array[] = new Array(TILE_ID.COUNT);
    const arrB: Uint32Array[] = new Array(TILE_ID.COUNT);

    arrA[TILE_ID.GRASS_0] = makeTile((b) => {
      b.fill(P.grassMid);
      b[1 * 8 + 2] = P.grassHi;
      b[1 * 8 + 3] = P.grassHi;
      b[5 * 8 + 5] = P.grassHi;
      b[6 * 8 + 1] = P.grassDk;
    });

    arrA[TILE_ID.GRASS_1] = makeTile((b) => {
      b.fill(P.grassHi);
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          if (((x + y) & 3) === 0 && (x & 1)) b[y * 8 + x] = P.grassMid;
        }
      }
      b[3 * 8 + 2] = P.grassDk;
      b[2 * 8 + 3] = P.grassDk;
      b[6 * 8 + 6] = P.grassMid;
    });

    arrA[TILE_ID.GRASS_2] = makeTile((b) => {
      b.fill(P.grassDk);
      b[1 * 8 + 1] = P.grassMid;
      b[1 * 8 + 2] = P.grassMid;
      b[4 * 8 + 4] = P.grassMid;
      b[4 * 8 + 5] = P.grassHi;
      b[6 * 8 + 2] = P.grassMid;
    });

    arrA[TILE_ID.FOREST] = makeTile((b) => {
      b.fill(P.forestMid);
      drawAscii(
        b,
        8,
        8,
        0,
        0,
        [
          "mrrrrmdd",
          "rhhhhhmd",
          "hhhhhmmd",
          "hhmmmmdd",
          "mmrrmmdd",
          "mrhhhddd",
          "mhhmmddd",
          "dddddddd",
        ],
        { r: P.canopyRim, h: P.forestHi, m: P.forestMid, d: P.forestDk },
      );
    });

    arrA[TILE_ID.SAKURA] = makeTile((b) => {
      b.fill(P.sakuraDk);
      drawAscii(
        b,
        8,
        8,
        0,
        0,
        [
          "dhhhhddd",
          "hhhhhhdd",
          "hhdhhhdd",
          "hhhhdddd",
          "ddhhhhdd",
          "dhhhhhdd",
          "dhhhdddd",
          "dddddddd",
        ],
        { h: P.sakuraHi, d: P.sakuraDk },
      );
    });

    arrA[TILE_ID.STAR_FOREST] = makeTile((b) => {
      b.fill(P.starDk);
      drawAscii(
        b,
        8,
        8,
        0,
        0,
        [
          "dhhhhddd",
          "hhhhhhdd",
          "hhdhhhdd",
          "hhhhdddd",
          "ddhhhhdd",
          "dhhhhhdd",
          "dhhhdddd",
          "dddddddd",
        ],
        { h: P.starHi, d: P.starDk },
      );
    });

    arrA[TILE_ID.WATER] = makeTile((b) => {
      b.fill(P.waterMid);
      b[1 * 8 + 1] = P.waterHi;
      b[1 * 8 + 2] = P.waterHi;
      b[1 * 8 + 3] = P.waterHi;
      b[5 * 8 + 4] = P.waterHi;
      b[5 * 8 + 5] = P.waterHi;
      b[3 * 8 + 6] = P.waterDk;
      b[7 * 8 + 1] = P.waterDk;
    });
    arrB[TILE_ID.WATER] = makeTile((b) => {
      b.fill(P.waterMid);
      b[1 * 8 + 2] = P.waterHi;
      b[1 * 8 + 3] = P.waterHi;
      b[1 * 8 + 4] = P.waterHi;
      b[5 * 8 + 3] = P.waterHi;
      b[5 * 8 + 4] = P.waterHi;
      b[3 * 8 + 5] = P.waterDk;
      b[7 * 8 + 2] = P.waterDk;
    });

    arrA[TILE_ID.WATER_DEEP] = makeTile((b) => {
      b.fill(P.waterDk);
      b[2 * 8 + 1] = P.waterMid;
      b[2 * 8 + 2] = P.waterMid;
      b[6 * 8 + 4] = P.waterMid;
      b[6 * 8 + 5] = P.waterMid;
    });
    arrB[TILE_ID.WATER_DEEP] = makeTile((b) => {
      b.fill(P.waterDk);
      b[2 * 8 + 2] = P.waterMid;
      b[2 * 8 + 3] = P.waterMid;
      b[6 * 8 + 3] = P.waterMid;
      b[6 * 8 + 4] = P.waterMid;
    });

    arrA[TILE_ID.SAND] = makeTile((b) => {
      b.fill(P.sandHi);
      b[1 * 8 + 5] = P.sandDk;
      b[3 * 8 + 2] = P.sandDk;
      b[6 * 8 + 6] = P.sandDk;
      b[5 * 8 + 1] = P.sandDk;
    });

    arrA[TILE_ID.HILL] = makeTile((b) => {
      b.fill(P.grassMid);
      drawAscii(
        b,
        8,
        8,
        0,
        0,
        [
          "..hhhh..",
          ".hhmmmm.",
          "hhmmmddd",
          "hmmmmddd",
          "mmmddddd",
          "mmdddddd",
          ".dddddd.",
          "gggggggg",
        ],
        { h: P.hillHi, m: P.hillMid, d: P.hillDk, g: P.grassDk },
      );
    });

    arrA[TILE_ID.MTN] = makeTile((b) => {
      b.fill(P.hillDk);
      drawAscii(
        b,
        8,
        8,
        0,
        0,
        [
          "...hh...",
          "..hhmm..",
          ".hhmmmd.",
          "hhmmmddd",
          "hmmmmddd",
          "mmmddddd",
          "mmdddddd",
          "dddddddd",
        ],
        { h: P.hillHi, m: P.hillMid, d: P.hillDk },
      );
    });

    arrA[TILE_ID.SNOW_MTN] = makeTile((b) => {
      b.fill(P.hillDk);
      drawAscii(
        b,
        8,
        8,
        0,
        0,
        [
          "...ss...",
          "..ssss..",
          ".sshhss.",
          "hhmmmddd",
          "hmmmmddd",
          "mmmddddd",
          "mmdddddd",
          "dddddddd",
        ],
        { s: P.snow, h: P.hillHi, m: P.hillMid, d: P.hillDk },
      );
    });

    arrA[TILE_ID.WHEAT] = makeTile((b) => {
      b.fill(P.wheat);
      for (let y = 0; y < 8; y += 2) {
        for (let x = 0; x < 8; x++) {
          if ((x + y) & 1) b[y * 8 + x] = P.sandHi;
        }
      }
      for (let x = 0; x < 8; x++) b[7 * 8 + x] = P.soil;
    });

    arrA[TILE_ID.SPROUT] = makeTile((b) => {
      b.fill(P.soil);
      for (let y = 1; y < 8; y += 2) {
        for (let x = 1; x < 7; x += 2) {
          b[y * 8 + x] = P.sprout;
          b[(y - 1) * 8 + x] = P.grassHi;
        }
      }
    });

    arrA[TILE_ID.SOIL] = makeTile((b) => {
      b.fill(P.soil);
      for (let y = 1; y < 8; y += 2) {
        for (let x = 0; x < 8; x++) b[y * 8 + x] = P.hillDk;
      }
    });

    arrA[TILE_ID.PLAZA] = makeTile((b) => {
      b.fill(P.plazaHi);
      for (let x = 0; x < 8; x++) {
        b[0 * 8 + x] = P.plazaDk;
        b[4 * 8 + x] = P.plazaDk;
      }
      for (let y = 0; y < 4; y++) b[y * 8 + 0] = P.plazaDk;
      for (let y = 4; y < 8; y++) b[y * 8 + 4] = P.plazaDk;
    });

    arrA[TILE_ID.BOARDWALK] = makeTile((b) => {
      b.fill(P.waterMid);
      for (let y = 2; y <= 5; y++) {
        for (let x = 0; x < 8; x++) {
          b[y * 8 + x] = x & 1 ? P.woodHi : P.woodDk;
        }
      }
      for (let x = 0; x < 8; x++) {
        b[1 * 8 + x] = P.woodDk;
        b[6 * 8 + x] = P.woodDk;
      }
    });

    arrA[TILE_ID.WATERFALL] = makeTile((b) => {
      b.fill(P.hillMid);
      for (let y = 0; y < 8; y++) {
        b[y * 8 + 2] = P.waterHi;
        b[y * 8 + 3] = y & 1 ? P.foam : P.waterHi;
        b[y * 8 + 4] = y & 1 ? P.waterHi : P.foam;
        b[y * 8 + 5] = P.waterMid;
      }
      b[7 * 8 + 2] = P.foam;
      b[7 * 8 + 5] = P.foam;
    });
    arrB[TILE_ID.WATERFALL] = makeTile((b) => {
      b.fill(P.hillMid);
      for (let y = 0; y < 8; y++) {
        b[y * 8 + 2] = P.waterMid;
        b[y * 8 + 3] = y & 1 ? P.waterHi : P.foam;
        b[y * 8 + 4] = y & 1 ? P.foam : P.waterHi;
        b[y * 8 + 5] = P.waterHi;
      }
      b[6 * 8 + 2] = P.foam;
      b[7 * 8 + 3] = P.foam;
      b[7 * 8 + 4] = P.foam;
    });

    for (let i = 0; i < TILE_ID.COUNT; i++) {
      if (!arrB[i]) arrB[i] = arrA[i]!;
    }
    setsA.push(arrA);
    setsB.push(arrB);
  }

  cachedTileSetC = { A: setsA, B: setsB };
  return cachedTileSetC;
}

function makeCanopySprite(
  size: number,
  colors: readonly [string, string, string, string],
  isPine: boolean,
  accentCol: string | null,
): CanopySprite {
  const buf = new Uint32Array(size * size);
  const hi = packHex(colors[0]);
  const mid = packHex(colors[1]);
  const dk = packHex(colors[2]);
  const out = packHex(colors[3]);
  const acc = accentCol ? packHex(accentCol) : 0;
  const cx = (size - 1) * 0.5;
  const cy = size * 0.44;
  const rx = size * 0.43;
  const ry = size * 0.39;

  const mask = new Uint8Array(size * size);
  for (let y = 1; y < size - 2; y++) {
    for (let x = 1; x < size - 1; x++) {
      let inside = false;
      if (isPine) {
        const ny = y / (size - 3);
        const tier = (ny * 3) % 1;
        const halfW = (0.14 + ny * 0.34 + tier * 0.14) * size;
        if (Math.abs(x - cx) <= halfW && y >= 1 && y < size - 3) inside = true;
      } else {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const mainD = dx * dx + dy * dy;
        const l1 =
          ((x - (cx - rx * 0.42)) / (rx * 0.55)) ** 2 +
          ((y - (cy + ry * 0.12)) / (ry * 0.55)) ** 2;
        const l2 =
          ((x - (cx + rx * 0.42)) / (rx * 0.55)) ** 2 +
          ((y - (cy + ry * 0.08)) / (ry * 0.55)) ** 2;
        const l3 =
          ((x - cx) / (rx * 0.62)) ** 2 + ((y - (cy - ry * 0.32)) / (ry * 0.52)) ** 2;
        if (mainD <= 0.92 || l1 <= 0.85 || l2 <= 0.85 || l3 <= 0.88) inside = true;
      }
      if (inside) mask[y * size + x] = 1;
    }
  }

  const trunkW = Math.max(2, Math.round(size * 0.16));
  const tx0 = Math.floor(cx - trunkW / 2);
  const trunkCol = packHex("#6b4c33");
  const trunkOut = packHex("#3e2a1b");
  for (let y = size - 4; y < size - 1; y++) {
    for (let x = tx0; x < tx0 + trunkW; x++) {
      buf[y * size + x] = x === tx0 || x === tx0 + trunkW - 1 ? trunkOut : trunkCol;
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      if (!mask[idx]) continue;
      const isBorder =
        x === 0 ||
        y === 0 ||
        x === size - 1 ||
        y === size - 1 ||
        !mask[idx - 1] ||
        !mask[idx + 1] ||
        !mask[idx - size] ||
        !mask[idx + size];
      if (isBorder) {
        buf[idx] = out;
      } else {
        const light = ((cx - x) * 0.35 + (cy - y) * 0.85) / (size * 0.5);
        const b = (BAYER4[((y & 3) << 2) | (x & 3)]! - 7.5) / 16;
        if (light + b * 0.45 > 0.25) buf[idx] = hi;
        else if (light + b * 0.45 > -0.25) buf[idx] = mid;
        else buf[idx] = dk;
        if (acc && (x * 7 + y * 13) % 29 === 0 && y < size - 5) buf[idx] = acc;
      }
    }
  }
  return { size, buf };
}

export function getTreeBank(): Record<RegionThemeId, CanopySprite[]> {
  if (cachedTreeBank) return cachedTreeBank;
  const bank = {} as Record<RegionThemeId, CanopySprite[]>;
  const sizes = [16, 24, 32] as const;

  for (const tid of Object.keys(TOWN_THEME_PALETTES) as RegionThemeId[]) {
    const spec = TOWN_THEME_PALETTES[tid];
    const variants: CanopySprite[] = [];
    for (const s of sizes) {
      if (tid === "fixed_hub" && spec.pineHex) {
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
        variants.push(makeCanopySprite(s, spec.pineHex, true, null));
      } else if (tid === "spring_academy" && spec.sakuraHex) {
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
        variants.push(makeCanopySprite(s, spec.sakuraHex, false, "#f8d8ea"));
      } else if (tid === "cascade_foothills") {
        variants.push(makeCanopySprite(s, spec.canopyHex, true, null));
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
      } else if (tid === "pastoral_harvest") {
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
        variants.push(makeCanopySprite(s, spec.canopyHex, false, spec.fruitHex ?? null));
      } else if (tid === "starlit_woods") {
        variants.push(makeCanopySprite(s, spec.canopyHex, true, spec.crysHex?.[0] ?? null));
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
      } else {
        variants.push(makeCanopySprite(s, spec.canopyHex, false, null));
      }
    }
    bank[tid] = variants;
  }

  cachedTreeBank = bank;
  return cachedTreeBank;
}
