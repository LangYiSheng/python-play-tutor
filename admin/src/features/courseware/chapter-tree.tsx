import { useMemo, useState } from "react";
import {
  ChevronDown,
  Eye,
  FileText,
  Film,
  FolderOpen,
  Headphones,
  Map as MapIcon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { formatChapterLabel, hasChapterPrefix } from "@/features/chapter-studio/chapter-title";
import { materialKindLabel, materialStatusLabel } from "@/lib/material-kind";
import type { Chapter, Material } from "@/lib/types";

function MaterialIcon({ kind }: { kind: string }) {
  if (kind === "presentation") return <Presentation size={14} className="shrink-0 opacity-75" />;
  if (kind === "video") return <Film size={14} className="shrink-0 opacity-75" />;
  return <FileText size={14} className="shrink-0 opacity-75" />;
}

const kindBadge = materialKindLabel;
const statusLabel = materialStatusLabel;

const EMPTY_MATERIALS: Material[] = [];

export function ChapterTree({
  chapters,
  materials,
  query,
  onQueryChange,
  selectedChapterId,
  selectedMaterialId,
  onSelectChapter,
  onSelectMaterial,
  onAddChapter,
  onEditChapter,
  onOpenChapterMap,
  onDeleteChapter,
  onUploadMaterial,
  onEditMaterial,
  onDeleteMaterial,
  onPreviewMaterial,
  onListenMaterial,
  onExtractKnowledge,
  onRetryMaterial,
  onCollapse,
}: {
  chapters: Chapter[];
  materials: Material[];
  query: string;
  onQueryChange: (value: string) => void;
  selectedChapterId: number | null;
  selectedMaterialId: number | null;
  onSelectChapter: (chapterId: number) => void;
  onSelectMaterial: (material: Material, chapterId: number | null) => void;
  onAddChapter: () => void;
  onEditChapter: (chapter: Chapter) => void;
  onOpenChapterMap?: (chapter: Chapter) => void;
  onDeleteChapter: (chapter: Chapter) => void;
  onUploadMaterial: (chapterId?: number) => void;
  onEditMaterial?: (material: Material) => void;
  onDeleteMaterial?: (material: Material) => void;
  onPreviewMaterial?: (material: Material) => void;
  onListenMaterial?: (material: Material) => void;
  onExtractKnowledge?: (material: Material) => void;
  onRetryMaterial?: (material: Material) => void;
  onCollapse?: () => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const term = query.trim().toLowerCase();

  const { materialsByChapterId, allUncategorized } = useMemo(() => {
    const byChapter = new Map<number, Material[]>();
    const uncat: Material[] = [];
    for (const mat of materials) {
      if (mat.chapter_ids.length === 0) {
        uncat.push(mat);
        continue;
      }
      for (const cid of mat.chapter_ids) {
        const list = byChapter.get(cid);
        if (list) list.push(mat);
        else byChapter.set(cid, [mat]);
      }
    }
    return { materialsByChapterId: byChapter, allUncategorized: uncat };
  }, [materials]);

  function matchesMaterial(m: Material) {
    return !term || m.title.toLowerCase().includes(term);
  }

  function renderMaterialRow(m: Material, chapterId: number | null) {
    const matActive = selectedMaterialId === m.id;
    const narratable = ["pdf", "presentation"].includes(m.kind);
    const isBusy = m.status === "queued" || m.status === "processing";
    const isReady = m.status === "ready";
    const canRetry = Boolean(
      onRetryMaterial &&
        m.status !== "missing" &&
        (m.status === "failed" || m.kind === "presentation"),
    );
    return (
      <li key={m.id}>
        <ContextMenu>
          <ContextMenuTrigger>
            <button
              type="button"
              aria-current={matActive ? "true" : undefined}
              className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors motion-reduce:transition-none ${
                matActive ? "bg-primary text-primary-foreground font-medium" : "text-foreground/85 hover:bg-muted/80"
              }`}
              onClick={() => onSelectMaterial(m, chapterId)}
              title={`${m.title}（${kindBadge(m.kind)}）`}
            >
              <MaterialIcon kind={m.kind} />
              <span className="min-w-0 flex-1 truncate">{m.title}</span>
              <span
                className={`shrink-0 rounded px-1 py-0.5 text-[10px] font-medium ${
                  matActive
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {kindBadge(m.kind)}
              </span>
              {m.status !== "ready" && (
                <Badge
                  variant={m.status === "failed" || m.status === "missing" ? "destructive" : "secondary"}
                  className="h-4 px-1 text-[10px]"
                >
                  {statusLabel(m.status)}
                </Badge>
              )}
            </button>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={() => onSelectMaterial(m, chapterId)}>
              <FolderOpen /> 打开工作区
            </ContextMenuItem>
            {onEditMaterial && (
              <ContextMenuItem onClick={() => onEditMaterial(m)}>
                <Pencil /> 编辑资料
              </ContextMenuItem>
            )}
            {onPreviewMaterial && (
              <ContextMenuItem disabled={!isReady} onClick={() => onPreviewMaterial(m)}>
                <Eye /> 预览原件
              </ContextMenuItem>
            )}
            {onListenMaterial && narratable && (
              <ContextMenuItem disabled={!isReady} onClick={() => onListenMaterial(m)}>
                <Headphones /> 试听配音
              </ContextMenuItem>
            )}
            {onExtractKnowledge && narratable && (
              <ContextMenuItem disabled={!isReady} onClick={() => onExtractKnowledge(m)}>
                <Sparkles /> AI 抽取知识点
              </ContextMenuItem>
            )}
            {canRetry && (
              <ContextMenuItem disabled={isBusy} onClick={() => onRetryMaterial?.(m)}>
                <RefreshCw /> 重新解析
              </ContextMenuItem>
            )}
            {onDeleteMaterial && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" onClick={() => onDeleteMaterial(m)}>
                  <Trash2 /> 删除资料
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      </li>
    );
  }

  const uncategorized = useMemo(
    () => (term ? allUncategorized.filter((m) => m.title.toLowerCase().includes(term)) : allUncategorized),
    [allUncategorized, term],
  );

  return (
    <aside
      className="flex min-h-0 max-h-[60vh] w-full flex-1 flex-col gap-2 border-b border-border/60 p-2.5 lg:h-full lg:max-h-none lg:w-60 lg:border-r lg:border-b-0"
      aria-label="章节与资料目录"
    >
      <div className="flex shrink-0 items-center justify-between gap-1 pr-1">
        <span className="px-0.5 text-xs font-medium text-muted-foreground">章节目录</span>
        {onCollapse && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="mr-0.5"
            aria-label="收起左侧目录"
            title="收起左侧目录（快捷键 [）"
            onClick={onCollapse}
          >
            <PanelLeftClose /> 收起
          </Button>
        )}
      </div>

      <div className="flex shrink-0 gap-1.5">
        <Button size="xs" variant="outline" className="flex-1" onClick={onAddChapter}>
          <Plus /> 新增章节
        </Button>
        <Button size="xs" variant="outline" className="flex-1" onClick={() => onUploadMaterial()}>
          <Upload /> 上传资料
        </Button>
      </div>

      <div className="relative shrink-0">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-2 text-muted-foreground" />
        <Input
          aria-label="筛选章节或资料"
          placeholder="搜索章节或资料"
          className="h-8 pl-8 text-xs"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pr-0.5 [scrollbar-width:thin]">
        {chapters.map((ch) => {
          const chMaterials = materialsByChapterId.get(ch.id) ?? EMPTY_MATERIALS;
          const visibleMats = term ? chMaterials.filter(matchesMaterial) : chMaterials;
          const chMatch = !term || ch.title.toLowerCase().includes(term);
          if (!chMatch && visibleMats.length === 0) return null;
          const isOpen = term ? true : !collapsed[ch.id];
          const active = selectedChapterId === ch.id && selectedMaterialId === null;

          return (
            <div key={ch.id} className="rounded-lg">
              <ContextMenu>
                <ContextMenuTrigger>
                  <div
                    className={`group flex items-center gap-1 rounded-md px-1.5 py-1.5 text-sm transition-colors motion-reduce:transition-none ${
                      active
                        ? "bg-accent font-medium text-accent-foreground"
                        : "hover:bg-muted/70"
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? "折叠" : "展开"}${ch.title}`}
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                      onClick={() => setCollapsed((prev) => ({ ...prev, [ch.id]: isOpen }))}
                    >
                      <ChevronDown
                        size={14}
                        className={`transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                          isOpen ? "" : "-rotate-90"
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      className="min-w-0 flex-1 truncate text-left text-[13px]"
                      onClick={() => onSelectChapter(ch.id)}
                      title={formatChapterLabel(ch.title, ch.order_index)}
                    >
                      {!hasChapterPrefix(ch.title) && (
                        <span className="mr-1 text-xs text-muted-foreground tabular-nums">
                          {ch.order_index}.
                        </span>
                      )}
                      {ch.title}
                    </button>
                    <span
                      className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums"
                      aria-label={`${chMaterials.length} 份资料`}
                    >
                      {chMaterials.length}
                    </span>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`更多章节操作：${ch.title}`}
                            className="shrink-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 motion-reduce:transition-none"
                          />
                        }
                      >
                        <MoreHorizontal />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => onUploadMaterial(ch.id)}>
                          <Upload /> 上传资料到此章
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onEditChapter(ch)}>
                          <Pencil /> 编辑章节
                        </DropdownMenuItem>
                        {onOpenChapterMap && (
                          <DropdownMenuItem onClick={() => onOpenChapterMap(ch)}>
                            <MapIcon /> 章节地图设置
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => onDeleteChapter(ch)}>
                          <Trash2 /> 删除章节
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem onClick={() => onUploadMaterial(ch.id)}>
                    <Upload /> 上传资料到此章
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => onEditChapter(ch)}>
                    <Pencil /> 编辑章节
                  </ContextMenuItem>
                  {onOpenChapterMap && (
                    <ContextMenuItem onClick={() => onOpenChapterMap(ch)}>
                      <MapIcon /> 章节地图设置
                    </ContextMenuItem>
                  )}
                  <ContextMenuSeparator />
                  <ContextMenuItem variant="destructive" onClick={() => onDeleteChapter(ch)}>
                    <Trash2 /> 删除章节
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>

              <div
                aria-hidden={!isOpen || undefined}
                inert={!isOpen || undefined}
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                }`}
              >
                <div className="overflow-hidden">
                  <ul className="space-y-0.5 py-1 pl-4 pr-0.5">
                    {visibleMats.length === 0 ? (
                      <li className="px-2 py-1 text-xs text-muted-foreground">暂无关联资料</li>
                    ) : (
                      visibleMats.map((m) => renderMaterialRow(m, ch.id))
                    )}
                  </ul>
                </div>
              </div>
            </div>
          );
        })}

        {uncategorized.length > 0 && (
          <div className="mt-2 border-t border-border/50 pt-2">
            <p className="mb-1 flex items-center gap-1.5 px-1.5 text-xs font-medium text-muted-foreground">
              <FolderOpen size={13} /> 未归类资料（{uncategorized.length}）
            </p>
            <ul className="space-y-0.5">
              {uncategorized.map((m) => renderMaterialRow(m, null))}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
}
