import { useState } from "react";
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight,
  Columns2, Pencil, RotateCcw, Sparkles, Square, TriangleAlert, Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { questionKindMeta } from "@/features/assessments/studio-v2-shared";
import { ErrorNotice } from "@/components/common";
import type { AuthoringJob, AuthoringSlot } from "@/lib/authoring-api";
import { Confirm } from "./confirm";
import { SourceText, usePageCitation, type Prompt } from "./composer";
import { CoursewareRail } from "./courseware-preview";
import { canApprove, canCheck } from "./plan";
import { Verification, VerificationSummary } from "./verification";
import { Progress } from "./generate";
import { Pager, QuestionNotices, QuestionView, StoredQuestion } from "./question";
import { AIEdit, CompareSuggestion, ManualEdit } from "./question-revision";
import type { Workflow } from "./use-workflow";

interface Props { session: Workflow; job: AuthoringJob }
type Mode = "ai" | "manual";

const labels = {
  approved: "已入库", pending: "尚未生成", queued: "排队中", running: "生成与验题中",
  cancelled: "已停止", failed: "生成失败", review: "待审核",
};

function Status({ slot }: { slot: AuthoringSlot }) {
  if (slot.reviewing) return <span className="wf-meta ml-auto shrink-0">复审中</span>;
  if (slot.revising) return <span className="wf-meta ml-auto shrink-0">改题中</span>;
  if (slot.status === "review" && slot.blocked_reason) return <span className="wf-line ml-auto shrink-0 text-xs text-destructive">
    <TriangleAlert />需改题
  </span>;
  const risk = slot.status === "review" && slot.duplicate;
  if (risk || slot.status === "failed") return <span className="wf-risk-tag ml-auto shrink-0">
    <TriangleAlert />{risk ? "疑似重复" : "失败"}
  </span>;
  if (slot.status === "review" && slot.checked) return <Check aria-label="已通过" className="ml-auto wf-passed" />;
  if (slot.status === "review" && !slot.suggestion && !slot.skipped && slot.ai_review?.status === "attention") {
    return <span className="wf-risk-tag ml-auto shrink-0"><TriangleAlert />复审有分歧</span>;
  }
  const text = slot.status !== "review" ? labels[slot.status] :
    slot.skipped ? "暂留" : slot.suggestion ? "修改建议" : "";
  return text ? <span className="wf-meta ml-auto shrink-0">{text}</span> : null;
}

function ReadQuestion({ session, job, slot, select, list, edit }: Props & {
  slot: AuthoringSlot; list: AuthoringSlot[]; select: (id: string) => void; edit: (value: Mode) => void;
}) {
  const [details, toggle] = useState(false);
  const [compare, show] = useState(false);
  const { action, busy, courseId } = session;
  const q = slot.question;
  const index = list.indexOf(slot);
  const number = job.slots.indexOf(slot) + 1;
  const review = slot.status === "review";
  const lesson = job.origin === "lesson";
  const basic = ["single_choice", "multiple_choice", "boolean", "fill"].includes(slot.kind);
  if (!q || (!review && slot.status !== "approved" && !slot.reviewing && !slot.revising)) {
    if (slot.status === "queued" || slot.status === "running") return <Progress session={session} />;
    return <div className="wf-progress">
      <h2>第 {number} 题 · {labels[slot.status]}</h2>
      <p>{slot.topic} · {questionKindMeta(slot.coding_type ?? slot.kind).label}</p>
      <ErrorNotice message={slot.error} />
      <div className="wf-line">
        <Button variant="outline" disabled={!!busy || session.active} onClick={() => session.go("compose")}>调整命题要求</Button>
        {slot.status !== "pending" && <Button disabled={!!busy} onClick={() => void action("retry", [slot])}>
          <RotateCcw />重试本题
        </Button>}
      </div>
    </div>;
  }
  const page = q.source?.page_no;
  const difficulty = q.source?.difficulty;
  return <>
    <div className="wf-line flex-wrap">
      {list.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="上一题" disabled={index <= 0 || !!busy}
        onClick={() => select(list[index - 1].id)}><ChevronLeft /></Button>}
      <h3>第 {number} 题</h3>
      {list.length > 1 && <Button size="icon-sm" variant="ghost" aria-label="下一题" disabled={index === list.length - 1 || !!busy}
        onClick={() => select(list[index + 1].id)}><ChevronRight /></Button>}
      {review ? <div className="wf-line ml-auto flex-wrap">
        {basic && <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => edit("manual")}><Pencil />手动改题</Button>}
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => edit("ai")}><Sparkles />AI 改题</Button>
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void action("regenerate", [slot])}>
          <RotateCcw />换一道
        </Button>
      </div> : slot.revising ? <span className="wf-meta ml-auto" role="status">
        <Sparkles />正在改题并重新验题
      </span> : !slot.reviewing && <span className="wf-meta ml-auto"><Check />已入库</span>}
    </div>
    {slot.duplicate && review && <section className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
      <div className="wf-line flex-wrap text-amber-900 dark:text-amber-200">
        <TriangleAlert size={16} /><b>{slot.duplicate.exact ? "题目重复，请换一道" : "这道题与已有题目相似"}</b>
        <div className="wf-line ml-auto">
          <Button variant="outline" size="sm" aria-expanded={compare} onClick={() => show(!compare)}>
            <Columns2 />{compare ? "收起原题" : "对比原题"}
          </Button>
          {!slot.duplicate.exact && <Button variant="outline" size="sm" disabled={!!busy}
            onClick={() => void action("keep", [slot])}>保留为变式</Button>}
        </div>
      </div>
      {compare && <div className="mt-3 space-y-2 border-t pt-3">
        <b>原题</b>
        {slot.duplicate.id ? <StoredQuestion courseId={courseId} id={slot.duplicate.id} showAnswers={false} /> :
          <p className="whitespace-pre-wrap break-words">{slot.duplicate.prompt}</p>}
      </div>}
    </section>}
    <ErrorNotice message={slot.error} />
    <QuestionNotices slot={slot} />
    <QuestionView question={q} blocked={!!slot.blocked_reason} disputed={slot.ai_review?.status === "attention" && !slot.checked} meta={<>
      {[slot.revising && "原题", typeof difficulty === "string" && difficulty, slot.topic, typeof page === "number" && "课件第 " + page + " 页"]
        .filter(Boolean).join(" · ")}
      <Verification checks={slot} question={q} busy={!!busy} reviewing={slot.reviewing}
        onReview={review && (basic || slot.kind === "code_compare") ? () => { select(slot.id); void action("ai_review", [slot]); } : undefined} />
    </>} />
    <div className="wf-notes">
      <div className="min-w-0 flex-1">
        <Button variant="ghost" size="sm" aria-expanded={details} className="-ml-2.5" onClick={() => toggle(!details)}>
          <BookOpen />命题要求与课件<ChevronDown className={details ? "rotate-180" : ""} />
        </Button>
        {details && <>
          <p className="whitespace-pre-wrap"><SourceText text={job.requirements} refs={job.refs} /></p>
          {slot.note && <p className="whitespace-pre-wrap"><strong className="mr-2">本题补充</strong><SourceText text={slot.note} refs={slot.refs} /></p>}
          {slot.angle && <p><strong className="mr-2">考查角度</strong>{slot.angle}</p>}
          {slot.after_page_no && <p>课件第 {slot.after_page_no} 页后</p>}
        </>}
      </div>
      {review && <label>
        <Checkbox checked={slot.skipped} disabled={!!busy} onCheckedChange={next => void action(next ? "skip" : "unskip", [slot])} />
        {lesson ? "这题先不插入" : "这题先不入库"}
      </label>}
    </div>
  </>;
}

export function Review({ session, job }: Props) {
  const { active, action, busy, complete, go, suspend, sheet } = session;
  const [id, choose] = useState<string>();
  const [editing, edit] = useState<Mode>();
  const [revision, setRevision] = useState<Prompt>({ text: "", refs: [] });
  const [onlyRisk, filter] = useState(false);
  const [individual, setIndividual] = useState(() => job.slots.some(s => s.checked && canApprove(s)));
  const [approval, ask] = useState<AuthoringSlot[]>();
  const slots = job.slots;
  const running = slots.filter(s => s.status === "queued" || s.status === "running");
  const operation = running.length && running.every(s => s.reviewing) ? "复审" :
    running.length && running.every(s => s.revising) ? "改题" : "生成";
  const flagged = slots.filter(slot => slot.status === "review" && slot.duplicate && !slot.suggestion);
  const failed = slots.filter(slot => slot.status === "failed" || slot.status === "cancelled");
  const missing = slots.filter(slot => slot.status === "pending");
  const eligible = slots.filter(canApprove);
  const passed = eligible.filter(slot => slot.checked);
  const selected = individual || passed.length ? passed : eligible;
  const list = onlyRisk && flagged.length ? flagged : slots;
  const slot = list.find(s => s.id === id) ?? list.find(s => s.status === "review" && (!s.checked || s.blocked_reason) && !s.skipped)
    ?? list.find(s => s.status === "review") ?? failed[0] ?? list.find(s => s.status !== "approved") ?? list[0];
  const editor = usePageCitation(editing === "ai" ? revision : { text: "", refs: [] }, !!busy, 1500, ref => {
    choose(slot.id);
    setRevision({ text: "[引用1] ", refs: [ref] });
    edit("ai");
  });
  if (!slot) return null;
  const page = Math.floor(list.indexOf(slot) / 10);
  const number = slots.indexOf(slot) + 1;
  const lesson = sheet.entry.type === "lesson";
  const activity = sheet.entry.type === "activity";
  const readyToReturn = !active && job.approved > 0 && (activity || lesson);
  const pending = slots.length - job.approved - selected.length;

  async function check() {
    const next = await action(slot.checked ? "uncheck" : "check", [slot]);
    if (!next) return;
    setIndividual(true);
    if (!slot.checked) {
      const rest = [...list.slice(list.indexOf(slot) + 1), ...list.slice(0, list.indexOf(slot))];
      const candidate = rest.find(s => s.status === "review" && !s.skipped && (!s.checked || s.blocked_reason));
      if (candidate) choose(candidate.id);
    } else choose(slot.id);
  }

  return <>
    <div className="wf-grid wf-review">
      <aside className="wf-list">
        <div className="wf-pad">
          <div className="wf-line">
            <h3>{lesson ? "随堂练习" : "本次题目"}</h3>
            {!active && <VerificationSummary slots={slots} />}
            <span className="wf-meta ml-auto" aria-live="polite">
              {active && operation !== "生成" ? operation + "中 · " + running.length + " 题" :
                active ? "已生成 " + job.completed + " / " + job.total :
                passed.length ? "已通过 " + passed.length + " / " + job.review + " 题" :
                job.approved ? "已入库 " + job.approved + " / " + job.total + " 题" : job.total + " 题"}
            </span>
          </div>
          {active && operation === "生成" && <progress value={job.completed + job.failed} max={job.total} />}
          {flagged.length > 0 && <Button size="sm" variant={onlyRisk ? "secondary" : "ghost"} disabled={!!editing}
            className="mt-2 text-amber-800 dark:text-amber-300" aria-pressed={onlyRisk}
            onClick={() => { choose(undefined); filter(!onlyRisk); }}>
            <TriangleAlert />{onlyRisk ? "查看全部题目" : "只看疑似重复 · " + flagged.length}
          </Button>}
          {failed.length > 0 && <Button size="sm" variant="ghost" disabled={!!busy || !!editing}
            className="mt-2" onClick={() => { choose(failed[0].id); filter(false); }}>
            <TriangleAlert />{failed.length} 题未完成
          </Button>}
        </div>
        <div className="wf-items" key={page}>
          {list.slice(page * 10, page * 10 + 10).map(s => <button key={s.id} className="wf-item"
            disabled={!!editing || !!busy} aria-pressed={slot.id === s.id} onClick={() => choose(s.id)}>
            <span className="wf-num">{String(slots.indexOf(s) + 1).padStart(2, "0")}</span>
            <span className="min-w-0 flex-1">
              <span className="wf-line">
                <strong className="shrink-0">{questionKindMeta(s.coding_type ?? s.kind).shortLabel}</strong>
                <span className="min-w-0 truncate text-muted-foreground">{s.topic}</span>
                <Status slot={s} />
              </span>
              <small>{s.question?.title?.trim() || s.question?.prompt || s.error || s.angle}</small>
            </span>
          </button>)}
        </div>
        <Pager page={page} count={list.length} set={n => choose(list[n * 10].id)} disabled={!!editing || !!busy} />
      </aside>
      {editing || slot.suggestion ? <div className="wf-edit-panel" key={slot.id}>
        {slot.suggestion ? <CompareSuggestion session={session} slot={slot} number={number} /> :
          editing === "manual" ? <ManualEdit session={session} slot={slot} number={number} close={() => edit(undefined)} /> :
          <AIEdit session={session} slot={slot} number={number} close={() => edit(undefined)}
            prompt={revision} setPrompt={setRevision} citation={editor} />}
      </div> : <section className="wf-scroll" key={slot.id + slot.version}>
        <div className="wf-editor">
          <ReadQuestion session={session} job={job} slot={slot} select={choose} list={list}
            edit={mode => { choose(slot.id); setRevision({ text: "", refs: [] }); edit(mode); }} />
        </div>
      </section>}
      {slot.question && <CoursewareRail slot={slot} materialId={job.material_id}
        citation={slot.status === "review" && !slot.suggestion && editing !== "manual" ? editor : undefined}
        batch={job.refs} writing={editing === "ai" ? revision.refs : undefined} />}
    </div>
    {!editing && !slot.suggestion && <DialogFooter className="wf-footer">
      {!active && (missing.length > 0 || failed.length > 0) &&
        <Button variant="ghost" disabled={!!busy} onClick={() => go("compose")}>
          <ArrowLeft />{missing.length ? "继续生成 " + missing.length + " 题" : "调整命题要求"}
        </Button>}
      <div className="wf-summary">
        {active && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void action("stop", [])}>
          <Square />停止{operation}
        </Button>}
        {failed.length > 0 && !active && <Button size="sm" variant="outline" disabled={!!busy}
          onClick={() => void action("retry", failed)}><RotateCcw />重试 {failed.length} 题</Button>}
        {flagged.length > 0 && !active && <Button size="sm" variant="outline" disabled={!!busy}
          onClick={() => { filter(false); void action("regenerate", flagged); }}>
          <RotateCcw />重出 {flagged.length} 道疑似重复题
        </Button>}
        {!active && pending > 0 && !failed.length && !missing.length && !individual && <span>{pending} 题留在待审核</span>}
      </div>
      <Button variant="ghost" disabled={!!busy} onClick={() => suspend(true)}>{active ? "转入后台" : "暂存退出"}</Button>
      {readyToReturn && <Button variant={job.status === "done" ? "default" : "outline"} disabled={!!busy}
        onClick={complete}>{lesson ? "将已入库题目插入课件" : "使用已入库题目"}</Button>}
      {slot.status === "review" && <Button variant="outline" disabled={!!busy || !canCheck(slot)} onClick={() => void check()}>
        {slot.checked && !slot.blocked_reason ? <><Undo2 />撤销通过</> :
          slot.ai_review?.status === "attention" ? "已核对，通过本题" : <>通过本题{eligible.length > 1 && <ArrowRight />}</>}
      </Button>}
      {!!job.review && <div className="inline-flex">
        <Button disabled={!selected.length || !!busy} onClick={() => ask(selected)}
          className={selected.length < eligible.length ? "rounded-r-none" : ""}>
          <Check />{lesson ? "通过并插入课件" : individual ? "入库已通过的题" : eligible.length === job.total ? "整批通过并入库" : "批量通过并入库"}
          {selected.length ? " · " + selected.length + " 题" : ""}
        </Button>
        {selected.length < eligible.length && <DropdownMenu>
          <DropdownMenuTrigger render={<Button aria-label="更多入库方式" className="rounded-l-none border-l border-background/30 px-2" />}>
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => ask(eligible)}>批量通过并入库 · {eligible.length} 题</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>}
    </DialogFooter>}
    {approval && <Confirm title={lesson ? "通过并插入课件？" : "确认通过并入库？"} busy={!!busy}
      label={lesson ? "确认插入" : "确认入库"} cancel={() => ask(undefined)} onConfirm={async () => {
        const result = await action("approve", approval);
        ask(undefined);
        if (result) {
          choose(undefined);
          filter(false);
          setIndividual(result.slots.some(s => s.checked && canApprove(s)));
        }
      }}>
      将 {approval.length} 道题加入题库。
      {lesson ? "新题将按配题计划插入课件。" : activity ? "活动仍需单独确认发布。" : ""}
      {job.total > job.approved + approval.length && "其余题目可在待处理中继续查看。"}
    </Confirm>}
  </>;
}
