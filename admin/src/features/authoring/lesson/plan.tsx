import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, FileText, Plus, Presentation, RotateCcw, Sparkles,
} from "lucide-react";
import { Empty, ErrorNotice, Pager } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LessonPlanProps } from "@/features/assessments/authoring-flow";
import { MatrixQuantity } from "@/features/assessments/matrix-quantity";
import { QuestionSource } from "@/features/assessments/question-source";
import { originalText, type NarrationList } from "@/features/materials/narration/api";
import { usePageMedia } from "@/features/materials/narration/use-page-media";
import { errorMessage } from "@/lib/api";
import { courseStudioApi, type KnowledgeChapter } from "@/lib/course-studio-api";
import { materialBlocksApi, type ObjectiveQuestionKind } from "@/lib/material-blocks-api";
import { useResource } from "@/lib/use-resource";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { kindColor, kindName, maxBatch } from "../bank/distribution";
import { StoredQuestion } from "../question";
import { SectionHead, SectionRows, useTopicSections } from "../topic-sections";
import {
  addToSelected, assign, buildRows, changeAmount, keyFor, kinds, lessonSelection, pageLimit, pageRange, switchPage, toggleQuestion,
  type LessonPlanState, type LessonResources, type LessonRow, type PagePlan,
} from "./selection";
import "./plan.css";

type Resource = LessonResources & { chapters: KnowledgeChapter[] };
const label = (page: PagePlan) => "第 " + page.after_page_no + " 页";

function Type({ kind }: { kind: ObjectiveQuestionKind }) {
  return (
    <span className="dp-pill">
      <i className="dp-dot" style={{ background: kindColor(kind) }} />{kindName(kind)}
    </span>
  );
}

function Slide({ courseId, materialId, pageNo, text }: {
  courseId: number; materialId: number; pageNo: number; text?: string | null;
}) {
  const media = usePageMedia(courseId, materialId, pageNo, "");
  const title = `第 ${pageNo} 页`;
  return (
    <div className="wf-ppt overflow-hidden bg-background tab-panel-enter">
      {!media.imageFailed && media.pageImage
        ? <img className="block h-auto w-full" src={media.pageImage} alt={title} onError={() => media.setImageFailed(true)} />
        : media.pagePdf
          ? <iframe title={title} className="aspect-video w-full border-none"
              src={media.pagePdf + "#toolbar=0&navpanes=0&scrollbar=0&view=Fit"} />
          : <div className="min-h-40 whitespace-pre-wrap p-4 text-sm leading-6 [overflow-wrap:anywhere]">
            {media.imageFailed && !media.pdfLoading ? text || "本页预览暂不可用" : "正在读取课件…"}
          </div>}
    </div>
  );
}

function Preview({ courseId, materialId, row, children }: {
  courseId: number; materialId: number; row: LessonRow; children?: ReactNode;
}) {
  const { page, topic, sourcePages } = row;
  const [cursor, setCursor] = useState<{ key: string; index: number }>();
  const key = keyFor(page);
  const index = cursor?.key === key ? cursor.index : 0;
  const pageNo = sourcePages[index];
  const narration = useResource<NarrationList>(`/teacher/courses/${courseId}/materials/${materialId}/narrations`);
  const slide = narration.data?.pages.find((p) => p.page_no === pageNo);
  const script = slide?.narration?.text;
  return (
    <aside className="lp-preview" aria-label="课件预览">
      <header className="lp-header">
        <h3><Presentation size={16} />课件预览</h3>
        <div className="dp-flex">
          {sourcePages.length > 1 && <Button variant="ghost" size="icon-sm" aria-label="上一张关联页"
            disabled={index === 0} onClick={() => setCursor({ key, index: index - 1 })}><ChevronLeft /></Button>}
          <span className="lp-page" aria-live="polite">第 {pageNo} 页</span>
          {sourcePages.length > 1 && <Button variant="ghost" size="icon-sm" aria-label="下一张关联页"
            disabled={index >= sourcePages.length - 1} onClick={() => setCursor({ key, index: index + 1 })}><ChevronRight /></Button>}
        </div>
      </header>
      <div key={key} className="lp-preview-content tab-panel-enter">
        <Slide key={pageNo} courseId={courseId} materialId={materialId} pageNo={pageNo} text={slide && originalText(slide)} />
        <div className="lp-source">
          <h4>{topic}</h4>
          <p title="命题仅使用关联页中能读取的内容">出题范围 · 第 {pageRange(sourcePages)} 页</p>
          {!row.issue && <p>插在{label(page)}后</p>}
        </div>
        <ErrorNotice message={narration.error} />
        {children}
        {script?.trim() && (
          <div className="lp-script">
            <h4><FileText size={15} />本页讲稿</h4>
            <p>{script}</p>
          </div>
        )}
      </div>
    </aside>
  );
}

function Choices({ courseId, row, fresh, picks, locked, update }: {
  courseId: number; row: LessonRow; fresh: boolean; picks: Map<string, string>;
  locked: boolean; update: (page: PagePlan) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [number, setNumber] = useState(1);
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const { existing, page, candidates, issue } = row;
  const selectedIds = new Set(page.slots.map((s) => picks.get(s.id)).filter(Boolean));
  const added = new Set(picks.values());
  const available = candidates.filter((q) => !added.has(q.id) || selectedIds.has(q.id));
  const list = fresh ? existing : [...existing, ...available];
  const actual = Math.max(1, Math.min(number, Math.ceil(list.length / size)));
  const full = page.question_ids.length + page.slots.length >= pageLimit;
  if (issue) return <p className="lp-hint text-destructive">{issue}</p>;
  if (fresh && !existing.length) return null;
  return (
    <section className="lp-choices tab-panel-enter" aria-label={label(page) + "选题"}>
      <header className="lp-header">
        <h3>{label(page)} · {fresh ? "已有题目" : "题库选题"}</h3>
        {!fresh && <span className="dp-sub">{page.question_ids.length >= pageLimit ? "已满 5 道"
          : `已选 ${selectedIds.size} 道 · AI 出 ${page.slots.length - selectedIds.size} 道`}</span>}
      </header>
      {list.slice((actual - 1) * size, actual * size).map((q) => {
        const selected = selectedIds.has(q.id);
        const replaces = page.slots.some((s) => !picks.has(s.id) && s.kind === q.kind);
        const noSpace = full && !selected && !replaces;
        const action = selected ? "改用 AI" : "选用";
        return (
          <Collapsible key={q.id} className="lp-choice" open={expanded === q.id} onOpenChange={(open) => setExpanded(open ? q.id : null)}>
            <div className="lp-question-row">
              <CollapsibleTrigger className="lp-stem" aria-label={"预览题目 " + q.id + " " + q.title}>
                <ChevronDown className="transition-transform duration-200 motion-reduce:transition-none" />
                <Type kind={q.kind} />
                <span className="lp-text">{q.title || q.prompt}</span>
              </CollapsibleTrigger>
              {existing.includes(q) ? <span className="dp-sub">已选入本页</span> : <>
                {selected && <span className="dp-flex dp-accent"><Check />已选</span>}
                <Button variant={selected ? "ghost" : "outline"} size="sm" aria-label={action + " " + q.id}
                  disabled={locked || noSpace}
                  title={noSpace ? "本页已满 5 道，请先减少题量" : !selected && replaces ? "使用这道题，少生成一道" : undefined}
                  onClick={() => update(toggleQuestion(page, q, picks))}>
                  {selected ? <Sparkles /> : replaces ? <ArrowLeftRight /> : <Plus />}{action}
                </Button>
              </>}
            </div>
            <CollapsibleContent>
              {expanded === q.id && <div className="lp-question"><StoredQuestion id={q.id} courseId={courseId} /></div>}
            </CollapsibleContent>
          </Collapsible>
        );
      })}
      {!list.length && <p className="lp-empty">本页暂无可选题目，新增题目由 AI 生成。</p>}
      <Pager page={actual} size={size} total={list.length} onPage={setNumber} onSize={(n) => { setSize(n); setNumber(1); }} />
    </section>
  );
}

type SetupProps = LessonPlanProps & {
  data: Resource;
  chapter: KnowledgeChapter;
  initial?: LessonPlanState;
  onSelectChapter: (id: number) => void;
};

function Setup({ courseId, materialId, pageNo, draft, busy, initial, data, chapter, onNext, onClose, onSelectChapter }: SetupProps) {
  const [rows, setRows] = useState(() => buildRows(chapter, data, draft, initial));
  const [index, setIndex] = useState(() => Math.max(0, rows.findIndex((row) => row.sourcePages.includes(pageNo))));
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const main = useRef<HTMLDivElement>(null);
  const [previous, setPrevious] = useState<{ rows: LessonRow[]; message: string }>();
  const [fresh, setFresh] = useState(initial?.fresh ?? !!draft);
  const pageNumber = Math.floor(index / size) + 1;
  const active = rows[index];
  const sections = useTopicSections(
    rows.slice((pageNumber - 1) * size, pageNumber * size),
    row => chapter.points.find(pt => pt.id === row.page.knowledge_point_id)?.section,
    row => row === active,
  );
  const possible = rows.filter((row) => !row.issue && row.page.question_ids.length < pageLimit);
  const locations = new Set(possible.map((row) => row.page.after_page_no));
  const selected = possible.filter((row) => row.page.enabled);
  const all = locations.size > 0 && selected.length === locations.size;
  const changes = selected.flatMap((row) => row.page.slots);
  const picks = assign(rows, fresh);
  const ai = changes.length - picks.size;
  const unresolved = selected.some((row) => !row.page.slots.length);
  const unavailable = !fresh && changes.some((slot) => slot.pick && !picks.has(slot.id));
  const hint = unresolved ? "还有未配题的页，请设置题量或取消勾选。"
    : unavailable ? "上次选用的题目已不可用，请重新配题或改为全部出新题。"
    : ai > maxBatch ? `单次最多生成 ${maxBatch} 道题，请减少本次题量。` : "";
  function toggleAll() {
    setPrevious(undefined);
    let next = rows;
    const keep = new Set(selected.map((r) => r.page.after_page_no));
    for (const row of possible) {
      if (all && row.page.enabled) next = switchPage(next, keyFor(row.page), false);
      if (!all && !keep.has(row.page.after_page_no)) {
        next = switchPage(next, keyFor(row.page), true);
        keep.add(row.page.after_page_no);
      }
    }
    setRows(next);
  }
  function selectUnconfigured() {
    setPrevious({ rows, message: "已跳过配置过随堂的知识点" });
    let next = rows;
    const keep = new Set(selected.filter(r => !r.page.targetId).map(r => r.page.after_page_no));
    for (const {page} of possible) {
      if (page.enabled && page.targetId) next = switchPage(next, keyFor(page), false);
      if (!page.targetId && !keep.has(page.after_page_no)) {
        next = switchPage(next, keyFor(page), true);
        keep.add(page.after_page_no);
      }
    }
    setRows(next);
  }
  function add(kind: ObjectiveQuestionKind) {
    const result = addToSelected(rows, kind);
    setPrevious({
      rows,
      message: `已新增 ${result.added} 道${kindName(kind)}` + (result.full ? `，跳过 ${result.full} 个已满的知识点` : ""),
    });
    setRows(result.rows);
  }
  function update(next: PagePlan) {
    setPrevious(undefined);
    setRows((current) => current.map((row) => {
      if (keyFor(row.page) === keyFor(next)) return { ...row, page: next };
      if (next.enabled && next.after_page_no === row.page.after_page_no && row.page.enabled)
        return { ...row, page: { ...row.page, enabled: false, slots: [] } };
      return row;
    }));
  }
  function submit() {
    const title = draft ? active.page.title : chapter.title + " · 随堂练习";
    onNext(lessonSelection(courseId, materialId, chapter.id, !draft, fresh, rows, title));
  }
  const choices = active && (
    <Choices key={keyFor(active.page)} courseId={courseId} row={active} fresh={fresh} picks={picks} locked={!!busy} update={update} />
  );
  return (
    <>
      <div className="wf-plan">
        {active ? (
          <div className="lp-shell">
            <Preview courseId={courseId} materialId={materialId} row={active}>{!draft && choices}</Preview>
            <div className="lp-main dp-plan" ref={main}>
              <section className="lp-distribution">
                <header className="lp-header lp-plan-header">
                  <h3>新增题型<span className="dp-sub">含已有题，每页最多 5 道</span></h3>
                  <QuestionSource freshOnly={fresh} onChange={setFresh} disabled={busy} />
                  <div className="dp-counts" role="status">
                    {!fresh && <span>题库选用 <b>{picks.size}</b> 道</span>}
                    <span className="dp-flex dp-accent"><Sparkles /> AI 出 <b>{ai}</b> 道</span>
                  </div>
                </header>
                {!draft && data.chapters.length > 1 && (
                  <SelectField aria-label="随堂练习所属章节" value={String(chapter.id)}
                    onValueChange={(value) => onSelectChapter(Number(value))}>
                    {data.chapters.map((c) => <option key={c.id} value={String(c.id)}>{c.title}</option>)}
                  </SelectField>
                )}
                {!draft && (
                  <div className="lp-bulk">
                    <span>已选 <b>{selected.length}</b> 个知识点</span>
                    {possible.some(row => row.page.targetId) &&
                      <Button size="sm" variant="ghost" disabled={busy} onClick={selectUnconfigured}>只选未配置</Button>}
                    <DropdownMenu>
                      <DropdownMenuTrigger disabled={!!busy || !selected.length}
                        render={<Button size="sm" variant="outline" />}>
                        <Plus />批量加题<ChevronDown />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="min-w-48">
                        {kinds.map((kind) => (
                          <DropdownMenuItem key={kind} onClick={() => add(kind)}>
                            <Type kind={kind} /><span className="ml-auto text-xs text-muted-foreground">每个加 1 道</span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    {previous && <span role="status">{previous.message}</span>}
                    <Button variant="ghost" size="xs" disabled={busy} className="ml-auto"
                      onClick={() => {
                        setRows(previous?.rows ?? buildRows(chapter, data));
                        setPrevious(undefined);
                      }}>
                      <RotateCcw />{previous ? "撤销批量加题" : "恢复默认"}
                    </Button>
                  </div>
                )}
                <div className="lp-matrix dp-matrix">
                  <Table aria-label="随堂练习题型分布">
                    <TableHeader>
                      <TableRow>
                        <SectionHead sections={sections}>
                          <span className="lp-topic">
                            {!draft && <Checkbox aria-label="全选可出题页" checked={all || (selected.length ? "indeterminate" : false)}
                              disabled={busy || !possible.length} onCheckedChange={toggleAll} />}
                            知识点与课件页
                          </span>
                        </SectionHead>
                        {kinds.map((kind) => <TableHead key={kind}><Type kind={kind} /></TableHead>)}
                        <TableHead>新增</TableHead><TableHead>已有</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <SectionRows sections={sections} summary={group => {
                          const slots = group.flatMap(r => r.page.enabled ? r.page.slots : []);
                          return <>
                            {kinds.map(kind => <TableCell key={kind}>{slots.filter(s => s.kind === kind).length || "–"}</TableCell>)}
                            <TableCell>{slots.length}</TableCell>
                            <TableCell>{group.reduce((n, r) => n + r.page.question_ids.length, 0)}</TableCell>
                          </>;
                        }}>{item => {
                        const { page, topic, issue, sourcePages } = item;
                        const full = page.question_ids.length >= pageLimit;
                        const left = Math.max(0, pageLimit - page.question_ids.length - page.slots.length);
                        const select = () => setIndex(rows.indexOf(item));
                        const locked = !!busy || full || !!issue;
                        return (
                          <TableRow key={keyFor(page)} onFocusCapture={select} onClick={select}>
                            <TableHead scope="row">
                              <span className="lp-topic">
                                {!draft && <Checkbox aria-label={"选择" + label(page) + " " + topic} disabled={locked} checked={page.enabled}
                                  onCheckedChange={(enabled) => { setPrevious(undefined); setRows(switchPage(rows, keyFor(page), enabled)); }} />}
                                <button type="button" className="lp-select" aria-label={`预览第 ${pageRange(sourcePages)} 页 ${topic}`}
                                  aria-pressed={active.page === page} onClick={select}>
                                  <span>{topic}</span>
                                  <span className="lp-number">第 {pageRange(sourcePages)} 页{!issue && <> · {label(page)}后插入</>}</span>
                                </button>
                              </span>
                            </TableHead>
                            {kinds.map((kind) => {
                              const count = page.slots.filter((s) => s.kind === kind).length;
                              return (
                                <TableCell key={kind}>
                                  <MatrixQuantity name={label(page) + " " + kindName(kind)} value={count} min={0} max={count + left}
                                    locked={locked} color={kindColor(kind)} onChange={(n) => update(changeAmount(page, kind, n))} />
                                </TableCell>
                              );
                            })}
                            <TableCell>{issue ? <span className="lp-missing" title={issue}>需核对</span>
                              : page.enabled && !page.slots.length ? <span className="lp-missing">未配</span>
                              : <b>{page.enabled ? page.slots.length : "—"}</b>}</TableCell>
                            <TableCell><span className="dp-sub">{full ? "5 已满" : page.question_ids.length || "—"}</span></TableCell>
                          </TableRow>
                        );
                      }}</SectionRows>
                      {!draft && (
                        <TableRow className="dp-total">
                          <TableHead scope="row">合计</TableHead>
                          {kinds.map((kind) => <TableCell key={kind}>{changes.filter((s) => s.kind === kind).length || "—"}</TableCell>)}
                          <TableCell>{changes.length}</TableCell>
                          <TableCell>{rows.reduce((n, r) => n + r.page.question_ids.length, 0)}</TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
                <Pager page={pageNumber} size={size} total={rows.length}
                  onPage={(p) => { setIndex((p - 1) * size); if (main.current) main.current.scrollTop = 0; }}
                  onSize={(n) => { setSize(n); if (main.current) main.current.scrollTop = 0; }} />
                {possible.length > locations.size && <p className="lp-hint">同一页有多个知识点时，选择其中一个作为出题依据。</p>}
                {hint && <p role="alert" className="lp-hint">{hint}</p>}
              </section>
              {draft && choices}
            </div>
          </div>
        ) : <Empty title="课件中还没有关联页码的知识点，请先整理知识点，或在当前页单独添加随堂。" />}
      </div>
      <DialogFooter className="wf-footer">
        <Button variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
        <Button disabled={!!busy || !changes.length || !!hint} onClick={submit}>
          {ai ? <>下一步 · 生成 {ai} 道<ArrowRight /></> : <>插入 {changes.length} 道<Check /></>}
        </Button>
      </DialogFooter>
    </>
  );
}

export function LessonPlan(props: LessonPlanProps) {
  const { courseId, materialId, draft, onClose } = props;
  const restored = props.initial as LessonPlanState | undefined;
  const initial = restored?.courseId === courseId && restored.materialId === materialId ? restored : undefined;
  const [data, setData] = useState<Resource>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [chosen, setChosen] = useState(initial?.chapterId ?? props.chapterId);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      courseStudioApi.listKnowledge(courseId, signal),
      materialBlocksApi.list(courseId, materialId, signal),
      materialBlocksApi.recommend(courseId, materialId, { questions_per_page: 1 }, signal),
      draft ? materialBlocksApi.candidateQuestions(courseId, materialId,
        { knowledge_point_id: draft.knowledgePointId, limit: 200 }, signal) : { items: [] },
    ]).then(([tree, current, suggestions, candidates]) => {
      if (signal.aborted) return;
      const chapters = tree.chapters.filter((c) => c.materials.some((m) => m.id === materialId)
        && (draft ? !draft.knowledgePointId || c.points.some((p) => p.id === draft.knowledgePointId)
          : c.points.some((p) => suggestions.recommendations.some((r) => r.knowledge_point_id === p.id))));
      setData({ chapters, items: current.items, candidates: candidates.items, recommendations: suggestions.recommendations });
    }).catch((e) => {
      if (!signal.aborted) setError(errorMessage(e));
    });
    return () => controller.abort();
  }, [courseId, materialId, draft, revision]);

  const chapter = data?.chapters.find((c) => c.id === chosen) ?? data?.chapters[0];
  if (data && chapter) return <Setup key={chapter.id} {...props} data={data} chapter={chapter}
    initial={initial?.chapterId === chapter.id ? initial : undefined} onSelectChapter={setChosen} />;
  return (
    <>
      <div className="wf-plan items-center justify-center gap-4">
        {error ? <><ErrorNotice message={error} /><Button variant="outline" onClick={() => {
          setError(""); setRevision((n) => n + 1);
        }}>重试</Button></>
          : <Empty title={!data ? "正在读取课件与题库…" : draft ? "请先将课件关联到当前知识点所在章节"
            : "尚无按页关联的知识点，可在课件中选择「插在当前页后」单独添加随堂。"} />}
      </div>
      <DialogFooter className="wf-footer"><Button variant="ghost" onClick={onClose}>关闭</Button></DialogFooter>
    </>
  );
}
