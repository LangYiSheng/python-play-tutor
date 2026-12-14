import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CourseOverview } from "@/pages/course-overview";
import { overview, readiness } from "./preparation-fixture";

function dashboard(courseId: number, revision = 0) {
  return <CourseOverview courseId={courseId} courseName={"课程 " + courseId}
    revision={revision} classroomId={1} openingTown={false} onEnterTown={vi.fn()}
    onCreateClass={vi.fn()} onOpenStudents={vi.fn()} onOpenSchedule={vi.fn()}
    onOpenAnalytics={vi.fn()} onOpenReview={vi.fn()} onOpenChapter={vi.fn()}
    pageHref={() => "/teacher/guide"} onNavigate={vi.fn()} />;
}

function prepared() {
  const rooms = Array.from({length: 12}, (_, i) => ({
    id: i + 1, name: "班级" + i, join_code: "ABC" + i, student_count: 1,
  }));
  return {
    ...overview({
      classrooms: rooms, student_count: rooms.length, chapter_count: 1, material_count: 1,
      ready_material_count: 1, narratable_material_count: 1, narration_accepted_pages: 3,
      narration_draft_pages: 0, audio_ready_pages: 3, knowledge_point_count: 5,
      ready_question_count: 12, draft_question_count: 0, published_practice_count: 1,
      published_assessment_count: 1, required_reading_count: 1, open_chapter_count: 1,
      scheduled_chapter_count: 0,
    }, [{ ...readiness(11, "111111"), title: "循环结构" }]),
    releases_by_classroom: Object.fromEntries(rooms.map(({id}) => [id, []])),
  };
}

afterEach(() => vi.unstubAllGlobals());

it("loads a 12-class overview in one call, preserves the last snapshot on failure and clears it on course change", async () => {
  const resolves: ((r: Response) => void)[] = [];
  const fetch = vi.fn(() => new Promise<Response>((resolve) => resolves.push(resolve)));
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  const page = render(dashboard(1));
  expect(screen.queryByText(/\d+ 待办/)).toBeNull();
  resolves[0](Response.json(prepared()));
  const chapter = (await screen.findByText("循环结构")).closest("button")!;
  expect(within(chapter).getByText("100%")).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(1);
  page.rerender(dashboard(1, 1));
  expect(within(chapter).getByText("100%")).toBeVisible();
  resolves[1](Response.json({ detail: "稍后重试" }, { status: 503 }));
  const retry = await screen.findByRole("button", { name: "重新加载概览" });
  expect(within(chapter).getByText("100%")).toBeVisible();
  await user.click(retry);
  expect(fetch).toHaveBeenCalledTimes(3);
  page.rerender(dashboard(2));
  expect(screen.queryByText("循环结构")).toBeNull();
  resolves[2](Response.json(prepared()));
  resolves[3](Response.json({ ...prepared(), chapters: [] }));
  await screen.findByText(/还没有章节/);
  expect(screen.queryByText("循环结构")).toBeNull();
  expect(screen.queryByText("3 待办")).toBeNull();
});
