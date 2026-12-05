import type { SeasonSpec } from "./seasons";
import type { Vec2 } from "./vectors";

export interface WindField {
  mode: "linear" | "vortex-in" | "vortex-out" | "rain";
  vec: Vec2;
  cx: number;
  cy: number;
  speed: number;
  w?: number;
  h?: number;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LAYER_SPEED_SCALE = [0.72, 1.0, 1.35] as const;
const TWO_PI = Math.PI * 2;
const BOUND_MARGIN = 64;

export class ParticlePool {
  readonly capacity: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly phase: Float32Array;
  readonly kind: Uint8Array;
  readonly layer: Uint8Array;
  readonly alive: Uint8Array;
  readonly season: Uint8Array;
  liveCount = 0;

  private readonly freeStack: Int32Array;
  private freeTop: number;

  constructor(capacity = 160) {
    const cap = Math.max(1, Math.trunc(capacity));
    this.capacity = cap;
    this.x = new Float32Array(cap);
    this.y = new Float32Array(cap);
    this.vx = new Float32Array(cap);
    this.vy = new Float32Array(cap);
    this.age = new Float32Array(cap);
    this.life = new Float32Array(cap);
    this.phase = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
    this.layer = new Uint8Array(cap);
    this.alive = new Uint8Array(cap);
    this.season = new Uint8Array(cap);
    this.freeStack = new Int32Array(cap);
    this.freeTop = cap;
    for (let i = 0; i < cap; i++) {
      this.freeStack[i] = cap - 1 - i;
    }
  }

  private recycle(index: number) {
    if (this.alive[index] === 0) return;
    this.alive[index] = 0;
    this.liveCount -= 1;
    this.freeStack[this.freeTop++] = index;
  }

  spawn(
    seasonIdx: number,
    kindIdx: number,
    layer: number,
    x: number,
    y: number,
    vx: number,
    vy: number,
    lifeMs: number,
    phase: number,
  ): number {
    if (this.freeTop <= 0) return -1;
    const idx = this.freeStack[--this.freeTop]!;
    this.season[idx] = seasonIdx;
    this.kind[idx] = kindIdx;
    this.layer[idx] = layer;
    this.x[idx] = x;
    this.y[idx] = y;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.age[idx] = 0;
    this.life[idx] = lifeMs;
    this.phase[idx] = phase;
    this.alive[idx] = 1;
    this.liveCount += 1;
    return idx;
  }

  update(dtMs: number, field: WindField, seasons: readonly SeasonSpec[]): void {
    if (dtMs <= 0 || this.liveCount === 0) return;
    const dt = dtMs * 0.001;
    const maxW = field.w ?? Math.max(640, field.cx * 2);
    const maxH = field.h ?? Math.max(360, field.cy * 2);
    const minX = -BOUND_MARGIN;
    const maxX = maxW + BOUND_MARGIN;
    const minY = -BOUND_MARGIN;
    const maxY = maxH + BOUND_MARGIN;
    const mode = field.mode;
    const fvx = field.vec.x;
    const fvy = field.vec.y;
    const perpX = -fvy;
    const perpY = fvx;
    const cx = field.cx;
    const cy = field.cy;
    const speed = field.speed;

    for (let i = 0; i < this.capacity; i++) {
      if (this.alive[i] === 0) continue;
      const nextAge = this.age[i]! + dtMs;
      if (nextAge >= this.life[i]!) {
        this.recycle(i);
        continue;
      }
      this.age[i] = nextAge;

      const seasonSpec = seasons[this.season[i]!];
      const kindSpec = seasonSpec?.kinds[this.kind[i]!];
      const windScale = seasonSpec ? seasonSpec.windScale : 1;
      const speedScale = kindSpec ? kindSpec.speedScale : 1;
      const gravity = kindSpec ? kindSpec.gravity : 0;
      const flutterPx = kindSpec ? kindSpec.flutterPx : 0;
      const flutterHz = kindSpec ? kindSpec.flutterHz : 0;
      const layerIdx = this.layer[i]!;
      const layerScale = LAYER_SPEED_SCALE[layerIdx] ?? 1;

      let nx = this.x[i]!;
      let ny = this.y[i]!;

      if (mode === "vortex-in") {
        const rx = nx - cx;
        const ry = ny - cy;
        const r = Math.hypot(rx, ry);
        if (r < 2) {
          this.recycle(i);
          continue;
        }
        const ph = this.phase[i]!;
        const omega = 6 + (ph - Math.floor(ph)) * 3;
        const dTheta = omega * dt;
        const cosT = Math.cos(dTheta);
        const sinT = Math.sin(dTheta);
        const shrink = Math.exp(-3.6 * windScale * dt);
        nx = cx + (rx * cosT - ry * sinT) * shrink;
        ny = cy + (rx * sinT + ry * cosT) * shrink;
      } else if (mode === "vortex-out") {
        let rx = nx - cx;
        let ry = ny - cy;
        let r = Math.hypot(rx, ry);
        const ph = this.phase[i]!;
        if (r < 1) {
          rx = Math.cos(ph * TWO_PI);
          ry = Math.sin(ph * TWO_PI);
          r = 1;
        }
        const omega = (5 + (ph - Math.floor(ph)) * 3) * Math.exp(-nextAge / 350);
        const dTheta = omega * dt;
        const cosT = Math.cos(dTheta);
        const sinT = Math.sin(dTheta);
        const rNext = r + (speed * windScale * speedScale * layerScale + r * 2.2) * dt;
        const scale = rNext / r;
        nx = cx + (rx * cosT - ry * sinT) * scale;
        ny = cy + (rx * sinT + ry * cosT) * scale;
      } else {
        const pvy = this.vy[i]! + gravity * dt;
        this.vy[i] = pvy;
        const effSpeed = speed * windScale * speedScale;
        nx += (this.vx[i]! + fvx * effSpeed) * layerScale * dt;
        ny += (pvy + fvy * effSpeed) * layerScale * dt;
        if (flutterPx > 0 && flutterHz > 0) {
          const flutterVel =
            flutterPx *
            TWO_PI *
            flutterHz *
            Math.cos(TWO_PI * flutterHz * (nextAge * 0.001) + this.phase[i]!);
          nx += perpX * flutterVel * dt;
          ny += perpY * flutterVel * dt;
        }
      }

      if (nx < minX || nx > maxX || ny < minY || ny > maxY) {
        this.recycle(i);
        continue;
      }
      this.x[i] = nx;
      this.y[i] = ny;
    }
  }

  cull(
    predicate: (x: number, y: number) => boolean,
    onlySeasonIdx?: number,
  ): void {
    if (this.liveCount === 0) return;
    for (let i = 0; i < this.capacity; i++) {
      if (this.alive[i] === 0) continue;
      if (onlySeasonIdx !== undefined && this.season[i] !== onlySeasonIdx) {
        continue;
      }
      if (predicate(this.x[i]!, this.y[i]!)) {
        this.recycle(i);
      }
    }
  }

  trimTo(maxLive: number): void {
    if (this.liveCount <= maxLive) return;
    let keep = Math.max(0, maxLive);
    for (let i = 0; i < this.capacity; i++) {
      if (this.alive[i] === 0) continue;
      if (keep > 0) {
        keep -= 1;
      } else {
        this.recycle(i);
      }
    }
  }

  clear(): void {
    this.alive.fill(0);
    this.liveCount = 0;
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeStack[i] = this.capacity - 1 - i;
    }
  }
}
