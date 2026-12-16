import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { chooseOption, json, setup } from "./helpers";

const legacySteps = ["total = 1", "total += 2", "print(total)"];

async function author(page: Page, kind: "代码排序题" | "代码辨析题") {
  const sorting = kind === "代码排序题";
  await page.getByRole("button", { name: "新建题目", exact: true }).click();
  const modal = page.getByRole("dialog", { name: /新建题目/ });
  await chooseOption(page, modal.getByLabel("题型", { exact: true }), kind);
  await modal.getByLabel("题干", { exact: true }).fill(sorting ? "返回 x 加 2 的结果。" : "删除列表中所有偶数，返回按原顺序排列的奇数列表。请找出反例。");
  await modal.getByLabel("题目名称").fill(sorting ? "累计总数" : "删除偶数");
  const checkbox = modal.getByRole("checkbox", { name: "关联回归章节" });
  if (await checkbox.getAttribute("aria-checked") !== "true") await checkbox.click();
  await expect(modal.getByLabel("教学用途")).toHaveCount(0);
  await expect(modal).toContainText("可用于客观题练习和无限训练场");
  await expect(modal.getByLabel("答案解析（可选）")).toHaveAttribute("placeholder", /学生提交后可查看/);
  if (sorting) {
    const reference = ["total = x", "bonus = 2", "return total + bonus"];
    for (const [i, code] of reference.entries()) {
      await modal.getByLabel("代码块 " + (i + 1), { exact: true }).fill(code);
    }
    await modal.getByRole("button", { name: "重新打乱题面" }).click();
    for (const [i, code] of [reference[1], reference[0], reference[2]].entries()) {
      const pos = (await modal.getByLabel("学生视角试答").locator("pre").allTextContents()).indexOf(code!);
      expect(pos).toBeGreaterThanOrEqual(i);
      for (let j = pos; j > i; j--) await modal.getByRole("button", { name: "上移试答块 " + (j + 1) }).click();
    }
  } else {
    await chooseOption(page, modal.getByLabel("输入类型"), "整数列表");
    await modal.getByLabel("最长长度").fill("8");
    await modal.getByLabel("程序 A", { exact: true }).fill(
      "def solve(nums):\n    for n in nums:\n        if n % 2 == 0:\n            nums.remove(n)\n    return nums");
    await modal.getByLabel("程序 B", { exact: true }).fill("def solve(nums):\n    return [n for n in nums if n % 2 != 0]");
    await modal.getByLabel("程序 B 正确").check();
    await modal.getByLabel("参考反例输入").fill("[1, 2, 4]");
    await expect(modal.getByLabel("公开用例", { exact: true })).toHaveCount(0);
    await modal.getByLabel("试答选择程序 B").check();
    await modal.getByLabel("试答反例输入").fill("[2, 4]");
  }
  const tests = sorting ? [["0", "2"], ["-2", "0"], ["3", "5"]] : [];
  for (const [i, row] of tests.entries()) {
    await modal.getByLabel("公开用例 " + (i + 1) + " 输入", { exact: true }).fill(row[0]!);
    await modal.getByLabel("公开用例 " + (i + 1) + " 预期", { exact: true }).fill(row[1]!);
  }
  const verified = page.waitForResponse(r => r.url().endsWith("/questions/verify-cases"));
  await modal.getByRole("button", { name: sorting ? "一键验证全部用例" : "验证参考反例" }).click();
  const result = await verified;
  expect(result.ok(), await result.text()).toBeTruthy();
  await expect(modal.getByText(sorting ? /验题通过/ : /反例有效/)).toBeVisible();
  await modal.getByRole("button", { name: "运行试答", exact: true }).click();
  await expect(modal.getByText(/试答通过/)).toBeVisible({ timeout: 60000 });
  await modal.screenshot({ path: test.info().outputPath(sorting ? "teacher-order.png" : "teacher-compare.png"), animations: "disabled" });
  const saved = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/questions"));
  await modal.getByRole("button", { name: "保存题目" }).click();
  const response = await saved;
  expect(response.ok(), await response.text()).toBeTruthy();
  await expect(modal).toBeHidden();
  const item = await response.json();
  expect(item.status).toBe("ready");
  expect(item.kind).toBe(sorting ? "code_order" : "code_compare");
  return item.id as string;
}

test("教师录入并试答两类代码题，发布固定练习，章节测验拒收", async ({ page, request }) => {
  test.setTimeout(150000);
  const { headers, courseId, chapterId, scoped } = await setup(page, request, "代码题");
  await page.goto("/teacher/assessments?course=" + courseId + "&tab=bank");
  const order = await author(page, "代码排序题");
  const compare = await author(page, "代码辨析题");
  for (const title of ["累计总数", "删除偶数"]) {
    const row = page.getByRole("row").filter({ hasText: title });
    await expect(row.getByText("仅限练习", { exact: true })).toBeVisible();
  }
  const data = { chapter_id: chapterId, title: "代码理解", question_ids: [order, compare] };
  await json(await request.post(scoped("/teacher/activities"), {
    headers, data: { ...data, id: "code-practice", kind: "practice", practice_kind: "objective" },
  }));
  const invalid = await request.post(scoped("/teacher/activities"), {
    headers, data: { ...data, id: "code-exam", kind: "assessment" },
  });
  expect(invalid.status()).toBe(422);
  await page.getByLabel("编辑删除偶数").click();
  await expect(page.getByLabel("程序 B 正确")).toBeChecked();
  await expect(page.getByLabel("参考反例输入")).toHaveValue(/\[1,\s*2,\s*4\]/);
  await expect(page.getByText(/反例有效/)).toBeVisible();
});

for (const multi of [false, true]) {
  test((multi ? "多用例" : "旧版") + "同一章节两个练习入口，支持拖动、键盘、草稿和零值反例", async ({ browser, page, request }) => {
    await studentJourney(browser, page, request, multi);
  });
}

async function studentJourney(browser: Browser, page: Page, request: APIRequestContext, multi: boolean) {
  test.setTimeout(220000);
  const student = process.env.E2E_TASK_STUDENT_ID;
  const password = process.env.E2E_TASK_PASSWORD;
  test.skip(!student || !password, "需要仅用于验收的学生账号");
  const { headers, chapterId, cid, joinCode, scoped } = await setup(page, request, "代码练习旅程");
  const create = async (data: Record<string, unknown>) => {
    const item = await json<{id: string}>(await request.post(scoped("/teacher/questions"), {
      headers, data: { ...data, chapter_ids: [chapterId], status: "ready" },
    }));
    return item.id;
  };
  const steps = multi ? ["result += 1", "result += 3", "result //= 2"] : legacySteps;
  const order = await create(multi ? {
    id: "order", title: "累计总数", prompt: "返回 x 加 2。", kind: "code_order",
    structure: { version: 2, runner: "solve", layout: "body", parameter: "x", setup: "result = x * 2", input: { type: "integer" },
      tests: [0, -5, 7].map((x, i) => ({ id: "t" + i, input: x, expected: x + 2 })),
      blocks: [{ id: "k", code: steps[2] }, { id: "z", code: steps[0] }, { id: "n", code: steps[1] }] },
    answer: { reference_order: ["n", "z", "k"] },
  } : {
    id: "order", title: "累计总数", prompt: "按顺序计算总数并输出 3。", kind: "code_order",
    structure: { blocks: [{ id: "k", code: steps[2] }, { id: "z", code: "# 初始化总数\n" + steps[0] }, { id: "n", code: steps[1] }] },
    answer: { orders: [["z", "n", "k"]] },
  });
  const compare = await create({
    id: "compare", title: "判断非负数", prompt: "判断 x 是否非负，并举出一个反例。", kind: "code_compare",
    structure: { ...(multi ? { version: 2, runner: "solve", setup: "score = x", parameter: "x" } : {}),
      input: { type: "integer", min: -3, max: 3 }, programs: multi ? {
        A: "result = score > 1", B: "result = score >= 0",
      } : {
      A: "def solve(x):\n    return x > 1", B: "def solve(x):\n    return x >= 0",
    } },
    answer: { program: "B", example: multi ? { input: 1 } : { input: 1, A: false, B: true } },
  });
  const activity = await json<{ id: string }>(await request.post(scoped("/teacher/activities"), {
    headers, data: { id: "code-practice", title: "代码理解练习", kind: "practice", practice_kind: "objective",
      chapter_id: chapterId, question_ids: [order, compare] },
  }));
  const coding = await create({
    id: "arithmetic", title: "求和", prompt: "输出 1 与 2 的和。", kind: "python", starter_code: "print(1 + 2)",
    samples: [{input: "", output: "3"}], hidden_cases: [{input: "", expected_output: "3"}],
  });
  await json(await request.post(scoped("/teacher/activities"), {
    headers, data: { id: "coding-practice", title: "输出练习", kind: "practice", practice_kind: "programming",
      chapter_id: chapterId, question_ids: [coding] },
  }));
  await json(await request.put("/api/teacher/classrooms/" + cid + "/releases/" + chapterId, {
    headers, data: { status: "published" },
  }));
  const identity = await json<{ access_token: string; user: { id: number } }>(
    await request.post("/api/auth/login", {data: { student_id: student, password }}),
  );
  const auth = { Authorization: "Bearer " + identity.access_token };
  await json(await request.post("/api/classrooms/join", {headers: auth, data: {join_code: joinCode}}));
  const detail = await json(await request.get("/api/activities/" + activity.id + "?classroom_id=" + cid, { headers: auth }));
  expect(JSON.stringify(detail)).not.toMatch(/"orders"|"reference_order"|"verification"|"checks"|"witnesses"|"example"/);

  const pupil = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  try {
    await pupil.addInitScript(({token, id, cid}) => {
      sessionStorage.setItem("pythontopia-reborn-session", token);
      sessionStorage.setItem("classroom:" + id, String(cid));
    }, {token: identity.access_token, id: identity.user.id, cid});
    await pupil.goto(new URL("/world", page.url()).href);
    const enterTown = () => pupil.getByRole("button", { name: "按任意键继续" }).click({ timeout: 60000 });
    const dialogue = pupil.getByRole("dialog", { name: "角色对白" });
    const objective = pupil.locator(".task-row").filter({ hasText: "代码理解练习" });
    const programming = pupil.locator(".task-row").filter({ hasText: "输出练习" });
    const back = pupil.getByRole("button", { name: /返回章节练习/ });
    const visit = async (action: "去练习" | "去编程") => {
      await pupil.locator(".hud-dock").getByRole("button", { name: /任务日志/ }).click();
      await pupil.locator(".quest-directory .chapter-title").filter({ hasText: "回归章节" }).first().click();
      await pupil.getByRole("button", { name: action, exact: true }).first().click();
      await dialogue.getByRole("button", { name: /查看章节练习/ }).click({ timeout: 45000 });
      const isObjective = action === "去练习";
      await expect(isObjective ? objective : programming).toBeVisible();
      await expect(isObjective ? programming : objective).toHaveCount(0);
      await expect(pupil.locator(".chapter-main-panel > .game-panel-header")).toHaveCount(0);
      await expect(pupil.locator(".arena-entry-banner")).toHaveCount(isObjective ? 1 : 0);
    };
    await enterTown();
    await visit("去练习");
    await objective.click();

    const card = pupil.locator(".practice-question-card");
    const blocks = card.locator(".order-answer li");
    const submit = card.getByRole("button", { name: /^(提交本题|提交)$/ });
    await expect(card).toContainText("客观题 · 代码排序题");
    await expect(submit).toBeEnabled({ enabled: multi });
    const gotIt = pupil.getByRole("button", { name: "知道了", exact: true });
    if (await gotIt.isVisible()) await gotIt.click();
    await expect(pupil.getByText(/每题提交后就会锁定/)).toBeHidden();
    await pupil.screenshot({ path: test.info().outputPath("order.png"), animations: "disabled" });
    const progress = pupil.locator(".practice-goal-summary .objective-progress");
    await expect(progress.locator(".tick")).toHaveText(["30%", "60%", "80%"]);
    await expect(progress.locator(".count")).toHaveText(["答对 0", "答错 0", "未答 2"]);
    if (multi) {
      await expect(card).toContainText("x = 0 → result = 2");
      await expect(card.locator(".order-fixed .position")).toHaveText("0");
      await expect(card.locator(".order-fixed code")).toHaveText("result = x * 2");
      await expect(card.locator(".casebook details")).toHaveCount(0);
      const fixed = await card.locator(".order-fixed code").boundingBox();
      const moving = await blocks.first().locator("code").boundingBox();
      expect(Math.abs(fixed!.x - moving!.x)).toBeLessThan(1);
      await expect(card).not.toContainText("def solve");
    }
    const first = await blocks.first().locator(".order-grab").boundingBox();
    const second = await blocks.nth(1).locator(".order-grab").boundingBox();
    if (!first || !second) throw new Error("没有可拖动的代码块");
    const preview = async () => {
      await pupil.mouse.move(second.x + 28, second.y + second.height / 2);
      await pupil.mouse.down();
      await pupil.mouse.move(first.x + 28, first.y + first.height / 2, { steps: 6 });
      await expect(card.locator(".order-gap")).toHaveText("放入第 1 位");
      await expect(blocks.first()).toContainText(steps[2]!);
      await expect(submit).toBeDisabled();
    };
    await preview();
    await pupil.screenshot({ path: test.info().outputPath("order-gap.png"), animations: "disabled" });
    await pupil.keyboard.press("Escape");
    await pupil.mouse.up();
    await expect(card.locator(".order-gap")).toHaveCount(0);
    await expect(blocks.first()).toContainText(steps[2]!);
    await expect(submit).toBeEnabled({ enabled: multi });
    await preview();
    await pupil.mouse.up();
    await expect(blocks.first()).toContainText(steps[0]!);
    await blocks.first().locator(".order-grab").press("End");
    await expect(blocks.last()).toContainText(steps[0]!);
    await blocks.last().locator(".order-grab").press("Home");
    await expect(blocks.first()).toContainText(steps[0]!);
    await card.getByRole("button", { name: "下移第 2 个代码块" }).press("Enter");
    await expect(blocks.last()).toContainText(steps[2]!);
    await card.getByRole("button", { name: "下一题", exact: true }).first().click();
    await expect(card).toContainText("客观题 · 代码辨析题");
    await card.getByRole("radio", { name: /程序 B/ }).check();
    if (multi) {
      await expect(card.locator(".program pre")).toHaveText(["score = x result = score > 1", "score = x result = score >= 0"]);
      await expect(card.locator(".compare-answer > pre")).toHaveCount(0);
    }
    const probe = card.getByRole("textbox", { name: "你的输入" });
    await probe.fill("1.5");
    await expect(card.getByText(/请按上面的格式和范围填写/)).toBeVisible();
    await expect(submit).toBeDisabled();
    await probe.fill("4");
    await expect(submit).toBeDisabled();
    await probe.fill("0");
    await expect(submit).toBeEnabled();
    await pupil.setViewportSize({ width: 390, height: 844 });
    await expect(probe).toHaveValue("0");
    await probe.scrollIntoViewIfNeeded();
    await expect(pupil.getByRole("navigation", { name: "答题翻页" })).toBeVisible();
    const buttons = pupil.locator(".workspace-topbar button:visible");
    await expect.poll(() => buttons.evaluateAll(nodes => {
      const rects = nodes.map(node => node.getBoundingClientRect());
      return rects.length >= 4 && rects.every((r, i) => r.left >= 0 && r.right <= innerWidth &&
        rects.slice(i + 1).every(s => r.bottom <= s.top || s.bottom <= r.top || r.right <= s.left || s.right <= r.left));
    })).toBe(true);
    await expect.poll(() => card.locator(".comparison-actions button").evaluateAll(
      nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().top))).size,
    )).toBe(1);
    await pupil.screenshot({ path: test.info().outputPath("compare-narrow.png") });
    expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
    const enlarged = await pupil.addStyleTag({ content: "html { font-size: 125% !important; }" });
    await expect(probe).toHaveValue("0");
    expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
    await enlarged.evaluate(node => node.parentNode?.removeChild(node));
    await pupil.setViewportSize({ width: 1366, height: 860 });
    await pupil.reload();
    await enterTown();
    await visit("去编程");
    await programming.click();
    await expect(pupil.getByRole("button", { name: "提交代码", exact: true })).toBeVisible();
    if (await gotIt.isVisible()) await gotIt.click();
    await back.click();
    await expect(programming).toBeVisible();
    await expect(objective).toHaveCount(0);
    await pupil.getByRole("button", { name: "关闭当前工作区" }).click();
    await dialogue.getByRole("button", { name: /结束交谈/ }).click();
    await visit("去练习");
    await objective.click();
    // Reopening a round starts at the first unanswered slot and retains drafts for every slot.
    await expect(blocks.last()).toContainText(steps[2]!);
    const verdict = pupil.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/submissions"));
    await submit.click();
    const responseBody = await (await verdict).json();
    expect(responseBody.status).toBe("accepted");
    if (multi) expect(responseBody.feedback).toMatchObject({ passed_count: 3, total_count: 3 });
    if (multi) {
      await expect(card.getByLabel("逐例运行结果")).toContainText("通过 3 / 3 个用例");
    } else {
      await expect(probe).toHaveValue("0");
      await card.getByRole("button", { name: "上一题", exact: true }).first().click();
    }
    await expect(card.locator(".submission-result")).toHaveAttribute("data-status", "accepted");
    await expect(card.locator(".order-controls")).toHaveCount(0);
    await expect(progress.locator(".tick.reached")).toHaveText(["30%"]);
    await expect(progress.locator(".count")).toHaveText(["答对 1", "答错 0", "未答 1"]);
    await card.getByRole("button", { name: "下一题", exact: true }).click();
    await expect(probe).toHaveValue("0");
    await pupil.screenshot({ path: test.info().outputPath("compare.png") });
    const comparisons: unknown[] = [];
    pupil.on("request", r => {
      if (r.method() === "POST" && /\/(submissions|submit)$/.test(r.url())) comparisons.push(r.postDataJSON().answer);
    });
    await expect(submit).toHaveText("提交");
    await submit.click();
    await expect(pupil.getByLabel("本轮结算")).toBeVisible({ timeout: 60000 });
    const receipt = multi ? {
      version: 2, revision: 1, program: "B", probe: { input: 0, A: false, B: true },
    } : { program: "B", input: 0, A: false, B: true };
    const submission = { schema_version: 1, revision: 1, kind: "code_compare", response: receipt };
    expect(comparisons).toEqual([submission]);
    const summary = pupil.getByLabel("本轮结算");
    await expect(summary.getByLabel("本题运行结果")).toHaveCount(0);
    await expect(summary.locator(".casebook, .solution-code, .round-mistakes")).toHaveCount(0);
    await summary.getByRole("button", { name: "返回题目", exact: true }).click();
    await expect(card).toContainText("客观题 · 代码辨析题");
    if (multi) await expect(pupil.getByLabel("逐例运行结果")).toContainText("两段结果不同");
    else await expect(pupil.getByLabel("运行对比结果").locator("pre")).toHaveText(["False", "True"]);
    await expect.poll(async () => {
      const result = await json<{ best_stars: number }>(await request.get(
        "/api/activities/" + activity.id + "?classroom_id=" + cid, { headers: auth },
      ));
      return result.best_stars;
    }).toBe(3);

    await back.click();
    await expect(objective).toBeVisible();
    await expect(programming).toHaveCount(0);
    const arena = pupil.getByRole("button", { name: "进入无限训练场" });
    await arena.click();
    await expect(pupil.getByText("自由练习 · 不计星", { exact: true })).toBeVisible();
    await expect(pupil.locator(".star-up-celebration")).toHaveCount(0);
    const kinds = pupil.getByRole("group", { name: "题型筛选" });
    await expect(kinds.getByRole("button", { name: "代码排序题" })).toBeVisible();
    const startGuide = pupil.locator('[data-tutorial-module="arena_start"]');
    const nextGuide = pupil.locator('[data-tutorial-module="arena_continue"]');
    if (await startGuide.isVisible()) await startGuide.getByRole("button", { name: "知道了" }).click();
    await kinds.getByRole("button", { name: "代码辨析题" }).click();
    await pupil.locator(".arena-start-btn").click();
    await expect(probe).toBeVisible();
    await expect(startGuide).toBeHidden();
    if (await nextGuide.isVisible()) await nextGuide.getByRole("button", { name: "知道了" }).click();
    await card.getByRole("radio", { name: /程序 B/ }).check();
    await probe.fill("0");
    await back.click();
    await arena.click();
    await expect(probe).toHaveValue("0");
    const response = pupil.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/submit"));
    await submit.click();
    expect(await (await response).json()).toMatchObject({ status: "accepted", grants_stars: false });
    await expect(card.locator(".submission-result")).toHaveAttribute("data-status", "accepted");
    expect(comparisons).toEqual([submission, submission]);
    if (multi) await expect(card.locator(".case-probe")).toContainText("两段程序返回不同结果");
    else await expect(card.getByLabel("运行对比结果").locator("pre")).toHaveText(["False", "True"]);
    await expect(card.getByRole("button", { name: "继续抽下一批" })).toHaveCount(1);
    await pupil.screenshot({ path: test.info().outputPath("arena.png"), animations: "disabled" });
  } finally {
    await pupil.close();
  }
}

test("批审旧辨析草稿时浏览器补验示例，只通过有差异的题", async ({ page, request }) => {
  test.setTimeout(150000);
  const { headers, courseId, chapterId, scoped } = await setup(page, request, "辨析审核");
  const path = scoped("/teacher/questions");
  const createDraft = async (id: string, title: string, input: number) => {
    const row = await json<{ id: string }>(await request.post(path, {
      headers, data: {
        id, title, kind: "code_compare", status: "draft", chapter_ids: [chapterId],
        prompt: "判断一个分数是否达到 90 分，返回布尔值。请选择符合题意的函数，并构造反例。",
        structure: { input: { type: "integer", min: 0, max: 100 }, programs: {
          A: "def solve(score):\n    return score > 90", B: "def solve(score):\n    return score >= 90",
        } },
        answer: { program: "B", example: { input } },
      },
    }));
    return row.id;
  };
  const valid = await createDraft("valid-case", "边界输入", 90);
  const same = await createDraft("equal-case", "普通输入", 78);
  await page.goto("/teacher/assessments?course=" + courseId + "&tab=bank");
  await page.getByRole("checkbox", { name: "选择边界输入" }).click();
  await page.getByRole("checkbox", { name: "选择普通输入" }).click();
  await page.getByRole("button", { name: /批量通过审核/ }).click();
  const error = page.getByRole("alert").filter({ hasText: "普通输入" });
  await expect(error).toContainText("两段程序都返回", { timeout: 90000 });
  await expect(error.getByRole("link", { name: "修改 普通输入" })).toHaveAttribute("href", /question=/);
  const read = async (id: string) => json<{ status: string; answer: { example: unknown } }>(
    await request.get(path + "/" + encodeURIComponent(id), { headers }),
  );
  expect(await read(valid)).toMatchObject({ status: "ready", answer: { example: { input: 90, A: false, B: true } } });
  const unchanged = await read(same);
  expect(unchanged.status).toBe("draft");
  expect(unchanged.answer.example).toEqual({ input: 78 });
});
