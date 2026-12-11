import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActivityWizardModal } from "../src/features/assessments/activity-wizard-modal";
import { AiGenerateDialog } from "../src/features/assessments/ai-generate-dialog";
import { ExamEditor } from "../src/features/assessments/exam-editor";
import { XuexitongDialog } from "../src/features/assessments/xuexitong-dialog";
import { KnowledgePointPicker } from "../src/features/curriculum/knowledge-point-picker";
import { QuestionDialog } from "../src/features/questions/editor-dialog";
import { stripInlineMarkdown, toPlainPromptText } from "../src/features/questions/question-markdown";
import { formatCreatedAtTitle, Questions } from "../src/features/questions/questions-page";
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

describe("Round 5 UX polish — Question bank 1280px widths/tooltip/time, New Question defaults, ActivityWizardModal", () => {
  it("tightens 1280px right columns, left-aligns prompt tooltip (align=start), and formats created_at title as YYYY-MM-DD HH:mm:ss", async () => {
    expect(formatCreatedAtTitle("2026-12-08T02:50:26Z", "Asia/Shanghai")).toBe("2026-12-08 10:50:26");
    expect(formatCreatedAtTitle("2026-12-08T16:00:00Z", "Asia/Shanghai")).toBe("2026-12-09 00:00:00");
    expect(formatCreatedAtTitle(null)).toBeUndefined();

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
              id: "q-r5-1",
              title: "变量命名规则",
              prompt_preview: "下列哪个变量名符合 Python 命名规范？",
              prompt_plain: "下列哪个变量名符合 Python 命名规范？\n请选出唯一正确的选项。",
              kind: "single_choice",
              status: "ready",
              source_type: "ai_generated",
              created_at: "2026-12-08T02:50:26Z",
              chapter_ids: [1],
              knowledge_point_titles: ["变量命名"],
            },
          ],
        });
      }
      return json({});
    });

    const user = userEvent.setup();
    render(<Questions courseId={9} status="all" onStatusChange={() => {}} clearPoint={() => {}} />);

    const table = await screen.findByRole("table");
    const headers = within(table).getAllByRole("columnheader");
    const usageHeader = headers.find((th) => th.textContent?.includes("用途与占用"))!;
    const actionHeader = headers.find((th) => th.textContent?.includes("操作"))!;
    expect(usageHeader.className).toContain("w-[136px]");
    expect(usageHeader.className).toContain("2xl:w-[176px]");
    expect(actionHeader.className).toContain("w-[132px]");
    expect(actionHeader.className).toContain("2xl:w-[168px]");

    // Timestamp hover title uses YYYY-MM-DD HH:mm:ss without AM/PM
    const createdMeta = within(table).getByText(/第一章 · 生成于/);
    const titleAttr = createdMeta.getAttribute("title") ?? "";
    expect(titleAttr).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(titleAttr).not.toMatch(/AM|PM|\//i);

    // Stem preview TooltipContent aligns to start so it never overflows left sidebar
    const preview = table.querySelector<HTMLElement>('[data-slot="question-prompt-preview"]')!;
    await user.hover(preview);
    const tooltip = await screen.findByText(/请选出唯一正确的选项/, {
      selector: '[data-slot="tooltip-content"]',
    });
    expect(tooltip).toBeVisible();
    expect(tooltip).toHaveAttribute("data-align", "start");
  });

  it("opens 新建题目 with default ready status, 4 A-D options, concise 通用编程题 label, while preserving AI draft editing", async () => {
    vi.spyOn(api, "get").mockResolvedValue({ page: 1, total: 0, items: [] });
    const post = vi.spyOn(api, "post").mockResolvedValue({});

    function CreateHost() {
      const editor = useQuestionEditor(1, () => {});
      return (
        <>
          <button type="button" onClick={() => editor.edit(null)}>
            新建题目入口
          </button>
          <button
            type="button"
            onClick={() =>
              editor.edit({
                ...baseQuestion,
                id: "q-ai-draft",
                source_type: "ai_generated",
                status: "draft",
              })
            }
          >
            编辑AI草稿
          </button>
          <QuestionDialog
            editor={editor}
            courseId={1}
            course={{ data: { chapters: [{ id: 1, title: "第一章", order_index: 1, owner_id: 1 }] } }}
            materials={{ data: [] }}
          />
        </>
      );
    }

    const user = userEvent.setup();
    render(<CreateHost />);

    // Open New Question dialog
    await user.click(screen.getByRole("button", { name: "新建题目入口" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "新建题目" })).toBeVisible();
    expect(within(dialog).queryByText("新增题目")).not.toBeInTheDocument();

    // Default status is ready (可用)
    expect(within(dialog).getByLabelText("状态")).toHaveTextContent("可用");

    // Default single_choice initializes 4 options A/B/C/D
    for (const idx of [1, 2, 3, 4]) {
      expect(within(dialog).getByLabelText(`选项${idx}`)).toBeVisible();
    }
    expect(within(dialog).getByText("A")).toBeVisible();
    expect(within(dialog).getByText("B")).toBeVisible();
    expect(within(dialog).getByText("C")).toBeVisible();
    expect(within(dialog).getByText("D")).toBeVisible();

    // Fill minimal single_choice and submit -> sends status: "ready"
    await user.type(within(dialog).getByLabelText("题干"), "Python 列表用什么括号表示？");
    await user.type(within(dialog).getByLabelText("选项1"), "方括号");
    await user.type(within(dialog).getByLabelText("选项2"), "花括号");
    await user.type(within(dialog).getByLabelText("选项3"), "圆括号");
    await user.type(within(dialog).getByLabelText("选项4"), "尖括号");
    await user.click(within(dialog).getByLabelText("选项1为正确答案"));
    await user.click(within(dialog).getByRole("button", { name: "保存题目" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining("/teacher/courses/1/questions"),
      expect.objectContaining({
        status: "ready",
        source_type: "imported",
        kind: "single_choice",
        options: ["方括号", "花括号", "圆括号", "尖括号"],
        answer: "方括号",
      }),
    );

    // Re-open New Question and switch to Python coding -> concise 通用编程题 option
    await user.click(screen.getByRole("button", { name: "新建题目入口" }));
    const dialog2 = screen.getByRole("dialog");
    await user.click(within(dialog2).getByLabelText("题型"));
    await user.click(await screen.findByRole("option", { name: "编程题" }));
    const codingTypeCombo = within(dialog2).getByLabelText("编程形式");
    expect(codingTypeCombo).toHaveTextContent("通用编程题");
    expect(codingTypeCombo.textContent).not.toContain("未细分（通用编程题）");
    await user.click(within(dialog2).getByRole("button", { name: "取消" }));

    // Editing an existing AI draft preserves draft status
    await user.click(screen.getByRole("button", { name: "编辑AI草稿" }));
    const draftDialog = screen.getByRole("dialog");
    expect(within(draftDialog).getByLabelText("状态")).toHaveTextContent("待审核");
  });

  it("merges duplicate amber alerts into one calm card, numbers step 3, aligns step 2 wording, and drops X from cancel in ActivityWizardModal", async () => {
    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/activity-assembly/inventory")) {
        return json({
          chapter_id: 1,
          chapter_title: "第一章",
          category: "objective_practice",
          difficulty: "all",
          total_ready: 3,
          total_draft: 2,
          untagged_ready: 0,
          untagged_draft: 0,
          ready_by_slot: { single_choice: 3 },
          draft_by_slot: { single_choice: 2 },
          untagged_ready_by_slot: {},
          untagged_draft_by_slot: {},
          points: [
            {
              id: 11,
              title: "变量定义",
              section: "1.1",
              ready_total: 2,
              draft_total: 1,
              ready_by_slot: { single_choice: 2 },
              draft_by_slot: { single_choice: 1 },
            },
            {
              id: 12,
              title: "数据类型",
              section: "1.2",
              ready_total: 1,
              draft_total: 1,
              ready_by_slot: { single_choice: 1 },
              draft_by_slot: { single_choice: 1 },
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
            usage: "both",
            usages: [],
            used_in_assessment: false,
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
            usage: "both",
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
          {
            id: "q3",
            title: "题三",
            kind: "single_choice",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [12],
            has_samples: false,
            prompt_preview: "题干 3",
            difficulty: "易",
            usage: "both",
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
        ]);
      }
      if (url.pathname.endsWith("/activity-assembly/preview")) {
        return json({
          ok: false,
          total_shortage: 7,
          questions: [],
          goal_rows: [
            { knowledge_point_id: 11, available_ready: 2, required_total: 1, reserve: 4, shortage: 3, by_kind_shortages: {} },
            { knowledge_point_id: 12, available_ready: 1, required_total: 1, reserve: 4, shortage: 4, by_kind_shortages: {} },
          ],
        });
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
        initialKind="objective"
        onOpenChange={() => {}}
        onSaved={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    await screen.findByRole("button", { name: "按现有题池发布" });

    // Strictly ONE alert card in Step 1 (no stacked duplicate footer alert) & calm submit button (no bg-amber-600)
    const step1Alerts = within(dialog).getAllByRole("alert");
    expect(step1Alerts).toHaveLength(1);
    expect(step1Alerts[0]).toHaveTextContent(/按当前配额还缺 7 道题/);
    expect(step1Alerts[0]).toHaveTextContent(/所有知识点均满足基础题数，部分知识点补充池不足/);
    const publishBtn = within(dialog).getByRole("button", { name: "按现有题池发布" });
    expect(publishBtn.className).not.toContain("bg-amber-600");

    // Step 3 carries number "3. 审校本章草稿" and Step 2 matches DialogDescription in both goals & fixed modes
    expect(within(dialog).getByRole("button", { name: /3\. 审校本章草稿/ })).toBeVisible();
    expect(within(dialog).getByRole("button", { name: /2\. 抽题核验/ })).toBeVisible();
    expect(within(dialog).getByText(/按「1\. 规则与配额」「2\. 抽题核验」「3\. 审校本章草稿」/)).toBeVisible();

    // Cancel button has no redundant X icon inside
    const cancelBtn = within(dialog).getByRole("button", { name: "取消" });
    expect(cancelBtn.querySelector("svg")).toBeNull();

    // Step 2 also shows strictly ONE alert card (no duplicate footer alert)
    await user.click(within(dialog).getByRole("button", { name: /2\. 抽题核验/ }));
    await waitFor(() => expect(within(dialog).getByText(/动态抽题核验：/)).toBeVisible());
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);

    // Switching to fixed mode updates DialogDescription to match "2. 题单预览与换题"
    await user.click(within(dialog).getByRole("button", { name: /1\. 规则与配额/ }));
    await user.click(within(dialog).getByRole("button", { name: /固定题单练习/ }));
    expect(within(dialog).getByRole("button", { name: /2\. 题单预览与换题/ })).toBeVisible();
    expect(within(dialog).getByText(/按「1\. 规则与配额」「2\. 题单预览与换题」「3\. 审校本章草稿」/)).toBeVisible();
  });

  it("enforces single-layer scroll and replaces engineering jargon with natural teaching copy in ActivityWizardModal", async () => {
    const manyPoints = Array.from({ length: 10 }, (_, idx) => ({
      id: 101 + idx,
      title: `核心知识点 ${idx + 1}`,
      section: `1.${idx + 1}`,
      ready_total: idx === 0 ? 1 : 2,
      draft_total: idx === 0 ? 1 : 0,
      ready_by_slot: { single_choice: idx === 0 ? 1 : 2 },
      draft_by_slot: idx === 0 ? { single_choice: 1 } : {},
    }));

    vi.stubGlobal("fetch", async (path: string) => {
      const url = new URL(path, location.origin);
      if (url.pathname.endsWith("/activity-assembly/inventory")) {
        return json({
          chapter_id: 1,
          chapter_title: "第一章",
          category: "objective_practice",
          difficulty: "all",
          total_ready: 19,
          total_draft: 1,
          untagged_ready: 0,
          untagged_draft: 0,
          excluded_conflict_count: 2,
          ready_by_slot: { single_choice: 19 },
          draft_by_slot: { single_choice: 1 },
          untagged_ready_by_slot: {},
          untagged_draft_by_slot: {},
          points: manyPoints,
          existing_activities: [],
        });
      }
      if (url.pathname.endsWith("/question-candidates")) {
        return json([
          {
            id: "q-ok-1",
            title: "可用单选题一",
            kind: "single_choice",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [101],
            has_samples: false,
            prompt_preview: "题干一",
            difficulty: "易",
            usage: "both",
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
          {
            id: "q-conflict-1",
            title: "章测已用单选",
            kind: "single_choice",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [101],
            has_samples: false,
            prompt_preview: "已在测验中",
            difficulty: "中",
            usage: "both",
            usages: [],
            used_in_assessment: true,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
          {
            id: "q-assess-only",
            title: "测验专用判断",
            kind: "boolean",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [102],
            has_samples: false,
            prompt_preview: "仅测验",
            difficulty: "易",
            usage: "assessment",
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
          {
            id: "q-python-1",
            title: "编程题示例",
            kind: "python",
            status: "ready",
            owner_id: 1,
            knowledge_point_ids: [102],
            has_samples: true,
            prompt_preview: "写一段代码",
            difficulty: "中",
            usage: "both",
            usages: [],
            used_in_assessment: false,
            used_in_practice: false,
            used_in_inserted_page: false,
          },
        ]);
      }
      if (url.pathname.endsWith("/activity-assembly/preview")) {
        return json({
          ok: false,
          mode: "goals",
          total_shortage: 31,
          questions: [],
          goal_rows: manyPoints.map((pt) => ({
            knowledge_point_id: pt.id,
            title: pt.title,
            available_ready: pt.ready_total,
            required_total: 1,
            reserve: 4,
            shortage: Math.max(0, 5 - pt.ready_total),
            by_kind_shortages: {},
          })),
        });
      }
      if (url.pathname.endsWith("/activity-assembly/drafts")) {
        return json({
          chapter_id: 1,
          category: "objective_practice",
          total: 1,
          items: [
            {
              id: "d-1",
              title: "待审客观草稿",
              kind: "single_choice",
              slot: "single_choice",
              coding_type: "",
              difficulty: "易",
              usage: "both",
              has_samples: false,
              prompt_preview: "草稿题干",
              knowledge_point_ids: [101],
              knowledge_point_titles: ["核心知识点 1"],
              can_approve: true,
            },
          ],
        });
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
        initialKind="objective"
        onOpenChange={() => {}}
        onSaved={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    await screen.findByRole("button", { name: "按现有题池发布" });

    // Header & Footer stay fixed (shrink-0), while a single middle scroll container owns overflow-y-auto
    const header = dialog.querySelector('[data-slot="dialog-header"]') as HTMLElement;
    const footer = dialog.querySelector('[data-slot="dialog-footer"]') as HTMLElement;
    const scrollBody = dialog.querySelector('[data-slot="wizard-scroll-body"]') as HTMLElement;
    expect(header.className).toContain("shrink-0");
    expect(footer.className).toContain("shrink-0");
    expect(scrollBody.className).toContain("flex-1");
    expect(scrollBody.className).toContain("min-h-0");
    expect(scrollBody.className).toContain("overflow-y-auto");
    expect(dialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);

    const assertNoJargon = () => {
      const text = dialog.textContent ?? "";
      for (const term of ["互斥", "不符题", "降级", "兜底", "扣减", "槽位", "通过入池"]) {
        expect(text).not.toContain(term);
      }
    };

    // Step 1 goals mode: natural avoided summary & per-KP explanation with zero expandable details list
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent(/已自动避开 3 道（已用于本章测验\/随堂或用途不适用）/);
    expect(within(dialog).getByText(/另避开 1 题（已用于本章测验\/随堂，自动避开重复）/)).toBeVisible();
    expect(within(dialog).getByText(/另避开 2 题（用途或题型不适用）/)).toBeVisible();
    expect(dialog.querySelector("details")).toBeNull();
    expect(within(dialog).queryByText(/查看已自动避开/)).not.toBeInTheDocument();
    assertNoJargon();

    // Opening BatchAiFillPanel inside Step 1 keeps strictly ONE overflow-y-auto container
    await user.click(within(dialog).getByRole("button", { name: "AI 批量补题" }));
    expect(dialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "收起" }));

    // Step 2 goals verification: keeps single scroll container & per-KP avoided count
    await user.click(within(dialog).getByRole("button", { name: /2\. 抽题核验/ }));
    await waitFor(() => expect(within(dialog).getByText(/动态抽题核验：/)).toBeVisible());
    expect(within(dialog).getByText("另避开 1 题")).toBeVisible();
    expect(dialog.querySelector("details")).toBeNull();
    expect(dialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);
    assertNoJargon();

    // Step 1 & Step 2 fixed mode: KP chips and candidate pool have zero nested scroll and zero avoided details list
    await user.click(within(dialog).getByRole("button", { name: /1\. 规则与配额/ }));
    await user.click(within(dialog).getByRole("button", { name: /固定题单练习/ }));
    expect(dialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: /手动选题/ }));
    expect(dialog.querySelector("details")).toBeNull();
    expect(within(dialog).queryByText(/查看已自动避开/)).not.toBeInTheDocument();
    expect(dialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);
    assertNoJargon();

    // Step 3 embedded draft review: zero nested scroll & natural "通过审核" button wording
    await user.click(within(dialog).getByRole("button", { name: /3\. 审校本章草稿/ }));
    expect(await within(dialog).findByText("待审客观草稿")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "通过 待审客观草稿" })).toHaveTextContent("通过审核");
    expect(dialog.querySelectorAll('[class*="overflow-y-auto"]')).toHaveLength(1);
    assertNoJargon();
  });

  it("switches to calm loading banner during AI batch fill, defers draft review until completion, and reopens review with toast in ActivityWizardModal", async () => {
    vi.useFakeTimers();
    try {
      let jobPhase: "idle" | "running" | "done" = "idle";
      let totalDraft = 1;
      const savedPayloads: Record<string, unknown>[] = [];

      vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
        const url = new URL(path, location.origin);
        if (url.pathname.endsWith("/course-studio/jobs")) {
          if (jobPhase === "idle") return json({ jobs: [] });
          return json({
            jobs: [
              {
                id: "job-fill-ch1",
                course_instance_id: 9,
                kind: "exercises_generate",
                scope_key: "chapter:1:exercises",
                status: jobPhase === "running" ? "running" : "done",
                progress: { done: jobPhase === "running" ? 1 : 2, total: 2, message: "正在生成题目…" },
                result: jobPhase === "done" ? { chapter_id: 1, created: 4, skipped: 0 } : null,
                error: "",
                cancel_requested: false,
                started_at: "2026-12-11T00:00:00Z",
                finished_at: jobPhase === "done" ? "2026-12-11T00:01:00Z" : null,
                created_at: "2026-12-11T00:00:00Z",
                updated_at: "2026-12-11T00:01:00Z",
              },
            ],
          });
        }
        if (url.pathname.endsWith("/activity-assembly/inventory")) {
          return json({
            chapter_id: 1,
            chapter_title: "第一章",
            category: "objective_practice",
            difficulty: "all",
            total_ready: 0,
            total_draft: totalDraft,
            untagged_ready: 0,
            untagged_draft: 0,
            ready_by_slot: {},
            draft_by_slot: { single_choice: totalDraft },
            untagged_ready_by_slot: {},
            untagged_draft_by_slot: {},
            points: [
              {
                id: 11,
                title: "变量定义",
                section: "1.1",
                ready_total: 0,
                draft_total: totalDraft,
                ready_by_slot: {},
                draft_by_slot: { single_choice: totalDraft },
              },
            ],
            existing_activities: [],
          });
        }
        if (url.pathname.endsWith("/question-candidates")) return json([]);
        if (url.pathname.endsWith("/exercises/generate") && init?.method === "POST") {
          jobPhase = "running";
          totalDraft = 2;
          return json({ id: "job-fill-ch1", status: "queued" });
        }
        if (url.pathname.endsWith("/teacher/courses/9/activities") && init?.method === "POST") {
          savedPayloads.push(JSON.parse(String(init.body)));
          return json({ ok: true });
        }
        return json({});
      });

      render(
        <ActivityWizardModal
          open
          courseId={9}
          chapterId={1}
          initialKind="objective"
          onOpenChange={() => {}}
          onSaved={() => {}}
        />,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      const dialog = screen.getByRole("dialog");
      // Before any running fill job, historical draft review is immediately open
      expect(within(dialog).getByRole("button", { name: "审校草稿 (1)" })).toBeEnabled();
      const step3Btn = within(dialog).getByRole("button", { name: /3\. 审校本章草稿/ });
      expect(step3Btn).toBeEnabled();

      // Open BatchAiFillPanel and submit AI batch fill
      fireEvent.click(within(dialog).getByRole("button", { name: "AI 批量补题" }));
      expect(within(dialog).getByText("知识点练习 · 按缺口知识点 + 题型比例")).toBeVisible();
      fireEvent.click(within(dialog).getByRole("button", { name: /按知识点与比例生成/ }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      // BatchAiFillPanel auto-collapses; destructive warning switches to calm info loading banner
      expect(within(dialog).queryByText("知识点练习 · 按缺口知识点 + 题型比例")).not.toBeInTheDocument();
      const runningAlerts = within(dialog).getAllByRole("alert");
      expect(runningAlerts).toHaveLength(1);
      expect(runningAlerts[0].className).not.toContain("destructive");
      expect(runningAlerts[0]).toHaveTextContent(/AI 正在后台批量补题中（1 个任务进行中/);
      expect(runningAlerts[0]).toHaveTextContent(/现在可先保存草稿稍后再回来看，或在顶部「待处理」查看进度/);
      expect(runningAlerts[0].querySelector(".animate-spin")).not.toBeNull();

      // Fill button is disabled; draft review CTA & Step 3 are deferred while running
      expect(within(runningAlerts[0]).getByRole("button", { name: "补题进行中…" })).toBeDisabled();
      expect(within(runningAlerts[0]).getByRole("button", { name: "保存草稿" })).toBeEnabled();
      expect(within(dialog).queryByRole("button", { name: /审校草稿/ })).not.toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: /3\. 审校本章草稿/ })).toBeDisabled();
      expect(within(dialog).getByRole("button", { name: /3\. 审校本章草稿/ })).toHaveAttribute(
        "title",
        "补题任务进行中，待全部完成后统一审校",
      );

      // Complete the running job -> next poll transitions running -> done, refreshes drafts, shows toast & reopens review
      jobPhase = "done";
      totalDraft = 5;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });

      expect(screen.getByText("AI 批量补题已全部完成，现可统一审校草稿")).toBeVisible();
      expect(within(dialog).getByRole("button", { name: "审校草稿 (5)" })).toBeEnabled();
      expect(within(dialog).getByRole("button", { name: /3\. 审校本章草稿/ })).toBeEnabled();
      expect(savedPayloads).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
