import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia, type Pinia } from "pinia";
import OverlayHost from "../src/features/OverlayHost.vue";
import { api } from "../src/shared/api";
import { mediaCache } from "../src/shared/mediaCache";
import { pdfCache } from "../src/shared/pdfCache";
import { useSession } from "../src/shared/session";
import type { TaskChapter } from "../src/shared/chapterTasks";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

const mounted: VueWrapper[] = [];
let pinia: Pinia;

function makeChapters(): TaskChapter[] {
  return [
    makeTaskChapter({
      id: 10,
      title: "第一章：入门",
      order_index: 1,
      completed: false,
      tasks: [
        makeChapterTask({
          id: "reading:10:201",
          material_id: 201,
          title: "共享基础讲义",
          kind: "reading",
          required: true,
          stars: 1,
          completed: false,
          current: 1,
          total: 2,
          unit: "页",
          visited_pages: [1],
        }),
        makeChapterTask({
          id: "objective:10:act-obj",
          activity_id: "act-obj",
          title: "第一章客观题",
          kind: "objective",
          required: true,
          stars: 3,
          completed: true,
          current: 3,
          total: 3,
          unit: "题",
        }),
      ],
    }),
    makeTaskChapter({
      id: 20,
      title: "第二章：进阶",
      order_index: 2,
      completed: false,
      tasks: [
        makeChapterTask({
          id: "reading:20:201",
          material_id: 201,
          title: "共享基础讲义",
          kind: "reading",
          required: true,
          stars: 3,
          completed: true,
          current: 2,
          total: 2,
          unit: "页",
          visited_pages: [1, 2],
        }),
        makeChapterTask({
          id: "programming:20:act-prog",
          activity_id: "act-prog",
          title: "第二章编程题",
          kind: "programming",
          required: true,
          stars: 0,
          completed: false,
          current: 0,
          total: 2,
          unit: "题",
        }),
      ],
    }),
  ];
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  pdfCache.clear();
  mediaCache.clear();
  vi.clearAllMocks();

  pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = {
    id: 9,
    student_id: "20260001",
    name: "小松",
    role: "student",
  };
  session.classroomId = 4;
  session.world = {
    default_role: {
      key: "librarian",
      name: "图书管理员",
      portrait: "/librarian.png",
      sprite: {
        id: "librarian",
        url: "/sprite.png",
        frame_width: 32,
        frame_height: 32,
      },
    },
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    chapters: [],
    flags: [],
  };
  session.taskChapters = makeChapters();

  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  pdfCache.clear();
  mediaCache.clear();
  sessionStorage.clear();
  localStorage.clear();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("OverlayHost topbar completion prompt and chapter/material precision", () => {
  it("uses the chapter scope in the title and the return action", async () => {
    vi.spyOn(api, "get").mockResolvedValue([]);
    const session = useSession();
    session.open({ kind: "library", scope: "chapter", chapter_id: 10 });
    const host = mount(OverlayHost, {global: {plugins: [pinia]}});
    mounted.push(host);
    expect(host.get("h2").text()).toBe("学习资料");
    session.navigate({ kind: "teleport" });
    await flushPromises();
    expect(host.get("h2").text()).toBe("章节传送");
    expect(host.get(".workspace-back").text()).toContain("返回学习资料");
    session.open({ kind: "library", scope: "all" });
    await flushPromises();
    expect(host.get("h2").text()).toBe("资料总览");
  });
  it("shows '目标已完成，返回小镇' for completed reading/practice tasks and matches the exact chapter when one material belongs to two chapters", async () => {
    const session = useSession();

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) {
        return {
          id: 201,
          title: "共享基础讲义",
          kind: "text",
          status: "ready",
          media_url: null,
          pages: [
            { id: 1001, page_no: 1, title: "第一页", text: "内容一" },
            { id: 1002, page_no: 2, title: "第二页", text: "内容二" },
          ],
        } as never;
      }
      if (path.startsWith("/materials/201/inserted-pages")) {
        return { material_id: 201, knowledge_segments: [], items: [] } as never;
      }
      if (path.startsWith("/materials/201/narrations")) {
        return { pages: [] } as never;
      }
      if (path.startsWith("/assistant/status")) {
        return { available: true, reason: "" } as never;
      }
      if (path.startsWith("/activities/")) {
        return {
          id: "act-obj",
          chapter_id: 10,
          title: "第一章客观题",
          kind: "objective",
          npc_key: "professor",
          role: null,
          assistant_allowed: false,
          resources: [],
          questions: [],
        } as never;
      }
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockResolvedValue({
      id: "reading:10:201",
      material_id: 201,
      kind: "reading",
      completed: false,
    } as never);

    // 1) Material 201 opened in Chapter 10 (incomplete) MUST NOT inherit Chapter 20's completed=true!
    session.open({ kind: "material", material_id: 201, chapter_id: 10 });
    const wrapper = mount(OverlayHost, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await flushPromises();

    let returnBtn = wrapper.get(".return-to-town");
    expect(returnBtn.classes()).not.toContain("is-goal-completed");
    expect(returnBtn.text()).toContain("回到小镇");
    expect(returnBtn.text()).not.toContain("目标已完成");

    // 2) Same Material 201 opened in Chapter 20 (completed=true) shows '目标已完成，返回小镇'
    session.open({ kind: "material", material_id: 201, chapter_id: 20 });
    await flushPromises();
    returnBtn = wrapper.get(".return-to-town");
    expect(returnBtn.classes()).toContain("is-goal-completed");
    expect(returnBtn.text()).toContain("目标已完成，返回小镇");
    expect(returnBtn.attributes("aria-label")).toBe("目标已完成，返回小镇");

    // 3) Completed practice task shows '目标已完成，返回小镇'; incomplete practice task shows '回到小镇'
    session.open({ kind: "practice", activity_id: "act-obj" });
    await flushPromises();
    returnBtn = wrapper.get(".return-to-town");
    expect(returnBtn.classes()).toContain("is-goal-completed");
    expect(returnBtn.text()).toContain("目标已完成，返回小镇");

    session.open({ kind: "practice", activity_id: "act-prog" });
    await flushPromises();
    returnBtn = wrapper.get(".return-to-town");
    expect(returnBtn.classes()).not.toContain("is-goal-completed");
    expect(returnBtn.text()).toContain("回到小镇");
  });

  it("immediately clears completion state when opening a non-task cited material B inside an already-completed material A workspace", async () => {
    const session = useSession();
    const encoder = new TextEncoder();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/assistant/sessions/sess-cite/messages")) {
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: meta\ndata: {"request_id":"req-1","revision":1}\n\nevent: token\ndata: {"text":"请看拓展资料 B 第 1 页。"}\n\nevent: references\ndata: {"items":[{"material_id":999,"page_no":1,"title":"拓展参考资料 B"}]}\n\n',
                  ),
                );
                controller.close();
              },
            }),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.startsWith("/materials/201?")) {
        return {
          id: 201,
          title: "共享基础讲义",
          kind: "text",
          status: "ready",
          media_url: null,
          pages: [
            { id: 1001, page_no: 1, title: "第一页", text: "内容一" },
            { id: 1002, page_no: 2, title: "第二页", text: "内容二" },
          ],
        } as never;
      }
      if (path.startsWith("/materials/999?")) {
        return {
          id: 999,
          title: "拓展参考资料 B",
          kind: "text",
          status: "ready",
          media_url: null,
          pages: [{ id: 9001, page_no: 1, title: "附录一", text: "非任务参考资料内容" }],
        } as never;
      }
      if (path.includes("/inserted-pages")) {
        return { material_id: 201, knowledge_segments: [], items: [] } as never;
      }
      if (path.includes("/narrations")) {
        return { pages: [] } as never;
      }
      if (path.startsWith("/assistant/sessions?")) return { items: [], more: false } as never;
      if (path === "/assistant/status") {
        return { available: true, reason: "" } as never;
      }
      throw new Error(`Unexpected api.get: ${path}`);
    });
    vi.spyOn(api, "post").mockImplementation(async (path: string) => {
      if (path === "/assistant/mentions") return { pages: [], questions: [], topics: [], quotes: [] } as never;
      if (path === "/assistant/sessions") return { id: "sess-cite" } as never;
      return {
        id: "reading:20:201",
        material_id: 201,
        kind: "reading",
        completed: true,
      } as never;
    });

    // Open completed Material 201 in Chapter 20
    session.open({ kind: "material", material_id: 201, chapter_id: 20 });
    const wrapper = mount(OverlayHost, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    });
    mounted.push(wrapper);
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.find(".lesson-workspace").exists()).toBe(true);
    }, { timeout: 8000 });

    expect(wrapper.get(".return-to-town").classes()).toContain("is-goal-completed");
    expect(wrapper.get(".return-to-town").text()).toContain("目标已完成，返回小镇");

    // Ask assistant and click citation for non-task Material B (999)
    await wrapper
      .findAll('[role="tab"]')
      .find((t) => t.text().includes("图书管理员"))!
      .trigger("click");
    await flushPromises();
    for (const [button, popup] of [[".title-btn", ".conversation-pop"], [".add-ref", ".picker"]] as const) {
      await wrapper.get(".chat-lab " + button).trigger("click");
      await flushPromises();
      const input = wrapper.get(popup + " input");
      await input.trigger("keydown", { key: "Escape" });
      await flushPromises();
      expect(wrapper.find(popup).exists()).toBe(false);
      expect(wrapper.find(".lesson-workspace").exists()).toBe(true);
    }
    await wrapper.get(".assistant-composer textarea").setValue("有参考资料吗？");
    await wrapper.get("form.assistant-composer").trigger("submit");
    await flushPromises();

    expect(wrapper.get(".assistant-references .citation").isVisible()).toBe(true);
    await wrapper.get(".citation").trigger("click");
    await vi.waitFor(async () => {
      await flushPromises();
      expect(wrapper.get(".lesson-reading-card").text()).toContain("拓展参考资料 B");
    });

    // Topbar MUST immediately clear the previous completed prompt from Material 201!
    const returnBtn = wrapper.get(".return-to-town");
    expect(returnBtn.classes()).not.toContain("is-goal-completed");
    expect(returnBtn.text()).toContain("回到小镇");
    expect(returnBtn.text()).not.toContain("目标已完成");
  });
});
