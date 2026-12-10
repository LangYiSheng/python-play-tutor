import { makeChapterTask, makeTaskChapter } from "../tests/chapterTaskFixtures";
import { test, expect, type Page } from "@playwright/test";

interface Cards { layout: string; surfaces: string[]; }

const panel = (page: Page) => page.locator(".overlay-host.game-workspace");
const closeButton = (page: Page) => panel(page).getByRole("button", { name: "关闭当前工作区", exact: true });

async function noHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const overflow = await panel(page).evaluate(root => [root, ...root.querySelectorAll<HTMLElement>(
    ".workspace-shell,.town-content,.quest-directory,.quest-detail,.lesson-content,.practice-content,.learning-support,.assistant-panel",
  )].filter(element => element.getClientRects().length && !element.closest("[hidden]"))
    .filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className));
  expect(overflow).toEqual([]);
}

async function shell(page: Page, title: string, cards: Cards) {
  const current = panel(page), heading = current.locator(".game-workspace-title h2");
  await expect(current).toBeVisible();
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText(title);
  await expect(heading).toBeInViewport({ ratio: 1 });
  const dimensions = await current.locator(".workspace-shell").boundingBox(), viewport = page.viewportSize()!;
  const rootSize = await page.locator("html").evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  const compact = ![".learning-layout", ".map-layout"].includes(cards.layout);
  const expectedWidth = compact ? Math.min(viewport.width - 32, 92 * rootSize) : viewport.width - 32;
  const expectedHeight = compact ? Math.min(viewport.height - 12, 54 * rootSize) : viewport.height - 12;
  expect(dimensions!.width).toBeCloseTo(expectedWidth, 0);
  expect(dimensions!.height).toBeCloseTo(expectedHeight, 0);
  expect(dimensions!.x).toBeCloseTo((viewport.width - expectedWidth) / 2, 0);
  expect(dimensions!.y).toBeCloseTo((viewport.height - 12 - expectedHeight) / 2, 0);
  expect(await current.locator(".workspace-shell").evaluate(element => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, image: style.backgroundImage, border: style.borderWidth, shadow: style.boxShadow };
  })).toEqual({ background: "rgba(0, 0, 0, 0)", image: "none", border: "0px", shadow: "none" });
  expect(await current.locator(".game-workspace-title > .game-icon").evaluate(element => {
    const style = getComputedStyle(element);
    return { width: style.width, height: style.height, color: style.color };
  })).toEqual({ width: "22px", height: "22px", color: "rgb(230, 190, 118)" });
  const sizes = await heading.evaluate(element => ({ title: Number.parseFloat(getComputedStyle(element).fontSize), root: Number.parseFloat(getComputedStyle(document.documentElement).fontSize) }));
  expect(sizes.title).toBeCloseTo(sizes.root * 1.2, 1);
  const close = closeButton(page), closeBox = await close.boundingBox(), titleBox = await heading.boundingBox();
  await expect(close).toBeInViewport({ ratio: 1 });
  expect(closeBox!.height).toBeGreaterThanOrEqual(34);
  expect(closeBox!.x).toBeGreaterThan(titleBox!.x + titleBox!.width);
  expect(closeBox!.x + closeBox!.width).toBeLessThanOrEqual(dimensions!.x + dimensions!.width + 1);
  const style = await close.evaluate(element => {
    const value = getComputedStyle(element);
    return { background: value.backgroundColor, color: value.color, border: value.borderColor, radius: value.borderRadius, padding: value.padding, shadow: value.boxShadow };
  });
  expect(style.radius).toBe("8px");
  const layout = current.locator(cards.layout);
  expect(await layout.evaluate(element => {
    const value = getComputedStyle(element);
    return { background: value.backgroundColor, image: value.backgroundImage, border: value.borderWidth, shadow: value.boxShadow };
  })).toEqual({ background: "rgba(0, 0, 0, 0)", image: "none", border: "0px", shadow: "none" });
  for (const selector of cards.surfaces) {
    const surface = current.locator(selector);
    await expect(surface).toBeVisible();
    expect(await surface.evaluate(element => Number.parseFloat(getComputedStyle(element).borderRadius))).toBe(10);
    if (selector === ".journal-index") {
      await expect(surface).toHaveCSS("background-color", "rgb(251, 245, 233)");
      continue;
    }
    expect(await surface.evaluate(element => {
      const value = getComputedStyle(element);
      return value.backgroundColor !== "rgba(0, 0, 0, 0)" || value.backgroundImage !== "none";
    })).toBe(true);
  }
  if (cards.surfaces.length === 2 && cards.layout !== ".learning-layout") {
    expect(await layout.evaluate(element => getComputedStyle(element).columnGap)).toBe("10px");
    const first = await current.locator(cards.surfaces[0]!).boundingBox(), second = await current.locator(cards.surfaces[1]!).boundingBox();
    expect(second!.x - first!.x - first!.width).toBeCloseTo(10, 0);
  }
  await noHorizontalOverflow(page);
  const thickButtons = await current.evaluate(root => Array.from(root.querySelectorAll<HTMLButtonElement>("button"))
    .filter(button => button.getClientRects().length && !button.closest("[hidden],[inert]"))
    .filter(button => {
      const css = getComputedStyle(button);
      const bottomLimit = button.getAttribute("role") === "tab" ? 2.1 : 1.1;
      return css.boxShadow !== "none" || parseFloat(css.borderBottomWidth) > bottomLimit
        || [css.borderTopWidth, css.borderRightWidth, css.borderLeftWidth].some(value => parseFloat(value) > 1.1);
    }).map(button => button.textContent?.trim() || button.getAttribute("aria-label")));
  expect(thickButtons).toEqual([]);
  const sidebar = current.locator(".learning-support,.town-sidebar,.journal-index,.map-sidebar");
  if (cards.layout === ".learning-layout" && await sidebar.count()) {
    await current.getByRole("button", { name: "折叠侧边栏", exact: true }).click();
    await expect(sidebar).toBeHidden();
    const expand = current.getByRole("button", { name: "展开侧边栏", exact: true });
    await expect(expand).toBeInViewport({ ratio: .99 });
    await expand.click();
    await expect(sidebar).toBeVisible();
  } else {
    await expect(current.getByRole("button", { name: "折叠侧边栏", exact: true })).toHaveCount(0);
    await expect(current.getByRole("button", { name: "展开侧边栏", exact: true })).toHaveCount(0);
    if (await sidebar.count()) await expect(sidebar).toBeVisible();
  }
  return style;
}

async function checkJournalControls(page: Page) {
  await page.getByRole("navigation", { name: "小镇菜单" }).getByRole("button", { name: /^任务日志/ }).click();
  const header = await shell(page, "任务日志", { layout: ".journal-book", surfaces: [".journal-index", ".journal-detail-panel"] });
  await expect(panel(page).getByRole("navigation", { name: "章节任务" })).toBeVisible();
  const filters = panel(page).getByRole("group", { name: "筛选章节任务" });
  for (const name of ["未满星", "可补星", "全部"]) {
    const button = filters.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  return header;
}

for (const mapKey of ["town_hub", "library", "workshop"]) {
  test(`地图画布填满视口并保留键盘返回顺序 · ${mapKey}`, async ({ page }) => {
    const chapter = { id: 1, title: "入门", order_index: 1, available: true, map_mode: "fixed_hub" };
    const player = { map_key: mapKey, tile_x: mapKey === "town_hub" ? 28 : 8, tile_y: 10, direction: "down" };
    const responses: Record<string, unknown> = {
      "/api/auth/me": { id: 1, role: "student", name: "地图验收", student_id: "01" },
      "/api/classrooms": [{ id: 1, teacher_id: 2, name: "测试班" }],
      "/api/chapter-tasks": { chapters: [makeTaskChapter({ ...chapter, tasks: [makeChapterTask({ id: "read", title: "基础阅读", kind: "reading" })] })] },
      "/api/world": { player, chapters: [chapter], current_chapter_id: 1, unlocked_chapter_ids: [1],
        npcs: [], flags: [], chapter_map: { chapter_id: 1, map_mode: "fixed_hub", map_revision: 1 } },
      "/api/world/position": player,
    };
    await page.route("**/api/**", route => {
      const data = responses[new URL(route.request().url()).pathname];
      return route.fulfill({ status: data ? 200 : 404, json: data ?? {} });
    });
    await page.addInitScript(() => sessionStorage.setItem("pythontopia-reborn-session", "map-fixture"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/world");
    await page.getByRole("button", { name: "按任意键继续" }).click();
    if (mapKey === "town_hub") {
      await checkJournalControls(page);
      await page.keyboard.press("Escape");
    }
    await page.getByRole("button", { name: "地图", exact: true }).click();
    if (mapKey === "town_hub") {
      await shell(page, "小镇地图", { layout: ".map-layout", surfaces: [".map-main", ".map-sidebar"] });
    }
    const stage = page.locator(".map-stage");
    const canvas = stage.locator("canvas");
    async function checkPixels() {
      await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext("2d")!;
        const scale = devicePixelRatio >= 1.5 ? 2 : 1;
        if (el.width !== el.clientWidth * scale || el.height !== el.clientHeight * scale) return false;
        return [[0, 0], [0, el.height - 1], [el.width - 1, 0], [el.width - 1, el.height - 1]]
          .every(([x, y]) => {
            const [r, g, b, a] = ctx.getImageData(x!, y!, 1, 1).data;
            return a === 255 && !["31,58,49", "32,59,50", "47,73,54", "20,35,31"].includes([r, g, b].join(","));
          });
      })).toBe(true);
    }
    await expect(stage).toHaveAttribute("aria-busy", "false");
    await expect(stage.getByRole("alert")).toHaveCount(0);
    await expect(page.locator(".map-player")).toBeVisible();
    await checkPixels();
    const zoom = page.getByRole("group", { name: "缩放控制" }).locator("button:enabled").first();
    if (await zoom.count()) await zoom.click();
    const box = (await stage.boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 5, box.y + box.height - 5, { steps: 5 });
    await page.mouse.up();
    await page.setViewportSize({ width: 1300, height: 820 });
    await checkPixels();
    if (mapKey === "workshop") await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("button", { name: "返回青松郡地区图" }).click();
    await expect(page.locator(".region-marker")).toBeVisible();
    await expect(page.locator(".map-player")).toHaveCount(0);
    await checkPixels();
    await page.keyboard.press("Escape");
    await expect(stage.getByRole("img", { name: "地图预览", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".world-canvas")).toBeFocused();
  });
}
