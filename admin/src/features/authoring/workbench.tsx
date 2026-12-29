import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, LoaderCircle, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { ErrorNotice } from "@/components/common";
import { ActivityWizardModal } from "@/features/assessments/activity-wizard-modal";
import { AuthoringContext, useAuthoringFlow, type AuthoringPlan } from "@/features/assessments/authoring-flow";
import { questionKindMeta } from "@/features/assessments/studio-v2-shared";
import { authoringApi, type AuthoringJob } from "@/lib/authoring-api";
import { errorMessage } from "@/lib/api";
import { BankPlan } from "./bank";
import { LessonPlan } from "./lesson";
import { Confirm } from "./confirm";
import { Generate } from "./generate";
import { Review } from "./review";
import { SourceProvider } from "./sources";
import { Pager, StoredQuestion } from "./question";
import { approvedMap, restoreSheet, type Sheet } from "./plan";
import type { Launch } from "./provider";
import { useWorkflow, type Workflow, type WorkProps } from "./use-workflow";
import "./fixed-plan.css";
import "./draw-plan.css";

const Runtime = createContext<Workflow | null>(null);
const useRuntime = () => {
  const session = useContext(Runtime);
  if (!session) throw new Error("出题任务尚未打开");
  return session;
};

export default function Workbench({ launch, ...props }: WorkProps & { launch: Launch }) {
  const [data, setData] = useState<AuthoringJob>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const jobId = "jobId" in launch ? launch.jobId : "";
  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    authoringApi.detail(props.courseId, jobId, controller.signal).then(job => {
      if (controller.signal.aborted) return;
      if (job.status === "cancelled") setError("这次出题已结束。");
      else setData(job);
    }).catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); });
    return () => controller.abort();
  }, [jobId, props.courseId, attempt]);

  if ("entry" in launch) return <Workspace {...props} initial={{ entry: launch.entry }} />;
  if (data) return <Workspace {...props} initial={restoreSheet(data)} restored={data} />;
  return <Dialog open onOpenChange={open => !open && props.close()}>
    <DialogContent>
      <DialogTitle>打开出题任务</DialogTitle>
      <DialogDescription>{error || "正在读取命题要求和审核进度…"}</DialogDescription>
      {error && <DialogFooter>
        <Button variant="outline" onClick={props.close}>关闭</Button>
        <Button onClick={() => { setError(""); retry(x => x + 1); }}>重试</Button>
      </DialogFooter>}
    </DialogContent>
  </Dialog>;
}

function Workspace({ initial, restored, ...props }: WorkProps & { initial: Sheet; restored?: AuthoringJob }) {
  const flow = useAuthoringFlow()!;
  const session = useWorkflow(props, initial, restored);
  const { sheet, job, step, version, initialMode, prepare, switchMode, saved, suspend } = session;
  const { entry, assembly } = sheet;
  const activity = entry.type === "activity" ? entry : null;
  const planProps = {
    courseId: props.courseId, initial: sheet.selection?.initial, busy: !!session.busy,
    onClose: () => suspend(), onNext: session.next,
  };
  return <Runtime.Provider value={session}>
    <SourceProvider courseId={props.courseId} viewerId={props.viewerId} sheet={sheet} enabled={step === "compose" || step === "review"}>
      {activity ? (
        <AuthoringContext.Provider value={{
          ...flow, instanceKey: "assembly-" + version, initialMode, initial: assembly, heading: assembly ?? session.heading,
          prepare, switchMode, Frame: ActivityFrame, DrawQuestion, newActivityId: activity.newId,
        }}>
          <ActivityWizardModal open courseId={props.courseId} chapterId={activity.chapterId}
            initialKind={activity.kind} editing={activity.editing}
            onOpenChange={open => !open && suspend()} onSaved={() => void saved()} />
        </AuthoringContext.Provider>
      ) : (
        <Dialog open onOpenChange={open => !open && suspend()}>
          <DialogContent data-authoring="steps" className="flex flex-col gap-0 overflow-hidden p-0">
            <div className="wf-aux-head">
              <DialogTitle>{entry.type === "lesson"
                ? entry.draft ? "本页出题" : "按知识点推荐随堂练习"
                : "智能题库"}</DialogTitle>
              {job && <span className="wf-meta truncate">{job.title}</span>}
            </div>
            <DialogDescription className="sr-only">配题、设置命题要求，生成并审核题目。</DialogDescription>
            <Frame>
              {entry.type === "bank" ? <BankPlan {...planProps} pointId={entry.pointId}
                chapterId={entry.chapterId} kind={entry.kind} /> :
                entry.type === "lesson" && <LessonPlan {...planProps} pageNo={entry.pageNo}
                  materialId={entry.materialId} draft={entry.draft} />}
            </Frame>
          </DialogContent>
        </Dialog>
      )}
    </SourceProvider>
  </Runtime.Provider>;
}

function DrawQuestion(props: { id: string; showAnswers: boolean }) {
  const { courseId } = useRuntime();
  return <StoredQuestion {...props} courseId={courseId} />;
}

function ActivityFrame({ plan, children }: { plan: AuthoringPlan; children: ReactNode }) {
  const { live } = useRuntime();
  useLayoutEffect(() => {
    live.current = plan;
    return () => { live.current = null; };
  }, [live, plan]);
  return <Frame assembly={plan}>{children}</Frame>;
}

function StepBar() {
  const { step, busy, job, replan, go, dirty } = useRuntime();
  const current = step === "plan" ? 0 : step === "compose" ? 1 : 2;
  const allowPlan = !job || job.status === "done" || (job.status === "draft" && !job.approved);
  const allowCompose = step === "review" && job?.slots.some(s => ["pending", "failed", "cancelled"].includes(s.status));
  return <nav className="wf-steps" aria-label="命题步骤">
    <div className="wf-line">
      {["配题", "生成题目", "审题与改题"].map((label, index) => {
        const complete = index < current;
        return <div className="wf-line" key={label}>
          {index > 0 && <i className="wf-connector" />}
          <button type="button" aria-current={index === current ? "step" : undefined}
            disabled={!!busy || !complete || !(index === 0 ? allowPlan : allowCompose)}
            onClick={() => index === 0 ? replan() : go("compose")}>
            <span>{complete ? <Check size={14} /> : index + 1}</span>{label}
          </button>
        </div>;
      })}
    </div>
    <span className="wf-meta">
      {busy === "autosave" ? "正在保存…" : dirty ? "有未保存的修改" : job ? "已保存" : null}
    </span>
  </nav>;
}

function Frame({ assembly, children }: { assembly?: AuthoringPlan; children: ReactNode }) {
  const session = useRuntime();
  const { step, job, error, pollError, clearError, busy, suspend, go, recovery, askRecovery, recover } = session;
  const available = assembly?.ready && !assembly.busy && !busy;
  const state = assembly?.state;
  const showError = error || pollError || (step === "final" ? assembly?.error : "");
  return <>
    <StepBar />
    {showError && <div className="wf-line shrink-0 px-4 pt-2">
      <div className="min-w-0 flex-1"><ErrorNotice message={showError} /></div>
      {!!error && job && <Button size="sm" variant="outline" disabled={!!busy}
        onClick={() => askRecovery("reload")}>重新读取任务</Button>}
      {error && <Button size="icon-sm" variant="ghost" aria-label="关闭提示" onClick={clearError}><X /></Button>}
    </div>}
    {recovery && <Confirm title={recovery === "exit" ? "放弃未保存的修改并退出？" : "重新读取任务？"}
      label={recovery === "exit" ? "放弃修改并退出" : "重新读取"} busy={!!busy}
      cancel={() => askRecovery(undefined)} onConfirm={recover}>
      未保存的修改将丢失。已保存的进度和已入库的题目会保留。
    </Confirm>}
    {step === "plan" ? assembly && state ? <>
      <div className="wf-plan">{children}</div>
      <DialogFooter className="wf-footer">
        <Button variant="ghost" disabled={!!busy || assembly.busy}
          onClick={() => suspend(true)}>{assembly.ready ? "暂存退出" : "取消"}</Button>
        {available && assembly.gaps > 0 && assembly.publishable &&
          (state.mode === "goals" || state.selected.length > 0) &&
          <Button variant="outline" onClick={() => go("final")}>
            {state.mode === "goals" ? "只用现有题目" : "只用已选的 " + state.selected.length + " 题"}
          </Button>}
        {available && !assembly.gaps && state.mode === "goals" && state.totalTargetCount > 0 &&
          <Button variant="outline" title="审核后加入题库，每轮抽题数量不变" onClick={() => assembly.prepare()}>
            <Sparkles />再出 {state.totalTargetCount} 道新题
          </Button>}
        <Button disabled={!available} onClick={() => assembly.gaps ? assembly.prepare() : go("final")}>
          {busy ? <LoaderCircle className="animate-spin" /> : null}
          {!assembly.ready ? "下一步" : !assembly.gaps ? "查看题目"
            : "下一步 · " + (state.freshOnly ? "出 " : "补 ") + assembly.gaps + " 道"}<ArrowRight />
        </Button>
      </DialogFooter>
    </> : children : step === "final" && assembly ? <FinalPaper assembly={assembly} /> :
      step === "review" && job ? <Review session={session} job={job} /> : <Generate session={session} />}
  </>;
}

function FinalPaper({ assembly }: { assembly: AuthoringPlan }) {
  const { courseId, sheet, job, replan, go } = useRuntime();
  const { state, questions = [] } = assembly;
  const [index, select] = useState(0);
  const [confirm, ask] = useState(false);
  const fresh = useMemo(() => new Set(job ? Object.values(approvedMap(job)) : []), [job]);
  const goals = state.mode === "goals";
  const exam = sheet.entry.type === "activity" && sheet.entry.kind === "assessment";
  const title = goals ? "可抽取的题目" : exam ? "测验题目" : "练习题目";
  const page = Math.floor(index / 10);
  const active = questions[index];
  const count = goals ? "每轮抽 " + state.totalTargetCount + " 题" : "共 " + state.selected.length + " 题";
  const missing = !goals && state.selected.length !== questions.length;
  const available = !assembly.busy && assembly.publishable && !missing;
  return <>
    <div className="wf-grid wf-review">
      <aside className="wf-list">
        <div className="wf-line wf-pad"><h3>{title}</h3><span className="wf-meta ml-auto">{questions.length} 题</span></div>
        <div className="wf-items">
          {questions.slice(page * 10, page * 10 + 10).map((q, i) => <button type="button" key={q.id}
            className="wf-item" aria-pressed={active?.id === q.id} onClick={() => select(page * 10 + i)}>
            <span className="wf-num">{String(page * 10 + i + 1).padStart(2, "0")}</span>
            <span className="min-w-0 flex-1">
              <strong>{questionKindMeta(q.coding_type ?? q.kind).label}</strong>
              {fresh.has(q.id) && <span className="ml-2 text-xs text-emerald-700">新题</span>}
              <small>{q.title || q.prompt_preview}</small>
            </span><ChevronRight size={14} />
          </button>)}
        </div>
        <Pager page={page} set={n => select(n * 10)} count={questions.length} />
      </aside>
      <section className="wf-scroll" key={active?.id}>
        <div className="wf-editor">
          {assembly.busy ? <p role="status">正在核对可用题目…</p> : active ? <>
            <div className="wf-line"><h3>第 {index + 1} 题</h3><span className="wf-meta ml-auto">{count}</span></div>
            <StoredQuestion courseId={courseId} id={active.id} showAnswers />
          </> : <p>暂时没有可用题目，请返回配题。</p>}
          {missing && !assembly.busy && <ErrorNotice message="部分已选题目已不可用，请返回配题重新选择。" />}
        </div>
      </section>
    </div>
    <DialogFooter className="wf-footer">
      {job && job.status !== "done"
        ? <Button variant="ghost" disabled={assembly.busy} onClick={() => go("review")}><ArrowLeft />返回审题</Button>
        : <Button variant="ghost" disabled={assembly.busy} onClick={replan}><ArrowLeft />返回配题</Button>}
      <span className="wf-summary">{!assembly.publishable ? assembly.reason : count}</span>
      {!assembly.published && <Button variant="outline" disabled={assembly.busy || missing} onClick={() => void assembly.save?.(false)}>
        保存草稿
      </Button>}
      <Button disabled={!available} onClick={() => ask(true)}><Check />{assembly.published ? "更新已发布活动" : "确认发布"}</Button>
    </DialogFooter>
    {confirm && <Confirm title={(assembly.published ? "更新这份" : "发布这份") + (exam ? "测验" : "练习") + "？"}
      busy={assembly.busy} label={assembly.published ? "确认更新" : "发布到章节"} cancel={() => ask(false)}
      onConfirm={() => { ask(false); void assembly.save?.(true); }}>
      「{state.title}」{count}。{assembly.published ? "保存后将更新已发布的活动。" : "学生可在章节开放后进入这项活动。"}
    </Confirm>}
  </>;
}
