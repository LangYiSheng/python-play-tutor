import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Mic,
  Minimize2,
  Play,
  Plus,
  Save,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import { DeckVideoStage } from "@/features/courseware/deck-video-panel";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import { narrationApi, type NarrationPage } from "./api";
import type { FocusLayoutSharedProps } from "./focus-layout-types";
import { getNarrationVisibilityHint } from "./page-editor";
import { isRedundantPageTitle, NarrationPagePreview } from "./page-preview";
import { SlidePageThumbnail } from "./slide-thumbnail";
import { StatusBadge } from "./status-badge";

function filmStatusDot(status: string | undefined, hasUnsavedDraft: boolean) {
  if (hasUnsavedDraft) {
    return { color: "bg-amber-500", label: "未保存草稿" };
  }
  if (status === "accepted") {
    return { color: "bg-foreground/35 dark:bg-foreground/45", label: "已接受" };
  }
  if (status === "draft") {
    return { color: "bg-amber-500", label: "待审" };
  }
  if (status === "stale") {
    return { color: "bg-amber-600", label: "已失效" };
  }
  if (status === "rejected" || status === "unavailable") {
    return { color: "bg-destructive", label: "未通过" };
  }
  return { color: "bg-muted-foreground/30", label: "未生成" };
}

function StoryboardTeleprompterPane({
  courseId,
  materialId,
  review,
  media,
  activeVoiceLabel,
  onSavePageScript,
  onAcceptPageScript,
  onSynthesizeSinglePageAudio,
  onRewritePageScript,
}: {
  courseId: number;
  materialId: number;
  review: FocusLayoutSharedProps["review"];
  media: FocusLayoutSharedProps["media"];
  activeVoiceLabel: string;
  onSavePageScript: FocusLayoutSharedProps["onSavePageScript"];
  onAcceptPageScript: FocusLayoutSharedProps["onAcceptPageScript"];
  onSynthesizeSinglePageAudio: FocusLayoutSharedProps["onSynthesizeSinglePageAudio"];
  onRewritePageScript: FocusLayoutSharedProps["onRewritePageScript"];
}) {
  const {
    data,
    quota,
    audioState,
    draft,
    setDraft,
    busy,
    setError,
    page,
    dirty,
    run,
    busyNow,
    audioPage,
    setPageNo,
  } = review;
  const { clip, audioLoading, loadPageAudio } = media;

  if (!page || !data) return null;

  const pageBusy = busyNow || audioLoading;
  const isAccepted = page.narration?.status === "accepted";
  const visibilityHint = getNarrationVisibilityHint(page.narration?.status, dirty);
  const isPendingStatus = (status?: string) => status === "draft" || status === "stale";
  const nextPendingPage =
    data.pages.find(
      (item) => item.page_no > page.page_no && isPendingStatus(item.narration?.status),
    )?.page_no ??
    data.pages.find(
      (item) => item.page_no !== page.page_no && isPendingStatus(item.narration?.status),
    )?.page_no ??
    null;
  const allPagesAccepted =
    data.pages.length > 0 &&
    data.pages.every((item) => item.narration?.status === "accepted");
  const isCompletedIdle = isAccepted && !dirty && !nextPendingPage;

  const charCount = draft.trim().length;
  const estSec = charCount > 0 ? Math.max(5, Math.round(charCount / 4.2)) : null;

  async function handleAcceptAndJump() {
    if (!page || pageBusy || (!isAccepted && !draft.trim())) return;
    if (isAccepted && !dirty) {
      if (nextPendingPage) setPageNo(nextPendingPage);
      return;
    }
    const ok = await onAcceptPageScript(page.page_no, dirty ? draft : undefined);
    if (ok && nextPendingPage) {
      setPageNo(nextPendingPage);
    }
  }

  return (
    <div className="grid min-h-0 flex-1 gap-4 px-4 py-3 text-xs lg:grid-cols-[minmax(0,1.65fr)_minmax(280px,1fr)]">
      {/* 左栏：宽屏口播提词器编辑 + 要点锚点 + 讲稿操作 */}
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Label
              htmlFor="focus-narration-text"
              className="text-xs font-semibold text-foreground"
            >
              第 {page.page_no} 页口播讲稿
            </Label>
            <StatusBadge status={page.narration?.status} />
          </div>

          {page.narration?.anchors?.length ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[11px] text-muted-foreground">要点锚点：</span>
              {page.narration.anchors.map((anchor, idx) => (
                <span
                  key={`${anchor}-${idx}`}
                  className="inline-flex h-5 items-center rounded-full border border-border/75 bg-muted/50 px-2 text-[11px] text-foreground/80"
                >
                  {anchor}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {page.narration?.stale_reason && (
          <div className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>{page.narration.stale_reason}</span>
          </div>
        )}

        <Textarea
          id="focus-narration-text"
          rows={4}
          className="min-h-[96px] flex-1 resize-none bg-muted/15 px-3 py-2 text-[13px] leading-relaxed focus-visible:bg-background"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="还没有讲稿草稿，可点顶部「梳理」或下方「重写本页」生成，也可直接录入台本。"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            className={cn(
              "text-[11px]",
              visibilityHint.tone === "dirty"
                ? "text-amber-700 dark:text-amber-300"
                : "text-muted-foreground",
            )}
          >
            {visibilityHint.text}
          </p>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={isCompletedIdle ? "secondary" : "default"}
              className={isCompletedIdle ? "text-muted-foreground" : undefined}
              disabled={pageBusy || (!isAccepted && !draft.trim()) || isCompletedIdle}
              onClick={() => void handleAcceptAndJump()}
            >
              {isCompletedIdle && allPagesAccepted ? <CheckCircle2 /> : <Check />}
              <span>
                {isCompletedIdle
                  ? allPagesAccepted
                    ? "全部已审"
                    : "本页已接受"
                  : isAccepted && !dirty
                    ? "跳到下一待审"
                    : nextPendingPage
                      ? "接受，跳到下一待审"
                      : "接受本页"}
              </span>
            </Button>

            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={pageBusy || !dirty}
              onClick={() => void onSavePageScript(page.page_no, draft)}
            >
              <Save /> 保存草稿
            </Button>

            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!quota?.available || pageBusy}
              onClick={() => void onRewritePageScript(page.page_no)}
            >
              <Sparkles /> {busy === "generate" ? "重写中…" : "重写本页"}
            </Button>

            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={pageBusy || dirty || !page.narration}
              onClick={() => {
                const targetPageNo = page.page_no;
                void run(
                  "reject",
                  () => narrationApi.reject(courseId, materialId, targetPageNo),
                  "本页讲解已拒绝",
                  undefined,
                  targetPageNo,
                );
              }}
            >
              <XCircle /> 拒绝
            </Button>
          </div>
        </div>
      </div>

      {/* 右栏：并排审校计字与本页配音控制台 */}
      <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-border/80 bg-muted/15 p-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-foreground">
              第 {page.page_no} 页配音 · {activeVoiceLabel}
            </span>
            <span className="rounded-full border border-border/75 bg-background px-2 py-0.5 text-[11px] text-muted-foreground tabular-nums">
              {estSec !== null ? `${charCount} 字 · 约 ${estSec} 秒` : "0 字 · —"}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-background/90 px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {audioPage?.ready ? (
                <>
                  <span className="font-medium text-foreground/75 tabular-nums">
                    已就绪{audioPage.seconds ? ` ${audioPage.seconds} 秒` : ""}
                  </span>
                  {audioPage.voice_mismatch && (
                    <Badge variant="warning" className="h-4 px-1 text-[10px]">
                      旧音色
                    </Badge>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">
                  {audioState?.available === false ? "未配置语音服务" : "未合成"}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {audioPage?.ready && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={pageBusy}
                  onClick={() => {
                    setError("");
                    void loadPageAudio(page.page_no, (msg) => setError(msg));
                  }}
                >
                  <Play /> {audioLoading ? "加载中…" : "试听"}
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={pageBusy || audioState?.available === false || !isAccepted}
                title={!isAccepted ? "先接受本页讲稿再合成配音" : undefined}
                onClick={() => void onSynthesizeSinglePageAudio(page.page_no)}
              >
                {audioPage?.ready ? <Volume2 /> : <Mic />}
                <span>
                  {busy === "audio"
                    ? "合成中…"
                    : audioPage?.voice_mismatch
                      ? "用新音色重合成"
                      : audioPage?.ready
                        ? "重新合成"
                        : "合成本页"}
                </span>
              </Button>
            </div>
          </div>

          {clip && (
            <audio
              controls
              autoPlay
              src={clip}
              className="h-8 w-full"
              aria-label="本页配音试听"
            />
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
          <span>
            {dirty
              ? "讲稿有未保存修改，接受后可更新配音"
              : !isAccepted
                ? "接受讲稿后即可合成本页配音"
                : "视线上下轻移即可对照舞台改稿与试听"}
          </span>
          <span className="hidden shrink-0 xl:inline">← / → 切页</span>
        </div>
      </div>
    </div>
  );
}

export function FocusStoryboardView({
  courseId,
  materialId,
  review,
  media,
  deckVideo,
  focusContext,
  materialPoints,
  currentPagePoints,
  slideGroups,
  hasKnowledgeGroups,
  railMode,
  onRailModeChange,
  insertedPagesByAfterPage,
  panelTabs,
  pipeline,
  sourcePanelNode,
  insertedPanelNode,
  videoPanelNode,
  onOpenKnowledgeTab,
  onOpenInsertedForPage,
  onSavePageScript,
  onAcceptPageScript,
  onSynthesizeSinglePageAudio,
  onRewritePageScript,
  pages,
}: FocusLayoutSharedProps) {
  const activePanel = focusContext.activePanel;
  const page = review.page;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [expandedDeck, setExpandedDeck] = useState(false);

  const kpTailPageNos = useMemo(() => {
    const tails = new Set<number>();
    for (const group of slideGroups) {
      if (group.kind === "knowledge" && group.pages.length > 0) {
        tails.add(group.pages[group.pages.length - 1].page_no);
      }
    }
    if (tails.size === 0 && pages.length > 0) {
      tails.add(pages[pages.length - 1].page_no);
    }
    return tails;
  }, [pages, slideGroups]);

  useEffect(() => {
    const activeEl = trackRef.current?.querySelector<HTMLElement>(
      `[data-film-page="${review.pageNo ?? ""}"]`,
    );
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
  }, [review.pageNo, railMode]);

  function scrollTrackBy(delta: number) {
    const el = trackRef.current;
    if (!el) return;
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: delta, behavior: "smooth" });
    } else {
      el.scrollLeft += delta;
    }
  }

  function renderFilmCard(item: NarrationPage) {
    const isActive = item.page_no === review.pageNo;
    const savedText = item.narration?.text ?? "";
    const hasUnsavedDraft =
      Object.prototype.hasOwnProperty.call(review.draftsByPage, item.page_no) &&
      review.draftsByPage[item.page_no] !== savedText;
    const dot = filmStatusDot(item.narration?.status, hasUnsavedDraft);
    const rawTitle = (item.digest?.title || item.title || "").trim();
    const cleanTitle = isRedundantPageTitle(rawTitle, item.page_no)
      ? `幻灯片 ${item.page_no}`
      : rawTitle;

    return (
      <button
        key={`film-${item.page_no}`}
        type="button"
        data-film-page={item.page_no}
        aria-current={isActive ? "true" : undefined}
        aria-label={`第 ${item.page_no} 页：${cleanTitle}（${dot.label}）`}
        title={`第 ${item.page_no} 页 · ${cleanTitle}（${dot.label}）`}
        onClick={() => review.setPageNo(item.page_no)}
        className={cn(
          "group flex w-[138px] shrink-0 flex-col gap-1.5 rounded-lg border p-1.5 text-left transition-all motion-reduce:transition-none",
          isActive
            ? "border-foreground bg-background shadow-xs ring-1 ring-foreground"
            : "border-border/75 bg-background/85 hover:border-foreground/45 hover:bg-background",
        )}
      >
        <SlidePageThumbnail
          courseId={courseId}
          materialId={materialId}
          page={item}
          activePageImage={isActive ? media.pageImage : undefined}
          compact
          className="rounded-[5px]"
        />
        <div className="flex min-w-0 items-center gap-1.5 px-0.5">
          <span
            className={cn(
              "inline-flex h-4 shrink-0 items-center rounded px-1 text-[10px] font-semibold tabular-nums",
              isActive
                ? "bg-foreground text-background"
                : "bg-muted text-foreground/80",
            )}
          >
            P{item.page_no}
          </span>
          <span
            className={cn("size-1.5 shrink-0 rounded-full", dot.color)}
            aria-label={dot.label}
          />
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-foreground/90">
            {cleanTitle}
          </span>
        </div>
      </button>
    );
  }

  function renderTimelineQuizNodes(afterPageNo: number, showEmptySlot: boolean) {
    const attached: InsertedPageItem[] = insertedPagesByAfterPage.get(afterPageNo) ?? [];
    if (attached.length > 0) {
      return attached.map((quiz) => {
        const qCount = quiz.questions?.length ?? quiz.config?.question_ids?.length ?? 0;
        const isSelectedQuiz =
          activePanel === "inserted" && focusContext.selectedInsertedId === quiz.id;
        return (
          <button
            key={`quiz-slot-${quiz.id}`}
            type="button"
            title={`P${afterPageNo} 后随堂小测：${quiz.title}（${qCount} 题）`}
            onClick={() => onOpenInsertedForPage(afterPageNo, quiz.id)}
            className={cn(
              "flex w-[72px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-center text-[11px] transition-colors",
              isSelectedQuiz
                ? "border-foreground bg-background font-semibold text-foreground ring-1 ring-foreground"
                : "border-border bg-muted/45 font-medium text-foreground/80 hover:border-foreground/45 hover:bg-background",
            )}
          >
            <span className="inline-flex items-center gap-0.5">
              <Check className="size-3 shrink-0 text-muted-foreground" />
              <span>随堂</span>
            </span>
            <span className="max-w-full truncate text-[10px] text-muted-foreground tabular-nums">
              {qCount} 题
            </span>
          </button>
        );
      });
    }

    if (!showEmptySlot) return null;

    return (
      <button
        key={`quiz-empty-${afterPageNo}`}
        type="button"
        aria-label={`在第 ${afterPageNo} 页后插入随堂小测`}
        title={`在第 ${afterPageNo} 页后插入本段随堂小测`}
        onClick={() => onOpenInsertedForPage(afterPageNo)}
        className="flex w-[64px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-amber-300/90 bg-amber-50/55 px-1.5 py-2 text-[11px] font-medium text-amber-900 transition-colors hover:border-amber-500 hover:bg-amber-50 dark:border-amber-700/60 dark:bg-amber-950/25 dark:text-amber-200"
      >
        <Plus className="size-3.5" />
        <span>插小测</span>
      </button>
    );
  }

  return (
    <div
      data-focus-layout="storyboard"
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden"
    >
      {/* Band 1: 顶部横向胶片故事板时间轴 */}
      <section
        aria-label="胶片故事板时间轴"
        className="shrink-0 rounded-xl border border-border/80 bg-card px-3 py-2"
      >
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-foreground">胶片故事板</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              共 {pages.length} 页 · 已审 {pipeline.acceptedCount}/{pipeline.totalPages}
              {pipeline.insertedConfigured
                ? ` · 已配 ${pipeline.insertedCount} 处随堂`
                : " · 点击虚线槽可在知识点收尾插随堂"}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="hidden items-center gap-0.5 sm:flex">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="向左滚动胶片时间轴"
                onClick={() => scrollTrackBy(-320)}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="向右滚动胶片时间轴"
                onClick={() => scrollTrackBy(320)}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>

            <div
              role="group"
              aria-label="胶片时间轴分组方式"
              className="inline-flex items-center rounded-md border border-border/75 bg-muted/45 p-0.5 text-[11px]"
            >
              <button
                type="button"
                aria-pressed={railMode === "knowledge"}
                onClick={() => onRailModeChange("knowledge")}
                className={cn(
                  "rounded-[5px] px-2 py-0.5 font-medium transition-colors",
                  railMode === "knowledge"
                    ? "bg-background font-semibold text-foreground shadow-2xs ring-1 ring-border/80"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                按知识点
              </button>
              <button
                type="button"
                aria-pressed={railMode === "page"}
                onClick={() => onRailModeChange("page")}
                className={cn(
                  "rounded-[5px] px-2 py-0.5 font-medium transition-colors",
                  railMode === "page"
                    ? "bg-background font-semibold text-foreground shadow-2xs ring-1 ring-border/80"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                按页码
              </button>
            </div>
          </div>
        </div>

        <div
          ref={trackRef}
          className="flex items-stretch gap-2.5 overflow-x-auto pb-1 pt-0.5 [scrollbar-width:thin]"
        >
          {railMode === "knowledge" && hasKnowledgeGroups ? (
            slideGroups.map((group) => {
              const firstNo = group.pages[0]?.page_no;
              const lastNo = group.pages[group.pages.length - 1]?.page_no;
              const rangeLabel =
                firstNo !== undefined && lastNo !== undefined
                  ? firstNo === lastNo
                    ? `P${firstNo}`
                    : `P${firstNo}–P${lastNo}`
                  : "";
              const groupHeading = group.section
                ? `${group.section} · ${group.title}`
                : group.title;
              return (
                <div
                  key={group.key}
                  className={cn(
                    "flex shrink-0 flex-col gap-1.5 rounded-lg border px-2 py-1.5",
                    group.kind === "ungrouped"
                      ? "border-dashed border-border/70 bg-muted/15"
                      : "border-border/75 bg-muted/25",
                  )}
                >
                  <div className="flex items-center justify-between gap-3 px-0.5 text-[11px]">
                    <span
                      className={cn(
                        "max-w-[260px] truncate",
                        group.kind === "ungrouped"
                          ? "text-muted-foreground"
                          : "font-semibold text-foreground/85",
                      )}
                      title={groupHeading}
                    >
                      {groupHeading}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                      {rangeLabel}
                    </span>
                  </div>
                  <div className="flex items-stretch gap-1.5">
                    {group.pages.map((item) => (
                      <Fragment key={item.page_no}>
                        {renderFilmCard(item)}
                        {renderTimelineQuizNodes(
                          item.page_no,
                          group.kind === "knowledge" && kpTailPageNos.has(item.page_no),
                        )}
                      </Fragment>
                    ))}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="flex items-stretch gap-2">
              {pages.map((item) => (
                <Fragment key={item.page_no}>
                  {renderFilmCard(item)}
                  {renderTimelineQuizNodes(item.page_no, kpTailPageNos.has(item.page_no))}
                </Fragment>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Band 2: 中央宽幅主舞台（无侧栏挤压） */}
      {page ? (
        <div className="flex min-h-[210px] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-muted/20 p-2.5">
          {activePanel === "video" ? (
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
          ) : (
            <div className="mx-auto flex h-full min-h-0 w-full max-w-5xl flex-col">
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
          )}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-border/80 bg-card p-6 text-sm text-muted-foreground">
          这份资料还没有解析出页面，可先点击上方「梳理」或在「预览原件」确认文件。
        </div>
      )}

      {/* Band 3: 下沉式宽屏双栏提词与四功能控制台 */}
      {page && (
        <section
          aria-label="下沉宽屏提词台"
          className={cn(
            "flex shrink-0 flex-col overflow-hidden rounded-xl border border-border/85 bg-card shadow-2xs transition-[height] duration-150 motion-reduce:transition-none",
            expandedDeck ? "h-[380px]" : "h-[292px]",
          )}
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border/80 bg-muted/20 px-4">
            <div
              role="tablist"
              aria-label="课件编辑面板"
              className="flex h-full items-stretch gap-5"
            >
              {panelTabs.map((t) => {
                const selected = activePanel === t.key;
                const tabLabel = t.key === "script" ? "讲稿（提词台）" : t.label;
                const showUnconfiguredQuizDot =
                  t.key === "inserted" && !pipeline.insertedConfigured && !t.badge;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => focusContext.onPanelChange(t.key)}
                    className={cn(
                      "relative inline-flex items-center gap-1.5 px-0.5 text-xs transition-colors",
                      selected
                        ? "font-semibold text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-t-full after:bg-foreground"
                        : "font-medium text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{tabLabel}</span>
                    {showUnconfiguredQuizDot && (
                      <span
                        className="size-1.5 rounded-full bg-amber-500"
                        aria-hidden="true"
                      />
                    )}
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

            <div className="flex items-center gap-2.5 text-[11px] text-muted-foreground">
              {currentPagePoints.length > 0 && (
                <span className="hidden max-w-[260px] truncate md:inline">
                  知识点：
                  <strong className="font-medium text-foreground/85">
                    {cleanGraphLabel(currentPagePoints[0].title)}
                  </strong>
                </span>
              )}
              <span className="tabular-nums">
                P{page.page_no} / {pipeline.totalPages}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={expandedDeck ? "收起提词台高度" : "展开提词台高度"}
                title={expandedDeck ? "恢复默认提词台高度" : "加高下方编辑控制台"}
                onClick={() => setExpandedDeck((prev) => !prev)}
              >
                {expandedDeck ? (
                  <Minimize2 className="size-3.5" />
                ) : (
                  <Maximize2 className="size-3.5" />
                )}
              </Button>
            </div>
          </div>

          {activePanel === "script" ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [scrollbar-width:thin]">
              <StoryboardTeleprompterPane
                courseId={courseId}
                materialId={materialId}
                review={review}
                media={media}
                activeVoiceLabel={pipeline.activeVoiceLabel}
                onSavePageScript={onSavePageScript}
                onAcceptPageScript={onAcceptPageScript}
                onSynthesizeSinglePageAudio={onSynthesizeSinglePageAudio}
                onRewritePageScript={onRewritePageScript}
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 [scrollbar-width:thin]">
              <div className="mx-auto max-w-5xl">
                {activePanel === "source" && sourcePanelNode}
                {activePanel === "inserted" && insertedPanelNode}
                {activePanel === "video" && videoPanelNode}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
