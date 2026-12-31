import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import {
  Check, ChevronDown, ChevronLeft, ChevronRight, Maximize2, PanelRightClose, PanelRightOpen, Presentation,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Neighbour, PageSurface, SlideCard } from "./slide-card";
import type { AuthoringRef } from "@/lib/authoring-api";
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

function PageNavigation({ pages, index, select }: {
  pages: Link[]; index: number; select: (n: number) => void;
}) {
  const current = pages[index];
  return <div className="wf-slide-nav">
    <span className="wf-slide-name" title={current.title}>{current.title}</span>
    {pages.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="上一张关联课件"
      disabled={index === 0} onClick={() => select(index - 1)}><ChevronLeft /></Button>}
    <span className="wf-slide-position" aria-live="polite">第 {current.page_no} 页</span>
    {pages.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="下一张关联课件"
      disabled={index === pages.length - 1} onClick={() => select(index + 1)}><ChevronRight /></Button>}
  </div>;
}

function navigate(e: KeyboardEvent, index: number, length: number, select: (n: number) => void) {
  if (length < 2) return;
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
    <PageSurface key={pageKey(page)} page={page} text={original?.text} busy={data.loading} error={data.error} />
  </div>;
}

type Material = KnowledgeChapter["materials"][number];

function DocumentReader({ links, books, topic, dialog, open, collapse, end, cursor, documentId, move, citation, chapter }: {
  links: Link[]; books: Material[]; topic: string; dialog: boolean; open: () => void; collapse: () => void; end: number;
  cursor?: string; documentId?: number; move: (page?: Link, book?: number) => void;
  citation?: PageCitation; chapter: boolean;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const restored = useRef<number | undefined>(undefined);
  const selected = links.find(p => pageKey(p) === cursor) ?? links[0];
  const browse = !links.length || chapter;
  const documents = new Map<number, string>();
  if (browse) for (const b of books) documents.set(b.id, b.title);
  for (const link of links) documents.set(link.material_id, link.title);
  const mid = documentId && documents.has(documentId) ? documentId : selected?.material_id ?? books[0]?.id;
  const title = documents.get(mid) ?? "课件";
  const { pages, loading, error } = useDocumentPages(mid);
  const bodies = new Map((pages ?? []).filter(p => p.material_id === mid).map(p => [p.page_no, p]));
  const visible = new Map(links.filter(p => p.material_id === mid).map(p => [p.page_no, p]));
  function link(no: number): Link {
    return { material_id: mid, page_no: no, title, reason: "本章课件" };
  }
  if (browse) for (const no of bodies.keys()) {
    if (no <= end && !visible.has(no)) visible.set(no, link(no));
  }
  const cards = [...visible.values()].sort((a, b) => a.page_no - b.page_no);
  const first = cards[0]?.page_no;
  const last = cards.at(-1)?.page_no;
  const focus = cursor ?? (selected && selected.reason !== "随堂插入页" ? pageKey(selected) : undefined);

  // Only position a newly opened topic/book. A citation changes link priority,
  // but the teacher should stay on the same slide with the same side showing.
  useLayoutEffect(() => {
    const node = scroll.current;
    if (!node || !cards.length || loading || restored.current === mid) return;
    restored.current = mid;
    const target = cards.find(p => pageKey(p) === focus);
    const card = target && node.querySelector<HTMLElement>('[data-page="' + target.page_no + '"]');
    node.scrollTop = card && target.page_no !== first ? Math.max(0, card.offsetTop - 14) : 0;
  });

  function rememberPosition() {
    const node = scroll.current;
    if (!node) return;
    const top = node.scrollTop + Math.min(90, node.clientHeight / 4);
    const card = Array.from(node.querySelectorAll<HTMLElement>("[data-page]"))
      .find(el => el.offsetTop + el.offsetHeight > top);
    const page = visible.get(Number(card?.dataset.page));
    if (page && pageKey(page) !== cursor) move(page, mid);
  }

  return <div className="wf-slide-reader">
    <header>
      {!dialog && <h3><Presentation size={16} />课件对照</h3>}
      {documents.size > 1 ? <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="wf-slide-doc" aria-label="切换课件" />}>
          <span className="truncate">{title}</span><ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {Array.from(documents, ([id, name]) => <DropdownMenuItem key={id} onClick={() => move(undefined, id)}>
            {name}{id === mid && <Check className="ml-auto" />}
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu> : <span className="wf-slide-name" title={title}>{title}</span>}
      {!dialog && <>
        <Button size="icon-sm" variant="ghost" title="放大课件" aria-label="放大课件" disabled={!cards.length} onClick={open}>
          <Maximize2 />
        </Button>
        <Button size="icon-sm" variant="ghost" title="收起课件" aria-label="收起课件" onClick={collapse}>
          <PanelRightClose />
        </Button>
      </>}
    </header>
    {!loading && cards.length ? <div className="wf-slide-scroll" key={mid} ref={scroll} tabIndex={0}
      role="region" aria-label="课件页内容" onScroll={rememberPosition}>
      {/* Unlinked neighbours are cropped visual context only, never citation targets or model inputs. */}
      {bodies.has(first - 1) && <Neighbour page={link(first - 1)} before />}
      <div className="wf-slide-divider"><span>{topic}</span></div>
      {cards.map(p => <SlideCard page={p} key={pageKey(p)} body={bodies.get(p.page_no)}
        citation={citation} error={error} />)}
      {last && bodies.has(last + 1) && <Neighbour page={link(last + 1)} />}
    </div> : <p className="wf-meta p-4" role="status">{loading ? "正在读取课件…" : error || "本章暂无可预览的课件页"}</p>}
  </div>;
}

export function CoursewareRail({ slot, materialId, batch, writing, citation }: {
  slot: PreviewSlot; materialId?: number; batch?: AuthoringRef[]; writing?: AuthoringRef[];
  citation?: PageCitation;
}) {
  const { chapters, sheet, topic, railCollapsed: collapsed, collapseRail: collapse } = useSources();
  const [expanded, open] = useState(false);
  const [reading, remember] = useState<{ key: string; cursor?: string; book?: number }>();
  const desktop = useSyncExternalStore(subscribe, wide);
  const material = sheet.entry.type === "lesson" ? sheet.entry.materialId : materialId;
  const links = relatedPages(chapters, slot, material, batch, writing);
  const books = chapters.find(ch => ch.id === slot.chapter_id)?.materials
    .filter(m => m.pages > 0 && (!material || m.id === material)) ?? [];
  const inline = desktop && !collapsed;
  const key = slot.id + ":" + slot.chapter_id + ":" + (slot.point_id ?? "") + ":" + (material ?? "");
  const [jump, setJump] = useState(0);
  useLayoutEffect(() => {
    const locate = (e: Event) => {
      const detail = (e as CustomEvent<{ page: number; materialId?: number }>).detail;
      const matches = links.filter(p => p.page_no === detail.page && (!detail.materialId || p.material_id === detail.materialId));
      const page = matches.find(p => p.origin === "本题出处") ?? matches[0];
      if (!page) return;
      remember({ key, cursor: pageKey(page), book: page.material_id });
      setJump(n => n + 1);
      if (desktop) collapse(false);
      else open(true);
    };
    window.addEventListener("authoring-locate-slide", locate);
    return () => window.removeEventListener("authoring-locate-slide", locate);
  }, [desktop, key, links, collapse]);
  if (!links.length && !books.length) return null;
  const current = reading?.key === key ? reading : undefined;
  const reader = <DocumentReader key={key + ":" + jump} topic={topic(slot)}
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
