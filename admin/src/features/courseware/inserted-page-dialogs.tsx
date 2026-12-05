import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, Sparkles } from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { SelectField } from "@/components/select-field";
import { DialogSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { pageRanges } from "@/features/content-workspace/graph-layout";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import { errorMessage } from "@/lib/api";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import {
  materialBlocksApi,
  objectiveKindLabel,
  type AiDraftCounts,
  type AiDraftDifficulty,
  type AiDraftQuestion,
  type ApproveAndInsertResponse,
  type ApprovedQuestionInput,
  type InsertedPageQuestion,
  type ObjectiveQuestionAnswer,
} from "@/lib/material-blocks-api";

export { RecommendInsertedPagesDialog } from "./recommend-inserted-pages-dialog";

export const NO_CHAPTER_AI_HINT = "请先在编辑资料中关联章节后再使用 AI 生题";

export const DIFFICULTY_LABELS: Record<AiDraftDifficulty, string> = {
  easy: "基础巩固",
  balanced: "均衡进阶",
  hard: "综合拔高",
};

interface ParsedPageNosResult {
  pageNos: number[];
  error: string | null;
}

export function parsePageNosInput(raw: string, availablePageNos: number[]): ParsedPageNosResult {
  const sortedValid = Array.from(new Set(availablePageNos)).sort((a, b) => a - b);
  if (sortedValid.length === 0) {
    return { pageNos: [], error: "当前课件暂无可用页面，无法生成题目" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { pageNos: [], error: "请输入参考课件页码，例如：2, 3 或 2-4" };
  }
  const normalized = trimmed.replace(/\s*([-~–—－])\s*/g, "-");
  const parts = normalized
    .split(/[,，、;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return { pageNos: [], error: "页码格式不正确，请输入如 2, 3 或 2-4" };
  }

  const validSet = new Set(sortedValid);
  const minPage = sortedValid[0];
  const maxPage = sortedValid[sortedValid.length - 1];
  const rangeLabel = pageRanges(sortedValid);
  const out = new Set<number>();

  for (const part of parts) {
    const rangeMatch = /^(\d+)-(\d+)$/.exec(part);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end) {
        return {
          pageNos: [],
          error: `页码范围「${part}」无效，起始页须不大于结束页且从 1 开始`,
        };
      }
      if (start < minPage || end > maxPage) {
        return {
          pageNos: [],
          error: `页码范围「${part}」超出本课件有效页码（可用：第 ${rangeLabel} 页）`,
        };
      }
      const missing: number[] = [];
      for (let p = start; p <= end; p += 1) {
        if (validSet.has(p)) out.add(p);
        else missing.push(p);
      }
      if (missing.length > 0) {
        return {
          pageNos: [],
          error: `页码 ${missing.join(", ")} 不在本课件有效页码范围内（可用：第 ${rangeLabel} 页）`,
        };
      }
    } else if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (!Number.isSafeInteger(p) || p < 1 || !validSet.has(p)) {
        return {
          pageNos: [],
          error: `页码 ${part} 超出本课件有效页码范围（可用：第 ${rangeLabel} 页）`,
        };
      }
      out.add(p);
    } else {
      return {
        pageNos: [],
        error: `无法识别的页码格式「${part}」，请输入如 2, 3 或 2-4`,
      };
    }
  }

  if (out.size === 0) {
    return { pageNos: [], error: "未解析出有效页码，请输入如 2, 3 或 2-4" };
  }
  return { pageNos: Array.from(out).sort((a, b) => a - b), error: null };
}

export function normalizeDraftAnswer(draft: AiDraftQuestion): ObjectiveQuestionAnswer {
  if (draft.kind === "boolean") {
    if (typeof draft.answer === "boolean") return draft.answer;
    if (draft.answer === "true" || draft.answer === "正确") return true;
    if (draft.answer === "false" || draft.answer === "错误") return false;
    return true;
  }
  if (draft.kind === "multiple_choice") {
    if (Array.isArray(draft.answer)) return draft.answer.map((item) => String(item).trim());
    return typeof draft.answer === "string" && draft.answer.trim() ? [draft.answer.trim()] : [];
  }
  if (draft.kind === "fill") {
    if (Array.isArray(draft.answer)) {
      return draft.answer.map((item) => String(item));
    }
    return typeof draft.answer === "string" ? draft.answer : String(draft.answer ?? "");
  }
  if (typeof draft.answer === "string") return draft.answer.trim();
  if (Array.isArray(draft.answer) && draft.answer.length > 0) return String(draft.answer[0]).trim();
  return "";
}

export interface ValidatedDraft {
  error: string | null;
  question: ApprovedQuestionInput | null;
}

export function validateAndNormalizeDraft(draft: EditableAiDraft): ValidatedDraft {
  const prompt = draft.prompt.trim();
  if (!prompt) {
    return { error: "题干不能为空", question: null };
  }
  const title = draft.title.trim() || prompt.slice(0, 32);
  const explanation = draft.explanation.trim();
  const difficulty = draft.difficulty?.trim() || undefined;
  const pageNo =
    typeof draft.page_no === "number" && Number.isInteger(draft.page_no) && draft.page_no >= 1
      ? draft.page_no
      : undefined;

  if (draft.kind === "single_choice") {
    const cleanedOptions = draft.options.map((o) => o.trim()).filter(Boolean);
    if (cleanedOptions.length < 2) {
      return { error: "单选题至少需要 2 个非空选项", question: null };
    }
    if (new Set(cleanedOptions).size !== cleanedOptions.length) {
      return { error: "单选题选项不能重复", question: null };
    }
    const trimmedAnswer = typeof draft.answer === "string" ? draft.answer.trim() : "";
    if (!trimmedAnswer || !cleanedOptions.includes(trimmedAnswer)) {
      return { error: "单选题必须选择 1 个与有效选项匹配的正确答案", question: null };
    }
    return {
      error: null,
      question: {
        title,
        kind: "single_choice",
        prompt,
        options: cleanedOptions,
        answer: trimmedAnswer,
        explanation,
        difficulty,
        ...(pageNo !== undefined ? { page_no: pageNo } : {}),
      },
    };
  }

  if (draft.kind === "multiple_choice") {
    const cleanedOptions = Array.from(new Set(draft.options.map((o) => o.trim()).filter(Boolean)));
    if (cleanedOptions.length < 2) {
      return { error: "多选题至少需要 2 个非空且不重复的选项", question: null };
    }
    const rawAnswers = Array.isArray(draft.answer)
      ? draft.answer
      : typeof draft.answer === "string" && draft.answer.trim()
        ? [draft.answer]
        : [];
    const cleanedAnswers = Array.from(
      new Set(rawAnswers.map((a) => String(a).trim()).filter(Boolean)),
    );
    if (cleanedAnswers.length < 2) {
      return { error: "多选题至少需要勾选 2 个不同的正确答案", question: null };
    }
    if (cleanedAnswers.some((a) => !cleanedOptions.includes(a))) {
      return { error: "多选题的正确答案必须全部属于有效选项", question: null };
    }
    return {
      error: null,
      question: {
        title,
        kind: "multiple_choice",
        prompt,
        options: cleanedOptions,
        answer: cleanedAnswers,
        explanation,
        difficulty,
        ...(pageNo !== undefined ? { page_no: pageNo } : {}),
      },
    };
  }

  if (draft.kind === "boolean") {
    if (typeof draft.answer !== "boolean") {
      return { error: "判断题答案必须选择「正确」或「错误」", question: null };
    }
    const cleanedOptions = draft.options.map((o) => o.trim()).filter(Boolean);
    return {
      error: null,
      question: {
        title,
        kind: "boolean",
        prompt,
        options: cleanedOptions.length > 0 ? cleanedOptions : ["正确", "错误"],
        answer: draft.answer,
        explanation,
        difficulty,
        ...(pageNo !== undefined ? { page_no: pageNo } : {}),
      },
    };
  }

  // fill
  if (Array.isArray(draft.answer)) {
    const cleanedAnswers = Array.from(
      new Set(draft.answer.map((a) => String(a).trim()).filter(Boolean)),
    );
    if (cleanedAnswers.length === 0) {
      return { error: "填空题参考答案不能为空", question: null };
    }
    const normalizedFill: ObjectiveQuestionAnswer =
      cleanedAnswers.length > 1 ? cleanedAnswers : cleanedAnswers[0];
    return {
      error: null,
      question: {
        title,
        kind: "fill",
        prompt,
        options: [],
        answer: normalizedFill,
        explanation,
        difficulty,
        ...(pageNo !== undefined ? { page_no: pageNo } : {}),
      },
    };
  }

  const trimmedFill = typeof draft.answer === "string" ? draft.answer.trim() : "";
  if (!trimmedFill) {
    return { error: "填空题参考答案不能为空", question: null };
  }
  return {
    error: null,
    question: {
      title,
      kind: "fill",
      prompt,
      options: [],
      answer: trimmedFill,
      explanation,
      difficulty,
      ...(pageNo !== undefined ? { page_no: pageNo } : {}),
    },
  };
}

export function CandidateQuestionDialog({
  open,
  onOpenChange,
  courseId,
  materialId,
  materialPoints,
  defaultKnowledgePointId,
  existingQuestionIds,
  maxTotal = 5,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: number;
  materialId: number;
  materialPoints: KnowledgePointItem[];
  defaultKnowledgePointId?: number | null;
  existingQuestionIds: string[];
  maxTotal?: number;
  onConfirm: (questions: InsertedPageQuestion[]) => void;
}) {
  const [kpFilter, setKpFilter] = useState(defaultKnowledgePointId ? String(defaultKnowledgePointId) : "all");
  const [kindFilter, setKindFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [openSeq, setOpenSeq] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [items, setItems] = useState<InsertedPageQuestion[]>([]);
  const [selectedMap, setSelectedMap] = useState<Map<string, InsertedPageQuestion>>(() => new Map());
  const isComposingRef = useRef(false);

  const {
    committed: committedSearch,
    flush: flushSearch,
    compositionProps,
  } = useDebouncedQuery(search, {
    scopeKey: `${courseId}:${materialId}:${kpFilter}:${kindFilter}:${openSeq}`,
  });

  const existingSet = useMemo(() => new Set(existingQuestionIds), [existingQuestionIds]);
  const remainingSlots = Math.max(0, maxTotal - existingQuestionIds.length);

  useEffect(() => {
    isComposingRef.current = false;
    if (!open) return;
    setOpenSeq((n) => n + 1);
    setKpFilter(defaultKnowledgePointId ? String(defaultKnowledgePointId) : "all");
    setKindFilter("all");
    setSearch("");
    flushSearch("");
    setSelectedMap(new Map());
  }, [open, defaultKnowledgePointId, flushSearch]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    materialBlocksApi
      .candidateQuestions(
        courseId,
        materialId,
        {
          knowledge_point_id: kpFilter !== "all" ? Number(kpFilter) : undefined,
          kind: kindFilter !== "all" ? kindFilter : undefined,
          search: committedSearch.trim() || undefined,
          limit: 80,
        },
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(Array.isArray(res?.items) ? res.items : []);
      })
      .catch((e) => {
        if (
          controller.signal.aborted ||
          (typeof e === "object" &&
            e !== null &&
            "name" in e &&
            (e as { name?: unknown }).name === "AbortError")
        ) {
          return;
        }
        setError(errorMessage(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, courseId, materialId, kpFilter, kindFilter, committedSearch]);

  function togglePick(question: InsertedPageQuestion, checked: boolean) {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (checked) {
        if (!next.has(question.id) && next.size >= remainingSlots) return prev;
        next.set(question.id, question);
      } else {
        next.delete(question.id);
      }
      return next;
    });
  }

  function confirmSelection() {
    onConfirm(Array.from(selectedMap.values()));
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>从题库选择就绪客观题</DialogTitle>
          <DialogDescription>
            单页随堂练习最多绑定 {maxTotal} 道已就绪客观题（当前还可添加 {remainingSlots} 道）。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-44 flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-2 text-muted-foreground" />
            <Input
              aria-label="搜索候选客观题"
              placeholder="搜索题干或题名…"
              className="h-8 pl-8 text-xs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onCompositionStart={() => {
                isComposingRef.current = true;
                compositionProps.onCompositionStart();
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                compositionProps.onCompositionEnd(e);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  if (
                    e.nativeEvent.isComposing ||
                    isComposingRef.current ||
                    e.keyCode === 229
                  ) {
                    return;
                  }
                  e.preventDefault();
                  flushSearch(e.currentTarget.value);
                }
              }}
            />
          </div>
          {materialPoints.length > 0 && (
            <SelectField
              aria-label="按知识点筛选候选题目"
              value={kpFilter}
              onValueChange={setKpFilter}
              className="h-8 w-44 text-xs"
            >
              <option value="all">全部知识点</option>
              {materialPoints.map((pt) => (
                <option key={pt.id} value={pt.id}>
                  {cleanGraphLabel(pt.title)}
                </option>
              ))}
            </SelectField>
          )}
          <SelectField
            aria-label="按题型筛选候选题目"
            value={kindFilter}
            onValueChange={setKindFilter}
            className="h-8 w-28 text-xs"
          >
            <option value="all">全部题型</option>
            <option value="single_choice">单选题</option>
            <option value="multiple_choice">多选题</option>
            <option value="boolean">判断题</option>
            <option value="fill">填空题</option>
          </SelectField>
        </div>

        <ErrorNotice message={error} />

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 [scrollbar-width:thin]">
          {loading ? (
            <DialogSkeleton rows={3} />
          ) : items.length === 0 ? (
            <Empty
              title="没有符合条件的就绪客观题"
              description="可放宽筛选条件，或点击「AI 生题并审核」快速生成并插入题目。"
            />
          ) : (
            items.map((q) => {
              const alreadyAdded = existingSet.has(q.id);
              const checked = selectedMap.has(q.id);
              const limitReached = !checked && selectedMap.size >= remainingSlots;
              return (
                <label
                  key={q.id}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors ${
                    alreadyAdded
                      ? "cursor-not-allowed bg-muted/35 opacity-65"
                      : checked
                        ? "border-primary/50 bg-primary/[0.04]"
                        : "hover:bg-muted/40"
                  }`}
                >
                  <Checkbox
                    className="mt-0.5"
                    checked={alreadyAdded || checked}
                    disabled={alreadyAdded || limitReached}
                    onCheckedChange={(v) => togglePick(q, Boolean(v))}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="h-4.5 px-1 text-[10px]">
                        {objectiveKindLabel(q.kind)}
                      </Badge>
                      <span className="font-medium text-foreground">{q.title || "未命名题目"}</span>
                      {q.matched_knowledge_point && (
                        <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                          匹配本知识点
                        </Badge>
                      )}
                      {alreadyAdded && (
                        <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                          已添加
                        </Badge>
                      )}
                      <QuestionUsageBadges source={q} prefix="已用于" compact />
                    </div>
                    {q.prompt && (
                      <p className="line-clamp-2 text-muted-foreground leading-relaxed">{q.prompt}</p>
                    )}
                  </div>
                </label>
              );
            })
          )}
        </div>

        <DialogFooter className="items-center justify-between sm:justify-between">
          <span className="text-xs text-muted-foreground tabular-nums">
            已选 {selectedMap.size} / 还可添加 {remainingSlots} 题
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" disabled={selectedMap.size === 0} onClick={confirmSelection}>
              添加已选题目（{selectedMap.size}）
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface AiInsertedPageContext {
  insertedPageId: number | null;
  afterPageNo: number;
  title: string;
  knowledgePointId: number | null;
  knowledgePointTitle?: string;
  lockKnowledgePoint?: boolean;
  reviewPageNo: number | null;
  existingQuestionIds: string[];
  defaultPageNos?: number[];
}

export interface EditableAiDraft extends AiDraftQuestion {
  selected: boolean;
}

interface DraftOrigin {
  knowledgePointId: number | null;
  pageNos: number[];
}

export function AiInsertedPageDialog({
  open,
  onOpenChange,
  courseId,
  materialId,
  availablePageNos,
  materialPoints,
  context,
  onApproved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  courseId: number;
  materialId: number;
  availablePageNos: number[];
  materialPoints: KnowledgePointItem[];
  context: AiInsertedPageContext | null;
  onApproved: (res: ApproveAndInsertResponse) => void;
}) {
  const maxAllowedNew = Math.max(1, 5 - (context?.existingQuestionIds.length ?? 0));
  const isKpLocked = Boolean(
    context?.lockKnowledgePoint && context.knowledgePointId != null,
  );
  const [kpId, setKpId] = useState<string>("none");
  const [pageNosText, setPageNosText] = useState("");
  const [difficulty, setDifficulty] = useState<AiDraftDifficulty>("balanced");
  const [counts, setCounts] = useState<AiDraftCounts>({
    single: Math.min(2, maxAllowedNew),
    multiple: 0,
    true_false: 0,
    fill_blank: 0,
  });
  const [generating, setGenerating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<EditableAiDraft[]>([]);
  const [draftOrigin, setDraftOrigin] = useState<DraftOrigin | null>(null);
  const [skipped, setSkipped] = useState(0);

  useEffect(() => {
    if (!open || !context) return;
    const cap = Math.max(1, 5 - context.existingQuestionIds.length);
    setKpId(context.knowledgePointId != null ? String(context.knowledgePointId) : "none");
    const rawInitPages = context.defaultPageNos?.length
      ? context.defaultPageNos
      : [context.afterPageNo];
    const cappedInitPages = rawInitPages.filter((p) => p <= context.afterPageNo);
    const initPages = cappedInitPages.length > 0 ? cappedInitPages : rawInitPages;
    setPageNosText(initPages.join(", "));
    setDifficulty("balanced");
    setCounts({ single: Math.min(2, cap), multiple: 0, true_false: 0, fill_blank: 0 });
    setDrafts([]);
    setDraftOrigin(null);
    setSkipped(0);
    setError("");
  }, [open, context]);

  const parsedPages = useMemo(
    () => parsePageNosInput(pageNosText, availablePageNos),
    [pageNosText, availablePageNos],
  );

  const requestedTotal =
    counts.single + counts.multiple + counts.true_false + counts.fill_blank;
  const selectedDrafts = useMemo(() => drafts.filter((d) => d.selected), [drafts]);
  const totalAfterInsert = (context?.existingQuestionIds.length ?? 0) + selectedDrafts.length;

  const draftValidations = useMemo(() => {
    const map = new Map<string, ValidatedDraft>();
    for (const d of drafts) {
      map.set(d.temp_id, validateAndNormalizeDraft(d));
    }
    return map;
  }, [drafts]);

  const invalidSelectedCount = useMemo(
    () => selectedDrafts.filter((d) => Boolean(draftValidations.get(d.temp_id)?.error)).length,
    [selectedDrafts, draftValidations],
  );

  const currentSelectedKpId = kpId !== "none" ? Number(kpId) : null;
  const originChanged = Boolean(
    drafts.length > 0 && draftOrigin && draftOrigin.knowledgePointId !== currentSelectedKpId,
  );
  const originKpLabel = useMemo(() => {
    if (!draftOrigin) return "";
    if (draftOrigin.knowledgePointId === null) return "按指定页码范围（不限定知识点）";
    const pt = materialPoints.find((p) => p.id === draftOrigin.knowledgePointId);
    return pt ? cleanGraphLabel(pt.title) : `知识点 #${draftOrigin.knowledgePointId}`;
  }, [draftOrigin, materialPoints]);

  function handleKpChange(value: string) {
    if (isKpLocked) return;
    setKpId(value);
    if (value !== "none") {
      const pt = materialPoints.find((p) => String(p.id) === value);
      const src = pt?.sources.find((s) => s.material_id === materialId);
      if (src?.pages?.length) {
        const capped = context
          ? src.pages.filter((p) => p <= context.afterPageNo)
          : src.pages;
        setPageNosText((capped.length > 0 ? capped : src.pages).join(", "));
      }
    }
  }

  async function generateDrafts() {
    if (!context || generating || approving) return;
    if (requestedTotal < 1 || requestedTotal > maxAllowedNew) {
      setError(`单次生成题数需在 1~${maxAllowedNew} 题之间。`);
      return;
    }
    if (parsedPages.error || parsedPages.pageNos.length === 0) {
      setError(parsedPages.error ?? "请输入有效的参考课件页码。");
      return;
    }
    setGenerating(true);
    setError("");
    const requestedKpId =
      isKpLocked && context.knowledgePointId != null
        ? context.knowledgePointId
        : kpId !== "none"
          ? Number(kpId)
          : null;
    const requestedPageNos = [...parsedPages.pageNos];
    try {
      const res = await materialBlocksApi.aiDraft(courseId, materialId, {
        knowledge_point_id: requestedKpId,
        page_nos: requestedPageNos,
        after_page_no: context.afterPageNo,
        counts,
        difficulty,
      });
      const list = Array.isArray(res?.drafts) ? res.drafts : [];
      setSkipped(res?.skipped ?? 0);
      if (list.length === 0) {
        setDrafts([]);
        setDraftOrigin(null);
        setError("本次未能生成符合规范的客观题草稿，请调整题型或页码后重试。");
        return;
      }
      setDraftOrigin({
        knowledgePointId: requestedKpId,
        pageNos: requestedPageNos,
      });
      setDrafts(
        list.map((item, idx) => ({
          ...item,
          options: Array.isArray(item.options) ? item.options.map((o) => String(o).trim()) : [],
          answer: normalizeDraftAnswer(item),
          explanation: item.explanation ?? "",
          selected: idx < maxAllowedNew,
        })),
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setGenerating(false);
    }
  }

  function updateDraft(tempId: string, updater: (draft: EditableAiDraft) => EditableAiDraft) {
    setDrafts((prev) => prev.map((d) => (d.temp_id === tempId ? updater(d) : d)));
  }

  function updateOption(tempId: string, optIndex: number, nextValue: string) {
    updateDraft(tempId, (d) => {
      const prevVal = d.options[optIndex];
      const nextOptions = d.options.map((opt, idx) => (idx === optIndex ? nextValue : opt));
      let nextAnswer = d.answer;
      if (prevVal.trim().length > 0) {
        if (d.kind === "single_choice" && typeof d.answer === "string" && d.answer === prevVal) {
          nextAnswer = nextValue;
        } else if (d.kind === "multiple_choice" && Array.isArray(d.answer)) {
          nextAnswer = d.answer.map((a) => (a === prevVal ? nextValue : a));
        }
      }
      return { ...d, options: nextOptions, answer: nextAnswer };
    });
  }

  async function approveAndInsert() {
    if (!context || approving || selectedDrafts.length === 0) return;
    if (totalAfterInsert > 5) {
      setError("单页随堂练习最多包含 5 道题，请减少勾选数量。");
      return;
    }
    const approvedQuestions: ApprovedQuestionInput[] = [];
    for (let i = 0; i < selectedDrafts.length; i += 1) {
      const checked = validateAndNormalizeDraft(selectedDrafts[i]);
      if (checked.error || !checked.question) {
        setError(`第 ${i + 1} 道已勾选题目未通过校验：${checked.error ?? "题目格式无效"}`);
        return;
      }
      approvedQuestions.push(checked.question);
    }
    setApproving(true);
    setError("");
    try {
      const targetKpId =
        isKpLocked && context.knowledgePointId != null
          ? context.knowledgePointId
          : draftOrigin
            ? draftOrigin.knowledgePointId
            : null;
      const res = await materialBlocksApi.approveAndInsert(courseId, materialId, {
        inserted_page_id: context.insertedPageId,
        after_page_no: context.afterPageNo,
        title: context.title.trim() || `第 ${context.afterPageNo} 页随堂练习`,
        knowledge_point_id: targetKpId,
        review_page_no: context.reviewPageNo,
        existing_question_ids: context.existingQuestionIds,
        approved_questions: approvedQuestions,
      });
      toast.add({
        title: `已审核通过 ${res.created_questions?.length ?? approvedQuestions.length} 道题并插入练习页`,
        type: "success",
      });
      onApproved(res);
      onOpenChange(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setApproving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!generating && !approving) onOpenChange(next); }}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>AI 随堂生题与教师审核</DialogTitle>
          <DialogDescription>
            先生成内存草稿供您审校与微调；仅在点击「审核通过并插入」后才会入库启用并挂载到本随堂练习页。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3 text-xs">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="ai-inline-kp" className="text-xs">聚焦知识点</Label>
              <SelectField
                id="ai-inline-kp"
                aria-label="聚焦知识点"
                value={kpId}
                disabled={generating || approving || isKpLocked}
                onValueChange={handleKpChange}
                className="h-8 text-xs"
              >
                <option value="none">按指定页码范围生成</option>
                {materialPoints.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {cleanGraphLabel(pt.title)}
                  </option>
                ))}
                {context?.knowledgePointId != null &&
                  !materialPoints.some((pt) => pt.id === context.knowledgePointId) && (
                    <option value={context.knowledgePointId}>
                      {context.knowledgePointTitle
                        ? cleanGraphLabel(context.knowledgePointTitle)
                        : `知识点 #${context.knowledgePointId}`}
                    </option>
                  )}
              </SelectField>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-inline-pages" className="text-xs">参考课件页码</Label>
              <Input
                id="ai-inline-pages"
                aria-invalid={Boolean(parsedPages.error) || undefined}
                className={`h-8 bg-background text-xs ${
                  parsedPages.error ? "border-destructive focus-visible:ring-destructive/30" : ""
                }`}
                disabled={generating || approving}
                placeholder="例如：2, 3 或 2-4"
                value={pageNosText}
                onChange={(e) => setPageNosText(e.target.value)}
              />
              {parsedPages.error && (
                <p role="alert" className="text-[11px] text-destructive">
                  {parsedPages.error}
                </p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-inline-diff" className="text-xs">题目难度</Label>
              <SelectField
                id="ai-inline-diff"
                aria-label="题目难度"
                value={difficulty}
                disabled={generating || approving}
                onValueChange={(v) => setDifficulty(v as AiDraftDifficulty)}
                className="h-8 text-xs"
              >
                {Object.entries(DIFFICULTY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2.5 pt-1">
            {(
              [
                { key: "single", label: "单选" },
                { key: "multiple", label: "多选" },
                { key: "true_false", label: "判断" },
                { key: "fill_blank", label: "填空" },
              ] as const
            ).map((field) => (
              <div key={field.key} className="space-y-1">
                <Label htmlFor={`ai-inline-count-${field.key}`} className="text-[11px] text-muted-foreground">
                  {field.label}
                </Label>
                <Input
                  id={`ai-inline-count-${field.key}`}
                  type="number"
                  min={0}
                  max={maxAllowedNew}
                  disabled={generating || approving}
                  className="h-7 w-16 bg-background text-xs tabular-nums"
                  value={counts[field.key]}
                  onChange={(e) =>
                    setCounts((prev) => ({
                      ...prev,
                      [field.key]: Math.max(0, Math.min(maxAllowedNew, Number(e.target.value) || 0)),
                    }))
                  }
                />
              </div>
            ))}
            <div className="ml-auto flex items-center gap-2">
              <Badge
                variant={requestedTotal < 1 || requestedTotal > maxAllowedNew ? "destructive" : "secondary"}
                className="text-[11px] tabular-nums"
              >
                共 {requestedTotal} / {maxAllowedNew} 题
              </Badge>
              <Button
                type="button"
                size="sm"
                variant={drafts.length > 0 ? "outline" : "default"}
                disabled={
                  generating ||
                  approving ||
                  requestedTotal < 1 ||
                  requestedTotal > maxAllowedNew ||
                  Boolean(parsedPages.error)
                }
                onClick={() => void generateDrafts()}
              >
                <Sparkles /> {generating ? "正在生成草稿…" : drafts.length > 0 ? "重新生成草稿" : "生成随堂题草稿"}
              </Button>
            </div>
          </div>
        </div>

        <ErrorNotice message={error} />

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
          {generating ? (
            <DialogSkeleton rows={3} />
          ) : drafts.length === 0 ? (
            <p className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
              配置知识点、页码与题量后点击「生成随堂题草稿」，生成的草稿将展示在此处供逐题审核与编辑。
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    共生成 {drafts.length} 道待审草稿（已勾选 {selectedDrafts.length} 道）
                    {skipped > 0 ? ` · 已自动过滤 ${skipped} 道不合规草稿` : ""}
                  </span>
                  {draftOrigin && (
                    <span>
                      草稿归属：{originKpLabel}（第 {pageRanges(draftOrigin.pageNos)} 页）
                    </span>
                  )}
                </div>
                {originChanged && (
                  <p className="rounded-md border border-amber-400/70 bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-800 dark:bg-amber-950/20 dark:text-amber-200">
                    上方聚焦知识点已切换；当前待审草稿仍归属于生成时的「{originKpLabel}」，审核提交将按原归属入库。如需按新范围出题，请点击「重新生成草稿」。
                  </p>
                )}
              </div>
              {drafts.map((draft, idx) => {
                const validationError = draft.selected
                  ? (draftValidations.get(draft.temp_id)?.error ?? null)
                  : null;
                return (
                  <div
                    key={draft.temp_id}
                    className={`space-y-2.5 rounded-lg border p-3 text-xs transition-colors ${
                      validationError
                        ? "border-destructive bg-destructive/[0.03]"
                        : draft.selected
                            ? "border-primary/45 bg-background"
                            : "border-border/70 bg-muted/20 opacity-70"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Checkbox
                        aria-label={`勾选草稿题目 ${idx + 1}`}
                        checked={draft.selected}
                        disabled={approving || (!draft.selected && totalAfterInsert >= 5)}
                        onCheckedChange={(v) =>
                          updateDraft(draft.temp_id, (d) => ({ ...d, selected: Boolean(v) }))
                        }
                      />
                      <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                        {objectiveKindLabel(draft.kind)}
                      </Badge>
                      {draft.difficulty && (
                        <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                          {draft.difficulty}
                        </Badge>
                      )}
                      {typeof draft.page_no === "number" && draft.page_no >= 1 && (
                        <Badge variant="outline" className="h-5 px-1.5 text-[10px] tabular-nums">
                          第 {draft.page_no} 页
                        </Badge>
                      )}
                      <Input
                        aria-label={`草稿 ${idx + 1} 标题`}
                        className="h-7 min-w-44 flex-1 text-xs font-medium"
                        value={draft.title}
                        disabled={approving}
                        onChange={(e) =>
                          updateDraft(draft.temp_id, (d) => ({ ...d, title: e.target.value }))
                        }
                      />
                    </div>

                    {validationError && (
                      <p role="alert" className="text-[11px] font-medium text-destructive">
                        {validationError}
                      </p>
                    )}

                    <div className="space-y-1">
                      <Label htmlFor={`draft-prompt-${draft.temp_id}`} className="text-[11px] text-muted-foreground">
                        题干
                      </Label>
                      <Textarea
                        id={`draft-prompt-${draft.temp_id}`}
                        rows={2}
                        className="min-h-0 text-xs leading-relaxed"
                        disabled={approving}
                        value={draft.prompt}
                        onChange={(e) =>
                          updateDraft(draft.temp_id, (d) => ({ ...d, prompt: e.target.value }))
                        }
                      />
                    </div>

                    {(draft.kind === "single_choice" || draft.kind === "multiple_choice") &&
                      draft.options.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] text-muted-foreground">
                            选项与参考答案（勾选正确答案）
                          </span>
                          <div className="space-y-1">
                            {draft.options.map((opt, optIdx) => {
                              const trimmedOpt = opt.trim();
                              const isCorrect =
                                trimmedOpt.length > 0 &&
                                (draft.kind === "single_choice"
                                  ? typeof draft.answer === "string" && draft.answer.trim() === trimmedOpt
                                  : Array.isArray(draft.answer) &&
                                    draft.answer.some((a) => String(a).trim() === trimmedOpt));
                              return (
                                <div key={optIdx} className="flex items-center gap-2">
                                  <Checkbox
                                    aria-label={`草稿 ${idx + 1} 选项 ${optIdx + 1} 设为正确答案`}
                                    checked={isCorrect}
                                    disabled={approving || trimmedOpt.length === 0}
                                    onCheckedChange={(checked) =>
                                      updateDraft(draft.temp_id, (d) => {
                                        if (d.kind === "single_choice") {
                                          return { ...d, answer: checked ? opt : "" };
                                        }
                                        const curr = Array.isArray(d.answer) ? d.answer : [];
                                        const nextAns = checked
                                          ? Array.from(new Set([...curr.filter((a) => a.trim() !== trimmedOpt), opt]))
                                          : curr.filter((a) => a.trim() !== trimmedOpt);
                                        return { ...d, answer: nextAns };
                                      })
                                    }
                                  />
                                  <Input
                                    aria-label={`草稿 ${idx + 1} 选项 ${optIdx + 1}`}
                                    className="h-7 flex-1 text-xs"
                                    disabled={approving}
                                    value={opt}
                                    onChange={(e) => updateOption(draft.temp_id, optIdx, e.target.value)}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                    {draft.kind === "boolean" && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">参考答案：</span>
                        <Button
                          type="button"
                          size="xs"
                          variant={draft.answer === true ? "default" : "outline"}
                          disabled={approving}
                          onClick={() => updateDraft(draft.temp_id, (d) => ({ ...d, answer: true }))}
                        >
                          正确
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant={draft.answer === false ? "default" : "outline"}
                          disabled={approving}
                          onClick={() => updateDraft(draft.temp_id, (d) => ({ ...d, answer: false }))}
                        >
                          错误
                        </Button>
                      </div>
                    )}

                    {draft.kind === "fill" && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor={`draft-ans-${draft.temp_id}`} className="text-[11px] text-muted-foreground">
                            参考答案
                          </Label>
                          <span className="text-[10px] text-muted-foreground">
                            多个同义答案请按每行一个填写
                          </span>
                        </div>
                        <Textarea
                          id={`draft-ans-${draft.temp_id}`}
                          rows={Array.isArray(draft.answer) && draft.answer.length > 1 ? Math.min(4, draft.answer.length) : 2}
                          className="min-h-0 text-xs leading-relaxed"
                          disabled={approving}
                          value={
                            Array.isArray(draft.answer)
                              ? draft.answer.join("\n")
                              : String(draft.answer ?? "")
                          }
                          onChange={(e) => {
                            const rawVal = e.target.value;
                            updateDraft(draft.temp_id, (d) => ({
                              ...d,
                              answer: rawVal.includes("\n") ? rawVal.split(/\r?\n/) : rawVal,
                            }));
                          }}
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <Label htmlFor={`draft-exp-${draft.temp_id}`} className="text-[11px] text-muted-foreground">
                        题目解析
                      </Label>
                      <Textarea
                        id={`draft-exp-${draft.temp_id}`}
                        rows={2}
                        className="min-h-0 text-xs leading-relaxed"
                        disabled={approving}
                        value={draft.explanation}
                        onChange={(e) =>
                          updateDraft(draft.temp_id, (d) => ({ ...d, explanation: e.target.value }))
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={generating || approving} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            disabled={
              generating ||
              approving ||
              selectedDrafts.length === 0 ||
              totalAfterInsert > 5 ||
              invalidSelectedCount > 0
            }
            onClick={() => void approveAndInsert()}
          >
            <Check /> {approving ? "正在入库并插入…" : `审核通过并插入（${selectedDrafts.length}）`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
