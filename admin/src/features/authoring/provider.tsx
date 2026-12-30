import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { RouteErrorBoundary } from "@/components/route-error-boundary";
import { toast } from "@/components/ui/toast";
import { AuthoringContext, type AuthoringFlow } from "@/features/assessments/authoring-flow";
import { authoringApi, type AuthoringSummary } from "@/lib/authoring-api";
import { errorMessage } from "@/lib/api";
import { newId } from "@/lib/id";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import { isActive, type Destination } from "./plan";

const Bank = lazy(() => import("./bank").then(m => ({ default: m.Bank })));
const TryLesson = lazy(() => import("./lesson").then(m => ({ default: m.TryLesson })));
const Workbench = lazy(() => import("./workbench"));
const List = lazy(() => import("./inbox"));

const empty: AuthoringSummary[] = [];

export function useAuthoringQueue(
  courseId: number | null, viewerId: number | undefined, opened: boolean, revision: number,
) {
  const scope = String(viewerId) + ":" + courseId;
  const [result, update] = useState({ scope, jobs: empty, error: "" });
  const [refreshId, setRefreshId] = useState(0);
  const refresh = useCallback(() => setRefreshId(n => n + 1), []);
  const jobs = result.scope === scope ? result.jobs : empty;
  const error = result.scope === scope ? result.error : "";
  useVisibilityPoll(async signal => {
    if (!courseId) return false;
    try {
      const { jobs } = await authoringApi.list(courseId, signal);
      if (signal.aborted) return false;
      update({ scope, jobs, error: "" });
      return opened || jobs.some(isActive);
    } catch (e) {
      if (!signal.aborted) update({ scope, jobs, error: errorMessage(e) });
      throw e;
    }
  }, {
    enabled: !!courseId && !!viewerId, intervalMs: 5000,
    scopeKey: [scope, opened, revision, refreshId].join(":"),
  });

  return useMemo(() => ({
    jobs, error, refresh, count: jobs.filter(job => job.review > 0).length,
    running: jobs.filter(isActive), total: jobs.length, failed: jobs.filter(job => job.failed > 0).length,
  }), [jobs, error, refresh]);
}

type Queue = ReturnType<typeof useAuthoringQueue>;
type InboxContext = { courseId: number; queue: Queue; resume: (id: string) => void };
const Feed = createContext<InboxContext | null>(null);

function InboxPane({ tab, close }: { tab: "review" | "jobs"; close: () => void }) {
  const feed = useContext(Feed);
  if (!feed) return null;
  return <Suspense fallback={null}>
    <List {...feed} tab={tab} close={close} />
  </Suspense>;
}

export type Launch = { entry: Destination } | { jobId: string };
type LessonResult = NonNullable<AuthoringFlow["lessonResult"]>;

export function AuthoringProvider({ courseId, viewerId, queue, children }: {
  courseId: number | null; viewerId: number; queue: Queue; children: ReactNode;
}) {
  const [launch, show] = useState<(Launch & { key: string }) | null>(null);
  const [revision, setRevision] = useState(0);
  const [lessonResult, setLessonResult] = useState<LessonResult>();
  const close = useCallback(() => show(null), []);
  const changed = useCallback((lesson?: Omit<LessonResult, "seq">) => {
    setRevision(n => n + 1);
    if (lesson) setLessonResult(prev => ({ ...lesson, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  const start = useCallback((entry: Destination) => show({ key: newId("session"), entry }), []);
  const resume = useCallback((jobId: string) => show({ key: newId("session"), jobId }), []);
  const launchLesson = useCallback<AuthoringFlow["launchLesson"]>((pageNo, draft, materialId) => {
    if (!materialId) {
      toast.add({ title: "请先打开课件，再添加随堂练习。", type: "error" });
      return;
    }
    start({ type: "lesson", pageNo, draft, materialId });
  }, [start]);

  const value = useMemo<AuthoringFlow>(() => ({
    production: true, Bank, TryLesson, InboxPane, revision, lessonResult, launchLesson,
    open(kind, editing, chapterId = editing?.chapter_id) {
      if (!chapterId) {
        toast.add({ title: "请先选中章节。", type: "error" });
        return;
      }
      start({ type: "activity", kind, chapterId, editing, newId: editing ? undefined : newId("activity") });
    },
    launch: (_, pointId, options) => start({ type: "bank", pointId, ...options }),
    queue: { count: queue.count, total: queue.total, running: queue.running, decks: [], jobs: queue.jobs },
    resumeJob: resume,
    // Standalone activity editors are kept in their original provider. Only the
    // modal mounted by this provider installs a working assembly frame.
    requestDeck() {}, requestedDeck: null,
    instanceKey: "", Tools: () => null, DrawQuestion: () => null,
    Frame: ({ children }) => children, switchMode() {}, prepare() {},
  }), [start, resume, revision, lessonResult, launchLesson, queue.count, queue.running, queue.total, queue.jobs]);

  if (!courseId) return children;
  return <AuthoringContext.Provider value={value}>
    <Feed.Provider value={{ queue, courseId, resume }}>{children}</Feed.Provider>
    {launch && <RouteErrorBoundary resetKey={launch.key} variant="floating" title="命题工作区加载失败" onClose={close}>
      <Suspense fallback={<p role="status" className="fixed inset-x-0 top-4 z-50 mx-auto w-fit rounded-lg border bg-background px-4 py-2 text-sm shadow">正在打开出题任务…</p>}>
        <Workbench key={launch.key} courseId={courseId} viewerId={viewerId} launch={launch}
          close={close} reopen={resume} changed={changed} refresh={queue.refresh} />
      </Suspense>
    </RouteErrorBoundary>}
  </AuthoringContext.Provider>;
}
