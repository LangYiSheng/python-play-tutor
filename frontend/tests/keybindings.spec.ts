import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import {
  createDefaultKeybindingConfig,
  findActionForCode,
  FORBIDDEN_KEY_CODES,
  formatKeyCode,
  formatKeyText,
  getActionPrimaryLabel,
  matchesAction,
  rebindAction,
  resetActionBinding,
  resetAllBindings,
  resolveKeybindings,
  tryResetActionBinding,
} from "../../shared/input/actions";
import { api, ApiError } from "../src/shared/api";
import {
  getActiveKeybindings,
  useStudentPreferences,
} from "../src/shared/studentPreferences";
import {
  bindWorldKeyboard,
  isMoveUpPressed,
  isPaceModified,
} from "../src/game/world/keyboard";
import type { WorldState } from "../src/game/world/types";
import ControlsSettingsTab from "../src/features/settings/ControlsSettingsTab.vue";
import DialogueLayer from "../src/features/DialogueLayer.vue";

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

describe("shared/input/actions keybindings pure logic", () => {
  it("resolves default keybindings accurately", () => {
    const resolved = resolveKeybindings(createDefaultKeybindingConfig());
    expect(resolved["move.up"]).toEqual({ primary: "KeyW", secondary: "ArrowUp" });
    expect(resolved["move.down"]).toEqual({ primary: "KeyS", secondary: "ArrowDown" });
    expect(resolved["move.left"]).toEqual({ primary: "KeyA", secondary: "ArrowLeft" });
    expect(resolved["move.right"]).toEqual({ primary: "KeyD", secondary: "ArrowRight" });
    expect(resolved["move.pace"]).toEqual({
      primary: "ShiftLeft",
      secondary: "ShiftRight",
    });
    expect(resolved.interact).toEqual({ primary: "KeyE", secondary: null });
    expect(resolved.journal).toEqual({ primary: "KeyJ", secondary: null });
    expect(resolved.map).toEqual({ primary: null, secondary: null });
    expect(resolved.materials).toEqual({ primary: null, secondary: null });
    expect(resolved.class).toEqual({ primary: null, secondary: null });
  });

  it("formats key codes and replaces {key:*} placeholders dynamically", () => {
    expect(formatKeyCode("KeyE")).toBe("E");
    expect(formatKeyCode("ArrowUp")).toBe("↑");
    expect(formatKeyCode("ShiftLeft")).toBe("Shift");
    expect(formatKeyCode("ShiftRight")).toBe("Shift");
    expect(formatKeyCode("Digit1")).toBe("1");
    expect(formatKeyCode("Backquote")).toBe("`");
    expect(formatKeyCode(null)).toBe("未设置");

    const base = createDefaultKeybindingConfig();
    expect(
      formatKeyText(
        "按 {key:interact} 互动，按 {key:journal} 看日志，地图 {key:map}，返回 {key:system.back}",
        base,
      ),
    ).toBe("按 E 互动，按 J 看日志，地图 （未设置），返回 Esc");

    const rebound = rebindAction(base, "interact", "primary", "KeyF");
    expect(rebound.ok).toBe(true);
    if (!rebound.ok) return;
    const withMap = rebindAction(rebound.config, "map", "primary", "KeyM");
    expect(withMap.ok).toBe(true);
    if (!withMap.ok) return;

    expect(
      formatKeyText("走近按 {key:interact}，按 {key:map} 打开地图", withMap.config),
    ).toBe("走近按 F，按 M 打开地图");
    expect(getActionPrimaryLabel(withMap.config, "interact")).toBe("F");
    expect(getActionPrimaryLabel(withMap.config, "system.back")).toBe("Esc");
  });

  it("rejects forbidden system keys and enforces primary key requirements", () => {
    const base = createDefaultKeybindingConfig();
    for (const code of [
      "Escape",
      "Tab",
      "Enter",
      "Space",
      "F1",
      "F12",
      "MetaLeft",
      "ControlLeft",
      "AltLeft",
      "CapsLock",
      "Backspace",
    ]) {
      expect(FORBIDDEN_KEY_CODES.has(code)).toBe(true);
      const res = rebindAction(base, "interact", "primary", code);
      expect(res).toEqual({ ok: false, reason: "forbidden" });
    }

    // Required primary cannot be cleared.
    expect(rebindAction(base, "interact", "primary", null)).toEqual({
      ok: false,
      reason: "primary_required",
    });

    // Optional primary and secondary slots can be cleared.
    const setMap = rebindAction(base, "map", "primary", "KeyM");
    expect(setMap.ok).toBe(true);
    if (!setMap.ok) return;
    const clearMap = rebindAction(setMap.config, "map", "primary", null);
    expect(clearMap.ok).toBe(true);
    if (clearMap.ok) {
      expect(resolveKeybindings(clearMap.config).map.primary).toBeNull();
    }

    const clearSecondary = rebindAction(base, "move.up", "secondary", null);
    expect(clearSecondary.ok).toBe(true);
    if (clearSecondary.ok) {
      expect(resolveKeybindings(clearSecondary.config)["move.up"]).toEqual({
        primary: "KeyW",
        secondary: null,
      });
    }
  });

  it("auto-swaps conflicting bindings and supports lossless undo and single/all reset", () => {
    const base = createDefaultKeybindingConfig();
    const swapped = rebindAction(base, "interact", "primary", "KeyJ");
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) return;

    expect(swapped.swappedWith).toEqual({
      actionId: "journal",
      label: "任务日志",
      slot: "primary",
    });

    const resolved = resolveKeybindings(swapped.config);
    expect(resolved.interact.primary).toBe("KeyJ");
    expect(resolved.journal.primary).toBe("KeyE");
    expect(matchesAction(resolved, "interact", "KeyJ")).toBe(true);
    expect(findActionForCode(resolved, "KeyE")).toBe("journal");

    // Resetting interact resolves conflict cleanly back to defaults.
    const resetSingle = resetActionBinding(swapped.config, "interact");
    expect(resolveKeybindings(resetSingle).interact.primary).toBe("KeyE");
    expect(resolveKeybindings(resetSingle).journal.primary).toBe("KeyJ");

    // Resetting all preserves pace_mode.
    const toggleConfig = { ...swapped.config, pace_mode: "toggle" as const };
    const resetAll = resetAllBindings(toggleConfig);
    expect(resetAll).toEqual({ schema: 1, bindings: {}, pace_mode: "toggle" });
  });

  it("protects required primary keys during conflict with an empty slot", () => {
    const base = createDefaultKeybindingConfig();
    // Binding map (currently null) to interact's only primary KeyE is rejected instead of losing interact primary.
    const blocked = rebindAction(base, "map", "primary", "KeyE");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe("conflict_primary_required");
      expect(blocked.conflictWith?.actionId).toBe("interact");
    }

    // Binding map (currently null) to move.up's KeyW promotes ArrowUp to move.up primary.
    const promoted = rebindAction(base, "map", "primary", "KeyW");
    expect(promoted.ok).toBe(true);
    if (promoted.ok) {
      const resolved = resolveKeybindings(promoted.config);
      expect(resolved.map.primary).toBe("KeyW");
      expect(resolved["move.up"]).toEqual({
        primary: "ArrowUp",
        secondary: null,
      });
    }
  });

  it("keeps per-row reset atomic when restoring would strip another action's only required primary key", () => {
    const base = createDefaultKeybindingConfig();
    const step1 = rebindAction(base, "move.up", "primary", "KeyE");
    expect(step1.ok).toBe(true);
    if (!step1.ok) return;
    const step2 = rebindAction(step1.config, "journal", "secondary", "KeyE");
    expect(step2.ok).toBe(true);
    if (!step2.ok) return;

    const atomic = tryResetActionBinding(step2.config, "move.up");
    expect(atomic.ok).toBe(false);
    if (!atomic.ok) {
      expect(atomic.reason).toBe("conflict_primary_required");
      expect(atomic.conflictWith?.actionId).toBe("interact");
    }
    // Original binding stays completely intact (never half-restored to {KeyW, null}).
    expect(resetActionBinding(step2.config, "move.up")).toEqual(step2.config);
  });

  it("deterministically preserves required primary keys even on corrupted sparse overrides", () => {
    const resolved = resolveKeybindings({
      schema: 1,
      bindings: { map: { primary: "KeyJ", secondary: null } },
      pace_mode: "hold",
    });
    expect(resolved.journal.primary).toBe("KeyJ");
    expect(resolved.map.primary).toBeNull();
  });
});

describe("useStudentPreferences store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    localStorage.clear();
  });

  afterEach(() => {
    useStudentPreferences().resetForLogout();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("isolates cache by userId, debounces keybinding PATCH, and retries once on 409 conflict", async () => {
    localStorage.setItem(
      "pythontopia-student-prefs:42",
      JSON.stringify({
        revision: 2,
        keybindings: {
          schema: 1,
          bindings: { interact: { primary: "KeyF", secondary: null } },
          pace_mode: "hold",
        },
        tutorial_versions: { world: 1 },
        tutorials_muted: false,
        last_seen_release_seq: 3,
      }),
    );

    const getSpy = vi.spyOn(api, "get").mockResolvedValueOnce({
      revision: 3,
      keybindings: {
        schema: 1,
        bindings: { interact: { primary: "KeyG", secondary: null } },
        pace_mode: "hold",
      },
      tutorial_versions: { world: 2 },
      tutorials_muted: false,
      last_seen_release_seq: 4,
    });

    const store = useStudentPreferences();
    const loadPromise = store.load(42);
    // Cache is available immediately before GET resolves.
    expect(store.resolvedKeybindings.interact.primary).toBe("KeyF");
    expect(getActiveKeybindings().bindings.interact.primary).toBe("KeyF");

    await loadPromise;
    expect(getSpy).toHaveBeenCalledWith("/student/preferences");
    expect(store.loaded).toBe(true);
    expect(store.revision).toBe(3);
    expect(store.resolvedKeybindings.interact.primary).toBe("KeyG");
    expect(getActiveKeybindings().bindings.interact.primary).toBe("KeyG");

    // Simulate 409 conflict on PATCH followed by GET current + single retry.
    const requestSpy = vi
      .spyOn(api, "request")
      .mockRejectedValueOnce(new ApiError(409, "preferences_revision_conflict"))
      .mockResolvedValueOnce({
        revision: 6,
        keybindings: {
          schema: 1,
          bindings: { interact: { primary: "KeyH", secondary: null } },
          pace_mode: "toggle",
        },
        tutorial_versions: { world: 2, practice: 1 },
        tutorials_muted: true,
        last_seen_release_seq: 5,
      });

    getSpy.mockResolvedValueOnce({
      revision: 5,
      keybindings: {
        schema: 1,
        bindings: { interact: { primary: "KeyG", secondary: null } },
        pace_mode: "hold",
      },
      tutorial_versions: { world: 2, practice: 1 },
      tutorials_muted: true,
      last_seen_release_seq: 5,
    });

    store.updateKeybindings({
      schema: 1,
      bindings: { interact: { primary: "KeyH", secondary: null } },
      pace_mode: "toggle",
    });

    // Not sent yet due to 350ms debounce.
    expect(requestSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(360);
    await flushPromises();

    expect(requestSpy).toHaveBeenCalledTimes(2);
    expect(store.revision).toBe(6);
    expect(store.paceMode).toBe("toggle");
    expect(store.tutorialsMuted).toBe(true);
    expect(store.tutorialVersions).toEqual({ world: 2, practice: 1 });

    // Logout wipes in-memory state and global active snapshot cleanly.
    store.resetForLogout();
    expect(store.userId).toBeNull();
    expect(store.loaded).toBe(false);
    expect(getActiveKeybindings().bindings.interact.primary).toBe("KeyE");
    expect(getActiveKeybindings().paceMode).toBe("hold");
  });

  it("keeps queued pace_mode edit intact when an earlier release-seen PATCH resolves first, and preserves unsent edits across logout", async () => {
    let resolveReleasePatch!: (val: unknown) => void;
    const reqSpy = vi
      .spyOn(api, "request")
      .mockImplementationOnce(() => new Promise((r) => { resolveReleasePatch = r; }))
      .mockResolvedValueOnce({
        revision: 2,
        keybindings: { schema: 1, bindings: {}, pace_mode: "toggle" },
        tutorial_versions: {},
        tutorials_muted: false,
        last_seen_release_seq: 1,
      });
    vi.spyOn(api, "get").mockResolvedValueOnce({
      revision: 0,
      keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 0,
    });

    const store = useStudentPreferences();
    await store.load(77);

    // 1. Fire immediate release-seen PATCH, then change pace_mode to toggle while in flight.
    const releasePromise = store.markReleaseSeen(1);
    store.setPaceMode("toggle");
    expect(store.paceMode).toBe("toggle");

    // 2. First PATCH returns server snapshot with old pace_mode="hold"; pending toggle must NOT be clobbered!
    resolveReleasePatch({
      revision: 1,
      keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 1,
    });
    await releasePromise;
    await flushPromises();
    expect(store.paceMode).toBe("toggle");

    // 3. Debounce fires and sends pace_mode="toggle" (not "hold").
    vi.advanceTimersByTime(360);
    await flushPromises();
    expect(reqSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(reqSpy.mock.calls[1]![1]?.body));
    expect(secondBody.keybindings.pace_mode).toBe("toggle");
    expect(secondBody.expected_revision).toBe(1);

    // 4. Queue a keybind change and immediately log out before debounce fires -> preserved strictly for user 77.
    store.updateKeybindings({
      schema: 1,
      bindings: { interact: { primary: "KeyF", secondary: null } },
      pace_mode: "toggle",
    });
    store.resetForLogout();
    expect(store.resolvedKeybindings.interact.primary).toBe("KeyE");

    // User 88 logging in must NOT see user 77's pending keybind.
    vi.spyOn(api, "get").mockResolvedValueOnce({
      revision: 0,
      keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 0,
    });
    await store.load(88);
    expect(store.resolvedKeybindings.interact.primary).toBe("KeyE");
    store.resetForLogout();

    // User 77 logs back in -> pending keybind overlays GET and flushes cleanly!
    vi.spyOn(api, "get").mockResolvedValueOnce({
      revision: 2,
      keybindings: { schema: 1, bindings: {}, pace_mode: "toggle" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 1,
    });
    reqSpy.mockResolvedValueOnce({
      revision: 3,
      keybindings: { schema: 1, bindings: { interact: { primary: "KeyF", secondary: null } }, pace_mode: "toggle" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 1,
    });
    await store.load(77);
    await flushPromises();
    expect(store.resolvedKeybindings.interact.primary).toBe("KeyF");
    expect(reqSpy).toHaveBeenCalledTimes(3);
  });

  it("uses structured 409 payload.current directly without an extra GET", async () => {
    const getSpy = vi.spyOn(api, "get").mockResolvedValueOnce({
      revision: 1,
      keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
      tutorial_versions: {},
      tutorials_muted: false,
      last_seen_release_seq: 0,
    });
    const reqSpy = vi
      .spyOn(api, "request")
      .mockRejectedValueOnce(
        new ApiError(409, "preferences_revision_conflict", {
          detail: "preferences_revision_conflict",
          current: {
            revision: 4,
            keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
            tutorial_versions: { world_welcome: 1 },
            tutorials_muted: false,
            last_seen_release_seq: 0,
          },
        }),
      )
      .mockResolvedValueOnce({
        revision: 5,
        keybindings: { schema: 1, bindings: {}, pace_mode: "hold" },
        tutorial_versions: { world_welcome: 1 },
        tutorials_muted: true,
        last_seen_release_seq: 0,
      });

    const store = useStudentPreferences();
    await store.load(55);
    await store.setTutorialsMuted(true);
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(reqSpy).toHaveBeenCalledTimes(2);
    expect(store.revision).toBe(5);
    expect(store.tutorialsMuted).toBe(true);
  });
});

describe("world keyboard, dialogue layer, and controls settings UI", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
  });

  afterEach(() => {
    useStudentPreferences().resetForLogout();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("consumes rebound event.code keys, ignores IME composition, and supports toggle pace mode", () => {
    const prefs = useStudentPreferences();
    prefs.updateKeybindings({
      schema: 1,
      bindings: {
        "move.up": { primary: "KeyI", secondary: null },
        interact: { primary: "KeyF", secondary: null },
        "move.pace": { primary: "KeyC", secondary: null },
      },
      pace_mode: "toggle",
    });

    const root = document.createElement("div");
    const state = {
      paused: false,
      pressed: new Set<string>(),
    } as unknown as WorldState;
    const interact = vi.fn();
    const unbind = bindWorldKeyboard(root, state, interact);

    try {
      // IME composing must be ignored.
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyF",
          key: "Process",
          isComposing: true,
        }),
      );
      expect(interact).not.toHaveBeenCalled();

      // Rebound interact triggers.
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyF", key: "f" }));
      expect(interact).toHaveBeenCalledTimes(1);

      // Rebound move.up triggers; old KeyW does not.
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW", key: "w" }));
      expect(isMoveUpPressed(state)).toBe(false);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyI", key: "i" }));
      expect(isMoveUpPressed(state)).toBe(true);

      // Toggle pace mode persists after keyup.
      expect(isPaceModified(state)).toBe(false);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyC", key: "c" }));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyC", key: "c" }));
      expect(isPaceModified(state)).toBe(true);

      // Blur safely clears pressed keys.
      window.dispatchEvent(new Event("blur"));
      expect(state.pressed.size).toBe(0);
    } finally {
      unbind();
    }
  });

  it("replaces {key:interact} in DialogueLayer and advances on custom interact key", async () => {
    const prefs = useStudentPreferences();
    prefs.updateKeybindings({
      schema: 1,
      bindings: { interact: { primary: "KeyF", secondary: null } },
      pace_mode: "hold",
    });

    const wrapper = mount(DialogueLayer, {
      props: { line: { id: "d1", text: "走近门口按 {key:interact} 串门。" } },
      attachTo: document.body,
    });

    // First press reveals full text, second press advances.
    await wrapper.trigger("keydown", { code: "KeyF", key: "f" });
    expect(wrapper.get(".dialogue-text").text()).toBe("走近门口按 F 串门。");
    expect(wrapper.emitted("advance")).toBeUndefined();

    await wrapper.trigger("keydown", { code: "KeyF", key: "f" });
    expect(wrapper.emitted("advance")).toHaveLength(1);
    wrapper.unmount();
  });

  it("supports recording, Esc cancel, forbidden shake, conflict swap undo, and inline reset in ControlsSettingsTab", async () => {
    const wrapper = mount(ControlsSettingsTab, { attachTo: document.body });

    const interactPrimaryBtn = wrapper.get(
      '[data-action="interact"] button[data-slot="primary"]',
    );
    await interactPrimaryBtn.trigger("click");
    expect(wrapper.get(".keybind-table").attributes("data-escape-layer")).toBe(
      "true",
    );

    // Forbidden key shows inline notice and stays in recording mode.
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1" }));
    await nextTick();
    expect(wrapper.get('[data-action="interact"] .keybind-row-error').text()).toBe(
      "该键为系统保留",
    );
    expect(wrapper.get(".keybind-table").attributes("data-escape-layer")).toBe(
      "true",
    );

    // Pressing Esc cancels recording without closing settings panel.
    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Escape", key: "Escape" }),
    );
    await nextTick();
    expect(
      wrapper.get(".keybind-table").attributes("data-escape-layer"),
    ).toBeUndefined();

    // Swap interact primary with journal primary (KeyJ) and test Undo.
    await interactPrimaryBtn.trigger("click");
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j" }));
    await nextTick();
    expect(wrapper.get(".keybind-undo-bar").text()).toContain("已与『任务日志』互换按键");
    expect(useStudentPreferences().resolvedKeybindings.interact.primary).toBe(
      "KeyJ",
    );
    expect(useStudentPreferences().resolvedKeybindings.journal.primary).toBe(
      "KeyE",
    );

    await wrapper.get(".keybind-undo-btn").trigger("click");
    await nextTick();
    expect(useStudentPreferences().resolvedKeybindings.interact.primary).toBe(
      "KeyE",
    );
    expect(useStudentPreferences().resolvedKeybindings.journal.primary).toBe(
      "KeyJ",
    );

    // Backspace clears secondary slot on move.up.
    await wrapper
      .get('[data-action="move.up"] button[data-slot="secondary"]')
      .trigger("click");
    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Backspace", key: "Backspace" }),
    );
    await nextTick();
    expect(useStudentPreferences().resolvedKeybindings["move.up"].secondary).toBeNull();

    // Inline reset all confirmation bar (no window.confirm).
    await wrapper.get(".keybind-reset-all").trigger("click");
    expect(wrapper.find(".keybind-confirm-bar").exists()).toBe(true);
    await wrapper.get(".keybind-confirm-yes").trigger("click");
    await nextTick();
    expect(useStudentPreferences().resolvedKeybindings["move.up"].secondary).toBe(
      "ArrowUp",
    );

    wrapper.unmount();
  });
});

describe("shared/world static regression scan", () => {
  it("contains no hardcoded 按 E or 按 J prompts in shared/world/*.ts", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const sharedWorldDir = path.resolve(here, "../../shared/world");
    const files = collectTsFiles(sharedWorldDir);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = stripComments(fs.readFileSync(file, "utf8"));
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/按\s*[EJ](?![A-Za-z0-9_])/.test(line)) {
          violations.push(
            `${path.relative(sharedWorldDir, file)}:${idx + 1}: ${line.trim()}`,
          );
        }
      });
    }

    expect(violations).toEqual([]);
  });

  it("rebinds real first-chapter noticeboard and south welcome sign texts in town_hub_meta.json", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const metaPath = path.resolve(here, "../public/assets/maps/town_hub_meta.json");
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
      interactables?: Array<{ id: string; message?: string; messages?: string[] }>;
    };
    const noticeboard = meta.interactables?.find((it) => it.id === "plaza_noticeboard");
    const welcome = meta.interactables?.find((it) => it.id === "south_welcome_sign");
    expect(noticeboard).toBeTruthy();
    expect(welcome).toBeTruthy();

    const custom = resolveKeybindings({
      schema: 1,
      bindings: {
        interact: { primary: "KeyF", secondary: null },
        journal: { primary: "KeyL", secondary: null },
      },
      pace_mode: "hold",
    });

    const cheatSheet = noticeboard?.messages?.find((m) => m.includes("快捷键小抄")) ?? "";
    expect(cheatSheet).toContain("{key:interact}");
    expect(cheatSheet).toContain("{key:journal}");
    const formattedCheat = formatKeyText(cheatSheet, custom);
    expect(formattedCheat).toContain("按 F");
    expect(formattedCheat).toContain("按 L");
    expect(formattedCheat).not.toMatch(/按\s*[EJ](?![A-Za-z0-9_])/);

    const formattedWelcome = formatKeyText(welcome?.message ?? "", custom);
    expect(formattedWelcome).toContain("按 F");
    expect(formattedWelcome).not.toMatch(/按\s*E(?![A-Za-z0-9_])/);
  });
});
