import { Suspense, useState, type FormEvent } from "react";
import {
  Archive,
  ArchiveRestore,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  Copy,
  Ellipsis,
  ExternalLink,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  School,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { cn } from "cn";
import { ErrorNotice, PageHeader } from "@/components/common";
import { lazyRoute } from "@/components/route-error-boundary";
import { TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { api, errorMessage, request, token } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import { openTownPreview } from "@/lib/town-preview";
import { useResource } from "@/lib/use-resource";

const Students = lazyRoute(() =>
  import("@/pages/students").then((m) => ({ default: m.Students })),
);
const Teaching = lazyRoute(() =>
  import("@/pages/teaching").then((m) => ({ default: m.Teaching })),
);

export type ClassesHubTab = "roster" | "schedule";

export interface ClassesHubPageProps {
  courseId: number;
  isAdmin: boolean;
  selectedClassroomId: number | null;
  activeTab: ClassesHubTab;
  revision?: number;
  onSelectClassroom: (classroomId: number) => void;
  onTabChange: (tab: ClassesHubTab) => void;
  onCreateClass: () => void;
  onOpenAnalytics: (classroomId: number) => void;
  onChanged: () => void;
}

interface ManagedClass {
  id: number;
  course_id?: number;
  course_name?: string;
  teacher_id?: number;
  teacher_name?: string;
  name: string;
  join_code?: string;
  status: "active" | "archived" | "deleted";
  student_count: number;
  has_learning_records: boolean;
}

type ClassAction = "rename" | "archive" | "restore" | "delete";

const actionLabels: Record<ClassAction, string> = {
  rename: "改名",
  archive: "归档",
  restore: "恢复教学",
  delete: "正式删除",
};

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.add({ title: "班级加入码已复制", type: "success" });
  } catch {
    toast.add({ title: "复制失败，请选中加入码手动复制", type: "error" });
  }
}

function ClassesHubSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <span className="sr-only">正在加载教学班级…</span>
      <Card size="sm" className="w-full shrink-0 lg:w-[280px]">
        <CardHeader className="border-b">
          <Skeleton className="h-5 w-24" />
          <CardAction>
            <Skeleton className="h-7 w-20 rounded-lg" />
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-8 w-full rounded-lg" />
          <div className="space-y-2">
            {Array.from({ length: 3 }, (_, idx) => (
              <div key={idx} className="space-y-1.5 rounded-lg border p-2.5">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3.5 w-1/2" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card className="min-w-0 flex-1">
        <CardHeader className="border-b">
          <div className="space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-48" />
          </div>
          <CardAction>
            <div className="flex gap-2">
              <Skeleton className="h-7 w-24 rounded-lg" />
              <Skeleton className="h-7 w-24 rounded-lg" />
            </div>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-4 border-b pb-2.5">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-5 w-20" />
          </div>
          <div className="space-y-2 pt-2">
            {Array.from({ length: 4 }, (_, idx) => (
              <Skeleton key={idx} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function ClassesHubPage({
  courseId,
  isAdmin,
  selectedClassroomId,
  activeTab,
  revision = 0,
  onSelectClassroom,
  onTabChange,
  onCreateClass,
  onOpenAnalytics,
  onChanged,
}: ClassesHubPageProps) {
  const list = useResource<ManagedClass[]>(
    `/teacher/courses/${courseId}/classrooms`,
    revision,
  );
  const [listFilter, setListFilter] = useState<"active" | "archived">("active");
  const [syncedCourseId, setSyncedCourseId] = useState(courseId);
  const [syncedSelectedId, setSyncedSelectedId] = useState<number | null>(selectedClassroomId);
  const [hasInitializedFilter, setHasInitializedFilter] = useState(false);
  const [openingTownId, setOpeningTownId] = useState<number | null>(null);
  const [change, setChange] = useState<{ row: ManagedClass; action: ClassAction } | null>(null);

  if (syncedCourseId !== courseId) {
    setSyncedCourseId(courseId);
    setSyncedSelectedId(selectedClassroomId);
    setHasInitializedFilter(false);
    setListFilter("active");
    setChange(null);
  }

  const allRooms = list.data ?? [];
  const activeRooms = allRooms.filter((r) => r.status === "active");
  const archivedRooms = allRooms.filter((r) => r.status === "archived");
  const allVisibleRooms = [...activeRooms, ...archivedRooms];

  const selected =
    (selectedClassroomId !== null
      ? allVisibleRooms.find((r) => r.id === selectedClassroomId)
      : undefined) ??
    activeRooms[0] ??
    archivedRooms[0] ??
    null;

  if (list.data && !hasInitializedFilter) {
    setHasInitializedFilter(true);
    setSyncedSelectedId(selectedClassroomId);
    if (selected?.status === "archived") {
      setListFilter("archived");
    } else if (activeRooms.length === 0 && archivedRooms.length > 0) {
      setListFilter("archived");
    } else {
      setListFilter("active");
    }
  } else if (syncedSelectedId !== selectedClassroomId) {
    setSyncedSelectedId(selectedClassroomId);
    const matched =
      selectedClassroomId !== null
        ? allVisibleRooms.find((r) => r.id === selectedClassroomId)
        : undefined;
    if (matched) {
      setListFilter(matched.status === "archived" ? "archived" : "active");
    }
  }

  const visibleRooms = listFilter === "archived" ? archivedRooms : activeRooms;

  async function enterTown(id: number) {
    if (openingTownId !== null) return;
    const captured = token();
    setOpeningTownId(id);
    try {
      await openTownPreview(id);
    } catch (err) {
      if (captured === token()) {
        toast.add({ title: errorMessage(err), type: "error" });
      }
    } finally {
      setOpeningTownId(null);
    }
  }

  function handleFilterTabChange(nextValue: string) {
    const nextFilter = nextValue === "archived" ? "archived" : "active";
    setListFilter(nextFilter);
    const targetRooms = nextFilter === "archived" ? archivedRooms : activeRooms;
    if (targetRooms.length > 0 && !targetRooms.some((r) => r.id === selected?.id)) {
      onSelectClassroom(targetRooms[0].id);
    }
  }

  function handleActionSaved(mutated: { row: ManagedClass; action: ClassAction }) {
    toast.add({
      title: `${mutated.row.name} 已完成${actionLabels[mutated.action]}。`,
      type: "success",
    });
    setChange(null);

    if (mutated.action === "restore") {
      setListFilter("active");
      onSelectClassroom(mutated.row.id);
    } else if (mutated.action === "archive" && selected?.id === mutated.row.id) {
      const remainingActive = activeRooms.filter((r) => r.id !== mutated.row.id);
      if (remainingActive.length > 0) {
        onSelectClassroom(remainingActive[0].id);
      } else {
        setListFilter("archived");
      }
    } else if (mutated.action === "delete" && selected?.id === mutated.row.id) {
      const remainingSameTab = visibleRooms.filter((r) => r.id !== mutated.row.id);
      const remainingAny = allVisibleRooms.filter((r) => r.id !== mutated.row.id);
      const nextRoom = remainingSameTab[0] ?? remainingAny[0];
      if (nextRoom) {
        onSelectClassroom(nextRoom.id);
      }
    }

    list.reload();
    onChanged();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="班级与学生"
        description="管理本课程的教学班级、学生名单与章节开放安排。"
      />

      {list.error && !list.data ? (
        <div className="space-y-3">
          <ErrorNotice message={list.error} />
          <Button type="button" variant="outline" size="sm" onClick={list.reload}>
            <RefreshCw />
            重新加载班级
          </Button>
        </div>
      ) : list.loading && !list.data ? (
        <ClassesHubSkeleton />
      ) : allVisibleRooms.length === 0 ? (
        <Card>
          <CardContent className="py-6">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <School aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>尚未创建教学班级</EmptyTitle>
                <EmptyDescription>
                  创建教学班后，即可管理学生名单、分享加入码并按班级节奏开放章节。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button type="button" onClick={onCreateClass}>
                  <Plus />
                  创建第一个教学班
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <>
          <ErrorNotice message={list.error} />
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
            <Card size="sm" className="w-full shrink-0 lg:sticky lg:top-[84px] lg:w-[280px]">
              <CardHeader className="border-b">
                <CardTitle className="flex items-center gap-1.5">
                  <School className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span>教学班级</span>
                </CardTitle>
                <CardAction>
                  <Button type="button" size="sm" onClick={onCreateClass}>
                    <Plus />
                    创建班级
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-3">
                <Tabs value={listFilter} onValueChange={handleFilterTabChange}>
                  <TabsList variant="default" className="w-full" aria-label="班级状态筛选">
                    <TabsTrigger value="active" className="flex-1 text-xs">
                      教学中 ({activeRooms.length})
                    </TabsTrigger>
                    <TabsTrigger value="archived" className="flex-1 text-xs">
                      已归档 ({archivedRooms.length})
                    </TabsTrigger>
                  </TabsList>
                </Tabs>

                {visibleRooms.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
                    <span>
                      {listFilter === "archived" ? "暂无已归档班级" : "暂无教学中班级"}
                    </span>
                    {listFilter === "active" && (
                      <Button type="button" variant="outline" size="xs" onClick={onCreateClass}>
                        <Plus />
                        创建班级
                      </Button>
                    )}
                  </div>
                ) : (
                  <div
                    role="list"
                    aria-label={listFilter === "archived" ? "已归档班级列表" : "教学中班级列表"}
                    className="max-h-[calc(100dvh-280px)] space-y-1.5 overflow-y-auto pr-0.5"
                  >
                    {visibleRooms.map((room) => {
                      const isSelected = selected?.id === room.id;
                      const isActive = room.status === "active";
                      return (
                        <div
                          key={room.id}
                          role="listitem"
                          className={cn(
                            "flex items-center gap-1 rounded-lg border p-2 transition-colors",
                            isSelected
                              ? "border-primary/40 bg-primary/5 ring-1 ring-primary/20"
                              : "border-transparent hover:border-border hover:bg-muted/50",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectClassroom(room.id)}
                            aria-current={isSelected ? "true" : undefined}
                            className="min-w-0 flex-1 rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="block truncate font-medium text-foreground">
                              {room.name}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant={isSelected ? "secondary" : "outline"}
                                className="h-4.5 px-1.5 font-mono text-[11px] tabular-nums"
                              >
                                {room.student_count} 人
                              </Badge>
                              {isActive && room.join_code && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {room.join_code}
                                </span>
                              )}
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {isActive && room.join_code && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`复制${room.name}的加入码`}
                                onClick={() => void copyCode(room.join_code!)}
                              >
                                <Copy />
                              </Button>
                            )}
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`管理 ${room.name}`}
                                  />
                                }
                              >
                                <Ellipsis />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {isActive && (
                                  <DropdownMenuItem
                                    onClick={() => setChange({ row: room, action: "rename" })}
                                  >
                                    <Pencil />
                                    改名
                                  </DropdownMenuItem>
                                )}
                                {isActive && (
                                  <DropdownMenuItem
                                    onClick={() => setChange({ row: room, action: "archive" })}
                                  >
                                    <Archive />
                                    归档
                                  </DropdownMenuItem>
                                )}
                                {room.status === "archived" && (
                                  <DropdownMenuItem
                                    onClick={() => setChange({ row: room, action: "restore" })}
                                  >
                                    <ArchiveRestore />
                                    恢复教学
                                  </DropdownMenuItem>
                                )}
                                {(isAdmin || !room.has_learning_records) && (
                                  <DropdownMenuItem
                                    variant="destructive"
                                    onClick={() => setChange({ row: room, action: "delete" })}
                                  >
                                    <Trash2 />
                                    正式删除
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            {selected && (
              <Card className="min-w-0 flex-1">
                <CardHeader className="border-b">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-lg font-bold tracking-tight text-foreground">
                          {selected.name}
                        </h2>
                        <Badge variant={selected.status === "active" ? "success" : "secondary"}>
                          {selected.status === "active" ? "教学中" : "已归档"}
                        </Badge>
                        <Badge variant="outline" className="font-mono tabular-nums">
                          {selected.student_count} 人
                        </Badge>
                      </div>
                      {selected.status === "active" && selected.join_code && (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span>加入码</span>
                          <Badge
                            variant="outline"
                            className="select-all font-mono tracking-wider text-foreground"
                          >
                            {selected.join_code}
                          </Badge>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => void copyCode(selected.join_code!)}
                          >
                            <Copy />
                            复制加入码
                          </Button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selected.status === "active" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={openingTownId !== null}
                          aria-busy={openingTownId === selected.id}
                          onClick={() => void enterTown(selected.id)}
                        >
                          {openingTownId === selected.id ? (
                            <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                          ) : (
                            <ExternalLink />
                          )}
                          {openingTownId === selected.id ? "正在进入…" : "体验小镇"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenAnalytics(selected.id)}
                      >
                        <ChartNoAxesCombined />
                        学期统计
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <Tabs
                    value={activeTab}
                    onValueChange={(value) =>
                      onTabChange(value === "schedule" ? "schedule" : "roster")
                    }
                  >
                    <TabsList variant="line" aria-label="班级详情切换">
                      <TabsTrigger value="roster">
                        <Users aria-hidden="true" />
                        学生名单
                      </TabsTrigger>
                      <TabsTrigger value="schedule">
                        <CalendarDays aria-hidden="true" />
                        章节安排
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="roster" className="pt-3">
                      {activeTab === "roster" && (
                        <Suspense fallback={<TableSkeleton />}>
                          <Students
                            key={selected.id}
                            classroomId={selected.id}
                            archived={selected.status === "archived"}
                            embedded
                          />
                        </Suspense>
                      )}
                    </TabsContent>

                    <TabsContent value="schedule" className="pt-3">
                      {activeTab === "schedule" && (
                        <Suspense fallback={<TableSkeleton />}>
                          <Teaching
                            key={`${courseId}:${selected.id}`}
                            classroomId={selected.id}
                            courseId={courseId}
                            archived={selected.status === "archived"}
                            embedded
                          />
                        </Suspense>
                      )}
                    </TabsContent>
                  </Tabs>
                </CardContent>
              </Card>
            )}
          </div>
        </>
      )}

      {change && (
        <ClassActionDialog
          row={change.row}
          action={change.action}
          onClose={() => setChange(null)}
          onSaved={() => handleActionSaved(change)}
        />
      )}
    </div>
  );
}

function ClassActionDialog({
  row,
  action,
  onClose,
  onSaved,
}: {
  row: ManagedClass;
  action: ClassAction;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(row.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useDraft(busy || (action === "rename" && name !== row.name));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (action === "rename" && !name.trim())) return;
    setBusy(true);
    setError("");
    try {
      const url = `/teacher/classrooms/${row.id}`;
      if (action === "rename") {
        await request(url, { method: "PATCH", body: JSON.stringify({ name: name.trim() }) });
      } else if (action === "archive") {
        await api.post(`${url}/archive`, {});
      } else if (action === "restore") {
        await api.post(`${url}/restore`, {});
      } else {
        await api.delete(url);
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const ConfirmIcon =
    action === "delete"
      ? Trash2
      : action === "archive"
        ? Archive
        : action === "restore"
          ? ArchiveRestore
          : Check;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {actionLabels[action]} · {row.name}
          </DialogTitle>
          <DialogDescription>
            {action === "rename"
              ? "修改后本班学生看到新的班级名称。"
              : action === "archive"
                ? `当前班级有 ${row.student_count} 名学生。归档后班级离开教学中列表，学习记录继续保留。`
                : action === "restore"
                  ? `恢复后，${row.name} 将回到教学中列表，原班级成员（${row.student_count} 人）与加入码将重新生效。若部分学生已加入本课程其他在教班级，系统会阻止恢复并提示冲突名单。`
                  : `当前班级有 ${row.student_count} 名学生。正式删除会解除本班成员关系；学生账号和历史学习记录保留。`}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit} inert={busy}>
          <ErrorNotice message={error} />
          {action === "rename" && (
            <div className="field">
              <Label htmlFor="classes-hub-rename-input">班级名称</Label>
              <Input
                id="classes-hub-rename-input"
                maxLength={100}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              <X />
              取消
            </Button>
            <Button
              type="submit"
              variant={action === "delete" ? "destructive" : "default"}
              disabled={busy || (action === "rename" && !name.trim())}
            >
              {busy ? (
                <LoaderCircle className="animate-spin motion-reduce:animate-none" />
              ) : (
                <ConfirmIcon />
              )}
              {busy ? "处理中…" : `确认${actionLabels[action]}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
