export type AnalyticsScope =
  | { kind: "active" }
  | { kind: "all" }
  | { kind: "room"; id: number };

export const ANALYTICS_PAGES = ["insights", "mistakes", "assistant-stats"] as const;
export type AnalyticsPageKey = (typeof ANALYTICS_PAGES)[number];

export function isAnalyticsPage(page: string): page is AnalyticsPageKey {
  return (ANALYTICS_PAGES as readonly string[]).includes(page);
}

export function parseClassroomIdParam(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function hasExplicitAnalyticsScope(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has("classroom_id") || params.has("scope");
}

export function readAnalyticsScope(
  search: string,
  fallback: AnalyticsScope = { kind: "active" },
): AnalyticsScope {
  const params = new URLSearchParams(search);
  const roomId = parseClassroomIdParam(params.get("classroom_id"));
  if (roomId !== null) return { kind: "room", id: roomId };
  const scopeParam = params.get("scope");
  if (scopeParam === "all") return { kind: "all" };
  if (scopeParam === "active") return { kind: "active" };
  return fallback;
}

export function writeAnalyticsScope(params: URLSearchParams, scope: AnalyticsScope): void {
  params.delete("classroom_id");
  params.delete("scope");
  if (scope.kind === "room") {
    params.set("classroom_id", String(scope.id));
  } else if (scope.kind === "all") {
    params.set("scope", "all");
  }
}

export function analyticsScopeQuery(scope: AnalyticsScope): string {
  if (scope.kind === "room") return `classroom_id=${scope.id}`;
  if (scope.kind === "all") return "scope=all";
  return "scope=active";
}

export function analyticsScopeKey(scope: AnalyticsScope): string {
  if (scope.kind === "room") return `room:${scope.id}`;
  return scope.kind;
}

export function parseAnalyticsScopeKey(raw: unknown): AnalyticsScope | null {
  if (typeof raw !== "string") return null;
  if (raw === "active") return { kind: "active" };
  if (raw === "all") return { kind: "all" };
  if (raw.startsWith("room:")) {
    const id = parseClassroomIdParam(raw.slice(5));
    if (id !== null) return { kind: "room", id };
  }
  return null;
}

export function readHistoryAnalyticsScope(state: unknown): AnalyticsScope | null {
  if (!state || typeof state !== "object") return null;
  const raw = (state as { analyticsScope?: unknown }).analyticsScope;
  return parseAnalyticsScopeKey(raw);
}

export function analyticsScopesEqual(a: AnalyticsScope, b: AnalyticsScope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "room" && b.kind === "room") return a.id === b.id;
  return true;
}

export function matchesScopeEcho(
  scope: AnalyticsScope,
  echo?: { classroom_id?: number | null; scope?: string | null } | null,
  options?: { allowMissing?: boolean },
): boolean {
  const allowMissing = options?.allowMissing ?? (scope.kind === "active");
  if (!echo) return allowMissing && scope.kind === "active";
  if (scope.kind === "room") {
    return (
      echo.classroom_id === scope.id &&
      (echo.scope === "active" || echo.scope === "all")
    );
  }
  if (echo.classroom_id !== undefined && echo.classroom_id !== null) return false;
  if (scope.kind === "all") return echo.scope === "all";
  if (echo.scope === undefined || echo.scope === null) return allowMissing;
  return echo.scope === "active";
}

function scopeStorageKey(userId: number, courseId: number): string {
  return `analytics-scope:${userId}:${courseId}`;
}

export function readStoredAnalyticsScope(
  userId: number | null | undefined,
  courseId: number | null | undefined,
): AnalyticsScope | null {
  if (!userId || !courseId) return null;
  try {
    const raw = sessionStorage.getItem(scopeStorageKey(userId, courseId));
    if (!raw) return null;
    if (raw === "active") return { kind: "active" };
    if (raw === "all") return { kind: "all" };
    if (raw.startsWith("room:")) {
      const id = parseClassroomIdParam(raw.slice(5));
      if (id !== null) return { kind: "room", id };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStoredAnalyticsScope(
  userId: number | null | undefined,
  courseId: number | null | undefined,
  scope: AnalyticsScope,
): void {
  if (!userId || !courseId) return;
  try {
    sessionStorage.setItem(scopeStorageKey(userId, courseId), analyticsScopeKey(scope));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function clearAnalyticsScopeStorage(userId?: number): void {
  try {
    const prefix = userId !== undefined ? `analytics-scope:${userId}:` : "analytics-scope:";
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) sessionStorage.removeItem(key);
  } catch {
    // Ignore storage failures.
  }
}
