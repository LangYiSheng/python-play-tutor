import { it, expect, vi, afterEach } from "vitest";
import { Suspense } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import { RouteErrorBoundary, lazyRoute, resetLazyRoutes } from "../src/components/route-error-boundary";
import { setToken } from "../src/lib/api";
import { Toaster } from "../src/components/ui/toast";
import type * as ActivitiesPageModule from "../src/features/activities/activities-page";
import type * as CourseWorkspaceModule from "../src/pages/course-workspace";

let shouldCrashSystemRoute = false;
let shouldRejectVoicesChunk = false;
let crashActivitiesClassroomId: number | null = null;
let shouldCrashCoursePicker = false;
let voicesMountedCount = 0;

vi.mock("../src/features/management/settings", () => ({
  GlobalSettings: () => {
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
vi.mock("../src/features/activities/activities-page", async (importOriginal) => {
  const actual = await importOriginal<typeof ActivitiesPageModule>();
  return {
    ...actual,
    LearningTasks: (props: Parameters<typeof actual.LearningTasks>[0]) => {
      if (crashActivitiesClassroomId !== null && props.classroomId === crashActivitiesClassroomId) {
        throw new Error(`班级 ${props.classroomId} 学习任务异常`);
      }
      return <actual.LearningTasks {...props} />;
    },
  };
});
vi.mock("../src/pages/course-workspace", async (importOriginal) => {
  const actual = await importOriginal<typeof CourseWorkspaceModule>();
  return {
    ...actual,
    CoursePicker: (props: Parameters<typeof actual.CoursePicker>[0]) => {
      if (shouldCrashCoursePicker) {
        throw new Error("课程卡片渲染异常");
      }
      return <actual.CoursePicker {...props} />;
    },
  };
});
vi.mock("../src/features/courseware/courseware-page", async () => {
  const { useDraft } = await import("../src/lib/drafts");
  return { CoursewarePage: () => { useDraft(true); return <input aria-label="未保存资料" defaultValue="保留草稿" />; } };
});
vi.mock("../src/features/content-workspace/knowledge-graph", () => ({
  KnowledgeGraph: ({ courseId, initialReview }: { courseId: number; initialReview?: { materialId?: number } }) =>
    <><h1>图谱课程 {courseId}</h1>{initialReview && <aside aria-label="待审批">{initialReview.materialId ?? "全部课件"}</aside>}</>,
}));
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
const isClassroomsUrl = (url: string) => new URL(url, location.origin).pathname.endsWith("/classrooms");
afterEach(() => {
  shouldCrashSystemRoute = false;
  shouldRejectVoicesChunk = false;
  crashActivitiesClassroomId = null;
  shouldCrashCoursePicker = false;
  voicesMountedCount = 0;
  resetLazyRoutes(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setToken(null);
  history.replaceState({}, "", "/");
});
it("带课程 ID 的审核链接在刷新后仍定位到原资料", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/content-review?course=10&material_id=16");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => json(url.endsWith("/auth/me")
    ? {id: 81, name: "教师", role: "teacher"} : url.endsWith("/teacher/courses") ? [{id: 10, name: "课程甲"}] : [])));
  render(<App/>);
  expect(await screen.findByRole("heading", {name: "图谱课程 10"})).toBeVisible();
  expect(location.pathname).toBe("/teacher/content-graph");
  expect(screen.getByLabelText("待审批")).toHaveTextContent("16");
  expect(screen.queryByLabelText("当前班级")).not.toBeInTheDocument();
});
it("cancelling draft discard prevents class creation and keeps the current class and draft", async () => {
  setToken("test-session");
  history.replaceState({}, "", "/teacher/materials?course=1");
  const create = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") { create(); return json({ id: 2, name: "新班级" }); }
    return json(url.endsWith("/auth/me") ? { id: 1, name: "教师", role: "teacher" } : [{ id: 1, name: "原班级" }]);
  }));
  vi.spyOn(window, "confirm").mockReturnValue(false);
  const user = userEvent.setup();
  render(<App />);
  await screen.findByLabelText("未保存资料");
  expect(location.pathname + location.search).toBe("/teacher/courseware?course=1");
  expect(screen.queryByRole("button", { name: "创建班级" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "班级管理" }));
  expect(window.confirm).toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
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
  render(<App />);
  await screen.findByRole("heading", { name: "课程选择" });
  expect(screen.queryByRole("link", { name: "教师管理" })).toBeNull();
  await userEvent.click(screen.getByRole("link", { name: "进入后台" }));
  for (const name of ["全局概览", "课程管理", "班级管理", "课程包管理", "教师管理", "学生管理", "任务管理", "评测管理", "全站设置"]) {
    expect(screen.getByRole("link", { name })).toBeVisible();
  }
  expect(screen.queryByRole("link", { name: "课程包" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("当前班级")).not.toBeInTheDocument();
});
it("distinguishes global and classroom navigation and exposes the sidebar's toggle state", async () => {
  setToken("admin-session");
  history.replaceState({}, "", "/teacher/content-graph?course=3");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "管理员", role: "admin" });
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
  await screen.findByRole("heading", { name: "图谱课程 3" });
  expect(screen.queryByLabelText("待审批")).not.toBeInTheDocument();
  for (const group of [
    ["开课引导", "班级管理", "学情统计", "定时开放"], ["章节与课件", "题库与组卷", "学习任务", "任务管理", "评测管理"],
  ]) {
    const icons = group.map(name => {
      const icon = screen.getByRole("link", { name }).querySelector("svg");
      expect(icon).toHaveAttribute("aria-hidden", "true");
      return icon!.innerHTML;
    });
    expect(new Set(icons).size).toBe(group.length);
  }
  const toggle = screen.getByRole("button", { name: "收起导航" });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toContainElement(screen.getByRole("navigation", { name: "课程导航" }));

  // Independent chevron button toggles the statistics submenu without changing the active route
  const statsToggle = screen.getByRole("button", { name: "展开学情统计子菜单" });
  expect(statsToggle).toHaveAttribute("aria-expanded", "false");
  await user.click(statsToggle);
  expect(screen.getByRole("button", { name: "收起学情统计子菜单" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("link", { name: "任务点明细" })).toBeVisible();
  expect(screen.getByRole("link", { name: "学生成绩" })).toBeVisible();
  expect(screen.getByRole("link", { name: "错题与薄弱点" })).toBeVisible();
  expect(screen.getByRole("link", { name: "AI 助教统计" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "学情洞察" })).not.toBeInTheDocument();
  expect(location.pathname).toBe("/teacher/content-graph");

  await user.click(screen.getByRole("button", { name: "收起学情统计子菜单" }));
  expect(screen.queryByRole("link", { name: "学生成绩" })).toBeNull();

  // Collapsing the sidebar removes hidden submenu chevron from Tab order and assistive tree,
  // then clicking '学情统计' expands the sidebar, opens the submenu, and navigates to insights
  await user.click(toggle);
  expect(screen.getByRole("button", { name: "展开导航" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: /学情统计子菜单/ })).not.toBeInTheDocument();
  const hiddenToggle = document.querySelector<HTMLButtonElement>(".nav-group-toggle")!;
  expect(hiddenToggle).toHaveAttribute("tabindex", "-1");
  expect(hiddenToggle).toHaveAttribute("aria-hidden", "true");
  await user.click(screen.getByRole("link", { name: "学情统计" }));
  expect(location.pathname).toBe("/teacher/insights");
  expect(screen.getByRole("button", { name: "收起导航" })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "收起学情统计子菜单" })).not.toHaveAttribute("tabindex", "-1");
  expect(screen.getByRole("link", { name: "错题与薄弱点" })).toBeVisible();
});
it("redirects a teacher from an admin deep link without loading site-wide data", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/overview");
  const fetch = vi.fn(async (url: string) => json(url.endsWith("/auth/me")
    ? { id: 2, name: "教师", role: "teacher" } : []));
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  await screen.findByRole("heading", { name: "课程选择" });
  expect(location.pathname).toBe("/teacher/courses");
  expect(screen.queryByRole("link", { name: "全局概览" })).not.toBeInTheDocument();
  expect(fetch.mock.calls.some(([url]) => url.includes("/api/admin/"))).toBe(false);
});

it("已有班级的课程进入班级管理，洞察汇总两班，成绩页按所选班级显示零分、待判定和未交", async () => {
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
  expect(location.pathname).toBe("/teacher/classes");
  expect(await screen.findByRole("heading", {name: "班级管理"})).toBeVisible();
  await user.click(screen.getByRole("link", { name: "学情统计" }));
  expect(location.pathname).toBe("/teacher/insights");
  expect(await screen.findByText("200")).toBeVisible();
  expect(screen.queryByLabelText("当前班级")).toBeNull();
  expect(screen.getByRole("link", { name: "错题与薄弱点" })).toBeVisible();
  expect(screen.getByRole("link", { name: "AI 助教统计" })).toBeVisible();
  await user.click(screen.getByRole("link", { name: "学生成绩" }));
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
  expect(screen.getByText(/教学班 · 周四班/)).toBeVisible();
  expect(screen.queryByRole("heading", {name:"另一门课"})).toBeNull();
  expect(screen.queryByRole("link", {name:"进入后台"})).toBeNull();
  await user.click(screen.getByRole("button", {name:"循环的更多操作"}));
  await user.click(await screen.findByRole("menuitem", {name:"导出课程包"}));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/teacher/courses/31/export", expect.anything()));
  await user.click(screen.getByRole("button", {name:/欢迎，林老师/}));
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
    if (url.endsWith("/onboarding")) return json(emptyOnboarding);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole("button", {name:"创建新课程"}));
  const nameInput = screen.getByLabelText("课程名称");
  expect(nameInput).toHaveValue("林老师的课程");
  const submit = screen.getByRole("button", {name:"创建课程"});
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole("radio", {name:"导入课程包"}));
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole("combobox", {name:"课程包"}));
  await user.click(await screen.findByRole("option", {name:/长课程名称/}));
  expect(nameInput).toHaveValue("长课程名称");
  await user.click(screen.getByRole("radio", {name:"创建空课程"}));
  expect(nameInput).toHaveValue("林老师的课程");
  await user.clear(nameInput);
  await user.type(nameInput, "新课程");
  await user.click(screen.getByRole("radio", {name:"导入课程包"}));
  expect(nameInput).toHaveValue("新课程");
  await user.click(submit);
  await waitFor(() => expect(writes[0]).toMatchObject({url:"/api/teacher/course/packages/create-course",body:{name:"新课程",package_key:"sample",request_id:expect.any(String)}}));
  expect(location.pathname + location.search).toBe("/teacher/guide?course=42");
  expect(await screen.findByRole("heading", {name: "开课引导"})).toBeVisible();

  await user.click(screen.getByRole("link", {name: "返回课程选择"}));
  await user.click(await screen.findByRole("button", {name:"创建新课程"}));
  expect(screen.getByLabelText("课程名称")).toHaveValue("林老师的课程");
  await user.click(screen.getByRole("radio", {name:"创建空课程"}));
  await user.click(screen.getByRole("button", {name:"创建课程"}));
  await waitFor(() => expect(writes[1]).toEqual({url:"/api/teacher/courses",body:{name:"林老师的课程"}}));
  expect(location.pathname + location.search).toBe("/teacher/guide?course=43");
  await user.click(await screen.findByRole("button", {name: "创建第一个班级"}));
  expect(screen.getByLabelText("班级名称")).toHaveValue("一班");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", {name: "创建班级"}));
  await waitFor(() => expect(writes[2]).toEqual({url:"/api/teacher/courses/43/classrooms",body:{name:"一班"}}));

  await user.click(screen.getByRole("button", {name: "稍后设置"}));
  expect(await screen.findByRole("heading", {name: "邀请或导入学生"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: "下一步"}));
  expect(await screen.findByRole("heading", {name: "创建章节并上传课件"})).toBeVisible();
  expect(screen.getByRole("button", {name: "拖动课件至此或点击选择文件上传"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: "上一步"}));
  await user.click(screen.getByRole("button", {name: "上一步"}));
  expect(await screen.findByRole("heading", {name: "创建第一个班级"})).toBeVisible();
  expect(screen.getByText(/已跳过/)).toBeVisible();
  await user.click(screen.getByRole("button", {name: "全部步骤总览"}));
  expect(screen.getByRole("list", {name: "开课步骤总览"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: /开放做好的章节/}));
  expect(await screen.findByRole("heading", {name: "开放做好的章节"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: "完成引导"}));
  expect(await screen.findByRole("heading", {name: "基础引导已浏览完毕"})).toBeVisible();
  await user.click(screen.getByRole("button", {name: /第 3 步：创建章节并上传课件/}));
  const fileInput = document.querySelector<HTMLInputElement>(".setup-dropzone input[type='file']")!;
  await user.upload(fileInput, new File(["# 讲义"], "第一章讲义.md", {type: "text/markdown"}));
  const uploadDialog = await screen.findByRole("dialog", {name: "上传资料"});
  expect(within(uploadDialog).getByLabelText("资料名称")).toHaveValue("第一章讲义");
  await user.click(within(uploadDialog).getByRole("button", {name: "保存资料"}));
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
  const rooms = [{id:31,course_id:30,name:"甲班"}, {id:32,course_id:30,name:"乙班"}, {id:41,course_id:40,name:"丙班"}];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({id:17,name:"老师",role:"teacher"});
    if (url.endsWith("/teacher/courses")) return json([{id:30,name:"甲课"},{id:40,name:"乙课"},{id:50,name:"新课"}]);
    if (isClassroomsUrl(url)) return json(rooms);
    if (url.endsWith('/students')) return json([]);
    return json({items:[],total:0, students:[],activities:[]});
  }));
  render(<App/>);
  expect(await screen.findByRole("button",{name:"当前班级"})).toHaveTextContent("乙班");
  expect(location.search).toBe("?course=30&class=32");
  expect(screen.getByRole("link",{name:"班级管理"})).toHaveAttribute("aria-current","location");
  expect(screen.getByRole("link",{name:"返回班级列表"})).toBeVisible();
  await act(async()=>{ history.pushState({},"","/teacher/grades?course=40"); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect(await screen.findByLabelText("当前班级")).toHaveTextContent("丙班");
  expect(screen.queryByRole("button",{name:"当前班级"})).toBeNull();
  await act(async()=>{ history.pushState({},"","/teacher/grades?course=50"); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect(await screen.findByText("本课程尚未创建班级")).toBeVisible();
  expect(screen.getByRole("button",{name:"创建班级"})).toBeEnabled();
});

it("shows chapter numbers and release states for the selected classroom in learning tasks", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/activities?course=30&class=31&chapter=12");
  const chapters = ["入门", "变量", "循环", "函数"].map((title, index) => ({ id: 11 + index, order_index: index + 1, title }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 17, name: "老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 30, name: "课程" }]);
    if (isClassroomsUrl(url)) return json([{ id: 31, course_id: 30, name: "甲班" }, { id: 32, course_id: 30, name: "乙班" }]);
    if (url.endsWith("/catalog")) return json({ chapters, knowledge_points: [], activities: [] });
    if (url.endsWith("/31/releases")) return json([
      { chapter_id: 11, status: "published", opens_at: null },
      { chapter_id: 12, status: "published", opens_at: "2099-01-01T00:00:00Z" },
      { chapter_id: 13, status: "paused", opens_at: null },
    ]);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole("heading", { name: /第 2 章.*变量/ }, { timeout: 5000 })).toBeVisible();
  expect(screen.getByRole("button", { name: "入门" })).toHaveAccessibleDescription("已开放");
  expect(screen.getByRole("button", { name: "变量" })).toHaveAccessibleDescription("等待开放");
  expect(screen.getByRole("button", { name: "循环" })).toHaveAccessibleDescription("已暂停");
  expect(screen.getByRole("button", { name: "函数" })).toHaveAccessibleDescription("未开放");
  await user.click(screen.getByRole("button", { name: "当前班级" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "乙班" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "入门" })).toHaveAccessibleDescription("未开放"));
  expect(location.search).toBe("?course=30&class=32&chapter=12");
  expect(screen.getByRole("button", { name: "变量" })).toHaveAttribute("aria-current", "page");
});

it("switches to an archived classroom via the archived submenu, hides town entry, and enforces read-only teaching view", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/grades?course=80");
  const rooms = [
    { id: 14, name: "2026春一班", course_id: 80, status: "active" },
    { id: 15, name: "2026春二班", course_id: 80, status: "active" },
    { id: 21, name: "2025秋历史班", course_id: 80, status: "archived" },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 80, name: "Python程序设计", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json(rooms);
    if (url.includes("/activity-report")) {
      const archived = url.includes("/21/");
      return json({
        students: [{ id: 5, name: archived ? "往届学生" : "当前学生", student_id: "00000005", enrolled: true }],
        activities: [{ id: "exam-1", title: "期中测验", chapter: "第一章", results: { 5: { score: archived ? 92 : 76 } } }],
      });
    }
    if (url.endsWith("/catalog")) return json({ chapters: [{ id: 1, title: "第一章", order_index: 1 }], knowledge_points: [], activities: [] });
    if (url.includes("/releases")) return json([{ chapter_id: 1, status: "published", opens_at: null }]);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App />);

  const trigger = await screen.findByRole("button", { name: "当前班级" });
  expect(trigger).toHaveTextContent("2026春一班");
  expect(trigger).not.toHaveTextContent("已归档");
  expect(screen.getByRole("button", { name: "进入小镇" })).toBeVisible();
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
  expect(screen.queryByRole("button", { name: "进入小镇" })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("已归档班级");

  await user.click(screen.getByRole("link", { name: "定时开放" }));
  expect(await screen.findByRole("heading", { name: "章节安排" })).toBeVisible();
  expect(await screen.findByText("第一章")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("已归档");
  expect(screen.queryByRole("button", { name: /暂停/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /立即发布/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /设置定时/ })).not.toBeInTheDocument();
});

it("shows picker when 1 active and 1 archived class exist, and plain text when only 1 active class exists", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/grades?course=81");
  const rooms = [
    { id: 101, name: "在教一班", course_id: 81, status: "active" },
    { id: 102, name: "历史一班", course_id: 81, status: "archived" },
    { id: 201, name: "唯一在教班", course_id: 82, status: "active" },
  ];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 81, name: "有归档课程", teacher_id: 1 }, { id: 82, name: "单班课程", teacher_id: 1 }]);
    if (isClassroomsUrl(url)) return json(rooms);
    return json({ students: [], activities: [] });
  }));
  render(<App />);

  expect(await screen.findByRole("button", { name: "当前班级" })).toHaveTextContent("在教一班");
  await act(async () => {
    history.pushState({}, "", "/teacher/grades?course=82");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(await screen.findByLabelText("当前班级")).toHaveTextContent("唯一在教班");
  expect(screen.queryByRole("button", { name: "当前班级" })).toBeNull();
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
  expect(screen.queryByRole("button", { name: "进入小镇" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("tab", { name: /任务列表/ }));
  expect(await screen.findByText("入门讲义")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("已归档班级");

  await user.click(trigger);
  expect(await screen.findByText("暂无教学中班级")).toBeVisible();
  expect(screen.getByRole("menuitem", { name: /已归档/ })).toHaveTextContent("已归档（1）");
});

it("opens teaching release settings and highlights the clicked chapter from learning tasks, including across pages", async () => {
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/activities?course=30&class=31&chapter=12");
  const titles = ["入门", "变量", "循环", "函数", "列表", "字典", "集合", "文件", "异常", "模块", "类与对象", "综合实战"];
  const chapters = titles.map((title, index) => ({ id: 11 + index, order_index: index + 1, title }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/auth/me")) return json({ id: 17, name: "老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([{ id: 30, name: "课程", teacher_id: 17 }]);
    if (isClassroomsUrl(url)) return json([{ id: 31, course_id: 30, name: "甲班", status: "active" }]);
    if (url.endsWith("/catalog")) return json({ chapters, knowledge_points: [], activities: [] });
    if (url.endsWith("/31/releases")) return json([
      { chapter_id: 11, status: "published", opens_at: null },
      { chapter_id: 12, status: "published", opens_at: "2099-01-01T00:00:00Z" },
      { chapter_id: 22, status: "paused", opens_at: null },
    ]);
    return json([]);
  }));
  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByRole("heading", { name: /第 2 章.*变量/ })).toBeVisible();
  const introSelect = screen.getByRole("button", { name: "入门" });
  const introStatus = screen.getByRole("button", { name: "设置「入门」的定时开放（当前：已开放）" });
  expect(introSelect).toHaveAccessibleDescription("已开放");
  expect(introSelect.contains(introStatus)).toBe(false);

  await user.click(introStatus);
  expect(location.pathname + location.search).toBe("/teacher/teaching?course=30&class=31&chapter=11");
  expect(await screen.findByRole("heading", { name: "章节安排" })).toBeVisible();
  const introRow = (await screen.findByText("入门")).closest("tr")!;
  expect(introRow).toHaveAttribute("data-focused", "true");
  expect(introRow).toHaveAttribute("data-state", "selected");
  expect(introRow).toHaveClass("bg-accent/60");
  expect(within(introRow).getByText("当前定位")).toBeVisible();
  expect(screen.getByText("变量").closest("tr")).not.toHaveAttribute("data-focused");

  await user.click(screen.getByRole("link", { name: "学习任务" }));
  const finalStatus = await screen.findByRole("button", { name: "设置「综合实战」的定时开放（当前：已暂停）" });
  await user.click(finalStatus);
  expect(location.pathname + location.search).toBe("/teacher/teaching?course=30&class=31&chapter=22");
  const finalRow = (await screen.findByText("综合实战")).closest("tr")!;
  expect(finalRow).toHaveAttribute("data-focused", "true");
  expect(within(finalRow).getByText("当前定位")).toBeVisible();
  expect(within(finalRow).getByRole("button", { name: "设置定时" })).toBeVisible();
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
  const enterBtn = await screen.findByRole("button", { name: "进入小镇" });
  await user.click(enterBtn);

  expect(await screen.findByText("浏览器拦截了小镇标签页，请允许打开新标签页后重试")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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
  expect(await screen.findByRole("heading", { name: "错题与薄弱点" })).toBeVisible();
  expect(screen.getByRole("link", { name: "错题与薄弱点" })).toHaveAttribute("aria-current", "page");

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

  await user.click(screen.getByRole("link", { name: "AI 助教统计" }));
  expect(await screen.findByRole("heading", { name: "AI 助教统计" })).toBeVisible();
  expect(location.pathname).toBe("/teacher/assistant-stats");

  await user.click(screen.getByRole("tab", { name: /课件页码/ }));
  await user.click(await screen.findByRole("button", { name: /打开 PPT 页/ }));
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
  await user.click(screen.getByRole("link", { name: "AI 助教统计" }));
  expect(await screen.findByText("7 条")).toBeVisible();
  expect(location.pathname + location.search).toBe("/teacher/assistant-stats?course=80&classroom_id=14");
  expect(requestedUrls.some((u) => u.includes("/analytics/assistant") && u.includes("classroom_id=14"))).toBe(true);

  // Switch to "全部班级（含已归档）" and navigate to 学情统计 -> requests scope=all!
  await user.click(screen.getByRole("button", { name: "统计班级" }));
  await user.click(await screen.findByRole("menuitemradio", { name: /全部班级（含已归档 1）/ }));
  await user.click(screen.getByRole("link", { name: "学情统计" }));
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
  setToken("teacher-session");
  history.replaceState({}, "", "/teacher/insights?course=82&classroom_id=999");
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) return json([
      { id: 82, name: "单班课程", teacher_id: 1 },
      { id: 83, name: "仅归档课程", teacher_id: 1 },
    ]);
    if (isClassroomsUrl(url)) return json([
      { id: 201, name: "唯一在教班", course_id: 82, status: "active" },
      { id: 301, name: "历史归档班", course_id: 83, status: "archived" },
    ]);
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

  // P2-8: malformed classroom_id=abc also shows notice and cleans param
  history.replaceState({}, "", "/teacher/insights?course=82&classroom_id=abc");
  const badView = render(<App />);
  const malformedNotice = await screen.findByText(/链接中的班级不可用，已显示全部在教班级/);
  expect(malformedNotice.closest('[role="status"]')).toBeVisible();
  expect(location.search).toBe("?course=82");
  badView.unmount();

  // P2-8: malformed classroom_id=abc on archived-only course waits for classes and reports archived fallback
  let releaseArchivedClasses!: () => void;
  const archivedClassesReady = new Promise<void>((resolve) => {
    releaseArchivedClasses = resolve;
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) {
      return json([{ id: 83, name: "纯归档课", teacher_id: 1 }]);
    }
    if (isClassroomsUrl(url)) {
      await archivedClassesReady;
      return json([{ id: 302, name: "历史归档班", course_id: 83, status: "archived" }]);
    }
    if (url.includes("/83/insights")) {
      const p = new URL(url, location.origin).searchParams;
      return json({
        name: "纯归档课",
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
  history.replaceState({}, "", "/teacher/insights?course=83&classroom_id=abc");
  const archBadView = render(<App />);
  releaseArchivedClasses();
  const archNotice = await screen.findByText(/链接中的班级不可用，已显示全部班级（含归档）/);
  expect(archNotice.closest('[role="status"]')).toBeVisible();
  expect(location.search).toBe("?course=83&scope=all");
  expect(urls.some((u) => u.includes("/83/insights") && u.includes("scope=all"))).toBe(true);
  archBadView.unmount();

  // F-G05: archived-only course defaults to scope=all
  history.replaceState({}, "", "/teacher/insights?course=83");
  const archDefaultView = render(<App />);
  await waitFor(() =>
    expect(urls.some((u) => u.includes("/83/insights") && u.includes("scope=all"))).toBe(true),
  );
  expect(await screen.findByRole("button", { name: "统计班级" })).toHaveTextContent("全部班级（含归档）");
  archDefaultView.unmount();

  // P2-8: malformed classroom_id=abc&scope=all on a mixed course keeps scope=all and notice matches archived fallback
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.endsWith("/auth/me")) return json({ id: 1, name: "王老师", role: "teacher" });
    if (url.endsWith("/teacher/courses")) {
      return json([{ id: 85, name: "混合课", teacher_id: 1 }]);
    }
    if (isClassroomsUrl(url)) {
      return json([
        { id: 501, name: "在教班", course_id: 85, status: "active" },
        { id: 502, name: "历史班", course_id: 85, status: "archived" },
      ]);
    }
    if (url.includes("/85/insights")) {
      const p = new URL(url, location.origin).searchParams;
      return json({
        name: "混合课",
        teacher: "王老师",
        scope: { classroom_id: null, scope: p.get("scope") ?? "active", room_count: 2, archived_only: false },
        totals: { classrooms: 2, students: 20 },
        usage: {},
        assistant: { learning: { sessions: 0, messages: 0 }, practice: { sessions: 0, messages: 0 } },
        classrooms: [],
      });
    }
    return json([]);
  }));
  history.replaceState({}, "", "/teacher/insights?course=85&classroom_id=abc&scope=all");
  render(<App />);
  const mixedNotice = await screen.findByText(/链接中的班级不可用，已显示全部班级（含归档）/);
  expect(mixedNotice.closest('[role="status"]')).toBeVisible();
  expect(location.search).toBe("?course=85&scope=all");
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

it("keeps sidebar navigation usable when a route throws in RouteErrorBoundary, retries rejected lazy chunks, and defers MyVoicesDialog mount until opened", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  setToken("admin-session");
  shouldCrashSystemRoute = true;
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
  const appView = render(<App />);

  // RouteErrorBoundary catches the subtree throw while keeping the sidebar interactive
  expect(await screen.findByRole("alert")).toHaveTextContent("全站设置渲染失败");
  expect(screen.getByRole("navigation", { name: "工作台导航" })).toBeVisible();
  expect(voicesMountedCount).toBe(0);

  // Navigating via sidebar automatically resets RouteErrorBoundary
  await user.click(screen.getByRole("link", { name: "全局概览" }));
  expect(await screen.findByRole("heading", { name: "全局概览" })).toBeVisible();
  expect(location.pathname).toBe("/teacher/overview");

  // Navigating back to system and recovering via "重试"
  await user.click(screen.getByRole("link", { name: "全站设置" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("全站设置渲染失败");
  shouldCrashSystemRoute = false;
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("heading", { name: "全站设置面板" })).toBeVisible();

  // MyVoicesDialog mounts only when user explicitly opens "我的声音"
  expect(voicesMountedCount).toBe(0);
  await user.click(screen.getByRole("button", { name: /管理员/ }));
  await user.click(await screen.findByRole("menuitem", { name: "我的声音" }));
  expect(await screen.findByRole("dialog", { name: "我的声音弹窗" })).toBeVisible();
  expect(voicesMountedCount).toBeGreaterThan(0);
  appView.unmount();

  // Rejected lazy import chunk recovers when clicking "重试" in RouteErrorBoundary
  let attempts = 0;
  const FlakyLazyPage = lazyRoute(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("异步分包下载失败");
    return { default: () => <h2>恢复后的懒加载页面</h2> };
  });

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

it("keeps workbench operable and allows retry/close when MyVoicesDialog chunk rejects, and isolates CoursePicker inside hub error boundary", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  setToken("admin-session");
  shouldRejectVoicesChunk = true;
  history.replaceState({}, "", "/teacher/overview");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/auth/me")) return json({ id: 1, name: "管理员", role: "admin" });
      if (url.endsWith("/admin/overview")) return json({ items: [] });
      if (url.includes("/admin/accounts")) return json({ items: [], total: 0 });
      if (url.endsWith("/teacher/courses")) return json([{ id: 10, name: "Python导论", teacher_id: 1 }]);
      return json([]);
    }),
  );

  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByRole("heading", { name: "全局概览" })).toBeVisible();

  // Trigger MyVoicesDialog lazy load rejection
  await user.click(screen.getByRole("button", { name: /管理员/ }));
  await user.click(await screen.findByRole("menuitem", { name: "我的声音" }));
  const voicesAlert = await screen.findByRole("alert");
  expect(voicesAlert).toHaveTextContent("声音分包加载失败");

  // Workbench sidebar & main area remain interactive EVEN WHILE voices error alert is shown
  await user.click(screen.getByRole("link", { name: "全站设置" }));
  expect(await screen.findByRole("heading", { name: "全站设置面板" })).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("声音分包加载失败");

  // Clicking "关闭" dismisses the voices error boundary cleanly
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  // Reopen "我的声音" (still rejecting), then recover via "重试"
  await user.click(screen.getByRole("button", { name: /管理员/ }));
  await user.click(await screen.findByRole("menuitem", { name: "我的声音" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("声音分包加载失败");

  shouldRejectVoicesChunk = false;
  await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("dialog", { name: "我的声音弹窗" })).toBeVisible();

  // Navigate to hub (/teacher/courses) while CoursePicker crashes -> hub header & tabs remain interactive!
  await user.click(screen.getByRole("link", { name: "返回课程选择" }));
  shouldCrashCoursePicker = true;
  await user.click(screen.getByRole("tab", { name: "课程包管理" }));
  await waitFor(() => expect(location.pathname).toBe("/teacher/packages"));
  await user.click(screen.getByRole("tab", { name: "课程选择" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("课程卡片渲染异常");
  expect(screen.getByRole("link", { name: "进入后台" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "课程包管理" })).toBeVisible();

  // Switching tab to "课程包管理" resets the hub error boundary while keeping top navigation alive
  await user.click(screen.getByRole("tab", { name: "课程包管理" }));
  await waitFor(() => expect(location.pathname).toBe("/teacher/packages"));
  expect(screen.queryByText("课程卡片渲染异常")).not.toBeInTheDocument();
  errSpy.mockRestore();
});

it("automatically resets RouteErrorBoundary on activities page when switching from failing classroom A to healthy classroom B", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  setToken("teacher-session");
  crashActivitiesClassroomId = 31;
  history.replaceState({}, "", "/teacher/activities?course=30&class=31");
  const chapters = [{ id: 11, order_index: 1, title: "入门与环境" }];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/auth/me")) return json({ id: 17, name: "王老师", role: "teacher" });
      if (url.endsWith("/teacher/courses")) return json([{ id: 30, name: "Python程序设计", teacher_id: 17 }]);
      if (isClassroomsUrl(url)) {
        return json([
          { id: 31, course_id: 30, name: "甲班", status: "active" },
          { id: 32, course_id: 30, name: "乙班", status: "active" },
        ]);
      }
      if (url.endsWith("/catalog")) return json({ chapters, knowledge_points: [], activities: [] });
      if (url.endsWith("/releases")) return json([{ chapter_id: 11, status: "published", opens_at: null }]);
      return json([]);
    }),
  );

  const user = userEvent.setup();
  render(<App />);

  // Classroom A (31) throws inside LearningTasks -> caught by RouteErrorBoundary while topbar class picker stays usable
  expect(await screen.findByRole("alert")).toHaveTextContent("班级 31 学习任务异常");
  expect(screen.getByRole("button", { name: "当前班级" })).toHaveTextContent("甲班");

  // Switch topbar class picker to Classroom B (32) -> RouteErrorBoundary auto-resets and renders Class B tasks!
  await user.click(screen.getByRole("button", { name: "当前班级" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "乙班" }));
  expect(await screen.findByRole("heading", { name: /第 1 章.*入门与环境/ })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(location.search).toBe("?course=30&class=32");
  errSpy.mockRestore();
});
