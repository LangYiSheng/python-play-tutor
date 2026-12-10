import { Suspense, useCallback, useState } from "react";
import {
  BookOpen,
  ListTodo,
  Package,
  Presentation,
  RefreshCw,
  School,
  ShieldCheck,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/common";
import { lazyRoute } from "@/components/route-error-boundary";
import { TableSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Classroom, CourseInstance } from "@/lib/types";
import type { useResource } from "@/lib/use-resource";

const GlobalCourses = lazyRoute(() =>
  import("./global-courses").then((m) => ({ default: m.GlobalCourses })),
);
const ClassroomManagement = lazyRoute(() =>
  import("./classrooms").then((m) => ({ default: m.ClassroomManagement })),
);
const Packages = lazyRoute(() =>
  import("@/pages/packages").then((m) => ({ default: m.Packages })),
);
const Accounts = lazyRoute(() =>
  import("./accounts").then((m) => ({ default: m.Accounts })),
);
const Synthesis = lazyRoute(() =>
  import("@/pages/synthesis").then((m) => ({ default: m.Synthesis })),
);
const Judge = lazyRoute(() =>
  import("@/pages/judge").then((m) => ({ default: m.Judge })),
);

type CourseResource = ReturnType<typeof useResource<CourseInstance[]>>;

export type AdminCoursesTab = "global-courses" | "global-classes" | "global-packages";

export function AdminCoursesHub({
  activeTab,
  onTabChange,
  courses,
  classes,
  exporting,
  exportCourse,
  packageRevision,
  onOpenCourse,
  onOpenClass,
  onOpenAnalytics,
  onChanged,
}: {
  activeTab: AdminCoursesTab;
  onTabChange: (tab: AdminCoursesTab) => void;
  courses: CourseResource;
  classes: Classroom[];
  exporting: number | null;
  exportCourse: (course: CourseInstance) => Promise<void>;
  packageRevision: number;
  onOpenCourse: (id: number) => void;
  onOpenClass: (id: number) => void;
  onOpenAnalytics: (id: number) => void;
  onChanged: () => void;
}) {
  return (
    <div className="space-y-4">
      <PageHeader
        title="课程与班级"
        description="统一管理全站课程实例、教学班级与交换区课程包。"
      />
      <Tabs
        value={activeTab}
        onValueChange={(v) => onTabChange(v as AdminCoursesTab)}
      >
        <TabsList variant="line" aria-label="课程与班级分类">
          <TabsTrigger value="global-courses">
            <BookOpen aria-hidden />
            全站课程
          </TabsTrigger>
          <TabsTrigger value="global-classes">
            <School aria-hidden />
            教学班级
          </TabsTrigger>
          <TabsTrigger value="global-packages">
            <Package aria-hidden />
            全站课程包
          </TabsTrigger>
        </TabsList>

        <TabsContent value="global-courses" className="animate-none! pt-4">
          {activeTab === "global-courses" && (
            <Suspense fallback={<TableSkeleton />}>
              <GlobalCourses
                embedded
                courses={courses}
                classes={classes}
                exporting={exporting}
                exportCourse={exportCourse}
                onOpen={onOpenCourse}
              />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="global-classes" className="animate-none! pt-4">
          {activeTab === "global-classes" && (
            <Suspense fallback={<TableSkeleton />}>
              <ClassroomManagement
                embedded
                isAdmin
                onOpen={onOpenClass}
                onOpenAnalytics={onOpenAnalytics}
                onOpenCourse={onOpenCourse}
                onChanged={onChanged}
              />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="global-packages" className="animate-none! pt-4">
          {activeTab === "global-packages" && (
            <Suspense fallback={<TableSkeleton />}>
              <Packages
                adminMode
                embedded
                revision={packageRevision}
                courses={courses.data ?? []}
                onCreated={courses.reload}
              />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export type AdminAccountsTab = "teachers" | "accounts";

export function AdminAccountsHub({
  activeTab,
  onTabChange,
  onChanged,
}: {
  activeTab: AdminAccountsTab;
  onTabChange: (tab: AdminAccountsTab) => void;
  onChanged: () => void;
}) {
  return (
    <div className="space-y-4">
      <PageHeader
        title="用户账号"
        description="管理全站教师与学生账号状态、密码重置与所属班级。"
      />
      <Tabs
        value={activeTab}
        onValueChange={(v) => onTabChange(v as AdminAccountsTab)}
      >
        <TabsList variant="line" aria-label="用户账号分类">
          <TabsTrigger value="teachers">
            <Presentation aria-hidden />
            教师账号
          </TabsTrigger>
          <TabsTrigger value="accounts">
            <Users aria-hidden />
            学生账号
          </TabsTrigger>
        </TabsList>

        <TabsContent value="teachers" className="animate-none! pt-4">
          {activeTab === "teachers" && (
            <Suspense fallback={<TableSkeleton />}>
              <Accounts embedded role="teacher" onChanged={onChanged} />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="accounts" className="animate-none! pt-4">
          {activeTab === "accounts" && (
            <Suspense fallback={<TableSkeleton />}>
              <Accounts embedded role="student" onChanged={onChanged} />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

export type AdminOpsTab = "global-synthesis" | "global-judge";

export function AdminOpsHub({
  activeTab,
  onTabChange,
  onOpenCourse,
  onOpenSettings,
}: {
  activeTab: AdminOpsTab;
  onTabChange: (tab: AdminOpsTab) => void;
  onOpenCourse: (courseId: number) => void;
  onOpenSettings: () => void;
}) {
  const [refreshToken, setRefreshToken] = useState(0);
  const [liveStatus, setLiveStatus] = useState<{
    updatedAt: string;
    refreshing: boolean;
  }>({ updatedAt: "", refreshing: false });

  const handleLiveStatus = useCallback(
    (next: { updatedAt: string; refreshing: boolean }) => {
      setLiveStatus((prev) =>
        prev.updatedAt === next.updatedAt && prev.refreshing === next.refreshing
          ? prev
          : next,
      );
    },
    [],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="任务与判题运维"
        description="查看全站讲稿/AI 后台生成队列与代码评测服务状态。"
      />
      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          setLiveStatus({ updatedAt: "", refreshing: false });
          onTabChange(v as AdminOpsTab);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border">
          <TabsList
            variant="line"
            aria-label="运维分类"
            className="w-auto border-b-0"
          >
            <TabsTrigger value="global-synthesis">
              <ListTodo aria-hidden />
              后台任务队列
            </TabsTrigger>
            <TabsTrigger value="global-judge">
              <ShieldCheck aria-hidden />
              判题服务与提交
            </TabsTrigger>
          </TabsList>
          <div className="flex items-center gap-2.5 pb-1.5">
            {liveStatus.updatedAt && (
              <span
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
                aria-live="polite"
              >
                <span
                  className="size-1.5 rounded-full bg-emerald-600"
                  aria-hidden="true"
                />
                上次更新 {liveStatus.updatedAt}
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRefreshToken((n) => n + 1)}
            >
              <RefreshCw
                className={liveStatus.refreshing ? "animate-spin" : ""}
                aria-hidden="true"
              />
              刷新
            </Button>
          </div>
        </div>

        <TabsContent value="global-synthesis" className="animate-none! pt-4">
          {activeTab === "global-synthesis" && (
            <Suspense fallback={<TableSkeleton />}>
              <Synthesis
                embedded
                refreshToken={refreshToken}
                onLiveStatusChange={handleLiveStatus}
                onOpenCourse={onOpenCourse}
                onOpenSettings={onOpenSettings}
              />
            </Suspense>
          )}
        </TabsContent>

        <TabsContent value="global-judge" className="animate-none! pt-4">
          {activeTab === "global-judge" && (
            <Suspense fallback={<TableSkeleton />}>
              <Judge
                embedded
                canManage
                refreshToken={refreshToken}
                onLiveStatusChange={handleLiveStatus}
              />
            </Suspense>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
