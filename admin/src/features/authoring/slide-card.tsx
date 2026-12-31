import { useEffect, useRef, useState } from "react";
import { AtSign, Check, FlipHorizontal2, Quote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePageMedia } from "@/features/materials/narration/use-page-media";
import type { AuthoringPage, AuthoringRef } from "@/lib/authoring-api";
import type { PageCitation } from "./composer";
import type { Link } from "./courseware-pages";
import { OriginalLink, useSources } from "./sources";

export function PageSurface({ page, text, busy, error, decorative }: {
  page: Link; text?: string; busy?: boolean; error?: string; decorative?: boolean;
}) {
  const { courseId } = useSources();
  const media = usePageMedia(courseId, page.material_id, page.page_no, "");
  const label = page.title + " · 第 " + page.page_no + " 页";
  const image = !media.imageFailed && media.pageImage;
  const unavailable = media.imageFailed && !media.pdfLoading && !media.pagePdf;
  return <div className="wf-slide-paper">
    {image ? <img src={image} alt={decorative ? "" : label} onError={() => media.setImageFailed(true)} />
      : decorative ? null
      : media.pagePdf ? <iframe title={label} tabIndex={-1} src={media.pagePdf + "#toolbar=0&navpanes=0&scrollbar=0&view=Fit"} />
      : unavailable && !busy ? <div className="wf-slide-text" tabIndex={0}>
          <p>{text || error || "本页暂无可用预览"}</p>
        </div> : <span role="status" className="wf-meta">正在读取课件…</span>}
  </div>;
}

// Keep a stable paper-sized placeholder, but release blobs as they leave the reading window.
function useNearby() {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const node = host.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: node.closest(".wf-slide-scroll"), rootMargin: "420px 0px",
    });
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);
  return { host, near };
}

export function Neighbour({ page, before }: { page: Link; before?: boolean }) {
  const { host, near } = useNearby();
  return <div ref={host} className={"wf-slide-edge" + (before ? " is-before" : "")} aria-hidden="true">
    {near && <PageSurface page={page} decorative />}
  </div>;
}

function CitePage({ citation, page, quote }: { citation: PageCitation; page?: AuthoringPage; quote?: string }) {
  const { prompt, limit } = citation;
  const kind = quote ? "quote" : "page";
  const cited = page && prompt.refs.some(r => r.kind === kind &&
    r.material_id === page.material_id && r.page_no === page.page_no && (!quote || r.quote === quote));
  const size = prompt.text.length + ("[引用" + (prompt.refs.length + 1) + "]").length -
    (prompt.text.includes("[待引用]") ? "[待引用]".length : 0);
  const reason = page?.needs_digest ? "请先补齐课件原文" : cited ? "已引用" : !page?.text.trim() || !page.revision ? "本页没有可引用的文字" :
    quote && Array.from(quote).length > 1500 ? "选段超过 1500 字，请缩短后引用" :
    prompt.refs.length >= 12 ? "最多引用 12 条资料" : size > limit ? "命题要求已达字数上限" : "";
  const label = quote ? "引用选中原文" : "引用本页";
  function insert() {
    if (!page || reason || citation.disabled || (quote && !page.text.includes(quote))) return;
    const ref: AuthoringRef = { kind, material_id: page.material_id, page_no: page.page_no,
      revision: page.revision, ...(quote ? { quote } : {}) };
    (citation.editor.current ?? citation.start)?.(ref);
  }
  return <Button size="sm" variant={quote ? "default" : "ghost"} disabled={citation.disabled || !!reason}
    title={reason || (citation.start && !prompt.text ? label + "到改题要求" : label)}
    onMouseDown={e => e.preventDefault()} onClick={insert}>
    {cited ? <><Check />已引用</> : <>{quote ? <Quote /> : <AtSign />}{label}</>}
  </Button>;
}

function Original({ page, quote, citation }: { page: AuthoringPage; quote?: string; citation?: PageCitation }) {
  const text = useRef<HTMLParagraphElement>(null);
  const [selected, select] = useState("");
  const canCite = !!citation;
  useEffect(() => {
    if (!canCite) return;
    const node = text.current!;
    const read = () => {
      const selection = window.getSelection();
      const range = selection?.rangeCount === 1 && !selection.isCollapsed && selection.getRangeAt(0);
      const value = range && node.contains(range.commonAncestorContainer) ? range.toString().trim() : "";
      select(page.text.includes(value) ? value : "");
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [page.text, canCite]);
  const offset = quote ? page.text.indexOf(quote) : -1;
  return <div className="wf-card-original">
    <p tabIndex={0} ref={text} aria-label={"第 " + page.page_no + " 页原文"}>
      {quote && offset >= 0 ? <>{page.text.slice(0, offset)}<mark>{quote}</mark>{page.text.slice(offset + quote.length)}</> : page.text}
    </p>
    {citation && selected && <div className="wf-quote-action">
      {Array.from(selected).length > 1500 ? <span role="alert">选段过长，请缩短后引用</span> :
        <CitePage citation={citation} page={page} quote={selected} />}
    </div>}
  </div>;
}

export function SlideCard({ page, body, error, citation }: {
  page: Link; body?: AuthoringPage; error?: string; citation?: PageCitation;
}) {
  const { host, near } = useNearby();
  const [back, flip] = useState(false);
  const original = back && !!body?.text.trim();
  const label = "第 " + page.page_no + " 页";
  const special = !["知识点关联", "命题依据", "本章课件"].includes(page.reason);
  return <article className="wf-slide-card" data-page={page.page_no} aria-label={page.title + " · " + label}>
    <div className="wf-card-sheet" ref={host} data-back={original}>
      <div className="wf-card-face" aria-hidden={original} inert={original}>
        {near && <PageSurface page={page} text={body?.text} error={error} />}
      </div>
      {original && body && <Original page={body} quote={page.quote} citation={citation} />}
      <div className="wf-card-tools">
        {citation && <CitePage citation={citation} page={body} />}
        {body?.text.trim() && <Button size="icon-sm" variant="ghost" aria-pressed={original}
          aria-label={original ? "翻回课件" : "翻到原文"} title={original ? "翻回课件" : "翻到原文"}
          onClick={() => flip(!original)}><FlipHorizontal2 /></Button>}
      </div>
      {page.origin && <span className="wf-card-origin" data-suggestion={page.origin === "建议出处"}>
        <svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 110 28">
          <path d="M0 0H110V2C98 2 95 6 93 14C91 23 87 27 77 27H33C23 27 19 23 17 14C15 6 12 2 0 2Z" fill="currentColor" />
        </svg>
        <span>{page.origin}</span>
      </span>}
    </div>
    <footer><span>{label}</span>
      {special && !page.reason.endsWith("出处") && <span className="wf-card-reason">{page.reason}</span>}
      {page.excerpt && <span>命题仅使用部分原文</span>}
      {body?.needs_digest
        ? <span>待整理 · <OriginalLink page={body} /></span>
        : !body?.text.trim() && <span>{error || (body ? "暂无原文" : "读取中…")}</span>}
    </footer>
  </article>;
}
