import { useEffect, useRef } from "react";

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

export function useVisibilityPoll(
  callback: (signal: AbortSignal) => Promise<boolean | void>,
  options: {
    enabled: boolean;
    intervalMs: number;
    maxBackoffMs?: number;
    immediate?: boolean;
    scopeKey?: string | number;
  },
): void {
  const {
    enabled,
    intervalMs,
    maxBackoffMs = 30_000,
    immediate = true,
    scopeKey,
  } = options;

  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let stopped = false;
    let inFlight = false;
    let runOnSettle = false;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = (delayMs: number) => {
      clearTimer();
      if (stopped || controller.signal.aborted || isDocumentHidden()) return;
      timer = setTimeout(() => {
        timer = null;
        void execute();
      }, delayMs);
    };

    const execute = async () => {
      clearTimer();
      if (stopped || controller.signal.aborted || isDocumentHidden()) return;
      if (inFlight) {
        runOnSettle = true;
        return;
      }
      inFlight = true;
      runOnSettle = false;
      let nextDelay: number;
      try {
        const shouldContinue = await callbackRef.current(controller.signal);
        if (controller.signal.aborted) return;
        attempt = 0;
        if (shouldContinue === false) {
          stopped = true;
          return;
        }
        nextDelay = intervalMs;
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) {
          return;
        }
        attempt += 1;
        nextDelay = Math.min(maxBackoffMs, intervalMs * 2 ** attempt);
      } finally {
        inFlight = false;
      }

      if (stopped || controller.signal.aborted || isDocumentHidden()) return;
      if (runOnSettle) {
        runOnSettle = false;
        void execute();
        return;
      }
      schedule(nextDelay);
    };

    const handleVisibilityChange = () => {
      if (stopped || controller.signal.aborted) return;
      if (isDocumentHidden()) {
        clearTimer();
        runOnSettle = false;
        return;
      }
      attempt = 0;
      void execute();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    if (immediate) {
      if (!isDocumentHidden()) {
        void execute();
      }
    } else {
      schedule(intervalMs);
    }

    return () => {
      stopped = true;
      runOnSettle = false;
      clearTimer();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      controller.abort();
    };
  }, [enabled, intervalMs, maxBackoffMs, immediate, scopeKey]);
}
