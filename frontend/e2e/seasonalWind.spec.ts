import { expect, test } from "@playwright/test";
import { makeTaskChapter } from "../tests/chapterTaskFixtures";

test("地图、晶柱和服务端重定位各经过一次季节叶幕", async ({ page }) => {
  test.setTimeout(90000);
  const chapters = [1, 2].map(id => ({
    id, title: id === 1 ? "起点" : "终点", order_index: id, available: true, map_mode: "fixed_hub",
  }));
  const player = { map_key: "town_hub", tile_x: 32, tile_y: 23, direction: "up" };
  let chapterId = 1;
  let relocateOnSave = false;
  let connect!: () => void;
  const connecting = new Promise<void>(resolve => { connect = resolve; });
  const world = () => ({
    player, chapters, npcs: [], flags: [], default_role: null, unlocked_chapter_ids: [1, 2],
    chapter_map: { chapter_id: chapterId, map_mode: "fixed_hub", map_revision: 1 },
    current_chapter_id: chapterId,
  });
  const modes: string[] = [];
  let release!: () => void;
  await page.addInitScript(() => sessionStorage.setItem("pythontopia-reborn-session", "wind-test"));
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown;
    switch (path) {
      case "/api/auth/me":
        json = { id: 1, role: "student", name: "风信测试", student_id: "01" };
        break;
      case "/api/classrooms":
        json = [{ id: 1, teacher_id: 2, name: "风信测试班" }];
        break;
      case "/api/chapter-tasks":
        json = { chapters: chapters.map(ch => makeTaskChapter({ ...ch, completed: true })) };
        break;
      case "/api/world":
        await connecting;
        json = world();
        break;
      case "/api/world/chapter-travel": {
        const body = route.request().postDataJSON();
        modes.push(body.mode);
        await new Promise<void>(resolve => { release = resolve; });
        chapterId = body.target_chapter_id;
        json = { player, world: world(), current_chapter_id: chapterId };
        break;
      }
      case "/api/world/position":
        if (relocateOnSave) {
          relocateOnSave = false;
          chapterId = 2;
          json = { ...player, relocated: true, relocated_reason: "chapter_changed", world: world() };
        } else json = player;
        break;
      default:
        await route.fulfill({ status: 404, json: { detail: "Unexpected test API" } });
        return;
    }
    await route.fulfill({ json });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/world");
  const loading = page.locator(".welcome-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(loading).toHaveCSS("border-top-width", "0px");
  await expect(loading).toHaveCSS("backdrop-filter", "none");
  expect(await loading.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  connect();
  const welcome = page.getByRole("button", { name: "按任意键继续" });
  await expect(welcome).toBeVisible({ timeout: 45000 });
  await expect(welcome).toHaveCSS("min-height", "44px");
  await expect(welcome).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Tab");
  await expect(welcome).toBeFocused();
  await expect(welcome).toHaveCSS("outline-style", "solid");
  await expect(welcome).toHaveCSS("animation-name", "none");
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("Enter");

  const overlay = page.locator(".world-transition-overlay");
  await expect(overlay).toBeHidden();
  await overlay.evaluate(node => {
    let shows = 0;
    const observer = new MutationObserver(records => {
      for (const change of records) {
        if (change.oldValue !== null) node.setAttribute("data-test-show-count", String(++shows));
      }
    });
    observer.observe(node, { attributes: true, attributeFilter: ["hidden"], attributeOldValue: true });
  });
  await page.getByRole("button", { name: "地图", exact: true }).click();
  await page.getByRole("button", { name: "返回青松郡地区图", exact: true }).click();
  await page.getByRole("button", { name: /选择第 2 章 终点/ }).click();
  await page.getByRole("button", { name: "查看小镇", exact: true }).click();
  await page.getByRole("button", { name: "传送至此章晶柱", exact: true }).click();
  await expect(overlay).toBeVisible();
  await expect(page.locator(".world-travel-status")).toContainText("终点");
  const display = await page.context().newCDPSession(page);
  await display.send("Emulation.setDeviceMetricsOverride", {
    width: 1441, height: 901, deviceScaleFactor: 1.5, mobile: false,
  });
  await expect.poll(() => overlay.evaluate(node => {
    const canvas = node as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const rect = canvas.getBoundingClientRect();
    const pixelScale = rect.width * devicePixelRatio / canvas.width;
    return devicePixelRatio === 1.5 && rect.width >= innerWidth && rect.height >= innerHeight &&
      rect.width < innerWidth + 4 && Math.abs(pixelScale - Math.round(pixelScale)) < 0.001 &&
      [[0, 0], [0, canvas.height - 1], [canvas.width - 1, 0], [canvas.width - 1, canvas.height - 1]]
        .every(([x, y]) => ctx.getImageData(x!, y!, 1, 1).data[3] === 255);
  })).toBe(true);
  release();
  await expect(overlay).toBeHidden();
  await expect(page.locator(".world-location")).toContainText("终点");
  await expect(page.locator(".world-location-icon")).toHaveCSS("width", "16px");

  await page.keyboard.press("e");
  await page.getByRole("button", { name: /选择第 1 章 起点/ }).click();
  await page.getByRole("button", { name: "传送至此章", exact: true }).click();
  await expect(overlay).toBeVisible();
  await expect(page.locator(".world-travel-status")).toContainText("晶柱连通中");
  release();
  await expect(overlay).toBeHidden();
  await expect(page.locator(".world-location")).toContainText("起点");
  // Moving after arrival causes a normal position save. The authoritative
  // redirect must run without a chapter request or a destination nameplate.
  relocateOnSave = true;
  await page.keyboard.down("s");
  try {
    await expect(overlay).toBeVisible({ timeout: 8000 });
  } finally {
    await page.keyboard.up("s");
  }
  await expect(overlay).toBeHidden();
  await expect(page.locator(".world-location")).toHaveCount(0);
  expect(relocateOnSave).toBe(false);
  await expect(overlay).toHaveAttribute("data-test-show-count", "3");
  expect(modes).toEqual(["map_teleport", "statue"]);
});
