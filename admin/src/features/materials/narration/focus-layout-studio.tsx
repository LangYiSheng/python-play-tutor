import { cn } from "cn";
import { DeckVideoStage } from "@/features/courseware/deck-video-panel";
import type { FocusLayoutSharedProps } from "./focus-layout-types";
import { NarrationPagePreview } from "./page-preview";

export function FocusStudioView({
  courseId,
  materialId,
  review,
  media,
  deckVideo,
  focusContext,
  materialPoints,
  currentPagePoints,
  panelTabs,
  pipeline,
  pageListNode,
  scriptPanelNode,
  insertedPanelNode,
  videoPanelNode,
  onOpenKnowledgeTab,
}: FocusLayoutSharedProps) {
  const activePanel = focusContext.activePanel;
  const page = review.page;

  return (
    <div
      data-focus-layout="studio"
      className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[216px_minmax(0,1fr)_380px] xl:grid-cols-[228px_minmax(0,1fr)_410px]"
    >
      {/* 左栏：结构化课件页面大纲（知识点 / 页码切换 + 随堂子节点） */}
      <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card px-2.5 py-2">
        {pageListNode}
      </div>

      {/* 中栏：纯净大画布舞台（幻灯片画布或课程视频舞台） */}
      {page ? (
        activePanel === "video" ? (
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-muted/20 p-2.5">
            <DeckVideoStage
              video={deckVideo}
              page={page}
              totalPages={pipeline.totalPages}
              previousPage={review.previous}
              nextPage={review.next}
              pageImage={media.pageImage}
              imageFailed={media.imageFailed}
              onImageError={() => media.setImageFailed(true)}
              onSelectPage={review.setPageNo}
              onListenAll={() => focusContext.onListen?.(review.pageNo)}
            />
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-xl border border-border/80 bg-muted/20 p-2.5">
            <div className="min-h-0 flex-1">
              <NarrationPagePreview
                review={review}
                media={media}
                courseId={courseId}
                materialId={materialId}
                layout="canvas"
                pagePoints={currentPagePoints}
                totalMaterialPoints={materialPoints.length}
                onOpenKnowledgeTab={onOpenKnowledgeTab}
              />
            </div>
          </div>
        )
      ) : (
        <div className="flex items-center justify-center rounded-xl border border-border/80 bg-card p-6 text-sm text-muted-foreground lg:col-span-2">
          这份资料还没有解析出页面，可先点击上方「一键生成讲义」或在「预览原件」确认文件。
        </div>
      )}

      {/* 右栏：极简三页签融合精编侧板（讲稿+配音 / 随堂 / 视频） */}
      {page && (
        <aside
          aria-label="课件属性面板"
          className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card"
        >
          <div
            role="tablist"
            aria-label="课件编辑面板"
            className={cn(
              "grid h-10 shrink-0 border-b border-border/80 bg-muted/15 px-2",
              panelTabs.length === 4 ? "grid-cols-4" : "grid-cols-3",
            )}
          >
            {panelTabs.map((t) => {
              const selected = activePanel === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => focusContext.onPanelChange(t.key)}
                  className={cn(
                    "relative inline-flex items-center justify-center gap-1.5 px-2 text-xs transition-colors",
                    selected
                      ? "font-semibold text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-t-full after:bg-foreground"
                      : "font-medium text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{t.label}</span>
                  {t.badge && (
                    <span
                      className={cn(
                        "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
                        t.warn
                          ? "bg-amber-500/20 text-amber-800 dark:text-amber-200"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      {t.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5 [scrollbar-width:thin]">
            {activePanel === "script" && scriptPanelNode}
            {activePanel === "inserted" && insertedPanelNode}
            {activePanel === "video" && videoPanelNode}
          </div>
        </aside>
      )}
    </div>
  );
}
