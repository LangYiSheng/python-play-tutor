import { validProbe, type ComparisonInput, type ComparisonOutputs, type Probe, type ReturnValue } from './comparisonValues';
export { validProbe, type ComparisonInput, type ComparisonOutputs, type InputType, type Probe, type ReturnValue } from './comparisonValues';

/** Public data and student drafts only. Solutions are never part of a question shape. */
export interface CodeBlock { id: string; code: string }
export interface OrderStructure { blocks: CodeBlock[] }
export interface OrderAnswer { order: string[] }
export interface ComparisonStructure { programs: { A: string; B: string }; input: ComparisonInput }
export interface ComparisonAnswer {
  program: 'A' | 'B' | null;
  input: Probe | null;
  // Preserve partial, invalid input locally without sending it to the server.
  text?: string;
  A?: ReturnValue;
  B?: ReturnValue;
}
export type QuestionStructure = OrderStructure | ComparisonStructure;

export const inputLabels = {
  integer: '整数', integer_list: '整数列表', integer_pair: '整数对', string: '字符串',
};
export const inputExamples = {
  integer: '0', integer_list: '[2, 4, 6]', integer_pair: '(3, 5)', string: '"Python"',
};

export function inputHint(spec: ComparisonInput): string {
  const bounds = `${spec.min ?? -10000} 至 ${spec.max ?? 10000}`;
  const lengths = `${spec.min_length ?? 0} 至 ${spec.max_length ?? (spec.type === 'string' ? 100 : 20)}`;
  if (spec.type === 'string') return `用双引号包裹字符串，长度 ${lengths} 个字符`;
  if (spec.type === 'integer_list') return `整数列表，长度 ${lengths}，每项 ${bounds}`;
  if (spec.type === 'integer_pair') return `两个整数，每项 ${bounds}`;
  return `整数范围 ${bounds}（含两端）`;
}

export function comparisonData(structure?: QuestionStructure | null): ComparisonStructure | undefined {
  return structure && 'programs' in structure && structure.input ? structure : undefined;
}

export function displayProbe(input: Probe | null, spec: ComparisonInput): string {
  if (input === null) return '';
  if (Array.isArray(input)) return spec.type === 'integer_pair' ? '(' + input.join(', ') + ')' : '[' + input.join(', ') + ']';
  return JSON.stringify(input);
}

export function displayReturn(value: ReturnValue): string {
  if (Array.isArray(value)) return '[' + value.map(displayReturn).join(', ') + ']';
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
}

export function differentOutputs(results: ComparisonOutputs): boolean {
  return JSON.stringify(results.A) !== JSON.stringify(results.B);
}

export function parseProbe(raw: string, spec: ComparisonInput): Probe | null {
  const text = raw.trim();
  if (!text || text.length > 1024) return null;
  let value: unknown;
  if (spec.type === 'string') {
    try { value = JSON.parse(text); } catch { return null; }
  } else if (spec.type === 'integer') {
    if (!/^[+-]?\d+$/.test(text)) return null;
    value = Number(text);
  } else {
    if (!(text.startsWith('[') && text.endsWith(']')) &&
        !(spec.type === 'integer_pair' && text.startsWith('(') && text.endsWith(')'))) return null;
    const inside = text.slice(1, -1).trim();
    const parts = inside ? inside.split(/[,，]/).map(token => token.trim()) : [];
    if (!parts.every(token => /^[+-]?\d+$/.test(token))) return null;
    value = parts.map(Number);
  }
  return validProbe(value, spec) ? value : null;
}

function isReturnValue(value: unknown): value is ReturnValue {
  const scalar = (item: unknown) => item === null || typeof item === 'boolean' || Number.isSafeInteger(item)
    || (typeof item === 'string' && Array.from(item).length <= 1000);
  return scalar(value) || (Array.isArray(value) && value.length <= 100 && value.every(scalar));
}

export function restoreComparison(value: unknown): ComparisonAnswer | null {
  if (!value || typeof value !== 'object' || !('program' in value) || !('input' in value)) return null;
  const program = value.program === 'A' || value.program === 'B' ? value.program : null;
  const v = value.input;
  const input = typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v))
    || (Array.isArray(v) && v.length <= 20 && v.every(Number.isSafeInteger)) ? v : null;
  const answer: ComparisonAnswer = { program, input };
  if ('text' in value && typeof value.text === 'string') answer.text = value.text.slice(0, 1024);
  if ('A' in value && 'B' in value && isReturnValue(value.A) && isReturnValue(value.B)) {
    answer.A = value.A;
    answer.B = value.B;
  }
  return answer;
}

export function completeComparison(structure: QuestionStructure | null | undefined, draft: unknown): boolean {
  const data = comparisonData(structure), answer = restoreComparison(draft);
  if (!data || !answer?.program || !validProbe(answer.input, data.input)) return false;
  return answer.text === undefined || JSON.stringify(parseProbe(answer.text, data.input)) === JSON.stringify(answer.input);
}

export function comparisonSelection(value: unknown): ComparisonAnswer | null {
  const answer = restoreComparison(value);
  return answer && { program: answer.program, input: answer.input };
}

export function restoreOrder(value: unknown): OrderAnswer | null {
  if (!value || typeof value !== 'object' || !('order' in value)) return null;
  const ids = value.order;
  return Array.isArray(ids) && ids.length <= 12 && ids.every(id => typeof id === 'string')
    ? { order: [...ids] } : null;
}

export function orderBlocks(structure?: QuestionStructure | null): CodeBlock[] {
  return structure && 'blocks' in structure ? structure.blocks : [];
}

export function completeOrder(blocks: readonly CodeBlock[], draft: unknown): boolean {
  const ids = restoreOrder(draft)?.order;
  if (!ids || ids.length < 2 || ids.length !== blocks.length) return false;
  const present = new Set(ids);
  return present.size === ids.length && blocks.every(b => present.has(b.id))
    && blocks.some((b, i) => b.id !== ids[i]);
}

export function moveBlock(ids: readonly string[], from: number, to: number): string[] {
  const result = [...ids];
  if (from >= 0 && to >= 0 && from < ids.length && to < ids.length) {
    result.splice(to, 0, ...result.splice(from, 1));
  }
  return result;
}
