import { TablePreferences } from "@/components/management-table";
import { ClassPicker } from "@/components/class-picker";
import { RouteErrorBoundary, lazyRoute } from "@/components/route-error-boundary";
import brandIconUrl from "@/assets/favicon.svg";
import { useState, useEffect, useCallback, useMemo, Suspense, type ReactNode } from "react";
import {
  AlertTriangle,
  Bot,
  Compass,
  School,
  ChartNoAxesCombined,
  Presentation,
  Users,
  IdCard,
  LayoutDashboard,
  CalendarDays,
  ClipboardList,
  Network,
  BookOpen,
  FileQuestionMark,
  Film,
  List,
  ChevronDown,
  ChevronLeft,
  LogOut,
  KeyRound,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Package,
  Settings,
  ExternalLink,
  LoaderCircle,
  ShieldCheck,
  ListTodo,
} from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { DraftProvider, useCanLeave } from "@/lib/drafts";
import { openTownPreview } from "@/lib/town-preview";
import type { User, Classroom, CourseInstance } from "@/lib/types";
import { CoursePicker } from "@/pages/course-workspace";
import type { GuideTarget } from "@/pages/course-guide";
import type { AnalyticsTarget } from "@/features/analytics/insights-page";
import { useResource } from "@/lib/use-resource";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Login } from "@/pages/login";

const MyVoicesDialog = lazyRoute(() =>
  import("@/features/voices/my-voices-dialog").then((m) => ({ default: m.MyVoicesDialog })),
);
const CourseGuide = lazyRoute(() =>
  import("@/pages/course-guide").then((m) => ({ default: m.CourseGuide })),
);
const InsightsPage = lazyRoute(() =>
  import("@/features/analytics/insights-page").then((m) => ({ default: m.InsightsPage })),
);
const TaskDetailsPage = lazyRoute(() =>
  import("@/features/analytics/details-page").then((m) => ({ default: m.TaskDetailsPage })),
);
const GradesPage = lazyRoute(() =>
  import("@/features/analytics/grades-page").then((m) => ({ default: m.GradesPage })),
);
const MistakesPage = lazyRoute(() =>
  import("@/features/analytics/mistakes-page").then((m) => ({ default: m.MistakesPage })),
);
const AssistantStatsPage = lazyRoute(() =>
  import("@/features/analytics/assistant-stats-page").then((m) => ({ default: m.AssistantStatsPage })),
);
const LearningTasks = lazyRoute(() =>
  import("@/features/activities/activities-page").then((m) => ({ default: m.LearningTasks })),
);
const Students = lazyRoute(() =>
  import("@/pages/students").then((m) => ({ default: m.Students })),
);
const KnowledgeGraph = lazyRoute(() =>
  import("@/features/content-workspace/knowledge-graph").then((m) => ({ default: m.KnowledgeGraph })),
);
const Courseware = lazyRoute(() =>
  import("@/features/courseware/courseware-page").then((m) => ({ default: m.CoursewarePage })),
);
const VideosPage = lazyRoute(() =>
  import("@/features/videos/videos-page").then((m) => ({ default: m.VideosPage })),
);
const Assessments = lazyRoute(() =>
  import("@/features/assessments/assessments-page").then((m) => ({ default: m.AssessmentsPage })),
);
const Packages = lazyRoute(() =>
  import("@/pages/packages").then((m) => ({ default: m.Packages })),
);
const Teaching = lazyRoute(() =>
  import("@/pages/teaching").then((m) => ({ default: m.Teaching })),
);
const Synthesis = lazyRoute(() =>
  import("@/pages/synthesis").then((m) => ({ default: m.Synthesis })),
);
const Judge = lazyRoute(() =>
  import("@/pages/judge").then((m) => ({ default: m.Judge })),
);
const ClassroomManagement = lazyRoute(() =>
  import("@/features/management/classrooms").then((m) => ({ default: m.ClassroomManagement })),
);
const Accounts = lazyRoute(() =>
  import("@/features/management/accounts").then((m) => ({ default: m.Accounts })),
);
const GlobalCourses = lazyRoute(() =>
  import("@/features/management/global-courses").then((m) => ({ default: m.GlobalCourses })),
);
const GlobalOverview = lazyRoute(() =>
  import("@/features/management/overview").then((m) => ({ default: m.GlobalOverview })),
);
const GlobalSettings = lazyRoute(() =>
  import("@/features/management/settings").then((m) => ({ default: m.GlobalSettings })),
);

const globalNav = [
  { key: "overview", title: "全局概览", icon: ChartNoAxesCombined },
  { key: "global-courses", title: "课程管理", icon: BookOpen },
  { key: "global-classes", title: "班级管理", icon: School },
  { key: "global-packages", title: "课程包管理", icon: Package },
  { key: "teachers", title: "教师管理", icon: Presentation },
  { key: "accounts", title: "学生管理", icon: Users },
  { key: "global-synthesis", title: "任务管理", icon: ListTodo },
  { key: "global-judge", title: "评测管理", icon: ShieldCheck },
  { key: "system", title: "全站设置", icon: Settings },
] as const;
const guideNav = { key: "guide", title: "开课引导", icon: Compass } as const;
const statisticsRoot = { key: "insights", title: "学情统计", icon: ChartNoAxesCombined } as const;
const statisticsChildren = [
  { key: "details", title: "任务点明细", icon: List },
  { key: "grades", title: "学生成绩", icon: IdCard },
  { key: "mistakes", title: "错题与薄弱点", icon: AlertTriangle },
  { key: "assistant-stats", title: "AI 助教统计", icon: Bot },
] as const;
const statisticsNav = [statisticsRoot, ...statisticsChildren] as const;
const classNav = [
  { key: "classes", title: "班级管理", icon: School },
  { key: "teaching", title: "定时开放", icon: CalendarDays },
] as const;
const contentNav = [
  { key: "content-graph", title: "知识图谱", icon: Network },
  { key: "courseware", title: "章节与课件", icon: BookOpen },
  { key: "videos", title: "课程视频", icon: Film },
  { key: "assessments", title: "题库与组卷", icon: FileQuestionMark },
  { key: "activities", title: "学习任务", icon: ClipboardList },
] as const;
const settingsNav = [
  { key: "synthesis", title: "任务管理", icon: ListTodo },
  { key: "judge", title: "评测管理", icon: ShieldCheck },
] as const;
const courseNav = [guideNav, ...statisticsNav, ...classNav, ...contentNav, ...settingsNav,
  { key: "students", title: "学生管理", icon: Users }] as const;

const defaultClassNames = ["一班", "二班", "三班", "四班", "五班", "六班", "七班", "八班", "九班", "十班"];
function nextClassName(existingNames: string[]) {
  const taken = new Set(existingNames.map((name) => name.trim()));
  return defaultClassNames.find((candidate) => !taken.has(candidate)) ?? `${existingNames.length + 1}班`;
}
const hubNav = [{ key: "courses", title: "课程选择", icon: School }, { key: "packages", title: "课程包管理", icon: Package }] as const;
const pages = [...hubNav, ...globalNav, ...courseNav] as const;
type Page = (typeof pages)[number]["key"];
const courseScreens = {
  synthesis: Synthesis,
  assessments: Assessments,
};
const legacyCoursewareRoutes = ["curriculum", "materials", "content-list"];
function currentPage(): Page {
  const part = location.pathname.split("/")[2];
  if (part === "packages" && location.search) history.replaceState({}, "", "/teacher/packages");
  if (part === "content-review") {
    const params = new URLSearchParams(location.search);
    const rawMaterial = params.get("material_id") ?? "";
    const id = Number(rawMaterial);
    const initialReview = { materialId: /^\d+$/.test(rawMaterial) && Number.isSafeInteger(id) && id > 0 ? id : undefined };
    history.replaceState({ ...history.state, initialReview }, "", "/teacher/content-graph?" + params);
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
    const next = part === "questions" || url.searchParams.get("tab") === "questions" ? "assessments" : "courseware";
    url.pathname = `/teacher/${next}`;
    if (next === "assessments") url.searchParams.set("tab", "bank");
    else url.searchParams.delete("tab");
    history.replaceState(history.state, "", url);
    return next;
  }
  return pages.some((n) => n.key === part) ? (part as Page) : "courses";
}
function clearClassroomStorage(userId?: number) {
  const prefix = userId !== undefined ? `classroom:${userId}` : "classroom:";
  const keys: string[] = [];
  for (let i = 0; i < sessionStorage.length; i += 1) {
    const key = sessionStorage.key(i);
    if (key && (key === prefix || key.startsWith(`${prefix}:`) || (userId === undefined && key.startsWith(prefix)))) {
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
  if (target === "courseware" || target === "videos" || target === "activities") return <WorkspaceSkeleton />;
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
function SidebarGroup({
  id,
  label,
  icon: Icon,
  href,
  exactActive = false,
  active,
  sidebar,
  expandSidebar,
  onNavigate,
  children,
}: {
  id: string;
  label: string;
  icon: typeof Settings;
  href?: string;
  exactActive?: boolean;
  active: boolean;
  sidebar: boolean;
  expandSidebar: () => void;
  onNavigate?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(active);
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  const expanded = sidebar && open;
  return (
    <Collapsible
      className="nav-group"
      open={expanded}
      onOpenChange={(next) => {
        if (!sidebar) expandSidebar();
        setOpen(next);
      }}
    >
      {href && onNavigate ? (
        <div
          className="nav-group-row"
          data-current={active || undefined}
          data-exact={exactActive || undefined}
          data-collapsed={!expanded || undefined}
        >
          <a
            href={href}
            className="nav-group-link"
            aria-label={label}
            title={sidebar ? undefined : label}
            aria-current={exactActive ? "page" : active ? "location" : undefined}
            onClick={(event) => {
              event.preventDefault();
              if (!sidebar) expandSidebar();
              setOpen(true);
              onNavigate();
            }}
          >
            <Icon size={18} aria-hidden />
            <span className="nav-text">{label}</span>
          </a>
          <CollapsibleTrigger
            type="button"
            className="nav-group-toggle"
            aria-label={expanded ? `收起${label}子菜单` : `展开${label}子菜单`}
            title={sidebar ? (expanded ? `收起${label}子菜单` : `展开${label}子菜单`) : undefined}
            aria-expanded={expanded}
            aria-controls={id}
            tabIndex={sidebar ? undefined : -1}
            aria-hidden={sidebar ? undefined : true}
          >
            <ChevronDown size={15} aria-hidden className="group-chevron" />
          </CollapsibleTrigger>
        </div>
      ) : (
        <CollapsibleTrigger
          type="button"
          className="nav-group-trigger"
          aria-label={label}
          title={sidebar ? undefined : label}
          data-current={active || undefined}
        >
          <Icon size={18} aria-hidden />
          <span className="nav-text">{label}</span>
          <ChevronDown size={15} aria-hidden className="group-chevron" />
        </CollapsibleTrigger>
      )}
      <CollapsibleContent id={id}>
        <div className="nav-children">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
function Workbench() {
  const [user, setUser] = useState<User | null>(null),
    [classes, setClasses] = useState<Classroom[] | null>(null),
    [requestedClass, setRequestedClass] = useState(Number(new URLSearchParams(location.search).get("class")) || null),
    [loading, setLoading] = useState(Boolean(token())),
    [error, setError] = useState(""),
    [page, setPage] = useState<Page>(currentPage),
    [passwordOpen, setPasswordOpen] = useState(false),
    [voicesOpen, setVoicesOpen] = useState(false),
    [voicesMounted, setVoicesMounted] = useState(false),
    [newClass, setNewClass] = useState(false),
    [className, setClassName] = useState(""),
    [courseId, setCourseId] = useState(Number(new URLSearchParams(location.search).get("course"))),
    [busy, setBusy] = useState(false),
    [openingTown, setOpeningTown] = useState(false),
    [sidebar, setSidebar] = useState(() => !window.matchMedia?.("(max-width: 700px)").matches);
  const [classError, setClassError] = useState("");
  const [classListRevision, setClassListRevision] = useState(0);
  const [packageRevision, setPackageRevision] = useState(0);
  const [recentCourse, setRecentCourse] = useState<Pick<CourseInstance, "id" | "name"> | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  const [routeSearch, setRouteSearch] = useState(() => location.search);
  const [routeHistoryScope, setRouteHistoryScope] = useState<AnalyticsScope | null>(() =>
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
      const result = await api.get<{ directory?: string; path?: string }>(`/teacher/courses/${course.id}/export`);
      if (session === token()) {
        setPackageRevision(value => value + 1);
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
  const courses = useResource<CourseInstance[]>(user && !user.must_change_password ? "/teacher/courses" : null);
  const course = courses.data?.find(row => row.id === courseId) ?? (recentCourse?.id === courseId ? recentCourse : undefined);
  const { activeClasses, inCourseActive, inCourseArchived, inCourseAll } = useMemo(() => {
    const list = classes ?? [];
    const active = list.filter((row) => row.status !== "archived" && row.status !== "deleted");
    const courseActive = active
      .filter((row) => row.course_id === courseId)
      .sort((a, b) => a.id - b.id);
    const courseArchived = list
      .filter((row) => row.course_id === courseId && row.status === "archived")
      .sort((a, b) => a.id - b.id);
    return {
      activeClasses: active,
      inCourseActive: courseActive,
      inCourseArchived: courseArchived,
      inCourseAll: [...courseActive, ...courseArchived],
    };
  }, [classes, courseId]);
  const storageKey = user && courseId ? `classroom:${user.id}:${courseId}` : null;
  const remembered = storageKey ? Number(sessionStorage.getItem(storageKey)) : null;
  const classroom = inCourseAll.find(row => row.id === requestedClass) ?? inCourseAll.find(row => row.id === remembered) ?? inCourseActive[0] ?? inCourseArchived[0];
  const classroomId = classroom?.id ?? null;
  const isArchivedClassroom = classroom?.status === "archived";
  const guideClassroomId = isArchivedClassroom ? (inCourseActive[0]?.id ?? null) : classroomId;
  const classPage = ["students", "teaching", "judge", "details", "grades"].includes(page);
  const usesClassPicker = classPage || page === "activities";
  const analyticsAllClassPage = isAnalyticsPage(page);
  const hasOnlyArchivedClasses =
    classes !== null && inCourseActive.length === 0 && inCourseArchived.length > 0;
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
    if (url.searchParams.get("class") !== String(classroomId)) {
      url.searchParams.set("class", String(classroomId));
      history.replaceState(history.state, "", url);
    }
  }, [classroomId, usesClassPicker, storageKey, requestedClass, page]);
  const pageUrl = useCallback(
    (
      next: Page,
      cid = courseId,
      room: number | null = classroomId,
      extra?: Record<string, string>,
      scopeOverride?: AnalyticsScope,
    ) => {
      if (!courseNav.some(item => item.key === next)) return `/teacher/${next}`;
      const params = new URLSearchParams();
      params.set("course", String(cid));
      const roomScoped = ["students", "teaching", "judge", "details", "grades", "activities"].includes(next);
      if (room && roomScoped) params.set("class", String(room));
      if (isAnalyticsPage(next)) {
        const targetScope = scopeOverride ?? (cid === courseId ? analyticsScope : { kind: "active" });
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
    setClassName(nextClassName(inCourseAll.map(c => c.name)));
    setNewClass(true);
  }
  function selectCourse(id: number) {
    if (!canLeave()) return;
    const hasActiveClass = activeClasses.some(row => row.course_id === id);
    const target: Page = hasActiveClass ? "classes" : "guide";
    setCourseId(id); setRequestedClass(null);
    history.pushState({}, "", pageUrl(target, id, null)); setPage(target);
  }
  function openCreatedCourse(created?: { id: number; name: string }) {
    courses.reload();
    if (!created || !canLeave()) return;
    setRecentCourse(created);
    setCourseId(created.id);
    setRequestedClass(null);
    history.pushState({}, "", pageUrl("guide", created.id, null));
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
              if (u.role !== "admin" && globalNav.some(item => item.key === location.pathname.split("/")[2]))
                setPage(returnToCourses());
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
        setRequestedClass(Number(new URLSearchParams(location.search).get("class")) || null);
        setRouteSearch(location.search);
        setRouteHistoryScope(readHistoryAnalyticsScope(history.state));
        setPage(user?.role !== "admin" && globalNav.some(item => item.key === next) ? returnToCourses() : next);
      }
      else history.pushState({}, "", pageUrl(page));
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
      isAnalyticsPage(next) ? { analyticsScope: analyticsScopeKey(analyticsScope) } : {},
    );
    setPage(next);
    if (next === "courses") courses.reload();
  }
  function changeClass(id: number) {
    if (id === classroomId || !canLeave()) return;
    setRequestedClass(id);
    const url = new URL(pageUrl(page, courseId, id), location.origin);
    const chapter = page === "activities" && new URLSearchParams(location.search).get("chapter");
    if (chapter) url.searchParams.set("chapter", chapter);
    history.pushState({}, "", url);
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
      typeof prevState.analyticsScope === "string" ? prevState.analyticsScope : null;
    const shouldStamp = classes !== null && stampedKey !== expectedScopeKey;

    if (changed || shouldStamp) {
      const nextUrl = `${url.pathname}${params.toString() ? `?${params}` : ""}`;
      const nextState = classes !== null ? { ...prevState, analyticsScope: expectedScopeKey } : prevState;
      history.replaceState(nextState, "", nextUrl);
      if (changed) setRouteSearch(url.search);
      if (shouldStamp) setRouteHistoryScope(finalScope);
    }
  }, [analyticsAllClassPage, routeSearch, classes, classError, inCourseAll, hasOnlyArchivedClasses, analyticsScope, analyticsScopeNotice]);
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
      const row = await api.post<Classroom>(`/teacher/courses/${courseId}/classrooms`, { name: className });
      if (capturedToken !== token()) return;
      setClasses((v) => [...(v ?? []), row]);
      setClassName("");
      setNewClass(false);
      setRequestedClass(row.id);
      if (page === "guide") {
        setClassListRevision((v) => v + 1);
        toast.add({ title: `已创建班级「${row.name}」`, type: "success" });
      } else {
        history.pushState({}, "", pageUrl("students", courseId, row.id));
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
    return <PasswordDialog open required onClose={() => {}} onUser={setUser} user={user} onLogout={logout} />;
  }
  const isAdmin = user.role === "admin";
  const globalPage = globalNav.find(item => item.key === page);

  const allowed = !globalPage || isAdmin;
  async function openClass(id: number, target: "students" | "grades" = "students") {
    if (!user || !canLeave()) return;
    const session = token();
    let room = classes?.find(row => row.id === id);
    if (!room) {
      try {
        const rows = await api.get<Classroom[]>("/classrooms?include_archived=true");
        if (session !== token()) return;
        setClasses(rows);
        room = rows.find(row => row.id === id);
      } catch (e) {
        if (session === token()) setError(errorMessage(e));
        return;
      }
    }
    if (!room) { setError("此班级已无法访问，请刷新列表。"); return; }
    setRequestedClass(id);
    setCourseId(room.course_id);
    history.pushState({}, "", pageUrl(target, room.course_id, id));
    setPage(target);
  }
  type NavItem = (typeof globalNav | typeof courseNav)[number];
  function navLink({ key, title, icon: Icon }: NavItem, active: boolean) {
    return <a key={key} href={pageUrl(key)} aria-label={title} title={sidebar ? undefined : title} aria-current={active ? (key === page ? "page" : "location") : undefined}
      onClick={event => { event.preventDefault(); navigate(key); }}><Icon size={18} aria-hidden /><span className="nav-text">{title}</span></a>;
  }
  function link(item: NavItem) { return navLink(item, item.key === page); }
  function openAnalyticsTarget(target: AnalyticsTarget, roomId?: number | null) {
    if (!course || !canLeave()) return;
    if (target === "details" || target === "grades") {
      const fallbackRoom =
        analyticsScope.kind === "room" ? analyticsScope.id : classroomId;
      const targetRoom = roomId ?? fallbackRoom;
      if (targetRoom !== undefined && targetRoom !== null) setRequestedClass(targetRoom);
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
  function openVideoPage(materialId?: number | null) {
    if (!course || !canLeave()) return;
    const extra = materialId && materialId > 0 ? { material: String(materialId) } : undefined;
    pushUrl(pageUrl("videos", course.id, null, extra));
    setPage("videos");
  }
  function openQuestionBank(opts?: {
    questionId?: string | null;
    chapterId?: number | null;
    pointId?: number | null;
  }) {
    if (!course || !canLeave()) return;
    const extra: Record<string, string> = { tab: "bank" };
    if (opts?.questionId) extra.question = opts.questionId;
    if (opts?.pointId) extra.point = String(opts.pointId);
    if (opts?.chapterId) extra.chapter = String(opts.chapterId);
    pushUrl(pageUrl("assessments", course.id, null, extra));
    setPage("assessments");
  }
  function renderPage() {
    if (!allowed) return <ErrorNotice message="此页面仅管理员可访问。" />;
    switch (page) {
      case "classes":
        if (!course) break;
        return <ClassroomManagement courseId={course.id} isAdmin={isAdmin} onOpen={openClass}
          onOpenAnalytics={id => void openClass(id, "grades")}
          onCreate={openNewClassDialog} onChanged={() => setClassListRevision(value => value + 1)} />;
      case "teachers":
      case "accounts":
        return <Accounts role={page === "teachers" ? "teacher" : "student"} onChanged={() => setClassListRevision(value => value + 1)} />;
      case "overview":
        return <GlobalOverview onOpen={openClass} />;
      case "global-courses":
        return <GlobalCourses courses={courses} classes={activeClasses} exporting={exporting}
          exportCourse={exportCourse} onOpen={selectCourse} />;
      case "global-classes":
        return <ClassroomManagement isAdmin={isAdmin} onOpen={openClass}
          onOpenAnalytics={id => void openClass(id, "grades")} onOpenCourse={selectCourse}
          onChanged={() => setClassListRevision(value => value + 1)} />;
      case "global-packages":
        return <Packages adminMode revision={packageRevision} courses={courses.data ?? []} onCreated={courses.reload} />;
      case "global-synthesis":
        return <Synthesis
          onOpenCourse={id => {
            if (!canLeave()) return;
            setCourseId(id); setRequestedClass(null);
            history.pushState({}, "", pageUrl("synthesis", id, null));
            setPage("synthesis");
          }}
          onOpenSettings={() => navigate("system")}
        />;
      case "global-judge":
        return <Judge canManage />;
      case "system":
        return <GlobalSettings />;
    }
    if (!course) return courses.loading ? pageFallback(page) : <Empty title="课程不存在或无法访问" />;
    if (page === "guide") return <CourseGuide
      courseId={course.id}
      classroomId={guideClassroomId}
      revision={classListRevision + inCourseActive.length}
      openingTown={openingTown}
      onEnterTown={id => void enterTown(id)}
      onCreateClass={openNewClassDialog}
      onOpenStudents={id => void openClass(id)}
      onOpenReview={() => {
        if (!canLeave()) return;
        const url = pageUrl("content-graph", course.id, guideClassroomId);
        history.pushState({ initialReview: {} }, "", url);
        setPage("content-graph");
      }}
      pageHref={(target: GuideTarget, extra) => pageUrl(target, course.id, guideClassroomId, extra)}
      onNavigate={(target: GuideTarget, extra) => {
        if (!canLeave()) return;
        if (guideClassroomId !== null) setRequestedClass(guideClassroomId);
        pushUrl(pageUrl(target, course.id, guideClassroomId, extra));
        setPage(target);
      }}
    />;
    if (analyticsAllClassPage && classes === null && !classError) return pageFallback(page);
    if (page === "insights") {
      return (
        <InsightsPage
          courseId={course.id}
          courseName={course.name}
          scope={analyticsScope}
          scopeNotice={analyticsScopeNotice}
          onScopeChange={changeAnalyticsScope}
          onOpenClassAnalytics={(roomId, target) => openAnalyticsTarget(target, roomId)}
          onNavigateAnalytics={(target, roomId) => openAnalyticsTarget(target, roomId)}
        />
      );
    }
    if (page === "mistakes") {
      return (
        <MistakesPage
          key={course.id}
          courseId={course.id}
          scope={analyticsScope}
          scopeNotice={analyticsScopeNotice}
          onScopeChange={changeAnalyticsScope}
          onOpenCoursewarePage={openCoursewarePage}
          onOpenQuestionBank={openQuestionBank}
        />
      );
    }
    if (page === "assistant-stats") {
      return (
        <AssistantStatsPage
          key={course.id}
          courseId={course.id}
          scope={analyticsScope}
          scopeNotice={analyticsScopeNotice}
          onScopeChange={changeAnalyticsScope}
          onOpenCoursewarePage={openCoursewarePage}
          onOpenMistakeQuestion={openMistakeQuestion}
        />
      );
    }
    if (page === "activities") return <LearningTasks
      courseId={course.id}
      classroomId={classroomId}
      classrooms={inCourseActive}
      onOpenRelease={(chapterId) => {
        if (!canLeave()) return;
        pushUrl(pageUrl("teaching", course.id, classroomId, { chapter: String(chapterId) }));
        setPage("teaching");
      }}
    />;
    if (classPage && classError) return <><ErrorNotice message={classError}/><Button variant="outline" onClick={() => setClassListRevision(v => v + 1)}>重新加载班级</Button></>;
    if (classPage && classes === null) return pageFallback(page);
    if (classPage && !classroom) return <div className="surface">
      <Empty title="本课程尚未创建班级" />
      <div className="flex justify-center pb-8"><Button onClick={openNewClassDialog}>创建班级</Button></div>
    </div>;
    if (page === "students") return <><ButtonLink href={pageUrl("classes")} variant="ghost" className="mb-3" onClick={e => { e.preventDefault(); navigate("classes"); }}><ChevronLeft/>返回班级列表</ButtonLink><Suspense fallback={<TableSkeleton />}><Students classroomId={classroom!.id} archived={isArchivedClassroom}/></Suspense></>;
    if (page === "details") return <TaskDetailsPage courseId={course.id} classroomId={classroom!.id} classroomName={classroom!.name} archived={isArchivedClassroom} />;
    if (page === "grades") return <GradesPage classroomId={classroom!.id} classroomName={classroom!.name} archived={isArchivedClassroom} onOpenJudge={() => navigate("judge")} />;
    if (page === "teaching") return <Teaching classroomId={classroom!.id} courseId={course.id} archived={isArchivedClassroom}/>;
    if (page === "judge") return <Judge classroomId={classroom!.id} canManage={false} />;
    if (page === "content-graph") {
      const entry = history.state;
      const initialReview = entry?.initialReview && entry.courseGraph && entry.courseGraph.courseId !== course.id
        ? {} : entry?.initialReview;
      return <KnowledgeGraph courseId={course.id} initialReview={initialReview} />;
    }
    if (page === "courseware") {
      return (
        <Courseware
          courseId={course.id}
          routeSearch={routeSearch}
          classrooms={inCourseActive}
          defaultClassroomId={guideClassroomId}
          onOpenVideo={openVideoPage}
        />
      );
    }
    if (page === "videos") {
      return (
        <VideosPage
          courseId={course.id}
          routeSearch={routeSearch}
          onOpenCourseware={(materialId) => openCoursewarePage(materialId)}
        />
      );
    }
    if (page === "assessments") {
      return (
        <Assessments
          courseId={course.id}
          routeSearch={routeSearch}
        />
      );
    }
    if (!(page in courseScreens)) return null;
    const Screen = courseScreens[page as keyof typeof courseScreens];
    return <Screen courseId={course.id} />;
  }
  function statisticsGroup() {
    const active = statisticsNav.some(item => item.key === page);
    return (
      <SidebarGroup
        key={`${courseId}:statistics-nav`}
        id="statistics-nav"
        label={statisticsRoot.title}
        icon={statisticsRoot.icon}
        href={pageUrl(statisticsRoot.key, courseId, null)}
        exactActive={page === statisticsRoot.key}
        active={active}
        sidebar={sidebar}
        expandSidebar={() => setSidebar(true)}
        onNavigate={() => navigate(statisticsRoot.key)}
      >
        {statisticsChildren.map(link)}
      </SidebarGroup>
    );
  }
  const hub = page === "courses" || page === "packages";
  const brand = (<a
          href="/teacher/"
          className="brand"
          aria-label="游戏化Python教学智能体 教学工作台" title={!sidebar && !hub ? "游戏化Python教学智能体 · 教学工作台" : undefined}
          onClick={(e) => {
            e.preventDefault();
            navigate("courses");
          }}
        >
          <span className="brand-mark">
            <img src={brandIconUrl} alt="" width={38} height={38} aria-hidden="true" />
          </span>
          <span>
            游戏化Python教学智能体<small>教学工作台</small>
          </span>
        </a>);
  const accountMenu = (<DropdownMenu>
            <DropdownMenuTrigger render={<button className="account" aria-label={!hub && !sidebar ? `${user.name}，账号菜单` : undefined} title={!hub && !sidebar ? `${user.name}，账号菜单` : undefined} />}>
              {!hub && <span className="avatar" aria-hidden>{user.name.slice(0, 1)}</span>}
              <span>
                {hub ? `欢迎，${user.name}！` : user.name}
                {!hub && <small>{user.role === "admin" ? "管理员" : "教师"}</small>}
              </span>
              <ChevronDown size={15} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align={hub ? "end" : "start"}>
              <DropdownMenuItem onClick={() => { setVoicesMounted(true); setVoicesOpen(true); }}>
                <Mic />
                我的声音
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setPasswordOpen(true)}>
                <KeyRound />
                修改密码
              </DropdownMenuItem>
              <DropdownMenuItem disabled={busy} onClick={() => void logout()}>
                <LogOut />
                退出账号
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>);
  const myCourses = courses.data?.filter(row => row.teacher_id === user.id) ?? [];
  const routeBoundaryKey = `${user.id}:${courseId ?? "global"}:${usesClassPicker ? (classroomId ?? "none") : analyticsAllClassPage ? analyticsScopeKey(analyticsScope) : "course"}:${page}`;
  return (
    <>
    {hub ? <main className="course-hub hub-enter">
      <header className="hub-header">{brand}<div className="hub-actions">
        {accountMenu}
        {isAdmin && <ButtonLink href="/teacher/overview" variant="outline" onClick={e => { e.preventDefault(); navigate("overview"); }}><LayoutDashboard/>进入后台</ButtonLink>}

      </div></header>
      <ErrorNotice message={error}/>
      <Tabs value={page} onValueChange={value => navigate(value === "packages" ? "packages" : "courses")}>
        <TabsList aria-label="教学工作台">{hubNav.map(item => <TabsTrigger key={item.key} value={item.key}>{item.title}</TabsTrigger>)}</TabsList>
        <RouteErrorBoundary
          resetKey={`${user.id}:hub:${page}`}
          onBackToCourses={page === "packages" ? () => navigate("courses") : undefined}
        >
          <TabsContent value="courses"><CoursePicker classes={activeClasses} exportCourse={exportCourse} exporting={exporting} courses={courses} items={myCourses} onOpen={selectCourse} onCreated={openCreatedCourse} teacherName={user.name} admin={isAdmin}/></TabsContent>
          <TabsContent value="packages">
            <Suspense fallback={pageFallback("packages")}>
              <Packages revision={packageRevision} courses={myCourses} onCreated={openCreatedCourse}/>
            </Suspense>
          </TabsContent>
        </RouteErrorBoundary>
      </Tabs>
    </main> : <div className={`workbench ${sidebar ? "" : "sidebar-collapsed"}`}>
      {sidebar && <button className="sidebar-backdrop" aria-label="关闭导航菜单" onClick={() => setSidebar(false)} />}
      <aside id="workbench-sidebar" className="sidebar">
        {brand}
        <div className="sidebar-scroll">
          <div className="sidebar-return"><a href="/teacher/courses" aria-label="返回课程选择" title={sidebar ? undefined : "返回课程选择"} onClick={e => { e.preventDefault(); navigate("courses"); }}><ChevronLeft size={18} aria-hidden/><span className="nav-text">返回课程选择</span></a></div>
          {globalPage && isAdmin && <nav aria-label="工作台导航">{globalNav.map(link)}</nav>}
          {course && !globalPage && <nav aria-label="课程导航">
            {link(guideNav)}
            {navLink(classNav[0], page === "classes" || page === "students")}
            {statisticsGroup()}
            {link(classNav[1])}
            <p className="nav-label">课程内容</p>{contentNav.map(link)}
            <div className="course-settings-nav">{settingsNav.map(link)}</div>
          </nav>}
        </div>
        <div className="sidebar-bottom">
          {accountMenu}
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <Button
            variant="ghost"
            size="icon"
            aria-label={sidebar ? "收起导航" : "展开导航"}
            aria-expanded={sidebar}
            aria-controls="workbench-sidebar"
            onClick={() => setSidebar((v) => !v)}
          >
            {sidebar ? <PanelLeftClose /> : <PanelLeftOpen />}
          </Button>
          <span className="text-muted-foreground">教学工作台</span>
          <span className="text-border">/</span>
          {course && !globalPage && <span>{course.name} / </span>}
          <span>{pages.find((n) => n.key === page)?.title}</span>
          {usesClassPicker && classroom && <div className="class-picker">
            <span className="class-picker-label">当前班级</span>
            {inCourseActive.length === 1 && inCourseArchived.length === 0 ? <span aria-label="当前班级">{classroom.name}</span> : <ClassPicker
              activeClasses={inCourseActive}
              archivedClasses={inCourseArchived}
              value={classroom.id}
              disabled={busy || inCourseAll.length === 0}
              onChange={changeClass}
            />}
          </div>}
          {analyticsAllClassPage && course && classError && <div className="class-picker">
            <span className="class-picker-label">统计班级</span>
            <Button variant="outline" size="sm" onClick={() => setClassListRevision(v => v + 1)}>重新加载班级</Button>
          </div>}
          {analyticsAllClassPage && course && !classError && inCourseAll.length > 0 && <div className="class-picker">
            <span className="class-picker-label">统计班级</span>
            {inCourseActive.length === 1 && inCourseArchived.length === 0 ? (
              <span aria-label="统计班级">{inCourseActive[0].name}</span>
            ) : (
              <ClassPicker
                allowAll
                ariaLabel="统计班级"
                activeClasses={inCourseActive}
                archivedClasses={inCourseArchived}
                value={analyticsScope}
                disabled={busy}
                onChange={changeAnalyticsScope}
              />
            )}
          </div>}
          {classPage && classroom && !isArchivedClassroom && <Button
            className="shrink-0"
            variant="outline"
            size="sm"
            disabled={!classroom || openingTown || user.must_change_password}
            aria-busy={openingTown}
            onClick={() => classroom && void enterTown(classroom.id)}
          >
            {openingTown ? "正在进入小镇…" : "进入小镇"}
            {openingTown ? <LoaderCircle data-icon="inline-end" className="animate-spin motion-reduce:animate-none" /> : <ExternalLink data-icon="inline-end" />}
          </Button>}
        </header>
        <main className={course && page === "content-graph" ? "main-content graph-main"
          : course && (page === "courseware" || page === "videos") ? "main-content courseware-main" : "main-content"}>
          <ErrorNotice message={error} />
          <RouteErrorBoundary resetKey={routeBoundaryKey} onBackToCourses={() => navigate("courses")}>
            <Suspense key={`${user.id}:${classPage ? classroomId : courseId}:${page}`} fallback={pageFallback(page)}>
              <TablePreferences><div className="page-stage">{renderPage()}</div></TablePreferences>
            </Suspense>
          </RouteErrorBoundary>
        </main>
      </div>
    </div>}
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
                取消
              </Button>
              <Button type="submit" disabled={busy}>
                创建班级
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
