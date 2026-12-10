import { describe, expect, it, vi } from "vitest";
import { PdfDocumentCache, type PdfDocumentLike } from "../src/shared/pdfCache";

function fakeDoc(): PdfDocumentLike {
  return { destroy: vi.fn(async () => undefined) };
}

describe("pdf document cache", () => {
  it("evicts the oldest unpinned document after the second document", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>(2, 1000, 60_000);
    const first = fakeDoc();
    const second = fakeDoc();
    const third = fakeDoc();
    await cache.acquire("a", async () => first, 10);
    cache.release("a");
    await cache.acquire("b", async () => second, 10);
    cache.release("b");
    await cache.acquire("c", async () => third, 10);
    expect(first.destroy).toHaveBeenCalled();
    expect(second.destroy).not.toHaveBeenCalled();
    expect(cache.has("c")).toBe(true);
  });

  it("does not evict a document while it is still pinned", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>(1, 1000, 60_000);
    const first = fakeDoc();
    const second = fakeDoc();
    await cache.acquire("a", async () => first, 10);
    await cache.acquire("b", async () => second, 10);
    expect(first.destroy).not.toHaveBeenCalled();
    cache.release("a");
    cache.prune();
    expect(first.destroy).toHaveBeenCalled();
    expect(cache.has("a")).toBe(false);
    expect(cache.has("b")).toBe(true);
  });

  it("reuses a cached document and refreshes its pin", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>();
    const doc = fakeDoc();
    const loader = vi.fn(async () => doc);
    expect(await cache.acquire("a", loader)).toBe(doc);
    expect(await cache.acquire("a", loader)).toBe(doc);
    expect(loader).toHaveBeenCalledTimes(1);
    cache.release("a");
    cache.release("a");
    cache.prune();
    expect(doc.destroy).not.toHaveBeenCalled();
  });

  it("destroys expired and unpinned cleared documents while deferring pinned clear until release", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>(2, 1000, 100);
    const doc = fakeDoc();
    await cache.acquire("a", async () => doc);
    cache.release("a");
    cache.prune(Date.now() + 200);
    expect(doc.destroy).toHaveBeenCalled();

    const unpinnedCleared = fakeDoc();
    await cache.acquire("b", async () => unpinnedCleared);
    cache.release("b");
    cache.clear();
    expect(unpinnedCleared.destroy).toHaveBeenCalledTimes(1);

    const pinnedCleared = fakeDoc();
    const lease = await cache.acquireLease("c", async () => pinnedCleared);
    cache.clear();
    expect(cache.has("c")).toBe(false);
    expect(pinnedCleared.destroy).not.toHaveBeenCalled();
    lease.release();
    expect(pinnedCleared.destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps shared load alive when one subscriber aborts and releases pins without leaks", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>(1, 50, 60_000);
    const doc = fakeDoc();
    let resolveLoad!: (value: PdfDocumentLike) => void;
    let capturedSharedSignal: AbortSignal | undefined;

    const sub1Abort = new AbortController();
    const sub2Abort = new AbortController();

    const p1 = cache.acquireLease(
      "shared.pdf",
      (signal) => {
        capturedSharedSignal = signal;
        return new Promise<PdfDocumentLike>((resolve) => {
          resolveLoad = resolve;
        });
      },
      100,
      sub1Abort.signal,
    );
    const p2 = cache.acquireLease(
      "shared.pdf",
      () => Promise.resolve(doc),
      100,
      sub2Abort.signal,
    );

    sub1Abort.abort();
    await expect(p1).rejects.toMatchObject({ name: "AbortError" });
    expect(capturedSharedSignal?.aborted).toBe(false);

    resolveLoad(doc);
    const lease2 = await p2;
    expect(lease2.doc).toBe(doc);
    expect(doc.destroy).not.toHaveBeenCalled();

    // Only subscriber 2 holds a pin; releasing it once makes the entry immediately evictable
    lease2.release();
    lease2.release(); // idempotent double release
    const nextDoc = fakeDoc();
    const nextLease = await cache.acquireLease("next.pdf", async () => nextDoc, 100);
    expect(doc.destroy).toHaveBeenCalledTimes(1);
    nextLease.release();

    // Aborting all subscribers aborts the shared underlying signal AND destroys late-resolving doc once
    let allAbortSignal: AbortSignal | undefined;
    let resolveLateAfterAbort!: (value: PdfDocumentLike) => void;
    const lateAbortedDoc = fakeDoc();
    const onlyAbort = new AbortController();
    const pOnly = cache.acquireLease(
      "all-abort.pdf",
      (signal) => {
        allAbortSignal = signal;
        return new Promise<PdfDocumentLike>((resolve) => {
          resolveLateAfterAbort = resolve;
        });
      },
      10,
      onlyAbort.signal,
    );
    onlyAbort.abort();
    await expect(pOnly).rejects.toMatchObject({ name: "AbortError" });
    expect(allAbortSignal?.aborted).toBe(true);
    resolveLateAfterAbort(lateAbortedDoc);
    await Promise.resolve();
    await Promise.resolve();
    expect(lateAbortedDoc.destroy).toHaveBeenCalledTimes(1);
  });

  it("protects concurrent small-budget deliveries from premature eviction before caller pin handoff", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>(1, 10, 60_000);
    const doc1 = fakeDoc();
    const doc2 = fakeDoc();
    const [lease1, lease2] = await Promise.all([
      cache.acquireLease("k1", async () => doc1, 20),
      cache.acquireLease("k2", async () => doc2, 20),
    ]);
    expect(doc1.destroy).not.toHaveBeenCalled();
    expect(doc2.destroy).not.toHaveBeenCalled();
    lease1.release();
    cache.prune();
    expect(doc1.destroy).toHaveBeenCalledTimes(1);
    expect(doc2.destroy).not.toHaveBeenCalled();
    lease2.release();
  });

  it("enforces idempotent single destroy across clear+abort races and isolates cross-generation release(url)", async () => {
    const cache = new PdfDocumentCache<PdfDocumentLike>(2, 1000, 100);

    // 1) Microtask-gap abort + clear() race destroys settled unclaimed document strictly once
    let resolveRace!: (value: PdfDocumentLike) => void;
    const raceDoc = fakeDoc();
    const raceAbort = new AbortController();
    const racePromise = cache.acquireLease(
      "race.pdf",
      () =>
        new Promise<PdfDocumentLike>((resolve) => {
          resolveRace = resolve;
        }),
      10,
      raceAbort.signal,
    );
    resolveRace(raceDoc);
    await Promise.resolve(); // allow flight.promise IIFE to settle entry before .then runs
    cache.clear();
    raceAbort.abort();
    await expect(racePromise).rejects.toMatchObject({ name: "AbortError" });
    expect(raceDoc.destroy).toHaveBeenCalledTimes(1);

    // 2) Cross-generation release(url) drains retired Gen 1 entry and never decrements Gen 2's pin
    const gen1Doc = fakeDoc();
    const gen2Doc = fakeDoc();
    await cache.acquire("same.pdf", async () => gen1Doc, 10);
    cache.clear(); // retires gen1Doc (legacyPins = 1)

    const gen2Lease = await cache.acquireLease("same.pdf", async () => gen2Doc, 10);
    cache.release("same.pdf"); // releases retired gen1Doc
    cache.release("same.pdf"); // stray extra legacy release MUST NOT touch gen2Lease!
    expect(gen1Doc.destroy).toHaveBeenCalledTimes(1);
    cache.prune(Date.now() + 10_000);
    expect(gen2Doc.destroy).not.toHaveBeenCalled();
    expect(cache.has("same.pdf")).toBe(true);

    gen2Lease.release();
    cache.prune(Date.now() + 10_000);
    expect(gen2Doc.destroy).toHaveBeenCalledTimes(1);

    // 3) Cross-generation release(url, expectedDoc) keeps Gen 1 alive when Gen 2 releases first
    const oldDoc = fakeDoc();
    const newDoc = fakeDoc();
    await cache.acquire("cross.pdf", async () => oldDoc, 100);
    cache.clear();
    await cache.acquire("cross.pdf", async () => newDoc, 100);
    cache.release("cross.pdf", newDoc);
    expect(oldDoc.destroy).not.toHaveBeenCalled();
    cache.release("cross.pdf", oldDoc);
    expect(oldDoc.destroy).toHaveBeenCalledTimes(1);
    cache.clear();
    expect(newDoc.destroy).toHaveBeenCalledTimes(1);
  });
});
