import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { useStudentPreferences } from "./studentPreferences";

export type TutorialModuleId =
  | "world_welcome"
  | "world_intro"
  | "hud_tracker"
  | "hud_journal_entry"
  | "hud_pinecone_intro"
  | "market_welcome"
  | "market_cottage_entry"
  | "market_plaza_bounty"
  | "market_plaza_ranking"
  | "market_plaza_photo"
  | "market_pets"
  | "market_zen"
  | "market_tailor"
  | "market_gallery"
  | "market_cottage_buy"
  | "market_cottage_preset"
  | "market_cottage_save"
  | "journal"
  | "journal_guide"
  | "dialogue_choice"
  | "library_pick"
  | "library_overview"
  | "arena_start"
  | "arena_continue"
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
    id: "hud_pinecone_intro",
    title: "松果奖励与松荫集",
    version: 1,
    body: "右上角是你的松果余额：完成学习任务每新增获得 1 颗星，就会自动奖励 20 松果。通关第 1 章全部内容后，就能经由青松郡大地图或传送晶柱前往「松荫集」，用松果解锁装扮、伴宠与小屋家具。",
    replayableInWorld: true,
  },
  {
    id: "market_welcome",
    title: "欢迎来到松荫集",
    version: 1,
    body: "欢迎来到松荫集！这里是学子们交流与休整的生活街区：广场看板可看悬赏、星星榜与班级合影，周边还有松荫衣装铺、伴宠小院、禅卷书摊、松荫书院和你的专属学子小屋。",
    replayableInWorld: true,
  },
  {
    id: "market_cottage_entry",
    title: "学子小屋布置",
    version: 1,
    body: "欢迎回到专属学子小屋！点击右上角「装修小屋」按钮即可自由布置家具，走到画廊展板前还能打开学子展馆装裱得意代码。",
    replayableInWorld: true,
  },
  {
    id: "market_plaza_bounty",
    title: "薄弱点悬赏",
    version: 1,
    body: "这里汇总了已开放章节中尚未满星的任务，每补获 1 颗新星可再领 +20 松果，点击条目即可直达对应章节补星。",
  },
  {
    id: "market_plaza_ranking",
    title: "星星排行榜",
    version: 1,
    body: "这里展示本班同学在已开放章节累计获得的星星总数与排名，支持按姓名搜索，方便随时对照进度。",
  },
  {
    id: "market_plaza_photo",
    title: "班级合影墙",
    version: 1,
    body: "本班同学会穿着各自搭配的装束、称号与随行伴宠出现在合影墙上，点选任意同学即可近距离查看装扮。",
  },
  {
    id: "market_pets",
    title: "伴宠小院",
    version: 1,
    body: "可以用松果领养可爱的随行伴宠并切换出战；领养后在下方用 Python 赋值语句（如 name = \"团子\"）就能给它起名。",
  },
  {
    id: "market_zen",
    title: "禅卷书摊",
    version: 1,
    body: "消耗松果可逐卷解锁《Python 之禅》19 卷，每卷都有优雅写法与反例对照；集齐全部 19 卷即可获授「Pythonista」称号。",
  },
  {
    id: "market_tailor",
    title: "松荫衣装铺",
    version: 1,
    body: "右侧可挑选装束、天然植物染色与已解锁称号，左侧试衣镜会实时预览朝向和行走效果，试穿满意后再购买或保存穿戴。",
  },
  {
    id: "market_gallery",
    title: "学子展馆",
    version: 1,
    body: "在「代码装裱」页可以把正式通过的编程代码装入暖木相框并记录心得，切换到「学习纪念物」还能陈列你的成长奖章。",
  },
  {
    id: "market_cottage_buy",
    title: "挑选与购买家具",
    version: 1,
    body: "下方抽屉按分类展示全部家具：已拥有的点选即可摆放到地板或北墙，未拥有的可以直接用松果购买并立即布置。",
  },
  {
    id: "market_cottage_preset",
    title: "一键主题预设",
    version: 1,
    body: "上方可选择「一键主题预设」直接预览整套风格方案，暂未拥有的家具会以金色虚影显示并支持一键补齐购买。",
  },
  {
    id: "market_cottage_save",
    title: "保存布置与草稿",
    version: 1,
    body: "布置满意后点「保存布置」正式生效；未保存的调整也会自动保存为本地草稿，中途离开或下次回来都能继续编辑。",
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
    id: "library_overview",
    title: "资料总览与书卷阅读角",
    version: 1,
    body: "这里汇总了全部已开放章节的课件与参考资料，左侧可按章节切换目录，上方支持按关键词搜索，随时翻阅复习。",
  },
  {
    id: "arena_start",
    title: "无限训练场·开始抽题",
    version: 1,
    body: "在左侧按章节、题型、知识点或难度选好条件后，点「开始抽题」即可抽取 5 道热身题。训练场仅供自由巩固，不计星星也不产出松果。",
  },
  {
    id: "arena_continue",
    title: "无限训练场·继续抽题",
    version: 1,
    body: "做完本批题目或还想继续加练时，点「继续抽下一批」即可无缝续题；也可以在左侧调整筛选条件后重新抽题。",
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
    body: "每题提交后就会锁定。答完整轮，正确率达到 30%、60%、80% 可分别获得一星、二星、三星。",
    variants: {
      inline: {
        body: "随堂练穿插在课件中，作答后即可继续阅读并计入进度。",
      },
      objective: {
        body: "每题提交后就会锁定。答完整轮，正确率达到 30%、60%、80% 可分别获得一星、二星、三星。",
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
  library_overview: 74,
  library_pick: 72,
  arena_start: 74,
  arena_continue: 72,
  market_cottage_buy: 78,
  market_cottage_preset: 76,
  market_cottage_save: 74,
  market_plaza_bounty: 72,
  market_plaza_ranking: 72,
  market_plaza_photo: 72,
  market_pets: 72,
  market_zen: 72,
  market_tailor: 72,
  market_gallery: 72,
  journal_guide: 70,
  reading: 70,
  assessment: 68,
  world_welcome: 65,
  market_welcome: 65,
  market_cottage_entry: 62,
  world_intro: 60,
  hud_pinecone_intro: 58,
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
