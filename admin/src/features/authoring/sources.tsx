import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { authoringApi, type AuthoringPage, type AuthoringRef, type AuthoringSlotInput, type AuthoringTemplate } from "@/lib/authoring-api";
import { errorMessage } from "@/lib/api";
import { courseStudioApi, type KnowledgeChapter } from "@/lib/course-studio-api";
import { builtins, type Sheet } from "./plan";

export type Template = (typeof builtins)[number] | AuthoringTemplate;
interface Sources {
  courseId: number;
  sheet: Sheet;
  chapters: KnowledgeChapter[];
  railCollapsed: boolean;
  collapseRail: (value: boolean) => void;
  topic: (slot: AuthoringSlotInput) => string;
  label: (ref: AuthoringRef) => string;
  error: string;
  templateError: string;
  ready: boolean;
  preferred: string;
  prefer: (id: string) => void;
  templates: Template[];
  save: (template: Pick<AuthoringTemplate, "title" | "text">, replace?: AuthoringTemplate) => Promise<AuthoringTemplate>;
}

const Source = createContext<Sources | null>(null);
export function useSources() {
  const source = useContext(Source);
  if (!source) throw new Error("命题资料尚未打开");
  return source;
}

export function OriginalLink({ page }: { page: AuthoringPage }) {
  const { courseId } = useSources();
  return <a className="font-medium text-foreground underline underline-offset-4"
    target="_blank" rel="noreferrer"
    href={`/teacher/courseware?course=${courseId}&material=${page.material_id}&page=${page.page_no}&tab=source`}>
    去补齐原文
  </a>;
}

export function useDocumentPages(mid?: number) {
  const { courseId } = useSources();
  const [data, update] = useState<{ key: string; pages: AuthoringPage[]; error?: string }>();
  const key = courseId + ":" + mid;
  useEffect(() => {
    if (!mid) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function readPages() {
      if (!mid) return;
      window.removeEventListener("focus", readPages);
      try {
        const { pages } = await authoringApi.pages(courseId, mid, signal);
        if (signal.aborted) return;
        update({ key, pages });
      } catch (e) {
        if (signal.aborted) return;
        update(previous => previous?.key === key && previous.pages.length
          ? previous : { key, pages: [], error: errorMessage(e) });
      }
      // 另一个标签页可能刚补齐原文或完成校订，保留本题草稿和滚动位置。
      window.addEventListener("focus", readPages);
    }
    void readPages();
    return () => {
      controller.abort();
      window.removeEventListener("focus", readPages);
    };
  }, [mid, courseId, key]);
  return data?.key === key ? { ...data, loading: false } : { pages: undefined, loading: !!mid, error: undefined };
}

export function SourceProvider({ children, courseId, viewerId, sheet, enabled }: {
  children: ReactNode; courseId: number; viewerId: number; sheet: Sheet; enabled: boolean;
}) {
  const [chapters, setChapters] = useState<KnowledgeChapter[]>([]);
  const [railCollapsed, collapseRail] = useState(false);
  const [personal, setPersonal] = useState<AuthoringTemplate[]>([]);
  const [ready, setReady] = useState(false);
  const [error, report] = useState("");
  const [templateError, reportTemplates] = useState("");
  const prefKey = "teacher:default-template:" + viewerId + ":" + courseId;
  const [preferred, setPreferred] = useState(() => {
    try { return localStorage.getItem(prefKey) || ""; }
    catch { return ""; }
  });
  function prefer(id: string) {
    setPreferred(id);
    try { localStorage.setItem(prefKey, id); } catch { /* Only this session can retain the preference. */ }
  }

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    courseStudioApi.listKnowledge(courseId, signal).then(res => {
      if (signal.aborted) return;
      setChapters(res.chapters);
      report("");
    }).catch(e => { if (!signal.aborted) report(errorMessage(e)); });
    authoringApi.templates(courseId, signal).then(res => {
      if (signal.aborted) return;
      setPersonal(res.templates);
      reportTemplates("");
    }).catch(e => { if (!signal.aborted) reportTemplates(errorMessage(e)); })
      .finally(() => { if (!signal.aborted) setReady(true); });
    return () => controller.abort();
  }, [courseId, enabled]);

  const points = useMemo(() => new Map(chapters.flatMap(ch => ch.points.map(p => [p.id, p.title] as const))), [chapters]);
  const books = useMemo(() => new Map(chapters.flatMap(ch => ch.materials.map(m => [m.id, m.title] as const))), [chapters]);
  const topic = useCallback((slot: AuthoringSlotInput) => {
    if (slot.point_id && points.has(slot.point_id)) return points.get(slot.point_id)!;
    if (slot.after_page_no) return "第 " + slot.after_page_no + " 页";
    return chapters.find(ch => ch.id === slot.chapter_id)?.title || (slot.point_id ? "知识点 " + slot.point_id : "本章");
  }, [points, chapters]);
  const label = useCallback((ref: AuthoringRef) => {
    if (ref.kind === "point") return points.get(ref.point_id) ?? "知识点 " + ref.point_id;
    if (ref.kind === "quote") return "“" + (ref.quote ?? "").slice(0, 24) + ((ref.quote?.length ?? 0) > 24 ? "…" : "") + "”";
    return (books.get(ref.material_id) ?? "课件") + " · 第 " + ref.page_no + " 页";
  }, [points, books]);

  async function save(template: Pick<AuthoringTemplate, "title" | "text">, replace?: AuthoringTemplate) {
    const next = await authoringApi.saveTemplate(courseId, {
      ...template, id: replace?.id, revision: replace?.revision,
    });
    setPersonal(prev => [next, ...prev.filter(item => item.id !== next.id)]);
    return next;
  }

  return <Source.Provider value={{
    courseId, sheet, chapters, railCollapsed, collapseRail, topic, label, error, ready, preferred, prefer, templateError,
    templates: [...builtins, ...personal], save,
  }}>{children}</Source.Provider>;
}
