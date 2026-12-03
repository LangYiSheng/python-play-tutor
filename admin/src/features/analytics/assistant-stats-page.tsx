import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronUp,
  FileQuestionMark,
  FilterX,
  MessageSquareText,
  MessagesSquare,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  Empty,
  ErrorNotice,
  ListEmpty,
  PageHeader,
  Pager,
} from "@/components/common";
import { SelectField } from "@/components/select-field";
import { DashboardSkeleton, TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress, SegmentedProgress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatTimestamp } from "@/lib/time";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import { useResource } from "@/lib/use-resource";
import {
  questionLabel,
  type AnalyticsClassroomOption,
  type AssistantPageHotspot,
  type AssistantQuestionHotspot,
  type AssistantSceneFilter,
  type AssistantStatsReport,
  type AssistantStudentStat,
} from "./types";

const LONG_MESSAGE_THRESHOLD = 120;
const STUDENTS_PAGE_SIZE = 10;

function safeFormatTime(value: string | null | undefined): string {
  if (!value) return "—";
  try {
    return formatTimestamp(value);
  } catch {
    return value;
  }
}

function readClassroomFromUrl(): number | null {
  const raw = Number(new URLSearchParams(location.search).get("classroom_id"));
  return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
}

export function AssistantStatsPage({
  courseId,
  initialClassroomId,
  classroomId: controlledClassroomId,
  onClassroomChange,
  onOpenCoursewarePage,
}: {
  courseId: number;
  initialClassroomId?: number | null;
  classroomId?: number | null;
  onClassroomChange?: (classroomId: number | null) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
}) {
  const isClassroomControlled = onClassroomChange !== undefined;
  const [internalClassroomId, setInternalClassroomId] = useState<number | null>(
    () => controlledClassroomId ?? initialClassroomId ?? readClassroomFromUrl(),
  );
  const classroomId = isClassroomControlled
    ? (controlledClassroomId ?? null)
    : internalClassroomId;
  const [scene, setScene] = useState<AssistantSceneFilter>("all");
  const [studentFilter, setStudentFilter] = useState<{ id: number; label: string } | null>(null);
  const [pageFilter, setPageFilter] = useState<{
    materialId: number;
    pageNo: number;
    label: string;
  } | null>(null);
  const [questionFilter, setQuestionFilter] = useState<{
    id: string;
    source: "inline" | "practice" | null;
    label: string;
    previousScene?: AssistantSceneFilter;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [studentPage, setStudentPage] = useState(1);
  const [studentPageSize, setStudentPageSize] = useState(STUDENTS_PAGE_SIZE);
  const searchDebounce = useDebouncedQuery(search, {
    scopeKey: `${courseId}:${classroomId ?? "all"}`,
  });
  const committedSearch = searchDebounce.committed;
  const [prevCommittedSearch, setPrevCommittedSearch] = useState(committedSearch);
  const [expandedMessages, setExpandedMessages] = useState<Record<string, boolean>>({});
  const [prevScope, setPrevScope] = useState({ courseId, classroomId });
  const [filterMeta, setFilterMeta] = useState<{
    courseId: number;
    loaded: boolean;
    classrooms: AnalyticsClassroomOption[];
  }>({
    courseId,
    loaded: false,
    classrooms: [],
  });

  let effectivePage = page;
  if (prevScope.courseId !== courseId || prevScope.classroomId !== classroomId) {
    setPrevScope({ courseId, classroomId });
    setStudentFilter(null);
    if (page !== 1) setPage(1);
    effectivePage = 1;
    setStudentPage(1);
    setExpandedMessages({});
  }
  if (prevCommittedSearch !== committedSearch) {
    setPrevCommittedSearch(committedSearch);
    if (page !== 1) setPage(1);
    effectivePage = 1;
    if (studentPage !== 1) setStudentPage(1);
  }

  useEffect(() => {
    if (!isClassroomControlled && initialClassroomId !== undefined) {
      setInternalClassroomId(initialClassroomId);
      setPage(1);
      setStudentPage(1);
    }
  }, [isClassroomControlled, initialClassroomId]);

  const requestPath = useMemo(() => {
    const params = new URLSearchParams();
    if (classroomId !== null) params.set("classroom_id", String(classroomId));
    if (scene !== "all") params.set("scene", scene);
    if (studentFilter) params.set("student_id", String(studentFilter.id));
    if (pageFilter) {
      params.set("material_id", String(pageFilter.materialId));
      params.set("page_no", String(pageFilter.pageNo));
    }
    if (questionFilter) params.set("question_id", questionFilter.id);
    const trimmed = committedSearch.trim();
    if (trimmed) params.set("search", trimmed);
    params.set("page", String(effectivePage));
    params.set("size", String(size));
    return `/teacher/courses/${courseId}/analytics/assistant?${params}`;
  }, [courseId, classroomId, scene, studentFilter, pageFilter, questionFilter, committedSearch, effectivePage, size]);

  const report = useResource<AssistantStatsReport>(requestPath);

  useEffect(() => {
    if (report.data && report.data.course_id === courseId) {
      setFilterMeta({
        courseId,
        loaded: true,
        classrooms: report.data.classrooms ?? [],
      });
    }
  }, [report.data, courseId]);

  useEffect(() => {
    const mp = report.data?.messages;
    if (!mp) return;
    if (mp.total > 0 && mp.items.length === 0 && page > 1) {
      const effectiveSize = mp.size > 0 ? mp.size : size;
      const lastValidPage = Math.max(1, Math.ceil(mp.total / effectiveSize));
      setPage(lastValidPage !== page ? lastValidPage : 1);
    }
  }, [report.data, page, size]);

  const d = report.data;
  const hasLoadedMeta = Boolean(d) || (filterMeta.courseId === courseId && filterMeta.loaded);

  if (!d && report.loading && !hasLoadedMeta) {
    return <DashboardSkeleton />;
  }

  const classrooms =
    d?.classrooms ?? (filterMeta.courseId === courseId ? filterMeta.classrooms : []);
  const activeClassrooms = classrooms.filter((room) => room.status !== "archived");
  const archivedClassrooms = classrooms.filter((room) => room.status === "archived");
  const selectedClassroom =
    classroomId !== null ? classrooms.find((room) => room.id === classroomId) ?? null : null;
  const isArchivedSelected = selectedClassroom?.status === "archived";

  const summary = d?.summary ?? null;
  const pageHotspots = d?.page_hotspots ?? [];
  const questionHotspots = d?.question_hotspots ?? [];
  const students = d?.students ?? [];
  const messagesPage = d?.messages ?? null;
  const messages = messagesPage?.items ?? [];
  const isOutOfBoundsMessagesPage = Boolean(
    messagesPage && messagesPage.total > 0 && messages.length === 0 && page > 1,
  );

  const maxPageQuestions = Math.max(1, ...pageHotspots.map((h) => h.question_count));
  const maxQuestionQuestions = Math.max(1, ...questionHotspots.map((h) => h.question_count));

  const pureReadingQuestions = summary
    ? Math.max(0, summary.learning_questions - summary.inline_exercise_questions)
    : 0;
  const hasDrilldown = Boolean(studentFilter || pageFilter || questionFilter);
  const isFiltered =
    classroomId !== null ||
    scene !== "all" ||
    hasDrilldown ||
    Boolean(search.trim()) ||
    Boolean(committedSearch.trim());

  const totalStudentPages = Math.max(1, Math.ceil(students.length / studentPageSize));
  const safeStudentPage = Math.min(studentPage, totalStudentPages);
  const visibleStudents = students.slice(
    (safeStudentPage - 1) * studentPageSize,
    safeStudentPage * studentPageSize,
  );

  function updateClassroomId(next: number | null) {
    if (isClassroomControlled) {
      onClassroomChange(next);
    } else {
      setInternalClassroomId(next);
    }
    setStudentFilter(null);
    setPage(1);
    setStudentPage(1);
  }

  function clearAllFilters() {
    updateClassroomId(null);
    setScene("all");
    setStudentFilter(null);
    setPageFilter(null);
    setQuestionFilter(null);
    setSearch("");
    searchDebounce.flush("");
    setPage(1);
    setStudentPage(1);
  }

  function resetToAllClassrooms() {
    updateClassroomId(null);
  }

  function clearQuestionFilter() {
    if (questionFilter) {
      const syncedScene =
        questionFilter.source === "inline"
          ? "learning"
          : questionFilter.source === "practice"
            ? "practice"
            : null;
      if (
        questionFilter.previousScene !== undefined &&
        syncedScene !== null &&
        scene === syncedScene
      ) {
        setScene(questionFilter.previousScene);
      }
    }
    setQuestionFilter(null);
    setPage(1);
    setStudentPage(1);
  }

  function togglePageHotspot(spot: AssistantPageHotspot) {
    if (
      pageFilter &&
      pageFilter.materialId === spot.material_id &&
      pageFilter.pageNo === spot.page_no
    ) {
      setPageFilter(null);
    } else {
      const matName = spot.material_title || `课件 #${spot.material_id}`;
      setPageFilter({
        materialId: spot.material_id,
        pageNo: spot.page_no,
        label: `${matName} · 第 ${spot.page_no} 页`,
      });
      setQuestionFilter(null);
    }
    setPage(1);
  }

  function toggleQuestionHotspot(spot: AssistantQuestionHotspot) {
    const targetScene: AssistantSceneFilter = spot.source === "inline" ? "learning" : "practice";
    if (questionFilter?.id === spot.question_id && questionFilter.source === spot.source) {
      const restoreScene = questionFilter.previousScene;
      setQuestionFilter(null);
      if (restoreScene !== undefined && scene === targetScene) {
        setScene(restoreScene);
      }
    } else {
      const previousScene = questionFilter?.previousScene ?? scene;
      setQuestionFilter({
        id: spot.question_id,
        source: spot.source,
        label: spot.question_title || spot.question_id,
        previousScene,
      });
      setScene(targetScene);
      setPageFilter(null);
    }
    setPage(1);
    setStudentPage(1);
  }

  function toggleStudent(st: AssistantStudentStat) {
    if (studentFilter?.id === st.user_id) {
      setStudentFilter(null);
    } else {
      setStudentFilter({
        id: st.user_id,
        label: st.student_id ? `${st.name}（${st.student_id}）` : st.name,
      });
    }
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI 助教统计"
        description="追踪学生在课件阅读答疑与练习辅导中的主动提问热点、学生频次与完整问题原文。"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={report.reload}
          disabled={report.loading}
        >
          <RefreshCw className={report.loading ? "animate-spin motion-reduce:animate-none" : ""} />
          刷新
        </Button>
      </PageHeader>

      {d && <ErrorNotice message={report.error} />}

      {isClassroomControlled && isArchivedSelected && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
        >
          <Badge variant="secondary" className="gap-1">
            <Archive className="size-3" aria-hidden="true" />
            已归档班级
          </Badge>
          <span>当前查看的是历史归档班级的只读 AI 助教统计数据。</span>
        </div>
      )}

      {hasLoadedMeta && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {!isClassroomControlled && (
              <>
                <SelectField
                  aria-label="统计班级"
                  value={classroomId !== null ? String(classroomId) : "all"}
                  onValueChange={(value) => {
                    updateClassroomId(value === "all" ? null : Number(value));
                  }}
                >
                  <option value="all">全部班级</option>
                  {classroomId !== null && !selectedClassroom && (
                    <option value={String(classroomId)}>班级 #{classroomId}</option>
                  )}
                  {activeClassrooms.map((room) => (
                    <option key={room.id} value={String(room.id)}>
                      {room.name}
                    </option>
                  ))}
                  {archivedClassrooms.map((room) => (
                    <option key={room.id} value={String(room.id)}>
                      {room.name}（已归档）
                    </option>
                  ))}
                </SelectField>

                {isArchivedSelected && (
                  <Badge variant="secondary" className="gap-1">
                    <Archive className="size-3" aria-hidden="true" />
                    已归档
                  </Badge>
                )}
              </>
            )}

            <Tabs
              value={scene}
              onValueChange={(value) => {
                const nextScene = value as AssistantSceneFilter;
                setScene(nextScene);
                setQuestionFilter((prev) =>
                  prev
                    ? {
                        ...prev,
                        source:
                          nextScene === "all"
                            ? null
                            : nextScene === "learning"
                              ? "inline"
                              : "practice",
                        previousScene: undefined,
                      }
                    : null,
                );
                setPage(1);
                setStudentPage(1);
              }}
            >
              <TabsList variant="default" aria-label="提问场景筛选">
                <TabsTrigger value="all">全部</TabsTrigger>
                <TabsTrigger value="learning">课件阅读答疑</TabsTrigger>
                <TabsTrigger value="practice">练习辅导</TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="search">
              <Search size={16} aria-hidden="true" />
              <Input
                aria-label="搜索提问内容、学生或题目"
                placeholder="搜索提问原文、学生姓名、学号或课件"
                value={search}
                maxLength={200}
                {...searchDebounce.compositionProps}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    searchDebounce.flush();
                  }
                }}
                onChange={(e) => setSearch(e.target.value.slice(0, 200))}
              />
            </div>

            {isFiltered && (
              <Button type="button" variant="ghost" size="sm" onClick={clearAllFilters}>
                <FilterX />
                清除全部筛选
              </Button>
            )}
          </div>

          {hasDrilldown && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
              <span className="font-medium text-muted-foreground">当前下钻筛选：</span>
              {studentFilter && (
                <Badge variant="secondary" className="gap-1.5 pr-1">
                  <span>学生：{studentFilter.label}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-4 rounded-full"
                    aria-label="清除学生筛选"
                    onClick={() => {
                      setStudentFilter(null);
                      setPage(1);
                    }}
                  >
                    <X />
                  </Button>
                </Badge>
              )}
              {pageFilter && (
                <Badge variant="secondary" className="gap-1.5 pr-1">
                  <span>课件页：{pageFilter.label}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-4 rounded-full"
                    aria-label="清除课件页筛选"
                    onClick={() => {
                      setPageFilter(null);
                      setPage(1);
                    }}
                  >
                    <X />
                  </Button>
                </Badge>
              )}
              {questionFilter && (
                <Badge variant="secondary" className="gap-1.5 pr-1">
                  <span>
                    题目：{questionFilter.label}
                    {questionFilter.source === "inline"
                      ? "（随堂练习）"
                      : questionFilter.source === "practice"
                        ? "（普通练习）"
                        : ""}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-4 rounded-full"
                    aria-label="清除题目筛选"
                    onClick={clearQuestionFilter}
                  >
                    <X />
                  </Button>
                </Badge>
              )}
            </div>
          )}
        </>
      )}

      {!d || !summary || !messagesPage ? (
        report.loading ? (
          <DashboardSkeleton withHeader={false} />
        ) : (
          <div className="space-y-3">
            <ErrorNotice message={report.error || "AI 助教统计加载失败，请重试。"} />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={report.reload}>
                <RefreshCw />
                重试
              </Button>
              {classroomId !== null && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={resetToAllClassrooms}
                >
                  切回全部班级
                </Button>
              )}
            </div>
          </div>
        )
      ) : (
        <>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card size="sm">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              <MessageSquareText className="size-3.5 text-muted-foreground" aria-hidden="true" />
              累计提问条数
            </CardDescription>
            <CardTitle className="font-sans text-xl font-semibold tabular-nums">
              {summary.total_questions} 条
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            仅统计学生主动发起的问题（不计翻页与走路）
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
              活跃提问学生
            </CardDescription>
            <CardTitle className="font-sans text-xl font-semibold tabular-nums">
              {summary.asking_students} 人
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            已排除教师体验账号的测试对话
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              <MessagesSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
              有效对话会话
            </CardDescription>
            <CardTitle className="font-sans text-xl font-semibold tabular-nums">
              {summary.total_sessions} 次
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {summary.total_sessions > 0
              ? `平均每次会话 ${(summary.total_questions / summary.total_sessions).toFixed(1)} 条提问`
              : "暂无有效会话"}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              <Bot className="size-3.5 text-muted-foreground" aria-hidden="true" />
              场景与随堂提问占比
            </CardDescription>
            <CardTitle className="font-sans text-sm font-semibold tabular-nums">
              阅读 {summary.learning_questions} · 练习 {summary.practice_questions} · 随堂{" "}
              {summary.inline_exercise_questions}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <SegmentedProgress
              total={Math.max(1, summary.total_questions)}
              aria-label="提问场景占比"
              segments={[
                {
                  key: "reading",
                  label: "普通课件阅读答疑",
                  value: pureReadingQuestions,
                  colorClassName: "bg-(--chart-1)",
                },
                {
                  key: "inline",
                  label: "随堂错题提问",
                  value: summary.inline_exercise_questions,
                  colorClassName: "bg-(--chart-2)",
                },
                {
                  key: "practice",
                  label: "练习辅导",
                  value: summary.practice_questions,
                  colorClassName: "bg-(--chart-3)",
                },
              ]}
            />
            <div className="flex flex-wrap justify-between gap-x-2 text-[11px] text-muted-foreground tabular-nums">
              <span>课件阅读 {pureReadingQuestions}</span>
              <span>随堂练习 {summary.inline_exercise_questions}</span>
              <span>练习辅导 {summary.practice_questions}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="size-4 text-(--chart-1)" aria-hidden="true" />
              课件页码提问热点
            </CardTitle>
            <CardDescription>
              按课件与页码统计高频疑问页，点击页码筛选下方提问原文，或直接打开对应 PPT 页。
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            {pageHotspots.length === 0 ? (
              <Empty
                title="暂无课件页码提问热点"
                description="学生在阅读课件或随堂插页中向助教提问后，将自动统计各 PPT 页的提问热度。"
              />
            ) : (
              <ul className="space-y-2" aria-label="课件页码提问热点">
                {pageHotspots.map((spot, idx) => {
                  const selected =
                    pageFilter?.materialId === spot.material_id &&
                    pageFilter?.pageNo === spot.page_no;
                  const ratio = Math.round((spot.question_count / maxPageQuestions) * 100);
                  const matTitle = spot.material_title || `课件 #${spot.material_id}`;
                  return (
                    <li
                      key={`${spot.material_id}:${spot.page_no}`}
                      className={`rounded-lg border p-2.5 text-xs transition-colors ${
                        selected
                          ? "border-primary bg-primary/[0.05]"
                          : "border-border/75 bg-muted/15 hover:bg-muted/30"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => togglePageHotspot(spot)}
                          className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left"
                        >
                          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-[11px] font-medium text-muted-foreground">
                            {idx + 1}
                          </span>
                          <span className="max-w-full truncate font-medium text-foreground" title={matTitle}>
                            {matTitle}
                          </span>
                          <Badge variant="secondary" className="font-mono tabular-nums">
                            第 {spot.page_no} 页
                          </Badge>
                          {spot.chapter_title && (
                            <span
                              className="max-w-44 truncate text-muted-foreground"
                              title={spot.chapter_title}
                            >
                              {spot.chapter_title}
                            </span>
                          )}
                        </button>
                        {onOpenCoursewarePage && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onOpenCoursewarePage(spot.material_id, spot.page_no)}
                          >
                            查看该 PPT 页
                          </Button>
                        )}
                      </div>
                      <div className="mt-2 space-y-1">
                        <Progress
                          value={ratio}
                          aria-label={`${matTitle} 第 ${spot.page_no} 页提问热度`}
                          indicatorClassName="bg-(--chart-1)"
                        />
                        <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                          <span>
                            提问 <strong className="font-mono text-foreground">{spot.question_count}</strong> 次
                          </span>
                          <span>
                            {spot.student_count} 名学生 · {spot.session_count} 次会话
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <FileQuestionMark className="size-4 text-(--chart-3)" aria-hidden="true" />
              题目提问热点
            </CardTitle>
            <CardDescription>
              区分随堂练习与普通练习中的高频提问题目，点击题目可下钻查看相关提问原文。
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            {questionHotspots.length === 0 ? (
              <Empty
                title="暂无题目提问热点"
                description="学生在随堂练习或练习活动中针对具体题目向助教求助后，将在此统计排行。"
              />
            ) : (
              <ul className="space-y-2" aria-label="题目提问热点">
                {questionHotspots.map((spot, idx) => {
                  const selected =
                    questionFilter?.id === spot.question_id &&
                    (questionFilter.source === null || questionFilter.source === spot.source);
                  const ratio = Math.round((spot.question_count / maxQuestionQuestions) * 100);
                  const title = spot.question_title || spot.question_id;
                  return (
                    <li
                      key={`${spot.question_id}-${spot.source}`}
                      className={`rounded-lg border p-2.5 text-xs transition-colors ${
                        selected
                          ? "border-primary bg-primary/[0.05]"
                          : "border-border/75 bg-muted/15 hover:bg-muted/30"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => toggleQuestionHotspot(spot)}
                          className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left"
                        >
                          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-[11px] font-medium text-muted-foreground">
                            {idx + 1}
                          </span>
                          <span className="max-w-full truncate font-medium text-foreground" title={title}>
                            {title}
                          </span>
                          <Badge
                            variant={spot.source === "inline" ? "default" : "secondary"}
                            className="text-[11px]"
                          >
                            {spot.source === "inline" ? "随堂练习" : "普通练习"}
                          </Badge>
                          {spot.question_kind && (
                            <Badge variant="outline" className="text-[11px]">
                              {questionLabel(spot.question_kind)}
                            </Badge>
                          )}
                        </button>
                        {spot.material_id !== null && spot.page_no !== null && onOpenCoursewarePage && (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="tabular-nums"
                            onClick={() => onOpenCoursewarePage(spot.material_id!, spot.page_no)}
                          >
                            第 {spot.page_no} 页
                          </Button>
                        )}
                      </div>
                      <div className="mt-2 space-y-1">
                        <Progress
                          value={ratio}
                          aria-label={`${title}提问热度`}
                          indicatorClassName={spot.source === "inline" ? "bg-(--chart-2)" : "bg-(--chart-3)"}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
                          <span>
                            提问 <strong className="font-mono text-foreground">{spot.question_count}</strong> 次 ·{" "}
                            {spot.student_count} 人 · {spot.session_count} 会话
                          </span>
                          <span className="truncate">
                            {[spot.chapter_title, spot.activity_title].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>学生提问排行</CardTitle>
          <CardDescription>
            按累计提问次数排序，点击任意学生行可筛选查看该生发送的全部问题内容。
          </CardDescription>
          <CardAction>
            <Badge variant="outline" className="font-mono font-normal tabular-nums">
              共 {students.length} 人
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3 pt-2">
          {students.length === 0 ? (
            <Empty
              title="暂无学生提问记录"
              description="当前筛选条件下尚无正式学生向 AI 助教发起提问。"
            />
          ) : (
            <>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>学生</TableHead>
                      <TableHead>所在班级</TableHead>
                      <TableHead className="text-right">累计提问</TableHead>
                      <TableHead className="text-right">会话数</TableHead>
                      <TableHead className="text-right">阅读 / 练习分布</TableHead>
                      <TableHead className="text-right">最近提问时间</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleStudents.map((st) => {
                      const active = studentFilter?.id === st.user_id;
                      return (
                        <TableRow
                          key={st.user_id}
                          data-state={active ? "selected" : undefined}
                          className={active ? "bg-primary/[0.06]" : undefined}
                        >
                          <TableCell className="max-w-52 whitespace-normal">
                            <button
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleStudent(st)}
                              className="inline-flex max-w-full flex-wrap items-center gap-1.5 text-left font-medium text-foreground underline-offset-4 hover:underline"
                            >
                              <span className="break-words">{st.name}</span>
                              {st.student_id && (
                                <span className="font-mono text-xs font-normal text-muted-foreground">
                                  {st.student_id}
                                </span>
                              )}
                            </button>
                          </TableCell>
                          <TableCell
                            className="max-w-44 truncate text-muted-foreground"
                            title={st.classroom_name}
                          >
                            {st.classroom_name}
                          </TableCell>
                          <TableCell className="text-right font-mono font-semibold tabular-nums">
                            {st.question_count}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {st.session_count}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            阅读 {st.learning_count} / 练习 {st.practice_count}
                          </TableCell>
                          <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                            {safeFormatTime(st.last_asked_at)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              {students.length > studentPageSize && (
                <Pager
                  page={safeStudentPage}
                  size={studentPageSize}
                  total={students.length}
                  onPage={setStudentPage}
                  onSize={(nextSize) => {
                    setStudentPageSize(nextSize);
                    setStudentPage(1);
                  }}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>提问内容明细</CardTitle>
          <CardDescription>
            按时间倒序展示学生发送的完整问题原文与提问上下文位置，支持服务端分页浏览。
          </CardDescription>
          <CardAction>
            <Badge variant="outline" className="font-mono font-normal tabular-nums">
              共 {messagesPage?.total ?? 0} 条
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3 pt-2">
          {isOutOfBoundsMessagesPage ? (
            <TableSkeleton rows={3} framed={false} />
          ) : messages.length === 0 ? (
            <ListEmpty
              title="暂无提问明细"
              description="学生在阅读课件或练习辅导中向 AI 助教提问后，问题原文会按时间倒序记录在此。"
              filtered={isFiltered}
              reset={clearAllFilters}
            />
          ) : (
            <>
              <div className={`rounded-md border transition-opacity ${report.loading ? "opacity-65" : ""}`}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-36">提问时间</TableHead>
                      <TableHead className="w-40">学生</TableHead>
                      <TableHead className="w-60">场景与位置</TableHead>
                      <TableHead>提问原文</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {messages.map((msg) => {
                      const isLong = msg.content.length > LONG_MESSAGE_THRESHOLD;
                      const expanded = Boolean(expandedMessages[msg.id]);
                      const displayContent =
                        isLong && !expanded
                          ? `${msg.content.slice(0, LONG_MESSAGE_THRESHOLD)}…`
                          : msg.content;
                      return (
                        <TableRow key={msg.id}>
                          <TableCell className="align-top text-xs text-muted-foreground tabular-nums">
                            {safeFormatTime(msg.created_at)}
                          </TableCell>
                          <TableCell className="max-w-44 align-top whitespace-normal">
                            <button
                              type="button"
                              onClick={() => {
                                setStudentFilter({
                                  id: msg.user_id,
                                  label: msg.student_id
                                    ? `${msg.student_name}（${msg.student_id}）`
                                    : msg.student_name,
                                });
                                setPage(1);
                              }}
                              className="break-words text-left font-medium text-foreground underline-offset-4 hover:underline"
                            >
                              {msg.student_name}
                            </button>
                            <div
                              className="truncate text-xs text-muted-foreground"
                              title={`${msg.student_id ? `${msg.student_id} · ` : ""}${msg.classroom_name}`}
                            >
                              {msg.student_id ? `${msg.student_id} · ` : ""}
                              {msg.classroom_name}
                            </div>
                          </TableCell>
                          <TableCell className="w-60 max-w-64 align-top whitespace-normal">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant="outline" className="text-[11px]">
                                {msg.scene === "practice" ? "练习辅导" : "课件答疑"}
                              </Badge>
                              {msg.is_inline_exercise && (
                                <Badge variant="secondary" className="text-[11px]">
                                  随堂练习
                                </Badge>
                              )}
                            </div>
                            <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                              {msg.material_id !== null && (
                                <div>
                                  {onOpenCoursewarePage ? (
                                    <button
                                      type="button"
                                      title={`${msg.material_title || `课件 #${msg.material_id}`}${msg.page_no ? ` · 第 ${msg.page_no} 页` : ""}`}
                                      onClick={() =>
                                        onOpenCoursewarePage(msg.material_id!, msg.page_no)
                                      }
                                      className="line-clamp-2 break-words text-left text-primary underline-offset-4 hover:underline"
                                    >
                                      {msg.material_title || `课件 #${msg.material_id}`}
                                      {msg.page_no ? ` · 第 ${msg.page_no} 页` : ""}
                                    </button>
                                  ) : (
                                    <span
                                      className="line-clamp-2 break-words"
                                      title={`${msg.material_title || `课件 #${msg.material_id}`}${msg.page_no ? ` · 第 ${msg.page_no} 页` : ""}`}
                                    >
                                      {msg.material_title || `课件 #${msg.material_id}`}
                                      {msg.page_no ? ` · 第 ${msg.page_no} 页` : ""}
                                    </span>
                                  )}
                                </div>
                              )}
                              {msg.question_title && (
                                <div
                                  className="line-clamp-2 break-words text-foreground/80"
                                  title={`${msg.is_inline_exercise ? "随堂练习" : "练习题"} · ${msg.question_title}`}
                                >
                                  {msg.is_inline_exercise ? "随堂练习" : "练习题"} · {msg.question_title}
                                </div>
                              )}
                              {!msg.question_title && msg.activity_title && (
                                <div className="line-clamp-2 break-words" title={msg.activity_title}>
                                  {msg.activity_title}
                                </div>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="min-w-64 align-top whitespace-normal">
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                              {displayContent || "（无提问文本）"}
                            </p>
                            {isLong && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="mt-1 h-6 px-1.5 text-xs text-primary"
                                onClick={() =>
                                  setExpandedMessages((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                              >
                                {expanded ? (
                                  <>
                                    <ChevronUp /> 收起
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown /> 展开全文
                                  </>
                                )}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <Pager
                page={messagesPage.page}
                size={messagesPage.size}
                total={messagesPage.total}
                onPage={(nextPage) => setPage(nextPage)}
                onSize={(nextSize) => {
                  setSize(nextSize);
                  setPage(1);
                }}
              />
            </>
          )}
        </CardContent>
      </Card>
        </>
      )}
    </div>
  );
}
