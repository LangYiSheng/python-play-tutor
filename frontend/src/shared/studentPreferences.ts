import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  createDefaultKeybindingConfig,
  normalizeKeybindingConfig,
  resolveKeybindings,
  type KeybindingConfig,
  type PaceMode,
  type ResolvedKeybindings,
} from "../../../shared/input/actions";
import { api, ApiError } from "./api";

const STORAGE_PREFIX = "pythontopia-student-prefs:";
const PENDING_STORAGE_PREFIX = "pythontopia-student-prefs-pending:";
const KEYBINDINGS_DEBOUNCE_MS = 350;

export interface StudentPreferencesSnapshot {
  keybindings: KeybindingConfig;
  tutorial_versions: Record<string, number>;
  tutorials_muted: boolean;
  last_seen_release_seq: number;
  revision: number;
  updated_at?: string | null;
}

export interface StudentPreferencesPatch {
  expected_revision?: number;
  keybindings?: KeybindingConfig;
  tutorial_versions_upsert?: Record<string, number>;
  tutorial_versions_reset?: string[] | "all";
  tutorials_muted?: boolean;
  last_seen_release_seq?: number;
}

export interface ActiveKeybindingsSnapshot {
  config: KeybindingConfig;
  bindings: ResolvedKeybindings;
  paceMode: PaceMode;
}

interface PendingChanges {
  keybindings?: KeybindingConfig;
  tutorialVersionsUpsert: Record<string, number>;
  tutorialVersionsReset: "all" | string[] | null;
  tutorialsMuted?: boolean;
  lastSeenReleaseSeq?: number;
}

function emptyPending(): PendingChanges {
  return {
    tutorialVersionsUpsert: {},
    tutorialVersionsReset: null,
  };
}

function hasPending(p: PendingChanges | null | undefined): boolean {
  if (!p) return false;
  return (
    p.keybindings !== undefined ||
    p.tutorialVersionsReset !== null ||
    Object.keys(p.tutorialVersionsUpsert).length > 0 ||
    p.tutorialsMuted !== undefined ||
    p.lastSeenReleaseSeq !== undefined
  );
}

function defaultSnapshot(): StudentPreferencesSnapshot {
  return {
    keybindings: createDefaultKeybindingConfig(),
    tutorial_versions: {},
    tutorials_muted: false,
    last_seen_release_seq: 0,
    revision: 0,
    updated_at: null,
  };
}

let activeSnapshot: ActiveKeybindingsSnapshot = buildActiveSnapshot(
  createDefaultKeybindingConfig(),
);

function buildActiveSnapshot(config: KeybindingConfig): ActiveKeybindingsSnapshot {
  const normalized = normalizeKeybindingConfig(config);
  return {
    config: normalized,
    bindings: resolveKeybindings(normalized),
    paceMode: normalized.pace_mode,
  };
}

function syncActiveSnapshot(config: KeybindingConfig) {
  activeSnapshot = buildActiveSnapshot(config);
}

/**
 * Non-reactive reader for Phaser / keyboard systems outside Vue components.
 */
export function getActiveKeybindings(): ActiveKeybindingsSnapshot {
  return activeSnapshot;
}

function storageKey(userId: number): string {
  return `${STORAGE_PREFIX}${userId}`;
}

function pendingStorageKey(userId: number): string {
  return `${PENDING_STORAGE_PREFIX}${userId}`;
}

function sanitizeTutorialVersions(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (
      typeof key === "string" &&
      key.length > 0 &&
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 1
    ) {
      result[key] = Math.trunc(value);
    }
  }
  return result;
}

function sanitizeSnapshot(raw: unknown): StudentPreferencesSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const keybindings = normalizeKeybindingConfig(
    obj.keybindings && typeof obj.keybindings === "object"
      ? (obj.keybindings as Partial<KeybindingConfig>)
      : undefined,
  );
  const tutorial_versions = sanitizeTutorialVersions(obj.tutorial_versions);
  const tutorials_muted = obj.tutorials_muted === true;
  const rawSeq = obj.last_seen_release_seq;
  const last_seen_release_seq =
    typeof rawSeq === "number" && Number.isFinite(rawSeq) && rawSeq >= 0
      ? Math.trunc(rawSeq)
      : 0;
  const rawRevision = obj.revision;
  const revision =
    typeof rawRevision === "number" &&
    Number.isFinite(rawRevision) &&
    rawRevision >= 0
      ? Math.trunc(rawRevision)
      : 0;
  const updated_at =
    typeof obj.updated_at === "string" ? obj.updated_at : null;
  return {
    keybindings,
    tutorial_versions,
    tutorials_muted,
    last_seen_release_seq,
    revision,
    updated_at,
  };
}

function sanitizePending(raw: unknown): PendingChanges {
  const result = emptyPending();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
  const obj = raw as Record<string, unknown>;
  if (obj.keybindings && typeof obj.keybindings === "object") {
    result.keybindings = normalizeKeybindingConfig(
      obj.keybindings as Partial<KeybindingConfig>,
    );
  }
  if (obj.tutorialVersionsReset === "all") {
    result.tutorialVersionsReset = "all";
  } else if (Array.isArray(obj.tutorialVersionsReset)) {
    const mods = obj.tutorialVersionsReset.filter(
      (m): m is string => typeof m === "string" && m.length > 0,
    );
    if (mods.length > 0) result.tutorialVersionsReset = Array.from(new Set(mods));
  }
  result.tutorialVersionsUpsert = sanitizeTutorialVersions(
    obj.tutorialVersionsUpsert,
  );
  if (typeof obj.tutorialsMuted === "boolean") {
    result.tutorialsMuted = obj.tutorialsMuted;
  }
  if (
    typeof obj.lastSeenReleaseSeq === "number" &&
    Number.isFinite(obj.lastSeenReleaseSeq) &&
    obj.lastSeenReleaseSeq >= 0
  ) {
    result.lastSeenReleaseSeq = Math.trunc(obj.lastSeenReleaseSeq);
  }
  return result;
}

function readLocalCache(userId: number): StudentPreferencesSnapshot | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    return sanitizeSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalCache(userId: number, snapshot: StudentPreferencesSnapshot) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(snapshot));
  } catch {
    /* Storage may be unavailable in restricted browsing contexts. */
  }
}

function readPendingCache(userId: number): PendingChanges {
  try {
    const raw = localStorage.getItem(pendingStorageKey(userId));
    if (!raw) return emptyPending();
    return sanitizePending(JSON.parse(raw));
  } catch {
    return emptyPending();
  }
}

function writePendingCache(userId: number, pending: PendingChanges) {
  try {
    if (!hasPending(pending)) {
      localStorage.removeItem(pendingStorageKey(userId));
    } else {
      localStorage.setItem(pendingStorageKey(userId), JSON.stringify(pending));
    }
  } catch {
    /* Storage may be unavailable in restricted browsing contexts. */
  }
}

function mergePending(
  older: PendingChanges,
  newer: Partial<PendingChanges>,
): PendingChanges {
  const next: PendingChanges = {
    keybindings:
      newer.keybindings !== undefined
        ? normalizeKeybindingConfig(newer.keybindings)
        : older.keybindings !== undefined
          ? normalizeKeybindingConfig(older.keybindings)
          : undefined,
    tutorialVersionsUpsert: { ...older.tutorialVersionsUpsert },
    tutorialVersionsReset:
      older.tutorialVersionsReset === "all"
        ? "all"
        : older.tutorialVersionsReset
          ? [...older.tutorialVersionsReset]
          : null,
    tutorialsMuted:
      newer.tutorialsMuted !== undefined
        ? newer.tutorialsMuted
        : older.tutorialsMuted,
    lastSeenReleaseSeq:
      newer.lastSeenReleaseSeq !== undefined &&
      older.lastSeenReleaseSeq !== undefined
        ? Math.max(older.lastSeenReleaseSeq, newer.lastSeenReleaseSeq)
        : (newer.lastSeenReleaseSeq ?? older.lastSeenReleaseSeq),
  };

  if (newer.tutorialVersionsReset === "all") {
    next.tutorialVersionsReset = "all";
    next.tutorialVersionsUpsert = {};
  } else if (
    Array.isArray(newer.tutorialVersionsReset) &&
    newer.tutorialVersionsReset.length > 0
  ) {
    for (const mod of newer.tutorialVersionsReset) {
      delete next.tutorialVersionsUpsert[mod];
    }
    if (next.tutorialVersionsReset !== "all") {
      next.tutorialVersionsReset = Array.from(
        new Set([
          ...(next.tutorialVersionsReset ?? []),
          ...newer.tutorialVersionsReset,
        ]),
      );
    }
  }

  if (newer.tutorialVersionsUpsert) {
    for (const [mod, ver] of Object.entries(newer.tutorialVersionsUpsert)) {
      next.tutorialVersionsUpsert[mod] = Math.max(
        next.tutorialVersionsUpsert[mod] ?? 0,
        ver,
      );
    }
  }

  return next;
}

function applyLayer(
  snapshot: StudentPreferencesSnapshot,
  layer: PendingChanges | null | undefined,
): StudentPreferencesSnapshot {
  if (!layer || !hasPending(layer)) return snapshot;
  const next: StudentPreferencesSnapshot = {
    keybindings: normalizeKeybindingConfig(
      layer.keybindings ?? snapshot.keybindings,
    ),
    tutorial_versions: { ...snapshot.tutorial_versions },
    tutorials_muted:
      layer.tutorialsMuted !== undefined
        ? layer.tutorialsMuted
        : snapshot.tutorials_muted,
    last_seen_release_seq:
      layer.lastSeenReleaseSeq !== undefined
        ? Math.max(snapshot.last_seen_release_seq, layer.lastSeenReleaseSeq)
        : snapshot.last_seen_release_seq,
    revision: snapshot.revision,
    updated_at: snapshot.updated_at,
  };

  if (layer.tutorialVersionsReset === "all") {
    next.tutorial_versions = {};
  } else if (Array.isArray(layer.tutorialVersionsReset)) {
    for (const mod of layer.tutorialVersionsReset) {
      delete next.tutorial_versions[mod];
    }
  }
  for (const [mod, ver] of Object.entries(layer.tutorialVersionsUpsert)) {
    next.tutorial_versions[mod] = Math.max(
      next.tutorial_versions[mod] ?? 0,
      ver,
    );
  }
  return next;
}

function buildPatchPayload(
  layer: PendingChanges,
  serverBase?: StudentPreferencesSnapshot,
): Omit<StudentPreferencesPatch, "expected_revision"> | null {
  const body: Omit<StudentPreferencesPatch, "expected_revision"> = {};
  let changed = false;

  if (layer.keybindings !== undefined) {
    body.keybindings = normalizeKeybindingConfig(layer.keybindings);
    changed = true;
  }
  if (layer.tutorialVersionsReset === "all") {
    body.tutorial_versions_reset = "all";
    changed = true;
  } else if (
    Array.isArray(layer.tutorialVersionsReset) &&
    layer.tutorialVersionsReset.length > 0
  ) {
    body.tutorial_versions_reset = [...layer.tutorialVersionsReset];
    changed = true;
  }

  const upserts: Record<string, number> = {};
  for (const [mod, ver] of Object.entries(layer.tutorialVersionsUpsert)) {
    const baseVer =
      serverBase &&
      layer.tutorialVersionsReset !== "all" &&
      !(
        Array.isArray(layer.tutorialVersionsReset) &&
        layer.tutorialVersionsReset.includes(mod)
      )
        ? (serverBase.tutorial_versions[mod] ?? 0)
        : 0;
    if (ver > baseVer) {
      upserts[mod] = ver;
    }
  }
  if (Object.keys(upserts).length > 0) {
    body.tutorial_versions_upsert = upserts;
    changed = true;
  }

  if (layer.tutorialsMuted !== undefined) {
    body.tutorials_muted = layer.tutorialsMuted;
    changed = true;
  }

  if (layer.lastSeenReleaseSeq !== undefined) {
    const baseSeq = serverBase?.last_seen_release_seq ?? 0;
    const merged = Math.max(baseSeq, layer.lastSeenReleaseSeq);
    if (!serverBase || merged > baseSeq) {
      body.last_seen_release_seq = merged;
      changed = true;
    }
  }

  return changed ? body : null;
}

interface ConflictError extends ApiError {
  current?: unknown;
}

function extractConflictSnapshot(error: ApiError): StudentPreferencesSnapshot | null {
  const payload = error.payload as { current?: unknown } | undefined;
  const legacy = (error as ConflictError).current;
  return sanitizeSnapshot(payload?.current ?? legacy);
}

export const useStudentPreferences = defineStore("student-preferences", () => {
  const loaded = ref(false);
  const userId = ref<number | null>(null);
  const revision = ref(0);
  const keybindings = ref<KeybindingConfig>(createDefaultKeybindingConfig());
  const tutorialVersions = ref<Record<string, number>>({});
  const tutorialsMuted = ref(false);
  const lastSeenReleaseSeq = ref(0);

  const resolvedKeybindings = computed<ResolvedKeybindings>(() =>
    resolveKeybindings(keybindings.value),
  );
  const paceMode = computed<PaceMode>(() => keybindings.value.pace_mode);

  let generation = 0;
  let loadSequence = 0;
  let resetPause: symbol | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let confirmedSnapshot: StudentPreferencesSnapshot = defaultSnapshot();
  let inFlight: PendingChanges | null = null;
  let pending: PendingChanges = emptyPending();
  let flushPromise: Promise<void> | null = null;

  function clearFlushTimer() {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer);
      flushTimer = undefined;
    }
  }

  function recomputeEffective(persist = true) {
    const effective = applyLayer(
      applyLayer(confirmedSnapshot, inFlight),
      pending,
    );
    revision.value = confirmedSnapshot.revision;
    keybindings.value = normalizeKeybindingConfig(effective.keybindings);
    tutorialVersions.value = { ...effective.tutorial_versions };
    tutorialsMuted.value = effective.tutorials_muted;
    lastSeenReleaseSeq.value = effective.last_seen_release_seq;
    syncActiveSnapshot(keybindings.value);
    if (persist && userId.value !== null) {
      writeLocalCache(userId.value, effective);
      writePendingCache(
        userId.value,
        inFlight ? mergePending(inFlight, pending) : pending,
      );
    }
  }

  function resetMemoryToDefaults() {
    resetPause = null;
    loaded.value = false;
    userId.value = null;
    confirmedSnapshot = defaultSnapshot();
    inFlight = null;
    pending = emptyPending();
    flushPromise = null;
    recomputeEffective(false);
  }

  function resetForLogout() {
    clearFlushTimer();
    const departingUserId = userId.value;
    if (departingUserId !== null) {
      // Preserve unsent local mutations strictly under the departing account's own key.
      writePendingCache(departingUserId, pending);
    }
    generation += 1;
    resetMemoryToDefaults();
  }

  async function drainPendingQueue(): Promise<void> {
    if (resetPause) return;
    if (flushPromise) {
      await flushPromise;
      if (hasPending(pending) && userId.value !== null) {
        return drainPendingQueue();
      }
      return;
    }

    const targetUserId = userId.value;
    if (targetUserId === null) return;
    const reqGen = generation;

    const executePatch = async (
      body: StudentPreferencesPatch,
    ): Promise<StudentPreferencesSnapshot> =>
      api.request<StudentPreferencesSnapshot>("/student/preferences", {
        method: "PATCH",
        body: JSON.stringify(body),
      });

    const runner = (async () => {
      while (
        !resetPause &&
        hasPending(pending) &&
        reqGen === generation &&
        userId.value === targetUserId
      ) {
        const batch = pending;
        pending = emptyPending();
        inFlight = batch;

        const payload = buildPatchPayload(batch);
        if (!payload) {
          inFlight = null;
          recomputeEffective(true);
          continue;
        }

        try {
          const updated = await executePatch({
            ...payload,
            expected_revision: confirmedSnapshot.revision,
          });
          const sanitized = sanitizeSnapshot(updated);
          if (reqGen !== generation || userId.value !== targetUserId) {
            if (sanitized) writeLocalCache(targetUserId, sanitized);
            return;
          }
          inFlight = null;
          if (sanitized && sanitized.revision >= confirmedSnapshot.revision) confirmedSnapshot = sanitized;
          recomputeEffective(true);
        } catch (error) {
          if (reqGen !== generation || userId.value !== targetUserId) {
            // Re-queue failed in-flight batch strictly under the originating user's pending cache.
            const existing = readPendingCache(targetUserId);
            writePendingCache(targetUserId, mergePending(batch, existing));
            return;
          }

          if (error instanceof ApiError && error.status === 409) {
            try {
              let serverCurrent = extractConflictSnapshot(error);
              if (!serverCurrent) {
                const fetched = await api.get<StudentPreferencesSnapshot>(
                  "/student/preferences",
                );
                serverCurrent = sanitizeSnapshot(fetched);
              }
              if (reqGen !== generation || userId.value !== targetUserId) {
                const existing = readPendingCache(targetUserId);
                writePendingCache(targetUserId, mergePending(batch, existing));
                return;
              }
              if (serverCurrent) {
                confirmedSnapshot = serverCurrent;
                const retryPayload = buildPatchPayload(batch, serverCurrent);
                if (!retryPayload) {
                  inFlight = null;
                  recomputeEffective(true);
                  continue;
                }
                const retried = await executePatch({
                  ...retryPayload,
                  expected_revision: serverCurrent.revision,
                });
                const sanitized = sanitizeSnapshot(retried);
                if (reqGen !== generation || userId.value !== targetUserId) {
                  if (sanitized) writeLocalCache(targetUserId, sanitized);
                  return;
                }
                inFlight = null;
                if (sanitized && sanitized.revision >= confirmedSnapshot.revision) confirmedSnapshot = sanitized;
                recomputeEffective(true);
                continue;
              }
            } catch {
              if (reqGen !== generation || userId.value !== targetUserId) {
                const existing = readPendingCache(targetUserId);
                writePendingCache(targetUserId, mergePending(batch, existing));
                return;
              }
            }
          }

          // Network or retry failure: keep optimistic state & preserve unsent mutations for retry.
          pending = mergePending(batch, pending);
          inFlight = null;
          recomputeEffective(true);
          return;
        }
      }
    })().finally(() => {
      if (flushPromise === runner) {
        flushPromise = null;
      }
    });

    flushPromise = runner;
    await runner;
  }

  function queueMutation(
    mutation: Partial<PendingChanges>,
    options: { debounceMs?: number } = {},
  ): Promise<void> {
    pending = mergePending(pending, mutation);
    recomputeEffective(true);

    if (userId.value === null) return Promise.resolve();

    if (options.debounceMs && options.debounceMs > 0) {
      clearFlushTimer();
      const scheduledUserId = userId.value;
      const scheduledGen = generation;
      flushTimer = setTimeout(() => {
        flushTimer = undefined;
        if (scheduledGen !== generation || userId.value !== scheduledUserId) return;
        void drainPendingQueue();
      }, options.debounceMs);
      return Promise.resolve();
    }

    clearFlushTimer();
    return drainPendingQueue();
  }

  async function load(nextUserId: number): Promise<void> {
    const sameAccount = userId.value === nextUserId;
    if (!sameAccount) {
      clearFlushTimer();
      generation += 1;
      resetMemoryToDefaults();
      userId.value = nextUserId;
      const cached = readLocalCache(nextUserId);
      if (cached) confirmedSnapshot = cached;
      pending = readPendingCache(nextUserId);
      recomputeEffective(false);
    }

    const reqGen = generation;
    const sequence = ++loadSequence;
    const snapshotAtRequest = confirmedSnapshot;
    try {
      const remote = await api.get<StudentPreferencesSnapshot>(
        "/student/preferences",
      );
      if (reqGen !== generation || sequence !== loadSequence || userId.value !== nextUserId) return;
      const sanitized = sanitizeSnapshot(remote);
      if (sanitized && (confirmedSnapshot === snapshotAtRequest || sanitized.revision >= confirmedSnapshot.revision)) {
        confirmedSnapshot = sanitized;
        recomputeEffective(true);
      }
      if (hasPending(pending) && flushTimer === undefined) {
        void drainPendingQueue();
      }
    } catch {
      // Silently fall back to cached/default preferences so gameplay is never blocked.
    } finally {
      if (reqGen === generation && sequence === loadSequence && userId.value === nextUserId) {
        loaded.value = true;
      }
    }
  }

  function updateKeybindings(next: KeybindingConfig) {
    void queueMutation(
      { keybindings: normalizeKeybindingConfig(next) },
      { debounceMs: KEYBINDINGS_DEBOUNCE_MS },
    );
  }

  function setPaceMode(mode: PaceMode) {
    updateKeybindings({
      ...keybindings.value,
      pace_mode: mode,
    });
  }

  async function markTutorialSeen(moduleId: string, version: number): Promise<void> {
    const safeVersion = Math.max(1, Math.trunc(version));
    const mergedVersion = Math.max(
      tutorialVersions.value[moduleId] ?? 0,
      safeVersion,
    );
    await queueMutation({
      tutorialVersionsUpsert: { [moduleId]: mergedVersion },
    });
  }

  async function resetTutorials(
    modules: string[] | "all",
    options?: { unmute?: boolean },
  ): Promise<void> {
    const mutation: Partial<PendingChanges> = {
      tutorialVersionsReset: modules === "all" ? "all" : [...modules],
    };
    if (options?.unmute) {
      mutation.tutorialsMuted = false;
    }
    await queueMutation(mutation);
  }

  async function setTutorialsMuted(muted: boolean): Promise<void> {
    await queueMutation({ tutorialsMuted: Boolean(muted) });
  }

  function pauseForTutorialReset() {
    const token = Symbol();
    resetPause = token;
    clearFlushTimer();
    return {
      settled: flushPromise,
      resume() {
        if (resetPause !== token) return;
        resetPause = null;
        if (hasPending(pending)) void drainPendingQueue();
      },
    };
  }

  function applyTutorialReset(snapshot: StudentPreferencesSnapshot) {
    ++loadSequence;
    confirmedSnapshot = snapshot;
    pending = { ...emptyPending(), keybindings: pending.keybindings, lastSeenReleaseSeq: pending.lastSeenReleaseSeq };
    loaded.value = true;
    recomputeEffective();
  }

  async function markReleaseSeen(seq: number): Promise<void> {
    const safeSeq = Math.max(0, Math.trunc(seq));
    const nextSeq = Math.max(lastSeenReleaseSeq.value, safeSeq);
    if (nextSeq <= lastSeenReleaseSeq.value && loaded.value) return;
    await queueMutation({ lastSeenReleaseSeq: nextSeq });
  }

  return {
    loaded,
    userId,
    revision,
    keybindings,
    resolvedKeybindings,
    paceMode,
    tutorialVersions,
    tutorialsMuted,
    lastSeenReleaseSeq,
    load,
    resetForLogout,
    updateKeybindings,
    setPaceMode,
    markTutorialSeen,
    resetTutorials,
    pauseForTutorialReset,
    applyTutorialReset,
    setTutorialsMuted,
    markReleaseSeen,
  };
});
