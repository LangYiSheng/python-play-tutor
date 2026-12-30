import type { AuthoringRef, AuthoringSlot, AuthoringSlotInput } from "@/lib/authoring-api";
import type { KnowledgeChapter, KnowledgePointItem } from "@/lib/course-studio-api";

export type Link = {
  material_id: number;
  page_no: number;
  title: string;
  reason: string;
  origin?: "本题出处" | "建议出处";
  excerpt?: boolean;
  quote?: string;
};
export type PreviewSlot = AuthoringSlotInput & Partial<Pick<AuthoringSlot, "evidence_pages" | "question" | "suggestion">>;

export function pageKey(page: Pick<Link, "material_id" | "page_no">) {
  return page.material_id + ":" + page.page_no;
}

export function pointPages(point?: KnowledgePointItem, material?: number, end = Infinity): Link[] {
  const pages = new Map<string, Link>();
  for (const source of point?.sources ?? []) {
    if (material && source.material_id !== material) continue;
    for (const no of [...source.pages].sort((a, b) => a - b)) {
      if (!Number.isSafeInteger(no) || no < 1 || no > end) continue;
      const page = { material_id: source.material_id, page_no: no, title: source.material_title, reason: "知识点关联" };
      pages.set(pageKey(page), page);
    }
  }
  return [...pages.values()];
}

// The order expresses provenance. A selected source, the generated question's
// own citation and the wider topic can overlap. A page is shown only once.
export function relatedPages(
  chapters: KnowledgeChapter[], slot: PreviewSlot, material?: number,
  batch: AuthoringRef[] = [], writing: AuthoringRef[] = [],
): Link[] {
  const end = slot.after_page_no ?? Infinity;
  const pages = new Map<string, Link>();
  const titles = new Map(chapters.flatMap(ch => ch.materials.map(m => [m.id, m.title] as const)));
  const points = new Map(chapters.flatMap(ch => ch.points.map(p => [p.id, p] as const)));
  function add(mid: number, no: number, reason: string, extra?: Partial<Pick<Link, "excerpt" | "quote" | "title">>) {
    if (!Number.isSafeInteger(mid) || !Number.isSafeInteger(no) || mid <= 0 || no <= 0) return;
    if ((material && mid !== material) || no > end) return;
    const title = titles.get(mid) || extra?.title || "课件";
    const page = { material_id: mid, page_no: no, title, reason, quote: extra?.quote, excerpt: extra?.excerpt };
    const key = pageKey(page);
    const prior = pages.get(key);
    if (!prior) pages.set(key, page);
    else {
      if (page.excerpt) prior.excerpt = true;
      if (page.quote && !prior.quote) prior.quote = page.quote;
    }
  }
  function point(id: number, reason: string) {
    for (const p of pointPages(points.get(id), material, end)) add(p.material_id, p.page_no, reason, p);
  }
  function pageRefs(refs: AuthoringRef[], reason: string) {
    for (const ref of refs) {
      if (ref.kind !== "point") add(ref.material_id, ref.page_no, reason, { quote: ref.quote });
    }
  }
  function pointRefs(refs: AuthoringRef[], reason: string) {
    for (const ref of refs) if (ref.kind === "point") point(ref.point_id, reason);
  }

  pageRefs(writing, "改题引用");
  pointRefs(writing, "改题引用");
  for (const page of slot.evidence_pages ?? []) {
    if (page.focus) add(page.material_id, page.page_no, "指定出题页", page);
  }
  pageRefs(slot.refs ?? [], "本题引用");
  for (const q of [slot.suggestion, slot.question]) {
    const source = q?.source;
    if (typeof source?.material_id === "number" && typeof source.page_no === "number") {
      add(source.material_id, source.page_no, q === slot.suggestion ? "建议出处" : "本题出处");
      const page = pages.get(pageKey({ material_id: source.material_id, page_no: source.page_no }));
      if (page) page.origin = q === slot.suggestion ? "建议出处" : "本题出处";
    }
  }
  for (const page of slot.evidence_pages ?? []) add(page.material_id, page.page_no, "命题依据", page);
  pointRefs(slot.refs ?? [], "本题引用");
  if (material && slot.after_page_no) add(material, slot.after_page_no, "随堂插入页");
  if (slot.point_id) point(slot.point_id, "知识点关联");
  pageRefs(batch, "整批引用");
  pointRefs(batch, "整批引用");
  return [...pages.values()];
}
