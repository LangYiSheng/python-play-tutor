import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CompareSuggestion } from "@/features/authoring/question-revision";
import { questionDiff } from "@/features/authoring/question-diff";
import { VerificationSummary } from "@/features/authoring/verification";
import { QuestionView } from "@/features/authoring/question";
import { lineDiff, type Line } from "@/features/authoring/revision-diff";
import type { AuthoringQuestion, AuthoringSlot } from "@/lib/authoring-api";

const original: AuthoringQuestion = {
  id: "q", title: "求和", kind: "single_choice", samples: [], options: ["1", "3", "6"],
  prompt: "以下代码输出什么？\n~~~python\ntotal = 0\nfor i in range(3):\n    total += i\nprint(total)\n~~~",
  source: { explanation: "累加 0、1、2。", difficulty: "适中" },
  answer: "3", chapter_ids: [5], knowledge_point_ids: [50],
};
const suggestion: AuthoringQuestion = {
  ...original, prompt: original.prompt.replace("range(3)", "range(4)").replace("以下", "下面的"),
  options: ["2", "3", "6"], answer: "6", source: { explanation: "累加 0、1、2、3。", difficulty: "适中" },
};
const slot: AuthoringSlot = {
  id: "slot", point_id: 50, chapter_id: 5, kind: original.kind, version: 3, topic: "循环", angle: "输出结果",
  status: "review", question: original, suggestion, error: "", checked: false, skipped: false, warnings: [],
};

describe("AI 改题审阅", () => {
  it("按原题统计，一题同时通过运行和复审时只算一次", async () => {
    const user = userEvent.setup();
    render(<VerificationSummary slots={[
      { ...slot, verification: "sandbox", ai_review: { status: "matched" } },
      { ...slot, verification: "manual", ai_review: { status: "matched" } },
      { ...slot, verification: "computed", suggestion_checks: { verification: "manual", warnings: [] } },
      { ...slot, verification: "manual", ai_review: { status: "attention", reason: "缺条件" } },
      { ...slot, status: "failed", question: undefined },
    ]} />);
    await user.click(screen.getByRole("button", { name: "验题情况" }));
    expect(await screen.findByText("4 道题")).toBeVisible();
    expect(screen.getByText(/其中 1 道也通过了 AI 复审/)).toBeVisible();
    expect(screen.getAllByText("1 道")).toHaveLength(4);
    expect(screen.getByText("已验算")).toBeVisible();
    expect(screen.getByText("复审有分歧")).toBeVisible();
  });

  it("题干新增场景后不把原文整段标成被替换", () => {
    const changed = questionDiff(original, { ...original, prompt: "现在模拟食堂打饭。\n\n" + original.prompt });
    const rows = changed.find(f => f.title === "题干")!.rows;
    expect(rows.find(r => r.text === "以下代码输出什么？")?.action).toBe("same");
  });

  it("只提取明确的输入和输出标题，题干和初始代码中的相同程序只显示一次", () => {
    const code = "n = int(input())\nprint(n + 1)";
    const q: AuthoringQuestion = { ...original, kind: "python", options: [], starter_code: code,
      prompt: "改正程序。\n输入格式：\n一个整数。\n输出：整数本身。\n程序如下：\n~~~python\n" + code + "\n~~~",
      source: { coding_type: "debug" }, answer: {} };
    const view = render(<QuestionView question={q} />);
    expect(screen.getByText("输入格式").tagName).toBe("DT");
    expect(screen.getByText("输出").tagName).toBe("DT");
    expect(screen.getByText("待改错程序")).toBeVisible();
    expect(screen.getAllByText(/print\(n \+ 1\)/)).toHaveLength(1);
    view.rerender(<QuestionView question={{ ...q, prompt: q.prompt + "\n~~~\n输入：0\n输出：0\n~~~" }} />);
    expect(view.container.querySelector("dt")).toBeNull();
    expect(view.container).toHaveTextContent("输出：0");
  });

  it("正确选项已高亮时不在答案下面重复长段文字", () => {
    const long = "正确的长选项，附带足够的解释和条件，在审题面板里只需要呈现一次。";
    const q = { ...original, options: ["1", long, "2", "3"], answer: long };
    const { container } = render(<QuestionView question={q} />);
    expect(screen.getAllByText(long)).toHaveLength(1);
    expect(container.querySelector(".wf-answer-key")).toHaveTextContent("B");
  });

  it("只改解析时保留完整题面，并分别显示建议和原题的验题结果", async () => {
    const user = userEvent.setup();
    render(<CompareSuggestion number={1} slot={{ ...slot, blocked_reason: "原题输出有误",
      suggestion: { ...original, source: suggestion.source },
      suggestion_checks: { verification: "computed", warnings: [] },
    }} session={{ busy: "", action: vi.fn() }} />);
    expect(screen.getByText("已验算")).toBeVisible();
    expect(screen.getByText(/原题输出有误/)).toBeVisible();
    expect(screen.getByText("答案不变")).toBeVisible();
    expect(screen.getByRole("region", { name: "选项" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "改后" }));
    expect(screen.getByText("已验算")).toBeVisible();
    expect(screen.queryByText(/原题输出有误/)).toBeNull();
  });

  it("默认比较，原文与新增行语义分明，未改的代码和选项只显示一遍，答案带对应字母", () => {
    render(<CompareSuggestion number={2} slot={slot} session={{ busy: "", action: vi.fn() }} />);
    expect(screen.getByRole("button", { name: "对照" })).toHaveAttribute("aria-pressed", "true");
    const diff = screen.getByRole("region", { name: "题目修改差异" });
    const prompt = within(diff).getByRole("region", { name: "题干" });
    expect(prompt.querySelector("del code mark")).toHaveTextContent("3");
    expect(prompt.querySelector("ins code mark")).toHaveTextContent("4");
    expect(prompt.querySelector("code")?.textContent).toEqual("total = 0");
    const unchanged = Array.from(prompt.querySelectorAll("[data-change='same'] code"), node => node.textContent);
    expect(unchanged).toEqual(["total = 0", "    total += i", "print(total)"]);
    const choices = within(diff).getByRole("region", { name: "选项" });
    expect(choices.querySelector(".qr-label")).toHaveTextContent("A");
    expect(choices.querySelector("del")).toHaveTextContent("原1");
    expect(choices.querySelector("ins")).toHaveTextContent("改2");
    expect(choices.querySelectorAll("[data-change='same']")).toHaveLength(2);
    const answer = screen.getByRole("region", { name: "参考答案" });
    expect(answer.querySelector("del")).toHaveTextContent("B · 3");
    expect(answer.querySelector("ins")).toHaveTextContent("C · 6");
    expect(screen.getByRole("region", { name: "解析" }).querySelector("ins")).toHaveTextContent("累加 0、1、2、3。");
    expect(diff).not.toHaveTextContent("~~~");
  });

  it("可以用键盘切换结果和差异，执行采用或保留时始终指向同一版本", async () => {
    const action = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<CompareSuggestion number={3} slot={slot} session={{ busy: "", action }} />);
    const button = screen.getByRole("button", { name: "改后" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("region", { name: "题目修改差异" })).toBeNull();
    const result = screen.getByRole("region", { name: "修改后的题目" });
    expect(result).toHaveTextContent("range(4)");
    expect(result).not.toHaveTextContent("range(3)");
    expect(within(result).getByLabelText("正确选项")).toBeVisible();
    expect(button).toHaveFocus();
    const code = within(result).getByRole("button", { name: "查看代码原文" });
    code.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "代码原文" })).toHaveTextContent("range(3)");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "代码原文" })).toBeNull();
    screen.getByRole("button", { name: "对照" }).focus();
    await user.keyboard(" ");
    expect(screen.getByRole("region", { name: "题目修改差异" })).toBeVisible();
    expect(action).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "保留原题" }));
    expect(action).toHaveBeenCalledWith("discard", [slot]);
    await user.click(screen.getByRole("button", { name: "采用修改" }));
    expect(action).toHaveBeenCalledWith("accept", [slot]);
    rerender(<CompareSuggestion number={3} slot={slot} session={{ busy: "accept", action }} />);
    expect(screen.getByRole("button", { name: "采用修改" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "保留原题" })).toBeDisabled();
  });

  it("复验失败提示只跟随原题，纯结果不继承原题的错误", async () => {
    const user = userEvent.setup();
    render(<CompareSuggestion number={2} slot={{ ...slot, blocked_reason: "答案与输出不一致" }}
      session={{ busy: "", action: vi.fn() }} />);
    expect(screen.getByText(/答案与输出不一致/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "改后" }));
    expect(screen.queryByText(/答案与输出不一致/)).toBeNull();
  });

  it("调换两行代码后，点击蓝字能看到原有两行的顺序", async () => {
    const user = userEvent.setup();
    const q = { ...original, prompt: "执行结果是什么？\n~~~python\nb = a + 1\na = 0\nprint(b)\n~~~" };
    const next = { ...q, prompt: q.prompt.replace("b = a + 1\na = 0", "a = 0\nb = a + 1") };
    render(<CompareSuggestion number={3} slot={{ ...slot, question: q, suggestion: next }} session={{ busy: "", action: vi.fn() }} />);
    await user.click(screen.getByRole("button", { name: "改后" }));
    const code = screen.getByRole("button", { name: "查看代码原文" });
    expect(code).toHaveTextContent("a = 0b = a + 1");
    await user.click(code);
    expect((await screen.findByRole("dialog", { name: "代码原文" })).querySelector("code")?.textContent).toBe("b = a + 1\na = 0");
  });

  it("整段重写时分别关联题干与程序的原文，参考答案也能看原文", async () => {
    const user = userEvent.setup();
    const next = { ...suggestion, prompt: "下面的程序会打印几次？\n~~~python\nprint('A')\nprint('B')\n~~~", answer: "2" };
    render(<CompareSuggestion number={3} slot={{ ...slot, suggestion: next }} session={{ busy: "", action: vi.fn() }} />);
    const prompt = screen.getByRole("region", { name: "题干" });
    expect(prompt.querySelectorAll(".qr-code")).toHaveLength(1);
    expect(prompt.querySelector(".qr-code del")).toHaveTextContent("total += i");
    expect(prompt.querySelector(".qr-code ins")).toHaveTextContent("print('B')");
    await user.click(screen.getByRole("button", { name: "改后" }));
    expect(prompt).not.toHaveTextContent("查看删去");
    for (const [title, old] of [["题干", "以下代码输出什么？"], ["代码", "total += i"], ["参考答案", "B · 3"]]) {
      await user.click(screen.getByRole("button", { name: "查看" + title + "原文" }));
      expect(await screen.findByRole("dialog", { name: title + "原文" })).toHaveTextContent(old);
      await user.keyboard("{Escape}");
    }
  });

  it("仅删除的代码行仍可在改后打开查看", async () => {
    const user = userEvent.setup();
    const q = { ...original, prompt: original.prompt.replace("total = 0", "total = 0\nprint('start')") };
    render(<CompareSuggestion number={1} slot={{ ...slot, question: q, suggestion: original }} session={{ busy: "", action: vi.fn() }} />);
    await user.click(screen.getByRole("button", { name: "改后" }));
    const prompt = screen.getByRole("region", { name: "题干" });
    expect(prompt).not.toHaveTextContent("print('start')");
    await user.click(within(prompt).getByText(/查看删去的1行/));
    expect(await screen.findByRole("dialog", { name: "代码原文" })).toHaveTextContent("print('start')");
  });

  it("验算阻止通过时两种视图都不将原标答案标为正确", async () => {
    const user = userEvent.setup();
    render(<CompareSuggestion number={2} slot={{ ...slot, suggestion_checks: { blocked_reason: "计算结果不一致", warnings: [] } }}
      session={{ busy: "", action: vi.fn() }} />);
    for (const name of ["对照", "改后"]) {
      await user.click(screen.getByRole("button", { name }));
      expect(screen.getByText(/计算结果不一致/)).toBeVisible();
      expect(screen.queryByLabelText("正确选项")).toBeNull();
      expect(screen.getByRole("button", { name: "采用修改" })).toBeDisabled();
    }
  });
});

describe("题型对照", () => {
  it("编程题检查初始代码、公开样例和参考解，忽略验题标识及其他内部字段", () => {
    const q: AuthoringQuestion = {
      ...original, kind: "python", options: [], prompt: "输出 n。",
      starter_code: "n = int(input())\nprint(n)", samples: [{ input: "1", output: "1" }],
      answer: { reference_solution: "print(int(input()))", verification: "receipt" },
    };
    const fields = questionDiff(q, {
      ...q, starter_code: "n = int(input())\nprint(n+1)", samples: [{ input: "1", expected_output: "2" }],
      answer: { reference_solution: "print(int(input()) + 1)", verification: "new-receipt" },
    });
    const changed = fields.filter(field => field.rows.some(row => row.action !== "same"));
    expect(changed.map(field => field.title)).toEqual(["初始代码", "公开样例", "参考答案"]);
    expect(JSON.stringify(fields)).not.toContain("receipt");
    expect(changed[1].rows.map(r => r.action)).toEqual(["same", "delete", "insert"]);
    expect(changed[2].rows[1].code).toBe(true);
  });

  it("代码排序以块序号和缩进对照，不显示程序内部 ID", () => {
    const q: AuthoringQuestion = {
      ...original, kind: "code_order", options: [], prompt: "排序代码块。",
      structure: { blocks: [{ id: "old1", code: "a = 1" }, { id: "old2", code: "print(a)" }] },
      answer: { orders: [["old1", "old2"]] },
    };
    const next: AuthoringQuestion = {
      ...q, structure: { version: 2, layout: "module", runner: "stdio", input: { type: "stdin" }, tests: [],
        blocks: [{ id: "next1", code: "a = 1" }, { id: "next2", code: "print(a)" }] },
      answer: { reference_order: ["next2", "next1"], reference_indents: { next2: 0, next1: 1 } },
    };
    const fields = questionDiff(q, next);
    expect(JSON.stringify(fields)).not.toContain("old1");
    expect(fields.find(f => f.title === "代码块")?.rows.every(line => line.action === "same")).toBe(true);
    expect(fields.find(f => f.title === "参考答案")?.rows.map(r => r.text)).toEqual(["1 → 2", "2 → 1（缩进 1 级）"]);
  });

  it("代码辨析保留两段程序及反例，零值和布尔结果不会被丢掉", () => {
    const q: AuthoringQuestion = {
      ...original, kind: "code_compare", options: [], prompt: "比较两段代码。",
      structure: { version: 2, runner: "solve", input: { type: "integer" }, parameter: "x",
        programs: { A: "return x > 0", B: "return x >= 0" } },
      answer: { program: "A", example: { input: 0, A: false, B: true } },
    };
    const fields = questionDiff(q, { ...q, answer: { program: "B", example: { input: 0, A: false, B: true } } });
    expect(fields.find(f => f.title === "程序 A")?.rows[0]).toMatchObject({ action: "same", code: true });
    expect(fields.find(f => f.title === "程序 B")?.rows[0].text).toBe("return x >= 0");
    expect(fields.find(f => f.title === "参考答案")?.rows.map(r => r.text))
      .toEqual(["程序 A", "程序 B", "0", "False", "True"]);
  });

  it("输入构造检查目标、代码和参考输入，判断题和填空题保留实际答案", () => {
    const q: AuthoringQuestion = {
      ...original, kind: "code_input", options: [], prompt: "构造输入。",
      structure: { version: 2, runner: "solve", input: { type: "integer" }, setup: "", parameter: "x",
        code: "result = x", goal: { type: "target", expected: 0 } },
      answer: { witness: 0 },
    };
    const fields = questionDiff(q, q);
    expect(fields.find(f => f.title === "输入要求")?.rows.at(-1)?.text).toContain("result 等于 0");
    expect(fields.find(f => f.title === "程序代码")?.rows[0]).toMatchObject({ text: "result = x", code: true });
    expect(fields.find(f => f.title === "参考答案")?.rows[0].text).toBe("0");
    const boolean = { ...q, kind: "boolean" as const, structure: null };
    const changes = questionDiff({ ...boolean, answer: false }, { ...boolean, answer: true });
    expect(changes.find(f => f.title === "参考答案")?.rows.map(r => r.text)).toEqual(["错误", "正确"]);
    const fill = { ...boolean, kind: "fill" as const, answer: { value: ["0", "1"] } };
    expect(questionDiff(fill, fill).find(f => f.title === "参考答案")?.rows.map(r => r.text)).toEqual(["0", "1"]);
  });

  it("长程序、重复行和空行均可无损还原两侧，行内比较保留 Unicode 字符", () => {
    const make = (text: string): Line => ({ code: true, text });
    const rows = Array.from({ length: 660 }, (_, i) => make(i % 5 ? "print(" + i + ")" : ""));
    const a = [make("旧版"), ...rows, make("结束")];
    const b = [make("新版"), ...rows, make("返回")];
    const diff = lineDiff(a, b);
    expect(diff.filter(r => r.action !== "insert").map(r => r.text)).toEqual(a.map(r => r.text));
    expect(diff.filter(r => r.action !== "delete").map(r => r.text)).toEqual(b.map(r => r.text));
    expect(diff.filter(r => r.action === "same")).toHaveLength(660);
    const [removed, added] = lineDiff([make("分组 🐍：共 3 人")], [make("分组 🦊：共 4 人")]);
    expect(removed.parts?.filter(t => t.changed).map(t => t.text)).toEqual(["🐍", "3"]);
    expect(added.parts?.filter(t => t.changed).map(t => t.text)).toEqual(["🦊", "4"]);
  });
});
