import { overview, teachingChapter } from "./preparation-fixture";
import { it, expect, vi, afterEach } from "vitest";
import { Suspense } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import { RouteErrorBoundary, lazyRoute, resetLazyRoutes } from "../src/components/route-error-boundary";
import { parseClassroomIdParam, readAnalyticsScope, writeAnalyticsScope } from "../src/lib/analytics-scope";
import { setToken } from "../src/lib/api";
import { Toaster } from "../src/components/ui/toast";
import type * as ChapterStudioModule from "../src/features/chapter-studio/chapter-studio-page";

let shouldCrashSystemRoute = false;
let shouldRejectVoicesChunk = false;
let voicesMountedCount = 0;

vi.mock("../src/features/management/model-center", () => ({
  ModelCenter: () => {
    if (shouldCrashSystemRoute) throw new Error("全站设置渲染失败");
    return <h1>全站设置面板</h1>;
  },
}));
vi.mock("../src/features/voices/my-voices-dialog", () => ({
  get MyVoicesDialog() {
    if (shouldRejectVoicesChunk) {
      throw new Error("声音分包加载失败");
    }
    return ({ open }: { open: boolean }) => {
      voicesMountedCount += 1;
      return open ? <div role="dialog" aria-label="我的声音弹窗">声音管理</div> : null;
    };
  },
}));
vi.mock("../src/features/content-workspace/knowledge-graph", () => ({
  KnowledgeGraph: ({ courseId }: { courseId: number }) => <h1>图谱课程 {courseId}</h1>,
}));
let mockStudioDraftMode = false;
vi.mock("../src/features/chapter-studio/chapter-studio-page", async (importOriginal) => {
  const actual = await importOriginal<typeof ChapterStudioModule>();
  const { useDraft } = await import("../src/lib/drafts");
  return {
    ...actual,
    ChapterStudioPage: (props: Parameters<typeof actual.ChapterStudioPage>[0]) => {
      useDraft(mockStudioDraftMode);
      if (mockStudioDraftMode) {
        return <input aria-label="未保存资料" defaultValue="保留草稿" />;
      }
      return <actual.ChapterStudioPage {...props} />;
    },
  };
});
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
const isClassroomsUrl = (url: string) => new URL(url, location.origin).pathname.endsWith("/classrooms");
afterEach(() => {
  shouldCrashSystemRoute = false;
  shouldRejectVoicesChunk = false;
  mockStudioDraftMode = false;
  voicesMountedCount = 0;
  resetLazyRoutes(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setToken(null);
  localStorage.clear();
  history.replaceState({}, "", "/");
});
it("旧审核链接带资料 ID 刷新后重定向到课件工作区并保留资料定位", async () => {
  setToken("teacher-session");
  mockStudioDraftMode = true;
  history.replaceState({}, "", "/teacher/content-review?course=10&material_id=16");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => json(url.endsWith("/auth/me")
    ? {id: 81, name: "教师", role: "teacher"} : url.endsWith("/teacher/courses") ? [{id: 10, name: "课程甲"}] : [])));
  render(<App/>);
  expect(await screen.findByLabelText("未保存资料", {}, { timeout: 5000 })).toBeVisible();
  expect(location.pathname).toBe("/teacher/courseware");
  expect(new URLSearchParams(location.search).get("course")).toBe("10");
  expect(new URLSearchParams(location.search).get("material")).toBe("16");
  expect(screen.queryByLabelText("当前班级")).not.toBeInTheDocument();
});
it("cancelling draft discard prevents navigation and keeps the current draft", async () => {
  setToken("test-session");
  mockStudioDraftMode = true;
  history.replaceState({}, "", "/teacher/materials?course=1");
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    json(url.endsWith("/auth/me") ? { id: 1, name: "教师", role: "teacher" } : [{ id: 1, name: "原班级" }])));
  vi.spyOn(window, "confirm").mockReturnValue(false);
  const user = userEvent.setup();
  render(<App />);
  await screen.findByLabelText("未保存资料", undefined, { timeout: 5000 });
  expect(location.pathname + location.search).toBe("/teacher/courseware?course=1");
  expect(screen.queryByRole("button", { name: "创建班级" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: /班级与安排/ }));
  expect(window.confirm).toHaveBeenCalled();
  expect(screen.queryByLabelText("当前班级")).not.toBeInTheDocument();
  expect(screen.getByLabelText("未保存资料")).toHaveValue("保留草稿");
});
it("ignores an old account's class list even when its fetch resolves after cancellation", async () => {
  setToken("old-session");
  history.replaceState({}, "", "/teacher/materials?course=1");
  let finishOld!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "旧教师", role: "teacher" });
    if (url.endsWith("/auth/login")) return json({ access_token: "new-session", user: { id: 2, name: "新教师", role: "teacher" } });
    if (new Headers(init.headers).get("Authorization") === "Bearer old-session") return new Promise<Response>((resolve) => { finishOld = resolve; });
    return json([{ id: 22, name: "新班级", teacher_id: 2, teacher_name: "新教师", status: "active", student_count: 0 }]);
  }));
  const user = userEvent.setup();
  render(<App />);
  await waitFor(() => expect(finishOld).toBeDefined());
  act(() => { setToken(null); window.dispatchEvent(new Event("session-expired")); });
  await user.type(screen.getByLabelText("工号", { exact: true }), "9999");
  await user.type(screen.getByLabelText("密码", { exact: true }), "test-password");
  await user.click(screen.getByRole("button", { name: "进入工作台" }));
  expect(location.pathname).toBe("/teacher/courses");
  await screen.findByRole("heading", {name: "新班级"});
  await act(async () => { finishOld(json([{ id: 11, name: "旧课程" }])); });
  expect(screen.queryByRole("heading", {name: "旧课程"})).not.toBeInTheDocument();

});

it("opens the administrator workspace before any class exists", async () => {
  setToken("admin-session");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => json(url.endsWith("/auth/me")
    ? { id: 1, name: "管理员", role: "admin" } : url.endsWith("/admin/overview") ? {items: []} : [])));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "欢迎，管理员 老师" });
  expect(screen.queryByRole("link", { name: "用户账号" })).toBeNull();
  await user.click(screen.getByRole("button", { name: /管理员/ }));
  await user.click(await screen.findByRole("menuitem", { name: /进入平台管理台/ }));
  for (const name of ["全站运行概览", "课程与班级", "用户账号", "模型库", "功能用模", "用量与并发", "教学角色", "任务与判题运维"]) {
    expect(screen.getByRole("link", { name })).toBeVisible();
  }
  expect(screen.queryByRole("link", { name: "课程包" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "课程包中心" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("当前班级")).not.toBeInTheDocument();
});
it("distinguishes global and classroom navigation and exposes the sidebar's toggle state", async () => {
  setToken("admin-session");
  history.replaceState({}, "", "/teacher/content-graph?course=3");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "管理员", role: "admin" });
    if (url.includes("/preparation-summary?view=chapters")) return json({
      chapters: [], releases_by_classroom: {}, material_tasks_by_chapter: {}, videos: [],
    });
    if (url.includes("/insights")) {
      return json({
        name: "一班课程",
        teacher: "管理员",
        totals: { classrooms: 1, students: 10 },
        usage: {},
        assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
      });
    }
    return json([{ id: 3, name: "一班", teacher_id: 1 }]);
  }));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "图谱课程 3" }, { timeout: 5000 });
  expect(screen.queryByLabelText("待审批")).not.toBeInTheDocument();

  const navNames = ["课程概览", "备课与章节", "智能题库", "班级与安排", "学期统计"];
  const icons = navNames.map(name => {
    const icon = screen.getByRole("link", { name: new RegExp(name) }).querySelector("svg");
    expect(icon).toHaveAttribute("aria-hidden", "true");
    return icon!.innerHTML;
  });
  expect(new Set(icons).size).toBe(navNames.length);

  const toggle = screen.getByRole("button", { name: "展开导航" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toContainElement(screen.getByRole("navigation", { name: "课程导航" }));

  // Can manually expand inside content-graph, and re-collapse
  await user.click(toggle);
  expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");
  await user.click(screen.getByRole("button", { name: "收起导航" }));
  expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");

  // Leaving content-graph restores the user's prior expanded sidebar state
  await user.click(screen.getByRole("link", { name: "学期统计" }));
  expect(location.pathname).toBe("/teacher/insights");
  expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");
  for (const tabName of ["统计总览", "任务点明细", "学生成绩", "错题与薄弱点", "AI 助教统计", "判题监控"]) {
    expect(await screen.findByRole("tab", { name: new RegExp(tabName) })).toBeVisible();
  }

  // Entering courseware auto-collapses the sidebar again
  await user.click(screen.getByRole("link", { name: "备课与章节" }));
  expect(location.pathname).toBe("/teacher/courseware");
  expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");
});
it("redirects a teacher from an admin deep link without loading site-wide data", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/overview");
  const fetch = vi.fn(async (url: string) => json(url.endsWith("/auth/me")
    ? { id: 2, name: "教师", role: "teacher" } : []));
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  await screen.findByRole("heading", { name: "欢迎，教师 老师" });
  expect(location.pathname).toBe("/teacher/courses");
  expect(screen.queryByRole("link", { name: "全站运行概览" })).not.toBeInTheDocument();
  expect(fetch.mock.calls.some(([url]) => url.includes("/api/admin/"))).toBe(false);
});

it("已有班级的课程进入课程概览，洞察汇总两班，成绩页按所选班级显示零分、待判定和未交", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/courses");
  const rooms = [
    {id: 14, name: "下午班", course_id: 80, status: "active", student_count: 100, has_learning_records: true},
    {id: 19, name: "晚班", course_id: 80, status: "active", student_count: 100, has_learning_records: true},
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({id: 1, name: "王老师", role: "teacher"});
    if (url.endsWith("/teacher/courses")) return json([{id: 80, name: "计算思维与人工智能", teacher_name: "王老师", teacher_id: 1}]);
    if (isClassroomsUrl(url)) return json(rooms);
    if (url.endsWith("/preparation-summary")) return json(overview({
      classrooms: rooms.map(r => ({ id: r.id, name: r.name, join_code: "PY1001", student_count: 100 })),
      student_count: 200, chapter_count: 2, material_count: 1, ready_material_count: 1,
      narratable_material_count: 0, narration_accepted_pages: 0, narration_draft_pages: 0,
      audio_ready_pages: 0, knowledge_point_count: 3, ready_question_count: 4, draft_question_count: 0,
      published_practice_count: 1, published_assessment_count: 1, required_reading_count: 1,
      open_chapter_count: 1, scheduled_chapter_count: 0,
    }));
    if (url.includes("/catalog")) return json({ chapters: [{ id: 1, title: "第一章", order_index: 1 }], knowledge_points: [], activities: [] });
    if (url.includes("/content-review/summary")) return json({ material_count: 0, question_count: 0 });
    if (url.includes("/course-studio/jobs")) return json({ jobs: [] });
    if (url.includes("/insights")) return json({name: "计算思维与人工智能", teacher: "王老师",
      totals: {classrooms: 2, students: 200, materials: 1, points: 3, questions: 4}, usage: {},
      assistant: {learning: {sessions: 0, messages: 0}, practice: {sessions: 0, messages: 0}}});
    if (url.includes("/activity-report")) {
      const early = url.includes("/14/");
      return json({students: [{id: 5, name: early ? "甲" : "乙", student_id: "00000005", enrolled: true}],
        activities: [{id: "exam", title: "随堂测验", chapter: "第二章", results: early ? {5: {score: 0}} : {}},
                     {id: "quiz", title: "期末测验", chapter: "第三章", results: {5: {assessment_status: "grading"}}}]});
    }
    throw Error("未知测试路径 " + url);
  }));
  const user = userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole("button", {name: "进入课程"}));
  expect(location.pathname).toBe("/teacher/guide");
  expect(await screen.findByRole("heading", {name: "计算思维与人工智能"})).toBeVisible();
  await user.click(screen.getByRole("link", { name: /学期统计/ }));
  expect(location.pathname).toBe("/teacher/insights");
  expect(await screen.findByText("200")).toBeVisible();
  expect(screen.queryByLabelText("当前班级")).toBeNull();
  await user.click(screen.getByRole("tab", { name: /学生成绩/ }));
  expect(screen.getByRole("button", {name:"当前班级"})).toHaveTextContent("下午班");
  expect(await screen.findByRole("cell", {name: "0"})).toBeVisible();
  expect(screen.getByRole("cell", {name: "待判定"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: "当前班级"}));
  await user.click(await screen.findByRole("menuitemradio", {name: "晚班"}));
  expect(await screen.findByRole("cell", {name: "未交"})).toBeVisible();
  expect(location.search).toBe("?course=80&class=19");
  await act(async () => { history.back(); });
  expect(await screen.findByRole("cell", {name: "0"})).toBeVisible();
});


it("shows only the signed-in teacher's courses, exports from the card and opens the account menu", async () => {
  setToken("teacher-session");
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({id: 7, name: "林老师", role: "teacher"});
    if (url.endsWith("/teacher/courses")) return json([{id: 31, name: "循环", teacher_id: 7}, {id: 32, name: "另一门课", teacher_id: 9}]);
    if (isClassroomsUrl(url)) return json([{id: 21, course_id:31, name:"周四班"}]);
    return json({});
  });
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(<App/>);
  await screen.findByRole("heading", {name:"循环"});
  expect(screen.getByText(/在教班：周四班/)).toBeVisible();
  expect(screen.queryByRole("heading", {name:"另一门课"})).toBeNull();
  expect(screen.queryByRole("link", {name:"进入平台管理台"})).toBeNull();
  await user.click(screen.getByRole("button", {name:"循环的更多操作"}));
  await user.click(await screen.findByRole("menuitem", {name:"导出课程包"}));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/teacher/courses/31/export", expect.anything()));
  await user.click(screen.getByRole("button", {name:/林老师/}));
  expect(await screen.findByRole("menuitem", {name:"修改密码"})).toBeVisible();
  expect(screen.getByRole("menuitem", {name:"退出账号"})).toBeVisible();
});


it("defaults course name to teacher/package name, respects custom input, and enters onboarding guide with default class name", async () => {
  setToken("teacher-session");
  const writes: {url: string; body: Record<string, unknown>}[] = [];
  const emptyOnboarding = {
    classrooms: [], student_count: 0, chapter_count: 0, material_count: 0,
    ready_material_count: 0, narratable_material_count: 0, narration_accepted_pages: 0,
    narration_draft_pages: 0, audio_ready_pages: 0, knowledge_point_count: 0,
    ready_question_count: 0, draft_question_count: 0, published_practice_count: 0,
    published_assessment_count: 0, required_reading_count: 0, open_chapter_count: 0, scheduled_chapter_count: 0,
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      if (init.body instanceof FormData) {
        if (url.endsWith("/upload-preview")) {
          return json({
            items: [{ filename: "第一章讲义.md", title: String(init.body.get("title") ?? "第一章讲义"), chapter: null }],
            skipped: [],
          });
        }
        writes.push({url, body: {title: init.body.get("title")}});
        return json({id: 501, title: String(init.body.get("title") ?? "")});
      }
      const body = JSON.parse(String(init.body));
      writes.push({url, body});
      if (url.endsWith("/classrooms")) return json({id: 91, course_id: 43, name: body.name, join_code: "JOIN01"});
      return json({id: writes.length === 1 ? 42 : 43, name: body.name});
    }
    if (url.endsWith("/auth/me")) return json({id: 7, name: "林老师", role: "teacher"});
    if (url.endsWith("/packages")) return json({items: [{key:"sample", name:"长课程名称", directory:"demo", shared:true}]});
    if (url.endsWith("/preparation-summary")) return json(overview(emptyOnboarding, []));
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App/>);
  const [createBtn] = await screen.findAllByRole("button", {name:/创建新课程/});
  await user.click(createBtn);
  const nameInput = screen.getByLabelText("课程名称");
  expect(nameInput).toHaveValue("林老师的课程");
  const submit = screen.getByRole("button", {name:"创建并进入课程"});
  expect(submit).toBeEnabled();
  await user.click(screen.getByRole("radio", {name:/导入课程包/}));
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole("combobox", {name:"课程包"}));
  await user.click(await screen.findByRole("option", {name:/长课程名称/}));
  expect(nameInput).toHaveValue("长课程名称");
  await user.click(screen.getByRole("radio", {name:/创建空课程/}));
  expect(nameInput).toHaveValue("林老师的课程");
  await user.clear(nameInput);
  await user.type(nameInput, "新课程");
  await user.click(screen.getByRole("radio", {name:/导入课程包/}));
  expect(nameInput).toHaveValue("新课程");
  await user.click(submit);
  await waitFor(() => expect(writes[0]).toMatchObject({url:"/api/teacher/course/packages/create-course",body:{name:"新课程",package_key:"sample",request_id:expect.any(String)}}));
  expect(location.pathname + location.search).toBe("/teacher/guide?course=42");
  expect(await screen.findByRole("heading", {name: "新课程"})).toBeVisible();
  expect(await screen.findByText(/开课准备 · 已完成 0 \/ 7 步/)).toBeVisible();

  await user.click(screen.getByRole("link", {name: /全部课程与资源/}));
  const [createBtn2] = await screen.findAllByRole("button", {name:/创建新课程/});
  await user.click(createBtn2);
  expect(screen.getByLabelText("课程名称")).toHaveValue("林老师的课程");
  await user.click(screen.getByRole("button", {name:"创建并进入课程"}));
  await waitFor(() => expect(writes[1]).toEqual({url:"/api/teacher/courses",body:{name:"林老师的课程"}}));
  expect(location.pathname + location.search).toBe("/teacher/guide?course=43");
  await user.click(await screen.findByRole("button", {name: /步骤 1.*创建教学班/}));
  expect(screen.getByLabelText("班级名称")).toHaveValue("一班");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", {name: "创建班级"}));
  await waitFor(() => expect(writes[2]).toEqual({url:"/api/teacher/courses/43/classrooms",body:{name:"一班"}}));

  // Verify 7-step horizontal onboarding bar collapses and expands cleanly, and step 3 navigates to courseware
  await user.click(screen.getByRole("button", {name: "收起"}));
  expect(await screen.findByRole("button", {name: "展开"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: "展开"}));
  await user.click(await screen.findByRole("button", {name: /上传课件资料/}));
  await waitFor(() => expect(location.pathname).toBe("/teacher/courseware"));
});

it("searches transfer candidates and requires selecting a teacher from the current results", async () => {
  setToken("admin-session");
  const transfer = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/auth/me")) return json({id: 7, name: "管理员", role: "admin"});
    if (url.endsWith("/teacher/courses")) return json([{id: 31, name: "计算思维", teacher_id: 7}]);
    if (url.includes("/admin/accounts?")) {
      const query = new URL(url, location.origin).searchParams.get("q") ?? "";
      const items = [{id: 7, name: "管理员", student_id: "0007"}, {id: 8, name: "张老师", student_id: "0008"},
        {id: 9, name: "停用教师", student_id: "0009", disabled: true}].filter(t => (t.name + t.student_id).includes(query));
      return json({items, total: items.length});
    }
    if (url.endsWith("/transfer")) transfer(JSON.parse(String(init.body)));
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole("button", {name:"计算思维的更多操作"}));
  expect(await screen.findByRole("menuitem", {name:"修改课程名称"})).toBeVisible();
  await user.click(screen.getByRole("menuitem", {name:"转交整门课程"}));
  const target = await screen.findByRole("radio", {name:/张老师.*0008/});
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  const confirm = screen.getByRole("button", {name:"确认转交"});
  expect(confirm).toBeDisabled();
  await user.click(target);
  expect(confirm).toBeEnabled();
  const search = screen.getByRole("searchbox", {name:"搜索教师姓名或工号"});
  await user.type(search, "0000");
  expect(await screen.findByText("未找到匹配的教师")).toBeVisible();
  expect(confirm).toBeDisabled();
  await user.clear(search);
  await user.type(search, "0008");
  await user.click(await screen.findByRole("radio", {name:/张老师.*0008/}));
  await user.click(confirm);
  await waitFor(() => expect(transfer).toHaveBeenCalledWith({teacher_id: 8}));
});

it("previews cascade deletion of a taught course and deletes only after confirmation", async () => {
  setToken("admin-session");
  const courses = [
    { id: 31, name: "已开课", revision: 3, teacher_id: 8 },
    { id: 32, name: "备课中", revision: 2, teacher_id: 8 },
  ];
  const remove = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/auth/me")) return json({id: 8, name: "管理员", role: "admin"});
    if (url.endsWith("/teacher/courses")) return json(remove.mock.calls.length ? courses.slice(1) : courses);
    if (url.endsWith("/deletion-preview")) {
      const course = courses[url.includes("/31/") ? 0 : 1]!;
      const canDelete = course.id === 31;
      return json({name: course.name, revision: course.revision, confirmation: "preview/+=", can_delete: canDelete,
        blocked_reason: canDelete ? null : "课程还有备课任务在处理，请等待任务结束后重试。",
        counts: {
          classrooms: canDelete ? 2 : 0, students: canDelete ? 12 : 0, reading_records: 5,
          submissions: 7, assessment_attempts: 3, chapters: 2, materials: 1,
          knowledge_points: 3, questions: 4, activities: 1, exam_drafts: 1,
        }});
    }
    if (init.method === "DELETE") {
      remove(url);
      return new Response(null, {status: 204});
    }
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole("button", {name:"备课中的更多操作"}));
  await user.click(await screen.findByRole("menuitem", {name:"删除课程"}));
  expect(await screen.findByText(/备课任务在处理/)).toBeVisible();
  expect(screen.queryByRole("button", {name:"确认删除课程"})).not.toBeInTheDocument();
  expect(remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", {name:"取消"}));

  await user.click(await screen.findByRole("button", {name:"已开课的更多操作"}));
  await user.click(await screen.findByRole("menuitem", {name:"删除课程"}));
  await screen.findByText("受影响学生");
  expect(within(screen.getByRole("dialog")).queryByRole("textbox")).toBeNull();
  expect(screen.getByText("受影响学生").parentElement).toHaveTextContent("12");
  expect(screen.getByText("阅读记录").parentElement).toHaveTextContent("5");
  expect(screen.getByText(/所有关联教学班、教学内容、班级名册/)).toHaveTextContent("将永久删除");
  const confirmation = screen.getByRole("button", {name:"确认删除课程"});
  await user.click(confirmation);
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith("/api/teacher/courses/31?expected_revision=3&confirmation=preview%2F%2B%3D"));
  await waitFor(() => expect(screen.queryByRole("heading", {name:"已开课"})).not.toBeInTheDocument());
  expect(screen.getByRole("heading", {name:"备课中"})).toBeVisible();
});


it("remembers a roster selection per course and normalizes invalid class links", async () => {
  setToken("teacher-session");
  sessionStorage.setItem("classroom:17:30","32");
  history.replaceState({}, "", "/teacher/students?course=30&class=999");
  const rooms = [
    {id:31,course_id:30,name:"甲班",status:"active",student_count:0,has_learning_records:false},
    {id:32,course_id:30,name:"乙班",status:"active",student_count:0,has_learning_records:false},
    {id:41,course_id:40,name:"丙班",status:"active",student_count:0,has_learning_records:false},
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({id:17,name:"老师",role:"teacher"});
    if (url.endsWith("/teacher/courses")) return json([{id:30,name:"甲课"},{id:40,name:"乙课"},{id:50,name:"新课"}]);
    if (url.includes("/creation/notices/")) return json([]);
    if (url.includes("/teacher/courses/30/classrooms")) return json(rooms.filter(r => r.course_id === 30));
    if (isClassroomsUrl(url)) return json(rooms);
    if (url.endsWith('/students')) return json([]);
    return json({items:[],total:0, students:[],activities:[]});
  }));
  render(<App/>);
  expect(await screen.findByRole("heading", { name: "乙班" })).toBeVisible();
  expect(location.search).toBe("?course=30&class=32");
  expect(screen.getByRole("link",{name:/班级与安排/})).toHaveAttribute("aria-current","location");
  await act(async()=>{ history.pushState({},"","/teacher/grades?course=40"); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect(await screen.findByLabelText("当前班级")).toHaveTextContent("丙班");
  expect(screen.queryByRole("button",{name:"当前班级"})).toBeNull();
  await act(async()=>{ history.pushState({},"","/teacher/grades?course=50"); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect(await screen.findByText("本课程尚未创建班级")).toBeVisible();
  expect(screen.getByRole("button",{name:"创建班级"})).toBeEnabled();
});

it("shows chapter numbers and release states per classroom and opens highlighted teaching release settings across pages", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/activities?course=30&class=31&chapter=12");
  const titles = ["入门", "变量", "循环", "函数", "列表", "字典", "集合", "文件", "异常", "模块", "类与对象", "综合实战"];
  const chapters = titles.map((title, index) => ({ id: 11 + index, order_index: index + 1, title }));
  const courseRooms = [
    { id: 31, course_id: 30, name: "甲班", status: "active", student_count: 1, has_learning_records: false },
    { id: 32, course_id: 30, name: "乙班", status: "active", student_count: 1, has_learning_records: false },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 17, name: "老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 30, name: "课程", teacher_id: 17 }]);
    if (url.includes("/teacher/courses/30/classrooms") || isClassroomsUrl(url)) return json(courseRooms);
    if (url.includes("/preparation-summary?view=")) return json({
      chapters: chapters.map((item) => teachingChapter(item.id, item.title)),
      videos: [], material_tasks_by_chapter: {},
      releases_by_classroom: { 31: [
        { chapter_id: 11, status: "published", opens_at: null },
        { chapter_id: 12, status: "published", opens_at: "2099-01-01T00:00:00Z" },
        { chapter_id: 13, status: "paused", opens_at: null },
        { chapter_id: 22, status: "paused", opens_at: null },
      ], 32: [] },
    });
    if (url.includes("/catalog")) return json({ chapters, knowledge_points: [], activities: [] });
    if (url.includes("/material-tasks")) return json({ items: [] });
    if (url.includes("/course-studio/knowledge")) return json({ chapters: [] });
    if (url.includes("/course-studio/jobs")) return json({ jobs: [] });
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole("heading", { name: /第 2 章.*变量/ }, { timeout: 5000 })).toBeVisible();
  const goReleaseBtn = await screen.findByRole("button", { name: "甲班 · 定时开放" });
  await user.click(goReleaseBtn);
  expect(location.pathname + location.search).toBe("/teacher/teaching?course=30&class=31&chapter=12");
  const varRow = (await screen.findByText("变量")).closest("tr")!;
  expect(varRow).toHaveAttribute("data-focused", "true");
  expect(varRow).toHaveAttribute("data-state", "selected");
  expect(within(varRow).getByText("当前定位")).toBeVisible();
});

it("switches to an archived classroom via the archived submenu, hides town entry, and enforces read-only teaching view", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/grades?course=80");
  const rooms = [
    { id: 14, name: "2026春一班", course_id: 80, status: "active", student_count: 1, has_learning_records: true },
    { id: 15, name: "2026春二班", course_id: 80, status: "active", student_count: 1, has_learning_records: true },
    { id: 21, name: "2025秋历史班", course_id: 80, status: "archived", student_count: 1, has_learning_records: true },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python程序设计", teacher_id: 1 }]);
    if (url.includes("/teacher/courses/80/classrooms") || isClassroomsUrl(url)) return json(rooms);
    if (url.endsWith("/preparation-summary?view=teaching")) return json({
      chapters: [teachingChapter(1, "第一章")], releases_by_classroom: { 14: [], 15: [] },
    });
    if (url.includes("/activity-report")) {
      const archived = url.includes("/21/");
      return json({
        students: [{ id: 5, name: archived ? "往届学生" : "当前学生", student_id: "00000005", enrolled: true }],
        activities: [{ id: "exam-1", title: "期中测验", chapter: "第一章", results: { 5: { score: archived ? 92 : 76 } } }],
      });
    }
    if (url.includes("/catalog")) return json({ chapters: [{ id: 1, title: "第一章", order_index: 1 }], knowledge_points: [], activities: [] });
    if (url.includes("/releases")) return json([{ chapter_id: 1, status: "published", opens_at: null }]);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App />);

  const trigger = await screen.findByRole("button", { name: "当前班级" });
  expect(trigger).toHaveTextContent("2026春一班");
  expect(trigger).not.toHaveTextContent("已归档");
  expect(screen.getByRole("button", { name: /体验小镇/ })).toBeVisible();
  expect(await screen.findByText(/当前学生/)).toBeVisible();

  await user.click(trigger);
  expect(await screen.findByRole("menuitemradio", { name: "2026春一班" })).toBeVisible();
  expect(screen.getByRole("menuitemradio", { name: "2026春二班" })).toBeVisible();
  const archivedSubTrigger = screen.getByRole("menuitem", { name: /已归档/ });
  expect(archivedSubTrigger).toHaveTextContent("已归档（1）");
  archivedSubTrigger.focus();
  await user.keyboard("{ArrowRight}");
  await user.click(await screen.findByRole("menuitemradio", { name: "2025秋历史班" }));

  expect(await screen.findByText(/往届学生/)).toBeVisible();
  expect(location.search).toBe("?course=80&class=21");
  expect(screen.getByRole("button", { name: "当前班级" })).toHaveTextContent("2025秋历史班");
  expect(screen.getByRole("button", { name: "当前班级" })).toHaveTextContent("已归档");
  expect(screen.queryByRole("button", { name: /体验小镇/ })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("已归档班级");

  await user.click(screen.getByRole("link", { name: /班级与安排/ }));
  await user.click(await screen.findByRole("tab", { name: /章节安排/ }));
  expect(await screen.findByText("第一章")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("已归档");
  expect(screen.queryByRole("button", { name: /暂停/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /立即开放/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /设置定时/ })).not.toBeInTheDocument();
});

it("allows viewing grades and details directly when a course only has archived classrooms", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/details?course=90");
  const rooms = [
    { id: 301, name: "2024秋归档班", course_id: 90, status: "archived" },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 90, name: "历史课程", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json(rooms);
    if (url.includes("/activity-report")) {
      return json({
        total_chapters: 1,
        open_chapters: 1,
        students: [{ id: 1, student_id: "20240001", name: "往届甲", enrolled: true }],
        activities: [{
          id: "read-1",
          title: "入门讲义",
          chapter: "第一章",
          kind: "reading",
          required: true,
          material_titles: {},
          opened: true,
          completed: 1,
          in_progress: 0,
          results: { 1: { completed: true } },
        }],
      });
    }
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App />);

  const trigger = await screen.findByRole("button", { name: "当前班级" });
  expect(trigger).toHaveTextContent("2024秋归档班");
  expect(trigger).toHaveTextContent("已归档");
  expect(screen.queryByRole("button", { name: /体验小镇/ })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
  expect(await screen.findByText("入门讲义")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("已归档班级");

  await user.click(trigger);
  expect(await screen.findByText("暂无教学中班级")).toBeVisible();
  expect(screen.getByRole("menuitem", { name: /已归档/ })).toHaveTextContent("已归档（1）");
});

it("offers an isolated course preview even before the first teaching class exists", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/courseware?course=24");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 24, name: "Python", teacher_id: 1 }]);
    if (url.includes("/courses/24/catalog")) return json({ chapters: [], materials: [], activities: [], questions: [], knowledge_points: [] });
    return json([]);
  }));
  const user = userEvent.setup();
  render(<Toaster><App /></Toaster>);
  await user.click(await screen.findByRole("button", { name: /体验小镇/ }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(/无需建班或发布章节/)).toBeVisible();
  expect(dialog.getByRole("button", { name: /进入体验小镇/ })).toBeEnabled();
});

it("keeps unreleased chapters in course preview and respects classroom schedules", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/grades?course=80&class=14");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json([{ id: 14, name: "计科一班", course_id: 80, status: "active" }]);
    if (url.includes("/activity-report")) return json({ students: [], activities: [] });
    if (url.includes("/courses/80/catalog")) return json({ chapters: [
      { id: 69, title: "流程自动化", order_index: 4 }, { id: 70, title: "数据结构", order_index: 5 },
    ] });
    if (url.endsWith("/releases")) return json([{ chapter_id: 69, status: "published", opens_at: null }]);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<Toaster><App /></Toaster>);
  await user.click(await screen.findByRole("button", { name: "体验小镇" }));
  expect(await screen.findByText(/想体验未开放的章节/)).toBeVisible();
  const pick = (name: string) => user.click(screen.getByRole("combobox", { name }));
  await pick("入口位置");
  expect(await screen.findByRole("option", { name: /数据结构（本班未开放）/ })).toHaveAttribute("aria-disabled", "true");
  await user.keyboard("{Escape}");
  await pick("体验范围");
  await user.click(await screen.findByRole("option", { name: "课程预览" }));
  await pick("入口位置");
  await user.click(await screen.findByRole("option", { name: /直达第 5 章 · 数据结构/ }));
  expect(screen.getByRole("combobox", { name: "入口位置" })).toHaveTextContent("数据结构");
  expect(screen.getByRole("button", { name: "进入体验小镇" })).toBeEnabled();
});

it("shows a bottom-right warning toast instead of a global top error banner when popup is blocked on enterTown", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/grades?course=80&class=14");
  vi.spyOn(window, "open").mockReturnValue(null);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python程序设计", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json([{ id: 14, name: "计科一班", course_id: 80, status: "active" }]);
    if (url.includes("/activity-report")) return json({ students: [], activities: [] });
    return json([]);
  }));

  const user = userEvent.setup();
  render(<Toaster><App /></Toaster>);
  const enterBtn = await screen.findByRole("button", { name: /体验小镇/ });
  await user.click(enterBtn);
  const townDialog = await screen.findByRole("dialog");
  await user.click(within(townDialog).getByRole("button", { name: /进入体验小镇/ }));

  expect(await screen.findByText("浏览器拦截了小镇标签页，请允许打开新标签页后重试")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("操作通知")).toHaveClass("z-[120]");
  expect(within(townDialog).getByText("新标签页已被浏览器拦截")).toBeVisible();
  expect(within(townDialog).getByRole("button", { name: "在当前标签页打开" })).toBeVisible();
  const backupLink = within(townDialog).getByRole("link", { name: "新标签页备用链接" });
  expect(backupLink).toHaveAttribute("target", "_blank");
  expect(backupLink).toHaveAttribute("rel", "noopener noreferrer");
  expect(backupLink.getAttribute("href")).toMatch(/\/world$/);
});

it("probes /teacher/judge/service without 404 overview paths, exposes admin Hub topbar button, hides 0 hub tab badges, and omits duplicate sidebar export", async () => {
  setToken("admin-session");
  const requestedUrls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    requestedUrls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "管理员", role: "admin" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 30, name: "Python入门", teacher_id: 1 }]);
    if (url.includes("/creation/notices/")) return json([]);
    if (isClassroomsUrl(url)) return json([{ id: 31, course_id: 30, name: "一班", status: "active" }]);
    if (url.endsWith("/teacher/course/packages")) return json({ items: [], unavailable: 0 });
    if (url.includes("/teacher/judge/service")) {
      return json({
        paused: true,
        counts: { submission_unknown: 2, infrastructure_error: 1 },
        global_counts: { submission_unknown: 2, infrastructure_error: 1 },
      });
    }
    if (url.endsWith("/admin/overview")) return json({ items: [] });
    if (url.endsWith("/preparation-summary")) return json(overview({
      classrooms: [{ id: 31, name: "一班", join_code: "PY1001", student_count: 10 }],
      student_count: 10, chapter_count: 0, material_count: 0, ready_material_count: 0,
      narratable_material_count: 0, narration_accepted_pages: 0, narration_draft_pages: 0,
      audio_ready_pages: 0, knowledge_point_count: 0, ready_question_count: 0, draft_question_count: 0,
      published_practice_count: 0, published_assessment_count: 0, required_reading_count: 0,
      open_chapter_count: 0, scheduled_chapter_count: 0,
    }));
    if (url.includes("/catalog")) return json({ chapters: [], knowledge_points: [], activities: [] });
    return json({ items: [], jobs: [], material_count: 0, question_count: 0 });
  }));

  const user = userEvent.setup();
  render(<App />);

  // Hub topbar exposes direct 平台管理台 button for admins
  const adminBtn = await screen.findByRole("button", { name: "平台管理台" });
  expect(adminBtn).toBeVisible();

  // Switching to empty 课程包中心 tab does not render a "0" count badge and offers admin shortcut to 全站课程包
  await user.click(screen.getByRole("tab", { name: /课程包中心/ }));
  await screen.findByText("暂无可用的课程包");
  expect(screen.getByRole("tab", { name: /课程包中心/ })).not.toHaveTextContent("0");
  expect(screen.getByRole("button", { name: "前往全站课程包" })).toBeVisible();

  // Click direct topbar 平台管理台 button -> probes /teacher/judge/service and renders 已暂停 badge
  await user.click(adminBtn);
  expect(location.pathname).toBe("/teacher/overview");
  await waitFor(() =>
    expect(requestedUrls.some((u) => u === "/api/teacher/judge/service")).toBe(true),
  );
  expect(requestedUrls.some((u) => u.includes("/judge/overview"))).toBe(false);
  expect(await screen.findByText("已暂停")).toBeVisible();

  // Navigate back to Hub and enter course -> probes classroom /teacher/judge/service and omits duplicate sidebar export
  await user.click(screen.getByRole("link", { name: /返回教师工作台/ }));
  await user.click(await screen.findByRole("button", { name: "进入课程" }));
  await waitFor(() =>
    expect(requestedUrls.some((u) => u === "/api/teacher/judge/service?classroom_id=31")).toBe(true),
  );
  expect(requestedUrls.some((u) => u.includes("/judge/overview"))).toBe(false);
  expect(await screen.findByText("判题暂停")).toBeVisible();
  expect(screen.queryByRole("button", { name: "导出当前课程包" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "导出课程包" })).toBeVisible();
});

it("navigates across mistakes, assistant stats, and deep-links directly to courseware material & page", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/mistakes?course=80&tab=questions");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python程序设计", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json([{ id: 14, name: "计科一班", course_id: 80, status: "active" }]);
    if (url.includes("/analytics/mistakes")) {
      return json({
        course_id: 80,
        classroom_id: null,
        scope: "active",
        source: "all",
        classrooms: [{ id: 14, name: "计科一班", status: "active" }],
        chapters: [{ id: 1, title: "第一章", order_index: 1 }],
        summary: {
          total_wrong_attempts: 4,
          total_attempts: 10,
          overall_error_rate: 40,
          affected_students: 3,
          wrong_question_count: 1,
          weak_kp_count: 1,
          students: 5,
          question_count: 1,
          first_wrong_students: 3,
          unresolved_students: 2,
          point_count: 1,
          unresolved_kp_count: 1,
          unlinked_question_count: 0,
          by_source: {
            inline: { attempts: 10, wrong_attempts: 4, error_rate: 40 },
            practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
            assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
          },
        },
        knowledge_points: [
          {
            knowledge_point_id: 81,
            knowledge_point_title: "print 输出",
            chapter_id: 1,
            chapter_title: "第一章",
            chapter_order: 1,
            material_id: 5,
            material_title: "第一章讲义",
            pages: [2],
            review_page_no: 2,
            total_attempts: 10,
            wrong_attempts: 4,
            error_rate: 40,
            learners: 5,
            wrong_learners: 3,
            unresolved_learners: 2,
            question_count: 1,
            by_source: { inline: 4, practice: 0, assessment: 0 },
          },
        ],
        questions: {
          total: 1,
          page: 1,
          size: 10,
          items: [
            {
              question_id: "q-jump-1",
              title: "print 参数题",
              kind: "single_choice",
              prompt: "题干",
              options: ["A", "B"],
              difficulty: "易",
              explanation: "",
              chapter_id: 1,
              chapter_title: "第一章",
              knowledge_points: [{ id: 81, title: "print 输出" }],
              material_id: 5,
              material_title: "第一章讲义",
              page_no: 2,
              total_attempts: 10,
              wrong_attempts: 4,
              error_rate: 40,
              learners: 5,
              accepted_learners: 3,
              wrong_learners: 3,
              unresolved_learners: 2,
              appended_count: 0,
              sources: ["inline"],
              by_source: {
                inline: { attempts: 10, wrong: 4 },
                practice: { attempts: 0, wrong: 0 },
                assessment: { attempts: 0, wrong: 0 },
              },
            },
          ],
        },
      });
    }
    if (url.includes("/analytics/assistant")) {
      const view = new URL(url, location.origin).searchParams.get("view") ?? "overview";
      return json({
        course_id: 80,
        classroom_id: null,
        scope: "active",
        scene: "all",
        view,
        classrooms: [{ id: 14, name: "计科一班", status: "active" }],
        chapter_options: [{ id: 1, title: "第一章", order_index: 1 }],
        summary: {
          total_questions: 2,
          total_sessions: 1,
          asking_students: 1,
          learning_questions: 2,
          practice_questions: 0,
          inline_exercise_questions: 1,
          roster_students: 10,
          recent_7d_questions: 2,
          page_hotspot_count: 1,
          question_hotspot_count: 0,
        },
        trend: { granularity: "day", items: [] },
        chapters: [],
        page_hotspots: [],
        question_hotspots: [],
        materials: [
          {
            material_id: 5,
            material_title: "第一章讲义",
            chapter_id: 1,
            chapter_title: "第一章",
            question_count: 2,
            student_count: 1,
            page_count: 1,
            total_pages: 5,
          },
        ],
        page_histogram: null,
        page_items: {
          total: 1,
          page: 1,
          size: 10,
          items: [
            {
              material_id: 5,
              material_title: "第一章讲义",
              page_no: 2,
              chapter_id: 1,
              chapter_title: "第一章",
              question_count: 2,
              student_count: 1,
              session_count: 1,
              last_asked_at: "2026-12-03T02:00:00Z",
            },
          ],
        },
      });
    }
    return json([]);
  }));

  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole("heading", { name: "学期统计" })).toBeVisible();
  expect(screen.getByRole("link", { name: "学期统计" })).toHaveAttribute("aria-current", "location");

  // Jump from MistakesPage question detail to Question Bank preserving question, point, and chapter
  const pushSpy = vi.spyOn(history, "pushState");
  await user.click(await screen.findByRole("button", { name: /查看详情/ }));
  const detailSheet = await screen.findByRole("dialog");
  await user.click(within(detailSheet).getByRole("button", { name: /在题库中查看/ }));
  const pushedBankUrl = String(pushSpy.mock.calls.at(-1)?.[2] ?? "");
  const bankUrl = new URL(pushedBankUrl, location.origin);
  expect(bankUrl.pathname).toBe("/teacher/assessments");
  expect(bankUrl.searchParams.get("course")).toBe("80");
  expect(bankUrl.searchParams.get("tab")).toBe("bank");
  expect(bankUrl.searchParams.get("chapter")).toBe("1");
  expect(bankUrl.searchParams.get("point")).toBe("81");
  expect(bankUrl.searchParams.get("question")).toBe("q-jump-1");

  await user.click(screen.getByRole("link", { name: "学期统计" }));
  await user.click(await screen.findByRole("tab", { name: /AI 助教统计/ }));
  expect(location.pathname).toBe("/teacher/assistant-stats");

  await user.click(await screen.findByRole("tab", { name: /课件页码/ }));
  await user.click(await screen.findByRole("button", { name: /打开课件页/ }));
  expect(location.pathname + location.search).toBe("/teacher/courseware?course=80&material=5&page=2");
});

it("manages unified analytics scope across insights, mistakes, and assistant-stats with URL sync, archived badge, error recovery, and logout cleanup (F-G02..F-G05)", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/mistakes?course=80&tab=questions");
  const rooms = [
    { id: 14, name: "计科一班", course_id: 80, status: "active" },
    { id: 15, name: "计科二班", course_id: 80, status: "active" },
    { id: 21, name: "2025秋历史班", course_id: 80, status: "archived" },
  ];
  const requestedUrls: string[] = [];

  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    requestedUrls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/auth/logout")) return json({ ok: true });
    if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python程序设计", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json(rooms);

    const parsed = new URL(url, location.origin);
    const roomParam = parsed.searchParams.get("classroom_id");
    const scopeParam = parsed.searchParams.get("scope") ?? "active";
    if (roomParam === "15") {
      return new Response(JSON.stringify({ detail: "计科二班统计服务异常" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.includes("/insights")) {
      return json({
        name: "Python程序设计",
        teacher: "王老师",
        scope: {
          classroom_id: roomParam ? Number(roomParam) : null,
          scope: scopeParam,
          room_count: roomParam ? 1 : scopeParam === "all" ? 3 : 2,
          archived_only: roomParam === "21",
        },
        totals: { classrooms: roomParam ? 1 : scopeParam === "all" ? 3 : 2, students: 30, chapters: 1, materials: 1, points: 1, questions: 1 },
        usage: {},
        assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
        classrooms: [],
      });
    }

    if (url.includes("/analytics/mistakes")) {
      const label =
        roomParam === "14" ? "计科一班错题" : roomParam === "21" ? "历史班错题" : "全课汇总错题";
      return json({
        course_id: 80,
        classroom_id: roomParam ? Number(roomParam) : null,
        scope: roomParam === "21" ? "all" : scopeParam,
        source: "all",
        classrooms: rooms.map(({ id, name, status }) => ({ id, name, status })),
        chapters: [{ id: 1, title: "第一章", order_index: 1 }],
        summary: {
          total_wrong_attempts: 4,
          total_attempts: 10,
          overall_error_rate: 40,
          affected_students: 2,
          wrong_question_count: 1,
          weak_kp_count: 0,
          students: 4,
          question_count: 1,
          first_wrong_students: 2,
          unresolved_students: 2,
          point_count: 0,
          unresolved_kp_count: 0,
          unlinked_question_count: 1,
          by_source: {
            inline: { attempts: 10, wrong_attempts: 4, error_rate: 40 },
            practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
            assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
          },
        },
        knowledge_points: [],
        questions: {
          total: 1,
          page: 1,
          size: 10,
          items: [
            {
              question_id: `q-${roomParam ?? scopeParam}`,
              title: label,
              kind: "single_choice",
              prompt: "题干",
              options: ["A", "B"],
              difficulty: "易",
              explanation: "",
              chapter_id: 1,
              chapter_title: "第一章",
              knowledge_points: [],
              material_id: null,
              material_title: null,
              page_no: null,
              total_attempts: 10,
              wrong_attempts: 4,
              error_rate: 40,
              learners: 4,
              accepted_learners: 2,
              wrong_learners: 2,
              unresolved_learners: 2,
              appended_count: 0,
              sources: ["inline"],
              by_source: {
                inline: { attempts: 10, wrong: 4 },
                practice: { attempts: 0, wrong: 0 },
                assessment: { attempts: 0, wrong: 0 },
              },
            },
          ],
        },
      });
    }

    if (url.includes("/analytics/assistant")) {
      const view = parsed.searchParams.get("view") ?? "overview";
      return json({
        course_id: 80,
        classroom_id: roomParam ? Number(roomParam) : null,
        scope: roomParam === "21" ? "all" : scopeParam,
        scene: "all",
        view,
        classrooms: rooms.map(({ id, name, status }) => ({ id, name, status })),
        chapter_options: [{ id: 1, title: "第一章", order_index: 1 }],
        summary: {
          total_questions: roomParam === "14" ? 7 : 12,
          total_sessions: 2,
          asking_students: 2,
          learning_questions: roomParam === "14" ? 7 : 12,
          practice_questions: 0,
          inline_exercise_questions: 0,
          roster_students: 20,
          recent_7d_questions: 5,
          page_hotspot_count: 0,
          question_hotspot_count: 0,
        },
        trend: { granularity: "day", items: [] },
        chapters: [],
        page_hotspots: [],
        question_hotspots: [],
      });
    }
    return json([]);
  }));

  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByText("全课汇总错题")).toBeVisible();
  const topPicker = screen.getByRole("button", { name: "统计班级" });
  expect(topPicker).toHaveTextContent("全部在教班级");

  // Switch to active class 14 via topbar picker
  await user.click(topPicker);
  await user.click(await screen.findByRole("menuitemradio", { name: "计科一班" }));
  expect(await screen.findByText("计科一班错题")).toBeVisible();
  expect(location.search).toContain("classroom_id=14");

  // F-G02: navigating to AI 助教统计 keeps classroom_id=14!
  await user.click(screen.getByRole("tab", { name: /AI 助教统计/ }));
  expect(await screen.findByText("7 条")).toBeVisible();
  expect(location.pathname + location.search).toBe("/teacher/assistant-stats?course=80&classroom_id=14");
  expect(requestedUrls.some((u) => u.includes("/analytics/assistant") && u.includes("classroom_id=14"))).toBe(true);

  // Switch to "全部班级（含已归档）" and navigate to 统计总览 -> requests scope=all!
  await user.click(screen.getByRole("button", { name: "统计班级" }));
  await user.click(await screen.findByRole("menuitemradio", { name: /全部班级（含已归档 1）/ }));
  await user.click(screen.getByRole("tab", { name: /统计总览/ }));
  await waitFor(() =>
    expect(requestedUrls.some((u) => u.includes("/insights") && u.includes("scope=all"))).toBe(true),
  );
  expect(screen.getByRole("button", { name: "统计班级" })).toHaveTextContent("全部班级（含归档）");

  // Switch to archived class 21 via submenu -> archived badge & notice
  await user.click(screen.getByRole("button", { name: "统计班级" }));
  const archivedTrigger = await screen.findByRole("menuitem", { name: /已归档/ });
  archivedTrigger.focus();
  await user.keyboard("{ArrowRight}");
  await user.click(await screen.findByRole("menuitemradio", { name: "2025秋历史班" }));
  expect(await screen.findByRole("status")).toHaveTextContent("已归档班级");
  expect(screen.getByRole("button", { name: "统计班级" })).toHaveTextContent("已归档");

  // Switch to failing class 15 -> clears data & allows reset to active
  await user.click(screen.getByRole("button", { name: "统计班级" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "计科二班" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("计科二班统计服务异常");
  await user.click(screen.getByRole("button", { name: "切回全部在教班级" }));
  expect(await screen.findByRole("button", { name: "统计班级" })).toHaveTextContent("全部在教班级");

  // F-G04: logout clears analytics-scope:* from sessionStorage
  expect(sessionStorage.getItem("analytics-scope:1:80")).not.toBeNull();
  await user.click(screen.getByRole("button", { name: /王老师/ }));
  await user.click(await screen.findByRole("menuitem", { name: "退出账号" }));
  await waitFor(() => expect(sessionStorage.getItem("analytics-scope:1:80")).toBeNull());
});

it("degrades analytics topbar picker to plain text when course has only 1 active class, cleans invalid classroom_id (F-G03), and defaults archived-only course to scope=all (F-G05)", async () => {
  // Pure analytics-scope URL param parsing & serialization edge cases
  expect(parseClassroomIdParam("abc")).toBeNull();
  expect(parseClassroomIdParam("0")).toBeNull();
  expect(parseClassroomIdParam("42")).toBe(42);
  expect(readAnalyticsScope("?course=85&classroom_id=abc&scope=all")).toEqual({ kind: "all" });
  expect(readAnalyticsScope("?course=82&classroom_id=abc")).toEqual({ kind: "active" });
  expect(readAnalyticsScope("?course=82&classroom_id=14")).toEqual({ kind: "room", id: 14 });
  const params = new URLSearchParams("course=85&classroom_id=abc");
  writeAnalyticsScope(params, { kind: "all" });
  expect(params.toString()).toBe("course=85&scope=all");

  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/insights?course=82&classroom_id=999");
  const urls: string[] = [];
  let releaseArchivedClasses!: () => void;
  const archivedClassesReady = new Promise<void>((resolve) => {
    releaseArchivedClasses = resolve;
  });
  let delayClasses = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([
      { id: 82, name: "单班课程", teacher_id: 1 },
      { id: 83, name: "仅归档课程", teacher_id: 1 },
    ]);
    if (isClassroomsUrl(url)) {
      if (delayClasses) await archivedClassesReady;
      return json([
        { id: 201, name: "唯一在教班", course_id: 82, status: "active" },
        { id: 301, name: "历史归档班", course_id: 83, status: "archived" },
      ]);
    }
    if (url.includes("/insights")) {
      const p = new URL(url, location.origin).searchParams;
      return json({
        name: url.includes("/83/") ? "仅归档课程" : "单班课程",
        teacher: "王老师",
        scope: { classroom_id: null, scope: p.get("scope") ?? "active", room_count: 1, archived_only: false },
        totals: { classrooms: 1, students: 10 },
        usage: {},
        assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
        classrooms: [],
      });
    }
    return json([]);
  }));

  const { unmount } = render(<App />);
  // F-G03: invalid classroom_id=999 removed and notice shown WITHOUT sending bogus /insights?classroom_id=999
  const scopeNotice = await screen.findByText(/链接中的班级不可用，已显示全部在教班级/);
  expect(scopeNotice.closest('[role="status"]')).toBeVisible();
  expect(location.search).toBe("?course=82");
  expect(urls.some((u) => u.includes("/insights") && u.includes("classroom_id=999"))).toBe(false);
  expect(screen.getByLabelText("统计班级")).toHaveTextContent("唯一在教班");
  expect(screen.queryByRole("button", { name: "统计班级" })).not.toBeInTheDocument();
  unmount();

  // P2-8 + F-G05: malformed classroom_id=abc on archived-only course waits for classes, defaults to scope=all, and reports archived fallback
  delayClasses = true;
  history.replaceState({}, "", "/teacher/insights?course=83&classroom_id=abc");
  render(<App />);
  releaseArchivedClasses();
  const archNotice = await screen.findByText(/链接中的班级不可用，已显示全部班级（含归档）/);
  expect(archNotice.closest('[role="status"]')).toBeVisible();
  expect(location.search).toBe("?course=83&scope=all");
  expect(urls.some((u) => u.includes("/83/insights") && u.includes("scope=all"))).toBe(true);
  expect(await screen.findByRole("button", { name: "统计班级" })).toHaveTextContent("全部班级（含归档）");
});

it("P1-3: restores previous active scope on browser back after switching to a single classroom", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/insights?course=84");
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 84, name: "回退测试课", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json([
      { id: 401, name: "一班", course_id: 84, status: "active" },
      { id: 402, name: "二班", course_id: 84, status: "active" },
    ]);
    if (url.includes("/insights")) {
      const p = new URL(url, location.origin).searchParams;
      const rid = p.get("classroom_id") ? Number(p.get("classroom_id")) : null;
      return json({
        name: "回退测试课",
        teacher: "王老师",
        scope: { classroom_id: rid, scope: p.get("scope") ?? "active", room_count: rid ? 1 : 2, archived_only: false },
        totals: { classrooms: rid ? 1 : 2, students: rid ? 15 : 30 },
        usage: {},
        assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
        classrooms: [],
      });
    }
    return json([]);
  }));

  const user = userEvent.setup();
  render(<App />);
  const picker = await screen.findByRole("button", { name: "统计班级" });
  expect(picker).toHaveTextContent("全部在教班级");

  // Save initial entry (after App stamps history.state) and switch to 二班
  const initialState = history.state;
  const initialHref = location.href;
  await user.click(picker);
  await user.click(await screen.findByRole("menuitemradio", { name: "二班" }));
  expect(await screen.findByRole("button", { name: "统计班级" })).toHaveTextContent("二班");
  expect(location.search).toContain("classroom_id=402");

  // Simulate Browser Back to initial `?course=84` (no explicit scope param in URL!)
  history.replaceState(initialState, "", initialHref);
  fireEvent(window, new PopStateEvent("popstate", { state: initialState }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "统计班级" })).toHaveTextContent("全部在教班级"),
  );
  expect(sessionStorage.getItem("analytics-scope:1:84")).toBe("active");
});

it("isolates route and floating MyVoicesDialog failures in App while keeping sidebar navigation and retry/close operable", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  setToken("admin-session");
  shouldCrashSystemRoute = true;
  shouldRejectVoicesChunk = true;
  history.replaceState({}, "", "/teacher/system");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/auth/me")) return json({ id: 1, name: "管理员", role: "admin" });
      if (url.endsWith("/admin/overview")) return json({ items: [] });
      return json([]);
    }),
  );

  const user = userEvent.setup();
  render(<App />);

  // RouteErrorBoundary catches the subtree throw while keeping sidebar interactive and MyVoicesDialog deferred
  expect(await screen.findByRole("alert")).toHaveTextContent("全站设置渲染失败");
  expect(screen.getByRole("navigation", { name: "工作台导航" })).toBeVisible();
  expect(voicesMountedCount).toBe(0);

  // Navigating via sidebar automatically resets RouteErrorBoundary
  await user.click(screen.getByRole("link", { name: "全站运行概览" }));
  expect(await screen.findByRole("heading", { name: "全站运行概览" })).toBeVisible();
  expect(location.pathname).toBe("/teacher/overview");

  // Navigating back to system and recovering via "重试"
  await user.click(screen.getByRole("link", { name: "模型库" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("全站设置渲染失败");
  shouldCrashSystemRoute = false;
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("heading", { name: "全站设置面板" })).toBeVisible();

  // Trigger MyVoicesDialog lazy load rejection: workbench stays operable, close dismisses, retry recovers
  expect(voicesMountedCount).toBe(0);
  await user.click(screen.getByRole("button", { name: /管理员/ }));
  await user.click(await screen.findByRole("menuitem", { name: "我的音色" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("声音分包加载失败");
  await user.click(screen.getByRole("link", { name: "全站运行概览" }));
  expect(await screen.findByRole("heading", { name: "全站运行概览" })).toBeVisible();
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /管理员/ }));
  await user.click(await screen.findByRole("menuitem", { name: "我的音色" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("声音分包加载失败");
  shouldRejectVoicesChunk = false;
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("dialog", { name: "我的声音弹窗" })).toBeVisible();
  expect(voicesMountedCount).toBeGreaterThan(0);
  errSpy.mockRestore();
});

it("resets RouteErrorBoundary automatically on resetKey change and retries rejected lazyRoute chunks", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const user = userEvent.setup();

  let attempts = 0;
  const FlakyLazyPage = lazyRoute(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("异步分包下载失败");
    return { default: () => <h2>恢复后的懒加载页面</h2> };
  });

  const ThrowOnRoomA = ({ room }: { room: string }) => {
    if (room === "A") throw new Error("班级 A 异常");
    return <h2>班级 {room} 正常</h2>;
  };

  const view = render(
    <RouteErrorBoundary resetKey="room:A">
      <ThrowOnRoomA room="A" />
    </RouteErrorBoundary>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("班级 A 异常");
  view.rerender(
    <RouteErrorBoundary resetKey="room:B">
      <ThrowOnRoomA room="B" />
    </RouteErrorBoundary>,
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "班级 B 正常" })).toBeVisible();
  view.unmount();

  render(
    <RouteErrorBoundary resetKey="flaky-1">
      <Suspense fallback={<div>加载中…</div>}>
        <FlakyLazyPage />
      </Suspense>
    </RouteErrorBoundary>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("异步分包下载失败");
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("heading", { name: "恢复后的懒加载页面" })).toBeVisible();
  expect(attempts).toBe(2);
  errSpy.mockRestore();
});

it("sends zero extra /teacher/judge/service requests when switching across all 5 non-judge analytics tabs and reuses App judgeStatus badge", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/insights?course=80");
  const judgeProbeUrls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/teacher/judge/service")) {
        judgeProbeUrls.push(url);
        return json({
          paused: false,
          health: { status: "healthy", latency_ms: 12 },
          checked_at: "2026-12-01T00:00:00Z",
          worker_seen_at: "2026-12-01T00:00:00Z",
          worker_alive: true,
          counts: { submission_unknown: 2, infrastructure_error: 0 },
          global_counts: null,
          events: [],
        });
      }
      if (url.includes("/teacher/judge/submissions")) {
        return json({ items: [], total: 0 });
      }
      if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
      if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python程序设计", teacher_id: 1 }]);
      if (isClassroomsUrl(url)) return json([{ id: 14, name: "计科一班", course_id: 80, status: "active" }]);
      if (url.includes("/insights")) {
        return json({
          name: "Python程序设计",
          teacher: "王老师",
          totals: { classrooms: 1, students: 10 },
          usage: {},
          assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
        });
      }
      if (url.includes("/activity-report")) return json({ students: [], activities: [] });
      if (url.includes("/analytics/mistakes")) {
        return json({
          course_id: 80,
          classroom_id: null,
          scope: "active",
          source: "all",
          classrooms: [{ id: 14, name: "计科一班", status: "active" }],
          chapters: [],
          summary: {
            total_wrong_attempts: 0,
            total_attempts: 0,
            overall_error_rate: 0,
            affected_students: 0,
            wrong_question_count: 0,
            weak_kp_count: 0,
            students: 0,
            question_count: 0,
            first_wrong_students: 0,
            unresolved_students: 0,
            point_count: 0,
            unresolved_kp_count: 0,
            unlinked_question_count: 0,
            by_source: {
              inline: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
              practice: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
              assessment: { attempts: 0, wrong_attempts: 0, error_rate: 0 },
            },
          },
          knowledge_points: [],
          questions: { total: 0, page: 1, size: 10, items: [] },
        });
      }
      if (url.includes("/analytics/assistant")) {
        return json({
          course_id: 80,
          classroom_id: null,
          scope: "active",
          scene: "all",
          view: "overview",
          classrooms: [{ id: 14, name: "计科一班", status: "active" }],
          chapter_options: [],
          summary: {
            total_questions: 0,
            total_sessions: 0,
            asking_students: 0,
            learning_questions: 0,
            practice_questions: 0,
            inline_exercise_questions: 0,
            roster_students: 10,
            recent_7d_questions: 0,
            page_hotspot_count: 0,
            question_hotspot_count: 0,
          },
          trend: { granularity: "day", items: [] },
          chapters: [],
          page_hotspots: [],
          question_hotspots: [],
        });
      }
      return json([]);
    }),
  );

  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "学期统计" });
  await waitFor(() => expect(judgeProbeUrls).toHaveLength(1));
  expect(judgeProbeUrls[0]).toBe("/api/teacher/judge/service?classroom_id=14");

  // Reuses App's deduplicated judgeStatus for both sidebar badge and 判题监控 tab badge
  expect(await screen.findByText("2 待核查")).toBeVisible();
  expect(within(screen.getByRole("tab", { name: /判题监控/ })).getByText("2")).toBeVisible();

  // Repeatedly switch across all 5 non-judge analytics tabs (8 transitions) -> 0 new /teacher/judge/service requests
  const transitions: Array<[RegExp, string]> = [
    [/任务点明细/, "/teacher/details"],
    [/学生成绩/, "/teacher/grades"],
    [/错题与薄弱点/, "/teacher/mistakes"],
    [/AI 助教统计/, "/teacher/assistant-stats"],
    [/统计总览/, "/teacher/insights"],
    [/任务点明细/, "/teacher/details"],
    [/AI 助教统计/, "/teacher/assistant-stats"],
    [/学生成绩/, "/teacher/grades"],
  ];
  for (const [tabPattern, expectedPath] of transitions) {
    await user.click(screen.getByRole("tab", { name: tabPattern }));
    await waitFor(() => expect(location.pathname).toBe(expectedPath));
  }
  expect(judgeProbeUrls).toHaveLength(1);

  // Entering 判题监控 fetches live status via Judge itself; leaving back to non-judge tabs adds 0 extra probes
  await user.click(screen.getByRole("tab", { name: /判题监控/ }));
  await waitFor(() => expect(location.pathname).toBe("/teacher/judge"));
  await screen.findByText("服务连接状态", undefined, { timeout: 5000 });
  await waitFor(() => expect(judgeProbeUrls.length).toBeGreaterThanOrEqual(2));
  const countAfterJudgeTab = judgeProbeUrls.length;

  await user.click(screen.getByRole("tab", { name: /统计总览/ }));
  await waitFor(() => expect(location.pathname).toBe("/teacher/insights"));
  await user.click(screen.getByRole("tab", { name: /任务点明细/ }));
  await waitFor(() => expect(location.pathname).toBe("/teacher/details"));
  expect(judgeProbeUrls).toHaveLength(countAfterJudgeTab);
});

it("updates document.title dynamically across login, hub, course, and admin routes, aligns topbar 体验小镇 height to h-8, and shares inbox summary on /teacher/guide", async () => {
  // 1) Unauthenticated login view sets 登录 · 教学工作台 and uses pronoun-free subtitle
  const loginView = render(<App />);
  await waitFor(() => expect(document.title).toBe("登录 · 教学工作台"));
  expect(screen.getByText("使用教师或管理员账号登录。")).toBeVisible();
  expect(screen.queryByText(/[你您]/)).not.toBeInTheDocument();
  loginView.unmount();

  // 2) Authenticated admin navigates Hub -> Course Overview -> Courseware -> Admin Global Classes
  setToken("admin-session");
  history.replaceState({}, "", "/teacher/courses");
  const requestedUrls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requestedUrls.push(url);
      if (url.includes("/creation/notices/")) return json([]);
      if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "admin" });
      if (url.endsWith("/teacher/courses")) {
        return json([{ id: 9, name: "Python程序设计", teacher_id: 1, teacher_name: "王老师" }]);
      }
      if (isClassroomsUrl(url)) {
        return json([{ id: 14, name: "计科一班", course_id: 9, status: "active", student_count: 30 }]);
      }
      if (url.endsWith("/preparation-summary")) {
        return json(overview({
          classrooms: [{ id: 14, name: "计科一班", join_code: "PY1001", student_count: 30 }],
          student_count: 30,
          chapter_count: 1,
          material_count: 1,
          ready_material_count: 1,
          narratable_material_count: 0,
          narration_accepted_pages: 0,
          narration_draft_pages: 0,
          audio_ready_pages: 0,
          knowledge_point_count: 2,
          ready_question_count: 3,
          draft_question_count: 0,
          published_practice_count: 1,
          published_assessment_count: 1,
          required_reading_count: 1,
          open_chapter_count: 1,
          scheduled_chapter_count: 0,
        }));
      }
      if (url.includes("/catalog")) {
        return json({
          chapters: [{ id: 1, title: "第一章", order_index: 1 }],
          knowledge_points: [],
          activities: [],
          npcs: [],
        });
      }
      if (url.includes("/synthesis/inbox")) {
        return json({ active_count: 0, failed_keys: [], review: { total: 0, material_count: 0, question_count: 0, narration_count: 0 } });
      }
      if (url.includes("/admin/overview")) return json({ items: [] });
      if (url.includes("/classrooms/management")) return json([]);
      return json({ items: [], jobs: [], chapters: [] });
    }),
  );

  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "欢迎，王老师 老师" });
  expect(
    screen.getByText("在此管理负责的课程、课程包导入导出与个人配音音色。"),
  ).toBeVisible();
  expect(screen.queryByText(/您负责的课程/)).not.toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("我的课程 · 教学工作台"));

  // Enter course overview (/teacher/guide?course=9)
  await user.click(await screen.findByRole("button", { name: "进入课程" }));
  await screen.findByRole("heading", { name: "Python程序设计" });
  await waitFor(() => expect(document.title).toBe("课程概览 · Python程序设计"));

  // Topbar 体验小镇 button has h-8 matching 相邻 待处理 & account menu
  const townBtn = screen.getByRole("button", { name: /体验小镇/ });
  expect(townBtn.className).toContain("h-8");

  await waitFor(() => expect(requestedUrls.filter((u) =>
    u === "/api/teacher/courses/9/synthesis/inbox")).toHaveLength(1));
  expect(requestedUrls.some((url) => url.includes("/content-review/summary"))).toBe(false);

  // Switch to 备课与章节
  await user.click(screen.getByRole("link", { name: /备课与章节/ }));
  await waitFor(() => expect(document.title).toBe("备课与章节 · Python程序设计"));

  // Switch to Admin -> 课程与班级 -> 教学班级
  await user.click(screen.getByRole("button", { name: /王老师/ }));
  await user.click(await screen.findByRole("menuitem", { name: /进入平台管理台/ }));
  await waitFor(() => expect(document.title).toBe("平台管理台 · 全站运行概览"));
  await user.click(screen.getByRole("link", { name: "课程与班级" }));
  await user.click(await screen.findByRole("tab", { name: "教学班级" }));
  await waitFor(() => expect(document.title).toBe("平台管理台 · 教学班级"));
});

it("guides empty package import in CreateCourseDialog, clears prefilled name until package selected, removes cancel X icon, and navigates to 课程包中心", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/courses");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/auth/me")) return json({ id: 7, name: "林老师", role: "teacher" });
      if (url.endsWith("/teacher/courses")) return json([]);
      if (isClassroomsUrl(url)) return json([]);
      if (url.endsWith("/teacher/course/packages")) return json({ items: [], unavailable: 0 });
      return json({ items: [] });
    }),
  );

  const user = userEvent.setup();
  render(<App />);
  const [createBtn] = await screen.findAllByRole("button", { name: /创建新课程/ });
  await user.click(createBtn);

  const dialog = await screen.findByRole("dialog", { name: "创建新课程" });
  const nameInput = within(dialog).getByLabelText("课程名称");
  expect(nameInput).toHaveValue("林老师的课程");

  // Cancel button has no redundant X svg icon
  const cancelBtn = within(dialog).getByRole("button", { name: "取消" });
  expect(cancelBtn.querySelector("svg")).toBeNull();

  // Switch to 导入课程包 when 0 packages available -> clears misleading prefill, disables submit, shows shortcut to 课程包中心
  await user.click(within(dialog).getByRole("radio", { name: /导入课程包/ }));
  expect(nameInput).toHaveValue("");
  expect(nameInput).toHaveAttribute("placeholder", expect.stringContaining("课程包"));
  expect(within(dialog).getByRole("button", { name: "导入并进入课程" })).toBeDisabled();

  const goPackagesBtn = await within(dialog).findByRole("button", { name: /前往课程包中心/ });
  await user.click(goPackagesBtn);

  // Dialog closes and navigates to /teacher/packages with updated title
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "创建新课程" })).not.toBeInTheDocument());
  expect(location.pathname).toBe("/teacher/packages");
  await waitFor(() => expect(document.title).toBe("课程包中心 · 教学工作台"));
});

it("auto-collapses main sidebar on <= 1280px studio routes, restores user preference on wide screens, and always collapses on deck focus & knowledge graph", async () => {
  const originalWidth = window.innerWidth;
  const setViewportWidth = (width: number) => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: width,
    });
    window.dispatchEvent(new Event("resize"));
  };

  try {
    setViewportWidth(1280);
    setToken("teacher-session");
    history.replaceState({}, "", "/teacher/courseware?course=3");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/creation/notices/")) return json([]);
        if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
        if (url.endsWith("/teacher/courses")) {
          return json([{ id: 3, name: "2026秋 Python 程序设计与人工智能导论", teacher_id: 1 }]);
        }
        if (isClassroomsUrl(url)) {
          return json([{ id: 14, name: "2026秋 周四晚Python", course_id: 3, status: "active" }]);
        }
        if (url.includes("/catalog")) {
          return json({
            chapters: [{ id: 10, title: "第一章", order_index: 1 }],
            knowledge_points: [],
            activities: [],
          });
        }
        if (url.includes("/insights")) {
          return json({
            name: "2026秋 Python 程序设计与人工智能导论",
            teacher: "王老师",
            totals: { classrooms: 1, students: 10 },
            usage: {},
            assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
          });
        }
        return json({ items: [], jobs: [], chapters: [], material_count: 0, question_count: 0 });
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    // Wait for the course-scoped workbench before taking a reference to its navigation.
    const courseSwitcher = await screen.findByRole("combobox", { name: "切换课程" });
    expect(courseSwitcher).toHaveAttribute("title", "2026秋 Python 程序设计与人工智能导论");
    expect(courseSwitcher.className).toContain("max-w-[min(24rem,36vw)]");

    // 1. At 1280px on default 备课与章节 (/teacher/courseware?course=3), sidebar auto-collapses
    const expandBtn = screen.getByRole("button", { name: "展开导航" });
    expect(expandBtn).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".workbench")).toHaveClass("sidebar-collapsed");

    // 2. Manual expand works without mutating stored user preference
    await user.click(expandBtn);
    expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("pythontopia_sidebar_collapsed")).toBeNull();

    // 3. Resizing to wide desktop (1440px) restores expanded sidebar preference on default chapter view
    await act(async () => {
      setViewportWidth(1440);
    });
    expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector(".workbench")).not.toHaveClass("sidebar-collapsed");

    // 4. Entering Deck Focus Mode (?material=50) on wide desktop (1440px) still auto-collapses
    await act(async () => {
      history.pushState({}, "", "/teacher/courseware?course=3&material=50");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");

    // 5. Exiting Deck Focus Mode back to default chapter view at 1440px restores expanded sidebar
    await act(async () => {
      history.pushState({}, "", "/teacher/courseware?course=3");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");

    // 6. Knowledge graph (/teacher/content-graph) still auto-collapses even at 1440px
    await act(async () => {
      history.pushState({}, "", "/teacher/content-graph?course=3");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");

    // 7. Back to default chapter view at 1280px auto-collapses again; leaving to 学期统计 restores expanded
    await act(async () => {
      setViewportWidth(1280);
      history.pushState({}, "", "/teacher/courseware?course=3");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("link", { name: /学期统计/ }));
    expect(location.pathname).toBe("/teacher/insights");
    expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");
  } finally {
    setViewportWidth(originalWidth);
  }
});
