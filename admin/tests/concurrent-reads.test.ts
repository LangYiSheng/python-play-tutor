import { afterEach, expect, it, vi } from "vitest";
import { api, setToken } from "@/lib/api";

const url = "/teacher/courses/9/preparation-summary";
function pendingFetch() {
  const requests: { signal: AbortSignal; finish: (value: number) => void }[] = [];
  vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => {
    if (init.method === "PUT") return Promise.resolve(Response.json({ok: true}));
    return new Promise<Response>((resolve) => {
      requests.push({ signal: init.signal!, finish: (value) => resolve(Response.json({ value })) });
    });
  }));
  return requests;
}

afterEach(() => {
  setToken(null);
  vi.unstubAllGlobals();
});

it("shares only simultaneous identical reads and cancels one subscriber independently", async () => {
  const calls = pendingFetch();
  const first = new AbortController();
  const a = api.get(url, first.signal);
  const b = api.get(url);
  expect(calls).toHaveLength(1);
  first.abort();
  await expect(a).rejects.toMatchObject({ name: "AbortError" });
  expect(calls[0].signal.aborted).toBe(false);
  calls[0].finish(1);
  expect(await b).toEqual({value: 1});
  const c = api.get(url);
  expect(calls).toHaveLength(2);
  calls[1].finish(2);
  expect(await c).toEqual({value: 2});
});

it("separates post-edit reads, queries, courses and sessions", async () => {
  const calls = pendingFetch();
  setToken("session-a");
  const stale = api.get(url);
  await api.put("/teacher/courses/9/activities/a", {});
  const refreshed = api.get(url);
  const chapter = api.get(url + "?view=chapters");
  const other = api.get(url.replace("/9/", "/10/"));
  expect(calls).toHaveLength(4);
  setToken("session-b");
  const current = api.get(url);
  expect(calls).toHaveLength(5);
  const finished = Promise.allSettled([stale, refreshed, chapter, other]);
  calls.forEach((item, i) => item.finish(i));
  expect((await finished).every((r) => r.status === "rejected")).toBe(true);
  expect(await current).toEqual({ value: 4 });
});

it("aborts the underlying request only after the last subscriber leaves", async () => {
  const calls = pendingFetch();
  const a = new AbortController();
  const b = new AbortController();
  const all = Promise.allSettled([api.get(url, a.signal), api.get(url, b.signal)]);
  a.abort();
  b.abort();
  expect(calls[0].signal.aborted).toBe(true);
  expect((await all).every((r) => r.status === "rejected")).toBe(true);
  calls[0].finish(1);
});

it("lets a narration job completion fetch a newer snapshot while the first read is pending", async () => {
  const calls = pendingFetch();
  const path = "/teacher/courses/9/materials/4/narrations";
  const initial = api.get(path);
  const completion = api.get(path);
  expect(calls).toHaveLength(2);
  calls[1].finish(2);
  expect(await completion).toEqual({ value: 2 });
  calls[0].finish(1);
  expect(await initial).toEqual({ value: 1 });
});
