/**
 * Deterministic cross-stack contract parity checker.
 *
 * Verifies that shared domain constants, regexes, and schemas stay aligned
 * across backend Python, root `shared/` TypeScript, and dataset scripts
 * without importing runtime application code or connecting to a database.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readText(root, relPath) {
  return readFileSync(path.join(root, relPath), 'utf8');
}

function extractStringLiterals(block) {
  return [...block.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
}

export function extractPythonLiteralUnion(source, name) {
  // Follow named Literal groups and simple aliases without importing the application.
  const types = new Map();
  const definitions = /^(\w+)[ \t]*=[ \t]*(?:Literal\[([^\]]+)\]|(\w+))[ \t]*(?:#.*)?\r?$/gm;
  for (const [, key, literals, alias] of source.matchAll(definitions)) {
    types.set(key, alias ? [alias] : literals.split(',').map(value => value.trim()).filter(Boolean));
  }
  function expand(key, path) {
    const members = types.get(key);
    if (!members?.length || path.includes(key)) return null;
    const values = [];
    for (const member of members) {
      const literal = member.match(/^(["'])([^"']+)\1$/);
      if (literal) values.push(literal[2]);
      else {
        const nested = expand(member, [...path, key]);
        if (!nested) return null;
        values.push(...nested);
      }
    }
    return values;
  }
  return expand(name, []);
}

export function extractPythonTuple(source, name) {
  const match = source.match(new RegExp(`^${name}\\s*=\\s*\\(([^)]+)\\)`, 'm'));
  if (!match) return null;
  return extractStringLiterals(match[1]);
}

export function extractTsConstArray(source, name) {
  const match = source.match(new RegExp(`export const ${name}[^=]*=\\s*\\[([\\s\\S]*?)\\]\\s*as const`, 'm'));
  if (!match) return null;
  return extractStringLiterals(match[1]);
}

export function extractTsObjectKeys(source, name) {
  const start = source.indexOf(`export const ${name}`);
  if (start < 0) return null;
  const open = source.indexOf('{', start);
  if (open < 0) return null;
  let depth = 0;
  let end = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) return null;
  const body = source.slice(open + 1, end);
  // Capture top-level keys only (depth 0 inside body).
  const keys = [];
  let inner = 0;
  for (const line of body.split(/\r?\n/)) {
    if (inner === 0) {
      const m = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
      if (m) keys.push(m[1]);
    }
    for (const ch of line) {
      if (ch === '{') inner++;
      else if (ch === '}') inner--;
    }
  }
  return keys;
}

export function extractIntConst(source, name) {
  const m = source.match(new RegExp(`(?:export const\\s+)?${name}\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
}

export function extractRegexPattern(source, name, lang) {
  if (lang === 'py') {
    const m = source.match(new RegExp(`${name}\\s*=\\s*re\\.compile\\(\\s*r"([^"]+)"`, 'm'));
    return m ? m[1] : null;
  }
  const m = source.match(new RegExp(`export const ${name}\\s*=\\s*/([^/]+)/`, 'm'));
  return m ? m[1] : null;
}

export function extractScalePools(source, lang) {
  const result = {};
  const openCh = lang === 'py' ? '(' : '[';
  const closeCh = lang === 'py' ? ')' : ']';
  for (const scale of ['compact', 'standard', 'expansive']) {
    const keyRe = lang === 'py' ? new RegExp(`"${scale}"\\s*:\\s*\\(`) : new RegExp(`\\b${scale}\\s*:\\s*\\[`);
    const m = keyRe.exec(source);
    if (!m) return null;
    const start = m.index + m[0].length - 1;
    let depth = 0;
    let end = -1;
    for (let i = start; i < source.length; i++) {
      if (source[i] === openCh) depth++;
      else if (source[i] === closeCh) {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) return null;
    const body = source.slice(start + 1, end);
    const pairs = [...body.matchAll(/[(\[]\s*(\d+)\s*,\s*(\d+)\s*[)\]]/g)].map((p) => [Number(p[1]), Number(p[2])]);
    result[scale] = pairs;
  }
  return result;
}

export function checkContracts(root = defaultRoot) {
  const errors = [];
  const checks = [];

  const checkEqual = (label, leftName, leftVal, rightName, rightVal) => {
    checks.push(label);
    if (leftVal === null || rightVal === null) {
      errors.push(`${label}: 无法解析契约常量（${leftName}=${JSON.stringify(leftVal)}, ${rightName}=${JSON.stringify(rightVal)}）`);
      return;
    }
    const a = JSON.stringify(leftVal);
    const b = JSON.stringify(rightVal);
    if (a !== b) {
      errors.push(`${label}: 跨端契约漂移\n  ${leftName}: ${a}\n  ${rightName}: ${b}`);
    }
  };

  // 1. QuestionKind parity
  const pyQTypes = readText(root, 'backend/app/question_types.py');
  const tsQTypes = readText(root, 'shared/questions.ts');
  const pyKinds = extractPythonLiteralUnion(pyQTypes, 'QuestionKind');
  const tsKinds = extractTsObjectKeys(tsQTypes, 'questionTypes');
  checkEqual(
    'QuestionKind 集合',
    'backend/app/question_types.py',
    pyKinds ? [...pyKinds].sort() : null,
    'shared/questions.ts',
    tsKinds ? [...tsKinds].sort() : null,
  );

  for (const [pyName, tsName] of [['CoreObjectiveKind', 'coreObjectiveKinds'], ['StructuredKind', 'structuredKinds']]) {
    checkEqual(pyName, 'backend/app/question_types.py', extractPythonLiteralUnion(pyQTypes, pyName),
      'shared/questions.ts', extractTsConstArray(tsQTypes, tsName));
  }

  // 2. Password policy parity
  const pyPwd = readText(root, 'backend/app/password_policy.py');
  const tsPwd = readText(root, 'shared/password-policy.ts');
  checkEqual(
    'MIN_PASSWORD_LENGTH',
    'backend/app/password_policy.py',
    extractIntConst(pyPwd, 'MIN_PASSWORD_LENGTH'),
    'shared/password-policy.ts',
    extractIntConst(tsPwd, 'MIN_PASSWORD_LENGTH'),
  );
  checkEqual(
    'MAX_PASSWORD_LENGTH',
    'backend/app/password_policy.py',
    extractIntConst(pyPwd, 'MAX_PASSWORD_LENGTH'),
    'shared/password-policy.ts',
    extractIntConst(tsPwd, 'MAX_PASSWORD_LENGTH'),
  );

  // 3. Coding question subtypes, usages & fill-marker regex parity
  const pyCoding = readText(root, 'backend/app/coding_questions.py');
  const tsCoding = readText(root, 'shared/codingQuestions.ts');
  const scriptCoding = readText(root, 'scripts/coding_dataset/schema.py');
  checkEqual('CODING_TYPES (backend vs shared)', 'backend/app/coding_questions.py', extractPythonTuple(pyCoding, 'CODING_TYPES'), 'shared/codingQuestions.ts', extractTsConstArray(tsCoding, 'CODING_TYPES'));
  checkEqual('CODING_TYPES (backend vs dataset)', 'backend/app/coding_questions.py', extractPythonTuple(pyCoding, 'CODING_TYPES'), 'scripts/coding_dataset/schema.py', extractPythonTuple(scriptCoding, 'CODING_TYPES'));
  checkEqual('CODING_USAGES (backend vs shared)', 'backend/app/coding_questions.py', extractPythonTuple(pyCoding, 'CODING_USAGES'), 'shared/codingQuestions.ts', extractTsConstArray(tsCoding, 'CODING_USAGES'));
  checkEqual('QUESTION_USAGES (backend vs shared)', 'backend/app/coding_questions.py', extractPythonTuple(pyCoding, 'QUESTION_USAGES'), 'shared/codingQuestions.ts', extractTsConstArray(tsCoding, 'QUESTION_USAGES'));

  const pyFillStart = extractRegexPattern(pyCoding, 'FILL_START_RE', 'py');
  const tsFillStart = extractRegexPattern(tsCoding, 'FILL_START_RE', 'ts');
  const dsFillStart = extractRegexPattern(scriptCoding, 'FILL_START_RE', 'py');
  const pyFillEnd = extractRegexPattern(pyCoding, 'FILL_END_RE', 'py');
  const tsFillEnd = extractRegexPattern(tsCoding, 'FILL_END_RE', 'ts');
  const dsFillEnd = extractRegexPattern(scriptCoding, 'FILL_END_RE', 'py');
  checkEqual('FILL_START_RE (backend vs shared)', 'backend/app/coding_questions.py', pyFillStart, 'shared/codingQuestions.ts', tsFillStart);
  checkEqual('FILL_START_RE (backend vs dataset)', 'backend/app/coding_questions.py', pyFillStart, 'scripts/coding_dataset/schema.py', dsFillStart);
  checkEqual('FILL_END_RE (backend vs shared)', 'backend/app/coding_questions.py', pyFillEnd, 'shared/codingQuestions.ts', tsFillEnd);
  checkEqual('FILL_END_RE (backend vs dataset)', 'backend/app/coding_questions.py', pyFillEnd, 'scripts/coding_dataset/schema.py', dsFillEnd);

  // 4. ChapterMap theme order & scale pools parity
  const pyMaps = readText(root, 'backend/app/chapter_maps.py');
  const tsThemes = readText(root, 'shared/world/chapterMap/themes.ts');
  const presetsJson = JSON.parse(readText(root, 'shared/world/chapter_map_presets.json'));
  const tsThemeOrder = extractTsConstArray(tsThemes, 'CHAPTER_THEME_ORDER');
  checkEqual('CHAPTER_THEME_ORDER (themes.ts vs presets.json)', 'shared/world/chapterMap/themes.ts', tsThemeOrder, 'shared/world/chapter_map_presets.json', presetsJson.theme_order ?? null);
  checkEqual('SCALE_POOLS (backend vs shared)', 'backend/app/chapter_maps.py', extractScalePools(pyMaps, 'py'), 'shared/world/chapterMap/themes.ts', extractScalePools(tsThemes, 'ts'));

  return { checks: checks.length, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { checks, errors } = checkContracts();
  for (const error of errors) console.error(error);
  console.log(`跨端契约校验：检查 ${checks} 项跨端不变量，${errors.length} 个错误。`);
  process.exitCode = errors.length ? 1 : 0;
}
