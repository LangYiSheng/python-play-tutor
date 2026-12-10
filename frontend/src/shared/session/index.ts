import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { api, notify } from "../api";

import type {
  Activity,
  Classroom,
  Chapter,
  ChapterTasksResponse,
  NavigationRequest,
  PendingAmendment,
  TeleportMode,
  User,
  World,
} from "../types";
import { createWorkspaceNavigation } from "./navigation";
import { createWorldPosition } from "./position";
import {
  chapterRequirements,
  chapterStarSummary,
  isBossTask,
  taskStars,
  type ChapterTask,
  type TaskChapter,
} from "../chapterTasks";
import { clearChapterCaches, type ClearedChapterScope } from "../devTools";
import { createExperienceCoordinator } from "./experience";
import { mediaCache } from "../mediaCache";
import { pdfCache } from "../pdfCache";
import { clearStarCelebration } from "../starCelebration";
import { isMarketMap } from "../../game/config/worldConfig";
import { useStudentPreferences } from "../studentPreferences";
import { useTutorialGuide } from "../tutorialGuide";

// The session owns identity and classroom. Feature coordinators receive these
// refs explicitly; they never create competing stores or initialize each other.
export const useSession = defineStore("session", () => {
  const user = ref<User | null>(null);
  const classes = ref<Classroom[]>([]),
    classroomId = ref<number | null>(null);
  const currentClassroom = computed(
    () => classes.value.find((item) => item.id === classroomId.value) ?? null,
  );
  const world = ref<World | null>(null),
    trackedQuest = ref("");
  const wallet = computed(() => world.value?.wallet ?? world.value?.market?.wallet);
  const drafts = ref<Record<string, string>>({}),
    audioEnabled = ref(false);
  const canJoinClassroom = computed(() => user.value?.role === "student" && !user.value.town_preview);
  const audioOwnerKey = "pythontopia-reborn-audio-owner";
  watch(() => user.value?.id, id => {
    audioEnabled.value = id != null && sessionStorage.getItem(audioOwnerKey) === String(id);
    if (!audioEnabled.value) sessionStorage.removeItem(audioOwnerKey);
  }, { flush: "sync" });
  watch(audioEnabled, enabled => {
    if (enabled && user.value) sessionStorage.setItem(audioOwnerKey, String(user.value.id));
    else sessionStorage.removeItem(audioOwnerKey);
  }, { flush: "sync" });
  const navigationTarget = ref<NavigationRequest | null>(null);
  let loadGeneration = 0,
    classroomSwitchGeneration = 0;
  const navigation = createWorkspaceNavigation(user, classroomId);
  const position = createWorldPosition(user, classroomId, world);
  const studentPreferences = useStudentPreferences();
  const tutorialGuide = useTutorialGuide();
  let participation: ((stop?: boolean) => Promise<void>) | undefined;
  let authEpoch = 0;
  let taskGeneration = 0;
  let taskInvalidationEpoch = 0;
  let inFlightTasks: { key: string; promise: Promise<void> } | null = null;
  let verifiedNavigationAuth: {
    token: string | null;
    authEpoch: number;
    generation: number;
    user: User;
    at: number;
  } | null = null;
  function getAuthEpoch() {
    return authEpoch;
  }
  function clearNavigationAuth() {
    verifiedNavigationAuth = null;
  }
  function acceptNavigationAuth(
    verified: User,
    expectedToken: string | null = api.token(),
    expectedAuthEpoch: number = authEpoch,
  ) {
    if (
      !expectedToken ||
      expectedToken !== api.token() ||
      expectedAuthEpoch !== authEpoch
    ) {
      return;
    }
    verifiedNavigationAuth = {
      token: expectedToken,
      authEpoch: expectedAuthEpoch,
      generation: loadGeneration,
      user: verified,
      at: Date.now(),
    };
  }
  function consumeNavigationAuth(): User | null {
    const receipt = verifiedNavigationAuth;
    verifiedNavigationAuth = null;
    if (
      receipt &&
      receipt.token === api.token() &&
      receipt.authEpoch === authEpoch &&
      receipt.generation === loadGeneration &&
      Date.now() - receipt.at <= 10_000
    ) {
      return receipt.user;
    }
    return null;
  }
  function invalidateTasks() {
    const interruptedRefresh = inFlightTasks !== null;
    taskInvalidationEpoch++;
    taskGeneration++;
    inFlightTasks = null;
    return interruptedRefresh;
  }
  function registerParticipation(save: (stop?: boolean) => Promise<void>) {
    participation = save;
    return () => {
      if (participation === save) participation = undefined;
    };
  }
  async function flushParticipation(options?: { stop?: boolean }) {
    await participation?.(options?.stop ?? true);
    invalidateTasks();
  }
  const taskChapters = ref<TaskChapter[]>([]);
  const tasksLoaded = ref(false);
  const readingUpdates = new Map<string, { inlineEpoch: number; sent: number; applied: number }>();
  function readingUpdateState(key: string) {
    let state = readingUpdates.get(key);
    if (!state) {
      state = { inlineEpoch: 0, sent: 0, applied: 0 };
      readingUpdates.set(key, state);
    }
    return state;
  }
  function beginReadingHeartbeat(chapterId: number, materialId: number) {
    const key = `${chapterId}:${materialId}`;
    const state = readingUpdateState(key);
    const sent = ++state.sent;
    const inlineEpoch = state.inlineEpoch;
    return () => {
      if (readingUpdates.get(key) !== state || sent <= state.applied) return "superseded";
      state.applied = sent;
      return state.inlineEpoch === inlineEpoch ? "current" : "preserve-inline";
    };
  }
  const tasksPendingAmendment = ref<PendingAmendment | null>(null);
  function patchReadingTask(update: {
    chapterId?: number | null;
    materialId: number;
    inline_exercise_total?: number;
    inline_exercise_answered?: number;
    inline_exercise_correct?: number;
    stars?: number;
    completed?: boolean;
    next_star_hint?: string | null;
    chapter_stars_earned?: number;
    boss_unlocked?: boolean;
  }): ChapterTask | null {
    if (update.chapterId == null) return null;
    readingUpdateState(`${update.chapterId}:${update.materialId}`).inlineEpoch++;
    invalidateTasks();
    const chIdx = taskChapters.value.findIndex((chapter) => {
      if (update.chapterId != null && chapter.id !== update.chapterId) return false;
      return chapter.tasks.some(
        (task) => task.kind === "reading" && task.material_id === update.materialId,
      );
    });
    if (chIdx < 0) return null;
    const chapter = taskChapters.value[chIdx]!;
    const taskIdx = chapter.tasks.findIndex(
      (task) => task.kind === "reading" && task.material_id === update.materialId,
    );
    if (taskIdx < 0) return null;
    const prevTask = chapter.tasks[taskIdx]!;
    const prevStars = taskStars(prevTask);
    const maxStars = prevTask.max_stars ?? 3;
    const nextStars =
      typeof update.stars === "number"
        ? Math.max(prevStars, Math.min(maxStars, update.stars))
        : prevStars;
    const nextStarHint =
      nextStars >= maxStars
        ? null
        : update.next_star_hint !== undefined
          ? update.next_star_hint
          : prevTask.next_star_hint;
    const patchedTask: ChapterTask = {
      ...prevTask,
      ...(typeof update.inline_exercise_total === "number"
        ? { inline_exercise_total: update.inline_exercise_total }
        : {}),
      ...(typeof update.inline_exercise_answered === "number"
        ? { inline_exercise_answered: update.inline_exercise_answered }
        : {}),
      ...(typeof update.inline_exercise_correct === "number"
        ? { inline_exercise_correct: update.inline_exercise_correct }
        : {}),
      stars: nextStars,
      completed: Boolean(prevTask.completed || update.completed || nextStars >= 1),
      next_star_hint: nextStarHint,
    };
    const nextEarnedStars =
      typeof update.chapter_stars_earned === "number"
        ? Math.max(chapter.earned_stars, update.chapter_stars_earned)
        : chapter.earned_stars + Math.max(0, nextStars - prevStars);
    const nextBossUnlocked =
      typeof update.boss_unlocked === "boolean"
        ? Boolean(chapter.boss_unlocked || update.boss_unlocked)
        : Boolean(
            chapter.boss_unlocked ||
              (chapter.threshold_stars > 0 && nextEarnedStars >= chapter.threshold_stars),
          );
    const nextTasks = chapter.tasks.map((task, idx) => {
      if (idx === taskIdx) return patchedTask;
      if (nextBossUnlocked && isBossTask(task) && task.locked) {
        return { ...task, locked: false, lock_reason: null };
      }
      return task;
    });
    const nextChapter: TaskChapter = {
      ...chapter,
      earned_stars: nextEarnedStars,
      boss_unlocked: nextBossUnlocked,
      tasks: nextTasks,
    };
    taskChapters.value.splice(chIdx, 1, nextChapter);
    return patchedTask;
  }
  const tasksAmendmentKnown = ref(false);
  const amendmentRelocated = ref(false);
  const pendingAmendment = computed<PendingAmendment | null>(() => {
    if (tasksAmendmentKnown.value) return tasksPendingAmendment.value;
    return world.value?.pending_amendment ?? null;
  });
  const demoPass = computed(() => Boolean(user.value?.town_preview && world.value?.demo_pass));
  const orderedChapters = computed(() => {
    const worldChapterMeta = new Map(
      (world.value?.chapters ?? []).map((ch) => [ch.id, ch]),
    );
    if (tasksLoaded.value) {
      return taskChapters.value
        .map(({ id, title, order_index }) => {
          const meta = worldChapterMeta.get(id);
          return {
            id,
            title,
            order_index,
            available: true,
            ...(meta?.map_mode !== undefined ? { map_mode: meta.map_mode } : {}),
            ...(meta?.map_config !== undefined ? { map_config: meta.map_config } : {}),
            ...(meta?.map_revision !== undefined ? { map_revision: meta.map_revision } : {}),
          };
        })
        .sort((a, b) => a.order_index - b.order_index || a.id - b.id);
    }
    const chapters = new Map<number, Chapter>();
    for (const { id, title, order_index } of taskChapters.value) {
      chapters.set(id, { id, title, order_index, available: true });
    }
    for (const chapter of world.value?.chapters ?? []) {
      if (chapter.available) chapters.set(chapter.id, chapter);
      else chapters.delete(chapter.id);
    }
    return [...chapters.values()].sort((a, b) => a.order_index - b.order_index || a.id - b.id);
  });
  const chapterUnlockInfo = computed(() => {
    const unlocked = new Set<number>();
    const blockers = new Map<number, Chapter>();
    const list = orderedChapters.value;
    if (demoPass.value) {
      for (const chapter of list) unlocked.add(chapter.id);
      return { unlocked, blockers };
    }
    const serverUnlocked = world.value?.unlocked_chapter_ids ? new Set(world.value.unlocked_chapter_ids) : null;
    const serverCurrentIdx =
      world.value?.current_chapter_id != null
        ? list.findIndex((ch) => ch.id === world.value!.current_chapter_id)
        : -1;
    if (taskChapters.value.length > 0) {
      let blocker: Chapter | undefined;
      for (const [idx, chapter] of list.entries()) {
        const taskChapter = taskChapters.value.find((item) => item.id === chapter.id);
        if (blocker) {
          blockers.set(chapter.id, blocker);
          continue;
        }
        unlocked.add(chapter.id);
        const cleared = taskChapter
          ? Boolean(taskChapter.chapter_cleared || chapterRequirements(taskChapter).completed)
          : serverCurrentIdx > idx;
        if (!cleared) blocker = chapter;
      }
    } else if (serverUnlocked && serverUnlocked.size > 0) {
      let lastUnlocked: Chapter | undefined;
      for (const chapter of list) {
        if (serverUnlocked.has(chapter.id)) {
          unlocked.add(chapter.id);
          lastUnlocked = chapter;
        } else if (lastUnlocked) {
          blockers.set(chapter.id, lastUnlocked);
        } else if (list[0]) {
          blockers.set(chapter.id, list[0]);
        }
      }
    } else if (list[0]) {
      unlocked.add(list[0].id);
      for (const chapter of list.slice(1)) blockers.set(chapter.id, list[0]);
    }
    const activeId = world.value?.current_chapter_id;
    if (
      activeId != null &&
      (user.value?.town_preview || user.value?.dev_tools_enabled) &&
      list.some((ch) => ch.id === activeId)
    ) {
      unlocked.add(activeId);
      blockers.delete(activeId);
    }
    return { unlocked, blockers };
  });
  const unlockedChapterIds = computed(() => [...chapterUnlockInfo.value.unlocked]);
  function isChapterUnlocked(chapterId: number | null | undefined) {
    if (chapterId == null) return false;
    return chapterUnlockInfo.value.unlocked.has(chapterId);
  }
  function chapterLockReason(chapterId: number | null | undefined) {
    if (chapterId == null || isChapterUnlocked(chapterId)) return "";
    const blocker = chapterUnlockInfo.value.blockers.get(chapterId);
    return blocker
      ? `请先通关第 ${blocker.order_index} 章「${blocker.title}」，再进入此章。`
      : "请先通关前置章节，再进入此章。";
  }
  const latestUnlockedIncompleteChapter = computed(() => {
    let latest: Chapter | undefined;
    for (const chapter of orderedChapters.value) {
      if (!chapterUnlockInfo.value.unlocked.has(chapter.id)) continue;
      const taskChapter = taskChapters.value.find((item) => item.id === chapter.id);
      if (taskChapter && !chapterRequirements(taskChapter).completed) latest = chapter;
    }
    return latest;
  });
  const currentChapterId = computed(() => {
    if (!world.value) return null;
    if (isMarketMap(world.value.player.map_key)) return null;
    const raw = world.value.current_chapter_id === undefined
      ? orderedChapters.value[0]?.id ?? null : world.value.current_chapter_id;
    if (!orderedChapters.value.length) return tasksLoaded.value ? null : raw;
    if (raw != null && orderedChapters.value.some((ch) => ch.id === raw)) return raw;
    const unlocked = chapterUnlockInfo.value.unlocked;
    const fallback = [...orderedChapters.value].reverse().find((ch) => unlocked.has(ch.id));
    return fallback?.id ?? orderedChapters.value[0]?.id ?? null;
  });
  const chapterIndex = computed(() => orderedChapters.value.findIndex(ch => ch.id === currentChapterId.value));
  const currentChapter = computed(() => orderedChapters.value[chapterIndex.value]);
  const prevChapter = computed(() => orderedChapters.value[chapterIndex.value - 1]);
  const nextChapter = computed(() => chapterIndex.value >= 0 ? orderedChapters.value[chapterIndex.value + 1] : undefined);
  const currentTaskChapter = computed(() => taskChapters.value.find(ch => ch.id === currentChapterId.value));
  const currentChapterStars = computed(() => chapterStarSummary(currentTaskChapter.value));
  const requirements = computed(() => chapterRequirements(currentTaskChapter.value));
  const currentChapterCompleted = computed(() => requirements.value.completed);
  const remainingRequiredKinds = computed(() => requirements.value.kinds);
  const currentChapterRemainingSummary = computed(() => requirements.value.summary);
  const canUseChapterExit = computed(() => !!nextChapter.value && (demoPass.value || currentChapterCompleted.value) && isChapterUnlocked(nextChapter.value.id));
  async function refreshTasks(options?: { force?: boolean }) {
    const id = classroomId.value, owner = user.value?.id;
    if (!id) return;
    if (options?.force) invalidateTasks();
    const flightKey = `${owner ?? ""}:${id}:${experience.generation}:${taskInvalidationEpoch}`;
    if (inFlightTasks && inFlightTasks.key === flightKey) {
      return inFlightTasks.promise;
    }
    const capturedInvalidationEpoch = taskInvalidationEpoch;
    const generation = ++taskGeneration;
    const isTaskResultCurrent = () =>
      id === classroomId.value &&
      owner === user.value?.id &&
      generation === taskGeneration &&
      capturedInvalidationEpoch === taskInvalidationEpoch;
    const tracked = (async () => {
      const data = await api.get<ChapterTasksResponse>(`/chapter-tasks?classroom_id=${id}`);
      if (!isTaskResultCurrent()) return;
      const previousChapterId = world.value?.current_chapter_id ?? null;
      const previousOpenIds = (world.value?.chapters ?? [])
        .filter((ch) => ch.available)
        .map((ch) => ch.id)
        .sort((a, b) => a - b)
        .join(",");
      taskChapters.value = data.chapters;
      tasksLoaded.value = true;
      if (data.wallet && world.value) {
        world.value.wallet = data.wallet;
        if (world.value.market) {
          world.value.market.wallet = data.wallet;
        }
      }
      if ("pending_amendment" in data) {
        tasksPendingAmendment.value = data.pending_amendment ?? null;
        tasksAmendmentKnown.value = true;
        if (world.value) {
          world.value.pending_amendment = data.pending_amendment ?? null;
        }
      }
      const ws = navigation.workspace.value;
      if (ws && "activity_id" in ws && ws.kind === "practice") {
        const available = data.chapters.some(ch => ch.tasks.some(task => task.activity_id === ws.activity_id && (!task.locked || task.reopened)));
        if (!available) {
          navigation.open(null);
          notify("当前活动暂不可进入，请先达到本章星数门槛。");
        }
      }
      const nextOpenSet = new Set(data.chapters.map((ch) => ch.id));
      const nextOpenIds = [...nextOpenSet].sort((a, b) => a - b).join(",");
      const currentPaused = previousChapterId !== null && !nextOpenSet.has(previousChapterId);
      const currentInvalid = previousChapterId !== null && !isChapterUnlocked(previousChapterId);
      const amendmentNeedsRelocate = Boolean(
        !demoPass.value &&
          data.pending_amendment &&
          world.value &&
          world.value.current_chapter_id !== data.pending_amendment.chapter_id,
      );
      const chaptersChanged = Boolean(world.value) && (currentInvalid || previousOpenIds !== nextOpenIds || amendmentNeedsRelocate);
      const saved = world.value?.player, server = data.player_position;
      const positionChanged = saved && server && (
        saved.map_key !== server.map_key || saved.tile_x !== server.tile_x || saved.tile_y !== server.tile_y
      );
      if (chaptersChanged || positionChanged) {
        try {
          if (!await refresh()) return;
        } catch {
          return; // Keep the new task list and retry world synchronization on the next refresh.
        }
        if (!isTaskResultCurrent()) return;
        if (positionChanged) position.clearMapPosition();
        if (currentInvalid && world.value?.current_chapter_id !== previousChapterId) {
          position.clearMapPosition();
          const ws = navigation.workspace.value;
          if (ws) {
            const scopedToPrevious = "chapter_id" in ws && ws.chapter_id === previousChapterId;
            const practiceUnavailable = ws.kind === "practice" && !data.chapters.some(chapter =>
              isChapterUnlocked(chapter.id) && chapter.tasks.some(task => task.activity_id === ws.activity_id));
            // Older experience destinations used "lesson" for chapter content.
            const chapterContent = ["lesson", "taskList", "material"].includes(ws.kind) ||
              (ws.kind === "library" && ws.scope === "chapter");
            if (practiceUnavailable || (chapterContent && (scopedToPrevious || !("chapter_id" in ws) || ws.chapter_id == null))) {
              navigation.reset();
            }
          }
          const nextActive = currentChapter.value;
          const reason = currentPaused ? "原所在章节已暂停开放" : "章节进度已更新";
          notify(
            nextActive
              ? `${reason}，已自动切换至第 ${nextActive.order_index} 章「${nextActive.title}」。`
              : `${reason}，当前班级暂无开放章节，请等待老师开放。`,
          );
        } else if (previousChapterId === null && currentChapter.value) {
          notify(`已开放第 ${currentChapter.value.order_index} 章「${currentChapter.value.title}」，可以开始学习了。`);
        }
      }
    })().finally(() => {
      if (inFlightTasks?.promise === tracked) inFlightTasks = null;
    });
    inFlightTasks = { key: flightKey, promise: tracked };
    return tracked;
  }
  const experience = createExperienceCoordinator({
    user,
    classes,
    classroomId,
    world,
    invalidateRequests,
    preferences: studentPreferences,
    resetClientState() {
      readingUpdates.clear();
      clearStarCelebration();
      mediaCache.clear();
      pdfCache.clear();
      clearNavigationAuth();
      invalidateTasks();
      taskGeneration++; taskChapters.value = []; tasksLoaded.value = false;
      tasksPendingAmendment.value = null; tasksAmendmentKnown.value = false; amendmentRelocated.value = false;
      navigationTarget.value = null;
      trackedQuest.value = "";
      drafts.value = {};
      navigation.clearHistory();
      position.clearMapPosition();
      tutorialGuide.resetSession();
    },
  });
  function invalidateRequests() {
    authEpoch++;
    clearNavigationAuth();
    invalidateTasks();
    loadGeneration++;
    classroomSwitchGeneration++;
    taskGeneration++;
  }
  function notifyWorldRelocation(loaded: World | null | undefined) {
    const reason = loaded?.relocated_reason ?? loaded?.chapter_map?.relocated_reason;
    if (reason === "assessment_amended") {
      amendmentRelocated.value = true;
      return;
    }
    if (reason === "map_regenerated") {
      notify("本章学镇地图已更新，已为你定位至中心广场。");
    }
  }
  async function load(options?: { handoffToNavigation?: boolean }) {
    if (experience.resetBusy.value) return;
    const preverified = consumeNavigationAuth();
    const generation = ++loadGeneration;
    const token = api.token();
    const capturedAuthEpoch = authEpoch;
    const current = () =>
      generation === loadGeneration &&
      api.token() === token &&
      authEpoch === capturedAuthEpoch;
    const loadedUser = preverified ?? (await api.get<User>("/auth/me"));
    if (!current()) return;
    const loadedClasses = await api.get<Classroom[]>("/classrooms");
    if (!current()) return;
    let selectedId =
      user.value?.id === loadedUser.id ? classroomId.value : null;
    if (selectedId === null) {
      const saved = Number(
        sessionStorage.getItem(`classroom:${loadedUser.id}`),
      );
      if (loadedClasses.some((c) => c.id === saved)) selectedId = saved;
    }
    if (!loadedClasses.some((c) => c.id === selectedId))
      selectedId = loadedClasses[0]?.id ?? null;
    const loadedWorld = selectedId
      ? await api.get<World>(`/world?classroom_id=${selectedId}`)
      : null;
    if (!current()) return;
    user.value = loadedUser;
    classes.value = loadedClasses;
    classroomId.value = selectedId;
    world.value = loadedWorld;
    notifyWorldRelocation(loadedWorld);
    void studentPreferences.load(loadedUser.id).catch(() => undefined);
    if (options?.handoffToNavigation) {
      acceptNavigationAuth(loadedUser, token, authEpoch);
    }
  }
  async function refresh() {
    const id = classroomId.value,
      owner = user.value?.id,
      generation = experience.generation,
      originalWorld = world.value;
    if (!id || experience.resetBusy.value) return;
    const result = await api.get<World>(`/world?classroom_id=${id}`);
    if (
      classroomId.value === id &&
      user.value?.id === owner &&
      generation === experience.generation && world.value === originalWorld &&
      !experience.resetBusy.value
    ) {
      world.value = result;
      notifyWorldRelocation(result);
      return true;
    }
    return false;
  }
  async function switchClassroom(id: number) {
    if (experience.resetBusy.value) throw new Error("正在重新开始，请稍候。");
    if (!classes.value.some((item) => item.id === id))
      throw new Error("请先加入这个班级。");
    if (id === classroomId.value) return true;
    const generation = ++classroomSwitchGeneration;
    const owner = user.value?.id,
      previous = classroomId.value,
      token = api.token();
    const loadingGeneration = ++loadGeneration;
    const current = () =>
      generation === classroomSwitchGeneration &&
      loadingGeneration === loadGeneration &&
      owner === user.value?.id &&
      previous === classroomId.value &&
      token === api.token();
    await flushParticipation({ stop: false });
    if (!current()) return false;
    const result = await api.get<World>(`/world?classroom_id=${id}`);
    if (!current()) return false;
    await flushParticipation({ stop: true });
    if (!current()) return false;
    classroomId.value = id;
    world.value = result;
    notifyWorldRelocation(result);
    drafts.value = {};
    trackedQuest.value = "";
    navigation.clearHistory();
    await refreshTasks({ force: true });
    return true;
  }
  async function activity(id: string) {
    return api.get<Activity>(
      `/activities/${id}?classroom_id=${classroomId.value}`,
    );
  }

  function teleportToChapter(chapterId: number, mode: TeleportMode = "map_teleport", followUpTarget = "") {
    guideTo({ target: followUpTarget, chapterId, travelMode: mode });
  }
  function guideTo(key: NavigationRequest) {
    if (
      typeof key !== "string" &&
      key.chapterId != null &&
      key.chapterId !== currentChapterId.value &&
      !isChapterUnlocked(key.chapterId)
    ) {
      notify(chapterLockReason(key.chapterId));
      return;
    }
    navigation.open(null);
    navigationTarget.value = key;
  }
  watch(
    [() => user.value?.id, classroomId],
    ([nextUserId], [prevUserId]) => {
      if (prevUserId !== undefined && nextUserId !== prevUserId) {
        authEpoch++;
        studentPreferences.resetForLogout();
        tutorialGuide.resetSession();
      }
      readingUpdates.clear();
      clearStarCelebration();
      mediaCache.clear();
      pdfCache.clear();
      clearNavigationAuth();
      invalidateTasks();
      experience.invalidate();
      taskGeneration++; taskChapters.value = []; tasksLoaded.value = false;
      tasksPendingAmendment.value = null; tasksAmendmentKnown.value = false; amendmentRelocated.value = false;
      navigationTarget.value = null;
      if (navigation.workspace.value && ["teleport", "library", "taskList", "map", "arena"].includes(navigation.workspace.value.kind))
        navigation.reset();
    },
    { flush: "sync" },
  );
  watch(classroomId, (id) => {
    if (user.value && id)
      sessionStorage.setItem(`classroom:${user.value.id}`, String(id));
  });
  async function applyWorldMutation(mutation: { path: string; body: Record<string, unknown> }) {
    const owner = user.value?.id;
    const classroom = classroomId.value;
    const token = api.token();
    if (!owner || !classroom || experience.resetBusy.value) return false;
    const current = () => user.value?.id === owner && classroomId.value === classroom && api.token() === token;
    await experience.prepareExperience();
    if (!current()) return false;
    const result = await api.post<{ world?: World; cleared_scope?: ClearedChapterScope }>(mutation.path, mutation.body);
    if (!current()) return false;
    if (result.world) {
      position.clearMapPosition();
      world.value = result.world;
    }
    if (result.cleared_scope && clearChapterCaches(owner, classroom, result.cleared_scope).failedStorage) {
      notify("进度已重置，本机草稿未能完全清除。");
    }
    try {
      await refreshTasks({ force: true });
    } catch {
      notify("操作已完成，任务列表刷新失败。");
    }
    return current();
  }

  function reset() {
    readingUpdates.clear();
    clearStarCelebration();
    mediaCache.clear();
    pdfCache.clear();
    invalidateRequests();
    experience.invalidate();
    user.value = null;
    classes.value = [];
    classroomId.value = null;
    world.value = null;
    position.clearMapPosition();
    navigation.reset();
    drafts.value = {};
    trackedQuest.value = "";
    audioEnabled.value = false;
    sessionStorage.removeItem(audioOwnerKey);
    taskGeneration++; taskChapters.value = []; tasksLoaded.value = false;
    tasksPendingAmendment.value = null; tasksAmendmentKnown.value = false; amendmentRelocated.value = false;
    navigationTarget.value = null;
    studentPreferences.resetForLogout();
    tutorialGuide.resetSession();
    api.setToken(null);
  }
  return {
    user,
    classes,
    classroomId,
    currentClassroom,
    world,
    trackedQuest,
    drafts,
    audioEnabled,
    navigationTarget,
    mapPosition: position.mapPosition,
    setMapPosition: position.setMapPosition,
    clearMapPosition: position.clearMapPosition,
    workspace: navigation.workspace,
    open: navigation.open,
    navigate: navigation.navigate,
    back: navigation.back,
    canGoBack: navigation.canGoBack,
    previousWorkspace: navigation.previousWorkspace,
    orderedChapters, currentChapterId, currentChapter, currentTaskChapter, currentChapterStars, prevChapter, nextChapter,
    unlockedChapterIds, isChapterUnlocked, chapterLockReason, latestUnlockedIncompleteChapter,
    currentChapterCompleted, currentChapterRemainingSummary, remainingRequiredKinds, canUseChapterExit, teleportToChapter,
    pendingAmendment, amendmentRelocated,
    taskChapters, tasksLoaded, beginReadingHeartbeat, patchReadingTask, refreshTasks, invalidateTasks, registerParticipation, flushParticipation,
    getAuthEpoch, acceptNavigationAuth, consumeNavigationAuth,
    replace: navigation.replace,
    resetBusy: experience.resetBusy,
    restartCompleted: experience.restartCompleted,
    registerRestartPreparation: experience.registerRestartPreparation,
    prepareExperience: experience.prepareExperience,
    restartCurrentClassroom: experience.restartCurrentClassroom,
    applyWorldMutation, demoPass, wallet,
    load,
    refresh,
    canJoinClassroom,
    switchClassroom,
    activity,
    guideTo,
    reset,
  };
});
