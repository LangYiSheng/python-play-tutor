import { createContext, type PythonRequest, type PythonResult } from './pythonRunnerContext';
import { validProbe, type ComparisonOutputs, type InputType, type ReturnValue } from './comparisonValues';
import type { ComparisonAnswer, OrderAnswer, StructuredV2 } from './structuredQuestions';
import { executeTests, type TestProgress } from './structuredRuns';

export type { PythonResult } from './pythonRunnerContext';
export type ComparisonValue = ReturnValue;

type Owner = { target: number; comparison: boolean; disposed: boolean };
interface Slot {
  owner: Owner;
  context: ReturnType<typeof createContext>;
  busy: boolean;
  bound: boolean;
}
interface Task {
  owner: Owner;
  requests: PythonRequest[];
  signal: AbortSignal;
  resolve: (outputs: PythonResult[]) => void;
  reject: (cause: unknown) => void;
  cancel: () => void;
}

// One shared budget covers startup, prewarming and execution, including direct
// runPython calls. A comparison reserves its entire pair atomically.
const slots = new Set<Slot>();
const pending: Task[] = [];
function capacity(): number {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return navigator.hardwareConcurrency <= 2 || (memory !== undefined && memory <= 2) ? 1 : 2;
}

function release(slot: Slot) {
  slots.delete(slot);
  slot.context.dispose();
}

function createSlot(owner: Owner): Slot {
  const slot: Slot = { owner, context: createContext(), busy: false, bound: false };
  slots.add(slot);
  void slot.context.ready.catch(() => {
    if (!slot.busy) release(slot);
  });
  return slot;
}

function prewarm(owner: Owner) {
  if (owner.disposed || pending.length) return;
  let count = [...slots].filter(slot => slot.owner === owner).length;
  while (count < owner.target && slots.size < capacity()) {
    createSlot(owner);
    count++;
  }
}

function take(owner: Owner): Slot {
  const idle = [...slots].filter(slot => !slot.busy);
  // Untouched runtimes can serve any caller. Once a fixed program has run,
  // only this owner can use the environment, until eviction or disposal.
  let slot = idle.find(s => s.owner === owner) ?? idle.find(s => !s.bound);
  if (!slot) {
    if (slots.size >= capacity()) release(idle[0]!);
    slot = createSlot(owner);
  }
  slot.owner = owner;
  slot.busy = true;
  slot.bound = owner.comparison;
  return slot;
}

async function execute(task: Task, width: number) {
  const { owner, requests, signal } = task;
  const reserved: Slot[] = [];
  const cancel = () => reserved.forEach(release);
  const run = async (request: PythonRequest, index: number) => {
    try {
      return await reserved[index]!.context.run(request);
    } catch (error) {
      if (owner.disposed || signal.aborted) throw new Error('已停止运行');
      if (request.side && error instanceof Error) throw new Error('程序 ' + request.side + '：' + error.message);
      throw error;
    }
  };
  try {
    for (let i = 0; i < width; i++) reserved.push(take(owner));
    signal.addEventListener('abort', cancel, { once: true });
    const outputs = width === requests.length
      ? await Promise.all(requests.map(run))
      : [await run(requests[0]!, 0), await run(requests[1]!, 0)];
    if (owner.disposed || signal.aborted) throw new Error('已停止运行');
    if (owner.comparison) {
      for (const slot of reserved) slot.busy = false;
    } else {
      cancel(); // Arbitrary code always gets a single-use runtime.
    }
    task.resolve(outputs);
  } catch (error) {
    cancel(); // A failed or cancelled pair must release both sides.
    task.reject(error);
  } finally {
    signal.removeEventListener('abort', cancel);
    drain();
    prewarm(owner);
  }
}

function drain() {
  while (pending.length) {
    const task = pending[0]!;
    const width = Math.min(capacity(), task.requests.length);
    if ([...slots].filter(s => s.busy).length + width > capacity()) return;
    pending.shift();
    task.signal.removeEventListener('abort', task.cancel);
    // Cancelling a batch can free slots before all its abort handlers have run.
    if (task.owner.disposed || task.signal.aborted) {
      task.reject(new Error('已停止运行'));
      continue;
    }
    void execute(task, width);
  }
}

function schedule(owner: Owner, requests: PythonRequest[], signal: AbortSignal): Promise<PythonResult[]> {
  return new Promise((resolve, reject) => {
    if (owner.disposed || signal.aborted) return reject(new Error('已停止运行'));
    const task: Task = {
      owner, requests, signal, resolve, reject,
      cancel() {
        const index = pending.indexOf(task);
        if (index < 0) return;
        pending.splice(index, 1);
        signal.removeEventListener('abort', task.cancel);
        reject(new Error('已停止运行'));
        if (!owner.disposed) drain();
      },
    };
    signal.addEventListener('abort', task.cancel, { once: true });
    pending.push(task);
    drain();
  });
}

function dispose(owner: Owner) {
  owner.disposed = true;
  for (const task of [...pending]) if (task.owner === owner) task.cancel();
  for (const slot of slots) if (slot.owner === owner) release(slot);
  drain();
}

function ready(owner: Owner) {
  prewarm(owner);
  return Promise.all([...slots].filter(s => s.owner === owner).map(s => s.context.ready));
}

/** A normal programming question can only reuse blank, prewarmed runtimes. */
export function createPythonRunner(sampleCount = 2) {
  const owner = { target: sampleCount, disposed: false, comparison: false };
  prewarm(owner);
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
  const owner = { target: 2, disposed: false, comparison: true };
  const fixed = { A: programs.A, B: programs.B };
  prewarm(owner);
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
  const owner = { target: 'programs' in structure ? 2 : 1, disposed: false, comparison: true };
  prewarm(owner);
  return {
    async ready() { await ready(owner); },
    run(revision: number, selection: OrderAnswer | ComparisonAnswer, signal: AbortSignal, progress?: TestProgress) {
      return executeTests((requests, abort) => schedule(owner, requests, abort), structure, revision, selection, signal, progress);
    },
    dispose: () => dispose(owner),
  };
}

export async function runStructuredTests(
  structure: StructuredV2, revision: number, selection: OrderAnswer | ComparisonAnswer,
  signal: AbortSignal, progress?: TestProgress,
) {
  const runner = createStructuredRunner(structure);
  try { return await runner.run(revision, selection, signal, progress); }
  finally { runner.dispose(); }
}
