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
import { Progress, SlotHeading } from "./generate";
import { PromptPane } from "./prompt-pane";
import { Pager, QuestionNotices, QuestionView, StoredQuestion } from "./question";
import { AIEdit, CompareSuggestion, ManualEdit, SlideLink } from "./question-revision";
import type { Workflow } from "./use-workflow";

interface Props { session: Workflow; job: AuthoringJob }
type Mode = "ai" | "manual" | "replace";

function draftPrompt(slot: AuthoringSlot, mode: Mode): Prompt {
  if (mode === "replace") return { text: "", refs: [] };
  const refs = slot.revision_refs ?? [];
  return { refs, text: refs.map((_, i) => "[引用" + (i + 1) + "] ").join("") };
}

function retryLabel(slot: AuthoringSlot) {
  const n = Math.max(1, (slot.attempts ?? 1) - (slot.status === "running" ? 1 : 0));
  return slot.status === "queued" ? "等待第 " + n + " 次重试" : "第 " + n + " 次重试中";
}

const labels = {
  approved: "已入库", pending: "尚未生成", queued: "排队中", running: "生成与验题中",
  cancelled: "已停止", failed: "生成失败", review: "待审核",
};

function Status({ slot }: { slot: AuthoringSlot }) {
  if (slot.retrying) return <span className="wf-meta ml-auto shrink-0">{retryLabel(slot)}</span>;
  if (slot.reviewing) return <span className="wf-meta ml-auto shrink-0">复审中</span>;
  if (slot.revising) return <span className="wf-meta ml-auto shrink-0">{slot.replacement ? "换题中" : "改题中"}</span>;
  if (slot.suggestion) return <span className="wf-meta ml-auto shrink-0">{slot.replacement ? "待替换" : "修改建议"}</span>;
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
  const text = slot.status !== "review" ? labels[slot.status] : slot.skipped ? "暂留" : "";
  return text ? <span className="wf-meta ml-auto shrink-0">{text}</span> : null;
}

function ReadQuestion({ session, job, slot, select, list, edit }: Props & {
  slot: AuthoringSlot; list: AuthoringSlot[]; select: (id: string) => void; edit: (value: Mode) => void;
}) {
  const [details, toggle] = useState(false);
  const [compare, show] = useState(false);
  const { action, busy, courseId } = session;
  const previous = slot.revising && slot.suggestion;
  const q = previous || slot.question;
  const checks = (previous && slot.suggestion_checks) || slot;
  const index = list.indexOf(slot);
  const number = job.slots.indexOf(slot) + 1;
  const review = slot.status === "review";
  const lesson = job.origin === "lesson";
  const basic = ["single_choice", "multiple_choice", "boolean", "fill"].includes(slot.kind);
  if (!q || (!review && slot.status !== "approved" && !slot.reviewing && !slot.revising)) {
    if (slot.retrying) return <section className="wf-progress">
      <h2 role="status">第 {number} 题 · {retryLabel(slot)}</h2>
      <p>{slot.topic} · {questionKindMeta(slot.coding_type ?? slot.kind).label}</p>
      <p className="wf-meta">系统会自动重试，可先审核其他题目。</p>
      <Button variant="outline" disabled={!!busy} onClick={() => void action("cancel", [slot])}>
        <Square />停止本题
      </Button>
    </section>;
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
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => edit("replace")}>
          <RotateCcw />换一道
        </Button>
      </div> : slot.revising ? <span className="wf-meta ml-auto" role="status">
        <Sparkles />{slot.retrying ? retryLabel(slot) : slot.replacement ? "正在生成新题并验题" : "正在改题并重新验题"}
        <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void action("cancel", [slot])}>停止本题</Button>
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
    <QuestionNotices slot={checks} />
    <QuestionView question={q} blocked={!!checks.blocked_reason} disputed={checks.ai_review?.status === "attention" && !slot.checked} meta={<>
      {[previous ? "上一稿" : slot.revising && "原题", typeof difficulty === "string" && difficulty, slot.topic].filter(Boolean).join(" · ")}
      <SlideLink question={q} />
      <Verification checks={checks} question={q} busy={!!busy} reviewing={slot.reviewing}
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
  const [template, setTemplate] = useState<string>();
  const [filter, setFilter] = useState("");
  const [individual, setIndividual] = useState(() => job.slots.some(s => s.checked && canApprove(s)));
  const [approval, ask] = useState<AuthoringSlot[]>();
  const slots = job.slots;
  const running = slots.filter(s => s.status === "queued" || s.status === "running");
  const operation = running.length && running.every(s => s.reviewing) ? "复审" :
    running.length && running.every(s => s.replacement) ? "换题" :
    running.length && running.every(s => s.revising) ? "改题" : "生成";
  const flagged = slots.filter(slot => slot.status === "review" && slot.duplicate && !slot.suggestion);
  const failed = slots.filter(slot => slot.status === "failed" || slot.status === "cancelled");
  const missing = slots.filter(slot => slot.status === "pending");
  const eligible = slots.filter(canApprove);
  const passed = eligible.filter(slot => slot.checked);
  const selected = individual || passed.length ? passed : eligible;
  const drafts = slots.filter(s => s.status === "review" && s.suggestion);
  const problems = slots.filter(s => s.status === "review" && !s.suggestion && !s.duplicate && !s.skipped &&
    (s.error || s.blocked_reason || (s.ai_review?.status === "attention" && !s.checked)));
  const filters = [
    { name: "重试中", rows: running.filter(s => s.retrying) },
    { name: "未完成", rows: failed, warning: true },
    { name: "需处理", rows: problems, warning: true },
    { name: "疑似重复", rows: flagged, warning: true },
    { name: "修改稿", rows: drafts },
  ].filter(f => f.rows.length > 0);
  const selectedFilter = filters.find(f => f.name === filter);
  const mainFilter = selectedFilter ?? filters.find(f => f.warning) ?? filters[0];
  function changeFilter(next: string) {
    choose(undefined);
    setFilter(next);
  }
  const list = selectedFilter?.rows ?? slots;
  const slot = list.find(s => s.id === id) ?? list.find(s => s.status === "review" && !!s.suggestion)
    ?? list.find(s => s.status === "review" && (!s.checked || s.blocked_reason) && !s.skipped)
    ?? list.find(s => s.status === "review") ?? list.find(s => s.status !== "approved") ?? list[0];
  function begin(mode: Mode) {
    choose(slot.id);
    setFilter("");
    setRevision(draftPrompt(slot, mode));
    setTemplate(undefined);
    edit(mode);
  }
  const writing = editing === "ai" || editing === "replace";
  const inherited = slot ? draftPrompt(slot, "ai") : { text: "", refs: [] };
  const editor = usePageCitation(writing ? revision : inherited, !!busy, editing === "replace" ? 500 : 1500, ref => {
    choose(slot.id);
    setFilter("");
    const refs = [...inherited.refs, ref];
    setRevision({ text: inherited.text + "[引用" + refs.length + "] ", refs });
    edit("ai");
  });
  if (!slot) return null;
  const comparing = !!slot.suggestion && slot.status === "review";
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
        <div className="wf-pad qr-summary">
          <div className="wf-line">
            <h3>{lesson ? "随堂练习" : "本次题目"}</h3>
            <span className="wf-meta">{job.total} 题</span>
            <div className="ml-auto"><VerificationSummary slots={slots} /></div>
          </div>
          <div className="wf-line">
            <span className="wf-meta" aria-live="polite">
              {active ? operation + "中 " + running.length + " 题" : passed.length ? "已通过 " + passed.length + " 题" :
                job.approved ? "已入库 " + job.approved + " 题" : "可审 " + job.review + " 题"}
            </span>
            {mainFilter && <div className="qr-filters" role="group" aria-label="按题目状态筛选">
              <button type="button" disabled={!!busy || !!editing} data-warning={mainFilter.warning}
                aria-pressed={!!selectedFilter} title={selectedFilter ? "查看全部题目" : "只看" + mainFilter.name}
                onClick={() => changeFilter(selectedFilter ? "" : mainFilter.name)}>
                {mainFilter.name} {mainFilter.rows.length}
                {selectedFilter && <span aria-hidden> ×</span>}
              </button>
              {filters.length > 1 && <DropdownMenu>
                <DropdownMenuTrigger disabled={!!busy || !!editing} aria-label="切换题目状态">
                  更多状态 <ChevronDown size={13} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {[{name: "", rows: slots}, ...filters].map(({name, rows}) =>
                    <DropdownMenuItem key={name} onClick={() => changeFilter(name)}>
                      <span className="size-4">{(selectedFilter?.name ?? "") === name && <Check/>}</span>
                      {name || "全部题目"} <span className="ml-auto tabular-nums">{rows.length}</span>
                    </DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>}
            </div>}
          </div>
          {active && operation === "生成" && <progress value={job.completed + job.failed} max={job.total} aria-label="生成进度" />}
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
              <small>{s.suggestion?.title?.trim() || s.question?.title?.trim() || s.question?.prompt || s.error || s.angle}</small>
            </span>
          </button>)}
        </div>
        <Pager page={page} count={list.length} set={n => choose(list[n * 10].id)} disabled={!!editing || !!busy} />
      </aside>
      {editing || comparing ? <div className="wf-edit-panel" key={slot.id}>
        {!editing ? <CompareSuggestion session={session} slot={slot} number={number} edit={begin} /> :
          editing === "manual" ? <ManualEdit session={session} slot={slot} number={number} close={() => edit(undefined)} /> :
          editing === "replace" ? <section className="wf-scroll">
            <div className="wf-editor">
              <SlotHeading slot={slot} index={number - 1} plan={job} />
              <PromptPane slot={slot} value={revision} change={setRevision} original={template}
                remember={setTemplate} disabled={!!busy} citation={editor} difficulty={job.difficulty}
                regenerate={{ cancel: () => edit(undefined), send: async value => {
                  if (await action("replace", [slot], { note: value.text, refs: value.refs })) edit(undefined);
                } }} />
            </div>
          </section> : <AIEdit session={session} slot={slot} number={number} close={() => edit(undefined)}
            prompt={revision} setPrompt={setRevision} citation={editor} />}
      </div> : <section className="wf-scroll" key={slot.id + slot.version}>
        <div className="wf-editor">
          <ReadQuestion session={session} job={job} slot={slot} select={choose} list={list} edit={begin} />
        </div>
      </section>}
      {slot.question && <CoursewareRail slot={editing === "replace"
        ? { ...slot, question: null, suggestion: null, evidence_pages: [], refs: [], revision_refs: [] } : slot}
        materialId={job.material_id} citation={slot.status === "review" && editing !== "manual" ? editor : undefined}
        batch={job.refs} writing={writing ? revision.refs : slot.revision_refs} />}
    </div>
    {!editing && !comparing && <DialogFooter className="wf-footer">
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
          onClick={() => { setFilter(""); void action("regenerate", flagged); }}>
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
          setFilter("");
          setIndividual(result.slots.some(s => s.checked && canApprove(s)));
        }
      }}>
      将 {approval.length} 道题加入题库。
      {lesson ? "新题将按配题计划插入课件。" : activity ? "活动仍需单独确认发布。" : ""}
      {job.total > job.approved + approval.length && "其余题目可在待处理中继续查看。"}
    </Confirm>}
  </>;
}
