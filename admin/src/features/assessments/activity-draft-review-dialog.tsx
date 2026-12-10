import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { ContentDeleteDialog } from "@/components/content-delete-dialog";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { SelectField } from "@/components/select-field";
import { DialogSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { codingTypeLabels, kinds, type CodingType } from "@/features/questions/types";
import { api, errorMessage, scoped } from "@/lib/api";
import {
  courseStudioApi,
  type ActivityAssemblyCategory,
  type ActivityDifficultyFilter,
  type ActivityPreviewQuestion,
} from "@/lib/course-studio-api";
import type { Question } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { readReferenceSolution } from "../../../../shared/codingQuestions";
import type { QuestionKind } from "../../../../shared/questions";

export interface ActivityDraftReviewDialogProps {
  open: boolean;
  courseId: number;
  chapterId: number;
  category: ActivityAssemblyCategory;
  difficulty: ActivityDifficultyFilter;
  knowledgePointIds: number[];
  includeUntagged: boolean;
  onApproved: () => void;
  onEditQuestion?: (questionId: string) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenChange: (open: boolean) => void;
}

type DraftPreviewItem = ActivityPreviewQuestion & {
  source_type?: string | null;
};

const DRAFT_PAGE_SIZES = [5, 10, 20] as const;

function unwrapAnswerValue(raw: unknown): unknown {
  return raw && typeof raw === "object" && !Array.isArray(raw) && "value" in raw
    ? (raw as { value: unknown }).value
    : raw;
}

function formatObjectiveAnswer(raw: unknown): string {
  const val = unwrapAnswerValue(raw);
  if (typeof val === "boolean") return val ? "正确" : "错误";
  if (Array.isArray(val)) {
    return val
      .filter(
        (item): item is string | number | boolean =>
          typeof item === "string" || typeof item === "number" || typeof item === "boolean",
      )
      .map((item) => (typeof item === "boolean" ? (item ? "正确" : "错误") : String(item).trim()))
      .filter(Boolean)
      .join("、");
  }
  if (typeof val === "string") return val.trim();
  if (typeof val === "number") return String(val);
  return "";
}

function extractCorrectOptionSet(options: string[], rawAnswer: unknown): Set<number> {
  const val = unwrapAnswerValue(rawAnswer);
  const values: string[] = [];
  if (Array.isArray(val)) {
    for (const item of val) {
      if (typeof item === "string" || typeof item === "number") {
        const s = String(item).trim();
        if (s) values.push(s);
      }
    }
  } else if (typeof val === "string" && val.trim()) {
    values.push(val.trim());
  } else if (typeof val === "number") {
    values.push(String(val));
  }

  const matched = new Set<number>();
  if (values.length === 0) return matched;

  const valueSet = new Set(values);
  options.forEach((opt, idx) => {
    if (valueSet.has(opt.trim())) matched.add(idx);
  });
  if (matched.size > 0) return matched;

  options.forEach((_, idx) => {
    const letter = String.fromCharCode(65 + idx);
    if (valueSet.has(letter)) matched.add(idx);
  });
  return matched;
}

function readSourcePageRef(source?: Record<string, unknown> | null): {
  materialId: number | null;
  pageNo: number | null;
} {
  if (!source || typeof source !== "object") return { materialId: null, pageNo: null };
  const rawMat = source.material_id;
  const rawPage = source.page_no;
  const materialId =
    typeof rawMat === "number" && Number.isSafeInteger(rawMat) && rawMat > 0 ? rawMat : null;
  const pageNo =
    typeof rawPage === "number" && Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : null;
  return { materialId, pageNo };
}

export function DraftQuestionDetail({
  courseId,
  questionId,
  hasAiBadgeInHeader = false,
  onOpenCoursewarePage,
}: {
  courseId: number;
  questionId: string;
  hasAiBadgeInHeader?: boolean;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}) {
  const detail = useResource<Question>(
    scoped(`/teacher/questions/${encodeURIComponent(questionId)}`, courseId),
  );
  const q = detail.data;
  const objectiveAnswer =
    q && q.kind !== "python" && q.kind !== "interactive" ? formatObjectiveAnswer(q.answer) : "";
  const referenceSolution = q && q.kind === "python" ? readReferenceSolution(q.answer) : "";
  const explanation =
    q && typeof q.source?.explanation === "string" ? q.source.explanation.trim() : "";
  const { materialId, pageNo } = readSourcePageRef(q?.source);
  const correctIndices = useMemo(
    () => (q?.options?.length ? extractCorrectOptionSet(q.options, q.answer) : new Set<number>()),
    [q],
  );

  function openCoursewareRef(matId: number, pNo: number) {
    if (onOpenCoursewarePage) {
      onOpenCoursewarePage(matId, pNo);
    } else {
      window.location.assign(`/teacher/courseware?course=${courseId}&material=${matId}&page=${pNo}`);
    }
  }

  return (
    <div className="space-y-2.5 text-sm">
      {detail.loading && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          正在读取题目详情…
        </p>
      )}
      <ErrorNotice message={detail.error} />
      {q && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {!hasAiBadgeInHeader && q.source_type === "ai_generated" && (
              <Badge variant="info">
                <Sparkles aria-hidden="true" />
                AI 生成
              </Badge>
            )}
            {materialId && pageNo ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="h-5 px-2 text-[11px]"
                onClick={() => openCoursewareRef(materialId, pageNo)}
              >
                <BookOpen className="size-3" aria-hidden="true" />
                参考页 P{pageNo}
              </Button>
            ) : pageNo ? (
              <Badge variant="outline" className="h-5 px-1.5 text-[11px]">
                <BookOpen className="size-3" aria-hidden="true" />
                参考页 P{pageNo}
              </Badge>
            ) : null}
          </div>
          <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
            {q.prompt}
          </p>
          {q.options?.length > 0 && (
            <ul className="space-y-1.5">
              {q.options.map((option, i) => {
                const isCorrect = correctIndices.has(i);
                const letter = String.fromCharCode(65 + i);
                return (
                  <li
                    key={i}
                    className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                      isCorrect
                        ? "border-emerald-200/90 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100"
                        : "border-border/70 bg-background text-foreground"
                    }`}
                  >
                    <span className="shrink-0 font-semibold">{letter}.</span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{option}</span>
                    {isCorrect && (
                      <Badge variant="success" className="h-4 shrink-0 px-1.5 text-[10px]">
                        <Check aria-hidden="true" />
                        正确
                      </Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {q.samples?.map((sample, i) => (
            <div key={i} className="space-y-1 rounded-md border bg-background p-2.5 text-xs">
              <strong className="text-foreground">公开样例 {i + 1}</strong>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <div className="text-[11px] text-muted-foreground">输入</div>
                  <pre className="mt-0.5 whitespace-pre-wrap break-all rounded bg-muted/60 p-1.5 font-mono">
                    {sample.input || "（空）"}
                  </pre>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">输出</div>
                  <pre className="mt-0.5 whitespace-pre-wrap break-all rounded bg-muted/60 p-1.5 font-mono">
                    {sample.expected_output ?? sample.output}
                  </pre>
                </div>
              </div>
            </div>
          ))}
          {q.kind === "python" && Boolean(q.starter_code?.trim()) && (
            <div className="rounded-md border bg-background p-2.5 text-xs">
              <strong className="text-foreground">初始代码</strong>
              <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-muted/60 p-2 font-mono">
                {q.starter_code}
              </pre>
            </div>
          )}
          {referenceSolution.trim() && (
            <div className="rounded-md border border-emerald-200/80 bg-emerald-50/70 p-2.5 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100">
              <strong>参考答案代码</strong>
              <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-background/70 p-2 font-mono text-foreground">
                {referenceSolution}
              </pre>
            </div>
          )}
          {objectiveAnswer && (
            <div className="rounded-md border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-1.5 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100">
              <strong>参考答案：</strong>
              <span className="whitespace-pre-wrap break-words">{objectiveAnswer}</span>
            </div>
          )}
          {explanation && (
            <div className="rounded-md border bg-background px-2.5 py-1.5 text-xs text-muted-foreground">
              <strong className="text-foreground">答案解析：</strong>
              <span className="whitespace-pre-wrap break-words">{explanation}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DraftReviewRow({
  courseId,
  chapterId,
  item,
  expanded,
  selected,
  busy,
  approving,
  onToggleExpand,
  onToggleSelect,
  onApprove,
  onDelete,
  onEdit,
  onOpenCoursewarePage,
}: {
  courseId: number;
  chapterId: number;
  item: DraftPreviewItem;
  expanded: boolean;
  selected: boolean;
  busy: boolean;
  approving: boolean;
  onToggleExpand: () => void;
  onToggleSelect: (checked: boolean) => void;
  onApprove: () => void;
  onDelete: () => void;
  onEdit?: () => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}) {
  const canApprove = item.can_approve !== false;
  const isInteractive = item.kind === "interactive";
  const canQuickApprove = canApprove && !isInteractive;
  const isAiGenerated = item.source_type === "ai_generated";
  const kindLabel = kinds[item.kind as QuestionKind] ?? item.kind;
  const codingLabel =
    item.kind === "python"
      ? codingTypeLabels[item.coding_type as CodingType] ?? "未分类编程题"
      : "";
  const editHref = `/teacher/assessments?course=${courseId}&tab=bank&chapter=${chapterId}&question=${encodeURIComponent(item.id)}`;

  return (
    <li className="rounded-lg border bg-card transition-colors hover:border-foreground/20">
      <div className="flex flex-wrap items-start justify-between gap-2.5 p-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <Checkbox
            className="mt-0.5"
            aria-label={`选择 ${item.title}`}
            checked={canQuickApprove && selected}
            disabled={busy || !canQuickApprove}
            onCheckedChange={(checked: boolean) => onToggleSelect(checked)}
          />
          <div className="min-w-0 flex-1">
            <button
              type="button"
              className="block w-full rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={onToggleExpand}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary">{kindLabel}</Badge>
                {codingLabel && <Badge variant="outline">{codingLabel}</Badge>}
                {isAiGenerated && (
                  <Badge variant="info">
                    <Sparkles aria-hidden="true" />
                    AI 生成
                  </Badge>
                )}
                <span className="font-semibold leading-snug text-foreground break-words">
                  {item.title}
                </span>
              </div>
              {!expanded && (
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {item.prompt_preview && item.prompt_preview !== item.title
                    ? item.prompt_preview
                    : "点击展开查看完整题干、答案与解析"}
                </p>
              )}
            </button>
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              <Badge variant="outline" className="h-4.5 px-1.5 text-[11px] text-muted-foreground">
                {item.difficulty ? `难度：${item.difficulty}` : "难度未标注"}
              </Badge>
              {item.usage === "assessment" && (
                <Badge
                  variant="outline"
                  className="h-4.5 border-violet-300 bg-violet-50 px-1.5 text-[11px] text-violet-800 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200"
                >
                  测验专用
                </Badge>
              )}
              {item.usage === "practice" && (
                <Badge variant="info" className="h-4.5 px-1.5 text-[11px]">
                  练习专用
                </Badge>
              )}
              {item.usage === "inserted_page" && (
                <Badge variant="warning" className="h-4.5 px-1.5 text-[11px]">
                  随堂专用
                </Badge>
              )}
              {item.knowledge_point_titles.slice(0, 3).map((kp, kpIdx) => (
                <Badge
                  key={`${item.knowledge_point_ids[kpIdx] ?? kpIdx}-${kp}`}
                  variant="secondary"
                  className="h-4.5 px-1.5 text-[11px]"
                >
                  {kp}
                </Badge>
              ))}
              <QuestionUsageBadges source={item} prefix="已用于" compact />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={expanded}
            onClick={onToggleExpand}
          >
            {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            {expanded ? "收起详情" : "展开详情"}
          </Button>
          {canApprove && (
            onEdit ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                aria-label={`编辑 ${item.title}`}
                onClick={onEdit}
              >
                <Pencil aria-hidden="true" />
                编辑
              </Button>
            ) : (
              <ButtonLink
                size="xs"
                variant="outline"
                href={editHref}
                aria-label={`编辑 ${item.title}`}
              >
                <Pencil aria-hidden="true" />
                编辑
              </ButtonLink>
            )
          )}
          {canQuickApprove ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              aria-label={`通过 ${item.title}`}
              className="border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
              onClick={onApprove}
            >
              {approving ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Check aria-hidden="true" />
              )}
              {approving ? "处理中" : "通过入池"}
            </Button>
          ) : canApprove && isInteractive ? (
            <Badge variant="warning">需编辑器校验</Badge>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              需管理员审核
            </Badge>
          )}
          {canApprove && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              aria-label={`删除草稿 ${item.title}`}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={onDelete}
            >
              <Trash2 aria-hidden="true" />
              删除草稿
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t bg-muted/15 px-3 py-3 pl-9">
          <DraftQuestionDetail
            courseId={courseId}
            questionId={item.id}
            hasAiBadgeInHeader={isAiGenerated}
            onOpenCoursewarePage={onOpenCoursewarePage}
          />
        </div>
      )}
    </li>
  );
}

export function ActivityDraftReviewPanel({
  courseId,
  chapterId,
  category,
  difficulty,
  knowledgePointIds,
  includeUntagged,
  reloadSignal = 0,
  onApproved,
  onEditQuestion,
  onOpenCoursewarePage,
  onBusyChange,
  onClose,
  toolbarExtra,
  belowToolbar,
  embedded = false,
}: Omit<ActivityDraftReviewDialogProps, "open" | "onOpenChange"> & {
  reloadSignal?: number;
  onBusyChange?: (busy: boolean) => void;
  onClose?: () => void;
  toolbarExtra?: ReactNode;
  belowToolbar?: ReactNode;
  embedded?: boolean;
}) {
  const [items, setItems] = useState<DraftPreviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(5);
  const [deletingItem, setDeletingItem] = useState<DraftPreviewItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [batchApproving, setBatchApproving] = useState(false);
  const [approvedCount, setApprovedCount] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const approveAbortRef = useRef<AbortController | null>(null);

  const kpKey = knowledgePointIds.join(",");
  const stableKpIds = useMemo(
    () => (kpKey ? kpKey.split(",").map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : []),
    [kpKey],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      busyRef.current = false;
      approveAbortRef.current?.abort();
      approveAbortRef.current = null;
      onBusyChange?.(false);
    };
  }, [onBusyChange]);

  useEffect(() => {
    onBusyChange?.(Boolean(approvingId || batchApproving || deletingItem));
  }, [approvingId, batchApproving, deletingItem, onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    courseStudioApi
      .listActivityAssemblyDrafts(
        courseId,
        {
          chapter_id: chapterId,
          category,
          knowledge_point_ids: stableKpIds,
          include_untagged: includeUntagged,
          difficulty,
        },
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setTotal(res.total);
        setSelectedIds([]);
        setExpandedIds(new Set());
        setPage(1);
        setLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(cause));
        setLoading(false);
      });
    return () => controller.abort();
  }, [courseId, chapterId, category, difficulty, includeUntagged, stableKpIds, reloadTick, reloadSignal]);

  const busy = Boolean(approvingId || batchApproving);
  const trimmedSearch = search.trim().toLowerCase();
  const filteredItems = useMemo(
    () =>
      items.filter((item) => {
        if (kindFilter !== "all" && item.kind !== kindFilter) return false;
        if (!trimmedSearch) return true;
        return [item.title, item.prompt_preview, ...item.knowledge_point_titles]
          .join(" ")
          .toLowerCase()
          .includes(trimmedSearch);
      }),
    [items, kindFilter, trimmedSearch],
  );

  const availableKinds = useMemo(() => {
    const present = new Set(items.map((item) => item.kind));
    return (Object.keys(kinds) as QuestionKind[]).filter((k) => present.has(k));
  }, [items]);

  const totalFiltered = filteredItems.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * pageSize;
  const pageItems = useMemo(
    () => filteredItems.slice(pageStart, pageStart + pageSize),
    [filteredItems, pageStart, pageSize],
  );

  const approvableItems = useMemo(
    () => filteredItems.filter((item) => item.can_approve !== false && item.kind !== "interactive"),
    [filteredItems],
  );
  const interactiveDraftCount = useMemo(
    () => filteredItems.filter((item) => item.can_approve !== false && item.kind === "interactive").length,
    [filteredItems],
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedApprovable = useMemo(
    () => approvableItems.filter((item) => selectedSet.has(item.id)),
    [approvableItems, selectedSet],
  );
  const allSelected =
    approvableItems.length > 0 && approvableItems.every((item) => selectedSet.has(item.id));
  const someSelected = selectedApprovable.length > 0 && !allSelected;
  const allExpanded = pageItems.length > 0 && pageItems.every((item) => expandedIds.has(item.id));

  function toggleOne(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      if (checked) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((itemId) => itemId !== id);
    });
  }

  function toggleAll(checked: boolean) {
    setSelectedIds(checked ? approvableItems.map((item) => item.id) : []);
  }

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleExpandAll() {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (allExpanded) {
        for (const item of pageItems) next.delete(item.id);
      } else {
        for (const item of pageItems) next.add(item.id);
      }
      return next;
    });
  }

  async function approveOne(item: DraftPreviewItem) {
    if (busyRef.current || item.can_approve === false || item.kind === "interactive") return;
    busyRef.current = true;
    const controller = new AbortController();
    approveAbortRef.current = controller;
    setApprovingId(item.id);
    setError("");
    try {
      await api.put(
        scoped(`/teacher/questions/${encodeURIComponent(item.id)}`, courseId),
        { status: "ready" },
        controller.signal,
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      setItems((prev) => prev.filter((row) => row.id !== item.id));
      setSelectedIds((prev) => prev.filter((id) => id !== item.id));
      setExpandedIds((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      setTotal((prev) => Math.max(0, prev - 1));
      setApprovedCount((prev) => prev + 1);
      toast.add({ title: `已通过入池：${item.title.slice(0, 24)}`, type: "success" });
      onApproved();
    } catch (cause) {
      if (!mountedRef.current || controller.signal.aborted) return;
      const msg = errorMessage(cause);
      setError(msg);
      toast.add({ title: msg, type: "error" });
    } finally {
      if (approveAbortRef.current === controller) approveAbortRef.current = null;
      busyRef.current = false;
      if (mountedRef.current) setApprovingId(null);
    }
  }

  async function batchApprove(targets: DraftPreviewItem[]) {
    if (busyRef.current || targets.length === 0) return;

    busyRef.current = true;
    const controller = new AbortController();
    approveAbortRef.current = controller;
    setBatchApproving(true);
    setError("");
    const succeededIds: string[] = [];
    const failures: string[] = [];
    try {
      for (const row of targets) {
        if (!mountedRef.current || controller.signal.aborted) break;
        try {
          await api.put(
            scoped(`/teacher/questions/${encodeURIComponent(row.id)}`, courseId),
            { status: "ready" },
            controller.signal,
          );
          succeededIds.push(row.id);
        } catch (cause) {
          if (controller.signal.aborted) break;
          failures.push(`${row.title.slice(0, 18)}：${errorMessage(cause)}`);
        }
      }
      if (!mountedRef.current || controller.signal.aborted) return;
      if (succeededIds.length > 0) {
        const doneSet = new Set(succeededIds);
        setItems((prev) => prev.filter((row) => !doneSet.has(row.id)));
        setSelectedIds((prev) => prev.filter((id) => !doneSet.has(id)));
        setExpandedIds((prev) => {
          const next = new Set(prev);
          doneSet.forEach((id) => next.delete(id));
          return next;
        });
        setTotal((prev) => Math.max(0, prev - succeededIds.length));
        setApprovedCount((prev) => prev + succeededIds.length);
        onApproved();
      }
      if (failures.length === 0) {
        toast.add({
          title: `已批量通过审核 ${succeededIds.length} 道题目`,
          description:
            interactiveDraftCount > 0 && selectedApprovable.length === 0
              ? `另有 ${interactiveDraftCount} 道需在编辑器中试答校验后通过`
              : undefined,
          type: "success",
        });
      } else {
        setError(`已通过 ${succeededIds.length} 道，以下 ${failures.length} 道未通过：${failures[0]}`);
        toast.add({
          title: `已通过 ${succeededIds.length} 道，${failures.length} 道失败`,
          type: "error",
        });
      }
    } finally {
      if (approveAbortRef.current === controller) approveAbortRef.current = null;
      busyRef.current = false;
      if (mountedRef.current) setBatchApproving(false);
    }
  }

  function handleDraftDeleted(deleted: DraftPreviewItem) {
    setItems((prev) => prev.filter((row) => row.id !== deleted.id));
    setSelectedIds((prev) => prev.filter((id) => id !== deleted.id));
    setExpandedIds((prev) => {
      if (!prev.has(deleted.id)) return prev;
      const next = new Set(prev);
      next.delete(deleted.id);
      return next;
    });
    setTotal((prev) => Math.max(0, prev - 1));
    setDeletingItem(null);
    toast.add({ title: `已删除草稿：${deleted.title.slice(0, 24)}`, type: "success" });
    onApproved();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <ErrorNotice message={error} />
      {loading ? (
        <DialogSkeleton rows={3} />
      ) : items.length === 0 ? (
        <>
          {belowToolbar}
          {approvedCount > 0 && total === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-8 text-center dark:border-emerald-900/60 dark:bg-emerald-950/20">
              <CheckCircle2 className="size-8 text-emerald-600" aria-hidden="true" />
              <p className="text-sm font-medium text-emerald-950 dark:text-emerald-100">
                本范围待审草稿已全部审核通过
              </p>
              <p className="text-xs text-muted-foreground">
                本次共通过 {approvedCount} 道题目，活动组卷检测结果已自动刷新。
              </p>
              {!embedded && onClose && (
                <Button type="button" size="sm" onClick={onClose}>
                  <ArrowLeft aria-hidden="true" />
                  返回活动组卷
                </Button>
              )}
            </div>
          ) : approvedCount > 0 && total > 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border bg-muted/20 p-8 text-center">
              <p className="text-sm font-medium">
                本批待审草稿已处理完毕，范围内还有 {total} 道待审草稿
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setReloadTick((n) => n + 1)}
                >
                  <RefreshCw aria-hidden="true" />
                  加载下一批待审草稿
                </Button>
                {!embedded && onClose && (
                  <Button type="button" size="sm" onClick={onClose}>
                    <ArrowLeft aria-hidden="true" />
                    返回活动组卷
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <Empty
              title="当前范围暂无待审草稿"
              description={embedded ? "可返回「规则与配额」或点击上方「AI 批量补题」生成新题目。" : undefined}
            >
              {toolbarExtra}
            </Empty>
          )}
        </>
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border bg-muted/25 px-3 py-2 text-sm">
            <div className="relative min-w-44 flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                aria-label="搜索待审题目"
                placeholder="搜索待审题名或题干…"
                className="h-8 bg-background pl-8 text-xs"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <SelectField
              aria-label="按题型筛选待审草稿"
              className="h-8 w-32 bg-background text-xs"
              value={kindFilter}
              onValueChange={(value) => {
                setKindFilter(value);
                setPage(1);
              }}
            >
              <option value="all">全部题型</option>
              {(availableKinds.length > 0 ? availableKinds : (Object.keys(kinds) as QuestionKind[])).map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
            </SelectField>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Checkbox
                aria-label="全选本批"
                checked={allSelected}
                indeterminate={someSelected}
                disabled={busy || approvableItems.length === 0}
                onCheckedChange={(checked: boolean) => toggleAll(checked)}
              />
              <span>全选本批（{approvableItems.length}）</span>
            </label>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy || pageItems.length === 0}
                onClick={toggleExpandAll}
              >
                {allExpanded ? (
                  <ChevronsDownUp aria-hidden="true" />
                ) : (
                  <ChevronsUpDown aria-hidden="true" />
                )}
                {allExpanded ? "全部收起" : "全部展开"}
              </Button>
              {selectedApprovable.length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  disabled={busy}
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                  onClick={() => void batchApprove(selectedApprovable)}
                >
                  {batchApproving ? (
                    <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  ) : (
                    <CheckCheck aria-hidden="true" />
                  )}
                  {batchApproving ? "正在通过…" : `批量通过所选（${selectedApprovable.length}）`}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  disabled={approvableItems.length === 0 || busy}
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                  onClick={() => void batchApprove(approvableItems)}
                >
                  {batchApproving ? (
                    <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 aria-hidden="true" />
                  )}
                  {batchApproving ? "正在通过…" : "批量全部通过"}
                </Button>
              )}
              {toolbarExtra}
            </div>
          </div>

          {belowToolbar}

          {pageItems.length === 0 ? (
            <Empty title="没有匹配的待审草稿" description="请调整搜索关键词或题型筛选条件。" />
          ) : (
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {pageItems.map((item) => (
                <DraftReviewRow
                  key={item.id}
                  courseId={courseId}
                  chapterId={chapterId}
                  item={item}
                  expanded={expandedIds.has(item.id)}
                  selected={selectedSet.has(item.id)}
                  busy={busy}
                  approving={approvingId === item.id}
                  onToggleExpand={() => toggleExpand(item.id)}
                  onToggleSelect={(checked) => toggleOne(item.id, checked)}
                  onApprove={() => void approveOne(item)}
                  onDelete={() => setDeletingItem(item)}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                  onEdit={
                    onEditQuestion
                      ? () => {
                          onClose?.();
                          onEditQuestion(item.id);
                        }
                      : undefined
                  }
                />
              ))}
            </ul>
          )}

          {totalFiltered > 0 && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/15 px-3 py-1.5 text-xs text-muted-foreground">
              <span className="tabular-nums">
                显示第 {pageStart + 1}–{Math.min(pageStart + pageSize, totalFiltered)} 条，共 {totalFiltered} 条
                {total > items.length ? `（已载入最新 ${items.length} / ${total} 条，审完后自动载入下一批）` : ""}
              </span>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <span>每页</span>
                  <SelectField
                    aria-label="每页条数"
                    className="h-7 w-16 bg-background text-xs"
                    value={String(pageSize)}
                    onValueChange={(val) => {
                      setPageSize(Number(val));
                      setPage(1);
                    }}
                  >
                    {DRAFT_PAGE_SIZES.map((s) => (
                      <option key={s} value={String(s)}>
                        {s}
                      </option>
                    ))}
                  </SelectField>
                  <span>条</span>
                </div>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="上一页"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <span className="tabular-nums text-foreground">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="下一页"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {!embedded && onClose && !(items.length === 0 && approvedCount > 0 && total === 0) && (
        <DialogFooter className="shrink-0">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            <ArrowLeft aria-hidden="true" />
            返回活动组卷
          </Button>
        </DialogFooter>
      )}

      {deletingItem && (
        <ContentDeleteDialog
          courseId={courseId}
          targets={[{ kind: "question", id: deletingItem.id }]}
          onClose={() => setDeletingItem(null)}
          onDone={() => handleDraftDeleted(deletingItem)}
        />
      )}
    </div>
  );
}

export function ActivityDraftReviewDialog(props: ActivityDraftReviewDialogProps) {
  const { open, onOpenChange } = props;
  const [busy, setBusy] = useState(false);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>审核本范围待审草稿</DialogTitle>
          <DialogDescription>
            默认折叠预览以便快速浏览；点击卡片或「展开详情」可核对完整题干、正确选项、参考答案与解析。
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ActivityDraftReviewPanel
            courseId={props.courseId}
            chapterId={props.chapterId}
            category={props.category}
            difficulty={props.difficulty}
            knowledgePointIds={props.knowledgePointIds}
            includeUntagged={props.includeUntagged}
            onApproved={props.onApproved}
            onEditQuestion={props.onEditQuestion}
            onOpenCoursewarePage={props.onOpenCoursewarePage}
            onBusyChange={setBusy}
            onClose={() => {
              if (!busy) onOpenChange(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
