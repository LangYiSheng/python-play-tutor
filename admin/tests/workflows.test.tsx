import { it, expect, vi, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { render } from "./render-with-toasts";
import userEvent from "@testing-library/user-event";
import { Students } from "../src/pages/students";
import { Login } from "../src/pages/login";
afterEach(() => vi.unstubAllGlobals());
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
it("previews a roster without creating accounts and preserves leading zeroes on confirmation", async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/import-preview"))
        return json({ students: [{ student_id: "00123456", name: "测试学生", action: "create" }] });
      if (init.method === "POST") {
        calls.push({ url, body: JSON.parse(init.body as string) });
        return json({ created: 1, bound: 0, existing: 0 });
      }
      return json([]);
    }),
  );
  const user = userEvent.setup();
  render(<Students classroomId={31} />);
  await user.click(screen.getByRole("button", { name: "导入学生" }));
  expect(screen.getByRole("button", { name: "下载 Excel 模板" })).toBeVisible();
  expect(screen.getByRole("button", { name: "下载 CSV 模板" })).toBeVisible();
  await user.upload(screen.getByLabelText("CSV 或 XLSX 文件"),
    new File(["学号,姓名\n00123456,测试学生"], "students.csv", { type: "text/csv" }));
  await screen.findByText(/将新建 1 人/);
  expect(calls).toEqual([]);
  await user.click(screen.getByRole("button", { name: "确认导入" }));
  await screen.findByText("名册已导入");
  expect(calls).toEqual([
    {
      url: "/api/teacher/classrooms/31/students",
      body: { students: [{ student_id: "00123456", name: "测试学生" }] },
    },
  ]);
});
it("supports drag-and-drop import with detected header columns and tabular preview", async () => {
  const previewUploads: string[] = [];
  const confirmCalls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/import-preview")) {
        const form = init.body as FormData;
        const uploaded = form.get("file");
        previewUploads.push(uploaded instanceof File ? uploaded.name : "");
        return json({
          students: [
            { student_id: "20250001", name: "张同学", action: "create" },
            { student_id: "20250002", name: "李同学", action: "bind" },
            { student_id: "20250003", name: "王同学", action: "existing" },
          ],
          detected_columns: {
            header_row: 2,
            student_id_header: "学号/工号",
            student_id_column: 2,
            name_header: "姓名",
            name_column: 3,
          },
        });
      }
      if (init.method === "POST") {
        confirmCalls.push({ url, body: JSON.parse(init.body as string) });
        return json({ created: 1, bound: 1, existing: 1 });
      }
      return json([]);
    }),
  );
  const user = userEvent.setup();
  render(<Students classroomId={31} />);
  await user.click(screen.getByRole("button", { name: "导入学生" }));

  const dialog = within(await screen.findByRole("dialog"));
  const dropzone = dialog.getByTestId("roster-dropzone");
  const xlsxFile = new File(["mock-xlsx"], "2025级名册.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  fireEvent.dragEnter(dropzone, { dataTransfer: { files: [xlsxFile] } });
  expect(dropzone).toHaveAttribute("data-dragging", "true");
  expect(dialog.getByText("松开鼠标立即解析名册")).toBeVisible();

  fireEvent.drop(dropzone, { dataTransfer: { files: [xlsxFile] } });

  await dialog.findByText(/已识别第 2 行表头：学号列「学号\/工号」· 姓名列「姓名」/);
  expect(previewUploads).toEqual(["2025级名册.xlsx"]);
  expect(dialog.getByTestId("roster-selected-file")).toHaveTextContent("2025级名册.xlsx");
  expect(dialog.getByRole("button", { name: "更换文件" })).toBeVisible();
  expect(
    dialog.getByText("共 3 人：将新建 1 人，加入已有账号 1 人，已在本班 1 人"),
  ).toBeVisible();

  const table = within(dialog.getByRole("table"));
  expect(table.getByText("20250001")).toBeVisible();
  expect(table.getByText("张同学")).toBeVisible();
  expect(table.getByText("新建")).toBeVisible();
  expect(table.getByText("20250002")).toBeVisible();
  expect(table.getByText("李同学")).toBeVisible();
  expect(table.getByText("加入本班")).toBeVisible();
  expect(table.getByText("20250003")).toBeVisible();
  expect(table.getByText("王同学")).toBeVisible();
  expect(table.getByText("已在本班")).toBeVisible();

  await user.click(dialog.getByRole("button", { name: "确认导入" }));
  await screen.findByText("名册已导入");
  expect(confirmCalls).toEqual([
    {
      url: "/api/teacher/classrooms/31/students",
      body: {
        students: [
          { student_id: "20250001", name: "张同学" },
          { student_id: "20250002", name: "李同学" },
          { student_id: "20250003", name: "王同学" },
        ],
      },
    },
  ]);
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});
it("shows parse errors clearly when replacing a file and resets state on close", async () => {
  let attempt = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/import-preview")) {
        attempt += 1;
        if (attempt === 1) {
          return json({
            students: [{ student_id: "0001", name: "学生甲", action: "create" }],
          });
        }
        return json({ detail: "未找到包含「学号」和「姓名」的表头列" }, 400);
      }
      return json([]);
    }),
  );
  const user = userEvent.setup();
  render(<Students classroomId={31} />);
  await user.click(screen.getByRole("button", { name: "导入学生" }));

  const dialog = within(await screen.findByRole("dialog"));
  await user.upload(
    dialog.getByLabelText("CSV 或 XLSX 文件"),
    new File(["学号,姓名\n0001,学生甲"], "good.csv", { type: "text/csv" }),
  );
  await dialog.findByText(/将新建 1 人/);
  expect(dialog.getByRole("button", { name: "确认导入" })).toBeEnabled();

  const selectedCard = dialog.getByTestId("roster-selected-file");
  const badFile = new File(["列1,列2\n1,2"], "broken.csv", { type: "text/csv" });
  fireEvent.drop(selectedCard, { dataTransfer: { files: [badFile] } });

  const alert = await dialog.findByRole("alert");
  expect(alert).toHaveTextContent("未找到包含「学号」和「姓名」的表头列");
  expect(dialog.getByTestId("roster-dropzone")).toBeVisible();
  expect(dialog.getByRole("button", { name: "确认导入" })).toBeDisabled();

  await user.click(dialog.getByRole("button", { name: "取消" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );

  await user.click(screen.getByRole("button", { name: "导入学生" }));
  const reopened = within(await screen.findByRole("dialog"));
  expect(reopened.queryByRole("alert")).not.toBeInTheDocument();
  expect(reopened.getByTestId("roster-dropzone")).toBeVisible();
});
it("renders archived classrooms in read-only mode while keeping search available", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      json([
        {
          id: 1,
          student_id: "0001",
          name: "学生甲",
          must_change_password: false,
          disabled: false,
        },
        {
          id: 2,
          student_id: "0002",
          name: "学生乙",
          must_change_password: true,
          disabled: false,
        },
      ]),
    ),
  );
  const user = userEvent.setup();
  render(<Students classroomId={31} archived />);

  expect(
    screen.getByText(
      "该班级已归档，当前仅支持查阅学生名册，不支持导入、添加或修改成员。",
    ),
  ).toBeVisible();
  expect(await screen.findByText("学生甲")).toBeVisible();
  expect(screen.getByText("学生乙")).toBeVisible();

  expect(screen.queryByRole("button", { name: "导入学生" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "添加学生" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("选择本页学生")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("选择0001")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "重置学生甲（0001）的密码" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "将学生甲（0001）移出班级" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("columnheader", { name: "操作" })).not.toBeInTheDocument();

  await user.type(screen.getByLabelText("搜索学生"), "学生甲");
  expect(screen.getByText("学生甲")).toBeVisible();
  expect(screen.queryByText("学生乙")).not.toBeInTheDocument();
});
it("hides the import action in empty state for archived classrooms", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json([])),
  );
  render(<Students classroomId={31} archived />);

  expect(await screen.findByText("本班还没有学生")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "导入学生名册" }),
  ).not.toBeInTheDocument();
});
it("requires explicit confirmation and sends only selected students for removal", async () => {
  const mutation = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "POST") {
        mutation(JSON.parse(init.body as string));
        return json({ affected: 1 });
      }
      return json([
        {
          id: 1,
          student_id: "0001",
          name: "学生甲",
          must_change_password: false,
        },
        {
          id: 2,
          student_id: "0002",
          name: "学生乙",
          must_change_password: true,
        },
      ]);
    }),
  );
  const user = userEvent.setup();
  render(<Students classroomId={31} />);
  await user.click(await screen.findByLabelText("选择0001"));
  screen.getByRole("button", { name: "重置学生乙（0002）的密码" }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog")).toHaveTextContent("0002");
  await user.click(screen.getByRole("button", { name: "确认操作" }));
  await waitFor(() => expect(mutation).toHaveBeenCalledWith({
    student_ids: ["0002"],
    action: "reset-password",
  }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  mutation.mockClear();
  await user.click(screen.getByRole("button", { name: "将学生乙（0002）移出班级" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("0002");
  await user.click(screen.getByRole("button", { name: "取消" }));
  await user.click(screen.getByRole("button", { name: "移出班级" }));
  expect(mutation).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "确认操作" }));
  await waitFor(() =>
    expect(mutation).toHaveBeenCalledWith({
      student_ids: ["0001"],
      action: "remove",
    }),
  );
});

it("supports single-student and batch stage progress reset for all or selected chapters", async () => {
  const calls: Record<string, unknown>[] = [];
  let chapterRequests = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/reset-chapters")) {
        if (++chapterRequests === 1) return new Response(JSON.stringify({ detail: "章节读取失败" }), { status: 503 });
        return json([
          { id: 101, order_index: 1, title: "变量与输入", release_status: "published" },
          { id: 102, order_index: 2, title: "分支与循环", release_status: "published" },
        ]);
      }
      if (init.method === "POST" && url.endsWith("/students/batch")) {
        const body = JSON.parse(String(init.body));
        calls.push(body);
        return json({ affected: (body.student_ids as string[]).length });
      }
      return json([
        { id: 1, student_id: "0001", name: "学生甲", must_change_password: false },
        { id: 2, student_id: "0002", name: "学生乙", must_change_password: false },
      ]);
    }),
  );
  const user = userEvent.setup();
  render(<Students classroomId={31} />);

  // Single student per-chapter reset
  await user.click(await screen.findByRole("button", { name: "重置学生甲（0001）的关卡状态" }));
  const dialog = await screen.findByRole("dialog", { name: "重置学生关卡状态" });
  await user.click(within(dialog).getByRole("radio", { name: /按章节重置/ }));
  const confirmBtn = within(dialog).getByRole("button", { name: "确认重置" });
  expect(confirmBtn).toBeDisabled();
  expect(await within(dialog).findByText("章节读取失败")).toBeInTheDocument();
  await user.click(within(dialog).getByRole("radio", { name: /全部重置/ }));
  await user.click(within(dialog).getByRole("radio", { name: /按章节重置/ }));
  expect(within(dialog).queryByText(/本课程暂无可重置/)).not.toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "重试加载" }));
  await user.click(await within(dialog).findByRole("checkbox", { name: /第 1 章 变量与输入/ }));
  expect(confirmBtn).toBeEnabled();
  await user.click(confirmBtn);
  await waitFor(() =>
    expect(calls[0]).toEqual({
      student_ids: ["0001"],
      action: "reset-progress",
      reset_scope: "chapters",
      chapter_ids: [101],
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

  // Multi-select batch full reset
  await user.click(screen.getByLabelText("选择0001"));
  await user.click(screen.getByLabelText("选择0002"));
  await user.click(screen.getByRole("button", { name: "重置关卡状态" }));
  const batchDialog = await screen.findByRole("dialog", { name: "重置学生关卡状态" });
  await user.click(within(batchDialog).getByRole("button", { name: "确认重置" }));
  await waitFor(() =>
    expect(calls[1]).toEqual({
      student_ids: ["0001", "0002"],
      action: "reset-progress",
      reset_scope: "all",
    }),
  );
});
it("does not grant a student access to the teacher app", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      json({
        access_token: "student-token",
        user: { id: 1, name: "学生", role: "student", student_id: "001" },
      }),
    ),
  );
  const logged = vi.fn(),
    user = userEvent.setup();
  render(<Login onLogin={logged} />);
  await user.type(screen.getByLabelText("工号"), "001");
  await user.type(screen.getByLabelText("密码"), "password");
  await user.click(screen.getByRole("button", { name: "进入工作台" }));
  await screen.findByRole("alert");
  expect(logged).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("pythontopia-reborn-session")).toBeNull();
});
