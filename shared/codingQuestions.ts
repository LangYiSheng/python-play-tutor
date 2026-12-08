/** Shared Python coding-question subtype metadata and fill-code skeleton validation. */

export const CODING_TYPES = ["fill_code", "debug", "design"] as const;
export type CodingType = (typeof CODING_TYPES)[number];

export const codingTypeLabels: Record<CodingType, string> = {
  fill_code: "程序填空",
  debug: "程序改错",
  design: "程序设计",
};

export const CODING_USAGES = ["both", "practice", "assessment"] as const;
export type CodingUsage = (typeof CODING_USAGES)[number];

export const codingUsageLabels: Record<CodingUsage, string> = {
  both: "通用",
  practice: "练习专用",
  assessment: "测验专用",
};

export const QUESTION_USAGES = ["both", "practice", "assessment", "inserted_page"] as const;
export type QuestionUsage = (typeof QUESTION_USAGES)[number];

export const questionUsageLabels: Record<QuestionUsage, string> = {
  both: "通用",
  practice: "练习专用",
  assessment: "测验专用",
  inserted_page: "随堂专用",
};

export const FILL_START_RE =
  /^[ \t\u3000]*#[ \t\u3000]*[=＝]{3,}[ \t\u3000]*填空区(?:[ \t\u3000]*([0-9]+))?[ \t\u3000]*开始[ \t\u3000]*[=＝]{3,}[ \t\u3000]*$/;
export const FILL_END_RE =
  /^[ \t\u3000]*#[ \t\u3000]*[=＝]{3,}[ \t\u3000]*填空区(?:[ \t\u3000]*([0-9]+))?[ \t\u3000]*结束[ \t\u3000]*[=＝]{3,}[ \t\u3000]*$/;

export interface FillSlotRange {
  id: string;
  /** 1-based line number of `# === 填空区 N 开始 ===`. */
  startMarkerLine: number;
  /** 1-based line number of `# === 填空区 N 结束 ===`. */
  endMarkerLine: number;
}

export interface FillTemplate {
  slotIds: string[];
  skeletonSegments: string[][];
  slots: string[][];
  ranges: FillSlotRange[];
  markerLines: number[];
}

export interface FillSlotDescriptor {
  id: string;
  /** 0-based index of this slot. */
  index: number;
  /** Automatically inferred leading indentation applied to non-empty lines of this slot. */
  baseIndent: string;
  /** Initial placeholder lines with `baseIndent` stripped. */
  placeholderLines: string[];
  /** Joined `placeholderLines` text (`placeholderLines.join("\n")`). */
  placeholderText: string;
  /** Whether the initial slot content is only a generic placeholder (e.g. `pass # 请在此替换为你的代码...`). */
  isDefaultPlaceholder: boolean;
  /** Pure Python skeleton lines before this slot with fill markers stripped. */
  skeletonBeforeLines: string[];
  /** 1-based original starter-code line numbers corresponding to `skeletonBeforeLines`. */
  skeletonBeforeLineNumbers: number[];
  /** Pure Python skeleton lines after the last slot (populated on the last slot; empty on earlier slots). */
  skeletonAfterLastLines: string[];
  /** 1-based original starter-code line numbers corresponding to `skeletonAfterLastLines`. */
  skeletonAfterLastLineNumbers: number[];
  /** 1-based line number of `# === 填空区 N 开始 ===` in starter code. */
  startMarkerLine: number;
  /** 1-based line number of `# === 填空区 N 结束 ===` in starter code. */
  endMarkerLine: number;
}

export interface FillSlotExtractionResult {
  ok: boolean;
  values: string[];
  rawSlots?: string[][];
  lossless?: boolean;
}

export interface NormalizedSlotPaste {
  mode: "multi" | "single";
  slots?: string[];
  text?: string;
  notice?: string;
}

export function isCodingType(value: unknown): value is CodingType {
  return typeof value === "string" && (CODING_TYPES as readonly string[]).includes(value);
}

export function isCodingUsage(value: unknown): value is CodingUsage {
  return typeof value === "string" && (CODING_USAGES as readonly string[]).includes(value);
}

export function isQuestionUsage(value: unknown): value is QuestionUsage {
  return typeof value === "string" && (QUESTION_USAGES as readonly string[]).includes(value);
}

export function readCodingType(source: Record<string, unknown> | undefined | null): CodingType | "" {
  const raw = source?.coding_type;
  return isCodingType(raw) ? raw : "";
}

export function readCodingUsage(source: Record<string, unknown> | undefined | null): CodingUsage {
  const raw = source?.usage;
  return isCodingUsage(raw) ? raw : "both";
}

export function readQuestionUsage(source: Record<string, unknown> | undefined | null): QuestionUsage {
  const raw = source?.usage;
  return isQuestionUsage(raw) ? raw : "both";
}

export function readReferenceSolution(answer: unknown): string {
  if (answer && typeof answer === "object" && !Array.isArray(answer) && "reference_solution" in answer) {
    const raw = (answer as { reference_solution?: unknown }).reference_solution;
    return typeof raw === "string" ? raw : "";
  }
  return "";
}

function normCode(code: string): string {
  return code.replace(/^\ufeff/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function normLines(code: string): string[] {
  return normCode(code).split("\n");
}

export function nextFillSlotSnippet(existingCode: string): string {
  const lines = normLines(existingCode);
  let maxId = 0;
  for (const line of lines) {
    const match = FILL_START_RE.exec(line);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxId) maxId = parsed;
    } else if (match) {
      maxId += 1;
    }
  }
  const next = maxId + 1;
  return `# === 填空区 ${next} 开始 ===\npass  # 请在此替换为你的代码（勿删上下两行填空区标记）\n# === 填空区 ${next} 结束 ===`;
}

function normalizeSkeletonSegment(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    if (FILL_START_RE.test(line)) {
      out.push("__FILL_START__");
      continue;
    }
    if (FILL_END_RE.test(line)) {
      out.push("__FILL_END__");
      continue;
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function parseFillTemplate(code: string): { template: FillTemplate | null; error: string | null } {
  const lines = normLines(code);
  const skeletonSegments: string[][] = [];
  const slots: string[][] = [];
  const slotIds: string[] = [];
  const seenIds = new Set<string>();
  const ranges: FillSlotRange[] = [];
  const markerLines: number[] = [];

  let currentSkeleton: string[] = [];
  let currentSlot: string[] | null = null;
  let activeId: string | null = null;
  let activeStartLine = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = lines[i] ?? "";
    const trimmedRight = rawLine.trimEnd();
    const startMatch = FILL_START_RE.exec(rawLine);
    const endMatch = FILL_END_RE.exec(rawLine);

    if (startMatch) {
      if (currentSlot !== null) {
        return { template: null, error: `第 ${lineNo} 行出现嵌套的填空区开始标记` };
      }
      const slotId = startMatch[1] || String(slotIds.length + 1);
      if (seenIds.has(slotId)) {
        return { template: null, error: `第 ${lineNo} 行出现重复的填空区编号：${slotId}` };
      }
      seenIds.add(slotId);
      markerLines.push(lineNo);
      currentSkeleton.push(trimmedRight);
      skeletonSegments.push(currentSkeleton);
      currentSkeleton = [];
      currentSlot = [];
      activeId = slotId;
      activeStartLine = lineNo;
    } else if (endMatch) {
      if (currentSlot === null) {
        return { template: null, error: `第 ${lineNo} 行出现未配对的填空区结束标记` };
      }
      const endId = endMatch[1] || activeId;
      if (endId !== activeId) {
        return {
          template: null,
          error: `第 ${lineNo} 行填空区编号不匹配（开始为 ${activeId}，结束为 ${endId}）`,
        };
      }
      const id = activeId ?? String(slotIds.length + 1);
      markerLines.push(lineNo);
      slots.push(currentSlot);
      slotIds.push(id);
      ranges.push({ id, startMarkerLine: activeStartLine, endMarkerLine: lineNo });
      currentSlot = null;
      activeId = null;
      activeStartLine = 0;
      currentSkeleton = [trimmedRight];
    } else if (currentSlot !== null) {
      currentSlot.push(trimmedRight);
    } else {
      currentSkeleton.push(trimmedRight);
    }
  }

  if (currentSlot !== null) {
    return { template: null, error: `填空区 ${activeId} 缺少结束标记` };
  }
  if (!slotIds.length) {
    return {
      template: null,
      error: "程序填空题缺少 `# === 填空区 1 开始 ===` / `# === 填空区 1 结束 ===` 标记",
    };
  }
  skeletonSegments.push(currentSkeleton);
  return { template: { slotIds, skeletonSegments, slots, ranges, markerLines }, error: null };
}

function sameLines(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Lightweight Python lexical scan verifying markers stay outside strings and bracket depth matches. */
function lexicalMarkerState(
  code: string,
  markerLines: number[],
): { commentLines: Set<number>; depths: Map<number, number>; error: string | null } {
  const src = normCode(code);
  const markerSet = new Set(markerLines);
  const commentLines = new Set<number>();
  const depths = new Map<number, number>();
  let line = 1;
  let depth = 0;
  let i = 0;
  let quote: string | null = null;
  let triple = false;
  let escaped = false;

  while (i < src.length) {
    const ch = src[i] ?? "";
    if (quote) {
      if (ch === "\n") {
        if (!triple && !escaped) {
          return { commentLines, depths, error: `第 ${line} 行存在未闭合的字符串` };
        }
        line += 1;
        escaped = false;
        i += 1;
        continue;
      }
      if (escaped) {
        escaped = false;
        i += 1;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        i += 1;
        continue;
      }
      if (triple) {
        if (src.startsWith(quote.repeat(3), i)) {
          quote = null;
          triple = false;
          i += 3;
          continue;
        }
      } else if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === "#") {
      if (markerSet.has(line)) {
        commentLines.add(line);
        depths.set(line, depth);
      }
      const nl = src.indexOf("\n", i);
      if (nl < 0) break;
      line += 1;
      i = nl + 1;
      continue;
    }
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (src.startsWith(ch.repeat(3), i)) {
        quote = ch;
        triple = true;
        i += 3;
      } else {
        quote = ch;
        triple = false;
        i += 1;
      }
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    }
    i += 1;
  }

  if (quote) {
    return { commentLines, depths, error: "代码存在未闭合的字符串字面量" };
  }
  return { commentLines, depths, error: null };
}

/** Verify submitted code preserves all locked skeleton lines outside fill slots. */
export function validateFillSubmission(starterCode: string, submittedCode: string): string[] {
  const starter = parseFillTemplate(starterCode);
  if (starter.error || !starter.template) {
    return [`初始模板无效：${starter.error ?? "解析失败"}`];
  }
  const submitted = parseFillTemplate(submittedCode);
  if (submitted.error || !submitted.template) {
    return [
      `填空区标记被误删或改坏（${submitted.error ?? "解析失败"}）：请保留 \`# === 填空区 N 开始/结束 ===\` 两行注释，仅替换中间的占位代码`,
    ];
  }
  if (!sameLines(starter.template.slotIds, submitted.template.slotIds)) {
    return [
      `填空区数量或编号被修改（期望 ${starter.template.slotIds.join(", ")}，实际 ${submitted.template.slotIds.join(", ")}）：请勿删改 \`# === 填空区 N 开始/结束 ===\` 注释行`,
    ];
  }
  const errors: string[] = [];
  const total = starter.template.skeletonSegments.length;
  for (let i = 0; i < total; i += 1) {
    const exp = starter.template.skeletonSegments[i] ?? [];
    const act = submitted.template.skeletonSegments[i] ?? [];
    const normExp = normalizeSkeletonSegment(exp);
    const normAct = normalizeSkeletonSegment(act);
    if (!sameLines(normExp, normAct)) {
      errors.push(
        `填空区外的锁定框架第 ${i + 1} 段被修改：请保持标记外的既有代码不变，只在 \`# === 填空区 开始/结束 ===\` 之间作答`,
      );
    }
  }
  if (errors.length) return errors;

  const subLex = lexicalMarkerState(submittedCode, submitted.template.markerLines);
  if (subLex.error) return [subLex.error];
  for (const mLine of submitted.template.markerLines) {
    if (!subLex.commentLines.has(mLine)) {
      return ["填空区标记被未闭合的字符串吞并，请勿跨填空区包裹锁定框架"];
    }
  }
  const starterLex = lexicalMarkerState(starterCode, starter.template.markerLines);
  if (!starterLex.error) {
    for (let i = 0; i < starter.template.markerLines.length; i += 1) {
      const expLine = starter.template.markerLines[i] ?? 0;
      const actLine = submitted.template.markerLines[i] ?? 0;
      if ((subLex.depths.get(actLine) ?? 0) !== (starterLex.depths.get(expLine) ?? 0)) {
        return ["填空区内存在未闭合的括号跨过锁定框架，请检查圆括号、方括号或花括号配对"];
      }
    }
  }
  return [];
}

const GENERIC_PLACEHOLDER_COMMENT_RE =
  /^#[ \t\u3000]*(?:(?:TODO|FIXME)(?:[:：\s]*(?:请?在此.*|write\s+.*|your\s+code.*)?)?|(?:请)?(?:在[此这]里?|在下方)?(?:替换为?|编写|填写|输入|补全|完成)(?:你的)?(?:Python[ \t]*)?(?:代码|答案|内容|语句|实现)(?:[（(][^）)]*[）)])?|请在此(?:替换|编写|填写|输入|补全|作答)(?:[（(][^）)]*[）)])?|你的(?:Python[ \t]*)?代码(?:[（(][^）)]*[）)])?|write\s+(?:your\s+)?(?:python\s+)?code(?:\s+here)?|your\s+code(?:\s+here)?)[。！!.…~\s]*$/i;

function leadingWhitespace(line: string): string {
  const match = /^[ \t]*/.exec(line);
  return match ? match[0] : "";
}

function indentColumns(indent: string): number {
  let cols = 0;
  for (const ch of indent) {
    cols += ch === "\t" ? 4 : 1;
  }
  return cols;
}

function stripIndentByColumns(line: string, targetCols: number): string {
  if (!line.trim()) return "";
  if (targetCols <= 0) return line;
  let idx = 0;
  let consumed = 0;
  while (idx < line.length && consumed < targetCols) {
    const ch = line[idx];
    if (ch === " ") {
      consumed += 1;
      idx += 1;
    } else if (ch === "\t") {
      const next = consumed + 4;
      if (next > targetCols) {
        return " ".repeat(next - targetCols) + line.slice(idx + 1);
      }
      consumed = next;
      idx += 1;
    } else {
      break;
    }
  }
  return line.slice(idx);
}

function stripBaseIndentFromLine(line: string, baseIndent: string): string {
  if (!line.trim()) return "";
  if (!baseIndent) return line;
  if (line.startsWith(baseIndent)) return line.slice(baseIndent.length);
  return stripIndentByColumns(line, indentColumns(baseIndent));
}

function isDefaultPlaceholderLines(lines: string[]): boolean {
  const nonEmpty = lines.map((line) => line.trim()).filter((line) => line.length > 0);
  if (nonEmpty.length === 0) return true;
  if (nonEmpty.length > 1) return false;
  const only = nonEmpty[0] ?? "";
  const stmtMatch = /^(?:pass|\.\.\.)(?:[ \t]+(#.*))?$/.exec(only);
  if (stmtMatch) {
    const comment = stmtMatch[1];
    return !comment || GENERIC_PLACEHOLDER_COMMENT_RE.test(comment);
  }
  return GENERIC_PLACEHOLDER_COMMENT_RE.test(only);
}

function stripSkeletonMarkers(
  rawLines: string[],
  startIndex: number,
  endIndexExclusive: number,
): { lines: string[]; lineNumbers: number[] } {
  const kept: Array<{ line: string; lineNumber: number }> = [];
  for (let i = startIndex; i < endIndexExclusive; i += 1) {
    const line = rawLines[i] ?? "";
    if (FILL_START_RE.test(line) || FILL_END_RE.test(line)) continue;
    kept.push({ line: line.trimEnd(), lineNumber: i + 1 });
  }
  let first = 0;
  while (first < kept.length && !(kept[first]?.line.trim() ?? "")) first += 1;
  let last = kept.length - 1;
  while (last >= first && !(kept[last]?.line.trim() ?? "")) last -= 1;
  if (first > last) return { lines: [], lineNumbers: [] };
  const slice = kept.slice(first, last + 1);
  return {
    lines: slice.map((item) => item.line),
    lineNumbers: slice.map((item) => item.lineNumber),
  };
}

function extractRawSlotLines(rawLines: string[], range: FillSlotRange): string[] {
  return rawLines.slice(range.startMarkerLine, range.endMarkerLine - 1);
}

function sameSkeletonStructure(starter: FillTemplate, candidate: FillTemplate): boolean {
  if (!sameLines(starter.slotIds, candidate.slotIds)) return false;
  if (starter.skeletonSegments.length !== candidate.skeletonSegments.length) return false;
  for (let i = 0; i < starter.skeletonSegments.length; i += 1) {
    const exp = normalizeSkeletonSegment(starter.skeletonSegments[i] ?? []);
    const act = normalizeSkeletonSegment(candidate.skeletonSegments[i] ?? []);
    if (!sameLines(exp, act)) return false;
  }
  return true;
}

/** Parse starter_code into structured fill-slot descriptors with inferred base indents and marker-free skeleton lines. */
export function extractFillSlots(starterCode: string): FillSlotDescriptor[] {
  const parsed = parseFillTemplate(starterCode);
  if (parsed.error || !parsed.template) return [];
  const { template } = parsed;
  const rawLines = normLines(starterCode);
  const descriptors: FillSlotDescriptor[] = [];

  for (let i = 0; i < template.ranges.length; i += 1) {
    const range = template.ranges[i]!;
    const rawSlotLines = extractRawSlotLines(rawLines, range);
    const firstNonEmpty = rawSlotLines.find((line) => line.trim().length > 0);
    const startMarkerRaw = rawLines[range.startMarkerLine - 1] ?? "";
    const baseIndent = firstNonEmpty !== undefined
      ? leadingWhitespace(firstNonEmpty)
      : leadingWhitespace(startMarkerRaw);

    const placeholderLines = rawSlotLines.map((line) => stripBaseIndentFromLine(line, baseIndent));
    const placeholderText = placeholderLines.join("\n");
    const isDefaultPlaceholder = isDefaultPlaceholderLines(placeholderLines);

    const beforeStart = i === 0 ? 0 : (template.ranges[i - 1]!.endMarkerLine - 1);
    const beforeEnd = range.startMarkerLine;
    const before = stripSkeletonMarkers(rawLines, beforeStart, beforeEnd);

    const isLast = i === template.ranges.length - 1;
    const after = isLast
      ? stripSkeletonMarkers(rawLines, range.endMarkerLine - 1, rawLines.length)
      : { lines: [], lineNumbers: [] };

    descriptors.push({
      id: range.id,
      index: i,
      baseIndent,
      placeholderLines,
      placeholderText,
      isDefaultPlaceholder,
      skeletonBeforeLines: before.lines,
      skeletonBeforeLineNumbers: before.lineNumbers,
      skeletonAfterLastLines: after.lines,
      skeletonAfterLastLineNumbers: after.lineNumbers,
      startMarkerLine: range.startMarkerLine,
      endMarkerLine: range.endMarkerLine,
    });
  }

  return descriptors;
}

function reindentSlotValue(value: string, baseIndent: string): string[] {
  const normalizedValue = normCode(value);
  return normalizedValue.split("\n").map((line) => (line.trim() ? `${baseIndent}${line}` : ""));
}

/** Extract dedented per-slot values from a full draft source, or report `{ ok: false }` if markers/skeleton are damaged. */
export function extractSlotValuesFromCode(
  starterCode: string,
  currentCode: string,
): FillSlotExtractionResult {
  const starterParsed = parseFillTemplate(starterCode);
  if (starterParsed.error || !starterParsed.template) {
    return { ok: false, values: [] };
  }
  const currentParsed = parseFillTemplate(currentCode);
  if (currentParsed.error || !currentParsed.template) {
    return { ok: false, values: [] };
  }
  if (!sameSkeletonStructure(starterParsed.template, currentParsed.template)) {
    return { ok: false, values: [] };
  }

  const descriptors = extractFillSlots(starterCode);
  const starterRawLines = normLines(starterCode);
  const currentRawLines = normLines(currentCode);
  const values: string[] = [];
  const rawSlots: string[][] = [];
  let lossless = true;

  for (let i = 0; i < descriptors.length; i += 1) {
    const desc = descriptors[i]!;
    const starterRange = starterParsed.template.ranges[i]!;
    const range = currentParsed.template.ranges[i]!;
    const rawSlotLines = extractRawSlotLines(currentRawLines, range);
    rawSlots.push(rawSlotLines);

    const dedented = rawSlotLines.map((line) => stripBaseIndentFromLine(line, desc.baseIndent));
    const joined = dedented.join("\n");
    values.push(joined);

    const starterSlotLines = extractRawSlotLines(starterRawLines, starterRange);
    const reconstructed =
      joined === desc.placeholderText
        ? starterSlotLines
        : reindentSlotValue(joined, desc.baseIndent);
    if (!sameLines(rawSlotLines, reconstructed)) {
      lossless = false;
    }
  }

  return { ok: true, values, rawSlots, lossless };
}

/** Reassemble full marker-wrapped Python source from starterCode's locked skeleton and per-slot dedented values. */
export function assembleFillSource(
  starterCode: string,
  slotValues: string[],
  rawSlotOverrides?: ReadonlyArray<readonly string[] | null | undefined>,
): string {
  const parsed = parseFillTemplate(starterCode);
  if (parsed.error || !parsed.template) return starterCode;
  const descriptors = extractFillSlots(starterCode);
  const rawLines = normLines(starterCode);
  const { ranges } = parsed.template;
  const output: string[] = [];

  for (let i = 0; i < ranges.length; i += 1) {
    const range = ranges[i]!;
    const desc = descriptors[i]!;
    const segStart = i === 0 ? 0 : ranges[i - 1]!.endMarkerLine - 1;
    const segEnd = range.startMarkerLine;
    output.push(...rawLines.slice(segStart, segEnd));

    const preservedRaw = rawSlotOverrides?.[i];
    if (preservedRaw) {
      output.push(...preservedRaw);
      continue;
    }

    const value = slotValues[i] ?? "";
    const normalizedValue = normCode(value);
    if (normalizedValue === desc.placeholderText) {
      output.push(...extractRawSlotLines(rawLines, range));
    } else {
      output.push(...reindentSlotValue(normalizedValue, desc.baseIndent));
    }
  }

  const lastRange = ranges[ranges.length - 1]!;
  output.push(...rawLines.slice(lastRange.endMarkerLine - 1));
  return output.join("\n");
}

/** Strip fill-code start/end marker comment lines for clean student read-only code display. */
export function stripFillMarkers(code: string): string {
  const lines = normLines(code);
  const filtered = lines.filter((line) => !FILL_START_RE.test(line) && !FILL_END_RE.test(line));
  return filtered.join("\n");
}

/** Normalize pasted code in a fill slot: auto-split full templates, strip stray markers, or dedent baseIndent. */
export function normalizeSlotPaste(
  pastedText: string,
  starterCode: string,
  targetSlotIndex: number,
): NormalizedSlotPaste {
  const normalized = normCode(pastedText);
  const descriptors = extractFillSlots(starterCode);
  const targetSlot = descriptors[targetSlotIndex];
  const baseIndent = targetSlot?.baseIndent ?? "";

  if (descriptors.length > 0) {
    const fullMatch = extractSlotValuesFromCode(starterCode, normalized);
    if (fullMatch.ok && fullMatch.values.length === descriptors.length) {
      return {
        mode: "multi",
        slots: fullMatch.values,
        notice: `已自动将粘贴代码拆分填入 ${fullMatch.values.length} 个填空区`,
      };
    }
  }

  const lines = normalized.split("\n");
  const hasMarkers = lines.some((line) => FILL_START_RE.test(line) || FILL_END_RE.test(line));
  if (hasMarkers) {
    const withoutMarkers = lines.filter((line) => !FILL_START_RE.test(line) && !FILL_END_RE.test(line));
    let first = 0;
    while (first < withoutMarkers.length && !(withoutMarkers[first]?.trim() ?? "")) first += 1;
    let last = withoutMarkers.length - 1;
    while (last >= first && !(withoutMarkers[last]?.trim() ?? "")) last -= 1;
    const trimmed = first <= last ? withoutMarkers.slice(first, last + 1) : [];
    const nonEmpty = trimmed.filter((line) => line.trim().length > 0);
    const commonCols = nonEmpty.length
      ? Math.min(...nonEmpty.map((line) => indentColumns(leadingWhitespace(line))))
      : 0;
    const cleaned = trimmed.map((line) =>
      line.trim().length > 0 ? stripIndentByColumns(line, commonCols) : "",
    );
    return {
      mode: "single",
      text: cleaned.join("\n"),
      notice: "已自动移除粘贴内容中的填空区标记行",
    };
  }

  const baseCols = indentColumns(baseIndent);
  const nonEmpty = lines.filter((line) => line.trim().length > 0);
  if (
    baseCols > 0 &&
    nonEmpty.length > 0 &&
    nonEmpty.every((line) => indentColumns(leadingWhitespace(line)) >= baseCols)
  ) {
    const dedented = lines.map((line) =>
      line.trim().length > 0 ? stripBaseIndentFromLine(line, baseIndent) : "",
    );
    const resultText = dedented.join("\n");
    if (resultText !== normalized) {
      return {
        mode: "single",
        text: resultText,
        notice: "已自动对齐粘贴代码的缩进",
      };
    }
  }

  return {
    mode: "single",
    text: normalized,
  };
}
