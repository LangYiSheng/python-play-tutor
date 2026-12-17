import {
  inputSelection, restoreInput, type InputDraft,
  completeComparison, comparisonSelection, restoreComparison, type ComparisonAnswer, completeOrder, orderBlocks,
  restoreOrder, type OrderAnswer, type QuestionStructure, type StructuredReceipt, isStructuredReceipt,
  isStructuredV2, unknownStructure, orderSelection,
} from './structuredQuestions';
import { codingTypeLabels, isCodingType } from './codingQuestions';

export type AnswerValue = string | boolean | string[] | InputDraft | ComparisonAnswer | OrderAnswer | StructuredReceipt | null;
export interface QuestionDraft { answer: AnswerValue; code: string }
export interface QuestionShape { kind: QuestionKind; options?: string[]; structure?: QuestionStructure | null }
interface AnswerPolicy {
  label: string;
  execution: 'answer' | 'python';
  restore: (value: unknown) => AnswerValue;
  serialize: (value: AnswerValue) => AnswerValue;
  complete: (draft: QuestionDraft, question: QuestionShape) => boolean;
  choices?: (question: QuestionShape) => { label: string; value: string }[];
}

const text = (value: unknown) => typeof value === 'string' ? value : '';
const textPolicy: AnswerPolicy = {
  label: '填空题', execution: 'answer', restore: text, serialize: text,
  complete: draft => typeof draft.answer === 'string' && Boolean(draft.answer.trim()),
};
const optionChoices = (question: QuestionShape) => (question.options ?? []).map(value => ({ label: value, value }));

export const questionTypes = {
  single_choice: {
    ...textPolicy, label: '单选题', choices: optionChoices,
  },
  multiple_choice: {
    label: '多选题', execution: 'answer', choices: optionChoices,
    restore: value => Array.isArray(value) && value.every(item => typeof item === 'string') ? [...value] : [],
    serialize: value => Array.isArray(value) ? [...value] : [],
    complete: (draft, question) => Array.isArray(draft.answer) && draft.answer.length > 0
      && new Set(draft.answer).size === draft.answer.length
      && draft.answer.every(item => question.options?.includes(item)),
  },
  boolean: {
    ...textPolicy, label: '判断题',
    // Keep existing local string drafts readable; wire answers remain booleans.
    restore: value => typeof value === 'boolean' ? String(value) : value === 'true' || value === 'false' ? value : '',
    serialize: value => value === true || value === 'true' ? true : value === false || value === 'false' ? false : null,
    complete: draft => ['true', 'false', true, false].includes(draft.answer as string | boolean),
    choices: question => (question.options?.length ? question.options : ['正确', '错误'])
      .map((label, index) => ({ label, value: index === 0 ? 'true' : 'false' })),
  },
  fill: textPolicy,
  code_input: {
    label: '输入构造题', execution: 'answer', restore: restoreInput, serialize: restoreInput,
    complete: (draft, question) => !!inputSelection(question.structure, draft.answer),
  },
  code_compare: {
    label: '代码辨析题', execution: 'answer', serialize: comparisonSelection,
    restore: value => isStructuredReceipt(value) && 'probe' in value ? value : restoreComparison(value),
    complete: (draft, question) => !unknownStructure(question.structure) && completeComparison(question.structure, draft.answer),
  },
  code_order: {
    label: '代码排序题', execution: 'answer', serialize: restoreOrder,
    restore: value => isStructuredReceipt(value) && 'order' in value ? value : restoreOrder(value),
    complete: (draft, { structure }) => isStructuredV2(structure)
      ? 'blocks' in structure && !!orderSelection(structure, draft.answer)
      : !unknownStructure(structure) && completeOrder(orderBlocks(structure), draft.answer),
  },
  python: {
    ...textPolicy, label: '编程题', execution: 'python',
    complete: draft => Boolean(draft.code.trim()),
  },
} satisfies Record<string, AnswerPolicy>;

export type QuestionKind = keyof typeof questionTypes;
export const questionKindLabels = Object.fromEntries(Object.entries(questionTypes).map(([kind, policy]) => [kind, policy.label])) as Record<QuestionKind, string>;
export const coreObjectiveKinds = ['single_choice', 'multiple_choice', 'boolean', 'fill'] as const satisfies readonly QuestionKind[];
export const structuredKinds = ['code_order', 'code_compare', 'code_input'] as const satisfies readonly QuestionKind[];
export const arenaKinds = [...coreObjectiveKinds, ...structuredKinds] as const;
export function isStructuredKind(kind: string): kind is typeof structuredKinds[number] {
  return structuredKinds.some(value => kind === value);
}
export const objectivePracticeKinds = arenaKinds;
export const assessmentKinds: readonly QuestionKind[] = [...coreObjectiveKinds, 'python'];

export function isAssessmentKind(kind: string): boolean {
  return assessmentKinds.some(value => kind === value);
}

export function questionTypeLabel(kind: QuestionKind, codingType?: unknown): string {
  if (kind === 'python') return isCodingType(codingType) ? '编程题 · ' + codingTypeLabels[codingType] : '编程题';
  return '客观题 · ' + questionKindLabels[kind];
}

export function questionType(kind: QuestionKind): AnswerPolicy {
  const policy = questionTypes[kind];
  if (!policy) throw new Error(`不支持的题型：${kind}`);
  return policy;
}
export function restoreDraft(question: QuestionShape, answer: unknown, code = ''): QuestionDraft {
  return { answer: questionType(question.kind).restore(answer), code };
}
export function submissionAnswer(question: QuestionShape, draft: QuestionDraft) {
  const policy = questionType(question.kind);
  return policy.execution === 'python' ? { code: draft.code } : { answer: policy.serialize(draft.answer) };
}
