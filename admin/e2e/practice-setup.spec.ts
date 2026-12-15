import { expect, test } from "@playwright/test";
import { json, setup } from "./helpers";

test("备课与章节里设置六类练习题，固定题单排序并保存后可从闯关练习继续编辑", async ({ page, request }) => {
  test.setTimeout(150000);
  page.on("pageerror", (error) => { throw error; });
  const { headers, scoped, chapterId } = await setup(page, request, "练习配置");
  const point = async (title: string) => {
    const row = await json<{ id: number }>(await request.post(scoped("/teacher/knowledge-points"), {
      headers, data: { chapter_id: chapterId, title, content: {} },
    }));
    return row.id;
  };
  const boundary = await point("边界判断");
  const addition = await point("变量累加");
  const create = async (pointId: number, data: Record<string, unknown>) => {
    const row = await json<{ id: string }>(await request.post(scoped("/teacher/questions"), {
      headers, data: { ...data, chapter_ids: [chapterId], knowledge_point_ids: [pointId], status: "ready" },
    }));
    return row.id;
  };
  const compareId = await create(boundary, {
    id: "compare", title: "判断非负数", kind: "code_compare", prompt: "判断整数是否非负，选择正确的程序并给出反例。",
    structure: { input: { type: "integer", min: -3, max: 3 }, programs: {
      A: "def solve(x):\n    return x > 0", B: "def solve(x):\n    return x >= 0",
    } },
    answer: { program: "B", example: { input: 0, A: false, B: true } },
  });
  const orderId = await create(addition, {
    id: "order", title: "累计总数", kind: "code_order", prompt: "按顺序计算总数并输出 3。",
    structure: { blocks: [
      { id: "p", code: "print(total)" }, { id: "i", code: "total = 1" }, { id: "a", code: "total += 2" },
    ] },
    answer: { orders: [["i", "a", "p"]] },
  });
  const boolId = await create(addition, {
    id: "addition", title: "更新变量", kind: "boolean", prompt: "整数 n 执行 n += 1 后会比原来多 1。", answer: true,
  });

  await page.reload();
  const stage = page.getByRole("region", { name: "闯关练习" });
  await expect(stage).toBeVisible({ timeout: 30000 });
  await stage.getByRole("button", { name: "客观练习", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /客观题练习/ });
  await dialog.getByRole("button", { name: "按知识点设置题型" }).click();
  await dialog.getByLabel("边界判断代码辨析题至少").fill("1");
  await dialog.getByLabel("变量累加代码排序题至少").fill("1");
  await dialog.getByRole("radio", { name: /自定义/ }).click();
  await expect(dialog.getByLabel("代码排序题百分比")).toBeVisible();
  await expect(dialog.getByLabel("代码辨析题百分比")).toBeVisible();
  await dialog.screenshot({ path: test.info().outputPath("goal-setup.png"), animations: "disabled" });

  // An existing paper is saved independently of unpublished manual activities.
  // Seed a workspace without requesting any AI generation.
  const paperPath = scoped("/teacher/course-studio/activity-assembly/paper") +
    "?chapter_id=" + chapterId + "&category=objective_practice&mode=";
  const workspace = {
    title: "旧版练习", quotas: {}, fixedTarget: { total: 10, by_kind: {} }, splitCoding: false,
    assessmentOnly: false, difficulty: "all", assessmentTier: "standard", selectedKpIds: [boundary, addition],
    includeUntagged: false, fillDiff: "中", fillPreset: "custom",
    fillRatios: { single: 0, multiple: 100, true_false: 0, fill_blank: 0 }, reassembled: true,
  };
  const seed = async (mode: "fixed" | "goals", title: string) => {
    await json(await request.put(paperPath + mode, { headers, data: {
      revision: 0, paper: { question_ids: [], job_ids: [], state: { ...workspace, title } },
    } }));
  };
  await seed("fixed", "旧版练习");
  await dialog.getByRole("button", { name: "改用固定题单" }).click();
  await expect(dialog.getByLabel("活动名称")).toHaveValue("旧版练习");
  const name = "边界与累加练习";
  await dialog.getByLabel("活动名称").fill(name);
  await expect(dialog.getByRole("radiogroup", { name: "出题题型配方" })).toHaveCount(0);
  await expect(dialog.getByLabel("补题目标难度")).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "按题库分布" })).toBeChecked();
  await dialog.getByRole("radio", { name: "代码理解" }).check();
  await expect(dialog.getByRole("radio", { name: "代码理解" })).toBeChecked();
  await dialog.getByLabel("题单总题数").fill("4");
  for (const label of ["单选题", "多选题", "判断题", "填空题", "代码排序题", "代码辨析题"]) {
    await expect(dialog.getByLabel(label + "至少", { exact: true })).toBeVisible();
  }
  await dialog.getByLabel("判断题至少", { exact: true }).fill("1");
  await dialog.getByLabel("代码排序题至少", { exact: true }).fill("1");
  await dialog.getByLabel("代码辨析题至少", { exact: true }).fill("2");
  await dialog.getByRole("button", { name: "按配额自动抽卷" }).click();
  const openSlot = dialog.getByRole("button", { name: "为第 4 题手动选择代码辨析题" });
  await expect(openSlot).toBeVisible();
  await expect(dialog.getByRole("button", { name: "开始 AI 补 1 题" })).toBeEnabled();
  const order = () => dialog.getByRole("button", { name: /^移除 (判断非负数|累计总数|更新变量)$/ })
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")?.slice(3)));
  await dialog.getByRole("button", { name: "按题型排序" }).click();
  await expect.poll(order).toEqual(["更新变量", "累计总数", "判断非负数"]);
  await dialog.getByRole("button", { name: "按知识点排序" }).click();
  await expect.poll(order).toEqual(["判断非负数", "更新变量", "累计总数"]);
  await dialog.getByRole("button", { name: "下移第 2 题" }).click();
  await expect.poll(order).toEqual(["判断非负数", "累计总数", "更新变量"]);
  await expect(openSlot).toBeVisible();
  await dialog.screenshot({ path: test.info().outputPath("fixed-setup.png"), animations: "disabled" });

  await dialog.getByRole("button", { name: "保存草稿" }).click();
  await expect(dialog).toBeHidden();
  const resume = stage.getByRole("button", { name: "继续编辑" + name + "（固定题单）" });
  await expect(resume).toBeVisible();
  const saved = await json<{ paper: { question_ids: string[] } }>(await request.get(paperPath + "fixed", { headers }));
  expect(saved.paper.question_ids).toEqual([compareId, orderId, boolId]);
  // The most recently changed draft is now in the other mode.
  await seed("goals", "另一份练习");
  await page.reload();
  await expect(stage.getByRole("button", { name: "继续编辑另一份练习（按知识点）" })).toBeVisible();
  await resume.click();
  await expect(dialog.getByRole("tab", { name: /已选题单/ })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByLabel("活动名称")).toHaveValue(name);
  await expect(dialog.getByRole("radio", { name: "代码理解" })).toBeChecked();
  await expect(dialog.getByLabel("题单总题数")).toHaveValue("4");
  await expect(dialog.getByLabel("代码辨析题至少", { exact: true })).toHaveValue("2");
  await expect.poll(order).toEqual(["判断非负数", "累计总数", "更新变量"]);
  await expect(openSlot).toBeVisible();
  await expect(dialog.getByRole("button", { name: "开始 AI 补 1 题" })).toBeEnabled();
});
