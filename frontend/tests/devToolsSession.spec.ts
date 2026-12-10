import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { canUseDevTools, clearClassroomCaches } from "../src/shared/devTools";
import {
  clearUserCottageDrafts,
  cottageDraftStorageKey,
  saveCottageDraft,
} from "../src/game/world/cottageEditorBridge";
import { useSession } from "../src/shared/session";
import { useStudentPreferences } from "../src/shared/studentPreferences";
import { api } from "../src/shared/api";
import type { World } from "../src/shared/types";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const world = (): World => ({ default_role: null, player: { map_key: "town_hub", tile_x: 24, tile_y: 28, direction: "left" }, flags: ["old"], chapters: [], npcs: [] });
function context() {
  const session = useSession();
  session.user = { id: 7, name: "演示学生", student_id: "223767516863239", role: "student", dev_tools_enabled: true };
  session.classes = [{ id: 4, name: "当前班级", teacher_id: 2 }, { id: 5, name: "其他班级", teacher_id: 2 }];
  session.classroomId = 4;
  session.world = world();
  session.open({ kind: "developer" });
  api.setToken("development-test-session");
  localStorage.setItem("draft:7:4:q1", "old draft");
  localStorage.setItem("draft:7:5:q1", "other class");
  sessionStorage.setItem("read:7:4:material-186:pdf", "42");
  return session;
}
beforeEach(() => { setActivePinia(createPinia()); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

describe("development replay orchestration", () => {
  it("waits for both world and video preparations without replacing either owner", async () => {
    const session = context(), worldSaved = deferred<void>(), videoSaved = deferred<void>();
    const worldPrepare = vi.fn(() => worldSaved.promise), videoPrepare = vi.fn(() => videoSaved.promise), removed = vi.fn(async () => undefined);
    session.registerRestartPreparation(worldPrepare);
    session.registerRestartPreparation(videoPrepare);
    session.registerRestartPreparation(removed)();
    const post = vi.spyOn(api, "post").mockResolvedValue({ ok: true, user_id: 7, classroom_id: 4 });
    const restarting = session.restartCurrentClassroom();
    expect(worldPrepare).toHaveBeenCalledOnce();
    expect(videoPrepare).toHaveBeenCalledOnce();
    expect(removed).not.toHaveBeenCalled();
    worldSaved.resolve();
    await Promise.resolve();
    expect(post).not.toHaveBeenCalled();
    videoSaved.resolve();
    expect(await restarting).toBe(true);
    expect(post).toHaveBeenCalledOnce();
  });
  it("drains world writes and reading before resetting, clears only verified target caches and preserves login", async () => {
    const session = context(), saved = deferred<void>(), reading = deferred<never>();
    const prepare = vi.fn(() => saved.promise);
    session.registerRestartPreparation(prepare);
    const post = vi.spyOn(api, "post").mockResolvedValue({ok:true,user_id:7,classroom_id:4});
    const read = vi.fn(() => reading.promise);
    session.registerRestartPreparation(read);
    const restart = session.restartCurrentClassroom();
    expect(session.resetBusy).toBe(true);
    expect(await session.restartCurrentClassroom()).toBe(false);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    expect(post.mock.calls.some(([path]) => path === "/dev/progress/reset")).toBe(false);
    saved.resolve();
    reading.resolve({ completed: false, page_no: 42, visited_pages: [42] } as never);
    expect(await restart).toBe(true);
    expect(prepare).toHaveBeenCalledOnce();
    expect(post).toHaveBeenLastCalledWith("/dev/progress/reset", { classroom_id: 4, confirmed: true });
    expect(session.world).toBeNull();
    expect(localStorage.getItem("draft:7:4:q1")).toBeNull();
    expect(localStorage.getItem("draft:7:5:q1")).toBe("other class");
    expect(sessionStorage.getItem("read:7:4:material-186:pdf")).toBeNull();
    expect(api.token()).toBe("development-test-session");
    expect(session.user?.id).toBe(7);
    expect(session.classes).toHaveLength(2);
    expect(session.resetBusy).toBe(false);
    expect(session.restartCompleted).toBe(1);
  });
  it.each(["target", "other"])("clears only selected chapter caches with the %s workspace open", async active => {
    const session = context();
    const removed = ["draft:7:4:practice:a:q", "draft:7:4:assessment-a", "draft:7:4:q1",
      "read:7:4:question:a", "read:7:4:material-18-3:video", "read:7:4:material-18:draft:7"];
    const kept = ["draft:7:4:practice:aa:q", "draft:7:4:assessment-aa", "draft:7:4:shared",
      "read:7:4:question:aa", "read:7:4:material-186:pdf", "draft:7:5:q1"];
    for (const key of [...removed, ...kept]) {
      (key.startsWith("draft:") ? localStorage : sessionStorage).setItem(key, "saved");
    }
    const workspaceKey = "read:7:4:workspace";
    sessionStorage.setItem(workspaceKey, JSON.stringify({ kind: "practice", activity_id: active === "target" ? "a" : "aa" }));
    vi.spyOn(api, "post").mockResolvedValue({ ok: true, user_id: 7, classroom_id: 4,
      cleared_scope: { chapter_ids: [1], activity_ids: ["a"], material_ids: [18], legacy_question_ids: ["q1"] } });
    expect(await session.restartCurrentClassroom({ path: "/dev/experience/reset-chapters", body: { classroom_id: 4, chapter_ids: [1] } })).toBe(true);
    for (const key of removed) expect((key.startsWith("draft:") ? localStorage : sessionStorage).getItem(key)).toBeNull();
    for (const key of kept) expect((key.startsWith("draft:") ? localStorage : sessionStorage).getItem(key)).toBe("saved");
    expect(sessionStorage.getItem(workspaceKey) === null).toBe(active === "target");
  });
  it("keeps progress and browser caches when the server rejects reset", async () => {
    const session = context(), previous = session.world;
    vi.spyOn(api, "post").mockRejectedValue(new Error("仍有未完成提交"));
    await expect(session.restartCurrentClassroom()).rejects.toThrow("未完成提交");
    expect(session.world).toEqual(previous);
    expect(session.workspace).toEqual({ kind: "developer" });
    expect(localStorage.getItem("draft:7:4:q1")).toBe("old draft");
    expect(sessionStorage.getItem("read:7:4:material-186:pdf")).toBe("42");
    expect(session.resetBusy).toBe(false);
    expect(session.restartCompleted).toBe(0);
  });
  it("ignores a late successful response after account switching", async () => {
    const session = context(), response = deferred<never>();
    const post = vi.spyOn(api, "post").mockReturnValue(response.promise);
    const restarting = session.restartCurrentClassroom();
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    session.reset();
    session.user = { id: 8, name: "其他学生", student_id: "193802344597316", role: "student" };
    session.classroomId = 5;
    session.world = world();
    response.resolve({ ok: true, user_id: 7, classroom_id: 4 } as never);
    expect(await restarting).toBe(false);
    expect(session.user.id).toBe(8);
    expect(session.world?.flags).toEqual(["old"]);
    expect(localStorage.getItem("draft:7:4:q1")).toBe("old draft");
    expect(session.resetBusy).toBe(false);
    expect(session.restartCompleted).toBe(0);
  });
  it("rejects disabled tools and class changes while resetting", async () => {
    const session = context(), prepared = deferred<void>();
    session.user!.dev_tools_enabled = false;
    const post = vi.spyOn(api, "post");
    await expect(session.restartCurrentClassroom()).rejects.toThrow("开发工具不可用");
    expect(post).not.toHaveBeenCalled();
    session.user!.dev_tools_enabled = true;
    session.registerRestartPreparation(() => prepared.promise);
    post.mockResolvedValue({ ok: true, user_id: 7, classroom_id: 4 });
    const restarting = session.restartCurrentClassroom();
    await expect(session.switchClassroom(5)).rejects.toThrow("正在重新开始");
    prepared.resolve();
    expect(await restarting).toBe(true);
  });
  it("resets tutorial progress while preserving keybindings and release seq on full classroom reset", async () => {
    const session = context();
    const prefs = useStudentPreferences();
    const original = {
      keybindings: { schema: 1, bindings: { interact: { primary: "KeyF", secondary: null } }, pace_mode: "toggle" },
      tutorial_versions: { world_welcome: 1 }, tutorials_muted: true, last_seen_release_seq: 1, revision: 3,
    };
    const delayedLoad = deferred<typeof original>();
    vi.spyOn(api, "get").mockResolvedValueOnce(original).mockReturnValueOnce(delayedLoad.promise);
    await prefs.load(7);
    const oldPatch = deferred<typeof original>();
    const receipt = { ...original, tutorial_versions: {}, tutorials_muted: false, revision: 5 };
    const patch = vi.spyOn(api, "request").mockReturnValueOnce(oldPatch.promise)
      .mockResolvedValueOnce({ ...receipt, last_seen_release_seq: 2, revision: 6 });
    const writing = prefs.markTutorialSeen("coding", 1);
    const loading = prefs.load(7);
    const post = vi.spyOn(api, "post").mockResolvedValue({ ok: true, user_id: 7, classroom_id: 4, preferences: receipt });
    const resetting = session.restartCurrentClassroom();
    await prefs.markReleaseSeen(2);
    await prefs.markTutorialSeen("reading", 1);
    expect(post).not.toHaveBeenCalled();
    oldPatch.resolve({ ...original, revision: 4 });
    await writing;
    expect(await resetting).toBe(true);
    delayedLoad.resolve(original);
    await loading;
    expect(patch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(patch.mock.calls[1]?.[1]?.body))).toEqual({ expected_revision: 5, last_seen_release_seq: 2 });
    expect(prefs.tutorialVersions).toEqual({});
    expect(prefs.tutorialsMuted).toBe(false);
    expect(prefs.keybindings.bindings.interact?.primary).toBe("KeyF");
    expect(prefs.lastSeenReleaseSeq).toBe(2);
    expect(prefs.revision).toBe(6);
    expect(JSON.parse(localStorage.getItem("pythontopia-student-prefs:7")!)).toMatchObject({
      tutorial_versions: {}, tutorials_muted: false, revision: 6,
    });
    expect(localStorage.getItem("pythontopia-student-prefs-pending:7")).toBeNull();
  });
});

describe("classroom cache reset", () => {
  it("clears current classroom caches from both stores and preserves other classrooms, accounts and preferences", () => {
    const removedSession = ["read:7:2:material-186", "read:7:2:material-186:pdf", "read:7:2:material-186-3:video", "draft:7:2:q1", "assistant:7:2:lesson", "library-view:7:2", "library-scroll:7:2"];
    const retainedSession = ["read:7:20:material-186", "draft:7:20:q1", "assistant:70:2:lesson", "library-view:7:20", "library-scroll:70:2", "library-view:7:2:other", "pythontopia-reborn-session", "classroom:7", "reborn-arrival"];
    const removedLocal = ["draft:7:2:q1", "draft:7:2:q2"];
    const retainedLocal = ["draft:7:20:q1", "draft:70:2:q1", "pythontopia-reborn-interface", "classroom:7"];
    for (const key of [...removedSession, ...retainedSession]) sessionStorage.setItem(key, `value:${key}`);
    for (const key of [...removedLocal, ...retainedLocal]) localStorage.setItem(key, `value:${key}`);
    saveCottageDraft(7, 2, { baseVersion: 1, presetKey: null, items: [], updatedAt: 1 });
    saveCottageDraft(7, 20, { baseVersion: 1, presetKey: null, items: [], updatedAt: 1 });
    saveCottageDraft(70, 2, { baseVersion: 1, presetKey: null, items: [], updatedAt: 1 });
    expect(clearClassroomCaches(7, 2)).toEqual({ failedStorage: false });
    for (const key of removedSession) expect(sessionStorage.getItem(key)).toBeNull();
    for (const key of removedLocal) expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(cottageDraftStorageKey(7, 2))).toBeNull();
    for (const key of retainedSession) expect(sessionStorage.getItem(key)).toBe(`value:${key}`);
    for (const key of retainedLocal) expect(localStorage.getItem(key)).toBe(`value:${key}`);
    expect(localStorage.getItem(cottageDraftStorageKey(7, 20))).not.toBeNull();
    expect(localStorage.getItem(cottageDraftStorageKey(70, 2))).not.toBeNull();
    clearUserCottageDrafts(7);
    expect(localStorage.getItem(cottageDraftStorageKey(7, 20))).toBeNull();
    expect(localStorage.getItem(cottageDraftStorageKey(70, 2))).not.toBeNull();
    expect(clearClassroomCaches(7, 2)).toEqual({ failedStorage: false });
  });

  it("reports inaccessible storage without throwing or skipping the other store", () => {
    localStorage.setItem("draft:7:2:q1", "draft");
    vi.stubGlobal("sessionStorage", { get length() { throw new Error("storage blocked"); } });
    expect(clearClassroomCaches(7, 2)).toEqual({ failedStorage: true });
    expect(localStorage.getItem("draft:7:2:q1")).toBeNull();
  });

  it("continues removing other matching keys after an individual cache removal fails", () => {
    const values = new Map([["read:7:2:a", "one"], ["read:7:2:b", "two"], ["read:7:20:a", "retained"]]);
    const storage = {
      get length() { return values.size; },
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem(key: string) { if (key === "read:7:2:a") throw new Error("blocked"); values.delete(key); },
    } as Storage;
    localStorage.setItem("draft:7:2:q1", "draft");
    expect(clearClassroomCaches(7, 2, { session: storage, local: localStorage })).toEqual({ failedStorage: true });
    expect(values.has("read:7:2:b")).toBe(false);
    expect(values.has("read:7:20:a")).toBe(true);
    expect(localStorage.getItem("draft:7:2:q1")).toBeNull();
  });
});

describe("developer capability", () => {
  it.each([
    undefined,
    null,
    { role: "student" as const },
    { role: "student" as const, dev_tools_enabled: false },
    { role: "teacher" as const, dev_tools_enabled: true },
    { role: "admin" as const, dev_tools_enabled: true },
  ])("rejects unavailable capabilities %s", (user) => {
    expect(canUseDevTools(user)).toBe(false);
  });

  it("allows a student with an explicit server capability", () => {
    expect(canUseDevTools({ role: "student", dev_tools_enabled: true })).toBe(true);
  });
});
