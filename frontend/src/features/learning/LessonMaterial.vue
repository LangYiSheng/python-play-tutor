<template>
  <p v-if="material.status !== 'ready'" class="notice lesson-state-card">
    资料尚未就绪，请稍后再来阅读。
  </p>
  <template v-else>
    <PdfReader
      v-if="usesPdfReader"
      :url="fileUrl"
      :page="pdfPage"
      :title="material.title"
      :kind="material.kind"
      :material-id="material.id"
      :exercise-active="exerciseActive"
      :exercise-title="exerciseTitle"
      :summary-active="summaryActive"
      :has-top-banner="hasTopBanner"
      :next-is-block="nextIsBlock"
      :should-block-advance="shouldBlockAdvance"
      :has-flow="hasFlow"
      :flow-groups="flowGroups"
      :flow-items="flowItems"
      :active-flow-key="activeFlowKey"
      :has-summary="hasSummary"
      :has-prev-flow="hasPrevFlow"
      :has-next-flow="hasNextFlow"
      :visited-pages="visitedPages"
      :has-server-read-evidence="hasServerReadEvidence"
      :compact="compact"
      :focus-question-id="focusQuestionId"
      :auto-resume-seq="autoResumeSeq"
      :fullscreen-target="fullscreenTarget"
      @ready="emit('pageReady', $event)"
      @page-count="emit('pageCount', $event)"
      @timeline="emit('timeline', $event)"
      @page="emit('page', $event)"
      @turn-prev="emit('turnPrev')"
      @turn-next="emit('turnNext')"
      @select-exercise="emit('selectExercise', $event)"
      @select-summary="emit('selectSummary')"
      @block-advance="(fromPageNo, nextPlayablePageNo) => emit('blockAdvance', fromPageNo, nextPlayablePageNo)"
      @paused-by-block-active="emit('pausedByBlockActive')"
      @manual-pause="emit('manualPause')"
      @fullscreen-change="emit('fullscreenChange', $event)"
      @fullscreen-fallback-change="emit('fullscreenFallbackChange', $event)"
    >
      <template #top-banner><slot name="top-banner" /></template>
      <template #exercise="{ item }"><slot name="exercise" :item="item" /></template>
      <template #summary><slot name="summary" /></template>
    </PdfReader>
    <template v-else>
      <div
        ref="readingCardRef"
        class="lesson-reading-card"
        :class="{
          'is-reading-fullscreen': !workspaceFullscreen && isFullscreenFallback && !fullscreenTarget,
          'with-narration': lectureState.hasNarration && !stageOverlayActive,
        }"
        :data-escape-layer="!workspaceFullscreen && isFullscreen ? 'true' : undefined"
        :data-fullscreen-active="!workspaceFullscreen && isFullscreen ? 'true' : undefined"
      >
        <GamePanelHeader
          class="reader-card-title"
          :title="headerTitle"
          :icon="headerIcon"
          :detail="headerDetail"
          heading
        />
        <slot v-if="hasTopBanner && !stageOverlayActive" name="top-banner" />
        <article
          v-if="material.kind !== 'video' && currentPage"
          v-show="!stageOverlayActive"
          class="lesson-text"
          aria-label="当前课件文本"
          tabindex="0"
        >
          <h3 v-if="currentPage.title">{{ currentPage.title }}</h3>
          <p>{{ currentPage.text || "本页没有可显示的文本。" }}</p>
        </article>
        <div
          v-if="material.kind !== 'video' && stageOverlayActive"
          ref="exerciseStage"
          class="lesson-exercise-stage"
        >
          <slot v-if="summaryActive" name="summary" />
          <slot v-else name="exercise" :item="undefined" />
        </div>
        <LectureStage
          v-if="material.kind === 'presentation' && currentPage"
          ref="lectureRef"
          :key="material.id"
          :material-id="material.id"
          :page-no="currentPage.page_no"
          :total-pages="material.pages.length"
          :paused-by-block="stageOverlayActive"
          :next-is-block="nextIsBlock"
          :auto-resume-seq="autoResumeSeq"
          :should-block-advance="shouldBlockAdvance"
          @state="lectureState = $event"
          @page="openLecturePage"
          @block-advance="(fromPageNo, nextPlayablePageNo) => emit('blockAdvance', fromPageNo, nextPlayablePageNo)"
          @paused-by-block-active="emit('pausedByBlockActive')"
          @manual-pause="emit('manualPause')"
          @timeline="emit('timeline', $event)"
        />
        <div
          v-if="material.kind === 'video' && mediaBlob"
          class="course-video-stage"
          :class="{ 'is-paused': !videoPlaying && !videoBuffering }"
          @click="onVideoStageClick"
        >
          <video
            :ref="setVideoElement"
            :src="mediaBlob"
            preload="metadata"
            playsinline
            class="course-video"
            aria-label="课程视频"
            @timeupdate="onVideoTimeUpdate"
            @loadedmetadata="onVideoLoadedMetadata"
            @durationchange="syncVideoMetrics"
            @progress="syncVideoBuffered"
            @play="syncVideoPlayback"
            @playing="onVideoPlaying"
            @pause="syncVideoPlayback"
            @ended="syncVideoPlayback"
            @ratechange="syncVideoPlayback"
            @volumechange="syncVideoVolume"
            @waiting="videoBuffering = true"
            @canplay="onVideoCanPlay"
            @error="onVideoError"
          ></video>
          <span
            v-if="videoBuffering && !videoLoadError"
            class="course-video-center-badge is-buffering"
            aria-hidden="true"
          >
            <GameIcon name="spinner" />
          </span>
          <span
            v-else-if="!videoPlaying && !videoLoadError"
            class="course-video-center-badge"
            aria-hidden="true"
          >
            <GameIcon name="play" />
          </span>
        </div>
        <div
          v-if="material.kind === 'video' && !mediaBlob"
          class="video-load-notice"
          :role="mediaError ? 'alert' : 'status'"
        >
          <p class="notice">{{ mediaError || "正在加载视频…" }}</p>
          <button
            v-if="mediaError"
            type="button"
            class="video-retry-btn"
            :disabled="mediaLoading"
            @click="emit('retryMedia')"
          >
            重试加载视频
          </button>
        </div>
        <p
          v-if="!material.pages.length && !['video'].includes(material.kind) && !stageOverlayActive"
          class="learning-empty"
        >
          当前材料没有可展示内容。
        </p>
        <VideoPlayerBar
          v-if="material.kind === 'video' && mediaBlob"
          ref="videoBarRef"
          :material-id="material.id"
          :title="material.title"
          :current-time="videoCurrentTime"
          :duration="videoDuration"
          :buffered-ratio="videoBufferedRatio"
          :playing="videoPlaying"
          :ready="Boolean(mediaBlob)"
          :speed="videoSpeed"
          :volume="videoVolume"
          :muted="videoMuted"
          :error="videoLoadError"
          :fatal-error="videoFatalError"
          :compact="compact"
          :fullscreen-target="resolveReadingCard"
          @toggle-play="onVideoTogglePlay"
          @seek="onVideoSeek"
          @set-speed="onVideoSetSpeed"
          @set-volume="onVideoSetVolume"
          @toggle-mute="onVideoToggleMute"
          @fullscreen-fallback-change="onFullscreenFallbackChange"
          @fullscreen-change="onFullscreenChange"
        />
        <LessonPlayerBar
          v-else-if="material.kind !== 'video' && (material.pages.length || hasFlow)"
          :material-id="material.id"
          :title="material.title"
          :current-slide-page="currentPage?.page_no ?? 1"
          :total-slides="Math.max(1, material.pages.length)"
          :has-flow="hasFlow"
          :flow-groups="flowGroups"
          :flow-items="flowItems"
          :active-flow-key="activeFlowKey"
          :has-summary="hasSummary"
          :exercise-active="exerciseActive"
          :summary-active="summaryActive"
          :has-prev="hasFlow ? hasPrevFlow : pageIndex > 0"
          :has-next="hasFlow ? hasNextFlow : pageIndex < material.pages.length - 1"
          :visited-pages="visitedPages"
          :has-server-read-evidence="hasServerReadEvidence"
          :audio-state="lectureState"
          :compact="compact"
          :fullscreen-target="resolveReadingCard"
          @turn-prev="onPrev"
          @turn-next="onNext"
          @select-slide="onSelectSlide"
          @select-exercise="emit('selectExercise', $event)"
          @select-summary="emit('selectSummary')"
          @toggle-play="lectureRef?.togglePlay()"
          @set-speed="lectureRef?.setSpeed($event)"
          @set-volume="lectureRef?.setVolume($event)"
          @toggle-mute="lectureRef?.toggleMute()"
          @toggle-subtitles="lectureRef?.toggleSubtitles()"
          @fullscreen-fallback-change="onFullscreenFallbackChange"
          @fullscreen-change="onFullscreenChange"
        />
      </div>
    </template>
  </template>
</template>
<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import type { Material } from "../../shared/types";
import type { LectureSegment } from "../../shared/lectureTimeline";
import LectureStage, {
  createEmptyLectureState,
  type LectureAudioState,
} from "./LectureStage.vue";
import LessonPlayerBar from "./LessonPlayerBar.vue";
import VideoPlayerBar from "./VideoPlayerBar.vue";
import type {
  FlowKey,
  LessonFlowExerciseItem,
  LessonFlowGroup,
  LessonFlowItem,
} from "./useLessonFlow";
import type { useLessonVideo } from "./useLessonVideo";
import { useWorkspaceFullscreen } from "./workspaceFullscreen";

const PdfReader = defineAsyncComponent(() => import("./PdfReader.vue"));
const workspaceFullscreen = useWorkspaceFullscreen();

defineSlots<{
  "top-banner"(): unknown;
  exercise(props: { item?: LessonFlowExerciseItem }): unknown;
  summary(): unknown;
}>();
const props = withDefaults(
  defineProps<{
    material: Material;
    fileUrl: string;
    usesPdfReader: boolean;
    pdfPage: number;
    pageIndex: number;
    mediaBlob: string;
    mediaError: string;
    mediaLoading?: boolean;
    video: ReturnType<typeof useLessonVideo>;
    exerciseActive?: boolean;
    exerciseTitle?: string;
    summaryActive?: boolean;
    hasTopBanner?: boolean;
    nextIsBlock?: boolean;
    shouldBlockAdvance?: (
      fromPageNo: number,
      nextPlayablePageNo: number | undefined,
    ) => boolean;
    hasFlow?: boolean;
    flowGroups?: LessonFlowGroup[];
    flowItems?: LessonFlowItem[];
    activeFlowKey?: FlowKey;
    hasSummary?: boolean;
    hasPrevFlow?: boolean;
    hasNextFlow?: boolean;
    visitedPages?: ReadonlySet<number>;
    hasServerReadEvidence?: boolean;
    compact?: boolean;
    focusQuestionId?: string | null;
    autoResumeSeq?: number;
    fullscreenTarget?: () => HTMLElement | undefined;
  }>(),
  {
    mediaLoading: false,
    exerciseActive: false,
    summaryActive: false,
    hasTopBanner: false,
    nextIsBlock: false,
    shouldBlockAdvance: undefined,
    hasFlow: false,
    flowGroups: undefined,
    flowItems: undefined,
    hasSummary: false,
    hasPrevFlow: false,
    hasNextFlow: false,
    visitedPages: undefined,
    hasServerReadEvidence: false,
    compact: false,
    focusQuestionId: null,
    autoResumeSeq: 0,
    fullscreenTarget: undefined,
  },
);

const readingCardRef = ref<HTMLElement>();
const lectureRef = ref<InstanceType<typeof LectureStage>>();
const lectureState = ref<LectureAudioState>(createEmptyLectureState());
const isFullscreenFallback = ref(false);
const isFullscreen = ref(false);

function resolveReadingCard() {
  return props.fullscreenTarget?.() ?? readingCardRef.value;
}

function onFullscreenFallbackChange(active: boolean) {
  isFullscreenFallback.value = active;
  emit("fullscreenFallbackChange", active);
}

function onFullscreenChange(active: boolean) {
  isFullscreen.value = active;
  emit("fullscreenChange", active);
}

const stageOverlayActive = computed(
  () => props.exerciseActive || props.summaryActive,
);
const headerTitle = computed(() => {
  if (props.summaryActive) return "本节总结";
  if (props.exerciseActive) return "随堂练习";
  return props.material.kind === "video" ? "视频浏览" : "文本浏览";
});
const headerIcon = computed(() => {
  if (props.summaryActive) return "target";
  if (props.exerciseActive) return "practice";
  return props.material.kind === "video" ? "video" : "book";
});
const headerDetail = computed(() => {
  if (props.exerciseActive && props.exerciseTitle) return props.exerciseTitle;
  return props.material.title;
});
const exerciseStage = ref<HTMLElement>();

watch(
  () => props.material.id,
  () => {
    lectureState.value = createEmptyLectureState();
  },
);

watch(
  [() => props.activeFlowKey, stageOverlayActive],
  async ([, active]) => {
    if (!props.usesPdfReader && active && !props.focusQuestionId) {
      await nextTick();
      if (exerciseStage.value) {
        exerciseStage.value.scrollTop = 0;
      }
    }
  },
);

const emit = defineEmits<{
  pageReady: [page: number | null];
  pageCount: [count: number];
  page: [page: number];
  index: [index: number];
  timeline: [segments: LectureSegment[]];
  videoElement: [element: HTMLVideoElement | undefined];
  retryMedia: [];
  turnPrev: [];
  turnNext: [];
  selectExercise: [pageId: number];
  selectSummary: [];
  blockAdvance: [fromPageNo: number, nextPlayablePageNo?: number];
  pausedByBlockActive: [];
  manualPause: [];
  fullscreenChange: [active: boolean];
  fullscreenFallbackChange: [active: boolean];
}>();

const currentPage = computed(() => props.material.pages[props.pageIndex]);

const VIDEO_SPEED_KEY = "video-speed";
const VIDEO_VOLUME_KEY = "video-volume";
const VIDEO_MUTED_KEY = "video-muted";

function readVideoPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeVideoPref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional local playback preference. */
  }
}

function parseSavedVideoSpeed(): number {
  const raw = readVideoPref(VIDEO_SPEED_KEY);
  const parsed = raw !== null ? Number(raw) : 1;
  return Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 2 ? parsed : 1;
}

function parseSavedVideoVolume(): number {
  const raw = readVideoPref(VIDEO_VOLUME_KEY);
  const parsed = raw !== null ? Number(raw) : 80;
  return Number.isFinite(parsed)
    ? Math.round(Math.max(0, Math.min(100, parsed)))
    : 80;
}

const videoBarRef = ref<InstanceType<typeof VideoPlayerBar>>();
const localVideoEl = ref<HTMLVideoElement>();
const videoPlaying = ref(false);
const videoBuffering = ref(false);
const videoCurrentTime = ref(0);
const videoDuration = ref(props.material.duration_seconds ?? 0);
const videoBufferedRatio = ref(0);
const videoSpeed = ref(parseSavedVideoSpeed());
const videoVolume = ref(parseSavedVideoVolume());
const videoMuted = ref(readVideoPref(VIDEO_MUTED_KEY) === "true");
const videoLoadError = ref("");
const videoFatalError = ref(false);
let lastNonZeroVideoVolume = videoVolume.value > 0 ? videoVolume.value : 80;
let stageClickTimer: ReturnType<typeof setTimeout> | undefined;

function clearStageClickTimer() {
  if (stageClickTimer !== undefined) {
    clearTimeout(stageClickTimer);
    stageClickTimer = undefined;
  }
}

function activeVideoEl(): HTMLVideoElement | undefined {
  return props.video.videoElement.value ?? localVideoEl.value;
}

function applyVideoPreferences(el: HTMLVideoElement) {
  el.playbackRate = videoSpeed.value;
  el.volume = Math.max(0, Math.min(1, videoVolume.value / 100));
  el.muted = videoMuted.value || videoVolume.value === 0;
}

function setVideoElement(element: Element | ComponentPublicInstance | null) {
  const el = element instanceof HTMLVideoElement ? element : undefined;
  localVideoEl.value = el;
  emit("videoElement", el);
  if (el) {
    applyVideoPreferences(el);
    syncVideoMetrics();
  }
}

function syncVideoMetrics() {
  const el = activeVideoEl();
  if (!el) return;
  if (Number.isFinite(el.duration) && el.duration > 0) {
    videoDuration.value = el.duration;
  } else if (props.material.duration_seconds && props.material.duration_seconds > 0) {
    videoDuration.value = props.material.duration_seconds;
  }
  if (Number.isFinite(el.currentTime) && el.currentTime >= 0) {
    videoCurrentTime.value = el.currentTime;
  }
  syncVideoBuffered();
}

function syncVideoBuffered() {
  const el = activeVideoEl();
  const total = videoDuration.value;
  if (!el || total <= 0 || !el.buffered || el.buffered.length === 0) {
    videoBufferedRatio.value = 0;
    return;
  }
  const now = el.currentTime;
  let end = 0;
  for (let i = 0; i < el.buffered.length; i += 1) {
    const start = el.buffered.start(i);
    const rangeEnd = el.buffered.end(i);
    if (start <= now + 0.5 && rangeEnd > end) {
      end = rangeEnd;
    }
  }
  if (end === 0) {
    end = el.buffered.end(el.buffered.length - 1);
  }
  videoBufferedRatio.value = Math.max(0, Math.min(1, end / total));
}

function syncVideoPlayback() {
  const el = activeVideoEl();
  if (!el) {
    videoPlaying.value = false;
    return;
  }
  videoPlaying.value = !el.paused && !el.ended;
  if (Number.isFinite(el.playbackRate) && el.playbackRate > 0) {
    videoSpeed.value = el.playbackRate;
  }
  if (el.paused || el.ended) {
    videoBuffering.value = false;
  }
}

function onVideoPlaying() {
  videoBuffering.value = false;
  videoLoadError.value = "";
  videoFatalError.value = false;
  syncVideoPlayback();
}

function onVideoCanPlay() {
  videoBuffering.value = false;
  videoLoadError.value = "";
  videoFatalError.value = false;
  syncVideoMetrics();
}

function syncVideoVolume() {
  const el = activeVideoEl();
  if (!el) return;
  const vol = Math.round(Math.max(0, Math.min(100, el.volume * 100)));
  videoVolume.value = vol;
  if (vol > 0) lastNonZeroVideoVolume = vol;
  videoMuted.value = el.muted || vol === 0;
}

function onVideoTimeUpdate(event: Event) {
  props.video.updateTime(event);
  syncVideoMetrics();
}

function onVideoLoadedMetadata(event: Event) {
  props.video.restoreVideoPosition(event);
  const el = event.target as HTMLVideoElement | null;
  if (el) applyVideoPreferences(el);
  videoLoadError.value = "";
  videoFatalError.value = false;
  syncVideoMetrics();
}

function onVideoError() {
  clearStageClickTimer();
  videoBuffering.value = false;
  videoPlaying.value = false;
  const code = activeVideoEl()?.error?.code;
  if (code === 3 || code === 4) {
    videoFatalError.value = true;
    videoLoadError.value = "当前浏览器不支持此视频格式或视频解码失败。";
  } else {
    videoFatalError.value = false;
    videoLoadError.value = "视频加载中断，可点击播放重试。";
  }
}

function onVideoTogglePlay() {
  const el = activeVideoEl();
  if (!el || videoFatalError.value) return;
  if (el.paused || el.ended) {
    videoLoadError.value = "";
    if (el.error) {
      el.load?.();
    }
    const promise = el.play?.();
    if (promise && typeof promise.catch === "function") {
      void promise.catch((err: unknown) => {
        const name =
          err && typeof err === "object" && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (name === "AbortError") return;
        videoPlaying.value = false;
        if (name === "NotAllowedError") {
          videoLoadError.value = "当前浏览器阻止了自动播放，请再次点击播放。";
        } else if (name === "NotSupportedError") {
          videoFatalError.value = true;
          videoLoadError.value = "当前浏览器不支持此视频格式或视频解码失败。";
        } else {
          videoLoadError.value = "视频播放失败，请稍后重试。";
        }
      });
    }
  } else {
    el.pause?.();
  }
}

const STAGE_DOUBLE_CLICK_MS = 260;

function onVideoStageClick() {
  if (stageClickTimer !== undefined) {
    clearStageClickTimer();
    void videoBarRef.value?.toggleFullscreen();
    return;
  }
  stageClickTimer = setTimeout(() => {
    stageClickTimer = undefined;
    onVideoTogglePlay();
  }, STAGE_DOUBLE_CLICK_MS);
}

function onVideoSeek(seconds: number) {
  const clamped = Math.max(
    0,
    videoDuration.value > 0 ? Math.min(seconds, videoDuration.value) : seconds,
  );
  videoCurrentTime.value = clamped;
  props.video.seekVideo(clamped);
}

function onVideoSetSpeed(rate: number) {
  const clamped = Math.max(0.5, Math.min(2, rate));
  videoSpeed.value = clamped;
  writeVideoPref(VIDEO_SPEED_KEY, String(clamped));
  const el = activeVideoEl();
  if (el) el.playbackRate = clamped;
}

function onVideoSetVolume(vol: number) {
  const next = Math.round(Math.max(0, Math.min(100, vol)));
  videoVolume.value = next;
  if (next > 0) lastNonZeroVideoVolume = next;
  videoMuted.value = next === 0;
  writeVideoPref(VIDEO_VOLUME_KEY, String(next));
  writeVideoPref(VIDEO_MUTED_KEY, String(videoMuted.value));
  const el = activeVideoEl();
  if (el) {
    el.volume = next / 100;
    el.muted = videoMuted.value;
  }
}

function onVideoToggleMute() {
  if (videoMuted.value || videoVolume.value === 0) {
    videoMuted.value = false;
    if (videoVolume.value === 0) {
      videoVolume.value = lastNonZeroVideoVolume;
      writeVideoPref(VIDEO_VOLUME_KEY, String(videoVolume.value));
    }
  } else {
    videoMuted.value = true;
  }
  writeVideoPref(VIDEO_MUTED_KEY, String(videoMuted.value));
  const el = activeVideoEl();
  if (el) {
    el.volume = videoVolume.value / 100;
    el.muted = videoMuted.value;
  }
}

watch(
  () => [props.material.id, props.mediaBlob],
  () => {
    clearStageClickTimer();
    videoPlaying.value = false;
    videoBuffering.value = false;
    videoCurrentTime.value = 0;
    videoDuration.value = props.material.duration_seconds ?? 0;
    videoBufferedRatio.value = 0;
    videoLoadError.value = "";
    videoFatalError.value = false;
  },
);

onBeforeUnmount(() => {
  clearStageClickTimer();
});

watch(
  () => props.video?.videoTime?.value,
  (t) => {
    if (typeof t === "number" && Number.isFinite(t) && t >= 0) {
      videoCurrentTime.value = t;
    }
  },
);
function openLecturePage(pageNo: number) {
  if (props.hasFlow) {
    emit("page", pageNo);
    return;
  }
  const index = props.material.pages.findIndex(page => page.page_no === pageNo);
  if (index >= 0) emit("index", index);
}
function onPrev() {
  if (props.hasFlow) emit("turnPrev");
  else emit("index", props.pageIndex - 1);
}
function onNext() {
  if (props.hasFlow) emit("turnNext");
  else emit("index", props.pageIndex + 1);
}
function onSelectSlide(pageNo: number, offsetSeconds?: number) {
  const currentNo = currentPage.value?.page_no ?? 1;
  if (!stageOverlayActive.value && pageNo === currentNo) {
    if (offsetSeconds !== undefined) {
      lectureRef.value?.applySeekOffset(pageNo, offsetSeconds);
    }
    return;
  }
  openLecturePage(pageNo);
  if (offsetSeconds !== undefined) {
    void nextTick(() => {
      if (!stageOverlayActive.value && currentPage.value?.page_no === pageNo) {
        lectureRef.value?.applySeekOffset(pageNo, offsetSeconds);
      }
    });
  }
}
</script>
