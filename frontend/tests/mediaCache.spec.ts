import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaCache, MEDIA_CACHE_TTL } from "../src/shared/mediaCache";

let created = 0;
beforeEach(() => {
  created = 0;
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => `blob:${++created}`),
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => vi.unstubAllGlobals());

function blob(text: string) {
  return new Blob([text]);
}

describe("media cache", () => {
  it("reuses a loaded URL and revokes it after the last pin is released and it expires", async () => {
    const cache = new MediaCache({ maxBytes: 100, limits: { audio: 100 } });
    const loader = vi.fn(async () => blob("audio"));
    const first = await cache.load("audio:1", "audio", loader, { pin: true });
    const second = await cache.load("audio:1", "audio", loader, { pin: true });
    expect(second).toBe(first);
    expect(loader).toHaveBeenCalledTimes(1);
    cache.unpin("audio:1");
    cache.unpin("audio:1");
    cache.prune(Date.now() + MEDIA_CACHE_TTL + 1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    expect(cache.size).toBe(0);
  });

  it("evicts the least recently used unpinned entry when a kind budget is exceeded", async () => {
    const cache = new MediaCache({ maxBytes: 100, limits: { audio: 10 } });
    const first = await cache.load("a", "audio", async () => blob("123456"));
    const second = await cache.load("b", "audio", async () => blob("123456"));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    expect(cache.has("a")).toBe(false);
    expect(cache.has("b")).toBe(true);
    expect(cache.size).toBe(6);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(second);
  });

  it("keeps pinned entries over budget until they are released", async () => {
    const cache = new MediaCache({ maxBytes: 100, limits: { audio: 10 } });
    const first = await cache.load("a", "audio", async () => blob("123456"), { pin: true });
    await cache.load("b", "audio", async () => blob("123456"), { pin: true });
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(first);
    cache.unpin("a");
    cache.prune();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    expect(cache.has("b")).toBe(true);
  });

  it("clears only the requested material prefix and defers revocation while pinned", async () => {
    const cache = new MediaCache({ maxBytes: 100, limits: { audio: 100 } });
    const first = await cache.load("audio:7:3:1", "audio", async () => blob("a"));
    const second = await cache.load("audio:7:4:1", "audio", async () => blob("b"));
    cache.clearPrefix("audio:7:3:");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(second);
    cache.clear();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(second);

    const pinnedUrl = await cache.load("audio:8:1:1", "audio", async () => blob("pinned"), {
      pin: true,
    });
    cache.clearPrefix("audio:8:");
    expect(cache.has("audio:8:1:1")).toBe(false);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(pinnedUrl);
    cache.unpin("audio:8:1:1");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(pinnedUrl);
  });

  it("avoids pin leaks on subscriber abort and prevents small-budget eviction before caller delivery", async () => {
    const cache = new MediaCache({ maxBytes: 4, limits: { audio: 4 } });
    let resolveShared!: (b: Blob) => void;
    const abort1 = new AbortController();

    const s1 = cache.load(
      "shared-audio",
      "audio",
      () =>
        new Promise<Blob>((r) => {
          resolveShared = r;
        }),
      { pin: true, signal: abort1.signal },
    );
    const s2 = cache.acquireLease("shared-audio", "audio", async () => blob("123456"));

    abort1.abort();
    await expect(s1).rejects.toMatchObject({ name: "AbortError" });

    resolveShared(blob("123456"));
    const lease2 = await s2;
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(lease2.url);

    // Zero leaked pins from aborted s1: once lease2 releases, budget prune immediately revokes it
    lease2.release();
    lease2.release();
    const otherLease = await cache.acquireLease("other-audio", "audio", async () => blob("abcdef"));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(lease2.url);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(otherLease.url);
    otherLease.release();

    // Concurrent small-budget loads never revoke an entry before its caller holds its pinned URL
    const [u1, u2] = await Promise.all([
      cache.load("c1", "audio", async () => blob("123456"), { pin: true }),
      cache.load("c2", "audio", async () => blob("654321"), { pin: true }),
    ]);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(u1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(u2);
    cache.unpin("c1");
    cache.prune();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(u1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(u2);
    cache.unpin("c2");
  });

  it("revokes late/unclaimed URLs once on abort+clear races and isolates cross-generation unpin(key)", async () => {
    const cache = new MediaCache({ maxBytes: 1000, limits: { audio: 1000 } });

    // 1) Last subscriber aborts while loader resolves late -> zero leaked ObjectURLs
    let resolveLateBlob!: (b: Blob) => void;
    const abortLate = new AbortController();
    const latePromise = cache.acquireLease(
      "audio:late",
      "audio",
      () =>
        new Promise<Blob>((r) => {
          resolveLateBlob = r;
        }),
      { signal: abortLate.signal },
    );
    abortLate.abort();
    await expect(latePromise).rejects.toMatchObject({ name: "AbortError" });
    const createCountBeforeLate = vi.mocked(URL.createObjectURL).mock.calls.length;
    resolveLateBlob(blob("late-bytes"));
    await Promise.resolve();
    await Promise.resolve();
    expect(vi.mocked(URL.createObjectURL).mock.calls.length).toBe(createCountBeforeLate);

    // 2) Microtask-gap settlement + clear() + abort race revokes created URL strictly once
    let resolveGapBlob!: (b: Blob) => void;
    const abortGap = new AbortController();
    const gapPromise = cache.acquireLease(
      "audio:gap",
      "audio",
      () =>
        new Promise<Blob>((r) => {
          resolveGapBlob = r;
        }),
      { signal: abortGap.signal },
    );
    resolveGapBlob(blob("gap-bytes"));
    await Promise.resolve(); // allow flight.promise IIFE to settle entry before .then runs
    cache.clear();
    abortGap.abort();
    await expect(gapPromise).rejects.toMatchObject({ name: "AbortError" });
    const gapRevokeCalls = vi
      .mocked(URL.revokeObjectURL)
      .mock.calls.filter(([u]) => u === "blob:1");
    expect(gapRevokeCalls).toHaveLength(1);

    // 3) Cross-generation unpin(key) drains retired Gen 1 entry without touching Gen 2's lease pin
    const urlGen1 = await cache.load("audio:same", "audio", async () => blob("gen1"), {
      pin: true,
    });
    cache.clear();
    const gen2Lease = await cache.acquireLease("audio:same", "audio", async () => blob("gen2"));
    cache.unpin("audio:same");
    cache.unpin("audio:same"); // stray extra legacy unpin MUST NOT touch gen2Lease!
    expect(
      vi.mocked(URL.revokeObjectURL).mock.calls.filter(([u]) => u === urlGen1),
    ).toHaveLength(1);
    cache.prune(Date.now() + MEDIA_CACHE_TTL + 10_000);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(gen2Lease.url);

    gen2Lease.release();
    cache.prune(Date.now() + MEDIA_CACHE_TTL + 10_000);
    expect(
      vi.mocked(URL.revokeObjectURL).mock.calls.filter(([u]) => u === gen2Lease.url),
    ).toHaveLength(1);

    // 4) Cross-generation unpin(key, expectedUrl) keeps Gen 1 alive when Gen 2 releases first
    const oldUrl = await cache.load("audio:cross", "audio", async () => blob("a"), { pin: true });
    cache.clear();
    const newUrl = await cache.load("audio:cross", "audio", async () => blob("b"), { pin: true });
    cache.unpin("audio:cross", newUrl);
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(oldUrl);
    cache.unpin("audio:cross", oldUrl);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(oldUrl);
    cache.clear();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(newUrl);
  });
});
