import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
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
import { toast } from "@/components/ui/toast";
import { QuestionDetail } from "@/features/activities/question-choice";
import { codingTypeLabels, kinds, type CodingType } from "@/features/questions/types";
import { api, errorMessage, scoped } from "@/lib/api";
import {
  courseStudioApi,
  type ActivityAssemblyCategory,
  type ActivityDifficultyFilter,
  type ActivityPreviewQuestion,
} from "@/lib/course-studio-api";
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
  onOpenChange: (open: boolean) => void;
}

function DraftReviewRow({
  courseId,
  item,
  selected,
  busy,
  approving,
  onToggle,
  onApprove,
}: {
  courseId: number;
  item: ActivityPreviewQuestion;
  selected: boolean;
  busy: boolean;
  approving: boolean;
  onToggle: (checked: boolean) => void;
  onApprove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const canApprove = item.can_approve !== false;
  const kindLabel = kinds[item.kind as QuestionKind] ?? item.kind;
  const codingLabel =
    item.kind === "python"
      ? codingTypeLabels[item.coding_type as CodingType] ?? "未分类编程题"
      : "";

  return (
    <li className="rounded-md border p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Checkbox
            aria-label={`选择 ${item.title}`}
            checked={canApprove && selected}
            disabled={busy || !canApprove}
            onCheckedChange={(checked: boolean) => onToggle(checked)}
          />
          <Badge variant="secondary">{kindLabel}</Badge>
          {codingLabel && <Badge variant="outline">{codingLabel}</Badge>}
          <Badge variant="outline">
            {item.difficulty ? `难度：${item.difficulty}` : "难度未标注"}
          </Badge>
          {item.usage === "assessment" && (
            <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800">
              测验专用
            </Badge>
          )}
          {item.usage === "practice" && (
            <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800">
              练习专用
            </Badge>
          )}
          {item.usage === "inserted_page" && (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
              随堂专用
            </Badge>
          )}
          {item.knowledge_point_titles.slice(0, 3).map((kp, kpIdx) => (
            <Badge key={`${item.knowledge_point_ids[kpIdx] ?? kpIdx}-${kp}`} variant="secondary">
              {kp}
            </Badge>
          ))}
          <QuestionUsageBadges source={item} prefix="已用于" compact />
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <ChevronUp /> : <ChevronDown />}
            {expanded ? "收起详情" : "展开详情"}
          </Button>
          {canApprove ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              aria-label={`通过 ${item.title}`}
              className="border-emerald-300 text-emerald-700 hover:bg-emerald-50"
              onClick={onApprove}
            >
              <Check /> {approving ? "处理中" : "通过"}
            </Button>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              需管理员审核
            </Badge>
          )}
        </div>
      </div>
      <p className="font-medium leading-relaxed break-words pl-6">{item.title}</p>
      {!expanded && item.prompt_preview && item.prompt_preview !== item.title && (
        <p className="line-clamp-2 whitespace-pre-line pl-6 text-xs text-muted-foreground">
          {item.prompt_preview}
        </p>
      )}
      {expanded && (
        <div className="pl-6">
          <QuestionDetail courseId={courseId} questionId={item.id} showAnswer />
        </div>
      )}
    </li>
  );
}

function DraftReviewBody({
  courseId,
  chapterId,
  category,
  difficulty,
  knowledgePointIds,
  includeUntagged,
  onApproved,
  onBusyChange,
  onClose,
}: Omit<ActivityDraftReviewDialogProps, "open" | "onOpenChange"> & {
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
}) {
  const [items, setItems] = useState<ActivityPreviewQuestion[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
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
      onBusyChange(false);
    };
  }, [onBusyChange]);

  useEffect(() => {
    onBusyChange(Boolean(approvingId || batchApproving));
  }, [approvingId, batchApproving, onBusyChange]);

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
        setLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(cause));
        setLoading(false);
      });
    return () => controller.abort();
  }, [courseId, chapterId, category, difficulty, includeUntagged, stableKpIds, reloadTick]);

  const busy = Boolean(approvingId || batchApproving);
  const approvableItems = useMemo(
    () => items.filter((item) => item.can_approve !== false),
    [items],
  );
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allSelected =
    approvableItems.length > 0 && approvableItems.every((item) => selectedSet.has(item.id));
  const someSelected = selectedIds.length > 0 && !allSelected;

  function toggleOne(id: string, checked: boolean) {
    setSelectedIds((prev) => {
      if (checked) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((itemId) => itemId !== id);
    });
  }

  function toggleAll(checked: boolean) {
    setSelectedIds(checked ? approvableItems.map((item) => item.id) : []);
  }

  async function approveOne(item: ActivityPreviewQuestion) {
    if (busyRef.current || item.can_approve === false) return;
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
      setTotal((prev) => Math.max(0, prev - 1));
      setApprovedCount((prev) => prev + 1);
      toast.add({ title: `已通过审核：${item.title.slice(0, 24)}`, type: "success" });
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

  async function batchApprove() {
    if (busyRef.current || selectedIds.length === 0) return;
    const targets = approvableItems.filter((item) => selectedSet.has(item.id));
    if (targets.length === 0) return;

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
        setTotal((prev) => Math.max(0, prev - succeededIds.length));
        setApprovedCount((prev) => prev + succeededIds.length);
        onApproved();
      }
      if (failures.length === 0) {
        toast.add({ title: `已批量通过审核 ${succeededIds.length} 道题目`, type: "success" });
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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <ErrorNotice message={error} />
      {loading ? (
        <DialogSkeleton rows={3} />
      ) : items.length === 0 ? (
        approvedCount > 0 && total === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-emerald-200 bg-emerald-50/50 p-8 text-center">
            <CheckCircle2 className="size-8 text-emerald-600" aria-hidden="true" />
            <p className="text-sm font-medium text-emerald-950">本范围待审草稿已全部审核通过</p>
            <p className="text-xs text-muted-foreground">
              本次共通过 {approvedCount} 道题目，活动组卷检测结果已自动刷新。
            </p>
            <Button type="button" size="sm" onClick={onClose}>
              返回活动组卷
            </Button>
          </div>
        ) : approvedCount > 0 && total > 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-md border bg-muted/20 p-8 text-center">
            <p className="text-sm font-medium">本批待审草稿已处理完毕，范围内还有 {total} 道待审草稿</p>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setReloadTick((n) => n + 1)}>
                加载下一批待审草稿
              </Button>
              <Button type="button" size="sm" onClick={onClose}>
                返回活动组卷
              </Button>
            </div>
          </div>
        ) : (
          <Empty title="当前范围暂无待审草稿" />
        )
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/25 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox
                  aria-label="全选本批"
                  checked={allSelected}
                  indeterminate={someSelected}
                  disabled={busy || approvableItems.length === 0}
                  onCheckedChange={(checked: boolean) => toggleAll(checked)}
                />
                <span>全选本批（{approvableItems.length}）</span>
              </label>
              {total > items.length && (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    当前显示 {items.length} 道（单批最多 100 道），共 {total} 道
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setReloadTick((n) => n + 1)}
                  >
                    加载更多
                  </Button>
                </div>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              disabled={selectedIds.length === 0 || busy}
              className="bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => void batchApprove()}
            >
              <CheckCheck />
              {batchApproving ? "正在通过…" : `批量通过所选（${selectedIds.length}）`}
            </Button>
          </div>
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {items.map((item) => (
              <DraftReviewRow
                key={item.id}
                courseId={courseId}
                item={item}
                selected={selectedSet.has(item.id)}
                busy={busy}
                approving={approvingId === item.id}
                onToggle={(checked) => toggleOne(item.id, checked)}
                onApprove={() => void approveOne(item)}
              />
            ))}
          </ul>
        </>
      )}
      {!(items.length === 0 && approvedCount > 0 && total === 0) && (
        <DialogFooter className="shrink-0">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            返回活动组卷
          </Button>
        </DialogFooter>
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
            可展开核对完整题干、参考答案与解析；逐题或批量点击「通过」设为可用后，将自动刷新活动组卷检测结果。
          </DialogDescription>
        </DialogHeader>
        {open && (
          <DraftReviewBody
            courseId={props.courseId}
            chapterId={props.chapterId}
            category={props.category}
            difficulty={props.difficulty}
            knowledgePointIds={props.knowledgePointIds}
            includeUntagged={props.includeUntagged}
            onApproved={props.onApproved}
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
