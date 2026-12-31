import { useState } from "react";
import { ArrowRight, BookOpen, ChevronDown, ChevronRight, Equal, ListPlus, Minus, Plus, RotateCcw, X } from "lucide-react";
import { Empty, ErrorNotice, Pager } from "@/components/common";
import { Button } from "@/components/ui/button";
import { chapterName } from "@/features/chapter-studio/chapter-title";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MatrixQuantity } from "@/features/assessments/matrix-quantity";
import type { BankPlanProps } from "@/features/assessments/authoring-flow";
import type { KnowledgeChapter, KnowledgeOverview } from "@/lib/course-studio-api";
import { TopicTree } from "../topic-sections";
import { useResource } from "@/lib/use-resource";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import {
  asChapterPlan, chapterRows, initialBankPlan, kindColor, kindName, maxBatch, maxCoding, maxColumn,
  remaining, resize, slotsOf, spread, sum, topicsOf, totalsOf, types, updateScope, type Distribution,
} from "./distribution";
import "./bank.css";
import "./plan.css";

const presets = [
  { name: "随堂小测", amounts: [2, 1, 1] },
  { name: "基础巩固", amounts: [4, 2, 2, 2] },
  { name: "综合应用", amounts: [3, 2, 1, 2, 2, 1, 1] },
  { name: "编程练习", amounts: [0, 0, 0, 0, 0, 0, 0, 2, 2, 2] },
];

function Scope({ chapters, plan, byChapter, onMode, onChange }: {
  chapters: KnowledgeChapter[];
  plan: Distribution;
  byChapter: boolean;
  onMode: (byChapter: boolean) => void;
  onChange: (scope: number[]) => void;
}) {
  const [open, setOpen] = useState(() => chapters
    .filter((c) => plan.byChapter ? plan.scope.includes(c.id) : c.points.some((p) => plan.scope.includes(p.id))).map((c) => c.id));
  const scope = !!plan.byChapter === byChapter ? plan.scope : [];
  function toggle(ids: number[]) {
    const remove = ids.every((id) => scope.includes(id));
    onChange(remove ? scope.filter((id) => !ids.includes(id)) : [...new Set([...scope, ...ids])]);
  }
  return (
    <aside className="bp-scope qb">
      <h3><BookOpen size={16} /> 出题范围</h3>
      <div className="bp-modes" role="group" aria-label="选择方式">
        {["按知识点", "按章节"].map((label, i) => (
          <Button key={label} variant="ghost" size="sm" aria-pressed={byChapter === (i === 1)}
            onClick={() => onMode(i === 1)}>{label}</Button>
        ))}
      </div>
      <div className="bp-line bp-selection">
        <small>{byChapter ? `已选 ${scope.length} 章` : scope.length ? `已选 ${scope.length} 个知识点` : "未选知识点"}</small>
        {scope.length > 0 && <Button className="ml-auto" variant="ghost" size="xs" onClick={() => onChange([])}>取消全选</Button>}
      </div>
      <nav className="qb-tree" aria-label="章节与知识点">
        {chapters.map((chapter, index) => {
          const ids = byChapter ? [chapter.id] : chapter.points.map((p) => p.id);
          const chosen = ids.filter((id) => scope.includes(id));
          const all = ids.length > 0 && chosen.length === ids.length;
          const expanded = open.includes(chapter.id);
          function expand() {
            setOpen(expanded ? open.filter((id) => id !== chapter.id) : [...open, chapter.id]);
          }
          function select() {
            if (!byChapter && !expanded && !all) expand();
            toggle(ids);
          }
          return (
            <div className="qb-branch" key={chapter.id}>
              <div className="qb-node" data-active={all}>
                {!byChapter && <Button size="icon-sm" variant="ghost" aria-expanded={expanded} onClick={expand}
                  aria-label={(expanded ? "收起" : "展开") + chapter.title}>
                  {expanded ? <ChevronDown /> : <ChevronRight />}
                </Button>}
                <Checkbox aria-label={chapter.title + "整章"}
                  disabled={!ids.length} checked={all || (chosen.length ? "indeterminate" : false)} onCheckedChange={select} />
                <button type="button" aria-pressed={all} onClick={ids.length ? select : expand} title={chapter.title}>
                  <b>{String(chapter.order_index || index + 1).padStart(2, "0")}</b>
                  <strong className="truncate">{chapterName(chapter.title)}</strong>
                  {chosen.length > 0 && <span>{sum(chosen.map((id) => sum(plan.rows[id])))} 道</span>}
                </button>
              </div>
              {!byChapter && expanded && (
                <div className="qb-leaves">
                  {chapter.points.length === 0 && <small className="p-2">本章还没有知识点，可切换至「按章节」</small>}
                  <TopicTree points={chapter.points} selection={scope} toggle={toggle}>{(p) => {
                    const selected = scope.includes(p.id);
                    return (
                      <div key={p.id} className="bp-leaf" data-active={selected && !all}>
                        <Checkbox aria-label={p.title} checked={selected} onCheckedChange={() => toggle([p.id])} />
                        <button type="button" aria-pressed={selected} onClick={() => toggle([p.id])}>
                          <span>{p.title}</span>
                          {selected && <small>{sum(plan.rows[p.id])} 道</small>}
                        </button>
                        {(!selected || scope.length > 1) && (
                          <Button className="bp-only" aria-label={"只选" + p.title} variant="ghost" size="xs" onClick={() => onChange([p.id])}>
                            只选
                          </Button>
                        )}
                      </div>
                    );
                  }}</TopicTree>
                </div>
              )}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}

function Total({ name, value, max, onChange }: {
  name: string; value: number; max: number; onChange: (n: number) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="bp-column-count">
      <Button variant="ghost" size="icon-xs" disabled={!value} aria-label={"减少" + name} onClick={() => onChange(value - 1)}><Minus /></Button>
      <input type="number" min={0} max={max} inputMode="numeric" aria-label={name + "总数"}
        value={editing ?? value} onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const count = e.currentTarget.value;
          setEditing(count === "" ? "" : null);
          if (count !== "") onChange(Number(count));
        }}
        onBlur={() => {
          if (editing === "") onChange(0);
          setEditing(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
          if (e.key === "Escape") { e.stopPropagation(); setEditing(null); }
        }} />
      <Button variant="ghost" size="icon-xs" disabled={value >= max} aria-label={"增加" + name} onClick={() => onChange(value + 1)}><Plus /></Button>
    </div>
  );
}

function Setup({ chapters, ...props }: BankPlanProps & { chapters: KnowledgeChapter[] }) {
  const points = topicsOf(chapters);
  const [initial] = useState(() => initialBankPlan(chapters, props.chapterId, props.pointId, props.kind, props.initial));
  const [plan, setPlan] = useState(initial);
  const [chapterPicker, setChapterPicker] = useState(!!initial.byChapter);
  const [pending, setPending] = useState(() => totalsOf(initial));
  const [keep, setKeep] = useState<number[]>([]);
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const topics = plan.byChapter ? chapterRows(chapters) : points;
  const totals = totalsOf(plan);
  const total = sum(totals);
  const coding = sum(totals.slice(7));
  const chosen = types.map((_, i) => i).filter((i) => totals[i] || keep.includes(i));
  const available = types.map((_, i) => i).filter((i) => !chosen.includes(i));
  const selected = topics.filter((t) => plan.scope.includes(t.point));
  const target = plan.byChapter ? "章节" : "知识点";
  const cross = new Set(selected.map((t) => t.chapter)).size > 1;
  const empty = selected.filter((t) => !sum(plan.rows[t.point])).length;
  const invalid = !total || coding > maxCoding || total > maxBatch || totals.some((n) => n > maxColumn);
  function apply(next: Distribution) {
    setPlan(next);
    setKeep([]);
    setNotice("");
    setPage(1);
  }
  function mode(byChapter: boolean) {
    setChapterPicker(byChapter);
    if (byChapter && !plan.byChapter) apply(asChapterPlan(plan, points));
  }
  function choose(ids: number[]) {
    const scope = (chapterPicker ? chapterRows(chapters) : points).map((t) => t.point).filter((p) => ids.includes(p));
    if (!scope.length && !chapterPicker) {
      apply(asChapterPlan(plan, points));
      return;
    }
    if (!scope.length) setPending(totals);
    setPlan(!plan.scope.length ? spread(scope, pending, chapterPicker)
      : chapterPicker !== !!plan.byChapter ? spread(scope, totals, chapterPicker) : updateScope(plan, scope));
    setPage(1);
    setNotice("");
  }
  function adjust(k: number, n: number, point?: number, remove = false) {
    const next = resize(plan, k, n, point);
    const max = (point == null ? totals[k] : plan.rows[point][k]) + remaining(totals, k);
    setNotice(n < 0 || n > max || !Number.isInteger(n) ? `请填写 0 到 ${max} 之间的整数。` : "");
    setKeep((prev) => !remove && !totalsOf(next)[k] ? [...new Set([...prev, k])] : prev.filter((v) => v !== k));
    setPlan(next);
  }
  function submit() {
    const points = selected.filter((p) => sum(plan.rows[p.point]));
    const chapterIds = new Set(points.map((t) => t.chapter));
    const label = plan.byChapter ? (points.length === 1 ? points[0].label : `${points.length} 章`)
      : points.length === 1 ? points[0].label
      : chapterIds.size === 1 ? chapters.find((c) => chapterIds.has(c.id))?.title
      : `${chapterIds.size} 章 · ${points.length} 个知识点`;
    props.onNext({
      title: `${label} · 题库出题`.slice(0, 100), source: "all_new", slots: slotsOf(plan, topics), initial: plan,
    });
  }
  return (
    <>
      <div className="wf-plan">
        <div className="bp-layout">
          <Scope chapters={chapters} plan={plan} byChapter={chapterPicker} onMode={mode} onChange={choose} />
          <section className="bp-setup dp-plan">
            <header className="bp-heading bp-line">
              <h3>题型分布</h3>
              <span role="status" className="bp-total">共 <strong>{total}</strong> 道</span>
              {chosen.length > 0 && selected.length > 1 && <small>{plan.manual ? "已手动分配" : `按${target}分配`}</small>}
              {!!empty && total > 0 && <small>{empty} 个{target}未配题</small>}
              <div className="ml-auto bp-line">
                {plan.manual && selected.length > 1 && (
                  <Button variant="ghost" size="sm" onClick={() => apply(spread(plan.scope, totals, plan.byChapter))}>
                    <Equal />重新均分
                  </Button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger disabled={!selected.length} render={<Button size="sm" variant="outline" />}>
                    快速配题 <ChevronDown />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-48">
                    {presets.map((p) => (
                      <DropdownMenuItem key={p.name} onClick={() => apply(spread(plan.scope, p.amounts, plan.byChapter))}>
                        {p.name} <span className="ml-auto text-xs text-muted-foreground">{sum(p.amounts)} 道</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </header>
            {plan.byChapter && selected.length > 0 && (
              <div className="bp-line bp-source" role="status">
                未指定知识点，按所选章节的课件出题。
                {!chapterPicker && <Button variant="ghost" size="xs" onClick={() => mode(true)}>调整章节</Button>}
              </div>
            )}
            {chosen.length && selected.length ? (
              <div className="bp-matrix" style={{ maxWidth: 215 + chosen.length * 185 }}>
                <Table aria-label={`各${target}出题数量`} style={{ minWidth: 215 + chosen.length * 83 }}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{target}</TableHead>
                      {chosen.map((k) => (
                        <TableHead key={k}>
                          <span className="bp-type">
                            <span className="dp-pill"><i className="dp-dot" style={{ background: kindColor(types[k]) }} />{kindName(types[k])}</span>
                            <button type="button" className="bp-remove" aria-label={"移除" + kindName(types[k])}
                              onClick={() => adjust(k, 0, undefined, true)}><X size={13} /></button>
                          </span>
                        </TableHead>
                      ))}
                      <TableHead>合计</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selected.slice((page - 1) * size, page * size).map((topic) => {
                      const amounts = plan.rows[topic.point];
                      const chapter = chapters.find((c) => c.id === topic.chapter);
                      const point = !plan.byChapter && chapter?.points.find((p) => p.id === topic.point);
                      const materials = point && point.sources.length ? point.sources.map((s) => s.material_title)
                        : chapter?.materials.map((m) => m.title) ?? [];
                      const source = [...new Set(materials)].join("、") || "暂无关联课件";
                      return (
                        <TableRow key={topic.point}>
                          <TableHead scope="row">
                            {!plan.byChapter && <span className="bp-index">{topic.number}</span>}{topic.label}
                            {(plan.byChapter || cross) && <span className="bp-origin" title={source}>
                              {!plan.byChapter && chapter && `${chapterName(chapter.title)} · `}{source}
                            </span>}
                          </TableHead>
                          {chosen.map((k) => (
                            <TableCell key={k}>
                              <MatrixQuantity name={topic.label + " " + kindName(types[k])} value={amounts[k]}
                                min={0} max={amounts[k] + remaining(totals, k)} color={kindColor(types[k])}
                                locked={!!props.busy} onChange={(n) => adjust(k, n, topic.point)} />
                            </TableCell>
                          ))}
                          <TableCell><b>{sum(amounts)}</b></TableCell>
                        </TableRow>
                      );
                    })}
                    <TableRow className="bp-sums">
                      <TableHead scope="row">题型总数</TableHead>
                      {chosen.map((k) => (
                        <TableCell key={k}>
                          <Total name={kindName(types[k])} value={totals[k]} max={totals[k] + remaining(totals, k)}
                            onChange={(n) => adjust(k, n)} />
                        </TableCell>
                      ))}
                      <TableCell><strong>{total}</strong></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                <Pager page={page} size={size} total={selected.length} onPage={setPage} onSize={(n) => { setPage(1); setSize(n); }} />
              </div>
            ) : (
              <div className="bp-empty"><ListPlus />{selected.length ? "添加题型，或使用「快速配题」"
                : chapterPicker ? "请从左侧选择出题章节" : "选择知识点，或切换到「按章节」出题"}</div>
            )}
            <div className="bp-line bp-actions">
              <Button variant="ghost" size="xs" className="ml-auto" disabled={!chosen.length}
                onClick={() => apply(spread(plan.scope, [], plan.byChapter))}>清空题型</Button>
              <Button variant="ghost" size="xs" onClick={() => { apply(initial); setChapterPicker(!!initial.byChapter); }}>
                <RotateCcw />重置
              </Button>
            </div>
            {notice && <p role="status" className="bp-alert">{notice}</p>}
            {selected.length > 0 && available.length > 0 && (
              <div className="bp-add-types bp-line">
                <small>添加题型</small>
                {available.map((k) => (
                  <Button key={k} size="sm" variant="outline" disabled={remaining(totals, k) <= 0}
                    aria-label={"添加" + kindName(types[k])} onClick={() => adjust(k, 1)}><Plus />{kindName(types[k])}</Button>
                ))}
              </div>
            )}
            {coding >= maxCoding && <p className="bp-tip">一次最多生成 {maxCoding} 道编程题。</p>}
            {total >= maxBatch && <p className="bp-tip">一次最多生成 {maxBatch} 道题。</p>}
          </section>
        </div>
      </div>
      <DialogFooter className="wf-footer">
        <Button variant="ghost" disabled={props.busy} onClick={props.onClose}>取消</Button>
        <Button disabled={invalid || props.busy} onClick={submit}>下一步<ArrowRight /></Button>
      </DialogFooter>
    </>
  );
}

export function BankPlan(props: BankPlanProps) {
  const tree = useResource<KnowledgeOverview>(`/teacher/courses/${props.courseId}/course-studio/knowledge`);
  if (tree.data?.chapters.length) return <Setup {...props} chapters={tree.data.chapters} />;
  return (
    <>
      <div className="wf-plan items-center justify-center gap-4">
        {tree.error ? <><ErrorNotice message={tree.error} /><Button onClick={tree.reload}>重试</Button></>
          : <Empty title={tree.loading ? "正在加载出题范围…" : "请先在「备课与章节」中添加章节"} />}
      </div>
      <DialogFooter className="wf-footer"><Button variant="ghost" onClick={props.onClose}>关闭</Button></DialogFooter>
    </>
  );
}
