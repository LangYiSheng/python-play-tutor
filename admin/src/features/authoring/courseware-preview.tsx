import { useState, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  AtSign, Check, ChevronDown, ChevronLeft, ChevronRight, FileText, Maximize2, PanelRightClose, PanelRightOpen, Presentation,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { usePageMedia } from "@/features/materials/narration/use-page-media";
import type { AuthoringPage, AuthoringRef } from "@/lib/authoring-api";
import type { KnowledgeChapter } from "@/lib/course-studio-api";
import type { PageCitation } from "./composer";
import { pageKey, relatedPages, type Link, type PreviewSlot } from "./courseware-pages";
import { useDocumentPages, useSources } from "./sources";
import "./courseware-preview.css";

const query = "(min-width: 1180px)";
function subscribe(onChange: () => void) {
  const screen = window.matchMedia?.(query);
  screen?.addEventListener?.("change", onChange);
  return () => screen?.removeEventListener?.("change", onChange);
}
const wide = () => window.matchMedia?.(query).matches ?? window.innerWidth >= 1180;

function PageSurface({ page, text, busy, error, compact }: {
  page: Link; text?: string; busy?: boolean; error?: string; compact?: boolean;
}) {
  const { courseId } = useSources();
  const media = usePageMedia(courseId, page.material_id, page.page_no, "");
  const label = page.title + " · 第 " + page.page_no + " 页";
  const image = !media.imageFailed && media.pageImage;
  const unavailable = media.imageFailed && !media.pdfLoading && !media.pagePdf;
  return <>
    <div className="wf-slide-paper">
      {image ? <img src={image} alt={label} onError={() => media.setImageFailed(true)} />
        : media.pagePdf ? <iframe title={label} src={media.pagePdf + "#toolbar=0&navpanes=0&scrollbar=0&view=Fit"} />
        : unavailable && !busy ? <div className="wf-slide-text" tabIndex={0}>
          {text ? <><strong>本页原文</strong><p>{text}</p></> : <p>{error || "本页暂无可用预览"}</p>}
        </div> : <span role="status" className="wf-meta">正在读取课件…</span>}
    </div>
    {!compact && page.quote && <blockquote className="wf-slide-quote">{page.quote}</blockquote>}
    {!compact && text && (image || media.pagePdf) && <section className="wf-slide-text">
      <strong><FileText size={14} />本页原文</strong><p>{text}</p>
    </section>}
  </>;
}

function PageNavigation({ pages, index, select }: {
  pages: Link[]; index: number; select: (n: number) => void;
}) {
  const current = pages[index];
  return <div className="wf-slide-nav">
    <span className="wf-slide-name" title={current.title}>{current.title}</span>
    {pages.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="上一张关联课件"
      disabled={index === 0} onClick={() => select(index - 1)}><ChevronLeft /></Button>}
    <span className="wf-slide-position" aria-live="polite">第 {current.page_no} 页
      {pages.length > 1 && <>
        <ChevronDown size={12} />
        <select aria-label="选择关联课件页" value={index} onChange={e => select(Number(e.target.value))}>
          {pages.map((p, i) => <option key={pageKey(p)} value={i}>{p.title} · 第 {p.page_no} 页 · {p.reason}</option>)}
        </select>
      </>}
    </span>
    {pages.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="下一张关联课件"
      disabled={index === pages.length - 1} onClick={() => select(index + 1)}><ChevronRight /></Button>}
  </div>;
}

function navigate(e: KeyboardEvent, index: number, length: number, select: (n: number) => void) {
  if (e.target instanceof HTMLSelectElement || length < 2) return;
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault();
  e.stopPropagation();
  select(Math.min(length - 1, Math.max(0, index + (e.key === "ArrowLeft" ? -1 : 1))));
}

export function LinkedSlides({ pages, known }: {
  pages: Link[]; known: { mid?: number } & ReturnType<typeof useDocumentPages>;
}) {
  const [cursor, move] = useState(0);
  const index = Math.min(cursor, pages.length - 1);
  const page = pages[index];
  const shared = known.mid === page.material_id;
  const other = useDocumentPages(shared ? undefined : page.material_id);
  const data = shared ? known : other;
  const original = data.pages?.find(p => p.material_id === page.material_id && p.page_no === page.page_no);
  return <div className="wf-picker-slides" onKeyDown={e => navigate(e, index, pages.length, move)}>
    <PageNavigation pages={pages} index={index} select={move} />
    <PageSurface key={pageKey(page)} page={page} compact text={original?.text} busy={data.loading} error={data.error} />
  </div>;
}

type Material = KnowledgeChapter["materials"][number];

function CitePage({ citation, page }: { citation: PageCitation; page?: AuthoringPage }) {
  const { prompt, limit } = citation;
  const cited = page && prompt.refs.some(r => r.kind === "page" &&
    r.material_id === page.material_id && r.page_no === page.page_no);
  const size = prompt.text.length + ("[引用" + (prompt.refs.length + 1) + "]").length -
    (prompt.text.includes("[待引用]") ? "[待引用]".length : 0);
  const reason = cited ? "已引用本页" : !page?.text.trim() || !page.revision ? "本页暂无可引用的原文" :
    prompt.refs.length >= 12 ? "最多引用 12 条资料" : size > limit ? "最多输入 " + limit + " 个字符" : "";
  return <Button size="sm" variant="ghost" disabled={citation.disabled || !!reason} title={reason || "引用本页"}
    onClick={() => { if (page) citation.editor.current?.(page); }}>
    {cited ? <><Check />已引用</> : <><AtSign />引用本页</>}
  </Button>;
}

function DocumentReader({ links, books, dialog, open, collapse, end, cursor, documentId, move, citation, chapter }: {
  links: Link[]; books: Material[]; dialog: boolean; open: () => void; collapse: () => void; end: number;
  cursor?: string; documentId?: number; move: (page?: Link, book?: number) => void;
  citation?: PageCitation; chapter: boolean;
}) {
  const selected = links.find(p => pageKey(p) === cursor) ?? links[0];
  const book = books.find(b => b.id === (documentId ?? selected?.material_id)) ?? books[0];
  const browse = !links.length || (chapter && books.some(b => b.id === selected?.material_id));
  const mid = browse ? book?.id : selected.material_id;
  const { pages, loading, error } = useDocumentPages(mid);
  // For a chapter-only question no point map exists yet. Show only real page
  // numbers returned by the server, not a guessed continuous page range.
  const candidates: Link[] = !browse ? links : (pages ?? []).filter(p => p.page_no <= end && p.material_id === mid)
    .map(p => links.find(link => pageKey(link) === pageKey(p)) ??
      { material_id: p.material_id, page_no: p.page_no, title: book.title, reason: "本章课件" });
  const position = cursor ?? (selected && pageKey(selected));
  const index = Math.max(0, candidates.findIndex(p => pageKey(p) === position));
  const current = candidates[index];
  const select = (i: number) => move(candidates[i], candidates[i].material_id);
  const location = current && pageKey(current);
  const body = pages?.find(p => current && p.page_no === current.page_no && p.material_id === current.material_id);
  return <div className="wf-slide-reader" onKeyDown={e => navigate(e, index, candidates.length, select)}>
    {!dialog && <header>
      <h3><Presentation size={16} />课件对照</h3>
      <Button size="icon-sm" variant="ghost" title="放大课件" aria-label="放大课件" disabled={!current} onClick={open}>
        <Maximize2 />
      </Button>
      <Button size="icon-sm" variant="ghost" title="收起课件" aria-label="收起课件" onClick={collapse}>
        <PanelRightClose />
      </Button>
    </header>}
    {browse && books.length > 1 && <label className="wf-slide-doc">
      本章课件
      <select value={mid} onChange={e => move(undefined, Number(e.target.value))}>
        {books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}
      </select>
    </label>}
    {current ? <>
      <PageNavigation pages={candidates} index={index} select={select} />
      <div className="wf-slide-scroll" key={location} tabIndex={0} aria-label="课件页内容">
        <div className="wf-slide-caption">
          <span>{current.reason}{current.excerpt ? " · 命题仅使用部分原文" : ""}</span>
          {candidates.length > 1 && <span className="shrink-0">{index + 1} / {candidates.length}</span>}
          {citation && <CitePage citation={citation} page={body} />}
        </div>
        <PageSurface page={current} text={body?.text} busy={loading} error={error} />
      </div>
    </> : <p className="wf-meta p-4" role="status">{loading ? "正在读取课件…" : error || "本章暂无可预览的课件页"}</p>}
  </div>;
}

export function CoursewareRail({ slot, materialId, batch, writing, citation }: {
  slot: PreviewSlot; materialId?: number; batch?: AuthoringRef[]; writing?: AuthoringRef[];
  citation?: PageCitation;
}) {
  const { chapters, sheet } = useSources();
  const [collapsed, collapse] = useState(false);
  const [expanded, open] = useState(false);
  const [reading, remember] = useState<{ key: string; cursor?: string; book?: number }>();
  const desktop = useSyncExternalStore(subscribe, wide);
  const material = sheet.entry.type === "lesson" ? sheet.entry.materialId : materialId;
  const links = relatedPages(chapters, slot, material, batch, writing);
  const books = chapters.find(ch => ch.id === slot.chapter_id)?.materials
    .filter(m => m.pages > 0 && (!material || m.id === material)) ?? [];
  if (!links.length && !books.length) return null;
  const inline = desktop && !collapsed;
  const key = slot.id + ":" + (links[0] ? pageKey(links[0]) : "chapter");
  const current = reading?.key === key ? reading : undefined;
  const reader = <DocumentReader
    links={links} books={books} end={slot.after_page_no ?? Infinity}
    citation={citation} chapter={!slot.point_id && !slot.after_page_no && !slot.evidence_pages?.length && !slot.question}
    cursor={current?.cursor} documentId={current?.book}
    move={(page, book) => remember({ key, cursor: page && pageKey(page), book })}
    dialog={expanded} open={() => open(true)} collapse={() => collapse(true)} />;
  return <>
    {inline ? <aside className="wf-slide-rail" aria-label="课件对照">
      {!expanded && reader}
    </aside> : <button type="button" className="wf-slide-trigger" aria-label={desktop ? "展开课件" : "查看课件"}
      onClick={() => desktop ? collapse(false) : open(true)}>
      {desktop ? <PanelRightOpen size={16} /> : <Presentation size={16} />}<span>查看课件</span>
    </button>}
    {expanded && <Dialog open onOpenChange={open}>
      <DialogContent forceRenderBackdrop className="wf-slide-dialog">
        <DialogTitle>课件对照</DialogTitle>
        <DialogDescription className="sr-only">浏览本题对应的课件页和原文</DialogDescription>
        {reader}
      </DialogContent>
    </Dialog>}
  </>;
}
