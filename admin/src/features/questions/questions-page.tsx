import {
  Empty,
  ErrorNotice,
  Pager,
} from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { TableSkeleton } from "@/components/skeletons";
import { SelectField } from "@/components/select-field";
import {
  DeleteSelection,
  SelectTablePage,
  SelectTableRow,
  useTableDelete,
} from "@/components/table-delete";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { api, errorMessage, scoped } from "@/lib/api";
import type { Course, Material, Point, Question } from "@/lib/types";
import { useCatalogPage } from "@/lib/use-catalog-page";
import { useResource } from "@/lib/use-resource";
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  Filter,
  LoaderCircle,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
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
import "./questions.css";
import { codingTypeLabels, kinds, questionUsageLabels, statuses, type CodingType, type QuestionUsage } from "./types";
import { useQuestionEditor } from "./use-editor";

type QuestionRow = Pick<
  Question,
  | "id"
  | "title"
  | "kind"
  | "status"
  | "source_type"
  | "chapter_ids"
  | "usages"
  | "used_in_assessment"
  | "used_in_practice"
  | "used_in_inserted_page"
  | "activities"
> & {
  difficulty?: string | null;
  coding_type?: string | null;
  usage?: string | null;
  created_at?: string | null;
};

type QuestionPageResponse = {
  items: QuestionRow[];
  page: number;
  total: number;
};

const RECENT_WINDOW_MS = 2 * 60 * 60 * 1000;
const APPROVE_ALL_PAGE_SIZE = 100;
const APPROVE_ALL_CONCURRENCY = 4;

function parseCreatedAtMs(value?: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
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

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[role='combobox'],[role='listbox'],[role='dialog']"));
}

export function Questions({
  courseId,
  chapterId,
  onChapterChange,
  initialQuestionId,
  onConsumeQuestion,
  pointId,
  clearPoint,
  status,
  onStatusChange,
  toolbarExtra,
  reloadRef,
  recentIds,
}: {
  courseId: number;
  chapterId?: string;
  onChapterChange?: (value: string) => void;
  initialQuestionId?: string;
  onConsumeQuestion?: () => void;
  pointId?: string;
  clearPoint: () => void;
  status: string;
  onStatusChange: (value: string) => void;
  toolbarExtra?: ReactNode;
  reloadRef?: MutableRefObject<(() => void) | null>;
  recentIds?: ReadonlySet<string>;
}) {
  const [query, setQuery] = useState(""),
    [localChapterFilter, setLocalChapterFilter] = useState(() => chapterId ?? "all"),
    [sourceFilter, setSourceFilter] = useState("all"),
    [difficultyFilter, setDifficultyFilter] = useState("all"),
    [usageFilter, setUsageFilter] = useState<"all" | QuestionUsage>("all"),
    [kindFilter, setKindFilter] = useState("all"),
    [codingTypeFilter, setCodingTypeFilter] = useState("all"),
    [importCodingOpen, setImportCodingOpen] = useState(false),
    [localRecentIds, setLocalRecentIds] = useState<string[]>([]),
    [highlightedQuestionId, setHighlightedQuestionId] = useState<string | null>(
      () => initialQuestionId ?? null,
    );
  const chapterFilter = onChapterChange ? (chapterId ?? "all") : localChapterFilter;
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
    source: sourceFilter,
    difficulty: difficultyFilter,
    usage: usageFilter,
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
    pointId
      ? scoped("/teacher/knowledge-point-labels?ids=" + encodeURIComponent(pointId), courseId)
      : null,
  );
  const editor = useQuestionEditor(courseId, list.reload);
  const { open, error, edit: openEditor, setOpen } = editor;
  const chapters = useResource<Pick<Course, "chapters">>(
    scoped("/teacher/catalog?view=chapters", courseId),
  );
  const materials = useResource<Material[]>(
    open ? scoped("/teacher/materials", courseId) : null,
  );
  const pending = useRef<AbortController | null>(null);
  const approveAllAbortRef = useRef<AbortController | null>(null);
  const consumedQuestionRef = useRef<string | null>(null);
  const openEditorRef = useRef(openEditor);
  openEditorRef.current = openEditor;
  const onConsumeQuestionRef = useRef(onConsumeQuestion);
  onConsumeQuestionRef.current = onConsumeQuestion;
  const [detailError, setDetailError] = useState("");
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [batchApproving, setBatchApproving] = useState(false);
  const [approveAllOpen, setApproveAllOpen] = useState(false);
  const [approveAllLoading, setApproveAllLoading] = useState(false);
  const [approveAllLoadError, setApproveAllLoadError] = useState("");
  const [approveAllTargets, setApproveAllTargets] = useState<{
    approvable: QuestionRow[];
    interactiveSkipped: QuestionRow[];
    truncatedTotal: number | null;
  }>({ approvable: [], interactiveSkipped: [], truncatedTotal: null });
  const [approveAllSubmitting, setApproveAllSubmitting] = useState(false);
  const [approveAllProgress, setApproveAllProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [approveAllResultError, setApproveAllResultError] = useState("");

  useEffect(
    () => () => {
      pending.current?.abort();
      approveAllAbortRef.current?.abort();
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

  const visible = list.rows;
  const draftRows = useMemo(
    () => visible.filter((row) => row.status === "draft"),
    [visible],
  );
  const deletion = useTableDelete<QuestionRow>(
    (q) => scoped(`/teacher/questions/${encodeURIComponent(q.id)}`, courseId),
    list.reload,
    { courseId, kind: () => "question" },
  );

  const selectedApprovable = deletion.selected.filter((row) => row.status !== "ready");

  async function quickApprove(row: QuestionRow) {
    if (approvingId || batchApproving) return;
    setApprovingId(row.id);
    setDetailError("");
    try {
      await api.put(scoped(`/teacher/questions/${encodeURIComponent(row.id)}`, courseId), {
        status: "ready",
        ...(row.status === "draft" ? { expected_status: "draft" } : {}),
      });
      toast.add({ title: `已通过审核：${row.title.slice(0, 24)}`, type: "success" });
      list.reload();
    } catch (cause) {
      const msg = errorMessage(cause);
      setDetailError(msg);
      toast.add({ title: msg, type: "error" });
    } finally {
      setApprovingId(null);
    }
  }

  async function batchApprove(rows: QuestionRow[]) {
    if (!rows.length || batchApproving) return;
    setBatchApproving(true);
    setDetailError("");
    let okCount = 0;
    const failures: string[] = [];
    try {
      for (const row of rows) {
        try {
          await api.put(scoped(`/teacher/questions/${encodeURIComponent(row.id)}`, courseId), {
            status: "ready",
            ...(row.status === "draft" ? { expected_status: "draft" } : {}),
          });
          okCount += 1;
        } catch (cause) {
          failures.push(`${row.title.slice(0, 18)}：${errorMessage(cause)}`);
        }
      }
      if (okCount > 0) {
        deletion.clear();
        list.reload();
      }
      if (failures.length === 0) {
        toast.add({ title: `已批量通过审核 ${okCount} 道题目`, type: "success" });
      } else {
        setDetailError(`已通过 ${okCount} 道，以下 ${failures.length} 道未通过：${failures[0]}`);
        toast.add({
          title: `已通过 ${okCount} 道，${failures.length} 道失败`,
          type: "error",
        });
      }
    } finally {
      setBatchApproving(false);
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
      setApproveAllTargets({ approvable: [], interactiveSkipped: [], truncatedTotal: null });
      setApproveAllProgress({ done: 0, total: 0 });
    }
  }

  async function openApproveAllDialog() {
    if (batchApproving || approveAllSubmitting) return;
    approveAllAbortRef.current?.abort();
    const controller = new AbortController();
    approveAllAbortRef.current = controller;

    setApproveAllOpen(true);
    setApproveAllLoading(true);
    setApproveAllLoadError("");
    setApproveAllResultError("");
    setApproveAllTargets({ approvable: [], interactiveSkipped: [], truncatedTotal: null });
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
          size: String(APPROVE_ALL_PAGE_SIZE),
          status: "draft",
          reviewable: "true",
        });
        if (trimmedQuery) params.set("search", trimmedQuery);
        if (sourceFilter !== "all") params.set("source", sourceFilter);
        if (difficultyFilter !== "all") params.set("difficulty", difficultyFilter);
        if (usageFilter !== "all") params.set("usage", usageFilter);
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
      const approvable = allItems.filter((item) => item.kind !== "interactive");
      const interactiveSkipped = allItems.filter((item) => item.kind === "interactive");
      setApproveAllTargets({
        approvable,
        interactiveSkipped,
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

    let cursor = 0;
    let done = 0;
    let okCount = 0;
    const failureEntries: { index: number; row: QuestionRow; message: string }[] = [];
    const workerCount = Math.min(APPROVE_ALL_CONCURRENCY, targets.length);

    try {
      async function worker() {
        while (cursor < targets.length) {
          if (controller.signal.aborted) return;
          const index = cursor;
          cursor += 1;
          const row = targets[index];
          try {
            await api.put(
              scoped(`/teacher/questions/${encodeURIComponent(row.id)}`, courseId),
              { status: "ready", expected_status: "draft" },
              controller.signal,
            );
            okCount += 1;
          } catch (cause) {
            if (controller.signal.aborted) return;
            failureEntries.push({
              index,
              row,
              message: `${row.title.slice(0, 18)}：${errorMessage(cause)}`,
            });
          } finally {
            if (!controller.signal.aborted) {
              done += 1;
              setApproveAllProgress({ done, total: targets.length });
            }
          }
        }
      }

      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      if (controller.signal.aborted) return;

      deletion.clear();
      list.reload();

      if (failureEntries.length === 0) {
        setApproveAllOpen(false);
        setApproveAllTargets({ approvable: [], interactiveSkipped: [], truncatedTotal: null });
        setApproveAllProgress({ done: 0, total: 0 });
        toast.add({ title: `已一键通过 ${okCount} 道待审核题目`, type: "success" });
      } else {
        failureEntries.sort((a, b) => a.index - b.index);
        const failedRows = failureEntries.map((entry) => entry.row);
        setApproveAllTargets((prev) => ({ ...prev, approvable: failedRows }));
        setApproveAllResultError(
          `已通过 ${okCount} 道，${failureEntries.length} 道未通过（首条失败原因：${failureEntries[0].message}）`,
        );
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
    if (open || approveAllOpen) return;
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
  }, [open, approveAllOpen, startFastReview, visible.length]);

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

  const hasActiveFilters =
    chapterFilter !== "all" ||
    kindFilter !== "all" ||
    codingTypeFilter !== "all" ||
    status !== "all" ||
    difficultyFilter !== "all" ||
    usageFilter !== "all" ||
    sourceFilter !== "all";

  const hasScopeFilters =
    query.trim().length > 0 ||
    Boolean(pointId) ||
    chapterFilter !== "all" ||
    kindFilter !== "all" ||
    difficultyFilter !== "all" ||
    usageFilter !== "all" ||
    sourceFilter !== "all";

  function resetFilters() {
    setChapterFilter("all");
    setKindFilter("all");
    setCodingTypeFilter("all");
    setDifficultyFilter("all");
    setUsageFilter("all");
    setSourceFilter("all");
    setHighlightedQuestionId(null);
    if (status !== "all") onStatusChange("all");
    list.firstPage();
    deletion.clear();
  }

  return (
    <>
      <ErrorNotice
        message={
          list.error ||
          detailError ||
          chapters.error ||
          materials.error ||
          point.error ||
          (!open ? error : "")
        }
      />
      {!open && editor.savedWarning && (
        <Alert variant="warning" role="status" className="mb-3">
          <AlertTriangle aria-hidden="true" />
          <AlertDescription>{editor.savedWarning}</AlertDescription>
        </Alert>
      )}
      <Card className="gap-0 overflow-hidden py-0">
        {pointId && (
          <div className="flex items-center gap-2.5 border-b bg-muted/20 px-5 py-2 text-sm">
            <Filter className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>
              知识点 · {point.data?.[0]?.title ?? (point.loading ? "加载中…" : "当前知识点")}
            </span>
            <Button type="button" size="xs" variant="ghost" onClick={clearPoint}>
              <X aria-hidden="true" />
              清除筛选
            </Button>
          </div>
        )}
        <div className="toolbar">
          <div className="search">
            <Search size={16} aria-hidden="true" />
            <Input
              aria-label="搜索题目"
              placeholder="搜索题目或题干"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                list.firstPage();
                deletion.clear();
              }}
            />
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {draftRows.length > 0 && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  title="按 R 打开首道待审题，支持快捷键连续审核"
                  onClick={startFastReview}
                >
                  <CheckCheck aria-hidden="true" /> 快速审题（{draftRows.length}）
                </Button>
                <Button
                  type="button"
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                  disabled={batchApproving}
                  onClick={() => void openApproveAllDialog()}
                >
                  <CheckCircle2 aria-hidden="true" /> 一键通过全部待审
                </Button>
              </>
            )}
            {toolbarExtra}
            <Button type="button" variant="outline" onClick={() => setImportCodingOpen(true)}>
              <Upload aria-hidden="true" /> 导入编程题
            </Button>
            <Button type="button" onClick={() => void edit(null)}>
              <Plus aria-hidden="true" /> 新增题目
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/20 px-5 py-2.5">
          <SelectField
            aria-label="所属章节"
            value={chapterFilter}
            onValueChange={(value) => {
              setChapterFilter(value);
              list.firstPage();
              deletion.clear();
            }}
          >
            <option value="all">全部章节</option>
            {(chapters.data?.chapters ?? []).map((ch) => (
              <option key={ch.id} value={String(ch.id)}>
                第 {ch.order_index} 章 · {ch.title}
              </option>
            ))}
          </SelectField>
          <SelectField
            aria-label="题目类型"
            value={kindFilter}
            onValueChange={(value) => {
              setKindFilter(value);
              if (value !== "python") setCodingTypeFilter("all");
              list.firstPage();
              deletion.clear();
            }}
          >
            <option value="all">全部题型</option>
            {Object.entries(kinds).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </SelectField>
          {kindFilter === "python" && (
            <SelectField
              aria-label="编程形式"
              value={codingTypeFilter}
              onValueChange={(value) => {
                setCodingTypeFilter(value);
                list.firstPage();
                deletion.clear();
              }}
            >
              <option value="all">全部编程形式</option>
              {Object.entries(codingTypeLabels).map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
              <option value="unset">未细分</option>
            </SelectField>
          )}
          <SelectField
            aria-label="题目状态"
            value={status}
            onValueChange={(value) => {
              onStatusChange(value);
              list.firstPage();
              deletion.clear();
            }}
          >
            <option value="all">全部状态</option>
            <option value="reviewable">待我审核</option>
            {Object.entries(statuses).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </SelectField>
          <SelectField
            aria-label="题目难度"
            value={difficultyFilter}
            onValueChange={(value) => {
              setDifficultyFilter(value);
              list.firstPage();
              deletion.clear();
            }}
          >
            <option value="all">全部难度</option>
            <option value="易">易</option>
            <option value="中">中</option>
            <option value="难">难</option>
            <option value="unset">未标注</option>
          </SelectField>
          <SelectField
            aria-label="教学用途"
            value={usageFilter}
            onValueChange={(value) => {
              setUsageFilter(value as "all" | QuestionUsage);
              list.firstPage();
              deletion.clear();
            }}
          >
            <option value="all">全部用途</option>
            {Object.entries(questionUsageLabels).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </SelectField>
          <SelectField
            aria-label="题目来源"
            value={sourceFilter}
            onValueChange={(value) => {
              setSourceFilter(value);
              list.firstPage();
              deletion.clear();
            }}
          >
            <option value="all">全部来源</option>
            <option value="imported">导入</option>
            <option value="ai_generated">AI 生成</option>
          </SelectField>
          {hasActiveFilters && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={resetFilters}
            >
              <RotateCcw aria-hidden="true" />
              重置筛选
            </Button>
          )}
        </div>
        {draftRows.length > 0 && deletion.selected.length === 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b bg-amber-50/60 px-5 py-2 text-xs text-amber-900 dark:bg-amber-950/25 dark:text-amber-200">
            <Sparkles className="size-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <span>
              本页有 <strong>{draftRows.length}</strong> 道待审核题目：可直接点行尾「通过」、勾选后批量通过，或按{" "}
              <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[11px]">R</kbd>{" "}
              进入连续审校（弹窗内{" "}
              <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[11px]">A</kbd> /{" "}
              <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[11px]">Ctrl+Enter</kbd>{" "}
              通过并下一题）。
            </span>
          </div>
        )}
        <DeleteSelection
          actions={deletion}
          extraActions={
            selectedApprovable.length > 0 ? (
              <Button
                type="button"
                size="sm"
                disabled={batchApproving || deletion.busy}
                className="bg-emerald-600 text-white hover:bg-emerald-700"
                onClick={() => void batchApprove(selectedApprovable)}
              >
                {batchApproving ? (
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <CheckCheck aria-hidden="true" />
                )}
                {batchApproving
                  ? "正在通过…"
                  : `批量通过审核（${selectedApprovable.length}）`}
              </Button>
            ) : null
          }
        />
        {list.loading ? (
          <TableSkeleton framed={false} />
        ) : !visible.length ? (
          <Empty title="没有匹配的题目" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-11">
                  <SelectTablePage actions={deletion} rows={visible} />
                </TableHead>
                <TableHead className="w-24">状态</TableHead>
                <TableHead>题目</TableHead>
                <TableHead className="w-40">应用位置</TableHead>
                <TableHead className="w-36">类型</TableHead>
                <TableHead className="w-20">难度</TableHead>
                <TableHead className="w-20">来源</TableHead>
                <TableHead className="w-40 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((q) => {
                const fresh = isFreshQuestion(q, combinedRecentIds);
                const focused = highlightedQuestionId === q.id;
                const createdLabel = formatCreatedAtLabel(q.created_at);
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
                    <TableCell>
                      <Badge variant={statusBadgeVariant(q.status)}>
                        {statuses[q.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-0">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button
                          type="button"
                          className="min-w-0 truncate text-left font-medium hover:underline"
                          onClick={() => void edit(q)}
                        >
                          {q.title}
                        </button>
                        {focused && (
                          <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[11px] font-medium">
                            当前定位
                          </Badge>
                        )}
                        {fresh && (
                          <Badge
                            variant="outline"
                            className={
                              q.source_type === "ai_generated"
                                ? "h-5 shrink-0 border-violet-300 bg-violet-50 px-1.5 text-[11px] font-medium text-violet-700"
                                : "h-5 shrink-0 border-sky-300 bg-sky-50 px-1.5 text-[11px] font-medium text-sky-700"
                            }
                          >
                            {q.source_type === "ai_generated" && <Sparkles className="size-3" />}
                            {q.source_type === "ai_generated" ? "新生成" : "最新"}
                          </Badge>
                        )}
                      </div>
                      <p
                        className="mt-0.5 truncate text-xs text-muted-foreground"
                        title={q.created_at ? new Date(q.created_at).toLocaleString() : undefined}
                      >
                        {chapterText}
                        {createdLabel
                          ? ` · ${q.source_type === "ai_generated" ? "生成于" : "创建于"} ${createdLabel}`
                          : ""}
                      </p>
                    </TableCell>
                    <TableCell>
                      <QuestionUsageBadges source={q} showEmpty />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <span>{kinds[q.kind]}</span>
                        {q.kind === "python" && q.coding_type && q.coding_type in codingTypeLabels && (
                          <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                            {codingTypeLabels[q.coding_type as CodingType]}
                          </Badge>
                        )}
                        {q.usage === "assessment" && (
                          <Badge
                            variant="outline"
                            className="h-5 border-violet-300 bg-violet-50 px-1.5 text-[11px] text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200"
                          >
                            测验专用
                          </Badge>
                        )}
                        {q.usage === "practice" && (
                          <Badge variant="info" className="h-5 px-1.5 text-[11px]">
                            练习专用
                          </Badge>
                        )}
                        {q.usage === "inserted_page" && (
                          <Badge variant="warning" className="h-5 px-1.5 text-[11px]">
                            随堂专用
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {q.difficulty ? (
                        <Badge variant={difficultyBadgeVariant(q.difficulty)}>
                          {q.difficulty}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {q.source_type === "ai_generated" ? "AI 生成" : "导入"}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {q.status !== "ready" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title="通过审核"
                            disabled={approvingId === q.id || batchApproving}
                            aria-label={`通过${q.title}`}
                            className="text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
                            onClick={() => void quickApprove(q)}
                          >
                            {approvingId === q.id ? (
                              <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                            ) : (
                              <Check />
                            )}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`编辑${q.title}`}
                          onClick={() => void edit(q)}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`删除${q.title}`}
                          onClick={() => deletion.ask([q])}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <Pager {...list.pager} />
      </Card>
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
          list.reload();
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
            <ErrorNotice message={approveAllLoadError || approveAllResultError} />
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
                  正在通过 {approveAllProgress.done} / {approveAllProgress.total}…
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
                    道待审核题目尚未通过，可重试或关闭弹窗后逐题处理。
                  </p>
                ) : approveAllTargets.approvable.length > 0 ? (
                  <p className="text-foreground">
                    将把{hasScopeFilters ? "当前筛选范围" : "当前范围"}下的{" "}
                    <strong className="tabular-nums">{approveAllTargets.approvable.length}</strong>{" "}
                    道待审核题目全部设为可用，进入题库与组卷池。
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    {approveAllTargets.interactiveSkipped.length > 0
                      ? `${hasScopeFilters ? "当前筛选范围" : "当前范围"}下没有可直接一键通过的待审核题目。`
                      : `${hasScopeFilters ? "当前筛选范围" : "当前范围"}下暂无可由您审核的待审核题目。`}
                  </p>
                )}
                {approveAllTargets.interactiveSkipped.length > 0 && (
                  <p
                    role="note"
                    className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900"
                  >
                    其中{" "}
                    <strong className="tabular-nums">
                      {approveAllTargets.interactiveSkipped.length}
                    </strong>{" "}
                    道交互练习题需在题目编辑器中试答校验后单独通过，本次将自动跳过。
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
              className="bg-emerald-600 text-white hover:bg-emerald-700"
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
    </>
  );
}
