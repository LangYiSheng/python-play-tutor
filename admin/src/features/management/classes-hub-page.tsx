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
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  DropdownMenuSeparator,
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
import { isTownPopupBlockedError, openTownPreview } from "@/lib/town-preview";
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
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-0"
    >
      <span className="sr-only">正在加载教学班级…</span>
      <div className="w-full shrink-0 space-y-3 border-b pb-5 lg:w-[260px] lg:border-r lg:border-b-0 lg:pr-5 lg:pb-0">
        <Skeleton className="h-8 w-full rounded-lg" />
        <div className="space-y-1.5">
          {Array.from({ length: 3 }, (_, idx) => (
            <div key={idx} className="space-y-1.5 rounded-lg px-3 py-2.5">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3.5 w-1/2" />
            </div>
          ))}
        </div>
      </div>
      <div className="min-w-0 flex-1 space-y-4 lg:pl-7">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-36" />
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="h-7 w-20 rounded-lg" />
          </div>
        </div>
        <div className="flex gap-4 border-b pb-2.5">
          <Skeleton className="h-5 w-20" />
          <Skeleton className="h-5 w-20" />
        </div>
        <div className="space-y-2 pt-2">
          {Array.from({ length: 4 }, (_, idx) => (
            <Skeleton key={idx} className="h-10 w-full rounded-lg" />
          ))}
        </div>
      </div>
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
  const [lastActiveClassroomId, setLastActiveClassroomId] = useState<number | null>(null);
  const [syncedCourseId, setSyncedCourseId] = useState(courseId);
  const [syncedSelectedId, setSyncedSelectedId] = useState<number | null>(selectedClassroomId);
  const [hasInitializedFilter, setHasInitializedFilter] = useState(false);
  const [openingTownId, setOpeningTownId] = useState<number | null>(null);
  const [change, setChange] = useState<{ row: ManagedClass; action: ClassAction } | null>(null);
  const [mountedTabs, setMountedTabs] = useState<{
    scopeKey: string;
    roster: boolean;
    schedule: boolean;
  }>(() => ({
    scopeKey: "",
    roster: false,
    schedule: false,
  }));

  if (syncedCourseId !== courseId) {
    setSyncedCourseId(courseId);
    setSyncedSelectedId(selectedClassroomId);
    setHasInitializedFilter(false);
    setListFilter("active");
    setLastActiveClassroomId(null);
    setChange(null);
  }

  const allRooms = list.data ?? [];
  const activeRooms = allRooms.filter((r) => r.status === "active");
  const archivedRooms = allRooms.filter((r) => r.status === "archived");
  const allVisibleRooms = [...activeRooms, ...archivedRooms];

  const initialMatched =
    (selectedClassroomId !== null
      ? allVisibleRooms.find((r) => r.id === selectedClassroomId)
      : undefined) ??
    activeRooms[0] ??
    archivedRooms[0] ??
    null;

  if (list.data && !hasInitializedFilter) {
    setHasInitializedFilter(true);
    setSyncedSelectedId(selectedClassroomId);
    if (initialMatched?.status === "archived") {
      setListFilter("archived");
    } else if (activeRooms.length === 0 && archivedRooms.length > 0) {
      setListFilter("archived");
    } else {
      setListFilter("active");
      if (initialMatched?.status === "active") {
        setLastActiveClassroomId(initialMatched.id);
      }
    }
  } else if (syncedSelectedId !== selectedClassroomId) {
    const matched =
      selectedClassroomId !== null
        ? allVisibleRooms.find((r) => r.id === selectedClassroomId)
        : undefined;
    if (matched) {
      setSyncedSelectedId(selectedClassroomId);
      setListFilter(matched.status === "archived" ? "archived" : "active");
      if (matched.status === "active") {
        setLastActiveClassroomId(matched.id);
      }
    } else if (selectedClassroomId === null) {
      setSyncedSelectedId(null);
    }
  }

  const visibleRooms = listFilter === "archived" ? archivedRooms : activeRooms;

  // Bind right-hand detail panel strictly to a valid classroom inside the current group
  const selected =
    (selectedClassroomId !== null
      ? visibleRooms.find((r) => r.id === selectedClassroomId)
      : undefined) ??
    (listFilter === "active" && lastActiveClassroomId !== null
      ? visibleRooms.find((r) => r.id === lastActiveClassroomId)
      : undefined) ??
    visibleRooms[0] ??
    null;

  const tabScopeKey = selected ? `${courseId}:${selected.id}` : "";
  const effectiveMountedTabs =
    mountedTabs.scopeKey === tabScopeKey
      ? {
          roster: mountedTabs.roster || activeTab === "roster",
          schedule: mountedTabs.schedule || activeTab === "schedule",
        }
      : {
          roster: activeTab === "roster",
          schedule: activeTab === "schedule",
        };

  if (!tabScopeKey && mountedTabs.scopeKey !== "") {
    setMountedTabs({
      scopeKey: "",
      roster: false,
      schedule: false,
    });
  } else if (
    tabScopeKey &&
    (mountedTabs.scopeKey !== tabScopeKey ||
      mountedTabs.roster !== effectiveMountedTabs.roster ||
      mountedTabs.schedule !== effectiveMountedTabs.schedule)
  ) {
    setMountedTabs({
      scopeKey: tabScopeKey,
      roster: effectiveMountedTabs.roster,
      schedule: effectiveMountedTabs.schedule,
    });
  }

  async function enterTown(id: number) {
    if (openingTownId !== null) return;
    const captured = token();
    setOpeningTownId(id);
    try {
      await openTownPreview(id);
    } catch (err) {
      if (captured === token()) {
        toast.add({
          title: errorMessage(err),
          type: isTownPopupBlockedError(err) ? "warning" : "error",
        });
      }
    } finally {
      setOpeningTownId(null);
    }
  }

  function handleSelectRoom(room: ManagedClass) {
    if (room.status === "active") {
      setLastActiveClassroomId(room.id);
    }
    onSelectClassroom(room.id);
  }

  function handleFilterTabChange(nextValue: string) {
    const nextFilter = nextValue === "archived" ? "archived" : "active";
    if (nextFilter === listFilter) return;
    if (listFilter === "active" && selected?.status === "active") {
      setLastActiveClassroomId(selected.id);
    }
    setListFilter(nextFilter);
    const targetRooms = nextFilter === "archived" ? archivedRooms : activeRooms;
    if (targetRooms.length === 0) return;
    const nextRoom =
      nextFilter === "active" && lastActiveClassroomId !== null
        ? (targetRooms.find((r) => r.id === lastActiveClassroomId) ?? targetRooms[0])
        : targetRooms[0];
    if (nextRoom && nextRoom.id !== selectedClassroomId) {
      onSelectClassroom(nextRoom.id);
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
      setLastActiveClassroomId(mutated.row.id);
      onSelectClassroom(mutated.row.id);
    } else if (mutated.action === "archive" && selected?.id === mutated.row.id) {
      const remainingActive = activeRooms.filter((r) => r.id !== mutated.row.id);
      if (remainingActive.length > 0) {
        setLastActiveClassroomId(remainingActive[0].id);
        onSelectClassroom(remainingActive[0].id);
      } else {
        setLastActiveClassroomId(null);
        setListFilter("archived");
      }
    } else if (mutated.action === "delete" && selected?.id === mutated.row.id) {
      const remainingSameTab = visibleRooms.filter((r) => r.id !== mutated.row.id);
      const remainingAny = allVisibleRooms.filter((r) => r.id !== mutated.row.id);
      const nextRoom = remainingSameTab[0] ?? remainingAny[0];
      if (nextRoom) {
        if (nextRoom.status === "active") {
          setLastActiveClassroomId(nextRoom.id);
        } else if (lastActiveClassroomId === mutated.row.id) {
          setLastActiveClassroomId(null);
        }
        onSelectClassroom(nextRoom.id);
      } else {
        setLastActiveClassroomId(null);
      }
    }

    list.reload();
    onChanged();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="班级与教学安排"
        description="按教学班管理学生名单、密码与进度重置，以及各章节的开放与定时安排。"
      >
        <Button type="button" size="sm" onClick={onCreateClass}>
          <Plus />
          创建教学班
        </Button>
      </PageHeader>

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
        <div className="border-t py-10">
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
        </div>
      ) : (
        <>
          <ErrorNotice message={list.error} />
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-0">
            <aside
              aria-label="班级列表导航"
              className="w-full shrink-0 space-y-3 border-b pb-5 lg:sticky lg:top-0 lg:w-[260px] lg:border-r lg:border-b-0 lg:pr-5 lg:pb-0"
            >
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
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-lg bg-muted/35 px-3 py-6 text-center text-xs text-muted-foreground">
                  <span>
                    {listFilter === "archived" ? "暂无已归档班级" : "暂无教学中班级"}
                  </span>
                  {listFilter === "active" && (
                    <Button type="button" variant="outline" size="xs" onClick={onCreateClass}>
                      <Plus />
                      创建教学班
                    </Button>
                  )}
                </div>
              ) : (
                <ul
                  aria-label={listFilter === "archived" ? "已归档班级列表" : "教学中班级列表"}
                  className="max-h-[calc(100dvh-220px)] space-y-1 overflow-y-auto"
                >
                  {visibleRooms.map((room) => {
                    const isSelected = selected?.id === room.id;
                    const isActive = room.status === "active";
                    return (
                      <li key={room.id}>
                        <button
                          type="button"
                          onClick={() => handleSelectRoom(room)}
                          aria-current={isSelected ? "true" : undefined}
                          className={cn(
                            "relative w-full rounded-lg px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            isSelected
                              ? "bg-primary/8 font-medium text-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-primary"
                              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                "min-w-0 truncate text-sm",
                                isSelected ? "font-semibold text-foreground" : "font-medium text-foreground/85",
                              )}
                            >
                              {room.name}
                            </span>
                            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                              {room.student_count} 人
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {isActive ? (
                              room.join_code ? (
                                <span className="font-mono">加入码 {room.join_code}</span>
                              ) : (
                                <span>教学中</span>
                              )
                            ) : (
                              <span>已归档（只读）</span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </aside>

            {selected ? (
              <section className="min-w-0 flex-1 space-y-4 lg:pl-7">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-semibold tracking-tight text-foreground">
                      {selected.name}
                    </h2>
                    <Badge variant={selected.status === "active" ? "success" : "secondary"}>
                      {selected.status === "active" ? "教学中" : "已归档 · 只读查阅"}
                    </Badge>
                    {selected.status === "active" && selected.join_code && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="font-mono"
                        onClick={() => void copyCode(selected.join_code!)}
                      >
                        <Copy />
                        加入码 {selected.join_code}
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {selected.status === "active" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={openingTownId !== null}
                        aria-busy={openingTownId === selected.id}
                        onClick={() => void enterTown(selected.id)}
                      >
                        {openingTownId === selected.id ? (
                          <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                        ) : (
                          <ExternalLink />
                        )}
                        {openingTownId === selected.id ? "正在进入…" : "体验本班小镇"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => onOpenAnalytics(selected.id)}
                    >
                      <ChartNoAxesCombined />
                      学期统计
                    </Button>
                    {selected.status === "archived" && (
                      <Button
                        type="button"
                        size="xs"
                        onClick={() => setChange({ row: selected, action: "restore" })}
                      >
                        <ArchiveRestore />
                        恢复教学
                      </Button>
                    )}
                    {(selected.status === "active" ||
                      isAdmin ||
                      !selected.has_learning_records) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              aria-label={`管理 ${selected.name}`}
                              title="更多班级操作"
                            />
                          }
                        >
                          <Ellipsis aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {selected.status === "active" && (
                            <DropdownMenuItem
                              onClick={() => setChange({ row: selected, action: "rename" })}
                            >
                              <Pencil aria-hidden="true" />
                              改名
                            </DropdownMenuItem>
                          )}
                          {selected.status === "active" && (
                            <DropdownMenuItem
                              onClick={() => setChange({ row: selected, action: "archive" })}
                            >
                              <Archive aria-hidden="true" />
                              归档班级
                            </DropdownMenuItem>
                          )}
                          {selected.status === "active" &&
                            (isAdmin || !selected.has_learning_records) && (
                              <DropdownMenuSeparator />
                            )}
                          {(isAdmin || !selected.has_learning_records) && (
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => setChange({ row: selected, action: "delete" })}
                            >
                              <Trash2 aria-hidden="true" />
                              删除班级
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>

                {selected.status === "archived" && (
                  <Alert variant="warning" role="status">
                    <Archive className="size-4" aria-hidden="true" />
                    <AlertDescription className="text-amber-950 dark:text-amber-100">
                      此班级已归档，当前处于只读模式，可查阅历史学生名单、章节开放记录与成绩报表。
                    </AlertDescription>
                  </Alert>
                )}

                <Tabs
                  value={activeTab}
                  onValueChange={(value) =>
                    onTabChange(value === "schedule" ? "schedule" : "roster")
                  }
                >
                  <TabsList variant="line" aria-label="班级详情切换">
                    <TabsTrigger value="roster" className="gap-1.5">
                      <Users aria-hidden="true" />
                      <span>学生名单</span>
                      <Badge
                        variant="secondary"
                        className="h-5 px-1.5 font-mono text-[11px] tabular-nums"
                      >
                        {selected.student_count}
                      </Badge>
                    </TabsTrigger>
                    <TabsTrigger value="schedule" className="gap-1.5">
                      <CalendarDays aria-hidden="true" />
                      <span>章节安排</span>
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="roster" keepMounted className="pt-4 animate-none!">
                    {effectiveMountedTabs.roster && (
                      <Suspense fallback={<TableSkeleton />}>
                        <Students
                          key={selected.id}
                          classroomId={selected.id}
                          courseId={courseId}
                          archived={selected.status === "archived"}
                          embedded
                          onRosterChanged={() => {
                            list.reload();
                            onChanged();
                          }}
                        />
                      </Suspense>
                    )}
                  </TabsContent>

                  <TabsContent value="schedule" keepMounted className="pt-4 animate-none!">
                    {effectiveMountedTabs.schedule && (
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
              </section>
            ) : (
              <section
                aria-label={
                  listFilter === "archived" ? "已归档班级空状态" : "教学中班级空状态"
                }
                className="min-w-0 flex-1 py-10 lg:pl-7"
              >
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {listFilter === "archived" ? (
                        <Archive aria-hidden="true" />
                      ) : (
                        <School aria-hidden="true" />
                      )}
                    </EmptyMedia>
                    <EmptyTitle>
                      {listFilter === "archived"
                        ? "当前暂无已归档班级"
                        : "当前暂无教学中班级"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {listFilter === "archived"
                        ? "当前课程尚无已归档的历史班级。归档后的班级会在此以只读模式保留学生名单、章节安排与成绩记录。"
                        : "当前课程暂无在教班级，你可以创建新教学班，或切换到「已归档」以只读模式查阅历史班级记录。"}
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    {listFilter === "archived" ? (
                      activeRooms.length > 0 ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleFilterTabChange("active")}
                        >
                          切回「教学中」
                        </Button>
                      ) : (
                        <Button type="button" onClick={onCreateClass}>
                          <Plus />
                          创建教学班
                        </Button>
                      )
                    ) : (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button type="button" onClick={onCreateClass}>
                          <Plus />
                          创建教学班
                        </Button>
                        {archivedRooms.length > 0 && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleFilterTabChange("archived")}
                          >
                            查看已归档班级
                          </Button>
                        )}
                      </div>
                    )}
                  </EmptyContent>
                </Empty>
              </section>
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
