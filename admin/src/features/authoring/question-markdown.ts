import { parseReplyMarkdownBlocks } from "@/features/analytics/assistant/reply-markdown";

interface Chunk {
  kind: "text" | "code";
  raw: string;
  fenced?: boolean;
}

const fenceStart = /^ {0,4}(`{3,}|~{3,})(.*)$/;
const fenceEnd = /^ {0,4}(`{3,}|~{3,})\s*$/;
const assignment = /^[\p{ID_Start}_][\p{ID_Continue}]*(?:\.[\p{ID_Start}_][\p{ID_Continue}]*|\[[^\]]+\])*(?:\s*,\s*[\p{ID_Start}_][\p{ID_Continue}]*)*\s*(?:[-+*/%&|^]|\/\/|\*\*)?=(?!=)\s*\S/u;
const control = /^(?:(?:async\s+)?(?:for|def|with)|if|elif|while|class|except|match|case)\s+.+:|^(?:else|try|except|finally)\s*:/;
const statement = /^(?:import\s+\w|from\s+[\w.]+\s+import\s+|del\s+\w|assert\s+|raise\s+|(?:break|continue|pass|return|yield)(?:\s|$))/;
const call = /^(?:print|input|len|sum|sorted|range|list|dict|str|float|int|bool|set|tuple|type|[a-zA-Z_]\w*(?:\.\w+)+)\s*\(/;
const prose = /[，。；：？、【】《》“”！?`]|[)\]}"'\d]\s*\p{Script=Han}/u;

interface Continuation { depth: number; quote: string; slash: boolean }

// Only examine syntax outside strings and comments. Keep the original lines,
// including indentation and blank lines, for the Markdown renderer.
function syntaxOf(line: string, previous?: Continuation) {
  let depth = previous?.depth ?? 0;
  let quote = previous?.quote ?? "";
  let syntax = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (line.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = "";
      }
    } else if (ch === "#") break;
    else if (ch === "'" || ch === '"') {
      quote = line.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
      i += quote.length - 1;
      syntax += '""';
    } else {
      if ("([{".includes(ch)) depth++;
      if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
      syntax += ch;
    }
  }
  const text = syntax.trim();
  return { text, depth, quote: quote.length === 3 ? quote : "", slash: text.endsWith("\\") };
}

function isPython({ text, depth }: ReturnType<typeof syntaxOf>, previous?: Continuation) {
  if (prose.test(text)) return false;
  if (previous?.depth || previous?.quote || previous?.slash) return true;
  if (control.test(text) || statement.test(text)) return true;
  if (assignment.test(text)) return !/\b[a-zA-Z_]\w*\s+\p{Script=Han}/u.test(text);
  if (call.test(text) || (previous && /^[a-zA-Z_]\w*\(/.test(text))) {
    return depth > 0 || /[);\\]$/.test(text);
  }
  return false;
}

function chunksOf(source: string): Chunk[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const chunks: Chunk[] = [];
  let start = 0;
  let current: Continuation | undefined;
  let codeEnd = 0;

  function flush(end: number) {
    if (start < codeEnd) {
      chunks.push({ kind: "code", raw: lines.slice(start, codeEnd).join("\n") });
      start = codeEnd;
    }
    if (start < end) chunks.push({ kind: "text", raw: lines.slice(start, end).join("\n") });
    start = end;
    current = undefined;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = fenceStart.exec(line);
    if (fence && (fence[1][0] !== "`" || !fence[2].includes("`"))) {
      flush(i);
      const marker = fence[1];
      while (i + 1 < lines.length) {
        const end = fenceEnd.exec(lines[++i])?.[1];
        if (end && marker[0] === end[0] && end.length >= marker.length) break;
      }
      chunks.push({ kind: "code", raw: lines.slice(start, i + 1).join("\n"), fenced: true });
      start = i + 1;
      continue;
    }

    // Blank lines and Python comments between statements do not split a program.
    if (!line.trim()) continue;
    if (current && /^\s*#(?!#)/.test(line) && !(/^#\s/.test(line) && !lines[i - 1].trim())) continue;
    const syntax = syntaxOf(line, current);
    if (isPython(syntax, current)) {
      if (!current) flush(i);
      current = syntax;
      codeEnd = i + 1;
    } else if (current) flush(codeEnd);
  }
  flush(lines.length);
  return chunks;
}

/** Older drafts can contain the whole starter a second time inside the prompt. */
export function questionStem(prompt: string, starter?: string) {
  const code = starter?.trim().replaceAll("\r\n", "\n");
  if (!code) return prompt;
  const normalized = prompt.replaceAll("\r\n", "\n");
  let text = normalized.replace(/(?:```|~~~)(?:python|py)?[ \t]*\n([\s\S]*?)(?:```|~~~)/gi,
    (full, body: string) => body.trim() === code ? "" : full);
  if (code.includes("\n")) {
    text = ("\n" + text + "\n").replace("\n" + code + "\n", "\n").slice(1).trimEnd();
  }
  if (text === normalized) return prompt;
  return text.replace(/^(?:初始|原始|待改错的?)?(?:程序|代码)如下[：:][ \t]*\n(?=\n|$)/gm, "")
    .replace(/\n{3,}/g, "\n\n").trim();
}

export function promptMarkdown(text: string) {
  const chunks = chunksOf(text);
  if (!chunks.some((c) => c.kind === "code" && !c.fenced)) return text;
  return chunks.map((c) => c.kind === "code" && !c.fenced ? "~~~python\n" + c.raw + "\n~~~" : c.raw).join("\n");
}

export function splitPrompt(text: string): { kind: "code" | "text"; text: string }[] {
  return chunksOf(text).map(({ kind, raw, fenced }) => {
    const block = fenced && parseReplyMarkdownBlocks(raw)[0];
    const content = block && block.kind === "code" ? block.code : raw;
    return { kind, text: kind === "code" ? content : content.replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, "") };
  }).filter((chunk) => chunk.text.trim());
}
