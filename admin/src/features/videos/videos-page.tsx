import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Film,
  Headphones,
  Layers,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Subtitles,
} from "lucide-react";
import { Empty, ErrorNotice, Loading } from "@/components/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { NarrationPlayer } from "@/features/materials/narration/player";
import { download, errorMessage, fileBlob } from "@/lib/api";
import {
  courseStudioApi,
  useCourseStudioJobs,
  type CourseStudioJob,
  type CourseVideoItem,
  type CourseVideosResponse,
  type VideoChapterMeta,
} from "@/lib/course-studio-api";
import { formatTimestamp } from "@/lib/time";

type FilterMode = "all" | "ready" | "pending" | "uploaded";

const PLAYBACK_SPEEDS = ["0.75", "1", "1.25", "1.5", "2"] as const;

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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function sanitizeFilename(title: string): string {
  return title.replace(/[\\/:*?"<>|\r\n]+/g, "_").trim() || "课程视频";
}

function findActiveChapter(chapters: VideoChapterMeta[], currentTime: number): VideoChapterMeta | null {
  if (!chapters.length) return null;
  for (let i = chapters.length - 1; i >= 0; i -= 1) {
    if (currentTime + 0.08 >= chapters[i].start_sec) {
      return chapters[i];
    }
  }
  return chapters[0] ?? null;
}

function itemBadge(
  item: CourseVideoItem,
  liveJob: CourseStudioJob | null,
): { label: string; tone: "ready" | "stale" | "running" | "pending" | "muted" | "uploaded" } {
  if (item.source_type === "uploaded_video") {
    return item.status === "ready"
      ? { label: "原视频", tone: "uploaded" }
      : { label: "处理中", tone: "muted" };
  }
  if (liveJob && (liveJob.status === "queued" || liveJob.status === "running")) {
    const pct =
      liveJob.progress.total > 0
        ? Math.min(99, Math.round((liveJob.progress.done / liveJob.progress.total) * 100))
        : 0;
    return {
      label: liveJob.status === "queued" ? "排队中" : `合成中 ${pct}%`,
      tone: "running",
    };
  }
  if (item.export?.ready) {
    return item.export.stale
      ? { label: "需重新合成", tone: "stale" }
      : { label: "已合成 MP4", tone: "ready" };
  }
  if (item.status !== "ready") {
    return { label: "课件处理中", tone: "muted" };
  }
  if (item.playable_pages > 0) {
    return { label: `待合成 · ${item.playable_pages}页`, tone: "pending" };
  }
  return { label: "未配音", tone: "muted" };
}

function badgeClass(tone: ReturnType<typeof itemBadge>["tone"]): string {
  switch (tone) {
    case "ready":
      return "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300";
    case "stale":
      return "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300";
    case "running":
      return "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300";
    case "uploaded":
      return "bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300";
    case "pending":
      return "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300";
    default:
      return "bg-muted/70 text-muted-foreground";
  }
}

export function VideosPage({
  courseId,
  routeSearch = "",
  onOpenCourseware,
}: {
  courseId: number;
  routeSearch?: string;
  onOpenCourseware?: (materialId: number) => void;
}) {
  const [catalog, setCatalog] = useState<CourseVideosResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [treeOpen, setTreeOpen] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [selectedId, setSelectedId] = useState<number | null>(() => {
    const raw = new URLSearchParams(routeSearch).get("material");
    const parsed = raw && /^\d+$/.test(raw) ? Number(raw) : null;
    return parsed && parsed > 0 ? parsed : null;
  });
  const [includeSubtitles, setIncludeSubtitles] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [listeningItem, setListeningItem] = useState<CourseVideoItem | null>(null);

  // Video playback state
  const [videoUrl, setVideoUrl] = useState("");
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [videoReloadToken, setVideoReloadToken] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(
    () => localStorage.getItem("teacher-video-speed") ?? "1",
  );
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Sync URL ?material=... deep link
  useEffect(() => {
    const raw = new URLSearchParams(routeSearch).get("material");
    if (raw && /^\d+$/.test(raw)) {
      const parsed = Number(raw);
      if (parsed > 0) setSelectedId(parsed);
    }
  }, [routeSearch]);

  const loadCatalog = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await courseStudioApi.listVideos(courseId, signal);
        if (signal?.aborted) return;
        setCatalog(res);
        setError("");
      } catch (e) {
        if (!signal?.aborted && !isAbortError(e)) {
          setError(errorMessage(e));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [courseId],
  );

  useEffect(() => {
    setLoading(true);
    setCatalog(null);
    const controller = new AbortController();
    void loadCatalog(controller.signal);
    return () => controller.abort();
  }, [loadCatalog]);

  const onVideoJobDone = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind !== "video_export") return;
      const title = typeof job.result?.material_title === "string" ? job.result.material_title : "课件视频";
      toast.add({
        type: "success",
        title: `视频合成完成 · ${title}`,
        description: "现在可以直接在线观看或导出下载 MP4。",
      });
      void loadCatalog();
    },
    [loadCatalog],
  );

  const onVideoJobFailed = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind !== "video_export") return;
      if (job.status === "cancelled") {
        toast.add({ title: "已取消视频合成任务" });
      } else {
        toast.add({
          type: "error",
          title: "视频合成失败",
          description: job.error || "请检查配音文件或 ffmpeg 配置后重试。",
        });
      }
      void loadCatalog();
    },
    [loadCatalog],
  );

  const studioJobs = useCourseStudioJobs(courseId, onVideoJobDone, onVideoJobFailed);

  // Map live CourseStudioJob(kind === "video_export") by material_id from scope_key "video_export:m:{id}"
  const liveJobByMaterial = useMemo(() => {
    const map = new Map<number, CourseStudioJob>();
    for (const job of studioJobs.jobs) {
      if (job.kind !== "video_export") continue;
      const match = /^video_export:m:(\d+)$/.exec(job.scope_key);
      if (!match) continue;
      const mid = Number(match[1]);
      if (!map.has(mid)) {
        map.set(mid, job);
      }
    }
    return map;
  }, [studioJobs.jobs]);

  const items = useMemo(() => catalog?.items ?? [], [catalog]);
  const chapters = useMemo(() => catalog?.chapters ?? [], [catalog]);
  const chapterById = useMemo(() => new Map(chapters.map((ch) => [ch.id, ch])), [chapters]);

  // Select first playable or first item by default
  const effectiveSelectedId = useMemo(() => {
    if (selectedId !== null && items.some((it) => it.material_id === selectedId)) {
      return selectedId;
    }
    const firstReady = items.find(
      (it) =>
        (it.source_type === "narrated_deck" && it.export?.ready) ||
        (it.source_type === "uploaded_video" && it.status === "ready"),
    );
    return firstReady?.material_id ?? items[0]?.material_id ?? null;
  }, [items, selectedId]);

  const selectedItem = useMemo(
    () => items.find((it) => it.material_id === effectiveSelectedId) ?? null,
    [items, effectiveSelectedId],
  );

  const selectedJob = useMemo(() => {
    if (!selectedItem) return null;
    const live = liveJobByMaterial.get(selectedItem.material_id);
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
    return selectedItem.active_job;
  }, [selectedItem, liveJobByMaterial]);

  const selectedJobActive = Boolean(
    selectedJob && (selectedJob.status === "queued" || selectedJob.status === "running"),
  );

  // Sync includeSubtitles toggle with selected item's last export preference
  useEffect(() => {
    if (selectedItem?.export) {
      setIncludeSubtitles(selectedItem.export.include_subtitles);
    }
  }, [selectedItem?.material_id, selectedItem?.export]);

  // Determine the streamable MP4 URL for the selected video
  const activeVideoPath = useMemo(() => {
    if (!selectedItem) return null;
    if (selectedItem.source_type === "uploaded_video") {
      return selectedItem.media_url ? selectedItem.media_url.replace(/^\/api/, "") : null;
    }
    if (selectedItem.export?.ready) {
      return selectedItem.export.stream_url.replace(/^\/api/, "");
    }
    return null;
  }, [selectedItem]);

  const activeVideoVersion = useMemo(() => {
    if (!selectedItem) return "";
    return `${selectedItem.material_id}:${selectedItem.export?.updated_at ?? ""}:${selectedItem.export?.size_bytes ?? selectedItem.size_bytes}:${videoReloadToken}`;
  }, [selectedItem, videoReloadToken]);

  // Fetch video blob with Bearer auth so <video> plays smoothly without leaking tokens in URL
  useEffect(() => {
    let objectUrl = "";
    const controller = new AbortController();
    setVideoUrl("");
    setVideoBlob(null);
    setVideoError("");
    setCurrentTime(0);

    if (!activeVideoPath) {
      setVideoLoading(false);
      return () => controller.abort();
    }

    setVideoLoading(true);
    fileBlob(activeVideoPath, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setVideoBlob(blob);
        setVideoUrl(objectUrl);
      })
      .catch((e) => {
        if (!controller.signal.aborted && !isAbortError(e)) {
          setVideoError(errorMessage(e));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setVideoLoading(false);
      });

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeVideoPath, activeVideoVersion]);

  useEffect(() => {
    const el = videoRef.current;
    if (el) {
      const rate = Number(playbackSpeed);
      if (Number.isFinite(rate) && rate > 0) el.playbackRate = rate;
    }
  }, [playbackSpeed, videoUrl]);

  // Stats & batch eligibility
  const stats = useMemo(() => {
    let readyMp4 = 0;
    let pendingOrStale = 0;
    let uploaded = 0;
    let running = 0;
    for (const item of items) {
      const live = liveJobByMaterial.get(item.material_id) ?? item.active_job;
      if (live && (live.status === "queued" || live.status === "running")) {
        running += 1;
      }
      if (item.source_type === "uploaded_video") {
        if (item.status === "ready") uploaded += 1;
      } else if (item.export?.ready) {
        readyMp4 += 1;
        if (item.export.stale && item.playable_pages > 0) pendingOrStale += 1;
      } else if (item.status === "ready" && item.playable_pages > 0) {
        pendingOrStale += 1;
      }
    }
    return { total: items.length, readyMp4, pendingOrStale, uploaded, running };
  }, [items, liveJobByMaterial]);

  // Filtered + chapter-grouped items for left directory
  const groupedItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (needle && !item.title.toLowerCase().includes(needle)) return false;
      if (filter === "ready") {
        return (
          (item.source_type === "narrated_deck" && Boolean(item.export?.ready)) ||
          (item.source_type === "uploaded_video" && item.status === "ready")
        );
      }
      if (filter === "pending") {
        return (
          item.source_type === "narrated_deck" &&
          item.status === "ready" &&
          item.playable_pages > 0 &&
          (!item.export?.ready || item.export.stale)
        );
      }
      if (filter === "uploaded") {
        return item.source_type === "uploaded_video";
      }
      return true;
    });

    const groups: { key: string; label: string; items: CourseVideoItem[] }[] = [];
    const byChapter = new Map<number, CourseVideoItem[]>();
    const unassigned: CourseVideoItem[] = [];
    for (const item of filtered) {
      const firstCh = item.chapter_ids[0];
      if (firstCh !== undefined && chapterById.has(firstCh)) {
        const list = byChapter.get(firstCh) ?? [];
        list.push(item);
        byChapter.set(firstCh, list);
      } else {
        unassigned.push(item);
      }
    }
    for (const ch of chapters) {
      const list = byChapter.get(ch.id);
      if (list?.length) {
        groups.push({
          key: `ch-${ch.id}`,
          label: `第 ${ch.order_index} 章 · ${ch.title}`,
          items: list,
        });
      }
    }
    if (unassigned.length) {
      groups.push({ key: "unassigned", label: "未归属章节", items: unassigned });
    }
    return groups;
  }, [items, query, filter, chapters, chapterById]);

  const activeChapters = useMemo(
    () => selectedItem?.export?.chapters ?? [],
    [selectedItem],
  );
  const currentChapter = useMemo(
    () => findActiveChapter(activeChapters, currentTime),
    [activeChapters, currentTime],
  );

  function selectItem(id: number) {
    setSelectedId(id);
    const url = new URL(location.href);
    url.searchParams.set("material", String(id));
    history.replaceState(history.state, "", url);
  }

  function seekTo(seconds: number) {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, seconds);
    setCurrentTime(seconds);
    void el.play().catch(() => {});
  }

  function handleSpeedChange(next: string) {
    setPlaybackSpeed(next);
    localStorage.setItem("teacher-video-speed", next);
  }

  async function triggerExport(item: CourseVideoItem, force = false) {
    setBusyAction(`export:${item.material_id}`);
    try {
      const res = await courseStudioApi.exportMaterialVideo(courseId, item.material_id, {
        include_subtitles: includeSubtitles,
        force,
      });
      if (res.already_current) {
        toast.add({
          type: "success",
          title: "视频已是最新版本",
          description: "无需重新合成，可直接观看或下载 MP4。",
        });
        await loadCatalog();
      } else {
        toast.add({
          title: `已开始合成 MP4 · ${item.title}`,
          description: includeSubtitles ? "正在服务端渲染画面、烧录字幕并封装 MP4…" : "正在服务端渲染画面并封装 MP4…",
        });
        studioJobs.refresh();
        await loadCatalog();
      }
    } catch (e) {
      toast.add({ type: "error", title: "发起视频合成失败", description: errorMessage(e) });
    } finally {
      setBusyAction("");
    }
  }

  async function triggerBatchExport() {
    setBusyAction("batch");
    try {
      const res = await courseStudioApi.exportVideosBatch(courseId, {
        include_subtitles: includeSubtitles,
        force: false,
      });
      if (res.enqueued.length > 0) {
        toast.add({
          type: "success",
          title: `已批量提交 ${res.enqueued.length} 个视频合成任务`,
          description:
            res.skipped_ready > 0 ? `已跳过 ${res.skipped_ready} 个最新视频，后台将逐个合成。` : "后台将逐个合成，可随时离开页面。",
        });
        studioJobs.refresh();
        await loadCatalog();
      } else {
        toast.add({
          title: "没有需要合成的视频",
          description:
            res.skipped_running > 0
              ? `当前已有 ${res.skipped_running} 个合成任务在队列中。`
              : "所有已配音课件的视频均已是最新版本。",
        });
      }
    } catch (e) {
      toast.add({ type: "error", title: "批量合成失败", description: errorMessage(e) });
    } finally {
      setBusyAction("");
    }
  }

  async function handleCancelJob(job: CourseStudioJob) {
    setBusyAction(`cancel:${job.id}`);
    try {
      await courseStudioApi.cancelJob(courseId, job.id);
      toast.add({ title: "已请求取消合成任务" });
      studioJobs.refresh();
      await loadCatalog();
    } catch (e) {
      toast.add({ type: "error", title: "取消任务失败", description: errorMessage(e) });
    } finally {
      setBusyAction("");
    }
  }

  async function handleDownloadMp4(item: CourseVideoItem) {
    const filename = `${sanitizeFilename(item.title)}.mp4`;
    if (selectedItem?.material_id === item.material_id && videoBlob) {
      download(videoBlob, filename);
      toast.add({ type: "success", title: "已开始下载 MP4", description: filename });
      return;
    }
    setBusyAction(`download:${item.material_id}`);
    try {
      if (item.source_type === "uploaded_video" && item.media_url) {
        const blob = await fileBlob(item.media_url.replace(/^\/api/, ""));
        download(blob, filename);
      } else {
        await courseStudioApi.downloadVideoMp4(courseId, item.material_id, sanitizeFilename(item.title));
      }
      toast.add({ type: "success", title: "已开始下载 MP4", description: filename });
    } catch (e) {
      toast.add({ type: "error", title: "导出下载失败", description: errorMessage(e) });
    } finally {
      setBusyAction("");
    }
  }

  async function handleDownloadSubtitles(item: CourseVideoItem) {
    setBusyAction(`srt:${item.material_id}`);
    try {
      await courseStudioApi.downloadVideoSubtitles(courseId, item.material_id, sanitizeFilename(item.title));
      toast.add({ type: "success", title: "已导出同步字幕 (.srt)" });
    } catch (e) {
      toast.add({ type: "error", title: "字幕导出失败", description: errorMessage(e) });
    } finally {
      setBusyAction("");
    }
  }

  if (loading && !catalog) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Loading />
      </div>
    );
  }

  const ffmpegAvailable = catalog?.ffmpeg_available ?? true;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:h-full lg:flex-row lg:overflow-hidden">
      {treeOpen && (
        <aside
          aria-label="课程视频目录"
          className="flex min-h-0 max-h-[45vh] w-full shrink-0 flex-col gap-2 border-b border-border/60 p-2.5 lg:h-full lg:max-h-none lg:w-72 lg:border-r lg:border-b-0"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 px-0.5">
                <Film className="size-3.5 text-muted-foreground" />
                <h2 className="text-xs font-medium text-muted-foreground">课程视频</h2>
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                  {stats.total}
                </Badge>
              </div>
              <div className="flex items-center gap-0.5">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="刷新视频列表"
                  title="刷新视频列表"
                  onClick={() => void loadCatalog()}
                >
                  <RefreshCw className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-label="收起左侧视频目录"
                  title="收起左侧目录"
                  onClick={() => setTreeOpen(false)}
                >
                  <PanelLeftClose /> 收起
                </Button>
              </div>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索课件或视频标题…"
                aria-label="搜索课程视频"
                className="h-8 pl-8 text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-1" role="group" aria-label="筛选视频状态">
              {(
                [
                  ["all", `全部 (${stats.total})`],
                  ["ready", `可播放 (${stats.readyMp4 + stats.uploaded})`],
                  ["pending", `待合成 (${stats.pendingOrStale})`],
                  ["uploaded", `原视频 (${stats.uploaded})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    filter === key
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {stats.pendingOrStale > 0 && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="w-full justify-center"
                disabled={!ffmpegAvailable || busyAction === "batch"}
                onClick={() => void triggerBatchExport()}
              >
                {busyAction === "batch" ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Sparkles />
                )}
                <span>批量合成待更新视频（{stats.pendingOrStale}）</span>
              </Button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pt-1">
            {groupedItems.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                {items.length === 0
                  ? "本课程暂无课件或视频，请先到「章节与课件」上传。"
                  : "没有匹配当前筛选条件的视频。"}
              </p>
            ) : (
              <div className="space-y-3">
                {groupedItems.map((group) => (
                  <section key={group.key} className="space-y-1">
                    <h3 className="truncate px-2 text-[11px] font-medium text-muted-foreground">
                      {group.label}
                    </h3>
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const liveJob = liveJobByMaterial.get(item.material_id) ?? item.active_job;
                        const badge = itemBadge(item, liveJob);
                        const active = item.material_id === effectiveSelectedId;
                        const dur =
                          item.export?.duration_seconds ||
                          (item.source_type === "narrated_deck" ? item.estimated_seconds : 0);
                        return (
                          <button
                            key={item.material_id}
                            type="button"
                            onClick={() => selectItem(item.material_id)}
                            className={`flex w-full flex-col gap-1 rounded-md px-2.5 py-2 text-left transition-colors ${
                              active
                                ? "bg-muted font-medium text-foreground"
                                : "text-foreground/90 hover:bg-muted/50"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="line-clamp-2 text-xs font-medium leading-snug">
                                {item.title}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                              <span
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${badgeClass(badge.tone)}`}
                              >
                                {badge.tone === "running" && (
                                  <Loader2 className="size-2.5 animate-spin" />
                                )}
                                {badge.tone === "ready" && <CheckCircle2 className="size-2.5" />}
                                {badge.label}
                              </span>
                              <span className="text-muted-foreground tabular-nums">
                                {dur > 0 ? formatDuration(dur) : ""}
                                {dur > 0 && item.size_bytes > 0 ? " · " : ""}
                                {item.size_bytes > 0 ? formatBytes(item.size_bytes) : ""}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
        </aside>
      )}

      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 lg:h-full lg:overflow-hidden">
        <ErrorNotice message={error} />

        {!selectedItem ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8">
            <Empty title="本课程暂无可观看的视频或配音课件" />
            <p className="mt-2 max-w-md text-center text-xs text-muted-foreground">
              上传 PPT/PDF 并在「章节与课件」完成口播配音后，即可在此集中合成标准 MP4、在线观看并一键导出下载；直接上传的 MP4 视频也会在此统一展示。
            </p>
          </div>
        ) : (
          <>
            <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5 lg:flex-nowrap">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {!treeOpen && (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    aria-label="展开视频目录"
                    onClick={() => setTreeOpen(true)}
                  >
                    <PanelLeftOpen />
                    <span>展开目录</span>
                  </Button>
                )}
                <h2 className="min-w-0 truncate text-base font-semibold" title={selectedItem.title}>
                  {selectedItem.title}
                </h2>
                <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[11px]">
                  {selectedItem.source_type === "uploaded_video" ? "上传视频" : "讲解视频"}
                </Badge>
                {selectedItem.export?.ready && (
                  <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums 2xl:inline-flex">
                    <Clock className="size-3.5" />
                    {formatDuration(selectedItem.export.duration_seconds)} · {formatBytes(selectedItem.export.size_bytes)}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {selectedItem.source_type === "narrated_deck" && (() => {
                  const needsResynth = Boolean(
                    selectedItem.export?.ready &&
                      (selectedItem.export.stale ||
                        selectedItem.export.include_subtitles !== includeSubtitles),
                  );
                  return (
                    <>
                      <label
                        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border bg-background px-2 text-xs text-muted-foreground hover:text-foreground"
                        title="开启后将同步中文字幕烧录到导出的 MP4 画面底部"
                      >
                        <input
                          type="checkbox"
                          className="size-3.5 accent-primary"
                          checked={includeSubtitles}
                          disabled={selectedJobActive}
                          onChange={(e) => setIncludeSubtitles(e.target.checked)}
                        />
                        <Subtitles className="size-3.5" />
                        <span>烧录字幕</span>
                      </label>

                      <Button
                        type="button"
                        size="xs"
                        variant={!selectedItem.export?.ready || needsResynth ? "default" : "outline"}
                        title={
                          needsResynth
                            ? "字幕设置或课件配音已变更，点击按当前设置重新合成 MP4"
                            : selectedItem.export?.ready
                              ? "按当前设置重新合成 MP4"
                              : "合成可在线观看与下载的标准 MP4 视频"
                        }
                        disabled={
                          !ffmpegAvailable ||
                          selectedJobActive ||
                          selectedItem.status !== "ready" ||
                          selectedItem.playable_pages === 0 ||
                          busyAction === `export:${selectedItem.material_id}`
                        }
                        onClick={() =>
                          void triggerExport(
                            selectedItem,
                            Boolean(selectedItem.export?.ready && !needsResynth),
                          )
                        }
                      >
                        {busyAction === `export:${selectedItem.material_id}` || selectedJobActive ? (
                          <Loader2 className="animate-spin" />
                        ) : (
                          <Clapperboard />
                        )}
                        <span>
                          {selectedJobActive
                            ? "合成中…"
                            : selectedItem.export?.ready
                              ? "重新合成"
                              : "合成视频"}
                        </span>
                      </Button>

                      {selectedItem.export?.ready && (
                        <Button
                          type="button"
                          size="xs"
                          variant={needsResynth ? "outline" : "default"}
                          disabled={busyAction === `download:${selectedItem.material_id}`}
                          onClick={() => void handleDownloadMp4(selectedItem)}
                        >
                          {busyAction === `download:${selectedItem.material_id}` ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            <Download />
                          )}
                          <span>下载 MP4</span>
                        </Button>
                      )}

                      {selectedItem.export?.ready && selectedItem.export.chapters.length > 0 && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          title="导出标准 .srt 外挂字幕文件"
                          disabled={busyAction === `srt:${selectedItem.material_id}`}
                          onClick={() => void handleDownloadSubtitles(selectedItem)}
                        >
                          <FileText />
                          <span>导出字幕</span>
                        </Button>
                      )}

                      {selectedItem.playable_pages > 0 && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => setListeningItem(selectedItem)}
                        >
                          <Headphones />
                          <span>试听配音</span>
                        </Button>
                      )}

                      {onOpenCourseware && (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => onOpenCourseware(selectedItem.material_id)}
                        >
                          <ExternalLink />
                          <span>编辑讲稿</span>
                        </Button>
                      )}
                    </>
                  );
                })()}

                {selectedItem.source_type === "uploaded_video" && selectedItem.media_url && (
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    disabled={busyAction === `download:${selectedItem.material_id}`}
                    onClick={() => void handleDownloadMp4(selectedItem)}
                  >
                    {busyAction === `download:${selectedItem.material_id}` ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Download />
                    )}
                    <span>下载原视频</span>
                  </Button>
                )}
              </div>
            </header>

            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto xl:overflow-hidden">
              {((!ffmpegAvailable && selectedItem.source_type === "narrated_deck") ||
                (selectedJobActive && selectedJob) ||
                (selectedJob &&
                  (selectedJob.status === "failed" || selectedJob.status === "interrupted") &&
                  !selectedJob.retried) ||
                (selectedItem.export?.ready && selectedItem.export.stale && !selectedJobActive)) && (
                <div className="shrink-0 space-y-2.5">
                  {!ffmpegAvailable && selectedItem.source_type === "narrated_deck" && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <div>
                        <p className="font-medium">当前后端运行环境尚未检测到 ffmpeg，暂时无法服务端合成 MP4</p>
                        <p className="mt-0.5 text-amber-800 dark:text-amber-300">
                          请重新构建后端镜像（Dockerfile 已内置 ffmpeg 与中文字体）或在服务器安装 ffmpeg；在此之前仍可点击「实时试听配音」在线播放。
                        </p>
                      </div>
                    </div>
                  )}

                  {selectedJobActive && selectedJob && (
                    <div
                      role="status"
                      className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5 dark:border-blue-800/60 dark:bg-blue-950/30"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-blue-950 dark:text-blue-100">
                          <Loader2 className="size-4 animate-spin text-blue-600" />
                          <span>{selectedJob.progress.message || "正在后台合成标准 MP4 视频…"}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {selectedJob.progress.total > 0 && (
                            <span className="text-xs font-medium text-blue-700 tabular-nums dark:text-blue-300">
                              {selectedJob.progress.done} / {selectedJob.progress.total}
                            </span>
                          )}
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={
                              selectedJob.cancel_requested ||
                              busyAction === `cancel:${selectedJob.id}`
                            }
                            onClick={() => void handleCancelJob(selectedJob)}
                          >
                            <Square className="size-3" />
                            <span>{selectedJob.cancel_requested ? "正在取消…" : "取消"}</span>
                          </Button>
                        </div>
                      </div>
                      {selectedJob.progress.total > 0 && (
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-blue-200/80 dark:bg-blue-900">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all duration-300"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(
                                  4,
                                  Math.round((selectedJob.progress.done / selectedJob.progress.total) * 100),
                                ),
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {selectedJob &&
                    (selectedJob.status === "failed" || selectedJob.status === "interrupted") &&
                    !selectedJob.retried && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs"
                      >
                        <div className="space-y-0.5">
                          <p className="font-medium text-destructive">上次视频合成未完成</p>
                          <p className="text-muted-foreground">{selectedJob.error || "发生未知错误，请重试。"}</p>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={!ffmpegAvailable}
                          onClick={() => void triggerExport(selectedItem, true)}
                        >
                          <RefreshCw /> 重新合成
                        </Button>
                      </div>
                    )}

                  {selectedItem.export?.ready && selectedItem.export.stale && !selectedJobActive && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200">
                      <span>
                        课件讲稿或配音在 {selectedItem.export.updated_at ? formatTimestamp(selectedItem.export.updated_at) : "上次合成"} 后有更新，当前观看的是旧版 MP4。
                      </span>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={!ffmpegAvailable}
                        onClick={() => void triggerExport(selectedItem, true)}
                      >
                        <RefreshCw /> 合成最新版本
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {activeVideoPath ? (
                <div className="flex min-h-0 flex-1 flex-col gap-5 xl:flex-row xl:overflow-hidden">
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 xl:overflow-y-auto xl:pr-1">
                    <div className="relative shrink-0 overflow-hidden rounded-xl bg-black">
                      <div className="aspect-video max-h-[68vh] w-full">
                        {videoLoading ? (
                          <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-300">
                            <Loader2 className="size-6 animate-spin" />
                            <span className="text-xs">正在加载视频流…</span>
                          </div>
                        ) : videoError ? (
                          <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-slate-200">
                            <AlertTriangle className="size-6 text-amber-400" />
                            <p className="text-sm">{videoError}</p>
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              onClick={() => setVideoReloadToken((n) => n + 1)}
                            >
                              <RefreshCw /> 重新加载
                            </Button>
                          </div>
                        ) : videoUrl ? (
                          <video
                            ref={videoRef}
                            src={videoUrl}
                            controls
                            playsInline
                            className="h-full w-full bg-black object-contain"
                            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                            onLoadedMetadata={(e) => {
                              const rate = Number(playbackSpeed);
                              if (Number.isFinite(rate) && rate > 0) {
                                e.currentTarget.playbackRate = rate;
                              }
                            }}
                          />
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                        {selectedItem.export?.ready ? (
                          <>
                            <span>
                              包含 {selectedItem.export.page_count} / {selectedItem.export.total_pages} 页
                            </span>
                            <span>
                              {selectedItem.export.include_subtitles ? "已烧录中文字幕" : "无烧录字幕"}
                            </span>
                            {selectedItem.export.updated_at && (
                              <span>合成于 {formatTimestamp(selectedItem.export.updated_at)}</span>
                            )}
                          </>
                        ) : (
                          <span>原生上传视频 · 大小 {formatBytes(selectedItem.size_bytes)}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1" role="group" aria-label="播放倍速">
                        <span className="mr-1 text-muted-foreground">倍速</span>
                        {PLAYBACK_SPEEDS.map((spd) => (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => handleSpeedChange(spd)}
                            className={`rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums transition-colors ${
                              playbackSpeed === spd
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:bg-accent hover:text-foreground"
                            }`}
                          >
                            {spd}x
                          </button>
                        ))}
                      </div>
                    </div>

                    {currentChapter?.text && (
                      <section
                        aria-label="当前页同步讲稿"
                        className="shrink-0 rounded-lg bg-muted/35 p-3.5"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            当前播放：第 {currentChapter.page_no} 页 · {currentChapter.title}
                          </span>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {formatDuration(currentChapter.start_sec)} – {formatDuration(currentChapter.end_sec)}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                          {currentChapter.text}
                        </p>
                      </section>
                    )}
                  </div>

                  {activeChapters.length > 0 && (
                    <aside
                      aria-label="按页章节目录"
                      className="flex min-h-0 max-h-[420px] shrink-0 flex-col overflow-hidden xl:h-full xl:max-h-none xl:w-[300px] xl:border-l xl:border-border/60 xl:pl-4"
                    >
                      <div className="flex shrink-0 items-center justify-between border-b border-border/60 pb-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <Layers className="size-3.5 text-primary" />
                          <span>按页章节跳转</span>
                        </div>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          共 {activeChapters.length} 页
                        </span>
                      </div>
                      <div className="min-h-0 flex-1 overflow-y-auto pt-1.5">
                        {activeChapters.map((ch) => {
                          const isCurrent = currentChapter?.page_no === ch.page_no;
                          return (
                            <button
                              key={ch.page_no}
                              type="button"
                              onClick={() => seekTo(ch.start_sec)}
                              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-xs transition-colors ${
                                isCurrent
                                  ? "bg-primary/10 font-medium text-primary"
                                  : "text-foreground hover:bg-muted/70"
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`inline-flex h-5 w-7 shrink-0 items-center justify-center rounded text-[10px] font-semibold tabular-nums ${
                                    isCurrent
                                      ? "bg-primary text-primary-foreground"
                                      : "bg-muted text-muted-foreground"
                                  }`}
                                >
                                  P{ch.page_no}
                                </span>
                                <span className="truncate">{ch.title || `第 ${ch.page_no} 页`}</span>
                              </span>
                              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                                {formatDuration(ch.start_sec)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </aside>
                  )}
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <div className="flex w-full max-w-2xl flex-col items-center justify-center rounded-xl bg-muted/25 px-6 py-14 text-center">
                    <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <Play className="size-5" />
                    </div>
                    <h3 className="mt-3 text-base font-semibold">
                      {selectedItem.playable_pages > 0
                        ? "尚未合成可导出的 MP4 视频"
                        : "当前课件还没有可用的配音页面"}
                    </h3>
                    <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                      {selectedItem.playable_pages > 0
                        ? `已完成配音 ${selectedItem.playable_pages} / ${selectedItem.total_pages} 页（预计时长 ${formatDuration(selectedItem.estimated_seconds)}）。点击下方按钮即可在服务端合成带章节书签的标准 MP4，支持在线观看与导出下载。`
                        : "请先在「章节与课件」中生成并确认口播讲稿、完成语音配音，再回到此处一键合成与导出视频。"}
                    </p>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                      {selectedItem.playable_pages > 0 ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={
                              !ffmpegAvailable ||
                              selectedJobActive ||
                              selectedItem.status !== "ready" ||
                              busyAction === `export:${selectedItem.material_id}`
                            }
                            onClick={() => void triggerExport(selectedItem, false)}
                          >
                            {busyAction === `export:${selectedItem.material_id}` || selectedJobActive ? (
                              <Loader2 className="animate-spin" />
                            ) : (
                              <Clapperboard />
                            )}
                            <span>立即合成 MP4 视频</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setListeningItem(selectedItem)}
                          >
                            <Headphones /> 先在线试听配音
                          </Button>
                        </>
                      ) : (
                        onOpenCourseware && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => onOpenCourseware(selectedItem.material_id)}
                          >
                            <ExternalLink /> 前往「章节与课件」制作配音
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {listeningItem && (
        <NarrationPlayer
          courseId={courseId}
          materialId={listeningItem.material_id}
          title={listeningItem.title}
          onClose={() => setListeningItem(null)}
        />
      )}
    </div>
  );
}
