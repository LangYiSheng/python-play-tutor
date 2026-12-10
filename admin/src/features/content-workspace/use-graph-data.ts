import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export interface UseGraphDataOptions<T> {
  /**
   * 每次轮询拿到响应后决定是否继续下一次定时轮询。
   * 返回 false 时立即停止定时轮询，仅当 revision / url 变化时重新拉取。
   */
  shouldPoll?: (data: T) => boolean;
  /** 连续请求失败时的退避上限（毫秒），默认 30_000。 */
  maxBackoffMs?: number;
}

/**
 * 公共判定：/teacher/course-graph/tasks 返回列表中存在运行中或排队中的任务时才继续轮询。
 */
export function hasActiveCourseGraphTasks(
  jobs: readonly { running?: boolean; queued?: boolean }[] | null | undefined,
): boolean {
  return Array.isArray(jobs) && jobs.some((job) => Boolean(job.running || job.queued));
}

// A refresh can retain the same object's snapshot. A changed URL or classroom must
// immediately invalidate the old result, even before the new effect starts.
export function useGraphData<T>(
  url: string | null,
  revision: number,
  poll = 0,
  options?: UseGraphDataOptions<T>,
) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>();
  const shouldPollRef = useRef(options?.shouldPoll);
  shouldPollRef.current = options?.shouldPoll;
  const maxBackoffMs = options?.maxBackoffMs ?? 30_000;

  useEffect(() => {
    if (!url) return;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let inFlight = false;
    let attempt = 0;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleNext = (delayMs: number) => {
      clearTimer();
      if (stopped || controller.signal.aborted || poll <= 0 || isDocumentHidden()) return;
      timer = setTimeout(() => {
        timer = null;
        void runFetch();
      }, delayMs);
    };

    const runFetch = async () => {
      clearTimer();
      if (stopped || controller.signal.aborted || inFlight) return;
      if (poll > 0 && isDocumentHidden()) return;
      inFlight = true;
      let nextDelay = poll;
      try {
        const data = await api.get<T>(url, controller.signal);
        if (stopped || controller.signal.aborted) return;
        attempt = 0;
        setResult({ url, data });
        if (poll <= 0) {
          stopped = true;
          return;
        }
        if (shouldPollRef.current && !shouldPollRef.current(data)) {
          stopped = true;
          return;
        }
      } catch (error) {
        if (stopped || controller.signal.aborted || isAbortError(error)) return;
        setResult({ url, error: errorMessage(error) });
        if (poll <= 0) {
          stopped = true;
          return;
        }
        attempt += 1;
        nextDelay = Math.min(maxBackoffMs, poll * 2 ** attempt);
      } finally {
        inFlight = false;
      }
      if (!stopped && !controller.signal.aborted && poll > 0) {
        scheduleNext(nextDelay);
      }
    };

    const handleVisibilityChange = () => {
      if (stopped || controller.signal.aborted || poll <= 0) return;
      if (isDocumentHidden()) {
        clearTimer();
        return;
      }
      attempt = 0;
      void runFetch();
    };

    if (poll > 0 && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    if (poll <= 0 || !isDocumentHidden()) {
      void runFetch();
    }

    return () => {
      stopped = true;
      clearTimer();
      if (poll > 0 && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      controller.abort();
    };
  }, [url, revision, poll, maxBackoffMs]);

  return result?.url === url ? result : undefined;
}
