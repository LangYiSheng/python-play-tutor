import { ListEmpty } from "@/components/common";
import { ManagementTable } from "@/components/management-table";
import { useMemo, useState } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { ErrorNotice, PageHeader, TableSearch } from "@/components/common";
import { TableSkeleton } from "@/components/skeletons";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Classroom, CourseInstance } from "@/lib/types";
import { useResource } from "@/lib/use-resource";

const judgeLabels: Record<string, string> = {
  prepared: "待评测", dispatching: "评测中", accepted: "已通过", wrong_answer: "解答错误", runtime_error: "运行错误",
  compile_error: "语法错误", time_limit: "运行超时", memory_limit: "内存超限", infrastructure_error: "服务异常",
  submission_unknown: "待核查", queued: "排队中", running: "运行中",
};

interface OverviewRow {
  classroom_id: number;
  classroom_name: string;
  course_id?: number;
  course_name?: string;
  teacher_id: number;
  teacher_name: string;
  student_count: number;
  task_total: number;
  task_completed: number;
  synthesis_counts: Record<string, number>;
  judge_counts: Record<string, number>;
}

export function GlobalOverview({
  courses,
  classes,
  onOpen,
}: {
  courses?: Pick<CourseInstance, "id" | "name">[];
  classes?: Pick<Classroom, "id" | "course_id">[];
  onOpen: (id: number) => void;
}) {
  const overview = useResource<{ items: OverviewRow[] }>("/admin/overview");
  const [teacher, setTeacher] = useState("all"), [query, setQuery] = useState("");
  const courseNameByClassId = useMemo(() => {
    const courseNames = new Map((courses ?? []).map((c) => [c.id, c.name]));
    const map = new Map<number, string>();
    for (const room of classes ?? []) {
      const name = courseNames.get(room.course_id);
      if (name) map.set(room.id, name);
    }
    return { courseNames, map };
  }, [courses, classes]);
  const resolveCourseName = (row: OverviewRow): string | undefined =>
    row.course_name ??
    (row.course_id !== undefined ? courseNameByClassId.courseNames.get(row.course_id) : undefined) ??
    courseNameByClassId.map.get(row.classroom_id);

  const teachers = new Map(overview.data?.items.map(row => [row.teacher_id, row.teacher_name]));
  const needle = query.trim().toLowerCase();
  const rows = overview.data?.items.filter((row) => {
    if (teacher !== "all" && String(row.teacher_id) !== teacher) return false;
    if (!needle) return true;
    const courseName = resolveCourseName(row) ?? "";
    return `${row.classroom_name} ${courseName} ${row.teacher_name}`.toLowerCase().includes(needle);
  });
  return <>
    <PageHeader title="全站运行概览" description="每行展示一个在教班级。同一课程下的各班共享资料合成进度。"><Button variant="outline" onClick={overview.reload}><RefreshCw />刷新</Button></PageHeader>
    <div className="mb-4 flex flex-wrap items-center gap-2"><TableSearch label="搜索班级或课程" placeholder="搜索班级或课程名称" value={query} onValueChange={setQuery} />
      <SelectField aria-label="筛选任课教师" value={teacher} onValueChange={setTeacher}>
        <option value="all">全部任课教师</option>{Array.from(teachers, ([id, name]) => <option key={id} value={id}>{name}</option>)}
      </SelectField>
    <span id="overview-columns-0" className="ml-auto" /></div><ErrorNotice message={overview.error} />{overview.loading && <TableSkeleton />}
    {rows && (rows.length > 0 ? <ManagementTable toolsId="overview-columns-0" paginate key={query + teacher}><TableHeader><TableRow>
      <TableHead>班级 / 所属课程与教师</TableHead><TableHead>学生数</TableHead><TableHead>学习任务（完成 / 总数）</TableHead>
      <TableHead>课程资料合成</TableHead><TableHead>代码评测</TableHead><TableHead className="text-right">操作</TableHead>
    </TableRow></TableHeader><TableBody>{rows.map(row => {
      const courseName = resolveCourseName(row);
      return <TableRow key={row.classroom_id}>
      <TableCell className="whitespace-normal">
        <div className="font-medium text-foreground">{row.classroom_name}</div>
        <p className="hint mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {courseName && <span className="text-foreground/80">{courseName}</span>}
          {courseName && <span aria-hidden="true">·</span>}
          <span>{row.teacher_name}</span>
        </p>
      </TableCell>
      <TableCell className="tabular-nums">{row.student_count}</TableCell>
      <TableCell className="tabular-nums">{row.task_completed} / {row.task_total}</TableCell>
      <TableCell>处理中 {row.synthesis_counts.running ?? 0} · 已完成 {row.synthesis_counts.done ?? 0}
        <p className="hint">失败 {row.synthesis_counts.failed ?? 0} · 待核查 {row.synthesis_counts.interrupted ?? 0}</p></TableCell>
      <TableCell className="max-w-sm whitespace-normal">共 {Object.values(row.judge_counts).reduce((sum, count) => sum + count, 0)} 次提交
        <p className="hint">{Object.entries(row.judge_counts).filter(([, count]) => count > 0)
          .map(([status, count]) => `${judgeLabels[status] ?? status} ${count}`).join(" · ")}</p></TableCell>
      <TableCell className="text-right whitespace-nowrap">
        <Button
          variant="outline"
          size="sm"
          className="border-slate-300 font-medium text-foreground shadow-2xs hover:border-slate-400 hover:bg-accent dark:border-slate-600"
          onClick={() => onOpen(row.classroom_id)}
        >
          进入班级
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Button>
      </TableCell>
    </TableRow>;})}</TableBody></ManagementTable> : <div className="surface"><ListEmpty title="暂无在教班级" filtered={Boolean(query.trim()) || teacher !== "all"} reset={() => { setTeacher("all"); setQuery(""); }} /></div>)}
  </>;
}
