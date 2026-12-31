import { useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Library,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  ListX,
  Undo2,
  X,
} from "lucide-react";
import { Pager } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { QuestionCandidate } from "@/lib/types";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import type {
  ActivityAssemblyCategory,
  ActivityInventoryPoint,
  ActivityDifficultyFilter,
} from "@/lib/course-studio-api";
import type { AuthoringFlow } from "./authoring-flow";
import { DrawSettings, PreviewActions } from "./activity-preview-tools";
import {
  addQuestion,
  changeSource,
  codingSlots,
  fits,
  redraw,
  resizeCell,
  type FixedPosition,
} from "./fixed-composition";
import { MatrixQuantity } from "./matrix-quantity";
import { SectionHead, SectionRows, useTopicSections } from "@/features/authoring/topic-sections";
import { TypeRatio } from "./type-ratio";
import { QuestionSource } from "./question-source";
import { questionKindMeta } from "./studio-v2-shared";
import { slotForQuestion } from "./wizard-v2-shared-ui";

interface FixedProps {
  plan: FixedPosition[];
  onChange: (positions: FixedPosition[]) => void;
  freshOnly: boolean;
  onSourceChange: (freshOnly: boolean, positions: FixedPosition[]) => void;
  sourceLocked?: boolean;
  category: ActivityAssemblyCategory;
  points: readonly ActivityInventoryPoint[];
  slots: string[];
  bank: readonly QuestionCandidate[];
  lookup: ReadonlyMap<string, QuestionCandidate>;
  locked: boolean;
  estimatedMinutes: number;
  difficulty: ActivityDifficultyFilter;
  onDifficultyChange: (value: ActivityDifficultyFilter) => void;
  assessmentOnly: boolean;
  onAssessmentOnlyChange: (checked: boolean) => void;
  DrawQuestion: AuthoringFlow["DrawQuestion"];
}
const codeColors: Record<string, string> = { fill_code: "#478899", debug: "#9063a4", design: "#4662b5" };
const color = (slot: string) => codeColors[slot] ?? questionKindMeta(slot).colorVar;
const label = (slot: string) => questionKindMeta(slot).shortLabel;
const titleOf = (q: QuestionCandidate) => q.title.replace(/ · Q\d+$/, "") || q.prompt_preview || "";
const capacity = (category: ActivityAssemblyCategory) => (category === "assessment" ? 100 : 500);
function TypeName({ slot }: { slot: string }) {
  return (
    <span className="dp-pill">
      <i className="dp-dot" style={{ background: color(slot) }} />
      {label(slot)}
    </span>
  );
}

type Point = { id: number | null; title: string; section?: string };
function Distribution({
  props,
  topics,
  pool,
}: {
  props: FixedProps;
  topics: Point[];
  pool: readonly QuestionCandidate[];
}) {
  const { plan, slots, locked, onChange } = props;
  const sections = useTopicSections(topics, p => p.section);
  const missingCode = plan.filter((p) => !p.questionId && codingSlots.has(p.slot)).length;
  const count = (slot: string) => plan.filter((p) => p.slot === slot).length;
  const chosen = new Set(plan.map((p) => p.questionId));
  return (
    <div className="dp-matrix fp-matrix" data-code={slots.length === 3}>
      <Table aria-label="按知识点和题型配题">
        <TableHeader>
          <TableRow>
            <SectionHead sections={sections}>知识点</SectionHead>
            {slots.map((slot) => (
              <TableHead key={slot}>
                <TypeName slot={slot} />
              </TableHead>
            ))}
            <TableHead>合计</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <SectionRows sections={sections} summary={group => {
            const ids = new Set(group.map(p => p.id));
            const assigned = plan.filter(p => ids.has(p.pointId));
            return <>
              {slots.map(s => <TableCell key={s}>{assigned.filter(p => p.slot === s).length || "–"}</TableCell>)}
              <TableCell>{assigned.length}</TableCell>
            </>;
          }}>{(point) => {
            const target = plan.filter((p) => p.pointId === point.id);
            return (
              <TableRow key={point.id ?? "any"}>
                <TableHead scope="row">{point.title}</TableHead>
                {slots.map((slot) => {
                  const cell = { slot, pointId: point.id };
                  const items = target.filter((p) => p.slot === slot);
                  const available = pool.filter((q) => !chosen.has(q.id) && fits(cell, q)).length;
                  const value = items.length;
                  const ready = items.filter((p) => p.questionId).length;
                  const max = Math.min(
                    99,
                    value + capacity(props.category) - plan.length,
                    codingSlots.has(slot) ? value + available + Math.max(0, 12 - missingCode) : 99,
                  );
                  return (
                    <TableCell
                      key={slot}
                      title={
                        props.freshOnly
                          ? value
                            ? "共 " + value + " 道，待生成 " + (value - ready) + " 道"
                            : "添加新题"
                          : value
                            ? "题库选用 " + ready + " 道，AI 补 " + (value - ready) + " 道"
                            : "题库可用 " + available + " 道"
                      }
                    >
                      <MatrixQuantity
                        name={point.title + " " + questionKindMeta(slot).label}
                        value={value}
                        min={0}
                        max={max}
                        locked={locked}
                        color={color(slot)}
                        onChange={(n) => onChange(resizeCell(plan, cell, n, pool))}
                      />
                    </TableCell>
                  );
                })}
                <TableCell>
                  <b>{target.length || "—"}</b>
                </TableCell>
              </TableRow>
            );
          }}</SectionRows>
          <TableRow className="dp-total">
            <TableHead scope="row">合计</TableHead>
            {slots.map((slot) => (
              <TableCell key={slot}>{count(slot) || "—"}</TableCell>
            ))}
            <TableCell>{plan.length}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      {missingCode >= 12 && (
        <p className="dp-sub">
          {props.freshOnly
            ? "一次最多生成 12 道编程题。" + (missingCode > 12 ? "请减少题量或切回题库优先。" : "")
            : "这一批已安排 AI 生成 12 道编程题，还可以从题库选题。"}
        </p>
      )}
    </div>
  );
}

function PagedQuestions({
  rows,
  props,
  answers,
  controls,
}: {
  rows: { q: QuestionCandidate; index: number }[];
  props: FixedProps;
  answers: boolean;
  controls: (q: QuestionCandidate, index: number) => React.ReactNode;
}) {
  const [selected, open] = useState("");
  const [page, go] = useState(1);
  const [size, resize] = useState(DEFAULT_PAGE_SIZE);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  const { DrawQuestion, points } = props;
  return (
    <>
      {rows.slice((current - 1) * size, current * size).map(({ q, index }) => {
        const expanded = selected === q.id;
        const point = points.find((p) => q.knowledge_point_ids.includes(p.id));
        const text = titleOf(q);
        return (
          <article key={q.id} className="fp-row">
            <div className="fp-line">
              <button
                className="fp-title"
                type="button"
                aria-expanded={expanded}
                onClick={() => open(expanded ? "" : q.id)}
              >
                {expanded ? <ChevronDown /> : <ChevronRight />}
                <TypeName slot={slotForQuestion(q, true)} />
                <span className="fp-stem" title={text}>
                  {text}
                </span>
                <small>{point?.title}</small>
              </button>
              <div className="fp-actions">{controls(q, index)}</div>
            </div>
            {expanded && (
              <section className="fp-preview">
                <DrawQuestion id={q.id} showAnswers={answers} />
              </section>
            )}
          </article>
        );
      })}
      <Pager
        page={current}
        size={size}
        total={rows.length}
        onPage={go}
        onSize={(n) => {
          resize(n);
          go(1);
        }}
      />
    </>
  );
}

function Picker({
  props,
  replace,
  pool,
  back,
  answers,
  toggle,
  settings,
}: {
  props: FixedProps;
  replace: number | null;
  pool: readonly QuestionCandidate[];
  back: () => void;
  answers: boolean;
  toggle: (value: boolean) => void;
  settings: React.ReactNode;
}) {
  const { points, plan, slots, onChange, locked } = props;
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState("all");
  const [kind, setKind] = useState("all");
  const target = replace === null ? null : plan[replace];
  const used = new Set(plan.map((p) => p.questionId));
  const rows = pool
    .filter((q) => {
      if (target && (!fits(target, q) || used.has(q.id))) return false;
      if (topic !== "all" && !q.knowledge_point_ids.includes(Number(topic))) return false;
      if (kind !== "all" && slotForQuestion(q, true) !== kind) return false;
      return (
        !query.trim() ||
        [q.title, q.prompt_preview, q.id].join(" ").toLowerCase().includes(query.trim().toLowerCase())
      );
    })
    .map((q, index) => ({ q, index }));
  function pick(q: QuestionCandidate) {
    if (used.has(q.id)) {
      onChange(plan.filter((p) => p.questionId !== q.id));
    } else {
      onChange(addQuestion(plan, q, replace ?? undefined));
      if (target) back();
    }
  }
  return (
    <>
      <header className="fp-tools">
        <Button variant="ghost" size="sm" onClick={back}>
          <ArrowLeft />
          返回配题
        </Button>
        <h3>{target ? (target.questionId ? "换一道" : "选择题目") : "从题库选题"}</h3>
        <div className="fp-actions ml-auto">
          {settings}
          <PreviewActions showAnswers={answers} onShowAnswers={toggle} hasQuestions={!!rows.length} />
        </div>
      </header>
      <div className="fp-scroll">
        <div className="fp-filters">
          <div className="relative min-w-36 flex-1">
            <Search size={15} className="absolute left-2.5 top-2 text-muted-foreground" />
            <Input
              aria-label="搜索题目"
              placeholder="搜索题干、代码或题号"
              className="h-8 pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {target ? (
            <span className="dp-flex">
              <TypeName slot={target.slot} />
              {points.find((pt) => pt.id === target.pointId)?.title}
            </span>
          ) : (
            <>
              <SelectField
                className="max-w-48 h-8"
                aria-label="筛选知识点"
                value={topic}
                onValueChange={setTopic}
              >
                <option value="all">全部知识点</option>
                {points.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.title}
                  </option>
                ))}
              </SelectField>
              <SelectField className="h-8" aria-label="筛选题型" value={kind} onValueChange={setKind}>
                <option value="all">全部题型</option>
                {slots.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </SelectField>
            </>
          )}
          <span className="dp-sub">{rows.length} 道可选</span>
        </div>
        {!rows.length && <div className="fp-empty">没有符合条件的题目，可调整抽题设置或返回配题。</div>}
        <PagedQuestions
          key={[query, topic, kind, props.difficulty, props.assessmentOnly].join(":")}
          rows={rows}
          props={props}
          answers={answers}
          controls={(q) => {
            const included = used.has(q.id);
            const disabled =
              locked ||
              (!target &&
                !included &&
                plan.length >= capacity(props.category) &&
                !plan.some((p) => !p.questionId && fits(p, q)));
            return (
              <Button
                size="sm"
                variant={included ? "secondary" : "ghost"}
                aria-pressed={included}
                disabled={disabled}
                onClick={() => pick(q)}
              >
                {included ? (
                  <>
                    <Check />
                    已选
                  </>
                ) : (
                  <>
                    <Plus />
                    {target?.questionId ? "替换" : "选用"}
                  </>
                )}
              </Button>
            );
          }}
        />
      </div>
    </>
  );
}

export function FixedPlan(props: FixedProps) {
  const {
    plan,
    category,
    estimatedMinutes,
    points,
    bank,
    difficulty,
    assessmentOnly,
    locked,
    lookup,
    onChange,
    freshOnly = false,
  } = props;
  const [cleared, setCleared] = useState<FixedPosition[]>([]);
  const [picker, open] = useState<number | null | undefined>(undefined);
  const [tab, show] = useState<"selected" | "pending">("selected");
  const [answers, toggle] = useState(false);
  const selected = plan.flatMap((p, index) => {
    const q = p.questionId && lookup.get(p.questionId);
    return q ? [{ q, index }] : [];
  });
  const pending = plan.flatMap((p, i) => (!p.questionId ? [{ ...p, index: i }] : []));
  const gaps = tab === "pending" ? !!pending.length : !selected.length;
  const candidates = bank.filter((q) => difficulty === "all" || q.difficulty === difficulty);
  const pool = freshOnly ? [] : candidates;
  const parked = plan.filter((p) => p.bankQuestionId && !p.questionId).length;
  const topics: Point[] = points.map(({ id, title, section }) => ({ id, title, section }));
  if (!topics.length || plan.some((p) => p.pointId === null))
    topics.push({ id: null, title: "不限知识点" });
  const settings = (
    <DrawSettings
      assessmentOnly={category === "assessment" ? assessmentOnly : undefined}
      onAssessmentOnlyChange={props.onAssessmentOnlyChange}
      difficulty={difficulty}
      onDifficultyChange={props.onDifficultyChange}
      locked={locked}
    />
  );
  function replace(next: FixedPosition[]) {
    onChange(next);
    show("selected");
  }
  function switchSource(next: boolean) {
    if (locked || props.sourceLocked) return;
    props.onSourceChange(next, changeSource(plan, next, bank, candidates));
    if (cleared.length) setCleared(changeSource(cleared, next, bank, candidates));
    show("selected");
  }
  const redrawn = redraw(plan, pool);
  const changed = redrawn.some((p, i) => p.questionId !== plan[i].questionId);
  function move(i: number, dir: number) {
    const order = selected.findIndex((s) => s.index === i);
    const j = selected[order + dir].index;
    const next = plan.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  }
  const hasCandidates =
    !selected.length && pending.length > 0 && pool.some((q) => pending.some((p) => fits(p, q)));
  const codeLimit = pending.filter((p) => codingSlots.has(p.slot)).length >= 12;
  return (
    <section className="dp-plan fp-plan">
      {!freshOnly && picker !== undefined ? (
        <Picker
          props={{ ...props, onChange: replace }}
          replace={picker}
          pool={pool}
          answers={answers}
          toggle={toggle}
          settings={settings}
          back={() => open(undefined)}
        />
      ) : (
        <>
          <header className="fp-tools">
            <h3>题型分布</h3>
            <QuestionSource
              freshOnly={freshOnly}
              onChange={switchSource}
              disabled={locked || props.sourceLocked}
            />
            <div className="fp-actions ml-auto">
              {!!(plan.length || cleared.length) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={locked}
                  onClick={() => {
                    if (plan.length) {
                      setCleared(plan);
                      replace([]);
                    } else {
                      replace(cleared);
                      setCleared([]);
                    }
                  }}
                >
                  {plan.length ? (
                    <>
                      <ListX />
                      清空题单
                    </>
                  ) : (
                    <>
                      <Undo2 />
                      撤销清空
                    </>
                  )}
                </Button>
              )}
              {!freshOnly && (
                <>
                  {settings}
                  <Button variant="outline" size="sm" disabled={locked} onClick={() => open(null)}>
                    <Library />
                    从题库选题
                  </Button>
                </>
              )}
            </div>
          </header>
          <div className="fp-scroll">
            <header className="dp-sum" role="status">
              <h3>
                共 <strong>{plan.length}</strong> 道
                {plan.length > 0 && (
                  <span className="dp-flex dp-sub ml-1 font-normal">
                    <Clock3 size={13} />约 {estimatedMinutes} 分钟
                  </span>
                )}
              </h3>
              {plan.length ? (
                <div className="dp-counts">
                  {(!freshOnly || selected.length > 0) && (
                    <span className="dp-flex">
                      {freshOnly ? "已通过" : "题库选用"} <b>{selected.length}</b> 道
                    </span>
                  )}
                  {freshOnly && parked > 0 && !props.sourceLocked && (
                    <span className="dp-sub">切回题库优先可恢复原选题</span>
                  )}
                  {pending.length > 0 && (
                    <span className="dp-flex dp-accent">
                      <Sparkles />
                      {freshOnly ? "AI 出" : "AI 补"} <b>{pending.length}</b> 道
                    </span>
                  )}
                </div>
              ) : (
                <span className="dp-sub">点击 ＋ 添加题目，或使用左侧智能分配</span>
              )}
            </header>
            <TypeRatio entries={props.slots.map(slot => ({
              label: label(slot), color: color(slot), count: plan.filter(p => p.slot === slot).length,
            }))} />
            {props.sourceLocked && (
              <p className="mb-3 text-xs text-muted-foreground">请先处理已生成的题目，再调整配题。</p>
            )}
            <Distribution props={props} topics={topics} pool={pool} />
            {(selected.length > 0 || hasCandidates) && (
              <>
                <div className="fp-preview-bar">
                  <div className="fp-switch">
                    {selected.length > 0 && pending.length > 0 ? (
                      <button type="button" aria-pressed={!gaps} onClick={() => show("selected")}>
                        已选题目
                      </button>
                    ) : (
                      <h3>{selected.length ? "已选题目" : "待生成"}</h3>
                    )}
                    {pending.length > 0 && selected.length > 0 && (
                      <button type="button" aria-pressed={gaps} onClick={() => show("pending")}>
                        待生成
                      </button>
                    )}
                  </div>
                  <div className="fp-actions ml-auto">
                    {changed && (
                      <Button size="sm" variant="ghost" disabled={locked} onClick={() => replace(redrawn)}>
                        <RefreshCw />
                        重新抽题
                      </Button>
                    )}
                    {!gaps && (
                      <PreviewActions
                        showAnswers={answers}
                        onShowAnswers={toggle}
                        hasQuestions={!!selected.length}
                      />
                    )}
                  </div>
                </div>
                {gaps ? (
                  <div>
                    {topics.map((pt) => {
                      const list = pending.filter((p) => p.pointId === pt.id);
                      if (!list.length) return null;
                      return (
                        <div key={pt.id ?? "any"} className="fp-pending">
                          <b>{pt.title}</b>
                          <div className="flex flex-wrap gap-x-4 gap-y-2">
                            {props.slots.map((slot) => {
                              const matches = list.filter((p) => p.slot === slot);
                              const vacant = matches[0];
                              if (!vacant) return null;
                              const available = pool.some(
                                (q) => fits(vacant, q) && !plan.some((p) => p.questionId === q.id),
                              );
                              return (
                                <span key={slot} className="fp-missing">
                                  <TypeName slot={slot} />
                                  <b>× {matches.length}</b>
                                  {available && (
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      disabled={locked}
                                      onClick={() => open(vacant.index)}
                                    >
                                      选题
                                    </Button>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <PagedQuestions
                    rows={selected}
                    props={props}
                    answers={answers}
                    controls={(q, index) => {
                      const canSwap = pool.some(
                        (candidate) =>
                          fits(plan[index], candidate) && !plan.some((p) => p.questionId === candidate.id),
                      );
                      return (
                        <>
                          {canSwap && (
                            <Button size="sm" variant="ghost" disabled={locked} onClick={() => open(index)}>
                              <ArrowLeftRight />
                              换题
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            title="保留题量，改由 AI 生成"
                            disabled={locked || (codingSlots.has(plan[index].slot) && codeLimit)}
                            onClick={() => {
                              onChange(
                                plan.map((p, i) => (index === i ? { ...p, questionId: undefined } : p)),
                              );
                            }}
                          >
                            <Sparkles />
                            改用 AI
                          </Button>
                          {selected.length > 1 && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label="上移"
                                disabled={locked || index === selected[0].index}
                                onClick={() => move(index, -1)}
                              >
                                <ArrowUp />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label="下移"
                                disabled={locked || index === selected[selected.length - 1].index}
                                onClick={() => move(index, 1)}
                              >
                                <ArrowDown />
                              </Button>
                            </>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={"从题单移除 " + q.title}
                            title="从题单移除"
                            disabled={locked}
                            onClick={() => onChange(plan.filter((_, i) => i !== index))}
                          >
                            <X />
                          </Button>
                        </>
                      );
                    }}
                  />
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
