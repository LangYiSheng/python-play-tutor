import { existsSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const COMPRESSIBLE_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.json', '.svg', '.wasm']);
const MIN_BYTES = 1024;

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('Usage: node scripts/precompress-dist.mjs <dir1> [dir2 ...]');
  process.exit(1);
}

let written = 0;
let skipped = 0;
let totalRawBytes = 0;
let totalGzBytes = 0;

function precompressDir(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      precompressDir(fullPath);
      continue;
    }
    if (!entry.isFile()) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!COMPRESSIBLE_EXTENSIONS.has(ext)) continue;

    const stat = statSync(fullPath);
    if (stat.size <= MIN_BYTES) {
      skipped++;
      continue;
    }

    const raw = readFileSync(fullPath);
    const compressed = gzipSync(raw, { level: 9 });
    if (compressed.byteLength >= raw.byteLength) {
      skipped++;
      continue;
    }

    const gzPath = `${fullPath}.gz`;
    writeFileSync(gzPath, compressed);
    utimesSync(gzPath, stat.atime, stat.mtime);
    written++;
    totalRawBytes += raw.byteLength;
    totalGzBytes += compressed.byteLength;
  }
}

for (const rawTarget of targets) {
  const absTarget = path.resolve(rawTarget);
  if (!existsSync(absTarget) || !statSync(absTarget).isDirectory()) {
    console.error(`Target directory does not exist: ${absTarget}`);
    process.exit(1);
  }
  precompressDir(absTarget);
}

const savedPct = totalRawBytes > 0 ? (((totalRawBytes - totalGzBytes) / totalRawBytes) * 100).toFixed(1) : '0.0';
console.log(
  `Precompressed ${written} files (${totalRawBytes} -> ${totalGzBytes} bytes, -${savedPct}%, skipped ${skipped}) across ${targets.length} dir(s).`,
);
