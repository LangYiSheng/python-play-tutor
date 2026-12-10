import { useMemo, useState, type DragEvent } from "react";
import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CirclePause,
  Clock3,
  FileText,
  Film,
  FolderOpen,
  FolderUp,
  Lock,
  LockOpen,
  Network,
  PanelLeftClose,
  Plus,
  Presentation,
  Upload,
} from "lucide-react";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isStarCoursewareKind } from "@/features/activities/chapter-progression-card";
import { filterUploadableCourseFiles } from "@/features/courseware/drop-import-overlay";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import type { CourseStudioJob, CourseVideoItem } from "@/lib/course-studio-api";
import type { Chapter, Classroom, Material } from "@/lib/types";
import {
  getDeckVideoStatus,
  type ChapterPrepSummary,
} from "./chapter-prep-summary";
import { formatChapterLabel, hasChapterPrefix } from "./chapter-title";
import type { ChapterStudioView } from "./chapter-studio-page";

const RELEASE_META = {
  published: {
    icon: LockOpen,
    label: "已开放",
    className: "text-emerald-600 dark:text-emerald-400",
  },
  scheduled: {
    icon: Clock3,
    label: "定时开放",
    className: "text-blue-600 dark:text-blue-400",
  },
  paused: {
    icon: CirclePause,
    label: "已暂停",
    className: "text-amber-600 dark:text-amber-400",
  },
  unpublished: {
    icon: Lock,
    label: "未开放",
    className: "text-muted-foreground/75",
  },
} as const;

export interface ChapterNavRailProps {
  chapters: Chapter[];
  materials: Material[];
  activeView: ChapterStudioView;
  selectedChapterId: number | null;
  selectedMaterialId: number | null;
  activeClassrooms: Classroom[];
  refClassroomId: number | null;
  onSelectRefClassroom: (classroomId: number) => void;
  prepByChapterId: Map<number, ChapterPrepSummary>;
  videosByMaterialId?: Map<number, CourseVideoItem>;
  liveVideoJobsByMaterialId?: Map<number, CourseStudioJob>;
  totalKnowledgePoints: number;
  attentionVideosCount: number;
  unassignedCount: number;
  releaseByChapter?: Map<number, ChapterRelease> | null;
  releaseClassroomName?: string | null;
  reorderingChapter?: boolean;
  onSelectChapter: (chapterId: number) => void;
  onSelectDeck: (material: Material, chapterId: number) => void;
  onSelectView: (view: "graph" | "videos" | "unassigned") => void;
  onAddChapter: () => void;
  onBatchImport?: () => void;
  onMoveChapter: (chapter: Chapter, direction: -1 | 1) => void;
  onUploadToChapter: (chapterId: number) => void;
  onOpenRelease: (chapterId: number) => void;
  onDropFilesToChapter: (chapter: Chapter, files: File[]) => void;
  onCollapse: () => void;
}

function hasDraggedFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

function deckNeedsAttention(
  mat: Material,
  videoItem: CourseVideoItem | undefined,
  liveJob: CourseStudioJob | null | undefined,
): boolean {
  if (mat.status !== "ready") return true;
  if (videoItem && videoItem.total_pages > 0 && videoItem.accepted_pages < videoItem.total_pages) {
    return true;
  }
  const vs = getDeckVideoStatus(videoItem, liveJob);
  return vs.state === "stale" || vs.state === "failed";
}

export function ChapterNavRail({
  chapters,
  materials,
  activeView,
  selectedChapterId,
  selectedMaterialId,
  activeClassrooms,
  refClassroomId,
  onSelectRefClassroom,
  prepByChapterId,
  videosByMaterialId,
  liveVideoJobsByMaterialId,
  totalKnowledgePoints,
  attentionVideosCount,
  unassignedCount,
  releaseByChapter,
  releaseClassroomName,
  reorderingChapter = false,
  onSelectChapter,
  onSelectDeck,
  onSelectView,
  onAddChapter,
  onBatchImport,
  onMoveChapter,
  onUploadToChapter,
  onOpenRelease,
  onDropFilesToChapter,
  onCollapse,
}: ChapterNavRailProps) {
  const [dragOverChapterId, setDragOverChapterId] = useState<number | null>(null);

  const decksByChapterId = useMemo(() => {
    const map = new Map<number, Material[]>();
    for (const mat of materials) {
      if (!isStarCoursewareKind(mat.kind)) continue;
      for (const cid of mat.chapter_ids ?? []) {
        const list = map.get(cid);
        if (list) list.push(mat);
        else map.set(cid, [mat]);
      }
    }
    return map;
  }, [materials]);

  const isChapterSectionView = activeView === "chapter" || activeView === "kps";

  return (
    <aside
      aria-label="章节目录"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-none border-0 border-b bg-muted/15 lg:border-r lg:border-b-0"
    >
      {/* Top header */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b py-2.5 pl-3 pr-3.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate text-sm font-semibold">章节目录</span>
          <span className="text-xs text-muted-foreground tabular-nums">{chapters.length}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" onClick={onAddChapter}>
            <Plus /> 新章
          </Button>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="mr-0.5"
                  aria-label="收起章节目录"
                  onClick={onCollapse}
                />
              }
            >
              <PanelLeftClose />
            </TooltipTrigger>
            <TooltipContent>收起目录（快捷键 [）</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Prominent batch import entry (auto-detect & create chapters) */}
      {onBatchImport && (
        <div className="shrink-0 border-b px-2.5 py-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 w-full justify-start gap-2 bg-background text-xs font-medium shadow-none hover:border-primary/40 hover:bg-accent/50"
            title="一次选多个 PPT/PDF，自动识别章节并入库"
            onClick={onBatchImport}
          >
            <FolderUp className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">批量导入课件</span>
            <span className="ml-auto shrink-0 text-[10px] font-normal text-muted-foreground">
              自动分章
            </span>
          </Button>
        </div>
      )}

      {/* Reference classroom selector */}
      <div className="shrink-0 border-b px-2.5 py-1.5">
        {activeClassrooms.length > 0 ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0 font-medium">开放按</span>
            <SelectField
              aria-label="按班级显示开放状态"
              value={refClassroomId ?? activeClassrooms[0].id}
              onValueChange={(value) => {
                const parsed = Number(value);
                if (Number.isFinite(parsed) && parsed > 0) {
                  onSelectRefClassroom(parsed);
                }
              }}
              className="h-7 min-w-0 flex-1 bg-background text-xs"
            >
              {activeClassrooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                </option>
              ))}
            </SelectField>
          </label>
        ) : (
          <p className="py-0.5 text-[11px] text-muted-foreground">
            尚未建班，暂不显示开放状态
          </p>
        )}
      </div>

      {/* Scrollable chapter list */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-10 [scrollbar-width:thin]">
        {chapters.length === 0 ? (
          <div className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
            还没有章节，可点上方「批量导入课件」自动分章，或点「新章」手动创建。
          </div>
        ) : (
          <ul className="space-y-1">
            {chapters.map((chapter, idx) => {
              const isSelected = isChapterSectionView && selectedChapterId === chapter.id;
              const decks = decksByChapterId.get(chapter.id) ?? [];
              const prep = prepByChapterId.get(chapter.id);
              const percent = prep?.percent ?? 0;
              const todoCount = prep?.todoCount ?? 0;
              const practiceCount = prep?.practiceCount ?? 0;
              const assessmentCount = prep?.assessmentCount ?? 0;

              const releaseState = releaseByChapter
                ? chapterReleaseState(releaseByChapter.get(chapter.id))
                : null;
              const releaseMeta = releaseState ? RELEASE_META[releaseState] : null;
              const ReleaseIcon = releaseMeta?.icon;
              const isDragTarget = dragOverChapterId === chapter.id;
              const chapterNo = chapter.order_index ?? idx + 1;

              return (
                <li key={chapter.id}>
                  <div
                    onClick={() => onSelectChapter(chapter.id)}
                    onDragOver={(e) => {
                      if (!hasDraggedFiles(e)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = "copy";
                      if (dragOverChapterId !== chapter.id) {
                        setDragOverChapterId(chapter.id);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!hasDraggedFiles(e)) return;
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                      if (dragOverChapterId === chapter.id) {
                        setDragOverChapterId(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!hasDraggedFiles(e)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverChapterId(null);
                      const dropped = Array.from(e.dataTransfer.files);
                      if (dropped.length === 0) return;
                      const { allowed } = filterUploadableCourseFiles(dropped);
                      if (allowed.length > 0) {
                        onDropFilesToChapter(chapter, allowed);
                      }
                    }}
                    className={cn(
                      "cursor-pointer rounded-lg border p-2 transition-colors",
                      isSelected
                        ? "border-transparent bg-accent text-accent-foreground"
                        : "border-transparent hover:bg-muted/60",
                      isDragTarget &&
                        "border-dashed border-primary bg-primary/10 ring-1 ring-primary/30",
                    )}
                  >
                    {/* Top row: chapter title + clickable release icon */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-current={isSelected ? "page" : undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectChapter(chapter.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {!hasChapterPrefix(chapter.title) && (
                          <span
                            className={cn(
                              "inline-flex size-4.5 shrink-0 items-center justify-center rounded text-[10px] font-semibold tabular-nums",
                              isSelected
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground",
                            )}
                          >
                            {chapterNo}
                          </span>
                        )}
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate text-[13px]",
                            isSelected ? "font-semibold" : "font-medium",
                          )}
                          title={formatChapterLabel(chapter.title, chapterNo)}
                        >
                          {chapter.title}
                        </span>
                      </button>

                      {releaseMeta && ReleaseIcon && (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                size="icon-xs"
                                variant="ghost"
                                className={cn("size-6 shrink-0", releaseMeta.className)}
                                aria-label={`${releaseClassroomName ?? "当前班"}「${chapter.title}」：${releaseMeta.label}，点击调整`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenRelease(chapter.id);
                                }}
                              />
                            }
                          >
                            <ReleaseIcon className="size-3.5" aria-hidden="true" />
                          </TooltipTrigger>
                          <TooltipContent>
                            {releaseClassroomName
                              ? `${releaseClassroomName}：${releaseMeta.label}，点击调整`
                              : `${releaseMeta.label}，点击调整`}
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </div>

                    {/* Mini progress bar + % */}
                    <div className="mt-1.5 flex w-full items-center gap-2 text-left">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-200",
                            percent === 100
                              ? "bg-emerald-600 dark:bg-emerald-500"
                              : "bg-primary/80",
                          )}
                          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-[10px] font-medium text-muted-foreground tabular-nums">
                        {percent}%
                      </span>
                    </div>

                    {/* Meta row */}
                    <div className="mt-1 flex w-full items-center justify-between gap-1 text-[11px] text-muted-foreground tabular-nums">
                      <span className="truncate">
                        课件 {decks.length} · 练习 {practiceCount} · 测验 {assessmentCount}
                      </span>
                      {todoCount > 0 ? (
                        <span className="shrink-0 font-medium text-amber-600 dark:text-amber-400">
                          {todoCount} 待办
                        </span>
                      ) : (
                        <span className="shrink-0 font-medium text-emerald-600 dark:text-emerald-400">
                          已就绪
                        </span>
                      )}
                    </div>

                    {/* Selected chapter expanded zone */}
                    {isSelected && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2 cursor-default space-y-1.5 border-t border-border/70 pt-2"
                      >
                        {decks.length >= 2 && (
                          <ul className="space-y-0.5">
                            {decks.map((mat) => {
                              const deckActive = selectedMaterialId === mat.id;
                              const isPpt = mat.kind.trim().toLowerCase() === "presentation";
                              const warn = deckNeedsAttention(
                                mat,
                                videosByMaterialId?.get(mat.id),
                                liveVideoJobsByMaterialId?.get(mat.id),
                              );
                              return (
                                <li key={mat.id}>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onSelectDeck(mat, chapter.id);
                                    }}
                                    title={`进入课件工作台：${mat.title}`}
                                    className={cn(
                                      "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                      deckActive
                                        ? "bg-primary/10 font-medium text-primary"
                                        : "text-foreground/85 hover:bg-background/80",
                                    )}
                                  >
                                    {isPpt ? (
                                      <Presentation
                                        className="size-3.5 shrink-0 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <FileText
                                        className="size-3.5 shrink-0 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="min-w-0 flex-1 truncate">{mat.title}</span>
                                    <span
                                      className={cn(
                                        "size-1.5 shrink-0 rounded-full",
                                        warn
                                          ? "bg-amber-500"
                                          : "bg-emerald-500",
                                      )}
                                      aria-label={warn ? "待处理" : "已就绪"}
                                    />
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {/* Bottom tool row */}
                        <div className="flex items-center gap-1">
                          {decks.length === 1 && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="h-6 px-1.5 text-[11px]"
                              title={`打开本章课件工作台：${decks[0].title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectDeck(decks[0], chapter.id);
                              }}
                            >
                              <BookOpen className="size-3" /> 编辑课件
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="h-6 px-1.5 text-[11px]"
                            title="上传资料到本章"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUploadToChapter(chapter.id);
                            }}
                          >
                            <Upload className="size-3" /> 上传
                          </Button>
                          <span className="flex-1" />
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            className="size-6"
                            disabled={idx === 0 || reorderingChapter}
                            aria-label={`上移章节：${chapter.title}`}
                            title="上移一章"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveChapter(chapter, -1);
                            }}
                          >
                            <ArrowUp className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            className="size-6"
                            disabled={idx === chapters.length - 1 || reorderingChapter}
                            aria-label={`下移章节：${chapter.title}`}
                            title="下移一章"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMoveChapter(chapter, 1);
                            }}
                          >
                            <ArrowDown className="size-3" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Drop hint */}
      <div className="shrink-0 border-t px-3 py-1.5 text-center text-[11px] text-muted-foreground">
        支持将课件直接拖至对应章节上传
      </div>

      {/* Bottom fixed 「全课资源」 section */}
      <div className="shrink-0 space-y-1 border-t bg-muted/20 p-2">
        <p className="px-2 pt-0.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
          全课资源
        </p>
        <button
          type="button"
          aria-current={activeView === "graph" ? "page" : undefined}
          onClick={() => onSelectView("graph")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            activeView === "graph"
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/70",
          )}
        >
          <Network className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">全课知识图谱</span>
          <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
            {totalKnowledgePoints}
          </Badge>
        </button>

        <button
          type="button"
          aria-current={activeView === "videos" ? "page" : undefined}
          onClick={() => onSelectView("videos")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            activeView === "videos"
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/70",
          )}
        >
          <Film className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">视频管理</span>
          {attentionVideosCount > 0 && (
            <Badge variant="warning" className="h-4.5 px-1.5 text-[10px] tabular-nums">
              {attentionVideosCount} 待处理
            </Badge>
          )}
        </button>

        <button
          type="button"
          aria-current={activeView === "unassigned" ? "page" : undefined}
          onClick={() => onSelectView("unassigned")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            activeView === "unassigned"
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/70",
          )}
        >
          <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">未归类资料</span>
          <Badge
            variant={unassignedCount > 0 ? "warning" : "secondary"}
            className="h-4.5 px-1.5 text-[10px] tabular-nums"
          >
            {unassignedCount}
          </Badge>
        </button>
      </div>
    </aside>
  );
}
