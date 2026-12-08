import releaseManifest from "../../../shared/releases.json";

export type ReleaseLevel = "L0" | "L1" | "L2";
export type ReleaseAudience = "student" | "teacher" | "all";

export interface ReleaseEntry {
  seq: number;
  version: string;
  date: string;
  level: ReleaseLevel;
  audience: ReleaseAudience;
  title: string;
  summary: string;
  items: string[];
}

export interface ReleaseManifest {
  currentVersion: string;
  releases: ReleaseEntry[];
}

export interface UnreadReleaseState {
  hasUnreadBadge: boolean;
  latestL2Notice: ReleaseEntry | null;
  unreadCount: number;
  latestSeq: number;
}

export interface ServerVersionCheckResult {
  stale: boolean;
  serverVersion: string | null;
}

const manifest = releaseManifest as ReleaseManifest;

export const APP_VERSION: string = manifest.currentVersion;

export const RELEASES: readonly ReleaseEntry[] = [...manifest.releases]
  .filter((entry) => entry.audience === "student" || entry.audience === "all")
  .sort((a, b) => b.seq - a.seq);

export const LATEST_RELEASE: ReleaseEntry | null = RELEASES[0] ?? null;

export const LATEST_RELEASE_SEQ: number = LATEST_RELEASE?.seq ?? 0;

export function getUnreadReleaseState(lastSeenSeq: number): UnreadReleaseState {
  const seen = Number.isFinite(lastSeenSeq) ? lastSeenSeq : 0;
  const unread = RELEASES.filter((entry) => entry.seq > seen);
  const hasUnreadBadge = unread.some(
    (entry) => entry.level === "L1" || entry.level === "L2",
  );
  const latestL2Notice = unread.find((entry) => entry.level === "L2") ?? null;

  return {
    hasUnreadBadge,
    latestL2Notice,
    unreadCount: unread.length,
    latestSeq: LATEST_RELEASE_SEQ,
  };
}

export async function checkServerVersionMismatch(
  signal?: AbortSignal,
): Promise<ServerVersionCheckResult> {
  try {
    const res = await fetch("/api/health", {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      return { stale: false, serverVersion: null };
    }
    const data = (await res.json()) as { version?: unknown } | null;
    const rawVersion =
      data && typeof data.version === "string" ? data.version.trim() : "";
    if (!rawVersion) {
      return { stale: false, serverVersion: null };
    }
    return {
      stale: rawVersion !== APP_VERSION,
      serverVersion: rawVersion,
    };
  } catch {
    return { stale: false, serverVersion: null };
  }
}
