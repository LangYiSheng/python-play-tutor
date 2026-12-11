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
  Maximize2,
  Mic,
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
import { useDraft } from "@/lib/drafts";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import type {
  NarrationAudioStatus,
  NarrationPage,
  NarrationStatus,
} from "./api";
import type { FocusLayoutSharedProps } from "./focus-layout-types";
import { SlidePageThumbnail } from "./slide-thumbnail";
import type { FocusInspectorPanel } from "./workbench";

type DrawerPanelKey = Exclude<FocusInspectorPanel, "script">;
type RowBusyKind = "save" | "accept" | "rewrite" | "audio";
type SourceSubMode = "digest" | "raw";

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

  const rowElsRef = useRef<Record<number, HTMLElement | null>>({});
  const quizGapElsRef = useRef<Record<number, HTMLElement | null>>({});
  const prevServerTextRef = useRef<Record<number, string>>({});
  const draftMapRef = useRef(draftMap);
  draftMapRef.current = draftMap;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
      if (review.pageNo !== targetPageNo) {
        review.setPageNo(targetPageNo);
      }
    },
    [review],
  );

  const jumpToPage = useCallback(
    (targetPageNo: number) => {
      review.setPageNo(targetPageNo);
      scrollElementIntoView(rowElsRef.current[targetPageNo], "start");
    },
    [review],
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

  const handleSynthesizeRowAudio = useCallback(
    async (targetPageNo: number) => {
      if (rowBusyMap[targetPageNo] || review.busyNow) return;
      syncFocusPage(targetPageNo);
      setRowBusy(targetPageNo, "audio");
      try {
        await onSynthesizeSinglePageAudio(targetPageNo);
        if (!mountedRef.current) return;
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
      onSynthesizeSinglePageAudio,
      review.busyNow,
      rowBusyMap,
      setRowBusy,
      syncFocusPage,
    ],
  );

  const handlePlayRowAudio = useCallback(
    (targetPageNo: number) => {
      review.setError("");
      const wasSamePage = review.pageNo === targetPageNo;
      if (!wasSamePage) {
        review.setPageNo(targetPageNo);
      }
      void media.loadPageAudio(targetPageNo, (msg) => review.setError(msg));
      if (!wasSamePage) {
        const genAfterCall = media.audioGeneration?.current;
        window.setTimeout(() => {
          if (!mountedRef.current) return;
          if (
            media.audioGeneration &&
            genAfterCall !== undefined &&
            media.audioGeneration.current !== genAfterCall
          ) {
            void media.loadPageAudio(targetPageNo, (msg) => review.setError(msg));
          }
        }, 0);
      }
    },
    [media, review],
  );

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

  const activeOrderedIdx = orderedPages.findIndex(
    (p) => p.page_no === activePageNo,
  );
  const prevOrderedPageNo =
    activeOrderedIdx > 0 ? orderedPages[activeOrderedIdx - 1].page_no : null;
  const nextOrderedPageNo =
    activeOrderedIdx >= 0 && activeOrderedIdx < orderedPages.length - 1
      ? orderedPages[activeOrderedIdx + 1].page_no
      : null;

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
    const isThisPageClipOpen = isActivePage && Boolean(media.clip);
    const isThisPageAudioLoading = isActivePage && media.audioLoading;

    return (
      <Fragment key={pageNo}>
        <section
          ref={(node) => {
            rowElsRef.current[pageNo] = node;
          }}
          id={`scroll-page-${pageNo}`}
          data-page-no={pageNo}
          aria-label={`第 ${pageNo} 页分镜`}
          onClick={() => syncFocusPage(pageNo)}
          onFocusCapture={() => syncFocusPage(pageNo)}
          className={cn(
            "grid gap-5 border-b border-border/60 py-6 transition-[background-color,grid-template-columns] duration-200 motion-reduce:transition-none",
            compareOpen
              ? "md:grid-cols-[44px_220px_minmax(0,1fr)] xl:grid-cols-[48px_264px_minmax(0,1fr)]"
              : "md:grid-cols-[44px_340px_minmax(0,1fr)] xl:grid-cols-[48px_400px_minmax(0,1fr)]",
            isActivePage
              ? "-mx-3 rounded-lg bg-[#EEF0F4]/65 px-3 dark:bg-muted/30"
              : "hover:bg-muted/20",
          )}
        >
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
                      variant={isThisPageClipOpen ? "default" : "outline"}
                      disabled={disableRowWrite || isThisPageAudioLoading}
                      onClick={() => handlePlayRowAudio(pageNo)}
                    >
                      <Play className="size-3" />
                      <span>
                        {isThisPageAudioLoading
                          ? "加载中…"
                          : `▶ 试听本页 · ${displaySeconds}s`}
                      </span>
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

            {isThisPageClipOpen && (
              <audio
                controls
                autoPlay
                src={media.clip}
                aria-label={`第 ${pageNo} 页配音试听`}
                className="mt-1 h-8 w-full"
              />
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
      {/* 单一垂直滚动容器 */}
      <div
        data-testid="script-scroll-container"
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

      {/* 底部固定连播走带（64px Transport Bar） */}
      <footer
        aria-label="全卷播放与合成走带"
        className="shrink-0 border-t bg-background/95 px-4 py-2.5 backdrop-blur"
      >
        <div className="mx-auto flex min-h-11 max-w-[1280px] flex-wrap items-center justify-between gap-3 md:flex-nowrap">
          {/* 左侧：连播控制 + 当前页码与已配音总时长 */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="跳至上一页"
                disabled={prevOrderedPageNo === null}
                onClick={() => {
                  if (prevOrderedPageNo !== null) jumpToPage(prevOrderedPageNo);
                }}
              >
                <ChevronLeft />
              </Button>
              <Button
                type="button"
                size="sm"
                variant={pipeline.playableAudioCount > 0 ? "default" : "outline"}
                disabled={
                  pipeline.playableAudioCount === 0 || !focusContext.onListen
                }
                title={
                  pipeline.playableAudioCount === 0
                    ? "暂无已合成配音页，请先生成配音"
                    : "从当前聚焦页开始试听连播"
                }
                onClick={() => focusContext.onListen?.(activePageNo)}
                className={cn(
                  pipeline.playableAudioCount > 0 &&
                    "bg-[#161A21] text-white hover:bg-[#2B313D] dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200",
                )}
              >
                <Play className="size-3.5" />
                <span>▶ 试听连播</span>
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label="跳至下一页"
                disabled={nextOrderedPageNo === null}
                onClick={() => {
                  if (nextOrderedPageNo !== null) jumpToPage(nextOrderedPageNo);
                }}
              >
                <ChevronRight />
              </Button>
            </div>

            <span
              data-testid="transport-page-duration"
              className="text-xs font-medium text-muted-foreground tabular-nums"
            >
              第 {activePageNo} / {totalPages} 页 ·{" "}
              {formatClock(transportDurationSeconds)}
            </span>
          </div>

          {/* 中间：多段比例页面进度条 + 随堂菱形小标 */}
          {orderedPages.length > 0 && (
            <div
              role="group"
              aria-label="页面进度分段条"
              className="order-last flex w-full min-w-[140px] flex-1 items-center gap-1 md:order-none md:w-auto"
            >
              {orderedPages.map((item) => {
                const pNo = item.page_no;
                const isCurrent = pNo === activePageNo;
                const audioEntry = audioByPage.get(pNo);
                const text = getEffectiveText(item);
                const dirty = isPageDirty(item);
                const estSec = estimateSpeechSeconds(text);
                const weight = Math.max(
                  5,
                  audioEntry?.ready &&
                    audioEntry.seconds != null &&
                    audioEntry.seconds > 0
                    ? Math.round(audioEntry.seconds)
                    : estSec || 12,
                );
                const status = item.narration?.status;
                const pTitle =
                  item.digest?.title || item.title || `第 ${pNo} 页`;
                const attachedInserted = insertedPagesByAfterPage.get(pNo) ?? [];
                const isSuggestedQuizSeam =
                  !pipeline.insertedConfigured &&
                  attachedInserted.length === 0 &&
                  suggestedGapTitleByPage.has(pNo);

                return (
                  <Fragment key={`seg-${pNo}`}>
                    <button
                      type="button"
                      data-testid={`transport-segment-${pNo}`}
                      aria-label={`定位到第 ${pNo} 页`}
                      aria-current={isCurrent ? "step" : undefined}
                      title={`第 ${pNo} 页 · ${pTitle}`}
                      style={{ flexGrow: weight, flexBasis: 0 }}
                      onClick={() => jumpToPage(pNo)}
                      className="group/seg flex h-7 min-w-[12px] items-center rounded-sm py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span
                        className={cn(
                          "block w-full rounded-full transition-all",
                          isCurrent
                            ? "h-2.5 bg-[#161A21] dark:bg-zinc-100"
                            : audioEntry?.ready
                              ? "h-2 bg-[#A6ADB8] group-hover/seg:bg-foreground/60 dark:bg-zinc-500"
                              : status === "accepted"
                                ? "h-2 bg-muted-foreground/35 group-hover/seg:bg-muted-foreground/55"
                                : dirty || status === "draft" || status === "stale"
                                  ? "h-2 bg-[#EDC3B4] group-hover/seg:bg-[#B4533A]/70 dark:bg-[#B4533A]/45"
                                  : "h-2 bg-muted group-hover/seg:bg-muted-foreground/25",
                        )}
                      />
                    </button>

                    {attachedInserted.length > 0 && (
                      <button
                        type="button"
                        data-testid={`transport-quiz-diamond-${pNo}`}
                        aria-label={`第 ${pNo} 页后随堂插页`}
                        title={`第 ${pNo} 页后已插入随堂小测（${attachedInserted.length} 处）`}
                        onClick={() => jumpToQuizGap(pNo, attachedInserted[0])}
                        className="flex h-6 w-4 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="size-2 rotate-45 bg-[#8C93A0] transition-transform hover:scale-125 dark:bg-zinc-400" />
                      </button>
                    )}

                    {isSuggestedQuizSeam && (
                      <button
                        type="button"
                        data-testid={`transport-quiz-suggest-diamond-${pNo}`}
                        aria-label={`建议在第 ${pNo} 页后插入随堂`}
                        title={`建议在第 ${pNo} 页后插入随堂小测`}
                        onClick={() => jumpToQuizGap(pNo)}
                        className="flex h-6 w-4 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="size-2 rotate-45 border-[1.5px] border-[#B4533A] bg-background transition-transform hover:scale-125 dark:border-[#E8957E]" />
                      </button>
                    )}
                  </Fragment>
                );
              })}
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
