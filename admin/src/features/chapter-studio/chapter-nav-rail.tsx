import { useMemo, useState, type DragEvent } from "react";
import { cn } from "cn";
import {
  BookOpen,
  CirclePause,
  Clock3,
  FileText,
  Film,
  FolderOpen,
  Lock,
  LockOpen,
  Map as MapIcon,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  Pencil,
  Plus,
  Presentation,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isStarCoursewareKind } from "@/features/activities/chapter-progression-card";
import { filterUploadableCourseFiles } from "@/features/courseware/drop-import-overlay";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import { materialStatusLabel } from "@/lib/material-kind";
import type { Chapter, Material } from "@/lib/types";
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
    className: "text-muted-foreground/70",
  },
} as const;

export interface ChapterNavRailProps {
  chapters: Chapter[];
  materials: Material[];
  activeView: ChapterStudioView;
  selectedChapterId: number | null;
  selectedMaterialId: number | null;
  unassignedCount: number;
  releaseByChapter?: Map<number, ChapterRelease> | null;
  releaseClassroomName?: string | null;
  onSelectChapter: (chapterId: number) => void;
  onSelectDeck: (material: Material, chapterId: number) => void;
  onSelectView: (view: "graph" | "videos" | "unassigned") => void;
  onAddChapter: () => void;
  onEditChapter: (chapter: Chapter) => void;
  onOpenChapterMap: (chapter: Chapter) => void;
  onDeleteChapter: (chapter: Chapter) => void;
  onDropFilesToChapter: (chapter: Chapter, files: File[]) => void;
  onCollapse: () => void;
}

function hasDraggedFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

export function ChapterNavRail({
  chapters,
  materials,
  activeView,
  selectedChapterId,
  selectedMaterialId,
  unassignedCount,
  releaseByChapter,
  releaseClassroomName,
  onSelectChapter,
  onSelectDeck,
  onSelectView,
  onAddChapter,
  onEditChapter,
  onOpenChapterMap,
  onDeleteChapter,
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
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-card"
    >
      {/* Top header */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate text-sm font-semibold">章节目录</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" size="xs" variant="outline" onClick={onAddChapter}>
            <Plus /> 新建章
          </Button>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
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

      {/* Scrollable chapter list — strictly bounded to left rail height */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [scrollbar-width:thin]">
        {chapters.length === 0 ? (
          <div className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
            还没有章节，点击上方「新建章」开始备课。
          </div>
        ) : (
          <ul className="space-y-1">
            {chapters.map((chapter, idx) => {
              const isSelected = isChapterSectionView && selectedChapterId === chapter.id;
              const decks = decksByChapterId.get(chapter.id) ?? [];
              const releaseState = releaseByChapter
                ? chapterReleaseState(releaseByChapter.get(chapter.id))
                : null;
              const releaseMeta = releaseState ? RELEASE_META[releaseState] : null;
              const ReleaseIcon = releaseMeta?.icon;
              const isDragTarget = dragOverChapterId === chapter.id;
              const chapterNo = chapter.order_index ?? idx + 1;

              return (
                <li key={chapter.id} className="space-y-0.5">
                  <div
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
                      "group flex items-center gap-1 rounded-lg border border-transparent px-1.5 py-1 transition-colors",
                      isSelected
                        ? "bg-accent text-accent-foreground"
                        : "hover:bg-muted/70",
                      isDragTarget &&
                        "border-dashed border-primary bg-primary/10 ring-1 ring-primary/30",
                    )}
                  >
                    <button
                      type="button"
                      aria-current={isSelected ? "page" : undefined}
                      onClick={() => onSelectChapter(chapter.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        className={cn(
                          "inline-flex size-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold tabular-nums",
                          isSelected
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {chapterNo}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate",
                          isSelected ? "font-semibold" : "font-medium",
                        )}
                        title={chapter.title}
                      >
                        {chapter.title}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {decks.length > 0 && (
                        <span
                          className="rounded bg-muted/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums"
                          title={`共 ${decks.length} 份课件`}
                        >
                          {decks.length}
                        </span>
                      )}
                      {releaseMeta && ReleaseIcon && (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span
                                className={cn(
                                  "inline-flex size-5 items-center justify-center",
                                  releaseMeta.className,
                                )}
                                aria-label={releaseMeta.label}
                              />
                            }
                          >
                            <ReleaseIcon className="size-3.5" aria-hidden="true" />
                          </TooltipTrigger>
                          <TooltipContent>
                            {releaseClassroomName
                              ? `${releaseClassroomName}：${releaseMeta.label}`
                              : releaseMeta.label}
                          </TooltipContent>
                        </Tooltip>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              className="opacity-70 transition-opacity hover:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                              aria-label={`更多操作：${chapter.title}`}
                              onClick={(e) => e.stopPropagation()}
                            />
                          }
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-36">
                          <DropdownMenuItem onClick={() => onEditChapter(chapter)}>
                            <Pencil /> 编辑章名
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => onOpenChapterMap(chapter)}>
                            <MapIcon /> 章节地图
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => onDeleteChapter(chapter)}
                          >
                            <Trash2 /> 删除章节
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  {/* Expanded deck list under selected chapter — clean material.title, NO fake numbering */}
                  {isSelected && decks.length > 0 && (
                    <ul className="ml-4 space-y-0.5 border-l border-border/80 pl-2 pt-0.5 pb-1">
                      {decks.map((mat) => {
                        const deckActive = selectedMaterialId === mat.id;
                        const isPpt = mat.kind.trim().toLowerCase() === "presentation";
                        return (
                          <li key={mat.id}>
                            <button
                              type="button"
                              onClick={() => onSelectDeck(mat, chapter.id)}
                              title={mat.title}
                              className={cn(
                                "flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                deckActive
                                  ? "bg-primary/10 font-medium text-primary"
                                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                              )}
                            >
                              {isPpt ? (
                                <Presentation className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                              ) : (
                                <FileText className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                              )}
                              <span className="min-w-0 flex-1 truncate">{mat.title}</span>
                              {mat.status !== "ready" && (
                                <Badge
                                  variant={
                                    mat.status === "failed" || mat.status === "missing"
                                      ? "destructive"
                                      : "secondary"
                                  }
                                  className="h-4 shrink-0 px-1 text-[10px]"
                                >
                                  {materialStatusLabel(mat.status)}
                                </Badge>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Bottom fixed 「全课资源」 section */}
      <Separator />
      <div className="shrink-0 space-y-1 bg-muted/20 p-2">
        <p className="px-2 pt-0.5 pb-1 text-[11px] font-medium text-muted-foreground">
          全课资源
        </p>
        <button
          type="button"
          aria-current={activeView === "graph" ? "page" : undefined}
          onClick={() => onSelectView("graph")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            activeView === "graph"
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/70",
          )}
        >
          <Network className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">知识图谱</span>
        </button>

        <button
          type="button"
          aria-current={activeView === "videos" ? "page" : undefined}
          onClick={() => onSelectView("videos")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            activeView === "videos"
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/70",
          )}
        >
          <Film className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">课程视频管理</span>
        </button>

        <button
          type="button"
          aria-current={activeView === "unassigned" ? "page" : undefined}
          onClick={() => onSelectView("unassigned")}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            activeView === "unassigned"
              ? "bg-accent font-semibold text-accent-foreground"
              : "text-foreground/85 hover:bg-muted/70",
          )}
        >
          <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">未归类资料</span>
          {unassignedCount > 0 && (
            <Badge variant="warning" className="h-4.5 px-1.5 text-[11px] tabular-nums">
              {unassignedCount}
            </Badge>
          )}
        </button>
      </div>
    </aside>
  );
}
