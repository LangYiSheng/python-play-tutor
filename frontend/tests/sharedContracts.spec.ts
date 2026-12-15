import { describe, expect, it, vi } from "vitest";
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
import { mediaCache } from "../src/shared/mediaCache";
import { pdfCache } from "../src/shared/pdfCache";
import { startMediaMaintenance } from "../src/shared/mediaMaintenance";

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
      ["boolean", "code_compare", "code_order", "fill", "multiple_choice", "python", "single_choice"],
    );
    expect(() => questionType("interactive" as QuestionKind)).toThrow("不支持的题型");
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

  it("handles python drafts according to grading boundaries", () => {
    const pythonQ = { kind: "python" as const };
    expect(restoreDraft(pythonQ, null, "print(1)")).toEqual({ answer: "", code: "print(1)" });
    expect(questionType("python").complete({ answer: "", code: "   \n" }, pythonQ)).toBe(false);
    expect(questionType("python").complete({ answer: "", code: "print(1)" }, pythonQ)).toBe(true);
    expect(submissionAnswer(pythonQ, { answer: "ignored", code: "print(1)" })).toEqual({
      code: "print(1)",
    });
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
