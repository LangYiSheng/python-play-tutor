import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  Code2,
  FileCheck2,
  Lock,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import type { NarrationPage } from "@/features/materials/narration/api";
import { buildSlidePageGroups, type SlidePageGroup } from "@/features/materials/narration/slide-page-rail";
import { errorMessage } from "@/lib/api";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import {
  materialBlocksApi,
  objectiveKindLabel,
  type InsertedPageItem,
  type InsertedPageQuestion,
  type InsertedPageRecommendation,
} from "@/lib/material-blocks-api";
import {
  AiInsertedPageDialog,
  CandidateQuestionDialog,
  NO_CHAPTER_AI_HINT,
  RecommendInsertedPagesDialog,
  type AiInsertedPageContext,
} from "./inserted-page-dialogs";

function buildFallbackSlidePages(totalPages: number): NarrationPage[] {
  return Array.from({ length: Math.max(0, totalPages) }, (_, idx) => ({
    page_no: idx + 1,
    title: `第 ${idx + 1} 页`,
    has_text: false,
    source_chars: 0,
    source_text: "",
    raw_text: "",
    digest: null,
    narration: null,
  }));
}

interface EditorDraft {
  mode: "create" | "edit";
  id: number | null;
  title: string;
  afterPageNo: number;
  knowledgePointId: number | null;
  reviewPageNo: number | null;
  required: boolean;
  questions: InsertedPageQuestion[];
  missingQuestionIds: string[];
}

function draftFromItem(item: InsertedPageItem): EditorDraft {
  return {
    mode: "edit",
    id: item.id,
    title: item.title,
    afterPageNo: item.after_page_no,
    knowledgePointId: item.knowledge_point_id,
    reviewPageNo: item.review_page_no,
    required: item.required,
    questions: [...(item.questions ?? [])],
    missingQuestionIds: [...(item.missing_question_ids ?? [])],
  };
}

const EMPTY_INSERTED_ITEMS: InsertedPageItem[] = [];

const InsertedPagesOutline = memo(function InsertedPagesOutline({
  pageCount,
  hasAvailablePages,
  hasKnowledgeGroups,
  slideGroups,
  effectivePages,
  availablePageNos,
  itemsByAfterPage,
  extraInsertedPages,
  selectedEditingId,
  isBusy,
  onJumpSlide,
  onStartCreateAt,
  onSelectExisting,
  onMoveInsertedPage,
}: {
  pageCount: number;
  hasAvailablePages: boolean;
  hasKnowledgeGroups: boolean;
  slideGroups: SlidePageGroup[];
  effectivePages: NarrationPage[];
  availablePageNos: number[];
  itemsByAfterPage: Map<number, InsertedPageItem[]>;
  extraInsertedPages: InsertedPageItem[];
  selectedEditingId: number | null;
  isBusy: boolean;
  onJumpSlide: (pageNo: number) => void;
  onStartCreateAt: (afterPageNo: number, kp?: KnowledgePointItem | null) => void;
  onSelectExisting: (item: InsertedPageItem) => void;
  onMoveInsertedPage: (item: InsertedPageItem, direction: -1 | 1) => void;
}) {
  function renderOutlinePage(page: NarrationPage, groupKp: KnowledgePointItem | null) {
    const attached = itemsByAfterPage.get(page.page_no) ?? EMPTY_INSERTED_ITEMS;
    const pageTitle = page.digest?.title || page.title || "";
    const pageIdx = availablePageNos.indexOf(page.page_no);
    return (
      <div key={page.page_no} className="space-y-1">
        <div className="group flex items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-muted/60">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            onClick={() => onJumpSlide(page.page_no)}
            title={`查看第 ${page.page_no} 页幻灯片`}
          >
            <span className="shrink-0 font-medium text-muted-foreground tabular-nums">
              P{page.page_no}
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground/85">
              {pageTitle || `第 ${page.page_no} 页`}
            </span>
          </button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="h-5 shrink-0 px-1.5 text-[11px] text-muted-foreground hover:text-primary"
            aria-label={`在第 ${page.page_no} 页后插入练习页`}
            disabled={isBusy || !hasAvailablePages}
            onClick={() => onStartCreateAt(page.page_no, groupKp)}
          >
            <Plus /> 插页
          </Button>
        </div>

        {attached.map((item) => {
          const isSelected = selectedEditingId === item.id;
          const qCount = item.questions?.length ?? item.config?.question_ids?.length ?? 0;
          const canMoveUp = hasAvailablePages && (attached[0]?.id !== item.id || pageIdx > 0);
          const canMoveDown =
            hasAvailablePages &&
            (attached[attached.length - 1]?.id !== item.id ||
              (pageIdx >= 0 && pageIdx < availablePageNos.length - 1));
          return (
            <div
              key={item.id}
              className={`flex w-full items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs transition-colors motion-reduce:transition-none ${
                isSelected
                  ? "border-primary bg-primary/8 text-foreground shadow-2xs"
                  : "border-primary/25 bg-primary/[0.03] hover:border-primary/45 hover:bg-primary/[0.06]"
              }`}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                onClick={() => onSelectExisting(item)}
              >
                <div className="flex items-center gap-1.5">
                  <FileCheck2 size={13} className="shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span className="tabular-nums">{qCount} 题</span>
                  {item.required && (
                    <Badge variant="default" className="h-4 px-1 text-[10px]">
                      必答
                    </Badge>
                  )}
                  {item.review_page_no && (
                    <span className="tabular-nums">回溯 P{item.review_page_no}</span>
                  )}
                </div>
              </button>
              <div className="flex shrink-0 flex-col">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="size-5"
                  aria-label={`上移${item.title}`}
                  disabled={isBusy || !canMoveUp}
                  onClick={() => onMoveInsertedPage(item, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="size-5"
                  aria-label={`下移${item.title}`}
                  disabled={isBusy || !canMoveDown}
                  onClick={() => onMoveInsertedPage(item, 1)}
                >
                  <ArrowDown />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <aside
      aria-label="课件与插页页面大纲"
      className="flex min-h-0 flex-col gap-2 overflow-y-auto rounded-lg border bg-background p-2.5 [scrollbar-width:thin]"
    >
      <div className="flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
        <span>页面与随堂插页大纲</span>
        <span className="tabular-nums">{pageCount} 页课件</span>
      </div>

      {!hasAvailablePages ? (
        <div className="my-auto rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
          当前课件暂无可用页面（0 页），请确认课件原文件已完成解析后再插入或排序随堂练习页。
        </div>
      ) : hasKnowledgeGroups ? (
        <div className="space-y-2.5">
          {slideGroups.map((group) => (
            <div key={group.key} className="space-y-1">
              <div className="flex items-center justify-between gap-1 rounded bg-muted/45 px-2 py-1 text-[11px]">
                <span className="min-w-0 truncate font-medium text-foreground">
                  {group.section ? `${group.section} · ` : ""}
                  {group.title}
                </span>
                <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                  {group.pages.length}页
                </span>
              </div>
              <div className="space-y-1 pl-0.5">
                {group.pages.map((p) => renderOutlinePage(p, group.point))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-1">
          {effectivePages.map((p) => renderOutlinePage(p, null))}
        </div>
      )}

      {extraInsertedPages.length > 0 && (
        <div className="space-y-1 border-t pt-2">
          <p className="px-1 text-[11px] font-medium text-muted-foreground">其他位置插页</p>
          {extraInsertedPages.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectExisting(item)}
              className="flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-left text-xs hover:bg-muted"
            >
              <span className="truncate font-medium">{item.title}</span>
              <span className="text-[10px] text-muted-foreground">P{item.after_page_no}后</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
});

export function InsertedPagesPanel({
  courseId,
  materialId,
  hasChapters = true,
  totalPages,
  slidePages,
  materialPoints,
  items,
  loading,
  error,
  selectedPageId,
  onSelectPageId,
  onItemsChanged,
  onReload,
  onJumpSlide,
}: {
  courseId: number;
  materialId: number;
  hasChapters?: boolean;
  totalPages: number;
  slidePages: NarrationPage[];
  materialPoints: KnowledgePointItem[];
  items: InsertedPageItem[];
  loading: boolean;
  error: string;
  selectedPageId: number | null;
  onSelectPageId: (id: number | null) => void;
  onItemsChanged: (items: InsertedPageItem[]) => void;
  onReload: () => Promise<void>;
  onJumpSlide: (pageNo: number) => void;
}) {
  const effectivePages = useMemo(() => {
    if (slidePages.length > 0) {
      return [...slidePages].sort((a, b) => a.page_no - b.page_no);
    }
    return totalPages > 0 ? buildFallbackSlidePages(totalPages) : [];
  }, [slidePages, totalPages]);

  const availablePageNos = useMemo(
    () => Array.from(new Set(effectivePages.map((p) => p.page_no))).sort((a, b) => a - b),
    [effectivePages],
  );
  const hasAvailablePages = availablePageNos.length > 0;
  const pageCount = availablePageNos.length;
  const canUseAi = hasChapters && hasAvailablePages;

  const { groups: slideGroups, hasKnowledgeGroups } = useMemo(
    () => buildSlidePageGroups(effectivePages, materialPoints, materialId),
    [effectivePages, materialPoints, materialId],
  );

  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [pendingFocusField, setPendingFocusField] = useState<{
    target: "after" | "review";
    seq: number;
  } | null>(null);
  const afterSelectRef = useRef<HTMLButtonElement | null>(null);
  const reviewSelectRef = useRef<HTMLButtonElement | null>(null);
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [recommendOpen, setRecommendOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [aiContext, setAiContext] = useState<AiInsertedPageContext | null>(null);
  const keepRecommendOpenOnSingleAiRef = useRef(false);
  const [syncedSinglePage, setSyncedSinglePage] = useState<{
    seq: number;
    sourceKpId: number | null;
    page: InsertedPageItem;
  } | null>(null);

  const sortedItems = useMemo(
    () =>
      [...items].sort(
        (a, b) => a.after_page_no - b.after_page_no || a.sort_order - b.sort_order || a.id - b.id,
      ),
    [items],
  );

  const itemsByAfterPage = useMemo(() => {
    const map = new Map<number, InsertedPageItem[]>();
    for (const item of sortedItems) {
      const list = map.get(item.after_page_no) ?? [];
      list.push(item);
      map.set(item.after_page_no, list);
    }
    return map;
  }, [sortedItems]);

  const selectedItem = useMemo(
    () => sortedItems.find((item) => item.id === selectedPageId) ?? null,
    [sortedItems, selectedPageId],
  );

  useEffect(() => {
    if (selectedItem) {
      setDraft((prev) => {
        if (prev?.mode === "edit" && prev.id === selectedItem.id) {
          return prev;
        }
        return draftFromItem(selectedItem);
      });
      return;
    }
    if (draft?.mode === "create") return;
    if (sortedItems.length > 0 && selectedPageId === null) {
      onSelectPageId(sortedItems[0].id);
    } else if (sortedItems.length === 0) {
      setDraft(null);
    } else if (selectedPageId !== null) {
      onSelectPageId(sortedItems[0]?.id ?? null);
    }
  }, [selectedItem, sortedItems, selectedPageId, onSelectPageId, draft?.mode]);

  useEffect(() => {
    setAdvancedOpen(false);
    setPendingFocusField(null);
  }, [draft?.mode, draft?.id]);

  useEffect(() => {
    if (!pendingFocusField || !advancedOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const targetEl =
        pendingFocusField.target === "after"
          ? afterSelectRef.current
          : reviewSelectRef.current;
      targetEl?.focus();
      setPendingFocusField(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingFocusField, advancedOpen]);

  function focusAdvancedField(target: "after" | "review") {
    setAdvancedOpen(true);
    setPendingFocusField((prev) => ({ target, seq: (prev?.seq ?? 0) + 1 }));
  }

  const requiredCount = sortedItems.filter((item) => item.required).length;

  const onJumpSlideRef = useRef(onJumpSlide);
  onJumpSlideRef.current = onJumpSlide;
  const onSelectPageIdRef = useRef(onSelectPageId);
  onSelectPageIdRef.current = onSelectPageId;
  const onItemsChangedRef = useRef(onItemsChanged);
  onItemsChangedRef.current = onItemsChanged;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const handleJumpSlide = useCallback((targetPageNo: number) => {
    onJumpSlideRef.current(targetPageNo);
  }, []);

  const startCreateAt = useCallback(
    (afterPageNo: number, kp?: KnowledgePointItem | null) => {
      if (!hasAvailablePages) return;
      const validAfter = availablePageNos.includes(afterPageNo) ? afterPageNo : availablePageNos[0];
      let matchedKp = kp ?? null;
      if (!matchedKp) {
        for (const pt of materialPoints) {
          const src = pt.sources.find((s) => s.material_id === materialId);
          if (src?.pages.includes(validAfter)) {
            matchedKp = pt;
            break;
          }
        }
      }
      const kpSrc = matchedKp?.sources.find((s) => s.material_id === materialId);
      const kpValidPages = (kpSrc?.pages ?? []).filter((p) => availablePageNos.includes(p));
      const defaultReview = kpValidPages.length > 0 ? Math.min(...kpValidPages) : validAfter;
      setActionError("");
      onSelectPageIdRef.current(null);
      setDraft({
        mode: "create",
        id: null,
        title: matchedKp ? `${cleanGraphLabel(matchedKp.title)} · 随堂练习` : `第 ${validAfter} 页随堂练习`,
        afterPageNo: validAfter,
        knowledgePointId: matchedKp?.id ?? null,
        reviewPageNo: defaultReview,
        required: false,
        questions: [],
        missingQuestionIds: [],
      });
    },
    [hasAvailablePages, availablePageNos, materialPoints, materialId],
  );

  const handleSelectExisting = useCallback((item: InsertedPageItem) => {
    setActionError("");
    onSelectPageIdRef.current(item.id);
    setDraft((prev) =>
      prev?.mode === "edit" && prev.id === item.id ? prev : draftFromItem(item),
    );
  }, []);

  async function handleBatchRequired(required: boolean) {
    if (busy || sortedItems.length === 0) return;
    setBusy("batch-required");
    setActionError("");
    try {
      const res = await materialBlocksApi.setRequired(courseId, materialId, required);
      const nextItems = res.items ?? [];
      onItemsChanged(nextItems);
      setDraft((prev) => {
        if (!prev || prev.mode !== "edit" || prev.id === null) return prev;
        const serverItem = nextItems.find((it) => it.id === prev.id);
        return serverItem ? { ...prev, required: serverItem.required } : prev;
      });
      toast.add({
        title: required
          ? `已将全部 ${res.updated ?? sortedItems.length} 页随堂练习设为必答`
          : `已取消全部 ${res.updated ?? sortedItems.length} 页随堂练习的必答限制`,
        type: "success",
      });
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function handleToggleSingleRequired(checked: boolean) {
    if (!draft) return;
    if (draft.mode === "create" || draft.id === null) {
      setDraft((prev) => (prev ? { ...prev, required: checked } : prev));
      return;
    }
    const targetId = draft.id;
    setBusy("single-required");
    setActionError("");
    try {
      const res = await materialBlocksApi.setRequired(courseId, materialId, checked, [targetId]);
      const nextItems = res.items ?? [];
      const serverItem = nextItems.find((it) => it.id === targetId);
      onItemsChanged(nextItems);
      setDraft((prev) =>
        prev && prev.mode === "edit" && prev.id === targetId
          ? { ...prev, required: serverItem ? serverItem.required : checked }
          : prev,
      );
      toast.add({
        title: checked ? "本插页已设为必答" : "本插页已设为选答",
        type: "success",
      });
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  const handleMoveInsertedPage = useCallback(
    async (item: InsertedPageItem, direction: -1 | 1) => {
      if (busyRef.current || !hasAvailablePages) return;
      const sameAnchor = itemsByAfterPage.get(item.after_page_no) ?? [];
      const idx = sameAnchor.findIndex((entry) => entry.id === item.id);
      if (idx < 0) return;

      const updatedOrder: { id: number; after_page_no: number; sort_order: number }[] = [];
      const targetIdx = idx + direction;

      if (targetIdx >= 0 && targetIdx < sameAnchor.length) {
        // Swap within same PPT page anchor
        const reorderedGroup = [...sameAnchor];
        const [moved] = reorderedGroup.splice(idx, 1);
        reorderedGroup.splice(targetIdx, 0, moved);
        for (const entry of sortedItems) {
          if (entry.after_page_no === item.after_page_no) {
            const pos = reorderedGroup.findIndex((g) => g.id === entry.id);
            updatedOrder.push({ id: entry.id, after_page_no: entry.after_page_no, sort_order: pos });
          } else {
            updatedOrder.push({
              id: entry.id,
              after_page_no: entry.after_page_no,
              sort_order: entry.sort_order,
            });
          }
        }
      } else {
        // Move to adjacent real PPT page anchor
        const currentPageIdx = availablePageNos.indexOf(item.after_page_no);
        const nextPageIdx = currentPageIdx + direction;
        if (currentPageIdx < 0 || nextPageIdx < 0 || nextPageIdx >= availablePageNos.length) return;
        const nextAfter = availablePageNos[nextPageIdx];
        const destGroup = itemsByAfterPage.get(nextAfter) ?? [];
        const nextDestOrder = direction < 0 ? [...destGroup, item] : [item, ...destGroup];
        const remainingSource = sameAnchor.filter((entry) => entry.id !== item.id);

        for (const entry of sortedItems) {
          if (entry.id === item.id) {
            const pos = nextDestOrder.findIndex((g) => g.id === entry.id);
            updatedOrder.push({ id: entry.id, after_page_no: nextAfter, sort_order: pos });
          } else if (entry.after_page_no === nextAfter) {
            const pos = nextDestOrder.findIndex((g) => g.id === entry.id);
            updatedOrder.push({ id: entry.id, after_page_no: nextAfter, sort_order: pos });
          } else if (entry.after_page_no === item.after_page_no) {
            const pos = remainingSource.findIndex((g) => g.id === entry.id);
            updatedOrder.push({ id: entry.id, after_page_no: entry.after_page_no, sort_order: pos });
          } else {
            updatedOrder.push({
              id: entry.id,
              after_page_no: entry.after_page_no,
              sort_order: entry.sort_order,
            });
          }
        }
      }

      setBusy("reorder");
      setActionError("");
      try {
        const res = await materialBlocksApi.reorder(courseId, materialId, updatedOrder);
        const nextItems = res.items ?? [];
        onItemsChangedRef.current(nextItems);
        setDraft((prev) => {
          if (!prev || prev.mode !== "edit" || prev.id !== item.id) return prev;
          const serverItem = nextItems.find((it) => it.id === prev.id);
          return serverItem ? { ...prev, afterPageNo: serverItem.after_page_no } : prev;
        });
      } catch (e) {
        setActionError(errorMessage(e));
      } finally {
        setBusy("");
      }
    },
    [hasAvailablePages, itemsByAfterPage, sortedItems, availablePageNos, courseId, materialId],
  );

  const handleMoveOutlineItem = useCallback(
    (item: InsertedPageItem, direction: -1 | 1) => {
      void handleMoveInsertedPage(item, direction);
    },
    [handleMoveInsertedPage],
  );

  async function handleSaveDraft() {
    if (!draft || busy) return;
    if (!hasAvailablePages || !availablePageNos.includes(draft.afterPageNo)) {
      setActionError("当前插入位置不在本课件有效页码范围内，请选择有效的课件页码。");
      focusAdvancedField("after");
      return;
    }
    if (draft.reviewPageNo !== null && !availablePageNos.includes(draft.reviewPageNo)) {
      setActionError("答错回溯页码不在本课件有效页码范围内，请重新选择。");
      focusAdvancedField("review");
      return;
    }
    const questionIds = draft.questions.map((q) => q.id);
    if (questionIds.length === 0) {
      setActionError("请至少为随堂练习页绑定 1 道就绪客观题（或通过 AI 生题并审核插入）。");
      return;
    }
    if (questionIds.length > 5) {
      setActionError("单页随堂练习最多绑定 5 道客观题。");
      return;
    }
    setBusy("save");
    setActionError("");
    try {
      const payload = {
        after_page_no: draft.afterPageNo,
        block_type: "exercise",
        title: draft.title.trim() || `第 ${draft.afterPageNo} 页随堂练习`,
        knowledge_point_id: draft.knowledgePointId,
        review_page_no: draft.reviewPageNo,
        required: draft.required,
        config: { question_ids: questionIds },
      };
      if (draft.mode === "create" || draft.id === null) {
        const created = await materialBlocksApi.create(courseId, materialId, payload);
        toast.add({ title: `已创建随堂练习页「${created.title}」`, type: "success" });
        await onReload();
        onSelectPageId(created.id);
        setDraft(draftFromItem(created));
      } else {
        const updated = await materialBlocksApi.update(courseId, materialId, draft.id, payload);
        toast.add({ title: "随堂练习页已保存", type: "success" });
        onItemsChanged(sortedItems.map((item) => (item.id === updated.id ? updated : item)));
        setDraft(draftFromItem(updated));
      }
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function handleDeleteCurrent() {
    if (!draft || draft.id === null || busy) return;
    if (!window.confirm(`确定删除随堂练习页「${draft.title}」？已产生的学生作答历史会继续保留。`)) {
      return;
    }
    setBusy("delete");
    setActionError("");
    try {
      await materialBlocksApi.remove(courseId, materialId, draft.id);
      toast.add({ title: "已删除随堂练习页", type: "success" });
      const remaining = sortedItems.filter((item) => item.id !== draft.id);
      onItemsChanged(remaining);
      onSelectPageId(remaining[0]?.id ?? null);
      setDraft(remaining[0] ? draftFromItem(remaining[0]) : null);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function handleDeduplicate() {
    if (busy || sortedItems.length === 0) return;
    if (
      !window.confirm(
        "将按知识点合并重复或历史错位的随堂练习页（每个知识点保留最优 1 页并对齐页码，已产生的学生作答历史保留）。继续？",
      )
    ) {
      return;
    }
    setBusy("deduplicate");
    setActionError("");
    try {
      const res = await materialBlocksApi.deduplicate(courseId, materialId);
      const nextItems = res.items ?? [];
      onItemsChanged(nextItems);
      const nextSelected =
        (selectedPageId !== null ? nextItems.find((it) => it.id === selectedPageId) : null) ??
        nextItems[0] ??
        null;
      onSelectPageId(nextSelected?.id ?? null);
      setDraft(nextSelected ? draftFromItem(nextSelected) : null);
      if (res.removed > 0 || res.realigned > 0) {
        const parts: string[] = [];
        if (res.removed > 0) parts.push(`清理重复 ${res.removed} 页`);
        if (res.realigned > 0) parts.push(`归位对齐 ${res.realigned} 页`);
        toast.add({ title: `已完成随堂练习整编：${parts.join("，")}`, type: "success" });
      } else {
        toast.add({ title: "当前没有需要合并或归位的重复随堂插页", type: "info" });
      }
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function handleClearAll() {
    if (busy || sortedItems.length === 0) return;
    if (
      !window.confirm(
        `确定清空本课件全部 ${sortedItems.length} 页随堂练习？已产生的学生作答历史会继续保留，清空后可重新一键推荐插页。`,
      )
    ) {
      return;
    }
    setBusy("clear-all");
    setActionError("");
    try {
      const res = await materialBlocksApi.clearAll(courseId, materialId);
      onItemsChanged(res.items ?? []);
      onSelectPageId(null);
      setDraft(null);
      toast.add({
        title: `已清空全部 ${res.removed ?? sortedItems.length} 页随堂练习`,
        type: "success",
      });
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  function moveQuestionInDraft(idx: number, dir: -1 | 1) {
    setDraft((prev) => {
      if (!prev) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.questions.length) return prev;
      const next = [...prev.questions];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return { ...prev, questions: next };
    });
  }

  function removeQuestionFromDraft(id: string) {
    setDraft((prev) =>
      prev ? { ...prev, questions: prev.questions.filter((q) => q.id !== id) } : prev,
    );
  }

  function openAiFromDraft() {
    if (!draft || !canUseAi) return;
    keepRecommendOpenOnSingleAiRef.current = false;
    const kp = materialPoints.find((p) => p.id === draft.knowledgePointId);
    const kpPages = (kp?.sources.find((s) => s.material_id === materialId)?.pages ?? []).filter((p) =>
      availablePageNos.includes(p),
    );
    setAiContext({
      insertedPageId: draft.mode === "edit" ? draft.id : null,
      afterPageNo: draft.afterPageNo,
      title: draft.title,
      knowledgePointId: draft.knowledgePointId,
      knowledgePointTitle: kp?.title,
      lockKnowledgePoint: false,
      reviewPageNo: draft.reviewPageNo,
      required: draft.required,
      existingQuestionIds: draft.questions.map((q) => q.id),
      defaultPageNos: kpPages.length > 0 ? kpPages : [draft.afterPageNo],
    });
  }

  function openAiFromRecommendation(
    rec: InsertedPageRecommendation,
    defaultRequired: boolean,
    hasOtherUnsavedDrafts = false,
  ) {
    if (!canUseAi) return;
    const validRecPages = rec.pages.filter((p) => availablePageNos.includes(p));
    const matches = sortedItems.filter(
      (page) => page.block_type === "exercise" && page.knowledge_point_id === rec.knowledge_point_id,
    );
    if (rec.ambiguous_existing_pages || (rec.existing_page_id == null && matches.length > 1)) {
      toast.add({ title: "该知识点已有多个插页，请先在插页列表中清理重复项。", type: "error" });
      return;
    }
    keepRecommendOpenOnSingleAiRef.current = Boolean(hasOtherUnsavedDrafts);
    const existingPage = rec.existing_page_id != null
      ? matches.find((page) => page.id === rec.existing_page_id)
      : matches[0];
    setAiContext({
      insertedPageId: rec.existing_page_id ?? existingPage?.id ?? null,
      afterPageNo: rec.existing_after_page_no ?? existingPage?.after_page_no ?? rec.after_page_no,
      title: rec.existing_title || existingPage?.title || rec.title || `${rec.knowledge_point_title} · 随堂练习`,
      knowledgePointId: rec.knowledge_point_id,
      knowledgePointTitle: rec.knowledge_point_title,
      lockKnowledgePoint: rec.knowledge_point_id != null,
      reviewPageNo: rec.existing_review_page_no ?? existingPage?.review_page_no ?? rec.review_page_no ?? validRecPages[0] ?? rec.after_page_no,
      required: rec.existing_required ?? existingPage?.required ?? defaultRequired,
      existingQuestionIds: rec.recommended_questions.map((question) => question.id),
      defaultPageNos: validRecPages.length > 0 ? validRecPages : [rec.after_page_no],
    });
  }

  const extraInsertedPages = useMemo(() => {
    const coveredPageNos = new Set(effectivePages.map((p) => p.page_no));
    return sortedItems.filter((item) => !coveredPageNos.has(item.after_page_no));
  }, [effectivePages, sortedItems]);
  const selectedEditingId = draft?.mode === "edit" ? draft.id : null;
  const isBusy = Boolean(busy);

  if (
    loading &&
    !recommendOpen &&
    !aiContext &&
    !pickerOpen &&
    sortedItems.length === 0 &&
    !draft
  ) {
    return <WorkspaceSkeleton />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="xs"
            disabled={Boolean(busy) || !hasAvailablePages}
            title={!hasAvailablePages ? "当前课件暂无可用页面" : undefined}
            onClick={() => setRecommendOpen(true)}
          >
            <Sparkles /> 按知识点一键推荐插页
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={Boolean(busy) || !hasAvailablePages}
            title={!hasAvailablePages ? "当前课件暂无可用页面" : undefined}
            onClick={() => {
              if (availablePageNos.length > 0) startCreateAt(availablePageNos[0]);
            }}
          >
            <Plus /> 手动插入练习页
          </Button>
          {sortedItems.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={Boolean(busy)}
                  />
                }
              >
                <Lock />
                批量必答（{requiredCount}/{sortedItems.length}）
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => void handleBatchRequired(true)}>
                  全部设为必答
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleBatchRequired(false)}>
                  全部取消必答
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {sortedItems.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={Boolean(busy)}
                  />
                }
              >
                <Trash2 />
                清理插页
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => void handleDeduplicate()}>
                  一键去重归位
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => void handleClearAll()}
                >
                  清空全部插页（{sortedItems.length}）
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <span className="text-muted-foreground tabular-nums">
          共 {sortedItems.length} 页随堂练习 · 已设必答 {requiredCount} 页
        </span>
      </div>

      <ErrorNotice message={error || actionError} />

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
        {/* Left: Knowledge + PPT slides + Inline Inserted Pages outline */}
        <InsertedPagesOutline
          pageCount={pageCount}
          hasAvailablePages={hasAvailablePages}
          hasKnowledgeGroups={hasKnowledgeGroups}
          slideGroups={slideGroups}
          effectivePages={effectivePages}
          availablePageNos={availablePageNos}
          itemsByAfterPage={itemsByAfterPage}
          extraInsertedPages={extraInsertedPages}
          selectedEditingId={selectedEditingId}
          isBusy={isBusy}
          onJumpSlide={handleJumpSlide}
          onStartCreateAt={startCreateAt}
          onSelectExisting={handleSelectExisting}
          onMoveInsertedPage={handleMoveOutlineItem}
        />

        {/* Right: Inserted page configuration & question list */}
        <section
          aria-label="随堂练习插页配置"
          className="flex min-h-0 flex-col overflow-y-auto rounded-lg border bg-background p-4 [scrollbar-width:thin]"
        >
          {!draft ? (
            <div className="my-auto py-8 text-center">
              <Empty
                title={hasAvailablePages ? "尚未配置或选中随堂练习页" : "当前课件暂无可用页面"}
                description={
                  hasAvailablePages
                    ? "点击上方「按知识点一键推荐插页」自动在各知识点末尾生成检验题，或在左侧任意 PPT 页右侧点击「+ 插页」手动编排。"
                    : "课件解析出有效页面后，方可插入或配置随堂练习页。"
                }
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">
                    {draft.mode === "create" ? "新建随堂插页" : draft.title}
                  </h3>
                  <Badge variant="outline" className="text-[11px]">
                    随堂练习页
                  </Badge>
                  {draft.required && (
                    <Badge variant="default" className="text-[11px]">
                      必答
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => onJumpSlide(draft.afterPageNo)}
                  >
                    <BookOpen /> 查看第 {draft.afterPageNo} 页课件
                  </Button>
                  {draft.mode === "edit" && draft.id !== null && (
                    <Button
                      type="button"
                      size="xs"
                      variant="destructive"
                      disabled={Boolean(busy)}
                      onClick={() => void handleDeleteCurrent()}
                    >
                      <Trash2 /> 删除插页
                    </Button>
                  )}
                </div>
              </div>

              {draft.mode === "create" && (
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">插页类型</span>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="flex items-center gap-2.5 rounded-lg border border-primary bg-primary/[0.04] px-3 py-2 text-xs">
                      <FileCheck2 size={16} className="shrink-0 text-primary" />
                      <div>
                        <p className="font-medium text-foreground">随堂练习页（客观题）</p>
                        <p className="text-[11px] text-muted-foreground">单选 / 多选 / 判断 / 填空，支持错点回溯</p>
                      </div>
                    </div>
                    <div
                      aria-disabled="true"
                      className="flex cursor-not-allowed items-center gap-2.5 rounded-lg border border-dashed bg-muted/35 px-3 py-2 text-xs opacity-60"
                    >
                      <Code2 size={16} className="shrink-0 text-muted-foreground" />
                      <div>
                        <p className="font-medium text-muted-foreground">可运行代码页 · 后续开放</p>
                        <p className="text-[11px] text-muted-foreground">浏览器内交互式 Python 代码演练</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="inserted-page-title" className="text-xs">插页标题</Label>
                  <Input
                    id="inserted-page-title"
                    className="h-8 text-xs"
                    maxLength={200}
                    value={draft.title}
                    disabled={Boolean(busy)}
                    placeholder="例如：变量概念 · 随堂检验"
                    onChange={(e) => setDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))}
                  />
                </div>

                <Collapsible
                  open={advancedOpen}
                  onOpenChange={setAdvancedOpen}
                  className="rounded-lg border bg-muted/15"
                >
                  <CollapsibleTrigger
                    type="button"
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/40 rounded-lg"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="shrink-0 font-medium text-foreground">
                        位置、回溯与知识点设置
                      </span>
                      <span className="min-w-0 truncate text-muted-foreground tabular-nums">
                        {`第 ${draft.afterPageNo} 页后 · ${
                          draft.reviewPageNo ? `回溯 P${draft.reviewPageNo}` : "默认回溯"
                        } · ${
                          draft.knowledgePointId
                            ? cleanGraphLabel(
                                materialPoints.find((pt) => pt.id === draft.knowledgePointId)?.title ?? "已选知识点",
                              )
                            : "不限定知识点"
                        }`}
                      </span>
                    </div>
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className={`shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                        advancedOpen ? "rotate-180" : ""
                      }`}
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="grid gap-3 border-t px-3 py-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="inserted-page-after" className="text-xs">插入位置</Label>
                        <SelectField
                          ref={afterSelectRef}
                          id="inserted-page-after"
                          aria-label="插入位置"
                          aria-invalid={!availablePageNos.includes(draft.afterPageNo) || undefined}
                          value={String(draft.afterPageNo)}
                          disabled={Boolean(busy) || !hasAvailablePages}
                          onValueChange={(v) =>
                            setDraft((prev) =>
                              prev ? { ...prev, afterPageNo: Number(v) || availablePageNos[0] || prev.afterPageNo } : prev,
                            )
                          }
                          className="h-8 text-xs"
                        >
                          {!availablePageNos.includes(draft.afterPageNo) && (
                            <option value={draft.afterPageNo}>
                              第 {draft.afterPageNo} 页 PPT 后（原页不存在）
                            </option>
                          )}
                          {availablePageNos.map((no) => (
                            <option key={no} value={no}>
                              第 {no} 页 PPT 后
                            </option>
                          ))}
                        </SelectField>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="inserted-page-review" className="text-xs">答错回溯页码</Label>
                        <SelectField
                          ref={reviewSelectRef}
                          id="inserted-page-review"
                          aria-label="答错回溯页码"
                          aria-invalid={
                            (draft.reviewPageNo !== null && !availablePageNos.includes(draft.reviewPageNo)) || undefined
                          }
                          value={draft.reviewPageNo ? String(draft.reviewPageNo) : "auto"}
                          disabled={Boolean(busy) || !hasAvailablePages}
                          onValueChange={(v) =>
                            setDraft((prev) =>
                              prev ? { ...prev, reviewPageNo: v === "auto" ? null : Number(v) } : prev,
                            )
                          }
                          className="h-8 text-xs"
                        >
                          <option value="auto">默认（知识点起始页 / 当前页）</option>
                          {draft.reviewPageNo !== null && !availablePageNos.includes(draft.reviewPageNo) && (
                            <option value={draft.reviewPageNo}>
                              回溯到第 {draft.reviewPageNo} 页（原页不存在）
                            </option>
                          )}
                          {availablePageNos.map((no) => (
                            <option key={no} value={no}>
                              回溯到第 {no} 页
                            </option>
                          ))}
                        </SelectField>
                      </div>

                      <div className="space-y-1 sm:col-span-2">
                        <Label htmlFor="inserted-page-kp" className="text-xs">关联知识点</Label>
                        <SelectField
                          id="inserted-page-kp"
                          aria-label="关联知识点"
                          value={draft.knowledgePointId ? String(draft.knowledgePointId) : "none"}
                          disabled={Boolean(busy)}
                          onValueChange={(v) => {
                            const nextKpId = v === "none" ? null : Number(v);
                            const pt = materialPoints.find((p) => p.id === nextKpId);
                            const kpPages = (
                              pt?.sources.find((s) => s.material_id === materialId)?.pages ?? []
                            ).filter((p) => availablePageNos.includes(p));
                            setDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    knowledgePointId: nextKpId,
                                    reviewPageNo:
                                      kpPages.length > 0 ? Math.min(...kpPages) : prev.reviewPageNo,
                                  }
                                : prev,
                            );
                          }}
                          className="h-8 text-xs"
                        >
                          <option value="none">不限定知识点</option>
                          {materialPoints.map((pt) => (
                            <option key={pt.id} value={pt.id}>
                              {cleanGraphLabel(pt.title)}
                            </option>
                          ))}
                        </SelectField>
                      </div>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2.5 text-xs">
                <div className="space-y-0.5">
                  <span className="font-medium text-foreground">需完成作答后继续翻页</span>
                  <p className="text-[11px] text-muted-foreground">
                    开启后，学生在数字教材读到此插页时需先完成作答才能继续向后翻页。
                  </p>
                </div>
                <Checkbox
                  aria-label="需完成作答后继续翻页"
                  checked={draft.required}
                  disabled={Boolean(busy)}
                  onCheckedChange={(v) => void handleToggleSingleRequired(Boolean(v))}
                />
              </label>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    已绑定客观题（{draft.questions.length} / 5）
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={Boolean(busy) || draft.questions.length >= 5}
                      onClick={() => setPickerOpen(true)}
                    >
                      <Plus /> 从题库选题
                    </Button>
                    {hasChapters ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={Boolean(busy) || draft.questions.length >= 5 || !hasAvailablePages}
                        title={!hasAvailablePages ? "当前课件暂无可用页面" : undefined}
                        onClick={openAiFromDraft}
                      >
                        <Sparkles /> AI 生题并审核
                      </Button>
                    ) : (
                      <Tooltip>
                        <TooltipTrigger render={<span className="inline-flex" title={NO_CHAPTER_AI_HINT} />}>
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            disabled
                            title={NO_CHAPTER_AI_HINT}
                          >
                            <Sparkles /> AI 生题并审核
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{NO_CHAPTER_AI_HINT}</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>

                {!hasChapters && (
                  <p className="rounded-md border border-dashed border-amber-400/70 bg-amber-50/50 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/20 dark:text-amber-200">
                    {NO_CHAPTER_AI_HINT}
                  </p>
                )}

                {draft.missingQuestionIds.length > 0 && (
                  <p className="rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/20 dark:text-amber-200">
                    有 {draft.missingQuestionIds.length} 道原绑定题目已停用或删除，保存后将自动清理失效引用。
                  </p>
                )}

                {draft.questions.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
                    当前尚未绑定题目。请点击上方「从题库选题」挑选已有就绪客观题，或点击「AI 生题并审核」现成出题并插入。
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {draft.questions.map((q, idx) => (
                      <li
                        key={q.id}
                        className="flex items-start gap-2 rounded-lg border bg-muted/15 p-2.5 text-xs"
                      >
                        <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded bg-muted font-medium text-muted-foreground tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant="outline" className="h-4.5 px-1 text-[10px]">
                              {objectiveKindLabel(q.kind)}
                            </Badge>
                            <span className="font-medium text-foreground">{q.title || "未命名题目"}</span>
                          </div>
                          {q.prompt && (
                            <p className="line-clamp-2 text-muted-foreground leading-relaxed">{q.prompt}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`上移题目 ${q.title || idx + 1}`}
                            disabled={idx === 0 || Boolean(busy)}
                            onClick={() => moveQuestionInDraft(idx, -1)}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`下移题目 ${q.title || idx + 1}`}
                            disabled={idx === draft.questions.length - 1 || Boolean(busy)}
                            onClick={() => moveQuestionInDraft(idx, 1)}
                          >
                            <ArrowDown />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`移除题目 ${q.title || idx + 1}`}
                            disabled={Boolean(busy)}
                            onClick={() => removeQuestionFromDraft(q.id)}
                          >
                            <X />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
                {draft.mode === "create" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      const fallback = sortedItems[0] ?? null;
                      onSelectPageId(fallback?.id ?? null);
                      setDraft(fallback ? draftFromItem(fallback) : null);
                    }}
                  >
                    取消
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={Boolean(busy) || draft.questions.length === 0}
                  onClick={() => void handleSaveDraft()}
                >
                  <Save />{" "}
                  {busy === "save"
                    ? "保存中…"
                    : draft.mode === "create"
                      ? "创建随堂练习页"
                      : "保存插页设置"}
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>

      <RecommendInsertedPagesDialog
        open={recommendOpen}
        singleAiOpen={Boolean(aiContext)}
        onOpenChange={setRecommendOpen}
        courseId={courseId}
        materialId={materialId}
        canUseAi={canUseAi}
        syncedSinglePage={syncedSinglePage}
        onApplied={(nextItems) => {
          onItemsChanged(nextItems);
          if (nextItems.length > 0 && selectedPageId === null) {
            onSelectPageId(nextItems[0].id);
          }
        }}
        onTriggerAi={openAiFromRecommendation}
      />

      <CandidateQuestionDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        courseId={courseId}
        materialId={materialId}
        materialPoints={materialPoints}
        defaultKnowledgePointId={draft?.knowledgePointId}
        existingQuestionIds={(draft?.questions ?? []).map((q) => q.id)}
        onConfirm={(picked) => {
          setDraft((prev) => {
            if (!prev) return prev;
            const seen = new Set(prev.questions.map((q) => q.id));
            const merged = [...prev.questions];
            for (const q of picked) {
              if (!seen.has(q.id) && merged.length < 5) {
                seen.add(q.id);
                merged.push(q);
              }
            }
            return { ...prev, questions: merged };
          });
        }}
      />

      <AiInsertedPageDialog
        open={Boolean(aiContext)}
        onOpenChange={(next) => {
          if (!next) {
            keepRecommendOpenOnSingleAiRef.current = false;
            setAiContext(null);
          }
        }}
        courseId={courseId}
        materialId={materialId}
        availablePageNos={availablePageNos}
        materialPoints={materialPoints}
        context={aiContext}
        onApproved={(res) => {
          const keepRecommendOpen = keepRecommendOpenOnSingleAiRef.current;
          const sourceKpId = aiContext?.knowledgePointId ?? null;
          keepRecommendOpenOnSingleAiRef.current = false;
          if (keepRecommendOpen && recommendOpen) {
            if (
              res.inserted_page &&
              sourceKpId != null &&
              res.inserted_page.knowledge_point_id === sourceKpId
            ) {
              setSyncedSinglePage((prev) => ({
                seq: (prev?.seq ?? 0) + 1,
                sourceKpId,
                page: res.inserted_page!,
              }));
            }
          } else {
            setRecommendOpen(false);
          }
          void onReload().then(() => {
            if (res.inserted_page) {
              onSelectPageId(res.inserted_page.id);
              setDraft(draftFromItem(res.inserted_page));
            }
          });
        }}
      />
    </div>
  );
}
