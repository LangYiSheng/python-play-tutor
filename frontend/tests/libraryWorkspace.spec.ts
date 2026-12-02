import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import LibraryWorkspace from "../src/features/LibraryWorkspace.vue";
import { useSession } from "../src/shared/session";
import { api } from "../src/shared/api";
import type { Material } from "../src/shared/types";

const material = (id: number, chapter: number, title: string, kind = "pdf"): Material => ({ id, chapter_id: chapter, title, kind, status: "ready", pages: [], duration_seconds: kind === "video" ? 274 : null });
const items = [material(188, 181, "第三章信息表示"), material(193, 179, "计算思维小游戏", "video"), material(186, 179, "第一章计算思维"), material(187, 180, "Python 语言基础")];
const mounted: VueWrapper[] = [];
beforeEach(() => {
  setActivePinia(createPinia());
  const session = useSession();
  session.user = { id: 1, name: "居民", student_id: "135214705245359", role: "student" };
  session.classroomId = 2;
  session.world = {
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" }, npcs: [], quests: [], flags: [],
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
    await wrapper.get('input[type="search"]').setValue("小游戏");
    await wrapper.get(".library-card").trigger("click");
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
  it("shows chapter reading progress even when search hides a required material", async () => {
    vi.spyOn(api, "get").mockResolvedValue(items);
    const session = useSession();
    const task = { id:"read:186", material_id:186, title:"第一章计算思维", kind:"reading" as const, required:true, completed:false,
      locked:false, lock_reason:null, current:2, total:35, unit:"页" };
    session.taskChapters = [{id:179,title:"第一章",order_index:1,completed:false,tasks:[task,
      {...task, id:"read:193", material_id:193, required:false, completed:true}]}];
    const wrapper = await library();
    expect(wrapper.findAll(".required-label")).toHaveLength(1);
    expect(wrapper.get(".library-chapter-heading").text()).toContain("2 / 35 页");
    expect(wrapper.get(".library-chapter-heading progress").attributes("value")).toBe("2");
    expect(wrapper.get(".library-chapter-heading progress").attributes("max")).toBe("35");
    expect(wrapper.get('input[type="search"]').attributes("aria-label")).toBe("搜索资料");
    expect(wrapper.find(".library-toolbar label").exists()).toBe(false);
    await wrapper.get('input[type="search"]').setValue("小游戏");
    expect(wrapper.find(".required-label").exists()).toBe(false);
    expect(wrapper.get(".library-chapter-heading").text()).toContain("2 / 35 页");
    session.taskChapters[0]!.tasks[1]!.required = true;
    await nextTick();
    expect(wrapper.get(".library-chapter-heading").text()).toContain("必读已完成 1 / 2 份");
    expect(wrapper.get(".library-chapter-heading progress").attributes("value")).toBe("1");
    expect(wrapper.get(".library-chapter-heading progress").attributes("max")).toBe("2");
    session.taskChapters[0]!.tasks.forEach(item => item.required = false);
    await nextTick();
    expect(wrapper.get(".library-chapter-heading").text()).toContain("无必读资料");
    expect(wrapper.find(".library-chapter-heading progress").exists()).toBe(false);
  });
  it("groups only authorized materials by chapter and combines chapter and normalized search", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue(items);
    const post = vi.spyOn(api, "post");
    const wrapper = await library();
    expect(get).toHaveBeenCalledExactlyOnceWith("/library?classroom_id=2");
    expect(wrapper.findAll(".library-chapter-heading h3 > span:last-child").map(item => item.text())).toEqual(["第一章：计算工具与计算思维", "第二章：Python语言基础", "第三章：计算机信息表示"]);
    expect(wrapper.get('[aria-label="资料章节"]').text()).not.toContain("未开放资料");
    expect(wrapper.find("h2").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("留一页");
    expect(wrapper.find('[aria-label="资料类型"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("课程视频");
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
    await wrapper.get(".library-card").trigger("click");
    expect(navigate).toHaveBeenCalledWith({ kind: "material", material_id: 193, chapter_id: expect.any(Number) });
    wrapper.unmount();
    mounted.splice(mounted.indexOf(wrapper), 1);
    const returned = await library();
    expect(returned.get('input[type="search"]').element).toHaveProperty("value", "计算");
    expect(returned.get('[aria-label="资料章节"]').findAll("button")[1]!.attributes("aria-pressed")).toBe("true");
    expect((returned.get(".library-content").element as HTMLElement).scrollTop).toBe(231);
  });
  it("isolates saved views and ignores old classroom responses", async () => {
    let oldResolve!: (value: Material[]) => void;
    vi.spyOn(api, "get").mockImplementation(path => path.includes("classroom_id=2") ? new Promise<Material[]>(resolve => { oldResolve = resolve; }) as never : Promise.resolve([material(202, 180, "新班级资料")]) as never);
    sessionStorage.setItem("library-view:1:2", JSON.stringify({ query: "旧班级", type: "video", chapter: 179, scroll: 80 }));
    const wrapper = await library(), session = useSession();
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
    vi.spyOn(api, "get").mockResolvedValue([{ ...material(199, 179, "等待处理"), status: "processing" }]);
    const wrapper = await library();
    expect(wrapper.get(".library-card").attributes("disabled")).toBeDefined();
    expect(wrapper.get(".library-card").text()).toContain("处理中");
  });
});
