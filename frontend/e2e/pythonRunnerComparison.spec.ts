import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  test.skip(!process.env.PYTHON_RUNNER_DEV_URL, "Requires Vite and the local Python runtime");
  test.setTimeout(180000);
  await page.goto(process.env.PYTHON_RUNNER_DEV_URL!);
});

test("runs v2 classes, body permutations and isolated stdio cases in one browser batch each", async ({ page }) => {
  const report = await page.evaluate(async () => {
    const path = "/src/features/practice/pythonRunner.ts";
    const { createStructuredRunner, runStructuredTests } = await import(/* @vite-ignore */ path);
    const signal = new AbortController().signal;
    const progress: string[] = [];
    const order = {
      version: 2, runner: "solve", input: { type: "integer_list" }, layout: "body", parameter: "nums",
      blocks: [
        { id: "a", code: "bonus = len(nums)" }, { id: "b", code: "total = sum(nums)" },
        { id: "c", code: "total = max(0, total)" }, { id: "d", code: "total += bonus" }, { id: "e", code: "return total" },
      ],
      tests: [
        { id: "first", input: [4, -1], expected: 5 }, { id: "neg", input: [-4, 1], expected: 2 },
        { id: "empty", input: [], expected: 0 },
      ],
    };
    const start = performance.now();
    const runner = createStructuredRunner(order);
    await runner.ready();
    const warm = performance.now();
    const initial = await runner.run(3, { order: [..."abcde"] }, signal, (index: number, total: number) => progress.push(index + "/" + total));
    const second = await runner.run(3, { order: [..."bacde"] }, signal);
    const wrong = await runner.run(3, { order: [..."abdce"] }, signal);
    const runtime = await runner.run(3, { order: [..."dabce"] }, signal);
    const end = performance.now();
    runner.dispose();
    const module = {
      ...order, layout: "module", blocks: [
        { id: "x", code: "class Stack:\n    def __init__(self):\n        self.values = []\n    def add(self, n):\n        self.values.append(n)" },
        { id: "y", code: "def unique(values):\n    return len(set(values))\ndef solve(nums):\n    s = Stack()\n    for n in nums:\n        s.add(n)\n    d = {'count': unique(s.values)}\n    return d['count']" },
      ],
    };
    const classes = await runStructuredTests(module, 4, { order: ["x", "y"] }, signal);
    const script = {
      version: 2, runner: "stdio", layout: "module", input: { type: "stdin" },
      blocks: [{ id: "read", code: "nums = list(map(int, input().split()))" }, { id: "print", code: "print(sum(nums) + 1)" }],
      tests: [{ id: "a", input: "1 2\r\n", expected: "4" }, { id: "b", input: "-1", expected: "0" }],
    };
    const stdio = await runStructuredTests(script, 5, { order: ["read", "print"] }, signal);
    const bad = { ...script, blocks: [{ id: "a", code: "    print(1)" }, { id: "b", code: "print(2)" }] };
    const compile = await runStructuredTests(bad, 5, { order: ["a", "b"] }, signal);
    const denied = await runStructuredTests({ ...script, blocks: [{ id: "a", code: "import math" }, { id: "b", code: "print(2)" }] }, 5, { order: ["a", "b"] }, signal);
    const unordered = await runStructuredTests({
      ...order, blocks: [{ id: "a", code: "items = set(nums)" }, { id: "b", code: "return list(items)" }],
    }, 6, { order: ["a", "b"] }, signal);
    return { initial, second, wrong, runtime, stdio, classes, compile, denied, unordered, progress,
      timings: { startMs: warm - start, fourBatchesMs: end - warm }, frames: document.querySelectorAll("iframe").length };
  });
  console.log("V2 order timings (ms)", JSON.stringify(report.timings));
  const values = (receipt: { results: { actual: unknown }[] }) => receipt.results.map(item => item.actual);
  expect(values(report.initial)).toEqual([5, 2, 0]);
  expect(values(report.second)).toEqual([5, 2, 0]);
  expect(values(report.wrong)).toEqual([5, 0, 0]);
  expect(report.progress).toEqual(["1/3", "2/3", "3/3"]);
  expect(report.runtime.results).toEqual(["first", "neg", "empty"].map(id => ({ id, status: "runtime_error", error_type: "UnboundLocalError" })));
  expect(values(report.classes)).toEqual([2, 2, 0]);
  expect(values(report.stdio)).toEqual(["4\n", "0\n"]);
  expect(report.compile).toEqual({ version: 2, revision: 5, order: ["a", "b"], compile_error: "IndentationError" });
  expect(report.denied.compile_error).toBe("ValueError");
  expect(report.unordered.results).toEqual(["first", "neg", "empty"].map(id => ({
    id, status: "runtime_error", error_type: "ValueError",
  })));
  expect(report.frames).toBe(0);
});

for (const cores of [2, 8]) test("runs all v2 A/B examples and one probe on " + cores + " cores", async ({ page }) => {
  const result = await page.evaluate(async cpu => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: cpu });
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
    const path = "/src/features/practice/pythonRunner.ts";
    const { createStructuredRunner } = await import(/* @vite-ignore */ path);
    const tests = [[], [4], [3, 7, 3], [0], [1, 1], [-1, 0, -1]].map((input, index) =>
      ({ id: "t" + index, input, expected: input[0] ?? null }));
    const runner = createStructuredRunner({
      version: 2, runner: "solve", input: { type: "integer_list" }, tests,
      programs: { A: "def solve(nums):\n    return nums.pop(0) if nums else None", B: "def solve(nums):\n    return nums.pop() if nums else None" },
    });
    const cases: number[] = [];
    const frames = document.querySelectorAll("iframe").length;
    const controller = new AbortController();
    const attempt = { program: "B", input: [8, -3] };
    const cancelled = await runner.run(3, attempt, controller.signal, (index: number) => {
      if (index === 3) controller.abort();
    }).catch(String);
    const signal = new AbortController().signal;
    const answer = await runner.run(3, attempt, signal, (index: number) => cases.push(index));
    const started = performance.now();
    for (let index = 0; index < 20; index++) {
      const next = await runner.run(3, { program: "B", input: [index, 1] }, signal);
      if (next.probe.A !== index || next.probe.B !== 1 || next.results.length !== 6) throw Error("leaked state");
    }
    runner.dispose();
    return { answer, cancelled, cases, frames, elapsedMs: performance.now() - started, released: !document.querySelector("iframe") };
  }, cores);
  console.log("V2 comparison timings (ms)", JSON.stringify({ cores, twentyBatches: result.elapsedMs }));
  expect(result.frames).toBe(cores === 2 ? 1 : 2);
  expect(result.cancelled).toContain("已停止");
  expect(result.cases).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(result.answer).toEqual({
    version: 2, revision: 3, program: "B", probe: { input: [8, -3], A: 8, B: -3 },
    results: [null, 4, 3, 0, 1, -1].map((value, index) => ({ id: "t" + index, A: value, B: value })),
  });
  expect(result.released).toBe(true);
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
