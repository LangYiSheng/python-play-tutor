import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActivityWizardModal } from "../src/features/assessments/activity-wizard-modal";
import { AiGenerateDialog } from "../src/features/assessments/ai-generate-dialog";
import { ExamEditor } from "../src/features/assessments/exam-editor";
import { XuexitongDialog } from "../src/features/assessments/xuexitong-dialog";
import { KnowledgePointPicker } from "../src/features/curriculum/knowledge-point-picker";
import { QuestionDialog } from "../src/features/questions/editor-dialog";
import { stripInlineMarkdown, toPlainPromptText } from "../src/features/questions/question-markdown";
import { Questions } from "../src/features/questions/questions-page";
import { useQuestionEditor } from "../src/features/questions/use-editor";
import * as interactiveValidation from "../src/features/questions/validate-interactive";
import { api } from "../src/lib/api";
import type { ExamRecord } from "../src/lib/course-studio-api";
import type { Question } from "../src/lib/types";
import { render } from "./render-with-toasts";

const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });

const baseQuestion: Question = {
  usages: [],
  used_in_assessment: false,
  used_in_practice: false,
  used_in_inserted_page: false,
  id: "q-ux-1",
  title: "示例题目",
  kind: "single_choice",
  prompt: "默认题干",
  options: ["A", "B"],
  answer: "A",
  hidden_cases: [],
  samples: [],
  source: {},
  source_type: "imported",
  status: "ready",
  chapter_ids: [1],
  knowledge_point_ids: [],
  owner_id: 1,
};

beforeEach(() => {
  vi.spyOn(interactiveValidation, "validateInteractiveSource").mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Round 3 UX polish — interactive editor, review queue, coding cases", () => {
  function DialogHost({
    initial,
    queue,
  }: {
    initial: Question;
    queue?: Parameters<typeof QuestionDialog>[0]["queue"];
  }) {
    const editor = useQuestionEditor(1, () => {});
    return (
      <>
        <button type="button" onClick={() => editor.edit(initial)}>
          打开编辑
        </button>
        <QuestionDialog
          editor={editor}
          courseId={1}
          course={{ data: { chapters: [{ id: 1, title: "第一章", order_index: 1, owner_id: 1 }] } }}
          materials={{ data: [] }}
          queue={queue}
        />
      </>
    );
  }

  it("renders interactive fields without 50/50 editor-halves clipping and displays preview placeholder before running", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ page: 1, total: 0, items: [] });
    const user = userEvent.setup();
    render(
      <DialogHost
        initial={{
          ...baseQuestion,
          kind: "interactive",
          interactive: { html: "<button>点我</button>", css: "", js: "practice.onCheck(() => practice.correct('ok', 1));" },
          answer: 1,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "打开编辑" }));

    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector(".editor-halves")).toBeNull();
    expect(dialog.querySelector(".interactive-workspace")).not.toBeNull();

    const tabList = within(dialog).getByRole("tablist", { name: "题面源码" });
    expect(tabList.className).toContain("overflow-x-visible");
    expect(within(tabList).getByRole("tab", { name: "HTML" })).toBeVisible();
    expect(within(tabList).getByRole("tab", { name: "CSS" })).toBeVisible();
    expect(within(tabList).getByRole("tab", { name: "JavaScript" })).toBeVisible();
    expect(within(tabList).getByRole("tab", { name: "私有判定" })).toBeVisible();

    expect(
      within(dialog).getByText("点击上方『运行预览』加载交互沙箱，查看学生视角与判定结果"),
    ).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "运行预览" }));
    expect(
      within(dialog).queryByText("点击上方『运行预览』加载交互沙箱，查看学生视角与判定结果"),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByTitle("学生交互练习预览")).toBeVisible();

    await user.type(within(dialog).getByRole("textbox", { name: "HTML 源码" }), "<span>new</span>");
    expect(
      within(dialog).getByText(/题面代码或私有判定已修改，点击上方『重新运行预览』/),
    ).toBeVisible();
  });

  it("distinguishes top navigation 下一题 from bottom action button in batch review dialog", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ page: 1, total: 0, items: [] });
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const onApproved = vi.fn();
    const user = userEvent.setup();

    const { unmount } = render(
      <DialogHost
        initial={{ ...baseQuestion, status: "ready" }}
        queue={{ index: 0, total: 6, hasPrev: false, hasNext: true, onPrev, onNext, onApproved }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "打开编辑" }));
    expect(screen.getByText("1 / 6")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "下一题" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "保存并下一题" })).toBeVisible();
    unmount();

    render(
      <DialogHost
        initial={{ ...baseQuestion, status: "draft" }}
        queue={{ index: 1, total: 6, hasPrev: true, hasNext: true, onPrev, onNext, onApproved }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "打开编辑" }));
    expect(screen.getAllByRole("button", { name: "下一题" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "通过并下一题" })).toBeVisible();
  });

  it("disables soft wrapping on coding test case textareas and shows newline matching hint", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ page: 1, total: 0, items: [] });
    const user = userEvent.setup();
    render(
      <DialogHost
        initial={{
          ...baseQuestion,
          kind: "python",
          samples: [{ input: "1 2 3 4 5\n6 7 8 9 10", output: "55" }],
          hidden_cases: [],
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "打开编辑" }));
    const inputBox = screen.getByLabelText("标准输入");
    const outputBox = screen.getByLabelText("预期输出");

    for (const box of [inputBox, outputBox]) {
      expect(box.className).toContain("whitespace-pre");
      expect(box.className).toContain("overflow-x-auto");
      expect(box.className).toContain("font-mono");
      expect(box).toHaveAttribute("wrap", "off");
    }
    expect(screen.getAllByText("按实际换行匹配")).toHaveLength(2);
  });
});

describe("Round 3 UX polish — KnowledgePointPicker real scope count", () => {
  it("shows real chapter knowledge point total instead of hardcoded 65 in both remote and local modes", async () => {
    const ch1Points = Array.from({ length: 8 }, (_, idx) => ({
      id: 901 + idx,
      chapter_id: 91,
      title: `课程9知识点 ${idx + 1}`,
      content: {},
      owner_id: 1,
    }));
    const ch2Points = Array.from({ length: 5 }, (_, idx) => ({
      id: 951 + idx,
      chapter_id: 92,
      title: `第二章知识点 ${idx + 1}`,
      content: {},
      owner_id: 1,
    }));

    vi.spyOn(api, "get").mockImplementation(async (path: string) => {
      if (path.includes("chapter_id=91")) {
        return { page: 1, total: ch1Points.length, items: ch1Points };
      }
      if (path.includes("chapter_id=92")) {
        return { page: 1, total: ch2Points.length, items: ch2Points };
      }
      if (path.includes("knowledge-point-labels")) {
        return [ch1Points[0]];
      }
      return [];
    });

    const user = userEvent.setup();
    const { unmount } = render(
      <KnowledgePointPicker
        chapters={[
          { id: 91, title: "第一章", order_index: 1, owner_id: 1 },
          { id: 92, title: "第二章", order_index: 2, owner_id: 1 },
        ]}
        courseId={9}
        initialChapterId={91}
        selected={[901]}
        onChange={() => {}}
      />,
    );

    expect(await screen.findByText("已选 1 / 8")).toBeVisible();
    expect(screen.queryByText(/\/ 65/)).not.toBeInTheDocument();

    // Switching to Chapter 2 keeps cross-chapter count transparent without exceeding chapter denominator
    await user.click(screen.getByRole("button", { name: "第二章" }));
    expect(await screen.findByText("已选 1 项（本章 0 / 5）")).toBeVisible();
    unmount();

    // Local mode (ActivityDialog) also reflects actual chapter total
    render(
      <KnowledgePointPicker
        chapters={[{ id: 91, title: "第一章", order_index: 1, owner_id: 1 }]}
        points={ch1Points}
        initialChapterId={91}
        selected={[901, 902]}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText("已选 2 / 8")).toBeVisible();
    expect(screen.queryByText(/\/ 65/)).not.toBeInTheDocument();
  });
});

describe("Round 3 UX polish — safe Markdown rendering & bank filter label", () => {
  it("renders inline Markdown safely in Questions table and labels review status filter as 全部审核状态", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({ chapters: [{ id: 1, title: "第一章", order_index: 1, owner_id: 1 }] });
      }
      if (url.pathname.endsWith("/questions")) {
        return json({
          page: 1,
          total: 1,
          items: [
            {
              id: "q-md-1",
              title: "理解 `print()` 与 **格式化**",
              prompt_preview: "执行 ```python print('ok') ``` 后输出 **结果** <a>raw</a>",
              kind: "single_choice",
              status: "ready",
              source_type: "ai_generated",
              chapter_ids: [1],
              knowledge_point_titles: ["输出语句"],
            },
          ],
        });
      }
      return json({});
    });

    render(<Questions courseId={9} status="all" onStatusChange={() => {}} clearPoint={() => {}} />);

    const statusSelect = await screen.findByRole("combobox", { name: "题目状态" });
    expect(statusSelect).toHaveTextContent("全部审核状态");
    expect(statusSelect).not.toHaveTextContent(/^全部状态$/);

    const table = await screen.findByRole("table");
    const codes = table.querySelectorAll("code");
    expect(Array.from(codes).map((el) => el.textContent)).toEqual(["print()", "print('ok')"]);
    const strongs = table.querySelectorAll("strong");
    expect(Array.from(strongs).map((el) => el.textContent)).toEqual(["格式化", "结果"]);
    expect(table.textContent).not.toContain("```");
    expect(table.textContent).not.toContain("**");
    expect(table.querySelector("a")).toBeNull();
  });

  it("strips Markdown noise cleanly in long prompts and shows full multiline prompt_plain in Tooltip hover", async () => {
    const rawPrompt = [
      "请编写「多语言问候转换器」，读取语言代码与姓名 `<name>`：",
      "- 当语言为 `zh` 时，输出 `你好, <name>!`",
      "- 当语言为 `en` 时，输出 `Hi, <name>!`",
      "* 当语言为 `fr` 时，输出 `Bonjour, <name>!`",
      "```python",
      "# 示例",
      "print(2 ** 3)",
      "```",
      "注意 **大小写** 与 __空格__。",
    ].join("\n");

    const plain = toPlainPromptText(rawPrompt);
    expect(plain).not.toContain("`");
    expect(plain).not.toContain("```");
    expect(plain).not.toContain("**大小写**");
    expect(plain).not.toContain("__空格__");
    expect(plain).toContain("• 当语言为 zh 时，输出 你好, <name>!");
    expect(plain).toContain("• 当语言为 en 时，输出 Hi, <name>!");
    expect(plain).toContain("• 当语言为 fr 时，输出 Bonjour, <name>!");
    expect(plain).toContain("# 示例\nprint(2 ** 3)");
    expect(plain).toContain("注意 大小写 与 空格。");

    // Truncated legacy snippet with unclosed backtick and raw list dash never leaks stray ` or -
    const brokenLegacy = "规则：\n- 输出 `你好, <name>!`\n- 输出 `Hi,";
    const cleanedSingle = stripInlineMarkdown(brokenLegacy);
    expect(cleanedSingle).not.toContain("`");
    expect(cleanedSingle).not.toContain("- ");
    expect(cleanedSingle).toContain("• 输出 你好, <name>!");
    expect(cleanedSingle).toContain("• 输出 Hi,");

    const serverPreview =
      "请编写「多语言问候转换器」，读取语言代码与姓名 <name>： • 当语言为 zh 时，输出 你好, <name>! • 当语言为 en 时，输出 Hi, <name>! • 当语言为 fr 时，输出 Bonjour, <name>!";

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/catalog")) {
        return json({ chapters: [{ id: 1, title: "第一章", order_index: 1, owner_id: 1 }] });
      }
      if (url.pathname.endsWith("/questions")) {
        return json({
          page: 1,
          total: 2,
          items: [
            {
              id: "q-greet-1",
              title: "多语言问候转换器",
              prompt_preview: serverPreview,
              prompt_plain: plain,
              kind: "python",
              status: "ready",
              source_type: "imported",
              chapter_ids: [1],
              knowledge_point_titles: ["条件分支"],
            },
            {
              id: "q-legacy-2",
              title: "旧格式兼容题",
              prompt_preview: brokenLegacy,
              kind: "python",
              status: "ready",
              source_type: "imported",
              chapter_ids: [1],
              knowledge_point_titles: [],
            },
          ],
        });
      }
      return json({});
    });

    const user = userEvent.setup();
    render(<Questions courseId={9} status="all" onStatusChange={() => {}} clearPoint={() => {}} />);

    const table = await screen.findByRole("table");
    expect(table.textContent).not.toContain("`");
    expect(table.textContent).not.toContain("- 输出");

    const previews = table.querySelectorAll<HTMLElement>('[data-slot="question-prompt-preview"]');
    expect(previews).toHaveLength(2);
    const greetPreview = previews[0]!;
    expect(greetPreview).not.toHaveAttribute("title");
    expect(greetPreview.textContent).toContain("<name>");
    expect(greetPreview.textContent).not.toContain("`");

    // Focusing/hovering opens custom Tooltip with whitespace-pre-line showing full prompt_plain including 3rd output
    await user.hover(greetPreview);
    const tooltip = await screen.findByText(/Bonjour, <name>!/, {
      selector: '[data-slot="tooltip-content"]',
    });
    expect(tooltip).toBeVisible();
    expect(tooltip.className).toContain("whitespace-pre-line");
    expect(tooltip.textContent).toContain("你好, <name>!");
    expect(tooltip.textContent).toContain("Hi, <name>!");
    expect(tooltip.textContent).toContain("Bonjour, <name>!");
    expect(tooltip.textContent).not.toContain("`");
    expect(tooltip.textContent).not.toContain("- 当语言");
  });

  it("renders safe Markdown for stem, options, answer, and explanation in ExamEditor without raw HTML execution", () => {
    const exam: ExamRecord = {
      id: "exam-md-1",
      stable_id: "exam-stable-1",
      title: "期中测试",
      subtitle: "",
      examMode: "闭卷",
      durationMinutes: 90,
      abMode: false,
      maxOverlapRate: 0.2,
      includeUnreviewed: false,
      chapters: ["第一章"],
      chapterWeights: { 第一章: 1 },
      sections: [],
      totalScore: 10,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      stats: {
        overlapCount: 0,
        overlapRate: 0,
        knowledgeCoverage: { covered: 1, total: 1 },
      },
      variants: {
        A: {
          label: "A 卷",
          totalScore: 10,
          questions: [
            {
              uid: "u-1",
              sourceId: "q-1",
              type: "single",
              chapter: "第一章",
              knowledge_points: ["输出"],
              page: 1,
              score: 10,
              usages: [],
              used_in_assessment: false,
              used_in_practice: false,
              used_in_inserted_page: false,
              question: "运行以下 **Python** 代码：\n```python\nprint(1 + 2)\n```\n调用 `print()` 后输出什么？<img src=x onerror=alert(1)>",
              options: {
                A: "输出 `3` 且**换行**",
                B: "输出 `1 + 2`",
              },
              answer: "A",
              explanation: "因为 `1 + 2` 求值为 **3**，所以选择 A。",
            },
          ],
        },
      },
    };

    const { container } = render(
      <ExamEditor
        courseId={9}
        exam={exam}
        onUpdated={() => {}}
        onDeleted={() => {}}
        onBack={() => {}}
      />,
    );

    const codeBlock = container.querySelector('[data-slot="code-block"]');
    expect(codeBlock).not.toBeNull();
    expect(codeBlock?.textContent).toContain("python");
    expect(codeBlock?.textContent).toContain("print(1 + 2)");

    const inlineCodes = Array.from(container.querySelectorAll("code")).map((el) => el.textContent);
    expect(inlineCodes).toContain("print()");
    expect(inlineCodes).toContain("3");
    expect(inlineCodes).toContain("1 + 2");

    const strongTexts = Array.from(container.querySelectorAll("strong")).map((el) => el.textContent);
    expect(strongTexts).toContain("Python");
    expect(strongTexts).toContain("换行");
    expect(strongTexts).toContain("3");

    expect(container.textContent).not.toContain("`print()`");
    expect(container.textContent).not.toContain("**Python**");
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("Round 3 UX polish — ActivityWizardModal, AiGenerateDialog, XuexitongDialog", () => {
  it("clears English (reopened) from assessment alert and scrolls smoothly when expanding 重新按配额组卷", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/activity-assembly/inventory")) {
        return json({
          chapter_id: 1,
          chapter_title: "第一章",
          category: "assessment",
          difficulty: "all",
          total_ready: 2,
          total_draft: 0,
          untagged_ready: 0,
          untagged_draft: 0,
          ready_by_slot: { single_choice: 2 },
          draft_by_slot: {},
          untagged_ready_by_slot: {},
          untagged_draft_by_slot: {},
          points: [
            {
              id: 11,
              title: "变量",
              section: "1.1",
              ready_total: 2,
              draft_total: 0,
              ready_by_slot: { single_choice: 2 },
              draft_by_slot: {},
            },
          ],
          existing_activities: [],
        });
      }
      if (url.pathname.endsWith("/question-candidates")) {
        return json([
          {
            id: "q1",
            title: "题一",
            kind: "single_choice",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [11],
            has_samples: false,
            prompt_preview: "题干 1",
            difficulty: "易",
            usage: "assessment",
            usages: [],
            used_in_assessment: true,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
          {
            id: "q2",
            title: "题二",
            kind: "single_choice",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [11],
            has_samples: false,
            prompt_preview: "题干 2",
            difficulty: "易",
            usage: "assessment",
            usages: [],
            used_in_assessment: true,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
        ]);
      }
      if (url.pathname.endsWith("/course-studio/jobs")) return json({ jobs: [] });
      return json({});
    });

    const user = userEvent.setup();
    render(
      <ActivityWizardModal
        open
        courseId={9}
        chapterId={1}
        initialKind="assessment"
        editing={{
          id: "act-1",
          chapter_id: 1,
          title: "第一章测验",
          kind: "assessment",
          npc_key: null,
          assistant_allowed: false,
          knowledge_point_ids: [11],
          question_ids: ["q1", "q2"],
          required: true,
          practice_kind: undefined,
          practice_rules: null,
          published: true,
          owner_id: 1,
        }}
        onOpenChange={() => {}}
        onSaved={() => {}}
      />,
    );

    const alert = await screen.findByText(/测验安全编辑保护：/);
    expect(alert.parentElement?.textContent).not.toContain("reopened");
    expect(alert.parentElement?.textContent).not.toContain("测验安全编辑保护:");
    expect(alert.parentElement?.textContent).toContain("开放补答");

    await user.click(screen.getByRole("button", { name: "重新按配额组卷" }));
    await waitFor(() =>
      expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" }),
    );
  });

  it("highlights matching preset buttons in AiGenerateDialog for both objective and coding modes", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/course-studio/knowledge")) {
        return json({
          chapters: [
            {
              id: 1,
              stable_id: "ch-1",
              title: "第一章",
              order_index: 1,
              materials: [{ id: 2, stable_id: "m-2", title: "课件", kind: "presentation", pages: 10 }],
              points: [],
            },
          ],
        });
      }
      return json({});
    });

    const user = userEvent.setup();
    render(<AiGenerateDialog open courseId={9} onOpenChange={() => {}} onSubmitted={() => {}} />);

    const std10 = await screen.findByRole("button", { name: "标准 10 题" });
    const lite6 = screen.getByRole("button", { name: "精简 6 题" });
    expect(std10).toHaveAttribute("aria-pressed", "true");
    expect(lite6).toHaveAttribute("aria-pressed", "false");

    await user.click(lite6);
    expect(lite6).toHaveAttribute("aria-pressed", "true");
    expect(std10).toHaveAttribute("aria-pressed", "false");

    const singleInput = screen.getByLabelText("单选题");
    await user.clear(singleInput);
    await user.type(singleInput, "5");
    expect(lite6).toHaveAttribute("aria-pressed", "false");
    expect(std10).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("button", { name: /Python 编程题/ }));
    const coding3 = screen.getByRole("button", { name: "均衡 3 题（各 1）" });
    const coding6 = screen.getByRole("button", { name: "标准 6 题（各 2）" });
    expect(coding3).toHaveAttribute("aria-pressed", "true");
    expect(coding6).toHaveAttribute("aria-pressed", "false");

    await user.click(coding6);
    expect(coding6).toHaveAttribute("aria-pressed", "true");
    expect(coding3).toHaveAttribute("aria-pressed", "false");
  });

  it("groups pre-check separately, shows format explanation, and places primary export rightmost in XuexitongDialog", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/course-studio/knowledge")) {
        return json({
          chapters: [{ id: 1, stable_id: "ch-1", title: "第一章", order_index: 1, materials: [], points: [] }],
        });
      }
      return json({});
    });

    render(<XuexitongDialog open courseId={9} onOpenChange={() => {}} />);

    expect(await screen.findByText(/格式说明：/)).toBeVisible();
    expect(screen.getByRole("button", { name: "执行合规预检" })).toBeVisible();

    const dialog = screen.getByRole("dialog");
    const footer = dialog.querySelector('[data-slot="dialog-footer"]');
    expect(footer).not.toBeNull();
    const footerButtons = within(footer as HTMLElement).getAllByRole("button");
    expect(footerButtons.map((b) => b.textContent?.trim())).toEqual([
      "关闭",
      "客观题汇总表 (.xlsx)",
      "学习通智能导入 (.txt)",
      "学习通批量导入 (.xlsx)",
    ]);
    expect(footerButtons[3]!.className).toContain("bg-primary");
  });
});
