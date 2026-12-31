import { afterEach, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "./render-with-toasts";
import { PaginatedRows } from "../src/components/paginated-rows";
import { ManagementTable, TablePreferences } from "../src/components/management-table";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "../src/components/ui/table";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows pagination when the twenty-sixth record arrives", async () => {
  const user = userEvent.setup();
  const list = (count: number) => (
    <PaginatedRows rows={Array.from({ length: count }, (_, i) => i + 1)}>
      {visible => <ul>{visible.map(n => <li key={n}>记录 {n}</li>)}</ul>}
    </PaginatedRows>
  );
  const view = render(list(25));
  expect(screen.getAllByRole("listitem")).toHaveLength(25);
  expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  view.rerender(list(26));
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("记录 26")).toBeVisible();
});

it("supports controlled externalPagination in ManagementTable without re-slicing pre-sliced rows while preserving internal paginate fallback", async () => {
  const user = userEvent.setup();
  const onPage = vi.fn();
  const onSize = vi.fn();

  const view = render(
    <ManagementTable
      externalPagination={{
        page: 2,
        size: 10,
        total: 2000,
        onPage,
        onSize,
      }}
    >
      <TableHeader>
        <TableRow>
          <TableHead>姓名</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {Array.from({ length: 10 }, (_, i) => (
          <TableRow key={i + 11}>
            <TableCell>学生 {i + 11}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ManagementTable>,
  );

  expect(screen.getByText("第 11–20 条，共 2000 条")).toBeVisible();
  expect(screen.getByText("学生 11")).toBeVisible();
  expect(screen.getByText("学生 20")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(onPage).toHaveBeenCalledWith(3);

  await user.click(screen.getByRole("combobox", { name: "每页条数" }));
  await user.click(await screen.findByRole("option", { name: "25" }));
  expect(onSize).toHaveBeenCalledWith(25);
  view.unmount();

  // Legacy internal paginate fallback remains unchanged
  render(
    <ManagementTable paginate>
      <TableHeader>
        <TableRow>
          <TableHead>姓名</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {Array.from({ length: 27 }, (_, i) => (
          <TableRow key={i + 1}>
            <TableCell>旧表学生 {i + 1}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ManagementTable>,
  );
  expect(screen.getByText("第 1–25 条，共 27 条")).toBeVisible();
  expect(screen.queryByText("旧表学生 26")).toBeNull();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByText("旧表学生 26")).toBeVisible();
});

it("syncs column preferences across view switches without leaking right freeze and only shows edge lines on horizontal overflow", async () => {
  const resizeCallbacks = new Set<ResizeObserverCallback>();
  class MockResizeObserver {
    private readonly cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
      resizeCallbacks.add(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {
      resizeCallbacks.delete(this.cb);
    }
  }
  const triggerResize = () => {
    for (const cb of [...resizeCallbacks]) {
      cb([], {} as ResizeObserver);
    }
  };
  vi.stubGlobal("ResizeObserver", MockResizeObserver);

  const viewportWidth = 900;
  let cellWidth = 150;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("data-slot") === "table-container") return viewportWidth;
    return 0;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.tagName === "TH") {
      return { width: cellWidth, height: 40, top: 0, left: 0, bottom: 40, right: cellWidth, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    }
    return { width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });

  const user = userEvent.setup();
  const renderView = (mode: "with-action" | "no-action") => (
    <TablePreferences>
      <ManagementTable toolsId="shared-view-table">
        <TableHeader>
          <TableRow>
            <TableHead>名称</TableHead>
            <TableHead>状态</TableHead>
            <TableHead>进度</TableHead>
            {mode === "with-action" ? <TableHead>操作</TableHead> : <TableHead>更新时间</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>记录一</TableCell>
            <TableCell>正常</TableCell>
            <TableCell>100%</TableCell>
            <TableCell>{mode === "with-action" ? "编辑" : "2026-12-10 09:00"}</TableCell>
          </TableRow>
        </TableBody>
      </ManagementTable>
    </TablePreferences>
  );

  // 1) Non-overflow view with 操作 column (4 * 150 = 600 <= 900): NO left-edge / right-edge lines
  const view = render(renderView("with-action"));
  act(() => {
    triggerResize();
  });
  const frame = view.container.querySelector(".management-frame")!;
  expect(frame).not.toHaveAttribute("data-overflow");
  expect(view.container.querySelectorAll(".left-edge")).toHaveLength(0);
  expect(view.container.querySelectorAll(".right-edge")).toHaveLength(0);

  // Verify default right freeze is 1 column on the with-action view
  await user.click(screen.getByRole("button", { name: /列设置/ }));
  expect(screen.getByRole("combobox", { name: "右侧冻结" })).toHaveTextContent("1 列");
  await user.keyboard("{Escape}");

  // 2) Overflowing view with 操作 column (4 * 300 = 1200 > 900): left-edge & right-edge appear
  cellWidth = 300;
  act(() => {
    triggerResize();
  });
  expect(frame).toHaveAttribute("data-overflow", "true");
  expect(view.container.querySelectorAll("thead .left-edge")).toHaveLength(1);
  expect(view.container.querySelectorAll("thead .right-edge")).toHaveLength(1);

  // 3) Switch to a view WITHOUT 操作 column reusing the same ManagementTable instance:
  //    right freeze resets cleanly to 0 without leaking right=1 or writing stale prefs back
  view.rerender(renderView("no-action"));
  act(() => {
    triggerResize();
  });
  expect(view.container.querySelectorAll("thead .left-edge")).toHaveLength(1);
  expect(view.container.querySelectorAll("thead .right-edge")).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: /列设置/ }));
  expect(screen.getByRole("combobox", { name: "右侧冻结" })).toHaveTextContent("0 列");
  // Customize left freeze to 2 on no-action view, switch away and back -> restored per view
  await user.click(screen.getByRole("combobox", { name: "左侧冻结" }));
  await user.click(await screen.findByRole("option", { name: "2 列" }));
  await user.keyboard("{Escape}");

  view.rerender(renderView("with-action"));
  act(() => {
    triggerResize();
  });
  await user.click(screen.getByRole("button", { name: /列设置/ }));
  expect(screen.getByRole("combobox", { name: "左侧冻结" })).toHaveTextContent("1 列");
  expect(screen.getByRole("combobox", { name: "右侧冻结" })).toHaveTextContent("1 列");
  await user.keyboard("{Escape}");

  view.rerender(renderView("no-action"));
  act(() => {
    triggerResize();
  });
  await user.click(screen.getByRole("button", { name: /列设置/ }));
  expect(screen.getByRole("combobox", { name: "左侧冻结" })).toHaveTextContent("2 列");
  expect(screen.getByRole("combobox", { name: "右侧冻结" })).toHaveTextContent("0 列");
});
