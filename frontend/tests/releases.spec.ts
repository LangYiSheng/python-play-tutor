import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_VERSION,
  checkServerVersionMismatch,
  getUnreadReleaseState,
  LATEST_RELEASE,
  LATEST_RELEASE_SEQ,
  RELEASES,
} from "../src/shared/releases";

const REPO_VERSION = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../VERSION"),
  "utf8",
).trim();

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.doUnmock("../../shared/releases.json");
});

describe("releases manifest & unread state", () => {
  it("keeps manifest aligned with VERSION with unique descending sequences", () => {
    expect(APP_VERSION).toBe(REPO_VERSION);
    expect(RELEASES.length).toBeGreaterThanOrEqual(1);
    expect(LATEST_RELEASE?.version).toBe(APP_VERSION);
    expect(LATEST_RELEASE?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const seqs = RELEASES.map((entry) => entry.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i - 1]!).toBeGreaterThan(seqs[i]!);
    }
    expect(LATEST_RELEASE_SEQ).toBe(seqs[0]);

    const unseen = getUnreadReleaseState(0);
    expect(unseen.latestSeq).toBe(LATEST_RELEASE_SEQ);
    expect(unseen.unreadCount).toBe(RELEASES.length);

    const seen = getUnreadReleaseState(LATEST_RELEASE_SEQ);
    expect(seen.hasUnreadBadge).toBe(false);
    expect(seen.latestL2Notice).toBeNull();
    expect(seen.unreadCount).toBe(0);

    const beyond = getUnreadReleaseState(LATEST_RELEASE_SEQ + 99);
    expect(beyond.hasUnreadBadge).toBe(false);
    expect(beyond.unreadCount).toBe(0);

    const invalid = getUnreadReleaseState(Number.NaN);
    expect(invalid.unreadCount).toBe(RELEASES.length);
  });

  it("evaluates L0/L1/L2 levels, audience filtering, and boundary sequences accurately", async () => {
    vi.resetModules();
    vi.doMock("../../shared/releases.json", () => ({
      default: {
        currentVersion: "0.4.0",
        releases: [
          {
            seq: 1,
            version: "0.1.0",
            date: "2026-12-03",
            level: "L1",
            audience: "student",
            title: "初始版本",
            summary: "上线",
            items: ["项 1"],
          },
          {
            seq: 2,
            version: "0.2.0",
            date: "2026-12-05",
            level: "L2",
            audience: "all",
            title: "重点交互更新",
            summary: "新增快捷键定制",
            items: ["支持改键"],
          },
          {
            seq: 3,
            version: "0.3.0",
            date: "2026-12-06",
            level: "L2",
            audience: "teacher",
            title: "仅教师可见公告",
            summary: "后台升级",
            items: ["教师端"],
          },
          {
            seq: 4,
            version: "0.4.0",
            date: "2026-12-07",
            level: "L0",
            audience: "student",
            title: "静默修复",
            summary: "细节修正",
            items: ["修复样式"],
          },
        ],
      },
    }));

    const mod = await import("../src/shared/releases");
    // Teacher-only entry (seq 3) is excluded from student RELEASES.
    expect(mod.RELEASES.map((r) => r.seq)).toEqual([4, 2, 1]);
    expect(mod.LATEST_RELEASE_SEQ).toBe(4);

    // At seq 0: seq 1 (L1), seq 2 (L2), seq 4 (L0) unread -> badge true, L2 notice is seq 2.
    const from0 = mod.getUnreadReleaseState(0);
    expect(from0.hasUnreadBadge).toBe(true);
    expect(from0.latestL2Notice?.seq).toBe(2);
    expect(from0.unreadCount).toBe(3);

    // At seq 1: seq 2 (L2) and seq 4 (L0) unread -> badge true, L2 notice is seq 2.
    const from1 = mod.getUnreadReleaseState(1);
    expect(from1.hasUnreadBadge).toBe(true);
    expect(from1.latestL2Notice?.seq).toBe(2);
    expect(from1.unreadCount).toBe(2);

    // At seq 2: only seq 4 (L0) unread -> no badge, no L2 notice, unreadCount 1.
    const from2 = mod.getUnreadReleaseState(2);
    expect(from2.hasUnreadBadge).toBe(false);
    expect(from2.latestL2Notice).toBeNull();
    expect(from2.unreadCount).toBe(1);

    // At boundary seq 4: all seen.
    const from4 = mod.getUnreadReleaseState(4);
    expect(from4.hasUnreadBadge).toBe(false);
    expect(from4.latestL2Notice).toBeNull();
    expect(from4.unreadCount).toBe(0);
  });
});

describe("checkServerVersionMismatch", () => {
  it("reports stale=false when server version matches APP_VERSION", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: "ok", version: APP_VERSION }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await checkServerVersionMismatch();
    expect(res).toEqual({ stale: false, serverVersion: APP_VERSION });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/health",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
  });

  it("reports stale=true when server version differs from APP_VERSION", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok", version: "0.2.0" }),
      }),
    );

    const res = await checkServerVersionMismatch();
    expect(res).toEqual({ stale: true, serverVersion: "0.2.0" });
  });

  it("degrades safely on HTTP errors, empty payloads, and network failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
      }),
    );
    expect(await checkServerVersionMismatch()).toEqual({
      stale: false,
      serverVersion: null,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ status: "ok", version: "   " }),
      }),
    );
    expect(await checkServerVersionMismatch()).toEqual({
      stale: false,
      serverVersion: null,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    expect(await checkServerVersionMismatch()).toEqual({
      stale: false,
      serverVersion: null,
    });
  });
});
