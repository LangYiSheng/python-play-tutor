import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PlatformRoles } from "@/features/management/platform-roles";
import { render } from "./render-with-toasts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Global UI primitives: Checkbox & Sheet", () => {
  it("renders high-contrast unchecked border and Minus icon for indeterminate Checkbox states", () => {
    const { container } = render(
      <div>
        <Checkbox aria-label="未勾选框" checked={false} />
        <Checkbox aria-label="已勾选框" checked />
        <Checkbox aria-label="半选属性框" checked={false} indeterminate />
        <Checkbox aria-label="半选值框" checked="indeterminate" />
      </div>,
    );

    const unchecked = screen.getByRole("checkbox", { name: "未勾选框" });
    expect(unchecked.className).toContain("border-slate-500");
    expect(unchecked.className).not.toContain("border-input ");

    const checked = screen.getByRole("checkbox", { name: "已勾选框" });
    expect(checked.querySelector('[data-slot="checkbox-check-icon"]')).not.toBeNull();
    expect(checked.querySelector('[data-slot="checkbox-indeterminate-icon"]')).toBeNull();

    for (const label of ["半选属性框", "半选值框"]) {
      const mixed = screen.getByRole("checkbox", { name: label });
      expect(mixed).toHaveAttribute("aria-checked", "mixed");
      expect(mixed.querySelector('[data-slot="checkbox-indeterminate-icon"]')).not.toBeNull();
      expect(mixed.querySelector('[data-slot="checkbox-check-icon"]')).toBeNull();
    }

    expect(container.querySelectorAll('[data-slot="checkbox-indeterminate-icon"]')).toHaveLength(2);
  });

  it("keeps initial Sheet focus at the top close button instead of jumping to bottom actions, resets scrollTop, and restores focus on Escape", async () => {
    const user = userEvent.setup();
    function SheetHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            打开详情抽屉
          </button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent className="overflow-y-auto">
              <SheetHeader>
                <SheetTitle>长内容详情</SheetTitle>
                <SheetDescription>用于校验抽屉默认顶部聚焦</SheetDescription>
              </SheetHeader>
              <div style={{ height: 1400 }}>正文内容</div>
              <button type="button">底部跳转按钮</button>
            </SheetContent>
          </Sheet>
        </div>
      );
    }

    render(<SheetHarness />);
    const trigger = screen.getByRole("button", { name: "打开详情抽屉" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "长内容详情" });
    const closeBtn = within(dialog).getByRole("button", { name: "关闭抽屉" });
    const bottomBtn = within(dialog).getByRole("button", { name: "底部跳转按钮" });

    await waitFor(() => expect(closeBtn).toHaveFocus());
    expect(bottomBtn).not.toHaveFocus();
    expect(dialog.scrollTop).toBe(0);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

describe("PlatformRoles visual sprite grid picker & balanced preview stages", () => {
  it("replaces blind 32-item sprite select with a keyboard-navigable thumbnail grid and equal-height preview stages", async () => {
    const sprites = Array.from({ length: 32 }, (_, idx) => ({
      id: `sprite-${idx}`,
      kind: "sprite" as const,
      name: `像素角色 ${idx}`,
      url: `/assets/sprites/char-${idx}.png`,
      frame_width: 16,
      frame_height: 20,
    }));
    const portraits = [
      { id: "portrait-0", kind: "portrait" as const, name: "馆长立绘", url: "/assets/portraits/lib.png" },
      { id: "portrait-1", kind: "portrait" as const, name: "教授立绘", url: "/assets/portraits/prof.png" },
    ];
    const role = {
      key: "librarian",
      revision: 2,
      name: "林馆长",
      persona: "温和耐心的图书管理员",
      portrait: portraits[0],
      sprite: sprites[3],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          roles: [role],
          assets: [...portraits, ...sprites],
        }),
      ),
    );

    const user = userEvent.setup();
    render(<PlatformRoles />);

    await user.click(await screen.findByRole("button", { name: "编辑林馆长" }));
    const dialog = await screen.findByRole("dialog", { name: /编辑教学角色/ });

    // Both portrait & sprite previews render inside equal-height h-44 centered checkered stages
    const stages = dialog.querySelectorAll('[data-slot="role-preview-stage"]');
    expect(stages).toHaveLength(2);
    for (const stage of stages) {
      expect(stage.className).toContain("h-44");
      expect(stage.className).toContain("items-center");
      expect(stage.className).toContain("justify-center");
    }

    // Open visual pixel thumbnail grid instead of a blind dropdown
    const pickerTrigger = within(dialog).getByRole("button", { name: "选择像素角色" });
    expect(pickerTrigger).toHaveTextContent("像素角色 3");
    await user.click(pickerTrigger);

    const radioGroup = within(dialog).getByRole("radiogroup", { name: "像素角色列表" });
    const options = within(radioGroup).getAllByRole("radio");
    expect(options).toHaveLength(32);
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 3" })).toHaveAttribute("aria-checked", "true");

    // Keyboard navigation selects next sprite and Escape closes only the grid without closing dialog
    options[3].focus();
    await user.keyboard("{ArrowRight}");
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 4" })).toHaveAttribute("aria-checked", "true");
    expect(pickerTrigger).toHaveTextContent("像素角色 4");
    expect(within(dialog).getByRole("button", { name: "保存" })).toBeEnabled();

    await user.keyboard("{Escape}");
    expect(within(dialog).queryByRole("radiogroup", { name: "像素角色列表" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: /编辑教学角色/ })).toBeVisible();
  });
});
