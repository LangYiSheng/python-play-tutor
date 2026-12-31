import { useEffect, useState } from "react";
import { FilterX, RefreshCw } from "lucide-react";
import { ErrorNotice, PageHeader } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { DashboardSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { analyticsScopeKey, type AnalyticsScope } from "@/lib/analytics-scope";
import { useDebouncedQuery } from "@/lib/use-debounced-query";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { AnalyticsLoadError } from "./shared/analytics-load-error";
import { ArchivedScopeNotice } from "./shared/archived-scope-notice";
import { AssistantKpis } from "./assistant/assistant-kpis";
import { AssistantMessagesTab } from "./assistant/assistant-messages-tab";
import { AssistantOverviewTab } from "./assistant/assistant-overview-tab";
import { AssistantPagesTab } from "./assistant/assistant-pages-tab";
import { AssistantQuestionsTab } from "./assistant/assistant-questions-tab";
import { AssistantStudentsTab } from "./assistant/assistant-students-tab";
import { formatChapterLabel } from "./types";
import type {
  AssistantPageHotspot,
  AssistantQuestionHotspot,
  AssistantSceneFilter,
  AssistantStudentItem,
  AssistantTab,
} from "./assistant/types";
import { useAssistantUrlState } from "./assistant/use-assistant-url-state";
import { useAssistantView } from "./assistant/use-assistant-view";

const DEFAULT_SCOPE: AnalyticsScope = { kind: "active" };

export function AssistantStatsPage({
  courseId,
  scope = DEFAULT_SCOPE,
  scopeNotice,
  onScopeChange,
  onOpenCoursewarePage,
  onOpenMistakeQuestion,
  pendingDrill,
  onConsumePendingDrill,
  embedded = false,
}: {
  courseId: number;
  scope?: AnalyticsScope;
  scopeNotice?: string;
  onScopeChange?: (next: AnalyticsScope) => void;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenMistakeQuestion?: (questionId: string) => void;
  pendingDrill?: { questionId?: string | null; chapterId?: number | null } | null;
  onConsumePendingDrill?: () => void;
  embedded?: boolean;
}) {
  const scopeKey = analyticsScopeKey(scope);
  const [urlState, updateUrl] = useAssistantUrlState(`${courseId}::${scopeKey}`);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [studentLabels, setStudentLabels] = useState<Record<number, string>>({});
  const [pageLabels, setPageLabels] = useState<Record<string, string>>({});
  const [questionLabels, setQuestionLabels] = useState<Record<string, string>>({});

  const activeSearchRaw =
    urlState.tab === "pages"
      ? urlState.pSearch
      : urlState.tab === "questions"
        ? urlState.qSearch
        : urlState.tab === "students"
          ? urlState.sSearch
          : urlState.tab === "messages"
            ? urlState.mSearch
            : "";

  const searchDebounce = useDebouncedQuery(activeSearchRaw, {
    scopeKey: `${courseId}:${scopeKey}:${urlState.tab}`,
  });

  useEffect(() => {
    setStudentLabels({});
    setPageLabels({});
    setQuestionLabels({});
  }, [courseId]);

  useEffect(() => {
    if (!pendingDrill) return;
    if (pendingDrill.questionId) {
      updateUrl({
        tab: "messages",
        mQuestion: pendingDrill.questionId,
        mQSource: null,
        mMaterial: null,
        mPageNo: null,
        mDateFrom: null,
        mDateTo: null,
        mPage: 1,
      });
    } else if (pendingDrill.chapterId) {
      updateUrl({
        tab: "overview",
        chapterId: pendingDrill.chapterId,
        pMaterial: null,
        pPageNo: null,
        pPage: 1,
        qPage: 1,
        sPage: 1,
        mPage: 1,
      });
    }
    onConsumePendingDrill?.();
  }, [pendingDrill, onConsumePendingDrill, updateUrl]);

  const view = useAssistantView({
    courseId,
    scope,
    urlState,
    committedSearch: searchDebounce.committed,
    pageSize,
  });

  const d = view.data;
  const summary = d?.summary ?? null;

  useEffect(() => {
    if (view.loading || !d) return;
    if (urlState.tab === "pages" && d.page_items) {
      const { total, items, size } = d.page_items;
      if (items.length === 0 && urlState.pPage > 1) {
        const last = total > 0 ? Math.max(1, Math.ceil(total / Math.max(1, size))) : 1;
        updateUrl({ pPage: last !== urlState.pPage ? last : 1 });
      }
    } else if (urlState.tab === "questions" && d.question_items) {
      const { total, items, size } = d.question_items;
      if (items.length === 0 && urlState.qPage > 1) {
        const last = total > 0 ? Math.max(1, Math.ceil(total / Math.max(1, size))) : 1;
        updateUrl({ qPage: last !== urlState.qPage ? last : 1 });
      }
    } else if (urlState.tab === "students" && d.student_items) {
      const { total, items, size } = d.student_items;
      if (items.length === 0 && urlState.sPage > 1) {
        const last = total > 0 ? Math.max(1, Math.ceil(total / Math.max(1, size))) : 1;
        updateUrl({ sPage: last !== urlState.sPage ? last : 1 });
      }
    } else if (urlState.tab === "messages" && d.messages) {
      const { total, items, size } = d.messages;
      if (items.length === 0 && urlState.mPage > 1) {
        const last = total > 0 ? Math.max(1, Math.ceil(total / Math.max(1, size))) : 1;
        updateUrl({ mPage: last !== urlState.mPage ? last : 1 });
      }
    }
  }, [view.loading, d, urlState.tab, urlState.pPage, urlState.qPage, urlState.sPage, urlState.mPage, updateUrl]);

  const selectedClassroom =
    scope.kind === "room"
      ? view.classrooms.find((room) => room.id === scope.id) ?? null
      : null;
  const isArchivedSelected = selectedClassroom?.status === "archived";

  function drillFromPage(spot: AssistantPageHotspot, from: AssistantTab) {
    const matTitle = spot.material_title || `课件 #${spot.material_id}`;
    const pageKey = `${spot.material_id}:${spot.page_no}`;
    setPageLabels((prev) => ({
      ...prev,
      [pageKey]: `${matTitle} · 第 ${spot.page_no} 页`,
    }));
    updateUrl(
      {
        tab: "messages",
        mMaterial: spot.material_id,
        mPageNo: spot.page_no,
        mQuestion: null,
        mQSource: null,
        mDateFrom: null,
        mDateTo: null,
        mPage: 1,
        from,
      },
      { push: true },
    );
  }

  function drillFromQuestion(spot: AssistantQuestionHotspot, from: AssistantTab) {
    const qKey = `${spot.question_id}:${spot.source}`;
    setQuestionLabels((prev) => ({
      ...prev,
      [qKey]: spot.question_title || spot.question_id,
    }));
    updateUrl(
      {
        tab: "messages",
        mQuestion: spot.question_id,
        mQSource: spot.source,
        mMaterial: null,
        mPageNo: null,
        mDateFrom: null,
        mDateTo: null,
        mPage: 1,
        from,
      },
      { push: true },
    );
  }

  function drillFromStudent(st: AssistantStudentItem, from: AssistantTab) {
    const label = st.student_id ? `${st.name}（${st.student_id}）` : st.name;
    setStudentLabels((prev) => ({ ...prev, [st.user_id]: label }));
    updateUrl(
      {
        tab: "messages",
        mStudent: st.user_id,
        mPage: 1,
        from,
      },
      { push: true },
    );
  }

  const matchedMsgStudent =
    urlState.mStudent !== null
      ? d?.messages?.items.find((m) => m.user_id === urlState.mStudent)
      : undefined;
  const studentChip =
    urlState.mStudent !== null
      ? (studentLabels[urlState.mStudent] ??
          (matchedMsgStudent
            ? matchedMsgStudent.student_id
              ? `${matchedMsgStudent.student_name}（${matchedMsgStudent.student_id}）`
              : matchedMsgStudent.student_name
            : `学生 #${urlState.mStudent}`))
      : null;

  const pageChipKey =
    urlState.mMaterial !== null && urlState.mPageNo !== null
      ? `${urlState.mMaterial}:${urlState.mPageNo}`
      : null;
  const matchedMsgPage =
    pageChipKey !== null
      ? d?.messages?.items.find(
          (m) => m.material_id === urlState.mMaterial && m.page_no === urlState.mPageNo,
        )
      : undefined;
  const pageChip =
    pageChipKey !== null
      ? (pageLabels[pageChipKey] ??
          (matchedMsgPage?.material_title
            ? `${matchedMsgPage.material_title} · 第 ${urlState.mPageNo} 页`
            : `课件 #${urlState.mMaterial} · 第 ${urlState.mPageNo} 页`))
      : null;

  const questionChipKey = urlState.mQuestion
    ? `${urlState.mQuestion}:${urlState.mQSource ?? ""}`
    : null;
  const matchedMsgQuestion = urlState.mQuestion
    ? d?.messages?.items.find((m) => m.question_id === urlState.mQuestion)
    : undefined;
  const questionChip =
    urlState.mQuestion && questionChipKey
      ? (questionLabels[questionChipKey] ??
          matchedMsgQuestion?.question_title ??
          urlState.mQuestion)
      : null;
  const dateChip =
    urlState.mDateFrom || urlState.mDateTo
      ? urlState.mDateFrom === urlState.mDateTo
        ? urlState.mDateFrom
        : `${urlState.mDateFrom ?? ""} 至 ${urlState.mDateTo ?? ""}`
      : null;

  if (!d && view.loading && !view.hasLoadedMeta) {
    return <DashboardSkeleton withHeader={!embedded} />;
  }

  const refreshButton = (
    <Button
      variant="outline"
      size="sm"
      onClick={view.reload}
      disabled={view.loading}
    >
      <RefreshCw className={view.loading ? "animate-spin motion-reduce:animate-none" : ""} />
      刷新
    </Button>
  );

  return (
    <div className="space-y-4">
      {!embedded ? (
        <PageHeader
          title="AI 助教统计"
          description="按概览、课件页码、练习题目、学生与提问原文多维度追踪助教使用热点。"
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

      {d && <ErrorNotice message={view.error} />}

      {view.hasLoadedMeta && (
        <div
          data-slot="assistant-global-filters"
          className="flex flex-wrap items-center gap-2"
        >
          <SelectField
            aria-label="提问场景筛选"
            value={urlState.scene}
            onValueChange={(v) =>
              updateUrl({
                scene: v as AssistantSceneFilter,
                pPage: 1,
                qPage: 1,
                sPage: 1,
                mPage: 1,
              })
            }
          >
            <option value="all">全部场景</option>
            <option value="learning">课件阅读答疑（含随堂练习）</option>
            <option value="practice">练习辅导</option>
          </SelectField>

          <SelectField
            aria-label="筛选章节"
            className="max-w-60 [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
            value={urlState.chapterId !== null ? String(urlState.chapterId) : "all"}
            onValueChange={(v) =>
              updateUrl({
                chapterId: v === "all" ? null : Number(v),
                pMaterial: null,
                pPageNo: null,
                pPage: 1,
                qPage: 1,
                sPage: 1,
                mPage: 1,
              })
            }
          >
            <option value="all">全部章节</option>
            {view.chapters.map((ch) => (
              <option key={ch.id} value={String(ch.id)}>
                {formatChapterLabel(ch.title, ch.order_index)}
              </option>
            ))}
          </SelectField>

          {(urlState.scene !== "all" || urlState.chapterId !== null) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                updateUrl({
                  scene: "all",
                  chapterId: null,
                  pMaterial: null,
                  pPageNo: null,
                  pPage: 1,
                  qPage: 1,
                  sPage: 1,
                  mPage: 1,
                })
              }
            >
              <FilterX />
              重置筛选
            </Button>
          )}
        </div>
      )}

      {!d || !summary ? (
        view.loading ? (
          <DashboardSkeleton withHeader={false} />
        ) : (
          <AnalyticsLoadError
            message={view.error}
            fallbackMessage="AI 助教统计加载失败，请重试。"
            scope={scope}
            onRetry={view.reload}
            onResetScope={onScopeChange}
          />
        )
      ) : (
        <>
          <AssistantKpis summary={summary} />

          <Tabs
            value={urlState.tab}
            onValueChange={(v) =>
              updateUrl({ tab: v as AssistantTab }, { push: true })
            }
          >
            <TabsList variant="default" aria-label="AI 助教统计视图">
              <TabsTrigger value="overview">概览</TabsTrigger>
              <TabsTrigger value="pages" className="gap-1.5">
                <span>课件页码</span>
                <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] tabular-nums">
                  {summary.page_hotspot_count ?? 0}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="questions" className="gap-1.5">
                <span>练习题目</span>
                <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] tabular-nums">
                  {summary.question_hotspot_count ?? 0}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="students" className="gap-1.5">
                <span>学生</span>
                <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] tabular-nums">
                  {summary.asking_students}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="messages" className="gap-1.5">
                <span>提问原文</span>
                <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[11px] tabular-nums">
                  {summary.total_questions}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-4">
              {urlState.tab === "overview" && (
                <AssistantOverviewTab
                  trend={d.trend}
                  trendRange={urlState.trend}
                  chapters={d.chapters ?? []}
                  pageHotspots={d.page_hotspots ?? []}
                  questionHotspots={d.question_hotspots ?? []}
                  onTrendRangeChange={(next) => updateUrl({ trend: next })}
                  onSelectDateBucket={(dateFrom, dateTo) =>
                    updateUrl(
                      {
                        tab: "messages",
                        mDateFrom: dateFrom,
                        mDateTo: dateTo,
                        mPage: 1,
                        from: "overview",
                      },
                      { push: true },
                    )
                  }
                  onSelectChapter={(cid) =>
                    updateUrl(
                      { tab: "pages", chapterId: cid, pMaterial: null, pPageNo: null, pPage: 1 },
                      { push: true },
                    )
                  }
                  onDrillPage={(spot) => drillFromPage(spot, "overview")}
                  onDrillQuestion={(spot) => drillFromQuestion(spot, "overview")}
                  onOpenPagesTab={() => updateUrl({ tab: "pages" }, { push: true })}
                  onOpenQuestionsTab={() => updateUrl({ tab: "questions" }, { push: true })}
                />
              )}
            </TabsContent>

            <TabsContent value="pages" className="mt-4">
              {urlState.tab === "pages" && (
                <AssistantPagesTab
                  materials={d.materials ?? []}
                  histogram={d.page_histogram}
                  pageItems={d.page_items}
                  loading={view.loading}
                  materialId={urlState.pMaterial}
                  selectedPageNo={urlState.pPageNo}
                  sort={urlState.pSort}
                  search={urlState.pSearch}
                  page={urlState.pPage}
                  size={pageSize}
                  compositionProps={searchDebounce.compositionProps}
                  onMaterialChange={(next) =>
                    updateUrl({ pMaterial: next, pPageNo: null, pPage: 1 })
                  }
                  onSelectPageNo={(pno) => {
                    if (pno !== null) searchDebounce.flush("");
                    updateUrl((prev) => ({
                      ...prev,
                      pPageNo: pno,
                      pPage: 1,
                      ...(pno !== null ? { pSearch: "" } : {}),
                    }));
                  }}
                  onSortChange={(next) => updateUrl({ pSort: next, pPage: 1 })}
                  onSearchChange={(val) => updateUrl({ pSearch: val, pPageNo: null, pPage: 1 })}
                  onSearchFlush={() => searchDebounce.flush()}
                  onPageChange={(next) => updateUrl({ pPage: next })}
                  onSizeChange={setPageSize}
                  onDrillMessages={(spot) => drillFromPage(spot, "pages")}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                />
              )}
            </TabsContent>

            <TabsContent value="questions" className="mt-4">
              {urlState.tab === "questions" && (
                <AssistantQuestionsTab
                  questionItems={d.question_items}
                  loading={view.loading}
                  sourceFilter={urlState.qSource}
                  sort={urlState.qSort}
                  search={urlState.qSearch}
                  page={urlState.qPage}
                  size={pageSize}
                  compositionProps={searchDebounce.compositionProps}
                  onSourceChange={(next) => updateUrl({ qSource: next, qPage: 1 })}
                  onSortChange={(next) => updateUrl({ qSort: next, qPage: 1 })}
                  onSearchChange={(val) => updateUrl({ qSearch: val, qPage: 1 })}
                  onSearchFlush={() => searchDebounce.flush()}
                  onPageChange={(next) => updateUrl({ qPage: next })}
                  onSizeChange={setPageSize}
                  onDrillMessages={(spot) => drillFromQuestion(spot, "questions")}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                  onOpenMistakeQuestion={onOpenMistakeQuestion}
                />
              )}
            </TabsContent>

            <TabsContent value="students" className="mt-4">
              {urlState.tab === "students" && (
                <AssistantStudentsTab
                  studentItems={d.student_items}
                  buckets={d.buckets ?? []}
                  rosterStudents={summary.roster_students ?? 0}
                  askingStudents={summary.enrolled_asking_students}
                  showClassroomCol={scope.kind !== "room"}
                  loading={view.loading}
                  sort={urlState.sSort}
                  search={urlState.sSearch}
                  page={urlState.sPage}
                  size={pageSize}
                  compositionProps={searchDebounce.compositionProps}
                  onSortChange={(next) => updateUrl({ sSort: next, sPage: 1 })}
                  onSearchChange={(val) => updateUrl({ sSearch: val, sPage: 1 })}
                  onSearchFlush={() => searchDebounce.flush()}
                  onPageChange={(next) => updateUrl({ sPage: next })}
                  onSizeChange={setPageSize}
                  onDrillMessages={(st) => drillFromStudent(st, "students")}
                />
              )}
            </TabsContent>

            <TabsContent value="messages" className="mt-4">
              {urlState.tab === "messages" && (
                <AssistantMessagesTab
                  messagesPage={d.messages}
                  loading={view.loading}
                  resetKey={`${courseId}::${scopeKey}`}
                  search={urlState.mSearch}
                  page={urlState.mPage}
                  size={pageSize}
                  fromTab={urlState.from}
                  studentChip={studentChip}
                  pageChip={pageChip}
                  questionChip={questionChip}
                  questionSource={urlState.mQSource}
                  dateChip={dateChip}
                  compositionProps={searchDebounce.compositionProps}
                  onSearchChange={(val) => updateUrl({ mSearch: val, mPage: 1 })}
                  onSearchFlush={() => searchDebounce.flush()}
                  onPageChange={(next) => updateUrl({ mPage: next })}
                  onSizeChange={setPageSize}
                  onBackToSource={() => {
                    if (urlState.from) {
                      updateUrl({ tab: urlState.from }, { push: true });
                    }
                  }}
                  onClearStudent={() => updateUrl({ mStudent: null, mPage: 1 })}
                  onClearPage={() => updateUrl({ mMaterial: null, mPageNo: null, mPage: 1 })}
                  onClearQuestion={() => updateUrl({ mQuestion: null, mQSource: null, mPage: 1 })}
                  onClearDate={() => updateUrl({ mDateFrom: null, mDateTo: null, mPage: 1 })}
                  onClearAll={() =>
                    updateUrl({
                      mStudent: null,
                      mMaterial: null,
                      mPageNo: null,
                      mQuestion: null,
                      mQSource: null,
                      mDateFrom: null,
                      mDateTo: null,
                      mSearch: "",
                      mPage: 1,
                    })
                  }
                  onClickStudentName={(uid, label) => {
                    setStudentLabels((prev) => ({ ...prev, [uid]: label }));
                    updateUrl({ mStudent: uid, mPage: 1 }, { push: true });
                  }}
                  onOpenCoursewarePage={onOpenCoursewarePage}
                />
              )}
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
