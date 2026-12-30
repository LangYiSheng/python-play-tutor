import {
  inboxCourseId,
  notifyInboxRefresh,
  shouldRefreshInboxForMutation,
} from "./inbox-events";

export const TOKEN_KEY = "pythontopia-reborn-session";
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public detail?: unknown,
    public retryAfter?: number,
  ) {
    super(message);
  }
}
export const token = () => sessionStorage.getItem(TOKEN_KEY);
export function setToken(value: string | null) {
  if (value !== token()) reads.clear();
  if (value) sessionStorage.setItem(TOKEN_KEY, value);
  else sessionStorage.removeItem(TOKEN_KEY);
}
export function scoped(path: string, courseId: number) {
  return path.replace("/teacher/", `/teacher/courses/${courseId}/`);
}
export function responseError(
  status: number,
  payload: { detail?: unknown } | null,
  captured: string | null,
  fallback = "请求失败，请重试",
) {
  const detail = payload?.detail;
  const message =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail)
        ? detail.map((e: { msg?: string }) => e?.msg ?? "字段无效").join("；")
        : detail && typeof detail === "object" && "message" in detail && typeof detail.message === "string"
          ? detail.message
          : fallback;
  if (status === 401 && captured && captured === token()) {
    setToken(null);
    window.dispatchEvent(new Event("session-expired"));
  }
  return new ApiError(status, message, detail);
}
export async function request<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  const captured = token();
  if (captured) headers.set("Authorization", `Bearer ${captured}`);
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const response = await fetch(`/api${path}`, { ...init, headers });
  if (init.signal?.aborted) throw toAbortError(init.signal);
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    if (init.signal?.aborted) throw toAbortError(init.signal);
    const error = responseError(response.status, data, captured);
    const seconds = Number(response.headers.get("Retry-After"));
    if (response.status === 429 && Number.isInteger(seconds) && seconds > 0 && seconds <= 120) error.retryAfter = seconds;
    throw error;
  }
  const method = (init.method ?? "GET").toUpperCase();
  const isStatusLookup = method === "POST" &&
    /\/(?:activity-assembly\/(?:paper\/jobs|plan)|questions\/(?:comparison-examples|verify-cases))$/.test(path.split("?", 1)[0]);
  const isMutation = method !== "GET" && method !== "HEAD" && !isStatusLookup;
  // A refresh after a mutation must not join a read started before the write.
  if (isMutation) reads.clear();
  if (response.status === 204) {
    if (isMutation && shouldRefreshInboxForMutation(path)) {
      notifyInboxRefresh(inboxCourseId(path));
    }
    return undefined as T;
  }
  const payload = (await response.json()) as T;
  if (init.signal?.aborted) throw toAbortError(init.signal);
  if (isMutation && shouldRefreshInboxForMutation(path)) {
    notifyInboxRefresh(inboxCourseId(path));
  }
  return payload;
}
interface PendingRead {
  session: string | null;
  request: Promise<unknown>;
  controller: AbortController;
  consumers: number;
}
const reads = new Map<string, PendingRead>();

// Share only concurrent, identical JSON reads. No result cache or expiry window:
// editing, navigation and polling still see the next server response.
function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(toAbortError(signal));
  // Restrict sharing to resource snapshots. Job completion, narration edits
  // and explicit detail reloads must be able to overtake an earlier request.
  const resource = path.split("?", 1)[0];
  if (!/^\/(teacher|admin)\//.test(resource) ||
      !/\/(?:courses|card-stats|preparation-summary|assessment-counts|catalog|materials|classrooms|releases|knowledge|question-candidates|question-previews|inbox)$/.test(resource)) {
    return request<T>(path, { signal });
  }
  const session = token();
  let entry = reads.get(path);
  if (!entry || entry.session !== session) {
    const controller = new AbortController();
    const pending = request<T>(path, { signal: controller.signal }).finally(() => {
      if (reads.get(path)?.controller === controller) reads.delete(path);
    });
    entry = { session, request: pending, controller, consumers: 0 };
    reads.set(path, entry);
  }
  const shared = entry;
  shared.consumers++;
  return new Promise<T>((resolve, reject) => {
    function cancel() {
      reject(toAbortError(signal));
      if (--shared.consumers === 0) {
        if (reads.get(path) === shared) reads.delete(path);
        shared.controller.abort();
      }
    }
    signal?.addEventListener("abort", cancel, { once: true });
    shared.request.then((data) => {
      signal?.removeEventListener("abort", cancel);
      if (session !== token()) reject(toAbortError());
      else resolve(data as T);
    }, (error) => {
      signal?.removeEventListener("abort", cancel);
      reject(error);
    });
  });
}

export const api = {
  get: read,
  post: <T>(p: string, b: unknown, signal?: AbortSignal) =>
    request<T>(p, { method: "POST", body: JSON.stringify(b), signal }),
  patch: <T>(p: string, b: unknown) =>
    request<T>(p, { method: "PATCH", body: JSON.stringify(b) }),
  put: <T>(p: string, b: unknown, signal?: AbortSignal) =>
    request<T>(p, { method: "PUT", body: JSON.stringify(b), signal }),
  delete: (p: string) => request<void>(p, { method: "DELETE" }),
  upload: <T>(p: string, b: FormData) =>
    request<T>(p, { method: "POST", body: b }),
};
export function updateChapterProgression(
  chapterId: number,
  bossStarThreshold: number | null,
) {
  return api.put<{ boss_star_threshold: number | null }>(
    `/teacher/chapters/${chapterId}/progression`,
    { boss_star_threshold: bossStarThreshold },
  );
}
export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : "操作失败，请重试";
function toAbortError(signal?: AbortSignal): Error {
  if (
    signal?.reason instanceof Error &&
    signal.reason.name === "AbortError"
  ) {
    return signal.reason;
  }
  return new DOMException("The operation was aborted.", "AbortError");
}
export async function fileBlob(
  path: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const headers = new Headers();
  const captured = token();
  if (captured) headers.set("Authorization", `Bearer ${captured}`);
  const r = await fetch(`/api${path}`, { headers, signal });
  if (captured !== token())
    throw new Error("账号状态已改变，请重新发起文件请求");
  if (!r.ok) {
    const data = await r.json().catch((err: unknown) => {
      if (signal?.aborted) {
        throw toAbortError(signal);
      }
      if (
        typeof err === "object" &&
        err !== null &&
        "name" in err &&
        (err as { name?: unknown }).name === "AbortError"
      ) {
        throw err;
      }
      return null;
    });
    if (signal?.aborted) {
      throw toAbortError(signal);
    }
    throw responseError(
      r.status,
      data,
      captured,
      "文件读取失败或无权访问",
    );
  }
  const blob = await r.blob().catch((err: unknown) => {
    if (signal?.aborted) {
      throw toAbortError(signal);
    }
    throw err;
  });
  if (signal?.aborted) {
    throw toAbortError(signal);
  }
  if (captured !== token())
    throw new Error("账号状态已改变，请重新发起文件请求");
  return blob;
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
