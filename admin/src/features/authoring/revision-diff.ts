export type Line = { text: string; code: boolean; label?: string };
export type DiffLine = Line & {
  action: "same" | "delete" | "insert";
  parts?: { text: string; changed: boolean }[];
};

// Exact common subsequence for normal question sections. Bound the matrix for
// pasted programs and long explanations, retaining equal lines at both ends.
function common(a: string[], b: string[]) {
  const pairs: [number, number][] = [];
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && a[start] === b[start]) {
    pairs.push([start, start]);
    start++;
  }
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const height = endA - start, width = endB - start;
  if (height && width && height * width <= 250_000) {
    const stride = width + 1;
    const lengths = new Uint16Array((height + 1) * stride);
    for (let i = height - 1; i >= 0; i--) {
      for (let j = width - 1; j >= 0; j--) {
        const k = i * stride + j;
        lengths[k] = a[i + start] === b[j + start]
          ? 1 + lengths[k + stride + 1]
          : Math.max(lengths[k + stride], lengths[k + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < height && j < width) {
      const k = i * stride + j;
      if (a[i + start] === b[j + start]) pairs.push([start + i++, start + j++]);
      else if (lengths[k + stride] >= lengths[k + 1]) i++;
      else j++;
    }
  } else if (height && width) {
    // Linear fallback. Consume each possible match at most once.
    const targets = new Map<string, number[]>();
    for (let j = endB - 1; j >= start; j--) {
      const matches = targets.get(b[j]) ?? [];
      matches.push(j);
      targets.set(b[j], matches);
    }
    let next = start;
    for (let i = start; i < endA; i++) {
      const matches = targets.get(a[i]);
      if (!matches) continue;
      while (matches.length && matches[matches.length - 1] < next) matches.pop();
      const j = matches.pop();
      if (j !== undefined) {
        pairs.push([i, j]);
        next = j + 1;
      }
    }
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) pairs.push([i, j]);
  return pairs;
}

function inline(chars: string[], unchanged: Set<number>): DiffLine["parts"] {
  if (unchanged.size === chars.length) return;
  const parts: NonNullable<DiffLine["parts"]> = [];
  for (let i = 0; i < chars.length; i++) {
    const changed = !unchanged.has(i);
    const last = parts[parts.length - 1];
    if (last?.changed === changed) last.text += chars[i];
    else parts.push({ text: chars[i], changed });
  }
  return parts;
}

function highlight(old: DiffLine, next: DiffLine) {
  if (old.code !== next.code || old.label !== next.label || !old.text || !next.text) return;
  const a = Array.from(old.text), b = Array.from(next.text);
  const matches = common(a, b);
  // Keep an entirely rewritten line together instead of highlighting scattered words.
  if (matches.length < Math.max(a.length, b.length) * 0.35) return;
  old.parts = inline(a, new Set(matches.map(([i]) => i)));
  next.parts = inline(b, new Set(matches.map(([, j]) => j)));
}

function runs(lines: DiffLine[]) {
  const result: DiffLine[][] = [];
  for (const line of lines) {
    const last = result.at(-1);
    if (last && last[0].code === line.code) last.push(line);
    else result.push([line]);
  }
  return result;
}

// A complete rewrite may have no common line between prompt and program.
// Pair prose with prose and code with code, preserving the order on each side.
function changes(result: DiffLine[], removed: DiffLine[], added: DiffLine[]) {
  const a = runs(removed), b = runs(added);
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (a[i]?.[0].code !== b[j]?.[0].code) {
      result.push(...(a.length - i >= b.length - j ? a[i++] : b[j++]));
      continue;
    }
    const old = a[i++], next = b[j++];
    for (let k = 0; k < Math.min(old.length, next.length); k++) highlight(old[k], next[k]);
    result.push(...old, ...next);
  }
}

export function lineDiff(before: Line[], after: Line[]): DiffLine[] {
  const key = (line: Line) => JSON.stringify([line.label, line.code, line.text]);
  const pairs = common(before.map(key), after.map(key));
  pairs.push([before.length, after.length]);
  const result: DiffLine[] = [];
  let left = 0, right = 0;
  for (const [i, j] of pairs) {
    const removed = before.slice(left, i).map(line => ({ ...line, action: "delete" as const }));
    const added = after.slice(right, j).map(line => ({ ...line, action: "insert" as const }));
    if (removed.length && added.length) changes(result, removed, added);
    else result.push(...removed, ...added);
    if (i < before.length) result.push({ ...before[i], action: "same" });
    left = i + 1;
    right = j + 1;
  }
  return result;
}
