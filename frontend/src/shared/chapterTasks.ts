import type {Npc} from "./types";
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
export interface ChapterTask {
  id: string;
  material_id?: number;
  activity_id?: string;
  title: string;
  kind: TaskKind;
  required: boolean;
  rule?: {scope?: "all" | "range" | "count"; start_page?:number; end_page?:number; count?:number; minimum_seconds?:number; segments?: {start_seconds:number; end_seconds:number; label:string}[]};
  completed: boolean;
  locked: boolean;
  lock_reason: string | null;
  draft_preview?: boolean;
  demo_bypassed?: boolean;
  handed_in?: boolean;
  grading_status?: 'grading' | 'attention' | 'graded' | null;
  current: number;
  total: number;
  unit: string;
  visited_pages?: number[];
  visited_page_ids?: number[];
}
export interface TaskChapter {
  id: number;
  title: string;
  order_index: number;
  completed: boolean;
  preview_only?: boolean;
  tasks: ChapterTask[];
}
export function requiredProgress(chapter?: TaskChapter) {
  if (!chapter) return null;
  const required = chapter.tasks.filter(task => task.required);
  return { done: required.filter(task => task.completed).length, total: required.length };
}
export const taskRoles = {
  reading: { key: "librarian", name: "图书管理员", label: "学习资料", goal: "阅读必读资料" },
  objective: { key: "professor", name: "教授", label: "客观题练习", goal: "完成客观题练习" },
  programming: { key: "coach", name: "练习场教练", label: "编程题练习", goal: "完成编程题练习" },
  assessment: { key: "mayor", name: "镇长", label: "章节测验", goal: "完成章节测验" },
} as const;
export const taskKinds = Object.keys(taskRoles) as TaskKind[];
export function chapterRequirements(chapter?: TaskChapter) {
  const progress = requiredProgress(chapter);
  const kinds = taskKinds.filter(kind => chapter?.tasks.some(task => task.kind === kind && task.required && !task.completed));
  return {
    completed: !!progress && progress.done === progress.total,
    kinds,
    summary: kinds.map(kind => kind === "reading" ? "必读资料" : taskRoles[kind].label).join("、"),
  };
}
type RoleNames = readonly Pick<Npc, "key" | "name">[];
export function taskRoleName(kind: TaskKind, npcs: RoleNames = []) {
  const role = taskRoles[kind];
  return npcs.find(npc => npc.key === role.key)?.name || role.name;
}
export function chapterGoals(chapters: TaskChapter[], npcs: RoleNames = []) {
  return chapters.flatMap(chapter => taskKinds.flatMap(kind => {
    const tasks = chapter.tasks.filter(task => task.kind === kind && task.required);
    if (!tasks.some(task => !task.completed && !task.locked && !task.handed_in)) return [];
    const progress = tasks.length > 1 ? `（${tasks.filter(task => task.completed).length}/${tasks.length}）` : "";
    const role = taskRoles[kind];
    return [{ id: `${chapter.id}:${kind}`, chapter, kind, target: role.key, title: `拜访${taskRoleName(kind, npcs)}，${role.goal}${progress}` }];
  }));
}
export function taskProgress(task: ChapterTask) {
  if (task.completed) return "已完成";
  if (task.handed_in) return task.grading_status === 'attention' ? '已交卷，等待老师核查' : '已交卷，正在批改';
  if (task.locked) return task.lock_reason || "请先完成本章前置任务";
  return task.total ? `${task.current} / ${task.total} ${task.unit}` : "待完成";
}
export function readingRequirement(task: ChapterTask) {
  const rule = task.rule;
  if (task.kind !== "reading" || !task.required) return "";
  const pages = rule?.scope === "range" ? `第 ${rule.start_page} 至 ${rule.end_page} 页` :
    rule?.scope === "count" ? `任意 ${rule.count} 个不同页` : rule?.scope === "all" || (!rule?.minimum_seconds && !rule?.segments?.length && task.unit === "页") ? "整份阅读" : "";
  return [pages, rule?.minimum_seconds ? `累计 ${rule.minimum_seconds} 秒` : "", ...(rule?.segments ?? []).map(s => s.label)].filter(Boolean).join("，");
}
export function greeting(chapters: TaskChapter[], kind: TaskKind, ctx: CopyContext = {}) {
  const groups = chapters.map(chapter => ({ chapter, tasks: chapter.tasks.filter(t => t.kind === kind) })).filter(group => group.tasks.length);
  const tasks = groups.flatMap(group => group.tasks);
  if (ctx.stage && chapters[0]) {
    const directions = stageDirections(chapters[0].title, ctx);
    return { text: ctx.stage.chapterCompleted ? directions : stageGreeting(kind, tasks, ctx) + directions,
      open: tasks.some(task => !task.locked) };
  }
  if (!tasks.length) return { text: pickRoleEmptyGreeting(kind, ctx), open: false };
  if (tasks.every(t => t.locked)) {
    const {chapter, tasks: first} = groups[0]!;
    return {
      text: pickRoleLockedGreeting(kind, chapter.title, first[0]!.lock_reason || "先完成本章前置任务", ctx),
      open: false,
    };
  }
  return {
    text: tasks.every(t => t.completed)
      ? pickRoleAllDoneGreeting(kind, ctx)
      : pickRoleReadyGreeting(kind, ctx),
    open: true,
  };
}
export function farewell(
  before: TaskChapter[],
  after: TaskChapter[],
  kind: TaskKind,
  npcs: RoleNames = [],
  ctx: CopyContext = {},
) {
  const changed = after.flatMap(chapter => {
    const old = before.find(c => c.id === chapter.id);
    if (!old) return [];
    const done = chapter.tasks.filter(t => t.kind === kind && t.completed && old.tasks.some(o => o.id === t.id && !o.completed));
    return done.length ? [{chapter, old, done}] : [];
  });
  if (ctx.stage && after[0]) {
    const directions = stageDirections(after[0].title, ctx);
    if (ctx.stage.chapterCompleted) return directions;
    const unlocked = after[0].tasks.filter(task => !task.locked && !task.completed &&
      before[0]?.tasks.some(old => old.id === task.id && old.locked));
    const names = [...new Set(unlocked.map(task => taskRoleName(task.kind, npcs)))];
    const opening = changed.length ? `《${changed[0]!.done[0]!.title}》完成了。` : pickRoleFarewellPaused(kind, after[0].tasks.some(task => task.kind === kind && !task.completed), ctx);
    return opening + (names.length ? `接下来可以去找${names.join("或")}。` : "") + directions;
  }
  const complete = changed.find(({chapter, old}) => chapter.completed && !old.completed);
  if (complete) return pickRoleFarewellChapterComplete(kind, complete.chapter.title, ctx);
  const next = changed.flatMap(({chapter, old}) => chapter.tasks.filter(t => !t.completed && !t.locked && old.tasks.some(o => o.id === t.id && o.locked)).map(t => taskRoleName(t.kind, npcs)));
  if (next.length) return pickRoleFarewellUnlockNext(kind, [...new Set(next)].join("或"), ctx);
  if (changed.length) return pickRoleFarewellTaskDone(kind, changed[0]!.done[0]!.title, ctx);
  const hasRemaining = after.some(c => c.tasks.some(t => t.kind === kind && !t.completed));
  return pickRoleFarewellPaused(kind, hasRemaining, ctx);
}
