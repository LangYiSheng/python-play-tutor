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
  points: {
    id: number;
    title: string;
    locations: { material_id: number; page: number }[];
  }[];
  docs: {
    id: number;
    title: string;
    count: number;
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
type PageSelection = Pick<Draft, "material" | "page" | "citation" | "point">;

export function citeCurrentPage(chapter: Chapter, d: PageSelection) {
  d.citation = d.page;
  const matches = chapter.points.filter((p) =>
    p.locations.some((loc) => loc.material_id === d.material && loc.page === d.page),
  );
  if (!matches.some((p) => p.id === d.point) && matches[0]) d.point = matches[0].id;
  return matches.length > 0;
}

export function locatePoint(chapter: Chapter, d: PageSelection, cite: boolean) {
  const locations = chapter.points.find((p) => p.id === d.point)?.locations ?? [];
  const current = locations.filter((loc) => loc.material_id === d.material);
  const target = current.find((loc) => loc.page === d.page)
    ?? current.find((loc) => loc.page === d.citation)
    ?? current[0]
    ?? locations[0];
  if (!target) return;
  d.material = target.material_id;
  d.page = target.page;
  if (cite) d.citation = target.page;
}

export const states = {
  draft: "草稿",
  returned: "待修改",
  accepted: "已采纳",
  review: "待复核",
  paused: "已暂停",
  trash: "回收站",
  retired: "已下架",
  archived: "已归档",
  preview: "体验投稿",
};
export type Work = {
  id: string;
  data: Draft;
  state: keyof typeof states;
  pause: string;
  updated: string | null;
  note: string;
  returned: boolean;
  published: boolean;
  empty: boolean;
  version: number;
  expires: string | null;
  request: string;
  author_note: string;
  reply: string;
  stats: {
    reach: number;
    accuracy: number | null;
    likes: number;
    reasons: Record<string,number>;
    featured: boolean;
    reward: number;
  };
};
export type Exhibit = {
  chapter: number;
  chapter_title: string;
  chapter_order: number;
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
export const actions = {
  delete: "删除草稿", restore: "恢复草稿", purge: "彻底删除",
  withdraw: "撤回投稿", remove: "申请下架", abandon: "申请放弃修订",
  cancel: "取消申请", explain: "补充说明", archive: "归档", unarchive: "取消归档",
} as const;
export type AuthorAction = keyof typeof actions;
export function workActions(w: Work): AuthorAction[] {
  if (w.request) return w.request === "explain" ? [] : ["cancel"];
  switch (w.state) {
    case "draft": return [w.published ? "abandon" : "delete"];
    case "review": return ["withdraw"];
    case "accepted": return ["remove"];
    case "paused": return ["explain"];
    case "retired": return ["archive"];
    case "archived": return ["unarchive"];
    case "trash": return ["restore", "purge"];
    default: return [];
  }
}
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
