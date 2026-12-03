import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClassPicker } from "@/components/class-picker";
import type { AnalyticsScope } from "@/lib/analytics-scope";
import type { Classroom } from "@/lib/types";

const activeRooms: Classroom[] = [
  { id: 1, name: "软件一班", course_id: 9, teacher_id: 1, status: "active", join_code: "A1" },
  { id: 2, name: "软件二班", course_id: 9, teacher_id: 1, status: "active", join_code: "A2" },
];
const archivedRooms: Classroom[] = [
  { id: 9, name: "2025秋 · 一班", course_id: 9, teacher_id: 1, status: "archived", join_code: "AR1" },
];

describe("ClassPicker scope mode (F-G01)", () => {
  it("shows active/all scope options, active group, and archived submenu with badge", async () => {
    const onChange = vi.fn<(next: AnalyticsScope) => void>();
    const user = userEvent.setup();
    const { rerender } = render(
      <ClassPicker
        allowAll
        ariaLabel="统计班级"
        activeClasses={activeRooms}
        archivedClasses={archivedRooms}
        value={{ kind: "active" }}
        onChange={onChange}
      />,
    );

    const trigger = screen.getByRole("button", { name: "统计班级" });
    expect(trigger).toHaveTextContent("全部在教班级");

    await user.click(trigger);
    expect(await screen.findByRole("menuitemradio", { name: /全部在教班级（2）/ })).toBeVisible();
    const allItem = screen.getByRole("menuitemradio", { name: /全部班级（含已归档 1）/ });
    expect(allItem).toBeVisible();
    await user.click(allItem);
    expect(onChange).toHaveBeenLastCalledWith({ kind: "all" });

    rerender(
      <ClassPicker
        allowAll
        ariaLabel="统计班级"
        activeClasses={activeRooms}
        archivedClasses={archivedRooms}
        value={{ kind: "all" }}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: "统计班级" })).toHaveTextContent("全部班级（含归档）");

    await user.click(screen.getByRole("button", { name: "统计班级" }));
    const archivedSub = await screen.findByRole("menuitem", { name: /已归档（1）/ });
    archivedSub.focus();
    await user.keyboard("{ArrowRight}");
    await user.click(await screen.findByRole("menuitemradio", { name: "2025秋 · 一班" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "room", id: 9 });

    rerender(
      <ClassPicker
        allowAll
        ariaLabel="统计班级"
        activeClasses={activeRooms}
        archivedClasses={archivedRooms}
        value={{ kind: "room", id: 9 }}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: "统计班级" })).toHaveTextContent("2025秋 · 一班");
    expect(screen.getByRole("button", { name: "统计班级" })).toHaveTextContent("已归档");
  });

  it("disables active-only option when course has only archived classrooms", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <ClassPicker
        allowAll
        ariaLabel="统计班级"
        activeClasses={[]}
        archivedClasses={archivedRooms}
        value={{ kind: "all" }}
        onChange={onChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "统计班级" }));
    const activeOpt = await screen.findByRole("menuitemradio", { name: /全部在教班级/ });
    expect(activeOpt).toHaveAttribute("aria-disabled", "true");
    expect(activeOpt).toHaveTextContent("当前没有在教班级");
  });
});
