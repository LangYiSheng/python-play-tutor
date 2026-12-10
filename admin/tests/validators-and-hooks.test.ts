import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type * as PythonRunnerModule from "../../shared/pythonRunner";
import type * as InteractivePracticeModule from "../../shared/interactivePractice";
import {
  generateOutputsFromReference,
  verifyPythonQuestion,
} from "../src/features/questions/validate-python";
import { validateInteractiveSource } from "../src/features/questions/validate-interactive";
import { useVisibilityPoll } from "../src/lib/use-visibility-poll";
import { useDebouncedQuery } from "../src/lib/use-debounced-query";
import {
  ApiError,
  TOKEN_KEY,
  errorMessage,
  request,
  responseError,
  setToken,
  token,
} from "../src/lib/api";
import {
  buildActivityReportExportPath,
  buildActivityReportFilename,
  exportActivityReport,
} from "../src/features/analytics/export-report";
import {
  isTownPopupBlockedError,
  openTownPreview,
  openTownPreviewInCurrentTab,
  TownPopupBlockedError,
} from "../src/lib/town-preview";
import { toast } from "../src/components/ui/toast";

type MockPythonRunFn = (
  code: string,
  stdin: string,
  signal?: AbortSignal,
) => Promise<{ stdout: string; stderr: string }>;

const pythonMocks = vi.hoisted(() => ({
  run: vi.fn<MockPythonRunFn>(),
  dispose: vi.fn<() => void>(),
  createCalls: [] as number[],
}));

vi.mock("../../shared/pythonRunner", async (importOriginal) => {
  const actual = await importOriginal<typeof PythonRunnerModule>();
  return {
    ...actual,
    createPythonRunner: (concurrency: number) => {
      pythonMocks.createCalls.push(concurrency);
      return {
        run: pythonMocks.run,
        dispose: pythonMocks.dispose,
      };
    },
  };
});

type MockInteractiveMountFn = (
  frame: HTMLIFrameElement,
  source: InteractivePracticeModule.InteractiveSource,
  options?: {
    onReady?: () => void;
    onError?: (message: string) => void;
  },
) => {
  check: () => Promise<InteractivePracticeModule.InteractiveResult>;
  getState: () => Promise<InteractivePracticeModule.JsonValue>;
  dispose: () => void;
};

const interactiveMocks = vi.hoisted(() => ({
  mount: vi.fn<MockInteractiveMountFn>(),
}));

vi.mock("../../shared/interactivePractice", async (importOriginal) => {
  const actual = await importOriginal<typeof InteractivePracticeModule>();
  return {
    ...actual,
    mountInteractivePractice: (
      frame: HTMLIFrameElement,
      source: InteractivePracticeModule.InteractiveSource,
      options?: {
        onReady?: () => void;
        onError?: (message: string) => void;
      },
    ) => interactiveMocks.mount(frame, source, options),
  };
});

function setDocumentVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    value: state,
    configurable: true,
  });
}

beforeEach(() => {
  pythonMocks.run.mockReset();
  pythonMocks.dispose.mockReset();
  pythonMocks.createCalls.length = 0;
  interactiveMocks.mount.mockReset();
  setDocumentVisibility("visible");
});

afterEach(() => {
  setDocumentVisibility("visible");
  toast.close();
});

describe("validate-python", () => {
  it("fails fast when reference solution or test cases are missing without spinning up a runner", async () => {
    const controller = new AbortController();

    const noRef = await verifyPythonQuestion({
      codingType: "design",
      starterCode: "",
      referenceSolution: "   ",
      samples: [{ input: "1", expected_output: "1" }],
      hidden: [],
      signal: controller.signal,
    });
    expect(noRef.ok).toBe(false);
    expect(noRef.errors[0]).toContain("参考答案代码");
    expect(pythonMocks.createCalls).toHaveLength(0);

    const noCases = await verifyPythonQuestion({
      codingType: "design",
      starterCode: "",
      referenceSolution: "print(1)",
      samples: [],
      hidden: [],
      signal: controller.signal,
    });
    expect(noCases.ok).toBe(false);
    expect(noCases.errors[0]).toContain("至少添加一个公开样例或私有用例");
    expect(pythonMocks.createCalls).toHaveLength(0);
  });

  it("validates fill_code skeleton, checks reference & starter, and disposes runner", async () => {
    const starter = [
      "x = int(input())",
      "# === 填空区 1 开始 ===",
      "ans = 0",
      "# === 填空区 1 结束 ===",
      "print(ans)",
    ].join("\n");
    const reference = [
      "x = int(input())",
      "# === 填空区 1 开始 ===",
      "ans = x * 2",
      "# === 填空区 1 结束 ===",
      "print(ans)",
    ].join("\n");

    pythonMocks.run.mockImplementation(async (code, stdin) => {
      if (code.includes("x * 2")) {
        return { stdout: `${Number(stdin) * 2}\n`, stderr: "" };
      }
      return { stdout: "0\n", stderr: "" };
    });

    const okReport = await verifyPythonQuestion({
      codingType: "fill_code",
      starterCode: starter,
      referenceSolution: reference,
      samples: [{ input: "3", expected_output: "6" }],
      hidden: [{ input: "5", expected_output: "10" }],
      signal: new AbortController().signal,
    });

    expect(okReport.ok).toBe(true);
    expect(okReport.errors).toEqual([]);
    expect(okReport.warnings).toEqual([]);
    expect(okReport.cases).toHaveLength(2);
    expect(okReport.cases.every((c) => c.status === "accepted")).toBe(true);
    expect(okReport.starterPassed).toBe(0);
    expect(okReport.starterTotal).toBe(2);
    expect(pythonMocks.createCalls).toEqual([2]);
    expect(pythonMocks.dispose).toHaveBeenCalledTimes(1);

    const mismatchedRef = "print(int(input()) * 2)";
    const badSkeleton = await verifyPythonQuestion({
      codingType: "fill_code",
      starterCode: starter,
      referenceSolution: mismatchedRef,
      samples: [{ input: "3", expected_output: "6" }],
      hidden: [],
      signal: new AbortController().signal,
    });
    expect(badSkeleton.ok).toBe(false);
    expect(badSkeleton.errors.length).toBeGreaterThan(0);
    expect(pythonMocks.dispose).toHaveBeenCalledTimes(2);
  });

  it("enforces debug constraints and warns when buggy starter passes all public samples", async () => {
    pythonMocks.run.mockImplementation(async (code, stdin) => {
      if (code === "print(int(input()) + 1)") {
        return { stdout: `${Number(stdin) + 1}`, stderr: "" };
      }
      return { stdout: stdin === "1" ? "2" : "999", stderr: "" };
    });

    const missingStarter = await verifyPythonQuestion({
      codingType: "debug",
      starterCode: "  ",
      referenceSolution: "print(int(input()) + 1)",
      samples: [{ input: "1", expected_output: "2" }],
      hidden: [],
      signal: new AbortController().signal,
    });
    expect(missingStarter.ok).toBe(false);
    expect(missingStarter.errors).toContain("程序改错题必须填写含错误的初始代码。");

    const identicalStarter = await verifyPythonQuestion({
      codingType: "debug",
      starterCode: "print(int(input()) + 1)",
      referenceSolution: "print(int(input()) + 1)",
      samples: [{ input: "1", expected_output: "2" }],
      hidden: [],
      signal: new AbortController().signal,
    });
    expect(identicalStarter.ok).toBe(false);
    expect(identicalStarter.errors).toContain("程序改错题的初始代码与参考答案完全相同。");
    expect(identicalStarter.errors).toContain(
      "初始代码未作修改即可通过全部测试用例，请检查是否误把完整答案放进了初始代码。",
    );

    const publicOnlyPass = await verifyPythonQuestion({
      codingType: "debug",
      starterCode: "buggy()",
      referenceSolution: "print(int(input()) + 1)",
      samples: [{ input: "1", expected_output: "2" }],
      hidden: [{ input: "2", expected_output: "3" }],
      signal: new AbortController().signal,
    });
    expect(publicOnlyPass.ok).toBe(true);
    expect(publicOnlyPass.warnings).toHaveLength(1);
    expect(publicOnlyPass.warnings[0]).toContain("通过了全部公开样例");
    expect(publicOnlyPass.starterPassed).toBe(1);
    expect(publicOnlyPass.starterTotal).toBe(2);
  });

  it("reports wrong_answer and runtime_error cases and disposes runner on abort", async () => {
    pythonMocks.run.mockImplementation(async (_code, stdin) => {
      if (stdin === "boom") return { stdout: "", stderr: "ZeroDivisionError: division by zero" };
      return { stdout: "wrong", stderr: "" };
    });

    const report = await verifyPythonQuestion({
      codingType: "design",
      starterCode: "",
      referenceSolution: "print(1)",
      samples: [{ input: "ok", expected_output: "right" }],
      hidden: [{ input: "boom", expected_output: "0" }],
      signal: new AbortController().signal,
    });
    expect(report.ok).toBe(false);
    expect(report.cases[0]).toMatchObject({ scope: "sample", index: 1, status: "wrong_answer" });
    expect(report.cases[1]).toMatchObject({ scope: "hidden", index: 1, status: "runtime_error" });
    expect(report.errors[0]).toContain("公开样例 1");
    expect(report.errors[1]).toContain("私有用例 1");
    expect(report.errors[1]).toContain("ZeroDivisionError");

    const aborted = new AbortController();
    aborted.abort(new DOMException("aborted", "AbortError"));
    await expect(
      verifyPythonQuestion({
        codingType: "design",
        starterCode: "",
        referenceSolution: "print(1)",
        samples: [{ input: "1", expected_output: "1" }],
        hidden: [],
        signal: aborted.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(pythonMocks.dispose).toHaveBeenCalledTimes(2);
  });

  it("generates normalized outputs from reference solution and surfaces runtime stderr", async () => {
    await expect(
      generateOutputsFromReference({
        referenceSolution: "",
        samples: [{ input: "1", expected_output: "" }],
        hidden: [],
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("参考答案代码");

    await expect(
      generateOutputsFromReference({
        referenceSolution: "print(1)",
        samples: [],
        hidden: [],
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("至少一个测试用例");

    pythonMocks.run.mockImplementation(async (_code, stdin) => ({
      stdout: `out:${stdin}\r\n`,
      stderr: "",
    }));
    const generated = await generateOutputsFromReference({
      referenceSolution: "print(input())",
      samples: [{ input: "a", expected_output: "" }],
      hidden: [{ input: "b", expected_output: "" }],
      signal: new AbortController().signal,
    });
    expect(generated.samples).toEqual([{ input: "a", expected_output: "out:a\n" }]);
    expect(generated.hidden).toEqual([{ input: "b", expected_output: "out:b\n" }]);
    expect(pythonMocks.dispose).toHaveBeenCalledTimes(1);

    pythonMocks.run.mockResolvedValueOnce({ stdout: "ok", stderr: "" });
    pythonMocks.run.mockResolvedValueOnce({ stdout: "", stderr: "ValueError: bad" });
    await expect(
      generateOutputsFromReference({
        referenceSolution: "print(input())",
        samples: [{ input: "a", expected_output: "" }],
        hidden: [{ input: "b", expected_output: "" }],
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("私有用例 1 执行出错：ValueError: bad");
    expect(pythonMocks.dispose).toHaveBeenCalledTimes(2);
  });
});

describe("validate-interactive", () => {
  const sampleSource = { html: "<div></div>", css: "", js: "practice.onCheck(() => {});" };

  it("rejects immediately on pre-aborted signal without mounting iframe", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(validateInteractiveSource(sampleSource, 1, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(interactiveMocks.mount).not.toHaveBeenCalled();
    expect(document.querySelector(".interactive-validation-frame")).toBeNull();
  });

  it("validates matching check result, removes iframe, and disposes session", async () => {
    const dispose = vi.fn();
    interactiveMocks.mount.mockImplementation((frame, _source, options) => {
      expect(frame.className).toBe("interactive-validation-frame");
      expect(frame.inert).toBe(true);
      queueMicrotask(() => options?.onReady?.());
      return {
        getState: vi.fn().mockResolvedValue({ lamps: [0, 2] }),
        check: vi.fn().mockResolvedValue({ correct: true, value: [0, 2], message: "ok" }),
        dispose,
      };
    });

    await validateInteractiveSource(sampleSource, [0, 2], new AbortController().signal);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".interactive-validation-frame")).toBeNull();
  });

  it("throws when script judgement conflicts with private target and cleans up", async () => {
    const dispose = vi.fn();
    interactiveMocks.mount.mockImplementation((_frame, _source, options) => {
      queueMicrotask(() => options?.onReady?.());
      return {
        getState: vi.fn().mockResolvedValue({}),
        check: vi.fn().mockResolvedValue({ correct: true, value: [0, 1], message: "" }),
        dispose,
      };
    });

    await expect(
      validateInteractiveSource(sampleSource, [0, 2], new AbortController().signal),
    ).rejects.toThrow("检查初始作答（onCheck）失败：脚本判定与私有正确提交值不一致。");
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".interactive-validation-frame")).toBeNull();
  });

  it("wraps load/state errors with stage names and aborts cleanly mid-flight", async () => {
    const disposeLoad = vi.fn();
    interactiveMocks.mount.mockImplementationOnce((_frame, _source, options) => {
      queueMicrotask(() => options?.onError?.("语法错误"));
      return {
        getState: vi.fn(),
        check: vi.fn(),
        dispose: disposeLoad,
      };
    });
    await expect(
      validateInteractiveSource(sampleSource, null, new AbortController().signal),
    ).rejects.toThrow("加载题目失败：语法错误");
    expect(disposeLoad).toHaveBeenCalledTimes(1);

    const disposeState = vi.fn();
    interactiveMocks.mount.mockImplementationOnce((_frame, _source, options) => {
      queueMicrotask(() => options?.onReady?.());
      return {
        getState: vi.fn().mockRejectedValue(new Error("未注册 onGetState")),
        check: vi.fn(),
        dispose: disposeState,
      };
    });
    await expect(
      validateInteractiveSource(sampleSource, null, new AbortController().signal),
    ).rejects.toThrow("读取助教初始状态（onGetState）失败：未注册 onGetState");
    expect(disposeState).toHaveBeenCalledTimes(1);

    const disposeAbort = vi.fn();
    interactiveMocks.mount.mockImplementationOnce(() => ({
      getState: vi.fn(),
      check: vi.fn(),
      dispose: disposeAbort,
    }));
    const controller = new AbortController();
    const pending = validateInteractiveSource(sampleSource, 1, controller.signal);
    controller.abort(new DOMException("aborted", "AbortError"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(disposeAbort).toHaveBeenCalled();
    expect(document.querySelector(".interactive-validation-frame")).toBeNull();
  });
});

describe("useVisibilityPoll", () => {
  it("runs immediately by default, backs off exponentially on failure, and stops when callback returns false", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const cb = vi.fn(async (_signal: AbortSignal) => {
      calls += 1;
      if (calls === 2 || calls === 3) throw new Error("transient");
      if (calls === 4) return false;
      return true;
    });

    renderHook(() =>
      useVisibilityPoll(cb, { enabled: true, intervalMs: 1000, maxBackoffMs: 5000 }),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(cb).toHaveBeenCalledTimes(1);

    // Next normal tick at 1000ms -> throws (attempt=1 -> backoff 2000ms)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(cb).toHaveBeenCalledTimes(2);

    // Still waiting at +1500ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(cb).toHaveBeenCalledTimes(2);

    // Fires at +2000ms total -> throws (attempt=2 -> backoff 4000ms)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(cb).toHaveBeenCalledTimes(3);

    // Fires at +4000ms -> returns false -> permanently stops
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(cb).toHaveBeenCalledTimes(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(cb).toHaveBeenCalledTimes(4);
  });

  it("pauses when hidden, resumes immediately when visible, aborts on scopeKey change & unmount", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const cb = vi.fn(async (signal: AbortSignal) => {
      signals.push(signal);
      return true;
    });

    const { rerender, unmount } = renderHook(
      ({ scopeKey, enabled }: { scopeKey: string; enabled: boolean }) =>
        useVisibilityPoll(cb, { enabled, intervalMs: 2000, immediate: false, scopeKey }),
      { initialProps: { scopeKey: "a", enabled: true } },
    );

    expect(cb).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(signals[0].aborted).toBe(false);

    // Hide document -> timer cleared, no polling while hidden
    setDocumentVisibility("hidden");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(cb).toHaveBeenCalledTimes(1);

    // Visible again -> immediate poll
    setDocumentVisibility("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(cb).toHaveBeenCalledTimes(2);

    // Changing scopeKey aborts previous controller
    rerender({ scopeKey: "b", enabled: true });
    expect(signals[0].aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(cb).toHaveBeenCalledTimes(3);

    unmount();
    expect(signals[2].aborted).toBe(true);
  });

  it("does not schedule when disabled or intervalMs <= 0", async () => {
    vi.useFakeTimers();
    const cb = vi.fn(async () => true);
    renderHook(() => useVisibilityPoll(cb, { enabled: false, intervalMs: 500 }));
    renderHook(() => useVisibilityPoll(cb, { enabled: true, intervalMs: 0 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("useDebouncedQuery", () => {
  it("debounces typing, clears empty string immediately, flushes on demand, and syncs on scopeKey change", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ value, scopeKey }: { value: string; scopeKey: string }) =>
        useDebouncedQuery(value, { delay: 250, scopeKey }),
      { initialProps: { value: "", scopeKey: "s1" } },
    );

    expect(result.current.committed).toBe("");

    rerender({ value: "py", scopeKey: "s1" });
    expect(result.current.committed).toBe("");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    rerender({ value: "python", scopeKey: "s1" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(result.current.committed).toBe("");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(result.current.committed).toBe("python");

    // Empty string clears synchronously without waiting 250ms
    rerender({ value: "", scopeKey: "s1" });
    expect(result.current.committed).toBe("");

    // Explicit flush commits immediately
    rerender({ value: "loop", scopeKey: "s1" });
    expect(result.current.committed).toBe("");
    act(() => {
      result.current.flush();
    });
    expect(result.current.committed).toBe("loop");

    // Explicit override flush
    act(() => {
      result.current.flush("override");
    });
    expect(result.current.committed).toBe("override");

    // Scope change synchronizes committed immediately
    rerender({ value: "fresh", scopeKey: "s2" });
    expect(result.current.committed).toBe("fresh");
  });

  it("defers debounce updates during IME composition and resumes after compositionEnd", async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useDebouncedQuery(value, { delay: 200 }),
      { initialProps: { value: "初始" } },
    );

    expect(result.current.committed).toBe("初始");

    act(() => {
      result.current.compositionProps.onCompositionStart();
    });
    rerender({ value: "bian" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.committed).toBe("初始");

    act(() => {
      result.current.compositionProps.onCompositionEnd({ currentTarget: { value: "变量" } });
    });
    rerender({ value: "变量" });
    expect(result.current.committed).toBe("初始");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(result.current.committed).toBe("变量");
  });
});

describe("api helpers", () => {
  it("parses string, array, object, and fallback payloads in responseError", () => {
    const strErr = responseError(400, { detail: "参数错误" }, null);
    expect(strErr).toBeInstanceOf(ApiError);
    expect(strErr.status).toBe(400);
    expect(strErr.message).toBe("参数错误");

    const arrErr = responseError(
      422,
      { detail: [{ msg: "标题不能为空" }, {}] },
      null,
    );
    expect(arrErr.message).toBe("标题不能为空；字段无效");

    const objErr = responseError(
      409,
      { detail: { message: "存在版本冲突", code: "conflict" } },
      null,
    );
    expect(objErr.message).toBe("存在版本冲突");
    expect(objErr.detail).toEqual({ message: "存在版本冲突", code: "conflict" });

    const fallbackErr = responseError(500, null, null, "自定义兜底");
    expect(fallbackErr.message).toBe("自定义兜底");
  });

  it("handles AbortSignal in request and formats non-Error values via errorMessage", async () => {
    const controller = new AbortController();
    let resolveFetch!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );

    const pending = request("/teacher/test", { signal: controller.signal });
    const customAbort = new DOMException("stop now", "AbortError");
    controller.abort(customAbort);
    resolveFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(pending).rejects.toBe(customAbort);

    expect(errorMessage(new Error("具体失败"))).toBe("具体失败");
    expect(errorMessage("raw string")).toBe("操作失败，请重试");
    expect(errorMessage(null)).toBe("操作失败，请重试");
  });
});

describe("export-report", () => {
  it("builds sanitized filenames and query paths across kinds, formats, views, and archived status", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 5, 12, 0, 0));

    expect(
      buildActivityReportFilename({
        classroomId: 3,
        classroomName: "Python 1班 / 2026:秋*",
        kind: "grades",
        fmt: "xlsx",
      }),
    ).toBe("成绩表-Python-1班-2026-秋-20261105.xlsx");

    expect(
      buildActivityReportFilename({
        classroomId: 3,
        classroomName: "   / : *   ",
        archived: true,
        kind: "grades",
        fmt: "csv",
      }),
    ).toBe("成绩单-classroom-已归档-20261105.csv");

    expect(
      buildActivityReportFilename({
        classroomId: 9,
        kind: "details",
        fmt: "xlsx",
      }),
    ).toBe("任务点明细表-class-9-20261105.xlsx");

    expect(
      buildActivityReportFilename({
        classroomId: 9,
        classroomName: "软件二班",
        kind: "details",
        fmt: "csv",
        view: "summary",
      }),
    ).toBe("任务点汇总-软件二班-20261105.csv");

    expect(
      buildActivityReportFilename({
        classroomId: 9,
        classroomName: "软件二班",
        kind: "details",
        fmt: "csv",
        view: "matrix",
      }),
    ).toBe("学生任务矩阵-软件二班-20261105.csv");

    expect(
      buildActivityReportExportPath({ classroomId: 9, kind: "details", fmt: "csv", view: "summary" }),
    ).toBe("/teacher/classrooms/9/activity-report/export?kind=details&fmt=csv&view=summary");

    expect(
      buildActivityReportExportPath({ classroomId: 9, kind: "details", fmt: "xlsx", view: "summary" }),
    ).toBe("/teacher/classrooms/9/activity-report/export?kind=details&fmt=xlsx");
  });

  it("downloads blob and reports toast outcome for success and failure", async () => {
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report-1");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const toastSpy = vi.spyOn(toast, "add");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("csv,data", { status: 200 })),
    );

    const ok = await exportActivityReport({
      classroomId: 4,
      classroomName: "计科一班",
      kind: "grades",
      fmt: "csv",
    });
    expect(ok).toBe(true);
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "success", title: "导出成功" }),
    );
    expect(revokeUrl).not.toHaveBeenCalled();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "无权导出该班级报表" }), { status: 403 }),
      ),
    );
    const failed = await exportActivityReport({
      classroomId: 4,
      kind: "grades",
      fmt: "xlsx",
    });
    expect(failed).toBe(false);
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        title: "导出失败",
        description: "无权导出该班级报表",
      }),
    );
  });
});

describe("town-preview", () => {
  function makeFakeTab() {
    return {
      opener: window as Window | null,
      closed: false,
      location: { href: "about:blank", replace: vi.fn() },
      document: { title: "", body: { textContent: "" } },
      sessionStorage: { removeItem: vi.fn(), setItem: vi.fn() },
      close: vi.fn(),
    };
  }

  it("throws TownPopupBlockedError when browser blocks the preview popup", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    await expect(openTownPreview(7)).rejects.toThrow(TownPopupBlockedError);
    try {
      await openTownPreview(7);
    } catch (err) {
      expect(isTownPopupBlockedError(err)).toBe(true);
      expect((err as Error).message).toContain("浏览器拦截了小镇标签页");
    }
  });

  it("opens preview in current tab by writing preview token and navigating to /world", async () => {
    setToken("teacher-jwt");
    const navigate = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ access_token: "preview-same-tab" }), { status: 200 }),
      ),
    );
    await openTownPreviewInCurrentTab(7, { chapterId: 5, navigate });
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe("preview-same-tab");
    expect(navigate).toHaveBeenCalledWith(`${window.location.origin}/world`);
  });

  it("opens preview tab with student session token and optional chapterId", async () => {
    setToken("teacher-jwt");
    const fakeTab = makeFakeTab();
    vi.spyOn(window, "open").mockReturnValue(fakeTab as unknown as Window);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "preview-jwt" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await openTownPreview(7, { chapterId: 3 });

    expect(fakeTab.opener).toBeNull();
    expect(fakeTab.sessionStorage.removeItem).toHaveBeenCalledWith(TOKEN_KEY);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/teacher/classrooms/7/town-session",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chapter_id: 3 }),
      }),
    );
    expect(fakeTab.sessionStorage.setItem).toHaveBeenCalledWith(TOKEN_KEY, "preview-jwt");
    expect(fakeTab.location.replace).toHaveBeenCalledWith(`${window.location.origin}/world`);
    expect(fakeTab.close).not.toHaveBeenCalled();
    expect(token()).toBe("teacher-jwt");
  });

  it("closes tab on teacher account switch, tab hijack, or API error, and exits cleanly if closed", async () => {
    // 1. Account switch mid-flight
    setToken("teacher-a");
    const tabSwitch = makeFakeTab();
    vi.spyOn(window, "open").mockReturnValue(tabSwitch as unknown as Window);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        setToken("teacher-b");
        return new Response(JSON.stringify({ access_token: "stale-jwt" }), { status: 200 });
      }),
    );
    await expect(openTownPreview(7)).rejects.toThrow("教师账号已切换");
    expect(tabSwitch.close).toHaveBeenCalledTimes(1);
    expect(tabSwitch.sessionStorage.setItem).not.toHaveBeenCalled();

    // 2. Tab already closed before response settles -> returns cleanly
    setToken("teacher-b");
    const tabClosed = makeFakeTab();
    vi.spyOn(window, "open").mockReturnValue(tabClosed as unknown as Window);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        tabClosed.closed = true;
        return new Response(JSON.stringify({ access_token: "jwt-2" }), { status: 200 });
      }),
    );
    await expect(openTownPreview(7)).resolves.toBeUndefined();
    expect(tabClosed.sessionStorage.setItem).not.toHaveBeenCalled();
    expect(tabClosed.location.replace).not.toHaveBeenCalled();

    // 3. Tab navigated away from about:blank -> closes & rejects
    const tabNavigated = makeFakeTab();
    vi.spyOn(window, "open").mockReturnValue(tabNavigated as unknown as Window);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        tabNavigated.location.href = "https://example.com/";
        return new Response(JSON.stringify({ access_token: "jwt-3" }), { status: 200 });
      }),
    );
    await expect(openTownPreview(7)).rejects.toThrow("小镇标签页已跳转");
    expect(tabNavigated.close).toHaveBeenCalledTimes(1);

    // 4. API failure -> closes tab & rethrows
    const tabErr = makeFakeTab();
    vi.spyOn(window, "open").mockReturnValue(tabErr as unknown as Window);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "班级不存在" }), { status: 404 }),
      ),
    );
    await expect(openTownPreview(99)).rejects.toThrow("班级不存在");
    expect(tabErr.close).toHaveBeenCalledTimes(1);
  });
});
