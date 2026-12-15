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
function reply(frame: HTMLIFrameElement, data: unknown) {
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data }));
}
function watchFrame(frame: HTMLIFrameElement) {
  const messages = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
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
    await vi.waitFor(() => expect(sendA).toHaveBeenCalledWith({ code: "print(1)", input: "" }, "*"));
    expect(sendB).not.toHaveBeenCalled();
    controller.abort();
    await expect(skipped).rejects.toThrow("已停止");
    await vi.waitFor(() => expect(sendB).toHaveBeenCalledWith({ code: "print(2)", input: "" }, "*"));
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
      { side: "A", pair: false, code: programs.A, input: "[0,1]" }, "*",
    ));
    expect(sendB).toHaveBeenCalledWith({ side: "B", pair: false, code: programs.B, input: "[0,1]" }, "*");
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
    expect(send).toHaveBeenCalledWith({ side: "A", pair: true, code: programs.A, input: "[1,2]" }, "*");
    reply(frame!, { stdout: "null", stderr: "" });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    reply(frame!, { stdout: "[1,2]", stderr: "" });
    expect(await first).toEqual({ A: null, B: [1, 2] });
    runner.dispose();
  });
});
