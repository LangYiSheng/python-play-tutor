import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Archive, BookOpen, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { ClassPicker } from "@/components/class-picker";
import { Empty, ErrorNotice } from "@/components/common";
import { MetricsRowSkeleton, TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, errorMessage } from "@/lib/api";
import {
  materialBlocksApi,
  objectiveKindLabel,
  type InsertedPageStatsResponse,
} from "@/lib/material-blocks-api";
import type { Classroom } from "@/lib/types";

const QUESTIONS_PAGE_SIZE = 10;

function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return "—";
  return `${Math.round(rate * 100)}%`;
}

function errorBarColor(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return "bg-muted-foreground/40";
  if (rate >= 0.5) return "bg-destructive";
  if (rate >= 0.25) return "bg-amber-500";
  return "bg-emerald-600";
}

function errorBadgeClass(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return "";
  if (rate >= 0.5) return "border-destructive/40 bg-destructive/10 text-destructive";
  if (rate >= 0.25) return "border-amber-400/60 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200";
  return "border-emerald-400/60 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200";
}

export function ExerciseStatsPanel({
  courseId,
  materialId,
  classrooms,
  classroomsError,
  onReloadClassrooms,
  defaultClassroomId,
  selectedClassroomId: controlledClassroomId,
  onSelectClassroomId,
  onJumpPage,
}: {
  courseId: number;
  materialId: number;
  classrooms?: Classroom[] | null;
  classroomsError?: string;
  onReloadClassrooms?: () => void;
  defaultClassroomId?: number | null;
  selectedClassroomId?: number | null;
  onSelectClassroomId?: (classroomId: number | null) => void;
  onJumpPage: (pageNo: number) => void;
}) {
  const isExternallyManaged = classrooms !== undefined;
  const [fallbackClasses, setFallbackClasses] = useState<Classroom[] | null>(null);
  const [fallbackLoading, setFallbackLoading] = useState(!isExternallyManaged);
  const [fallbackError, setFallbackError] = useState("");
  const [fallbackRetryTick, setFallbackRetryTick] = useState(0);

  useEffect(() => {
    if (isExternallyManaged) {
      setFallbackLoading(false);
      setFallbackError("");
      return;
    }
    const controller = new AbortController();
    setFallbackLoading(true);
    setFallbackError("");
    api
      .get<Classroom[]>("/classrooms?include_archived=true", controller.signal)
      .then((rows) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(rows) ? rows : [];
        setFallbackClasses(list);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setFallbackClasses(null);
          setFallbackError(errorMessage(e));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setFallbackLoading(false);
      });
    return () => controller.abort();
  }, [isExternallyManaged, courseId, fallbackRetryTick]);

  const effectiveClassesError = isExternallyManaged ? (classroomsError ?? "") : fallbackError;
  const effectiveClassesLoading = isExternallyManaged
    ? classrooms === null && !effectiveClassesError
    : fallbackLoading;
  const handleRetryClasses = isExternallyManaged
    ? onReloadClassrooms
    : () => setFallbackRetryTick((n) => n + 1);

  const courseClasses = useMemo(() => {
    const source = isExternallyManaged ? (classrooms ?? []) : (fallbackClasses ?? []);
    return source
      .filter((c) => c.course_id === courseId && c.status !== "deleted")
      .sort((a, b) => a.id - b.id);
  }, [isExternallyManaged, classrooms, fallbackClasses, courseId]);

  const activeClasses = useMemo(
    () => courseClasses.filter((c) => c.status !== "archived"),
    [courseClasses],
  );
  const archivedClasses = useMemo(
    () => courseClasses.filter((c) => c.status === "archived"),
    [courseClasses],
  );

  const [internalClassroomId, setInternalClassroomId] = useState<number | null>(
    defaultClassroomId ?? null,
  );
  const isControlledClassroom = onSelectClassroomId !== undefined;
  const selectedClassroomId = isControlledClassroom
    ? (controlledClassroomId ?? null)
    : internalClassroomId;
  const setSelectedClassroomId = useCallback(
    (next: number | null) => {
      if (isControlledClassroom) {
        onSelectClassroomId(next);
      } else {
        setInternalClassroomId(next);
      }
    },
    [isControlledClassroom, onSelectClassroomId],
  );

  useEffect(() => {
    if (effectiveClassesLoading || effectiveClassesError) return;
    if (courseClasses.length === 0) {
      if (selectedClassroomId !== null) setSelectedClassroomId(null);
      return;
    }
    if (selectedClassroomId !== null && courseClasses.some((c) => c.id === selectedClassroomId)) {
      return;
    }
    const nextId =
      defaultClassroomId && courseClasses.some((c) => c.id === defaultClassroomId)
        ? defaultClassroomId
        : (activeClasses[0]?.id ?? archivedClasses[0]?.id ?? null);
    if (nextId !== selectedClassroomId) {
      setSelectedClassroomId(nextId);
    }
  }, [
    effectiveClassesLoading,
    effectiveClassesError,
    courseClasses,
    activeClasses,
    archivedClasses,
    defaultClassroomId,
    selectedClassroomId,
    setSelectedClassroomId,
  ]);

  const [stats, setStats] = useState<InsertedPageStatsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [questionPage, setQuestionPage] = useState(1);

  useEffect(() => {
    setQuestionPage(1);
  }, [selectedClassroomId, materialId]);

  const hasSelectedClassroom =
    selectedClassroomId !== null && courseClasses.some((c) => c.id === selectedClassroomId);

  useEffect(() => {
    if (!hasSelectedClassroom || selectedClassroomId === null || effectiveClassesLoading) {
      setStats(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    materialBlocksApi
      .getStats(selectedClassroomId, materialId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setStats(res);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setStats(null);
          setError(errorMessage(e));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hasSelectedClassroom, selectedClassroomId, materialId, refreshTick, effectiveClassesLoading]);

  const currentClassroom = courseClasses.find((c) => c.id === selectedClassroomId) ?? null;
  const isArchived =
    currentClassroom?.status === "archived" || stats?.classroom_status === "archived";

  if (effectiveClassesLoading) {
    return (
      <div className="space-y-4">
        <MetricsRowSkeleton count={4} />
        <TableSkeleton rows={3} />
      </div>
    );
  }

  if (effectiveClassesError && courseClasses.length === 0) {
    return (
      <div className="space-y-3 rounded-lg border p-6">
        <ErrorNotice message={effectiveClassesError} />
        {handleRetryClasses && (
          <div>
            <Button type="button" size="sm" variant="outline" onClick={handleRetryClasses}>
              <RefreshCw /> 重试加载班级
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (courseClasses.length === 0) {
    return (
      <div className="rounded-lg border p-6">
        <Empty
          title="本课程暂无教学班"
          description="创建教学班并开放章节后，学生在数字教材中的随堂练习作答与易错点统计将展示在此处。"
        />
      </div>
    );
  }

  const summary = stats?.summary;
  const knowledgePoints = stats?.knowledge_points ?? [];
  const questions = stats?.questions ?? [];
  const totalQuestionPages = Math.max(1, Math.ceil(questions.length / QUESTIONS_PAGE_SIZE));
  const currentQuestionPage = Math.min(questionPage, totalQuestionPages);
  const questionOffset = (currentQuestionPage - 1) * QUESTIONS_PAGE_SIZE;
  const visibleQuestions = questions.slice(questionOffset, questionOffset + QUESTIONS_PAGE_SIZE);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
      {effectiveClassesError && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <ErrorNotice message={effectiveClassesError} />
          </div>
          {handleRetryClasses && (
            <Button type="button" size="xs" variant="outline" onClick={handleRetryClasses}>
              <RefreshCw /> 重试加载班级
            </Button>
          )}
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/20 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-muted-foreground">统计班级</span>
          {selectedClassroomId !== null && (
            <ClassPicker
              activeClasses={activeClasses}
              archivedClasses={archivedClasses}
              value={selectedClassroomId}
              disabled={loading}
              onChange={(id) => setSelectedClassroomId(id)}
            />
          )}
          {isArchived && (
            <Badge variant="secondary" className="gap-1 text-[11px]">
              <Archive size={11} /> 已归档 · 只读统计
            </Badge>
          )}
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={loading || !selectedClassroomId}
          onClick={() => setRefreshTick((n) => n + 1)}
        >
          <RefreshCw /> 刷新统计
        </Button>
      </div>

      <ErrorNotice message={error} />

      {loading ? (
        <div className="space-y-4">
          <MetricsRowSkeleton count={4} />
          <TableSkeleton rows={4} />
        </div>
      ) : !stats || !summary ? (
        !error && <Empty title="暂无统计数据" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card size="sm">
              <CardHeader>
                <CardDescription className="text-xs">随堂练习页</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {summary.inserted_page_count} 页
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                共 {summary.question_count} 道随堂检验题
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription className="text-xs">参与作答人数</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {summary.participating_students} / {summary.total_students}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                参与率{" "}
                {summary.total_students > 0
                  ? `${Math.round((summary.participating_students / summary.total_students) * 100)}%`
                  : "—"}
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription className="text-xs">首次作答正确率</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {formatPercent(summary.first_attempt_correct_rate)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                首次提交 {summary.first_attempt_count} 次
              </CardContent>
            </Card>

            <Card size="sm">
              <CardHeader>
                <CardDescription className="text-xs">最新订正正确率</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {formatPercent(summary.latest_correct_rate)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                累计作答 {summary.total_attempts} 次
              </CardContent>
            </Card>
          </div>

          <section aria-label="高频易错知识点排行" className="space-y-2.5 rounded-lg border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <AlertTriangle size={15} className="text-amber-600" />
                <h3 className="text-sm font-semibold">高频易错知识点排行</h3>
              </div>
              <span className="text-xs text-muted-foreground">
                按首次错误率与错题人数排序 · 点击页码可直达对应 PPT 页面
              </span>
            </div>

            {knowledgePoints.length === 0 ? (
              <Empty
                title="暂无随堂知识点作答数据"
                description="学生在数字教材中完成随堂练习后，将在此展示各知识点的首次错误率与重做热度。"
              />
            ) : (
              <ul className="space-y-2.5">
                {knowledgePoints.map((kp, idx) => {
                  const errPct =
                    kp.first_error_rate !== null && kp.first_error_rate !== undefined
                      ? Math.round(kp.first_error_rate * 100)
                      : 0;
                  const targetPage =
                    kp.review_page_no ?? kp.pages[0] ?? kp.after_page_no;
                  const kpLabel = kp.knowledge_point_title || "未关联知识点";
                  return (
                    <li
                      key={`${kp.knowledge_point_id ?? "unassigned"}-${idx}`}
                      className="space-y-2 rounded-lg border bg-muted/15 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted font-semibold text-foreground tabular-nums">
                            {idx + 1}
                          </span>
                          <span className="font-semibold text-sm text-foreground">
                            {kpLabel}
                          </span>
                          <Badge
                            variant="outline"
                            className={`h-5 px-1.5 text-[11px] tabular-nums ${errorBadgeClass(kp.first_error_rate)}`}
                          >
                            首次错误率 {formatPercent(kp.first_error_rate)}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {kp.pages.map((p) => (
                            <Button
                              key={p}
                              type="button"
                              size="xs"
                              variant="secondary"
                              className="h-6 px-2 text-[11px] tabular-nums"
                              onClick={() => onJumpPage(p)}
                            >
                              第 {p} 页
                            </Button>
                          ))}
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onJumpPage(targetPage)}
                          >
                            <BookOpen /> 定位课件页
                          </Button>
                        </div>
                      </div>

                      <Progress
                        value={errPct}
                        aria-label={`${kpLabel}首次错误率 ${errPct}%`}
                        indicatorClassName={errorBarColor(kp.first_error_rate)}
                      />

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
                        <span>首答错误：{kp.first_wrong_count} / {kp.first_attempts} 次</span>
                        <span>参与学生：{kp.attempt_students} 人</span>
                        <span>重做次数：{kp.retry_count} 次</span>
                        <span>最新正确率：{formatPercent(kp.latest_accuracy)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-label="逐题作答明细" className="space-y-2 rounded-lg border bg-background p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">逐题作答明细</h3>
              <span className="text-xs text-muted-foreground tabular-nums">
                共 {questions.length} 道随堂题
              </span>
            </div>

            {questions.length === 0 ? (
              <Empty
                title="暂无逐题作答记录"
                description="本课件尚无学生随堂提交记录，或尚未插入随堂练习页。"
              />
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>随堂题目</TableHead>
                      <TableHead>所属插页 / 知识点</TableHead>
                      <TableHead className="text-right">作答人数</TableHead>
                      <TableHead className="text-right">首次正确率</TableHead>
                      <TableHead className="text-right">最新正确率</TableHead>
                      <TableHead className="text-right">首错 / 重做</TableHead>
                      <TableHead className="text-right">对应课件页</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleQuestions.map((q) => {
                      const jumpPage = q.review_page_no ?? q.after_page_no;
                      return (
                        <TableRow key={`${q.inserted_page_id ?? "p"}-${q.question_id}`}>
                          <TableCell className="max-w-72 whitespace-normal">
                            <div className="flex items-center gap-1.5">
                              <Badge variant="outline" className="h-4.5 shrink-0 px-1 text-[10px]">
                                {objectiveKindLabel(q.question_kind)}
                              </Badge>
                              <span className="font-medium text-foreground">{q.question_title}</span>
                            </div>
                          </TableCell>
                          <TableCell className="max-w-56 whitespace-normal text-xs">
                            <div className="font-medium text-foreground/90">{q.inserted_page_title}</div>
                            {q.knowledge_point_title && (
                              <div className="text-muted-foreground">{q.knowledge_point_title}</div>
                            )}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{q.attempt_students}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatPercent(q.first_accuracy)}
                            <span className="ml-1 text-xs text-muted-foreground">
                              ({q.first_correct_count}/{q.first_attempts})
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatPercent(q.latest_accuracy)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">
                            <span className={q.first_wrong_count > 0 ? "font-medium text-destructive" : ""}>
                              错 {q.first_wrong_count}
                            </span>
                            <span className="mx-1 text-muted-foreground">/</span>
                            <span>重做 {q.retry_count}</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="tabular-nums"
                              onClick={() => onJumpPage(jumpPage)}
                            >
                              第 {jumpPage} 页
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
            {questions.length > QUESTIONS_PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  第 {questionOffset + 1}–{Math.min(questionOffset + QUESTIONS_PAGE_SIZE, questions.length)} 条，共{" "}
                  {questions.length} 条
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label="上一页"
                    disabled={currentQuestionPage <= 1}
                    onClick={() => setQuestionPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft /> 上一页
                  </Button>
                  <span className="px-1.5 tabular-nums text-foreground">
                    {currentQuestionPage} / {totalQuestionPages}
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label="下一页"
                    disabled={currentQuestionPage >= totalQuestionPages}
                    onClick={() => setQuestionPage((p) => Math.min(totalQuestionPages, p + 1))}
                  >
                    下一页 <ChevronRight />
                  </Button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
