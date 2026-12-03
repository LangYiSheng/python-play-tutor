import type { PDFDocumentProxy } from "pdfjs-dist";

/** Keeps at most two recently opened PDF documents; range chunks stay inside pdf.js. */
export const PDF_CACHE_TTL = 15 * 60 * 1000;
const MB = 1024 * 1024;

export interface PdfDocumentLike {
  destroy: () => Promise<void>;
}

export interface PdfLoadedResource<TDoc extends PdfDocumentLike = PDFDocumentProxy> {
  doc: TDoc;
  bytes?: number;
}

export interface PdfLease<TDoc extends PdfDocumentLike = PDFDocumentProxy> {
  readonly url: string;
  readonly doc: TDoc;
  release: () => void;
}

export type PdfDocumentLoader<TDoc extends PdfDocumentLike = PDFDocumentProxy> = (
  signal: AbortSignal,
) => Promise<TDoc | PdfLoadedResource<TDoc>>;

type Entry<TDoc extends PdfDocumentLike> = {
  url: string;
  doc: TDoc;
  bytes: number;
  lastUsed: number;
  expiresAt: number;
  legacyPins: number;
  leasePins: number;
  deliveryHolds: number;
  claimed: boolean;
  evicted: boolean;
  disposed: boolean;
};

type Subscriber = {
  aborted: boolean;
  hasDeliveryHold: boolean;
  pinKind: "lease" | "legacy";
};

type InFlightEntry<TDoc extends PdfDocumentLike> = {
  url: string;
  epoch: number;
  bytes: number;
  controller: AbortController;
  subscribers: Set<Subscriber>;
  settledEntry: Entry<TDoc> | null;
  promise: Promise<Entry<TDoc>>;
};

function totalPins<TDoc extends PdfDocumentLike>(entry: Entry<TDoc>) {
  return entry.legacyPins + entry.leasePins;
}

function abortError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function isLoadedResource<TDoc extends PdfDocumentLike>(
  value: TDoc | PdfLoadedResource<TDoc>,
): value is PdfLoadedResource<TDoc> {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    "doc" in value &&
    Boolean((value as PdfLoadedResource<TDoc>).doc)
  );
}

export class PdfDocumentCache<TDoc extends PdfDocumentLike = PDFDocumentProxy> {
  private entries = new Map<string, Entry<TDoc>>();
  private retired = new Set<Entry<TDoc>>();
  private inFlight = new Map<string, InFlightEntry<TDoc>>();
  private disposedDocs = new WeakSet<object>();
  private epoch = 0;

  constructor(
    private maxDocs = 2,
    private maxBytes = 40 * MB,
    private ttlMs = PDF_CACHE_TTL,
  ) {}

  has(url: string) {
    const entry = this.entries.get(url);
    return (
      !!entry &&
      !entry.evicted &&
      (entry.expiresAt > Date.now() || totalPins(entry) > 0 || entry.deliveryHolds > 0)
    );
  }

  subscriberCount(url: string) {
    const pending = this.inFlight.get(url);
    if (!pending || pending.epoch !== this.epoch) return 0;
    let count = 0;
    for (const sub of pending.subscribers) {
      if (!sub.aborted) count++;
    }
    return count;
  }

  private createLease(entry: Entry<TDoc>, pinKind: "lease" | "legacy"): PdfLease<TDoc> {
    let released = false;
    return {
      url: entry.url,
      doc: entry.doc,
      release: () => {
        if (released) return;
        released = true;
        if (pinKind === "lease") {
          if (entry.leasePins > 0) entry.leasePins--;
        } else if (entry.legacyPins > 0) {
          entry.legacyPins--;
        }
        this.finalizeIfRetired(entry);
      },
    };
  }

  private isDocReferenced(doc: TDoc): boolean {
    for (const entry of this.entries.values()) {
      if (entry.doc === doc && !entry.disposed) return true;
    }
    for (const entry of this.retired.values()) {
      if (
        entry.doc === doc &&
        !entry.disposed &&
        (totalPins(entry) > 0 || entry.deliveryHolds > 0)
      ) {
        return true;
      }
    }
    return false;
  }

  private disposeDocOnce(doc: TDoc) {
    const key = doc as unknown as object;
    if (this.disposedDocs.has(key) || this.isDocReferenced(doc)) return;
    this.disposedDocs.add(key);
    void doc.destroy().catch(() => undefined);
  }

  private disposeEntryOnce(entry: Entry<TDoc>) {
    if (entry.disposed) return;
    entry.disposed = true;
    this.retired.delete(entry);
    this.disposeDocOnce(entry.doc);
  }

  private finalizeIfRetired(entry: Entry<TDoc>) {
    if (!entry.evicted) return;
    if (totalPins(entry) > 0 || entry.deliveryHolds > 0) return;
    this.disposeEntryOnce(entry);
  }

  private evictEntry(entry: Entry<TDoc>) {
    entry.evicted = true;
    if (this.entries.get(entry.url) === entry) {
      this.entries.delete(entry.url);
    }
    if (totalPins(entry) > 0 || entry.deliveryHolds > 0) {
      if (!entry.disposed) this.retired.add(entry);
      return;
    }
    this.disposeEntryOnce(entry);
  }

  async acquireLease(
    url: string,
    load: PdfDocumentLoader<TDoc>,
    bytes = 0,
    signal?: AbortSignal,
  ): Promise<PdfLease<TDoc>> {
    return this.acquireInternal(url, load, bytes, signal, "lease");
  }

  private async acquireInternal(
    url: string,
    load: PdfDocumentLoader<TDoc>,
    bytes = 0,
    signal: AbortSignal | undefined,
    pinKind: "lease" | "legacy",
  ): Promise<PdfLease<TDoc>> {
    if (signal?.aborted) throw abortError();
    const now = Date.now();
    const hit = this.entries.get(url);
    if (
      hit &&
      !hit.evicted &&
      (hit.expiresAt > now || totalPins(hit) > 0 || hit.deliveryHolds > 0)
    ) {
      hit.lastUsed = now;
      hit.expiresAt = now + this.ttlMs;
      if (pinKind === "lease") hit.leasePins++;
      else hit.legacyPins++;
      hit.claimed = true;
      return this.createLease(hit, pinKind);
    }
    if (hit) this.evictEntry(hit);

    const sub: Subscriber = { aborted: false, hasDeliveryHold: false, pinKind };
    let pending = this.inFlight.get(url);
    if (!pending || pending.epoch !== this.epoch || pending.controller.signal.aborted) {
      const startEpoch = this.epoch;
      const controller = new AbortController();
      const subscribers = new Set<Subscriber>([sub]);
      const flight: InFlightEntry<TDoc> = {
        url,
        epoch: startEpoch,
        bytes,
        controller,
        subscribers,
        settledEntry: null,
        promise: Promise.resolve(undefined as unknown as Entry<TDoc>),
      };
      flight.promise = (async () => {
        try {
          const loaded = await load(controller.signal);
          const doc = isLoadedResource(loaded) ? loaded.doc : loaded;
          const resolvedBytes = isLoadedResource(loaded)
            ? Math.max(flight.bytes, loaded.bytes ?? 0)
            : flight.bytes;
          if (this.inFlight.get(url) === flight) {
            this.inFlight.delete(url);
          }
          if (flight.epoch !== this.epoch) {
            this.disposeDocOnce(doc);
            throw abortError();
          }
          const activeSubs: Subscriber[] = [];
          for (const item of flight.subscribers) {
            if (!item.aborted) activeSubs.push(item);
          }
          if (activeSubs.length === 0 || controller.signal.aborted) {
            this.disposeDocOnce(doc);
            throw abortError();
          }
          const existing = this.entries.get(url);
          if (existing && existing.doc !== doc) {
            this.evictEntry(existing);
          }
          const settledAt = Date.now();
          const entry: Entry<TDoc> =
            existing && !existing.evicted && !existing.disposed
              ? existing
              : {
                  url,
                  doc,
                  bytes: resolvedBytes,
                  lastUsed: settledAt,
                  expiresAt: settledAt + this.ttlMs,
                  legacyPins: 0,
                  leasePins: 0,
                  deliveryHolds: 0,
                  claimed: false,
                  evicted: false,
                  disposed: false,
                };
          entry.lastUsed = settledAt;
          entry.expiresAt = settledAt + this.ttlMs;
          entry.bytes = Math.max(entry.bytes, resolvedBytes);
          for (const item of activeSubs) {
            item.hasDeliveryHold = true;
            entry.deliveryHolds++;
          }
          flight.settledEntry = entry;
          this.entries.set(url, entry);
          this.prune(settledAt);
          return entry;
        } catch (cause) {
          if (this.inFlight.get(url) === flight) {
            this.inFlight.delete(url);
          }
          throw cause;
        }
      })();
      this.inFlight.set(url, flight);
      pending = flight;
    } else {
      if (bytes > pending.bytes) pending.bytes = bytes;
      pending.subscribers.add(sub);
    }

    const activeFlight = pending;
    const cancelIfLastSubscriber = () => {
      for (const item of activeFlight.subscribers) {
        if (!item.aborted) return;
      }
      if (this.inFlight.get(url) === activeFlight) {
        this.inFlight.delete(url);
      }
      activeFlight.controller.abort();
    };

    const claimEntry = (entry: Entry<TDoc>): PdfLease<TDoc> => {
      if (sub.aborted || entry.evicted || entry.disposed || activeFlight.epoch !== this.epoch) {
        if (sub.hasDeliveryHold) {
          sub.hasDeliveryHold = false;
          if (entry.deliveryHolds > 0) entry.deliveryHolds--;
        }
        if (entry.evicted) {
          this.finalizeIfRetired(entry);
        } else if (!entry.claimed && totalPins(entry) === 0 && entry.deliveryHolds === 0) {
          this.evictEntry(entry);
        }
        throw abortError();
      }
      if (sub.pinKind === "lease") entry.leasePins++;
      else entry.legacyPins++;
      entry.claimed = true;
      if (sub.hasDeliveryHold) {
        sub.hasDeliveryHold = false;
        if (entry.deliveryHolds > 0) entry.deliveryHolds--;
      }
      return this.createLease(entry, sub.pinKind);
    };

    if (!signal) {
      const entry = await activeFlight.promise;
      return claimEntry(entry);
    }

    return new Promise<PdfLease<TDoc>>((resolve, reject) => {
      const onAbort = () => {
        sub.aborted = true;
        if (sub.hasDeliveryHold && activeFlight.settledEntry) {
          sub.hasDeliveryHold = false;
          const settled = activeFlight.settledEntry;
          if (settled.deliveryHolds > 0) settled.deliveryHolds--;
          if (settled.evicted) {
            this.finalizeIfRetired(settled);
          } else if (!settled.claimed && totalPins(settled) === 0 && settled.deliveryHolds === 0) {
            this.evictEntry(settled);
          } else if (totalPins(settled) === 0 && settled.deliveryHolds === 0) {
            this.prune();
          }
        }
        cancelIfLastSubscriber();
        reject(abortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      activeFlight.promise.then(
        (entry) => {
          signal.removeEventListener("abort", onAbort);
          try {
            resolve(claimEntry(entry));
          } catch (err) {
            reject(err);
          }
        },
        (error) => {
          signal.removeEventListener("abort", onAbort);
          reject(sub.aborted ? abortError() : error);
        },
      );
    });
  }

  async acquire(
    url: string,
    load: PdfDocumentLoader<TDoc>,
    bytes = 0,
    signal?: AbortSignal,
  ): Promise<TDoc> {
    const lease = await this.acquireInternal(url, load, bytes, signal, "legacy");
    return lease.doc;
  }

  release(url: string, expectedDoc?: TDoc) {
    if (expectedDoc) {
      for (const retiredEntry of this.retired) {
        if (retiredEntry.url === url && retiredEntry.doc === expectedDoc && totalPins(retiredEntry) > 0) {
          if (retiredEntry.legacyPins > 0) retiredEntry.legacyPins--;
          else retiredEntry.leasePins--;
          this.finalizeIfRetired(retiredEntry);
          return;
        }
      }
      const active = this.entries.get(url);
      if (active && active.doc === expectedDoc && totalPins(active) > 0) {
        if (active.legacyPins > 0) active.legacyPins--;
        else active.leasePins--;
        this.finalizeIfRetired(active);
      }
      return;
    }

    // Without a lease or expectedDoc, drain retired older-generation legacy pins first
    // and never touch lease-bound pins on a newer generation entry.
    for (const retiredEntry of this.retired) {
      if (retiredEntry.url === url && retiredEntry.legacyPins > 0) {
        retiredEntry.legacyPins--;
        this.finalizeIfRetired(retiredEntry);
        return;
      }
    }
    const active = this.entries.get(url);
    if (active && active.legacyPins > 0) {
      active.legacyPins--;
      this.finalizeIfRetired(active);
    }
  }

  prune(now = Date.now()) {
    for (const entry of [...this.entries.values()]) {
      if (totalPins(entry) === 0 && entry.deliveryHolds === 0 && entry.expiresAt <= now) {
        this.evictEntry(entry);
      }
    }
    let total = [...this.entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    const oldest = () =>
      [...this.entries.values()]
        .filter((entry) => totalPins(entry) === 0 && entry.deliveryHolds === 0)
        .sort((left, right) => left.lastUsed - right.lastUsed)[0];
    while (this.entries.size > this.maxDocs || total > this.maxBytes) {
      const entry = oldest();
      if (!entry) break;
      total -= entry.bytes;
      this.evictEntry(entry);
    }
  }

  clear() {
    this.epoch++;
    for (const flight of this.inFlight.values()) {
      flight.controller.abort();
    }
    this.inFlight.clear();
    for (const entry of [...this.entries.values()]) {
      this.evictEntry(entry);
    }
  }

  clearUnpinned() {
    for (const entry of [...this.entries.values()]) {
      if (totalPins(entry) === 0 && entry.deliveryHolds === 0) {
        this.evictEntry(entry);
      }
    }
  }

  get size() {
    return this.entries.size;
  }
}

export const pdfCache = new PdfDocumentCache();
