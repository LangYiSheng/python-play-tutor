import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import LibraryWorkspace from "../src/features/LibraryWorkspace.vue";
import { useSession } from "../src/shared/session";
import { api } from "../src/shared/api";
import type { Material, MaterialKind } from "../src/shared/types";
import { makeTaskChapter } from "./chapterTaskFixtures";

const material = (id: number, chapter: number, title: string, kind: MaterialKind = "pdf"): Material => ({
  id,
  chapter_id: chapter,
  title,
  kind,
  status: "ready",
  pages: [],
  duration_seconds: kind === "video" ? 274 : null,
});
const items = [
  material(188, 181, "第三章信息表示"),
  material(193, 179, "计算思维小游戏", "video"),
  material(186, 179, "第一章计算思维"),
  material(187, 180, "Python 语言基础"),
];
const mounted: VueWrapper[] = [];

beforeEach(() => {
  setActivePinia(createPinia());
  const session = useSession();
  session.user = { id: 1, name: "居民", student_id: "135214705245359", role: "student" };
  session.classroomId = 2;
  session.world = {
    default_role: null,
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    flags: [],
    unlocked_chapter_ids: [179, 180, 181],
    chapters: [
      { id: 180, order_index: 2, title: "第二章：Python语言基础", available: true },
      { id: 179, order_index: 1, title: "第一章：计算工具与计算思维", available: true },
      { id: 181, order_index: 3, title: "第三章：计算机信息表示", available: true },
      { id: 182, order_index: 4, title: "第四章：未开放资料", available: false },
    ],
  };
});

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  await nextTick();
  vi.restoreAllMocks();
  sessionStorage.clear();
  document.body.replaceChildren();
});

async function library() {
  const wrapper = mount(LibraryWorkspace, { attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}

describe("chapter library", () => {
  it("keeps a role visit in its chapter and preserves the overview search and scroll", async () => {
    vi.spyOn(api, "get").mockResolvedValue(items);
    const overview = JSON.stringify({ chapter: 181, query: "信息", scroll: 98 });
    sessionStorage.setItem("library-view:1:2", overview);
    const wrapper = mount(LibraryWorkspace, { props: { scope: "chapter", chapterId: 179 } });
    mounted.push(wrapper);
    await flushPromises();
    expect(wrapper.find(".library-sidebar").exists()).toBe(false);
    expect(wrapper.findAll(".library-card")).toHaveLength(2);
    // Video reference section is collapsed by default and opens when searching
    expect(wrapper.get(".library-reference-details").attributes("open")).toBeUndefined();
    await wrapper.get('input[type="search"]').setValue("小游戏");
    expect(wrapper.get(".library-reference-details").attributes("open")).toBeDefined();
    await wrapper.get(".library-reference-grid .library-card").trigger("click");
    expect(useSession().workspace).toEqual({ kind: "material", chapter_id: 179, material_id: 193 });
    expect(sessionStorage.getItem("library-view:1:2")).toBe(overview);
    expect(JSON.parse(sessionStorage.getItem("library-view:1:2:chapter:179")!).query).toBe("小游戏");
  });

  it("shows reused material in both authorized chapters and counts it once", async () => {
    vi.spyOn(api, "get").mockResolvedValue([{ ...material(205, 179, "共用讲义"), chapter_ids: [179, 180] }]);
    const wrapper = await library();
    expect(wrapper.findAll(".library-chapter")).toHaveLength(2);
    expect(wrapper.get(".library-result-count").text()).toBe("1 份资料");
    await wrapper.get('[aria-label="资料章节"]').findAll("button")[2]!.trigger("click");
    expect(wrapper.findAll(".library-card")).toHaveLength(1);
    expect(wrapper.get(".library-card").text()).toContain("共用讲义");
  });

  it("separates starred courseware tasks from non-star reference videos and displays chapter reading stars", async () => {
    vi.spyOn(api, "get").mockResolvedValue(items);
    const session = useSession();
    const task = {
      id: "reading:179:186",
      material_id: 186,
      title: "第一章计算思维",
      kind: "reading" as const,
      task_role: "required" as const,
      stars: 2,
      max_stars: 3,
      required: true,
      completed: true,
      locked: false,
      lock_reason: null,
      current: 20,
      total: 35,
      unit: "页",
    };
    session.taskChapters = [
      makeTaskChapter({ id: 179, title: "第一章", order_index: 1, completed: false, tasks: [task] }),
    ];
    const wrapper = await library();
    expect(wrapper.get(".library-chapter").text()).toContain("主线课件");
    expect(wrapper.get(".library-chapter-heading").text()).toContain("课件星数 2 / 3 ★");
    expect(wrapper.get(".library-chapter-heading progress").attributes("value")).toBe("2");
    expect(wrapper.get(".library-chapter-heading progress").attributes("max")).toBe("3");
    expect(wrapper.get(".library-reference-summary").text()).toContain("参考资料");
    expect(wrapper.get(".library-reference-summary").text()).toContain("不计星");
    expect(wrapper.get('input[type="search"]').attributes("aria-label")).toBe("搜索资料");
    expect(wrapper.find(".library-toolbar label").exists()).toBe(false);

    // Search matching only the video hides courseware card but keeps chapter star summary intact
    await wrapper.get('input[type="search"]').setValue("小游戏");
    expect(wrapper.get(".library-chapter-heading").text()).toContain("课件星数 2 / 3 ★");
    expect(wrapper.get(".library-reference-grid").text()).toContain("参考视频");
    expect(wrapper.get(".library-reference-grid").text()).toContain("4:34");
  });

  it("groups only authorized materials by chapter and combines chapter and normalized search", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue(items);
    const post = vi.spyOn(api, "post");
    const wrapper = await library();
    expect(get).toHaveBeenCalledExactlyOnceWith("/library?classroom_id=2");
    expect(
      wrapper.findAll(".library-chapter-heading h3 > span:last-child").map((item) => item.text()),
    ).toEqual(["第一章：计算工具与计算思维", "第二章：Python语言基础", "第三章：计算机信息表示"]);
    expect(wrapper.get('[aria-label="资料章节"]').text()).not.toContain("未开放资料");
    expect(wrapper.find("h2").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("留一页");
    expect(wrapper.find('[aria-label="资料类型"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("参考视频");
    expect(wrapper.text()).toContain("4:34");
    await wrapper.get('input[type="search"]').setValue(" 计算 思维 ");
    expect(wrapper.findAll(".library-card")).toHaveLength(2);
    await wrapper.get('[aria-label="资料章节"]').findAll("button")[2]!.trigger("click");
    expect(wrapper.text()).toContain("没有找到匹配的资料");
    await wrapper.get(".library-empty button").trigger("click");
    expect(wrapper.findAll(".library-card")).toHaveLength(4);
    await wrapper.get('input[type="search"]').setValue(" PYTHON ");
    expect(wrapper.findAll(".library-card")).toHaveLength(1);
    expect(wrapper.get(".library-card").text()).toContain("Python 语言基础");
    expect(post).not.toHaveBeenCalled();
  });

  it("returns from reading with the same search, chapter and scroll position", async () => {
    vi.spyOn(api, "get").mockResolvedValue(items);
    const session = useSession();
    const navigate = vi.spyOn(session, "navigate");
    const wrapper = await library();
    await wrapper.get('input[type="search"]').setValue("计算");
    await wrapper.get('[aria-label="资料章节"]').findAll("button")[1]!.trigger("click");
    (wrapper.get(".library-content").element as HTMLElement).scrollTop = 231;
    // Courseware card (186) renders in the top section, reference video (193) in the reference section
    await wrapper.get(".library-card").trigger("click");
    expect(navigate).toHaveBeenCalledWith({ kind: "material", material_id: 186, chapter_id: 179 });
    wrapper.unmount();
    mounted.splice(mounted.indexOf(wrapper), 1);
    const returned = await library();
    expect(returned.get('input[type="search"]').element).toHaveProperty("value", "计算");
    expect(returned.get('[aria-label="资料章节"]').findAll("button")[1]!.attributes("aria-pressed")).toBe("true");
    expect((returned.get(".library-content").element as HTMLElement).scrollTop).toBe(231);
  });

  it("isolates saved views and ignores old classroom responses", async () => {
    let oldResolve!: (value: Material[]) => void;
    vi.spyOn(api, "get").mockImplementation((path) =>
      path.includes("classroom_id=2")
        ? (new Promise<Material[]>((resolve) => {
            oldResolve = resolve;
          }) as never)
        : (Promise.resolve([material(202, 180, "新班级资料")]) as never),
    );
    sessionStorage.setItem(
      "library-view:1:2",
      JSON.stringify({ query: "旧班级", type: "video", chapter: 179, scroll: 80 }),
    );
    const wrapper = await library(),
      session = useSession();
    session.classroomId = 3;
    await flushPromises();
    expect(wrapper.get('input[type="search"]').element).toHaveProperty("value", "");
    expect(wrapper.get(".library-list").text()).toContain("新班级资料");
    oldResolve(items);
    await flushPromises();
    expect(wrapper.text()).not.toContain("计算思维小游戏");
    expect(wrapper.get(".library-card").text()).toContain("新班级资料");
    expect(JSON.parse(sessionStorage.getItem("library-view:1:2")!).query).toBe("旧班级");
  });

  it("recovers from malformed optional view storage and keeps unready materials disabled", async () => {
    sessionStorage.setItem("library-view:1:2", "null");
    vi.spyOn(api, "get").mockResolvedValue([
      { ...material(199, 179, "等待处理"), status: "processing" },
      { ...material(200, 179, "缺失课件"), status: "missing" },
      { ...material(201, 179, "失败参考", "video"), status: "failed" },
    ]);
    const wrapper = await library();
    const cards = wrapper.findAll(".library-card");
    expect(cards).toHaveLength(3);
    expect(cards[0]!.attributes("disabled")).toBeDefined();
    expect(cards[0]!.text()).toContain("处理中");
    expect(cards[1]!.attributes("disabled")).toBeDefined();
    expect(cards[1]!.text()).toContain("资料不可用");
    expect(cards[1]!.text()).not.toContain("处理中");
    expect(cards[2]!.attributes("disabled")).toBeDefined();
    expect(cards[2]!.text()).toContain("处理失败");
  });

  it("hides locked chapters and their materials in student overview while keeping demoPass full access", async () => {
    vi.spyOn(api, "get").mockResolvedValue(items);
    const session = useSession();
    session.world!.unlocked_chapter_ids = [179, 180];
    session.taskChapters = [
      makeTaskChapter({ id: 179, title: "第一章：计算工具与计算思维", order_index: 1, completed: true, chapter_cleared: true, tasks: [] }),
      makeTaskChapter({ id: 180, title: "第二章：Python语言基础", order_index: 2, completed: false, chapter_cleared: false, tasks: [] }),
      makeTaskChapter({ id: 181, title: "第三章：计算机信息表示", order_index: 3, completed: false, chapter_cleared: false, tasks: [] }),
    ];

    const wrapper = await library();
    const sidebarText = wrapper.get('[aria-label="资料章节"]').text();
    expect(sidebarText).toContain("第一章：计算工具与计算思维");
    expect(sidebarText).toContain("第二章：Python语言基础");
    expect(sidebarText).not.toContain("第三章：计算机信息表示");
    expect(sidebarText).not.toContain("未开放资料");
    expect(wrapper.text()).not.toContain("第三章信息表示");
    // "全部章节" badge counts only unlocked chapters' materials (186, 193, 187 = 3), excluding locked 188
    expect(wrapper.get('[aria-label="资料章节"] button .chapter-nav-count').text()).toBe("3 份");
    expect(wrapper.get(".library-result-count").text()).toBe("3 份资料");

    // In teacher preview demoPass mode, all open chapters remain accessible
    session.user!.town_preview = true;
    session.world!.demo_pass = true;
    await flushPromises();
    expect(wrapper.get('[aria-label="资料章节"]').text()).toContain("第三章：计算机信息表示");
    expect(wrapper.get('[aria-label="资料章节"] button .chapter-nav-count').text()).toBe("4 份");
    await wrapper.setProps({ scope: "chapter", chapterId: 181 });
    await flushPromises();
    expect(wrapper.text()).toContain("第三章信息表示");
    session.world!.demo_pass = false;
    await flushPromises();
    expect(wrapper.text()).not.toContain("第三章信息表示");
  });
});
