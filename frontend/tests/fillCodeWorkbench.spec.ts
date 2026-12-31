import { describe, expect, it, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import {
  assembleFillSource,
  extractFillSlots,
  extractSlotValuesFromCode,
  normalizeSlotPaste,
  stripFillMarkers,
  validateFillSubmission,
} from "../../shared/codingQuestions";
import FillCodeWorkbench from "../src/features/practice/FillCodeWorkbench.vue";
import ProgrammingQuestion from "../src/features/practice/ProgrammingQuestion.vue";

vi.mock("../src/features/practice/monaco", async () => {
  const { createFakeMonacoModule } = await import("./helpers/mockMonaco");
  return createFakeMonacoModule();
});

vi.mock("../src/features/practice/pythonRunner", () => ({
  runPython: vi.fn().mockResolvedValue({ stdout: "", stderr: "" }),
  createPythonRunner: () => ({ run: vi.fn(), dispose: vi.fn() }),
  sameOutput: (a: string, b: string) => a.trimEnd() === b,
}));

describe("shared/codingQuestions fill-slot pure helpers", () => {
  const singleSlotStarter = [
    "n = int(input())",
    "# === 填空区 1 开始 ===",
    "pass  # 请在此替换为你的代码（勿删上下两行填空区标记）",
    "# === 填空区 1 结束 ===",
    "print(n)",
    "",
  ].join("\n");

  const multiNestedStarter = [
    "def sum_positive(nums):",
    "    total = 0",
    "    # === 填空区 1 开始 ===",
    "    pass  # 请在此替换为你的代码（勿删上下两行填空区标记）",
    "    # === 填空区 1 结束 ===",
    "    for x in nums:",
    "        if x > 0:",
    "            # === 填空区 2 开始 ===",
    "            # === 填空区 2 结束 ===",
    "    return total",
    "",
  ].join("\n");

  it("extractFillSlots parses single and multi nested slots with inferred baseIndent and marker-free skeletons", () => {
    const single = extractFillSlots(singleSlotStarter);
    expect(single).toHaveLength(1);
    expect(single[0]).toMatchObject({
      id: "1",
      baseIndent: "",
      placeholderLines: ["pass  # 请在此替换为你的代码（勿删上下两行填空区标记）"],
      isDefaultPlaceholder: true,
      skeletonBeforeLines: ["n = int(input())"],
      skeletonBeforeLineNumbers: [1],
      skeletonAfterLastLines: ["print(n)"],
      skeletonAfterLastLineNumbers: [5],
    });

    const multi = extractFillSlots(multiNestedStarter);
    expect(multi).toHaveLength(2);
    expect(multi[0]).toMatchObject({
      id: "1",
      baseIndent: "    ",
      placeholderLines: ["pass  # 请在此替换为你的代码（勿删上下两行填空区标记）"],
      isDefaultPlaceholder: true,
      skeletonBeforeLines: ["def sum_positive(nums):", "    total = 0"],
      skeletonBeforeLineNumbers: [1, 2],
      skeletonAfterLastLines: [],
    });
    expect(multi[1]).toMatchObject({
      id: "2",
      baseIndent: "            ",
      placeholderLines: [],
      isDefaultPlaceholder: true,
      skeletonBeforeLines: ["    for x in nums:", "        if x > 0:"],
      skeletonBeforeLineNumbers: [6, 7],
      skeletonAfterLastLines: ["    return total"],
      skeletonAfterLastLineNumbers: [10],
    });
  });

  it("extractFillSlots prefers first non-empty slot line indent over column-0 marker and distinguishes non-default placeholders", () => {
    const starter = [
      "def calc(x):",
      "# === 填空区 1 开始 ===",
      "    y = 0",
      "# === 填空区 1 结束 ===",
      "# === 填空区 2 开始 ===",
      "    # 计算阶乘并存入 y",
      "    pass",
      "# === 填空区 2 结束 ===",
      "    return y",
    ].join("\n");

    const slots = extractFillSlots(starter);
    expect(slots).toHaveLength(2);
    expect(slots[0]?.baseIndent).toBe("    ");
    expect(slots[0]?.placeholderLines).toEqual(["y = 0"]);
    expect(slots[0]?.isDefaultPlaceholder).toBe(false);

    expect(slots[1]?.baseIndent).toBe("    ");
    expect(slots[1]?.isDefaultPlaceholder).toBe(false);
    expect(slots[1]?.skeletonBeforeLines).toEqual([]);
    expect(slots[1]?.skeletonAfterLastLines).toEqual(["    return y"]);
  });

  it("extractFillSlots returns empty array for invalid templates", () => {
    expect(extractFillSlots("print(input())")).toEqual([]);
    expect(extractFillSlots("# === 填空区 1 开始 ===\npass\n")).toEqual([]);
  });

  it("preserves exact equivalence with starterCode when untouched (preventing false answered state in assessments)", () => {
    const extractedSingle = extractSlotValuesFromCode(singleSlotStarter, singleSlotStarter);
    expect(extractedSingle.ok).toBe(true);
    const reassembledSingle = assembleFillSource(singleSlotStarter, extractedSingle.values);
    expect(reassembledSingle).toBe(singleSlotStarter);
    expect(reassembledSingle.trim()).toBe(singleSlotStarter.trim());
    expect(validateFillSubmission(singleSlotStarter, reassembledSingle)).toEqual([]);

    const extractedMulti = extractSlotValuesFromCode(multiNestedStarter, multiNestedStarter);
    expect(extractedMulti.ok).toBe(true);
    const reassembledMulti = assembleFillSource(multiNestedStarter, extractedMulti.values);
    expect(reassembledMulti).toBe(multiNestedStarter);
    expect(reassembledMulti.trim()).toBe(multiNestedStarter.trim());
    expect(validateFillSubmission(multiNestedStarter, reassembledMulti)).toEqual([]);
  });

  it("assembles multi-line nested code, blank lines, and empty slots without injecting pass, always passing validateFillSubmission", () => {
    const assembled = assembleFillSource(multiNestedStarter, [
      "count = 0\n\nif not nums:\n    return 0",
      "total += x\ncount += 1",
    ]);

    expect(assembled).toBe(
      [
        "def sum_positive(nums):",
        "    total = 0",
        "    # === 填空区 1 开始 ===",
        "    count = 0",
        "",
        "    if not nums:",
        "        return 0",
        "    # === 填空区 1 结束 ===",
        "    for x in nums:",
        "        if x > 0:",
        "            # === 填空区 2 开始 ===",
        "            total += x",
        "            count += 1",
        "            # === 填空区 2 结束 ===",
        "    return total",
        "",
      ].join("\n"),
    );
    expect(validateFillSubmission(multiNestedStarter, assembled)).toEqual([]);

    const roundTrip = extractSlotValuesFromCode(multiNestedStarter, assembled);
    expect(roundTrip).toMatchObject({
      ok: true,
      lossless: true,
      values: ["count = 0\n\nif not nums:\n    return 0", "total += x\ncount += 1"],
    });

    // Empty / whitespace-only slot must produce empty line(s) and NEVER inject `pass`.
    const emptied = assembleFillSource(singleSlotStarter, [""]);
    expect(emptied).not.toContain("pass");
    expect(emptied).toBe(
      [
        "n = int(input())",
        "# === 填空区 1 开始 ===",
        "",
        "# === 填空区 1 结束 ===",
        "print(n)",
        "",
      ].join("\n"),
    );
    expect(validateFillSubmission(singleSlotStarter, emptied)).toEqual([]);

    const whitespaceOnly = assembleFillSource(singleSlotStarter, ["   \n  "]);
    expect(whitespaceOnly).not.toContain("pass");
    expect(validateFillSubmission(singleSlotStarter, whitespaceOnly)).toEqual([]);
  });

  it("extractSlotValuesFromCode detects corrupted markers/skeleton while staying ok during mid-typing syntax", () => {
    expect(extractSlotValuesFromCode(singleSlotStarter, "print(int(input()) * 2)\n")).toEqual({
      ok: false,
      values: [],
    });

    const alteredSkeleton = singleSlotStarter.replace("print(n)", "print(n + 1)");
    expect(extractSlotValuesFromCode(singleSlotStarter, alteredSkeleton)).toEqual({
      ok: false,
      values: [],
    });

    const missingSecondSlot = [
      "def sum_positive(nums):",
      "    total = 0",
      "    # === 填空区 1 开始 ===",
      "    pass",
      "    # === 填空区 1 结束 ===",
      "    return total",
    ].join("\n");
    expect(extractSlotValuesFromCode(multiNestedStarter, missingSecondSlot)).toEqual({
      ok: false,
      values: [],
    });

    // Student midway through typing an unclosed string inside slot 1 should NOT trigger corrupted mode.
    const midTyping = assembleFillSource(singleSlotStarter, ['msg = "hello']);
    expect(extractSlotValuesFromCode(singleSlotStarter, midTyping)).toMatchObject({
      ok: true,
      lossless: true,
      values: ['msg = "hello'],
    });
  });

  it("normalizeSlotPaste auto-splits full matching templates into multi-slot mode", () => {
    const fullAnswer = [
      "def sum_positive(nums):",
      "    total = 0",
      "    # === 填空区 1 开始 ===",
      "    count = 0",
      "    # === 填空区 1 结束 ===",
      "    for x in nums:",
      "        if x > 0:",
      "            # === 填空区 2 开始 ===",
      "            total += x",
      "            count += 1",
      "            # === 填空区 2 结束 ===",
      "    return total",
    ].join("\n");

    const res = normalizeSlotPaste(fullAnswer, multiNestedStarter, 0);
    expect(res.mode).toBe("multi");
    expect(res.slots).toEqual(["count = 0", "total += x\ncount += 1"]);
    expect(res.notice).toContain("2");
  });

  it("normalizeSlotPaste strips stray markers and common leading indent when markers do not match full template", () => {
    const partialWithMarkers = [
      "    # === 填空区 1 开始 ===",
      "    if x > 0:",
      "        total += x",
      "    # === 填空区 1 结束 ===",
    ].join("\n");

    const res = normalizeSlotPaste(partialWithMarkers, multiNestedStarter, 0);
    expect(res).toEqual({
      mode: "single",
      text: "if x > 0:\n    total += x",
      notice: "已自动移除粘贴内容中的填空区标记行",
    });
  });

  it("normalizeSlotPaste smartly strips baseIndent without double-indenting while keeping relative indentation", () => {
    // Slot 0 has baseIndent = 4 spaces
    const indentedPaste = "    for i in range(3):\n        total += i";
    const dedented = normalizeSlotPaste(indentedPaste, multiNestedStarter, 0);
    expect(dedented.mode).toBe("single");
    expect(dedented.text).toBe("for i in range(3):\n    total += i");

    // Deeper 8-space block pasted into 4-space slot strips exactly 4 spaces (baseIndent)
    const deeperPaste = "        total += 1\n        count += 1";
    const deeperRes = normalizeSlotPaste(deeperPaste, multiNestedStarter, 0);
    expect(deeperRes.mode).toBe("single");
    expect(deeperRes.text).toBe("    total += 1\n    count += 1");

    // Tab paste into 4-space slot strips 1 tab (= 4 cols)
    const tabPaste = "\ttotal += 1\n\t\tcount += 1";
    const tabRes = normalizeSlotPaste(tabPaste, multiNestedStarter, 0);
    expect(tabRes.mode).toBe("single");
    expect(tabRes.text).toBe("total += 1\n\tcount += 1");

    // Mixed indent (first line unindented) must NOT strip
    const mixedPaste = "if x > 0:\n    total += x";
    const mixedRes = normalizeSlotPaste(mixedPaste, multiNestedStarter, 0);
    expect(mixedRes).toEqual({ mode: "single", text: mixedPaste });

    // Shallower indent (2 spaces < 4 spaces baseIndent) must NOT strip
    const shallowPaste = "  total += 1";
    expect(normalizeSlotPaste(shallowPaste, multiNestedStarter, 0)).toEqual({
      mode: "single",
      text: shallowPaste,
    });

    // Top-level slot (baseIndent = "") never strips
    const topLevelPaste = "    x = 1";
    expect(normalizeSlotPaste(topLevelPaste, singleSlotStarter, 0)).toEqual({
      mode: "single",
      text: topLevelPaste,
    });
  });

  it("stripFillMarkers removes only marker lines for clean preview", () => {
    const clean = stripFillMarkers(singleSlotStarter);
    expect(clean).not.toContain("# === 填空区 1 开始 ===");
    expect(clean).not.toContain("# === 填空区 1 结束 ===");
    expect(clean).toContain("n = int(input())");
    expect(clean).toContain("print(n)");
  });
});

describe("FillCodeWorkbench.vue & ProgrammingQuestion.vue integration", () => {
  const twoSlotStarter = [
    "def calc(n):",
    "    total = 0",
    "    # === 填空区 1 开始 ===",
    "    pass  # 请在此替换为你的代码（勿删上下两行填空区标记）",
    "    # === 填空区 1 结束 ===",
    "    # === 填空区 2 开始 ===",
    "    pass  # 请在此替换为你的代码（勿删上下两行填空区标记）",
    "    # === 填空区 2 结束 ===",
    "    return total",
    "",
  ].join("\n");

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hides marker comments, renders locked skeleton + indented slots, and never emits on untouched mount", async () => {
    const wrapper = mount(FillCodeWorkbench, {
      props: {
        starterCode: twoSlotStarter,
        modelValue: twoSlotStarter,
      },
    });
    await vi.dynamicImportSettled();
    await flushPromises();

    // Markers and redundant top bar must be completely invisible to the student.
    expect(wrapper.text()).not.toContain("# === 填空区");
    expect(wrapper.find(".fill-workbench-bar").exists()).toBe(false);
    expect(wrapper.text()).toContain("框架代码（锁定）");
    expect(wrapper.text()).toContain("填空 1");
    expect(wrapper.text()).toContain("填空 2");
    expect(wrapper.text()).toContain("自动缩进 4 格");
    expect(wrapper.text()).toContain("在此输入你的 Python 代码…");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();

    // Editing slot 1 assembles valid code while preserving untouched slot 2 placeholder
    const inputs = wrapper.findAll<HTMLTextAreaElement>("textarea.fake-monaco-input");
    expect(inputs).toHaveLength(2);
    await inputs[0]!.setValue("for i in range(n):\n    total += i");
    await flushPromises();

    const emitted = wrapper.emitted("update:modelValue")?.at(-1)?.[0] as string;
    expect(emitted).toBeTruthy();
    expect(emitted).toContain("    for i in range(n):\n        total += i");
    expect(validateFillSubmission(twoSlotStarter, emitted)).toEqual([]);

    // Controlled previewOpen toggles clean marker-free full-code view with copy button
    await wrapper.setProps({ previewOpen: true });
    await flushPromises();
    expect(wrapper.text()).toContain("完整 Python 程序");
    expect(wrapper.find(".fill-full-preview").text()).not.toContain("# === 填空区");
    expect(wrapper.get(".fill-preview-copy").text()).toBe("复制完整代码");

    await wrapper.setProps({ previewOpen: false });
    await flushPromises();
    expect(wrapper.find(".fill-full-preview").exists()).toBe(false);

    wrapper.unmount();
  });

  it("intercepts pasted full templates and splits them across all slots with a notice", async () => {
    const wrapper = mount(FillCodeWorkbench, {
      props: {
        starterCode: twoSlotStarter,
        modelValue: twoSlotStarter,
      },
    });
    await vi.dynamicImportSettled();
    await flushPromises();

    const pastedFull = [
      "def calc(n):",
      "    total = 0",
      "    # === 填空区 1 开始 ===",
      "    step = 2",
      "    # === 填空区 1 结束 ===",
      "    # === 填空区 2 开始 ===",
      "    total = n * step",
      "    # === 填空区 2 结束 ===",
      "    return total",
    ].join("\n");

    const slotWrap = wrapper.find(".fill-slot-editor-wrap");
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: () => pastedFull },
    });
    slotWrap.element.dispatchEvent(pasteEvent);
    await flushPromises();

    expect(wrapper.text()).toContain("已自动将粘贴代码拆分填入 2 个填空区");
    const emitted = wrapper.emitted("update:modelValue")?.at(-1)?.[0] as string;
    expect(emitted).toContain("    step = 2");
    expect(emitted).toContain("    total = n * step");
    expect(validateFillSubmission(twoSlotStarter, emitted)).toEqual([]);

    wrapper.unmount();
  });

  it("renders gentle recovery bar for corrupted historical drafts and allows restoring starter code", async () => {
    const wrapper = mount(FillCodeWorkbench, {
      props: {
        starterCode: twoSlotStarter,
        modelValue: "print('broken draft without markers')\n",
      },
      global: { stubs: { CodeEditor: true } },
    });
    await flushPromises();

    expect(wrapper.find(".fill-corrupted-card").text()).toContain(
      "检测到旧草稿中的填空区标记已损坏",
    );
    const compatBtn = wrapper
      .find(".fill-corrupted-card")
      .findAll("button")
      .find((b) => b.text().includes("兼容模式"))!;
    await compatBtn.trigger("click");
    await flushPromises();
    expect(wrapper.find(".fill-compat-editor").exists()).toBe(true);

    const restoreBtn = wrapper
      .findAll("button")
      .find((b) => b.text().includes("恢复初始代码"))!;
    await restoreBtn.trigger("click");
    expect(wrapper.emitted("update:modelValue")?.at(-1)).toEqual([twoSlotStarter]);

    wrapper.unmount();
  });

  it("strips stray marker lines on single-slot paste and displays notice", async () => {
    const wrapper = mount(FillCodeWorkbench, {
      props: {
        starterCode: twoSlotStarter,
        modelValue: twoSlotStarter,
      },
    });
    await vi.dynamicImportSettled();
    await flushPromises();

    const straySnippet = [
      "    # === 填空区 1 开始 ===",
      "    total += n",
      "    # === 填空区 1 结束 ===",
    ].join("\n");

    const slotWrap = wrapper.find(".fill-slot-editor-wrap");
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: { getData: () => straySnippet },
    });
    slotWrap.element.dispatchEvent(pasteEvent);
    await flushPromises();

    expect(wrapper.text()).toContain("已自动移除粘贴内容中的填空区标记行");
    const emitted = wrapper.emitted("update:modelValue")?.at(-1)?.[0] as string;
    expect(emitted).toContain("    total += n");
    expect(validateFillSubmission(twoSlotStarter, emitted)).toEqual([]);

    wrapper.unmount();
  });

  it("ProgrammingQuestion removes redundant fill hint/bar, places full-code toggle in panel header actions, and keeps CodeEditor for debug/design", async () => {
    const fillWrapper = mount(ProgrammingQuestion, {
      props: {
        question: {
          id: "q-fill-1",
          title: "求和填空",
          kind: "python",
          prompt: "补全函数",
          options: [],
          starter_code: twoSlotStarter,
          source: { coding_type: "fill_code", difficulty: "易" },
          samples: [{ input: "3\n", output: "3\n" }],
        },
        index: 0,
        answer: "",
        code: twoSlotStarter,
      },
      global: { stubs: { CodeEditor: true } },
    });
    await flushPromises();

    expect(fillWrapper.find(".coding-skeleton-hint").exists()).toBe(false);
    expect(fillWrapper.find(".fill-workbench-bar").exists()).toBe(false);
    expect(fillWrapper.findComponent(FillCodeWorkbench).exists()).toBe(true);

    // Full-code toggle sits in GamePanelHeader #actions, alongside 恢复初始代码 once code differs from starter
    const headerActions = fillWrapper.get(".game-panel-header-actions");
    const previewBtn = headerActions.get(".coding-preview-btn");
    expect(previewBtn.text()).toBe("查看完整代码");

    const editedDraft = twoSlotStarter.replace(
      "    pass  # 请在此替换为你的代码（勿删上下两行填空区标记）",
      "    total = n",
    );
    await fillWrapper.setProps({ code: editedDraft });
    await flushPromises();
    expect(headerActions.text()).toContain("查看完整代码");
    expect(headerActions.text()).toContain("恢复初始代码");

    await previewBtn.trigger("click");
    await flushPromises();
    expect(previewBtn.text()).toBe("返回代码槽");
    expect(fillWrapper.find(".fill-full-preview").exists()).toBe(true);

    await previewBtn.trigger("click");
    await flushPromises();
    expect(previewBtn.text()).toBe("查看完整代码");
    expect(fillWrapper.find(".fill-full-preview").exists()).toBe(false);
    const slotHost = fillWrapper.get(".fill-slot-editor-wrap").element;
    await fillWrapper.setProps({ readOnly: true });
    expect(fillWrapper.get(".fill-slot-editor-wrap").element).toBe(slotHost);
    expect(fillWrapper.text()).not.toContain("恢复初始代码");
    expect(fillWrapper.text()).not.toContain("在此输入你的 Python 代码");
    expect(fillWrapper.text()).toContain("只读");
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => twoSlotStarter } });
    slotHost.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(fillWrapper.emitted("update:code")).toBeUndefined();
    await previewBtn.trigger("click");
    await flushPromises();
    expect(fillWrapper.get(".fill-full-preview").text()).toContain("total = n");
    expect(fillWrapper.text()).not.toContain("# === 填空区");
    fillWrapper.unmount();

    const debugWrapper = mount(ProgrammingQuestion, {
      props: {
        question: {
          id: "q-debug-1",
          title: "改错题",
          kind: "python",
          prompt: "修复错误",
          options: [],
          starter_code: "print(1 + '2')\n",
          source: { coding_type: "debug" },
          samples: [{ input: "", output: "3\n" }],
        },
        index: 0,
        answer: "",
        code: "print(1 + '2')\n",
      },
      global: { stubs: { CodeEditor: true } },
    });
    await flushPromises();

    expect(debugWrapper.findComponent(FillCodeWorkbench).exists()).toBe(false);
    expect(debugWrapper.find(".coding-skeleton-hint").exists()).toBe(false);
    debugWrapper.unmount();
  });

  it("opens non-lossless historical indented drafts in compat mode without mutating untouched slots", async () => {
    const legacyDraft = [
      "def calc(n):",
      "    total = 0",
      "    # === 填空区 1 开始 ===",
      "    total = n",
      "print(2)",
      "    # === 填空区 1 结束 ===",
      "    # === 填空区 2 开始 ===",
      "    total += 1",
      "    # === 填空区 2 结束 ===",
      "    return total",
      "",
    ].join("\n");

    const extracted = extractSlotValuesFromCode(twoSlotStarter, legacyDraft);
    expect(extracted.ok).toBe(true);
    expect(extracted.lossless).toBe(false);
    // Preserving raw slot 1 verbatim when assembling an edit to slot 2 keeps `print(2)` at column 0.
    const assembled = assembleFillSource(
      twoSlotStarter,
      [extracted.values[0]!, "total += 9"],
      [extracted.rawSlots?.[0], null],
    );
    expect(assembled).toContain("\n    total = n\nprint(2)\n");
    expect(assembled).toContain("\n    total += 9\n");

    // Workbench automatically enters lossless compat mode for legacy mixed-indent drafts.
    const wrapper = mount(FillCodeWorkbench, {
      props: { starterCode: twoSlotStarter, modelValue: legacyDraft },
      global: { stubs: { CodeEditor: true } },
    });
    await flushPromises();
    expect(wrapper.find(".fill-compat-bar").exists()).toBe(true);
    expect(wrapper.find(".fill-compat-bar").text()).toContain("跨层级缩进");
    expect(wrapper.emitted("update:modelValue")).toBeUndefined();
    wrapper.unmount();
  });

  it("blocks formal submit on unclosed brackets via validateFillSubmission while keeping draft intact", async () => {
    const unclosedDraft = twoSlotStarter.replace(
      "    pass  # 请在此替换为你的代码（勿删上下两行填空区标记）",
      "    total = (n + 1",
    );
    expect(extractSlotValuesFromCode(twoSlotStarter, unclosedDraft).ok).toBe(true);
    expect(validateFillSubmission(twoSlotStarter, unclosedDraft).length).toBeGreaterThan(0);

    const wrapper = mount(ProgrammingQuestion, {
      props: {
        question: {
          id: "q-fill-unclosed",
          title: "括号检查",
          kind: "python",
          prompt: "补全代码",
          options: [],
          starter_code: twoSlotStarter,
          source: { coding_type: "fill_code" },
          samples: [{ input: "", output: "6\n" }],
        },
        index: 0,
        answer: "",
        code: unclosedDraft,
      },
      global: { stubs: { CodeEditor: true } },
    });
    await flushPromises();

    // Public dry-run still runs to show Python errors during editing
    await wrapper.findAll("button").find((b) => b.text() === "提交代码")!.trigger("click");
    await flushPromises();
    expect(wrapper.emitted("submit")).toBeUndefined();
    expect(wrapper.find(".coding-error").text()).toContain("未闭合的括号");
    wrapper.unmount();
  });
});
