import type { CodingType } from "./codingQuestions";
import type { AnswerValue, QuestionKind } from "./questions";
import type { QuestionStructure } from "./structuredQuestions";

interface DefinitionBase {
  schema_version: 1;
  revision: number;
  content_revision: number;
  origin: "manual" | "ai_generated" | "imported" | "student";
  usage: "both" | "assessment" | "practice";
  difficulty: "easy" | "medium" | "hard" | null;
}

export type PublicQuestionDefinition = DefinitionBase & (
  | { kind: "single_choice" | "multiple_choice"; body: { choices: { id: string; text: string }[] } }
  | { kind: "boolean"; body: Record<string, never> }
  | { kind: "fill"; body: { blanks: { id: string }[]; normalization: "python_fill_v1" } }
  | { kind: "code_order" | "code_compare" | "code_input"; body: QuestionStructure | { blocks?: never; programs?: never } }
  | { kind: "python"; body: { runner: "stdio"; coding_type: CodingType | null; starter_code: string;
      samples: { input: string; output: string }[] } }
);

export interface GradingReceipt {
  schema_version: 1;
  question_id: string;
  revision: number | null;
  legacy: boolean;
  status: string;
}

// Drafts keep the displayed values. Only the HTTP boundary turns them into
// references to the exact edition issued for this slot, even after shuffling.
export function practiceResponse(
  question: { kind: QuestionKind; definition?: PublicQuestionDefinition },
  answer: AnswerValue,
) {
  const d = question.definition;
  if (!d) return answer;
  if (d.schema_version !== 1 || d.kind !== question.kind || !Number.isSafeInteger(d.revision) || d.revision < 1) {
    throw new Error("题目版本无法识别，请刷新题单");
  }
  const wrap = (response: unknown) => ({
    schema_version: d.schema_version, revision: d.revision, kind: d.kind, response,
  });
  switch (d.kind) {
    case "single_choice":
    case "multiple_choice": {
      const choiceId = (text: string) => {
        const id = d.body.choices.find(c => c.text === text)?.id;
        if (!id) throw new Error("选项已更新，请重新作答");
        return id;
      };
      if (d.kind === "single_choice" && typeof answer === "string") return wrap({ choice_id: choiceId(answer) });
      if (d.kind === "multiple_choice" && Array.isArray(answer)) return wrap({ choice_ids: answer.map(choiceId) });
      break;
    }
    case "boolean":
      if (typeof answer === "boolean") return wrap({ value: answer });
      break;
    case "fill": {
      const blank = d.body.blanks[0];
      if (blank && d.body.blanks.length === 1 && typeof answer === "string") return wrap({ blanks: { [blank.id]: answer } });
      break;
    }
    case "code_order":
    case "code_input":
    case "code_compare":
      if (answer && typeof answer === "object") return wrap(answer);
      break;
    case "python":
      throw new Error("编程练习请提交代码及样例结果");
  }
  throw new Error("作答格式与题型不符，请重新作答");
}
