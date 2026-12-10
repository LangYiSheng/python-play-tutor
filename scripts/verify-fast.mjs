/**
 * Unified fast local verification runner for deterministic repository guardrails.
 *
 * Runs all zero-database static checks (module boundaries, Python import DAG,
 * cross-stack contracts, docs links, world/library geometry, asset existence,
 * version sync, and script unit tests) in one command.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resolvePython() {
  const candidates = [
    path.join(root, 'backend', '.venv', 'Scripts', 'python.exe'),
    path.join(root, 'backend', '.venv', 'bin', 'python'),
    'python3',
    'python',
  ];
  for (const candidate of candidates) {
    if (candidate.includes(path.sep)) {
      if (existsSync(candidate)) return candidate;
    } else {
      const probe = spawnSync(candidate, ['--version'], { stdio: 'ignore' });
      if (probe.status === 0) return candidate;
    }
  }
  throw new Error('找不到可用的 Python 解释器（未发现 backend/.venv 或 PATH 中的 python）');
}

const python = resolvePython();
const steps = [
  { name: 'scripts-js-tests', cmd: process.execPath, args: ['--test', 'scripts/tests/module-boundaries.test.mjs', 'scripts/tests/check-contracts.test.mjs'] },
  { name: 'scripts-py-tests', cmd: python, args: ['-m', 'unittest', 'discover', '-s', 'scripts/tests', '-p', 'test_*.py'] },
  { name: 'module-boundaries', cmd: process.execPath, args: ['scripts/check-modules.mjs'] },
  { name: 'python-imports', cmd: python, args: ['scripts/check-python-imports.py'] },
  { name: 'cross-stack-contracts', cmd: process.execPath, args: ['scripts/check-contracts.mjs'] },
  { name: 'docs-links', cmd: process.execPath, args: ['scripts/check-docs.mjs'] },
  { name: 'world-config', cmd: process.execPath, args: ['scripts/validate-world.mjs'] },
  { name: 'library-geometry', cmd: process.execPath, args: ['scripts/generate-library.mjs', '--check'] },
  { name: 'world-atlases', cmd: python, args: ['scripts/build_world_atlases.py', '--check'] },
  { name: 'asset-audit', cmd: process.execPath, args: ['scripts/audit-assets.mjs'] },
  { name: 'version-sync', cmd: process.execPath, args: ['scripts/sync-version.mjs', '--check'] },
];

const started = Date.now();
let failed = 0;

for (const step of steps) {
  const t0 = Date.now();
  const res = spawnSync(step.cmd, step.args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  });
  const ms = Date.now() - t0;
  if (res.status === 0) {
    console.log(`[PASS] ${step.name} (${ms}ms)`);
  } else {
    failed++;
    console.error(`[FAIL] ${step.name} (exit=${res.status}, ${ms}ms)`);
    if (res.stdout?.trim()) console.error(res.stdout.trim());
    if (res.stderr?.trim()) console.error(res.stderr.trim());
  }
}

const totalSec = ((Date.now() - started) / 1000).toFixed(2);
console.log(`\n快速护栏汇总：${steps.length - failed}/${steps.length} 通过，${failed} 失败（耗时 ${totalSec}s）。`);
process.exitCode = failed ? 1 : 0;
