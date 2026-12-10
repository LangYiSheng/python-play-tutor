import type { User } from "./types";
import type { Workspace } from "./types";

export type ExperienceClientState = { session?: Record<string, string>; local?: Record<string, string>; workspace?: Workspace };
export function canUseDevTools(user: Pick<User, "role" | "dev_tools_enabled"> | null | undefined): boolean {
  return user?.role === "student" && user.dev_tools_enabled === true;
}

/** Remove only this learner's current classroom caches after a verified reset. */
export function clearClassroomCaches(userId: number, classroomId: number, stores?: { session: Storage; local: Storage }): { failedStorage: boolean } {
  let failedStorage = false;
  const owner = `${userId}:${classroomId}`;
  function clear(resolve: () => Storage, prefixes: string[], exact: string[] = []) {
    try {
      const target = resolve(), exactKeys = new Set(exact), keys: string[] = [];
      for (let index = 0; index < target.length; index++) {
        const key = target.key(index);
        if (key && (exactKeys.has(key) || prefixes.some(prefix => key.startsWith(prefix)))) keys.push(key);
      }
      for (const key of keys) {
        try { target.removeItem(key); }
        catch { failedStorage = true; }
      }
    } catch { failedStorage = true; }
  }
  clear(() => stores?.session ?? sessionStorage,
    [`read:${owner}:`, `draft:${owner}:`, `assistant:${owner}:`, `boss-ack:${owner}:`, `library-view:${owner}:chapter:`, `library-scroll:${owner}:chapter:`], [`library-view:${owner}`, `library-scroll:${owner}`]);
  clear(() => stores?.local ?? localStorage, [`draft:${owner}:`], [`pythontopia:cottage-draft:${owner}`]);
  return { failedStorage };
}

export interface ClearedChapterScope {
  activity_ids?: string[];
  material_ids?: number[];
  legacy_question_ids?: string[];
}

export function clearChapterCaches(userId: number, classroomId: number, scope: ClearedChapterScope) {
  const activities = new Set(scope.activity_ids);
  const materials = new Set(scope.material_ids);
  const legacyQuestions = new Set(scope.legacy_question_ids);
  const draft = `draft:${userId}:${classroomId}:`;
  const read = `read:${userId}:${classroomId}:`;
  const bossAck = `boss-ack:${userId}:${classroomId}:`;
  function matches(storage: Storage, key: string) {
    if (key.startsWith(bossAck)) {
      return activities.has(key.slice(bossAck.length));
    }
    if (key.startsWith(draft)) {
      const suffix = key.slice(draft.length);
      if (legacyQuestions.has(suffix)) return true;
      if (suffix.startsWith("assessment-")) return activities.has(suffix.slice("assessment-".length));
      if (suffix.startsWith("practice:")) return activities.has(suffix.split(":")[1]!);
    }
    if (!key.startsWith(read)) return false;
    const suffix = key.slice(read.length);
    if (suffix.startsWith("question:")) return activities.has(suffix.slice("question:".length));
    if (suffix === "workspace") {
      try {
        const ws = JSON.parse(storage.getItem(key) ?? "null");
        return materials.has(ws?.material_id) || activities.has(ws?.activity_id);
      } catch { return false; }
    }
    const material = /^material-(\d+)(?:-\d+)?(?::|$)/.exec(suffix);
    return material !== null && materials.has(Number(material[1]));
  }
  let failedStorage = false;
  for (const getStorage of [() => sessionStorage, () => localStorage]) {
    try {
      const storage = getStorage();
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key && matches(storage, key)) storage.removeItem(key);
      }
    } catch { failedStorage = true; }
  }
  try {
    // Shared legacy drafts have no activity ID. Other chapters can still recover them.
    for (const id of activities) localStorage.setItem(`${draft}skip-legacy:${id}`, "1");
  } catch { failedStorage = true; }
  return { failedStorage };
}
