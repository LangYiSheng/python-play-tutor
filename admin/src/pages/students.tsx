import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { ListEmpty } from "@/components/common";
import { ManagementTable } from "@/components/management-table";
import { SelectField } from "@/components/select-field";
import { useEffect, useState } from "react";
import {
  Archive,
  Upload,
  RefreshCw,
  Search,
  KeyRound,
  UserMinus,
  UserPlus,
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
  PageHeader,
  ErrorNotice,
  Pager,
} from "@/components/common";
import { TableSkeleton } from "@/components/skeletons";
import { api, errorMessage } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { useDraft } from "@/lib/drafts";
import { AddStudentDialog } from "@/features/management/add-student-dialog";
import { ImportStudentsDialog } from "@/features/management/import-students-dialog";
import type { Student } from "@/lib/types";

export function Students({
  classroomId,
  archived = false,
}: {
  classroomId: number;
  archived?: boolean;
}) {
  const base = `/teacher/classrooms/${classroomId}/students`;
  const list = useResource<Student[]>(base);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [sort, setSort] = useState("student_id"),
    [page, setPage] = useState(1),
    [size, setSize] = useState(DEFAULT_PAGE_SIZE),
    [selected, setSelected] = useState<string[]>([]),
    [targets, setTargets] = useState<string[]>([]),
    [modal, setModal] = useState<"reset-password" | "remove" | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);

  useDraft(!archived && modal !== null && busy);

  useEffect(() => {
    setSelected([]);
    setTargets([]);
    setError("");
    if (archived) {
      setAdding(false);
      setImporting(false);
      setModal(null);
    }
  }, [classroomId, archived]);

  const rows = (list.data ?? [])
    .filter(
      (s) =>
        (s.name.toLowerCase().includes(query.trim().toLowerCase()) ||
          s.student_id.includes(query.trim())) &&
        (status === "all" ||
          (status === "disabled"
            ? s.disabled
            : !s.disabled && (status === "pending") === s.must_change_password)),
    )
    .sort((a, b) =>
      (sort === "name" ? a.name : a.student_id).localeCompare(
        sort === "name" ? b.name : b.student_id,
        "zh-CN",
        { numeric: true },
      ),
    );
  const safePage = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  const visible = rows.slice((safePage - 1) * size, safePage * size);
  const allPage =
    visible.length > 0 && visible.every((s) => selected.includes(s.student_id));

  function filter(field: string, value: string) {
    setPage(1);
    setSelected([]);
    if (field === "query") setQuery(value);
    else if (field === "status") setStatus(value);
    else setSort(value);
  }

  function openAction(action: "reset-password" | "remove", ids: string[]) {
    if (archived) return;
    setError("");
    setTargets(ids);
    setModal(action);
  }

  async function batch() {
    if (archived || !modal || !targets.length) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.post<{ affected: number }>(`${base}/batch`, {
        student_ids: targets,
        action: modal,
      });
      toast.add({ title: `已处理 ${result.affected} 名学生。`, type: "success" });
      setSelected((ids) => ids.filter((id) => !targets.includes(id)));
      setModal(null);
      list.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="学生管理">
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
      {archived ? (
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
          onAdded={list.reload}
        />
      )}
      {!archived && (
        <ImportStudentsDialog
          classroomId={classroomId}
          open={importing}
          onOpenChange={setImporting}
          onImported={list.reload}
        />
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="search">
          <Search size={16} />
          <Input
            aria-label="搜索学生"
            placeholder="搜索学号或姓名"
            value={query}
            onChange={(e) => filter("query", e.target.value)}
          />
        </div>
        <SelectField
          aria-label="账号状态"
          value={status}
          onValueChange={(value) => filter("status", value)}
        >
          <option value="all">全部状态</option>
          <option value="pending">待修改初始密码</option>
          <option value="ready">已设置密码</option>
          <option value="disabled">已停用</option>
        </SelectField>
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
          onClick={list.reload}
          disabled={list.loading}
        >
          <RefreshCw />
        </Button>
        <span id="students-columns-0" className="ml-auto" />
      </div>
      {!archived && selected.length > 0 ? (
        <div className="selection-bar mb-3 rounded-lg border">
          <span>已选择 {selected.length} 名学生</span>
          {rows.length <= 500 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelected(rows.map((s) => s.student_id))}
            >
              选择全部筛选结果（{rows.length}）
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
            取消选择
          </Button>
          <div className="ml-auto flex gap-2">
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
                <Button onClick={() => setImporting(true)}>导入学生名册</Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          <ManagementTable
            key={archived ? "archived" : "active"}
            toolsId="students-columns-0"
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
                        visible.some((s) => selected.includes(s.student_id))
                      }
                      onCheckedChange={() =>
                        setSelected(
                          allPage
                            ? selected.filter(
                                (id) =>
                                  !visible.some((s) => s.student_id === id),
                              )
                            : [
                                ...new Set([
                                  ...selected,
                                  ...visible.map((s) => s.student_id),
                                ]),
                              ].slice(0, 500),
                        )
                      }
                    />
                  </TableHead>
                ) : null}
                <TableHead>学号</TableHead>
                <TableHead>姓名</TableHead>
                <TableHead>密码状态</TableHead>
                {!archived ? (
                  <TableHead className="text-right">操作</TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((s) => (
                <TableRow
                  key={s.id}
                  data-state={
                    !archived && selected.includes(s.student_id)
                      ? "selected"
                      : undefined
                  }
                >
                  {!archived ? (
                    <TableCell>
                      <Checkbox
                        aria-label={`选择${s.student_id}`}
                        checked={selected.includes(s.student_id)}
                        disabled={
                          !selected.includes(s.student_id) &&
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
                  <TableCell className="font-mono">{s.student_id}</TableCell>
                  <TableCell>{s.name}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        s.disabled || s.must_change_password
                          ? "secondary"
                          : "outline"
                      }
                    >
                      {s.disabled
                        ? "已停用"
                        : s.must_change_password
                          ? "待修改初始密码"
                          : "已设置"}
                    </Badge>
                  </TableCell>
                  {!archived ? (
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="重置密码"
                        aria-label={`重置${s.name}（${s.student_id}）的密码`}
                        onClick={() =>
                          openAction("reset-password", [s.student_id])
                        }
                      >
                        <KeyRound />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="移出班级"
                        aria-label={`将${s.name}（${s.student_id}）移出班级`}
                        onClick={() => openAction("remove", [s.student_id])}
                      >
                        <UserMinus />
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {modal === "remove" ? "移出学生" : "重置学生密码"}
            </DialogTitle>
            <DialogDescription>
              {modal === "remove"
                ? `将${targets.length === 1 ? `学号 ${targets[0]} 的学生` : ` ${targets.length} 名学生`}移出当前班级，账号及学习记录保留。`
                : `将${targets.length === 1 ? `学号 ${targets[0]} 的学生` : ` ${targets.length} 名学生`}的密码重置为其学号，现有登录会话将失效。`}
            </DialogDescription>
          </DialogHeader>
          <ErrorNotice message={error} />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setModal(null)}
              disabled={busy}
            >
              取消
            </Button>
            <Button
              variant={modal === "remove" ? "destructive" : "default"}
              onClick={() => void batch()}
              disabled={busy}
            >
              确认操作
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
