import type { ReactNode } from "react";
import { Fragment } from "react";
import { cn } from "cn";

export type ReplyMarkdownBlock =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: "code"; language: string; code: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; start: number; items: string[] }
  | { kind: "blockquote"; lines: string[] }
  | { kind: "hr" }
  | { kind: "paragraph"; lines: string[] };

const BLANK_LINE_RE = /^[ \t]*$/;
const FENCE_OPEN_RE = /^([ ]{0,4})(`{3,}|~{3,})[ \t]*([^\n]*)$/;
const HEADING_RE = /^[ ]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const HR_RE =
  /^[ ]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^[ ]{0,3}>[ \t]?(.*)$/;
const UL_ITEM_RE = /^[ ]{0,3}[-*+][ \t]+(.+)$/;
const OL_ITEM_RE = /^[ ]{0,3}(\d{1,6})[.)][ \t]+(.+)$/;

interface FenceOpen {
  indent: number;
  char: "`" | "~";
  len: number;
  language: string;
}

function matchFenceOpen(line: string): FenceOpen | null {
  const match = FENCE_OPEN_RE.exec(line);
  if (!match) return null;
  const indent = match[1]!.length;
  const marker = match[2]!;
  const char = marker[0] as "`" | "~";
  const info = match[3] ?? "";
  // CommonMark: backtick fence info string cannot contain backticks (prevents matching inline ```code```).
  if (char === "`" && info.includes("`")) return null;
  const firstToken = info.trim().split(/\s+/)[0] ?? "";
  return {
    indent,
    char,
    len: marker.length,
    language: firstToken.slice(0, 24),
  };
}

function isFenceClose(line: string, char: "`" | "~", minLen: number): boolean {
  const trimmed = line.trimEnd();
  let i = 0;
  while (i < trimmed.length && i < 4 && trimmed[i] === " ") i++;
  let count = 0;
  while (i < trimmed.length && trimmed[i] === char) {
    count++;
    i++;
  }
  return count >= minLen && i === trimmed.length;
}

function stripLeadingSpaces(line: string, maxSpaces: number): string {
  if (maxSpaces <= 0) return line;
  let i = 0;
  while (i < maxSpaces && i < line.length && line[i] === " ") i++;
  return line.slice(i);
}

function isBlockStart(line: string): boolean {
  return Boolean(
    matchFenceOpen(line) ||
      HEADING_RE.test(line) ||
      HR_RE.test(line) ||
      BLOCKQUOTE_RE.test(line) ||
      UL_ITEM_RE.test(line) ||
      OL_ITEM_RE.test(line),
  );
}

export function parseReplyMarkdownBlocks(markdown: string): ReplyMarkdownBlock[] {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: ReplyMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (BLANK_LINE_RE.test(line)) {
      i++;
      continue;
    }

    const fence = matchFenceOpen(line);
    if (fence) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !isFenceClose(lines[i]!, fence.char, fence.len)) {
        codeLines.push(stripLeadingSpaces(lines[i]!, fence.indent));
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        kind: "code",
        language: fence.language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      blocks.push({
        kind: "heading",
        level: headingMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6,
        text: headingMatch[2]!.trim(),
      });
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }

    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]!);
        if (!qm) break;
        quoteLines.push(qm[1] ?? "");
        i++;
      }
      blocks.push({ kind: "blockquote", lines: quoteLines });
      continue;
    }

    if (UL_ITEM_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i]!;
        if (HR_RE.test(current)) break;
        const um = UL_ITEM_RE.exec(current);
        if (um) {
          items.push(um[1]!);
          i++;
          while (
            i < lines.length &&
            /^[ ]{2,}\S/.test(lines[i]!) &&
            !isBlockStart(lines[i]!)
          ) {
            items[items.length - 1] += `\n${lines[i]!.trim()}`;
            i++;
          }
          continue;
        }
        if (BLANK_LINE_RE.test(current)) {
          let peek = i;
          while (peek < lines.length && BLANK_LINE_RE.test(lines[peek]!)) peek++;
          if (
            peek < lines.length &&
            !HR_RE.test(lines[peek]!) &&
            UL_ITEM_RE.test(lines[peek]!)
          ) {
            i = peek;
            continue;
          }
        }
        break;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    const olStartMatch = OL_ITEM_RE.exec(line);
    if (olStartMatch) {
      const start = Math.max(1, Number(olStartMatch[1]) || 1);
      const items: string[] = [];
      while (i < lines.length) {
        const current = lines[i]!;
        const om = OL_ITEM_RE.exec(current);
        if (om) {
          items.push(om[2]!);
          i++;
          while (
            i < lines.length &&
            /^[ ]{2,}\S/.test(lines[i]!) &&
            !isBlockStart(lines[i]!)
          ) {
            items[items.length - 1] += `\n${lines[i]!.trim()}`;
            i++;
          }
          continue;
        }
        if (BLANK_LINE_RE.test(current)) {
          let peek = i;
          while (peek < lines.length && BLANK_LINE_RE.test(lines[peek]!)) peek++;
          if (peek < lines.length && OL_ITEM_RE.test(lines[peek]!)) {
            i = peek;
            continue;
          }
        }
        break;
      }
      blocks.push({ kind: "ol", start, items });
      continue;
    }

    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      !BLANK_LINE_RE.test(lines[i]!) &&
      !isBlockStart(lines[i]!)
    ) {
      paraLines.push(lines[i]!);
      i++;
    }
    blocks.push({ kind: "paragraph", lines: paraLines });
  }

  return blocks;
}

function findClosingBackticks(
  line: string,
  from: number,
  tickCount: number,
): number {
  let idx = from;
  while (idx < line.length) {
    if (line[idx] === "`") {
      let run = 0;
      while (idx + run < line.length && line[idx + run] === "`") run++;
      if (run === tickCount) return idx;
      idx += run;
    } else {
      idx++;
    }
  }
  return -1;
}

function findClosingBold(line: string, from: number): number {
  let idx = from;
  while (idx < line.length - 1) {
    if (line[idx] === "`") {
      let run = 0;
      while (idx + run < line.length && line[idx + run] === "`") run++;
      const closeTick = findClosingBackticks(line, idx + run, run);
      if (closeTick !== -1) {
        idx = closeTick + run;
        continue;
      }
      idx += run;
      continue;
    }
    if (line[idx] === "*" && line[idx + 1] === "*") {
      if (idx > from && !/\s/.test(line[idx - 1]!)) {
        return idx;
      }
      idx += 2;
      continue;
    }
    idx++;
  }
  return -1;
}

function formatCodeSpanText(raw: string): string {
  if (
    raw.length >= 2 &&
    raw.startsWith(" ") &&
    raw.endsWith(" ") &&
    /[^ ]/.test(raw)
  ) {
    return raw.slice(1, -1);
  }
  return raw;
}

function renderInlineLine(
  line: string,
  keyPrefix: string,
  allowBold = true,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let plainBuffer = "";
  let i = 0;
  let tokenIdx = 0;
  let noMoreBold = !allowBold;
  const unclosedTickLens = new Set<number>();

  const flushPlain = () => {
    if (plainBuffer) {
      nodes.push(plainBuffer);
      plainBuffer = "";
    }
  };

  while (i < line.length) {
    const ch = line[i]!;

    if (ch === "`") {
      let run = 0;
      while (i + run < line.length && line[i + run] === "`") run++;
      if (!unclosedTickLens.has(run)) {
        const closeIdx = findClosingBackticks(line, i + run, run);
        if (closeIdx !== -1) {
          flushPlain();
          const codeText = formatCodeSpanText(line.slice(i + run, closeIdx));
          nodes.push(
            <code
              key={`${keyPrefix}-c-${tokenIdx++}`}
              className="rounded border border-border/70 bg-muted/85 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground break-words [overflow-wrap:anywhere]"
            >
              {codeText}
            </code>,
          );
          i = closeIdx + run;
          continue;
        }
        unclosedTickLens.add(run);
      }
      plainBuffer += line.slice(i, i + run);
      i += run;
      continue;
    }

    if (
      !noMoreBold &&
      ch === "*" &&
      i + 1 < line.length &&
      line[i + 1] === "*" &&
      i + 2 < line.length &&
      !/\s/.test(line[i + 2]!)
    ) {
      const closeIdx = findClosingBold(line, i + 2);
      if (closeIdx !== -1) {
        flushPlain();
        const inner = line.slice(i + 2, closeIdx);
        const key = `${keyPrefix}-b-${tokenIdx++}`;
        nodes.push(
          <strong key={key} className="font-semibold text-foreground">
            {renderInlineLine(inner, key, false)}
          </strong>,
        );
        i = closeIdx + 2;
        continue;
      }
      noMoreBold = true;
      plainBuffer += "**";
      i += 2;
      continue;
    }

    plainBuffer += ch;
    i++;
  }

  flushPlain();
  return nodes;
}

function renderMultilineInline(text: string, keyPrefix: string): ReactNode {
  const subLines = text.split("\n");
  if (subLines.length === 1) {
    return renderInlineLine(subLines[0]!, keyPrefix);
  }
  return subLines.map((subLine, idx) => (
    <Fragment key={`${keyPrefix}-l-${idx}`}>
      {idx > 0 && <br />}
      {renderInlineLine(subLine, `${keyPrefix}-l-${idx}`)}
    </Fragment>
  ));
}

export function ReplyMarkdown({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  if (!content.trim()) return null;
  const blocks = parseReplyMarkdownBlocks(content);

  return (
    <div
      data-slot="reply-markdown"
      className={cn(
        "min-w-0 space-y-2.5 text-sm leading-relaxed text-foreground break-words",
        className,
      )}
    >
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        switch (block.kind) {
          case "heading": {
            const inline = renderInlineLine(block.text, key);
            if (block.level <= 2) {
              return (
                <h3
                  key={key}
                  className="pt-1 text-[15px] leading-snug font-semibold text-foreground break-words first:pt-0"
                >
                  {inline}
                </h3>
              );
            }
            if (block.level === 3) {
              return (
                <h4
                  key={key}
                  className="pt-0.5 text-sm leading-snug font-semibold text-foreground break-words first:pt-0"
                >
                  {inline}
                </h4>
              );
            }
            return (
              <h5
                key={key}
                className="text-[13px] leading-snug font-semibold text-foreground break-words"
              >
                {inline}
              </h5>
            );
          }

          case "code":
            return (
              <div
                key={key}
                data-slot="code-block"
                className="min-w-0 max-w-full overflow-hidden rounded-md border border-border/80 bg-muted/55 dark:bg-muted/35"
              >
                {block.language && (
                  <div
                    data-slot="code-language"
                    className="flex items-center justify-between border-b border-border/70 bg-muted/80 px-3 py-1 font-mono text-[11px] font-medium text-muted-foreground"
                  >
                    <span>{block.language}</span>
                  </div>
                )}
                <pre className="m-0 max-w-full overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground">
                  <code className="block whitespace-pre">{block.code}</code>
                </pre>
              </div>
            );

          case "ul":
            return (
              <ul
                key={key}
                className="list-disc space-y-1 pl-5 marker:text-muted-foreground"
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-i-${itemIdx}`} className="leading-relaxed break-words">
                    {renderMultilineInline(item, `${key}-i-${itemIdx}`)}
                  </li>
                ))}
              </ul>
            );

          case "ol":
            return (
              <ol
                key={key}
                start={block.start !== 1 ? block.start : undefined}
                className="list-decimal space-y-1 pl-5 marker:text-muted-foreground marker:tabular-nums"
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-i-${itemIdx}`} className="leading-relaxed break-words">
                    {renderMultilineInline(item, `${key}-i-${itemIdx}`)}
                  </li>
                ))}
              </ol>
            );

          case "blockquote":
            return (
              <blockquote
                key={key}
                className="space-y-1 rounded-r-sm border-l-2 border-primary/30 bg-muted/40 py-1.5 pr-3 pl-3 text-muted-foreground"
              >
                {block.lines.map((qLine, qIdx) => (
                  <p key={`${key}-q-${qIdx}`} className="leading-relaxed break-words">
                    {qLine ? renderInlineLine(qLine, `${key}-q-${qIdx}`) : "\u00A0"}
                  </p>
                ))}
              </blockquote>
            );

          case "hr":
            return <hr key={key} className="border-border/70" />;

          case "paragraph":
            return (
              <p key={key} className="leading-relaxed break-words">
                {renderMultilineInline(block.lines.join("\n"), key)}
              </p>
            );
        }
      })}
    </div>
  );
}
