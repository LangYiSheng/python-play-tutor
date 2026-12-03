/** Bounded in-memory cache for authenticated media (audio and page images). */
export type MediaKind = "audio" | "image";

export const MEDIA_CACHE_TTL = 15 * 60 * 1000;
const MB = 1024 * 1024;

export interface MediaLease {
  readonly key: string;
  readonly url: string;
  release: () => void;
}

type Entry = {
  key: string;
  url: string;
  bytes: number;
  kind: MediaKind;
  lastUsed: number;
  expiresAt: number;
  legacyPins: number;
  leasePins: number;
  deliveryHolds: number;
  claimed: boolean;
  evicted: boolean;
  disposed: boolean;
};

type Options = {
  maxBytes?: number;
  limits?: Partial<Record<MediaKind, number>>;
};

type Subscriber = {
  aborted: boolean;
  hasDeliveryHold: boolean;
  pinKind: "none" | "lease" | "legacy";
  ttlMs: number;
  loader: (signal: AbortSignal) => Promise<Blob>;
};

type InFlightMedia = {
  key: string;
  kind: MediaKind;
  epoch: number;
  invalidated: boolean;
  controller: AbortController;
  subscribers: Set<Subscriber>;
  settledEntry: Entry | null;
  promise: Promise<Entry>;
};

function totalPins(entry: Entry) {
  return entry.legacyPins + entry.leasePins;
}

function abortError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

export class MediaCache {
  private entries = new Map<string, Entry>();
  private retired = new Set<Entry>();
  private inFlight = new Map<string, InFlightMedia>();
  private epoch = 0;
  private maxBytes: number;
  private limits: Record<MediaKind, number>;

  constructor(options: Options = {}) {
    this.maxBytes = options.maxBytes ?? 50 * MB;
    this.limits = { audio: 30 * MB, image: 20 * MB, ...options.limits };
  }

  private createLease(entry: Entry, pinKind: "none" | "lease" | "legacy"): MediaLease {
    let released = pinKind === "none";
    return {
      key: entry.key,
      url: entry.url,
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

  private disposeEntryOnce(entry: Entry) {
    if (entry.disposed) return;
    entry.disposed = true;
    this.retired.delete(entry);
    URL.revokeObjectURL(entry.url);
  }

  private finalizeIfRetired(entry: Entry) {
    if (!entry.evicted) return;
    if (totalPins(entry) > 0 || entry.deliveryHolds > 0) return;
    this.disposeEntryOnce(entry);
  }

  private evictEntry(entry: Entry) {
    entry.evicted = true;
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
    }
    if (totalPins(entry) > 0 || entry.deliveryHolds > 0) {
      if (!entry.disposed) this.retired.add(entry);
      return;
    }
    this.disposeEntryOnce(entry);
  }

  async acquireLease(
    key: string,
    kind: MediaKind,
    loader: (signal: AbortSignal) => Promise<Blob>,
    options: { signal?: AbortSignal; pin?: boolean; ttlMs?: number } = {},
  ): Promise<MediaLease> {
    if (options.signal?.aborted) throw abortError();
    const shouldPin = options.pin ?? true;
    return this.loadInternal(
      key,
      kind,
      loader,
      options,
      shouldPin ? "lease" : "none",
    );
  }

  async load(
    key: string,
    kind: MediaKind,
    loader: (signal: AbortSignal) => Promise<Blob>,
    options: { signal?: AbortSignal; pin?: boolean; ttlMs?: number } = {},
  ): Promise<string> {
    const lease = await this.loadInternal(
      key,
      kind,
      loader,
      options,
      options.pin ? "legacy" : "none",
    );
    return lease.url;
  }

  private async loadInternal(
    key: string,
    kind: MediaKind,
    loader: (signal: AbortSignal) => Promise<Blob>,
    options: { signal?: AbortSignal; pin?: boolean; ttlMs?: number } = {},
    pinKind: "none" | "lease" | "legacy" = "none",
  ): Promise<MediaLease> {
    if (options.signal?.aborted) throw abortError();
    const now = Date.now();
    const ttlMs = options.ttlMs ?? MEDIA_CACHE_TTL;

    const hit = this.entries.get(key);
    if (
      hit &&
      !hit.evicted &&
      !hit.disposed &&
      (hit.expiresAt > now || totalPins(hit) > 0 || hit.deliveryHolds > 0)
    ) {
      hit.lastUsed = now;
      hit.expiresAt = now + ttlMs;
      if (pinKind === "lease") hit.leasePins++;
      else if (pinKind === "legacy") hit.legacyPins++;
      hit.claimed = true;
      return this.createLease(hit, pinKind);
    }
    if (hit) this.evictEntry(hit);

    const sub: Subscriber = {
      aborted: false,
      hasDeliveryHold: false,
      pinKind,
      ttlMs,
      loader,
    };

    let pending = this.inFlight.get(key);
    if (
      !pending ||
      pending.invalidated ||
      pending.epoch !== this.epoch ||
      pending.controller.signal.aborted
    ) {
      const startEpoch = this.epoch;
      const controller = new AbortController();
      const subscribers = new Set<Subscriber>([sub]);
      const flight: InFlightMedia = {
        key,
        kind,
        epoch: startEpoch,
        invalidated: false,
        controller,
        subscribers,
        settledEntry: null,
        promise: Promise.resolve(undefined as unknown as Entry),
      };
      flight.promise = (async () => {
        const tried = new Set<Subscriber>();
        let lastError: unknown;
        try {
          for (;;) {
            if (flight.invalidated || flight.epoch !== this.epoch || controller.signal.aborted) {
              throw abortError();
            }
            const candidate = [...flight.subscribers].find(
              (item) => !item.aborted && !tried.has(item),
            );
            if (!candidate) {
              throw lastError ?? abortError();
            }
            tried.add(candidate);
            try {
              const blob = await candidate.loader(controller.signal);
              if (this.inFlight.get(key) === flight) {
                this.inFlight.delete(key);
              }
              if (flight.invalidated || flight.epoch !== this.epoch) {
                throw abortError();
              }
              const activeSubs = [...flight.subscribers].filter((item) => !item.aborted);
              if (activeSubs.length === 0 || controller.signal.aborted) {
                throw abortError();
              }
              const existing = this.entries.get(key);
              if (existing) this.evictEntry(existing);
              const url = URL.createObjectURL(blob);
              const settledAt = Date.now();
              const maxTtl = activeSubs.reduce(
                (acc, item) => Math.max(acc, item.ttlMs),
                MEDIA_CACHE_TTL,
              );
              const entry: Entry = {
                key,
                url,
                bytes: blob.size,
                kind,
                lastUsed: settledAt,
                expiresAt: settledAt + maxTtl,
                legacyPins: 0,
                leasePins: 0,
                deliveryHolds: 0,
                claimed: false,
                evicted: false,
                disposed: false,
              };
              for (const item of activeSubs) {
                item.hasDeliveryHold = true;
                entry.deliveryHolds++;
              }
              flight.settledEntry = entry;
              this.entries.set(key, entry);
              this.prune(settledAt, key);
              return entry;
            } catch (err) {
              lastError = err;
              if (flight.invalidated || flight.epoch !== this.epoch || controller.signal.aborted) {
                throw abortError();
              }
              const hasAnotherActive = [...flight.subscribers].some(
                (item) => !item.aborted && !tried.has(item),
              );
              if (!hasAnotherActive) {
                throw err;
              }
            }
          }
        } finally {
          if (this.inFlight.get(key) === flight) {
            this.inFlight.delete(key);
          }
        }
      })();
      this.inFlight.set(key, flight);
      pending = flight;
    } else {
      pending.subscribers.add(sub);
    }

    const activeFlight = pending;
    const cancelIfLastSubscriber = () => {
      for (const item of activeFlight.subscribers) {
        if (!item.aborted) return;
      }
      if (this.inFlight.get(key) === activeFlight) {
        this.inFlight.delete(key);
      }
      activeFlight.controller.abort();
    };

    const claimEntry = (entry: Entry): MediaLease => {
      if (
        sub.aborted ||
        entry.evicted ||
        entry.disposed ||
        activeFlight.invalidated ||
        activeFlight.epoch !== this.epoch
      ) {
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
      // Pin BEFORE releasing deliveryHold so (pins + deliveryHolds) never drops to 0 mid-handoff.
      if (sub.pinKind === "lease") entry.leasePins++;
      else if (sub.pinKind === "legacy") entry.legacyPins++;
      entry.claimed = true;
      if (sub.hasDeliveryHold) {
        sub.hasDeliveryHold = false;
        if (entry.deliveryHolds > 0) entry.deliveryHolds--;
      }
      return this.createLease(entry, sub.pinKind);
    };

    if (!options.signal) {
      const entry = await activeFlight.promise;
      return claimEntry(entry);
    }

    const signal = options.signal;
    return new Promise<MediaLease>((resolve, reject) => {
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

  pin(key: string) {
    const entry = this.entries.get(key);
    if (!entry || entry.evicted || entry.disposed) return;
    entry.legacyPins++;
    entry.lastUsed = Date.now();
    entry.expiresAt = Date.now() + MEDIA_CACHE_TTL;
  }

  unpin(key: string, expectedUrl?: string) {
    if (expectedUrl) {
      for (const retiredEntry of this.retired) {
        if (retiredEntry.key === key && retiredEntry.url === expectedUrl && totalPins(retiredEntry) > 0) {
          if (retiredEntry.legacyPins > 0) retiredEntry.legacyPins--;
          else retiredEntry.leasePins--;
          this.finalizeIfRetired(retiredEntry);
          return;
        }
      }
      const active = this.entries.get(key);
      if (active && active.url === expectedUrl && totalPins(active) > 0) {
        if (active.legacyPins > 0) active.legacyPins--;
        else active.leasePins--;
        this.finalizeIfRetired(active);
      }
      return;
    }

    // Without a lease or expectedUrl, drain retired older-generation legacy pins first
    // and never touch lease-bound pins on a newer generation entry.
    for (const retiredEntry of this.retired) {
      if (retiredEntry.key === key && retiredEntry.legacyPins > 0) {
        retiredEntry.legacyPins--;
        this.finalizeIfRetired(retiredEntry);
        return;
      }
    }
    const active = this.entries.get(key);
    if (active && active.legacyPins > 0) {
      active.legacyPins--;
      this.finalizeIfRetired(active);
    }
  }

  has(key: string) {
    const entry = this.entries.get(key);
    return Boolean(entry && !entry.evicted && !entry.disposed);
  }

  prune(now = Date.now(), protectedKey?: string) {
    for (const entry of [...this.entries.values()]) {
      if (
        entry.key !== protectedKey &&
        totalPins(entry) === 0 &&
        entry.deliveryHolds === 0 &&
        entry.expiresAt <= now
      ) {
        this.evictEntry(entry);
      }
    }
    const totals: Record<MediaKind, number> = { audio: 0, image: 0 };
    for (const entry of this.entries.values()) totals[entry.kind] += entry.bytes;
    let total = totals.audio + totals.image;
    const oldest = () =>
      [...this.entries.values()]
        .filter(
          (entry) =>
            totalPins(entry) === 0 &&
            entry.deliveryHolds === 0 &&
            entry.key !== protectedKey,
        )
        .sort((left, right) => left.lastUsed - right.lastUsed)[0];
    while (
      total > this.maxBytes ||
      totals.audio > this.limits.audio ||
      totals.image > this.limits.image
    ) {
      const entry = oldest();
      if (!entry) break;
      total -= entry.bytes;
      totals[entry.kind] -= entry.bytes;
      this.evictEntry(entry);
    }
  }

  clear() {
    this.epoch++;
    for (const pending of this.inFlight.values()) {
      pending.invalidated = true;
      pending.controller.abort();
    }
    this.inFlight.clear();
    for (const entry of [...this.entries.values()]) {
      this.evictEntry(entry);
    }
  }

  clearPrefix(prefix: string) {
    for (const [key, pending] of [...this.inFlight.entries()]) {
      if (key.startsWith(prefix)) {
        pending.invalidated = true;
        pending.controller.abort();
        this.inFlight.delete(key);
      }
    }
    for (const entry of [...this.entries.values()]) {
      if (entry.key.startsWith(prefix)) this.evictEntry(entry);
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
    return [...this.entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  }
}

export const mediaCache = new MediaCache();
