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
      data-tutorial-target="sidebar-expand"
      aria-label="展开学习支持"
      title="展开右侧学习支持栏（学习目标 / 课件目录 / 助教）"
      @click="sidebar.expand()"
    >
      <GameIcon name="panelOpen" />
      <span>展开学习支持</span>
    </button>
    <Teleport v-if="usesPdfReader && material && !loading" :disabled="isWorkspaceFullscreen || compact || !toolbar" :to="toolbar || 'body'">
      <div class="lesson-modes" role="group" aria-label="阅读模式">
        <button type="button" :aria-pressed="reader.continuous" @click="setReadingMode(true)">
          <GameIcon name="book" />图文阅读
        </button>
        <button type="button" :aria-pressed="!reader.continuous" @click="setReadingMode(false)">
          <GameIcon name="video" />播放讲解
        </button>
      </div>
    </Teleport>
    <SelectionAction v-if="usesPdfReader && material && !loading" />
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
        data-tutorial-target="compact-goals-switch"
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
        <template #exercise="{ item }">
          <component
            :is="InlineExerciseCard"
            v-if="item || lessonFlow.activeExercise.value"
            :data-tutorial-target="!item || item.pageId === lessonFlow.activeExerciseId.value ? 'inline-exercise' : undefined"
            :material-id="material.id"
            :classroom-id="session.classroomId"
            :chapter-id="insertedPagesChapterId ?? null"
            :page="item?.insertedPage ?? lessonFlow.activeExercise.value!"
            :embedded="!!item"
            :knowledge-point-title="
              item ? item.knowledgePointTitle : lessonFlow.activeItem.value?.kind === 'exercise'
                ? lessonFlow.activeItem.value.knowledgePointTitle
                : null
            "
            :has-next="!insertedPagesBlocked && lessonFlow.hasNext.value"
            :draft-cache="inlineDraftCache"
            :storage-key-prefix="readingKey"
            :can-persist-draft="currentOwner"
            :focus-question-id="!item || item.pageId === lessonFlow.activeExerciseId.value ? lessonFlow.focusQuestionId.value : null"
            :focus-question-seq="lessonFlow.focusQuestionSeq.value"
            :commit-result="onExerciseSubmitted"
            @submitted="onExerciseSubmitted"
            @continue-next="onTurnNext"
            @skip-next="onTurnNext"
            @review-slide="onReviewSlide"
            @ask-assistant="onAskAssistant"
            @active-question-page-change="if (!item || lessonFlow.activeExerciseId.value === item.pageId) activeInlineQuestionPageNo = $event;"
          />
        </template>
        <template #summary>
          <LessonSummaryCard
            v-if="reader.continuous || lessonFlow.isSummaryActive.value"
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
      <TutorialSpotlight
        module-id="reading"
        :target="readingTutorialTarget"
        :placement="readingTutorialPlacement"
        action-label="知道了"
        :active="Boolean(material && material.status === 'ready' && !loading && !stageOverlayActive)"
      />
      <TutorialSpotlight
        module-id="exercise"
        variant="inline"
        :priority="80"
        target='[data-tutorial-target="inline-exercise"]'
        placement="right"
        action-label="知道了"
        :active="Boolean(material && lessonFlow.activeExercise.value)"
      />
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
      @clear-assistant-context="linkedExerciseContext = null; reader.quote = null"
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
  defineAsyncComponent,
  onMounted,
  onBeforeUnmount,
  nextTick,
  ref,
  watch,
} from "vue";
import type { AnswerValue } from "../../../../shared/questions";
import SelectionAction from "./SelectionAction.vue";
import { provideLessonReader } from "./lessonReader";
import "./lessonReading.css";
import type { AssistantState } from "../../shared/assistantState";
import { useSession } from "../../shared/session";
import { useWorkspaceSidebar } from "../../shared/workspaceSidebar";
import TutorialSpotlight from "../tutorial/TutorialSpotlight.vue";
import { isAbortError, notify } from "../../shared/api";
import { isBossTask, taskStars } from "../../shared/chapterTasks";
import { celebrateStarUp } from "../../shared/starCelebration";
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
import type { InlineDraftRecord } from "./InlineExerciseCard.vue";
import LessonSummaryCard from "./LessonSummaryCard.vue";
import {
  fetchInsertedPages,
  type StudentInsertedPage,
  type StudentKnowledgeSegment,
  type SubmitInsertedPageResult,
} from "./insertedPagesApi";
import LessonMaterial from "./LessonMaterial.vue";
import {
  buildDocumentOutline,
  buildMaterialKnowledgeGoals,
  buildVideoOutline,
  collectConfirmedVisitedPages,
  findReadingChapterTask,
  matchParticipationTask,
  mergeReadingChapterTask,
  resolveMaterialChapterId,
} from "./lessonOutline";
import { useLessonFlow } from "./useLessonFlow";
import { useLessonSource } from "./useLessonSource";
import { provideWorkspaceFullscreen } from "./workspaceFullscreen";

let inlineExerciseCardPromise:
  | Promise<typeof import("./InlineExerciseCard.vue")>
  | null = null;
let resolvedInlineExerciseCard:
  | (typeof import("./InlineExerciseCard.vue"))["default"]
  | null = null;
function loadInlineExerciseCard() {
  if (resolvedInlineExerciseCard) {
    return Promise.resolve({ default: resolvedInlineExerciseCard });
  }
  if (!inlineExerciseCardPromise) {
    inlineExerciseCardPromise = import("./InlineExerciseCard.vue")
      .then((mod) => {
        resolvedInlineExerciseCard = mod.default;
        return mod;
      })
      .catch((err) => {
        inlineExerciseCardPromise = null;
        throw err;
      });
  }
  return inlineExerciseCardPromise;
}
const AsyncInlineExerciseCard = defineAsyncComponent(loadInlineExerciseCard);
const InlineExerciseCard = computed(
  () => resolvedInlineExerciseCard ?? AsyncInlineExerciseCard,
);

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
const readingTutorialTarget = computed<string[]>(() =>
  sidebarCollapsed.value
    ? ['[data-tutorial-target="sidebar-expand"]']
    : [
        '[data-tutorial-target="reading-goal-card"]',
        '[data-tutorial-target="support-goal-card"]',
        '[data-tutorial-target="compact-goals-switch"]',
      ],
);
const readingTutorialPlacement = computed<"left" | "bottom">(() =>
  sidebarCollapsed.value ? "bottom" : "left",
);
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
let insertedController: AbortController | undefined;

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
  chapterId: number | undefined;
  insertedPageId: number;
  questionId: string;
  pageNo: number;
  label: string;
} | null>(null);

function materialSupportsInsertedPages(
  item: { kind?: string; status?: string } | null | undefined,
): boolean {
  return Boolean(
    item &&
      (item.kind === "pdf" || item.kind === "presentation") &&
      item.status === "ready",
  );
}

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
  shouldDeferRestore: (loaded) => materialSupportsInsertedPages(loaded),
  beforeLoad: () => {
    insertedController?.abort();
    insertedController = undefined;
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

const supportsInsertedPages = computed(() =>
  materialSupportsInsertedPages(material.value),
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
    supportsInsertedPages.value &&
    (insertedPagesLoading.value || Boolean(insertedPagesError.value)),
);

const lectureSegments = ref<
  import("../../shared/lectureTimeline").LectureSegment[]
>([]);

const activeMaterialId = computed(
  () => material.value?.id ?? props.materialId,
);

const resolvedChapterId = computed(() =>
  resolveMaterialChapterId(
    activeMaterialId.value,
    props.materialId,
    props.chapterId,
    session.taskChapters,
  ),
);

const insertedPagesChapterId = computed(
  () =>
    resolvedChapterId.value ??
    material.value?.chapter_id ??
    material.value?.chapter_ids?.[0] ??
    session.currentChapterId ??
    undefined,
);

watch(
  [activeMaterialId, resolvedChapterId],
  ([materialId, chapterId]) => {
    emit("activeMaterial", { materialId, chapterId });
  },
  { immediate: true },
);

const chapterTask = computed(() =>
  findReadingChapterTask(
    resolvedChapterId.value,
    activeMaterialId.value,
    session.taskChapters,
  ),
);

const latestParticipationTaskRef = ref<
  import("../../shared/chapterTasks").ChapterTask | null
>(null);

const matchingParticipationTask = computed(() =>
  matchParticipationTask(latestParticipationTaskRef.value, activeMaterialId.value),
);

const effectiveChapterTask = computed(() =>
  mergeReadingChapterTask(
    resolvedChapterId.value,
    chapterTask.value,
    matchingParticipationTask.value,
  ),
);

const hasServerReadEvidence = computed(() =>
  Boolean(effectiveChapterTask.value),
);

const confirmedVisitedPageSet = computed<ReadonlySet<number>>(() =>
  collectConfirmedVisitedPages(
    resolvedChapterId.value,
    chapterTask.value,
    matchingParticipationTask.value,
  ),
);

const outlineVisitedPages = computed<ReadonlySet<number> | undefined>(() =>
  hasServerReadEvidence.value ? confirmedVisitedPageSet.value : undefined,
);

const toolbar = document.getElementById("lesson-toolbar");
const reader = provideLessonReader({
  navigate: (key) => lessonFlow.goToKey(key),
  showDocument: () => { if (compact.value) void switchView(false); },
  async ask(quote) {
    reader.pause();
    linkedExerciseContext.value = null;
    reader.quote = quote;
    if (compact.value) await switchView(true);
    await supportPanel.value?.openAssistant({ draft: "能用更简单的话解释一下这段内容吗？", preserveExistingDraft: true });
  },
});
function setReadingMode(continuous: boolean) {
  if (reader.continuous === continuous) return;
  resumeNarrationExerciseId.value = null;
  reader.continuous = continuous;
  reader.showDocument();
}
watch([readingKey, usesPdfReader], ([key]) => {
  reader.quote = null;
  reader.locate = null;
  reader.seek = null;
  reader.durations = {};
  reader.questionIndices.clear();
  reader.lastPosition.clear();
  reader.scripts = {};
  reader.playable = [];
  reader.continuous = Boolean(key && usesPdfReader.value && sessionStorage.getItem(key + ":mode") === "read");
}, { immediate: true });
watch(() => reader.continuous, (continuous) => {
  if (readingKey.value && usesPdfReader.value && currentOwner())
    sessionStorage.setItem(readingKey.value + ":mode", continuous ? "read" : "play");
});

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
    if (materialSupportsInsertedPages(loaded)) {
      pendingSavedInsertedPageRaw = props.initialPage
        ? null
        : sessionStorage.getItem(`${readingKey.value}:insertedPage`);
      deferredRestorePage.value = null;
      insertedPagesHydrated.value = false;
      insertedPagesError.value = "";
      insertedPagesLoading.value = true;
      void loadInsertedPages(loaded!.id);
    } else {
      insertedController?.abort();
      insertedController = undefined;
      deferredRestorePage.value = null;
      insertedPagesLoading.value = false;
      insertedPagesError.value = "";
      insertedPagesHydrated.value = true;
    }
  },
  { flush: "sync" },
);

watch(insertedPagesChapterId, (nextChapterId, prevChapterId) => {
  if (nextChapterId === prevChapterId) return;
  linkedExerciseContext.value = null;
  resumeNarrationExerciseId.value = null;
  if (materialSupportsInsertedPages(material.value)) {
    insertedPagesHydrated.value = false;
    insertedPagesError.value = "";
    insertedPagesLoading.value = true;
    void loadInsertedPages(material.value!.id);
  }
});

async function loadInsertedPages(targetMaterialId: number) {
  insertedController?.abort();
  const controller = new AbortController();
  insertedController = controller;
  const ticket = ++insertedGeneration;
  insertedPagesLoading.value = true;
  insertedPagesError.value = "";
  try {
    const payload = await fetchInsertedPages(
      targetMaterialId,
      contextClassroomId,
      insertedPagesChapterId.value,
      controller.signal,
    );
    if (
      ticket !== insertedGeneration ||
      controller.signal.aborted ||
      !currentOwner() ||
      material.value?.id !== targetMaterialId
    ) {
      return;
    }
    if (payload.material_id !== targetMaterialId) {
      throw new Error("随堂练习数据格式异常，请重试");
    }
    if (payload.items.length > 0) {
      void loadInlineExerciseCard().catch(() => undefined);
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
    }

    insertedPagesHydrated.value = true;
    persistActiveFlowOverlay();
  } catch (cause) {
    if (
      ticket !== insertedGeneration ||
      controller.signal.aborted ||
      isAbortError(cause) ||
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
  } finally {
    if (insertedController === controller) {
      insertedController = undefined;
    }
  }
}

function retryInsertedPages() {
  if (!materialSupportsInsertedPages(material.value)) return;
  void loadInsertedPages(material.value!.id);
}

watch(
  [() => lessonFlow.activeExerciseId.value, () => lessonFlow.isSummaryActive.value],
  () => {
    persistActiveFlowOverlay();
  },
);

const hasStructuredFlow = computed(
  () =>
    supportsInsertedPages.value &&
    (usesPdfReader.value || knowledgeSegments.value.length > 0 || insertedPages.value.length > 0),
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
  buildDocumentOutline(
    material.value?.pages,
    hasServerReadEvidence.value,
    confirmedVisitedPageSet.value,
    lectureSegments.value,
  ),
);

const videoOutline = computed(() =>
  buildVideoOutline(material.value?.kind),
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

const sample = computed<ParticipationSample | null>(() => {
  const item = material.value;
  if (
    loading.value ||
    item?.status !== "ready" ||
    item.id !== activeMaterialId.value ||
    (item.kind !== "pdf" && item.kind !== "presentation") ||
    (compact.value && showAssistant.value) ||
    stageOverlayActive.value ||
    !insertedPagesReady.value
  )
    return null;
  const page = usesPdfReader.value
    ? renderedPage.value !== null && renderedPage.value === pdfPage.value
      ? item.pages.find((p) => p.page_no === renderedPage.value)
      : undefined
    : currentPage.value;
  return page
    ? { visible: true, page_id: Number(page.id), page_no: page.page_no }
    : null;
});

const participationChapterId = computed(() =>
  material.value?.kind === "pdf" || material.value?.kind === "presentation"
    ? resolvedChapterId.value
    : undefined,
);

const {
  error: chapterError,
  retry: retryChapter,
  latestTask: latestParticipationTask,
} = useChapterParticipation(
  participationChapterId,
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

watch(
  () => session.taskChapters,
  () => {
    latestParticipationTaskRef.value = null;
  },
  { flush: "sync" },
);

const materialKnowledgeGoals = computed<KnowledgePointGoalItem[]>(() =>
  buildMaterialKnowledgeGoals({
    materialKind: material.value?.kind,
    segments: knowledgeSegments.value,
    slideDescriptors: lessonFlow.slideDescriptors.value,
    visitedPages: confirmedVisitedPageSet.value,
    hasServerReadEvidence: hasServerReadEvidence.value,
    exercises: lessonFlow.sortedExercises.value,
    outlineGroups: lessonFlow.structuredOutline.value,
  }),
);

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
    else if (reader.continuous) {
      const page = lessonFlow.activeExercise.value;
      const question = page?.questions[reader.questionIndices.get(nextId) ?? 0];
      activeInlineQuestionPageNo.value = question?.source_page_no ?? page?.review_page_no ?? page?.after_page_no ?? null;
    }
  },
);

const assistantState = computed<AssistantState>(() => {
  if (reader.quote) {
    return { material_id: material.value?.id, page_no: reader.quote.page_no, reading_quote: reader.quote };
  }
  if (linkedExerciseContext.value) {
    const chapterId =
      linkedExerciseContext.value.chapterId ?? insertedPagesChapterId.value;
    return {
      material_id: material.value?.id,
      page_no: linkedExerciseContext.value.pageNo,
      ...(typeof chapterId === "number" &&
      Number.isInteger(chapterId) &&
      chapterId > 0
        ? {
            inline_exercise: {
              chapter_id: chapterId,
              inserted_page_id: linkedExerciseContext.value.insertedPageId,
              question_id: linkedExerciseContext.value.questionId,
            },
          }
        : {}),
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
  submittedChapterId?: number | null,
) {
  if (session.user?.id !== contextUserId || session.classroomId !== contextClassroomId) return;
  if (
    !currentOwner() ||
    (submittedChapterId != null && submittedChapterId !== insertedPagesChapterId.value)
  ) {
    void session.refreshTasks({ force: true }).catch(() => undefined);
    return;
  }
  const receiptPageId = result.attempt.inserted_page_id ?? submittedPageId;
  if (receiptPageId !== submittedPageId || (result.attempt.question_id ?? questionId) !== questionId) return;
  const exercises = lessonFlow.sortedExercises.value;
  const question = exercises.find((page) => page.id === receiptPageId)?.questions.find((q) => q.id === questionId);
  if (!question) {
    void session.refreshTasks({ force: true }).catch(() => undefined);
    return;
  }
  const previousAttemptNo = question.latest_attempt?.attempt_no ?? 0;
  if (result.attempt.attempt_no <= previousAttemptNo) {
    if (result.attempt.attempt_no < previousAttemptNo) {
      lessonFlow.applySubmitResult(receiptPageId, questionId, result);
    }
    return;
  }

  // Other questions can settle while this response is in flight. Their more
  // recent receipts already include this attempt in the material-wide totals.
  const receivedAt = Date.parse(result.attempt.created_at);
  const newerSnapshot = exercises.some((page) => page.questions.some((q) =>
    q.latest_attempt && Date.parse(q.latest_attempt.created_at) >= receivedAt,
  ));
  const prevTask = effectiveChapterTask.value;
  const prevStars = prevTask ? taskStars(prevTask) : 0;
  lessonFlow.applySubmitResult(receiptPageId, questionId, result);

  const updatedExercises = lessonFlow.sortedExercises.value;
  const fallbackTotal = updatedExercises.reduce(
    (sum, page) => sum + page.progress.total_questions,
    0,
  );
  const fallbackAnswered = updatedExercises.reduce(
    (sum, page) => sum + page.progress.answered_questions,
    0,
  );
  const fallbackCorrect = updatedExercises.reduce(
    (sum, page) => sum + page.progress.correct_questions,
    0,
  );
  const inlineTotal = newerSnapshot ? fallbackTotal : result.inline_exercise_total ?? fallbackTotal;
  const inlineAnswered = newerSnapshot ? fallbackAnswered : result.inline_exercise_answered ?? fallbackAnswered;
  const inlineCorrect = newerSnapshot ? fallbackCorrect : result.inline_exercise_correct ?? fallbackCorrect;

  const maxStars = prevTask?.max_stars ?? 3;
  const nextStars =
    typeof result.reading_stars === "number"
      ? Math.max(prevStars, Math.min(maxStars, result.reading_stars))
      : prevStars;
  const nextStarHint =
    nextStars >= maxStars
      ? null
      : !newerSnapshot && "reading_next_star_hint" in result
        ? (result.reading_next_star_hint ?? null)
        : prevTask?.next_star_hint;

  const targetChapterId =
    resolvedChapterId.value ?? submittedChapterId ?? insertedPagesChapterId.value;
  const prevChapter = session.taskChapters.find((c) => c.id === targetChapterId);
  const prevBossUnlocked = Boolean(prevChapter?.boss_unlocked);
  const chapterThreshold = prevChapter?.threshold_stars ?? 0;
  const hasBoss = Boolean(
    prevChapter &&
      ((prevChapter.boss_summary?.total ?? 0) > 0 ||
        prevChapter.tasks.some(isBossTask)),
  );
  const patchedTask = session.patchReadingTask({
    chapterId: targetChapterId,
    materialId: activeMaterialId.value,
    inline_exercise_total: inlineTotal,
    inline_exercise_answered: inlineAnswered,
    inline_exercise_correct: inlineCorrect,
    stars: nextStars,
    completed: nextStars >= 1,
    next_star_hint: nextStarHint,
    chapter_stars_earned: result.chapter_stars_earned,
    boss_unlocked: result.boss_unlocked,
  });

  if (patchedTask) {
    latestParticipationTaskRef.value = patchedTask;
  } else if (prevTask) {
    latestParticipationTaskRef.value = {
      ...prevTask,
      inline_exercise_total: inlineTotal,
      inline_exercise_answered: inlineAnswered,
      inline_exercise_correct: inlineCorrect,
      stars: nextStars,
      completed: prevTask.completed || nextStars >= 1,
      next_star_hint: nextStarHint,
    };
  }

  const nextChapter = session.taskChapters.find((c) => c.id === targetChapterId);
  const bossNewlyUnlocked = hasBoss && !prevBossUnlocked && Boolean(nextChapter?.boss_unlocked);

  if ((prevTask && typeof result.reading_stars === "number" && nextStars > prevStars) || bossNewlyUnlocked) {
    celebrateStarUp({
      source: "reading",
      stars: nextStars,
      prevStars,
      maxStars,
      bossUnlocked: bossNewlyUnlocked,
      chapterEarned: nextChapter?.earned_stars ?? result.chapter_stars_earned,
      chapterThreshold: chapterThreshold > 0 ? chapterThreshold : undefined,
      hasBoss,
    });
  }

  const shouldRefreshTasks =
    typeof result.reading_stars === "number" ||
    typeof result.inline_exercise_correct === "number" ||
    typeof result.chapter_stars_earned === "number" ||
    typeof result.boss_unlocked === "boolean";
  if (shouldRefreshTasks) {
    void session.refreshTasks({ force: true }).catch(() => undefined);
  }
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
  reader.quote = null;
  const contextLabel = `已关联错题：${payload.questionTitle}（第 ${payload.targetPageNo} 页）`;
  const topicName = payload.knowledgePointTitle || payload.questionTitle;
  const draft = `我对「${topicName}」的随堂练习题有疑问，能结合第 ${payload.targetPageNo} 页课件帮我分析一下思路吗？`;
  linkedExerciseContext.value = {
    chapterId: insertedPagesChapterId.value,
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
  reader.jump++;
  lessonFlow.goToSlide(page);
  if (compact.value) void switchView(false);
}
function selectExercisePage(insertedPageId: number) {
  reader.jump++;
  lessonFlow.goToExercise(insertedPageId);
  if (compact.value) void switchView(false);
}
function selectSummaryPage() {
  reader.jump++;
  lessonFlow.goToSummary();
  if (compact.value) void switchView(false);
}
async function cite(id: number, page: number) {
  try {
    if (material.value?.id === id) {
      await session.flushParticipation({ stop: false });
      if (!currentOwner()) return;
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
      await session.flushParticipation({ stop: false });
      if (!currentOwner()) return;
      session.replace({
        kind: "material",
        material_id: id,
        chapter_id: target.id,
        page_no: page,
      });
      return;
    }
    await session.flushParticipation({ stop: false });
    if (!currentOwner()) return;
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
  insertedController?.abort();
  insertedController = undefined;
  inlineDraftCache.clear();
  compactMedia?.removeEventListener("change", updateCompact);
  document.removeEventListener("fullscreenchange", onWorkspaceFullscreenChange);
  window.removeEventListener("keydown", onWorkspaceEscapeKeydown);
  if (isWorkspaceFullscreen.value) {
    void exitWorkspaceFullscreen();
  }
});
</script>
