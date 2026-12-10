import {
  narrationApi,
  canRetryNarrationJob,
  type CalibrationReport,
  type MaterialVoiceMode,
  type NarrationAudioStatus,
  type NarrationJobState,
  type NarrationList,
  type NarrationPage,
  type NarrationQuota,
  type ScriptStyleOptions,
  type ScriptStylePreset,
} from "@/features/materials/narration/api";
import { formatVoiceDisplayName } from "./voice-labels";
import { toast } from "@/components/ui/toast";
import { errorMessage, token } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { voiceApi, type TeacherVoice } from "@/lib/voice-api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

class JobWaitCancelledError extends Error {
  constructor() {
    super("Job wait cancelled");
    this.name = "JobWaitCancelledError";
  }
}

function isJobWaitCancelled(error: unknown): boolean {
  return (
    error instanceof JobWaitCancelledError ||
    (typeof error === "object" &&
      error !== null &&
      "name" in error &&
      (error as { name?: unknown }).name === "JobWaitCancelledError")
  );
}

function pipelineJobKey(state: NarrationJobState): string {
  if (state.id !== null && state.id !== undefined) {
    return `id:${state.id}`;
  }
  return `ts:${state.started_at ?? "legacy"}:${state.total}`;
}

type JobWaiter = {
  minSeq: number;
  resolve: (state: NarrationJobState) => void;
  reject: (error: Error) => void;
  deadlineId: number;
};

export function useNarrationReview(
  courseId: number,
  materialId: number,
  initialPage?: number,
  jumpTarget?: { pageNo: number; seq: number } | null,
  onKnowledgeUpdated?: () => void,
  taskRevision = 0,
) {
  const [data, setData] = useState<NarrationList | null>(null);
  const [quota, setQuota] = useState<NarrationQuota | null>(null);
  const [report, setReport] = useState<CalibrationReport | null>(null);
  const [audioState, setAudioState] = useState<NarrationAudioStatus | null>(
    null,
  );
  const [pageNo, setPageNo] = useState<number | null>(null);
  const scopeKey = `${courseId}:${materialId}`;
  const [draftScopeKey, setDraftScopeKey] = useState(scopeKey);
  const [draftsByPage, setDraftsByPage] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [job, setJob] = useState<NarrationJobState | null>(null);
  const [stylePreset, setStylePreset] = useState<ScriptStylePreset>("natural");
  const [customStyle, setCustomStyle] = useState("");
  const [usePacing, setUsePacing] = useState(false);
  const [sectionMinutes, setSectionMinutes] = useState(10);
  const [chapterMinutes, setChapterMinutes] = useState(90);
  const [myVoices, setMyVoices] = useState<TeacherVoice[]>([]);
  const [speechStyleDirty, setSpeechStyleDirty] = useState(false);
  const [jumpWarning, setJumpWarning] = useState("");

  const mountedRef = useRef(true);
  const materialEpochRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const dataRef = useRef<NarrationList | null>(null);
  const draftsByPageRef = useRef<Record<number, string>>({});
  const draftVersionByPageRef = useRef<Record<number, number>>({});
  const inFlightSubmitPagesRef = useRef<Record<number, number>>({});
  const notifiedPipelineJobsRef = useRef<Set<string>>(new Set());
  const loadSeqRef = useRef(0);
  const requestSeqRef = useRef(0);
  const adoptedSnapshotSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const silentAbortRef = useRef<AbortController | null>(null);
  const silentInFlightRef = useRef<Promise<void> | null>(null);
  const silentPendingRef = useRef(false);
  const lastProgressKey = useRef("");
  const onKnowledgeUpdatedRef = useRef(onKnowledgeUpdated);
  onKnowledgeUpdatedRef.current = onKnowledgeUpdated;
  const initialPageRef = useRef(initialPage);
  initialPageRef.current = initialPage;
  const jobCtlRef = useRef<{
    pollNow: (explicit?: boolean) => Promise<NarrationJobState | null>;
    waitForTerminal: () => Promise<NarrationJobState>;
  } | null>(null);

  if (prevScopeKeyRef.current !== scopeKey) {
    prevScopeKeyRef.current = scopeKey;
    materialEpochRef.current += 1;
    dataRef.current = null;
    draftsByPageRef.current = {};
    draftVersionByPageRef.current = {};
    inFlightSubmitPagesRef.current = {};
    notifiedPipelineJobsRef.current = new Set();
    adoptedSnapshotSeqRef.current = 0;
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    silentAbortRef.current?.abort();
    silentAbortRef.current = null;
    silentInFlightRef.current = null;
    silentPendingRef.current = false;
  }

  let activeDraftsByPage = draftsByPage;
  if (draftScopeKey !== scopeKey) {
    setDraftScopeKey(scopeKey);
    if (Object.keys(draftsByPage).length > 0) {
      setDraftsByPage({});
    }
    setData(null);
    setQuota(null);
    setReport(null);
    setAudioState(null);
    setPageNo(null);
    setJob(null);
    setBusy("");
    setError("");
    setSpeechStyleDirty(false);
    setJumpWarning("");
    activeDraftsByPage = {};
  }

  const isCurrentEpoch = useCallback((epoch: number): boolean => {
    return mountedRef.current && materialEpochRef.current === epoch;
  }, []);

  const getCurrentEpoch = useCallback((): number => {
    return materialEpochRef.current;
  }, []);

  const notifyPipelineDoneOnce = useCallback(
    (state: NarrationJobState, epoch: number) => {
      if (!isCurrentEpoch(epoch)) return;
      if (state.kind !== "pipeline" || state.status !== "done") return;
      const key = pipelineJobKey(state);
      if (notifiedPipelineJobsRef.current.has(key)) return;
      notifiedPipelineJobsRef.current.add(key);
      onKnowledgeUpdatedRef.current?.();
    },
    [isCurrentEpoch],
  );

  const applyAdoptedSnapshot = useCallback(
    (
      list: NarrationList,
      limits: NarrationQuota,
      sound: NarrationAudioStatus,
    ) => {
      dataRef.current = list;
      setData(list);
      setQuota(limits);
      setAudioState(sound);
      setBusy((prev) => (prev === "load" ? "" : prev));
      setPageNo((current) => {
        if (current !== null && list.pages.some((p) => p.page_no === current)) {
          return current;
        }
        const preferred = current ?? initialPageRef.current;
        return (
          list.pages.find((p) => p.page_no === preferred)?.page_no ??
          list.pages[0]?.page_no ??
          null
        );
      });
    },
    [],
  );

  const selectPageNo = useCallback(
    (next: number | null | ((prev: number | null) => number | null)) => {
      setJumpWarning("");
      setPageNo(next);
    },
    [],
  );
  const clearJumpWarning = useCallback(() => setJumpWarning(""), []);

  const getPageDraftVersion = useCallback((targetPageNo: number): number => {
    return draftVersionByPageRef.current[targetPageNo] ?? 0;
  }, []);

  const clearPageDraft = useCallback(
    (
      targetPageNo: number,
      expectedVersion?: number,
      expectedEpoch?: number,
    ) => {
      if (expectedEpoch !== undefined && !isCurrentEpoch(expectedEpoch)) {
        return;
      }
      if (
        !Object.prototype.hasOwnProperty.call(
          draftsByPageRef.current,
          targetPageNo,
        )
      ) {
        return;
      }
      const currentVersion = draftVersionByPageRef.current[targetPageNo] ?? 0;
      if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
        return;
      }
      const next = { ...draftsByPageRef.current };
      delete next[targetPageNo];
      draftsByPageRef.current = next;
      setDraftsByPage(next);
    },
    [isCurrentEpoch],
  );

  const reloadVoices = useCallback(async () => {
    const epoch = materialEpochRef.current;
    try {
      const res = await voiceApi.list();
      if (isCurrentEpoch(epoch) && Array.isArray(res?.voices)) {
        setMyVoices(res.voices);
      }
    } catch {
      // Optional personal voice catalog: silently fall back to global voice when unavailable.
    }
  }, [isCurrentEpoch]);

  function scriptOptions(): ScriptStyleOptions | undefined {
    const custom = customStyle.trim();
    if (stylePreset === "natural" && !custom && !usePacing) return undefined;
    return {
      style_preset: stylePreset,
      ...(custom ? { custom_style: custom } : {}),
      ...(usePacing
        ? {
            use_pacing: true,
            section_minutes: sectionMinutes,
            chapter_minutes: chapterMinutes,
          }
        : {}),
    };
  }

  const load = useCallback(async () => {
    const epoch = materialEpochRef.current;
    loadAbortRef.current?.abort();
    silentAbortRef.current?.abort();
    silentAbortRef.current = null;
    silentPendingRef.current = false;
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const loadId = ++loadSeqRef.current;
    const reqSeq = ++requestSeqRef.current;
    setBusy("load");
    setError("");
    try {
      const [list, limits, sound] = await Promise.all([
        narrationApi.list(courseId, materialId, controller.signal),
        narrationApi.quota(courseId, materialId, controller.signal),
        narrationApi.audioStatus(courseId, materialId, controller.signal),
      ]);
      if (
        !isCurrentEpoch(epoch) ||
        controller.signal.aborted ||
        reqSeq < adoptedSnapshotSeqRef.current
      ) {
        return;
      }
      adoptedSnapshotSeqRef.current = reqSeq;
      applyAdoptedSnapshot(list, limits, sound);
    } catch (e) {
      if (
        !isCurrentEpoch(epoch) ||
        controller.signal.aborted ||
        isAbortError(e)
      ) {
        return;
      }
      if (loadSeqRef.current === loadId) {
        setError(errorMessage(e));
      }
    } finally {
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null;
      }
      if (isCurrentEpoch(epoch) && loadSeqRef.current === loadId) {
        setBusy((prev) => (prev === "load" ? "" : prev));
      }
    }
  }, [courseId, materialId, isCurrentEpoch, applyAdoptedSnapshot]);

  const lastAppliedJumpSeqRef = useRef<number | null>(null);
  useEffect(() => {
    lastAppliedJumpSeqRef.current = null;
    setJumpWarning("");
  }, [courseId, materialId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      materialEpochRef.current += 1;
      dataRef.current = null;
      inFlightSubmitPagesRef.current = {};
      loadAbortRef.current?.abort();
      loadAbortRef.current = null;
      silentAbortRef.current?.abort();
      silentAbortRef.current = null;
      silentInFlightRef.current = null;
      silentPendingRef.current = false;
    };
  }, []);

  useEffect(() => {
    void load();
    void reloadVoices();
  }, [load, reloadVoices]);

  const activeData =
    draftScopeKey === scopeKey && data && data.material_id === materialId
      ? data
      : null;

  useEffect(() => {
    if (!jumpTarget || !activeData) return;
    if (lastAppliedJumpSeqRef.current === jumpTarget.seq) return;
    lastAppliedJumpSeqRef.current = jumpTarget.seq;
    if (activeData.pages.some((item) => item.page_no === jumpTarget.pageNo)) {
      setJumpWarning("");
      setPageNo(jumpTarget.pageNo);
      return;
    }
    const totalPages = activeData.pages.length;
    const fallbackPage =
      activeData.pages.find((item) => item.page_no >= jumpTarget.pageNo)?.page_no ??
      activeData.pages[totalPages - 1]?.page_no ??
      null;
    if (fallbackPage !== null) {
      setPageNo(fallbackPage);
      setJumpWarning(
        `原定位第 ${jumpTarget.pageNo} 页已超出当前课件页数（共 ${totalPages} 页），已停留在可用页（第 ${fallbackPage} 页）。`,
      );
    } else {
      setJumpWarning(
        `原定位第 ${jumpTarget.pageNo} 页已超出当前课件页数（共 0 页），当前课件暂无可用页面。`,
      );
    }
  }, [jumpTarget, activeData]);

  const page: NarrationPage | undefined = activeData?.pages.find(
    (item) => item.page_no === pageNo,
  );
  const saved = page?.narration?.text ?? "";
  const hasLocalDraft =
    pageNo !== null &&
    Object.prototype.hasOwnProperty.call(activeDraftsByPage, pageNo);
  const draft =
    hasLocalDraft && pageNo !== null ? activeDraftsByPage[pageNo] : saved;
  const dirty = pageNo !== null && draft !== saved;

  const setDraft = useCallback(
    (value: string | ((prev: string) => string)) => {
      if (pageNo === null) return;
      const prevMap = draftsByPageRef.current;
      const currentText = Object.prototype.hasOwnProperty.call(prevMap, pageNo)
        ? prevMap[pageNo]
        : saved;
      const nextText =
        typeof value === "function" ? value(currentText) : value;
      if (nextText === currentText) return;

      draftVersionByPageRef.current[pageNo] =
        (draftVersionByPageRef.current[pageNo] ?? 0) + 1;

      const hasInFlightSubmit =
        (inFlightSubmitPagesRef.current[pageNo] ?? 0) > 0;
      if (nextText === saved && !hasInFlightSubmit) {
        if (!Object.prototype.hasOwnProperty.call(prevMap, pageNo)) return;
        const copy = { ...prevMap };
        delete copy[pageNo];
        draftsByPageRef.current = copy;
        setDraftsByPage(copy);
        return;
      }
      const nextMap = { ...prevMap, [pageNo]: nextText };
      draftsByPageRef.current = nextMap;
      setDraftsByPage(nextMap);
    },
    [pageNo, saved],
  );

  const anyDirty = useMemo(() => {
    const entries = Object.entries(activeDraftsByPage);
    if (entries.length === 0) return false;
    if (!activeData) return true;
    const savedByNo = new Map(
      activeData.pages.map((item) => [item.page_no, item.narration?.text ?? ""]),
    );
    return entries.some(
      ([no, text]) => text !== (savedByNo.get(Number(no)) ?? ""),
    );
  }, [activeData, activeDraftsByPage]);

  useDraft(anyDirty);

  const silentRefresh = useCallback((): Promise<void> => {
    const epoch = materialEpochRef.current;
    if (silentInFlightRef.current) {
      silentPendingRef.current = true;
      return silentInFlightRef.current;
    }
    const runLoop = async () => {
      do {
        silentPendingRef.current = false;
        if (!isCurrentEpoch(epoch)) break;
        const controller = new AbortController();
        silentAbortRef.current = controller;
        const reqSeq = ++requestSeqRef.current;
        try {
          const [list, limits, sound] = await Promise.all([
            narrationApi.list(courseId, materialId, controller.signal),
            narrationApi.quota(courseId, materialId, controller.signal),
            narrationApi.audioStatus(courseId, materialId, controller.signal),
          ]);
          if (
            isCurrentEpoch(epoch) &&
            !controller.signal.aborted &&
            reqSeq >= adoptedSnapshotSeqRef.current
          ) {
            adoptedSnapshotSeqRef.current = reqSeq;
            applyAdoptedSnapshot(list, limits, sound);
          }
        } catch {
          // 后台增量刷新失败或被新请求取消不影响审校与轮询
        } finally {
          if (silentAbortRef.current === controller) {
            silentAbortRef.current = null;
          }
        }
      } while (silentPendingRef.current && isCurrentEpoch(epoch));
    };
    const promise = runLoop().finally(() => {
      if (silentInFlightRef.current === promise) {
        silentInFlightRef.current = null;
      }
    });
    silentInFlightRef.current = promise;
    return promise;
  }, [courseId, materialId, isCurrentEpoch, applyAdoptedSnapshot]);

  useEffect(() => {
    const epoch = materialEpochRef.current;
    let stopped = false;
    let timer: number | null = null;
    let activeController: AbortController | null = null;
    let inFlight: Promise<NarrationJobState | null> | null = null;
    let repollImmediate = false;
    let pollSeq = 0;
    let errorAttempt = 0;
    let lastActive = false;
    let hasFetchedOnce = false;
    let explicitCheckMinSeq = 0;
    const waiters = new Set<JobWaiter>();
    lastProgressKey.current = "";

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const isHidden = () =>
      typeof document !== "undefined" && document.visibilityState === "hidden";

    const schedule = (delayMs: number) => {
      clearTimer();
      if (stopped || !isCurrentEpoch(epoch)) return;
      if (isHidden() && waiters.size === 0) return;
      timer = window.setTimeout(() => {
        timer = null;
        void executePoll();
      }, delayMs);
    };

    const executePoll = (): Promise<NarrationJobState | null> => {
      clearTimer();
      if (stopped || !isCurrentEpoch(epoch)) return Promise.resolve(null);
      if (inFlight) {
        repollImmediate = true;
        return inFlight.then(() => inFlight ?? Promise.resolve(null));
      }
      repollImmediate = false;
      const seq = ++pollSeq;
      const controller = new AbortController();
      activeController = controller;

      const p = (async (): Promise<NarrationJobState | null> => {
        try {
          const state = await narrationApi.job(
            courseId,
            materialId,
            controller.signal,
          );
          if (stopped || !isCurrentEpoch(epoch) || controller.signal.aborted) {
            return null;
          }
          const isFirstFetch = !hasFetchedOnce;
          hasFetchedOnce = true;
          if (explicitCheckMinSeq > 0 && seq >= explicitCheckMinSeq) {
            explicitCheckMinSeq = 0;
          }
          errorAttempt = 0;
          lastActive = Boolean(state.running || state.queued);
          setJob(state);

          if (
            isFirstFetch &&
            !state.running &&
            !state.queued &&
            state.kind === "pipeline" &&
            state.status === "done"
          ) {
            notifiedPipelineJobsRef.current.add(pipelineJobKey(state));
          }

          const key = `${state.id ?? ""}:${state.stage ?? ""}:${state.done}:${state.status}`;
          const hasReadyWaiter = Array.from(waiters).some(
            (w) => seq >= w.minSeq,
          );
          if (
            lastProgressKey.current &&
            key !== lastProgressKey.current &&
            (state.running || state.status === "done")
          ) {
            if (state.running || !hasReadyWaiter) {
              void silentRefresh();
            }
            if (
              state.kind === "pipeline" &&
              state.status === "done" &&
              !hasReadyWaiter
            ) {
              notifyPipelineDoneOnce(state, epoch);
            }
          }
          lastProgressKey.current = key;

          if (!state.running && !state.queued) {
            for (const w of Array.from(waiters)) {
              if (seq >= w.minSeq) {
                waiters.delete(w);
                window.clearTimeout(w.deadlineId);
                w.resolve(state);
              }
            }
          }

          if (
            !stopped &&
            isCurrentEpoch(epoch) &&
            !repollImmediate &&
            (state.running || state.queued || waiters.size > 0)
          ) {
            schedule(2000);
          }
          return state;
        } catch (err) {
          if (
            stopped ||
            !isCurrentEpoch(epoch) ||
            controller.signal.aborted ||
            isAbortError(err)
          ) {
            return null;
          }
          if (
            !repollImmediate &&
            (!hasFetchedOnce ||
              explicitCheckMinSeq > 0 ||
              lastActive ||
              waiters.size > 0)
          ) {
            errorAttempt += 1;
            const backoffMs = Math.min(15_000, 2000 * 2 ** (errorAttempt - 1));
            schedule(backoffMs);
          }
          return null;
        } finally {
          if (activeController === controller) {
            activeController = null;
          }
          inFlight = null;
          if (!stopped && isCurrentEpoch(epoch) && repollImmediate) {
            repollImmediate = false;
            void executePoll();
          }
        }
      })();

      inFlight = p;
      return p;
    };

    const pollNow = (explicit = false): Promise<NarrationJobState | null> => {
      if (stopped || !isCurrentEpoch(epoch)) return Promise.resolve(null);
      if (explicit) {
        explicitCheckMinSeq = pollSeq + 1;
        errorAttempt = 0;
      }
      return executePoll();
    };

    const waitForTerminal = (): Promise<NarrationJobState> => {
      if (stopped || !isCurrentEpoch(epoch)) {
        return Promise.reject(new JobWaitCancelledError());
      }
      const minSeq = pollSeq + 1;
      return new Promise<NarrationJobState>((resolve, reject) => {
        const waiter: JobWaiter = {
          minSeq,
          resolve,
          reject,
          deadlineId: window.setTimeout(() => {
            waiters.delete(waiter);
            reject(new Error("任务仍在后台运行，可稍后刷新查看"));
          }, 30 * 60_000),
        };
        waiters.add(waiter);
        void executePoll();
      });
    };

    const onVisibilityChange = () => {
      if (stopped || !isCurrentEpoch(epoch)) return;
      if (isHidden()) {
        if (waiters.size === 0) clearTimer();
        return;
      }
      if (
        !hasFetchedOnce ||
        explicitCheckMinSeq > 0 ||
        lastActive ||
        waiters.size > 0
      ) {
        errorAttempt = 0;
        void executePoll();
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    jobCtlRef.current = {
      pollNow,
      waitForTerminal,
    };

    void executePoll();

    return () => {
      stopped = true;
      clearTimer();
      activeController?.abort();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (jobCtlRef.current?.waitForTerminal === waitForTerminal) {
        jobCtlRef.current = null;
      }
      for (const w of Array.from(waiters)) {
        waiters.delete(w);
        window.clearTimeout(w.deadlineId);
        w.reject(new JobWaitCancelledError());
      }
    };
  }, [courseId, materialId, silentRefresh, isCurrentEpoch, notifyPipelineDoneOnce]);

  useEffect(() => {
    if (taskRevision > 0) {
      void jobCtlRef.current?.pollNow(true);
    }
  }, [taskRevision]);

  useEffect(() => {
    const epoch = materialEpochRef.current;
    const controller = new AbortController();
    // 展示上一次的（可能未完成的）报告：中断的运行也能看到跑到第几窗。
    narrationApi
      .calibration(courseId, materialId, true, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted && isCurrentEpoch(epoch)) {
          setReport(value);
        }
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [courseId, materialId, isCurrentEpoch]);

  async function run(
    label: string,
    action: (epoch: number) => Promise<unknown>,
    done: string,
    afterLoad?: (epoch: number) => void,
    submittingPageNo?: number,
  ) {
    const epoch = materialEpochRef.current;
    let submitLockReleased = false;
    if (submittingPageNo !== undefined) {
      inFlightSubmitPagesRef.current[submittingPageNo] =
        (inFlightSubmitPagesRef.current[submittingPageNo] ?? 0) + 1;
    }
    const releaseSubmitLock = () => {
      if (
        submitLockReleased ||
        submittingPageNo === undefined ||
        !isCurrentEpoch(epoch)
      ) {
        return;
      }
      submitLockReleased = true;
      const remaining =
        (inFlightSubmitPagesRef.current[submittingPageNo] ?? 0) - 1;
      if (remaining <= 0) {
        delete inFlightSubmitPagesRef.current[submittingPageNo];
      } else {
        inFlightSubmitPagesRef.current[submittingPageNo] = remaining;
      }
    };
    setBusy(label);
    setError("");
    const captured = token();
    try {
      await action(epoch);
      if (!isCurrentEpoch(epoch)) return;
      if (captured === token()) toast.add({ title: done, type: "success" });
      await load();
      if (!isCurrentEpoch(epoch)) return;
      releaseSubmitLock();
      afterLoad?.(epoch);
    } catch (e) {
      if (!isCurrentEpoch(epoch) || isJobWaitCancelled(e) || isAbortError(e)) {
        return;
      }
      setError(errorMessage(e));
    } finally {
      releaseSubmitLock();
      if (isCurrentEpoch(epoch)) {
        setBusy("");
      }
    }
  }

  async function runPipeline() {
    if (!data) return;
    const epoch = materialEpochRef.current;
    setBusy("pipeline");
    setError("");
    const captured = token();
    try {
      await narrationApi.pipeline(courseId, materialId, scriptOptions());
      if (!isCurrentEpoch(epoch)) return;
      if (captured === token()) toast.add({ title: "已提交一键梳理", type: "info" });
      const state = await waitForJob();
      if (!isCurrentEpoch(epoch)) return;
      const next = await narrationApi
        .calibration(courseId, materialId, true)
        .catch(() => null);
      if (!isCurrentEpoch(epoch)) return;
      if (next) setReport(next);
      if (captured === token()) {
        toast.add(
          state.status === "done"
            ? {
                title: "梳理、校准、讲解稿与知识点已完成",
                description: "校准修正与章节知识点已自动更新。",
                type: "success",
              }
            : {
                title: "一键梳理未完成",
                description: state.message,
                type: "warning",
              },
        );
      }
      if (state.status === "done") {
        notifyPipelineDoneOnce(state, epoch);
      }
      if (state.failed?.length) {
        setError(
          state.failed
            .map((item) => `第 ${item.page_no} 页：${item.error ?? "未知错误"}`)
            .slice(0, 5)
            .join("；"),
        );
      }
    } catch (e) {
      if (!isCurrentEpoch(epoch) || isJobWaitCancelled(e) || isAbortError(e)) {
        return;
      }
      setError(errorMessage(e));
    } finally {
      if (isCurrentEpoch(epoch)) {
        setBusy("");
        await load().catch(() => {});
      }
    }
  }

  async function waitForJob(): Promise<NarrationJobState> {
    if (jobCtlRef.current) {
      return jobCtlRef.current.waitForTerminal();
    }
    throw new JobWaitCancelledError();
  }

  async function acceptAllDrafts() {
    if (!data) return;
    const drafts = data.pages.filter(
      (item) => item.narration?.status === "draft",
    ).length;
    if (!drafts) {
      toast.add({ title: "没有待审的草稿", type: "info" });
      return;
    }
    if (
      !window.confirm(
        `一次接受全部 ${drafts} 页待审草稿？之后仍可在右侧单独驳回。`,
      )
    )
      return;
    await run(
      "accept-all",
      () => narrationApi.acceptBatch(courseId, materialId),
      `已接受 ${drafts} 页`,
    );
  }

  async function selectMaterialVoice(
    mode: MaterialVoiceMode,
    teacherVoiceId?: number | null,
    options?: {
      speechInstruction?: string | null;
      speechSpeed?: number | null;
      note?: string;
    },
  ) {
    const epoch = materialEpochRef.current;
    setBusy("voice");
    setError("");
    try {
      const sound = await narrationApi.setVoice(
        courseId,
        materialId,
        mode,
        teacherVoiceId,
        options,
      );
      if (!isCurrentEpoch(epoch)) return;
      setAudioState(sound);
      const changedStyle = Boolean(
        options && ("speechInstruction" in options || "speechSpeed" in options),
      );
      const hasReady = sound.pages.some((p) => p.ready);
      if (changedStyle && hasReady) setSpeechStyleDirty(true);
      const label = formatVoiceDisplayName(sound.voice_name, sound.voice);
      toast.add({
        title: options?.note ?? `已切换本课件配音音色为「${label}」`,
        description:
          sound.mismatched_count && sound.mismatched_count > 0
            ? `有 ${sound.mismatched_count} 页为旧音色，点「生成全文配音」可批量按新音色重配。`
            : changedStyle && hasReady
              ? "已生效于后续合成；点「生成全文配音」或单页「重新合成」可按新风格重配。"
              : undefined,
        type: "success",
      });
    } catch (e) {
      if (!isCurrentEpoch(epoch) || isAbortError(e)) return;
      setError(errorMessage(e));
    } finally {
      if (isCurrentEpoch(epoch)) {
        setBusy("");
      }
    }
  }

  async function synthesizeAllAudio(options?: {
    regenerateMismatch?: boolean;
    force?: boolean;
    skipConfirm?: boolean;
  }) {
    if (!data) return;
    const accepted = data.pages.filter(
      (item) => item.narration?.status === "accepted",
    ).length;
    if (!accepted) {
      toast.add({
        title: "还没有已接受的页",
        description: "请先接受讲解稿，再合成配音。",
        type: "info",
      });
      return;
    }
    const regenerateMismatch = Boolean(options?.regenerateMismatch);
    const force = Boolean(options?.force);
    if (!options?.skipConfirm) {
      if (
        !window.confirm(
          force || regenerateMismatch
            ? `用当前音色与朗读风格重新合成 ${accepted} 页已接受的讲解？`
            : `为 ${accepted} 页已接受的讲解生成全文配音？已生成的页会复用，不重复计费。`,
        )
      )
        return;
    }
    const epoch = materialEpochRef.current;
    const total = data.coverage.pages;
    setBusy("audio-all");
    setError("");
    const captured = token();
    try {
      await narrationApi.audioBatch(
        courseId,
        materialId,
        1,
        total,
        regenerateMismatch,
        force,
      );
      if (!isCurrentEpoch(epoch)) return;
      if (force) setSpeechStyleDirty(false);
      if (captured === token()) {
        toast.add({ title: "已提交全文配音生成", type: "info" });
      }
      const state = await waitForJob();
      if (!isCurrentEpoch(epoch)) return;
      if (captured === token()) {
        toast.add(
          state.status === "done"
            ? {
                title: `全文配音已生成（${state.done}/${state.total} 页）`,
                type: "success",
              }
            : {
                title: "全文配音未完成",
                description: state.message,
                type: "warning",
              },
        );
      }
      if (state.failed?.length) {
        setError(
          state.failed
            .map((item) => `第 ${item.page_no} 页：${item.error ?? "未知错误"}`)
            .slice(0, 5)
            .join("；"),
        );
      }
    } catch (e) {
      if (!isCurrentEpoch(epoch) || isJobWaitCancelled(e) || isAbortError(e)) {
        return;
      }
      setError(errorMessage(e));
    } finally {
      if (isCurrentEpoch(epoch)) {
        setBusy("");
        await load().catch(() => {});
      }
    }
  }

  async function retryFailedJob() {
    if (!canRetryNarrationJob(job) || busyNow) return;
    const epoch = materialEpochRef.current;
    const failedCount = job.failed?.length ?? 0;
    const isAudio = job.kind === "audio";
    const isPipeline = job.kind === "pipeline";
    setBusy("retry");
    setError("");
    const captured = token();
    try {
      await narrationApi.retryJob(courseId, materialId, job.started_at);
      if (!isCurrentEpoch(epoch)) return;
      if (captured === token()) {
        toast.add({
          title:
            failedCount > 0
              ? `已提交重试 ${failedCount} 个失败页`
              : "已从断点重试任务",
          type: "info",
        });
      }
      const state = await waitForJob();
      if (!isCurrentEpoch(epoch)) return;
      if (isPipeline) {
        const next = await narrationApi
          .calibration(courseId, materialId, true)
          .catch(() => null);
        if (!isCurrentEpoch(epoch)) return;
        if (next) setReport(next);
      }
      if (captured === token()) {
        toast.add(
          state.status === "done"
            ? {
                title: isAudio
                  ? `失败页配音已补齐（${state.done}/${state.total} 页）`
                  : isPipeline
                    ? "梳理、校准、讲解稿与知识点已完成"
                    : "重试已完成",
                type: "success",
              }
            : {
                title: "重试未完全成功",
                description: state.message,
                type: "warning",
              },
        );
      }
      if (isPipeline && state.status === "done") {
        notifyPipelineDoneOnce(state, epoch);
      }
      if (state.failed?.length) {
        setError(
          state.failed
            .map((item) => `第 ${item.page_no} 页：${item.error ?? "未知错误"}`)
            .slice(0, 5)
            .join("；"),
        );
      }
    } catch (e) {
      if (!isCurrentEpoch(epoch) || isJobWaitCancelled(e) || isAbortError(e)) {
        return;
      }
      setError(errorMessage(e));
      if (captured === token()) {
        const current = await (jobCtlRef.current
          ? jobCtlRef.current.pollNow(true)
          : narrationApi.job(courseId, materialId).catch(() => null));
        if (isCurrentEpoch(epoch) && current) setJob(current);
      }
    } finally {
      if (isCurrentEpoch(epoch)) {
        await silentRefresh();
        if (isCurrentEpoch(epoch)) {
          setBusy("");
        }
      }
    }
  }

  const running = Boolean(job?.running || job?.queued);
  const busyNow = Boolean(busy) || running;
  const audioPage = audioState?.pages.find((item) => item.page_no === pageNo);
  const navigation = () => {
    const pages = activeData?.pages ?? [];
    const index = pages.findIndex((item) => item.page_no === pageNo);
    return {
      previous: index > 0 ? pages[index - 1].page_no : null,
      next:
        index >= 0 && index < pages.length - 1
          ? pages[index + 1].page_no
          : null,
    };
  };
  const { previous, next } = navigation();
  return {
    data: activeData,
    setData,
    quota,
    setQuota,
    report,
    setReport,
    audioState,
    setAudioState,
    pageNo,
    setPageNo: selectPageNo,
    jumpWarning,
    clearJumpWarning,
    draft,
    setDraft,
    draftsByPage: activeDraftsByPage,
    getPageDraftVersion,
    clearPageDraft,
    getCurrentEpoch,
    isCurrentEpoch,
    busy,
    setBusy,
    error,
    setError,
    job,
    setJob,
    load,
    page,
    saved,
    dirty,
    anyDirty,
    run,
    runPipeline,
    acceptAllDrafts,
    synthesizeAllAudio,
    retryFailedJob,
    running,
    busyNow,
    audioPage,
    navigation,
    previous,
    next,
    stylePreset,
    setStylePreset,
    customStyle,
    setCustomStyle,
    usePacing,
    setUsePacing,
    sectionMinutes,
    setSectionMinutes,
    chapterMinutes,
    setChapterMinutes,
    scriptOptions,
    myVoices,
    reloadVoices,
    selectMaterialVoice,
    speechStyleDirty,
  };
}
