import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import type { ActivityDifficultyFilter, ActivityPreviewQuestion, CourseStudioJob } from "@/lib/course-studio-api";
import type { StudioMixPresetKey, StudioMixRatios } from "./studio-v2-shared";
import type { AssessmentTierKey } from "./wizard-v2-shared-ui";

export interface PaperSettings {
  title: string;
  quotas: Record<string, number>;
  assessmentTier: AssessmentTierKey;
  splitCoding: boolean;
  assessmentOnly: boolean;
  difficulty: ActivityDifficultyFilter;
  selectedKpIds: number[];
  includeUntagged: boolean;
  fillDiff: "易" | "中" | "难";
  fillPreset: StudioMixPresetKey;
  fillRatios: StudioMixRatios;
  reassembled: boolean;
}

interface Round {
  requested: number;
  jobIds: string[];
  pending: boolean;
  created: number;
  message: string;
}
interface Work {
  question_ids: string[];
  job_ids: string[];
  state: PaperSettings & { round: Round | null };
}
type PaperQuestion = ActivityPreviewQuestion & { status: "ready" | "draft" };
interface JobResult {
  jobs: CourseStudioJob[];
  questions: PaperQuestion[];
}
interface Response extends JobResult {
  revision: number;
  paper: Work | null;
}

export function mergeRound(round: Round, result: JobResult, selected: string[]) {
  const { jobs, questions } = result;
  const pending = jobs.some((j) => j.status === "queued" || j.status === "running");
  const createdIds = new Set<string>();
  for (const job of jobs) {
    const ids = job.result?.question_ids;
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === "string") createdIds.add(id);
  }
  const byId = new Map(questions.map((q) => [q.id, q]));
  const additions = [...createdIds].filter((id) => byId.has(id) && !selected.includes(id))
    .slice(0, round.requested);
  const message = [round.message, ...jobs.map((j) => j.error),
    jobs.length < round.jobIds.length ? "部分任务记录不可用" : "",
    jobs.some((j) => j.status === "cancelled") ? "任务已取消" : "",
    !pending && createdIds.size < round.requested ? "有题目未生成或未通过校验" : "",
  ].filter(Boolean).join("，");
  return {
    pending, additions, created: Math.min(createdIds.size, round.requested), message,
    drafts: additions.flatMap((id) => byId.get(id)?.status === "draft" ? [byId.get(id)!] : []),
  };
}

// Ready questions can be moved or swapped independently of pending reviews.
export function paperOrder(previous: string[], selected: string[], drafts: string[]) {
  const pending = new Set(drafts);
  const ready = new Set(selected);
  const slots = previous.filter((id) => pending.has(id) || ready.has(id));
  const missing = selected.filter((id) => !previous.includes(id));
  const base = previous.length === selected.length + drafts.length && missing.length === 1
    && slots.length === previous.length - 1 ? previous : slots;
  let i = 0;
  return [...base.map((id) => pending.has(id) ? id : selected[i++]),
    ...selected.slice(i), ...drafts.filter((id) => !previous.includes(id))];
}

export function useAssessmentPaper({
  enabled, courseId, chapterId, activityId, settings, selected, setSelected, restore, onComplete,
}: {
  enabled: boolean;
  courseId: number;
  chapterId: number;
  activityId?: string;
  settings: PaperSettings;
  selected: string[];
  setSelected: (ids: string[]) => void;
  restore: (settings: PaperSettings) => void;
  onComplete: (questions: ActivityPreviewQuestion[]) => void;
}) {
  const root = "/teacher/courses/" + courseId + "/course-studio/activity-assembly/paper";
  const query = "?chapter_id=" + chapterId + (activityId ? "&activity_id=" + encodeURIComponent(activityId) : "");
  const [loading, setLoading] = useState(enabled);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [pollError, setPollError] = useState("");
  const [readTick, setReadTick] = useState(0);
  const [round, setRound] = useState<Round | null>(null);
  const [drafts, setDrafts] = useState<ActivityPreviewQuestion[]>([]);
  const [previous, setPrevious] = useState<string[]>([]);
  const order = paperOrder(previous, selected, drafts.map((q) => q.id));
  if (enabled && (order.length !== previous.length || order.some((id, i) => id !== previous[i]))) {
    setPrevious(order);
  }
  const [tracking, setTracking] = useState(false);
  const [restored, setRestored] = useState(false);
  const revision = useRef(0);
  const lastSaved = useRef("");
  const queue = useRef(Promise.resolve());
  const callbacks = useRef({ restore, onComplete });
  useEffect(() => { callbacks.current = { restore, onComplete }; });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);
    void api.get<Response>(root + query, controller.signal).then((res) => {
      if (controller.signal.aborted) return;
      revision.current = res.revision;
      setLoadError("");
      if (!res.paper) return;
      const { state, question_ids: ids } = res.paper;
      const questions = new Map(res.questions.map((q) => [q.id, q]));
      setPrevious(ids);
      setSelected(ids.filter((id) => questions.get(id)?.status === "ready"));
      setDrafts(ids.flatMap((id) => questions.get(id)?.status === "draft" ? [questions.get(id)!] : []));
      setRound(state.round ? { ...state.round, jobIds: res.paper.job_ids } : null);
      callbacks.current.restore(state);
      setTracking(true);
      setRestored(true);
      lastSaved.current = JSON.stringify({ question_ids: ids, job_ids: res.paper.job_ids, state });
    }).catch((cause) => {
      if (!controller.signal.aborted) setLoadError(errorMessage(cause));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [enabled, root, query, readTick, setSelected]);

  // Serialize writes so that an older response cannot replace a later edit.
  const write = useCallback((work: Work | null) => {
    const serialized = JSON.stringify(work);
    const request = queue.current.then(async () => {
      if (serialized === lastSaved.current) return;
      const res = await api.put<{revision: number}>(root + query, { revision: revision.current, paper: work });
      revision.current = res.revision;
      lastSaved.current = serialized;
      setSaveError("");
    });
    queue.current = request.catch((e) => setSaveError("组卷草稿未保存，请重试。" + errorMessage(e)));
    return request;
  }, [root, query]);

  function snapshot(current = round, reset = false): Work {
    return {
      question_ids: reset ? [] : order,
      job_ids: current?.jobIds ?? [],
      state: { ...settings, round: current },
    };
  }
  const serialized = tracking && !loading && !loadError ? JSON.stringify(snapshot()) : "";
  useEffect(() => {
    if (serialized) void write(JSON.parse(serialized)).catch(() => {});
  }, [serialized, write]);

  const savedIds = JSON.stringify(order);
  const requestIds = round?.pending ? JSON.stringify(round.jobIds) : "";
  const [pollTick, setPollTick] = useState(0);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (!requestIds || loading || loadError) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const res = await api.post<JobResult>(root + "/jobs" + query,
          { job_ids: JSON.parse(requestIds) }, controller.signal);
        if (controller.signal.aborted || !round) return;
        const next = mergeRound(round, res, JSON.parse(savedIds));
        setPollError("");
        if (!next.pending) {
          const ready = new Set(res.questions.filter((q) => q.status === "ready").map((q) => q.id));
          setPrevious([...JSON.parse(savedIds), ...next.additions]);
          setSelected([...selected, ...next.additions.filter((id) => ready.has(id))]);
          setDrafts((prev) => [...prev, ...next.drafts]);
          setRound({ ...round, created: next.created, pending: false, message: next.message });
          callbacks.current.onComplete(res.questions);
          return;
        }
        setProgress(next.created);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setPollError("暂时无法获取补题结果，将自动重试。" + errorMessage(cause));
      }
      timer = setTimeout(check, document.hidden ? 10000 : 2500);
    }
    void check();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [loading, loadError, root, query, pollTick, requestIds, savedIds, round, selected, setSelected]);

  async function start(requested: number, jobIds: string[], message: string, reset: boolean) {
    const next = { requested, jobIds, pending: jobIds.length > 0, message, created: 0 };
    const work = snapshot(next, reset);
    work.state.reassembled = true;
    if (reset) {
      setSelected([]);
      setDrafts([]);
    }
    setProgress(0);
    setTracking(true);
    setRound(next);
    await write(work);
  }

  async function clear() {
    if (tracking) await write(null);
    setTracking(false);
    setRestored(false);
    setDrafts([]);
    setRound(null);
    setPollError("");
  }

  const resetRound = useCallback(() => { setDrafts([]); setRound(null); }, []);
  return {
    loading, loadError, error: saveError || pollError, restored, tracking,
    drafts, setDrafts, resetRound, order,
    pollError, retryPoll: () => setPollTick((n) => n + 1),
    reload: () => setReadTick((n) => n + 1),
    start, clear, save: () => write(snapshot()),
    generating: round?.pending ? round.requested : 0,
    batch: round && {
      requested: round.requested, created: round.pending ? progress : round.created,
      failed: round.pending ? 0 : Math.max(0, round.requested - round.created),
      message: round.message,
    },
  };
}
