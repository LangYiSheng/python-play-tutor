import { afterEach, describe, expect, it, vi } from "vitest";
import {
  equalInteractiveValues,
  isInteractiveValue,
  type JsonValue,
} from "../../shared/interactiveValues";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  passwordLengthError,
} from "../../shared/password-policy";
import {
  questionKindLabels,
  questionType,
  questionTypes,
  restoreDraft,
  submissionAnswer,
  type QuestionKind,
} from "../../shared/questions";
import {
  mountInteractivePractice,
  type InteractiveSource,
} from "../../shared/interactivePractice";
import { mediaCache } from "../src/shared/mediaCache";
import { pdfCache } from "../src/shared/pdfCache";
import { startMediaMaintenance } from "../src/shared/mediaMaintenance";

describe("shared/interactiveValues invariants", () => {
  it("accepts valid JSON primitives, arrays, plain objects, and MAX_SAFE_INTEGER bounds", () => {
    expect(isInteractiveValue(null)).toBe(true);
    expect(isInteractiveValue(true)).toBe(true);
    expect(isInteractiveValue(false)).toBe(true);
    expect(isInteractiveValue("")).toBe(true);
    expect(isInteractiveValue(0)).toBe(true);
    expect(isInteractiveValue(-0)).toBe(true);
    expect(isInteractiveValue(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isInteractiveValue(-Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isInteractiveValue([1, "a", null, { nested: [true, false] }])).toBe(true);
  });

  it("rejects non-finite numbers, unsafe integers, and non-plain objects", () => {
    expect(isInteractiveValue(undefined)).toBe(false);
    expect(isInteractiveValue(Number.NaN)).toBe(false);
    expect(isInteractiveValue(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isInteractiveValue(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isInteractiveValue(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(isInteractiveValue(-Number.MAX_SAFE_INTEGER - 1)).toBe(false);
    expect(isInteractiveValue(new Date())).toBe(false);
    expect(isInteractiveValue(new Map())).toBe(false);
    expect(isInteractiveValue(new Set())).toBe(false);
    expect(isInteractiveValue(/abc/)).toBe(false);
    expect(isInteractiveValue(() => 1)).toBe(false);
    expect(isInteractiveValue(Symbol("x"))).toBe(false);
    expect(isInteractiveValue(BigInt(1))).toBe(false);
  });

  it("enforces the exact depth 16 nesting limit", () => {
    let atLimit: unknown = 1;
    for (let i = 0; i < 16; i += 1) atLimit = [atLimit];
    expect(isInteractiveValue(atLimit)).toBe(true);

    const overLimit = [atLimit];
    expect(isInteractiveValue(overLimit)).toBe(false);

    let objAtLimit: unknown = "leaf";
    for (let i = 0; i < 16; i += 1) objAtLimit = { v: objAtLimit };
    expect(isInteractiveValue(objAtLimit)).toBe(true);
    expect(isInteractiveValue({ v: objAtLimit })).toBe(false);
  });

  it("enforces the 16 KiB UTF-8 byte and structural size budget", () => {
    // 16382 ASCII chars + 2 quotes = 16384 bytes exact JSON length; remaining starts at 16384 -> --remaining = 16383, - length = 1 >= 0
    expect(isInteractiveValue("a".repeat(16382))).toBe(true);
    expect(isInteractiveValue("a".repeat(16383))).toBe(false);

    // Multi-byte UTF-8: each '中' is 3 bytes in UTF-8 (5460 * 3 + 2 = 16382 <= 16384; 5461 * 3 + 2 = 16385 > 16384)
    expect(isInteractiveValue("中".repeat(5460))).toBe(true);
    expect(isInteractiveValue("中".repeat(5461))).toBe(false);

    // Huge array beyond remaining budget is rejected immediately
    expect(isInteractiveValue(new Array(16385).fill(0))).toBe(false);
  });

  it("compares nested interactive values deeply without key-order sensitivity", () => {
    expect(equalInteractiveValues(null, null)).toBe(true);
    expect(equalInteractiveValues(null, {})).toBe(false);
    expect(equalInteractiveValues([], {})).toBe(false);
    expect(equalInteractiveValues([1, 2], [1, 2, 3])).toBe(false);
    expect(equalInteractiveValues([1, { a: 2, b: [true] }], [1, { b: [true], a: 2 }])).toBe(true);
    expect(equalInteractiveValues({ a: 1 }, { a: 1, b: null })).toBe(false);
    expect(equalInteractiveValues({ a: 1, b: 2 }, { a: 1, c: 2 })).toBe(false);
    const left: JsonValue = { matrix: [[1, 2], [3, 4]], flag: false };
    const right: JsonValue = { flag: false, matrix: [[1, 2], [3, 5]] };
    expect(equalInteractiveValues(left, right)).toBe(false);
  });
});

describe("shared/password-policy invariants", () => {
  it("enforces min 8 and max 200 code-point bounds", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(MAX_PASSWORD_LENGTH).toBe(200);
    expect(passwordLengthError("1234567")).toBe("密码至少需要 8 位");
    expect(passwordLengthError("12345678")).toBe("");
    expect(passwordLengthError("a".repeat(200))).toBe("");
    expect(passwordLengthError("a".repeat(201))).toBe("密码最多允许 200 位");
  });

  it("counts astral Unicode code points via Array.from rather than UTF-16 code units", () => {
    const sevenAstral = "😀".repeat(7);
    expect(sevenAstral.length).toBe(14);
    expect(passwordLengthError(sevenAstral)).toBe("密码至少需要 8 位");

    const eightAstral = "😀".repeat(8);
    expect(eightAstral.length).toBe(16);
    expect(passwordLengthError(eightAstral)).toBe("");

    const maxAstral = "😀".repeat(200);
    expect(maxAstral.length).toBe(400);
    expect(passwordLengthError(maxAstral)).toBe("");
    expect(passwordLengthError("😀".repeat(201))).toBe("密码最多允许 200 位");
  });
});

describe("shared/questions answer policy contracts", () => {
  it("exposes labels for every supported kind and rejects unknown kinds", () => {
    expect(Object.keys(questionKindLabels).sort()).toEqual(
      ["boolean", "fill", "interactive", "multiple_choice", "python", "single_choice"],
    );
    expect(() => questionType("essay" as QuestionKind)).toThrow("不支持的题型：essay");
    expect(() => restoreDraft({ kind: "essay" as QuestionKind }, "x")).toThrow("不支持的题型：essay");
    expect(() => submissionAnswer({ kind: "essay" as QuestionKind }, { answer: "x", code: "" })).toThrow("不支持的题型：essay");
  });

  it("restores, serializes, and validates single_choice and fill drafts", () => {
    const single = { kind: "single_choice" as const, options: ["A", "B"] };
    expect(restoreDraft(single, "A")).toEqual({ answer: "A", code: "" });
    expect(restoreDraft(single, 123)).toEqual({ answer: "", code: "" });
    expect(questionTypes.single_choice.complete({ answer: "  ", code: "" }, single)).toBe(false);
    expect(questionTypes.single_choice.complete({ answer: "A", code: "" }, single)).toBe(true);
    expect(submissionAnswer(single, { answer: "B", code: "" })).toEqual({ answer: "B" });
    expect(questionTypes.single_choice.choices(single)).toEqual([
      { label: "A", value: "A" },
      { label: "B", value: "B" },
    ]);

    const fill = { kind: "fill" as const };
    expect(questionTypes.fill.complete({ answer: "  \t ", code: "" }, fill)).toBe(false);
    expect(questionTypes.fill.complete({ answer: "42", code: "" }, fill)).toBe(true);
    expect(submissionAnswer(fill, { answer: "42", code: "" })).toEqual({ answer: "42" });
  });

  it("enforces deduplication and option membership for multiple_choice", () => {
    const mc = { kind: "multiple_choice" as const, options: ["A", "B", "C"] };
    expect(restoreDraft(mc, ["A", "B"])).toEqual({ answer: ["A", "B"], code: "" });
    expect(restoreDraft(mc, ["A", 1])).toEqual({ answer: [], code: "" });
    expect(restoreDraft(mc, "A")).toEqual({ answer: [], code: "" });
    expect(questionTypes.multiple_choice.complete({ answer: [], code: "" }, mc)).toBe(false);
    expect(questionTypes.multiple_choice.complete({ answer: ["A", "A"], code: "" }, mc)).toBe(false);
    expect(questionTypes.multiple_choice.complete({ answer: ["A", "D"], code: "" }, mc)).toBe(false);
    expect(questionTypes.multiple_choice.complete({ answer: ["A", "C"], code: "" }, mc)).toBe(true);
    expect(submissionAnswer(mc, { answer: ["A", "C"], code: "" })).toEqual({ answer: ["A", "C"] });
    expect(submissionAnswer(mc, { answer: "invalid", code: "" })).toEqual({ answer: [] });
  });

  it("preserves legacy string boolean drafts while serializing wire booleans", () => {
    const boolQ = { kind: "boolean" as const };
    expect(restoreDraft(boolQ, true)).toEqual({ answer: "true", code: "" });
    expect(restoreDraft(boolQ, false)).toEqual({ answer: "false", code: "" });
    expect(restoreDraft(boolQ, "true")).toEqual({ answer: "true", code: "" });
    expect(restoreDraft(boolQ, "false")).toEqual({ answer: "false", code: "" });
    expect(restoreDraft(boolQ, "yes")).toEqual({ answer: "", code: "" });

    expect(submissionAnswer(boolQ, { answer: "true", code: "" })).toEqual({ answer: true });
    expect(submissionAnswer(boolQ, { answer: "false", code: "" })).toEqual({ answer: false });
    expect(submissionAnswer(boolQ, { answer: true, code: "" })).toEqual({ answer: true });
    expect(submissionAnswer(boolQ, { answer: false, code: "" })).toEqual({ answer: false });
    expect(submissionAnswer(boolQ, { answer: "", code: "" })).toEqual({ answer: null });

    expect(questionType("boolean").complete({ answer: "true", code: "" }, boolQ)).toBe(true);
    expect(questionType("boolean").complete({ answer: false, code: "" }, boolQ)).toBe(true);
    expect(questionType("boolean").complete({ answer: "", code: "" }, boolQ)).toBe(false);
    expect(questionTypes.boolean.choices(boolQ)).toEqual([
      { label: "正确", value: "true" },
      { label: "错误", value: "false" },
    ]);
    expect(questionTypes.boolean.choices({ kind: "boolean", options: ["是", "否"] })).toEqual([
      { label: "是", value: "true" },
      { label: "否", value: "false" },
    ]);
  });

  it("handles interactive and python drafts according to grading boundaries", () => {
    const interactiveQ = { kind: "interactive" as const };
    expect(restoreDraft(interactiveQ, { interactiveDraft: { step: 2 } })).toEqual({
      answer: { interactiveDraft: { step: 2 } },
      code: "",
    });
    expect(restoreDraft(interactiveQ, { interactiveDraft: Number.NaN })).toEqual({
      answer: null,
      code: "",
    });
    expect(restoreDraft(interactiveQ, "plain")).toEqual({ answer: null, code: "" });
    expect(questionType("interactive").complete({ answer: null, code: "" }, interactiveQ)).toBe(false);
    expect(
      questionType("interactive").complete({ answer: { interactiveDraft: [1] }, code: "" }, interactiveQ),
    ).toBe(true);
    expect(submissionAnswer(interactiveQ, { answer: { interactiveDraft: [1] }, code: "" })).toEqual({
      answer: null,
    });

    const pythonQ = { kind: "python" as const };
    expect(restoreDraft(pythonQ, null, "print(1)")).toEqual({ answer: "", code: "print(1)" });
    expect(questionType("python").complete({ answer: "", code: "   \n" }, pythonQ)).toBe(false);
    expect(questionType("python").complete({ answer: "", code: "print(1)" }, pythonQ)).toBe(true);
    expect(submissionAnswer(pythonQ, { answer: "ignored", code: "print(1)" })).toEqual({
      code: "print(1)",
    });
  });
});

describe("shared/interactivePractice MessageChannel protocol", () => {
  const openPorts: MessagePort[] = [];

  afterEach(() => {
    for (const port of openPorts.splice(0)) port.close();
  });

  function setupFrame(
    source: InteractiveSource = { html: "<div>ok</div>", css: "div{}", js: "practice.onCheck(()=>{})" },
    options: Parameters<typeof mountInteractivePractice>[2] = {},
  ) {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    let transferredPort: MessagePort | undefined;
    let initMessage: unknown;
    const postSpy = vi
      .spyOn(frame.contentWindow!, "postMessage")
      .mockImplementation((...args: unknown[]) => {
        const [message, , transfer] = args as [unknown, string | WindowPostMessageOptions | undefined, Transferable[] | undefined];
        initMessage = message;
        const port = transfer?.[0] as MessagePort | undefined;
        if (port) {
          transferredPort = port;
          openPorts.push(port);
        }
      });

    const handle = mountInteractivePractice(frame, source, options);
    const match = frame.srcdoc.match(/const instance = '([0-9a-f]{32})';/);
    expect(match).not.toBeNull();
    const instance = match![1]!;

    const boot = (overrides: { origin?: string; source?: MessageEventSource | null; instance?: string } = {}) => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: overrides.origin ?? "null",
          source: "source" in overrides ? overrides.source : frame.contentWindow,
          data: {
            type: "interactive-practice-boot",
            instance: overrides.instance ?? instance,
          },
        }),
      );
    };

    return {
      frame,
      instance,
      handle,
      boot,
      postSpy,
      getPort: () => transferredPort,
      getInitMessage: () => initMessage,
    };
  }

  it("enforces sandbox attributes, validates boot origin/source/instance, clamps height, and exchanges drafts/state/check over MessageChannel", async () => {
    const onReady = vi.fn();
    const onDraft = vi.fn();
    const onError = vi.fn();
    const { frame, handle, boot, getPort, getInitMessage } = setupFrame(
      { html: "<p>hi</p>", css: "p{}", js: "/* js */" },
      { initialDraft: { count: 1 }, onReady, onDraft, onError },
    );

    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.referrerPolicy).toBe("no-referrer");
    expect(frame.hasAttribute("credentialless")).toBe(true);

    // Reject calls before ready
    await expect(handle.getState()).rejects.toThrow("题目尚未就绪");
    await expect(handle.check()).rejects.toThrow("题目尚未就绪");

    // Ignore boot messages with wrong origin, wrong source, or wrong instance
    boot({ origin: "https://evil.example" });
    boot({ source: window });
    boot({ instance: "deadbeef" });
    expect(getPort()).toBeUndefined();

    // Valid opaque-origin boot transfers real MessagePort
    boot();
    const guestPort = getPort();
    expect(guestPort).toBeDefined();
    expect(getInitMessage()).toMatchObject({
      source: { html: "<p>hi</p>", css: "p{}", js: "/* js */" },
      initialDraft: { count: 1 },
    });

    // Ready + height clamping [44, 2000] + ignoring non-finite height
    guestPort!.postMessage({ type: "ready" });
    guestPort!.postMessage({ type: "ready" }); // idempotent
    guestPort!.postMessage({ type: "height", height: 12 });
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
    expect(frame.style.height).toBe("44px");

    guestPort!.postMessage({ type: "height", height: 5000 });
    await vi.waitFor(() => expect(frame.style.height).toBe("2000px"));

    guestPort!.postMessage({ type: "height", height: Number.NaN });
    guestPort!.postMessage({ type: "draft", value: { count: 2 } });
    await vi.waitFor(() => expect(onDraft).toHaveBeenCalledWith({ count: 2 }));
    expect(frame.style.height).toBe("2000px");

    // Host <-> Guest getState() and check() request correlation & concurrency guard
    guestPort!.onmessage = ({ data }) => {
      if (data.type === "getState") {
        guestPort!.postMessage({ type: "state", request: data.request, value: { active: 2 } });
      } else if (data.type === "check") {
        guestPort!.postMessage({
          type: "result",
          request: data.request,
          correct: true,
          message: "完全正确",
          value: { count: 2 },
        });
      }
    };

    const statePromise = handle.getState();
    await expect(handle.getState()).rejects.toThrow("正在读取题目状态");
    await expect(statePromise).resolves.toEqual({ active: 2 });

    const checkPromise = handle.check();
    await expect(handle.check()).rejects.toThrow("正在判定，请稍候");
    await expect(checkPromise).resolves.toEqual({
      correct: true,
      message: "完全正确",
      value: { count: 2 },
    });

    expect(onError).not.toHaveBeenCalled();
    handle.dispose();
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    await expect(handle.check()).rejects.toThrow("题目尚未就绪");
  });

  it("handles getState errors/invalid payloads, check format faults, and dispose rejecting in-flight requests", async () => {
    const onError = vi.fn();
    const onReady = vi.fn();
    const { handle, boot, getPort } = setupFrame(undefined, { onReady, onError });
    boot();
    const guestPort = getPort()!;
    guestPort.postMessage({ type: "ready" });
    await vi.waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

    // getState returning explicit error string
    guestPort.onmessage = ({ data }) => {
      if (data.type === "getState") {
        guestPort.postMessage({ type: "state", request: data.request, error: "未注册状态" });
      }
    };
    await expect(handle.getState()).rejects.toThrow("未注册状态");

    // getState returning non-JSON value
    guestPort.onmessage = ({ data }) => {
      if (data.type === "getState") {
        guestPort.postMessage({ type: "state", request: data.request, value: Number.NaN });
      }
    };
    await expect(handle.getState()).rejects.toThrow("助教状态须为有效 JSON");

    // dispose rejects in-flight check() and getState() cleanly without firing onError
    guestPort.onmessage = null;
    const inflightCheck = handle.check();
    const inflightState = handle.getState();
    handle.dispose();
    await expect(inflightCheck).rejects.toThrow("已退出本题");
    await expect(inflightState).rejects.toThrow("已退出本题");
    expect(onError).not.toHaveBeenCalled();
  });

  it("enforces boot, getState, and check timeouts deterministically", async () => {
    vi.useFakeTimers();

    // 1) Boot timeout at 8000 ms
    const onBootErr = vi.fn();
    const first = setupFrame(undefined, { onError: onBootErr });
    await vi.advanceTimersByTimeAsync(8000);
    expect(onBootErr).toHaveBeenCalledWith("题目加载超时，请重新加载");
    expect(first.frame.hasAttribute("srcdoc")).toBe(false);

    // 2) getState 1500 ms timeout and check 5000 ms timeout after ready
    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const onTimeoutErr = vi.fn();
    const second = setupFrame(undefined, { onReady: resolveReady, onError: onTimeoutErr });
    second.boot();
    const guestPort = second.getPort()!;
    guestPort.postMessage({ type: "ready" });
    await readyPromise;

    const statePending = second.handle.getState();
    const stateRejection = expect(statePending).rejects.toThrow("读取题目状态超时");
    await vi.advanceTimersByTimeAsync(1500);
    await stateRejection;
    expect(onTimeoutErr).not.toHaveBeenCalled();

    const checkPending = second.handle.check();
    const checkRejection = expect(checkPending).rejects.toThrow("题目判定超时，请重新加载");
    await vi.advanceTimersByTimeAsync(5000);
    await checkRejection;
    expect(onTimeoutErr).toHaveBeenCalledWith("题目判定超时，请重新加载");
  });

  it("fails closed on invalid check result messages (>1000 chars) and truncates guest faults to 500 chars", async () => {
    let resolveReady1!: () => void;
    const ready1 = new Promise<void>((r) => { resolveReady1 = r; });
    const onError1 = vi.fn();
    const first = setupFrame(undefined, { onReady: resolveReady1, onError: onError1 });
    first.boot();
    const port1 = first.getPort()!;
    port1.postMessage({ type: "ready" });
    await ready1;

    port1.onmessage = ({ data }) => {
      if (data.type === "check") {
        port1.postMessage({
          type: "result",
          request: data.request,
          correct: true,
          message: "长".repeat(1001),
          value: 1,
        });
      }
    };
    await expect(first.handle.check()).rejects.toThrow("判定结果格式无效");
    expect(onError1).toHaveBeenCalledWith("判定结果格式无效，请检查提交值和反馈文字");

    let resolveReady2!: () => void;
    const ready2 = new Promise<void>((r) => { resolveReady2 = r; });
    const onError2 = vi.fn();
    const second = setupFrame(undefined, { onReady: resolveReady2, onError: onError2 });
    second.boot();
    const port2 = second.getPort()!;
    port2.postMessage({ type: "ready" });
    await ready2;

    port2.postMessage({ type: "fault", message: "E".repeat(600) });
    await vi.waitFor(() => expect(onError2).toHaveBeenCalledTimes(1));
    expect(onError2.mock.calls[0]![0]).toHaveLength(500);
  });
});

describe("frontend/src/shared/mediaMaintenance lifecycle", () => {
  it("runs periodic prune sweeps, clears unpinned entries after 30 minutes hidden, cancels when visible again, and cleans up on stop", () => {
    vi.useFakeTimers();
    const mediaPrune = vi.spyOn(mediaCache, "prune").mockImplementation(() => {});
    const pdfPrune = vi.spyOn(pdfCache, "prune").mockImplementation(() => {});
    const mediaClear = vi.spyOn(mediaCache, "clearUnpinned").mockImplementation(() => {});
    const pdfClear = vi.spyOn(pdfCache, "clearUnpinned").mockImplementation(() => {});

    let visibility: DocumentVisibilityState = "visible";
    const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });

    const stop = startMediaMaintenance();
    try {
      // Periodic 60s sweep prunes both caches
      vi.advanceTimersByTime(60_000);
      expect(mediaPrune).toHaveBeenCalledTimes(1);
      expect(pdfPrune).toHaveBeenCalledTimes(1);

      // Becoming hidden starts a 30-minute clearUnpinned timer; returning visible cancels it
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(15 * 60_000);
      expect(mediaClear).not.toHaveBeenCalled();
      expect(pdfClear).not.toHaveBeenCalled();

      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(20 * 60_000);
      expect(mediaClear).not.toHaveBeenCalled();
      expect(pdfClear).not.toHaveBeenCalled();

      // Staying hidden for full 30 minutes triggers clearUnpinned on both caches
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(30 * 60_000);
      expect(mediaClear).toHaveBeenCalledTimes(1);
      expect(pdfClear).toHaveBeenCalledTimes(1);

      // Stopping tears down interval, pending hidden timer, and visibilitychange listener
      mediaPrune.mockClear();
      pdfPrune.mockClear();
      mediaClear.mockClear();
      pdfClear.mockClear();
      document.dispatchEvent(new Event("visibilitychange"));
      stop();

      vi.advanceTimersByTime(60 * 60_000);
      expect(mediaPrune).not.toHaveBeenCalled();
      expect(pdfPrune).not.toHaveBeenCalled();
      expect(mediaClear).not.toHaveBeenCalled();
      expect(pdfClear).not.toHaveBeenCalled();

      // Subsequent visibilitychange after stop is ignored
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(30 * 60_000);
      expect(mediaClear).not.toHaveBeenCalled();
      expect(pdfClear).not.toHaveBeenCalled();
    } finally {
      stop();
      if (visibilityDescriptor) {
        Object.defineProperty(document, "visibilityState", visibilityDescriptor);
      } else {
        Reflect.deleteProperty(document, "visibilityState");
      }
    }
  });
});
