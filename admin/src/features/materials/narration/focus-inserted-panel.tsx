import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { useAuthoringFlow } from "@/features/assessments/authoring-flow";
import { snapshotOf } from "@/features/authoring/lesson/selection";
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  ListChecks,
  Save,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import {
  AiInsertedPageDialog,
  CandidateQuestionDialog,
  NO_CHAPTER_AI_HINT,
  RecommendInsertedPagesDialog,
  type AiInsertedPageContext,
} from "@/features/courseware/inserted-page-dialogs";
import { errorMessage } from "@/lib/api";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import { useDraft } from "@/lib/drafts";
import {
  materialBlocksApi,
  objectiveKindLabel,
  type InsertedPageItem,
  type InsertedPageSnapshot,
  type InsertedPageQuestion,
  type InsertedPageRecommendation,
} from "@/lib/material-blocks-api";
import type { NarrationPage } from "./api";

interface FocusInsertedDraft {
  mode: "create" | "edit";
  id: number | null;
  title: string;
  afterPageNo: number;
  knowledgePointId: number | null;
  reviewPageNo: number | null;
  questions: InsertedPageQuestion[];
  expectedPage?: InsertedPageSnapshot;
}

function isFocusInsertedDraftDirty(
  draft: FocusInsertedDraft | null,
  origin: InsertedPageItem | null,
): boolean {
  if (!draft) return false;
  if (draft.mode === "create" || draft.id === null) return true;
  if (!origin || origin.id !== draft.id) return true;
  if (draft.title !== origin.title) return true;
  if (draft.afterPageNo !== origin.after_page_no) return true;
  if (draft.knowledgePointId !== origin.knowledge_point_id) return true;
  if (draft.reviewPageNo !== origin.review_page_no) return true;
  if ((origin.missing_question_ids?.length ?? 0) > 0) return true;
  const originIds = (origin.questions ?? []).map((q) => q.id);
  if (draft.questions.length !== originIds.length) return true;
  return draft.questions.some((q, idx) => q.id !== originIds[idx]);
}

function toDraft(item: InsertedPageItem): FocusInsertedDraft {
  return {
    mode: "edit",
    id: item.id,
    title: item.title,
    afterPageNo: item.after_page_no,
    knowledgePointId: item.knowledge_point_id,
    reviewPageNo: item.review_page_no,
    questions: [...(item.questions ?? [])],
    expectedPage: snapshotOf(item),
  };
}

export interface FocusInsertedPanelProps {
  courseId: number;
  materialId: number;
  hasChapters: boolean;
  currentPageNo: number;
  pages: NarrationPage[];
  materialPoints: KnowledgePointItem[];
  items: InsertedPageItem[];
  selectedId: number | null;
  onSelectId: (id: number | null) => void;
  onItemsChanged: (items: InsertedPageItem[]) => void;
  onReload: () => Promise<void>;
  onJumpSlidePage: (pageNo: number) => void;
  onOpenPageScript: (pageNo: number) => void;
  recommendRequest: { seq: number } | null;
  onConsumeRecommendRequest: (seq: number) => void;
  createForPageRequest?: { seq: number; afterPageNo: number } | null;
  onConsumeCreateForPageRequest?: (seq: number) => void;
}

export function FocusInsertedPanel({
  courseId,
  materialId,
  hasChapters,
  currentPageNo,
  pages,
  materialPoints,
  items,
  selectedId,
  onSelectId,
  onItemsChanged,
  onReload,
  onJumpSlidePage,
  onOpenPageScript,
  recommendRequest,
  onConsumeRecommendRequest,
  createForPageRequest,
  onConsumeCreateForPageRequest,
}: FocusInsertedPanelProps) {
  const flow = useAuthoringFlow();
  const launchLesson = flow?.launchLesson;
  const lastResult = useRef(flow?.lessonResult?.seq);
  const sortedItems = useMemo(
    () =>
      [...items].sort(
        (a, b) =>
          a.after_page_no - b.after_page_no ||
          a.sort_order - b.sort_order ||
          a.id - b.id,
      ),
    [items],
  );
  const availablePageNos = useMemo(
    () => Array.from(new Set(pages.map((p) => p.page_no))).sort((a, b) => a - b),
    [pages],
  );
  const hasAvailablePages = availablePageNos.length > 0;
  const canUseAi = hasChapters && hasAvailablePages;

  const selectedItem = useMemo(
    () =>
      selectedId !== null
        ? (sortedItems.find((it) => it.id === selectedId) ?? null)
        : null,
    [sortedItems, selectedId],
  );

  const [draft, setDraft] = useState<FocusInsertedDraft | null>(() =>
    selectedItem ? toDraft(selectedItem) : null,
  );
  const initialCreateSnapshotRef = useRef<{
    title: string;
    afterPageNo: number;
    knowledgePointId: number | null;
  } | null>(null);

  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [recommendOpen, setRecommendOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [aiContext, setAiContext] = useState<AiInsertedPageContext | null>(null);
  const keepRecommendOpenRef = useRef(false);
  const [syncedSinglePage, setSyncedSinglePage] = useState<{
    seq: number;
    sourceKpId: number | null;
    page: InsertedPageItem;
  } | null>(null);

  useEffect(() => {
    if (!recommendRequest) return;
    if (hasAvailablePages) {
      if (launchLesson) launchLesson(currentPageNo, undefined, materialId);
      else setRecommendOpen(true);
    }
    onConsumeRecommendRequest(recommendRequest.seq);
  }, [recommendRequest, hasAvailablePages, onConsumeRecommendRequest, currentPageNo, launchLesson, materialId]);

  // Strictly sync draft ONLY from explicit selectedId changes (never auto-select on slide flip!).
  useEffect(() => {
    if (selectedItem) {
      initialCreateSnapshotRef.current = null;
      setDraft((prev) =>
        prev?.mode === "edit" && prev.id === selectedItem.id
          ? prev
          : toDraft(selectedItem),
      );
      return;
    }
    setDraft((prev) => (prev?.mode === "create" ? prev : null));
  }, [selectedItem]);

  useEffect(() => {
    const result = flow?.lessonResult;
    if (!result || lastResult.current === result.seq) return;
    if (result.pageId == null) {
      lastResult.current = result.seq;
      return;
    }
    const item = items.find((entry) => entry.id === result.pageId);
    if (!item || !result.ids.every((id) => item.config.question_ids.includes(id))) return;
    lastResult.current = result.seq;
    if (draft && draft.afterPageNo === item.after_page_no) {
      initialCreateSnapshotRef.current = null;
      onSelectId(item.id);
      setDraft(toDraft(item));
    }
  }, [flow?.lessonResult, items, onSelectId, draft]);

  const isDirty = useMemo(
    () => isFocusInsertedDraftDirty(draft, selectedItem),
    [draft, selectedItem],
  );

  const hasUnsavedUserEdits = useMemo(() => {
    if (!draft) return false;
    if (draft.mode === "edit") return isDirty;
    const init = initialCreateSnapshotRef.current;
    if (draft.questions.length > 0) return true;
    if (!init) return false;
    return (
      draft.title !== init.title ||
      draft.afterPageNo !== init.afterPageNo ||
      draft.knowledgePointId !== init.knowledgePointId
    );
  }, [draft, isDirty]);

  useDraft(hasUnsavedUserEdits);

  const totalQuestions = useMemo(
    () =>
      sortedItems.reduce(
        (sum, item) =>
          sum + (item.questions?.length ?? item.config?.question_ids?.length ?? 0),
        0,
      ),
    [sortedItems],
  );

  const kpTitleById = useMemo(() => {
    const map = new Map<number, string>();
    for (const pt of materialPoints) {
      map.set(pt.id, cleanGraphLabel(pt.title));
    }
    return map;
  }, [materialPoints]);

  const startCreateAfterPage = useCallback(
    (targetPageNo: number) => {
      if (!hasAvailablePages) return;
      const validAfter = availablePageNos.includes(targetPageNo)
        ? targetPageNo
        : availablePageNos[0];
      const existing = launchLesson && items.find((item) => item.after_page_no === validAfter);
      if (existing) {
        initialCreateSnapshotRef.current = null;
        setActionError("");
        onSelectId(existing.id);
        setDraft(toDraft(existing));
        return;
      }
      const matchedKp =
        materialPoints.find((pt) =>
          pt.sources.some(
            (s) => s.material_id === materialId && s.pages.includes(validAfter),
          ),
        ) ?? null;
      const kpPages = (
        matchedKp?.sources.find((s) => s.material_id === materialId)?.pages ?? []
      ).filter((p) => availablePageNos.includes(p));
      const defaultTitle = matchedKp
        ? `${cleanGraphLabel(matchedKp.title)} · 随堂练习`
        : `第 ${validAfter} 页随堂练习`;
      const defaultKpId = matchedKp?.id ?? null;

      initialCreateSnapshotRef.current = {
        title: defaultTitle,
        afterPageNo: validAfter,
        knowledgePointId: defaultKpId,
      };
      setActionError("");
      onSelectId(null);
      setDraft({
        mode: "create",
        id: null,
        title: defaultTitle,
        afterPageNo: validAfter,
        knowledgePointId: defaultKpId,
        reviewPageNo: kpPages.length > 0 ? Math.min(...kpPages) : validAfter,
        questions: [],
      });
    },
    [availablePageNos, hasAvailablePages, materialId, materialPoints, onSelectId, items, launchLesson],
  );

  useEffect(() => {
    if (!createForPageRequest) return;
    startCreateAfterPage(createForPageRequest.afterPageNo);
    onConsumeCreateForPageRequest?.(createForPageRequest.seq);
  }, [createForPageRequest, onConsumeCreateForPageRequest, startCreateAfterPage]);

  function handleSelectQuizCard(item: InsertedPageItem) {
    initialCreateSnapshotRef.current = null;
    setActionError("");
    onSelectId(item.id);
    setDraft(toDraft(item));
    if (availablePageNos.includes(item.after_page_no)) {
      onJumpSlidePage(item.after_page_no);
    }
  }

  function handleBackToList() {
    if (busy) return;
    if (
      hasUnsavedUserEdits &&
      !window.confirm("当前随堂有未保存的改动，确定放弃改动并返回随堂列表吗？")
    ) {
      return;
    }
    initialCreateSnapshotRef.current = null;
    setActionError("");
    setDraft(null);
    onSelectId(null);
  }

  async function handleSave() {
    if (!draft || busy) return;
    const questionIds = draft.questions.map((q) => q.id);
    if (questionIds.length === 0) {
      setActionError("请先从题库选题或 AI 生成至少 1 道客观题。");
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
        config: { question_ids: questionIds },
      };
      if (draft.mode === "create" || draft.id === null) {
        const created = await materialBlocksApi.create(courseId, materialId, payload);
        toast.add({ title: `已创建随堂小测「${created.title}」`, type: "success" });
        initialCreateSnapshotRef.current = null;
        await onReload();
        onSelectId(created.id);
        setDraft(toDraft(created));
      } else {
        const updated = await materialBlocksApi.update(
          courseId,
          materialId,
          draft.id,
          payload,
        );
        toast.add({ title: "随堂小测已保存", type: "success" });
        onItemsChanged(sortedItems.map((it) => (it.id === updated.id ? updated : it)));
        setDraft(toDraft(updated));
      }
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function handleDelete() {
    if (!draft || draft.id === null || busy) return;
    if (!window.confirm(`确定删除随堂小测「${draft.title}」？`)) return;
    setBusy("delete");
    setActionError("");
    try {
      await materialBlocksApi.remove(courseId, materialId, draft.id);
      toast.add({ title: "已删除随堂小测", type: "success" });
      const remaining = sortedItems.filter((it) => it.id !== draft.id);
      onItemsChanged(remaining);
      initialCreateSnapshotRef.current = null;
      setDraft(null);
      onSelectId(null);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  function openAiFromDraft() {
    if (!draft || !canUseAi) return;
    if (launchLesson) {
      if (items.some((item) => item.id !== draft.id && item.after_page_no === draft.afterPageNo)) {
        setActionError("这一页已有随堂练习，请直接编辑该练习。");
        return;
      }
      launchLesson(draft.afterPageNo, {
        insertedPageId: draft.id,
        afterPageNo: draft.afterPageNo,
        title: draft.title,
        knowledgePointId: draft.knowledgePointId,
        reviewPageNo: draft.reviewPageNo,
        existingQuestionIds: draft.questions.map((q) => q.id),
        expectedPage: draft.expectedPage,
      }, materialId);
      return;
    }
    keepRecommendOpenRef.current = false;
    const kp = materialPoints.find((p) => p.id === draft.knowledgePointId);
    const kpPages = (
      kp?.sources.find((s) => s.material_id === materialId)?.pages ?? []
    ).filter((p) => availablePageNos.includes(p));
    setAiContext({
      insertedPageId: draft.mode === "edit" ? draft.id : null,
      afterPageNo: draft.afterPageNo,
      title: draft.title,
      knowledgePointId: draft.knowledgePointId,
      knowledgePointTitle: kp?.title,
      lockKnowledgePoint: false,
      reviewPageNo: draft.reviewPageNo,
      existingQuestionIds: draft.questions.map((q) => q.id),
      defaultPageNos: kpPages.length > 0 ? kpPages : [draft.afterPageNo],
    });
  }

  function openAiFromRecommendation(
    rec: InsertedPageRecommendation,
    hasOtherUnsavedDrafts = false,
  ) {
    if (!canUseAi) return;
    const validRecPages = rec.pages.filter((p) => availablePageNos.includes(p));
    const matches = sortedItems.filter(
      (p) =>
        p.block_type === "exercise" &&
        p.knowledge_point_id === rec.knowledge_point_id,
    );
    keepRecommendOpenRef.current = Boolean(hasOtherUnsavedDrafts);
    const existing =
      rec.existing_page_id != null
        ? matches.find((p) => p.id === rec.existing_page_id)
        : matches[0];
    setAiContext({
      insertedPageId: rec.existing_page_id ?? existing?.id ?? null,
      afterPageNo:
        rec.existing_after_page_no ?? existing?.after_page_no ?? rec.after_page_no,
      title:
        rec.existing_title ||
        existing?.title ||
        rec.title ||
        `${rec.knowledge_point_title} · 随堂练习`,
      knowledgePointId: rec.knowledge_point_id,
      knowledgePointTitle: rec.knowledge_point_title,
      lockKnowledgePoint: rec.knowledge_point_id != null,
      reviewPageNo:
        rec.existing_review_page_no ??
        existing?.review_page_no ??
        rec.review_page_no ??
        validRecPages[0] ??
        rec.after_page_no,
      existingQuestionIds: rec.recommended_questions.map((q) => q.id),
      defaultPageNos: validRecPages.length > 0 ? validRecPages : [rec.after_page_no],
    });
  }

  return (
    <div className="space-y-3 text-xs">
      <ErrorNotice message={actionError} />

      {!draft ? (
        /* ==================== 态 1：默认列表总览态 ==================== */
        <div data-testid="focus-inserted-overview" className="space-y-3">
          {/* 两个清晰操作按钮 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={Boolean(busy) || !hasAvailablePages}
              onClick={() => startCreateAfterPage(currentPageNo)}
            >
              {launchLesson && items.some((item) => item.after_page_no === currentPageNo)
                ? <span>编辑第 {currentPageNo} 页随堂</span>
                : <span>+ 插在第 {currentPageNo} 页后</span>}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={Boolean(busy) || !hasAvailablePages}
              onClick={() => launchLesson ? launchLesson(currentPageNo, undefined, materialId) : setRecommendOpen(true)}
            >
              <Wand2 /> 按知识点推荐随堂
            </Button>
          </div>

          {/* 已配置随堂卡片列表 或 友好空态 */}
          {sortedItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/85 bg-muted/15 px-3.5 py-6 text-center">
              <ListChecks
                className="mx-auto mb-2 size-5 text-muted-foreground/70"
                aria-hidden="true"
              />
              <p className="font-medium text-foreground/85">暂未配置随堂小测</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                可在每个知识点收尾页后插入 1–2 道客观题。点击上方「+ 插在第{" "}
                {currentPageNo} 页后」或「按知识点推荐随堂」开始配置。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-semibold text-foreground tabular-nums">
                  已配置随堂（{sortedItems.length} 处 · 共 {totalQuestions} 题）
                </span>
                <span className="text-[11px] text-muted-foreground">
                  点击卡片编辑
                </span>
              </div>

              <div data-testid="focus-inserted-card-list" className="space-y-1.5">
                {sortedItems.map((item) => {
                  const qCount =
                    item.questions?.length ?? item.config?.question_ids?.length ?? 0;
                  const kpName = item.knowledge_point_title
                    ? cleanGraphLabel(item.knowledge_point_title)
                    : item.knowledge_point_id != null
                      ? (kpTitleById.get(item.knowledge_point_id) ?? "")
                      : "";
                  const isCurrentPage = item.after_page_no === currentPageNo;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`focus-inserted-card-${item.id}`}
                      onClick={() => handleSelectQuizCard(item)}
                      className={cn(
                        "group flex w-full items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
                        isCurrentPage
                          ? "border-foreground/35 bg-muted/35 hover:border-foreground/60 hover:bg-muted/55"
                          : "border-border/80 bg-background hover:border-foreground/35 hover:bg-muted/25",
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex h-4.5 shrink-0 items-center rounded bg-muted px-1.5 text-[10.5px] font-semibold text-foreground/85 tabular-nums">
                            P{item.after_page_no} 后
                          </span>
                          {isCurrentPage && (
                            <span className="inline-flex h-4.5 shrink-0 items-center rounded border border-amber-300/85 bg-amber-50 px-1.5 text-[10px] font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-200">
                              当前页
                            </span>
                          )}
                          <span className="min-w-0 truncate font-medium text-foreground">
                            {item.title}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="tabular-nums">{qCount} 题</span>
                          {kpName && (
                            <>
                              <span>·</span>
                              <span className="truncate">{kpName}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <ChevronRight
                        className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* ==================== 态 2：单项编辑 / 新建详情态 ==================== */
        <div data-testid="focus-inserted-detail" className="space-y-2.5">
          {/* 顶部清晰返回条 */}
          <div className="flex items-center justify-between gap-2 border-b border-border/75 pb-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleBackToList}
              className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="tabular-nums">
                返回随堂列表（共 {sortedItems.length} 处）
              </span>
            </button>

            {draft.mode === "create" ? (
              <span className="inline-flex h-5 items-center rounded border border-amber-300/85 bg-amber-50 px-1.5 text-[10.5px] font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-200">
                新建未保存
              </span>
            ) : hasUnsavedUserEdits ? (
              <span className="inline-flex h-5 items-center rounded border border-amber-300/85 bg-amber-50 px-1.5 text-[10.5px] font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-200">
                未保存改动
              </span>
            ) : null}
          </div>

          {/* 编辑表单主体 */}
          <div className="space-y-2.5 rounded-lg border border-border/80 bg-muted/15 p-2.5">
            <div className="space-y-1">
              <Label
                htmlFor="focus-ins-title"
                className="text-xs text-muted-foreground"
              >
                随堂标题
              </Label>
              <Input
                id="focus-ins-title"
                className="h-7 bg-background text-xs"
                value={draft.title}
                maxLength={200}
                disabled={Boolean(busy)}
                onChange={(e) =>
                  setDraft((prev) =>
                    prev ? { ...prev, title: e.target.value } : prev,
                  )
                }
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label
                  htmlFor="focus-ins-after"
                  className="text-xs text-muted-foreground"
                >
                  插入位置
                </Label>
                <SelectField
                  id="focus-ins-after"
                  value={String(draft.afterPageNo)}
                  disabled={Boolean(busy) || !hasAvailablePages}
                  onValueChange={(v) =>
                    setDraft((prev) =>
                      prev
                        ? { ...prev, afterPageNo: Number(v) || prev.afterPageNo }
                        : prev,
                    )
                  }
                  className="h-7 bg-background text-xs"
                >
                  {availablePageNos.map((no) => (
                    <option key={no} value={no}>
                      第 {no} 页后
                    </option>
                  ))}
                </SelectField>
              </div>

              <div className="space-y-1">
                <Label
                  htmlFor="focus-ins-kp"
                  className="text-xs text-muted-foreground"
                >
                  关联知识点
                </Label>
                <SelectField
                  id="focus-ins-kp"
                  value={
                    draft.knowledgePointId ? String(draft.knowledgePointId) : "none"
                  }
                  disabled={Boolean(busy)}
                  onValueChange={(v) => {
                    const nextKpId = v === "none" ? null : Number(v);
                    const pt = materialPoints.find((p) => p.id === nextKpId);
                    const kpPages = (
                      pt?.sources.find((s) => s.material_id === materialId)?.pages ??
                      []
                    ).filter((p) => availablePageNos.includes(p));
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            knowledgePointId: nextKpId,
                            reviewPageNo:
                              kpPages.length > 0
                                ? Math.min(...kpPages)
                                : prev.reviewPageNo,
                          }
                        : prev,
                    );
                  }}
                  className="h-7 bg-background text-xs"
                >
                  <option value="none">不限</option>
                  {materialPoints.map((pt) => (
                    <option key={pt.id} value={pt.id}>
                      {cleanGraphLabel(pt.title)}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
              <span className="font-semibold text-foreground tabular-nums">
                已挂载题目 {draft.questions.length} / 5
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={Boolean(busy) || draft.questions.length >= 5}
                  onClick={() => setPickerOpen(true)}
                >
                  <BookOpen /> 从题库选
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={
                    Boolean(busy) || draft.questions.length >= 5 || !canUseAi
                  }
                  title={!hasChapters ? NO_CHAPTER_AI_HINT : undefined}
                  onClick={openAiFromDraft}
                >
                  <Sparkles /> AI 生成
                </Button>
              </div>
            </div>

            {draft.questions.length === 0 ? (
              <p className="rounded-md border border-dashed p-2.5 text-center text-muted-foreground">
                还没有题目。仅支持四类客观题，且与练习、测验互斥。
              </p>
            ) : (
              <ul className="space-y-1.5">
                {draft.questions.map((q) => {
                  const refPage = q.source_page_no ?? draft.reviewPageNo;
                  return (
                    <li
                      key={q.id}
                      className="flex items-start gap-2 rounded-md border bg-background p-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                            {objectiveKindLabel(q.kind)}
                          </Badge>
                          <span className="font-medium text-foreground">
                            {q.title || "未命名题目"}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {refPage ? (
                            <span className="inline-flex items-center gap-1">
                              <span>答错展示参考页：</span>
                              <button
                                type="button"
                                onClick={() => onJumpSlidePage(refPage)}
                                className="rounded border bg-muted/50 px-1.5 py-0.2 font-medium text-foreground hover:border-foreground"
                              >
                                P{refPage}
                              </button>
                            </span>
                          ) : (
                            <span>答错展示：题目暂未绑定参考页</span>
                          )}
                        </div>
                      </div>
                      {flow && <flow.TryLesson id={q.id} courseId={courseId} materialId={materialId} />}
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="size-6 shrink-0 text-muted-foreground"
                        aria-label={`移出题目：${q.title}`}
                        onClick={() =>
                          setDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  questions: prev.questions.filter(
                                    (item) => item.id !== q.id,
                                  ),
                                }
                              : prev,
                          )
                        }
                      >
                        <X className="size-3" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/75 pt-2">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => onOpenPageScript(draft.afterPageNo)}
              >
                <BookOpen /> 看第 {draft.afterPageNo} 页讲稿
              </Button>
              <div className="flex items-center gap-1">
                {draft.mode === "edit" && draft.id !== null && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={Boolean(busy)}
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 /> 删除随堂
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  disabled={
                    Boolean(busy) ||
                    draft.questions.length === 0 ||
                    (draft.mode === "edit" && !isDirty)
                  }
                  title={
                    draft.mode === "edit" &&
                    !isDirty &&
                    draft.questions.length > 0
                      ? "当前无未保存修改"
                      : undefined
                  }
                  onClick={() => void handleSave()}
                >
                  <Save />
                  <span>
                    {busy === "save"
                      ? "保存中…"
                      : draft.mode === "create"
                        ? "创建随堂"
                        : "保存随堂"}
                  </span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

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
            keepRecommendOpenRef.current = false;
            setAiContext(null);
          }
        }}
        courseId={courseId}
        materialId={materialId}
        availablePageNos={availablePageNos}
        materialPoints={materialPoints}
        context={aiContext}
        onApproved={(res) => {
          const keepOpen = keepRecommendOpenRef.current;
          const sourceKpId = aiContext?.knowledgePointId ?? null;
          const wasEditingDetail = draft !== null;
          keepRecommendOpenRef.current = false;
          if (keepOpen && recommendOpen) {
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
            if (res.inserted_page && wasEditingDetail && !keepOpen) {
              initialCreateSnapshotRef.current = null;
              onSelectId(res.inserted_page.id);
              setDraft(toDraft(res.inserted_page));
            }
          });
        }}
      />
    </div>
  );
}
