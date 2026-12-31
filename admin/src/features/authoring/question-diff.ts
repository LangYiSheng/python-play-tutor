import { readOrders } from "@/features/questions/code-order";
import type { CompareKeyV2, OrderKeyV2 } from "@/features/questions/casebook";
import type { AuthoringQuestion } from "@/lib/authoring-api";
import { readReferenceSolution } from "../../../../shared/codingQuestions";
import {
  displayProbe, displayReturn, goalText, inputHint, isStructuredV2, type InputReceipt, type Probe,
} from "../../../../shared/structuredQuestions";
import { answerValues, explanationOf } from "./question";
import { questionStem, splitPrompt } from "./question-markdown";
import { lineDiff, type Line } from "./revision-diff";

const sections = [
  "题目名称", "难度", "题干", "输入要求", "初始代码", "代码块", "程序 A", "程序 B", "程序代码", "标准程序",
  "公开样例", "选项", "参考答案", "解析", "提示",
] as const;
type Section = (typeof sections)[number];
const letter = (index: number) => String.fromCharCode(65 + index);
const choices = (q: AuthoringQuestion) => q.kind === "boolean" ? ["正确", "错误"] : q.options ?? [];
export function choiceKey(q: AuthoringQuestion) {
  const options = choices(q);
  const values = answerValues(q.answer);
  return options.map((choice, i) => values.some(a => a === choice || (!options.includes(a) && a === letter(i)))
    ? letter(i) : "").filter(Boolean);
}
const lines = (text: string, code: boolean, label?: string): Line[] =>
  text.replace(/\r\n?/g, "\n").split("\n").map((text, i) => ({ text, code, label: i ? undefined : label || undefined }));

// Compare teacher-facing fields, never raw payloads. In particular a fresh
// verification receipt or opaque block ID is not a change to the question.
function fields(q: AuthoringQuestion) {
  const groups = new Map<Section, Map<string, Line[]>>();
  function add(section: Section, text?: string, mode: "text" | "markdown" | "code" = "text", label = "") {
    if (!text) return;
    const group = groups.get(section) ?? new Map<string, Line[]>();
    const rows = mode === "markdown"
      ? splitPrompt(text).flatMap((block, i) => lines(block.text, block.kind === "code", i ? undefined : label))
      : lines(text, mode === "code", label);
    if (rows.length) group.set(label, rows);
    groups.set(section, group);
  }
  if (q.title && !q.prompt?.startsWith(q.title)) add("题目名称", q.title);
  if (typeof q.source?.difficulty === "string") add("难度", q.source.difficulty);
  add("题干", questionStem(q.prompt || q.title, q.starter_code), "markdown");
  add("初始代码", q.starter_code, "code");
  const example = (i: number, input: string, output: string) => {
    add("公开样例", input || "（无输入）", "code", "输入 " + (i + 1));
    add("公开样例", output || "（无输出）", "code", "输出 " + (i + 1));
  };
  q.samples?.forEach((sample, i) => example(i, sample.input, sample.expected_output ?? sample.output ?? ""));
  const s = q.structure;
  if (s && "input" in s) {
    const parameter = "parameter" in s ? s.parameter : "";
    add("输入要求", s.input.type === "stdin" ? "标准输入输出" :
      (parameter ? "输入变量 " + parameter + " · " : "") + inputHint(s.input));
    if ("setup" in s) add("初始代码", s.setup, "code");
  }

  if (s && "blocks" in s) {
    s.blocks.forEach((block, i) => add("代码块", block.code, "code", String(i + 1)));
    const key = q.answer as OrderKeyV2 | null;
    const orders = key?.reference_order ? [key.reference_order] : readOrders(q.answer);
    const orderLines = orders.map(order => order.map(id => {
      const index = s.blocks.findIndex(block => block.id === id);
      const level = key?.reference_indents?.[id];
      return (index < 0 ? "?" : index + 1) + (level ? "（缩进 " + level + " 级）" : "");
    }).join(" → "));
    add("参考答案", orderLines.join("\n"));
    if (isStructuredV2(s)) {
      s.tests.forEach(({ input, expected }, i) => example(i,
        s.input.type === "stdin" ? String(input) : displayProbe(input, s.input),
        s.input.type === "stdin" ? String(expected) : displayReturn(expected)));
    }
  } else if (s && "programs" in s) {
    add("程序 A", s.programs.A, "code");
    add("程序 B", s.programs.B, "code");
    const key = q.answer as CompareKeyV2 | null;
    if (key?.program) add("参考答案", "程序 " + key.program);
    if (key?.example) {
      const { input, A, B } = key.example;
      add("参考答案", displayProbe(input, s.input), "code", "反例");
      if (A !== undefined) add("参考答案", displayReturn(A), "code", "A 返回");
      if (B !== undefined) add("参考答案", displayReturn(B), "code", "B 返回");
    }
  } else if (s && "goal" in s) {
    add("输入要求", goalText(s.goal), "text", "目标");
    add("程序代码", s.code, "code");
    if (s.goal.type === "bug") add("标准程序", s.goal.reference, "code");
    const key = q.answer as { witness?: Probe; observed?: InputReceipt["observation"] } | null;
    if (key?.witness !== undefined) add("参考答案", displayProbe(key.witness, s.input), "code", "输入");
    const observation = key?.observed;
    if (observation) {
      add("参考答案", "actual" in observation ? displayReturn(observation.actual) : observation.error_type,
        "code", "actual" in observation ? "运行结果" : "异常");
      if (observation.reference !== undefined) add("参考答案", displayReturn(observation.reference), "code", "正确结果");
    }
  } else if (q.kind === "python") {
    add("参考答案", readReferenceSolution(q.answer), "code");
  } else {
    const options = choices(q);
    options.forEach((choice, i) => add("选项", choice, "text", letter(i)));
    const answers = answerValues(q.answer).map(answer => {
      if (q.kind === "boolean") return answer;
      const exact = options.indexOf(answer);
      const i = exact >= 0 ? exact : options.findIndex((_, index) => letter(index) === answer);
      return i < 0 ? answer : options[i].length > 24 || options[i].includes("\n") ? letter(i) : letter(i) + " · " + options[i];
    });
    add("参考答案", answers.join("\n"));
  }
  add("解析", explanationOf(q), "markdown");
  q.hints?.forEach((hint, i) => add("提示", hint, "markdown", String(i + 1)));
  return groups;
}

export function questionDiff(before: AuthoringQuestion, after: AuthoringQuestion) {
  const left = fields(before), right = fields(after);
  return sections.flatMap(title => {
    const a = left.get(title), b = right.get(title);
    const labels = new Set([...(a?.keys() ?? []), ...(b?.keys() ?? [])]);
    const groups = [...labels].map(label => ({ label, rows: lineDiff(a?.get(label) ?? [], b?.get(label) ?? []) }));
    const rows = groups.flatMap(group => group.rows);
    if (!rows.length || ((title === "题目名称" || title === "难度") && rows.every(row => row.action === "same"))) {
      return [];
    }
    return [{ title, rows, groups }];
  });
}
