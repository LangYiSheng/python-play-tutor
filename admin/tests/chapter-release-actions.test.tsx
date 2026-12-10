import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChapterStudioPage } from "../src/features/chapter-studio/chapter-studio-page";
import { Teaching } from "../src/pages/teaching";
import { api } from "../src/lib/api";
import type { ChapterRelease } from "../src/lib/chapter-release";
import { render } from "./render-with-toasts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("schedules, confirms before opening an incomplete chapter, and pauses the classroom chapter", async () => {
  const user = userEvent.setup();
  let releases: ChapterRelease[] = [];
  vi.spyOn(api, "get").mockImplementation(async (path) => path.endsWith("/releases")
    ? releases : { chapters: [{ id: 7, title: "数据结构" }] });
  const put = vi.spyOn(api, "put").mockImplementation(async (_path, body) => {
    releases = [{ chapter_id: 7, ...body as Pick<ChapterRelease, "opens_at" | "status"> }];
    return {};
  });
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
});

it("aligns required counts with courseware + practices and publishes ready chapters directly", async () => {
  const user = userEvent.setup();
  let releases: ChapterRelease[] = [];
  vi.spyOn(api, "get").mockImplementation(async (path) => {
    if (path.endsWith("/releases")) return releases;
    if (path.includes("/catalog")) {
      return {
        chapters: [{ id: 1, title: "第一章：Python 入门", order_index: 1, owner_id: 1, boss_star_threshold: null }],
        knowledge_points: [],
        activities: [
          { id: "p1", chapter_id: 1, title: "随堂练习", kind: "practice", required: true, published: true, npc_key: null, assistant_allowed: true, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
          { id: "a1", chapter_id: 1, title: "章末测验", kind: "assessment", required: true, published: true, npc_key: null, assistant_allowed: false, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
        ],
        npcs: [],
      };
    }
    if (path.includes("/materials")) {
      return [{ id: 101, title: "第1讲课件.pptx", kind: "presentation", status: "ready", chapter_ids: [1], owner_id: 1 }];
    }
    if (path.includes("/videos")) {
      return {
        items: [{ material_id: 101, total_pages: 10, accepted_pages: 10, playable_pages: 10, inserted_exercise_count: 2 }],
      };
    }
    if (path.includes("/material-tasks")) {
      return {
        items: [{ material_id: 101, title: "第1讲课件.pptx", kind: "presentation", task_role: "required", rule: {}, order_index: 0 }],
      };
    }
    return [];
  });
  const put = vi.spyOn(api, "put").mockImplementation(async (_path, body) => {
    releases = [{ chapter_id: 1, ...body as Pick<ChapterRelease, "opens_at" | "status"> }];
    return {};
  });

  render(<Teaching classroomId={11} courseId={10} />);

  expect(await screen.findByText(/必做 2（课件 1 · 练习 1）/)).toBeVisible();
  expect(screen.getByText(/测验 1/)).toBeVisible();
  expect(screen.getByText(/门槛 4★/)).toBeVisible();
  expect(screen.getByText("备课已就绪（6/6）")).toBeVisible();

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
    if (url.pathname.endsWith("/releases")) return jsonResp(releasesData);
    if (url.pathname.endsWith("/catalog")) return jsonResp(catalogData);
    if (url.pathname.endsWith("/materials")) return jsonResp(materialsData);
    if (url.pathname.endsWith("/course-studio/videos")) return jsonResp(videosData);
    if (url.pathname.endsWith("/material-tasks")) return jsonResp({ items: [] });
    if (url.pathname.endsWith("/course-studio/knowledge")) return jsonResp({ chapters: [] });
    if (url.pathname.endsWith("/course-graph/tasks")) return jsonResp([]);
    if (url.pathname.endsWith("/course-studio/jobs")) return jsonResp({ jobs: [] });
    if (url.pathname.endsWith("/content-review/summary")) return jsonResp({ material_count: 0, question_count: 0 });
    return jsonResp({});
  });

  // 1) 备课与章节: Chapter 1 -> 83% (only missing 测验); Chapter 2 -> 17% (5 missing items)
  const studioView = render(
    <ChapterStudioPage courseId={10} classrooms={classrooms} defaultClassroomId={11} />,
  );
  const prepStrip = await screen.findByRole("region", { name: "本章备课度" });
  expect(within(prepStrip).getByText("83%")).toBeVisible();
  expect(within(prepStrip).getByText("本章尚未创建测验")).toBeVisible();
  const navRail = screen.getByRole("complementary", { name: "章节目录" });
  expect(within(navRail).getByText("83%")).toBeVisible();
  expect(within(navRail).getByText("17%")).toBeVisible();
  studioView.unmount();

  // 2) 章节安排 rows & 开放确认弹窗: exact same 83% & 17% and identical missing items
  render(<Teaching classroomId={11} courseId={10} />);
  expect(await screen.findByText("备课 83%")).toBeVisible();
  expect(screen.getByText(/待补：缺测验/)).toBeVisible();
  expect(screen.getByText("备课 17%")).toBeVisible();

  const ch2Row = screen.getByText("第二章：数据结构").closest("tr") as HTMLElement;
  await user.click(within(ch2Row).getByRole("button", { name: "立即开放" }));

  const confirmDialog = await screen.findByRole("dialog", { name: /确认提前开放本章/ });
  expect(within(confirmDialog).getByText(/当前备课完成度 17%（1\/6），仍有 5 项内容未备齐/)).toBeVisible();
  expect(within(confirmDialog).getByText(/「第2讲\.pptx」尚未一键梳理/)).toBeVisible();
  expect(within(confirmDialog).getByText(/「第2讲\.pptx」尚未生成配音/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未配置随堂测试/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未创建练习/)).toBeVisible();
  expect(within(confirmDialog).getByText(/本章尚未创建测验/)).toBeVisible();
});

it("keeps accurate todo counts on multi-deck chapters without dedup loss, aligns no-deck math (1+5=6), and constrains narrow columns without orphan dots", async () => {
  const user = userEvent.setup();
  vi.spyOn(api, "get").mockImplementation(async (path) => {
    if (path.endsWith("/releases")) return [];
    if (path.includes("/catalog")) {
      return {
        chapters: [
          { id: 2, title: "第二章：数据结构与高阶容器综合应用实战", order_index: 2, owner_id: 1, boss_star_threshold: null },
          { id: 4, title: "第四章：无课件章节", order_index: 4, owner_id: 1, boss_star_threshold: null },
        ],
        knowledge_points: [],
        activities: [
          { id: "p2", chapter_id: 2, title: "二章练习", kind: "practice", required: true, published: true, npc_key: null, assistant_allowed: true, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
          { id: "p4", chapter_id: 4, title: "四章练习", kind: "practice", required: true, published: true, npc_key: null, assistant_allowed: true, knowledge_point_ids: [], question_ids: [], owner_id: 1 },
        ],
        npcs: [],
      };
    }
    if (path.includes("/materials")) {
      return [
        { id: 201, title: "2-1列表.pptx", kind: "presentation", status: "ready", chapter_ids: [2], owner_id: 1 },
        { id: 202, title: "2-2字典.pptx", kind: "presentation", status: "ready", chapter_ids: [2], owner_id: 1 },
      ];
    }
    if (path.includes("/videos")) {
      return {
        items: [
          { material_id: 201, total_pages: 6, accepted_pages: 6, playable_pages: 0, inserted_exercise_count: 0 },
          { material_id: 202, total_pages: 8, accepted_pages: 4, playable_pages: 0, inserted_exercise_count: 0 },
        ],
      };
    }
    if (path.includes("/material-tasks")) return { items: [] };
    return [];
  });

  render(<Teaching classroomId={11} courseId={9} />);

  // Column width constraints for 1280x800 narrow layout
  expect(await screen.findByRole("columnheader", { name: "章节" })).toHaveClass("max-w-[210px]");
  expect(screen.getByRole("columnheader", { name: "内容摘要" })).toHaveClass("min-w-[220px]");

  // Chapter 2 (2 decks): 5 actual todos (讲稿待审 + 配音未完×2 + 未配随堂测 + 缺测验) -> displays 等 5 项 (NOT 等 4 项), no leading "· 待补"
  const ch2Row = screen.getByText("第二章：数据结构与高阶容器综合应用实战").closest("tr") as HTMLElement;
  expect(await within(ch2Row).findByText(/待补：.*等 5 项/)).toBeVisible();
  expect(within(ch2Row).queryByText(/等 4 项/)).not.toBeInTheDocument();
  expect(within(ch2Row).queryByText(/^·\s*待补/)).not.toBeInTheDocument();

  // Chapter 4 (0 decks + 1 published practice): 1/6 = 17% and 5 todos -> 1 + 5 = 6
  const ch4Row = screen.getByText("第四章：无课件章节").closest("tr") as HTMLElement;
  expect(within(ch4Row).getByText("备课 17%")).toBeVisible();
  expect(within(ch4Row).getByText(/待补：.*等 5 项/)).toBeVisible();
  await user.click(within(ch4Row).getByRole("button", { name: "立即开放" }));

  const ch4Dialog = await screen.findByRole("dialog", { name: /确认提前开放本章/ });
  expect(within(ch4Dialog).getByText(/当前备课完成度 17%（1\/6），仍有 5 项内容未备齐/)).toBeVisible();
  expect(within(ch4Dialog).getByText(/尚未导入本章 PPT \/ PDF 课件/)).toBeVisible();
  expect(within(ch4Dialog).getByText(/尚未一键梳理讲稿（需先导入课件）/)).toBeVisible();
  expect(within(ch4Dialog).getByText(/尚未生成逐页配音（需先导入课件）/)).toBeVisible();
  expect(within(ch4Dialog).getByText(/尚未配置随堂测试（需先导入课件）/)).toBeVisible();
  expect(within(ch4Dialog).getByText(/本章尚未创建测验/)).toBeVisible();
});
