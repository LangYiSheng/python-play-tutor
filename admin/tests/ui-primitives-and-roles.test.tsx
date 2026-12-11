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

    // Only one unified upload entry ("上传自定义 PNG") exists both before and after expanding picker
    expect(within(dialog).getAllByRole("button", { name: /上传/ })).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "上传自定义 PNG" })).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "上传" })).not.toBeInTheDocument();

    // Open visual pixel thumbnail grid instead of a blind dropdown
    const pickerTrigger = within(dialog).getByRole("button", { name: "选择像素角色" });
    expect(pickerTrigger).toHaveTextContent("像素角色 3");
    await user.click(pickerTrigger);

    // Still only one upload entry after expansion, and grid expands naturally without inner scrollbar
    expect(within(dialog).getAllByRole("button", { name: /上传/ })).toHaveLength(1);
    const radioGroup = within(dialog).getByRole("radiogroup", { name: "像素角色列表" });
    expect(radioGroup.className).not.toContain("overflow-y-auto");
    expect(radioGroup.className).not.toContain("max-h-56");
    const options = within(radioGroup).getAllByRole("radio");
    expect(options).toHaveLength(32);
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 3" })).toHaveAttribute("aria-checked", "true");
    // Focus moves immediately onto the currently selected thumbnail without pressing Tab
    expect(options[3]).toHaveFocus();

    // Keyboard navigation (6-column stepping + Home/End) selects sprites while keeping grid open
    await user.keyboard("{ArrowRight}");
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 4" })).toHaveAttribute("aria-checked", "true");
    expect(options[4]).toHaveFocus();
    expect(pickerTrigger).toHaveTextContent("像素角色 4");
    expect(within(dialog).getByRole("button", { name: "保存" })).toBeEnabled();

    await user.keyboard("{ArrowDown}");
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 10" })).toHaveAttribute("aria-checked", "true");
    expect(options[10]).toHaveFocus();

    await user.keyboard("{Home}");
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 0" })).toHaveAttribute("aria-checked", "true");
    expect(options[0]).toHaveFocus();

    await user.keyboard("{End}");
    expect(within(radioGroup).getByRole("radio", { name: "像素角色 31" })).toHaveAttribute("aria-checked", "true");
    expect(options[31]).toHaveFocus();

    // Escape closes only the grid without closing dialog and restores focus to trigger
    await user.keyboard("{Escape}");
    expect(within(dialog).queryByRole("radiogroup", { name: "像素角色列表" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: /编辑教学角色/ })).toBeVisible();
    expect(pickerTrigger).toHaveFocus();

    // Re-open, select a sprite by clicking it -> closes grid and returns focus cleanly to trigger
    await user.click(pickerTrigger);
    const reopenedGroup = within(dialog).getByRole("radiogroup", { name: "像素角色列表" });
    const reopenedOptions = within(reopenedGroup).getAllByRole("radio");
    expect(reopenedOptions[31]).toHaveFocus();
    await user.click(reopenedOptions[7]);
    expect(within(dialog).queryByRole("radiogroup", { name: "像素角色列表" })).not.toBeInTheDocument();
    expect(pickerTrigger).toHaveTextContent("像素角色 7");
    expect(pickerTrigger).toHaveFocus();
  });

  it("smoothly scrolls the single dialog container to reveal expanded natural-height sprite grid and off-screen selected sprite without nested grid scroll", async () => {
    const sprites = Array.from({ length: 32 }, (_, idx) => ({
      id: `sprite-${idx}`,
      kind: "sprite" as const,
      name: `像素角色 ${idx}`,
      url: `/assets/sprites/char-${idx}.png`,
      frame_width: 16,
      frame_height: 20,
    }));
    const portraits = [
      { id: "portrait-0", kind: "portrait" as const, name: "教授立绘", url: "/assets/portraits/prof.png" },
    ];
    const role = {
      key: "professor",
      revision: 1,
      name: "陆教授",
      persona: "严谨温和的教授",
      portrait: portraits[0],
      sprite: sprites[25],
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

    const scrollerScrollTo = vi.fn();
    const gridScrollTo = vi.fn();
    const originalGetRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("dialog-scroll")) {
        return { top: 140, bottom: 660, left: 280, right: 1000, width: 720, height: 520, x: 280, y: 140, toJSON: () => ({}) } as DOMRect;
      }
      if (this.id === "sprite-picker-panel") {
        return { top: 610, bottom: 1140, left: 296, right: 984, width: 688, height: 530, x: 296, y: 610, toJSON: () => ({}) } as DOMRect;
      }
      if (this.getAttribute("role") === "radiogroup") {
        return { top: 646, bottom: 1126, left: 308, right: 972, width: 664, height: 480, x: 308, y: 646, toJSON: () => ({}) } as DOMRect;
      }
      if (this.getAttribute("role") === "radio" && this.getAttribute("aria-label") === "像素角色 25") {
        return { top: 960, bottom: 1036, left: 420, right: 520, width: 100, height: 76, x: 420, y: 960, toJSON: () => ({}) } as DOMRect;
      }
      return originalGetRect.call(this);
    });
    const originalScrollTo = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = function (this: HTMLElement, ...args: unknown[]) {
      const options = args[0] as ScrollToOptions | undefined;
      if (this.classList.contains("dialog-scroll")) {
        scrollerScrollTo(options);
      } else if (this.getAttribute("role") === "radiogroup") {
        gridScrollTo(options);
      } else if (originalScrollTo) {
        (originalScrollTo as (...params: unknown[]) => void).apply(this, args);
      }
    };

    try {
      const user = userEvent.setup();
      render(<PlatformRoles />);

      await user.click(await screen.findByRole("button", { name: "编辑陆教授" }));
      const dialog = await screen.findByRole("dialog", { name: /编辑教学角色/ });
      const pickerTrigger = within(dialog).getByRole("button", { name: "选择像素角色" });
      await user.click(pickerTrigger);

      const radioGroup = within(dialog).getByRole("radiogroup", { name: "像素角色列表" });
      expect(radioGroup.className).not.toContain("overflow-y-auto");
      expect(radioGroup.className).not.toContain("max-h-56");
      const selectedOption = within(radioGroup).getByRole("radio", { name: "像素角色 25" });
      expect(selectedOption).toHaveFocus();

      // Only the single outer dialog-scroll container scrolls; inner grid never scrolls independently
      expect(scrollerScrollTo).toHaveBeenCalledWith({ top: 458, behavior: "smooth" });
      expect(gridScrollTo).not.toHaveBeenCalled();

      // Clicking 收起 closes grid and returns focus to trigger
      await user.click(within(dialog).getByRole("button", { name: "收起" }));
      expect(within(dialog).queryByRole("radiogroup", { name: "像素角色列表" })).not.toBeInTheDocument();
      expect(pickerTrigger).toHaveFocus();

      // Single upload button switches cleanly into custom PNG upload and back
      await user.click(within(dialog).getByRole("button", { name: "上传自定义 PNG" }));
      expect(within(dialog).getByLabelText("上传像素角色")).toBeVisible();
      await user.click(within(dialog).getByRole("button", { name: "选内置" }));
      expect(within(dialog).getByRole("radiogroup", { name: "像素角色列表" })).toBeVisible();
    } finally {
      HTMLElement.prototype.scrollTo = originalScrollTo;
    }
  });
});
