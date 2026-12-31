import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight,
  Columns2, Pencil, RotateCcw, Sparkles, Square, TriangleAlert, Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ErrorNotice } from "@/components/common";
import { QTypeTag } from "@/features/assessments/studio-v2-shared";
import type { AuthoringJob, AuthoringSlot, AuthoringSlotInput } from "@/lib/authoring-api";
import { Confirm } from "./confirm";
import { hasMissing, SourceText, usePageCitation, type Prompt } from "./composer";
import { CoursewareRail } from "./courseware-preview";
import { canApprove, canCheck, canGenerate, difficultyLabels, requirementsFor } from "./plan";
import { Verification } from "./verification";
import { RequirementsPane, SlotHeading } from "./generate";
import { useSources } from "./sources";
import { useQuestionList, type QuestionList } from "./use-question-list";
import { generating, QuestionOutline, useQuestionArrival, WorkingLabel } from "./question-motion";
import { WorkList } from "./work-list";
import { PromptPane } from "./prompt-pane";
import { QuestionNotices, QuestionView, StoredQuestion } from "./question";
import { AIEdit, CompareSuggestion, ManualEdit, SlideLink } from "./question-revision";
import type { Workflow } from "./use-workflow";

interface Props { session: Workflow; job: AuthoringJob }
type Mode = "ai" | "manual" | "replace";

function draftPrompt(slot: AuthoringSlot, mode: Mode): Prompt {
  if (mode === "replace") return { text: "", refs: [] };
  const refs = slot.revision_refs ?? [];
  return { refs, text: refs.map((_, i) => "[引用" + (i + 1) + "] ").join("") };
}

function ReadQuestion({ session, job, slot, questions, edit, request }: Props & {
  slot: AuthoringSlot; questions: QuestionList; edit: (value: Mode) => void;
  request: Prompt;
}) {
  const [details, toggle] = useState(false);
  const [compare, show] = useState(false);
  const { action, busy, courseId } = session;
  const previous = slot.revising && slot.suggestion;
  const q = previous || slot.question;
  const checks = (previous && slot.suggestion_checks) || slot;
  const { list, select, ready, pending, all } = questions;
  const index = list.findIndex(s => s.id === slot.id);
  const rules = requirementsFor(job, slot);
  const number = job.slots.indexOf(slot) + 1;
  const review = slot.status === "review";
  const lesson = job.origin === "lesson";
  const basic = ["single_choice", "multiple_choice", "boolean", "fill"].includes(slot.kind);
  const writing = generating(slot);
  const next = ready[0] ?? pending[0];
  const difficulty = q?.source?.difficulty;
  if (!q && !writing) return <ErrorNotice message={slot.error || "题目内容暂不可用"} />;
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
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => edit("replace")}>
          <RotateCcw />换一道
        </Button>
      </div> : writing || slot.revising ? <span className="wf-line ml-auto">
        <WorkingLabel slot={slot} />
        <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void action("cancel", [slot])}><Square />停止本题</Button>
      </span> : slot.reviewing ? <Button variant="outline" size="sm" className="ml-auto" disabled={!!busy}
        onClick={() => void action("cancel", [slot])}>停止复审</Button> :
        <span className="wf-meta ml-auto"><Check />已入库</span>}
    </div>
    {slot.revising && request.text && <div className="wf-edit-request">
      <Sparkles size={15} aria-hidden /><span><SourceText text={request.text} refs={request.refs} /></span>
    </div>}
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
    {writing ? <>
      <div className="wf-line flex-wrap">
        <QTypeTag kind={slot.coding_type ?? slot.kind} />
        <span className="wf-meta">{difficultyLabels[rules.difficulty]} · {slot.topic}</span>
      </div>
      <QuestionOutline kind={slot.kind} />
      {next && <div><Button variant="outline" size="sm" disabled={!!busy} onClick={() => select(next.id)}>
        {ready.length ? "审核" : "去设置"}第 {all.findIndex(s => s.id === next.id) + 1} 题<ArrowRight />
      </Button></div>}
    </> : q && <>
      <QuestionNotices slot={checks} />
      <QuestionView question={q} sweeping={!!slot.revising} blocked={!!checks.blocked_reason}
        disputed={checks.ai_review?.status === "attention" && !slot.checked} meta={<>
          {[previous ? "上一稿" : slot.revising && "原题", typeof difficulty === "string" && difficulty, slot.topic].filter(Boolean).join(" · ")}
          <SlideLink question={q} />
          <Verification checks={checks} question={q} busy={!!busy} reviewing={slot.reviewing}
            onReview={review && (basic || slot.kind === "code_compare") ? () => { select(slot.id); void action("ai_review", [slot]); } : undefined} />
        </>} />
    </>}
    {!(writing && slot.replacement) && <div className="wf-notes">
      <div className="min-w-0 flex-1">
        <Button variant="ghost" size="sm" aria-expanded={details} className="-ml-2.5" onClick={() => toggle(!details)}>
          <BookOpen />命题要求与课件<ChevronDown className={details ? "rotate-180" : ""} />
        </Button>
        {details && <>
          <p className="whitespace-pre-wrap"><SourceText text={rules.requirements} refs={rules.refs} /></p>
          {slot.note && <p className="whitespace-pre-wrap"><strong className="mr-2">本题补充</strong><SourceText text={slot.note} refs={slot.refs} /></p>}
          {slot.angle && <p><strong className="mr-2">考查角度</strong>{slot.angle}</p>}
          {slot.after_page_no && <p>课件第 {slot.after_page_no} 页后</p>}
        </>}
      </div>
      {review && <label>
        <Checkbox checked={slot.skipped} disabled={!!busy} onCheckedChange={next => void action(next ? "skip" : "unskip", [slot])} />
        {lesson ? "这题先不插入" : "这题先不入库"}
      </label>}
    </div>}
  </>;
}

function QuestionPane({ session, job, slot, questions, editing, edit }: Props & {
  slot: AuthoringSlot; questions: QuestionList; editing?: Mode; edit: (mode?: Mode) => void;
}) {
  const { busy, action } = session;
  const { select } = questions;
  const panel = useQuestionArrival(slot);
  const [revision, setRevision] = useState<Prompt>({ text: "", refs: [] });
  const [template, setTemplate] = useState<string>();
  const rules = requirementsFor(job, slot);
  const number = job.slots.indexOf(slot) + 1;
  const comparing = !!slot.suggestion && slot.status === "review";
  function begin(mode: Mode) {
    select(slot.id);
    setRevision(draftPrompt(slot, mode));
    setTemplate(undefined);
    edit(mode);
  }
  const writing = editing === "ai" || editing === "replace";
  const inherited = draftPrompt(slot, "ai");
  const editor = usePageCitation(writing ? revision : inherited, !!busy, editing === "replace" ? 500 : 1500, ref => {
    select(slot.id);
    const refs = [...inherited.refs, ref];
    setRevision({ text: inherited.text + "[引用" + refs.length + "] ", refs });
    edit("ai");
  });
  return <>
    {editing || comparing ? <div ref={panel} className="wf-edit-panel" key={slot.id}>
      {!editing ? <CompareSuggestion session={session} slot={slot} number={number} edit={begin} /> :
        editing === "manual" ? <ManualEdit session={session} slot={slot} number={number} close={() => edit(undefined)} /> :
        editing === "replace" ? <section className="wf-scroll">
          <div className="wf-editor">
            <SlotHeading slot={slot} index={number - 1} plan={rules} />
            <PromptPane slot={slot} value={revision} change={setRevision} original={template}
              remember={setTemplate} disabled={!!busy} citation={editor} difficulty={rules.difficulty}
              regenerate={{ cancel: () => edit(undefined), send: async value => {
                if (await action("replace", [slot], { note: value.text, refs: value.refs })) edit(undefined);
              } }} />
          </div>
        </section> : <AIEdit session={session} slot={slot} number={number} close={() => edit(undefined)}
          prompt={revision} setPrompt={setRevision} citation={editor} />}
    </div> : <section className="wf-scroll" key={slot.id + slot.version}>
      <div className="wf-editor" ref={panel}>
        <ReadQuestion session={session} job={job} slot={slot} questions={questions} edit={begin} request={revision} />
      </div>
    </section>}
    <CoursewareRail slot={editing === "replace" || (generating(slot) && slot.replacement)
      ? { ...slot, question: null, suggestion: null, evidence_pages: [], refs: [], revision_refs: [] } : slot}
      materialId={job.material_id} citation={slot.status === "review" && editing !== "manual" ? editor : undefined}
      batch={rules.refs} writing={writing ? revision.refs : slot.revision_refs} />
  </>;
}

function missingCitation(input: AuthoringSlotInput) {
  return hasMissing({ text: input.note ?? "", refs: input.refs ?? [] });
}

export function Review({ session, job }: { session: Workflow; job?: AuthoringJob }) {
  const { active, action, busy, complete, replan, suspend, sheet, plan, change, dirty, generate } = session;
  const { preferred, templates, ready } = useSources();
  const questions = useQuestionList(plan.slots, job);
  const { list, current, slot, pending, failed, running, passed, flagged, eligible, select, advance } = questions;
  const [editing, edit] = useState<Mode>();
  const [originals, mark] = useState<Record<string, string>>({});
  const [individual, setIndividual] = useState(() => passed.length > 0);
  const [approval, ask] = useState<AuthoringSlot[]>();
  const [stopping, stop] = useState(false);
  const initialized = useRef(false);

  useEffect(() => {
    if (!ready || initialized.current) return;
    initialized.current = true;
    if (job || dirty || !preferred) return;
    const template = templates.find(t => t.id === preferred);
    if (template) change({ ...plan, requirements: template.text, refs: [] });
  }, [ready, preferred, templates, job, dirty, plan, change]);

  const lesson = sheet.entry.type === "lesson";
  const activity = sheet.entry.type === "activity";
  const canReplan = !job || (job.status === "draft" && !job.approved);
  const readyToReturn = job && !active && job.approved > 0 && (activity || lesson);
  const selected = individual || passed.length ? passed : eligible;
  const composing = canGenerate(slot);
  const comparing = !!slot?.suggestion && slot.status === "review";
  const key = current?.id ?? "batch";
  const validBatch = !!plan.requirements.trim() && !hasMissing({ text: plan.requirements, refs: plan.refs ?? [] });
  const canStart = (input: AuthoringSlotInput) => validBatch && !missingCitation(input);
  const missing = pending.find(missingCitation);
  const started = pending.length < plan.slots.length;
  const singleFirst = !!slot && canCheck(slot) && !slot.checked && (active || !!pending.length || !!failed.length);
  const showStopAll = active && (running.length > 1 || running[0]?.id !== slot?.id);

  async function start(input: AuthoringSlotInput) {
    if (!canStart(input)) return;
    const next = await generate([input.id]);
    if (next && !current) select(input.id);
  }

  async function check(item: AuthoringSlot) {
    const next = await action(item.checked ? "uncheck" : "check", [item]);
    if (!next) return;
    setIndividual(true);
    if (!item.checked) advance(next);
  }

  return <>
    <div className={composing ? "wf-grid wf-generate" : "wf-grid wf-review"}>
      <WorkList questions={questions} disabled={!!editing || !!busy} lesson={lesson}
        canStart={canStart} start={input => void start(input)} />
      {job && slot && !composing
        ? <QuestionPane key={slot.id} session={session} job={job} questions={questions}
            slot={slot} editing={editing} edit={edit} />
        : <RequirementsPane key={key} session={session} current={current} slot={slot} list={list}
            original={originals[key]} remember={tpl => mark(prev => ({ ...prev, [key]: tpl }))}
            choose={select} started={started} missing={missing ? plan.slots.indexOf(missing) + 1 : 0} />}
    </div>
    {!editing && !comparing && <DialogFooter className="wf-footer">
      {canReplan && <Button variant="ghost" disabled={!!busy} onClick={replan}><ArrowLeft />上一步</Button>}
      <div className="wf-summary">
        {showStopAll && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => stop(true)}>
          <Square />停止全部 · {running.length} 题
        </Button>}
        {failed.length > 0 && (!current || failed.length > 1 || !composing) &&
          <Button size="sm" variant="outline" disabled={!!busy || !failed.every(canStart)}
            onClick={() => void action("retry", failed)}><RotateCcw />重试 {failed.length} 题</Button>}
        {flagged.length > 0 && !composing && <Button size="sm" variant="outline" disabled={!!busy}
          onClick={() => void action("regenerate", flagged)}>
          <RotateCcw />重出 {flagged.length} 道疑似重复题
        </Button>}
        {!active && !flagged.length && !failed.length && started && pending.length > 0 &&
          <span>还有 {pending.length} 题未生成</span>}
      </div>
      <Button variant="ghost" disabled={!!busy} onClick={() => suspend(true)}>{active ? "转入后台" : "暂存退出"}</Button>
      {readyToReturn && <Button variant={job.status === "done" ? "default" : "outline"} disabled={!!busy || dirty}
        onClick={complete}>{lesson ? "将已入库题目插入课件" : "使用已入库题目"}</Button>}
      {!!job?.review && (slot?.status === "review" || passed.length > 0) &&
        <div className={singleFirst || composing ? "inline-flex" : "inline-flex order-last"}>
        <Button disabled={!selected.length || !!busy} onClick={() => ask(selected)}
          variant={composing || singleFirst ? "outline" : "default"} className={selected.length < eligible.length ? "rounded-r-none" : ""}>
          <Check />{lesson ? "通过并插入课件" : individual || passed.length ? "入库已通过的题" :
            eligible.length === job.total ? "整批通过并入库" : "批量通过并入库"}
          {selected.length ? " · " + selected.length + " 题" : ""}
        </Button>
        {selected.length < eligible.length && <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant={composing || singleFirst ? "outline" : "default"}
            disabled={!!busy} aria-label="更多入库方式" className="rounded-l-none px-2" />}>
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => ask(eligible)}>批量通过并入库 · {eligible.length} 题</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>}
      {slot?.status === "review" && <Button variant={singleFirst ? "default" : "outline"}
        disabled={!!busy || !canCheck(slot)} onClick={() => void check(slot)}>
        {slot.checked && !slot.blocked_reason ? <><Undo2 />撤销通过</> :
          slot.ai_review?.status === "attention" ? "已核对，通过本题" : <>通过本题{(eligible.length > 1 || pending.length > 0) && <ArrowRight />}</>}
      </Button>}
      {composing && (current ? <Button disabled={!!busy || !canStart(current)} onClick={() => void start(current)}>
        {slot?.status === "failed" || slot?.status === "cancelled" ? <><RotateCcw />重试本题</> : <><Sparkles />生成本题</>}
      </Button> : !!pending.length && <>
        {pending.length > 1 && <Button variant="outline" disabled={!!busy || !canStart(pending[0])}
          onClick={() => void start(pending[0])}>先生成 1 题</Button>}
        <Button disabled={!!busy || !validBatch || !!missing} onClick={async () => {
          if (await generate(pending.map(s => s.id))) select(pending[0].id);
        }}><Sparkles />生成{started ? "剩余" : "全部"} {pending.length} 题</Button>
      </>)}
    </DialogFooter>}
    {stopping && <Confirm title="停止全部处理中的题目？" label="停止全部" busy={!!busy}
      cancel={() => stop(false)} onConfirm={async () => {
        await action("stop", []);
        stop(false);
      }}>已生成的题目和审核进度会保留。要单独停止一道题，请在左侧选中它。</Confirm>}
    {job && approval && <Confirm title={lesson ? "通过并插入课件？" : "确认通过并入库？"} busy={!!busy}
      label={lesson ? "确认插入" : "确认入库"} cancel={() => ask(undefined)} onConfirm={async () => {
        const result = await action("approve", approval);
        ask(undefined);
        if (result) {
          if (approval.some(s => s.id === current?.id)) advance(result);
          setIndividual(result.slots.some(s => s.checked && canApprove(s)));
        }
      }}>
      将 {approval.length} 道题加入题库。
      {lesson ? "新题将按配题计划插入课件。" : activity ? "活动仍需单独确认发布。" : ""}
      {job.total > job.approved + approval.length && "其余题目可在待处理中继续查看。"}
    </Confirm>}
  </>;
}
