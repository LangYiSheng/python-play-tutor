import type { ReactNode } from "react";
import { ReplyMarkdown } from "@/features/analytics/assistant/reply-markdown";
import { cn } from "cn";

const FENCE_OPEN_RE = /^[ \t]*(`{3,}|~{3,})[ \t]*([a-zA-Z0-9_+#.-]*)[ \t]*$/;
const FENCE_CLOSE_RE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const FENCE_LANG_PREFIX_RE = /^([a-zA-Z][a-zA-Z0-9_+#.-]{0,23})[ \t]+/;
const LEADING_HEADING_RE = /^[ \t]{0,3}#{1,6}[ \t]+/;
const TRAILING_HEADING_RE = /[ \t]+#{1,6}[ \t]*$/;
const BLOCKQUOTE_PREFIX_RE = /^[ \t]{0,3}(?:>[ \t]?)+/;
const UNORDERED_LIST_RE = /^([ \t]*)[-*+][ \t]+(.*)$/;
const ORDERED_LIST_RE = /^([ \t]*)(\d+)[.)][ \t]+(.*)$/;
const HR_RE = /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const ESCAPED_MD_CHARS = new Set([..."\\`*_{}[]()#+-.!~|"]);
const FENCE_KNOWN_LANGS = new Set([
  "python",
  "py",
  "python3",
  "js",
  "javascript",
  "ts",
  "typescript",
  "html",
  "css",
  "json",
  "bash",
  "sh",
  "sql",
  "text",
  "txt",
  "plain",
]);

function isAsciiWord(ch: string | undefined): boolean {
  return Boolean(ch && /^[A-Za-z0-9_]$/.test(ch));
}

function findClosingBackticks(line: string, from: number, tickCount: number): number {
  let idx = from;
  while (idx < line.length) {
    if (line[idx] === "`") {
      let run = 0;
      while (idx + run < line.length && line[idx + run] === "`") run += 1;
      if (run === tickCount) return idx;
      idx += run;
    } else {
      idx += 1;
    }
  }
  return -1;
}

function findClosingDoubleDelim(line: string, from: number, delim: "*" | "_" | "~"): number {
  let idx = from;
  while (idx < line.length - 1) {
    if (line[idx] === "`") {
      let run = 0;
      while (idx + run < line.length && line[idx + run] === "`") run += 1;
      const closeTick = findClosingBackticks(line, idx + run, run);
      idx = closeTick !== -1 ? closeTick + run : idx + run;
      continue;
    }
    if (line[idx] === delim && line[idx + 1] === delim) {
      const prevCh = idx > 0 ? line[idx - 1] : undefined;
      const nextCh = idx + 2 < line.length ? line[idx + 2] : undefined;
      if (idx > from && prevCh && !/\s/.test(prevCh)) {
        if (delim === "_" && (prevCh === "_" || isAsciiWord(nextCh))) {
          idx += 2;
          continue;
        }
        if (delim === "*" && isAsciiWord(prevCh) && isAsciiWord(nextCh)) {
          idx += 2;
          continue;
        }
        return idx;
      }
      idx += 2;
      continue;
    }
    idx += 1;
  }
  return -1;
}

function findMarkdownLink(line: string, start: number): { label: string; nextIdx: number } | null {
  const isImage = line[start] === "!";
  const bracketStart = isImage ? start + 1 : start;
  if (bracketStart >= line.length || line[bracketStart] !== "[") return null;
  const closeBracket = line.indexOf("]", bracketStart + 1);
  if (closeBracket === -1 || closeBracket + 1 >= line.length || line[closeBracket + 1] !== "(") {
    return null;
  }
  const closeParen = line.indexOf(")", closeBracket + 2);
  if (closeParen === -1) return null;
  const url = line.slice(closeBracket + 2, closeParen).trim();
  const looksLikeUrl =
    url.startsWith("http://")
    || url.startsWith("https://")
    || url.startsWith("/")
    || url.startsWith("./")
    || url.startsWith("../")
    || url.startsWith("#")
    || (isImage && url.length > 0);
  if (!looksLikeUrl) return null;
  return {
    label: line.slice(bracketStart + 1, closeBracket),
    nextIdx: closeParen + 1,
  };
}

function formatCodeSpanText(raw: string): string {
  if (raw.length >= 2 && raw.startsWith(" ") && raw.endsWith(" ") && /[^ ]/.test(raw)) {
    return raw.slice(1, -1);
  }
  return raw;
}

function stripFenceLanguagePrefix(raw: string): string {
  const trimmed = raw.trim();
  const match = FENCE_LANG_PREFIX_RE.exec(trimmed);
  if (!match) return trimmed;
  const lang = (match[1] ?? "").toLowerCase();
  if (FENCE_KNOWN_LANGS.has(lang)) {
    return trimmed.slice(match[0].length).trim();
  }
  return trimmed;
}

function expandTabsWidth(indent: string): number {
  let width = 0;
  for (const ch of indent) {
    width += ch === "\t" ? 2 : 1;
  }
  return width;
}

function stripInlineMarkdownLine(line: string): string {
  let out = "";
  let i = 0;

  while (i < line.length) {
    const ch = line[i]!;

    if (ch === "\\" && i + 1 < line.length && ESCAPED_MD_CHARS.has(line[i + 1]!)) {
      out += line[i + 1]!;
      i += 2;
      continue;
    }

    if (ch === "`") {
      let run = 0;
      while (i + run < line.length && line[i + run] === "`") run += 1;
      if (run >= 3) {
        const closeIdx = findClosingBackticks(line, i + run, run);
        const rawInner = closeIdx !== -1 ? line.slice(i + run, closeIdx) : line.slice(i + run);
        out += stripFenceLanguagePrefix(rawInner);
        i = closeIdx !== -1 ? closeIdx + run : line.length;
        continue;
      }
      const closeIdx = findClosingBackticks(line, i + run, run);
      if (closeIdx !== -1) {
        out += formatCodeSpanText(line.slice(i + run, closeIdx));
        i = closeIdx + run;
        continue;
      }
      // Strip stray unclosed backticks so no truncated ` remnant leaks.
      i += run;
      continue;
    }

    if (ch === "!" || ch === "[") {
      const link = findMarkdownLink(line, i);
      if (link) {
        if (link.label) out += stripInlineMarkdownLine(link.label);
        i = link.nextIdx;
        continue;
      }
    }

    if (
      (ch === "*" || ch === "_")
      && i + 1 < line.length
      && line[i + 1] === ch
      && i + 2 < line.length
      && !/\s/.test(line[i + 2]!)
    ) {
      const prevCh = i > 0 ? line[i - 1] : undefined;
      const nextCh = line[i + 2]!;
      const blockedIntraword =
        (ch === "_" && (nextCh === "_" || isAsciiWord(prevCh)))
        || (ch === "*" && isAsciiWord(prevCh) && isAsciiWord(nextCh));
      if (!blockedIntraword) {
        const closeIdx = findClosingDoubleDelim(line, i + 2, ch);
        if (closeIdx !== -1) {
          out += stripInlineMarkdownLine(line.slice(i + 2, closeIdx));
          i = closeIdx + 2;
          continue;
        }
      }
    }

    if (
      ch === "~"
      && i + 1 < line.length
      && line[i + 1] === "~"
      && i + 2 < line.length
      && !/\s/.test(line[i + 2]!)
    ) {
      const closeIdx = findClosingDoubleDelim(line, i + 2, "~");
      if (closeIdx !== -1) {
        out += stripInlineMarkdownLine(line.slice(i + 2, closeIdx));
        i = closeIdx + 2;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

function normalizeInlinePreviewInput(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const rawLine of lines) {
    if (inFence) {
      const closeMatch = FENCE_CLOSE_RE.exec(rawLine);
      if (closeMatch) {
        const marker = closeMatch[1]!;
        if (marker[0] === fenceChar && marker.length >= fenceLen) {
          inFence = false;
          fenceChar = "";
          fenceLen = 0;
          continue;
        }
      }
      const trimmed = rawLine.trim();
      if (trimmed) out.push(trimmed);
      continue;
    }

    const openMatch = FENCE_OPEN_RE.exec(rawLine);
    if (openMatch) {
      const marker = openMatch[1]!;
      inFence = true;
      fenceChar = marker[0]!;
      fenceLen = marker.length;
      continue;
    }

    if (!rawLine.trim() || HR_RE.test(rawLine)) continue;
    const withoutQuote = rawLine.replace(BLOCKQUOTE_PREFIX_RE, "");
    if (!withoutQuote.trim()) continue;

    const headingStripped = withoutQuote.replace(LEADING_HEADING_RE, "");
    if (headingStripped !== withoutQuote) {
      const cleaned = headingStripped.replace(TRAILING_HEADING_RE, "").trim();
      if (cleaned) out.push(cleaned);
      continue;
    }

    const ulMatch = UNORDERED_LIST_RE.exec(withoutQuote);
    if (ulMatch) {
      const content = (ulMatch[2] ?? "").trim();
      if (content) out.push(`• ${content}`);
      continue;
    }

    const olMatch = ORDERED_LIST_RE.exec(withoutQuote);
    if (olMatch) {
      const num = olMatch[2] ?? "";
      const content = (olMatch[3] ?? "").trim();
      if (content) out.push(`${num}. ${content}`);
      continue;
    }

    out.push(withoutQuote.trim());
  }

  return out.join(" ");
}

function renderInlineNodes(line: string, keyPrefix: string, allowBold = true): ReactNode[] {
  const nodes: ReactNode[] = [];
  let plain = "";
  let i = 0;
  let tokenIdx = 0;
  const unclosedTickLens = new Set<number>();

  const flushPlain = () => {
    if (plain) {
      nodes.push(plain);
      plain = "";
    }
  };

  while (i < line.length) {
    const ch = line[i]!;

    if (ch === "\\" && i + 1 < line.length && ESCAPED_MD_CHARS.has(line[i + 1]!)) {
      plain += line[i + 1]!;
      i += 2;
      continue;
    }

    if (ch === "`") {
      let run = 0;
      while (i + run < line.length && line[i + run] === "`") run += 1;

      if (run >= 3) {
        const closeIdx = findClosingBackticks(line, i + run, run);
        const rawInner = closeIdx !== -1 ? line.slice(i + run, closeIdx) : line.slice(i + run);
        const codeText = stripFenceLanguagePrefix(rawInner);
        if (codeText) {
          flushPlain();
          nodes.push(
            <code
              key={`${keyPrefix}-f-${tokenIdx++}`}
              className="rounded border border-border/70 bg-muted/85 px-1 py-px font-mono text-[0.9em] font-normal text-foreground"
            >
              {codeText}
            </code>,
          );
        }
        i = closeIdx !== -1 ? closeIdx + run : line.length;
        continue;
      }

      if (!unclosedTickLens.has(run)) {
        const closeIdx = findClosingBackticks(line, i + run, run);
        if (closeIdx !== -1) {
          flushPlain();
          const codeText = formatCodeSpanText(line.slice(i + run, closeIdx));
          nodes.push(
            <code
              key={`${keyPrefix}-c-${tokenIdx++}`}
              className="rounded border border-border/70 bg-muted/85 px-1 py-px font-mono text-[0.9em] font-normal text-foreground"
            >
              {codeText}
            </code>,
          );
          i = closeIdx + run;
          continue;
        }
        unclosedTickLens.add(run);
      }

      // Drop unclosed stray backticks so truncated Markdown does not leak raw `.
      i += run;
      continue;
    }

    if (
      allowBold
      && (ch === "*" || ch === "_")
      && i + 1 < line.length
      && line[i + 1] === ch
      && i + 2 < line.length
      && !/\s/.test(line[i + 2]!)
    ) {
      const prevCh = i > 0 ? line[i - 1] : undefined;
      const nextCh = line[i + 2]!;
      const blockedIntraword =
        (ch === "_" && (nextCh === "_" || isAsciiWord(prevCh)))
        || (ch === "*" && isAsciiWord(prevCh) && isAsciiWord(nextCh));
      if (!blockedIntraword) {
        const closeIdx = findClosingDoubleDelim(line, i + 2, ch);
        if (closeIdx !== -1) {
          flushPlain();
          const inner = line.slice(i + 2, closeIdx);
          const key = `${keyPrefix}-b-${tokenIdx++}`;
          nodes.push(
            <strong key={key} className="font-semibold text-foreground">
              {renderInlineNodes(inner, key, false)}
            </strong>,
          );
          i = closeIdx + 2;
          continue;
        }
      }
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
}

export function toPlainPromptText(text: string): string {
  if (!text) return "";
  const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
  const outLines: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const rawLine of rawLines) {
    if (inFence) {
      const closeMatch = FENCE_CLOSE_RE.exec(rawLine);
      if (closeMatch) {
        const marker = closeMatch[1]!;
        if (marker[0] === fenceChar && marker.length >= fenceLen) {
          inFence = false;
          fenceChar = "";
          fenceLen = 0;
          continue;
        }
      }
      outLines.push(rawLine.trimEnd());
      continue;
    }

    const openMatch = FENCE_OPEN_RE.exec(rawLine);
    if (openMatch) {
      const marker = openMatch[1]!;
      inFence = true;
      fenceChar = marker[0]!;
      fenceLen = marker.length;
      continue;
    }

    if (!rawLine.trim() || HR_RE.test(rawLine)) {
      if (outLines.length > 0 && outLines[outLines.length - 1] !== "") {
        outLines.push("");
      }
      continue;
    }

    const line = rawLine.replace(BLOCKQUOTE_PREFIX_RE, "");
    if (!line.trim()) {
      if (outLines.length > 0 && outLines[outLines.length - 1] !== "") {
        outLines.push("");
      }
      continue;
    }

    const headingStripped = line.replace(LEADING_HEADING_RE, "");
    if (headingStripped !== line) {
      const cleaned = stripInlineMarkdownLine(headingStripped.replace(TRAILING_HEADING_RE, ""))
        .replace(/[ \t]+/g, " ")
        .trim();
      if (cleaned) outLines.push(cleaned);
      continue;
    }

    const ulMatch = UNORDERED_LIST_RE.exec(line);
    if (ulMatch) {
      const indent = ulMatch[1] ?? "";
      const cleaned = stripInlineMarkdownLine(ulMatch[2] ?? "")
        .replace(/[ \t]+/g, " ")
        .trim();
      if (cleaned) {
        const prefix = expandTabsWidth(indent) >= 2 ? "  • " : "• ";
        outLines.push(`${prefix}${cleaned}`);
      }
      continue;
    }

    const olMatch = ORDERED_LIST_RE.exec(line);
    if (olMatch) {
      const indent = olMatch[1] ?? "";
      const num = olMatch[2] ?? "";
      const cleaned = stripInlineMarkdownLine(olMatch[3] ?? "")
        .replace(/[ \t]+/g, " ")
        .trim();
      if (cleaned) {
        const prefix = expandTabsWidth(indent) >= 2 ? `  ${num}. ` : `${num}. `;
        outLines.push(`${prefix}${cleaned}`);
      }
      continue;
    }

    const cleaned = stripInlineMarkdownLine(line).replace(/[ \t]+/g, " ").trim();
    if (cleaned) outLines.push(cleaned);
  }

  while (outLines.length > 0 && outLines[0] === "") outLines.shift();
  while (outLines.length > 0 && outLines[outLines.length - 1] === "") outLines.pop();
  return outLines.join("\n");
}

export function stripInlineMarkdown(text: string): string {
  return toPlainPromptText(text).replace(/\s+/g, " ").trim();
}

export function QuestionInlineMarkdown({ text }: { text: string }) {
  const normalized = normalizeInlinePreviewInput(text);
  if (!normalized) return null;
  return <>{renderInlineNodes(normalized, "qim")}</>;
}

export function QuestionMarkdown({
  content,
  compact = false,
  muted = false,
  className,
}: {
  content: string;
  compact?: boolean;
  muted?: boolean;
  className?: string;
}) {
  if (!content.trim()) return null;
  return (
    <div
      data-slot="question-markdown"
      className={cn(
        "min-w-0 [&_code]:font-normal [&_[data-slot=reply-markdown]]:space-y-1.5",
        compact && "[&_[data-slot=reply-markdown]]:space-y-1 [&_[data-slot=reply-markdown]]:text-xs",
        muted && "[&_[data-slot=reply-markdown]]:text-muted-foreground",
        className,
      )}
    >
      <ReplyMarkdown content={content} />
    </div>
  );
}
