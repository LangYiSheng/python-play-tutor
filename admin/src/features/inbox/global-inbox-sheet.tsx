import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FileQuestionMark,
  FileText,
  Film,
  Inbox,
  ListTodo,
  LoaderCircle,
  Pencil,
  Presentation,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { readReferenceSolution } from "../../../../shared/codingQuestions";
import { questionKindLabels } from "../../../../shared/questions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty } from "@/components/common";
import { ContentDeleteDialog } from "@/components/content-delete-dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { SelectField } from "@/components/select-field";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import {
  displayMessage,
  KIND_LABELS,
  outstandingJob,
  STATUS_LABELS,
  StudioJobActions,
  studioJobRetried,
} from "@/features/content-workspace/studio-job-list";
import {
  TaskButtons,
  useTaskCommands,
} from "@/features/content-workspace/task-queue";
import {
  taskPercent,
  taskStage,
  taskStatus,
  taskTitle,
  type TaskSnapshot,
} from "@/features/content-workspace/task-presentation";
import { codingTypeLabels, type CodingType } from "@/features/questions/types";
import type { StudioTaskRow } from "@/features/synthesis/studio-task-detail";
import { api, errorMessage } from "@/lib/api";
import { type CourseStudioJob } from "@/lib/course-studio-api";
import { notifyInboxRefresh, subscribeInboxRefresh } from "@/lib/inbox-events";
import { formatTimestamp } from "@/lib/time";
import type { Question } from "@/lib/types";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";

export type InboxTab = "review" | "jobs";

export interface ReviewSummary {
  total?: number;
  material_count: number;
  question_count: number;
  narration_count?: number;
}

interface PendingMaterial {
  material_id: number;
  material_title: string;
  material_kind: "presentation" | "pdf";
  narration_count: number;
  first_page_no: number;
  pending_pages?: number[];
  stale_pages?: number[];
}

interface MaterialReviewPage {
  items: PendingMaterial[];
  total: number;
  page: number;
  question_count: number;
}

interface QuestionListRow {
  id: string;
  title: string;
  kind: Question["kind"];
  status: Question["status"];
  source_type?: Question["source_type"];
  prompt_preview?: string;
  prompt?: string;
  difficulty?: string | null;
  coding_type?: string | null;
  usage?: string | null;
}

interface QuestionCatalogPage {
  items: QuestionListRow[];
  total: number;
  page: number;
  size: number;
}

type SynthesisNarrationRow = TaskSnapshot & {
  source?: "narration";
  id: number;
  course_id?: number;
  course_name?: string;
  material_id: number;
  title: string;
  material_kind: string;
  kind: string;
  status: string;
  requested_by?: string;
  done: number;
  total: number;
  message: string;
  started_at: string | null;
  finished_at: string | null;
  failed: { page_no: number; error?: string }[];
  retryable: boolean;
  retry_note: string;
};

type SynthesisRow = SynthesisNarrationRow | StudioTaskRow;

interface SynthesisOverview {
  items: SynthesisRow[];
  total: number;
  counts: Record<string, number>;
}

const USAGE_LABELS: Record<string, string> = {
  both: "通用",
  assessment: "测验专用",
};

function dismissedStorageKey(scope: string): string {
  return `pythontopia_dismissed_jobs_${scope}`;
}

function readDismissedSet(scope: string): Set<string> {
  try {
    const raw = localStorage.getItem(dismissedStorageKey(scope));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function writeDismissedSet(scope: string, set: Set<string>): void {
  try {
    localStorage.setItem(dismissedStorageKey(scope), JSON.stringify([...set]));
  } catch {
    // ignore storage quota errors
  }
}

function rowJobKey(row: SynthesisRow): string {
  return isStudioRow(row) ? `studio:${row.job.id}` : `narration:${row.id}`;
}

function isRowFailed(row: SynthesisRow): boolean {
  if (isStudioRow(row)) return outstandingJob(row.job);
  return (
    !row.retried &&
    !row.superseded &&
    (row.status === "failed" || row.status === "interrupted")
  );
}

function isRowRunning(row: SynthesisRow): boolean {
  if (isStudioRow(row)) {
    return row.job.status === "queued" || row.job.status === "running";
  }
  return Boolean(row.running || row.queued || row.status === "running" || row.status === "cancelling");
}

function hasStudioJobActions(job: CourseStudioJob): boolean {
  if (job.status === "running" || job.status === "queued") return true;
  return !job.retried && (job.status === "failed" || job.status === "interrupted");
}

function hasTaskButtons(row: TaskSnapshot): boolean {
  return Boolean(
    (row.cancellable && (row.run_id || row.started_at)) ||
      (row.retryable && row.started_at),
  );
}

function extractQuestionRefPage(q: Question): { materialId: number; pageNo: number } | null {
  const src = q.source;
  if (!src || typeof src !== "object") return null;
  const rawMat = Number(src.material_id);
  const rawPage = Number(src.page_no ?? src.source_page_no ?? src.page);
  if (Number.isSafeInteger(rawMat) && rawMat > 0 && Number.isSafeInteger(rawPage) && rawPage > 0) {
    return { materialId: rawMat, pageNo: rawPage };
  }
  return null;
}

function extractCorrectOptionSet(options: string[], answer: unknown): Set<number> {
  const raw =
    answer && typeof answer === "object" && !Array.isArray(answer) && "value" in answer
      ? (answer as { value: unknown }).value
      : answer;
  const vals: string[] = [];
  if (Array.isArray(raw)) {
    for (const v of raw) {
      if (v != null) vals.push(String(v).trim());
    }
  } else if (raw != null) {
    vals.push(String(raw).trim());
  }
  const indices = new Set<number>();
  for (const val of vals) {
    const upper = val.toUpperCase();
    if (/^[A-Z]$/.test(upper)) {
      const idx = upper.charCodeAt(0) - 65;
      if (idx >= 0 && idx < options.length) indices.add(idx);
    } else {
      const exactIdx = options.findIndex((o) => o.trim() === val);
      if (exactIdx >= 0) indices.add(exactIdx);
    }
  }
  return indices;
}

export interface CourseInboxBadge {
  materialCount: number;
  materialPagesCount: number;
  questionCount: number;
  reviewCount: number;
  activeJobsCount: number;
  failedJobsCount: number;
  totalBadge: number;
  reviewSummary: ReviewSummary | null;
  refresh: () => void;
}

export function useCourseInboxBadge(
  courseId: number | null,
  revision = 0,
): CourseInboxBadge {
  const [summaryState, setSummaryState] = useState<{
    courseId: number | null;
    data: ReviewSummary | null;
  }>({ courseId: null, data: null });
  const [materialPagesCount, setMaterialPagesCount] = useState(0);
  const [activeJobsCount, setActiveJobsCount] = useState(0);
  const [failedJobsCount, setFailedJobsCount] = useState(0);
  const [tick, setTick] = useState(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postCompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevActiveJobsRef = useRef(0);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const clearPostCompleteTimer = useCallback(() => {
    if (postCompleteTimerRef.current !== null) {
      clearTimeout(postCompleteTimerRef.current);
      postCompleteTimerRef.current = null;
    }
  }, []);

  const refresh = useCallback(() => {
    clearDebounceTimer();
    setTick((n) => n + 1);
  }, [clearDebounceTimer]);

  const scheduleDebouncedRefresh = useCallback(() => {
    clearDebounceTimer();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setTick((n) => n + 1);
    }, 200);
  }, [clearDebounceTimer]);

  useEffect(() => {
    prevActiveJobsRef.current = 0;
    clearDebounceTimer();
    clearPostCompleteTimer();
    return () => {
      clearDebounceTimer();
      clearPostCompleteTimer();
    };
  }, [courseId, clearDebounceTimer, clearPostCompleteTimer]);

  useEffect(() => {
    clearDebounceTimer();
    if (!courseId) {
      setSummaryState({ courseId: null, data: null });
      setMaterialPagesCount(0);
      setActiveJobsCount(0);
      setFailedJobsCount(0);
      return;
    }
    const controller = new AbortController();
    const dismissed = readDismissedSet(`course_${courseId}`);
    void Promise.allSettled([
      api.get<ReviewSummary>(
        `/teacher/courses/${courseId}/content-review/summary`,
        controller.signal,
      ),
      api.get<MaterialReviewPage>(
        `/teacher/courses/${courseId}/content-review/materials?page=1&size=50`,
        controller.signal,
      ),
      api.get<SynthesisOverview>(
        `/teacher/courses/${courseId}/synthesis?view=running&page=1&size=20`,
        controller.signal,
      ),
      api.get<SynthesisOverview>(
        `/teacher/courses/${courseId}/synthesis?view=history&page=1&size=30`,
        controller.signal,
      ),
    ]).then(([sumRes, matRes, runRes, histRes]) => {
      if (controller.signal.aborted) return;
      let pagesSum = 0;
      if (matRes.status === "fulfilled" && Array.isArray(matRes.value?.items)) {
        pagesSum = matRes.value.items.reduce(
          (acc, m) => acc + (typeof m.narration_count === "number" ? m.narration_count : 0),
          0,
        );
        setMaterialPagesCount(pagesSum);
      } else {
        setMaterialPagesCount(0);
      }
      if (
        sumRes.status === "fulfilled" &&
        sumRes.value &&
        typeof sumRes.value.material_count === "number"
      ) {
        const nextSummary: ReviewSummary = {
          ...sumRes.value,
          narration_count:
            typeof sumRes.value.narration_count === "number"
              ? sumRes.value.narration_count
              : pagesSum,
        };
        setSummaryState({ courseId, data: nextSummary });
      }
      if (runRes.status === "fulfilled" && Array.isArray(runRes.value?.items)) {
        const nextActive = runRes.value.items.filter(isRowRunning).length;
        const prevActive = prevActiveJobsRef.current;
        prevActiveJobsRef.current = nextActive;
        setActiveJobsCount(nextActive);
        if (prevActive > 0 && nextActive === 0) {
          clearPostCompleteTimer();
          postCompleteTimerRef.current = setTimeout(() => {
            postCompleteTimerRef.current = null;
            setTick((n) => n + 1);
          }, 600);
        }
      } else {
        prevActiveJobsRef.current = 0;
        setActiveJobsCount(0);
      }
      if (histRes.status === "fulfilled" && Array.isArray(histRes.value?.items)) {
        setFailedJobsCount(
          histRes.value.items.filter((row) => isRowFailed(row) && !dismissed.has(rowJobKey(row)))
            .length,
        );
      } else {
        setFailedJobsCount(0);
      }
    });
    return () => controller.abort();
  }, [courseId, revision, tick, clearDebounceTimer, clearPostCompleteTimer]);

  useEffect(() => {
    if (!courseId) return;
    const onFocus = () => refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };
    const unsubscribe = subscribeInboxRefresh((eventCourseId) => {
      if (eventCourseId === null || eventCourseId === courseId) {
        scheduleDebouncedRefresh();
      }
    });
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [courseId, refresh, scheduleDebouncedRefresh]);

  useVisibilityPoll(
    () => {
      refresh();
      return Promise.resolve(true);
    },
    {
      enabled: Boolean(courseId) && activeJobsCount > 0,
      intervalMs: 4000,
      immediate: false,
      scopeKey: courseId ?? "none",
    },
  );

  const reviewSummary =
    courseId && summaryState.courseId === courseId ? summaryState.data : null;
  const materialCount = reviewSummary?.material_count ?? 0;
  const questionCount = reviewSummary?.question_count ?? 0;
  const effectiveMaterials =
    materialPagesCount > 0
      ? materialPagesCount
      : (reviewSummary?.narration_count ?? materialCount);
  const reviewCount = effectiveMaterials + questionCount;
  const totalBadge = reviewCount + activeJobsCount + failedJobsCount;

  return {
    materialCount,
    materialPagesCount,
    questionCount,
    reviewCount,
    activeJobsCount,
    failedJobsCount,
    totalBadge,
    reviewSummary,
    refresh,
  };
}

export function useAdminInboxBadge(enabled: boolean, revision = 0) {
  const [activeJobsCount, setActiveJobsCount] = useState(0);
  const [failedJobsCount, setFailedJobsCount] = useState(0);
  const [tick, setTick] = useState(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postCompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevActiveJobsRef = useRef(0);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const clearPostCompleteTimer = useCallback(() => {
    if (postCompleteTimerRef.current !== null) {
      clearTimeout(postCompleteTimerRef.current);
      postCompleteTimerRef.current = null;
    }
  }, []);

  const refresh = useCallback(() => {
    clearDebounceTimer();
    setTick((n) => n + 1);
  }, [clearDebounceTimer]);

  const scheduleDebouncedRefresh = useCallback(() => {
    clearDebounceTimer();
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setTick((n) => n + 1);
    }, 200);
  }, [clearDebounceTimer]);

  useEffect(() => {
    if (!enabled) {
      prevActiveJobsRef.current = 0;
      clearDebounceTimer();
      clearPostCompleteTimer();
    }
    return () => {
      clearDebounceTimer();
      clearPostCompleteTimer();
    };
  }, [enabled, clearDebounceTimer, clearPostCompleteTimer]);

  useEffect(() => {
    clearDebounceTimer();
    if (!enabled) {
      setActiveJobsCount(0);
      setFailedJobsCount(0);
      return;
    }
    const controller = new AbortController();
    const dismissed = readDismissedSet("admin");
    void Promise.allSettled([
      api.get<SynthesisOverview>("/admin/synthesis?view=running&page=1&size=20", controller.signal),
      api.get<SynthesisOverview>("/admin/synthesis?view=history&page=1&size=30", controller.signal),
    ]).then(([runRes, histRes]) => {
      if (controller.signal.aborted) return;
      if (runRes.status === "fulfilled" && Array.isArray(runRes.value?.items)) {
        const nextActive = runRes.value.items.filter(isRowRunning).length;
        const prevActive = prevActiveJobsRef.current;
        prevActiveJobsRef.current = nextActive;
        setActiveJobsCount(nextActive);
        if (prevActive > 0 && nextActive === 0) {
          clearPostCompleteTimer();
          postCompleteTimerRef.current = setTimeout(() => {
            postCompleteTimerRef.current = null;
            setTick((n) => n + 1);
          }, 600);
        }
      }
      if (histRes.status === "fulfilled" && Array.isArray(histRes.value?.items)) {
        setFailedJobsCount(
          histRes.value.items.filter((row) => isRowFailed(row) && !dismissed.has(rowJobKey(row)))
            .length,
        );
      }
    });
    return () => controller.abort();
  }, [enabled, revision, tick, clearDebounceTimer, clearPostCompleteTimer]);

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refresh();
      }
    };
    const unsubscribe = subscribeInboxRefresh(() => {
      scheduleDebouncedRefresh();
    });
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [enabled, refresh, scheduleDebouncedRefresh]);

  useVisibilityPoll(
    () => {
      refresh();
      return Promise.resolve(true);
    },
    {
      enabled: enabled && activeJobsCount > 0,
      intervalMs: 4000,
      immediate: false,
      scopeKey: enabled ? "admin" : "disabled",
    },
  );

  return {
    activeJobsCount,
    failedJobsCount,
    totalBadge: activeJobsCount + failedJobsCount,
    refresh,
  };
}

function isStudioRow(row: SynthesisRow): row is StudioTaskRow {
  return row.source === "studio";
}

function formatAnswer(q: Question): string {
  if (q.kind === "boolean") {
    return q.answer === true || q.answer === "true" ? "正确" : "错误";
  }
  if (Array.isArray(q.answer)) {
    return q.answer.join("、");
  }
  if (typeof q.answer === "string") return q.answer;
  if (q.answer == null) return "—";
  try {
    return JSON.stringify(q.answer);
  } catch {
    return String(q.answer);
  }
}

function studioJobCreatedCount(job: CourseStudioJob): number {
  const res = job.result;
  if (!res) return 0;
  for (const key of ["created", "created_count", "saved", "succeeded"]) {
    if (typeof res[key] === "number" && res[key] > 0) return res[key];
  }
  return 0;
}

function studioJobFailedDetails(job: CourseStudioJob): string[] {
  const items: string[] = [];
  if (job.error) items.push(job.error);
  const res = job.result;
  if (res && Array.isArray(res.errors)) {
    for (const e of res.errors) {
      if (typeof e === "string" && e.trim()) items.push(e.trim());
      else if (e && typeof e === "object" && "error" in e) {
        items.push(String((e as { error: unknown }).error));
      }
    }
  }
  if (res && Array.isArray(res.failures)) {
    for (const f of res.failures) {
      if (typeof f === "string" && f.trim()) items.push(f.trim());
      else if (f && typeof f === "object" && "reason" in f) {
        items.push(String((f as { reason: unknown }).reason));
      }
    }
  }
  return items;
}

export interface GlobalInboxSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode?: "course" | "admin";
  courseId: number | null;
  initialTab?: InboxTab;
  onOpenMaterial: (materialId: number, pageNo?: number) => void;
  onOpenQuestionBank: (opts?: { status?: string; questionId?: string }) => void;
  onOpenVideos?: () => void;
  onOpenCourse?: (courseId: number) => void;
  onOpenSynthesisPage?: () => void;
  onUpdated?: () => void;
}

export function GlobalInboxSheet({
  open,
  onOpenChange,
  mode = "course",
  courseId,
  initialTab = "review",
  onOpenMaterial,
  onOpenQuestionBank,
  onOpenVideos,
  onOpenCourse,
  onUpdated,
}: GlobalInboxSheetProps) {
  const isAdminMode = mode === "admin" || !courseId;
  const scopeKey = isAdminMode ? "admin" : `course_${courseId}`;
  const [tab, setTab] = useState<InboxTab>(isAdminMode ? "jobs" : initialTab);
  const [refreshTick, setRefreshTick] = useState(0);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(() =>
    readDismissedSet(scopeKey),
  );

  // Pending materials
  const [matPage, setMatPage] = useState<MaterialReviewPage | null>(null);
  const [matLoading, setMatLoading] = useState(false);
  const [matError, setMatError] = useState("");

  // Pending questions (default collapsed!)
  const [qSearch, setQSearch] = useState("");
  const debouncedQSearch = useDebouncedQuery(qSearch, {
    scopeKey: courseId ?? "none",
  });
  const [qPageNum, setQPageNum] = useState(1);
  const [qPageSize, setQPageSize] = useState<5 | 10 | 20>(10);
  const [qData, setQData] = useState<QuestionCatalogPage | null>(null);
  const [qLoading, setQLoading] = useState(false);
  const [qError, setQError] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [detailMap, setDetailMap] = useState<Record<string, Question>>({});
  const [detailLoadingIds, setDetailLoadingIds] = useState<Set<string>>(() => new Set());
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [deletingQuestion, setDeletingQuestion] = useState<QuestionListRow | null>(null);
  const [batchApproving, setBatchApproving] = useState(false);
  const [kpNames, setKpNames] = useState<Map<number, string>>(() => new Map());

  // Jobs tab
  const [runningJobs, setRunningJobs] = useState<SynthesisRow[]>([]);
  const [historyJobs, setHistoryJobs] = useState<SynthesisRow[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState("");

  const triggerRefresh = useCallback(() => {
    setRefreshTick((n) => n + 1);
    onUpdated?.();
    notifyInboxRefresh(isAdminMode ? null : courseId);
  }, [courseId, isAdminMode, onUpdated]);

  const taskCommands = useTaskCommands(
    isAdminMode ? undefined : (courseId ?? undefined),
    triggerRefresh,
  );

  useEffect(() => {
    setDismissedKeys(readDismissedSet(scopeKey));
  }, [scopeKey]);

  useEffect(() => {
    if (open) {
      setTab(isAdminMode ? "jobs" : initialTab);
      setExpandedIds(new Set());
    }
  }, [open, initialTab, isAdminMode]);

  useEffect(() => {
    setQPageNum(1);
  }, [debouncedQSearch.committed, courseId, qPageSize]);

  // Fetch KP titles once for readable metadata chips inside review cards
  useEffect(() => {
    if (!open || isAdminMode || !courseId) {
      setKpNames(new Map());
      return;
    }
    const controller = new AbortController();
    api
      .get<{ knowledge_points?: { id: number; title: string }[] }>(
        `/teacher/courses/${courseId}/catalog`,
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const map = new Map<number, string>();
        for (const kp of res?.knowledge_points ?? []) {
          map.set(kp.id, kp.title);
        }
        setKpNames(map);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [open, isAdminMode, courseId]);

  // Fetch review data whenever sheet is open in course mode (regardless of active tab so badges stay accurate!)
  useEffect(() => {
    if (!open || isAdminMode || !courseId) return;
    const controller = new AbortController();
    setMatLoading(true);
    setMatError("");
    api
      .get<MaterialReviewPage>(
        `/teacher/courses/${courseId}/content-review/materials?page=1&size=20`,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) setMatPage(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setMatError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setMatLoading(false);
      });

    setQLoading(true);
    setQError("");
    const params = new URLSearchParams({
      page: String(qPageNum),
      size: String(qPageSize),
      status: "draft",
      reviewable: "true",
    });
    if (debouncedQSearch.committed.trim()) {
      params.set("search", debouncedQSearch.committed.trim());
    }
    api
      .get<QuestionCatalogPage>(
        `/teacher/courses/${courseId}/questions?${params}`,
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) setQData(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setQError(errorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setQLoading(false);
      });

    return () => controller.abort();
  }, [open, isAdminMode, courseId, qPageNum, qPageSize, debouncedQSearch.committed, refreshTick]);

  // Load jobs when sheet opens, and only keep polling while there are active running tasks
  const jobsPollEnabled = open && (isAdminMode || Boolean(courseId));
  const jobsScopeKey = `${scopeKey}:${refreshTick}`;
  const jobsLoadedScopeRef = useRef<string | null>(null);
  const jobsHadRunningRef = useRef(false);

  useEffect(() => {
    if (!open) {
      jobsLoadedScopeRef.current = null;
      jobsHadRunningRef.current = false;
    }
  }, [open]);

  useVisibilityPoll(
    async (signal) => {
      const base = isAdminMode
        ? "/admin/synthesis"
        : `/teacher/courses/${courseId}/synthesis`;
      const isFirstLoad = jobsLoadedScopeRef.current !== jobsScopeKey;
      if (isFirstLoad) {
        setJobsLoading(true);
      }
      setJobsError("");
      try {
        const [runRes, histRes] = await Promise.all([
          api.get<SynthesisOverview>(`${base}?view=running&page=1&size=20`, signal),
          api.get<SynthesisOverview>(`${base}?view=history&page=1&size=30`, signal),
        ]);
        if (signal.aborted) return false;
        const nextRunning = runRes.items ?? [];
        const nextHistory = histRes.items ?? [];
        setRunningJobs(nextRunning);
        setHistoryJobs(nextHistory);
        jobsLoadedScopeRef.current = jobsScopeKey;
        const wasRunning = jobsHadRunningRef.current;
        const hasRunning = nextRunning.some(isRowRunning);
        jobsHadRunningRef.current = hasRunning;
        if (wasRunning && !hasRunning) {
          notifyInboxRefresh(isAdminMode ? null : courseId);
        }
        return hasRunning;
      } catch (err) {
        if (
          signal.aborted ||
          (typeof err === "object" &&
            err !== null &&
            "name" in err &&
            (err as { name?: unknown }).name === "AbortError")
        ) {
          return false;
        }
        setJobsError(errorMessage(err));
        jobsLoadedScopeRef.current = jobsScopeKey;
        if (jobsHadRunningRef.current) {
          throw err;
        }
        return false;
      } finally {
        if (!signal.aborted && isFirstLoad) {
          setJobsLoading(false);
        }
      }
    },
    {
      enabled: jobsPollEnabled,
      intervalMs: 4000,
      immediate: true,
      scopeKey: jobsScopeKey,
    },
  );

  const loadQuestionDetail = useCallback(
    async (questionId: string) => {
      if (!courseId || detailMap[questionId] || detailLoadingIds.has(questionId)) {
        return;
      }
      setDetailLoadingIds((prev) => new Set(prev).add(questionId));
      try {
        const full = await api.get<Question>(
          `/teacher/courses/${courseId}/questions/${encodeURIComponent(questionId)}`,
        );
        setDetailMap((prev) => ({ ...prev, [questionId]: full }));
      } catch (err) {
        toast.add({
          title: "读取题目详情失败",
          description: errorMessage(err),
          type: "error",
        });
      } finally {
        setDetailLoadingIds((prev) => {
          const next = new Set(prev);
          next.delete(questionId);
          return next;
        });
      }
    },
    [courseId, detailMap, detailLoadingIds],
  );

  function toggleCard(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        void loadQuestionDetail(id);
      }
      return next;
    });
  }

  const visibleDrafts = qData?.items ?? [];
  const allVisibleExpanded =
    visibleDrafts.length > 0 && visibleDrafts.every((q) => expandedIds.has(q.id));

  function toggleAllVisible() {
    if (allVisibleExpanded) {
      setExpandedIds(new Set());
      return;
    }
    const next = new Set<string>();
    for (const q of visibleDrafts) {
      next.add(q.id);
      void loadQuestionDetail(q.id);
    }
    setExpandedIds(next);
  }

  async function approveSingle(q: QuestionListRow) {
    if (!courseId || approvingId || deletingQuestion) return;
    setApprovingId(q.id);
    try {
      await api.put(
        `/teacher/courses/${courseId}/questions/${encodeURIComponent(q.id)}`,
        { status: "ready", expected_status: "draft" },
      );
      toast.add({ title: "题目已通过并进入题池", type: "success" });
      triggerRefresh();
    } catch (err) {
      toast.add({
        title: "通过失败",
        description: errorMessage(err),
        type: "error",
      });
    } finally {
      setApprovingId(null);
    }
  }

  function requestDeleteDraft(q: QuestionListRow) {
    if (!courseId || approvingId) return;
    setDeletingQuestion(q);
  }

  async function batchApproveAll() {
    if (!courseId || batchApproving) return;
    setBatchApproving(true);
    try {
      const first = await api.get<QuestionCatalogPage>(
        `/teacher/courses/${courseId}/questions?page=1&size=100&status=draft&reviewable=true`,
      );
      const targets = (first.items ?? []).filter((q) => q.kind !== "interactive");
      if (!targets.length) {
        toast.add({ title: "当前没有可批量通过的待审草稿", type: "info" });
        return;
      }
      let okCount = 0;
      let failCount = 0;
      let cursor = 0;
      const workerCount = Math.min(4, targets.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < targets.length) {
            const item = targets[cursor];
            cursor += 1;
            try {
              await api.put(
                `/teacher/courses/${courseId}/questions/${encodeURIComponent(item.id)}`,
                { status: "ready", expected_status: "draft" },
              );
              okCount += 1;
            } catch {
              failCount += 1;
            }
          }
        }),
      );
      toast.add({
        title: `已批量通过 ${okCount} 道待审题目`,
        description: failCount > 0 ? `另有 ${failCount} 道需进题库编辑器核对` : undefined,
        type: failCount > 0 ? "warning" : "success",
      });
      triggerRefresh();
    } catch (err) {
      toast.add({
        title: "批量通过失败",
        description: errorMessage(err),
        type: "error",
      });
    } finally {
      setBatchApproving(false);
    }
  }

  function dismissJob(row: SynthesisRow) {
    const key = rowJobKey(row);
    const next = new Set(dismissedKeys);
    next.add(key);
    setDismissedKeys(next);
    writeDismissedSet(scopeKey, next);
    toast.add({ title: "已忽略该异常告警，任务记录保留在历史中", type: "info" });
    onUpdated?.();
    notifyInboxRefresh(isAdminMode ? null : courseId);
  }

  const totalDraftPages = useMemo(
    () => (matPage?.items ?? []).reduce((sum, m) => sum + (m.narration_count || 0), 0),
    [matPage],
  );
  const totalDraftQuestions = qData?.total ?? matPage?.question_count ?? 0;
  const reviewCountsLoaded = qData !== null || matPage !== null;
  const reviewBadgeCount = totalDraftPages + totalDraftQuestions;
  const qTotal = qData?.total ?? 0;
  const qTotalPages = Math.max(1, Math.ceil(qTotal / qPageSize));
  const qStart = qTotal === 0 ? 0 : (qPageNum - 1) * qPageSize + 1;
  const qEnd = Math.min(qTotal, qPageNum * qPageSize);

  const activeRunningCount = runningJobs.filter(isRowRunning).length;
  const undismissedFailedCount = historyJobs.filter(
    (row) => isRowFailed(row) && !dismissedKeys.has(rowJobKey(row)),
  ).length;

  const pageNumbers = useMemo(() => {
    const nums: number[] = [];
    const start = Math.max(1, qPageNum - 2);
    const end = Math.min(qTotalPages, start + 4);
    for (let i = Math.max(1, end - 4); i <= end; i += 1) nums.push(i);
    return nums;
  }, [qPageNum, qTotalPages]);

  const jobsPanel = (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-5">
      {taskCommands.feedback}
      {jobsError && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>加载任务列表失败</AlertTitle>
          <AlertDescription>{jobsError}</AlertDescription>
        </Alert>
      )}

      {/* Running jobs */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            {activeRunningCount > 0 ? (
              <LoaderCircle
                className="size-4 animate-spin text-blue-600 motion-reduce:animate-none"
                data-icon="running-tasks"
                aria-hidden
              />
            ) : (
              <CheckCircle2
                className="size-4 text-muted-foreground"
                data-icon="idle-tasks"
                aria-hidden
              />
            )}
            进行中任务
            <Badge variant={activeRunningCount > 0 ? "info" : "secondary"} className="tabular-nums">
              {activeRunningCount}
            </Badge>
          </h3>
          <Button variant="ghost" size="xs" onClick={triggerRefresh}>
            <RefreshCw aria-hidden />
            刷新
          </Button>
        </div>

        {jobsLoading && runningJobs.length === 0 ? (
          <Skeleton className="h-20 w-full rounded-xl" />
        ) : runningJobs.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-4 text-center text-xs text-muted-foreground">
            当前没有运行中的后台任务。
          </div>
        ) : (
          <div className="space-y-2">
            {runningJobs.map((row) => {
              if (isStudioRow(row)) {
                const j = row.job;
                const hasTotal = j.progress.total > 0;
                const pct = hasTotal
                  ? Math.min(100, Math.round((j.progress.done / j.progress.total) * 100))
                  : 0;
                return (
                  <Card key={`studio-${j.id}`} size="sm" className="gap-0 py-0">
                    <CardContent className="space-y-1.5 px-3.5 py-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium">
                              {KIND_LABELS[j.kind] ?? j.kind}
                            </span>
                            {isAdminMode && row.course_name && (
                              <Badge variant="outline">{row.course_name}</Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {displayMessage(j) || STATUS_LABELS[j.status]}
                          </p>
                        </div>
                        <Badge variant="info" className="tabular-nums">
                          {hasTotal ? `${pct}%` : STATUS_LABELS[j.status] ?? "排队中"}
                        </Badge>
                      </div>
                      {hasTotal && <Progress value={pct} />}
                      {hasStudioJobActions(j) && (
                        <div className="flex justify-end">
                          <StudioJobActions
                            job={j}
                            courseId={j.course_instance_id || courseId || 0}
                            refresh={triggerRefresh}
                          />
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              }
              const pct = taskPercent(row);
              return (
                <Card key={`narration-${row.id}`} size="sm" className="gap-0 py-0">
                  <CardContent className="space-y-1.5 px-3.5 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {row.title} · {taskTitle(row)}
                          </span>
                          {isAdminMode && row.course_name && (
                            <Badge variant="outline">{row.course_name}</Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {taskStage(row)}
                          {row.requested_by ? ` · ${row.requested_by}` : ""}
                        </p>
                      </div>
                      <Badge variant="info" className="tabular-nums">
                        {pct}%
                      </Badge>
                    </div>
                    <Progress value={pct} />
                    {hasTaskButtons(row) && (
                      <div className="flex justify-end">
                        <TaskButtons
                          job={row}
                          material={row.title}
                          request={taskCommands.request}
                        />
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <Separator />

      {/* Recent history & failed recovery */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Clock className="size-4 text-muted-foreground" aria-hidden />
            最近记录与异常恢复
            {undismissedFailedCount > 0 && (
              <Badge variant="destructive" className="tabular-nums">
                {undismissedFailedCount} 异常
              </Badge>
            )}
          </h3>
        </div>

        {jobsLoading && historyJobs.length === 0 ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-14 w-full rounded-xl" />
          </div>
        ) : historyJobs.length === 0 ? (
          <Empty
            title="暂无历史任务记录"
            description="讲稿梳理、语音合成、AI 知识点抽取与出题任务会在此留下记录。"
          />
        ) : (
          <div className="space-y-2">
            {historyJobs.map((row) => {
              const key = rowJobKey(row);
              const dismissed = dismissedKeys.has(key);

              if (isStudioRow(row)) {
                const j = row.job;
                const failed = isRowFailed(row);
                const retried = studioJobRetried(j);
                const createdCnt = studioJobCreatedCount(j);
                const failItems = studioJobFailedDetails(j);
                const isQuestionJob =
                  j.kind === "exercises_generate" ||
                  j.kind === "coding_exercises_generate" ||
                  j.kind === "exam_fill_gaps";
                const isVideoJob = j.kind === "video_export";
                const isPartialFallback =
                  j.status !== "done" || failed || failItems.length > 0;
                const allQuestionsReviewed =
                  !isAdminMode && reviewCountsLoaded && totalDraftQuestions === 0;
                const createdBadgeText =
                  createdCnt > 0
                    ? isPartialFallback
                      ? `已保留 ${createdCnt} 项成功`
                      : isQuestionJob
                        ? allQuestionsReviewed
                          ? `已生成 ${createdCnt} 题（均已审结）`
                          : `已生成 ${createdCnt} 题`
                        : j.kind === "knowledge_extract"
                          ? `新增 ${createdCnt} 个知识点`
                          : `已生成 ${createdCnt} 项`
                    : null;
                const questionActionLabel = isPartialFallback
                  ? allQuestionsReviewed
                    ? "查看生成结果"
                    : "审校已保留草稿"
                  : allQuestionsReviewed
                    ? "查看生成结果"
                    : "审校新生成题目";

                const showReviewDraftBtn = !isAdminMode && isQuestionJob && createdCnt > 0;
                const showVideoBtn = !isAdminMode && isVideoJob && Boolean(onOpenVideos);
                const showOpenCourseBtn =
                  isAdminMode && j.course_instance_id > 0 && Boolean(onOpenCourse);
                const showStudioActions = hasStudioJobActions(j);
                const showDismissBtn = failed && !dismissed;
                const hasStudioFooterActions =
                  showReviewDraftBtn ||
                  showVideoBtn ||
                  showOpenCourseBtn ||
                  showStudioActions ||
                  showDismissBtn;

                return (
                  <Card
                    key={`hist-studio-${j.id}`}
                    size="sm"
                    className={
                      failed && !dismissed
                        ? "gap-0 border-destructive/40 bg-destructive/5 py-0"
                        : "gap-0 py-0"
                    }
                  >
                    <CardContent className="space-y-1.5 px-3.5 py-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium">
                              {KIND_LABELS[j.kind] ?? j.kind}
                            </span>
                            {isAdminMode && row.course_name && (
                              <Badge variant="outline">{row.course_name}</Badge>
                            )}
                            <Badge
                              variant={
                                j.status === "done"
                                  ? "success"
                                  : failed && !dismissed
                                    ? "destructive"
                                    : "secondary"
                              }
                            >
                              {retried ? "已重试" : STATUS_LABELS[j.status] ?? j.status}
                            </Badge>
                            {dismissed && failed && <Badge variant="outline">已忽略</Badge>}
                            {createdBadgeText && (
                              <Badge variant="success" className="tabular-nums">
                                {createdBadgeText}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {displayMessage(j) || "任务已结束"}
                            {j.finished_at || j.created_at
                              ? ` · ${formatTimestamp(j.finished_at ?? j.created_at)}`
                              : ""}
                          </p>
                        </div>
                      </div>

                      {failItems.length > 0 && (
                        <ul className="list-disc space-y-0.5 rounded-md border border-destructive/20 bg-background/80 py-1.5 pr-3 pl-6 text-xs text-destructive">
                          {failItems.slice(0, 5).map((msg, idx) => (
                            <li key={idx}>{msg}</li>
                          ))}
                          {failItems.length > 5 && (
                            <li className="text-muted-foreground">
                              其余 {failItems.length - 5} 条错误已折叠
                            </li>
                          )}
                        </ul>
                      )}

                      {hasStudioFooterActions && (
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {showReviewDraftBtn && (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                if (allQuestionsReviewed) {
                                  onOpenChange(false);
                                  onOpenQuestionBank();
                                } else {
                                  setTab("review");
                                }
                              }}
                            >
                              <FileQuestionMark aria-hidden />
                              {questionActionLabel}
                            </Button>
                          )}
                          {showVideoBtn && onOpenVideos && (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                onOpenChange(false);
                                onOpenVideos();
                              }}
                            >
                              <Film aria-hidden />
                              打开视频管理
                            </Button>
                          )}
                          {showOpenCourseBtn && onOpenCourse && (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                onOpenChange(false);
                                onOpenCourse(j.course_instance_id);
                              }}
                            >
                              <ArrowUpRight aria-hidden />
                              进入课程
                            </Button>
                          )}
                          {showStudioActions && (
                            <StudioJobActions
                              job={j}
                              courseId={j.course_instance_id || courseId || 0}
                              refresh={triggerRefresh}
                            />
                          )}
                          {showDismissBtn && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => dismissJob(row)}
                            >
                              <Archive aria-hidden />
                              忽略并归档
                            </Button>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              }

              const failed = isRowFailed(row);
              const failedList = Array.isArray(row.failed) ? row.failed : [];
              const partialSuccess = row.done > 0 && (failed || failedList.length > 0);
              const uncompletedCount =
                failedList.length > 0
                  ? failedList.length
                  : Math.max(0, (row.total || 0) - (row.done || 0));
              const showOpenMaterialBtn = !isAdminMode && row.material_id > 0;
              const showOpenCourseBtn =
                isAdminMode && Boolean(row.course_id) && Boolean(onOpenCourse);
              const showNarrationTaskBtns = failed && hasTaskButtons(row);
              const showNarrationDismissBtn = failed && !dismissed;
              const hasNarrationFooterActions =
                showOpenMaterialBtn ||
                showOpenCourseBtn ||
                showNarrationTaskBtns ||
                showNarrationDismissBtn;

              return (
                <Card
                  key={`hist-narration-${row.id}`}
                  size="sm"
                  className={
                    failed && !dismissed
                      ? "gap-0 border-destructive/40 bg-destructive/5 py-0"
                      : "gap-0 py-0"
                  }
                >
                  <CardContent className="space-y-1.5 px-3.5 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium">
                            {row.title} · {taskTitle(row)}
                          </span>
                          {isAdminMode && row.course_name && (
                            <Badge variant="outline">{row.course_name}</Badge>
                          )}
                          <Badge
                            variant={
                              row.status === "done"
                                ? "success"
                                : failed && !dismissed
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {taskStatus(row)}
                          </Badge>
                          {dismissed && failed && <Badge variant="outline">已忽略</Badge>}
                          {partialSuccess && (
                            <Badge variant="success" className="tabular-nums">
                              已保留 {row.done} 页成功
                            </Badge>
                          )}
                          {failed && uncompletedCount > 0 && (
                            <Badge variant="destructive" className="tabular-nums">
                              {uncompletedCount} 页未完成
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {row.message || taskStage(row)}
                          {row.requested_by ? ` · ${row.requested_by}` : ""}
                          {row.finished_at ? ` · ${formatTimestamp(row.finished_at)}` : ""}
                        </p>
                      </div>
                    </div>

                    {failedList.length > 0 && (
                      <ul className="list-disc space-y-0.5 rounded-md border border-destructive/20 bg-background/80 py-1.5 pr-3 pl-6 text-xs text-destructive">
                        {failedList.slice(0, 6).map((f, idx) => (
                          <li key={`${f.page_no}-${idx}`}>
                            第 {f.page_no} 页：{f.error || "执行失败"}
                          </li>
                        ))}
                        {failedList.length > 6 && (
                          <li className="text-muted-foreground">
                            另有 {failedList.length - 6} 页失败未展开
                          </li>
                        )}
                      </ul>
                    )}

                    {hasNarrationFooterActions && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {showOpenMaterialBtn && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              onOpenChange(false);
                              onOpenMaterial(
                                row.material_id,
                                failedList[0]?.page_no,
                              );
                            }}
                          >
                            <BookOpen aria-hidden />
                            打开课件工作台
                          </Button>
                        )}
                        {showOpenCourseBtn && onOpenCourse && row.course_id && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              onOpenChange(false);
                              onOpenCourse(row.course_id!);
                            }}
                          >
                            <ArrowUpRight aria-hidden />
                            进入课程
                          </Button>
                        )}
                        {showNarrationTaskBtns && (
                          <TaskButtons
                            job={row}
                            material={row.title}
                            request={taskCommands.request}
                          />
                        )}
                        {showNarrationDismissBtn && (
                          <Button size="xs" variant="ghost" onClick={() => dismissJob(row)}>
                            <Archive aria-hidden />
                            忽略并归档
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-[700px]"
      >
        <SheetHeader className="shrink-0 border-b px-5 py-3.5">
          <SheetTitle className="flex items-center gap-2">
            {isAdminMode ? (
              <ListTodo className="size-4 text-primary" aria-hidden />
            ) : (
              <Inbox className="size-4 text-primary" aria-hidden />
            )}
            {isAdminMode ? "全站后台任务" : "待处理"}
          </SheetTitle>
          <SheetDescription>
            {isAdminMode
              ? "查看全站讲稿、配音与 AI 工作室运行队列及异常恢复"
              : "待审讲稿、完整题目审校与后台异常任务恢复"}
          </SheetDescription>
        </SheetHeader>

        {isAdminMode ? (
          jobsPanel
        ) : (
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v === "jobs" ? "jobs" : "review")}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b px-5">
              <TabsList variant="line" className="border-b-0">
                <TabsTrigger value="review" className="gap-1.5">
                  <CheckCircle2 className="size-4" aria-hidden />
                  待审核
                  <Badge variant="secondary" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                    {reviewBadgeCount}
                  </Badge>
                </TabsTrigger>
                <TabsTrigger value="jobs" className="gap-1.5">
                  <ListTodo className="size-4" aria-hidden />
                  后台任务
                  {activeRunningCount > 0 ? (
                    <Badge variant="info" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                      {activeRunningCount} 运行中
                    </Badge>
                  ) : undismissedFailedCount > 0 ? (
                    <Badge variant="destructive" className="h-4.5 px-1.5 text-[11px] tabular-nums">
                      {undismissedFailedCount} 异常
                    </Badge>
                  ) : null}
                </TabsTrigger>
              </TabsList>
            </div>

            {/* Tab 1: 待审核 */}
            <TabsContent
              value="review"
              className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-5"
            >
              {/* Section 1: Pending narration decks */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                    <BookOpen className="size-4 text-muted-foreground" aria-hidden />
                    待审讲稿（{totalDraftPages} 页）
                  </h3>
                </div>

                {matError && (
                  <Alert variant="destructive">
                    <AlertTriangle />
                    <AlertTitle>加载待审讲稿失败</AlertTitle>
                    <AlertDescription>{matError}</AlertDescription>
                  </Alert>
                )}

                {matLoading && !matPage ? (
                  <div className="space-y-2">
                    <Skeleton className="h-14 w-full rounded-xl" />
                    <Skeleton className="h-14 w-full rounded-xl" />
                  </div>
                ) : (matPage?.items ?? []).length === 0 ? (
                  <div className="rounded-lg border border-dashed px-4 py-4 text-center text-xs text-muted-foreground">
                    暂无待审讲稿，全部课件口播已审校完成。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(matPage?.items ?? []).map((item) => {
                      const listedPages = [
                        ...(item.pending_pages ?? []),
                        ...(item.stale_pages ?? []),
                      ];
                      const uniquePages = [...new Set(listedPages)].sort((a, b) => a - b);
                      const pageSummary =
                        uniquePages.length > 0
                          ? `待审或失效：${uniquePages
                              .slice(0, 8)
                              .map((p) => `P${p}`)
                              .join("、")}${uniquePages.length > 8 ? ` 等共 ${item.narration_count} 页` : `（共 ${item.narration_count} 页）`}`
                          : `待审或失效：P${item.first_page_no} 起（共 ${item.narration_count} 页）`;
                      return (
                        <Card key={item.material_id} size="sm" className="gap-0 py-0">
                          <CardContent className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                            <div className="flex min-w-0 items-center gap-2.5">
                              {item.material_kind === "presentation" ? (
                                <Presentation
                                  className="size-4 shrink-0 text-primary"
                                  aria-hidden
                                />
                              ) : (
                                <FileText className="size-4 shrink-0 text-primary" aria-hidden />
                              )}
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium">
                                  {item.material_title}
                                </p>
                                <p className="text-xs text-muted-foreground">{pageSummary}</p>
                              </div>
                            </div>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => {
                                onOpenChange(false);
                                onOpenMaterial(item.material_id, item.first_page_no);
                              }}
                            >
                              <BookOpen aria-hidden />
                              打开课件工作台
                            </Button>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </section>

              <Separator />

              {/* Section 2: Pending draft questions (default collapsed!) */}
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                    <FileQuestionMark className="size-4 text-muted-foreground" aria-hidden />
                    待审题目（{totalDraftQuestions} 道）
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {visibleDrafts.length > 0 && (
                      <Button variant="outline" size="xs" onClick={toggleAllVisible}>
                        {allVisibleExpanded ? (
                          <>
                            <ChevronUp aria-hidden />
                            全部收起
                          </>
                        ) : (
                          <>
                            <ChevronDown aria-hidden />
                            全部展开
                          </>
                        )}
                      </Button>
                    )}
                    {totalDraftQuestions > 0 && (
                      <Button
                        size="xs"
                        disabled={batchApproving}
                        onClick={() => void batchApproveAll()}
                      >
                        {batchApproving ? (
                          <LoaderCircle
                            className="animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                        ) : (
                          <CheckCircle2 aria-hidden />
                        )}
                        批量全部通过
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenQuestionBank({ status: "reviewable" });
                      }}
                    >
                      <ArrowUpRight aria-hidden />
                      进题库审校
                    </Button>
                  </div>
                </div>

                {totalDraftQuestions > 0 && (
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden
                    />
                    <Input
                      type="search"
                      value={qSearch}
                      onChange={(e) => setQSearch(e.target.value)}
                      placeholder="搜索待审题名或题干…"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                )}

                {qError && (
                  <Alert variant="destructive">
                    <AlertTriangle />
                    <AlertTitle>加载待审题目失败</AlertTitle>
                    <AlertDescription>{qError}</AlertDescription>
                  </Alert>
                )}

                {qLoading && !qData ? (
                  <div className="space-y-2">
                    <Skeleton className="h-14 w-full rounded-xl" />
                    <Skeleton className="h-14 w-full rounded-xl" />
                    <Skeleton className="h-14 w-full rounded-xl" />
                  </div>
                ) : visibleDrafts.length === 0 ? (
                  <div className="rounded-lg border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                    {qSearch.trim()
                      ? "未找到匹配的待审题目。"
                      : "暂无待审题目草稿，所有题目均已审校入池。"}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {visibleDrafts.map((q) => {
                      const expanded = expandedIds.has(q.id);
                      const detail = detailMap[q.id];
                      const detailLoading = detailLoadingIds.has(q.id);
                      const previewText = (q.prompt_preview ?? q.prompt ?? "").trim();
                      const refPage = detail ? extractQuestionRefPage(detail) : null;
                      const refCode =
                        detail?.kind === "python"
                          ? readReferenceSolution(detail.source)
                          : "";
                      const codingSubtype =
                        (detail?.source?.coding_type as string | undefined) || q.coding_type;
                      const usageVal =
                        (detail?.source?.usage as string | undefined) || q.usage;
                      const difficultyVal =
                        (detail?.source?.difficulty as string | undefined) || q.difficulty;
                      const correctIndices =
                        detail && detail.options?.length
                          ? extractCorrectOptionSet(detail.options, detail.answer)
                          : new Set<number>();

                      return (
                        <Card key={q.id} size="sm" className="gap-0 overflow-hidden py-0">
                          <CardContent className="space-y-1.5 px-3.5 py-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => toggleCard(q.id)}
                                className="min-w-0 flex-1 text-left focus-visible:outline-none"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="outline">
                                    {questionKindLabels[q.kind] ?? q.kind}
                                  </Badge>
                                  {q.source_type === "ai_generated" && (
                                    <Badge variant="info">AI 生成</Badge>
                                  )}
                                  {q.difficulty && (
                                    <Badge variant="secondary">{q.difficulty}</Badge>
                                  )}
                                  <span className="truncate text-sm font-medium">{q.title}</span>
                                </div>
                                {!expanded && previewText && (
                                  <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                                    {previewText}
                                  </p>
                                )}
                              </button>

                              <div className="flex shrink-0 items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={expanded ? "收起题目详情" : "展开题目详情"}
                                  aria-expanded={expanded}
                                  onClick={() => toggleCard(q.id)}
                                >
                                  {expanded ? <ChevronUp /> : <ChevronDown />}
                                </Button>
                                {q.kind !== "interactive" && (
                                  <Button
                                    size="xs"
                                    disabled={approvingId === q.id || deletingQuestion?.id === q.id}
                                    onClick={() => void approveSingle(q)}
                                  >
                                    {approvingId === q.id ? (
                                      <LoaderCircle
                                        className="animate-spin motion-reduce:animate-none"
                                        aria-hidden
                                      />
                                    ) : (
                                      <Check aria-hidden />
                                    )}
                                    通过
                                  </Button>
                                )}
                                <Button
                                  variant="outline"
                                  size="xs"
                                  onClick={() => {
                                    onOpenChange(false);
                                    onOpenQuestionBank({ questionId: q.id });
                                  }}
                                >
                                  <Pencil aria-hidden />
                                  编辑
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                  aria-label={`删除草稿 ${q.title}`}
                                  title="删除草稿"
                                  disabled={approvingId === q.id}
                                  onClick={() => requestDeleteDraft(q)}
                                >
                                  <Trash2 />
                                </Button>
                              </div>
                            </div>

                            {expanded && (
                              <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3 text-xs">
                                {detailLoading && !detail ? (
                                  <div className="space-y-1.5">
                                    <Skeleton className="h-4 w-full" />
                                    <Skeleton className="h-4 w-3/4" />
                                  </div>
                                ) : detail ? (
                                  <>
                                    <div className="whitespace-pre-wrap text-foreground">
                                      {detail.prompt || "（无题干内容）"}
                                    </div>

                                    {detail.options && detail.options.length > 0 && (
                                      <ul className="space-y-1">
                                        {detail.options.map((opt, idx) => {
                                          const letter = String.fromCharCode(65 + idx);
                                          const isCorrect = correctIndices.has(idx);
                                          return (
                                            <li
                                              key={idx}
                                              className={
                                                isCorrect
                                                  ? "flex items-center justify-between gap-2 rounded border border-emerald-300 bg-emerald-50/70 px-2 py-1 font-medium text-emerald-900 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-200"
                                                  : "rounded border bg-background px-2 py-1 text-foreground"
                                              }
                                            >
                                              <span>
                                                <span className="mr-1.5 font-mono font-semibold text-muted-foreground">
                                                  {letter}.
                                                </span>
                                                {opt}
                                              </span>
                                              {isCorrect && (
                                                <span className="shrink-0 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                                  ✓ 正确答案
                                                </span>
                                              )}
                                            </li>
                                          );
                                        })}
                                      </ul>
                                    )}

                                    {detail.kind !== "python" &&
                                      (!detail.options || detail.options.length === 0) && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <Badge variant="success">
                                            参考答案：{formatAnswer(detail)}
                                          </Badge>
                                        </div>
                                      )}

                                    {detail.kind === "python" && (
                                      <div className="space-y-2">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {codingSubtype && (
                                            <Badge variant="outline">
                                              {codingTypeLabels[codingSubtype as CodingType] ??
                                                codingSubtype}
                                            </Badge>
                                          )}
                                          <Badge variant="secondary" className="tabular-nums">
                                            公开样例 {detail.samples?.length ?? 0} 组
                                          </Badge>
                                          <Badge variant="outline" className="tabular-nums">
                                            隐藏用例 {detail.hidden_cases?.length ?? 0} 组（仅教师可见）
                                          </Badge>
                                        </div>
                                        {detail.starter_code && (
                                          <div className="space-y-1">
                                            <p className="font-medium text-muted-foreground">
                                              初始代码
                                            </p>
                                            <pre className="max-h-36 overflow-auto rounded border bg-background p-2 font-mono text-[11px]">
                                              {detail.starter_code}
                                            </pre>
                                          </div>
                                        )}
                                        {refCode && (
                                          <div className="space-y-1">
                                            <p className="font-medium text-muted-foreground">
                                              参考代码（教师私有）
                                            </p>
                                            <pre className="max-h-40 overflow-auto rounded border border-emerald-200 bg-emerald-50/40 p-2 font-mono text-[11px] dark:border-emerald-800/60 dark:bg-emerald-950/20">
                                              {refCode}
                                            </pre>
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    {typeof detail.source?.explanation === "string" &&
                                      detail.source.explanation.trim() && (
                                        <div className="rounded border bg-background/80 px-2.5 py-1.5 text-muted-foreground">
                                          <strong className="text-foreground">解析：</strong>
                                          {detail.source.explanation}
                                        </div>
                                      )}

                                    {/* Bottom metadata row */}
                                    <div className="flex flex-wrap items-center gap-1.5 border-t pt-2 text-[11px] text-muted-foreground">
                                      {difficultyVal && (
                                        <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                                          难度：{difficultyVal}
                                        </Badge>
                                      )}
                                      {usageVal && (
                                        <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
                                          用途：{USAGE_LABELS[usageVal] ?? "通用"}
                                        </Badge>
                                      )}
                                      {(detail.knowledge_point_ids ?? []).map((kpId) => (
                                        <Badge
                                          key={kpId}
                                          variant="secondary"
                                          className="h-4.5 px-1.5 text-[10px]"
                                        >
                                          {kpNames.get(kpId) ?? `知识点 #${kpId}`}
                                        </Badge>
                                      ))}
                                      {refPage && (
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="outline"
                                          className="h-5 px-1.5 text-[11px]"
                                          onClick={() => {
                                            onOpenChange(false);
                                            onOpenMaterial(refPage.materialId, refPage.pageNo);
                                          }}
                                        >
                                          <BookOpen className="size-3" aria-hidden />
                                          参考页：P{refPage.pageNo}
                                        </Button>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <p className="text-muted-foreground">
                                    {previewText || "点击编辑查看完整题目"}
                                  </p>
                                )}
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                )}

                {/* Full pager with page size 5/10/20 + page numbers */}
                {qTotal > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      显示第 {qStart}–{qEnd} 条，共 {qTotal} 条
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SelectField
                        aria-label="每页条数"
                        className="h-7 w-22 text-xs"
                        value={String(qPageSize)}
                        onValueChange={(v) => setQPageSize(Number(v) as 5 | 10 | 20)}
                      >
                        <option value="5">5 条/页</option>
                        <option value="10">10 条/页</option>
                        <option value="20">20 条/页</option>
                      </SelectField>
                      <Button
                        variant="outline"
                        size="icon-xs"
                        aria-label="上一页"
                        disabled={qPageNum <= 1}
                        onClick={() => setQPageNum((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft />
                      </Button>
                      {pageNumbers.map((num) => (
                        <Button
                          key={num}
                          variant={num === qPageNum ? "default" : "outline"}
                          size="xs"
                          className="min-w-6 px-1.5 tabular-nums"
                          onClick={() => setQPageNum(num)}
                        >
                          {num}
                        </Button>
                      ))}
                      <Button
                        variant="outline"
                        size="icon-xs"
                        aria-label="下一页"
                        disabled={qPageNum >= qTotalPages}
                        onClick={() => setQPageNum((p) => Math.min(qTotalPages, p + 1))}
                      >
                        <ChevronRight />
                      </Button>
                    </div>
                  </div>
                )}
              </section>
            </TabsContent>

            {/* Tab 2: 后台任务 */}
            <TabsContent value="jobs" className="min-h-0 flex-1 overflow-hidden flex flex-col">
              {jobsPanel}
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
      {deletingQuestion && courseId && (
        <ContentDeleteDialog
          courseId={courseId}
          targets={[{ kind: "question", id: deletingQuestion.id }]}
          onClose={() => setDeletingQuestion(null)}
          onDone={() => {
            setDeletingQuestion(null);
            toast.add({ title: "待审草稿已删除", type: "success" });
            triggerRefresh();
          }}
        />
      )}
    </Sheet>
  );
}
