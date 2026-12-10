import { TablePreferences } from "@/components/management-table";
import { RouteErrorBoundary, lazyRoute } from "@/components/route-error-boundary";
import brandIconUrl from "@/assets/favicon.svg";
import { useState, useEffect, useCallback, useMemo, Suspense } from "react";
import {
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  Compass,
  ExternalLink,
  FileQuestionMark,
  Inbox,
  KeyRound,
  LayoutDashboard,
  ListTodo,
  LoaderCircle,
  LogOut,
  Mic,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Presentation,
  School,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/select-field";
import { Separator } from "@/components/ui/separator";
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
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { ErrorNotice, Empty } from "@/components/common";
import {
  AppShellSkeleton,
  DashboardSkeleton,
  GraphSkeleton,
  GuideSkeleton,
  SettingsSkeleton,
  TableSkeleton,
  WorkspaceSkeleton,
} from "@/components/skeletons";
import { PasswordDialog } from "@/components/password-dialog";
import { toast } from "@/components/ui/toast";
import { api, errorMessage, setToken, token } from "@/lib/api";
import {
  analyticsScopeKey,
  analyticsScopesEqual,
  clearAnalyticsScopeStorage,
  hasExplicitAnalyticsScope,
  isAnalyticsPage,
  parseClassroomIdParam,
  readAnalyticsScope,
  readHistoryAnalyticsScope,
  readStoredAnalyticsScope,
  writeAnalyticsScope,
  writeStoredAnalyticsScope,
  type AnalyticsScope,
} from "@/lib/analytics-scope";
import { clearAssemblyDraftStorage } from "@/features/assessments/assembly-draft-storage";
import { clearCourseInsightsCache } from "@/features/analytics/use-course-insights";
import {
  GlobalInboxSheet,
  useCourseInboxBadge,
  type InboxTab,
} from "@/features/inbox/global-inbox-sheet";
import type { ChapterStudioView } from "@/features/chapter-studio/chapter-studio-page";
import type { AnalyticsHubTab } from "@/features/analytics/analytics-hub-page";
import type { ClassesHubTab } from "@/features/management/classes-hub-page";
import { DraftProvider, useCanLeave } from "@/lib/drafts";
import { openTownPreview } from "@/lib/town-preview";
import type { User, Classroom, CourseInstance } from "@/lib/types";
import { CoursePicker } from "@/pages/course-workspace";
import type { GuideTarget } from "@/pages/course-guide";
import { useResource } from "@/lib/use-resource";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Login } from "@/pages/login";

const MyVoicesDialog = lazyRoute(() =>
  import("@/features/voices/my-voices-dialog").then((m) => ({
    default: m.MyVoicesDialog,
  })),
);
const CourseOverview = lazyRoute(() =>
  import("@/pages/course-overview").then((m) => ({ default: m.CourseOverview })),
);
const ChapterStudioPage = lazyRoute(() =>
  import("@/features/chapter-studio/chapter-studio-page").then((m) => ({
    default: m.ChapterStudioPage,
  })),
);
const ClassesHubPage = lazyRoute(() =>
  import("@/features/management/classes-hub-page").then((m) => ({
    default: m.ClassesHubPage,
  })),
);
const AnalyticsHubPage = lazyRoute(() =>
  import("@/features/analytics/analytics-hub-page").then((m) => ({
    default: m.AnalyticsHubPage,
  })),
);
const Assessments = lazyRoute(() =>
  import("@/features/assessments/assessments-page").then((m) => ({
    default: m.AssessmentsPage,
  })),
);
const Packages = lazyRoute(() =>
  import("@/pages/packages").then((m) => ({ default: m.Packages })),
);
const Synthesis = lazyRoute(() =>
  import("@/pages/synthesis").then((m) => ({ default: m.Synthesis })),
);
const Judge = lazyRoute(() =>
  import("@/pages/judge").then((m) => ({ default: m.Judge })),
);
const ClassroomManagement = lazyRoute(() =>
  import("@/features/management/classrooms").then((m) => ({
    default: m.ClassroomManagement,
  })),
);
const Accounts = lazyRoute(() =>
  import("@/features/management/accounts").then((m) => ({
    default: m.Accounts,
  })),
);
const GlobalCourses = lazyRoute(() =>
  import("@/features/management/global-courses").then((m) => ({
    default: m.GlobalCourses,
  })),
);
const GlobalOverview = lazyRoute(() =>
  import("@/features/management/overview").then((m) => ({
    default: m.GlobalOverview,
  })),
);
const GlobalSettings = lazyRoute(() =>
  import("@/features/management/settings").then((m) => ({
    default: m.GlobalSettings,
  })),
);

const globalNav = [
  { key: "overview", title: "全局概览", icon: ChartNoAxesCombined, group: "概览" },
  { key: "global-courses", title: "课程管理", icon: BookOpen, group: "课程与资源" },
  { key: "global-classes", title: "班级管理", icon: School, group: "课程与资源" },
  { key: "global-packages", title: "课程包管理", icon: Package, group: "课程与资源" },
  { key: "teachers", title: "教师管理", icon: Presentation, group: "账号管理" },
  { key: "accounts", title: "学生管理", icon: Users, group: "账号管理" },
  { key: "global-synthesis", title: "任务管理", icon: ListTodo, group: "运维与设置" },
  { key: "global-judge", title: "评测管理", icon: ShieldCheck, group: "运维与设置" },
  { key: "system", title: "全站设置", icon: Settings, group: "运维与设置" },
] as const;

const coursePrimaryNav = [
  { key: "guide", title: "课程概览", icon: Compass, group: "备课" },
  { key: "courseware", title: "备课与章节", icon: BookOpen, group: "备课" },
  { key: "assessments", title: "题库与组卷", icon: FileQuestionMark, group: "备课" },
  { key: "classes", title: "班级与学生", icon: School, group: "教学" },
  { key: "insights", title: "学期统计", icon: ChartNoAxesCombined, group: "教学" },
] as const;

const courseSubRoutes = [
  { key: "content-graph", title: "知识图谱" },
  { key: "videos", title: "课程视频" },
  { key: "activities", title: "备课与章节" },
  { key: "students", title: "学生名单" },
  { key: "teaching", title: "章节安排" },
  { key: "details", title: "任务点明细" },
  { key: "grades", title: "学生成绩" },
  { key: "mistakes", title: "错题与薄弱点" },
  { key: "assistant-stats", title: "AI 助教统计" },
  { key: "judge", title: "判题监控" },
  { key: "synthesis", title: "任务管理" },
] as const;

const courseAllKeys = new Set<string>([
  ...coursePrimaryNav.map((n) => n.key),
  ...courseSubRoutes.map((n) => n.key),
]);

const defaultClassNames = [
  "一班",
  "二班",
  "三班",
  "四班",
  "五班",
  "六班",
  "七班",
  "八班",
  "九班",
  "十班",
];
function nextClassName(existingNames: string[]) {
  const taken = new Set(existingNames.map((name) => name.trim()));
  return (
    defaultClassNames.find((candidate) => !taken.has(candidate)) ??
    `${existingNames.length + 1}班`
  );
}

const hubNav = [
  { key: "courses", title: "我的课程", icon: School },
  { key: "packages", title: "课程包管理", icon: Package },
] as const;

const allRouteKeys = [
  ...hubNav.map((n) => n.key),
  ...globalNav.map((n) => n.key),
  ...coursePrimaryNav.map((n) => n.key),
  ...courseSubRoutes.map((n) => n.key),
] as const;
type Page = (typeof allRouteKeys)[number];

const legacyCoursewareRoutes = ["curriculum", "materials", "content-list"];

function currentPage(): Page {
  const part = location.pathname.split("/")[2];
  if (part === "packages" && location.search) {
    history.replaceState({}, "", "/teacher/packages");
  }
  if (part === "content-review") {
    const params = new URLSearchParams(location.search);
    const rawMaterial = params.get("material_id") ?? "";
    const id = Number(rawMaterial);
    const initialReview = {
      materialId:
        /^\d+$/.test(rawMaterial) && Number.isSafeInteger(id) && id > 0
          ? id
          : undefined,
    };
    history.replaceState(
      { ...history.state, initialReview },
      "",
      "/teacher/content-graph?" + params,
    );
    return "content-graph";
  }
  if (part === "classroom") {
    const url = new URL(location.href);
    url.pathname = "/teacher/classes";
    history.replaceState(history.state, "", url);
    return "classes";
  }
  if (part === "questions" || legacyCoursewareRoutes.includes(part)) {
    const url = new URL(location.href);
    const next =
      part === "questions" || url.searchParams.get("tab") === "questions"
        ? "assessments"
        : "courseware";
    url.pathname = `/teacher/${next}`;
    if (next === "assessments") url.searchParams.set("tab", "bank");
    else url.searchParams.delete("tab");
    history.replaceState(history.state, "", url);
    return next;
  }
  return allRouteKeys.includes(part as Page) ? (part as Page) : "courses";
}

function clearClassroomStorage(userId?: number) {
  const prefix = userId !== undefined ? `classroom:${userId}` : "classroom:";
  const keys: string[] = [];
  for (let i = 0; i < sessionStorage.length; i += 1) {
    const key = sessionStorage.key(i);
    if (
      key &&
      (key === prefix ||
        key.startsWith(`${prefix}:`) ||
        (userId === undefined && key.startsWith(prefix)))
    ) {
      keys.push(key);
    }
  }
  for (const key of keys) sessionStorage.removeItem(key);
}

function returnToCourses() {
  history.replaceState({}, "", "/teacher/courses");
  return "courses" as const;
}

export default function App() {
  return (
    <DraftProvider>
      <Workbench />
    </DraftProvider>
  );
}

function pageFallback(target: Page) {
  if (target === "content-graph") return <GraphSkeleton />;
  if (
    target === "courseware" ||
    target === "videos" ||
    target === "activities"
  ) {
    return <WorkspaceSkeleton />;
  }
  if (
    target === "insights" ||
    target === "details" ||
    target === "grades" ||
    target === "mistakes" ||
    target === "assistant-stats"
  ) {
    return <DashboardSkeleton />;
  }
  if (target === "system") return <SettingsSkeleton />;
  if (target === "guide") return <GuideSkeleton />;
  return <TableSkeleton />;
}

const ANALYTICS_DRILLDOWN_PARAMS = [
  "kp",
  "question",
  "p_material",
  "p_page",
  "q_page",
  "s_page",
  "m_student",
  "m_material",
  "m_page_no",
  "m_question",
  "m_q_source",
  "m_from",
  "m_to",
  "m_page",
  "from",
] as const;

function isStudioRoute(page: Page): boolean {
  return (
    page === "courseware" ||
    page === "activities" ||
    page === "content-graph" ||
    page === "videos"
  );
}

function isClassesRoute(page: Page): boolean {
  return page === "classes" || page === "students" || page === "teaching";
}

function isAnalyticsHubRoute(page: Page): page is AnalyticsHubTab {
  return (
    page === "insights" ||
    page === "details" ||
    page === "grades" ||
    page === "mistakes" ||
    page === "assistant-stats" ||
    page === "judge"
  );
}

function studioInitialView(page: Page): ChapterStudioView {
  if (page === "content-graph") return "graph";
  if (page === "videos") return "videos";
  return "chapter";
}

function pageTitle(page: Page): string {
  const g = globalNav.find((n) => n.key === page);
  if (g) return g.title;
  const p = coursePrimaryNav.find((n) => n.key === page);
  if (p) return p.title;
  const s = courseSubRoutes.find((n) => n.key === page);
  if (s) return s.title;
  const h = hubNav.find((n) => n.key === page);
  return h?.title ?? "";
}

function Workbench() {
  const [user, setUser] = useState<User | null>(null),
    [classes, setClasses] = useState<Classroom[] | null>(null),
    [requestedClass, setRequestedClass] = useState(
      Number(new URLSearchParams(location.search).get("class")) || null,
    ),
    [loading, setLoading] = useState(Boolean(token())),
    [error, setError] = useState(""),
    [page, setPage] = useState<Page>(currentPage),
    [passwordOpen, setPasswordOpen] = useState(false),
    [voicesOpen, setVoicesOpen] = useState(false),
    [voicesMounted, setVoicesMounted] = useState(false),
    [inboxOpen, setInboxOpen] = useState(false),
    [inboxTab, setInboxTab] = useState<InboxTab>("review"),
    [inboxRevision, setInboxRevision] = useState(0),
    [newClass, setNewClass] = useState(false),
    [className, setClassName] = useState(""),
    [courseId, setCourseId] = useState(
      Number(new URLSearchParams(location.search).get("course")),
    ),
    [busy, setBusy] = useState(false),
    [openingTown, setOpeningTown] = useState(false),
    [sidebar, setSidebar] = useState(
      () => !window.matchMedia?.("(max-width: 700px)").matches,
    );
  const [classError, setClassError] = useState("");
  const [classListRevision, setClassListRevision] = useState(0);
  const [packageRevision, setPackageRevision] = useState(0);
  const [recentCourse, setRecentCourse] = useState<Pick<
    CourseInstance,
    "id" | "name"
  > | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  const [routeSearch, setRouteSearch] = useState(() => location.search);
  const [routeHistoryScope, setRouteHistoryScope] =
    useState<AnalyticsScope | null>(() =>
      readHistoryAnalyticsScope(history.state),
    );
  const [analyticsScopeNotice, setAnalyticsScopeNotice] = useState("");

  async function exportCourse(course: CourseInstance) {
    if (exporting !== null) return;
    const session = token();
    setExporting(course.id);
    const started = Date.now();
    const toastId = toast.add({
      type: "loading",
      timeout: 0,
      title: `正在导出课程包 · ${course.name}`,
      description: "正在打包章节、题库、讲稿与媒体文件…",
    });
    const timer = window.setInterval(() => {
      if (session !== token()) return;
      const elapsed = Math.max(1, Math.floor((Date.now() - started) / 1000));
      toast.update(toastId, {
        description: `已进行 ${elapsed} 秒 · 正在打包章节、题库、讲稿与媒体文件…`,
      });
    }, 1000);
    try {
      const result = await api.get<{ directory?: string; path?: string }>(
        `/teacher/courses/${course.id}/export`,
      );
      if (session === token()) {
        setPackageRevision((value) => value + 1);
        toast.update(toastId, {
          type: "success",
          timeout: 6000,
          title: "课程包已导出",
          description: result?.path ? `已保存至 ${result.path}` : undefined,
        });
      } else {
        toast.close(toastId);
      }
    } catch (err) {
      if (session === token()) {
        toast.update(toastId, {
          type: "error",
          timeout: 6000,
          title: "课程包导出失败",
          description: errorMessage(err),
        });
      } else {
        toast.close(toastId);
      }
    } finally {
      window.clearInterval(timer);
      setExporting(null);
    }
  }

  const canLeave = useCanLeave();
  const courses = useResource<CourseInstance[]>(
    user && !user.must_change_password ? "/teacher/courses" : null,
  );
  const course =
    courses.data?.find((row) => row.id === courseId) ??
    (recentCourse?.id === courseId ? recentCourse : undefined);

  const hub = page === "courses" || page === "packages";
  const globalPage = globalNav.find((item) => item.key === page);
  const activeCourseIdForBadge =
    user && !user.must_change_password && !hub && !globalPage && course
      ? course.id
      : null;
  const inboxBadge = useCourseInboxBadge(activeCourseIdForBadge, inboxRevision);

  const { activeClasses, inCourseActive, inCourseArchived, inCourseAll } =
    useMemo(() => {
      const list = classes ?? [];
      const active = list.filter(
        (row) => row.status !== "archived" && row.status !== "deleted",
      );
      const courseActive = active
        .filter((row) => row.course_id === courseId)
        .sort((a, b) => a.id - b.id);
      const courseArchived = list
        .filter(
          (row) => row.course_id === courseId && row.status === "archived",
        )
        .sort((a, b) => a.id - b.id);
      return {
        activeClasses: active,
        inCourseActive: courseActive,
        inCourseArchived: courseArchived,
        inCourseAll: [...courseActive, ...courseArchived],
      };
    }, [classes, courseId]);

  const storageKey =
    user && courseId ? `classroom:${user.id}:${courseId}` : null;
  const remembered = storageKey
    ? Number(sessionStorage.getItem(storageKey))
    : null;
  const classroom =
    inCourseAll.find((row) => row.id === requestedClass) ??
    inCourseAll.find((row) => row.id === remembered) ??
    inCourseActive[0] ??
    inCourseArchived[0];
  const classroomId = classroom?.id ?? null;
  const isArchivedClassroom = classroom?.status === "archived";
  const guideClassroomId = isArchivedClassroom
    ? (inCourseActive[0]?.id ?? null)
    : classroomId;
  const classPage = ["students", "teaching", "judge", "details", "grades"].includes(
    page,
  );
  const usesClassPicker = classPage || page === "activities" || page === "classes";
  const analyticsAllClassPage = isAnalyticsPage(page);
  const hasOnlyArchivedClasses =
    classes !== null &&
    inCourseActive.length === 0 &&
    inCourseArchived.length > 0;

  const analyticsScope = useMemo<AnalyticsScope>(() => {
    const defaultScope: AnalyticsScope = hasOnlyArchivedClasses
      ? { kind: "all" }
      : { kind: "active" };
    const rememberedScope = readStoredAnalyticsScope(user?.id, courseId);
    const rawScope: AnalyticsScope = analyticsAllClassPage
      ? hasExplicitAnalyticsScope(routeSearch)
        ? readAnalyticsScope(routeSearch, defaultScope)
        : (routeHistoryScope ?? rememberedScope ?? defaultScope)
      : (rememberedScope ?? defaultScope);
    if (
      classes !== null &&
      rawScope.kind === "room" &&
      !inCourseAll.some((row) => row.id === rawScope.id)
    ) {
      return defaultScope;
    }
    if (hasOnlyArchivedClasses && rawScope.kind === "active") {
      return { kind: "all" };
    }
    return rawScope;
  }, [
    analyticsAllClassPage,
    classes,
    courseId,
    hasOnlyArchivedClasses,
    inCourseAll,
    routeHistoryScope,
    routeSearch,
    user?.id,
  ]);

  useEffect(() => {
    if (!classroomId || !storageKey || !usesClassPicker) return;
    sessionStorage.setItem(storageKey, String(classroomId));
    const url = new URL(location.href);
    if (
      classPage &&
      url.searchParams.get("class") !== String(classroomId)
    ) {
      url.searchParams.set("class", String(classroomId));
      history.replaceState(history.state, "", url);
    }
  }, [classroomId, usesClassPicker, classPage, storageKey, requestedClass, page]);

  const pageUrl = useCallback(
    (
      next: Page,
      cid = courseId,
      room: number | null = classroomId,
      extra?: Record<string, string>,
      scopeOverride?: AnalyticsScope,
    ) => {
      if (!courseAllKeys.has(next)) return `/teacher/${next}`;
      const params = new URLSearchParams();
      params.set("course", String(cid));
      const roomScoped = [
        "students",
        "teaching",
        "judge",
        "details",
        "grades",
        "activities",
      ].includes(next);
      if (room && roomScoped) params.set("class", String(room));
      if (isAnalyticsPage(next)) {
        const targetScope =
          scopeOverride ??
          (cid === courseId ? analyticsScope : { kind: "active" });
        writeAnalyticsScope(params, targetScope);
      }
      if (extra) {
        for (const [k, v] of Object.entries(extra)) params.set(k, v);
      }
      return `/teacher/${next}?${params}`;
    },
    [courseId, classroomId, analyticsScope],
  );

  function pushUrl(url: string, state: unknown = {}) {
    const nextState = state && typeof state === "object" ? state : {};
    history.pushState(nextState, "", url);
    setRouteSearch(new URL(url, location.origin).search);
    setRouteHistoryScope(readHistoryAnalyticsScope(nextState));
  }

  function openNewClassDialog() {
    setError("");
    setClassName(nextClassName(inCourseAll.map((c) => c.name)));
    setNewClass(true);
  }

  function selectCourse(id: number) {
    if (!canLeave()) return;
    const target: Page = "guide";
    setCourseId(id);
    setRequestedClass(null);
    pushUrl(pageUrl(target, id, null));
    setPage(target);
  }

  function switchCourseInWorkbench(nextId: number) {
    if (!nextId || nextId === courseId || !canLeave()) return;
    setCourseId(nextId);
    setRequestedClass(null);
    const target: Page = globalPage || hub ? "guide" : page;
    const safeTarget: Page =
      target === "students" || target === "teaching"
        ? "classes"
        : target === "details" || target === "grades" || target === "judge"
          ? "insights"
          : target;
    pushUrl(pageUrl(safeTarget, nextId, null));
    setPage(safeTarget);
  }

  function openCreatedCourse(created?: { id: number; name: string }) {
    courses.reload();
    if (!created || !canLeave()) return;
    setRecentCourse(created);
    setCourseId(created.id);
    setRequestedClass(null);
    pushUrl(pageUrl("guide", created.id, null));
    setPage("guide");
  }

  useEffect(() => {
    let active = true;
    const captured = token();
    if (captured)
      api
        .get<User>("/auth/me")
        .then((u) => {
          if (active && captured === token()) {
            if (u.role === "student") {
              setToken(null);
              setError("请使用教师账号登录");
            } else {
              if (
                u.role !== "admin" &&
                globalNav.some(
                  (item) => item.key === location.pathname.split("/")[2],
                )
              ) {
                setPage(returnToCourses());
              }
              setUser(u);
            }
          }
        })
        .catch((e) => {
          if (active) setError(errorMessage(e));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const expire = () => {
      toast.close();
      clearAssemblyDraftStorage();
      clearCourseInsightsCache();
      clearClassroomStorage();
      clearAnalyticsScopeStorage();
      setAnalyticsScopeNotice("");
      setUser(null);
      setClasses(null);
      setRequestedClass(null);
      setPasswordOpen(false);
      setVoicesOpen(false);
      setVoicesMounted(false);
      setInboxOpen(false);
      setNewClass(false);
      setClassName("");
      setRouteSearch("");
      setRouteHistoryScope(null);
      setPage(returnToCourses());
      setError("登录已失效，请重新登录。");
    };
    window.addEventListener("session-expired", expire);
    return () => window.removeEventListener("session-expired", expire);
  }, []);

  const userId = user?.id;
  const mustChangePassword = user?.must_change_password;

  useEffect(() => {
    if (!userId || mustChangePassword) return;
    setClassError("");
    const controller = new AbortController();
    const captured = token();
    api
      .get<Classroom[]>("/classrooms?include_archived=true", controller.signal)
      .then((rows) => {
        if (controller.signal.aborted || captured !== token()) return;
        setClasses(rows);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setClassError(errorMessage(e));
      });
    return () => controller.abort();
  }, [userId, mustChangePassword, classListRevision]);

  useEffect(() => {
    const pop = () => {
      if (canLeave()) {
        const next = currentPage();
        setCourseId(Number(new URLSearchParams(location.search).get("course")));
        setRequestedClass(
          Number(new URLSearchParams(location.search).get("class")) || null,
        );
        setRouteSearch(location.search);
        setRouteHistoryScope(readHistoryAnalyticsScope(history.state));
        setPage(
          user?.role !== "admin" && globalNav.some((item) => item.key === next)
            ? returnToCourses()
            : next,
        );
      } else {
        history.pushState({}, "", pageUrl(page));
      }
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [canLeave, page, pageUrl, user?.role]);

  function navigate(next: Page) {
    if (next !== page && !canLeave()) return;
    if (window.matchMedia?.("(max-width: 700px)").matches) setSidebar(false);
    if (next === page) return;
    pushUrl(
      pageUrl(next),
      isAnalyticsPage(next)
        ? { analyticsScope: analyticsScopeKey(analyticsScope) }
        : {},
    );
    setPage(next);
    if (next === "courses") courses.reload();
  }

  function changeClass(id: number) {
    if (id === classroomId || !canLeave()) return;
    setRequestedClass(id);
    const url = new URL(pageUrl(page, courseId, id), location.origin);
    const chapter =
      (page === "activities" || page === "teaching") &&
      new URLSearchParams(location.search).get("chapter");
    if (chapter) url.searchParams.set("chapter", chapter);
    pushUrl(`${url.pathname}${url.search}`);
    setError("");
  }

  function changeAnalyticsScope(next: AnalyticsScope) {
    if (analyticsScopesEqual(next, analyticsScope) || !canLeave()) return;
    const prevState =
      history.state && typeof history.state === "object"
        ? (history.state as Record<string, unknown>)
        : {};
    history.replaceState(
      { ...prevState, analyticsScope: analyticsScopeKey(analyticsScope) },
      "",
      location.href,
    );
    setAnalyticsScopeNotice("");
    writeStoredAnalyticsScope(user?.id, courseId, next);
    const url = new URL(location.href);
    url.pathname = `/teacher/${page}`;
    url.searchParams.set("course", String(courseId));
    for (const key of ANALYTICS_DRILLDOWN_PARAMS) {
      url.searchParams.delete(key);
    }
    writeAnalyticsScope(url.searchParams, next);
    pushUrl(`${url.pathname}?${url.searchParams}`, {
      analyticsScope: analyticsScopeKey(next),
    });
    setError("");
  }

  useEffect(() => {
    if (!analyticsAllClassPage) {
      if (analyticsScopeNotice) setAnalyticsScopeNotice("");
      return;
    }
    const url = new URL(location.href);
    const params = url.searchParams;
    let changed = false;

    const rawRoom = params.get("classroom_id");
    const parsedRoom = parseClassroomIdParam(rawRoom);
    let finalScope = analyticsScope;
    if (params.has("classroom_id") && parsedRoom === null) {
      if (classes === null && !classError) return;
      params.delete("classroom_id");
      const keepAll = hasOnlyArchivedClasses || params.get("scope") === "all";
      finalScope = keepAll ? { kind: "all" } : { kind: "active" };
      if (keepAll) params.set("scope", "all");
      else params.delete("scope");
      setAnalyticsScopeNotice(
        keepAll
          ? "链接中的班级不可用，已显示全部班级（含归档）。"
          : "链接中的班级不可用，已显示全部在教班级。",
      );
      changed = true;
    } else if (
      parsedRoom !== null &&
      classes !== null &&
      !inCourseAll.some((row) => row.id === parsedRoom)
    ) {
      params.delete("classroom_id");
      const keepAll = hasOnlyArchivedClasses || params.get("scope") === "all";
      finalScope = keepAll ? { kind: "all" } : { kind: "active" };
      if (keepAll) params.set("scope", "all");
      else params.delete("scope");
      setAnalyticsScopeNotice(
        keepAll
          ? "链接中的班级不可用，已显示全部班级（含归档）。"
          : "链接中的班级不可用，已显示全部在教班级。",
      );
      changed = true;
    } else if (parsedRoom !== null && params.has("scope")) {
      if (classes === null && !classError) return;
      params.delete("scope");
      changed = true;
    }

    const expectedScopeKey = analyticsScopeKey(finalScope);
    const prevState =
      history.state && typeof history.state === "object"
        ? (history.state as Record<string, unknown>)
        : {};
    const stampedKey =
      typeof prevState.analyticsScope === "string"
        ? prevState.analyticsScope
        : null;
    const shouldStamp = classes !== null && stampedKey !== expectedScopeKey;

    if (changed || shouldStamp) {
      const nextUrl = `${url.pathname}${params.toString() ? `?${params}` : ""}`;
      const nextState =
        classes !== null
          ? { ...prevState, analyticsScope: expectedScopeKey }
          : prevState;
      history.replaceState(nextState, "", nextUrl);
      if (changed) setRouteSearch(url.search);
      if (shouldStamp) setRouteHistoryScope(finalScope);
    }
  }, [
    analyticsAllClassPage,
    routeSearch,
    classes,
    classError,
    inCourseAll,
    hasOnlyArchivedClasses,
    analyticsScope,
    analyticsScopeNotice,
  ]);

  useEffect(() => {
    if (!analyticsAllClassPage || !user?.id || !courseId) return;
    writeStoredAnalyticsScope(user.id, courseId, analyticsScope);
  }, [analyticsAllClassPage, user?.id, courseId, analyticsScope]);

  async function createClass() {
    if (!canLeave()) return;
    const capturedToken = token();
    setBusy(true);
    setError("");
    try {
      const row = await api.post<Classroom>(
        `/teacher/courses/${courseId}/classrooms`,
        { name: className },
      );
      if (capturedToken !== token()) return;
      setClasses((v) => [...(v ?? []), row]);
      setClassName("");
      setNewClass(false);
      setRequestedClass(row.id);
      setClassListRevision((v) => v + 1);
      if (page === "guide") {
        toast.add({ title: `已创建班级「${row.name}」`, type: "success" });
      } else {
        pushUrl(pageUrl("students", courseId, row.id));
        setPage("students");
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (busy || !canLeave()) return;
    setBusy(true);
    try {
      await api.post("/auth/logout", {});
      setToken(null);
      toast.close();
      clearAssemblyDraftStorage();
      clearCourseInsightsCache();
      clearClassroomStorage(user?.id);
      clearAnalyticsScopeStorage(user?.id);
      setAnalyticsScopeNotice("");
      setUser(null);
      setClasses(null);
      setRequestedClass(null);
      setPasswordOpen(false);
      setVoicesOpen(false);
      setVoicesMounted(false);
      setInboxOpen(false);
      setNewClass(false);
      setClassName("");
      setError("");
      setRouteSearch("");
      setRouteHistoryScope(null);
      setPage(returnToCourses());
    } catch (e) {
      if (token()) toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function enterTown(id: number) {
    const capturedToken = token();
    setOpeningTown(true);
    try {
      await openTownPreview(id);
    } catch (e) {
      if (capturedToken === token()) {
        toast.add({ title: errorMessage(e), type: "warning" });
      }
    } finally {
      setOpeningTown(false);
    }
  }

  if (loading) return <AppShellSkeleton />;
  if (!user)
    return (
      <>
        <ErrorNotice message={error} />
        <Login
          onLogin={(u) => {
            setError("");
            setPage(returnToCourses());
            setUser(u);
          }}
        />
      </>
    );
  if (user.must_change_password) {
    return (
      <PasswordDialog
        open
        required
        onClose={() => {}}
        onUser={setUser}
        user={user}
        onLogout={logout}
      />
    );
  }

  const isAdmin = user.role === "admin";
  const allowed = !globalPage || isAdmin;

  async function openClass(
    id: number,
    target: "students" | "teaching" | "grades" | "insights" = "students",
  ) {
    if (!user || !canLeave()) return;
    const session = token();
    let room = classes?.find((row) => row.id === id);
    if (!room) {
      try {
        const rows = await api.get<Classroom[]>(
          "/classrooms?include_archived=true",
        );
        if (session !== token()) return;
        setClasses(rows);
        room = rows.find((row) => row.id === id);
      } catch (e) {
        if (session === token()) setError(errorMessage(e));
        return;
      }
    }
    if (!room) {
      setError("此班级已无法访问，请刷新列表。");
      return;
    }
    setRequestedClass(id);
    setCourseId(room.course_id);
    if (target === "insights") {
      const nextScope: AnalyticsScope = { kind: "room", id };
      writeStoredAnalyticsScope(user.id, room.course_id, nextScope);
      pushUrl(pageUrl("insights", room.course_id, null, undefined, nextScope), {
        analyticsScope: analyticsScopeKey(nextScope),
      });
      setPage("insights");
      return;
    }
    pushUrl(pageUrl(target, room.course_id, id));
    setPage(target);
  }

  function openAnalyticsTab(target: AnalyticsHubTab, roomId?: number | null) {
    if (!course || !canLeave()) return;
    if (target === "details" || target === "grades" || target === "judge") {
      const fallbackRoom =
        analyticsScope.kind === "room" ? analyticsScope.id : classroomId;
      const targetRoom = roomId ?? fallbackRoom;
      if (targetRoom !== undefined && targetRoom !== null) {
        setRequestedClass(targetRoom);
      }
      pushUrl(pageUrl(target, course.id, targetRoom));
      setPage(target);
      return;
    }
    const targetScope: AnalyticsScope = roomId
      ? { kind: "room", id: roomId }
      : analyticsScope;
    const prevState =
      history.state && typeof history.state === "object"
        ? (history.state as Record<string, unknown>)
        : {};
    if (analyticsAllClassPage) {
      history.replaceState(
        { ...prevState, analyticsScope: analyticsScopeKey(analyticsScope) },
        "",
        location.href,
      );
    }
    writeStoredAnalyticsScope(user?.id, course.id, targetScope);
    pushUrl(pageUrl(target, course.id, null, undefined, targetScope), {
      analyticsScope: analyticsScopeKey(targetScope),
    });
    setPage(target);
  }

  function openMistakeQuestion(questionId: string) {
    if (!course || !canLeave()) return;
    pushUrl(
      pageUrl(
        "mistakes",
        course.id,
        null,
        { tab: "questions", search: questionId },
        analyticsScope,
      ),
      { analyticsScope: analyticsScopeKey(analyticsScope) },
    );
    setPage("mistakes");
  }

  function openCoursewarePage(materialId: number, pageNo?: number | null) {
    if (!course || !canLeave()) return;
    const extra: Record<string, string> = { material: String(materialId) };
    if (pageNo && pageNo > 0) extra.page = String(pageNo);
    pushUrl(pageUrl("courseware", course.id, null, extra));
    setPage("courseware");
  }

  function openQuestionBank(opts?: {
    questionId?: string | null;
    chapterId?: number | null;
    pointId?: number | null;
    status?: string | null;
  }) {
    if (!course || !canLeave()) return;
    const extra: Record<string, string> = { tab: "bank" };
    if (opts?.questionId) extra.question = opts.questionId;
    if (opts?.pointId) extra.point = String(opts.pointId);
    if (opts?.chapterId) extra.chapter = String(opts.chapterId);
    if (opts?.status === "reviewable") {
      extra.status = "draft";
      extra.reviewable = "true";
    } else if (opts?.status) {
      extra.status = opts.status;
    }
    pushUrl(pageUrl("assessments", course.id, null, extra));
    setPage("assessments");
  }

  function openInbox(tab: InboxTab = "review") {
    setInboxTab(tab);
    setInboxOpen(true);
  }

  function handleStudioViewChange(
    view: ChapterStudioView,
    extra?: Record<string, string>,
  ) {
    if (!course) return;
    const nextPage: Page =
      view === "graph"
        ? "content-graph"
        : view === "videos"
          ? "videos"
          : "courseware";
    pushUrl(pageUrl(nextPage, course.id, null, extra));
    setPage(nextPage);
  }

  function handleClassesTabChange(tab: ClassesHubTab) {
    if (!course || !canLeave()) return;
    const nextPage: Page = tab === "schedule" ? "teaching" : "students";
    pushUrl(pageUrl(nextPage, course.id, classroomId));
    setPage(nextPage);
  }

  function renderPage() {
    if (!allowed) return <ErrorNotice message="此页面仅管理员可访问。" />;
    switch (page) {
      case "teachers":
      case "accounts":
        return (
          <Accounts
            role={page === "teachers" ? "teacher" : "student"}
            onChanged={() => setClassListRevision((value) => value + 1)}
          />
        );
      case "overview":
        return <GlobalOverview onOpen={(id) => void openClass(id)} />;
      case "global-courses":
        return (
          <GlobalCourses
            courses={courses}
            classes={activeClasses}
            exporting={exporting}
            exportCourse={exportCourse}
            onOpen={selectCourse}
          />
        );
      case "global-classes":
        return (
          <ClassroomManagement
            isAdmin={isAdmin}
            onOpen={(id) => void openClass(id)}
            onOpenAnalytics={(id) => void openClass(id, "grades")}
            onOpenCourse={selectCourse}
            onChanged={() => setClassListRevision((value) => value + 1)}
          />
        );
      case "global-packages":
        return (
          <Packages
            adminMode
            revision={packageRevision}
            courses={courses.data ?? []}
            onCreated={courses.reload}
          />
        );
      case "global-synthesis":
        return (
          <Synthesis
            onOpenCourse={(id) => {
              if (!canLeave()) return;
              setCourseId(id);
              setRequestedClass(null);
              pushUrl(pageUrl("synthesis", id, null));
              setPage("synthesis");
            }}
            onOpenSettings={() => navigate("system")}
          />
        );
      case "global-judge":
        return <Judge canManage />;
      case "system":
        return <GlobalSettings />;
    }

    if (!course) {
      return courses.loading ? (
        pageFallback(page)
      ) : (
        <Empty title="课程不存在或无法访问" />
      );
    }

    if (page === "guide") {
      return (
        <CourseOverview
          courseId={course.id}
          courseName={course.name}
          classroomId={guideClassroomId}
          revision={classListRevision + inCourseActive.length + inboxRevision}
          openingTown={openingTown}
          onEnterTown={(id) => void enterTown(id)}
          onCreateClass={openNewClassDialog}
          onOpenStudents={(id) => void openClass(id, "students")}
          onOpenSchedule={(id) => void openClass(id, "teaching")}
          onOpenAnalytics={(id) => void openClass(id, "insights")}
          onOpenReview={() => openInbox("review")}
          onOpenChapter={(chapterId) => {
            if (!canLeave()) return;
            pushUrl(
              pageUrl("courseware", course.id, null, {
                chapter: String(chapterId),
              }),
            );
            setPage("courseware");
          }}
          pageHref={(target: GuideTarget, extra) =>
            pageUrl(target, course.id, guideClassroomId, extra)
          }
          onNavigate={(target: GuideTarget, extra) => {
            if (!canLeave()) return;
            if (guideClassroomId !== null) setRequestedClass(guideClassroomId);
            pushUrl(pageUrl(target, course.id, guideClassroomId, extra));
            setPage(target);
          }}
        />
      );
    }

    if (isStudioRoute(page)) {
      const entry = history.state;
      const initialReview =
        page === "content-graph"
          ? entry?.initialReview &&
            entry.courseGraph &&
            entry.courseGraph.courseId !== course.id
            ? {}
            : entry?.initialReview
          : undefined;
      return (
        <ChapterStudioPage
          key={course.id}
          courseId={course.id}
          routeSearch={routeSearch}
          classrooms={inCourseActive}
          defaultClassroomId={guideClassroomId}
          initialView={studioInitialView(page)}
          initialReview={initialReview}
          onViewChange={handleStudioViewChange}
          onOpenRelease={(chapterId) => {
            if (!canLeave()) return;
            pushUrl(
              pageUrl("teaching", course.id, classroomId, {
                chapter: String(chapterId),
              }),
            );
            setPage("teaching");
          }}
          onOpenAssessments={(extra) => {
            if (!canLeave()) return;
            pushUrl(pageUrl("assessments", course.id, null, extra));
            setPage("assessments");
          }}
          onOpenInbox={openInbox}
        />
      );
    }

    if (isClassesRoute(page)) {
      return (
        <ClassesHubPage
          courseId={course.id}
          isAdmin={isAdmin}
          selectedClassroomId={classroomId}
          activeTab={page === "teaching" ? "schedule" : "roster"}
          revision={classListRevision}
          onSelectClassroom={changeClass}
          onTabChange={handleClassesTabChange}
          onCreateClass={openNewClassDialog}
          onOpenAnalytics={(id) => void openClass(id, "insights")}
          onChanged={() => setClassListRevision((v) => v + 1)}
        />
      );
    }

    if (isAnalyticsHubRoute(page)) {
      return (
        <AnalyticsHubPage
          courseId={course.id}
          courseName={course.name}
          activeTab={page}
          scope={analyticsScope}
          scopeNotice={analyticsScopeNotice}
          classroomsLoading={classes === null && !classError}
          classError={classError}
          activeClasses={inCourseActive}
          archivedClasses={inCourseArchived}
          selectedClassroomId={classroomId}
          onTabChange={(nextTab) => openAnalyticsTab(nextTab)}
          onScopeChange={changeAnalyticsScope}
          onSelectClassroom={changeClass}
          onReloadClasses={() => setClassListRevision((v) => v + 1)}
          onCreateClass={openNewClassDialog}
          onOpenCoursewarePage={openCoursewarePage}
          onOpenQuestionBank={openQuestionBank}
          onOpenMistakeQuestion={openMistakeQuestion}
        />
      );
    }

    if (page === "assessments") {
      return <Assessments courseId={course.id} routeSearch={routeSearch} />;
    }

    if (page === "synthesis") {
      return <Synthesis courseId={course.id} />;
    }

    return null;
  }

  const myCourses =
    courses.data?.filter((row) => row.teacher_id === user.id) ?? [];
  const switcherCourses = (() => {
    const base = myCourses.length > 0 ? myCourses : (courses.data ?? []);
    if (course && !base.some((c) => c.id === course.id)) {
      return [{ id: course.id, name: course.name }, ...base];
    }
    return base;
  })();

  const townTargetRoom =
    !isArchivedClassroom && classroom
      ? classroom
      : (inCourseActive[0] ?? null);

  const brand = (
    <a
      href="/teacher/courses"
      className="brand"
      aria-label="Python游戏化教学智能体 教学工作台"
      title={!sidebar && !hub ? "Python游戏化教学智能体 · 教学工作台" : undefined}
      onClick={(e) => {
        e.preventDefault();
        navigate("courses");
      }}
    >
      <span className="brand-mark">
        <img src={brandIconUrl} alt="" width={36} height={36} aria-hidden="true" />
      </span>
      <span>
        Python游戏化教学智能体
        <small>教学工作台</small>
      </span>
    </a>
  );

  const accountMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-9 gap-2 px-2"
            aria-label={
              hub ? `欢迎，${user.name} 老师` : `${user.name}，账号菜单`
            }
          />
        }
      >
        <Avatar size="sm">
          <AvatarFallback>{user.name.slice(0, 1)}</AvatarFallback>
        </Avatar>
        <span className="max-w-[140px] truncate text-sm font-medium">
          {hub ? `欢迎，${user.name} 老师` : user.name}
        </span>
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem
          onClick={() => {
            setVoicesMounted(true);
            setVoicesOpen(true);
          }}
        >
          <Mic />
          我的声音
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setPasswordOpen(true)}>
          <KeyRound />
          修改密码
        </DropdownMenuItem>
        {isAdmin && (
          <>
            <DropdownMenuSeparator />
            {globalPage ? (
              <DropdownMenuItem onClick={() => navigate("courses")}>
                <School />
                返回教学工作台
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => navigate("overview")}>
                <LayoutDashboard />
                进入后台（平台管理）
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={busy} onClick={() => void logout()}>
          <LogOut />
          退出账号
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  function isPrimaryActive(key: (typeof coursePrimaryNav)[number]["key"]) {
    if (key === "guide") return page === "guide";
    if (key === "courseware") return isStudioRoute(page);
    if (key === "assessments") return page === "assessments";
    if (key === "classes") return isClassesRoute(page);
    if (key === "insights") return isAnalyticsHubRoute(page);
    return false;
  }

  const routeBoundaryKey = `${user.id}:${courseId ?? "global"}:${usesClassPicker ? (classroomId ?? "none") : analyticsAllClassPage ? analyticsScopeKey(analyticsScope) : "course"}:${page}`;

  const globalGroups = ["概览", "课程与资源", "账号管理", "运维与设置"] as const;
  const courseGroups = ["备课", "教学"] as const;

  return (
    <>
      {hub ? (
        <main className="course-hub hub-enter">
          <header className="hub-header">
            {brand}
            <div className="flex items-center gap-2">
              {accountMenu}
            </div>
          </header>
          <div className="mb-6">
            <h1 className="font-heading text-2xl font-bold tracking-tight">
              欢迎，{user.name} 老师
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              管理您负责的课程、导入或导出完整课程包
            </p>
          </div>
          <ErrorNotice message={error} />
          <Tabs
            value={page}
            onValueChange={(value) =>
              navigate(value === "packages" ? "packages" : "courses")
            }
          >
            <TabsList aria-label="教学工作台">
              {hubNav.map((item) => {
                const Icon = item.icon;
                return (
                  <TabsTrigger key={item.key} value={item.key}>
                    <Icon className="size-4" aria-hidden />
                    {item.title}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            <RouteErrorBoundary
              resetKey={`${user.id}:hub:${page}`}
              onBackToCourses={
                page === "packages" ? () => navigate("courses") : undefined
              }
            >
              <TabsContent value="courses" className="pt-2">
                <CoursePicker
                  classes={activeClasses}
                  exportCourse={exportCourse}
                  exporting={exporting}
                  courses={courses}
                  items={myCourses}
                  onOpen={selectCourse}
                  onCreated={openCreatedCourse}
                  teacherName={user.name}
                  admin={isAdmin}
                />
              </TabsContent>
              <TabsContent value="packages" className="pt-2">
                <Suspense fallback={pageFallback("packages")}>
                  <Packages
                    revision={packageRevision}
                    courses={myCourses}
                    onCreated={openCreatedCourse}
                  />
                </Suspense>
              </TabsContent>
            </RouteErrorBoundary>
          </Tabs>
        </main>
      ) : (
        <div className={`workbench ${sidebar ? "" : "sidebar-collapsed"}`}>
          {sidebar && (
            <button
              className="sidebar-backdrop"
              aria-label="关闭导航菜单"
              onClick={() => setSidebar(false)}
            />
          )}
          <aside id="workbench-sidebar" className="sidebar">
            {brand}
            <div className="sidebar-scroll">
              <div className="sidebar-return">
                <a
                  href="/teacher/courses"
                  aria-label="返回课程选择"
                  title={sidebar ? undefined : "返回课程选择"}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("courses");
                  }}
                >
                  <ChevronLeft size={18} aria-hidden />
                  <span className="nav-text">返回课程选择</span>
                </a>
              </div>

              {globalPage && isAdmin && (
                <nav aria-label="工作台导航">
                  {globalGroups.map((group) => (
                    <div key={group}>
                      <p className="nav-label">{group}</p>
                      {globalNav
                        .filter((item) => item.group === group)
                        .map((item) => {
                          const Icon = item.icon;
                          const active = item.key === page;
                          return (
                            <a
                              key={item.key}
                              href={pageUrl(item.key)}
                              aria-label={item.title}
                              title={sidebar ? undefined : item.title}
                              aria-current={active ? "page" : undefined}
                              onClick={(e) => {
                                e.preventDefault();
                                navigate(item.key);
                              }}
                            >
                              <Icon size={18} aria-hidden />
                              <span className="nav-text">{item.title}</span>
                            </a>
                          );
                        })}
                    </div>
                  ))}
                </nav>
              )}

              {course && !globalPage && (
                <nav aria-label="课程导航">
                  {courseGroups.map((group) => (
                    <div key={group}>
                      <p className="nav-label">{group}</p>
                      {coursePrimaryNav
                        .filter((item) => item.group === group)
                        .map((item) => {
                          const Icon = item.icon;
                          const active = isPrimaryActive(item.key);
                          const badgeCount =
                            item.key === "assessments"
                              ? inboxBadge.questionCount
                              : item.key === "courseware"
                                ? inboxBadge.materialCount
                                : 0;
                          return (
                            <a
                              key={item.key}
                              href={pageUrl(item.key)}
                              aria-label={item.title}
                              title={sidebar ? undefined : item.title}
                              aria-current={
                                active
                                  ? item.key === page
                                    ? "page"
                                    : "location"
                                  : undefined
                              }
                              onClick={(e) => {
                                e.preventDefault();
                                navigate(item.key);
                              }}
                            >
                              <Icon size={18} aria-hidden />
                              <span className="nav-text flex-1 truncate">
                                {item.title}
                              </span>
                              {sidebar && badgeCount > 0 && (
                                <Badge
                                  variant="warning"
                                  className="ml-auto h-4 px-1.5 text-[11px] tabular-nums"
                                >
                                  {badgeCount}
                                </Badge>
                              )}
                            </a>
                          );
                        })}
                    </div>
                  ))}
                </nav>
              )}
            </div>
          </aside>

          <div className="workspace">
            <header className="topbar">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={sidebar ? "收起导航" : "展开导航"}
                aria-expanded={sidebar}
                aria-controls="workbench-sidebar"
                onClick={() => setSidebar((v) => !v)}
              >
                {sidebar ? <PanelLeftClose /> : <PanelLeftOpen />}
              </Button>

              {course && !globalPage ? (
                <div className="flex min-w-0 items-center gap-2">
                  {switcherCourses.length > 1 ? (
                    <SelectField
                      aria-label="切换课程"
                      className="h-8 max-w-[260px] font-medium"
                      value={String(course.id)}
                      onValueChange={(v) => switchCourseInWorkbench(Number(v))}
                    >
                      {switcherCourses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </SelectField>
                  ) : (
                    <span className="truncate text-sm font-semibold">
                      {course.name}
                    </span>
                  )}
                  <Separator orientation="vertical" className="hidden h-4 sm:block" />
                  <span className="hidden truncate text-sm text-muted-foreground sm:inline">
                    {pageTitle(page)}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-muted-foreground">平台管理后台</span>
                  <Separator orientation="vertical" className="h-4" />
                  <span className="font-medium">{pageTitle(page)}</span>
                </div>
              )}

              <div className="ml-auto flex shrink-0 items-center gap-2">
                {course && !globalPage && (
                  <>
                    {!isArchivedClassroom && !hasOnlyArchivedClasses && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={openingTown || user.must_change_password}
                        aria-busy={openingTown}
                        onClick={() => {
                          if (townTargetRoom) {
                            void enterTown(townTargetRoom.id);
                          } else {
                            openNewClassDialog();
                          }
                        }}
                      >
                        {openingTown ? (
                          <LoaderCircle
                            className="animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                        ) : (
                          <ExternalLink aria-hidden />
                        )}
                        {openingTown ? "正在进入…" : "体验小镇"}
                      </Button>
                    )}

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openInbox("review")}
                      aria-label="待处理"
                    >
                      <Inbox aria-hidden />
                      待处理
                      {inboxBadge.totalBadge > 0 && (
                        <Badge
                          variant={
                            inboxBadge.failedJobsCount > 0
                              ? "destructive"
                              : "warning"
                          }
                          className="h-4 px-1.5 text-[11px] tabular-nums"
                        >
                          {inboxBadge.totalBadge}
                        </Badge>
                      )}
                    </Button>
                  </>
                )}

                {accountMenu}
              </div>
            </header>

            <main
              className={
                course && isStudioRoute(page)
                  ? "main-content studio-main"
                  : "main-content"
              }
            >
              <ErrorNotice message={error} />
              <RouteErrorBoundary
                resetKey={routeBoundaryKey}
                onBackToCourses={() => navigate("courses")}
              >
                <Suspense
                  key={`${user.id}:${classPage ? classroomId : courseId}:${page}`}
                  fallback={pageFallback(page)}
                >
                  <TablePreferences>
                    <div className="page-stage">{renderPage()}</div>
                  </TablePreferences>
                </Suspense>
              </RouteErrorBoundary>
            </main>
          </div>
        </div>
      )}

      <GlobalInboxSheet
        open={inboxOpen}
        onOpenChange={setInboxOpen}
        courseId={activeCourseIdForBadge}
        initialTab={inboxTab}
        onOpenMaterial={(materialId, pageNo) =>
          openCoursewarePage(materialId, pageNo)
        }
        onOpenQuestionBank={(opts) => openQuestionBank(opts)}
        onOpenSynthesisPage={() => {
          if (!course) return;
          pushUrl(pageUrl("synthesis", course.id, null));
          setPage("synthesis");
        }}
        onUpdated={() => {
          setInboxRevision((n) => n + 1);
          inboxBadge.refresh();
        }}
      />

      <PasswordDialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        onUser={setUser}
        user={user}
      />

      {(voicesMounted || voicesOpen) && (
        <RouteErrorBoundary
          resetKey={`${user.id}:voices`}
          variant="floating"
          title="我的声音加载失败"
          onClose={() => {
            setVoicesOpen(false);
            setVoicesMounted(false);
          }}
        >
          <Suspense fallback={null}>
            <MyVoicesDialog open={voicesOpen} onOpenChange={setVoicesOpen} />
          </Suspense>
        </RouteErrorBoundary>
      )}

      <Dialog
        open={newClass}
        onOpenChange={(v) => {
          if (!busy) setNewClass(v);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>创建班级</DialogTitle>
            <DialogDescription>
              新班使用当前课程的内容，章节默认关闭。
            </DialogDescription>
          </DialogHeader>
          <form
            inert={busy}
            aria-busy={busy}
            onSubmit={(e) => {
              e.preventDefault();
              void createClass();
            }}
          >
            <ErrorNotice message={error} />
            <div className="field">
              <Label htmlFor="class-name">班级名称</Label>
              <Input
                id="class-name"
                value={className}
                onChange={(e) => setClassName(e.target.value)}
                required
                maxLength={100}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNewClass(false)}
              >
                <X aria-hidden />
                取消
              </Button>
              <Button type="submit" disabled={busy}>
                <Plus aria-hidden />
                创建班级
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
