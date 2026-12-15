import { readiness, teachingChapter, teachingTodo } from "./preparation-fixture";
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChapterStudioPage } from "../src/features/chapter-studio/chapter-studio-page";
import { Teaching } from "../src/pages/teaching";
import { api } from "../src/lib/api";
import type { ChapterRelease } from "../src/lib/chapter-release";
import { render } from "./render-with-toasts";

const waitingTodos = ["未梳理讲稿", "配音未完", "未配随堂测"].map((label) => teachingTodo(label, undefined, true));
const teachingPath = "/teacher/courses/10/preparation-summary?view=teaching";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("schedules, confirms before opening an incomplete chapter, and pauses the classroom chapter", async () => {
  const user = userEvent.setup();
  const get = vi.spyOn(api, "get").mockResolvedValue({
    chapters: [teachingChapter(7, "数据结构", "000000", [
      teachingTodo("缺课件"), ...waitingTodos, teachingTodo("缺练习"), teachingTodo("缺测验"),
    ])],
    releases_by_classroom: { 11: [] },
  });
  const put = vi.spyOn(api, "put").mockImplementation(async (_path, body) => ({
    chapter_id: 7, ...body as Pick<ChapterRelease, "opens_at" | "status">,
  }));
  render(<Teaching classroomId={11} courseId={10} />);
  expect(await screen.findByText(/备课 0%/)).toBeVisible();
  expect(screen.getByText(/缺课件/)).toBeVisible();

  await user.click(await screen.findByRole("button", { name: "设置定时" }));
  const scheduleDialog = await screen.findByRole("dialog", { name: "设置定时开放" });
  expect(within(scheduleDialog).getByText(/北京时间（UTC\+8）/)).toBeVisible();
  expect(within(scheduleDialog).queryByText(/Asia\/Shanghai/)).not.toBeInTheDocument();
  const saveScheduleBtn = within(scheduleDialog).getByRole("button", { name: "保存安排" });
  expect(saveScheduleBtn).toBeDisabled();
  fireEvent.change(screen.getByLabelText("开放时间"), { target: { value: "2099-02-03T10:30" } });
  expect(saveScheduleBtn).toBeEnabled();
  await user.click(saveScheduleBtn);
  await waitFor(() => expect(put).toHaveBeenCalledWith("/teacher/classrooms/11/releases/7",
    { status: "published", opens_at: expect.stringMatching(/^2099-/) }));

  // Re-opening scheduled dialog with unchanged timestamp keeps 保存安排 disabled until modified
  await user.click(await screen.findByRole("button", { name: "设置定时" }));
  const reopenDialog = await screen.findByRole("dialog", { name: "设置定时开放" });
  expect(within(reopenDialog).getByRole("button", { name: "保存安排" })).toBeDisabled();
  await user.click(within(reopenDialog).getByRole("button", { name: "取消" }));

  const openBtn = await screen.findByRole("button", { name: "立即开放" });
  expect(openBtn).toHaveAttribute("title", expect.stringContaining("未备齐"));
  await user.click(openBtn);

  const confirmDialog = await screen.findByRole("dialog", { name: /确认提前开放本章/ });
  expect(within(confirmDialog).getByText(/尚未导入本章 PPT \/ PDF 课件/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未创建练习/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未创建测验/)).toBeVisible();
  await user.click(within(confirmDialog).getByRole("button", { name: "仍然立即开放" }));

  const pause = await screen.findByRole("button", { name: "暂停开放" });
  expect(screen.queryByRole("button", { name: "设置定时" })).not.toBeInTheDocument();
  expect(put).toHaveBeenLastCalledWith("/teacher/classrooms/11/releases/7", { status: "published", opens_at: null });
  await user.click(pause);
  expect(await screen.findByRole("button", { name: "立即开放" })).toBeVisible();
  expect(put).toHaveBeenLastCalledWith("/teacher/classrooms/11/releases/7", { status: "paused", opens_at: null });
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0][0]).toBe(teachingPath);
});

it("aligns required counts with courseware + practices and publishes ready chapters directly", async () => {
  const user = userEvent.setup();
  vi.spyOn(api, "get").mockResolvedValue({
    chapters: [teachingChapter(1, "第一章：Python 入门")],
    releases_by_classroom: { 11: [] },
  });
  const put = vi.spyOn(api, "put").mockResolvedValue({ chapter_id: 1, status: "published", opens_at: null });

  render(<Teaching classroomId={11} courseId={10} />);

  expect(await screen.findByText(/必做 2（课件 1 · 练习 1）/)).toBeVisible();
  expect(screen.getByText(/测验 1/)).toBeVisible();
  expect(screen.getByText(/门槛 4★/)).toBeVisible();
  expect(screen.getByText("备课已就绪（6/6 类准备）")).toBeVisible();

  const openBtn = screen.getByRole("button", { name: "立即开放" });
  expect(openBtn).not.toHaveAttribute("title");
  await user.click(openBtn);
  expect(screen.queryByRole("dialog", { name: /确认提前开放本章/ })).not.toBeInTheDocument();
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/teacher/classrooms/11/releases/1", { status: "published", opens_at: null }),
  );
});

it("displays identical prep percentages and missing items across 备课与章节, 章节安排 rows, and 开放确认弹窗", async () => {
  const user = userEvent.setup();
  const classrooms = [
    { id: 11, course_id: 10, name: "计科 1 班", teacher_id: 1, join_code: "CLS11", status: "active" as const },
  ];
  const catalogData = {
    id: 10,
    name: "Python 程序设计",
    chapters: [
      { id: 1, title: "第一章：Python 简介", order_index: 1, owner_id: 1, boss_star_threshold: null },
      { id: 2, title: "第二章：数据结构", order_index: 2, owner_id: 1, boss_star_threshold: null },
    ],
    knowledge_points: [],
    activities: [
      {
        id: "p1",
        chapter_id: 1,
        title: "第一章练习",
        kind: "practice" as const,
        required: true,
        published: true,
        npc_key: null,
        assistant_allowed: true,
        knowledge_point_ids: [],
        question_ids: ["q1"],
        owner_id: 1,
      },
    ],
    npcs: [],
  };
  const materialsData = [
    { id: 101, title: "第1讲.pptx", kind: "presentation", status: "ready", chapter_ids: [1], owner_id: 1 },
    { id: 102, title: "第2讲.pptx", kind: "presentation", status: "ready", chapter_ids: [2], owner_id: 1 },
  ];
  const videosData = {
    ffmpeg_available: true,
    chapters: [],
    items: [
      {
        material_id: 101,
        title: "第1讲.pptx",
        kind: "presentation",
        source_type: "narrated_deck",
        status: "ready",
        chapter_ids: [1],
        total_pages: 10,
        accepted_pages: 10,
        playable_pages: 10,
        inserted_exercise_count: 2,
        estimated_seconds: 120,
        size_bytes: 0,
        export: null,
        active_job: null,
        media_url: null,
      },
      {
        material_id: 102,
        title: "第2讲.pptx",
        kind: "presentation",
        source_type: "narrated_deck",
        status: "ready",
        chapter_ids: [2],
        total_pages: 8,
        accepted_pages: 0,
        playable_pages: 0,
        inserted_exercise_count: 0,
        estimated_seconds: 0,
        size_bytes: 0,
        export: null,
        active_job: null,
        media_url: null,
      },
    ],
  };
  const releasesData: ChapterRelease[] = [
    { chapter_id: 1, status: "published", opens_at: null },
  ];

  const jsonResp = (data: unknown) =>
    new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.searchParams.get("view") === "teaching" && url.pathname.endsWith("/preparation-summary")) {
      return jsonResp({ releases_by_classroom: { 11: releasesData }, chapters: [
        teachingChapter(1, catalogData.chapters[0].title, "111110", [teachingTodo("缺测验")]),
        teachingChapter(2, catalogData.chapters[1].title, "100000", [
          ...["未梳理讲稿", "配音未完", "未配随堂测"].map((label) => teachingTodo(label, materialsData[1])),
          teachingTodo("缺练习"), teachingTodo("缺测验"),
        ]),
      ] });
    }
    if (url.pathname.endsWith("/releases")) return jsonResp(releasesData);
    if (url.pathname.endsWith("/catalog")) return jsonResp(catalogData);
    if (url.pathname.endsWith("/materials")) return jsonResp(materialsData);
    if (url.searchParams.get("view") === "chapters" && url.pathname.endsWith("/preparation-summary")) {
      return jsonResp({ chapters: [readiness(1, "111110"), readiness(2, "100000")], videos: videosData.items,
        releases_by_classroom: { 11: releasesData }, material_tasks_by_chapter: {} });
    }
    if (url.pathname.endsWith("/material-tasks")) return jsonResp({ items: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return jsonResp({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return jsonResp([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return jsonResp({ jobs: [] });
    if (url.pathname.endsWith("/content-review/summary")) return jsonResp({ material_count: 0, question_count: 0 });
    return jsonResp({});
  });

  // 1) 备课与章节: Chapter 1 -> 5/6 就绪 · 83%; Chapter 2 -> 1/6 就绪 · 17% (6-segment capsule bar in nav rail)
  const studioView = render(
    <ChapterStudioPage courseId={10} classrooms={classrooms} defaultClassroomId={11} />,
  );
  const prepStrip = await screen.findByRole("region", { name: "本章备课度" });
  expect(within(prepStrip).getByText("5/6 就绪")).toBeVisible();
  expect(within(prepStrip).getByText("83%")).toBeVisible();
  expect(prepStrip).not.toHaveTextContent(/还差 1 项/);
  const checks = within(prepStrip).getByRole("list", { name: "6 项备课检查清单" });
  expect(checks.querySelector('[data-prep-segment="assessment"]')).toHaveAttribute("data-segment-done", "false");
  expect(within(prepStrip).queryByText(/已完成 5\/6 类准备/)).not.toBeInTheDocument();
  expect(within(prepStrip).getByText("本章尚未创建测验")).toBeVisible();
  const singleCallout = prepStrip.querySelector('[data-prep-todo-callout="single"]') as HTMLElement;
  expect(singleCallout).not.toBeNull();
  expect(singleCallout.className).toContain("bg-card");
  expect(singleCallout.className).toContain("border-l-amber-600/75");
  expect(singleCallout.className).not.toContain("#FAF4EC");
  const singleCta = within(singleCallout).getByRole("button", { name: "新建测验" });
  expect(singleCta).toHaveAttribute("data-prep-cta", "primary");
  expect(singleCta.className).toContain("bg-foreground");
  expect(singleCta.querySelectorAll("svg")).toHaveLength(1);
  await user.click(within(checks).getByRole("button", { name: "定位待办：章末测验" }));
  await waitFor(() => expect(singleCta).toHaveFocus());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  const navRail = screen.getByRole("complementary", { name: "章节目录" });
  const railBars = within(navRail).getAllByRole("progressbar");
  expect(railBars).toHaveLength(2);
  expect(railBars[0]).toHaveAttribute("aria-valuenow", "5");
  expect(railBars[0]).toHaveAttribute("aria-label", expect.stringContaining("5/6 就绪（83%）"));
  expect(railBars[1]).toHaveAttribute("aria-valuenow", "1");
  expect(railBars[1]).toHaveAttribute("aria-label", expect.stringContaining("1/6 就绪（17%）"));
  // 1/6 done rail bar: 1 pine-green 3px segment + 5 light-gray empty slot 3px segments (no orange/terracotta)
  const ch2DoneSegs = railBars[1].querySelectorAll('[data-segment-done="true"]');
  const ch2PendingSegs = railBars[1].querySelectorAll('[data-segment-done="false"]');
  expect(ch2DoneSegs).toHaveLength(1);
  expect(ch2PendingSegs).toHaveLength(5);
  expect(ch2DoneSegs[0].className).toContain("h-[3px]");
  expect(ch2DoneSegs[0].className).toContain("bg-[#3B7A57]");
  expect(ch2PendingSegs[0].className).toContain("h-[3px]");
  expect(ch2PendingSegs[0].className).toContain("bg-muted-foreground/18");
  expect(ch2PendingSegs[0].className).not.toContain("#BE5A32");
  expect(within(navRail).queryByText(/课件 \d+ · 练习 \d+ · 测验 \d+/)).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "章节地图与各班安排" })).not.toBeInTheDocument();
  studioView.unmount();

  // 2) 章节安排 rows & 开放确认弹窗: exact same 83% (5/6) & 17% (1/6) and identical missing items
  render(<Teaching classroomId={11} courseId={10} />);
  expect(await screen.findByText("备课 83%（5/6 类准备）· 1 项待办")).toBeVisible();
  expect(screen.getByText(/待补：缺测验/)).toBeVisible();
  expect(screen.getByText("备课 17%（1/6 类准备）· 5 项待办")).toBeVisible();

  const ch2Row = screen.getByText("第二章：数据结构").closest("tr") as HTMLElement;
  await user.click(within(ch2Row).getByRole("button", { name: "立即开放" }));

  const confirmDialog = await screen.findByRole("dialog", { name: /确认提前开放本章/ });
  expect(
    within(confirmDialog).getByText(/当前备课完成度 17%（已完成 1\/6 类准备），仍有 5 项待办未完成/),
  ).toBeVisible();
  const deckGroup = confirmDialog.querySelector('[data-prep-group="deck"]') as HTMLElement;
  expect(deckGroup).not.toBeNull();
  expect(within(deckGroup).getByText("第2讲.pptx")).toBeVisible();
  expect(within(deckGroup).getByText("3 项待办")).toBeVisible();
  expect(within(deckGroup).getByText(/尚未一键梳理/)).toBeVisible();
  expect(within(deckGroup).getByText(/尚未生成配音/)).toBeVisible();
  expect(within(deckGroup).getByText(/尚未配置随堂测试/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未创建练习/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未创建测验/)).toBeVisible();
});

it("clarifies units on multi-deck (50% = 3/6 类准备 · 5 项待办) & no-deck chapters, groups todos by deck / 上传课件后可处理, and stays consistent across all three views", async () => {
  const user = userEvent.setup();
  const classrooms = [
    { id: 11, course_id: 9, name: "计科 1 班", teacher_id: 1, join_code: "CLS11", status: "active" as const },
  ];
  const catalogData = {
    id: 9,
    name: "Python 程序设计",
    chapters: [
      { id: 2, title: "第二章：数据结构与高阶容器综合应用实战", order_index: 2, owner_id: 1, boss_star_threshold: null },
      { id: 4, title: "第四章：无课件章节", order_index: 4, owner_id: 1, boss_star_threshold: null },
    ],
    knowledge_points: [],
    activities: [
      { id: "p2", chapter_id: 2, title: "二章练习", kind: "practice" as const, required: true, published: true, npc_key: null, assistant_allowed: true, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
      { id: "a2", chapter_id: 2, title: "二章测验", kind: "assessment" as const, required: true, published: true, npc_key: null, assistant_allowed: false, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
      { id: "p4", chapter_id: 4, title: "四章练习", kind: "practice" as const, required: true, published: true, npc_key: null, assistant_allowed: true, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
    ],
    npcs: [],
  };
  const materialsData = [
    { id: 201, title: "2-1列表.pptx", kind: "presentation", status: "ready", chapter_ids: [2], owner_id: 1 },
    { id: 202, title: "2-2字典.pptx", kind: "presentation", status: "ready", chapter_ids: [2], owner_id: 1 },
  ];
  const videosData = {
    ffmpeg_available: true,
    chapters: [],
    items: [
      { material_id: 201, title: "2-1列表.pptx", kind: "presentation", source_type: "narrated_deck", status: "ready", chapter_ids: [2], total_pages: 6, accepted_pages: 0, playable_pages: 0, inserted_exercise_count: 0, estimated_seconds: 0, size_bytes: 0, export: null, active_job: null, media_url: null },
      { material_id: 202, title: "2-2字典.pptx", kind: "presentation", source_type: "narrated_deck", status: "ready", chapter_ids: [2], total_pages: 8, accepted_pages: 4, playable_pages: 0, inserted_exercise_count: 0, estimated_seconds: 0, size_bytes: 0, export: null, active_job: null, media_url: null },
    ],
  };

  const jsonResp = (data: unknown) =>
    new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  vi.stubGlobal("fetch", async (path: string) => {
    const url = new URL(path, location.origin);
    if (url.searchParams.get("view") === "teaching" && url.pathname.endsWith("/preparation-summary")) {
      return jsonResp({ releases_by_classroom: { 11: [] }, chapters: [
        teachingChapter(2, catalogData.chapters[0].title, "100011", [
          teachingTodo("未梳理讲稿", materialsData[0]), teachingTodo("配音未完", materialsData[0]),
          teachingTodo("讲稿待审", materialsData[1]), teachingTodo("配音未完", materialsData[1]),
          teachingTodo("未配随堂测", materialsData[0]),
        ]),
        teachingChapter(4, catalogData.chapters[1].title, "000010", [
          teachingTodo("缺课件"), ...waitingTodos, teachingTodo("缺测验"),
        ]),
      ] });
    }
    if (url.pathname.endsWith("/releases")) return jsonResp([]);
    if (url.pathname.endsWith("/catalog")) return jsonResp(catalogData);
    if (url.pathname.endsWith("/materials")) return jsonResp(materialsData);
    if (url.searchParams.get("view") === "chapters" && url.pathname.endsWith("/preparation-summary")) {
      return jsonResp({ chapters: [readiness(2, "100011", 5), readiness(4, "000010")], videos: videosData.items,
        releases_by_classroom: { 11: [] }, material_tasks_by_chapter: {} });
    }
    if (url.pathname.endsWith("/material-tasks")) return jsonResp({ items: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return jsonResp({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return jsonResp([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return jsonResp({ jobs: [] });
    if (url.pathname.endsWith("/content-review/summary")) return jsonResp({ material_count: 0, question_count: 0 });
    return jsonResp({});
  });

  // 1) ChapterStudioPage (备课与章节): multi-deck 50% grouped by courseware name, then switch to no-deck ch4
  const studioView = render(
    <ChapterStudioPage courseId={9} classrooms={classrooms} defaultClassroomId={11} />,
  );
  const studioPrep = await screen.findByRole("region", { name: "本章备课度" });
  expect(within(studioPrep).getByText("3/6 就绪")).toBeVisible();
  expect(within(studioPrep).getByText("50%")).toBeVisible();
  expect(studioPrep).not.toHaveTextContent(/还差 3 项/);
  const checks = within(studioPrep).getByRole("list", { name: "6 项备课检查清单" });
  expect(checks.querySelectorAll('[data-segment-done="false"]')).toHaveLength(3);
  expect(within(studioPrep).queryByText(/已完成 3\/6 类准备/)).not.toBeInTheDocument();
  const studioDeckGroups = studioPrep.querySelectorAll('[data-prep-group="deck"]');
  expect(studioDeckGroups).toHaveLength(2);
  const groupedCallout = studioPrep.querySelector('[data-prep-todo-callout="grouped"]') as HTMLElement;
  expect(groupedCallout).not.toBeNull();
  expect(groupedCallout.className).toContain("bg-card");
  expect(groupedCallout.className).toContain("border-l-amber-600/75");
  expect(groupedCallout.className).not.toContain("#FAF4EC");
  expect(within(groupedCallout).queryByText("课件准备")).not.toBeInTheDocument();
  expect(within(groupedCallout).queryByText("练习与测验")).not.toBeInTheDocument();
  const groupedBtns = within(groupedCallout).getAllByRole("button");
  expect(groupedBtns[0]).toHaveAttribute("data-prep-cta", "primary");
  expect(groupedBtns[0].className).toContain("bg-foreground");
  expect(groupedBtns[0].querySelectorAll("svg")).toHaveLength(1);
  for (const secondaryBtn of groupedBtns.slice(1)) {
    expect(secondaryBtn).toHaveAttribute("data-prep-cta", "secondary");
    expect(secondaryBtn.className).toContain("bg-muted/35");
    expect(secondaryBtn.querySelectorAll("svg")).toHaveLength(1);
  }
  expect(within(studioDeckGroups[0] as HTMLElement).getByText("2-1列表.pptx")).toBeVisible();
  expect(within(studioDeckGroups[0] as HTMLElement).getByText("3 项待办")).toBeVisible();
  expect(within(studioDeckGroups[0] as HTMLElement).getByText("尚未一键梳理")).toBeVisible();
  expect(within(studioDeckGroups[0] as HTMLElement).getByText("尚未生成配音")).toBeVisible();
  expect(within(studioDeckGroups[0] as HTMLElement).getByText("尚未配置随堂测试")).toBeVisible();
  expect(within(studioDeckGroups[1] as HTMLElement).getByText("2-2字典.pptx")).toBeVisible();
  expect(within(studioDeckGroups[1] as HTMLElement).getByText("有 4 页讲稿待审校")).toBeVisible();
  expect(within(studioDeckGroups[1] as HTMLElement).getByText("尚未生成配音")).toBeVisible();
  const firstAudioCta = within(studioDeckGroups[0] as HTMLElement).getByRole("button", { name: "去生成配音" });
  await user.click(within(checks).getByRole("button", { name: "定位待办：语音配音" }));
  await waitFor(() => expect(firstAudioCta).toHaveFocus());

  // Switch to Chapter 4 (no deck): 17% separates 上传课件后可处理 group
  const navRail = screen.getByRole("complementary", { name: "章节目录" });
  await user.click(within(navRail).getByRole("button", { name: "第四章：无课件章节" }));
  await screen.findByRole("heading", { level: 2, name: "第四章：无课件章节" });
  const ch4StudioPrep = screen.getByRole("region", { name: "本章备课度" });
  expect(within(ch4StudioPrep).getByText("17%")).toBeVisible();
  const waitingChecks = within(ch4StudioPrep).getByRole("list", { name: "6 项备课检查清单" });
  expect(within(waitingChecks).getAllByTitle("待导入课件")).toHaveLength(3);
  expect(within(waitingChecks).queryByRole("button", { name: /讲稿梳理|语音配音|随堂测试/ })).not.toBeInTheDocument();
  expect(within(ch4StudioPrep).queryByText(/已完成 1\/6 类准备/)).not.toBeInTheDocument();
  expect(within(ch4StudioPrep).getByText("尚未导入本章 PPT / PDF 课件")).toBeVisible();
  const waitingGroup = ch4StudioPrep.querySelector('[data-prep-group="waiting-deck"]') as HTMLElement;
  expect(waitingGroup).not.toBeNull();
  expect(within(waitingGroup).getByText("上传课件后可处理")).toBeVisible();
  expect(within(waitingGroup).getByText("尚未一键梳理讲稿")).toBeVisible();
  expect(within(waitingGroup).getByText("尚未生成逐页配音")).toBeVisible();
  expect(within(waitingGroup).getByText("尚未配置随堂测试")).toBeVisible();
  const ch4ImportBtn = within(ch4StudioPrep).getByRole("button", { name: "导入课件" });
  const ch4CreateExamBtn = within(ch4StudioPrep).getByRole("button", { name: "新建测验" });
  expect(ch4ImportBtn).toHaveAttribute("data-prep-cta", "primary");
  expect(ch4CreateExamBtn).toHaveAttribute("data-prep-cta", "secondary");
  studioView.unmount();

  // 2) Teaching (章节安排 rows + 开放确认弹窗): exact same 3/6 & 1/6 units and grouped details
  render(<Teaching classroomId={11} courseId={9} />);

  // Column width constraints for 1280x800 narrow layout
  expect(await screen.findByRole("columnheader", { name: "章节" })).toHaveClass("max-w-[210px]");
  expect(screen.getByRole("columnheader", { name: "内容摘要" })).toHaveClass("min-w-[220px]");

  // Chapter 2 (2 decks): 50% (3/6 类准备) · 5 项待办, no leading orphan dot
  const ch2Row = screen.getByText("第二章：数据结构与高阶容器综合应用实战").closest("tr") as HTMLElement;
  expect(await within(ch2Row).findByText("备课 50%（3/6 类准备）· 5 项待办")).toBeVisible();
  expect(within(ch2Row).getByText(/待补：.*等 5 项/)).toBeVisible();
  expect(within(ch2Row).queryByText(/^·\s*待补/)).not.toBeInTheDocument();

  await user.click(within(ch2Row).getByRole("button", { name: "立即开放" }));
  const ch2Dialog = await screen.findByRole("dialog", { name: /确认提前开放本章/ });
  expect(
    within(ch2Dialog).getByText(/当前备课完成度 50%（已完成 3\/6 类准备），仍有 5 项待办未完成/),
  ).toBeVisible();
  const dialogDeckGroups = ch2Dialog.querySelectorAll('[data-prep-group="deck"]');
  expect(dialogDeckGroups).toHaveLength(2);
  expect(within(dialogDeckGroups[0] as HTMLElement).getByText("2-1列表.pptx")).toBeVisible();
  expect(within(dialogDeckGroups[1] as HTMLElement).getByText("2-2字典.pptx")).toBeVisible();
  await user.click(within(ch2Dialog).getByRole("button", { name: "取消" }));

  // Chapter 4 (0 decks + 1 published practice): 17% (1/6 类准备) · 5 项待办
  const ch4Row = screen.getByText("第四章：无课件章节").closest("tr") as HTMLElement;
  expect(within(ch4Row).getByText("备课 17%（1/6 类准备）· 5 项待办")).toBeVisible();
  expect(within(ch4Row).getByText(/待补：缺课件、缺测验（另 3 项上传课件后可处理）/)).toBeVisible();
  await user.click(within(ch4Row).getByRole("button", { name: "立即开放" }));

  const ch4Dialog = await screen.findByRole("dialog", { name: /确认提前开放本章/ });
  expect(
    within(ch4Dialog).getByText(/当前备课完成度 17%（已完成 1\/6 类准备），仍有 5 项待办未完成/),
  ).toBeVisible();
  expect(within(ch4Dialog).getByText(/尚未导入本章 PPT \/ PDF 课件/)).toBeVisible();
  const dialogWaitingGroup = ch4Dialog.querySelector('[data-prep-group="waiting-deck"]') as HTMLElement;
  expect(dialogWaitingGroup).not.toBeNull();
  expect(within(dialogWaitingGroup).getByText("上传课件后可处理")).toBeVisible();
  expect(within(dialogWaitingGroup).getByText(/尚未一键梳理讲稿/)).toBeVisible();
  expect(within(dialogWaitingGroup).getByText(/尚未生成逐页配音/)).toBeVisible();
  expect(within(dialogWaitingGroup).getByText(/尚未配置随堂测试/)).toBeVisible();
  expect(within(ch4Dialog).getByText(/本章尚未创建测验/)).toBeVisible();
});
