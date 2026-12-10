import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { ListEmpty } from "@/components/common";
import { ManagementTable } from "@/components/management-table";
import { SelectField } from "@/components/select-field";
import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  CheckSquare,
  Ellipsis,
  FileText,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Upload,
  User,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/components/ui/toast";
import { Checkbox } from "@/components/ui/checkbox";
import {
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  PageHeader,
  ErrorNotice,
  Pager,
} from "@/components/common";
import { TableSkeleton } from "@/components/skeletons";
import { api, errorMessage, token } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { useDraft } from "@/lib/drafts";
import { AddStudentDialog } from "@/features/management/add-student-dialog";
import { ImportStudentsDialog } from "@/features/management/import-students-dialog";
import { StudentRecordSheet } from "@/features/analytics/student-record-sheet";
import {
  isProcessStarActivity,
  type AssistantStatsReport,
  type ClassroomActivityReport,
} from "@/features/analytics/types";
import type { Student } from "@/lib/types";

type BatchModalAction = "reset-progress" | "reset-password" | "remove";

const studentCollator = new Intl.Collator("zh-CN", { numeric: true });

interface ClassroomChapterOption {
  id: number;
  order_index: number;
  title: string;
  release_status: string;
}

function computeStudentStarsMap(
  report: ClassroomActivityReport,
  rosterIds: number[],
): Map<number, number> {
  const map = new Map<number, number>();
  if (
    report.student_chapter_stars &&
    typeof report.student_chapter_stars === "object" &&
    !Array.isArray(report.student_chapter_stars)
  ) {
    for (const id of rosterIds) {
      const chapters = report.student_chapter_stars[id];
      const total = Array.isArray(chapters)
        ? chapters.reduce((sum, item) => sum + (item.earned_stars ?? 0), 0)
        : 0;
      map.set(id, total);
    }
    return map;
  }

  const processActivities = report.activities.filter(isProcessStarActivity);
  for (const id of rosterIds) {
    let total = 0;
    for (const act of processActivities) {
      const res = act.results?.[id];
      if (!res) continue;
      if (res.stars != null) {
        total += Math.max(0, Math.min(res.max_stars ?? 3, Math.floor(res.stars)));
      } else if (res.completed) {
        total += res.max_stars ?? 3;
      } else if (res.fraction != null) {
        if (res.fraction >= 2 / 3) total += 2;
        else if (res.fraction >= 1 / 3) total += 1;
      }
    }
    map.set(id, total);
  }
  return map;
}

export function Students({
  classroomId,
  courseId,
  archived = false,
  embedded = false,
  onRosterChanged,
}: {
  classroomId: number;
  courseId?: number;
  archived?: boolean;
  embedded?: boolean;
  onRosterChanged?: () => void;
}) {
  const base = `/teacher/classrooms/${classroomId}/students`;
  const list = useResource<Student[]>(base);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [recordStudentId, setRecordStudentId] = useState<number | null>(null);
  const [metricsRev, setMetricsRev] = useState(0);
  const [starsByStudent, setStarsByStudent] = useState<Map<number, number> | null>(null);
  const [aiByStudent, setAiByStudent] = useState<Map<number, number> | null>(null);
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [sort, setSort] = useState("student_id"),
    [page, setPage] = useState(1),
    [size, setSize] = useState(DEFAULT_PAGE_SIZE),
    [selected, setSelected] = useState<string[]>([]),
    [targets, setTargets] = useState<string[]>([]),
    [modal, setModal] = useState<BatchModalAction | null>(null),
    [resetScope, setResetScope] = useState<"all" | "chapters">("all"),
    [chapters, setChapters] = useState<ClassroomChapterOption[]>([]),
    [chaptersError, setChaptersError] = useState(""),
    [chaptersRequest, setChaptersRequest] = useState(0),
    [chaptersLoading, setChaptersLoading] = useState(false),
    [selectedChapterIds, setSelectedChapterIds] = useState<number[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);

  useDraft(!archived && modal !== null && busy);

  useEffect(() => {
    setSelected([]);
    setTargets([]);
    setError("");
    setChapters([]);
    setSelectedChapterIds([]);
    setResetScope("all");
    setRecordStudentId(null);
    setStarsByStudent(null);
    setAiByStudent(null);
    if (archived) {
      setAdding(false);
      setImporting(false);
      setModal(null);
    }
  }, [classroomId, archived]);

  useEffect(() => {
    const roster = list.data;
    if (!roster || roster.length === 0) {
      setStarsByStudent(null);
      setAiByStudent(null);
      return;
    }
    const rosterIds = roster.map((s) => s.id);
    const controller = new AbortController();
    const captured = token();

    void api
      .get<ClassroomActivityReport>(
        `/teacher/classrooms/${classroomId}/activity-report?grades=false`,
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted || captured !== token()) return;
        if (!res || typeof res !== "object" || Array.isArray(res) || !Array.isArray(res.activities)) {
          return;
        }
        setStarsByStudent(computeStudentStarsMap(res, rosterIds));
      })
      .catch(() => {
        // Silent degradation: keep "—" when report is unavailable or unmocked in tests.
      });

    if (courseId && courseId > 0) {
      void api
        .get<AssistantStatsReport>(
          `/teacher/courses/${courseId}/analytics/assistant?classroom_id=${classroomId}&view=students&size=100`,
          controller.signal,
        )
        .then((res) => {
          if (controller.signal.aborted || captured !== token()) return;
          if (!res || typeof res !== "object" || Array.isArray(res)) return;
          const paginated = res.student_items;
          const items = paginated?.items ?? res.students;
          if (!Array.isArray(items)) return;
          const map = new Map<number, number>();
          const exhaustive = !paginated || paginated.total <= items.length;
          if (exhaustive) {
            for (const id of rosterIds) map.set(id, 0);
          }
          for (const item of items) {
            if (typeof item.user_id === "number" && typeof item.question_count === "number") {
              map.set(item.user_id, item.question_count);
            }
          }
          setAiByStudent(map);
        })
        .catch(() => {
          // Silent degradation: keep "—" when assistant stats are unavailable.
        });
    } else {
      setAiByStudent(null);
    }

    return () => controller.abort();
  }, [classroomId, courseId, list.data, metricsRev]);

  useEffect(() => {
    if (archived || modal !== "reset-progress") return;
    let active = true;
    setChaptersLoading(true);
    setChaptersError("");
    setChapters([]);
    api
      .get<ClassroomChapterOption[]>(`/teacher/classrooms/${classroomId}/reset-chapters`)
      .then((data) => {
        if (!active) return;
        setChapters(Array.isArray(data) ? data : []);
      })
      .catch((e) => {
        if (!active) return;
        setChaptersError(errorMessage(e));
      })
      .finally(() => {
        if (active) setChaptersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [archived, classroomId, modal, chaptersRequest]);

  const rows = useMemo(() => {
    const source = list.data ?? [];
    const needle = query.trim();
    const lowerNeedle = needle.toLowerCase();
    return source
      .filter(
        (s) =>
          (!needle ||
            s.name.toLowerCase().includes(lowerNeedle) ||
            s.student_id.includes(needle)) &&
          (status === "all" ||
            (status === "disabled"
              ? s.disabled
              : !s.disabled && (status === "pending") === s.must_change_password)),
      )
      .sort((a, b) =>
        studentCollator.compare(
          sort === "name" ? a.name : a.student_id,
          sort === "name" ? b.name : b.student_id,
        ),
      );
  }, [list.data, query, status, sort]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectedFilteredCount = useMemo(
    () => rows.reduce((count, s) => count + (selectedSet.has(s.student_id) ? 1 : 0), 0),
    [rows, selectedSet],
  );
  const allFilteredSelected = rows.length > 0 && selectedFilteredCount >= rows.length;
  const safePage = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  const visible = useMemo(
    () => rows.slice((safePage - 1) * size, safePage * size),
    [rows, safePage, size],
  );
  const allPage =
    visible.length > 0 && visible.every((s) => selectedSet.has(s.student_id));

  function filter(field: string, value: string) {
    setPage(1);
    setSelected([]);
    if (field === "query") setQuery(value);
    else if (field === "status") setStatus(value);
    else setSort(value);
  }

  function openAction(action: BatchModalAction, ids: string[]) {
    if (archived) return;
    setError("");
    setTargets(ids);
    if (action === "reset-progress") {
      setResetScope("all");
      setSelectedChapterIds([]);
    }
    setModal(action);
  }

  function toggleChapter(chapterId: number) {
    setSelectedChapterIds((prev) =>
      prev.includes(chapterId)
        ? prev.filter((id) => id !== chapterId)
        : [...prev, chapterId],
    );
  }

  async function batch() {
    if (archived || !modal || !targets.length) return;
    if (modal === "reset-progress" && resetScope === "chapters" && !selectedChapterIds.length) {
      setError("请至少选择一个要重置的章节");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload =
        modal === "reset-progress"
          ? {
              student_ids: targets,
              action: modal,
              reset_scope: resetScope,
              ...(resetScope === "chapters" ? { chapter_ids: selectedChapterIds } : {}),
            }
          : {
              student_ids: targets,
              action: modal,
            };
      const result = await api.post<{ affected: number }>(`${base}/batch`, payload);
      if (modal === "reset-progress") {
        toast.add({
          title:
            resetScope === "all"
              ? `已重置 ${result.affected} 名学生的全部关卡状态。`
              : `已重置 ${result.affected} 名学生的 ${selectedChapterIds.length} 个章节进度。`,
          type: "success",
        });
      } else {
        toast.add({ title: `已处理 ${result.affected} 名学生。`, type: "success" });
      }
      const targetSet = new Set(targets);
      setSelected((ids) => ids.filter((id) => !targetSet.has(id)));
      setModal(null);
      list.reload();
      setMetricsRev((n) => n + 1);
      onRosterChanged?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const targetSummary =
    targets.length === 1 ? `学号 ${targets[0]} 的学生` : ` ${targets.length} 名学生`;
  const confirmDisabled =
    busy ||
    (modal === "reset-progress" &&
      resetScope === "chapters" &&
      selectedChapterIds.length === 0);

  return (
    <>
      {!embedded && (
        <PageHeader title="学生名单">
          {!archived ? (
            <>
              <Button variant="outline" onClick={() => setImporting(true)}>
                <Upload />
                导入学生
              </Button>
              <Button onClick={() => setAdding(true)}>
                <UserPlus />
                添加学生
              </Button>
            </>
          ) : null}
        </PageHeader>
      )}
      {archived && !embedded ? (
        <div
          role="status"
          className="mb-4 flex items-center gap-2.5 rounded-lg border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <Archive
            className="size-4 shrink-0 text-amber-700 dark:text-amber-400"
            aria-hidden="true"
          />
          <span>
            该班级已归档，当前仅支持查阅学生名册，不支持导入、添加或修改成员。
          </span>
        </div>
      ) : null}
      {!archived && adding && (
        <AddStudentDialog
          classroomId={classroomId}
          onClose={() => setAdding(false)}
          onAdded={() => {
            list.reload();
            setMetricsRev((n) => n + 1);
            onRosterChanged?.();
          }}
        />
      )}
      {!archived && (
        <ImportStudentsDialog
          classroomId={classroomId}
          open={importing}
          onOpenChange={setImporting}
          onImported={() => {
            list.reload();
            setMetricsRev((n) => n + 1);
            onRosterChanged?.();
          }}
        />
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="search">
          <Search size={16} aria-hidden="true" />
          <Input
            aria-label="搜索学生"
            placeholder="搜索姓名或学号…"
            value={query}
            onChange={(e) => filter("query", e.target.value)}
          />
        </div>
        <SelectField
          aria-label="账号状态"
          value={status}
          onValueChange={(value) => filter("status", value)}
        >
          <option value="all">全部密码状态</option>
          <option value="pending">待修改初始密码</option>
          <option value="ready">已设置密码</option>
          <option value="disabled">已停用</option>
        </SelectField>
        {!embedded ? (
          <>
            <SelectField
              aria-label="学生排序"
              value={sort}
              onValueChange={(value) => filter("sort", value)}
            >
              <option value="student_id">按学号排序</option>
              <option value="name">按姓名排序</option>
            </SelectField>
            <Button
              variant="ghost"
              size="icon"
              aria-label="刷新学生"
              onClick={() => {
                list.reload();
                setMetricsRev((n) => n + 1);
              }}
              disabled={list.loading}
            >
              <RefreshCw />
            </Button>
          </>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!embedded ? <span id="students-columns-0" /> : null}
          {embedded && !archived ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
                <Upload />
                批量导入
              </Button>
              <Button size="sm" onClick={() => setAdding(true)}>
                <UserPlus />
                添加学生
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {!archived && selected.length > 0 ? (
        <div className="selection-bar mb-3 rounded-lg border">
          <span className="whitespace-nowrap">已选择 {selected.length} 名学生</span>
          {rows.length <= 500 && !allFilteredSelected ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelected(rows.map((s) => s.student_id))}
            >
              <CheckSquare />
              选择全部筛选结果（{rows.length}）
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
            取消选择
          </Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => openAction("reset-progress", selected)}
            >
              <RotateCcw />
              重置关卡状态
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openAction("reset-password", selected)}
            >
              <KeyRound />
              重置密码
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => openAction("remove", selected)}
            >
              <UserMinus />
              移出班级
            </Button>
          </div>
        </div>
      ) : null}
      <ErrorNotice message={list.error || (!modal ? error : "")} />
      {list.loading ? (
        <TableSkeleton />
      ) : !list.data ? null : rows.length === 0 ? (
        <div className="surface">
          <ListEmpty
            title="本班还没有学生"
            description={archived ? "该班级归档前未添加学生。" : undefined}
            filtered={Boolean(list.data.length)}
            reset={() => {
              filter("query", "");
              filter("status", "all");
            }}
            action={
              !archived ? (
                <Button onClick={() => setImporting(true)}>
                  <Upload />
                  导入学生名单
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          <ManagementTable
            key={`${embedded ? "embedded" : "standalone"}:${archived ? "archived" : "active"}`}
            toolsId={embedded ? undefined : "students-columns-0"}
            columnTools={!embedded}
            pageSize={{
              value: size,
              total: rows.length,
              change: (v) => {
                setSize(v);
                setPage(1);
              },
            }}
          >
            <TableHeader>
              <TableRow>
                {!archived ? (
                  <TableHead className="w-12">
                    <Checkbox
                      aria-label="选择本页学生"
                      checked={allPage}
                      indeterminate={
                        !allPage &&
                        visible.some((s) => selectedSet.has(s.student_id))
                      }
                      onCheckedChange={() => {
                        const visibleSet = new Set(visible.map((s) => s.student_id));
                        setSelected(
                          allPage
                            ? selected.filter((id) => !visibleSet.has(id))
                            : [
                                ...new Set([
                                  ...selected,
                                  ...visibleSet,
                                ]),
                              ].slice(0, 500),
                        );
                      }}
                    />
                  </TableHead>
                ) : null}
                <TableHead>姓名 / 学号</TableHead>
                <TableHead>密码状态</TableHead>
                <TableHead>累计过程星数</TableHead>
                <TableHead>AI 提问数</TableHead>
                {!archived || embedded ? (
                  <TableHead className="w-[1%] whitespace-nowrap text-right">操作</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((s) => {
                const stars = starsByStudent?.get(s.id);
                const aiCount = aiByStudent?.get(s.id);
                return (
                  <TableRow
                    key={s.id}
                    data-state={
                      !archived && selectedSet.has(s.student_id)
                        ? "selected"
                        : undefined
                    }
                  >
                    {!archived ? (
                      <TableCell>
                        <Checkbox
                          aria-label={`选择${s.student_id}`}
                          checked={selectedSet.has(s.student_id)}
                          disabled={
                            !selectedSet.has(s.student_id) &&
                            selected.length >= 500
                          }
                          onCheckedChange={() =>
                            setSelected((v) =>
                              v.includes(s.student_id)
                                ? v.filter((id) => id !== s.student_id)
                                : [...v, s.student_id],
                            )
                          }
                        />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="-ml-1.5 h-auto px-1.5 py-0.5 font-semibold text-primary hover:text-primary"
                        onClick={() => setRecordStudentId(s.id)}
                      >
                        <User className="size-3.5" aria-hidden="true" />
                        {s.name}
                      </Button>
                      <div className="pl-1 font-mono text-xs text-muted-foreground">
                        {s.student_id}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          s.disabled
                            ? "secondary"
                            : s.must_change_password
                              ? "warning"
                              : "success"
                        }
                      >
                        {s.disabled
                          ? "已停用"
                          : s.must_change_password
                            ? "待改初始密码"
                            : "已改密"}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums">
                      {stars !== undefined ? (
                        <span className="inline-flex items-center gap-1">
                          <Star
                            className="size-3.5 fill-amber-400 text-amber-500"
                            aria-hidden="true"
                          />
                          {stars}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs tabular-nums">
                      {aiCount !== undefined ? (
                        <span>{aiCount} 次</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    {!archived || embedded ? (
                      <TableCell className="w-[1%] whitespace-nowrap text-right">
                        <div className="flex flex-nowrap items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => setRecordStudentId(s.id)}
                          >
                            <FileText aria-hidden="true" />
                            学习档案
                          </Button>
                          {!archived ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`更多操作 · ${s.name}（${s.student_id}）`}
                                    title="更多操作"
                                  />
                                }
                              >
                                <Ellipsis aria-hidden="true" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onClick={() =>
                                    openAction("reset-progress", [s.student_id])
                                  }
                                >
                                  <RotateCcw aria-hidden="true" />
                                  重置进度
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() =>
                                    openAction("reset-password", [s.student_id])
                                  }
                                >
                                  <KeyRound aria-hidden="true" />
                                  重置密码
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() =>
                                    openAction("remove", [s.student_id])
                                  }
                                >
                                  <UserMinus aria-hidden="true" />
                                  移出班级
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : null}
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </ManagementTable>
          <Pager
            page={safePage}
            size={size}
            total={rows.length}
            onPage={setPage}
            onSize={(v) => {
              setSize(v);
              setPage(1);
            }}
          />
        </>
      )}
      <Dialog
        open={!archived && modal !== null}
        onOpenChange={(value) => {
          if (!value && !busy) setModal(null);
        }}
      >
        <DialogContent className={modal === "reset-progress" ? "sm:max-w-lg" : undefined}>
          <DialogHeader>
            <DialogTitle>
              {modal === "remove"
                ? "移出学生"
                : modal === "reset-progress"
                  ? "重置学生关卡状态"
                  : "重置学生密码"}
            </DialogTitle>
            <DialogDescription>
              {modal === "remove"
                ? `将${targetSummary}移出当前班级，账号及学习记录保留。`
                : modal === "reset-progress"
                  ? `将重置${targetSummary}在当前班级的学习进度与通关记录，清除后不可撤销。`
                  : `将${targetSummary}的密码重置为其学号，现有登录会话将失效。`}
            </DialogDescription>
          </DialogHeader>
          {modal === "reset-progress" ? (
            <div className="space-y-3">
              <div className="grid gap-2" role="radiogroup" aria-label="重置范围">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors hover:bg-muted/40">
                  <input
                    type="radio"
                    name="reset-progress-scope"
                    value="all"
                    checked={resetScope === "all"}
                    disabled={busy}
                    onChange={() => {
                      setResetScope("all");
                      setError("");
                    }}
                    className="mt-1"
                  />
                  <div className="text-sm">
                    <div className="font-medium">全部重置</div>
                    <p className="text-xs text-muted-foreground">
                      清空该学生在本班全部章节的资料阅读、练习、测验记录与当前位置。
                    </p>
                  </div>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors hover:bg-muted/40">
                  <input
                    type="radio"
                    name="reset-progress-scope"
                    value="chapters"
                    checked={resetScope === "chapters"}
                    disabled={busy}
                    onChange={() => {
                      setResetScope("chapters");
                      setError("");
                    }}
                    className="mt-1"
                  />
                  <div className="text-sm">
                    <div className="font-medium">按章节重置</div>
                    <p className="text-xs text-muted-foreground">
                      仅清空勾选章节的学习与测验记录，保留其他章节进度；若前置章节被重置，角色会自动回到对应解锁章节。
                    </p>
                  </div>
                </label>
              </div>
              {resetScope === "chapters" ? (
                <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      选择要重置的章节（已选 {selectedChapterIds.length} / {chapters.length}）
                    </span>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={busy || chaptersLoading || !chapters.length}
                        onClick={() => setSelectedChapterIds(chapters.map((c) => c.id))}
                      >
                        <CheckSquare />
                        全选
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={busy || !selectedChapterIds.length}
                        onClick={() => setSelectedChapterIds([])}
                      >
                        <X />
                        清空
                      </Button>
                    </div>
                  </div>
                  {chaptersLoading ? (
                    <p className="py-2 text-xs text-muted-foreground">正在加载章节列表…</p>
                  ) : chaptersError ? (
                    <div>
                      <ErrorNotice message={chaptersError} />
                      <Button type="button" variant="outline" onClick={() => setChaptersRequest(n => n + 1)}>
                        <RefreshCw />
                        重试加载
                      </Button>
                    </div>
                  ) : !chapters.length ? (
                    <p className="py-2 text-xs text-muted-foreground">本课程暂无可重置的章节。</p>
                  ) : (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {chapters.map((ch) => (
                        <label
                          key={ch.id}
                          className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
                        >
                          <Checkbox
                            aria-label={`选择第 ${ch.order_index} 章 ${ch.title}`}
                            checked={selectedChapterIds.includes(ch.id)}
                            disabled={busy}
                            onCheckedChange={() => toggleChapter(ch.id)}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            第 {ch.order_index} 章 · {ch.title}
                          </span>
                          {ch.release_status !== "published" ? (
                            <Badge variant="secondary" className="shrink-0 text-[11px]">
                              {ch.release_status === "paused" ? "已暂停" : "未开放"}
                            </Badge>
                          ) : null}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          <ErrorNotice message={error} />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setModal(null)}
              disabled={busy}
            >
              <X />
              取消
            </Button>
            <Button
              variant={
                modal === "remove" || modal === "reset-progress"
                  ? "destructive"
                  : "default"
              }
              onClick={() => void batch()}
              disabled={confirmDisabled}
            >
              {busy ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" />
              ) : modal === "reset-progress" ? (
                <RotateCcw />
              ) : (
                <Check />
              )}
              {busy
                ? "处理中…"
                : modal === "reset-progress"
                  ? "确认重置"
                  : "确认操作"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {recordStudentId !== null && (
        <StudentRecordSheet
          classroomId={classroomId}
          studentId={recordStudentId}
          onClose={() => setRecordStudentId(null)}
        />
      )}
    </>
  );
}
