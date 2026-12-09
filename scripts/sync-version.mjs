import { readFileSync, writeFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const args = process.argv.slice(2)
if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
  throw new Error('Usage: node scripts/sync-version.mjs [--check]')
}
const checkOnly = args.includes('--check')
const version = readFileSync(new URL('VERSION', root), 'utf8').trim()
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error('Invalid version in VERSION')
}

function jsonVersion(source, field) {
  const data = JSON.parse(source)
  if (typeof data[field] !== 'string') throw new Error(`Missing string field ${field}`)
  if (data[field] === version) return source
  data[field] = version
  const indent = source.match(/\n([ \t]+)"/)?.[1]
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  return JSON.stringify(data, null, indent).replaceAll('\n', newline) + (source.endsWith('\n') ? newline : '')
}

function lockfileVersion(source) {
  const data = JSON.parse(source)
  let dirty = false
  if (typeof data.version !== 'string') throw new Error('Missing string field version in lockfile')
  if (data.version !== version) {
    data.version = version
    dirty = true
  }
  if (data.packages && typeof data.packages === 'object' && data.packages[''] && typeof data.packages[''] === 'object') {
    if (data.packages[''].version !== version) {
      data.packages[''].version = version
      dirty = true
    }
  }
  if (!dirty) return source
  const indent = source.match(/\n([ \t]+)"/)?.[1]
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  return JSON.stringify(data, null, indent).replaceAll('\n', newline) + (source.endsWith('\n') ? newline : '')
}

function replaceVersion(source, pattern, field) {
  if (!pattern.test(source)) throw new Error(`Missing ${field}`)
  return source.replace(pattern, (_, before, quote) => before + quote + version + quote)
}

const targets = [
  ['frontend/package.json', source => jsonVersion(source, 'version')],
  ['frontend/package-lock.json', source => lockfileVersion(source)],
  ['admin/package.json', source => jsonVersion(source, 'version')],
  ['admin/package-lock.json', source => lockfileVersion(source)],
  ['backend/pyproject.toml', source => replaceVersion(source,
    /(^\[project\][^\S\r\n]*\r?\n(?:(?!\[)[^\r\n]*\r?\n)*?version\s*=\s*)(["'])[^"'\r\n]*\2/m, '[project].version')],
  ['backend/app/main.py', source => replaceVersion(source,
    /^(APP_VERSION[ \t]*=[ \t]*)(["'])[^"'\r\n]*\2/m, 'APP_VERSION')],
  ['shared/releases.json', source => jsonVersion(source, 'currentVersion')],
]

// Read and validate every target before writing any changed file.
const changes = []
for (const [path, update] of targets) {
  const url = new URL(path, root)
  const source = readFileSync(url, 'utf8')
  const updated = update(source)
  if (updated !== source) changes.push({ path, url, updated })
}

for (const { path, url, updated } of changes) {
  if (checkOnly) {
    console.error(`${path} must match VERSION (${version})`)
    process.exitCode = 1
  } else {
    writeFileSync(url, updated, 'utf8')
    console.log(`Updated ${path} to ${version}`)
  }
}
