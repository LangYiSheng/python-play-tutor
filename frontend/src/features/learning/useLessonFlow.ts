import { computed, ref, watch, type Ref } from "vue";
import type { LectureSegment } from "../../shared/lectureTimeline";
import type { Material } from "../../shared/types";
import type {
  StudentInlineQuestion,
  StudentInsertedPage,
  StudentInsertedPageProgress,
  StudentKnowledgeSegment,
  SubmitInsertedPageResult,
} from "./insertedPagesApi";

export type FlowKey = `slide:${number}` | `exercise:${number}` | "summary";
export type ExerciseOutlineState =
  | "correct"
  | "wrong"
  | "in_progress"
  | "unanswered";

export interface LessonFlowSlideItem {
  key: `slide:${number}`;
  kind: "slide";
  pageNo: number;
  pageIndex: number;
  title: string;
  knowledgePointId: number | null;
  knowledgePointTitle: string | null;
  sectionTitle: string | null;
  timeSeconds?: number;
}

export interface LessonFlowExerciseItem {
  key: `exercise:${number}`;
  kind: "exercise";
  insertedPage: StudentInsertedPage;
  pageId: number;
  afterPageNo: number;
  title: string;
  knowledgePointId: number | null;
  knowledgePointTitle: string | null;
  required: boolean;
  progress: StudentInsertedPageProgress;
  skippedIncomplete: boolean;
}

export interface LessonFlowSummaryItem {
  key: "summary";
  kind: "summary";
  title: string;
}

export type LessonFlowGroupItem = LessonFlowSlideItem | LessonFlowExerciseItem;
export type LessonFlowItem = LessonFlowGroupItem | LessonFlowSummaryItem;

export interface LessonFlowGroup {
  key: string;
  knowledgePointId: number | null;
  title: string;
  section: string | null;
  startPage: number | null;
  endPage: number | null;
  slidePages: number[];
  slideCount: number;
  exerciseCount: number;
  completedExerciseCount: number;
  totalQuestions: number;
  answeredQuestions: number;
  correctQuestions: number;
  items: LessonFlowGroupItem[];
}

export interface StructuredOutlineSlideRow {
  kind: "slide";
  key: `slide:${number}`;
  pageNo: number;
  title: string;
  timeSeconds?: number;
  important?: boolean;
  highlightLabel?: string;
  visited?: boolean;
}

export interface StructuredOutlineExerciseRow {
  kind: "exercise";
  key: `exercise:${number}`;
  insertedPageId: number;
  afterPageNo: number;
  title: string;
  required: boolean;
  completed: boolean;
  skippedIncomplete: boolean;
  state: ExerciseOutlineState;
  progressLabel: string;
}

export type StructuredOutlineRow =
  | StructuredOutlineSlideRow
  | StructuredOutlineExerciseRow;

export interface StructuredOutlineGroup {
  key: string;
  knowledgePointId: number | null;
  title: string;
  pageRangeLabel?: string;
  summaryLabel?: string;
  completed?: boolean;
  items: StructuredOutlineRow[];
}

export interface ReviewBacktrackState {
  fromExercisePageId: number;
  fromExerciseTitle: string;
  questionId: string;
  targetPageNo: number;
  knowledgePointTitle: string | null;
}

export interface UseLessonFlowOptions {
  material: Ref<Material | undefined>;
  usesPdfReader: Ref<boolean>;
  pdfPage: Ref<number>;
  pageIndex: Ref<number>;
  pdfTotalPages: Ref<number>;
  lectureSegments: Ref<LectureSegment[]>;
  knowledgeSegments: Ref<StudentKnowledgeSegment[]>;
  insertedPages: Ref<StudentInsertedPage[]>;
  visitedPages?: Ref<ReadonlySet<number> | number[] | undefined>;
  gatePendingOrFailed?: Ref<boolean>;
  bypassRequiredGate?: Ref<boolean>;
  onSelectSlidePage: (pageNo: number) => void;
}

export function resolveExerciseState(
  progress: StudentInsertedPageProgress,
): ExerciseOutlineState {
  if (progress.completed && progress.all_correct) return "correct";
  if (
    progress.has_wrong ||
    (progress.completed &&
      !progress.all_correct &&
      progress.total_questions > 0)
  ) {
    return "wrong";
  }
  if (progress.answered_questions > 0 && !progress.completed) {
    return "in_progress";
  }
  return "unanswered";
}

export function computeInsertedPageProgress(
  questions: StudentInlineQuestion[],
  fallbackTotal = questions.length,
): StudentInsertedPageProgress {
  const total_questions =
    questions.length > 0 ? questions.length : Math.max(0, fallbackTotal);
  let answered_questions = 0;
  let correct_questions = 0;
  let has_wrong = false;

  for (const q of questions) {
    const attempt = q.latest_attempt;
    if (!attempt) continue;
    answered_questions += 1;
    const isCorrect =
      attempt.status === "accepted" ||
      (attempt.status !== "wrong_answer" && Boolean(attempt.is_correct));
    if (isCorrect) {
      correct_questions += 1;
    } else {
      has_wrong = true;
    }
  }

  const completed =
    total_questions > 0 && answered_questions >= total_questions;
  const all_correct =
    completed && correct_questions === total_questions && !has_wrong;

  return {
    total_questions,
    answered_questions,
    correct_questions,
    completed,
    all_correct,
    has_wrong,
  };
}

export function findSegmentForPage(
  segments: StudentKnowledgeSegment[],
  pageNo: number,
): StudentKnowledgeSegment | undefined {
  return (
    segments.find(
      (segment) =>
        Array.isArray(segment.pages) &&
        segment.pages.length > 0 &&
        segment.pages.includes(pageNo),
    ) ??
    segments.find(
      (segment) =>
        (!Array.isArray(segment.pages) || segment.pages.length === 0) &&
        pageNo >= segment.start_page &&
        pageNo <= segment.end_page,
    )
  );
}

export function useLessonFlow(options: UseLessonFlowOptions) {
  const activeExerciseId = ref<number | null>(null);
  const activeSummary = ref(false);
  const skippedExerciseIds = ref<Set<number>>(new Set());
  const gateBlockedExerciseId = ref<number | null>(null);
  const reviewBacktrack = ref<ReviewBacktrackState | null>(null);
  const focusQuestionRequest = ref<{
    pageId: number;
    questionId: string;
    seq: number;
  } | null>(null);
  let focusSeq = 0;

  const isVideo = computed(() => options.material.value?.kind === "video");

  function isSlideVisitedInOutline(pageNo: number): boolean | undefined {
    const src = options.visitedPages?.value;
    if (!src) return undefined;
    if (src instanceof Set) return src.has(pageNo);
    if (Array.isArray(src)) return src.includes(pageNo);
    return (src as ReadonlySet<number>).has(pageNo);
  }

  const activeSlidePageNo = computed<number>(() => {
    if (options.usesPdfReader.value) return options.pdfPage.value;
    const page = options.material.value?.pages[options.pageIndex.value];
    return page?.page_no ?? 1;
  });

  const slideDescriptors = computed(() => {
    const item = options.material.value;
    if (!item || item.kind === "video") return [];
    const pages = item.pages ?? [];
    const byPageNo = new Map(
      pages.map((page, idx) => [page.page_no, { page, idx }]),
    );
    if (
      options.usesPdfReader.value &&
      options.pdfTotalPages.value > 0 &&
      (!pages.length || options.pdfTotalPages.value > pages.length)
    ) {
      const list: { pageNo: number; pageIndex: number; title: string }[] = [];
      for (let pageNo = 1; pageNo <= options.pdfTotalPages.value; pageNo++) {
        const hit = byPageNo.get(pageNo);
        list.push({
          pageNo,
          pageIndex: hit?.idx ?? -1,
          title: hit?.page.title ?? "",
        });
      }
      return list;
    }
    return pages.map((page, idx) => ({
      pageNo: page.page_no,
      pageIndex: idx,
      title: page.title,
    }));
  });

  const totalSlideCount = computed(() => {
    if (options.usesPdfReader.value && options.pdfTotalPages.value > 0) {
      return options.pdfTotalPages.value;
    }
    return slideDescriptors.value.length;
  });

  const sortedExercises = computed(() => {
    if (isVideo.value) return [];
    return [...options.insertedPages.value]
      .filter((page) => !page.block_type || page.block_type === "exercise")
      .sort(
        (a, b) =>
          a.after_page_no - b.after_page_no ||
          a.sort_order - b.sort_order ||
          a.id - b.id,
      );
  });

  const hasSummary = computed(
    () =>
      !isVideo.value &&
      (slideDescriptors.value.length > 0 || sortedExercises.value.length > 0) &&
      (options.knowledgeSegments.value.length > 0 ||
        sortedExercises.value.length > 0),
  );

  const baseFlowItems = computed<LessonFlowItem[]>(() => {
    const slides = slideDescriptors.value;
    const exercises = sortedExercises.value;
    if (!slides.length && !exercises.length) return [];

    const segments = options.knowledgeSegments.value;
    const segmentById = new Map(
      segments.map((segment) => [segment.knowledge_point_id, segment]),
    );
    const lectureMap = new Map(
      options.lectureSegments.value.map((seg) => [seg.pageNo, seg.start]),
    );

    const placedExerciseIds = new Set<number>();
    const result: LessonFlowItem[] = [];

    const makeExerciseItem = (
      insertedPage: StudentInsertedPage,
    ): LessonFlowExerciseItem => {
      const fallbackSegment = findSegmentForPage(
        segments,
        insertedPage.after_page_no,
      );
      const kpId =
        insertedPage.knowledge_point_id ??
        fallbackSegment?.knowledge_point_id ??
        null;
      const kpTitle =
        insertedPage.knowledge_point_title ||
        (kpId !== null ? segmentById.get(kpId)?.title : null) ||
        fallbackSegment?.title ||
        null;
      return {
        key: `exercise:${insertedPage.id}`,
        kind: "exercise",
        insertedPage,
        pageId: insertedPage.id,
        afterPageNo: insertedPage.after_page_no,
        title: insertedPage.title || "随堂练习",
        knowledgePointId: kpId,
        knowledgePointTitle: kpTitle,
        required: Boolean(insertedPage.required),
        progress: insertedPage.progress,
        skippedIncomplete: false,
      };
    };

    for (let i = 0; i < slides.length; i++) {
      const slide = slides[i]!;
      const nextSlidePageNo = slides[i + 1]?.pageNo ?? Infinity;
      const seg = findSegmentForPage(segments, slide.pageNo);
      const timeSeconds = lectureMap.get(slide.pageNo);
      result.push({
        key: `slide:${slide.pageNo}`,
        kind: "slide",
        pageNo: slide.pageNo,
        pageIndex: slide.pageIndex,
        title: slide.title,
        knowledgePointId: seg?.knowledge_point_id ?? null,
        knowledgePointTitle: seg?.title ?? null,
        sectionTitle: seg?.section || null,
        ...(timeSeconds !== undefined ? { timeSeconds } : {}),
      });

      for (const ex of exercises) {
        if (placedExerciseIds.has(ex.id)) continue;
        if (
          ex.after_page_no === slide.pageNo ||
          (ex.after_page_no > slide.pageNo &&
            ex.after_page_no < nextSlidePageNo) ||
          (i === 0 && ex.after_page_no < slide.pageNo)
        ) {
          placedExerciseIds.add(ex.id);
          result.push(makeExerciseItem(ex));
        }
      }
    }

    for (const ex of exercises) {
      if (!placedExerciseIds.has(ex.id)) {
        placedExerciseIds.add(ex.id);
        result.push(makeExerciseItem(ex));
      }
    }

    if (hasSummary.value) {
      result.push({
        key: "summary",
        kind: "summary",
        title: "本节观看总结",
      });
    }

    return result;
  });

  const activeFlowKey = computed<FlowKey>(() => {
    if (activeSummary.value && hasSummary.value) {
      return "summary";
    }
    if (activeExerciseId.value !== null) {
      const exists = baseFlowItems.value.some(
        (item) =>
          item.kind === "exercise" && item.pageId === activeExerciseId.value,
      );
      if (exists) return `exercise:${activeExerciseId.value}`;
    }
    return `slide:${activeSlidePageNo.value}`;
  });

  const activeFlowIndex = computed(() => {
    const idx = baseFlowItems.value.findIndex(
      (item) => item.key === activeFlowKey.value,
    );
    return idx >= 0 ? idx : 0;
  });

  const flowItems = computed<LessonFlowItem[]>(() => {
    const curIdx = activeFlowIndex.value;
    return baseFlowItems.value.map((item, idx) => {
      if (item.kind !== "exercise") return item;
      const skippedIncomplete =
        !item.progress.completed &&
        (skippedExerciseIds.value.has(item.pageId) || idx < curIdx);
      return {
        ...item,
        skippedIncomplete,
      };
    });
  });

  const activeItem = computed<LessonFlowItem | null>(
    () => flowItems.value[activeFlowIndex.value] ?? null,
  );

  const activeExercise = computed<StudentInsertedPage | null>(() => {
    const item = activeItem.value;
    return item?.kind === "exercise" ? item.insertedPage : null;
  });

  const isSummaryActive = computed(
    () => activeItem.value?.kind === "summary",
  );

  const gateBlocked = computed(() => {
    if (options.bypassRequiredGate?.value) return false;
    const ex = activeExercise.value;
    if (!ex) return false;
    return (
      gateBlockedExerciseId.value === ex.id &&
      ex.required &&
      !ex.progress.completed
    );
  });

  const flowGroups = computed<LessonFlowGroup[]>(() => {
    const contentItems = flowItems.value.filter(
      (item): item is LessonFlowGroupItem => item.kind !== "summary",
    );
    if (!contentItems.length) return [];
    const hasAnyKnowledgePoint =
      options.knowledgeSegments.value.length > 0 ||
      contentItems.some((item) => item.knowledgePointId !== null);

    const groups: LessonFlowGroup[] = [];
    let seenKnowledgePoint = false;
    let lastKnowledgePointIndex = -1;
    for (let i = contentItems.length - 1; i >= 0; i--) {
      if (contentItems[i]!.knowledgePointId !== null) {
        lastKnowledgePointIndex = i;
        break;
      }
    }

    for (let idx = 0; idx < contentItems.length; idx++) {
      const item = contentItems[idx]!;
      let groupKey: string;
      let groupTitle: string;
      let section: string | null = null;

      if (item.knowledgePointId !== null) {
        seenKnowledgePoint = true;
        groupKey = `kp:${item.knowledgePointId}`;
        groupTitle =
          item.knowledgePointTitle || `知识点 ${item.knowledgePointId}`;
        if (item.kind === "slide") section = item.sectionTitle;
      } else if (!hasAnyKnowledgePoint) {
        groupKey = "unassigned:courseware";
        groupTitle = "导言 / 课件页";
      } else if (!seenKnowledgePoint) {
        groupKey = "unassigned:intro";
        groupTitle = "导言 / 课件页";
      } else if (idx < lastKnowledgePointIndex) {
        groupKey = "unassigned:transition";
        groupTitle = "章节过渡";
      } else {
        groupKey = "unassigned:outro";
        groupTitle = "小结 / 结语";
      }

      const previous = groups.at(-1);
      let target: LessonFlowGroup;
      if (previous && previous.key.startsWith(`${groupKey}#`)) {
        target = previous;
      } else {
        target = {
          key: `${groupKey}#${groups.length}`,
          knowledgePointId: item.knowledgePointId,
          title: groupTitle,
          section,
          startPage: null,
          endPage: null,
          slidePages: [],
          slideCount: 0,
          exerciseCount: 0,
          completedExerciseCount: 0,
          totalQuestions: 0,
          answeredQuestions: 0,
          correctQuestions: 0,
          items: [],
        };
        groups.push(target);
      }

      target.items.push(item);
      if (item.kind === "slide") {
        target.slideCount += 1;
        target.slidePages.push(item.pageNo);
        target.startPage =
          target.startPage === null
            ? item.pageNo
            : Math.min(target.startPage, item.pageNo);
        target.endPage =
          target.endPage === null
            ? item.pageNo
            : Math.max(target.endPage, item.pageNo);
      } else {
        target.exerciseCount += 1;
        if (item.progress.completed) target.completedExerciseCount += 1;
        target.totalQuestions += item.progress.total_questions;
        target.answeredQuestions += item.progress.answered_questions;
        target.correctQuestions += item.progress.correct_questions;
      }
    }

    return groups;
  });

  const structuredOutline = computed<StructuredOutlineGroup[]>(() =>
    flowGroups.value.map((group) => {
      let pageRangeLabel: string | undefined;
      if (group.startPage !== null && group.endPage !== null) {
        if (group.startPage === group.endPage) {
          pageRangeLabel = `第 ${group.startPage} 页`;
        } else if (
          group.endPage - group.startPage + 1 ===
          group.slidePages.length
        ) {
          pageRangeLabel = `第 ${group.startPage}–${group.endPage} 页`;
        } else {
          pageRangeLabel = `第 ${group.slidePages.join("、")} 页`;
        }
      }

      let summaryLabel: string | undefined;
      let completed = false;
      if (group.exerciseCount > 0) {
        completed =
          group.completedExerciseCount === group.exerciseCount &&
          group.correctQuestions === group.totalQuestions &&
          group.totalQuestions > 0;
        summaryLabel = `练习 ${group.answeredQuestions}/${group.totalQuestions} 题`;
      } else if (group.slideCount > 0) {
        summaryLabel = `${group.slideCount} 页`;
      }

      const rows: StructuredOutlineRow[] = group.items.map((item) => {
        if (item.kind === "slide") {
          const visited = isSlideVisitedInOutline(item.pageNo);
          return {
            kind: "slide",
            key: item.key,
            pageNo: item.pageNo,
            title: item.title,
            ...(visited !== undefined ? { visited } : {}),
            ...(item.timeSeconds !== undefined
              ? { timeSeconds: item.timeSeconds }
              : {}),
          };
        }
        return {
          kind: "exercise",
          key: item.key,
          insertedPageId: item.pageId,
          afterPageNo: item.afterPageNo,
          title: item.title,
          required: item.required,
          completed: item.progress.completed,
          skippedIncomplete: item.skippedIncomplete,
          state: resolveExerciseState(item.progress),
          progressLabel: `${item.progress.answered_questions}/${item.progress.total_questions}`,
        };
      });

      return {
        key: group.key,
        knowledgePointId: group.knowledgePointId,
        title: group.title,
        pageRangeLabel,
        summaryLabel,
        completed,
        items: rows,
      };
    }),
  );

  const hasPrev = computed(() => activeFlowIndex.value > 0);
  const hasNext = computed(
    () =>
      flowItems.value.length > 0 &&
      activeFlowIndex.value < flowItems.value.length - 1,
  );

  /**
   * Used by LectureStage to decide whether finishing the current slide's narration
   * should pause and enter an incomplete inline exercise / trailing summary page,
   * or skip already-completed inline exercises and keep playing the next slide.
   */
  const nextIsExercise = computed(() => {
    if (activeItem.value?.kind !== "slide") return false;
    const items = flowItems.value;
    let idx = activeFlowIndex.value + 1;
    while (idx < items.length) {
      const candidate = items[idx]!;
      if (candidate.kind === "exercise" && candidate.progress.completed) {
        idx += 1;
        continue;
      }
      return candidate.kind === "exercise" || candidate.kind === "summary";
    }
    return false;
  });

  const focusQuestionId = computed<string | null>(() => {
    const req = focusQuestionRequest.value;
    if (!req || req.pageId !== activeExerciseId.value) return null;
    return req.questionId;
  });

  const focusQuestionSeq = computed<number>(
    () => focusQuestionRequest.value?.seq ?? 0,
  );

  function syncUnderlyingSlide(pageNo: number) {
    if (
      activeSlidePageNo.value !== pageNo &&
      slideDescriptors.value.some((slide) => slide.pageNo === pageNo)
    ) {
      options.onSelectSlidePage(pageNo);
    }
  }

  function findBlockingRequiredExercise(
    items: LessonFlowItem[],
    beforeIndex: number,
  ): LessonFlowExerciseItem | null {
    if (options.bypassRequiredGate?.value) return null;
    const limit = Math.min(Math.max(0, beforeIndex), items.length);
    for (let i = 0; i < limit; i++) {
      const candidate = items[i];
      if (
        candidate?.kind === "exercise" &&
        candidate.required &&
        !candidate.progress.completed
      ) {
        return candidate;
      }
    }
    return null;
  }

  function blockAtRequiredExercise(blocker: LessonFlowExerciseItem) {
    activeSummary.value = false;
    activeExerciseId.value = blocker.pageId;
    syncUnderlyingSlide(blocker.afterPageNo);
    gateBlockedExerciseId.value = blocker.pageId;
    reviewBacktrack.value = null;
    focusQuestionRequest.value = null;
  }

  function navigateToIndex(targetIndex: number): boolean {
    const items = flowItems.value;
    if (targetIndex < 0 || targetIndex >= items.length) return false;
    const curIdx = activeFlowIndex.value;

    if (options.gatePendingOrFailed?.value && targetIndex > curIdx) {
      return false;
    }

    const blocker = findBlockingRequiredExercise(items, targetIndex);
    if (blocker) {
      blockAtRequiredExercise(blocker);
      return false;
    }

    if (targetIndex > curIdx) {
      const nextSkipped = new Set(skippedExerciseIds.value);
      for (let i = 0; i < targetIndex; i++) {
        const candidate = items[i];
        if (
          candidate?.kind === "exercise" &&
          !candidate.required &&
          !candidate.progress.completed
        ) {
          nextSkipped.add(candidate.pageId);
        }
      }
      skippedExerciseIds.value = nextSkipped;
    }

    gateBlockedExerciseId.value = null;
    const target = items[targetIndex]!;
    if (target.kind === "slide") {
      if (
        reviewBacktrack.value &&
        reviewBacktrack.value.targetPageNo !== target.pageNo
      ) {
        reviewBacktrack.value = null;
      }
      focusQuestionRequest.value = null;
      activeSummary.value = false;
      activeExerciseId.value = null;
      options.onSelectSlidePage(target.pageNo);
    } else if (target.kind === "exercise") {
      activeSummary.value = false;
      activeExerciseId.value = target.pageId;
      syncUnderlyingSlide(target.afterPageNo);
      reviewBacktrack.value = null;
      if (focusQuestionRequest.value?.pageId !== target.pageId) {
        focusQuestionRequest.value = null;
      }
    } else {
      activeSummary.value = true;
      activeExerciseId.value = null;
      const lastSlide = slideDescriptors.value.at(-1);
      if (lastSlide) {
        syncUnderlyingSlide(lastSlide.pageNo);
      }
      reviewBacktrack.value = null;
      focusQuestionRequest.value = null;
    }
    return true;
  }

  function goNext(): boolean {
    return navigateToIndex(activeFlowIndex.value + 1);
  }

  function goPrev(): boolean {
    return navigateToIndex(activeFlowIndex.value - 1);
  }

  function goToKey(key: FlowKey): boolean {
    const idx = flowItems.value.findIndex((item) => item.key === key);
    if (idx < 0) return false;
    return navigateToIndex(idx);
  }

  function goToSlide(pageNo: number): boolean {
    if (
      options.gatePendingOrFailed?.value &&
      pageNo > activeSlidePageNo.value &&
      !activeSummary.value
    ) {
      return false;
    }
    const items = flowItems.value;
    const idx = items.findIndex(
      (item) => item.kind === "slide" && item.pageNo === pageNo,
    );
    if (idx < 0) {
      const blocker = options.bypassRequiredGate?.value
        ? null
        : items.find(
            (item): item is LessonFlowExerciseItem =>
              item.kind === "exercise" &&
              item.required &&
              !item.progress.completed &&
              item.afterPageNo < pageNo,
          );
      if (blocker) {
        blockAtRequiredExercise(blocker);
        return false;
      }
      activeSummary.value = false;
      activeExerciseId.value = null;
      gateBlockedExerciseId.value = null;
      reviewBacktrack.value = null;
      focusQuestionRequest.value = null;
      options.onSelectSlidePage(pageNo);
      return true;
    }
    return navigateToIndex(idx);
  }

  function goToExercise(
    pageId: number,
    targetQuestionId?: string | null,
  ): boolean {
    const idx = flowItems.value.findIndex(
      (item) => item.kind === "exercise" && item.pageId === pageId,
    );
    if (idx < 0) return false;
    const ok = navigateToIndex(idx);
    if (ok && targetQuestionId) {
      focusQuestionRequest.value = {
        pageId,
        questionId: targetQuestionId,
        seq: ++focusSeq,
      };
    }
    return ok;
  }

  function goToSummary(): boolean {
    const idx = flowItems.value.findIndex((item) => item.kind === "summary");
    if (idx < 0) return false;
    return navigateToIndex(idx);
  }

  function enforceCurrentPositionGate(): boolean {
    const items = flowItems.value;
    if (!items.length) return true;
    if (
      reviewBacktrack.value &&
      activeExerciseId.value === null &&
      !activeSummary.value &&
      activeSlidePageNo.value === reviewBacktrack.value.targetPageNo &&
      items.some(
        (item) =>
          item.kind === "exercise" &&
          item.pageId === reviewBacktrack.value?.fromExercisePageId,
      )
    ) {
      return true;
    }

    const curIdx = activeFlowIndex.value;
    const blockerByIndex = findBlockingRequiredExercise(items, curIdx);
    if (blockerByIndex) {
      blockAtRequiredExercise(blockerByIndex);
      return false;
    }

    if (
      !options.bypassRequiredGate?.value &&
      activeExerciseId.value === null &&
      !activeSummary.value
    ) {
      const curPageNo = activeSlidePageNo.value;
      const blockerByPage = items.find(
        (item): item is LessonFlowExerciseItem =>
          item.kind === "exercise" &&
          item.required &&
          !item.progress.completed &&
          item.afterPageNo < curPageNo,
      );
      if (blockerByPage) {
        blockAtRequiredExercise(blockerByPage);
        return false;
      }
    }
    return true;
  }

  if (options.bypassRequiredGate) {
    watch(
      () => options.bypassRequiredGate?.value,
      (bypass) => {
        if (bypass) {
          gateBlockedExerciseId.value = null;
        } else {
          enforceCurrentPositionGate();
        }
      },
    );
  }

  function restoreToExercise(pageId: number): boolean {
    const idx = flowItems.value.findIndex(
      (item) => item.kind === "exercise" && item.pageId === pageId,
    );
    if (idx < 0) {
      enforceCurrentPositionGate();
      return false;
    }
    return navigateToIndex(idx);
  }

  function restoreToSummary(): boolean {
    if (!hasSummary.value) {
      enforceCurrentPositionGate();
      return false;
    }
    return goToSummary();
  }

  function findLectureStopIndex(
    fromPageNo: number,
    nextPlayablePageNo?: number,
  ): number | null {
    const items = flowItems.value;
    const slideIdx = items.findIndex(
      (item) => item.kind === "slide" && item.pageNo === fromPageNo,
    );
    if (slideIdx < 0) return null;

    if (nextPlayablePageNo !== undefined) {
      const targetSlideIdx = items.findIndex(
        (item) =>
          item.kind === "slide" && item.pageNo === nextPlayablePageNo,
      );
      const endIdx =
        targetSlideIdx > slideIdx ? targetSlideIdx : items.length;
      for (let i = slideIdx + 1; i < endIdx; i++) {
        const candidate = items[i]!;
        if (candidate.kind === "exercise" && !candidate.progress.completed) {
          return i;
        }
      }
      return null;
    }

    let idx = slideIdx + 1;
    while (idx < items.length) {
      const candidate = items[idx]!;
      if (candidate.kind === "exercise" && candidate.progress.completed) {
        idx += 1;
        continue;
      }
      break;
    }
    if (idx < items.length) {
      const next = items[idx]!;
      if (
        next.kind === "exercise" ||
        next.kind === "summary" ||
        idx > slideIdx + 1
      ) {
        return idx;
      }
    }
    return null;
  }

  function shouldBlockLectureAdvance(
    fromPageNo: number,
    nextPlayablePageNo: number | undefined,
  ): boolean {
    if (options.gatePendingOrFailed?.value) return true;
    return findLectureStopIndex(fromPageNo, nextPlayablePageNo) !== null;
  }

  function advanceFromLecture(
    fromPageNo: number,
    nextPlayablePageNo?: number,
  ): boolean {
    if (options.gatePendingOrFailed?.value) return false;
    const stopIdx = findLectureStopIndex(fromPageNo, nextPlayablePageNo);
    if (stopIdx !== null) {
      return navigateToIndex(stopIdx);
    }
    return false;
  }

  function handleLectureTargetPage(targetPageNo: number): boolean {
    const curIdx = activeFlowIndex.value;
    const targetIdx = flowItems.value.findIndex(
      (item) => item.kind === "slide" && item.pageNo === targetPageNo,
    );
    if (targetIdx > curIdx) {
      return navigateToIndex(targetIdx);
    }
    return goToSlide(targetPageNo);
  }

  function startReviewBacktrack(payload: {
    pageId: number;
    pageTitle: string;
    questionId: string;
    targetPageNo: number;
    knowledgePointTitle: string | null;
  }) {
    reviewBacktrack.value = {
      fromExercisePageId: payload.pageId,
      fromExerciseTitle: payload.pageTitle || "随堂练习",
      questionId: payload.questionId,
      targetPageNo: payload.targetPageNo,
      knowledgePointTitle: payload.knowledgePointTitle,
    };
    focusQuestionRequest.value = null;
    gateBlockedExerciseId.value = null;
    activeSummary.value = false;
    activeExerciseId.value = null;
    options.onSelectSlidePage(payload.targetPageNo);
  }

  function returnFromReviewBacktrack() {
    if (!reviewBacktrack.value) return;
    const { fromExercisePageId, questionId } = reviewBacktrack.value;
    reviewBacktrack.value = null;
    goToExercise(fromExercisePageId, questionId);
  }

  function dismissReviewBacktrack() {
    reviewBacktrack.value = null;
    enforceCurrentPositionGate();
  }

  function clearFocusQuestion() {
    focusQuestionRequest.value = null;
  }

  function applySubmitResult(
    pageId: number,
    questionId: string,
    result: SubmitInsertedPageResult,
  ) {
    const targetPageId = result.attempt.inserted_page_id ?? pageId;
    if (targetPageId !== pageId) return;
    const targetQuestionId = result.attempt.question_id ?? questionId;
    if (targetQuestionId !== questionId) return;

    let updatedProgress: StudentInsertedPageProgress | null = null;

    options.insertedPages.value = options.insertedPages.value.map((page) => {
      if (page.id !== targetPageId) return page;
      let matched = false;
      const questions = page.questions.map((q) => {
        if (q.id !== targetQuestionId) return q;
        matched = true;
        const hadPriorAttempts =
          q.attempt_count > 0 || q.latest_attempt !== null;
        const nextAttemptCount = Math.max(
          q.attempt_count,
          result.attempt.attempt_no,
        );
        let firstAttemptCorrect = q.first_attempt_correct;
        if (typeof firstAttemptCorrect !== "boolean") {
          if (
            !hadPriorAttempts ||
            result.attempt.attempt_no === 1 ||
            result.attempt.is_first_attempt === true
          ) {
            firstAttemptCorrect = result.attempt.is_correct;
          }
        }
        const hadWrongAttempt =
          q.had_wrong_attempt === true ||
          !result.attempt.is_correct ||
          firstAttemptCorrect === false
            ? true
            : q.had_wrong_attempt === false && result.attempt.is_correct
              ? false
              : hadPriorAttempts
                ? q.had_wrong_attempt
                : false;
        const prevAttemptNo = q.latest_attempt?.attempt_no ?? -1;
        if (result.attempt.attempt_no < prevAttemptNo) {
          return {
            ...q,
            attempt_count: nextAttemptCount,
            ever_correct: q.ever_correct || result.attempt.is_correct,
            ...(firstAttemptCorrect !== undefined
              ? { first_attempt_correct: firstAttemptCorrect }
              : {}),
            ...(hadWrongAttempt !== undefined
              ? { had_wrong_attempt: hadWrongAttempt }
              : {}),
          };
        }
        return {
          ...q,
          latest_attempt: result.attempt,
          attempt_count: nextAttemptCount,
          ever_correct: q.ever_correct || result.attempt.is_correct,
          ...(firstAttemptCorrect !== undefined
            ? { first_attempt_correct: firstAttemptCorrect }
            : {}),
          ...(hadWrongAttempt !== undefined
            ? { had_wrong_attempt: hadWrongAttempt }
            : {}),
        };
      });
      if (!matched) return page;
      const nextProgress = computeInsertedPageProgress(
        questions,
        page.progress.total_questions,
      );
      updatedProgress = nextProgress;
      return {
        ...page,
        review_page_no: result.review_page_no ?? page.review_page_no,
        knowledge_point_id:
          result.knowledge_point_id ?? page.knowledge_point_id,
        knowledge_point_title:
          result.knowledge_point_title ?? page.knowledge_point_title,
        questions,
        progress: nextProgress,
      };
    });

    if ((updatedProgress as StudentInsertedPageProgress | null)?.completed) {
      if (skippedExerciseIds.value.has(targetPageId)) {
        const nextSkipped = new Set(skippedExerciseIds.value);
        nextSkipped.delete(targetPageId);
        skippedExerciseIds.value = nextSkipped;
      }
      if (gateBlockedExerciseId.value === targetPageId) {
        gateBlockedExerciseId.value = null;
      }
    }
  }

  function resetFlowState() {
    activeExerciseId.value = null;
    activeSummary.value = false;
    skippedExerciseIds.value = new Set();
    gateBlockedExerciseId.value = null;
    reviewBacktrack.value = null;
    focusQuestionRequest.value = null;
  }

  watch(
    () => options.material.value?.id,
    () => {
      resetFlowState();
    },
  );

  return {
    flowItems,
    flowGroups,
    structuredOutline,
    slideDescriptors,
    sortedExercises,
    hasSummary,
    isSummaryActive,
    activeFlowKey,
    activeFlowIndex,
    activeItem,
    activeExercise,
    activeExerciseId,
    activeSlidePageNo,
    totalSlideCount,
    skippedExerciseIds,
    gateBlocked,
    reviewBacktrack,
    focusQuestionId,
    focusQuestionSeq,
    hasPrev,
    hasNext,
    nextIsExercise,
    navigateToIndex,
    goNext,
    goPrev,
    goToKey,
    goToSlide,
    goToExercise,
    goToSummary,
    enforceCurrentPositionGate,
    restoreToExercise,
    restoreToSummary,
    shouldBlockLectureAdvance,
    advanceFromLecture,
    handleLectureTargetPage,
    startReviewBacktrack,
    returnFromReviewBacktrack,
    dismissReviewBacktrack,
    clearFocusQuestion,
    applySubmitResult,
    resetFlowState,
  };
}
