export const kinds = {
  single_choice: "单选",
  multiple_choice: "多选",
  boolean: "判断",
  fill: "填空",
} as const;
export type Kind = keyof typeof kinds;
export type Chapter = {
  id: number;
  title: string;
  points: { id: number; title: string; refs: number[] }[];
  docs: {
    id: number;
    title: string;
    count: number;
    refs: Record<string, number>;
  }[];
};
export type Question = {
  kind: Kind;
  prompt: string;
  options: string;
  answer: string;
  explanation: string;
};
export type Draft = Question & {
  chapter: number;
  material: number | null;
  citation: number | null;
  page: number;
  point: number;
  title: string;
};
export const states = {
  draft: "草稿",
  returned: "待修改",
  accepted: "已采纳",
  review: "待复核",
  paused: "已暂停",
  preview: "体验投稿",
};
export type Work = {
  id: string;
  data: Draft;
  state: keyof typeof states;
  note: string;
  returned: boolean;
  published: boolean;
  stats: {
    reach: number;
    accuracy: number | null;
    likes: number;
    reasons: string[];
    featured: boolean;
    ledger: { amount: number; kind: string }[];
  };
};
export type Exhibit = {
  id: string;
  author: string;
  title: string;
  kind: Kind;
  point: string;
  likes: number;
  featured: boolean;
  own: boolean;
  answered: boolean;
};
export function status(w: Work) {
  return w.returned ? "returned" : w.state;
}
export function options(q: Question) {
  return q.kind === "boolean"
    ? ["对", "错"]
    : q.kind === "fill"
      ? []
      : q.options.split("\n");
}
export function answers(q: Question) {
  return q.kind === "multiple_choice"
    ? q.answer
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean)
    : [q.answer.trim()];
}
export function validate(q: Draft) {
  if (!q.title.trim() || !q.prompt.trim() || !q.explanation.trim())
    return "请填写作品标题、题干和解析";
  const items = options(q).map((t) => t.trim());
  if (items.some((t) => !t) || new Set(items).size !== items.length)
    return "请填写不重复的选项";
  if (q.kind === "multiple_choice" && items.some((t) => /[,，]/.test(t)))
    return "多选题的选项内请勿使用逗号";
  const a = answers(q);
  if (
    !q.answer.trim() ||
    (q.kind !== "fill" && a.some((t) => !items.includes(t)))
  )
    return "请设置正确答案";
  if (q.kind === "multiple_choice" && a.length < 2)
    return "多选题至少选择两个正确答案";
  if (q.options.length > 1600 || q.answer.length > 500)
    return "选项或答案过长，请精简内容";
  return "";
}
