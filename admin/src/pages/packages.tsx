import { PaginatedRows } from "@/components/paginated-rows";
import { ManagementTable } from "@/components/management-table";
import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, ChevronUp, Eye, Package, Plus, RefreshCw, Search, LoaderCircle, Trash2, TriangleAlert, Upload, X } from "lucide-react";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import type { CourseInstance } from "@/lib/types";
import { ListEmpty, ErrorNotice, PageHeader, TableSearch } from "@/components/common";
import { HubCardsSkeleton, TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { SelectField } from "@/components/select-field";
import { errorMessage, request, token } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { toast } from "@/components/ui/toast";
import { type TransferBytes } from "@/lib/package-transfer";
import { formatTimestamp } from "@/lib/time";
import { useResource } from "@/lib/use-resource";
import { type AvailablePackages, createCourseFromPackage, requestId } from "@/lib/course-packages";
interface Preview {
  id: string;
  expected_revision: number;
  package_id: string;
  package_version: string;
  name: string;
  can_apply: boolean;
  expires_at: string;
  blockers: string[];
  diff: Record<
    string,
    { added: string[]; updated: string[]; removed: string[] }
  >;
  warnings: string[];
  learning_impact?: {
    kind: string;
    stable_id: string;
    affected_records: number;
    reason: string;
  }[];
}
const labels: Record<string, string> = {
  chapter: "章节",
  knowledge_point: "知识点",
  material: "资料",
  question: "题目",
  activity: "活动",
  example: "示例",
  chapters: "章节",
  knowledge_points: "知识点",
  materials: "资料",
  questions: "题目",
  activities: "活动",
  examples: "示例",
  configuration: "课程配置",
  releases: "发布安排",
  assets: "资源文件",
  narrations: "逐页讲稿与配音",
  exams: "课程试卷",
  inserted_pages: "随堂练习插页",
  inserted_page: "随堂练习插页",
  progression: "章节星级门槛",
  manifest: "包信息",
  answers: "答案与用例",
};
const phaseLabels = {
  uploading: "正在上传课程包",
  validating: "正在校验课程包并生成差异",
  applying: "正在导入课程和资源",
  creating: "正在从课程包创建课程",
  downloading: "正在下载课程包",
  deleting: "正在删除导出的课程包",
  cleaning: "正在清理无效交换区目录",
};
type Phase = keyof typeof phaseLabels;
type Operation = { phase: Phase; bytes?: TransferBytes };

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
}

function OperationProgress({ operation }: { operation: Operation | null }) {
  const id = useId();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!operation) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [operation]);
  const { transferred = 0, total = null } = operation?.bytes ?? {};
  const percent = total
    ? Math.min(100, Math.floor((100 * transferred) / total))
    : null;
  return (
    <div className={operation ? "mt-4 space-y-2 rounded-md border bg-muted/30 p-4" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span id={id} aria-live="polite" className="font-medium">
          {operation ? phaseLabels[operation.phase] : ""}
        </span>
        {total && percent !== null ? (
          <span className="tabular-nums text-muted-foreground">
            {formatBytes(transferred)} / {formatBytes(total)} · {percent}%
          </span>
        ) : transferred > 0 ? (
          <span className="tabular-nums text-muted-foreground">
            已传输 {formatBytes(transferred)}
          </span>
        ) : null}
      </div>
      {operation && !total ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          已等待 {elapsed} 秒 · 正在处理课程资料，请稍候
        </div>
      ) : operation ? (
        <progress
          aria-labelledby={id}
          max={total ?? undefined}
          value={total ? transferred : undefined}
          className="block h-2 w-full accent-primary"
        />
      ) : null}
    </div>
  );
}

type PackageItem = AvailablePackages["items"][number];
interface UnavailablePackageDetail {
  dir_name?: string;
  name?: string;
  directory?: string;
  reason?: string;
  error?: string;
}
type PackagesResponse = AvailablePackages & {
  unavailable_items?: UnavailablePackageDetail[];
  unavailable_details?: UnavailablePackageDetail[];
};
interface CleanupUnavailableResult {
  removed: number;
  directories: string[];
  failed: number;
}

function unavailableDirName(item: UnavailablePackageDetail, idx: number): string {
  return item.dir_name || item.directory || item.name || `未命名目录 #${idx + 1}`;
}

function unavailableReason(item: UnavailablePackageDetail): string {
  return item.reason || item.error || "未通过格式或清单校验";
}

export function Packages({
  courses,
  onCreated,
  revision = 0,
  adminMode = false,
  embedded = false,
  onCountChange,
  onOpenGlobalPackages,
}: {
  revision?: number;
  courses: Pick<CourseInstance, "id" | "name" | "teacher_name">[];
  onCreated: (course?: { id: number; name: string }) => void;
  adminMode?: boolean;
  embedded?: boolean;
  onCountChange?: (count: number) => void;
  onOpenGlobalPackages?: () => void;
}) {
  const [scope, setScope] = useState("all");
  const [action, setAction] = useState<"create" | "update" | null>(null);
  const [selected, setSelected] = useState<PackageItem | null>(null);
  const [courseId, setCourseId] = useState("");
  const [courseName, setCourseName] = useState("");
  const base = `/teacher/courses/${courseId}`;
  const available = useResource<PackagesResponse>("/teacher/course/packages", revision);
  const [deleting, setDeleting] = useState<AvailablePackages["items"][number] | null>(null);
  const [confirmingCleanup, setConfirmingCleanup] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [packageSearch, setPackageSearch] = useState("");
  const packages = available.data?.items ?? [];
  const unavailableDetails =
    available.data?.unavailable_items ??
    available.data?.unavailable_details ??
    [];
  useEffect(() => {
    if (available.data) {
      onCountChange?.(available.data.items.length);
    }
  }, [available.data, onCountChange]);
  const packageQuery = packageSearch.trim().toLowerCase();
  const visiblePackages = packages.filter((item) => {
    const matchesScope =
      scope === "all"
        ? true
        : scope === "exported"
          ? Boolean(item.can_delete)
          : scope === "mine"
            ? item.mine
            : item.shared;
    const haystack = `${item.name} ${item.directory} ${item.exporter_name ?? ""}`.toLowerCase();
    return matchesScope && haystack.includes(packageQuery);
  });
  const pending = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null),
    [requestKey, setRequestKey] = useState(""),
    [error, setError] = useState<{ phase: Phase; message: string } | null>(null),
    [operation, setOperation] = useState<Operation | null>(null),
    [confirmed, setConfirmed] = useState(false),
    [search, setSearch] = useState(""),
    [changes, setChanges] = useState("all");
  const busy = operation !== null;
  useDraft(Boolean(preview || busy));
  useEffect(() => () => pending.current?.abort(), []);

  async function operate<T>(
    phase: Phase,
    execute: (signal: AbortSignal, report: (operation: Operation) => void) => Promise<T>,
    finish: (result: T) => void,
  ) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const captured = token();
    const isCurrent = () => !controller.signal.aborted && captured === token();
    setOperation({ phase });
    setError(null);
    try {
      const result = await execute(controller.signal, (progress) => {
        if (isCurrent()) setOperation(progress);
      });
      if (isCurrent()) finish(result);
    } catch (e) {
      if (isCurrent()) setError({ phase, message: errorMessage(e) });
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setOperation(null);
    }
  }

  function deletePackage() {
    if (!deleting?.can_delete) return;
    return operate("deleting", (signal) => request(`/teacher/course/packages/${encodeURIComponent(deleting.key)}`, { method: "DELETE", signal }), () => {
      setDeleting(null);
      setPreview(null);
      setConfirmed(false);
      toast.add({ title: "课程包已删除", type: "success" });
      available.reload();
    });
  }

  function cleanupUnavailable() {
    return operate(
      "cleaning",
      (signal) =>
        request<CleanupUnavailableResult>("/teacher/course/packages/cleanup-unavailable", {
          method: "POST",
          signal,
        }),
      (result) => {
        setConfirmingCleanup(false);
        if (result.failed > 0 && result.removed > 0) {
          toast.add({
            title: `已清理 ${result.removed} 个无效交换区目录，另有 ${result.failed} 个清理失败`,
            type: "warning",
          });
        } else if (result.failed > 0) {
          toast.add({
            title: `有 ${result.failed} 个无效交换区目录清理失败，请检查文件占用或链接`,
            type: "error",
          });
        } else if (result.removed > 0) {
          toast.add({
            title: `已清理 ${result.removed} 个无效交换区目录`,
            type: "success",
          });
        } else {
          toast.add({
            title: "当前没有需要清理的无效交换区目录",
            type: "info",
          });
        }
        available.reload();
      },
    );
  }

  function inspectAvailable(packageKey: string) {
    if (pending.current) return;
    setPreview(null);
    setConfirmed(false);
    return operate(
      "validating",
      (signal) => request<Preview>(`${base}/imports/available/preview`, {
        method: "POST", body: JSON.stringify({ package_key: packageKey }), signal,
      }),
      (result) => {
        setAction(null);
        setPreview(result);
        setRequestKey(requestId());
        setSearch("");
        setChanges("all");
      },
    );
  }

  function apply() {
    if (!preview || !preview.can_apply || !confirmed) return;
    return operate(
      "applying",
      (signal) =>
        request(`${base}/imports/${encodeURIComponent(preview.id)}/apply`, {
          method: "POST",
          body: JSON.stringify({
            request_id: requestKey,
            expected_revision: preview.expected_revision,
          }),
          signal,
        }),
      () => {
        setPreview(null);
        setConfirmed(false);
        available.reload();
        toast.add({ title: "课程包已导入", type: "success" });
      },
    );
  }

  function choose(item: PackageItem, next: "create" | "update") {
    setSelected(item);
    setCourseName(item.name);
    setCourseId(courses.length === 1 ? String(courses[0].id) : "");
    setRequestKey(requestId());
    setError(null);
    setAction(next);
  }

  function createCourse() {
    if (!selected || !courseName.trim()) return;
    const title = courseName.trim();
    return operate("creating", signal => createCourseFromPackage(selected.key, title, requestKey, signal), result => {
      const resolvedName = result.name || title;
      setAction(null);
      toast.add({ title: `已创建课程「${resolvedName}」`, type: "success" });
      onCreated({ id: result.id, name: resolvedName });
    });
  }

  const searchText = search.trim().toLowerCase();
  const rows = Object.entries(preview?.diff ?? {}).filter(([key, row]) => {
    if (!(labels[key] ?? key).toLowerCase().includes(searchText)) return false;
    if (changes === "changed") return row.added.length + row.updated.length + row.removed.length > 0;
    if (changes === "added" || changes === "updated" || changes === "removed") {
      return row[changes].length > 0;
    }
    return true;
  });

  return (
    <>
      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !busy) setDeleting(null); }}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader><DialogTitle>删除导出的课程包</DialogTitle><DialogDescription>删除后仍可使用此前由它创建的课程，学生进度和成绩也会保留。</DialogDescription></DialogHeader>
          <p className="font-medium">{deleting?.name}</p><p className="break-all text-sm text-muted-foreground">{deleting?.directory}</p>
          <ErrorNotice message={error?.phase === "deleting" ? error.message : ""} />
          <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>取消</Button><Button variant="destructive" disabled={busy} onClick={() => void deletePackage()}><Trash2 />{busy ? "正在删除…" : "确认删除"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {adminMode && (
        <Dialog open={confirmingCleanup} onOpenChange={(open) => { if (!open && !busy) setConfirmingCleanup(false); }}>
          <DialogContent showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>清理无效交换区目录</DialogTitle>
              <DialogDescription>
                仅删除交换区中未通过格式/清单校验的无效目录，不会影响可用课程包与已导入课程。
              </DialogDescription>
            </DialogHeader>
            <p className="text-sm text-muted-foreground tabular-nums">
              当前检测到 {available.data?.unavailable ?? 0} 个无效交换区目录，清理后不可恢复。
            </p>
            {unavailableDetails.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-foreground">即将清理以下目录：</p>
                <ul
                  aria-label="待清理无效目录清单"
                  className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-amber-200/80 bg-amber-50/50 p-2.5 text-xs dark:border-amber-900/60 dark:bg-amber-950/20"
                >
                  {unavailableDetails.map((item, idx) => {
                    const dir = unavailableDirName(item, idx);
                    return (
                      <li
                        key={`${dir}-${idx}`}
                        className="flex flex-wrap items-baseline justify-between gap-2 rounded bg-background/85 px-2.5 py-1.5"
                      >
                        <span className="font-mono font-medium break-all text-foreground">
                          {dir}
                        </span>
                        <span className="text-muted-foreground">
                          {unavailableReason(item)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <ErrorNotice message={error?.phase === "cleaning" ? error.message : ""} />
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setConfirmingCleanup(false)}>
                <X aria-hidden="true" />
                取消
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => void cleanupUnavailable()}>
                {busy && operation?.phase === "cleaning" ? (
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Trash2 aria-hidden="true" />
                )}
                {busy && operation?.phase === "cleaning" ? "正在清理…" : "确认清理"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {adminMode ? (
        <>
          {!embedded && (
            <PageHeader
              title="课程包管理"
              description="管理交换目录中的全部导出包、历史共享包与预置包。"
            >
              <Button
                variant="outline"
                aria-label="刷新列表"
                disabled={busy || available.loading}
                onClick={available.reload}
              >
                <RefreshCw />
                刷新
              </Button>
            </PageHeader>
          )}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <TableSearch
              label="搜索课程包"
              placeholder="搜索名称、文件夹或导出教师"
              value={packageSearch}
              onValueChange={setPackageSearch}
            />
            <SelectField aria-label="课程包来源" value={scope} onValueChange={setScope}>
              <option value="all">全部课程包</option>
              <option value="exported">可删除导出包</option>
              <option value="mine">我的导出</option>
              <option value="shared">共享与预置包</option>
            </SelectField>
            <span id="admin-packages-columns" className="ml-auto" />
          </div>
          <ErrorNotice message={available.error} />
          {available.loading && <TableSkeleton />}
          {available.data && (
            <div className="overflow-hidden rounded-lg border bg-background">
              <ManagementTable
                toolsId="admin-packages-columns"
                paginate
                key={`${packageQuery}:${scope}`}
              >
                <TableHeader>
                  <TableRow>
                    <TableHead>课程包名称 / 目录</TableHead>
                    <TableHead>来源与权限</TableHead>
                    <TableHead>内容规模</TableHead>
                    <TableHead>导出或创建时间</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visiblePackages.map((item) => (
                    <TableRow key={item.key}>
                      <TableCell className="max-w-md py-2 whitespace-normal">
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span className="font-medium">{item.name}</span>
                        </div>
                        <p className="font-mono text-xs break-all text-muted-foreground">
                          {item.directory}
                        </p>
                      </TableCell>
                      <TableCell className="py-2">
                        <Badge variant={item.protected ? "secondary" : "outline"}>
                          {item.mine
                            ? "我的导出"
                            : item.exporter_name
                              ? `${item.exporter_name} 导出`
                              : item.protected
                                ? "预置"
                                : "共享课程包"}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2 font-mono text-xs tabular-nums">
                        {item.chapter_count} 章 · {item.question_count} 道题
                      </TableCell>
                      <TableCell className="py-2 font-mono text-xs text-muted-foreground">
                        {item.created_at ? formatTimestamp(item.created_at) : "—"}
                      </TableCell>
                      <TableCell className="py-2 text-right whitespace-nowrap">
                        <div className="flex flex-nowrap items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy || Boolean(preview)}
                            onClick={() => choose(item, "create")}
                          >
                            <Plus />
                            创建课程
                          </Button>
                          {courses.length > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy || Boolean(preview)}
                              onClick={() => choose(item, "update")}
                            >
                              <Upload />
                              更新课程
                            </Button>
                          )}
                          {item.can_delete && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-destructive hover:text-destructive"
                              disabled={busy || Boolean(preview)}
                              onClick={() => {
                                setDeleting(item);
                                setError(null);
                              }}
                            >
                              <Trash2 />
                              删除
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ManagementTable>
              {!visiblePackages.length && (
                <ListEmpty
                  title={
                    scope === "exported"
                      ? "暂无可删除的导出包"
                      : scope === "mine"
                        ? "还没有导出的课程包"
                        : "暂无可用的课程包"
                  }
                  filtered={Boolean(packageQuery) || scope !== "all"}
                  reset={() => {
                    setPackageSearch("");
                    setScope("all");
                  }}
                />
              )}
            </div>
          )}
          {available.data && available.data.unavailable > 0 ? (
            <div className="mt-4 space-y-2.5 border-t pt-3 text-sm text-muted-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 tabular-nums">
                  <TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>另有 {available.data.unavailable} 个交换区目录未通过格式或清单校验，暂不可用。</span>
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-expanded={unavailableOpen}
                    onClick={() => setUnavailableOpen((open) => !open)}
                  >
                    {unavailableOpen ? "收起详情" : "查看原因"}
                    {unavailableOpen ? (
                      <ChevronUp className="size-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="size-3.5" aria-hidden="true" />
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive hover:text-destructive"
                    disabled={busy || Boolean(preview)}
                    onClick={() => {
                      setError(null);
                      setConfirmingCleanup(true);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    清理无效目录
                  </Button>
                </div>
              </div>
              {unavailableOpen && (
                <div className="rounded-lg border border-amber-200/80 bg-amber-50/50 px-3.5 py-2.5 text-xs text-amber-950/90 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-100/90">
                  {unavailableDetails.length > 0 ? (
                    <ul className="space-y-1.5">
                      {unavailableDetails.map((item, idx) => {
                        const dir = unavailableDirName(item, idx);
                        return (
                          <li
                            key={`${dir}-${idx}`}
                            className="flex flex-wrap items-baseline justify-between gap-2 rounded bg-background/80 px-2.5 py-1.5"
                          >
                            <span className="font-mono font-medium break-all text-foreground">
                              {dir}
                            </span>
                            <span className="text-muted-foreground">
                              {unavailableReason(item)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="space-y-1">
                      <p>
                        检测到 {available.data.unavailable} 个交换区目录未通过课程包格式或清单校验，系统已自动跳过，不影响其他可用课程包。
                      </p>
                      <p className="text-muted-foreground">
                        常见原因包括缺少或损坏的 <code className="font-mono">manifest.yaml</code>、导出过程中断残留临时目录、清单版本不兼容或媒体资源缺失。可使用右侧「清理无效目录」移除无效目录，或检查服务器课程交换目录。
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </>
      ) : (
        <>
          {available.error && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <ErrorNotice message={available.error} />
              </div>
              <Button
                variant="outline"
                size="sm"
                aria-label="刷新列表"
                disabled={busy}
                onClick={available.reload}
              >
                <RefreshCw aria-hidden />
                重试
              </Button>
            </div>
          )}
          {onOpenGlobalPackages && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3.5 py-2 text-xs text-muted-foreground">
              <span>当前仅展示共享课程包与您本人导出的课程包；管理员可前往全站课程包统一管理与清理无效目录。</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={onOpenGlobalPackages}
              >
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
                前往全站课程包
              </Button>
            </div>
          )}
          <div className="hub-grid">
            {available.loading && !visiblePackages.length && <HubCardsSkeleton count={3} inline />}
            {visiblePackages.map((item) => {
              const sourceBadge = item.protected
                ? { label: "预置", variant: "warning" as const }
                : item.mine
                  ? { label: "我的导出", variant: "info" as const }
                  : { label: "共享课程包", variant: "secondary" as const };
              return (
                <Card
                  key={item.key}
                  className="hub-card justify-between transition-shadow hover:shadow-sm"
                >
                  <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <h2 className="truncate font-heading text-base font-bold" title={item.name}>
                        {item.name}
                      </h2>
                    </div>
                    <Badge variant={sourceBadge.variant} className="shrink-0">
                      {sourceBadge.label}
                    </Badge>
                  </CardHeader>

                  <CardContent className="space-y-1.5 pt-0 pb-3">
                    <p className="font-mono text-xs break-all text-muted-foreground">
                      {item.directory}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {item.chapter_count} 章 · {item.question_count} 题
                      {item.exporter_name ? ` · ${item.exporter_name}` : ""}
                      {item.created_at ? ` · ${formatTimestamp(item.created_at)}` : ""}
                    </p>
                  </CardContent>

                  <CardFooter className="flex flex-wrap items-center justify-end gap-1.5 border-t bg-muted/30 py-2.5">
                    {item.can_delete && (
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={busy || Boolean(preview)}
                        onClick={() => {
                          setDeleting(item);
                          setError(null);
                        }}
                      >
                        <Trash2 aria-hidden />
                        删除
                      </Button>
                    )}
                    {courses.length > 0 && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy || Boolean(preview)}
                        onClick={() => choose(item, "update")}
                      >
                        <RefreshCw aria-hidden />
                        更新已有课程
                      </Button>
                    )}
                    <Button
                      size="xs"
                      disabled={busy || Boolean(preview)}
                      onClick={() => choose(item, "create")}
                    >
                      <Plus aria-hidden />
                      以此建课
                    </Button>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
          {!available.loading && !available.error && !visiblePackages.length && (
            <ListEmpty
              title="暂无可用的课程包"
              description="可在课程卡片的更多操作中选择「导出课程包」。"
              filtered={Boolean(packageQuery)}
              reset={() => setPackageSearch("")}
            />
          )}
          {available.data?.unavailable ? (
            <div className="mt-4 rounded-lg border border-amber-200/80 bg-amber-50/50 px-3.5 py-2.5 text-sm dark:border-amber-900/60 dark:bg-amber-950/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-amber-950 dark:text-amber-100">
                  <TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>有 {available.data.unavailable} 份课程包暂不可用。</span>
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-expanded={unavailableOpen}
                  onClick={() => setUnavailableOpen((open) => !open)}
                >
                  {unavailableOpen ? "收起详情" : "查看原因"}
                  {unavailableOpen ? (
                    <ChevronUp className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>
              {unavailableOpen && (
                <div className="mt-2.5 space-y-2 border-t border-amber-200/70 pt-2.5 text-xs text-amber-950/90 dark:border-amber-900/50 dark:text-amber-100/90">
                  {unavailableDetails.length > 0 ? (
                    <ul className="space-y-1.5">
                      {unavailableDetails.map((item, idx) => {
                        const dir = unavailableDirName(item, idx);
                        return (
                          <li
                            key={`${dir}-${idx}`}
                            className="flex flex-wrap items-baseline justify-between gap-2 rounded bg-background/80 px-2.5 py-1.5"
                          >
                            <span className="font-mono font-medium break-all text-foreground">
                              {dir}
                            </span>
                            <span className="text-muted-foreground">
                              {unavailableReason(item)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="space-y-1">
                      <p>
                        当前交换目录中有 {available.data.unavailable} 个目录未通过格式或清单校验，系统已自动跳过，不影响其他可用课程包。
                      </p>
                      <p className="text-muted-foreground">
                        常见原因包括缺少或损坏的 <code className="font-mono">manifest.yaml</code>、导出中断残留目录、版本不兼容或媒体文件缺失。如需核对或清理，请联系管理员在「平台管理台 → 课程与班级 → 全站课程包」中处理。
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
      <Dialog open={action !== null} onOpenChange={open => { if (!open && !busy) setAction(null); }}>
        <DialogContent showCloseButton={!busy}><DialogHeader><DialogTitle>{action === "create" ? "从课程包创建课程" : "更新已有课程"}</DialogTitle>
          <DialogDescription>{selected?.name} · {selected?.chapter_count} 章 · {selected?.question_count} 道题</DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (action === "create") void createCourse(); else if (selected && courseId) void inspectAvailable(selected.key); }}>
            {action === "create" ? <><Label htmlFor="package-course-name">新课程名称</Label><Input id="package-course-name" value={courseName} onChange={e => setCourseName(e.target.value)} required maxLength={200} disabled={busy}/></> :
              <><Label htmlFor="package-target">目标课程</Label><SelectField className="w-full" id="package-target" value={courseId} onValueChange={setCourseId} disabled={busy}>
                <option value="">选择课程</option>{courses.map(c => <option key={c.id} value={c.id}>{c.teacher_name && adminMode ? `${c.name}（${c.teacher_name}）` : c.name}</option>)}</SelectField></>}
            <ErrorNotice message={error?.phase === "creating" || error?.phase === "validating" ? error.message : ""}/>
            <OperationProgress operation={operation}/>
            <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setAction(null)} type="button"><X aria-hidden />取消</Button>
              <Button type="submit" disabled={busy || (action === "create" ? !courseName.trim() : !courseId)}>{action === "create" ? <><Plus aria-hidden />创建课程</> : <><Eye aria-hidden />预览差异</>}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {preview ? (
        <Dialog open onOpenChange={open => { if (!open && !busy) setPreview(null); }}>
          <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl" showCloseButton={!busy}>
          <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
            <DialogTitle>导入差异</DialogTitle>
            <DialogDescription className="break-words">
              {preview.name} · {preview.package_version} → {courses.find(c => String(c.id) === courseId)?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
          <div className="toolbar">
            <div className="search">
              <Search size={16} aria-hidden="true" />
              <Input
                aria-label="搜索差异内容"
                placeholder="搜索内容类型"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <SelectField aria-label="变更类型" value={changes} onValueChange={setChanges}>
              <option value="all">全部变更</option>
              <option value="changed">仅显示有变化的内容</option>
              <option value="added">有新增</option>
              <option value="updated">有更新</option>
              <option value="removed">有移除</option>
            </SelectField>
          </div>
          <PaginatedRows rows={rows}>{visible => <Table>
            <TableHeader>
              <TableRow>
                <TableHead>内容</TableHead>
                <TableHead>新增</TableHead>
                <TableHead>更新</TableHead>
                <TableHead>移除</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(([key, row]) => (
                <TableRow key={key}>
                  <TableCell>{labels[key] ?? key}</TableCell>
                  <TableCell>{row.added.length}</TableCell>
                  <TableCell>{row.updated.length}</TableCell>
                  <TableCell>{row.removed.length}</TableCell>
                </TableRow>
              ))}
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-muted-foreground">
                    没有符合筛选条件的变更
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>}</PaginatedRows>
          {preview.learning_impact?.length ? (
            <div className="p-5 border-t">
              <h3 className="font-semibold mb-3">学习记录影响</h3>
              {preview.learning_impact.map((item, i) => (
                <p className="text-sm my-2" key={i}>
                  {labels[item.kind] ?? item.kind} · 涉及{" "}
                  {item.affected_records} 条记录：{item.reason}
                </p>
              ))}
            </div>
          ) : null}
          {preview.blockers?.length ? (
            <div className="p-5">
              <ErrorNotice message={preview.blockers.join("；")} />
            </div>
          ) : null}
          {preview.warnings?.length ? (
            <div className="p-5 text-amber-800 bg-amber-50">
              {preview.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          ) : null}
          </div>
          <div className="max-h-[45dvh] shrink-0 overflow-y-auto border-t p-4">
            <ErrorNotice message={error?.phase === "applying" ? error.message : ""} />
            <div className="flex items-center gap-2 mb-4">
              <Checkbox
                id="confirm-course-import"
                aria-labelledby="confirm-course-import-label"
                checked={confirmed}
                onCheckedChange={setConfirmed}
                disabled={busy || !preview.can_apply}
              />
              <Label htmlFor="confirm-course-import" id="confirm-course-import-label">
                我已核对差异，确认更新本课程及所有教学班的共享内容
              </Label>
            </div>
            <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setPreview(null)}><X aria-hidden />取消导入</Button><Button
              onClick={() => void apply()}
              disabled={!confirmed || busy || !preview.can_apply}
            >
              <Check aria-hidden />
              确认导入
            </Button></div>
            <OperationProgress operation={operation?.phase === "applying" ? operation : null} />
            <p className="hint mt-3">
              若课程已被其他操作修改，需要重新预览。导入不清除已有学习记录。
              预览有效期至{" "}
              {formatTimestamp(preview.expires_at)}。
            </p>
          </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
