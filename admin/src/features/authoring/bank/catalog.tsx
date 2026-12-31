import { createContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BookOpen, ChevronDown, ChevronRight, Grid3X3, Layers, Plus, Search, X } from "lucide-react";
import { ErrorNotice, Pager } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuthoringFlow } from "@/features/assessments/authoring-flow";
import { chapterName, formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { useResource } from "@/lib/use-resource";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import type { KnowledgeChapter, KnowledgeOverview } from "@/lib/course-studio-api";
import { kindName, topicsOf, types, type Topic } from "./distribution";
import { TopicTree } from "../topic-sections";
import "./bank.css";

interface Selection {
  chapter?: number;
  point?: number;
  matrix: boolean;
  kind: string;
}

export interface CatalogFilter extends Selection {
  revision: number;
  select: (value: Selection) => void;
}

interface InventoryGroup {
  id?: number;
  kind: string;
  coding_type: string | null;
  count: number;
}
interface Inventory {
  all: InventoryGroup[];
  chapters: InventoryGroup[];
  points: InventoryGroup[];
}
interface Tally {
  total: number;
  counts: Record<string, number>;
}
interface Index {
  topics: Topic[];
  points: Map<number, Tally>;
  chapters: Map<number, Tally>;
  total?: number;
}

export const InventoryContext = createContext<Index>({ topics: [], points: new Map(), chapters: new Map() });

function group(rows: InventoryGroup[] = []) {
  const result = new Map<number, Tally>();
  for (const row of rows) {
    const id = row.id ?? 0;
    const tally: Tally = result.get(id) ?? { total: 0, counts: {} };
    const kind = row.kind === "python" ? row.coding_type ?? "python" : row.kind;
    tally.total += row.count;
    tally.counts[kind] = (tally.counts[kind] ?? 0) + row.count;
    result.set(id, tally);
  }
  return result;
}

function Tree({ chapters, inventory, filter }: { chapters: KnowledgeChapter[]; inventory: Index; filter: CatalogFilter }) {
  const [expanded, setExpanded] = useState<number[]>([]);
  const [closed, setClosed] = useState<number>();
  const preferred = filter.chapter ?? chapters.find((chapter) => chapter.points.length)?.id;
  const tree = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = tree.current;
    const viewport = nav?.closest(".main-content");
    if (!nav || !viewport || !nav.parentElement) return;
    const layout = nav.parentElement;
    // As the heading scrolls away, give the sticky tree the newly available space.
    const measure = () => {
      const bounds = viewport.getBoundingClientRect();
      const top = Math.max(bounds.top, layout.getBoundingClientRect().top);
      nav.style.setProperty("--qb-available", `${Math.max(160, Math.floor(bounds.bottom - top - 12))}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(layout);
    viewport.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", measure);
    };
  }, []);
  useLayoutEffect(() => {
    const nav = tree.current;
    if (!nav || nav.scrollHeight <= nav.clientHeight) return;
    const selected = nav.querySelector("button[aria-pressed=true]");
    if (!selected) return;
    const bounds = nav.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom)
      nav.scrollTop += item.top - bounds.top - (bounds.height - item.height) / 2;
  }, [filter.chapter, filter.point, chapters]);
  return (
    <nav className="qb-tree" ref={tree} aria-label="章节与知识点">
      <Button className="qb-all" variant="ghost" aria-pressed={!filter.chapter && !filter.point}
        onClick={() => filter.select({ ...filter, chapter: undefined, point: undefined })}>
        <Layers />全部章节<span>{inventory.total ?? "—"}</span>
      </Button>
      {chapters.map((chapter, index) => {
        const active = filter.chapter === chapter.id;
        const opened = expanded.includes(chapter.id) || (preferred === chapter.id && closed !== chapter.id);
        function expand(open: boolean) {
          if (open && !expanded.includes(chapter.id)) setExpanded([...expanded, chapter.id]);
          else if (!open) setExpanded(expanded.filter((id) => id !== chapter.id));
          if (preferred === chapter.id) setClosed(open ? undefined : chapter.id);
        }
        return (
          <Collapsible key={chapter.id} className="qb-branch" open={opened} onOpenChange={expand}>
            <div className="qb-node" data-active={active && !filter.point}>
              <CollapsibleTrigger render={<Button size="icon-sm" variant="ghost" />}
                aria-label={(opened ? "收起" : "展开") + chapter.title}>
                <ChevronRight className="qb-fold-icon" />
              </CollapsibleTrigger>
              <button type="button" aria-pressed={active && !filter.point} title={chapter.title}
                onClick={() => { expand(true); filter.select({ ...filter, chapter: chapter.id, point: undefined }); }}>
                <b>{String(chapter.order_index || index + 1).padStart(2, "0")}</b>
                <strong className="truncate">{chapterName(chapter.title)}</strong>
                <span>{inventory.total == null ? "—" : inventory.chapters.get(chapter.id)?.total ?? 0}</span>
              </button>
            </div>
            <CollapsibleContent className="qb-branch-panel">
              <div className="qb-leaves">
                {!chapter.points.length && <small className="p-2">还没有知识点</small>}
                <TopicTree points={chapter.points} current={filter.point}>{(p) => (
                  <button key={p.id} type="button" aria-pressed={filter.point === p.id}
                    onClick={() => filter.select({ ...filter, chapter: chapter.id, point: p.id })}>
                    <span className="truncate" title={p.title}>{p.title}</span>
                    <small>{inventory.total == null ? "—" : inventory.points.get(p.id)?.total ?? 0}</small>
                  </button>
                )}</TopicTree>
              </div>
            </CollapsibleContent>
          </Collapsible>
        );
      })}
    </nav>
  );
}

interface Axis {
  id: number;
  title: string;
  name: string;
  total: number;
  counts: Record<string, number>;
}

function Matrix({ rows, filter }: { rows: Axis[]; filter: CatalogFilter }) {
  const flow = useAuthoringFlow();
  const [query, setQuery] = useState("");
  const [coverage, setCoverage] = useState("all");
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const [focusPage, setFocusPage] = useState(1);
  const summary = !filter.chapter;
  const dimension = summary ? "章节" : "知识点";
  const matches = rows.filter((row) => row.title.toLowerCase().includes(query.trim().toLowerCase())
    && (coverage === "all" || (coverage === "empty") === (row.total === 0)));
  const page = Math.max(1, Math.min(Math.ceil(matches.length / size), focusPage));
  const visible = matches.slice((page - 1) * size, page * size);
  const uncategorized = visible.some((r) => types.reduce((n, k) => n + (r.counts[k] ?? 0), 0) < r.total);
  const choose = (id?: number, kind = "all") => filter.select({
    ...filter, chapter: summary ? id : filter.chapter, point: summary ? undefined : id, kind,
  });
  return (
    <section className="qb-heat">
      <header>
        <h3><BookOpen />按{dimension}看题型</h3>
        <div>题量少 <i /><i /><i /><i /> 多</div>
      </header>
      {rows.length > 10 && (
        <div className="qb-tools qb-matrix-tools">
          <div className="qb-search">
            <Search />
            <Input aria-label={"定位" + dimension} placeholder={"搜索" + dimension + "名称或编号"} value={query}
              onChange={(e) => { setQuery(e.currentTarget.value); setFocusPage(1); }} />
            {query && <Button variant="ghost" size="icon-xs" aria-label={"清空" + dimension + "搜索"}
              onClick={() => { setQuery(""); setFocusPage(1); }}><X /></Button>}
          </div>
          <SelectField aria-label="按题量筛选" value={coverage}
            onValueChange={(value) => { setCoverage(value); setFocusPage(1); }}>
            <option value="all">全部{dimension}</option><option value="empty">0 题</option><option value="ready">有题目</option>
          </SelectField>
          <span className="text-xs text-muted-foreground" aria-live="polite">{matches.length} {summary ? "章" : "个知识点"}</span>
        </div>
      )}
      {!visible.length ? <p className="py-6 text-center text-muted-foreground">没有匹配的{dimension}</p> : (
        <Table aria-label={"各" + dimension + "题型分布"}>
          <TableHeader>
            <TableRow>
              <TableHead><button type="button" onClick={() => choose()}>{dimension}</button></TableHead>
              {types.map((kind) => (
                <TableHead key={kind} className={kindName(kind).length > 2 ? "qb-long-axis" : undefined}>
                  <button type="button" aria-pressed={filter.kind === kind} onClick={() => choose(undefined, filter.kind === kind ? "all" : kind)}>
                    {kind === "debug" ? "改错" : kindName(kind)}
                  </button>
                </TableHead>
              ))}
              <TableHead>合计</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((row) => (
              <TableRow key={row.id}>
                <TableHead scope="row">
                  <button type="button" title={row.title} aria-label={summary ? "查看" + row.name + "的知识点" : row.title}
                    aria-pressed={summary ? undefined : filter.point === row.id}
                    onClick={() => choose(filter.point === row.id && !summary ? undefined : row.id)}>
                    <span>{row.title}</span>{summary && <ChevronRight aria-hidden size={14} />}
                  </button>
                </TableHead>
                {types.map((kind) => {
                  const n = row.counts[kind] ?? 0;
                  const selected = !summary && filter.point === row.id && filter.kind === kind;
                  const label = row.name + " · " + kindName(kind);
                  const hint = n || summary ? label + " · " + n + " 道" : "补题 · " + label;
                  return (
                    <TableCell key={kind}>
                      <button type="button" data-heat={n >= 5 ? 4 : n >= 3 ? 3 : n}
                        aria-pressed={summary ? undefined : selected} aria-label={hint} title={hint}
                        onClick={() => {
                          if (summary || n) choose(selected ? undefined : row.id, selected ? "all" : kind);
                          else flow?.launch("bank", row.id, { chapterId: filter.chapter, kind });
                        }}>
                        {n || summary ? n : <Plus aria-hidden size={13} />}
                      </button>
                    </TableCell>
                  );
                })}
                <TableCell>{row.total}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {uncategorized && <p className="text-xs text-muted-foreground">合计包含未标注具体题型的历史题目。</p>}
      <nav aria-label={dimension + "分页"}>
        <Pager page={page} size={size} total={matches.length} onPage={setFocusPage}
          onSize={(n) => { setFocusPage(1); setSize(n); }} />
      </nav>
    </section>
  );
}

function Catalog({ courseId, filter, children }: { courseId: number; filter: CatalogFilter; children: ReactNode }) {
  const tree = useResource<KnowledgeOverview>(`/teacher/courses/${courseId}/course-studio/knowledge`);
  const counts = useResource<Inventory>(`/teacher/courses/${courseId}/question-distribution`, filter.revision);
  const inventory = useMemo<Index>(() => ({
    topics: topicsOf(tree.data?.chapters ?? []),
    total: counts.data?.all.reduce((value, row) => value + row.count, 0),
    chapters: group(counts.data?.chapters),
    points: group(counts.data?.points),
  }), [tree.data, counts.data]);
  const point = inventory.topics.find((p) => p.point === filter.point);
  const chapters = tree.data?.chapters ?? [];
  const chapter = chapters.find((c) => c.id === (filter.chapter ?? point?.chapter));
  const selection = { ...filter, chapter: chapter?.id ?? filter.chapter };
  const total = !counts.data ? undefined : point ? inventory.points.get(point.point)?.total ?? 0
    : chapter ? inventory.chapters.get(chapter.id)?.total ?? 0 : inventory.total;
  const rows = chapter ? inventory.topics.filter((t) => t.chapter === chapter.id).map((t) => ({
    id: t.point, title: t.number + " " + t.label, name: t.label,
    ...(inventory.points.get(t.point) ?? { total: 0, counts: {} }),
  })) : chapters.map((c, i) => ({
    id: c.id, title: formatChapterLabel(c.title, c.order_index || i + 1, " · "), name: c.title,
    ...(inventory.chapters.get(c.id) ?? { total: 0, counts: {} }),
  }));
  return (
    <InventoryContext.Provider value={inventory}>
      <div className="qb">
        {(tree.error || counts.error) && <div className="flex gap-2">
          <ErrorNotice message={tree.error || counts.error} />
          <Button variant="outline" size="sm" onClick={() => { tree.reload(); counts.reload(); }}>重试</Button>
        </div>}
        <div className="qb-layout">
          <Tree chapters={chapters} inventory={inventory} filter={selection} />
          <section className="qb-body">
            <Collapsible open={filter.matrix} onOpenChange={(matrix) => filter.select({ ...filter, matrix })}>
              <div className="qb-context">
                <h2>{point?.label ?? chapter?.title ?? "全部章节"}</h2>
                {total != null && <span>{total} 道题</span>}
                <CollapsibleTrigger render={<Button variant={filter.matrix ? "secondary" : "outline"} size="sm" className="ml-auto" />}>
                  <Grid3X3 />题型分布<ChevronDown className="qb-fold-icon" />
                </CollapsibleTrigger>
              </div>
              <CollapsibleContent className="qb-matrix-panel">
                {counts.data && tree.data ? <Matrix key={chapter?.id ?? 0} rows={rows} filter={selection} />
                  : !counts.error && !tree.error && <p className="p-4 text-muted-foreground">正在统计题量…</p>}
              </CollapsibleContent>
            </Collapsible>
            {children}
          </section>
        </div>
      </div>
    </InventoryContext.Provider>
  );
}

export function QuestionSurface({ courseId, filter, children }: { courseId: number; filter?: CatalogFilter; children: ReactNode }) {
  if (!filter) return <Card className="gap-0 overflow-hidden py-0">{children}</Card>;
  return <Catalog courseId={courseId} filter={filter}>{children}</Catalog>;
}
