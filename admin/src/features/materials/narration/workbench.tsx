import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Columns3,
  Download,
  Eye,
  Film,
  GalleryHorizontalEnd,
  Headphones,
  Mic,
  MoreHorizontal,
  Network,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Trash2,
  Volume2,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import {
  DeckVideoPanel,
  useDeckVideo,
} from "@/features/courseware/deck-video-panel";
import {
  AiInsertedPageDialog,
  CandidateQuestionDialog,
  NO_CHAPTER_AI_HINT,
  RecommendInsertedPagesDialog,
  type AiInsertedPageContext,
} from "@/features/courseware/inserted-page-dialogs";
import { MyVoicesDialog } from "@/features/voices/my-voices-dialog";
import { errorMessage } from "@/lib/api";
import {
  courseStudioApi,
  type KnowledgePointItem,
  type PacingPreview,
  type ScriptStylePreset,
} from "@/lib/course-studio-api";
import { useDraft } from "@/lib/drafts";
import {
  materialBlocksApi,
  objectiveKindLabel,
  type InsertedPageItem,
  type InsertedPageQuestion,
  type InsertedPageRecommendation,
} from "@/lib/material-blocks-api";
import { SPEECH_INSTRUCTION_PRESETS } from "@/lib/voice-api";
import {
  narrationApi,
  type CalibrationReport,
  type NarrationPage,
} from "./api";
import { CalibrationPanel } from "./calibration-panel";
import { FocusScriptScrollView } from "./focus-layout-script-scroll";
import { FocusStoryboardView } from "./focus-layout-storyboard";
import { FocusStudioView } from "./focus-layout-studio";
import {
  FOCUS_LAYOUT_OPTIONS,
  readStoredFocusLayout,
  writeStoredFocusLayout,
  type FocusLayoutSharedProps,
  type FocusPanelTabMeta,
  type FocusPipelineSummary,
  type FocusWorkbenchLayoutMode,
} from "./focus-layout-types";
import { JobProgressBar } from "./job-progress-bar";
import { getNarrationVisibilityHint, NarrationPageEditor } from "./page-editor";
import { NarrationPagePreview, NarrationSourceInspector } from "./page-preview";
import {
  buildSlidePageGroups,
  SlidePageRail,
  type SlideInsertedPageEntry,
  type SlideRailMode,
} from "./slide-page-rail";
import { StatusBadge } from "./status-badge";
import { usePageMedia } from "./use-page-media";
import { useNarrationReview } from "./use-review";
import { formatVoiceDisplayName } from "./voice-labels";

export type WorkbenchMode = "full" | "source" | "script" | "focus";
export type FocusInspectorPanel = "script" | "source" | "inserted" | "video";

export interface FocusWorkbenchContext {
  activePanel: FocusInspectorPanel;
  onPanelChange: (panel: FocusInspectorPanel) => void;
  hasChapters: boolean;
  readingRuleLabel?: string | null;
  onEditReadingRule?: () => void;
  selectedInsertedId: number | null;
  onSelectInsertedId: (id: number | null) => void;
  onInsertedItemsChanged: (items: InsertedPageItem[]) => void;
  onReloadInserted: () => Promise<void>;
  canRetry?: boolean;
  materialStatus?: string;
  onPreview?: () => void;
  onListen?: (pageNo?: number | null) => void;
  onOpenVideoManager?: () => void;
  onExtractKnowledge?: () => void;
  onEditMaterial?: () => void;
  onRetryMaterial?: () => void;
  onDeleteMaterial?: () => void;
}

const STYLE_PRESET_LABELS: Record<ScriptStylePreset, string> = {
  natural: "自然授课",
  concise: "精炼干货",
  conversational: "启发互动",
};

function parseTags(raw: string): string[] {
  return raw
    .split(/[、,，;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function calibrationKindLabel(kind: string): string {
  if (kind === "ocr") return "原文可疑";
  if (kind === "order") return "页内顺序";
  if (kind === "tag") return "标签";
  return "连贯性";
}

function FocusScriptPanel({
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
    run,
    busyNow,
    audioPage,
    setPageNo,
  } = review;
  const { clip, audioLoading, loadPageAudio, invalidateAudio } = media;
  const audioElRef = useRef<HTMLAudioElement | null>(null);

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

  async function acceptAndJumpNext() {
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

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="focus-narration-text" className="text-xs font-semibold">
            第 {page.page_no} 页口播讲稿
          </Label>
          <StatusBadge status={page.narration?.status} />
        </div>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {estSec !== null ? `${charCount} 字 · 约 ${estSec} 秒` : "0 字 · —"}
        </span>
      </div>

      {page.narration?.stale_reason && (
        <div className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-1.5 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{page.narration.stale_reason}</span>
        </div>
      )}

      <div className="space-y-1">
        <Textarea
          id="focus-narration-text"
          rows={10}
          className="min-h-44 resize-y bg-background text-xs leading-relaxed"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="还没有讲稿草稿，可点上方「一键梳理」或下方「重写本页」生成，也可直接输入。"
        />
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
      </div>

      {page.narration?.anchors?.length ? (
        <p className="text-[11px] text-muted-foreground">
          要点锚点：{page.narration.anchors.join(" / ")}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          variant={isCompletedIdle ? "secondary" : "default"}
          className={isCompletedIdle ? "text-muted-foreground" : undefined}
          disabled={pageBusy || (!isAccepted && !draft.trim()) || isCompletedIdle}
          onClick={() => void acceptAndJumpNext()}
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
          onClick={() => {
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
          }}
        >
          <Save /> 保存草稿
        </Button>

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

      {/* Per-page voice synthesis bar */}
      <div className="space-y-2 rounded-lg border bg-muted/20 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-foreground">第 {page.page_no} 页配音</span>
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
                    if (isCurrentEpoch(epoch)) invalidateAudio();
                  },
                  "本页配音已合成",
                );
              }}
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
            ref={audioElRef}
            controls
            autoPlay
            src={clip}
            className="h-8 w-full"
            aria-label="本页配音试听"
          />
        )}
      </div>
    </div>
  );
}

function FocusSourcePanel({
  review,
  report,
  courseId,
  materialId,
  onSelectPage,
}: {
  review: ReturnType<typeof useNarrationReview>;
  report: CalibrationReport | null;
  courseId: number;
  materialId: number;
  onSelectPage: (pageNo: number) => void;
}) {
  const { page, busy, run } = review;
  const digest = page?.digest ?? null;

  const savedTitle = digest?.title ?? page?.title ?? "";
  const savedTopic = digest?.topic ?? "";
  const savedTags = (digest?.tags ?? []).join("、");
  const savedText = digest?.text ?? "";

  const [title, setTitle] = useState(savedTitle);
  const [topic, setTopic] = useState(savedTopic);
  const [tagsText, setTagsText] = useState(savedTags);
  const [text, setText] = useState(savedText);
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);

  useEffect(() => {
    setTitle(savedTitle);
    setTopic(savedTopic);
    setTagsText(savedTags);
    setText(savedText);
  }, [page?.page_no, savedTitle, savedTopic, savedTags, savedText]);

  const dirty =
    title !== savedTitle ||
    topic !== savedTopic ||
    tagsText !== savedTags ||
    text !== savedText;
  useDraft(dirty);

  if (!page) return null;

  const allFixes = report?.fixes ?? [];
  const allIssues = report?.issues ?? [];
  const pageFixes = allFixes.filter((f) => f.page_no === page.page_no);
  const pageIssues = allIssues.filter((i) => i.page_no === page.page_no);
  const otherCalPages = Array.from(
    new Set([...allFixes.map((f) => f.page_no), ...allIssues.map((i) => i.page_no)]),
  )
    .filter((p) => p !== page.page_no)
    .sort((a, b) => a - b);

  const usage = report?.usage;
  const totalCacheTokens =
    (usage?.cache_hit_tokens ?? 0) + (usage?.cache_miss_tokens ?? 0);
  const cacheRate =
    totalCacheTokens > 0
      ? Math.round(((usage?.cache_hit_tokens ?? 0) / totalCacheTokens) * 100)
      : null;

  async function saveDigest() {
    if (!page || !text.trim() || busy) return;
    await run(
      "save-content",
      () =>
        narrationApi.saveContent(courseId, materialId, page.page_no, {
          title: title.trim(),
          topic: topic.trim(),
          tags: parseTags(tagsText),
          text: text.trim(),
        }),
      "整理稿已保存",
    );
  }

  return (
    <div
      className="space-y-3 text-xs"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (dirty && text.trim()) void saveDigest();
        }
      }}
    >
      <div className="space-y-2">
        <div className="space-y-1">
          <Label htmlFor="focus-src-title" className="text-xs text-muted-foreground">
            第 {page.page_no} 页标题
          </Label>
          <Input
            id="focus-src-title"
            className="h-7 bg-background text-xs"
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="focus-src-topic" className="text-xs text-muted-foreground">
            核心要点
          </Label>
          <Textarea
            id="focus-src-topic"
            rows={2}
            className="min-h-[3.25rem] resize-y bg-background text-xs leading-relaxed"
            value={topic}
            maxLength={200}
            placeholder="一句话概括本页重点"
            onChange={(e) => setTopic(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="focus-src-tags" className="text-xs text-muted-foreground">
            标签（顿号或逗号分隔）
          </Label>
          <Input
            id="focus-src-tags"
            className="h-7 bg-background text-xs"
            value={tagsText}
            placeholder="例如：变量、数据类型"
            onChange={(e) => setTagsText(e.target.value)}
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label htmlFor="focus-src-text" className="text-xs text-muted-foreground">
              整理稿正文（{text.trim().length} 字）
            </Label>
            {dirty && <span className="text-[11px] text-amber-600">未保存</span>}
          </div>
          <Textarea
            id="focus-src-text"
            rows={6}
            className="resize-y bg-background text-xs leading-relaxed"
            value={text}
            maxLength={12000}
            placeholder="可点上方「一键梳理」自动整理，也可直接编辑（Ctrl+S 保存）"
            onChange={(e) => setText(e.target.value)}
          />
          <p className="text-[11px] text-muted-foreground">
            改动整理稿后，本页已接受的讲稿会转为失效，需要复审。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            disabled={Boolean(busy) || !dirty || !text.trim()}
            onClick={() => void saveDigest()}
          >
            <Save /> {busy === "save-content" ? "保存中…" : "保存整理稿"}
          </Button>
          {dirty && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={Boolean(busy)}
              onClick={() => {
                setTitle(savedTitle);
                setTopic(savedTopic);
                setTagsText(savedTags);
                setText(savedText);
              }}
            >
              <RotateCcw /> 还原
            </Button>
          )}
        </div>
      </div>

      {/* Raw text (read-only) */}
      <div className="space-y-1 border-t pt-2.5">
        <p className="text-[11px] font-medium text-muted-foreground">
          原始解析文本（只读 · {page.source_chars} 字）
        </p>
        <pre className="max-h-32 overflow-y-auto rounded-md border bg-muted/25 p-2 text-[11px] leading-relaxed whitespace-pre-wrap break-words [scrollbar-width:thin]">
          {page.raw_text || page.source_text || "（无文本层，内容在页面图像里）"}
        </pre>
      </div>

      {/* Inline page calibration */}
      <div className="space-y-2 border-t pt-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-foreground">本页校准</span>
          {pageFixes.length + pageIssues.length > 0 && (
            <Badge variant="warning" className="h-4 px-1.5 text-[10px] tabular-nums">
              {pageFixes.length + pageIssues.length} 处
            </Badge>
          )}
        </div>

        {pageFixes.length + pageIssues.length === 0 ? (
          <p className="text-muted-foreground">本页没有校准记录。</p>
        ) : (
          <div className="space-y-1.5">
            {pageFixes.map((f, idx) => (
              <div
                key={`fix-${idx}`}
                className="rounded-md border bg-muted/25 p-2 leading-relaxed"
              >
                <div className="font-medium text-foreground">自动修正 · {f.reason}</div>
                <div className="mt-1 font-mono text-[11px] break-all">
                  <span className="text-destructive line-through">{f.before}</span>
                  {" → "}
                  <span className="font-semibold text-foreground">{f.after}</span>
                </div>
              </div>
            ))}
            {pageIssues.map((issue, idx) => (
              <div
                key={`issue-${idx}`}
                className="rounded-md border border-amber-300 bg-amber-50/70 p-2 leading-relaxed text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
              >
                <div className="font-semibold">
                  需要核对 · {calibrationKindLabel(issue.kind)}
                </div>
                <div className="mt-0.5">{issue.detail}</div>
              </div>
            ))}
          </div>
        )}

        {report && (
          <div className="space-y-1.5 rounded-md bg-muted/20 p-2 text-[11px] text-muted-foreground">
            <p className="tabular-nums">
              全册：自动修正 {allFixes.length} 处 · 待核对 {allIssues.length} 处
            </p>
            {otherCalPages.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span>其他校准页：</span>
                {otherCalPages.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onSelectPage(p)}
                    className="rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium text-foreground transition-colors hover:border-primary hover:text-primary"
                  >
                    P{p}
                  </button>
                ))}
              </div>
            )}
            <Collapsible
              open={techDetailsOpen}
              onOpenChange={setTechDetailsOpen}
              className="border-t border-border/60 pt-1.5"
            >
              <CollapsibleTrigger
                type="button"
                className="flex w-full items-center justify-between gap-1 text-left text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>技术详情 / 校准明细</span>
                <ChevronDown
                  className={cn(
                    "size-3 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                    techDetailsOpen && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-1 text-[11px] text-muted-foreground tabular-nums">
                <p>
                  校准窗口 {report.windows} 个
                  {cacheRate !== null ? ` · 缓存命中 ${cacheRate}%` : ""}
                  {totalCacheTokens > 0
                    ? `（${usage?.cache_hit_tokens ?? 0} / ${totalCacheTokens} tokens）`
                    : ""}
                </p>
                {report.reused && <p className="mt-0.5">整册输入未变，复用了上一次校准结果。</p>}
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}
      </div>
    </div>
  );
}

interface FocusInsertedDraft {
  mode: "create" | "edit";
  id: number | null;
  title: string;
  afterPageNo: number;
  knowledgePointId: number | null;
  reviewPageNo: number | null;
  questions: InsertedPageQuestion[];
}

function isFocusInsertedDraftDirty(
  draft: FocusInsertedDraft | null,
  origin: InsertedPageItem | null,
): boolean {
  if (!draft) return false;
  if (draft.mode === "create" || draft.id === null) return true;
  if (!origin || origin.id !== draft.id) return true;
  if (draft.title !== origin.title) return true;
  if (draft.afterPageNo !== origin.after_page_no) return true;
  if (draft.knowledgePointId !== origin.knowledge_point_id) return true;
  if (draft.reviewPageNo !== origin.review_page_no) return true;
  if ((origin.missing_question_ids?.length ?? 0) > 0) return true;
  const originIds = (origin.questions ?? []).map((q) => q.id);
  if (draft.questions.length !== originIds.length) return true;
  return draft.questions.some((q, idx) => q.id !== originIds[idx]);
}

function FocusInsertedPanel({
  courseId,
  materialId,
  hasChapters,
  currentPageNo,
  pages,
  materialPoints,
  items,
  selectedId,
  onSelectId,
  onItemsChanged,
  onReload,
  onJumpSlidePage,
  onOpenPageScript,
  recommendRequest,
  onConsumeRecommendRequest,
  createForPageRequest,
  onConsumeCreateForPageRequest,
}: {
  courseId: number;
  materialId: number;
  hasChapters: boolean;
  currentPageNo: number;
  pages: NarrationPage[];
  materialPoints: KnowledgePointItem[];
  items: InsertedPageItem[];
  selectedId: number | null;
  onSelectId: (id: number | null) => void;
  onItemsChanged: (items: InsertedPageItem[]) => void;
  onReload: () => Promise<void>;
  onJumpSlidePage: (pageNo: number) => void;
  onOpenPageScript: (pageNo: number) => void;
  recommendRequest: { seq: number } | null;
  onConsumeRecommendRequest: (seq: number) => void;
  createForPageRequest?: { seq: number; afterPageNo: number } | null;
  onConsumeCreateForPageRequest?: (seq: number) => void;
}) {
  const sortedItems = useMemo(
    () =>
      [...items].sort(
        (a, b) => a.after_page_no - b.after_page_no || a.sort_order - b.sort_order || a.id - b.id,
      ),
    [items],
  );
  const availablePageNos = useMemo(
    () => Array.from(new Set(pages.map((p) => p.page_no))).sort((a, b) => a - b),
    [pages],
  );
  const hasAvailablePages = availablePageNos.length > 0;
  const canUseAi = hasChapters && hasAvailablePages;

  const [draft, setDraft] = useState<FocusInsertedDraft | null>(null);
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [recommendOpen, setRecommendOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [aiContext, setAiContext] = useState<AiInsertedPageContext | null>(null);
  const keepRecommendOpenRef = useRef(false);
  const [syncedSinglePage, setSyncedSinglePage] = useState<{
    seq: number;
    sourceKpId: number | null;
    page: InsertedPageItem;
  } | null>(null);

  useEffect(() => {
    if (!recommendRequest) return;
    if (hasAvailablePages) {
      setRecommendOpen(true);
    }
    onConsumeRecommendRequest(recommendRequest.seq);
  }, [recommendRequest, hasAvailablePages, onConsumeRecommendRequest]);

  const toDraft = (item: InsertedPageItem): FocusInsertedDraft => ({
    mode: "edit",
    id: item.id,
    title: item.title,
    afterPageNo: item.after_page_no,
    knowledgePointId: item.knowledge_point_id,
    reviewPageNo: item.review_page_no,
    questions: [...(item.questions ?? [])],
  });

  const selectedItem = useMemo(
    () => sortedItems.find((it) => it.id === selectedId) ?? null,
    [sortedItems, selectedId],
  );
  const currentPageKpIds = useMemo(() => {
    const ids = new Set<number>();
    for (const pt of materialPoints) {
      if (pt.sources.some((s) => s.material_id === materialId && s.pages.includes(currentPageNo))) {
        ids.add(pt.id);
      }
    }
    return ids;
  }, [materialPoints, materialId, currentPageNo]);
  const matchedForCurrentPage = useMemo(
    () =>
      sortedItems.find((it) => it.after_page_no === currentPageNo) ??
      sortedItems.find(
        (it) => it.knowledge_point_id != null && currentPageKpIds.has(it.knowledge_point_id),
      ) ??
      null,
    [sortedItems, currentPageNo, currentPageKpIds],
  );
  const prevPageNoRef = useRef<number | null>(null);

  useEffect(() => {
    const pageChanged =
      prevPageNoRef.current !== null && prevPageNoRef.current !== currentPageNo;
    prevPageNoRef.current = currentPageNo;

    const selectedMatchesCurrentPage =
      selectedItem !== null && selectedItem.after_page_no === currentPageNo;

    if (
      pageChanged &&
      draft?.mode !== "create" &&
      !selectedMatchesCurrentPage &&
      matchedForCurrentPage
    ) {
      if (matchedForCurrentPage.id !== selectedId) {
        onSelectId(matchedForCurrentPage.id);
      }
      setDraft((prev) =>
        prev?.mode === "edit" && prev.id === matchedForCurrentPage.id
          ? prev
          : toDraft(matchedForCurrentPage),
      );
      return;
    }

    if (selectedItem) {
      setDraft((prev) =>
        prev?.mode === "edit" && prev.id === selectedItem.id ? prev : toDraft(selectedItem),
      );
      return;
    }
    if (draft?.mode === "create") return;
    const fallback = matchedForCurrentPage ?? sortedItems[0] ?? null;
    if (fallback) {
      onSelectId(fallback.id);
      setDraft(toDraft(fallback));
    } else {
      setDraft(null);
    }
  }, [selectedItem, selectedId, sortedItems, currentPageNo, matchedForCurrentPage, onSelectId, draft?.mode]);

  const isDirty = useMemo(
    () => isFocusInsertedDraftDirty(draft, selectedItem),
    [draft, selectedItem],
  );
  const activeIsExactPage =
    draft?.mode === "edit" && draft.afterPageNo === currentPageNo;

  const totalQuestions = sortedItems.reduce(
    (sum, item) => sum + (item.questions?.length ?? item.config?.question_ids?.length ?? 0),
    0,
  );

  const startCreateAfterPage = useCallback(
    (targetPageNo: number) => {
      if (!hasAvailablePages) return;
      const validAfter = availablePageNos.includes(targetPageNo)
        ? targetPageNo
        : availablePageNos[0];
      const matchedKp =
        materialPoints.find((pt) =>
          pt.sources.some((s) => s.material_id === materialId && s.pages.includes(validAfter)),
        ) ?? null;
      const kpPages = (
        matchedKp?.sources.find((s) => s.material_id === materialId)?.pages ?? []
      ).filter((p) => availablePageNos.includes(p));
      setActionError("");
      onSelectId(null);
      setDraft({
        mode: "create",
        id: null,
        title: matchedKp
          ? `${cleanGraphLabel(matchedKp.title)} · 随堂练习`
          : `第 ${validAfter} 页随堂练习`,
        afterPageNo: validAfter,
        knowledgePointId: matchedKp?.id ?? null,
        reviewPageNo: kpPages.length > 0 ? Math.min(...kpPages) : validAfter,
        questions: [],
      });
    },
    [availablePageNos, hasAvailablePages, materialId, materialPoints, onSelectId],
  );

  useEffect(() => {
    if (!createForPageRequest) return;
    startCreateAfterPage(createForPageRequest.afterPageNo);
    onConsumeCreateForPageRequest?.(createForPageRequest.seq);
  }, [createForPageRequest, onConsumeCreateForPageRequest, startCreateAfterPage]);

  function startCreateAfterCurrentPage() {
    startCreateAfterPage(currentPageNo);
  }

  async function handleSave() {
    if (!draft || busy) return;
    const questionIds = draft.questions.map((q) => q.id);
    if (questionIds.length === 0) {
      setActionError("请先从题库选题或 AI 生成至少 1 道客观题。");
      return;
    }
    setBusy("save");
    setActionError("");
    try {
      const payload = {
        after_page_no: draft.afterPageNo,
        block_type: "exercise",
        title: draft.title.trim() || `第 ${draft.afterPageNo} 页随堂练习`,
        knowledge_point_id: draft.knowledgePointId,
        review_page_no: draft.reviewPageNo,
        config: { question_ids: questionIds },
      };
      if (draft.mode === "create" || draft.id === null) {
        const created = await materialBlocksApi.create(courseId, materialId, payload);
        toast.add({ title: `已创建随堂小测「${created.title}」`, type: "success" });
        await onReload();
        onSelectId(created.id);
        setDraft(toDraft(created));
      } else {
        const updated = await materialBlocksApi.update(courseId, materialId, draft.id, payload);
        toast.add({ title: "随堂小测已保存", type: "success" });
        onItemsChanged(sortedItems.map((it) => (it.id === updated.id ? updated : it)));
        setDraft(toDraft(updated));
      }
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function handleDelete() {
    if (!draft || draft.id === null || busy) return;
    if (!window.confirm(`确定删除随堂小测「${draft.title}」？`)) return;
    setBusy("delete");
    setActionError("");
    try {
      await materialBlocksApi.remove(courseId, materialId, draft.id);
      toast.add({ title: "已删除随堂小测", type: "success" });
      const remaining = sortedItems.filter((it) => it.id !== draft.id);
      onItemsChanged(remaining);
      onSelectId(remaining[0]?.id ?? null);
      setDraft(remaining[0] ? toDraft(remaining[0]) : null);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  function openAiFromDraft() {
    if (!draft || !canUseAi) return;
    keepRecommendOpenRef.current = false;
    const kp = materialPoints.find((p) => p.id === draft.knowledgePointId);
    const kpPages = (
      kp?.sources.find((s) => s.material_id === materialId)?.pages ?? []
    ).filter((p) => availablePageNos.includes(p));
    setAiContext({
      insertedPageId: draft.mode === "edit" ? draft.id : null,
      afterPageNo: draft.afterPageNo,
      title: draft.title,
      knowledgePointId: draft.knowledgePointId,
      knowledgePointTitle: kp?.title,
      lockKnowledgePoint: false,
      reviewPageNo: draft.reviewPageNo,
      existingQuestionIds: draft.questions.map((q) => q.id),
      defaultPageNos: kpPages.length > 0 ? kpPages : [draft.afterPageNo],
    });
  }

  function openAiFromRecommendation(
    rec: InsertedPageRecommendation,
    hasOtherUnsavedDrafts = false,
  ) {
    if (!canUseAi) return;
    const validRecPages = rec.pages.filter((p) => availablePageNos.includes(p));
    const matches = sortedItems.filter(
      (p) => p.block_type === "exercise" && p.knowledge_point_id === rec.knowledge_point_id,
    );
    keepRecommendOpenRef.current = Boolean(hasOtherUnsavedDrafts);
    const existing =
      rec.existing_page_id != null
        ? matches.find((p) => p.id === rec.existing_page_id)
        : matches[0];
    setAiContext({
      insertedPageId: rec.existing_page_id ?? existing?.id ?? null,
      afterPageNo: rec.existing_after_page_no ?? existing?.after_page_no ?? rec.after_page_no,
      title:
        rec.existing_title ||
        existing?.title ||
        rec.title ||
        `${rec.knowledge_point_title} · 随堂练习`,
      knowledgePointId: rec.knowledge_point_id,
      knowledgePointTitle: rec.knowledge_point_title,
      lockKnowledgePoint: rec.knowledge_point_id != null,
      reviewPageNo:
        rec.existing_review_page_no ??
        existing?.review_page_no ??
        rec.review_page_no ??
        validRecPages[0] ??
        rec.after_page_no,
      existingQuestionIds: rec.recommended_questions.map((q) => q.id),
      defaultPageNos: validRecPages.length > 0 ? validRecPages : [rec.after_page_no],
    });
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-lg border bg-muted/25 p-2.5 leading-relaxed text-muted-foreground">
        读满阅读要求得 1★，随堂全部作答得 2★，最新一次全对得 3★；翻页不拦截，答错时将展示对应题目的参考课件页。当前共{" "}
        <strong className="text-foreground tabular-nums">{totalQuestions}</strong> 题。
      </div>

      <ErrorNotice message={actionError} />

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          disabled={Boolean(busy) || !hasAvailablePages}
          onClick={startCreateAfterCurrentPage}
        >
          <Plus /> 插在第 {currentPageNo} 页后
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={Boolean(busy) || !hasAvailablePages}
          onClick={() => setRecommendOpen(true)}
        >
          <Wand2 /> 按知识点推荐随堂
        </Button>
      </div>

      {/* Compact single-row selector (avoids nested scrollbar inside inspector) */}
      {sortedItems.length === 0 && draft?.mode !== "create" ? (
        <p className="rounded-md border border-dashed p-3 text-center text-muted-foreground">
          这份课件还没有随堂小测。可点击上方「插在第 {currentPageNo} 页后」或「按知识点推荐随堂」配置。
        </p>
      ) : sortedItems.length > 0 ? (
        <div
          data-testid="focus-inserted-selector"
          className="space-y-1.5 rounded-lg border bg-muted/15 p-2"
        >
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="font-medium text-foreground tabular-nums">
              已挂载随堂（{sortedItems.length} 处）
            </span>
            {activeIsExactPage ? (
              <span className="shrink-0 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                当前页
              </span>
            ) : matchedForCurrentPage ? (
              <span className="truncate text-primary tabular-nums">
                已联动定位至 P{matchedForCurrentPage.after_page_no} 后
              </span>
            ) : (
              <span className="truncate tabular-nums">当前浏览第 {currentPageNo} 页</span>
            )}
          </div>
          <SelectField
            aria-label="切换已挂载随堂"
            value={draft?.mode === "edit" && draft.id !== null ? String(draft.id) : ""}
            disabled={Boolean(busy)}
            onValueChange={(value) => {
              const targetId = Number(value);
              const target = sortedItems.find((ip) => ip.id === targetId);
              if (!target) return;
              setActionError("");
              onSelectId(target.id);
              setDraft(toDraft(target));
              if (availablePageNos.includes(target.after_page_no)) {
                onJumpSlidePage(target.after_page_no);
              }
            }}
            className="h-8 bg-background text-xs"
          >
            {draft?.mode === "create" && (
              <option value="">新建随堂 · 第 {draft.afterPageNo} 页后（未保存）</option>
            )}
            {sortedItems.map((ip) => {
              const isExactPage = ip.after_page_no === currentPageNo;
              const isCurrentKp =
                !isExactPage &&
                ip.knowledge_point_id != null &&
                currentPageKpIds.has(ip.knowledge_point_id);
              const qCount = ip.questions?.length ?? ip.config?.question_ids?.length ?? 0;
              const tag = isExactPage ? " · 当前页" : isCurrentKp ? " · 本知识点" : "";
              return (
                <option key={ip.id} value={String(ip.id)}>
                  {`P${ip.after_page_no} 后 · ${ip.title}（${qCount} 题${tag}）`}
                </option>
              );
            })}
          </SelectField>
        </div>
      ) : null}

      {/* Selected / creating editor */}
      {draft && (
        <div className="space-y-2.5 rounded-lg border bg-muted/15 p-2.5">
          <div className="space-y-1">
            <Label htmlFor="focus-ins-title" className="text-xs text-muted-foreground">
              随堂标题
            </Label>
            <Input
              id="focus-ins-title"
              className="h-7 bg-background text-xs"
              value={draft.title}
              maxLength={200}
              disabled={Boolean(busy)}
              onChange={(e) =>
                setDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))
              }
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="focus-ins-after" className="text-xs text-muted-foreground">
                插入位置
              </Label>
              <SelectField
                id="focus-ins-after"
                value={String(draft.afterPageNo)}
                disabled={Boolean(busy) || !hasAvailablePages}
                onValueChange={(v) =>
                  setDraft((prev) =>
                    prev ? { ...prev, afterPageNo: Number(v) || prev.afterPageNo } : prev,
                  )
                }
                className="h-7 bg-background text-xs"
              >
                {availablePageNos.map((no) => (
                  <option key={no} value={no}>
                    第 {no} 页后
                  </option>
                ))}
              </SelectField>
            </div>

            <div className="space-y-1">
              <Label htmlFor="focus-ins-kp" className="text-xs text-muted-foreground">
                关联知识点
              </Label>
              <SelectField
                id="focus-ins-kp"
                value={draft.knowledgePointId ? String(draft.knowledgePointId) : "none"}
                disabled={Boolean(busy)}
                onValueChange={(v) => {
                  const nextKpId = v === "none" ? null : Number(v);
                  const pt = materialPoints.find((p) => p.id === nextKpId);
                  const kpPages = (
                    pt?.sources.find((s) => s.material_id === materialId)?.pages ?? []
                  ).filter((p) => availablePageNos.includes(p));
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          knowledgePointId: nextKpId,
                          reviewPageNo:
                            kpPages.length > 0 ? Math.min(...kpPages) : prev.reviewPageNo,
                        }
                      : prev,
                  );
                }}
                className="h-7 bg-background text-xs"
              >
                <option value="none">不限</option>
                {materialPoints.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {cleanGraphLabel(pt.title)}
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
            <span className="font-semibold text-foreground tabular-nums">
              已挂载题目 {draft.questions.length} / 5
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={Boolean(busy) || draft.questions.length >= 5}
                onClick={() => setPickerOpen(true)}
              >
                <BookOpen /> 从题库选
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={Boolean(busy) || draft.questions.length >= 5 || !canUseAi}
                title={!hasChapters ? NO_CHAPTER_AI_HINT : undefined}
                onClick={openAiFromDraft}
              >
                <Sparkles /> AI 生成
              </Button>
            </div>
          </div>

          {draft.questions.length === 0 ? (
            <p className="rounded-md border border-dashed p-2.5 text-center text-muted-foreground">
              还没有题目。仅支持四类客观题，且与练习、测验互斥。
            </p>
          ) : (
            <ul className="space-y-1.5">
              {draft.questions.map((q) => {
                const refPage = q.source_page_no ?? draft.reviewPageNo;
                return (
                  <li
                    key={q.id}
                    className="flex items-start gap-2 rounded-md border bg-background p-2"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                          {objectiveKindLabel(q.kind)}
                        </Badge>
                        <span className="font-medium text-foreground">{q.title || "未命名题目"}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {refPage ? (
                          <span className="inline-flex items-center gap-1">
                            <span>答错展示参考页：</span>
                            <button
                              type="button"
                              onClick={() => onJumpSlidePage(refPage)}
                              className="rounded border bg-muted/50 px-1.5 py-0.2 font-medium text-primary hover:border-primary"
                            >
                              P{refPage}
                            </button>
                          </span>
                        ) : (
                          <span>答错展示：题目暂未绑定参考页</span>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="size-6 shrink-0 text-muted-foreground"
                      aria-label={`移出题目：${q.title}`}
                      onClick={() =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, questions: prev.questions.filter((item) => item.id !== q.id) }
                            : prev,
                        )
                      }
                    >
                      <X className="size-3" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t pt-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => onOpenPageScript(draft.afterPageNo)}
            >
              <BookOpen /> 看第 {draft.afterPageNo} 页讲稿
            </Button>
            <div className="flex items-center gap-1">
              {draft.mode === "edit" && draft.id !== null && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={Boolean(busy)}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 /> 删除随堂
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                disabled={
                  Boolean(busy) ||
                  draft.questions.length === 0 ||
                  (draft.mode === "edit" && !isDirty)
                }
                title={
                  draft.mode === "edit" && !isDirty && draft.questions.length > 0
                    ? "当前无未保存修改"
                    : undefined
                }
                onClick={() => void handleSave()}
              >
                <Save /> {busy === "save" ? "保存中…" : draft.mode === "create" ? "创建随堂" : "保存随堂"}
              </Button>
            </div>
          </div>
        </div>
      )}

      <RecommendInsertedPagesDialog
        open={recommendOpen}
        singleAiOpen={Boolean(aiContext)}
        onOpenChange={setRecommendOpen}
        courseId={courseId}
        materialId={materialId}
        canUseAi={canUseAi}
        syncedSinglePage={syncedSinglePage}
        onApplied={(nextItems) => {
          onItemsChanged(nextItems);
          if (nextItems.length > 0 && selectedId === null) {
            onSelectId(nextItems[0].id);
          }
        }}
        onTriggerAi={openAiFromRecommendation}
      />

      <CandidateQuestionDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        courseId={courseId}
        materialId={materialId}
        materialPoints={materialPoints}
        defaultKnowledgePointId={draft?.knowledgePointId}
        existingQuestionIds={(draft?.questions ?? []).map((q) => q.id)}
        onConfirm={(picked) => {
          setDraft((prev) => {
            if (!prev) return prev;
            const seen = new Set(prev.questions.map((q) => q.id));
            const merged = [...prev.questions];
            for (const q of picked) {
              if (!seen.has(q.id) && merged.length < 5) {
                seen.add(q.id);
                merged.push(q);
              }
            }
            return { ...prev, questions: merged };
          });
        }}
      />

      <AiInsertedPageDialog
        open={Boolean(aiContext)}
        onOpenChange={(next) => {
          if (!next) {
            keepRecommendOpenRef.current = false;
            setAiContext(null);
          }
        }}
        courseId={courseId}
        materialId={materialId}
        availablePageNos={availablePageNos}
        materialPoints={materialPoints}
        context={aiContext}
        onApproved={(res) => {
          const keepOpen = keepRecommendOpenRef.current;
          const sourceKpId = aiContext?.knowledgePointId ?? null;
          keepRecommendOpenRef.current = false;
          if (keepOpen && recommendOpen) {
            if (
              res.inserted_page &&
              sourceKpId != null &&
              res.inserted_page.knowledge_point_id === sourceKpId
            ) {
              setSyncedSinglePage((prev) => ({
                seq: (prev?.seq ?? 0) + 1,
                sourceKpId,
                page: res.inserted_page!,
              }));
            }
          } else {
            setRecommendOpen(false);
          }
          void onReload().then(() => {
            if (res.inserted_page) {
              onSelectId(res.inserted_page.id);
              setDraft(toDraft(res.inserted_page));
            }
          });
        }}
      />
    </div>
  );
}

export function NarrationWorkbench({
  courseId,
  materialId,
  title,
  initialPage,
  mode = "full",
  materialPoints = [],
  insertedPages = [],
  insertedSummary,
  onOpenInserted,
  onOpenRecommendInserted,
  onOpenInsertedPage,
  onPagesLoaded,
  onPageChange,
  expandVoiceSettingsToken = 0,
  onOpenKnowledgeTab,
  onKnowledgeUpdated,
  taskRevision = 0,
  jumpTarget,
  focusContext,
}: {
  courseId: number;
  materialId: number;
  title: string;
  initialPage?: number;
  mode?: WorkbenchMode;
  materialPoints?: KnowledgePointItem[];
  insertedPages?: InsertedPageItem[];
  insertedSummary?: { count: number; questionCount?: number };
  onOpenInserted?: () => void;
  onOpenRecommendInserted?: () => void;
  onOpenInsertedPage?: (insertedPageId: number) => void;
  onPagesLoaded?: (pages: NarrationPage[]) => void;
  onPageChange?: (pageNo: number | null) => void;
  expandVoiceSettingsToken?: number;
  onOpenKnowledgeTab?: () => void;
  onKnowledgeUpdated?: () => void;
  taskRevision?: number;
  jumpTarget?: { pageNo: number; seq: number } | null;
  focusContext?: FocusWorkbenchContext;
}) {
  const isFocus = mode === "focus" && Boolean(focusContext);
  const review = useNarrationReview(
    courseId,
    materialId,
    initialPage,
    jumpTarget,
    onKnowledgeUpdated,
    taskRevision,
  );
  const {
    data,
    quota,
    report,
    audioState,
    pageNo,
    setPageNo,
    jumpWarning,
    clearJumpWarning,
    busy,
    error,
    job,
    page,
    saved,
    runPipeline,
    acceptAllDrafts,
    synthesizeAllAudio,
    retryFailedJob,
    busyNow,
    stylePreset,
    setStylePreset,
    customStyle,
    setCustomStyle,
    usePacing,
    setUsePacing,
    sectionMinutes,
    setSectionMinutes,
    chapterMinutes,
    setChapterMinutes,
    myVoices,
    reloadVoices,
    selectMaterialVoice,
    speechStyleDirty,
    load,
  } = review;
  const media = usePageMedia(courseId, materialId, pageNo, saved);
  const deckVideo = useDeckVideo({
    courseId,
    materialId,
    title,
    pages: data?.pages ?? [],
    audioState,
    enabled: isFocus,
    loadStream: isFocus && focusContext?.activePanel === "video",
  });

  const [tab, setTab] = useState("review");
  const [layoutMode, setLayoutMode] = useState<FocusWorkbenchLayoutMode>(() =>
    readStoredFocusLayout(),
  );
  const handleLayoutModeChange = useCallback((nextMode: FocusWorkbenchLayoutMode) => {
    setLayoutMode(nextMode);
    writeStoredFocusLayout(nextMode);
  }, []);
  const [railMode, setRailMode] = useState<SlideRailMode>("knowledge");
  const [exporting, setExporting] = useState(false);
  const [pacingInfo, setPacingInfo] = useState<PacingPreview | null>(null);
  const [pacingBusy, setPacingBusy] = useState(false);
  const [voicesOpen, setVoicesOpen] = useState(false);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [mismatchConfirmOpen, setMismatchConfirmOpen] = useState(false);
  const [customInstructionOpen, setCustomInstructionOpen] = useState(false);
  const [customInstructionDraft, setCustomInstructionDraft] = useState("");
  const recommendSeqRef = useRef(0);
  const [recommendRequest, setRecommendRequest] = useState<{ seq: number } | null>(null);
  const consumeRecommendRequest = useCallback((seq: number) => {
    setRecommendRequest((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);
  const createInsertedSeqRef = useRef(0);
  const [createInsertedRequest, setCreateInsertedRequest] = useState<{
    seq: number;
    afterPageNo: number;
  } | null>(null);
  const consumeCreateInsertedRequest = useCallback((seq: number) => {
    setCreateInsertedRequest((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  useEffect(() => {
    if (expandVoiceSettingsToken > 0) {
      setVoiceSettingsOpen(true);
    }
  }, [expandVoiceSettingsToken]);

  useEffect(() => {
    if (jumpTarget?.seq) {
      setTab("review");
    }
  }, [jumpTarget?.seq]);

  useEffect(() => {
    if (data?.pages) {
      onPagesLoaded?.(data.pages);
    }
  }, [data?.pages, onPagesLoaded]);

  useEffect(() => {
    onPageChange?.(pageNo);
  }, [pageNo, onPageChange]);

  const readyMyVoices = useMemo(() => myVoices.filter((v) => v.status === "ready"), [myVoices]);
  const voiceSelectValue =
    audioState?.voice_mode === "custom" && audioState.selected_voice_id
      ? `custom:${audioState.selected_voice_id}`
      : audioState?.voice_mode === "system"
        ? "system"
        : "auto";
  const currentVoiceMode = audioState?.voice_mode ?? "auto";
  const currentVoiceId =
    currentVoiceMode === "custom" ? (audioState?.selected_voice_id ?? null) : null;
  const defaultPersonalVoice = readyMyVoices.find((v) => v.is_default);
  const mismatchedCount = audioState?.mismatched_count ?? 0;
  const readyAudioCount = audioState?.pages.filter((p) => p.ready).length ?? 0;
  const playableAudioCount = useMemo(() => {
    const ready = new Set(
      (audioState?.pages ?? [])
        .filter((item) => item.ready)
        .map((item) => item.page_no),
    );
    return (data?.pages ?? []).filter(
      (item) =>
        item.narration?.status === "accepted" && ready.has(item.page_no),
    ).length;
  }, [audioState?.pages, data?.pages]);
  const instructionPresets = audioState?.instruction_presets ?? SPEECH_INSTRUCTION_PRESETS;
  const instructionSelectValue = useMemo(() => {
    const raw = audioState?.speech_instruction;
    if (raw === undefined || raw === null) return "inherit";
    if (raw === "") return "none";
    const matched = instructionPresets.find((p) => p.text === raw);
    return matched ? `preset:${matched.id}` : "custom";
  }, [audioState?.speech_instruction, instructionPresets]);
  const speedSelectValue =
    audioState?.speech_speed !== undefined && audioState.speech_speed !== null
      ? String(audioState.speech_speed)
      : "inherit";

  function handleVoiceSelection(value: string) {
    if (value === "__manage__") {
      setVoicesOpen(true);
      return;
    }
    if (value === "auto" || value === "system") {
      void selectMaterialVoice(value, null);
      return;
    }
    if (value.startsWith("custom:")) {
      const id = Number(value.slice("custom:".length));
      if (Number.isFinite(id) && id > 0) {
        void selectMaterialVoice("custom", id);
      }
    }
  }

  function handleInstructionSelection(value: string) {
    if (value === "custom") {
      setCustomInstructionDraft(audioState?.effective_instruction || "");
      setCustomInstructionOpen(true);
      return;
    }
    setCustomInstructionOpen(false);
    if (value === "inherit") {
      void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
        speechInstruction: null,
        note: "朗读语气已恢复跟随全站默认",
      });
      return;
    }
    if (value === "none") {
      void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
        speechInstruction: "",
        note: "已关闭本课件朗读风格指令",
      });
      return;
    }
    if (value.startsWith("preset:")) {
      const id = value.slice("preset:".length);
      const preset = instructionPresets.find((p) => p.id === id);
      if (preset) {
        void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
          speechInstruction: preset.text,
          note: `已切换朗读语气为「${preset.label}」`,
        });
      }
    }
  }

  function handleSpeedSelection(value: string) {
    if (value === "inherit") {
      void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
        speechSpeed: null,
        note: "语速已恢复跟随全站默认",
      });
      return;
    }
    const num = Number(value);
    if (Number.isFinite(num) && num >= 0.5 && num <= 2.0) {
      void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
        speechSpeed: num,
        note: `已将本课件合成语速设为 ${num}x`,
      });
    }
  }

  function handleSynthesizeAllClick() {
    const pagesTotal = data?.coverage.pages ?? 0;
    const isAudioCompleted =
      readyAudioCount === pagesTotal &&
      pagesTotal > 0 &&
      mismatchedCount === 0 &&
      !speechStyleDirty;
    if (isAudioCompleted) {
      void synthesizeAllAudio({ regenerateMismatch: true, force: true });
      return;
    }
    if (
      mismatchedCount > 0 ||
      (speechStyleDirty && readyAudioCount > 0) ||
      (readyAudioCount > 0 && readyAudioCount < pagesTotal)
    ) {
      setMismatchConfirmOpen(true);
      return;
    }
    void synthesizeAllAudio({ regenerateMismatch: false, force: false });
  }

  const calibrationCount = (report?.fixes?.length ?? 0) + (report?.issues?.length ?? 0);

  const pointsByPage = useMemo(() => {
    const map = new Map<number, KnowledgePointItem[]>();
    for (const pt of materialPoints) {
      const src = pt.sources.find((s) => s.material_id === materialId);
      if (!src) continue;
      for (const p of src.pages) {
        const list = map.get(p) ?? [];
        list.push(pt);
        map.set(p, list);
      }
    }
    return map;
  }, [materialPoints, materialId]);
  const { groups: slideGroups, hasKnowledgeGroups } = useMemo(
    () => buildSlidePageGroups(data?.pages ?? [], materialPoints, materialId),
    [data?.pages, materialPoints, materialId],
  );
  const currentPagePoints = page ? (pointsByPage.get(page.page_no) ?? []) : [];
  const insertedItemsByAfterPage = useMemo(() => {
    const map = new Map<number, InsertedPageItem[]>();
    const sorted = [...insertedPages].sort(
      (a, b) => a.after_page_no - b.after_page_no || a.sort_order - b.sort_order || a.id - b.id,
    );
    for (const item of sorted) {
      const list = map.get(item.after_page_no) ?? [];
      list.push(item);
      map.set(item.after_page_no, list);
    }
    return map;
  }, [insertedPages]);

  const insertedPagesByAfterPage = useMemo(() => {
    const map = new Map<number, SlideInsertedPageEntry[]>();
    for (const [afterPageNo, items] of insertedItemsByAfterPage) {
      map.set(
        afterPageNo,
        items.map((item) => ({
          id: item.id,
          title: item.title,
          afterPageNo: item.after_page_no,
          questionCount: item.questions?.length ?? item.config?.question_ids?.length ?? 0,
        })),
      );
    }
    return map;
  }, [insertedItemsByAfterPage]);

  const handleTriggerRecommendInserted = useCallback(
    (targetPageNo?: number) => {
      if (!focusContext) return;
      if (
        targetPageNo !== undefined &&
        data?.pages.some((p) => p.page_no === targetPageNo)
      ) {
        setPageNo(targetPageNo);
      }
      focusContext.onPanelChange("inserted");
      recommendSeqRef.current += 1;
      setRecommendRequest({ seq: recommendSeqRef.current });
    },
    [data?.pages, focusContext, setPageNo],
  );

  const handleOpenInsertedForPage = useCallback(
    (afterPageNo: number, insertedId?: number) => {
      if (!focusContext) return;
      if (data?.pages.some((p) => p.page_no === afterPageNo)) {
        setPageNo(afterPageNo);
      }
      focusContext.onPanelChange("inserted");
      if (insertedId !== undefined) {
        focusContext.onSelectInsertedId(insertedId);
        return;
      }
      const existingAtPage = insertedItemsByAfterPage.get(afterPageNo)?.[0];
      if (existingAtPage) {
        focusContext.onSelectInsertedId(existingAtPage.id);
        return;
      }
      focusContext.onSelectInsertedId(null);
      createInsertedSeqRef.current += 1;
      setCreateInsertedRequest({
        seq: createInsertedSeqRef.current,
        afterPageNo,
      });
    },
    [data?.pages, focusContext, insertedItemsByAfterPage, setPageNo],
  );

  const handleSavePageScript = useCallback(
    async (targetPageNo: number, nextText: string): Promise<boolean> => {
      if (!nextText.trim()) return false;
      const submittedVersion = review.getPageDraftVersion(targetPageNo);
      let succeeded = false;
      await review.run(
        "save",
        async (epoch) => {
          await narrationApi.save(courseId, materialId, targetPageNo, nextText);
          if (review.isCurrentEpoch(epoch) && review.pageNo === targetPageNo) {
            media.invalidateAudio();
          }
          succeeded = true;
        },
        `已保存第 ${targetPageNo} 页讲稿草稿`,
        (epoch) => review.clearPageDraft(targetPageNo, submittedVersion, epoch),
        targetPageNo,
      );
      return succeeded;
    },
    [courseId, materialId, media, review],
  );

  const handleAcceptPageScript = useCallback(
    async (targetPageNo: number, textOverride?: string): Promise<boolean> => {
      const targetPage = review.data?.pages.find((p) => p.page_no === targetPageNo);
      const savedText = targetPage?.narration?.text ?? "";
      const hasLocal = Object.prototype.hasOwnProperty.call(
        review.draftsByPage,
        targetPageNo,
      );
      const localDraft = hasLocal ? review.draftsByPage[targetPageNo] : undefined;
      const effectiveText = textOverride ?? localDraft ?? savedText;
      if (!effectiveText.trim() && targetPage?.narration?.status !== "accepted") {
        return false;
      }
      const needsSave =
        textOverride !== undefined
          ? textOverride !== savedText
          : hasLocal && localDraft !== savedText;
      const submittedVersion = review.getPageDraftVersion(targetPageNo);
      let succeeded = false;
      await review.run(
        "accept",
        async (epoch) => {
          if (needsSave) {
            await narrationApi.save(courseId, materialId, targetPageNo, effectiveText);
            if (!review.isCurrentEpoch(epoch)) return;
            if (review.pageNo === targetPageNo) {
              media.invalidateAudio();
            }
          }
          await narrationApi.accept(courseId, materialId, targetPageNo);
          if (!review.isCurrentEpoch(epoch)) return;
          succeeded = true;
        },
        `第 ${targetPageNo} 页讲稿已接受`,
        (epoch) => review.clearPageDraft(targetPageNo, submittedVersion, epoch),
        targetPageNo,
      );
      return succeeded;
    },
    [courseId, materialId, media, review],
  );

  const handleSynthesizeSinglePageAudio = useCallback(
    async (targetPageNo: number): Promise<void> => {
      const targetAudio = review.audioState?.pages.find(
        (p) => p.page_no === targetPageNo,
      );
      const hadReadyAudio = Boolean(targetAudio?.ready);
      await review.run(
        "audio",
        async (epoch) => {
          await narrationApi.synthesizeAudio(
            courseId,
            materialId,
            targetPageNo,
            hadReadyAudio,
          );
          if (review.isCurrentEpoch(epoch) && review.pageNo === targetPageNo) {
            media.invalidateAudio();
          }
        },
        `第 ${targetPageNo} 页配音已合成`,
      );
    },
    [courseId, materialId, media, review],
  );

  const handleRewritePageScript = useCallback(
    async (targetPageNo: number): Promise<void> => {
      const submittedVersion = review.getPageDraftVersion(targetPageNo);
      await review.run(
        "generate",
        () =>
          narrationApi.generatePage(
            courseId,
            materialId,
            targetPageNo,
            undefined,
            review.scriptOptions(),
          ),
        `已重写第 ${targetPageNo} 页讲稿草稿`,
        (epoch) => review.clearPageDraft(targetPageNo, submittedVersion, epoch),
        targetPageNo,
      );
    },
    [courseId, materialId, review],
  );

  const handleExport = useCallback(
    async (kind: "source" | "script", fmt: "docx" | "md") => {
      setExporting(true);
      try {
        await courseStudioApi.exportMaterial(courseId, materialId, kind, fmt, title);
        toast.add({
          title: `已导出${kind === "source" ? "整理稿" : "口播讲稿"}`,
          type: "success",
        });
      } catch (e) {
        toast.add({ title: errorMessage(e), type: "error" });
      } finally {
        setExporting(false);
      }
    },
    [courseId, materialId, title],
  );

  async function checkPacing() {
    setPacingBusy(true);
    try {
      const res = await courseStudioApi.previewPacing(
        courseId,
        materialId,
        sectionMinutes,
        chapterMinutes,
      );
      setPacingInfo(res);
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setPacingBusy(false);
    }
  }

  if (!data) {
    return (
      <>
        <ErrorNotice message={error} />
        {(!error || busy === "load") && <WorkspaceSkeleton />}
      </>
    );
  }

  const fullHeight = mode !== "full";
  const wideRail = hasKnowledgeGroups || insertedPages.length > 0;

  const pageList = (
    <SlidePageRail
      pages={data.pages}
      pageNo={pageNo}
      onSelectPage={setPageNo}
      pointsByPage={pointsByPage}
      groups={slideGroups}
      hasKnowledgeGroups={hasKnowledgeGroups}
      railMode={railMode}
      onRailModeChange={setRailMode}
      fullHeight={fullHeight}
      insertedPagesByAfterPage={insertedPagesByAfterPage}
      onOpenInsertedPage={(insId) => {
        const matched = insertedPages.find((it) => it.id === insId);
        if (matched && data.pages.some((p) => p.page_no === matched.after_page_no)) {
          setPageNo(matched.after_page_no);
        }
        if (isFocus && focusContext) {
          focusContext.onSelectInsertedId(insId);
          focusContext.onPanelChange("inserted");
        } else {
          onOpenInsertedPage?.(insId);
        }
      }}
    />
  );

  const showSourceExport = mode === "source" || mode === "full";
  const showScriptExport = mode === "script" || mode === "full";
  const totalPages = data.coverage.pages;
  const acceptedCount = data.coverage.accepted;
  const pendingCount = data.coverage.draft;
  const staleCount = data.coverage.stale;
  const pendingOrStaleCount = pendingCount + staleCount;
  const untouchedCount = data.coverage.missing;
  const digestedCount = data.pages.filter((p) => Boolean(p.digest?.text?.trim())).length;

  const pipelineCompleted =
    acceptedCount === totalPages && totalPages > 0 && pendingOrStaleCount === 0;
  const pipelineUntouched = acceptedCount === 0 && pendingOrStaleCount === 0;

  const audioCompleted =
    readyAudioCount === totalPages &&
    totalPages > 0 &&
    mismatchedCount === 0 &&
    !speechStyleDirty;
  const audioUntouched = readyAudioCount === 0;
  const unvoicedAccepted = Math.max(0, acceptedCount - readyAudioCount);
  const missingScriptCount = Math.max(0, untouchedCount || 0);
  const partialScriptLabel =
    missingScriptCount > 0 ? `补齐 ${missingScriptCount} 页讲稿` : "补齐讲稿";
  const partialAudioLabel =
    unvoicedAccepted > 0 ? `补齐 ${unvoicedAccepted} 页配音` : "补齐配音";

  const insertedCount = insertedSummary?.count ?? insertedPages.length;
  const insertedQuestionCount =
    insertedSummary?.questionCount ??
    insertedPages.reduce(
      (sum, item) => sum + (item.questions?.length ?? item.config?.question_ids?.length ?? 0),
      0,
    );
  const insertedConfigured = insertedCount > 0;
  const canOpenInserted = isFocus || Boolean(onOpenRecommendInserted || onOpenInserted);
  const hasReadyPages = Boolean(page) && data.pages.length > 0;
  const isMaterialConverting =
    focusContext?.materialStatus === "queued" || focusContext?.materialStatus === "processing";
  const insertedActionDisabled = isMaterialConverting || !hasReadyPages;

  const systemVoiceLabel = formatVoiceDisplayName(
    undefined,
    audioState?.system_voice || audioState?.voice,
    "系统音色",
  );
  const activeVoiceLabel = formatVoiceDisplayName(
    audioState?.voice_name ||
      (currentVoiceMode === "auto" && defaultPersonalVoice ? defaultPersonalVoice.name : ""),
    audioState?.system_voice || audioState?.voice,
    "默认音色",
  );
  const activeSpeedLabel = audioState?.effective_speed ? `${audioState.effective_speed}x` : "默认语速";
  const activeInstructionLabel = !audioState?.instruction_supported
    ? ""
    : instructionSelectValue === "inherit"
      ? "默认语气"
      : instructionSelectValue === "none"
        ? "无风格指令"
        : instructionSelectValue.startsWith("preset:")
          ? (instructionPresets.find(
              (p) => p.id === instructionSelectValue.slice("preset:".length),
            )?.label ?? "预设语气")
          : "自定义语气";

  const voiceSettingsControls = (
    <div className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="narration-style" className="text-xs font-medium">
          授课风格
        </Label>
        <SelectField
          id="narration-style"
          value={stylePreset}
          onValueChange={(v) => setStylePreset(v as ScriptStylePreset)}
          className="h-7 w-28 text-xs"
        >
          <option value="natural">自然授课</option>
          <option value="concise">精炼干货</option>
          <option value="conversational">启发互动</option>
        </SelectField>
      </div>
      <Input
        aria-label="补充风格要求"
        placeholder="可选：补充口吻或举例要求"
        className="h-7 w-44 text-xs"
        value={customStyle}
        maxLength={300}
        onChange={(e) => setCustomStyle(e.target.value)}
      />
      <label className="flex cursor-pointer items-center gap-1.5">
        <Checkbox checked={usePacing} onCheckedChange={setUsePacing} />
        <span>按节节奏控制</span>
      </label>
      {usePacing && (
        <div className="flex items-center gap-1.5">
          <span>单节</span>
          <Input
            type="number"
            aria-label="单节目标分钟"
            className="h-7 w-16 text-xs"
            min={1}
            max={120}
            value={sectionMinutes}
            onChange={(e) => setSectionMinutes(Math.max(1, Number(e.target.value) || 10))}
          />
          <span>分 · 整章上限</span>
          <Input
            type="number"
            aria-label="整章上限分钟"
            className="h-7 w-16 text-xs"
            min={5}
            max={600}
            value={chapterMinutes}
            onChange={(e) => setChapterMinutes(Math.max(5, Number(e.target.value) || 90))}
          />
          <span>分</span>
        </div>
      )}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={pacingBusy}
        onClick={() => void checkPacing()}
      >
        <Timer /> {pacingBusy ? "测算中…" : "测算节奏"}
      </Button>
      {pacingInfo && (
        <span className="truncate text-[11px] text-muted-foreground">{pacingInfo.summary}</span>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Label htmlFor="narration-voice-picker" className="text-xs font-medium">
          配音音色
        </Label>
        <SelectField
          id="narration-voice-picker"
          aria-label="配音音色"
          disabled={busyNow}
          value={voiceSelectValue}
          onValueChange={handleVoiceSelection}
          className="h-7 min-w-36 max-w-52 text-xs"
        >
          <option value="auto">
            自动（默认：
            {defaultPersonalVoice ? defaultPersonalVoice.name : systemVoiceLabel}
            ）
          </option>
          {readyMyVoices.map((v) => (
            <option key={v.id} value={`custom:${v.id}`}>
              我的声音：{v.name}
              {v.is_default ? "（默认）" : ""}
            </option>
          ))}
          <option value="system">
            系统默认（{systemVoiceLabel}）
          </option>
          <option value="__manage__">＋ 复刻 / 管理我的声音…</option>
        </SelectField>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busyNow}
          onClick={() => setVoicesOpen(true)}
        >
          <Mic /> 我的声音
        </Button>
        {audioState?.instruction_supported && (
          <>
            <Label htmlFor="narration-instruction-picker" className="text-xs font-medium">
              朗读语气
            </Label>
            <SelectField
              id="narration-instruction-picker"
              aria-label="朗读语气"
              disabled={busyNow}
              value={customInstructionOpen ? "custom" : instructionSelectValue}
              onValueChange={handleInstructionSelection}
              className="h-7 w-28 text-xs"
            >
              <option value="inherit">跟随默认</option>
              {instructionPresets.map((preset) => (
                <option key={preset.id} value={`preset:${preset.id}`}>
                  {preset.label}
                </option>
              ))}
              <option value="none">关闭指令</option>
              <option value="custom">自定义…</option>
            </SelectField>
          </>
        )}
        {audioState && audioState.model !== "deepseek" && (
          <SelectField
            aria-label="合成语速"
            disabled={busyNow}
            value={speedSelectValue}
            onValueChange={handleSpeedSelection}
            className="h-7 w-24 text-xs"
          >
            <option value="inherit">
              语速 {audioState.effective_speed ? `${audioState.effective_speed}x` : "默认"}
            </option>
            <option value="0.95">0.95x</option>
            <option value="1">1.0x</option>
            <option value="1.05">1.05x</option>
            <option value="1.1">1.1x</option>
            <option value="1.15">1.15x</option>
            <option value="1.2">1.2x</option>
          </SelectField>
        )}
      </div>

      {customInstructionOpen && audioState?.instruction_supported && (
        <div className="flex w-full flex-wrap items-center gap-1.5 border-t pt-1.5">
          <Input
            aria-label="自定义朗读风格指令"
            className="h-7 min-w-56 flex-1 text-xs"
            maxLength={200}
            value={customInstructionDraft}
            placeholder="例如：请用自然连贯的普通话大学课堂授课语气朗读，句中不要多余停顿。"
            onChange={(e) => setCustomInstructionDraft(e.target.value)}
          />
          <Button
            type="button"
            size="xs"
            disabled={busyNow}
            onClick={() => {
              setCustomInstructionOpen(false);
              void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
                speechInstruction: customInstructionDraft.trim(),
                note: customInstructionDraft.trim()
                  ? "已保存自定义朗读风格指令"
                  : "已关闭本课件朗读风格指令",
              });
            }}
          >
            <Check /> 应用指令
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setCustomInstructionOpen(false)}
          >
            <X /> 取消
          </Button>
        </div>
      )}
    </div>
  );

  const sharedDialogs = (
    <>
      <MyVoicesDialog
        open={voicesOpen}
        onOpenChange={setVoicesOpen}
        onChanged={() => {
          void reloadVoices();
          void load();
        }}
        onApplyVoice={async (voice) => {
          await selectMaterialVoice("custom", voice.id);
          void reloadVoices();
        }}
        applyLabel="应用到此课件"
      />

      <Dialog open={mismatchConfirmOpen} onOpenChange={setMismatchConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {mismatchedCount > 0
                ? `检测到 ${mismatchedCount} 页旧音色音频`
                : speechStyleDirty
                  ? "已调整朗读语气或语速"
                  : `已配音 ${readyAudioCount} / ${totalPages} 页`}
            </DialogTitle>
            <DialogDescription>
              当前课件音色为「{activeVoiceLabel}」。你可以只补齐未生成的页面，或用当前音色与朗读风格重新合成全部已接受页面。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setMismatchConfirmOpen(false)}
            >
              <X /> 取消
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setMismatchConfirmOpen(false);
                void synthesizeAllAudio({
                  regenerateMismatch: false,
                  force: false,
                  skipConfirm: true,
                });
              }}
            >
              <Mic /> 仅补齐未生成页
            </Button>
            <Button
              type="button"
              onClick={() => {
                setMismatchConfirmOpen(false);
                void synthesizeAllAudio({
                  regenerateMismatch: true,
                  force: speechStyleDirty || mismatchedCount === 0,
                  skipConfirm: true,
                });
              }}
            >
              <RefreshCw /> 用当前音色重合成全部页
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  // =========================================================================
  // CARBON FOCUS MODE: COMPACT SINGLE-ROW PIPELINE + 3-LAYOUT WORKSPACE
  // =========================================================================
  if (isFocus && focusContext) {
    const videoChipTone =
      deckVideo.videoState === "ready"
        ? "border-border/80 bg-muted/55 text-foreground/75 hover:bg-muted/80"
        : deckVideo.videoState === "failed"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : deckVideo.videoState === "stale"
            ? "border-amber-300/80 bg-amber-50/70 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-300"
            : deckVideo.videoState === "running"
              ? "border-blue-300/80 bg-blue-50/70 text-blue-800 dark:border-blue-700/60 dark:bg-blue-950/30 dark:text-blue-300"
              : "border-border/80 bg-background text-muted-foreground hover:text-foreground";
    const videoChipLabel =
      deckVideo.videoState === "ready"
        ? "视频已就绪"
        : deckVideo.videoState === "failed"
          ? "视频合成失败"
          : deckVideo.videoState === "stale"
            ? "视频待更新"
            : deckVideo.videoState === "running"
              ? "视频合成中…"
              : "未合成视频";

    const panelTabs: FocusPanelTabMeta[] = [
      {
        key: "script",
        label: "讲稿",
        badge: pendingOrStaleCount > 0 ? String(pendingOrStaleCount) : "",
        warn: pendingOrStaleCount > 0,
      },
      {
        key: "source",
        label: "原文",
        badge: calibrationCount > 0 ? String(calibrationCount) : "",
      },
      {
        key: "inserted",
        label: "随堂",
        badge: insertedCount > 0 ? String(insertedCount) : "",
      },
      {
        key: "video",
        label: "视频",
        badge:
          deckVideo.videoState === "stale" || deckVideo.videoState === "failed"
            ? "!"
            : "",
        warn: deckVideo.videoState === "stale" || deckVideo.videoState === "failed",
      },
    ];

    const step1NeedsPrimary =
      !pipelineCompleted && (pipelineUntouched || untouchedCount > 0 || pendingCount > 0);
    const step2CanRun = !audioCompleted && acceptedCount > 0 && audioState?.available !== false;
    const step3CanRun = !insertedConfigured && !insertedActionDisabled;
    const primaryCoreStep: "script" | "audio" | "inserted" | null = step1NeedsPrimary
      ? "script"
      : step2CanRun
        ? "audio"
        : step3CanRun
          ? "inserted"
          : null;

    const handleRunPipelineClick = () => {
      const confirmText = pipelineCompleted
        ? `当前全部 ${totalPages} 页讲稿均已审校接受。确认重新梳理并检查未完成阶段？（已完成的阶段和页不会重复计费）`
        : `将依次整理原文、校准、生成全部 ${totalPages} 页讲解并抽取知识点；已完成的阶段和页不会重复计费。继续？`;
      if (!window.confirm(confirmText)) return;
      void runPipeline();
    };

    const scriptPanelNode = page ? (
      <FocusScriptPanel
        review={review}
        media={media}
        courseId={courseId}
        materialId={materialId}
      />
    ) : null;

    const sourcePanelNode = page ? (
      <FocusSourcePanel
        review={review}
        report={report}
        courseId={courseId}
        materialId={materialId}
        onSelectPage={setPageNo}
      />
    ) : null;

    const insertedPanelNode = page ? (
      <FocusInsertedPanel
        courseId={courseId}
        materialId={materialId}
        hasChapters={focusContext.hasChapters}
        currentPageNo={page.page_no}
        pages={data.pages}
        materialPoints={materialPoints}
        items={insertedPages}
        selectedId={focusContext.selectedInsertedId}
        onSelectId={focusContext.onSelectInsertedId}
        onItemsChanged={focusContext.onInsertedItemsChanged}
        onReload={focusContext.onReloadInserted}
        onJumpSlidePage={(targetNo) => setPageNo(targetNo)}
        onOpenPageScript={(targetNo) => {
          setPageNo(targetNo);
          focusContext.onPanelChange("script");
        }}
        recommendRequest={recommendRequest}
        onConsumeRecommendRequest={consumeRecommendRequest}
        createForPageRequest={createInsertedRequest}
        onConsumeCreateForPageRequest={consumeCreateInsertedRequest}
      />
    ) : null;

    const videoPanelNode = (
      <DeckVideoPanel
        video={deckVideo}
        currentPageNo={pageNo}
        onSelectPage={setPageNo}
        onOpenVideoManager={focusContext.onOpenVideoManager}
      />
    );

    const pipelineSummary: FocusPipelineSummary = {
      totalPages,
      acceptedCount,
      pendingCount,
      pendingOrStaleCount,
      untouchedCount,
      pipelineCompleted,
      pipelineUntouched,
      readyAudioCount,
      playableAudioCount,
      unvoicedAccepted,
      mismatchedCount,
      speechStyleDirty,
      audioCompleted,
      audioUntouched,
      activeVoiceLabel,
      insertedCount,
      insertedQuestionCount,
      insertedConfigured,
      insertedActionDisabled,
      primaryCoreStep,
      videoState: deckVideo.videoState,
      videoChipLabel,
      videoChipTone,
    };

    const sharedProps: FocusLayoutSharedProps = {
      courseId,
      materialId,
      materialTitle: title,
      review,
      media,
      deckVideo,
      focusContext,
      report,
      materialPoints,
      pointsByPage,
      currentPagePoints,
      slideGroups,
      hasKnowledgeGroups,
      railMode,
      onRailModeChange: setRailMode,
      insertedPages,
      insertedPagesByAfterPage: insertedItemsByAfterPage,
      panelTabs,
      pipeline: pipelineSummary,
      voiceSettingsOpen,
      onToggleVoiceSettings: () => setVoiceSettingsOpen((prev) => !prev),
      voiceSettingsControls,
      pageListNode: pageList,
      scriptPanelNode,
      sourcePanelNode,
      insertedPanelNode,
      videoPanelNode,
      onOpenKnowledgeTab,
      onTriggerRecommendInserted: handleTriggerRecommendInserted,
      onOpenInsertedForPage: handleOpenInsertedForPage,
      onSynthesizeAll: handleSynthesizeAllClick,
      onRunPipeline: handleRunPipelineClick,
      onAcceptAllDrafts: () => void acceptAllDrafts(),
      onSavePageScript: handleSavePageScript,
      onAcceptPageScript: handleAcceptPageScript,
      onSynthesizeSinglePageAudio: handleSynthesizeSinglePageAudio,
      onRewritePageScript: handleRewritePageScript,
      pages: data.pages,
    };

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
        <ErrorNotice message={error} />

        {jumpWarning && (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <span>{jumpWarning}</span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label="关闭页码提示"
              onClick={clearJumpWarning}
            >
              <X /> 知道了
            </Button>
          </div>
        )}

        {/* Single-Row Compact Focus Control Bar (~48–52px) */}
        <div
          role="region"
          aria-label="课件核心操作"
          className="shrink-0 overflow-hidden rounded-xl border border-border/80 bg-card"
        >
          <div className="flex min-h-[48px] flex-wrap items-center justify-between gap-2 px-3 py-1.5">
            {/* Left: 3-Step Production Pipeline Capsules + Reading Rule + Video Status */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border/75 bg-muted/25 p-0.5">
                {/* 1. 梳理 */}
                {pipelineCompleted && busy !== "pipeline" ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      disabled={!quota?.available || busyNow}
                      render={
                        <button
                          type="button"
                          aria-label="更多一键梳理操作"
                          title={`讲稿已审 ${acceptedCount}/${totalPages} 页，点击可重新生成`}
                          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                        />
                      }
                    >
                      <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/70">
                        <Check className="size-2.5 stroke-[2.75]" aria-hidden="true" />
                      </span>
                      <span className="font-medium text-foreground/80">梳理</span>
                      <span className="tabular-nums">
                        {acceptedCount}/{totalPages}
                      </span>
                      <Badge
                        variant="secondary"
                        className="h-4 border-border/75 bg-muted/60 px-1.5 text-[10px] font-normal text-muted-foreground"
                      >
                        已完成
                      </Badge>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-48">
                      <DropdownMenuItem
                        disabled={!quota?.available || busyNow}
                        onClick={handleRunPipelineClick}
                      >
                        <RefreshCw /> 重新生成全册讲稿
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <div
                    className={cn(
                      "inline-flex min-h-7 items-center gap-1.5 rounded-md px-2 py-0.5 text-xs",
                      primaryCoreStep === "script"
                        ? "border border-amber-300/85 bg-amber-50/80 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
                        : "text-muted-foreground",
                    )}
                  >
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-amber-500"
                      aria-hidden="true"
                    />
                    <span className="font-medium text-foreground">梳理</span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {acceptedCount}/{totalPages}
                    </span>
                    {pendingCount > 0 && (
                      <Button
                        type="button"
                        size="xs"
                        variant={
                          primaryCoreStep === "script" && untouchedCount === 0
                            ? "default"
                            : "outline"
                        }
                        className="h-6 px-2 text-[11px]"
                        disabled={busyNow}
                        title="一键接受全部待审讲稿"
                        onClick={() => void acceptAllDrafts()}
                      >
                        <CheckCircle2 />
                        <span>
                          {busy === "accept-all" ? "接受中…" : `接受待审 (${pendingCount})`}
                        </span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="xs"
                      variant={
                        primaryCoreStep === "script" &&
                        (pipelineUntouched || (!pipelineCompleted && untouchedCount > 0))
                          ? "default"
                          : "outline"
                      }
                      className="h-6 px-2 text-[11px]"
                      aria-label="一键梳理文本"
                      disabled={!quota?.available || busyNow}
                      onClick={handleRunPipelineClick}
                    >
                      {busy === "pipeline" ? (
                        <>
                          <RefreshCw className="animate-spin" /> 梳理中…
                        </>
                      ) : pipelineUntouched ? (
                        <>
                          <Sparkles /> 去完成
                        </>
                      ) : (
                        <>
                          <Sparkles /> {partialScriptLabel}
                        </>
                      )}
                    </Button>
                  </div>
                )}

                <span className="h-3.5 w-px bg-border/70" aria-hidden="true" />

                {/* 2. 配音 */}
                {audioCompleted && busy !== "audio-all" ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      disabled={busyNow || audioState?.available === false || acceptedCount === 0}
                      render={
                        <button
                          type="button"
                          aria-label="更多配音操作"
                          title={`已配音 ${readyAudioCount}/${totalPages} 页 · ${activeVoiceLabel}，点击可重新生成`}
                          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                        />
                      }
                    >
                      <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/70">
                        <Check className="size-2.5 stroke-[2.75]" aria-hidden="true" />
                      </span>
                      <span className="font-medium text-foreground/80">配音</span>
                      <span className="max-w-44 truncate tabular-nums">
                        {readyAudioCount}/{totalPages} · {activeVoiceLabel}
                      </span>
                      <Badge
                        variant="secondary"
                        className="h-4 border-border/75 bg-muted/60 px-1.5 text-[10px] font-normal text-muted-foreground"
                      >
                        已完成
                      </Badge>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-48">
                      <DropdownMenuItem
                        disabled={busyNow || audioState?.available === false || acceptedCount === 0}
                        onClick={handleSynthesizeAllClick}
                      >
                        <RefreshCw /> 重新生成全文配音
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <div
                    className={cn(
                      "inline-flex min-h-7 items-center gap-1.5 rounded-md px-2 py-0.5 text-xs",
                      primaryCoreStep === "audio"
                        ? "border border-amber-300/85 bg-amber-50/80 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
                        : "text-muted-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        acceptedCount > 0 ? "bg-amber-500" : "bg-muted-foreground/35",
                      )}
                      aria-hidden="true"
                    />
                    <span className="font-medium text-foreground">配音</span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {readyAudioCount}/{totalPages}
                      {mismatchedCount > 0 ? ` · ${mismatchedCount}旧` : ""}
                    </span>
                    <Button
                      type="button"
                      size="xs"
                      variant={primaryCoreStep === "audio" ? "default" : "outline"}
                      className="h-6 px-2 text-[11px]"
                      aria-label="生成全文配音"
                      disabled={busyNow || audioState?.available === false || acceptedCount === 0}
                      onClick={handleSynthesizeAllClick}
                    >
                      {busy === "audio-all" ? (
                        <>
                          <RefreshCw className="animate-spin" /> 生成中…
                        </>
                      ) : audioUntouched ? (
                        <>
                          <Mic /> 去完成
                        </>
                      ) : (
                        <>
                          <Mic /> {partialAudioLabel}
                        </>
                      )}
                    </Button>
                  </div>
                )}

                <span className="h-3.5 w-px bg-border/70" aria-hidden="true" />

                {/* 3. 随堂 */}
                {insertedConfigured ? (
                  <button
                    type="button"
                    disabled={insertedActionDisabled}
                    title={
                      insertedActionDisabled
                        ? "课件页面就绪后即可配置随堂小测"
                        : `已配置 ${insertedCount} 处随堂（共 ${insertedQuestionCount} 题），点击管理`
                    }
                    onClick={() => focusContext.onPanelChange("inserted")}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/75 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                  >
                    <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/70">
                      <Check className="size-2.5 stroke-[2.75]" aria-hidden="true" />
                    </span>
                    <span className="font-medium text-foreground/80">随堂</span>
                    <span className="tabular-nums">{insertedCount} 处</span>
                    <Badge
                      variant="secondary"
                      className="h-4 border-border/75 bg-muted/60 px-1.5 text-[10px] font-normal text-muted-foreground"
                    >
                      已配置
                    </Badge>
                  </button>
                ) : (
                  <div className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-amber-300/85 bg-amber-50/80 py-0.5 pr-1 pl-2 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-amber-500 shadow-[0_0_0_3px_rgba(217,119,6,0.16)]"
                      aria-hidden="true"
                    />
                    <span className="font-medium">随堂</span>
                    <Button
                      type="button"
                      size="xs"
                      variant={primaryCoreStep === "inserted" ? "default" : "outline"}
                      className="h-6 px-2 text-[11px]"
                      disabled={insertedActionDisabled}
                      title={insertedActionDisabled ? "课件页面就绪后即可配置随堂小测" : undefined}
                      onClick={() => handleTriggerRecommendInserted()}
                    >
                      <Wand2 /> 去配置
                    </Button>
                  </div>
                )}
              </div>

              {focusContext.readingRuleLabel && focusContext.onEditReadingRule && (
                <button
                  type="button"
                  onClick={focusContext.onEditReadingRule}
                  title="修改阅读要求"
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-border/80 bg-muted/35 px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted/70 hover:text-foreground"
                >
                  <Clock className="size-3 shrink-0" aria-hidden="true" />
                  <span>{focusContext.readingRuleLabel}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => focusContext.onPanelChange("video")}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium transition-colors",
                  videoChipTone,
                )}
              >
                <Film className="size-3 shrink-0" aria-hidden="true" />
                <span>{videoChipLabel}</span>
              </button>

              {quota && !quota.available && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  作者期模型未配置
                </span>
              )}
            </div>

            {/* Right: 3-View Switcher + High-Frequency Tools */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="切换精编视图"
                className="inline-flex items-center rounded-lg border border-border/80 bg-muted/45 p-0.5"
              >
                {FOCUS_LAYOUT_OPTIONS.map((opt) => {
                  const selected = layoutMode === opt.key;
                  const Icon =
                    opt.key === "studio"
                      ? Columns3
                      : opt.key === "storyboard"
                        ? GalleryHorizontalEnd
                        : ScrollText;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={selected}
                      title={opt.description}
                      onClick={() => handleLayoutModeChange(opt.key)}
                      className={cn(
                        "inline-flex h-6.5 items-center gap-1 rounded-md px-2.5 text-xs transition-all motion-reduce:transition-none",
                        selected
                          ? "bg-background font-semibold text-foreground shadow-2xs ring-1 ring-border/85"
                          : "font-medium text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <Button
                type="button"
                size="xs"
                variant={voiceSettingsOpen ? "secondary" : "outline"}
                aria-expanded={voiceSettingsOpen}
                onClick={() => setVoiceSettingsOpen((prev) => !prev)}
              >
                <SlidersHorizontal /> 配音设置
              </Button>

              {focusContext.onListen &&
                (playableAudioCount === 0 ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span className="inline-flex" title="暂无已合成配音页" />
                      }
                    >
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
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
                    variant="outline"
                    onClick={() => focusContext.onListen?.(pageNo)}
                  >
                    <Headphones /> 试听连播
                  </Button>
                ))}

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="outline"
                      aria-label="更多课件操作"
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {focusContext.onPreview && (
                    <DropdownMenuItem onClick={focusContext.onPreview}>
                      <Eye /> 预览原件
                    </DropdownMenuItem>
                  )}
                  {focusContext.onOpenVideoManager && (
                    <DropdownMenuItem onClick={focusContext.onOpenVideoManager}>
                      <Film /> 在视频管理中查看
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("script", "docx")}
                  >
                    <Download /> 导出讲稿 (.docx)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("script", "md")}
                  >
                    <Download /> 导出讲稿 (.md)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("source", "docx")}
                  >
                    <Download /> 导出整理稿 (.docx)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={exporting}
                    onClick={() => void handleExport("source", "md")}
                  >
                    <Download /> 导出整理稿 (.md)
                  </DropdownMenuItem>
                  {focusContext.onExtractKnowledge && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={focusContext.onExtractKnowledge}>
                        <Network /> AI 抽取知识点
                      </DropdownMenuItem>
                    </>
                  )}
                  {focusContext.onEditMaterial && (
                    <DropdownMenuItem onClick={focusContext.onEditMaterial}>
                      <Pencil /> 编辑资料 / 替换文件
                    </DropdownMenuItem>
                  )}
                  {focusContext.canRetry && focusContext.onRetryMaterial && (
                    <DropdownMenuItem onClick={focusContext.onRetryMaterial}>
                      <RefreshCw /> 重新解析
                    </DropdownMenuItem>
                  )}
                  {focusContext.onDeleteMaterial && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={focusContext.onDeleteMaterial}
                      >
                        <Trash2 /> 删除资料…
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Collapsible voice settings drawer — DEFAULT CLOSED */}
          {voiceSettingsOpen && (
            <div className="border-t border-border/75 bg-muted/10">{voiceSettingsControls}</div>
          )}
        </div>

        <JobProgressBar
          job={job}
          onRetry={() => void retryFailedJob()}
          retrying={busy === "retry"}
        />

        {layoutMode === "storyboard" ? (
          <FocusStoryboardView {...sharedProps} />
        ) : layoutMode === "scroll" ? (
          <FocusScriptScrollView {...sharedProps} />
        ) : (
          <FocusStudioView {...sharedProps} />
        )}

        {sharedDialogs}
      </div>
    );
  }

  // =========================================================================
  // LEGACY MODES ("full" | "source" | "script") — 100% BACKWARD COMPATIBLE
  // =========================================================================
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(String(value))}
      className={fullHeight ? "flex flex-1 min-h-0 flex-col gap-2 overflow-hidden" : "space-y-3"}
    >
      <ErrorNotice message={error} />

      {jumpWarning && (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <span>{jumpWarning}</span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label="关闭页码提示"
            onClick={clearJumpWarning}
          >
            <X /> 知道了
          </Button>
        </div>
      )}

      {/* 3 Core Deck Operations Stateful Bar */}
      <div
        role="region"
        aria-label="课件核心操作"
        className="grid shrink-0 gap-2 md:grid-cols-3"
      >
        {/* 1. 一键梳理 */}
        <div className="flex flex-col justify-between gap-1.5 rounded-lg border bg-card px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">一键梳理</span>
              <Badge
                variant={pipelineCompleted ? "secondary" : "warning"}
                className={cn(
                  "h-4.5 px-1.5 text-[11px]",
                  pipelineCompleted && "border-border/75 bg-muted/60 text-muted-foreground",
                )}
              >
                {pipelineCompleted ? "已完成" : "未完成"}
              </Badge>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {pendingCount > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={busyNow}
                  title="一键接受全部待审讲稿，无需逐页点击确认"
                  onClick={() => void acceptAllDrafts()}
                >
                  <CheckCircle2 />
                  <span>{busy === "accept-all" ? "接受中…" : `接受待审 (${pendingCount})`}</span>
                </Button>
              )}
              {pipelineCompleted && busy !== "pipeline" ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={!quota?.available || busyNow}
                    render={
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground hover:text-foreground"
                        aria-label="更多一键梳理操作"
                        title="已全部审完，展开更多操作"
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem
                      disabled={!quota?.available || busyNow}
                      onClick={() => {
                        if (
                          !window.confirm(
                            `当前全部 ${totalPages} 页讲稿均已审校接受。确认重新梳理并检查未完成阶段？（已完成的阶段和页不会重复计费）`,
                          )
                        )
                          return;
                        void runPipeline();
                      }}
                    >
                      <RefreshCw /> 重新生成全册讲稿
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant={pipelineUntouched ? "default" : "outline"}
                  aria-label="一键梳理文本"
                  disabled={!quota?.available || busyNow}
                  onClick={() => {
                    if (
                      !window.confirm(
                        `将依次整理原文、校准、生成全部 ${totalPages} 页讲解并抽取知识点；已完成的阶段和页不会重复计费。继续？`,
                      )
                    )
                      return;
                    void runPipeline();
                  }}
                >
                  {busy === "pipeline" ? (
                    <>
                      <RefreshCw className="animate-spin" />
                      <span>正在梳理…</span>
                    </>
                  ) : pipelineUntouched ? (
                    <>
                      <Sparkles />
                      <span>去完成</span>
                    </>
                  ) : (
                    <>
                      <Sparkles />
                      <span>{partialScriptLabel}</span>
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
          <p className="truncate text-[11px] text-muted-foreground tabular-nums">
            {pipelineCompleted
              ? `全部 ${totalPages} 页讲稿已接受`
              : pipelineUntouched
                ? "整理原文、校准讲稿并抽取知识点"
                : `已接受 ${acceptedCount}/${totalPages} 页${pendingCount > 0 ? ` · 待审 ${pendingCount} 页` : ""}`}
          </p>
        </div>

        {/* 2. 生成配音 */}
        <div className="flex flex-col justify-between gap-1.5 rounded-lg border bg-card px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">生成配音</span>
              <Badge
                variant={audioCompleted ? "secondary" : "warning"}
                className={cn(
                  "h-4.5 px-1.5 text-[11px]",
                  audioCompleted && "border-border/75 bg-muted/60 text-muted-foreground",
                )}
              >
                {audioCompleted ? "已完成" : "未完成"}
              </Badge>
            </div>
            {audioCompleted && busy !== "audio-all" ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  disabled={busyNow || audioState?.available === false || acceptedCount === 0}
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      className="text-muted-foreground hover:text-foreground"
                      aria-label="更多配音操作"
                      title="配音已全部就绪，展开更多操作"
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem
                    disabled={busyNow || audioState?.available === false || acceptedCount === 0}
                    onClick={handleSynthesizeAllClick}
                  >
                    <RefreshCw /> 重新生成全文配音
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button
                type="button"
                size="xs"
                variant={audioUntouched && acceptedCount > 0 ? "default" : "outline"}
                aria-label={
                  mismatchedCount > 0
                    ? `生成全文配音（${mismatchedCount} 页旧音色）`
                    : "生成全文配音"
                }
                disabled={busyNow || audioState?.available === false || acceptedCount === 0}
                onClick={handleSynthesizeAllClick}
              >
                {busy === "audio-all" ? (
                  <>
                    <RefreshCw className="animate-spin" />
                    <span>生成中…</span>
                  </>
                ) : audioUntouched ? (
                  <>
                    <Mic />
                    <span>去完成</span>
                  </>
                ) : (
                  <>
                    <Mic />
                    <span>{partialAudioLabel}</span>
                  </>
                )}
              </Button>
            )}
          </div>
          <p className="truncate text-[11px] text-muted-foreground tabular-nums">
            {audioCompleted
              ? `已配音 ${readyAudioCount}/${totalPages} 页 · ${activeVoiceLabel}`
              : audioUntouched
                ? acceptedCount === 0
                  ? "请先接受讲稿后再生成配音"
                  : `已接受 ${acceptedCount} 页讲稿，可生成配音`
                : `已配音 ${readyAudioCount}/${totalPages} 页${
                    mismatchedCount > 0
                      ? ` · ${mismatchedCount} 页旧音色`
                      : speechStyleDirty
                        ? " · 朗读风格已调"
                        : ""
                  }`}
          </p>
        </div>

        {/* 3. 随堂测试 */}
        <div className="flex flex-col justify-between gap-1.5 rounded-lg border bg-card px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">随堂测试</span>
              <Badge
                variant={insertedConfigured ? "secondary" : "outline"}
                className={cn(
                  "h-4.5 px-1.5 text-[11px] tabular-nums",
                  insertedConfigured && "border-border/75 bg-muted/60 text-muted-foreground",
                )}
              >
                {insertedConfigured ? `已配置 · ${insertedCount} 处` : "未配置"}
              </Badge>
            </div>
            <Button
              type="button"
              size="xs"
              variant={insertedConfigured ? "outline" : "secondary"}
              disabled={!hasReadyPages || !canOpenInserted}
              title={!canOpenInserted ? "请在课件工作区的随堂练习页签中配置" : undefined}
              onClick={() => {
                if (onOpenRecommendInserted) onOpenRecommendInserted();
                else onOpenInserted?.();
              }}
            >
              <Wand2 />
              <span>{insertedConfigured ? "管理 / 推荐" : "去配置"}</span>
            </Button>
          </div>
          <p className="truncate text-[11px] text-muted-foreground tabular-nums">
            {insertedConfigured
              ? `已插入 ${insertedCount} 处随堂练习${insertedQuestionCount > 0 ? ` · 共 ${insertedQuestionCount} 题` : ""}`
              : "在知识点结尾插入客观题检验"}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b pb-2">
        {showSourceExport && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="xs" variant="outline" disabled={exporting} />}
            >
              <Download /> 导出整理稿
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => void handleExport("source", "docx")}>
                Word 文档 (.docx)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleExport("source", "md")}>
                Markdown (.md)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {showScriptExport && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="xs" variant="outline" disabled={exporting} />}
            >
              <Download /> 导出讲稿
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => void handleExport("script", "docx")}>
                Word 文档 (.docx)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleExport("script", "md")}>
                Markdown (.md)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <div
          aria-label="课件进度摘要"
          className="inline-flex flex-wrap items-center gap-1.5 rounded-md bg-muted/45 px-2 py-0.5 text-[11px] text-muted-foreground tabular-nums"
        >
          <span className="font-medium text-foreground/85">共 {totalPages} 页</span>
          {mode === "source" && (
            <>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              <span>已整理 {digestedCount}</span>
            </>
          )}
          {mode === "full" && (
            <>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              <span>已生成 {data.coverage.covered}</span>
            </>
          )}
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <span className={pendingCount > 0 ? "font-medium text-amber-700" : undefined}>
            待审 {pendingCount}
          </span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          <span className={acceptedCount > 0 ? "font-medium text-foreground/75" : undefined}>
            已接受 {acceptedCount}
          </span>
          {staleCount > 0 && (
            <>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              <span className="text-amber-700">已失效 {staleCount}</span>
            </>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          {quota && (
            <span className={fullHeight ? "hint hidden text-[11px] 2xl:inline" : "hint text-xs"}>
              今日已生成 {quota.used_today} / {quota.daily_limit}
              {!quota.available && " · 作者期模型未配置，暂不可生成"}
            </span>
          )}
          <TabsList variant="default" className="h-7">
            <TabsTrigger value="review" className="px-2 text-xs">
              {mode === "source"
                ? `整理对照（${totalPages}）`
                : `审校（${data.coverage.covered}/${totalPages}）`}
            </TabsTrigger>
            <TabsTrigger value="calibration" className="px-2 text-xs">
              校准{calibrationCount ? ` · ${calibrationCount}` : ""}
            </TabsTrigger>
          </TabsList>
        </div>
      </div>

      {mode !== "source" && (
        <div className="shrink-0 rounded-md border bg-muted/20 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-muted-foreground">
              <SlidersHorizontal size={13} className="shrink-0 text-muted-foreground" />
              <span className="font-medium text-foreground">音色：{activeVoiceLabel}</span>
              {audioState && audioState.model !== "deepseek" && (
                <>
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                  <span>语速：{activeSpeedLabel}</span>
                </>
              )}
              {activeInstructionLabel && (
                <>
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                  <span>语气：{activeInstructionLabel}</span>
                </>
              )}
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              <span>风格：{STYLE_PRESET_LABELS[stylePreset]}</span>
              {usePacing && (
                <>
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                  <span>单节 {sectionMinutes} 分</span>
                </>
              )}
              {pacingInfo && (
                <>
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                  <span className="truncate">{pacingInfo.summary}</span>
                </>
              )}
            </div>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-expanded={voiceSettingsOpen}
              onClick={() => setVoiceSettingsOpen((prev) => !prev)}
            >
              <span>{voiceSettingsOpen ? "收起配音与风格设置" : "展开配音与风格设置"}</span>
              <ChevronDown
                size={13}
                className={`transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  voiceSettingsOpen ? "rotate-180" : ""
                }`}
              />
            </Button>
          </div>

          <div
            aria-hidden={!voiceSettingsOpen || undefined}
            inert={!voiceSettingsOpen || undefined}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              voiceSettingsOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
            }`}
          >
            <div className="overflow-hidden border-t">{voiceSettingsControls}</div>
          </div>
        </div>
      )}

      <JobProgressBar
        job={job}
        onRetry={() => void retryFailedJob()}
        retrying={busy === "retry"}
      />

      <TabsContent
        value="review"
        className={
          fullHeight
            ? "mt-0 min-h-0 flex-1 overflow-hidden [&:not([hidden])]:flex [&:not([hidden])]:flex-col"
            : "mt-2"
        }
      >
        <div
          className={
            mode === "source"
              ? wideRail
                ? "grid flex-1 gap-2.5 lg:h-full lg:min-h-0 lg:grid-cols-[184px_minmax(0,1fr)_256px] xl:grid-cols-[204px_minmax(0,1fr)_280px] 2xl:grid-cols-[224px_minmax(0,1fr)_312px]"
                : "grid flex-1 gap-2.5 lg:h-full lg:min-h-0 lg:grid-cols-[96px_minmax(0,1fr)_256px] xl:grid-cols-[104px_minmax(0,1fr)_280px] 2xl:grid-cols-[112px_minmax(0,1fr)_320px]"
              : mode === "script"
                ? wideRail
                  ? "grid flex-1 gap-2.5 lg:h-full lg:min-h-0 lg:grid-cols-[184px_minmax(0,1fr)_308px] xl:grid-cols-[204px_minmax(0,1fr)_348px] 2xl:grid-cols-[224px_minmax(0,1fr)_372px]"
                  : "grid flex-1 gap-2.5 lg:h-full lg:min-h-0 lg:grid-cols-[96px_minmax(0,1fr)_320px] xl:grid-cols-[104px_minmax(0,1fr)_360px]"
                : wideRail
                  ? "grid gap-4 lg:grid-cols-[210px_minmax(0,1fr)_380px]"
                  : "grid gap-4 lg:grid-cols-[140px_minmax(0,1fr)_400px]"
          }
        >
          {pageList}
          {page ? (
            <>
              <NarrationPagePreview
                review={review}
                media={media}
                courseId={courseId}
                materialId={materialId}
                layout={fullHeight ? "canvas" : "stacked"}
                pagePoints={currentPagePoints}
                totalMaterialPoints={materialPoints.length}
                onOpenKnowledgeTab={onOpenKnowledgeTab}
              />
              {mode === "source" ? (
                <NarrationSourceInspector
                  review={review}
                  courseId={courseId}
                  materialId={materialId}
                />
              ) : (
                <div
                  className={
                    fullHeight
                      ? "min-h-0 lg:h-full lg:overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]"
                      : ""
                  }
                >
                  <NarrationPageEditor
                    review={review}
                    media={media}
                    courseId={courseId}
                    materialId={materialId}
                  />
                </div>
              )}
            </>
          ) : (
            <p className="hint lg:col-span-2">这份资料没有可展示的页。</p>
          )}
        </div>
      </TabsContent>
      <TabsContent
        value="calibration"
        className={
          fullHeight
            ? "mt-0 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1"
            : "mt-2"
        }
      >
        <CalibrationPanel
          report={report}
          setPageNo={(targetPage) => {
            setPageNo(targetPage);
            setTab("review");
          }}
        />
      </TabsContent>

      {sharedDialogs}
    </Tabs>
  );
}
