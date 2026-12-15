import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkContracts,
  extractPythonLiteralUnion,
  extractRegexPattern,
  extractScalePools,
  extractTsObjectKeys,
} from '../check-contracts.mjs';

test('live repository satisfies all cross-stack contract invariants', () => {
  const { checks, errors } = checkContracts();
  assert.ok(checks >= 12, `expected at least 12 contract checks, got ${checks}`);
  assert.deepEqual(errors, []);
});

test('extracts Python Literal unions and TypeScript top-level object keys accurately', () => {
  const py = 'QuestionKind = Literal["single_choice", "python"]\n';
  assert.deepEqual(extractPythonLiteralUnion(py, 'QuestionKind'), ['single_choice', 'python']);
  const ts = `
export const questionTypes = {
  single_choice: {
    nested: { a: 1 },
  },
  python: {
    label: '编程题',
  },
} satisfies Record<string, unknown>;
`;
  assert.deepEqual(extractTsObjectKeys(ts, 'questionTypes'), ['single_choice', 'python']);
});

test('extracts regex patterns and scale pools consistently across Python and TypeScript', () => {
  const pyRe = 'FILL_START_RE = re.compile(\n    r"^# ===$"\n)\n';
  const tsRe = 'export const FILL_START_RE =\n  /^# ===$/;\n';
  assert.equal(extractRegexPattern(pyRe, 'FILL_START_RE', 'py'), '^# ===$');
  assert.equal(extractRegexPattern(tsRe, 'FILL_START_RE', 'ts'), '^# ===$');

  const pyPools = `
SCALE_POOLS = {
    "compact": ((44, 34), (46, 36)),
    "standard": ((54, 42),),
    "expansive": ((64, 50),),
}
`;
  const tsPools = `
export const SCALE_POOLS = {
  compact: [
    [44, 34],
    [46, 36],
  ],
  standard: [
    [54, 42],
  ],
  expansive: [
    [64, 50],
  ],
};
`;
  assert.deepEqual(extractScalePools(pyPools, 'py'), extractScalePools(tsPools, 'ts'));
});

test('resolves nested question groups and fails closed on unknown or circular aliases', () => {
  const source = [
    'Base = Literal["fill", "boolean"]',
    'Practice = Literal[Base, "code_compare"]',
    'Alias = Practice',
    'QuestionKind = Literal[Alias, "python"]',
  ].join('\r\n');
  assert.deepEqual(extractPythonLiteralUnion(source, 'QuestionKind'), ['fill', 'boolean', 'code_compare', 'python']);
  assert.equal(extractPythonLiteralUnion('A = Literal[Unknown, "python"]', 'A'), null);
  assert.equal(extractPythonLiteralUnion('A = B\nB = Literal[A, "python"]', 'A'), null);
});
