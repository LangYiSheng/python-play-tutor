import { mulberry32, ParticlePool, type WindField } from "./particles";
import {
  SEASONS,
  SEASON_INDEX,
  SEASON_LIST,
  type SeasonKey,
} from "./seasons";
import {
  logicalSize,
  planRollback,
  type CoverShape,
  type EnterPlan,
  type ExitPlan,
  type ScreenPt,
  type Tempo,
  type Viewport,
} from "./timeline";
import { OUTWARD, type Vec2 } from "./vectors";

export type WindPhase = "idle" | "exiting" | "holding" | "entering" | "rollback";

export interface TransitionClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  requestFrame(fn: (t: number) => void): number;
  cancelFrame(id: number): void;
}

export interface CoverState {
  shape: CoverShape;
  progress: number;
  vec?: Vec2;
  anchor?: ScreenPt;
  accent: string;
  seed: number;
  stepFps: number;
  fadeAlpha?: number;
}

export interface WindFrame {
  phase: WindPhase;
  cover: CoverState;
  pool: ParticlePool;
  ring?: { x: number; y: number; t: number; color: string };
}

export interface WindRenderer {
  readonly size?: { w: number; h: number };
  show(v: Viewport): void;
  hide(): void;
  draw(f: WindFrame): void;
  drawFullCover(): void;
  dispose(): void;
}

export interface TravelStatus {
  epoch: number;
  level: "slow" | "stalled";
  sourceSeason: SeasonKey;
  targetSeason: SeasonKey | null;
}

const POOL_CAPACITY = 160;
const DEFAULT_SLOW_MS = 700;
const DEFAULT_STALLED_MS = 1500;
const COVER_MARGIN = 24;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * t) - 1) * 0.5;
}

function easeOutCubic(t: number): number {
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

function quantizeElapsed(elapsedMs: number, durationMs: number, stepFps: number): number {
  if (durationMs <= 0 || elapsedMs >= durationMs) return durationMs;
  if (elapsedMs <= 0) return 0;
  if (stepFps <= 0) return elapsedMs;
  const stepMs = 1000 / stepFps;
  return Math.floor(elapsedMs / stepMs) * stepMs;
}

export class SeasonalWindDirector {
  private readonly clock: TransitionClock;
  private readonly renderer: WindRenderer | null;
  private readonly onStatus?: (s: TravelStatus | null) => void;
  private readonly slowMs: number;
  private readonly stalledMs: number;
  private readonly pool = new ParticlePool(POOL_CAPACITY);

  private _phase: WindPhase = "idle";
  private _epoch = 0;
  private disposed = false;

  private exitPlan: ExitPlan | null = null;
  private enterPlan: EnterPlan | null = null;
  private exitStartMs = 0;
  private coveredAtMs = 0;
  private enterStartMs = 0;
  private rollbackStartCoverage = 0;

  private rng: () => number = mulberry32(1);
  private lastFrameMs = 0;
  private slowFrameStreak = 0;
  private adaptiveLeafScale = 1;
  private lastSpawnProgress = 0;
  private spawnCarry = 0;

  private frameId: number | null = null;
  private exitTimerId: number | null = null;
  private holdTimerId: number | null = null;
  private enterTimerId: number | null = null;
  private nameplateTimerId: number | null = null;
  private slowTimerId: number | null = null;
  private stalledTimerId: number | null = null;

  private coveredResolvers: ((ok: boolean) => void)[] = [];
  private finishResolvers: ((ok: boolean) => void)[] = [];

  // Reusable per-frame structures (zero per-frame heap allocation).
  private readonly coverState: CoverState = {
    shape: "sweep",
    progress: 0,
    accent: SEASONS.qingsong_hub.accent,
    seed: 1,
    stepFps: 30,
  };
  private logicalViewport = { w: 640, h: 360 };
  private readonly advanceFrame = (time: number) => {
    this.frameId = null;
    this.onFrame(time);
  };
  private readonly ringState = { x: 0, y: 0, t: 0, color: "#5f9e6e" };
  private readonly frameState: WindFrame;
  private readonly fieldVec = { x: 1, y: 0 };
  private readonly fieldState: WindField;

  // Pre-bound culling state to avoid closures per frame.
  private cullShape: CoverShape = "sweep";
  private cullFront = 0;
  private cullDirX = 0;
  private cullDirY = 0;
  private cullAnchorX = 0;
  private cullAnchorY = 0;
  private cullRadiusSq = 0;
  private cullW = 640;
  private readonly isPointUncoveredBound: (x: number, y: number) => boolean;

  constructor(deps: {
    clock: TransitionClock;
    renderer: WindRenderer | null;
    onStatus?: (s: TravelStatus | null) => void;
    slowMs?: number;
    stalledMs?: number;
  }) {
    this.clock = deps.clock;
    this.renderer = deps.renderer;
    this.onStatus = deps.onStatus;
    this.slowMs = deps.slowMs ?? DEFAULT_SLOW_MS;
    this.stalledMs = deps.stalledMs ?? DEFAULT_STALLED_MS;
    this.fieldState = {
      mode: "linear",
      vec: this.fieldVec,
      cx: 320,
      cy: 180,
      speed: 220,
      w: 640,
      h: 360,
    };
    this.frameState = {
      phase: "idle",
      cover: this.coverState,
      pool: this.pool,
    };
    this.isPointUncoveredBound = (x: number, y: number) => this.isPointUncovered(x, y);
  }

  get phase(): WindPhase {
    return this._phase;
  }

  get epoch(): number {
    return this._epoch;
  }

  get active(): boolean {
    return this._phase !== "idle";
  }

  get available(): boolean {
    return !this.disposed && this.renderer !== null;
  }

  isCurrent(epoch: number): boolean {
    return !this.disposed && epoch > 0 && epoch === this._epoch && this._phase !== "idle";
  }

  begin(plan: ExitPlan, status?: { targetSeason: SeasonKey | null }): number {
    if (!this.available || this._phase !== "idle") return -1;
    this._epoch += 1;
    const myEpoch = this._epoch;
    this._phase = "exiting";
    this.exitPlan = plan;
    this.enterPlan = null;
    this.exitStartMs = this.clock.now();
    this.coveredAtMs = 0;
    this.enterStartMs = 0;
    this.rollbackStartCoverage = 0;
    this.lastFrameMs = this.exitStartMs;
    this.slowFrameStreak = 0;
    this.adaptiveLeafScale = 1;
    this.lastSpawnProgress = 0;
    this.spawnCarry = 0;
    this.rng = mulberry32(Math.imul(myEpoch, 2654435761) ^ 0x9e3779b9);

    this.pool.clear();
    this.logicalViewport = logicalSize(plan.viewport);
    this.renderer!.show(plan.viewport);

    if (plan.leafCount > 0) {
      this.spawnExitScouts(plan);
    }

    this.exitTimerId = this.clock.setTimeout(() => {
      this.exitTimerId = null;
      if (this._epoch !== myEpoch || this._phase !== "exiting" || this.disposed) return;
      this.transitionToHolding();
    }, plan.exitMs);

    const targetSeason = status?.targetSeason ?? null;
    this.slowTimerId = this.clock.setTimeout(() => {
      this.slowTimerId = null;
      if (
        this._epoch !== myEpoch ||
        this.disposed ||
        (this._phase !== "exiting" && this._phase !== "holding")
      ) {
        return;
      }
      this.onStatus?.({
        epoch: myEpoch,
        level: "slow",
        sourceSeason: plan.season,
        targetSeason,
      });
    }, this.slowMs);

    this.stalledTimerId = this.clock.setTimeout(() => {
      this.stalledTimerId = null;
      if (
        this._epoch !== myEpoch ||
        this.disposed ||
        (this._phase !== "exiting" && this._phase !== "holding")
      ) {
        return;
      }
      this.onStatus?.({
        epoch: myEpoch,
        level: "stalled",
        sourceSeason: plan.season,
        targetSeason,
      });
    }, this.stalledMs);

    this.scheduleFrame();
    return myEpoch;
  }

  requestSettled(epoch: number): void {
    if (!this.isCurrent(epoch)) return;
    this.clearStatusTimers();
    this.clearStatus();
  }

  untilCovered(epoch: number): Promise<boolean> {
    if (!this.isCurrent(epoch)) return Promise.resolve(false);
    if (this._phase === "holding") return Promise.resolve(true);
    if (this._phase !== "exiting") return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.coveredResolvers.push(resolve);
    });
  }

  coverage(): number {
    if (this._phase === "idle") return 0;
    if (this._phase === "holding") return 1;
    const now = this.clock.now();
    if (this._phase === "exiting" && this.exitPlan) {
      if (this.exitPlan.exitMs <= 0) return 1;
      const raw = clamp01((now - this.exitStartMs) / this.exitPlan.exitMs);
      return this.exitPlan.shape === "fade" ? raw : easeInOutSine(raw);
    }
    if (this._phase === "entering" && this.enterPlan) {
      if (this.enterPlan.enterMs <= 0) return 0;
      const raw = clamp01((now - this.enterStartMs) / this.enterPlan.enterMs);
      const p = this.enterPlan.shape === "fade" ? raw : easeOutCubic(raw);
      return clamp01(1 - p);
    }
    if (this._phase === "rollback" && this.enterPlan) {
      if (this.enterPlan.enterMs <= 0) return 0;
      const raw = clamp01((now - this.enterStartMs) / this.enterPlan.enterMs);
      const p = this.enterPlan.shape === "fade" ? raw : easeOutCubic(raw);
      return clamp01(this.rollbackStartCoverage * (1 - p));
    }
    return 0;
  }

  enter(
    epoch: number,
    plan: EnterPlan,
    cues?: { onStart?: () => void; nameplate?: () => void },
  ): Promise<boolean> {
    if (!this.isCurrent(epoch)) return Promise.resolve(false);
    if (this._phase === "exiting") {
      return this.untilCovered(epoch).then((ok) => {
        if (!ok || !this.isCurrent(epoch)) return false;
        return this.enter(epoch, plan, cues);
      });
    }
    if (this._phase !== "holding" || this.holdTimerId !== null) {
      return Promise.resolve(false);
    }

    this.clearStatusTimers();
    this.clearStatus();

    const elapsedHold = Math.max(0, this.clock.now() - this.coveredAtMs);
    const requiredHold =
      (this.exitPlan?.minHoldMs ?? 80) + Math.max(0, plan.ritualMs);
    const waitHoldMs = Math.max(0, requiredHold - elapsedHold);

    return new Promise<boolean>((resolve) => {
      this.finishResolvers.push(resolve);

      const startEntering = () => {
        if (this._epoch !== epoch || this._phase !== "holding" || this.disposed) {
          return;
        }
        this._phase = "entering";
        this.enterPlan = plan;
        this.enterStartMs = this.clock.now();
        this.lastSpawnProgress = 0;
        this.spawnCarry = 0;

        cues?.onStart?.();

        let nameplateFired = false;
        const fireNameplate = () => {
          if (nameplateFired || !this.isCurrent(epoch)) return;
          nameplateFired = true;
          cues?.nameplate?.();
        };
        if (cues?.nameplate) {
          if (plan.nameplateAtMs <= 0) {
            fireNameplate();
          } else {
            this.nameplateTimerId = this.clock.setTimeout(() => {
              this.nameplateTimerId = null;
              fireNameplate();
            }, plan.nameplateAtMs);
          }
        }

        if (plan.tempo === "reduced") this.pool.clear();
        if (plan.leafCount > 0) {
          this.spawnEnterBurst(plan);
        }

        this.scheduleFrame();

        this.enterTimerId = this.clock.setTimeout(() => {
          this.enterTimerId = null;
          if (
            this._epoch !== epoch ||
            this._phase !== "entering" ||
            this.disposed
          ) {
            return;
          }
          fireNameplate();
          this.finishToIdle(true);
        }, plan.enterMs);
      };

      if (waitHoldMs > 0) {
        this.holdTimerId = this.clock.setTimeout(() => {
          this.holdTimerId = null;
          startEntering();
        }, waitHoldMs);
      } else {
        startEntering();
      }
    });
  }

  rollback(epoch: number): Promise<boolean> {
    if (!this.isCurrent(epoch)) return Promise.resolve(false);
    if (this._phase !== "exiting" && this._phase !== "holding") {
      return Promise.resolve(false);
    }

    this.clearTimer("exit");
    this.clearTimer("hold");
    this.clearStatusTimers();
    this.clearStatus();
    this.resolveAll(this.coveredResolvers, false);
    this.resolveAll(this.finishResolvers, false);

    const cov = this.coverage();
    const rbPlan = planRollback(this.exitPlan!, cov);
    this._phase = "rollback";
    this.enterPlan = rbPlan;
    this.enterStartMs = this.clock.now();
    this.rollbackStartCoverage = cov;
    this.lastSpawnProgress = 0;
    this.spawnCarry = 0;

    this.scheduleFrame();

    return new Promise<boolean>((resolve) => {
      this.finishResolvers.push(resolve);
      this.enterTimerId = this.clock.setTimeout(() => {
        this.enterTimerId = null;
        if (this._epoch !== epoch || this._phase !== "rollback" || this.disposed) {
          return;
        }
        this.finishToIdle(true);
      }, rbPlan.enterMs);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelAllTimersAndFrame();
    this.clearStatus();
    this._phase = "idle";
    this.exitPlan = null;
    this.enterPlan = null;
    this.pool.clear();
    this.resolveAll(this.coveredResolvers, false);
    this.resolveAll(this.finishResolvers, false);
    this.renderer?.hide();
    this.renderer?.dispose();
  }

  private transitionToHolding() {
    this._phase = "holding";
    this.coveredAtMs = this.clock.now();
    this.pool.trimTo(10);
    this.renderer?.drawFullCover();
    this.resolveAll(this.coveredResolvers, true);
  }

  private finishToIdle(result: boolean) {
    this.cancelAllTimersAndFrame();
    this._phase = "idle";
    this.exitPlan = null;
    this.enterPlan = null;
    this.pool.clear();
    this.renderer?.hide();
    this.resolveAll(this.coveredResolvers, false);
    this.resolveAll(this.finishResolvers, result);
  }

  private clearStatus() {
    this.onStatus?.(null);
  }

  private clearStatusTimers() {
    this.clearTimer("slow");
    this.clearTimer("stalled");
  }

  private clearTimer(
    which: "exit" | "hold" | "enter" | "nameplate" | "slow" | "stalled",
  ) {
    if (which === "exit" && this.exitTimerId !== null) {
      this.clock.clearTimeout(this.exitTimerId);
      this.exitTimerId = null;
    } else if (which === "hold" && this.holdTimerId !== null) {
      this.clock.clearTimeout(this.holdTimerId);
      this.holdTimerId = null;
    } else if (which === "enter" && this.enterTimerId !== null) {
      this.clock.clearTimeout(this.enterTimerId);
      this.enterTimerId = null;
    } else if (which === "nameplate" && this.nameplateTimerId !== null) {
      this.clock.clearTimeout(this.nameplateTimerId);
      this.nameplateTimerId = null;
    } else if (which === "slow" && this.slowTimerId !== null) {
      this.clock.clearTimeout(this.slowTimerId);
      this.slowTimerId = null;
    } else if (which === "stalled" && this.stalledTimerId !== null) {
      this.clock.clearTimeout(this.stalledTimerId);
      this.stalledTimerId = null;
    }
  }

  private cancelAllTimersAndFrame() {
    this.clearTimer("exit");
    this.clearTimer("hold");
    this.clearTimer("enter");
    this.clearTimer("nameplate");
    this.clearTimer("slow");
    this.clearTimer("stalled");
    if (this.frameId !== null) {
      this.clock.cancelFrame(this.frameId);
      this.frameId = null;
    }
  }

  private resolveAll(list: ((ok: boolean) => void)[], value: boolean) {
    if (!list.length) return;
    const pending = list.splice(0, list.length);
    for (const fn of pending) fn(value);
  }

  private scheduleFrame() {
    if (this.frameId !== null || this.disposed || this._phase === "idle") return;
    this.frameId = this.clock.requestFrame(this.advanceFrame);
  }

  private onFrame(frameTime: number) {
    if (this.disposed || this._phase === "idle" || !this.renderer) return;
    const now = Number.isFinite(frameTime) && frameTime >= this.lastFrameMs ? frameTime : this.clock.now();
    const rawDelta = Math.max(0, now - this.lastFrameMs);
    this.lastFrameMs = now;

    // Adaptive downgrade (§6): if 3 consecutive frames exceed 28ms during exit, halve leaf spawn rate.
    if (this._phase === "exiting") {
      if (rawDelta > 28) {
        this.slowFrameStreak += 1;
        if (this.slowFrameStreak >= 3) {
          this.adaptiveLeafScale = 0.5;
        }
      } else {
        this.slowFrameStreak = 0;
      }
    }

    const dtMs = Math.min(64, rawDelta);
    const exitPlan = this.exitPlan;
    const enterPlan = this.enterPlan;
    const { w, h } = this.renderer.size ?? this.logicalViewport;

    this.fieldState.w = w;
    this.fieldState.h = h;
    this.frameState.phase = this._phase;
    this.frameState.ring = undefined;

    if (this._phase === "exiting" && exitPlan) {
      const elapsed = Math.max(0, now - this.exitStartMs);
      const qElapsed = quantizeElapsed(elapsed, exitPlan.exitMs, exitPlan.coverStepFps);
      const rawCont = exitPlan.exitMs > 0 ? clamp01(elapsed / exitPlan.exitMs) : 1;
      const rawStep = exitPlan.exitMs > 0 ? clamp01(qElapsed / exitPlan.exitMs) : 1;
      const contProgress = exitPlan.shape === "fade" ? rawCont : easeInOutSine(rawCont);
      const stepProgress = exitPlan.shape === "fade" ? rawStep : easeInOutSine(rawStep);

      this.coverState.shape = exitPlan.shape;
      this.coverState.progress = stepProgress;
      this.coverState.vec = exitPlan.vec;
      this.coverState.anchor = exitPlan.anchor;
      this.coverState.accent = SEASONS[exitPlan.season].accent;
      this.coverState.seed = this._epoch;
      this.coverState.stepFps = exitPlan.coverStepFps;
      this.coverState.fadeAlpha = exitPlan.shape === "fade" ? contProgress : undefined;

      this.configureFieldForExit(exitPlan, w, h, 240);

      if (exitPlan.leafCount > 0) {
        const deltaP = Math.max(0, contProgress - this.lastSpawnProgress);
        this.lastSpawnProgress = contProgress;
        this.spawnCarry += deltaP * exitPlan.leafCount * this.adaptiveLeafScale;
        const count = Math.floor(this.spawnCarry);
        this.spawnCarry -= count;
        if (count > 0) {
          this.spawnAlongExitFront(exitPlan, contProgress, count, w, h);
        }
      }

      if (exitPlan.ring && exitPlan.anchor && exitPlan.exitMs - elapsed <= 40) {
        const ringElapsed = elapsed - (exitPlan.exitMs - 40);
        this.ringState.x = exitPlan.anchor.x;
        this.ringState.y = exitPlan.anchor.y;
        this.ringState.t = clamp01(ringElapsed / 40);
        this.ringState.color = SEASONS[exitPlan.season].accent;
        this.frameState.ring = this.ringState;
      }

      this.pool.update(dtMs, this.fieldState, SEASON_LIST);
    } else if (this._phase === "holding" && exitPlan) {
      this.coverState.shape = exitPlan.shape;
      this.coverState.progress = 1;
      this.coverState.vec = exitPlan.vec;
      this.coverState.anchor = exitPlan.anchor;
      this.coverState.accent = SEASONS[exitPlan.season].accent;
      this.coverState.seed = this._epoch;
      this.coverState.stepFps = exitPlan.coverStepFps;
      this.coverState.fadeAlpha = exitPlan.shape === "fade" ? 1 : undefined;

      this.configureFieldForExit(exitPlan, w, h, 80);
      if (this.fieldState.mode === "vortex-in") {
        this.fieldState.mode = "linear";
        this.fieldVec.x = 0.7;
        this.fieldVec.y = 0.3;
        this.fieldState.speed = 65;
      }
      this.pool.update(dtMs, this.fieldState, SEASON_LIST);
    } else if (this._phase === "entering" && enterPlan) {
      const elapsed = Math.max(0, now - this.enterStartMs);
      const qElapsed = quantizeElapsed(elapsed, enterPlan.enterMs, enterPlan.coverStepFps);
      const rawCont = enterPlan.enterMs > 0 ? clamp01(elapsed / enterPlan.enterMs) : 1;
      const rawStep = enterPlan.enterMs > 0 ? clamp01(qElapsed / enterPlan.enterMs) : 1;
      const contProgress = enterPlan.shape === "fade" ? rawCont : easeOutCubic(rawCont);
      const stepProgress = enterPlan.shape === "fade" ? rawStep : easeOutCubic(rawStep);

      this.coverState.shape = enterPlan.shape;
      this.coverState.progress = stepProgress;
      this.coverState.vec = enterPlan.vec;
      this.coverState.anchor = enterPlan.anchor;
      this.coverState.accent = SEASONS[enterPlan.season].accent;
      this.coverState.seed = this._epoch;
      this.coverState.stepFps = enterPlan.coverStepFps;
      this.coverState.fadeAlpha = enterPlan.shape === "fade" ? 1 - contProgress : undefined;

      this.configureFieldForEnter(enterPlan, w, h, 240);

      if (enterPlan.leafCount > 0) {
        const deltaP = Math.max(0, contProgress - this.lastSpawnProgress);
        this.lastSpawnProgress = contProgress;
        this.spawnCarry += deltaP * enterPlan.leafCount * 0.8;
        const count = Math.floor(this.spawnCarry);
        this.spawnCarry -= count;
        if (count > 0) {
          this.spawnAlongEnterFront(enterPlan, contProgress, count, w, h);
        }
      }

      if (enterPlan.ring && enterPlan.anchor && elapsed <= 120) {
        this.ringState.x = enterPlan.anchor.x;
        this.ringState.y = enterPlan.anchor.y;
        this.ringState.t = clamp01(elapsed / 120);
        this.ringState.color = SEASONS[enterPlan.season].accent;
        this.frameState.ring = this.ringState;
      }

      this.pool.update(dtMs, this.fieldState, SEASON_LIST);

      // Cull leftover source-season leaves in the uncovered region.
      if (exitPlan && exitPlan.season !== enterPlan.season && enterPlan.shape !== "fade") {
        this.prepareUncoveredCull(enterPlan, stepProgress, w, h);
        this.pool.cull(this.isPointUncoveredBound, SEASON_INDEX[exitPlan.season]);
      }
    } else if (this._phase === "rollback" && enterPlan) {
      const elapsed = Math.max(0, now - this.enterStartMs);
      const qElapsed = quantizeElapsed(elapsed, enterPlan.enterMs, enterPlan.coverStepFps);
      const rawCont = enterPlan.enterMs > 0 ? clamp01(elapsed / enterPlan.enterMs) : 1;
      const rawStep = enterPlan.enterMs > 0 ? clamp01(qElapsed / enterPlan.enterMs) : 1;
      const contEased = enterPlan.shape === "fade" ? rawCont : easeOutCubic(rawCont);
      const stepEased = enterPlan.shape === "fade" ? rawStep : easeOutCubic(rawStep);
      const startOpen = 1 - this.rollbackStartCoverage;
      const contProgress = clamp01(startOpen + this.rollbackStartCoverage * contEased);
      const stepProgress = clamp01(startOpen + this.rollbackStartCoverage * stepEased);

      this.coverState.shape = enterPlan.shape;
      this.coverState.progress = stepProgress;
      this.coverState.vec = enterPlan.vec;
      this.coverState.anchor = enterPlan.anchor;
      this.coverState.accent = SEASONS[enterPlan.season].accent;
      this.coverState.seed = this._epoch;
      this.coverState.stepFps = enterPlan.coverStepFps;
      this.coverState.fadeAlpha = enterPlan.shape === "fade" ? 1 - contProgress : undefined;

      this.configureFieldForEnter(enterPlan, w, h, 200);
      if (enterPlan.leafCount > 0) {
        const deltaP = Math.max(0, contEased - this.lastSpawnProgress);
        this.lastSpawnProgress = contEased;
        this.spawnCarry += deltaP * enterPlan.leafCount;
        const count = Math.floor(this.spawnCarry);
        this.spawnCarry -= count;
        if (count > 0) {
          this.spawnAlongEnterFront(enterPlan, contProgress, count, w, h);
        }
      }

      this.pool.update(dtMs, this.fieldState, SEASON_LIST);
    }

    this.renderer.draw(this.frameState);

    this.scheduleFrame();
  }

  private configureFieldForExit(plan: ExitPlan, w: number, h: number, speed: number) {
    if (plan.shape === "iris-close") {
      this.fieldState.mode = "vortex-in";
      this.fieldState.cx = plan.anchor?.x ?? w * 0.5;
      this.fieldState.cy = plan.anchor?.y ?? h * 0.5;
      this.fieldVec.x = 0;
      this.fieldVec.y = 1;
      this.fieldState.speed = speed;
    } else if (plan.shape === "rain") {
      this.fieldState.mode = "rain";
      this.fieldVec.x = plan.vec?.x ?? 0.24;
      this.fieldVec.y = plan.vec?.y ?? 0.97;
      this.fieldState.cx = w * 0.5;
      this.fieldState.cy = h * 0.5;
      this.fieldState.speed = speed;
    } else {
      this.fieldState.mode = "linear";
      this.fieldVec.x = plan.vec?.x ?? 1;
      this.fieldVec.y = plan.vec?.y ?? 0;
      this.fieldState.cx = w * 0.5;
      this.fieldState.cy = h * 0.5;
      this.fieldState.speed = speed;
    }
  }

  private configureFieldForEnter(plan: EnterPlan, w: number, h: number, speed: number) {
    if (plan.shape === "iris-open") {
      this.fieldState.mode = "vortex-out";
      this.fieldState.cx = plan.anchor?.x ?? w * 0.5;
      this.fieldState.cy = plan.anchor?.y ?? h * 0.5;
      this.fieldVec.x = 0;
      this.fieldVec.y = 1;
      this.fieldState.speed = speed;
    } else if (plan.shape === "rain") {
      this.fieldState.mode = "rain";
      this.fieldVec.x = plan.vec?.x ?? 0.24;
      this.fieldVec.y = plan.vec?.y ?? 0.97;
      this.fieldState.cx = w * 0.5;
      this.fieldState.cy = h * 0.5;
      this.fieldState.speed = speed;
    } else {
      this.fieldState.mode = "linear";
      this.fieldVec.x = plan.vec?.x ?? 1;
      this.fieldVec.y = plan.vec?.y ?? 0;
      this.fieldState.cx = w * 0.5;
      this.fieldState.cy = h * 0.5;
      this.fieldState.speed = speed;
    }
  }

  private spawnOne(
    season: SeasonKey,
    tempo: Tempo,
    x: number,
    y: number,
    vx: number,
    vy: number,
    maxLifeCapMs?: number,
  ) {
    const spec = SEASONS[season];
    const r = this.rng();
    let acc = 0;
    let kindIdx = spec.kinds.length - 1;
    for (let i = 0; i < spec.kinds.length; i++) {
      acc += spec.kinds[i]!.weight;
      if (r <= acc) {
        kindIdx = i;
        break;
      }
    }
    const kindSpec = spec.kinds[kindIdx]!;
    const layerRoll = kindSpec.farOnly ? 0 : this.rng();
    const layer = layerRoll < 0.3 ? 0 : layerRoll < (tempo === "first" ? 0.9 : 0.95) ? 1 : 2;
    const minLife = kindSpec.lifeMs[0];
    let life = minLife + this.rng() * (kindSpec.lifeMs[1] - minLife);
    if (maxLifeCapMs !== undefined) {
      life = Math.min(life, Math.max(180, maxLifeCapMs));
    }
    const phase = this.rng() * Math.PI * 2;
    this.pool.spawn(
      SEASON_INDEX[season],
      kindIdx,
      layer,
      x,
      y,
      vx,
      vy,
      life,
      phase,
    );
  }

  private spawnExitScouts(plan: ExitPlan) {
    const { w, h } = logicalSize(plan.viewport);
    const count = Math.min(10, Math.max(4, Math.floor(plan.leafCount * 0.25)));
    if (plan.shape === "iris-close") {
      const ax = plan.anchor?.x ?? w * 0.5;
      const ay = plan.anchor?.y ?? h * 0.5;
      const maxR = Math.hypot(Math.max(ax, w - ax), Math.max(ay, h - ay));
      for (let i = 0; i < count; i++) {
        const angle = this.rng() * Math.PI * 2;
        const r = maxR * (0.55 + this.rng() * 0.45);
        this.spawnOne(plan.season, plan.tempo, ax + Math.cos(angle) * r, ay + Math.sin(angle) * r, 0, 0);
      }
      return;
    }
    const vec = plan.vec ?? OUTWARD.east;
    for (let i = 0; i < count; i++) {
      let x: number;
      let y: number;
      if (Math.abs(vec.x) >= Math.abs(vec.y)) {
        x = vec.x > 0 ? this.rng() * w * 0.5 : w * 0.5 + this.rng() * w * 0.5;
        y = this.rng() * h;
      } else {
        x = this.rng() * w;
        y = vec.y > 0 ? this.rng() * h * 0.5 : h * 0.5 + this.rng() * h * 0.5;
      }
      const jitter = (this.rng() - 0.5) * 60;
      this.spawnOne(
        plan.season,
        plan.tempo,
        x,
        y,
        vec.x * (40 + this.rng() * 80) - vec.y * jitter,
        vec.y * (40 + this.rng() * 80) + vec.x * jitter,
      );
    }
  }

  private spawnAlongExitFront(
    plan: ExitPlan,
    progress: number,
    count: number,
    w: number,
    h: number,
  ) {
    if (plan.shape === "iris-close") {
      const ax = plan.anchor?.x ?? w * 0.5;
      const ay = plan.anchor?.y ?? h * 0.5;
      const maxR = Math.hypot(Math.max(ax, w - ax), Math.max(ay, h - ay)) + COVER_MARGIN;
      const curR = Math.max(12, maxR * (1 - progress));
      for (let i = 0; i < count; i++) {
        const angle = this.rng() * Math.PI * 2;
        const r = curR + (this.rng() - 0.25) * 28;
        this.spawnOne(plan.season, plan.tempo, ax + Math.cos(angle) * r, ay + Math.sin(angle) * r, 0, 0);
      }
      return;
    }

    const vec = plan.vec ?? OUTWARD.east;
    for (let i = 0; i < count; i++) {
      const ahead = this.rng() * 40;
      let x: number;
      let y: number;
      if (plan.shape === "rain") {
        x = this.rng() * w;
        const frontY = -COVER_MARGIN + (h + COVER_MARGIN * 2) * progress;
        y = frontY + ahead;
      } else if (Math.abs(vec.x) >= Math.abs(vec.y)) {
        const frontX =
          vec.x > 0
            ? -COVER_MARGIN + (w + COVER_MARGIN * 2) * progress
            : w + COVER_MARGIN - (w + COVER_MARGIN * 2) * progress;
        x = frontX + vec.x * ahead;
        y = this.rng() * h;
      } else {
        const frontY =
          vec.y > 0
            ? -COVER_MARGIN + (h + COVER_MARGIN * 2) * progress
            : h + COVER_MARGIN - (h + COVER_MARGIN * 2) * progress;
        x = this.rng() * w;
        y = frontY + vec.y * ahead;
      }
      const jitter = (this.rng() - 0.5) * 70;
      this.spawnOne(
        plan.season,
        plan.tempo,
        x,
        y,
        vec.x * (30 + this.rng() * 90) - vec.y * jitter,
        vec.y * (30 + this.rng() * 90) + vec.x * jitter,
      );
    }
  }

  private spawnEnterBurst(plan: EnterPlan) {
    const { w, h } = logicalSize(plan.viewport);
    const count = Math.max(6, Math.round(plan.leafCount * 0.35));
    this.spawnAlongEnterFront(plan, 0.05, count, w, h);
  }

  private spawnAlongEnterFront(
    plan: EnterPlan,
    progress: number,
    count: number,
    w: number,
    h: number,
  ) {
    const remainingMs = Math.max(180, plan.enterMs * (1 - progress) + 120);
    if (plan.shape === "iris-open") {
      const ax = plan.anchor?.x ?? w * 0.5;
      const ay = plan.anchor?.y ?? h * 0.5;
      const maxR = Math.hypot(Math.max(ax, w - ax), Math.max(ay, h - ay)) + COVER_MARGIN;
      const curR = Math.max(6, maxR * progress);
      for (let i = 0; i < count; i++) {
        const angle = this.rng() * Math.PI * 2;
        const r = Math.max(4, curR * (0.6 + this.rng() * 0.4));
        this.spawnOne(
          plan.season,
          plan.tempo,
          ax + Math.cos(angle) * r,
          ay + Math.sin(angle) * r,
          0,
          0,
          remainingMs,
        );
      }
      return;
    }

    const vec = plan.vec ?? OUTWARD.east;
    for (let i = 0; i < count; i++) {
      const lead = this.rng() * 36;
      let x: number;
      let y: number;
      if (plan.shape === "rain") {
        x = this.rng() * w;
        const frontY =
          vec.y >= 0
            ? -COVER_MARGIN + (h + COVER_MARGIN * 2) * progress
            : h + COVER_MARGIN - (h + COVER_MARGIN * 2) * progress;
        y = frontY - vec.y * lead;
      } else if (Math.abs(vec.x) >= Math.abs(vec.y)) {
        const frontX =
          vec.x > 0
            ? -COVER_MARGIN + (w + COVER_MARGIN * 2) * progress
            : w + COVER_MARGIN - (w + COVER_MARGIN * 2) * progress;
        x = frontX - vec.x * lead;
        y = this.rng() * h;
      } else {
        const frontY =
          vec.y > 0
            ? -COVER_MARGIN + (h + COVER_MARGIN * 2) * progress
            : h + COVER_MARGIN - (h + COVER_MARGIN * 2) * progress;
        x = this.rng() * w;
        y = frontY - vec.y * lead;
      }
      const jitter = (this.rng() - 0.5) * 65;
      this.spawnOne(
        plan.season,
        plan.tempo,
        x,
        y,
        vec.x * (30 + this.rng() * 90) - vec.y * jitter,
        vec.y * (30 + this.rng() * 90) + vec.x * jitter,
        remainingMs,
      );
    }
  }

  private prepareUncoveredCull(plan: EnterPlan, progress: number, w: number, h: number) {
    this.cullShape = plan.shape;
    this.cullW = w;
    if (plan.shape === "iris-open") {
      const ax = plan.anchor?.x ?? w * 0.5;
      const ay = plan.anchor?.y ?? h * 0.5;
      const maxR = Math.hypot(Math.max(ax, w - ax), Math.max(ay, h - ay)) + COVER_MARGIN;
      const r = maxR * progress + 18;
      this.cullAnchorX = ax;
      this.cullAnchorY = ay;
      this.cullRadiusSq = r * r;
      return;
    }
    const vec = plan.vec ?? OUTWARD.east;
    this.cullDirX = vec.x;
    this.cullDirY = vec.y;
    // Match the renderer's revealing edge, including the slope of a rain sweep.
    // A foreground sprite spans up to 16px, so cull before its edge is exposed.
    const horizontal = plan.shape !== "rain" && Math.abs(vec.x) >= Math.abs(vec.y);
    const length = horizontal ? w : h;
    const direction = horizontal ? vec.x : vec.y;
    const tilt = plan.shape === "rain" && vec.y !== 0 ? Math.ceil(Math.abs(vec.x / vec.y) * w * 0.5) : 0;
    const swept = (length + COVER_MARGIN + 2 * tilt) * progress - tilt + 12;
    this.cullFront = direction > 0 ? swept : length - swept;
  }

  private isPointUncovered(x: number, y: number): boolean {
    if (this.cullShape === "iris-open") {
      const dx = x - this.cullAnchorX;
      const dy = y - this.cullAnchorY;
      return dx * dx + dy * dy < this.cullRadiusSq;
    }
    if (this.cullShape === "rain") {
      const slope = this.cullDirY !== 0 ? this.cullDirX / this.cullDirY : 0;
      const frontY = this.cullFront - (x - this.cullW * 0.5) * slope;
      return this.cullDirY >= 0 ? y < frontY : y > frontY;
    }
    if (Math.abs(this.cullDirX) >= Math.abs(this.cullDirY)) {
      return this.cullDirX > 0 ? x < this.cullFront : x > this.cullFront;
    }
    return this.cullDirY > 0 ? y < this.cullFront : y > this.cullFront;
  }
}
