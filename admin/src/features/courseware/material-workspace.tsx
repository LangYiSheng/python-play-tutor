import { useCallback, useEffect, useState } from "react";
import { useAuthoringFlow } from "@/features/assessments/authoring-flow";
import {
  Eye,
  Film,
  Headphones,
  HelpCircle,
  ListTodo,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { NarrationPage } from "@/features/materials/narration/api";
import {
  NarrationWorkbench,
  type FocusInspectorPanel,
} from "@/features/materials/narration/workbench";
import { errorMessage } from "@/lib/api";
import type { KnowledgePointItem } from "@/lib/course-studio-api";
import { materialBlocksApi, type InsertedPageItem } from "@/lib/material-blocks-api";
import { materialKindLabel, materialStatusLabel } from "@/lib/material-kind";
import type { Chapter, Material } from "@/lib/types";
import { CoursewareTourDialog, type CoursewareTourTarget } from "./courseware-tour";
import { InsertedPagesPanel } from "./inserted-pages-panel";
import { MaterialKnowledgePanel } from "./material-knowledge-panel";

const statusText = materialStatusLabel;

export function MaterialWorkspace({
  courseId,
  material,
  chapters,
  materialPoints = [],
  chapterPoints = [],
  extractingKnowledge = false,
  taskCount = 0,
  busy,
  treeOpen = true,
  focusMode = false,
  readingRuleLabel,
  onEditReadingRule,
  requestedTab,
  onConsumeIntent,
  requestedFocusPanel,
  onConsumeFocusPanel,
  requestedPage,
  onConsumePageIntent,
  onActiveTabChange,
  onToggleTree,
  onOpenTasks,
  onExtractKnowledge,
  onKnowledgeUpdated,
  onOpenChapterKps,
  taskRevision,
  onPreview,
  onListen,
  onOpenVideo,
  onEdit,
  onDelete,
  onRetry,
}: {
  courseId: number;
  material: Material;
  chapters: Chapter[];
  materialPoints?: KnowledgePointItem[];
  chapterPoints?: KnowledgePointItem[];
  extractingKnowledge?: boolean;
  taskCount?: number;
  busy: boolean;
  treeOpen?: boolean;
  focusMode?: boolean;
  readingRuleLabel?: string | null;
  onEditReadingRule?: () => void;
  requestedTab?: { tab: CoursewareTourTarget; seq: number } | null;
  onConsumeIntent?: (seq: number) => void;
  requestedFocusPanel?: { panel: FocusInspectorPanel; seq: number } | null;
  onConsumeFocusPanel?: (seq: number) => void;
  requestedPage?: { pageNo: number; seq: number } | null;
  onConsumePageIntent?: (seq: number) => void;
  onActiveTabChange?: (tab: string) => void;
  onToggleTree?: () => void;
  onOpenTasks?: () => void;
  onExtractKnowledge?: () => void;
  onKnowledgeUpdated?: () => void;
  onOpenChapterKps?: () => void;
  taskRevision?: number;
  onPreview: (m: Material) => void;
  onListen: (m: Material, pageNo?: number | null) => void;
  onOpenVideo?: (materialId: number) => void;
  onEdit: (m: Material) => void;
  onDelete: (m: Material) => void;
  onRetry?: (m: Material) => void;
}) {
  const lessonRevision = useAuthoringFlow()?.lessonResult?.seq;
  const [activeTab, setActiveTab] = useState("script");
  const [focusPanel, setFocusPanel] = useState<FocusInspectorPanel>("script");
  const [jumpTarget, setJumpTarget] = useState<{ pageNo: number; seq: number } | null>(null);
  const [unavailablePageNotice, setUnavailablePageNotice] = useState("");
  const [expandVoiceToken, setExpandVoiceToken] = useState(0);
  const [tourOpen, setTourOpen] = useState(false);

  const [slidePages, setSlidePages] = useState<NarrationPage[] | null>(null);
  const [currentPageNo, setCurrentPageNo] = useState<number | null>(null);
  const [insertedPages, setInsertedPages] = useState<InsertedPageItem[]>([]);
  const [insertedTotalPages, setInsertedTotalPages] = useState(0);
  const [insertedLoading, setInsertedLoading] = useState(false);
  const [insertedError, setInsertedError] = useState("");
  const [selectedInsertedId, setSelectedInsertedId] = useState<number | null>(null);

  const narratable = ["pdf", "presentation"].includes(material.kind);
  const readyNarratable = narratable && material.status === "ready";
  const canRetry = Boolean(
    onRetry &&
      material.status !== "missing" &&
      (material.status === "failed" || material.kind === "presentation"),
  );
  const chapterNames = material.chapter_ids
    .map((id) => chapters.find((c) => c.id === id)?.title)
    .filter((v): v is string => Boolean(v));

  const loadInsertedPages = useCallback(
    async (signal?: AbortSignal) => {
      if (!readyNarratable) {
        setInsertedPages([]);
        setInsertedTotalPages(0);
        return;
      }
      setInsertedLoading(true);
      setInsertedError("");
      try {
        const res = await materialBlocksApi.list(courseId, material.id, signal);
        if (signal?.aborted) return;
        const list = Array.isArray(res?.items) ? res.items : [];
        setInsertedPages(list);
        setInsertedTotalPages(typeof res?.total_pages === "number" ? res.total_pages : 0);
      } catch (e) {
        if (!signal?.aborted) setInsertedError(errorMessage(e));
      } finally {
        if (!signal?.aborted) setInsertedLoading(false);
      }
    },
    [courseId, material.id, readyNarratable],
  );

  useEffect(() => {
    if (!readyNarratable) return;
    const controller = new AbortController();
    void loadInsertedPages(controller.signal);
    return () => controller.abort();
  }, [loadInsertedPages, readyNarratable, lessonRevision]);

  const handleSelectTab = useCallback(
    (nextTab: string) => {
      setActiveTab(nextTab);
      onActiveTabChange?.(nextTab);
    },
    [onActiveTabChange],
  );

  const handleFocusPanelChange = useCallback(
    (nextPanel: FocusInspectorPanel) => {
      setFocusPanel(nextPanel);
      onActiveTabChange?.(nextPanel);
    },
    [onActiveTabChange],
  );

  const applyTourTarget = useCallback(
    (target: CoursewareTourTarget) => {
      if (focusMode) {
        if (target === "voice") {
          handleFocusPanelChange("script");
          setExpandVoiceToken((n) => n + 1);
          return;
        }
        handleFocusPanelChange(target === "source" ? "script" : target);
        return;
      }
      if (target === "voice") {
        handleSelectTab("script");
        setExpandVoiceToken((n) => n + 1);
        return;
      }
      handleSelectTab(target === "source" ? "script" : target);
    },
    [focusMode, handleFocusPanelChange, handleSelectTab],
  );

  useEffect(() => {
    if (!requestedTab || !readyNarratable) return;
    applyTourTarget(requestedTab.tab);
    onConsumeIntent?.(requestedTab.seq);
  }, [requestedTab, readyNarratable, applyTourTarget, onConsumeIntent]);

  useEffect(() => {
    if (!requestedFocusPanel || !readyNarratable) return;
    handleFocusPanelChange(requestedFocusPanel.panel);
    onConsumeFocusPanel?.(requestedFocusPanel.seq);
  }, [requestedFocusPanel, readyNarratable, handleFocusPanelChange, onConsumeFocusPanel]);

  useEffect(() => {
    if (!requestedPage) return;
    if (readyNarratable) {
      setUnavailablePageNotice("");
      setJumpTarget((prev) => ({ pageNo: requestedPage.pageNo, seq: (prev?.seq ?? 0) + 1 }));
      if (!focusMode) {
        setActiveTab("script");
      }
      onConsumePageIntent?.(requestedPage.seq);
      return;
    }
    setUnavailablePageNotice(
      narratable
        ? `原定位第 ${requestedPage.pageNo} 页暂不可查看（当前课件状态：${statusText(material.status)}）。`
        : `当前资料类型不支持按 PPT 页码定位（原定位第 ${requestedPage.pageNo} 页）。`,
    );
    onConsumePageIntent?.(requestedPage.seq);
  }, [requestedPage, readyNarratable, narratable, material.status, focusMode, onConsumePageIntent]);

  function jumpToSlide(pageNo: number) {
    setJumpTarget((prev) => ({ pageNo, seq: (prev?.seq ?? 0) + 1 }));
    handleSelectTab("script");
  }

  const handleOpenInsertedPage = useCallback(
    (insertedPageId: number) => {
      setSelectedInsertedId(insertedPageId);
      if (focusMode) {
        handleFocusPanelChange("inserted");
      } else {
        handleSelectTab("inserted");
      }
    },
    [focusMode, handleFocusPanelChange, handleSelectTab],
  );

  const handleOpenInsertedTab = useCallback(() => {
    if (focusMode) {
      handleFocusPanelChange("inserted");
    } else {
      handleSelectTab("inserted");
    }
  }, [focusMode, handleFocusPanelChange, handleSelectTab]);

  const insertedQuestionCount = insertedPages.reduce(
    (sum, item) => sum + (item.questions?.length ?? item.config?.question_ids?.length ?? 0),
    0,
  );

  const headerActions = (
    <div className="flex shrink-0 items-center gap-1.5">
      {onOpenTasks && (
        <Button size="xs" variant={taskCount > 0 ? "secondary" : "outline"} onClick={onOpenTasks}>
          <ListTodo /> 制作任务{taskCount > 0 ? ` ${taskCount}` : ""}
        </Button>
      )}
      {readyNarratable && (
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => onListen(material, currentPageNo)}
        >
          <Headphones /> 试听配音
        </Button>
      )}
      {onOpenVideo &&
        material.status === "ready" &&
        (readyNarratable || material.kind === "video") && (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenVideo(material.id)}
          >
            <Film /> 视频与导出
          </Button>
        )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="outline"
              aria-label="更多资料操作"
            />
          }
        >
          <MoreHorizontal /> 更多
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={busy || material.status !== "ready"}
            onClick={() => onPreview(material)}
          >
            <Eye /> 预览原件
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onEdit(material)}>
            <Pencil /> 编辑资料
          </DropdownMenuItem>
          {canRetry && (
            <DropdownMenuItem
              disabled={busy || material.status === "queued" || material.status === "processing"}
              onClick={() => onRetry?.(material)}
            >
              <RefreshCw /> 重新解析
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => onDelete(material)}>
            <Trash2 /> 删除资料
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              className="rounded-full text-muted-foreground hover:text-foreground"
              aria-label="页面使用教程"
              onClick={() => setTourOpen(true)}
            />
          }
        >
          <HelpCircle />
        </TooltipTrigger>
        <TooltipContent>此页使用教程</TooltipContent>
      </Tooltip>
    </div>
  );

  const settingsPane = (
    <div className="space-y-4 rounded-md border p-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs text-muted-foreground">资料类型</p>
          <p className="font-medium">{materialKindLabel(material.kind)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">当前状态</p>
          <div className="mt-0.5 flex items-center gap-2">
            <Badge
              variant={
                material.status === "ready"
                  ? "outline"
                  : material.status === "failed" || material.status === "missing"
                    ? "destructive"
                    : "secondary"
              }
            >
              {statusText(material.status)}
            </Badge>
            {material.error && <span className="text-xs text-destructive">{material.error}</span>}
          </div>
        </div>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">关联章节</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {chapterNames.length ? (
            chapterNames.map((name) => (
              <Badge key={name} variant="secondary">
                {name}
              </Badge>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">尚未关联任何章节</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t pt-2">
        {canRetry && (
          <Button
            variant={material.status === "failed" ? "default" : "outline"}
            size="sm"
            disabled={busy || material.status === "queued" || material.status === "processing"}
            onClick={() => onRetry?.(material)}
          >
            <RefreshCw /> 重新解析
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={busy || material.status !== "ready"}
          onClick={() => onPreview(material)}
        >
          <Eye /> 预览原件
        </Button>
        <Button variant="outline" size="sm" onClick={() => onEdit(material)}>
          <Pencil /> 编辑与替换文件
        </Button>
        <Button variant="destructive" size="sm" onClick={() => onDelete(material)}>
          <Trash2 /> 删除资料
        </Button>
      </div>
    </div>
  );

  // =========================================================================
  // NEW FOCUS MODE: SINGLE-LAYER 4-PANEL WORKSPACE (D6 + D7 + D8)
  // =========================================================================
  if (focusMode && readyNarratable) {
    return (
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3 lg:h-full lg:overflow-hidden"
        aria-label={material.title}
      >
        <NarrationWorkbench
          key={`${courseId}:${material.id}`}
          courseId={courseId}
          materialId={material.id}
          title={material.title}
          mode="focus"
          jumpTarget={jumpTarget}
          materialPoints={materialPoints}
          insertedPages={insertedPages}
          insertedSummary={{
            count: insertedPages.length,
            questionCount: insertedQuestionCount,
          }}
          onPagesLoaded={setSlidePages}
          onPageChange={setCurrentPageNo}
          expandVoiceSettingsToken={expandVoiceToken}
          onOpenKnowledgeTab={onOpenChapterKps}
          onKnowledgeUpdated={onKnowledgeUpdated}
          taskRevision={taskRevision}
          focusContext={{
            activePanel: focusPanel,
            onPanelChange: handleFocusPanelChange,
            hasChapters: material.chapter_ids.length > 0,
            readingRuleLabel,
            onEditReadingRule,
            selectedInsertedId,
            onSelectInsertedId: setSelectedInsertedId,
            onInsertedItemsChanged: setInsertedPages,
            onReloadInserted: () => loadInsertedPages(),
            canRetry,
            materialStatus: material.status,
            onPreview: () => onPreview(material),
            onListen: (pageNo) => onListen(material, pageNo ?? currentPageNo),
            onOpenVideoManager: onOpenVideo ? () => onOpenVideo(material.id) : undefined,
            onExtractKnowledge,
            onEditMaterial: () => onEdit(material),
            onRetryMaterial: onRetry ? () => onRetry(material) : undefined,
            onDeleteMaterial: () => onDelete(material),
          }}
        />
      </section>
    );
  }

  // =========================================================================
  // LEGACY MODE (focusMode={false} or non-ready material) — BACKWARD COMPATIBLE
  // =========================================================================
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3 lg:h-full lg:overflow-hidden"
      aria-label={material.title}
    >
      {(!focusMode || !readyNarratable) && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b pb-2">
          <div className="flex min-w-0 items-center gap-2">
            {!focusMode && onToggleTree && (
              <Button
                type="button"
                size="xs"
                variant={treeOpen ? "outline" : "secondary"}
                className="mr-1 shrink-0"
                aria-label={treeOpen ? "收起章节目录" : "展开章节目录"}
                title={treeOpen ? "收起左侧章节目录（快捷键 [）" : "展开左侧章节目录（快捷键 [）"}
                onClick={onToggleTree}
              >
                {treeOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                <span>{treeOpen ? "收起目录" : "展开目录"}</span>
              </Button>
            )}
            <h2 className="min-w-0 truncate text-base font-semibold" title={material.title}>
              {material.title}
            </h2>
            <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[11px]">
              {materialKindLabel(material.kind)}
            </Badge>
            <Badge
              variant={
                material.status === "failed" || material.status === "missing"
                  ? "destructive"
                  : "secondary"
              }
              className="h-5 shrink-0 px-1.5 text-[11px]"
            >
              {statusText(material.status)}
            </Badge>
          </div>
          {headerActions}
        </header>
      )}

      {readyNarratable ? (
        <Tabs
          value={activeTab}
          onValueChange={(value) => handleSelectTab(String(value))}
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden"
        >
          <div className="shrink-0">
            <TabsList variant="line" aria-label="课件工作区" className="shrink-0">
              <TabsTrigger value="script">讲义与配音</TabsTrigger>
              <TabsTrigger value="inserted">
                <span>随堂练习</span>
                {insertedPages.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="h-5 min-w-5 rounded-full px-1.5 text-[11px] font-medium tabular-nums"
                  >
                    {insertedPages.length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="knowledge">
                <span>知识点</span>
                {materialPoints.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="h-5 min-w-5 rounded-full px-1.5 text-[11px] font-medium tabular-nums"
                  >
                    {materialPoints.length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="settings">资料设置</TabsTrigger>
            </TabsList>
          </div>

          <div
            hidden={activeTab !== "script"}
            className={
              activeTab === "script"
                ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                : "hidden"
            }
          >
            <NarrationWorkbench
              key={`${courseId}:${material.id}`}
              courseId={courseId}
              materialId={material.id}
              title={material.title}
              jumpTarget={jumpTarget}
              materialPoints={materialPoints}
              insertedPages={insertedPages}
              insertedSummary={{
                count: insertedPages.length,
                questionCount: insertedQuestionCount,
              }}
              onOpenInserted={handleOpenInsertedTab}
              onOpenInsertedPage={handleOpenInsertedPage}
              onPagesLoaded={setSlidePages}
              onPageChange={setCurrentPageNo}
              expandVoiceSettingsToken={expandVoiceToken}
              onOpenKnowledgeTab={() => handleSelectTab("knowledge")}
              onKnowledgeUpdated={onKnowledgeUpdated}
              taskRevision={taskRevision}
              mode="script"
            />
          </div>

          <TabsContent
            value="inserted"
            className="min-h-0 flex-1 overflow-hidden [&:not([hidden])]:flex [&:not([hidden])]:flex-col"
          >
            <InsertedPagesPanel
              courseId={courseId}
              materialId={material.id}
              hasChapters={material.chapter_ids.length > 0}
              totalPages={slidePages !== null ? slidePages.length : insertedTotalPages}
              slidePages={slidePages ?? []}
              materialPoints={materialPoints}
              items={insertedPages}
              currentPageNo={currentPageNo}
              loading={insertedLoading}
              error={insertedError}
              selectedPageId={selectedInsertedId}
              onSelectPageId={setSelectedInsertedId}
              onItemsChanged={setInsertedPages}
              onReload={() => loadInsertedPages()}
              onJumpSlide={jumpToSlide}
            />
          </TabsContent>

          <TabsContent
            value="knowledge"
            className="min-h-0 flex-1 overflow-hidden [&:not([hidden])]:flex [&:not([hidden])]:flex-col"
          >
            <MaterialKnowledgePanel
              courseId={courseId}
              material={material}
              materialPoints={materialPoints}
              chapterPoints={chapterPoints}
              extracting={extractingKnowledge}
              onExtract={() => onExtractKnowledge?.()}
              onJumpPage={jumpToSlide}
            />
          </TabsContent>

          <TabsContent value="settings" className="min-h-0 flex-1 overflow-y-auto">
            {settingsPane}
          </TabsContent>
        </Tabs>
      ) : (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          {unavailablePageNotice && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <span>{unavailablePageNotice}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                aria-label="关闭页码提示"
                onClick={() => setUnavailablePageNotice("")}
              >
                <X /> 知道了
              </Button>
            </div>
          )}
          {material.status === "missing" ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              资料源文件缺失，暂不可用；请点击「编辑与替换文件」重新上传。
            </p>
          ) : narratable ? (
            <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
              {material.status === "failed"
                ? "资料转换失败，请检查错误或重新上传后再进行讲义与配音制作。"
                : "资料正在转换处理中，就绪后将开放讲义与配音工作区。"}
            </p>
          ) : null}
          {settingsPane}
        </div>
      )}

      <CoursewareTourDialog
        open={tourOpen}
        onOpenChange={setTourOpen}
        onNavigateStep={readyNarratable ? applyTourTarget : undefined}
      />
    </section>
  );
}
