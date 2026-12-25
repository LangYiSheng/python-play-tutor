import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { nextTick } from "vue";
import SettingsPanel from "../src/features/SettingsPanel.vue";
import { APP_VERSION, LATEST_RELEASE_SEQ } from "../src/shared/releases";
import { useSession } from "../src/shared/session";
import { useStudentPreferences } from "../src/shared/studentPreferences";
import { useUiPreferences } from "../src/shared/uiPreferences";
import { api } from "../src/shared/api";
import type { UserRole } from "../src/shared/types";

const mounted: VueWrapper[] = [];
const disconnect: (() => void)[] = [];

beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  for (const stop of disconnect.splice(0)) stop();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function panel(role: UserRole = "student", options: { townPreview?: boolean } = {}) {
  const session = useSession();
  session.user = {
    id: 7,
    name: "小林",
    student_id: "97972435969354",
    role,
    ...(options.townPreview ? { town_preview: true } : {}),
  };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", component: { template: "<div>登录</div>" } },
      { path: "/world", component: { template: "<div>小镇</div>" } },
      { path: "/teacher", component: { template: "<div>工作台</div>" } },
    ],
  });
  await router.push("/world");
  await router.isReady();
  const wrapper = mount(SettingsPanel, { attachTo: document.body, global: { plugins: [router] } });
  mounted.push(wrapper);
  return { session, wrapper, router, preferences: useUiPreferences() };
}

describe("categorized settings", () => {
  it("opens account first with organized 6-tab sidebar, dedicated updates tab, and clean about tab", async () => {
    const { wrapper } = await panel();
    const studentPrefs = useStudentPreferences();
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.get(".settings-tab-label").text())).toEqual([
      "账户",
      "画面与氛围",
      "学习与声音",
      "操作方式",
      "版本与更新",
      "关于",
    ]);
    const updatesPill = tabs[4]!.find(".settings-tab-new-pill");
    expect(updatesPill.exists()).toBe(true);
    expect(updatesPill.text()).toBe("新");
    expect(tabs[5]!.find(".settings-tab-new-pill").exists()).toBe(false);
    expect(tabs[0]!.attributes("aria-selected")).toBe("true");
    expect(wrapper.find('[role="tabpanel"]').text()).toContain("97972435969354");
    expect(wrapper.text()).toContain("学生");
    expect(wrapper.findAll("h2")).toHaveLength(0);
    expect(wrapper.text()).not.toContain("欢迎回来");
    expect(wrapper.text()).not.toContain("班级与课程");
    expect(wrapper.text()).not.toContain("已开放材料");
    expect(wrapper.find('a[href="/credits"]').exists()).toBe(false);
    expect(wrapper.find('a[href="/teacher/"]').exists()).toBe(false);
    expect(wrapper.findAll(".password-form input")).toHaveLength(3);

    // 1. Dedicated 版本与更新 tab marks releases seen and shows timeline
    await tabs[4]!.trigger("click");
    await nextTick();
    const updatesText = wrapper.find('[role="tabpanel"]').text();
    expect(updatesText).toContain(`v${APP_VERSION}`);
    expect(updatesText).toContain("欢迎来到青松学镇");
    expect(studentPrefs.lastSeenReleaseSeq).toBe(LATEST_RELEASE_SEQ);
    expect(tabs[4]!.find(".settings-tab-new-pill").exists()).toBe(false);
    expect(wrapper.find(".release-entry.is-unread .release-unread-badge").exists()).toBe(true);

    // 2. 关于 tab focuses on brand, credits, and open-source components without duplicate changelog
    await tabs[5]!.trigger("click");
    await nextTick();
    const aboutText = wrapper.find('[role="tabpanel"]').text();
    expect(aboutText).toContain("青松学镇");
    expect(aboutText).toContain("Super Retro World");
    expect(aboutText).toContain("开源组件");
    expect(wrapper.find('a[href$="assets/pixel/LICENSE.md"]').exists()).toBe(true);
    expect(wrapper.find(".release-timeline").exists()).toBe(false);
    expect(aboutText).not.toContain("版本与更新记录");
    expect(wrapper.find('a[href="/credits"]').exists()).toBe(false);
  });

  it("opens directly to the requested updates tab from session workspace", async () => {
    const session = useSession();
    session.open({ kind: "settings", tab: "updates" });
    const { wrapper } = await panel();
    await nextTick();
    expect(wrapper.get("#settings-tab-updates").attributes("aria-selected")).toBe("true");
    expect(wrapper.find('[role="tabpanel"]').text()).toContain(`v${APP_VERSION}`);
    expect(wrapper.find(".release-timeline").exists()).toBe(true);
    expect(useStudentPreferences().lastSeenReleaseSeq).toBe(LATEST_RELEASE_SEQ);
  });

  it("hides password form for town_preview accounts and supports password change for regular users", async () => {
    const preview = await panel("student", { townPreview: true });
    expect(preview.wrapper.text()).toContain("体验学生");
    expect(preview.wrapper.find(".password-form").exists()).toBe(false);
    expect(preview.wrapper.text()).toContain("不支持修改登录密码");

    const { wrapper, session } = await panel("student");
    const post = vi.spyOn(api, "post").mockResolvedValue({
      access_token: "fresh-token",
      user: { ...session.user!, must_change_password: false },
    });
    const inputs = wrapper.findAll(".password-form input");
    await inputs[0]!.setValue("old-secret-1");
    await inputs[1]!.setValue("new-secret-2");
    await inputs[2]!.setValue("new-secret-2");
    await wrapper.get(".password-form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("/auth/password", {
      current_password: "old-secret-1",
      new_password: "new-secret-2",
    });
    expect(wrapper.get(".password-success").text()).toContain("密码已修改");
  });

  it("keeps appearance, learning/audio, and controls live without network or workspace side effects", async () => {
    const get = vi.spyOn(api, "get");
    const post = vi.spyOn(api, "post");
    const { wrapper, preferences, session } = await panel();
    const open = vi.spyOn(session, "open");
    const navigate = vi.spyOn(session, "navigate");
    disconnect.push(preferences.connect());

    // 1. 画面与氛围：小镇时辰、小镇天气、文字大小、减少界面动效
    await wrapper.get("#settings-tab-interface").trigger("click");
    await wrapper.get('#settings-town-time [data-value="night"]').trigger("click");
    await wrapper.get('#settings-town-weather [data-value="rain"]').trigger("click");
    await wrapper.get('#settings-text-scale [data-value="2"]').trigger("click");
    await wrapper.get("#settings-reduce-motion").setValue(true);
    await nextTick();

    expect(preferences.townTimeOverride).toBe("night");
    expect(preferences.townWeatherOverride).toBe("rain");
    expect(preferences.textScale).toBe(2);
    expect(preferences.reduceMotion).toBe(true);
    expect(
      wrapper.get('#settings-town-time [data-value="night"]').attributes("aria-checked"),
    ).toBe("true");
    expect(
      wrapper.get('#settings-town-weather [data-value="rain"]').attributes("aria-checked"),
    ).toBe("true");
    expect(wrapper.get('#settings-text-scale [data-value="2"]').attributes("aria-checked")).toBe(
      "true",
    );

    // Keyboard navigation inside visual radiogroup
    await wrapper
      .get('#settings-town-time [data-value="night"]')
      .trigger("keydown", { key: "Home" });
    await nextTick();
    expect(preferences.townTimeOverride).toBe("auto");
    await wrapper
      .get('#settings-town-time [data-value="auto"]')
      .trigger("keydown", { key: "ArrowRight" });
    await nextTick();
    expect(preferences.townTimeOverride).toBe("dawn");
    await wrapper.get('#settings-town-time [data-value="night"]').trigger("click");

    // 2. 学习与声音：练习自动翻题、讲解字幕大小、环境音乐开关与音量
    await wrapper.get("#settings-tab-learning").trigger("click");
    const transcript = wrapper.get<HTMLInputElement>("#settings-auto-transcript");
    const [expanded, collapsed] = wrapper.findAll('.transcript-card[role="radio"]');
    expect(transcript.element.checked).toBe(true);
    expect(expanded!.attributes("aria-checked")).toBe("true");
    expect(expanded!.get("mark").text()).toContain("打一个结");
    expect(collapsed!.findAll(".preview-page")).toHaveLength(2);
    await transcript.setValue(false);
    expect(collapsed!.attributes("aria-checked")).toBe("true");
    await expanded!.trigger("click");
    expect(transcript.element.checked).toBe(true);
    await expanded!.trigger("keydown", { key: "ArrowRight" });
    await nextTick();
    expect(document.activeElement).toBe(collapsed!.element);
    expect(preferences.autoExpandTranscript).toBe(false);
    expect(transcript.element.checked).toBe(false);
    const autoAdvance = wrapper.get<HTMLInputElement>("#settings-auto-advance");
    expect(autoAdvance.element.checked).toBe(true);
    await autoAdvance.setValue(false);
    await wrapper.get('#settings-subtitle-size [data-value="1.5"]').trigger("click");
    await nextTick();

    expect(preferences.autoAdvancePractice).toBe(false);
    expect(preferences.subtitleSize).toBe(1.5);
    expect(wrapper.get(".subtitle-preview").attributes("style")).toContain("1.5rem");

    const volume = wrapper.get<HTMLInputElement>("#settings-music-volume");
    expect(volume.element.disabled).toBe(true);
    expect(wrapper.get(".audio-visualizer-panel").classes()).toContain("is-muted");
    await wrapper.get("#settings-music-enabled").setValue(true);
    expect(session.audioEnabled).toBe(true);
    expect(volume.element.disabled).toBe(false);
    await volume.setValue("0.62");
    await nextTick();
    expect(preferences.musicVolume).toBe(0.62);
    expect(wrapper.get("output").text()).toBe("62%");
    expect(wrapper.findAll(".eq-bar.is-active").length).toBeGreaterThan(0);

    // 3. 操作方式：自动奔跑（开关与双卡片同步）+ 键帽指南
    await wrapper.get("#settings-tab-controls").trigger("click");
    const autoRun = wrapper.get<HTMLInputElement>("#settings-auto-run");
    expect(autoRun.element.checked).toBe(true);
    const runCards = wrapper.findAll(".run-mode-card");
    expect(runCards).toHaveLength(2);
    await runCards[1]!.trigger("click");
    await nextTick();
    expect(preferences.autoRun).toBe(false);
    expect(autoRun.element.checked).toBe(false);

    expect(runCards[1]!.attributes("aria-checked")).toBe("true");
    await runCards[1]!.trigger("keydown", { key: "ArrowRight" });
    expect(autoRun.element.checked).toBe(true);
    expect(document.activeElement).toBe(runCards[0]!.element);
    await autoRun.setValue(false);
    expect(runCards.map(card => card.attributes("tabindex"))).toEqual(["-1", "0"]);

    const primaryKeycaps = [
      "move.up",
      "move.left",
      "move.down",
      "move.right",
      "move.pace",
      "interact",
      "journal",
      "system.back",
    ].map((action) => wrapper.get(`.keybind-table [data-action="${action}"] kbd`).text());
    expect(primaryKeycaps).toEqual(["W", "A", "S", "D", "Shift", "E", "J", "Esc"]);
    expect(wrapper.find(".tutorial-settings-section").exists()).toBe(true);
    expect(wrapper.find("#settings-tutorials-muted").exists()).toBe(true);
    expect(wrapper.find(".tutorial-reset-all-btn").exists()).toBe(true);
    expect(wrapper.findAll(".tutorial-module-row")).toHaveLength(0);

    expect(JSON.parse(localStorage.getItem("pythontopia-reborn-interface")!)).toEqual({
      textScale: 2,
      subtitleSize: 1.5,
      reduceMotion: true,
      musicVolume: 0.62,
      autoExpandTranscript: false,
      autoAdvancePractice: false,
      autoRun: false,
      townTimeOverride: "night",
      townWeatherOverride: "rain",
    });
    expect(useUiPreferences(createPinia()).autoAdvancePractice).toBe(false);
    expect(useUiPreferences(createPinia()).autoExpandTranscript).toBe(false);
    expect(useUiPreferences(createPinia()).autoRun).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("restores music within the same tab session and clears the choice on logout", async () => {
    const { session } = await panel();
    session.audioEnabled = true;
    const restored = useSession(createPinia());
    restored.user = { ...session.user! };
    expect(restored.audioEnabled).toBe(true);
    restored.reset();
    restored.user = { ...session.user! };
    expect(restored.audioEnabled).toBe(false);
  });

  it("moves keyboard focus across all 6 category tabs", async () => {
    const { wrapper } = await panel();
    await wrapper.get("#settings-tab-account").trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(document.activeElement?.id).toBe("settings-tab-interface");
    expect(wrapper.get("#settings-tab-interface").attributes("aria-selected")).toBe("true");

    await wrapper.get("#settings-tab-interface").trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(document.activeElement?.id).toBe("settings-tab-learning");

    await wrapper.get("#settings-tab-learning").trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(document.activeElement?.id).toBe("settings-tab-controls");

    await wrapper.get("#settings-tab-controls").trigger("keydown", { key: "ArrowDown" });
    await nextTick();
    expect(document.activeElement?.id).toBe("settings-tab-updates");

    await wrapper.get("#settings-tab-updates").trigger("keydown", { key: "End" });
    await nextTick();
    expect(document.activeElement?.id).toBe("settings-tab-about");

    await wrapper.get("#settings-tab-about").trigger("keydown", { key: "Home" });
    await nextTick();
    expect(document.activeElement?.id).toBe("settings-tab-account");
  });

  it("surfaces system reduced-motion status when enabled on device", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    const { wrapper, preferences } = await panel();
    disconnect.push(preferences.connect());
    await wrapper.get("#settings-tab-interface").trigger("click");
    expect(wrapper.text()).toContain("设备已启用减少动态效果");
  });

  it("exposes the teacher workbench only to teaching accounts", async () => {
    const { wrapper } = await panel("teacher");
    expect(wrapper.text()).toContain("教师");
    expect(wrapper.text()).toContain("工号");
    expect(wrapper.find('a[href="/teacher/"]').exists()).toBe(true);
  });

  it("does not clear a newer account when an earlier logout finishes", async () => {
    const { wrapper, session, router } = await panel();
    let finish!: (result: unknown) => void;
    vi.spyOn(api, "post").mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await wrapper.get(".settings-logout").trigger("click");
    session.user = { ...session.user!, id: 17 };
    api.setToken("new-session");
    finish({});
    await flushPromises();
    expect(session.user?.id).toBe(17);
    expect(api.token()).toBe("new-session");
    expect(router.currentRoute.value.path).toBe("/world");
  });

  it.each([false, true])("clears local account state on sign-out, server failure=%s", async (failure) => {
    const post = vi.spyOn(api, "post");
    if (failure) post.mockRejectedValue(new Error("offline"));
    else post.mockResolvedValue({});
    const { wrapper, session, router } = await panel();
    api.setToken("test-session");
    await wrapper.get(".settings-logout").trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("/auth/logout", {});
    expect(session.user).toBeNull();
    expect(api.token()).toBeNull();
    expect(router.currentRoute.value.path).toBe("/login");
  });
});

describe("music device preference", () => {
  it.each([
    [0.35, 0.35],
    [2, 1],
    [-1, 0],
    ["loud", 0.15],
    [null, 0.15],
  ])("normalizes saved volume %s", (saved, expected) => {
    localStorage.setItem("pythontopia-reborn-interface", JSON.stringify({ musicVolume: saved }));
    expect(useUiPreferences().musicVolume).toBe(expected);
  });

  it("normalizes invalid live changes before persisting", async () => {
    const preferences = useUiPreferences();
    disconnect.push(preferences.connect());
    preferences.musicVolume = Number.POSITIVE_INFINITY;
    await nextTick();
    expect(preferences.musicVolume).toBe(0.15);
    expect(JSON.parse(localStorage.getItem("pythontopia-reborn-interface")!).musicVolume).toBe(0.15);
  });

  it("normalizes invalid saved or live town atmosphere overrides back to auto", async () => {
    localStorage.setItem(
      "pythontopia-reborn-interface",
      JSON.stringify({ townTimeOverride: "midnight", townWeatherOverride: "snow" }),
    );
    const loaded = useUiPreferences(createPinia());
    expect(loaded.townTimeOverride).toBe("auto");
    expect(loaded.townWeatherOverride).toBe("auto");
    disconnect.push(loaded.connect());
    loaded.townTimeOverride = "bogus" as never;
    loaded.townWeatherOverride = "fog" as never;
    await nextTick();
    expect(loaded.townTimeOverride).toBe("auto");
    expect(loaded.townWeatherOverride).toBe("auto");
    expect(JSON.parse(localStorage.getItem("pythontopia-reborn-interface")!)).toMatchObject({
      townTimeOverride: "auto",
      townWeatherOverride: "auto",
    });
  });
});
