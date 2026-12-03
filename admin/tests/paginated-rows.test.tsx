import { expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "./render-with-toasts";
import { PaginatedRows } from "../src/components/paginated-rows";
import { ManagementTable } from "../src/components/management-table";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "../src/components/ui/table";

it("shows pagination when the eleventh record arrives", async () => {
  const user = userEvent.setup();
  const list = (count: number) => (
    <PaginatedRows rows={Array.from({ length: count }, (_, i) => i + 1)}>
      {visible => <ul>{visible.map(n => <li key={n}>记录 {n}</li>)}</ul>}
    </PaginatedRows>
  );
  const view = render(list(10));
  expect(screen.getAllByRole("listitem")).toHaveLength(10);
  expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  view.rerender(list(11));
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("记录 11")).toBeVisible();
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
        {Array.from({ length: 12 }, (_, i) => (
          <TableRow key={i + 1}>
            <TableCell>旧表学生 {i + 1}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ManagementTable>,
  );
  expect(screen.getByText("第 1–10 条，共 12 条")).toBeVisible();
  expect(screen.queryByText("旧表学生 11")).toBeNull();
  await user.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByText("旧表学生 11")).toBeVisible();
});
