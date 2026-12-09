import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { useStudentPreferences } from "./studentPreferences";

export type TutorialModuleId =
  | "world_welcome"
  | "world_intro"
  | "hud_tracker"
  | "hud_journal_entry"
  | "journal"
  | "journal_guide"
  | "dialogue_choice"
  | "library_pick"
  | "reading"
  | "exercise"
  | "coding"
  | "coding_fill"
  | "goal_done_reading"
  | "goal_done_exercise"
  | "goal_done_coding"
  | "goal_done_assessment"
  | "assessment"
  | "chapter_clear";

export interface TutorialVariantCopy {
  body: string;
  hint?: string;
}

export interface TutorialModuleDefinition {
  id: TutorialModuleId;
  title: string;
  version: number;
  body: string;
  hint?: string;
  variants?: Record<string, TutorialVariantCopy>;
  changes?: Record<number, string>;
  replayableInWorld?: boolean;
  /** Pause reasons that do NOT suppress this module (e.g. dialogue_choice during dialogue). */
  allowedPauseReasons?: readonly string[];
}

export interface ResolvedTutorialDisplay {
  moduleId: TutorialModuleId;
  title: string;
  version: number;
  body: string;
  hint?: string;
  isUpdateNotice: boolean;
  isReplay: boolean;
  badgeLabel?: string;
}

export interface ResolveTutorialOptions {
  variant?: string;
  moduleOverride?: TutorialModuleDefinition;
}

export interface TutorialModuleStatus {
  seenVersion: number;
  currentVersion: number;
  seen: boolean;
  needsUpdate: boolean;
}

export interface ChapterClearPayload {
  chapterTitle?: string;
  nextChapterTitle?: string;
  hasNextChapter?: boolean;
}

interface TutorialCandidate {
  token: string;
  moduleId: TutorialModuleId;
  priority: number;
  variant?: string;
}

export const TUTORIAL_MODULES: readonly TutorialModuleDefinition[] = [
  {
    id: "world_welcome",
    title: "欢迎入镇",
    version: 1,
    body: "欢迎来到青松学镇！接下来我们会带你一起开启这门 Python 课程的学习。",
    replayableInWorld: true,
  },
  {
    id: "world_intro",
    title: "移动与互动",
    version: 1,
    body: "按 {key:move.up}/{key:move.left}/{key:move.down}/{key:move.right} 走动，或左键点道路自动寻路；靠近小镇人物按 {key:interact} 就能打招呼或交谈。",
    hint: "走几步并靠近任意角色互动一次，即可完成。",
    replayableInWorld: true,
  },
  {
    id: "hud_tracker",
    title: "左上角任务指引",
    version: 1,
    body: "左上角是本章任务指引，圆环显示当前集星进度，点开能看本章清单，也能一键寻路。",
    replayableInWorld: true,
  },
  {
    id: "hud_journal_entry",
    title: "左下角任务日志",
    version: 1,
    body: "也可以在左下角打开「任务日志」（快捷键 {key:journal}），随时查看全章的详细任务。",
    replayableInWorld: true,
  },
  {
    id: "journal",
    title: "任务日志说明",
    version: 1,
    body: "每一章都包含课件阅读、练习题、编程实战，以及攒够星星后解锁的章节测验任务。",
  },
  {
    id: "journal_guide",
    title: "自动带路",
    version: 1,
    body: "点击「自动带路」，角色会自动导航到当前最合适的目的地。",
  },
  {
    id: "dialogue_choice",
    title: "对话操作",
    version: 1,
    body: "点击第一个选项，就能直接进入对应的学习或练习。",
    allowedPauseReasons: ["dialogue"],
  },
  {
    id: "library_pick",
    title: "选择阅读资料",
    version: 1,
    body: "点选一份课件资料，就能进入阅读与学习。",
  },
  {
    id: "reading",
    title: "课件学习目标",
    version: 1,
    body: "这里展示本节的学习目标与集星进度，阅读页码会自动保存，看完页面并完成穿插随堂练就能拿星。",
  },
  {
    id: "exercise",
    title: "客观题练习",
    version: 1,
    body: "这里展示本节练习目标与星级进度，完成目标题数就能赢取星星，错题会自动安排巩固。",
    variants: {
      inline: {
        body: "随堂练穿插在课件中，作答后即可继续阅读并计入进度。",
      },
      objective: {
        body: "这里展示本节练习目标与星级进度，完成目标题数就能赢取星星，错题会自动安排巩固。",
      },
    },
  },
  {
    id: "coding",
    title: "编程练习",
    version: 1,
    body: "在代码区写完后，先点「运行公开样例」检查样例（不计进度），确认无误再点「提交代码」记录完成。",
  },
  {
    id: "coding_fill",
    title: "程序填空指引",
    version: 1,
    body: "这是程序填空题：框架代码已锁定，只需要在带高亮的填空槽里补全代码，缩进会自动对齐；想看全文可点右上角「查看完整代码」。",
  },
  {
    id: "goal_done_reading",
    title: "阅读目标完成",
    version: 1,
    body: "本节阅读目标已完成！可以点这里返回小镇推进下一项，也可以继续留下来获取更多星星。",
  },
  {
    id: "goal_done_exercise",
    title: "练习目标完成",
    version: 1,
    body: "本次练习目标已完成！点这里返回小镇，或者继续作答争取更多星星。",
  },
  {
    id: "goal_done_coding",
    title: "编程目标完成",
    version: 1,
    body: "编程练习目标已完成！点这里返回小镇，或者继续攻克其余题目拿更多星星。",
  },
  {
    id: "goal_done_assessment",
    title: "章节测验完成",
    version: 1,
    body: "本章测验已完成！点这里返回小镇，看看章节通关与下一章解锁吧。",
  },
  {
    id: "assessment",
    title: "章节测验须知",
    version: 1,
    body: "每次进入未提交的章节测验都会弹出考前须知，确认规则后开始作答；交卷后由独立判题服务评测，不可修改。",
  },
  {
    id: "chapter_clear",
    title: "首章通关",
    version: 1,
    body: "下一章已解锁，可从左上角指引或地图前往。",
  },
] as const;

export const TUTORIAL_MODULE_MAP: Readonly<
  Record<TutorialModuleId, TutorialModuleDefinition>
> = TUTORIAL_MODULES.reduce(
  (acc, mod) => {
    acc[mod.id] = mod;
    return acc;
  },
  {} as Record<TutorialModuleId, TutorialModuleDefinition>,
);

const DEFAULT_PRIORITIES: Readonly<Record<TutorialModuleId, number>> = {
  chapter_clear: 100,
  goal_done_reading: 85,
  goal_done_exercise: 85,
  goal_done_coding: 85,
  goal_done_assessment: 85,
  dialogue_choice: 82,
  exercise: 78,
  coding: 76,
  coding_fill: 74,
  journal: 72,
  library_pick: 72,
  journal_guide: 70,
  reading: 70,
  assessment: 68,
  world_welcome: 65,
  world_intro: 60,
  hud_tracker: 55,
  hud_journal_entry: 50,
};

export function resolveTutorialDisplay(
  moduleId: TutorialModuleId,
  tutorialVersions: Readonly<Record<string, number>>,
  tutorialsMuted: boolean,
  forcedModuleId: TutorialModuleId | null = null,
  options?: ResolveTutorialOptions,
): ResolvedTutorialDisplay | null {
  const def = options?.moduleOverride ?? TUTORIAL_MODULE_MAP[moduleId];
  if (!def) return null;

  const variantSpec = options?.variant ? def.variants?.[options.variant] : undefined;
  const fullBody = variantSpec?.body ?? def.body;
  const fullHint = variantSpec?.hint ?? def.hint;

  if (forcedModuleId === moduleId) {
    return {
      moduleId: def.id,
      title: def.title,
      version: def.version,
      body: fullBody,
      hint: fullHint,
      isUpdateNotice: false,
      isReplay: true,
    };
  }

  if (tutorialsMuted) return null;

  const rawSeen = tutorialVersions[moduleId];
  const seenVersion =
    typeof rawSeen === "number" && Number.isFinite(rawSeen) && rawSeen > 0
      ? Math.trunc(rawSeen)
      : 0;

  if (seenVersion === 0) {
    return {
      moduleId: def.id,
      title: def.title,
      version: def.version,
      body: fullBody,
      hint: fullHint,
      isUpdateNotice: false,
      isReplay: false,
    };
  }

  if (seenVersion < def.version) {
    const updateBody = def.changes?.[def.version] ?? fullBody;
    return {
      moduleId: def.id,
      title: def.title,
      version: def.version,
      body: updateBody,
      hint: fullHint,
      isUpdateNotice: true,
      isReplay: false,
      badgeLabel: "操作有更新",
    };
  }

  return null;
}

export const useTutorialGuide = defineStore("tutorial-guide", () => {
  const studentPrefs = useStudentPreferences();

  const forcedModuleId = ref<TutorialModuleId | null>(null);
  const pausedReasons = ref<string[]>([]);
  const candidates = ref<TutorialCandidate[]>([]);
  const chapterClearPayload = ref<ChapterClearPayload | null>(null);
  const worldIntroSteps = ref<{ moved: boolean; interacted: boolean }>({
    moved: false,
    interacted: false,
  });

  let nextTokenId = 0;
  let introAutoCompleteTimer: ReturnType<typeof setTimeout> | undefined;

  function clearIntroTimer() {
    if (introAutoCompleteTimer !== undefined) {
      clearTimeout(introAutoCompleteTimer);
      introAutoCompleteTimer = undefined;
    }
  }

  const isPaused = computed(() => pausedReasons.value.length > 0);

  function isModulePaused(moduleId: TutorialModuleId): boolean {
    if (pausedReasons.value.length === 0) return false;
    const allowed = TUTORIAL_MODULE_MAP[moduleId]?.allowedPauseReasons;
    if (!allowed || allowed.length === 0) return true;
    return pausedReasons.value.some((reason) => !allowed.includes(reason));
  }

  /**
   * Avoid flashing tutorials for a logged-in student before their saved preferences
   * have finished loading, while keeping isolated component tests functional when
   * preferences.load() was never invoked (userId === null).
   */
  const readyToShow = computed(
    () =>
      forcedModuleId.value !== null ||
      studentPrefs.userId === null ||
      studentPrefs.loaded,
  );

  function resolveModule(
    moduleId: TutorialModuleId,
    variant?: string,
  ): ResolvedTutorialDisplay | null {
    return resolveTutorialDisplay(
      moduleId,
      studentPrefs.tutorialVersions,
      studentPrefs.tutorialsMuted,
      forcedModuleId.value,
      variant ? { variant } : undefined,
    );
  }

  function shouldShowModule(moduleId: TutorialModuleId, variant?: string): boolean {
    if (isModulePaused(moduleId) || !readyToShow.value) return false;
    return resolveModule(moduleId, variant) !== null;
  }

  const activeEntry = computed<{
    candidate: TutorialCandidate;
    display: ResolvedTutorialDisplay;
  } | null>(() => {
    if (!readyToShow.value) return null;

    let winner: {
      candidate: TutorialCandidate;
      display: ResolvedTutorialDisplay;
    } | null = null;

    for (const candidate of candidates.value) {
      if (isModulePaused(candidate.moduleId)) continue;
      const display = resolveModule(candidate.moduleId, candidate.variant);
      if (!display) continue;

      if (!winner) {
        winner = { candidate, display };
        continue;
      }

      const candidateForced = forcedModuleId.value === candidate.moduleId;
      const winnerForced = forcedModuleId.value === winner.candidate.moduleId;
      if (candidateForced && !winnerForced) {
        winner = { candidate, display };
      } else if (
        candidateForced === winnerForced &&
        candidate.priority > winner.candidate.priority
      ) {
        winner = { candidate, display };
      }
    }

    return winner;
  });

  const activeToken = computed<string | null>(
    () => activeEntry.value?.candidate.token ?? null,
  );
  const activeDisplay = computed<ResolvedTutorialDisplay | null>(
    () => activeEntry.value?.display ?? null,
  );
  const activeModuleId = computed<TutorialModuleId | null>(
    () => activeEntry.value?.display.moduleId ?? null,
  );

  function registerCandidate(
    moduleId: TutorialModuleId,
    options?: { priority?: number; variant?: string },
  ): { token: string; unregister: () => void } {
    const token = `tut-${++nextTokenId}:${moduleId}`;
    const entry: TutorialCandidate = {
      token,
      moduleId,
      priority: options?.priority ?? DEFAULT_PRIORITIES[moduleId],
      variant: options?.variant,
    };
    candidates.value = [...candidates.value, entry];
    return {
      token,
      unregister() {
        candidates.value = candidates.value.filter((item) => item.token !== token);
      },
    };
  }

  function setPaused(reason: string, active: boolean) {
    const exists = pausedReasons.value.includes(reason);
    if (active && !exists) {
      pausedReasons.value = [...pausedReasons.value, reason];
    } else if (!active && exists) {
      pausedReasons.value = pausedReasons.value.filter((item) => item !== reason);
    }
  }

  function getModuleStatus(moduleId: TutorialModuleId): TutorialModuleStatus {
    const def = TUTORIAL_MODULE_MAP[moduleId];
    const rawSeen = studentPrefs.tutorialVersions[moduleId];
    const seenVersion =
      typeof rawSeen === "number" && Number.isFinite(rawSeen) && rawSeen > 0
        ? Math.trunc(rawSeen)
        : 0;
    return {
      seenVersion,
      currentVersion: def.version,
      seen: seenVersion > 0,
      needsUpdate: seenVersion > 0 && seenVersion < def.version,
    };
  }

  function completeModule(moduleId: TutorialModuleId) {
    clearIntroTimer();
    const def = TUTORIAL_MODULE_MAP[moduleId];
    if (!def) return;
    if (forcedModuleId.value === moduleId) {
      forcedModuleId.value = null;
    }
    if (moduleId === "chapter_clear") {
      chapterClearPayload.value = null;
    }
    const currentSeen = studentPrefs.tutorialVersions[moduleId] ?? 0;
    if (currentSeen >= def.version) return;
    void studentPrefs.markTutorialSeen(moduleId, def.version);
  }

  function dismissActive() {
    if (activeModuleId.value) {
      completeModule(activeModuleId.value);
    }
  }

  function skipAllTutorials() {
    clearIntroTimer();
    forcedModuleId.value = null;
    chapterClearPayload.value = null;
    void studentPrefs.setTutorialsMuted(true);
  }

  function requestReplay(moduleId: TutorialModuleId) {
    clearIntroTimer();
    if (moduleId === "world_intro") {
      worldIntroSteps.value = { moved: false, interacted: false };
    }
    forcedModuleId.value = moduleId;
  }

  async function resetModule(moduleId: TutorialModuleId): Promise<void> {
    clearIntroTimer();
    if (forcedModuleId.value === moduleId) {
      forcedModuleId.value = null;
    }
    if (moduleId === "world_intro") {
      worldIntroSteps.value = { moved: false, interacted: false };
    }
    if (moduleId === "chapter_clear") {
      chapterClearPayload.value = null;
    }
    await studentPrefs.resetTutorials([moduleId]);
  }

  async function resetAll(): Promise<void> {
    clearIntroTimer();
    forcedModuleId.value = null;
    chapterClearPayload.value = null;
    worldIntroSteps.value = { moved: false, interacted: false };
    await studentPrefs.resetTutorials("all", { unmute: true });
  }

  function maybeAutoCompleteWorldIntro() {
    if (!worldIntroSteps.value.moved || !worldIntroSteps.value.interacted) return;
    if (resolveModule("world_intro") === null) return;
    clearIntroTimer();
    introAutoCompleteTimer = setTimeout(() => {
      introAutoCompleteTimer = undefined;
      if (resolveModule("world_intro") !== null) {
        completeModule("world_intro");
      }
    }, 900);
  }

  function markWorldMoved() {
    if (worldIntroSteps.value.moved) return;
    worldIntroSteps.value = { ...worldIntroSteps.value, moved: true };
    maybeAutoCompleteWorldIntro();
  }

  function markWorldInteracted() {
    if (worldIntroSteps.value.interacted) return;
    worldIntroSteps.value = { ...worldIntroSteps.value, interacted: true };
    maybeAutoCompleteWorldIntro();
  }

  function triggerChapterClear(payload?: ChapterClearPayload) {
    if (resolveModule("chapter_clear") === null) return;
    chapterClearPayload.value = payload ?? {};
  }

  function resetSession() {
    clearIntroTimer();
    forcedModuleId.value = null;
    pausedReasons.value = [];
    candidates.value = [];
    chapterClearPayload.value = null;
    worldIntroSteps.value = { moved: false, interacted: false };
  }

  return {
    forcedModuleId,
    isPaused,
    readyToShow,
    activeToken,
    activeDisplay,
    activeModuleId,
    chapterClearPayload,
    worldIntroSteps,
    isModulePaused,
    resolveModule,
    shouldShowModule,
    registerCandidate,
    setPaused,
    getModuleStatus,
    completeModule,
    dismissActive,
    skipAllTutorials,
    requestReplay,
    resetModule,
    resetAll,
    markWorldMoved,
    markWorldInteracted,
    triggerChapterClear,
    resetSession,
  };
});
