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
      :has-top-banner="hasTopBanner"
      :next-is-block="nextIsBlock"
      :flow-groups="flowGroups"
      :active-flow-key="activeFlowKey"
      :visited-slides="visitedSlides"
      :has-prev-flow="hasPrevFlow"
      :has-next-flow="hasNextFlow"
      :focus-question-id="focusQuestionId"
      @ready="emit('pageReady', $event)"
      @page-count="emit('pageCount', $event)"
      @timeline="emit('timeline', $event)"
      @page="emit('page', $event)"
      @turn-prev="emit('turnPrev')"
      @turn-next="emit('turnNext')"
      @select-flow-item="emit('selectFlowItem', $event)"
      @block-advance="emit('blockAdvance', $event)"
    >
      <template #top-banner><slot name="top-banner" /></template>
      <template #exercise><slot name="exercise" /></template>
    </PdfReader>
    <template v-else>
      <div class="lesson-reading-card">
        <GamePanelHeader
          class="reader-card-title"
          :title="exerciseActive ? '随堂练习' : material.kind === 'video' ? '视频浏览' : '文本浏览'"
          :icon="exerciseActive ? 'practice' : material.kind === 'video' ? 'video' : 'book'"
          :detail="exerciseActive && exerciseTitle ? exerciseTitle : material.title"
          heading
        />
        <slot v-if="hasTopBanner && !exerciseActive" name="top-banner" />
        <article
          v-if="material.kind !== 'video' && currentPage"
          v-show="!exerciseActive"
          class="lesson-text"
          aria-label="当前课件文本"
          tabindex="0"
        >
          <h3 v-if="currentPage.title">{{ currentPage.title }}</h3>
          <p>{{ currentPage.text || "本页没有可显示的文本。" }}</p>
        </article>
        <div
          v-if="material.kind !== 'video' && exerciseActive"
          ref="exerciseStage"
          class="lesson-exercise-stage"
        >
          <slot name="exercise" />
        </div>
        <LectureStage
          v-if="material.kind === 'presentation' && currentPage"
          :material-id="material.id"
          :page-no="currentPage.page_no"
          :total-pages="material.pages.length"
          :paused-by-block="exerciseActive"
          :next-is-block="nextIsBlock"
          @page="openLecturePage"
          @block-advance="emit('blockAdvance', $event)"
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
          v-if="!material.pages.length && !['video'].includes(material.kind) && !exerciseActive"
          class="learning-empty"
        >
          当前材料没有可展示内容。
        </p>
      </div>
      <nav
        v-if="material.kind !== 'video' && (material.pages.length || flowGroups?.length)"
        class="reader-toolbar lesson-pagination"
        aria-label="课件分页"
      >
        <button
          :disabled="flowGroups?.length ? !hasPrevFlow : pageIndex <= 0"
          @click="onPrev"
        >
          <GameIcon name="arrowLeft" /> 上一页
        </button>
        <div class="reader-position" aria-live="polite">
          <span class="pdf-document-title">{{ material.title }}</span>
          <LessonProgressBar
            :groups="flowGroups"
            :active-key="activeFlowKey"
            :current-slide-page="currentPage?.page_no ?? 1"
            :total-slides="material.pages.length"
            :visited-slides="visitedSlides"
            :is-presentation="material.kind === 'presentation'"
            @select-item="emit('selectFlowItem', $event)"
            @select-slide="openLecturePage"
          />
        </div>
        <button
          :disabled="flowGroups?.length ? !hasNextFlow : pageIndex >= material.pages.length - 1"
          @click="onNext"
        >
          下一页 <GameIcon name="arrowRight" />
        </button>
      </nav>
    </template>
  </template>
</template>
<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  ref,
  watch,
  type ComponentPublicInstance,
} from "vue";
import GameIcon from "../../shared/GameIcon.vue";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import type { Material } from "../../shared/types";
import type { LectureSegment } from "../../shared/lectureTimeline";
import LessonProgressBar from "./LessonProgressBar.vue";
import type { FlowKey, LessonFlowGroup } from "./useLessonFlow";
import type { useLessonVideo } from "./useLessonVideo";
const PdfReader = defineAsyncComponent(() => import("./PdfReader.vue"));
const LectureStage = defineAsyncComponent(() => import("./LectureStage.vue"));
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
    hasTopBanner?: boolean;
    nextIsBlock?: boolean;
    flowGroups?: LessonFlowGroup[];
    activeFlowKey?: FlowKey;
    visitedSlides?: Set<number> | number[];
    hasPrevFlow?: boolean;
    hasNextFlow?: boolean;
    focusQuestionId?: string | null;
  }>(),
  {
    exerciseActive: false,
    hasTopBanner: false,
    nextIsBlock: false,
    hasPrevFlow: false,
    hasNextFlow: false,
    focusQuestionId: null,
  },
);
const exerciseStage = ref<HTMLElement>();
watch(
  [() => props.activeFlowKey, () => props.exerciseActive],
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
  selectFlowItem: [key: FlowKey];
  blockAdvance: [fromPageNo: number];
}>();
const currentPage = computed(() => props.material.pages[props.pageIndex]);
function setVideoElement(element: Element | ComponentPublicInstance | null) {
  emit("videoElement", element instanceof HTMLVideoElement ? element : undefined);
}
function openLecturePage(pageNo: number) {
  if (props.flowGroups?.length) {
    emit("page", pageNo);
    return;
  }
  const index = props.material.pages.findIndex(page => page.page_no === pageNo);
  if (index >= 0) emit("index", index);
}
function onPrev() {
  if (props.flowGroups?.length) emit("turnPrev");
  else emit("index", props.pageIndex - 1);
}
function onNext() {
  if (props.flowGroups?.length) emit("turnNext");
  else emit("index", props.pageIndex + 1);
}
</script>
