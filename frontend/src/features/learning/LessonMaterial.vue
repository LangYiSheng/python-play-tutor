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
      <template #exercise><slot name="exercise" /></template>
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
          <slot v-else name="exercise" />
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
        <video
          v-if="material.kind === 'video' && mediaBlob"
          :ref="setVideoElement"
          controls
          :src="mediaBlob"
          @timeupdate="video.updateTime"
          @loadedmetadata="video.restoreVideoPosition"
          preload="metadata"
          class="course-video"
          aria-label="课程视频"
        ></video>
        <p v-if="material.kind === 'video' && !mediaBlob" class="notice">
          {{ mediaError || "正在加载视频…" }}
        </p>
        <p
          v-if="!material.pages.length && !['video'].includes(material.kind) && !stageOverlayActive"
          class="learning-empty"
        >
          当前材料没有可展示内容。
        </p>
        <LessonPlayerBar
          v-if="material.kind !== 'video' && (material.pages.length || hasFlow)"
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
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import type { Material } from "../../shared/types";
import type { LectureSegment } from "../../shared/lectureTimeline";
import LectureStage, {
  createEmptyLectureState,
  type LectureAudioState,
} from "./LectureStage.vue";
import LessonPlayerBar from "./LessonPlayerBar.vue";
import { isSpaceKey, isSpaceShortcutBlocked } from "./playbackShortcut";
import type {
  FlowKey,
  LessonFlowGroup,
  LessonFlowItem,
} from "./useLessonFlow";
import type { useLessonVideo } from "./useLessonVideo";
import { useWorkspaceFullscreen } from "./workspaceFullscreen";

const PdfReader = defineAsyncComponent(() => import("./PdfReader.vue"));
const workspaceFullscreen = useWorkspaceFullscreen();

const props = withDefaults(
  defineProps<{
    material: Material;
    fileUrl: string;
    usesPdfReader: boolean;
    pdfPage: number;
    pageIndex: number;
    mediaBlob: string;
    mediaError: string;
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
  if (props.summaryActive) return "观看总结";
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

function setVideoElement(element: Element | ComponentPublicInstance | null) {
  emit("videoElement", element instanceof HTMLVideoElement ? element : undefined);
}
function onVideoSpaceKeydown(event: KeyboardEvent) {
  if (!isSpaceKey(event) || props.material.kind !== "video" || !props.mediaBlob) {
    return;
  }
  const videoEl = props.video.videoElement.value;
  if (!videoEl || isSpaceShortcutBlocked(event, readingCardRef.value)) {
    return;
  }
  event.preventDefault();
  if (event.repeat) return;
  if (videoEl.paused) {
    void videoEl.play?.()?.catch(() => {});
  } else {
    videoEl.pause?.();
  }
}
onMounted(() => {
  window.addEventListener("keydown", onVideoSpaceKeydown);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onVideoSpaceKeydown);
});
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
