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
import type { ChapterTask } from "../../shared/chapterTasks";

export interface ParticipationSample {
  page_id?: number;
  page_no?: number;
  position?: number;
  playing?: boolean;
  playback_rate?: number;
  visible: boolean;
  discard_previous?: boolean;
}

interface WireParticipationSample {
  page_id?: number;
  position?: number;
  playing?: boolean;
  playback_rate?: number;
  visible: boolean;
  discard_previous?: boolean;
}

interface ParticipationSessionState {
  chapterId: number;
  materialId: number;
  sessionId: string;
  sequence: number;
  started: boolean;
  last?: ParticipationSample;
  retry?: WireParticipationSample & { sequence: number; session_id: string };
  dwellPageId?: number;
  dwellPageNo?: number;
  dwellConfirmed: boolean;
  localVisiblePageId?: number;
  localVisibleSince?: number;
}

const DWELL_CONFIRM_MS = 1200;
const MIN_LOCAL_DWELL_MS = 1000;

function toWireSample(
  value: ParticipationSample,
  discardPrevious: boolean,
): WireParticipationSample {
  const wire: WireParticipationSample = {
    visible: value.visible,
  };
  if (value.page_id !== undefined) wire.page_id = value.page_id;
  if (value.position !== undefined) wire.position = value.position;
  if (value.playing !== undefined) wire.playing = value.playing;
  if (value.playback_rate !== undefined) wire.playback_rate = value.playback_rate;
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
  let timer: ReturnType<typeof setInterval> | undefined;
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  let releaseReset: (() => void) | undefined;
  let unregister: (() => void) | undefined;
  let pending = Promise.resolve();

  const current = () =>
    session.classroomId === classroom && session.user?.id === owner;

  function clearConfirmTimer() {
    if (confirmTimer !== undefined) {
      clearTimeout(confirmTimer);
      confirmTimer = undefined;
    }
  }

  function syncIntervalTimer() {
    if (mounted && active && activeSession) {
      if (timer === undefined) {
        timer = setInterval(observe, 5000);
      }
    } else if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  async function sendForSession(
    target: ParticipationSessionState,
    value: WireParticipationSample,
    expectedPageNo?: number,
  ) {
    if (!current()) return;
    const url = `/chapters/${target.chapterId}/materials/${target.materialId}/participation?classroom_id=${classroom}`;
    let latestResponse: ChapterTask | undefined;
    const submit = async (
      packet: WireParticipationSample & { sequence: number; session_id: string },
    ) => {
      target.retry = packet;
      const task = await api.post<ChapterTask>(url, packet);
      target.retry = undefined;
      latestResponse = task;
      if (!current()) return;
      const normalizedTask: ChapterTask =
        task.material_id === undefined
          ? { ...task, material_id: target.materialId }
          : task;
      const rows = session.taskChapters.find(
        (c) => c.id === target.chapterId,
      )?.tasks;
      const idx = rows?.findIndex((t) => t.id === normalizedTask.id) ?? -1;
      if (rows && idx >= 0) {
        rows[idx] = { ...rows[idx]!, ...normalizedTask };
      }
      if (active && activeSession === target) {
        latestTask.value = normalizedTask;
        error.value = "";
      }
    };
    if (target.retry) await submit(target.retry);
    await submit({
      ...value,
      sequence: ++target.sequence,
      session_id: target.sessionId,
    });

    if (
      active &&
      current() &&
      activeSession === target &&
      value.visible &&
      value.page_id !== undefined &&
      target.started &&
      target.last?.visible &&
      target.last.page_id === value.page_id &&
      target.dwellPageId === value.page_id
    ) {
      const resolvedPageNo = expectedPageNo ?? target.dwellPageNo;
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
            target.started &&
            target.last?.visible &&
            target.last.page_id === expectedPageId &&
            !target.dwellConfirmed
          ) {
            observe();
          }
        }, DWELL_CONFIRM_MS);
      }
    }
  }

  function recordForSession(target: ParticipationSessionState, stop = false) {
    if (!current()) return pending;
    const now = Date.now();
    const next = activeSession === target ? sample.value : null;
    const visible = !stop && !document.hidden && next?.visible === true;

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

    if (!visible && !target.started && !target.retry) return pending;

    const cleanValue: ParticipationSample = visible
      ? { ...next!, visible: true }
      : {
          ...target.last,
          visible: false,
          ...(target.last?.position !== undefined
            ? {
                position: next?.position ?? target.last.position,
                playing: false,
              }
            : {}),
        };
    delete cleanValue.discard_previous;
    target.last = cleanValue;
    target.started = visible;
    const wireValue = toWireSample(cleanValue, discardPrevious);
    const expectedPageNo = cleanValue.page_no;
    pending = pending
      .catch(() => undefined)
      .then(() => sendForSession(target, wireValue, expectedPageNo));
    void pending.catch((e) => {
      if (active && current() && activeSession === target) {
        error.value = e instanceof Error ? e.message : "学习进度保存失败";
      }
    });
    return pending;
  }

  function record(stop = false) {
    if (!activeSession) return pending;
    return recordForSession(activeSession, stop);
  }

  function observe() {
    void record().catch(() => undefined);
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
      activeSession.materialId === mId
    ) {
      return;
    }
    const previous = activeSession;
    activeSession = undefined;
    clearConfirmTimer();
    latestTask.value = null;
    if (previous && mounted && current()) {
      void recordForSession(previous, true).catch(() => undefined);
    }
    if (valid) {
      activeSession = {
        chapterId: cId,
        materialId: mId,
        sessionId: randomUUID(),
        sequence: 0,
        started: false,
        dwellConfirmed: false,
      };
    }
    syncIntervalTimer();
    if (mounted && active && activeSession) {
      observe();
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
      () => sample.value?.playing,
      () => sample.value?.playback_rate,
    ],
    observe,
    { flush: "post" },
  );

  onMounted(() => {
    mounted = true;
    releaseReset = session.registerRestartPreparation(() => record(true));
    unregister = session.registerParticipation(() => record(true));
    document.addEventListener("visibilitychange", observe);
    syncIntervalTimer();
    if (activeSession) {
      observe();
    }
  });

  onBeforeUnmount(() => {
    active = false;
    mounted = false;
    clearConfirmTimer();
    syncIntervalTimer();
    unregister?.();
    document.removeEventListener("visibilitychange", observe);
    void record(true)
      .catch(() => undefined)
      .finally(() => releaseReset?.());
  });

  return { error, retry: observe, latestTask, flush: () => record(true) };
}
