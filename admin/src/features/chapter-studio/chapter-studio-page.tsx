import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardCheck,
  ClipboardList,
  Code2,
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderOpen,
  GripVertical,
  Headphones,
  Link2,
  ListChecks,
  ListTodo,
  Map as MapIcon,
  MoreHorizontal,
  Network,
  PanelLeftOpen,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { lazyRoute } from "@/components/route-error-boundary";
import { SelectField } from "@/components/select-field";
import { GraphSkeleton, WorkspaceSkeleton } from "@/components/skeletons";
import { DeleteSelection, useTableDelete } from "@/components/table-delete";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button, ButtonLink } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { MaterialOptions } from "@/features/activities/chapter-materials";
import {
  ChapterThresholdBar,
  isStarCoursewareKind,
} from "@/features/activities/chapter-progression-card";
import {
  formatActivityConciseMeta,
  SortableActivities,
} from "@/features/activities/sortable-activities";
import { useActivityEditor } from "@/features/activities/use-editor";
import type { TaskSnapshot } from "@/features/content-workspace/task-presentation";
import { useTaskCommands } from "@/features/content-workspace/task-queue";
import { useGraphData } from "@/features/content-workspace/use-graph-data";
import type { CoursewareTourTarget } from "@/features/courseware/courseware-tour";
import type { MaterialPreview } from "@/features/materials/types";
import { useMaterialEditor } from "@/features/materials/use-editor";
import { THEME_MAP } from "../../../../shared/world/chapterMap/themes";
import { api, errorMessage, scoped } from "@/lib/api";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import {
  courseStudioApi,
  useCourseStudioJobs,
  type CourseStudioJob,
  type KnowledgeOverview,
} from "@/lib/course-studio-api";
import { materialKindLabel, materialStatusLabel } from "@/lib/material-kind";
import { formatTimestamp } from "@/lib/time";
import { openTownPreview } from "@/lib/town-preview";
import type {
  Activity,
  Chapter,
  ChapterMaterialTask,
  Classroom,
  Course,
  Material,
  MaterialTaskRole,
  QuestionCandidate,
  ReadingTaskRule,
} from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import { ChapterNavRail } from "./chapter-nav-rail";
import {
  computeChapterPrepSummary,
  type PrepActionKind,
} from "./chapter-prep-summary";
import "@/features/activities/workspace.css";

const KnowledgeGraph = lazyRoute(() =>
  import("@/features/content-workspace/knowledge-graph").then((m) => ({
    default: m.KnowledgeGraph,
  })),
);
const VideosPage = lazyRoute(() =>
  import("@/features/videos/videos-page").then((m) => ({
    default: m.VideosPage,
  })),
);
const MaterialWorkspace = lazyRoute(() =>
  import("@/features/courseware/material-workspace").then((m) => ({
    default: m.MaterialWorkspace,
  })),
);
const ChapterKpsView = lazyRoute(() =>
  import("./chapter-kps-view").then((m) => ({
    default: m.ChapterKpsView,
  })),
);
const ActivityDialog = lazyRoute(() =>
  import("@/features/activities/editor-dialog").then((m) => ({
    default: m.ActivityDialog,
  })),
);
const MaterialDialog = lazyRoute(() =>
  import("@/features/materials/editor-dialog").then((m) => ({
    default: m.MaterialDialog,
  })),
);
const MaterialViewer = lazyRoute(() =>
  import("@/features/materials/material-viewer").then((m) => ({
    default: m.MaterialViewer,
  })),
);
const NarrationPlayer = lazyRoute(() =>
  import("@/features/materials/narration/player").then((m) => ({
    default: m.NarrationPlayer,
  })),
);
const ChapterMapDialog = lazyRoute(() =>
  import("@/features/courseware/chapter-map-dialog").then((m) => ({
    default: m.ChapterMapDialog,
  })),
);
const MaterialTasksDialog = lazyRoute(() =>
  import("@/features/courseware/material-tasks-dialog").then((m) => ({
    default: m.MaterialTasksDialog,
  })),
);
const CurriculumDialog = lazyRoute(() =>
  import("@/features/content-workspace/curriculum-dialog").then((m) => ({
    default: m.CurriculumDialog,
  })),
);
const ContentDeleteDialog = lazyRoute(() =>
  import("@/components/content-delete-dialog").then((m) => ({
    default: m.ContentDeleteDialog,
  })),
);

function chapterMapSummaryLabel(
  chapter: Pick<Chapter, "order_index" | "map_mode" | "map_config"> | null | undefined,
): string {
  if (!chapter) return "章节地图";
  if (chapter.map_mode === "fixed_hub" || (!chapter.map_mode && chapter.order_index === 1)) {
    return "固定主镇";
  }
  if (chapter.map_config?.theme) {
    return THEME_MAP[chapter.map_config.theme]?.name ?? "动态地图";
  }
  return "动态地图";
}

export type ChapterStudioView = "chapter" | "graph" | "videos" | "unassigned" | "kps";

export interface ChapterStudioPageProps {
  courseId: number;
  routeSearch?: string;
  classrooms?: Classroom[];
  defaultClassroomId?: number | null;
  initialView?: ChapterStudioView;
  initialReview?: { materialId?: number };
  onViewChange?: (view: ChapterStudioView, extra?: Record<string, string>) => void;
  onOpenRelease?: (chapterId: number) => void;
  onOpenAssessments?: (extra?: Record<string, string>) => void;
  onOpenInbox?: (tab?: "review" | "jobs") => void;
}

type MaterialsPayload = Material[] | { items: Material[]; total: number; page: number };

interface ParsedStudioRoute {
  materialId: number | null;
  pageNo: number | null;
  tab: CoursewareTourTarget | null;
  chapterId: number | null;
  view: ChapterStudioView | null;
}

function parseStudioRouteParams(search: string): ParsedStudioRoute {
  const params = new URLSearchParams(search);
  const rawMaterial = Number(params.get("material"));
  const rawPage = Number(params.get("page"));
  const rawChapter = Number(params.get("chapter"));
  const rawTab = params.get("tab");
  const rawView = params.get("view");
  const tab: CoursewareTourTarget | null =
    rawTab === "source" || rawTab === "script" || rawTab === "voice" || rawTab === "inserted"
      ? rawTab
      : null;
  const view: ChapterStudioView | null =
    rawView === "chapter" ||
    rawView === "graph" ||
    rawView === "videos" ||
    rawView === "unassigned" ||
    rawView === "kps"
      ? rawView
      : null;
  return {
    materialId: Number.isSafeInteger(rawMaterial) && rawMaterial > 0 ? rawMaterial : null,
    pageNo: Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : null,
    tab,
    chapterId: Number.isSafeInteger(rawChapter) && rawChapter > 0 ? rawChapter : null,
    view,
  };
}

function formatReadingRuleConcise(rule: ReadingTaskRule): string {
  const parts: string[] = [];
  if (rule.scope === "range" && rule.start_page && rule.end_page) {
    parts.push(`第 ${rule.start_page}–${rule.end_page} 页`);
  } else if (rule.scope === "count" && rule.count) {
    parts.push(`任意 ${rule.count} 页`);
  } else if (rule.scope === "all" || !rule.minimum_seconds) {
    parts.push("读完整份");
  }
  if (rule.minimum_seconds) {
    parts.push(`阅读 ${rule.minimum_seconds} 秒`);
  }
  return parts.join(" · ") || "读完整份";
}

function inlineQuestionCountOf(task: ChapterMaterialTask): number {
  const count = task.inline_question_count ?? task.inline_exercise_count;
  if (typeof count === "number" && count > 0) return count;
  return task.has_inline_exercises ? 1 : 0;
}

function AttachExistingMaterialDialog({
  chapter,
  materials,
  existingCount,
  onClose,
  onAttached,
}: {
  chapter: Chapter;
  materials: Material[];
  existingCount: number;
  onClose: () => void;
  onAttached: () => void;
}) {
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choices = useMemo(
    () => materials.filter((material) => !material.chapter_ids.includes(chapter.id)),
    [materials, chapter.id],
  );

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!choice || busy) return;
    const target = choices.find((m) => String(m.id) === choice);
    const taskRole: MaterialTaskRole =
      target && isStarCoursewareKind(target.kind) ? "optional" : "reference";
    setBusy(true);
    setError("");
    try {
      await api.put(`/teacher/chapters/${chapter.id}/material-tasks/${choice}`, {
        task_role: taskRole,
        rule: {},
        order_index: existingCount + 1,
      });
      toast.add({
        title: target ? `已将「${target.title}」关联到本章` : "已关联资料到本章",
        type: "success",
      });
      onAttached();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>关联已有资料</DialogTitle>
          <DialogDescription>{chapter.title}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
          <ErrorNotice message={error} />
          {choices.length > 0 ? (
            <SelectField
              aria-label="选择已有课程资料"
              value={choice}
              onValueChange={setChoice}
              disabled={busy}
            >
              <option value="">选择已有资料</option>
              {choices.map((material) => (
                <option key={material.id} value={material.id}>
                  {material.title}（{materialKindLabel(material.kind)}）
                </option>
              ))}
            </SelectField>
          ) : (
            <p className="text-sm text-muted-foreground">当前没有尚未关联到本章的课程资料。</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              <X /> 取消
            </Button>
            <Button type="submit" disabled={!choice || busy}>
              <Link2 /> {busy ? "关联中…" : "确认关联"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface MergedDeckRow {
  task: ChapterMaterialTask;
  material: Material | null;
}

function SortableDeckRow({
  entry,
  busy,
  sortable,
  onOpenDeck,
  onOpenInserted,
  onEditRule,
  onChangeRole,
  onPreview,
  onListen,
  onEditMaterial,
  onRetryMaterial,
  onDeleteMaterial,
}: {
  entry: MergedDeckRow;
  busy: boolean;
  sortable: boolean;
  onOpenDeck: (material: Material) => void;
  onOpenInserted: (material: Material) => void;
  onEditRule: (task: ChapterMaterialTask) => void;
  onChangeRole: (task: ChapterMaterialTask, role: "required" | "optional") => void;
  onPreview: (material: Material) => void;
  onListen: (material: Material) => void;
  onEditMaterial: (material: Material) => void;
  onRetryMaterial: (material: Material) => void;
  onDeleteMaterial: (material: Material) => void;
}) {
  const { task, material } = entry;
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.material_id, disabled: busy || !sortable });

  const isRequired = task.task_role === "required";
  const isPpt = task.kind.trim().toLowerCase() === "presentation";
  const inlineCount = inlineQuestionCountOf(task);
  const status = material?.status ?? "ready";
  const isReady = status === "ready";
  const canRetry = Boolean(
    material &&
      status !== "missing" &&
      (status === "failed" || material.kind === "presentation"),
  );

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-dragging={isDragging || undefined}
      className="flex flex-wrap items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/40 data-[dragging]:relative data-[dragging]:z-10 data-[dragging]:bg-accent data-[dragging]:shadow-sm"
    >
      {sortable ? (
        <Button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          type="button"
          size="icon-xs"
          variant="ghost"
          className="shrink-0 touch-none cursor-grab text-muted-foreground active:cursor-grabbing"
          disabled={busy}
          aria-label={`拖动排序：${task.title}`}
        >
          <GripVertical />
        </Button>
      ) : (
        <span className="w-1 shrink-0" aria-hidden="true" />
      )}

      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        {isPpt ? (
          <Presentation className="size-4" aria-hidden="true" />
        ) : (
          <FileText className="size-4" aria-hidden="true" />
        )}
      </span>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {material ? (
            <button
              type="button"
              onClick={() => onOpenDeck(material)}
              title={task.title}
              className="min-w-0 truncate text-left text-sm font-medium text-foreground transition-colors hover:text-primary hover:underline"
            >
              {task.title}
            </button>
          ) : (
            <span className="truncate text-sm font-medium">{task.title}</span>
          )}
          <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
            {materialKindLabel(task.kind)}
          </Badge>
          {status !== "ready" && (
            <Badge
              variant={status === "failed" || status === "missing" ? "destructive" : "secondary"}
              className="h-4.5 px-1.5 text-[10px]"
            >
              {materialStatusLabel(status)}
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <button
            type="button"
            disabled={busy}
            onClick={() => onEditRule(task)}
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
            title="点击修改阅读要求"
          >
            <SlidersHorizontal className="size-3" aria-hidden="true" />
            <span>{formatReadingRuleConcise(task.rule)}</span>
          </button>
          <span aria-hidden="true" className="text-border">·</span>
          {material && isReady ? (
            <button
              type="button"
              onClick={() => onOpenInserted(material)}
              className={cn(
                "inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-muted",
                inlineCount > 0 ? "font-medium text-emerald-700 dark:text-emerald-400" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {inlineCount > 0 ? `随堂 ${inlineCount} 题` : "无随堂"}
            </button>
          ) : (
            <span>{inlineCount > 0 ? `随堂 ${inlineCount} 题` : "无随堂"}</span>
          )}
        </div>
      </div>

      {/* Role toggle */}
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={busy}
          render={
            <Button
              type="button"
              size="xs"
              variant={isRequired ? "outline" : "ghost"}
              aria-label={`${task.title}任务角色：${isRequired ? "必做" : "选做"}，点击修改`}
            />
          }
        >
          <span>{isRequired ? "必做" : "选做"}</span>
          <ChevronDown className="size-3 opacity-70" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-28">
          <DropdownMenuRadioGroup
            value={isRequired ? "required" : "optional"}
            onValueChange={(value) => {
              if (value === "required" || value === "optional") {
                onChangeRole(task, value);
              }
            }}
          >
            <DropdownMenuRadioItem value="required" closeOnClick>
              必做
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="optional" closeOnClick>
              选做
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Primary edit action + overflow */}
      <div className="flex shrink-0 items-center gap-1">
        {material && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onOpenDeck(material)}
          >
            <Pencil /> 精编课件
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={busy}
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={`更多操作：${task.title}`}
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onClick={() => onEditRule(task)}>
              <SlidersHorizontal /> 阅读要求
            </DropdownMenuItem>
            {material && isReady && (
              <DropdownMenuItem onClick={() => onOpenInserted(material)}>
                <ListChecks /> 随堂练习
              </DropdownMenuItem>
            )}
            {material && isReady && (
              <DropdownMenuItem onClick={() => onListen(material)}>
                <Headphones /> 试听配音
              </DropdownMenuItem>
            )}
            {material && isReady && (
              <DropdownMenuItem onClick={() => onPreview(material)}>
                <Eye /> 预览原件
              </DropdownMenuItem>
            )}
            {material && (
              <DropdownMenuItem onClick={() => onEditMaterial(material)}>
                <Pencil /> 编辑资料
              </DropdownMenuItem>
            )}
            {material && canRetry && (
              <DropdownMenuItem
                disabled={status === "queued" || status === "processing"}
                onClick={() => onRetryMaterial(material)}
              >
                <RefreshCw /> 重新解析
              </DropdownMenuItem>
            )}
            {material && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onDeleteMaterial(material)}
                >
                  <Trash2 /> 删除资料
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function ChapterDecksSortableList({
  courseId,
  chapterId,
  allTasks,
  materialsById,
  chapterMaterials,
  onReload,
  onOpenDeck,
  onOpenInserted,
  onPreview,
  onListen,
  onEditMaterial,
  onRetryMaterial,
  onDeleteMaterial,
}: {
  courseId: number;
  chapterId: number;
  allTasks: ChapterMaterialTask[];
  materialsById: Map<number, Material>;
  chapterMaterials: Material[];
  onReload: () => void;
  onOpenDeck: (material: Material) => void;
  onOpenInserted: (material: Material) => void;
  onPreview: (material: Material) => void;
  onListen: (material: Material) => void;
  onEditMaterial: (material: Material) => void;
  onRetryMaterial: (material: Material) => void;
  onDeleteMaterial: (material: Material) => void;
}) {
  const [editingRule, setEditingRule] = useState<ChapterMaterialTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    original: ChapterMaterialTask[];
    ordered: ChapterMaterialTask[];
  } | null>(null);

  const visibleTasks = pending?.original === allTasks ? pending.ordered : allTasks;

  const deckEntries = useMemo<MergedDeckRow[]>(() => {
    const fromTasks = visibleTasks
      .filter((row) => isStarCoursewareKind(row.kind))
      .map((row) => ({
        task: row,
        material: materialsById.get(row.material_id) ?? null,
      }));
    const seenIds = new Set(fromTasks.map((entry) => entry.task.material_id));
    for (const mat of chapterMaterials) {
      if (!isStarCoursewareKind(mat.kind) || seenIds.has(mat.id)) continue;
      fromTasks.push({
        task: {
          material_id: mat.id,
          title: mat.title,
          kind: mat.kind,
          task_role: "optional",
          rule: {},
          order_index: fromTasks.length + 1,
        },
        material: mat,
      });
    }
    return fromTasks;
  }, [visibleTasks, materialsById, chapterMaterials]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function saveTask(item: Pick<ChapterMaterialTask, "material_id" | "task_role" | "rule">) {
    await api.put(`/teacher/chapters/${chapterId}/material-tasks/${item.material_id}`, {
      task_role: item.task_role,
      rule: item.rule,
    });
    onReload();
  }

  async function handleRoleChange(
    task: ChapterMaterialTask,
    role: Exclude<MaterialTaskRole, "reference">,
  ) {
    if (task.task_role === role || busy) return;
    setBusy(true);
    setError("");
    try {
      await saveTask({ material_id: task.material_id, task_role: role, rule: task.rule });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function handleReorder({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id || busy) return;
    const starTasks = visibleTasks.filter((row) => isStarCoursewareKind(row.kind));
    const from = starTasks.findIndex((row) => row.material_id === active.id);
    const to = starTasks.findIndex((row) => row.material_id === over.id);
    if (from < 0 || to < 0) return;
    const reorderedDecks = arrayMove(starTasks, from, to);
    let cursor = 0;
    const orderedAll = visibleTasks.map((row) =>
      isStarCoursewareKind(row.kind) ? reorderedDecks[cursor++] : row,
    );
    setPending({ original: allTasks, ordered: orderedAll });
    setBusy(true);
    setError("");
    try {
      await api.put(scoped(`/teacher/chapters/${chapterId}/material-tasks/order`, courseId), {
        previous: visibleTasks.map((row) => row.material_id),
        ordered: orderedAll.map((row) => row.material_id),
      });
    } catch (cause) {
      setPending(null);
      setError(errorMessage(cause));
    } finally {
      onReload();
      setBusy(false);
    }
  }

  if (deckEntries.length === 0) return null;

  return (
    <>
      <ErrorNotice message={error} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={(e) => void handleReorder(e)}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "按空格键拾取课件，上下方向键移动，再按空格键放下，或按 Esc 取消。",
          },
        }}
      >
        <SortableContext
          items={deckEntries.map((entry) => entry.task.material_id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="divide-y rounded-lg border">
            {deckEntries.map((entry) => (
              <SortableDeckRow
                key={entry.task.material_id}
                entry={entry}
                busy={busy}
                sortable={deckEntries.length > 1 && allTasks.length > 1}
                onOpenDeck={onOpenDeck}
                onOpenInserted={onOpenInserted}
                onEditRule={setEditingRule}
                onChangeRole={(task, role) => void handleRoleChange(task, role)}
                onPreview={onPreview}
                onListen={onListen}
                onEditMaterial={onEditMaterial}
                onRetryMaterial={onRetryMaterial}
                onDeleteMaterial={onDeleteMaterial}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      {editingRule && (
        <MaterialOptions
          item={editingRule}
          onSave={saveTask}
          onClose={() => setEditingRule(null)}
        />
      )}
    </>
  );
}

function UnassignedMaterialsView({
  materials,
  chapters,
  onAssignToChapter,
  onOpenDeck,
  onPreview,
  onEdit,
  onDelete,
  onUpload,
}: {
  materials: Material[];
  chapters: Chapter[];
  onAssignToChapter: (material: Material, chapterId: number) => Promise<void>;
  onOpenDeck: (material: Material) => void;
  onPreview: (material: Material) => void;
  onEdit: (material: Material) => void;
  onDelete: (material: Material) => void;
  onUpload: () => void;
}) {
  const [assigningId, setAssigningId] = useState<number | null>(null);

  async function assign(mat: Material, rawChapterId: string) {
    const chId = Number(rawChapterId);
    if (!Number.isSafeInteger(chId) || chId <= 0 || assigningId !== null) return;
    setAssigningId(mat.id);
    try {
      await onAssignToChapter(mat, chId);
    } finally {
      setAssigningId(null);
    }
  }

  return (
    <section
      aria-label="未归类资料"
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pb-8 [scrollbar-width:thin]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <FolderOpen className="size-4 text-muted-foreground" aria-hidden="true" />
          <h2 className="text-base font-semibold">未归类资料</h2>
          <Badge variant={materials.length > 0 ? "warning" : "secondary"} className="tabular-nums">
            {materials.length} 份
          </Badge>
        </div>
        <Button type="button" size="sm" onClick={onUpload}>
          <Upload /> 上传资料
        </Button>
      </header>

      {materials.length === 0 ? (
        <Card>
          <CardContent className="py-10">
            <Empty
              title="所有资料均已归入章节"
              description="上传新资料时若未指定章节，会暂时存放在这里方便统一分配。"
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {materials.map((mat) => {
            const isDeck = isStarCoursewareKind(mat.kind);
            const isPpt = mat.kind.trim().toLowerCase() === "presentation";
            const isVideo = mat.kind.trim().toLowerCase() === "video";
            const busy = assigningId === mat.id;
            return (
              <Card key={mat.id} size="sm">
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                      {isPpt ? (
                        <Presentation className="size-4" aria-hidden="true" />
                      ) : isVideo ? (
                        <Film className="size-4" aria-hidden="true" />
                      ) : (
                        <FileText className="size-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{mat.title}</span>
                        <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
                          {materialKindLabel(mat.kind)}
                        </Badge>
                        {mat.status !== "ready" && (
                          <Badge
                            variant={
                              mat.status === "failed" || mat.status === "missing"
                                ? "destructive"
                                : "secondary"
                            }
                            className="h-4.5 px-1.5 text-[10px]"
                          >
                            {materialStatusLabel(mat.status)}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <SelectField
                      aria-label={`将「${mat.title}」归入章节`}
                      value=""
                      disabled={busy || chapters.length === 0}
                      onValueChange={(value) => void assign(mat, value)}
                      className="h-7 w-44 text-xs"
                    >
                      <option value="">
                        {busy
                          ? "归类中…"
                          : chapters.length === 0
                            ? "请先新建章节"
                            : "归入到指定章节…"}
                      </option>
                      {chapters.map((ch, idx) => (
                        <option key={ch.id} value={ch.id}>
                          第 {ch.order_index ?? idx + 1} 章 · {ch.title}
                        </option>
                      ))}
                    </SelectField>
                    {isDeck && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => onOpenDeck(mat)}
                      >
                        <BookOpen /> 精编
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={mat.status !== "ready"}
                      onClick={() => onPreview(mat)}
                    >
                      <Eye /> 预览
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`编辑${mat.title}`}
                      onClick={() => onEdit(mat)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`删除${mat.title}`}
                      onClick={() => onDelete(mat)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function ChapterStudioPage(props: ChapterStudioPageProps) {
  return <ChapterStudioInner key={props.courseId} {...props} />;
}

function ChapterStudioInner({
  courseId,
  routeSearch,
  classrooms,
  defaultClassroomId,
  initialView,
  initialReview,
  onViewChange,
  onOpenRelease,
  onOpenAssessments,
  onOpenInbox,
}: ChapterStudioPageProps) {
  const initialSearch = routeSearch ?? location.search;
  const initialParsed = useMemo(() => parseStudioRouteParams(initialSearch), [initialSearch]);

  const [urlSearch, setUrlSearch] = useState(initialSearch);
  const [view, setView] = useState<ChapterStudioView>(
    () => initialView ?? initialParsed.view ?? "chapter",
  );
  const [railOpen, setRailOpen] = useState(true);
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(
    () => initialParsed.chapterId,
  );
  const [selectedMaterialId, setSelectedMaterialId] = useState<number | null>(null);
  const [returnTarget, setReturnTarget] = useState<{
    view: ChapterStudioView;
    chapterId: number | null;
  }>({ view: "chapter", chapterId: initialParsed.chapterId });

  const [requestedTab, setRequestedTab] = useState<{
    tab: CoursewareTourTarget;
    seq: number;
  } | null>(null);
  const [requestedPage, setRequestedPage] = useState<{
    pageNo: number;
    seq: number;
  } | null>(null);
  const [missingMaterialNotice, setMissingMaterialNotice] = useState<{
    materialId: number;
    pageNo: number | null;
  } | null>(null);

  const [prepOpen, setPrepOpen] = useState(true);
  const [chapterDialog, setChapterDialog] = useState<{
    open: boolean;
    editing: Chapter | null;
  }>({ open: false, editing: null });
  const [deletingChapter, setDeletingChapter] = useState<Chapter | null>(null);
  const [attachChapter, setAttachChapter] = useState<Chapter | null>(null);
  const [mapChapter, setMapChapter] = useState<Chapter | null>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [previewData, setPreviewData] = useState<MaterialPreview | null>(null);
  const [listening, setListening] = useState<Material | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [enteringTown, setEnteringTown] = useState(false);
  const [togglingActivityId, setTogglingActivityId] = useState<string | null>(null);
  const [extractBusy, setExtractBusy] = useState(false);
  const [pendingDrop, setPendingDrop] = useState<{
    chapterId: number;
    files: File[];
  } | null>(null);

  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const appliedDeepLinkRef = useRef<string | null>(null);
  const thresholdCardRef = useRef<HTMLDivElement | null>(null);

  // Sync external routeSearch / initialView updates
  useEffect(() => {
    if (routeSearch !== undefined) {
      setUrlSearch(routeSearch);
    }
  }, [routeSearch]);

  useEffect(() => {
    if (initialView) {
      setView(initialView);
      if (initialView !== "chapter") {
        setSelectedMaterialId(null);
      }
    }
  }, [initialView]);

  useEffect(() => {
    const onPopState = () => {
      appliedDeepLinkRef.current = null;
      setUrlSearch(location.search);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Core data resources
  const course = useResource<Course>(scoped("/teacher/catalog", courseId));
  const matResource = useResource<MaterialsPayload>(scoped("/teacher/materials", courseId));
  const knowledge = useResource<KnowledgeOverview>(
    `/teacher/courses/${courseId}/course-studio/knowledge`,
  );

  // Background material conversion polling (non-flashing snapshot pattern)
  const [polledMaterialsSnapshot, setPolledMaterialsSnapshot] = useState<{
    base: MaterialsPayload | null;
    data: MaterialsPayload;
  } | null>(null);
  const materialsReloadGenRef = useRef(0);
  const prevMatDataRef = useRef(matResource.data);
  const matResourceDataRef = useRef(matResource.data);
  matResourceDataRef.current = matResource.data;

  if (prevMatDataRef.current !== matResource.data) {
    prevMatDataRef.current = matResource.data;
    materialsReloadGenRef.current += 1;
    if (polledMaterialsSnapshot !== null) {
      setPolledMaterialsSnapshot(null);
    }
  }

  const effectiveMaterialsPayload =
    polledMaterialsSnapshot && polledMaterialsSnapshot.base === matResource.data
      ? polledMaterialsSnapshot.data
      : matResource.data;

  const materials: Material[] = useMemo(() => {
    const raw = Array.isArray(effectiveMaterialsPayload)
      ? effectiveMaterialsPayload
      : (effectiveMaterialsPayload?.items ?? []);
    return raw.map((m) => ({
      ...m,
      kind: typeof m.kind === "string" ? m.kind : "",
      chapter_ids: Array.isArray(m.chapter_ids) ? m.chapter_ids : [],
    }));
  }, [effectiveMaterialsPayload]);
  const materialsById = useMemo(
    () => new Map(materials.map((m) => [m.id, m])),
    [materials],
  );

  const reloadMatResource = matResource.reload;
  const reloadCourse = course.reload;
  const reloadKnowledge = knowledge.reload;

  const reloadMaterials = useCallback(() => {
    materialsReloadGenRef.current += 1;
    setPolledMaterialsSnapshot(null);
    reloadMatResource();
  }, [reloadMatResource]);

  const hasConvertingMaterials = useMemo(
    () => materials.some((m) => m.status === "queued" || m.status === "processing"),
    [materials],
  );

  useVisibilityPoll(
    async (signal) => {
      const gen = materialsReloadGenRef.current;
      const base = matResourceDataRef.current;
      const next = await api.get<MaterialsPayload>(
        scoped("/teacher/materials", courseId),
        signal,
      );
      if (signal.aborted || materialsReloadGenRef.current !== gen) return;
      setPolledMaterialsSnapshot({ base, data: next });
    },
    {
      enabled: hasConvertingMaterials,
      intervalMs: 2500,
      immediate: false,
      scopeKey: courseId,
    },
  );

  // Studio & pipeline background tasks
  const [taskRev, setTaskRev] = useState(0);
  const taskList = useGraphData<TaskSnapshot[]>(
    scoped("/teacher/course-graph/tasks", courseId),
    taskRev,
    4000,
  );
  const refreshTasks = useCallback(() => setTaskRev((n) => n + 1), []);
  const taskCommands = useTaskCommands(courseId, refreshTasks);
  const taskJobs = useMemo(
    () => (Array.isArray(taskList?.data) ? taskList.data : []),
    [taskList?.data],
  );

  const activePipelineKeys = useRef<Set<string>>(new Set());
  useEffect(() => {
    const current = new Set(
      taskJobs
        .filter((job) => job.kind === "pipeline" && (job.running || job.queued))
        .map((job) => `${job.material_id}:${job.started_at ?? ""}`),
    );
    let finishedAny = false;
    for (const prevKey of activePipelineKeys.current) {
      if (!current.has(prevKey)) {
        finishedAny = true;
        break;
      }
    }
    activePipelineKeys.current = current;
    if (finishedAny) reloadKnowledge();
  }, [taskJobs, reloadKnowledge]);

  const handleStudioJobDone = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind === "knowledge_extract") {
        reloadKnowledge();
        const created = typeof job.result?.created === "number" ? job.result.created : null;
        const updated = typeof job.result?.updated === "number" ? job.result.updated : 0;
        toast.add({
          title:
            created !== null
              ? `知识点已更新（新增 ${created} 个${updated > 0 ? `，更新 ${updated} 个` : ""}）`
              : "知识点抽取完成",
          type: "success",
        });
      }
    },
    [reloadKnowledge],
  );
  const handleStudioJobFailed = useCallback((job: CourseStudioJob) => {
    if (job.kind === "knowledge_extract" && job.status !== "cancelled") {
      toast.add({
        title: "知识点抽取失败",
        description: job.error || "请检查 AI 模型配置后重试",
        type: "error",
      });
    }
  }, []);
  const studioJobs = useCourseStudioJobs(courseId, handleStudioJobDone, handleStudioJobFailed);

  // Active classrooms & releases across all active classrooms
  const activeClassrooms = useMemo(
    () =>
      (classrooms ?? []).filter(
        (room) => room.status !== "archived" && room.status !== "deleted",
      ),
    [classrooms],
  );
  const activeClassroomsKey = activeClassrooms.map((c) => c.id).join(",");

  const [refClassroomId, setRefClassroomId] = useState<number | null>(() => {
    if (
      defaultClassroomId != null &&
      activeClassrooms.some((c) => c.id === defaultClassroomId)
    ) {
      return defaultClassroomId;
    }
    return activeClassrooms[0]?.id ?? null;
  });

  useEffect(() => {
    if (
      refClassroomId != null &&
      activeClassrooms.some((c) => c.id === refClassroomId)
    ) {
      return;
    }
    if (
      defaultClassroomId != null &&
      activeClassrooms.some((c) => c.id === defaultClassroomId)
    ) {
      setRefClassroomId(defaultClassroomId);
    } else {
      setRefClassroomId(activeClassrooms[0]?.id ?? null);
    }
  }, [activeClassrooms, defaultClassroomId, refClassroomId]);

  const [releasesByClassroom, setReleasesByClassroom] = useState<
    Map<number, ChapterRelease[]>
  >(() => new Map());
  const [releasesLoaded, setReleasesLoaded] = useState(false);

  useEffect(() => {
    const roomIds = activeClassroomsKey
      ? activeClassroomsKey
          .split(",")
          .map((s) => Number(s))
          .filter((n) => Number.isFinite(n) && n > 0)
      : [];
    if (roomIds.length === 0) {
      setReleasesByClassroom(new Map());
      setReleasesLoaded(true);
      return;
    }
    const controller = new AbortController();
    setReleasesLoaded(false);
    void Promise.allSettled(
      roomIds.map(async (roomId) => {
        const list = await api.get<ChapterRelease[]>(
          `/teacher/classrooms/${roomId}/releases`,
          controller.signal,
        );
        return [roomId, Array.isArray(list) ? list : []] as const;
      }),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const next = new Map<number, ChapterRelease[]>();
      for (const res of results) {
        if (res.status === "fulfilled") {
          next.set(res.value[0], res.value[1]);
        }
      }
      setReleasesByClassroom(next);
      setReleasesLoaded(true);
    });
    return () => controller.abort();
  }, [activeClassroomsKey]);

  const refClassroom =
    activeClassrooms.find((c) => c.id === refClassroomId) ?? activeClassrooms[0] ?? null;
  const refReleaseByChapter = useMemo(() => {
    if (!refClassroom || !releasesLoaded) return null;
    const list = releasesByClassroom.get(refClassroom.id);
    if (!list) return null;
    return new Map(list.map((rel) => [rel.chapter_id, rel]));
  }, [refClassroom, releasesByClassroom, releasesLoaded]);

  // Derived chapters, materials, knowledge
  const chapters = useMemo(() => course.data?.chapters ?? [], [course.data?.chapters]);
  const activeChapter = useMemo(
    () => chapters.find((c) => c.id === selectedChapterId) ?? chapters[0] ?? null,
    [chapters, selectedChapterId],
  );
  const activeChapterNumber = activeChapter
    ? (activeChapter.order_index ?? chapters.indexOf(activeChapter) + 1)
    : 1;

  const activeMaterial = useMemo(
    () => materials.find((m) => m.id === selectedMaterialId) ?? null,
    [materials, selectedMaterialId],
  );

  const materialTasks = useResource<{ items: ChapterMaterialTask[] }>(
    activeChapter ? scoped(`/teacher/chapters/${activeChapter.id}/material-tasks`, courseId) : null,
  );
  const reloadMaterialTasks = materialTasks.reload;

  const reloadAll = useCallback(() => {
    reloadCourse();
    reloadMaterials();
    reloadKnowledge();
    reloadMaterialTasks();
  }, [reloadCourse, reloadMaterials, reloadKnowledge, reloadMaterialTasks]);

  // Material editor & delete handlers
  const materialEditor = useMaterialEditor(courseId, reloadAll);
  const deletingMaterialIds = useRef<Set<number>>(new Set());
  const materialDelete = useTableDelete<Material>(
    (m) => scoped(`/teacher/materials/${m.id}`, courseId),
    () => {
      setSelectedMaterialId((curr) =>
        curr !== null && deletingMaterialIds.current.has(curr) ? null : curr,
      );
      deletingMaterialIds.current.clear();
      reloadAll();
    },
    { courseId, kind: () => "material" },
  );

  function askDeleteMaterial(m: Material) {
    deletingMaterialIds.current = new Set([m.id]);
    materialDelete.ask([m]);
  }

  // Apply dropped files to MaterialDialog after edit(null) settles
  useEffect(() => {
    if (!pendingDrop || !materialEditor.open || materialEditor.editing !== null) return;
    materialEditor.setChapterIds([pendingDrop.chapterId]);
    materialEditor.selectFiles(pendingDrop.files);
    setPendingDrop(null);
  }, [pendingDrop, materialEditor]);

  function openUploadDialog(chapterId?: number) {
    materialEditor.edit(null);
    if (chapterId) {
      materialEditor.setChapterIds([chapterId]);
    }
  }

  function handleDropFilesToChapter(chapter: Chapter, files: File[]) {
    materialEditor.edit(null);
    materialEditor.setChapterIds([chapter.id]);
    setPendingDrop({ chapterId: chapter.id, files });
  }

  // Activity editor & deletion
  const activityEditor = useActivityEditor(
    courseId,
    reloadCourse,
    course.data,
    activeChapter?.id ?? 0,
  );
  const questionCandidates = useResource<QuestionCandidate[]>(
    activityEditor.open && activeChapter
      ? scoped(`/teacher/chapters/${activeChapter.id}/question-candidates`, courseId)
      : null,
  );
  const activityDelete = useTableDelete<Activity>(
    (a) => scoped(`/teacher/activities/${encodeURIComponent(a.id)}`, courseId),
    reloadCourse,
    { courseId, kind: () => "activity" },
  );

  const eligibleBeforeConflict = useMemo(
    () =>
      (questionCandidates.data ?? []).filter(
        (q) =>
          q.status === "ready" &&
          (activityEditor.kind === "assessment"
            ? q.kind !== "interactive" && q.usage !== "practice" && q.usage !== "inserted_page"
            : q.usage !== "assessment" &&
              q.usage !== "inserted_page" &&
              (q.kind === "python") === (activityEditor.practiceKind === "programming") &&
              (q.kind !== "python" || q.has_samples)),
      ),
    [questionCandidates.data, activityEditor.kind, activityEditor.practiceKind],
  );
  const filteredCandidates = useMemo(
    () =>
      eligibleBeforeConflict.filter((q) =>
        activityEditor.kind === "assessment"
          ? !(q.conflicts_with_assessment ?? (q.used_in_practice || q.used_in_inserted_page))
          : !(q.conflicts_with_practice ?? (q.used_in_assessment || q.used_in_inserted_page)),
      ),
    [eligibleBeforeConflict, activityEditor.kind],
  );
  const excludedConflictCount = eligibleBeforeConflict.length - filteredCandidates.length;

  // Preview cancellation & fetch
  const cancelPreviewRequest = useCallback(() => {
    previewSeqRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewBusy(false);
    setPreviewError("");
    setPreviewData(null);
  }, []);

  useEffect(
    () => () => {
      previewSeqRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
    },
    [],
  );

  async function previewMaterial(m: Material) {
    previewAbortRef.current?.abort();
    const seq = previewSeqRef.current + 1;
    previewSeqRef.current = seq;
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setPreviewBusy(true);
    setPreviewError("");
    try {
      const result = await api.get<MaterialPreview>(
        scoped(`/teacher/materials/${m.id}`, courseId),
        controller.signal,
      );
      if (controller.signal.aborted || previewSeqRef.current !== seq) return;
      setPreviewData(result);
    } catch (cause) {
      if (
        controller.signal.aborted ||
        previewSeqRef.current !== seq ||
        (typeof cause === "object" &&
          cause !== null &&
          "name" in cause &&
          (cause as { name?: unknown }).name === "AbortError")
      ) {
        return;
      }
      setPreviewError(errorMessage(cause));
    } finally {
      if (previewSeqRef.current === seq) {
        previewAbortRef.current = null;
        setPreviewBusy(false);
      }
    }
  }

  async function retryMaterial(m: Material) {
    setPreviewBusy(true);
    setPreviewError("");
    try {
      await api.post(scoped(`/teacher/materials/${m.id}/retry`, courseId), {});
      toast.add({ title: `已重新提交「${m.title}」解析`, type: "success" });
      reloadAll();
    } catch (cause) {
      setPreviewError(errorMessage(cause));
    } finally {
      setPreviewBusy(false);
    }
  }

  // Deep-link synchronization
  const consumeRequestedTab = useCallback((seq: number) => {
    setRequestedTab((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  const consumeRequestedPage = useCallback((seq: number) => {
    setRequestedPage((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  useEffect(() => {
    const parsed = parseStudioRouteParams(urlSearch);
    if (parsed.chapterId !== null) {
      setSelectedChapterId(parsed.chapterId);
    }
    if (!parsed.materialId) {
      appliedDeepLinkRef.current = null;
      setMissingMaterialNotice(null);
      return;
    }
    const linkKey = `${courseId}:${parsed.materialId}:${parsed.pageNo ?? ""}:${parsed.tab ?? ""}:${urlSearch}`;
    if (appliedDeepLinkRef.current === linkKey) return;
    if (matResource.loading || matResource.data === null || matResource.error) return;

    const target = materials.find((m) => m.id === parsed.materialId);
    appliedDeepLinkRef.current = linkKey;
    cancelPreviewRequest();
    if (!target) {
      setSelectedMaterialId(null);
      setRequestedPage(null);
      setMissingMaterialNotice({ materialId: parsed.materialId, pageNo: parsed.pageNo });
      return;
    }
    setMissingMaterialNotice(null);
    const chId = target.chapter_ids[0] ?? parsed.chapterId ?? null;
    if (chId !== null) setSelectedChapterId(chId);
    setReturnTarget({
      view: chId !== null ? "chapter" : "unassigned",
      chapterId: chId,
    });
    setView("chapter");
    setSelectedMaterialId(target.id);
    if (parsed.tab && isStarCoursewareKind(target.kind)) {
      setRequestedTab((prev) => ({ tab: parsed.tab!, seq: (prev?.seq ?? 0) + 1 }));
    } else {
      setRequestedTab(null);
    }
    if (parsed.pageNo !== null) {
      setRequestedPage((prev) => ({ pageNo: parsed.pageNo!, seq: (prev?.seq ?? 0) + 1 }));
    }
    if (isStarCoursewareKind(target.kind)) {
      reloadKnowledge();
    }
  }, [
    courseId,
    urlSearch,
    materials,
    matResource.loading,
    matResource.data,
    matResource.error,
    reloadKnowledge,
    cancelPreviewRequest,
  ]);

  // Navigation actions
  function selectChapter(chapterId: number) {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    setSelectedMaterialId(null);
    setSelectedChapterId(chapterId);
    setView("chapter");
    onViewChange?.("chapter", { chapter: String(chapterId) });
  }

  function selectSideView(nextView: "graph" | "videos" | "unassigned") {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    setSelectedMaterialId(null);
    setView(nextView);
    onViewChange?.(nextView);
  }

  function openKpsView() {
    if (!activeChapter) return;
    cancelPreviewRequest();
    setSelectedMaterialId(null);
    setView("kps");
    onViewChange?.("kps", { chapter: String(activeChapter.id) });
  }

  function openDeckFocus(
    mat: Material,
    options?: {
      chapterId?: number | null;
      pageNo?: number | null;
      tab?: CoursewareTourTarget | null;
      fromView?: ChapterStudioView;
    },
  ) {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    const targetChapterId =
      options?.chapterId !== undefined
        ? options.chapterId
        : (activeChapter && mat.chapter_ids.includes(activeChapter.id)
            ? activeChapter.id
            : (mat.chapter_ids[0] ?? null));
    setReturnTarget({
      view: options?.fromView ?? (view === "kps" ? "kps" : targetChapterId !== null ? "chapter" : "unassigned"),
      chapterId: targetChapterId,
    });
    if (targetChapterId !== null) setSelectedChapterId(targetChapterId);
    setSelectedMaterialId(mat.id);
    if (options?.tab) {
      setRequestedTab((prev) => ({ tab: options.tab!, seq: (prev?.seq ?? 0) + 1 }));
    } else {
      setRequestedTab(null);
    }
    if (options?.pageNo) {
      setRequestedPage((prev) => ({ pageNo: options.pageNo!, seq: (prev?.seq ?? 0) + 1 }));
    } else {
      setRequestedPage(null);
    }
    if (isStarCoursewareKind(mat.kind)) {
      reloadKnowledge();
    }
    const extra: Record<string, string> = { material: String(mat.id) };
    if (targetChapterId !== null) extra.chapter = String(targetChapterId);
    if (options?.pageNo) extra.page = String(options.pageNo);
    if (options?.tab) extra.tab = options.tab;
    onViewChange?.("chapter", extra);
  }

  function openDeckById(materialId: number, pageNo?: number | null) {
    const target = materialsById.get(materialId);
    if (!target) {
      toast.add({ title: "未找到对应课件", type: "warning" });
      return;
    }
    openDeckFocus(target, { pageNo: pageNo ?? null, fromView: view });
  }

  const exitDeckFocus = useCallback(() => {
    cancelPreviewRequest();
    setSelectedMaterialId(null);
    setRequestedTab(null);
    setRequestedPage(null);
    const destView = returnTarget.view;
    const destChapter = returnTarget.chapterId ?? activeChapter?.id ?? null;
    setView(destView);
    if (destChapter !== null && (destView === "chapter" || destView === "kps")) {
      setSelectedChapterId(destChapter);
      onViewChange?.(destView, { chapter: String(destChapter) });
    } else {
      onViewChange?.(destView);
    }
  }, [cancelPreviewRequest, returnTarget, activeChapter?.id, onViewChange]);

  // Keyboard shortcuts: `[` collapses/expands rail; `Esc` exits Deck Focus Mode when no modal/input active
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      const inEditable =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const hasOpenOverlay =
        Boolean(
          document.querySelector(
            "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']",
          ),
        ) ||
        Boolean(
          previewData ||
            listening ||
            tasksOpen ||
            materialEditor.open ||
            activityEditor.open ||
            chapterDialog.open ||
            deletingChapter ||
            attachChapter ||
            mapChapter,
        );

      if (event.key === "[" && !activeMaterial && view !== "kps" && !inEditable && !hasOpenOverlay) {
        event.preventDefault();
        setRailOpen((prev) => !prev);
        return;
      }

      if (event.key === "Escape" && activeMaterial && !inEditable && !hasOpenOverlay) {
        event.preventDefault();
        exitDeckFocus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeMaterial,
    view,
    previewData,
    listening,
    tasksOpen,
    materialEditor.open,
    activityEditor.open,
    chapterDialog.open,
    deletingChapter,
    attachChapter,
    mapChapter,
    exitDeckFocus,
  ]);

  // Knowledge slices
  const knowledgeChapters = useMemo(
    () => (Array.isArray(knowledge.data?.chapters) ? knowledge.data.chapters : []),
    [knowledge.data],
  );
  const activeChapterKps = useMemo(() => {
    if (!activeChapter) return [];
    return knowledgeChapters.find((c) => c.id === activeChapter.id)?.points ?? [];
  }, [activeChapter, knowledgeChapters]);

  const materialPoints = useMemo(() => {
    if (!activeMaterial) return [];
    const seen = new Set<number>();
    const out = [];
    for (const ch of knowledgeChapters) {
      for (const pt of ch.points ?? []) {
        if (seen.has(pt.id)) continue;
        if (pt.sources.some((s) => s.material_id === activeMaterial.id)) {
          seen.add(pt.id);
          out.push(pt);
        }
      }
    }
    return out;
  }, [activeMaterial, knowledgeChapters]);

  const activeMaterialChapterPoints = useMemo(() => {
    if (!activeMaterial) return [];
    return knowledgeChapters
      .filter((ch) => activeMaterial.chapter_ids.includes(ch.id))
      .flatMap((ch) => ch.points ?? []);
  }, [activeMaterial, knowledgeChapters]);

  const extractingKnowledge =
    extractBusy ||
    studioJobs.jobs.some(
      (j) =>
        j.kind === "knowledge_extract" && (j.status === "queued" || j.status === "running"),
    );

  async function extractMaterialKnowledge(mat: Material) {
    const chapterId = mat.chapter_ids[0];
    if (!chapterId) {
      toast.add({ title: "请先在「编辑资料」中关联章节后再抽取知识点", type: "warning" });
      return;
    }
    setExtractBusy(true);
    try {
      await courseStudioApi.extractKnowledge(courseId, chapterId, [mat.id]);
      toast.add({
        title: `已提交「${mat.title}」知识点抽取，完成后自动刷新`,
        type: "success",
      });
      studioJobs.refresh();
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    } finally {
      setExtractBusy(false);
    }
  }

  // Chapter materials, reference materials, activities
  const unassignedMaterials = useMemo(
    () => materials.filter((m) => m.chapter_ids.length === 0),
    [materials],
  );

  const chapterMaterials = useMemo(
    () =>
      activeChapter
        ? materials.filter((m) => m.chapter_ids.includes(activeChapter.id))
        : [],
    [activeChapter, materials],
  );

  const chapterDecks = useMemo(
    () => chapterMaterials.filter((m) => isStarCoursewareKind(m.kind)),
    [chapterMaterials],
  );

  const referenceMaterials = useMemo(
    () => chapterMaterials.filter((m) => !isStarCoursewareKind(m.kind)),
    [chapterMaterials],
  );

  const chapterActivities = useMemo(
    () =>
      (course.data?.activities ?? [])
        .filter(
          (a) =>
            activeChapter &&
            a.chapter_id === activeChapter.id &&
            (a.kind === "practice" || a.kind === "assessment"),
        )
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)),
    [course.data?.activities, activeChapter],
  );

  // Prep check-up summary
  const prepSummary = useMemo(() => {
    if (!activeChapter) return null;
    return computeChapterPrepSummary({
      chapter: activeChapter,
      chapterMaterials,
      materialTasks: materialTasks.data?.items ?? [],
      chapterPoints: activeChapterKps,
      activities: chapterActivities,
      activeClassrooms,
      releasesByClassroom,
      releasesLoaded,
    });
  }, [
    activeChapter,
    chapterMaterials,
    materialTasks.data?.items,
    activeChapterKps,
    chapterActivities,
    activeClassrooms,
    releasesByClassroom,
    releasesLoaded,
  ]);

  function handlePrepAction(actionKind: PrepActionKind) {
    if (!activeChapter) return;
    switch (actionKind) {
      case "upload_deck":
        openUploadDialog(activeChapter.id);
        break;
      case "manage_kps":
        openKpsView();
        break;
      case "create_practice":
        activityEditor.edit(null, false, "objective");
        break;
      case "create_assessment":
        activityEditor.edit(null, false, "assessment");
        break;
      case "adjust_threshold": {
        thresholdCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        const buttons = thresholdCardRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [];
        const thresholdBtn = Array.from(buttons).find((b) =>
          b.textContent?.includes("调整门槛"),
        );
        thresholdBtn?.click();
        break;
      }
      case "open_release":
        if (onOpenRelease) onOpenRelease(activeChapter.id);
        else location.assign(`/teacher/teaching?course=${courseId}&chapter=${activeChapter.id}`);
        break;
    }
  }

  async function handleToggleActivityPublished(activity: Activity, nextPublished: boolean) {
    if (togglingActivityId) return;
    setTogglingActivityId(activity.id);
    const isGoalPractice =
      activity.kind === "practice" &&
      activity.practice_kind !== "programming" &&
      Boolean(activity.practice_rules);
    try {
      await api.put(
        scoped(`/teacher/activities/${encodeURIComponent(activity.id)}`, courseId),
        {
          title: activity.title,
          ...(activity.kind === "practice" && {
            practice_kind: activity.practice_kind ?? "objective",
          }),
          published: nextPublished,
          required: activity.kind === "assessment" || activity.required !== false,
          knowledge_point_ids: activity.knowledge_point_ids,
          ...(isGoalPractice
            ? { practice_rules: activity.practice_rules }
            : activity.kind === "practice"
              ? { practice_rules: null }
              : {}),
        },
      );
      toast.add({
        title: nextPublished
          ? `已发布「${activity.title}」`
          : `已将「${activity.title}」设为草稿`,
        type: "success",
      });
      reloadCourse();
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    } finally {
      setTogglingActivityId(null);
    }
  }

  async function handleEnterTown(chapter: Chapter) {
    if (!refClassroom || enteringTown) return;
    setEnteringTown(true);
    try {
      await openTownPreview(refClassroom.id, { chapterId: chapter.id });
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    } finally {
      setEnteringTown(false);
    }
  }

  async function handleAssignUnassigned(mat: Material, chapterId: number) {
    const taskRole: MaterialTaskRole = isStarCoursewareKind(mat.kind)
      ? "optional"
      : "reference";
    try {
      await api.put(`/teacher/chapters/${chapterId}/material-tasks/${mat.id}`, {
        task_role: taskRole,
        rule: {},
      });
      const ch = chapters.find((c) => c.id === chapterId);
      toast.add({
        title: `已将「${mat.title}」归入${ch ? `「${ch.title}」` : "章节"}`,
        type: "success",
      });
      reloadAll();
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    }
  }

  // Deck switcher list in Focus Mode
  const focusChapter = useMemo(() => {
    if (!activeMaterial) return null;
    if (activeChapter && activeMaterial.chapter_ids.includes(activeChapter.id)) {
      return activeChapter;
    }
    const firstCid = activeMaterial.chapter_ids[0];
    return firstCid !== undefined
      ? (chapters.find((c) => c.id === firstCid) ?? null)
      : null;
  }, [activeMaterial, activeChapter, chapters]);

  const focusChapterNumber = focusChapter
    ? (focusChapter.order_index ?? chapters.indexOf(focusChapter) + 1)
    : null;

  const focusDeckList = useMemo(() => {
    if (!activeMaterial) return [];
    if (!focusChapter) return [activeMaterial];
    const list = materials.filter(
      (m) => isStarCoursewareKind(m.kind) && m.chapter_ids.includes(focusChapter.id),
    );
    return list.some((m) => m.id === activeMaterial.id) ? list : [activeMaterial, ...list];
  }, [activeMaterial, focusChapter, materials]);

  const focusDeckIdx = activeMaterial
    ? focusDeckList.findIndex((m) => m.id === activeMaterial.id)
    : -1;
  const prevFocusDeck = focusDeckIdx > 0 ? focusDeckList[focusDeckIdx - 1] : null;
  const nextFocusDeck =
    focusDeckIdx >= 0 && focusDeckIdx < focusDeckList.length - 1
      ? focusDeckList[focusDeckIdx + 1]
      : null;

  // Render activity row (concise & clean, zero verbose noise)
  function renderActivityRow(activity: Activity) {
    const isAssessment = activity.kind === "assessment";
    const isProgramming = activity.kind === "practice" && activity.practice_kind === "programming";
    const isObjectiveGoal =
      activity.kind === "practice" && !isProgramming && Boolean(activity.practice_rules);
    const isRequired = isAssessment || activity.required !== false;
    const isPublished = activity.published !== false;
    const meta = formatActivityConciseMeta(activity);
    const KindIcon = isAssessment
      ? ClipboardCheck
      : isProgramming
        ? Code2
        : ClipboardList;
    const kindLabel = isAssessment ? "章节测验" : isProgramming ? "编程练习" : "客观练习";

    return (
      <>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          <KindIcon className="size-4" aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground" title={activity.title}>
              {activity.title}
            </span>
            <Badge
              variant={isAssessment ? "info" : "secondary"}
              className="h-4.5 px-1.5 text-[10px]"
            >
              {kindLabel}
            </Badge>
            <Badge
              variant={isRequired ? "outline" : "ghost"}
              className="h-4.5 px-1.5 text-[10px]"
            >
              {isRequired ? "必做" : "选做"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">{meta}</p>
        </div>

        <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none">
          <Switch
            size="sm"
            checked={isPublished}
            disabled={togglingActivityId === activity.id}
            aria-label={`切换「${activity.title}」发布状态`}
            onCheckedChange={(checked) =>
              void handleToggleActivityPublished(activity, Boolean(checked))
            }
          />
          <span className={isPublished ? "font-medium text-emerald-700 dark:text-emerald-400" : undefined}>
            {isPublished ? "已发布" : "草稿"}
          </span>
        </label>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label={`编辑${activity.title}`}
            onClick={() => activityEditor.edit(activity)}
          >
            <Pencil /> 编辑
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`更多操作：${activity.title}`}
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-32">
              {!isObjectiveGoal && (
                <>
                  <DropdownMenuItem onClick={() => activityEditor.edit(activity, true)}>
                    <ListChecks /> 选题
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem
                variant="destructive"
                onClick={() => activityDelete.ask([activity])}
              >
                <Trash2 /> 删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </>
    );
  }

  // Initial loading state (keep graph/videos unblocked since they own their own fetches)
  if (view === "chapter" && !activeMaterial && course.loading && matResource.loading) {
    return <WorkspaceSkeleton />;
  }

  const showFocusMode = Boolean(activeMaterial);
  const showKpsFullWidth = !showFocusMode && view === "kps" && Boolean(activeChapter);

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-3 lg:h-full lg:overflow-hidden">
      <ErrorNotice
        message={
          course.error ||
          matResource.error ||
          previewError ||
          (!materialEditor.open ? materialEditor.error : "")
        }
      />

      {missingMaterialNotice && (
        <Alert variant="warning" className="shrink-0">
          <AlertTriangle />
          <AlertTitle>无法定位目标课件</AlertTitle>
          <AlertDescription className="flex w-full flex-wrap items-center justify-between gap-2">
            <span>
              目标课件（#{missingMaterialNotice.materialId}
              {missingMaterialNotice.pageNo ? ` · 第 ${missingMaterialNotice.pageNo} 页` : ""}
              ）已移除或不可用。
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setMissingMaterialNotice(null)}
            >
              <ArrowLeft /> 关闭提示
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <DeleteSelection actions={materialDelete} />
      <DeleteSelection actions={activityDelete} />

      {/* 1. Full-Width Deck Focus Mode */}
      {showFocusMode && activeMaterial ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-card">
          {/* Focus Top Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={exitDeckFocus}
                title="返回章节概览（快捷键 Esc）"
              >
                <ArrowLeft />
                <span>
                  {returnTarget.view === "kps"
                    ? "返回知识点管理"
                    : returnTarget.view === "videos"
                      ? "返回课程视频"
                      : focusChapterNumber !== null
                        ? `返回第 ${focusChapterNumber} 章`
                        : "返回未归类资料"}
                </span>
              </Button>
              <Separator orientation="vertical" className="hidden h-4 sm:block" />
              <Breadcrumb className="min-w-0">
                <BreadcrumbList>
                  {focusChapter && (
                    <>
                      <BreadcrumbItem>
                        <button
                          type="button"
                          onClick={exitDeckFocus}
                          className="max-w-44 truncate text-xs text-muted-foreground transition-colors hover:text-foreground"
                        >
                          第 {focusChapterNumber} 章 · {focusChapter.title}
                        </button>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                    </>
                  )}
                  <BreadcrumbItem className="min-w-0">
                    <BreadcrumbPage className="max-w-72 truncate text-xs sm:max-w-md">
                      {activeMaterial.title}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
              <Badge variant="outline" className="h-5 px-1.5 text-[11px]">
                {materialKindLabel(activeMaterial.kind)}
              </Badge>
              {activeMaterial.status !== "ready" && (
                <Badge
                  variant={
                    activeMaterial.status === "failed" || activeMaterial.status === "missing"
                      ? "destructive"
                      : "secondary"
                  }
                  className="h-5 px-1.5 text-[11px]"
                >
                  {materialStatusLabel(activeMaterial.status)}
                </Badge>
              )}
            </div>

            {focusDeckList.length > 1 && (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!prevFocusDeck}
                  onClick={() =>
                    prevFocusDeck &&
                    openDeckFocus(prevFocusDeck, {
                      chapterId: focusChapter?.id ?? null,
                      fromView: returnTarget.view,
                    })
                  }
                >
                  <ChevronLeft /> 上一份
                </Button>
                <span className="px-1 text-xs text-muted-foreground tabular-nums">
                  {focusDeckIdx + 1} / {focusDeckList.length}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={!nextFocusDeck}
                  onClick={() =>
                    nextFocusDeck &&
                    openDeckFocus(nextFocusDeck, {
                      chapterId: focusChapter?.id ?? null,
                      fromView: returnTarget.view,
                    })
                  }
                >
                  下一份 <ChevronRight />
                </Button>
              </div>
            )}
          </div>

          <Suspense fallback={<WorkspaceSkeleton />}>
            <MaterialWorkspace
              key={activeMaterial.id}
              courseId={courseId}
              material={activeMaterial}
              chapters={chapters}
              materialPoints={materialPoints}
              chapterPoints={activeMaterialChapterPoints}
              extractingKnowledge={extractingKnowledge}
              taskCount={taskJobs.length}
              busy={previewBusy}
              focusMode
              requestedTab={requestedTab}
              onConsumeIntent={consumeRequestedTab}
              requestedPage={requestedPage}
              onConsumePageIntent={consumeRequestedPage}
              onOpenTasks={() => setTasksOpen(true)}
              onExtractKnowledge={() => void extractMaterialKnowledge(activeMaterial)}
              onKnowledgeUpdated={reloadKnowledge}
              taskRevision={taskRev}
              onPreview={previewMaterial}
              onListen={setListening}
              onOpenVideo={(matId) => {
                setSelectedMaterialId(null);
                setView("videos");
                onViewChange?.("videos", { material: String(matId) });
              }}
              onEdit={materialEditor.edit}
              onDelete={askDeleteMaterial}
              onRetry={(m) => void retryMaterial(m)}
            />
          </Suspense>
        </div>
      ) : showKpsFullWidth && activeChapter ? (
        /* 2. Full-Width Chapter Knowledge Points Management View */
        <Suspense fallback={<WorkspaceSkeleton />}>
          <ChapterKpsView
            courseId={courseId}
            chapter={activeChapter}
            chapterNumber={activeChapterNumber}
            chapters={chapters}
            knowledgeChapters={knowledgeChapters}
            points={activeChapterKps}
            loading={knowledge.loading}
            error={knowledge.error}
            extracting={extractingKnowledge}
            onBack={() => selectChapter(activeChapter.id)}
            onJumpDeckPage={(matId, pageNo) => openDeckById(matId, pageNo)}
            onOpenAssessments={onOpenAssessments}
            onOpenInbox={onOpenInbox}
            onReloadKnowledge={reloadKnowledge}
            onStudioJobSubmitted={() => studioJobs.refresh()}
          />
        </Suspense>
      ) : (
        /* 3. Split Studio Layout (Collapsible Fixed-Height Left Rail + Right Main Area) */
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
          <div
            aria-hidden={!railOpen || undefined}
            inert={!railOpen || undefined}
            className={cn(
              "flex shrink-0 flex-col transition-[width,opacity,max-height,margin] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:h-full lg:min-h-0 lg:overflow-hidden",
              railOpen
                ? "mb-3 max-h-[56vh] opacity-100 lg:mb-0 lg:mr-3 lg:max-h-none lg:w-64"
                : "pointer-events-none mb-0 max-h-0 overflow-hidden opacity-0 lg:mr-0 lg:w-0",
            )}
          >
            <ChapterNavRail
              chapters={chapters}
              materials={materials}
              activeView={view}
              selectedChapterId={activeChapter?.id ?? null}
              selectedMaterialId={selectedMaterialId}
              unassignedCount={unassignedMaterials.length}
              releaseByChapter={refReleaseByChapter}
              releaseClassroomName={refClassroom?.name ?? null}
              onSelectChapter={selectChapter}
              onSelectDeck={(mat, chId) => openDeckFocus(mat, { chapterId: chId, fromView: "chapter" })}
              onSelectView={selectSideView}
              onAddChapter={() => setChapterDialog({ open: true, editing: null })}
              onEditChapter={(ch) => setChapterDialog({ open: true, editing: ch })}
              onOpenChapterMap={setMapChapter}
              onDeleteChapter={setDeletingChapter}
              onDropFilesToChapter={handleDropFilesToChapter}
              onCollapse={() => setRailOpen(false)}
            />
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {view === "graph" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
                {!railOpen && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setRailOpen(true)}
                    >
                      <PanelLeftOpen /> 展开章节目录
                    </Button>
                  </div>
                )}
                <div className="min-h-0 flex-1 overflow-hidden">
                  <Suspense fallback={<GraphSkeleton />}>
                    <KnowledgeGraph courseId={courseId} initialReview={initialReview} />
                  </Suspense>
                </div>
              </div>
            ) : view === "videos" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
                {!railOpen && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setRailOpen(true)}
                    >
                      <PanelLeftOpen /> 展开章节目录
                    </Button>
                  </div>
                )}
                <div className="min-h-0 flex-1 overflow-hidden">
                  <Suspense fallback={<WorkspaceSkeleton />}>
                    <VideosPage
                      courseId={courseId}
                      routeSearch={routeSearch}
                      onOpenCourseware={(matId) => openDeckById(matId)}
                    />
                  </Suspense>
                </div>
              </div>
            ) : view === "unassigned" ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
                {!railOpen && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setRailOpen(true)}
                    >
                      <PanelLeftOpen /> 展开章节目录
                    </Button>
                  </div>
                )}
                <UnassignedMaterialsView
                  materials={unassignedMaterials}
                  chapters={chapters}
                  onAssignToChapter={handleAssignUnassigned}
                  onOpenDeck={(mat) => openDeckFocus(mat, { chapterId: null, fromView: "unassigned" })}
                  onPreview={(mat) => void previewMaterial(mat)}
                  onEdit={materialEditor.edit}
                  onDelete={askDeleteMaterial}
                  onUpload={() => openUploadDialog()}
                />
              </div>
            ) : !activeChapter ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-xl border bg-card p-8">
                {!railOpen && (
                  <div className="mb-4">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setRailOpen(true)}
                    >
                      <PanelLeftOpen /> 展开章节目录
                    </Button>
                  </div>
                )}
                <Empty
                  title="当前课程还没有章节"
                  description="创建第一章后即可上传课件、梳理知识点并配置练习与测验。"
                >
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      onClick={() => setChapterDialog({ open: true, editing: null })}
                    >
                      <Plus /> 新建第一章
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => openUploadDialog()}
                    >
                      <Upload /> 上传资料
                    </Button>
                  </div>
                </Empty>
              </div>
            ) : (
              /* Single-Page Chapter Planning Canvas (NO nested tabs, student learning order top-to-bottom) */
              <section
                key={activeChapter.id}
                aria-label={`第 ${activeChapterNumber} 章 ${activeChapter.title}`}
                className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-0.5 pb-8 [scrollbar-width:thin]"
              >
                {/* Chapter Header */}
                <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    {!railOpen && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        aria-label="展开章节目录"
                        onClick={() => setRailOpen(true)}
                      >
                        <PanelLeftOpen /> 目录
                      </Button>
                    )}
                    <h2 className="flex min-w-0 items-center gap-2.5 text-lg font-semibold text-foreground">
                      <Badge variant="secondary" className="h-6 shrink-0 px-2 font-semibold tabular-nums">
                        第 {activeChapterNumber} 章
                      </Badge>
                      <span className="min-w-0 truncate">{activeChapter.title}</span>
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeClassrooms.length > 1 && (
                      <SelectField
                        aria-label="参考班级"
                        value={refClassroom?.id ?? ""}
                        onValueChange={(value) => setRefClassroomId(Number(value))}
                        className="h-7 w-36 text-xs"
                      >
                        {activeClassrooms.map((room) => (
                          <option key={room.id} value={room.id}>
                            参考班：{room.name}
                          </option>
                        ))}
                      </SelectField>
                    )}
                    {taskJobs.length > 0 && (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        onClick={() => setTasksOpen(true)}
                      >
                        <ListTodo /> 制作任务 {taskJobs.length}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setChapterDialog({ open: true, editing: activeChapter })}
                    >
                      <Pencil /> 编辑章名
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={!refClassroom || enteringTown}
                      title={
                        refClassroom
                          ? `以「${refClassroom.name}」体验本章学镇`
                          : "请先创建活跃班级后再体验本章"
                      }
                      onClick={() => void handleEnterTown(activeChapter)}
                    >
                      <ExternalLink /> {enteringTown ? "进入中…" : "体验本章"}
                    </Button>
                  </div>
                </header>

                {/* Chapter Prep Check-up (Collapsible shadcn Card) */}
                {prepSummary && (
                  <Card size="sm">
                    <Collapsible open={prepOpen} onOpenChange={setPrepOpen}>
                      <CardHeader className="pb-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-sm">备课体检</CardTitle>
                            <Badge
                              variant={
                                prepSummary.pendingCount === 0
                                  ? "success"
                                  : prepSummary.warningCount > 0
                                    ? "warning"
                                    : "secondary"
                              }
                              className="tabular-nums"
                            >
                              {prepSummary.pendingCount === 0
                                ? "已就绪"
                                : `待处理 ${prepSummary.pendingCount} 项`}
                            </Badge>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              完成度 {prepSummary.percent}%（{prepSummary.doneCount}/
                              {prepSummary.totalCount}）
                            </span>
                          </div>
                          <CollapsibleTrigger
                            render={
                              <Button type="button" size="xs" variant="ghost">
                                <span>{prepOpen ? "收起清单" : "展开清单"}</span>
                                <ChevronDown
                                  className={cn(
                                    "transition-transform duration-150 motion-reduce:transition-none",
                                    prepOpen && "rotate-180",
                                  )}
                                />
                              </Button>
                            }
                          />
                        </div>
                        <Progress
                          value={prepSummary.percent}
                          className="mt-2"
                          indicatorClassName={
                            prepSummary.percent === 100
                              ? "bg-emerald-600 dark:bg-emerald-500"
                              : undefined
                          }
                        />
                      </CardHeader>
                      <CollapsibleContent>
                        <CardContent className="pt-1">
                          <ul className="divide-y rounded-lg border bg-muted/15">
                            {prepSummary.items.map((item) => {
                              const ActionIcon =
                                item.actionKind === "upload_deck"
                                  ? Upload
                                  : item.actionKind === "manage_kps"
                                    ? Network
                                    : item.actionKind === "create_practice"
                                      ? Plus
                                      : item.actionKind === "create_assessment"
                                        ? ClipboardCheck
                                        : item.actionKind === "adjust_threshold"
                                          ? SlidersHorizontal
                                          : CalendarDays;
                              return (
                                <li
                                  key={item.key}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    {item.status === "done" ? (
                                      <CheckCircle2
                                        className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                                        aria-hidden="true"
                                      />
                                    ) : item.status === "warning" ? (
                                      <AlertTriangle
                                        className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Circle
                                        className="size-4 shrink-0 text-muted-foreground/60"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="font-medium text-foreground">
                                      {item.label}
                                    </span>
                                    <span className="text-muted-foreground">{item.detail}</span>
                                  </div>
                                  {item.actionKind && item.actionLabel && (
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="outline"
                                      onClick={() => handlePrepAction(item.actionKind!)}
                                    >
                                      <ActionIcon /> {item.actionLabel}
                                    </Button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </CardContent>
                      </CollapsibleContent>
                    </Collapsible>
                  </Card>
                )}

                {/* Stage 1 — 1 · 教学资料 */}
                <Card>
                  <CardHeader className="border-b">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle>1 · 教学资料</CardTitle>
                      <Badge variant="secondary" className="tabular-nums">
                        {chapterDecks.length} 份课件
                      </Badge>
                    </div>
                    {/* EXACT action order: 管理知识点 -> 关联已有资料 -> 上传课件 / 资料 */}
                    <CardAction className="flex flex-wrap items-center justify-end gap-1.5">
                      <Button type="button" size="xs" variant="outline" onClick={openKpsView}>
                        <Network /> 管理知识点 ({activeChapterKps.length})
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => setAttachChapter(activeChapter)}
                      >
                        <Link2 /> 关联已有资料
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        onClick={() => openUploadDialog(activeChapter.id)}
                      >
                        <Upload /> 上传课件 / 资料
                      </Button>
                    </CardAction>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <ErrorNotice message={materialTasks.error} />
                    {chapterDecks.length === 0 ? (
                      <div className="rounded-lg border border-dashed py-6">
                        <Empty
                          title="本章还没有课件"
                          description="上传 PPT / PDF 课件后即可精编口播讲稿、生成配音并配置随堂练习。"
                        >
                          <div className="flex flex-wrap justify-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openUploadDialog(activeChapter.id)}
                            >
                              <Upload /> 上传课件 / 资料
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setAttachChapter(activeChapter)}
                            >
                              <Link2 /> 关联已有资料
                            </Button>
                          </div>
                        </Empty>
                      </div>
                    ) : (
                      <ChapterDecksSortableList
                        courseId={courseId}
                        chapterId={activeChapter.id}
                        allTasks={materialTasks.data?.items ?? []}
                        materialsById={materialsById}
                        chapterMaterials={chapterMaterials}
                        onReload={reloadAll}
                        onOpenDeck={(mat) =>
                          openDeckFocus(mat, { chapterId: activeChapter.id, fromView: "chapter" })
                        }
                        onOpenInserted={(mat) =>
                          openDeckFocus(mat, {
                            chapterId: activeChapter.id,
                            tab: "inserted",
                            fromView: "chapter",
                          })
                        }
                        onPreview={(mat) => void previewMaterial(mat)}
                        onListen={setListening}
                        onEditMaterial={materialEditor.edit}
                        onRetryMaterial={(mat) => void retryMaterial(mat)}
                        onDeleteMaterial={askDeleteMaterial}
                      />
                    )}

                    {/* Reference materials — ONLY render when referenceMaterials.length > 0 */}
                    {referenceMaterials.length > 0 && (
                      <>
                        <Separator />
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                            <span>参考资料</span>
                            <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] tabular-nums">
                              {referenceMaterials.length}
                            </Badge>
                          </div>
                          <ul className="divide-y rounded-lg border bg-muted/15">
                            {referenceMaterials.map((mat) => {
                              const isVideo = mat.kind.trim().toLowerCase() === "video";
                              return (
                                <li
                                  key={mat.id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    {isVideo ? (
                                      <Film
                                        className="size-4 shrink-0 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <FileText
                                        className="size-4 shrink-0 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="truncate font-medium">{mat.title}</span>
                                    <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                                      {materialKindLabel(mat.kind)}
                                    </Badge>
                                    {mat.status !== "ready" && (
                                      <Badge
                                        variant={
                                          mat.status === "failed" || mat.status === "missing"
                                            ? "destructive"
                                            : "outline"
                                        }
                                        className="h-4.5 px-1.5 text-[10px]"
                                      >
                                        {materialStatusLabel(mat.status)}
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1">
                                    {isVideo && (
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="outline"
                                        onClick={() => {
                                          setView("videos");
                                          onViewChange?.("videos", { material: String(mat.id) });
                                        }}
                                      >
                                        <Film /> 播放
                                      </Button>
                                    )}
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant="ghost"
                                      disabled={mat.status !== "ready"}
                                      onClick={() => void previewMaterial(mat)}
                                    >
                                      <Eye /> 预览
                                    </Button>
                                    <Button
                                      type="button"
                                      size="icon-xs"
                                      variant="ghost"
                                      aria-label={`编辑${mat.title}`}
                                      onClick={() => materialEditor.edit(mat)}
                                    >
                                      <Pencil />
                                    </Button>
                                    <Button
                                      type="button"
                                      size="icon-xs"
                                      variant="ghost"
                                      aria-label={`删除${mat.title}`}
                                      onClick={() => askDeleteMaterial(mat)}
                                    >
                                      <Trash2 />
                                    </Button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>

                {/* Stage 2 — 2 · 练习与测验 */}
                <Card>
                  <CardHeader className="border-b">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle>2 · 练习与测验</CardTitle>
                      <Badge variant="secondary" className="tabular-nums">
                        {chapterActivities.length} 项
                      </Badge>
                    </div>
                    <CardAction className="flex flex-wrap items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => activityEditor.edit(null, false, "objective")}
                      >
                        <Plus /> 新建客观练习
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => activityEditor.edit(null, false, "programming")}
                      >
                        <Code2 /> 新建编程练习
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => activityEditor.edit(null, false, "assessment")}
                      >
                        <ClipboardCheck /> 新建测验
                      </Button>
                      {onOpenAssessments ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            onOpenAssessments({
                              tab: "assembly",
                              chapter: String(activeChapter.id),
                            })
                          }
                        >
                          <Sparkles /> 活动组卷
                        </Button>
                      ) : (
                        <ButtonLink
                          size="xs"
                          variant="secondary"
                          href={`/teacher/assessments?course=${courseId}&tab=assembly&chapter=${activeChapter.id}`}
                        >
                          <Sparkles /> 活动组卷
                        </ButtonLink>
                      )}
                    </CardAction>
                  </CardHeader>
                  <CardContent>
                    <ErrorNotice message={!activityEditor.open ? activityEditor.error : ""} />
                    {chapterActivities.length === 0 ? (
                      <div className="rounded-lg border border-dashed py-6">
                        <Empty
                          title="本章还没有练习或测验"
                          description="可先新建客观练习与编程练习巩固知识点，再配置章节测验检验掌握情况。"
                        >
                          <div className="flex flex-wrap justify-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => activityEditor.edit(null, false, "objective")}
                            >
                              <Plus /> 新建客观练习
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => activityEditor.edit(null, false, "programming")}
                            >
                              <Code2 /> 新建编程练习
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => activityEditor.edit(null, false, "assessment")}
                            >
                              <ClipboardCheck /> 新建测验
                            </Button>
                          </div>
                        </Empty>
                      </div>
                    ) : (
                      <SortableActivities
                        items={chapterActivities}
                        allItems={chapterActivities}
                        courseId={courseId}
                        chapterId={activeChapter.id}
                        reload={reloadCourse}
                        renderRow={renderActivityRow}
                        listClassName="divide-y rounded-lg border"
                        rowClassName="flex flex-wrap items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/40 data-[dragging]:relative data-[dragging]:z-10 data-[dragging]:bg-accent data-[dragging]:shadow-sm"
                      />
                    )}
                  </CardContent>
                </Card>

                {/* Stage 3 — 3 · 门槛、地图与章节安排 (3-column shadcn Card grid) */}
                <section aria-label="门槛、地图与章节安排" className="space-y-2.5">
                  <h3 className="px-1 text-sm font-semibold text-foreground">
                    3 · 门槛、地图与章节安排
                  </h3>
                  <div className="grid gap-4 lg:grid-cols-3">
                    {/* Card 1: 星级门槛 */}
                    <Card ref={thresholdCardRef} size="sm" className="flex flex-col justify-between">
                      <CardHeader className="border-b">
                        <div className="flex items-center gap-1.5">
                          <Star className="size-4 text-amber-500" aria-hidden="true" />
                          <CardTitle>星级门槛</CardTitle>
                        </div>
                      </CardHeader>
                      <CardContent className="flex-1">
                        <ChapterThresholdBar
                          chapter={activeChapter}
                          chapterNumber={activeChapterNumber}
                          materialTasks={materialTasks.data?.items ?? []}
                          activities={chapterActivities}
                          onSaved={reloadCourse}
                        />
                      </CardContent>
                    </Card>

                    {/* Card 2: 章节地图 */}
                    <Card size="sm" className="flex flex-col justify-between">
                      <CardHeader className="border-b">
                        <div className="flex items-center gap-1.5">
                          <MapIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                          <CardTitle>章节地图</CardTitle>
                        </div>
                        <CardAction>
                          <Badge variant="outline">
                            {chapterMapSummaryLabel(activeChapter)}
                          </Badge>
                        </CardAction>
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col justify-between gap-3">
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {activeChapter.map_mode === "fixed_hub" ||
                          (!activeChapter.map_mode && activeChapter.order_index === 1)
                            ? "首章采用经典青松学镇主镇布局，保障首次进入的学习引导体验。"
                            : `当前地图风貌：${chapterMapSummaryLabel(activeChapter)}，可随时预览并更换主题或布局种子。`}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => setMapChapter(activeChapter)}
                          >
                            <MapIcon />
                            {activeChapter.map_mode === "fixed_hub" ||
                            (!activeChapter.map_mode && activeChapter.order_index === 1)
                              ? "查看地图"
                              : "设置地图"}
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            disabled={!refClassroom || enteringTown}
                            onClick={() => void handleEnterTown(activeChapter)}
                          >
                            <ExternalLink /> 体验本章
                          </Button>
                        </div>
                      </CardContent>
                    </Card>

                    {/* Card 3: 各班章节安排 */}
                    <Card size="sm" className="flex flex-col justify-between">
                      <CardHeader className="border-b">
                        <div className="flex items-center gap-1.5">
                          <CalendarDays
                            className="size-4 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <CardTitle>各班章节安排</CardTitle>
                        </div>
                        <CardAction>
                          <Badge variant="secondary" className="tabular-nums">
                            {activeClassrooms.length} 班
                          </Badge>
                        </CardAction>
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col justify-between gap-3">
                        {activeClassrooms.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            当前课程暂无活跃班级。
                          </p>
                        ) : !releasesLoaded ? (
                          <p className="text-xs text-muted-foreground">正在加载各班开放状态…</p>
                        ) : (
                          <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
                            {activeClassrooms.map((room) => {
                              const release = (releasesByClassroom.get(room.id) ?? []).find(
                                (r) => r.chapter_id === activeChapter.id,
                              );
                              const state = chapterReleaseState(release);
                              const badgeProps =
                                state === "published"
                                  ? { variant: "success" as const, label: "已开放" }
                                  : state === "scheduled"
                                    ? { variant: "info" as const, label: "定时开放" }
                                    : state === "paused"
                                      ? { variant: "warning" as const, label: "已暂停" }
                                      : { variant: "outline" as const, label: "未开放" };
                              return (
                                <li
                                  key={room.id}
                                  className="flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="truncate font-medium text-foreground">
                                      {room.name}
                                    </span>
                                    {state === "scheduled" && release?.opens_at && (
                                      <span className="ml-1.5 text-[11px] text-muted-foreground tabular-nums">
                                        {formatTimestamp(release.opens_at)}
                                      </span>
                                    )}
                                  </div>
                                  <Badge variant={badgeProps.variant}>{badgeProps.label}</Badge>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        <div>
                          {onOpenRelease ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => onOpenRelease(activeChapter.id)}
                            >
                              <CalendarDays /> 去章节安排
                            </Button>
                          ) : (
                            <ButtonLink
                              size="xs"
                              variant="outline"
                              href={`/teacher/teaching?course=${courseId}&chapter=${activeChapter.id}`}
                            >
                              <CalendarDays /> 去章节安排
                            </ButtonLink>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </section>
              </section>
            )}
          </div>
        </div>
      )}

      {/* Shared Dialogs (lazy-loaded on open to keep initial bundle crisp) */}
      <Suspense fallback={null}>
        {chapterDialog.open && (
          <CurriculumDialog
            courseId={courseId}
            tab="chapters"
            chapters={chapters}
            editing={chapterDialog.editing}
            onClose={(saved) => {
              setChapterDialog({ open: false, editing: null });
              if (saved) reloadAll();
            }}
          />
        )}

        {deletingChapter && (
          <ContentDeleteDialog
            courseId={courseId}
            targets={[{ kind: "chapter", id: String(deletingChapter.id) }]}
            onClose={() => setDeletingChapter(null)}
            onDone={() => {
              if (selectedChapterId === deletingChapter.id) {
                setSelectedChapterId(null);
              }
              setDeletingChapter(null);
              reloadAll();
            }}
          />
        )}

        {materialEditor.open && (
          <MaterialDialog editor={materialEditor} course={course} />
        )}

        {course.data && activityEditor.open && (
          <ActivityDialog
            editor={activityEditor}
            course={{ data: course.data }}
            questions={questionCandidates}
            candidates={filteredCandidates}
            excludedConflictCount={excludedConflictCount}
          />
        )}

        {previewData && (
          <MaterialViewer
            material={previewData}
            onClose={() => {
              cancelPreviewRequest();
              setPreviewData(null);
            }}
          />
        )}

        {listening && (
          <NarrationPlayer
            key={`${courseId}:${listening.id}`}
            courseId={courseId}
            materialId={listening.id}
            title={listening.title}
            onClose={() => setListening(null)}
          />
        )}

        {tasksOpen && (
          <MaterialTasksDialog
            open={tasksOpen}
            onOpenChange={setTasksOpen}
            jobs={taskJobs}
            error={taskList?.error}
            materials={materials}
            onSelectMaterial={(mid) => {
              const target = materialsById.get(mid);
              if (target) {
                openDeckFocus(target, { chapterId: target.chapter_ids[0] ?? null });
              }
            }}
            request={taskCommands.request}
          />
        )}

        {mapChapter && (
          <ChapterMapDialog
            open={Boolean(mapChapter)}
            courseId={courseId}
            chapter={mapChapter}
            classrooms={classrooms}
            defaultClassroomId={refClassroom?.id ?? defaultClassroomId}
            onOpenChange={(next) => {
              if (!next) setMapChapter(null);
            }}
            onSaved={() => reloadCourse()}
          />
        )}
      </Suspense>

      {attachChapter && (
        <AttachExistingMaterialDialog
          chapter={attachChapter}
          materials={materials}
          existingCount={(materialTasks.data?.items ?? []).length}
          onClose={() => setAttachChapter(null)}
          onAttached={() => {
            setAttachChapter(null);
            reloadAll();
          }}
        />
      )}

      {taskCommands.feedback}
    </div>
  );
}
