import { isStarCoursewareKind } from "@/features/activities/chapter-progression-card";
import type { TaskSnapshot } from "@/features/content-workspace/task-presentation";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import type {
  CourseStudioJob,
  CourseVideoItem,
  KnowledgePointItem,
} from "@/lib/course-studio-api";
import type {
  Activity,
  Chapter,
  ChapterMaterialTask,
  Classroom,
  Material,
} from "@/lib/types";

export type DeckVideoState = "ready" | "stale" | "failed" | "running" | "none";

export interface DeckVideoStatus {
  state: DeckVideoState;
  error: string;
}

export function getDeckVideoStatus(
  videoItem: CourseVideoItem | undefined,
  liveJob?: CourseStudioJob | null,
): DeckVideoStatus {
  const job = liveJob ?? videoItem?.active_job ?? null;
  if (job && (job.status === "queued" || job.status === "running")) {
    return { state: "running", error: "" };
  }
  if (
    job &&
    (job.status === "failed" || job.status === "interrupted") &&
    !job.retried
  ) {
    return { state: "failed", error: job.error || "" };
  }
  if (videoItem?.export?.ready) {
    return {
      state: videoItem.export.stale ? "stale" : "ready",
      error: "",
    };
  }
  return { state: "none", error: "" };
}

export type PrepActionKind =
  | "upload_deck"
  | "open_deck_script"
  | "open_deck_inserted"
  | "create_practice"
  | "publish_activity"
  | "create_assessment"
  | "open_release"
  | "open_jobs";

export type PrepTodoLevel = "danger" | "warn" | "info";

export const WAITING_DECK_BADGE_LABEL = "上传课件后可处理";

export interface ChapterPrepTodoItem {
  key: string;
  stage: 1 | 2 | 3;
  level: PrepTodoLevel;
  text: string;
  shortText?: string;
  sub: string;
  actionKind?: PrepActionKind;
  actionLabel?: string;
  materialId?: number;
  materialTitle?: string;
  materialKind?: Material["kind"];
  activityId?: string;
  requiresDeck?: boolean;
}

export type ChapterPrepTodoDisplayEntry =
  | {
      kind: "deck_group";
      key: string;
      materialId: number;
      materialTitle: string;
      materialKind?: Material["kind"];
      stage: 1;
      level: PrepTodoLevel;
      items: ChapterPrepTodoItem[];
    }
  | {
      kind: "waiting_deck_group";
      key: "waiting-deck-group";
      stage: 1;
      level: PrepTodoLevel;
      badgeLabel: string;
      items: ChapterPrepTodoItem[];
    }
  | {
      kind: "item";
      key: string;
      item: ChapterPrepTodoItem;
    };

export function formatPrepProgressSummary(
  summary: Pick<ChapterPrepSummary, "doneCount" | "totalCount" | "todoCount">,
): string {
  if (summary.todoCount === 0 && summary.doneCount === summary.totalCount) {
    return `已完成 ${summary.doneCount}/${summary.totalCount} 类准备 · 已就绪`;
  }
  return `已完成 ${summary.doneCount}/${summary.totalCount} 类准备 · ${summary.todoCount} 项待办`;
}

export function groupChapterPrepTodos(
  todos: readonly ChapterPrepTodoItem[],
): ChapterPrepTodoDisplayEntry[] {
  const levelRank: Record<PrepTodoLevel, number> = {
    danger: 0,
    warn: 1,
    info: 2,
  };

  const deckBuckets = new Map<number, ChapterPrepTodoItem[]>();
  const waitingDeckItems: ChapterPrepTodoItem[] = [];
  for (const todo of todos) {
    if (todo.requiresDeck) {
      waitingDeckItems.push(todo);
    } else if (todo.materialId !== undefined && todo.materialTitle) {
      const bucket = deckBuckets.get(todo.materialId);
      if (bucket) bucket.push(todo);
      else deckBuckets.set(todo.materialId, [todo]);
    }
  }

  const distinctDeckCount = deckBuckets.size;
  const groupedDeckIds = new Set<number>();
  for (const [materialId, items] of deckBuckets) {
    if (distinctDeckCount >= 2 || items.length >= 2) {
      groupedDeckIds.add(materialId);
    }
  }

  const emittedDeckIds = new Set<number>();
  let emittedWaitingDeck = false;
  const entries: ChapterPrepTodoDisplayEntry[] = [];

  for (const todo of todos) {
    if (todo.requiresDeck) {
      if (!emittedWaitingDeck) {
        emittedWaitingDeck = true;
        const highestLevel = waitingDeckItems.reduce<PrepTodoLevel>(
          (acc, item) => (levelRank[item.level] < levelRank[acc] ? item.level : acc),
          waitingDeckItems[0].level,
        );
        entries.push({
          kind: "waiting_deck_group",
          key: "waiting-deck-group",
          stage: 1,
          level: highestLevel,
          badgeLabel: WAITING_DECK_BADGE_LABEL,
          items: waitingDeckItems,
        });
      }
      continue;
    }

    if (
      todo.materialId !== undefined &&
      todo.materialTitle &&
      groupedDeckIds.has(todo.materialId)
    ) {
      if (!emittedDeckIds.has(todo.materialId)) {
        emittedDeckIds.add(todo.materialId);
        const items = deckBuckets.get(todo.materialId) ?? [todo];
        const highestLevel = items.reduce<PrepTodoLevel>(
          (acc, item) => (levelRank[item.level] < levelRank[acc] ? item.level : acc),
          items[0].level,
        );
        entries.push({
          kind: "deck_group",
          key: `deck-group-${todo.materialId}`,
          materialId: todo.materialId,
          materialTitle: todo.materialTitle,
          materialKind: items.find((item) => item.materialKind)?.materialKind,
          stage: 1,
          level: highestLevel,
          items,
        });
      }
      continue;
    }

    entries.push({
      kind: "item",
      key: todo.key,
      item: todo,
    });
  }

  return entries;
}

export interface ChapterPrepStage {
  key: 1 | 2 | 3;
  label: string;
  passed: number;
  total: number;
  todoCount: number;
  done: boolean;
}

export type ChapterPrepCheckKey =
  | "deck"
  | "script"
  | "audio"
  | "inserted"
  | "practice"
  | "assessment";

export interface ChapterPrepCheckItem {
  key: ChapterPrepCheckKey;
  label: string;
  done: boolean;
  detail: string;
  stage: 1 | 2;
  todo?: ChapterPrepTodoItem | null;
}

export interface ChapterPrepSummary {
  percent: number;
  doneCount: number;
  totalCount: number;
  todoCount: number;
  warningCount: number;
  checks: ChapterPrepCheckItem[];
  todos: ChapterPrepTodoItem[];
  stages: ChapterPrepStage[];
  releaseReady: boolean;
  releaseTodo: ChapterPrepTodoItem | null;
  deckCount: number;
  practiceCount: number;
  assessmentCount: number;
  zeroQuestionKpCount: number;
  thresholdOutOfRange: boolean;
  requiredCount: number;
  optionalCount: number;
  maxStars: number;
  effectiveThreshold: number;
  savedThreshold: number | null;
  thresholdTierLabel: string;
}

export interface ChapterPrepInput {
  reviewByDeck?: boolean;
  chapter: Chapter;
  chapterMaterials: Material[];
  materialTasks?: ChapterMaterialTask[];
  chapterPoints?: KnowledgePointItem[];
  activities: Activity[];
  videosByMaterialId?: Map<number, CourseVideoItem>;
  liveVideoJobsByMaterialId?: Map<number, CourseStudioJob>;
  failedTaskJobs?: TaskSnapshot[];
  activeClassrooms: Classroom[];
  refClassroom?: Classroom | null;
  releasesByClassroom: Map<number, ChapterRelease[]>;
  releasesLoaded: boolean;
}

function shortName(text: string, max = 22): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function resolveDeckPageCount(
  deck: Material,
  task?: ChapterMaterialTask,
): number {
  const raw = deck as Material & { page_count?: number; pages?: number };
  if (typeof raw.page_count === "number" && Number.isFinite(raw.page_count) && raw.page_count > 0) {
    return raw.page_count;
  }
  if (typeof raw.pages === "number" && Number.isFinite(raw.pages) && raw.pages > 0) {
    return raw.pages;
  }
  if (typeof task?.page_count === "number" && Number.isFinite(task.page_count) && task.page_count > 0) {
    return task.page_count;
  }
  return 0;
}

function detectThresholdTierLabel(
  saved: number | null,
  requiredCount: number,
): string {
  if (saved === null) return "标准";
  if (requiredCount === 0) return saved === 0 ? "标准" : "自定义";
  if (saved === 0) return "不设门槛";
  if (saved === requiredCount) return "宽松";
  if (saved === 3 * requiredCount) return "严格满星";
  return "自定义";
}

/**
 * Compute unified 6-step chapter content readiness (used consistently across
 * 课程概览, 备课与章节, 章节安排, and 开放确认弹窗):
 * Stage 1 (课件准备, 4 checks):
 *   1. 导入至少 1 份 PPT / PDF 课件且就绪
 *   2. 一键梳理完成（就绪课件逐页讲稿全部接受）
 *   3. 生成配音完成（就绪课件全部页面配音就绪）
 *   4. 随堂测试已配置（本章就绪课件已配置随堂练习插页）
 * Stage 2 (练习与测验, 2 checks):
 *   5. 至少 1 个已发布练习
 *   6. 至少 1 个已发布章末测验
 *
 * Stage 3 (开放安排) is tracked independently via `releaseReady` / `releaseTodo`
 * and `stages[2]` so classroom release status never skews chapter prep percent
 * or triggers contradictory "missing release" blockers when opening a chapter.
 */
export function computeChapterPrepSummary({
  reviewByDeck = false,
  chapter,
  chapterMaterials,
  materialTasks,
  chapterPoints = [],
  activities,
  videosByMaterialId,
  failedTaskJobs,
  activeClassrooms,
  refClassroom,
  releasesByClassroom,
  releasesLoaded,
}: ChapterPrepInput): ChapterPrepSummary {
  const todos: ChapterPrepTodoItem[] = [];

  const decks = chapterMaterials.filter((m) => isStarCoursewareKind(m.kind));
  const deckIds = new Set(decks.map((d) => d.id));
  const problemDecks = decks.filter(
    (m) => m.status === "failed" || m.status === "missing",
  );
  const convertingDecks = decks.filter(
    (m) => m.status === "queued" || m.status === "processing",
  );
  const readyDecks = decks.filter((m) => m.status === "ready");

  // Surface genuinely failed/interrupted background tasks for this chapter's decks
  if (failedTaskJobs?.length) {
    for (const job of failedTaskJobs) {
      if (!deckIds.has(job.material_id)) continue;
      const mat = decks.find((d) => d.id === job.material_id);
      const name = mat ? shortName(mat.title, 20) : `课件 #${job.material_id}`;
      const statusLabel = job.status === "interrupted" ? "任务执行中断" : "后台任务部分失败";
      todos.push({
        key: `job-${job.material_id}-${job.kind}`,
        stage: 1,
        level: "danger",
        text: `${statusLabel}：${name}`,
        shortText: statusLabel,
        sub: job.message || "点击查看任务详情并重试失败项",
        actionKind: "open_jobs",
        actionLabel: "查看并重试",
        materialId: job.material_id,
        materialTitle: mat?.title ?? `课件 #${job.material_id}`,
        materialKind: mat?.kind,
      });
    }
  }

  // Check 1: 导入至少 1 份 PPT / PDF 课件且就绪
  const check1DecksReady =
    decks.length > 0 && problemDecks.length === 0 && convertingDecks.length === 0;
  let deckCheckTodo: ChapterPrepTodoItem | null = null;
  if (decks.length === 0) {
    deckCheckTodo = {
      key: "decks-missing",
      stage: 1,
      level: "warn",
      text: "尚未导入本章 PPT / PDF 课件",
      sub: "导入课件后即可开始一键梳理、生成配音与配置随堂测试",
      actionKind: "upload_deck",
      actionLabel: "导入课件",
    };
    todos.push(deckCheckTodo);
  } else if (problemDecks.length > 0) {
    deckCheckTodo = {
      key: "decks-problem",
      stage: 1,
      level: "danger",
      text: `有 ${problemDecks.length} 份课件解析失败或源文件缺失`,
      sub: problemDecks.map((d) => shortName(d.title, 18)).join("、"),
      actionKind: "open_deck_script",
      actionLabel: "查看课件",
      materialId: problemDecks[0].id,
    };
    todos.push(deckCheckTodo);
  } else if (convertingDecks.length > 0) {
    deckCheckTodo = {
      key: "decks-converting",
      stage: 1,
      level: "warn",
      text: `${readyDecks.length} / ${decks.length} 份课件已就绪，其余转换中`,
      sub: "转换完成后即可开始一键梳理、配音与随堂测试",
    };
    todos.push(deckCheckTodo);
  }

  // Checks 2, 3, 4: 一键梳理、生成配音、随堂测试（有就绪课件后开始逐项提示）
  let check2ScriptsReady = false;
  let check3AudioReady = false;
  let check4InsertedReady = false;
  let scriptCheckTodo: ChapterPrepTodoItem | null = null;
  let audioCheckTodo: ChapterPrepTodoItem | null = null;
  let insertedCheckTodo: ChapterPrepTodoItem | null = null;
  let chapterTotalPages = 0;
  let chapterAcceptedPages = 0;
  let pendingDeckCount = 0;
  let chapterPlayablePages = 0;
  let chapterInsertedCount = 0;

  const materialTaskById = new Map<number, ChapterMaterialTask>();
  if (Array.isArray(materialTasks)) {
    for (const task of materialTasks) {
      materialTaskById.set(task.material_id, task);
    }
  }

  if (readyDecks.length > 0) {
    check2ScriptsReady = true;
    check3AudioReady = true;

    for (const deck of readyDecks) {
      const rawInfo = videosByMaterialId?.get(deck.id);
      const hasValidVideoStats =
        Boolean(rawInfo) &&
        (!rawInfo?.status || rawInfo.status === "ready") &&
        (rawInfo?.total_pages ?? 0) > 0;
      const name = shortName(deck.title, 22);
      const totalPages = hasValidVideoStats
        ? rawInfo!.total_pages
        : resolveDeckPageCount(deck, materialTaskById.get(deck.id));
      const acceptedPages = hasValidVideoStats ? (rawInfo!.accepted_pages ?? 0) : 0;
      const playablePages = hasValidVideoStats ? (rawInfo!.playable_pages ?? 0) : 0;
      chapterTotalPages += totalPages;
      chapterAcceptedPages += acceptedPages;
      chapterPlayablePages += playablePages;
      chapterInsertedCount += hasValidVideoStats ? (rawInfo!.inserted_exercise_count ?? 0) : 0;

      if (!hasValidVideoStats || acceptedPages < totalPages) {
        check2ScriptsReady = false;
        pendingDeckCount++;
        const unaccepted = Math.max(0, totalPages - acceptedPages);
        const scriptTodo: ChapterPrepTodoItem =
          acceptedPages === 0 && !reviewByDeck
            ? {
                key: `script-empty-${deck.id}`,
                stage: 1,
                level: "warn",
                text: `「${name}」尚未一键梳理`,
                shortText: "尚未一键梳理",
                sub:
                  totalPages > 0
                    ? `共 ${totalPages} 页，一键梳理将同步产出整理稿、逐页讲稿与知识点`
                    : "进入课件工作台执行一键梳理",
                actionKind: "open_deck_script",
                actionLabel: "去一键梳理",
                materialId: deck.id,
                materialTitle: deck.title,
                materialKind: deck.kind,
              }
            : {
                key: `script-pending-${deck.id}`,
                stage: 1,
                level: "warn",
                text: reviewByDeck ? `「${name}」讲稿待审` : `「${name}」有 ${unaccepted} 页讲稿待审校`,
                shortText: reviewByDeck ? "讲稿待审" : `有 ${unaccepted} 页讲稿待审校`,
                sub: reviewByDeck ? "可修改各页讲稿，整份确认通过" : `已接受 ${acceptedPages}/${totalPages} 页，全部接受后即完成梳理`,
                actionKind: "open_deck_script",
                actionLabel: reviewByDeck ? "审核整份" : "去审校讲稿",
                materialId: deck.id,
                materialTitle: deck.title,
                materialKind: deck.kind,
              };
        if (!scriptCheckTodo) scriptCheckTodo = scriptTodo;
        todos.push(scriptTodo);
      }

      if (!hasValidVideoStats || playablePages < totalPages) {
        check3AudioReady = false;
        const audioTodo: ChapterPrepTodoItem = {
          key: `audio-pending-${deck.id}`,
          stage: 1,
          level: "warn",
          text:
            playablePages === 0
              ? `「${name}」尚未生成配音`
              : `「${name}」配音未完成（${playablePages}/${totalPages} 页）`,
          shortText:
            playablePages === 0
              ? "尚未生成配音"
              : `配音未完成（${playablePages}/${totalPages} 页）`,
          sub:
            acceptedPages > 0
              ? "进入课件工作台一键补全配音"
              : "一键梳理并接受讲稿后即可批量生成配音",
          actionKind: "open_deck_script",
          actionLabel: "去生成配音",
          materialId: deck.id,
          materialTitle: deck.title,
          materialKind: deck.kind,
        };
        if (!audioCheckTodo) audioCheckTodo = audioTodo;
        todos.push(audioTodo);
      }
    }

    check4InsertedReady = chapterInsertedCount > 0;
    if (!check4InsertedReady) {
      const targetDeck = readyDecks[0];
      insertedCheckTodo = {
        key: `inserted-empty-${chapter.id}`,
        stage: 1,
        level: "warn",
        text: "本章尚未配置随堂测试",
        shortText: "尚未配置随堂测试",
        sub:
          readyDecks.length > 1
            ? `在「${shortName(targetDeck.title, 20)}」或本章任一课件中按知识点推荐并插入随堂小测`
            : "按知识点推荐并插入随堂小测",
        actionKind: "open_deck_inserted",
        actionLabel: "去配置随堂",
        materialId: targetDeck.id,
        materialTitle: targetDeck.title,
        materialKind: targetDeck.kind,
      };
      todos.push(insertedCheckTodo);
    }
  } else {
    const noDeckYet = decks.length === 0;
    const waitingHint = noDeckYet
      ? WAITING_DECK_BADGE_LABEL
      : convertingDecks.length > 0
        ? "待课件转换就绪"
        : problemDecks.length > 0
          ? "待课件修复就绪"
          : "待课件就绪";
    scriptCheckTodo = {
      key: "script-waiting-deck",
      stage: 1,
      level: "warn",
      text: `尚未一键梳理讲稿（${waitingHint}）`,
      shortText: "尚未一键梳理讲稿",
      sub: "课件就绪后即可一键梳理产出整理稿、逐页讲稿与知识点",
      requiresDeck: noDeckYet,
    };
    audioCheckTodo = {
      key: "audio-waiting-deck",
      stage: 1,
      level: "warn",
      text: `尚未生成逐页配音（${waitingHint}）`,
      shortText: "尚未生成逐页配音",
      sub: "完成讲稿梳理与审校接受后，即可批量生成逐页配音",
      requiresDeck: noDeckYet,
    };
    insertedCheckTodo = {
      key: "inserted-waiting-deck",
      stage: 1,
      level: "warn",
      text: `尚未配置随堂测试（${waitingHint}）`,
      shortText: "尚未配置随堂测试",
      sub: "课件就绪后，可按知识点在页面间插入随堂小测",
      requiresDeck: noDeckYet,
    };
    todos.push(scriptCheckTodo, audioCheckTodo, insertedCheckTodo);
  }

  // Stage 2: 练习与测验 (2 checks)
  const practices = activities.filter((a) => a.kind === "practice");
  const assessments = activities.filter((a) => a.kind === "assessment");
  const publishedPractices = practices.filter((a) => a.published !== false);
  const publishedAssessments = assessments.filter((a) => a.published !== false);
  const draftPractices = practices.filter((a) => a.published === false);
  const draftAssessments = assessments.filter((a) => a.published === false);

  // Check 5: 至少 1 个已发布练习
  const check5PracticeReady = publishedPractices.length > 0;
  let practiceCheckTodo: ChapterPrepTodoItem | null = null;
  if (!check5PracticeReady) {
    if (draftPractices.length > 0) {
      const draft = draftPractices[0];
      practiceCheckTodo = {
        key: `practice-draft-${draft.id}`,
        stage: 2,
        level: "warn",
        text: `练习「${shortName(draft.title, 22)}」尚未发布`,
        sub: "发布后学生即可开始练习",
        actionKind: "publish_activity",
        actionLabel: "立即发布",
        activityId: draft.id,
      };
    } else {
      practiceCheckTodo = {
        key: "practices-empty",
        stage: 2,
        level: "warn",
        text: "本章尚未创建练习",
        sub: "创建并发布至少 1 个练习",
        actionKind: "create_practice",
        actionLabel: "新建练习",
      };
    }
    todos.push(practiceCheckTodo);
  }

  // Check 6: 至少 1 个已发布测验
  const check6AssessmentReady = publishedAssessments.length > 0;
  let assessmentCheckTodo: ChapterPrepTodoItem | null = null;
  if (!check6AssessmentReady) {
    if (draftAssessments.length > 0) {
      const draft = draftAssessments[0];
      assessmentCheckTodo = {
        key: `assessment-draft-${draft.id}`,
        stage: 2,
        level: "warn",
        text: `测验「${shortName(draft.title, 22)}」尚未发布`,
        sub: "发布后学生方可进入章末测验",
        actionKind: "publish_activity",
        actionLabel: "立即发布",
        activityId: draft.id,
      };
    } else {
      assessmentCheckTodo = {
        key: "assessment-empty",
        stage: 2,
        level: "warn",
        text: "本章尚未创建测验",
        sub: "创建并发布至少 1 个章末测验",
        actionKind: "create_assessment",
        actionLabel: "新建测验",
      };
    }
    todos.push(assessmentCheckTodo);
  }

  // Computed star threshold metrics (kept for Star Threshold card display only; NOT a prep blocker)
  const hasTasksSnapshot = Array.isArray(materialTasks);
  const starTasks = hasTasksSnapshot
    ? materialTasks.filter((item) => isStarCoursewareKind(item.kind))
    : [];
  const requiredMaterials = hasTasksSnapshot
    ? starTasks.filter((item) => item.task_role === "required").length
    : decks.length;
  const optionalMaterials = hasTasksSnapshot
    ? starTasks.filter((item) => item.task_role === "optional").length
    : 0;
  const requiredPractices = publishedPractices.filter(
    (item) => item.required !== false,
  ).length;
  const optionalPractices = publishedPractices.filter(
    (item) => item.required === false,
  ).length;

  const requiredCount = requiredMaterials + requiredPractices;
  const optionalCount = optionalMaterials + optionalPractices;
  const maxStars = 3 * requiredCount;
  const savedThreshold = chapter.boss_star_threshold ?? null;
  const thresholdOutOfRange =
    savedThreshold !== null && savedThreshold > maxStars;
  const effectiveThreshold =
    savedThreshold !== null
      ? Math.min(savedThreshold, maxStars)
      : 2 * requiredCount;
  const thresholdTierLabel = detectThresholdTierLabel(
    savedThreshold,
    requiredCount,
  );
  const zeroQuestionKpCount = chapterPoints.filter(
    (pt) => pt.question_count === 0,
  ).length;

  // Stage 3: 开放安排（班级维度状态，独立于 6 项备课完成度分母与缺项列表）
  let releaseReady = false;
  let releaseTodo: ChapterPrepTodoItem | null = null;
  if (activeClassrooms.length === 0) {
    releaseTodo = {
      key: "release-no-class",
      stage: 3,
      level: "warn",
      text: "尚未创建班级并开放本章",
      sub: "创建班级后，在章节安排中开放或定时开放本章",
      actionKind: "open_release",
      actionLabel: "去章节安排",
    };
  } else if (releasesLoaded) {
    const targetRoom = refClassroom ?? activeClassrooms[0] ?? null;
    if (targetRoom) {
      const list = releasesByClassroom.get(targetRoom.id) ?? [];
      const rel = list.find((r) => r.chapter_id === chapter.id);
      const state = chapterReleaseState(rel);
      const opened = state === "published" || state === "scheduled";
      releaseReady = opened;
      if (!opened) {
        releaseTodo = {
          key: `release-${targetRoom.id}`,
          stage: 3,
          level: "warn",
          text: `${targetRoom.name}尚未开放本章`,
          sub:
            state === "paused"
              ? "该班当前已暂停开放，请在章节安排中重新开放或定时开放"
              : "备课就绪后请在章节安排中立即开放或定时开放本章",
          actionKind: "open_release",
          actionLabel: "去开放 / 定时",
        };
      }
    }
  }

  const prepStageDefs: {
    key: 1 | 2;
    label: string;
    checks: boolean[];
  }[] = [
    {
      key: 1,
      label: "课件准备",
      checks: [
        check1DecksReady,
        check2ScriptsReady,
        check3AudioReady,
        check4InsertedReady,
      ],
    },
    {
      key: 2,
      label: "练习与测验",
      checks: [check5PracticeReady, check6AssessmentReady],
    },
  ];

  const levelOrder: Record<PrepTodoLevel, number> = {
    danger: 0,
    warn: 1,
    info: 2,
  };
  todos.sort(
    (a, b) => levelOrder[a.level] - levelOrder[b.level] || a.stage - b.stage,
  );

  const stages: ChapterPrepStage[] = [
    ...prepStageDefs.map((s) => {
      const passed = s.checks.filter(Boolean).length;
      const todoCount = todos.filter(
        (t) => t.stage === s.key && t.level !== "info",
      ).length;
      return {
        key: s.key,
        label: s.label,
        passed,
        total: s.checks.length,
        todoCount,
        done: passed === s.checks.length,
      };
    }),
    {
      key: 3,
      label: "开放安排",
      passed: releaseReady ? 1 : 0,
      total: 1,
      todoCount: releaseTodo ? 1 : 0,
      done: releaseReady,
    },
  ];

  const waitingDeckDetail =
    decks.length === 0
      ? "待导入课件"
      : problemDecks.length > 0
        ? "待课件修复就绪"
        : "待课件转换就绪";

  const checks: ChapterPrepCheckItem[] = [
    {
      key: "deck",
      label: "课件就绪",
      done: check1DecksReady,
      stage: 1,
      detail: check1DecksReady
        ? `已就绪 ${readyDecks.length} 份课件`
        : decks.length === 0
          ? "尚未导入 PPT / PDF 课件"
          : problemDecks.length > 0
            ? `${problemDecks.length} 份课件解析异常`
            : `已就绪 ${readyDecks.length}/${decks.length} 份，转换中`,
      todo: check1DecksReady ? null : deckCheckTodo,
    },
    {
      key: "script",
      label: "讲稿梳理",
      done: check2ScriptsReady,
      stage: 1,
      detail: reviewByDeck && readyDecks.length > 0
        ? (pendingDeckCount ? `${pendingDeckCount} 份课件讲稿待审` : "讲稿已全部审核")
        : check2ScriptsReady
        ? chapterTotalPages > 0
          ? `已审 ${chapterAcceptedPages}/${chapterTotalPages} 页`
          : "讲稿已全部审校"
        : readyDecks.length === 0
          ? waitingDeckDetail
          : chapterTotalPages > 0
            ? chapterAcceptedPages === 0
              ? `共 ${chapterTotalPages} 页待梳理`
              : `已审 ${chapterAcceptedPages}/${chapterTotalPages} 页`
            : "尚未一键梳理",
      todo: check2ScriptsReady ? null : scriptCheckTodo,
    },
    {
      key: "audio",
      label: "语音配音",
      done: check3AudioReady,
      stage: 1,
      detail: check3AudioReady
        ? chapterTotalPages > 0
          ? `已配音 ${chapterPlayablePages}/${chapterTotalPages} 页`
          : "配音已全部就绪"
        : readyDecks.length === 0
          ? waitingDeckDetail
          : chapterTotalPages > 0
            ? chapterPlayablePages === 0
              ? `共 ${chapterTotalPages} 页待配音`
              : `已配音 ${chapterPlayablePages}/${chapterTotalPages} 页`
            : "尚未生成配音",
      todo: check3AudioReady ? null : audioCheckTodo,
    },
    {
      key: "inserted",
      label: "随堂测试",
      done: check4InsertedReady,
      stage: 1,
      detail: check4InsertedReady
        ? `已配置 ${chapterInsertedCount} 处随堂小测`
        : readyDecks.length === 0
          ? waitingDeckDetail
          : "尚未配置随堂小测",
      todo: check4InsertedReady ? null : insertedCheckTodo,
    },
    {
      key: "practice",
      label: "闯关练习",
      done: check5PracticeReady,
      stage: 2,
      detail: check5PracticeReady
        ? draftPractices.length > 0
          ? `已发布 ${publishedPractices.length} 项（另 ${draftPractices.length} 草稿）`
          : `已发布 ${publishedPractices.length} 项`
        : draftPractices.length > 0
          ? `${draftPractices.length} 项草稿待发布`
          : "尚未创建闯关练习",
      todo: check5PracticeReady ? null : practiceCheckTodo,
    },
    {
      key: "assessment",
      label: "章末测验",
      done: check6AssessmentReady,
      stage: 2,
      detail: check6AssessmentReady
        ? draftAssessments.length > 0
          ? `已发布 ${publishedAssessments.length} 场（另 ${draftAssessments.length} 草稿）`
          : `已发布 ${publishedAssessments.length} 场`
        : draftAssessments.length > 0
          ? `${draftAssessments.length} 场草稿待发布`
          : "尚未创建章末测验",
      todo: check6AssessmentReady ? null : assessmentCheckTodo,
    },
  ];

  const doneCount = checks.filter((c) => c.done).length;
  const totalCount = checks.length;
  const percent =
    totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const todoCount = todos.filter((t) => t.level !== "info").length;

  return {
    percent,
    doneCount,
    totalCount,
    todoCount,
    warningCount: todoCount,
    checks,
    todos,
    stages,
    releaseReady,
    releaseTodo,
    deckCount: decks.length,
    practiceCount: practices.length,
    assessmentCount: assessments.length,
    zeroQuestionKpCount,
    thresholdOutOfRange,
    requiredCount,
    optionalCount,
    maxStars,
    effectiveThreshold,
    savedThreshold,
    thresholdTierLabel,
  };
}
