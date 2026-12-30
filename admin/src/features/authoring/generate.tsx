import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, FlaskConical, Layers, LoaderCircle, Sparkles,
  Square, SquarePen, TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { QTypeTag, questionKindMeta } from "@/features/assessments/studio-v2-shared";
import type { AuthoringSlotInput } from "@/lib/authoring-api";
import { hasMissing, SourceText, usePageCitation } from "./composer";
import { difficultyLabels } from "./plan";
import { Pager, QuestionNotices, QuestionView } from "./question";
import { Verification } from "./verification";
import { CoursewareRail } from "./courseware-preview";
import { PromptPane } from "./prompt-pane";
import { useSources } from "./sources";
import type { Workflow } from "./use-workflow";

export function Progress({ session, trial }: { session: Workflow; trial?: boolean }) {
  const { job, action, busy } = session;
  if (!job) return null;
  const active = job.slots.filter(s => s.status === "running" || s.status === "queued").length;
  const runningKinds = [...new Set(job.slots.filter(s => s.status === "running")
    .map(s => questionKindMeta(s.coding_type ?? s.kind).label))];
  return <section className="wf-progress">
    <LoaderCircle className="animate-spin" />
    <h2>{trial ? "正在试出题" : "正在生成并验题"}</h2>
    <p role="status">已生成 {job.completed} 题 · 处理中 {active} 题{job.failed ? " · 失败 " + job.failed + " 题" : ""}</p>
    <progress value={job.completed + job.failed} max={job.completed + job.failed + active || 1} />
    {!!runningKinds.length && <p className="wf-meta">正在处理 {runningKinds.join("、")}</p>}
    <p className="wf-meta">退出后仍会继续生成，可从顶部「待处理」查看进度。</p>
    <Button variant="outline" disabled={!!busy} onClick={() => void action("stop", [])}>
      <Square />停止生成，保留已有题目
    </Button>
  </section>;
}

export function SlotHeading({ slot, slots = [], index, plan, choose }: {
  slot: AuthoringSlotInput; slots?: AuthoringSlotInput[]; index: number;
  plan: Pick<Workflow["plan"], "requirements" | "refs" | "difficulty">; choose?: (id: string) => void;
}) {
  const [expanded, toggle] = useState(false);
  const { topic } = useSources();
  const pos = slots.indexOf(slot);
  const long = plan.requirements.length > 75 || plan.requirements.includes("\n");
  return <section className="wf-slot-heading">
    <div className="wf-line flex-wrap">
      <h3>第 {index + 1} 题</h3>
      <QTypeTag kind={slot.coding_type ?? slot.kind} />
      <span className="wf-slot-topic">{topic(slot)}</span>
      {choose && slots.length > 1 && <div className="wf-line ml-auto">
        <Button size="sm" variant="outline" disabled={pos <= 0} onClick={() => choose(slots[pos - 1].id)}>
          <ChevronLeft />上一题
        </Button>
        <Button size="sm" variant="outline" disabled={pos >= slots.length - 1} onClick={() => choose(slots[pos + 1].id)}>
          下一题<ChevronRight />
        </Button>
      </div>}
    </div>
    <div className="wf-batch-prompt">
      <div className="wf-meta">
        <Layers />整批要求 · {difficultyLabels[plan.difficulty]}
        {long && <Button size="xs" variant="ghost" className="ml-auto" aria-expanded={expanded}
          onClick={() => toggle(!expanded)}>{expanded ? "收起" : "展开"}</Button>}
      </div>
      <p className={long && !expanded ? "line-clamp-2" : undefined}>
        <SourceText text={plan.requirements || "尚未填写整批要求"} refs={plan.refs} />
      </p>
    </div>
  </section>;
}

export function Generate({ session }: { session: Workflow }) {
  const { plan, job, generate, change, go, suspend, replan, active, busy, dirty } = session;
  const { topic, preferred, templates, ready } = useSources();
  const { slots } = plan;
  const points = new Set(slots.flatMap(s => s.point_id ? [s.point_id] : [])).size;
  const [page, turn] = useState(0);
  const [id, setId] = useState<string>();
  const [trial, trialOf] = useState<string>();
  const [originals, mark] = useState<Record<string, string>>({});
  const initialized = useRef(false);
  const byId = new Map(job?.slots.map(s => [s.id, s]));
  const todo = slots.filter(s => ["pending", "failed", "cancelled"].includes(byId.get(s.id)?.status ?? "pending"));
  const current = todo.find(s => s.id === id);
  const result = trial ? byId.get(trial) : null;
  const showTrial = !!result?.question && result.status === "review";
  const preview = showTrial ? result : current && { ...byId.get(current.id), ...current };
  const value = current ? { text: current.note ?? "", refs: current.refs ?? [] } :
    { text: plan.requirements, refs: plan.refs ?? [] };
  const editor = usePageCitation(value, !!busy && busy !== "autosave", 500);
  const citation = current && !showTrial ? editor : undefined;
  const missing = hasMissing({ text: plan.requirements, refs: plan.refs ?? [] }) ||
    todo.some(s => hasMissing({ text: s.note ?? "", refs: s.refs ?? [] }));
  const valid = !busy && !active && !missing && !!plan.requirements.trim() && todo.length > 0;
  const canReplan = (!job || (job.status === "draft" && !job.approved)) && !active;
  const key = current?.id ?? "batch";
  const choose = (next?: string) => {
    trialOf(undefined);
    setId(next);
    if (next) turn(Math.max(0, Math.floor(slots.findIndex(s => s.id === next) / 10)));
  };

  useEffect(() => {
    if (!ready || initialized.current) return;
    initialized.current = true;
    if (job || dirty || !preferred) return;
    const template = templates.find(t => t.id === preferred);
    if (template) change({ ...plan, requirements: template.text, refs: [] });
  }, [ready, preferred, templates, job, dirty, plan, change]);

  return <>
    <div className="wf-grid wf-generate">
      <aside className="wf-list">
        <div className="wf-pad">
          <div className="wf-line"><h3>本批出题计划</h3><b className="ml-auto">{slots.length} 题</b></div>
          <span className="wf-meta">{points ? points + " 个知识点" :
            session.sheet.entry.type === "lesson" ? "按课件页出题" : "按章节出题"}</span>
          {job && active && <progress value={job.completed + job.failed} max={job.total} />}
        </div>
        <button className="wf-all" disabled={active} aria-pressed={!current && !showTrial} onClick={() => choose()}>
          <Layers />整批命题要求<ChevronRight className="ml-auto" />
        </button>
        <div className="wf-items" key={page}>
          {slots.slice(page * 10, page * 10 + 10).map((s, i) => {
            const actual = byId.get(s.id);
            const complete = actual?.status === "review" || actual?.status === "approved";
            const failed = actual?.status === "failed";
            return <button className="wf-item" key={s.id} disabled={active || actual?.status === "approved"}
              aria-pressed={(showTrial ? trial : current?.id) === s.id}
              onClick={() => complete ? trialOf(s.id) : choose(s.id)}>
              <span className="wf-num">{String(page * 10 + i + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1">
                <span className="wf-line">
                  <strong className="shrink-0">{questionKindMeta(s.coding_type ?? s.kind).shortLabel}</strong>
                  <span className="truncate">{s.after_page_no && "第 " + s.after_page_no + " 页 · "}
                    {s.after_page_no && !s.point_id ? "本页内容" : topic(s)}</span>
                </span>
                <small>{actual?.status === "approved" ? "已入库" : complete ? "已生成，待审核" :
                  failed ? actual?.error || "生成失败" : s.note ? <SourceText text={s.note} refs={s.refs} /> :
                  actual?.angle || "沿用整批要求"}</small>
              </span>
              {complete ? <Check className="text-emerald-700" /> : failed ? <TriangleAlert className="text-amber-700" /> :
                s.note ? <SquarePen /> : <ChevronRight />}
            </button>;
          })}
        </div>
        <Pager page={page} count={slots.length} set={turn} />
      </aside>
      <section className="wf-scroll" key={active ? "active" : showTrial ? trial : key}>
        <div className="wf-editor">
          {active ? <Progress session={session} trial={!!trial} /> :
            showTrial && result?.question ? <>
              <div className="wf-line flex-wrap">
                <h3><FlaskConical />第 {job!.slots.indexOf(result) + 1} 题 · {result.topic}</h3>
                <Button size="sm" variant="outline" className="ml-auto" onClick={() => choose()}>调整其余题目要求</Button>
              </div>
              <QuestionNotices slot={result} />
              <QuestionView question={result.question} blocked={!!result.blocked_reason}
                disputed={result.ai_review?.status === "attention" && !result.checked}
                meta={<Verification checks={result} question={result.question} />} />
              <p className="wf-meta">这道题已保留。继续生成只会补齐其余题目。</p>
            </> : <>
              {current && <SlotHeading slot={current} slots={todo} index={slots.indexOf(current)} plan={plan} choose={choose} />}
              {result?.error && <p role="alert" className="text-destructive">{result.error}</p>}
              <PromptPane slot={current} value={value} original={originals[key]} citation={citation}
                disabled={!!busy && busy !== "autosave"} remember={tpl => mark(prev => ({ ...prev, [key]: tpl }))}
                change={v => change(current ? {
                  ...plan, slots: slots.map(s => s.id === current.id ? { ...s, note: v.text, refs: v.refs } : s),
                } : { ...plan, requirements: v.text, refs: v.refs })}
                difficulty={plan.difficulty} setDifficulty={difficulty => change({ ...plan, difficulty })} />
              {missing && !hasMissing(value) && <p className="wf-reminder">请补齐其余命题要求中的引用。</p>}
              {!plan.requirements.trim() && <p className="wf-reminder">请先填写整批命题要求。</p>}
            </>}
        </div>
      </section>
      {!active && preview && <CoursewareRail slot={preview} materialId={job?.material_id} batch={plan.refs} citation={citation} />}
    </div>
    <DialogFooter className="wf-footer">
      {canReplan && <Button variant="ghost" disabled={!!busy} onClick={replan}><ArrowLeft />上一步</Button>}
      <span className="wf-summary">{job?.completed ? "已保留 " + job.completed + " 题" : ""}</span>
      <Button variant="ghost" disabled={!!busy} onClick={() => suspend(true)}>{active ? "转入后台" : "暂存退出"}</Button>
      {!!job && !active && !!(job.completed || job.failed) && <Button variant="outline" disabled={!!busy || dirty}
        onClick={() => go("review")}>继续审题</Button>}
      {!active && !!todo.length && <>
        {!showTrial && todo.length > 1 && <Button variant="outline" disabled={!valid} onClick={() => {
          const testId = current?.id ?? todo[0].id;
          trialOf(testId);
          void generate([testId], true);
        }}>
          <FlaskConical />{current ? "试出这道题" : "试出 1 题"}
        </Button>}
        <Button disabled={!valid} onClick={() => void generate(todo.map(s => s.id), false)}>
          <Sparkles />生成{job?.completed ? "剩余" : ""} {todo.length} 题
        </Button>
      </>}
    </DialogFooter>
  </>;
}
