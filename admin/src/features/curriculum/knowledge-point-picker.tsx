import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ErrorNotice, Loading } from "@/components/common";
import { api, errorMessage, scoped } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import type { Chapter, Point } from "@/lib/types";
import { Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const MAX_SELECTED_POINTS = 65;

interface KnowledgePointPageResponse {
  items: Point[];
  page: number;
  total: number;
}

export function KnowledgePointPicker({
  chapters,
  points = [],
  courseId,
  selected,
  initialChapterId,
  chapterSelection,
  onChange,
}: {
  chapters: Chapter[];
  points?: Point[];
  courseId?: number;
  selected: number[];
  initialChapterId: number;
  chapterSelection?: { ids: number[]; change: (ids: number[]) => void };
  onChange: (ids: number[]) => void;
}) {
  const id = useId();
  const [focused, setFocused] = useState(initialChapterId);
  const [search, setSearch] = useState("");
  const chapterId = chapters.some((c) => c.id === focused) ? focused : initialChapterId;
  const remote = courseId !== undefined;

  const [remotePoints, setRemotePoints] = useState<Point[]>([]);
  const [remoteTotal, setRemoteTotal] = useState(0);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState("");

  useEffect(() => {
    if (!remote || !chapterId) {
      setRemotePoints([]);
      setRemoteTotal(0);
      setRemoteLoading(false);
      setRemoteError("");
      return;
    }
    const controller = new AbortController();
    setRemotePoints([]);
    setRemoteTotal(0);
    setRemoteLoading(true);
    setRemoteError("");

    void (async () => {
      try {
        const collected: Point[] = [];
        const seen = new Set<number>();
        let pageNum = 1;
        let reportedTotal = 0;
        while (pageNum <= MAX_PAGES) {
          const qs = new URLSearchParams({
            page: String(pageNum),
            size: String(PAGE_SIZE),
            chapter_id: String(chapterId),
          });
          const res = await api.get<KnowledgePointPageResponse>(
            scoped(`/teacher/knowledge-points?${qs.toString()}`, courseId),
            controller.signal,
          );
          if (controller.signal.aborted) return;
          const pageItems = Array.isArray(res?.items) ? res.items : [];
          const total = typeof res?.total === "number" ? res.total : pageItems.length;
          if (pageNum === 1) reportedTotal = total;
          let added = 0;
          for (const item of pageItems) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              collected.push(item);
              added += 1;
            }
          }
          if (pageItems.length === 0 || collected.length >= total || added === 0) {
            break;
          }
          pageNum += 1;
        }
        if (!controller.signal.aborted) {
          setRemotePoints(collected);
          setRemoteTotal(Math.max(collected.length, reportedTotal));
          setRemoteLoading(false);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setRemotePoints([]);
          setRemoteTotal(0);
          setRemoteError(errorMessage(cause));
          setRemoteLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [remote, courseId, chapterId]);

  const selectedIds = useMemo(() => [...new Set(selected)], [selected]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const params = new URLSearchParams(selectedIds.map((key) => ["ids", String(key)]));
  const labels = useResource<Pick<Point, "id" | "chapter_id" | "title">[]>(
    remote && selectedIds.length
      ? scoped("/teacher/knowledge-point-labels?" + params, courseId)
      : null,
  );
  const uniquePoints = useMemo(
    () => new Map([...points, ...remotePoints, ...(labels.data ?? [])].map((point) => [point.id, point])),
    [points, remotePoints, labels.data],
  );
  const groups = useMemo(
    () => [...chapters].sort((a, b) => a.order_index - b.order_index),
    [chapters],
  );
  const chapterPoints = useMemo(
    () =>
      remote
        ? remotePoints
        : [...uniquePoints.values()].filter((point) => point.chapter_id === chapterId),
    [remote, remotePoints, uniquePoints, chapterId],
  );
  const chapterTotal = remote ? Math.max(remoteTotal, chapterPoints.length) : chapterPoints.length;
  const selectedInChapter = useMemo(
    () => chapterPoints.filter((point) => selectedSet.has(point.id)).length,
    [chapterPoints, selectedSet],
  );
  const otherSelectedCount = Math.max(0, selectedIds.length - selectedInChapter);
  const selectionSummary = useMemo(() => {
    const capNote =
      selectedIds.length >= MAX_SELECTED_POINTS ? `（已达上限 ${MAX_SELECTED_POINTS} 项）` : "";
    if ((remote && remoteLoading) || chapterTotal === 0) {
      return `已选 ${selectedIds.length} 项${capNote}`;
    }
    if (otherSelectedCount > 0) {
      return `已选 ${selectedIds.length} 项（本章 ${selectedInChapter} / ${chapterTotal}）${capNote}`;
    }
    return `已选 ${selectedInChapter} / ${chapterTotal}${capNote}`;
  }, [chapterTotal, otherSelectedCount, remote, remoteLoading, selectedIds.length, selectedInChapter]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const matched = term
      ? chapterPoints.filter((point) => point.title.toLowerCase().includes(term))
      : chapterPoints;
    return [...matched].sort(
      (a, b) => Number(selectedSet.has(b.id)) - Number(selectedSet.has(a.id)),
    );
  }, [chapterPoints, search, selectedSet]);

  const pointsViewportRef = useRef<HTMLDivElement>(null);
  const chapterSelectionKey = chapterSelection?.ids.join(",") ?? "";
  const chaptersKey = chapters.map((c) => c.id).join(",");

  useLayoutEffect(() => {
    const viewport = pointsViewportRef.current;
    if (viewport) {
      viewport.scrollTop = 0;
    }
  }, [search, chapterId, chapterSelectionKey, chaptersKey]);

  function focusChapter(next: number) {
    setFocused(next);
    setSearch("");
    if (pointsViewportRef.current) {
      pointsViewportRef.current.scrollTop = 0;
    }
  }

  return (
    <fieldset className="field">
      <legend>关联知识点</legend>
      <ErrorNotice message={remoteError || labels.error} />
      <div className="editor-columns knowledge-columns">
        <ScrollArea label="章节">
          <div className="knowledge-rows">
            {groups.map((c) => (
              <div key={c.id} className="flex items-center gap-2">
                {chapterSelection && (
                  <Checkbox
                    aria-label={`关联${c.title}`}
                    checked={chapterSelection.ids.includes(c.id)}
                    disabled={remote && selectedIds.length > 0 && (!labels.data || labels.loading)}
                    onCheckedChange={(checked) => {
                      chapterSelection.change(
                        checked
                          ? [...chapterSelection.ids, c.id]
                          : chapterSelection.ids.filter((key) => key !== c.id),
                      );
                      if (!checked) {
                        onChange(
                          selectedIds.filter((key) => uniquePoints.get(key)?.chapter_id !== c.id),
                        );
                      }
                      focusChapter(c.id);
                    }}
                  />
                )}
                <button
                  type="button"
                  className="editor-list-item"
                  aria-pressed={c.id === chapterId}
                  onClick={() => focusChapter(c.id)}
                >
                  {c.title}
                </button>
              </div>
            ))}
          </div>
        </ScrollArea>
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border bg-background">
          <div className="flex shrink-0 items-center gap-1.5 border-b bg-muted/20 px-2 py-1">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              aria-label="搜索知识点"
              placeholder="搜索本章知识点…"
              className="h-7 border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="清空知识点搜索"
                className="size-5 shrink-0"
                onClick={() => setSearch("")}
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            )}
            {!remoteLoading && chapterPoints.length > 0 && (
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {search.trim() ? `${visible.length}/${chapterPoints.length}` : `${chapterPoints.length} 项`}
              </span>
            )}
          </div>
          <ScrollAreaPrimitive.Root
            key={chapterId}
            className="relative min-h-0 min-w-0 flex-1 rounded-none border-0"
          >
            <ScrollAreaPrimitive.Viewport
              ref={pointsViewportRef}
              role="region"
              aria-label="知识点"
              className="size-full rounded-[inherit] focus-visible:outline-2 focus-visible:outline-ring"
            >
              {remote && remoteLoading ? (
                <div className="p-2">
                  <Loading />
                </div>
              ) : visible.length ? (
                <div className="knowledge-rows" role="group" aria-label="当前章节知识点">
                  {visible.map((point) => {
                    const checked = selectedSet.has(point.id);
                    return (
                      <Label
                        key={point.id}
                        htmlFor={`${id}-point-${point.id}`}
                        className={
                          checked
                            ? "min-h-10 cursor-pointer rounded-sm bg-primary/5 px-2 font-medium hover:bg-primary/10"
                            : "min-h-10 cursor-pointer rounded-sm px-2 hover:bg-muted"
                        }
                      >
                        <Checkbox
                          id={`${id}-point-${point.id}`}
                          checked={checked}
                          disabled={!checked && selectedIds.length >= MAX_SELECTED_POINTS}
                          onCheckedChange={(nextChecked) => {
                            if (
                              nextChecked
                              && chapterSelection
                              && !chapterSelection.ids.includes(point.chapter_id)
                            ) {
                              chapterSelection.change([...chapterSelection.ids, point.chapter_id]);
                            }
                            onChange(
                              nextChecked
                                ? [...new Set([...selectedIds, point.id])]
                                : selectedIds.filter((key) => key !== point.id),
                            );
                          }}
                        />
                        <span className="min-w-0 break-words">{point.title}</span>
                      </Label>
                    );
                  })}
                </div>
              ) : chapterPoints.length > 0 ? (
                <p className="hint p-3">未找到匹配的知识点，可清空搜索词重试。</p>
              ) : (
                <p className="hint p-3">本章暂无知识点，可选择其他章节。</p>
              )}
            </ScrollAreaPrimitive.Viewport>
            <ScrollAreaPrimitive.Scrollbar className="absolute inset-y-1 right-0 flex w-3 touch-none justify-center px-1 opacity-0 transition-opacity data-hovering:opacity-100 data-scrolling:opacity-100">
              <ScrollAreaPrimitive.Thumb className="w-full rounded-full bg-muted-foreground/45" />
            </ScrollAreaPrimitive.Scrollbar>
          </ScrollAreaPrimitive.Root>
        </div>
      </div>
      <div className="space-y-2" role="group" aria-label="已选知识点">
        <p className="text-sm tabular-nums text-muted-foreground">
          {selectionSummary}
        </p>
        <div className="flex flex-wrap gap-2">
          {selectedIds.map((key) => {
            const point = uniquePoints.get(key);
            const chapter = groups.find(
              (item) => item.id === point?.chapter_id,
            );
            return (
              <span
                key={key}
                className="inline-flex max-w-full items-center gap-1 rounded-md border bg-background pl-2 text-sm"
              >
                <span className="break-words">
                  {point?.title ?? "知识点已不可用"}
                  {chapter ? (
                    <span className="ml-1 text-xs text-muted-foreground">
                      · {chapter.title}
                    </span>
                  ) : null}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`移除${point?.title ?? "不可用知识点"}`}
                  onClick={() =>
                    onChange(selectedIds.filter((value) => value !== key))
                  }
                >
                  <X />
                </Button>
              </span>
            );
          })}
        </div>
      </div>
    </fieldset>
  );
}
