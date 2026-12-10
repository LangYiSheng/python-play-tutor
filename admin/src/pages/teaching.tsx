import { ListEmpty, Pager } from "@/components/common";
import { ManagementTable } from "@/components/management-table";
import { SelectField } from "@/components/select-field";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, CalendarClock, Pause, Send } from "lucide-react";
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
import { api, scoped, errorMessage } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { useDraft } from "@/lib/drafts";
import { toast } from "@/components/ui/toast";
import type { Chapter, Course } from "@/lib/types";
import { formatTimestamp, isoToLocalDateTime, localDateTimeToIso, TIME_ZONE } from "@/lib/time";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";

export { StudentRecordSheet as RecordViewer } from "@/features/analytics/student-record-sheet";

const date = formatTimestamp;
const releaseLabels = {
  unpublished: "未发布",
  paused: "已暂停",
  scheduled: "等待开放",
  published: "已发布",
};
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
    [opensAt, setOpensAt] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [dirty, setDirty] = useState(false),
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
  useDraft(!archived && !!editing && dirty);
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
    setEditing(chapter);
    setOpensAt(
      row?.opens_at ? isoToLocalDateTime(row.opens_at) : "",
    );
    setDirty(false);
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
      setDirty(false);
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
    if (editing && opensAt) void updateRelease(editing, "published", opensAt);
  }
  const releaseByChapter = new Map(releases.data?.map((r) => [r.chapter_id, r]));
  const chapters = (course.data?.chapters ?? []).map((chapter) => {
    const release = releaseByChapter.get(chapter.id);
    const state = chapterReleaseState(release);
    return { chapter, release, state } as const;
  }).filter(({ chapter, state }) =>
    chapter.title.toLowerCase().includes(releaseQuery.trim().toLowerCase()) &&
    (releaseFilter === "all" || releaseFilter === state),
  );
  const isUnfiltered = !releaseQuery.trim() && releaseFilter === "all";
  const focusedIndex = focusedChapterId !== null && isUnfiltered
    ? chapters.findIndex(({ chapter }) => chapter.id === focusedChapterId)
    : -1;
  const totalPages = Math.max(1, Math.ceil(chapters.length / size));
  const autoPage = focusedIndex >= 0 ? Math.floor(focusedIndex / size) + 1 : 1;
  const currentPage = Math.min(manualPage ?? autoPage, totalPages);
  const visibleChapters = chapters.slice((currentPage - 1) * size, currentPage * size);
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
      {archived && (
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
      <ErrorNotice
        message={
          course.error ||
          releases.error ||
          (!editing ? error : "")
        }
      />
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
      {course.loading || releases.loading ? (
        <TableSkeleton rows={4} />
      ) : !chapters.length ? (
        <div className="surface">
          <ListEmpty
            title="还没有章节"
            description="可在「章节与课件」中添加章节。"
            filtered={Boolean(releaseQuery.trim()) || releaseFilter !== "all"}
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
            toolsId="teaching-columns-0"
            key={`${releaseQuery}:${releaseFilter}:${archived ? "archived" : "active"}`}
            pageSize={{ value: size, total: chapters.length, change: (next) => { setSize(next); setManualPage(1); } }}
          >
            <TableHeader>
              <TableRow>
                <TableHead>章节</TableHead>
                <TableHead>开放状态</TableHead>
                <TableHead>开放时间</TableHead>
                {!archived && <TableHead className="text-right">操作</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleChapters.map(({ chapter: c, release: r, state }) => {
                const isFocused = focusedChapterId === c.id;
                return (
                  <TableRow
                    key={c.id}
                    ref={isFocused ? focusedRowRef : undefined}
                    data-state={isFocused ? "selected" : undefined}
                    data-focused={isFocused ? "true" : undefined}
                    className={isFocused ? "bg-accent/60" : undefined}
                  >
                    <TableCell className={isFocused ? "font-medium border-l-2 border-l-primary" : "font-medium"}>
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <span>{c.title}</span>
                        {isFocused && <Badge variant="outline" className="bg-background">当前定位</Badge>}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r?.status === "published" ? "outline" : "secondary"
                        }
                      >
                        {releaseLabels[state]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {r?.opens_at ? date(r.opens_at) : state === "published" ? "立即开放" : "—"}
                    </TableCell>
                    {!archived && (
                      <TableCell className="text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {state === "published" ? (
                            <Button variant="outline" size="sm" disabled={busy} onClick={() => void updateRelease(c, "paused")}>
                              <Pause /> 暂停
                            </Button>
                          ) : (
                            <>
                              <Button size="sm" disabled={busy} onClick={() => void updateRelease(c, "published")}>
                                <Send /> 立即发布
                              </Button>
                              <Button variant="outline" size="sm" disabled={busy} onClick={() => edit(c)}>
                                <CalendarClock /> 设置定时
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </ManagementTable>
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
        </>
      )}
      {!archived && (
        <Dialog
          open={!!editing}
          onOpenChange={(v) => {
            if (!v && !busy) {
              setEditing(null);
              setDirty(false);
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>设置定时开放</DialogTitle>
              <DialogDescription>
                {editing?.title} · {TIME_ZONE}
              </DialogDescription>
            </DialogHeader>
            <form inert={busy} aria-busy={busy} onSubmit={schedule} onChange={() => setDirty(true)}>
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
                <Button type="submit" disabled={busy}>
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
