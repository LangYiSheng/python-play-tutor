import type { InlineExerciseState, ReadingQuote } from "../../shared/assistantState";

export const glyph = {
  page: "description",
  question: "practice",
  topic: "target",
  answer: "cases",
  code: "code",
  error: "alertCircle",
  quote: "journal",
  excerpt: "journal",
  reply: "journal",
} as const;
export type Mention = {
  type: keyof typeof glyph;
  label: string;
  detail: string;
  material_id?: number;
  page_no?: number;
  topic_id?: number;
  pages?: number[];
  question_id?: string;
  submission_id?: string;
  attempt_id?: string;
  quote?: ReadingQuote;
  // UI-only metadata. The service resolves the actual evidence from the current turn.
  inline?: InlineExerciseState;
  outcome?: "correct" | "wrong";
  practiceKey?: string;
  relatedPage?: { material_id: number; page_no: number };
  answer_id?: string;
  text?: string;
};
export type Catalog = { pages: Mention[]; questions: Mention[]; topics: Mention[]; quotes: Mention[] };
export type Part = string | Mention;
export type Citation = { material_id: number; page_no: number; title: string };
export type Step = { phase: string; name?: string; text: string };
export type Message = {
  role: string;
  text: string;
  quote?: ReadingQuote;
  references?: Citation[];
  parts?: Part[];
  steps?: Step[];
  answer_id?: string;
  versions?: { id: string; following: number }[];
  status?: string;
  created_at?: string;
};
export type Transcript = {
  id: string;
  start: number;
  total: number;
  title: string;
  revision: number;
  role_changed?: boolean;
  messages: (Omit<Message, "text" | "quote"> & { content: string; reading_quote?: ReadingQuote })[];
};
export type Target = {
  classroom_id: number | null;
  activity_id?: string;
  material_id?: number;
  round_id?: string;
  round_item_id?: number;
};

export function display(x: Mention) {
  const value = x.quote?.text || x.text;
  if (!value) return x.label;
  const chars = Array.from(value.trim().replace(/[。！？、，,.!?]+$/, "") || value);
  return "“" + (chars.length > 21 ? [...chars.slice(0, 7), "…", ...chars.slice(-7)] : chars).join("") + "”";
}
export function plain(parts: Part[]) {
  return parts.map((x) => (typeof x === "string" ? x : display(x))).join("");
}
export function payload(parts: Part[]) {
  return parts.map((x) => {
    if (typeof x === "string") return x;
    const { type, material_id, page_no, topic_id, question_id, submission_id, attempt_id, quote, answer_id, text } = x;
    return { type, material_id, page_no, topic_id, question_id, submission_id, attempt_id, quote, answer_id, text };
  });
}

export type PracticeReview = {
  id: string;
  title: string;
  programming: boolean;
  correct: boolean;
  submissionId: string;
  feedback: string;
  wrongOutput: boolean;
  page?: number;
  materialId?: number;
};
export type DraftRequest = {
  sources?: Mention[];
  review?: PracticeReview;
  draft?: string;
  preserveExistingDraft?: boolean;
};
export function mentionKey(x: Mention) {
  return JSON.stringify([x.type, x.question_id, x.inline?.inserted_page_id, x.material_id, x.topic_id,
    x.topic_id ? undefined : x.page_no, x.answer_id, x.type === "excerpt" ? x.submission_id : undefined, x.quote?.start_offset, x.quote?.end_offset, x.text]);
}
export const mentions = (parts: Part[]) => parts.filter((x): x is Mention => typeof x !== "string");
export const quoteLabels = { transcript: "讲稿", outline: "讲义", subtitle: "字幕" };
export function readingMention(quote: ReadingQuote): Mention {
  return { type: "quote", label: "讲稿摘录", detail: quote.text, page_no: quote.page_no, quote };
}
export function formatAttempt(value: unknown): string {
  if (value === true || value === "true") return "正确";
  if (value === false || value === "false") return "错误";
  if (Array.isArray(value)) return value.join("、");
  if (value && typeof value === "object") {
    const x = value as Record<string, unknown>;
    if ("order" in x) return JSON.stringify({ order: x.order, indents: x.indents });
    const probe = x.probe as { input?: unknown } | undefined;
    return JSON.stringify({ program: x.program, input: probe?.input ?? x.input });
  }
  return String(value ?? "");
}
