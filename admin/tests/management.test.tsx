import { useState } from "react";
import { render } from "./render-with-toasts";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ClassroomManagement } from "@/features/management/classrooms";
import { ClassesHubPage, type ClassesHubTab } from "@/features/management/classes-hub-page";
import { GlobalInboxSheet } from "@/features/inbox/global-inbox-sheet";
import { Accounts } from "@/features/management/accounts";
import { GlobalCourses } from "@/features/management/global-courses";
import { GlobalOverview } from "@/features/management/overview";
import { ApiError, fileBlob, setToken } from "@/lib/api";
import { CourseOverview } from "@/pages/course-overview";
import { RecordViewer } from "@/pages/teaching";
import { Students } from "@/pages/students";

const row = { id: 7, name: "一班", teacher_id: 12, teacher_name: "任老师", status: "active", student_count: 2, has_learning_records: true };
const props = { courseId: 3, onCreate: vi.fn(), onOpen: vi.fn(), onChanged: vi.fn() };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); setToken(null); });

it("keeps classes with learning records available for archiving while limiting formal deletion to administrators", async () => {
  const fetch = vi.fn(async (_path: string, init: RequestInit) => Response.json(init.method === "DELETE" ? { ok: true } : [row]));
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  const view = render(<ClassroomManagement {...props} isAdmin={false} />);
  (await screen.findByRole("button", { name: "管理 一班" })).focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("menuitem", { name: "归档" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "正式删除" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "转交班级" })).toBeNull();
  view.unmount();
  render(<ClassroomManagement {...props} isAdmin />);
  (await screen.findByRole("button", { name: "管理 一班" })).focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("menuitem", { name: "正式删除" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("2 名学生");
  expect(dialog).toHaveTextContent("学生账号和历史学习记录保留");
  const confirm = within(dialog).getByRole("button", { name: "确认正式删除" });
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  await user.click(confirm);
  await waitFor(() => expect(props.onChanged).toHaveBeenCalledOnce());
  expect(fetch.mock.calls.filter(([path, init]) => init.method === "DELETE" && path === "/api/teacher/classrooms/7")).toHaveLength(1);
});

it("lets administrators reset an unbound legacy student's password using a valid temporary password", async () => {
  const student = { id: 5, name: "小林", student_id: "0005", role: "student", classrooms: [], must_change_password: false, disabled: false };
  const fetch = vi.fn(async (url: string, init: RequestInit) => Response.json(url.endsWith("/classrooms/management") ? [row] : init.method === "POST" ? { ok: true } : { items: [student], total: 1 }));
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(<Accounts role="student" />);
  await screen.findByText("未关联班级");
  expect(screen.getByRole("button", { name: "修改姓名" })).toBeVisible();
  const reset = screen.getByRole("button", { name: "重置密码" });
  expect(reset).toBeVisible();
  screen.getByRole("button", { name: "管理 小林" }).focus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("menuitem", { name: "删除账号" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "停用账号" })).toBeVisible();
  await user.keyboard("{Escape}");
  await user.click(reset);
  expect(await screen.findByRole("dialog")).toHaveTextContent("学号不足 8 位");
  const confirm = screen.getByRole("button", { name: "确认重置密码" });
  await user.type(screen.getByLabelText("临时密码"), "1234567");
  expect(screen.getByText("密码至少需要 8 位")).toBeVisible();
  expect(confirm).toBeDisabled();
  await user.type(screen.getByLabelText("临时密码"), "8");
  await user.click(confirm);
  expect(await screen.findByText("已重置密码 · 小林")).toBeVisible();
  expect(fetch.mock.calls.filter(([url, init]) => url === "/api/admin/accounts/5/reset-password" && init.method === "POST")).toHaveLength(1);
});

it.each(["classroom", "admin"] as const)("adds a single student from the %s student-management page", async scope => {
  const classroom = scope === "classroom";
  const student = { id: 8, name: "测试学生", student_id: "00000034", role: "student", classrooms: [], must_change_password: true, disabled: false };
  let added = false;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      added = true;
      return Response.json(classroom ? { created: 1, bound: 0, existing: 0 } : student);
    }
    if (url.endsWith("/classrooms/management")) return Response.json([]);
    const items = added ? [student] : [];
    return Response.json(classroom ? items : { items, total: items.length });
  });
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(classroom ? <Students classroomId={7} /> : <Accounts role="student" />);
  if (classroom) expect(screen.getByRole("button", { name: "导入学生" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "添加学生" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("学号"), student.student_id);
  await user.type(dialog.getByLabelText("姓名"), student.name);
  await user.click(dialog.getByRole("button", { name: "添加学生" }));
  const payload = { student_id: student.student_id, name: student.name };
  expect(fetch).toHaveBeenCalledWith(classroom ? "/api/teacher/classrooms/7/students" : "/api/admin/students", expect.objectContaining({
    method: "POST", body: JSON.stringify(classroom ? { students: [payload] } : payload),
  }));
  expect(await screen.findByText(student.name)).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("reads retained grades from the history endpoint and distinguishes zero from pending", async () => {
  const fetch = vi.fn(async () => Response.json({ student: { name: "小林", student_id: "5" }, assessments: [
    { id: "1", activity_id: "midterm", activity_title: "期中测验", score: 0, max_score: 100 },
    { id: "2", activity_id: "final", activity_title: "期末测验", score: null, max_score: 100 },
  ] }));
  vi.stubGlobal("fetch", fetch);
  render(<RecordViewer classroomId={7} studentId={5} history onClose={vi.fn()} />);
  expect(await screen.findByText("期中测验")).toBeVisible();
  expect(screen.getByText("0 / 100")).toBeVisible();
  expect(screen.getByText("待判定")).toBeVisible();
  expect(fetch).toHaveBeenCalledWith("/api/teacher/classrooms/7/history/5", expect.anything());
});

it("shows the learner's chapter tasks and measured reading time", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    student: { name: "小林", student_id: "5" }, submissions: [],
    chapters: [{ id: 2, title: "Python 基础", completed: false, tasks: [
      { id: "reading:2:3", title: "变量讲义", kind: "reading", required: true, completed: false, locked: false, current: 2, total: 4, unit: "页" },
    ] }],
    participation: [{ id: "reading:2:3", title: "变量讲义", chapter: "Python 基础", kind: "reading",
      created_at: null, read_pages: 2, read_seconds: 15 }],
  })));
  render(<RecordViewer classroomId={7} studentId={5} onClose={vi.fn()} />);
  await user.click(screen.getByRole("tab", { name: "章节任务" }));
  expect(await screen.findByText("Python 基础")).toBeVisible();
  expect(screen.getByText("未完成 · 2/4 页")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "活动参与" }));
  expect(await screen.findByText("已读 2 页，有效阅读 15 秒")).toBeVisible();
});

it("includes completed wrong answers, timeouts, unified heading, and course names in the overview", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [{
    classroom_id: 7, classroom_name: "一班", teacher_id: 12, teacher_name: "任老师", student_count: 2, task_completed: 1, task_total: 2,
    synthesis_counts: {}, judge_counts: { prepared: 1, accepted: 2, wrong_answer: 3, time_limit: 1 },
  }] })));
  render(
    <GlobalOverview
      courses={[{ id: 3, name: "Python程序设计" }]}
      classes={[{ id: 7, course_id: 3 }]}
      onOpen={vi.fn()}
    />,
  );
  expect(screen.getByRole("heading", { name: "全站运行概览" })).toBeVisible();
  expect(await screen.findByText("Python程序设计")).toBeVisible();
  expect(screen.getByText("共 7 次提交")).toBeVisible();
  expect(screen.getByText(/解答错误 3/)).toHaveTextContent("运行超时 1");
  expect(screen.getByRole("button", { name: "进入班级" }).className).toContain("border-slate-300");
});

it("keeps admin teacher rows at least 48px tall and shows a subtle 当前账号 badge in the action column", async () => {
  const adminAccount = { id: 1, name: "超级管理员", student_id: "0001", role: "admin", classrooms: [], must_change_password: false, disabled: false };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [adminAccount], total: 1 })));
  render(<Accounts role="teacher" />);
  const adminCell = (await screen.findByText("超级管理员")).closest("td")!;
  expect(adminCell.className).toContain("min-h-[48px]");
  const rowEl = adminCell.closest("tr")!;
  expect(rowEl.className).toContain("min-h-[48px]");
  const currentBadge = within(rowEl).getByText("当前账号");
  expect(currentBadge).toBeVisible();
  expect(currentBadge.className).toContain("text-muted-foreground");
  expect(within(rowEl).queryByRole("button", { name: "修改姓名" })).toBeNull();
  expect(within(rowEl).queryByRole("button", { name: "重置密码" })).toBeNull();
});

it("copies the class join code and opens its student roster", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([{...row, join_code: "test-code"}])));
  const user = userEvent.setup();
  render(<ClassroomManagement {...props} isAdmin={false} />);
  await user.click(await screen.findByRole("button", { name: "复制一班的加入码" }));
  expect(await navigator.clipboard.readText()).toBe("test-code");
  expect(screen.getByRole("button", { name: "体验小镇" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "进入小镇" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "学生名单" }));
  expect(props.onOpen).toHaveBeenCalledWith(row.id);
  expect(screen.queryByRole("columnheader", { name: "任课教师" })).toBeNull();
  expect(screen.queryByRole("button", { name: "学习记录" })).toBeNull();
});

it("hides table headers and column tools when classroom list is empty", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  render(<ClassroomManagement {...props} isAdmin={false} />);
  expect(await screen.findByText("尚未创建班级")).toBeVisible();
  expect(screen.getByRole("button", { name: "创建第一个班级" })).toBeVisible();
  expect(screen.queryByRole("columnheader", { name: "班级名称" })).toBeNull();
  expect(screen.queryByRole("button", { name: "列设置" })).toBeNull();
});

it("allows regular teachers to restore an archived classroom with learning records and displays 409 conflict details", async () => {
  const archivedRow = {
    id: 9,
    name: "2025秋历史班",
    teacher_id: 12,
    teacher_name: "任老师",
    status: "archived" as const,
    student_count: 3,
    has_learning_records: true,
  };
  const conflictMessage = "无法恢复：有 1 名学生已加入本课程的其他在教班级，包括张三（20250001）。请先从其他班级移出后再恢复";
  let restoreAttempts = 0;
  let restored = false;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/teacher/classrooms/9/restore" && init.method === "POST") {
      restoreAttempts += 1;
      if (restoreAttempts === 1) {
        return new Response(JSON.stringify({ detail: conflictMessage }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        });
      }
      restored = true;
      return Response.json({ ok: true });
    }
    return Response.json([restored ? { ...archivedRow, status: "active" } : archivedRow]);
  });
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(<ClassroomManagement {...props} isAdmin={false} />);

  await user.click(await screen.findByRole("combobox", { name: "班级状态" }));
  await user.click(await screen.findByRole("option", { name: "已归档" }));

  const menuTrigger = await screen.findByRole("button", { name: "管理 2025秋历史班" });
  menuTrigger.focus();
  await user.keyboard("{Enter}");
  const restoreItem = await screen.findByRole("menuitem", { name: "恢复教学" });
  expect(restoreItem).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "正式删除" })).toBeNull();

  await user.click(restoreItem);
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("恢复教学 · 2025秋历史班");
  expect(dialog).toHaveTextContent("原班级成员（3 人）与加入码将重新生效");

  const confirm = within(dialog).getByRole("button", { name: "确认恢复教学" });
  await user.click(confirm);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(conflictMessage);
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(props.onChanged).not.toHaveBeenCalled();

  await user.click(confirm);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(
    fetch.mock.calls.filter(([url, init]) => url === "/api/teacher/classrooms/9/restore" && init.method === "POST"),
  ).toHaveLength(2);
});

it("preserves numeric Chinese sorting, cross-page selection, and 500-student cap on large roster", async () => {
  const roster = Array.from({ length: 501 }, (_, idx) => {
    const num = 501 - idx;
    return {
      id: num,
      student_id: String(num).padStart(8, "0"),
      name: `学生${num}`,
      must_change_password: false,
      disabled: false,
    };
  });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(roster)));
  const user = userEvent.setup();
  render(<Students classroomId={7} />);

  // Leading zeros + numeric sort puts 00000001 first despite reverse server order
  expect(await screen.findByText("00000001")).toBeVisible();
  expect(screen.getByText("第 1–10 条，共 501 条")).toBeVisible();

  // Select page 1 (10 students) -> 501 total exceeds 500 so "选择全部筛选结果" is hidden
  await user.click(screen.getByRole("checkbox", { name: "选择本页学生" }));
  expect(screen.getByText("已选择 10 名学生")).toBeVisible();
  expect(screen.queryByRole("button", { name: /选择全部筛选结果/ })).toBeNull();

  // Navigate to page 2 -> cross-page selection preserved
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("00000011")).toBeVisible();
  expect(screen.getByText("已选择 10 名学生")).toBeVisible();
  await user.click(screen.getByRole("checkbox", { name: "选择00000011" }));
  expect(screen.getByText("已选择 11 名学生")).toBeVisible();
});

it("hides redundant select-all-filtered button at 100% selection and omits redundant X icon on 取消选择 in Students", async () => {
  const roster = Array.from({ length: 12 }, (_, idx) => ({
    id: idx + 1,
    student_id: `202500${String(idx + 1).padStart(2, "0")}`,
    name: `同学${idx + 1}`,
    must_change_password: false,
    disabled: false,
  }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(roster)));
  const user = userEvent.setup();
  render(<Students classroomId={7} />);

  await screen.findByText("20250001");
  // Select page 1 (10 of 12): select-all-filtered button should be visible
  await user.click(screen.getByRole("checkbox", { name: "选择本页学生" }));
  expect(screen.getByText("已选择 10 名学生")).toBeVisible();
  const selectAllFiltered = screen.getByRole("button", { name: "选择全部筛选结果（12）" });
  expect(selectAllFiltered).toBeVisible();

  // 取消选择 button is concise with no redundant X svg icon
  const cancelBtn = screen.getByRole("button", { name: "取消选择" });
  expect(cancelBtn.querySelector("svg")).toBeNull();

  // Click 选择全部筛选结果（12） -> 100% selected, redundant button hides to keep single-row bar
  await user.click(selectAllFiltered);
  expect(screen.getByText("已选择 12 名学生")).toBeVisible();
  expect(screen.queryByRole("button", { name: /选择全部筛选结果/ })).toBeNull();

  // Uncheck one student -> drops below 100%, button reappears
  await user.click(screen.getByRole("checkbox", { name: "选择20250001" }));
  expect(screen.getByText("已选择 11 名学生")).toBeVisible();
  expect(screen.getByRole("button", { name: "选择全部筛选结果（12）" })).toBeVisible();
});

it("indexes classrooms by courseId and slices rows before rendering in GlobalCourses, and supports AbortSignal in fileBlob", async () => {
  const coursesData = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    name: `课程 ${i + 1}`,
    teacher_id: 1,
    teacher_name: "王老师",
    package_id: `pkg-${i + 1}`,
    package_version: "4",
    revision: 1,
  }));
  const classesData = [
    { id: 101, name: "计科一班", course_id: 1, teacher_id: 1, status: "active" as const },
    { id: 102, name: "计科二班", course_id: 1, teacher_id: 1, status: "active" as const },
  ];

  const user = userEvent.setup();
  render(
    <GlobalCourses
      courses={{ data: coursesData, error: "", loading: false, reload: vi.fn() }}
      classes={classesData}
      exporting={null}
      exportCourse={vi.fn()}
      onOpen={vi.fn()}
    />,
  );

  expect(screen.getByText("2 个班 · 计科一班、计科二班")).toBeVisible();
  expect(screen.getByText("第 1–10 条，共 25 条")).toBeVisible();
  expect(screen.queryByText("课程 11")).toBeNull();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("课程 11")).toBeVisible();

  // Verify fileBlob forwards AbortSignal
  setToken("teacher-token");
  const controller = new AbortController();
  let capturedSignal: AbortSignal | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Response("ok", { status: 200 });
    }),
  );
  const blob = await fileBlob("/materials/1/file", controller.signal);
  expect(blob.size).toBe(2);
  expect(capturedSignal).toBe(controller.signal);
  controller.abort();
  expect(capturedSignal?.aborted).toBe(true);

  // Verify 503 error body read aborted mid-stream rethrows AbortError instead of ApiError
  const abortDuring503 = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const sig = init?.signal;
      return {
        ok: false,
        status: 503,
        json: () =>
          new Promise((_resolve, reject) => {
            const onAbort = () =>
              reject(new DOMException("The operation was aborted.", "AbortError"));
            if (sig?.aborted) onAbort();
            else sig?.addEventListener("abort", onAbort, { once: true });
          }),
      } as unknown as Response;
    }),
  );
  const pending503 = fileBlob("/materials/2/file", abortDuring503.signal);
  abortDuring503.abort();
  await expect(pending503).rejects.toMatchObject({ name: "AbortError" });
  await expect(pending503).rejects.not.toBeInstanceOf(ApiError);

  // Verify malformed 503 body where abort fires before json() settles rejects with AbortError (not SyntaxError)
  const abortOnMalformed503 = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => {
        abortOnMalformed503.abort();
        throw new SyntaxError("Unexpected token <");
      },
    }) as unknown as Response),
  );
  const malformedAborted = fileBlob("/materials/2b/file", abortOnMalformed503.signal);
  await expect(malformedAborted).rejects.toMatchObject({ name: "AbortError" });
  await expect(malformedAborted).rejects.not.toBeInstanceOf(SyntaxError);
  await expect(malformedAborted).rejects.not.toBeInstanceOf(ApiError);

  // Verify non-abort invalid JSON on 503 still falls back to ApiError(503)
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    }) as unknown as Response),
  );
  await expect(fileBlob("/materials/3/file")).rejects.toMatchObject({
    status: 503,
    message: "文件读取失败或无权访问",
  });
});

it("tucks rename, archive, and delete classroom actions into the overflow menu in ClassesHubPage", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/classrooms")) return Response.json([{ ...row, has_learning_records: false }]);
      return Response.json([]);
    }),
  );
  const user = userEvent.setup();
  render(
    <ClassesHubPage
      courseId={3}
      isAdmin={false}
      selectedClassroomId={7}
      activeTab="roster"
      onSelectClassroom={vi.fn()}
      onTabChange={vi.fn()}
      onCreateClass={vi.fn()}
      onOpenAnalytics={vi.fn()}
      onChanged={vi.fn()}
    />,
  );

  expect(await screen.findByRole("button", { name: "体验本班小镇" })).toBeVisible();
  expect(screen.getByRole("button", { name: "学期统计" })).toBeVisible();
  // Destructive & secondary management buttons are tucked away in the ··· menu
  expect(screen.queryByRole("button", { name: "改名" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "归档班级" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "删除班级" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "管理 一班" }));
  expect(await screen.findByRole("menuitem", { name: "改名" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "归档班级" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "删除班级" })).toBeVisible();
});

it("clears right-hand classroom details and all write actions when switching to an empty 已归档 (0) group in both roster and schedule tabs", async () => {
  const activeRooms = [
    { id: 101, name: "计科一班", teacher_id: 12, teacher_name: "任老师", join_code: "PY0101", status: "active" as const, student_count: 110, has_learning_records: true },
    { id: 102, name: "计科二班", teacher_id: 12, teacher_name: "任老师", join_code: "PY0102", status: "active" as const, student_count: 45, has_learning_records: false },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/classrooms")) return Response.json(activeRooms);
      if (url.includes("/releases")) return Response.json([{ chapter_id: 1, status: "published", opens_at: null }]);
      if (url.includes("/catalog")) {
        return Response.json({
          id: 7,
          name: "Python 基础",
          chapters: [{ id: 1, title: "第一章：Python 入门", order_index: 1, owner_id: 1 }],
          activities: [],
          knowledge_points: [],
          npcs: [],
        });
      }
      if (url.includes("/course-studio/videos")) return Response.json({ items: [] });
      if (url.includes("/material-tasks")) return Response.json({ items: [] });
      return Response.json([]);
    }),
  );

  function HubHarness({ initialTab }: { initialTab: ClassesHubTab }) {
    const [selectedId, setSelectedId] = useState<number | null>(102);
    const [tab, setTab] = useState<ClassesHubTab>(initialTab);
    return (
      <ClassesHubPage
        courseId={7}
        isAdmin={false}
        selectedClassroomId={selectedId}
        activeTab={tab}
        onSelectClassroom={setSelectedId}
        onTabChange={setTab}
        onCreateClass={vi.fn()}
        onOpenAnalytics={vi.fn()}
        onChanged={vi.fn()}
      />
    );
  }

  const user = userEvent.setup();
  const rosterView = render(<HubHarness initialTab="roster" />);
  expect(await screen.findByRole("heading", { level: 2, name: "计科二班" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "添加学生" })).toBeVisible();
  expect(screen.getByRole("button", { name: "批量导入" })).toBeVisible();

  // Switch to empty 已归档 (0): right side must clear active classroom and all write buttons
  await user.click(screen.getByRole("tab", { name: "已归档 (0)" }));
  expect(screen.getByText("暂无已归档班级")).toBeVisible();
  expect(screen.getByText("当前暂无已归档班级")).toBeVisible();
  expect(screen.queryByRole("heading", { level: 2, name: "计科二班" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 2, name: "计科一班" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "添加学生" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "批量导入" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "体验本班小镇" })).not.toBeInTheDocument();

  // Quick button restores previously selected active classroom (计科二班, not 计科一班)
  await user.click(screen.getByRole("button", { name: "切回「教学中」" }));
  expect(await screen.findByRole("heading", { level: 2, name: "计科二班" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "添加学生" })).toBeVisible();
  rosterView.unmount();

  // Schedule tab (章节安排): switching to empty 已归档 (0) also clears 暂停开放 / 立即开放 and shows identical empty state
  render(<HubHarness initialTab="schedule" />);
  expect(await screen.findByRole("heading", { level: 2, name: "计科二班" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "暂停开放" })).toBeVisible();

  await user.click(screen.getByRole("tab", { name: "已归档 (0)" }));
  expect(screen.getByText("当前暂无已归档班级")).toBeVisible();
  expect(screen.queryByRole("button", { name: "暂停开放" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "立即开放" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { level: 2, name: "计科二班" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "切回「教学中」" }));
  expect(await screen.findByRole("heading", { level: 2, name: "计科二班" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "暂停开放" })).toBeVisible();
});

it("selects first archived class in read-only mode on 已归档 tab and restores previously selected active class when returning to 教学中", async () => {
  const mixedRooms = [
    { id: 101, name: "计科一班", teacher_id: 12, teacher_name: "任老师", join_code: "PY0101", status: "active" as const, student_count: 50, has_learning_records: true },
    { id: 102, name: "计科二班", teacher_id: 12, teacher_name: "任老师", join_code: "PY0102", status: "active" as const, student_count: 42, has_learning_records: true },
    { id: 201, name: "2025秋历史一班", teacher_id: 12, teacher_name: "任老师", status: "archived" as const, student_count: 38, has_learning_records: true },
    { id: 202, name: "2025秋历史二班", teacher_id: 12, teacher_name: "任老师", status: "archived" as const, student_count: 36, has_learning_records: true },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/classrooms")) return Response.json(mixedRooms);
      return Response.json([]);
    }),
  );

  const selectSpy = vi.fn();
  function MixedHubHarness() {
    const [selectedId, setSelectedId] = useState<number | null>(102);
    const [tab, setTab] = useState<ClassesHubTab>("roster");
    return (
      <ClassesHubPage
        courseId={9}
        isAdmin={false}
        selectedClassroomId={selectedId}
        activeTab={tab}
        onSelectClassroom={(id) => {
          selectSpy(id);
          setSelectedId(id);
        }}
        onTabChange={setTab}
        onCreateClass={vi.fn()}
        onOpenAnalytics={vi.fn()}
        onChanged={vi.fn()}
      />
    );
  }

  const user = userEvent.setup();
  render(<MixedHubHarness />);
  expect(await screen.findByRole("heading", { level: 2, name: "计科二班" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "添加学生" })).toBeVisible();

  // Switch to 已归档 (2): defaults to first archived class (201) in read-only mode
  await user.click(screen.getByRole("tab", { name: "已归档 (2)" }));
  expect(await screen.findByRole("heading", { level: 2, name: "2025秋历史一班" })).toBeVisible();
  expect(selectSpy).toHaveBeenLastCalledWith(201);
  expect(screen.getByText("已归档 · 只读查阅")).toBeVisible();
  expect(screen.getByRole("button", { name: "恢复教学" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "添加学生" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "体验本班小镇" })).not.toBeInTheDocument();

  // Browse second archived class (202), then switch back to 教学中 -> restores previously selected active class (102)
  await user.click(screen.getByRole("button", { name: /2025秋历史二班/ }));
  expect(await screen.findByRole("heading", { level: 2, name: "2025秋历史二班" })).toBeVisible();

  await user.click(screen.getByRole("tab", { name: "教学中 (2)" }));
  expect(await screen.findByRole("heading", { level: 2, name: "计科二班" })).toBeVisible();
  expect(selectSpy).toHaveBeenLastCalledWith(102);
  expect(await screen.findByRole("button", { name: "添加学生" })).toBeVisible();
});

it("shows 暂无已归档班级 empty state in ClassroomManagement when filtering an empty archived group", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([row])));
  const user = userEvent.setup();
  render(<ClassroomManagement {...props} isAdmin={false} />);

  await user.click(await screen.findByRole("combobox", { name: "班级状态" }));
  await user.click(await screen.findByRole("option", { name: "已归档" }));
  expect(await screen.findByText("暂无已归档班级")).toBeVisible();
  expect(screen.queryByText("一班")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "重置筛选" }));
  expect(await screen.findByText("一班")).toBeVisible();
});

it("avoids duplicate chapter prefix badges and keeps Today's Action Items card natural height in CourseOverview", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/onboarding")) {
        return Response.json({
          classrooms: [{ id: 7, name: "一班", join_code: "PY1001", student_count: 10 }],
          student_count: 10,
          chapter_count: 2,
          material_count: 0,
          ready_material_count: 0,
          narratable_material_count: 0,
          narration_accepted_pages: 0,
          narration_draft_pages: 0,
          audio_ready_pages: 0,
          knowledge_point_count: 0,
          ready_question_count: 0,
          draft_question_count: 0,
          published_practice_count: 0,
          published_assessment_count: 0,
          required_reading_count: 0,
          open_chapter_count: 1,
          scheduled_chapter_count: 0,
        });
      }
      if (url.includes("/catalog")) {
        return Response.json({
          chapters: [
            { id: 1, order_index: 1, title: "第一章：Python 入门", owner_id: 1 },
            { id: 2, order_index: 2, title: "变量与表达式", owner_id: 1 },
          ],
          knowledge_points: [],
          activities: [],
          npcs: [],
        });
      }
      if (url.includes("/content-review/summary")) {
        return Response.json({ material_count: 0, question_count: 0, narration_count: 0 });
      }
      return Response.json({ items: [], jobs: [], chapters: [] });
    }),
  );

  render(
    <CourseOverview
      courseId={3}
      courseName="Python程序设计"
      classroomId={7}
      openingTown={false}
      onEnterTown={vi.fn()}
      onCreateClass={vi.fn()}
      onOpenStudents={vi.fn()}
      onOpenSchedule={vi.fn()}
      onOpenAnalytics={vi.fn()}
      onOpenReview={vi.fn()}
      onOpenChapter={vi.fn()}
      pageHref={() => "/teacher/guide"}
      onNavigate={vi.fn()}
    />,
  );

  const ch1Btn = (await screen.findByText("第一章：Python 入门")).closest("button")!;
  expect(within(ch1Btn).queryByText("第 1 章")).not.toBeInTheDocument();

  const ch2Btn = screen.getByText("变量与表达式").closest("button")!;
  expect(within(ch2Btn).getByText("第 2 章")).toBeVisible();

  const todayCardHeading = screen.getByRole("heading", { name: "今天要处理" });
  const twoColGrid = todayCardHeading.closest("div.lg\\:grid-cols-2");
  expect(twoColGrid).toHaveClass("items-start");
  const activeRoomsHeading = screen.getByRole("heading", { name: "在教班级" });
  expect(activeRoomsHeading.closest("div.lg\\:grid-cols-2")).toBe(twoColGrid);
  expect(todayCardHeading.closest("div.space-y-4")).toBe(activeRoomsHeading.closest("div.space-y-4"));
});

it("uses natural completed-job wording in GlobalInboxSheet when all drafts are reviewed while keeping partial-failure wording", async () => {
  const onOpenQuestionBank = vi.fn();
  const onOpenChange = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/content-review/materials")) {
        return Response.json({ items: [], total: 0, page: 1, question_count: 0 });
      }
      if (url.includes("/questions?")) {
        return Response.json({ items: [], total: 0, page: 1, size: 10 });
      }
      if (url.includes("/synthesis?view=running")) {
        return Response.json({ items: [], total: 0, counts: {} });
      }
      if (url.includes("/synthesis?view=history")) {
        return Response.json({
          items: [
            {
              source: "studio",
              job: {
                id: "job-done",
                course_instance_id: 3,
                kind: "exercises_generate",
                status: "done",
                progress: { done: 1, total: 1, message: "" },
                result: { created: 6 },
                error: "",
                retried: false,
                created_at: "2026-12-10T01:00:00Z",
                finished_at: "2026-12-10T01:01:00Z",
              },
            },
            {
              source: "studio",
              job: {
                id: "job-partial",
                course_instance_id: 3,
                kind: "exercises_generate",
                status: "failed",
                progress: { done: 1, total: 2, message: "" },
                result: { created: 2 },
                error: "模型超时",
                retried: false,
                created_at: "2026-12-10T00:30:00Z",
                finished_at: "2026-12-10T00:31:00Z",
              },
            },
          ],
          total: 2,
          counts: {},
        });
      }
      return Response.json({ knowledge_points: [] });
    }),
  );

  const user = userEvent.setup();
  render(
    <GlobalInboxSheet
      open
      onOpenChange={onOpenChange}
      courseId={3}
      initialTab="jobs"
      onOpenMaterial={vi.fn()}
      onOpenQuestionBank={onOpenQuestionBank}
    />,
  );

  expect(await screen.findByText("已生成 6 题（均已审结）")).toBeVisible();
  expect(screen.getByText("已保留 2 项成功")).toBeVisible();
  expect(screen.queryByText("已保留 6 项成功")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "审校已保留草稿" })).not.toBeInTheDocument();

  const viewResultButtons = screen.getAllByRole("button", { name: "查看生成结果" });
  expect(viewResultButtons.length).toBe(2);
  await user.click(viewResultButtons[0]);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onOpenQuestionBank).toHaveBeenCalledOnce();
});

it("uses scoped /teacher/courses/:id/catalog instead of 404 /teacher/catalog, stops polling when 0 tasks run, and renders static idle icon in GlobalInboxSheet", async () => {
  vi.useFakeTimers();
  try {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requestedUrls.push(url);
        if (url === "/api/teacher/courses/9/catalog") {
          return Response.json({
            knowledge_points: [{ id: 101, title: "列表推导式" }],
          });
        }
        if (url.includes("/content-review/materials")) {
          return Response.json({ items: [], total: 0, page: 1, question_count: 1 });
        }
        if (url.includes("/questions?")) {
          return Response.json({
            items: [
              {
                id: "q-draft-1",
                title: "列表推导式辨析",
                kind: "single_choice",
                status: "draft",
                source_type: "ai_generated",
                prompt_preview: "以下写法正确的是？",
              },
            ],
            total: 1,
            page: 1,
            size: 10,
          });
        }
        if (url.endsWith("/questions/q-draft-1")) {
          return Response.json({
            id: "q-draft-1",
            title: "列表推导式辨析",
            kind: "single_choice",
            status: "draft",
            prompt: "以下写法正确的是？",
            options: ["[x for x in range(3)]", "range(3)"],
            answer: "A",
            knowledge_point_ids: [101],
          });
        }
        if (url.includes("/synthesis?view=running")) {
          return Response.json({ items: [], total: 0, counts: {} });
        }
        if (url.includes("/synthesis?view=history")) {
          return Response.json({ items: [], total: 0, counts: {} });
        }
        return Response.json({});
      }),
    );

    render(
      <GlobalInboxSheet
        open
        onOpenChange={vi.fn()}
        courseId={9}
        initialTab="jobs"
        onOpenMaterial={vi.fn()}
        onOpenQuestionBank={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Must never call deprecated /api/teacher/catalog?course_id=...
    expect(requestedUrls.some((u) => u.includes("/api/teacher/catalog"))).toBe(false);
    expect(requestedUrls).toContain("/api/teacher/courses/9/catalog");

    // 0 running tasks -> static idle icon instead of spinning LoaderCircle
    const runningHeading = screen.getByRole("heading", { name: /进行中任务/ });
    expect(runningHeading.querySelector('[data-icon="idle-tasks"]')).not.toBeNull();
    expect(runningHeading.querySelector('[data-icon="running-tasks"]')).toBeNull();
    expect(runningHeading.querySelector(".animate-spin")).toBeNull();

    // Advance 16 seconds: 0 running tasks must NOT keep polling synthesis?view=running/history
    const initialRunningCalls = requestedUrls.filter((u) => u.includes("/synthesis?view=running")).length;
    const initialHistoryCalls = requestedUrls.filter((u) => u.includes("/synthesis?view=history")).length;
    expect(initialRunningCalls).toBe(1);
    expect(initialHistoryCalls).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(requestedUrls.filter((u) => u.includes("/synthesis?view=running"))).toHaveLength(1);
    expect(requestedUrls.filter((u) => u.includes("/synthesis?view=history"))).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps polling GlobalInboxSheet while a task is running and stops once running drops to 0", async () => {
  vi.useFakeTimers();
  try {
    let runningPollCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/synthesis?view=running")) {
          runningPollCount += 1;
          if (runningPollCount === 1) {
            return Response.json({
              items: [
                {
                  source: "studio",
                  job: {
                    id: "job-run-1",
                    course_instance_id: 9,
                    kind: "exercises_generate",
                    status: "running",
                    progress: { done: 1, total: 3, message: "正在生成题目" },
                    result: null,
                    error: "",
                    cancel_requested: false,
                    created_at: "2026-12-10T01:00:00Z",
                    started_at: "2026-12-10T01:00:01Z",
                    finished_at: null,
                    updated_at: "2026-12-10T01:00:05Z",
                  },
                },
              ],
              total: 1,
              counts: {},
            });
          }
          return Response.json({ items: [], total: 0, counts: {} });
        }
        return Response.json({ items: [], total: 0, counts: {}, knowledge_points: [] });
      }),
    );

    render(
      <GlobalInboxSheet
        open
        onOpenChange={vi.fn()}
        courseId={9}
        initialTab="jobs"
        onOpenMaterial={vi.fn()}
        onOpenQuestionBank={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(runningPollCount).toBe(1);
    const heading = screen.getByRole("heading", { name: /进行中任务/ });
    expect(heading.querySelector('[data-icon="running-tasks"]')).not.toBeNull();

    // Advances 4s -> polls again, sees 0 running -> switches to idle icon and stops polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(runningPollCount).toBe(2);
    expect(heading.querySelector('[data-icon="idle-tasks"]')).not.toBeNull();

    // Advances another 16s -> stays stopped at 2 polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(runningPollCount).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});

it("resolves kpNames from /teacher/courses/:id/catalog in expanded review cards", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/teacher/courses/9/catalog") {
        return Response.json({
          knowledge_points: [{ id: 101, title: "列表推导式" }],
        });
      }
      if (url.includes("/content-review/materials")) {
        return Response.json({ items: [], total: 0, page: 1, question_count: 1 });
      }
      if (url.includes("/questions?")) {
        return Response.json({
          items: [
            {
              id: "q-draft-1",
              title: "列表推导式辨析",
              kind: "single_choice",
              status: "draft",
              source_type: "ai_generated",
              prompt_preview: "以下写法正确的是？",
            },
          ],
          total: 1,
          page: 1,
          size: 10,
        });
      }
      if (url.endsWith("/questions/q-draft-1")) {
        return Response.json({
          id: "q-draft-1",
          title: "列表推导式辨析",
          kind: "single_choice",
          status: "draft",
          prompt: "以下写法正确的是？",
          options: ["[x for x in range(3)]", "range(3)"],
          answer: "A",
          knowledge_point_ids: [101],
        });
      }
      return Response.json({ items: [], total: 0, counts: {} });
    }),
  );

  const user = userEvent.setup();
  render(
    <GlobalInboxSheet
      open
      onOpenChange={vi.fn()}
      courseId={9}
      initialTab="review"
      onOpenMaterial={vi.fn()}
      onOpenQuestionBank={vi.fn()}
    />,
  );

  const expandBtn = await screen.findByRole("button", { name: "展开题目详情" });
  await user.click(expandBtn);
  expect(await screen.findByText("列表推导式")).toBeVisible();
  expect(screen.queryByText("知识点 #101")).not.toBeInTheDocument();
});

it("collapses 7/7 completed onboarding into a light-green summary bar by default, reconciles published vs draft activity counts, and skips duplicate content-review/summary fetch when provided", async () => {
  localStorage.setItem("pythontopia_onboard_collapsed_9", "0");
  const requestedUrls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requestedUrls.push(url);
      if (url.endsWith("/onboarding")) {
        return Response.json({
          classrooms: [{ id: 7, name: "计科一班", join_code: "PY1001", student_count: 35 }],
          student_count: 35,
          chapter_count: 6,
          material_count: 6,
          ready_material_count: 6,
          narratable_material_count: 6,
          narration_accepted_pages: 40,
          narration_draft_pages: 0,
          audio_ready_pages: 40,
          knowledge_point_count: 24,
          ready_question_count: 60,
          draft_question_count: 0,
          published_practice_count: 6,
          published_assessment_count: 6,
          required_reading_count: 6,
          open_chapter_count: 6,
          scheduled_chapter_count: 0,
        });
      }
      if (url.includes("/catalog")) {
        const publishedPractices = Array.from({ length: 6 }, (_, i) => ({
          id: `p-${i}`,
          chapter_id: 1,
          title: `练习 ${i}`,
          kind: "practice",
          published: true,
        }));
        const publishedAssessments = Array.from({ length: 6 }, (_, i) => ({
          id: `a-${i}`,
          chapter_id: 1,
          title: `测验 ${i}`,
          kind: "assessment",
          published: true,
        }));
        return Response.json({
          chapters: [{ id: 1, order_index: 1, title: "第一章：Python 入门", owner_id: 1 }],
          knowledge_points: [],
          activities: [
            ...publishedPractices,
            ...publishedAssessments,
            { id: "draft-1", chapter_id: 1, title: "草稿测验", kind: "assessment", published: false },
          ],
          npcs: [],
        });
      }
      return Response.json({ items: [], jobs: [], chapters: [] });
    }),
  );

  const user = userEvent.setup();
  render(
    <CourseOverview
      courseId={9}
      courseName="Python 程序设计"
      classroomId={7}
      reviewSummary={{ material_count: 0, question_count: 0, narration_count: 0 }}
      openingTown={false}
      onEnterTown={vi.fn()}
      onCreateClass={vi.fn()}
      onOpenStudents={vi.fn()}
      onOpenSchedule={vi.fn()}
      onOpenAnalytics={vi.fn()}
      onOpenReview={vi.fn()}
      onOpenChapter={vi.fn()}
      pageHref={() => "/teacher/guide"}
      onNavigate={vi.fn()}
    />,
  );

  // 7/7 completed defaults to collapsed light-green bar with non-misleading copy & 展开查看 toggle
  const summaryText = await screen.findByText("已满足开课条件（7/7）");
  const bar = summaryText.closest('[data-slot="onboarding-summary-bar"]')!;
  expect(bar).toHaveAttribute("data-complete", "true");
  expect(bar.className).toContain("bg-emerald-50");
  expect(within(bar as HTMLElement).getByText("基础开课流程已就绪，可按授课进度继续完善各章备课")).toBeVisible();
  expect(screen.queryByText(/开课准备已全部完成/)).not.toBeInTheDocument();
  expect(screen.queryByText(/均已就位/)).not.toBeInTheDocument();
  expect(screen.queryByText("配置练习与测验")).not.toBeInTheDocument();
  // Chapter prep progress & pending todo indicator remain visible below the 7/7 summary bar
  const chapterRow = screen.getByRole("button", { name: /第一章：Python 入门/ });
  expect(chapterRow).toBeVisible();
  expect(within(chapterRow).getByText(/\d+%/)).toBeVisible();
  expect(within(chapterRow).getByText(/\d+ 待办/)).toBeVisible();

  // KPI Card 1 reconciles 12 published + 1 draft unambiguously
  expect(screen.getByText(/24 知识点 · 练习测验 12 已发布 · 1 草稿/)).toBeVisible();

  // Expand to inspect Step 6 -> also avoids misleading "全部完成" copy and shows matching published + draft breakdown
  await user.click(screen.getByRole("button", { name: "展开查看" }));
  expect(await screen.findByText("配置练习与测验")).toBeVisible();
  expect(screen.getByText("已满足开课条件，可按授课进度继续完善各章备课")).toBeVisible();
  expect(screen.queryByText(/开课准备已全部完成/)).not.toBeInTheDocument();
  expect(screen.getByText("已发布 练习 6 · 测验 6（1 草稿）")).toBeVisible();

  // Collapse again
  await user.click(screen.getByRole("button", { name: "收起" }));
  expect(screen.getByText("已满足开课条件（7/7）")).toBeVisible();

  // Because external reviewSummary was passed, CourseOverview did NOT make a duplicate summary request
  expect(requestedUrls.some((u) => u.includes("/content-review/summary"))).toBe(false);
});
