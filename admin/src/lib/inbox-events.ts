export const INBOX_REFRESH_EVENT = "pythontopia:inbox-refresh";

export interface InboxRefreshDetail {
  courseId: number | null;
}

const INBOX_MUTATION_PATTERNS: RegExp[] = [
  /\/narrations(?:\/|$)/,
  /\/questions(?:\/|$)/,
  /\/(?:coding-)?exercises(?:\/|$)/,
  /\/course-studio\/jobs(?:\/|$)/,
  /\/exams\/fill-gaps(?:\/|$)/,
  /\/synthesis(?:\/|$)/,
  /\/videos?(?:\/|$)/,
  /\/knowledge(?:\/|$)/,
  /\/content-review(?:\/|$)/,
  /\/inserted-pages(?:\/|$)/,
  /\/materials(?:\/|$)/,
  /\/content-deletions\/[^/]+\/confirm(?:\/|$)/,
];

function normalizeCourseId(courseId?: number | null): number | null {
  return typeof courseId === "number" && Number.isFinite(courseId)
    ? courseId
    : null;
}

export function inboxCourseId(path: string): number | null {
  const match = /^\/(?:api\/)?teacher\/courses\/(\d+)\//.exec(path);
  return match ? normalizeCourseId(Number(match[1])) : null;
}

export function notifyInboxRefresh(courseId?: number | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<InboxRefreshDetail>(INBOX_REFRESH_EVENT, {
      detail: { courseId: normalizeCourseId(courseId) },
    }),
  );
}

export function subscribeInboxRefresh(
  handler: (courseId: number | null) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const raw = (event as CustomEvent<InboxRefreshDetail | undefined>).detail
      ?.courseId;
    handler(normalizeCourseId(raw));
  };
  window.addEventListener(INBOX_REFRESH_EVENT, listener);
  return () => {
    window.removeEventListener(INBOX_REFRESH_EVENT, listener);
  };
}

export function shouldRefreshInboxForMutation(path: string): boolean {
  const clean = path.split(/[?#]/, 1)[0]?.trim() ?? "";
  if (!clean) return false;
  if (/^\/(?:api\/)?student(?:\/|$)/.test(clean)) return false;
  if (/\/questions\/batch-usage$|\/materials\/[^/]+\/narrations\/(?:preview|estimate)$/.test(clean)) return false;
  return INBOX_MUTATION_PATTERNS.some((pattern) => pattern.test(clean));
}
