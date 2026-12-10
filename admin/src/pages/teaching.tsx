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
import { isStarCoursewareKind } from "@/features/activities/chapter-progression-card";
import {
  computeChapterPrepSummary,
  groupChapterPrepTodos,
  WAITING_DECK_BADGE_LABEL,
  type ChapterPrepSummary,
  type ChapterPrepTodoItem,
} from "@/features/chapter-studio/chapter-prep-summary";
import { api, scoped, errorMessage } from "@/lib/api";
import { courseStudioApi, type CourseVideoItem } from "@/lib/course-studio-api";
import { useResource } from "@/lib/use-resource";
import { useDraft } from "@/lib/drafts";
import { toast } from "@/components/ui/toast";
import type { Chapter, ChapterMaterialTask, Course, Material } from "@/lib/types";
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

type MaterialsPayload =
  | Material[]
  | { items?: Material[]; total?: number; page?: number };

interface PrepExtrasSnapshot {
  key: string;
  loaded: boolean;
  materials: Material[];
  videosByMaterialId: Map<number, CourseVideoItem>;
  materialTasksByChapter: Map<number, ChapterMaterialTask[]>;
}

const EMPTY_RELEASES_MAP = new Map<number, ChapterRelease[]>();

function normalizeMaterials(payload: MaterialsPayload | null | undefined): Material[] {
  const raw = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : [];
  return raw.map((item) => ({
    ...item,
    kind: typeof item.kind === "string" ? item.kind : "",
    chapter_ids: Array.isArray(item.chapter_ids) ? item.chapter_ids : [],
  }));
}

function shortTodoLabel(todo: ChapterPrepTodoItem): string {
  if (todo.key === "decks-missing") return "缺课件";
  if (todo.key === "decks-problem") return "课件异常";
  if (todo.key === "decks-converting") return "课件转换中";
  if (todo.key === "script-waiting-deck" || todo.key.startsWith("script-empty-")) return "未梳理讲稿";
  if (todo.key.startsWith("script-pending-")) return "讲稿待审";
  if (todo.key === "audio-waiting-deck" || todo.key.startsWith("audio-pending-")) return "配音未完";
  if (todo.key === "inserted-waiting-deck" || todo.key.startsWith("inserted-empty-")) return "未配随堂测";
  if (todo.key.startsWith("practice-draft-")) return "练习未发布";
  if (todo.key === "practices-empty") return "缺练习";
  if (todo.key.startsWith("assessment-draft-")) return "测验未发布";
  if (todo.key === "assessment-empty") return "缺测验";
  return todo.text;
}

function formatMissingTodosSummary(todos: ChapterPrepTodoItem[]): string {
  if (todos.length === 0) return "";
  const actionable = todos.filter((t) => !t.requiresDeck);
  const waitingCount = todos.length - actionable.length;
  const source = waitingCount > 0 ? actionable : todos;
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const todo of source) {
    const label = shortTodoLabel(todo);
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

interface ChapterContentReadiness {
  summaryParts: string[];
  prepLoaded: boolean;
  contentPercent: number;
  contentDone: number;
  contentTotal: number;
  contentTodos: ChapterPrepTodoItem[];
  missingShortLabels: string[];
  missingSummary: string;
  isContentReady: boolean;
}

function computeChapterReadiness(
  chapter: Chapter,
  course: Course | null | undefined,
  extras: PrepExtrasSnapshot | null,
): ChapterContentReadiness {
  const chapterActivities = (course?.activities ?? []).filter(
    (a) => a.chapter_id === chapter.id,
  );
  const publishedActivities = chapterActivities.filter((a) => a.published !== false);
  const publishedPractices = publishedActivities.filter((a) => a.kind === "practice");
  const publishedAssessments = publishedActivities.filter((a) => a.kind === "assessment");
  const kpCount = (course?.knowledge_points ?? []).filter(
    (kp) => kp.chapter_id === chapter.id,
  ).length;

  const prepLoaded = Boolean(extras?.loaded);
  const chapterMaterials = prepLoaded
    ? extras!.materials.filter((m) => m.chapter_ids.includes(chapter.id))
    : [];
  const materialTasks = prepLoaded
    ? extras!.materialTasksByChapter.get(chapter.id)
    : undefined;
  const videosMap = prepLoaded ? extras!.videosByMaterialId : undefined;

  const prep: ChapterPrepSummary = computeChapterPrepSummary({
    chapter,
    chapterMaterials,
    materialTasks,
    activities: chapterActivities,
    videosByMaterialId: videosMap,
    activeClassrooms: [],
    releasesByClassroom: EMPTY_RELEASES_MAP,
    releasesLoaded: false,
  });

  // Compute required materials count with exact same rule as chapter-prep-summary
  const decks = chapterMaterials.filter((m) => isStarCoursewareKind(m.kind));
  const hasTasksSnapshot = Array.isArray(materialTasks);
  const requiredMaterials = hasTasksSnapshot
    ? materialTasks
        .filter((item) => isStarCoursewareKind(item.kind))
        .filter((item) => item.task_role === "required").length
    : decks.length;
  const requiredPractices = publishedPractices.filter(
    (item) => item.required !== false,
  ).length;

  const parts: string[] = [];
  if (prep.requiredCount > 0) {
    const breakdown: string[] = [];
    if (requiredMaterials > 0) breakdown.push(`课件 ${requiredMaterials}`);
    if (requiredPractices > 0) breakdown.push(`练习 ${requiredPractices}`);
    parts.push(
      breakdown.length > 0
        ? `必做 ${prep.requiredCount}（${breakdown.join(" · ")}）`
        : `必做 ${prep.requiredCount}`,
    );
  }
  if (prep.optionalCount > 0) parts.push(`选做 ${prep.optionalCount}`);
  if (publishedAssessments.length > 0) {
    parts.push(`测验 ${publishedAssessments.length}`);
  }
  if (chapter.boss_star_threshold != null) {
    parts.push(`门槛 ${chapter.boss_star_threshold}★`);
  } else if (prep.requiredCount > 0) {
    parts.push(`门槛 ${prep.effectiveThreshold}★`);
  }
  if (parts.length === 0 && kpCount > 0) parts.push(`知识点 ${kpCount}`);
  const summaryParts = parts.length > 0 ? parts : ["暂未编排内容"];

  const contentTodos = prep.todos;
  const contentDone = prep.doneCount;
  const contentTotal = prep.totalCount;
  const contentPercent = prep.percent;
  const isContentReady =
    prepLoaded && contentTodos.length === 0 && contentDone === contentTotal;

  const missingShortLabels = contentTodos.map(shortTodoLabel);
  const missingSummary = formatMissingTodosSummary(contentTodos);

  return {
    summaryParts,
    prepLoaded,
    contentPercent,
    contentDone,
    contentTotal,
    contentTodos,
    missingShortLabels,
    missingSummary,
    isContentReady,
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
  const course = useResource<Course>(scoped("/teacher/catalog", courseId)),
    releases = useResource<ChapterRelease[]>(
      `/teacher/classrooms/${classroomId}/releases`,
    );
  const [editing, setEditing] = useState<Chapter | null>(null),
    [confirmingOpen, setConfirmingOpen] = useState<{
      chapter: Chapter;
      readiness: ChapterContentReadiness;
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

  const chapterIdsKey = useMemo(
    () => (course.data?.chapters ?? []).map((ch) => ch.id).join(","),
    [course.data?.chapters],
  );
  const prepScopeKey = `${courseId}:${chapterIdsKey}`;
  const [prepExtras, setPrepExtras] = useState<PrepExtrasSnapshot>({
    key: "",
    loaded: false,
    materials: [],
    videosByMaterialId: new Map(),
    materialTasksByChapter: new Map(),
  });

  useEffect(() => {
    if (!course.data) return;
    const chapterIds = chapterIdsKey
      ? chapterIdsKey
          .split(",")
          .map((v) => Number(v))
          .filter((id) => Number.isFinite(id) && id > 0)
      : [];
    const controller = new AbortController();

    async function loadPrepExtras() {
      const [matRes, videosRes] = await Promise.allSettled([
        api.get<MaterialsPayload>(
          scoped("/teacher/materials", courseId),
          controller.signal,
        ),
        courseStudioApi.listVideos(courseId, controller.signal),
      ]);
      if (controller.signal.aborted) return;

      const materials =
        matRes.status === "fulfilled" ? normalizeMaterials(matRes.value) : [];
      const videosByMaterialId = new Map<number, CourseVideoItem>();
      if (
        videosRes.status === "fulfilled" &&
        Boolean(videosRes.value) &&
        Array.isArray(videosRes.value.items)
      ) {
        for (const item of videosRes.value.items) {
          videosByMaterialId.set(item.material_id, item);
        }
      }

      const materialTasksByChapter = new Map<number, ChapterMaterialTask[]>();
      if (chapterIds.length > 0) {
        let cursor = 0;
        const workerCount = Math.min(4, chapterIds.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < chapterIds.length && !controller.signal.aborted) {
              const chId = chapterIds[cursor];
              cursor += 1;
              try {
                const res = await api.get<{ items?: ChapterMaterialTask[] }>(
                  scoped(`/teacher/chapters/${chId}/material-tasks`, courseId),
                  controller.signal,
                );
                if (!controller.signal.aborted && Array.isArray(res?.items)) {
                  materialTasksByChapter.set(chId, res.items);
                }
              } catch {
                // Fault-tolerant fallback: computeChapterPrepSummary uses decks.length
              }
            }
          }),
        );
      }

      if (controller.signal.aborted) return;
      setPrepExtras({
        key: prepScopeKey,
        loaded: true,
        materials,
        videosByMaterialId,
        materialTasksByChapter,
      });
    }

    void loadPrepExtras();
    return () => controller.abort();
  }, [course.data, courseId, chapterIdsKey, prepScopeKey]);

  const currentExtras = prepExtras.key === prepScopeKey ? prepExtras : null;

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
  const nextOpening = Math.min(...(releases.data ?? [])
    .filter(row => row.status === "published" && row.opens_at)
    .map(row => Date.parse(row.opens_at!))
    .filter(time => time > Date.now()));
  const reload = releases.reload;
  useEffect(() => {
    if (archived || !Number.isFinite(nextOpening)) return;
    const timer = window.setTimeout(reload, Math.min(2_147_483_647, nextOpening - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [archived, nextOpening, reload, releases.data]);
  function edit(chapter: Chapter) {
    if (archived) return;
    const row = releases.data?.find((r) => r.chapter_id === chapter.id);
    const current = row?.opens_at ? isoToLocalDateTime(row.opens_at) : "";
    setEditing(chapter);
    setOpensAt(current);
    setInitialOpensAt(current);
    setError("");
  }
  async function updateRelease(chapter: Chapter, status: ChapterRelease["status"], scheduledTime?: string) {
    if (archived || busy) return;
    setBusy(true);
    setError("");
    try {
      const opens_at = scheduledTime ? localDateTimeToIso(scheduledTime) : null;
      if (opens_at && Date.parse(opens_at) <= Date.now()) throw new Error("请选择将来的开放时间");
      await api.put(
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
      releases.reload();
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
  const releaseByChapter = new Map(releases.data?.map((r) => [r.chapter_id, r]));
  const chapters = (course.data?.chapters ?? []).map((chapter) => {
    const release = releaseByChapter.get(chapter.id);
    const state = chapterReleaseState(release);
    const readiness = computeChapterReadiness(chapter, course.data, currentExtras);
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
    if (course.loading || releases.loading || !hasFocusedRow || !focusedChapterId) return;
    if (scrolledChapterRef.current === focusedChapterId) return;
    const row = focusedRowRef.current;
    if (!row) return;
    scrolledChapterRef.current = focusedChapterId;
    row.scrollIntoView?.({
      block: "center",
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [course.loading, releases.loading, hasFocusedRow, focusedChapterId]);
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
          releases.error ||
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
      {course.loading || releases.loading ? (
        <TableSkeleton rows={4} />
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
                const isIncomplete = readiness.prepLoaded && !readiness.isContentReady;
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
                      {readiness.prepLoaded && (
                        readiness.isContentReady ? (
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
                        )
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
