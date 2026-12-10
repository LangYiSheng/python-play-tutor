import type { ReactNode } from "react";
import { ReplyMarkdown } from "@/features/analytics/assistant/reply-markdown";
import { cn } from "cn";

const LEADING_HEADING_RE = /^[ ]{0,3}#{1,6}[ \t]+/;
const FENCE_LANG_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9_+#.-]{0,23}[ \t]+/;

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

function findClosingBold(line: string, from: number): number {
  let idx = from;
  while (idx < line.length - 1) {
    if (line[idx] === "`") {
      let run = 0;
      while (idx + run < line.length && line[idx + run] === "`") run += 1;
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
    idx += 1;
  }
  return -1;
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
  const lang = match[0].trim().toLowerCase();
  if (
    lang === "python"
    || lang === "py"
    || lang === "python3"
    || lang === "js"
    || lang === "javascript"
    || lang === "ts"
    || lang === "typescript"
    || lang === "html"
    || lang === "css"
    || lang === "json"
    || lang === "bash"
    || lang === "sh"
    || lang === "sql"
    || lang === "text"
    || lang === "txt"
    || lang === "plain"
  ) {
    return trimmed.slice(match[0].length).trim();
  }
  return trimmed;
}

function renderInlineNodes(line: string, keyPrefix: string, allowBold = true): ReactNode[] {
  const nodes: ReactNode[] = [];
  let plain = "";
  let i = 0;
  let tokenIdx = 0;
  let noMoreBold = !allowBold;
  const unclosedTickLens = new Set<number>();

  const flushPlain = () => {
    if (plain) {
      nodes.push(plain);
      plain = "";
    }
  };

  while (i < line.length) {
    const ch = line[i]!;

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

      plain += line.slice(i, i + run);
      i += run;
      continue;
    }

    if (
      !noMoreBold
      && ch === "*"
      && i + 1 < line.length
      && line[i + 1] === "*"
      && i + 2 < line.length
      && !/\s/.test(line[i + 2]!)
    ) {
      const closeIdx = findClosingBold(line, i + 2);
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
      noMoreBold = true;
      plain += "**";
      i += 2;
      continue;
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
}

export function stripInlineMarkdown(text: string): string {
  const normalized = text.replace(/\r?\n+/g, " ").replace(LEADING_HEADING_RE, "").trim();
  if (!normalized) return "";
  let out = "";
  let i = 0;
  let noMoreBold = false;
  const unclosedTickLens = new Set<number>();

  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (ch === "`") {
      let run = 0;
      while (i + run < normalized.length && normalized[i + run] === "`") run += 1;
      if (run >= 3) {
        const closeIdx = findClosingBackticks(normalized, i + run, run);
        const rawInner =
          closeIdx !== -1 ? normalized.slice(i + run, closeIdx) : normalized.slice(i + run);
        out += stripFenceLanguagePrefix(rawInner);
        i = closeIdx !== -1 ? closeIdx + run : normalized.length;
        continue;
      }
      if (!unclosedTickLens.has(run)) {
        const closeIdx = findClosingBackticks(normalized, i + run, run);
        if (closeIdx !== -1) {
          out += formatCodeSpanText(normalized.slice(i + run, closeIdx));
          i = closeIdx + run;
          continue;
        }
        unclosedTickLens.add(run);
      }
      out += normalized.slice(i, i + run);
      i += run;
      continue;
    }

    if (
      !noMoreBold
      && ch === "*"
      && i + 1 < normalized.length
      && normalized[i + 1] === "*"
      && i + 2 < normalized.length
      && !/\s/.test(normalized[i + 2]!)
    ) {
      const closeIdx = findClosingBold(normalized, i + 2);
      if (closeIdx !== -1) {
        out += stripInlineMarkdown(normalized.slice(i + 2, closeIdx));
        i = closeIdx + 2;
        continue;
      }
      noMoreBold = true;
      out += "**";
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

export function QuestionInlineMarkdown({ text }: { text: string }) {
  const normalized = text.replace(/\r?\n+/g, " ").replace(LEADING_HEADING_RE, "");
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
