import policy from './compare_policy.py?raw';

/** Each context belongs to one browser-isolated Worker. */
export interface PythonResult { stdout: string; stderr: string }
export interface PythonRequest {
  code: string; input: string; side?: 'A' | 'B'; pair?: boolean; runner?: 'solve' | 'stdio';
}
interface RuntimeBundle {
  pyodideJs: string;
  asmJs: string;
  lockJson: ArrayBuffer;
  stdlibZip: ArrayBuffer;
  wasm: ArrayBuffer;
}
const runtimePath = '/python-runtime/0.27.7/';
const virtualIndex = 'https://pyodide.local/';
let bundlePromise: Promise<RuntimeBundle> | undefined;

function fetchRuntimeText(base: string, name: string, signal: AbortSignal): Promise<string> {
  return fetch(new URL(name, base), { signal }).then(res => {
    if (!res.ok) throw new Error('Python运行环境加载失败');
    return res.text();
  });
}

function fetchRuntimeBuffer(base: string, name: string, signal: AbortSignal): Promise<ArrayBuffer> {
  return fetch(new URL(name, base), { signal }).then(res => {
    if (!res.ok) throw new Error('Python运行环境加载失败');
    return res.arrayBuffer();
  });
}

function loadRuntimeBundle(): Promise<RuntimeBundle> {
  if (!bundlePromise) {
    const base = new URL(runtimePath, location.origin).href;
    // A stalled asset download must not poison every subsequent initialization.
    const download = new AbortController();
    const timer = setTimeout(() => download.abort(), 60000);
    bundlePromise = Promise.all([
      fetchRuntimeText(base, 'pyodide.js', download.signal),
      fetchRuntimeText(base, 'pyodide.asm.js', download.signal),
      fetchRuntimeBuffer(base, 'pyodide-lock.json', download.signal),
      fetchRuntimeBuffer(base, 'python_stdlib.zip', download.signal),
      fetchRuntimeBuffer(base, 'pyodide.asm.wasm', download.signal),
    ]).then(([pyodideJs, asmJs, lockJson, stdlibZip, wasm]) => ({
      pyodideJs, asmJs, lockJson, stdlibZip, wasm,
    })).catch(() => {
      download.abort();
      bundlePromise = undefined;
      throw new Error('Python运行环境加载失败');
    }).finally(() => clearTimeout(timer));
  }
  return bundlePromise;
}

// The program and input travel as data, never as part of this wrapper.
// Reuse the compiled function definition within one question. Every call
// creates a fresh namespace, built-ins copy, and independently decoded input.
const comparisonHarness = policy + `
import json

_compiled = {}

def _remember(key, code):
    # A serialized A/B comparison needs both entries. Do not keep every
    # permutation attempted on the same sorting card.
    if len(_compiled) >= 2:
        _compiled.pop(next(iter(_compiled)))
    _compiled[key] = code

def _compare(source, payload, pair):
    if source not in _compiled:
        validate_program(source)
        _remember(source, compile(source, "<solve>", "exec", dont_inherit=True))
    scope = {"__builtins__": SAFE_BUILTINS.copy()}
    try:
        exec(_compiled[source], scope)
        value = json.loads(payload)
        return encode_output(scope["solve"](tuple(value) if pair else value))
    finally:
        scope.clear()

def _run_structured(source, payload, pair, runner):
    key = (runner, source)
    if key not in _compiled:
        try:
            _remember(key, compile_module(source, runner))
        except (ValueError, SyntaxError) as exc:
            cause = exc.__cause__ if isinstance(exc.__cause__, SyntaxError) else exc
            return json.dumps({"status": "compile_error", "error_type": type(cause).__name__})
    try:
        output = run_module(_compiled[key], payload, pair, runner)
    except (MemoryError, SystemError):
        raise
    except Exception as exc:
        return json.dumps({"status": "runtime_error", "error_type": type(exc).__name__})
    actual = output if runner == "stdio" else json.loads(output)
    return json.dumps({"status": "ok", "actual": actual}, ensure_ascii=False)
`;

// Keep only the trusted policy's code object between cards. All its globals
// (including the built-ins allowlist and compiled answers) are per-card.
const restrictedBootstrap = `
import gc
_policy = compile(${JSON.stringify(comparisonHarness)}, "<policy>", "exec", dont_inherit=True)
_card = {}

def _invoke():
    try:
        if not _card:
            exec(_policy, _card)
        if _runner:
            return _card["_run_structured"](_source, _payload, _pair, _runner)
        return _card["_compare"](_source, _payload, _pair)
    finally:
        for key in ("_source", "_payload", "_pair", "_runner"):
            globals().pop(key, None)

def _reset_card():
    _card.clear()
    gc.collect()
`;

const workerMain = `
  onmessage = async ({ data: init }) => {
    onmessage = null;
    const nativeFetch = self.fetch.bind(self);
    const assets = new Map([
      ['${virtualIndex}pyodide-lock.json', [init.lockJson, 'application/json']],
      ['${virtualIndex}python_stdlib.zip', [init.stdlibZip, 'application/zip']],
      ['${virtualIndex}pyodide.asm.wasm', [init.wasm, 'application/wasm']],
    ]);
    self.fetch = async (input) => {
      const key = String(input);
      const hit = assets.get(key);
      if (!hit) throw new TypeError('Failed to fetch');
      assets.delete(key);
      return new Response(hit[0], { status: 200, headers: { 'Content-Type': hit[1] } });
    };
    try {
      let py;
      try {
        py = await loadPyodide({ indexURL: '${virtualIndex}' });
      } finally {
        assets.clear();
        self.fetch = nativeFetch;
      }
      let comparing = false;
      onmessage = ({ data }) => {
        const requestId = data.requestId;
        if (data.reset || data.side || data.runner) {
          try {
            if (data.reset) {
              if (!comparing) throw new Error("尚未初始化受限环境");
              py.runPython('_reset_card()');
              postMessage({ requestId, reset: true });
              return;
            }
            if (!comparing) py.runPython(${JSON.stringify(restrictedBootstrap)});
            comparing = true;
            py.globals.set('_source', data.code);
            py.globals.set('_payload', data.input);
            py.globals.set('_pair', data.pair);
            py.globals.set('_runner', data.runner);
            const stdout = py.runPython('_invoke()');
            postMessage({ requestId, stdout, stderr: '' });
          } catch (error) {
            const message = String(error).trim().split('\\n').pop();
            postMessage({ requestId, error: message.slice(0, 500) || '程序运行失败' });
          }
          return;
        }
        // Arbitrary student code is never run twice or on a comparison worker.
        if (comparing) return;
        onmessage = null;
        let stdout = '', stderr = '';
        const outDecoder = new TextDecoder(), errDecoder = new TextDecoder();
        const append = (old, value) => {
          if (old.length + value.length > 16000) throw Error('输出超过16000字符');
          return old + value;
        };
        py.setStdout({ write: bytes => { stdout = append(stdout, outDecoder.decode(bytes, { stream: true })); return bytes.length; } });
        py.setStderr({ write: bytes => { stderr = append(stderr, errDecoder.decode(bytes, { stream: true })); return bytes.length; } });
        py.globals.set('_exercise_input', data.input);
        py.runPython('import sys, io\\nsys.stdin = io.StringIO(_exercise_input)');
        try { py.runPython(data.code); } catch (e) { stderr = String(e).slice(0, 16000); }
        try { py.runPython('import sys; sys.stdout.flush(); sys.stderr.flush()'); } catch (e) { stderr = String(e).slice(0, 16000); }
        postMessage({ requestId, stdout, stderr });
        close();
      };
      postMessage({ ready: true });
    } catch (e) {
      postMessage({ error: String(e).slice(0, 2000) });
    }
  };`;

export function createContext(onFailure: () => void) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('credentialless', '');
  frame.referrerPolicy = 'no-referrer';
  let bootResolve!: () => void;
  const booted = new Promise<void>(resolve => { bootResolve = resolve; });
  let readyResolve!: () => void, readyReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  // Prewarming can fail before the user presses Run; surface or evict cleanly.
  void ready.catch(() => {});
  let disposed = false, initialized = false;
  let requestId = 0, resetting = false;
  let finish: ((result: PythonResult) => void) | undefined;
  let rejectRun: ((error: Error) => void) | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    bootResolve();
    window.removeEventListener('message', receive);
    frame.contentWindow?.postMessage({ dispose: true }, '*');
    frame.remove();
    readyReject(new Error('已停止运行'));
    rejectRun?.(new Error('已停止运行'));
  };
  const fail = (message: string) => {
    const error = new Error(message);
    readyReject(error); rejectRun?.(error); dispose();
    onFailure();
  };
  const receive = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || disposed) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.boot) { bootResolve(); return; }
    if (data.ready && !initialized) { initialized = true; clearTimeout(timer); readyResolve(); return; }
    if (data.requestId !== undefined && (!finish || data.requestId !== requestId)) return;
    if (typeof data.error === 'string') fail(data.error.slice(0, 2000));
    else if (finish && data.requestId === requestId && (resetting ? data.reset === true
      : typeof data.stdout === 'string' && typeof data.stderr === 'string')) {
      clearTimeout(timer);
      finish(resetting ? { stdout: '', stderr: '' }
        : { stdout: data.stdout.slice(0, 16000), stderr: data.stderr.slice(0, 16000) });
      finish = undefined;
      rejectRun = undefined;
    }
  };
  // Sandbox has zero network access (connect-src 'none'); runtime bytes arrive from parent memory.
  frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'"><script>
    let worker;
    onmessage = e => {
      if (e.source !== parent || !e.data) return;
      if (e.data.dispose) { worker?.terminate(); return; }
      if (e.data.init && !worker) {
        const { pyodideJs, asmJs, lockJson, stdlibZip, wasm } = e.data.init;
        const url = URL.createObjectURL(new Blob([pyodideJs, '\\n;\\n', asmJs, '\\n;\\n', ${JSON.stringify(workerMain).replace(/<\//g, '<\\/')}], { type: 'text/javascript' }));
        worker = new Worker(url); URL.revokeObjectURL(url);
        worker.onmessage = m => parent.postMessage(m.data, '*');
        worker.onerror = () => parent.postMessage({ error: 'Python运行环境加载失败' }, '*');
        worker.postMessage({ lockJson, stdlibZip, wasm }, [lockJson, stdlibZip, wasm]);
        return;
      }
      worker?.postMessage(e.data);
    };
    parent.postMessage({ boot: true }, '*');
  </script>`;
  window.addEventListener('message', receive);
  timer = setTimeout(() => fail('Python环境加载超时，请重试'), 60000);
  document.body.append(frame);
  void Promise.all([loadRuntimeBundle(), booted]).then(([bundle]) => {
    if (!disposed) frame.contentWindow?.postMessage({ init: bundle }, '*');
  }, error => {
    if (!disposed) fail(error instanceof Error ? error.message : 'Python运行环境加载失败');
  });
  async function send(request: PythonRequest | { reset: true }): Promise<PythonResult> {
    await ready;
    if (disposed || finish) throw new Error('已停止运行');
    return new Promise<PythonResult>((resolve, reject) => {
      finish = resolve;
      rejectRun = reject;
      resetting = 'reset' in request;
      timer = setTimeout(() => fail(resetting ? 'Python环境重置超时' : '运行超过5秒，已停止'), 5000);
      frame.contentWindow?.postMessage({ ...request, requestId: ++requestId }, '*');
    });
  }
  return { ready, dispose, run: send, reset: () => send({ reset: true }) };
}
