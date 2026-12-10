import { defineComponent, h, ref } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import LearningSplitLayout from "../src/features/support/LearningSplitLayout.vue";
import LearningSupportPanel from "../src/features/support/LearningSupportPanel.vue";
import { createWorkspaceSidebar, provideWorkspaceSidebar } from "../src/shared/workspaceSidebar";

afterEach(() => localStorage.clear());

describe("learning layout display preferences", () => {
  it("supports keyboard resizing, bounded local preferences and reset without touching reading or drafts", async () => {
    localStorage.setItem("read:1:2:material-186:pdf", "42");
    localStorage.setItem("draft:1:2:q", "preserved");
    localStorage.setItem("pythontopia-learning-layout", JSON.stringify({ width: 100, gap: 200 }));
    const wrapper = mount(LearningSplitLayout);
    const separator = wrapper.get('[role="separator"]');
    expect(separator.attributes("aria-valuenow")).toBe("42");
    await separator.trigger("keydown", { key: "ArrowLeft" });
    expect(separator.attributes("aria-valuenow")).toBe("42");
    await separator.trigger("keydown", { key: "Home" });
    expect(separator.attributes("aria-valuenow")).toBe("28");
    await separator.trigger("keydown", { key: "ArrowRight" });
    expect(separator.attributes("aria-valuenow")).toBe("26");
    expect(wrapper.find("button").exists()).toBe(false);
    expect(wrapper.find('input[type="range"]').exists()).toBe(false);
    expect(JSON.parse(localStorage.getItem("pythontopia-learning-layout")!)).toEqual({ width: 26 });
    expect(localStorage.getItem("read:1:2:material-186:pdf")).toBe("42");
    expect(localStorage.getItem("draft:1:2:q")).toBe("preserved");
    wrapper.unmount();
    const restored = mount(LearningSplitLayout);
    expect(restored.get('[role="separator"]').attributes("aria-valuenow")).toBe("26");
    expect(restored.attributes("style")).not.toContain("--learning-gap");
    restored.unmount();
  });

  it("keeps invalid stored preferences harmless and hides the separator in compact or single-panel layouts", () => {
    localStorage.setItem("pythontopia-learning-layout", "invalid");
    const compact = mount(LearningSplitLayout, { props: { compact: true } });
    expect(compact.find('[role="separator"]').exists()).toBe(false);
    expect(compact.attributes("style")).toContain("--support-width: 28%");
    compact.unmount();
    const single = mount(LearningSplitLayout, { props: { hasSupport: false } });
    expect(single.find('[role="separator"]').exists()).toBe(false);
    single.unmount();
  });
});

describe("workspace sidebar state", () => {
  it("collapses into a reachable header action and keeps mounted input state across restore", async () => {
    const Harness = defineComponent({
      setup() {
        const sidebar = createWorkspaceSidebar();
        const draft = ref("保留草稿");
        provideWorkspaceSidebar(sidebar);
        return () => h("div", [
          sidebar.collapsed.value ? h("button", { class: "workspace-sidebar-expand", onClick: sidebar.expand }, "展开侧边栏") : null,
          h(LearningSplitLayout, {}, {
            default: () => [
              h("section", { class: "practice-content" }, "题目"),
              h(LearningSupportPanel, { allowed: false, roleName: "教练", goals: [] }, {
                "goals-footer": () => h("input", {
                  value: draft.value,
                  onInput: (event: Event) => { draft.value = (event.target as HTMLInputElement).value; },
                }),
              }),
            ],
          }),
        ]);
      },
    });
    const wrapper = mount(Harness, { attachTo: document.body });
    const input = wrapper.get("input").element;
    await wrapper.get("input").setValue("修改后的草稿");
    await wrapper.get('[aria-label="折叠侧边栏"]').trigger("click");
    expect(wrapper.get(".learning-support").attributes("style")).toContain("display: none");
    expect(wrapper.get(".learning-support").attributes("hidden")).toBeDefined();
    expect(wrapper.get(".learning-support").attributes("inert")).toBeDefined();
    expect(wrapper.get(".learning-layout").classes()).toContain("is-sidebar-collapsed");
    expect(document.activeElement).toBe(wrapper.get(".workspace-sidebar-expand").element);
    expect(wrapper.get("input").element).toBe(input);
    await wrapper.get(".workspace-sidebar-expand").trigger("click");
    expect(wrapper.get(".learning-support").attributes("style") ?? "").not.toContain("display: none");
    expect((wrapper.get("input").element as HTMLInputElement).value).toBe("修改后的草稿");
    expect(document.activeElement).toBe(wrapper.get(".sidebar-toggle").element);
    wrapper.unmount();
  });

  it("lets keyboard users collapse the learning divider without changing its saved width", async () => {
    localStorage.setItem("pythontopia-learning-layout", JSON.stringify({ width: 30 }));
    const wrapper = mount(LearningSplitLayout);
    await wrapper.get('[role="separator"]').trigger("keydown", { key: "End" });
    expect(wrapper.classes()).toContain("is-sidebar-collapsed");
    expect(wrapper.find('[role="separator"]').exists()).toBe(false);
    expect(JSON.parse(localStorage.getItem("pythontopia-learning-layout")!)).toEqual({ width: 30 });
    wrapper.unmount();
  });
});
