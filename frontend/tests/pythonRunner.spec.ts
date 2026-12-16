import { afterEach, describe, expect, it, vi } from "vitest";
import { sameOutput } from "../src/features/practice/pythonRunner";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelectorAll("iframe").forEach(frame => frame.remove());
});

describe("public sample execution", () => {
  it("normalizes terminal newline without hiding incorrect internal whitespace", () => {
    expect(sameOutput("hello\r\n", "hello")).toBe(true);
    expect(sameOutput(" hello", "hello")).toBe(false);
    expect(sameOutput("a  b", "a b")).toBe(false);
  });

  it("cancels before creating an execution context", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.resetModules();
    const { runPython } = await import("../src/features/practice/pythonRunner");
    const controller = new AbortController();
    controller.abort();
    await expect(runPython("while True: pass", "", controller.signal)).rejects.toThrow("已停止");
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fetches the Pyodide runtime bundle once and reuses it across contexts", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(".js")) return new Response("/* stub */", { status: 200 });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    vi.resetModules();
    const { createPythonRunner } = await import("../src/features/practice/pythonRunner");
    const runner = createPythonRunner(2);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(5));
    runner.dispose();
    const nextRunner = createPythonRunner(2);
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    nextRunner.dispose();
  });

  it("evicts failed prewarmed contexts and retries bundle download cleanly", async () => {
    let shouldFail = true;
    const fetchSpy = vi.fn(async () => {
      if (shouldFail) return new Response("unavailable", { status: 503 });
      return new Response(new Uint8Array([1]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    vi.resetModules();
    const { createPythonRunner } = await import("../src/features/practice/pythonRunner");
    const runner = createPythonRunner(2);
    await vi.waitFor(() => expect(document.querySelectorAll("iframe")).toHaveLength(0));

    shouldFail = false;
    const callsBeforeRetry = fetchSpy.mock.calls.length;
    const controller = new AbortController();
    const pending = runner.run("print(1)", "", controller.signal);
    await vi.waitFor(() => expect(fetchSpy.mock.calls.length).toBe(callsBeforeRetry + 5));
    controller.abort();
    await expect(pending).rejects.toThrow("已停止");
    runner.dispose();
  });
});

const programs = { A: "def solve(x):\n    return x", B: "def solve(x):\n    return x + 1" };
const frames = () => Array.from(document.querySelectorAll("iframe"));
const sent = new WeakMap<HTMLIFrameElement, number>();
function reply(frame: HTMLIFrameElement, data: Record<string, unknown>) {
  const payload = { requestId: sent.get(frame), ...data };
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: payload }));
}
function watchFrame(frame: HTMLIFrameElement) {
  const messages = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(message => {
    if (message.requestId) sent.set(frame, message.requestId);
  });
  reply(frame, { ready: true });
  return messages;
}
async function setupQueue(cores = 8) {
  vi.resetModules();
  vi.spyOn(navigator, "hardwareConcurrency", "get").mockReturnValue(cores);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("mock runtime")));
  return import("../src/features/practice/pythonRunner");
}

describe("page-wide Python scheduling", () => {
  it("reserves both comparison workers together, cancels a pending pair and serves direct runs", async () => {
    const { createComparisonRunner, createPythonRunner, runPython } = await setupQueue();
    const plain = createPythonRunner(2);
    const compare = createComparisonRunner(programs, "integer");
    expect(frames()).toHaveLength(2);
    const [a, b] = frames();
    const sendA = watchFrame(a!);
    const sendB = watchFrame(b!);
    const controller = new AbortController();
    const other = new AbortController();
    const first = plain.run("print(1)", "", other.signal);
    const skipped = compare.run(5, controller.signal);
    const next = runPython("print(2)", "", other.signal);
    await vi.waitFor(() => expect(sendA).toHaveBeenCalledWith({ requestId: 1, code: "print(1)", input: "" }, "*"));
    expect(sendB).not.toHaveBeenCalled();
    controller.abort();
    await expect(skipped).rejects.toThrow("已停止");
    await vi.waitFor(() => expect(sendB).toHaveBeenCalledWith({ requestId: 1, code: "print(2)", input: "" }, "*"));
    expect(frames()).toHaveLength(2);
    reply(b!, { stdout: "2", stderr: "" });
    reply(a!, { stdout: "1", stderr: "" });
    expect((await first).stdout).toBe("1");
    expect((await next).stdout).toBe("2");
    expect(a!.isConnected || b!.isConnected).toBe(false);
    plain.dispose();
    compare.dispose();
    expect(frames()).toHaveLength(0);
  });

  it("retains only a fixed pair, snapshots input at enqueue, and cancels waiting work on disposal", async () => {
    const { createComparisonRunner, runPython } = await setupQueue();
    const mutable = { ...programs };
    const runner = createComparisonRunner(mutable, "integer_list");
    const initial = frames();
    const [sendA, sendB] = initial.map(watchFrame);
    const signal = new AbortController().signal;
    mutable.A = "changed";
    const input = [0, 1];
    const first = runner.run(input, signal);
    input.length = 0;
    await vi.waitFor(() => expect(sendA).toHaveBeenCalledWith(
      { requestId: 1, side: "A", pair: false, code: programs.A, input: "[0,1]" }, "*",
    ));
    expect(sendB).toHaveBeenCalledWith({ requestId: 1, side: "B", pair: false, code: programs.B, input: "[0,1]" }, "*");
    reply(initial[1]!, { stdout: "false", stderr: "" });
    reply(initial[0]!, { stdout: "0", stderr: "" });
    expect(await first).toEqual({ A: 0, B: false });
    expect(frames()).toEqual(initial);
    const aborted = new AbortController();
    const fresh = runPython("print(42)", "", aborted.signal);
    expect(frames().filter(frame => !initial.includes(frame))).toHaveLength(1);
    const waiting = runner.run([1], signal);
    runner.dispose();
    await expect(waiting).rejects.toThrow("已停止");
    aborted.abort();
    await expect(fresh).rejects.toThrow("已停止");
    expect(frames()).toHaveLength(0);
  });

  it("stops one failed pair without leaking a partial result or stale state into the next", async () => {
    const { createComparisonRunner } = await setupQueue();
    const runner = createComparisonRunner(programs, "integer");
    const signal = new AbortController().signal;
    const pair = frames();
    const outgoing = pair.map(watchFrame);
    const first = runner.run(1, signal);
    const retry = runner.run(3, signal);
    await vi.waitFor(() => expect(outgoing[1]).toHaveBeenCalledTimes(1));
    reply(pair[0]!, { stdout: "1", stderr: "" });
    reply(pair[1]!, { error: "ZeroDivisionError" });
    await expect(first).rejects.toThrow("程序 B：ZeroDivisionError");
    expect(pair.every(frame => !frame.isConnected)).toBe(true);
    const replacement = frames();
    const calls = replacement.map(watchFrame);
    await vi.waitFor(() => expect(calls[0]).toHaveBeenCalledTimes(1));
    reply(replacement[0]!, { stdout: "3", stderr: "" });
    reply(replacement[1]!, { stdout: "4", stderr: "" });
    expect(await retry).toEqual({ A: 3, B: 4 });
    runner.dispose();
    await expect(runner.run(1, signal)).rejects.toThrow("已停止");
    expect(frames()).toHaveLength(0);
  });

  it("cancels a running pair and its entire queue on a shared abort signal", async () => {
    const { createComparisonRunner } = await setupQueue();
    const runner = createComparisonRunner(programs, "integer");
    const controller = new AbortController();
    const batch = Promise.allSettled(Array.from({ length: 12 }, () => runner.run(1, controller.signal)));
    controller.abort();
    for (const result of await batch) {
      expect(result).toMatchObject({ status: "rejected", reason: { message: "已停止运行" } });
    }
    const pair = frames();
    const sends = pair.map(watchFrame);
    const next = runner.run(3, new AbortController().signal);
    await vi.waitFor(() => expect(sends[0]).toHaveBeenCalledTimes(1));
    reply(pair[0]!, { stdout: "3", stderr: "" });
    reply(pair[1]!, { stdout: "4", stderr: "" });
    expect(await next).toEqual({ A: 3, B: 4 });
    runner.dispose();
  });

  it("uses one slot on a small device and validates input without sending it as code", async () => {
    const { createComparisonRunner } = await setupQueue(2);
    const runner = createComparisonRunner(programs, "integer_pair");
    expect(frames()).toHaveLength(1);
    const [frame] = frames();
    const send = watchFrame(frame!);
    const signal = new AbortController().signal;
    for (const invalid of [null, "0", 3, [4], Array(2), [1, false], [1, 2.5], [10001, 1]]) {
      await expect(runner.run(invalid, signal)).rejects.toThrow("反例输入");
    }
    expect(send).not.toHaveBeenCalled();
    const first = runner.run([1, 2], signal);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({ requestId: 1, side: "A", pair: true, code: programs.A, input: "[1,2]" }, "*");
    reply(frame!, { stdout: "null", stderr: "" });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    reply(frame!, { stdout: "[1,2]", stderr: "" });
    expect(await first).toEqual({ A: null, B: [1, 2] });
    runner.dispose();
  });
});

describe("student town Python session", () => {
  let close: (() => void) | undefined;
  const signal = new AbortController().signal;
  const tick = () => vi.advanceTimersByTimeAsync(0);

  async function enter(cores = 8, reuseStructured = true) {
    const api = await setupQueue(cores);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    close = api.startPythonSession({ reuseStructured });
    expect(frames()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(frames()).toHaveLength(1);
    return { ...api, visibility };
  }
  afterEach(() => { close?.(); close = undefined; });

  it("warms the spare only after boot, removes idle failures with backoff and shrinks in the background", async () => {
    const { visibility } = await enter();
    const first = frames()[0]!;
    const sentFirst = watchFrame(first);
    await tick();
    const spare = frames()[1]!;
    watchFrame(spare);
    await tick();
    expect(sentFirst).not.toHaveBeenCalled();
    reply(first, { error: "worker failed" });
    expect(frames()).toEqual([spare]);
    await vi.advanceTimersByTimeAsync(999);
    expect(frames()).toEqual([spare]);
    await vi.advanceTimersByTimeAsync(1);
    expect(frames()).toHaveLength(2);
    watchFrame(frames()[1]!);
    await vi.advanceTimersByTimeAsync(120000);
    expect(frames()).toHaveLength(1);
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(frames()).toHaveLength(0);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(100);
    expect(frames()).toHaveLength(1);
  });

  it("runs both sides serially when only one slot is hot and lets an unused spare take the next ordinary sample", async () => {
    const { createComparisonRunner, runPython } = await enter();
    const first = frames()[0]!;
    const messages = watchFrame(first);
    await tick();
    const spare = frames()[1]!;
    const compare = createComparisonRunner(programs, "integer");
    const result = compare.run(6, signal);
    await tick();
    reply(first, { stdout: "6", stderr: "" });
    await tick();
    expect(messages).toHaveBeenCalledTimes(2);
    reply(first, { stdout: "7", stderr: "" });
    expect(await result).toEqual({ A: 6, B: 7 });
    const calls = watchFrame(spare);
    const plain = runPython("print(7)", "", signal);
    await tick();
    expect(calls).toHaveBeenCalledWith({ requestId: 1, code: "print(7)", input: "" }, "*");
    reply(spare, { stdout: "7", stderr: "" });
    expect((await plain).stdout).toBe("7");
    expect(first.isConnected).toBe(true);
    expect(spare.isConnected).toBe(false);
    expect(frames()).toHaveLength(2);
    compare.dispose();
  });

  it("waits for a reset acknowledgement, drops stale replies and never hands restricted state to Python", async () => {
    const { createComparisonRunner, createPythonRunner } = await enter(2);
    const frame = frames()[0]!;
    const messages = watchFrame(frame);
    const card = createComparisonRunner(programs, "integer");
    const first = card.run(2, signal);
    await tick();
    reply(frame, { stdout: "2", stderr: "" });
    await tick();
    reply(frame, { stdout: "3", stderr: "" });
    expect(await first).toEqual({ A: 2, B: 3 });
    card.dispose();
    const next = createComparisonRunner(programs, "integer");
    const ready = vi.fn();
    const waiting = next.ready().then(ready);
    await tick();
    expect(messages).toHaveBeenLastCalledWith({ reset: true, requestId: 3 }, "*");
    reply(frame, { requestId: 2, stdout: "8", stderr: "" });
    await tick();
    expect(ready).not.toHaveBeenCalled();
    reply(frame, { reset: true });
    await waiting;
    const second = next.run(5, signal);
    await tick();
    reply(frame, { requestId: 2, stdout: "-1", stderr: "" });
    reply(frame, { stdout: "5", stderr: "" });
    await tick();
    reply(frame, { stdout: "6", stderr: "" });
    expect(await second).toEqual({ A: 5, B: 6 });
    next.dispose();
    await tick();
    reply(frame, { reset: true });
    await tick();
    const plain = createPythonRunner(1);
    expect(frame.isConnected).toBe(false);
    expect(frames()).toHaveLength(1);
    plain.dispose();
  });

  it("retires failed resets and prevents an old account from running or receiving any queued work", async () => {
    const { createComparisonRunner, startPythonSession } = await enter(2);
    const frame = frames()[0]!;
    watchFrame(frame);
    const card = createComparisonRunner(programs, "integer");
    const result = card.run(1, signal);
    await tick();
    reply(frame, { stdout: "1", stderr: "" });
    await tick();
    reply(frame, { stdout: "2", stderr: "" });
    await result;
    card.dispose();
    await tick();
    reply(frame, { error: "reset failed" });
    await tick();
    expect(frame.isConnected).toBe(false);
    const other = createComparisonRunner(programs, "integer");
    const batch = Promise.allSettled([other.run(2, signal), other.run(3, signal), other.ready()]);
    expect(frames()).toHaveLength(1);
    const staleClose = close;
    close = startPythonSession();
    expect(frames()).toHaveLength(0);
    for (const item of await batch) expect(item).toMatchObject({ status: "rejected", reason: { message: "已停止运行" } });
    await expect(other.run(4, signal)).rejects.toThrow("已停止");
    await vi.advanceTimersByTimeAsync(100);
    staleClose?.();
    expect(frames()).toHaveLength(1);
  });

  it("removes a worker that fails after returning its half of a comparison", async () => {
    const { createComparisonRunner, createPythonRunner } = await enter();
    const card = createComparisonRunner(programs, "integer");
    const [a, b] = frames();
    watchFrame(a!);
    watchFrame(b!);
    await card.ready();
    const result = card.run(2, signal);
    await tick();
    reply(a!, { stdout: "2", stderr: "" });
    reply(a!, { requestId: undefined, error: "idle failure" });
    expect(a!.isConnected).toBe(false);
    reply(b!, { stdout: "3", stderr: "" });
    expect(await result).toEqual({ A: 2, B: 3 });
    await vi.advanceTimersByTimeAsync(1000);
    card.dispose();
    const plain = createPythonRunner(2);
    expect(b!.isConnected).toBe(false);
    expect(frames()).toHaveLength(2);
    plain.dispose();
  });

  it("recovers before dispatch when one side fails to start, without retrying any executed request", async () => {
    const { createComparisonRunner } = await enter(8, false);
    const card = createComparisonRunner(programs, "integer");
    const result = card.run(4, signal);
    const [a, b] = frames();
    reply(a!, { error: "startup failed" });
    const sentB = watchFrame(b!);
    await tick();
    reply(b!, { stdout: "4", stderr: "" });
    await tick();
    reply(b!, { stdout: "5", stderr: "" });
    expect(await result).toEqual({ A: 4, B: 5 });
    expect(sentB).toHaveBeenCalledTimes(2);
    card.dispose();
    expect(b!.isConnected).toBe(false);
    const retry = createComparisonRunner(programs, "integer");
    const failed = retry.run(3, signal);
    const [one, two] = frames();
    const sendOne = watchFrame(one!);
    const sendTwo = watchFrame(two!);
    await tick();
    reply(one!, { error: "lost after dispatch" });
    await expect(failed).rejects.toThrow("lost after dispatch");
    expect(sendOne.mock.calls.filter(([value]) => value.side)).toHaveLength(1);
    expect(sendTwo.mock.calls.filter(([value]) => value.side)).toHaveLength(1);
    expect(one!.isConnected || two!.isConnected).toBe(false);
    retry.dispose();
  });
});
