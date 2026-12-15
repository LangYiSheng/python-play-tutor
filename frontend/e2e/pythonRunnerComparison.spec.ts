import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  test.skip(!process.env.PYTHON_RUNNER_DEV_URL, "Requires Vite and the local Python runtime");
  test.setTimeout(180000);
  await page.goto(process.env.PYTHON_RUNNER_DEV_URL!);
});

test("keeps a fixed comparison hot across sequential and queued submissions without sharing inputs", async ({ page }) => {
  let downloads = 0;
  page.on("request", request => { if (request.url().includes("/python-runtime/")) downloads++; });
  const result = await page.evaluate(async () => {
    const path = "/src/features/practice/pythonRunner.ts";
    const { createComparisonRunner } = await import(/* @vite-ignore */ path);
    const start = performance.now();
    const frames = () => document.querySelectorAll("iframe").length;
    const runner = createComparisonRunner({
      A: "def solve(nums):\n    for x in nums:\n        if x % 2 == 0: nums.remove(x)\n    return nums",
      B: "def solve(nums):\n    return [x for x in nums if x % 2 != 0]",
    }, "integer_list");
    const controller = new AbortController();
    await runner.ready();
    const prepared = performance.now();
    const initial = Array.from(document.querySelectorAll("iframe"));
    let peak = frames();
    const durations: number[] = [];
    const check = async (index: number) => {
      const first = 2 * index + 1;
      const input = [first, first + 1, first + 3];
      const started = performance.now();
      const outputs = await runner.run(input, controller.signal);
      durations.push(performance.now() - started);
      if (JSON.stringify(outputs) !== JSON.stringify({ A: [first, first + 3], B: [first] })) throw Error("wrong pair " + index);
      if (input.length !== 3) throw Error("mutated caller's input");
      peak = Math.max(peak, frames());
    };
    for (let i = 0; i < 100; i++) await check(i);
    const afterSequential = performance.now();
    const burst = Array.from({ length: 20 }, (_, i) => check(i + 100));
    peak = Math.max(peak, frames());
    await Promise.all(burst);
    const afterBurst = performance.now();
    const retained = initial.every(frame => frame.isConnected);
    const equal = await runner.run([1, 3, 5], controller.signal);
    runner.dispose();
    return {
      peak, retained, equal, frames: frames(),
      timings: { startup: prepared - start, serial100: afterSequential - prepared, queued20: afterBurst - afterSequential,
        serialP95: durations.slice(0, 100).sort((a, b) => a - b)[94] },
    };
  });
  console.log("Comparison runner timings (ms)", JSON.stringify(result.timings));
  expect(result.peak).toBeGreaterThan(0);
  expect(result.peak).toBeLessThanOrEqual(2);
  expect(result.retained).toBe(true);
  expect(result.equal).toEqual({ A: [1, 3, 5], B: [1, 3, 5] });
  expect(result.frames).toBe(0);
  expect(downloads).toBe(5);
});

test("serializes a pair on a small device, rejects invalid programs and recovers after a timeout", async ({ page }) => {
  const result = await page.evaluate(async () => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 2 });
    const path = "/src/features/practice/pythonRunner.ts";
    const { createComparisonRunner } = await import(/* @vite-ignore */ path);
    const frames = () => document.querySelectorAll("iframe").length;
    const signal = new AbortController().signal;
    const runner = createComparisonRunner({
      A: "def solve(x):\n    while x == 0:\n        pass\n    return x",
      B: "def solve(x):\n    return x * 2",
    }, "integer");
    await runner.ready();
    const prewarmed = frames();
    const stuck = runner.run(0, signal).catch(String);
    const cancelled = new AbortController();
    const skip = runner.run(9, cancelled.signal).catch(String);
    const next = runner.run(7, signal);
    cancelled.abort();
    const [timeout, stopped, retry] = await Promise.all([stuck, skip, next]);
    runner.dispose();
    const trial = async (A: string, input: unknown, type: string, B = "def solve(x):\n    return x") => {
      const session = createComparisonRunner({ A, B }, type);
      try { return await session.run(input, signal).catch(String); }
      finally { session.dispose(); }
    };
    const denied = await trial("def solve(x):\n    import math\n    return x", 0, "integer");
    const invalid = await trial("def solve(x):\n    return 1 / 2", 1, "integer");
    const error = await trial("def solve(x):\n    return 1 // x", 0, "integer");
    const data = "引号 '\\n' 和 \\\"，中文 🐍";
    const string = await trial("def solve(x):\n    return x", data, "string");
    const pair = await trial("def solve(x):\n    return x == (2, 3)", [2, 3], "integer_pair", "def solve(x):\n    return x == [2, 3]");
    const isolated = await trial("def solve(x):\n    x.clear()\n    return x", [1, 2], "integer_list");
    return { prewarmed, timeout, stopped, retry, denied, invalid, error, data, string, pair, isolated, frames: frames() };
  });
  expect(result.prewarmed).toBe(1);
  expect(result.timeout).toMatch(/程序 A.*5秒/);
  expect(result.stopped).toContain("已停止");
  expect(result.retry).toEqual({ A: 7, B: 14 });
  expect(result.denied).toMatch(/程序 A.*ValueError/);
  expect(result.invalid).toMatch(/程序 A.*ValueError/);
  expect(result.error).toMatch(/程序 A.*ZeroDivisionError/);
  expect(result.string).toEqual({ A: result.data, B: result.data });
  expect(result.pair).toEqual({ A: true, B: false });
  expect(result.isolated).toEqual({ A: [], B: [1, 2] });
  expect(result.frames).toBe(0);
});
