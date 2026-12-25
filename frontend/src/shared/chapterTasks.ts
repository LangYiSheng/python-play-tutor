import type { Npc } from "./types";
import {
  stageDirections,
  stageGreeting,
  pickRoleAllDoneGreeting,
  pickRoleEmptyGreeting,
  pickRoleFarewellChapterComplete,
  pickRoleFarewellPaused,
  pickRoleFarewellTaskDone,
  pickRoleFarewellUnlockNext,
  pickRoleLockedGreeting,
  pickRoleReadyGreeting,
  type CopyContext,
} from "./dialogueCopy";

export type TaskKind = "reading" | "objective" | "programming" | "assessment";
export type TaskRole = "required" | "optional" | "boss";

export interface TaskRoundSummary {
  round_id: string;
  round_no: number;
  status: "in_progress" | "completed" | "abandoned";
  correct_count: number;
  total_count: number;
  wrong_count: number;
  can_weak_recovery: boolean;
  repairable_count: number;
}

export interface ChapterTask {
  id: string;
  material_id?: number | null;
  activity_id?: string | null;
  title: string;
  kind: TaskKind;
  task_role?: TaskRole;
  required: boolean;
  practice_mode?: "fixed" | "knowledge";
  stars: number | null;
  max_stars: number | null;
  next_star_hint?: string | null;
  inline_exercise_total?: number;
  inline_exercise_answered?: number;
  inline_exercise_correct?: number;
  round_summary?: TaskRoundSummary | null;
  rule?: {
    scope?: "all" | "range" | "count";
    start_page?: number;
    end_page?: number;
    count?: number;
    minimum_seconds?: number;
  };
  completed: boolean;
  locked: boolean;
  lock_reason: string | null;
  draft_preview?: boolean;
  demo_bypassed?: boolean;
  handed_in?: boolean;
  reopened?: boolean;
  pending_amendment_count?: number;
  grading_status?: "grading" | "attention" | "graded" | null;
  score?: number | null;
  current: number;
  total: number;
  unit: string;
  visited_pages?: number[];
  visited_page_ids?: number[];
}

export interface BossSummary {
  total: number;
  submitted: number;
  graded: number;
  attention: number;
  reopened: number;
}

export interface NextStarRecommendation {
  task_id: string;
  npc_key: string;
  text: string;
}

export interface TaskChapter {
  id: number;
  title: string;
  order_index: number;
  completed: boolean;
  earned_stars: number;
  threshold_stars: number;
  required_max_stars: number;
  total_max_stars: number;
  required_count: number;
  optional_count: number;
  boss_unlocked: boolean;
  boss_completed: boolean;
  chapter_cleared: boolean;
  boss_summary: BossSummary;
  next_star_recommendation?: NextStarRecommendation | null;
  tasks: ChapterTask[];
}

export interface ChapterStarSummary {
  earned: number;
  threshold: number;
  requiredMax: number;
  totalMax: number;
  extraStars: number;
  requiredCount: number;
  optionalCount: number;
  bossTotal: number;
  bossUnlocked: boolean;
  bossCompleted: boolean;
  bossReopened: number;
  bossPendingGrading: boolean;
  chapterCleared: boolean;
}

export function isBossTask(task: Pick<ChapterTask, "kind" | "task_role">): boolean {
  return task.kind === "assessment" || task.task_role === "boss";
}

export function isStarTask(task: Pick<ChapterTask, "kind" | "task_role">): boolean {
  return !isBossTask(task);
}

export function isMainlineTask(
  task: Pick<ChapterTask, "kind" | "task_role" | "required">,
): boolean {
  if (!isStarTask(task)) return false;
  if (task.task_role === "required") return true;
  if (task.task_role === "optional") return false;
  return Boolean(task.required);
}

export function isSideTask(
  task: Pick<ChapterTask, "kind" | "task_role" | "required">,
): boolean {
  return isStarTask(task) && !isMainlineTask(task);
}

export function taskRoleBadge(
  task: Pick<ChapterTask, "kind" | "task_role" | "required">,
): string {
  if (isBossTask(task)) return "章节考试";
  return isMainlineTask(task) ? "主线" : "支线";
}

export function taskStars(task: ChapterTask): number {
  if (isBossTask(task)) return 0;
  if (typeof task.stars === "number" && Number.isFinite(task.stars)) {
    const max =
      typeof task.max_stars === "number" && Number.isFinite(task.max_stars)
        ? task.max_stars
        : 3;
    return Math.max(0, Math.min(max, Math.floor(task.stars)));
  }
  return 0;
}

export function formatStarsText(stars: number | null | undefined, max = 3): string {
  const m = Math.max(1, Math.min(5, Math.floor(max || 3)));
  const s = Math.max(0, Math.min(m, Math.floor(stars ?? 0)));
  return `${"★".repeat(s)}${"☆".repeat(m - s)}`;
}

export function chapterStarSummary(chapter?: TaskChapter): ChapterStarSummary | null {
  if (!chapter) return null;
  const earned =
    typeof chapter.earned_stars === "number" && Number.isFinite(chapter.earned_stars)
      ? Math.max(0, Math.floor(chapter.earned_stars))
      : 0;
  const threshold =
    typeof chapter.threshold_stars === "number" && Number.isFinite(chapter.threshold_stars)
      ? Math.max(0, Math.floor(chapter.threshold_stars))
      : 0;
  const requiredMax =
    typeof chapter.required_max_stars === "number" && Number.isFinite(chapter.required_max_stars)
      ? Math.max(0, Math.floor(chapter.required_max_stars))
      : 0;
  const totalMax =
    typeof chapter.total_max_stars === "number" && Number.isFinite(chapter.total_max_stars)
      ? Math.max(0, Math.floor(chapter.total_max_stars))
      : 0;
  const requiredCount =
    typeof chapter.required_count === "number" && Number.isFinite(chapter.required_count)
      ? Math.max(0, Math.floor(chapter.required_count))
      : 0;
  const optionalCount =
    typeof chapter.optional_count === "number" && Number.isFinite(chapter.optional_count)
      ? Math.max(0, Math.floor(chapter.optional_count))
      : 0;
  const extraStars = Math.max(0, earned - threshold);
  const bossSummary = chapter.boss_summary;
  const bossTotal =
    typeof bossSummary?.total === "number" && Number.isFinite(bossSummary.total)
      ? Math.max(0, Math.floor(bossSummary.total))
      : 0;
  const bossReopened =
    typeof bossSummary?.reopened === "number" && Number.isFinite(bossSummary.reopened)
      ? Math.max(0, Math.floor(bossSummary.reopened))
      : 0;
  const bossUnlocked = Boolean(chapter.boss_unlocked);
  const bossCompleted = Boolean(chapter.boss_completed);
  const bossPendingGrading =
    bossReopened === 0 &&
    Boolean(
      bossSummary &&
        (bossSummary.submitted > bossSummary.graded || bossSummary.attention > 0),
    );
  const chapterCleared = Boolean(chapter.chapter_cleared);

  return {
    earned,
    threshold,
    requiredMax,
    totalMax,
    extraStars,
    requiredCount,
    optionalCount,
    bossTotal,
    bossUnlocked,
    bossCompleted,
    bossReopened,
    bossPendingGrading,
    chapterCleared,
  };
}

export function requiredProgress(chapter?: TaskChapter) {
  const summary = chapterStarSummary(chapter);
  if (!summary) return null;
  if (summary.threshold > 0) {
    return {
      done: Math.min(summary.earned, summary.threshold),
      total: summary.threshold,
      earned: summary.earned,
      extraStars: summary.extraStars,
    };
  }
  const bossTasks = chapter?.tasks.filter(isBossTask) ?? [];
  if (bossTasks.length > 0) {
    return {
      done: bossTasks.filter((t) => t.completed && !t.reopened).length,
      total: bossTasks.length,
      earned: summary.earned,
      extraStars: summary.extraStars,
    };
  }
  return { done: 0, total: 0, earned: summary.earned, extraStars: 0 };
}

export const taskRoles = {
  reading: { key: "librarian", name: "图书管理员", label: "学习资料", goal: "阅读课件拿星", actionLabel: "去阅读" },
  objective: { key: "professor", name: "教授", label: "客观题练习", goal: "刷客观题拿星", actionLabel: "去练习" },
  programming: { key: "coach", name: "编程教练", label: "编程题练习", goal: "写代码拿星", actionLabel: "去编程" },
  assessment: { key: "mayor", name: "镇长", label: "章节考试", goal: "挑战章节考试", actionLabel: "去考试" },
} as const;

export const taskKinds = Object.keys(taskRoles) as TaskKind[];

export function chapterRequirements(chapter?: TaskChapter) {
  const summary = chapterStarSummary(chapter);
  if (!summary || !chapter) {
    return {
      completed: false,
      bossUnlocked: false,
      earnedStars: 0,
      thresholdStars: 0,
      kinds: [] as TaskKind[],
      summary: "",
    };
  }
  if (summary.bossReopened > 0) {
    return {
      completed: false,
      bossUnlocked: true,
      earnedStars: summary.earned,
      thresholdStars: summary.threshold,
      kinds: ["assessment"] as TaskKind[],
      summary: "章节考试更新题待补答",
    };
  }
  const completed = summary.chapterCleared;
  const kinds: TaskKind[] = [];
  if (!summary.bossUnlocked) {
    for (const kind of ["reading", "objective", "programming"] as const) {
      if (
        chapter.tasks.some(
          (task) => task.kind === kind && taskStars(task) < (task.max_stars ?? 3),
        )
      ) {
        kinds.push(kind);
      }
    }
  } else if (summary.bossTotal > 0 && !summary.bossCompleted) {
    kinds.push("assessment");
  }
  let text = "";
  if (!completed) {
    if (!summary.bossUnlocked && summary.threshold > summary.earned) {
      text = `再集 ${summary.threshold - summary.earned} 颗星解锁${summary.bossTotal > 0 ? "章节考试" : "下一章"}`;
    } else if (summary.bossTotal > 0 && !summary.bossCompleted) {
      text = summary.bossPendingGrading ? "等待章节考试批改" : "章节考试";
    }
  }
  return {
    completed,
    bossUnlocked: summary.bossUnlocked,
    earnedStars: summary.earned,
    thresholdStars: summary.threshold,
    kinds,
    summary: text,
  };
}

type RoleNames = readonly Pick<Npc, "key" | "name">[];

const COMPANION_ROLE_SHORT_NAMES: Record<TaskKind, string> = {
  reading: "馆长",
  objective: "教授",
  programming: "教练",
  assessment: "镇长",
};

export function taskRoleName(kind: TaskKind, npcs: RoleNames = []) {
  const role = taskRoles[kind];
  return npcs.find((npc) => npc.key === role.key)?.name || role.name;
}

export function companionRoleName(kind: TaskKind, npcs: RoleNames = []): string {
  const role = taskRoles[kind];
  const configured = npcs.find((npc) => npc.key === role.key)?.name?.trim();
  if (configured && configured !== role.name) {
    return configured;
  }
  return COMPANION_ROLE_SHORT_NAMES[kind];
}

export function hasInlineReadingRetry(task?: ChapterTask): boolean {
  if (!task || task.kind !== "reading") return false;
  const total = task.inline_exercise_total ?? 0;
  if (total <= 0) return false;
  const answered = task.inline_exercise_answered ?? 0;
  const correct = task.inline_exercise_correct ?? 0;
  return answered > correct;
}

export function companionGoalText(
  kind: TaskKind,
  options: {
    npcs?: RoleNames;
    task?: ChapterTask;
    pendingAmendmentCount?: number;
    pendingGrading?: boolean;
  } = {},
): string {
  const who = companionRoleName(kind, options.npcs);
  if (kind === "reading") {
    const task = options.task;
    if (task && hasInlineReadingRetry(task)) {
      return taskStars(task) === 2 && task.inline_exercise_answered === task.inline_exercise_total
        ? `${who}留了随堂小测，改对就能满星`
        : `去图书馆找${who}，继续阅读并订正随堂小测`;
    }
    return `${who}在图书馆等你，读课件可拿星`;
  }
  if (kind === "objective") {
    return `${who}在练习屋等你，做练习拿星星`;
  }
  if (kind === "programming") {
    return `${who}在编程实验室等你，写代码拿星星`;
  }
  if (options.pendingAmendmentCount !== undefined) {
    return options.pendingAmendmentCount > 0
      ? `${who}更新了 ${options.pendingAmendmentCount} 道题，回来补完吧`
      : `${who}更新了测验，回来补完吧`;
  }
  if (options.pendingGrading) {
    return `${who}正在批阅测验，稍候查看结果`;
  }
  return `${who}备好了章节测验，随时可考`;
}

export function companionChapterClearedText(options: {
  nextChapterOrder?: number | null;
  isEarlierChapter?: boolean;
  noRequired?: boolean;
  noOpenChapters?: boolean;
} = {}): string {
  if (options.noOpenChapters) {
    return "老师还没开放章节，先在镇里逛逛吧";
  }
  if (options.nextChapterOrder != null) {
    return options.isEarlierChapter
      ? `第 ${options.nextChapterOrder} 章还有任务，去广场看看吧`
      : `第 ${options.nextChapterOrder} 章已开放，去广场出发吧`;
  }
  if (options.noRequired) {
    return "本章暂无主线，随时可去训练场巩固";
  }
  return "本章已通关，随时可去训练场巩固";
}

export function npcKeyToTaskKind(npcKey: string): TaskKind | null {
  return taskKinds.find((kind) => taskRoles[kind].key === npcKey) ?? null;
}

export interface ChapterGoalItem {
  id: string;
  chapter: TaskChapter;
  kind: TaskKind;
  target: string;
  title: string;
  priority?: "amendment" | "boss" | "star";
  taskId?: string;
  pendingAmendmentCount?: number;
}

export function chapterGoals(
  chapters: TaskChapter[],
  npcs: RoleNames = [],
): ChapterGoalItem[] {
  return chapters.flatMap((chapter) => {
    const summary = chapterStarSummary(chapter);
    if (!summary) return [];

    // 1. Reopened Boss assessment always takes top priority.
    const reopenedBoss = chapter.tasks.filter(
      (task) => isBossTask(task) && task.reopened,
    );
    if (reopenedBoss.length > 0) {
      const pendingCount = reopenedBoss.reduce(
        (sum, t) => sum + Math.max(0, t.pending_amendment_count ?? 0),
        0,
      );
      return [
        {
          id: `${chapter.id}:assessment:reopened`,
          chapter,
          kind: "assessment" as const,
          target: taskRoles.assessment.key,
          title: companionGoalText("assessment", {
            npcs,
            pendingAmendmentCount: pendingCount,
          }),
          priority: "amendment" as const,
          taskId: reopenedBoss[0]!.id,
          pendingAmendmentCount: pendingCount,
        },
      ];
    }

    const items: ChapterGoalItem[] = [];

    // 2. Boss unlocked & ready to challenge.
    const readyBoss = chapter.tasks.filter(
      (task) =>
        isBossTask(task) &&
        !task.completed &&
        !task.handed_in &&
        (!task.locked || summary.bossUnlocked),
    );
    if (readyBoss.length > 0 && (summary.bossUnlocked || readyBoss.some(t => t.demo_bypassed))) {
      items.push({
        id: `${chapter.id}:assessment`,
        chapter,
        kind: "assessment",
        target: taskRoles.assessment.key,
        title: companionGoalText("assessment", { npcs }),
        priority: "boss",
        taskId: readyBoss[0]!.id,
      });
    }

    // 3. Star gathering recommendations (never locked by reading!).
    if (!summary.bossUnlocked) {
      const rec = chapter.next_star_recommendation;
      const seenKinds = new Set<TaskKind>();
      if (rec) {
        const recKind = npcKeyToTaskKind(rec.npc_key);
        if (recKind) {
          seenKinds.add(recKind);
          const recTask = chapter.tasks.find((task) => task.id === rec.task_id);
          items.push({
            id: `${chapter.id}:rec:${rec.task_id}`,
            chapter,
            kind: recKind,
            target: taskRoles[recKind].key,
            title: companionGoalText(recKind, { npcs, task: recTask }),
            priority: "star",
            taskId: rec.task_id,
          });
        }
      }
      for (const kind of ["reading", "objective", "programming"] as const) {
        if (seenKinds.has(kind)) continue;
        const candidates = chapter.tasks.filter(
          (task) =>
            task.kind === kind && taskStars(task) < (task.max_stars ?? 3),
        );
        if (!candidates.length) continue;
        const nextTask =
          candidates.find((t) => isMainlineTask(t) && taskStars(t) < 2) ??
          candidates.find((t) => isMainlineTask(t)) ??
          candidates[0]!;
        const role = taskRoles[kind];
        items.push({
          id: `${chapter.id}:${kind}`,
          chapter,
          kind,
          target: role.key,
          title: companionGoalText(kind, { npcs, task: nextTask }),
          priority: "star",
          taskId: nextTask.id,
        });
      }
    }

    return items;
  });
}

export function taskProgress(task: ChapterTask): string {
  if (isBossTask(task)) {
    if (task.reopened) {
      const count = task.pending_amendment_count ?? 0;
      return count > 0 ? `有 ${count} 道题更新，请补答` : "测验题已更新，请补答";
    }
    if (task.completed) {
      return typeof task.score === "number" ? `已通过 · ${task.score} 分` : "已完成";
    }
    if (task.handed_in) {
      return task.grading_status === "attention"
        ? "已交卷，等待老师核查"
        : "已交卷，正在批改";
    }
    if (task.locked) return task.lock_reason || "星数达到门槛后解锁";
    return "可参加考核";
  }

  const stars = taskStars(task);
  const maxStars = task.max_stars ?? 3;
  if (stars >= maxStars) return "已满星";
  if (task.next_star_hint) return task.next_star_hint;
  if (task.kind === "reading" && task.total > 0) {
    return `${task.current} / ${task.total} ${task.unit}`;
  }
  if (task.round_summary) {
    const rs = task.round_summary;
    if (rs.status === "in_progress") {
      return `第 ${rs.round_no} 轮进行中`;
    }
    if (rs.can_weak_recovery && rs.repairable_count > 0) {
      return `可薄弱点补星（${rs.repairable_count} 题可修复）`;
    }
  }
  if (task.total > 0) return `${task.current} / ${task.total} ${task.unit}`;
  return stars > 0 ? `已获 ${stars} 星` : "待探索";
}

export function readingRequirement(task: ChapterTask): string {
  const rule = task.rule;
  if (task.kind !== "reading") return "";
  const pages =
    rule?.scope === "range"
      ? `第 ${rule.start_page} 至 ${rule.end_page} 页`
      : rule?.scope === "count"
        ? `任意 ${rule.count} 个不同页`
        : rule?.scope === "all" || (!rule?.minimum_seconds && task.unit === "页")
          ? "整份阅读"
          : "";
  const inlineHint =
    (task.inline_exercise_total ?? 0) > 0
      ? `含 ${task.inline_exercise_total} 题随堂小测`
      : "";
  return [
    pages,
    rule?.minimum_seconds ? `累计 ${rule.minimum_seconds} 秒` : "",
    inlineHint,
  ]
    .filter(Boolean)
    .join("，");
}

export function greeting(
  chapters: TaskChapter[],
  kind: TaskKind,
  ctx: CopyContext = {},
) {
  const groups = chapters
    .map((chapter) => ({
      chapter,
      tasks: chapter.tasks.filter((t) => t.kind === kind),
    }))
    .filter((group) => group.tasks.length);
  const tasks = groups.flatMap((group) => group.tasks);
  if (ctx.stage && chapters[0]) {
    const directions = stageDirections(chapters[0].title, ctx);
    const hasOpenTask =
      kind === "objective" || kind === "programming"
        ? true
        : kind === "assessment"
          ? tasks.some((task) => !task.locked || task.reopened)
          : tasks.length > 0;
    const text =
      ctx.stage.chapterCompleted && (ctx.stage.bossReopenedCount ?? 0) === 0
        ? directions
        : stageGreeting(kind, tasks, ctx) + (directions ? ` ${directions}` : "");
    return {
      text,
      open: hasOpenTask,
      hasTasks: tasks.length > 0,
    };
  }
  if (!tasks.length) {
    return {
      text: pickRoleEmptyGreeting(kind, ctx),
      open: kind === "objective" || (kind === "programming" && chapters.length > 0),
      hasTasks: false,
    };
  }
  if (kind === "assessment" && tasks.every((t) => t.locked && !t.reopened)) {
    const { chapter, tasks: first } = groups[0]!;
    return {
      text: pickRoleLockedGreeting(
        kind,
        chapter.title,
        first[0]!.lock_reason || "本章星数尚未达到门槛",
        ctx,
      ),
      open: false,
      hasTasks: true,
    };
  }
  const allDone =
    kind === "assessment"
      ? tasks.every((t) => t.completed && !t.reopened)
      : tasks.every((t) => taskStars(t) >= (t.max_stars ?? 3));
  return {
    text: allDone
      ? pickRoleAllDoneGreeting(kind, ctx)
      : pickRoleReadyGreeting(kind, ctx),
    open: true,
    hasTasks: true,
  };
}

/** 问候时看本章已结算的客观练习，告别时只认本次访问中新完成的轮次。 */
export function completedObjectiveTask(
  chapter: TaskChapter | undefined,
  visit?: { before: TaskChapter[]; activityId?: string },
) {
  const previous = visit?.before.find((item) => item.id === chapter?.id);
  return chapter?.tasks.find((task) => {
    if (task.kind !== "objective" || task.draft_preview || task.locked) return false;
    const round = task.round_summary;
    // completed 和星级反映历史最佳成绩，不能用来判断正在重做的这一轮。
    if (round?.status !== "completed") return false;
    if (!visit) return true;
    if (visit.activityId && task.activity_id !== visit.activityId) return false;
    const old = previous?.tasks.find((item) => item.id === task.id);
    return !!old && (old.round_summary?.status !== "completed" || old.round_summary.round_id !== round.round_id);
  });
}

export function farewell(
  before: TaskChapter[],
  after: TaskChapter[],
  kind: TaskKind,
  npcs: RoleNames = [],
  ctx: CopyContext & { completedObjectiveTitle?: string } = {},
) {
  const starGains = after.flatMap((chapter) => {
    const old = before.find((c) => c.id === chapter.id);
    if (!old) return [];
    const improved = chapter.tasks.filter((task) => {
      if (task.kind !== kind) return false;
      const prev = old.tasks.find((o) => o.id === task.id);
      if (!prev) return false;
      if (isBossTask(task)) {
        return (task.completed && !prev.completed) || (prev.reopened && !task.reopened);
      }
      return taskStars(task) > taskStars(prev);
    });
    return improved.length ? [{ chapter, old, improved }] : [];
  });

  if (ctx.stage && after[0]) {
    const directions = stageDirections(after[0].title, ctx);
    const prevSummary = chapterStarSummary(before[0]);
    const nextSummary = chapterStarSummary(after[0]);
    if (ctx.stage.chapterCompleted && (ctx.stage.bossReopenedCount ?? 0) === 0) {
      return directions;
    }
    const bossNewlyUnlocked = Boolean(
      prevSummary &&
        nextSummary &&
        !prevSummary.bossUnlocked &&
        nextSummary.bossUnlocked &&
        nextSummary.bossTotal > 0,
    );
    const firstGain = starGains[0]?.improved[0];
    let opening: string;
    if (firstGain) {
      opening = isBossTask(firstGain)
        ? `《${firstGain.title}》已经提交归档啦。`
        : `《${firstGain.title}》升至 ${formatStarsText(taskStars(firstGain), firstGain.max_stars ?? 3)}！`;
    } else if (ctx.completedObjectiveTitle) {
      opening = `《${ctx.completedObjectiveTitle}》这一轮答完了。`;
    } else {
      const hasRemaining = after[0].tasks.some((task) =>
        task.kind === kind &&
        (isBossTask(task)
          ? !task.completed || task.reopened
          : taskStars(task) < (task.max_stars ?? 3)),
      );
      opening = pickRoleFarewellPaused(kind, hasRemaining, ctx);
    }
    const unlockNote = bossNewlyUnlocked
      ? `本章星数已达门槛，可以去找${taskRoleName("assessment", npcs)}挑战考核了！`
      : "";
    return [opening, unlockNote, directions].filter(Boolean).join(" ");
  }

  const complete = starGains.find(({ chapter, old }) => {
    const prev = chapterStarSummary(old);
    const next = chapterStarSummary(chapter);
    return Boolean(next?.chapterCleared && !prev?.chapterCleared);
  });
  if (complete) {
    return pickRoleFarewellChapterComplete(kind, complete.chapter.title, ctx);
  }
  const unlockedBoss = after.some((chapter) => {
    const old = before.find((c) => c.id === chapter.id);
    if (!old) return false;
    const prev = chapterStarSummary(old);
    const next = chapterStarSummary(chapter);
    return Boolean(next?.bossUnlocked && !prev?.bossUnlocked && next.bossTotal > 0);
  });
  if (unlockedBoss) {
    return pickRoleFarewellUnlockNext(
      kind,
      taskRoleName("assessment", npcs),
      ctx,
    );
  }
  if (starGains.length) {
    return pickRoleFarewellTaskDone(kind, starGains[0]!.improved[0]!.title, ctx);
  }
  if (ctx.completedObjectiveTitle) return `《${ctx.completedObjectiveTitle}》这一轮答完了。`;
  const hasRemaining = after.some((c) =>
    c.tasks.some(
      (t) =>
        t.kind === kind &&
        (isBossTask(t)
          ? !t.completed || t.reopened
          : taskStars(t) < (t.max_stars ?? 3)),
    ),
  );
  return pickRoleFarewellPaused(kind, hasRemaining, ctx);
}
