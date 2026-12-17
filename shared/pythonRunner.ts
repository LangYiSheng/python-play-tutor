import type { PythonResult } from './pythonRunnerContext';
import { createOwner, dispose, ready, schedule } from './pythonRunnerPool';
export { startPythonSession } from './pythonRunnerPool';
import { validProbe, type ComparisonOutputs, type InputType, type ReturnValue } from './comparisonValues';
import type { InputDraft, ComparisonAnswer, OrderAnswer, StructuredV2 } from './structuredQuestions';
import { executeTests, type TestProgress } from './structuredRuns';

export type { PythonResult } from './pythonRunnerContext';
export type ComparisonValue = ReturnValue;

/** A normal programming question can only reuse blank, prewarmed runtimes. */
export function createPythonRunner(sampleCount = 2) {
  const owner = createOwner(false, sampleCount);
  return {
    ready: () => ready(owner),
    async run(code: string, input: string, signal: AbortSignal): Promise<PythonResult> {
      const result = await schedule(owner, [{ code, input }], signal);
      return result[0]!;
    },
    dispose: () => dispose(owner),
  };
}

export function runPython(code: string, input: string, signal: AbortSignal): Promise<PythonResult> {
  return createPythonRunner(0).run(code, input, signal);
}

/** One instance per question revision. Dispose when changing question, program or user. */
export function createComparisonRunner(programs: { A: string; B: string }, inputType: InputType) {
  const owner = createOwner(true, 2);
  const fixed = { A: programs.A, B: programs.B };
  return {
    async ready(): Promise<void> { await ready(owner); },
    async run(input: unknown, signal: AbortSignal): Promise<ComparisonOutputs> {
      if (owner.disposed || signal.aborted) throw new Error('已停止运行');
      const probe = Array.isArray(input) ? Array.from(input) : input;
      if (!validProbe(probe, { type: inputType })) throw new Error('反例输入类型或范围不正确');
      const payload = JSON.stringify(probe);
      const requests = (['A', 'B'] as const).map(side => ({
        code: fixed[side], side, pair: inputType === 'integer_pair', input: payload,
      }));
      const results = await schedule(owner, requests, signal);
      return { A: JSON.parse(results[0]!.stdout), B: JSON.parse(results[1]!.stdout) };
    },
    dispose: () => dispose(owner),
  };
}

export function sameOutput(actual: string, expected: string): boolean {
  return actual.replace(/\r\n/g, '\n').trimEnd() === expected.replace(/\r\n/g, '\n').trimEnd();
}

/** Reuse only the checked program(s) belonging to this card and this attempt. */
export function createStructuredRunner(structure: StructuredV2) {
  const dual = 'programs' in structure || ('goal' in structure && structure.goal.type === 'bug');
  const owner = createOwner(true, dual ? 2 : 1);
  return {
    async ready() { await ready(owner); },
    run(revision: number, selection: OrderAnswer | ComparisonAnswer | InputDraft, signal: AbortSignal, progress?: TestProgress) {
      return executeTests((requests, abort) => schedule(owner, requests, abort), structure, revision, selection, signal, progress);
    },
    dispose: () => dispose(owner),
  };
}

export async function runStructuredTests(
  structure: StructuredV2, revision: number, selection: OrderAnswer | ComparisonAnswer | InputDraft,
  signal: AbortSignal, progress?: TestProgress,
) {
  const runner = createStructuredRunner(structure);
  try { return await runner.run(revision, selection, signal, progress); }
  finally { runner.dispose(); }
}
