import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useSession } from "../src/shared/session";
import { api, notices } from "../src/shared/api";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";
describe("one workspace and account isolation", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    sessionStorage.clear();
  });
  it("replaces the principal workspace instead of stacking it", () => {
    const store = useSession();
    store.open({ kind: "material", material_id: 10 });
    store.open({ kind: "practice", activity_id: "ch1-practice" });
    expect(store.workspace).toEqual({
      kind: "practice",
      activity_id: "ch1-practice",
    });
    store.open(null);
    expect(store.workspace).toBeNull();
  });
  it("clears memory and credentials on logout", () => {
    const store = useSession();
    store.user = {
      id: 1,
      name: "student",
      student_id: "72953879102235",
      role: "student",
    };
    store.drafts = { q1: "print(1)" };
    api.setToken("a-session");
    store.open({ kind: "settings" });
    store.reset();
    expect(store.user).toBeNull();
    expect(store.drafts).toEqual({});
    expect(api.token()).toBeNull();
    expect(store.workspace).toBeNull();
  });
  it("does not make assistant requests for ordinary workspace navigation", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const store = useSession();
    store.open({ kind: "journal" });
    store.open({ kind: "settings" });
    store.open(null);
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });
});

it("ignores a late world response from a previously selected classroom", async () => {
  setActivePinia(createPinia());
  const store = useSession();
  store.user = {
    id: 1,
    name: "one",
    student_id: "26485103988533",
    role: "student",
  };
  store.classroomId = 1;
  let resolve!: (value: unknown) => void;
  const response = new Promise((r) => {
    resolve = r;
  });
  const get = vi.spyOn(api, "get").mockReturnValue(response as Promise<never>);
  const refresh = store.refresh();
  store.classroomId = 2;
  resolve({
    player: { tile_x: 1, tile_y: 1, map_key: "town_hub", direction: "down" },
    npcs: [],
    quests: [],
    chapters: [],
    flags: ["old-class"],
  });
  await refresh;
  expect(store.world).toBeNull();
  get.mockRestore();
});

describe("classroom switching", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    sessionStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());
  function context() {
    const store = useSession();
    store.user = { id: 1, name: "同学", student_id: "72953879102235", role: "student" };
    store.classes = [1, 2, 3].map(id => ({ id, name: `班级${id}`, teacher_id: 4 }));
    store.classroomId = 1;
    store.world = { default_role: null, player: { tile_x: 1, tile_y: 1, map_key: "town_hub", direction: "down" }, npcs: [], chapters: [], flags: ["first"] };
    store.open({ kind: "classroom" });
    return store;
  }
  it("orders open chapters, waits for real tasks and clears travel intent on reset", () => {
    const store = context();
    store.world!.current_chapter_id = 13;
    store.world!.chapters = [11, 13, 12, 14].map(id => ({ id, title: String(id), order_index: id, available: id !== 12 }));
    expect(store.orderedChapters.map(c => c.id)).toEqual([11, 13, 14]);
    expect(store.currentChapter?.id).toBe(13);
    expect(store.prevChapter?.id).toBe(11);
    expect(store.nextChapter?.id).toBe(14);
    expect(store.currentChapterCompleted).toBe(false);
    store.taskChapters = [
      makeTaskChapter({
        id: 13,
        title: "循环",
        order_index: 13,
        completed: false,
        tasks: [
          makeChapterTask({
            id: "paper",
            title: "卷一",
            kind: "assessment",
            required: true,
            completed: false,
            current: 0,
            total: 1,
            unit: "份",
          }),
        ],
      }),
    ];
    expect(store.currentChapterRemainingSummary).toBe("章节考试");
    expect(store.canUseChapterExit).toBe(false);
    store.taskChapters[0]!.tasks[0]!.completed = true;
    store.taskChapters[0]!.chapter_cleared = true;
    expect(store.canUseChapterExit).toBe(true);
    store.teleportToChapter(14, "statue");
    expect(store.navigationTarget).toEqual({ target: "", chapterId: 14, travelMode: "statue" });
    store.reset();
    expect(store.navigationTarget).toBeNull();
    expect(store.currentChapterId).toBeNull();
    expect(store.orderedChapters).toEqual([]);
  });
  it("keeps the current class and page if the new class cannot load", async () => {
    const store = context();
    vi.spyOn(api, "get").mockRejectedValueOnce(new Error("网络中断"));
    await expect(store.switchClassroom(2)).rejects.toThrow("网络中断");
    expect(store.classroomId).toBe(1);
    expect(store.world?.flags).toEqual(["first"]);
    expect(store.workspace).toEqual({ kind: "classroom" });
  });
  it("atomically changes worlds and ignores the previous request", async () => {
    const store = context();
    let first!: (value: unknown) => void;
    const get = vi.spyOn(api, "get").mockImplementation(path => path.endsWith("=2")
      ? new Promise<unknown>(resolve => { first = resolve; }) as Promise<never>
      : Promise.resolve({ ...store.world, flags: ["third"] }) as Promise<never>);
    const pending = store.switchClassroom(2);
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/world?classroom_id=2"));
    await store.switchClassroom(3);
    first({ ...store.world, flags: ["second"] });
    expect(await pending).toBe(false);
    expect(store.classroomId).toBe(3);
    expect(store.world?.flags).toEqual(["third"]);
    expect(store.workspace).toEqual({ kind: "classroom" });
  });
  it("does not switch after logout or accept a class outside membership", async () => {
    const store = context();
    await expect(store.switchClassroom(7)).rejects.toThrow("请先加入");
    let resolve!: (value: unknown) => void;
    const get = vi.spyOn(api, "get").mockReturnValue(new Promise<unknown>(r => { resolve = r; }) as Promise<never>);
    const pending = store.switchClassroom(2);
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/world?classroom_id=2"));
    store.reset();
    resolve({ flags: ["stale"] });
    expect(await pending).toBe(false);
    expect(store.world).toBeNull();
    expect(store.classroomId).toBeNull();
  });
  it("ignores a switch superseded by a full session reload", async () => {
    const store = context();
    let resolve!: (value: unknown) => void;
    const get = vi.spyOn(api, "get").mockImplementation(path => {
      if (path === "/auth/me") return Promise.resolve(store.user) as Promise<never>;
      if (path === "/classrooms") return Promise.resolve(store.classes) as Promise<never>;
      if (path.endsWith("=2")) return new Promise<unknown>(done => { resolve = done; }) as Promise<never>;
      return Promise.resolve({ ...store.world, flags: ["reloaded"] }) as Promise<never>;
    });
    const pending = store.switchClassroom(2);
    await vi.waitFor(() => expect(get).toHaveBeenCalledWith("/world?classroom_id=2"));
    await store.load();
    resolve({ ...store.world, flags: ["stale-switch"] });
    expect(await pending).toBe(false);
    expect(store.classroomId).toBe(1);
    expect(store.world?.flags).toEqual(["reloaded"]);
  });
  it.each(["chapter", "all"] as const)("reloads the server position after a prerequisite reset with a %s library open", async scope => {
    const store = context();
    const chapters = [1, 2].map(id => ({ id, order_index: id, title: String(id), available: true }));
    Object.assign(store.world!, { current_chapter_id: 2, unlocked_chapter_ids: [1, 2], chapters });
    store.open({ kind: "library", scope, ...(scope === "chapter" && { chapter_id: 2 }) });
    const get = vi.spyOn(api, "get").mockImplementation(async path =>
      path.startsWith("/chapter-tasks") ? { chapters: chapters.map(ch => makeTaskChapter({
        ...ch,
        chapter_cleared: false,
        tasks: ch.id === 1 ? [makeChapterTask({ id: "read-1", title: "阅读", kind: "reading", required: true, completed: false })] : [],
      })) } : { ...store.world, current_chapter_id: 1, unlocked_chapter_ids: [1],
        player: { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" } });
    await store.refreshTasks();
    expect(get).toHaveBeenCalledWith("/world?classroom_id=1");
    expect(store.world?.current_chapter_id).toBe(1);
    expect(store.world?.player.tile_y).toBe(38);
    expect(store.workspace).toEqual(scope === "all" ? { kind: "library", scope } : null);
  });
  it.each(["library", "town_hub"])("resyncs a first-chapter reset from %s and closes the relocked assessment", async mapKey => {
    const store = context();
    const chapter = { id: 1, order_index: 1, title: "第一章", available: true };
    const oldPlayer = { map_key: mapKey, tile_x: 8, tile_y: 9, direction: "left" };
    const spawn = { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" };
    Object.assign(store.world!, { current_chapter_id: 1, chapters: [chapter], player: oldPlayer });
    store.setMapPosition(oldPlayer);
    store.open({ kind: "practice", activity_id: "first-quiz" });
    notices.value = [];
    const get = vi.spyOn(api, "get").mockImplementation(async path => path.startsWith("/chapter-tasks") ? {
      chapters: [makeTaskChapter({
        ...chapter,
        boss_unlocked: false,
        tasks: [makeChapterTask({ id: "first-quiz", title: "考核", activity_id: "first-quiz", kind: "assessment", required: true, locked: true })],
      })],
      player_position: { ...spawn, chapter_id: 1 },
    } : { ...store.world, player: spawn });
    await store.refreshTasks();
    expect(get).toHaveBeenCalledWith("/world?classroom_id=1");
    expect(store.currentChapterId).toBe(1);
    expect(store.world?.player).toEqual(spawn);
    expect(store.mapPosition).toEqual(spawn);
    expect(store.workspace).toBeNull();
    expect(notices.value.map(n => n.text)).toContain("当前活动暂不可进入，请先达到本章星数门槛。");
  });
  it("closes an unpublished practice even when the player has not moved", async () => {
    const store = context();
    const chapter = { id: 1, title: "第一章", order_index: 1, available: true };
    Object.assign(store.world!, { current_chapter_id: 1, chapters: [chapter] });
    store.open({ kind: "practice", activity_id: "removed" });
    const get = vi.spyOn(api, "get").mockResolvedValue({
      chapters: [makeTaskChapter({ ...chapter, tasks: [] })], player_position: { ...store.world!.player, chapter_id: 1 },
    });
    await store.refreshTasks();
    expect(store.workspace).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });
  it("recovers cleanly when the active chapter is paused mid-session or all chapters close", async () => {
    const store = context();
    store.world!.current_chapter_id = 2;
    store.world!.unlocked_chapter_ids = [1, 2];
    store.world!.chapters = [
      { id: 1, title: "第一章", order_index: 1, available: true },
      { id: 2, title: "第二章", order_index: 2, available: true },
    ];
    store.open({ kind: "taskList", category: "objective", chapter_id: 2 });
    const get = vi.spyOn(api, "get").mockImplementation((path) => {
      if (path.startsWith("/chapter-tasks")) {
        return Promise.resolve({
          chapters: [makeTaskChapter({ id: 1, title: "第一章", order_index: 1, completed: true, chapter_cleared: true, tasks: [] })],
        }) as Promise<never>;
      }
      return Promise.resolve({
        ...store.world,
        current_chapter_id: 1,
        unlocked_chapter_ids: [1],
        chapters: [{ id: 1, title: "第一章", order_index: 1, available: true }],
      }) as Promise<never>;
    });
    await store.refreshTasks();
    expect(get).toHaveBeenCalledWith("/world?classroom_id=1");
    expect(store.currentChapterId).toBe(1);
    expect(store.workspace).toBeNull();

    // Pause remaining chapter too -> falls back to null chapter cleanly
    get.mockImplementation((path) => {
      if (path.startsWith("/chapter-tasks")) return Promise.resolve({ chapters: [] }) as Promise<never>;
      return Promise.resolve({
        ...store.world,
        current_chapter_id: null,
        unlocked_chapter_ids: [],
        chapters: [],
      }) as Promise<never>;
    });
    await store.refreshTasks();
    expect(store.currentChapterId).toBeNull();
    expect(store.orderedChapters).toEqual([]);
  });
});
