<template>
  <LearningSplitLayout
    ref="splitLayoutRef"
    class="lesson-workspace"
    :class="{
      'is-workspace-fullscreen': isWorkspaceFullscreen,
      'is-workspace-fullscreen-fallback': isWorkspaceFullscreenFallback,
    }"
    :data-escape-layer="isWorkspaceFullscreen ? 'true' : undefined"
    :data-fullscreen-active="isWorkspaceFullscreen ? 'true' : undefined"
    :has-support="true"
    :compact="compact"
  >
    <button
      v-if="isWorkspaceFullscreen && sidebarCollapsed && !compact"
      type="button"
      class="lesson-fullscreen-sidebar-expand"
      aria-label="展开学习支持"
      title="展开右侧学习支持栏（学习目标 / 快速跳转 / 助教）"
      @click="sidebar.expand()"
    >
      <GameIcon name="panelOpen" />
      <span>展开学习支持</span>
    </button>
    <nav
      v-if="compact"
      class="workspace-view-switch game-segmented"
      aria-label="课程与助教视图"
    >
      <button
        :aria-pressed="!showAssistant"
        aria-controls="lesson-reading-region"
        @click="switchView(false)"
      >
        课程内容
      </button>
      <button
        :aria-pressed="showAssistant"
        aria-controls="lesson-assistant-region"
        @click="switchView(true)"
      >
        目标与助教
      </button>
    </nav>
    <section
      id="lesson-reading-region"
      class="lesson-content"
      tabindex="-1"
      aria-label="课程内容"
      :hidden="compact && showAssistant"
      :inert="compact && showAssistant"
      :aria-busy="loading"
    >
      <p v-if="error" class="error lesson-state-card" role="alert">
        {{ error }}
      </p>
      <p v-if="loading" class="learning-empty lesson-state-card" role="status">
        正在读取课程内容…
      </p>
      <LessonMaterial
        v-else-if="material"
        :key="material.id"
        :material="material"
        :file-url="fileUrl"
        :uses-pdf-reader="usesPdfReader"
        :pdf-page="pdfPage"
        :page-index="pageIndex"
        :media-blob="mediaBlob"
        :media-error="mediaError"
        :media-loading="mediaLoading"
        :video="video"
        :exercise-active="Boolean(lessonFlow.activeExercise.value)"
        :exercise-title="lessonFlow.activeExercise.value?.title"
        :summary-active="lessonFlow.isSummaryActive.value"
        :has-top-banner="
          Boolean(
            insertedPagesError ||
              (lessonFlow.reviewBacktrack.value && !stageOverlayActive),
          )
        "
        :next-is-block="lessonFlow.nextIsExercise.value"
        :should-block-advance="lessonFlow.shouldBlockLectureAdvance"
        :has-flow="material.kind !== 'video' && lessonFlow.flowItems.value.length > 0"
        :flow-groups="lessonFlow.flowGroups.value"
        :flow-items="lessonFlow.flowItems.value"
        :active-flow-key="lessonFlow.activeFlowKey.value"
        :has-summary="lessonFlow.hasSummary.value"
        :has-prev-flow="lessonFlow.hasPrev.value"
        :has-next-flow="!insertedPagesBlocked && lessonFlow.hasNext.value"
        :visited-pages="outlineVisitedPages"
        :has-server-read-evidence="hasServerReadEvidence"
        :compact="compact"
        :focus-question-id="lessonFlow.focusQuestionId.value"
        :auto-resume-seq="autoResumeSeq"
        @video-element="video.videoElement.value = $event"
        @retry-media="retryMedia"
        @page="onMaterialPage"
        @page-ready="onPdfPageReady(material.id, $event)"
        @page-count="onPdfPageCount"
        @index="onMaterialIndex"
        @turn-prev="lessonFlow.goPrev()"
        @turn-next="onTurnNext"
        @select-exercise="selectExercisePage"
        @select-summary="selectSummaryPage"
        @block-advance="onLectureBlockAdvance"
        @paused-by-block-active="onLecturePausedByBlock"
        @manual-pause="resumeNarrationExerciseId = null"
        @timeline="lectureSegments = $event"
      >
        <template #top-banner>
          <div
            v-if="insertedPagesError"
            class="inserted-pages-error-banner"
            role="alert"
          >
            <GameIcon name="alertCircle" />
            <span class="inserted-pages-error-text">
              随堂练习加载失败：{{ insertedPagesError }}
            </span>
            <button
              type="button"
              class="inserted-pages-retry-btn"
              :disabled="insertedPagesLoading"
              @click="retryInsertedPages"
            >
              <span>重试加载随堂练习</span>
            </button>
          </div>
          <div
            v-else-if="lessonFlow.reviewBacktrack.value && !stageOverlayActive"
            class="review-backtrack-banner"
            role="region"
            aria-label="错题回溯提示"
          >
            <GameIcon name="book" />
            <span class="review-backtrack-text">
              <template v-if="lessonFlow.reviewBacktrack.value.knowledgePointTitle">
                正在回看知识点「{{ lessonFlow.reviewBacktrack.value.knowledgePointTitle }}」第
                {{ lessonFlow.activeSlidePageNo.value }} 页
              </template>
              <template v-else>
                正在回看第 {{ lessonFlow.activeSlidePageNo.value }} 页课件
              </template>
            </span>
            <button
              type="button"
              class="review-backtrack-return"
              @click="lessonFlow.returnFromReviewBacktrack()"
            >
              <GameIcon name="arrowLeft" />
              <span>返回刚才的练习页重做</span>
            </button>
            <button
              type="button"
              class="review-backtrack-close"
              aria-label="关闭回溯提示"
              title="关闭回溯提示"
              @click="lessonFlow.dismissReviewBacktrack()"
            >
              <GameIcon name="close" />
            </button>
          </div>
        </template>
        <template #exercise>
          <InlineExerciseCard
            v-if="lessonFlow.activeExercise.value"
            :material-id="material.id"
            :classroom-id="session.classroomId"
            :page="lessonFlow.activeExercise.value"
            :knowledge-point-title="
              lessonFlow.activeItem.value?.kind === 'exercise'
                ? lessonFlow.activeItem.value.knowledgePointTitle
                : null
            "
            :gate-blocked="lessonFlow.gateBlocked.value"
            :has-next="!insertedPagesBlocked && lessonFlow.hasNext.value"
            :draft-cache="inlineDraftCache"
            :storage-key-prefix="readingKey"
            :can-persist-draft="currentOwner"
            :focus-question-id="lessonFlow.focusQuestionId.value"
            :focus-question-seq="lessonFlow.focusQuestionSeq.value"
            :commit-result="onExerciseSubmitted"
            @submitted="onExerciseSubmitted"
            @continue-next="onTurnNext"
            @skip-next="onTurnNext"
            @review-slide="onReviewSlide"
            @ask-assistant="onAskAssistant"
            @active-question-page-change="activeInlineQuestionPageNo = $event"
          />
        </template>
        <template #summary>
          <LessonSummaryCard
            v-if="lessonFlow.isSummaryActive.value"
            :material-title="material.title"
            :slides="lessonFlow.slideDescriptors.value"
            :visited-pages="confirmedVisitedPageSet"
            :read-tracking-ready="hasServerReadEvidence"
            :knowledge-segments="knowledgeSegments"
            :exercises="lessonFlow.sortedExercises.value"
            @select-slide="lessonFlow.goToSlide($event)"
            @redo-exercise="lessonFlow.goToExercise($event.pageId, $event.questionId)"
          />
        </template>
      </LessonMaterial>
    </section>
    <LearningSupportPanel
      v-if="material"
      id="lesson-assistant-region"
      ref="supportPanel"
      :key="material.id"
      tabindex="-1"
      :hidden="compact && !showAssistant"
      :inert="compact && !showAssistant"
      :aria-hidden="compact && !showAssistant"
      :material-id="material.id"
      :allowed="material.status === 'ready'"
      :page-no="effectiveSupportPageNo"
      :video-time="currentContext.video_time"
      :assistant-state="assistantState"
      :assistant-context-label="linkedExerciseContext?.label"
      :role-name="roleName"
      :portrait-url="rolePortrait"
      :sprite="session.world?.default_role?.sprite"
      :goals="learningGoals"
      :outline="documentOutline"
      :structured-outline="hasStructuredFlow ? lessonFlow.structuredOutline.value : undefined"
      :has-summary-outline="hasStructuredFlow && lessonFlow.hasSummary.value"
      :active-flow-key="hasStructuredFlow ? lessonFlow.activeFlowKey.value : undefined"
      :time-outline="videoOutline"
      @cite="cite"
      @select-page="readRequiredPage"
      @select-exercise="selectExercisePage"
      @select-summary="selectSummaryPage"
      @select-time="seekVideo"
      @clear-assistant-context="linkedExerciseContext = null"
    >
      <template v-if="hasChapterGoalsPanel" #goals>
        <ChapterGoals
          :chapter-id="resolvedChapterId"
          :current="effectiveChapterTask?.id"
          :fallback-title="material.title"
          :current-task-override="effectiveChapterTask"
          :knowledge-points="materialKnowledgeGoals"
          @select-knowledge-point="onSelectKnowledgePointGoal"
        />
        <p v-if="chapterError" class="error" role="alert">
          {{ chapterError }} <button @click="retryChapter">重试保存</button>
        </p>
      </template>
      <template #goals-footer>
        <p v-if="material?.notice" class="notice">{{ material.notice }}</p>
      </template>
    </LearningSupportPanel>
  </LearningSplitLayout>
</template>
<script setup lang="ts">
import {
  computed,
  onMounted,
  onBeforeUnmount,
  nextTick,
  ref,
  watch,
} from "vue";
import type { AnswerValue } from "../../../../shared/questions";
import type { AssistantState } from "../../shared/assistantState";
import { useSession } from "../../shared/session";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import { notify } from "../../shared/api";
import GameIcon from "../../shared/GameIcon.vue";
import { learningContext } from "../../shared/learningContext";
import LearningSupportPanel from "../support/LearningSupportPanel.vue";
import LearningSplitLayout from "../support/LearningSplitLayout.vue";
import { useLessonVideo } from "./useLessonVideo";
import "../support/learningUi.css";
import "./lessonUi.css";
import "./inlineExerciseUi.css";
import ChapterGoals, { type KnowledgePointGoalItem } from "../ChapterGoals.vue";
import {
  useChapterParticipation,
  type ParticipationSample,
} from "./useChapterParticipation";
import InlineExerciseCard, { type InlineDraftRecord } from "./InlineExerciseCard.vue";
import LessonSummaryCard from "./LessonSummaryCard.vue";
import {
  fetchInsertedPages,
  type StudentInsertedPage,
  type StudentKnowledgeSegment,
  type SubmitInsertedPageResult,
} from "./insertedPagesApi";
import LessonMaterial from "./LessonMaterial.vue";
import {
  computeInsertedPageProgress,
  findSegmentForPage,
  resolveExerciseState,
  useLessonFlow,
} from "./useLessonFlow";
import { useLessonSource } from "./useLessonSource";
import { provideWorkspaceFullscreen } from "./workspaceFullscreen";

const props = defineProps<{
  initialPage?: number;
  initialVideoTime?: number;
  materialId: number;
  chapterId?: number;
}>();

const emit = defineEmits<{
  activeMaterial: [payload: { materialId: number; chapterId?: number }];
}>();

const session = useSession();
const contextUserId = session.user?.id;
const contextClassroomId = session.classroomId;
const showAssistant = ref(false);
const compact = ref(false);
const sidebar = useWorkspaceSidebar();
const sidebarCollapsed = sidebar.collapsed;
const splitLayoutRef = ref<InstanceType<typeof LearningSplitLayout>>();
const nativeWorkspaceFullscreen = ref(false);
const isWorkspaceFullscreenFallback = ref(false);
const isWorkspaceFullscreen = computed(
  () => nativeWorkspaceFullscreen.value || isWorkspaceFullscreenFallback.value,
);
const resumeNarrationExerciseId = ref<number | null>(null);
const activeInlineQuestionPageNo = ref<number | null>(null);
const autoResumeSeq = ref(0);
let unmounting = false;

function getFullscreenContainer() {
  return splitLayoutRef.value?.rootElement;
}

async function restoreFocusAfterFullscreenExit() {
  await nextTick();
  if (unmounting) return;
  const root = getFullscreenContainer();
  if (!root) return;
  const fullBtn = root.querySelector<HTMLElement>(".lpb-full-btn:not(:disabled)");
  if (fullBtn) {
    fullBtn.focus({ preventScroll: true });
    return;
  }
  document
    .getElementById("lesson-reading-region")
    ?.focus({ preventScroll: true });
}

async function exitWorkspaceFullscreen() {
  const root = getFullscreenContainer();
  if (
    typeof document !== "undefined" &&
    document.fullscreenElement &&
    (!root || document.fullscreenElement === root)
  ) {
    try {
      await document.exitFullscreen();
    } catch {
      /* Ignore fullscreen exit rejections. */
    }
  }
  nativeWorkspaceFullscreen.value = false;
  isWorkspaceFullscreenFallback.value = false;
}

async function toggleWorkspaceFullscreen() {
  if (isWorkspaceFullscreen.value) {
    await exitWorkspaceFullscreen();
    return;
  }
  const target = getFullscreenContainer();
  if (target && typeof target.requestFullscreen === "function") {
    try {
      await target.requestFullscreen();
      nativeWorkspaceFullscreen.value = document.fullscreenElement === target;
      if (!nativeWorkspaceFullscreen.value) {
        isWorkspaceFullscreenFallback.value = true;
      }
      return;
    } catch {
      isWorkspaceFullscreenFallback.value = true;
      return;
    }
  }
  isWorkspaceFullscreenFallback.value = true;
}

function onWorkspaceFullscreenChange() {
  const target = getFullscreenContainer();
  nativeWorkspaceFullscreen.value = Boolean(
    target &&
      typeof document !== "undefined" &&
      document.fullscreenElement === target,
  );
}

function onWorkspaceEscapeKeydown(event: KeyboardEvent) {
  if (
    event.key !== "Escape" ||
    event.defaultPrevented ||
    event.isComposing ||
    !isWorkspaceFullscreen.value
  ) {
    return;
  }
  const root = getFullscreenContainer();
  if (
    (event.target instanceof Element &&
      event.target.closest('[role="combobox"][aria-expanded="true"]')) ||
    root?.querySelector('[data-escape-layer="true"]')
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) {
    void exitWorkspaceFullscreen();
  }
}

watch(isWorkspaceFullscreen, (active, wasActive) => {
  if (wasActive && !active && !unmounting) {
    void restoreFocusAfterFullscreenExit();
  }
});

provideWorkspaceFullscreen({
  isFullscreen: isWorkspaceFullscreen,
  isFallbackFullscreen: isWorkspaceFullscreenFallback,
  toggleFullscreen: toggleWorkspaceFullscreen,
  exitFullscreen: exitWorkspaceFullscreen,
});

watch(sidebarCollapsed, (value) => {
  if (value) showAssistant.value = false;
});
let compactMedia: MediaQueryList | undefined;
let insertedGeneration = 0;

const knowledgeSegments = ref<StudentKnowledgeSegment[]>([]);
const insertedPages = ref<StudentInsertedPage[]>([]);
const insertedPagesLoading = ref(false);
const insertedPagesError = ref("");
const insertedPagesHydrated = ref(false);
let pendingSavedInsertedPageRaw: string | null = null;
const pdfTotalPages = ref(0);
const renderedPage = ref<number | null>(null);
const inlineDraftCache = new Map<string, InlineDraftRecord>();
const linkedExerciseContext = ref<{
  insertedPageId: number;
  questionId: string;
  pageNo: number;
  label: string;
} | null>(null);

const {
  material,
  loading,
  error,
  pageIndex,
  pdfPage,
  pendingSavedPdf,
  deferredRestorePage,
  mediaBlob,
  mediaError,
  mediaLoading,
  currentPage,
  usesPdfReader,
  readingKey,
  fileUrl,
  currentOwner,
  load,
  retryMedia,
  selectPage,
  reconcilePdfTotalPages,
  showCitation,
} = useLessonSource({
  userId: contextUserId,
  classroomId: contextClassroomId,
  currentOwner: () =>
    session.user?.id === contextUserId &&
    session.classroomId === contextClassroomId,
  materialId: () => props.materialId,
  initialPage: () => props.initialPage,
  shouldDeferRestore: (loaded) =>
    loaded.kind !== "video" && loaded.status === "ready",
  beforeLoad: () => {
    video.resetVideo();
    renderedPage.value = null;
    knowledgeSegments.value = [];
    insertedPages.value = [];
    insertedPagesLoading.value = false;
    insertedPagesError.value = "";
    insertedPagesHydrated.value = false;
    pendingSavedInsertedPageRaw = null;
    pdfTotalPages.value = 0;
    inlineDraftCache.clear();
    linkedExerciseContext.value = null;
    resumeNarrationExerciseId.value = null;
  },
});

const supportsInsertedPages = computed(
  () =>
    Boolean(
      material.value &&
        material.value.kind !== "video" &&
        material.value.status === "ready",
    ),
);

const insertedPagesReady = computed(
  () =>
    !supportsInsertedPages.value ||
    (insertedPagesHydrated.value &&
      !insertedPagesLoading.value &&
      !insertedPagesError.value),
);

const insertedPagesBlocked = computed(
  () =>
    material.value?.kind !== "video" &&
    (insertedPagesLoading.value || Boolean(insertedPagesError.value)),
);

const lectureSegments = ref<
  import("../../shared/lectureTimeline").LectureSegment[]
>([]);

const activeMaterialId = computed(
  () => material.value?.id ?? props.materialId,
);

const resolvedChapterId = computed(() => {
  const mId = activeMaterialId.value;
  if (mId === props.materialId && props.chapterId !== undefined) {
    return props.chapterId;
  }
  if (
    props.chapterId !== undefined &&
    session.taskChapters
      .find((c) => c.id === props.chapterId)
      ?.tasks.some((t) => t.kind === "reading" && t.material_id === mId)
  ) {
    return props.chapterId;
  }
  return session.taskChapters.find((c) =>
    c.tasks.some((t) => t.kind === "reading" && t.material_id === mId),
  )?.id;
});

watch(
  [activeMaterialId, resolvedChapterId],
  ([materialId, chapterId]) => {
    emit("activeMaterial", { materialId, chapterId });
  },
  { immediate: true },
);

const chapterTask = computed(() =>
  resolvedChapterId.value !== undefined
    ? session.taskChapters
        .find((c) => c.id === resolvedChapterId.value)
        ?.tasks.find(
          (t) => t.kind === "reading" && t.material_id === activeMaterialId.value,
        )
    : undefined,
);

const latestParticipationTaskRef = ref<
  import("../../shared/chapterTasks").ChapterTask | null
>(null);

const matchingParticipationTask = computed(() => {
  const task = latestParticipationTaskRef.value;
  if (!task) return null;
  if (
    task.material_id !== undefined &&
    task.material_id !== activeMaterialId.value
  ) {
    return null;
  }
  return task;
});

const effectiveChapterTask = computed(() => {
  if (resolvedChapterId.value === undefined) return null;
  if (chapterTask.value && matchingParticipationTask.value) {
    return chapterTask.value.id === matchingParticipationTask.value.id
      ? { ...chapterTask.value, ...matchingParticipationTask.value }
      : chapterTask.value;
  }
  return chapterTask.value ?? matchingParticipationTask.value ?? null;
});

const hasServerReadEvidence = computed(() =>
  Boolean(effectiveChapterTask.value),
);

const confirmedVisitedPageSet = computed<ReadonlySet<number>>(() => {
  const pages = new Set<number>();
  if (resolvedChapterId.value === undefined) return pages;
  for (const p of chapterTask.value?.visited_pages ?? []) {
    if (Number.isInteger(p) && p > 0) pages.add(p);
  }
  for (const p of matchingParticipationTask.value?.visited_pages ?? []) {
    if (Number.isInteger(p) && p > 0) pages.add(p);
  }
  return pages;
});

const outlineVisitedPages = computed<ReadonlySet<number> | undefined>(() =>
  hasServerReadEvidence.value ? confirmedVisitedPageSet.value : undefined,
);

const lessonFlow = useLessonFlow({
  material,
  usesPdfReader,
  pdfPage,
  pageIndex,
  pdfTotalPages,
  lectureSegments,
  knowledgeSegments,
  insertedPages,
  visitedPages: outlineVisitedPages,
  gatePendingOrFailed: insertedPagesBlocked,
  onSelectSlidePage: (pageNo) => selectPage(pageNo),
});

const stageOverlayActive = computed(
  () =>
    lessonFlow.activeExercise.value !== null ||
    lessonFlow.isSummaryActive.value,
);

watch(
  () => lessonFlow.activeExerciseId.value,
  (nextExerciseId, prevExerciseId) => {
    if (nextExerciseId !== prevExerciseId) {
      resumeNarrationExerciseId.value = null;
    }
  },
  { flush: "sync" },
);

function onLectureBlockAdvance(
  fromPageNo: number,
  nextPlayablePageNo?: number,
) {
  const moved = lessonFlow.advanceFromLecture(fromPageNo, nextPlayablePageNo);
  resumeNarrationExerciseId.value =
    moved && lessonFlow.activeExerciseId.value !== null
      ? lessonFlow.activeExerciseId.value
      : null;
}

function onLecturePausedByBlock() {
  if (lessonFlow.activeExerciseId.value !== null) {
    resumeNarrationExerciseId.value = lessonFlow.activeExerciseId.value;
  }
}

function onTurnNext() {
  const currentExerciseId = lessonFlow.activeExerciseId.value;
  const shouldResume =
    currentExerciseId !== null &&
    resumeNarrationExerciseId.value === currentExerciseId;
  const moved = lessonFlow.goNext();
  if (!moved) return;
  if (lessonFlow.activeExerciseId.value !== null) {
    resumeNarrationExerciseId.value = null;
    return;
  }
  resumeNarrationExerciseId.value = null;
  if (shouldResume && !lessonFlow.isSummaryActive.value) {
    autoResumeSeq.value += 1;
  }
}

function persistActiveFlowOverlay() {
  if (!currentOwner() || loading.value || !insertedPagesHydrated.value) return;
  const key = `${readingKey.value}:insertedPage`;
  if (lessonFlow.isSummaryActive.value) {
    sessionStorage.setItem(key, "summary");
  } else if (lessonFlow.activeExerciseId.value !== null) {
    sessionStorage.setItem(key, String(lessonFlow.activeExerciseId.value));
  } else {
    sessionStorage.removeItem(key);
  }
}

watch(
  () => material.value,
  (loaded, previous) => {
    if (loaded?.id !== previous?.id) {
      lectureSegments.value = [];
      resumeNarrationExerciseId.value = null;
    }
    if (loaded && loaded.kind !== "video" && loaded.status === "ready") {
      pendingSavedInsertedPageRaw = props.initialPage
        ? null
        : sessionStorage.getItem(`${readingKey.value}:insertedPage`);
      deferredRestorePage.value = null;
      insertedPagesHydrated.value = false;
      insertedPagesError.value = "";
      insertedPagesLoading.value = true;
      void loadInsertedPages(loaded.id);
    } else {
      deferredRestorePage.value = null;
      insertedPagesLoading.value = false;
      insertedPagesError.value = "";
      insertedPagesHydrated.value = true;
    }
  },
  { flush: "sync" },
);

async function loadInsertedPages(targetMaterialId: number) {
  const ticket = ++insertedGeneration;
  insertedPagesLoading.value = true;
  insertedPagesError.value = "";
  try {
    const payload = await fetchInsertedPages(
      targetMaterialId,
      contextClassroomId,
    );
    if (
      ticket !== insertedGeneration ||
      !currentOwner() ||
      material.value?.id !== targetMaterialId
    ) {
      return;
    }
    knowledgeSegments.value = payload.knowledge_segments;
    insertedPages.value = payload.items;
    insertedPagesLoading.value = false;

    const savedRaw = pendingSavedInsertedPageRaw;
    pendingSavedInsertedPageRaw = null;
    const savedExId = savedRaw !== null ? Number(savedRaw) : NaN;

    if (savedRaw === "summary" && lessonFlow.hasSummary.value) {
      deferredRestorePage.value = null;
      lessonFlow.restoreToSummary();
    } else if (
      Number.isInteger(savedExId) &&
      savedExId > 0 &&
      payload.items.some((p) => p.id === savedExId)
    ) {
      deferredRestorePage.value = null;
      lessonFlow.restoreToExercise(savedExId);
    } else if (deferredRestorePage.value !== null) {
      const targetSlide = deferredRestorePage.value;
      deferredRestorePage.value = null;
      lessonFlow.goToSlide(targetSlide);
    } else {
      lessonFlow.enforceCurrentPositionGate();
    }

    insertedPagesHydrated.value = true;
    persistActiveFlowOverlay();
  } catch (cause) {
    if (
      ticket !== insertedGeneration ||
      !currentOwner() ||
      material.value?.id !== targetMaterialId
    ) {
      return;
    }
    insertedPagesLoading.value = false;
    insertedPagesError.value =
      cause instanceof Error && cause.message
        ? cause.message
        : "随堂练习加载失败，请重试";
    const firstPageNo = material.value?.pages[0]?.page_no ?? 1;
    if (lessonFlow.activeSlidePageNo.value > firstPageNo) {
      deferredRestorePage.value = lessonFlow.activeSlidePageNo.value;
      selectPage(firstPageNo);
    }
  }
}

function retryInsertedPages() {
  if (!material.value || material.value.kind === "video") return;
  void loadInsertedPages(material.value.id);
}

watch(
  [() => lessonFlow.activeExerciseId.value, () => lessonFlow.isSummaryActive.value],
  () => {
    persistActiveFlowOverlay();
  },
);

const hasStructuredFlow = computed(
  () =>
    material.value?.kind !== "video" &&
    (knowledgeSegments.value.length > 0 || insertedPages.value.length > 0),
);

watch(
  () => lessonFlow.activeItem.value,
  (item) => {
    if (!item || !linkedExerciseContext.value) return;
    if (
      item.kind !== "exercise" ||
      item.pageId !== linkedExerciseContext.value.insertedPageId
    ) {
      linkedExerciseContext.value = null;
    }
  },
);

const documentOutline = computed(() =>
  (material.value?.pages ?? []).map((p) => ({
    pageNo: p.page_no,
    title: p.title,
    visited: hasServerReadEvidence.value
      ? confirmedVisitedPageSet.value.has(p.page_no)
      : undefined,
    timeSeconds: lectureSegments.value.find((s) => s.pageNo === p.page_no)?.start,
  })),
);

const videoOutline = computed(() =>
  material.value?.kind === "video" ? [{ timeSeconds: 0, title: "视频开始" }] : [],
);

const learningGoals = computed(() => [
  { title: material.value?.title ?? "当前资料" },
]);

const roleName = computed(
  () => session.world?.default_role?.name ?? "图书管理员",
);
const rolePortrait = computed(() => session.world?.default_role?.portrait);

const video = useLessonVideo({
  readingKey,
  initialTime: () => props.initialVideoTime,
  onSeek: () => {
    if (compact.value && showAssistant.value) void switchView(false);
  },
});

function onPdfPageReady(sourceMaterialId: number, page: number | null) {
  if (material.value?.id !== sourceMaterialId) return;
  renderedPage.value = page;
}

const playing = ref(false),
  playbackRate = ref(1);
watch(video.videoElement, (el, _, cleanup) => {
  if (!el) {
    playing.value = false;
    return;
  }
  const state = () => {
    playing.value = !el.paused && !el.seeking && el.readyState >= 3;
    playbackRate.value = el.playbackRate;
  };
  const events = [
    "play",
    "playing",
    "pause",
    "ended",
    "waiting",
    "seeking",
    "seeked",
    "ratechange",
  ];
  events.forEach((name) => el.addEventListener(name, state));
  cleanup(() => events.forEach((name) => el.removeEventListener(name, state)));
  state();
});

const sample = computed<ParticipationSample | null>(() => {
  const item = material.value;
  if (
    loading.value ||
    item?.status !== "ready" ||
    item.id !== activeMaterialId.value ||
    (compact.value && showAssistant.value) ||
    stageOverlayActive.value ||
    !insertedPagesReady.value
  )
    return null;
  if (item.kind === "video")
    return video.videoElement.value
      ? {
          visible: true,
          position: video.videoTime.value,
          playing: playing.value,
          playback_rate: playbackRate.value,
        }
      : null;
  const page = usesPdfReader.value
    ? renderedPage.value !== null && renderedPage.value === pdfPage.value
      ? item.pages.find((p) => p.page_no === renderedPage.value)
      : undefined
    : currentPage.value;
  return page
    ? { visible: true, page_id: Number(page.id), page_no: page.page_no }
    : null;
});

const {
  error: chapterError,
  retry: retryChapter,
  latestTask: latestParticipationTask,
} = useChapterParticipation(
  resolvedChapterId,
  activeMaterialId,
  sample,
);

watch(
  latestParticipationTask,
  (task) => {
    latestParticipationTaskRef.value = task;
  },
  { immediate: true },
);

const materialKnowledgeGoals = computed<KnowledgePointGoalItem[]>(() => {
  const segments = knowledgeSegments.value;
  if (!segments.length || material.value?.kind === "video") return [];

  const allSlideNos = lessonFlow.slideDescriptors.value.map((s) => s.pageNo);
  const byKp = new Map<
    number,
    { title: string; section: string; pages: Set<number> }
  >();

  for (const seg of segments) {
    let entry = byKp.get(seg.knowledge_point_id);
    if (!entry) {
      entry = {
        title: seg.title,
        section: seg.section,
        pages: new Set<number>(),
      };
      byKp.set(seg.knowledge_point_id, entry);
    }
    if (Array.isArray(seg.pages) && seg.pages.length > 0) {
      for (const p of seg.pages) {
        if (Number.isInteger(p) && p > 0) entry.pages.add(p);
      }
    } else {
      for (const p of allSlideNos) {
        if (p >= seg.start_page && p <= seg.end_page) {
          entry.pages.add(p);
        }
      }
      if (entry.pages.size === 0 && seg.start_page > 0 && seg.end_page >= seg.start_page) {
        for (let p = seg.start_page; p <= seg.end_page; p++) {
          entry.pages.add(p);
        }
      }
    }
  }

  const visitedSet = confirmedVisitedPageSet.value;
  const exercises = lessonFlow.sortedExercises.value;
  const outlineGroups = lessonFlow.structuredOutline.value;
  const items: KnowledgePointGoalItem[] = [];

  for (const [kpId, data] of byKp.entries()) {
    const pages = [...data.pages].sort((a, b) => a - b);
    const totalPages = pages.length;
    const visitedCount = pages.filter((p) => visitedSet.has(p)).length;
    const targetPageNo = pages.find((p) => !visitedSet.has(p)) ?? pages[0];

    let readState: KnowledgePointGoalItem["readState"];
    let readLabel: string;
    if (!hasServerReadEvidence.value) {
      readState = "pending";
      readLabel = "待同步";
    } else if (totalPages > 0 && visitedCount >= totalPages) {
      readState = "done";
      readLabel = "已看完";
    } else if (visitedCount > 0) {
      readState = "partial";
      readLabel = `已看 ${visitedCount}/${totalPages} 页`;
    } else {
      readState = "unread";
      readLabel = "未看";
    }

    const kpExercises = exercises.filter((ex) => {
      const resolvedKpId =
        ex.knowledge_point_id ??
        findSegmentForPage(segments, ex.after_page_no)?.knowledge_point_id ??
        null;
      return resolvedKpId === kpId;
    });

    let exerciseBadge: string | null = null;
    let exerciseState: KnowledgePointGoalItem["exerciseState"] = null;
    if (kpExercises.length > 0) {
      const mergedQuestions = kpExercises.flatMap((ex) => ex.questions);
      const totalFallback = kpExercises.reduce(
        (sum, ex) => sum + ex.progress.total_questions,
        0,
      );
      const mergedProgress = computeInsertedPageProgress(
        mergedQuestions,
        totalFallback,
      );
      exerciseState = resolveExerciseState(mergedProgress);
      if (exerciseState === "correct") {
        exerciseBadge = "练习已答对";
      } else if (exerciseState === "wrong") {
        exerciseBadge = "练习待重做";
      } else if (exerciseState === "in_progress") {
        exerciseBadge = `练习 ${mergedProgress.answered_questions}/${mergedProgress.total_questions}`;
      } else {
        exerciseBadge = "含练习";
      }
    }

    const unreadOutlineGroup = outlineGroups.find(
      (g) =>
        g.knowledgePointId === kpId &&
        g.items.some((row) => row.kind === "slide" && row.visited !== true),
    );
    const firstSlideOutlineGroup = outlineGroups.find(
      (g) =>
        g.knowledgePointId === kpId &&
        g.items.some((row) => row.kind === "slide"),
    );

    items.push({
      knowledgePointId: kpId,
      title: data.title,
      section: data.section,
      totalPages,
      visitedCount,
      readState,
      readLabel,
      exerciseBadge,
      exerciseState,
      targetGroupKey: unreadOutlineGroup?.key ?? firstSlideOutlineGroup?.key,
      targetPageNo,
    });
  }

  return items;
});

const hasChapterGoalsPanel = computed(
  () =>
    Boolean(effectiveChapterTask.value) ||
    materialKnowledgeGoals.value.length > 0,
);

const { videoTime, seekVideo } = video;
const currentContext = computed(() => ({
  ...learningContext(
    material.value,
    usesPdfReader.value ? pdfPage.value : currentPage.value?.page_no,
    videoTime.value,
  ),
  material_id: material.value?.id,
}));

const effectiveSupportPageNo = computed(() => {
  if (linkedExerciseContext.value) return linkedExerciseContext.value.pageNo;
  if (lessonFlow.activeExercise.value) {
    return (
      activeInlineQuestionPageNo.value ??
      lessonFlow.activeExercise.value.questions[0]?.source_page_no ??
      lessonFlow.activeExercise.value.review_page_no ??
      lessonFlow.activeExercise.value.after_page_no
    );
  }
  return currentContext.value.page_no;
});

watch(
  () => lessonFlow.activeExercise.value?.id ?? null,
  (nextId) => {
    if (nextId === null) activeInlineQuestionPageNo.value = null;
  },
);

const assistantState = computed<AssistantState>(() => {
  if (linkedExerciseContext.value) {
    return {
      material_id: material.value?.id,
      page_no: linkedExerciseContext.value.pageNo,
      inline_exercise: {
        inserted_page_id: linkedExerciseContext.value.insertedPageId,
        question_id: linkedExerciseContext.value.questionId,
      },
    };
  }
  if (lessonFlow.activeExercise.value) {
    return {
      material_id: material.value?.id,
      page_no:
        activeInlineQuestionPageNo.value ??
        lessonFlow.activeExercise.value.questions[0]?.source_page_no ??
        lessonFlow.activeExercise.value.review_page_no ??
        lessonFlow.activeExercise.value.after_page_no,
    };
  }
  return {
    ...currentContext.value,
    material_id: material.value?.id,
  };
});

function onPdfPageCount(count: number) {
  pdfTotalPages.value = count;
  const desired = reconcilePdfTotalPages(count);
  if (
    desired !== null &&
    lessonFlow.activeExerciseId.value === null &&
    !lessonFlow.isSummaryActive.value
  ) {
    if (!insertedPagesReady.value) {
      const firstPageNo = material.value?.pages[0]?.page_no ?? 1;
      if (desired > firstPageNo) {
        deferredRestorePage.value = desired;
      } else {
        deferredRestorePage.value = null;
        selectPage(desired);
      }
    } else {
      lessonFlow.goToSlide(desired);
    }
  }
}

function onMaterialPage(pageNo: number) {
  pendingSavedInsertedPageRaw = null;
  lessonFlow.handleLectureTargetPage(pageNo);
}

function onMaterialIndex(index: number) {
  pendingSavedInsertedPageRaw = null;
  const targetPage = material.value?.pages[index]?.page_no;
  if (targetPage !== undefined) {
    lessonFlow.goToSlide(targetPage);
  } else if (!insertedPagesBlocked.value) {
    pageIndex.value = index;
  }
}

function onExerciseSubmitted(
  submittedPageId: number,
  questionId: string,
  result: SubmitInsertedPageResult,
) {
  if (!currentOwner()) return;
  const receiptPageId = result.attempt.inserted_page_id ?? submittedPageId;
  if (receiptPageId !== submittedPageId) return;
  lessonFlow.applySubmitResult(receiptPageId, questionId, result);
}

function onReviewSlide(payload: {
  pageId: number;
  pageTitle: string;
  questionId: string;
  targetPageNo: number;
  knowledgePointTitle: string | null;
}) {
  lessonFlow.startReviewBacktrack(payload);
}

async function onSelectKnowledgePointGoal(payload: {
  knowledgePointId: number;
  targetGroupKey?: string;
  targetPageNo?: number;
}) {
  if (compact.value) {
    await switchView(true);
  }
  const kpGoal = materialKnowledgeGoals.value.find(
    (item) => item.knowledgePointId === payload.knowledgePointId,
  );
  await supportPanel.value?.openOutlineForGroup({
    groupKey: payload.targetGroupKey ?? kpGoal?.targetGroupKey,
    knowledgePointId: payload.knowledgePointId,
    fallbackPageNo: payload.targetPageNo ?? kpGoal?.targetPageNo,
  });
}

async function onAskAssistant(payload: {
  pageId: number;
  questionId: string;
  questionTitle: string;
  targetPageNo: number;
  knowledgePointTitle: string | null;
  answer: AnswerValue;
}) {
  const contextLabel = `已关联错题：${payload.questionTitle}（第 ${payload.targetPageNo} 页）`;
  const topicName = payload.knowledgePointTitle || payload.questionTitle;
  const draft = `我对「${topicName}」的随堂练习题有疑问，能结合第 ${payload.targetPageNo} 页课件帮我分析一下思路吗？`;
  linkedExerciseContext.value = {
    insertedPageId: payload.pageId,
    questionId: payload.questionId,
    pageNo: payload.targetPageNo,
    label: contextLabel,
  };
  if (compact.value) {
    await switchView(true);
  }
  await supportPanel.value?.openAssistant({
    draft,
    contextLabel,
    preserveExistingDraft: true,
  });
}

function updateCompact() {
  if (!compactMedia) return;
  if (compactMedia.matches && !compact.value)
    showAssistant.value = Boolean(
      document
        .getElementById("lesson-assistant-region")
        ?.contains(document.activeElement),
    );
  compact.value = compactMedia.matches;
}
const supportPanel = ref<InstanceType<typeof LearningSupportPanel>>();
async function switchView(assistant: boolean) {
  if (assistant) sidebarCollapsed.value = false;
  showAssistant.value = assistant;
  await nextTick();
  document
    .getElementById(
      assistant ? "lesson-assistant-region" : "lesson-reading-region",
    )
    ?.focus({ preventScroll: true });
}
function readRequiredPage(page: number) {
  lessonFlow.goToSlide(page);
  if (compact.value) void switchView(false);
}
function selectExercisePage(insertedPageId: number) {
  lessonFlow.goToExercise(insertedPageId);
  if (compact.value) void switchView(false);
}
function selectSummaryPage() {
  lessonFlow.goToSummary();
  if (compact.value) void switchView(false);
}
async function cite(id: number, page: number) {
  try {
    await session.flushParticipation();
    if (!currentOwner()) return;
    if (material.value?.id === id) {
      pendingSavedInsertedPageRaw = null;
      if (!insertedPagesReady.value && supportsInsertedPages.value) {
        const firstPageNo = material.value?.pages[0]?.page_no ?? 1;
        if (page > firstPageNo) {
          deferredRestorePage.value = page;
          await switchView(false);
          return;
        }
      }
      lessonFlow.goToSlide(page);
      await switchView(false);
      return;
    }
    const target = session.taskChapters.find(
      (c) =>
        c.id === resolvedChapterId.value &&
        c.tasks.some((t) => t.material_id === id),
    );
    if (target) {
      session.replace({
        kind: "material",
        material_id: id,
        chapter_id: target.id,
        page_no: page,
      });
      return;
    }
    if (await showCitation(id, page)) {
      pendingSavedInsertedPageRaw = null;
      if (insertedPagesReady.value) {
        lessonFlow.goToSlide(page);
      } else {
        const firstPageNo = material.value?.pages[0]?.page_no ?? 1;
        if (page > firstPageNo) {
          deferredRestorePage.value = page;
        } else {
          deferredRestorePage.value = null;
          lessonFlow.goToSlide(page);
        }
      }
      await switchView(false);
    }
  } catch (cause) {
    if (currentOwner())
      notify(cause instanceof Error ? cause.message : "无法访问引用");
  }
}
watch(pageIndex, (value) => {
  if (currentOwner() && !loading.value && insertedPagesReady.value) {
    sessionStorage.setItem(readingKey.value, String(value));
  }
});
watch(pdfPage, (value) => {
  if (
    currentOwner() &&
    !loading.value &&
    insertedPagesReady.value &&
    (!usesPdfReader.value ||
      pdfTotalPages.value > 0 ||
      pendingSavedPdf.value === null)
  ) {
    sessionStorage.setItem(`${readingKey.value}:pdf`, String(value));
  }
});
watch(() => props.materialId, load);
watch(
  () => props.initialPage,
  (page) => {
    if (!page) return;
    if (!insertedPagesReady.value && supportsInsertedPages.value) {
      const firstPageNo = material.value?.pages[0]?.page_no ?? 1;
      if (page > firstPageNo) {
        deferredRestorePage.value = page;
        return;
      }
    }
    lessonFlow.goToSlide(page);
  },
);
onMounted(() => {
  compactMedia = window.matchMedia?.("(max-width: 900px), (max-height: 540px)");
  updateCompact();
  compactMedia?.addEventListener("change", updateCompact);
  document.addEventListener("fullscreenchange", onWorkspaceFullscreenChange);
  window.addEventListener("keydown", onWorkspaceEscapeKeydown);
  void load();
});
onBeforeUnmount(() => {
  unmounting = true;
  insertedGeneration++;
  inlineDraftCache.clear();
  compactMedia?.removeEventListener("change", updateCompact);
  document.removeEventListener("fullscreenchange", onWorkspaceFullscreenChange);
  window.removeEventListener("keydown", onWorkspaceEscapeKeydown);
  if (isWorkspaceFullscreen.value) {
    void exitWorkspaceFullscreen();
  }
});
</script>
