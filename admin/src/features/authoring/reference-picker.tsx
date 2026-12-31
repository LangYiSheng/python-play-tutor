import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BookOpen, CornerDownLeft, FileText, Quote, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AuthoringRef, AuthoringSlotInput } from "@/lib/authoring-api";
import { OriginalLink, useDocumentPages, useSources } from "./sources";
import { pointPages, type Link } from "./courseware-pages";
import { LinkedSlides } from "./courseware-preview";

const filters = { all: "全部", page: "课件页", point: "知识点", quote: "原文" };
type Filter = keyof typeof filters;
const icons = { page: FileText, point: BookOpen, quote: Quote };
const actions = { page: "引用本页", point: "引用知识点", quote: "摘引原文" };
interface Row {
  ref: AuthoringRef;
  title: string;
  subtitle: string;
  text: string;
}

export function ReferencePicker({ slot, insert, close, initial }: {
  slot?: AuthoringSlotInput; insert: (ref: AuthoringRef) => void; close: () => void; initial?: AuthoringRef;
}) {
  const id = useId();
  const searchBox = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, search] = useState("");
  const [kind, choose] = useState<Filter>(initial?.kind ?? "all");
  const [cursor, move] = useState(0);
  const [selected, select] = useState(initial && initial.kind !== "point" ? initial.material_id : undefined);
  const [showText, textMode] = useState(false);
  const [excerpt, setExcerpt] = useState<{ page: Row; text: string }>();
  const { chapters, error, sheet } = useSources();
  const material = sheet.entry.type === "lesson" ? sheet.entry.materialId : undefined;
  const scope = new Set(sheet.selection?.slots.map(s => s.chapter_id));
  const end = slot?.after_page_no ?? Math.min(...(sheet.selection?.slots ?? []).map(s => s.after_page_no ?? Infinity));
  const eligible = chapters.filter(ch => !scope.size || scope.has(ch.id));
  const books = eligible.flatMap(ch => ch.materials)
    .filter((m, i, all) => m.pages > 0 && (!material || m.id === material) && all.findIndex(b => b.id === m.id) === i);
  const points = eligible.flatMap(ch => ch.points).filter(point => !material || point.sources.some(s =>
    s.material_id === material && s.pages.some(page => page <= end)));
  const point = points.find(p => p.id === slot?.point_id);
  const book = books.find(m => m.id === selected) ??
    books.find(m => point?.sources.some(s => s.material_id === m.id)) ??
    books.find(m => eligible.find(ch => ch.id === slot?.chapter_id)?.materials.some(s => s.id === m.id)) ?? books[0];
  const mid = book?.id ?? material;
  const data = useDocumentPages(mid);
  const { pages: document, error: bookError, loading } = data;
  const missing = document?.find(p => p.page_no <= end && p.needs_digest);
  const pages = useMemo(() => document?.filter(p => p.page_no <= end && !!p.text.trim()) ?? [], [document, end]);
  const focused = point?.sources.find(s => s.material_id === mid)?.pages ?? [];
  const q = query.toLowerCase().trim();
  const matches = (...values: (string | number)[]) => !q || values.some(v => String(v).toLowerCase().includes(q));
  const rows: Row[] = [];
  if (kind === "all" || kind === "point") {
    for (const p of points) {
      if (matches(p.title, p.section, p.brief)) {
        const chapter = chapters.find(ch => ch.id === p.chapter_id)?.title;
        rows.push({ ref: { kind: "point", point_id: p.id }, title: p.title,
          subtitle: [chapter, p.section].filter(Boolean).join(" · "), text: p.brief || p.title });
      }
    }
  }
  if (kind !== "point") {
    for (const page of pages) {
      const title = page.text.trim().split(/\n/, 1)[0].slice(0, 72);
      const num = "第 " + page.page_no + " 页";
      const subtitle = (book?.title ?? "课件") + " · " + num;
      const ref = { material_id: page.material_id, page_no: page.page_no, revision: page.revision };
      if (kind !== "quote" && matches(num, page.text, "p" + page.page_no)) {
        rows.push({ ref: { kind: "page", ...ref }, title, subtitle, text: page.text });
      }
      if (kind !== "page") {
        // Excerpts must be literal substrings of the versioned source.
        const lines = page.text.split(/\n+/).map(x => x.trim()).filter(x => x && matches(num, x));
        for (const line of lines.slice(0, kind === "all" ? 1 : 20)) {
          const offset = Math.max(0, line.toLowerCase().indexOf(q) - 80);
          const quote = line.slice(offset, offset + 1500);
          rows.push({ ref: { kind: "quote", quote, ...ref }, title: "“" + quote + "”", subtitle, text: quote });
        }
      }
    }
  }
  const rank = ({ ref }: Row) => {
    if (ref.kind === "point") return ref.point_id === (initial?.kind === "point" ? initial.point_id : point?.id) ? 0 : 2;
    if (initial && initial.kind !== "point" && initial.page_no === ref.page_no) return 0;
    return (focused.includes(ref.page_no) ? 1 : 3) + (ref.kind === "quote" ? 2 : 0);
  };
  rows.sort((a, b) => rank(a) - rank(b));
  const position = rows[cursor] ? cursor : 0;
  const current = rows[position];
  const ref = current?.ref;
  const slides: Link[] = ref?.kind === "point"
    ? pointPages(points.find(p => p.id === ref.point_id), material, end)
    : ref?.kind === "page" ? [{ ...ref, title: book?.title ?? "课件", reason: "课件页" }] : [];
  const preview = slides.length && !(showText && ref.kind === "page");
  const quote = !preview && excerpt && current && current.text === excerpt.page.text &&
    current.subtitle === excerpt.page.subtitle && current.ref.kind === excerpt.page.ref.kind ? excerpt.text : "";
  const pageError = error || (kind !== "point" && bookError);

  useLayoutEffect(() => { searchBox.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const box = list.current;
    const row = box?.children[position] as HTMLElement | undefined;
    if (!row || !box) return;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
  }, [position, query, kind, rows.length]);

  function confirm() {
    if (current) insert(quote && current.ref.kind !== "point" ? { ...current.ref, kind: "quote", quote } : current.ref);
  }

  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.target === searchBox.current && (e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      const visible = Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / 40));
      if (rows.length) move(Math.min(rows.length - 1, Math.max(0, position + (e.key === "PageDown" ? visible : -visible))));
    } else if (e.target === searchBox.current && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (rows.length) move((position + rows.length + (e.key === "ArrowDown" ? 1 : -1)) % rows.length);
    } else if (e.key === "Enter" && e.target === searchBox.current) {
      e.preventDefault();
      confirm();
    }
  }

  return <div className="wf-picker" onKeyDown={navigate}>
    <div className="wf-picker-head">
      <div className="wf-picker-search">
        <Search size={16} aria-hidden />
        <input ref={searchBox} role="combobox" aria-label="搜索引用" aria-expanded="true" aria-controls={id}
          aria-autocomplete="list" aria-activedescendant={current ? id + "-" + position : undefined}
          placeholder="搜索页码、知识点或原文" value={query} onChange={e => { search(e.target.value); move(0); }} />
      </div>
      <div className="wf-picker-tabs" role="group" aria-label="资料类型">
        {(Object.keys(filters) as Filter[]).map(key => <Button key={key} variant="ghost" size="sm"
          aria-pressed={key === kind} onClick={() => {
            choose(key);
            move(0);
            searchBox.current?.focus({ preventScroll: true });
          }}>{filters[key]}</Button>)}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="关闭引用" onClick={close}><X /></Button>
    </div>
    {books.length > 1 && kind !== "point" && <label className="wf-line border-b px-3 py-1 text-xs">
      搜索课件
      <select className="h-7 min-w-0 flex-1 truncate bg-popover" value={mid}
        onChange={e => { select(Number(e.target.value)); move(0); }}>
        {books.map(book => <option value={book.id} key={book.id}>{book.title}</option>)}
      </select>
    </label>}
    {pageError && <p role="alert" className="px-4 py-2 text-xs text-destructive">{pageError}</p>}
    <div className="wf-source">
      <div id={id} ref={list} className="wf-ref-list" role="listbox" aria-label="引用资料">
        {rows.map((item, i) => {
          const Icon = icons[item.ref.kind];
          return <div key={i} id={id + "-" + i} role="option" aria-selected={position === i}
            aria-label={[filters[item.ref.kind], item.subtitle, item.title].join(" · ")}
            data-kind={item.ref.kind} onMouseDown={e => e.preventDefault()} onClick={() => {
              move(i);
              searchBox.current?.focus({ preventScroll: true });
            }} onDoubleClick={() => insert(item.ref)}>
            <Icon size={15} aria-hidden />
            <span>{item.title}</span>
            <small>{item.ref.kind === "point" ? "知识点" : "第 " + item.ref.page_no + " 页"}</small>
          </div>;
        })}
      </div>
      {current ? <div className="wf-source-preview" data-kind={current.ref.kind}>
        {preview ? <LinkedSlides key={ref.kind === "point" ? "point-" + ref.point_id : current.subtitle}
          pages={slides} known={{ mid, ...data }} /> : <div className="wf-point-preview" tabIndex={0} key={kind + position + current.subtitle}>
          {current.ref.kind === "point" && <h3>{current.title}</h3>}
          <p className="select-text whitespace-pre-wrap break-words" onMouseUp={e => {
            const selection = window.getSelection();
            const text = selection?.toString().trim();
            if (selection && text && e.currentTarget.contains(selection.anchorNode) &&
                e.currentTarget.contains(selection.focusNode) && current.text.includes(text) && text.length <= 1500) {
              setExcerpt({ page: current, text });
            } else setExcerpt(undefined);
          }}>{current.text}</p>
        </div>}
        <div className="wf-source-bar">
          <span title={current.subtitle}>{current.subtitle}</span>
          {ref.kind === "page" && <Button size="sm" variant="ghost" aria-pressed={showText}
            onClick={() => { textMode(!showText); setExcerpt(undefined); }}>{showText ? "看课件" : "选原文"}</Button>}
          <Button size="sm" onClick={confirm}>{quote ? "摘引选段" : actions[current.ref.kind]}<CornerDownLeft /></Button>
        </div>
      </div> : <p role="status" className="wf-empty-results">{loading ? "正在读取课件…"
        : missing && !pages.length && kind !== "point" ? <>当前课件页没有可引用的文字。<OriginalLink page={missing} /></>
        : "没有找到相关资料"}</p>}
    </div>
  </div>;
}
