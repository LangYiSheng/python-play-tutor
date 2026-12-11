import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  Code2,
  ExternalLink,
  FileCheck2,
  Info,
  Layers,
  Loader2,
  LoaderCircle,
  Plus,
  RefreshCw,
  Save,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Wand2,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { TableSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { codingTypeLabels, kinds } from "@/features/questions/types";
import { api, errorMessage, scoped } from "@/lib/api";
import {
  courseStudioApi,
  isChapterAiFillJob,
  useCourseStudioJobs,
  type ActivityAssemblyCategory,
  type ActivityAssemblyGoalItem,
  type ActivityAssemblyMode,
  type ActivityAssemblyPreviewResponse,
  type ActivityDifficultyFilter,
  type ActivityInventoryResponse,
  type ActivityPreviewQuestion,
  type CodingExerciseDifficulty,
  type CourseStudioJob,
  type ExerciseDifficulty,
  type KnowledgeChapter,
} from "@/lib/course-studio-api";
import { newId } from "@/lib/id";
import type { ObjectivePracticeKind, PracticeGoal } from "@/lib/types";
import { cn } from "cn";
import {
  ActivityAssemblyGapTable,
  ActivityAssemblyPreviewList,
  SHORT_KIND_LABELS,
} from "./activity-assembly-preview-list";
import { ActivityDraftReviewDialog } from "./activity-draft-review-dialog";
import { ActivitySwapDialog } from "./activity-swap-dialog";
import {
  BatchAiFillPanel,
  DEFAULT_GOAL_BASE,
  DEFAULT_GOAL_RESERVE,
  GOAL_POOL_PRESETS,
  type BatchAiFillPointItem,
  type BatchAiFillSlotItem,
  type PublishGateState,
} from "./activity-wizard-modal";
import { AiGenerateDialog } from "./ai-generate-dialog";
import {
  clearAssemblyDraftStorage,
  flushAssemblyDraft,
  loadInitialAssemblyDraft,
  removeAssemblyDraft,
  scheduleAssemblyDraftWrite,
  writeAssemblyDraft,
  type AssemblyDraftSnapshot,
} from "./assembly-draft-storage";

export { clearAssemblyDraftStorage };

const CATEGORY_CARDS: {
  key: ActivityAssemblyCategory;
  title: string;
  shortLabel: string;
  description: string;
  icon: typeof FileCheck2;
}[] = [
  {
    key: "assessment",
    title: "章节测验",
    shortLabel: "测验",
    description: "一次作答，计入正式成绩（最多 100 题），可混排客观题与 Python 编程题",
    icon: FileCheck2,
  },
  {
    key: "objective_practice",
    title: "客观题练习",
    shortLabel: "客观题练习",
    description: "支持知识点练习（动态抽题与巩固补星）或固定题单（整轮重刷取最高星），可选客观题与交互题",
    icon: ClipboardList,
  },
  {
    key: "programming_practice",
    title: "编程题练习",
    shortLabel: "编程题练习",
    description: "仅支持固定题单，选用含公开样例的 Python 编程题，按公开样例通过率计星，不涉及隐藏用例",
    icon: Code2,
  },
];

const SLOT_LABELS: Record<string, string> = {
  single_choice: "单选题",
  multiple_choice: "多选题",
  boolean: "判断题",
  fill: "填空题",
  interactive: "交互练习题",
  python: "Python 编程题",
  fill_code: "程序填空",
  debug: "程序改错",
  design: "程序设计",
  unspecified: "未分类编程题",
};

const OBJECTIVE_GOAL_KINDS: readonly ObjectivePracticeKind[] = [
  "single_choice",
  "multiple_choice",
  "boolean",
  "fill",
  "interactive",
];

const MAX_KP_SELECTION = 65;

const DIFFICULTY_OPTIONS: { value: ActivityDifficultyFilter; label: string }[] = [
  { value: "all", label: "全部难度" },
  { value: "易", label: "易" },
  { value: "中", label: "中" },
  { value: "难", label: "难" },
];

function defaultModeFor(category: ActivityAssemblyCategory): ActivityAssemblyMode {
  return category === "objective_practice" ? "goals" : "fixed";
}

function defaultQuotasFor(category: ActivityAssemblyCategory): Record<string, number> {
  if (category === "assessment") {
    return {
      single_choice: 5,
      multiple_choice: 2,
      boolean: 5,
      fill: 2,
      python: 1,
      fill_code: 0,
      debug: 0,
      design: 0,
      unspecified: 0,
    };
  }
  if (category === "objective_practice") {
    return {
      single_choice: 5,
      multiple_choice: 2,
      boolean: 3,
      fill: 2,
      interactive: 0,
    };
  }
  return {
    python: 3,
    fill_code: 1,
    debug: 1,
    design: 1,
    unspecified: 0,
  };
}

function visibleSlotsFor(category: ActivityAssemblyCategory, splitCoding: boolean): string[] {
  if (category === "objective_practice") {
    return ["single_choice", "multiple_choice", "boolean", "fill", "interactive"];
  }
  if (category === "programming_practice") {
    return splitCoding ? ["fill_code", "debug", "design", "unspecified"] : ["python"];
  }
  return splitCoding
    ? ["single_choice", "multiple_choice", "boolean", "fill", "fill_code", "debug", "design", "unspecified"]
    : ["single_choice", "multiple_choice", "boolean", "fill", "python"];
}

function defaultTitleFor(chapterTitle: string | undefined, category: ActivityAssemblyCategory): string {
  const shortLabel = CATEGORY_CARDS.find((c) => c.key === category)?.shortLabel ?? "活动";
  return [chapterTitle, shortLabel].filter(Boolean).join(" ");
}

function mapObjectiveDifficulty(difficulty: ActivityDifficultyFilter): ExerciseDifficulty {
  if (difficulty === "易") return "foundational";
  if (difficulty === "难") return "challenging";
  return "balanced";
}

function mapCodingDifficulty(difficulty: ActivityDifficultyFilter): CodingExerciseDifficulty {
  return difficulty === "all" ? "balanced" : difficulty;
}

export interface ActivityAssemblyTabProps {
  courseId: number;
  revision: number;
  initialChapterId?: number;
  initialCategory?: ActivityAssemblyCategory;
  onJobSubmitted: () => void;
  onOpenDraftBank?: () => void;
  onEditDraftQuestion?: (questionId: string, chapterId: number) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}

export function ActivityAssemblyTab(props: ActivityAssemblyTabProps) {
  return <ActivityAssemblyInner key={props.courseId} {...props} />;
}

function ActivityAssemblyInner({
  courseId,
  revision,
  initialChapterId,
  initialCategory,
  onJobSubmitted,
  onEditDraftQuestion,
  onOpenCoursewarePage,
}: ActivityAssemblyTabProps) {
  const [initialDraft] = useState(() =>
    loadInitialAssemblyDraft(courseId, initialChapterId, initialCategory),
  );
  const [chapters, setChapters] = useState<KnowledgeChapter[]>([]);
  const [chaptersLoading, setChaptersLoading] = useState(true);
  const [chaptersError, setChaptersError] = useState("");

  const [chapterId, setChapterId] = useState<number>(
    initialDraft?.chapterId ?? initialChapterId ?? 0,
  );
  const [category, setCategory] = useState<ActivityAssemblyCategory>(
    initialDraft?.category ?? initialCategory ?? "assessment",
  );
  const [mode, setMode] = useState<ActivityAssemblyMode>(() => {
    const startCategory = initialDraft?.category ?? initialCategory ?? "assessment";
    return startCategory === "objective_practice"
      ? (initialDraft?.mode ?? defaultModeFor(startCategory))
      : "fixed";
  });
  const [difficulty, setDifficulty] = useState<ActivityDifficultyFilter>(
    initialDraft?.difficulty ?? "all",
  );
  const [splitCoding, setSplitCoding] = useState(initialDraft?.splitCoding ?? false);
  const [assessmentOnly, setAssessmentOnly] = useState(true);

  const [title, setTitle] = useState(initialDraft?.title ?? "");
  const [titleEdited, setTitleEdited] = useState(initialDraft?.titleEdited ?? false);
  const [publishNow, setPublishNow] = useState(initialDraft?.publishNow ?? true);
  const [required, setRequired] = useState(initialDraft?.required ?? true);

  const [selectedKpIds, setSelectedKpIds] = useState<number[]>(initialDraft?.selectedKpIds ?? []);
  const [includeUntagged, setIncludeUntagged] = useState(initialDraft?.includeUntagged ?? false);
  const [quotas, setQuotas] = useState<Record<string, number>>(
    () => initialDraft?.quotas ?? defaultQuotasFor(initialCategory ?? "assessment"),
  );
  const [goalsMap, setGoalsMap] = useState<Record<number, ActivityAssemblyGoalItem>>(
    () => initialDraft?.goalsMap ?? {},
  );
  const [batchTotal, setBatchTotal] = useState(String(DEFAULT_GOAL_BASE));
  const [batchReserve, setBatchReserve] = useState(String(DEFAULT_GOAL_RESERVE));

  const [inventory, setInventory] = useState<ActivityInventoryResponse | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState("");
  const [inventoryTick, setInventoryTick] = useState(0);

  const [step, setStep] = useState<1 | 2>(initialDraft?.step ?? 1);
  const [preview, setPreview] = useState<ActivityAssemblyPreviewResponse | null>(
    initialDraft?.preview ?? null,
  );
  const [previewRevision, setPreviewRevision] = useState(revision);
  const [draftQuestions, setDraftQuestions] = useState<ActivityPreviewQuestion[]>(
    initialDraft?.draftQuestions ?? [],
  );
  const [manuallyEdited, setManuallyEdited] = useState(initialDraft?.manuallyEdited ?? false);
  const [persistEnabled, setPersistEnabled] = useState(Boolean(initialDraft));
  const [swapTarget, setSwapTarget] = useState<ActivityPreviewQuestion | null>(null);
  const [draftReviewOpen, setDraftReviewOpen] = useState(false);
  const [batchFillOpen, setBatchFillOpen] = useState(false);
  const [aiGenerateOpen, setAiGenerateOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "preview" | "fill_objective" | "fill_coding" | "save_draft" | "save_publish">("");
  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [createdBanner, setCreatedBanner] = useState<{ title: string; published: boolean } | null>(null);
  const [fillSubmittedAtPoll, setFillSubmittedAtPoll] = useState<number | null>(null);
  const sawActiveChapterFillRef = useRef(false);
  const hadCompletedFillJobRef = useRef(false);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const chapterIdRef = useRef(chapterId);
  const prevStepRef = useRef(step);
  const pendingRestoreRefreshRef = useRef(
    Boolean(initialDraft && initialDraft.step === 2 && initialDraft.chapterId > 0),
  );
  const preserveOnRefreshRef = useRef(
    Boolean(initialDraft?.preview?.mode === "fixed" && initialDraft.preview.ok && initialDraft.manuallyEdited),
  );

  const handleAiJobDone = useCallback((job: CourseStudioJob) => {
    if (isChapterAiFillJob(job, chapterIdRef.current)) {
      hadCompletedFillJobRef.current = true;
      setInventoryTick((n) => n + 1);
    }
  }, []);
  const studioJobs = useCourseStudioJobs(courseId, handleAiJobDone);
  const { pollCount: jobsPollCount, refresh: refreshStudioJobs } = studioJobs;
  const chapterActiveAiJobs = useMemo(
    () =>
      studioJobs.jobs.filter(
        (j) => isChapterAiFillJob(j, chapterId) && (j.status === "queued" || j.status === "running"),
      ),
    [studioJobs.jobs, chapterId],
  );
  const fillSubmittedPending =
    fillSubmittedAtPoll !== null && jobsPollCount <= fillSubmittedAtPoll;
  const isChapterFillRunning = chapterActiveAiJobs.length > 0 || fillSubmittedPending;
  const runningCount =
    chapterActiveAiJobs.length > 0 ? chapterActiveAiJobs.length : fillSubmittedPending ? 1 : 0;

  const handleFillSubmitted = useCallback(() => {
    setBatchFillOpen(false);
    setDraftReviewOpen(false);
    setFillSubmittedAtPoll(jobsPollCount);
    refreshStudioJobs();
    onJobSubmitted();
  }, [jobsPollCount, refreshStudioJobs, onJobSubmitted]);

  useEffect(() => () => {
    previewAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    const flush = () => {
      flushAssemblyDraft(courseId);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flush();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [courseId]);

  useEffect(() => {
    const controller = new AbortController();
    courseStudioApi
      .listKnowledge(courseId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const list = res.chapters;
        setChapters(list);
        setChaptersError("");
        setChaptersLoading(false);
        const current = chapterIdRef.current;
        if (current > 0 && list.some((c) => c.id === current)) {
          return;
        }
        const fallbackId =
          initialChapterId && list.some((c) => c.id === initialChapterId)
            ? initialChapterId
            : (list[0]?.id ?? 0);
        setChapterId(fallbackId);
        if (current > 0) {
          pendingRestoreRefreshRef.current = false;
          setStep(1);
          setPreview(null);
          setDraftQuestions([]);
          setSelectedKpIds([]);
          setIncludeUntagged(false);
          setGoalsMap({});
          setTitle("");
          setTitleEdited(false);
          setManuallyEdited(false);
          setPersistEnabled(false);
          if (initialDraft) removeAssemblyDraft(courseId);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setChaptersError(errorMessage(e));
          setChaptersLoading(false);
        }
      });
    return () => controller.abort();
  }, [courseId, initialChapterId, initialDraft]);

  const activeChapter = useMemo(
    () => chapters.find((c) => c.id === chapterId) ?? null,
    [chapters, chapterId],
  );

  const effectiveTitle = titleEdited ? title : defaultTitleFor(activeChapter?.title, category);

  const effectiveDifficulty: ActivityDifficultyFilter = mode === "fixed" ? difficulty : "all";

  useEffect(() => {
    if (!chapterId) return;
    const controller = new AbortController();
    setInventoryLoading(true);
    setInventoryError("");
    courseStudioApi
      .getActivityInventory(
        courseId,
        chapterId,
        category,
        effectiveDifficulty,
        controller.signal,
        category === "assessment" ? assessmentOnly : undefined,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const validPointIds = new Set(res.points.map((pt) => pt.id));
        setSelectedKpIds((prev) => {
          const next = prev.filter((id) => validPointIds.has(id));
          return next.length === prev.length ? prev : next;
        });
        setGoalsMap((prev) => {
          let dropped = false;
          const kept: Record<number, ActivityAssemblyGoalItem> = {};
          for (const [k, goal] of Object.entries(prev)) {
            const id = Number(k);
            if (validPointIds.has(id)) kept[id] = goal;
            else dropped = true;
          }
          return dropped ? kept : prev;
        });
        setInventory(res);
        setInventoryLoading(false);
        if (res.points.length === 0 && res.untagged_ready > 0) {
          setIncludeUntagged(true);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setInventory(null);
          setInventoryError(errorMessage(e));
          setInventoryLoading(false);
        }
      });
    return () => controller.abort();
  }, [courseId, chapterId, category, effectiveDifficulty, assessmentOnly, revision, inventoryTick]);

  const currentInventory = useMemo(() => {
    if (!inventory) return null;
    if (
      inventory.chapter_id !== chapterId
      || inventory.category !== category
      || inventory.difficulty !== effectiveDifficulty
    ) {
      return null;
    }
    return inventory;
  }, [inventory, chapterId, category, effectiveDifficulty]);

  const coursewareChapterHref = `/teacher/courseware?course=${courseId}${chapterId ? `&chapter=${chapterId}` : ""}`;

  const activeSlots = useMemo(() => visibleSlotsFor(category, splitCoding), [category, splitCoding]);

  const totalPlannedFixed = useMemo(
    () => activeSlots.reduce((sum, slot) => sum + Math.max(0, quotas[slot] ?? 0), 0),
    [activeSlots, quotas],
  );

  const allPointsSelected = Boolean(
    currentInventory
    && currentInventory.points.length > 0
    && selectedKpIds.length === currentInventory.points.length,
  );

  const isMultiKpSubset = useMemo(() => {
    if (!currentInventory) return false;
    if (selectedKpIds.length <= 1) return false;
    if (allPointsSelected) return false;
    return true;
  }, [currentInventory, selectedKpIds.length, allPointsSelected]);

  const slotAvailability = useMemo(() => {
    const ready: Record<string, number> = {};
    const draft: Record<string, number> = {};
    if (!currentInventory) return { ready, draft };

    const selectedSet = new Set(selectedKpIds);

    for (const slot of activeSlots) {
      if (allPointsSelected) {
        const totalR = currentInventory.ready_by_slot[slot] ?? 0;
        const totalD = currentInventory.draft_by_slot[slot] ?? 0;
        if (includeUntagged) {
          ready[slot] = totalR;
          draft[slot] = totalD;
        } else {
          ready[slot] = Math.max(0, totalR - (currentInventory.untagged_ready_by_slot[slot] ?? 0));
          draft[slot] = Math.max(0, totalD - (currentInventory.untagged_draft_by_slot[slot] ?? 0));
        }
        continue;
      }
      let r = 0;
      let d = 0;
      for (const pt of currentInventory.points) {
        if (selectedSet.has(pt.id)) {
          r += pt.ready_by_slot[slot] ?? 0;
          d += pt.draft_by_slot[slot] ?? 0;
        }
      }
      if (includeUntagged) {
        r += currentInventory.untagged_ready_by_slot[slot] ?? 0;
        d += currentInventory.untagged_draft_by_slot[slot] ?? 0;
      }
      ready[slot] = Math.min(r, currentInventory.ready_by_slot[slot] ?? r);
      draft[slot] = Math.min(d, currentInventory.draft_by_slot[slot] ?? d);
    }
    return { ready, draft };
  }, [currentInventory, selectedKpIds, includeUntagged, activeSlots, allPointsSelected]);

  function cancelPendingPreview() {
    previewSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setBusy((prev) => (prev === "preview" ? "" : prev));
  }

  function handleChapterChange(nextId: number) {
    cancelPendingPreview();
    setPersistEnabled(true);
    setChapterId(nextId);
    setInventory(null);
    setSelectedKpIds([]);
    setIncludeUntagged(false);
    setGoalsMap({});
    setStep(1);
    setPreview(null);
    setDraftQuestions([]);
    setManuallyEdited(false);
    setDraftReviewOpen(false);
    setBatchFillOpen(false);
    setFillSubmittedAtPoll(null);
    sawActiveChapterFillRef.current = false;
    hadCompletedFillJobRef.current = false;
    setCreatedBanner(null);
    setError("");
    setPreviewError("");
  }

  function handleCategoryChange(next: ActivityAssemblyCategory) {
    cancelPendingPreview();
    setPersistEnabled(true);
    setCategory(next);
    setMode(defaultModeFor(next));
    setSplitCoding(false);
    if (next === "assessment") {
      setAssessmentOnly(true);
    }
    setQuotas(defaultQuotasFor(next));
    setGoalsMap((prev) => {
      const cleaned: Record<number, ActivityAssemblyGoalItem> = {};
      for (const [key, goal] of Object.entries(prev)) {
        cleaned[Number(key)] = {
          knowledge_point_id: goal.knowledge_point_id,
          total: goal.total || DEFAULT_GOAL_BASE,
          reserve: goal.reserve ?? DEFAULT_GOAL_RESERVE,
          by_kind: {},
        };
      }
      return cleaned;
    });
    setStep(1);
    setPreview(null);
    setDraftQuestions([]);
    setManuallyEdited(false);
    setDraftReviewOpen(false);
    setBatchFillOpen(false);
    setCreatedBanner(null);
    setError("");
    setPreviewError("");
  }

  function handleModeChange(next: ActivityAssemblyMode) {
    if (category !== "objective_practice") return;
    cancelPendingPreview();
    setPersistEnabled(true);
    setMode(next);
    setStep(1);
    setPreview(null);
    setDraftQuestions([]);
    setManuallyEdited(false);
    setDraftReviewOpen(false);
    setCreatedBanner(null);
    setError("");
    setPreviewError("");
  }

  function togglePoint(pointId: number, checked: boolean) {
    setPersistEnabled(true);
    setSelectedKpIds((prev) => {
      if (checked) {
        if (prev.includes(pointId) || prev.length >= MAX_KP_SELECTION) return prev;
        return [...prev, pointId];
      }
      return prev.filter((id) => id !== pointId);
    });
    if (checked) {
      setGoalsMap((prev) =>
        prev[pointId]
          ? prev
          : {
              ...prev,
              [pointId]: {
                knowledge_point_id: pointId,
                total: DEFAULT_GOAL_BASE,
                reserve: DEFAULT_GOAL_RESERVE,
                by_kind: {},
              },
            },
      );
    }
  }

  function selectAllPoints() {
    if (!currentInventory) return;
    setPersistEnabled(true);
    const allIds = currentInventory.points.slice(0, MAX_KP_SELECTION).map((pt) => pt.id);
    setSelectedKpIds(allIds);
    setGoalsMap((prev) => {
      const next = { ...prev };
      for (const pid of allIds) {
        if (!next[pid]) {
          next[pid] = {
            knowledge_point_id: pid,
            total: DEFAULT_GOAL_BASE,
            reserve: DEFAULT_GOAL_RESERVE,
            by_kind: {},
          };
        }
      }
      return next;
    });
  }

  function clearAllPoints() {
    setPersistEnabled(true);
    setSelectedKpIds([]);
  }

  function updateGoal(
    pointId: number,
    updater: (prev: ActivityAssemblyGoalItem) => ActivityAssemblyGoalItem,
  ) {
    setPersistEnabled(true);
    setGoalsMap((prev) => {
      const current = prev[pointId] ?? {
        knowledge_point_id: pointId,
        total: DEFAULT_GOAL_BASE,
        reserve: DEFAULT_GOAL_RESERVE,
        by_kind: {},
      };
      return { ...prev, [pointId]: updater(current) };
    });
  }

  function applyGoalPreset(base: number, reserve: number) {
    setBatchTotal(String(base));
    setBatchReserve(String(reserve));
    setPersistEnabled(true);
    setGoalsMap((prev) => {
      const next = { ...prev };
      for (const pid of selectedKpIds) {
        const existing = next[pid] ?? { knowledge_point_id: pid, total: base, reserve, by_kind: {} };
        next[pid] = { ...existing, total: base, reserve };
      }
      return next;
    });
  }

  function applyBatchGoalTotal() {
    const num = Number(batchTotal);
    const resNum = batchReserve.trim() === "" ? 0 : Number(batchReserve);
    if (!Number.isInteger(num) || num < 1 || num > 500) return;
    if (!Number.isInteger(resNum) || resNum < 0 || resNum > 500) return;
    setPersistEnabled(true);
    setGoalsMap((prev) => {
      const next = { ...prev };
      for (const pid of selectedKpIds) {
        const existing = next[pid] ?? { knowledge_point_id: pid, total: num, reserve: resNum, by_kind: {} };
        next[pid] = { ...existing, total: num, reserve: resNum };
      }
      return next;
    });
  }

  const goalsList = useMemo<ActivityAssemblyGoalItem[]>(() => {
    const orderedIds = currentInventory
      ? currentInventory.points.filter((pt) => selectedKpIds.includes(pt.id)).map((pt) => pt.id)
      : selectedKpIds;
    return orderedIds.slice(0, MAX_KP_SELECTION).map((pid) => {
      const raw = goalsMap[pid] ?? {
        knowledge_point_id: pid,
        total: DEFAULT_GOAL_BASE,
        reserve: DEFAULT_GOAL_RESERVE,
        by_kind: {},
      };
      const cleanedByKind: PracticeGoal["by_kind"] = {};
      for (const [k, v] of Object.entries(raw.by_kind)) {
        if (k !== "python" && typeof v === "number" && v > 0) {
          cleanedByKind[k as ObjectivePracticeKind] = Math.min(500, Math.floor(v));
        }
      }
      return {
        knowledge_point_id: pid,
        total: Math.min(500, Math.max(0, Math.floor(raw.total || 0))),
        reserve: Math.min(500, Math.max(0, Math.floor(raw.reserve ?? DEFAULT_GOAL_RESERVE))),
        by_kind: cleanedByKind,
      };
    });
  }, [currentInventory, selectedKpIds, goalsMap]);

  const totalGoalRequired = useMemo(
    () =>
      goalsList.reduce((sum, g) => {
        const byKindSum = Object.values(g.by_kind).reduce((acc, n) => acc + (n ?? 0), 0);
        return sum + Math.max(g.total, byKindSum);
      }, 0),
    [goalsList],
  );
  const totalGoalReserve = useMemo(
    () => goalsList.reduce((sum, g) => sum + (g.reserve ?? 0), 0),
    [goalsList],
  );

  async function runPreview(opts?: {
    excludeIds?: string[];
    advance?: boolean;
    preserveDraftQuestions?: boolean;
  }) {
    if (!chapterId) return;
    if (!effectiveTitle.trim()) {
      setError("请填写活动名称。");
      return;
    }
    if (mode === "fixed") {
      if (selectedKpIds.length === 0 && !includeUntagged) {
        setError("请至少选择一个知识点，或勾选包含未关联知识点的本章题目。");
        return;
      }
      if (totalPlannedFixed <= 0) {
        setError("请至少设置一种题型的抽题数量。");
        return;
      }
      if (category === "assessment" && totalPlannedFixed > 100) {
        setError("章节测验最多选择 100 道题，请调小各题型抽题数量。");
        return;
      }
    } else {
      if (goalsList.length === 0) {
        setError("请至少选择一个知识点以配置练习目标。");
        return;
      }
      const emptyGoal = goalsList.find(
        (g) => g.total <= 0 && !Object.values(g.by_kind).some((cnt) => (cnt ?? 0) > 0),
      );
      if (emptyGoal) {
        const ptTitle = currentInventory?.points.find((p) => p.id === emptyGoal.knowledge_point_id)?.title ?? "知识点";
        setError(`请为「${ptTitle}」设置每轮出题数或至少一种题型要求。`);
        return;
      }
    }

    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const seq = ++previewSeqRef.current;

    setBusy("preview");
    setError("");
    setPreviewError("");
    setCreatedBanner(null);
    if (opts?.advance) setPersistEnabled(true);
    try {
      const activeQuotas: Record<string, number> = {};
      if (mode === "fixed") {
        for (const slot of activeSlots) {
          const cap = category === "assessment" ? 100 : 500;
          const val = Math.min(cap, Math.max(0, Math.floor(quotas[slot] ?? 0)));
          if (val > 0) activeQuotas[slot] = val;
        }
      }
      const res = await courseStudioApi.previewActivityAssembly(
        courseId,
        {
          chapter_id: chapterId,
          category,
          mode,
          difficulty: effectiveDifficulty,
          knowledge_point_ids: selectedKpIds.slice(0, MAX_KP_SELECTION),
          include_untagged: mode === "fixed" ? includeUntagged : false,
          ...(category === "assessment" ? { assessment_only: assessmentOnly } : {}),
          ...(mode === "fixed" ? { quotas: activeQuotas } : { goals: goalsList }),
          ...(opts?.excludeIds?.length ? { exclude_question_ids: opts.excludeIds.slice(0, 500) } : {}),
          ...(opts?.preserveDraftQuestions && mode === "fixed" && draftQuestions.length > 0
            ? { keep_question_ids: draftQuestions.map((q) => q.id).slice(0, 500) }
            : {}),
        },
        controller.signal,
      );
      if (controller.signal.aborted || seq !== previewSeqRef.current) return;
      setPreviewError("");
      setPreview(res);
      setPreviewRevision(revision);
      if (res.mode === "fixed") {
        if (!opts?.preserveDraftQuestions || !res.ok) {
          setDraftQuestions(res.questions);
          setManuallyEdited(false);
        } else if (res.invalid_keep_question_ids && res.invalid_keep_question_ids.length > 0) {
          const invalidSet = new Set(res.invalid_keep_question_ids);
          setDraftQuestions((prev) => prev.filter((q) => !invalidSet.has(q.id)));
          toast.add({
            title: `题库已变更，已自动移出 ${res.invalid_keep_question_ids.length} 道不再适用或已被同章其他活动选用的题目，请核对题单或重新抽题`,
            type: "info",
          });
        }
      }
      if (opts?.advance) setStep(2);
    } catch (e) {
      if (controller.signal.aborted || seq !== previewSeqRef.current) return;
      const msg = errorMessage(e);
      setPreviewError(msg);
      setError(msg);
    } finally {
      if (seq === previewSeqRef.current) {
        setBusy((prev) => (prev === "preview" ? "" : prev));
      }
    }
  }

  const runPreviewRef = useRef(runPreview);
  useEffect(() => {
    chapterIdRef.current = chapterId;
    runPreviewRef.current = runPreview;
    preserveOnRefreshRef.current = Boolean(preview?.mode === "fixed" && preview.ok && manuallyEdited);
  });

  useEffect(() => {
    if (chapterActiveAiJobs.length > 0) {
      sawActiveChapterFillRef.current = true;
      return;
    }
    if (!fillSubmittedPending && (sawActiveChapterFillRef.current || hadCompletedFillJobRef.current)) {
      const completed = hadCompletedFillJobRef.current;
      sawActiveChapterFillRef.current = false;
      hadCompletedFillJobRef.current = false;
      setInventoryTick((n) => n + 1);
      if (step === 2 && !createdBanner) {
        void runPreviewRef.current({
          preserveDraftQuestions: preserveOnRefreshRef.current,
        });
      }
      if (completed) {
        toast.add({ title: "AI 批量补题已全部完成，现可统一审校草稿", type: "success" });
      }
    }
  }, [chapterActiveAiJobs.length, fillSubmittedPending, jobsPollCount, step, createdBanner]);

  useEffect(() => {
    if (chaptersLoading || !currentInventory || !chapterId || step !== 2) return;
    const isRestore = pendingRestoreRefreshRef.current;
    const isRevisionRefresh = !isRestore && !createdBanner && revision > previewRevision;
    if (!isRestore && !isRevisionRefresh) return;
    if (isRestore) pendingRestoreRefreshRef.current = false;

    const scopeEmpty =
      mode === "fixed" ? (selectedKpIds.length === 0 && !includeUntagged) : selectedKpIds.length === 0;
    if (scopeEmpty) {
      setStep(1);
      setPreview(null);
      setDraftQuestions([]);
      setManuallyEdited(false);
      setError("此前勾选的知识点已变更或删除，请重新确认范围。");
      return;
    }

    if (chapters.some((c) => c.id === chapterId)) {
      void runPreviewRef.current({
        preserveDraftQuestions: preserveOnRefreshRef.current,
      });
    }
  }, [
    chaptersLoading,
    currentInventory,
    chapters,
    chapterId,
    step,
    createdBanner,
    revision,
    previewRevision,
    mode,
    selectedKpIds.length,
    includeUntagged,
  ]);

  useEffect(() => {
    const stepChanged = prevStepRef.current !== step;
    prevStepRef.current = step;
    if (!persistEnabled || !chapterId || createdBanner) return;
    const snapshot: AssemblyDraftSnapshot = {
      v: 1,
      chapterId,
      category,
      mode,
      difficulty,
      splitCoding,
      title,
      titleEdited,
      publishNow,
      required,
      selectedKpIds,
      includeUntagged,
      quotas,
      goalsMap,
      step,
      preview,
      draftQuestions,
      manuallyEdited,
    };
    if (stepChanged) {
      writeAssemblyDraft(courseId, snapshot);
    } else {
      scheduleAssemblyDraftWrite(courseId, snapshot);
    }
  }, [
    persistEnabled,
    courseId,
    createdBanner,
    chapterId,
    category,
    mode,
    difficulty,
    splitCoding,
    title,
    titleEdited,
    publishNow,
    required,
    selectedKpIds,
    includeUntagged,
    quotas,
    goalsMap,
    step,
    preview,
    draftQuestions,
    manuallyEdited,
  ]);

  async function fillObjectiveGaps() {
    if (!preview || !chapterId) return;
    const hasPointQuotas = preview.ai_point_quotas.length > 0;
    const hasCounts = Object.keys(preview.ai_objective_counts).length > 0;
    if (!hasPointQuotas && !hasCounts) return;

    setBusy("fill_objective");
    setError("");
    try {
      await courseStudioApi.generateExercises(courseId, chapterId, {
        ...(hasPointQuotas
          ? { point_quotas: preview.ai_point_quotas }
          : { counts: preview.ai_objective_counts }),
        difficulty: mapObjectiveDifficulty(effectiveDifficulty),
        usage: category === "assessment" ? "assessment" : "both",
      });
      toast.add({ title: "已提交 AI 客观题补题任务", type: "success" });
      handleFillSubmitted();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function fillCodingGaps() {
    if (!preview || !chapterId) return;
    if (Object.keys(preview.ai_coding_counts).length === 0) return;

    setBusy("fill_coding");
    setError("");
    try {
      await courseStudioApi.generateCodingExercises(courseId, chapterId, {
        counts: {
          fill_code: preview.ai_coding_counts.fill_code ?? 0,
          debug: preview.ai_coding_counts.debug ?? 0,
          design: preview.ai_coding_counts.design ?? 0,
        },
        difficulty: mapCodingDifficulty(effectiveDifficulty),
        usage: category === "assessment" ? "assessment" : "both",
        ...(preview.ai_knowledge_point_ids.length > 0
          ? { knowledge_point_ids: preview.ai_knowledge_point_ids.slice(0, 20) }
          : {}),
        enable_blind_solve: true,
      });
      toast.add({ title: "已提交 AI 编程题补题任务", type: "success" });
      handleFillSubmitted();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  const moveQuestion = useCallback((index: number, delta: -1 | 1) => {
    setCreatedBanner(null);
    setManuallyEdited(true);
    setPersistEnabled(true);
    setDraftQuestions((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[nextIndex]] = [copy[nextIndex], copy[index]];
      return copy;
    });
  }, []);

  function replaceQuestion(oldId: string, candidate: ActivityPreviewQuestion) {
    setCreatedBanner(null);
    setManuallyEdited(true);
    setPersistEnabled(true);
    setDraftQuestions((prev) => prev.map((q) => (q.id === oldId ? candidate : q)));
    toast.add({ title: "已替换为新题目", type: "success" });
  }

  const removeQuestion = useCallback((id: string) => {
    setCreatedBanner(null);
    setManuallyEdited(true);
    setPersistEnabled(true);
    setDraftQuestions((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const currentPointsRef = useRef(currentInventory?.points ?? []);
  currentPointsRef.current = currentInventory?.points ?? [];

  const sortQuestions = useCallback((by: "kind" | "point" | "title") => {
    const kpOrder = new Map(currentPointsRef.current.map((pt, i) => [pt.id, i]));
    const kindKeys = Object.keys(kinds);
    const codingKeys = Object.keys(codingTypeLabels);

    setCreatedBanner(null);
    setManuallyEdited(true);
    setPersistEnabled(true);
    setDraftQuestions((prev) => {
      const copy = [...prev];
      if (by === "title") {
        copy.sort((a, b) => a.title.localeCompare(b.title, "zh-CN", { numeric: true }));
      } else if (by === "point") {
        const rankOf = (q: ActivityPreviewQuestion) => {
          const ranks = q.knowledge_point_ids.map((id) => kpOrder.get(id) ?? kpOrder.size);
          return ranks.length ? Math.min(...ranks) : kpOrder.size;
        };
        copy.sort((a, b) => rankOf(a) - rankOf(b));
      } else {
        const rankOf = (q: ActivityPreviewQuestion) => {
          const typeIdx = kindKeys.indexOf(q.kind);
          const subIdx = codingKeys.indexOf(q.coding_type);
          return (typeIdx < 0 ? 99 : typeIdx) * 10 + (subIdx < 0 ? 9 : subIdx);
        };
        copy.sort((a, b) => rankOf(a) - rankOf(b));
      }
      return copy;
    });
  }, []);

  const draftQuestionsRef = useRef(draftQuestions);
  draftQuestionsRef.current = draftQuestions;

  const handleRerollPreview = useCallback(() => {
    void runPreviewRef.current({
      excludeIds: draftQuestionsRef.current.map((q) => q.id).slice(0, 500),
    });
  }, []);

  const runtimeGoals = useMemo<PracticeGoal[]>(
    () =>
      goalsList.map(({ knowledge_point_id, total, by_kind }) => ({
        knowledge_point_id,
        total,
        by_kind,
      })),
    [goalsList],
  );

  const publishGate = useMemo<PublishGateState>(() => {
    if (busy === "preview") {
      return { status: "blocked", reason: "正在核验题库可用数与抽题方案，请稍候…" };
    }
    if (previewError) {
      return { status: "blocked", reason: `题库检测失败（${previewError}），暂不可发布，请重新检测或先保存为草稿。` };
    }
    if (!preview || preview.mode !== mode) {
      return { status: "blocked", reason: "尚未完成当前配置的题库检测，暂不可发布，请先重新检测或保存草稿。" };
    }
    if (mode === "goals") {
      if (goalsList.length === 0) {
        return { status: "blocked", reason: "尚未勾选知识点，暂不可发布，请先返回选择知识点。" };
      }
      const evaluated = goalsList.map((g) => {
        const row = preview.goal_rows.find((r) => r.knowledge_point_id === g.knowledge_point_id);
        const pt = currentInventory?.points.find((p) => p.id === g.knowledge_point_id);
        const byKindSum = Object.values(g.by_kind).reduce((acc, n) => acc + (n ?? 0), 0);
        const base = row ? row.required_total : Math.max(g.total, byKindSum);
        const buffer = row ? (row.reserve ?? 0) : (g.reserve ?? DEFAULT_GOAL_RESERVE);
        const avail = row ? row.available_ready : (pt?.ready_total ?? 0);
        const kpTitle = row?.title ?? pt?.title ?? `知识点 #${g.knowledge_point_id}`;
        const hasByKindShortage = row
          ? Object.values(row.by_kind_shortages).some((v) => v > 0)
          : false;
        return {
          title: kpTitle,
          base,
          buffer,
          avail,
          hasByKindShortage,
          meetsBase: base > 0 && avail >= base && !hasByKindShortage,
          meetsFull: base > 0 && avail >= base + buffer && !hasByKindShortage,
        };
      });

      const baseShort = evaluated.filter((e) => !e.meetsBase);
      if (baseShort.length > 0) {
        const first = baseShort[0];
        const detail =
          first.base <= 0
            ? `${first.title} 基础题数需大于 0`
            : first.hasByKindShortage && first.avail >= first.base
              ? `${first.title} 未满足指定题型数量要求`
              : `${first.title} 仅 ${first.avail} 题 / 需基础 ${first.base} 题`;
        const suffix = baseShort.length > 1 ? `等 ${baseShort.length} 个知识点` : "";
        return {
          status: "blocked",
          reason: `部分知识点可用题不足基础要求（如 ${detail}${suffix}），仅可保存草稿或先 AI 补题。`,
        };
      }

      if (!preview.ok && preview.feasible_goals) {
        const byId = new Map(preview.feasible_goals.map((fg) => [fg.knowledge_point_id, fg]));
        const baseFeasible = goalsList.every((g) => {
          const f = byId.get(g.knowledge_point_id);
          if (!f || f.total < g.total) return false;
          return Object.entries(g.by_kind).every(([k, cnt]) => {
            if (!cnt || cnt <= 0) return true;
            return (f.by_kind[k as ObjectivePracticeKind] ?? 0) >= cnt;
          });
        });
        if (!baseFeasible) {
          return {
            status: "blocked",
            reason: "多个知识点共用了同一批题目，不重复抽题时无法同时满足基础题数要求，可先保存草稿或 AI 补题。",
          };
        }
      }

      const bufferShort = evaluated.filter((e) => !e.meetsFull);
      if (bufferShort.length > 0 || !preview.ok) {
        return {
          status: "degraded",
          reason: "所有知识点均满足基础题数，部分知识点补充池不足，将按现有题池发布。",
        };
      }
      return {
        status: "full",
        reason: "全部知识点基础题数与补充池均已满足，可直接创建并发布。",
      };
    }

    if (draftQuestions.length === 0) {
      return {
        status: "blocked",
        reason: "当前已选题单为 0 题，暂不可发布，可先保存草稿或补题后重新检测。",
      };
    }
    if (category === "assessment" && draftQuestions.length > 100) {
      return {
        status: "blocked",
        reason: `章节测验最多 100 题（当前已选 ${draftQuestions.length} 题），请减少题目后再发布。`,
      };
    }
    if (!preview.ok || (manuallyEdited && draftQuestions.length < preview.total_requested)) {
      return {
        status: "degraded",
        reason: `当前已选 ${draftQuestions.length} 题，少于目标配额 ${preview.total_requested} 题，将按现有题单发布。`,
      };
    }
    return {
      status: "full",
      reason: "已选题数满足目标配额，可直接创建并发布。",
    };
  }, [busy, previewError, preview, mode, goalsList, currentInventory, draftQuestions.length, category, manuallyEdited]);

  async function saveActivity(published: boolean) {
    if (!chapterId) return;
    const trimmedTitle = effectiveTitle.trim();
    if (!trimmedTitle) {
      setError("请填写活动名称。");
      return;
    }
    if (published && publishGate.status === "blocked") {
      setError(publishGate.reason);
      return;
    }

    setBusy(published ? "save_publish" : "save_draft");
    setError("");
    try {
      const id = newId("activity");
      if (mode === "fixed") {
        const kind = category === "assessment" ? "assessment" : "practice";
        await api.post(scoped("/teacher/activities", courseId), {
          id,
          chapter_id: chapterId,
          title: trimmedTitle,
          kind,
          ...(kind === "practice"
            ? {
                practice_kind: category === "programming_practice" ? "programming" : "objective",
                required,
                practice_rules: null,
              }
            : { required: true }),
          published,
          question_ids: draftQuestions.map((q) => q.id),
          knowledge_point_ids: selectedKpIds.slice(0, MAX_KP_SELECTION),
        });
      } else {
        await api.post(scoped("/teacher/activities", courseId), {
          id,
          chapter_id: chapterId,
          title: trimmedTitle,
          kind: "practice",
          practice_kind: "objective",
          required,
          published,
          knowledge_point_ids: runtimeGoals.map((g) => g.knowledge_point_id),
          practice_rules: { goals: runtimeGoals },
        });
      }
      const successTitle = !published
        ? "活动草稿已保存"
        : publishGate.status === "degraded"
          ? mode === "fixed"
            ? `已按现有 ${draftQuestions.length} 题发布活动`
            : "已按现有题池发布活动"
          : "活动已创建并发布到本章任务";
      toast.add({
        title: successTitle,
        type: "success",
      });
      setPersistEnabled(false);
      removeAssemblyDraft(courseId);
      setCreatedBanner({ title: trimmedTitle, published });
      setInventoryTick((n) => n + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  function resetForNext() {
    setPersistEnabled(false);
    setManuallyEdited(false);
    setDraftReviewOpen(false);
    removeAssemblyDraft(courseId);
    setStep(1);
    setPreview(null);
    setDraftQuestions([]);
    setCreatedBanner(null);
    setTitleEdited(false);
    setTitle("");
    setError("");
    setPreviewError("");
  }

  const draftQuestionIds = useMemo(
    () => draftQuestions.map((q) => q.id),
    [draftQuestions],
  );

  const liveCoverage = useMemo(() => {
    if (!preview) return { covered: 0, total: 0 };
    if (preview.mode !== "fixed") return preview.knowledge_coverage;
    const targetSet = new Set(selectedKpIds);
    const covered = new Set<number>();
    for (const q of draftQuestions) {
      for (const kid of q.knowledge_point_ids) {
        if (targetSet.has(kid)) covered.add(kid);
      }
    }
    return { covered: covered.size, total: selectedKpIds.length };
  }, [preview, draftQuestions, selectedKpIds]);

  const hasObjectiveAiGap = Boolean(
    preview && (Object.keys(preview.ai_objective_counts).length > 0 || preview.ai_point_quotas.length > 0),
  );
  const hasCodingAiGap = Boolean(preview && Object.keys(preview.ai_coding_counts).length > 0);
  const unsupportedShortageLabels = useMemo(() => {
    if (!preview || preview.ok) return [];
    if (preview.mode === "fixed") {
      return preview.slot_rows.filter((r) => r.shortage > 0 && !r.ai_supported).map((r) => r.label);
    }
    const hasInteractiveGoalShort = preview.goal_rows.some(
      (r) => (r.by_kind_shortages.interactive ?? 0) > 0,
    );
    return hasInteractiveGoalShort ? ["交互练习题"] : [];
  }, [preview]);
  const validGoalsReady =
    goalsList.length > 0
    && goalsList.every((g) => g.total > 0 || Object.values(g.by_kind).some((cnt) => (cnt ?? 0) > 0));
  const fixedListEmptied = Boolean(preview && preview.mode === "fixed" && draftQuestions.length === 0);
  const canSaveDraft =
    !createdBanner && (mode === "fixed" ? true : validGoalsReady);
  const canPublish = !createdBanner && publishGate.status !== "blocked";
  const publishButtonLabel =
    busy === "save_publish"
      ? "发布中…"
      : publishGate.status === "degraded"
        ? "按现有题池发布"
        : "创建并发布";

  const batchFillPoints = useMemo<BatchAiFillPointItem[]>(() => {
    const pts = currentInventory?.points ?? [];
    const selectedSet = new Set(selectedKpIds);
    return pts.map((pt) => {
      const goal = goalsMap[pt.id] ?? {
        knowledge_point_id: pt.id,
        total: DEFAULT_GOAL_BASE,
        reserve: DEFAULT_GOAL_RESERVE,
        by_kind: {},
      };
      const byKindSum = Object.values(goal.by_kind).reduce((acc, n) => acc + (n ?? 0), 0);
      const selected = selectedSet.has(pt.id);
      const need = selected ? Math.max(goal.total, byKindSum) + (goal.reserve ?? DEFAULT_GOAL_RESERVE) : 0;
      const previewRow = preview?.mode === "goals"
        ? preview.goal_rows.find((r) => r.knowledge_point_id === pt.id)
        : undefined;
      return {
        id: pt.id,
        title: pt.title,
        available: previewRow?.available_ready ?? pt.ready_total,
        gap: previewRow ? previewRow.shortage : Math.max(0, need - pt.ready_total),
        selected,
      };
    });
  }, [currentInventory, selectedKpIds, goalsMap, preview]);

  const batchFillSlots = useMemo<BatchAiFillSlotItem[]>(() => {
    return activeSlots.map((slot) => {
      const previewRow = preview?.mode === "fixed"
        ? preview.slot_rows.find((r) => r.slot === slot)
        : undefined;
      const avail = previewRow?.available_ready ?? (slotAvailability.ready[slot] ?? 0);
      const need = previewRow?.requested ?? Math.max(0, quotas[slot] ?? 0);
      return {
        slot,
        label: SLOT_LABELS[slot] ?? slot,
        available: avail,
        gap: previewRow ? previewRow.shortage : Math.max(0, need - avail),
      };
    });
  }, [activeSlots, preview, slotAvailability.ready, quotas]);

  if (chaptersLoading) {
    return <TableSkeleton framed={false} rows={4} />;
  }

  if (chaptersError) {
    return <ErrorNotice message={chaptersError} />;
  }

  if (chapters.length === 0) {
    return (
      <Empty
        title="课程暂无章节"
        description="请先在「备课与章节」中创建章节并准备题目，再回到此处组装学习活动。"
      />
    );
  }

  const activeCategoryTitle =
    CATEGORY_CARDS.find((c) => c.key === category)?.title ?? "当前活动";

  const runningDraftCount =
    step === 2 && preview ? preview.total_draft_available : (currentInventory?.total_draft ?? 0);

  const fillRunningBannerNode = (
    <Alert variant="info">
      <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1 text-xs leading-relaxed">
          <div className="font-medium">
            AI 正在后台批量补题中（{runningCount} 个任务进行中
            {runningDraftCount > 0 ? `，已生成 ${runningDraftCount} 道草稿` : ""}）…
          </div>
          <div className="text-muted-foreground">
            全部生成完成后将自动刷新并统一开放审校。现在可先保存草稿稍后再回来看，或在顶部「待处理」查看进度。
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="bg-background"
            disabled
          >
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            补题进行中…
          </Button>
          <Button
            type="button"
            size="xs"
            variant="default"
            disabled={Boolean(busy) || !canSaveDraft}
            onClick={() => void saveActivity(false)}
          >
            <Save aria-hidden="true" />
            保存草稿
          </Button>
        </div>
      </div>
    </Alert>
  );

  return (
    <div className="space-y-6">
      <section className="space-y-5" aria-label="活动组卷工作台">
        <ErrorNotice message={error || inventoryError} />

        {createdBanner && (
          <Alert variant="success" role="status">
            <CheckCircle2 aria-hidden="true" />
            <div className="col-start-2 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm">
                活动「<strong>{createdBanner.title}</strong>」
                {createdBanner.published ? "已发布到本章任务。" : "已保存为草稿。"}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ButtonLink size="sm" href={coursewareChapterHref}>
                  <ExternalLink aria-hidden="true" />
                  前往备课与章节查看
                </ButtonLink>
                <Button type="button" size="sm" variant="outline" onClick={resetForNext}>
                  <Plus aria-hidden="true" />
                  继续组建下一个活动
                </Button>
              </div>
            </div>
          </Alert>
        )}

        {step === 1 ? (
          <div className="space-y-4">
            <Card size="sm">
              <CardHeader className="border-b">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>基础配置与活动类型</CardTitle>
                    <Badge variant="secondary" className="tabular-nums">
                      步骤 {step} / 2
                    </Badge>
                    {isChapterFillRunning && (
                      <Badge variant="info" className="gap-1">
                        <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        {runningCount} 个 AI 补题任务运行中
                      </Badge>
                    )}
                  </div>
                  {currentInventory && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      本章已有{" "}
                      <strong className="font-medium text-foreground">
                        {currentInventory.existing_activities.length}
                      </strong>{" "}
                      个活动
                    </span>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                {/* Row 1: 目标章节、活动名称、发布选项 */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="field !mb-0">
                    <Label htmlFor="assembly-chapter">目标章节</Label>
                    <SelectField
                      id="assembly-chapter"
                      value={String(chapterId)}
                      onValueChange={(v) => handleChapterChange(Number(v))}
                    >
                      {chapters.map((ch) => (
                        <option key={ch.id} value={String(ch.id)}>
                          {formatChapterLabel(ch.title, ch.order_index, " · ")}
                        </option>
                      ))}
                    </SelectField>
                  </div>
                  <div className="field !mb-0">
                    <Label htmlFor="assembly-title">活动名称</Label>
                    <Input
                      id="assembly-title"
                      maxLength={200}
                      value={effectiveTitle}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        setTitleEdited(true);
                        setPersistEnabled(true);
                      }}
                    />
                  </div>
                  <div className="field !mb-0">
                    <Label htmlFor="assembly-publish">默认发布状态</Label>
                    <SelectField
                      id="assembly-publish"
                      value={publishNow ? "published" : "draft"}
                      onValueChange={(v) => {
                        setPublishNow(v === "published");
                        setPersistEnabled(true);
                      }}
                    >
                      <option value="published">立即发布</option>
                      <option value="draft">保存为草稿</option>
                    </SelectField>
                  </div>
                </div>

                {category !== "assessment" && (
                  <div className="flex flex-wrap items-center gap-4 text-sm">
                    <label className="flex cursor-pointer items-center gap-2">
                      <Checkbox
                        checked={required}
                        onCheckedChange={(checked: boolean) => {
                          setRequired(checked);
                          setPersistEnabled(true);
                        }}
                      />
                      <span>必做练习</span>
                    </label>
                    <span className="text-xs text-muted-foreground">
                      勾选后计入本章必做任务与星级门槛；取消勾选则作为选做练习（额外 +3★ 可补位）。
                    </span>
                  </div>
                )}

                {/* Row 2: 活动类型卡片 */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">活动类型</h3>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {CATEGORY_CARDS.map((card) => {
                      const Icon = card.icon;
                      const active = category === card.key;
                      return (
                        <button
                          key={card.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleCategoryChange(card.key)}
                          className={`flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors motion-reduce:transition-none ${
                            active
                              ? "border-primary bg-accent/60 shadow-2xs"
                              : "border-border bg-background hover:bg-muted/40"
                          }`}
                        >
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <Icon size={16} aria-hidden="true" />
                            <span>{card.title}</span>
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {card.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Row 3: 练习出题方式 */}
                {category === "objective_practice" && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold">出题方式</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        aria-pressed={mode === "goals"}
                        onClick={() => handleModeChange("goals")}
                        className={`rounded-lg border p-3 text-left text-sm transition-colors motion-reduce:transition-none ${
                          mode === "goals"
                            ? "border-primary bg-accent/60 shadow-2xs"
                            : "border-border bg-background hover:bg-muted/40"
                        }`}
                      >
                        <div className="font-medium">知识点练习</div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          按知识点设定每轮出题数，支持答错同页巩固与薄弱点补星，并检测跨知识点题库充足性。
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-pressed={mode === "fixed"}
                        onClick={() => handleModeChange("fixed")}
                        className={`rounded-lg border p-3 text-left text-sm transition-colors motion-reduce:transition-none ${
                          mode === "fixed"
                            ? "border-primary bg-accent/60 shadow-2xs"
                            : "border-border bg-background hover:bg-muted/40"
                        }`}
                      >
                        <div className="font-medium">固定题单</div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          按题型配比从题库均衡抽取固定题目列表，允许学生整轮重刷取最高星，支持逐题预览、换题与调序。
                        </p>
                      </button>
                    </div>
                  </div>
                )}
                {category === "programming_practice" && (
                  <Alert variant="info" role="note">
                    <Info aria-hidden="true" />
                    <AlertDescription>
                      出题方式：固定题单（编程题练习不支持按知识点规则出题，按公开样例通过率计星，不涉及隐藏用例）。
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>
            </Card>

            {isChapterFillRunning ? (
              fillRunningBannerNode
            ) : currentInventory && currentInventory.total_ready === 0 ? (
              <Alert variant="warning" role="status">
                <AlertTriangle aria-hidden="true" />
                <AlertTitle>本章暂无可用于「{activeCategoryTitle}」的已审题目</AlertTitle>
                <AlertDescription className="mt-1 space-y-2">
                  <p>
                    {currentInventory.total_draft > 0
                      ? `当前有 ${currentInventory.total_draft} 道待审草稿审核通过后即可选用，也可直接使用 AI 生成新题。`
                      : "可直接打开高级 AI 出题，按题型比例或知识点配额为本章批量出题。"}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setBatchFillOpen((v) => !v)}
                    >
                      <Sparkles aria-hidden="true" />
                      AI 批量补题
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setAiGenerateOpen(true)}
                    >
                      <ExternalLink aria-hidden="true" />
                      高级 AI 出题
                    </Button>
                    {currentInventory.total_draft > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setDraftReviewOpen(true)}
                      >
                        <ClipboardCheck aria-hidden="true" />
                        审核本章待审草稿（{currentInventory.total_draft}）
                      </Button>
                    )}
                  </div>
                </AlertDescription>
              </Alert>
            ) : null}

            {/* Row 4: 覆盖知识点 */}
            <Card size="sm">
              <CardHeader className="border-b">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>覆盖知识点</CardTitle>
                    {currentInventory && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        已选 {selectedKpIds.length} / {currentInventory.points.length} 个知识点
                      </span>
                    )}
                  </div>
                  {currentInventory && currentInventory.points.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={selectedKpIds.length >= Math.min(currentInventory.points.length, MAX_KP_SELECTION)}
                        onClick={selectAllPoints}
                      >
                        <CheckSquare aria-hidden="true" />
                        全选
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={selectedKpIds.length === 0}
                        onClick={clearAllPoints}
                      >
                        <Square aria-hidden="true" />
                        取消全选
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {inventoryLoading && !currentInventory ? (
                  <TableSkeleton framed={false} rows={2} />
                ) : currentInventory ? (
                  <>
                    {currentInventory.points.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        本章暂无知识点。
                        {mode === "goals"
                          ? "知识点练习需要先在「备课与章节」中维护本章知识点，或改用「固定题单」模式。"
                          : "可勾选下方未关联知识点题目直接抽题。"}
                      </p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {currentInventory.points.map((pt) => {
                          const checked = selectedKpIds.includes(pt.id);
                          const kpDisabled = !checked && selectedKpIds.length >= MAX_KP_SELECTION;
                          return (
                            <label
                              key={pt.id}
                              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors motion-reduce:transition-none ${
                                kpDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                              } ${
                                checked ? "border-primary/60 bg-accent/40" : "border-border bg-background hover:bg-muted/30"
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <Checkbox
                                  checked={checked}
                                  disabled={kpDisabled}
                                  onCheckedChange={(c: boolean) => togglePoint(pt.id, c)}
                                />
                                <span className="truncate">{pt.title}</span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1">
                                <Badge variant={pt.ready_total > 0 ? "secondary" : "outline"}>
                                  可用 {pt.ready_total}
                                </Badge>
                                {pt.draft_total > 0 && (
                                  <Badge variant="warning">待审 {pt.draft_total}</Badge>
                                )}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {mode === "fixed"
                      && (currentInventory.untagged_ready > 0
                        || currentInventory.untagged_draft > 0
                        || currentInventory.points.length === 0) && (
                        <label className="flex cursor-pointer items-center gap-2 pt-1 text-sm">
                          <Checkbox
                            checked={includeUntagged}
                            onCheckedChange={(c: boolean) => {
                              setIncludeUntagged(c);
                              setPersistEnabled(true);
                            }}
                          />
                          <span>
                            包含未关联知识点的本章题目（可用 {currentInventory.untagged_ready} 题
                            {currentInventory.untagged_draft > 0 ? ` · 待审 ${currentInventory.untagged_draft} 题` : ""}）
                          </span>
                        </label>
                      )}
                    {(currentInventory.excluded_conflict_count ?? 0) > 0 && (
                      <p className="text-xs text-muted-foreground">
                        本章另有 {currentInventory.excluded_conflict_count} 道可用题已用于本章{category === "assessment" ? "练习或随堂练习" : "测验或随堂练习"}，已自动避开重复。
                      </p>
                    )}
                  </>
                ) : null}
              </CardContent>
            </Card>

            {/* Row 5: 题量与配比 */}
            {mode === "fixed" ? (
              <Card size="sm">
                <CardHeader className="border-b">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <CardTitle>题型配比</CardTitle>
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <div className="flex items-center gap-2">
                        <Label htmlFor="assembly-difficulty" className="text-xs text-muted-foreground">
                          难度筛选
                        </Label>
                        <SelectField
                          id="assembly-difficulty"
                          value={difficulty}
                          onValueChange={(v) => {
                            setDifficulty(v as ActivityDifficultyFilter);
                            setPersistEnabled(true);
                          }}
                        >
                          {DIFFICULTY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </SelectField>
                      </div>
                      {category === "assessment" && (
                        <label
                          className="flex cursor-pointer items-center gap-1.5 text-xs"
                          title="默认开启：仅从标记为「测验专用」的题目中抽卷；取消勾选后也可混用本章未用于练习/随堂的通用题"
                        >
                          <Checkbox
                            checked={assessmentOnly}
                            onCheckedChange={(c: boolean) => {
                              setAssessmentOnly(c);
                              setPersistEnabled(true);
                            }}
                          />
                          <span>仅用测验专用题</span>
                        </label>
                      )}
                      {(category === "assessment" || category === "programming_practice") && (
                        <label className="flex cursor-pointer items-center gap-2 text-xs">
                          <Checkbox
                            checked={splitCoding}
                            onCheckedChange={(c: boolean) => {
                              setSplitCoding(c);
                              setPersistEnabled(true);
                            }}
                          />
                          <span>按编程形式细分</span>
                        </label>
                      )}
                      {(!currentInventory || currentInventory.total_ready > 0) && (
                        <>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={isChapterFillRunning}
                            onClick={() => setBatchFillOpen((v) => !v)}
                          >
                            {isChapterFillRunning ? (
                              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                              <Sparkles aria-hidden="true" />
                            )}
                            {isChapterFillRunning ? "补题进行中…" : "AI 批量补题"}
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={isChapterFillRunning}
                            onClick={() => setAiGenerateOpen(true)}
                          >
                            <ExternalLink aria-hidden="true" />
                            高级 AI 出题
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>题型</TableHead>
                        <TableHead>所选范围可用</TableHead>
                        <TableHead>待审草稿</TableHead>
                        <TableHead>计划抽取题数</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {activeSlots.map((slot) => {
                        const readyCount = slotAvailability.ready[slot] ?? 0;
                        const draftCount = slotAvailability.draft[slot] ?? 0;
                        const chapterReady = currentInventory?.ready_by_slot[slot] ?? 0;
                        const planned = quotas[slot] ?? 0;
                        const nothingSelected = selectedKpIds.length === 0 && !includeUntagged;
                        const slotCap = category === "assessment" ? 100 : 500;
                        return (
                          <TableRow key={slot}>
                            <TableCell className="font-medium">{SLOT_LABELS[slot] ?? slot}</TableCell>
                            <TableCell className="tabular-nums">
                              {nothingSelected ? (
                                <span className="text-muted-foreground">0（本章共 {chapterReady}）</span>
                              ) : (
                                <>
                                  {isMultiKpSubset ? `≤ ${readyCount}` : readyCount}
                                  {readyCount < planned && (
                                    <Badge variant="destructive" className="ml-1.5 h-4.5 px-1.5 text-[11px]">
                                      不足
                                    </Badge>
                                  )}
                                </>
                              )}
                            </TableCell>
                            <TableCell className="tabular-nums text-muted-foreground">
                              {draftCount}
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                min={0}
                                max={slotCap}
                                aria-label={`${SLOT_LABELS[slot] ?? slot}抽取题数`}
                                className="w-24"
                                value={planned}
                                onChange={(e) => {
                                  setPersistEnabled(true);
                                  setQuotas((prev) => ({
                                    ...prev,
                                    [slot]: Math.min(slotCap, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                                  }));
                                }}
                              />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      计划共抽取 <strong className="text-foreground">{totalPlannedFixed}</strong> 题
                      {category === "assessment" && totalPlannedFixed > 100 && (
                        <span className="ml-2 text-destructive">（章节测验上限为 100 题）</span>
                      )}
                    </span>
                    {isMultiKpSubset && (
                      <span>同一题归属多个知识点时，将在下一步自动去重统计。</span>
                    )}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card size="sm">
                <CardHeader className="border-b">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle>知识点练习目标</CardTitle>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedKpIds.length >= 1 && (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {GOAL_POOL_PRESETS.map((preset) => {
                              const active =
                                Number(batchTotal) === preset.base
                                && Number(batchReserve) === preset.reserve
                                && selectedKpIds.every((pid) => {
                                  const g = goalsMap[pid];
                                  return g
                                    ? g.total === preset.base && (g.reserve ?? DEFAULT_GOAL_RESERVE) === preset.reserve
                                    : preset.base === DEFAULT_GOAL_BASE && preset.reserve === DEFAULT_GOAL_RESERVE;
                                });
                              return (
                                <Button
                                  key={preset.key}
                                  type="button"
                                  size="xs"
                                  variant={active ? "secondary" : "outline"}
                                  aria-pressed={active}
                                  title={preset.description}
                                  onClick={() => applyGoalPreset(preset.base, preset.reserve)}
                                >
                                  <Layers aria-hidden="true" />
                                  {preset.label}
                                </Button>
                              );
                            })}
                          </div>
                          <label className="flex items-center gap-1.5 text-xs">
                            <span>每个已选知识点每轮出题</span>
                            <Input
                              type="number"
                              min={1}
                              max={500}
                              aria-label="批量每轮出题数"
                              className="h-7 w-16 text-xs"
                              value={batchTotal}
                              onChange={(e) => setBatchTotal(e.target.value)}
                            />
                            <span>道</span>
                          </label>
                          <label className="flex items-center gap-1.5 text-xs">
                            <span>补充配额</span>
                            <Input
                              type="number"
                              min={0}
                              max={500}
                              aria-label="批量补充配额"
                              className="h-7 w-16 text-xs"
                              value={batchReserve}
                              onChange={(e) => setBatchReserve(e.target.value)}
                            />
                            <span>道</span>
                          </label>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={
                              !Number.isInteger(Number(batchTotal))
                              || Number(batchTotal) < 1
                              || Number(batchTotal) > 500
                              || (batchReserve.trim() !== ""
                                && (!Number.isInteger(Number(batchReserve))
                                  || Number(batchReserve) < 0
                                  || Number(batchReserve) > 500))
                            }
                            onClick={applyBatchGoalTotal}
                          >
                            <SlidersHorizontal aria-hidden="true" />
                            应用到已选 {selectedKpIds.length} 个知识点
                          </Button>
                        </div>
                      )}
                      {(!currentInventory || currentInventory.total_ready > 0) && (
                        <>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={isChapterFillRunning}
                            onClick={() => setBatchFillOpen((v) => !v)}
                          >
                            {isChapterFillRunning ? (
                              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                              <Sparkles aria-hidden="true" />
                            )}
                            {isChapterFillRunning ? "补题进行中…" : "AI 批量补题"}
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={isChapterFillRunning}
                            onClick={() => setAiGenerateOpen(true)}
                          >
                            <ExternalLink aria-hidden="true" />
                            高级 AI 出题
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {selectedKpIds.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                      请先在上方勾选要覆盖的知识点，随后在此配置各知识点的每轮出题数与补充配额。
                    </p>
                  ) : (
                    <>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>知识点</TableHead>
                            <TableHead>题库可用 / 待审</TableHead>
                            <TableHead>每轮出题数</TableHead>
                            <TableHead title="额外预留给随机抽题与答错同页巩固的题池数量">补充配额</TableHead>
                            <TableHead>各题型至少（可选）</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(currentInventory?.points ?? [])
                            .filter((pt) => selectedKpIds.includes(pt.id))
                            .map((pt) => {
                              const goal = goalsMap[pt.id] ?? {
                                knowledge_point_id: pt.id,
                                total: DEFAULT_GOAL_BASE,
                                reserve: DEFAULT_GOAL_RESERVE,
                                by_kind: {},
                              };
                              const byKindSum = Object.values(goal.by_kind).reduce((acc, n) => acc + (n ?? 0), 0);
                              const requiredTarget = Math.max(goal.total, byKindSum);
                              const reserveVal = goal.reserve ?? DEFAULT_GOAL_RESERVE;
                              const poolNeed = requiredTarget + reserveVal;
                              return (
                                <TableRow key={pt.id}>
                                  <TableCell className="font-medium">{pt.title}</TableCell>
                                  <TableCell className="text-xs tabular-nums">
                                    <span className="font-medium text-foreground">{pt.ready_total}</span>
                                    <span className="text-muted-foreground"> / {pt.draft_total}</span>
                                    {pt.ready_total < requiredTarget ? (
                                      <Badge variant="destructive" className="ml-1.5 h-4.5 px-1.5 text-[11px]">
                                        基础缺 {requiredTarget - pt.ready_total}
                                      </Badge>
                                    ) : pt.ready_total < poolNeed ? (
                                      <Badge variant="warning" className="ml-1.5 h-4.5 px-1.5 text-[11px]">
                                        补充池缺 {poolNeed - pt.ready_total}
                                      </Badge>
                                    ) : (
                                      <Badge variant="success" className="ml-1.5 h-4.5 px-1.5 text-[11px]">
                                        充足
                                      </Badge>
                                    )}
                                  </TableCell>
                                  <TableCell>
                                    <Input
                                      type="number"
                                      min={0}
                                      max={500}
                                      aria-label={`${pt.title}每轮出题数`}
                                      className="w-20"
                                      value={goal.total}
                                      onChange={(e) =>
                                        updateGoal(pt.id, (prev) => ({
                                          ...prev,
                                          total: Math.min(500, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                                        }))
                                      }
                                    />
                                  </TableCell>
                                  <TableCell>
                                    <Input
                                      type="number"
                                      min={0}
                                      max={500}
                                      aria-label={`${pt.title}补充配额`}
                                      className="w-20"
                                      value={reserveVal}
                                      onChange={(e) =>
                                        updateGoal(pt.id, (prev) => ({
                                          ...prev,
                                          reserve: Math.min(500, Math.max(0, Math.floor(Number(e.target.value) || 0))),
                                        }))
                                      }
                                    />
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex flex-wrap items-center gap-2">
                                      {OBJECTIVE_GOAL_KINDS.map((k) => {
                                        const val = goal.by_kind[k] ?? 0;
                                        return (
                                          <label key={k} className="flex items-center gap-1 text-xs">
                                            <span className="text-muted-foreground">
                                              {SHORT_KIND_LABELS[k]}
                                            </span>
                                            <Input
                                              type="number"
                                              min={0}
                                              max={500}
                                              aria-label={`${pt.title}${kinds[k]}至少`}
                                              className="h-7 w-14 text-xs"
                                              value={val || ""}
                                              placeholder="0"
                                              onChange={(e) => {
                                                const nextVal = Math.min(
                                                  500,
                                                  Math.max(0, Math.floor(Number(e.target.value) || 0)),
                                                );
                                                updateGoal(pt.id, (prev) => {
                                                  const by_kind = { ...prev.by_kind };
                                                  if (nextVal > 0) by_kind[k] = nextVal;
                                                  else delete by_kind[k];
                                                  return { ...prev, by_kind };
                                                });
                                              }}
                                            />
                                          </label>
                                        );
                                      })}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                        </TableBody>
                      </Table>
                      <p className="text-xs text-muted-foreground">
                        每个知识点的题池需求 = 每轮出题数 + 补充配额；学生答错时将从补充题池抽取同知识点新题进行同页巩固与薄弱点补星。
                      </p>
                    </>
                  )}
                </CardContent>
              </Card>
            )}

            {batchFillOpen && !isChapterFillRunning && chapterId > 0 && (
              <BatchAiFillPanel
                courseId={courseId}
                chapterId={chapterId}
                category={category}
                mode={mode}
                defaultDifficulty={effectiveDifficulty}
                points={batchFillPoints}
                slots={batchFillSlots}
                selectedKpIds={selectedKpIds}
                onClose={() => setBatchFillOpen(false)}
                onJobSubmitted={handleFillSubmitted}
                onOpenFullAiDialog={() => setAiGenerateOpen(true)}
              />
            )}

            <div
              role="region"
              aria-label="活动组卷操作栏"
              className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border bg-background/95 px-4 py-3 shadow-[0_8px_24px_-8px_rgb(0_0_0_/_0.14)] backdrop-blur-sm"
            >
              <span className="text-xs text-muted-foreground tabular-nums">
                {mode === "fixed"
                  ? `已选 ${selectedKpIds.length} 个知识点 · 计划共抽取 ${totalPlannedFixed} 题`
                  : `已选 ${selectedKpIds.length} 个知识点 · 目标 ${totalGoalRequired} 题 + 补充配额 ${totalGoalReserve} 题（题池共需 ${totalGoalRequired + totalGoalReserve} 题）`}
              </span>
              <Button
                type="button"
                disabled={busy === "preview" || inventoryLoading || !currentInventory}
                onClick={() => void runPreview({ advance: true })}
              >
                {busy === "preview" ? (
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : null}
                {busy === "preview"
                  ? "检测中…"
                  : mode === "fixed"
                    ? "下一步：检测缺口并预览题单"
                    : "下一步：检测知识点配额"}
                {busy !== "preview" && <ArrowRight aria-hidden="true" />}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {preview && (
              <>
                {/* Status Banner */}
                {isChapterFillRunning ? (
                  fillRunningBannerNode
                ) : (
                  <Card
                    size="sm"
                    className={
                      preview.ok && !fixedListEmptied
                        ? "border-emerald-200/80 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20"
                        : "border-amber-200/80 bg-amber-50/40 dark:border-amber-900/50 dark:bg-amber-950/20"
                    }
                  >
                    <CardContent className="flex flex-wrap items-center gap-2 text-sm">
                      {preview.ok && !fixedListEmptied ? (
                        <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="size-4 text-amber-600" aria-hidden="true" />
                      )}
                      <Badge variant={preview.ok && !fixedListEmptied ? "success" : "destructive"}>
                        {preview.ok && fixedListEmptied
                          ? "题单已清空，请重新抽题或返回修改"
                          : preview.ok
                            ? "题库数量充足，可创建活动"
                            : preview.total_shortage > 0
                              ? `存在 ${preview.total_shortage} 道题缺口`
                              : "题库校验未通过"}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {activeChapter ? formatChapterLabel(activeChapter.title, activeChapter.order_index, " · ") : ""} ·{" "}
                        {effectiveTitle}
                      </span>
                      <div className="ml-auto flex items-center gap-2">
                        {busy === "preview" && (
                          <span role="status" className="text-xs text-muted-foreground">
                            正在刷新检测结果…
                          </span>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={Boolean(busy)}
                          onClick={() => void runPreview()}
                        >
                          <RefreshCw
                            className={busy === "preview" ? "animate-spin motion-reduce:animate-none" : undefined}
                            aria-hidden="true"
                          />
                          重新检测
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {preview.global_error && <ErrorNotice message={preview.global_error} />}

                <Card size="sm" className="py-0">
                  <ActivityAssemblyGapTable preview={preview} />
                </Card>

                {/* Actionable Shortage Panel */}
                {!preview.ok && !isChapterFillRunning && (
                  <Card
                    size="sm"
                    className="border-amber-200/80 bg-amber-50/35 dark:border-amber-900/50 dark:bg-amber-950/20"
                  >
                    <CardContent className="space-y-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        {preview.total_draft_available > 0 && (
                          <>
                            <span>
                              当前范围已有 <strong>{preview.total_draft_available}</strong>{" "}
                              道待审草稿，审核通过后即可纳入活动。
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setDraftReviewOpen(true)}
                            >
                              <ClipboardCheck aria-hidden="true" />
                              审核本范围待审草稿（{preview.total_draft_available}）
                            </Button>
                          </>
                        )}
                        {hasObjectiveAiGap && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => void fillObjectiveGaps()}
                          >
                            {busy === "fill_objective" ? (
                              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                              <Wand2 aria-hidden="true" />
                            )}
                            {busy === "fill_objective" ? "提交中…" : "一键 AI 补齐客观题缺口"}
                          </Button>
                        )}
                        {hasCodingAiGap && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busy)}
                            onClick={() => void fillCodingGaps()}
                          >
                            {busy === "fill_coding" ? (
                              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                              <Wand2 aria-hidden="true" />
                            )}
                            {busy === "fill_coding" ? "提交中…" : "一键 AI 补齐编程题缺口"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={Boolean(busy)}
                          onClick={() => setBatchFillOpen((v) => !v)}
                        >
                          <Sparkles aria-hidden="true" />
                          AI 批量补题
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={Boolean(busy)}
                          onClick={() => setAiGenerateOpen(true)}
                        >
                          <ExternalLink aria-hidden="true" />
                          高级 AI 出题
                        </Button>
                      </div>
                      {batchFillOpen && chapterId > 0 && (
                        <BatchAiFillPanel
                          courseId={courseId}
                          chapterId={chapterId}
                          category={category}
                          mode={mode}
                          defaultDifficulty={effectiveDifficulty}
                          points={batchFillPoints}
                          slots={batchFillSlots}
                          selectedKpIds={selectedKpIds}
                          onClose={() => setBatchFillOpen(false)}
                          onJobSubmitted={handleFillSubmitted}
                          onOpenFullAiDialog={() => setAiGenerateOpen(true)}
                        />
                      )}
                      {unsupportedShortageLabels.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          「{unsupportedShortageLabels.join("、")}」不支持 AI 自动补题，请前往「智能题库」手动新增或完善分类。
                        </p>
                      )}
                      {(hasObjectiveAiGap || hasCodingAiGap) && (
                        <p className="text-xs text-muted-foreground">
                          AI 生成的题目将作为待审草稿进入题库，审核设为可用后将自动刷新检测结果。
                        </p>
                      )}
                      {publishGate.status === "blocked" ? (
                        <p className="text-xs font-medium text-destructive">{publishGate.reason}</p>
                      ) : publishGate.status === "degraded" ? (
                        <p className="text-xs text-amber-900 dark:text-amber-200">{publishGate.reason}</p>
                      ) : null}
                    </CardContent>
                  </Card>
                )}

                {preview.mode === "fixed" ? (
                  <ActivityAssemblyPreviewList
                    courseId={courseId}
                    draftQuestions={draftQuestions}
                    coveredCount={liveCoverage.covered}
                    totalTargetCount={liveCoverage.total}
                    isBusy={Boolean(busy)}
                    onReroll={handleRerollPreview}
                    onSort={sortQuestions}
                    onMoveQuestion={moveQuestion}
                    onSelectSwap={setSwapTarget}
                    onRemoveQuestion={removeQuestion}
                  />
                ) : (
                  preview.ok && (
                    <Alert variant="info" role="note">
                      <Info aria-hidden="true" />
                      <AlertDescription>
                        学生作答时将按上述知识点目标动态抽题，答错时自动从补充题池追加同知识点新题；各知识点可不重复出题，已核验通过。
                      </AlertDescription>
                    </Alert>
                  )
                )}
              </>
            )}

            {/* Step 2 Action Footer (Frozen at bottom) */}
            {batchFillOpen && !isChapterFillRunning && preview?.ok && chapterId > 0 && (
              <BatchAiFillPanel
                courseId={courseId}
                chapterId={chapterId}
                category={category}
                mode={mode}
                defaultDifficulty={effectiveDifficulty}
                points={batchFillPoints}
                slots={batchFillSlots}
                selectedKpIds={selectedKpIds}
                onClose={() => setBatchFillOpen(false)}
                onJobSubmitted={handleFillSubmitted}
                onOpenFullAiDialog={() => setAiGenerateOpen(true)}
              />
            )}

            <div
              role="region"
              aria-label="活动组卷操作栏"
              className="sticky bottom-4 z-20 flex flex-col gap-2.5 rounded-[10px] border bg-background/95 px-4 py-3 shadow-[0_8px_24px_-8px_rgb(0_0_0_/_0.14)] backdrop-blur-sm"
            >
              {!isChapterFillRunning && !createdBanner && publishGate.status === "blocked" && (
                <Alert variant="destructive" className="py-2 text-xs">
                  <AlertTriangle aria-hidden="true" />
                  <AlertDescription className="text-xs text-destructive">
                    {publishGate.reason}
                  </AlertDescription>
                </Alert>
              )}
              {!isChapterFillRunning && !createdBanner && publishGate.status === "degraded" && (
                <Alert variant="warning" className="py-2 text-xs">
                  <AlertTriangle aria-hidden="true" />
                  <AlertDescription className="text-xs text-amber-900 dark:text-amber-200">
                    {publishGate.reason}
                  </AlertDescription>
                </Alert>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(busy)}
                  onClick={() => setStep(1)}
                >
                  <ArrowLeft aria-hidden="true" />
                  上一步修改配置
                </Button>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={publishNow ? "outline" : "default"}
                    disabled={Boolean(busy) || !canSaveDraft}
                    onClick={() => void saveActivity(false)}
                  >
                    {busy === "save_draft" ? (
                      <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                      <Save aria-hidden="true" />
                    )}
                    {busy === "save_draft" ? "保存中…" : "保存为草稿"}
                  </Button>
                  <Button
                    type="button"
                    variant={publishNow ? "default" : "outline"}
                    className={cn(
                      publishGate.status === "degraded"
                        ? publishNow
                          ? "bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500"
                          : "border-amber-500/60 text-amber-800 hover:bg-amber-50 dark:text-amber-200 dark:hover:bg-amber-950/40"
                        : undefined,
                    )}
                    disabled={Boolean(busy) || !canPublish}
                    onClick={() => void saveActivity(true)}
                  >
                    {busy === "save_publish" ? (
                      <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : publishGate.status === "degraded" ? (
                      <AlertTriangle aria-hidden="true" />
                    ) : (
                      <Send aria-hidden="true" />
                    )}
                    {publishButtonLabel}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      <ActivitySwapDialog
        target={swapTarget}
        courseId={courseId}
        chapterId={chapterId}
        category={category}
        difficulty={effectiveDifficulty}
        knowledgePointIds={selectedKpIds}
        includeUntagged={includeUntagged}
        excludeQuestionIds={draftQuestionIds}
        assessmentOnly={category === "assessment" ? assessmentOnly : undefined}
        onPick={(candidate) => {
          if (swapTarget) replaceQuestion(swapTarget.id, candidate);
        }}
        onClose={() => setSwapTarget(null)}
      />

      <ActivityDraftReviewDialog
        open={draftReviewOpen && !isChapterFillRunning}
        courseId={courseId}
        chapterId={chapterId}
        category={category}
        difficulty={effectiveDifficulty}
        knowledgePointIds={selectedKpIds.slice(0, MAX_KP_SELECTION)}
        includeUntagged={mode === "fixed" ? includeUntagged : false}
        onApproved={() => {
          setInventoryTick((n) => n + 1);
          if (step === 2) {
            void runPreview({
              preserveDraftQuestions: Boolean(preview?.mode === "fixed" && preview.ok && manuallyEdited),
            });
          }
        }}
        onEditQuestion={
          onEditDraftQuestion
            ? (questionId) => onEditDraftQuestion(questionId, chapterId)
            : undefined
        }
        onOpenCoursewarePage={onOpenCoursewarePage}
        onOpenChange={setDraftReviewOpen}
      />

      <AiGenerateDialog
        open={aiGenerateOpen}
        courseId={courseId}
        initialChapterId={chapterId || undefined}
        initialKnowledgePointIds={selectedKpIds}
        onOpenChange={setAiGenerateOpen}
        onSubmitted={handleFillSubmitted}
      />
    </div>
  );
}
