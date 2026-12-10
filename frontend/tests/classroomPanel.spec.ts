import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ClassroomPanel from "../src/features/ClassroomPanel.vue";
import { api } from "../src/shared/api";
import { useSession } from "../src/shared/session";
import type { World } from "../src/shared/types";
import { makeChapterTask, makeTaskChapter } from "./chapterTaskFixtures";

function setup() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSession();
  session.user = { id: 1, name: "测试居民", student_id: "31773467533605", role: "student" };
  session.classes = [
    { id: 2, name: "入门班", course_name: "Python 基础课", teacher_id: 10, teacher_name: "林老师" },
    { id: 3, name: "进阶班", course_name: "Python 进阶课", teacher_id: 11, teacher_name: "陈老师" },
  ];
  session.classroomId = 2;
  session.workspace = { kind: "classroom" };
  session.world = {
    default_role: null,
    current_chapter_id: 2,
    unlocked_chapter_ids: [1, 2],
    player: { map_key: "town_hub", tile_x: 22, tile_y: 36, direction: "down" },
    npcs: [],
    flags: [],
    chapters: [
      { id: 1, title: "第一章：初入小镇", order_index: 1, available: true },
      { id: 2, title: "第二章：街灯与分支", order_index: 2, available: true },
      { id: 3, title: "第三章：背包与容器", order_index: 3, available: true },
    ],
  } satisfies World;
  return { session, pinia };
}

function mountPanel(options: { townPreview?: boolean; noCurrentClass?: boolean } = {}) {
  const { session, pinia } = setup();
  if (options.townPreview) {
    session.user = { ...session.user!, town_preview: true };
  }
  if (options.noCurrentClass) {
    session.classroomId = null;
  }
  session.taskChapters = [
    makeTaskChapter({
      id: 1,
      title: "第一章：初入小镇",
      order_index: 1,
      completed: true,
      chapter_cleared: true,
      earned_stars: 6,
      threshold_stars: 4,
      total_max_stars: 6,
      boss_unlocked: true,
      boss_completed: true,
      tasks: [
        makeChapterTask({
          id: "read:1",
          kind: "reading",
          title: "入门课件",
          required: true,
          stars: 3,
          completed: true,
          current: 4,
          total: 4,
          unit: "页",
        }),
        makeChapterTask({
          id: "obj:1",
          kind: "objective",
          title: "变量练习",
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
      id: 2,
      title: "第二章：街灯与分支",
      order_index: 2,
      completed: false,
      chapter_cleared: false,
      earned_stars: 2,
      threshold_stars: 4,
      total_max_stars: 6,
      boss_unlocked: false,
      tasks: [
        makeChapterTask({
          id: "read:2",
          kind: "reading",
          title: "条件判断课件",
          required: true,
          stars: 0,
          completed: false,
          current: 1,
          total: 4,
          unit: "页",
        }),
        makeChapterTask({
          id: "obj:2",
          kind: "objective",
          title: "分支练习",
          required: true,
          stars: 2,
          completed: true,
          current: 2,
          total: 3,
          unit: "题",
        }),
      ],
    }),
    makeTaskChapter({
      id: 3,
      title: "第三章：背包与容器",
      order_index: 3,
      completed: false,
      chapter_cleared: false,
      earned_stars: 0,
      threshold_stars: 4,
      total_max_stars: 6,
      boss_unlocked: false,
      tasks: [
        makeChapterTask({
          id: "read:3",
          kind: "reading",
          title: "列表课件",
          required: true,
          stars: 0,
          completed: false,
          current: 0,
          total: 3,
          unit: "页",
        }),
      ],
    }),
  ];
  const wrapper = mount(ClassroomPanel, { global: { plugins: [pinia] } });
  return { wrapper, session };
}

async function select(wrapper: VueWrapper, name: string) {
  const button = wrapper.findAll(".town-directory-item").find((item) => item.text() === name);
  expect(button).toBeDefined();
  await button!.trigger("click");
}

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  document.body.innerHTML = "";
});

describe("classroom workspace", () => {
  it("shows current class details, overall star/chapter progress, guidance and chapter overview cards", async () => {
    const { wrapper, session } = mountPanel();
    const openSpy = vi.spyOn(session, "open");

    expect(wrapper.findAll("h2")).toHaveLength(0);
    expect(wrapper.get(".current-classroom h3").text()).toBe("入门班");
    expect(wrapper.text()).toContain("授课教师：林老师");
    expect(wrapper.text()).toContain("课程：Python 基础课");
    expect(wrapper.text()).toContain("学习者：测试居民");
    expect(wrapper.text()).toContain("3 章已开放 · 1 章已完成");
    expect(wrapper.text()).toContain("累计星数 8 / 18 ★");
    expect(wrapper.get(".classroom-next-goal").text()).toContain("馆长在图书馆等你，读课件可拿星");
    expect(wrapper.text()).not.toContain("掌握率");

    const chapterCards = wrapper.findAll(".classroom-chapter-card");
    expect(chapterCards).toHaveLength(3);
    expect(chapterCards[0]!.text()).toContain("已通关");
    expect(chapterCards[0]!.text()).toContain("门槛 6 / 4 ★");
    expect(chapterCards[0]!.text()).not.toContain("(+2)");
    expect(chapterCards[1]!.text()).toContain("当前所在");
    expect(chapterCards[1]!.text()).toContain("门槛 2 / 4 ★");
    expect(chapterCards[2]!.text()).toContain("未解锁");

    await wrapper.get(".classroom-journal-btn").trigger("click");
    expect(openSpy).toHaveBeenCalledWith({ kind: "journal", chapter_id: 2 });

    await chapterCards[1]!.trigger("click");
    expect(openSpy).toHaveBeenLastCalledWith({ kind: "journal", chapter_id: 2 });
    await chapterCards[0]!.trigger("click");
    expect(openSpy).toHaveBeenLastCalledWith({ kind: "journal", chapter_id: 1 });
    expect(session.trackedQuest).toBe("");
    openSpy.mockClear();
    expect(chapterCards[2]!.attributes("disabled")).toBeDefined();
    await chapterCards[2]!.trigger("click");
    expect(openSpy).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("shows empty state when no classroom is selected and lets student jump to switch or join", async () => {
    const { wrapper } = mountPanel({ noCurrentClass: true });
    expect(wrapper.get(".classroom-no-current").text()).toContain("尚未选择班级");
    await wrapper.findAll(".classroom-actions button")[0]!.trigger("click");
    expect(wrapper.find(".classroom-switch").exists()).toBe(true);
    wrapper.unmount();
  });

  it("renders switch view as chapter-style cards with add-classroom guide card and switches cleanly", async () => {
    const { wrapper, session } = mountPanel();
    const switchClassroom = vi.spyOn(session, "switchClassroom").mockImplementation(async (id) => {
      session.classroomId = id;
      return true;
    });
    await select(wrapper, "切换班级");

    const cards = wrapper.findAll("article.classroom-card");
    expect(cards).toHaveLength(2);
    expect(cards[0]!.classes()).toContain("is-current");
    expect(cards[0]!.text()).toContain("当前所在");
    expect(cards[0]!.text()).toContain("Python 基础课");
    expect(cards[0]!.text()).toContain("林老师");
    expect(cards[0]!.get("button").attributes("disabled")).toBeDefined();

    expect(cards[1]!.text()).toContain("已加入");
    expect(cards[1]!.text()).toContain("Python 进阶课");
    expect(cards[1]!.text()).toContain("陈老师");
    expect(wrapper.find(".classroom-card--add").exists()).toBe(true);

    await wrapper.get('[aria-label="切换到：进阶班"]').trigger("click");
    await flushPromises();
    expect(switchClassroom).toHaveBeenCalledOnce();
    expect(switchClassroom).toHaveBeenCalledWith(3);
    expect(session.workspace).toEqual({ kind: "classroom" });
    expect(wrapper.get(".current-classroom h3").text()).toBe("进阶班");
    expect(wrapper.get('[role="status"]').text()).toContain("已切换到进阶班");
    wrapper.unmount();
  });

  it("navigates to join view from the dashed add-classroom card in switch grid", async () => {
    const { wrapper } = mountPanel();
    await select(wrapper, "切换班级");
    await wrapper.get(".classroom-card--add").trigger("click");
    expect(wrapper.find("#classroom-join-code").exists()).toBe(true);
    wrapper.unmount();
  });

  it("retains the selected class when switching fails and allows retry", async () => {
    const { wrapper, session } = mountPanel();
    vi.spyOn(session, "switchClassroom").mockRejectedValue(new Error("班级暂时无法载入"));
    await select(wrapper, "切换班级");
    await wrapper.get('[aria-label="切换到：进阶班"]').trigger("click");
    await flushPromises();
    expect(session.classroomId).toBe(2);
    expect(wrapper.get('[role="alert"]').text()).toBe("班级暂时无法载入");
    expect(wrapper.get('[aria-label="切换到：进阶班"]').attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  it("keeps the switched classroom and retries a failed chapter-progress load", async () => {
    const { wrapper, session } = mountPanel();
    vi.spyOn(session, "switchClassroom").mockImplementation(async id => {
      session.classroomId = id;
      throw new Error("章节进度载入失败");
    });
    const refresh = vi.spyOn(session, "refreshTasks").mockImplementation(async () => {
      session.tasksLoaded = true;
    });
    await select(wrapper, "切换班级");
    await wrapper.get('[aria-label="切换到：进阶班"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".current-classroom h3").text()).toBe("进阶班");
    expect(wrapper.text()).not.toContain("老师尚未开放");
    expect(wrapper.get('[role="alert"]').text()).toBe("章节进度载入失败");
    await wrapper.get(".town-empty button").trigger("click");
    await flushPromises();
    expect(refresh).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain("老师尚未开放");
    wrapper.unmount();
  });

  it("does not announce a superseded switch as successful", async () => {
    const { wrapper, session } = mountPanel();
    vi.spyOn(session, "switchClassroom").mockResolvedValue(false);
    await select(wrapper, "切换班级");
    await wrapper.get('[aria-label="切换到：进阶班"]').trigger("click");
    await flushPromises();
    expect(session.classroomId).toBe(2);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.get('[aria-label="切换到：进阶班"]').attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  it("joins and refreshes membership without forcing a classroom switch", async () => {
    const { wrapper, session } = mountPanel();
    const post = vi.spyOn(api, "post").mockResolvedValue({ ok: true });
    const load = vi.spyOn(session, "load").mockImplementation(async () => {
      session.classes.push({
        id: 4,
        name: "新班级",
        course_name: "算法导论",
        teacher_id: 12,
        teacher_name: "新老师",
      });
    });
    await select(wrapper, "加入班级");
    await wrapper.get("#classroom-join-code").setValue("  code-from-teacher  ");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith("/classrooms/join", { join_code: "code-from-teacher" });
    expect(load).toHaveBeenCalledOnce();
    expect(session.classroomId).toBe(2);
    expect(wrapper.find('[aria-label="切换到：新班级"]').exists()).toBe(true);
    expect(wrapper.get('[role="status"]').text()).toContain("可以在列表中选择切换");
    wrapper.unmount();
  });

  it("displays real error message when joining a classroom fails", async () => {
    const { wrapper } = mountPanel();
    vi.spyOn(api, "post").mockRejectedValue(new Error("加入码无效或已停用"));
    await select(wrapper, "加入班级");
    await wrapper.get("#classroom-join-code").setValue("BAD-CODE");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe("加入码无效或已停用");
    wrapper.unmount();
  });

  it("does not reload a different account after an old join request completes", async () => {
    const { wrapper, session } = mountPanel();
    let resolve!: (value: unknown) => void;
    vi.spyOn(api, "post").mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const load = vi.spyOn(session, "load");
    await select(wrapper, "加入班级");
    await wrapper.get("#classroom-join-code").setValue("old-account-code");
    await wrapper.get("form").trigger("submit");
    session.user = { id: 9, name: "另一居民", student_id: "193802344597316", role: "student" };
    resolve({ ok: true });
    await flushPromises();
    expect(load).not.toHaveBeenCalled();
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("restricts town_preview accounts to the current classroom section only", () => {
    const { wrapper } = mountPanel({ townPreview: true, noCurrentClass: true });
    const navItems = wrapper.findAll(".town-directory-item");
    expect(wrapper.find(".classroom-actions button").exists()).toBe(false);
    expect(navItems.map((item) => item.text())).toEqual(["当前班级"]);
    wrapper.unmount();
  });
});
