import { expect, it, vi } from "vitest";
import { defineComponent } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { routerKey } from "vue-router";
import WorldPage from "../src/features/WorldPage.vue";
import { useSession } from "../src/shared/session";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

it("opens the library through the librarian and ignores a retired shelf target", async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.classroomId = 1;
  session.world = {default_role: null, npcs: [], chapters: [], flags: [],
    player: {map_key: "library", tile_x: 9, tile_y: 5, direction: "down"}};
  session.taskChapters = [
    makeTaskChapter({
      id: 1,
      title: "第一章",
      completed: false,
      order_index: 1,
      tasks: [
        makeChapterTask({
          id: "book",
          kind: "reading",
          material_id: 1,
          required: true,
          completed: false,
          title: "讲义",
          current: 0,
          total: 1,
          unit: "页",
        }),
      ],
    }),
  ];
  vi.spyOn(session, "refreshTasks").mockResolvedValue();
  const guide = vi.fn();
  const canvas = defineComponent({name: "WorldCanvas", emits: ["interact"], template: "<div />", methods: {guide}});
  const wrapper = shallowMount(WorldPage, {global: {
    plugins: [pinia], provide: {[routerKey as symbol]: {}}, stubs: {WorldCanvas: canvas},
  }});
  try {
    await flushPromises();
    const scene = wrapper.getComponent(canvas);
    scene.vm.$emit("interact", "library_shelf", "object");
    await flushPromises();
    expect(guide).not.toHaveBeenCalled();
    expect(session.workspace).toBeNull();
    expect(wrapper.findComponent({name: "DialogueLayer"}).exists()).toBe(false);

    scene.vm.$emit("interact", "librarian", "npc");
    await flushPromises();
    const dialogue = wrapper.getComponent({name: "DialogueLayer"});
    expect(dialogue.props("line").choices[0].label).toBe("查看学习资料");
    expect(dialogue.props("line").choices[1].label).toBe("和她多聊两句");
    const firstText = dialogue.props("line").text;
    dialogue.vm.$emit("advance", "chat");
    await flushPromises();
    expect(dialogue.props("line").text).not.toBe(firstText);
    expect(dialogue.props("line").choices[0].label).toBe("查看学习资料");
    dialogue.vm.$emit("advance", "open");
    await flushPromises();
    expect(session.workspace).toEqual({ kind: "library", scope: "chapter", chapter_id: 1 });
    wrapper.getComponent({name: "OverlayHost"}).vm.$emit("close");
    await flushPromises();
    expect(session.workspace).toBeNull();
    const farewellText = wrapper.getComponent({name: "DialogueLayer"}).props("line").text;
    expect(farewellText).toMatch(/书签|继续|下次|接着|原进度/);
  } finally {
    wrapper.unmount();
  }
});
