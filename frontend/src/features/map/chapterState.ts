import {
  defaultThemeForChapterOrder,
  type ChapterCompiledMap,
} from "../../../../shared/world/chapterMap";
import {
  chapterGoals,
  chapterStarSummary,
  isBossTask,
  taskKinds,
  taskRoles,
  taskStars,
  type TaskChapter,
  type TaskKind,
} from "../../shared/chapterTasks";
import type { Chapter, World } from "../../shared/types";
import {
  buildingMessage,
  gateEdgeName,
  getWorldMap,
  mapTargets,
  portalAvailable,
  portalBlockedMessage,
  worldTargetHint,
  type WorldRuntime,
  type WorldStageContext,
} from "../../game/config/worldConfig";
import type {
  ChapterTaskBreakdownRow,
  CoreVenueId,
  GateKind,
  GatePointSpec,
  GateStateInfo,
  RegionChapterItem,
  RegionThemeId,
  TownMainGoal,
  TownPlaceItem,
  VenueDetailRow,
  VenueStatus,
} from "./types";

const KIND_ICONS: Record<TaskKind, "book" | "practice" | "code" | "shield"> = {
  reading: "book",
  objective: "practice",
  programming: "code",
  assessment: "shield",
};

const TASK_TO_BUILDING: Record<TaskKind, CoreVenueId> = {
  reading: "library",
  objective: "workshop",
  programming: "arena",
  assessment: "mayor_hall",
};

export function taskKindToBuildingId(kind: TaskKind): CoreVenueId {
  return TASK_TO_BUILDING[kind];
}

export function isCoreBuildingId(id: string): id is CoreVenueId {
  return id === "library" || id === "workshop" || id === "arena" || id === "mayor_hall";
}

export type MarketBuildingId = "market_academy" | "market_tailor" | "market_cottage";

export function isMarketBuildingId(id: string): id is MarketBuildingId {
  return id === "market_academy" || id === "market_tailor" || id === "market_cottage";
}

const MARKET_BUILDING_META: Record<
  MarketBuildingId,
  {
    icon: TownPlaceItem["icon"];
    subtitle: string;
    shortSub: string;
  }
> = {
  market_academy: {
    icon: "book",
    subtitle: "全课程讲义总览与无限训练场",
    shortSub: "松荫书院",
  },
  market_tailor: {
    icon: "sparkles",
    subtitle: "试穿书生袍、植物染色与学习称号",
    shortSub: "衣装染坊",
  },
  market_cottage: {
    icon: "building",
    subtitle: "布置书房家具、装裱代码与纪念碑",
    shortSub: "学子小屋",
  },
};

const MARKET_LANDMARK_META: Record<
  string,
  {
    kind: "shrine" | "landmark";
    icon: TownPlaceItem["icon"];
    purpose: string;
    subtitle: string;
    shortSub: string;
  }
> = {
  market_shrine: {
    kind: "shrine",
    icon: "sparkles",
    purpose: "经由往返晶柱返回章节小镇，或打开青松郡地区图切换已解锁章节。",
    subtitle: "返回章节小镇或切换青松郡",
    shortSub: "往返晶柱",
  },
  market_pet_yard: {
    kind: "landmark",
    icon: "leaf",
    purpose: "探望与领养可爱伴宠，并为随行伙伴命名。",
    subtitle: "领养与探望随行伴宠",
    shortSub: "伴宠小院",
  },
  market_zen_stall: {
    kind: "landmark",
    icon: "journal",
    purpose: "收集与翻阅《Python 之禅》卷轴，对照优雅与反例代码。",
    subtitle: "翻阅《Python 之禅》卷轴",
    shortSub: "禅卷书摊",
  },
  market_bounty_board: {
    kind: "landmark",
    icon: "list",
    purpose: "查看可赢取松果的章节学习委托与高星悬赏。",
    subtitle: "查看章节松果悬赏委托",
    shortSub: "悬赏委托栏",
  },
  market_star_ranking: {
    kind: "landmark",
    icon: "trophy",
    purpose: "浏览本班同学的学镇星数排行与名次。",
    subtitle: "浏览本班学习星数排行",
    shortSub: "青松星榜",
  },
  market_photo_wall: {
    kind: "landmark",
    icon: "award",
    purpose: "查看本班同学的像素风装束与伴宠合影墙。",
    subtitle: "浏览班级像素风合影墙",
    shortSub: "合影墙",
  },
  market_tailor_counter: {
    kind: "landmark",
    icon: "sparkles",
    purpose: "与裁缝掌柜挑选装束、染色与称号。",
    subtitle: "装束试穿与染色",
    shortSub: "裁缝柜台",
  },
  market_academy_library: {
    kind: "landmark",
    icon: "book",
    purpose: "翻阅全课程资料与伴学讲义总览。",
    subtitle: "资料总览入口",
    shortSub: "书院阅读角",
  },
  market_academy_arena: {
    kind: "landmark",
    icon: "practice",
    purpose: "随时进入无限训练场按章节或知识点刷题巩固。",
    subtitle: "无限训练场入口",
    shortSub: "书院演练桌",
  },
  market_cottage_decor: {
    kind: "landmark",
    icon: "building",
    purpose: "调整学子小屋内的家具摆设与装饰。",
    subtitle: "小屋家具布置台",
    shortSub: "布置小屋",
  },
  market_cottage_frames: {
    kind: "landmark",
    icon: "code",
    purpose: "将精选通过代码装裱上墙展示。",
    subtitle: "精选代码装裱墙",
    shortSub: "装裱作品",
  },
};

export function shortenChapterTitle(title: string, maxChars = 6): string {
  const clean = title.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars)}…`;
}

export function resolveChapterVisualTheme(
  chapter: Chapter,
  world: World | null | undefined,
): RegionThemeId {
  if (chapter.map_mode === "procedural" && chapter.map_config?.theme) {
    return chapter.map_config.theme;
  }
  if (
    world?.chapter_map?.chapter_id === chapter.id &&
    world.chapter_map.map_mode === "procedural" &&
    world.chapter_map.map_config?.theme
  ) {
    return world.chapter_map.map_config.theme;
  }
  if (chapter.order_index <= 1 || chapter.map_mode === "fixed_hub") {
    return "fixed_hub";
  }
  return defaultThemeForChapterOrder(chapter.order_index);
}

export function buildChapterBreakdown(tasks?: TaskChapter): ChapterTaskBreakdownRow[] {
  const stars = chapterStarSummary(tasks);
  return taskKinds.map((kind) => {
    const items = tasks?.tasks.filter((task) => task.kind === kind) ?? [];
    if (kind === "assessment") {
      const reopened = items.filter((t) => t.reopened).length;
      const done = items.filter((t) => t.completed && !t.reopened).length;
      const handedIn = items.some((t) => t.handed_in && !t.completed && !t.reopened);
      const status = !items.length
        ? "无考核"
        : reopened > 0
          ? `有 ${reopened} 份待补答`
          : done === items.length
            ? `已完成 ${done} / ${items.length}`
            : handedIn
              ? "已交卷待批改"
              : stars?.bossUnlocked
                ? `已解锁 · ${done} / ${items.length}`
                : "未达星数门槛";
      const tone: ChapterTaskBreakdownRow["tone"] = !items.length
        ? "none"
        : reopened > 0
          ? "warn"
          : done === items.length
            ? "done"
            : "active";
      return {
        kind,
        icon: KIND_ICONS[kind],
        label: taskRoles[kind].label,
        status,
        done,
        total: items.length,
        hasBar: false,
        tone,
      };
    }

    const earned = items.reduce(
      (sum, task) => sum + (isBossTask(task) ? 0 : taskStars(task)),
      0,
    );
    const max = items.reduce((sum, task) => sum + (task.max_stars ?? 3), 0);
    const status = !items.length ? "无任务" : `${earned} / ${max} ★`;
    const tone: ChapterTaskBreakdownRow["tone"] = !items.length
      ? "none"
      : earned >= max
        ? "done"
        : "active";
    return {
      kind,
      icon: KIND_ICONS[kind],
      label: kind === "reading" ? "课件阅读" : taskRoles[kind].label,
      status,
      done: earned,
      total: max,
      hasBar: items.length > 0 && max > 0,
      tone,
    };
  });
}

export function buildRegionChapters(params: {
  orderedChapters: readonly Chapter[];
  taskChapters: readonly TaskChapter[];
  world: World | null | undefined;
  isChapterUnlocked: (chapterId: number) => boolean;
  chapterLockReason: (chapterId: number) => string;
}): RegionChapterItem[] {
  const { orderedChapters, taskChapters, world, isChapterUnlocked, chapterLockReason } = params;
  return orderedChapters.map((chapter) => {
    const taskChapter = taskChapters.find((item) => item.id === chapter.id);
    const stars = chapterStarSummary(taskChapter);
    const unlocked = isChapterUnlocked(chapter.id);
    const pendingRetry = Boolean(unlocked && (stars?.bossReopened ?? 0) > 0);
    const completed = Boolean(unlocked && stars?.chapterCleared && !pendingRetry);
    const mapMode =
      chapter.map_mode ??
      (world?.chapter_map?.chapter_id === chapter.id ? world.chapter_map.map_mode : "fixed_hub");
    const mapConfig =
      chapter.map_config ??
      (world?.chapter_map?.chapter_id === chapter.id ? world.chapter_map.map_config : null);
    const mapRevision =
      chapter.map_revision ??
      (world?.chapter_map?.chapter_id === chapter.id ? world.chapter_map.map_revision : 0);

    return {
      id: chapter.id,
      order: chapter.order_index,
      title: chapter.title,
      shortTitle: shortenChapterTitle(chapter.title),
      theme: resolveChapterVisualTheme(chapter, world),
      mapMode,
      mapConfig: mapConfig ?? null,
      mapRevision,
      unlocked,
      completed,
      pendingRetry,
      lockReason: unlocked ? "" : chapterLockReason(chapter.id),
      stars,
      details: buildChapterBreakdown(taskChapter),
    };
  });
}

export function resolveTownMainGoal(
  taskChapter: TaskChapter | undefined,
  world: World | null | undefined,
  trackedQuestId?: string,
): TownMainGoal | null {
  if (!taskChapter) return null;
  const goals = chapterGoals([taskChapter], world?.npcs ?? []);
  if (!goals.length) return null;
  const picked = (trackedQuestId ? goals.find((g) => g.id === trackedQuestId) : undefined) ?? goals[0]!;
  return {
    buildingId: taskKindToBuildingId(picked.kind),
    kind: picked.kind,
    target: picked.target,
    title: picked.title,
    priority: picked.priority ?? "star",
  };
}

export function resolveTownGatePoints(
  compiled: ChapterCompiledMap | null,
): Record<GateKind, GatePointSpec> {
  if (compiled) {
    const e = compiled.stage_points.entry;
    const x = compiled.stage_points.exit;
    return {
      entry: { edge: e.edge, x: e.tile_x, y: e.tile_y, spawnX: e.spawn_x, spawnY: e.spawn_y },
      exit: { edge: x.edge, x: x.tile_x, y: x.tile_y, spawnX: x.spawn_x, spawnY: x.spawn_y },
    };
  }
  return {
    entry: { edge: "south", x: 28, y: 42, spawnX: 28, spawnY: 40 },
    exit: { edge: "east", x: 54, y: 27, spawnX: 52, spawnY: 27 },
  };
}

export function resolveTownGateStates(params: {
  viewingChapterId: number | null;
  currentOrder: number;
  regionChapters: readonly RegionChapterItem[];
  stageContext: WorldStageContext;
}): Record<GateKind, GateStateInfo> {
  const { viewingChapterId, currentOrder, regionChapters, stageContext } = params;
  const idx =
    viewingChapterId != null
      ? regionChapters.findIndex((c) => c.id === viewingChapterId)
      : -1;
  const prev = idx > 0 ? regionChapters[idx - 1] ?? null : null;
  const next = idx >= 0 && idx < regionChapters.length - 1 ? regionChapters[idx + 1] ?? null : null;

  const entry: GateStateInfo =
    stageContext.hasPrev && prev
      ? {
          mode: prev.unlocked ? "open" : "locked",
          passed: prev.order <= currentOrder,
          neighbor: prev,
          lockReason: prev.lockReason,
        }
      : { mode: "hidden", passed: false, neighbor: null, lockReason: "" };

  const exit: GateStateInfo =
    stageContext.hasNext && next
      ? {
          mode: stageContext.exitUnlocked && next.unlocked ? "open" : "locked",
          passed: next.order <= currentOrder,
          neighbor: next,
          lockReason: next.lockReason || stageContext.exitBlockedMessage,
        }
      : { mode: "hidden", passed: false, neighbor: null, lockReason: "" };

  return { entry, exit };
}

function venueTaskInfo(
  venueId: CoreVenueId,
  taskChapter: TaskChapter | undefined,
  chapterUnlocked: boolean,
  buildingLockReason: string,
): {
  icon: "book" | "practice" | "code" | "shield";
  status: VenueStatus;
  badgeText: string;
  badgeIcon?: "check" | "lock" | "alertCircle" | "shield" | "star";
  subtitle: string;
  shortSub: string;
  lockReason: string;
  details: VenueDetailRow[];
} {
  const summary = chapterStarSummary(taskChapter);
  if (buildingLockReason) {
    return {
      icon: venueId === "library" ? "book" : venueId === "workshop" ? "practice" : venueId === "arena" ? "code" : "shield",
      status: "locked",
      badgeText: "",
      badgeIcon: "lock",
      subtitle: buildingLockReason,
      shortSub: "暂未开放",
      lockReason: buildingLockReason,
      details: [],
    };
  }

  if (venueId === "library") {
    const items = taskChapter?.tasks.filter((t) => t.kind === "reading") ?? [];
    if (!items.length) {
      return {
        icon: "book",
        status: chapterUnlocked ? "in_progress" : "locked",
        badgeText: "",
        badgeIcon: chapterUnlocked ? undefined : "lock",
        subtitle: "资料总览与伴学讲义查阅",
        shortSub: "资料总览",
        lockReason: "",
        details: [{ name: "课程讲义查阅", text: "随时开放" }],
      };
    }
    const earned = items.reduce((s, t) => s + taskStars(t), 0);
    const max = items.reduce((s, t) => s + (t.max_stars ?? 3), 0);
    const doneCount = items.filter((t) => t.completed).length;
    const allMaxed = max > 0 && earned >= max;
    return {
      icon: "book",
      status: !chapterUnlocked ? "locked" : allMaxed ? "done" : "in_progress",
      badgeText: !chapterUnlocked ? "" : allMaxed ? "" : `${earned}/${max}`,
      badgeIcon: !chapterUnlocked ? "lock" : allMaxed ? "check" : "star",
      subtitle: `课件阅读 ${earned}/${max}★（${doneCount}/${items.length} 份已读）`,
      shortSub: allMaxed ? "课件已满星" : `课件 ${earned}/${max}★`,
      lockReason: "",
      details: [
        { name: "课件阅读星数", done: earned, total: max },
        { name: "已读讲义份数", done: doneCount, total: items.length },
      ],
    };
  }

  if (venueId === "workshop") {
    const items = taskChapter?.tasks.filter((t) => t.kind === "objective") ?? [];
    if (!items.length) {
      return {
        icon: "practice",
        status: chapterUnlocked ? "in_progress" : "locked",
        badgeText: "",
        badgeIcon: chapterUnlocked ? undefined : "lock",
        subtitle: "客观题练习与常驻无限训练场",
        shortSub: "无限训练场",
        lockReason: "",
        details: [{ name: "无限训练场", text: "常驻开放自由抽题" }],
      };
    }
    const earned = items.reduce((s, t) => s + taskStars(t), 0);
    const max = items.reduce((s, t) => s + (t.max_stars ?? 3), 0);
    const allMaxed = max > 0 && earned >= max;
    return {
      icon: "practice",
      status: !chapterUnlocked ? "locked" : allMaxed ? "done" : "in_progress",
      badgeText: !chapterUnlocked ? "" : allMaxed ? "" : `${earned}/${max}`,
      badgeIcon: !chapterUnlocked ? "lock" : allMaxed ? "check" : "star",
      subtitle: `客观题练习 ${earned}/${max}★ · 含无限训练场`,
      shortSub: allMaxed ? "客观题已满星" : `客观题 ${earned}/${max}★`,
      lockReason: "",
      details: [
        { name: "客观题练习", done: earned, total: max },
        { name: "无限训练场", text: "常驻开放" },
      ],
    };
  }

  if (venueId === "arena") {
    const items = taskChapter?.tasks.filter((t) => t.kind === "programming") ?? [];
    if (!items.length) {
      return {
        icon: "code",
        status: chapterUnlocked ? "in_progress" : "locked",
        badgeText: "",
        badgeIcon: chapterUnlocked ? undefined : "lock",
        subtitle: "本章暂无编程题练习",
        shortSub: "暂无编程题",
        lockReason: "",
        details: [{ name: "编程实战", text: "本章未布置" }],
      };
    }
    const earned = items.reduce((s, t) => s + taskStars(t), 0);
    const max = items.reduce((s, t) => s + (t.max_stars ?? 3), 0);
    const allMaxed = max > 0 && earned >= max;
    return {
      icon: "code",
      status: !chapterUnlocked ? "locked" : allMaxed ? "done" : "in_progress",
      badgeText: !chapterUnlocked ? "" : allMaxed ? "" : `${earned}/${max}`,
      badgeIcon: !chapterUnlocked ? "lock" : allMaxed ? "check" : "star",
      subtitle: `编程题练习 ${earned}/${max}★`,
      shortSub: allMaxed ? "编程已满星" : `编程 ${earned}/${max}★`,
      lockReason: "",
      details: [{ name: "编程实战星数", done: earned, total: max }],
    };
  }

  // mayor_hall -> assessment
  const items = taskChapter?.tasks.filter((t) => t.kind === "assessment") ?? [];
  if (!items.length) {
    return {
      icon: "shield",
      status: chapterUnlocked ? "in_progress" : "locked",
      badgeText: "",
      badgeIcon: chapterUnlocked ? undefined : "lock",
      subtitle: "镇长接待与学习里程碑总览",
      shortSub: "镇长接待",
      lockReason: "",
      details: [{ name: "章节考试", text: "本章无考试" }],
    };
  }
  const reopened = items.filter((t) => t.reopened).length;
  const allPassed = items.every((t) => t.completed && !t.reopened);
  const anyHandedIn = items.some((t) => t.handed_in && !t.completed && !t.reopened);
  const bossUnlocked = Boolean(summary?.bossUnlocked || items.some((t) => !t.locked));

  if (!chapterUnlocked) {
    return {
      icon: "shield",
      status: "locked",
      badgeText: "",
      badgeIcon: "lock",
      subtitle: "章节考试 · 未开放",
      shortSub: "未开放",
      lockReason: "",
      details: [{ name: "章节考试", text: "未开放" }],
    };
  }
  if (reopened > 0) {
    return {
      icon: "shield",
      status: "retry",
      badgeText: "补答",
      badgeIcon: "alertCircle",
      subtitle: `章节考试有 ${reopened} 份更新题待补答`,
      shortSub: "考试待补答",
      lockReason: "",
      details: [{ name: "章节考试", text: `待补答（${reopened} 份）` }],
    };
  }
  if (allPassed) {
    return {
      icon: "shield",
      status: "done",
      badgeText: "",
      badgeIcon: "check",
      subtitle: "章节考试 · 已通过",
      shortSub: "考试已通过",
      lockReason: "",
      details: [{ name: "章节考试", text: "已通过" }],
    };
  }
  if (anyHandedIn) {
    return {
      icon: "shield",
      status: "in_progress",
      badgeText: "待批",
      subtitle: "章节考试 · 已交卷待批改",
      shortSub: "已交卷待批",
      lockReason: "",
      details: [{ name: "章节考试", text: "已交卷待批改" }],
    };
  }
  if (bossUnlocked) {
    return {
      icon: "shield",
      status: "in_progress",
      badgeText: "",
      badgeIcon: "shield",
      subtitle: "章节考试 · 可开始考试",
      shortSub: "可开始考试",
      lockReason: "",
      details: [{ name: "章节考试", text: "已解锁 · 可考试" }],
    };
  }
  const thresholdHint =
    items[0]?.lock_reason ||
    (summary && summary.threshold > 0
      ? `集齐 ${summary.threshold} 颗星后解锁章节考试`
      : "尚未达到考试门槛");
  return {
    icon: "shield",
    status: "locked",
    badgeText: "",
    badgeIcon: "lock",
    subtitle: "章节考试 · 未达星数门槛",
    shortSub: "未达门槛",
    lockReason: thresholdHint,
    details: [{ name: "章节考试", text: "未达星数门槛" }],
  };
}

/**
 * Build Town / Indoor places list strictly obeying:
 * - Requirement #2: NO decorative cottages (cottage_* / closed non-core buildings).
 * - Only real core venues, teleport shrine, visible gates, indoor exits, and real world.npcs.
 * - Requirement #3: Zero procedural theme names anywhere in labels/subtitles.
 */
export function buildTownPlaceItems(params: {
  mapKey: string;
  world: World | null | undefined;
  stageContext: WorldStageContext;
  compiled: ChapterCompiledMap | null;
  taskChapter: TaskChapter | undefined;
  chapterUnlocked: boolean;
  chapterLockReason: string;
  otherChapter: boolean;
  mainGoal: TownMainGoal | null;
  gateStates: Record<GateKind, GateStateInfo>;
}): TownPlaceItem[] {
  const {
    mapKey,
    world,
    stageContext,
    compiled,
    taskChapter,
    chapterUnlocked,
    chapterLockReason,
    otherChapter,
    mainGoal,
    gateStates,
  } = params;

  const runtime: WorldRuntime = {
    building_access: world?.building_access,
    stageContext,
    compiledMap: compiled,
  };
  const currentMap = getWorldMap(mapKey, runtime);
  const flags = world?.flags ?? [];
  const rawTargets = mapTargets(mapKey, runtime);
  const gatePoints = resolveTownGatePoints(compiled);
  const out: TownPlaceItem[] = [];

  for (const target of rawTargets) {
    if (target.id === "chapter_entry" || target.id === "chapter_exit") {
      if (!worldTargetHint(target, [], runtime)) continue;
      const gateKind: GateKind = target.id === "chapter_entry" ? "entry" : "exit";
      const gs = gateStates[gateKind];
      if (gs.mode === "hidden") continue;
      const gp = gatePoints[gateKind];
      const dirLabel = gateEdgeName(gp.edge, gateKind === "entry" ? "南门" : "东门");
      const dirIcon =
        gp.edge === "west"
          ? "arrowLeft"
          : gp.edge === "east"
            ? "arrowRight"
            : gp.edge === "north"
              ? "arrowUp"
              : "arrowDown";
      const nb = gs.neighbor;
      const isLocked = gs.mode === "locked";
      const label =
        gateKind === "entry"
          ? nb
            ? `${dirLabel} · 第 ${nb.order} 章`
            : `${dirLabel} · 返回上一章`
          : isLocked
            ? nb
              ? `${dirLabel} · 第 ${nb.order} 章 · 未开放`
              : `${dirLabel}出口 · 未解锁`
            : nb
              ? `${dirLabel} · 第 ${nb.order} 章`
              : `${dirLabel}出口 · 已解锁`;
      out.push({
        key: `place:${target.id}`,
        id: target.id,
        targetId: target.id,
        kind: "gate",
        label,
        purpose: isLocked
          ? gs.lockReason || stageContext.exitBlockedMessage
          : nb
            ? `通往第 ${nb.order} 章「${nb.title}」的城门，可预览目标小镇或步行前往。`
            : gateKind === "entry"
              ? "返回上一章的驿道城门。"
              : "前往下一章的驿道城门。",
        anchor: { x: target.x, y: target.y },
        spawn: { x: gp.spawnX, y: gp.spawnY },
        icon: isLocked ? "lock" : dirIcon,
        status: isLocked ? "locked" : "in_progress",
        badgeText: "",
        badgeIcon: isLocked ? "lock" : undefined,
        subtitle: nb
          ? isLocked
            ? `通往第 ${nb.order} 章（未开放）`
            : `通往第 ${nb.order} 章 · ${nb.title}`
          : label,
        shortSub: isLocked ? "未开放" : nb ? `第 ${nb.order} 章` : dirLabel,
        lockReason: isLocked ? gs.lockReason || stageContext.exitBlockedMessage : "",
        navigationBlock:
          otherChapter && !chapterUnlocked
            ? chapterLockReason
            : isLocked
              ? gs.lockReason || stageContext.exitBlockedMessage
              : "",
        gateKind,
        gateEdgeLabel: dirLabel,
        gateState: gs,
      });
      continue;
    }

    if (target.id === "teleport_shrine") {
      out.push({
        key: "place:teleport_shrine",
        id: "teleport_shrine",
        targetId: "teleport_shrine",
        kind: "shrine",
        label: "传送晶柱",
        purpose: "查看青松郡全图与全部开放章节，快速传送到已解锁章节。",
        anchor: { x: target.x, y: target.y },
        icon: "sparkles",
        status: "shrine",
        badgeText: "",
        subtitle: "打开青松郡地区图与章节传送",
        shortSub: "章节传送",
        lockReason: otherChapter && !chapterUnlocked ? chapterLockReason : "",
        navigationBlock: otherChapter && !chapterUnlocked ? chapterLockReason : "",
      });
      continue;
    }

    const building =
      target.building ??
      currentMap.buildings.find((item) => item.id === target.portal?.building_id);

    // Requirement #2: Strictly skip decorative closed cottages without a portal
    if (building && building.status === "closed" && !building.portal_id) {
      continue;
    }

    if (building && isCoreBuildingId(building.id)) {
      const portalBlocked =
        target.portal && !portalAvailable(target.portal, flags, world ?? undefined)
          ? portalBlockedMessage(target.portal, world ?? undefined) || "这个入口尚未开放。"
          : "";
      const effectiveLock =
        otherChapter && !chapterUnlocked ? chapterLockReason : portalBlocked;
      const info = venueTaskInfo(building.id, taskChapter, chapterUnlocked, effectiveLock);
      const isMain = mainGoal?.buildingId === building.id;
      out.push({
        key: `place:${target.id}`,
        id: building.id,
        targetId: building.id,
        kind: "building",
        label: building.label,
        purpose: buildingMessage(building),
        anchor: { x: target.x, y: target.y },
        icon: info.icon,
        status: info.status,
        badgeText: info.badgeText,
        badgeIcon: info.badgeIcon,
        subtitle: info.subtitle,
        shortSub: info.shortSub,
        isMainQuest: isMain,
        lockReason: effectiveLock || info.lockReason,
        navigationBlock: effectiveLock,
        details: info.details,
      });
      continue;
    }

    if (building && isMarketBuildingId(building.id)) {
      const meta = MARKET_BUILDING_META[building.id];
      const effectiveLock = !chapterUnlocked ? chapterLockReason : "";
      out.push({
        key: `place:${building.id}`,
        id: building.id,
        targetId: building.id,
        kind: "building",
        label: building.label,
        purpose: buildingMessage(building),
        anchor: { x: target.x, y: target.y },
        icon: meta.icon,
        status: effectiveLock ? "locked" : "in_progress",
        badgeText: "",
        badgeIcon: effectiveLock ? "lock" : undefined,
        subtitle: meta.subtitle,
        shortSub: meta.shortSub,
        lockReason: effectiveLock,
        navigationBlock: effectiveLock,
      });
      continue;
    }

    const marketLandmark = MARKET_LANDMARK_META[target.id];
    if (marketLandmark) {
      const effectiveLock = !chapterUnlocked ? chapterLockReason : "";
      out.push({
        key: `place:${target.id}`,
        id: target.id,
        targetId: target.id,
        kind: marketLandmark.kind,
        label: target.label,
        purpose: marketLandmark.purpose,
        anchor: { x: target.x, y: target.y },
        icon: marketLandmark.icon,
        status: effectiveLock
          ? "locked"
          : marketLandmark.kind === "shrine"
            ? "shrine"
            : "in_progress",
        badgeText: "",
        badgeIcon: effectiveLock ? "lock" : undefined,
        subtitle: marketLandmark.subtitle,
        shortSub: marketLandmark.shortSub,
        lockReason: effectiveLock,
        navigationBlock: effectiveLock,
      });
      continue;
    }

    // Indoor exit portal (e.g., library_exit -> 返回小镇)
    if (target.portal) {
      const portalBlocked = !portalAvailable(target.portal, flags, world ?? undefined)
        ? portalBlockedMessage(target.portal, world ?? undefined) || "这个入口尚未开放。"
        : "";
      out.push({
        key: `place:${target.id}`,
        id: target.id,
        targetId: target.id,
        kind: "exit",
        label: target.label,
        purpose: target.portal.action_label,
        anchor: { x: target.x, y: target.y },
        icon: "compass",
        status: portalBlocked ? "locked" : "in_progress",
        badgeText: "",
        badgeIcon: portalBlocked ? "lock" : undefined,
        subtitle: target.portal.action_label,
        shortSub: target.label,
        lockReason: portalBlocked,
        navigationBlock: portalBlocked,
      });
    }
  }

  // Real NPCs configured on this map (indoor NPCs or any real outdoor NPCs in session.world.npcs)
  for (const npc of world?.npcs ?? []) {
    if (npc.map_key !== mapKey) continue;
    out.push({
      key: `person:${npc.key}`,
      id: npc.key,
      targetId: npc.key,
      kind: "person",
      label: npc.name,
      purpose: `前往${npc.name}身边交谈。`,
      anchor: { x: npc.tile_x, y: npc.tile_y },
      icon: "people",
      status: otherChapter && !chapterUnlocked ? "locked" : "in_progress",
      badgeText: "",
      subtitle: "交谈互动",
      shortSub: npc.name,
      lockReason: otherChapter && !chapterUnlocked ? chapterLockReason : "",
      navigationBlock: otherChapter && !chapterUnlocked ? chapterLockReason : "",
    });
  }

  return out;
}
