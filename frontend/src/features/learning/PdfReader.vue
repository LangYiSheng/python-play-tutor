<template>
  <div class="pdf-reader" :aria-busy="loading || rendering">
    <div
      ref="readerSurface"
      class="pdf-page-surface"
      :class="{
        'with-narration': !continuous && materialId && hasNarration && !stageOverlayActive,
        'has-top-banner': hasTopBanner && !stageOverlayActive,
        'is-exercise-mode': stageOverlayActive,
        'is-reading-fullscreen': !workspaceFullscreen && isFullscreenFallback && !fullscreenTarget,
      }"
      :data-escape-layer="!workspaceFullscreen && isFullscreen ? 'true' : undefined"
      :data-fullscreen-active="!workspaceFullscreen && isFullscreen ? 'true' : undefined"
    >
      <GamePanelHeader
        class="reader-card-title"
        :title="continuous ? '图文阅读' : headerTitle"
        :icon="continuous ? 'book' : headerIcon"
        :detail="continuous ? title : headerDetail"
        heading
      />
      <slot v-if="hasTopBanner && !stageOverlayActive" name="top-banner" />
      <DocumentStream
        v-if="continuous && doc && !loading && !error && flowItems && activeFlowKey"
        :document="doc" :items="flowItems" :active="activeFlowKey"
        @ready="emit('ready', $event)"
      >
        <template #exercise="{ item }"><slot name="exercise" :item="item" /></template>
        <template #summary><slot name="summary" /></template>
      </DocumentStream>
      <div v-show="!continuous && !stageOverlayActive" ref="stage" class="pdf-page-stage">
        <canvas
          v-show="rendered && !error"
          ref="canvas"
          aria-label="PDF课件当前页"
          aria-describedby="pdf-reading-position"
          role="img"
        ></canvas>
      </div>
      <div
        v-if="!continuous && stageOverlayActive"
        ref="exerciseStage"
        :class="{ 'lecture-quiz': !summaryActive, 'report-stage': summaryActive }"
        class="pdf-exercise-stage"
      >
        <slot v-if="summaryActive" name="summary" />
        <slot v-else name="exercise" :item="undefined" />
      </div>
      <LectureStage
        v-if="materialId"
        ref="lectureRef"
        :key="materialId"
        :material-id="materialId"
        :page-no="page"
        :total-pages="count"
        :page-ready="pageReady"
        :paused-by-block="stageOverlayActive || continuous"
        :next-is-block="nextIsBlock"
        :auto-resume-seq="autoResumeSeq"
        :should-block-advance="shouldBlockAdvance"
        @availability="hasNarration = $event"
        @state="lectureState = $event"
        @page="emit('page', $event)"
        @block-advance="(fromPageNo, nextPlayablePageNo) => emit('blockAdvance', fromPageNo, nextPlayablePageNo)"
        @paused-by-block-active="emit('pausedByBlockActive')"
        @manual-pause="emit('manualPause')"
        @timeline="emit('timeline', $event)"
      />
      <div v-if="error && !stageOverlayActive" class="pdf-reader-state" role="alert">
        <p>{{ error }}</p>
        <button @click="load">重新加载课件</button>
      </div>
      <p v-else-if="loading && !stageOverlayActive" class="pdf-reader-state" role="status">
        正在加载 PDF 课件…
      </p>
      <LessonPlayerBar
        :material-id="materialId"
        :title="title || 'PDF 课件'"
        :current-slide-page="page"
        :total-slides="count"
        :loading="loading"
        :page-ready="pageReady"
        :has-flow="hasFlow"
        :flow-groups="flowGroups"
        :flow-items="flowItems"
        :active-flow-key="activeFlowKey"
        :has-summary="hasSummary"
        :exercise-active="exerciseActive"
        :summary-active="summaryActive"
        :has-prev="hasFlow ? hasPrevFlow : page > 1"
        :has-next="hasFlow ? hasNextFlow : page < count"
        :visited-pages="visitedPages"
        :has-server-read-evidence="hasServerReadEvidence"
        :audio-state="continuous ? undefined : lectureState"
        :request-thumbnail="thumbnails.requestThumbnail"
        :get-cached-thumbnail="thumbnails.getCached"
        :compact="compact"
        :fullscreen-target="resolveFullscreenTarget"
        position-anchor-id="pdf-reading-position"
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
  </div>
</template>
<script setup lang="ts">
import LectureStage, {
  createEmptyLectureState,
  type LectureAudioState,
} from "./LectureStage.vue";
import LessonPlayerBar from "./LessonPlayerBar.vue";
import { usePdfThumbnails } from "./usePdfThumbnails";
import type { LectureSegment } from "../../shared/lectureTimeline";
import type {
  FlowKey,
  LessonFlowExerciseItem,
  LessonFlowGroup,
  LessonFlowItem,
} from "./useLessonFlow";
import GamePanelHeader from "../../shared/GamePanelHeader.vue";
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from "vue";
import { api } from "../../shared/api";
import { pdfCache, type PdfLease } from "../../shared/pdfCache";
import { fitPdfPage } from "../../shared/pdfPageLayout";
import { useWorkspaceFullscreen } from "./workspaceFullscreen";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import "./pdfReader.css";
import DocumentStream from "./DocumentStream.vue";
import { useLessonReader } from "./lessonReader";
const reader = useLessonReader();
const continuous = computed(() => !!reader?.continuous);

const workspaceFullscreen = useWorkspaceFullscreen();
const hasNarration = ref(false);
const lectureRef = ref<InstanceType<typeof LectureStage>>();
const lectureState = ref<LectureAudioState>(createEmptyLectureState());
const readerSurface = ref<HTMLElement>();
const isFullscreenFallback = ref(false);
const isFullscreen = ref(false);

defineSlots<{
  "top-banner"(): unknown;
  exercise(props: { item?: LessonFlowExerciseItem }): unknown;
  summary(): unknown;
}>();
const props = withDefaults(
    defineProps<{
      url: string;
      page: number;
      title?: string;
      kind?: string;
      materialId?: number;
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
  ),
  emit = defineEmits<{
    page: [value: number];
    ready: [page: number | null];
    timeline: [value: LectureSegment[]];
    pageCount: [count: number];
    turnPrev: [];
    turnNext: [];
    selectExercise: [pageId: number];
    selectSummary: [];
    blockAdvance: [fromPageNo: number, nextPlayablePageNo?: number];
    pausedByBlockActive: [];
    manualPause: [];
    fullscreenChange: [active: boolean];
    fullscreenFallbackChange: [active: boolean];
  }>(),
  canvas = ref<HTMLCanvasElement>(),
  stage = ref<HTMLElement>(),
  exerciseStage = ref<HTMLElement>(),
  count = ref(1),
  error = ref(""),
  loading = ref(true),
  rendering = ref(false),
  samePageRerendering = ref(false),
  rendered = ref(false),
  renderedPageNo = ref<number | null>(null);

const stageOverlayActive = computed(
  () => !continuous.value && (props.exerciseActive || props.summaryActive),
);

const pageReady = computed(
  () =>
    !continuous.value && !stageOverlayActive.value &&
    rendered.value &&
    (!rendering.value || samePageRerendering.value) &&
    !loading.value &&
    !error.value,
);

const headerTitle = computed(() => {
  if (props.summaryActive) return "本节总结";
  if (props.exerciseActive) return "随堂练习";
  return props.kind === "presentation" ? "PPT 浏览" : "PDF 浏览";
});

const headerIcon = computed(() => {
  if (props.summaryActive) return "target";
  if (props.exerciseActive) return "practice";
  return "description";
});

const headerDetail = computed(() => {
  if (props.exerciseActive && props.exerciseTitle) return props.exerciseTitle;
  return props.title;
});

let doc: PDFDocumentProxy | undefined,
  currentLease: PdfLease<PDFDocumentProxy> | undefined,
  activeLoadController: AbortController | undefined,
  task: RenderTask | undefined,
  resizeObserver: ResizeObserver | undefined,
  resizeFrame = 0,
  lastSize = "",
  loadGeneration = 0,
  renderGeneration = 0,
  disposed = false;

const thumbnails = usePdfThumbnails(() => doc);

function resolveFullscreenTarget() {
  return props.fullscreenTarget?.() ?? readerSurface.value;
}

function onFullscreenFallbackChange(active: boolean) {
  isFullscreenFallback.value = active;
  emit("fullscreenFallbackChange", active);
}

function onFullscreenChange(active: boolean) {
  isFullscreen.value = active;
  emit("fullscreenChange", active);
}

function ignoreCancellation(error: unknown) {
  return error instanceof Error && ["AbortError", "RenderingCancelledException"].includes(error.name);
}
async function fileSize(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
) {
  try {
    const response = await fetch(url, {
      headers: { ...headers, Range: "bytes=0-0" },
      signal,
    });
    const total = Number(response.headers.get("content-range")?.split("/").pop());
    void response.body?.cancel().catch(() => undefined);
    return Number.isFinite(total) && total > 0 ? total : Number(response.headers.get("content-length")) || 0;
  } catch {
    return 0;
  }
}
async function load() {
  const generation = ++loadGeneration;
  ++renderGeneration;
  activeLoadController?.abort();
  const loadController = new AbortController();
  activeLoadController = loadController;
  thumbnails.clear();
  task?.cancel();
  task = undefined;
  const previousLease = currentLease;
  currentLease = undefined;
  doc = undefined;
  previousLease?.release();
  loading.value = true;
  rendering.value = false;
  samePageRerendering.value = false;
  rendered.value = false;
  renderedPageNo.value = null;
  error.value = "";
  emit("ready", null);
  const current = () =>
    !disposed && generation === loadGeneration && !loadController.signal.aborted;
  try {
    const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    if (!current()) return;
    GlobalWorkerOptions.workerSrc = worker.default;
    const token = api.token();
    const url = props.url.startsWith("/api") ? props.url : `/api${props.url}`;
    const httpHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
    const lease = await pdfCache.acquireLease(
      url,
      async (sharedSignal) => {
        const total = await fileSize(url, httpHeaders ?? {}, sharedSignal);
        if (sharedSignal.aborted) {
          const abortedErr = new Error("Aborted");
          abortedErr.name = "AbortError";
          throw abortedErr;
        }
        const pending = getDocument({
          url,
          length: total || undefined,
          isEvalSupported: false,
          httpHeaders,
          // PDF.js 的说明：关闭流式读取后，disableAutoFetch 才会真正按需取 Range。
          // 首屏只拉当前页所需的 256 KiB 区块，不再整份下载后交给 pdf.js。
          disableAutoFetch: true,
          disableStream: true,
          rangeChunkSize: 256 * 1024,
        });
        const onSharedAbort = () => {
          void pending.destroy().catch(() => undefined);
        };
        if (sharedSignal.aborted) {
          onSharedAbort();
        } else {
          sharedSignal.addEventListener("abort", onSharedAbort, { once: true });
        }
        try {
          const loadedDoc = await pending.promise;
          return { doc: loadedDoc, bytes: total };
        } finally {
          sharedSignal.removeEventListener("abort", onSharedAbort);
        }
      },
      0,
      loadController.signal,
    );
    if (!current()) {
      lease.release();
      return;
    }
    currentLease = lease;
    const loaded = lease.doc;
    doc = loaded;
    count.value = loaded.numPages;
    emit("pageCount", loaded.numPages);
    const valid = Math.min(count.value, Math.max(1, props.page));
    if (valid !== props.page) emit("page", valid);
    if (!stageOverlayActive.value) await render("navigate");
  } catch (cause) {
    if (current() && !ignoreCancellation(cause))
      error.value = cause instanceof Error ? cause.message : "PDF加载失败";
  } finally {
    if (current()) loading.value = false;
  }
}
async function render(reason: "navigate" | "resize" = "navigate") {
  if (continuous.value || !doc || !canvas.value || !stage.value) return;
  const generation = ++renderGeneration,
    document = doc,
    previous = task;
  task = undefined;
  previous?.cancel();
  const targetPage = Math.min(Math.max(1, props.page), document.numPages);
  const isSamePageRerender =
    reason === "resize" &&
    rendered.value &&
    renderedPageNo.value === targetPage &&
    !error.value &&
    !loading.value;
  rendering.value = true;
  samePageRerendering.value = isSamePageRerender;
  if (!isSamePageRerender) {
    emit("ready", null);
    rendered.value = false;
    renderedPageNo.value = null;
  }
  const current = () => !disposed && generation === renderGeneration && document === doc;
  try {
    // PDF.js must finish cancelling before reusing the same canvas.
    await previous?.promise.catch(() => undefined);
    if (!current()) return;
    const page = await document.getPage(targetPage);
    if (!current() || !canvas.value || !stage.value) return;
    const natural = page.getViewport({ scale: 1 }),
      fitted = fitPdfPage(natural.width, natural.height, stage.value.clientWidth, stage.value.clientHeight, window.devicePixelRatio);
    // Hidden tabs have no dimensions; their ResizeObserver renders on reveal.
    if (!fitted) {
      if (isSamePageRerender) {
        rendered.value = false;
        renderedPageNo.value = null;
        emit("ready", null);
      }
      return;
    }
    const view = page.getViewport({ scale: fitted.renderScale }),
      context = canvas.value.getContext("2d");
    if (!context) throw new Error("无法显示课件，请重新加载。");
    canvas.value.width = Math.ceil(view.width);
    canvas.value.height = Math.ceil(view.height);
    canvas.value.style.width = `${fitted.width}px`;
    canvas.value.style.height = `${fitted.height}px`;
    error.value = "";
    const pending = page.render({ canvasContext: context, viewport: view });
    task = pending;
    await pending.promise;
    if (current() && !stageOverlayActive.value) {
      rendered.value = true;
      renderedPageNo.value = targetPage;
      if (!isSamePageRerender) {
        emit("ready", targetPage);
      }
    }
  } catch (cause) {
    if (current() && !ignoreCancellation(cause)) {
      if (isSamePageRerender) {
        rendered.value = false;
        renderedPageNo.value = null;
        emit("ready", null);
      }
      error.value = cause instanceof Error ? cause.message : "课件显示失败";
    }
  } finally {
    if (current()) {
      rendering.value = false;
      samePageRerendering.value = false;
    }
  }
}
function turn(delta: number) {
  emit("page", Math.min(count.value, Math.max(1, props.page + delta)));
}
function onPrev() {
  if (props.hasFlow) emit("turnPrev");
  else turn(-1);
}
function onNext() {
  if (props.hasFlow) emit("turnNext");
  else turn(1);
}
function onSelectSlide(pageNo: number, offsetSeconds?: number) {
  const target = props.hasFlow
    ? pageNo
    : Math.min(Math.max(1, count.value), Math.max(1, pageNo));
  if (continuous.value && reader) reader.jump++;
  if (!stageOverlayActive.value && target === props.page && !props.exerciseActive && !props.summaryActive) {
    if (offsetSeconds !== undefined) {
      lectureRef.value?.applySeekOffset(target, offsetSeconds);
    }
    return;
  }
  emit("page", target);
  if (offsetSeconds !== undefined) {
    void nextTick(() => {
      if (!stageOverlayActive.value && props.page === target) {
        lectureRef.value?.applySeekOffset(target, offsetSeconds);
      }
    });
  }
}
watch(
  () => props.materialId,
  () => {
    hasNarration.value = false;
    lectureState.value = createEmptyLectureState();
  },
);
watch(
  () => props.page,
  () => {
    if (!stageOverlayActive.value) void render("navigate");
  },
);
watch(
  [() => props.activeFlowKey, stageOverlayActive],
  async ([, active]) => {
    if (active && !props.focusQuestionId) {
      await nextTick();
      if (exerciseStage.value) {
        exerciseStage.value.scrollTop = 0;
      }
    }
  },
);
watch([stageOverlayActive, continuous], async ([active, stream], [, wasStream]) => {
  if (stream || wasStream) {
    rendered.value = false;
    renderedPageNo.value = null;
    emit("ready", null);
    if (stream) error.value = doc ? "" : error.value;
  }
  if (active || stream) {
    ++renderGeneration;
    task?.cancel();
    task = undefined;
    rendering.value = false;
    samePageRerendering.value = false;
    return;
  }
  await nextTick();
  if (!rendered.value || renderedPageNo.value !== props.page) {
    void render("navigate");
  }
});
watch(() => props.url, load);
onMounted(() => {
  if (typeof ResizeObserver !== "undefined" && stage.value) {
    resizeObserver = new ResizeObserver((entries) => {
      if (stageOverlayActive.value) return;
      const size = entries[0]?.contentRect,
        key = `${Math.floor(size?.width ?? 0)}:${Math.floor(size?.height ?? 0)}`;
      if (key === lastSize) return;
      lastSize = key;
      cancelAnimationFrame(resizeFrame);
      if (size && size.width > 0 && size.height > 0)
        resizeFrame = requestAnimationFrame(() => void render("resize"));
    });
    resizeObserver.observe(stage.value);
  }
  void load();
});
onBeforeUnmount(() => {
  disposed = true;
  ++loadGeneration;
  ++renderGeneration;
  activeLoadController?.abort();
  activeLoadController = undefined;
  thumbnails.clear();
  currentLease?.release();
  currentLease = undefined;
  doc = undefined;
  task?.cancel();
  resizeObserver?.disconnect();
  cancelAnimationFrame(resizeFrame);
});
</script>
