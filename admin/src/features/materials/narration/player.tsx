import { ChevronLeft, ChevronRight, Loader2, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";

import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  narrationApi,
  type NarrationAudioStatus,
  type NarrationList,
} from "@/features/materials/narration/api";
import { fileBlob } from "@/lib/api";

const SPEEDS = [
  "0.7",
  "0.8",
  "0.9",
  "1",
  "1.1",
  "1.2",
  "1.4",
  "1.6",
  "1.8",
  "2",
];
// 预取页数：当前页 + 后 4 页。每页约 100–250KB，五页仍然很轻。
const PREFETCH = 5;

/**
 * 选择试听初始定位页：
 * 1. 若传入了当前浏览页且该页可听，直接从当前页起播；
 * 2. 若当前浏览页暂无音频但存在其他可听页，定位到距离当前页最近的可听页（等距优先向后）；
 * 3. 否则回退到首张可听页或第 1 页。
 */
export function pickInitialListenPage(
  allPages: readonly number[],
  playablePages: readonly number[],
  initialPage?: number | null,
): number | null {
  if (initialPage != null && playablePages.includes(initialPage)) {
    return initialPage;
  }
  if (initialPage != null && playablePages.length > 0) {
    let best = playablePages[0];
    let bestDist = Math.abs(best - initialPage);
    for (const candidate of playablePages) {
      const dist = Math.abs(candidate - initialPage);
      if (dist < bestDist || (dist === bestDist && candidate > best)) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best;
  }
  return playablePages[0] ?? allPages[0] ?? null;
}

/**
 * 教师试听：支持从当前浏览页或任意可听页试听连播。
 * 整页画面 + 整段字幕 + 自动连播；只播放已接受且已合成音频的页。
 */
export function NarrationPlayer({
  courseId,
  materialId,
  title,
  initialPage,
  onClose,
}: {
  courseId: number;
  materialId: number;
  title: string;
  initialPage?: number | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<NarrationList | null>(null);
  const [audioState, setAudioState] = useState<NarrationAudioStatus | null>(
    null,
  );
  const [pageNo, setPageNo] = useState<number | null>(null);
  // 页图按页缓存：同时预取后面几页，翻页时不用等网络。
  const [images, setImages] = useState<Record<number, string>>({});
  const [failed, setFailed] = useState<number[]>([]);
  const [imageError, setImageError] = useState("");
  const [clip, setClip] = useState("");
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [speed, setSpeed] = useState(
    () => localStorage.getItem("narration-speed") ?? "1",
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const autoNext = useRef(true);
  const initialPageRef = useRef(initialPage ?? null);
  const pagePillRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const playable = useMemo(() => {
    const ready = new Set(
      (audioState?.pages ?? [])
        .filter((item) => item.ready)
        .map((item) => item.page_no),
    );
    return (data?.pages ?? [])
      .filter(
        (item) =>
          item.narration?.status === "accepted" && ready.has(item.page_no),
      )
      .map((item) => item.page_no);
  }, [audioState, data]);

  useEffect(() => {
    let dropped = false;
    void (async () => {
      try {
        const [list, sound] = await Promise.all([
          narrationApi.list(courseId, materialId),
          narrationApi.audioStatus(courseId, materialId),
        ]);
        if (dropped) return;
        setData(list);
        setAudioState(sound);
        const ready = new Set(
          sound.pages.filter((item) => item.ready).map((item) => item.page_no),
        );
        const allPageNos = list.pages.map((item) => item.page_no);
        const readyPlayable = list.pages
          .filter(
            (item) =>
              item.narration?.status === "accepted" && ready.has(item.page_no),
          )
          .map((item) => item.page_no);
        setPageNo(
          pickInitialListenPage(allPageNos, readyPlayable, initialPageRef.current),
        );
      } catch (e) {
        if (!dropped)
          setError(e instanceof Error ? e.message : "无法加载试听数据");
      } finally {
        if (!dropped) setLoading(false);
      }
    })();
    return () => {
      dropped = true;
    };
  }, [courseId, materialId]);

  const page = data?.pages.find((item) => item.page_no === pageNo) ?? null;
  const hasAudio = page ? playable.includes(page.page_no) : false;

  // 页面图像走 blob：<img> 带不了鉴权头。按页做滑动窗口预取（当前页 + 后 4 页），
  // 翻页时画面已经就位，避免"音频先响、画面还在转圈"。
  const cacheRef = useRef<Record<number, string>>({});
  useEffect(() => {
    setImageError("");
    if (pageNo === null) return;
    const index = Math.max(0, playable.indexOf(pageNo));
    const window = [
      ...new Set([pageNo, ...playable.slice(index, index + PREFETCH)]),
    ].slice(0, PREFETCH);
    const windowSet = new Set(window);
    let dropped = false;

    // 淘汰窗口外的缓存，避免几十页图一直占内存
    const kept: Record<number, string> = {};
    for (const [page, url] of Object.entries(cacheRef.current)) {
      if (windowSet.has(Number(page))) kept[Number(page)] = url;
      else URL.revokeObjectURL(url);
    }
    cacheRef.current = kept;
    setImages(kept);

    void (async () => {
      for (const target of window) {
        if (dropped) return;
        if (cacheRef.current[target]) continue;
        try {
          const blob = await fileBlob(
            narrationApi.pageImage(courseId, materialId, target),
          );
          if (dropped) return;
          const url = URL.createObjectURL(blob);
          cacheRef.current = { ...cacheRef.current, [target]: url };
          setImages(cacheRef.current);
        } catch (e) {
          if (!dropped && target === pageNo) {
            setImageError(e instanceof Error ? e.message : "页面图像加载失败");
            setFailed((previous) =>
              previous.includes(target) ? previous : [...previous, target],
            );
          }
        }
      }
    })();

    return () => {
      dropped = true;
    };
  }, [courseId, materialId, pageNo, playable]);

  // 关闭时释放全部缓存
  useEffect(
    () => () => {
      Object.values(cacheRef.current).forEach((url) =>
        URL.revokeObjectURL(url),
      );
      cacheRef.current = {};
    },
    [],
  );

  // 音频：换页即换流，播完自动下一页
  useEffect(() => {
    setClip("");
    setPlaying(false);
    if (pageNo === null || !hasAudio) {
      setClip("");
      return;
    }
    let dropped = false;
    let objectUrl = "";
    void (async () => {
      try {
        const blob = await fileBlob(
          narrationApi.audioFile(courseId, materialId, pageNo),
        );
        if (dropped) return;
        objectUrl = URL.createObjectURL(blob);
        setClip(objectUrl);
      } catch (e) {
        if (!dropped) setError(e instanceof Error ? e.message : "音频加载失败");
      }
    })();
    return () => {
      dropped = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [courseId, materialId, pageNo, hasAudio]);

  useEffect(() => {
    localStorage.setItem("narration-speed", speed);
    if (audioRef.current) {
      audioRef.current.playbackRate = Number(speed);
    }
  }, [speed, clip, pageNo, images]);

  const go = useCallback(
    (direction: 1 | -1) => {
      if (!pageNo) return;
      const index = playable.indexOf(pageNo);
      const nextIndex = index === -1 ? 0 : index + direction;
      if (nextIndex < 0 || nextIndex >= playable.length) return;
      setPageNo(playable[nextIndex]);
    },
    [pageNo, playable],
  );

  const toggle = useCallback(async () => {
    const element = audioRef.current;
    if (!element) return;
    if (element.paused) {
      await element.play().catch(() => setPlaying(false));
    } else {
      element.pause();
    }
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          'button, input, textarea, select, [role="combobox"], [role="option"]',
        )
      )
        return;
      if (event.key === " ") {
        event.preventDefault();
        void toggle();
      } else if (event.key === "ArrowRight") {
        go(1);
      } else if (event.key === "ArrowLeft") {
        go(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, toggle]);

  const allPages = useMemo(
    () => (data?.pages ?? []).map((item) => item.page_no),
    [data],
  );
  const playableSet = useMemo(() => new Set(playable), [playable]);
  const totalPages = allPages.length;
  const progress = playable.length
    ? Math.max(0, playable.indexOf(pageNo ?? 0) + 1)
    : 0;

  useEffect(() => {
    if (pageNo === null) return;
    const pill = pagePillRefs.current.get(pageNo);
    if (pill && typeof pill.scrollIntoView === "function") {
      pill.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  }, [pageNo]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        aria-label={`试听 ${title}`}
        className="flex h-[85vh] w-[92vw] max-w-[1400px] flex-col gap-3 overflow-hidden sm:max-w-[1400px]"
      >
        <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 border-b pb-3 pr-8">
          <DialogTitle className="truncate text-sm font-medium">
            {title} · 试听
          </DialogTitle>
          <span className="text-xs text-muted-foreground tabular-nums">
            {pageNo !== null && totalPages > 0
              ? `第 ${pageNo} / ${totalPages} 页 · ${playable.length} 页可听`
              : `${playable.length} 页可听`}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {playable.length > 1 && pageNo !== null && (
              <>
                <Label
                  htmlFor="listen-page-jump"
                  className="m-0 text-xs text-muted-foreground"
                >
                  跳至
                </Label>
                <SelectField
                  id="listen-page-jump"
                  aria-label="跳转试听页码"
                  value={String(pageNo)}
                  onValueChange={(value) => {
                    const parsed = Number(value);
                    if (Number.isFinite(parsed) && playableSet.has(parsed)) {
                      setPageNo(parsed);
                    }
                  }}
                  className="h-7 w-24 text-xs"
                >
                  {playable.map((num) => (
                    <option key={num} value={num}>
                      第 {num} 页
                    </option>
                  ))}
                </SelectField>
              </>
            )}
            <Label
              htmlFor="speed"
              className="m-0 text-xs text-muted-foreground"
            >
              语速
            </Label>
            <SelectField id="speed" value={speed} onValueChange={setSpeed}>
              {SPEEDS.map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </SelectField>
          </div>
        </header>

        <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col items-center justify-center gap-3">
          {loading ? (
            <Loader2
              className="animate-spin text-foreground"
              aria-label="正在准备试听"
            />
          ) : (
            <>
              <div className="flex min-h-0 flex-1 items-center justify-center">
                {images[pageNo ?? 0] ? (
                  <img
                    src={images[pageNo ?? 0]}
                    alt={`第 ${pageNo} 页`}
                    className="max-h-full max-w-full rounded object-contain"
                    onError={() => setImageError("页面图像无法显示")}
                  />
                ) : failed.includes(pageNo ?? 0) ? (
                  <p className="text-sm text-muted-foreground">
                    {imageError || "这一页没有可预览的页面图像"}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    <Loader2
                      className="mr-2 inline animate-spin"
                      aria-hidden="true"
                    />
                    正在准备第 {pageNo} 页画面…
                  </p>
                )}
              </div>
              <p className="max-h-[22vh] w-full max-w-4xl overflow-y-auto rounded bg-muted p-3 text-sm leading-7 text-foreground">
                {page?.narration?.status === "accepted" ? (
                  <>
                    {page.narration.text}
                    {!hasAudio && (
                      <span className="mt-1.5 block text-xs text-muted-foreground">
                        （本页讲稿已接受但尚未合成语音，请在「口播与配音」点击「生成音频」或「生成全文配音」后再试听。）
                      </span>
                    )}
                  </>
                ) : (
                  "这一页还没有已接受的讲解，试听会跳过它。"
                )}
              </p>
            </>
          )}
        </div>

        {error && (
          <p className="pt-2 text-center text-sm text-destructive">{error}</p>
        )}

        <footer className="mx-auto flex w-full max-w-6xl flex-col items-center gap-2.5 pt-2">
          {allPages.length > 1 && (
            <nav
              aria-label="试听页码快选"
              className="flex w-full items-center gap-1 overflow-x-auto rounded-md border bg-muted/25 px-2 py-1.5 [scrollbar-width:thin]"
            >
              {allPages.map((num) => {
                const isPlayable = playableSet.has(num);
                const isCurrent = num === pageNo;
                return (
                  <button
                    key={num}
                    ref={(el) => {
                      if (el) pagePillRefs.current.set(num, el);
                      else pagePillRefs.current.delete(num);
                    }}
                    type="button"
                    disabled={!isPlayable}
                    aria-current={isCurrent ? "page" : undefined}
                    aria-label={
                      isPlayable ? `试听第 ${num} 页` : `第 ${num} 页暂无音频`
                    }
                    title={isPlayable ? `跳至第 ${num} 页` : `第 ${num} 页暂不可试听`}
                    onClick={() => isPlayable && setPageNo(num)}
                    className={cn(
                      "inline-flex h-6 min-w-7 shrink-0 items-center justify-center rounded px-1.5 text-[11px] tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isCurrent
                        ? "bg-primary font-semibold text-primary-foreground shadow-2xs"
                        : isPlayable
                          ? "bg-background text-foreground hover:bg-accent"
                          : "cursor-not-allowed text-muted-foreground/45",
                    )}
                  >
                    {num}
                  </button>
                );
              })}
            </nav>
          )}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={playable.length <= 1 || progress <= 1}
              onClick={() => go(-1)}
              aria-label="上一页"
            >
              <ChevronLeft /> 上一页
            </Button>
            <Button
              size="sm"
              disabled={!hasAudio}
              onClick={() => void toggle()}
              aria-label={playing ? "暂停" : "播放"}
            >
              {playing ? <Pause /> : <Play />} {playing ? "暂停" : "播放"}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={playable.length <= 1 || progress >= playable.length}
              onClick={() => go(1)}
              aria-label="下一页"
            >
              下一页 <ChevronRight />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-2"
              onClick={onClose}
            >
              关闭试听
            </Button>
          </div>
        </footer>

        {clip && (images[pageNo ?? 0] || failed.includes(pageNo ?? 0)) && (
          <audio
            ref={audioRef}
            src={clip}
            autoPlay
            className="hidden"
            onLoadedMetadata={(e) => {
              e.currentTarget.playbackRate = Number(speed);
            }}
            onPlay={(e) => {
              e.currentTarget.playbackRate = Number(speed);
              setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              if (autoNext.current) go(1);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
