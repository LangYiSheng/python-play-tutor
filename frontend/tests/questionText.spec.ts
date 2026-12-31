import { mount } from "@vue/test-utils";
import { createPinia } from "pinia";
import { describe, expect, it } from "vitest";
import QuestionText from "../src/features/practice/QuestionText.vue";
import PracticeQuestionCard from "../src/features/practice/PracticeQuestionCard.vue";
import InlineExerciseCard from "../src/features/learning/InlineExerciseCard.vue";
import { plainQuestionTitle, questionBody, sourceExcerpt } from "../src/features/practice/questionText";

const python = 'a = int(input())\nb = int(input())\nc = int(input())\navg = (a + b + c) / 3\nprint(f"平均票数：{avg:.1f}")';
const branch = 'if x > 0:\n    print("大于零")\nelse:\n    print("不大于零")';
const text = "**本题**考查 `print`。\n\n- 第一步\n- 第二步\n\n~~~python\n" + branch + "\n~~~";

describe("student question content", () => {
  it("keeps outline titles readable and resolves selected text back to the exact source", () => {
    expect(plainQuestionTitle("用 **循环** 调用 `print`")).toBe("用 循环 调用 print");
    const source = "为何 **空列表** 调用 `pop()` 会报错？";
    expect(sourceExcerpt(source, "为何 空列表 调用 pop() 会报错")).toBe(source.slice(0, -1));
    expect(sourceExcerpt(source, "空列表")).toBe("空列表");
    expect(sourceExcerpt(source, "外部内容")).toBe("");
  });

  it("renders authored Markdown, retaining code, Markdown tables, blanks and Python names", () => {
    const card = mount(QuestionText, { props: { text: text + "\n\n|变量|值|\n|---|---|\n|x|3|\n\n____\n\n__init__" } });
    expect(card.get("strong").text()).toBe("本题");
    expect(card.findAll("li")).toHaveLength(2);
    expect(card.get("p code").text()).toBe("print");
    expect(card.get("pre .py-keyword").text()).toBe("if");
    expect(card.get("pre code").text()).toBe(branch);
    expect(card.get("td").text()).toBe("x");
    expect(card.text()).toContain("____");
    expect(card.text()).toContain("__init__");
    card.unmount();
  });

  it("keeps multiple legacy snippets distinct and preserves the original source", () => {
    const prompt = "程序一：\n" + branch + "\n\n程序二：\n" + python + "\n\n选择 **正确** 的输出。";
    const card = mount(QuestionText, { props: { text: prompt } });
    expect(card.findAll("pre code").map(el => el.text())).toEqual([branch, python]);
    expect(card.get("strong").text()).toBe("正确");
    expect(questionBody({title: "题目", prompt: "题目\r\n\r\n    print(x)"})).toBe("    print(x)");
    card.unmount();
  });

  it("keeps operators, indentation, blank output lines and prose distinct", async () => {
    const text = "x = 3 时，**判断** a*b*c 与 2**3**2 的大小。\nprint('结果：') # 注意！";
    const card = mount(QuestionText, { props: { text } });
    expect(card.get("p").text()).toBe("x = 3 时，判断 a*b*c 与 2**3**2 的大小。");
    expect(card.get("strong").text()).toBe("判断");
    expect(card.get("pre code").text()).toBe("print('结果：') # 注意！");
    const output = "  第一行    空格\n\n    第二行 <b>  ";
    await card.setProps({ choice: true, text: output });
    expect(card.get("pre code").element.textContent).toBe(output);
    expect(card.find("b").exists()).toBe(false);
    card.unmount();
  });

  it("keeps HTML, link targets, Python strings and comments inert", () => {
    const injection = '<img src="/pixel" onerror="bad()"><script>bad()</script>';
    const source = 'print(\'' + injection + '\') # ' + injection;
    const card = mount(QuestionText, { props: { text: injection + "\n\n[跳转](https://example.org/) ![图](/pixel)\n\n" + source } });
    expect(card.find("img,script,a,iframe,style").exists()).toBe(false);
    expect(card.get("pre code").text()).toBe(source);
    card.unmount();
  });

  it.each(["single_choice", "multiple_choice"] as const)("displays rather than rewrites %s answers", async kind => {
    const option = "**选项**\n" + python;
    const question = { id: "q", title: "计算 `avg`", kind, prompt: text, options: [option, "第一行\n第二行"], samples: [] };
    const card = mount(PracticeQuestionCard, { props: { question, index: 0, answer: null, code: "" } });
    expect(card.get("h3 code").text()).toBe("avg");
    expect(card.get(".choice-text pre").text()).toBe(python);
    expect(card.get(".choice-text strong").text()).toBe("选项");
    expect(card.findAll(".choice-text")[1]!.get("pre code").text()).toBe("第一行\n第二行");
    await card.get("input").setValue(true);
    expect(card.emitted("update:answer")).toEqual([[kind === "multiple_choice" ? [option] : option]]);
    await card.setProps({ readOnly: true });
    expect(card.get("input").attributes("disabled")).toBeDefined();
    card.unmount();
  });

  it("uses the same renderer for classroom quizzes, including hints and authorized feedback", () => {
    const card = mount(InlineExerciseCard, { global: { plugins: [createPinia()] }, props: {
      materialId: 1, classroomId: 1, chapterId: 1, page: {
        id: 72, after_page_no: 3, sort_order: 1, block_type: "exercise", title: "小测",
        knowledge_point_id: 1, knowledge_point_title: "顺序结构", review_page_no: 3,
        questions: [{
          id: "qa", kind: "single_choice", title: "计算 `avg`", prompt: text, options: [python, branch],
          hints: ["注意 **除法**"], attempt_count: 1, ever_correct: true,
          latest_attempt: { id: "a", attempt_no: 1, is_first_attempt: true, answer: python, is_correct: true,
            status: "accepted", created_at: "", feedback: { status: "accepted", detail: "", explanation: "平均值保留 **一位** 小数" } },
        }],
        progress: { total_questions: 1, answered_questions: 1, correct_questions: 1, completed: true, all_correct: true, has_wrong: false },
      },
    } });
    expect(card.get(".inline-question-prompt pre").text()).toBe(branch);
    expect(card.get(".answer-option pre").text()).toBe(python);
    expect(card.get(".question-hint strong").text()).toBe("除法");
    expect(card.get(".inline-feedback-explanation strong").text()).toBe("一位");
    card.unmount();
  });
});
