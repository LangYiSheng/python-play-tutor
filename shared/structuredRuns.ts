import type { PythonRequest, PythonResult } from './pythonRunnerContext';
import {
  isReturnValue, orderSelection, orderSource, programSource, validCaseText, validProbe,
  type InputDraft, type ComparisonAnswer, type OrderAnswer, type OrderTestResult,
  type Probe, type ReturnValue, type StructuredReceipt, type StructuredV2,
} from './structuredQuestions';

export type TestProgress = (current: number, total: number) => void;
type Schedule = (requests: PythonRequest[], signal: AbortSignal) => Promise<PythonResult[]>;
type Execution = { status: 'ok'; actual: ReturnValue }
  | { status: 'compile_error' | 'runtime_error'; error_type: string };

function decode(result: PythonResult, stdio: boolean): Execution {
  const value = JSON.parse(result.stdout);
  if (value?.status === 'ok' && (stdio ? validCaseText(value.actual) : isReturnValue(value.actual))) return value;
  if (['compile_error', 'runtime_error'].includes(value?.status) &&
    typeof value.error_type === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(value.error_type)) return value;
  throw new Error('运行结果无效，请重试');
}

/** Schedule one case at a time, with A/B sharing one atomic reservation. */
export async function executeTests(
  schedule: Schedule, structure: StructuredV2, revision: number, selection: OrderAnswer | ComparisonAnswer | InputDraft,
  signal: AbortSignal, onProgress?: TestProgress,
): Promise<StructuredReceipt> {
  const { runner, input } = structure;
  if (structure.version !== 2 || !Number.isSafeInteger(revision) || revision < 1) {
    throw new Error('题目版本无效，请刷新题目');
  }
  const pair = input.type === 'integer_pair';
  if ('goal' in structure) {
    if (!('input' in selection) || !validProbe(selection.input, structure.input)) throw new Error('请输入有效的数据');
    const probe = Array.isArray(selection.input) ? Array.from(selection.input) : selection.input;
    signal.throwIfAborted();
    const request = { input: JSON.stringify(probe), runner, pair };
    const requests: PythonRequest[] = [{ ...request, code: programSource(structure, structure.code) }];
    if (structure.goal.type === 'bug') {
      requests[0]!.side = 'A';
      requests.push({ ...request, side: 'B', code: programSource({parameter: structure.parameter, setup: ''}, structure.goal.reference) });
    }
    const [output, reference] = await schedule(requests, signal);
    signal.throwIfAborted();
    const row = decode(output!, false);
    if (row.status === 'compile_error') throw new Error('题目程序无法编译，请联系教师');
    const observation = row.status === 'ok' ? { actual: row.actual } : { error_type: row.error_type };
    if (structure.goal.type === 'bug') {
      const standard = reference && decode(reference, false);
      if (standard?.status !== 'ok') throw new Error('标准程序无法处理这组输入，本次未提交，请联系教师。');
      return { version: 2, revision, input: probe, observation: { ...observation, reference: standard.actual } };
    }
    return { version: 2, revision, input: probe, observation };
  }
  if ('programs' in structure) {
    if (runner !== 'solve' || !('program' in selection) || !selection.program || !validProbe(selection.input, input)) {
      throw new Error('请先选择程序并填写有效输入');
    }
    const probe = Array.isArray(selection.input) ? Array.from(selection.input) : selection.input;
    const payload = JSON.stringify(probe);
    signal.throwIfAborted();
    const output = await schedule((['A', 'B'] as const).map(side => ({
      code: programSource(structure, structure.programs[side]), input: payload, side, runner, pair,
    })), signal);
    signal.throwIfAborted();
    const actual = (side: 'A' | 'B') => {
      const item = decode(output[side === 'A' ? 0 : 1]!, false);
      if (item.status !== 'ok') throw new Error('程序 ' + side + ' 运行失败（' + item.error_type + '）');
      return item.actual;
    };
    return { version: 2, revision, program: selection.program, probe: { input: probe, A: actual('A'), B: actual('B') } };
  }

  const { tests } = structure;
  const stdio = runner === 'stdio';
  if (!Array.isArray(tests) || tests.length < 2 || tests.length > 6 ||
    !tests.every(t => t && typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(t.id) &&
      (input.type === 'stdin' ? stdio && validCaseText(t.input) && validCaseText(t.expected)
        : runner === 'solve' && validProbe(t.input, input) && isReturnValue(t.expected))) ||
    new Set(tests.map(t => t.id)).size !== tests.length ||
    new Set(tests.map(t => stdio ? String(t.input).replace(/\r\n?/g, '\n') : JSON.stringify(t.input))).size !== tests.length) {
    throw new Error('测试用例或题目版本无效，请刷新题目或联系教师');
  }
  const payload = (value: Probe) => stdio ? String(value) : JSON.stringify(value);
  const cases = tests.map(t => ({ id: t.id, input: payload(t.input) }));
  const answer = orderSelection(structure, selection);
  if (!answer) throw new Error('请完整排列所有代码块');
  const code = orderSource(structure, answer.order, answer.indents);
  const base = { version: 2 as const, revision, ...answer };
  const results: OrderTestResult[] = [];
  for (const [index, test] of cases.entries()) {
    signal.throwIfAborted();
    onProgress?.(index + 1, cases.length);
    const output = await schedule([{ code, input: test.input, runner, pair }], signal);
    signal.throwIfAborted();
    const value = decode(output[0]!, stdio);
    if (value.status === 'compile_error') return { ...base, compile_error: value.error_type };
    results.push(value.status === 'ok' ? { id: test.id, status: 'ok', actual: value.actual }
      : { id: test.id, status: 'runtime_error', error_type: value.error_type });
  }
  return { ...base, results };
}
