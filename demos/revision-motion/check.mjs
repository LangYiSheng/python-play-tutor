// Run after build.mjs. Exercises the standalone demo without a backend or a model.
import assert from "node:assert/strict";
import { chromium } from "../../admin/node_modules/playwright/index.mjs";

const url = new URL("../../.local/dev-notes/revision-motion/index.html", import.meta.url);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1627, height: 1261 }, locale: "zh-CN", reducedMotion: "no-preference",
  });
  page.setDefaultTimeout(4000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", entry => { if (entry.type() === "error") errors.push(entry.text()); });
  await page.route(/^https?:/, route => {
    errors.push("Unexpected network request");
    return route.abort();
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const variants = ["drift", "quill", "orbit", "gleam"];
  const choose = i => page.locator(".rm-tabs button").nth(i).click();
  const samples = () => page.locator("[data-rm]").evaluateAll(nodes =>
    nodes.map(node => node.getAnimations({ subtree: true })
      .filter(anim => anim.animationName?.startsWith("rm")).map(anim => anim.playState)));
  async function fits(width, height) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return [...document.querySelectorAll("html, .rm-card, .rm-toolbar, .rm-tabs, .rm-row, .rm-controls, .wf-question, .rm-label")]
        .filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.className || el.tagName);
    });
    assert.deepEqual(overflow, [], "Overflow at " + width);
  }
  await page.goto(url.href);
  await page.locator(".rmq-ink").waitFor();
  assert.deepEqual(await page.locator("[data-rm]").evaluateAll(els => els.map(e => e.dataset.rm)), variants);
  assert.ok((await samples()).every(row => row.some(s => s === "running")));
  await button("暂停").click();
  assert.ok((await samples()).flat().every(s => s === "paused"));
  await button("播放").click();
  await button("重试中").click();
  assert.equal(await page.getByText("第 2 次重试中", { exact: true }).count(), 4);
  for (const width of [1627, 1280, 1024, 882, 768, 640, 420, 390, 320]) await fits(width, 820);
  await fits(1627, 1261);
  await button("浮字，查看审题实景").click();
  await page.locator(".wf-question pre").first().waitFor();
  const code = await page.locator(".wf-question pre").first().textContent();
  assert.ok(code.includes("avg = (chinese + math + english) / 3"));
  await button("参考答案").click();
  // Hiding the correct answer fades out its highlight in the teacher UI.
  await page.locator(".wf-question").evaluate(q => Promise.all(q.getAnimations({ subtree: true })
    .filter(a => a instanceof CSSTransition).map(a => a.finished)));
  const codeBox = await page.locator(".wf-question pre").first().boundingBox();
  for (const [i, variant] of variants.entries()) {
    await choose(i + 1);
    assert.equal(await page.locator("[data-rm]").getAttribute("data-rm"), variant);
    await button("重播").click();
    assert.equal(await page.locator(".rm-mark > *").count(), 1);
    assert.equal(await page.locator(".rmq-ink").count(), variant === "quill" ? 1 : 0);
    assert.equal(await page.locator(".rmd-wave").count(), variant === "drift" ? 1 : 0);
    assert.equal(await page.locator(".rmg-light").count(), variant === "gleam" ? 1 : 0);
    assert.equal(await button("查看答案与解析").getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator(".wf-question pre").first().textContent(), code);
    const rect = await page.locator(".wf-question pre").first().boundingBox();
    assert.ok(["x","y","width","height"].every(k => Math.abs(rect[k] - codeBox[k]) < 1), "Code moved");
    assert.deepEqual(await page.locator("pre, .wf-choice").evaluateAll(rows =>
      rows.flatMap(row => row.getAnimations({subtree: true})).map(anim => ({
        name: anim.animationName ?? anim.transitionProperty, target: anim.effect.target.className
      }))), [], "Unexpected motion in code or answers for " + variant);
    await button("停止本题").click();
    assert.equal(await page.locator(".rm-status, .rmq-ink, .rmd-wave, .rmg-light").count(), 0);
    await button("AI 改题").click();
    assert.ok((await samples())[0].some(s => s === "running"));
  }
  if (await button("收起课件").count()) {
    assert.equal(await page.locator(".wf-slide-paper img").evaluateAll(imgs => imgs.filter(img => img.naturalWidth > 0).length), 2);
    await button("放大第 4 页").click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await button("收起课件").click();
    await button("课件对照").click();
  }
  await button("浮字加星点，查看推荐组合").click();
  assert.equal(await page.locator(".rmd-wave").count(), 0, "The retry count shouldn't bounce");
  assert.equal(await page.locator(".rmo-live").count(), 1);
  await button("改题中").click();
  await button("重播").click();
  const timing = await page.locator(".rm-status").evaluate(el => {
    const animations = el.getAnimations({ subtree: true });
    const letters = animations.filter(a => a.animationName === "rmd-arrive");
    const stars = animations.filter(a => a.animationName?.startsWith("rmo-"));
    return {
      settled: letters.length > 0 && letters.every(a => a.effect.getTiming().iterations === 1),
      staggered: stars.length > 0 && Math.max(...letters.map(a => a.effect.getComputedTiming().endTime))
        < Math.min(...stars.map(a => a.effect.getTiming().delay)),
      repeats: animations.some(a => a.animationName === "rmd-lift"),
    };
  });
  assert.deepEqual(timing, { settled: true, staggered: true, repeats: false });
  await button("重试中").click();
  assert.equal(await page.locator(".rm-label").textContent(), "第 2 次重试中");
  assert.equal(await page.locator(".rmd-wave").count(), 0);
  await choose(2);
  await button("下一题").click();
  await button("下一题").click();
  await button("上一题").click();
  await button("上一题").click();
  assert.equal(await page.locator(".wf-question pre").first().textContent(), code);
  for (const width of [1440, 1280, 1081, 1024, 820, 420, 390, 320]) {
    await fits(width, 880);
    const gap = await page.locator(".rmq-ink").evaluate(ink => {
      const r = ink.getBoundingClientRect(), q = ink.closest(".wf-question");
      return ink.hidden ? 0 : q.querySelector("pre").getBoundingClientRect().top - r.bottom;
    });
    assert.ok(gap > -1, "Stroke over code at " + width);
  }
  await choose(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByText("系统已开启减少动效").waitFor();
  assert.deepEqual((await samples()).flat(), []);
  assert.equal(await page.locator(".rm-label").count(), 4);
  assert.equal(await page.locator(".rm-mark > *").count(), 4);

  await page.setViewportSize({ width: 1627, height: 1261 });
  await button("浮字加掠光，查看整题动效").click();
  const question = page.locator(".wf-question");
  const content = '[data-slot="question-markdown"], .wf-choice, .wf-answer-key';
  const text = () => question.locator(content).allTextContents();
  const normal = await text();
  assert.ok(normal.some(section => section.includes(code)));
  assert.equal(await question.locator("rm-letter").count(), 0, "Reduced motion should use the native question");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(new URL("ad.html", url).href);
  await question.locator("rm-letter").first().waitFor();
  assert.equal(await question.getAttribute("data-sweep"), "lines");
  assert.deepEqual(await text(), normal);
  assert.equal(await page.locator("button rm-letter, .wf-meta rm-letter, aside rm-letter").count(), 0);
  for (const mode of ["lines", "diagonal"]) {
    if (mode === "diagonal") await button("整题斜扫").click();
    assert.equal(await question.getAttribute("data-sweep"), mode);
    await button("暂停").click();
    const report = await question.evaluate((root, selector) => {
      const parts = [...root.querySelectorAll(selector)];
      const covered = parts.map(el => el.textContent.replace(/\s/g, "") ===
        [...el.querySelectorAll("rm-letter")].map(g => g.textContent).join(""));
      const waves = root.getAnimations({ subtree: true }).filter(a => a.animationName === "rms-crest");
      const delays = waves.map(a => a.effect.getTiming().delay);
      function readAt(fraction) {
        for (const a of waves) {
          const { duration, delay } = a.effect.getTiming();
          a.currentTime = delay + duration * fraction;
        }
        return waves.map(a => {
          const style = getComputedStyle(a.effect.target);
          return [parseFloat(style.top), style.color];
        });
      }
      const home = readAt(0), lifted = readAt(.048), settled = readAt(.25);
      return {
        covered: covered.every(Boolean) && waves.length === root.querySelectorAll("rm-letter").length,
        paused: waves.length > 0 && waves.every(a => a.playState === "paused"),
        floats: lifted.every(([y, color], i) => y < -1 && color !== home[i][1]),
        settled: settled.every(([y, color], i) => y === 0 && color === home[i][1]),
        staggered: Math.max(...delays) > Math.min(...delays) + 1500,
        ordered: delays.every((t, i) => !i || t >= delays[i - 1]),
      };
    }, content);
    assert.deepEqual(report, {
      covered: true, paused: true, floats: true, settled: true, staggered: true, ordered: mode === "lines",
    });
    await button("播放").click();
    await button("重播").click();
    assert.deepEqual(await text(), normal);
  }
  await button("参考答案").click();
  assert.equal(await question.locator(".wf-solution rm-letter").count(), 0);
  await button("查看答案与解析").click();
  await question.locator(".wf-solution rm-letter").first().waitFor();
  await button("重试中").click();
  assert.equal(await page.locator(".rmd-wave").count(), 0);
  assert.deepEqual(await text(), normal);
  for (const width of [1440, 1081, 881, 768, 451, 390, 320]) {
    await fits(width, 900);
    assert.deepEqual(await text(), normal);
    assert.equal(await question.locator("rm-run rm-run").count(), 0);
  }
  await button("停止本题").click();
  assert.equal(await page.locator("rm-run, rm-letter").count(), 0);
  assert.deepEqual(await text(), normal);
  await button("AI 改题").click();
  await button("上一题").click();
  assert.equal(await question.locator(".wf-choice rm-letter").count(), 6);
  for (let i = 0; i < 3; i++) await button("下一题").click();
  assert.ok(await question.locator(".wf-answer-key rm-letter").count() > 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByText("系统已开启减少动效").waitFor();
  assert.equal(await page.locator("rm-run, rm-letter").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Passed: 4 variants, A+C, A+D diagonal and reading order, per-glyph lift and settle, pause/replay, answer toggle, stop/restart, responsive, reduced motion, offline");
} finally {
  await browser.close();
}
