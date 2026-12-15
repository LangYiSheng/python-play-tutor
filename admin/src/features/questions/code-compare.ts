import type { Question } from "@/lib/types";
import {
  comparisonData, differentOutputs, displayProbe, parseProbe, type ComparisonInput, type ComparisonOutputs,
  type ComparisonStructure, type InputType, type Probe,
} from "../../../../shared/structuredQuestions";

export interface InputBounds {
  type: InputType;
  min: string; max: string; minLength: string; maxLength: string;
}

export interface ComparisonDraft extends InputBounds {
  A: string; B: string;
  program: "A" | "B" | "";
  example: string;
  verified?: ComparisonOutputs;
}

export type ComparisonKey = {
  program: "A" | "B";
  example: { input: Probe } & Partial<ComparisonOutputs>;
};

export function comparisonDraft(q?: Question | null): ComparisonDraft {
  const data = comparisonData(q?.structure);
  const spec = data?.input ?? { type: "integer" };
  const key = data ? q?.answer as ComparisonKey | null : null;
  const example = key?.example;
  return {
    A: data?.programs.A ?? "", B: data?.programs.B ?? "", type: spec.type,
    min: String(spec.min ?? -10000), max: String(spec.max ?? 10000),
    minLength: String(spec.min_length ?? 0), maxLength: String(spec.max_length ?? (spec.type === "string" ? 100 : 20)),
    program: key?.program ?? "", example: example ? displayProbe(example.input, spec) : "",
    verified: example?.A !== undefined && example.B !== undefined ? { A: example.A, B: example.B } : undefined,
  };
}

export function inputSpec(draft: InputBounds): ComparisonInput {
  const spec: ComparisonInput = { type: draft.type };
  function bounds(low: string, high: string, min: number, max: number) {
    const a = Number(low), b = Number(high);
    if (!low || !high || !Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) {
      throw new Error(`范围须在 ${min} 至 ${max} 之间，下限不能大于上限`);
    }
    return [a, b] as const;
  }
  if (draft.type !== "string") [spec.min, spec.max] = bounds(draft.min, draft.max, -10000, 10000);
  if (draft.type === "string" || draft.type === "integer_list") {
    [spec.min_length, spec.max_length] = bounds(draft.minLength, draft.maxLength, 0, draft.type === "string" ? 100 : 20);
  }
  return spec;
}

export function comparisonPayload(draft?: ComparisonDraft): { structure: ComparisonStructure; answer: ComparisonKey | null } {
  if (!draft?.A.trim() || !draft.B.trim()) throw new Error("请填写两段完整的 solve 函数");
  const spec = inputSpec(draft);
  const structure = { programs: { A: draft.A.trimEnd(), B: draft.B.trimEnd() }, input: spec };
  if (!draft.program && !draft.example.trim()) return { structure, answer: null };
  if (!draft.program) throw new Error("请指定符合题意的程序");
  const input = parseProbe(draft.example, spec);
  if (input === null) throw new Error("请检查示例输入的格式和范围");
  if (draft.verified && !differentOutputs(draft.verified)) throw new Error("示例不能区分程序，请更换输入");
  return { structure, answer: { program: draft.program, example: { input, ...draft.verified } } };
}
