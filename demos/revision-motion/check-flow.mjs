// Run after build.mjs. Only local files and the included sample questions are used.
import assert from "node:assert/strict";
import { chromium } from "../../admin/node_modules/playwright/index.mjs";

const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1627, height: 1261 }, locale: "zh-CN", reducedMotion: "no-preference" });
  page.setDefaultTimeout(4500);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
  await page.route(/^https?:/, route => { errors.push("Unexpected network request"); return route.abort(); });
  const open = name => page.goto(new URL("../../.local/dev-notes/revision-motion/" + name + ".html", import.meta.url).href);
  const button = name => page.getByRole("button", { name, exact: true });
  const setMode = async i => {
    await button(["对照", "改后"][i]).click();
    assert.equal(await current(), ["rows", "spots"][i]);
  };
  const stage = i => page.locator(".rf-flow .rm-tabs button").nth(i).click();
  const current = () => page.locator(".rf-document").getAttribute("data-mode");
  const clock = () => page.locator(".rf-clock").evaluate(e => e.getAnimations()[0].currentTime);
  const finish = () => page.locator(".rf-clock").evaluate(e => e.getAnimations()[0].finish());
  const wait = (selector, timeout = 5000) => page.locator(selector).first().waitFor({ timeout });
  const nextFrame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  async function fits(w) {
    await page.setViewportSize({ width: w, height: 900 });
    await nextFrame();
    const overflow = await page.evaluate(() => Array.from(document.querySelectorAll(
      "html,.rm-toolbar,.rm-controls,.rf-document,.rf-row,.rf-code pre,.rf-result-head,.wf-scroll,.rf-actions,.rm-tabs"
    )).filter(el => el.clientWidth && el.scrollWidth - el.clientWidth > 2).map(el => el.className || el.tagName));
    assert.deepEqual(overflow, [], "Overflow at " + w + "px: " + overflow.join(", "));
  }

  await open("flow");
  await wait('[data-writing="shape"] .rf-outline');
  await button("暂停").click();
  await nextFrame();
  const position = await clock();
  await nextFrame();
  assert.equal(await clock(), position);
  assert.equal(await page.locator(".wf-question").evaluate(q => q.inert), true);
  await button("继续").click();
  // Play the full sequence in real time, including the handoff from one stage to the next.
  await wait(".rf-finished", 8000);
  await wait('[data-sweep="lines"]', 6000);
  await wait('.rf-document[data-mode="rows"]', 10000);
  assert.deepEqual(await page.locator(".rf-result-head .rm-states button").allTextContents(), ["对照", "改后"]);
  assert.equal(await page.locator(".rf-code [data-side=before]").count(), 1);
  assert.equal(await page.locator(".rf-spot").count(), 0);
  assert.equal(await page.locator(".rf-clock").count(), 0);
  assert.ok((await page.locator(".rf-answer-change").textContent()).includes("C"));
  assert.equal(await page.locator(".rf-key b").textContent(), "A");
  const code = page.locator(".rf-document .rf-code pre");
  assert.equal((await code.textContent()).split("chinese = ").length, 2, "Common lines should be shown once");
  await setMode(1);
  const revised = await code.textContent();
  assert.ok(revised.indexOf("english = ") < revised.indexOf("avg = "));
  await code.getByRole("button").click();
  await wait(".rf-note pre");
  const previous = await page.locator(".rf-note pre").textContent();
  assert.ok(previous.startsWith("avg = ") && previous.endsWith("english = float(input())"));
  await page.keyboard.press("Escape");
  await page.locator(".rf-note").waitFor({ state: "hidden" });
  await button("采用修改").click();
  assert.equal(await current(), "after");
  assert.equal(await code.textContent(), revised);
  assert.equal(await page.locator(".rf-spot").count(), 0);
  await button("撤销选择").click();
  assert.equal(await current(), "spots");
  await setMode(0);
  await button("保留原题").click();
  assert.equal(await current(), "before");
  assert.ok((await code.textContent()).includes(previous));
  await button("撤销选择").click();
  assert.equal(await current(), "rows");
  if (await button("收起课件").count()) {
    await button("收起课件").click();
    await button("课件对照").click();
  }

  for (const n of [0, 1, 2, 3]) {
    await page.locator(".wf-item").nth(n).click();
    await setMode(0);
    assert.equal(await page.locator(".rf-answer-change").getAttribute("data-changed"), String(n === 1 || n === 3));
    assert.equal(await page.locator(".rf-key b").textContent(), ["B", "A", "A", "85.00"][n]);
    if (n === 3) assert.ok((await code.textContent()).includes(".2f"));
    for (let i = 0; i < 2; i++) {
      await setMode(i);
      if (i === 1) {
        await page.locator(".rf-spot").first().click();
        await wait(".rf-note");
        await page.keyboard.press("Escape");
        await page.locator(".rf-note").waitFor({ state: "hidden" });
      }
      await button("答案与解析").click();
      assert.equal(await page.locator(".rf-key").count(), 0);
      await button("答案与解析").click();
    }
  }
  await open("review");
  await wait(".rf-document");
  for (const w of [1440, 1081, 980, 824, 560, 390, 320]) {
    for (let i = 0; i < 2; i++) { await setMode(i); await fits(w); }
  }
  await page.setViewportSize({ width: 1627, height: 1060 });
  await open("generate");
  await wait('[data-writing="shape"]');
  await button("停止本题").click();
  await button("重新生成").click();
  await wait('[data-writing="shape"] .rf-outline');
  await button("暂停").click();
  await nextFrame();
  assert.equal(await page.locator(".rf-outline [data-slot=skeleton]").first().evaluate(
    el => el.getAnimations()[0].playState), "paused");
  const timing = async selector => page.locator(selector).first().evaluate(el => {
    const t = el.getAnimations()[0].effect.getComputedTiming();
    return [t.delay, t.endTime];
  });
  const [, outlineEnd] = await timing(".rf-outline");
  const [revealAt] = await timing(".wf-question [data-slot=question-markdown]");
  const [answerAt] = await timing(".wf-solution");
  const [reasonAt, settled] = await timing(".wf-solution [data-slot=question-markdown]");
  const choiceTiming = await page.locator(".wf-choice").evaluateAll(items => items.map(el => {
    const timing = el.getAnimations().find(a => a.animationName === "rf-land").effect.getComputedTiming();
    return [timing.delay, timing.endTime, timing.easing];
  }));
  assert.equal(choiceTiming.length, 4);
  choiceTiming.forEach(t => assert.deepEqual(t, choiceTiming[0]));
  assert.ok(outlineEnd <= revealAt + 0.01 && choiceTiming[0][0] > revealAt);
  assert.ok(answerAt >= choiceTiming[0][1] && reasonAt > answerAt && settled <= 1900);
  await button("继续").click();
  await finish();
  await wait(".rf-finished");
  await button("AI 改题").click();
  await wait('[data-sweep="lines"]');
  await button("停止本题").click();
  await wait(".rf-finished");
  await button("AI 改题").click();
  await button("看改后对照").click();
  await wait(".rf-document");
  await button("重播改题").click();
  await wait('[data-sweep="lines"]');
  await stage(0);
  await button("逐行写入").click();
  await button("暂停").click();
  const [writeAt] = await timing(".wf-question rm-letter");
  const [keyAt] = await timing(".wf-solution rm-letter");
  const [explainAt, endAt] = await timing(".wf-solution [data-slot=question-markdown] rm-letter");
  assert.ok(writeAt < keyAt && keyAt < explainAt && endAt < 1780);
  for (const w of [1440, 881, 820, 420, 360, 320]) await fits(w);
  await stage(2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stage(0);
  assert.equal(await page.locator("rm-letter").count(), 0);
  await stage(1);
  assert.equal(await page.locator("rm-letter").count(), 0);
  await wait(".rf-document");
  assert.deepEqual(errors, []);
  console.log("Passed: real-time walkthrough, two generation modes, one-pass revision, two comparisons on four questions, code and answer accuracy, original text popovers, decisions and undo, resizing, offline and reduced motion.");
} finally {
  await browser.close();
}
