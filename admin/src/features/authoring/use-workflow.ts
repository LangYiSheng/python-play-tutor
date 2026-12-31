import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import type { AssemblyState, AuthoringPlan, PlanSelection } from "@/features/assessments/authoring-flow";
import { errorMessage } from "@/lib/api";
import { authoringApi, type AuthoringAction, type AuthoringJob, type AuthoringSlot } from "@/lib/authoring-api";
import { newId } from "@/lib/id";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import {
  activitySelection, approvedMap, canApprove, canCheck, canGenerate, createInput, fillActivity, isActive, planFor, sheetContext,
  startPlan, stepFor, targets, type JobStep, type Requirements, type Sheet,
} from "./plan";

export interface WorkProps {
  courseId: number;
  viewerId: number;
  close: () => void;
  reopen: (jobId: string) => void;
  changed: (lesson?: { pageId: number | null; ids: string[] }) => void;
  refresh: () => void;
}
export type ActionDetails = Pick<AuthoringAction, "refs" | "note" | "edit" | "omit_rounds">;
export type Workflow = ReturnType<typeof useWorkflow>;

function initialSheet(sheet: Sheet, job?: AuthoringJob) {
  if (job && sheet.assembly && stepFor(job) === "final") {
    return { ...sheet, assembly: fillActivity(sheet.assembly, job) };
  }
  return sheet;
}

function headingOf({ title, required, studentMaxPercent }: AssemblyState) {
  return { title, required, studentMaxPercent };
}

export function useWorkflow({ courseId, close, reopen, changed, refresh }: WorkProps, initial: Sheet, restored?: AuthoringJob) {
  const [sheet, setSheet] = useState(() => initialSheet(initial, restored));
  const [step, go] = useState<JobStep>(() => {
    if (!restored) return "plan";
    const phase = stepFor(restored);
    return phase === "final" && !initial.assembly ? "work" : phase;
  });
  const [plan, setPlan] = useState<Requirements>(() => restored ? planFor(restored) : startPlan(initial));
  const [job, setJob] = useState(restored);
  const [dirty, markDirty] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, report] = useState("");
  const [recovery, askRecovery] = useState<"exit" | "reload">();
  const [pollError, setPollError] = useState("");
  const [version, bump] = useState(0);
  const [initialMode, setInitialMode] = useState(sheet.assembly?.mode);
  const [heading, setHeading] = useState<ReturnType<typeof headingOf>>();
  const live = useRef<AuthoringPlan | null>(null);
  const otherMode = useRef<AssemblyState | undefined>(undefined);
  const retired = useRef<AuthoringJob | undefined>(undefined);
  const mounted = useRef(true);
  const lock = useRef(false);
  const savedActivity = useRef(false);
  const op = useRef<{ signature: string; id: string } | null>(null);
  const edit = useRef(0);
  // A worker can finish between key presses. Only our own plan writes move
  // this cursor; a poll must not silently accept another editor's changes.
  const planRevision = useRef(restored?.plan_revision);
  function planGuard(task: AuthoringJob) {
    return planRevision.current === undefined
      ? { expected_revision: task.revision }
      : { expected_plan_revision: planRevision.current };
  }
  const active = !!job && isActive(job);
  function withHeading(current: Sheet): Sheet {
    const state = live.current?.state;
    const original = current.assembly;
    if (!original || !state || (state.title === original.title && state.required === original.required &&
      state.studentMaxPercent === original.studentMaxPercent)) return current;
    return { ...current, assembly: { ...original, ...headingOf(state) } };
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Never let a slower progress poll replace newer versions returned by an action.
  const receive = useCallback((next: AuthoringJob) => {
    setJob(prev => prev?.id === next.id && prev.revision > next.revision ? prev : next);
  }, []);
  useVisibilityPoll(async signal => {
    if (!job || !active) return false;
    try {
      const next = await authoringApi.detail(courseId, job.id, signal);
      if (signal.aborted) return false;
      setPollError("");
      receive(next);
      if (!isActive(next)) refresh();
      // A later write could already have started another question. Let the
      // accepted snapshot's active flag stop polling, not a stale response.
      return true;
    } catch (e) {
      if (!signal.aborted) setPollError(errorMessage(e));
      throw e;
    }
  }, { enabled: active, scopeKey: job?.id, intervalMs: 2000, immediate: false, maxBackoffMs: 10000 });

  // A lost HTTP response must not charge twice when the teacher retries.
  function idFor(payload: unknown) {
    const signature = JSON.stringify(payload);
    if (op.current?.signature !== signature) op.current = { signature, id: newId("author") };
    return op.current.id;
  }

  async function run<T>(label: string, perform: () => Promise<T>): Promise<T | undefined> {
    if (lock.current) return;
    lock.current = true;
    setBusy(label);
    report("");
    try {
      return await perform();
    } catch (e) {
      if (mounted.current) report(errorMessage(e));
      return undefined;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }

  async function request(task: AuthoringJob, command: Omit<AuthoringAction, "request_id">) {
    const next = await authoringApi.act(courseId, task.id, {
      ...command, request_id: idFor([task.id, command]),
    });
    op.current = null;
    if (mounted.current) {
      if (command.plan || command.context) planRevision.current = next.plan_revision;
      receive(next);
      refresh();
    }
    return next;
  }

  async function retire(task: AuthoringJob) {
    // A new draft must be durable before the superseded one leaves the list.
    const action = task.status === "done" ? "save" : "cancel";
    try {
      await authoringApi.act(courseId, task.id, {
        request_id: newId("finish"), action, slots: [], expected_revision: task.revision,
        ...(action === "save" ? { context: { ...task.context, pending_return: false } } : {}),
      });
    } catch (e) {
      toast.add({ title: "原任务未从待处理清单中移除，请核对后再结束", description: errorMessage(e), type: "warning" });
    }
    refresh();
  }

  async function create(nextSheet: Sheet, nextPlan: Requirements, ids?: string[]) {
    const input = createInput(nextSheet, nextPlan, "", ids);
    input.request_id = idFor(input);
    const result = await authoringApi.create(courseId, input);
    op.current = null;
    if (mounted.current) {
      planRevision.current = result.plan_revision;
      receive(result);
      refresh();
      const previous = retired.current;
      retired.current = undefined;
      if (previous) await retire(previous);
    }
    return result;
  }

  function change(next: Requirements) {
    setPlan(next);
    report("");
    edit.current++;
    markDirty(true);
  }

  async function persist(nextSheet: Sheet, next: Requirements) {
    const current = edit.current;
    nextSheet = withHeading(nextSheet);
    const draft = job
      ? await request(job, {
          action: "save", slots: [], context: sheetContext(nextSheet),
          ...(job.slots.length && step === "work" ? { plan: next, ...planGuard(job) } : { expected_revision: job.revision }),
        })
      : await create(nextSheet, next, []);
    if (current === edit.current) markDirty(false);
    return draft;
  }

  useEffect(() => {
    if (step !== "work" || !dirty || busy || error) return;
    const timer = window.setTimeout(() => {
      void run("autosave", () => persist(sheet, plan));
    }, 1500);
    return () => window.clearTimeout(timer);
    // Schedule on content changes only. Each timer closes over the corresponding revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, dirty, plan, sheet, job?.id, busy, error]);

  const suspend = (explicit = false) => {
    // The activity editor calls onSaved and then onClose synchronously.
    // A successful save must not create a new pending draft on close.
    if (lock.current || savedActivity.current) return;
    if (!explicit && error) return askRecovery("exit");
    const state = live.current?.state;
    if (step === "plan" && (!explicit || !state || !live.current?.ready)) return close();
    if (step === "plan" || (step === "final" && state)) {
      return void run("save", async () => {
        await persist({ ...sheet, assembly: state && { ...state, reassembled: true } }, { ...plan, slots: [] });
        toast.add({ title: "已暂存，可从待处理清单继续配题", type: "success" });
        close();
      });
    }
    if (job && !dirty && withHeading(sheet) !== sheet) {
      return void run("save", async () => {
        await persist(sheet, plan);
        close();
      });
    }
    if (step !== "work" || (job && !dirty)) return close();
    if (!explicit && !dirty && !job) return close();
    return void run("save", async () => {
      await persist(sheet, plan);
      toast.add({ title: "已暂存，可从待处理清单继续出题", type: "success" });
      close();
    });
  };

  function replan() {
    if (busy || (job && job.status !== "done" && (job.status !== "draft" || job.approved))) return;
    if (job) retired.current = job;
    setJob(undefined);
    report("");
    go("plan");
  }

  const switchMode = (state: AssemblyState) => {
    if (busy || step !== "plan") return;
    if (job) {
      // The origin of a stored planning draft is immutable. Replace the
      // previous draft only once the new mode is saved successfully.
      retired.current = job;
      setJob(undefined);
    }
    const mode = state.mode === "fixed" ? "goals" : "fixed";
    const header = headingOf(state);
    const assembly = otherMode.current?.mode === mode ? { ...otherMode.current, ...header } : undefined;
    otherMode.current = { ...state, reassembled: !!live.current?.ready };
    setHeading(header);
    setInitialMode(mode);
    setSheet({ entry: sheet.entry, assembly });
    bump(i => i + 1);
  };

  function compose(selection: PlanSelection, assembly?: AssemblyState) {
    if (!selection.slots.length || selection.slots.length > 120) {
      report(!selection.slots.length ? "请先设置需要生成的题目。" : "每批最多出 120 题，请调整数量后分批出题。");
      return;
    }
    if (job) {
      retired.current = job;
      setJob(undefined);
    }
    const next = { entry: sheet.entry, selection, assembly: assembly && { ...assembly, reassembled: true } };
    const preset = startPlan(next);
    // Returning to the plan shouldn't discard instructions for unchanged slots.
    if (step === "plan" && plan.slots.length && !job?.approved) {
      const byId = new Map(plan.slots.map(s => [s.id, s]));
      preset.requirements = plan.requirements;
      preset.refs = plan.refs;
      preset.difficulty = assembly?.fillDiff === sheet.assembly?.fillDiff ? plan.difficulty : preset.difficulty;
      preset.slots = preset.slots.map(slot => {
        const old = byId.get(slot.id);
        return old && old.chapter_id === slot.chapter_id && old.point_id === slot.point_id &&
          old.kind === slot.kind && old.coding_type === slot.coding_type && old.after_page_no === slot.after_page_no
          ? { ...slot, note: old.note, refs: old.refs } : slot;
      });
    }
    setSheet(next);
    setPlan(preset);
    markDirty(false);
    report("");
    go("work");
  }

  const prepare = (request: object, state: AssemblyState) => {
    if (sheet.entry.type !== "activity") return;
    try {
      compose(activitySelection(sheet.entry.chapterId, state, request), state);
    } catch (e) {
      report(errorMessage(e));
    }
  };

  async function generate(ids: string[]) {
    if (!ids.length || step !== "work") return;
    const chosen = new Set(ids);
    const pending = job?.slots.filter(slot => chosen.has(slot.id) && canGenerate(slot));
    if (chosen.size !== ids.length || (pending && pending.length !== ids.length)) return;
    const savedEdit = edit.current;
    return run("generate", async () => {
      const current = withHeading(sheet);
      const next = job && pending ? await request(job, {
        action: "generate", slots: targets(pending), ...planGuard(job),
        plan, context: sheetContext(current),
      }) : await create(current, plan, ids);
      if (!mounted.current) return;
      setSheet(current);
      if (savedEdit === edit.current) markDirty(false);
      return next;
    });
  }

  async function finishLesson(current: Sheet, task?: AuthoringJob) {
    if (current.entry.type !== "lesson" || !mounted.current) return;
    const { insertApprovedLesson } = await import("./lesson");
    const result = await insertApprovedLesson(courseId, current.selection?.initial, task ? approvedMap(task) : {}, current.entry.draft);
    if (!mounted.current) return;
    changed(result);
    const done = !task || task.status === "done";
    if (done && task) await retire(task);
    toast.add({ title: "随堂练习已写入课件", type: "success" });
    if (done) close();
  }

  const next = (selection: PlanSelection) => {
    if (sheet.entry.type === "lesson" && !selection.slots.length) {
      void run("insert", () => finishLesson({ ...sheet, selection }));
      return;
    }
    compose(selection);
  };

  function finishActivity(task: AuthoringJob) {
    const current = withHeading(sheet);
    if (current.entry.type !== "activity" || !current.assembly) return;
    setSheet({ ...current, assembly: fillActivity(current.assembly, task) });
    bump(i => i + 1);
    go("final");
  }

  async function action(
    name: AuthoringAction["action"], slots: AuthoringSlot[], details?: ActionDetails,
  ) {
    const savedEdit = edit.current;
    return run(name, async () => {
      if (!job) return;
      // The confirmation dialog can remain open while a progress poll updates a candidate.
      if (name === "approve" || name === "check") {
        const current = new Map(job.slots.map(slot => [slot.id, slot]));
        if (slots.some(slot => {
          const latest = current.get(slot.id);
          return !latest || latest.version !== slot.version || !(name === "check" ? canCheck(latest) : canApprove(latest));
        })) throw new Error("题目或审核状态已变化，请重新查看后再通过。");
      }
      const next = await request(job, {
        action: name, slots: targets(slots), ...details,
        ...(name === "retry" && step === "work" ? { plan, ...planGuard(job) } : {}),
      });
      if (!mounted.current) return;
      if (name === "retry" && step === "work" && savedEdit === edit.current) markDirty(false);
      if (name === "approve") {
        changed();
        toast.add({ title: "已入库 " + (next.approved - job.approved) + " 题", type: "success" });
        if (sheet.entry.type === "lesson") {
          await finishLesson(sheet, next);
        } else if (next.status === "done") {
          if (sheet.entry.type === "activity") finishActivity(next);
          else close();
        }
      }
      return next;
    });
  }

  const complete = () => {
    if (!job || active) return;
    if (sheet.entry.type === "lesson") {
      void run("insert", () => finishLesson(sheet, job));
    } else if (sheet.entry.type === "activity") finishActivity(job);
    else close();
  };

  async function saved() {
    savedActivity.current = true;
    changed();
    const task = job ?? retired.current;
    if (task) {
      if (task.status === "draft" && !task.approved) await retire(task);
      else {
        try {
          await authoringApi.act(courseId, task.id, {
            request_id: newId("return"), action: "save", slots: [], expected_revision: task.revision,
            context: { ...task.context, pending_return: false },
          });
        } catch (e) {
          toast.add({ title: "活动已保存，请在待处理清单中结束原出题任务。", description: errorMessage(e), type: "warning" });
        }
        refresh();
      }
    }
    close();
  }

  return {
    courseId, live, sheet, step, plan, initialMode, heading, version, job, dirty, active, error, pollError, busy,
    switchMode, prepare, next, change, go, replan, suspend, action, generate, complete, saved,
    recovery, askRecovery, recover: () => {
      if (lock.current || !recovery) return;
      if (recovery === "reload" && job) reopen(job.id);
      else close();
    },
    clearError: () => report(""),
  };
}
