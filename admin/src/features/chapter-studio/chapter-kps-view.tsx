import { useAuthoringFlow } from "@/features/assessments/authoring-flow";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  Network,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { ContentDeleteDialog } from "@/components/content-delete-dialog";
import { SelectField } from "@/components/select-field";
import { TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AiGenerateDialog } from "@/features/assessments/ai-generate-dialog";
import { ContentActionDialog } from "@/features/content-workspace/action-dialog";
import { CurriculumDialog } from "@/features/content-workspace/curriculum-dialog";
import { pageRanges } from "@/features/content-workspace/graph-layout";
import { KnowledgeExtractDialog } from "@/features/content-workspace/knowledge-extract-dialog";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import type {
  KnowledgeChapter,
  KnowledgePointItem,
} from "@/lib/course-studio-api";
import type { Chapter } from "@/lib/types";
import { DEFAULT_PAGE_SIZE } from "@/lib/pagination";
import { formatChapterLabel, hasChapterPrefix } from "./chapter-title";

const PAGE_SIZE_OPTIONS = [10, 20, DEFAULT_PAGE_SIZE, 50] as const;

export interface ChapterKpsViewProps {
  courseId: number;
  chapter: Chapter;
  chapterNumber: number;
  chapters: Chapter[];
  knowledgeChapters: KnowledgeChapter[];
  points: KnowledgePointItem[];
  loading: boolean;
  error: string;
  extracting: boolean;
  initialOnlyZero?: boolean;
  onBack: () => void;
  onOpenFullGraph?: () => void;
  onJumpDeckPage: (materialId: number, pageNo: number) => void;
  onOpenAssessments?: (extra?: Record<string, string>) => void;
  onOpenInbox?: (tab?: "review" | "jobs") => void;
  onReloadKnowledge: () => void;
  onStudioJobSubmitted: () => void;
}

export function ChapterKpsView({
  courseId,
  chapter,
  chapterNumber,
  chapters,
  knowledgeChapters,
  points,
  loading,
  error,
  extracting,
  initialOnlyZero = false,
  onBack,
  onOpenFullGraph,
  onJumpDeckPage,
  onOpenAssessments,
  onOpenInbox,
  onReloadKnowledge,
  onStudioJobSubmitted,
}: ChapterKpsViewProps) {
  const [query, setQuery] = useState("");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [onlyZeroQuestions, setOnlyZeroQuestions] = useState(initialOnlyZero);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [extractOpen, setExtractOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingPointId, setEditingPointId] = useState<number | null>(null);
  const [deletingPoint, setDeletingPoint] = useState<KnowledgePointItem | null>(null);
  const flow = useAuthoringFlow();
  const [aiPoint, setAiPoint] = useState<KnowledgePointItem | null>(null);

  useEffect(() => {
    setOnlyZeroQuestions(initialOnlyZero);
    setPage(1);
  }, [initialOnlyZero, chapter.id]);

  const sectionOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    let hasEmpty = false;
    for (const pt of points) {
      const cleaned = pt.section ? cleanGraphLabel(pt.section) : "";
      if (!cleaned) {
        hasEmpty = true;
      } else if (!seen.has(cleaned)) {
        seen.add(cleaned);
        list.push(cleaned);
      }
    }
    return { list, hasEmpty };
  }, [points]);

  const zeroQuestionCount = useMemo(
    () => points.filter((pt) => pt.question_count === 0).length,
    [points],
  );

  const filteredPoints = useMemo(() => {
    const term = query.trim().toLowerCase();
    return points.filter((pt) => {
      if (onlyZeroQuestions && pt.question_count > 0) return false;
      const cleanedSection = pt.section ? cleanGraphLabel(pt.section) : "";
      if (sectionFilter === "__none__" && cleanedSection !== "") return false;
      if (
        sectionFilter !== "all" &&
        sectionFilter !== "__none__" &&
        cleanedSection !== sectionFilter
      ) {
        return false;
      }
      if (!term) return true;
      return (
        pt.title.toLowerCase().includes(term) ||
        pt.section.toLowerCase().includes(term) ||
        pt.brief.toLowerCase().includes(term)
      );
    });
  }, [points, query, sectionFilter, onlyZeroQuestions]);

  const totalPages = Math.max(1, Math.ceil(filteredPoints.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedPoints = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredPoints.slice(start, start + pageSize);
  }, [filteredPoints, safePage, pageSize]);

  const isFiltered =
    query.trim().length > 0 || sectionFilter !== "all" || onlyZeroQuestions;

  function resetFilters() {
    setQuery("");
    setSectionFilter("all");
    setOnlyZeroQuestions(false);
    setPage(1);
  }

  return (
    <section
      aria-label={`${formatChapterLabel(chapter.title, chapterNumber)} 知识点管理`}
      className="mx-auto flex min-h-0 w-full max-w-[1280px] flex-1 flex-col gap-4"
    >
      {/* Borderless top header matching chapter planning canvas */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <Button type="button" size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft /> 返回本章
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-lg font-bold tracking-tight text-foreground">
                {hasChapterPrefix(chapter.title)
                  ? `${chapter.title} · 知识点管理`
                  : `第 ${chapterNumber} 章 · 知识点管理`}
              </h2>
              <Badge variant="secondary" className="tabular-nums">
                {points.length} 个知识点
              </Badge>
              {zeroQuestionCount > 0 && (
                <Badge variant="warning" className="tabular-nums">
                  {zeroQuestionCount} 个暂无题
                </Badge>
              )}
            </div>
            {!hasChapterPrefix(chapter.title) && (
              <p className="truncate text-xs text-muted-foreground">{chapter.title}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {extracting && onOpenInbox && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onOpenInbox("jobs")}
            >
              <Sparkles className="animate-pulse" /> 查看任务进度
            </Button>
          )}
          {onOpenFullGraph && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenFullGraph}
            >
              <Network /> 全课知识图谱
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={extracting}
            onClick={() => setExtractOpen(true)}
          >
            <Sparkles /> {extracting ? "抽取进行中…" : "AI 抽取知识点"}
          </Button>
          <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus /> 新增知识点
          </Button>
        </div>
      </header>

      <ErrorNotice message={error} />

      {/* Borderless filter toolbar above the table */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5">
        <div className="relative min-w-52 max-w-sm flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="搜索知识点"
            placeholder="搜索知识点名称、小节或简介…"
            className="pl-8"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>

        <SelectField
          aria-label="按小节筛选"
          value={sectionFilter}
          onValueChange={(value) => {
            setSectionFilter(value);
            setPage(1);
          }}
          className="w-44"
        >
          <option value="all">全部小节</option>
          {sectionOptions.list.map((sec) => (
            <option key={sec} value={sec}>
              {sec}
            </option>
          ))}
          {sectionOptions.hasEmpty && <option value="__none__">未分小节</option>}
        </SelectField>

        <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border bg-background px-3 text-xs font-medium select-none">
          <Switch
            size="sm"
            checked={onlyZeroQuestions}
            onCheckedChange={(checked) => {
              setOnlyZeroQuestions(Boolean(checked));
              setPage(1);
            }}
          />
          <span>仅看暂无可用题</span>
          {zeroQuestionCount > 0 && (
            <span className="text-muted-foreground tabular-nums">({zeroQuestionCount})</span>
          )}
        </label>

        {isFiltered && (
          <Button type="button" size="xs" variant="ghost" onClick={resetFilters}>
            <RotateCcw /> 重置筛选
          </Button>
        )}
      </div>

      {/* Single rounded table container with aligned pagination footer */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
        {/* Scrollable table body */}
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
          {loading && points.length === 0 ? (
            <div className="p-5">
              <TableSkeleton rows={6} />
            </div>
          ) : filteredPoints.length === 0 ? (
            <div className="p-8">
              <Empty
                title={isFiltered ? "没有匹配的知识点" : "本章还没有知识点"}
                description={
                  isFiltered
                    ? "调整搜索词或筛选条件后再试。"
                    : "可点击右上角「AI 抽取知识点」从本章课件自动梳理，或手动新增知识点。"
                }
              >
                {isFiltered ? (
                  <Button type="button" size="sm" variant="outline" onClick={resetFilters}>
                    <RotateCcw /> 重置筛选
                  </Button>
                ) : (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setExtractOpen(true)}
                    >
                      <Sparkles /> AI 抽取知识点
                    </Button>
                    <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
                      <Plus /> 新增知识点
                    </Button>
                  </div>
                )}
              </Empty>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[30%]">知识点</TableHead>
                  <TableHead className="w-[14%]">所属小节</TableHead>
                  <TableHead className="w-[24%]">课件出处</TableHead>
                  <TableHead className="w-[10%]">题库覆盖</TableHead>
                  <TableHead className="w-[22%] text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedPoints.map((pt) => {
                  const bankUrl = `/teacher/assessments?course=${courseId}&tab=bank&point=${pt.id}&pointName=${encodeURIComponent(pt.title)}&chapter=${chapter.id}`;
                  return (
                    <TableRow key={pt.id}>
                      <TableCell className="whitespace-normal break-words align-top">
                        <p className="font-medium leading-snug text-foreground">
                          {cleanGraphLabel(pt.title)}
                        </p>
                        {pt.brief && (
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                            {pt.brief}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-normal break-words align-top text-xs text-muted-foreground">
                        {pt.section ? cleanGraphLabel(pt.section) : "—"}
                      </TableCell>
                      <TableCell className="whitespace-normal break-words align-top">
                        {pt.sources.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {pt.sources.map((src) => {
                              const firstPage =
                                src.pages.length > 0 ? Math.min(...src.pages) : 1;
                              return (
                                <button
                                  key={`${pt.id}-${src.material_id}`}
                                  type="button"
                                  onClick={() => onJumpDeckPage(src.material_id, firstPage)}
                                  title={`跳转到「${src.material_title}」第 ${firstPage} 页`}
                                  className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted/35 px-2 py-0.5 text-left text-xs text-foreground/90 transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary"
                                >
                                  <FileText
                                    className="size-3 shrink-0 opacity-75"
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{src.material_title}</span>
                                  {src.pages.length > 0 && (
                                    <span className="shrink-0 text-muted-foreground tabular-nums">
                                      P{pageRanges(src.pages)}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <Badge
                          variant={pt.question_count === 0 ? "warning" : "secondary"}
                          className="tabular-nums"
                        >
                          {pt.question_count} 题
                        </Badge>
                      </TableCell>
                      <TableCell className="align-top text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => flow ? flow.launch("kp", pt.id, { chapterId: chapter.id }) : setAiPoint(pt)}
                          >
                            <Sparkles /> AI 出题
                          </Button>
                          {onOpenAssessments ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={() =>
                                onOpenAssessments({
                                  tab: "bank",
                                  point: String(pt.id),
                                  pointName: pt.title,
                                  chapter: String(chapter.id),
                                })
                              }
                            >
                              <BookOpen /> 查看题库
                            </Button>
                          ) : (
                            <ButtonLink size="xs" variant="ghost" href={bankUrl}>
                              <BookOpen /> 查看题库
                            </ButtonLink>
                          )}
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`编辑${pt.title}`}
                            onClick={() => setEditingPointId(pt.id)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`删除${pt.title}`}
                            onClick={() => setDeletingPoint(pt)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </div>

        {/* Pagination footer */}
        {filteredPoints.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-muted/15 px-5 py-2.5 text-xs text-muted-foreground">
            <span className="tabular-nums">
              第 {(safePage - 1) * pageSize + 1}–
              {Math.min(safePage * pageSize, filteredPoints.length)} 条，共{" "}
              {filteredPoints.length} 条
            </span>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span>每页</span>
                <SelectField
                  aria-label="每页知识点条数"
                  value={pageSize}
                  onValueChange={(value) => {
                    setPageSize(Number(value));
                    setPage(1);
                  }}
                  className="h-7 w-18 text-xs"
                >
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </SelectField>
                <span>条</span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label="上一页"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft />
                </Button>
                <span className="min-w-12 text-center tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  aria-label="下一页"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* AI Extract Knowledge Dialog */}
      <KnowledgeExtractDialog
        open={extractOpen}
        courseId={courseId}
        chapters={knowledgeChapters}
        initialChapterId={chapter.id}
        onOpenChange={setExtractOpen}
        onSubmitted={() => {
          onStudioJobSubmitted();
          onReloadKnowledge();
        }}
      />

      {/* Add KP Dialog */}
      {createOpen && (
        <CurriculumDialog
          courseId={courseId}
          tab="points"
          chapters={chapters}
          editing={null}
          chapterId={chapter.id}
          onClose={(saved) => {
            setCreateOpen(false);
            if (saved) onReloadKnowledge();
          }}
        />
      )}

      {/* Edit KP Dialog via ContentActionDialog */}
      {editingPointId !== null && (
        <ContentActionDialog
          courseId={courseId}
          action={{ kind: "point", mode: "edit", id: editingPointId }}
          onClose={(saved) => {
            setEditingPointId(null);
            if (saved) onReloadKnowledge();
          }}
        />
      )}

      {/* Cascade Delete KP Dialog */}
      {deletingPoint && (
        <ContentDeleteDialog
          courseId={courseId}
          targets={[{ kind: "knowledge_point", id: String(deletingPoint.id) }]}
          onClose={() => setDeletingPoint(null)}
          onDone={() => {
            setDeletingPoint(null);
            onReloadKnowledge();
          }}
        />
      )}

      {/* Original Full AiGenerateDialog pre-scoped to chapter + KP */}
      <AiGenerateDialog
        open={Boolean(aiPoint)}
        courseId={courseId}
        initialChapterId={chapter.id}
        initialKnowledgePointIds={aiPoint ? [aiPoint.id] : undefined}
        onOpenChange={(next) => {
          if (!next) setAiPoint(null);
        }}
        onSubmitted={() => {
          onStudioJobSubmitted();
          onReloadKnowledge();
        }}
      />
    </section>
  );
}
