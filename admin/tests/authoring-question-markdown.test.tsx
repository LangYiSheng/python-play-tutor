import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { restoreSheet } from "@/features/authoring/plan";
import { QuestionView } from "@/features/authoring/question";
import { promptMarkdown, splitPrompt } from "@/features/authoring/question-markdown";
import { Review } from "@/features/authoring/review";
import { SourceProvider } from "@/features/authoring/sources";
import { useWorkflow } from "@/features/authoring/use-workflow";
import type { AuthoringJob, AuthoringQuestion, AuthoringSlot } from "@/lib/authoring-api";

const question: AuthoringQuestion = {
  id: "q1", title: "列表", prompt: "判断程序输出", kind: "boolean", options: [], samples: [],
  source: {}, answer: true, chapter_ids: [1], knowledge_point_ids: [2],
};

describe("命题预览与修改对比共用分段", () => {
  it.each([
    ["执行以下代码后，表达式的结果是什么？", "phone1 = ['华为', '小米']\nphone2 = ['苹果']\nresult = phone1 + phone2\nprint(result)"],
    ["执行以下代码后，输出结果是什么？", "fruits = ['苹果', '香蕉', '苹果', '橙子']\nprint(len(fruits) + fruits.count('苹果'))"],
  ])("把完整程序显示为一块代码 · %s", (intro, code) => {
    const prompt = intro + "\n\n" + code;
    const { container } = render(<QuestionView question={{ ...question, prompt }} />);
    const blocks = container.querySelectorAll("pre code");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].textContent).toEqual(code);
    expect(screen.getByText(intro)).toBeVisible();
    expect(splitPrompt(prompt)).toEqual([{ kind: "text", text: intro }, { kind: "code", text: code }]);
  });

  it("保留空行、注释、缩进、多行字面量和字符串中的标点", () => {
    const code = [
      "phones = [", '    "小米？ #1",', '    "华为（白色）",', "]", "",
      "for i, name in enumerate(phones):", "    # 只显示第一个", "    if i == 0:",
      '        print(f"品牌：{name}。")  # 输出', "        break", "", "print(len(phones))",
    ].join("\n");
    const source = "请阅读以下程序：\r\n" + code.replaceAll("\n", "\r\n") + "\r\n\r\n`i` 的值是多少？";
    expect(splitPrompt(source)).toEqual([
      { kind: "text", text: "请阅读以下程序：" },
      { kind: "code", text: code },
      { kind: "text", text: "`i` 的值是多少？" },
    ]);
    expect(promptMarkdown(promptMarkdown(source))).toBe(promptMarkdown(source));
  });

  it("中文变量、算术赋值与方法调用相邻，后续中文恢复为题干", () => {
    const code = "价格 = 20\n数量 = 3\n金额 = 价格 * 数量\nprint(金额)";
    expect(splitPrompt(code + "\n请解释结果。")).toEqual([
      { kind: "code", text: code }, { kind: "text", text: "请解释结果。" },
    ]);
  });

  it("跨行调用和中文循环变量连续显示，Markdown 标题仍然分开两组代码", () => {
    const code = "for 数字 in range(4):\n    print(数字 +\n          1)";
    expect(splitPrompt(code + "\n\n# 第二组代码\n\nprint(0)")).toEqual([
      { kind: "code", text: code },
      { kind: "text", text: "# 第二组代码" },
      { kind: "code", text: "print(0)" },
    ]);
  });

  it("既有围栏不重写，其他段落仍能识别独立的无围栏代码", () => {
    const original = "### 程序一\n````python\ns = '```'\nprint(s)\n````\n\n**程序二**\n~~~text\n结果\n~~~";
    expect(promptMarkdown(original)).toBe(original);
    const source = original + "\n程序三\nx = 3\nx *= 2\nprint(x)\n\n请依次填写。";
    expect(splitPrompt(source).filter((b) => b.kind === "code").map((b) => b.text))
      .toEqual(["s = '```'\nprint(s)", "结果", "x = 3\nx *= 2\nprint(x)"]);
    const { container } = render(<QuestionView question={{ ...question, prompt: source }} />);
    expect(container.querySelectorAll("pre code")).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "程序一" })).toBeVisible();
    expect(screen.getByText("程序二").tagName).toBe("STRONG");
  });

  it.each([
    "ls = [1, 2] 时，调用 ls.pop() 会返回什么？",
    "print(a) 的输出为 3",
    "len(data) 表示列表元素个数",
    "x = 2 时的情况",
    "假设 x = 2 且 y = 7，以下说法正确的是",
    "比较 `a = 1` 与 `a == 1` 的含义。",
    "1. x = 1\n2. y = 2\n\n- print(x)\n- print(y)",
    "### 问题\n> print(2)\n\n**判断正误**",
    "```print('你好')``` 是一条语句。",
  ])("不误包普通题干 · %s", (text) => {
    expect(promptMarkdown(text)).toBe(text);
    expect(splitPrompt(text)).toEqual([{ kind: "text", text }]);
  });
});

function CheckReview({ verification, blocked }: { verification?: AuthoringSlot["verification"]; blocked?: string }) {
  const slot: AuthoringSlot = {
    id: "s1", chapter_id: 1, point_id: 2, kind: "boolean", topic: "列表", angle: "", version: 1,
    checked: false, skipped: false, error: "", warnings: ["请人工核对", "请核对本题的答案和解析。"],
    status: "review", question, verification, blocked_reason: blocked,
  };
  const job: AuthoringJob = {
    id: "test-review", title: "列表", origin: "bank", request_id: "create", created_at: "", updated_at: "",
    status: "review", source: "all_new", requirements: "", refs: [], difficulty: "medium", revision: 1,
    total: 1, review: 1, completed: 1, failed: 0, checked: 0, approved: 0,
    slots: [slot], usage: { requests: 1, input: 20, cached: 0, output: 12 },
  };
  const session = useWorkflow({ courseId: 1, viewerId: 2, changed: vi.fn(), refresh: vi.fn(), close: vi.fn(), reopen: vi.fn() },
    restoreSheet(job), job);
  return <SourceProvider courseId={1} viewerId={2} sheet={session.sheet} enabled={false}>
    <Review session={session} job={job} />
  </SourceProvider>;
}

describe("校验信息必须来自题位结果", () => {
  it.each(["manual", null] as const)("普通 %s 无黄色警告和验算徽标", (verification) => {
    const { container } = render(<CheckReview verification={verification} />);
    expect(screen.queryByText(/已验算|已通过隔离验题|请人工核对|请核对本题/)).toBeNull();
    expect(container.querySelector("ul")).toBeNull();
  });

  it.each([["computed", "已验算"], ["sandbox", "已通过隔离验题"]] as const)("只在 %s 有效时显示", (verification, label) => {
    const view = render(<CheckReview verification={verification} />);
    expect(screen.getByText(label)).toBeVisible();
    view.rerender(<CheckReview verification={verification} blocked="答案与输出不符" />);
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByText(/答案与输出不符/)).toBeVisible();
  });
});
