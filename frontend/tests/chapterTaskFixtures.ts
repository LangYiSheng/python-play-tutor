import type {
  BossSummary,
  ChapterTask,
  TaskChapter,
} from "../src/shared/chapterTasks";

export function makeBossSummary(
  overrides: Partial<BossSummary> = {},
): BossSummary {
  return {
    total: 0,
    submitted: 0,
    graded: 0,
    attention: 0,
    reopened: 0,
    ...overrides,
  };
}

export function makeChapterTask(
  overrides: Partial<ChapterTask> & Pick<ChapterTask, "id" | "title" | "kind">,
): ChapterTask {
  const isBoss =
    overrides.kind === "assessment" || overrides.task_role === "boss";
  const required = overrides.required ?? true;
  const task_role =
    overrides.task_role ??
    (isBoss ? "boss" : required ? "required" : "optional");
  return {
    task_role,
    required,
    stars: isBoss ? null : 0,
    max_stars: isBoss ? null : 3,
    completed: false,
    locked: false,
    lock_reason: null,
    current: 0,
    total: isBoss ? 1 : 2,
    unit: overrides.kind === "reading" ? "页" : isBoss ? "份" : "题",
    ...overrides,
  };
}

export function makeTaskChapter(
  overrides: Partial<TaskChapter> &
    Pick<TaskChapter, "id" | "title" | "order_index">,
): TaskChapter {
  const tasks = overrides.tasks ?? [];
  const bossTasks = tasks.filter(
    (task) => task.kind === "assessment" || task.task_role === "boss",
  );
  const starTasks = tasks.filter(
    (task) => task.kind !== "assessment" && task.task_role !== "boss",
  );
  const mainlineTasks = starTasks.filter(
    (task) =>
      task.task_role === "required" ||
      (task.task_role !== "optional" && task.required),
  );
  const optionalTasks = starTasks.filter(
    (task) => !mainlineTasks.includes(task),
  );
  const earnedStars =
    overrides.earned_stars ??
    starTasks.reduce(
      (sum, task) => sum + (typeof task.stars === "number" ? task.stars : 0),
      0,
    );
  const requiredMaxStars =
    overrides.required_max_stars ??
    mainlineTasks.reduce(
      (sum, task) =>
        sum + (typeof task.max_stars === "number" ? task.max_stars : 3),
      0,
    );
  const totalMaxStars =
    overrides.total_max_stars ??
    starTasks.reduce(
      (sum, task) =>
        sum + (typeof task.max_stars === "number" ? task.max_stars : 3),
      0,
    );
  const thresholdStars = overrides.threshold_stars ?? mainlineTasks.length * 2;
  const bossUnlocked =
    overrides.boss_unlocked ?? earnedStars >= thresholdStars;
  const bossCompleted =
    overrides.boss_completed ??
    (bossTasks.length === 0 ||
      bossTasks.every((task) => task.completed && !task.reopened));
  const chapterCleared =
    overrides.chapter_cleared ?? Boolean(overrides.completed ?? false);
  const bossSummary =
    overrides.boss_summary ??
    makeBossSummary({
      total: bossTasks.length,
      submitted: bossTasks.filter((task) => task.handed_in || task.completed)
        .length,
      graded: bossTasks.filter(
        (task) => task.completed || task.grading_status === "graded",
      ).length,
      attention: bossTasks.filter((task) => task.grading_status === "attention")
        .length,
      reopened: bossTasks.filter((task) => task.reopened).length,
    });

  return {
    ...overrides,
    completed: overrides.completed ?? chapterCleared,
    earned_stars: earnedStars,
    threshold_stars: thresholdStars,
    required_max_stars: requiredMaxStars,
    total_max_stars: totalMaxStars,
    required_count: overrides.required_count ?? mainlineTasks.length,
    optional_count: overrides.optional_count ?? optionalTasks.length,
    boss_unlocked: bossUnlocked,
    boss_completed: bossCompleted,
    chapter_cleared: chapterCleared,
    boss_summary: bossSummary,
    tasks,
  };
}
