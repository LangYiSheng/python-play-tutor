import { expect, test } from "@playwright/test";

test("the public home keeps game resources separate and links both audiences", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Python");
  await expect(page.locator("#demo-modal")).toHaveCount(0);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await page.locator(".brand-link, .top-nav, .header-actions").evaluateAll((items) =>
      items.map((item) => {
        const { left, right } = item.getBoundingClientRect();
        return { left, right };
      }),
    );
    expect(bounds).toHaveLength(3);
    expect(bounds[0]!.right).toBeLessThanOrEqual(bounds[1]!.left);
    expect(bounds[1]!.right).toBeLessThanOrEqual(bounds[2]!.left);
    expect(bounds[2]!.right).toBeLessThanOrEqual(width);
  }
  await page.getByRole("button", { name: "暂停动效" }).click();
  await expect(page.getByRole("button", { name: "恢复动效" })).toBeVisible();
  await page.getByRole("link", { name: "学生端", exact: true }).click();
  await expect(page.locator("#town h2")).toBeInViewport();
  await page.getByRole("link", { name: "教师端", exact: true }).click();
  await expect(page.locator("#teacher h2")).toBeInViewport();
  await expect(page.locator('header a[href="/teacher/"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "教师登录", exact: true })).toHaveAttribute("href", "/teacher/");
  await expect(page.locator('a[href="/login"]')).toHaveCount(2);
  expect(requests.filter((url) => /^(?:\/api\/)|phaser|WorldPage|world_characters/i.test(url))).toEqual([]);
  await page.getByRole("link", { name: "去教师后台看看" }).click();
  await expect(page).toHaveURL(/\/teacher\/$/);
  await expect(page.getByRole("heading", { name: "登录工作台" })).toBeVisible();
  await page.getByRole("link", { name: "返回主页", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(page.locator("#hero")).toBeVisible();
});

test("login, credits and protected student URLs keep their separate entry points", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  await page.locator(".header-enter-btn").click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("学号", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "关于与更新" }).click();
  await expect(page).toHaveURL(/\/credits$/);
  await page.getByRole("link", { name: "返回登录" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("link", { name: "认识青松学镇" }).click();
  await expect(page.locator("#hero")).toBeVisible();
  for (const url of ["/world", "/change-password"]) {
    await page.goto(url);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator(".arrival-panel form")).toBeVisible();
  }
});
