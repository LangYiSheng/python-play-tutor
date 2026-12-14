import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { subscribeInboxRefresh } from "@/lib/inbox-events";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import type { ReviewSummary, SynthesisRow } from "./global-inbox-sheet";

interface InboxSnapshot {
  active_count: number;
  failed_keys: string[];
  review: ReviewSummary | null;
  running?: SynthesisRow[];
  history?: SynthesisRow[];
}

function dismissedStorageKey(scope: string): string {
  return `pythontopia_dismissed_jobs_${scope}`;
}

export function readDismissedSet(scope: string): Set<string> {
  try {
    const raw = localStorage.getItem(dismissedStorageKey(scope));
    const parsed = raw && JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function writeDismissedSet(scope: string, set: Set<string>): void {
  try {
    localStorage.setItem(dismissedStorageKey(scope), JSON.stringify([...set]));
  } catch {
    // The active drawer still reflects this dismissal when storage is unavailable.
  }
}

export function useInboxFeed(scope: number | "admin" | null, revision: number, details: boolean, viewerId?: number) {
  const scopeKey = `${scope === "admin" ? "admin" : `course_${scope}`}:${viewerId ?? ""}`;
  const [snapshot, setSnapshot] = useState<{ key: string; data?: InboxSnapshot; error: string }>();
  const [tick, setTick] = useState(0);
  const current = snapshot?.key === scopeKey ? snapshot : null;
  const data = current?.data;
  const activeJobsCount = data?.active_count ?? 0;
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refresh = useCallback(() => {
    clearTimeout(pending.current);
    setTick((n) => n + 1);
  }, []);
  const previous = useRef({ scopeKey, details });
  useEffect(() => {
    if (details && !previous.current.details && previous.current.scopeKey === scopeKey) refresh();
    previous.current = { scopeKey, details };
  }, [scopeKey, details, refresh]);

  // There is a single polling owner. An idle feed wakes on a relevant write or
  // focus. The active poll already handles visibility changes and retry backoff.
  useEffect(() => {
    if (!scope) return;
    const unsubscribe = subscribeInboxRefresh((id) => {
      if (scope !== "admin" && id !== null && id !== scope) return;
      clearTimeout(pending.current);
      pending.current = setTimeout(refresh, 200);
    });
    return () => {
      clearTimeout(pending.current);
      unsubscribe();
    };
  }, [scope, scopeKey, revision, refresh]);

  useEffect(() => {
    if (!scope || activeJobsCount) return;
    let restoredAt = -Infinity;
    const onVisible = () => {
      if (document.visibilityState === "hidden" || Date.now() - restoredAt < 200) return;
      restoredAt = Date.now();
      refresh();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [scope, activeJobsCount, refresh]);

  useVisibilityPoll(async (signal) => {
    const base = scope === "admin" ? "/admin" : `/teacher/courses/${scope}`;
    try {
      const value = await api.get<InboxSnapshot>(
        `${base}/synthesis/inbox${details ? "?details=true" : ""}`, signal,
      );
      if (signal.aborted) return false;
      setSnapshot({ key: scopeKey, data: value, error: "" });
      return value.active_count > 0;
    } catch (cause) {
      if (signal.aborted) return false;
      setSnapshot((prev) => ({
        key: scopeKey, data: prev?.key === scopeKey ? prev.data : undefined, error: errorMessage(cause),
      }));
      throw cause;
    }
  }, { enabled: Boolean(scope), intervalMs: 4000, scopeKey: `${scopeKey}:${revision}:${tick}` });

  const reviewSummary = data?.review ?? null;
  const materialCount = reviewSummary?.material_count ?? 0;
  const materialPagesCount = reviewSummary?.narration_count ?? materialCount;
  const questionCount = reviewSummary?.question_count ?? 0;
  const reviewCount = materialPagesCount + questionCount;
  const failedJobsCount = useMemo(() => {
    if (!data?.failed_keys?.length) return 0;
    const dismissed = readDismissedSet(scopeKey);
    return data.failed_keys.filter((key) => !dismissed.has(key)).length;
  }, [data, scopeKey]);
  return {
    scopeKey,
    materialCount, materialPagesCount, questionCount, reviewCount, reviewSummary,
    activeJobsCount, failedJobsCount, totalBadge: reviewCount + activeJobsCount + failedJobsCount,
    runningJobs: data?.running ?? [],
    historyJobs: data?.history ?? [],
    jobsLoading: details && !data?.running && !current?.error,
    jobsError: current?.error ?? "",
    refresh,
  };
}

export type CourseInboxBadge = ReturnType<typeof useInboxFeed>;

export function useCourseInboxBadge(courseId: number | null, revision = 0, details = false, viewerId?: number) {
  return useInboxFeed(courseId, revision, details, viewerId);
}

export function useAdminInboxBadge(enabled: boolean, revision = 0, details = false, viewerId?: number) {
  return useInboxFeed(enabled ? "admin" : null, revision, details, viewerId);
}
