import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { currentDigestText, narrationApi, originalText } from "@/features/materials/narration/api";
import { useDraft } from "@/lib/drafts";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Play,
  Save,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { StatusBadge } from "./status-badge";
import type { usePageMedia } from "./use-page-media";
import type { useNarrationReview } from "./use-review";
import { formatVoiceDisplayName } from "./voice-labels";

export function getNarrationVisibilityHint(
  status: string | undefined,
  dirty: boolean,
): { text: string; tone: "published" | "dirty" | "pending" } {
  if (status === "accepted") {
    if (dirty) {
      return {
        text: "当前有未保存修改，保存后学生才能看到更新后的本页讲稿。",
        tone: "dirty",
      };
    }
    return {
      text: "当前讲稿已对学生可见，支持配音与视频收录。",
      tone: "published",
    };
  }
  return {
    text: "接受后学生才能看到本页讲稿，并支持配音与视频收录。",
    tone: "pending",
  };
}

export function NarrationPageEditor({
  review,
  media,
  courseId,
  materialId,
}: {
  review: ReturnType<typeof useNarrationReview>;
  media: ReturnType<typeof usePageMedia>;
  courseId: number;
  materialId: number;
}) {
  const {
    data,
    quota,
    audioState,
    draft,
    setDraft,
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
  const [rawOpen, setRawOpen] = useState(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  useDraft(anyDirty);
  useEffect(() => {
    if (
      clip &&
      audioElRef.current &&
      typeof audioElRef.current.scrollIntoView === "function"
    ) {
      audioElRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [clip]);
  if (!page || !data) return null;
  const original = currentDigestText(page);

  const pageBusy = busyNow || audioLoading;
  const isAccepted = page.narration?.status === "accepted";
  const visibilityHint = getNarrationVisibilityHint(page.narration?.status, dirty);
  const isPendingStatus = (status?: string) => status === "draft" || status === "stale";
  const nextDraftPage =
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

  async function acceptAndNext() {
    if (!page || pageBusy || !draft.trim()) return;
    if (isAccepted && !dirty) {
      if (nextDraftPage) setPageNo(nextDraftPage);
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
        if (nextDraftPage) setPageNo(nextDraftPage);
      },
      nextDraftPage
        ? `第 ${targetPageNo} 页已接受，已切至第 ${nextDraftPage} 页`
        : "本页讲解已接受",
      (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
      targetPageNo,
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={page.narration?.status} />
        <span className="hint">
          {page.narration?.image_used ? "生成时使用了页图" : "生成时使用文本层"}
        </span>
      </div>
      {page.narration?.stale_reason && (
        <p className="flex items-center gap-1 text-sm text-amber-700">
          <AlertTriangle size={14} /> {page.narration.stale_reason}
        </p>
      )}
      <Label htmlFor="narration-text">讲解稿</Label>
      <textarea
        id="narration-text"
        className="min-h-44 w-full rounded border p-2 text-sm"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="还没有草稿，可以先点“生成本页”，也可以自己写。"
      />
      <p className="hint">
        {draft.trim().length > 0
          ? `${draft.trim().length} 字 · 约 ${Math.max(5, Math.round(draft.trim().length / 4.2))} 秒`
          : "0 字 · —"}
        {audioPage?.seconds ? ` · 实际音频 ${audioPage.seconds} 秒` : ""}
      </p>
      <p
        className={
          visibilityHint.tone === "dirty"
            ? "text-xs leading-relaxed text-amber-700 dark:text-amber-300"
            : "hint"
        }
      >
        {visibilityHint.text}
      </p>
      {page.narration?.anchors?.length ? (
        <p className="hint">要点锚点：{page.narration.anchors.join(" / ")}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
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
              "本页讲稿草稿已生成",
              (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
              targetPageNo,
            );
          }}
        >
          <Sparkles /> {busy === "generate" ? "生成中…" : "生成本页讲稿"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pageBusy || !dirty}
          onClick={() => {
            const targetPageNo = page.page_no;
            const targetDraft = draft;
            const submittedVersion = getPageDraftVersion(targetPageNo);
            void run(
              "save",
              async (epoch) => {
                await narrationApi.save(
                  courseId,
                  materialId,
                  targetPageNo,
                  targetDraft,
                );
                if (isCurrentEpoch(epoch)) {
                  invalidateAudio();
                }
              },
              "已保存修改",
              (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
              targetPageNo,
            );
          }}
        >
          <Save /> 保存修改
        </Button>
        <Button
          size="sm"
          disabled={pageBusy || dirty || !draft.trim() || isAccepted}
          title={dirty ? "先保存修改再接受" : undefined}
          onClick={() => {
            const targetPageNo = page.page_no;
            const submittedVersion = getPageDraftVersion(targetPageNo);
            void run(
              "accept",
              () => narrationApi.accept(courseId, materialId, targetPageNo),
              "本页讲解已接受",
              (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
              targetPageNo,
            );
          }}
        >
          <Check /> 接受
        </Button>
        {nextDraftPage ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={pageBusy || (!isAccepted && !draft.trim())}
            title={
              isAccepted && !dirty
                ? "跳到下一待审页"
                : "自动保存修改、接受本页并跳到下一待审页"
            }
            onClick={() => void acceptAndNext()}
          >
            {isAccepted && !dirty ? "下一待审页" : "接受并下一页"}{" "}
            <ChevronRight />
          </Button>
        ) : allPagesAccepted && !dirty ? (
          <Button
            size="sm"
            variant="secondary"
            disabled
            className="text-muted-foreground"
            title="全部页面讲稿均已审校接受"
          >
            <CheckCircle2 /> 全部已审
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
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
          <X /> 拒绝
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={pageBusy || !page.narration}
          onClick={() => {
            const targetPageNo = page.page_no;
            const submittedVersion = getPageDraftVersion(targetPageNo);
            void run(
              "remove",
              async (epoch) => {
                await narrationApi.remove(courseId, materialId, targetPageNo);
                if (isCurrentEpoch(epoch)) {
                  invalidateAudio();
                }
              },
              "本页讲解已删除",
              (epoch) => clearPageDraft(targetPageNo, submittedVersion, epoch),
              targetPageNo,
            );
          }}
        >
          <Trash2 /> 删除
        </Button>
      </div>
      <section className="space-y-2 rounded border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Label className="m-0">讲解音频</Label>
          <span className="hint">
            {audioState?.available === false
              ? "未配置语音合成服务"
              : audioState
                ? `音色 ${formatVoiceDisplayName(audioState.voice_name, audioState.voice)} · ${audioState.model}`
                : ""}
          </span>
          {audioPage?.ready ? (
            <>
              <Badge variant="secondary">
                {audioPage.seconds ? `约 ${audioPage.seconds} 秒` : "已就绪"}
              </Badge>
              {audioPage.voice_mismatch && (
                <Badge
                  variant="outline"
                  className="border-amber-400 text-amber-700 dark:border-amber-700 dark:text-amber-300"
                  title="当前音频由旧音色合成，点击右侧按钮可用新音色重合成"
                >
                  旧音色
                </Badge>
              )}
            </>
          ) : (
            <Badge variant="secondary">未生成</Badge>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={pageBusy || audioState?.available === false || !isAccepted}
            title={!isAccepted ? "先接受本页讲解再生成音频" : undefined}
            onClick={() => {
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
                  if (isCurrentEpoch(epoch)) {
                    // 旧录音已经作废，播放器必须清掉，否则听到的是上一版。
                    invalidateAudio();
                  }
                },
                "本页音频已生成",
              );
            }}
          >
            <Volume2 />{" "}
            {busy === "audio"
              ? "合成中…"
              : audioPage?.voice_mismatch
                ? "用新音色重合成"
                : audioPage?.ready
                  ? "重新合成"
                  : "生成音频"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pageBusy || !audioPage?.ready}
            onClick={() => {
              setError("");
              void loadPageAudio(page.page_no, (msg) => setError(msg));
            }}
          >
            <Play /> {audioLoading ? "加载中…" : "试听"}
          </Button>
        </div>
        {clip && (
          <audio
            ref={audioElRef}
            controls
            autoPlay
            src={clip}
            className="w-full"
            aria-label="讲解音频试听"
          />
        )}
        <p className="hint">
          音频只对已接受的讲解生成；改稿后旧录音会失效，需要重新合成。
        </p>
      </section>
      <section className="rounded border bg-muted/15 text-xs">
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left font-medium text-foreground/85 hover:bg-muted/35 select-none"
          aria-expanded={rawOpen}
          onClick={() => setRawOpen((prev) => !prev)}
        >
          <span className="inline-flex items-center gap-1.5">
            <FileText size={13} className="shrink-0 text-muted-foreground" />
            <span>{original ? "查看整理稿原文" : "查看原始解析文本 · 待整理"}</span>
            <span className="font-normal text-muted-foreground tabular-nums">
              （{original.length || page.source_chars} 字）
            </span>
          </span>
          <ChevronDown
            size={13}
            className={`shrink-0 text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              rawOpen ? "rotate-180" : ""
            }`}
          />
        </button>
        {rawOpen && (
          <div className="border-t px-3 py-2">
            <div
              aria-label="本页 PPT 原文"
              className="max-h-44 overflow-y-auto overscroll-contain rounded border bg-background p-2 text-xs leading-relaxed text-foreground/90 whitespace-pre-wrap break-words [scrollbar-width:thin]"
            >
              {originalText(page) || "本页没有可提取的文字，请补齐原文以识别图片。"}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
