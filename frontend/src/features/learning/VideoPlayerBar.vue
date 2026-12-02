<template>
  <div
    ref="rootRef"
    class="lesson-player-bar is-video-player has-audio"
    :data-escape-layer="hasActiveEscapeLayer ? 'true' : undefined"
  >
    <p v-if="error" class="lpb-subtitle is-error" role="alert" aria-live="polite">
      {{ error }}
    </p>

    <div class="lpb-shell">
      <div
        v-if="hoverRatio !== null && effectiveDuration > 0"
        class="lpb-video-hover-stamp"
        :style="{ left: `${hoverStampLeft}px` }"
        aria-hidden="true"
      >
        {{ hoverTimeText }}
      </div>

      <!-- Continuous warm-paper video progress track -->
      <div
        ref="trackWrapRef"
        class="lpb-seg-track-wrap"
        :class="{
          'is-track-hovered': isTrackHovered,
          'is-dragging': isDraggingTrack,
        }"
        role="slider"
        tabindex="0"
        aria-label="视频播放进度"
        :aria-valuemin="0"
        :aria-valuemax="sliderMax"
        :aria-valuenow="sliderNow"
        :aria-valuetext="sliderValueText"
        @pointerenter="onTrackPointerEnter"
        @pointermove="onTrackPointerMove"
        @pointerleave="onTrackPointerLeave"
        @pointerdown="onTrackPointerDown"
        @pointerup="onTrackPointerUp"
        @pointercancel="onTrackPointerCancel"
        @keydown="onTrackKeydown"
      >
        <div ref="segTrackRef" class="lpb-seg-track">
          <div
            class="lpb-kp-seg is-current"
            :class="{ 'is-hovered': isTrackHovered || isDraggingTrack }"
            style="flex: 1 1 0%"
          >
            <div class="lpb-kp-visited-strip" aria-hidden="true">
              <div
                class="lpb-kp-visited-cell is-visited"
                :style="{ width: `${bufferedPct}%` }"
              />
            </div>
            <div
              class="lpb-kp-fill"
              :style="{ width: `${playedPct}%` }"
              aria-hidden="true"
            />
          </div>

          <div
            class="lpb-playhead"
            :style="{ left: `${playedPct}%` }"
            aria-hidden="true"
          />

          <div
            class="lpb-hover-pointers"
            :class="{ visible: hoverRatio !== null && effectiveDuration > 0 }"
            :style="{ left: `${hoverPointerLeft}px` }"
            aria-hidden="true"
          />
        </div>
      </div>

      <!-- Single-row bottom control bar matching LessonPlayerBar -->
      <nav class="lpb-ctrl-row" aria-label="视频播放控制">
        <div class="lpb-ctrl-left">
          <button
            type="button"
            class="lpb-ctrl-btn lpb-play-btn"
            :aria-label="playing ? '暂停视频' : '播放视频'"
            :title="playing ? '暂停视频（空格）' : '播放视频（空格）'"
            :disabled="!canTogglePlay"
            @click="emit('togglePlay')"
          >
            <GameIcon :name="playing ? 'pause' : 'play'" />
          </button>

          <span class="lpb-clock">{{ clockText }}</span>
        </div>

        <div class="lpb-ctrl-right">
          <!-- Playback speed menu -->
          <div ref="speedAnchorRef" class="lpb-popover-anchor" @keydown="onSpeedKeydown">
            <button
              ref="speedTriggerRef"
              type="button"
              class="lpb-ctrl-btn lpb-speed-btn"
              :class="{ 'is-active': Math.abs(speed - 1) >= 0.01 }"
              aria-label="视频倍速"
              aria-haspopup="menu"
              :aria-expanded="openMenu === 'speed'"
              @click.stop="toggleMenu('speed')"
            >
              {{ speedButtonLabel }}
            </button>

            <div
              v-if="openMenu === 'speed'"
              class="lpb-up-popover lpb-speed-popover open"
              role="menu"
              aria-label="选择倍速"
              @click.stop
            >
              <button
                v-for="opt in LECTURE_SPEEDS"
                :key="opt"
                type="button"
                class="lpb-speed-opt"
                :class="{ 'is-active': Math.abs(speed - opt) < 0.01 }"
                role="menuitemradio"
                :aria-checked="Math.abs(speed - opt) < 0.01"
                @click="onSelectSpeed(opt)"
              >
                {{ formatSpeedOption(opt) }}
              </button>
            </div>
          </div>

          <!-- Volume + upward vertical slider -->
          <div
            ref="volAnchorRef"
            class="lpb-popover-anchor lpb-vol-anchor"
            @pointerenter="onVolPointerEnter"
            @pointerleave="onVolPointerLeave"
            @focusin="onVolFocusIn"
            @focusout="onVolFocusOut"
            @keydown="onVolKeydown"
          >
            <button
              ref="volBtnRef"
              type="button"
              class="lpb-ctrl-btn lpb-vol-btn"
              :aria-label="effectiveVolume === 0 ? '取消静音' : '静音'"
              :aria-expanded="openMenu === 'vol'"
              :title="effectiveVolume === 0 ? '取消静音' : `音量 ${effectiveVolume}%（点击静音）`"
              @click.stop="emit('toggleMute')"
            >
              <GameIcon :name="volumeIconName" />
            </button>

            <div
              v-if="openMenu === 'vol'"
              class="lpb-up-popover lpb-vol-popover open"
              @click.stop
            >
              <span class="lpb-vol-num">{{ effectiveVolume }}</span>
              <div
                ref="volRailRef"
                class="lpb-vol-rail"
                role="slider"
                tabindex="0"
                aria-label="视频音量"
                aria-orientation="vertical"
                :aria-valuemin="0"
                :aria-valuemax="100"
                :aria-valuenow="effectiveVolume"
                @pointerdown="onVolRailPointerDown"
                @pointermove="onVolRailPointerMove"
                @pointerup="onVolRailPointerUp"
                @pointercancel="onVolRailPointerUp"
                @keydown="onVolRailKeydown"
              >
                <div
                  class="lpb-vol-fill"
                  :style="{ height: `${effectiveVolume}%` }"
                />
                <div
                  class="lpb-vol-thumb"
                  :style="{ bottom: `${effectiveVolume}%` }"
                />
              </div>
            </div>
          </div>

          <!-- Widescreen mode (linked to right learning-support sidebar) -->
          <button
            v-if="showWidescreenBtn"
            type="button"
            class="lpb-ctrl-btn lpb-wide-btn"
            :class="{ 'is-active': isWidescreen }"
            :aria-pressed="isWidescreen"
            :aria-label="isWidescreen ? '展开侧边栏（退出宽屏模式）' : '宽屏模式（收起侧边栏）'"
            :title="isWidescreen ? '展开右侧学习支持栏' : '宽屏模式（收起右侧栏）'"
            @click="toggleWidescreen"
          >
            <GameIcon :name="isWidescreen ? 'panelOpen' : 'wide'" />
          </button>

          <!-- Fullscreen button (covers workspace so sidebar stays toggleable in fullscreen) -->
          <button
            type="button"
            class="lpb-ctrl-btn lpb-full-btn"
            :class="{ 'is-active': isFullscreen }"
            :aria-pressed="isFullscreen"
            :aria-label="isFullscreen ? '退出全屏观看' : '全屏观看'"
            :title="isFullscreen ? '退出全屏观看' : '全屏观看'"
            @click="toggleFullscreen"
          >
            <GameIcon :name="isFullscreen ? 'minimize' : 'maximize'" />
          </button>
        </div>
      </nav>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import { lectureStamp } from "../../shared/lectureTimeline";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import { LECTURE_SPEEDS } from "./LectureStage.vue";
import { isSpaceKey, isSpaceShortcutBlocked } from "./playbackShortcut";
import { useWorkspaceFullscreen } from "./workspaceFullscreen";
import "./lessonPlayerBar.css";

const props = withDefaults(
  defineProps<{
    materialId?: number;
    title?: string;
    currentTime: number;
    duration: number;
    bufferedRatio?: number;
    playing: boolean;
    ready: boolean;
    speed: number;
    volume: number;
    muted: boolean;
    error?: string;
    fatalError?: boolean;
    compact?: boolean;
    fullscreenTarget?: () => HTMLElement | undefined;
  }>(),
  {
    materialId: undefined,
    title: "课程视频",
    bufferedRatio: 0,
    error: "",
    fatalError: false,
    compact: false,
    fullscreenTarget: undefined,
  },
);

const emit = defineEmits<{
  togglePlay: [];
  seek: [seconds: number];
  setSpeed: [speed: number];
  setVolume: [volume: number];
  toggleMute: [];
  fullscreenFallbackChange: [active: boolean];
  fullscreenChange: [active: boolean];
}>();

const sidebar = useWorkspaceSidebar();
const workspaceFullscreen = useWorkspaceFullscreen();

const rootRef = ref<HTMLElement>();
const trackWrapRef = ref<HTMLElement>();
const segTrackRef = ref<HTMLElement>();
const speedAnchorRef = ref<HTMLElement>();
const speedTriggerRef = ref<HTMLButtonElement>();
const volAnchorRef = ref<HTMLElement>();
const volBtnRef = ref<HTMLButtonElement>();
const volRailRef = ref<HTMLElement>();

const openMenu = ref<"speed" | "vol" | null>(null);
const isTrackHovered = ref(false);
const isDraggingTrack = ref(false);
const isDraggingVol = ref(false);
const scrubRatio = ref<number | null>(null);
const hoverRatio = ref<number | null>(null);
const trackWidth = ref(0);
let trackResizeObserver: ResizeObserver | undefined;
let volCloseTimer: number | undefined;
let suppressNextVolFocusOpen = false;

const nativeFullscreen = ref(false);
const fallbackFullscreen = ref(false);
const isFullscreen = computed(() =>
  workspaceFullscreen
    ? workspaceFullscreen.isFullscreen.value
    : nativeFullscreen.value || fallbackFullscreen.value,
);

watch(isFullscreen, (active) => {
  if (!workspaceFullscreen) {
    emit("fullscreenChange", active);
  }
});

const effectiveDuration = computed(() =>
  Number.isFinite(props.duration) && props.duration > 0 ? props.duration : 0,
);

const effectiveCurrentTime = computed(() => {
  if (isDraggingTrack.value && scrubRatio.value !== null && effectiveDuration.value > 0) {
    return scrubRatio.value * effectiveDuration.value;
  }
  if (!Number.isFinite(props.currentTime) || props.currentTime < 0) return 0;
  return effectiveDuration.value > 0
    ? Math.min(props.currentTime, effectiveDuration.value)
    : props.currentTime;
});

const playedPct = computed(() => {
  if (effectiveDuration.value <= 0) return 0;
  return Math.max(0, Math.min(100, (effectiveCurrentTime.value / effectiveDuration.value) * 100));
});

const bufferedPct = computed(() => {
  if (!Number.isFinite(props.bufferedRatio)) return 0;
  return Math.max(0, Math.min(100, props.bufferedRatio * 100));
});

const clockText = computed(
  () => `${lectureStamp(effectiveCurrentTime.value)} / ${lectureStamp(effectiveDuration.value)}`,
);

const sliderMax = computed(() => Math.max(1, Math.round(effectiveDuration.value)));
const sliderNow = computed(() => Math.min(sliderMax.value, Math.round(effectiveCurrentTime.value)));
const sliderValueText = computed(
  () => `${lectureStamp(effectiveCurrentTime.value)} / ${lectureStamp(effectiveDuration.value)}`,
);

const hoverTimeText = computed(() =>
  hoverRatio.value === null ? "" : lectureStamp(hoverRatio.value * effectiveDuration.value),
);

const hoverPointerLeft = computed(() => {
  if (hoverRatio.value === null) return 0;
  return Math.max(0, Math.min(trackWidth.value, hoverRatio.value * trackWidth.value));
});

const hoverStampLeft = computed(() => {
  if (hoverRatio.value === null) return 0;
  const x = 12 + hoverPointerLeft.value;
  const maxWidth = trackWidth.value + 24;
  return Math.max(28, Math.min(Math.max(28, maxWidth - 28), x));
});

const canTogglePlay = computed(() => Boolean(props.ready && !props.fatalError));

const effectiveVolume = computed(() =>
  props.muted ? 0 : Math.round(Math.max(0, Math.min(100, props.volume))),
);

const volumeIconName = computed<"volume" | "volumeLow" | "volumeMute">(() => {
  if (effectiveVolume.value === 0) return "volumeMute";
  if (effectiveVolume.value <= 45) return "volumeLow";
  return "volume";
});

const speedButtonLabel = computed(() =>
  Math.abs(props.speed - 1) < 0.01 ? "倍速" : `${props.speed}x`,
);

function formatSpeedOption(opt: number): string {
  return Number.isInteger(opt) ? `${opt}.0x` : `${opt}x`;
}

const showWidescreenBtn = computed(() => !props.compact);
const isWidescreen = computed(() => sidebar.collapsed.value);

const hasActiveEscapeLayer = computed(
  () => openMenu.value !== null || (!workspaceFullscreen && isFullscreen.value),
);

function measureTrack() {
  const el = segTrackRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  if (rect.width > 0) trackWidth.value = rect.width;
}

function ratioFromClientX(clientX: number): number {
  const el = segTrackRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

function onTrackPointerEnter(event: PointerEvent) {
  isTrackHovered.value = true;
  measureTrack();
  hoverRatio.value = ratioFromClientX(event.clientX);
}

function onTrackPointerMove(event: PointerEvent) {
  isTrackHovered.value = true;
  const ratio = ratioFromClientX(event.clientX);
  hoverRatio.value = ratio;
  if (isDraggingTrack.value) {
    scrubRatio.value = ratio;
  }
}

function onTrackPointerLeave() {
  if (isDraggingTrack.value) return;
  isTrackHovered.value = false;
  hoverRatio.value = null;
}

function onTrackPointerDown(event: PointerEvent) {
  if (event.button !== 0 || effectiveDuration.value <= 0) return;
  isDraggingTrack.value = true;
  isTrackHovered.value = true;
  openMenu.value = null;
  (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
  measureTrack();
  const ratio = ratioFromClientX(event.clientX);
  hoverRatio.value = ratio;
  scrubRatio.value = ratio;
}

function onTrackPointerUp(event: PointerEvent) {
  if (!isDraggingTrack.value) return;
  isDraggingTrack.value = false;
  const el = event.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
  measureTrack();
  const ratio = ratioFromClientX(event.clientX);
  scrubRatio.value = null;
  if (effectiveDuration.value > 0) {
    emit("seek", ratio * effectiveDuration.value);
  }
}

function onTrackPointerCancel(event: PointerEvent) {
  if (!isDraggingTrack.value) return;
  isDraggingTrack.value = false;
  isTrackHovered.value = false;
  scrubRatio.value = null;
  hoverRatio.value = null;
  const el = event.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
}

function onTrackKeydown(event: KeyboardEvent) {
  if (effectiveDuration.value <= 0) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
    event.preventDefault();
    emit("seek", Math.max(0, effectiveCurrentTime.value - 5));
  } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
    event.preventDefault();
    emit("seek", Math.min(effectiveDuration.value, effectiveCurrentTime.value + 5));
  } else if (event.key === "Home") {
    event.preventDefault();
    emit("seek", 0);
  } else if (event.key === "End") {
    event.preventDefault();
    emit("seek", effectiveDuration.value);
  }
}

function toggleMenu(menu: "speed" | "vol") {
  openMenu.value = openMenu.value === menu ? null : menu;
}

function onSelectSpeed(opt: number) {
  emit("setSpeed", opt);
  closeSpeedAndFocusButton();
}

function isFocusInsideSpeed(): boolean {
  return Boolean(
    speedAnchorRef.value &&
      typeof document !== "undefined" &&
      document.activeElement &&
      speedAnchorRef.value.contains(document.activeElement),
  );
}

function closeSpeedAndFocusButton() {
  openMenu.value = null;
  speedTriggerRef.value?.focus();
}

function onSpeedKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || openMenu.value !== "speed") return;
  event.preventDefault();
  event.stopPropagation();
  closeSpeedAndFocusButton();
}

function isFocusInsideVol(): boolean {
  return Boolean(
    volAnchorRef.value &&
      typeof document !== "undefined" &&
      document.activeElement &&
      volAnchorRef.value.contains(document.activeElement),
  );
}

function clearVolCloseTimer() {
  if (volCloseTimer !== undefined) {
    window.clearTimeout(volCloseTimer);
    volCloseTimer = undefined;
  }
}

function closeVolAndFocusButton() {
  clearVolCloseTimer();
  openMenu.value = null;
  suppressNextVolFocusOpen = true;
  volBtnRef.value?.focus();
  suppressNextVolFocusOpen = false;
}

function onVolPointerEnter() {
  clearVolCloseTimer();
  openMenu.value = "vol";
}

function onVolPointerLeave() {
  if (isDraggingVol.value || isFocusInsideVol()) return;
  volCloseTimer = window.setTimeout(() => {
    volCloseTimer = undefined;
    if (openMenu.value === "vol" && !isFocusInsideVol()) {
      openMenu.value = null;
    }
  }, 180);
}

function onVolFocusIn() {
  clearVolCloseTimer();
  if (suppressNextVolFocusOpen) return;
  openMenu.value = "vol";
}

function onVolFocusOut(event: FocusEvent) {
  if (isDraggingVol.value) return;
  const nextTarget = event.relatedTarget as Node | null;
  if (nextTarget && volAnchorRef.value?.contains(nextTarget)) return;
  clearVolCloseTimer();
  if (openMenu.value === "vol") openMenu.value = null;
}

function onVolKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || openMenu.value !== "vol") return;
  event.preventDefault();
  event.stopPropagation();
  closeVolAndFocusButton();
}

function setVolumeFromClientY(clientY: number) {
  const rail = volRailRef.value;
  if (!rail) return;
  const rect = rail.getBoundingClientRect();
  if (rect.height <= 0) return;
  const ratio = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
  emit("setVolume", Math.round(ratio * 100));
}

function onVolRailPointerDown(event: PointerEvent) {
  if (event.button !== 0) return;
  isDraggingVol.value = true;
  (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
  setVolumeFromClientY(event.clientY);
}

function onVolRailPointerMove(event: PointerEvent) {
  if (!isDraggingVol.value) return;
  setVolumeFromClientY(event.clientY);
}

function onVolRailPointerUp(event: PointerEvent) {
  if (!isDraggingVol.value) return;
  isDraggingVol.value = false;
  const el = event.currentTarget as HTMLElement | null;
  if (el?.hasPointerCapture?.(event.pointerId)) {
    el.releasePointerCapture(event.pointerId);
  }
}

function onVolRailKeydown(event: KeyboardEvent) {
  if (event.key === "ArrowUp" || event.key === "ArrowRight") {
    event.preventDefault();
    emit("setVolume", Math.min(100, effectiveVolume.value + 5));
  } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
    event.preventDefault();
    emit("setVolume", Math.max(0, effectiveVolume.value - 5));
  } else if (event.key === "Home") {
    event.preventDefault();
    emit("setVolume", 0);
  } else if (event.key === "End") {
    event.preventDefault();
    emit("setVolume", 100);
  }
}

function toggleWidescreen() {
  if (sidebar.collapsed.value) sidebar.expand();
  else sidebar.collapse();
}

function setFallbackFullscreen(active: boolean) {
  if (fallbackFullscreen.value === active) return;
  fallbackFullscreen.value = active;
  emit("fullscreenFallbackChange", active);
}

async function exitFullscreen() {
  if (workspaceFullscreen) {
    await workspaceFullscreen.exitFullscreen();
    return;
  }
  if (typeof document !== "undefined" && document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      /* Ignore fullscreen exit rejections. */
    }
  }
  nativeFullscreen.value = false;
  setFallbackFullscreen(false);
}

async function toggleFullscreen() {
  if (workspaceFullscreen) {
    await workspaceFullscreen.toggleFullscreen();
    return;
  }
  if (isFullscreen.value) {
    await exitFullscreen();
    return;
  }
  const target = props.fullscreenTarget?.();
  if (target && typeof target.requestFullscreen === "function") {
    try {
      await target.requestFullscreen();
      nativeFullscreen.value = document.fullscreenElement === target;
      if (!nativeFullscreen.value) setFallbackFullscreen(true);
      return;
    } catch {
      setFallbackFullscreen(true);
      return;
    }
  }
  setFallbackFullscreen(true);
}

function onFullscreenChange() {
  const target = props.fullscreenTarget?.();
  nativeFullscreen.value = Boolean(
    target && typeof document !== "undefined" && document.fullscreenElement === target,
  );
  void nextTick(measureTrack);
}

function onDocumentClick(event: MouseEvent) {
  if (!openMenu.value) return;
  const target = event.target as HTMLElement | null;
  if (target && rootRef.value?.contains(target) && target.closest(".lpb-popover-anchor")) {
    return;
  }
  openMenu.value = null;
}

function onWindowKeydown(event: KeyboardEvent) {
  if (isSpaceKey(event)) {
    if (
      !canTogglePlay.value ||
      openMenu.value === "speed" ||
      isSpaceShortcutBlocked(event, rootRef.value)
    ) {
      return;
    }
    event.preventDefault();
    if (!event.repeat) {
      emit("togglePlay");
    }
    return;
  }
  if (event.key !== "Escape" || event.isComposing) return;
  if (openMenu.value !== null) {
    const restoreVol = openMenu.value === "vol" && isFocusInsideVol();
    const restoreSpeed = openMenu.value === "speed" && isFocusInsideSpeed();
    event.preventDefault();
    event.stopPropagation();
    if (restoreVol) closeVolAndFocusButton();
    else if (restoreSpeed) closeSpeedAndFocusButton();
    else openMenu.value = null;
    return;
  }
  if (!workspaceFullscreen && isFullscreen.value) {
    event.preventDefault();
    event.stopPropagation();
    void exitFullscreen();
  }
}

watch(
  () => props.materialId,
  () => {
    openMenu.value = null;
    isTrackHovered.value = false;
    isDraggingTrack.value = false;
    scrubRatio.value = null;
    hoverRatio.value = null;
    void nextTick(measureTrack);
  },
);

watch([() => props.compact, isWidescreen, isFullscreen], () => {
  void nextTick(measureTrack);
});

onMounted(() => {
  measureTrack();
  if (typeof ResizeObserver !== "undefined" && segTrackRef.value) {
    trackResizeObserver = new ResizeObserver(() => measureTrack());
    trackResizeObserver.observe(segTrackRef.value);
  }
  document.addEventListener("click", onDocumentClick);
  if (!workspaceFullscreen) {
    document.addEventListener("fullscreenchange", onFullscreenChange);
  }
  window.addEventListener("keydown", onWindowKeydown);
});

onBeforeUnmount(() => {
  clearVolCloseTimer();
  trackResizeObserver?.disconnect();
  document.removeEventListener("click", onDocumentClick);
  if (!workspaceFullscreen) {
    document.removeEventListener("fullscreenchange", onFullscreenChange);
    if (isFullscreen.value) void exitFullscreen();
  }
  window.removeEventListener("keydown", onWindowKeydown);
});

defineExpose({ toggleFullscreen });
</script>
