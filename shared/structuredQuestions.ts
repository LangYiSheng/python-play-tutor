import { validProbe, type ComparisonInput, type ComparisonOutputs, type Probe, type ReturnValue } from './comparisonValues';
export { validProbe, type ComparisonInput, type ComparisonOutputs, type InputType, type Probe, type ReturnValue } from './comparisonValues';

/** Public data and student drafts only. Bug exercises include a public comparator. Witness inputs stay private. */
export interface CodeBlock { id: string; code: string }
export interface OrderStructure { blocks: CodeBlock[] }
export type Indents = Record<string, number>;
export interface OrderAnswer { order: string[]; indents?: Indents }
export const maxOrderDepth = 2;

/** The same horizontal thresholds apply to teacher trials and student gestures. */
export function draggedDepth(start: number, dx: number): number {
  const steps = Math.abs(dx) < 22 ? 0 : Math.abs(dx) < 56 ? 1 : 2;
  return Math.max(0, Math.min(maxOrderDepth, start + Math.sign(dx) * steps));
}

export function flatIndents(ids: readonly string[]): Indents {
  return Object.fromEntries(ids.map(id => [id, 0]));
}

function validIndents(ids: readonly string[], levels: unknown): levels is Indents {
  if (!levels || typeof levels !== 'object' || Array.isArray(levels) || Object.keys(levels).length !== ids.length) return false;
  return ids.every(id => {
    const n = (levels as Indents)[id];
    return Object.prototype.hasOwnProperty.call(levels, id) && typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= maxOrderDepth;
  });
}
export interface ComparisonStructure { setup?: string; parameter?: string; programs: { A: string; B: string }; input: ComparisonInput }
export interface ComparisonAnswer {
  program: 'A' | 'B' | null;
  input: Probe | null;
  // Preserve partial, invalid input locally without sending it to the server.
  text?: string;
  A?: ReturnValue;
  B?: ReturnValue;
}
export interface PublicTest { id: string; input: Probe; expected: ReturnValue }
export type OrderStructureV2 = OrderStructure & { version: 2; tests: PublicTest[]; can_indent?: true } & (
  | { runner: 'solve'; layout: 'body'; parameter: string; setup?: string; input: ComparisonInput }
  | { runner: 'solve'; layout: 'module'; parameter?: never; input: ComparisonInput }
  | { runner: 'stdio'; layout: 'module'; parameter?: never; input: { type: 'stdin' } }
);
export interface ComparisonStructureV2 extends ComparisonStructure {
  version: 2;
  runner: 'solve';
}
export const goalLabels = { target: '目标结果', exception: '异常触发', bug: '错误发现' };
export const exceptionLabels = {
  ZeroDivisionError: '除数为零', IndexError: '下标越界', KeyError: '键不存在', TypeError: '类型错误',
};
export type InputGoal = { type: 'target'; expected: ReturnValue }
  | { type: 'exception'; error_type: keyof typeof exceptionLabels }
  | { type: 'bug'; reference: string };
export interface InputStructure {
  version: 2; runner: 'solve'; input: ComparisonInput; setup: string; parameter: string;
  code: string; goal: InputGoal;
}
export interface InputDraft { input: Probe | null; text?: string }
export interface InputReceipt {
  version: 2; revision: number; input: Probe; results?: never;
  observation: ({ actual: ReturnValue } | { error_type: string }) & { reference?: ReturnValue };
}
export type StructuredV2 = OrderStructureV2 | ComparisonStructureV2 | InputStructure;
export type QuestionStructure = OrderStructure | ComparisonStructure | StructuredV2;
export type OrderTestResult = { id: string; status: 'ok'; actual: ReturnValue }
  | { id: string; status: 'runtime_error'; error_type: string };
export type ComparisonTestResult = { id: string } & ComparisonOutputs;
export type OrderReceiptV2 = OrderAnswer & { version: 2; revision: number } & (
  | { results: OrderTestResult[]; compile_error?: never }
  | { compile_error: string; results?: never }
);
export interface ComparisonReceiptV2 {
  version: 2;
  revision: number;
  program: 'A' | 'B';
  results?: ComparisonTestResult[];
  probe: { input: Probe } & ComparisonOutputs;
}
export type StructuredReceipt = OrderReceiptV2 | ComparisonReceiptV2 | InputReceipt;

export function isStructuredV2(structure?: QuestionStructure | null): structure is StructuredV2 {
  return !!structure && 'version' in structure && structure.version === 2;
}

export function needsStructuredRun(question: { kind: string; structure?: QuestionStructure | null }) {
  return question.kind === 'code_input' || question.kind === 'code_compare' || (question.kind === 'code_order' && isStructuredV2(question.structure));
}

/** A newer wire format must never be treated as an unversioned question. */
export function unknownStructure(structure?: QuestionStructure | null) {
  return !!structure && 'version' in structure && !isStructuredV2(structure);
}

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
  return inspectProbe(raw, spec).value;
}

type ProbeCheck = { value: Probe; error?: never } | { value: null; error: string };

/** Keep the submission gate and the field's diagnostic in sync. */
export function inspectProbe(raw: string, spec: ComparisonInput): ProbeCheck {
  const text = raw.trim();
  const fail = (error: string): ProbeCheck => ({ value: null, error });
  if (!text) return fail('请填写输入值。');
  if (text.length > 1024) return fail('输入不能超过 1024 个字符。');
  if (/^[a-zA-Z_]\w*\s*=/.test(text)) return fail('只填等号右边的值，不用写变量名。');
  const bounds = `${spec.min ?? -10000} 至 ${spec.max ?? 10000}`;
  const length = (size: number, unit: string) => {
    const min = spec.min_length ?? 0;
    const max = spec.max_length ?? (spec.type === 'string' ? 100 : 20);
    return `现在有 ${size} ${unit}，请填 ${min === max ? min : min + ' 至 ' + max} ${unit}。`;
  };
  const integer = /^[+-]?\d+$/;
  if (spec.type === 'string') {
    if (!text.startsWith('"')) return fail('字符串要用英文双引号括起来。');
    if (text.length === 1 || !text.endsWith('"')) return fail('末尾缺少英文双引号。');
    let value: unknown;
    try { value = JSON.parse(text); } catch { return fail('请检查字符串中的双引号和反斜杠。'); }
    if (validProbe(value, spec)) return { value };
    if (!validCaseText(value)) return fail('字符串含有无效字符，请重新输入。');
    return fail(length(Array.from(value).length, '个字符'));
  }
  if (spec.type === 'integer') {
    if (!integer.test(text)) return fail('请填一个整数，不要加引号或小数点。');
    const value = Number(text);
    return validProbe(value, spec) ? { value } : fail(`请填 ${bounds} 之间的整数。`);
  }
  const pair = spec.type === 'integer_pair';
  if (!(text.startsWith('[') && text.endsWith(']')) &&
      !(pair && text.startsWith('(') && text.endsWith(')'))) {
    return fail(pair ? '请用英文圆括号或方括号括住两个整数。' : '请用英文方括号括住列表。');
  }
  const inside = text.slice(1, -1).trim();
  const parts = inside ? inside.split(/[,，]/).map(token => token.trim()) : [];
  const values = parts.map(Number);
  for (const [i, token] of parts.entries()) {
    if (!token) return fail(`第 ${i + 1} 项为空，请补上整数或删掉多余的逗号。`);
    if (!integer.test(token)) return fail(`第 ${i + 1} 项应为整数，各项之间用逗号隔开。`);
    if (!validProbe(values[i], { ...spec, type: 'integer' })) return fail(`第 ${i + 1} 项超出范围，请填 ${bounds} 之间的整数。`);
  }
  if (validProbe(values, spec)) return { value: values };
  return fail(pair ? `现在有 ${parts.length} 项，请填 2 个整数。` : length(parts.length, '项'));
}

export function validCaseText(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value)
    && Array.from(value).length <= 1000;
}

export function isReturnValue(value: unknown): value is ReturnValue {
  const scalar = (item: unknown) => item === null || typeof item === 'boolean' || Number.isSafeInteger(item)
    || validCaseText(item);
  return (scalar(value) || (Array.isArray(value) && value.length <= 100 && Array.from(value).every(scalar)))
    && new TextEncoder().encode(JSON.stringify(value)).length <= 4096;
}

export function restoreComparison(value: unknown): ComparisonAnswer | null {
  if (isStructuredReceipt(value) && 'probe' in value) {
    return { program: value.program, ...value.probe };
  }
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
  if (!Array.isArray(ids) || ids.length > 12 || !ids.every(id => typeof id === 'string')) return null;
  if (!('indents' in value)) return { order: [...ids] };
  return validIndents(ids, value.indents) ? { order: [...ids], indents: { ...value.indents } } : null;
}

export function orderBlocks(structure?: QuestionStructure | null): CodeBlock[] {
  return structure && 'blocks' in structure ? structure.blocks : [];
}

export function completeOrder(blocks: readonly CodeBlock[], draft: unknown, allowInitial = false): boolean {
  const ids = restoreOrder(draft)?.order;
  if (!ids || ids.length < 2 || ids.length !== blocks.length) return false;
  const present = new Set(ids);
  return present.size === ids.length && blocks.every(b => present.has(b.id))
    && (allowInitial || blocks.some((b, i) => b.id !== ids[i]));
}

export function orderSelection(structure: OrderStructureV2, value: unknown): OrderAnswer | null {
  const ids = structure.blocks.map(block => block.id);
  const answer = value == null ? { order: ids, ...(structure.can_indent && { indents: flatIndents(ids) }) } : restoreOrder(value);
  if (!answer || !!structure.can_indent !== !!answer.indents) return null;
  return completeOrder(structure.blocks, answer, true) ? answer : null;
}

/** Older saved feedback included the runtime wrapper. Keep authored functions intact. */
export function displayOrderSolution(structure: StructuredV2 | null | undefined, answer: string): string {
  if (!structure || !('blocks' in structure) || structure.layout !== 'body' || structure.setup === undefined) return answer;
  const lines = answer.replace(/\r\n?/g, '\n').split('\n');
  if (lines[0] !== 'def solve(' + structure.parameter + '):' || lines[lines.length - 1] !== '    return result') return answer;
  return lines.slice(1, -1).map(line => line.replace(/^ {4}/, '')).join('\n');
}

export function orderedStatements(structure: OrderStructureV2, order: readonly string[], indents?: Indents): string {
  if (!orderSelection(structure, indents ? { order, indents } : { order })) throw new Error('请检查代码块顺序和缩进');
  const blocks = new Map(structure.blocks.map(block => [block.id, block.code]));
  return order.map(id => '    '.repeat(indents?.[id] ?? 0) + blocks.get(id)!).join('\n').replace(/\r\n?/g, '\n');
}

export function orderSource(structure: OrderStructureV2, order: readonly string[], indents?: Indents): string {
  const source = orderedStatements(structure, order, indents);
  if (structure.layout === 'module') return source;
  return programSource(structure, source);
}

export function programSource(structure: { parameter?: string; setup?: string }, source: string): string {
  if (structure.parameter === undefined && structure.setup === undefined) return source;
  if (!structure.parameter || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(structure.parameter) || structure.parameter === 'solve') {
    throw new Error('函数参数无效，请联系教师');
  }
  if (structure.setup !== undefined) {
    source = [structure.setup, source, 'return result'].filter(Boolean).join('\n').replace(/\r\n?/g, '\n');
  }
  return 'def solve(' + structure.parameter + '):\n' + source.split('\n').map(line => '    ' + line).join('\n');
}

/** A receipt is not an editable answer. Keep the original wire shape on a retry. */
export function isStructuredReceipt(value: unknown): value is StructuredReceipt {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 2 ||
    !('revision' in value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1) return false;
  const errorName = (name: unknown) => typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(name);
  if ('observation' in value && 'input' in value) {
    const row = value.observation;
    return !!row && typeof row === 'object' && !('results' in value)
      && ('reference' in row ? Object.keys(row).length === 2 && isReturnValue(row.reference) : Object.keys(row).length === 1)
      && (validProbe(value.input, { type: 'integer' }) || validProbe(value.input, { type: 'string' })
        || validProbe(value.input, { type: 'integer_list' }))
      && (('actual' in row && isReturnValue(row.actual)) || ('error_type' in row && errorName(row.error_type)));
  }
  if ('compile_error' in value) return !!restoreOrder(value) && errorName(value.compile_error) && !('results' in value);
  const results = 'results' in value ? value.results : undefined;
  if ('results' in value && (!Array.isArray(results) || results.length < 2 || results.length > 6 ||
    !results.every(r => r && typeof r.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r.id)) ||
    new Set(results.map(r => r.id)).size !== results.length)) return false;
  if ('order' in value) return !!restoreOrder(value) && Array.isArray(results) && results.every(r =>
    (r.status === 'ok' && (validCaseText(r.actual) || isReturnValue(r.actual))) ||
    (r.status === 'runtime_error' && errorName(r.error_type)));
  const pair = (item: unknown) => !!item && typeof item === 'object' && 'A' in item && 'B' in item &&
    isReturnValue(item.A) && isReturnValue(item.B);
  return 'program' in value && (value.program === 'A' || value.program === 'B') && (results === undefined || (Array.isArray(results) && results.every(pair)))
    && 'probe' in value && !!value.probe && typeof value.probe === 'object' && 'input' in value.probe
    && (validProbe(value.probe.input, { type: 'integer' }) || validProbe(value.probe.input, { type: 'integer_list' })
      || validProbe(value.probe.input, { type: 'string' })) && pair(value.probe);
}

export function moveBlock(ids: readonly string[], from: number, to: number): string[] {
  const result = [...ids];
  if (from >= 0 && to >= 0 && from < ids.length && to < ids.length) {
    result.splice(to, 0, ...result.splice(from, 1));
  }
  return result;
}

export function goalText(goal: InputGoal): string {
  if (goal.type === 'target') return '让 result 等于 ' + displayReturn(goal.expected);
  if (goal.type === 'exception') return '让程序触发 ' + goal.error_type + '（' + exceptionLabels[goal.error_type] + '）';
  return '请填一组数据，让这段程序正常运行，却得出错误的结果。';
}

export function inputSelection(data: QuestionStructure | null | undefined, draft: unknown): InputDraft | null {
  if (!data || !('goal' in data) || !draft || typeof draft !== 'object' || !('input' in draft) ||
      !validProbe(draft.input, data.input)) return null;
  if ('text' in draft && (typeof draft.text !== 'string' ||
      JSON.stringify(parseProbe(draft.text, data.input)) !== JSON.stringify(draft.input))) return null;
  return { input: draft.input };
}

export function restoreInput(value: unknown): InputDraft | InputReceipt | null {
  if (isStructuredReceipt(value) && 'observation' in value) return value;
  if (!value || typeof value !== 'object' || !('input' in value)) return null;
  const v = value.input;
  const input = validProbe(v, { type: 'integer' }) || validProbe(v, { type: 'string' })
    || validProbe(v, { type: 'integer_list' }) ? v : null;
  return 'text' in value && typeof value.text === 'string' ? { input, text: value.text.slice(0, 1024) } : { input };
}
