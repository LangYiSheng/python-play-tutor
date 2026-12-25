import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import { nextTick } from "vue";
import { api, ApiError } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import { useUiPreferences } from "../src/shared/uiPreferences";
import WorldCanvas from "../src/features/WorldCanvas.vue";
import DialogueLayer from "../src/features/DialogueLayer.vue";
import { mapDebug, resetMapDebug } from "../src/features/developer/mapDebug";
import { createWorld } from "../src/game/adapters/world";
import type { WorldCallbacks, WorldHandle } from "../src/game/world/types";
import type { Classroom, User, World } from "../src/shared/types";

vi.mock("../src/game/adapters/world", () => ({ createWorld: vi.fn() }));

let pinia: Pinia;
const mounted: VueWrapper[] = [];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const person = (id: number): User => ({
  id,
  name: `Student ${id}`,
  student_id: `student-${id}@example.test`,
  role: "student",
});
const classroom = (id: number): Classroom => ({
  id,
  name: `Class ${id}`,
  teacher_id: 9,
});
const world = (flag = "current"): World => ({
  default_role: null,
  player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
  npcs: [],
  chapters: [],
  flags: [flag],
});
beforeEach(() => {
  vi.mocked(createWorld).mockClear();
  resetMapDebug();
  pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = person(1);
  session.classroomId = 1;
  session.world = world();
  useUiPreferences().reduceMotion = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.reject(new Error("Unexpected backend call in unit test")),
    ),
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  await nextTick();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function canvas() {
  let callbacks!: WorldCallbacks;
  const getMapPosition = vi.fn(() => world().player);
  const handle: WorldHandle = {
    destroy: vi.fn(),
    setPaused: vi.fn(),
    setEnvironmentOverrides: vi.fn(),
    setDebugConfig: vi.fn(),
    setNpcs: vi.fn(),
    setFlags: vi.fn(),
    setRuntime: vi.fn(),
    setStageContext: vi.fn(),
    travelChapter: vi.fn(),
    relocateWorld: vi.fn(),
    setPlayer: vi.fn(),
    direction: vi.fn(),
    interact: vi.fn(),
    guide: vi.fn(),
    mute: vi.fn(),
    setVolume: vi.fn(),
    getMapPosition,
  };
  vi.mocked(createWorld).mockImplementation(
    (_root, _player, _npcs, _flags, received) => {
      callbacks = received;
      return handle;
    },
  );
  const wrapper = mount(WorldCanvas, {
    props: { paused: false },
    global: { plugins: [pinia] },
  });
  mounted.push(wrapper);
  await flushPromises();
  return { callbacks, wrapper, getMapPosition, handle };
}

describe("pending world interactions", () => {
  it("saves a gate position first and applies the chapter and landing tile together", async () => {
    const saved = deferred<void>();
    vi.spyOn(api, "request").mockReturnValue(saved.promise);
    const destination = { ...world(), current_chapter_id: 2, player: { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" } };
    const post = vi.spyOn(api, "post").mockResolvedValue({ player: destination.player, current_chapter_id: 2, world: destination });
    const { callbacks } = await canvas();
    const task = callbacks.chapterTravel({ mode: "next_chapter" }, { ...world().player, tile_x: 54, tile_y: 27 });
    await flushPromises();
    expect(post).not.toHaveBeenCalled();
    saved.resolve();
    expect(await task).toEqual(destination.player);
    expect(post).toHaveBeenCalledExactlyOnceWith("/world/chapter-travel", { classroom_id: 1, mode: "next_chapter", target_chapter_id: undefined });
    expect(useSession().currentChapterId).toBe(2);
    expect(useSession().mapPosition).toEqual(destination.player);
  });
  it("drops an indoor map teleport response after switching class and back", async () => {
    const session = useSession();
    session.world!.player.map_key = "library";
    const pending = deferred<unknown>();
    const post = vi.spyOn(api, "post").mockReturnValue(pending.promise);
    const { callbacks } = await canvas();
    const task = callbacks.chapterTravel({ mode: "map_teleport", chapterId: 4 }, session.world!.player);
    await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
    session.classroomId = 2;
    session.classroomId = 1;
    pending.resolve({ player: world().player, current_chapter_id: 4, world: world() });
    expect(await task).toBeNull();
    expect(session.world?.player.map_key).toBe("library");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("drains pending position saves before the world is restarted", async () => {
    const saved = deferred<void>();
    const request = vi.spyOn(api, "request").mockReturnValue(saved.promise);
    const { callbacks, wrapper, handle } = await canvas();
    callbacks.position({ ...world().player, tile_x: 25 });
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    let complete = false;
    const pending = (wrapper.vm as unknown as { flushSaves(): Promise<void> }).flushSaves().then(() => { complete = true; });
    await flushPromises();
    expect(handle.setPaused).toHaveBeenLastCalledWith(true);
    expect(complete).toBe(false);
    saved.resolve();
    await pending;
    expect(complete).toBe(true);
  });
  it("applies the actual environment music volume without recreating the world", async () => {
    const { handle } = await canvas();
    const preferences = useUiPreferences();
    expect(handle.setVolume).toHaveBeenCalledWith(0.15);
    preferences.musicVolume = 0.42;
    useSession().audioEnabled = true;
    await flushPromises();
    expect(handle.setVolume).toHaveBeenLastCalledWith(0.42);
    expect(handle.mute).toHaveBeenLastCalledWith(false);
    expect(createWorld).toHaveBeenCalledTimes(1);
  });
  it("renders world interaction hints with a separated keycap badge and action label", async () => {
    let coarse = false;
    let onPointerChange: (() => void) | undefined;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return coarse;
        },
        addEventListener: vi.fn((_event: string, cb: () => void) => {
          onPointerChange = cb;
        }),
        removeEventListener: vi.fn(),
      })),
    );
    const { callbacks, wrapper } = await canvas();
    expect(wrapper.find(".world-hint").exists()).toBe(false);
    callbacks.hint("E · 向小禾打招呼");
    await flushPromises();
    expect(wrapper.get(".world-hint").classes()).toContain("has-key");
    expect(wrapper.get(".world-hint-key").text()).toBe("E");
    expect(wrapper.get(".world-hint-label").text()).toBe("向小禾打招呼");
    expect(wrapper.get(".world-hint").text()).toBe("E · 向小禾打招呼");

    coarse = true;
    onPointerChange?.();
    await flushPromises();
    expect(wrapper.get(".world-hint-key").text()).toBe("互动");
    expect(wrapper.get(".world-hint-label").text()).toBe("向小禾打招呼");
    expect(wrapper.get(".world-hint").text()).toBe("互动 · 向小禾打招呼");

    callbacks.hint("自定义提示文案");
    await flushPromises();
    expect(wrapper.get(".world-hint").classes()).not.toContain("has-key");
    expect(wrapper.find(".world-hint-key").exists()).toBe(false);
    expect(wrapper.get(".world-hint-label").text()).toBe("自定义提示文案");
    expect(wrapper.get(".world-hint").text()).toBe("自定义提示文案");

    callbacks.hint("");
    await flushPromises();
    expect(wrapper.find(".world-hint").exists()).toBe(false);
  });
  it("snapshots the current sprite for the map synchronously without saving or changing server coordinates", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue(undefined);
    const { callbacks, wrapper, getMapPosition } = await canvas();
    const session = useSession();
    callbacks.mapPosition?.({ ...world().player, tile_x: 23, direction: "right" });
    expect(session.mapPosition?.tile_x).toBe(23);
    expect(session.world?.player.tile_x).toBe(22);
    getMapPosition.mockReturnValue({ ...world().player, tile_x: 24.375, direction: "right" });
    session.open({ kind: "map" });
    expect(session.mapPosition?.tile_x).toBe(24.375);
    expect(session.world?.player.tile_x).toBe(22);
    await wrapper.setProps({ paused: true });
    expect(session.mapPosition?.tile_x).toBe(24.375);
    expect(request).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps the latest live position when an older integer save finishes", async () => {
    const saved = deferred<void>();
    const request = vi.spyOn(api, "request").mockReturnValue(saved.promise);
    const { callbacks } = await canvas();
    callbacks.position({ ...world().player, tile_x: 23 });
    callbacks.mapPosition?.({ ...world().player, tile_x: 24.5, direction: "right" });
    await flushPromises();
    expect(useSession().mapPosition?.tile_x).toBe(24.5);
    saved.resolve();
    await flushPromises();
    useSession().world = { ...world(), player: { ...world().player, tile_x: 23 } };
    expect(useSession().mapPosition?.tile_x).toBe(24.5);
    expect(useSession().world?.player.tile_x).toBe(23);
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(request.mock.calls[0]![1]!.body as string).tile_x).toBe(23);
  });
  it("clears live map positions on account or classroom changes and ignores the old world's callbacks", async () => {
    const { callbacks } = await canvas();
    const session = useSession();
    callbacks.mapPosition?.({ ...world().player, tile_x: 24.5 });
    session.classroomId = 2;
    expect(session.mapPosition).toBeNull();
    session.world = { ...world(), player: { ...world().player, tile_x: 10 } };
    expect(session.mapPosition?.tile_x).toBe(10);
    callbacks.mapPosition?.({ ...world().player, tile_x: 45.5 });
    expect(session.mapPosition?.tile_x).toBe(10);
    session.classroomId = 1;
    session.user = person(2);
    expect(session.mapPosition).toBeNull();
    session.world = { ...world(), player: { ...world().player, tile_x: 12 } };
    callbacks.mapPosition?.({ ...world().player, tile_x: 45.5 });
    expect(session.mapPosition?.tile_x).toBe(12);
  });
  it("saves the source before a transition and applies only the server's destination", async () => {
    const saved = deferred<void>();
    vi.spyOn(api, "request").mockReturnValue(saved.promise);
    const authoritative = { ...world(), player: { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" } };
    const post = vi.spyOn(api, "post").mockResolvedValue({ player: authoritative.player, world: authoritative });
    const { callbacks } = await canvas();
    const transition = callbacks.transition("library_door", { ...world().player, tile_x: 8, tile_y: 22 });
    await flushPromises();
    expect(post).not.toHaveBeenCalled();
    saved.resolve();
    expect(await transition).toEqual(authoritative.player);
    expect(post).toHaveBeenCalledWith("/world/transition", { classroom_id: 1, portal_id: "library_door" });
    expect(useSession().world?.player).toEqual(authoritative.player);
    expect(useSession().mapPosition).toEqual(authoritative.player);
    callbacks.mapPosition?.({ ...world().player, tile_x: 40.5 });
    expect(useSession().mapPosition).toEqual(authoritative.player);
  });
  it("reconciles a committed transition after a lost response without posting it again", async () => {
    vi.spyOn(api, "request").mockResolvedValue(undefined);
    const authoritative = { ...world(), player: { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" } };
    const post = vi.spyOn(api, "post").mockRejectedValue(new Error("connection lost"));
    const get = vi.spyOn(api, "get").mockResolvedValue(authoritative);
    const { callbacks } = await canvas();
    expect(await callbacks.transition("library_door", { ...world().player, tile_x: 8, tile_y: 22 })).toEqual(authoritative.player);
    expect(post).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("/world?classroom_id=1");
    expect(useSession().world?.player.map_key).toBe("library");
  });
  it("leaves the source unchanged after denied entry and drops another account's delayed transition", async () => {
    vi.spyOn(api, "request").mockResolvedValue(undefined);
    const post = vi.spyOn(api, "post").mockRejectedValueOnce(new ApiError(403, "入口尚未开放"));
    const { callbacks } = await canvas();
    expect(await callbacks.transition("library_door", world().player)).toBeNull();
    expect(useSession().world?.player.map_key).toBe("town_hub");
    const pending = deferred<{ player: World["player"]; world: World }>();
    post.mockReturnValueOnce(pending.promise);
    const transition = callbacks.transition("library_door", world().player);
    await flushPromises();
    useSession().user = person(2);
    useSession().user = person(1);
    const authoritative = { ...world(), player: { ...world().player, map_key: "library" } };
    pending.resolve({ player: authoritative.player, world: authoritative });
    expect(await transition).toBeNull();
    expect(useSession().world?.player.map_key).toBe("town_hub");
  });
  it("keeps a single world surface without the removed location directory", async () => {
    const { wrapper } = await canvas();
    expect(wrapper.find(".location-toggle").exists()).toBe(false);
    expect(wrapper.find(".world-location-directory").exists()).toBe(false);
    expect(wrapper.get(".world-canvas").attributes("aria-label")).toBe("青松学镇");
    await wrapper.setProps({ paused: true });
    expect(wrapper.findAll(".world-canvas")).toHaveLength(1);
  });
  it.each([
    "workspace round trip",
    "pause round trip",
    "classroom round trip",
    "account round trip",
    "unmount",
  ])("drops the delayed interaction after %s", async (interrupt) => {
    const saved = deferred<void>();
    vi.spyOn(api, "request").mockReturnValue(saved.promise);
    const { callbacks, wrapper } = await canvas();
    callbacks.position({ ...world().player, tile_x: 23 });
    await flushPromises();
    callbacks.interact("mayor_py", "npc");
    const session = useSession();
    if (interrupt === "workspace round trip") {
      session.open({ kind: "journal" });
      session.open(null);
    } else if (interrupt === "pause round trip") {
      await wrapper.setProps({ paused: true });
      await wrapper.setProps({ paused: false });
    } else if (interrupt === "classroom round trip") {
      session.classroomId = 2;
      session.classroomId = 1;
    } else if (interrupt === "account round trip") {
      session.user = person(2);
      session.user = person(1);
    } else wrapper.unmount();
    saved.resolve();
    await flushPromises();
    expect(wrapper.emitted("interact")).toBeUndefined();
  });

  it("accepts one current interaction after the position save, without replaying repeats", async () => {
    const saved = deferred<void>();
    vi.spyOn(api, "request").mockReturnValue(saved.promise);
    const { callbacks, wrapper } = await canvas();
    callbacks.position({ ...world().player, tile_x: 23 });
    await flushPromises();
    callbacks.interact("mayor_py", "npc");
    callbacks.interact("mayor_py", "npc");
    expect(wrapper.emitted("interact")).toBeUndefined();
    saved.resolve();
    await flushPromises();
    expect(wrapper.emitted("interact")).toEqual([["mayor_py", "npc"]]);
  });
});

function dialogue() {
  const line = {id:"intro", text:"This is a scripted conversation."};
  const wrapper = mount(DialogueLayer, {props:{line},attachTo:document.body,global:{plugins:[pinia]}});
  mounted.push(wrapper);
  return wrapper;
}

describe("fixed NPC dialogue controls", () => {
  it("reveals text first and acknowledges only on the second click", async () => {
    useUiPreferences().reduceMotion = false;
    const wrapper = dialogue();
    await wrapper.get(".dialogue-text").trigger("click");
    expect(wrapper.get(".dialogue-text").text()).toBe("This is a scripted conversation.");
    expect(wrapper.emitted("advance")).toBeUndefined();
    expect(wrapper.find(".dialogue-actions").exists()).toBe(false);
    expect(wrapper.get(".dialogue-footer button").text()).toContain("结束交谈");
    await wrapper.get(".dialogue-text").trigger("click");
    expect(wrapper.emitted("advance")).toHaveLength(1);
  });
  it("requires a visible choice and supports keyboard focus", async () => {
    const wrapper = dialogue();
    await wrapper.setProps({ line: { id: "choice", text: "Ready?", choices: [{ id: "yes", label: "开始" }] } });
    await wrapper.get(".dialogue-box").trigger("click");
    expect(wrapper.emitted("advance")).toBeUndefined();
    await wrapper.trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(wrapper.get(".dialogue-response").element);
    await wrapper.get(".dialogue-response").trigger("click");
    expect(wrapper.emitted("advance")).toEqual([["yes"]]);
  });
  it("numbers leave last, includes it in arrow navigation and closes without taking a choice", async () => {
    const wrapper = dialogue();
    await wrapper.setProps({ line: {
      id: "offer", text: "欢迎！",
      choices: [{ id: "open", label: "查看章节练习" }, { id: "chat", label: "闲聊" }],
    } });
    const buttons = wrapper.findAll(".dialogue-response");
    expect(buttons.map((button) => button.get(".response-number").text())).toEqual(["1.", "2.", "3."]);
    expect(buttons[2]!.get("span:nth-child(2)").text()).toBe("离开");
    expect(wrapper.find(".dialogue-footer button").exists()).toBe(false);
    await nextTick();
    await wrapper.trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]!.element);
    await wrapper.trigger("keydown", { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[2]!.element);
    await wrapper.trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[0]!.element);
    await buttons[2]!.trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
    expect(wrapper.emitted("advance")).toBeUndefined();
  });
});

describe("session load generation", () => {
  it.each(["profile", "classrooms", "world"])(
    "does not overwrite a newer load with a stale %s response",
    async (phase) => {
      const pending = deferred<unknown>();
      let newer = false;
      vi.spyOn(api, "get").mockImplementation(async (path) => {
        const owner = newer ? 2 : 1;
        if (path === "/auth/me")
          return (
            !newer && phase === "profile"
              ? await pending.promise
              : person(owner)
          ) as never;
        if (path === "/classrooms")
          return (
            !newer && phase === "classrooms"
              ? await pending.promise
              : [classroom(owner)]
          ) as never;
        if (path.startsWith("/world?"))
          return (
            !newer && phase === "world"
              ? await pending.promise
              : world(`owner-${owner}`)
          ) as never;
        throw new Error(`Unexpected fixture path ${path}`);
      });
      const session = useSession();
      const obsolete = session.load();
      await flushPromises();
      newer = true;
      await session.load();
      pending.resolve(
        phase === "profile"
          ? person(1)
          : phase === "classrooms"
            ? [classroom(1)]
            : world("owner-1"),
      );
      await obsolete;
      expect(session.user).toEqual(person(2));
      expect(session.classes).toEqual([classroom(2)]);
      expect(session.classroomId).toBe(2);
      expect(session.world?.flags).toEqual(["owner-2"]);
    },
  );

  it("cannot repopulate the account after logout even without another load", async () => {
    const pending = deferred<User>();
    const get = vi.spyOn(api, "get").mockReturnValue(pending.promise);
    const session = useSession();
    const obsolete = session.load();
    session.reset();
    pending.resolve(person(1));
    await obsolete;
    expect(get).toHaveBeenCalledTimes(1);
    expect(session.user).toBeNull();
    expect(session.classes).toEqual([]);
    expect(session.world).toBeNull();
  });

  it("does not partially replace the user when the classroom request fails", async () => {
    vi.spyOn(api, "get")
      .mockResolvedValueOnce(person(2))
      .mockRejectedValueOnce(new Error("classroom load failed"));
    const session = useSession();
    session.classes = [classroom(1)];
    await expect(session.load()).rejects.toThrow("classroom load failed");
    expect(session.user).toEqual(person(1));
    expect(session.classes).toEqual([classroom(1)]);
  });
});

describe("world place titles", () => {
  it("shows the configured map label after a map change without rebuilding the canvas", async () => {
    const { wrapper } = await canvas();
    expect(wrapper.find(".world-location").exists()).toBe(false);
    useSession().world = {
      ...world(),
      player: { map_key: "library", tile_x: 9, tile_y: 11, direction: "up" },
    };
    await flushPromises();
    await nextTick();
    expect(wrapper.find(".world-location").text()).toBe("小镇图书馆");
    expect(createWorld).toHaveBeenCalledTimes(1);
  });

  it("renders crisp DOM landmark labels, guides on click, and hides them when paused", async () => {
    const { callbacks, wrapper, handle } = await canvas();
    callbacks.progress(1);
    callbacks.labels?.([
      {
        id: "b-library",
        text: "小镇图书馆",
        kind: "building-core",
        screenX: 180,
        screenY: 120,
        targetKey: "library",
        accent: "#3d6b9a",
      },
    ]);
    await nextTick();
    const label = wrapper.get(".world-label--building-core");
    expect(label.text()).toBe("小镇图书馆");
    await label.trigger("click");
    expect(handle.guide).toHaveBeenCalledWith("library");
    await wrapper.setProps({ paused: true });
    await nextTick();
    expect(wrapper.find(".world-labels").exists()).toBe(false);
  });

  it("syncs town time and weather overrides live without recreating Phaser", async () => {
    const { handle } = await canvas();
    const preferences = useUiPreferences();
    expect(handle.setEnvironmentOverrides).toHaveBeenCalledWith({
      timeOverride: "auto",
      weatherOverride: "auto",
    });
    preferences.townTimeOverride = "night";
    preferences.townWeatherOverride = "rain";
    await nextTick();
    expect(handle.setEnvironmentOverrides).toHaveBeenLastCalledWith({
      timeOverride: "night",
      weatherOverride: "rain",
    });
    expect(createWorld).toHaveBeenCalledTimes(1);
  });

  it("strictly gates F2 debug overlay and badge by dev_tools_enabled and resets on logout", async () => {
    const { callbacks, wrapper, handle } = await canvas();
    const session = useSession();

    // Plain student pressing F2 cannot enable debug overlay.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
    await nextTick();
    expect(mapDebug.enabled).toBe(false);
    expect(wrapper.find(".world-debug-badge").exists()).toBe(false);

    // Authorized student can toggle with F2 and see live telemetry badge.
    session.user = { ...person(1), dev_tools_enabled: true };
    await nextTick();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
    await nextTick();
    expect(mapDebug.enabled).toBe(true);
    expect(handle.setDebugConfig).toHaveBeenLastCalledWith({
      enabled: true,
      colliders: true,
      routes: true,
      anchors: true,
    });
    callbacks.debugState?.({
      mapKey: "town_hub",
      tileX: 28,
      tileY: 38,
      px: 456,
      py: 616,
      zoom: "2.50",
      district: "小镇南大门",
      phaseLabel: "晴昼",
      raining: false,
    });
    await nextTick();
    expect(wrapper.get(".world-debug-badge").text()).toContain("小镇南大门");
    expect(wrapper.get(".world-debug-badge").text()).toContain("格 (28, 38)");

    // Revoking dev_tools_enabled or resetting session immediately turns off and clears debug state.
    session.reset();
    await nextTick();
    expect(mapDebug.enabled).toBe(false);
    expect(mapDebug.telemetry).toBeNull();
    expect(wrapper.find(".world-debug-badge").exists()).toBe(false);
  });

  it("uses inline source fast-path for market transitions when idle, preserves saves on rejection, and chains guide after relocation", async () => {
    const requestSpy = vi.spyOn(api, "request").mockResolvedValue(undefined);
    const cottage = {
      ...world(),
      player: { map_key: "market_cottage", tile_x: 9, tile_y: 12, direction: "up" },
    };
    const postSpy = vi
      .spyOn(api, "post")
      .mockResolvedValueOnce({ player: cottage.player, world: cottage });

    const session = useSession();
    session.world = {
      ...world(),
      player: { map_key: "market_hub", tile_x: 38, tile_y: 17, direction: "up" },
    };
    const { callbacks, wrapper, handle } = await canvas();

    // Idle save pump: inline source skips PUT /world/position and sends source_* inside POST /world/transition
    const result = await callbacks.transition("market_cottage_door", {
      map_key: "market_hub",
      tile_x: 38,
      tile_y: 17,
      direction: "up",
    });
    expect(result).toEqual(cottage.player);
    expect(requestSpy).not.toHaveBeenCalled();
    expect(postSpy).toHaveBeenCalledWith("/world/transition", {
      classroom_id: 1,
      portal_id: "market_cottage_door",
      source_map_key: "market_hub",
      source_tile_x: 38,
      source_tile_y: 17,
      source_direction: "up",
    });

    // When a save is already in flight, transition waits for the save pump instead of skipping PUT
    const pendingSave = deferred<void>();
    requestSpy.mockReturnValueOnce(pendingSave.promise);
    postSpy.mockRejectedValueOnce(new ApiError(422, "门未对准"));
    callbacks.position({ map_key: "market_cottage", tile_x: 9, tile_y: 11, direction: "down" });
    await flushPromises();
    const pendingDoor = callbacks.transition("market_cottage_exit", {
      map_key: "market_cottage",
      tile_x: 9,
      tile_y: 12,
      direction: "down",
    });
    await flushPromises();
    expect(postSpy).toHaveBeenCalledTimes(1);
    pendingSave.resolve();
    expect(await pendingDoor).toBeNull();
    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(postSpy).toHaveBeenLastCalledWith("/world/transition", {
      classroom_id: 1,
      portal_id: "market_cottage_exit",
    });

    // Chaining guide() immediately after external relocation waits for relocateWorld() to finish first
    const relocDone = deferred<void>();
    vi.mocked(handle.relocateWorld!).mockReturnValueOnce(relocDone.promise);
    session.world = {
      ...world(),
      player: { map_key: "market_hub", tile_x: 24, tile_y: 32, direction: "up" },
    };
    await nextTick();
    (wrapper.vm as unknown as { guide(target: string): void }).guide("market_pet_yard");
    expect(handle.guide).not.toHaveBeenCalled();
    relocDone.resolve();
    await flushPromises();
    expect(handle.guide).toHaveBeenCalledWith("market_pet_yard");
  });
});
