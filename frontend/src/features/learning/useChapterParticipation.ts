import {
  onBeforeUnmount,
  onMounted,
  ref,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from "vue";
import { api } from "../../shared/api";
import { randomUUID } from "../../shared/uuid";
import { useSession } from "../../shared/session";
import { isBossTask, taskStars, type ChapterTask } from "../../shared/chapterTasks";
import { celebrateStarUp } from "../../shared/starCelebration";

interface ReadingHeartbeatResponse extends ChapterTask {
  chapter_stars_earned?: number;
  boss_unlocked?: boolean;
}

export interface ParticipationSample {
  page_id?: number;
  page_no?: number;
  visible: boolean;
  discard_previous?: boolean;
}

interface WireParticipationSample {
  page_id?: number;
  visible: boolean;
  discard_previous?: boolean;
}

interface QueuedParticipationPacket {
  packet: WireParticipationSample & { sequence: number; session_id: string };
  expectedPageNo?: number;
}

interface ParticipationSessionState {
  chapterId: number;
  materialId: number;
  sessionId: string;
  sequence: number;
  started: boolean;
  stopped: boolean;
  last?: ParticipationSample;
  queue: QueuedParticipationPacket[];
  pumping: boolean;
  drainPromise: Promise<void>;
  dwellPageId?: number;
  dwellPageNo?: number;
  dwellConfirmed: boolean;
  localVisiblePageId?: number;
  localVisibleSince?: number;
  periodicPending: boolean;
  failures: number;
}

const DWELL_CONFIRM_MS = 1200;
const MIN_LOCAL_DWELL_MS = 1000;
const PERIODIC_MIN_MS = 4800;
const PERIODIC_JITTER_MS = 400;
const MAX_BACKOFF_MS = 12000;

function toWireSample(
  value: ParticipationSample,
  discardPrevious: boolean,
): WireParticipationSample {
  const wire: WireParticipationSample = {
    visible: value.visible,
  };
  if (value.page_id !== undefined) wire.page_id = value.page_id;
  if (discardPrevious) wire.discard_previous = true;
  return wire;
}

function hasServerVisitedList(task: ChapterTask | null | undefined): boolean {
  if (!task) return false;
  return (
    Array.isArray(task.visited_page_ids) || Array.isArray(task.visited_pages)
  );
}

function isPageConfirmedInTask(
  task: ChapterTask | null | undefined,
  pageId: number,
  pageNo?: number,
): boolean {
  if (!task) return false;
  if (Array.isArray(task.visited_page_ids)) {
    if (task.visited_page_ids.includes(pageId)) return true;
    if (pageNo === undefined) return false;
  }
  if (Array.isArray(task.visited_pages) && pageNo !== undefined) {
    return task.visited_pages.includes(pageNo);
  }
  return false;
}

export function useChapterParticipation(
  chapterIdInput: MaybeRefOrGetter<number | undefined>,
  materialIdInput: MaybeRefOrGetter<number | undefined>,
  sample: Ref<ParticipationSample | null>,
) {
  const session = useSession();
  const classroom = session.classroomId;
  const owner = session.user?.id;
  const error = ref("");
  const latestTask = ref<ChapterTask | null>(null);

  let active = true;
  let mounted = false;
  let activeSession: ParticipationSessionState | undefined;
  let lastSessionDrain: Promise<void> = Promise.resolve();
  let periodicTimer: ReturnType<typeof setTimeout> | undefined;
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  let releaseReset: (() => void) | undefined;
  let unregister: (() => void) | undefined;

  const current = () =>
    session.classroomId === classroom && session.user?.id === owner;

  function isDocumentHidden() {
    return document.visibilityState === "hidden" || document.hidden;
  }

  function clearConfirmTimer() {
    if (confirmTimer !== undefined) {
      clearTimeout(confirmTimer);
      confirmTimer = undefined;
    }
  }

  function clearPeriodicTimer() {
    if (periodicTimer !== undefined) {
      clearTimeout(periodicTimer);
      periodicTimer = undefined;
    }
  }

  function shouldSchedulePeriodic(target = activeSession) {
    return (
      mounted &&
      active &&
      current() &&
      target != null &&
      target === activeSession &&
      !target.stopped &&
      ((!isDocumentHidden() && sample.value?.visible === true) ||
        target.queue.length > 0)
    );
  }

  function schedulePeriodicTimer(expectedTarget = activeSession) {
    clearPeriodicTimer();
    if (
      !expectedTarget ||
      expectedTarget.pumping ||
      !shouldSchedulePeriodic(expectedTarget)
    ) {
      return;
    }
    const base = PERIODIC_MIN_MS + Math.random() * PERIODIC_JITTER_MS;
    const delay =
      expectedTarget.failures > 0
        ? Math.min(
            MAX_BACKOFF_MS,
            base * Math.pow(1.5, Math.min(expectedTarget.failures, 3)),
          )
        : base;
    periodicTimer = setTimeout(() => {
      periodicTimer = undefined;
      triggerPeriodic(expectedTarget);
    }, delay);
  }

  function evaluateDwellAfterSettle(
    target: ParticipationSessionState,
    settledItem: QueuedParticipationPacket,
    latestResponse: ChapterTask | undefined,
  ) {
    const value = settledItem.packet;
    if (
      !active ||
      !current() ||
      activeSession !== target ||
      target.stopped ||
      !value.visible ||
      value.page_id === undefined ||
      !target.started ||
      !target.last?.visible ||
      target.last.page_id !== value.page_id ||
      target.dwellPageId !== value.page_id
    ) {
      return;
    }
    const resolvedPageNo = settledItem.expectedPageNo ?? target.dwellPageNo;
    if (hasServerVisitedList(latestResponse)) {
      if (
        isPageConfirmedInTask(latestResponse, value.page_id, resolvedPageNo)
      ) {
        target.dwellConfirmed = true;
        clearConfirmTimer();
      } else {
        target.dwellConfirmed = false;
      }
    } else if (
      target.localVisibleSince !== undefined &&
      Date.now() - target.localVisibleSince >= MIN_LOCAL_DWELL_MS
    ) {
      target.dwellConfirmed = true;
      clearConfirmTimer();
    }

    if (!target.dwellConfirmed && confirmTimer === undefined) {
      const expectedPageId = value.page_id;
      confirmTimer = setTimeout(() => {
        confirmTimer = undefined;
        if (
          active &&
          current() &&
          activeSession === target &&
          !target.stopped &&
          target.started &&
          target.last?.visible &&
          target.last.page_id === expectedPageId &&
          !target.dwellConfirmed
        ) {
          triggerPeriodic(target);
        }
      }, DWELL_CONFIRM_MS);
    }
  }

  function pumpSessionQueue(target: ParticipationSessionState): Promise<void> {
    if (target.pumping) return target.drainPromise;
    if (!current() || classroom == null || target.queue.length === 0) {
      return Promise.resolve();
    }
    if (activeSession === target) clearPeriodicTimer();
    target.pumping = true;
    const url = "/chapter-tasks/reading/heartbeat";

    const run = (async () => {
      try {
        await Promise.resolve();
        while (target.queue.length > 0 && current()) {
          const head = target.queue[0]!;
          const settleHeartbeat = session.beginReadingHeartbeat(target.chapterId, target.materialId);
          const task = await api.post<ReadingHeartbeatResponse>(url, {
            classroom_id: classroom,
            chapter_id: target.chapterId,
            material_id: target.materialId,
            ...head.packet,
          });
          if (target.queue[0] === head) {
            target.queue.shift();
          }
          target.failures = 0;
          if (!current()) return;
          const freshness = settleHeartbeat();
          if (freshness === "superseded") continue;
          const staleAgainstInline = freshness === "preserve-inline";
          const interruptedRefresh = !staleAgainstInline && session.invalidateTasks();
          const normalizedTask: ChapterTask =
            task.material_id === undefined
              ? { ...task, material_id: target.materialId }
              : task;
          const chapter = session.taskChapters.find(
            (c) => c.id === target.chapterId,
          );
          const rows = chapter?.tasks;
          const idx = rows?.findIndex((t) => t.id === normalizedTask.id) ?? -1;
          const existingTask = rows && idx >= 0 ? rows[idx]! : undefined;
          const previousLocalTask = activeSession === target ? latestTask.value : null;
          if (staleAgainstInline && !existingTask) continue;
          const prevStars = existingTask
            ? taskStars(existingTask)
            : previousLocalTask
              ? taskStars(previousLocalTask)
              : 0;
          const prevBossUnlocked = Boolean(chapter?.boss_unlocked);
          const prevChapterEarned = chapter?.earned_stars ?? 0;
          const chapterThreshold = chapter?.threshold_stars ?? 0;
          const hasBoss = Boolean(
            chapter &&
              ((chapter.boss_summary?.total ?? 0) > 0 ||
                chapter.tasks.some(isBossTask)),
          );
          const mergedTask: ChapterTask = existingTask
            ? staleAgainstInline
              ? {
                  ...existingTask,
                  ...normalizedTask,
                  stars: Math.max(taskStars(existingTask), taskStars(normalizedTask)),
                  completed: existingTask.completed || normalizedTask.completed,
                  inline_exercise_total:
                    existingTask.inline_exercise_total ??
                    normalizedTask.inline_exercise_total,
                  inline_exercise_answered:
                    existingTask.inline_exercise_answered ??
                    normalizedTask.inline_exercise_answered,
                  inline_exercise_correct:
                    existingTask.inline_exercise_correct ??
                    normalizedTask.inline_exercise_correct,
                  next_star_hint:
                    Math.max(taskStars(existingTask), taskStars(normalizedTask)) >=
                    (existingTask.max_stars ?? 3)
                      ? null
                      : existingTask.next_star_hint,
                }
              : { ...existingTask, ...normalizedTask }
            : normalizedTask;
          if (rows && idx >= 0) {
            rows[idx] = mergedTask;
          }
          const nextStars =
            typeof mergedTask.stars === "number" ? mergedTask.stars : prevStars;
          const starDelta = Math.max(0, nextStars - prevStars);
          const nextChapterEarned =
            typeof task.chapter_stars_earned === "number"
              ? Math.max(prevChapterEarned, task.chapter_stars_earned)
              : chapter
                ? prevChapterEarned + starDelta
                : undefined;
          const nextBossUnlocked =
            typeof task.boss_unlocked === "boolean"
              ? Boolean(prevBossUnlocked || task.boss_unlocked)
              : Boolean(
                  prevBossUnlocked ||
                    (chapterThreshold > 0 &&
                      nextChapterEarned !== undefined &&
                      nextChapterEarned >= chapterThreshold),
                );
          const bossNewlyUnlocked =
            !prevBossUnlocked &&
            nextBossUnlocked &&
            hasBoss;
          if (chapter) {
            if (nextChapterEarned !== undefined) {
              chapter.earned_stars = Math.max(chapter.earned_stars, nextChapterEarned);
            }
            if (nextBossUnlocked) {
              chapter.boss_unlocked = true;
            }
          }
          if (active && activeSession === target) {
            latestTask.value = mergedTask;
            error.value = "";
            if (((existingTask || previousLocalTask) && nextStars > prevStars) || bossNewlyUnlocked) {
              celebrateStarUp({
                source: "reading",
                stars: nextStars,
                prevStars,
                maxStars: mergedTask.max_stars ?? 3,
                bossUnlocked: bossNewlyUnlocked,
                chapterEarned: nextChapterEarned,
                chapterThreshold: chapterThreshold > 0 ? chapterThreshold : undefined,
                hasBoss,
              });
            }
          }
          if (interruptedRefresh || starDelta > 0 || bossNewlyUnlocked) {
            void session.refreshTasks({ force: true }).catch(() => undefined);
          }
          if (target.queue.length === 0) {
            evaluateDwellAfterSettle(target, head, mergedTask);
          }
        }
      } catch (e) {
        target.failures++;
        if (active && current() && activeSession === target) {
          error.value = e instanceof Error ? e.message : "学习进度保存失败";
        }
        throw e;
      } finally {
        target.pumping = false;
        if (mounted && active && current() && activeSession === target && !target.stopped) {
          if (target.failures === 0 && target.queue.length > 0) {
            void pumpSessionQueue(target).catch(() => undefined);
          } else if (target.failures === 0 && target.periodicPending) {
            target.periodicPending = false;
            triggerPeriodic(target);
          } else {
            schedulePeriodicTimer(target);
          }
        }
      }
    })();

    target.drainPromise = run;
    lastSessionDrain = run.catch(() => undefined);
    return run;
  }

  function enqueueSnapshot(
    target: ParticipationSessionState,
    stop = false,
    isPeriodic = false,
  ): Promise<void> {
    if (!current()) return target.drainPromise;

    if (isPeriodic) {
      if (target.pumping) {
        if (!target.stopped) target.periodicPending = true;
        return target.drainPromise;
      }
      if (target.queue.length > 0) {
        if (!target.stopped && !isDocumentHidden() && sample.value?.visible === true) {
          target.periodicPending = true;
        }
        return pumpSessionQueue(target);
      }
    }

    if (stop && target.stopped) {
      return target.queue.length > 0 ? pumpSessionQueue(target) : target.drainPromise;
    }

    target.periodicPending = false;
    const now = Date.now();
    const next = !stop && activeSession === target ? sample.value : null;
    const visible = !stop && !isDocumentHidden() && next?.visible === true;

    let discardPrevious = false;
    const prevPageId = target.localVisiblePageId;
    const prevSince = target.localVisibleSince;
    const leavingPreviousPage =
      prevPageId !== undefined && (!visible || next?.page_id !== prevPageId);

    if (leavingPreviousPage) {
      if (activeSession === target) clearConfirmTimer();
      if (
        target.started &&
        prevSince !== undefined &&
        now - prevSince < MIN_LOCAL_DWELL_MS
      ) {
        discardPrevious = true;
      }
      target.localVisiblePageId = undefined;
      target.localVisibleSince = undefined;
      target.dwellPageId = undefined;
      target.dwellPageNo = undefined;
      target.dwellConfirmed = false;
    }

    if (!visible) {
      if (activeSession === target) clearConfirmTimer();
      target.localVisiblePageId = undefined;
      target.localVisibleSince = undefined;
      target.dwellPageId = undefined;
      target.dwellPageNo = undefined;
      target.dwellConfirmed = false;
    } else if (next?.page_id !== undefined) {
      if (target.localVisiblePageId !== next.page_id) {
        if (activeSession === target) clearConfirmTimer();
        target.localVisiblePageId = next.page_id;
        target.localVisibleSince = now;
        target.dwellPageId = next.page_id;
        target.dwellPageNo = next.page_no;
        target.dwellConfirmed = false;
      } else if (next.page_no !== undefined) {
        target.dwellPageNo = next.page_no;
      }
    } else {
      if (activeSession === target) clearConfirmTimer();
      target.localVisiblePageId = undefined;
      target.localVisibleSince = undefined;
      target.dwellPageId = undefined;
      target.dwellPageNo = undefined;
      target.dwellConfirmed = false;
    }

    if (stop) {
      target.stopped = true;
    }

    if (!visible && !target.started) {
      if (activeSession === target && target.queue.length === 0) {
        clearPeriodicTimer();
      }
      return target.queue.length > 0 ? pumpSessionQueue(target) : target.drainPromise;
    }

    const cleanValue: ParticipationSample = visible
      ? { ...next!, visible: true }
      : {
          ...target.last,
          visible: false,
        };
    delete cleanValue.discard_previous;
    target.last = cleanValue;
    target.started = visible;
    const wireValue = toWireSample(cleanValue, discardPrevious);
    target.queue.push({
      packet: {
        ...wireValue,
        sequence: ++target.sequence,
        session_id: target.sessionId,
      },
      expectedPageNo: cleanValue.page_no,
    });
    return pumpSessionQueue(target);
  }

  function triggerPeriodic(expectedTarget = activeSession) {
    if (
      !mounted ||
      !active ||
      !current() ||
      !activeSession ||
      activeSession !== expectedTarget ||
      activeSession.stopped
    ) {
      return;
    }
    void enqueueSnapshot(activeSession, false, true).catch(() => undefined);
  }

  function record(stop = false) {
    if (!activeSession) return lastSessionDrain;
    return enqueueSnapshot(activeSession, stop, false);
  }

  function observeBoundary() {
    if (!activeSession || activeSession.stopped) return;
    void enqueueSnapshot(activeSession, false, false).catch(() => undefined);
  }

  function retry() {
    if (!activeSession) return;
    if (activeSession.queue.length > 0) {
      void pumpSessionQueue(activeSession).catch(() => undefined);
      return;
    }
    triggerPeriodic(activeSession);
  }

  function syncTargetSession() {
    const cId = toValue(chapterIdInput);
    const mId = toValue(materialIdInput);
    const valid =
      typeof cId === "number" &&
      cId > 0 &&
      typeof mId === "number" &&
      mId > 0;
    if (
      valid &&
      activeSession &&
      activeSession.chapterId === cId &&
      activeSession.materialId === mId &&
      !activeSession.stopped
    ) {
      return;
    }
    const previous = activeSession;
    activeSession = undefined;
    clearConfirmTimer();
    clearPeriodicTimer();
    latestTask.value = null;
    if (previous && mounted && current()) {
      void enqueueSnapshot(previous, true, false).catch(() => undefined);
    }
    if (valid) {
      activeSession = {
        chapterId: cId,
        materialId: mId,
        sessionId: randomUUID(),
        sequence: 0,
        started: false,
        stopped: false,
        queue: [],
        pumping: false,
        drainPromise: Promise.resolve(),
        dwellConfirmed: false,
        periodicPending: false,
        failures: 0,
      };
    }
    if (mounted && active && activeSession) {
      observeBoundary();
      schedulePeriodicTimer(activeSession);
    }
  }

  syncTargetSession();

  watch(
    () => [toValue(chapterIdInput), toValue(materialIdInput)],
    () => {
      syncTargetSession();
    },
  );

  watch(
    [
      () => sample.value?.visible,
      () => sample.value?.page_id,
    ],
    observeBoundary,
    { flush: "post" },
  );

  onMounted(() => {
    mounted = true;
    releaseReset = session.registerRestartPreparation(() => record(true));
    unregister = session.registerParticipation((stop = true) => record(stop));
    document.addEventListener("visibilitychange", observeBoundary);
    if (activeSession) {
      observeBoundary();
      schedulePeriodicTimer(activeSession);
    }
  });

  onBeforeUnmount(() => {
    const closing = activeSession;
    active = false;
    mounted = false;
    activeSession = undefined;
    clearConfirmTimer();
    clearPeriodicTimer();
    unregister?.();
    document.removeEventListener("visibilitychange", observeBoundary);
    const closingDrain = closing
      ? enqueueSnapshot(closing, true, false)
      : lastSessionDrain;
    void closingDrain
      .catch(() => undefined)
      .finally(() => releaseReset?.());
  });

  return {
    error,
    retry,
    latestTask,
    flush: () => record(false),
    stop: () => record(true),
  };
}
