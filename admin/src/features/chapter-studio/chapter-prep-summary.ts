import { isStarCoursewareKind } from "@/features/activities/chapter-progression-card";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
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
  | "open_deck_video"
  | "manage_kps"
  | "manage_kps_zero"
  | "create_practice"
  | "publish_activity"
  | "create_assessment"
  | "adjust_threshold"
  | "open_release"
  | "open_jobs";

export type PrepTodoLevel = "danger" | "warn" | "info";

export interface ChapterPrepTodoItem {
  key: string;
  stage: 1 | 2 | 3;
  level: PrepTodoLevel;
  text: string;
  sub: string;
  actionKind?: PrepActionKind;
  actionLabel?: string;
  materialId?: number;
  activityId?: string;
}

export interface ChapterPrepStage {
  key: 1 | 2 | 3;
  label: string;
  passed: number;
  total: number;
  todoCount: number;
  done: boolean;
}

export interface ChapterPrepSummary {
  percent: number;
  doneCount: number;
  totalCount: number;
  todoCount: number;
  warningCount: number;
  todos: ChapterPrepTodoItem[];
  stages: ChapterPrepStage[];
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
  chapter: Chapter;
  chapterMaterials: Material[];
  materialTasks?: ChapterMaterialTask[];
  chapterPoints: KnowledgePointItem[];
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

export function computeChapterPrepSummary({
  chapter,
  chapterMaterials,
  materialTasks,
  chapterPoints,
  activities,
  videosByMaterialId,
  liveVideoJobsByMaterialId,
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

  // Failed/interrupted background narration/pipeline jobs for this chapter's decks
  if (failedTaskJobs?.length) {
    for (const job of failedTaskJobs) {
      if (!deckIds.has(job.material_id)) continue;
      const mat = decks.find((d) => d.id === job.material_id);
      const name = mat ? shortName(mat.title, 20) : `课件 #${job.material_id}`;
      todos.push({
        key: `job-${job.material_id}-${job.kind}`,
        stage: 1,
        level: "danger",
        text: `${job.status === "interrupted" ? "任务执行中断" : "后台任务部分失败"}：${name}`,
        sub: job.message || "点击查看任务详情并重试失败项",
        actionKind: "open_jobs",
        actionLabel: "查看并重试",
        materialId: job.material_id,
      });
    }
  }

  // Check 1: 教学课件是否已上传并就绪
  const check1DecksReady =
    decks.length > 0 && problemDecks.length === 0 && convertingDecks.length === 0;
  if (decks.length === 0) {
    todos.push({
      key: "decks-missing",
      stage: 1,
      level: "warn",
      text: "本章尚未上传课件",
      sub: "上传 PPT 或 PDF 后，学生可在图书馆阅读并获取星级",
      actionKind: "upload_deck",
      actionLabel: "上传课件",
    });
  } else if (problemDecks.length > 0) {
    todos.push({
      key: "decks-problem",
      stage: 1,
      level: "danger",
      text: `有 ${problemDecks.length} 份课件解析失败或源文件缺失`,
      sub: problemDecks.map((d) => shortName(d.title, 18)).join("、"),
      actionKind: "open_deck_script",
      actionLabel: "查看课件",
      materialId: problemDecks[0].id,
    });
  } else if (convertingDecks.length > 0) {
    todos.push({
      key: "decks-converting",
      stage: 1,
      level: "warn",
      text: `${readyDecks.length} / ${decks.length} 份课件已就绪，其余转换中`,
      sub: "转换完成后即可开始梳理讲稿与配置随堂练习",
    });
  }

  // Check 2: 课件讲稿是否有待审/未梳理 (结合 videos.items 的 accepted_pages / total_pages 与 playable_pages)
  let check2ScriptsReady = decks.length > 0;
  if (videosByMaterialId) {
    for (const deck of readyDecks) {
      const info = videosByMaterialId.get(deck.id);
      if (!info || info.total_pages <= 0) continue;
      const name = shortName(deck.title, 22);
      const unaccepted = Math.max(0, info.total_pages - info.accepted_pages);
      if (info.accepted_pages === 0) {
        check2ScriptsReady = false;
        todos.push({
          key: `script-empty-${deck.id}`,
          stage: 1,
          level: "warn",
          text: `「${name}」尚未生成或接受讲稿`,
          sub: `共 ${info.total_pages} 页，一键梳理可同步产出整理稿、逐页讲稿与知识点`,
          actionKind: "open_deck_script",
          actionLabel: "去梳理 / 审校",
          materialId: deck.id,
        });
      } else if (unaccepted > 0) {
        check2ScriptsReady = false;
        todos.push({
          key: `script-pending-${deck.id}`,
          stage: 1,
          level: "warn",
          text: `「${name}」有 ${unaccepted} 页讲稿待审校`,
          sub: `已接受 ${info.accepted_pages}/${info.total_pages} 页，接受后学生可见讲稿并支持合成配音`,
          actionKind: "open_deck_script",
          actionLabel: "审校讲稿",
          materialId: deck.id,
        });
      }
      const unvoicedAccepted = Math.max(0, info.accepted_pages - info.playable_pages);
      if (unvoicedAccepted > 0) {
        todos.push({
          key: `audio-missing-${deck.id}`,
          stage: 1,
          level: "info",
          text: `「${name}」有 ${unvoicedAccepted} 页已审讲稿尚未配音`,
          sub: "补齐配音后支持连播试听与合成讲解视频",
          actionKind: "open_deck_script",
          actionLabel: "去配音",
          materialId: deck.id,
        });
      }
    }
  }

  // Check 3: 课件视频是否过期/失败
  let check3VideosHealthy = true;
  for (const deck of readyDecks) {
    const info = videosByMaterialId?.get(deck.id);
    const liveJob = liveVideoJobsByMaterialId?.get(deck.id) ?? null;
    const vs = getDeckVideoStatus(info, liveJob);
    const name = shortName(deck.title, 22);
    if (vs.state === "failed") {
      check3VideosHealthy = false;
      todos.push({
        key: `video-failed-${deck.id}`,
        stage: 1,
        level: "danger",
        text: `「${name}」讲解视频合成失败`,
        sub: vs.error || "请前往视频面板核对原因并重新合成",
        actionKind: "open_deck_video",
        actionLabel: "处理视频",
        materialId: deck.id,
      });
    } else if (vs.state === "stale") {
      check3VideosHealthy = false;
      todos.push({
        key: `video-stale-${deck.id}`,
        stage: 1,
        level: "warn",
        text: `「${name}」讲解视频已过期`,
        sub: "讲稿或配音有更新，重新合成即可同步最新内容",
        actionKind: "open_deck_video",
        actionLabel: "更新视频",
        materialId: deck.id,
      });
    }
  }

  // Check 4: 本章知识点及无题知识点检测
  const totalKps = chapterPoints.length;
  const zeroQuestionKps = chapterPoints.filter((pt) => pt.question_count === 0);
  const check4KpsReady = totalKps > 0 && zeroQuestionKps.length === 0;
  if (totalKps === 0) {
    todos.push({
      key: "kps-empty",
      stage: 1,
      level: "warn",
      text: "本章尚未建立知识点",
      sub: "知识点用于驱动智能练习抽题与随堂小测推荐",
      actionKind: "manage_kps",
      actionLabel: "管理知识点",
    });
  } else if (zeroQuestionKps.length === 1) {
    todos.push({
      key: `kp-zero-${zeroQuestionKps[0].id}`,
      stage: 1,
      level: "warn",
      text: `知识点「${cleanGraphLabel(zeroQuestionKps[0].title)}」暂无可用题`,
      sub: "建议补充至少 2 道题以支撑练习与测验",
      actionKind: "manage_kps_zero",
      actionLabel: "查看知识点",
    });
  } else if (zeroQuestionKps.length > 1) {
    const names = zeroQuestionKps
      .slice(0, 3)
      .map((k) => cleanGraphLabel(k.title))
      .join("、");
    todos.push({
      key: "kps-zero-multi",
      stage: 1,
      level: "warn",
      text: `有 ${zeroQuestionKps.length} 个知识点暂无可用题`,
      sub: `${names}${zeroQuestionKps.length > 3 ? " 等" : ""}`,
      actionKind: "manage_kps_zero",
      actionLabel: "查看知识点",
    });
  }

  // Stage 2: 练习与测验
  const practices = activities.filter((a) => a.kind === "practice");
  const assessments = activities.filter((a) => a.kind === "assessment");
  const publishedPractices = practices.filter((a) => a.published !== false);
  const publishedAssessments = assessments.filter((a) => a.published !== false);
  const draftActivities = activities.filter(
    (a) =>
      (a.kind === "practice" || a.kind === "assessment") &&
      a.published === false,
  );

  // Check 5: 练习是否已发布（及草稿未发布检测）
  const check5PracticesReady =
    publishedPractices.length > 0 && draftActivities.length === 0;
  if (publishedPractices.length === 0) {
    todos.push({
      key: "practices-empty",
      stage: 2,
      level: "warn",
      text: "本章暂无已发布的练习",
      sub: "练习是学生获取过程星级的主要任务",
      actionKind: "create_practice",
      actionLabel: "新建练习",
    });
  }
  for (const draft of draftActivities) {
    todos.push({
      key: `activity-draft-${draft.id}`,
      stage: 2,
      level: "warn",
      text: `「${shortName(draft.title, 24)}」仍为草稿状态`,
      sub: "发布后对学生可见，并计入本章星级规则",
      actionKind: "publish_activity",
      actionLabel: "立即发布",
      activityId: draft.id,
    });
  }

  // Check 6: 章节测验是否已发布
  const check6AssessmentReady = publishedAssessments.length > 0;
  if (!check6AssessmentReady) {
    todos.push({
      key: "assessment-empty",
      stage: 2,
      level: "info",
      text: "尚未布置已发布的章末测验",
      sub: "未布置测验时，学生达星级门槛即自动通关",
      actionKind: "create_assessment",
      actionLabel: "新建测验",
    });
  }

  // Stage 3: 门槛与安排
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

  // Check 7: 星级门槛是否超出必做满星上限
  const check7ThresholdOk = requiredCount > 0 && !thresholdOutOfRange;
  if (requiredCount === 0) {
    todos.push({
      key: "threshold-no-required",
      stage: 3,
      level: "warn",
      text: "当前未设置必做计星任务",
      sub: "章节星级门槛按必做任务数动态计算",
      actionKind: "adjust_threshold",
      actionLabel: "调整门槛",
    });
  } else if (thresholdOutOfRange) {
    todos.push({
      key: "threshold-exceeds",
      stage: 3,
      level: "danger",
      text: `星级门槛（${savedThreshold}★）超出必做满星上限（${maxStars}★）`,
      sub: `目前按 ${maxStars}★ 生效，建议重新设定合适档位`,
      actionKind: "adjust_threshold",
      actionLabel: "调整门槛",
    });
  }

  // Check 8: 活跃班开放安排
  let check8ReleaseOk = true;
  if (activeClassrooms.length > 0 && releasesLoaded) {
    const targetRoom = refClassroom ?? activeClassrooms[0] ?? null;
    if (targetRoom) {
      const list = releasesByClassroom.get(targetRoom.id) ?? [];
      const rel = list.find((r) => r.chapter_id === chapter.id);
      const state = chapterReleaseState(rel);
      const opened = state === "published" || state === "scheduled";
      check8ReleaseOk = opened;
      if (!opened) {
        todos.push({
          key: `release-${targetRoom.id}`,
          stage: 3,
          level: "info",
          text: `${targetRoom.name}尚未开放本章`,
          sub:
            state === "paused"
              ? "该班当前已暂停开放本章"
              : "备课就绪后可在章节安排中立即开放或定时开放",
          actionKind: "open_release",
          actionLabel: "去章节安排",
        });
      }
    }
  }

  const stageDefs: {
    key: 1 | 2 | 3;
    label: string;
    checks: boolean[];
  }[] = [
    {
      key: 1,
      label: "资料与知识",
      checks: [
        check1DecksReady,
        check2ScriptsReady,
        check3VideosHealthy,
        check4KpsReady,
      ],
    },
    {
      key: 2,
      label: "练习与测验",
      checks: [check5PracticesReady, check6AssessmentReady],
    },
    {
      key: 3,
      label: "门槛与安排",
      checks: [check7ThresholdOk, check8ReleaseOk],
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

  const stages: ChapterPrepStage[] = stageDefs.map((s) => {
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
  });

  const allChecks = stageDefs.flatMap((s) => s.checks);
  const doneCount = allChecks.filter(Boolean).length;
  const totalCount = allChecks.length;
  const percent =
    totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const todoCount = todos.filter((t) => t.level !== "info").length;

  return {
    percent,
    doneCount,
    totalCount,
    todoCount,
    warningCount: todoCount,
    todos,
    stages,
    deckCount: decks.length,
    practiceCount: practices.length,
    assessmentCount: assessments.length,
    zeroQuestionKpCount: zeroQuestionKps.length,
    thresholdOutOfRange,
    requiredCount,
    optionalCount,
    maxStars,
    effectiveThreshold,
    savedThreshold,
    thresholdTierLabel,
  };
}
