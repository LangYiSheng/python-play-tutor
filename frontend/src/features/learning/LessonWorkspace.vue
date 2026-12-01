<template>
  <LearningSplitLayout
    class="lesson-workspace"
    :has-support="true"
    :compact="compact"
  >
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
        :video="video"
        :exercise-active="Boolean(lessonFlow.activeExercise.value)"
        :exercise-title="lessonFlow.activeExercise.value?.title"
        :has-top-banner="
          Boolean(
            insertedPagesError ||
              (lessonFlow.reviewBacktrack.value && !lessonFlow.activeExercise.value),
          )
        "
        :next-is-block="lessonFlow.nextIsExercise.value"
        :flow-groups="material.kind !== 'video' ? lessonFlow.flowGroups.value : undefined"
        :active-flow-key="lessonFlow.activeFlowKey.value"
        :visited-slides="lessonFlow.visitedSlidePages.value"
        :has-prev-flow="lessonFlow.hasPrev.value"
        :has-next-flow="!insertedPagesBlocked && lessonFlow.hasNext.value"
        :focus-question-id="lessonFlow.focusQuestionId.value"
        @video-element="video.videoElement.value = $event"
        @page="onMaterialPage"
        @page-ready="renderedPage = $event"
        @page-count="onPdfPageCount"
        @index="onMaterialIndex"
        @turn-prev="lessonFlow.goPrev()"
        @turn-next="lessonFlow.goNext()"
        @select-flow-item="lessonFlow.goToKey($event)"
        @block-advance="lessonFlow.advanceFromLecture($event)"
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
            v-else-if="lessonFlow.reviewBacktrack.value && !lessonFlow.activeExercise.value"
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
            @continue-next="lessonFlow.goNext()"
            @skip-next="lessonFlow.goNext()"
            @review-slide="onReviewSlide"
            @ask-assistant="onAskAssistant"
          />
        </template>
      </LessonMaterial>
    </section>
    <LearningSupportPanel
      ref="supportPanel"
      v-if="material"
      :key="material.id"
      id="lesson-assistant-region"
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
      :active-flow-key="hasStructuredFlow ? lessonFlow.activeFlowKey.value : undefined"
      :time-outline="videoOutline"
      @cite="cite"
      @select-page="readRequiredPage"
      @select-exercise="selectExercisePage"
      @select-time="seekVideo"
      @clear-assistant-context="linkedExerciseContext = null"
    >
      <template v-if="chapterTask" #goals>
        <ChapterGoals :chapter-id="resolvedChapterId!" :current="chapterTask.id" />
        <p v-if="chapterError" class="error" role="alert">{{ chapterError }} <button @click="retryChapter">重试保存</button></p>
      </template>
      <template #goals-footer><p v-if="material?.notice" class="notice">{{ material.notice }}</p></template>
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
import ChapterGoals from "../ChapterGoals.vue";
import { useChapterParticipation, type ParticipationSample } from "./useChapterParticipation";
import InlineExerciseCard, { type InlineDraftRecord } from "./InlineExerciseCard.vue";
import {
  fetchInsertedPages,
  type StudentInsertedPage,
  type StudentKnowledgeSegment,
  type SubmitInsertedPageResult,
} from "./insertedPagesApi";
import LessonMaterial from "./LessonMaterial.vue";
import { useLessonFlow } from "./useLessonFlow";
import { useLessonSource } from "./useLessonSource";

const props = defineProps<{
  initialPage?: number;
  initialVideoTime?: number;
  materialId: number;
  chapterId?: number;
}>();

const session = useSession();
const contextUserId = session.user?.id;
const contextClassroomId = session.classroomId;
const showAssistant = ref(false);
const compact = ref(false);
const { collapsed: sidebarCollapsed } = useWorkspaceSidebar();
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
let deferredGateTargetSlide: number | null = null;
const pdfTotalPages = ref(0);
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
  mediaBlob,
  mediaError,
  currentPage,
  usesPdfReader,
  readingKey,
  fileUrl,
  currentOwner,
  load,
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
  beforeLoad: () => {
    video.resetVideo();
    knowledgeSegments.value = [];
    insertedPages.value = [];
    insertedPagesLoading.value = false;
    insertedPagesError.value = "";
    insertedPagesHydrated.value = false;
    pendingSavedInsertedPageRaw = null;
    deferredGateTargetSlide = null;
    pdfTotalPages.value = 0;
    inlineDraftCache.clear();
    linkedExerciseContext.value = null;
  },
});

const insertedPagesBlocked = computed(
  () =>
    material.value?.kind !== "video" &&
    (insertedPagesLoading.value || Boolean(insertedPagesError.value)),
);

const lectureSegments = ref<import("../../shared/lectureTimeline").LectureSegment[]>([]);

function persistActiveInsertedPage(pageId: number | null) {
  if (!currentOwner() || loading.value || !insertedPagesHydrated.value) return;
  const key = `${readingKey.value}:insertedPage`;
  if (pageId !== null) {
    sessionStorage.setItem(key, String(pageId));
  } else {
    sessionStorage.removeItem(key);
  }
}

watch(
  () => material.value,
  (loaded, previous) => {
    if (loaded?.id !== previous?.id) {
      lectureSegments.value = [];
    }
    if (loaded && loaded.kind !== "video" && loaded.status === "ready") {
      pendingSavedInsertedPageRaw = props.initialPage
        ? null
        : sessionStorage.getItem(`${readingKey.value}:insertedPage`);
      deferredGateTargetSlide = null;
      insertedPagesHydrated.value = false;
      insertedPagesError.value = "";
      insertedPagesLoading.value = true;
      void loadInsertedPages(loaded.id);
    } else {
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

    const savedExId =
      pendingSavedInsertedPageRaw !== null
        ? Number(pendingSavedInsertedPageRaw)
        : NaN;
    pendingSavedInsertedPageRaw = null;

    if (
      Number.isInteger(savedExId) &&
      savedExId > 0 &&
      payload.items.some((p) => p.id === savedExId)
    ) {
      deferredGateTargetSlide = null;
      lessonFlow.restoreToExercise(savedExId);
    } else if (deferredGateTargetSlide !== null) {
      const targetSlide = deferredGateTargetSlide;
      deferredGateTargetSlide = null;
      lessonFlow.goToSlide(targetSlide);
    } else {
      lessonFlow.enforceCurrentPositionGate();
    }

    insertedPagesHydrated.value = true;
    persistActiveInsertedPage(lessonFlow.activeExerciseId.value);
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
      deferredGateTargetSlide = lessonFlow.activeSlidePageNo.value;
      selectPage(firstPageNo);
    }
  }
}

function retryInsertedPages() {
  if (!material.value || material.value.kind === "video") return;
  void loadInsertedPages(material.value.id);
}

const lessonFlow = useLessonFlow({
  material,
  usesPdfReader,
  pdfPage,
  pageIndex,
  pdfTotalPages,
  lectureSegments,
  knowledgeSegments,
  insertedPages,
  gatePendingOrFailed: insertedPagesBlocked,
  onSelectSlidePage: (pageNo) => selectPage(pageNo),
});

watch(
  () => lessonFlow.activeExerciseId.value,
  (pageId) => {
    persistActiveInsertedPage(pageId);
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
      item.kind === "slide" ||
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
    if (compact.value) void switchView(false);
  },
});
const renderedPage = ref<number | null>(null);
const resolvedChapterId = computed(
  () =>
    props.chapterId ??
    session.taskChapters.find((c) =>
      c.tasks.some((t) => t.material_id === props.materialId),
    )?.id,
);
const chapterTask = computed(() =>
  session.taskChapters
    .find((c) => c.id === resolvedChapterId.value)
    ?.tasks.find((t) => t.material_id === props.materialId),
);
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
    item.id !== props.materialId ||
    (compact.value && showAssistant.value) ||
    lessonFlow.activeExercise.value !== null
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
    ? item.pages.find(
        (p) => p.page_no === renderedPage.value && p.page_no === pdfPage.value,
      )
    : currentPage.value;
  return page ? { visible: true, page_id: Number(page.id) } : null;
});
const { error: chapterError, retry: retryChapter } = useChapterParticipation(
  resolvedChapterId.value,
  props.materialId,
  sample,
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
      lessonFlow.activeExercise.value.review_page_no ??
      lessonFlow.activeExercise.value.after_page_no
    );
  }
  return currentContext.value.page_no;
});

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
  if (desired !== null && lessonFlow.activeExerciseId.value === null) {
    if (insertedPagesLoading.value) {
      selectPage(desired);
    } else if (insertedPagesError.value) {
      deferredGateTargetSlide = desired;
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
async function cite(id: number, page: number) {
  try {
    await session.flushParticipation();
    if (!currentOwner()) return;
    if (material.value?.id === id) {
      pendingSavedInsertedPageRaw = null;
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
      lessonFlow.goToSlide(page);
      await switchView(false);
    }
  } catch (cause) {
    if (currentOwner())
      notify(cause instanceof Error ? cause.message : "无法访问引用");
  }
}
watch(pageIndex, (value) => {
  if (currentOwner() && !loading.value) {
    sessionStorage.setItem(readingKey.value, String(value));
  }
});
watch(pdfPage, (value) => {
  if (
    currentOwner() &&
    !loading.value &&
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
    if (page) lessonFlow.goToSlide(page);
  },
);
onMounted(() => {
  compactMedia = window.matchMedia?.("(max-width: 900px), (max-height: 540px)");
  updateCompact();
  compactMedia?.addEventListener("change", updateCompact);
  void load();
});
onBeforeUnmount(() => {
  insertedGeneration++;
  inlineDraftCache.clear();
  compactMedia?.removeEventListener("change", updateCompact);
});
</script>
