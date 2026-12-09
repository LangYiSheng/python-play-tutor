<template>
  <Teleport to="body">
    <div
      ref="panel"
      class="arrival-welcome"
      role="dialog"
      aria-modal="true"
      aria-label="欢迎回到小镇"
      tabindex="-1"
      @click="proceed"
    >
      <div
        v-if="showDesktopLayer"
        class="landmark-layer"
        aria-live="off"
      >
        <div
          v-if="showDesktopCallout && activeLandmark"
          :key="calloutKey"
          class="landmark-callout"
          :class="{
            'stage-anchor': calloutStage >= 1,
            'stage-line': calloutStage >= 2,
            'stage-label': calloutStage >= 3,
            'is-flip-left': activePosition.flipLeft,
          }"
          :style="{
            left: `${activePosition.x}px`,
            top: `${activePosition.y}px`,
          }"
        >
          <span
            class="landmark-anchor"
            aria-hidden="true"
            @mouseenter="pauseRotation"
            @mouseleave="resumeRotation"
          />
          <svg
            class="landmark-leader-svg"
            viewBox="0 0 56 36"
            aria-hidden="true"
          >
            <path
              class="landmark-leader-path"
              :d="leaderPath"
            />
          </svg>
          <div
            class="landmark-nameplate"
            @mouseenter="pauseRotation"
            @mouseleave="resumeRotation"
            @focusin="pauseRotation"
            @focusout="resumeRotation"
            @click.stop
          >
            <p class="landmark-place">{{ activeLandmark.name }}</p>
            <p class="landmark-note">{{ activeLandmark.note }}</p>
          </div>
        </div>
        <div
          v-if="twinklePoints.length > 0"
          class="landmark-twinkle-layer"
          aria-hidden="true"
        >
          <span
            v-for="pt in twinklePoints"
            :key="pt.id"
            class="landmark-twinkle-dot"
            :style="{ left: `${pt.x}px`, top: `${pt.y}px` }"
          />
        </div>
      </div>

      <footer class="welcome-footer" :class="{ 'is-loading': !ready }">
        <div class="arrival-brand">
          <strong class="arrival-brand-title">游戏化Python教学智能体</strong>
          <span class="arrival-brand-subtitle">欢迎来到 青松学镇 ！</span>
          <p
            v-if="showNarrowFootnote && activeLandmark"
            class="landmark-narrow-footnote"
            @mouseenter="pauseRotation"
            @mouseleave="resumeRotation"
            @focusin="pauseRotation"
            @focusout="resumeRotation"
          >
            <span class="landmark-narrow-name">{{ activeLandmark.name }}</span>
            <span class="landmark-narrow-sep" aria-hidden="true"> · </span>
            <span class="landmark-narrow-note">{{ activeLandmark.note }}</span>
          </p>
        </div>
        <section class="welcome-panel">
          <template v-if="ready">
            <h1>{{ welcomeHeading }}</h1>
            <button type="button" @click.stop="proceed">按任意键继续</button>
          </template>
          <div v-else-if="backdropError" class="welcome-backdrop-error" role="alert">
            <p class="welcome-error-title">远景地图绘制失败</p>
            <p class="welcome-error-detail">{{ backdropError }}</p>
            <div class="welcome-error-actions">
              <button type="button" class="welcome-retry-btn" @click.stop="emit('retry')">重试</button>
              <button type="button" class="welcome-enter-btn" @click.stop="emit('enterDirect')">进入小镇</button>
            </div>
          </div>
          <div v-else class="welcome-loading" role="status" aria-live="polite">
            <div class="welcome-loading-head">
              <span class="welcome-loading-stage">{{ resolvedStageLabel }}</span>
              <span class="welcome-loading-pct">{{ percentValue }}%</span>
            </div>
            <div
              class="welcome-progress-track"
              role="progressbar"
              aria-label="青松学镇加载进度"
              :aria-valuemin="0"
              :aria-valuemax="100"
              :aria-valuenow="percentValue"
            >
              <div
                class="welcome-progress-fill"
                :style="{ width: `${percentValue}%` }"
              />
            </div>
            <span v-if="showDesktopCallout" class="landmark-key-hint">← → 看看别处</span>
          </div>
        </section>
      </footer>
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { getActivePinia } from "pinia";
import { formatStudentAddress } from "../shared/dialogueCopy";
import { useUiPreferences } from "../shared/uiPreferences";
import {
  ARRIVAL_LANDMARKS,
  buildArrivalLandmarkQueue,
  collectVisibleLandmarkPositions,
  findNextVisibleLandmarkIndex,
  pickInitialVisibleLandmarkIndex,
  resolveLandmarkPosition,
  type ArrivalLandmark,
  type ResolvedLandmarkPosition,
} from "../shared/arrivalLandmarks";

const MOUNT_DELAY_MS = 600;
const ANCHOR_ENTER_MS = 200;
const LINE_ENTER_MS = 280;
const LABEL_ENTER_MS = 220;
const HOLD_NORMAL_MS = 4000;
const HOLD_REDUCED_MS = 6000;
const LABEL_EXIT_MS = 200;
const LINE_EXIT_MS = 240;
const ANCHOR_EXIT_MS = 180;
const BETWEEN_LANDMARKS_MS = 300;
const READY_TWINKLE_MS = 320;
const NARROW_MAX_WIDTH = 640;
const FOOTNOTE_MIN_WIDTH = 420;

const props = withDefaults(
  defineProps<{
    ready: boolean;
    name: string;
    progress?: number;
    stageLabel?: string;
    backdropError?: string;
  }>(),
  {
    progress: 0,
    stageLabel: "正在载入青松学镇地图与场景…",
    backdropError: "",
  },
);
const emit = defineEmits<{ continue: []; retry: []; enterDirect: [] }>();
const panel = ref<HTMLElement>();

const activePinia = getActivePinia();
const preferences = activePinia ? useUiPreferences(activePinia) : null;
const mediaReducedMotion = ref(false);
let motionQuery: MediaQueryList | null = null;

function isReducedMotionActive(): boolean {
  if (preferences?.reducedMotion) return true;
  if (mediaReducedMotion.value) return true;
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.reducedMotion === "true"
  );
}

const viewportWidth = ref(
  typeof window !== "undefined" ? window.innerWidth : 1280,
);
const viewportHeight = ref(
  typeof window !== "undefined" ? window.innerHeight : 720,
);
const isNarrow = computed(() => viewportWidth.value <= NARROW_MAX_WIDTH);
const isTooNarrowForFootnote = computed(
  () => viewportWidth.value < FOOTNOTE_MIN_WIDTH,
);

const landmarkQueue = ref<ArrivalLandmark[]>(buildArrivalLandmarkQueue());
const mountedDelayPassed = ref(false);
const activeIndex = ref(-1);
const calloutVisible = ref(false);
const calloutStage = ref<0 | 1 | 2 | 3>(0);
const calloutKey = ref(0);
const activePosition = ref<ResolvedLandmarkPosition>({
  x: 0,
  y: 0,
  xPct: 50,
  yPct: 40,
  flipLeft: false,
  inSafeViewport: false,
  usingFallback: true,
});
const twinklePoints = ref<Array<{ id: string; x: number; y: number }>>([]);

const activeLandmark = computed<ArrivalLandmark | null>(() => {
  if (activeIndex.value < 0 || activeIndex.value >= landmarkQueue.value.length) {
    return null;
  }
  return landmarkQueue.value[activeIndex.value] ?? null;
});

const showDesktopCallout = computed(
  () =>
    !props.ready &&
    !props.backdropError &&
    mountedDelayPassed.value &&
    !isNarrow.value &&
    calloutVisible.value &&
    activeLandmark.value !== null,
);

const showDesktopLayer = computed(
  () =>
    !props.backdropError &&
    !isNarrow.value &&
    (showDesktopCallout.value || twinklePoints.value.length > 0),
);

const showNarrowFootnote = computed(
  () =>
    !props.ready &&
    !props.backdropError &&
    mountedDelayPassed.value &&
    isNarrow.value &&
    !isTooNarrowForFootnote.value &&
    activeLandmark.value !== null,
);

const leaderPath = computed(() =>
  activePosition.value.flipLeft
    ? "M 56 28 L 36 8 L 12 8"
    : "M 0 28 L 20 8 L 44 8",
);

const welcomeHeading = computed(() => {
  const address = formatStudentAddress(props.name);
  return address ? `欢迎回到小镇，${address}。` : "欢迎回到小镇。";
});

const percentValue = computed(() => {
  const raw = Number.isFinite(props.progress) ? props.progress : 0;
  return Math.round(Math.max(0, Math.min(1, raw)) * 100);
});

const resolvedStageLabel = computed(
  () => props.stageLabel?.trim() || "正在载入青松学镇地图与场景…",
);

let mountDelayTimer: ReturnType<typeof setTimeout> | undefined;
let stepTimer: ReturnType<typeof setTimeout> | undefined;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
let twinkleTimer: ReturnType<typeof setTimeout> | undefined;
let rafId: number | undefined;
let isPaused = false;
let isHolding = false;
let holdStartedAt = 0;
let holdRemainingMs = 0;
let sequenceToken = 0;

function clearMountDelayTimer() {
  if (mountDelayTimer !== undefined) {
    clearTimeout(mountDelayTimer);
    mountDelayTimer = undefined;
  }
}

function clearStepAndHoldTimers() {
  if (stepTimer !== undefined) {
    clearTimeout(stepTimer);
    stepTimer = undefined;
  }
  if (holdTimer !== undefined) {
    clearTimeout(holdTimer);
    holdTimer = undefined;
  }
  isHolding = false;
  holdRemainingMs = 0;
}

function clearTwinkleTimer() {
  if (twinkleTimer !== undefined) {
    clearTimeout(twinkleTimer);
    twinkleTimer = undefined;
  }
}

function stopTrackingLoop() {
  if (rafId !== undefined) {
    cancelAnimationFrame(rafId);
    rafId = undefined;
  }
}

function clearAllLandmarkTimers() {
  sequenceToken += 1;
  clearMountDelayTimer();
  clearStepAndHoldTimers();
  clearTwinkleTimer();
  stopTrackingLoop();
}

function sampleActivePosition(): ResolvedLandmarkPosition | null {
  const current = activeLandmark.value;
  if (!current) return null;
  const pos = resolveLandmarkPosition(
    current,
    viewportWidth.value,
    viewportHeight.value,
  );
  activePosition.value = pos;
  return pos;
}

function startTrackingLoop() {
  stopTrackingLoop();
  if (
    props.ready ||
    props.backdropError ||
    !mountedDelayPassed.value ||
    isNarrow.value ||
    isReducedMotionActive()
  ) {
    return;
  }
  const tick = () => {
    if (
      props.ready ||
      props.backdropError ||
      !mountedDelayPassed.value ||
      isNarrow.value ||
      isReducedMotionActive()
    ) {
      rafId = undefined;
      return;
    }
    if (activeIndex.value < 0) {
      const candidate = pickInitialVisibleLandmarkIndex(
        landmarkQueue.value,
        viewportWidth.value,
        viewportHeight.value,
      );
      if (candidate >= 0) {
        activateDesktopLandmark(candidate);
      }
    } else if (calloutVisible.value) {
      const pos = sampleActivePosition();
      if (
        pos &&
        isHolding &&
        !isPaused &&
        (pos.xPct < 6 || pos.xPct > 94 || pos.yPct < 10 || pos.yPct > 68)
      ) {
        beginDesktopExitAndNext(1);
      }
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

function scheduleHoldAdvance(durationMs: number, token: number) {
  isHolding = true;
  holdRemainingMs = durationMs;
  if (isPaused) return;
  holdStartedAt = Date.now();
  holdTimer = setTimeout(() => {
    holdTimer = undefined;
    if (token !== sequenceToken || props.ready || props.backdropError) return;
    isHolding = false;
    if (isNarrow.value) {
      stepNarrowLandmark(1);
    } else {
      beginDesktopExitAndNext(1);
    }
  }, holdRemainingMs);
}

function activateDesktopLandmark(index: number) {
  clearStepAndHoldTimers();
  sequenceToken += 1;
  const token = sequenceToken;

  if (
    index < 0 ||
    index >= landmarkQueue.value.length ||
    props.ready ||
    props.backdropError ||
    !mountedDelayPassed.value ||
    isNarrow.value
  ) {
    activeIndex.value = -1;
    calloutVisible.value = false;
    calloutStage.value = 0;
    return;
  }

  activeIndex.value = index;
  calloutKey.value += 1;
  calloutVisible.value = true;
  sampleActivePosition();

  const reduced = isReducedMotionActive();
  const holdDuration = reduced ? HOLD_REDUCED_MS : HOLD_NORMAL_MS;

  if (reduced) {
    calloutStage.value = 3;
    scheduleHoldAdvance(holdDuration, token);
    return;
  }

  calloutStage.value = 1;
  stepTimer = setTimeout(() => {
    if (token !== sequenceToken) return;
    calloutStage.value = 2;
    stepTimer = setTimeout(() => {
      if (token !== sequenceToken) return;
      calloutStage.value = 3;
      stepTimer = setTimeout(() => {
        if (token !== sequenceToken) return;
        scheduleHoldAdvance(holdDuration, token);
      }, LABEL_ENTER_MS);
    }, LINE_ENTER_MS);
  }, ANCHOR_ENTER_MS);
}

function beginDesktopExitAndNext(delta: 1 | -1) {
  clearStepAndHoldTimers();
  sequenceToken += 1;
  const token = sequenceToken;

  const advance = () => {
    if (token !== sequenceToken || props.ready || props.backdropError || isNarrow.value) {
      return;
    }
    const nextIdx = findNextVisibleLandmarkIndex(
      landmarkQueue.value,
      activeIndex.value,
      delta,
      viewportWidth.value,
      viewportHeight.value,
    );
    activateDesktopLandmark(nextIdx);
  };

  if (isReducedMotionActive()) {
    calloutStage.value = 0;
    stepTimer = setTimeout(() => {
      if (token !== sequenceToken) return;
      calloutVisible.value = false;
      stepTimer = setTimeout(advance, BETWEEN_LANDMARKS_MS);
    }, LABEL_EXIT_MS);
    return;
  }

  calloutStage.value = 2;
  stepTimer = setTimeout(() => {
    if (token !== sequenceToken) return;
    calloutStage.value = 1;
    stepTimer = setTimeout(() => {
      if (token !== sequenceToken) return;
      calloutStage.value = 0;
      stepTimer = setTimeout(() => {
        if (token !== sequenceToken) return;
        calloutVisible.value = false;
        stepTimer = setTimeout(advance, BETWEEN_LANDMARKS_MS);
      }, ANCHOR_EXIT_MS);
    }, LINE_EXIT_MS);
  }, LABEL_EXIT_MS);
}

function activateNarrowLandmark(index: number) {
  clearStepAndHoldTimers();
  sequenceToken += 1;
  const token = sequenceToken;
  const len = landmarkQueue.value.length;
  if (
    len === 0 ||
    props.ready ||
    props.backdropError ||
    !mountedDelayPassed.value ||
    !isNarrow.value
  ) {
    activeIndex.value = -1;
    return;
  }
  activeIndex.value = ((index % len) + len) % len;
  const holdDuration = isReducedMotionActive()
    ? HOLD_REDUCED_MS
    : HOLD_NORMAL_MS + 800;
  scheduleHoldAdvance(holdDuration, token);
}

function stepNarrowLandmark(delta: 1 | -1) {
  const len = landmarkQueue.value.length;
  if (len === 0) return;
  const next = activeIndex.value < 0 ? 0 : activeIndex.value + delta;
  activateNarrowLandmark(next);
}

function stepLandmark(delta: 1 | -1) {
  if (props.ready || props.backdropError || !mountedDelayPassed.value) return;
  if (isNarrow.value) {
    stepNarrowLandmark(delta);
    return;
  }
  const nextIdx = findNextVisibleLandmarkIndex(
    landmarkQueue.value,
    activeIndex.value,
    delta,
    viewportWidth.value,
    viewportHeight.value,
  );
  if (nextIdx >= 0) {
    activateDesktopLandmark(nextIdx);
  }
}

function pauseRotation() {
  if (isPaused) return;
  isPaused = true;
  if (holdTimer !== undefined) {
    clearTimeout(holdTimer);
    holdTimer = undefined;
    const elapsed = Math.max(0, Date.now() - holdStartedAt);
    holdRemainingMs = Math.max(200, holdRemainingMs - elapsed);
  }
}

function resumeRotation() {
  if (!isPaused) return;
  isPaused = false;
  if (isHolding && !props.ready && !props.backdropError && mountedDelayPassed.value) {
    const token = sequenceToken;
    scheduleHoldAdvance(holdRemainingMs || HOLD_NORMAL_MS, token);
  }
}

function mountLandmarksNow() {
  if (props.ready || props.backdropError) return;
  mountedDelayPassed.value = true;
  if (isNarrow.value) {
    activateNarrowLandmark(0);
    return;
  }
  const initialIdx = pickInitialVisibleLandmarkIndex(
    landmarkQueue.value,
    viewportWidth.value,
    viewportHeight.value,
  );
  activateDesktopLandmark(initialIdx);
  startTrackingLoop();
}

function scheduleLandmarkMount() {
  clearMountDelayTimer();
  if (props.ready || props.backdropError || mountedDelayPassed.value) return;
  mountDelayTimer = setTimeout(() => {
    mountDelayTimer = undefined;
    mountLandmarksNow();
  }, MOUNT_DELAY_MS);
}

function hideLandmarksImmediately() {
  clearAllLandmarkTimers();
  mountedDelayPassed.value = false;
  activeIndex.value = -1;
  calloutVisible.value = false;
  calloutStage.value = 0;
  twinklePoints.value = [];
  isPaused = false;
}

function triggerReadyWelcomeTwinkle() {
  const hadMounted = mountedDelayPassed.value;
  clearAllLandmarkTimers();
  calloutVisible.value = false;
  calloutStage.value = 0;
  activeIndex.value = -1;
  isPaused = false;

  if (!hadMounted || props.backdropError || isNarrow.value) {
    mountedDelayPassed.value = false;
    twinklePoints.value = [];
    return;
  }

  const visiblePoints = collectVisibleLandmarkPositions(
    ARRIVAL_LANDMARKS,
    viewportWidth.value,
    viewportHeight.value,
  );
  if (visiblePoints.length === 0) {
    mountedDelayPassed.value = false;
    twinklePoints.value = [];
    return;
  }

  twinklePoints.value = visiblePoints;
  twinkleTimer = setTimeout(() => {
    twinkleTimer = undefined;
    twinklePoints.value = [];
    mountedDelayPassed.value = false;
  }, READY_TWINKLE_MS);
}

function handleResize() {
  if (typeof window === "undefined") return;
  const wasNarrow = isNarrow.value;
  viewportWidth.value = window.innerWidth;
  viewportHeight.value = window.innerHeight;
  const nowNarrow = isNarrow.value;

  if (!mountedDelayPassed.value || props.ready || props.backdropError) return;

  if (wasNarrow !== nowNarrow) {
    stopTrackingLoop();
    if (nowNarrow) {
      calloutVisible.value = false;
      calloutStage.value = 0;
      activateNarrowLandmark(activeIndex.value >= 0 ? activeIndex.value : 0);
    } else {
      const idx = pickInitialVisibleLandmarkIndex(
        landmarkQueue.value,
        viewportWidth.value,
        viewportHeight.value,
      );
      activateDesktopLandmark(idx);
      startTrackingLoop();
    }
    return;
  }

  if (!nowNarrow && calloutVisible.value) {
    sampleActivePosition();
  }
}

watch(
  () => props.ready,
  (isReady, wasReady) => {
    if (isReady && !wasReady) {
      triggerReadyWelcomeTwinkle();
    } else if (!isReady && wasReady) {
      hideLandmarksImmediately();
      landmarkQueue.value = buildArrivalLandmarkQueue();
      scheduleLandmarkMount();
    }
  },
);

watch(
  () => props.backdropError,
  (error) => {
    if (error) {
      hideLandmarksImmediately();
    } else if (!props.ready) {
      scheduleLandmarkMount();
    }
  },
);

if (preferences) {
  watch(
    () => preferences.reducedMotion,
    (reduced) => {
      if (reduced) {
        stopTrackingLoop();
      } else if (
        mountedDelayPassed.value &&
        !props.ready &&
        !props.backdropError &&
        !isNarrow.value
      ) {
        startTrackingLoop();
      }
    },
  );
}

function proceed() {
  if (props.ready) emit("continue");
}

function keydown(event: KeyboardEvent) {
  if (props.backdropError && !props.ready) return;
  if (
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    ["Tab", "Shift", "Control", "Alt", "Meta"].includes(event.key)
  )
    return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!props.ready) {
    if (
      mountedDelayPassed.value &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      stepLandmark(event.key === "ArrowRight" ? 1 : -1);
    }
    return;
  }
  proceed();
}

function handleMotionChange() {
  mediaReducedMotion.value = motionQuery?.matches ?? false;
  if (isReducedMotionActive()) {
    stopTrackingLoop();
  } else if (mountedDelayPassed.value && !props.ready && !props.backdropError && !isNarrow.value) {
    startTrackingLoop();
  }
}

onMounted(() => {
  panel.value?.focus();
  if (typeof window !== "undefined") {
    viewportWidth.value = window.innerWidth;
    viewportHeight.value = window.innerHeight;
    if (typeof window.matchMedia === "function") {
      motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      mediaReducedMotion.value = motionQuery.matches;
      motionQuery.addEventListener?.("change", handleMotionChange);
    }
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("resize", handleResize);
  }
  if (!props.ready && !props.backdropError) {
    scheduleLandmarkMount();
  }
});

onBeforeUnmount(() => {
  clearAllLandmarkTimers();
  if (typeof window !== "undefined") {
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("resize", handleResize);
  }
  motionQuery?.removeEventListener?.("change", handleMotionChange);
  motionQuery = null;
});
</script>
<style scoped>
.arrival-welcome {
  position: fixed;
  inset: 0;
  z-index: 60;
  outline: none;
  box-shadow: none;
}
.landmark-layer {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  overflow: hidden;
}
.landmark-callout {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
}
.landmark-anchor {
  position: absolute;
  left: 0;
  top: 0;
  width: 8px;
  height: 8px;
  background: #f6e0a8;
  border: 1px solid #c99c4a;
  transform: translate(-50%, -50%) rotate(45deg) scale(0.4);
  opacity: 0;
  pointer-events: auto;
  transition: opacity 0.18s ease-out, transform 0.18s ease-out;
}
.landmark-callout.stage-anchor .landmark-anchor {
  opacity: 1;
  transform: translate(-50%, -50%) rotate(45deg) scale(1);
  animation:
    landmark-anchor-in 200ms ease-out both,
    landmark-diamond-breathe 2.4s ease-in-out 200ms infinite;
}
.landmark-leader-svg {
  position: absolute;
  left: 0;
  top: 0;
  width: 56px;
  height: 36px;
  overflow: visible;
  pointer-events: none;
  transform: translate(0, -28px);
}
.landmark-callout.is-flip-left .landmark-leader-svg {
  transform: translate(-56px, -28px);
}
.landmark-leader-path {
  fill: none;
  stroke: rgba(246, 224, 168, 0.6);
  stroke-width: 1;
  stroke-linecap: square;
  stroke-linejoin: miter;
  stroke-dasharray: 56;
  stroke-dashoffset: 56;
  transition: stroke-dashoffset 280ms ease-out;
}
.landmark-callout.stage-line .landmark-leader-path {
  stroke-dashoffset: 0;
}
.landmark-nameplate {
  position: absolute;
  left: 50px;
  top: -36px;
  width: max-content;
  max-width: 220px;
  text-align: left;
  background: none;
  border: 0;
  padding: 0;
  pointer-events: auto;
  outline: none;
  opacity: 0;
  transform: translateY(3px);
  text-shadow:
    0 1px 2px rgba(12, 29, 23, 0.9),
    0 2px 8px rgba(6, 18, 13, 0.72);
  transition: opacity 220ms ease-out, transform 220ms ease-out;
}
.landmark-callout.is-flip-left .landmark-nameplate {
  left: auto;
  right: 50px;
  text-align: right;
}
.landmark-callout.stage-label .landmark-nameplate {
  opacity: 1;
  transform: translateY(0);
}
.landmark-place {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.04em;
  color: #fff6e2;
}
.landmark-note {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: rgba(235, 210, 154, 0.8);
}
.landmark-twinkle-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.landmark-twinkle-dot {
  position: absolute;
  width: 8px;
  height: 8px;
  background: #f6e0a8;
  border: 1px solid #c99c4a;
  transform: translate(-50%, -50%) rotate(45deg);
  opacity: 0;
  box-shadow: 0 0 8px rgba(246, 224, 168, 0.55);
  animation: landmark-ready-twinkle 300ms ease-out forwards;
}
.landmark-key-hint {
  margin-top: -2px;
  font-size: 11px;
  line-height: 1.2;
  letter-spacing: 0.04em;
  text-align: right;
  color: rgba(235, 210, 154, 0.9);
  opacity: 0.5;
  white-space: nowrap;
  text-shadow: 0 1px 3px rgba(6, 18, 13, 0.8);
}
.landmark-narrow-footnote {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.45;
  letter-spacing: 0.02em;
  color: rgba(235, 210, 154, 0.8);
  text-shadow:
    0 1px 4px rgba(6, 18, 13, 0.85),
    0 1px 2px rgba(6, 18, 13, 0.65);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.landmark-narrow-name {
  font-weight: 600;
  color: #fff6e2;
}
.welcome-footer {
  position: absolute;
  inset: auto 0 0;
  z-index: 2;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 64px max(6vw, var(--safe-right)) max(26px, var(--safe-bottom)) max(6vw, var(--safe-left));
  background: linear-gradient(
    0deg,
    rgba(12, 29, 23, 0.9) 0%,
    rgba(15, 35, 28, 0.82) calc(100% - 48px),
    transparent 100%
  );
  color: #fff6e2;
  animation: welcome-rise 0.5s both;
}
.welcome-footer .arrival-brand {
  position: static;
  flex-shrink: 0;
  max-width: 52%;
  margin: 0 0 6px;
  gap: 4px;
  text-shadow:
    0 2px 8px rgba(6, 18, 13, 0.78),
    0 1px 2px rgba(6, 18, 13, 0.62);
}
.welcome-footer .arrival-brand-title {
  font-size: clamp(0.95rem, 1.7vw, 1.4rem);
  letter-spacing: 0.06em;
}
.welcome-footer .arrival-brand-subtitle {
  font-size: clamp(0.78rem, 1.05vw, 0.95rem);
  letter-spacing: 0.05em;
  color: #ebd29a;
}
.welcome-panel {
  min-width: 0;
  max-width: 48%;
  text-align: right;
}
.welcome-panel h1 {
  font-family: var(--font-heading);
  font-size: clamp(1.02rem, 1.45vw, 1.24rem);
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1.5;
  margin: 0;
  color: #fff7e2;
  text-shadow: 0 1px 4px rgba(6, 18, 13, 0.78);
  overflow-wrap: anywhere;
}
.welcome-panel > button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  margin-top: 4px;
  padding: 6px 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
  color: #f6db9a;
  font-size: 0.9375rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-decoration: none;
  text-shadow:
    0 2px 8px rgba(6, 18, 13, 0.84),
    0 1px 2px rgba(6, 18, 13, 0.72);
  animation: welcome-prompt-pulse 2.4s ease-in-out infinite;
  transition: color 0.16s ease;
}
.welcome-panel > button:hover,
.welcome-panel > button:focus-visible {
  background: transparent;
  border-color: transparent;
  color: #fff8e4;
  text-decoration: none;
  box-shadow: none;
  animation: none;
}
.welcome-panel > button:focus-visible {
  outline: 2px solid rgba(244, 213, 145, 0.85);
  outline-offset: 4px;
}
.welcome-panel > button:active:not(:disabled) {
  background: transparent;
  box-shadow: none;
  color: #ecd08c;
}
.welcome-loading {
  width: min(368px, 44vw);
  margin: 0 0 6px auto;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
}
.welcome-backdrop-error {
  width: min(388px, 46vw);
  margin: 0 0 4px auto;
  padding: 13px 16px;
  border: 1px solid rgba(214, 177, 102, 0.4);
  border-radius: 10px;
  background: linear-gradient(
    180deg,
    rgba(20, 44, 35, 0.88) 0%,
    rgba(13, 31, 24, 0.93) 100%
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow:
    0 10px 26px rgba(6, 18, 13, 0.38),
    inset 0 1px 0 rgba(255, 245, 222, 0.1);
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: right;
}
.welcome-error-title {
  margin: 0;
  font-size: clamp(0.92rem, 1.25vw, 1.04rem);
  font-weight: 700;
  color: #f6db9a;
}
.welcome-error-detail {
  margin: 0;
  font-size: clamp(0.82rem, 1vw, 0.88rem);
  line-height: 1.5;
  color: #e8dec5;
}
.welcome-error-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
}
.welcome-error-actions button {
  min-height: 44px;
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid rgba(226, 188, 114, 0.48);
  background: rgba(230, 190, 118, 0.14);
  color: #f7dc9b;
  font-size: 0.875rem;
  font-weight: 600;
  text-decoration: none;
  box-shadow: none;
}
.welcome-error-actions button:hover,
.welcome-error-actions button:focus-visible {
  background: rgba(230, 190, 118, 0.25);
  border-color: rgba(244, 213, 145, 0.78);
  color: #fff6dc;
  text-decoration: none;
  outline: none;
}
.welcome-error-actions button.welcome-enter-btn {
  background: linear-gradient(180deg, #e9cb8b 0%, #dab670 100%);
  border-color: #efd59a;
  color: #193126;
  font-weight: 700;
}
.welcome-error-actions button.welcome-enter-btn:hover,
.welcome-error-actions button.welcome-enter-btn:focus-visible {
  background: linear-gradient(180deg, #f2d9a0 0%, #e4c27f 100%);
  border-color: #fae8ba;
  color: #12261d;
}
.welcome-loading-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: clamp(0.84rem, 1.05vw, 0.9rem);
  line-height: 1.4;
  color: #fff6e2;
  text-shadow:
    0 2px 6px rgba(6, 18, 13, 0.82),
    0 1px 2px rgba(6, 18, 13, 0.68);
}
.welcome-loading-stage {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.welcome-loading-pct {
  flex-shrink: 0;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #f0cf86;
}
.welcome-progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 243, 213, 0.14);
  border: 1px solid rgba(230, 190, 118, 0.36);
  box-shadow: inset 0 1px 2px rgba(8, 22, 17, 0.45);
  overflow: hidden;
}
.welcome-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #c99c4a, #e6be76 62%, #f6e0a8);
  transition: width 0.22s ease;
}
@keyframes welcome-rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@keyframes welcome-prompt-pulse {
  0%,
  100% {
    opacity: 0.96;
  }
  50% {
    opacity: 0.9;
  }
}
@keyframes landmark-anchor-in {
  from {
    opacity: 0;
    transform: translate(-50%, -50%) rotate(45deg) scale(0.4);
  }
  to {
    opacity: 1;
    transform: translate(-50%, -50%) rotate(45deg) scale(1);
  }
}
@keyframes landmark-diamond-breathe {
  0%,
  100% {
    box-shadow: 0 0 0 rgba(246, 224, 168, 0);
  }
  50% {
    box-shadow: 0 0 6px rgba(246, 224, 168, 0.35);
  }
}
@keyframes landmark-ready-twinkle {
  0% {
    opacity: 0.6;
    transform: translate(-50%, -50%) rotate(45deg) scale(1.15);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) rotate(45deg) scale(0.9);
  }
}
@media (max-width: 640px) {
  .landmark-layer,
  .landmark-key-hint {
    display: none;
  }
}
@media (max-width: 560px) {
  .welcome-footer {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding-inline: max(16px, var(--safe-left)) max(16px, var(--safe-right));
  }
  .welcome-footer .arrival-brand {
    max-width: 100%;
    margin-bottom: 0;
    gap: 2px;
  }
  .welcome-footer .arrival-brand-title {
    font-size: 0.85rem;
    letter-spacing: 0.03em;
  }
  .welcome-footer .arrival-brand-subtitle {
    font-size: 0.72rem;
    letter-spacing: 0.03em;
  }
  .welcome-panel {
    max-width: 100%;
    text-align: left;
  }
  .welcome-panel h1,
  .welcome-panel > button {
    font-size: 0.88rem;
  }
  .welcome-loading {
    width: 100%;
    margin: 0;
  }
  .welcome-backdrop-error {
    width: 100%;
    margin: 0;
    text-align: left;
  }
  .welcome-error-actions {
    justify-content: flex-start;
  }
}
@media (max-width: 419px) {
  .landmark-narrow-footnote {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .welcome-footer,
  .welcome-panel > button,
  .landmark-callout.stage-anchor .landmark-anchor,
  .landmark-twinkle-dot {
    animation: none;
  }
  .welcome-progress-fill,
  .welcome-panel > button {
    transition: none;
  }
  .landmark-anchor,
  .landmark-nameplate {
    transform: none;
    transition: opacity 200ms ease;
  }
  .landmark-anchor {
    transform: translate(-50%, -50%) rotate(45deg);
  }
  .landmark-leader-path {
    stroke-dashoffset: 0;
    opacity: 0;
    transition: opacity 200ms ease;
  }
  .landmark-callout.stage-line .landmark-leader-path {
    opacity: 1;
  }
  .landmark-twinkle-dot {
    opacity: 0.5;
    transition: opacity 200ms ease;
  }
}
</style>
<style>
html[data-reduced-motion="true"] .arrival-welcome .welcome-footer,
html[data-reduced-motion="true"] .arrival-welcome .welcome-panel > button,
html[data-reduced-motion="true"] .arrival-welcome .landmark-callout.stage-anchor .landmark-anchor,
html[data-reduced-motion="true"] .arrival-welcome .landmark-twinkle-dot {
  animation: none;
}
html[data-reduced-motion="true"] .arrival-welcome .welcome-progress-fill,
html[data-reduced-motion="true"] .arrival-welcome .welcome-panel > button {
  transition: none;
}
html[data-reduced-motion="true"] .arrival-welcome .landmark-anchor {
  transform: translate(-50%, -50%) rotate(45deg);
  transition: opacity 200ms ease;
}
html[data-reduced-motion="true"] .arrival-welcome .landmark-nameplate {
  transform: none;
  transition: opacity 200ms ease;
}
html[data-reduced-motion="true"] .arrival-welcome .landmark-leader-path {
  stroke-dashoffset: 0;
  opacity: 0;
  transition: opacity 200ms ease;
}
html[data-reduced-motion="true"] .arrival-welcome .landmark-callout.stage-line .landmark-leader-path {
  opacity: 1;
}
</style>
