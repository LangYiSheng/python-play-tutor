import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "cn";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Layers,
  List,
  ListChecks,
  Loader2,
  Maximize2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, fileBlob } from "@/lib/api";
import { useDraft } from "@/lib/drafts";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import {
  narrationApi,
  type NarrationAudioStatus,
  type NarrationPage,
  type NarrationStatus,
} from "./api";
import type { FocusLayoutSharedProps } from "./focus-layout-types";
import { SlidePageThumbnail } from "./slide-thumbnail";
import type { FocusInspectorPanel } from "./workbench";

type DrawerPanelKey = Exclude<FocusInspectorPanel, "script">;
type RowBusyKind = "save" | "accept" | "rewrite" | "audio";
type SourceSubMode = "digest" | "raw";

const SCROLL_PLAYBACK_SPEEDS = ["0.8", "1", "1.25", "1.5", "2"] as const;
type ScrollPlaybackSpeed = (typeof SCROLL_PLAYBACK_SPEEDS)[number];
const NARRATION_SPEED_STORAGE_KEY = "narration-speed";

const SPEED_SELECT_ITEMS = SCROLL_PLAYBACK_SPEEDS.map((spd) => ({
  value: spd,
  label: `${spd}×`,
}));

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function readStoredPlaybackSpeed(): ScrollPlaybackSpeed {
  try {
    const raw = window.localStorage.getItem(NARRATION_SPEED_STORAGE_KEY);
    if (!raw) return "1";
    const normalized = raw === "1.0" ? "1" : raw === "2.0" ? "2" : raw;
    if ((SCROLL_PLAYBACK_SPEEDS as readonly string[]).includes(normalized)) {
      return normalized as ScrollPlaybackSpeed;
    }
  } catch {
    // Ignore storage unavailability in private browsing or test environments.
  }
  return "1";
}

function writeStoredPlaybackSpeed(speed: ScrollPlaybackSpeed): void {
  try {
    window.localStorage.setItem(NARRATION_SPEED_STORAGE_KEY, speed);
  } catch {
    // Ignore storage write failures.
  }
}

function resolveStartVoicedPage(
  focusPageNo: number,
  ordered: readonly NarrationPage[],
  voicedSet: ReadonlySet<number>,
): number | null {
  if (voicedSet.size === 0 || ordered.length === 0) return null;
  if (voicedSet.has(focusPageNo)) return focusPageNo;

  const focusIdx = ordered.findIndex((p) => p.page_no === focusPageNo);
  if (focusIdx < 0) {
    const firstVoiced = ordered.find((p) => voicedSet.has(p.page_no));
    return firstVoiced?.page_no ?? null;
  }

  let bestPageNo: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ordered.length; i += 1) {
    const pNo = ordered[i].page_no;
    if (!voicedSet.has(pNo)) continue;
    const dist = Math.abs(i - focusIdx);
    if (dist < bestDist || (dist === bestDist && i > focusIdx)) {
      bestDist = dist;
      bestPageNo = pNo;
    }
  }
  return bestPageNo;
}

const CHINESE_NUMERALS = [
  "一",
  "二",
  "三",
  "四",
  "五",
  "六",
  "七",
  "八",
  "九",
  "十",
] as const;

function toChineseSectionNumeral(index1Based: number): string {
  if (index1Based >= 1 && index1Based <= CHINESE_NUMERALS.length) {
    return CHINESE_NUMERALS[index1Based - 1];
  }
  return String(index1Based).padStart(2, "0");
}

function countVisibleChars(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function estimateSpeechSeconds(text: string): number {
  const chars = countVisibleChars(text);
  if (chars <= 0) return 0;
  return Math.max(1, Math.round(chars / 4.2));
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function isCodeLikeTerm(term: string): boolean {
  return /^[a-zA-Z0-9_\-().[\]{}'"+=<>!:\s]+$/.test(term.trim());
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function scrollElementIntoView(
  el: HTMLElement | null | undefined,
  block: ScrollLogicalPosition = "start",
): void {
  if (!el || typeof el.scrollIntoView !== "function") return;
  el.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block,
  });
}

function getRowStatusVisual(status: NarrationStatus | undefined, isDirty: boolean): {
  dotClass: string;
  dotLabel: string;
  badgeLabel: string;
  badgeClass: string;
} {
  if (isDirty) {
    return {
      dotClass: "bg-[#B4691F] dark:bg-[#E09B4F]",
      dotLabel: "有未保存改动",
      badgeLabel: status === "accepted" ? "已改待存" : "编辑中",
      badgeClass:
        "border-[#E6C8A8] bg-[#FDF6EE] text-[#B4691F] dark:border-[#B4691F]/45 dark:bg-[#B4691F]/15 dark:text-[#E5A762]",
    };
  }
  if (status === "accepted") {
    return {
      dotClass: "bg-[#A6ADB8] dark:bg-zinc-500",
      dotLabel: "已接受",
      badgeLabel: "已接受",
      badgeClass: "border-border/80 bg-muted/65 text-muted-foreground",
    };
  }
  if (status === "draft") {
    return {
      dotClass: "bg-[#B4691F] dark:bg-[#E09B4F]",
      dotLabel: "待审",
      badgeLabel: "待审",
      badgeClass:
        "border-[#E6C8A8] bg-[#FDF6EE] text-[#B4691F] dark:border-[#B4691F]/45 dark:bg-[#B4691F]/15 dark:text-[#E5A762]",
    };
  }
  if (status === "stale") {
    return {
      dotClass: "bg-[#B4533A] dark:bg-[#E2876F]",
      dotLabel: "已过期",
      badgeLabel: "已过期",
      badgeClass:
        "border-[#EDC3B4] bg-[#FCF1EC] text-[#B4533A] dark:border-[#B4533A]/45 dark:bg-[#B4533A]/15 dark:text-[#E8957E]",
    };
  }
  if (status === "rejected" || status === "unavailable") {
    return {
      dotClass: "bg-[#B4533A] dark:bg-[#E2876F]",
      dotLabel: "未通过",
      badgeLabel: status === "unavailable" ? "不可用" : "已驳回",
      badgeClass:
        "border-[#EDC3B4] bg-[#FCF1EC] text-[#B4533A] dark:border-[#B4533A]/45 dark:bg-[#B4533A]/15 dark:text-[#E8957E]",
    };
  }
  return {
    dotClass: "border-[1.5px] border-muted-foreground/45 bg-transparent",
    dotLabel: "未生成",
    badgeLabel: "未生成",
    badgeClass: "border-dashed border-border bg-muted/30 text-muted-foreground",
  };
}

export function FocusScriptScrollView({
  courseId,
  materialId,
  materialTitle,
  review,
  media,
  deckVideo,
  focusContext,
  materialPoints,
  pointsByPage,
  slideGroups,
  hasKnowledgeGroups,
  railMode,
  onRailModeChange,
  insertedPagesByAfterPage,
  panelTabs,
  pipeline,
  voiceSettingsOpen,
  onToggleVoiceSettings,
  sourcePanelNode,
  insertedPanelNode,
  videoPanelNode,
  onOpenKnowledgeTab,
  onTriggerRecommendInserted,
  onOpenInsertedForPage,
  onRunPipeline,
  onAcceptAllDrafts,
  onSavePageScript,
  onAcceptPageScript,
  onSynthesizeSinglePageAudio,
  onRewritePageScript,
  pages: pagesProp,
}: FocusLayoutSharedProps) {
  const pages = useMemo(
    () => (pagesProp.length > 0 ? pagesProp : (review.data?.pages ?? [])),
    [pagesProp, review.data?.pages],
  );

  const scopeKey = `${courseId}:${materialId}`;
  const prevScopeRef = useRef(scopeKey);
  const mountedRef = useRef(true);

  const [draftMap, setDraftMap] = useState<Record<number, string>>(
    () => ({ ...review.draftsByPage }),
  );
  const [committedTextMap, setCommittedTextMap] = useState<Record<number, string>>({});
  const [needsResynthMap, setNeedsResynthMap] = useState<Record<number, boolean>>({});
  const [compareMap, setCompareMap] = useState<Record<number, boolean>>({});
  const [sourceSubModeMap, setSourceSubModeMap] = useState<Record<number, SourceSubMode>>({});
  const [rowBusyMap, setRowBusyMap] = useState<Record<number, RowBusyKind | undefined>>({});
  const [lightboxPageNo, setLightboxPageNo] = useState<number | null>(null);
  const [localDrawerPanel, setLocalDrawerPanel] = useState<DrawerPanelKey | null>(null);

  // Inline continuous scroll playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPlayerLoading, setIsPlayerLoading] = useState(false);
  const [playingPageNo, setPlayingPageNo] = useState<number | null>(null);
  const [autoFollowPaused, setAutoFollowPaused] = useState(false);
  const [audioTiming, setAudioTiming] = useState<{
    currentTime: number;
    duration: number;
  }>({ currentTime: 0, duration: 0 });
  const [playbackSpeed, setPlaybackSpeed] = useState<ScrollPlaybackSpeed>(() =>
    readStoredPlaybackSpeed(),
  );

  const rowElsRef = useRef<Record<number, HTMLElement | null>>({});
  const quizGapElsRef = useRef<Record<number, HTMLElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const transportTrackRef = useRef<HTMLDivElement | null>(null);
  const transportSegmentElsRef = useRef<Record<number, HTMLButtonElement | null>>({});
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlCacheRef = useRef<Map<number, string>>(new Map());
  const inFlightAudioMapRef = useRef<
    Map<
      number,
      {
        promise: Promise<string>;
        controller: AbortController;
        isPrefetch: boolean;
      }
    >
  >(new Map());
  const currentLoadedUrlRef = useRef("");
  const playRequestIdRef = useRef(0);
  const switchingSourceRef = useRef(false);
  const resumeEligibleRef = useRef(false);
  const isPlayingRef = useRef(false);
  const isPlayerLoadingRef = useRef(false);
  const playingPageNoRef = useRef<number | null>(null);
  const autoFollowPausedRef = useRef(false);
  const autoFollowTimerRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const playbackSpeedRef = useRef<ScrollPlaybackSpeed>(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;

  const prevServerTextRef = useRef<Record<number, string>>({});
  const draftMapRef = useRef(draftMap);
  draftMapRef.current = draftMap;

  const updateIsPlaying = useCallback((next: boolean) => {
    isPlayingRef.current = next;
    if (mountedRef.current) {
      setIsPlaying(next);
    }
  }, []);

  const updateIsPlayerLoading = useCallback((next: boolean) => {
    isPlayerLoadingRef.current = next;
    if (mountedRef.current) {
      setIsPlayerLoading(next);
    }
  }, []);

  const updatePlayingPageNo = useCallback((next: number | null) => {
    playingPageNoRef.current = next;
    if (mountedRef.current) {
      setPlayingPageNo(next);
    }
  }, []);

  const clearAutoFollowTimer = useCallback(() => {
    if (autoFollowTimerRef.current !== null) {
      window.clearTimeout(autoFollowTimerRef.current);
      autoFollowTimerRef.current = null;
    }
  }, []);

  const resetAutoFollowPause = useCallback(() => {
    clearAutoFollowTimer();
    autoFollowPausedRef.current = false;
    if (mountedRef.current) {
      setAutoFollowPaused(false);
    }
  }, [clearAutoFollowTimer]);

  const cleanupAllAudioResources = useCallback(() => {
    playRequestIdRef.current += 1;
    switchingSourceRef.current = false;
    resumeEligibleRef.current = false;
    isPlayingRef.current = false;
    isPlayerLoadingRef.current = false;
    playingPageNoRef.current = null;
    clearAutoFollowTimer();
    autoFollowPausedRef.current = false;

    for (const entry of inFlightAudioMapRef.current.values()) {
      entry.controller.abort();
    }
    inFlightAudioMapRef.current.clear();

    const el = audioElRef.current;
    if (el) {
      try {
        el.pause();
      } catch {
        // Ignore unimplemented JSDOM pause on cleanup.
      }
      el.removeAttribute("src");
    }
    currentLoadedUrlRef.current = "";

    for (const url of audioUrlCacheRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    audioUrlCacheRef.current.clear();
  }, [clearAutoFollowTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      cleanupAllAudioResources();
    };
  }, [scopeKey, cleanupAllAudioResources]);

  if (prevScopeRef.current !== scopeKey) {
    prevScopeRef.current = scopeKey;
    prevServerTextRef.current = {};
    setDraftMap({ ...review.draftsByPage });
    setCommittedTextMap({});
    setNeedsResynthMap({});
    setCompareMap({});
    setSourceSubModeMap({});
    setRowBusyMap({});
    setLightboxPageNo(null);
    setLocalDrawerPanel(null);
    setIsPlaying(false);
    setIsPlayerLoading(false);
    setPlayingPageNo(null);
    setAutoFollowPaused(false);
    setAudioTiming({ currentTime: 0, duration: 0 });
  }

  // Keep committedTextMap clean once server pages catch up to saved text.
  useEffect(() => {
    let hasChanges = false;
    const nextCommitted = { ...committedTextMap };
    for (const p of pages) {
      const serverText = p.narration?.text ?? "";
      const prevServer = prevServerTextRef.current[p.page_no];
      if (prevServer !== undefined && prevServer !== serverText) {
        if (Object.prototype.hasOwnProperty.call(nextCommitted, p.page_no)) {
          delete nextCommitted[p.page_no];
          hasChanges = true;
        }
      }
      prevServerTextRef.current[p.page_no] = serverText;
    }
    if (hasChanges) {
      setCommittedTextMap(nextCommitted);
    }
  }, [pages, committedTextMap]);

  // Sync localDrawerPanel when parent focusContext.activePanel changes externally.
  const prevParentPanelRef = useRef<FocusInspectorPanel>(focusContext.activePanel);
  useEffect(() => {
    if (prevParentPanelRef.current !== focusContext.activePanel) {
      prevParentPanelRef.current = focusContext.activePanel;
      if (focusContext.activePanel === "script") {
        setLocalDrawerPanel(null);
      } else {
        setLocalDrawerPanel(focusContext.activePanel);
      }
    }
  }, [focusContext.activePanel]);

  const activeDrawerPanel: DrawerPanelKey | null =
    focusContext.activePanel !== "script"
      ? focusContext.activePanel
      : localDrawerPanel;

  const openDrawerPanel = useCallback(
    (panel: DrawerPanelKey) => {
      setLocalDrawerPanel(panel);
      focusContext.onPanelChange(panel);
    },
    [focusContext],
  );

  const closeDrawerPanel = useCallback(() => {
    setLocalDrawerPanel(null);
    focusContext.onPanelChange("script");
  }, [focusContext]);

  const getCommittedBase = useCallback(
    (item: NarrationPage): string => {
      if (Object.prototype.hasOwnProperty.call(committedTextMap, item.page_no)) {
        return committedTextMap[item.page_no];
      }
      return item.narration?.text ?? "";
    },
    [committedTextMap],
  );

  const getEffectiveText = useCallback(
    (item: NarrationPage): string => {
      if (Object.prototype.hasOwnProperty.call(draftMap, item.page_no)) {
        return draftMap[item.page_no];
      }
      return getCommittedBase(item);
    },
    [draftMap, getCommittedBase],
  );

  const isPageDirty = useCallback(
    (item: NarrationPage): boolean => {
      if (!Object.prototype.hasOwnProperty.call(draftMap, item.page_no)) {
        return false;
      }
      return draftMap[item.page_no] !== getCommittedBase(item);
    },
    [draftMap, getCommittedBase],
  );

  const anyLocalDirty = useMemo(
    () => pages.some((item) => isPageDirty(item)),
    [pages, isPageDirty],
  );

  useDraft(anyLocalDirty);

  const audioByPage = useMemo(() => {
    const map = new Map<number, NarrationAudioStatus["pages"][number]>();
    for (const entry of review.audioState?.pages ?? []) {
      map.set(entry.page_no, entry);
    }
    return map;
  }, [review.audioState?.pages]);

  const isKnowledgeMode =
    hasKnowledgeGroups && railMode === "knowledge" && slideGroups.length > 0;

  const orderedPages = useMemo(() => {
    if (!isKnowledgeMode) return pages;
    const seen = new Set<number>();
    const list: NarrationPage[] = [];
    for (const g of slideGroups) {
      for (const p of g.pages) {
        if (!seen.has(p.page_no)) {
          seen.add(p.page_no);
          list.push(p);
        }
      }
    }
    for (const p of pages) {
      if (!seen.has(p.page_no)) {
        seen.add(p.page_no);
        list.push(p);
      }
    }
    return list;
  }, [isKnowledgeMode, pages, slideGroups]);

  const totalPages = pages.length || pipeline.totalPages;
  const activePageNo = useMemo(() => {
    if (review.pageNo !== null && pages.some((p) => p.page_no === review.pageNo)) {
      return review.pageNo;
    }
    return orderedPages[0]?.page_no ?? 1;
  }, [orderedPages, pages, review.pageNo]);

  // Suggested quiz gap positions when the deck has zero configured inserted pages.
  const suggestedGapTitleByPage = useMemo(() => {
    const map = new Map<number, string>();
    for (const group of slideGroups) {
      if (group.kind === "knowledge" && group.pages.length > 0) {
        const lastPage = group.pages[group.pages.length - 1];
        map.set(lastPage.page_no, group.title);
      }
    }
    if (map.size === 0 && materialPoints.length > 0) {
      const validPageNos = new Set(pages.map((p) => p.page_no));
      for (const pt of materialPoints) {
        const src = pt.sources.find((s) => s.material_id === materialId);
        const owned = (src?.pages ?? [])
          .filter((n) => validPageNos.has(n))
          .sort((a, b) => a - b);
        if (owned.length > 0) {
          map.set(owned[owned.length - 1], pt.title);
        }
      }
    }
    if (orderedPages.length > 0) {
      const deckLastPageNo = orderedPages[orderedPages.length - 1].page_no;
      if (!map.has(deckLastPageNo)) {
        map.set(deckLastPageNo, "");
      }
    }
    return map;
  }, [materialId, materialPoints, orderedPages, pages, slideGroups]);

  const { totalChars, totalVoicedSeconds, totalEstimatedSeconds } = useMemo(() => {
    let chars = 0;
    let voicedSec = 0;
    let estSec = 0;
    for (const item of pages) {
      const text = getEffectiveText(item);
      chars += countVisibleChars(text);
      const itemEst = estimateSpeechSeconds(text);
      estSec += itemEst;
      const audio = audioByPage.get(item.page_no);
      if (audio?.ready) {
        voicedSec +=
          audio.seconds != null && audio.seconds > 0 ? audio.seconds : itemEst;
      }
    }
    return {
      totalChars: chars,
      totalVoicedSeconds: voicedSec,
      totalEstimatedSeconds: estSec,
    };
  }, [audioByPage, getEffectiveText, pages]);

  const transportDurationSeconds =
    totalVoicedSeconds > 0
      ? totalVoicedSeconds
      : deckVideo.durationSeconds > 0
        ? deckVideo.durationSeconds
        : 0;

  const allReadyForVideo =
    totalPages > 0 &&
    pipeline.pipelineCompleted &&
    pipeline.audioCompleted &&
    (pipeline.insertedConfigured || pipeline.insertedActionDisabled) &&
    !anyLocalDirty;

  const syncFocusPage = useCallback(
    (targetPageNo: number) => {
      if (
        !isPlayingRef.current &&
        !isPlayerLoadingRef.current &&
        playingPageNoRef.current !== null &&
        playingPageNoRef.current !== targetPageNo
      ) {
        resumeEligibleRef.current = false;
        updatePlayingPageNo(null);
        setAudioTiming({ currentTime: 0, duration: 0 });
      }
      if (review.pageNo !== targetPageNo) {
        review.setPageNo(targetPageNo);
      }
    },
    [review, updatePlayingPageNo],
  );

  const jumpToPage = useCallback(
    (targetPageNo: number) => {
      syncFocusPage(targetPageNo);
      scrollElementIntoView(rowElsRef.current[targetPageNo], "start");
    },
    [syncFocusPage],
  );

  const jumpToQuizGap = useCallback(
    (afterPageNo: number, firstEntry?: InsertedPageItem) => {
      syncFocusPage(afterPageNo);
      scrollElementIntoView(quizGapElsRef.current[afterPageNo], "center");
      if (firstEntry) {
        onOpenInsertedForPage(afterPageNo, firstEntry.id);
        openDrawerPanel("inserted");
      } else if (!pipeline.insertedConfigured) {
        onTriggerRecommendInserted(afterPageNo);
        openDrawerPanel("inserted");
      } else {
        onOpenInsertedForPage(afterPageNo);
        openDrawerPanel("inserted");
      }
    },
    [
      onOpenInsertedForPage,
      onTriggerRecommendInserted,
      openDrawerPanel,
      pipeline.insertedConfigured,
      syncFocusPage,
    ],
  );

  const setRowBusy = useCallback((targetPageNo: number, kind?: RowBusyKind) => {
    if (!mountedRef.current) return;
    setRowBusyMap((prev) => {
      if (kind === undefined) {
        if (!Object.prototype.hasOwnProperty.call(prev, targetPageNo)) return prev;
        const copy = { ...prev };
        delete copy[targetPageNo];
        return copy;
      }
      return { ...prev, [targetPageNo]: kind };
    });
  }, []);

  const handleDraftChange = useCallback(
    (item: NarrationPage, nextValue: string) => {
      const base = getCommittedBase(item);
      setDraftMap((prev) => {
        if (nextValue === base) {
          if (!Object.prototype.hasOwnProperty.call(prev, item.page_no)) {
            return prev;
          }
          const copy = { ...prev };
          delete copy[item.page_no];
          return copy;
        }
        return { ...prev, [item.page_no]: nextValue };
      });
    },
    [getCommittedBase],
  );

  const handleRevertDraft = useCallback((targetPageNo: number) => {
    setDraftMap((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, targetPageNo)) return prev;
      const copy = { ...prev };
      delete copy[targetPageNo];
      return copy;
    });
  }, []);

  const handleSaveRow = useCallback(
    async (item: NarrationPage) => {
      const targetPageNo = item.page_no;
      const textToSave = getEffectiveText(item);
      if (!isPageDirty(item) || rowBusyMap[targetPageNo] || review.busyNow) {
        return;
      }
      syncFocusPage(targetPageNo);
      setRowBusy(targetPageNo, "save");
      try {
        const ok = await onSavePageScript(targetPageNo, textToSave);
        if (!mountedRef.current || !ok) return;
        setCommittedTextMap((prev) => ({ ...prev, [targetPageNo]: textToSave }));
        setDraftMap((prev) => {
          if (prev[targetPageNo] !== textToSave) return prev;
          const copy = { ...prev };
          delete copy[targetPageNo];
          return copy;
        });
        setNeedsResynthMap((prev) => ({ ...prev, [targetPageNo]: true }));
      } finally {
        setRowBusy(targetPageNo, undefined);
      }
    },
    [
      getEffectiveText,
      isPageDirty,
      onSavePageScript,
      review.busyNow,
      rowBusyMap,
      setRowBusy,
      syncFocusPage,
    ],
  );

  const handleAcceptRow = useCallback(
    async (item: NarrationPage) => {
      const targetPageNo = item.page_no;
      const textToAccept = getEffectiveText(item);
      const dirtyNow = isPageDirty(item);
      if (!textToAccept.trim() || rowBusyMap[targetPageNo] || review.busyNow) {
        return;
      }
      syncFocusPage(targetPageNo);
      setRowBusy(targetPageNo, "accept");
      try {
        const ok = dirtyNow
          ? await onAcceptPageScript(targetPageNo, textToAccept)
          : await onAcceptPageScript(targetPageNo);
        if (!mountedRef.current || !ok) return;
        if (dirtyNow) {
          setCommittedTextMap((prev) => ({ ...prev, [targetPageNo]: textToAccept }));
          setDraftMap((prev) => {
            if (prev[targetPageNo] !== textToAccept) return prev;
            const copy = { ...prev };
            delete copy[targetPageNo];
            return copy;
          });
          setNeedsResynthMap((prev) => ({ ...prev, [targetPageNo]: true }));
        }
      } finally {
        setRowBusy(targetPageNo, undefined);
      }
    },
    [
      getEffectiveText,
      isPageDirty,
      onAcceptPageScript,
      review.busyNow,
      rowBusyMap,
      setRowBusy,
      syncFocusPage,
    ],
  );

  const handleRewriteRow = useCallback(
    async (targetPageNo: number) => {
      if (rowBusyMap[targetPageNo] || review.busyNow) return;
      syncFocusPage(targetPageNo);
      setRowBusy(targetPageNo, "rewrite");
      try {
        await onRewritePageScript(targetPageNo);
        if (!mountedRef.current) return;
        setDraftMap((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, targetPageNo)) return prev;
          const copy = { ...prev };
          delete copy[targetPageNo];
          return copy;
        });
        setCommittedTextMap((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, targetPageNo)) return prev;
          const copy = { ...prev };
          delete copy[targetPageNo];
          return copy;
        });
      } finally {
        setRowBusy(targetPageNo, undefined);
      }
    },
    [onRewritePageScript, review.busyNow, rowBusyMap, setRowBusy, syncFocusPage],
  );

  const voicedPageNos = useMemo(
    () =>
      orderedPages
        .filter((p) => Boolean(audioByPage.get(p.page_no)?.ready))
        .map((p) => p.page_no),
    [audioByPage, orderedPages],
  );
  const voicedPageSet = useMemo(() => new Set(voicedPageNos), [voicedPageNos]);

  const orderedPagesRef = useRef(orderedPages);
  orderedPagesRef.current = orderedPages;
  const audioByPageRef = useRef(audioByPage);
  audioByPageRef.current = audioByPage;

  const invalidateCachedPageAudio = useCallback(
    (targetPageNo: number) => {
      const inflight = inFlightAudioMapRef.current.get(targetPageNo);
      if (inflight) {
        inflight.controller.abort();
        inFlightAudioMapRef.current.delete(targetPageNo);
      }
      const cachedUrl = audioUrlCacheRef.current.get(targetPageNo);
      if (cachedUrl) {
        if (currentLoadedUrlRef.current === cachedUrl) {
          const el = audioElRef.current;
          if (el) {
            try {
              el.pause();
            } catch {
              // Ignore unimplemented JSDOM pause.
            }
            el.removeAttribute("src");
          }
          currentLoadedUrlRef.current = "";
          resumeEligibleRef.current = false;
          updateIsPlaying(false);
          if (playingPageNoRef.current === targetPageNo) {
            updatePlayingPageNo(null);
            setAudioTiming({ currentTime: 0, duration: 0 });
            resetAutoFollowPause();
          }
        }
        URL.revokeObjectURL(cachedUrl);
        audioUrlCacheRef.current.delete(targetPageNo);
      }
    },
    [resetAutoFollowPause, updateIsPlaying, updatePlayingPageNo],
  );

  const handleSynthesizeRowAudio = useCallback(
    async (targetPageNo: number) => {
      if (rowBusyMap[targetPageNo] || review.busyNow) return;
      syncFocusPage(targetPageNo);
      setRowBusy(targetPageNo, "audio");
      try {
        await onSynthesizeSinglePageAudio(targetPageNo);
        if (!mountedRef.current) return;
        invalidateCachedPageAudio(targetPageNo);
        setNeedsResynthMap((prev) => {
          if (!prev[targetPageNo]) return prev;
          const copy = { ...prev };
          delete copy[targetPageNo];
          return copy;
        });
      } finally {
        setRowBusy(targetPageNo, undefined);
      }
    },
    [
      invalidateCachedPageAudio,
      onSynthesizeSinglePageAudio,
      review.busyNow,
      rowBusyMap,
      setRowBusy,
      syncFocusPage,
    ],
  );

  const scrollRowIntoCenter = useCallback((targetPageNo: number) => {
    const container = scrollContainerRef.current;
    if (container && container.clientHeight > 0 && !prefersReducedMotion()) {
      programmaticScrollUntilRef.current = Date.now() + 650;
    }
    scrollElementIntoView(rowElsRef.current[targetPageNo], "center");
  }, []);

  const markUserScrollIntent = useCallback(() => {
    programmaticScrollUntilRef.current = 0;
  }, []);

  const handleScrollContainerScroll = useCallback(() => {
    if (!isPlayingRef.current || playingPageNoRef.current === null) return;
    if (Date.now() < programmaticScrollUntilRef.current) return;

    autoFollowPausedRef.current = true;
    if (mountedRef.current) {
      setAutoFollowPaused(true);
    }
    clearAutoFollowTimer();
    autoFollowTimerRef.current = window.setTimeout(() => {
      autoFollowPausedRef.current = false;
      autoFollowTimerRef.current = null;
      if (mountedRef.current) {
        setAutoFollowPaused(false);
      }
    }, 5000);
  }, [clearAutoFollowTimer]);

  const handleReturnToPlayingPage = useCallback(() => {
    const target = playingPageNoRef.current;
    if (target === null) return;
    resetAutoFollowPause();
    syncFocusPage(target);
    scrollRowIntoCenter(target);
  }, [resetAutoFollowPause, scrollRowIntoCenter, syncFocusPage]);

  const findNextVoicedPageNo = useCallback((afterPageNo: number): number | null => {
    const list = orderedPagesRef.current;
    const curIdx = list.findIndex((p) => p.page_no === afterPageNo);
    if (curIdx < 0) return null;
    for (let i = curIdx + 1; i < list.length; i += 1) {
      const candidateNo = list[i].page_no;
      if (audioByPageRef.current.get(candidateNo)?.ready) {
        return candidateNo;
      }
    }
    return null;
  }, []);

  const fetchOrGetCachedAudioUrl = useCallback(
    (targetPageNo: number, isPrefetch: boolean): Promise<string> => {
      const cached = audioUrlCacheRef.current.get(targetPageNo);
      if (cached) {
        return Promise.resolve(cached);
      }
      const existing = inFlightAudioMapRef.current.get(targetPageNo);
      if (existing) {
        if (!isPrefetch) {
          existing.isPrefetch = false;
        }
        return existing.promise;
      }

      const capturedScope = `${courseId}:${materialId}`;
      const controller = new AbortController();
      const promise = (async () => {
        try {
          const blob = await fileBlob(
            narrationApi.audioFile(courseId, materialId, targetPageNo),
            controller.signal,
          );
          if (
            !mountedRef.current ||
            controller.signal.aborted ||
            prevScopeRef.current !== capturedScope
          ) {
            throw new DOMException("The operation was aborted.", "AbortError");
          }
          const raceCached = audioUrlCacheRef.current.get(targetPageNo);
          if (raceCached) {
            return raceCached;
          }
          const objectUrl = URL.createObjectURL(blob);
          audioUrlCacheRef.current.set(targetPageNo, objectUrl);
          return objectUrl;
        } finally {
          const currentEntry = inFlightAudioMapRef.current.get(targetPageNo);
          if (currentEntry?.controller === controller) {
            inFlightAudioMapRef.current.delete(targetPageNo);
          }
        }
      })();

      inFlightAudioMapRef.current.set(targetPageNo, {
        promise,
        controller,
        isPrefetch,
      });
      return promise;
    },
    [courseId, materialId],
  );

  const prefetchNextVoicedPage = useCallback(
    (currentPageNo: number) => {
      const nextVoiced = findNextVoicedPageNo(currentPageNo);
      if (nextVoiced === null) return;
      if (
        audioUrlCacheRef.current.has(nextVoiced) ||
        inFlightAudioMapRef.current.has(nextVoiced)
      ) {
        return;
      }
      void fetchOrGetCachedAudioUrl(nextVoiced, true).catch(() => {
        // Ignore background prefetch errors; active playback reports errors if reached.
      });
    },
    [fetchOrGetCachedAudioUrl, findNextVoicedPageNo],
  );

  const playAudioElement = useCallback(
    async (el: HTMLAudioElement, reqId: number): Promise<boolean> => {
      try {
        el.playbackRate = Number(playbackSpeedRef.current);
        const playResult = el.play();
        if (playResult && typeof playResult.then === "function") {
          await playResult;
        }
        if (!mountedRef.current || reqId !== playRequestIdRef.current) {
          return false;
        }
        updateIsPlaying(true);
        return true;
      } catch (err) {
        if (
          mountedRef.current &&
          reqId === playRequestIdRef.current &&
          !isAbortError(err)
        ) {
          updateIsPlaying(false);
          review.setError(errorMessage(err));
        }
        return false;
      }
    },
    [review, updateIsPlaying],
  );

  const playFromPage = useCallback(
    async (
      targetPageNo: number,
      options?: { preserveAutoFollowPause?: boolean },
    ) => {
      if (!audioByPageRef.current.get(targetPageNo)?.ready) return;

      review.setError("");
      media.invalidateAudio?.();
      resumeEligibleRef.current = false;

      for (const [pNo, entry] of inFlightAudioMapRef.current.entries()) {
        if (pNo !== targetPageNo && !entry.isPrefetch) {
          entry.controller.abort();
          inFlightAudioMapRef.current.delete(pNo);
        }
      }

      const reqId = ++playRequestIdRef.current;
      if (!options?.preserveAutoFollowPause) {
        resetAutoFollowPause();
      }

      updatePlayingPageNo(targetPageNo);
      setAudioTiming({ currentTime: 0, duration: 0 });

      const existingEl = audioElRef.current;
      if (existingEl && !existingEl.paused) {
        switchingSourceRef.current = true;
        try {
          existingEl.pause();
        } catch {
          // Ignore unimplemented JSDOM pause.
        }
      }

      const activeTag =
        typeof document !== "undefined"
          ? document.activeElement?.tagName.toLowerCase()
          : "";
      const typingInEditor = activeTag === "textarea" || activeTag === "input";
      if (!autoFollowPausedRef.current) {
        syncFocusPage(targetPageNo);
        scrollRowIntoCenter(targetPageNo);
      } else if (!typingInEditor) {
        syncFocusPage(targetPageNo);
      }

      const alreadyCached = audioUrlCacheRef.current.has(targetPageNo);
      if (!alreadyCached) {
        updateIsPlayerLoading(true);
      }

      try {
        const objectUrl = await fetchOrGetCachedAudioUrl(targetPageNo, false);
        if (!mountedRef.current || reqId !== playRequestIdRef.current) {
          return;
        }
        updateIsPlayerLoading(false);

        const el = audioElRef.current;
        if (!el) return;

        switchingSourceRef.current = true;
        if (currentLoadedUrlRef.current !== objectUrl) {
          currentLoadedUrlRef.current = objectUrl;
          el.src = objectUrl;
        } else {
          try {
            el.currentTime = 0;
          } catch {
            // Ignore read-only JSDOM currentTime edge cases.
          }
        }
        el.playbackRate = Number(playbackSpeedRef.current);

        const started = await playAudioElement(el, reqId);
        if (reqId === playRequestIdRef.current) {
          switchingSourceRef.current = false;
        }
        if (started) {
          prefetchNextVoicedPage(targetPageNo);
        }
      } catch (err) {
        if (!mountedRef.current || reqId !== playRequestIdRef.current) {
          return;
        }
        switchingSourceRef.current = false;
        updateIsPlayerLoading(false);
        if (!isAbortError(err)) {
          updateIsPlaying(false);
          review.setError(errorMessage(err));
        }
      }
    },
    [
      fetchOrGetCachedAudioUrl,
      media,
      playAudioElement,
      prefetchNextVoicedPage,
      resetAutoFollowPause,
      review,
      scrollRowIntoCenter,
      syncFocusPage,
      updateIsPlayerLoading,
      updateIsPlaying,
      updatePlayingPageNo,
    ],
  );

  const pausePlayback = useCallback(() => {
    playRequestIdRef.current += 1;
    switchingSourceRef.current = false;
    for (const [pNo, entry] of inFlightAudioMapRef.current.entries()) {
      if (!entry.isPrefetch) {
        entry.controller.abort();
        inFlightAudioMapRef.current.delete(pNo);
      }
    }
    updateIsPlayerLoading(false);
    const el = audioElRef.current;
    if (el) {
      try {
        el.pause();
      } catch {
        // Ignore unimplemented JSDOM pause.
      }
    }
    if (playingPageNoRef.current !== null && currentLoadedUrlRef.current) {
      resumeEligibleRef.current = true;
    }
    updateIsPlaying(false);
    resetAutoFollowPause();
  }, [resetAutoFollowPause, updateIsPlayerLoading, updateIsPlaying]);

  const resumePausedPlayback = useCallback(async () => {
    const el = audioElRef.current;
    const targetPageNo = playingPageNoRef.current;
    if (!el || targetPageNo === null || !currentLoadedUrlRef.current) {
      return;
    }
    review.setError("");
    resumeEligibleRef.current = false;
    resetAutoFollowPause();
    syncFocusPage(targetPageNo);
    scrollRowIntoCenter(targetPageNo);
    const reqId = ++playRequestIdRef.current;
    const started = await playAudioElement(el, reqId);
    if (started) {
      prefetchNextVoicedPage(targetPageNo);
    }
  }, [
    playAudioElement,
    prefetchNextVoicedPage,
    resetAutoFollowPause,
    review,
    scrollRowIntoCenter,
    syncFocusPage,
  ]);

  const handleToggleTransportPlay = useCallback(() => {
    if (isPlayerLoadingRef.current || isPlayingRef.current) {
      pausePlayback();
      return;
    }
    if (
      resumeEligibleRef.current &&
      playingPageNoRef.current !== null &&
      Boolean(currentLoadedUrlRef.current)
    ) {
      void resumePausedPlayback();
      return;
    }
    const startPage = resolveStartVoicedPage(
      activePageNo,
      orderedPagesRef.current,
      voicedPageSet,
    );
    if (startPage !== null) {
      void playFromPage(startPage);
    }
  }, [
    activePageNo,
    pausePlayback,
    playFromPage,
    resumePausedPlayback,
    voicedPageSet,
  ]);

  const handleAudioEnded = useCallback(() => {
    const finishedPageNo = playingPageNoRef.current;
    if (finishedPageNo === null) return;
    const nextVoiced = findNextVoicedPageNo(finishedPageNo);
    if (nextVoiced !== null) {
      void playFromPage(nextVoiced, { preserveAutoFollowPause: true });
      return;
    }
    resumeEligibleRef.current = false;
    switchingSourceRef.current = false;
    updateIsPlaying(false);
    updateIsPlayerLoading(false);
    updatePlayingPageNo(null);
    setAudioTiming({ currentTime: 0, duration: 0 });
    resetAutoFollowPause();
  }, [
    findNextVoicedPageNo,
    playFromPage,
    resetAutoFollowPause,
    updateIsPlayerLoading,
    updateIsPlaying,
    updatePlayingPageNo,
  ]);

  const handlePlayRowAudio = useCallback(
    (targetPageNo: number) => {
      if (
        (isPlayingRef.current || isPlayerLoadingRef.current) &&
        playingPageNoRef.current === targetPageNo
      ) {
        pausePlayback();
        return;
      }
      if (
        !isPlayingRef.current &&
        !isPlayerLoadingRef.current &&
        resumeEligibleRef.current &&
        playingPageNoRef.current === targetPageNo &&
        Boolean(currentLoadedUrlRef.current)
      ) {
        void resumePausedPlayback();
        return;
      }
      void playFromPage(targetPageNo);
    },
    [pausePlayback, playFromPage, resumePausedPlayback],
  );

  const handleSpeedChange = useCallback((nextValue: string) => {
    if (!(SCROLL_PLAYBACK_SPEEDS as readonly string[]).includes(nextValue)) {
      return;
    }
    const nextSpeed = nextValue as ScrollPlaybackSpeed;
    playbackSpeedRef.current = nextSpeed;
    setPlaybackSpeed(nextSpeed);
    writeStoredPlaybackSpeed(nextSpeed);
    if (audioElRef.current) {
      audioElRef.current.playbackRate = Number(nextSpeed);
    }
  }, []);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = Number(playbackSpeed);
    }
  }, [playbackSpeed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      if (event.key !== " " && event.code !== "Space") return;
      if (lightboxPageNo !== null || activeDrawerPanel !== null) return;
      if (voicedPageNos.length === 0) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          'button, a, input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="button"], [role="combobox"], [role="option"], [role="tab"], [role="menuitem"], [role="textbox"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      handleToggleTransportPlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeDrawerPanel,
    handleToggleTransportPlay,
    lightboxPageNo,
    voicedPageNos.length,
  ]);

  // Lightbox keyboard left/right navigation
  const lightboxIndex = useMemo(
    () =>
      lightboxPageNo === null
        ? -1
        : orderedPages.findIndex((p) => p.page_no === lightboxPageNo),
    [lightboxPageNo, orderedPages],
  );
  const lightboxPage =
    lightboxIndex >= 0 ? orderedPages[lightboxIndex] : null;
  const lightboxPrevPage =
    lightboxIndex > 0 ? orderedPages[lightboxIndex - 1] : null;
  const lightboxNextPage =
    lightboxIndex >= 0 && lightboxIndex < orderedPages.length - 1
      ? orderedPages[lightboxIndex + 1]
      : null;

  useEffect(() => {
    if (lightboxPageNo === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && lightboxPrevPage) {
        event.preventDefault();
        setLightboxPageNo(lightboxPrevPage.page_no);
        syncFocusPage(lightboxPrevPage.page_no);
      } else if (event.key === "ArrowRight" && lightboxNextPage) {
        event.preventDefault();
        setLightboxPageNo(lightboxNextPage.page_no);
        syncFocusPage(lightboxNextPage.page_no);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxNextPage, lightboxPageNo, lightboxPrevPage, syncFocusPage]);

  const jumpSelectItems = useMemo(
    () =>
      orderedPages.map((p) => ({
        value: String(p.page_no),
        label: `${String(p.page_no).padStart(2, "0")} · ${p.digest?.title || p.title || `第 ${p.page_no} 页`}`,
      })),
    [orderedPages],
  );

  const displayTransportPageNo = playingPageNo ?? activePageNo;
  const transportTrackDensity: "normal" | "compact" | "ultra" =
    orderedPages.length > 40
      ? "ultra"
      : orderedPages.length > 18
        ? "compact"
        : "normal";

  useEffect(() => {
    const track = transportTrackRef.current;
    const segEl = transportSegmentElsRef.current[displayTransportPageNo];
    if (!track || !segEl) return;
    if (track.scrollWidth <= track.clientWidth + 1) return;
    const targetLeft =
      segEl.offsetLeft - track.clientWidth / 2 + segEl.offsetWidth / 2;
    const clampedLeft = Math.max(
      0,
      Math.min(track.scrollWidth - track.clientWidth, targetLeft),
    );
    if (typeof track.scrollTo === "function") {
      track.scrollTo({ left: clampedLeft, behavior: "smooth" });
    } else {
      track.scrollLeft = clampedLeft;
    }
  }, [displayTransportPageNo, orderedPages.length]);

  const activeOrderedIdx = orderedPages.findIndex(
    (p) => p.page_no === displayTransportPageNo,
  );
  const prevOrderedPageNo =
    activeOrderedIdx > 0 ? orderedPages[activeOrderedIdx - 1].page_no : null;
  const nextOrderedPageNo =
    activeOrderedIdx >= 0 && activeOrderedIdx < orderedPages.length - 1
      ? orderedPages[activeOrderedIdx + 1].page_no
      : null;

  const playingOrderedIdx =
    playingPageNo === null
      ? -1
      : orderedPages.findIndex((p) => p.page_no === playingPageNo);

  const getVoicedPageSeconds = useCallback(
    (item: NarrationPage): number => {
      const audioEntry = audioByPage.get(item.page_no);
      if (!audioEntry?.ready) return 0;
      if (audioEntry.seconds != null && audioEntry.seconds > 0) {
        return audioEntry.seconds;
      }
      return estimateSpeechSeconds(getEffectiveText(item));
    },
    [audioByPage, getEffectiveText],
  );

  const { currentSegmentRatio, transportElapsedSeconds } = useMemo(() => {
    if (playingPageNo === null || playingOrderedIdx < 0) {
      return { currentSegmentRatio: 0, transportElapsedSeconds: 0 };
    }
    let prefixSec = 0;
    for (let i = 0; i < playingOrderedIdx; i += 1) {
      prefixSec += getVoicedPageSeconds(orderedPages[i]);
    }
    const curItem = orderedPages[playingOrderedIdx];
    const segVoicedSec = curItem ? getVoicedPageSeconds(curItem) : 0;
    const { currentTime, duration } = audioTiming;

    let ratio = 0;
    let segElapsed = 0;
    if (Number.isFinite(duration) && duration > 0) {
      ratio = Math.min(1, Math.max(0, currentTime / duration));
      segElapsed = segVoicedSec > 0 ? ratio * segVoicedSec : currentTime;
    } else if (segVoicedSec > 0 && currentTime > 0) {
      ratio = Math.min(1, Math.max(0, currentTime / segVoicedSec));
      segElapsed = Math.min(segVoicedSec, Math.max(0, currentTime));
    }

    const totalElapsed =
      transportDurationSeconds > 0
        ? Math.min(transportDurationSeconds, prefixSec + segElapsed)
        : prefixSec + segElapsed;

    return {
      currentSegmentRatio: ratio,
      transportElapsedSeconds: totalElapsed,
    };
  }, [
    audioTiming,
    getVoicedPageSeconds,
    orderedPages,
    playingOrderedIdx,
    playingPageNo,
    transportDurationSeconds,
  ]);

  function renderQuizGap(item: NarrationPage) {
    const afterPageNo = item.page_no;
    const attached = insertedPagesByAfterPage.get(afterPageNo) ?? [];
    const suggestedKpTitle = suggestedGapTitleByPage.get(afterPageNo);
    const showUnconfiguredSuggestion =
      !pipeline.insertedConfigured &&
      attached.length === 0 &&
      suggestedKpTitle !== undefined;

    if (attached.length > 0) {
      return (
        <div
          ref={(node) => {
            quizGapElsRef.current[afterPageNo] = node;
          }}
          id={`scroll-quiz-gap-${afterPageNo}`}
          data-testid={`quiz-gap-inserted-${afterPageNo}`}
          className="my-3 space-y-2"
        >
          {attached.map((entry) => {
            const questionCount =
              entry.questions?.length ?? entry.config?.question_ids?.length ?? 0;
            const kpLabel =
              entry.knowledge_point_title ||
              pointsByPage.get(afterPageNo)?.[0]?.title ||
              "";
            const questionPreview = (entry.questions ?? [])
              .map((q) => q.title || q.prompt)
              .filter(Boolean)
              .join("；");

            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  syncFocusPage(afterPageNo);
                  onOpenInsertedForPage(afterPageNo, entry.id);
                  openDrawerPanel("inserted");
                }}
                className="group/ins flex w-full items-center justify-between gap-3 rounded-lg border border-border/80 bg-muted/25 px-4 py-2.5 text-left transition-colors hover:border-foreground/30 hover:bg-muted/55 focus-visible:ring-2 focus-visible:ring-ring outline-none"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <ListChecks
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-foreground">
                    {entry.title || `第 ${afterPageNo} 页后随堂小测`}
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                    {questionCount} 题
                  </span>
                  {kpLabel && (
                    <span className="rounded border border-border/70 bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {kpLabel}
                    </span>
                  )}
                  {questionPreview && (
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {questionPreview}
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-xs font-medium text-muted-foreground transition-colors group-hover/ins:text-foreground">
                  管理随堂
                </span>
              </button>
            );
          })}
        </div>
      );
    }

    if (showUnconfiguredSuggestion) {
      return (
        <div
          ref={(node) => {
            quizGapElsRef.current[afterPageNo] = node;
          }}
          id={`scroll-quiz-gap-${afterPageNo}`}
          data-testid={`quiz-gap-suggest-${afterPageNo}`}
          className="my-3"
        >
          <button
            type="button"
            disabled={pipeline.insertedActionDisabled}
            onClick={() => {
              syncFocusPage(afterPageNo);
              onTriggerRecommendInserted(afterPageNo);
              openDrawerPanel("inserted");
            }}
            className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-[#EDC3B4] bg-[#FCF1EC] px-4 py-2.5 text-left text-xs text-[#B4533A] transition-colors hover:bg-[#F8E5DC] focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55 outline-none dark:border-[#B4533A]/45 dark:bg-[#B4533A]/12 dark:text-[#E8957E] dark:hover:bg-[#B4533A]/20"
          >
            <span className="flex min-w-0 items-center gap-2 font-medium">
              <ListChecks className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                建议在此页后插入随堂小测
                {suggestedKpTitle ? ` · ${suggestedKpTitle}` : ""}
              </span>
            </span>
            <span className="shrink-0 rounded-md border border-[#EDC3B4] bg-background/85 px-2.5 py-1 text-[11px] font-semibold text-[#B4533A] dark:border-[#B4533A]/50 dark:bg-background/40 dark:text-[#E8957E]">
              去配置 / 推荐插题
            </span>
          </button>
        </div>
      );
    }

    return (
      <div
        ref={(node) => {
          quizGapElsRef.current[afterPageNo] = node;
        }}
        id={`scroll-quiz-gap-${afterPageNo}`}
        data-testid={`quiz-gap-subtle-${afterPageNo}`}
        className="group/gap relative flex h-6 items-center justify-center"
      >
        <div className="flex w-full items-center gap-2.5 opacity-0 transition-opacity duration-150 group-hover/gap:opacity-100 focus-within:opacity-100 motion-reduce:transition-none">
          <span className="h-px flex-1 bg-border/80" aria-hidden="true" />
          <button
            type="button"
            disabled={pipeline.insertedActionDisabled}
            onClick={() => {
              syncFocusPage(afterPageNo);
              onOpenInsertedForPage(afterPageNo);
              openDrawerPanel("inserted");
            }}
            className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 outline-none"
          >
            <span>+ 在第 {afterPageNo} 页后插入随堂小测</span>
          </button>
          <span className="h-px flex-1 bg-border/80" aria-hidden="true" />
        </div>
      </div>
    );
  }

  function renderStoryboardRow(item: NarrationPage) {
    const pageNo = item.page_no;
    const isActivePage = activePageNo === pageNo;
    const localText = getEffectiveText(item);
    const dirty = isPageDirty(item);
    const status = item.narration?.status;
    const isAccepted = status === "accepted";
    const statusVisual = getRowStatusVisual(status, dirty);
    const compareOpen = Boolean(compareMap[pageNo]);
    const sourceSubMode = sourceSubModeMap[pageNo] ?? "digest";
    const rowBusy = rowBusyMap[pageNo];
    const disableRowWrite = Boolean(rowBusy) || review.busyNow;

    const audioEntry = audioByPage.get(pageNo);
    const hasReadyAudio = Boolean(audioEntry?.ready);
    const charCount = countVisibleChars(localText);
    const estSeconds = estimateSpeechSeconds(localText);
    const displaySeconds =
      !dirty &&
      !needsResynthMap[pageNo] &&
      hasReadyAudio &&
      audioEntry?.seconds != null &&
      audioEntry.seconds > 0
        ? Math.max(1, Math.round(audioEntry.seconds))
        : estSeconds;

    const showModifiedAudioHint =
      Boolean(needsResynthMap[pageNo]) ||
      (dirty && (hasReadyAudio || isAccepted || Boolean(getCommittedBase(item))));

    const pageTitle =
      item.digest?.title || item.title || `第 ${pageNo} 页`;
    const digestText = (item.digest?.text || item.source_text || "").trim();
    const rawText = (item.raw_text || item.source_text || "").trim();
    const hasDistinctRawText = Boolean(
      item.digest?.text && rawText && item.digest.text.trim() !== rawText,
    );
    const activeSourceText =
      sourceSubMode === "raw" && hasDistinctRawText
        ? rawText
        : digestText || rawText || "（本页暂无提取文本）";

    const anchors = (item.narration?.anchors ?? []).filter((a) => a.trim().length > 0);
    const pagePoints = pointsByPage.get(pageNo) ?? [];
    const isBroadcastingRow = isPlaying && playingPageNo === pageNo;
    const isRowAudioLoading = isPlayerLoading && playingPageNo === pageNo;

    return (
      <Fragment key={pageNo}>
        <section
          ref={(node) => {
            rowElsRef.current[pageNo] = node;
          }}
          id={`scroll-page-${pageNo}`}
          data-page-no={pageNo}
          data-playing={isBroadcastingRow ? "true" : undefined}
          aria-label={`第 ${pageNo} 页分镜`}
          onClick={() => syncFocusPage(pageNo)}
          onFocusCapture={() => syncFocusPage(pageNo)}
          className={cn(
            "relative grid gap-5 border-b border-border/60 py-6 transition-[background-color,grid-template-columns] duration-200 motion-reduce:transition-none",
            compareOpen
              ? "md:grid-cols-[44px_220px_minmax(0,1fr)] xl:grid-cols-[48px_264px_minmax(0,1fr)]"
              : "md:grid-cols-[44px_340px_minmax(0,1fr)] xl:grid-cols-[48px_400px_minmax(0,1fr)]",
            isBroadcastingRow
              ? "-mx-3 rounded-lg bg-[#EFF5F1]/85 px-3 dark:bg-emerald-950/25"
              : isActivePage
                ? "-mx-3 rounded-lg bg-[#EEF0F4]/65 px-3 dark:bg-muted/30"
                : "hover:bg-muted/20",
          )}
        >
          {isBroadcastingRow && (
            <span
              aria-hidden="true"
              data-testid={`row-playing-bar-${pageNo}`}
              className="pointer-events-none absolute inset-y-3 left-0 w-[3px] rounded-full bg-[#3D6B52] dark:bg-emerald-400/80"
            />
          )}
          {/* 1. 左列页号轨 */}
          <div className="flex items-center gap-2 md:flex-col md:items-start md:gap-2 md:pt-0.5">
            <button
              type="button"
              onClick={() => syncFocusPage(pageNo)}
              aria-current={isActivePage ? "true" : undefined}
              className={cn(
                "font-mono text-sm font-semibold tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring rounded",
                isActivePage
                  ? "text-foreground"
                  : "text-muted-foreground/80 hover:text-foreground",
              )}
            >
              {String(pageNo).padStart(2, "0")}
            </button>
            <span
              className={cn("size-2 shrink-0 rounded-full", statusVisual.dotClass)}
              title={statusVisual.dotLabel}
              aria-label={statusVisual.dotLabel}
            />
          </div>

          {/* 2. 中列真实幻灯片画面 */}
          <div className="flex min-w-0 flex-col gap-2">
            <button
              type="button"
              aria-label={`放大审阅第 ${pageNo} 页幻灯片`}
              onClick={(e) => {
                e.stopPropagation();
                syncFocusPage(pageNo);
                setLightboxPageNo(pageNo);
              }}
              className="group/slide relative block w-full overflow-hidden rounded-lg text-left transition-shadow hover:ring-1 hover:ring-foreground/25 focus-visible:ring-2 focus-visible:ring-ring outline-none"
            >
              <SlidePageThumbnail
                courseId={courseId}
                materialId={materialId}
                page={item}
                activePageImage={isActivePage ? media.pageImage : undefined}
              />
              <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-[#161A21]/80 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 transition-opacity duration-150 group-hover/slide:opacity-100 group-focus-visible/slide:opacity-100 motion-reduce:transition-none">
                <Maximize2 className="size-3" aria-hidden="true" />
                <span>审阅大图</span>
              </span>
            </button>
          </div>

          {/* 3. 右列原地直改讲稿区 */}
          <div className="flex min-w-0 flex-col gap-2.5">
            {/* 顶部轻元信息行 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="truncate text-sm font-semibold text-foreground/90">
                  {pageTitle}
                </h3>
                {isBroadcastingRow && (
                  <span
                    data-testid={`row-playing-badge-${pageNo}`}
                    className="inline-flex h-5 items-center gap-1 rounded-full border border-[#BFD6C8] bg-[#EAF3EE] px-2 text-[11px] font-medium text-[#2F5D46] dark:border-emerald-700/50 dark:bg-emerald-950/45 dark:text-emerald-300"
                  >
                    <span
                      className="size-1.5 rounded-full bg-[#3D6B52] motion-safe:animate-pulse dark:bg-emerald-400"
                      aria-hidden="true"
                    />
                    <span>播报中</span>
                  </span>
                )}
                <span
                  className={cn(
                    "inline-flex h-5 items-center rounded-full border px-2 text-[11px] font-medium",
                    statusVisual.badgeClass,
                  )}
                >
                  {statusVisual.badgeLabel}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {charCount} 字 · 约 {displaySeconds} 秒
                  {dirty ? " · 未保存" : ""}
                </span>
              </div>

              {/* 轻量开关 讲稿 | 原文 */}
              <div
                role="group"
                aria-label={`第 ${pageNo} 页讲稿与原文切换`}
                className="inline-flex h-6 shrink-0 items-center rounded-md bg-muted/75 p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={!compareOpen}
                  onClick={() =>
                    setCompareMap((prev) => ({ ...prev, [pageNo]: false }))
                  }
                  className={cn(
                    "h-full rounded px-2 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    !compareOpen
                      ? "bg-background text-foreground shadow-2xs ring-1 ring-border/70"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  讲稿
                </button>
                <button
                  type="button"
                  aria-pressed={compareOpen}
                  onClick={() =>
                    setCompareMap((prev) => ({ ...prev, [pageNo]: true }))
                  }
                  className={cn(
                    "h-full rounded px-2 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    compareOpen
                      ? "bg-background text-foreground shadow-2xs ring-1 ring-border/70"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  原文
                </button>
              </div>
            </div>

            {item.narration?.stale_reason && (
              <div className="flex items-start gap-1.5 rounded-md border border-[#EDC3B4] bg-[#FCF1EC] px-2.5 py-1.5 text-xs text-[#B4533A] dark:border-[#B4533A]/45 dark:bg-[#B4533A]/12 dark:text-[#E8957E]">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{item.narration.stale_reason}</span>
              </div>
            )}

            {/* 讲稿编辑与原文并排对照 */}
            <div
              className={cn(
                "grid gap-4",
                compareOpen ? "lg:grid-cols-2" : "grid-cols-1",
              )}
            >
              <div className="min-w-0">
                <Textarea
                  id={`scroll-script-textarea-${pageNo}`}
                  aria-label={`第 ${pageNo} 页口播讲稿`}
                  rows={3}
                  value={localText}
                  onChange={(e) => handleDraftChange(item, e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      (e.ctrlKey || e.metaKey) &&
                      e.key.toLowerCase() === "s" &&
                      dirty
                    ) {
                      e.preventDefault();
                      void handleSaveRow(item);
                    }
                  }}
                  placeholder="本页尚未生成口播讲稿，可直接在此撰写，或点击下方「AI 重写」自动生成。"
                  className="min-h-[92px] resize-y rounded-md border-transparent bg-transparent px-2.5 py-2 text-[15px] leading-7 text-foreground shadow-none transition-colors hover:border-dashed hover:border-border focus-visible:border-solid focus-visible:border-border focus-visible:bg-background dark:bg-transparent dark:focus-visible:bg-background"
                />
              </div>

              {compareOpen && (
                <div
                  data-testid={`source-compare-${pageNo}`}
                  aria-label={`第 ${pageNo} 页原文对照`}
                  className="flex min-w-0 flex-col gap-2 border-t border-border/60 pt-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {sourceSubMode === "raw" && hasDistinctRawText
                        ? "原始解析文本"
                        : "整理稿原文"}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {hasDistinctRawText && (
                        <div className="inline-flex h-5 items-center rounded bg-muted/75 p-0.5 text-[10.5px]">
                          <button
                            type="button"
                            onClick={() =>
                              setSourceSubModeMap((prev) => ({
                                ...prev,
                                [pageNo]: "digest",
                              }))
                            }
                            className={cn(
                              "h-full rounded px-1.5 font-medium",
                              sourceSubMode === "digest"
                                ? "bg-background text-foreground shadow-2xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            整理稿
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSourceSubModeMap((prev) => ({
                                ...prev,
                                [pageNo]: "raw",
                              }))
                            }
                            className={cn(
                              "h-full rounded px-1.5 font-medium",
                              sourceSubMode === "raw"
                                ? "bg-background text-foreground shadow-2xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            原始文本
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          syncFocusPage(pageNo);
                          openDrawerPanel("source");
                        }}
                        className="text-[11px] font-medium text-muted-foreground underline decoration-border underline-offset-3 transition-colors hover:text-foreground"
                      >
                        编辑整理稿
                      </button>
                    </div>
                  </div>
                  <div className="max-h-52 overflow-y-auto rounded-md bg-muted/45 p-3 text-xs leading-6 whitespace-pre-wrap break-words text-foreground/80 [scrollbar-width:thin]">
                    {activeSourceText}
                  </div>
                </div>
              )}
            </div>

            {/* 要点锚点与知识点标签（低饱和中性小字） */}
            {(anchors.length > 0 || pagePoints.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                {pagePoints.map((pt) => (
                  <button
                    key={`kp-${pt.id}`}
                    type="button"
                    onClick={() => onOpenKnowledgeTab?.()}
                    disabled={!onOpenKnowledgeTab}
                    className={cn(
                      "inline-flex items-center gap-1 rounded bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground",
                      onOpenKnowledgeTab && "hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Layers className="size-3 shrink-0" aria-hidden="true" />
                    <span>{pt.title}</span>
                  </button>
                ))}
                {anchors.map((anchor, idx) => (
                  <span
                    key={`anchor-${idx}-${anchor}`}
                    className={cn(
                      "inline-flex items-center rounded bg-muted/45 px-1.5 py-0.5 text-[11px] text-muted-foreground",
                      isCodeLikeTerm(anchor) && "font-mono text-[10.5px]",
                    )}
                  >
                    {anchor}
                  </span>
                ))}
              </div>
            )}

            {/* 轻量动作行 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {hasReadyAudio ? (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      variant={isBroadcastingRow ? "default" : "outline"}
                      disabled={disableRowWrite}
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePlayRowAudio(pageNo);
                      }}
                      className={cn(
                        isBroadcastingRow &&
                          "bg-[#2F5D46] text-white hover:bg-[#264C39] dark:bg-emerald-700 dark:text-white dark:hover:bg-emerald-600",
                      )}
                    >
                      {isRowAudioLoading ? (
                        <>
                          <Loader2
                            className="size-3 animate-spin"
                            aria-hidden="true"
                          />
                          <span>加载中…</span>
                        </>
                      ) : isBroadcastingRow ? (
                        <>
                          <Pause className="size-3" aria-hidden="true" />
                          <span>暂停 · {displaySeconds}s</span>
                        </>
                      ) : (
                        <>
                          <Play className="size-3" aria-hidden="true" />
                          <span>试听本页 · {displaySeconds}s</span>
                        </>
                      )}
                    </Button>
                    {(showModifiedAudioHint || audioEntry?.voice_mismatch) && (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={
                          disableRowWrite ||
                          review.audioState?.available === false ||
                          !isAccepted ||
                          dirty
                        }
                        title={
                          dirty
                            ? "请先保存本页修改后再重新合成配音"
                            : !isAccepted
                              ? "请先接受本页讲稿后再合成配音"
                              : undefined
                        }
                        onClick={() => void handleSynthesizeRowAudio(pageNo)}
                      >
                        <Volume2 className="size-3" />
                        <span>
                          {rowBusy === "audio"
                            ? "合成中…"
                            : audioEntry?.voice_mismatch
                              ? "按新音色重配"
                              : "重新合成"}
                        </span>
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={
                      disableRowWrite ||
                      review.audioState?.available === false ||
                      !isAccepted ||
                      dirty
                    }
                    title={
                      review.audioState?.available === false
                        ? "未配置语音合成服务"
                        : !isAccepted
                          ? "请先接受本页讲稿再合成配音"
                          : dirty
                            ? "请先保存本页修改再合成配音"
                            : undefined
                    }
                    onClick={() => void handleSynthesizeRowAudio(pageNo)}
                  >
                    <Mic className="size-3" />
                    <span>{rowBusy === "audio" ? "合成中…" : "合成配音"}</span>
                  </Button>
                )}

                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={disableRowWrite || review.quota?.available === false}
                  onClick={() => void handleRewriteRow(pageNo)}
                >
                  <Sparkles className="size-3" />
                  <span>{rowBusy === "rewrite" ? "重写中…" : "AI 重写"}</span>
                </Button>

                {!isAccepted && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={disableRowWrite || !localText.trim()}
                    onClick={() => void handleAcceptRow(item)}
                  >
                    <Check className="size-3" />
                    <span>{rowBusy === "accept" ? "接受中…" : "接受本页"}</span>
                  </Button>
                )}
              </div>

              {/* 仅当有本地未保存改动时显现炭黑实心「保存」与「还原」按钮 */}
              {dirty && (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={disableRowWrite}
                    onClick={() => handleRevertDraft(pageNo)}
                  >
                    <RotateCcw className="size-3" />
                    <span>还原</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    disabled={disableRowWrite || !localText.trim()}
                    onClick={() => void handleSaveRow(item)}
                    className="bg-[#161A21] text-white hover:bg-[#2B313D] dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                  >
                    <Save className="size-3" />
                    <span>{rowBusy === "save" ? "保存中…" : "保存"}</span>
                  </Button>
                </div>
              )}
            </div>

            {showModifiedAudioHint && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#B4533A] dark:text-[#E8957E]">
                <span>讲稿已改，可重新合成本页配音</span>
                {!dirty && isAccepted && review.audioState?.available !== false && (
                  <button
                    type="button"
                    disabled={disableRowWrite}
                    onClick={() => void handleSynthesizeRowAudio(pageNo)}
                    className="font-semibold underline underline-offset-3 hover:opacity-80 disabled:opacity-50"
                  >
                    立即重新合成
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 行间随堂测试插槽 */}
        {renderQuizGap(item)}
      </Fragment>
    );
  }

  return (
    <div
      data-testid="focus-layout-script-scroll"
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-[#F7F8FA] dark:bg-muted/10"
    >
      {/* 单一受控音频节点：统一承载长卷连播与单页试听，杜绝双音频并发 */}
      <audio
        ref={audioElRef}
        data-testid="script-scroll-audio"
        aria-label="讲稿长卷连续播放器"
        preload="auto"
        className="hidden"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          el.playbackRate = Number(playbackSpeedRef.current);
          setAudioTiming({
            currentTime: el.currentTime || 0,
            duration: Number.isFinite(el.duration) ? el.duration : 0,
          });
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setAudioTiming({
            currentTime: el.currentTime || 0,
            duration: Number.isFinite(el.duration) ? el.duration : 0,
          });
        }}
        onPlay={(e) => {
          e.currentTarget.playbackRate = Number(playbackSpeedRef.current);
          updateIsPlaying(true);
        }}
        onPause={() => {
          if (!switchingSourceRef.current) {
            updateIsPlaying(false);
          }
        }}
        onEnded={handleAudioEnded}
      />

      {/* 单一垂直滚动容器 */}
      <div
        ref={scrollContainerRef}
        data-testid="script-scroll-container"
        onWheel={markUserScrollIntent}
        onTouchMove={markUserScrollIntent}
        onScroll={handleScrollContainerScroll}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain scroll-smooth motion-reduce:scroll-auto [scrollbar-width:thin]"
      >
        <article
          aria-label="讲稿长卷"
          className="mx-auto min-h-full w-full max-w-[1120px] bg-background px-4 pt-6 pb-28 sm:border-x sm:border-border/60 sm:px-8"
        >
          {/* 卷首区 Masthead */}
          <header className="border-b border-border/75 pb-5">
            <h1
              style={{ fontFamily: "var(--font-heading)" }}
              className="font-heading text-xl leading-snug font-bold tracking-tight text-foreground sm:text-2xl"
            >
              {materialTitle || review.data?.title || "未命名课件"}
            </h1>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                <span>
                  共 {totalPages} 页 · 已审 {pipeline.acceptedCount}/{totalPages} · 已配音{" "}
                  {pipeline.readyAudioCount}/{totalPages}
                </span>
                {totalChars > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {totalChars} 字 · 预计 {formatClock(totalEstimatedSeconds)}
                    </span>
                  </>
                )}
                {focusContext.readingRuleLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    {focusContext.onEditReadingRule ? (
                      <button
                        type="button"
                        onClick={focusContext.onEditReadingRule}
                        className="inline-flex items-center gap-1 border-b border-dashed border-muted-foreground/50 text-foreground/80 transition-colors hover:border-foreground hover:text-foreground"
                      >
                        <Clock className="size-3" aria-hidden="true" />
                        <span>{focusContext.readingRuleLabel}</span>
                      </button>
                    ) : (
                      <span>{focusContext.readingRuleLabel}</span>
                    )}
                  </>
                )}
                {pipeline.pendingCount > 0 && (
                  <button
                    type="button"
                    disabled={review.busyNow}
                    onClick={onAcceptAllDrafts}
                    className="ml-1 font-medium text-[#B4691F] underline underline-offset-3 hover:opacity-80 disabled:opacity-50 dark:text-[#E5A762]"
                  >
                    接受全部待审 ({pipeline.pendingCount})
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasKnowledgeGroups && (
                  <div
                    role="tablist"
                    aria-label="长卷分组方式"
                    className="inline-flex h-7 items-center rounded-lg bg-muted p-0.5 text-xs"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={railMode === "knowledge"}
                      onClick={() => onRailModeChange("knowledge")}
                      className={cn(
                        "inline-flex h-full items-center gap-1 rounded-md px-2.5 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        railMode === "knowledge"
                          ? "bg-background text-foreground shadow-2xs ring-1 ring-border/75"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Layers className="size-3" aria-hidden="true" />
                      <span>按知识点</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={railMode === "page"}
                      onClick={() => onRailModeChange("page")}
                      className={cn(
                        "inline-flex h-full items-center gap-1 rounded-md px-2.5 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        railMode === "page"
                          ? "bg-background text-foreground shadow-2xs ring-1 ring-border/75"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <List className="size-3" aria-hidden="true" />
                      <span>按页码</span>
                    </button>
                  </div>
                )}

                {orderedPages.length > 0 && (
                  <Select
                    items={jumpSelectItems}
                    value={String(activePageNo)}
                    onValueChange={(next) => {
                      if (next !== null) {
                        jumpToPage(Number(next));
                      }
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label="快捷跳转页码"
                      className="h-7 px-2.5 text-xs tabular-nums"
                    >
                      <span>
                        第 {activePageNo} / {totalPages} 页
                      </span>
                    </SelectTrigger>
                    <SelectContent
                      align="end"
                      alignItemWithTrigger={false}
                      className="max-h-72 min-w-56"
                    >
                      {isKnowledgeMode ? (
                        slideGroups.map((group, idx) => (
                          <SelectGroup key={group.key}>
                            <SelectLabel className="truncate font-semibold">
                              {toChineseSectionNumeral(idx + 1)} · {group.title}
                            </SelectLabel>
                            {group.pages.map((p) => (
                              <SelectItem
                                key={p.page_no}
                                value={String(p.page_no)}
                                className="text-xs"
                              >
                                <span className="font-mono text-muted-foreground tabular-nums">
                                  {String(p.page_no).padStart(2, "0")}
                                </span>
                                <span className="truncate">
                                  {" · "}
                                  {p.digest?.title || p.title || `第 ${p.page_no} 页`}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))
                      ) : (
                        <SelectGroup>
                          {orderedPages.map((p) => (
                            <SelectItem
                              key={p.page_no}
                              value={String(p.page_no)}
                              className="text-xs"
                            >
                              <span className="font-mono text-muted-foreground tabular-nums">
                                {String(p.page_no).padStart(2, "0")}
                              </span>
                              <span className="truncate">
                                {" · "}
                                {p.digest?.title || p.title || `第 ${p.page_no} 页`}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>
          </header>

          {/* 主体分镜行列表（按知识点分组或按页顺序） */}
          {orderedPages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
              <p className="text-sm text-muted-foreground">
                这份课件还没有可展示的页面，可先执行「一键梳理」整理页面与讲稿。
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={review.busyNow || review.quota?.available === false}
                onClick={onRunPipeline}
              >
                <Sparkles className="size-3.5" />
                <span>一键梳理</span>
              </Button>
            </div>
          ) : isKnowledgeMode ? (
            <div>
              {slideGroups.map((group, groupIndex) => (
                <div key={group.key} data-testid={`knowledge-group-${group.key}`}>
                  <div className="mt-7 flex items-baseline justify-between gap-3 border-b border-foreground/75 pb-2">
                    <h2
                      style={{ fontFamily: "var(--font-heading)" }}
                      className="font-heading text-base leading-snug font-bold text-foreground sm:text-lg"
                    >
                      {toChineseSectionNumeral(groupIndex + 1)} ·{" "}
                      {group.section ? `${group.section} — ` : ""}
                      {group.title}
                    </h2>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {group.pages.length} 页
                    </span>
                  </div>
                  {group.pages.map((item) => renderStoryboardRow(item))}
                </div>
              ))}
            </div>
          ) : (
            <div>{orderedPages.map((item) => renderStoryboardRow(item))}</div>
          )}
        </article>
      </div>

      {/* 手动滚动避让浮标：播放中手动浏览其他页时浮现于走带上方 */}
      {isPlaying && autoFollowPaused && playingPageNo !== null && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[68px] z-20 flex justify-center px-4">
          <button
            type="button"
            data-testid="return-to-playing-page"
            onClick={handleReturnToPlayingPage}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-border/85 bg-background/95 px-3.5 py-1.5 text-xs font-medium text-foreground shadow-md backdrop-blur transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring outline-none"
          >
            <span
              className="size-1.5 rounded-full bg-[#3D6B52] dark:bg-emerald-400"
              aria-hidden="true"
            />
            <span>回到正在播报的第 {playingPageNo} 页</span>
          </button>
        </div>
      )}

      {/* 底部固定连播走带（64px Transport Bar） */}
      <footer
        aria-label="全卷播放与合成走带"
        className="shrink-0 border-t bg-background/95 px-4 py-2.5 backdrop-blur"
      >
        <div className="mx-auto flex min-h-11 max-w-[1280px] flex-wrap items-center justify-between gap-3 md:flex-nowrap">
          {/* 左侧：连播控制 + 当前页码与实时播放时长 + 倍速切换 */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="跳至上一页"
                disabled={prevOrderedPageNo === null}
                onClick={() => {
                  if (prevOrderedPageNo === null) return;
                  if (
                    (isPlaying || isPlayerLoading) &&
                    voicedPageSet.has(prevOrderedPageNo)
                  ) {
                    void playFromPage(prevOrderedPageNo);
                  } else {
                    if (isPlaying || isPlayerLoading) pausePlayback();
                    jumpToPage(prevOrderedPageNo);
                  }
                }}
              >
                <ChevronLeft />
              </Button>
              <Button
                type="button"
                size="sm"
                data-testid="transport-play-button"
                variant={voicedPageNos.length > 0 ? "default" : "outline"}
                disabled={voicedPageNos.length === 0}
                title={
                  voicedPageNos.length === 0
                    ? "暂无已合成配音页，请先生成配音"
                    : isPlaying
                      ? "暂停长卷播放（Space）"
                      : "在长卷内连续播放配音（Space）"
                }
                onClick={handleToggleTransportPlay}
                className={cn(
                  voicedPageNos.length > 0 &&
                    "bg-[#161A21] text-white hover:bg-[#2B313D] dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200",
                )}
              >
                {isPlayerLoading ? (
                  <>
                    <Loader2
                      className="size-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    <span>加载中</span>
                  </>
                ) : isPlaying ? (
                  <>
                    <Pause className="size-3.5" aria-hidden="true" />
                    <span>暂停</span>
                  </>
                ) : (
                  <>
                    <Play className="size-3.5" aria-hidden="true" />
                    <span>播放</span>
                  </>
                )}
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="跳至下一页"
                disabled={nextOrderedPageNo === null}
                onClick={() => {
                  if (nextOrderedPageNo === null) return;
                  if (
                    (isPlaying || isPlayerLoading) &&
                    voicedPageSet.has(nextOrderedPageNo)
                  ) {
                    void playFromPage(nextOrderedPageNo);
                  } else {
                    if (isPlaying || isPlayerLoading) pausePlayback();
                    jumpToPage(nextOrderedPageNo);
                  }
                }}
              >
                <ChevronRight />
              </Button>
            </div>

            <span
              data-testid="transport-page-duration"
              className="text-xs font-medium text-muted-foreground tabular-nums"
            >
              第 {displayTransportPageNo} / {totalPages} 页 ·{" "}
              {formatClock(transportElapsedSeconds)} /{" "}
              {formatClock(transportDurationSeconds)}
            </span>

            <Select
              items={SPEED_SELECT_ITEMS}
              value={playbackSpeed}
              onValueChange={(next) => {
                if (next !== null) {
                  handleSpeedChange(next);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label="播放倍速"
                title="调整长卷播放倍速"
                className="h-7 px-2 text-xs tabular-nums"
              >
                <span>{playbackSpeed}×</span>
              </SelectTrigger>
              <SelectContent
                side="top"
                align="start"
                alignItemWithTrigger={false}
                className="min-w-20"
              >
                <SelectGroup>
                  {SCROLL_PLAYBACK_SPEEDS.map((spd) => (
                    <SelectItem
                      key={spd}
                      value={spd}
                      className="text-xs tabular-nums"
                    >
                      {spd}×
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {/* 中间：多段比例页面进度条 + 随堂菱形小标 */}
          {orderedPages.length > 0 && (
            <div
              ref={transportTrackRef}
              role="group"
              aria-label="页面进度分段条"
              data-density={transportTrackDensity}
              className="order-last w-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:order-none md:w-auto"
            >
              <div
                className={cn(
                  "flex min-w-full items-center",
                  transportTrackDensity === "ultra"
                    ? "gap-[2px]"
                    : transportTrackDensity === "compact"
                      ? "gap-0.5"
                      : "gap-1",
                )}
              >
                {orderedPages.map((item, segIdx) => {
                  const pNo = item.page_no;
                  const isCurrent = pNo === displayTransportPageNo;
                  const audioEntry = audioByPage.get(pNo);
                  const hasReadyAudio = Boolean(audioEntry?.ready);
                  const text = getEffectiveText(item);
                  const estSec = estimateSpeechSeconds(text);
                  const weight = Math.max(
                    5,
                    hasReadyAudio &&
                      audioEntry?.seconds != null &&
                      audioEntry.seconds > 0
                      ? Math.round(audioEntry.seconds)
                      : estSec || 12,
                  );
                  const pTitle =
                    item.digest?.title || item.title || `第 ${pNo} 页`;
                  const attachedInserted = insertedPagesByAfterPage.get(pNo) ?? [];
                  const isSuggestedQuizSeam =
                    !pipeline.insertedConfigured &&
                    attachedInserted.length === 0 &&
                    suggestedGapTitleByPage.has(pNo);

                  let segFillPct = 0;
                  if (hasReadyAudio && playingPageNo !== null) {
                    if (playingOrderedIdx >= 0 && segIdx < playingOrderedIdx) {
                      segFillPct = 100;
                    } else if (pNo === playingPageNo) {
                      segFillPct = Math.round(currentSegmentRatio * 10000) / 100;
                    }
                  }

                  return (
                    <Fragment key={`seg-${pNo}`}>
                      <button
                        ref={(el) => {
                          transportSegmentElsRef.current[pNo] = el;
                        }}
                        type="button"
                        data-testid={`transport-segment-${pNo}`}
                        data-voiced={hasReadyAudio ? "true" : "false"}
                        aria-label={`定位到第 ${pNo} 页`}
                        aria-current={isCurrent ? "step" : undefined}
                        title={`第 ${pNo} 页 · ${pTitle}${hasReadyAudio ? "" : "（未配音）"}`}
                        style={{ flexGrow: weight, flexBasis: 0 }}
                        onClick={() => {
                          if (isPlaying || isPlayerLoading) {
                            if (hasReadyAudio) {
                              void playFromPage(pNo);
                            } else {
                              pausePlayback();
                              jumpToPage(pNo);
                            }
                          } else {
                            jumpToPage(pNo);
                          }
                        }}
                        className={cn(
                          "group/seg flex h-7 items-center rounded-sm py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          transportTrackDensity === "ultra"
                            ? "min-w-[4px]"
                            : transportTrackDensity === "compact"
                              ? "min-w-[5px]"
                              : "min-w-[10px]",
                        )}
                      >
                        <span
                          className={cn(
                            "relative block w-full overflow-hidden rounded-full transition-all",
                            isCurrent ? "h-2.5" : "h-2",
                            hasReadyAudio
                              ? cn(
                                  "bg-[#DCEBE2] group-hover/seg:bg-[#C6DFD0] dark:bg-emerald-950/60 dark:group-hover/seg:bg-emerald-900/65",
                                  isCurrent &&
                                    "ring-1 ring-[#3D6B52]/45 dark:ring-emerald-400/45",
                                )
                              : cn(
                                  "border border-border/65 bg-muted/85 group-hover/seg:bg-muted-foreground/15 dark:bg-zinc-800/65",
                                  isCurrent && "ring-1 ring-foreground/30",
                                ),
                          )}
                        >
                          <span
                            data-testid={`transport-segment-fill-${pNo}`}
                            style={{ width: `${segFillPct}%` }}
                            className={cn(
                              "block h-full rounded-full transition-[width] duration-100 ease-linear motion-reduce:transition-none",
                              pNo === playingPageNo
                                ? "bg-[#2F5D46] dark:bg-emerald-400"
                                : "bg-[#5B8A70] dark:bg-emerald-500/80",
                            )}
                          />
                        </span>
                      </button>

                      {attachedInserted.length > 0 && (
                        <button
                          type="button"
                          data-testid={`transport-quiz-diamond-${pNo}`}
                          aria-label={`第 ${pNo} 页后随堂插页`}
                          title={`第 ${pNo} 页后已插入随堂小测（${attachedInserted.length} 处）`}
                          onClick={() => jumpToQuizGap(pNo, attachedInserted[0])}
                          className={cn(
                            "flex h-6 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            transportTrackDensity === "ultra"
                              ? "w-2"
                              : transportTrackDensity === "compact"
                                ? "w-2.5"
                                : "w-3.5",
                          )}
                        >
                          <span
                            className={cn(
                              "rotate-45 bg-[#8C93A0] transition-transform hover:scale-125 dark:bg-zinc-400",
                              transportTrackDensity === "normal"
                                ? "size-2"
                                : "size-1.5",
                            )}
                          />
                        </button>
                      )}

                      {isSuggestedQuizSeam && (
                        <button
                          type="button"
                          data-testid={`transport-quiz-suggest-diamond-${pNo}`}
                          aria-label={`建议在第 ${pNo} 页后插入随堂`}
                          title={`建议在第 ${pNo} 页后插入随堂小测`}
                          onClick={() => jumpToQuizGap(pNo)}
                          className={cn(
                            "flex h-6 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            transportTrackDensity === "ultra"
                              ? "w-2"
                              : transportTrackDensity === "compact"
                                ? "w-2.5"
                                : "w-3.5",
                          )}
                        >
                          <span
                            className={cn(
                              "rotate-45 border-[1.5px] border-[#B4533A] bg-background transition-transform hover:scale-125 dark:border-[#E8957E]",
                              transportTrackDensity === "normal"
                                ? "size-2"
                                : "size-1.5",
                            )}
                          />
                        </button>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {/* 右侧：配音设置 + 合成视频 */}
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={voiceSettingsOpen ? "secondary" : "outline"}
              aria-pressed={voiceSettingsOpen}
              title={`当前音色：${pipeline.activeVoiceLabel}`}
              onClick={onToggleVoiceSettings}
            >
              <SlidersHorizontal className="size-3.5" />
              <span>配音设置</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant={
                allReadyForVideo && deckVideo.videoState !== "running"
                  ? "default"
                  : "outline"
              }
              onClick={() => openDrawerPanel("video")}
              className={cn(
                allReadyForVideo &&
                  deckVideo.videoState !== "running" &&
                  "bg-[#161A21] text-white hover:bg-[#2B313D] dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200",
              )}
            >
              <Film className="size-3.5" />
              <span>
                {deckVideo.videoState === "running"
                  ? "合成视频中…"
                  : deckVideo.videoState === "ready"
                    ? "合成视频 · 已就绪"
                    : deckVideo.videoState === "stale"
                      ? "合成视频 · 待更新"
                      : "合成视频"}
              </span>
            </Button>
          </div>
        </div>
      </footer>

      {/* 幻灯片大图审阅弹窗 Lightbox Dialog */}
      <Dialog
        open={lightboxPage !== null}
        onOpenChange={(open) => {
          if (!open) setLightboxPageNo(null);
        }}
      >
        {lightboxPage && (
          <DialogContent className="max-w-4xl gap-3 p-4 sm:max-w-4xl sm:p-5">
            <DialogHeader className="pr-8">
              <DialogTitle>
                第 {lightboxPage.page_no} 页 ·{" "}
                {lightboxPage.digest?.title ||
                  lightboxPage.title ||
                  "课件画面审阅"}
              </DialogTitle>
              <DialogDescription className="tabular-nums">
                第 {lightboxIndex + 1} / {orderedPages.length} 页 · 支持键盘左右方向键切换
              </DialogDescription>
            </DialogHeader>

            <SlidePageThumbnail
              courseId={courseId}
              materialId={materialId}
              page={lightboxPage}
              activePageImage={
                review.pageNo === lightboxPage.page_no
                  ? media.pageImage
                  : undefined
              }
              className="aspect-[16/9] max-h-[62vh] bg-muted/20"
            />

            <div className="flex flex-col justify-between gap-3 rounded-lg border border-border/75 bg-muted/25 p-3 sm:flex-row sm:items-center">
              <p className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
                {getEffectiveText(lightboxPage) || "（本页暂无口播讲稿）"}
              </p>
              <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!lightboxPrevPage}
                  onClick={() => {
                    if (!lightboxPrevPage) return;
                    setLightboxPageNo(lightboxPrevPage.page_no);
                    syncFocusPage(lightboxPrevPage.page_no);
                  }}
                >
                  <ChevronLeft className="size-3.5" />
                  <span>上一页</span>
                </Button>
                <span className="px-1.5 text-xs text-muted-foreground">
                  {lightboxPage.page_no} / {totalPages}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!lightboxNextPage}
                  onClick={() => {
                    if (!lightboxNextPage) return;
                    setLightboxPageNo(lightboxNextPage.page_no);
                    syncFocusPage(lightboxNextPage.page_no);
                  }}
                >
                  <span>下一页</span>
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* 内嵌轻抽屉 Sheet 承载「随堂管理」「视频合成」「原文整理」 */}
      <Sheet
        open={activeDrawerPanel !== null}
        onOpenChange={(open) => {
          if (!open) closeDrawerPanel();
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-lg lg:max-w-xl"
        >
          <SheetHeader className="border-b bg-muted/15 px-5 py-3.5 pr-12">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SheetTitle className="text-sm font-bold">
                {activeDrawerPanel === "inserted"
                  ? "随堂练习配置与管理"
                  : activeDrawerPanel === "video"
                    ? "课程视频合成与预览"
                    : "本页原文整理与校准"}
              </SheetTitle>

              {panelTabs.length > 0 && (
                <div
                  role="tablist"
                  aria-label="长卷抽屉面板切换"
                  className="inline-flex items-center rounded-md bg-muted p-0.5 text-xs"
                >
                  {panelTabs
                    .filter(
                      (tab): tab is typeof tab & { key: DrawerPanelKey } =>
                        tab.key !== "script",
                    )
                    .map((tab) => {
                      const selected = activeDrawerPanel === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => openDrawerPanel(tab.key)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            selected
                              ? "bg-background text-foreground shadow-2xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <span>{tab.label}</span>
                          {tab.badge && (
                            <span
                              className={cn(
                                "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
                                tab.warn
                                  ? "bg-[#FCF1EC] text-[#B4533A] dark:bg-[#B4533A]/20 dark:text-[#E8957E]"
                                  : "bg-muted text-muted-foreground",
                              )}
                            >
                              {tab.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
            <SheetDescription>
              {activeDrawerPanel === "inserted"
                ? "支持按知识点一键推荐插页、从题库选题或 AI 补题，配置结果实时反映在讲稿长卷行间缝。"
                : activeDrawerPanel === "video"
                  ? `已配音 ${pipeline.readyAudioCount}/${totalPages} 页 · ${pipeline.videoChipLabel}`
                  : `当前聚焦第 ${activePageNo} 页原文整理与校准明细`}
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]">
            {activeDrawerPanel === "inserted" && insertedPanelNode}
            {activeDrawerPanel === "video" && videoPanelNode}
            {activeDrawerPanel === "source" && sourcePanelNode}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
