import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  test.skip(!process.env.PYTHON_RUNNER_DEV_URL, "Requires Vite and the local Python runtime");
  test.setTimeout(180000);
  await page.goto(process.env.PYTHON_RUNNER_DEV_URL!);
});

test("100 restricted card changes reuse at most two interpreters, with fresh globals, input and output", async ({ page }) => {
  let downloads = 0;
  page.on("request", req => { if (req.url().includes("/python-runtime/")) downloads++; });
  const report = await page.evaluate(async () => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
    const path = "/src/features/practice/pythonRunner.ts";
    const { startPythonSession, createComparisonRunner, runStructuredTests } = await import(/* @vite-ignore */ path);
    const signal = new AbortController().signal;
    const frames = () => Array.from(document.querySelectorAll("iframe"));
    const start = performance.now();
    const leave = startPythonSession();
    if (frames().length) throw Error("Town blocked by synchronous startup");
    while (frames().length < 2) await new Promise(resolve => setTimeout(resolve, 10));
    const warm = createComparisonRunner({ A: "", B: "" }, "integer");
    await warm.ready();
    warm.dispose();
    const prepared = performance.now();
    const pair = frames();
    const elapsed: number[] = [];
    const script = {
      version: 2, runner: "stdio", layout: "module", input: { type: "stdin" },
      tests: [{ id: "a", input: "3", expected: "3" }, { id: "b", input: "6", expected: "6" }],
    };
    for (let n = 0; n < 100; n++) {
      const begin = performance.now();
      if (!(n % 2)) {
        const compare = createComparisonRunner({
          A: "def solve(nums):\n    return nums.pop(0)",
          B: "def solve(nums):\n    return nums.pop() + " + n,
        }, "integer_list");
        const out = await compare.run([n, -1], signal);
        if (out.A !== n || out.B !== n - 1) throw Error("wrong comparison " + n);
        compare.dispose();
      } else {
        const result = await runStructuredTests({
          ...script,
          blocks: [{ id: "a", code: "previous = int(input())" }, { id: "b", code: "print(previous + " + n + ")" }],
        }, n, { order: ["a", "b"] }, signal);
        if (result.results[0].actual !== (3 + n) + "\n" || result.results[1].actual !== (6 + n) + "\n") {
          throw Error("wrong script " + n);
        }
      }
      elapsed.push(performance.now() - begin);
      if (!pair.every(frame => frame.isConnected) || frames().length !== 2) throw Error("unnecessary replacement");
    }
    const bad = await runStructuredTests({
      ...script,
      blocks: [{ id: "a", code: "x = int(input())" }, { id: "b", code: "print(previous)" }],
    }, 101, { order: ["a", "b"] }, signal);
    const first = elapsed[0];
    elapsed.sort((a, b) => a - b);
    leave();
    return { error: bad.results[0].error_type, remaining: frames().length,
      timings: { cold: prepared - start, first, p50: elapsed[49], p95: elapsed[94] } };
  });
  console.log("Town session, 100 cards (ms)", JSON.stringify(report.timings));
  expect(report.error).toBe("NameError");
  expect(report.remaining).toBe(0);
  expect(downloads).toBe(5);
});

test("a blank spare takes over after open code, timeout and cancellation without inheriting interpreter state", async ({ page }) => {
  const result = await page.evaluate(async () => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
    const path = "/src/features/practice/pythonRunner.ts";
    const { startPythonSession, createPythonRunner } = await import(/* @vite-ignore */ path);
    const leave = startPythonSession();
    const runner = createPythonRunner(2);
    const run = (code: string) => runner.run(code, "", new AbortController().signal);
    await runner.ready();
    const blanks = Array.from(document.querySelectorAll("iframe"));
    const one = await run("import decimal\ndecimal.getcontext().prec = 4\nnote=17\nprint(decimal.Decimal(1)/7)");
    const afterOne = blanks.filter(frame => frame.isConnected).length;
    const two = await run("import decimal\nprint('note' in globals(), decimal.Decimal(1)/7)");
    const afterTwo = blanks.filter(frame => frame.isConnected).length;
    await runner.ready();
    const timeout = await run("while True: pass").catch(String);
    const recovered = await run("print(42)");
    const abort = new AbortController();
    const stopped = runner.run("while True: pass", "", abort.signal).catch(String);
    abort.abort();
    const cancelled = await stopped;
    const queued = await Promise.all([1, 2, 3].map(n => run("print(" + n + ")")));
    runner.dispose();
    leave();
    return { one, two, afterOne, afterTwo, timeout, recovered, cancelled, queued, frames: document.querySelectorAll("iframe").length };
  });
  expect(result.one.stdout).toBe("0.1429\n");
  expect(result.two.stdout).toBe("False 0.1428571428571428571428571429\n");
  expect([result.afterOne, result.afterTwo]).toEqual([1, 0]);
  expect(result.timeout).toContain("5秒");
  expect(result.recovered.stdout).toBe("42\n");
  expect(result.cancelled).toContain("已停止");
  expect(result.queued.map((r: { stdout: string }) => r.stdout)).toEqual(["1\n", "2\n", "3\n"]);
  expect(result.frames).toBe(0);
});
