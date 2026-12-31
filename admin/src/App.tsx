import { useAuthoringFlow } from "@/features/assessments/authoring-flow";
import { AuthoringProvider, useAuthoringQueue } from "@/features/authoring/provider";
import { TablePreferences } from "@/components/management-table";
import { RouteErrorBoundary, lazyRoute } from "@/components/route-error-boundary";
import brandIconUrl from "@/assets/favicon.svg";
import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import {
  Bell,
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  ExternalLink,
  FileQuestionMark,
  FolderKanban,
  Gauge,
  Home,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListTodo,
  LoaderCircle,
  LogOut,
  Menu,
  Mic,
  NotebookPen,
  Package,
  Plus,
  School,
  Settings,
  SlidersHorizontal,
  ShieldCheck,
  TriangleAlert,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SelectField } from "@/components/select-field";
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
import { useCreationNotices } from "@/features/creation/use-creation-notices";
import { api, errorMessage, scoped, setToken, token } from "@/lib/api";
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
  useAdminInboxBadge,
  useCourseInboxBadge,
  type InboxTab,
} from "@/features/inbox/global-inbox-sheet";
import type { ChapterStudioView } from "@/features/chapter-studio/chapter-studio-page";
import type { AnalyticsHubTab } from "@/features/analytics/analytics-hub-page";
import type { ClassesHubTab } from "@/features/management/classes-hub-page";
import type {
  AdminAccountsTab,
  AdminCoursesTab,
  AdminOpsTab,
} from "@/features/management/admin-hubs";
import { DraftProvider, useCanLeave } from "@/lib/drafts";
import {
  isTownPopupBlockedError,
  openTownPreview,
  openTownPreviewInCurrentTab,
  townWorldUrl,
  type TownTarget,
} from "@/lib/town-preview";
import type { User, Classroom, CourseInstance, Course } from "@/lib/types";
import { CoursePicker } from "@/pages/course-workspace";
import type { GuideTarget } from "@/pages/course-guide";
import { useResource } from "@/lib/use-resource";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Login } from "@/pages/login";

const MyVoicesDialog = lazyRoute(() =>
  import("@/features/voices/my-voices-dialog").then((m) => ({
    default: m.MyVoicesDialog,
  })),
);
const MyVoicesPanel = lazyRoute(() =>
  import("@/features/voices/my-voices-dialog").then((m) => ({
    default: m.MyVoicesPanel,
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
const StudentCreation = lazyRoute(() => import("@/features/creation/student-creation").then(m => ({default:m.StudentCreation})));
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
const GlobalOverview = lazyRoute(() =>
  import("@/features/management/overview").then((m) => ({
    default: m.GlobalOverview,
  })),
);
const ModelCenter = lazyRoute(() =>
  import("@/features/management/model-center").then((m) => ({ default: m.ModelCenter })),
);
const UsageSettings = lazyRoute(() =>
  import("@/features/management/usage-settings").then((m) => ({ default: m.UsageSettings })),
);
const TeachingRoles = lazyRoute(() =>
  import("@/features/management/platform-roles").then((m) => ({ default: m.TeachingRoles })),
);
const AdminCoursesHub = lazyRoute(() =>
  import("@/features/management/admin-hubs").then((m) => ({
    default: m.AdminCoursesHub,
  })),
);
const AdminAccountsHub = lazyRoute(() =>
  import("@/features/management/admin-hubs").then((m) => ({
    default: m.AdminAccountsHub,
  })),
);
const AdminOpsHub = lazyRoute(() =>
  import("@/features/management/admin-hubs").then((m) => ({
    default: m.AdminOpsHub,
  })),
);

const adminPrimaryNav = [
  { key: "overview", title: "全站运行概览", icon: ChartNoAxesCombined },
  { key: "global-courses", title: "课程与班级", icon: BookOpen },
  { key: "teachers", title: "用户账号", icon: Users },
  { key: "system", title: "模型库", icon: Settings },
  { key: "model-assignments", title: "功能用模", icon: SlidersHorizontal },
  { key: "model-usage", title: "用量与并发", icon: Gauge },
  { key: "teaching-roles", title: "教学角色", icon: UsersRound },
  { key: "global-synthesis", title: "任务与判题运维", icon: ListTodo },
] as const;

const adminAllKeys = [
  "overview",
  "global-courses",
  "global-classes",
  "global-packages",
  "teachers",
  "accounts",
  "global-synthesis",
  "global-judge",
  "system",
  "model-assignments",
  "model-usage",
  "teaching-roles",
] as const;

const adminKeySet = new Set<string>(adminAllKeys);

const coursePrimaryNav = [
  { key: "guide", title: "课程概览", icon: Home, group: "top" },
  { key: "courseware", title: "备课与章节", icon: Layers, group: "备课" },
  { key: "assessments", title: "题库与试卷", icon: FileQuestionMark, group: "备课" },
  { key: "classes", title: "班级与安排", icon: Users, group: "教学" },
  { key: "student-creation", title: "学生创作", icon: NotebookPen, group: "教学" },
  { key: "insights", title: "学期统计", icon: ChartNoAxesCombined, group: "教学" },
] as const;

const courseSubRoutes = [
  { key: "content-graph", title: "全课知识图谱" },
  { key: "videos", title: "视频管理" },
  { key: "activities", title: "备课与章节" },
  { key: "students", title: "学生名单" },
  { key: "teaching", title: "章节安排" },
  { key: "details", title: "任务点明细" },
  { key: "grades", title: "学生成绩" },
  { key: "mistakes", title: "错题与薄弱点" },
  { key: "assistant-stats", title: "AI 助教统计" },
  { key: "judge", title: "判题监控" },
  { key: "synthesis", title: "后台任务" },
] as const;

const courseAllKeys = new Set<string>([
  ...coursePrimaryNav.map((n) => n.key),
  ...courseSubRoutes.map((n) => n.key),
]);

const hubNav = [
  { key: "courses", title: "我的课程", icon: School },
  { key: "packages", title: "课程包中心", icon: Package },
  { key: "voices", title: "我的音色", icon: Mic },
] as const;

const allRouteKeys = [
  ...hubNav.map((n) => n.key),
  ...adminAllKeys,
  ...coursePrimaryNav.map((n) => n.key),
  ...courseSubRoutes.map((n) => n.key),
] as const;
type Page = (typeof allRouteKeys)[number];

const ADMIN_PAGE_TITLES: Record<(typeof adminAllKeys)[number], string> = {
  overview: "全站运行概览",
  "global-courses": "全站课程",
  "global-classes": "教学班级",
  "global-packages": "全站课程包",
  teachers: "教师账号",
  accounts: "学生账号",
  "global-synthesis": "后台任务队列",
  "global-judge": "判题服务与提交",
  system: "模型库",
  "model-assignments": "功能用模",
  "model-usage": "用量与并发",
  "teaching-roles": "教学角色",
};

const HUB_PAGE_TITLES: Record<(typeof hubNav)[number]["key"], string> = {
  courses: "我的课程",
  packages: "课程包中心",
  voices: "我的音色",
};

const COURSE_PAGE_TITLES: Record<string, string> = {
  ...Object.fromEntries(coursePrimaryNav.map((item) => [item.key, item.title])),
  ...Object.fromEntries(courseSubRoutes.map((item) => [item.key, item.title])),
};

function resolveDocumentTitle(opts: {
  loading: boolean;
  user: User | null;
  page: Page;
  courseName?: string;
}): string {
  if (opts.loading) return "教学工作台";
  if (!opts.user) return "登录 · 教学工作台";
  if (opts.user.must_change_password) return "修改初始密码 · 教学工作台";
  if (opts.page === "courses" || opts.page === "packages" || opts.page === "voices") {
    return `${HUB_PAGE_TITLES[opts.page]} · 教学工作台`;
  }
  if (adminKeySet.has(opts.page)) {
    const subTitle =
      ADMIN_PAGE_TITLES[opts.page as (typeof adminAllKeys)[number]] ??
      "全站运行概览";
    return `平台管理台 · ${subTitle}`;
  }
  const routeTitle = COURSE_PAGE_TITLES[opts.page] ?? "课程工作台";
  return opts.courseName
    ? `${routeTitle} · ${opts.courseName}`
    : `${routeTitle} · 教学工作台`;
}

const SIDEBAR_STORAGE_KEY = "pythontopia_sidebar_collapsed";

function readInitialSidebarOpen(): boolean {
  if (window.matchMedia?.("(max-width: 700px)").matches) return false;
  try {
    const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (saved === "1") return false;
    if (saved === "0") return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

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

const legacyCoursewareRoutes = ["curriculum", "materials", "content-list"];

function currentPage(): Page {
  const part = location.pathname.split("/")[2];
  if ((part === "packages" || part === "voices") && location.search) {
    history.replaceState({}, "", `/teacher/${part}`);
  }
  if (part === "content-review") {
    const params = new URLSearchParams(location.search);
    const rawMaterial = params.get("material_id") ?? "";
    const id = Number(rawMaterial);
    params.delete("material_id");
    if (/^\d+$/.test(rawMaterial) && Number.isSafeInteger(id) && id > 0) {
      params.set("material", String(id));
    }
    const qs = params.toString();
    history.replaceState(
      history.state,
      "",
      `/teacher/courseware${qs ? `?${qs}` : ""}`,
    );
    return "courseware";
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
  if (["system", "model-assignments", "model-usage", "teaching-roles"].includes(target)) return <SettingsSkeleton />;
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

const CHAPTER_PREFIX_RE =
  /^第\s*(?:\d+|[零一二三四五六七八九十百千万两]+)\s*章/;

const COMPACT_STUDIO_MAX_WIDTH = 1280;

function readIsCompactViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.innerWidth === "number" && window.innerWidth > 0) {
    return window.innerWidth <= COMPACT_STUDIO_MAX_WIDTH;
  }
  return Boolean(
    window.matchMedia?.(`(max-width: ${COMPACT_STUDIO_MAX_WIDTH}px)`).matches,
  );
}

function hasFocusMaterialParam(search: string): boolean {
  const raw = Number(new URLSearchParams(search).get("material"));
  return Number.isSafeInteger(raw) && raw > 0;
}

type CompactSidebarMode = "none" | "studio-compact" | "focus" | "graph";

function isStudioRoute(page: Page): boolean {
  return (
    page === "courseware" ||
    page === "activities" ||
    page === "content-graph" ||
    page === "videos"
  );
}

function resolveCompactSidebarMode(
  page: Page,
  search: string,
  isCompactViewport: boolean,
): CompactSidebarMode {
  if (page === "content-graph") return "graph";
  if (isStudioRoute(page) && hasFocusMaterialParam(search)) return "focus";
  if (isCompactViewport && isStudioRoute(page)) return "studio-compact";
  return "none";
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

function suspenseScopeKey(
  page: Page,
  courseId: number,
  classroomId: number | null,
): string {
  if (isStudioRoute(page)) return `course:${courseId}:studio`;
  if (isClassesRoute(page)) return `course:${courseId}:classes`;
  if (page === "student-creation") return `course:${courseId}:student-creation`;
  if (isAnalyticsHubRoute(page)) return `course:${courseId}:analytics`;
  if (
    page === "global-courses" ||
    page === "global-classes" ||
    page === "global-packages"
  ) {
    return "admin:courses";
  }
  if (page === "teachers" || page === "accounts") {
    return "admin:accounts";
  }
  if (page === "global-synthesis" || page === "global-judge") {
    return "admin:ops";
  }
  return `${courseId}:${classroomId ?? ""}:${page}`;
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
    [userSidebarPref, setUserSidebarPref] = useState<boolean>(
      readInitialSidebarOpen,
    ),
    [isCompactViewport, setIsCompactViewport] = useState<boolean>(
      readIsCompactViewport,
    ),
    [compactSidebar, setCompactSidebar] = useState<{
      mode: CompactSidebarMode;
      override: boolean | null;
    }>(() => ({
      mode: resolveCompactSidebarMode(
        currentPage(),
        location.search,
        readIsCompactViewport(),
      ),
      override: null,
    }));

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
  const [creationVisit, setCreationVisit] = useState(0);
  const [analyticsScopeNotice, setAnalyticsScopeNotice] = useState("");
  const [hubCreateOpen, setHubCreateOpen] = useState(false);
  const [hubPackageCount, setHubPackageCount] = useState<number | null>(null);
  const [hubVoiceCount, setHubVoiceCount] = useState<number | null>(null);
  const [studioResetFocusSeq, setStudioResetFocusSeq] = useState(0);
  const [judgeStatus, setJudgeStatus] = useState<{
    paused: boolean;
    attentionCount: number;
  }>({ paused: false, attentionCount: 0 });
  const lastJudgeProbeRef = useRef<{
    userId: number;
    url: string;
    revision: number;
  } | null>(null);
  const handleJudgeStatusChange = useCallback(
    (next: { paused: boolean; attentionCount: number }) => {
      setJudgeStatus((prev) =>
        prev.paused === next.paused && prev.attentionCount === next.attentionCount
          ? prev
          : next,
      );
    },
    [],
  );

  // Town Preview configuration dialog state (Demo A3)
  const [townDialogOpen, setTownDialogOpen] = useState(false);
  const [townRoomId, setTownRoomId] = useState<number | null>(null);
  const [townChapterId, setTownChapterId] = useState<string>("hub");
  const [townPopupBlocked, setTownPopupBlocked] = useState(false);

  useEffect(() => {
    const syncViewport = () => {
      setIsCompactViewport(readIsCompactViewport());
    };
    window.addEventListener("resize", syncViewport);
    const media = window.matchMedia?.(
      `(max-width: ${COMPACT_STUDIO_MAX_WIDTH}px)`,
    );
    media?.addEventListener?.("change", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
      media?.removeEventListener?.("change", syncViewport);
    };
  }, []);

  const compactMode = resolveCompactSidebarMode(
    page,
    routeSearch,
    isCompactViewport,
  );
  const isCompactRoute = compactMode !== "none";
  if (compactSidebar.mode !== compactMode) {
    setCompactSidebar({ mode: compactMode, override: null });
  }
  const sidebar = isCompactRoute
    ? compactSidebar.mode === compactMode
      ? (compactSidebar.override ?? false)
      : false
    : userSidebarPref;

  function toggleSidebar() {
    if (isCompactRoute) {
      setCompactSidebar({ mode: compactMode, override: !sidebar });
      return;
    }
    setUserSidebarPref((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "0" : "1");
      } catch {
        // ignore
      }
      return next;
    });
  }

  function closeSidebar() {
    if (isCompactRoute) {
      setCompactSidebar({ mode: compactMode, override: false });
      return;
    }
    setUserSidebarPref(false);
  }

  async function exportCourse(targetCourse: Pick<CourseInstance, "id" | "name">) {
    if (exporting !== null) return;
    const session = token();
    setExporting(targetCourse.id);
    const started = Date.now();
    const toastId = toast.add({
      type: "loading",
      timeout: 0,
      title: `正在导出课程包 · ${targetCourse.name}`,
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
        `/teacher/courses/${targetCourse.id}/export`,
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

  const hub = page === "courses" || page === "packages" || page === "voices";
  const globalPage = adminKeySet.has(page);
  const activeCourseIdForBadge =
    user && !user.must_change_password && !hub && !globalPage && course
      ? course.id
      : null;
  const creation = useCreationNotices(activeCourseIdForBadge, user?.id, inboxOpen);
  const flow = useAuthoringFlow();
  const authoringCourseId = flow ? null : activeCourseIdForBadge;
  const authoring = useAuthoringQueue(authoringCourseId, user?.id, inboxOpen, inboxRevision);
  const inboxFeed = useCourseInboxBadge(
    activeCourseIdForBadge, inboxRevision, inboxOpen && inboxTab === "jobs", user?.id,
  );
  const inboxBadge = flow ? {
    ...inboxFeed, materialCount: 0, materialPagesCount: 0, questionCount: 0,
    reviewCount: flow.queue.count, activeJobsCount: flow.queue.running.length,
    totalBadge: flow.queue.total,
  } : {
    ...inboxFeed,
    reviewCount: inboxFeed.reviewCount + authoring.count,
    activeJobsCount: inboxFeed.activeJobsCount + authoring.running.length,
    failedJobsCount: inboxFeed.failedJobsCount + authoring.failed,
    totalBadge: inboxFeed.totalBadge + authoring.total,
  };
  const adminBadge = useAdminInboxBadge(
    Boolean(user && !user.must_change_password && user.role === "admin" && globalPage),
    inboxRevision,
    inboxOpen,
    user?.id,
  );

  // Lazy-fetch chapter options when Town Preview dialog opens
  const townCatalog = useResource<Course>(
    townDialogOpen && course ? scoped("/teacher/catalog?view=chapters", course.id) : null,
  );
  const townReleases = useResource<ChapterRelease[]>(
    townDialogOpen && townRoomId ? `/teacher/classrooms/${townRoomId}/releases` : null,
  );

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
  const classPage = ["student-creation", "students", "teaching", "judge", "details", "grades"].includes(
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
      setRouteSearch(url.search);
    }
  }, [classroomId, usesClassPicker, classPage, storageKey, requestedClass, page]);

  const userIdForJudge = user?.id ?? null;
  const userRoleForJudge = user?.role ?? null;
  const userMustChangePassword = Boolean(user?.must_change_password);
  const courseIdForJudge = course?.id ?? null;
  const judgeProbeUrl =
    !userIdForJudge || userMustChangePassword || hub
      ? null
      : globalPage
        ? userRoleForJudge === "admin"
          ? "/teacher/judge/service"
          : null
        : courseIdForJudge && classroomId
          ? `/teacher/judge/service?classroom_id=${classroomId}`
          : null;

  // Lightweight non-blocking judge status probe for sidebar & admin badges
  useEffect(() => {
    if (!userIdForJudge || !judgeProbeUrl) {
      lastJudgeProbeRef.current = null;
      setJudgeStatus((prev) =>
        prev.paused || prev.attentionCount !== 0
          ? { paused: false, attentionCount: 0 }
          : prev,
      );
      return;
    }
    if (
      lastJudgeProbeRef.current?.userId === userIdForJudge &&
      lastJudgeProbeRef.current.url === judgeProbeUrl &&
      lastJudgeProbeRef.current.revision === inboxRevision
    ) {
      return;
    }
    const controller = new AbortController();
    api
      .get<{
        paused?: boolean;
        counts?: Record<string, number>;
        global_counts?: Record<string, number> | null;
      }>(judgeProbeUrl, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || !res) return;
        lastJudgeProbeRef.current = {
          userId: userIdForJudge,
          url: judgeProbeUrl,
          revision: inboxRevision,
        };
        const counts =
          (globalPage ? (res.global_counts ?? res.counts) : res.counts) ?? {};
        const attention =
          (counts.submission_unknown ?? 0) + (counts.infrastructure_error ?? 0);
        handleJudgeStatusChange({
          paused: Boolean(res.paused),
          attentionCount: attention,
        });
      })
      .catch(() => {
        // optional badge probe
      });
    return () => controller.abort();
  }, [
    userIdForJudge,
    judgeProbeUrl,
    globalPage,
    inboxRevision,
    handleJudgeStatusChange,
  ]);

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
        "student-creation",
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
    setAnalyticsScopeNotice("");
    const target: Page = globalPage || hub ? "guide" : page;
    pushUrl(pageUrl(target, nextId, null, undefined, { kind: "active" }));
    setPage(target);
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
                adminKeySet.has(location.pathname.split("/")[2])
              ) {
                setPage(returnToCourses());
                setRouteSearch("");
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
      setTownDialogOpen(false);
      setTownPopupBlocked(false);
      setHubPackageCount(null);
      setHubVoiceCount(null);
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
        const allowedNext =
          user?.role !== "admin" && adminKeySet.has(next)
            ? returnToCourses()
            : next;
        setCourseId(Number(new URLSearchParams(location.search).get("course")));
        setRequestedClass(
          Number(new URLSearchParams(location.search).get("class")) || null,
        );
        setRouteSearch(location.search);
        setRouteHistoryScope(readHistoryAnalyticsScope(history.state));
        setPage(allowedNext);
      } else {
        history.pushState({}, "", pageUrl(page));
      }
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [canLeave, page, pageUrl, user?.role]);

  function navigate(next: Page) {
    if (next !== page && !canLeave()) return;
    if (window.matchMedia?.("(max-width: 700px)").matches) closeSidebar();
    if (next === "courseware" && isStudioRoute(page)) {
      // Re-clicking 「备课与章节」 exits Deck Focus Mode back to chapter planning
      setStudioResetFocusSeq((n) => n + 1);
      if (
        page !== "courseware" ||
        location.search.includes("material=") ||
        location.search.includes("view=")
      ) {
        pushUrl(pageUrl("courseware"));
        setPage("courseware");
      }
      return;
    }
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
      setTownDialogOpen(false);
      setTownPopupBlocked(false);
      setHubPackageCount(null);
      setHubVoiceCount(null);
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

  async function enterTown(id: TownTarget, chapterId?: number | null) {
    const capturedToken = token();
    setOpeningTown(true);
    setTownPopupBlocked(false);
    try {
      await openTownPreview(id, chapterId ? { chapterId } : undefined);
      setTownDialogOpen(false);
    } catch (e) {
      if (capturedToken === token()) {
        if (isTownPopupBlockedError(e)) {
          setTownPopupBlocked(true);
        }
        toast.add({ title: errorMessage(e), type: "warning" });
      }
    } finally {
      setOpeningTown(false);
    }
  }

  async function enterTownInCurrentTab(id: TownTarget, chapterId?: number | null) {
    const capturedToken = token();
    setOpeningTown(true);
    try {
      await openTownPreviewInCurrentTab(
        id,
        chapterId ? { chapterId } : undefined,
      );
    } catch (e) {
      if (capturedToken === token()) {
        toast.add({ title: errorMessage(e), type: "warning" });
      }
      setOpeningTown(false);
    }
  }

  function openTownConfigDialog(initialChapterId?: number | null, roomId: number | null = guideClassroomId) {
    if (!course) return;
    setTownRoomId(roomId);
    setTownChapterId(initialChapterId ? String(initialChapterId) : "hub");
    setTownPopupBlocked(false);
    setTownDialogOpen(true);
  }

  const documentTitle = page === "assessments" ? `智能题库 · ${course?.name ?? "教学工作台"}` : resolveDocumentTitle({
    loading,
    user,
    page,
    courseName: course?.name,
  });

  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);

  if (loading) return <AppShellSkeleton />;
  if (!user)
    return (
      <>
        <ErrorNotice message={error} />
        <Login
          onLogin={(u) => {
            setError("");
            setPage(returnToCourses());
            setRouteSearch("");
            setRouteHistoryScope(null);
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
    target: "students" | "teaching" | "grades" | "insights" | "judge" = "students",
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

  function openInbox(preferredTab?: InboxTab) {
    if (globalPage) {
      setInboxTab("jobs");
      setInboxOpen(true);
      return;
    }
    const smartTab: InboxTab =
      preferredTab ?? (inboxBadge.reviewCount + creation.count > 0 ? "review" : "jobs");
    setInboxTab(smartTab);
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
      case "overview":
        return (
          <GlobalOverview
            courses={courses.data ?? []}
            classes={activeClasses}
            onOpen={(id) => void openClass(id)}
          />
        );
      case "global-courses":
      case "global-classes":
      case "global-packages":
        return (
          <AdminCoursesHub
            activeTab={page as AdminCoursesTab}
            onTabChange={(t) => navigate(t)}
            courses={courses}
            classes={activeClasses}
            exporting={exporting}
            exportCourse={exportCourse}
            packageRevision={packageRevision}
            onOpenCourse={selectCourse}
            onOpenClass={(id) => void openClass(id)}
            onOpenAnalytics={(id) => void openClass(id, "grades")}
            onChanged={() => setClassListRevision((value) => value + 1)}
          />
        );
      case "teachers":
      case "accounts":
        return (
          <AdminAccountsHub
            activeTab={page as AdminAccountsTab}
            onTabChange={(t) => navigate(t)}
            onChanged={() => setClassListRevision((value) => value + 1)}
          />
        );
      case "global-synthesis":
      case "global-judge":
        return (
          <AdminOpsHub
            activeTab={page as AdminOpsTab}
            onTabChange={(t) => navigate(t)}
            onOpenCourse={(id) => {
              if (!canLeave()) return;
              setCourseId(id);
              setRequestedClass(null);
              pushUrl(pageUrl("guide", id, null));
              setPage("guide");
            }}
            onOpenSettings={() => navigate("system")}
          />
        );
      case "system":
      case "model-assignments":
        return <ModelCenter key={page} assignment={page === "model-assignments"}
          onSwitch={() => navigate(page === "system" ? "model-assignments" : "system")} />;
      case "model-usage":
        return <UsageSettings />;
      case "teaching-roles":
        return <TeachingRoles />;
    }

    if (!course) {
      return courses.loading ? (
        pageFallback(page)
      ) : (
        <Empty title="课程不存在或无法访问" />
      );
    }

    const fullCourse = courses.data?.find((c) => c.id === course.id);

    if (page === "guide") {
      return (
        <CourseOverview
          courseId={course.id}
          courseName={course.name}
          courseRevision={fullCourse?.revision}
          classroomId={guideClassroomId}
          activeClasses={inCourseActive}
          archivedClasses={inCourseArchived}
          revision={classListRevision + inboxRevision}
          reviewSummary={inboxBadge.reviewSummary}
          openingTown={openingTown}
          onEnterTown={(id) => void enterTown(id)}
          onCreateClass={openNewClassDialog}
          onCourseRenamed={() => courses.reload()}
          onExportCourse={() => void exportCourse(course)}
          exportingCourse={exporting === course.id}
          onOpenStudents={(id) => void openClass(id, "students")}
          onOpenSchedule={(id) => void openClass(id, "teaching")}
          onOpenAnalytics={(id, target) => void openClass(id, target ?? "insights")}
          onOpenReview={(t) => openInbox(t ?? "review")}
          onOpenChapter={(chapterId) => {
            if (!canLeave()) return;
            pushUrl(
              pageUrl("courseware", course.id, null, {
                chapter: String(chapterId),
              }),
            );
            setPage("courseware");
          }}
          onOpenCoursewarePage={openCoursewarePage}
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
      return (
        <ChapterStudioPage
          key={course.id}
          courseId={course.id}
          routeSearch={routeSearch}
          classrooms={inCourseActive}
          defaultClassroomId={guideClassroomId}
          initialView={studioInitialView(page)}
          resetFocusSeq={studioResetFocusSeq}
          onOpenTownPreview={openTownConfigDialog}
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

    if (page === "student-creation") {
      return <StudentCreation key={creationVisit} initialTab={new URLSearchParams(routeSearch).get("queue") === "feedback" ? "1" : "0"} onUpdate={creation.refresh} rooms={inCourseActive} cid={guideClassroomId} change={changeClass} error={classError} loading={classes === null && !classError} />;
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
          judgeStatus={judgeStatus}
          onJudgeStatusChange={handleJudgeStatusChange}
        />
      );
    }

    if (page === "assessments") {
      return (
        <Assessments
          courseId={course.id}
          routeSearch={routeSearch}
          onOpenCoursewarePage={openCoursewarePage}
          onOpenChapterActivity={(chId) => {
            if (!canLeave()) return;
            pushUrl(pageUrl("courseware", course.id, null, { chapter: String(chId) }));
            setPage("courseware");
          }}
        />
      );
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

  const showTownButton =
    Boolean(course) &&
    !globalPage &&
    !hub &&
    !(isArchivedClassroom && usesClassPicker);
  const townTarget = townRoomId == null
    ? (course && { courseId: course.id })
    : inCourseActive.find((room) => room.id === townRoomId)?.id;
  const townEntryChapter = townChapterId === "hub" ? null : Number(townChapterId);
  const townChapters = (townCatalog.data?.chapters ?? []).map((ch, index) => {
    const title = CHAPTER_PREFIX_RE.test(ch.title.trim())
      ? ch.title
      : `第 ${ch.order_index ?? index + 1} 章 · ${ch.title}`;
    const closed = townReleases.data !== null &&
      chapterReleaseState(townReleases.data.find(r => r.chapter_id === ch.id)) !== "published";
    return { value: String(ch.id), label: closed ? title + "（本班未开放）" : "直达" + title, closed };
  });
  const selectedTownChapter = townChapters.find(ch => ch.value === townChapterId);
  const canEnterTown = !!townTarget && !openingTown && !selectedTownChapter?.closed;

  const pillFailedCount = globalPage
    ? adminBadge.failedJobsCount
    : inboxBadge.failedJobsCount;
  const pillRunningCount = globalPage
    ? adminBadge.activeJobsCount
    : inboxBadge.activeJobsCount;
  const pillTotalCount = globalPage
    ? adminBadge.totalBadge
    : inboxBadge.totalBadge + creation.count;
  const pillDotClass =
    pillFailedCount > 0
      ? "bg-red-500"
      : pillRunningCount > 0
        ? "bg-blue-500 animate-pulse"
        : !globalPage && inboxBadge.reviewCount + creation.count > 0
          ? "bg-amber-500"
          : null;

  const brand = (
    <a
      href="/teacher/courses"
      className="brand"
      aria-label="Python游戏化教学智能体"
      title="返回我的课程中心"
      onClick={(e) => {
        e.preventDefault();
        navigate("courses");
      }}
    >
      <span className="brand-mark">
        <img src={brandIconUrl} alt="" width={28} height={28} aria-hidden="true" />
      </span>
      <span className="truncate">Python游戏化教学智能体</span>
    </a>
  );

  const accountMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-2 px-2"
            aria-label={`${user.name}，账号菜单`}
          />
        }
      >
        <Avatar size="sm">
          <AvatarFallback>{user.name.slice(0, 1)}</AvatarFallback>
        </Avatar>
        <span className="max-w-[120px] truncate text-sm font-medium">
          {user.name}
        </span>
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <div className="px-2.5 py-2 text-xs text-muted-foreground">
          <div className="font-medium text-foreground">{user.name}</div>
          <div className="mt-0.5 tabular-nums">
            工号 {user.student_id || "—"} · {isAdmin ? "管理员" : "教师"}
          </div>
        </div>
        <DropdownMenuSeparator />
        {isAdmin && (
          <>
            {globalPage ? (
              <DropdownMenuItem onClick={() => navigate("courses")}>
                <School />
                返回教师工作台
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => navigate("overview")}>
                <LayoutDashboard />
                进入平台管理台
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuItem
          onClick={() => {
            setVoicesMounted(true);
            setVoicesOpen(true);
          }}
        >
          <Mic />
          我的音色
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("packages")}>
          <Package />
          课程包中心
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setPasswordOpen(true)}>
          <KeyRound />
          修改密码
        </DropdownMenuItem>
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
    if (key === "student-creation") return page === key;
    if (key === "insights") return isAnalyticsHubRoute(page);
    return false;
  }

  function isAdminPrimaryActive(key: (typeof adminPrimaryNav)[number]["key"]) {
    if (key === "overview") return page === "overview";
    if (key === "global-courses") {
      return (
        page === "global-courses" ||
        page === "global-classes" ||
        page === "global-packages"
      );
    }
    if (key === "teachers") return page === "teachers" || page === "accounts";
    if (key === "system" || key === "model-assignments" || key === "model-usage" || key === "teaching-roles") return page === key;
    if (key === "global-synthesis") {
      return page === "global-synthesis" || page === "global-judge";
    }
    return false;
  }

  const routeBoundaryKey = `${user.id}:${courseId ?? "global"}:${usesClassPicker ? (classroomId ?? "none") : analyticsAllClassPage ? analyticsScopeKey(analyticsScope) : "course"}:${page}`;

  const courseGroups = ["备课", "教学"] as const;
  const topCourseNavItem = coursePrimaryNav[0];
  const TopCourseIcon = topCourseNavItem.icon;

  return (
    <AuthoringProvider key={user.id + ":" + authoringCourseId} courseId={authoringCourseId} viewerId={user.id} queue={authoring}>
    <div className="app-shell">
      {/* Unified full-width sticky Topbar across Hub, Course & Admin (Demo A1–A3) */}
      <header className="topbar">
        {!hub && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={sidebar ? "收起导航" : "展开导航"}
            aria-expanded={sidebar}
            aria-controls="workbench-sidebar"
            onClick={toggleSidebar}
          >
            <Menu className="size-4" aria-hidden />
          </Button>
        )}

        {brand}

        {course && !globalPage && !hub && (
          <>
            <span className="topbar-sep" aria-hidden>
              /
            </span>
            <SelectField
              aria-label="切换课程"
              title={course.name}
              className="h-8 max-w-[min(24rem,36vw)] text-sm font-medium"
              value={String(course.id)}
              onValueChange={(v) => switchCourseInWorkbench(Number(v))}
            >
              {switcherCourses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          </>
        )}

        {globalPage && !hub && (
          <>
            <span className="topbar-sep" aria-hidden>
              /
            </span>
            <Badge variant="info" className="gap-1 px-2 py-0.5 text-xs">
              <ShieldCheck className="size-3.5" aria-hidden />
              平台管理台
            </Badge>
          </>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {hub && isAdmin && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs font-medium"
              onClick={() => navigate("overview")}
            >
              <LayoutDashboard className="size-3.5" aria-hidden />
              平台管理台
            </Button>
          )}
          {showTownButton && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 text-xs font-medium"
              disabled={openingTown || user.must_change_password}
              aria-busy={openingTown}
              title="以教师体验身份进入学生学习世界，独立沙盒不污染真实成绩"
              onClick={() => openTownConfigDialog()}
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

          {!hub && (globalPage || course) && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-full px-3 text-xs font-medium"
              onClick={() => openInbox()}
              aria-label={globalPage ? "后台任务" : "待处理"}
            >
              {pillDotClass && (
                <span
                  className={`size-2 shrink-0 rounded-full ${pillDotClass}`}
                  aria-hidden
                />
              )}
              <Bell className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{globalPage ? "后台任务" : "待处理"}</span>
              {pillTotalCount > 0 && (
                <span className="font-mono font-semibold tabular-nums">
                  {pillTotalCount}
                </span>
              )}
              {pillRunningCount > 0 ? (
                <span className="hidden text-blue-600 sm:inline dark:text-blue-400">
                  · {pillRunningCount} 运行中
                </span>
              ) : pillFailedCount > 0 ? (
                <span className="hidden text-destructive sm:inline">
                  · {pillFailedCount} 异常
                </span>
              ) : null}
            </Button>
          )}

          {accountMenu}
        </div>
      </header>

      {hub ? (
        <div className="hub-scroll">
          <main className="course-hub hub-enter">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="font-heading text-2xl font-bold tracking-tight">
                  欢迎，{user.name} 老师
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  在此管理负责的课程、课程包导入导出与个人配音音色。
                </p>
              </div>
              <Button
                size="sm"
                variant={page === "courses" ? "default" : "outline"}
                onClick={() => {
                  if (page !== "courses") navigate("courses");
                  setHubCreateOpen(true);
                }}
              >
                <Plus aria-hidden />
                创建新课程
              </Button>
            </div>
            <ErrorNotice message={error} />
            <Tabs
              value={page}
              onValueChange={(value) => {
                if (value === "packages" || value === "voices" || value === "courses") {
                  navigate(value);
                }
              }}
            >
              <TabsList variant="line" aria-label="教学工作台">
                {hubNav.map((item) => {
                  const Icon = item.icon;
                  const count =
                    item.key === "courses"
                      ? myCourses.length
                      : item.key === "packages"
                        ? hubPackageCount
                        : hubVoiceCount;
                  return (
                    <TabsTrigger key={item.key} value={item.key} className="gap-1.5">
                      <Icon className="size-4" aria-hidden />
                      {item.title}
                      {count !== null && count > 0 && (
                        <Badge
                          variant="secondary"
                          className="h-4.5 px-1.5 text-[11px] tabular-nums"
                        >
                          {count}
                        </Badge>
                      )}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
              <RouteErrorBoundary
                resetKey={`${user.id}:hub:${page}`}
                onBackToCourses={
                  page !== "courses" ? () => navigate("courses") : undefined
                }
              >
                <TabsContent value="courses" className="pt-3">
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
                    createOpen={hubCreateOpen}
                    onCreateOpenChange={setHubCreateOpen}
                  />
                </TabsContent>
                <TabsContent value="packages" className="pt-3">
                  <Suspense fallback={pageFallback("packages")}>
                    <Packages
                      revision={packageRevision}
                      courses={myCourses}
                      onCreated={openCreatedCourse}
                      onCountChange={setHubPackageCount}
                      onOpenGlobalPackages={
                        isAdmin ? () => navigate("global-packages") : undefined
                      }
                    />
                  </Suspense>
                </TabsContent>
                <TabsContent value="voices" className="pt-3">
                  <Suspense fallback={<TableSkeleton />}>
                    <MyVoicesPanel onCountChange={setHubVoiceCount} />
                  </Suspense>
                </TabsContent>
              </RouteErrorBoundary>
            </Tabs>
          </main>
        </div>
      ) : (
        <div className={`workbench ${sidebar ? "" : "sidebar-collapsed"}`}>
          {sidebar && (
            <button
              className="sidebar-backdrop"
              aria-label="关闭导航菜单"
              onClick={closeSidebar}
            />
          )}
          <aside id="workbench-sidebar" className="sidebar">
            <div className="sidebar-scroll">
              {globalPage && isAdmin && (
                <nav aria-label="工作台导航">
                  {adminPrimaryNav.map((item) => {
                    const Icon = item.icon;
                    const active = isAdminPrimaryActive(item.key);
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
                        <Icon size={17} aria-hidden />
                        <span className="nav-text flex-1 truncate">
                          {item.title}
                        </span>
                        {sidebar &&
                          item.key === "global-synthesis" &&
                          (judgeStatus.paused ? (
                            <Badge
                              variant="destructive"
                              className="nav-badge ml-auto h-4 px-1.5 text-[10px]"
                            >
                              已暂停
                            </Badge>
                          ) : judgeStatus.attentionCount > 0 ? (
                            <Badge
                              variant="warning"
                              className="nav-badge ml-auto h-4 px-1.5 text-[10px] tabular-nums"
                            >
                              {judgeStatus.attentionCount} 待核查
                            </Badge>
                          ) : null)}
                      </a>
                    );
                  })}
                </nav>
              )}

              {course && !globalPage && (
                <nav aria-label="课程导航">
                  {/* Standalone top item: 课程概览 */}
                  <a
                    href={pageUrl(topCourseNavItem.key)}
                    aria-label={topCourseNavItem.title}
                    title={sidebar ? undefined : topCourseNavItem.title}
                    aria-current={
                      isPrimaryActive(topCourseNavItem.key) ? "page" : undefined
                    }
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(topCourseNavItem.key);
                    }}
                  >
                    <TopCourseIcon size={17} aria-hidden />
                    <span className="nav-text flex-1 truncate">
                      {topCourseNavItem.title}
                    </span>
                  </a>

                  {courseGroups.map((group) => (
                    <div key={group}>
                      <p className="nav-label">{group}</p>
                      {coursePrimaryNav
                        .map(item => item.key === "assessments" ? { ...item, title: "智能题库" } : item)
                        .filter((item) => item.group === group)
                        .map((item) => {
                          const Icon = item.icon;
                          const active = isPrimaryActive(item.key);
                          let badgeText: string | null = null;
                          let badgeVariant:
                            | "warning"
                            | "secondary"
                            | "destructive" = "warning";
                          if (item.key === "courseware") {
                            const prepTodo =
                              inboxBadge.materialPagesCount > 0
                                ? inboxBadge.materialPagesCount
                                : inboxBadge.materialCount;
                            if (prepTodo > 0) badgeText = `${prepTodo} 待办`;
                          } else if (item.key === "assessments") {
                            if (inboxBadge.questionCount > 0) {
                              badgeText = `${inboxBadge.questionCount} 待审`;
                            }
                          } else if (item.key === "classes") {
                            if (inCourseActive.length > 0) {
                              badgeText = `${inCourseActive.length} 班`;
                              badgeVariant = "secondary";
                            }
                          } else if (item.key === "student-creation" && creation.count > 0) {
                            badgeText = creation.count + " 待处理";
                            badgeVariant = "warning";
                          } else if (item.key === "insights") {
                            if (judgeStatus.paused) {
                              badgeText = "判题暂停";
                              badgeVariant = "destructive";
                            } else if (judgeStatus.attentionCount > 0) {
                              badgeText = `${judgeStatus.attentionCount} 待核查`;
                              badgeVariant = "warning";
                            }
                          }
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
                              <Icon size={17} aria-hidden />
                              <span className="nav-text flex-1 truncate">
                                {item.title}
                              </span>
                              {sidebar && badgeText && (
                                <Badge
                                  variant={badgeVariant}
                                  className="nav-badge ml-auto h-4 px-1.5 text-[10px] tabular-nums"
                                >
                                  {badgeText}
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

            {/* Pinned sidebar footer (Demo A4 / H3) */}
            <div className="sidebar-footer">
              {globalPage && isAdmin ? (
                <a
                  href="/teacher/courses"
                  title={sidebar ? undefined : "返回教师工作台"}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("courses");
                  }}
                >
                  <School size={16} aria-hidden />
                  <span className="nav-text truncate">返回教师工作台</span>
                </a>
              ) : course ? (
                <a
                  href="/teacher/courses"
                  title={sidebar ? undefined : "全部课程与资源"}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("courses");
                  }}
                >
                  <FolderKanban size={16} aria-hidden />
                  <span className="nav-text truncate">全部课程与资源</span>
                </a>
              ) : null}
            </div>
          </aside>

          <div className="workspace">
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
                  key={`${user.id}:${suspenseScopeKey(page, courseId, classroomId)}`}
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

      {/* Global Inbox Drawer (Course 待处理 & Admin 全站后台任务) */}
      <GlobalInboxSheet
        open={inboxOpen}
        onOpenChange={setInboxOpen}
        mode={globalPage ? "admin" : "course"}
        courseId={activeCourseIdForBadge}
        initialTab={inboxTab}
        feed={globalPage ? adminBadge : flow ? inboxBadge : inboxFeed}
        onTabChange={setInboxTab}
        creation={creation}
        onOpenCreation={(id, queue) => {
          if (!course || !canLeave()) return;
          setInboxOpen(false);
          setRequestedClass(id);
          setCreationVisit(n => n + 1);
          pushUrl(pageUrl("student-creation", course.id, id, { queue }));
          setPage("student-creation");
        }}
        onOpenMaterial={(materialId, pageNo) =>
          openCoursewarePage(materialId, pageNo)
        }
        onOpenQuestionBank={(opts) => openQuestionBank(opts)}
        onOpenVideos={() => {
          if (!course) return;
          pushUrl(pageUrl("videos", course.id, null));
          setPage("videos");
        }}
        onOpenCourse={(cid) => selectCourse(cid)}
        onUpdated={() => {
          setInboxRevision((n) => n + 1);
        }}
      />

      {/* Town Preview Configuration Dialog (Demo A3) */}
      <Dialog
        open={townDialogOpen}
        onOpenChange={(next) => {
          if (!openingTown) {
            setTownDialogOpen(next);
            if (!next) setTownPopupBlocked(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-md" showCloseButton={!openingTown}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ExternalLink className="size-4 text-primary" aria-hidden />
              体验青松学镇
            </DialogTitle>
            <DialogDescription>
              {townRoomId == null
                ? "课程预览使用独立存档，无需建班或发布章节。"
                : "按本班的开放进度体验，存档与学生成绩分开。"}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {inCourseActive.length > 0 && <div className="grid gap-1.5">
              <Label htmlFor="town-preview-room">体验范围</Label>
              <SelectField
                id="town-preview-room"
                title={
                  inCourseActive.find((room) => room.id === townRoomId)?.name ?? "课程预览"
                }
                className="w-full"
                disabled={openingTown}
                value={townRoomId == null ? "course" : String(townRoomId)}
                onValueChange={(v) => {
                  setTownRoomId(v === "course" ? null : Number(v));
                  if (v !== "course") setTownChapterId("hub");
                  setTownPopupBlocked(false);
                }}
              >
                <option value="course">课程预览</option>
                {inCourseActive.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </SelectField>
            </div>}
            <div className="grid gap-1.5">
              <Label htmlFor="town-preview-chapter">入口位置</Label>
              <SelectField
                id="town-preview-chapter"
                title={selectedTownChapter?.label}
                className="w-full"
                disabled={openingTown}
                value={townChapterId}
                onValueChange={(v) => {
                  setTownChapterId(v);
                  setTownPopupBlocked(false);
                }}
              >
                <option value="hub">按小镇存档进入</option>
                {townChapters.map(ch => (
                  <option key={ch.value} value={ch.value} disabled={ch.closed}>{ch.label}</option>
                ))}
              </SelectField>
              {townChapters.some(ch => ch.closed) && <p className="text-xs text-muted-foreground">
                想体验未开放的章节，可将体验范围切换为「课程预览」。
              </p>}
            </div>
            {townPopupBlocked && (
              <Alert variant="warning" role="status">
                <TriangleAlert aria-hidden />
                <AlertTitle>新标签页已被浏览器拦截</AlertTitle>
                <AlertDescription className="w-full space-y-2 pt-0.5 text-amber-950/90 dark:text-amber-100/90">
                  <p>
                    请允许本站打开弹出窗口后重试，或直接使用下方备用方式进入体验小镇：
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="bg-background text-foreground"
                      disabled={!canEnterTown}
                      onClick={() => {
                        if (townTarget) void enterTownInCurrentTab(townTarget, townEntryChapter);
                      }}
                    >
                      在当前标签页打开
                    </Button>
                    <a
                      href={townWorldUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium text-amber-950 underline underline-offset-4 transition-colors hover:bg-amber-100/80 dark:text-amber-100 dark:hover:bg-amber-900/40"
                    >
                      <ExternalLink className="size-3" aria-hidden />
                      新标签页备用链接
                    </a>
                  </div>
                </AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={openingTown}
              onClick={() => {
                setTownDialogOpen(false);
                setTownPopupBlocked(false);
              }}
            >
              <X aria-hidden />
              取消
            </Button>
            <Button
              type="button"
              disabled={!canEnterTown}
              onClick={() => {
                if (townTarget) void enterTown(townTarget, townEntryChapter);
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
              {openingTown ? "正在进入…" : "进入体验小镇"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
    </div>
    </AuthoringProvider>
  );
}
