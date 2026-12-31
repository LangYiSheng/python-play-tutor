import MarkdownIt from "markdown-it";

// Titles are often repeated on the first line of imported exercises.
export function questionBody({ title, prompt }: { title: string; prompt: string }): string {
  const text = prompt.trimEnd().replace(/^\s*\n/, "");
  const [first = ""] = text.split("\n", 1);
  return first.trim() === title.trim() ? text.slice(first.length).replace(/^\s*\n/, "") : text;
}

const keywords = new Set("and as assert async await break class continue def del elif else except finally for from if import in is lambda not or pass raise return try while with yield True False None".split(" "));
const builtins = new Set("print input int str float bool range list dict set tuple len sum sorted round max min abs enumerate zip".split(" "));

// A small display-only palette for snippets. The full editor is loaded only for programming tasks.
export function highlightPython(source: string, language = "python"): string {
  if (!/^(py|python3?)$/i.test(language)) return "";
  const escape = markdown.utils.escapeHtml;
  const tokens = /#.*|[fFrRbB]?(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|[a-zA-Z_]\w*|\b\d+(?:\.\d+)?\b/g;
  let html = "", start = 0;
  for (const match of source.matchAll(tokens)) {
    const word = match[0];
    const kind = word.startsWith("#") ? "comment" : /["']/.test(word) ? "string"
      : keywords.has(word) ? "keyword" : builtins.has(word) ? "builtin" : /^\d/.test(word) ? "number" : "";
    if (!kind) continue;
    html += escape(source.slice(start, match.index)) + '<span class="py-' + kind + '">' + escape(word) + "</span>";
    start = match.index + word.length;
  }
  return html + escape(source.slice(start));
}

// No embedded HTML, network resources or navigation on a question/answer surface.
// Keep stand-alone blanks (____) and Python names such as __init__ intact.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true, highlight: highlightPython });
markdown.disable(["link", "autolink", "image", "reference", "hr", "lheading"]);
markdown.inline.ruler.before("emphasis", "python_symbols", (state, silent) => {
  const { src, pos } = state;
  const symbol = src[pos];
  if (symbol !== "_" && symbol !== "*") return false;
  // Keep chained multiplication and exponentiation literal, e.g. a*b*c or 2**3**2.
  const count = symbol === "*" && src[pos + 1] === "*" ? 2 : 1;
  if (symbol === "*" && !(/[\w)\]}]/.test(src[pos - 1] ?? "") && /[\w([{]/.test(src[pos + count] ?? ""))) return false;
  if (!silent) state.pending += src.slice(pos, pos + count);
  state.pos += count;
  return true;
});

// Older questions mix prose and unfenced Python. Recognise complete statement lines,
// leaving the stored text, submitted choice values and explicit Markdown fences alone.
function isPythonStatement(line: string) {
  // "x = 3 时，下面的说法正确吗？" is prose. Punctuation inside strings and comments is legal.
  if (/[，。？！；：]/.test(line) && /[，。？！；：]/.test(line.replace(/#.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ""))) return false;
  return /^(?:if|elif|else|for|while|try|except|finally|with|def|class|match|case)\b.*:\s*(?:#.*)?$/.test(line)
    || /^(?:from\s+\S+\s+import\s|import\s+[\w.]|(?:break|continue|pass|return)\s*(?:#.*)?$|(?:raise|return|assert|yield|del)\s+)/.test(line)
    || /^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*|\[[^\]\n]*\])*(?:\s*,\s*[a-zA-Z_]\w*)*\s*(?:[-+*/%&|^]?=(?!=)|\(.*\)\s*(?:#.*)?$)/.test(line);
}

markdown.block.ruler.before("code", "question_python", (state, start, end, silent) => {
  const line = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]);
  if (state.blkIndent || !isPythonStatement(line(start))) return false;
  if (silent) return true;
  let last = start + 1;
  for (let i = last; i < end; i++) {
    if (state.isEmpty(i)) continue;
    const text = line(i);
    if (/^(?:~{3,}|\x60{3,})/.test(text)) break;
    if (!state.tShift[i] && !isPythonStatement(text) && !/^[)\]}]/.test(text)
      && !(i === last && /^#(?!#)/.test(text))) break;
    last = i + 1;
  }
  const token = state.push("fence", "code", 0);
  token.info = "python";
  token.content = state.getLines(start, last, 0, false);
  token.map = [start, last];
  state.line = last;
  return true;
}, { alt: ["paragraph"] });

// Titles also appear in compact outlines, native tooltips and accessible names.
export function plainQuestionTitle(text: string): string {
  if (!/[*~\x60&\\]/.test(text)) return text;
  const parts = markdown.parseInline(text, {})[0]?.children;
  return parts?.map(part => part.type === "softbreak" ? " " : part.content).join("") ?? text;
}

// The assistant checks excerpts against the original question or a public explanation.
// Resolve a selection spanning inline markup without allowing arbitrary client text.
export function sourceExcerpt(source: string, visible: string): string {
  if (source.includes(visible)) return visible;
  const ignore = /[\s*~\x60]/g;
  const needle = visible.replace(ignore, "");
  if (!needle) return "";
  const start = source.replace(ignore, "").indexOf(needle);
  if (start < 0) return "";
  const offsets = Array.from(source.matchAll(/[^\s*~\x60]/g), match => match.index);
  return source.slice(offsets[start], offsets[start + needle.length - 1]! + 1);
}

export function renderQuestionText(text: string, inline = false, choice = false): string {
  if (inline) return markdown.renderInline(text);
  const tokens = markdown.parse(text, {});
  // Whitespace itself can distinguish two output options. Markdown otherwise trims
  // indentation, folds empty lines and discards spaces before hard breaks.
  if (choice && /[\n\t]| {2}|^ | $/.test(text) && tokens.every(token =>
    token.type === "paragraph_open" || token.type === "paragraph_close" || token.type === "code_block"
    || (token.type === "inline" && token.children?.every(t => ["text", "softbreak", "hardbreak"].includes(t.type)))
  )) return "<pre><code>" + markdown.utils.escapeHtml(text) + "</code></pre>";
  return markdown.renderer.render(tokens, markdown.options, {}).trimEnd();
}
