import { QuestionDetail } from "@/features/activities/question-choice";
import { QuestionKindSelect } from "@/components/question-kind-select";
import { isCodingType } from "../../../../shared/codingQuestions";
import {
  Empty,
  Pager,
} from "@/components/common";
import { QuestionUsageBadges, type QuestionUsageEntry } from "@/components/question-usage-badges";
import { TableSkeleton } from "@/components/skeletons";
import { SelectField } from "@/components/select-field";
import {
  DeleteSelection,
  SelectTablePage,
  SelectTableRow,
  useTableDelete,
} from "@/components/table-delete";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { QuestionSurface, type CatalogFilter } from "@/features/authoring/bank/catalog";
import { BankRows } from "@/features/authoring/bank/rows";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { cn } from "cn";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { KIND_LABELS } from "@/features/content-workspace/studio-job-list";
import { api, errorMessage, scoped } from "@/lib/api";
import { TIME_ZONE } from "@/lib/time";
import type { CourseStudioJob } from "@/lib/course-studio-api";
import type { Course, Material, Point, Question } from "@/lib/types";
import { useCatalogPage } from "@/lib/use-catalog-page";
import { useResource } from "@/lib/use-resource";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Filter,
  LoaderCircle,
  ListChecks,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { QuestionDialog, type QuestionReviewQueue } from "./editor-dialog";
import { ImportCodingDialog } from "./import-coding-dialog";
import { QuestionInlineMarkdown, stripInlineMarkdown, toPlainPromptText } from "./question-markdown";
import "./questions.css";
import { isStructuredKind } from "../../../../shared/questions";
import { questionUsageLabels, statuses, questionTypeLabel, type QuestionUsage } from "./types";
import { approveDraft, approveDrafts } from "./approve-drafts";
import { ApprovalNotice, approvalIssue, type ApprovalError } from "./approval-notice";
import { useQuestionEditor } from "./use-editor";

export type QuestionRow = Pick<
  Question,
  | "id"
  | "title"
  | "kind"
  | "status"
  | "source_type"
  | "chapter_ids"
  | "used_in_assessment"
  | "used_in_practice"
  | "used_in_inserted_page"
  | "activities"
> & {
  origin?: "manual" | "imported" | "ai_generated" | "student";
  student_work?: { classroom_id: number; classroom: string; author: string; state: string };
  needs_example_run?: boolean;
  usages?: QuestionUsageEntry[] | null;
  used_in_dynamic_practice?: boolean | null;
  dynamic_practice_count?: number | null;
  difficulty?: string | null;
  coding_type?: string | null;
  usage?: string | null;
  created_at?: string | null;
  prompt?: string | null;
  prompt_preview?: string | null;
  prompt_plain?: string | null;
  stem_preview?: string | null;
  knowledge_point_titles?: string[] | null;
  knowledge_point_ids?: number[];
  source?: Record<string, unknown> | null;
  material_id?: number | null;
  page_no?: number | null;
};

const originLabels = { imported: "课程导入", manual: "教师手动", ai_generated: "AI 生成", student: "学生创作" };
const publicationLabels: Record<string, string> = {
  accepted: "投放中", paused: "已暂停", draft: "退回修改", review: "修订待审", retired: "已下架", archived: "已下架",
};

type QuestionPageResponse = {
  items: QuestionRow[];
  page: number;
  total: number;
};

type UsageStateFilter = "all" | "unused" | "used";

type BatchUsageResponse = {
  updated: number;
  skipped: number;
  errors: Array<{ id: string; detail: string }>;
};

export interface QuestionsActionsHandle {
  openNewQuestion: () => void;
  openImportCoding: () => void;
}

const RECENT_WINDOW_MS = 2 * 60 * 60 * 1000;
const BANK_BATCH_LIMIT = 1000;
const BANK_PAGE_SIZE = 100;

function parseCreatedAtMs(value?: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

export function formatCreatedAtTitle(
  value?: string | null,
  timeZone = TIME_ZONE,
): string | undefined {
  const ms = parseCreatedAtMs(value);
  if (ms === null) return undefined;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    hourCycle: "h23",
  }).formatToParts(ms);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = byType.hour === "24" ? "00" : byType.hour;
  return `${byType.year}-${byType.month}-${byType.day} ${hour}:${byType.minute}:${byType.second}`;
}

function PromptTooltipContent({
  className,
  side = "bottom",
  align = "start",
  sideOffset = 6,
  children,
}: {
  className?: string;
  side?: TooltipPrimitive.Positioner.Props["side"];
  align?: TooltipPrimitive.Positioner.Props["align"];
  sideOffset?: number;
  children: ReactNode;
}) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="z-50"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "z-50 max-w-xs origin-(--transform-origin) rounded-lg bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-140 ease-[cubic-bezier(0.22,1,0.36,1)] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:duration-90 data-closed:ease-out data-closed:fill-mode-forwards motion-reduce:animate-none",
            className,
          )}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

function isFreshQuestion(row: QuestionRow, recentIds?: ReadonlySet<string>): boolean {
  if (recentIds?.has(row.id)) return true;
  const ms = parseCreatedAtMs(row.created_at);
  if (ms === null) return false;
  return Date.now() - ms <= RECENT_WINDOW_MS;
}

function formatCreatedAtLabel(value?: string | null): string {
  const ms = parseCreatedAtMs(value);
  if (ms === null) return "";
  const diffMs = Math.max(0, Date.now() - ms);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const d = new Date(ms);
  const nowDate = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (
    d.getFullYear() === nowDate.getFullYear()
    && d.getMonth() === nowDate.getMonth()
    && d.getDate() === nowDate.getDate()
  ) {
    return `今天 ${hh}:${mm}`;
  }
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${month}-${day} ${hh}:${mm}`;
}

function statusBadgeVariant(status: Question["status"]): "success" | "warning" | "secondary" {
  if (status === "ready") return "success";
  if (status === "draft") return "warning";
  return "secondary";
}

function difficultyBadgeVariant(
  difficulty: string,
): "info" | "warning" | "destructive" | "secondary" {
  if (difficulty === "易") return "info";
  if (difficulty === "中") return "warning";
  if (difficulty === "难") return "destructive";
  return "secondary";
}

function readRowSourcePage(row: QuestionRow): { materialId: number | null; pageNo: number | null } {
  const rawMat = row.material_id ?? row.source?.material_id;
  const rawPage = row.page_no ?? row.source?.page_no;
  const materialId =
    typeof rawMat === "number" && Number.isSafeInteger(rawMat) && rawMat > 0 ? rawMat : null;
  const pageNo =
    typeof rawPage === "number" && Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : null;
  return { materialId, pageNo };
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[role='combobox'],[role='listbox'],[role='dialog']"));
}

export function Questions({
  courseId,
  catalog,
  chapterId,
  onChapterChange,
  initialQuestionId,
  onConsumeQuestion,
  pointId,
  clearPoint,
  status,
  onStatusChange,
  toolbarExtra,
  hidePrimaryActions = false,
  actionsRef,
  reloadRef,
  recentIds,
  failedJobs = [],
  retryingJobId = null,
  onRetryJob,
  onDismissJob,
  onStatsChange,
  onMutated,
  onOpenCoursewarePage,
  onUsageClick,
}: {
  courseId: number;
  catalog?: CatalogFilter;
  chapterId?: string;
  onChapterChange?: (value: string) => void;
  initialQuestionId?: string;
  onConsumeQuestion?: () => void;
  pointId?: string;
  clearPoint: () => void;
  status: string;
  onStatusChange: (value: string) => void;
  toolbarExtra?: ReactNode;
  hidePrimaryActions?: boolean;
  actionsRef?: MutableRefObject<QuestionsActionsHandle | null>;
  reloadRef?: MutableRefObject<(() => void) | null>;
  recentIds?: ReadonlySet<string>;
  failedJobs?: CourseStudioJob[];
  retryingJobId?: string | null;
  onRetryJob?: (jobId: string) => void;
  onDismissJob?: (jobId: string) => void;
  onStatsChange?: (stats: { total: number; filtered: boolean }) => void;
  onMutated?: () => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onUsageClick?: (ref: QuestionUsageEntry) => void;
}) {
  const [query, setQuery] = useState(""),
    [localChapterFilter, setLocalChapterFilter] = useState(() => chapterId ?? "all"),
    [studentPreview, setStudentPreview] = useState<QuestionRow>(),
    [sourceFilter, setSourceFilter] = useState("all"),
    [difficultyFilter, setDifficultyFilter] = useState("all"),
    [usageFilter, setUsageFilter] = useState<"all" | QuestionUsage>("all"),
    [usageStateFilter, setUsageStateFilter] = useState<UsageStateFilter>("all"),
    [localKindFilter, setKindFilter] = useState("all"),
    [localCodingFilter, setCodingTypeFilter] = useState("all"),
    [managing, setManaging] = useState(false),
    [moreFiltersOpen, setMoreFiltersOpen] = useState(false),
    [importCodingOpen, setImportCodingOpen] = useState(false),
    [localRecentIds, setLocalRecentIds] = useState<string[]>([]),
    [highlightedQuestionId, setHighlightedQuestionId] = useState<string | null>(
      () => initialQuestionId ?? null,
    ),
    [selectingAllFiltered, setSelectingAllFiltered] = useState(false);

  const chapterFilter = onChapterChange ? (chapterId ?? "all") : localChapterFilter;
  const kindFilter = catalog ? isCodingType(catalog.kind) ? "python" : catalog.kind : localKindFilter;
  const codingTypeFilter = catalog ? isCodingType(catalog.kind) ? catalog.kind : "all" : localCodingFilter;
  const setChapterFilter = useCallback(
    (value: string) => {
      if (onChapterChange) onChapterChange(value);
      else setLocalChapterFilter(value);
    },
    [onChapterChange],
  );
  const list = useCatalogPage<QuestionRow>("/teacher/questions", courseId, query, {
    status: status === "reviewable" ? "draft" : status,
    reviewable: status === "reviewable" ? "true" : "all",
    bank: "true",
    grouped: catalog ? "true" : "all",
    source: sourceFilter,
    difficulty: difficultyFilter,
    usage: usageFilter,
    usage_state: usageStateFilter,
    kind: kindFilter,
    coding_type: kindFilter === "python" ? codingTypeFilter : "all",
    chapter_id: chapterFilter,
    knowledge_point_id: pointId ?? "all",
  });
  const combinedRecentIds = useMemo(() => {
    const merged = new Set<string>(localRecentIds);
    recentIds?.forEach((id) => merged.add(id));
    return merged;
  }, [localRecentIds, recentIds]);
  const { firstPage: goFirstPage, reload: reloadList } = list;

  const hasScopeFilters =
    query.trim().length > 0 ||
    Boolean(pointId) ||
    chapterFilter !== "all" ||
    kindFilter !== "all" ||
    difficultyFilter !== "all" ||
    usageFilter !== "all" ||
    usageStateFilter !== "all" ||
    sourceFilter !== "all";

  const isAnyFiltered = hasScopeFilters || status !== "all";

  useEffect(() => {
    if (list.data && typeof list.data.total === "number") {
      onStatsChange?.({ total: list.data.total, filtered: isAnyFiltered });
    }
  }, [list.data, isAnyFiltered, onStatsChange]);

  useEffect(() => {
    if (!reloadRef) return;
    reloadRef.current = () => {
      goFirstPage();
      reloadList();
    };
    return () => {
      reloadRef.current = null;
    };
  }, [reloadRef, goFirstPage, reloadList]);

  const point = useResource<Pick<Point, "id" | "title">[]>(
    pointId && !catalog
      ? scoped("/teacher/knowledge-point-labels?ids=" + encodeURIComponent(pointId), courseId)
      : null,
  );
  const handleMutatedReload = useCallback(() => {
    reloadList();
    onMutated?.();
  }, [reloadList, onMutated]);
  const editor = useQuestionEditor(courseId, handleMutatedReload);
  const { open, error, edit: openEditor, setOpen } = editor;
  const chapters = useResource<Pick<Course, "chapters">>(
    scoped("/teacher/catalog?view=chapters", courseId),
  );
  const materials = useResource<Material[]>(
    open ? scoped("/teacher/materials", courseId) : null,
  );
  const pending = useRef<AbortController | null>(null);
  const approveAllAbortRef = useRef<AbortController | null>(null);
  const selectAllAbortRef = useRef<AbortController | null>(null);
  const consumedQuestionRef = useRef<string | null>(null);
  const openEditorRef = useRef(openEditor);
  openEditorRef.current = openEditor;
  const onConsumeQuestionRef = useRef(onConsumeQuestion);
  onConsumeQuestionRef.current = onConsumeQuestion;
  const [detailError, setDetailError] = useState<ApprovalError>("");
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [batchApproving, setBatchApproving] = useState(false);
  const [verification, setVerification] = useState("");
  const [batchUpdatingUsage, setBatchUpdatingUsage] = useState(false);
  const [approveAllOpen, setApproveAllOpen] = useState(false);
  const [approveAllLoading, setApproveAllLoading] = useState(false);
  const [approveAllLoadError, setApproveAllLoadError] = useState("");
  const [approveAllTargets, setApproveAllTargets] = useState<{
    approvable: QuestionRow[];
    truncatedTotal: number | null;
  }>({ approvable: [], truncatedTotal: null });
  const [approveAllSubmitting, setApproveAllSubmitting] = useState(false);
  const [approveAllProgress, setApproveAllProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [approveAllResultError, setApproveAllResultError] = useState<ApprovalError>("");

  useEffect(
    () => () => {
      pending.current?.abort();
      approveAllAbortRef.current?.abort();
      selectAllAbortRef.current?.abort();
    },
    [courseId],
  );

  useEffect(() => {
    if (!initialQuestionId || consumedQuestionRef.current === initialQuestionId) return;
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    setDetailError("");
    setLoadingDetail(true);
    setHighlightedQuestionId(initialQuestionId);
    api
      .get<Question>(
        scoped("/teacher/questions/" + encodeURIComponent(initialQuestionId), courseId),
        controller.signal,
      )
      .then((question) => {
        if (controller.signal.aborted) return;
        consumedQuestionRef.current = initialQuestionId;
        openEditorRef.current(question);
        onConsumeQuestionRef.current?.();
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        consumedQuestionRef.current = initialQuestionId;
        setDetailError(errorMessage(cause));
        onConsumeQuestionRef.current?.();
      })
      .finally(() => {
        if (pending.current === controller) setLoadingDetail(false);
      });
    return () => {
      controller.abort();
    };
  }, [courseId, initialQuestionId]);

  const edit = useCallback(
    async (row: QuestionRow | null) => {
      pending.current?.abort();
      setDetailError("");
      if (!row) {
        setHighlightedQuestionId(null);
        openEditor(null);
        return;
      }
      if (row.origin === "student") {
        setStudentPreview(row);
        return;
      }
      setHighlightedQuestionId((prev) => (prev === row.id ? prev : null));
      const controller = new AbortController();
      pending.current = controller;
      setLoadingDetail(true);
      try {
        const question = await api.get<Question>(
          scoped("/teacher/questions/" + encodeURIComponent(row.id), courseId),
          controller.signal,
        );
        if (!controller.signal.aborted) openEditor(question);
      } catch (cause) {
        if (!controller.signal.aborted) setDetailError(errorMessage(cause));
      } finally {
        if (pending.current === controller) setLoadingDetail(false);
      }
    },
    [courseId, openEditor],
  );

  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      openNewQuestion: () => {
        void edit(null);
      },
      openImportCoding: () => {
        setImportCodingOpen(true);
      },
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, edit]);

  const visible = useMemo(() => list.rows.filter(row => row.origin !== "student"), [list.rows]);
  const draftRows = useMemo(
    () => visible.filter((row) => row.status === "draft"),
    [visible],
  );
  const selection = useTableDelete<QuestionRow>(
    (q) => scoped(`/teacher/questions/${encodeURIComponent(q.id)}`, courseId),
    handleMutatedReload,
    { courseId, kind: () => "question", selectionLimit: BANK_BATCH_LIMIT },
  );
  const deletion = {
    ...selection,
    busy: selection.busy || selectingAllFiltered || batchApproving || batchUpdatingUsage,
  };
  const allFilteredSelected = list.pager.total > 0 && deletion.selected.length === list.pager.total;
  const remaining = Math.max(0, list.pager.total - deletion.selected.length);
  const clearBankSelection = deletion.clear;
  // A browser back/forward navigation can change the scope without a filter click.
  useEffect(() => {
    selectAllAbortRef.current?.abort();
    setSelectingAllFiltered(false);
    clearBankSelection();
  }, [courseId, chapterFilter, pointId, kindFilter, codingTypeFilter, status, clearBankSelection]);

  const selectedRegular = deletion.selected.filter((row) => row.origin !== "student");
  const selectedApprovable = selectedRegular.filter((row) => row.status !== "ready");
  const selectedAssessmentRows = selectedRegular.filter((row) => row.usage === "assessment");
  const selectedUsageTargets =
    selectedAssessmentRows.length > 0
      ? selectedAssessmentRows
      : usageFilter === "assessment"
        ? selectedRegular
        : [];
  const pageAllSelected = list.rows.length > 0 && list.rows.every((row) => deletion.isSelected(row));

  async function selectAllFilteredResults() {
    if (deletion.busy || deletion.atLimit || !remaining) return;
    selectAllAbortRef.current?.abort();
    const controller = new AbortController();
    selectAllAbortRef.current = controller;
    setSelectingAllFiltered(true);
    setDetailError("");
    try {
      const collected: QuestionRow[] = [];
      const seen = new Set<string>();
      const trimmedQuery = query.trim();
      let pageNum = 1;
      const targetCount = Math.min(list.pager.total, BANK_BATCH_LIMIT);
      while (pageNum <= Math.ceil(targetCount / BANK_PAGE_SIZE)) {
        const params = new URLSearchParams({
          bank: "true",
          ...(catalog ? { grouped: "true" } : {}),
          page: String(pageNum),
          size: String(BANK_PAGE_SIZE),
        });
        if (trimmedQuery) params.set("search", trimmedQuery);
        if (status === "reviewable") {
          params.set("status", "draft");
          params.set("reviewable", "true");
        } else if (status !== "all") {
          params.set("status", status);
        }
        if (sourceFilter !== "all") params.set("source", sourceFilter);
        if (difficultyFilter !== "all") params.set("difficulty", difficultyFilter);
        if (usageFilter !== "all") params.set("usage", usageFilter);
        if (usageStateFilter !== "all") params.set("usage_state", usageStateFilter);
        if (kindFilter !== "all") params.set("kind", kindFilter);
        if (kindFilter === "python" && codingTypeFilter !== "all") {
          params.set("coding_type", codingTypeFilter);
        }
        if (chapterFilter !== "all") params.set("chapter_id", chapterFilter);
        if (pointId) params.set("knowledge_point_id", pointId);

        const res = await api.get<QuestionPageResponse>(
          scoped(`/teacher/questions?${params.toString()}`, courseId),
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const pageItems = Array.isArray(res.items) ? res.items : [];
        if (res.total !== list.pager.total) throw new Error("筛选结果已变化，请刷新题库后重新选择。");
        let added = 0;
        for (const item of pageItems) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            collected.push(item);
            added += 1;
          }
        }
        if (collected.length >= targetCount || added === 0) break;
        pageNum += 1;
      }
      if (collected.length !== targetCount) throw new Error("未能完整读取待选题目，请刷新题库后重试。");
      deletion.togglePage(collected, true);
    } catch (cause) {
      if (!controller.signal.aborted) setDetailError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted && selectAllAbortRef.current === controller) {
        selectAllAbortRef.current = null;
        setSelectingAllFiltered(false);
      }
    }
  }

  async function quickApprove(row: QuestionRow) {
    if (approvingId || batchApproving || batchUpdatingUsage || approveAllOpen) return;
    const controller = new AbortController();
    approveAllAbortRef.current = controller;
    setApprovingId(row.id);
    setDetailError("");
    try {
      await approveDraft(courseId, row, controller.signal);
      if (controller.signal.aborted) return;
      toast.add({ title: `已通过审核：${row.title.slice(0, 24)}`, type: "success" });
      handleMutatedReload();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const msg = errorMessage(cause);
      setDetailError(approvalIssue(row, msg));
      toast.add({ title: msg, type: "error" });
    } finally {
      if (approveAllAbortRef.current === controller) {
        approveAllAbortRef.current = null;
        setApprovingId(null);
      }
    }
  }

  async function batchApprove(rows: QuestionRow[]) {
    if (!rows.length || approvingId || batchApproving || batchUpdatingUsage || approveAllOpen) return;
    const controller = new AbortController();
    approveAllAbortRef.current = controller;
    setBatchApproving(true);
    setDetailError("");
    try {
      const { approved, failed } = await approveDrafts(
        courseId, rows, controller.signal, (_, message) => setVerification(message),
      );
      if (controller.signal.aborted) return;
      const okCount = approved.length;
      if (okCount > 0) {
        deletion.clear();
        handleMutatedReload();
      }
      if (failed.length === 0) {
        toast.add({ title: `已批量通过审核 ${okCount} 道题目`, type: "success" });
      } else {
        const summary = `已通过 ${okCount} 道，${failed.length} 道失败`;
        setDetailError({ summary, failed });
        toast.add({
          title: summary,
          type: "error",
        });
      }
    } finally {
      if (approveAllAbortRef.current === controller) {
        approveAllAbortRef.current = null;
        setBatchApproving(false);
      }
    }
  }

  async function batchSetUsageToBoth(rows: QuestionRow[]) {
    if (!rows.length || batchUpdatingUsage || batchApproving || deletion.busy) return;
    setBatchUpdatingUsage(true);
    setDetailError("");
    try {
      const res = await api.post<BatchUsageResponse>(
        scoped("/teacher/questions/batch-usage", courseId),
        {
          question_ids: rows.map((row) => row.id),
          usage: "both",
        },
      );
      const updated = typeof res?.updated === "number" ? res.updated : 0;
      const skipped = typeof res?.skipped === "number" ? res.skipped : 0;
      const errors = Array.isArray(res?.errors) ? res.errors : [];

      if (updated > 0 || errors.length === 0) {
        deletion.clear();
        handleMutatedReload();
      }
      if (errors.length > 0) {
        const firstErr = errors[0]?.detail || "部分题目无法更新用途";
        setDetailError(
          `已设为通用 ${updated} 道${skipped > 0 ? `，跳过 ${skipped} 道` : ""}，${errors.length} 道失败：${firstErr}`,
        );
        toast.add({
          title: `已设为通用 ${updated} 道，${errors.length} 道失败`,
          description: skipped > 0 ? `另有 ${skipped} 道无需修改已跳过` : firstErr,
          type: "error",
        });
      } else {
        toast.add({
          title: skipped > 0
            ? `已将 ${updated} 道题目设为通用，跳过 ${skipped} 道`
            : `已将 ${updated} 道题目设为通用`,
          type: "success",
        });
      }
    } catch (cause) {
      const msg = errorMessage(cause);
      setDetailError(msg);
      toast.add({ title: msg, type: "error" });
    } finally {
      setBatchUpdatingUsage(false);
    }
  }

  function handleApproveAllOpenChange(next: boolean) {
    if (!next && approveAllSubmitting) return;
    if (!next) {
      approveAllAbortRef.current?.abort();
      approveAllAbortRef.current = null;
      setApproveAllOpen(false);
      setApproveAllLoading(false);
      setApproveAllLoadError("");
      setApproveAllResultError("");
      setApproveAllTargets({ approvable: [], truncatedTotal: null });
      setApproveAllProgress({ done: 0, total: 0 });
    }
  }

  async function openApproveAllDialog() {
    if (approvingId || batchApproving || batchUpdatingUsage || approveAllSubmitting) return;
    approveAllAbortRef.current?.abort();
    const controller = new AbortController();
    approveAllAbortRef.current = controller;

    setApproveAllOpen(true);
    setApproveAllLoading(true);
    setApproveAllLoadError("");
    setApproveAllResultError("");
    setApproveAllTargets({ approvable: [], truncatedTotal: null });
    setApproveAllProgress({ done: 0, total: 0 });

    try {
      const allItems: QuestionRow[] = [];
      const seenIds = new Set<string>();
      let page = 1;
      let total = 0;
      let fetchedCount = 0;
      const trimmedQuery = query.trim();

      while (true) {
        const params = new URLSearchParams({
          page: String(page),
          size: String(BANK_PAGE_SIZE),
          status: "draft",
          reviewable: "true",
          projection: "approval",
          bank: "true",
        });
        if (trimmedQuery) params.set("search", trimmedQuery);
        if (sourceFilter !== "all") params.set("source", sourceFilter);
        if (difficultyFilter !== "all") params.set("difficulty", difficultyFilter);
        if (usageFilter !== "all") params.set("usage", usageFilter);
        if (usageStateFilter !== "all") params.set("usage_state", usageStateFilter);
        if (kindFilter !== "all") params.set("kind", kindFilter);
        if (kindFilter === "python" && codingTypeFilter !== "all") {
          params.set("coding_type", codingTypeFilter);
        }
        if (chapterFilter !== "all") params.set("chapter_id", chapterFilter);
        if (pointId) params.set("knowledge_point_id", pointId);

        const res = await api.get<QuestionPageResponse>(
          scoped(`/teacher/questions?${params.toString()}`, courseId),
          controller.signal,
        );
        if (controller.signal.aborted) return;

        const pageItems = Array.isArray(res.items) ? res.items : [];
        total = typeof res.total === "number" ? res.total : pageItems.length;
        fetchedCount += pageItems.length;
        let added = 0;
        for (const item of pageItems) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            allItems.push(item);
            added += 1;
          }
        }
        if (pageItems.length === 0 || fetchedCount >= total || added === 0 || page >= 50) {
          break;
        }
        page += 1;
      }

      if (controller.signal.aborted) return;
      setApproveAllTargets({
        approvable: allItems,
        truncatedTotal: total > fetchedCount ? total : null,
      });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setApproveAllLoadError(errorMessage(cause));
      }
    } finally {
      if (!controller.signal.aborted && approveAllAbortRef.current === controller) {
        approveAllAbortRef.current = null;
        setApproveAllLoading(false);
      }
    }
  }

  async function confirmApproveAll() {
    const targets = approveAllTargets.approvable;
    if (targets.length === 0 || approveAllSubmitting || batchApproving) return;

    approveAllAbortRef.current?.abort();
    const controller = new AbortController();
    approveAllAbortRef.current = controller;

    setApproveAllSubmitting(true);
    setBatchApproving(true);
    setApproveAllResultError("");
    setApproveAllProgress({ done: 0, total: targets.length });

    try {
      const { approved, failed: failureEntries } = await approveDrafts(
        courseId, targets, controller.signal, (done, message) => {
          setVerification(message);
          setApproveAllProgress({ done, total: targets.length });
        },
      );
      const okCount = approved.length;
      if (controller.signal.aborted) return;

      deletion.clear();
      handleMutatedReload();

      if (failureEntries.length === 0) {
        setApproveAllOpen(false);
        setApproveAllTargets({ approvable: [], truncatedTotal: null });
        setApproveAllProgress({ done: 0, total: 0 });
        toast.add({ title: `已批量通过 ${okCount} 道待审核题目`, type: "success" });
      } else {
        const failedRows = failureEntries.map((entry) => entry.row);
        setApproveAllTargets((prev) => ({ ...prev, approvable: failedRows }));
        setApproveAllResultError({
          summary: `已通过 ${okCount} 道，${failureEntries.length} 道未通过`,
          failed: failureEntries,
        });
      }
    } finally {
      if (!controller.signal.aborted && approveAllAbortRef.current === controller) {
        approveAllAbortRef.current = null;
        setApproveAllSubmitting(false);
        setBatchApproving(false);
      }
    }
  }

  const startFastReview = useCallback(() => {
    const firstTarget = draftRows[0] ?? visible[0];
    if (firstTarget) void edit(firstTarget);
  }, [draftRows, edit, visible]);

  useEffect(() => {
    if (open || approveAllOpen || studentPreview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableElement(event.target)) return;
      if (event.key.toLowerCase() === "r" && visible.length > 0) {
        event.preventDefault();
        startFastReview();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, approveAllOpen, studentPreview, startFastReview, visible.length]);

  const activeIndex = editor.editing
    ? visible.findIndex((row) => row.id === editor.editing?.id)
    : -1;

  const queue: QuestionReviewQueue | undefined =
    activeIndex >= 0
      ? {
          index: activeIndex,
          total: visible.length,
          hasPrev: activeIndex > 0,
          hasNext: activeIndex < visible.length - 1,
          loading: loadingDetail,
          onPrev: () => {
            if (activeIndex > 0) void edit(visible[activeIndex - 1]);
          },
          onNext: () => {
            if (activeIndex < visible.length - 1) void edit(visible[activeIndex + 1]);
          },
          onApproved: () => {
            const currentId = visible[activeIndex]?.id;
            const nextDraft =
              visible.slice(activeIndex + 1).find((row) => row.status === "draft") ??
              visible.slice(0, activeIndex).find((row) => row.status === "draft" && row.id !== currentId);
            const fallbackNext = visible[activeIndex + 1];
            const target = nextDraft ?? fallbackNext;
            if (target) {
              toast.add({ title: "已通过审核，已切至下一题", type: "success" });
              void edit(target);
            } else {
              setOpen(false);
              toast.add({ title: "本页待审题目已审核完成", type: "success" });
            }
          },
        }
      : undefined;

  const extraFilterCount = (catalog ? [difficultyFilter, usageStateFilter, usageFilter, sourceFilter, status] : [difficultyFilter])
    .filter((v) => v !== "all").length;

  const hasActiveFilters =
    chapterFilter !== "all" ||
    kindFilter !== "all" ||
    codingTypeFilter !== "all" ||
    status !== "all" ||
    difficultyFilter !== "all" ||
    usageFilter !== "all" ||
    usageStateFilter !== "all" ||
    sourceFilter !== "all";

  function clearSelectionAndFirstPage() {
    selectAllAbortRef.current?.abort();
    setSelectingAllFiltered(false);
    list.firstPage();
    deletion.clear();
  }

  function resetFilters() {
    if (catalog) {
      catalog.select({ ...catalog, kind: "all", point: undefined });
      setQuery("");
    } else setChapterFilter("all");
    setKindFilter("all");
    setCodingTypeFilter("all");
    setDifficultyFilter("all");
    setUsageFilter("all");
    setUsageStateFilter("all");
    setSourceFilter("all");
    setHighlightedQuestionId(null);
    if (status !== "all") onStatusChange("all");
    clearSelectionAndFirstPage();
  }

  function handleOpenCourseware(materialId: number, pageNo: number) {
    if (onOpenCoursewarePage) {
      onOpenCoursewarePage(materialId, pageNo);
    } else {
      window.location.assign(`/teacher/courseware?course=${courseId}&material=${materialId}&page=${pageNo}`);
    }
  }

  return (
    <div className="space-y-3">
      <ApprovalNotice
        courseId={courseId}
        error={
          list.error ||
          detailError ||
          chapters.error ||
          materials.error ||
          point.error ||
          (!open ? error : "")
        }
      />

      {/* Inline failed / interrupted AI exercise jobs retry banners */}
      {failedJobs.map((job) => {
        const created = typeof job.result?.created === "number" ? job.result.created : 0;
        const jobLabel = KIND_LABELS[job.kind] ?? "AI 出题";
        const detailText = job.error || job.progress.message || "部分出题批次未完成";
        return (
          <Alert key={job.id} variant="destructive">
            <AlertTriangle aria-hidden="true" />
            <div className="col-start-2 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <AlertTitle>
                  {job.status === "interrupted" ? "AI 出题任务中断" : "AI 出题部分失败"}：{jobLabel}
                </AlertTitle>
                <AlertDescription>
                  {detailText}
                  {created > 0 ? `（已保留 ${created} 道待审草稿）` : ""}
                </AlertDescription>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {onRetryJob && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="bg-background text-foreground"
                    disabled={retryingJobId === job.id}
                    onClick={() => onRetryJob(job.id)}
                  >
                    {retryingJobId === job.id ? (
                      <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                      <RotateCcw aria-hidden="true" />
                    )}
                    仅重试失败项
                  </Button>
                )}
                {onDismissJob && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => onDismissJob(job.id)}
                  >
                    <X aria-hidden="true" />
                    忽略
                  </Button>
                )}
              </div>
            </div>
          </Alert>
        );
      })}

      <QuestionSurface courseId={courseId} filter={catalog ? {
        ...catalog,
        select: (next) => {
          if (catalog.chapter !== next.chapter || catalog.point !== next.point || catalog.kind !== next.kind) {
            clearSelectionAndFirstPage();
          }
          catalog.select(next);
        },
      } : undefined}>
        {/* Compact single-row filter bar */}
        <div className={catalog ? "qb-tools" : "flex flex-wrap items-center gap-2 border-b bg-muted/15 px-5 py-2.5"}>
          <div className={catalog ? "qb-search" : "relative min-w-44 max-w-60 flex-1"}>
            <Search
              className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="搜索题目"
              placeholder={catalog ? "搜索题干、代码或题名" : "搜索题名或题干…"}
              className="h-8 bg-background pl-8 text-sm"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                clearSelectionAndFirstPage();
              }}
            />
            {catalog && query && <Button variant="ghost" size="icon-xs" aria-label="清空搜索"
              onClick={() => { setQuery(""); clearSelectionAndFirstPage(); }}><X /></Button>}
          </div>

          {!catalog && <SelectField
            aria-label="所属章节"
            className="h-8 bg-background text-xs"
            value={chapterFilter}
            onValueChange={(value) => {
              setChapterFilter(value);
              clearSelectionAndFirstPage();
            }}
          >
            <option value="all">全部章节</option>
            {(chapters.data?.chapters ?? []).map((ch) => (
              <option key={ch.id} value={String(ch.id)}>
                {formatChapterLabel(ch.title, ch.order_index, " · ")}
              </option>
            ))}
          </SelectField>}

          <QuestionKindSelect
            aria-label="题目类型"
            className="h-8 bg-background text-xs"
            value={kindFilter === "python" && codingTypeFilter !== "all" ? codingTypeFilter : kindFilter}
            onValueChange={(value) => {
              const subtype = isCodingType(value);
              if (catalog) catalog.select({ ...catalog, kind: value });
              setKindFilter(subtype ? "python" : value);
              setCodingTypeFilter(subtype ? value : "all");
              clearSelectionAndFirstPage();
            }}
          />

          {(!catalog || moreFiltersOpen) && <div className={catalog ? "qb-tools qb-extra order-last w-full" : "contents"}>
          <SelectField
            aria-label="题目状态"
            className="h-8 bg-background text-xs"
            value={status}
            onValueChange={(value) => {
              onStatusChange(value);
              clearSelectionAndFirstPage();
            }}
          >
            <option value="all">全部审核状态</option>
            <option value="reviewable">待我审核</option>
            {Object.entries(statuses).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </SelectField>

          <SelectField
            aria-label="题目来源"
            className="h-8 bg-background text-xs"
            value={sourceFilter}
            onValueChange={(value) => {
              setSourceFilter(value);
              clearSelectionAndFirstPage();
            }}
          >
            <option value="all">全部来源</option>
            {Object.entries(originLabels).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </SelectField>

          <SelectField
            aria-label="教学用途"
            className="h-8 bg-background text-xs"
            value={usageFilter}
            onValueChange={(value) => {
              setUsageFilter(value as "all" | QuestionUsage);
              clearSelectionAndFirstPage();
            }}
          >
            <option value="all">全部用途</option>
            {Object.entries(questionUsageLabels).map(([key, value]) => (
              <option key={key} value={key}>
                {key === "both" ? "通用或仅限练习" : value}
              </option>
            ))}
          </SelectField>

          <SelectField
            aria-label="使用状态"
            className="h-8 bg-background text-xs"
            value={usageStateFilter}
            onValueChange={(value) => {
              setUsageStateFilter(value as UsageStateFilter);
              clearSelectionAndFirstPage();
            }}
          >
            <option value="all">全部使用状态</option>
            <option value="unused">未被使用（闲置）</option>
            <option value="used">已被使用</option>
          </SelectField>
          {catalog && <SelectField aria-label="题目难度" value={difficultyFilter} onValueChange={(value) => {
            setDifficultyFilter(value);
            clearSelectionAndFirstPage();
          }}>
            <option value="all">全部难度</option>
            <option value="易">基础</option>
            <option value="中">适中</option>
            <option value="难">挑战</option>
            <option value="unset">未标注</option>
          </SelectField>}
          </div>}

          {!catalog && pointId && (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2.5 text-xs font-medium text-primary">
              <Filter className="size-3" aria-hidden="true" />
              <span>
                知识点 · {point.data?.[0]?.title ?? (point.loading ? "加载中…" : "当前知识点")}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="清除知识点筛选"
                className="h-5 w-5"
                onClick={clearPoint}
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            </span>
          )}

          <Button
            type="button"
            size="sm"
            variant={moreFiltersOpen || extraFilterCount > 0 ? "secondary" : "outline"}
            className="h-8 text-xs"
            aria-expanded={moreFiltersOpen}
            onClick={() => setMoreFiltersOpen((v) => !v)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {catalog ? "筛选" : "更多筛选"}
            {extraFilterCount > 0 && (
              <Badge variant="default" className="h-4 px-1 text-[10px] tabular-nums">
                {extraFilterCount}
              </Badge>
            )}
            {moreFiltersOpen ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          </Button>

          {(catalog ? !!pointId || !!query || kindFilter !== "all" || extraFilterCount > 0 : hasActiveFilters) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs text-muted-foreground"
              onClick={resetFilters}
            >
              <RotateCcw aria-hidden="true" />
              重置筛选
            </Button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {catalog && <Button variant={managing ? "secondary" : "ghost"} size="sm"
              aria-pressed={managing} onClick={() => {
                if (managing) {
                  selectAllAbortRef.current?.abort();
                  setSelectingAllFiltered(false);
                  deletion.clear();
                }
                setManaging(!managing);
              }}>
              <ListChecks />{managing ? "退出批量" : "批量操作"}
            </Button>}
            {draftRows.length > 0 && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-8 text-xs"
                  title="按 R 打开首道待审题，支持快捷键连续审核"
                  onClick={startFastReview}
                >
                  <CheckCheck aria-hidden="true" />
                  快速审题（{draftRows.length}）
                </Button>
                {(!catalog || managing) && <Button
                  type="button"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={Boolean(approvingId) || batchApproving || batchUpdatingUsage}
                  onClick={() => void openApproveAllDialog()}
                >
                  <CheckCircle2 aria-hidden="true" />
                  批量通过全部待审
                </Button>}
              </>
            )}
            {!hidePrimaryActions && (
              <>
                {toolbarExtra}
                <Button type="button" size="sm" variant="outline" onClick={() => setImportCodingOpen(true)}>
                  <Upload aria-hidden="true" /> 导入编程题
                </Button>
                <Button type="button" size="sm" onClick={() => void edit(null)}>
                  <Plus aria-hidden="true" /> 新建题目
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Collapsible difficulty filter */}
        {!catalog && moreFiltersOpen && (
          <div className="flex flex-wrap items-center gap-2 border-b bg-muted/10 px-5 py-2 text-xs">
            <span className="text-muted-foreground">扩展筛选：</span>
            <SelectField
              aria-label="题目难度"
              className="h-7 bg-background text-xs"
              value={difficultyFilter}
              onValueChange={(value) => {
                setDifficultyFilter(value);
                clearSelectionAndFirstPage();
              }}
            >
              <option value="all">全部难度</option>
              <option value="易">难度：易</option>
              <option value="中">难度：中</option>
              <option value="难">难度：难</option>
              <option value="unset">难度：未标注</option>
            </SelectField>
          </div>
        )}

        {/* Cross-page select-all filtered results banner */}
        {catalog && managing && list.rows.length > 0 && (
          <div className="flex items-center gap-3 px-3 text-sm">
            <SelectTablePage actions={deletion} rows={list.rows} /> 选择本页
            <span className="ml-auto text-xs text-muted-foreground">筛选结果共 {list.pager.total} 道</span>
          </div>
        )}
        {(pageAllSelected || deletion.atLimit) && list.pager.total > list.rows.length && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-blue-50/70 px-5 py-2 text-xs text-blue-950 dark:bg-blue-950/30 dark:text-blue-100">
            {allFilteredSelected || deletion.atLimit ? (
              <span role="status">
                已选中 <strong className="tabular-nums">{deletion.selected.length}</strong> 道题
                {remaining ? `，已达单批上限，另有 ${remaining} 道未选` : "，已覆盖全部筛选结果"}
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  已选本页 <strong className="tabular-nums">{list.rows.length}</strong> 道，共{" "}
                  <strong className="tabular-nums">{list.pager.total}</strong> 道筛选结果
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="bg-background text-foreground"
                  disabled={deletion.busy}
                  onClick={() => void selectAllFilteredResults()}
                >
                  {selectingAllFiltered ? (
                    <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  ) : (
                    <CheckSquare aria-hidden="true" />
                  )}
                  {selectingAllFiltered ? "正在选择…" : list.pager.total > BANK_BATCH_LIMIT
                    ? `跨页选至 ${BANK_BATCH_LIMIT} 道`
                    : "选中全部可管理题目"}
                </Button>
              </div>
            )}
          </div>
        )}

        <DeleteSelection
          actions={deletion}
          extraActions={
            selectedApprovable.length > 0 || selectedUsageTargets.length > 0 ? (
              <>
                {selectedApprovable.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={Boolean(approvingId) || batchApproving || batchUpdatingUsage || deletion.busy}
                    onClick={() => void batchApprove(selectedApprovable)}
                  >
                    {batchApproving ? (
                      <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                      <CheckCheck aria-hidden="true" />
                    )}
                    {batchApproving
                      ? verification || "正在通过…"
                      : `批量通过审核（${selectedApprovable.length}）`}
                  </Button>
                )}
                {selectedUsageTargets.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={Boolean(approvingId) || batchUpdatingUsage || batchApproving || deletion.busy}
                    onClick={() => void batchSetUsageToBoth(selectedUsageTargets)}
                  >
                    {batchUpdatingUsage ? (
                      <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                      <Unlock aria-hidden="true" />
                    )}
                    {batchUpdatingUsage
                      ? "正在设为通用…"
                      : `设为通用（${selectedUsageTargets.length}）`}
                  </Button>
                )}
              </>
            ) : null
          }
        />

        {list.loading ? (
          <TableSkeleton framed={false} />
        ) : !list.rows.length ? (
          <Empty title="没有匹配的题目" />
        ) : catalog ? (
          <BankRows courseId={courseId} catalog={catalog} rows={list.rows} selection={deletion} selecting={managing}
            selectedId={highlightedQuestionId} edit={(q) => void edit(q)} approve={(q) => void quickApprove(q)}
            busy={!!approvingId || batchApproving || batchUpdatingUsage} onUsageClick={onUsageClick}
            onOpenCourseware={handleOpenCourseware}
            describe={(q) => [
              q.id, originLabels[q.origin ?? q.source_type], q.student_work && publicationLabels[q.student_work.state],
              formatCreatedAtTitle(q.created_at), isFreshQuestion(q, combinedRecentIds) ? "最近新增" : "",
            ].filter(Boolean).join(" · ")}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <SelectTablePage actions={deletion} rows={list.rows} />
                </TableHead>
                <TableHead>题目与知识点</TableHead>
                <TableHead className="w-24 2xl:w-32">来源</TableHead>
                <TableHead className="w-[132px] 2xl:w-40">题型 / 难度</TableHead>
                <TableHead className="w-[136px] 2xl:w-[176px]">用途与占用</TableHead>
                <TableHead className="w-20 2xl:w-24">状态</TableHead>
                <TableHead className="w-[132px] text-right 2xl:w-[168px]">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.map((q) => {
                const isStudent = q.origin === "student";
                const student = q.student_work;
                const sourceLabel = originLabels[q.origin ?? (q.source_type === "ai_generated" ? "ai_generated" : "imported")];
                const fresh = isFreshQuestion(q, combinedRecentIds);
                const focused = highlightedQuestionId === q.id;
                const createdLabel = formatCreatedAtLabel(q.created_at);
                const hasServerPlainPrompt =
                  typeof q.prompt_plain === "string" && q.prompt_plain.trim().length > 0;
                const rawPromptSnippet = (q.prompt_preview ?? q.stem_preview ?? q.prompt ?? "").trim();
                const promptSnippet =
                  hasServerPlainPrompt && typeof q.prompt_preview === "string"
                    ? q.prompt_preview.trim()
                    : rawPromptSnippet;
                const promptHoverText = hasServerPlainPrompt
                  ? q.prompt_plain!.trim()
                  : toPlainPromptText(q.prompt ?? rawPromptSnippet);
                const normalizedTitle = stripInlineMarkdown(q.title);
                const showPromptSnippet =
                  Boolean(promptSnippet)
                  && (
                    (promptSnippet !== q.title && stripInlineMarkdown(promptSnippet) !== normalizedTitle)
                    || (Boolean(promptHoverText) && promptHoverText !== normalizedTitle)
                  );
                const { materialId, pageNo } = readRowSourcePage(q);
                const kpTitles = Array.isArray(q.knowledge_point_titles)
                  ? q.knowledge_point_titles.filter(Boolean)
                  : [];
                const chapterText =
                  q.chapter_ids
                    .map(
                      (id) =>
                        chapters.data?.chapters.find((c) => c.id === id)?.title ?? "章节",
                    )
                    .join("、") || "未归类";

                return (
                  <TableRow
                    key={q.id}
                    data-focused={focused ? "true" : undefined}
                    data-state={deletion.isSelected(q) || focused ? "selected" : undefined}
                    className={
                      focused && !deletion.isSelected(q)
                        ? "bg-accent/60"
                        : fresh && !deletion.isSelected(q)
                          ? q.source_type === "ai_generated"
                            ? "bg-violet-50/35"
                            : "bg-sky-50/30"
                          : undefined
                    }
                  >
                    <TableCell>
                      <SelectTableRow actions={deletion} row={q} />
                    </TableCell>

                    {/* Column 2: 题目与知识点 */}
                    <TableCell className="max-w-0">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button
                          type="button"
                          className="min-w-0 truncate text-left font-medium hover:underline"
                          title={stripInlineMarkdown(q.title)}
                          onClick={() => void edit(q)}
                        >
                          <QuestionInlineMarkdown text={q.title} />
                        </button>
                        {focused && (
                          <Badge variant="secondary" className="h-4.5 shrink-0 px-1.5 text-[11px] font-medium">
                            当前定位
                          </Badge>
                        )}
                        {fresh && (
                          <Badge
                            variant="outline"
                            className={
                              q.source_type === "ai_generated"
                                ? "h-4.5 shrink-0 border-violet-300 bg-violet-50 px-1.5 text-[11px] font-medium text-violet-700"
                                : "h-4.5 shrink-0 border-sky-300 bg-sky-50 px-1.5 text-[11px] font-medium text-sky-700"
                            }
                          >
                            {q.source_type === "ai_generated" && <Sparkles className="size-3" aria-hidden="true" />}
                            {q.source_type === "ai_generated" ? "新生成" : "最新"}
                          </Badge>
                        )}
                      </div>
                      {showPromptSnippet && (
                        promptHoverText ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <p
                                  tabIndex={0}
                                  data-slot="question-prompt-preview"
                                  className="mt-0.5 truncate text-xs leading-5 text-muted-foreground focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-ring"
                                />
                              }
                            >
                              {hasServerPlainPrompt && typeof q.prompt_preview === "string" ? (
                                promptSnippet
                              ) : (
                                <QuestionInlineMarkdown text={promptSnippet} />
                              )}
                            </TooltipTrigger>
                            <PromptTooltipContent
                              side="bottom"
                              align="start"
                              className="max-w-md max-h-72 overflow-y-auto whitespace-pre-line break-words text-left leading-relaxed"
                            >
                              {promptHoverText}
                            </PromptTooltipContent>
                          </Tooltip>
                        ) : (
                          <p
                            data-slot="question-prompt-preview"
                            className="mt-0.5 truncate text-xs leading-5 text-muted-foreground"
                          >
                            {hasServerPlainPrompt && typeof q.prompt_preview === "string" ? (
                              promptSnippet
                            ) : (
                              <QuestionInlineMarkdown text={promptSnippet} />
                            )}
                          </p>
                        )
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {kpTitles.slice(0, 3).map((kp, idx) => (
                          <Badge
                            key={`${q.id}-kp-${idx}`}
                            variant="secondary"
                            title={kp}
                            className="h-4.5 max-w-44 truncate px-1.5 text-[10px] font-normal"
                          >
                            {kp}
                          </Badge>
                        ))}
                        {kpTitles.length > 3 && (
                          <Badge
                            variant="outline"
                            title={kpTitles.join("、")}
                            className="h-4.5 px-1.5 text-[10px] font-normal tabular-nums text-muted-foreground"
                          >
                            +{kpTitles.length - 3}
                          </Badge>
                        )}
                        {materialId && pageNo && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="h-4.5 px-1.5 text-[10px]"
                            onClick={() => handleOpenCourseware(materialId, pageNo)}
                          >
                            <BookOpen className="size-2.5" aria-hidden="true" />
                            参考 P{pageNo}
                          </Button>
                        )}
                        <span
                          className="truncate text-[11px] text-muted-foreground"
                          title={formatCreatedAtTitle(q.created_at)}
                        >
                          {chapterText}
                          {createdLabel
                            ? ` · ${q.source_type === "ai_generated" ? "生成于" : "创建于"} ${createdLabel}`
                            : ""}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell className="whitespace-normal">
                      <Badge variant={isStudent ? "secondary" : q.source_type === "ai_generated" ? "info" : "outline"}>
                        {sourceLabel}
                      </Badge>
                      {student && <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{student.author}</p>}
                    </TableCell>

                    {/* 题型 / 难度 */}
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                          {questionTypeLabel(q.kind, q.coding_type)}
                        </Badge>
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <span>难度：</span>
                        {q.difficulty ? (
                          <Badge variant={difficultyBadgeVariant(q.difficulty)} className="h-4 px-1.5 text-[10px]">
                            {q.difficulty}
                          </Badge>
                        ) : (
                          <span>未标注</span>
                        )}
                      </div>
                    </TableCell>

                    {/* Column 4: 用途与占用 */}
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-wrap items-center gap-1">
                        {isStudent ? (
                          <span className="text-xs [overflow-wrap:anywhere]">
                            {student?.classroom}<br /><span className="text-muted-foreground">仅限本班练习</span>
                          </span>
                        ) : q.usage === "assessment" ? (
                          <Badge
                            variant="outline"
                            className="h-5 border-violet-300 bg-violet-50 px-1.5 text-[11px] text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200"
                          >
                            测验专用
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="h-5 px-1.5 text-[11px] text-muted-foreground">
                            {isStructuredKind(q.kind) ? "仅限练习" : "通用"}
                          </Badge>
                        )}
                        {!isStudent && <QuestionUsageBadges source={q} showEmpty onUsageClick={onUsageClick} />}
                      </div>
                    </TableCell>

                    {/* Column 5: 状态 */}
                    <TableCell>
                      <Badge variant={statusBadgeVariant(q.status)}>
                        {student ? publicationLabels[student.state] ?? statuses[q.status] : statuses[q.status]}
                      </Badge>
                    </TableCell>

                    {/* Column 6: 操作 (clear icon + text buttons) */}
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {isStudent ? (
                          <Button size="xs" variant="outline" onClick={() => void edit(q)}>查看题目</Button>
                        ) : <>
                        {q.status !== "ready" && (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            title={q.needs_example_run ? "通过时自动验题" : "通过审核"}
                            disabled={Boolean(approvingId) || batchApproving || batchUpdatingUsage}
                            aria-label={`通过${q.title}`}
                            className="border-emerald-300 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:border-emerald-800 dark:text-emerald-300"
                            onClick={() => void quickApprove(q)}
                          >
                            {approvingId === q.id ? (
                              <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                              <Check aria-hidden="true" />
                            )}
                            {q.needs_example_run ? "验证并通过" : "通过"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          aria-label={`编辑${q.title}`}
                          onClick={() => void edit(q)}
                        >
                          <Pencil aria-hidden="true" />
                          编辑
                        </Button>
                        </>}
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`删除${q.title}`}
                          onClick={() => deletion.ask([q])}
                        >
                          <Trash2 aria-hidden="true" />
                          删除
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <div className={catalog ? "" : "[&>.pager]:border-t! [&>.pager]:border-t-border! [&>.pager]:px-5!"}>
          <Pager {...list.pager} />
        </div>
      </QuestionSurface>

      <Dialog open={!!studentPreview} onOpenChange={(open) => { if (!open) setStudentPreview(undefined); }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl [overflow-wrap:anywhere]">
          <DialogHeader>
            <DialogTitle className="pr-6">{studentPreview?.title}</DialogTitle>
            <DialogDescription>
              学生创作 · {studentPreview?.student_work?.classroom} · {studentPreview?.student_work?.author} · 已发表版本
            </DialogDescription>
          </DialogHeader>
          {studentPreview && <QuestionDetail courseId={courseId} questionId={studentPreview.id} bank showAnswer />}
        </DialogContent>
      </Dialog>
      <QuestionDialog
        editor={editor}
        courseId={courseId}
        course={chapters}
        materials={materials}
        queue={queue}
      />
      <ImportCodingDialog
        open={importCodingOpen}
        courseId={courseId}
        chapters={chapters.data?.chapters ?? []}
        onOpenChange={setImportCodingOpen}
        onImported={(ids) => {
          if (ids?.length) setLocalRecentIds(ids);
          list.firstPage();
          handleMutatedReload();
        }}
      />
      <Dialog open={approveAllOpen} onOpenChange={handleApproveAllOpenChange}>
        <DialogContent className="sm:max-w-md" showCloseButton={!approveAllSubmitting}>
          <DialogHeader>
            <DialogTitle>一键通过全部待审核题目</DialogTitle>
            <DialogDescription>
              将把{hasScopeFilters ? "当前筛选范围" : "当前范围"}内可审核的待审核题目批量设为「可用」。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <ApprovalNotice courseId={courseId} error={approveAllLoadError || approveAllResultError} />
            {approveAllLoading ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-3 text-sm text-muted-foreground"
              >
                <LoaderCircle
                  className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>正在统计待审核题目…</span>
              </div>
            ) : approveAllSubmitting ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border bg-muted/30 px-3 py-3 text-sm text-foreground tabular-nums"
              >
                <LoaderCircle
                  className="size-4 shrink-0 animate-spin motion-reduce:animate-none text-muted-foreground"
                  aria-hidden="true"
                />
                <span>
                  {verification || `正在通过 ${approveAllProgress.done} / ${approveAllProgress.total}…`}
                </span>
              </div>
            ) : !approveAllLoadError ? (
              <div className="space-y-2.5 text-sm">
                {approveAllResultError ? (
                  <p className="text-muted-foreground">
                    剩余{" "}
                    <strong className="tabular-nums text-foreground">
                      {approveAllTargets.approvable.length}
                    </strong>{" "}
                    道待审核题目尚未通过，可修改后重试。
                  </p>
                ) : approveAllTargets.approvable.length > 0 ? (
                  <p className="text-foreground">
                    将把{hasScopeFilters ? "当前筛选范围" : "当前范围"}下的{" "}
                    <strong className="tabular-nums">{approveAllTargets.approvable.length}</strong>{" "}
                    道待审核题目全部设为可用。练习专用题仅进入练习题池。
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    {hasScopeFilters ? "当前筛选范围" : "当前范围"}下暂无可由您审核的待审核题目。
                  </p>
                )}
                {approveAllTargets.approvable.some(row => row.needs_example_run) && (
                  <p role="note" className="text-sm text-muted-foreground">
                    浏览器会自动验证代码辨析题的示例。验证失败的题目仍保留为草稿。
                  </p>
                )}
                {approveAllTargets.approvable.some(row => isStructuredKind(row.kind ?? "")) && (
                  <p role="note" className="text-sm text-muted-foreground">
                    代码排序题与辨析题将复用当前验题结果。尚未验证的题由服务器隔离运行，失败的题仍保留为草稿。
                  </p>
                )}
                {approveAllTargets.truncatedTotal !== null && (
                  <p
                    role="note"
                    className="rounded-md border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground"
                  >
                    当前共检测到{" "}
                    <strong className="tabular-nums text-foreground">
                      {approveAllTargets.truncatedTotal}
                    </strong>{" "}
                    道待审题目，单批最多加载前 5000 道；通过后可再次点击继续处理剩余题目。
                  </p>
                )}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={approveAllSubmitting}
              onClick={() => handleApproveAllOpenChange(false)}
            >
              <X aria-hidden="true" />
              {approveAllResultError ? "关闭" : "取消"}
            </Button>
            <Button
              type="button"
              disabled={
                approveAllLoading ||
                approveAllSubmitting ||
                Boolean(approveAllLoadError) ||
                approveAllTargets.approvable.length === 0
              }
              onClick={() => void confirmApproveAll()}
            >
              {approveAllSubmitting ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : approveAllResultError ? (
                <RotateCcw aria-hidden="true" />
              ) : (
                <CheckCircle2 aria-hidden="true" />
              )}
              {approveAllSubmitting
                ? "正在通过…"
                : approveAllResultError
                  ? "重试未通过题目"
                  : "确认全部通过"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
