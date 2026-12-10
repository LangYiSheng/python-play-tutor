import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Teaching } from "../src/pages/teaching";
import { api } from "../src/lib/api";
import type { ChapterRelease } from "../src/lib/chapter-release";

afterEach(() => vi.restoreAllMocks());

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
  fireEvent.change(screen.getByLabelText("开放时间"), { target: { value: "2099-02-03T10:30" } });
  await user.click(screen.getByRole("button", { name: "保存安排" }));
  await waitFor(() => expect(put).toHaveBeenCalledWith("/teacher/classrooms/11/releases/7",
    { status: "published", opens_at: expect.stringMatching(/^2099-/) }));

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
