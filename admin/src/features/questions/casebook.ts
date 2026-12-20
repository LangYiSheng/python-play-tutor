import { newId } from "@/lib/id";
import type { Question } from "@/lib/types";
import {
  type InputGoal, type InputReceipt, displayProbe, isReturnValue, isStructuredV2, parseProbe,
  type CodeBlock, type ComparisonInput, type ComparisonOutputs, type Probe,
  flatIndents, type Indents, type PublicTest, type ReturnValue, type StructuredV2,
} from "../../../../shared/structuredQuestions";
import { comparisonDraft, inputSpec, type ComparisonDraft, type InputBounds } from "./code-compare";
import { orderDraft, type OrderDraft } from "./code-order";

export interface CaseRow { id: string; input: string; expected: string }
type Check = Pick<PublicTest, "input" | "expected">;
export interface CompareKeyV2 {
  program: "A" | "B";
  example: { input: Probe } & Partial<ComparisonOutputs>;
}
export interface OrderKeyV2 { reference_order: string[]; reference_indents?: Indents }
interface InputKey { witness: Probe; observed?: InputReceipt["observation"] }
type Key = CompareKeyV2 | OrderKeyV2 | InputKey;
export interface Verification {
  answer: Key & { verification: string };
  rows?: ({ actual: ReturnValue } | ComparisonOutputs)[];
}
interface CasebookBase {
  setup?: string;
  domain: InputBounds;
  savedSpec?: ComparisonInput;
  verification?: Verification;
}
export interface OrderCasebook extends CasebookBase {
  kind: "code_order";
  tests: CaseRow[];
  mode: "body" | "module" | "stdio";
  parameter: string;
  blocks: CodeBlock[];
  initial: string[];
  indents?: Indents;
  missingReference?: boolean;
}
export interface CompareCasebook extends CasebookBase {
  kind: "code_compare";
  parameter?: string;
  programs: { A: string; B: string };
  program: "A" | "B" | "";
  example: string;
}
export interface InputCasebook extends CasebookBase {
  kind: "code_input"; setup: string; parameter: string; code: string;
  mode: InputGoal["type"]; target: string; error: Extract<InputGoal, { type: "exception" }>["error_type"];
  reference: string; witness: string;
}
export type Casebook = OrderCasebook | CompareCasebook | InputCasebook;
export type CasebookKind = Casebook["kind"];

export const newCase = (): CaseRow => ({ id: newId("t"), input: "", expected: "" });

function domain(spec: ComparisonInput): InputBounds {
  return {
    type: spec.type, min: String(spec.min ?? -10000), max: String(spec.max ?? 10000),
    minLength: String(spec.min_length ?? 0), maxLength: String(spec.max_length ?? (spec.type === "string" ? 100 : 20)),
  };
}

function restoreCase(item: Check, structure: StructuredV2, id = newId("t")): CaseRow {
  const spec = structure.input;
  if (spec.type === "stdin") return { id, input: String(item.input), expected: String(item.expected) };
  return { id, input: displayProbe(item.input, spec), expected: JSON.stringify(item.expected) };
}

/** A legacy example is a private witness. Never promote it to the public tests. */
export function upgradeOrder(order: OrderDraft, mode: OrderCasebook["mode"] = "stdio"): OrderCasebook {
  return {
    kind: "code_order", blocks: order.blocks, initial: order.initial, mode, parameter: "x",
    domain: domain({ type: "integer" }), tests: Array.from({ length: 3 }, newCase),
  };
}

export function upgradeComparison(draft: ComparisonDraft): CompareCasebook {
  return {
    kind: "code_compare", programs: { A: draft.A, B: draft.B }, program: draft.program,
    domain: {
      type: draft.type, min: draft.min, max: draft.max, minLength: draft.minLength, maxLength: draft.maxLength,
    },
    example: draft.example,
  };
}

export function readCasebook(kind: CasebookKind, q?: Question | null): Casebook | undefined {
  if (kind === "code_input" && q?.kind !== kind) return {
    kind, setup: "", parameter: "x", domain: domain({type: "integer", min: -10, max: 10}),
    mode: "target", code: "", target: "", error: "ZeroDivisionError", reference: "", witness: "",
  };
  if (q?.kind !== kind) return kind === "code_order" ? upgradeOrder(orderDraft(), "body") : upgradeComparison(comparisonDraft());
  const structure = q.structure;
  if (!isStructuredV2(structure)) return undefined;
  const answer = q.answer as Verification["answer"] | null;
  const base: CasebookBase = {
    setup: "setup" in structure ? structure.setup : undefined,
    domain: domain(structure.input.type === "stdin" ? { type: "integer" } : structure.input),
    savedSpec: structure.input.type === "stdin" ? undefined : structure.input,
    verification: answer?.verification ? { answer } : undefined,
  };
  if ("goal" in structure) {
    const goal = structure.goal;
    const key = answer && "witness" in answer ? answer : null;
    return {
      ...base, kind: "code_input", setup: structure.setup, parameter: structure.parameter, code: structure.code,
      mode: goal.type, target: goal.type === "target" ? JSON.stringify(goal.expected) : "",
      error: goal.type === "exception" ? goal.error_type : "ZeroDivisionError",
      reference: goal.type === "bug" ? goal.reference : "",
      witness: key ? displayProbe(key.witness, structure.input) : "",
    };
  }
  if ("blocks" in structure) {
    const initial = structure.blocks.map(block => block.id);
    const reference = answer && "reference_order" in answer ? answer.reference_order : initial;
    return {
      ...base, kind: "code_order", mode: structure.runner === "stdio" ? "stdio" : structure.layout,
      parameter: structure.layout === "body" ? structure.parameter : "x",
      tests: structure.tests.map(row => restoreCase(row, structure, row.id)),
      initial, blocks: reference.map(id => structure.blocks.find(block => block.id === id)!),
      indents: structure.can_indent ? (answer && 'reference_order' in answer && answer.reference_indents) || flatIndents(initial) : undefined,
      missingReference: !answer,
    };
  }
  const key = answer && "program" in answer ? answer : undefined;
  return {
    ...base, kind: "code_compare", parameter: structure.parameter, programs: structure.programs, program: key?.program ?? "",
    example: key?.example ? displayProbe(key.example.input, structure.input) : "",
  };
}

export function parseExpected(raw: string, label: string): ReturnValue {
  // Accept Python scalar literals too, without rewriting text inside strings.
  const text = raw.trim();
  if (text === "None") return null;
  if (text === "True" || text === "False") return text === "True";
  try {
    const value: unknown = JSON.parse(text);
    if (isReturnValue(value)) return value;
  } catch { /* The field-specific message below is more useful than a JSON error. */ }
  throw new Error(label + "的预期值无效，请填写整数、布尔值、双引号字符串、None 或一维 JSON 数组");
}

function parseCase(row: CaseRow, spec: StructuredV2["input"], label: string): Check {
  if (spec.type === "stdin") {
    if (row.input.length > 1000 || row.expected.length > 1000) throw new Error(label + "的输入与输出各限 1000 个字符");
    return { input: row.input, expected: row.expected };
  }
  const input: Probe | null = parseProbe(row.input, spec);
  if (input === null) throw new Error(label + "的输入无效，请检查类型和范围");
  return { input, expected: parseExpected(row.expected, label) };
}

export function casebookPayload(draft: Casebook, options: { forRun?: boolean; allowEmptyAnswer?: boolean } = {}):
    { structure: StructuredV2; answer: Key | null } {
  const stdio = draft.kind === "code_order" && draft.mode === "stdio";
  const spec = stdio ? { type: "stdin" as const }
    : draft.savedSpec && JSON.stringify(draft.domain) === JSON.stringify(domain(draft.savedSpec))
      ? draft.savedSpec : inputSpec(draft.domain);
  const statements = draft.setup === undefined ? {} : { setup: draft.setup, parameter: draft.parameter?.trim() };
  if (draft.setup !== undefined && (!statements.parameter || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(statements.parameter)
      || ["solve", "result"].includes(statements.parameter))) throw new Error("请填写有效的输入变量名，不能用 solve 或 result");
  const verified = options.forRun ? undefined : draft.verification?.answer;
  if (draft.kind === "code_input") {
    if (spec.type === "stdin" || !draft.code.trim()) throw new Error("请填写题目程序");
    const goal: InputGoal = draft.mode === "target" ? {type: "target", expected: parseExpected(draft.target, "目标")}
      : draft.mode === "exception" ? {type: "exception", error_type: draft.error}
      : {type: "bug", reference: draft.reference};
    if (goal.type === "bug" && !goal.reference.trim()) throw new Error("请填写标准程序");
    const structure = {version: 2, runner: "solve", parameter: draft.parameter.trim(), setup: draft.setup,
      input: spec, code: draft.code, goal} as const;
    if (options.allowEmptyAnswer && !draft.witness.trim()) return {structure, answer: null};
    const witness = parseProbe(draft.witness, spec);
    if (witness === null) throw new Error("参考输入的格式或范围有误");
    return {structure, answer: verified ?? {witness}};
  }
  if (draft.kind === "code_order") {
    if (draft.tests.length < 2 || draft.tests.length > 6) throw new Error("请设置 2 至 6 个公开用例");
    const seen = new Set<string>();
    const tests = draft.tests.map((row, i) => {
      const label = "公开用例 " + (i + 1);
      const item = parseCase(row, spec, label);
      const key = JSON.stringify(stdio ? String(item.input).replace(/\r\n?/g, "\n") : item.input);
      if (seen.has(key)) throw new Error(label + "的输入与之前的用例重复");
      seen.add(key);
      return { id: row.id, ...item };
    });
    const blocks = draft.initial.map(id => draft.blocks.find(block => block.id === id)!);
    if (blocks.some(block => !block?.code.trim())) throw new Error("请填写每个代码块");
    if (draft.indents && (draft.mode !== 'body' || blocks.some(b => /^\s|[\r\n\t]/.test(b.code)))) {
      throw new Error('可调整缩进的题目须使用函数体，每块一行顶格代码，层级用左右箭头设置');
    }
    const answer = verified ?? (draft.missingReference && options.allowEmptyAnswer
      ? null : { reference_order: draft.blocks.map(block => block.id), ...(draft.indents && {reference_indents: draft.indents}) });
    if (spec.type === "stdin") {
      return { structure: { version: 2, runner: "stdio", layout: "module", input: spec, blocks, tests }, answer };
    }
    const common = { version: 2, runner: "solve", input: spec, blocks, tests } as const;
    if (draft.mode === "module") return { structure: { ...common, layout: "module" }, answer };
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(draft.parameter.trim()) || draft.parameter.trim() === "solve") {
      throw new Error("参数名须以英文字母开头，只能含字母、数字和下划线，最多 40 位，不能使用 solve");
    }
    return { structure: { ...common, ...statements, ...(draft.indents && {can_indent: true as const}), layout: "body", parameter: draft.parameter.trim() }, answer };
  }
  if (spec.type === "stdin") throw new Error("辨析题需要函数输入");
  if (!draft.programs.A.trim() || !draft.programs.B.trim()) throw new Error("请填写两段程序");
  if (draft.programs.A.trim() === draft.programs.B.trim()) throw new Error("两段程序不能完全相同");
  const structure = { version: 2, runner: "solve", ...statements, programs: draft.programs, input: spec } as const;
  if (options.allowEmptyAnswer && !draft.program && !draft.example.trim()) return { structure, answer: null };
  if (!draft.program) throw new Error("请指定符合题意的程序");
  const input = parseProbe(draft.example, spec);
  if (input === null) throw new Error("请填写符合输入范围的参考反例");
  return { structure, answer: verified ?? { program: draft.program, example: { input } } };
}
