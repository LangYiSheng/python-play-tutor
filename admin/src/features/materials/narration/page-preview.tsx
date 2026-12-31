import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Network } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import type { usePageMedia } from "./use-page-media";
import type { useNarrationReview } from "./use-review";
import { originalText } from "./api";

export function isRedundantPageTitle(title: string, pageNo: number): boolean {
  const normalized = title.trim().replace(/\s+/g, "");
  if (!normalized) return true;
  const pagePattern = new RegExp(
    `^(?:第${pageNo}页|P${pageNo}|Page${pageNo}|Slide${pageNo}|幻灯片${pageNo})$`,
    "i",
  );
  return pagePattern.test(normalized);
}
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[role='combobox'],[role='listbox'],[role='dialog']"));
}

export function NarrationPagePreview({
  review,
  media,
  layout = "stacked",
  pagePoints = [],
  totalMaterialPoints = 0,
  onOpenKnowledgeTab,
}: {
  review: ReturnType<typeof useNarrationReview>;
  media: ReturnType<typeof usePageMedia>;
  courseId: number;
  materialId: number;
  layout?: "canvas" | "stacked";
  pagePoints?: KnowledgePointItem[];
  totalMaterialPoints?: number;
  onOpenKnowledgeTab?: () => void;
}) {
  const { data, setPageNo, page, previous, next } = review;
  const { imageFailed, setImageFailed, pageImage, pagePdf, pdfLoading } = media;
  const digest = page?.digest ?? null;
  const [jumpValue, setJumpValue] = useState("");
  const stageRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef({ previous, next, setPageNo });
  const wheelState = useRef({
    lastEventAt: 0,
    lastFlipAt: 0,
    lastEventDir: 0,
    lastFlipDir: 0,
    accum: 0,
    gestureConsumed: false,
  });

  const isCanvas = layout === "canvas";
  const hasStage = isCanvas && Boolean(page && data);

  useLayoutEffect(() => {
    navRef.current = { previous, next, setPageNo };
  }, [previous, next, setPageNo]);

  useEffect(() => {
    if (!isCanvas) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) {
        return;
      }
      if ((event.key === "ArrowLeft" || event.key === "PageUp") && previous) {
        event.preventDefault();
        setPageNo(previous);
      } else if ((event.key === "ArrowRight" || event.key === "PageDown") && next) {
        event.preventDefault();
        setPageNo(next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCanvas, next, previous, setPageNo]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!hasStage || !stage) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      if (Math.abs(event.deltaY) < 1 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      const target = event.target as HTMLElement | null;
      const scrollable = target?.closest("[data-slide-text-scroll='true']");
      if (scrollable && scrollable.scrollHeight > scrollable.clientHeight) return;
      event.preventDefault();

      const now = Date.now();
      const dir = event.deltaY > 0 ? 1 : -1;
      const state = wheelState.current;
      const sinceLastEvent = now - state.lastEventAt;
      state.lastEventAt = now;

      if (sinceLastEvent > 140 || dir !== state.lastEventDir) {
        state.accum = 0;
        state.gestureConsumed = false;
        state.lastEventDir = dir;
      }
      if (state.gestureConsumed) return;

      const cooldown = dir === state.lastFlipDir ? 300 : 120;
      if (now - state.lastFlipAt < cooldown) return;

      state.accum += event.deltaY;
      if (Math.abs(state.accum) < 30) return;

      const { next: nextNo, previous: prevNo, setPageNo: go } = navRef.current;
      const targetPage = dir > 0 ? nextNo : prevNo;
      state.accum = 0;
      state.gestureConsumed = true;
      state.lastFlipAt = now;
      state.lastFlipDir = dir;
      if (targetPage !== null) go(targetPage);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [hasStage]);

  if (!page || !data) return null;
  const pageText = originalText(page);

  function commitJump() {
    if (!data) return;
    const target = Number(jumpValue.trim());
    if (Number.isInteger(target) && data.pages.some((item) => item.page_no === target)) {
      setPageNo(target);
      setJumpValue("");
    }
  }

  const jumpControl = (
    <div
      data-slot="jump-page-group"
      className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-input bg-background shadow-2xs focus-within:border-foreground/40 focus-within:ring-1 focus-within:ring-foreground/20"
    >
      <Input
        type="text"
        inputMode="numeric"
        aria-label="跳到页码"
        className="h-7 w-16 shrink-0 rounded-none border-0 bg-transparent px-2 text-left text-xs tabular-nums shadow-none placeholder:text-muted-foreground/70 focus-visible:border-transparent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/20"
        placeholder={(data.original_page_count ?? data.coverage.pages) > 0 ? `1-${(data.original_page_count ?? data.coverage.pages)}` : "页码"}
        value={jumpValue}
        onChange={(event) => setJumpValue(event.target.value.replace(/[^\d]/g, ""))}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commitJump();
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 shrink-0 rounded-none border-l border-input bg-muted/40 px-2 text-xs font-medium whitespace-nowrap hover:bg-muted disabled:opacity-45"
        disabled={!jumpValue.trim()}
        onClick={commitJump}
      >
        跳页
      </Button>
    </div>
  );

  const stageBody = imageFailed ? (
    pagePdf ? (
      <iframe
        key={`${page.page_no}:${pagePdf}`}
        title={`第 ${page.page_no} 页课件预览`}
        src={`${pagePdf}#toolbar=0&navpanes=0&scrollbar=0&view=Fit`}
        className={
          isCanvas
            ? "h-[460px] w-full border-0 bg-background lg:h-full"
            : "h-[56vh] min-h-[340px] max-h-[520px] w-full rounded border-0 bg-background"
        }
      />
    ) : pdfLoading ? (
      <p className="hint px-4 text-center">正在加载第 {page.page_no} 页预览…</p>
    ) : pageText ? (
      <div
        data-slide-text-scroll="true"
        className="h-full w-full self-start overflow-y-auto rounded bg-background p-4 text-sm leading-relaxed whitespace-pre-wrap"
      >
        <p className="mb-2 text-xs text-muted-foreground">
          当前资料尚未生成可视化页面预览，已展示本页课件文本（PPT 资料可切到「资料设置」点击「重新解析」生成幻灯片预览）：
        </p>
        {pageText}
      </div>
    ) : (
      <p className="hint px-4 text-center">
        这一页没有可渲染的页面图像（文本资料或转换缺少预览）。
        <br />
        右侧仍可查看原文片段与讲解。
      </p>
    )
  ) : pageImage ? (
    <img
      src={pageImage}
      alt={`第 ${page.page_no} 页`}
      className={isCanvas ? "max-h-full max-w-full object-contain p-1.5 select-none" : "max-h-[60vh] w-auto max-w-full"}
      draggable={false}
      onError={() => setImageFailed(true)}
    />
  ) : (
    <p className="hint px-4 text-center">正在加载页面预览…</p>
  );

  if (isCanvas) {
    const rawSlideTitle = (digest?.title || page.title || "").trim();
    const slideTitle = isRedundantPageTitle(rawSlideTitle, page.page_no)
      ? ""
      : rawSlideTitle;
    return (
      <div className="flex min-w-0 flex-col gap-1.5 lg:h-full lg:min-h-0 lg:overflow-hidden">
        <div
          className="flex shrink-0 items-center gap-1.5 overflow-hidden text-xs"
          title="支持鼠标滚轮或键盘 ← / → 快速翻页"
        >
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              size="xs"
              variant="ghost"
              className="shrink-0 px-1.5"
              disabled={!previous}
              onClick={() => previous && setPageNo(previous)}
            >
              <ChevronLeft /> 上一页
            </Button>
            <Button
              size="xs"
              variant="ghost"
              className="shrink-0 px-1.5"
              disabled={!next}
              onClick={() => next && setPageNo(next)}
            >
              下一页 <ChevronRight />
            </Button>
          </div>
          <span className="hint shrink-0 whitespace-nowrap tabular-nums">
            第 {page.page_no} / {(data.original_page_count ?? data.coverage.pages)} 页
          </span>
          <span
            className="min-w-0 flex-1 truncate px-1 font-medium text-foreground/85"
            title={slideTitle || undefined}
          >
            {slideTitle}
          </span>
          <span className="hint hidden shrink-0 whitespace-nowrap text-[11px] 2xl:inline">
            滚轮 / ← → 翻页
          </span>
          {jumpControl}
        </div>
        <div
          ref={stageRef}
          title="在此区域滚动鼠标滚轮可快速切换上 / 下一页"
          className="flex min-h-[360px] flex-1 items-center justify-center overflow-hidden rounded-md border bg-muted/25 lg:min-h-0"
        >
          {stageBody}
        </div>
        {(pagePoints.length > 0 || onOpenKnowledgeTab) && (
          <div
            aria-label="本页知识点"
            className="flex shrink-0 flex-wrap items-center gap-1.5 rounded-md border bg-muted/15 px-2.5 py-1.5 text-xs"
          >
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-muted-foreground">
              <Network size={13} className="text-primary" />
              本页知识点
            </span>
            {pagePoints.length > 0 ? (
              pagePoints.map((pt) => {
                const secLabel = pt.section.trim() ? cleanGraphLabel(pt.section) : "";
                const titleLabel = cleanGraphLabel(pt.title);
                return (
                  <button
                    key={pt.id}
                    type="button"
                    title={pt.brief || titleLabel}
                    onClick={onOpenKnowledgeTab}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-border/80 bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground/80 transition hover:bg-muted"
                  >
                    <span className="truncate">
                      {secLabel ? `${secLabel} · ${titleLabel}` : titleLabel}
                    </span>
                  </button>
                );
              })
            ) : totalMaterialPoints > 0 ? (
              <span className="text-muted-foreground">
                本页未单独标注
                {onOpenKnowledgeTab && (
                  <>
                    {" · "}
                    <button
                      type="button"
                      className="font-medium text-primary hover:underline"
                      onClick={onOpenKnowledgeTab}
                    >
                      查看本课件全部 {totalMaterialPoints} 个知识点
                    </button>
                  </>
                )}
              </span>
            ) : (
              <span className="text-muted-foreground">
                本课件暂未抽取知识点
                {onOpenKnowledgeTab && (
                  <>
                    {" · "}
                    <button
                      type="button"
                      className="font-medium text-primary hover:underline"
                      onClick={onOpenKnowledgeTab}
                    >
                      前往抽取
                    </button>
                  </>
                )}
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button
          size="sm"
          variant="ghost"
          disabled={!previous}
          onClick={() => previous && setPageNo(previous)}
        >
          <ChevronLeft /> 上一页
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!next}
          onClick={() => next && setPageNo(next)}
        >
          下一页 <ChevronRight />
        </Button>
        <span className="hint">
          第 {page.page_no} / {(data.original_page_count ?? data.coverage.pages)} 页
        </span>
        <div className="ml-auto">{jumpControl}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded border px-2.5 py-1.5 text-sm">
        <span className="font-medium">
          {digest?.title || page.title || `第 ${page.page_no} 页`}
        </span>
      </div>
      <div className="flex max-h-[62vh] min-h-[280px] items-center justify-center overflow-hidden rounded border bg-muted/30 p-2">
        {stageBody}
      </div>
    </div>
  );
}
