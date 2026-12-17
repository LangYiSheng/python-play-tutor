import { BookOpen, ChevronDown, Clock3, LoaderCircle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import type { ActivityInventoryResponse, ActivityPlan } from "@/lib/course-studio-api";
import { cn } from "cn";
import { QTypeTag, questionKindMeta } from "./studio-v2-shared";
import { SLOT_LABELS } from "./wizard-v2-shared-ui";
import type { estimatePlan, PlanLevel, PlanMinutes } from "./activity-plan";

export function ChapterStock({ inventory }: { inventory: ActivityInventoryResponse }) {
  return <div className="flex min-h-0 flex-col gap-4 overflow-auto p-4">
    <div className="flex flex-wrap items-center gap-2">
      <BookOpen aria-hidden className="size-4" />
      <h3 className="text-sm font-semibold">本章知识点 · {inventory.points.length}</h3>
      <span className="ml-auto text-xs text-muted-foreground">题库可用 {inventory.total_ready} 道</span>
    </div>
    <div className="rounded-lg border bg-background text-xs">
      <div className="grid grid-cols-[2fr_3fr_4rem] gap-3 border-b bg-muted/50 px-4 py-2 text-muted-foreground">
        <span>知识点</span><span>已有题型</span><span className="text-right">可用</span>
      </div>
      {inventory.points.map(pt => <div key={pt.id} className="grid grid-cols-[2fr_3fr_4rem] items-center gap-3 border-b px-4 py-3 last:border-b-0">
        <span className="font-medium">{pt.title}</span>
        <span className="flex flex-wrap gap-2">
          {Object.entries(pt.ready_by_slot).filter(([k, n]) => k !== "python" && n > 0).map(([k,n]) =>
            <span key={k} className="flex items-center gap-1"><QTypeTag kind={k} /> {n}</span>)}
          {!pt.ready_total && <span className="text-muted-foreground">暂无可用题</span>}
        </span>
        <span className="text-right tabular-nums">{pt.ready_total} 道</span>
      </div>)}
      {!inventory.points.length && <p className="p-6 text-center text-muted-foreground">请先整理本章知识点，或使用手动配置。</p>}
    </div>
  </div>;
}

interface PlanRailProps {
  inventory: ActivityInventoryResponse;
  goals: boolean;
  minutes: PlanMinutes;
  level: PlanLevel;
  only: boolean;
  plan: ActivityPlan | null;
  showSummary: boolean;
  estimate: ReturnType<typeof estimatePlan>;
  reserve: number;
  blocked: boolean;
  pending: boolean;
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
  inventory, goals, minutes, level, only, plan, showSummary, estimate, reserve, blocked, pending,
  reviewing, gap, onOnly, onMinutes, onLevel, onPlan, onFill, onReview, onTune, onMode,
}: PlanRailProps) {
  const items = Object.entries(estimate.counts);
  const total = items.reduce((n, [,count]) => n + count, 0);
  const names = new Map(inventory.points.map(p => [p.id, p.title]));
  const canPlan = inventory.points.length > 0 && inventory.points.length <= 65;
  return <div className="space-y-4 text-sm">
    {inventory.category === "objective_practice" && <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
      {([true, false] as const).map(isGoal => <Button
        key={String(isGoal)} size="sm" variant={goals === isGoal ? "outline" : "ghost"}
        aria-pressed={goals === isGoal} disabled={blocked} onClick={() => { if (goals !== isGoal) onMode(); }}
      >{isGoal ? "按知识点抽题" : "固定题单"}</Button>)}
    </div>}
    <fieldset disabled={blocked} className="space-y-4">
      <legend className="flex items-center gap-1.5 font-semibold"><Sparkles className="size-4" />AI 智能配题</legend>
      <div className="space-y-2">
        <p className="text-xs font-medium">希望学生{goals ? "每轮" : ""}做多久？</p>
        <div className="grid grid-cols-3 gap-2">
          {([10,20,30] as const).map(n => <Button key={n} variant="outline" aria-pressed={minutes === n}
            onClick={() => onMinutes(n)} className={cn(!showSummary && "h-16 flex-col gap-0", minutes === n && "border-foreground bg-muted ring-1 ring-foreground")}>
            <span className={cn("font-semibold tabular-nums", !showSummary && "text-lg")}>{n}</span><span className="text-xs text-muted-foreground">分钟</span>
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
      {inventory.category === "assessment" && !showSummary && <label className="flex items-center gap-2 text-xs">
        <Switch size="sm" checked={only} onCheckedChange={onOnly} disabled={blocked} />仅用测验专用题
      </label>}
      <Button className="w-full" variant={plan ? "outline" : "default"} disabled={blocked || !canPlan || (reviewing > 0 && inventory.category !== "programming_practice")} onClick={onPlan}>
        {pending ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
        {pending ? "正在分析课件…" : plan ? "重新分配" : "AI 智能分配"}
      </Button>
    </fieldset>
    {!canPlan && <p className="text-xs text-muted-foreground">智能配题支持 1 至 65 个知识点，请使用手动配置。</p>}
    {!showSummary && <p className="text-xs leading-5 text-muted-foreground">根据课件重点分配题量和题型，优先从题库选题。确认后再补题。</p>}
    {showSummary && <section className="space-y-3 border-t pt-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{goals ? "每轮" : "共"} <b className="text-xl">{total}</b> 道</span>
        <span className="flex items-center gap-1"><Clock3 className="size-3.5" />约 {estimate.minutes} 分钟</span>
      </div>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {items.map(([k,n]) => <span key={k} style={{ flex: n, background: questionKindMeta(k).colorVar }} />)}
      </div>
      <div className="flex flex-wrap gap-2">{items.map(([k,n]) => <span key={k}>{SLOT_LABELS[k] ?? k} {n}</span>)}</div>
      {goals && <p className="text-muted-foreground">另备 {reserve} 道答错再练题，不计入每轮时长。</p>}
      {reviewing > 0 && <Button className="w-full" disabled={blocked} onClick={onReview}>审核草稿（{reviewing}）</Button>}
      {gap > 0 && <Button variant={reviewing ? "outline" : "default"} disabled={blocked} onClick={onFill} className="w-full"><Sparkles />AI 补齐 {gap} 道</Button>}
      {goals && <Button variant="outline" disabled={blocked} className="w-full" onClick={onTune}>按知识点微调</Button>}
      <details>
        <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground">查看估时明细<ChevronDown className="size-3" /></summary>
        {items.map(([k,n]) => <div key={k} className="mt-2 flex justify-between">
          <span>{SLOT_LABELS[k] ?? k} × {n}</span><span>{estimate.seconds[k]} 秒</span>
        </div>)}
      </details>
      {plan && <Dialog>
        <DialogTrigger render={<Button variant="outline" size="sm" />}>查看配题理由</DialogTrigger>
        <DialogContent className="flex max-h-[76dvh] flex-col gap-3 sm:max-w-lg">
          <DialogHeader className="pr-6">
            <DialogTitle>配题理由</DialogTitle>
            <DialogDescription className="text-sm leading-6">{plan.strategy}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 divide-y overflow-y-auto pr-2 text-sm">
            {plan.rows.map(row => <div key={row.knowledge_point_id} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-auto font-medium">{names.get(row.knowledge_point_id)}</span>
                {row.slots.length ? row.slots.map((slot, i) => <QTypeTag key={i} kind={slot} />)
                  : <span className="text-xs text-muted-foreground">本轮未选</span>}
              </div>
              <p className="text-xs leading-5 text-muted-foreground">{row.reason}</p>
            </div>)}
          </div>
          <p className="text-xs text-muted-foreground">此处展示分配时的方案，不含后续手动调整。
            {plan.trimmed > 0 && `按时长或补题上限筛去了 ${plan.trimmed} 道候选题。`}</p>
        </DialogContent>
      </Dialog>}
    </section>}
  </div>;
}
