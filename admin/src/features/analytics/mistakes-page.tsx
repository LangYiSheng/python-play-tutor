import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BookOpen,
  ExternalLink,
  Eye,
  FilterX,
  Layers,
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
import { ChartContainer, ChartLegend, type ChartConfig } from "@/components/ui/chart";
import { Progress, SegmentedProgress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import { useResource } from "@/lib/use-resource";
import {
  formatRate,
  mistakeSourceLabels,
  questionLabel,
  type AnalyticsChapterOption,
  type AnalyticsClassroomOption,
  type MistakeKnowledgePoint,
  type MistakeQuestionItem,
  type MistakeSource,
  type MistakeSourceFilter,
  type MistakesReport,
} from "./types";

const sourceChartConfig: ChartConfig = {
  inline: { label: "随堂练习", color: "var(--chart-1)" },
  practice: { label: "普通练习", color: "var(--chart-2)" },
  assessment: { label: "单元测验", color: "var(--chart-5)" },
};

const SOURCE_ORDER: readonly MistakeSource[] = ["inline", "practice", "assessment"];

function errorBarClass(rate: number): string {
  if (rate >= 50) return "bg-destructive";
  if (rate >= 25) return "bg-amber-500";
  return "bg-(--chart-4)";
}

function errorBadgeClass(rate: number): string {
  if (rate >= 50) return "border-destructive/40 bg-destructive/10 text-destructive";
  if (rate >= 25) {
    return "border-amber-400/60 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200";
  }
  return "border-emerald-400/60 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200";
}

function sourceBadgeClass(source: MistakeSource): string {
  if (source === "inline") return "border-(--chart-1)/40 bg-(--chart-1)/10 text-foreground";
  if (source === "practice") return "border-(--chart-2)/40 bg-(--chart-2)/10 text-foreground";
  return "border-(--chart-5)/40 bg-(--chart-5)/10 text-foreground";
}

function formatOption(opt: unknown, index: number): { label: string; text: string } {
  const fallback = String.fromCharCode(65 + index);
  if (typeof opt === "string") return { label: fallback, text: opt };
  if (opt && typeof opt === "object") {
    const record = opt as Record<string, unknown>;
    const label =
      typeof record.key === "string"
        ? record.key
        : typeof record.label === "string"
          ? record.label
          : fallback;
    const text =
      typeof record.text === "string"
        ? record.text
        : typeof record.content === "string"
          ? record.content
          : typeof record.value === "string"
            ? record.value
            : JSON.stringify(opt);
    return { label, text };
  }
  return { label: fallback, text: String(opt ?? "") };
}

function readClassroomFromUrl(): number | null {
  const raw = Number(new URLSearchParams(location.search).get("classroom_id"));
  return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
}

export function MistakesPage({
  courseId,
  initialClassroomId,
  classroomId: controlledClassroomId,
  onClassroomChange,
  onOpenCoursewarePage,
  onOpenQuestionBank,
}: {
  courseId: number;
  initialClassroomId?: number | null;
  classroomId?: number | null;
  onClassroomChange?: (classroomId: number | null) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenQuestionBank?: (opts?: {
    questionId?: string | null;
    chapterId?: number | null;
    pointId?: number | null;
  }) => void;
}) {
  const isClassroomControlled = onClassroomChange !== undefined;
  const [internalClassroomId, setInternalClassroomId] = useState<number | null>(
    () => controlledClassroomId ?? initialClassroomId ?? readClassroomFromUrl(),
  );
  const classroomId = isClassroomControlled
    ? (controlledClassroomId ?? null)
    : internalClassroomId;
  const [source, setSource] = useState<MistakeSourceFilter>("all");
  const [chapterId, setChapterId] = useState<number | null>(null);
  const [knowledgePointId, setKnowledgePointId] = useState<number | null>(null);
  const [selectedKpTitle, setSelectedKpTitle] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const searchDebounce = useDebouncedQuery(search, {
    scopeKey: `${courseId}:${classroomId ?? "all"}`,
  });
  const committedSearch = searchDebounce.committed;
  const [prevCommittedSearch, setPrevCommittedSearch] = useState(committedSearch);
  const [detailQuestion, setDetailQuestion] = useState<MistakeQuestionItem | null>(null);
  const [prevScope, setPrevScope] = useState({ courseId, classroomId });
  const [filterMeta, setFilterMeta] = useState<{
    courseId: number;
    loaded: boolean;
    classrooms: AnalyticsClassroomOption[];
    chapters: AnalyticsChapterOption[];
  }>({
    courseId,
    loaded: false,
    classrooms: [],
    chapters: [],
  });

  let effectivePage = page;
  if (prevScope.courseId !== courseId || prevScope.classroomId !== classroomId) {
    setPrevScope({ courseId, classroomId });
    if (page !== 1) setPage(1);
    effectivePage = 1;
    setDetailQuestion(null);
  }
  if (prevCommittedSearch !== committedSearch) {
    setPrevCommittedSearch(committedSearch);
    if (page !== 1) setPage(1);
    effectivePage = 1;
  }

  useEffect(() => {
    if (!isClassroomControlled && initialClassroomId !== undefined) {
      setInternalClassroomId(initialClassroomId);
      setPage(1);
    }
  }, [isClassroomControlled, initialClassroomId]);

  const requestPath = useMemo(() => {
    const params = new URLSearchParams();
    if (classroomId !== null) params.set("classroom_id", String(classroomId));
    if (source !== "all") params.set("source", source);
    if (chapterId !== null) params.set("chapter_id", String(chapterId));
    if (knowledgePointId !== null) params.set("knowledge_point_id", String(knowledgePointId));
    const trimmed = committedSearch.trim();
    if (trimmed) params.set("search", trimmed);
    params.set("page", String(effectivePage));
    params.set("size", String(size));
    return `/teacher/courses/${courseId}/analytics/mistakes?${params}`;
  }, [courseId, classroomId, source, chapterId, knowledgePointId, committedSearch, effectivePage, size]);

  const report = useResource<MistakesReport>(requestPath);

  useEffect(() => {
    if (report.data && report.data.course_id === courseId) {
      setFilterMeta({
        courseId,
        loaded: true,
        classrooms: report.data.classrooms ?? [],
        chapters: report.data.chapters ?? [],
      });
    }
  }, [report.data, courseId]);

  useEffect(() => {
    const qp = report.data?.questions;
    if (!qp) return;
    if (qp.total > 0 && qp.items.length === 0 && page > 1) {
      const effectiveSize = qp.size > 0 ? qp.size : size;
      const lastValidPage = Math.max(1, Math.ceil(qp.total / effectiveSize));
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

  const chapters = d?.chapters ?? (filterMeta.courseId === courseId ? filterMeta.chapters : []);
  const summary = d?.summary ?? null;
  const knowledgePoints = d?.knowledge_points ?? [];
  const questionsPage = d?.questions ?? null;
  const questions = questionsPage?.items ?? [];
  const isOutOfBoundsPage = Boolean(
    questionsPage && questionsPage.total > 0 && questions.length === 0 && page > 1,
  );

  const isFiltered =
    classroomId !== null ||
    source !== "all" ||
    chapterId !== null ||
    knowledgePointId !== null ||
    Boolean(search.trim()) ||
    Boolean(committedSearch.trim());

  const activeKpChipLabel =
    selectedKpTitle ||
    knowledgePoints.find((kp) => kp.knowledge_point_id === knowledgePointId)?.knowledge_point_title ||
    (knowledgePointId !== null ? `知识点 #${knowledgePointId}` : "");

  function updateClassroomId(next: number | null) {
    if (isClassroomControlled) {
      onClassroomChange(next);
    } else {
      setInternalClassroomId(next);
    }
    setPage(1);
  }

  function resetAllFilters() {
    updateClassroomId(null);
    setSource("all");
    setChapterId(null);
    setKnowledgePointId(null);
    setSelectedKpTitle("");
    setSearch("");
    searchDebounce.flush("");
    setPage(1);
  }

  function resetToAllClassrooms() {
    updateClassroomId(null);
  }

  function handleSelectKnowledgePoint(kp: MistakeKnowledgePoint) {
    if (knowledgePointId === kp.knowledge_point_id) {
      setKnowledgePointId(null);
      setSelectedKpTitle("");
    } else {
      setKnowledgePointId(kp.knowledge_point_id);
      setSelectedKpTitle(kp.knowledge_point_title);
    }
    setPage(1);
  }

  const inlineWrong = summary?.by_source?.inline?.wrong_attempts ?? 0;
  const practiceWrong = summary?.by_source?.practice?.wrong_attempts ?? 0;
  const assessmentWrong = summary?.by_source?.assessment?.wrong_attempts ?? 0;
  const sourceWrongTotal = inlineWrong + practiceWrong + assessmentWrong;

  const selectedChapterOption =
    chapterId !== null ? chapters.find((ch) => ch.id === chapterId) ?? null : null;
  const activeChapterTitle = selectedChapterOption
    ? `第 ${selectedChapterOption.order_index} 章 · ${selectedChapterOption.title}`
    : "全部章节";

  return (
    <div className="space-y-4">
      <PageHeader
        title="错题与薄弱点"
        description="统一汇总随堂练习、普通练习与单元测验的正式错答数据，按知识点与题目定位教学薄弱环节。"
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
          <span>当前查看的是历史归档班级的只读错题统计数据。</span>
        </div>
      )}

      {hasLoadedMeta && (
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
            value={source}
            onValueChange={(value) => {
              setSource(value as MistakeSourceFilter);
              setPage(1);
            }}
          >
            <TabsList variant="default" aria-label="错题来源筛选">
              <TabsTrigger value="all">全部来源</TabsTrigger>
              <TabsTrigger value="inline">随堂练习</TabsTrigger>
              <TabsTrigger value="practice">普通练习</TabsTrigger>
              <TabsTrigger value="assessment">单元测验</TabsTrigger>
            </TabsList>
          </Tabs>

          <SelectField
            aria-label="筛选章节"
            title={activeChapterTitle}
            className="max-w-56 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
            value={chapterId !== null ? String(chapterId) : "all"}
            onValueChange={(value) => {
              setChapterId(value === "all" ? null : Number(value));
              setKnowledgePointId(null);
              setSelectedKpTitle("");
              setPage(1);
            }}
          >
            <option value="all">全部章节</option>
            {chapters.map((ch) => (
              <option key={ch.id} value={String(ch.id)}>
                第 {ch.order_index} 章 · {ch.title}
              </option>
            ))}
          </SelectField>

          <div className="search">
            <Search size={16} aria-hidden="true" />
            <Input
              aria-label="搜索错题或知识点"
              placeholder="搜索题目、题干或知识点"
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

          {knowledgePointId !== null && (
            <Badge variant="secondary" className="gap-1.5 pr-1">
              <span>知识点：{activeKpChipLabel}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-4 rounded-full"
                aria-label="清除知识点筛选"
                onClick={() => {
                  setKnowledgePointId(null);
                  setSelectedKpTitle("");
                  setPage(1);
                }}
              >
                <X />
              </Button>
            </Badge>
          )}

          {isFiltered && (
            <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters}>
              <FilterX />
              重置筛选
            </Button>
          )}
        </div>
      )}

      {!d || !summary || !questionsPage ? (
        report.loading ? (
          <DashboardSkeleton withHeader={false} />
        ) : (
          <div className="space-y-3">
            <ErrorNotice message={report.error || "错题统计加载失败，请重试。"} />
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
              <AlertTriangle className="size-3.5 text-destructive" aria-hidden="true" />
              累计错答与总错误率
            </CardDescription>
            <CardTitle className="flex items-baseline gap-2 font-sans text-xl font-semibold tabular-nums">
              <span>{summary.total_wrong_attempts} 次</span>
              <Badge
                variant="outline"
                className={`h-5 px-1.5 text-[11px] tabular-nums ${errorBadgeClass(summary.overall_error_rate)}`}
              >
                错误率 {formatRate(summary.overall_error_rate)}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            共统计正式作答 {summary.total_attempts} 次
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
              受影响学生数
            </CardDescription>
            <CardTitle className="font-sans text-xl font-semibold tabular-nums">
              {summary.affected_students} 人
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            当前范围内产生过错答的正式学生（已排除体验号）
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardDescription className="flex items-center gap-1.5">
              <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
              薄弱知识点与错题数
            </CardDescription>
            <CardTitle className="flex items-baseline gap-2 font-sans text-xl font-semibold tabular-nums">
              <span>{summary.weak_kp_count} 个知识点</span>
              <span className="text-xs font-normal text-muted-foreground">
                {summary.wrong_question_count} 道错题
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            点击下方知识点可联动筛选对应错题明细
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardDescription>分来源错题占比</CardDescription>
            <CardTitle className="font-sans text-sm font-semibold tabular-nums">
              随堂 {inlineWrong} · 练习 {practiceWrong} · 测验 {assessmentWrong}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <SegmentedProgress
              total={Math.max(1, sourceWrongTotal)}
              aria-label="分来源错题占比"
              segments={[
                { key: "inline", label: "随堂练习", value: inlineWrong, colorClassName: "bg-(--chart-1)" },
                { key: "practice", label: "普通练习", value: practiceWrong, colorClassName: "bg-(--chart-2)" },
                { key: "assessment", label: "单元测验", value: assessmentWrong, colorClassName: "bg-(--chart-5)" },
              ]}
            />
            <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
              <span>随堂 {formatRate(summary.by_source?.inline?.error_rate)}</span>
              <span>练习 {formatRate(summary.by_source?.practice?.error_rate)}</span>
              <span>测验 {formatRate(summary.by_source?.assessment?.error_rate)}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-600" aria-hidden="true" />
            常错知识点分布
          </CardTitle>
          <CardDescription>
            按错误提交次数与错误率排行；点击知识点筛选下方错题，点击 PPT 页码胶囊直接定位课件页。
          </CardDescription>
          <CardAction>
            <ChartLegend config={sourceChartConfig} />
          </CardAction>
        </CardHeader>
        <CardContent className="pt-2">
          {knowledgePoints.length === 0 ? (
            <Empty
              title="暂无薄弱知识点记录"
              description={
                isFiltered
                  ? "当前筛选条件下没有产生错答的知识点，可调整班级、来源或章节筛选。"
                  : "学生在随堂练习、普通练习或单元测验中提交错答后，将自动汇总薄弱知识点分布。"
              }
            />
          ) : (
            <ChartContainer config={sourceChartConfig}>
              <ul className="space-y-2.5" aria-label="常错知识点排行">
                {knowledgePoints.map((kp, idx) => {
                  const selected = knowledgePointId === kp.knowledge_point_id;
                  const errPct = Math.max(0, Math.min(100, Math.round(kp.error_rate)));
                  const kpPages = kp.pages.length > 0
                    ? kp.pages
                    : kp.review_page_no
                      ? [kp.review_page_no]
                      : [];
                  const inlineCount = kp.by_source?.inline ?? 0;
                  const practiceCount = kp.by_source?.practice ?? 0;
                  const assessmentCount = kp.by_source?.assessment ?? 0;
                  return (
                    <li
                      key={kp.knowledge_point_id}
                      className={`rounded-lg border p-3 transition-colors ${
                        selected
                          ? "border-primary bg-primary/[0.04]"
                          : "border-border/75 bg-muted/15 hover:bg-muted/30"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-[11px] font-semibold text-foreground">
                            {idx + 1}
                          </span>
                          <button
                            type="button"
                            aria-pressed={selected}
                            onClick={() => handleSelectKnowledgePoint(kp)}
                            className="break-words text-left text-sm font-semibold text-foreground underline-offset-4 hover:underline"
                          >
                            {kp.knowledge_point_title}
                          </button>
                          {kp.chapter_title && (
                            <Badge
                              variant="secondary"
                              className="max-w-52 text-[11px] font-normal"
                              title={kp.chapter_title}
                            >
                              <span className="truncate">{kp.chapter_title}</span>
                            </Badge>
                          )}
                          <Badge
                            variant="outline"
                            className={`h-5 px-1.5 text-[11px] tabular-nums ${errorBadgeClass(kp.error_rate)}`}
                          >
                            错误率 {formatRate(kp.error_rate)}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {kp.material_id !== null &&
                            kpPages.map((p) => (
                              <Button
                                key={p}
                                type="button"
                                size="xs"
                                variant="secondary"
                                className="h-6 rounded-full px-2 text-[11px] tabular-nums"
                                title={
                                  kp.material_title
                                    ? `打开「${kp.material_title}」第 ${p} 页`
                                    : `定位到第 ${p} 页 PPT`
                                }
                                onClick={() => onOpenCoursewarePage?.(kp.material_id!, p)}
                              >
                                <BookOpen />
                                第 {p} 页
                              </Button>
                            ))}
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1.5">
                        <Progress
                          value={errPct}
                          aria-label={`${kp.knowledge_point_title}错误率 ${formatRate(kp.error_rate)}`}
                          indicatorClassName={errorBarClass(kp.error_rate)}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>
                              错答 <strong className="font-mono text-foreground">{kp.wrong_attempts}</strong> / {kp.total_attempts} 次
                            </span>
                            <span>
                              出错学生 <strong className="font-mono text-foreground">{kp.wrong_learners}</strong> / {kp.learners} 人
                            </span>
                            <span>涉及 {kp.question_count} 题</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1">
                              <span className="size-2 rounded-full bg-(--chart-1)" aria-hidden="true" />
                              随堂 {inlineCount}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="size-2 rounded-full bg-(--chart-2)" aria-hidden="true" />
                              练习 {practiceCount}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="size-2 rounded-full bg-(--chart-5)" aria-hidden="true" />
                              测验 {assessmentCount}
                            </span>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b">
          <CardTitle>错题明细</CardTitle>
          <CardDescription>
            按错误提交次数与错误率倒序排列，点击「查看详情」核对完整题干、选项、解析与各来源错答分布。
          </CardDescription>
          <CardAction>
            <Badge variant="outline" className="font-mono font-normal tabular-nums">
              共 {questionsPage?.total ?? 0} 题
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-3 pt-2">
          {isOutOfBoundsPage ? (
            <TableSkeleton rows={3} framed={false} />
          ) : questions.length === 0 ? (
            <ListEmpty
              title="暂无错题记录"
              description="学生在随堂练习、普通练习或单元测验中提交错答后，将在此按错误热度列出明细。"
              filtered={isFiltered}
              reset={resetAllFilters}
            />
          ) : (
            <>
              <div className={`rounded-md border transition-opacity ${report.loading ? "opacity-65" : ""}`}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-72 max-w-72">题目</TableHead>
                      <TableHead>题型</TableHead>
                      <TableHead>来源</TableHead>
                      <TableHead className="w-52 max-w-52">所属知识点</TableHead>
                      <TableHead className="text-right">作答人数</TableHead>
                      <TableHead className="text-right">错误次数</TableHead>
                      <TableHead className="text-right">错误率</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {questions.map((q) => (
                      <TableRow key={q.question_id}>
                        <TableCell className="w-72 max-w-72 whitespace-normal">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  title={q.title}
                                  onClick={() => setDetailQuestion(q)}
                                  className="line-clamp-2 break-words text-left font-medium text-foreground underline-offset-4 hover:underline"
                                />
                              }
                            >
                              {q.title}
                            </TooltipTrigger>
                            <TooltipContent className="max-w-sm">
                              <p className="font-medium leading-snug break-words">{q.title}</p>
                              {q.chapter_title && (
                                <p className="mt-0.5 text-[11px] text-muted-foreground break-words">
                                  {q.chapter_title}
                                </p>
                              )}
                            </TooltipContent>
                          </Tooltip>
                          {q.chapter_title && (
                            <p
                              className="mt-0.5 truncate text-xs text-muted-foreground"
                              title={q.chapter_title}
                            >
                              {q.chapter_title}
                            </p>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">{questionLabel(q.kind)}</Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {q.sources.map((src) => (
                              <Badge
                                key={src}
                                variant="outline"
                                className={`text-[11px] ${sourceBadgeClass(src)}`}
                              >
                                {mistakeSourceLabels[src]}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="w-52 max-w-52 whitespace-normal">
                          {q.knowledge_points.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {q.knowledge_points.map((pt) => (
                                <Badge
                                  key={pt.id}
                                  variant="secondary"
                                  className="max-w-44 font-normal"
                                  title={pt.title}
                                >
                                  <span className="truncate">{pt.title}</span>
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">未关联知识点</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          <div>{q.learners}</div>
                          <div className="text-[11px] text-muted-foreground">
                            出错 {q.wrong_learners}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          <div className="font-medium text-destructive">{q.wrong_attempts}</div>
                          <div className="text-[11px] text-muted-foreground">
                            共 {q.total_attempts} 次
                            {q.appended_count > 0 ? ` · 补题 ${q.appended_count}` : ""}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge
                            variant="outline"
                            className={`font-mono tabular-nums ${errorBadgeClass(q.error_rate)}`}
                          >
                            {formatRate(q.error_rate)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => setDetailQuestion(q)}
                          >
                            <Eye />
                            查看详情
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pager
                page={questionsPage.page}
                size={questionsPage.size}
                total={questionsPage.total}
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

      <Sheet
        open={Boolean(detailQuestion)}
        onOpenChange={(open) => {
          if (!open) setDetailQuestion(null);
        }}
      >
        <SheetContent className="sm:max-w-xl">
          {detailQuestion && (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary">{questionLabel(detailQuestion.kind)}</Badge>
                  {detailQuestion.difficulty && (
                    <Badge variant="outline">难度：{detailQuestion.difficulty}</Badge>
                  )}
                  {detailQuestion.sources.map((src) => (
                    <Badge
                      key={src}
                      variant="outline"
                      className={`text-[11px] ${sourceBadgeClass(src)}`}
                    >
                      {mistakeSourceLabels[src]}
                    </Badge>
                  ))}
                  {detailQuestion.chapter_title && (
                    <span className="text-xs text-muted-foreground">
                      {detailQuestion.chapter_title}
                    </span>
                  )}
                </div>
                <SheetTitle>{detailQuestion.title}</SheetTitle>
                <SheetDescription className="tabular-nums">
                  错误率 {formatRate(detailQuestion.error_rate)} · 错答 {detailQuestion.wrong_attempts} /{" "}
                  {detailQuestion.total_attempts} 次 · 出错学生 {detailQuestion.wrong_learners} /{" "}
                  {detailQuestion.learners} 人（已通过 {detailQuestion.accepted_learners} 人）
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm">
                <section className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-muted-foreground">完整题干</h4>
                  <div className="rounded-lg border bg-muted/20 p-3 whitespace-pre-wrap leading-relaxed">
                    {detailQuestion.prompt || "（无题干内容）"}
                  </div>
                </section>

                {Array.isArray(detailQuestion.options) && detailQuestion.options.length > 0 && (
                  <section className="space-y-1.5">
                    <h4 className="text-xs font-semibold text-muted-foreground">选项</h4>
                    <ul className="space-y-1.5">
                      {detailQuestion.options.map((opt, idx) => {
                        const formatted = formatOption(opt, idx);
                        return (
                          <li
                            key={`${formatted.label}-${idx}`}
                            className="flex items-start gap-2 rounded-md border bg-background px-3 py-2 text-xs"
                          >
                            <Badge variant="outline" className="shrink-0 font-mono">
                              {formatted.label}
                            </Badge>
                            <span className="min-w-0 flex-1 whitespace-pre-wrap leading-relaxed">
                              {formatted.text}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}

                {detailQuestion.explanation && (
                  <section className="space-y-1.5">
                    <h4 className="text-xs font-semibold text-muted-foreground">题目解析</h4>
                    <div className="rounded-lg border bg-muted/15 p-3 text-xs whitespace-pre-wrap leading-relaxed text-foreground/90">
                      {detailQuestion.explanation}
                    </div>
                  </section>
                )}

                {detailQuestion.knowledge_points.length > 0 && (
                  <section className="space-y-1.5">
                    <h4 className="text-xs font-semibold text-muted-foreground">关联知识点</h4>
                    <div className="flex flex-wrap gap-1.5">
                      {detailQuestion.knowledge_points.map((pt) => (
                        <Badge key={pt.id} variant="secondary">
                          {pt.title}
                        </Badge>
                      ))}
                    </div>
                  </section>
                )}

                <section className="space-y-2">
                  <h4 className="text-xs font-semibold text-muted-foreground">各来源错答分布</h4>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {SOURCE_ORDER.map((src) => {
                      const entry = detailQuestion.by_source?.[src] ?? { attempts: 0, wrong: 0 };
                      const rate =
                        entry.attempts > 0 ? Math.round((entry.wrong / entry.attempts) * 1000) / 10 : 0;
                      return (
                        <div
                          key={src}
                          className="rounded-lg border bg-muted/15 p-2.5 text-xs tabular-nums"
                        >
                          <div className="font-medium text-foreground">
                            {mistakeSourceLabels[src]}
                          </div>
                          <div className="mt-1 font-mono text-sm font-semibold text-foreground">
                            错 {entry.wrong} / {entry.attempts}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {entry.attempts > 0 ? `错误率 ${formatRate(rate)}` : "暂无作答"}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {detailQuestion.appended_count > 0 && (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      该题在自适应练习中累计触发补题 {detailQuestion.appended_count} 人次。
                    </p>
                  )}
                </section>

                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  {detailQuestion.material_id !== null && onOpenCoursewarePage && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        const mid = detailQuestion.material_id!;
                        const pno = detailQuestion.page_no;
                        setDetailQuestion(null);
                        onOpenCoursewarePage(mid, pno);
                      }}
                    >
                      <BookOpen />
                      定位课件页
                      {detailQuestion.page_no ? `（第 ${detailQuestion.page_no} 页）` : ""}
                    </Button>
                  )}
                  {onOpenQuestionBank && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const questionTarget = detailQuestion.question_id;
                        const chapterTarget = detailQuestion.chapter_id;
                        const pointTarget = detailQuestion.knowledge_points[0]?.id ?? null;
                        setDetailQuestion(null);
                        onOpenQuestionBank({
                          questionId: questionTarget,
                          chapterId: chapterTarget,
                          pointId: pointTarget,
                        });
                      }}
                    >
                      <ExternalLink />
                      在题库中查看
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
