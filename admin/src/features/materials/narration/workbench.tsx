import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Download,
  Mic,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Wand2,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast";
import { MyVoicesDialog } from "@/features/voices/my-voices-dialog";
import { errorMessage } from "@/lib/api";
import { SPEECH_INSTRUCTION_PRESETS } from "@/lib/voice-api";
import {
  courseStudioApi,
  type KnowledgePointItem,
  type PacingPreview,
  type ScriptStylePreset,
} from "@/lib/course-studio-api";
import type { InsertedPageItem } from "@/lib/material-blocks-api";
import type { NarrationPage } from "./api";
import { CalibrationPanel } from "./calibration-panel";
import { JobProgressBar } from "./job-progress-bar";
import { NarrationPageEditor } from "./page-editor";
import { NarrationPagePreview, NarrationSourceInspector } from "./page-preview";
import {
  buildSlidePageGroups,
  SlidePageRail,
  type SlideInsertedPageEntry,
  type SlideRailMode,
} from "./slide-page-rail";
import { usePageMedia } from "./use-page-media";
import { useNarrationReview } from "./use-review";

export type WorkbenchMode = "full" | "source" | "script";

const STYLE_PRESET_LABELS: Record<ScriptStylePreset, string> = {
  natural: "自然授课",
  concise: "精炼干货",
  conversational: "启发互动",
};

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
  expandVoiceSettingsToken = 0,
  onOpenKnowledgeTab,
  onKnowledgeUpdated,
  taskRevision = 0,
  jumpTarget,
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
  expandVoiceSettingsToken?: number;
  onOpenKnowledgeTab?: () => void;
  onKnowledgeUpdated?: () => void;
  taskRevision?: number;
  jumpTarget?: { pageNo: number; seq: number } | null;
}) {
  const review = useNarrationReview(courseId, materialId, initialPage, jumpTarget, onKnowledgeUpdated, taskRevision);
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
  const [tab, setTab] = useState("review");
  const [railMode, setRailMode] = useState<SlideRailMode>("knowledge");
  const [exporting, setExporting] = useState(false);
  const [pacingInfo, setPacingInfo] = useState<PacingPreview | null>(null);
  const [pacingBusy, setPacingBusy] = useState(false);
  const [voicesOpen, setVoicesOpen] = useState(false);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [mismatchConfirmOpen, setMismatchConfirmOpen] = useState(false);
  const [customInstructionOpen, setCustomInstructionOpen] = useState(false);
  const [customInstructionDraft, setCustomInstructionDraft] = useState("");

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

  const readyMyVoices = useMemo(() => myVoices.filter((v) => v.status === "ready"), [myVoices]);
  const voiceSelectValue =
    audioState?.voice_mode === "custom" && audioState.selected_voice_id
      ? `custom:${audioState.selected_voice_id}`
      : audioState?.voice_mode === "system"
        ? "system"
        : "auto";
  const currentVoiceMode = audioState?.voice_mode ?? "auto";
  const currentVoiceId = currentVoiceMode === "custom" ? (audioState?.selected_voice_id ?? null) : null;
  const defaultPersonalVoice = readyMyVoices.find((v) => v.is_default);
  const mismatchedCount = audioState?.mismatched_count ?? 0;
  const readyAudioCount = audioState?.pages.filter((p) => p.ready).length ?? 0;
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
  const insertedPagesByAfterPage = useMemo(() => {
    const map = new Map<number, SlideInsertedPageEntry[]>();
    const sorted = [...insertedPages].sort(
      (a, b) => a.after_page_no - b.after_page_no || a.sort_order - b.sort_order || a.id - b.id,
    );
    for (const item of sorted) {
      const qCount = item.questions?.length ?? item.config?.question_ids?.length ?? 0;
      const list = map.get(item.after_page_no) ?? [];
      list.push({
        id: item.id,
        title: item.title,
        afterPageNo: item.after_page_no,
        questionCount: qCount,
      });
      map.set(item.after_page_no, list);
    }
    return map;
  }, [insertedPages]);

  async function handleExport(kind: "source" | "script", fmt: "docx" | "md") {
    setExporting(true);
    try {
      await courseStudioApi.exportMaterial(courseId, materialId, kind, fmt, title);
      toast.add({ title: `已导出${kind === "source" ? "整理稿" : "口播讲稿"}`, type: "success" });
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setExporting(false);
    }
  }

  async function checkPacing() {
    setPacingBusy(true);
    try {
      const res = await courseStudioApi.previewPacing(courseId, materialId, sectionMinutes, chapterMinutes);
      setPacingInfo(res);
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setPacingBusy(false);
    }
  }

  if (!data || busy === "load") {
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
      onOpenInsertedPage={onOpenInsertedPage}
    />
  );

  const showSourceExport = mode === "source" || mode === "full";
  const showScriptExport = mode === "script" || mode === "full";
  const totalPages = data.coverage.pages;
  const acceptedCount = data.coverage.accepted;
  const pendingCount = data.coverage.draft;
  const digestedCount = data.pages.filter((p) => Boolean(p.digest?.text?.trim())).length;

  const pipelineCompleted =
    acceptedCount === totalPages && totalPages > 0 && pendingCount === 0;
  const pipelineUntouched = acceptedCount === 0 && pendingCount === 0;

  const audioCompleted =
    readyAudioCount === totalPages &&
    totalPages > 0 &&
    mismatchedCount === 0 &&
    !speechStyleDirty;
  const audioUntouched = readyAudioCount === 0;

  const insertedCount = insertedSummary?.count ?? insertedPages.length;
  const insertedQuestionCount =
    insertedSummary?.questionCount ??
    insertedPages.reduce(
      (sum, item) => sum + (item.questions?.length ?? item.config?.question_ids?.length ?? 0),
      0,
    );
  const insertedConfigured = insertedCount > 0;
  const canOpenInserted = Boolean(onOpenRecommendInserted || onOpenInserted);

  const activeVoiceLabel =
    audioState?.voice_name ||
    (currentVoiceMode === "auto" && defaultPersonalVoice ? defaultPersonalVoice.name : "") ||
    audioState?.system_voice ||
    audioState?.voice ||
    "默认音色";
  const activeSpeedLabel = audioState?.effective_speed ? `${audioState.effective_speed}x` : "默认语速";
  const activeInstructionLabel = !audioState?.instruction_supported
    ? ""
    : instructionSelectValue === "inherit"
      ? "默认语气"
      : instructionSelectValue === "none"
        ? "无风格指令"
        : instructionSelectValue.startsWith("preset:")
          ? (instructionPresets.find((p) => p.id === instructionSelectValue.slice("preset:".length))?.label ?? "预设语气")
          : "自定义语气";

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
            知道了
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
              <Badge variant={pipelineCompleted ? "success" : "warning"} className="h-4.5 px-1.5 text-[11px]">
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
                ) : pipelineCompleted ? (
                  <>
                    <RefreshCw />
                    <span>重新生成</span>
                  </>
                ) : pipelineUntouched ? (
                  <>
                    <Sparkles />
                    <span>去完成</span>
                  </>
                ) : (
                  <>
                    <Sparkles />
                    <span>补充完成</span>
                  </>
                )}
              </Button>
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
              <Badge variant={audioCompleted ? "success" : "warning"} className="h-4.5 px-1.5 text-[11px]">
                {audioCompleted ? "已完成" : "未完成"}
              </Badge>
            </div>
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
              ) : audioCompleted ? (
                <>
                  <RefreshCw />
                  <span>重新生成</span>
                </>
              ) : audioUntouched ? (
                <>
                  <Mic />
                  <span>去完成</span>
                </>
              ) : (
                <>
                  <Mic />
                  <span>补充完成</span>
                </>
              )}
            </Button>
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
                variant={insertedConfigured ? "success" : "outline"}
                className="h-4.5 px-1.5 text-[11px] tabular-nums"
              >
                {insertedConfigured ? `已配置 · ${insertedCount} 处` : "未配置"}
              </Badge>
            </div>
            <Button
              type="button"
              size="xs"
              variant={insertedConfigured ? "outline" : "secondary"}
              disabled={busyNow || !canOpenInserted}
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
            <DropdownMenuTrigger render={<Button size="xs" variant="outline" disabled={exporting} />}>
              <Download /> 导出整理稿
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => void handleExport("source", "docx")}>Word 文档 (.docx)</DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleExport("source", "md")}>Markdown (.md)</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {showScriptExport && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="xs" variant="outline" disabled={exporting} />}>
              <Download /> 导出讲稿
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onClick={() => void handleExport("script", "docx")}>Word 文档 (.docx)</DropdownMenuItem>
              <DropdownMenuItem onClick={() => void handleExport("script", "md")}>Markdown (.md)</DropdownMenuItem>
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
              <span aria-hidden="true" className="text-border">·</span>
              <span>已整理 {digestedCount}</span>
            </>
          )}
          {mode === "full" && (
            <>
              <span aria-hidden="true" className="text-border">·</span>
              <span>已生成 {data.coverage.covered}</span>
            </>
          )}
          <span aria-hidden="true" className="text-border">·</span>
          <span className={pendingCount > 0 ? "font-medium text-amber-700" : undefined}>
            待审 {pendingCount}
          </span>
          <span aria-hidden="true" className="text-border">·</span>
          <span className={acceptedCount > 0 ? "font-medium text-emerald-700" : undefined}>
            已接受 {acceptedCount}
          </span>
          {data.coverage.stale > 0 && (
            <>
              <span aria-hidden="true" className="text-border">·</span>
              <span className="text-amber-700">已失效 {data.coverage.stale}</span>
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
              {mode === "source" ? `整理对照（${totalPages}）` : `审校（${data.coverage.covered}/${totalPages}）`}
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
                  <span aria-hidden="true" className="text-border">·</span>
                  <span>语速：{activeSpeedLabel}</span>
                </>
              )}
              {activeInstructionLabel && (
                <>
                  <span aria-hidden="true" className="text-border">·</span>
                  <span>语气：{activeInstructionLabel}</span>
                </>
              )}
              <span aria-hidden="true" className="text-border">·</span>
              <span>风格：{STYLE_PRESET_LABELS[stylePreset]}</span>
              {usePacing && (
                <>
                  <span aria-hidden="true" className="text-border">·</span>
                  <span>单节 {sectionMinutes} 分</span>
                </>
              )}
              {pacingInfo && (
                <>
                  <span aria-hidden="true" className="text-border">·</span>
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
            <div className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-t px-3 py-2">
                <div className="flex items-center gap-2">
                  <Label htmlFor="narration-style" className="text-xs font-medium">授课风格</Label>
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
                  className="h-7 w-48 text-xs"
                  value={customStyle}
                  maxLength={300}
                  onChange={(e) => setCustomStyle(e.target.value)}
                />
                <label className="flex items-center gap-1.5 cursor-pointer">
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
                <Button size="xs" variant="ghost" disabled={pacingBusy} onClick={() => void checkPacing()}>
                  <Timer /> {pacingBusy ? "测算中…" : "测算节奏"}
                </Button>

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
                    className="h-7 min-w-40 max-w-56 text-xs"
                  >
                    <option value="auto">
                      自动（默认：{defaultPersonalVoice ? defaultPersonalVoice.name : audioState?.system_voice || audioState?.voice || "系统音色"}）
                    </option>
                    {readyMyVoices.map((v) => (
                      <option key={v.id} value={`custom:${v.id}`}>
                        我的声音：{v.name}{v.is_default ? "（默认）" : ""}
                      </option>
                    ))}
                    <option value="system">
                      系统默认（{audioState?.system_voice || audioState?.voice || "全站音色"}）
                    </option>
                    <option value="__manage__">＋ 复刻 / 管理我的声音…</option>
                  </SelectField>
                  <Button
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
                  <div className="flex w-full flex-wrap items-center gap-1.5 border-t pt-1">
                    <Input
                      aria-label="自定义朗读风格指令"
                      className="h-7 min-w-56 flex-1 text-xs"
                      maxLength={200}
                      value={customInstructionDraft}
                      placeholder="例如：请用自然连贯的普通话大学课堂授课语气朗读，句中不要多余停顿。"
                      onChange={(e) => setCustomInstructionDraft(e.target.value)}
                    />
                    <Button
                      size="xs"
                      disabled={busyNow}
                      onClick={() => {
                        setCustomInstructionOpen(false);
                        void selectMaterialVoice(currentVoiceMode, currentVoiceId, {
                          speechInstruction: customInstructionDraft.trim(),
                          note: customInstructionDraft.trim() ? "已保存自定义朗读风格指令" : "已关闭本课件朗读风格指令",
                        });
                      }}
                    >
                      应用指令
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setCustomInstructionOpen(false)}>
                      取消
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <JobProgressBar job={job} onRetry={() => void retryFailedJob()} retrying={busy === "retry"} />

      <TabsContent
        value="review"
        className={fullHeight ? "mt-0 min-h-0 flex-1 overflow-hidden [&:not([hidden])]:flex [&:not([hidden])]:flex-col" : "mt-2"}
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
                <div className={fullHeight ? "min-h-0 lg:h-full lg:overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]" : ""}>
                  <NarrationPageEditor review={review} media={media} courseId={courseId} materialId={materialId} />
                </div>
              )}
            </>
          ) : (
            <p className="hint lg:col-span-2">这份资料没有可展示的页。</p>
          )}
        </div>
      </TabsContent>
      <TabsContent value="calibration" className={fullHeight ? "mt-0 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1" : "mt-2"}>
        <CalibrationPanel
          report={report}
          setPageNo={(targetPage) => {
            setPageNo(targetPage);
            setTab("review");
          }}
        />
      </TabsContent>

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
              当前课件音色为「{audioState?.voice_name || audioState?.voice}」。你可以只补齐未生成的页面，或用当前音色与朗读风格重新合成全部已接受页面。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setMismatchConfirmOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setMismatchConfirmOpen(false);
                void synthesizeAllAudio({ regenerateMismatch: false, force: false, skipConfirm: true });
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
    </Tabs>
  );
}
