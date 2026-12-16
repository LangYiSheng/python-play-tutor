import { createContext, type PythonRequest, type PythonResult } from './pythonRunnerContext';

interface Owner {
  comparison: boolean;
  target: number;
  generation: number;
  disposed: boolean;
}
interface Slot {
  owner?: Owner;
  context: ReturnType<typeof createContext>;
  phase: 'starting' | 'blank' | 'restricted' | 'resetting';
  busy: boolean;
}
interface Task {
  owner: Owner;
  requests: PythonRequest[];
  signal: AbortSignal;
  resolve: (outputs: PythonResult[]) => void;
  reject: (cause: unknown) => void;
  cancel: () => void;
}

// Every iframe counts against this page's budget, even while starting or resetting.
const slots = new Set<Slot>();
const pending: Task[] = [];
let generation = 0;
let session: ReturnType<typeof townSession> | undefined;
function capacity(): number {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return navigator.hardwareConcurrency <= 2 || (memory !== undefined && memory <= 2) ? 1 : 2;
}
const stopped = () => new Error('已停止运行');
const expired = (owner: Owner) => owner.disposed || owner.generation !== generation;
const hidden = () => document.visibilityState === 'hidden';

function release(slot: Slot) {
  if (slots.delete(slot)) slot.context.dispose();
}

function createSlot(owner?: Owner): Slot {
  const slot: Slot = {
    owner, phase: 'starting', busy: false,
    context: createContext(() => {
      if (!slots.has(slot)) return;
      session?.backoff();
      // An idle worker can also fail while its paired worker is still running.
      // The reset handler releases its own slot and wakes waiting requests.
      if (slot.phase !== 'resetting') release(slot);
    }),
  };
  slots.add(slot);
  void slot.context.ready.then(() => {
    if (!slots.has(slot)) return;
    slot.phase = 'blank';
    session?.refill();
  }, () => {});
  return slot;
}

function townSession(reuseStructured: boolean) {
  let delay = 1000;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let trim: ReturnType<typeof setTimeout>;
  let cancelIdle: (() => void) | undefined;
  let enabled = false, reduced = false;

  function refill() {
    if (!enabled || hidden() || pending.length || retry) return;
    if (reduced) {
      for (const slot of slots) if (!slot.busy && slots.size > 1) release(slot);
      return;
    }
    // Start the spare only after the first interpreter has booted.
    if (!slots.size || (slots.size < capacity() && [...slots].some(s => s.phase !== 'starting'))) {
      createSlot();
    }
    if (slots.size === capacity() && [...slots].every(s => s.phase !== 'starting')) delay = 1000;
  }

  function backoff() {
    if (retry) return;
    retry = setTimeout(() => { retry = undefined; refill(); }, delay);
    delay = Math.min(30000, delay * 2);
  }

  function activity() {
    if (hidden()) return;
    enabled = true;
    reduced = false;
    clearTimeout(trim);
    trim = setTimeout(() => { reduced = true; refill(); }, 120000);
  }

  function visibility() {
    cancelIdle?.();
    clearTimeout(trim);
    if (hidden()) {
      enabled = false;
      trim = setTimeout(() => {
        for (const slot of slots) if (!slot.busy) release(slot);
      }, 60000);
      return;
    }
    const start = () => { activity(); refill(); };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(start, { timeout: 2000 });
      cancelIdle = () => window.cancelIdleCallback(id);
    } else {
      const id = setTimeout(start, 100);
      cancelIdle = () => clearTimeout(id);
    }
  }

  document.addEventListener('visibilitychange', visibility);
  visibility();
  return {
    reuseStructured, refill, activity, backoff,
    get coolingDown() { return retry !== undefined; },
    close() {
      enabled = false;
      cancelIdle?.();
      clearTimeout(retry);
      clearTimeout(trim);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}

function closeSession() {
  generation++;
  session?.close();
  session = undefined;
  for (const task of pending.splice(0)) {
    task.signal.removeEventListener('abort', task.cancel);
    task.reject(stopped());
  }
  for (const slot of slots) release(slot);
}

/** Only the student town opts in. The authoring app still owns short-lived workers. */
export function startPythonSession({ reuseStructured = true } = {}): () => void {
  if (session) closeSession();
  const current = session = townSession(reuseStructured);
  return () => { if (session === current) closeSession(); };
}

function eligible(slot: Slot, owner: Owner) {
  if (slot.busy) return false;
  if (slot.phase !== 'restricted') return true;
  return owner.comparison && (!slot.owner || slot.owner === owner);
}

function prewarm(owner: Owner) {
  if (expired(owner) || !owner.target || pending.length || (session && (hidden() || session.coolingDown))) return;
  const target = Math.min(owner.target, capacity());
  if (session && !owner.comparison) {
    // Swap out idle restricted environments before an open-ended practice run.
    let blanks = [...slots].filter(s => eligible(s, owner)).length;
    for (const slot of slots) {
      if (blanks >= target) break;
      if (!slot.owner && (slot.phase === 'restricted' || slot.phase === 'resetting')) {
        release(slot);
        blanks++;
      }
    }
  }
  while (slots.size < target) createSlot(owner);
}

export function createOwner(comparison: boolean, target: number): Owner {
  const owner = { comparison, target, generation, disposed: false };
  if (target) session?.activity();
  prewarm(owner);
  return owner;
}

function take(owner: Owner): Slot {
  const idle = [...slots].filter(s => eligible(s, owner));
  const restricted = idle.filter(s => s.phase === 'restricted');
  let slot = restricted.find(s => s.owner === owner) ?? restricted[0]
    ?? idle.find(s => s.phase === 'blank') ?? idle[0];
  if (!slot) {
    if (slots.size >= capacity()) release([...slots].find(s => !s.busy)!);
    slot = createSlot(owner);
  }
  slot.owner = owner;
  slot.busy = true;
  return slot;
}

async function execute(task: Task, width: number) {
  const { owner, requests, signal } = task;
  const reserved: Slot[] = [];
  const cancel = () => {
    if (signal.aborted && !expired(owner)) session?.backoff();
    reserved.forEach(release);
  };
  const check = () => {
    if (expired(owner) || signal.aborted) throw stopped();
  };
  const run = async (request: PythonRequest, index: number) => {
    check();
    const slot = reserved[index]!;
    if (owner.comparison) slot.phase = 'restricted';
    try {
      return await slot.context.run(request);
    } catch (error) {
      check();
      if (request.side && error instanceof Error) throw new Error('程序 ' + request.side + '：' + error.message);
      throw error;
    }
  };
  try {
    for (let i = 0; i < width; i++) reserved.push(take(owner));
    signal.addEventListener('abort', cancel, { once: true });
    const startup = await Promise.allSettled(reserved.map(slot => slot.context.ready));
    check();
    // Only a failed startup can fail over, and only before posting any program.
    for (let i = startup.length - 1; i >= 0; i--) {
      const status = startup[i]!;
      if (status.status === 'fulfilled') continue;
      release(reserved.splice(i, 1)[0]!);
      if (!session || !requests.length) throw status.reason;
      if (!reserved.length) {
        if (![...slots].some(s => eligible(s, owner) && s.phase !== 'starting')) throw status.reason;
        reserved.push(take(owner));
      }
    }
    const outputs = reserved.length >= requests.length
      ? await Promise.all(requests.map(run))
      : [await run(requests[0]!, 0), await run(requests[1]!, 0)];
    check();
    if (owner.comparison || !requests.length) {
      for (const slot of reserved) slot.busy = false;
    } else {
      cancel(); // Arbitrary code always gets a single-use runtime.
    }
    task.resolve(outputs);
  } catch (error) {
    cancel();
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
    const { owner, requests } = task;
    // An empty task is a readiness barrier; reserve at least one real slot.
    let width = Math.min(capacity(), requests.length || Math.max(1, owner.target));
    if (session && requests.length === 2 &&
        [...slots].filter(s => eligible(s, owner) && s.phase !== 'starting').length === 1) {
      width = 1;
    }
    if ([...slots].filter(s => s.busy).length + width > capacity()) return;
    pending.shift();
    task.signal.removeEventListener('abort', task.cancel);
    if (expired(owner) || task.signal.aborted) {
      task.reject(stopped());
      continue;
    }
    void execute(task, width);
  }
  session?.refill();
}

export function schedule(owner: Owner, requests: PythonRequest[], signal: AbortSignal): Promise<PythonResult[]> {
  return new Promise((resolve, reject) => {
    if (expired(owner) || signal.aborted) return reject(stopped());
    session?.activity();
    const task: Task = {
      owner, requests, signal, resolve, reject,
      cancel() {
        const index = pending.indexOf(task);
        if (index < 0) return;
        pending.splice(index, 1);
        signal.removeEventListener('abort', task.cancel);
        reject(stopped());
        if (!expired(owner)) drain();
      },
    };
    signal.addEventListener('abort', task.cancel, { once: true });
    pending.push(task);
    drain();
  });
}

function reset(slot: Slot) {
  slot.phase = 'resetting';
  slot.busy = true;
  void slot.context.reset().then(() => {
    if (!slots.has(slot)) return;
    slot.phase = 'restricted';
    slot.busy = false;
    drain();
  }, () => {
    if (!slots.has(slot)) return;
    release(slot);
    drain();
  });
}

export function dispose(owner: Owner) {
  if (expired(owner)) return;
  owner.disposed = true;
  for (const task of [...pending]) if (task.owner === owner) task.cancel();
  for (const slot of slots) {
    if (slot.owner !== owner) continue;
    slot.owner = undefined;
    if (slot.busy || !session) release(slot);
    else if (slot.phase === 'restricted') {
      if (session.reuseStructured) reset(slot);
      else release(slot);
    }
  }
  drain();
}

export async function ready(owner: Owner): Promise<void[]> {
  await schedule(owner, [], new AbortController().signal);
  return [];
}
