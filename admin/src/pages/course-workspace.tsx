import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  Download,
  FileQuestionMark,
  Inbox,
  MoreHorizontal,
  Pencil,
  Plus,
  School,
  Share2,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorNotice } from "@/components/common";
import { HubCardsSkeleton } from "@/components/skeletons";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, errorMessage, request } from "@/lib/api";
import { toast } from "@/components/ui/toast";
import { useResource } from "@/lib/use-resource";
import type { Classroom, CourseInstance } from "@/lib/types";
import type { OnboardingSummary } from "./course-guide";
import { CreateCourseDialog } from "./create-course-dialog";
import { CourseDeleteDialog } from "./course-delete-dialog";

type CourseList = ReturnType<typeof useResource<CourseInstance[]>>;

interface CourseCardStats {
  chapters: number;
  questions: number;
  pending: number;
}

export function CoursePicker({
  courses,
  items,
  classes,
  onOpen,
  onCreated,
  teacherName,
  admin,
  exporting,
  exportCourse,
  createOpen,
  onCreateOpenChange,
}: {
  courses: CourseList;
  items: CourseInstance[];
  classes: Classroom[];
  onOpen: (id: number) => void;
  onCreated: (course: { id: number; name: string }) => void;
  teacherName: string;
  admin: boolean;
  exporting: number | null;
  exportCourse: (course: CourseInstance) => Promise<void>;
  createOpen?: boolean;
  onCreateOpenChange?: (open: boolean) => void;
}) {
  const [mode, setMode] = useState<"rename" | "transfer" | null>(null);
  const [internalCreating, setInternalCreating] = useState(false);
  const creating = createOpen ?? internalCreating;
  const setCreating = onCreateOpenChange ?? setInternalCreating;
  const [selected, setSelected] = useState<CourseInstance>();
  const [deleting, setDeleting] = useState<CourseInstance | null>(null);
  const [value, setValue] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [statsByCourse, setStatsByCourse] = useState<Map<number, CourseCardStats>>(
    () => new Map(),
  );

  const itemIdsKey = items.map((c) => c.id).join(",");

  // Non-blocking per-course overview stats (chapter_count, ready_question_count, pending reviews)
  useEffect(() => {
    const ids = itemIdsKey
      ? itemIdsKey
          .split(",")
          .map((s) => Number(s))
          .filter((n) => Number.isFinite(n) && n > 0)
          .slice(0, 12)
      : [];
    if (ids.length === 0) {
      setStatsByCourse(new Map());
      return;
    }
    const controller = new AbortController();
    void Promise.allSettled(
      ids.map(async (id) => {
        const res = await api.get<OnboardingSummary>(
          `/teacher/courses/${id}/onboarding`,
          controller.signal,
        );
        if (!res || typeof res.chapter_count !== "number") return null;
        return [
          id,
          {
            chapters: res.chapter_count,
            questions: res.ready_question_count ?? 0,
            pending: (res.narration_draft_pages ?? 0) + (res.draft_question_count ?? 0),
          },
        ] as const;
      }),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const next = new Map<number, CourseCardStats>();
      for (const r of results) {
        if (r.status === "fulfilled" && r.value) {
          next.set(r.value[0], r.value[1]);
        }
      }
      setStatsByCourse(next);
    });
    return () => controller.abort();
  }, [itemIdsKey]);

  const teachers = useResource<{
    total: number;
    items: { id: number; name: string; student_id: string; disabled: boolean }[];
  }>(
    mode === "transfer"
      ? "/admin/accounts?role=teacher&size=100&q=" + encodeURIComponent(search)
      : null,
  );
  const candidates =
    teachers.data?.items.filter(
      (teacher) => !teacher.disabled && teacher.id !== selected?.teacher_id,
    ) ?? [];
  const canSave =
    mode === "transfer"
      ? candidates.some((teacher) => String(teacher.id) === value)
      : Boolean(value.trim());

  const classroomsByCourseId = useMemo(() => {
    const map = new Map<number, Classroom[]>();
    for (const room of classes) {
      const list = map.get(room.course_id);
      if (list) list.push(room);
      else map.set(room.course_id, [room]);
    }
    return map;
  }, [classes]);

  function edit(action: typeof mode, course?: CourseInstance) {
    setSelected(course);
    setValue(action === "rename" ? (course?.name ?? "") : "");
    setMode(action);
    setError("");
    setSearch("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "rename" && selected) {
        await request("/teacher/courses/" + selected.id, {
          method: "PATCH",
          body: JSON.stringify({ name: value.trim(), expected_revision: selected.revision }),
        });
      }
      if (mode === "transfer" && selected) {
        await api.post(`/teacher/courses/${selected.id}/transfer`, {
          teacher_id: Number(value),
        });
      }
      setMode(null);
      courses.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ErrorNotice message={courses.error} />
      <div className="hub-grid">
        {courses.loading && !items.length && <HubCardsSkeleton count={2} inline />}
        {items.map((c) => {
          const roomList = classroomsByCourseId.get(c.id) ?? [];
          const rooms = roomList.map((room) => room.name).join("、");
          const stats = statsByCourse.get(c.id);
          const ownerLabel = c.teacher_name || teacherName;
          return (
            <Card
              key={c.id}
              className="hub-card justify-between transition-shadow hover:shadow-sm"
            >
              <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                <div className="min-w-0 space-y-1">
                  <h2 className="font-heading text-lg leading-snug font-bold break-words">
                    {c.name}
                  </h2>
                  {ownerLabel && (
                    <p className="text-xs text-muted-foreground">
                      负责教师：{ownerLabel}
                    </p>
                  )}
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={c.name + "的更多操作"}
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => edit("rename", c)}>
                      <Pencil />
                      修改课程名称
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={exporting !== null}
                      onClick={() => void exportCourse(c)}
                    >
                      <Download />
                      导出课程包
                    </DropdownMenuItem>
                    {admin && (
                      <DropdownMenuItem onClick={() => edit("transfer", c)}>
                        <Share2 />
                        转交整门课程
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={exporting === c.id}
                      onClick={() => setDeleting(c)}
                    >
                      <Trash2 />
                      删除课程
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </CardHeader>

              <CardContent className="space-y-2.5 pt-0 pb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {stats && (
                    <>
                      <Badge variant="secondary" className="gap-1 tabular-nums">
                        <BookOpen className="size-3" aria-hidden />
                        {stats.chapters} 章节
                      </Badge>
                      <Badge variant="secondary" className="gap-1 tabular-nums">
                        <FileQuestionMark className="size-3" aria-hidden />
                        {stats.questions} 可用题
                      </Badge>
                    </>
                  )}
                  <Badge
                    variant={roomList.length > 0 ? "success" : "warning"}
                    className="gap-1 tabular-nums"
                  >
                    <School className="size-3" aria-hidden />
                    {roomList.length > 0 ? `${roomList.length} 个在教班` : "尚未开班"}
                  </Badge>
                  {stats && stats.pending > 0 && (
                    <Badge variant="warning" className="gap-1 tabular-nums">
                      <Inbox className="size-3" aria-hidden />
                      {stats.pending} 待审核
                    </Badge>
                  )}
                </div>

                {rooms ? (
                  <p className="hint line-clamp-2 text-xs" title={rooms}>
                    在教班：{rooms}
                  </p>
                ) : (
                  <p className="hint text-xs">
                    可在开班前先完成章节、课件与题库建设。
                  </p>
                )}
              </CardContent>

              <CardFooter className="justify-end border-t bg-muted/30 py-2.5">
                <Button size="sm" onClick={() => onOpen(c.id)}>
                  <ArrowRight aria-hidden />
                  进入课程
                </Button>
              </CardFooter>
            </Card>
          );
        })}

        <button type="button" className="hub-create" onClick={() => setCreating(true)}>
          <Plus size={22} className="text-primary" aria-hidden />
          <span className="text-base font-semibold">创建新课程</span>
          <span className="text-xs font-normal text-muted-foreground">
            支持创建空课程或从课程包导入
          </span>
        </button>
      </div>

      {creating && (
        <CreateCourseDialog
          teacherName={teacherName}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            onCreated(created);
          }}
        />
      )}

      {deleting && (
        <CourseDeleteDialog
          course={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            courses.reload();
            toast.add({ title: "课程已删除", type: "success" });
          }}
        />
      )}

      {mode && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setMode(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {mode === "rename" ? "修改课程名称" : "转交课程及全部教学班"}
              </DialogTitle>
            </DialogHeader>
            <form className="space-y-4" onSubmit={save}>
              <ErrorNotice message={error || teachers.error} />
              {mode === "transfer" ? (
                <div className="grid gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="find-teacher">搜索教师姓名或工号</Label>
                    <Input
                      id="find-teacher"
                      type="search"
                      maxLength={100}
                      value={search}
                      disabled={busy}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setValue("");
                        setError("");
                      }}
                    />
                  </div>
                  <fieldset disabled={busy} className="min-w-0">
                    <legend className="sr-only">新负责教师</legend>
                    <div className="max-h-44 overflow-y-auto rounded-lg border p-1">
                      {teachers.loading && (
                        <p className="hint p-2" role="status">
                          正在查找教师…
                        </p>
                      )}
                      {teachers.data && !candidates.length && (
                        <p className="hint p-2" role="status">
                          {search.trim() ? "未找到匹配的教师" : "暂无可转交的教师"}
                        </p>
                      )}
                      {teachers.error && (
                        <Button type="button" variant="ghost" onClick={teachers.reload}>
                          重新加载
                        </Button>
                      )}
                      {candidates.map((teacher) => (
                        <label
                          key={teacher.id}
                          className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 hover:bg-muted has-checked:bg-muted"
                        >
                          <input
                            type="radio"
                            name="transfer-teacher"
                            value={teacher.id}
                            checked={value === String(teacher.id)}
                            onChange={() => setValue(String(teacher.id))}
                          />
                          <span className="min-w-0 flex-1 break-words">{teacher.name}</span>
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {teacher.student_id}
                          </span>
                        </label>
                      ))}
                    </div>
                    {teachers.data && teachers.data.total > teachers.data.items.length && (
                      <p className="hint mt-1">输入姓名或工号可缩小范围。</p>
                    )}
                  </fieldset>
                </div>
              ) : (
                <div className="grid gap-2">
                  <Label htmlFor="course-name">课程名称</Label>
                  <Input
                    id="course-name"
                    maxLength={200}
                    required
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                </div>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setMode(null)}
                >
                  取消
                </Button>
                <Button disabled={busy || !canSave} type="submit">
                  {mode === "transfer" ? "确认转交" : "保存"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
