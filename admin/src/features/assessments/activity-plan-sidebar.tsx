import { ChevronDown, Clock3, LoaderCircle, Sparkles } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SectionHead, SectionRows, useTopicSections } from "@/features/authoring/topic-sections";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { ActivityInventoryResponse, ActivityPlan } from "@/lib/course-studio-api";
import { cn } from "cn";
import { questionKindMeta } from "./studio-v2-shared";
import { SLOT_LABELS } from "./wizard-v2-shared-ui";
import type { estimatePlan, PlanLevel, PlanMinutes } from "./activity-plan";

export function ChapterStock({ inventory, slots }: { inventory: ActivityInventoryResponse; slots: string[] }) {
  const sections = useTopicSections(inventory.points, p => p.section);
  return <section className="dp-plan overflow-auto p-5">
    <header className="dp-sum">
      <h3>题型分布</h3>
      <span className="dp-sub">题库可用 {inventory.total_ready} 道</span>
    </header>
    {!inventory.points.length ? <p className="text-center text-sm text-muted-foreground">请先整理本章知识点，或使用手动配置。</p> :
      <div className="dp-matrix fp-matrix">
        <Table aria-label="本章题库分布">
          <TableHeader><TableRow>
            <SectionHead sections={sections}>知识点</SectionHead>
            {slots.map(k => <TableHead key={k}>{SLOT_LABELS[k] ?? k}</TableHead>)}
            <TableHead>可用</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            <SectionRows sections={sections} summary={group => <>
              {slots.map(k => <TableCell key={k}>{group.reduce((s, p) => s + (p.ready_by_slot[k] || 0), 0) || "–"}</TableCell>)}
              <TableCell>{group.reduce((s, p) => s + p.ready_total, 0)}</TableCell>
            </>}>{pt =>
              <TableRow key={pt.id}>
                <TableHead scope="row">{pt.title}</TableHead>
                {slots.map(k => <TableCell key={k}>
                  <span className="block rounded-md py-2" style={{ background: pt.ready_by_slot[k]
                    ? "color-mix(in srgb, " + questionKindMeta(k).colorVar + " 18%, var(--background))" : "var(--muted)" }}>
                    {pt.ready_by_slot[k] || "–"}
                  </span>
                </TableCell>)}
                <TableCell>{pt.ready_total}</TableCell>
              </TableRow>
            }</SectionRows>
          </TableBody>
        </Table>
      </div>
    }
  </section>;
}

interface PlanRailProps {
  inventory: ActivityInventoryResponse;
  goals: boolean;
  compact?: boolean;
  minutes: PlanMinutes;
  level: PlanLevel;
  only: boolean;
  plan: ActivityPlan | null;
  advice?: string;
  showSummary: boolean;
  estimate: ReturnType<typeof estimatePlan>;
  reserve: number;
  blocked: boolean;
  pending: boolean;
  queued?: boolean;
  reviewing: number;
  gap: number;
  onOnly: (checked: boolean) => void;
  onMinutes: (value: PlanMinutes) => void;
  onLevel: (value: PlanLevel) => void;
  onPlan: () => void;
  onFill: () => void;
  onReview: () => void;
  onTune: () => void;
  onMode: () => void;
}

export function ActivityPlanSidebar({
  inventory, goals, compact = false, minutes, level, only, plan, advice, showSummary, estimate, reserve, blocked, pending, queued,
  reviewing, gap, onOnly, onMinutes, onLevel, onPlan, onFill, onReview, onTune, onMode,
}: PlanRailProps) {
  const plannedPool = goals && Object.keys(estimate.poolCounts).length > 0;
  const items = Object.entries(plannedPool ? estimate.poolCounts : estimate.counts).filter(([, n]) => n > 0);
  const total = Math.round(Object.values(estimate.counts).reduce((n, count) => n + count, 0));
  const canPlan = inventory.points.length > 0 && inventory.points.length <= 65;
  return <div className={cn("text-sm", compact ? "space-y-6" : "space-y-4")}>
    {inventory.category === "objective_practice" && <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
      {([true, false] as const).map(isGoal => <Button
        key={String(isGoal)} size="sm" variant={goals === isGoal ? "outline" : "ghost"}
        aria-pressed={goals === isGoal} disabled={blocked} onClick={() => { if (goals !== isGoal) onMode(); }}
      >{isGoal ? "按知识点抽题" : "固定题单"}</Button>)}
    </div>}
    <fieldset disabled={blocked} className={compact ? "space-y-6" : "space-y-4"}>
      <legend className="flex items-center gap-1.5 font-semibold"><Sparkles className="size-4" />AI 智能配题</legend>
      <div className="space-y-2">
        <p className="text-xs font-medium">希望学生{goals ? "每轮" : ""}做多久？</p>
        <div className="grid grid-cols-3 gap-2">
          {([10,20,30] as const).map(n => <Button key={n} variant="outline" aria-pressed={minutes === n}
            onClick={() => onMinutes(n)} className={cn((!showSummary || compact) && "h-16 flex-col gap-0", minutes === n && (compact
              ? "bg-primary/5 text-primary border-primary/25 shadow-none [&>span]:text-primary"
              : "border-foreground bg-muted ring-1 ring-foreground"))}>
            <span className={cn("font-semibold tabular-nums", (!showSummary || compact) && "text-lg")}>{n}</span><span className="text-xs text-muted-foreground">分钟</span>
          </Button>)}
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-medium">补题难度</p>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {(["易","中","难"] as const).map(k => <Button key={k} size="sm" variant={level === k ? "outline" : "ghost"}
            aria-pressed={level === k} onClick={() => onLevel(k)}>{k}</Button>)}
        </div>
      </div>
      {inventory.category === "assessment" && !compact && !showSummary && <label className="flex items-center gap-2 text-xs">
        <Switch size="sm" checked={only} onCheckedChange={onOnly} disabled={blocked} />仅用测验专用题
      </label>}
      <Button className="w-full" variant={plan ? "outline" : "default"} disabled={blocked || queued || !canPlan || (reviewing > 0 && inventory.category !== "programming_practice")} onClick={onPlan}>
        {pending ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
        {queued ? "等待分配…" : pending ? "正在分析课件…" : plan || advice ? "重新分配" : "AI 智能分配"}
      </Button>
    </fieldset>
    {!canPlan && <p className="text-xs text-muted-foreground">智能配题支持 1 至 65 个知识点。</p>}
    {advice && !pending && <p role="status" className="rounded-md bg-muted p-3 text-xs leading-5">
      {advice}{showSummary && " 已保留原配置。"}
    </p>}
    {!compact && !showSummary && !advice && <p className="text-xs leading-5 text-muted-foreground">根据课件重点分配题量和题型，优先从题库选题。确认后再补题。</p>}
    {showSummary && !compact && <section className="space-y-3 border-t pt-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="tabular-nums">
          {goals ? "每轮" : "共"} <b className="text-xl">{total}</b> 道
        </span>
        <span className="flex items-center gap-1"><Clock3 className="size-3.5" />约 {estimate.minutes} 分钟</span>
      </div>
      {!compact && plannedPool && <p className="font-medium">题池目标 {total + reserve} 道，含 {reserve} 道备用题</p>}
      {items.length > 0 && <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" role="img"
        aria-label={(plannedPool ? "题池" : "题型") + items.map(([k,n]) => (SLOT_LABELS[k] ?? k) + " " + n).join("，")}>
        {items.map(([k,n]) => <span key={k} title={`${SLOT_LABELS[k] ?? k} ${n} 道`} style={{ flex: n, background: questionKindMeta(k).colorVar }} />)}
      </div>}
      {!compact && <><div className="flex flex-wrap gap-2">{items.map(([k,n]) => <span key={k}>{SLOT_LABELS[k] ?? k} {n}</span>)}</div>
      {plannedPool && <p className="text-muted-foreground">每轮按知识点抽取，题型可以变化。按题池比例估时，答错再练另计。</p>}
      {goals && !plannedPool && <p className="text-muted-foreground">题池目标 {total + reserve} 道，含 {reserve} 道备用题。备用题不计入每轮时长。</p>}
      {reviewing > 0 && <Button className="w-full" disabled={blocked} onClick={onReview}>审核草稿（{reviewing}）</Button>}
      {gap > 0 && <Button variant={reviewing ? "outline" : "default"} disabled={blocked} onClick={onFill} className="w-full"><Sparkles />AI 补齐 {gap} 道</Button>}
      {goals && <Button variant="outline" disabled={blocked} className="w-full" onClick={onTune}>按知识点微调</Button>}
      <details>
        <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground">查看估时明细<ChevronDown className="size-3" /></summary>
        {Object.entries(estimate.counts).map(([k,n]) => <div key={k} className="mt-2 flex justify-between">
          <span>{SLOT_LABELS[k] ?? k} × {Number(n.toFixed(2))}</span><span>{Math.round(estimate.seconds[k])} 秒</span>
        </div>)}
      </details>
      {plan && <p className="leading-5 text-muted-foreground">{plan.strategy}</p>}</>}
    </section>}
  </div>;
}
