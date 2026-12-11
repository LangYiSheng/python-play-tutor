import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  Headphones,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Subtitles,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { NarrationAudioStatus, NarrationPage } from "@/features/materials/narration/api";
import { errorMessage, fileBlob } from "@/lib/api";
import {
  courseStudioApi,
  useCourseStudioJobs,
  type CourseStudioJob,
  type CourseVideoItem,
  type VideoChapterMeta,
} from "@/lib/course-studio-api";
import { formatTimestamp } from "@/lib/time";

export type DeckVideoStatusKind = "ready" | "stale" | "failed" | "running" | "none";

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDurationWords(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} 秒`;
  return `${mins} 分 ${secs} 秒`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface DeckVideoController {
  item: CourseVideoItem | null;
  ffmpegAvailable: boolean;
  loading: boolean;
  error: string;
  videoState: DeckVideoStatusKind;
  videoError: string;
  activeJob: CourseStudioJob | null;
  includeSubtitles: boolean;
  setIncludeSubtitles: (next: boolean) => void;
  busyAction: string;
  playablePages: number;
  totalPages: number;
  durationSeconds: number;
  bookmarks: VideoChapterMeta[];
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoUrl: string;
  videoLoading: boolean;
  streamError: string;
  currentTime: number;
  setCurrentTime: (time: number) => void;
  activeBookmarkPageNo: number | null;
  seekTo: (seconds: number, play?: boolean) => void;
  triggerExport: (force?: boolean) => Promise<void>;
  cancelExport: () => Promise<void>;
  downloadMp4: () => Promise<void>;
  downloadSubtitles: () => Promise<void>;
  reloadVideoStream: () => void;
  reloadCatalog: () => void;
}

export function useDeckVideo({
  courseId,
  materialId,
  title,
  pages,
  audioState,
  enabled = true,
  loadStream = false,
}: {
  courseId: number;
  materialId: number;
  title: string;
  pages: NarrationPage[];
  audioState: NarrationAudioStatus | null;
  enabled?: boolean;
  loadStream?: boolean;
}): DeckVideoController {
  const [item, setItem] = useState<CourseVideoItem | null>(null);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [includeSubtitles, setIncludeSubtitles] = useState(true);
  const [busyAction, setBusyAction] = useState("");

  const [videoUrl, setVideoUrl] = useState("");
  const [videoLoading, setVideoLoading] = useState(false);
  const [streamError, setStreamError] = useState("");
  const [streamReloadToken, setStreamReloadToken] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadCatalog = useCallback(
    async (signal?: AbortSignal) => {
      if (!enabled) return;
      setLoading(true);
      try {
        const res = await courseStudioApi.listVideos(courseId, signal);
        if (signal?.aborted) return;
        setFfmpegAvailable(res.ffmpeg_available !== false);
        const found = (res.items ?? []).find((it) => it.material_id === materialId) ?? null;
        setItem(found);
        if (found?.export) {
          setIncludeSubtitles(found.export.include_subtitles);
        }
        setError("");
      } catch (e) {
        if (!signal?.aborted && !isAbortError(e)) {
          setError(errorMessage(e));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [courseId, materialId, enabled],
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void loadCatalog(controller.signal);
    return () => controller.abort();
  }, [loadCatalog, enabled]);

  const onJobDone = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind !== "video_export") return;
      if (job.scope_key !== `video_export:m:${materialId}`) return;
      toast.add({
        type: "success",
        title: `视频合成完成 · ${title}`,
        description: "现在可以直接预览播放或下载 MP4。",
      });
      void loadCatalog();
    },
    [materialId, title, loadCatalog],
  );

  const onJobFailed = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind !== "video_export") return;
      if (job.scope_key !== `video_export:m:${materialId}`) return;
      if (job.status === "cancelled") {
        toast.add({ title: "已取消视频合成任务" });
      } else {
        toast.add({
          type: "error",
          title: "视频合成失败",
          description: job.error || "请检查配音或转码环境后重试。",
        });
      }
      void loadCatalog();
    },
    [materialId, loadCatalog],
  );

  const studioJobs = useCourseStudioJobs(
    enabled ? courseId : 0,
    onJobDone,
    onJobFailed,
  );

  const activeJob = useMemo(() => {
    const scope = `video_export:m:${materialId}`;
    const live = studioJobs.jobs.find(
      (j) => j.kind === "video_export" && j.scope_key === scope,
    );
    if (live) {
      if (live.status === "queued" || live.status === "running") return live;
      if (
        (live.status === "failed" || live.status === "interrupted") &&
        !live.retried
      ) {
        return live;
      }
      return null;
    }
    return item?.active_job ?? null;
  }, [studioJobs.jobs, materialId, item?.active_job]);

  const videoState: DeckVideoStatusKind = useMemo(() => {
    if (activeJob && (activeJob.status === "queued" || activeJob.status === "running")) {
      return "running";
    }
    if (
      activeJob &&
      (activeJob.status === "failed" || activeJob.status === "interrupted") &&
      !activeJob.retried
    ) {
      return "failed";
    }
    if (item?.export?.ready) {
      return item.export.stale ? "stale" : "ready";
    }
    return "none";
  }, [activeJob, item?.export]);

  const videoError =
    videoState === "failed" ? (activeJob?.error || "转码中断，请重试") : "";

  const streamPath = useMemo(() => {
    if (!loadStream || !item?.export?.ready) return null;
    return item.export.stream_url.replace(/^\/api/, "");
  }, [loadStream, item?.export]);

  const streamVersion = `${materialId}:${item?.export?.updated_at ?? ""}:${item?.export?.size_bytes ?? 0}:${streamReloadToken}`;

  useEffect(() => {
    let objectUrl = "";
    const controller = new AbortController();
    setVideoUrl("");
    setStreamError("");
    setCurrentTime(0);

    if (!streamPath) {
      setVideoLoading(false);
      return () => controller.abort();
    }

    setVideoLoading(true);
    fileBlob(streamPath, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setVideoUrl(objectUrl);
      })
      .catch((e) => {
        if (!controller.signal.aborted && !isAbortError(e)) {
          setStreamError(errorMessage(e));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setVideoLoading(false);
      });

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [streamPath, streamVersion]);

  // Compute live playable pages & bookmarks
  const audioByPage = useMemo(() => {
    const map = new Map<number, { ready: boolean; seconds: number | null }>();
    for (const p of audioState?.pages ?? []) {
      map.set(p.page_no, { ready: p.ready, seconds: p.seconds });
    }
    return map;
  }, [audioState]);

  const liveReadyPages = useMemo(
    () =>
      pages.filter(
        (p) => p.narration?.status === "accepted" && Boolean(audioByPage.get(p.page_no)?.ready),
      ),
    [pages, audioByPage],
  );

  const totalPages = pages.length || item?.total_pages || 0;
  const playablePages =
    pages.length > 0 ? liveReadyPages.length : (item?.playable_pages ?? 0);

  const bookmarks = useMemo<VideoChapterMeta[]>(() => {
    if (item?.export?.ready && item.export.chapters.length > 0) {
      return item.export.chapters;
    }
    let acc = 0;
    return liveReadyPages.map((p) => {
      const sec =
        audioByPage.get(p.page_no)?.seconds ??
        Math.max(5, Math.round((p.narration?.text.length ?? 0) / 4.2));
      const start = acc;
      acc += sec;
      return {
        page_no: p.page_no,
        title: p.digest?.title || p.title || `第 ${p.page_no} 页`,
        start_sec: start,
        end_sec: acc,
        text: p.narration?.text ?? "",
      };
    });
  }, [item?.export, liveReadyPages, audioByPage]);

  const durationSeconds = useMemo(() => {
    if (item?.export?.ready && item.export.duration_seconds > 0) {
      return item.export.duration_seconds;
    }
    if (bookmarks.length > 0) {
      return bookmarks[bookmarks.length - 1].end_sec;
    }
    return item?.estimated_seconds ?? 0;
  }, [item?.export, item?.estimated_seconds, bookmarks]);

  const activeBookmarkPageNo = useMemo(() => {
    if (!bookmarks.length || !videoUrl) return null;
    for (let i = bookmarks.length - 1; i >= 0; i -= 1) {
      if (currentTime + 0.1 >= bookmarks[i].start_sec) {
        return bookmarks[i].page_no;
      }
    }
    return bookmarks[0]?.page_no ?? null;
  }, [bookmarks, currentTime, videoUrl]);

  const seekTo = useCallback((seconds: number, play = true) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, seconds);
    setCurrentTime(Math.max(0, seconds));
    if (play) {
      void el.play().catch(() => undefined);
    }
  }, []);

  const triggerExport = useCallback(
    async (force = false) => {
      if (busyAction) return;
      setBusyAction("export");
      setError("");
      try {
        const res = await courseStudioApi.exportMaterialVideo(courseId, materialId, {
          include_subtitles: includeSubtitles,
          force,
        });
        if (res.already_current) {
          toast.add({ title: "当前讲解视频已是最新版本", type: "info" });
        } else {
          toast.add({
            title: "已提交讲解视频合成任务",
            description: "后台合成完成后将自动刷新播放预览。",
            type: "info",
          });
        }
        studioJobs.refresh();
        void loadCatalog();
      } catch (e) {
        const msg = errorMessage(e);
        setError(msg);
        toast.add({ title: msg, type: "error" });
      } finally {
        setBusyAction("");
      }
    },
    [busyAction, courseId, materialId, includeSubtitles, studioJobs, loadCatalog],
  );

  const cancelExport = useCallback(async () => {
    if (!activeJob || busyAction) return;
    setBusyAction("cancel");
    try {
      await courseStudioApi.cancelJob(courseId, activeJob.id);
      toast.add({ title: "已请求取消视频合成" });
      studioJobs.refresh();
      void loadCatalog();
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusyAction("");
    }
  }, [activeJob, busyAction, courseId, studioJobs, loadCatalog]);

  const downloadMp4 = useCallback(async () => {
    if (busyAction) return;
    setBusyAction("download-mp4");
    try {
      await courseStudioApi.downloadVideoMp4(courseId, materialId, title);
      toast.add({ title: "已开始下载 MP4 视频", type: "success" });
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusyAction("");
    }
  }, [busyAction, courseId, materialId, title]);

  const downloadSubtitles = useCallback(async () => {
    if (busyAction) return;
    setBusyAction("download-srt");
    try {
      await courseStudioApi.downloadVideoSubtitles(courseId, materialId, title);
      toast.add({ title: "已开始下载 .srt 字幕文件", type: "success" });
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setBusyAction("");
    }
  }, [busyAction, courseId, materialId, title]);

  return {
    item,
    ffmpegAvailable,
    loading,
    error,
    videoState,
    videoError,
    activeJob,
    includeSubtitles,
    setIncludeSubtitles,
    busyAction,
    playablePages,
    totalPages,
    durationSeconds,
    bookmarks,
    videoRef,
    videoUrl,
    videoLoading,
    streamError,
    currentTime,
    setCurrentTime,
    activeBookmarkPageNo,
    seekTo,
    triggerExport,
    cancelExport,
    downloadMp4,
    downloadSubtitles,
    reloadVideoStream: () => setStreamReloadToken((n) => n + 1),
    reloadCatalog: () => void loadCatalog(),
  };
}

export function DeckVideoStage({
  video,
  page,
  totalPages,
  previousPage,
  nextPage,
  pageImage,
  imageFailed = false,
  onImageError,
  onSelectPage,
  onListenAll,
}: {
  video: DeckVideoController;
  page: NarrationPage;
  totalPages: number;
  previousPage: number | null;
  nextPage: number | null;
  pageImage?: string;
  imageFailed?: boolean;
  onImageError?: () => void;
  onSelectPage: (pageNo: number) => void;
  onListenAll: () => void;
}) {
  const exp = video.item?.export ?? null;
  const pageBookmark = video.bookmarks.find((b) => b.page_no === page.page_no);
  const inVideo = Boolean(pageBookmark);
  const pageTitle = page.digest?.title || page.title || `第 ${page.page_no} 页`;
  const scriptExcerpt = (page.narration?.text ?? "").trim();
  const [subtitleExpanded, setSubtitleExpanded] = useState(false);
  const [subtitleTruncated, setSubtitleTruncated] = useState(false);
  const subtitleRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    setSubtitleExpanded(false);
  }, [page.page_no]);

  useEffect(() => {
    if (!inVideo || !video.includeSubtitles || !scriptExcerpt) {
      setSubtitleTruncated(false);
      return;
    }
    const el = subtitleRef.current;
    if (!el) return;
    const measure = () => {
      if (subtitleExpanded) return;
      const measuredOverflow = el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1;
      setSubtitleTruncated(
        measuredOverflow || (el.clientHeight === 0 && scriptExcerpt.length > 56),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [inVideo, video.includeSubtitles, scriptExcerpt, subtitleExpanded]);

  return (
    <div className="flex min-w-0 flex-col gap-2 lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Top stage bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            disabled={!previousPage}
            aria-label="上一页"
            onClick={() => previousPage && onSelectPage(previousPage)}
          >
            <ChevronLeft />
          </Button>
          <span className="px-1.5 font-medium tabular-nums">
            第 {page.page_no} / {totalPages} 页
          </span>
          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            disabled={!nextPage}
            aria-label="下一页"
            onClick={() => nextPage && onSelectPage(nextPage)}
          >
            <ChevronRight />
          </Button>
        </div>

        <div className="flex items-center gap-2 text-muted-foreground tabular-nums">
          {exp?.ready ? (
            <>
              <Badge
                variant={exp.stale ? "warning" : "secondary"}
                className={cn(
                  "h-5 px-1.5 text-[11px]",
                  !exp.stale && "border-border/75 bg-muted/60 text-muted-foreground",
                )}
              >
                {exp.stale ? "旧版 MP4" : "MP4 已就绪"}
              </Badge>
              <span>
                {exp.include_subtitles ? "含硬字幕" : "无字幕"} · {formatBytes(exp.size_bytes)} ·{" "}
                {formatDuration(exp.duration_seconds)}
              </span>
            </>
          ) : (
            <span>讲解视频预览</span>
          )}
        </div>
      </div>

      {/* Center video viewport */}
      <div className="flex min-h-[340px] flex-1 flex-col items-center justify-center overflow-hidden rounded-lg border bg-slate-950 text-slate-50 lg:min-h-0">
        {exp?.ready && video.videoUrl ? (
          <video
            ref={video.videoRef}
            controls
            src={video.videoUrl}
            className="h-full max-h-full w-full bg-black object-contain"
            onTimeUpdate={(e) => video.setCurrentTime(e.currentTarget.currentTime)}
          />
        ) : exp?.ready && video.videoLoading ? (
          <div className="flex flex-col items-center gap-2 text-xs text-slate-300">
            <Loader2 className="size-6 animate-spin" />
            <span>正在加载合成视频…</span>
          </div>
        ) : exp?.ready && video.streamError ? (
          <div className="flex max-w-sm flex-col items-center gap-3 px-4 text-center">
            <AlertTriangle className="size-6 text-amber-400" />
            <p className="text-xs text-slate-200">{video.streamError}</p>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={video.reloadVideoStream}
            >
              <RefreshCw /> 重新加载视频
            </Button>
          </div>
        ) : (
          <div className="flex h-full w-full flex-col justify-between p-3.5">
            <div className="flex shrink-0 items-center justify-between gap-2 pb-2 text-xs text-slate-300">
              <span>
                {video.videoState === "running"
                  ? "正在后台合成视频…"
                  : "尚未合成 MP4 视频 · 当前页画面与字幕预览"}
              </span>
              <span className="shrink-0 tabular-nums">
                可收录 {video.playablePages} / {video.totalPages} 页 · 约{" "}
                {formatDuration(video.durationSeconds)}
              </span>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md bg-black/80">
              {pageImage && !imageFailed ? (
                <img
                  src={pageImage}
                  alt={`第 ${page.page_no} 页视频画面预览`}
                  onError={() => onImageError?.()}
                  className="max-h-full max-w-full object-contain"
                />
              ) : pageImage === "" && !imageFailed ? (
                <div className="flex flex-col items-center gap-2 px-4 text-center text-xs text-slate-300">
                  <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  <span>正在加载第 {page.page_no} 页画面…</span>
                </div>
              ) : (
                <div className="space-y-1.5 px-4 py-6 text-center">
                  <div className="text-base font-semibold text-white">
                    P{page.page_no} · {pageTitle}
                  </div>
                  <p className="text-xs text-slate-400">当前页暂无法加载幻灯片图像</p>
                </div>
              )}

              {/* WYSIWYG subtitle bar preview */}
              <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
                {!inVideo ? (
                  <p className="rounded-md bg-amber-950/85 px-3 py-1.5 text-center text-xs text-amber-100 shadow-sm ring-1 ring-amber-400/40 backdrop-blur-[2px]">
                    这一页讲稿尚未接受或尚未配音，合成视频时暂不会收录本页。
                  </p>
                ) : video.includeSubtitles && scriptExcerpt ? (
                  <div className="pointer-events-auto flex max-w-[92%] flex-col items-center rounded-md bg-black/80 px-3.5 py-2 text-center shadow-sm ring-1 ring-white/15 backdrop-blur-[2px]">
                    <p
                      ref={subtitleRef}
                      aria-label="字幕叠加预览"
                      className={cn(
                        "w-full text-xs leading-5 text-white",
                        subtitleExpanded
                          ? "max-h-32 overflow-y-auto overscroll-contain pr-2 pb-3 whitespace-pre-wrap [color-scheme:dark] [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.35)_transparent] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/30 [&::-webkit-scrollbar-thumb:hover]:bg-white/50"
                          : "line-clamp-2 overflow-hidden",
                      )}
                    >
                      {scriptExcerpt}
                    </p>
                    {(subtitleTruncated || subtitleExpanded) && (
                      <button
                        type="button"
                        aria-expanded={subtitleExpanded}
                        onClick={() => setSubtitleExpanded((prev) => !prev)}
                        className="mt-1 inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                      >
                        {subtitleExpanded ? "收起" : "展开全文"}
                      </button>
                    )}
                  </div>
                ) : !video.includeSubtitles ? (
                  <span className="rounded bg-black/60 px-2.5 py-1 text-[11px] text-slate-200 ring-1 ring-white/10">
                    已关闭硬字幕叠加
                  </span>
                ) : null}
              </div>
            </div>

            <div className="mt-2.5 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5">
              {video.playablePages === 0 ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span className="inline-flex" title="暂无已合成配音页" />
                    }
                  >
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      disabled
                      title="暂无已合成配音页"
                    >
                      <Headphones /> 试听连播
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>暂无已合成配音页</TooltipContent>
                </Tooltip>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={onListenAll}
                >
                  <Headphones /> 试听连播
                </Button>
              )}
              <span className="text-[11px] text-slate-400">
                {video.videoState === "running"
                  ? "视频正在后台合成，可在右侧查看进度"
                  : video.playablePages === 0
                    ? "暂无已合成配音页，请先接受讲稿并合成配音"
                    : "确认右侧字幕设置后即可合成 MP4"}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function DeckVideoPanel({
  video,
  currentPageNo,
  onSelectPage,
  onOpenVideoManager,
}: {
  video: DeckVideoController;
  currentPageNo: number | null;
  onSelectPage: (pageNo: number) => void;
  onOpenVideoManager?: () => void;
}) {
  const exp = video.item?.export ?? null;
  const isRunning = video.videoState === "running";
  const job = video.activeJob;
  const jobPct =
    job && job.progress.total > 0
      ? Math.min(99, Math.round((job.progress.done / job.progress.total) * 100))
      : 0;

  return (
    <div className="space-y-3 text-xs">
      <ErrorNotice message={video.error} />

      <div className="rounded-lg border bg-muted/25 p-2.5 leading-relaxed text-muted-foreground">
        1280×720 H.264 MP4。收录所有已接受且已配音页面：当前{" "}
        <strong className="text-foreground tabular-nums">
          {video.playablePages} / {video.totalPages}
        </strong>{" "}
        页可用，约{" "}
        <strong className="text-foreground tabular-nums">
          {formatDurationWords(video.durationSeconds)}
        </strong>
        。
      </div>

      {!video.ffmpegAvailable && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertTitle>服务端未启用视频转码</AlertTitle>
          <AlertDescription>
            未检测到 ffmpeg，暂不支持在线合成 MP4 视频。
          </AlertDescription>
        </Alert>
      )}

      {video.videoState === "failed" && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>上次合成失败</AlertTitle>
          <AlertDescription>{video.videoError}</AlertDescription>
        </Alert>
      )}

      {video.videoState === "stale" && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertTitle>视频待更新</AlertTitle>
          <AlertDescription>
            讲稿或配音有改动，当前 MP4 还是{" "}
            {exp?.updated_at ? formatTimestamp(exp.updated_at) : "旧"} 版本，建议重新合成。
          </AlertDescription>
        </Alert>
      )}

      {isRunning && job && (
        <div className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              {job.status === "queued" ? "排队等待合成…" : `正在合成 MP4（${jobPct}%）`}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={Boolean(video.busyAction)}
              onClick={() => void video.cancelExport()}
            >
              <Square className="size-3" /> 取消
            </Button>
          </div>
          {job.progress.message && (
            <p className="text-[11px] text-muted-foreground">{job.progress.message}</p>
          )}
        </div>
      )}

      <label className="flex cursor-pointer items-center gap-2 rounded-md border bg-background px-2.5 py-2 select-none">
        <Checkbox
          checked={video.includeSubtitles}
          disabled={isRunning || Boolean(video.busyAction)}
          onCheckedChange={(checked) => video.setIncludeSubtitles(Boolean(checked))}
        />
        <span className="text-xs text-foreground">烧录硬字幕（字幕取自已接受讲稿）</span>
      </label>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={
            video.playablePages === 0 ||
            !video.ffmpegAvailable ||
            isRunning ||
            Boolean(video.busyAction)
          }
          title={
            video.playablePages === 0
              ? "请先接受讲稿并合成配音"
              : undefined
          }
          onClick={() =>
            void video.triggerExport(
              video.videoState === "ready" ||
                video.videoState === "stale" ||
                video.videoState === "failed",
            )
          }
        >
          {video.busyAction === "export" || isRunning ? (
            <Loader2 className="animate-spin" />
          ) : video.videoState === "failed" || video.videoState === "ready" ? (
            <RefreshCw />
          ) : (
            <Film />
          )}
          <span>
            {video.videoState === "failed"
              ? "重试合成 MP4"
              : video.videoState === "ready"
                ? "重新合成 MP4"
                : video.videoState === "stale"
                  ? "合成最新版本"
                  : "合成 MP4"}
          </span>
        </Button>

        {onOpenVideoManager && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={onOpenVideoManager}
          >
            <ExternalLink /> 视频管理
          </Button>
        )}
      </div>

      {exp?.ready ? (
        <div className="space-y-1.5 rounded-lg border bg-muted/15 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={Boolean(video.busyAction)}
              onClick={() => void video.downloadMp4()}
            >
              <Download /> 下载 MP4
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={Boolean(video.busyAction)}
              onClick={() => void video.downloadSubtitles()}
            >
              <Subtitles /> 导出字幕 .srt
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            上次合成：{exp.updated_at ? formatTimestamp(exp.updated_at) : "—"} ·{" "}
            {formatBytes(exp.size_bytes)} · {exp.page_count} 页
          </p>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {video.videoState === "failed"
            ? "请核对失败提示后重新合成。"
            : "还没有合成过视频。"}
        </p>
      )}

      {/* Per-page bookmarks */}
      <div className="space-y-1.5 border-t pt-2.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
          <span>按页书签</span>
          <span className="tabular-nums">{video.bookmarks.length} 页</span>
        </div>
        {video.bookmarks.length === 0 ? (
          <p className="rounded-md border border-dashed p-3 text-center text-muted-foreground">
            暂无可收录页面，请先接受讲稿并合成配音。
          </p>
        ) : (
          <ul className="space-y-1">
            {video.bookmarks.map((bm) => {
              const isPlayingHere = video.activeBookmarkPageNo === bm.page_no;
              const isSelectedPage = currentPageNo === bm.page_no;
              return (
                <li key={bm.page_no}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPage(bm.page_no);
                      if (video.videoUrl) {
                        video.seekTo(bm.start_sec, true);
                      }
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left transition-colors",
                      isPlayingHere || isSelectedPage
                        ? "border-primary/50 bg-primary/8 font-medium text-foreground"
                        : "border-transparent hover:bg-muted/70 text-foreground/85",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {isPlayingHere && (
                        <Play className="size-3 shrink-0 fill-primary text-primary" />
                      )}
                      <span className="shrink-0 font-semibold text-primary tabular-nums">
                        P{bm.page_no}
                      </span>
                      <span className="min-w-0 truncate">{bm.title}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {formatDuration(bm.start_sec)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
