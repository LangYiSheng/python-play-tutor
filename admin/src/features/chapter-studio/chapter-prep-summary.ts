import { isStarCoursewareKind } from "@/features/activities/chapter-progression-card";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import type {
  Activity,
  Chapter,
  ChapterMaterialTask,
  Classroom,
  Material,
} from "@/lib/types";

export type PrepActionKind =
  | "upload_deck"
  | "manage_kps"
  | "create_practice"
  | "create_assessment"
  | "adjust_threshold"
  | "open_release";

export type PrepItemStatus = "done" | "warning" | "todo";

export interface ChapterPrepCheckItem {
  key: string;
  label: string;
  detail: string;
  status: PrepItemStatus;
  actionKind?: PrepActionKind;
  actionLabel?: string;
}

export interface ChapterPrepSummary {
  percent: number;
  doneCount: number;
  totalCount: number;
  pendingCount: number;
  warningCount: number;
  items: ChapterPrepCheckItem[];
  thresholdOutOfRange: boolean;
  requiredCount: number;
  maxStars: number;
}

export interface ChapterPrepInput {
  chapter: Chapter;
  chapterMaterials: Material[];
  materialTasks: ChapterMaterialTask[];
  chapterPoints: KnowledgePointItem[];
  activities: Activity[];
  activeClassrooms: Classroom[];
  releasesByClassroom: Map<number, ChapterRelease[]>;
  releasesLoaded: boolean;
}

export function computeChapterPrepSummary({
  chapter,
  chapterMaterials,
  materialTasks,
  chapterPoints,
  activities,
  activeClassrooms,
  releasesByClassroom,
  releasesLoaded,
}: ChapterPrepInput): ChapterPrepSummary {
  const items: ChapterPrepCheckItem[] = [];

  // 1. 教学课件 (PPT / PDF)
  const decks = chapterMaterials.filter((m) => isStarCoursewareKind(m.kind));
  const readyDecks = decks.filter((m) => m.status === "ready");
  const problemDecks = decks.filter((m) => m.status === "failed" || m.status === "missing");
  if (decks.length === 0) {
    items.push({
      key: "decks",
      label: "教学课件",
      detail: "尚未上传 PPT 或 PDF 课件",
      status: "todo",
      actionKind: "upload_deck",
      actionLabel: "上传课件",
    });
  } else if (problemDecks.length > 0) {
    items.push({
      key: "decks",
      label: "教学课件",
      detail: `共 ${decks.length} 份课件，有 ${problemDecks.length} 份解析失败或源文件缺失`,
      status: "warning",
      actionKind: "upload_deck",
      actionLabel: "上传课件",
    });
  } else if (readyDecks.length < decks.length) {
    items.push({
      key: "decks",
      label: "教学课件",
      detail: `${readyDecks.length} / ${decks.length} 份课件已就绪，其余转换中`,
      status: "warning",
    });
  } else {
    items.push({
      key: "decks",
      label: "教学课件",
      detail: `已就绪 ${readyDecks.length} 份课件`,
      status: "done",
    });
  }

  // 2. 本章知识点与题目覆盖
  const totalKps = chapterPoints.length;
  const zeroQuestionKps = chapterPoints.filter((pt) => pt.question_count === 0).length;
  if (totalKps === 0) {
    items.push({
      key: "kps",
      label: "章节知识点",
      detail: "尚未梳理知识点，可从课件 AI 抽取或手动添加",
      status: "todo",
      actionKind: "manage_kps",
      actionLabel: "管理知识点",
    });
  } else if (zeroQuestionKps > 0) {
    items.push({
      key: "kps",
      label: "章节知识点",
      detail: `共 ${totalKps} 个知识点，其中 ${zeroQuestionKps} 个暂无关联题目`,
      status: "warning",
      actionKind: "manage_kps",
      actionLabel: "管理知识点",
    });
  } else {
    items.push({
      key: "kps",
      label: "章节知识点",
      detail: `共 ${totalKps} 个知识点，均已关联题目`,
      status: "done",
    });
  }

  // 3. 练习与章节测验
  const publishedPractices = activities.filter(
    (a) => a.kind === "practice" && a.published !== false,
  );
  const publishedAssessments = activities.filter(
    (a) => a.kind === "assessment" && a.published !== false,
  );
  const draftActivities = activities.filter(
    (a) => (a.kind === "practice" || a.kind === "assessment") && a.published === false,
  );

  if (publishedPractices.length === 0 && publishedAssessments.length === 0) {
    items.push({
      key: "activities",
      label: "练习与测验",
      detail:
        draftActivities.length > 0
          ? `有 ${draftActivities.length} 项草稿尚未发布`
          : "尚未配置已发布的练习或测验",
      status: "todo",
      actionKind: "create_practice",
      actionLabel: "新建练习",
    });
  } else if (publishedPractices.length === 0) {
    items.push({
      key: "activities",
      label: "练习与测验",
      detail: `已发布 ${publishedAssessments.length} 项测验，尚无已发布练习`,
      status: "warning",
      actionKind: "create_practice",
      actionLabel: "新建练习",
    });
  } else if (publishedAssessments.length === 0) {
    items.push({
      key: "activities",
      label: "练习与测验",
      detail: `已发布 ${publishedPractices.length} 项练习，尚无章节测验`,
      status: "warning",
      actionKind: "create_assessment",
      actionLabel: "新建测验",
    });
  } else {
    items.push({
      key: "activities",
      label: "练习与测验",
      detail: `已发布 ${publishedPractices.length} 项练习、${publishedAssessments.length} 项测验`,
      status: "done",
    });
  }

  // 4. 星级门槛上限校验
  const starMaterials = materialTasks.filter((item) => isStarCoursewareKind(item.kind));
  const requiredMaterials = starMaterials.filter((item) => item.task_role === "required").length;
  const requiredPractices = publishedPractices.filter((item) => item.required !== false).length;
  const requiredCount = requiredMaterials + requiredPractices;
  const maxStars = 3 * requiredCount;
  const savedThreshold = chapter.boss_star_threshold ?? null;
  const thresholdOutOfRange = savedThreshold !== null && savedThreshold > maxStars;

  if (thresholdOutOfRange) {
    items.push({
      key: "threshold",
      label: "星级门槛",
      detail: `已设门槛（${savedThreshold}★）超过必做满星上限（${maxStars}★）`,
      status: "warning",
      actionKind: "adjust_threshold",
      actionLabel: "调整门槛",
    });
  } else {
    const effective = savedThreshold ?? 2 * requiredCount;
    items.push({
      key: "threshold",
      label: "星级门槛",
      detail:
        requiredCount === 0
          ? "当前无必做计星项，测验不设门槛"
          : `门槛 ${effective}/${maxStars}★，设置正常`,
      status: "done",
    });
  }

  // 5. 各班章节安排
  if (activeClassrooms.length > 0 && releasesLoaded) {
    let published = 0;
    let scheduled = 0;
    let paused = 0;
    for (const room of activeClassrooms) {
      const list = releasesByClassroom.get(room.id) ?? [];
      const state = chapterReleaseState(list.find((r) => r.chapter_id === chapter.id));
      if (state === "published") published += 1;
      else if (state === "scheduled") scheduled += 1;
      else if (state === "paused") paused += 1;
    }

    if (published > 0 || scheduled > 0) {
      const parts: string[] = [];
      if (published > 0) parts.push(`${published} 个班已开放`);
      if (scheduled > 0) parts.push(`${scheduled} 个班定时开放`);
      if (paused > 0) parts.push(`${paused} 个班已暂停`);
      const unopen = activeClassrooms.length - published - scheduled - paused;
      if (unopen > 0) parts.push(`${unopen} 个班未开放`);
      items.push({
        key: "release",
        label: "班级开放安排",
        detail: parts.join(" · "),
        status: paused > 0 ? "warning" : "done",
        ...(paused > 0 || unopen > 0
          ? { actionKind: "open_release" as const, actionLabel: "去章节安排" }
          : {}),
      });
    } else {
      items.push({
        key: "release",
        label: "班级开放安排",
        detail:
          paused > 0
            ? `${paused} 个班级已暂停，暂无开放班级`
            : `全部 ${activeClassrooms.length} 个班级均未开放`,
        status: "todo",
        actionKind: "open_release",
        actionLabel: "去章节安排",
      });
    }
  }

  const doneCount = items.filter((item) => item.status === "done").length;
  const totalCount = items.length;
  const percent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const pendingCount = items.filter((item) => item.status !== "done").length;
  const warningCount = items.filter((item) => item.status === "warning").length;

  return {
    percent,
    doneCount,
    totalCount,
    pendingCount,
    warningCount,
    items,
    thresholdOutOfRange,
    requiredCount,
    maxStars,
  };
}
