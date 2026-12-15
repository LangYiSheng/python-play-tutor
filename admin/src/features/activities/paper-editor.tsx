import { isAssessmentKind } from "../../../../shared/questions";
import { ListEmpty } from "@/components/common";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Layers, Shuffle } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SelectField } from "@/components/select-field";
import type { Point, QuestionCandidate } from "@/lib/types";
import { codingTypeLabels, kinds } from "@/features/questions/types";
import { QuestionChoice, QuestionTags } from "./question-choice";

const ALL_POINTS = -1;
const PAGE_SIZE = 50;

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickBalancedRandom(
  pool: QuestionCandidate[],
  count: number,
  pointRankMap: Map<number, number>,
): string[] {
  if (count <= 0 || pool.length === 0) return [];
  if (count >= pool.length) return shuffleArray(pool).map(q => q.id);

  const buckets = new Map<number, QuestionCandidate[]>();
  for (const q of pool) {
    const chapterKps = q.knowledge_point_ids.filter(id => pointRankMap.has(id));
    const key = chapterKps.length ? chapterKps[Math.floor(Math.random() * chapterKps.length)] : 0;
    const list = buckets.get(key) ?? [];
    list.push(q);
    buckets.set(key, list);
  }

  const bucketLists = shuffleArray([...buckets.values()]).map(list => shuffleArray(list));
  const picked: string[] = [];
  let idx = 0;
  while (picked.length < count) {
    let progressed = false;
    for (const list of bucketLists) {
      if (idx < list.length) {
        picked.push(list[idx].id);
        progressed = true;
        if (picked.length >= count) break;
      }
    }
    if (!progressed) break;
    idx += 1;
  }
  return picked;
}

interface Props {
  candidates: QuestionCandidate[]; questions: QuestionCandidate[]; points: Point[]; selected: string[];
  courseId: number; chapterId?: number; programming: boolean; assessment: boolean; order: boolean; excludedConflictCount?: number; onChange: (ids: string[]) => void;
}

export function PaperEditor({candidates, questions, points, selected, courseId, chapterId, programming, assessment, order, excludedConflictCount = 0, onChange}: Props) {
  const [focused, setFocused] = useState<number>(ALL_POINTS);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [page, setPage] = useState(1);
  const [drawDraft, setDrawDraft] = useState<string | null>(null);

  const rank = useMemo(() => new Map(points.map((p, i) => [p.id, i])), [points]);
  const groups = useMemo(() => {
    const map = new Map<number, QuestionCandidate[]>(points.map((p) => [p.id, []]));
    map.set(0, []);
    for (const q of candidates) {
      const ids = [...new Set(q.knowledge_point_ids.filter((id) => rank.has(id)))];
      for (const id of ids.length ? ids : [0]) map.get(id)!.push(q);
    }
    return map;
  }, [points, candidates, rank]);

  const active = focused === ALL_POINTS || groups.has(focused) ? focused : ALL_POINTS;
  const pointOptions = useMemo(
    () => [...points, ...(groups.get(0)!.length ? [{ id: 0, title: "未关联本章知识点" }] : [])],
    [points, groups],
  );
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const candidatesSet = useMemo(() => new Set(candidates.map((q) => q.id)), [candidates]);
  const pool = useMemo(
    () => (programming || active === ALL_POINTS ? candidates : groups.get(active) ?? []),
    [programming, active, candidates, groups],
  );
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return pool.filter(
      (q) =>
        (!kind || (programming ? q.coding_type : q.kind) === kind) &&
        (!term || [q.title, q.prompt_preview].join(" ").toLowerCase().includes(term)),
    );
  }, [pool, kind, programming, search]);
  const limit = assessment ? 100 : 5000;
  function toggle(ids: string[], checked: boolean) {
    const affected = new Set(ids);
    onChange(checked ? [...new Set([...selected,...ids])] : selected.filter(id => !affected.has(id)));
  }
  function pointRank(id: string) {
    const ranks = byId.get(id)?.knowledge_point_ids.map(k => rank.get(k) ?? points.length) ?? [];
    return Math.min(points.length,...ranks);
  }
  function typeRank(id: string) {
    const q = byId.get(id);
    if (!q) return Infinity;
    const type = Object.keys(kinds).indexOf(q.kind);
    const subtype = Object.keys(codingTypeLabels).indexOf(q.coding_type ?? "");
    return type * 10 + (subtype < 0 ? 9 : subtype);
  }
  const count = useMemo(
    () => visible.filter((q) => selectedSet.has(q.id)).length,
    [visible, selectedSet],
  );
  const visibleIdSet = useMemo(() => new Set(visible.map((q) => q.id)), [visible]);
  const outsideVisible = useMemo(
    () => selected.filter((id) => !visibleIdSet.has(id)),
    [selected, visibleIdSet],
  );
  const allSelectedCount = useMemo(
    () => candidates.filter((q) => selectedSet.has(q.id)).length,
    [candidates, selectedSet],
  );
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pagedVisible = useMemo(
    () => visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [visible, currentPage],
  );

  if (order) {
    return <div className="paper-order"><div className="flex flex-wrap items-center gap-2"><strong className="mr-auto">作答顺序 · {selected.length} 题</strong>
      <Button type="button" variant="outline" disabled={selected.length < 2} onClick={() => onChange([...selected].sort((a,b) =>
        (byId.get(a)?.title ?? a).localeCompare(byId.get(b)?.title ?? b,"zh-CN",{numeric:true})))}>按题目名称排序</Button>
      <Button type="button" variant="outline" disabled={selected.length < 2} onClick={() => onChange([...selected].sort((a,b) => pointRank(a)-pointRank(b)))}>按知识点排序</Button>
      <Button type="button" variant="outline" disabled={selected.length < 2} onClick={() => onChange([...selected].sort((a,b) => typeRank(a)-typeRank(b)))}>按题目类型排序</Button></div>
      {selected.length ? <ScrollArea label="作答顺序"><ol className="paper-rows">{selected.map((id,i) => <li className="paper-row" key={id}>
        <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">{i+1}.</span>
        <span>{byId.get(id)?.title ?? "题目已不可用"}</span>
        {byId.has(id) && <QuestionTags question={byId.get(id)!}/>}
        <small>{points[pointRank(id)]?.title ?? "未关联本章知识点"}</small>
        {!candidatesSet.has(id) && <Button type="button" variant="outline" onClick={() => toggle([id],false)}>移除</Button>}
      </li>)}</ol></ScrollArea> : <p className="hint">请先在「{programming ? "选择编程题" : "按知识点选题"}」中勾选题目。</p>}
    </div>;
  }
  const maxDrawable = Math.min(visible.length, Math.max(0, limit - outsideVisible.length));
  const defaultDraw = Math.min(10, maxDrawable);
  const drawValue = drawDraft ?? (defaultDraw > 0 ? String(defaultDraw) : "");
  const requestedDraw = Number(drawValue);
  const canDraw = maxDrawable > 0 && Number.isFinite(requestedDraw) && requestedDraw >= 1;

  function handleRandomDraw() {
    if (!canDraw) return;
    const targetCount = Math.max(1, Math.min(maxDrawable, Math.floor(requestedDraw)));
    const pickedIds = pickBalancedRandom(visible, targetCount, rank);
    onChange([...outsideVisible, ...pickedIds]);
  }

  const classId = new URLSearchParams(location.search).get("class");
  const classParam = classId ? `&class=${encodeURIComponent(classId)}` : "";
  const chapterParam = chapterId ? `&chapter=${chapterId}` : "";
  const categoryParam = assessment
    ? "assessment"
    : programming
      ? "programming_practice"
      : "objective_practice";
  const assemblyHref = `/teacher/assessments?course=${courseId}${classParam}&tab=assembly${chapterParam}&category=${categoryParam}`;

  const heading = programming
    ? "本章编程题"
    : active === ALL_POINTS
      ? "全部题目"
      : pointOptions.find(p => p.id === active)?.title ?? "本章题库";

  return <div className={`paper-picker ${programming ? "programming-picker" : ""}`}>{!programming && <section><div className="flex items-center justify-between gap-2"><strong>本章知识点</strong><small>已选 / 可选</small></div>
    <ScrollArea label="本章知识点"><div className="knowledge-rows">
    <button
      className="editor-list-item editor-list-item-all"
      type="button"
      aria-pressed={active === ALL_POINTS}
      onClick={() => { setFocused(ALL_POINTS); setSearch(""); setKind(""); setPage(1); setDrawDraft(null); }}
    >
      <span className="inline-flex items-center gap-1.5"><Layers className="size-3.5 shrink-0" aria-hidden="true" /><span>全部</span></span>
      <small>{allSelectedCount} / {candidates.length}</small>
    </button>
    {pointOptions.length > 0 && <div className="my-0.5 border-t" role="separator" />}
    {pointOptions.map(p => { const rows = groups.get(p.id)!; return <button className="editor-list-item" type="button" key={p.id} aria-pressed={p.id === active}
      onClick={() => { setFocused(p.id); setSearch(""); setKind(""); setPage(1); setDrawDraft(null); }}>{p.title}<small>{rows.filter(q=>selectedSet.has(q.id)).length} / {rows.length}</small></button>; })}
    </div></ScrollArea></section>}<section><div className="flex flex-wrap items-center justify-between gap-2"><strong>{heading}</strong>
      <div className="flex items-center gap-2">
        <small>题单共 {selected.length} 题</small>
        {selected.length > 0 && <Button type="button" size="xs" variant="ghost" onClick={() => onChange([])}>清空已选</Button>}
      </div>
    </div>
    <div className="flex gap-2"><Input aria-label="搜索题目" placeholder="搜索题目名称或题干" value={search} onChange={e=>{ e.stopPropagation(); setSearch(e.target.value); setPage(1); setDrawDraft(null); }} />
      <SelectField aria-label="筛选题型" placeholder="全部题型" value={kind} onValueChange={value => { setKind(value); setPage(1); setDrawDraft(null); }}><option value="">全部题型</option>
        {Object.entries(programming ? codingTypeLabels : kinds).filter(([k])=>programming || (assessment ? isAssessmentKind(k) : k !== "python")).map(([k,v])=><option key={k} value={k}>{v}</option>)}</SelectField></div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <label className="flex items-center gap-2"><input type="checkbox" ref={el=>{ if(el) el.indeterminate = count > 0 && count < visible.length; }}
        checked={visible.length > 0 && count === visible.length} disabled={!visible.length || selected.length + visible.length-count > limit}
        onChange={e=>toggle(visible.map(q=>q.id),e.target.checked)} />全选当前 {visible.length} 题</label>
      {visible.length > 0 && (
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">随机抽</span>
          <Input
            type="text"
            inputMode="numeric"
            aria-label="随机抽题数量"
            className="h-7 w-16 text-xs tabular-nums"
            value={drawValue}
            disabled={maxDrawable === 0}
            onChange={e => { e.stopPropagation(); setDrawDraft(e.target.value.replace(/\D+/g, "")); }}
          />
          <span className="text-xs text-muted-foreground">题</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!canDraw}
            onClick={handleRandomDraw}
          >
            <Shuffle /> 随机抽取
          </Button>
        </div>
      )}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground">
      <span>按题型配比抽题、检测缺口或 AI 补题？</span>
      <ButtonLink size="xs" variant="link" className="h-auto p-0 text-xs" href={assemblyHref}>
        前往「活动组卷」
      </ButtonLink>
    </div>
    {excludedConflictCount > 0 && (
      <p className="text-xs text-muted-foreground">
        已自动排除 {excludedConflictCount} 道本章{assessment ? "练习或随堂练习" : "测验或随堂练习"}互斥题目
      </p>
    )}
    <ScrollArea label="可选题目" key={`${active}:${currentPage}`}><div className="paper-rows divide-y">{pagedVisible.map(q=><QuestionChoice key={q.id} question={q} courseId={courseId}
      checked={selectedSet.has(q.id)} disabled={!selectedSet.has(q.id) && selected.length>=limit} onChange={checked=>toggle([q.id],checked)} />)}
      {!visible.length && <ListEmpty title="当前范围没有可选题目。" filtered={Boolean(search.trim() || kind)} reset={() => {setSearch("");setKind("");setPage(1);setDrawDraft(null);}} />}</div></ScrollArea>
    {totalPages > 1 && (
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground" aria-label="选题分页">
        <span className="tabular-nums">
          显示第 {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(visible.length, currentPage * PAGE_SIZE)} 题（第 {currentPage} / {totalPages} 页，共 {visible.length} 题）
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={currentPage <= 1}
            onClick={() => setPage(currentPage - 1)}
          >
            <ChevronLeft /> 上一页
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={currentPage >= totalPages}
            onClick={() => setPage(currentPage + 1)}
          >
            下一页 <ChevronRight />
          </Button>
        </div>
      </div>
    )}
    </section></div>;
}
