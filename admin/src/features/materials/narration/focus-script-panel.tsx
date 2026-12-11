import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDraft } from "@/lib/drafts";
import { narrationApi } from "./api";
import { getNarrationVisibilityHint } from "./page-editor";
import type { usePageMedia } from "./use-page-media";
import type { useNarrationReview } from "./use-review";

const WAVEFORM_BAR_COUNT = 28;

const BASE_WAVE_HEIGHTS: readonly number[] = [
  28, 46, 64, 52, 36, 74, 86, 62, 42, 58, 80, 92, 68, 48,
  34, 60, 78, 88, 64, 44, 54, 72, 66, 42, 58, 74, 50, 32,
];

function buildPageWaveHeights(pageNo: number): number[] {
  const offset = ((Math.max(1, pageNo) - 1) * 5) % WAVEFORM_BAR_COUNT;
  const heights: number[] = [];
  for (let i = 0; i < WAVEFORM_BAR_COUNT; i += 1) {
    const base = BASE_WAVE_HEIGHTS[(i + offset) % WAVEFORM_BAR_COUNT];
    const tweak = ((i + pageNo) % 3 - 1) * 4;
    heights.push(Math.min(94, Math.max(22, base + tweak)));
  }
  return heights;
}

function formatAudioClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "00:00";
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function renderScriptStatusBadge(status: string | undefined, dirty: boolean) {
  if (dirty) {
    return (
      <span className="inline-flex h-5 items-center rounded border border-amber-300/85 bg-amber-50 px-2 text-[11px] font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-200">
        草稿未保存
      </span>
    );
  }
  if (status === "accepted") {
    return (
      <span className="inline-flex h-5 items-center rounded border border-border/80 bg-muted px-2 text-[11px] font-medium text-foreground/75">
        已接受
      </span>
    );
  }
  if (status === "draft") {
    return (
      <span className="inline-flex h-5 items-center rounded border border-amber-300/85 bg-amber-50 px-2 text-[11px] font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-200">
        待审
      </span>
    );
  }
  if (status === "stale") {
    return (
      <span className="inline-flex h-5 items-center rounded border border-amber-300/85 bg-amber-50 px-2 text-[11px] font-medium text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-200">
        已失效
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex h-5 items-center rounded border border-rose-200 bg-rose-50 px-2 text-[11px] font-medium text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-200">
        已拒绝
      </span>
    );
  }
  if (status === "unavailable") {
    return (
      <span className="inline-flex h-5 items-center rounded border border-border/80 bg-muted/60 px-2 text-[11px] font-medium text-muted-foreground">
        无法生成
      </span>
    );
  }
  return (
    <span className="inline-flex h-5 items-center rounded border border-dashed border-border bg-muted/30 px-2 text-[11px] text-muted-foreground">
      未生成
    </span>
  );
}

export interface FocusScriptPanelProps {
  review: ReturnType<typeof useNarrationReview>;
  media: ReturnType<typeof usePageMedia>;
  courseId: number;
  materialId: number;
  activeVoiceLabel: string;
}

export function FocusScriptPanel({
  review,
  media,
  courseId,
  materialId,
  activeVoiceLabel,
}: FocusScriptPanelProps) {
  const {
    data,
    quota,
    audioState,
    draft,
    setDraft,
    saved,
    getPageDraftVersion,
    clearPageDraft,
    isCurrentEpoch,
    busy,
    setError,
    page,
    dirty,
    anyDirty,
    run,
    busyNow,
    audioPage,
    setPageNo,
  } = review;
  const { clip, audioLoading, loadPageAudio, invalidateAudio } = media;

  useDraft(anyDirty);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const pendingAutoPlayRef = useRef(false);
  const pendingSeekRatioRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const currentPageNo = page?.page_no ?? null;
  const charCount = draft.trim().length;
  const estSec = charCount > 0 ? Math.max(1, Math.round(charCount / 4.2)) : null;
  const fallbackTotalSeconds =
    audioPage?.seconds != null && audioPage.seconds > 0
      ? audioPage.seconds
      : (estSec ?? 0);
  const effectiveDuration = duration > 0 ? duration : fallbackTotalSeconds;

  const fallbackTotalRef = useRef(fallbackTotalSeconds);
  fallbackTotalRef.current = fallbackTotalSeconds;

  const waveHeights = useMemo(
    () => buildPageWaveHeights(currentPageNo ?? 1),
    [currentPageNo],
  );

  // Reset controlled player state when switching slides or materials.
  useEffect(() => {
    pendingAutoPlayRef.current = false;
    pendingSeekRatioRef.current = null;
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [courseId, materialId, currentPageNo]);

  // Apply pending seek/autoplay once clip blob URL arrives, or clean up when invalidated.
  useEffect(() => {
    if (!clip) {
      if (!audioLoading) {
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
      }
      return;
    }
    const el = audioElRef.current;
    if (!el) return;

    if (pendingSeekRatioRef.current != null) {
      const baseDur =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : fallbackTotalRef.current;
      if (baseDur > 0) {
        const nextTime = pendingSeekRatioRef.current * baseDur;
        try {
          el.currentTime = nextTime;
        } catch {
          // Wait for onLoadedMetadata if media element isn't seekable yet.
        }
        setCurrentTime(nextTime);
      }
    }

    if (pendingAutoPlayRef.current) {
      pendingAutoPlayRef.current = false;
      setIsPlaying(true);
      try {
        const playResult = el.play();
        if (playResult && typeof playResult.catch === "function") {
          playResult.catch((err: unknown) => {
            if (
              typeof err === "object" &&
              err !== null &&
              "name" in err &&
              (err as { name?: string }).name === "NotAllowedError"
            ) {
              setIsPlaying(false);
            }
          });
        }
      } catch {
        // Ignore unimplemented play() in headless test environments.
      }
    }
  }, [audioLoading, clip]);

  const handleTogglePlay = useCallback(() => {
    if (!page || busyNow || audioLoading) return;
    if (!clip) {
      setError("");
      pendingAutoPlayRef.current = true;
      void loadPageAudio(page.page_no, (msg) => {
        pendingAutoPlayRef.current = false;
        setIsPlaying(false);
        setError(msg);
      });
      return;
    }

    const el = audioElRef.current;
    if (!el) return;

    if (isPlaying) {
      setIsPlaying(false);
      try {
        el.pause();
      } catch {
        // Ignore headless pause errors.
      }
      return;
    }

    if (effectiveDuration > 0 && currentTime >= effectiveDuration - 0.05) {
      try {
        el.currentTime = 0;
      } catch {
        // Ignore seek reset errors.
      }
      setCurrentTime(0);
    }

    setIsPlaying(true);
    try {
      const playResult = el.play();
      if (playResult && typeof playResult.catch === "function") {
        playResult.catch((err: unknown) => {
          if (
            typeof err === "object" &&
            err !== null &&
            "name" in err &&
            (err as { name?: string }).name === "NotAllowedError"
          ) {
            setIsPlaying(false);
          }
        });
      }
    } catch {
      // Ignore headless play errors.
    }
  }, [
    audioLoading,
    busyNow,
    clip,
    currentTime,
    effectiveDuration,
    isPlaying,
    loadPageAudio,
    page,
    setError,
  ]);

  const handleSeekRatio = useCallback(
    (rawRatio: number) => {
      if (!page || busyNow) return;
      const ratio = Math.min(1, Math.max(0, rawRatio));
      const baseDur = effectiveDuration;
      if (baseDur > 0) {
        setCurrentTime(ratio * baseDur);
      }

      if (clip && audioElRef.current) {
        const el = audioElRef.current;
        const targetDur =
          Number.isFinite(el.duration) && el.duration > 0 ? el.duration : baseDur;
        if (targetDur > 0) {
          const nextTime = ratio * targetDur;
          try {
            el.currentTime = nextTime;
          } catch {
            // Ignore seek failure if stream isn't ready.
          }
          setCurrentTime(nextTime);
        }
        return;
      }

      if (!audioLoading) {
        setError("");
        pendingSeekRatioRef.current = ratio;
        pendingAutoPlayRef.current = true;
        void loadPageAudio(page.page_no, (msg) => {
          pendingSeekRatioRef.current = null;
          pendingAutoPlayRef.current = false;
          setIsPlaying(false);
          setError(msg);
        });
      }
    },
    [audioLoading, busyNow, clip, effectiveDuration, loadPageAudio, page, setError],
  );

  if (!page || !data) return null;

  const pageBusy = busyNow || audioLoading;
  const status = page.narration?.status;
  const isAccepted = status === "accepted";
  const isRejected = status === "rejected";
  const visibilityHint = getNarrationVisibilityHint(status, dirty);
  const isPendingStatus = (s?: string) => s === "draft" || s === "stale";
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

  const progressRatio =
    effectiveDuration > 0
      ? Math.min(1, Math.max(0, currentTime / effectiveDuration))
      : 0;
  const playedBarCount =
    progressRatio >= 0.995
      ? WAVEFORM_BAR_COUNT
      : Math.round(progressRatio * WAVEFORM_BAR_COUNT);

  function handleSaveDraft() {
    if (!page || pageBusy || !dirty || !draft.trim()) return;
    const targetPageNo = page.page_no;
    const targetDraft = draft;
    const submittedVersion = getPageDraftVersion(targetPageNo);
    void run(
      "save",
      async (epoch) => {
        await narrationApi.save(courseId, materialId, targetPageNo, targetDraft);
        if (isCurrentEpoch(epoch)) invalidateAudio();
      },
      "已保存讲稿草稿",
      (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
      targetPageNo,
    );
  }

  async function handleAcceptPage() {
    if (!page || pageBusy || !draft.trim()) return;
    if (isAccepted && !dirty) {
      if (nextPendingPage) setPageNo(nextPendingPage);
      return;
    }
    const targetPageNo = page.page_no;
    const targetDraft = draft;
    const targetDirty = dirty;
    const submittedVersion = getPageDraftVersion(targetPageNo);
    await run(
      "accept",
      async (epoch) => {
        if (targetDirty) {
          await narrationApi.save(courseId, materialId, targetPageNo, targetDraft);
          if (!isCurrentEpoch(epoch)) return;
          invalidateAudio();
        }
        await narrationApi.accept(courseId, materialId, targetPageNo);
        if (!isCurrentEpoch(epoch)) return;
        if (nextPendingPage) setPageNo(nextPendingPage);
      },
      nextPendingPage
        ? `第 ${targetPageNo} 页已接受，已切至第 ${nextPendingPage} 页`
        : "本页讲解已接受",
      (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
      targetPageNo,
    );
  }

  function handleSynthesizeAudio() {
    if (!page || pageBusy || audioState?.available === false || !isAccepted) return;
    const targetPageNo = page.page_no;
    const hadReadyAudio = Boolean(audioPage?.ready);
    void run(
      "audio",
      async (epoch) => {
        await narrationApi.synthesizeAudio(
          courseId,
          materialId,
          targetPageNo,
          hadReadyAudio,
        );
        if (isCurrentEpoch(epoch)) invalidateAudio();
      },
      "本页配音已合成",
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col justify-between gap-3 text-xs">
      {/* 上半部：元信息栏 + 锚点 + 自适应高度大行距编辑区 + 动作行 */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5">
        {/* 顶部轻元信息栏 */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Label
              htmlFor="focus-narration-text"
              className="text-xs font-semibold text-foreground"
            >
              第 {page.page_no} 页口播讲稿
            </Label>
            {renderScriptStatusBadge(status, dirty)}
          </div>
          <span className="text-[11.5px] text-muted-foreground tabular-nums">
            {estSec !== null ? `${charCount} 字 · 约 ${estSec} 秒` : "0 字 · —"}
          </span>
        </div>

        {/* 要点锚点行（有 anchors 时展示） */}
        {page.narration?.anchors?.length ? (
          <div
            className="flex shrink-0 flex-wrap items-center gap-1.5"
            aria-label="要点锚点"
          >
            <span className="text-[11px] text-muted-foreground">要点锚点：</span>
            {page.narration.anchors.map((anchor, idx) => (
              <span
                key={`${anchor}-${idx}`}
                className="inline-flex h-5.5 items-center rounded-full border border-border/80 bg-muted/35 px-2.5 text-[11px] font-medium text-foreground/80"
              >
                {anchor}
              </span>
            ))}
          </div>
        ) : null}

        {page.narration?.stale_reason && (
          <div className="flex shrink-0 items-start gap-1.5 rounded-md border border-amber-300/85 bg-amber-50/75 px-2.5 py-1.5 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>{page.narration.stale_reason}</span>
          </div>
        )}

        {/* 大行距舒适编辑区（自然舒展填满可用高度） */}
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <Textarea
            id="focus-narration-text"
            className="min-h-[200px] flex-1 resize-none rounded-lg border-border/85 bg-background px-3.5 py-3 text-[13.5px] leading-relaxed focus-visible:border-foreground/65"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                e.preventDefault();
                if (dirty && draft.trim()) handleSaveDraft();
              }
            }}
            placeholder="还没有讲稿草稿，可点上方「梳理」或下方「AI 重写」生成，也可直接输入。"
          />
          <p
            className={cn(
              "shrink-0 text-[11px] leading-snug",
              visibilityHint.tone === "dirty"
                ? "text-amber-700 dark:text-amber-300"
                : "text-muted-foreground/85",
            )}
          >
            {visibilityHint.text}
          </p>
        </div>

        {/* 层次分明的动作行 */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {dirty ? (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  disabled={pageBusy || !draft.trim()}
                  onClick={handleSaveDraft}
                >
                  <Save /> {busy === "save" ? "保存中…" : "保存草稿"}
                </Button>
                {!isAccepted && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={pageBusy || !draft.trim()}
                    onClick={() => void handleAcceptPage()}
                  >
                    <Check /> 接受本页
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={pageBusy}
                  onClick={() => setDraft(saved)}
                >
                  <RotateCcw /> 还原
                </Button>
              </>
            ) : !isAccepted ? (
              <Button
                type="button"
                size="xs"
                variant="default"
                disabled={pageBusy || !draft.trim()}
                title={
                  nextPendingPage
                    ? `接受本页后自动跳至第 ${nextPendingPage} 页`
                    : undefined
                }
                onClick={() => void handleAcceptPage()}
              >
                <Check />
                <span>{busy === "accept" ? "接受中…" : "接受本页"}</span>
              </Button>
            ) : nextPendingPage !== null ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={pageBusy}
                onClick={() => setPageNo(nextPendingPage)}
              >
                <span>下一待审（P{nextPendingPage}）</span>
                <ChevronRight />
              </Button>
            ) : (
              <span className="inline-flex h-6 items-center gap-1 px-1 text-[11px] font-medium text-muted-foreground">
                <Check className="size-3.5" aria-hidden="true" />
                <span>{allPagesAccepted ? "全部已审完" : "本页已审校"}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!quota?.available || pageBusy}
              onClick={() => {
                const targetPageNo = page.page_no;
                const submittedVersion = getPageDraftVersion(targetPageNo);
                void run(
                  "generate",
                  () =>
                    narrationApi.generatePage(
                      courseId,
                      materialId,
                      targetPageNo,
                      undefined,
                      review.scriptOptions(),
                    ),
                  "已重写本页讲稿草稿",
                  (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
                  targetPageNo,
                );
              }}
            >
              <Sparkles /> {busy === "generate" ? "重写中…" : "AI 重写"}
            </Button>

            {page.narration && !isRejected && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                disabled={pageBusy || dirty}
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
            )}
          </div>
        </div>
      </div>

      {/* 底部融合式「配音波形试听坞」 */}
      <div
        data-testid="focus-voice-dock"
        className="shrink-0 rounded-lg border border-border/80 bg-muted/25 p-3"
      >
        {audioPage?.ready ? (
          <div className="space-y-2.5">
            {/* 音色与就绪状态顶行 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <Mic className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-medium text-foreground">
                  {activeVoiceLabel}
                </span>
                {audioPage.voice_mismatch && (
                  <Badge variant="warning" className="h-4 shrink-0 px-1 text-[10px]">
                    旧音色
                  </Badge>
                )}
              </div>

              <div className="flex items-center gap-2">
                {dirty ? (
                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    讲稿有改动 · 建议重新合成
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-foreground/75 tabular-nums">
                    已就绪{audioPage.seconds ? ` ${audioPage.seconds} 秒` : ""}
                  </span>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                  disabled={pageBusy || audioState?.available === false || !isAccepted}
                  title={!isAccepted ? "先接受本页讲稿再合成配音" : undefined}
                  onClick={handleSynthesizeAudio}
                >
                  <RefreshCw className={cn("size-3", busy === "audio" && "animate-spin")} />
                  <span>
                    {busy === "audio"
                      ? "合成中…"
                      : audioPage.voice_mismatch
                        ? "用新音色重合成"
                        : "重新合成"}
                  </span>
                </Button>
              </div>
            </div>

            {/* 一体式炭黑播放钮 + 28 柱轻盈波形进度条 + 实时时间 */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={busyNow || audioLoading}
                aria-label={
                  audioLoading
                    ? "加载配音中"
                    : isPlaying
                      ? "暂停本页配音"
                      : "试听本页配音"
                }
                onClick={handleTogglePlay}
                className="inline-flex size-8.5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-2xs transition-opacity hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-50"
              >
                {audioLoading ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : isPlaying ? (
                  <Pause className="size-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="ml-0.5 size-3.5 fill-current" aria-hidden="true" />
                )}
              </button>

              <div
                data-testid="voice-waveform"
                role="group"
                aria-label="配音波形进度条"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width > 0) {
                    const ratio = (e.clientX - rect.left) / rect.width;
                    handleSeekRatio(ratio);
                  }
                }}
                className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-[2.5px]"
              >
                {waveHeights.map((heightPct, idx) => {
                  const isPlayed = idx < playedBarCount;
                  return (
                    <button
                      key={idx}
                      type="button"
                      data-wave-bar={idx}
                      data-played={isPlayed ? "true" : "false"}
                      aria-label={`跳转到配音进度第 ${idx + 1} 段`}
                      title="点击波形跳转试听进度"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSeekRatio((idx + 1) / WAVEFORM_BAR_COUNT);
                      }}
                      className="group/bar flex h-full flex-1 items-center focus-visible:outline-none"
                    >
                      <span
                        style={{ height: `${heightPct}%` }}
                        className={cn(
                          "w-full rounded-[2px] transition-colors duration-100 motion-reduce:transition-none",
                          isPlayed
                            ? "bg-foreground"
                            : "bg-zinc-300/90 group-hover/bar:bg-zinc-400 dark:bg-zinc-700 dark:group-hover/bar:bg-zinc-500",
                        )}
                      />
                    </button>
                  );
                })}
              </div>

              <span
                data-testid="voice-time-display"
                className="min-w-[68px] shrink-0 text-right text-[11px] font-medium text-muted-foreground tabular-nums"
              >
                {formatAudioClock(currentTime)} / {formatAudioClock(effectiveDuration)}
              </span>
            </div>

            {clip && (
              <audio
                ref={audioElRef}
                src={clip}
                preload="metadata"
                className="sr-only"
                aria-label="本页配音试听音频"
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDuration(d);
                    if (pendingSeekRatioRef.current != null) {
                      const nextTime = pendingSeekRatioRef.current * d;
                      pendingSeekRatioRef.current = null;
                      e.currentTarget.currentTime = nextTime;
                      setCurrentTime(nextTime);
                    }
                  } else {
                    pendingSeekRatioRef.current = null;
                  }
                }}
                onDurationChange={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDuration(d);
                  }
                }}
                onTimeUpdate={(e) => {
                  setCurrentTime(e.currentTarget.currentTime);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                  setIsPlaying(false);
                  setCurrentTime(0);
                }}
              />
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Mic className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="text-muted-foreground">
                {audioState?.available === false
                  ? "未配置语音合成服务"
                  : "本页尚未合成配音"}
              </span>
              {audioState?.available !== false && (
                <span className="truncate text-[11px] text-muted-foreground/80">
                  · {activeVoiceLabel}
                </span>
              )}
            </div>

            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={pageBusy || audioState?.available === false || !isAccepted}
              title={!isAccepted ? "先接受本页讲稿再合成配音" : undefined}
              onClick={handleSynthesizeAudio}
            >
              <Mic />
              <span>{busy === "audio" ? "合成中…" : "生成本页配音"}</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
