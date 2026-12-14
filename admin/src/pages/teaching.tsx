import { ListEmpty, Pager } from "@/components/common";
import { ManagementTable } from "@/components/management-table";
import { SelectField } from "@/components/select-field";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Info,
  Pause,
  Presentation,
  Unlock,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  PageHeader,
  ErrorNotice,
  TableSearch,
} from "@/components/common";
import { TableSkeleton } from "@/components/skeletons";
import {
  groupChapterPrepTodos,
  WAITING_DECK_BADGE_LABEL,
  type ChapterPrepTodoItem,
} from "@/features/chapter-studio/chapter-prep-summary";
import { api, errorMessage } from "@/lib/api";
import type { ChapterReadiness, PreparationSummary } from "@/lib/preparation";
import { useResource } from "@/lib/use-resource";
import { useDraft } from "@/lib/drafts";
import { toast } from "@/components/ui/toast";
import { formatTimestamp, isoToLocalDateTime, localDateTimeToIso, TIME_ZONE } from "@/lib/time";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";

export { StudentRecordSheet as RecordViewer } from "@/features/analytics/student-record-sheet";

const date = formatTimestamp;
const releaseLabels = {
  unpublished: "未开放",
  paused: "已暂停",
  scheduled: "定时开放",
  published: "已开放",
};

interface TeachingChapter extends ChapterReadiness {
  boss_star_threshold: number | null;
  required_material_count: number;
  optional_material_count: number;
  required_practice_count: number;
  optional_practice_count: number;
  assessment_count: number;
  knowledge_point_count: number;
  todo_items: {
    label: string;
    material_id: number | null;
    material_title: string | null;
    requires_deck: boolean;
  }[];
}

interface TeachingSummary extends PreparationSummary {
  chapters: TeachingChapter[];
}

const todoText: Record<string, string> = {
  缺课件: "尚未导入本章 PPT / PDF 课件",
  课件异常: "本章有课件缺失或转换失败",
  课件转换中: "本章有课件正在转换",
  未梳理讲稿: "尚未一键梳理讲稿",
  讲稿待审: "讲稿待审校",
  配音未完: "尚未生成配音或部分页面缺少配音",
  未配随堂测: "尚未配置随堂测试",
  练习未发布: "本章练习尚未发布",
  缺练习: "本章尚未创建练习",
  测验未发布: "本章测验尚未发布",
  缺测验: "本章尚未创建测验",
};

function formatMissingTodosSummary(todos: TeachingChapter["todo_items"]): string {
  if (todos.length === 0) return "";
  const actionable = todos.filter((t) => !t.requires_deck);
  const waitingCount = todos.length - actionable.length;
  const source = waitingCount > 0 ? actionable : todos;
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const todo of source) {
    const label = todo.label;
    const prev = counts.get(label) ?? 0;
    if (prev === 0) order.push(label);
    counts.set(label, prev + 1);
  }
  const grouped = order.map((label) => {
    const count = counts.get(label) ?? 1;
    return count > 1 ? `${label}×${count}` : label;
  });
  if (waitingCount > 0) {
    const waitingText = `${waitingCount} 项${WAITING_DECK_BADGE_LABEL}`;
    if (grouped.length === 0) return waitingText;
    const head =
      grouped.length > 3 ? `${grouped.slice(0, 3).join("、")} 等` : grouped.join("、");
    return `${head}（另 ${waitingText}）`;
  }
  if (grouped.length > 3) {
    return `${grouped.slice(0, 3).join("、")} 等 ${todos.length} 项`;
  }
  if (grouped.length < todos.length) {
    return `${grouped.join("、")}（共 ${todos.length} 项）`;
  }
  return grouped.join("、");
}

function formatTimeZoneLabel(timeZone: string): string {
  if (timeZone === "Asia/Shanghai") return "北京时间（UTC+8）";
  return timeZone;
}

function computeChapterReadiness(chapter: TeachingChapter) {
  const required = chapter.required_material_count + chapter.required_practice_count;
  const optional = chapter.optional_material_count + chapter.optional_practice_count;
  const summaryParts: string[] = [];
  if (required) {
    const breakdown: string[] = [];
    if (chapter.required_material_count) breakdown.push(`课件 ${chapter.required_material_count}`);
    if (chapter.required_practice_count) breakdown.push(`练习 ${chapter.required_practice_count}`);
    summaryParts.push(`必做 ${required}（${breakdown.join(" · ")}）`);
  }
  if (optional) summaryParts.push(`选做 ${optional}`);
  if (chapter.assessment_count) summaryParts.push(`测验 ${chapter.assessment_count}`);
  if (required || chapter.boss_star_threshold != null) {
    summaryParts.push(`门槛 ${chapter.boss_star_threshold ?? 2 * required}★`);
  }
  if (!summaryParts.length) {
    summaryParts.push(chapter.knowledge_point_count ? `知识点 ${chapter.knowledge_point_count}` : "暂未编排内容");
  }
  const contentTodos = chapter.todo_items.map<ChapterPrepTodoItem>((todo, index) => {
    const shortText = todo.requires_deck && todo.label === "配音未完"
      ? "尚未生成逐页配音" : todoText[todo.label] ?? todo.label;
    return {
      key: `${chapter.id}-${index}`,
      stage: 1,
      level: "warn",
      text: todo.material_title ? `「${todo.material_title}」${shortText}` : shortText,
      shortText,
      sub: "",
      materialId: todo.material_id ?? undefined,
      materialTitle: todo.material_title ?? undefined,
      requiresDeck: todo.requires_deck,
    };
  });
  const contentTotal = Object.keys(chapter.checks).length;
  return {
    summaryParts,
    contentPercent: chapter.percent,
    contentDone: chapter.done_count,
    contentTotal,
    contentTodos,
    missingSummary: formatMissingTodosSummary(chapter.todo_items),
    isContentReady: !chapter.todo_count && chapter.done_count === contentTotal,
  };
}

function parseFocusedChapter() {
  const value = Number(new URLSearchParams(location.search).get("chapter"));
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function Teaching({
  classroomId,
  courseId,
  archived = false,
  embedded = false,
}: {
  classroomId: number;
  courseId: number;
  archived?: boolean;
  embedded?: boolean;
}) {
  const course = useResource<TeachingSummary>(`/teacher/courses/${courseId}/preparation-summary?view=teaching`);
  // The course summary only includes active classes. Archived schedules remain read-only.
  const history = useResource<ChapterRelease[]>(archived ? `/teacher/classrooms/${classroomId}/releases` : null);
  const [changes, setChanges] = useState<Map<number, ChapterRelease>>(new Map());
  const initialReleases = archived ? history.data : course.data?.releases_by_classroom?.[classroomId];
  const releaseByChapter = useMemo(() => {
    const result = new Map(initialReleases?.map((r) => [r.chapter_id, r]));
    for (const [id, release] of changes) result.set(id, release);
    return result;
  }, [initialReleases, changes]);
  const [editing, setEditing] = useState<TeachingChapter | null>(null),
    [confirmingOpen, setConfirmingOpen] = useState<{
      chapter: TeachingChapter;
      readiness: ReturnType<typeof computeChapterReadiness>;
    } | null>(null),
    [opensAt, setOpensAt] = useState(""),
    [initialOpensAt, setInitialOpensAt] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [releaseQuery, setReleaseQuery] = useState(""),
    [releaseFilter, setReleaseFilter] = useState("all"),
    [focusedChapterId, setFocusedChapterId] = useState<number | null>(parseFocusedChapter),
    [manualPage, setManualPage] = useState<number | null>(null),
    [size, setSize] = useState(DEFAULT_PAGE_SIZE);
  const focusedRowRef = useRef<HTMLTableRowElement | null>(null);
  const scrolledChapterRef = useRef<number | null>(null);


  useEffect(() => {
    const syncFocusedChapter = () => {
      setFocusedChapterId(parseFocusedChapter());
      setManualPage(null);
      scrolledChapterRef.current = null;
    };
    window.addEventListener("popstate", syncFocusedChapter);
    return () => window.removeEventListener("popstate", syncFocusedChapter);
  }, []);
  const scheduleChanged = Boolean(opensAt) && opensAt !== initialOpensAt;
  useDraft(!archived && !!editing && opensAt !== initialOpensAt);
  const nextOpening = Math.min(...Array.from(releaseByChapter.values())
    .filter(row => row.status === "published" && row.opens_at)
    .map(row => Date.parse(row.opens_at!))
    .filter(time => time > Date.now()));
  const [clock, updateClock] = useState(0);
  useEffect(() => {
    if (archived || !Number.isFinite(nextOpening)) return;
    const timer = window.setTimeout(() => updateClock((tick) => tick + 1),
      Math.min(2_147_483_647, Math.max(1, nextOpening - Date.now() + 1)));
    return () => window.clearTimeout(timer);
  }, [archived, nextOpening, clock]);
  function edit(chapter: TeachingChapter) {
    if (archived) return;
    const row = releaseByChapter.get(chapter.id);
    const current = row?.opens_at ? isoToLocalDateTime(row.opens_at) : "";
    setEditing(chapter);
    setOpensAt(current);
    setInitialOpensAt(current);
    setError("");
  }
  async function updateRelease(chapter: TeachingChapter, status: ChapterRelease["status"], scheduledTime?: string) {
    if (archived || busy) return;
    setBusy(true);
    setError("");
    try {
      const opens_at = scheduledTime ? localDateTimeToIso(scheduledTime) : null;
      if (opens_at && Date.parse(opens_at) <= Date.now()) throw new Error("请选择将来的开放时间");
      const release = await api.put<ChapterRelease>(
        `/teacher/classrooms/${classroomId}/releases/${chapter.id}`,
        {
          status,
          opens_at,
        },
      );
      setEditing(null);
      setConfirmingOpen(null);
      setInitialOpensAt("");
      toast.add({ title: "章节安排已保存", type: "success" });
      setChanges((previous) => new Map(previous).set(chapter.id, release));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function schedule(e: FormEvent) {
    e.preventDefault();
    if (editing && scheduleChanged) void updateRelease(editing, "published", opensAt);
  }
  const chapters = (course.data?.chapters ?? []).map((chapter) => {
    const release = releaseByChapter.get(chapter.id);
    const state = chapterReleaseState(release);
    const readiness = computeChapterReadiness(chapter);
    return { chapter, release, state, readiness } as const;
  }).filter(({ chapter, state }) =>
    embedded
      ? true
      : chapter.title.toLowerCase().includes(releaseQuery.trim().toLowerCase()) &&
        (releaseFilter === "all" || releaseFilter === state),
  );
  const isUnfiltered = embedded || (!releaseQuery.trim() && releaseFilter === "all");
  const focusedIndex = focusedChapterId !== null && isUnfiltered
    ? chapters.findIndex(({ chapter }) => chapter.id === focusedChapterId)
    : -1;
  const totalPages = Math.max(1, Math.ceil(chapters.length / size));
  const autoPage = focusedIndex >= 0 ? Math.floor(focusedIndex / size) + 1 : 1;
  const currentPage = Math.min(manualPage ?? autoPage, totalPages);
  const visibleChapters = embedded
    ? chapters
    : chapters.slice((currentPage - 1) * size, currentPage * size);
  const hasFocusedRow = focusedChapterId !== null && visibleChapters.some(({ chapter }) => chapter.id === focusedChapterId);
  useEffect(() => {
    if (course.loading || history.loading || !hasFocusedRow || !focusedChapterId) return;
    if (scrolledChapterRef.current === focusedChapterId) return;
    const row = focusedRowRef.current;
    if (!row) return;
    scrolledChapterRef.current = focusedChapterId;
    row.scrollIntoView?.({
      block: "center",
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [course.loading, history.loading, hasFocusedRow, focusedChapterId]);
  return (
    <>
      {!embedded && (
        <PageHeader
          title="章节安排"
        />
      )}
      {archived && !embedded && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
        >
          <Badge variant="secondary" className="gap-1">
            <Archive className="size-3" aria-hidden="true" />
            已归档班级
          </Badge>
          <span>当前班级已归档，章节开放记录仅供只读查看，不可调整开放状态。</span>
        </div>
      )}
      <Alert variant="info" role="note" className="mb-4">
        <Info className="size-4" aria-hidden="true" />
        <AlertTitle>顺序解锁说明</AlertTitle>
        <AlertDescription className="text-blue-900/80 dark:text-blue-200/80">
          首章开放后，学生按章序依次进入已开放章节；达到本章星级门槛解锁测验，测验完成后自动开放进入下一已开放章节。暂停某章会立即拦截新访问，但完整保留历史记录。
        </AlertDescription>
      </Alert>
      <ErrorNotice
        message={
          course.error ||
          history.error ||
          (!editing && !confirmingOpen ? error : "")
        }
      />
      {!embedded && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <TableSearch
            label="搜索章节"
            placeholder="搜索章节名称"
            value={releaseQuery}
            onValueChange={(value) => {
              setReleaseQuery(value);
              setManualPage(1);
            }}
          />
          <SelectField
            aria-label="章节开放状态"
            value={releaseFilter}
            onValueChange={(value) => {
              setReleaseFilter(value);
              setManualPage(1);
            }}
          >
            <option value="all">全部开放状态</option>
            {Object.entries(releaseLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </SelectField>
          <span id="teaching-columns-0" className="ml-auto" />
        </div>
      )}
      {course.loading || history.loading ? (
        <TableSkeleton rows={4} />
      ) : course.error || history.error || !initialReleases ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          暂时无法读取章节安排
          <Button size="sm" variant="outline" onClick={() => {
            setChanges(new Map());
            course.reload();
            if (archived) history.reload();
          }}>重试</Button>
        </div>
      ) : !chapters.length ? (
        <div className="surface">
          <ListEmpty
            title="还没有章节"
            description="可在「备课与章节」中添加章节。"
            filtered={!embedded && (Boolean(releaseQuery.trim()) || releaseFilter !== "all")}
            reset={() => {
              setReleaseQuery("");
              setReleaseFilter("all");
              setManualPage(1);
            }}
          />
        </div>
      ) : (
        <>
          <ManagementTable
            toolsId={embedded ? undefined : "teaching-columns-0"}
            columnTools={!embedded}
            key={`${embedded ? "embedded" : "standalone"}:${releaseQuery}:${releaseFilter}:${archived ? "archived" : "active"}`}
            pageSize={
              embedded
                ? undefined
                : { value: size, total: chapters.length, change: (next) => { setSize(next); setManualPage(1); } }
            }
          >
            <TableHeader>
              <TableRow>
                <TableHead className="w-[26%] max-w-[210px]">章节</TableHead>
                <TableHead className="min-w-[220px]">内容摘要</TableHead>
                <TableHead className="whitespace-nowrap">本班开放状态</TableHead>
                <TableHead className="text-right whitespace-nowrap">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleChapters.map(({ chapter: c, release: r, state, readiness }) => {
                const isFocused = focusedChapterId === c.id;
                const isIncomplete = !readiness.isContentReady;
                return (
                  <TableRow
                    key={c.id}
                    ref={isFocused ? focusedRowRef : undefined}
                    data-state={isFocused ? "selected" : undefined}
                    data-focused={isFocused ? "true" : undefined}
                    className={isFocused ? "bg-accent/60" : undefined}
                  >
                    <TableCell
                      className={
                        isFocused
                          ? "w-[26%] max-w-[210px] border-l-2 border-l-primary whitespace-normal font-medium"
                          : "w-[26%] max-w-[210px] whitespace-normal font-medium"
                      }
                    >
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className="line-clamp-2 break-words" title={c.title}>
                          {c.title}
                        </span>
                        {isFocused && <Badge variant="info">当前定位</Badge>}
                      </span>
                    </TableCell>
                    <TableCell className="min-w-[220px] max-w-md whitespace-normal">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                        {readiness.summaryParts.map((part) => (
                          <span key={part} className="whitespace-nowrap">
                            {part}
                          </span>
                        ))}
                      </div>
                      {readiness.isContentReady ? (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                            <span>
                              备课已就绪（{readiness.contentDone}/{readiness.contentTotal} 类准备）
                            </span>
                          </div>
                        ) : (
                          <div
                            className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-amber-700 dark:text-amber-400"
                            title={readiness.contentTodos.map((t) => t.text).join("；")}
                          >
                            <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              <span>
                                备课 {readiness.contentPercent}%（{readiness.contentDone}/
                                {readiness.contentTotal} 类准备）· {readiness.contentTodos.length}{" "}
                                项待办
                              </span>
                            </span>
                            {readiness.missingSummary && (
                              <span>待补：{readiness.missingSummary}</span>
                            )}
                          </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {state === "published" ? (
                        <Badge variant="success">{releaseLabels.published}</Badge>
                      ) : state === "scheduled" ? (
                        <Badge variant="info">
                          {releaseLabels.scheduled}
                          {r?.opens_at ? ` · ${date(r.opens_at)}` : ""}
                        </Badge>
                      ) : state === "paused" ? (
                        <Badge variant="destructive">{releaseLabels.paused}</Badge>
                      ) : (
                        <Badge variant="secondary">{releaseLabels.unpublished}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {archived ? (
                        <span className="text-xs text-muted-foreground">只读</span>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {state === "published" ? (
                            <Button
                              variant="destructive"
                              size="xs"
                              disabled={busy}
                              onClick={() => void updateRelease(c, "paused")}
                            >
                              <Pause />
                              暂停开放
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant={isIncomplete ? "outline" : "default"}
                                size="xs"
                                disabled={busy}
                                title={
                                  isIncomplete
                                    ? "本章尚有未备齐内容，点击将核对缺项后确认开放"
                                    : undefined
                                }
                                onClick={() => {
                                  if (isIncomplete) {
                                    setError("");
                                    setConfirmingOpen({ chapter: c, readiness });
                                  } else {
                                    void updateRelease(c, "published");
                                  }
                                }}
                              >
                                <Unlock />
                                立即开放
                              </Button>
                              <Button
                                variant="outline"
                                size="xs"
                                disabled={busy}
                                onClick={() => edit(c)}
                              >
                                <CalendarClock />
                                设置定时
                              </Button>
                            </>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </ManagementTable>
          {!embedded && (
            <Pager
              page={currentPage}
              size={size}
              total={chapters.length}
              onPage={setManualPage}
              onSize={(next) => {
                setSize(next);
                setManualPage(1);
              }}
            />
          )}
        </>
      )}
      {!archived && (
        <Dialog
          open={!!confirmingOpen}
          onOpenChange={(v) => {
            if (!v && !busy) setConfirmingOpen(null);
          }}
        >
          <DialogContent showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                确认提前开放本章？
              </DialogTitle>
              <DialogDescription>
                「{confirmingOpen?.chapter.title}」当前备课完成度{" "}
                {confirmingOpen?.readiness.contentPercent ?? 0}%（已完成{" "}
                {confirmingOpen?.readiness.contentDone ?? 0}/
                {confirmingOpen?.readiness.contentTotal ?? 0} 类准备），仍有{" "}
                {confirmingOpen?.readiness.contentTodos.length ?? 0} 项待办未完成。立即开放后，本班学生即可进入本章学习。
              </DialogDescription>
            </DialogHeader>
            <ErrorNotice message={error} />
            {confirmingOpen && confirmingOpen.readiness.contentTodos.length > 0 && (
              <ul className="max-h-60 space-y-2 overflow-y-auto rounded-lg border border-amber-200/80 bg-amber-50/50 p-3 text-xs dark:border-amber-900/60 dark:bg-amber-950/20">
                {groupChapterPrepTodos(confirmingOpen.readiness.contentTodos).map((entry) => {
                  if (entry.kind === "deck_group") {
                    return (
                      <li
                        key={entry.key}
                        data-prep-group="deck"
                        className="space-y-1 rounded-md border border-amber-200/70 bg-background/70 p-2 dark:border-amber-900/50 dark:bg-background/30"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-amber-950 dark:text-amber-100">
                          <Presentation
                            className="size-3.5 shrink-0 text-amber-700 dark:text-amber-400"
                            aria-hidden="true"
                          />
                          <span className="truncate">{entry.materialTitle}</span>
                          <Badge
                            variant="secondary"
                            className="h-4.5 px-1.5 text-[10px] font-normal tabular-nums"
                          >
                            {entry.items.length} 项待办
                          </Badge>
                        </div>
                        <ul className="space-y-1 border-l border-amber-300/70 pl-2.5 dark:border-amber-800/60">
                          {entry.items.map((todo) => (
                            <li key={todo.key} className="space-y-0.5">
                              <div className="font-medium text-amber-950 dark:text-amber-100">
                                · {todo.shortText ?? todo.text}
                              </div>
                              {todo.sub && (
                                <div className="pl-2.5 text-muted-foreground">{todo.sub}</div>
                              )}
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  }
                  if (entry.kind === "waiting_deck_group") {
                    return (
                      <li
                        key={entry.key}
                        data-prep-group="waiting-deck"
                        className="space-y-1 rounded-md border border-border/70 bg-muted/40 p-2"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] font-medium">
                            {entry.badgeLabel}
                          </Badge>
                          <span className="text-[11px] text-muted-foreground">
                            导入课件后可处理以下 {entry.items.length} 项
                          </span>
                        </div>
                        <ul className="space-y-0.5 pl-1">
                          {entry.items.map((todo) => (
                            <li key={todo.key} className="text-[11px] text-foreground/85">
                              · {todo.shortText ?? todo.text}
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  }
                  const todo = entry.item;
                  return (
                    <li key={todo.key} className="space-y-0.5">
                      <div className="font-medium text-amber-950 dark:text-amber-100">
                        · {todo.text}
                      </div>
                      {todo.sub && (
                        <div className="pl-2.5 text-muted-foreground">{todo.sub}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmingOpen(null)}
              >
                <X aria-hidden="true" />
                取消
              </Button>
              <Button
                type="button"
                disabled={busy || !confirmingOpen}
                onClick={() => {
                  if (confirmingOpen) {
                    void updateRelease(confirmingOpen.chapter, "published");
                  }
                }}
              >
                <Unlock aria-hidden="true" />
                {busy ? "开放中…" : "仍然立即开放"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {!archived && (
        <Dialog
          open={!!editing}
          onOpenChange={(v) => {
            if (!v && !busy) {
              setEditing(null);
              setInitialOpensAt("");
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>设置定时开放</DialogTitle>
              <DialogDescription>
                {editing?.title} · {formatTimeZoneLabel(TIME_ZONE)}
              </DialogDescription>
            </DialogHeader>
            <form inert={busy} aria-busy={busy} onSubmit={schedule}>
              <ErrorNotice message={error} />
              <div className="field">
                <Label htmlFor="release-time">开放时间</Label>
                <Input
                  id="release-time"
                  type="datetime-local"
                  required
                  value={opensAt}
                  onChange={(e) => setOpensAt(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setEditing(null);
                    setInitialOpensAt("");
                  }}
                >
                  <X />
                  取消
                </Button>
                <Button type="submit" disabled={busy || !scheduleChanged}>
                  <CalendarClock />
                  {busy ? "保存中…" : "保存安排"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
