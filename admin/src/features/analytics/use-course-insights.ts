import { useCallback, useEffect, useState } from "react";
import { errorMessage, responseError, token } from "@/lib/api";
import type { InsightsOverview } from "./types";

const INSIGHTS_SOFT_TTL_MS = 30_000;

interface InsightsSubscriber {
  onSuccess: (data: InsightsOverview) => void;
  onError: (err: unknown) => void;
}

interface CourseInsightsEntry {
  data?: InsightsOverview;
  expiresAt: number;
  inFlight: boolean;
  controller?: AbortController;
  fetchRef: typeof fetch;
}

const insightsCache = new Map<string, CourseInsightsEntry>();
const keySubscribers = new Map<string, Set<InsightsSubscriber>>();

function makeCacheKey(capturedToken: string, courseId: number): string {
  return `${capturedToken}::${courseId}`;
}

export function clearCourseInsightsCache(courseId?: number): void {
  if (courseId === undefined) {
    const entries = [...insightsCache.values()];
    insightsCache.clear();
    for (const entry of entries) {
      entry.controller?.abort();
    }
    return;
  }
  const toAbort: CourseInsightsEntry[] = [];
  for (const [key, entry] of insightsCache.entries()) {
    if (key.endsWith(`::${courseId}`)) {
      insightsCache.delete(key);
      toAbort.push(entry);
    }
  }
  for (const entry of toAbort) {
    entry.controller?.abort();
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("session-expired", () => clearCourseInsightsCache());
}

function readFreshInsights(courseId?: number): InsightsOverview | null {
  if (!courseId || courseId <= 0) return null;
  const capturedToken = token() ?? "";
  const key = makeCacheKey(capturedToken, courseId);
  const entry = insightsCache.get(key);
  if (!entry || entry.fetchRef !== globalThis.fetch) return null;
  if (entry.data && Date.now() < entry.expiresAt) {
    return entry.data;
  }
  return null;
}

function requestCourseInsights(courseId: number, force = false): void {
  const capturedToken = token() ?? "";
  const currentFetch = globalThis.fetch;
  const key = makeCacheKey(capturedToken, courseId);
  const existing = insightsCache.get(key);

  if (existing && existing.fetchRef !== currentFetch) {
    insightsCache.delete(key);
    existing.controller?.abort();
  } else if (!force && existing) {
    if (existing.data && Date.now() < existing.expiresAt) {
      return;
    }
    if (existing.inFlight) {
      return;
    }
  } else if (force && existing) {
    const subscriberCount = keySubscribers.get(key)?.size ?? 0;
    insightsCache.delete(key);
    if (subscriberCount <= 1) {
      existing.controller?.abort();
    }
  }

  const controller = new AbortController();
  const entry: CourseInsightsEntry = {
    expiresAt: 0,
    inFlight: true,
    controller,
    fetchRef: currentFetch,
  };
  insightsCache.set(key, entry);

  const headers = new Headers();
  if (capturedToken) {
    headers.set("Authorization", `Bearer ${capturedToken}`);
  }

  void fetch(`/api/teacher/courses/${courseId}/insights`, {
    headers,
    signal: controller.signal,
  })
    .then(async (response) => {
      if (insightsCache.get(key) !== entry) {
        return;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        if (insightsCache.get(key) !== entry) {
          return;
        }
        throw responseError(response.status, payload, capturedToken || null);
      }
      const value = (await response.json()) as InsightsOverview;
      if (insightsCache.get(key) !== entry) {
        return;
      }
      if ((token() ?? "") !== capturedToken || globalThis.fetch !== currentFetch) {
        insightsCache.delete(key);
        return;
      }
      entry.data = value;
      entry.expiresAt = Date.now() + INSIGHTS_SOFT_TTL_MS;
      entry.inFlight = false;
      entry.controller = undefined;
      const subs = keySubscribers.get(key);
      if (subs) {
        for (const sub of [...subs]) {
          sub.onSuccess(value);
        }
      }
    })
    .catch((err: unknown) => {
      if (insightsCache.get(key) !== entry) {
        return;
      }
      insightsCache.delete(key);
      if ((token() ?? "") !== capturedToken || globalThis.fetch !== currentFetch) {
        return;
      }
      const subs = keySubscribers.get(key);
      if (subs) {
        for (const sub of [...subs]) {
          sub.onError(err);
        }
      }
    });
}

export function useCourseInsights(courseId?: number) {
  const currentToken = token() ?? "";
  const scopeKey = courseId && courseId > 0 ? makeCacheKey(currentToken, courseId) : null;
  const [state, setState] = useState<{
    scopeKey: string | null;
    data: InsightsOverview | null;
    error: string;
    loading: boolean;
  }>(() => {
    const cached = readFreshInsights(courseId);
    return {
      scopeKey,
      data: cached,
      error: "",
      loading: Boolean(scopeKey) && cached === null,
    };
  });

  const reload = useCallback(() => {
    if (!courseId || courseId <= 0) return;
    const currentScopeKey = makeCacheKey(token() ?? "", courseId);
    setState((prev) => {
      const keepSnapshot = prev.scopeKey === currentScopeKey && prev.data !== null;
      return {
        scopeKey: currentScopeKey,
        data: keepSnapshot ? prev.data : null,
        error: "",
        loading: true,
      };
    });
    requestCourseInsights(courseId, true);
  }, [courseId]);

  useEffect(() => {
    if (!courseId || courseId <= 0 || !scopeKey) {
      setState({ scopeKey: null, data: null, error: "", loading: false });
      return;
    }

    const capturedToken = token() ?? "";
    const sub: InsightsSubscriber = {
      onSuccess: (value) => {
        if ((token() ?? "") === capturedToken) {
          setState({ scopeKey, data: value, error: "", loading: false });
        }
      },
      onError: (err) => {
        if ((token() ?? "") === capturedToken) {
          setState((prev) => ({
            scopeKey,
            data: prev.scopeKey === scopeKey ? prev.data : null,
            error: errorMessage(err),
            loading: false,
          }));
        }
      },
    };

    let subs = keySubscribers.get(scopeKey);
    if (!subs) {
      subs = new Set();
      keySubscribers.set(scopeKey, subs);
    }
    subs.add(sub);

    const cached = readFreshInsights(courseId);
    if (cached !== null) {
      setState({ scopeKey, data: cached, error: "", loading: false });
    } else {
      setState((prev) => {
        const keepSnapshot = prev.scopeKey === scopeKey && prev.data !== null;
        return {
          scopeKey,
          data: keepSnapshot ? prev.data : null,
          error: "",
          loading: !keepSnapshot,
        };
      });
      requestCourseInsights(courseId, false);
    }

    return () => {
      const currentSubs = keySubscribers.get(scopeKey);
      if (currentSubs) {
        currentSubs.delete(sub);
        if (currentSubs.size === 0) {
          keySubscribers.delete(scopeKey);
        }
      }
    };
  }, [courseId, scopeKey]);

  const freshCached = state.scopeKey === scopeKey ? null : readFreshInsights(courseId);
  if (state.scopeKey !== scopeKey) {
    return {
      data: freshCached,
      error: "",
      loading: Boolean(scopeKey) && freshCached === null,
      reload,
    };
  }

  return {
    data: state.data,
    error: state.error,
    loading: state.loading,
    reload,
  };
}
