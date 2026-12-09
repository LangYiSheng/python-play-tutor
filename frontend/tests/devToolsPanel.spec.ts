import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import DeveloperWorkspace from "../src/features/developer/DeveloperWorkspace.vue";
import { mapDebug, resetMapDebug } from "../src/features/developer/mapDebug";
import GameHUD from "../src/features/GameHUD.vue";
import OverlayHost from "../src/features/OverlayHost.vue";
import GameSelect from "../src/shared/GameSelect.vue";
import { useSession } from "../src/shared/session";
import { useUiPreferences } from "../src/shared/uiPreferences";
import { api } from "../src/shared/api";

const wrappers: VueWrapper[] = [];
const defaultOverview = {
  current_chapter_id: 1,
  player: { map_key: "town_hub", tile_x: 28, tile_y: 38, direction: "up" },
  chapters: [
    { id: 1, order_index: 1, title: "变量与输入", available: true, status: "published", unlocked: true, required_done: 1, required_total: 2, completed: false },
    { id: 2, order_index: 2, title: "分支与循环", available: true, status: "published", unlocked: false, required_done: 0, required_total: 2, completed: false },
  ],
  materials: [],
  activities: [],
  checkpoints: [],
};

beforeEach(() => {
  setActivePinia(createPinia());
  resetMapDebug();
  const session = useSession();
  session.user = { id: 7, name: "小林", student_id: "97972435969354", role: "student", dev_tools_enabled: true };
  session.classes = [{ id: 2, name: "第一班", teacher_id: 10 }, { id: 3, name: "第二班", teacher_id: 10 }];
  session.classroomId = 2;
  api.setToken("fixture-session");
  vi.spyOn(api, "get").mockResolvedValue(structuredClone(defaultOverview));
});
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
  vi.restoreAllMocks(); sessionStorage.clear(); localStorage.clear();
});
async function panel(tab?: "stage" | "content" | "progress" | "map-debug") {
  const wrapper = mount(DeveloperWorkspace, { attachTo: document.body });
  wrappers.push(wrapper);
  await flushPromises();
  if (tab && tab !== "stage") {
    await wrapper.get(`#developer-tab-${tab}`).trigger("click");
    await flushPromises();
  }
  return wrapper;
}
async function confirm(wrapper: VueWrapper) {
  await wrapper.get(".developer-reset > button").trigger("click");
  await wrapper.get(".developer-confirm .town-primary").trigger("click");
}

describe("developer workspace", () => {
  it("groups modern tools into four icon side tabs starting with stage control", async () => {
    const wrapper = await panel();
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map(tab => tab.text())).toEqual(["关卡与传送", "内容直达", "进度与重置", "地图与调试"]);
    expect(wrapper.get('[role="tablist"]').attributes("aria-orientation")).toBe("vertical");
    expect(tabs.every(tab => tab.find("svg").exists())).toBe(true);
    expect(wrapper.get("#developer-tab-stage").attributes("aria-selected")).toBe("true");
    expect(wrapper.text()).toContain("变量与输入");
    expect(wrapper.text()).toContain("分支与循环");
    expect(wrapper.text()).toContain("小镇快捷瞬移");
    await wrapper.get("#developer-tab-content").trigger("click");
    await flushPromises();
    expect(wrapper.get('[role="tabpanel"]').attributes("aria-labelledby")).toBe("developer-tab-content");
    await wrapper.get("#developer-tab-content").trigger("keydown", { key: "End" });
    expect(wrapper.get("#developer-tab-map-debug").attributes("aria-selected")).toBe("true");
    expect(document.activeElement?.id).toBe("developer-tab-map-debug");
  });

  it("offers demo pass only in the teacher preview stage tab", async () => {
    const student = await panel();
    expect(student.find("#developer-demo-pass").exists()).toBe(false);
    student.unmount();
    const session = useSession();
    session.user = { ...session.user!, town_preview: true };
    const mutate = vi.spyOn(session, "applyWorldMutation").mockResolvedValue(true);
    vi.mocked(api.get).mockResolvedValue({
      ...defaultOverview,
      chapters: [...defaultOverview.chapters, {
        id: 3, title: "待开放章节", available: false, accessible: false, status: "published",
      }],
    });
    const teacher = await panel();
    expect(teacher.text()).toContain("可跨解锁限制进入任意开放章节");
    const closedRow = teacher.findAll(".developer-stage-row").find(row => row.text().includes("待开放章节"))!;
    expect(closedRow.text()).toContain("等待开放");
    const jump = closedRow.get("button.town-primary");
    expect(jump.attributes("disabled")).toBeDefined();
    await jump.trigger("click");
    expect(mutate).not.toHaveBeenCalled();
    await teacher.get("#developer-demo-pass").setValue(true);
    expect(mutate).toHaveBeenCalledWith({
      path: "/teacher-town/experience/demo-pass", body: { classroom_id: 2, enabled: true },
    });
  });

  it("controls map debug overlay, auto-run and atmosphere preview", async () => {
    const wrapper = await panel("map-debug");
    const preferences = useUiPreferences();
    expect(wrapper.get("#developer-debug-colliders").attributes("disabled")).toBeDefined();
    await wrapper.get("#developer-debug-enabled").setValue(true);
    expect(mapDebug.enabled).toBe(true);
    expect(wrapper.get("#developer-debug-colliders").attributes("disabled")).toBeUndefined();
    await wrapper.get("#developer-debug-routes").setValue(false);
    expect(mapDebug.routes).toBe(false);
    expect(preferences.autoRun).toBe(true);
    await wrapper.get("#developer-debug-autorun").setValue(false);
    expect(preferences.autoRun).toBe(false);
    wrapper.findAllComponents(GameSelect).find(select => select.props("id") === "developer-debug-time")!.vm.$emit("update:modelValue", "dusk");
    wrapper.findAllComponents(GameSelect).find(select => select.props("id") === "developer-debug-weather")!.vm.$emit("update:modelValue", "rain");
    await flushPromises();
    expect(preferences.townTimeOverride).toBe("dusk");
    expect(preferences.townWeatherOverride).toBe("rain");
    await wrapper.get(".developer-debug-actions button").trigger("click");
    expect(preferences.townTimeOverride).toBe("auto");
    expect(preferences.townWeatherOverride).toBe("auto");
  });

  it("cancels reset confirmation when leaving progress tab", async () => {
    const restart = vi.spyOn(useSession(), "restartCurrentClassroom");
    const wrapper = await panel("progress");
    await wrapper.get(".developer-reset > button").trigger("click");
    await wrapper.get("#developer-tab-content").trigger("click");
    await wrapper.get("#developer-tab-progress").trigger("click");
    expect(wrapper.find(".developer-confirm").exists()).toBe(false);
    expect(restart).not.toHaveBeenCalled();
  });

  it("adds a native menu entry after settings only for the server-enabled student", async () => {
    const session = useSession(), open = vi.spyOn(session, "open");
    const wrapper = mount(GameHUD); wrappers.push(wrapper);
    expect(wrapper.get('nav[aria-label="小镇菜单"]').findAll("button").map(button => button.text())).toEqual(["任务日志", "资料总览", "地图", "我的班级", "设置", "开发工具"]);
    const entry = wrapper.get(".hud-dock button:last-child");
    expect(entry.find("svg").exists()).toBe(true);
    await entry.trigger("click");
    expect(open).toHaveBeenCalledWith({ kind: "developer" });
    session.user!.dev_tools_enabled = false;
    await flushPromises();
    expect(wrapper.text()).not.toContain("开发工具");
    session.user = { ...session.user!, role: "teacher", dev_tools_enabled: true };
    await flushPromises();
    expect(wrapper.text()).not.toContain("开发工具");
  });

  it("shows the shared header and never falls through to settings for unavailable developer tools", async () => {
    const session = useSession();
    session.open({ kind: "library" });
    session.navigate({ kind: "developer" });
    const back = vi.spyOn(session, "back");
    const wrapper = mount(OverlayHost, { attachTo: document.body, global: { stubs: { SettingsPanel: true } } }); wrappers.push(wrapper);
    await flushPromises();
    expect(wrapper.findAll("h2").map(heading => heading.text())).toEqual(["开发工具"]);
    expect(wrapper.findComponent(DeveloperWorkspace).exists()).toBe(true);
    session.resetBusy = true;
    await flushPromises();
    expect(wrapper.get(".return-to-town").attributes("disabled")).toBeDefined();
    expect(wrapper.get(".workspace-back").attributes("disabled")).toBeDefined();
    await wrapper.get(".return-to-town").trigger("click");
    await wrapper.get(".workspace-back").trigger("click");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(wrapper.emitted("close")).toBeUndefined();
    expect(back).not.toHaveBeenCalled();
    session.resetBusy = false;
    session.user!.dev_tools_enabled = false;
    await flushPromises();
    expect(wrapper.findComponent(DeveloperWorkspace).exists()).toBe(false);
    expect(wrapper.find("settings-panel-stub").exists()).toBe(false);
    expect(wrapper.get('[role="alert"]').text()).toBe("当前功能不可用。");
  });

  it("shows the account, classroom and supports selective chapter or full reset confirmation", async () => {
    const restart = vi.spyOn(useSession(), "applyWorldMutation").mockResolvedValue(true);
    const wrapper = await panel("progress");
    expect(wrapper.text()).toContain("97972435969354");
    expect(wrapper.text()).toContain("第一班");
    expect(wrapper.find("h2").exists()).toBe(false);
    await wrapper.get(".developer-reset > button").trigger("click");
    expect(restart).not.toHaveBeenCalled();
    expect(wrapper.get(".developer-confirm").text()).toContain("确认重置“小林”的进度？");
    expect(wrapper.get(".developer-confirm").text()).toContain("本学生账号的引导记录也会清空");
    await wrapper.get(".developer-confirm .town-secondary").trigger("click");
    expect(wrapper.find(".developer-confirm").exists()).toBe(false);

    // Switch to per-chapter reset mode
    await wrapper.get('input[type="radio"][value="chapters"]').setValue(true);
    expect(wrapper.get(".developer-reset > button").attributes("disabled")).toBeDefined();
    await wrapper.findAll('.developer-check-item input[type="checkbox"]')[0]!.setValue(true);
    await wrapper.get(".developer-reset > button").trigger("click");
    expect(wrapper.findAll(".developer-check-item input, .developer-checklist-actions button")
      .every(element => element.attributes("disabled") !== undefined)).toBe(true);
    await wrapper.get(".developer-confirm .town-primary").trigger("click");
    await flushPromises();
    expect(restart).toHaveBeenCalledWith({
      path: "/dev/experience/reset-chapters",
      body: { classroom_id: 2, chapter_ids: [1] },
    });
  });

  it("waits for the reset and prevents duplicate confirmation requests", async () => {
    let finish!: (value: boolean) => void;
    const restart = vi.spyOn(useSession(), "restartCurrentClassroom").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const wrapper = await panel("progress");
    await confirm(wrapper);
    expect(wrapper.get(".developer-confirm .town-primary").text()).toBe("正在重置…");
    expect(wrapper.get(".developer-confirm .town-primary").attributes("disabled")).toBeDefined();
    await wrapper.get(".developer-confirm .town-primary").trigger("click");
    expect(restart).toHaveBeenCalledTimes(1);
    finish(true); await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toBe("当前学生在本班的全部学习进度已重置。");
    expect(wrapper.find(".developer-confirm").exists()).toBe(false);
  });

  it.each([false, new Error("请求失败，请重试。")])("keeps caches and shows a retryable failure for %s", async result => {
    const restart = vi.spyOn(useSession(), "restartCurrentClassroom");
    if (result instanceof Error) restart.mockRejectedValue(result); else restart.mockResolvedValue(result);
    sessionStorage.setItem("read:7:2:material-186", "42"); localStorage.setItem("draft:7:2:q1", "answer");
    const wrapper = await panel("progress"); await confirm(wrapper); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(result instanceof Error ? result.message : "学生进度重置未完成");
    expect(wrapper.get(".developer-confirm .town-primary").attributes("disabled")).toBeUndefined();
    expect(sessionStorage.getItem("read:7:2:material-186")).toBe("42");
    expect(localStorage.getItem("draft:7:2:q1")).toBe("answer");
  });

  it.each(["account", "classroom", "capability"])("cancels an old confirmation after changing %s", async change => {
    const session = useSession(), restart = vi.spyOn(session, "restartCurrentClassroom");
    const wrapper = await panel("progress");
    await wrapper.get(".developer-reset > button").trigger("click");
    if (change === "account") session.user = { ...session.user!, id: 8 };
    else if (change === "classroom") session.classroomId = 3;
    else session.user!.dev_tools_enabled = false;
    await flushPromises();
    expect(wrapper.find(".developer-confirm").exists()).toBe(false);
    expect(restart).not.toHaveBeenCalled();
  });

  it("ignores a late failure after changing classroom and does not clear either classroom cache", async () => {
    let fail!: (reason: Error) => void;
    const session = useSession();
    vi.spyOn(session, "restartCurrentClassroom").mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
    sessionStorage.setItem("read:7:2:material-186", "42"); sessionStorage.setItem("read:7:3:material-186", "1");
    const wrapper = await panel("progress"); await confirm(wrapper);
    session.classroomId = 3; await flushPromises();
    fail(new Error("旧班级请求失败")); await flushPromises();
    await wrapper.get("#developer-tab-progress").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("第二班");
    expect(wrapper.text()).not.toContain("旧班级请求失败");
    expect(wrapper.find(".developer-confirm").exists()).toBe(false);
    expect(sessionStorage.getItem("read:7:2:material-186")).toBe("42"); expect(sessionStorage.getItem("read:7:3:material-186")).toBe("1");
  });

  it("disables restarting without a current classroom", async () => {
    useSession().classroomId = null;
    const restart = vi.spyOn(useSession(), "restartCurrentClassroom");
    const wrapper = await panel("progress");
    expect(wrapper.get(".developer-reset > button").attributes("disabled")).toBeDefined();
    await wrapper.get(".developer-reset > button").trigger("click");
    expect(restart).not.toHaveBeenCalled();
  });
});
