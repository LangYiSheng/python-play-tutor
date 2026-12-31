import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Headphones,
  List,
  Loader2,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { cn } from "cn";

import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import {
  originalText,
  narrationApi,
  type NarrationAudioStatus,
  type NarrationList,
  type NarrationPage,
} from "@/features/materials/narration/api";
import { isRedundantPageTitle } from "@/features/materials/narration/page-preview";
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
] as const;

// 预取页数：当前页 + 后续最多 4 页。每页约 100–250KB，五页滑动窗口轻量且顺滑。
const PREFETCH = 5;
const PREVIEW_CARD_WIDTH = 216;
const SPEED_STORAGE_KEY = "narration-speed";
const SUBTITLE_VISIBLE_STORAGE_KEY = "narration-subtitles";
const SUBTITLE_SIZE_STORAGE_KEY = "narration-subtitle-size";

type SubtitleSizeKey = "sm" | "md" | "lg";

const SUBTITLE_SIZE_OPTIONS: readonly {
  key: SubtitleSizeKey;
  label: string;
  textClass: string;
}[] = [
  { key: "sm", label: "小", textClass: "text-xs leading-6" },
  { key: "md", label: "中", textClass: "text-sm leading-6" },
  { key: "lg", label: "大", textClass: "text-base leading-7" },
];

function readStorageItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* localStorage 在隐私沙箱不可用时降级为内存态 */
  }
}

function readInitialSpeed(): string {
  const saved = readStorageItem(SPEED_STORAGE_KEY);
  if (saved && (SPEEDS as readonly string[]).includes(saved)) {
    return saved;
  }
  return "1";
}

function readInitialSubtitlesVisible(): boolean {
  return readStorageItem(SUBTITLE_VISIBLE_STORAGE_KEY) !== "0";
}

function readInitialSubtitleSize(): SubtitleSizeKey {
  const saved = readStorageItem(SUBTITLE_SIZE_STORAGE_KEY);
  if (saved === "sm" || saved === "md" || saved === "lg") {
    return saved;
  }
  return "md";
}

function formatClock(rawSeconds: number): string {
  if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) {
    return "00:00";
  }
  const total = Math.max(0, Math.floor(rawSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function resolveSlideTitles(item: NarrationPage | null | undefined): {
  nonRedundantTitle: string;
  displayTitle: string;
} {
  if (!item) {
    return { nonRedundantTitle: "", displayTitle: "" };
  }
  const raw = (item.digest?.title || item.title || "").trim();
  const nonRedundant = isRedundantPageTitle(raw, item.page_no) ? "" : raw;
  return {
    nonRedundantTitle: nonRedundant,
    displayTitle: nonRedundant || `第 ${item.page_no} 页`,
  };
}

function describePageVoiceState(
  item: NarrationPage | null | undefined,
  isPlayable: boolean,
): {
  statusTag: string;
  tone: "voiced" | "pending" | "silent";
  emptyReason: string;
} {
  if (isPlayable) {
    return {
      statusTag: "已配音",
      tone: "voiced",
      emptyReason: "本页已合成语音，暂无口播字幕文本。",
    };
  }
  const status = item?.narration?.status;
  if (status === "accepted") {
    return {
      statusTag: "待合成语音",
      tone: "pending",
      emptyReason:
        "本页讲稿已接受但尚未合成语音，连播时将自动跳过（可在「口播与配音」点击生成音频）。",
    };
  }
  if (status === "draft") {
    return {
      statusTag: "待审草稿",
      tone: "silent",
      emptyReason:
        "本页讲稿尚处于待审草稿状态，尚未合成语音，试听连播会自动跳过。",
    };
  }
  if (status === "stale") {
    return {
      statusTag: "讲稿待更新",
      tone: "silent",
      emptyReason: "本页讲稿已失效待更新，暂无可用配音，试听连播会自动跳过。",
    };
  }
  if (status === "rejected" || status === "unavailable") {
    return {
      statusTag: "未采用",
      tone: "silent",
      emptyReason: "本页讲稿未采用且无配音，试听连播会自动跳过。",
    };
  }
  return {
    statusTag: "无配音",
    tone: "silent",
    emptyReason: "这一页还没有已接受的口播讲稿与配音，试听连播会自动跳过。",
  };
}

interface TrackSegmentItem {
  pageNo: number;
  orderIndex: number;
  page: NarrationPage;
  displayTitle: string;
  nonRedundantTitle: string;
  isPlayable: boolean;
  knownSeconds: number | null;
  weight: number;
  startWeight: number;
  endWeight: number;
  startSeconds: number | null;
  statusTag: string;
  statusTone: "voiced" | "pending" | "silent";
}

interface TrackHoverHit {
  seg: TrackSegmentItem;
  ratioInPage: number;
  trackRelX: number;
  wrapRelX: number;
  trackWidth: number;
  wrapWidth: number;
}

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

function PageDirectoryPopover({
  open,
  onOpenChange,
  segments,
  currentPageNo,
  playableCount,
  playing,
  onSelectPage,
  side,
  triggerLabel,
  triggerAriaLabel,
  triggerClassName,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  segments: readonly TrackSegmentItem[];
  currentPageNo: number | null;
  playableCount: number;
  playing: boolean;
  onSelectPage: (pageNo: number) => void;
  side: "top" | "bottom";
  triggerLabel: string;
  triggerAriaLabel?: string;
  triggerClassName?: string;
}) {
  const [filterMode, setFilterMode] = useState<"all" | "playable">("all");
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const currentEl = listRef.current?.querySelector<HTMLElement>(
        '[aria-current="page"]',
      );
      if (currentEl && typeof currentEl.scrollIntoView === "function") {
        currentEl.scrollIntoView({ block: "nearest" });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, currentPageNo]);

  const filteredSegments = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return segments.filter((seg) => {
      if (filterMode === "playable" && !seg.isPlayable) return false;
      if (!trimmed) return true;
      const pageLabel = `${seg.pageNo}`;
      const pTag = `p${seg.pageNo}`;
      return (
        pageLabel.includes(trimmed) ||
        pTag.includes(trimmed) ||
        seg.displayTitle.toLowerCase().includes(trimmed)
      );
    });
  }, [filterMode, query, segments]);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={triggerAriaLabel ?? triggerLabel}
            disabled={segments.length === 0}
            className={cn(
              "h-7 gap-1.5 border-border/80 bg-background/90 px-2.5 text-xs font-medium tabular-nums",
              triggerClassName,
            )}
          />
        }
      >
        <List className="size-3.5 text-muted-foreground" />
        <span>{triggerLabel}</span>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align="end"
        sideOffset={8}
        aria-label="课件页面目录"
        className="w-80 gap-2 p-0 sm:w-88"
      >
        <div className="flex flex-col gap-2 border-b border-border/70 px-3 pt-2.5 pb-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              课件页面目录
            </span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              共 {segments.length} 页 · {playableCount} 页可听
            </span>
          </div>
          {segments.length > 6 && (
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜页码或标题…"
                  aria-label="搜索目录页码或标题"
                  className="h-7 pl-7 text-xs"
                />
              </div>
              <div
                role="group"
                aria-label="目录筛选"
                className="inline-flex shrink-0 items-center rounded-md border border-border/80 bg-muted/40 p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={filterMode === "all"}
                  onClick={() => setFilterMode("all")}
                  className={cn(
                    "rounded px-1.5 py-0.5 font-medium transition-colors",
                    filterMode === "all"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  全部
                </button>
                <button
                  type="button"
                  aria-pressed={filterMode === "playable"}
                  onClick={() => setFilterMode("playable")}
                  className={cn(
                    "rounded px-1.5 py-0.5 font-medium transition-colors",
                    filterMode === "playable"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  仅可听
                </button>
              </div>
            </div>
          )}
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label="页面跳转列表"
          className="max-h-[min(360px,50vh)] space-y-0.5 overflow-y-auto overscroll-contain px-1.5 pb-2 [scrollbar-width:thin]"
        >
          {filteredSegments.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              未找到匹配的课件页
            </p>
          ) : (
            filteredSegments.map((seg) => {
              const isCurrent = seg.pageNo === currentPageNo;
              return (
                <button
                  key={seg.pageNo}
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  aria-current={isCurrent ? "page" : undefined}
                  aria-label={`P${seg.pageNo} ${seg.displayTitle} ${
                    seg.isPlayable
                      ? seg.knownSeconds != null && seg.knownSeconds > 0
                        ? formatClock(seg.knownSeconds)
                        : "已配音"
                      : seg.statusTag
                  }`}
                  onClick={() => {
                    onSelectPage(seg.pageNo);
                    onOpenChange(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isCurrent
                      ? "bg-primary/8 font-semibold text-foreground ring-1 ring-primary/25"
                      : "text-foreground/90 hover:bg-muted/70",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded px-1.5 text-[11px] font-semibold tabular-nums",
                        isCurrent
                          ? "bg-primary text-primary-foreground"
                          : seg.isPlayable
                            ? "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                            : "bg-muted text-muted-foreground",
                      )}
                    >
                      P{seg.pageNo}
                    </span>
                    <span className="truncate">{seg.displayTitle}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {seg.isPlayable ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 tabular-nums dark:text-emerald-300">
                        {isCurrent && playing && (
                          <Volume2 className="size-2.5" aria-hidden="true" />
                        )}
                        {seg.knownSeconds != null && seg.knownSeconds > 0
                          ? formatClock(seg.knownSeconds)
                          : "已配音"}
                      </span>
                    ) : (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                        {seg.statusTag}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * 教师试听连播剧场：
 * - 极简顶栏（课件标题 + 当前页标题 + 页数/可听统计 + 页面目录跳页 + 关闭）
 * - 宽裕高清幻灯片主舞台（左右边缘低干扰悬浮翻页 + 键盘快捷键）
 * - 学生端同源三层一体底控坞（暖纸舒适字幕条 + 时长加权分段进度轨道与悬停预览卡 + 单行清爽播控栏）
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
  // 页图按页缓存：滑动窗口预取（PREFETCH = 5），翻页时画面即时呈现并自动回收窗口外内存。
  const [images, setImages] = useState<Record<number, string>>({});
  const [failed, setFailed] = useState<number[]>([]);
  const [imageError, setImageError] = useState("");
  const [clip, setClip] = useState("");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [liveDuration, setLiveDuration] = useState(0);
  const [playedPages, setPlayedPages] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [speed, setSpeed] = useState(readInitialSpeed);
  const [autoContinue, setAutoContinue] = useState(true);
  const [subtitlesVisible, setSubtitlesVisible] = useState(
    readInitialSubtitlesVisible,
  );
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSizeKey>(
    readInitialSubtitleSize,
  );
  const [topDirectoryOpen, setTopDirectoryOpen] = useState(false);
  const [bottomDirectoryOpen, setBottomDirectoryOpen] = useState(false);
  const [hoverHit, setHoverHit] = useState<TrackHoverHit | null>(null);
  const [measuredSegRects, setMeasuredSegRects] = useState<{
    trackWidth: number;
    cells: { left: number; width: number }[];
  }>({ trackWidth: 0, cells: [] });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const autoNextRef = useRef(autoContinue);
  autoNextRef.current = autoContinue;
  const initialPageRef = useRef(initialPage ?? null);
  const cacheRef = useRef<Record<number, string>>({});
  const trackWrapRef = useRef<HTMLDivElement | null>(null);
  const segTrackRef = useRef<HTMLDivElement | null>(null);

  const audioMetaByPage = useMemo(() => {
    const map = new Map<number, { ready: boolean; seconds: number | null }>();
    for (const item of audioState?.pages ?? []) {
      map.set(item.page_no, { ready: item.ready, seconds: item.seconds });
    }
    return map;
  }, [audioState]);

  const playable = useMemo(() => {
    return (data?.pages ?? [])
      .filter(
        (item) =>
          item.narration?.status === "accepted" &&
          audioMetaByPage.get(item.page_no)?.ready === true,
      )
      .map((item) => item.page_no);
  }, [audioMetaByPage, data]);

  const playableSet = useMemo(() => new Set(playable), [playable]);

  const allPages = useMemo(
    () => (data?.pages ?? []).map((item) => item.page_no),
    [data],
  );
  const totalPages = allPages.length;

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
          pickInitialListenPage(
            allPageNos,
            readyPlayable,
            initialPageRef.current,
          ),
        );
      } catch (e) {
        if (!dropped) {
          setError(e instanceof Error ? e.message : "无法加载试听数据");
        }
      } finally {
        if (!dropped) setLoading(false);
      }
    })();
    return () => {
      dropped = true;
    };
  }, [courseId, materialId]);

  const page = useMemo(
    () => data?.pages.find((item) => item.page_no === pageNo) ?? null,
    [data, pageNo],
  );
  const hasAudio = page ? playableSet.has(page.page_no) : false;
  const pageText = page && originalText(page);

  // 页面图像走鉴权 blob：维持 PREFETCH = 5 滑动窗口，自动淘汰并回收窗口外 URL。
  useEffect(() => {
    setImageError("");
    if (pageNo === null) return;
    const upcomingPlayable = playable.filter((num) => num > pageNo);
    const upcomingAll = allPages.filter((num) => num > pageNo);
    const windowPages = [
      ...new Set([pageNo, ...upcomingPlayable, ...upcomingAll]),
    ].slice(0, PREFETCH);
    const windowSet = new Set(windowPages);
    let dropped = false;

    const kept: Record<number, string> = {};
    for (const [cachedPage, url] of Object.entries(cacheRef.current)) {
      if (windowSet.has(Number(cachedPage))) {
        kept[Number(cachedPage)] = url;
      } else {
        URL.revokeObjectURL(url);
      }
    }
    cacheRef.current = kept;
    setImages(kept);

    void (async () => {
      for (const target of windowPages) {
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
          setFailed((previous) =>
            previous.includes(target)
              ? previous.filter((item) => item !== target)
              : previous,
          );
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
  }, [allPages, courseId, materialId, pageNo, playable]);

  // 关闭/卸载时释放全部图像缓存
  useEffect(
    () => () => {
      Object.values(cacheRef.current).forEach((url) => {
        URL.revokeObjectURL(url);
      });
      cacheRef.current = {};
    },
    [],
  );

  // 音频流按页加载并回收旧音频 URL
  useEffect(() => {
    setClip("");
    setPlaying(false);
    setCurrentTime(0);
    setLiveDuration(0);
    if (pageNo === null || !hasAudio) {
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
        if (!dropped) {
          setError(e instanceof Error ? e.message : "音频加载失败");
        }
      }
    })();
    return () => {
      dropped = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [courseId, materialId, pageNo, hasAudio]);

  // 倍速持久化与实时同步
  useEffect(() => {
    writeStorageItem(SPEED_STORAGE_KEY, speed);
    if (audioRef.current) {
      audioRef.current.playbackRate = Number(speed);
    }
  }, [speed, clip, pageNo, images]);

  useEffect(() => {
    writeStorageItem(
      SUBTITLE_VISIBLE_STORAGE_KEY,
      subtitlesVisible ? "1" : "0",
    );
  }, [subtitlesVisible]);

  useEffect(() => {
    writeStorageItem(SUBTITLE_SIZE_STORAGE_KEY, subtitleSize);
  }, [subtitleSize]);

  // 分段轨道计算：按各页配音时长（无时长按均权）划分为连续等比分段
  const { trackSegments, totalTrackWeight, totalDeckSeconds } = useMemo(() => {
    const rawPages = data?.pages ?? [];
    if (rawPages.length === 0) {
      return {
        trackSegments: [] as TrackSegmentItem[],
        totalTrackWeight: 0,
        totalDeckSeconds: 0,
      };
    }

    const knownDurations = rawPages.map((item) => {
      const isPlayable = playableSet.has(item.page_no);
      if (item.page_no === pageNo && liveDuration > 0) {
        return liveDuration;
      }
      const metaSec = audioMetaByPage.get(item.page_no)?.seconds;
      if (isPlayable && metaSec != null && metaSec > 0) {
        return metaSec;
      }
      return null;
    });

    const validDurations = knownDurations.filter(
      (sec): sec is number => sec !== null && sec > 0,
    );
    const avgWeight =
      validDurations.length > 0
        ? validDurations.reduce((sum, sec) => sum + sec, 0) /
          validDurations.length
        : 1;

    let cursorWeight = 0;
    let cumulativeAudioSec = 0;
    let deckSeconds = 0;

    const segments: TrackSegmentItem[] = rawPages.map((item, orderIndex) => {
      const isPlayable = playableSet.has(item.page_no);
      const knownSeconds = knownDurations[orderIndex];
      const weight =
        knownSeconds !== null
          ? Math.max(knownSeconds, avgWeight * 0.25)
          : avgWeight;
      const startWeight = cursorWeight;
      cursorWeight += weight;

      const { nonRedundantTitle, displayTitle } = resolveSlideTitles(item);
      const voiceInfo = describePageVoiceState(item, isPlayable);

      let startSeconds: number | null = null;
      if (isPlayable) {
        const estimatedSec =
          knownSeconds ??
          (item.narration?.target_seconds && item.narration.target_seconds > 0
            ? item.narration.target_seconds
            : 0);
        startSeconds = cumulativeAudioSec;
        cumulativeAudioSec += estimatedSec;
        deckSeconds += estimatedSec;
      }

      return {
        pageNo: item.page_no,
        orderIndex,
        page: item,
        displayTitle,
        nonRedundantTitle,
        isPlayable,
        knownSeconds,
        weight,
        startWeight,
        endWeight: cursorWeight,
        startSeconds,
        statusTag: voiceInfo.statusTag,
        statusTone: voiceInfo.tone,
      };
    });

    return {
      trackSegments: segments,
      totalTrackWeight: cursorWeight,
      totalDeckSeconds: deckSeconds,
    };
  }, [audioMetaByPage, data, liveDuration, pageNo, playableSet]);

  const measureTrackLayout = useCallback(() => {
    const trackEl = segTrackRef.current;
    if (!trackEl) return;
    const tr = trackEl.getBoundingClientRect();
    if (tr.width <= 0) return;
    const cellEls = Array.from(
      trackEl.querySelectorAll<HTMLElement>("[data-track-page-no]"),
    );
    const cells = cellEls.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left - tr.left, width: r.width };
    });
    setMeasuredSegRects({ trackWidth: tr.width, cells });
  }, []);

  useEffect(() => {
    measureTrackLayout();
    const trackEl = segTrackRef.current;
    if (!trackEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measureTrackLayout();
    });
    observer.observe(trackEl);
    return () => observer.disconnect();
  }, [measureTrackLayout, trackSegments.length]);

  const currentIndex = useMemo(
    () => (pageNo !== null ? allPages.indexOf(pageNo) : -1),
    [allPages, pageNo],
  );
  const hasPrevPage = currentIndex > 0;
  const hasNextPage = currentIndex >= 0 && currentIndex < allPages.length - 1;

  const selectPage = useCallback((targetPageNo: number) => {
    setPageNo((prev) => {
      if (prev !== null && prev !== targetPageNo) {
        setPlayedPages((old) => {
          if (old.has(prev)) return old;
          const next = new Set(old);
          next.add(prev);
          return next;
        });
      }
      return targetPageNo;
    });
  }, []);

  const goStep = useCallback(
    (direction: 1 | -1) => {
      if (allPages.length === 0 || pageNo === null) return;
      const idx = allPages.indexOf(pageNo);
      const nextIdx = idx === -1 ? 0 : idx + direction;
      if (nextIdx < 0 || nextIdx >= allPages.length) return;
      selectPage(allPages[nextIdx]);
    },
    [allPages, pageNo, selectPage],
  );

  const advanceToNextPlayable = useCallback(() => {
    if (pageNo === null) return;
    setPlayedPages((old) => {
      if (old.has(pageNo)) return old;
      const next = new Set(old);
      next.add(pageNo);
      return next;
    });
    const nextPlayable = playable.find((num) => num > pageNo);
    if (nextPlayable !== undefined) {
      setPageNo(nextPlayable);
    }
  }, [pageNo, playable]);

  const toggle = useCallback(async () => {
    const element = audioRef.current;
    if (!element) return;
    const isCurrentlyPlaying = playing || !element.paused;
    if (!isCurrentlyPlaying) {
      try {
        await element.play();
        if (audioRef.current === element) {
          setPlaying(true);
        }
      } catch {
        setPlaying(false);
      }
    } else {
      element.pause();
      setPlaying(false);
    }
  }, [playing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      const targetEl = event.target instanceof Element ? event.target : null;
      if (event.key === " ") {
        if (
          targetEl?.closest(
            'button, input, textarea, select, a, [role="combobox"], [role="option"], [role="menuitem"], [role="switch"]',
          )
        ) {
          return;
        }
        if (!hasAudio || !clip) return;
        event.preventDefault();
        if (!event.repeat) {
          void toggle();
        }
        return;
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        if (
          topDirectoryOpen ||
          bottomDirectoryOpen ||
          targetEl?.closest(
            'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="option"], [role="menu"], [role="slider"]',
          )
        ) {
          return;
        }
        event.preventDefault();
        goStep(event.key === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    bottomDirectoryOpen,
    clip,
    goStep,
    hasAudio,
    toggle,
    topDirectoryOpen,
  ]);

  const currentSegment = useMemo(
    () => trackSegments.find((seg) => seg.pageNo === pageNo) ?? null,
    [pageNo, trackSegments],
  );

  const effectivePageDuration = useMemo(() => {
    if (!hasAudio) return 0;
    if (liveDuration > 0) return liveDuration;
    const sec = currentSegment?.knownSeconds;
    return sec != null && sec > 0 ? sec : 0;
  }, [currentSegment, hasAudio, liveDuration]);

  const currentFillRatio = useMemo(() => {
    if (!hasAudio || effectivePageDuration <= 0) return 0;
    return Math.max(0, Math.min(1, currentTime / effectivePageDuration));
  }, [currentTime, effectivePageDuration, hasAudio]);

  const playheadLeftStyle = useMemo(() => {
    if (!currentSegment || totalTrackWeight <= 0) return "0%";
    const { trackWidth, cells } = measuredSegRects;
    const cell = cells[currentSegment.orderIndex];
    if (
      trackWidth > 0 &&
      cells.length === trackSegments.length &&
      cell &&
      cell.width > 0
    ) {
      const px = cell.left + cell.width * currentFillRatio;
      return `${Math.max(0, Math.min(trackWidth, px))}px`;
    }
    const pct =
      ((currentSegment.startWeight +
        currentSegment.weight * currentFillRatio) /
        totalTrackWeight) *
      100;
    return `${Math.max(0, Math.min(100, pct))}%`;
  }, [
    currentFillRatio,
    currentSegment,
    measuredSegRects,
    totalTrackWeight,
    trackSegments.length,
  ]);

  const resolveHitAt = useCallback(
    (clientX: number, target: EventTarget | null): TrackHoverHit | null => {
      if (trackSegments.length === 0) return null;
      const trackEl = segTrackRef.current;
      const wrapEl = trackWrapRef.current;
      const tr = trackEl?.getBoundingClientRect();
      const wr = wrapEl?.getBoundingClientRect();

      if (tr && tr.width > 0) {
        const trackRelX = Math.max(0, Math.min(tr.width, clientX - tr.left));
        const measuredWrapWidth = wr && wr.width > 0 ? wr.width : tr.width + 32;
        const wrapRelX =
          wr && wr.width > 0
            ? Math.max(0, Math.min(wr.width, clientX - wr.left))
            : trackRelX + 16;

        const cellEls = trackEl
          ? Array.from(
              trackEl.querySelectorAll<HTMLElement>("[data-track-page-no]"),
            )
          : [];
        const cellRects = cellEls.map((el) => el.getBoundingClientRect());
        const hasRealCells =
          cellRects.length === trackSegments.length &&
          cellRects.every((r) => r.width > 0);

        if (hasRealCells) {
          let chosenIdx = trackSegments.length - 1;
          let ratioInPage = 1;
          for (let i = 0; i < cellRects.length; i += 1) {
            const r = cellRects[i];
            const nextLeft =
              i < cellRects.length - 1
                ? cellRects[i + 1].left
                : Number.POSITIVE_INFINITY;
            const boundary =
              nextLeft < Number.POSITIVE_INFINITY
                ? (r.right + nextLeft) / 2
                : Number.POSITIVE_INFINITY;
            if (clientX <= boundary) {
              chosenIdx = i;
              ratioInPage = Math.max(
                0,
                Math.min(1, (clientX - r.left) / r.width),
              );
              break;
            }
          }
          return {
            seg: trackSegments[chosenIdx],
            ratioInPage,
            trackRelX,
            wrapRelX,
            trackWidth: tr.width,
            wrapWidth: measuredWrapWidth,
          };
        }

        const overallRatio = trackRelX / tr.width;
        const targetWeight = overallRatio * totalTrackWeight;
        let chosenSeg = trackSegments[trackSegments.length - 1];
        let ratioInPage = 1;
        for (const seg of trackSegments) {
          if (targetWeight <= seg.endWeight || seg === chosenSeg) {
            chosenSeg = seg;
            ratioInPage =
              seg.weight > 0
                ? Math.max(
                    0,
                    Math.min(1, (targetWeight - seg.startWeight) / seg.weight),
                  )
                : 0;
            break;
          }
        }
        return {
          seg: chosenSeg,
          ratioInPage,
          trackRelX,
          wrapRelX,
          trackWidth: tr.width,
          wrapWidth: measuredWrapWidth,
        };
      }

      if (target instanceof Element) {
        const cell = target.closest<HTMLElement>("[data-track-page-no]");
        if (cell) {
          const hitPageNo = Number(cell.dataset.trackPageNo);
          const found = trackSegments.find((s) => s.pageNo === hitPageNo);
          if (found) {
            return {
              seg: found,
              ratioInPage: 0,
              trackRelX: 0,
              wrapRelX: 16,
              trackWidth: 0,
              wrapWidth: 0,
            };
          }
        }
      }

      return {
        seg: trackSegments[0],
        ratioInPage: 0,
        trackRelX: 0,
        wrapRelX: 16,
        trackWidth: 0,
        wrapWidth: 0,
      };
    },
    [totalTrackWeight, trackSegments],
  );

  const handleTrackHover = useCallback(
    (clientX: number, target: EventTarget | null) => {
      const hit = resolveHitAt(clientX, target);
      setHoverHit(hit);
    },
    [resolveHitAt],
  );

  const handleTrackActivate = useCallback(
    (clientX: number, target: EventTarget | null) => {
      const hit = resolveHitAt(clientX, target);
      if (!hit) return;
      if (hit.seg.pageNo === pageNo) {
        const el = audioRef.current;
        if (
          hit.seg.isPlayable &&
          el &&
          Number.isFinite(el.duration) &&
          el.duration > 0 &&
          hit.trackWidth > 0
        ) {
          const nextSec = Math.max(
            0,
            Math.min(el.duration, hit.ratioInPage * el.duration),
          );
          el.currentTime = nextSec;
          setCurrentTime(nextSec);
        }
        return;
      }
      selectPage(hit.seg.pageNo);
    },
    [pageNo, resolveHitAt, selectPage],
  );

  const handleTrackKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (allPages.length === 0) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
        event.preventDefault();
        goStep(-1);
      } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
        event.preventDefault();
        goStep(1);
      } else if (event.key === "Home") {
        event.preventDefault();
        selectPage(allPages[0]);
      } else if (event.key === "End") {
        event.preventDefault();
        selectPage(allPages[allPages.length - 1]);
      }
    },
    [allPages, goStep, selectPage],
  );

  const previewCardLeft = useMemo(() => {
    if (!hoverHit || hoverHit.wrapWidth <= 0) return 8;
    const maxLeft = Math.max(8, hoverHit.wrapWidth - PREVIEW_CARD_WIDTH - 8);
    return Math.max(
      8,
      Math.min(maxLeft, hoverHit.wrapRelX - PREVIEW_CARD_WIDTH / 2),
    );
  }, [hoverHit]);

  const { nonRedundantTitle: currentSlideTitle } = useMemo(
    () => resolveSlideTitles(page),
    [page],
  );
  const currentVoiceInfo = useMemo(
    () => describePageVoiceState(page, hasAudio),
    [hasAudio, page],
  );

  const activeSubtitleSizeOption =
    SUBTITLE_SIZE_OPTIONS.find((opt) => opt.key === subtitleSize) ??
    SUBTITLE_SIZE_OPTIONS[1];

  const hoveredThumbUrl = hoverHit ? images[hoverHit.seg.pageNo] : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-label={`试听 ${title}`}
        className="flex h-[86vh] max-h-[880px] w-[94vw] max-w-[1400px] flex-col gap-0 overflow-hidden rounded-2xl border border-border/80 bg-background p-0 shadow-2xl sm:max-w-[1400px]"
      >
        {/* 1. 极简顶栏 */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-background/95 px-4 backdrop-blur-xs">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground/80"
              aria-hidden="true"
            >
              <Headphones className="size-3.5" />
            </span>
            <DialogTitle className="truncate text-sm font-semibold text-foreground">
              {title}
            </DialogTitle>
            {currentSlideTitle && (
              <>
                <span
                  className="shrink-0 text-xs text-muted-foreground/50 select-none"
                  aria-hidden="true"
                >
                  /
                </span>
                <span
                  className="max-w-[300px] truncate text-xs font-medium text-foreground/80"
                  title={currentSlideTitle}
                >
                  {currentSlideTitle}
                </span>
              </>
            )}
            <Badge
              variant="secondary"
              className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-normal text-muted-foreground tabular-nums"
            >
              {pageNo !== null && totalPages > 0
                ? `第 ${pageNo} / ${totalPages} 页 · ${playable.length} 页可听`
                : `${playable.length} 页可听`}
            </Badge>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <PageDirectoryPopover
              open={topDirectoryOpen}
              onOpenChange={(next) => {
                setTopDirectoryOpen(next);
                if (next) setBottomDirectoryOpen(false);
              }}
              segments={trackSegments}
              currentPageNo={pageNo}
              playableCount={playable.length}
              playing={playing}
              onSelectPage={selectPage}
              side="bottom"
              triggerLabel={`目录（${totalPages} 页）`}
              triggerAriaLabel={`目录（${totalPages} 页）`}
            />
            <DialogClose
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="关闭试听"
                  title="关闭试听（Esc）"
                  className="text-muted-foreground hover:text-foreground"
                />
              }
            >
              <X className="size-4" aria-hidden="true" />
            </DialogClose>
          </div>
        </header>

        {/* 2. 宽裕高清幻灯片主舞台 */}
        <div
          data-slot="narration-stage"
          className="group/stage relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stone-100/75 px-8 py-4 dark:bg-zinc-900/65"
        >
          {error && (
            <div
              role="alert"
              className="absolute top-3 left-1/2 z-20 max-w-xl -translate-x-1/2 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-1.5 text-center text-xs font-medium text-destructive shadow-xs backdrop-blur-xs"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <Loader2
                className="size-6 animate-spin text-foreground/75"
                aria-label="正在准备试听"
              />
              <span className="text-xs">正在准备试听课件…</span>
            </div>
          ) : (
            <>
              <div className="relative flex h-full w-full max-w-5xl items-center justify-center">
                {images[pageNo ?? 0] ? (
                  <img
                    src={images[pageNo ?? 0]}
                    alt={`第 ${pageNo} 页${currentSlideTitle ? `：${currentSlideTitle}` : ""}`}
                    draggable={false}
                    className="max-h-full max-w-full rounded-lg border border-black/[0.06] bg-white object-contain shadow-[0_14px_38px_-12px_rgba(15,23,42,0.18),0_3px_12px_-4px_rgba(15,23,42,0.08)] select-none dark:border-white/10"
                    onError={() => {
                      setImageError("页面图像无法显示");
                      if (pageNo !== null) {
                        setFailed((prev) =>
                          prev.includes(pageNo) ? prev : [...prev, pageNo],
                        );
                      }
                    }}
                  />
                ) : failed.includes(pageNo ?? 0) ? (
                  <div className="flex max-w-lg flex-col items-center gap-2 rounded-xl border border-border/80 bg-background/95 px-6 py-8 text-center shadow-sm">
                    <p className="text-sm font-medium text-foreground">
                      {imageError || "这一页没有可预览的页面图像"}
                    </p>
                    {pageText && (
                      <p className="line-clamp-5 max-w-md text-xs leading-relaxed text-muted-foreground">
                        {pageText}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-border/60 bg-background/80 px-6 py-8 text-sm text-muted-foreground shadow-xs">
                    <Loader2
                      className="size-5 animate-spin text-foreground/70"
                      aria-hidden="true"
                    />
                    <span>正在准备第 {pageNo} 页画面…</span>
                  </div>
                )}
              </div>

              {/* 画布左右边缘低干扰悬浮切页按钮（不可翻页时平滑隐去） */}
              <button
                type="button"
                aria-label="切换到上一张幻灯片"
                title="上一页（←）"
                disabled={!hasPrevPage}
                tabIndex={hasPrevPage ? 0 : -1}
                onClick={() => goStep(-1)}
                className={cn(
                  "absolute top-1/2 left-3 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-border/70 bg-background/85 text-foreground/80 shadow-md backdrop-blur-xs transition-all duration-150 outline-none focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none",
                  hasPrevPage
                    ? "opacity-35 group-hover/stage:opacity-90 hover:scale-105 hover:bg-background hover:text-foreground hover:opacity-100"
                    : "pointer-events-none scale-95 opacity-0",
                )}
              >
                <ChevronLeft className="size-5" />
              </button>

              <button
                type="button"
                aria-label="切换到下一张幻灯片"
                title="下一页（→）"
                disabled={!hasNextPage}
                tabIndex={hasNextPage ? 0 : -1}
                onClick={() => goStep(1)}
                className={cn(
                  "absolute top-1/2 right-3 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-border/70 bg-background/85 text-foreground/80 shadow-md backdrop-blur-xs transition-all duration-150 outline-none focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none",
                  hasNextPage
                    ? "opacity-35 group-hover/stage:opacity-90 hover:scale-105 hover:bg-background hover:text-foreground hover:opacity-100"
                    : "pointer-events-none scale-95 opacity-0",
                )}
              >
                <ChevronRight className="size-5" />
              </button>
            </>
          )}
        </div>

        {/* 3. 学生端同源底部三层一体控制坞（字幕条 + 分段进度轨道 + 单行播控栏） */}
        <footer
          data-slot="narration-control-dock"
          className="relative flex shrink-0 flex-col border-t border-border/80 bg-background select-none"
        >
          {/* 3A. 暖纸舒适字幕条（位于进度轨道正上方，绝不遮挡幻灯片） */}
          {!loading && subtitlesVisible && (
            <div
              role="status"
              aria-live="polite"
              data-slot="narration-subtitle-bar"
              className="border-b border-[#e8dec8]/90 bg-[#fdf9f0] px-6 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/90"
            >
              <div
                className={cn(
                  "mx-auto max-h-20 max-w-4xl overflow-y-auto text-center select-text [scrollbar-width:thin]",
                  activeSubtitleSizeOption.textClass,
                )}
              >
                {hasAudio && page?.narration?.text ? (
                  <p className="text-stone-800 dark:text-zinc-100">
                    {page.narration.text}
                  </p>
                ) : page?.narration?.status === "accepted" &&
                  page.narration.text ? (
                  <div className="space-y-0.5">
                    <p className="text-stone-700 dark:text-zinc-200">
                      {page.narration.text}
                    </p>
                    <p className="text-xs text-amber-700/90 dark:text-amber-300/90">
                      {currentVoiceInfo.emptyReason}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-stone-500 dark:text-zinc-400">
                    {currentVoiceInfo.emptyReason}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 3B. 分段进度轨道 + B站/学生端同款悬停缩略预览卡 */}
          <div className="relative">
            {hoverHit && (
              <div
                data-testid="track-hover-preview"
                data-slot="track-hover-preview"
                style={{ left: `${previewCardLeft}px` }}
                className="pointer-events-none absolute bottom-[calc(100%+8px)] z-40 w-[216px] overflow-hidden rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-xl ring-1 ring-black/5"
              >
                <div className="relative h-[120px] w-full overflow-hidden bg-[#faf6ec] dark:bg-zinc-900">
                  {hoveredThumbUrl ? (
                    <img
                      src={hoveredThumbUrl}
                      alt={`P${hoverHit.seg.pageNo} 缩略预览`}
                      className="h-full w-full bg-white object-contain"
                    />
                  ) : (
                    <div
                      data-slot="preview-skeleton-card"
                      className="flex h-full w-full flex-col bg-[#fffdf8] dark:bg-zinc-900"
                    >
                      <div className="flex items-center justify-between bg-[#24473e] px-2.5 py-1 text-[10px] font-semibold text-[#fff6e3]">
                        <span>P{hoverHit.seg.pageNo}</span>
                        <span>
                          {hoverHit.seg.isPlayable ? "课件配音页" : "静音浏览页"}
                        </span>
                      </div>
                      <div className="flex flex-1 flex-col gap-1.5 px-3 pt-2 pb-5">
                        <p className="line-clamp-2 text-[11px] leading-snug font-semibold text-stone-800 dark:text-zinc-100">
                          {hoverHit.seg.displayTitle}
                        </p>
                        <div className="mt-0.5 flex flex-col gap-1">
                          <span className="block h-1.5 w-[86%] rounded-full bg-[#e8dec8] dark:bg-zinc-700" />
                          <span className="block h-1.5 w-[66%] rounded-full bg-[#e8dec8] dark:bg-zinc-700" />
                          <span className="block h-1.5 w-[46%] rounded-full bg-[#efe7d6] dark:bg-zinc-800" />
                        </div>
                      </div>
                    </div>
                  )}
                  <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded bg-zinc-900/85 px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap text-stone-50 tabular-nums">
                    {hoverHit.seg.knownSeconds != null &&
                    hoverHit.seg.knownSeconds > 0
                      ? `P${hoverHit.seg.pageNo} · ${formatClock(hoverHit.seg.knownSeconds)}`
                      : `P${hoverHit.seg.pageNo} / ${totalPages}`}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-popover px-2.5 py-2">
                  <span className="min-w-0 truncate text-xs font-semibold text-foreground">
                    P{hoverHit.seg.pageNo} {hoverHit.seg.displayTitle}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold",
                      hoverHit.seg.statusTone === "voiced"
                        ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                        : hoverHit.seg.statusTone === "pending"
                          ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {hoverHit.seg.statusTag}
                  </span>
                </div>
              </div>
            )}

            <div
              ref={trackWrapRef}
              role="slider"
              tabIndex={totalPages > 0 ? 0 : -1}
              aria-label="试听进度轨道"
              aria-valuemin={1}
              aria-valuemax={Math.max(1, totalPages)}
              aria-valuenow={pageNo ?? 1}
              aria-valuetext={
                pageNo !== null && totalPages > 0
                  ? `第 ${pageNo} / ${totalPages} 页${currentSlideTitle ? `：${currentSlideTitle}` : ""}`
                  : "准备中"
              }
              onMouseEnter={(e) => handleTrackHover(e.clientX, e.target)}
              onMouseMove={(e) => handleTrackHover(e.clientX, e.target)}
              onMouseLeave={() => setHoverHit(null)}
              onClick={(e) => handleTrackActivate(e.clientX, e.target)}
              onKeyDown={handleTrackKeyDown}
              className="group/track relative cursor-pointer px-4 pt-2.5 pb-1.5 outline-none focus-visible:bg-muted/40"
            >
              <div
                ref={segTrackRef}
                className={cn(
                  "relative flex h-3.5 w-full items-center",
                  totalPages > 45 ? "gap-[1.5px]" : "gap-[2.5px]",
                )}
              >
                {trackSegments.map((seg) => {
                  const isCurrent = seg.pageNo === pageNo;
                  const isHovered = hoverHit?.seg.pageNo === seg.pageNo;
                  const isPassedVoiced =
                    seg.isPlayable &&
                    !isCurrent &&
                    ((currentSegment !== null &&
                      seg.orderIndex < currentSegment.orderIndex) ||
                      playedPages.has(seg.pageNo));
                  const fillPct = !seg.isPlayable
                    ? 0
                    : isCurrent
                      ? currentFillRatio * 100
                      : isPassedVoiced
                        ? 100
                        : 0;

                  return (
                    <div
                      key={seg.pageNo}
                      data-track-page-no={seg.pageNo}
                      data-track-playable={seg.isPlayable ? "true" : "false"}
                      style={{ flex: `${seg.weight} 1 0%` }}
                      className={cn(
                        "relative min-w-[3px] overflow-hidden rounded-full transition-[height] duration-150 ease-out motion-reduce:transition-none",
                        isHovered
                          ? "h-2"
                          : isCurrent
                            ? "h-[6px]"
                            : "h-[5px] group-hover/track:h-[6px]",
                        seg.isPlayable
                          ? "bg-[#e5dcc8] dark:bg-zinc-700"
                          : cn(
                              "border border-dashed border-stone-300/90 bg-stone-200/55 dark:border-zinc-700 dark:bg-zinc-800/55",
                              isCurrent &&
                                "border-solid border-foreground/45 bg-stone-300/75 dark:border-zinc-400",
                            ),
                      )}
                    >
                      {seg.isPlayable && fillPct > 0 && (
                        <div
                          data-slot="segment-fill"
                          style={{ width: `${Math.min(100, fillPct)}%` }}
                          className={cn(
                            "pointer-events-none absolute inset-y-0 left-0 rounded-full",
                            isCurrent
                              ? "bg-[#24473e] dark:bg-emerald-400"
                              : "bg-[#588b79] dark:bg-emerald-600/80",
                          )}
                        />
                      )}
                    </div>
                  );
                })}

                {trackSegments.length > 0 && (
                  <div
                    data-slot="track-playhead"
                    aria-hidden="true"
                    style={{ left: playheadLeftStyle }}
                    className="pointer-events-none absolute top-1/2 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#fffdf8] bg-[#24473e] shadow-sm transition-transform duration-150 group-hover/track:scale-115 dark:border-zinc-900 dark:bg-emerald-400"
                  />
                )}
              </div>
            </div>
          </div>

          {/* 3C. 单行清爽底控栏 */}
          <nav
            aria-label="试听播控栏"
            className="flex min-h-12 flex-wrap items-center justify-between gap-3 px-4 pt-0.5 pb-2.5"
          >
            {/* 左侧：上一页 + 炭黑圆形播放/暂停 + 下一页 + 实时进度与全册总时长 */}
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="上一页"
                title="上一页（←）"
                disabled={loading || !hasPrevPage}
                onClick={() => goStep(-1)}
              >
                <SkipBack className="size-4" />
              </Button>

              <button
                type="button"
                disabled={!hasAudio || !clip}
                onClick={() => void toggle()}
                aria-label={playing ? "暂停" : "播放"}
                title={playing ? "暂停（空格）" : "播放（空格）"}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white shadow-sm transition hover:bg-zinc-800 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                {playing ? (
                  <Pause className="size-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 size-4 fill-current" />
                )}
              </button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="下一页"
                title="下一页（→）"
                disabled={loading || !hasNextPage}
                onClick={() => goStep(1)}
              >
                <SkipForward className="size-4" />
              </Button>

              <div className="ml-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                <span
                  data-slot="narration-page-clock"
                  className="font-mono text-foreground/85"
                >
                  {hasAudio
                    ? `${formatClock(
                        effectivePageDuration > 0
                          ? Math.min(currentTime, effectivePageDuration)
                          : currentTime,
                      )} / ${formatClock(effectivePageDuration)}`
                    : "00:00 / 00:00"}
                </span>
                {totalDeckSeconds > 0 && (
                  <>
                    <span className="text-muted-foreground/50" aria-hidden="true">
                      ·
                    </span>
                    <span className="truncate">
                      全册约 {formatClock(totalDeckSeconds)}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* 右侧：自动连播 + 倍速 + 字幕显隐与字号 + 页面目录 */}
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
                <Switch
                  size="sm"
                  checked={autoContinue}
                  onCheckedChange={setAutoContinue}
                  aria-label="自动连播"
                />
                <span>自动连播</span>
              </label>

              <SelectField
                id="narration-speed"
                aria-label="倍速"
                title="播放倍速"
                value={speed}
                onValueChange={setSpeed}
                className="h-7 min-w-[4.25rem] px-2 text-xs tabular-nums"
              >
                {SPEEDS.map((value) => (
                  <option key={value} value={value}>
                    {value}×
                  </option>
                ))}
              </SelectField>

              <div
                role="group"
                aria-label="字幕设置"
                className="inline-flex h-7 items-center rounded-lg border border-border/80 bg-muted/35 p-0.5"
              >
                <button
                  type="button"
                  aria-label="字幕开关"
                  aria-pressed={subtitlesVisible}
                  title={subtitlesVisible ? "隐藏字幕" : "显示字幕"}
                  onClick={() => setSubtitlesVisible((prev) => !prev)}
                  className={cn(
                    "inline-flex h-full items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    subtitlesVisible
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Captions className="size-3.5" />
                  <span>字幕</span>
                </button>
                {subtitlesVisible && (
                  <div className="ml-0.5 flex h-full items-center gap-0.5 border-l border-border/60 pl-0.5">
                    {SUBTITLE_SIZE_OPTIONS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        aria-label={`字幕字号：${opt.label}`}
                        aria-pressed={subtitleSize === opt.key}
                        title={`字幕字号：${opt.label}`}
                        onClick={() => setSubtitleSize(opt.key)}
                        className={cn(
                          "inline-flex h-full min-w-5 items-center justify-center rounded px-1 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          subtitleSize === opt.key
                            ? "bg-primary/10 font-semibold text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <PageDirectoryPopover
                open={bottomDirectoryOpen}
                onOpenChange={(next) => {
                  setBottomDirectoryOpen(next);
                  if (next) setTopDirectoryOpen(false);
                }}
                segments={trackSegments}
                currentPageNo={pageNo}
                playableCount={playable.length}
                playing={playing}
                onSelectPage={selectPage}
                side="top"
                triggerLabel="页面目录"
                triggerAriaLabel="页面目录"
              />
            </div>
          </nav>
        </footer>

        {clip && (images[pageNo ?? 0] || failed.includes(pageNo ?? 0)) && (
          <audio
            ref={audioRef}
            src={clip}
            autoPlay
            className="hidden"
            onLoadedMetadata={(e) => {
              e.currentTarget.playbackRate = Number(speed);
              if (
                Number.isFinite(e.currentTarget.duration) &&
                e.currentTarget.duration > 0
              ) {
                setLiveDuration(e.currentTarget.duration);
              }
            }}
            onDurationChange={(e) => {
              if (
                Number.isFinite(e.currentTarget.duration) &&
                e.currentTarget.duration > 0
              ) {
                setLiveDuration(e.currentTarget.duration);
              }
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime || 0);
            }}
            onPlay={(e) => {
              e.currentTarget.playbackRate = Number(speed);
              setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              if (effectivePageDuration > 0) {
                setCurrentTime(effectivePageDuration);
              }
              if (autoNextRef.current) {
                advanceToNextPlayable();
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
