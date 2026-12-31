import { useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Empty } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { QuestionCandidate } from "@/lib/types";
import { objectivePracticeKinds } from "../../../../shared/questions";
import { minimumCount } from "@/features/activities/practice-quotas";
import { PRACTICE_PRESETS, practiceCounts, practiceTotal, STUDIO_OBJ_META } from "./studio-v2-shared";
import { SLOT_TO_OBJECTIVE_API, type GoalRowView } from "./wizard-v2-shared-ui";
import type { ObjectiveRightCanvasProps } from "./wizard-v2-objective-pane";
import type { AuthoringFlow } from "./authoring-flow";
import { MatrixQuantity } from "./matrix-quantity";
import { SectionHead, SectionRows, useTopicSections } from "@/features/authoring/topic-sections";
import { TypeRatio } from "./type-ratio";
import { PreviewActions } from "./activity-preview-tools";

export type DrawView = "matrix" | "settings" | "round";
interface DrawPlanProps
  extends Pick<
    ObjectiveRightCanvasProps,
    | "fillPlan"
    | "onToggleKp"
    | "onSelectAllKps"
    | "onAdjustKpFillCount"
    | "onUpdateGoalField"
    | "onGoalRequirements"
    | "activeGoalsPreviewError"
    | "onRetryGoalsPreview"
  > {
  rows: readonly GoalRowView[];
  sample: { kpId: number; question: QuestionCandidate | null }[];
  view: DrawView;
  DrawQuestion: AuthoringFlow["DrawQuestion"];
  locked: boolean;
  showAnswers: boolean;
  roundKey: number;
  onShowAnswers: (showAnswers: boolean) => void;
  onRedraw: () => void;
  onView: (view: DrawView) => void;
}

// A sampled round is only a subset of the pool. Shared questions count once.
function inPool(row: GoalRowView) {
  return Math.max(0, row.need - row.gap - row.pending.length - row.generating);
}

const kinds = objectivePracticeKinds;
const meta = (kind: (typeof kinds)[number]) => STUDIO_OBJ_META[SLOT_TO_OBJECTIVE_API[kind]];

function allocate(props: DrawPlanProps) {
  return props.rows.map((row) => {
    const { id, title } = row.pt;
    const quota = props.fillPlan.quotaByKpId.get(id);
    const count = quota ? practiceTotal(quota) : 0;
    const chosen = props.sample.flatMap((s) => (s.kpId === id && s.question ? [s.question] : []));
    const reused = inPool(row);
    const pool = row.goal.pool_by_kind;
    // Count only known members. A surplus of suitable questions is sampled later.
    // Never use the mix of one preview round as the mix of the whole pool.
    const known = { ...row.goal.by_kind };
    if (!pool && row.enabled) {
      for (const k of kinds) {
        const stock = reused === row.pt.ready_total ? (row.pt.ready_by_slot[k] ?? 0) : 0;
        const generated = quota && count <= row.gap ? quota[SLOT_TO_OBJECTIVE_API[k]] : 0;
        const n = stock + (generated ?? 0);
        if (n > (known[k] || 0)) known[k] = n;
      }
    }
    const tracked = minimumCount(known);
    const projected = !pool && row.enabled && row.need === tracked && kinds.every(k => (known[k] || 0) <= 20);
    const byType = pool ?? (projected ? known : row.goal.by_kind);
    const distribution = !pool && tracked <= row.need ? known : byType;
    return { id, title, row, chosen, byType, count, quota, reused, distribution, exact: !!pool || projected };
  });
}
type Topic = ReturnType<typeof allocate>[number];
type Plan = DrawPlanProps & { items: Topic[]; all: Topic[] };

function Nudge({
  name,
  value,
  min,
  max,
  locked,
  change,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  locked: boolean;
  change: (delta: number) => void;
}) {
  return (
    <span className="dp-nudge">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={locked || value <= min}
        aria-label={`减少 ${name}`}
        onClick={() => change(-1)}
      >
        <Minus />
      </Button>
      <input
        key={value}
        inputMode="numeric"
        aria-label={name}
        disabled={locked}
        defaultValue={value}
        maxLength={2}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => {
          const input = event.currentTarget;
          if (!locked && /^\d+$/.test(input.value)) {
            const next = Math.min(max, Math.max(min, Number(input.value)));
            if (next !== value) change(next - value);
          }
          input.value = String(value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape") event.currentTarget.value = String(value);
            event.currentTarget.blur();
          }
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={locked || value >= max}
        aria-label={`增加 ${name}`}
        onClick={() => change(1)}
      >
        <Plus />
      </Button>
    </span>
  );
}

function RoundCount({ item: { row, id, title }, plan }: { item: Topic; plan: Plan }) {
  return (
    <div className="dp-flex">
      <Nudge
        name={title + " 每轮题数"}
        value={row.base}
        locked={plan.locked}
        min={Math.max(1, minimumCount(row.goal.by_kind), row.goal.pool_by_kind ? row.need - 40 : 0)}
        max={row.goal.pool_by_kind ? Math.min(20, row.need) : 20}
        change={(delta) => plan.onUpdateGoalField(id, "total", row.base + delta)}
      />
    </div>
  );
}
function FillCount({ item, plan }: { item: Topic; plan: Plan }) {
  return (
    <div className="dp-flex">
      <Nudge
        name={item.title + " 补题数"}
        value={item.count}
        locked={plan.locked}
        min={0}
        max={20}
        change={(delta) => plan.onAdjustKpFillCount(item.id, delta)}
      />
    </div>
  );
}

function Overview({ plan }: { plan: Plan }) {
  const draw = plan.items.reduce((sum, i) => sum + i.row.base, 0);
  const total = plan.items.reduce((sum, i) => sum + i.row.need, 0);
  const reused = plan.items.reduce((sum, i) => sum + i.reused, 0);
  const extra = plan.items.reduce((sum, i) => sum + Math.max(0, i.count - i.row.gap), 0);
  const waiting = plan.items.reduce((sum, i) => sum + i.row.pending.length + i.row.generating, 0);
  const mix = kinds.map(k => ({
    label: meta(k).shortLabel, color: meta(k).colorVar,
    count: plan.items.reduce((sum, i) => sum + (i.distribution[k] ?? 0), 0),
  }));
  const random = total - mix.reduce((n, t) => n + t.count, 0);
  return (
    <>
    <header className="dp-sum" role="status">
      <h3>
        每轮抽 <strong>{draw}</strong> 道<span className="dp-sub ml-1 font-normal">共备 {total} 道</span>
      </h3>
      <div className="dp-counts">
        <span className="dp-flex">
          {reused === total ? <Check className="dp-accent size-4" /> : null}题库选用 <b>{reused}</b> 道
        </span>
        {waiting > 0 && <span>处理中 {waiting} 道</span>}
        {plan.fillPlan.total > 0 && (
          <span className="dp-flex dp-accent">
            <Sparkles />
            AI 出 <b>{plan.fillPlan.total}</b> 道{extra ? `（含 ${extra} 道备选）` : ""}
          </span>
        )}
      </div>
    </header>
    <TypeRatio name="题池构成" entries={[...mix, { label: "不限题型", color: "var(--muted-foreground)", count: random }]} />
    </>
  );
}

function TypeLabel({ kind }: { kind: (typeof kinds)[number] }) {
  return (
    <span className="dp-pill">
      <i className="dp-dot" style={{ background: meta(kind).colorVar }} />
      {meta(kind).shortLabel}
    </span>
  );
}

// Plans with no prescribed pool stay random until the teacher explicitly picks a mix.
function StartPool({ item, plan }: { item: Topic; plan: Plan }) {
  const { row, id, title } = item;
  function distribute() {
    const pool_by_kind = { ...row.goal.by_kind };
    const shared = practiceCounts(row.need - minimumCount(pool_by_kind), PRACTICE_PRESETS.balanced.ratios);
    let remaining = row.need;
    for (const k of kinds) {
      const n = Math.min(20, (pool_by_kind[k] ?? 0) + shared[SLOT_TO_OBJECTIVE_API[k]]);
      if (n) pool_by_kind[k] = n;
      remaining -= n;
    }
    // A minimum can fill a single type to its limit. Keep the original total.
    for (const k of kinds) {
      if (!remaining) break;
      const n = pool_by_kind[k] ?? 0;
      const extra = Math.min(20 - n, remaining);
      pool_by_kind[k] = n + extra;
      remaining -= extra;
    }
    plan.onGoalRequirements(row.goal, { ...row.goal, pool_by_kind });
  }
  return (
    <div className="dp-auto-pool dp-flex">
      <span className="dp-sub">不限题型</span>
      <Button type="button" size="xs" variant="outline" disabled={plan.locked} onClick={distribute}>
        按题型分配
      </Button>
      <span className="dp-sub ml-auto">备用题</span>
      <Nudge
        name={title + " 备用题数"}
        value={row.buffer}
        min={0}
        max={40}
        locked={plan.locked}
        change={(delta) => plan.onUpdateGoalField(id, "reserve", row.buffer + delta)}
      />
    </div>
  );
}

function TypeSettings({ item, plan }: { item: Topic; plan: Plan }) {
  const { title, row, quota, count } = item;
  const { goal } = row;
  const required = minimumCount(goal.by_kind);
  const remaining = row.base - required;
  const locked = plan.locked || !row.enabled;
  function setMinimum(kind: (typeof kinds)[number], value: number) {
    const by_kind = { ...goal.by_kind };
    if (value) by_kind[kind] = value;
    else delete by_kind[kind];
    const pool = item.exact ? item.byType : undefined;
    const pool_by_kind = pool && (pool[kind] ?? 0) < value ? { ...pool, [kind]: value } : pool;
    plan.onGoalRequirements(goal, { ...goal, by_kind, pool_by_kind });
  }
  return (
    <div className="dp-type-settings" role="group" aria-label={title + " 题型分布"}>
      <div className="dp-types">
        <span />
        {kinds.map((kind) => (
          <TypeLabel key={kind} kind={kind} />
        ))}
        <span className="dp-type-label">备题数量</span>
        {item.exact ? (
          kinds.map((kind) => <TypeQuantity key={kind} item={item} kind={kind} plan={plan} />)
        ) : (
          <StartPool item={item} plan={plan} />
        )}
        <span className="dp-type-label">每轮必抽</span>
        {kinds.map((kind) => {
          const value = goal.by_kind[kind] ?? 0;
          const pool = item.exact ? item.byType : undefined;
          const available = pool ? (pool[kind] ?? 0) + Math.max(0, 40 - row.buffer) : 20;
          return (
            <Nudge
              key={kind}
              name={title + " " + meta(kind).label + "每轮必抽"}
              value={value}
              locked={locked}
              min={0}
              max={Math.min(20, value + remaining, available)}
              change={(delta) => setMinimum(kind, value + delta)}
            />
          );
        })}
        {quota && count > 0 && (
          <>
            <span className="dp-type-label">AI 补题</span>
            {kinds.map((k) => {
              const amount = quota[SLOT_TO_OBJECTIVE_API[k]] ?? 0;
              return (
                <span key={k} className={amount ? "dp-ai-count" : "dp-sub"}>
                  {amount || "—"}
                </span>
              );
            })}
          </>
        )}
      </div>
      <div className="dp-flex dp-random">
        <span className="dp-sub">
          {required === 0
            ? `每轮随机抽 ${row.base} 道`
            : remaining > 0
              ? `每轮必抽 ${required} 道，其余 ${remaining} 道随机抽取`
              : "已指定全部题型"}
        </span>
        {required > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={locked}
            onClick={() => plan.onGoalRequirements(goal, { ...goal, by_kind: {} })}
          >
            恢复随机
          </Button>
        )}
      </div>
    </div>
  );
}

function Settings({ plan }: { plan: Plan }) {
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<number | null>(() => plan.items[0]?.id ?? null);
  const visible = plan.all.filter(({ title, row }) =>
    (title + " " + row.pt.section).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="dp-settings">
      <div className="dp-pair dp-select">
        <div className="dp-flex">
          {plan.all.length > 5 && (
            <Input
              type="search"
              aria-label="筛选知识点"
              placeholder="搜索知识点"
              value={query}
              className="h-8 w-44 text-sm"
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
          <span className="dp-sub">
            已选 {plan.items.length} / {plan.all.length} 个知识点
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={plan.locked || plan.items.length === plan.all.length}
          onClick={plan.onSelectAllKps}
        >
          全选
        </Button>
      </div>
      {visible.length ? (
        <Table aria-label="知识点抽题设置">
          <TableHeader>
            <TableRow>
              <TableHead>知识点</TableHead>
              <TableHead>共备</TableHead>
              <TableHead>每轮抽</TableHead>
              <TableHead>题库选用</TableHead>
              <TableHead>AI 补题</TableHead>
              <TableHead>题型设置</TableHead>
            </TableRow>
          </TableHeader>
          {visible.map((item) => {
            const { id, title, row } = item;
            const open = row.enabled && focus === id;
            const required = minimumCount(row.goal.by_kind);
            return (
              <Collapsible
                key={id}
                render={<TableBody />}
                open={open}
                onOpenChange={(next) => setFocus(next ? id : null)}
              >
                <TableRow>
                  <TableCell>
                    <label className="dp-flex">
                      <Checkbox
                        aria-label={title}
                        checked={row.enabled}
                        disabled={plan.locked}
                        onCheckedChange={(checked) => {
                          plan.onToggleKp(id, checked);
                          if (checked) setFocus(id);
                        }}
                      />
                      {title}
                    </label>
                  </TableCell>
                  {row.enabled ? (
                    <>
                      <TableCell>
                        <b>{row.need}</b>
                      </TableCell>
                      <TableCell>
                        <RoundCount item={item} plan={plan} />
                      </TableCell>
                      <TableCell>{item.reused}</TableCell>
                      <TableCell>
                        <FillCount item={item} plan={plan} />
                      </TableCell>
                      <TableCell>
                        <CollapsibleTrigger
                          render={<Button type="button" size="sm" variant="ghost" />}
                          aria-label={title + " 题型设置"}
                        >
                          {open ? "收起" : required ? `必抽 ${required} 道` : "展开"}
                          <ChevronDown className="transition-transform duration-200 motion-reduce:transition-none" />
                        </CollapsibleTrigger>
                      </TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={5} className="text-muted-foreground">
                      不参与本次练习
                    </TableCell>
                  )}
                </TableRow>
                <TableRow>
                  <TableCell colSpan={6}>
                    <CollapsibleContent>
                      <TypeSettings item={item} plan={plan} />
                    </CollapsibleContent>
                  </TableCell>
                </TableRow>
              </Collapsible>
            );
          })}
        </Table>
      ) : (
        <div className="dp-blank">
          <Empty title={plan.all.length ? "没有匹配的知识点" : "本章还没有知识点"} />
          {query && (
            <Button type="button" variant="outline" size="sm" onClick={() => setQuery("")}>
              清空搜索
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// With a custom pool each cell controls the entire pool. Older plans can instead
// leave the exact mix random and specify only a minimum for each round.
function TypeQuantity({ item, kind, plan }: { item: Topic; kind: (typeof kinds)[number]; plan: Plan }) {
  const { row, byType, title } = item;
  const name = title + " " + meta(kind).label;
  const value = byType[kind] ?? 0;
  // Editing a complete forecast pins this point's mix, without changing other points.
  const pool = item.exact;
  const min = pool ? Math.max(row.goal.by_kind[kind] ?? 0, value - row.buffer) : 0;
  const max = Math.min(20, value + (pool ? 40 - row.buffer : row.base - minimumCount(byType)));
  const setCount = (next: number) => {
    const counts = { ...byType };
    if (next) counts[kind] = next;
    else delete counts[kind];
    plan.onGoalRequirements(row.goal, { ...row.goal, [pool ? "pool_by_kind" : "by_kind"]: counts });
  };
  return (
    <MatrixQuantity
      name={name}
      value={value}
      min={min}
      max={max}
      locked={plan.locked}
      color={meta(kind).colorVar}
      onChange={setCount}
    />
  );
}

function MixMatrix({ plan }: { plan: Plan }) {
  const autoRows = plan.items.filter((i) => !i.exact).length;
  const sections = useTopicSections(plan.items, item => item.row.pt.section);
  return (
    <div className="dp-matrix">
      <Table aria-label="按知识点调整各题型数量">
        <TableHeader>
          <TableRow>
            <SectionHead sections={sections}>{autoRows === plan.items.length && autoRows ? "知识点 · 每轮至少" : "知识点"}</SectionHead>
            {kinds.map((k) => (
              <TableHead key={k}>
                <TypeLabel kind={k} />
              </TableHead>
            ))}
            <TableHead>共备</TableHead>
            <TableHead>每轮抽</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <SectionRows sections={sections} summary={group => <>
            {kinds.map(k => <TableCell key={k}>{group.reduce((n, i) => n + (i.byType[k] ?? 0), 0) || "–"}</TableCell>)}
            <TableCell>{group.reduce((n, i) => n + i.row.need, 0)}</TableCell>
            <TableCell>{group.reduce((n, i) => n + i.row.base, 0)}</TableCell>
          </>}>{(i) => (
            <TableRow key={i.id}>
              <TableHead scope="row">
                {i.title}
                {!i.exact && autoRows !== plan.items.length && <small>每轮至少</small>}
              </TableHead>
              {kinds.map((k) => (
                <TableCell key={k}>
                  <TypeQuantity item={i} kind={k} plan={plan} />
                </TableCell>
              ))}
              <TableCell>
                <b>{i.row.need}</b>
              </TableCell>
              <TableCell>
                <RoundCount item={i} plan={plan} />
              </TableCell>
            </TableRow>
          )}</SectionRows>
          {!autoRows && (
            <TableRow className="dp-total">
              <TableHead scope="row">合计</TableHead>
              {kinds.map((k) => (
                <TableCell key={k}>{plan.items.reduce((n, i) => n + (i.byType[k] ?? 0), 0) || "—"}</TableCell>
              ))}
              <TableCell>{plan.items.reduce((n, i) => n + i.row.need, 0)}</TableCell>
              <TableCell>{plan.items.reduce((n, i) => n + i.row.base, 0)}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function TrialRound({ plan }: { plan: Plan }) {
  const [current, setCurrent] = useState(0);
  const [visited, setVisited] = useState<number[]>([]);
  const questions = plan.items.flatMap((item) => item.chosen);
  const index = Math.min(current, questions.length - 1);
  const question = questions[index];
  const { DrawQuestion, showAnswers } = plan;
  const missing = plan.items.reduce((n, item) => n + item.row.base, 0) - questions.length;
  function jump(next: number) {
    setVisited((prev) => (prev.includes(index) ? prev : [...prev, index]));
    setCurrent(next);
  }
  if (!question)
    return (
      <div className="dp-blank">
        <Empty
          title="还没有可抽取的题目"
          description={plan.fillPlan.total ? "生成题目并审核入库后，就可以试抽了。" : "请先调整配题方案。"}
        />
      </div>
    );
  return (
    <div className="dp-trial">
      <nav aria-label="本轮题目" className="dp-index">
        <div className="dp-pair">
          <span className="dp-sub">
            抽到 {questions.length} 道{missing > 0 ? `，还差 ${missing} 道` : ""}
          </span>
          <div className="dp-flex">
            <Button type="button" size="sm" variant="ghost" disabled={index === 0} onClick={() => jump(index - 1)}>
              <ChevronLeft />
              上一题
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={index + 1 === questions.length}
              onClick={() => jump(index + 1)}
            >
              下一题
              <ChevronRight />
            </Button>
          </div>
        </div>
        <div className="dp-numbers">
          {questions.map((q, i) => (
            <Button
              key={q.id}
              type="button"
              size="icon-sm"
              variant={index === i ? "default" : "secondary"}
              aria-current={index === i ? "step" : undefined}
              aria-label={`第 ${i + 1} 题`}
              onClick={() => jump(i)}
            >
              {i + 1}
            </Button>
          ))}
        </div>
      </nav>
      <div className="dp-paper">
        {questions.map(
          (q, i) =>
            (index === i || visited.includes(i)) && (
              <div key={q.id} className="tab-panel-enter" hidden={index !== i}>
                <DrawQuestion id={q.id} showAnswers={showAnswers} />
              </div>
            ),
        )}
      </div>
    </div>
  );
}

function DrawToolbar({ plan }: { plan: Plan }) {
  const { view, onView, items } = plan;
  const hasQuestions = items.some((item) => item.chosen.length);
  return (
    <header className="dp-toolbar dp-pair">
      {view === "matrix" ? (
        <>
          <h3>题型分布</h3>
          <div className="dp-flex">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!items.length}
              onClick={() => onView("round")}
            >
              <Shuffle />
              试抽一轮
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onView("settings")}>
              <SlidersHorizontal />
              详细设置
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="dp-flex">
            <Button type="button" size="sm" variant="ghost" onClick={() => onView("matrix")}>
              <ArrowLeft />
              返回题型分布
            </Button>
            <h3>{view === "round" ? "试抽一轮" : "详细设置"}</h3>
          </div>
          {view === "round" && hasQuestions && (
            <div className="dp-flex">
              <PreviewActions
                redraw={
                  items.some((i) => i.row.pt.ready_total > i.row.base)
                    ? {
                        label: "重新抽一轮",
                        disabled: plan.locked,
                        onClick: plan.onRedraw,
                      }
                    : undefined
                }
                showAnswers={plan.showAnswers}
                onShowAnswers={plan.onShowAnswers}
                hasQuestions={hasQuestions}
              />
            </div>
          )}
        </>
      )}
    </header>
  );
}

export function PracticeDrawPlan(props: DrawPlanProps) {
  const all = allocate(props);
  const items = all.filter((item) => item.row.enabled);
  const plan = { ...props, items, all };
  const shortage = items.reduce((n, i) => n + Math.max(0, i.row.gap - i.count), 0);
  return (
    <section aria-label="按知识点配题方案" className="dp-plan dp-draw">
      <DrawToolbar plan={plan} />
      <div key={props.view} className="dp-content tab-panel-enter">
        {props.view !== "round" && items.length > 0 && <Overview plan={plan} />}
        {props.view !== "round" && shortage > 0 && (
          <div className="dp-gap">
            还缺 {shortage} 道
            {items.some((i) => i.row.gap > 20) ? (
              "，每个知识点一次最多补 20 道"
            ) : (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={props.locked}
                onClick={() =>
                  items.forEach((i) => {
                    if (i.row.gap > i.count) props.onAdjustKpFillCount(i.id, i.row.gap - i.count);
                  })
                }
              >
                补齐数量
              </Button>
            )}
          </div>
        )}
        {props.activeGoalsPreviewError && (
          <div className="flex items-center gap-2 text-xs text-destructive">
            {props.activeGoalsPreviewError}
            <Button size="xs" variant="outline" onClick={props.onRetryGoalsPreview} disabled={props.locked}>
              <RefreshCw />
              重新核对
            </Button>
          </div>
        )}
        {props.view === "settings" ? (
          <Settings plan={plan} />
        ) : !items.length ? (
          <div className="dp-blank">
            <Empty title={all.length ? "还没选知识点" : "本章还没有知识点"} />
            {all.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => props.onView("settings")}>
                选择知识点
              </Button>
            )}
          </div>
        ) : props.view === "round" ? (
          <TrialRound key={props.roundKey} plan={plan} />
        ) : (
          <MixMatrix plan={plan} />
        )}
      </div>
    </section>
  );
}
