import { comparisonData } from "../../../../shared/structuredQuestions";
import type { Question } from "@/lib/types";

export interface ComparisonDraft {
  A: string; B: string; min: string; max: string; reference: string;
}

export function comparisonDraft(q?: Question | null): ComparisonDraft {
  const data = comparisonData(q?.structure);
  const reference = q?.answer && typeof q.answer === "object" && "reference" in q.answer ? q.answer.reference : "";
  return {
    A: data?.programs.A ?? "", B: data?.programs.B ?? "",
    min: String(data?.min ?? 0), max: String(data?.max ?? 100),
    reference: typeof reference === "string" ? reference : "",
  };
}

export function comparisonPayload(draft?: ComparisonDraft) {
  if (!draft || !draft.min.trim() || !draft.max.trim()) throw new Error("请填写辨析题的整数范围");
  const min = Number(draft.min), max = Number(draft.max);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < -10000 || max > 10000 || min > max || max - min > 200) {
    throw new Error("请输入 −10000 到 10000 之间的整数范围，最多 201 个连续整数");
  }
  return {
    structure: { programs: { A: draft.A.trim(), B: draft.B.trim() }, min, max },
    answer: { reference: draft.reference.trim() },
  };
}
