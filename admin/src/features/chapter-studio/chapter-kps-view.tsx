import { useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { ContentDeleteDialog } from "@/components/content-delete-dialog";
import { SelectField } from "@/components/select-field";
import { TableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { ContentActionDialog } from "@/features/content-workspace/action-dialog";
import { CurriculumDialog } from "@/features/content-workspace/curriculum-dialog";
import { pageRanges } from "@/features/content-workspace/graph-layout";
import { KnowledgeExtractDialog } from "@/features/content-workspace/knowledge-extract-dialog";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import { errorMessage } from "@/lib/api";
import {
  courseStudioApi,
  type CodingExerciseUsage,
  type ExerciseDifficulty,
  type KnowledgeChapter,
  type KnowledgePointItem,
} from "@/lib/course-studio-api";
import type { Chapter } from "@/lib/types";

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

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
  onBack: () => void;
  onJumpDeckPage: (materialId: number, pageNo: number) => void;
  onOpenAssessments?: (extra?: Record<string, string>) => void;
  onOpenInbox?: (tab?: "review" | "jobs") => void;
  onReloadKnowledge: () => void;
  onStudioJobSubmitted: () => void;
}

function QuickPointAiDialog({
  courseId,
  chapterId,
  point,
  onClose,
  onSubmitted,
}: {
  courseId: number;
  chapterId: number;
  point: KnowledgePointItem;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [single, setSingle] = useState(2);
  const [multiple, setMultiple] = useState(1);
  const [trueFalse, setTrueFalse] = useState(1);
  const [fillBlank, setFillBlank] = useState(1);
  const [difficulty, setDifficulty] = useState<ExerciseDifficulty>("balanced");
  const [usage, setUsage] = useState<CodingExerciseUsage>("both");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const totalCount = single + multiple + trueFalse + fillBlank;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || totalCount <= 0) return;
    setBusy(true);
    setError("");
    try {
      await courseStudioApi.generateExercises(courseId, chapterId, {
        point_quotas: [
          {
            knowledge_point_id: point.id,
            single,
            multiple,
            true_false: trueFalse,
            fill_blank: fillBlank,
          },
        ],
        difficulty,
        usage,
      });
      toast.add({
        title: `已提交「${cleanGraphLabel(point.title)}」AI 出题（共 ${totalCount} 题）`,
        description: "生成完成后可在题库审核选用。",
        type: "success",
      });
      onSubmitted();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>AI 定向出题</DialogTitle>
          <DialogDescription>
            针对知识点「{cleanGraphLabel(point.title)}」生成客观题草稿，审核通过后可用于练习或测验。
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
          <ErrorNotice message={error} />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="kp-ai-single">单选题</Label>
              <Input
                id="kp-ai-single"
                type="number"
                min={0}
                max={10}
                disabled={busy}
                value={single}
                onChange={(e) => setSingle(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="kp-ai-multiple">多选题</Label>
              <Input
                id="kp-ai-multiple"
                type="number"
                min={0}
                max={10}
                disabled={busy}
                value={multiple}
                onChange={(e) => setMultiple(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="kp-ai-tf">判断题</Label>
              <Input
                id="kp-ai-tf"
                type="number"
                min={0}
                max={10}
                disabled={busy}
                value={trueFalse}
                onChange={(e) => setTrueFalse(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="kp-ai-fill">填空题</Label>
              <Input
                id="kp-ai-fill"
                type="number"
                min={0}
                max={10}
                disabled={busy}
                value={fillBlank}
                onChange={(e) => setFillBlank(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="kp-ai-difficulty">题目难度</Label>
              <SelectField
                id="kp-ai-difficulty"
                value={difficulty}
                disabled={busy}
                onValueChange={(v) => setDifficulty(v as ExerciseDifficulty)}
              >
                <option value="balanced">均衡分布</option>
                <option value="foundational">偏重基础</option>
                <option value="challenging">偏重进阶</option>
              </SelectField>
            </div>
            <div className="space-y-1">
              <Label htmlFor="kp-ai-usage">适用范围</Label>
              <SelectField
                id="kp-ai-usage"
                value={usage}
                disabled={busy}
                onValueChange={(v) => setUsage(v as CodingExerciseUsage)}
              >
                <option value="both">练习与测验通用</option>
                <option value="practice">仅用于练习</option>
                <option value="assessment">仅用于测验</option>
              </SelectField>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              <X /> 取消
            </Button>
            <Button type="submit" disabled={busy || totalCount <= 0}>
              <Sparkles />
              {busy ? "提交中…" : `生成 ${totalCount} 道草稿`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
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
  onBack,
  onJumpDeckPage,
  onOpenAssessments,
  onOpenInbox,
  onReloadKnowledge,
  onStudioJobSubmitted,
}: ChapterKpsViewProps) {
  const [query, setQuery] = useState("");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [onlyZeroQuestions, setOnlyZeroQuestions] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(20);

  const [extractOpen, setExtractOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingPointId, setEditingPointId] = useState<number | null>(null);
  const [deletingPoint, setDeletingPoint] = useState<KnowledgePointItem | null>(null);
  const [aiPoint, setAiPoint] = useState<KnowledgePointItem | null>(null);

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
      aria-label={`第 ${chapterNumber} 章知识点管理`}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
    >
      {/* Full-width top header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onBack}>
            <ArrowLeft /> 返回本章
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold">
                第 {chapterNumber} 章 · 知识点管理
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
            <p className="truncate text-xs text-muted-foreground">{chapter.title}</p>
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

      {/* Main filter & table card */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden py-0">
        {/* Filter toolbar */}
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b px-4 py-3">
          <div className="relative min-w-52 flex-1 max-w-sm">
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

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border bg-muted/25 px-3 py-1.5 text-xs font-medium select-none">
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

        {/* Scrollable table body */}
        <CardContent className="min-h-0 flex-1 overflow-y-auto px-0 [scrollbar-width:thin]">
          {loading && points.length === 0 ? (
            <div className="p-4">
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
                    <Button type="button" size="sm" variant="outline" onClick={() => setExtractOpen(true)}>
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
                                  <FileText className="size-3 shrink-0 opacity-75" aria-hidden="true" />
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
                            onClick={() => setAiPoint(pt)}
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
        </CardContent>

        {/* Pagination footer (10 / 20 / 50 per page) */}
        {filteredPoints.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-muted/15 px-4 py-2.5 text-xs text-muted-foreground">
            <span className="tabular-nums">
              第 {(safePage - 1) * pageSize + 1}–
              {Math.min(safePage * pageSize, filteredPoints.length)} 条，共 {filteredPoints.length}{" "}
              条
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
      </Card>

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

      {/* Edit KP Dialog via ContentActionDialog (reads full Point content safely) */}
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

      {/* Quick per-KP AI Exercise Generate Dialog */}
      {aiPoint && (
        <QuickPointAiDialog
          courseId={courseId}
          chapterId={chapter.id}
          point={aiPoint}
          onClose={() => setAiPoint(null)}
          onSubmitted={onStudioJobSubmitted}
        />
      )}
    </section>
  );
}
