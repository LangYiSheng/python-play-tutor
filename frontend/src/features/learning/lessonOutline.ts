import type { ChapterTask, TaskChapter } from "../../shared/chapterTasks";
import type { LectureSegment } from "../../shared/lectureTimeline";
import type { Material } from "../../shared/types";
import type { KnowledgePointGoalItem } from "../ChapterGoals.vue";
import type {
  StudentInsertedPage,
  StudentKnowledgeSegment,
} from "./insertedPagesApi";
import {
  computeInsertedPageProgress,
  findSegmentForPage,
  resolveExerciseState,
  type LessonFlowSlideItem,
  type StructuredOutlineGroup,
} from "./useLessonFlow";

export interface DocumentOutlineItem {
  pageNo: number;
  title: string;
  visited: boolean | undefined;
  timeSeconds: number | undefined;
}

export interface VideoOutlineItem {
  timeSeconds: number;
  title: string;
}

export function resolveMaterialChapterId(
  activeMaterialId: number,
  propMaterialId: number,
  propChapterId: number | undefined,
  taskChapters: readonly TaskChapter[],
  fallbackChapterId?: number | null,
): number | undefined {
  if (activeMaterialId === propMaterialId && propChapterId !== undefined) {
    return propChapterId;
  }
  if (
    propChapterId !== undefined &&
    taskChapters
      .find((c) => c.id === propChapterId)
      ?.tasks.some((t) => t.kind === "reading" && t.material_id === activeMaterialId)
  ) {
    return propChapterId;
  }
  const fromTasks = taskChapters.find((c) =>
    c.tasks.some((t) => t.kind === "reading" && t.material_id === activeMaterialId),
  )?.id;
  if (fromTasks !== undefined) return fromTasks;
  if (typeof fallbackChapterId === "number" && fallbackChapterId > 0) {
    return fallbackChapterId;
  }
  return undefined;
}

export function findReadingChapterTask(
  resolvedChapterId: number | undefined,
  activeMaterialId: number,
  taskChapters: readonly TaskChapter[],
): ChapterTask | undefined {
  if (resolvedChapterId === undefined) return undefined;
  return taskChapters
    .find((c) => c.id === resolvedChapterId)
    ?.tasks.find((t) => t.kind === "reading" && t.material_id === activeMaterialId);
}

export function matchParticipationTask(
  latestParticipationTask: ChapterTask | null | undefined,
  activeMaterialId: number,
): ChapterTask | null {
  if (!latestParticipationTask) return null;
  if (
    latestParticipationTask.material_id !== undefined &&
    latestParticipationTask.material_id !== activeMaterialId
  ) {
    return null;
  }
  return latestParticipationTask;
}

export function mergeReadingChapterTask(
  resolvedChapterId: number | undefined,
  chapterTask: ChapterTask | undefined,
  matchingParticipationTask: ChapterTask | null,
): ChapterTask | null {
  if (resolvedChapterId === undefined) return null;
  if (chapterTask && matchingParticipationTask) {
    return chapterTask.id === matchingParticipationTask.id
      ? { ...chapterTask, ...matchingParticipationTask }
      : chapterTask;
  }
  return chapterTask ?? matchingParticipationTask ?? null;
}

export function collectConfirmedVisitedPages(
  resolvedChapterId: number | undefined,
  chapterTask: ChapterTask | undefined,
  matchingParticipationTask: ChapterTask | null,
): ReadonlySet<number> {
  const pages = new Set<number>();
  if (resolvedChapterId === undefined) return pages;
  for (const p of chapterTask?.visited_pages ?? []) {
    if (Number.isInteger(p) && p > 0) pages.add(p);
  }
  for (const p of matchingParticipationTask?.visited_pages ?? []) {
    if (Number.isInteger(p) && p > 0) pages.add(p);
  }
  return pages;
}

export function buildDocumentOutline(
  pages: Material["pages"] | undefined,
  hasServerReadEvidence: boolean,
  visitedPages: ReadonlySet<number>,
  lectureSegments: readonly LectureSegment[],
): DocumentOutlineItem[] {
  return (pages ?? []).map((p) => ({
    pageNo: p.page_no,
    title: p.title,
    visited: hasServerReadEvidence ? visitedPages.has(p.page_no) : undefined,
    timeSeconds: lectureSegments.find((s) => s.pageNo === p.page_no)?.start,
  }));
}

export function buildVideoOutline(
  materialKind: Material["kind"] | undefined,
): VideoOutlineItem[] {
  return materialKind === "video" ? [{ timeSeconds: 0, title: "视频开始" }] : [];
}

export function buildMaterialKnowledgeGoals(options: {
  materialKind: Material["kind"] | undefined;
  segments: StudentKnowledgeSegment[];
  slideDescriptors: readonly Pick<LessonFlowSlideItem, "pageNo">[];
  visitedPages: ReadonlySet<number>;
  hasServerReadEvidence: boolean;
  exercises: readonly StudentInsertedPage[];
  outlineGroups: readonly StructuredOutlineGroup[];
}): KnowledgePointGoalItem[] {
  const {
    materialKind,
    segments,
    slideDescriptors,
    visitedPages,
    hasServerReadEvidence,
    exercises,
    outlineGroups,
  } = options;
  if (!segments.length || materialKind === "video") return [];

  const allSlideNos = slideDescriptors.map((s) => s.pageNo);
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
      if (
        entry.pages.size === 0 &&
        seg.start_page > 0 &&
        seg.end_page >= seg.start_page
      ) {
        for (let p = seg.start_page; p <= seg.end_page; p++) {
          entry.pages.add(p);
        }
      }
    }
  }

  const items: KnowledgePointGoalItem[] = [];

  for (const [kpId, data] of byKp.entries()) {
    const pages = [...data.pages].sort((a, b) => a - b);
    const totalPages = pages.length;
    const visitedCount = pages.filter((p) => visitedPages.has(p)).length;
    const targetPageNo = pages.find((p) => !visitedPages.has(p)) ?? pages[0];

    let readState: KnowledgePointGoalItem["readState"];
    let readLabel: string;
    if (!hasServerReadEvidence) {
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
}
