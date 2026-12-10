import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FilterX, RefreshCw } from "lucide-react";
import { ErrorNotice, PageHeader } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { DashboardSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { analyticsScopeKey, type AnalyticsScope } from "@/lib/analytics-scope";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import { AnalyticsLoadError } from "./shared/analytics-load-error";
import { ArchivedScopeNotice } from "./shared/archived-scope-notice";
import { KnowledgeTreemap } from "./mistakes/knowledge-treemap";
import { MistakeKpis } from "./mistakes/mistake-kpis";
import { MistakeQuestionsTab } from "./mistakes/mistake-questions-tab";
import { PointDiagnosisPanel } from "./mistakes/point-diagnosis-panel";
import { QuestionDetailSheet } from "./mistakes/question-detail-sheet";
import { formatChapterLabel } from "./types";
import type {
  MistakeKnowledgePoint,
  MistakeQuestionItem,
  MistakeSourceFilter,
  MistakesTab,
} from "./mistakes/types";
import { useMistakesReport } from "./mistakes/use-mistakes-report";
import { useMistakesUrlState } from "./mistakes/use-mistakes-url-state";

const DEFAULT_SCOPE: AnalyticsScope = { kind: "active" };
const MAX_PAGE = 10000;

function clampMistakesPage(next: number): number {
  if (!Number.isFinite(next) || next < 1) return 1;
  return Math.min(Math.trunc(next), MAX_PAGE);
}

export function MistakesPage({
  courseId,
  scope = DEFAULT_SCOPE,
  scopeNotice,
  onScopeChange,
  onOpenCoursewarePage,
  onOpenQuestionBank,
  onOpenAssistant,
  embedded = false,
}: {
  courseId: number;
  scope?: AnalyticsScope;
  scopeNotice?: string;
  onScopeChange?: (next: AnalyticsScope) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenQuestionBank?: (opts?: {
    questionId?: string | null;
    chapterId?: number | null;
    pointId?: number | null;
  }) => void;
  onOpenAssistant?: (opts?: {
    questionId?: string | null;
    chapterId?: number | null;
  }) => void;
  embedded?: boolean;
}) {
  const scopeKey = analyticsScopeKey(scope);
  const [urlState, updateUrl] = useMistakesUrlState(`${courseId}::${scopeKey}`);
  const [page, setPageRaw] = useState(1);
  const setPage = useCallback((next: number) => setPageRaw(clampMistakesPage(next)), []);
  const [size, setSize] = useState(10);
  const [searchInput, setSearchInput] = useState(urlState.search);
  const [selectedStarId, setSelectedStarId] = useState<number | null>(() =>
    urlState.kpFilter && urlState.kpFilter > 0 ? urlState.kpFilter : null,
  );
  const [detailQuestion, setDetailQuestion] = useState<MistakeQuestionItem | null>(null);
  const [autoOpenedFor, setAutoOpenedFor] = useState<string | null>(null);
  const [prevScope, setPrevScope] = useState(`${courseId}::${scopeKey}`);
  const autoSelectedKeyRef = useRef<string | null>(null);

  const { committed: committedSearch, flush: flushSearch, compositionProps } = useDebouncedQuery(
    searchInput,
    {
      scopeKey: `${courseId}:${scopeKey}`,
    },
  );
  const [prevCommittedSearch, setPrevCommittedSearch] = useState(committedSearch);
  const prevUrlSearchRef = useRef(urlState.search);

  let effectivePage = page;
  if (prevScope !== `${courseId}::${scopeKey}`) {
    setPrevScope(`${courseId}::${scopeKey}`);
    setSelectedStarId(null);
    setDetailQuestion(null);
    setAutoOpenedFor(null);
    if (page !== 1) setPage(1);
    effectivePage = 1;
  }
  if (prevCommittedSearch !== committedSearch) {
    setPrevCommittedSearch(committedSearch);
    if (page !== 1) setPage(1);
    effectivePage = 1;
  }

  useEffect(() => {
    if (prevUrlSearchRef.current === urlState.search) return;
    prevUrlSearchRef.current = urlState.search;
    if (urlState.search !== searchInput && urlState.search !== committedSearch) {
      setSearchInput(urlState.search);
      flushSearch(urlState.search);
    }
  }, [urlState.search, searchInput, committedSearch, flushSearch]);

  const report = useMistakesReport({
    courseId,
    scope,
    tab: urlState.tab,
    source: urlState.source,
    chapterId: urlState.chapterId,
    kpFilter: urlState.kpFilter,
    search: committedSearch,
    sort: urlState.sort,
    page: effectivePage,
    size,
  });

  const d = report.data;
  const summary = d?.summary ?? null;
  const questionsPage = d?.questions ?? null;
  const knowledgePoints = report.knowledgePoints;

  // Clamp out-of-bounds page (including when total shrinks to 0)
  useEffect(() => {
    if (report.loading || !questionsPage || urlState.tab !== "questions") return;
    if (questionsPage.items.length === 0 && page > 1) {
      const effSize = questionsPage.size > 0 ? questionsPage.size : size;
      const lastPage =
        questionsPage.total > 0 ? Math.max(1, Math.ceil(questionsPage.total / effSize)) : 1;
      setPage(lastPage !== page ? lastPage : 1);
    }
  }, [report.loading, questionsPage, urlState.tab, page, size, setPage]);

  // Auto-select single knowledge point in Star Map once per dataset (Esc stays cleared)
  const singleDatasetKey =
    knowledgePoints.length === 1
      ? `${courseId}::${scopeKey}::${urlState.source}::${urlState.chapterId ?? "all"}::${knowledgePoints[0].knowledge_point_id}`
      : null;
  useEffect(() => {
    if (singleDatasetKey) {
      if (autoSelectedKeyRef.current !== singleDatasetKey) {
        autoSelectedKeyRef.current = singleDatasetKey;
        setSelectedStarId(knowledgePoints[0].knowledge_point_id);
      }
    } else {
      autoSelectedKeyRef.current = null;
      if (
        selectedStarId !== null &&
        knowledgePoints.length > 0 &&
        !knowledgePoints.some((kp) => kp.knowledge_point_id === selectedStarId)
      ) {
        setSelectedStarId(null);
      }
    }
  }, [singleDatasetKey, knowledgePoints, selectedStarId]);

  // Sync detail Sheet with URL questionId, tab transitions, and fresh report data (F-S05 + popstate Back)
  useEffect(() => {
    if (urlState.tab !== "questions") {
      setDetailQuestion(null);
      setAutoOpenedFor(null);
      return;
    }
    if (!urlState.questionId) {
      if (autoOpenedFor !== null) {
        setDetailQuestion(null);
        setAutoOpenedFor(null);
      }
    } else if (autoOpenedFor !== urlState.questionId) {
      if (autoOpenedFor !== null) {
        setDetailQuestion(null);
        setAutoOpenedFor(null);
      }
      if (report.loading || !questionsPage) return;
      const match = questionsPage.items.find((q) => q.question_id === urlState.questionId);
      if (match) {
        setDetailQuestion(match);
        setAutoOpenedFor(urlState.questionId);
      }
      return;
    }
    if (!report.loading && detailQuestion && questionsPage) {
      const fresh = questionsPage.items.find((q) => q.question_id === detailQuestion.question_id);
      if (fresh) {
        if (fresh !== detailQuestion) setDetailQuestion(fresh);
      } else if (autoOpenedFor === detailQuestion.question_id) {
        setDetailQuestion(null);
      }
    }
  }, [
    urlState.tab,
    urlState.questionId,
    report.loading,
    questionsPage,
    autoOpenedFor,
    detailQuestion,
  ]);

  const selectedClassroom =
    scope.kind === "room"
      ? report.classrooms.find((room) => room.id === scope.id) ?? null
      : null;
  const isArchivedSelected = selectedClassroom?.status === "archived";

  const onlyOpen =
    urlState.onlyOpenOverride !== null
      ? urlState.onlyOpenOverride
      : knowledgePoints.length > 40;

  const selectedStarPoint = useMemo(
    () => knowledgePoints.find((kp) => kp.knowledge_point_id === selectedStarId) ?? null,
    [knowledgePoints, selectedStarId],
  );

  const kpChipLabel = useMemo(() => {
    if (urlState.kpFilter === null) return null;
    if (urlState.kpFilter === 0) return "未关联知识点";
    const fromStar = knowledgePoints.find(
      (kp) => kp.knowledge_point_id === urlState.kpFilter,
    );
    if (fromStar) return fromStar.knowledge_point_title;
    const fromQuestions = questionsPage?.items
      .flatMap((q) => q.knowledge_points)
      .find((kp) => kp.id === urlState.kpFilter);
    return fromQuestions?.title ?? `知识点 #${urlState.kpFilter}`;
  }, [urlState.kpFilter, knowledgePoints, questionsPage]);

  const isFiltered =
    urlState.source !== "all" ||
    urlState.chapterId !== null ||
    urlState.kpFilter !== null ||
    Boolean(searchInput.trim()) ||
    Boolean(committedSearch.trim());

  const pointCount = summary?.point_count ?? knowledgePoints.length;
  const unresolvedKpCount = summary?.unresolved_kp_count ?? 0;
  const questionsCount = questionsPage?.total ?? summary?.wrong_question_count ?? 0;

  function resetAllFilters() {
    setSearchInput("");
    flushSearch("");
    setSelectedStarId(null);
    setPage(1);
    updateUrl({
      source: "all",
      chapterId: null,
      kpFilter: null,
      questionId: null,
      search: "",
    });
  }

  function inspectKpQuestions(kp: MistakeKnowledgePoint, questionId?: string) {
    setSearchInput("");
    flushSearch("");
    setPage(1);
    setAutoOpenedFor(null);
    updateUrl(
      {
        tab: "questions",
        kpFilter: kp.knowledge_point_id,
        sort: "unresolved",
        questionId: questionId ?? null,
        search: "",
      },
      { push: true },
    );
  }

  function openUnlinkedQuestions() {
    setSearchInput("");
    flushSearch("");
    setPage(1);
    setAutoOpenedFor(null);
    updateUrl(
      {
        tab: "questions",
        kpFilter: 0,
        sort: "unresolved",
        questionId: null,
        search: "",
      },
      { push: true },
    );
  }

  if (!d && report.loading && !report.hasLoadedMeta) {
    return <DashboardSkeleton withHeader={!embedded} />;
  }

  const refreshButton = (
    <Button
      variant="outline"
      size="sm"
      onClick={report.reload}
      disabled={report.loading}
    >
      <RefreshCw className={report.loading ? "animate-spin motion-reduce:animate-none" : ""} />
      刷新
    </Button>
  );

  return (
    <div className="space-y-4">
      {!embedded ? (
        <PageHeader
          title="错题与薄弱点"
          description="按每人每题去重汇总随堂小测、闯关练习与章末测验作答，结合薄弱知识点矩形树图快速定位仍未掌握的薄弱环节。"
        >
          {refreshButton}
        </PageHeader>
      ) : null}

      {scopeNotice && (
        <div
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3.5 py-2 text-sm text-muted-foreground"
        >
          {scopeNotice}
        </div>
      )}

      {!embedded && isArchivedSelected && (
        <ArchivedScopeNotice classroomName={selectedClassroom?.name} />
      )}

      {d && <ErrorNotice message={report.error} />}

      {report.hasLoadedMeta && (
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            aria-label="错题来源筛选"
            value={urlState.source}
            onValueChange={(value) => {
              const nextSource = value as MistakeSourceFilter;
              setPage(1);
              updateUrl((prev) => ({
                ...prev,
                source: nextSource,
                focus:
                  nextSource === "assessment" && prev.focus === "correction"
                    ? "unresolved"
                    : prev.focus,
                sort:
                  nextSource === "assessment" && prev.sort === "correction"
                    ? "unresolved"
                    : prev.sort,
              }));
            }}
          >
            <option value="all">全部来源</option>
            <option value="inline">随堂小测</option>
            <option value="practice">闯关练习</option>
            <option value="assessment">章末测验</option>
          </SelectField>

          <SelectField
            aria-label="筛选章节"
            className="max-w-60 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
            value={urlState.chapterId !== null ? String(urlState.chapterId) : "all"}
            onValueChange={(value) => {
              const nextChapter = value === "all" ? null : Number(value);
              setSelectedStarId(null);
              setPage(1);
              updateUrl({ chapterId: nextChapter, kpFilter: null, questionId: null });
            }}
          >
            <option value="all">全部章节</option>
            {report.chapters.map((ch) => (
              <option key={ch.id} value={String(ch.id)}>
                {formatChapterLabel(ch.title, ch.order_index)}
              </option>
            ))}
          </SelectField>

          {isFiltered && (
            <Button type="button" variant="ghost" size="sm" onClick={resetAllFilters}>
              <FilterX />
              重置筛选
            </Button>
          )}
        </div>
      )}

      {!d || !summary ? (
        report.loading ? (
          <DashboardSkeleton withHeader={false} />
        ) : (
          <AnalyticsLoadError
            message={report.error}
            fallbackMessage="错题统计加载失败，请重试。"
            scope={scope}
            onRetry={report.reload}
            onResetScope={onScopeChange}
          />
        )
      ) : (
        <>
          <MistakeKpis summary={summary} source={urlState.source} />

          <Tabs
            value={urlState.tab}
            onValueChange={(value) => {
              const nextTab = value as MistakesTab;
              updateUrl({ tab: nextTab }, { push: true });
            }}
          >
            <TabsList variant="default" aria-label="错题视图切换">
              <TabsTrigger value="map" className="gap-1.5">
                <span>薄弱知识点分布</span>
                <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] tabular-nums">
                  {pointCount}
                </Badge>
                {unresolvedKpCount > 0 && (
                  <span
                    className="size-1.5 rounded-full bg-destructive"
                    aria-label={`${unresolvedKpCount} 个知识点仍有未掌握学生`}
                  />
                )}
              </TabsTrigger>
              <TabsTrigger value="questions" className="gap-1.5">
                <span>错题明细</span>
                <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] tabular-nums">
                  {questionsCount}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="map" className="mt-4">
              <div className="grid gap-4 lg:grid-cols-12">
                <KnowledgeTreemap
                  points={knowledgePoints}
                  source={urlState.source}
                  focus={urlState.focus}
                  onlyOpen={onlyOpen}
                  selectedId={selectedStarId}
                  unlinkedCount={summary.unlinked_question_count ?? 0}
                  isFiltered={isFiltered}
                  onFocusChange={(next) => updateUrl({ focus: next })}
                  onOnlyOpenChange={(next) => updateUrl({ onlyOpenOverride: next })}
                  onSelectId={(id) => {
                    setSelectedStarId(id);
                    updateUrl({ kpFilter: id });
                  }}
                  onInspectQuestions={(kp) => inspectKpQuestions(kp)}
                  onOpenUnlinked={openUnlinkedQuestions}
                  onResetFilters={resetAllFilters}
                />

                <PointDiagnosisPanel
                  points={knowledgePoints}
                  selectedPoint={selectedStarPoint}
                  focus={urlState.focus}
                  onSelectPoint={(id) => {
                    setSelectedStarId(id);
                    updateUrl({ kpFilter: id });
                  }}
                  onInspectAllQuestions={(kp) => inspectKpQuestions(kp)}
                  onInspectSingleQuestion={(kp, qid) => inspectKpQuestions(kp, qid)}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                  onOpenQuestionBank={onOpenQuestionBank}
                  onOpenAssistant={onOpenAssistant}
                />
              </div>
            </TabsContent>

            <TabsContent value="questions" className="mt-4">
              <MistakeQuestionsTab
                questionsPage={questionsPage}
                loading={report.loading}
                source={urlState.source}
                search={searchInput}
                sort={urlState.sort}
                kpChipLabel={kpChipLabel}
                isFiltered={isFiltered}
                page={effectivePage}
                size={size}
                compositionProps={compositionProps}
                onSearchChange={(val) => {
                  setSearchInput(val);
                  updateUrl({ search: val });
                }}
                onSearchFlush={() => flushSearch()}
                onSortChange={(next) => {
                  setPage(1);
                  updateUrl({ sort: next });
                }}
                onClearKpChip={() => {
                  setPage(1);
                  updateUrl({ kpFilter: null, questionId: null });
                }}
                onResetFilters={resetAllFilters}
                onPageChange={setPage}
                onSizeChange={setSize}
                onSelectDetail={(q) => setDetailQuestion(q)}
              />
            </TabsContent>
          </Tabs>

          <QuestionDetailSheet
            question={detailQuestion}
            onClose={() => {
              setDetailQuestion(null);
              if (urlState.questionId) updateUrl({ questionId: null });
            }}
            onOpenCoursewarePage={onOpenCoursewarePage}
            onOpenQuestionBank={onOpenQuestionBank}
            onOpenAssistant={onOpenAssistant}
          />
        </>
      )}
    </div>
  );
}
