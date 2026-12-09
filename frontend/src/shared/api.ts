import { ref } from "vue";
export const notices = ref<{ id: number; text: string }[]>([]);
let nextId = 0;
export function notify(text: string) {
  if (notices.value.some((notice) => notice.text === text)) return;
  const id = ++nextId;
  notices.value = [...notices.value.slice(-2), { id, text }];
  window.setTimeout(() => {
    notices.value = notices.value.filter((n) => n.id !== id);
  }, 6500);
}
const TOKEN_KEY = "pythontopia-reborn-session";
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public payload?: unknown,
  ) {
    super(message);
  }
}
export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}
let scopedGetSignal: AbortSignal | undefined;
export function withGetSignal<T>(
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = scopedGetSignal;
  scopedGetSignal = signal;
  try {
    return fn();
  } finally {
    scopedGetSignal = previous;
  }
}
export const api = {
  token: () => sessionStorage.getItem(TOKEN_KEY),
  setToken: (token: string | null) => {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  },
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (!(init.body instanceof FormData))
      headers.set("Content-Type", "application/json");
    const token = this.token();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(`/api${path}`, { ...init, headers });
    if (!res.ok) {
      let detail = res.statusText;
      let payload: unknown;
      try {
        const body = await res.json();
        payload = body;
        detail =
          typeof body?.detail === "string"
            ? body.detail
            : JSON.stringify(body?.detail ?? res.statusText);
      } catch (err) {
        if (init.signal?.aborted || isAbortError(err)) {
          throw isAbortError(err)
            ? err
            : new DOMException("Aborted", "AbortError");
        }
      }
      if (init.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      throw new ApiError(res.status, detail, payload);
    }
    if (res.status === 204) return undefined as T;
    return res.json() as Promise<T>;
  },
  get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const activeSignal = signal ?? scopedGetSignal;
    return this.request<T>(path, activeSignal ? { signal: activeSignal } : {});
  },
  post<T>(path: string, body: unknown) {
    return this.request<T>(path, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  put<T>(path: string, body: unknown) {
    return this.request<T>(path, { method: "PUT", body: JSON.stringify(body) });
  },
  async blob(path: string, signal?: AbortSignal) {
    const token = this.token();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path.startsWith("/api") ? path : `/api${path}`, {
      headers,
      signal,
    });
    if (!res.ok) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      throw new ApiError(res.status, "资料加载失败或无权访问");
    }
    return res.blob();
  },
};
export async function reportError(error: unknown) {
  notify(error instanceof Error ? error.message : String(error));
}
