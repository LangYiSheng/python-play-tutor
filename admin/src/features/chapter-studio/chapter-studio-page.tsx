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
  ArrowRight,
  Award,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CirclePause,
  Clock,
  Clock3,
  Code2,
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderOpen,
  FolderUp,
  GripVertical,
  Link2,
  ListTodo,
  LoaderCircle,
  Lock,
  LockOpen,
  Map as MapIcon,
  Mic,
  MoreHorizontal,
  Network,
  PanelLeftOpen,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  Save,
  Send,
  SlidersHorizontal,
  Star,
  Trash2,
  Unlink,
  Upload,
  X,
} from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { lazyRoute } from "@/components/route-error-boundary";
import { SelectField } from "@/components/select-field";
import { GraphSkeleton, TableSkeleton, WorkspaceSkeleton } from "@/components/skeletons";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MaterialOptions } from "@/features/activities/chapter-materials";
import {
  isStarCoursewareKind,
  StarRulesContent,
} from "@/features/activities/chapter-progression-card";
import {
  formatActivityConciseMeta,
  SortableActivities,
} from "@/features/activities/sortable-activities";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import type { TaskSnapshot } from "@/features/content-workspace/task-presentation";
import { useTaskCommands } from "@/features/content-workspace/task-queue";
import {
  hasActiveCourseGraphTasks,
  useGraphData,
} from "@/features/content-workspace/use-graph-data";
import type { CoursewareTourTarget } from "@/features/courseware/courseware-tour";
import type { FocusInspectorPanel } from "@/features/materials/narration/workbench";
import type { MaterialPreview } from "@/features/materials/types";
import { useMaterialEditor } from "@/features/materials/use-editor";
import { kinds } from "@/features/questions/types";
import { api, errorMessage, scoped, updateChapterProgression } from "@/lib/api";
import { chapterReleaseState, type ChapterRelease } from "@/lib/chapter-release";
import {
  courseStudioApi,
  useCourseStudioJobs,
  type ActivityAssemblyGoalItem,
  type ActivityAssemblyPreviewResponse,
  type ActivityPreviewGoalRow,
  type CourseStudioJob,
  type CourseVideoItem,
  type CourseVideosResponse,
  type KnowledgeOverview,
  type KnowledgePointItem,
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
  ObjectivePracticeKind,
  PracticeGoal,
  Question,
  QuestionCandidate,
  ReadingTaskRule,
} from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import {
  defaultThemeForChapterOrder,
  SCALE_MODES,
  THEME_MAP,
} from "../../../../shared/world/chapterMap/themes";
import type { ChapterMapThemeId } from "../../../../shared/world/chapterMap/types";
import { ChapterNavRail } from "./chapter-nav-rail";
import {
  computeChapterPrepSummary,
  formatPrepProgressSummary,
  getDeckVideoStatus,
  groupChapterPrepTodos,
  type ChapterPrepSummary,
  type ChapterPrepTodoItem,
} from "./chapter-prep-summary";
import { formatChapterLabel, hasChapterPrefix } from "./chapter-title";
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
const ActivityWizardModal = lazyRoute(() =>
  import("@/features/assessments/activity-wizard-modal").then((m) => ({
    default: m.ActivityWizardModal,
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

const THEME_SWATCHES: Record<ChapterMapThemeId | "fixed_hub", readonly string[]> = {
  fixed_hub: ["#7ca869", "#d6c39c", "#5ea4b8", "#c98548", "#8d5b4c"],
  spring_academy: ["#89b677", "#e3d2b4", "#68b0c4", "#c97b96", "#9a5d73"],
  cascade_foothills: ["#6c9472", "#c8b99f", "#4c7a8c", "#74a3b5", "#5a6875"],
  water_boardwalk: ["#78a883", "#d4be96", "#3f8384", "#63a6a0", "#7c6752"],
  pastoral_harvest: ["#98b068", "#dfc596", "#649db0", "#b57b3c", "#9c5c34"],
  starlit_woods: ["#485d54", "#6b6e82", "#3a4d75", "#5c6b9c", "#98a8d4"],
};

const RELEASE_BADGE_META = {
  published: { icon: LockOpen, label: "已开放", variant: "success" as const },
  scheduled: { icon: Clock3, label: "定时开放", variant: "info" as const },
  paused: { icon: CirclePause, label: "已暂停", variant: "warning" as const },
  unpublished: { icon: Lock, label: "未开放", variant: "outline" as const },
} as const;

export type ChapterStudioView = "chapter" | "graph" | "videos" | "unassigned" | "kps";

export interface ChapterStudioPageProps {
  courseId: number;
  routeSearch?: string;
  classrooms?: Classroom[];
  defaultClassroomId?: number | null;
  initialView?: ChapterStudioView;
  initialReview?: { materialId?: number };
  resetFocusSeq?: number;
  onViewChange?: (view: ChapterStudioView, extra?: Record<string, string>) => void;
  onOpenRelease?: (chapterId: number) => void;
  onOpenAssessments?: (extra?: Record<string, string>) => void;
  onOpenInbox?: (tab?: "review" | "jobs") => void;
  onOpenTownPreview?: (chapterId?: number | null) => void;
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

function buildStudioSearch(courseId: number, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  params.set("course", String(courseId));
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      params.set(k, v);
    }
  }
  return `?${params.toString()}`;
}

type PracticeGoalWithReserve = PracticeGoal & {
  reserve?: number;
  supplement?: number;
  pool_target?: number;
};

function resolveGoalReserve(goal: PracticeGoalWithReserve): number {
  if (typeof goal.reserve === "number" && Number.isFinite(goal.reserve) && goal.reserve >= 0) {
    return Math.floor(goal.reserve);
  }
  if (
    typeof goal.supplement === "number" &&
    Number.isFinite(goal.supplement) &&
    goal.supplement >= 0
  ) {
    return Math.floor(goal.supplement);
  }
  if (typeof goal.pool_target === "number" && Number.isFinite(goal.pool_target)) {
    const base = Math.max(0, Math.floor(goal.total || 0));
    return Math.max(0, Math.floor(goal.pool_target) - base);
  }
  return 1;
}

interface PublishGateGoalIssue {
  knowledgePointId: number;
  title: string;
  available: number;
  baseRequired: number;
  reserve: number;
  recommendedTotal: number;
  byKindShortage: number;
  draftCount: number;
}

type PublishGateState =
  | {
      mode: "blocked";
      activity: Activity;
      reason: "empty_fixed" | "empty_goals" | "base_shortage" | "cross_kp_shortage";
      message: string;
      issues: PublishGateGoalIssue[];
    }
  | {
      mode: "degraded";
      activity: Activity;
      message: string;
      issues: PublishGateGoalIssue[];
    };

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

function getPrepTodoActionIcon(todo: ChapterPrepTodoItem) {
  if (todo.actionKind === "upload_deck") return Upload;
  if (todo.actionKind === "open_deck_script") {
    return todo.actionLabel?.includes("配音") ? Mic : Pencil;
  }
  if (todo.actionKind === "open_deck_inserted") return ListTodo;
  if (todo.actionKind === "create_practice" || todo.actionKind === "create_assessment") {
    return Plus;
  }
  if (todo.actionKind === "publish_activity") return Send;
  if (todo.actionKind === "open_jobs") return RefreshCw;
  if (todo.actionKind === "open_release") return CalendarDays;
  return ArrowRight;
}

function resolveChapterMapVisual(chapter: Chapter) {
  const isFixed =
    chapter.map_mode === "fixed_hub" || (!chapter.map_mode && chapter.order_index === 1);
  if (isFixed) {
    return {
      isFixed: true,
      swatches: THEME_SWATCHES.fixed_hub,
      name: "经典青松主镇",
      meta: "56×44 格 · 新生统一引导动线",
    };
  }
  const themeId: ChapterMapThemeId =
    chapter.map_config?.theme ?? defaultThemeForChapterOrder(chapter.order_index || 2);
  const spec = THEME_MAP[themeId] ?? THEME_MAP.spring_academy;
  const scaleSpec =
    SCALE_MODES.find((s) => s.id === chapter.map_config?.scale_mode) ?? SCALE_MODES[0];
  const seed = chapter.map_config?.seed ? `种子 ${chapter.map_config.seed}` : "默认种子";
  return {
    isFixed: false,
    swatches: THEME_SWATCHES[themeId] ?? THEME_SWATCHES.spring_academy,
    name: spec.name,
    meta: `${scaleSpec.label} · ${seed}`,
  };
}

// =========================================================================
// Inline Modals: Attach Existing Material, Threshold Editor, Star Rules,
// and Activity Questions Preview
// =========================================================================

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

type ThresholdPreset = "none" | "relaxed" | "standard" | "strict" | "custom";

function detectThresholdPreset(
  saved: number | null | undefined,
  requiredCount: number,
): ThresholdPreset {
  if (saved === null || saved === undefined) return "standard";
  if (requiredCount === 0) return saved === 0 ? "standard" : "custom";
  if (saved === 0) return "none";
  if (saved === requiredCount) return "relaxed";
  if (saved === 3 * requiredCount) return "strict";
  return "custom";
}

function ChapterThresholdDialog({
  chapter,
  chapterNumber,
  requiredCount,
  maxStars,
  onClose,
  onSaved,
}: {
  chapter: Chapter;
  chapterNumber: number;
  requiredCount: number;
  maxStars: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const savedThreshold = chapter.boss_star_threshold ?? null;
  const defaultThreshold = 2 * requiredCount;
  const savedOutOfRange = savedThreshold !== null && savedThreshold > maxStars;

  const [preset, setPreset] = useState<ThresholdPreset>(() =>
    detectThresholdPreset(savedThreshold, requiredCount),
  );
  const [customValue, setCustomValue] = useState<string>(() =>
    String(savedThreshold ?? defaultThreshold),
  );
  const [rulesOpen, setRulesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const parsedCustom = customValue.trim() === "" ? Number.NaN : Number(customValue);
  const customValid =
    Number.isInteger(parsedCustom) && parsedCustom >= 0 && parsedCustom <= maxStars;

  const targetThreshold: number | null =
    preset === "standard"
      ? null
      : preset === "none"
        ? 0
        : preset === "relaxed"
          ? requiredCount
          : preset === "strict"
            ? maxStars
            : customValid
              ? parsedCustom
              : null;

  const isDirty =
    preset === "custom"
      ? !customValid || parsedCustom !== savedThreshold
      : targetThreshold !== savedThreshold;

  const presets: {
    key: ThresholdPreset;
    label: string;
    detail: string;
    description: string;
    disabled?: boolean;
  }[] = [
    { key: "none", label: "不设门槛", detail: "0★", description: "学生可直接挑战测验" },
    {
      key: "relaxed",
      label: "宽松（1/3）",
      detail: `${requiredCount}★`,
      description: "平均每项 1★",
      disabled: requiredCount === 0,
    },
    {
      key: "standard",
      label: "标准（2/3）· 默认",
      detail: `${defaultThreshold}★`,
      description: "平均每项 2★，推荐",
    },
    {
      key: "strict",
      label: "严格满星",
      detail: `${maxStars}★`,
      description: "所有必做拿满 3★",
      disabled: requiredCount === 0,
    },
    {
      key: "custom",
      label: "自定义",
      detail: `0–${maxStars}★`,
      description: "指定本章测验解锁所需的具体星数",
    },
  ];

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (preset === "custom" && !customValid) {
      setError(`自定义门槛须为 0 至 ${maxStars} 之间的整数。`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await updateChapterProgression(chapter.id, targetThreshold);
      toast.add({
        title:
          targetThreshold === null
            ? `已恢复标准门槛（默认 ${defaultThreshold}★）`
            : `章节测验门槛已保存为 ${targetThreshold}★`,
        type: "success",
      });
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>章节测验门槛</DialogTitle>
          <DialogDescription>
            第 {chapterNumber} 章学生累计星数达到门槛后解锁本章测验。必做 {requiredCount} 项，满{" "}
            {maxStars}★；选做任务的星星可补位。
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" inert={busy}>
          <ErrorNotice message={error} />
          {savedOutOfRange && (
            <p
              role="status"
              className="rounded-md border border-amber-300 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
            >
              当前已保存的测验门槛（{savedThreshold}★）超出本章必做满星上限（{maxStars}★），请重新选择档位并保存。
            </p>
          )}
          <fieldset className="mode-options">
            <legend className="sr-only">测验门槛档位</legend>
            <div className="mode-choices">
              {presets.map((item) => {
                const checked = preset === item.key;
                const disabled = busy || Boolean(item.disabled);
                return (
                  <label
                    key={item.key}
                    className={disabled ? "cursor-not-allowed opacity-50" : undefined}
                  >
                    <input
                      type="radio"
                      name="threshold-preset"
                      className="mr-3 shrink-0"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => {
                        setPreset(item.key);
                        setError("");
                        if (item.key === "custom") {
                          const base = targetThreshold ?? defaultThreshold;
                          setCustomValue(String(Math.min(maxStars, Math.max(0, base))));
                        }
                      }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <strong className="font-medium text-foreground">{item.label}</strong>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          {item.detail}
                        </span>
                      </span>
                      <small>{item.description}</small>
                      {item.key === "custom" && checked && (
                        <span className="mt-2 flex items-center gap-1.5">
                          <Input
                            type="number"
                            aria-label="自定义门槛星数"
                            className="h-8 w-20 font-mono text-sm tabular-nums"
                            min={0}
                            max={maxStars}
                            step={1}
                            disabled={busy}
                            value={customValue}
                            onChange={(e) => {
                              setCustomValue(e.target.value);
                              setError("");
                            }}
                          />
                          <span className="text-xs text-muted-foreground tabular-nums">
                            / {maxStars}★
                          </span>
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <Collapsible
            open={rulesOpen}
            onOpenChange={setRulesOpen}
            className="rounded-lg border bg-muted/20"
          >
            <CollapsibleTrigger
              type="button"
              className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
            >
              <span>查看计星规则</span>
              <ChevronDown
                className={cn(
                  "size-3.5 shrink-0 transition-transform duration-150",
                  rulesOpen && "rotate-180",
                )}
              />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="border-t px-3 py-2.5">
                <StarRulesContent />
              </div>
            </CollapsibleContent>
          </Collapsible>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button
              type="submit"
              disabled={busy || !isDirty || (preset === "custom" && !customValid)}
            >
              <Save /> {busy ? "保存中…" : "保存门槛"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface PreviewQuestionItem {
  id: string;
  title: string;
  kind: string;
  prompt: string;
  difficulty?: string | null;
  kpTitles: string[];
}

function ActivityQuestionsPreviewDialog({
  courseId,
  chapterId,
  activity,
  chapterPoints,
  onClose,
  onEdit,
}: {
  courseId: number;
  chapterId: number;
  activity: Activity;
  chapterPoints: KnowledgePointItem[];
  onClose: () => void;
  onEdit: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState<PreviewQuestionItem[]>([]);

  const isGoalPractice =
    activity.kind === "practice" &&
    activity.practice_kind !== "programming" &&
    Boolean(activity.practice_rules?.goals?.length);

  const kpTitleMap = useMemo(
    () => new Map(chapterPoints.map((kp) => [kp.id, cleanGraphLabel(kp.title)])),
    [chapterPoints],
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api
      .get<QuestionCandidate[]>(
        scoped(`/teacher/chapters/${chapterId}/question-candidates`, courseId),
        controller.signal,
      )
      .then(async (candidates) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(candidates) ? candidates : [];
        const byId = new Map(list.map((q) => [q.id, q]));

        if (isGoalPractice) {
          const targetKpIds = new Set(
            (activity.practice_rules?.goals ?? []).map((g) => g.knowledge_point_id),
          );
          const matched = list
            .filter(
              (q) =>
                q.status === "ready" &&
                q.kind !== "python" &&
                q.usage !== "assessment" &&
                q.usage !== "inserted_page" &&
                q.knowledge_point_ids.some((kid) => targetKpIds.has(kid)),
            )
            .slice(0, 30)
            .map((q) => ({
              id: q.id,
              title: q.title,
              kind: q.kind,
              prompt: q.prompt_preview ?? "",
              difficulty: q.difficulty,
              kpTitles: q.knowledge_point_ids
                .map((kid) => kpTitleMap.get(kid))
                .filter((v): v is string => Boolean(v)),
            }));
          setQuestions(matched);
          return;
        }

        const out: PreviewQuestionItem[] = [];
        const missingIds: string[] = [];
        for (const qid of activity.question_ids) {
          const hit = byId.get(qid);
          if (hit) {
            out.push({
              id: hit.id,
              title: hit.title,
              kind: hit.kind,
              prompt: hit.prompt_preview ?? "",
              difficulty: hit.difficulty,
              kpTitles: hit.knowledge_point_ids
                .map((kid) => kpTitleMap.get(kid))
                .filter((v): v is string => Boolean(v)),
            });
          } else {
            missingIds.push(qid);
          }
        }
        if (missingIds.length > 0) {
          const fetched = await Promise.allSettled(
            missingIds.slice(0, 15).map((qid) =>
              api.get<Question>(
                scoped(`/teacher/questions/${encodeURIComponent(qid)}`, courseId),
                controller.signal,
              ),
            ),
          );
          if (controller.signal.aborted) return;
          for (const res of fetched) {
            if (res.status === "fulfilled" && res.value) {
              const q = res.value;
              out.push({
                id: q.id,
                title: q.title,
                kind: q.kind,
                prompt: q.prompt,
                kpTitles: q.knowledge_point_ids
                  .map((kid) => kpTitleMap.get(kid))
                  .filter((v): v is string => Boolean(v)),
              });
            }
          }
        }
        // Preserve original activity.question_ids order
        const outById = new Map(out.map((item) => [item.id, item]));
        const ordered = activity.question_ids
          .map((qid) => outById.get(qid))
          .filter((item): item is PreviewQuestionItem => Boolean(item));
        setQuestions(ordered);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(cause));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [activity, chapterId, courseId, isGoalPractice, kpTitleMap]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>预览题目 · {activity.title}</DialogTitle>
          <DialogDescription>
            {isGoalPractice
              ? `按知识点自动抽题：共 ${(activity.practice_rules?.goals ?? []).length} 个知识点目标（下方展示当前可用题池）`
              : `固定题单：共 ${activity.question_ids.length} 道题目`}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
          <ErrorNotice message={error} />

          {isGoalPractice && activity.practice_rules?.goals && (
            <div className="flex flex-wrap gap-1.5 rounded-lg border bg-muted/20 p-2.5 text-xs">
              {activity.practice_rules.goals.map((g) => (
                <Badge key={g.knowledge_point_id} variant="secondary" className="tabular-nums">
                  {kpTitleMap.get(g.knowledge_point_id) ?? `知识点 #${g.knowledge_point_id}`} · 每轮{" "}
                  {g.total} 题
                </Badge>
              ))}
            </div>
          )}

          {loading ? (
            <TableSkeleton rows={4} />
          ) : questions.length === 0 ? (
            <Empty
              title={isGoalPractice ? "题池暂无匹配的可用题目" : "当前活动尚未配置题目"}
              description="可点击下方「编辑 / 组题」进入向导选题或使用 AI 补题。"
            />
          ) : (
            <ol className="space-y-2">
              {questions.map((q, idx) => (
                <li
                  key={q.id}
                  className="rounded-lg border bg-card p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-semibold text-muted-foreground tabular-nums">
                      {idx + 1}
                    </span>
                    <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
                      {kinds[q.kind as keyof typeof kinds] ?? q.kind}
                    </Badge>
                    {q.difficulty && (
                      <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                        难度：{q.difficulty}
                      </Badge>
                    )}
                    <span className="font-semibold text-foreground">{q.title}</span>
                  </div>
                  {q.prompt && (
                    <p className="mt-1.5 line-clamp-3 leading-relaxed text-muted-foreground whitespace-pre-wrap">
                      {q.prompt}
                    </p>
                  )}
                  {q.kpTitles.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {q.kpTitles.map((kpName) => (
                        <span
                          key={kpName}
                          className="rounded bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                        >
                          {kpName}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>

        <DialogFooter className="shrink-0">
          <Button type="button" variant="outline" onClick={onClose}>
            <X /> 关闭
          </Button>
          <Button
            type="button"
            onClick={() => {
              onClose();
              onEdit();
            }}
          >
            <Pencil /> {activity.kind === "assessment" ? "编辑 / 换题" : "编辑 / 组题"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// =========================================================================
// Stage 1 Deck Row & List (D3)
// =========================================================================

interface MergedDeckRow {
  task: ChapterMaterialTask;
  material: Material | null;
}

function DeckRowItem({
  entry,
  busy,
  sortable,
  videoInfo,
  liveVideoJob,
  onOpenDeck,
  onOpenDeckPanel,
  onEditRule,
  onChangeRole,
  onPreview,
  onEditMaterial,
  onRetryMaterial,
  onDetachMaterial,
  onDeleteMaterial,
}: {
  entry: MergedDeckRow;
  busy: boolean;
  sortable: boolean;
  videoInfo?: CourseVideoItem;
  liveVideoJob?: CourseStudioJob | null;
  onOpenDeck: (material: Material) => void;
  onOpenDeckPanel: (material: Material, panel: FocusInspectorPanel) => void;
  onEditRule: (task: ChapterMaterialTask) => void;
  onChangeRole: (task: ChapterMaterialTask, role: "required" | "optional") => void;
  onPreview: (material: Material) => void;
  onEditMaterial: (material: Material) => void;
  onRetryMaterial: (material: Material) => void;
  onDetachMaterial: (material: Material) => void;
  onDeleteMaterial: (material: Material) => void;
}) {
  const { task, material } = entry;
  const drag = useSortable({ id: task.material_id, disabled: busy || !sortable });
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

  const hasScriptStats = Boolean(videoInfo && videoInfo.total_pages > 0);
  const acceptedPages = videoInfo?.accepted_pages ?? 0;
  const totalPages = videoInfo?.total_pages ?? 0;
  const unacceptedPages = Math.max(0, totalPages - acceptedPages);
  const isScriptDone = hasScriptStats && unacceptedPages === 0;

  const videoStatus = getDeckVideoStatus(videoInfo, liveVideoJob);
  const videoChipLabel =
    videoStatus.state === "ready"
      ? "视频已就绪"
      : videoStatus.state === "failed"
        ? "视频合成失败"
        : videoStatus.state === "stale"
          ? "视频待更新"
          : videoStatus.state === "running"
            ? "视频合成中…"
            : "未合成视频";
  const videoChipClass =
    videoStatus.state === "ready"
      ? "border-emerald-300/70 bg-emerald-50/70 text-emerald-700 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-300"
      : videoStatus.state === "failed"
        ? "border-destructive/40 bg-destructive/10 text-destructive"
        : videoStatus.state === "stale"
          ? "border-amber-300/70 bg-amber-50/70 text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-300"
          : videoStatus.state === "running"
            ? "border-blue-300/70 bg-blue-50/70 text-blue-700 dark:border-blue-700/60 dark:bg-blue-950/30 dark:text-blue-300"
            : "border-border bg-muted/30 text-muted-foreground hover:text-foreground";

  return (
    <li
      ref={drag.setNodeRef}
      style={{
        transform: CSS.Transform.toString(drag.transform),
        transition: drag.transition,
      }}
      data-dragging={drag.isDragging || undefined}
      className="group/row flex flex-wrap items-center gap-2.5 px-2 py-2.5 transition-colors hover:bg-muted/35 data-[dragging]:relative data-[dragging]:z-10 data-[dragging]:rounded-md data-[dragging]:bg-accent/80 data-[dragging]:shadow-sm"
    >
      {/* Drag-and-drop reorder grip */}
      {sortable && (
        <Button
          ref={drag.setActivatorNodeRef}
          {...drag.attributes}
          {...drag.listeners}
          type="button"
          size="icon-sm"
          variant="ghost"
          className="task-row-grip size-7 shrink-0 touch-none cursor-grab text-muted-foreground/75 transition-opacity hover:text-foreground group-hover/row:opacity-100 active:cursor-grabbing"
          disabled={busy}
          aria-label={`拖动排序：${task.title}`}
          title="拖动排序"
        >
          <GripVertical />
        </Button>
      )}

      {/* Kind tag */}
      <Badge variant="outline" className="h-6 shrink-0 gap-1 px-2 text-[11px] font-semibold">
        {isPpt ? (
          <Presentation className="size-3 text-muted-foreground" aria-hidden="true" />
        ) : (
          <FileText className="size-3 text-muted-foreground" aria-hidden="true" />
        )}
        {isPpt ? "PPT" : "PDF"}
      </Badge>

      {/* Main title + 4 status pills */}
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
          {status !== "ready" && (
            <Badge
              variant={status === "failed" || status === "missing" ? "destructive" : "secondary"}
              className="h-4.5 px-1.5 text-[10px]"
            >
              {materialStatusLabel(status)}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {/* Pill 1: Reading rule */}
          <button
            type="button"
            disabled={busy}
            onClick={() => onEditRule(task)}
            title="点击修改阅读要求"
            className="inline-flex items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            <Clock className="size-3" aria-hidden="true" />
            <span>{formatReadingRuleConcise(task.rule)}</span>
          </button>

          {/* Pill 2: Script acceptance progress */}
          {hasScriptStats &&
            (material && isReady ? (
              <button
                type="button"
                data-script-status={isScriptDone ? "done" : "pending"}
                onClick={() => onOpenDeckPanel(material, "script")}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 tabular-nums transition-colors",
                  isScriptDone
                    ? "border-emerald-200 bg-emerald-50 font-medium text-emerald-700 hover:bg-emerald-100/70 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-amber-300/70 bg-amber-50/70 text-amber-800 hover:bg-amber-100/60 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-300",
                )}
              >
                {isScriptDone && <Check className="size-3 shrink-0" aria-hidden="true" />}
                讲稿 {acceptedPages}/{totalPages}
                {unacceptedPages > 0 ? ` · ${unacceptedPages} 待审` : ""}
              </button>
            ) : (
              <span
                data-script-status={isScriptDone ? "done" : "pending"}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 tabular-nums",
                  isScriptDone
                    ? "border-emerald-200 bg-emerald-50 font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "bg-muted/30 text-muted-foreground",
                )}
              >
                {isScriptDone && <Check className="size-3 shrink-0" aria-hidden="true" />}
                讲稿 {acceptedPages}/{totalPages}
              </span>
            ))}

          {/* Pill 3: Inserted quiz count */}
          {material && isReady ? (
            <button
              type="button"
              onClick={() => onOpenDeckPanel(material, "inserted")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 tabular-nums transition-colors",
                inlineCount > 0
                  ? "border-emerald-300/70 bg-emerald-50/70 font-medium text-emerald-700 dark:border-emerald-700/60 dark:bg-emerald-950/30 dark:text-emerald-300"
                  : "border-border bg-muted/30 text-muted-foreground hover:text-foreground",
              )}
            >
              {inlineCount > 0 ? `随堂 ${inlineCount} 题` : "无随堂"}
            </button>
          ) : (
            <span className="inline-flex items-center rounded-md border bg-muted/30 px-1.5 py-0.5 text-muted-foreground tabular-nums">
              {inlineCount > 0 ? `随堂 ${inlineCount} 题` : "无随堂"}
            </span>
          )}

          {/* Pill 4: Video status */}
          {material && isReady ? (
            <button
              type="button"
              onClick={() => onOpenDeckPanel(material, "video")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition-colors",
                videoChipClass,
              )}
            >
              {videoChipLabel}
            </button>
          ) : null}
        </div>
      </div>

      {/* Right ops: 1-click 必做 | 选做 segmented toggle + 精编课件 + overflow menu */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div
          role="group"
          aria-label={`${task.title}必做或选做`}
          title="必做计入门槛；选做可补星"
          className="inline-flex items-center rounded-md border bg-muted/40 p-0.5 text-[11px]"
        >
          <button
            type="button"
            disabled={busy}
            aria-pressed={isRequired}
            onClick={() => onChangeRole(task, "required")}
            className={cn(
              "rounded px-2 py-0.5 font-medium transition-colors",
              isRequired
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            必做
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={!isRequired}
            onClick={() => onChangeRole(task, "optional")}
            className={cn(
              "rounded px-2 py-0.5 font-medium transition-colors",
              !isRequired
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            选做
          </button>
        </div>

        {material && (
          <Button
            type="button"
            size="xs"
            variant="secondary"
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
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onClick={() => onEditRule(task)}>
              <Clock /> 阅读要求
            </DropdownMenuItem>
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
              <DropdownMenuItem onClick={() => onDetachMaterial(material)}>
                <Unlink /> 移出本章（保留资料）
              </DropdownMenuItem>
            )}
            {material && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onDeleteMaterial(material)}
                >
                  <Trash2 /> 删除资料…
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function ChapterDecksList({
  courseId,
  chapterId,
  allTasks,
  materialsById,
  chapterMaterials,
  videosByMaterialId,
  liveVideoJobsByMaterialId,
  onReload,
  onOpenDeck,
  onOpenDeckPanel,
  onPreview,
  onEditMaterial,
  onRetryMaterial,
  onDetachMaterial,
  onDeleteMaterial,
}: {
  courseId: number;
  chapterId: number;
  allTasks: ChapterMaterialTask[];
  materialsById: Map<number, Material>;
  chapterMaterials: Material[];
  videosByMaterialId: Map<number, CourseVideoItem>;
  liveVideoJobsByMaterialId: Map<number, CourseStudioJob>;
  onReload: () => void;
  onOpenDeck: (material: Material) => void;
  onOpenDeckPanel: (material: Material, panel: FocusInspectorPanel) => void;
  onPreview: (material: Material) => void;
  onEditMaterial: (material: Material) => void;
  onRetryMaterial: (material: Material) => void;
  onDetachMaterial: (material: Material) => void;
  onDeleteMaterial: (material: Material) => void;
}) {
  const [editingRule, setEditingRule] = useState<ChapterMaterialTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingOrder, setPendingOrder] = useState<{
    original: ChapterMaterialTask[];
    orderedIds: number[];
  } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const deckEntries = useMemo<MergedDeckRow[]>(() => {
    const fromTasks = allTasks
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
  }, [allTasks, materialsById, chapterMaterials]);

  const visibleEntries = useMemo(() => {
    if (!pendingOrder || pendingOrder.original !== allTasks) return deckEntries;
    const byId = new Map(deckEntries.map((entry) => [entry.task.material_id, entry]));
    const ordered: MergedDeckRow[] = [];
    for (const id of pendingOrder.orderedIds) {
      const hit = byId.get(id);
      if (hit) {
        ordered.push(hit);
        byId.delete(id);
      }
    }
    for (const rest of byId.values()) ordered.push(rest);
    return ordered;
  }, [pendingOrder, allTasks, deckEntries]);

  const starTaskIdSet = useMemo(
    () =>
      new Set(
        allTasks
          .filter((row) => isStarCoursewareKind(row.kind))
          .map((row) => row.material_id),
      ),
    [allTasks],
  );
  const canDragReorder =
    visibleEntries.length > 1 &&
    visibleEntries.every((entry) => starTaskIdSet.has(entry.task.material_id));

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
      toast.add({
        title: `已将「${task.title}」设为${role === "required" ? "必做" : "选做"}`,
        type: "success",
      });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function commitMoveDeck(from: number, to: number) {
    if (
      busy ||
      from < 0 ||
      to < 0 ||
      from >= visibleEntries.length ||
      to >= visibleEntries.length ||
      from === to
    ) {
      return;
    }
    const currentIds = visibleEntries.map((entry) => entry.task.material_id);
    const nextIds = arrayMove(currentIds, from, to);
    const taskById = new Map(allTasks.map((row) => [row.material_id, row]));
    const reorderedDecks = nextIds
      .map((id) => taskById.get(id))
      .filter((row): row is ChapterMaterialTask => Boolean(row));
    if (reorderedDecks.length !== starTaskIdSet.size) return;

    let cursor = 0;
    const orderedAll = allTasks.map((row) =>
      isStarCoursewareKind(row.kind) ? reorderedDecks[cursor++] : row,
    );
    setBusy(true);
    setError("");
    setPendingOrder({ original: allTasks, orderedIds: nextIds });
    try {
      await api.put(scoped(`/teacher/chapters/${chapterId}/material-tasks/order`, courseId), {
        previous: allTasks.map((row) => row.material_id),
        ordered: orderedAll.map((row) => row.material_id),
      });
    } catch (cause) {
      setPendingOrder(null);
      setError(errorMessage(cause));
    } finally {
      onReload();
      setBusy(false);
    }
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (busy || !over || active.id === over.id) return;
    const from = visibleEntries.findIndex((entry) => entry.task.material_id === active.id);
    const to = visibleEntries.findIndex((entry) => entry.task.material_id === over.id);
    void commitMoveDeck(from, to);
  }

  if (visibleEntries.length === 0) return null;

  return (
    <>
      <ErrorNotice message={error} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "按空格键拾取课件，上下方向键移动，再按空格键放下，或按 Esc 取消。",
          },
        }}
      >
        <SortableContext
          items={visibleEntries.map((entry) => entry.task.material_id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="divide-y border-y">
            {visibleEntries.map((entry) => (
              <DeckRowItem
                key={entry.task.material_id}
                entry={entry}
                busy={busy}
                sortable={canDragReorder}
                videoInfo={videosByMaterialId.get(entry.task.material_id)}
                liveVideoJob={liveVideoJobsByMaterialId.get(entry.task.material_id)}
                onOpenDeck={onOpenDeck}
                onOpenDeckPanel={onOpenDeckPanel}
                onEditRule={setEditingRule}
                onChangeRole={(task, role) => void handleRoleChange(task, role)}
                onPreview={onPreview}
                onEditMaterial={onEditMaterial}
                onRetryMaterial={onRetryMaterial}
                onDetachMaterial={onDetachMaterial}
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

// =========================================================================
// Unassigned Materials View
// =========================================================================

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
      className="min-h-0 flex-1 overflow-y-auto px-6 py-5 pb-12 lg:px-10 lg:py-7 [scrollbar-width:thin]"
    >
      <div className="mx-auto w-full max-w-[1160px] space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="size-5 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-xl font-bold tracking-tight">未归类资料</h2>
            <Badge variant={materials.length > 0 ? "warning" : "secondary"} className="tabular-nums">
              {materials.length} 份
            </Badge>
          </div>
          <Button type="button" size="sm" onClick={onUpload}>
            <Upload /> 上传资料
          </Button>
        </header>

        {materials.length === 0 ? (
          <div className="rounded-lg border border-dashed py-12">
            <Empty
              title="所有资料均已归入章节"
              description="上传新资料时若未指定章节且未匹配到章名，会暂时存放在这里方便统一分配。"
            />
          </div>
        ) : (
          <ul className="divide-y border-y">
            {materials.map((mat) => {
              const isDeck = isStarCoursewareKind(mat.kind);
              const isPpt = mat.kind.trim().toLowerCase() === "presentation";
              const isVideo = mat.kind.trim().toLowerCase() === "video";
              const busy = assigningId === mat.id;
              return (
                <li
                  key={mat.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-2 py-3 transition-colors hover:bg-muted/35"
                >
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
                          {formatChapterLabel(ch.title, ch.order_index ?? idx + 1, " · ")}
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
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

// =========================================================================
// Main ChapterStudioPage
// =========================================================================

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
  resetFocusSeq,
  onViewChange,
  onOpenRelease,
  onOpenAssessments,
  onOpenInbox,
  onOpenTownPreview,
}: ChapterStudioPageProps) {
  const initialSearch = routeSearch ?? location.search;
  const initialParsed = useMemo(() => parseStudioRouteParams(initialSearch), [initialSearch]);

  const initialResolvedView: ChapterStudioView = initialView ?? initialParsed.view ?? "chapter";
  const [urlSearch, setUrlSearch] = useState(initialSearch);
  const [view, setView] = useState<ChapterStudioView>(initialResolvedView);
  const [railOpen, setRailOpen] = useState(() => initialResolvedView !== "graph");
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
  const [requestedFocusPanel, setRequestedFocusPanel] = useState<{
    panel: FocusInspectorPanel;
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

  const [prepShowAll, setPrepShowAll] = useState(false);
  const [kpsInitialOnlyZero, setKpsInitialOnlyZero] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);
  const [chapterDialog, setChapterDialog] = useState<{
    open: boolean;
    editing: Chapter | null;
  }>({ open: false, editing: null });
  const [deletingChapter, setDeletingChapter] = useState<Chapter | null>(null);
  const [attachChapter, setAttachChapter] = useState<Chapter | null>(null);
  const [mapChapter, setMapChapter] = useState<Chapter | null>(null);
  const [thresholdDialogOpen, setThresholdDialogOpen] = useState(false);
  const [starRulesOpen, setStarRulesOpen] = useState(false);
  const [focusRuleTask, setFocusRuleTask] = useState<ChapterMaterialTask | null>(null);
  const [wizardState, setWizardState] = useState<{
    open: boolean;
    editing: Activity | null;
    initialKind: "objective" | "programming" | "assessment";
  }>({ open: false, editing: null, initialKind: "objective" });
  const [previewActivity, setPreviewActivity] = useState<Activity | null>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [previewData, setPreviewData] = useState<MaterialPreview | null>(null);
  const [listening, setListening] = useState<{
    material: Material;
    initialPage?: number | null;
  } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [enteringTown, setEnteringTown] = useState(false);
  const [reorderingChapter, setReorderingChapter] = useState(false);
  const [updatingActivityId, setUpdatingActivityId] = useState<string | null>(null);
  const [publishGate, setPublishGate] = useState<PublishGateState | null>(null);
  const [extractBusy, setExtractBusy] = useState(false);
  const [pendingDrop, setPendingDrop] = useState<{
    chapterId: number;
    files: File[];
  } | null>(null);
  const [materialDialogAutoBatch, setMaterialDialogAutoBatch] = useState(false);

  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const appliedDeepLinkRef = useRef<string | null>(null);
  const lastSyncedUrlSearchRef = useRef(initialSearch);
  const activityActionBusyRef = useRef(false);
  const lastResetFocusSeqRef = useRef(resetFocusSeq ?? 0);
  const prevInitialViewRef = useRef(initialView);

  const syncLocalNavigation = useCallback(
    (nextView: ChapterStudioView, extra?: Record<string, string>) => {
      const nextSearch = buildStudioSearch(courseId, extra);
      lastSyncedUrlSearchRef.current = nextSearch;
      setUrlSearch(nextSearch);
      onViewChange?.(nextView, extra);
    },
    [courseId, onViewChange],
  );

  // Sync external routeSearch / initialView / resetFocusSeq
  useEffect(() => {
    if (routeSearch !== undefined) {
      setUrlSearch(routeSearch);
    }
  }, [routeSearch]);

  useEffect(() => {
    if (initialView === prevInitialViewRef.current) return;
    const prevView = prevInitialViewRef.current;
    prevInitialViewRef.current = initialView;
    if (!initialView) return;
    const parsed = parseStudioRouteParams(routeSearch ?? location.search);
    const resolvedView: ChapterStudioView =
      initialView === "chapter" &&
      (parsed.view === "unassigned" || parsed.view === "kps")
        ? parsed.view
        : initialView;
    setView(resolvedView);
    if (resolvedView === "graph") {
      setRailOpen(false);
    } else if (prevView === "graph") {
      setRailOpen(true);
    }
    if (resolvedView !== "chapter") {
      setSelectedMaterialId(null);
    }
  }, [initialView, routeSearch]);

  useEffect(() => {
    if (resetFocusSeq !== undefined && resetFocusSeq !== lastResetFocusSeqRef.current) {
      lastResetFocusSeqRef.current = resetFocusSeq;
      setSelectedMaterialId(null);
      setRequestedTab(null);
      setRequestedFocusPanel(null);
      setRequestedPage(null);
      setView("chapter");
    }
  }, [resetFocusSeq]);

  useEffect(() => {
    const onPopState = () => {
      appliedDeepLinkRef.current = null;
      const nextSearch = location.search;
      setUrlSearch(nextSearch);
      const parsed = parseStudioRouteParams(nextSearch);
      if (!parsed.materialId) {
        setSelectedMaterialId(null);
      }
      if (parsed.view) {
        setView(parsed.view);
        if (parsed.view === "graph") setRailOpen(false);
      } else if (initialView) {
        setView(initialView);
        if (initialView === "graph") setRailOpen(false);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [initialView]);

  // Core data resources
  const course = useResource<Course>(scoped("/teacher/catalog", courseId));
  const matResource = useResource<MaterialsPayload>(scoped("/teacher/materials", courseId));
  const knowledge = useResource<KnowledgeOverview>(
    `/teacher/courses/${courseId}/course-studio/knowledge`,
  );
  const videosRes = useResource<CourseVideosResponse>(
    `/teacher/courses/${courseId}/course-studio/videos`,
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
  const reloadVideos = videosRes.reload;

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
  // 在「全课知识图谱」视图下由 KnowledgeGraph 自身管理任务队列，避免双路并发轮询；
  // 并且仅在存在 running/queued 任务时维持定时轮询，空闲时立即停止。
  const [taskRev, setTaskRev] = useState(0);
  const taskList = useGraphData<TaskSnapshot[]>(
    view === "graph" && !tasksOpen ? null : scoped("/teacher/course-graph/tasks", courseId),
    taskRev,
    4000,
    { shouldPoll: hasActiveCourseGraphTasks },
  );
  const refreshTasks = useCallback(() => setTaskRev((n) => n + 1), []);
  const taskCommands = useTaskCommands(courseId, refreshTasks);
  const taskJobs = useMemo(
    () => (Array.isArray(taskList?.data) ? taskList.data : []),
    [taskList?.data],
  );
  const failedTaskJobs = useMemo(
    () =>
      taskJobs.filter(
        (j) => !j.running && !j.queued && (j.status === "failed" || j.status === "interrupted"),
      ),
    [taskJobs],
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
    if (finishedAny) {
      reloadKnowledge();
      reloadVideos();
    }
  }, [taskJobs, reloadKnowledge, reloadVideos]);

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
      } else if (job.kind === "video_export") {
        reloadVideos();
      }
    },
    [reloadKnowledge, reloadVideos],
  );
  const handleStudioJobFailed = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind === "knowledge_extract" && job.status !== "cancelled") {
        toast.add({
          title: "知识点抽取失败",
          description: job.error || "请检查 AI 模型配置后重试",
          type: "error",
        });
      } else if (job.kind === "video_export") {
        reloadVideos();
      }
    },
    [reloadVideos],
  );
  const studioJobs = useCourseStudioJobs(courseId, handleStudioJobDone, handleStudioJobFailed);

  // Videos map & live video job map
  const videosByMaterialId = useMemo(() => {
    const map = new Map<number, CourseVideoItem>();
    for (const item of videosRes.data?.items ?? []) {
      map.set(item.material_id, item);
    }
    return map;
  }, [videosRes.data]);

  const liveVideoJobsByMaterialId = useMemo(() => {
    const map = new Map<number, CourseStudioJob>();
    for (const job of studioJobs.jobs) {
      if (job.kind !== "video_export") continue;
      const match = /^video_export:m:(\d+)$/.exec(job.scope_key);
      if (!match) continue;
      const mid = Number(match[1]);
      if (!map.has(mid)) map.set(mid, job);
    }
    return map;
  }, [studioJobs.jobs]);

  const attentionVideosCount = useMemo(() => {
    let count = 0;
    for (const mat of materials) {
      if (!isStarCoursewareKind(mat.kind)) continue;
      const vs = getDeckVideoStatus(
        videosByMaterialId.get(mat.id),
        liveVideoJobsByMaterialId.get(mat.id),
      );
      if (vs.state === "stale" || vs.state === "failed") count += 1;
    }
    return count;
  }, [materials, videosByMaterialId, liveVideoJobsByMaterialId]);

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
  const chapters = useMemo(
    () =>
      [...(course.data?.chapters ?? [])].sort(
        (a, b) => (a.order_index ?? 0) - (b.order_index ?? 0) || a.id - b.id,
      ),
    [course.data?.chapters],
  );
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
    reloadVideos();
  }, [reloadCourse, reloadMaterials, reloadKnowledge, reloadMaterialTasks, reloadVideos]);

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

  useEffect(() => {
    if (!pendingDrop || !materialEditor.open || materialEditor.editing !== null) return;
    materialEditor.setChapterIds([pendingDrop.chapterId]);
    materialEditor.selectFiles(pendingDrop.files);
    setPendingDrop(null);
  }, [pendingDrop, materialEditor]);

  function openUploadDialog(chapterId?: number) {
    setMaterialDialogAutoBatch(false);
    materialEditor.edit(null);
    if (chapterId) {
      materialEditor.setChapterIds([chapterId]);
    }
  }

  function openBatchImportDialog() {
    setMaterialDialogAutoBatch(true);
    materialEditor.edit(null);
    materialEditor.setChapterIds([]);
  }

  function editMaterial(mat: Material) {
    setMaterialDialogAutoBatch(false);
    materialEditor.edit(mat);
  }

  function handleDropFilesToChapter(chapter: Chapter, files: File[]) {
    setMaterialDialogAutoBatch(false);
    materialEditor.edit(null);
    materialEditor.setChapterIds([chapter.id]);
    setPendingDrop({ chapterId: chapter.id, files });
  }

  const activityDelete = useTableDelete<Activity>(
    (a) => scoped(`/teacher/activities/${encodeURIComponent(a.id)}`, courseId),
    reloadCourse,
    { courseId, kind: () => "activity" },
  );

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

  async function handleDetachMaterial(mat: Material, chapterId: number) {
    try {
      await api.put(scoped(`/teacher/materials/${mat.id}`, courseId), {
        title: mat.title,
        chapter_ids: mat.chapter_ids.filter((id) => id !== chapterId),
      });
      toast.add({
        title: `已将「${mat.title}」移出本章`,
        description: "资料仍保留在课程资料库（或未归类资料）中。",
        type: "success",
      });
      reloadAll();
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    }
  }

  // Chapter reordering via 3-step PUT swap to respect unique (course_instance_id, order_index)
  async function handleMoveChapter(chapter: Chapter, direction: -1 | 1) {
    if (reorderingChapter) return;
    const idx = chapters.findIndex((c) => c.id === chapter.id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= chapters.length) return;
    const target = chapters[swapIdx];
    const orderA = chapter.order_index ?? idx + 1;
    const orderB = target.order_index ?? swapIdx + 1;
    const maxOrder = Math.max(0, ...chapters.map((c) => c.order_index ?? 0));
    const tempOrder = maxOrder + 1000;

    setReorderingChapter(true);
    try {
      await api.put(scoped(`/teacher/chapters/${chapter.id}`, courseId), {
        order_index: tempOrder,
      });
      try {
        await api.put(scoped(`/teacher/chapters/${target.id}`, courseId), {
          order_index: orderA,
        });
      } catch (innerErr) {
        await api
          .put(scoped(`/teacher/chapters/${chapter.id}`, courseId), {
            order_index: orderA,
          })
          .catch(() => undefined);
        throw innerErr;
      }
      await api.put(scoped(`/teacher/chapters/${chapter.id}`, courseId), {
        order_index: orderB,
      });
      toast.add({
        title: `已${direction < 0 ? "上移" : "下移"}章节「${chapter.title}」`,
        type: "success",
      });
      reloadCourse();
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    } finally {
      setReorderingChapter(false);
    }
  }

  // Deep-link synchronization
  const consumeRequestedTab = useCallback((seq: number) => {
    setRequestedTab((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);
  const consumeRequestedFocusPanel = useCallback((seq: number) => {
    setRequestedFocusPanel((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);
  const consumeRequestedPage = useCallback((seq: number) => {
    setRequestedPage((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  // Sync chapter/view ONLY on genuine external URL changes (never overwritten by materials/resource updates)
  useEffect(() => {
    if (urlSearch === lastSyncedUrlSearchRef.current) return;
    lastSyncedUrlSearchRef.current = urlSearch;
    const parsed = parseStudioRouteParams(urlSearch);
    if (parsed.chapterId !== null) {
      setSelectedChapterId(parsed.chapterId);
    }
    if (parsed.view) {
      setView(parsed.view);
    }
  }, [urlSearch]);

  // Material deep-link synchronization (only acts when URL specifies ?material=...)
  useEffect(() => {
    const parsed = parseStudioRouteParams(urlSearch);
    if (!parsed.materialId) {
      appliedDeepLinkRef.current = null;
      setMissingMaterialNotice(null);
      return;
    }
    if (view === "videos") return;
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
    view,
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
    setPrepShowAll(false);
    setView("chapter");
    syncLocalNavigation("chapter", { chapter: String(chapterId) });
  }

  function selectSideView(nextView: "graph" | "videos" | "unassigned") {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    setSelectedMaterialId(null);
    setView(nextView);
    if (nextView === "graph") {
      setRailOpen(false);
    }
    if (nextView === "unassigned") {
      syncLocalNavigation("unassigned", { view: "unassigned" });
    } else {
      syncLocalNavigation(nextView);
    }
  }

  function openKpsView(onlyZero = false) {
    if (!activeChapter) return;
    cancelPreviewRequest();
    setSelectedMaterialId(null);
    setKpsInitialOnlyZero(onlyZero);
    setView("kps");
    syncLocalNavigation("kps", { chapter: String(activeChapter.id), view: "kps" });
  }

  function openDeckFocus(
    mat: Material,
    options?: {
      chapterId?: number | null;
      pageNo?: number | null;
      tab?: CoursewareTourTarget | null;
      panel?: FocusInspectorPanel | null;
      fromView?: ChapterStudioView;
    },
  ) {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    const targetChapterId =
      options?.chapterId !== undefined
        ? options.chapterId
        : activeChapter && mat.chapter_ids.includes(activeChapter.id)
          ? activeChapter.id
          : (mat.chapter_ids[0] ?? null);
    setReturnTarget({
      view:
        options?.fromView ??
        (view === "kps" ? "kps" : targetChapterId !== null ? "chapter" : "unassigned"),
      chapterId: targetChapterId,
    });
    if (targetChapterId !== null) setSelectedChapterId(targetChapterId);
    setSelectedMaterialId(mat.id);
    if (options?.panel) {
      setRequestedFocusPanel((prev) => ({
        panel: options.panel!,
        seq: (prev?.seq ?? 0) + 1,
      }));
      setRequestedTab(null);
    } else if (options?.tab) {
      setRequestedTab((prev) => ({ tab: options.tab!, seq: (prev?.seq ?? 0) + 1 }));
      setRequestedFocusPanel(null);
    } else {
      setRequestedTab(null);
      setRequestedFocusPanel(null);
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
    const nextSearch = buildStudioSearch(courseId, extra);
    appliedDeepLinkRef.current = `${courseId}:${mat.id}:${options?.pageNo ?? ""}:${options?.tab ?? ""}:${nextSearch}`;
    syncLocalNavigation("chapter", extra);
  }

  function openDeckById(
    materialId: number,
    pageNo?: number | null,
    panel?: FocusInspectorPanel | null,
  ) {
    const target = materialsById.get(materialId);
    if (!target) {
      toast.add({ title: "未找到对应课件", type: "warning" });
      return;
    }
    openDeckFocus(target, { pageNo: pageNo ?? null, panel: panel ?? null, fromView: view });
  }

  const exitDeckFocus = useCallback(() => {
    cancelPreviewRequest();
    appliedDeepLinkRef.current = null;
    setSelectedMaterialId(null);
    setRequestedTab(null);
    setRequestedFocusPanel(null);
    setRequestedPage(null);
    reloadVideos();
    reloadMaterialTasks();
    const destView = returnTarget.view;
    const destChapter = returnTarget.chapterId ?? activeChapter?.id ?? null;
    setView(destView);
    if (destChapter !== null && destView === "kps") {
      setSelectedChapterId(destChapter);
      syncLocalNavigation("kps", { chapter: String(destChapter), view: "kps" });
    } else if (destChapter !== null && destView === "chapter") {
      setSelectedChapterId(destChapter);
      syncLocalNavigation("chapter", { chapter: String(destChapter) });
    } else if (destView === "unassigned") {
      syncLocalNavigation("unassigned", { view: "unassigned" });
    } else {
      syncLocalNavigation(destView);
    }
  }, [
    cancelPreviewRequest,
    returnTarget,
    activeChapter?.id,
    syncLocalNavigation,
    reloadVideos,
    reloadMaterialTasks,
  ]);

  // Keyboard shortcuts: `[` toggles rail; `Esc` exits Deck Focus Mode
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      const inEditable =
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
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
            wizardState.open ||
            previewActivity ||
            publishGate ||
            thresholdDialogOpen ||
            starRulesOpen ||
            focusRuleTask ||
            chapterDialog.open ||
            deletingChapter ||
            attachChapter ||
            mapChapter,
        );

      if (
        event.key === "[" &&
        !activeMaterial &&
        view !== "kps" &&
        !inEditable &&
        !hasOpenOverlay
      ) {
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
    wizardState.open,
    previewActivity,
    publishGate,
    thresholdDialogOpen,
    starRulesOpen,
    focusRuleTask,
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
  const totalKnowledgePoints = useMemo(
    () => knowledgeChapters.reduce((sum, ch) => sum + (ch.points?.length ?? 0), 0),
    [knowledgeChapters],
  );
  const activeChapterKps = useMemo(() => {
    if (!activeChapter) return [];
    return knowledgeChapters.find((c) => c.id === activeChapter.id)?.points ?? [];
  }, [activeChapter, knowledgeChapters]);

  const materialPoints = useMemo(() => {
    if (!activeMaterial) return [];
    const seen = new Set<number>();
    const out: KnowledgePointItem[] = [];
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
      activeChapter ? materials.filter((m) => m.chapter_ids.includes(activeChapter.id)) : [],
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

  const chapterPractices = useMemo(
    () => chapterActivities.filter((a) => a.kind === "practice"),
    [chapterActivities],
  );

  const chapterAssessments = useMemo(
    () => chapterActivities.filter((a) => a.kind === "assessment"),
    [chapterActivities],
  );

  // Per-chapter prep summaries for D1 nav rail + D2 active chapter card
  const prepByChapterId = useMemo(() => {
    const map = new Map<number, ChapterPrepSummary>();
    const allActivities = course.data?.activities ?? [];
    for (const ch of chapters) {
      const chMats = materials.filter((m) => m.chapter_ids.includes(ch.id));
      const chKps = knowledgeChapters.find((kc) => kc.id === ch.id)?.points ?? [];
      const chActs = allActivities.filter(
        (a) => a.chapter_id === ch.id && (a.kind === "practice" || a.kind === "assessment"),
      );
      const tasksForChapter =
        activeChapter && ch.id === activeChapter.id ? (materialTasks.data?.items ?? []) : undefined;
      map.set(
        ch.id,
        computeChapterPrepSummary({
          chapter: ch,
          chapterMaterials: chMats,
          materialTasks: tasksForChapter,
          chapterPoints: chKps,
          activities: chActs,
          videosByMaterialId,
          liveVideoJobsByMaterialId,
          failedTaskJobs,
          activeClassrooms,
          refClassroom,
          releasesByClassroom,
          releasesLoaded,
        }),
      );
    }
    return map;
  }, [
    chapters,
    materials,
    knowledgeChapters,
    course.data?.activities,
    activeChapter,
    materialTasks.data?.items,
    videosByMaterialId,
    liveVideoJobsByMaterialId,
    failedTaskJobs,
    activeClassrooms,
    refClassroom,
    releasesByClassroom,
    releasesLoaded,
  ]);

  const prepSummary = activeChapter ? (prepByChapterId.get(activeChapter.id) ?? null) : null;

  function openReleaseForChapter(chapterId: number) {
    if (onOpenRelease) onOpenRelease(chapterId);
    else location.assign(`/teacher/teaching?course=${courseId}&chapter=${chapterId}`);
  }

  function openActivityWizard(activity: Activity) {
    const isAssessment = activity.kind === "assessment";
    const isProgramming =
      activity.kind === "practice" && activity.practice_kind === "programming";
    setWizardState({
      open: true,
      editing: activity,
      initialKind: isAssessment
        ? "assessment"
        : isProgramming
          ? "programming"
          : "objective",
    });
  }

  async function updateActivityFlags(
    activity: Activity,
    patch: { published?: boolean; required?: boolean },
    toastTitle: string,
  ): Promise<boolean> {
    if (activityActionBusyRef.current) return false;
    activityActionBusyRef.current = true;
    setUpdatingActivityId(activity.id);
    const isGoalPractice =
      activity.kind === "practice" &&
      activity.practice_kind !== "programming" &&
      Boolean(activity.practice_rules);
    const nextPublished =
      patch.published !== undefined ? patch.published : activity.published !== false;
    const nextRequired =
      activity.kind === "assessment"
        ? true
        : patch.required !== undefined
          ? patch.required
          : activity.required !== false;
    try {
      await api.put(
        scoped(`/teacher/activities/${encodeURIComponent(activity.id)}`, courseId),
        {
          title: activity.title,
          ...(activity.kind === "practice" && {
            practice_kind: activity.practice_kind ?? "objective",
          }),
          published: nextPublished,
          required: nextRequired,
          knowledge_point_ids: activity.knowledge_point_ids,
          ...(isGoalPractice
            ? { practice_rules: activity.practice_rules }
            : activity.kind === "practice"
              ? { practice_rules: null }
              : {}),
        },
      );
      toast.add({ title: toastTitle, type: "success" });
      reloadCourse();
      return true;
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
      return false;
    } finally {
      activityActionBusyRef.current = false;
      setUpdatingActivityId(null);
    }
  }

  async function requestPublishActivity(activity: Activity) {
    if (activityActionBusyRef.current) return;

    const isObjectivePractice =
      activity.kind === "practice" && activity.practice_kind !== "programming";
    const hasPracticeRules = isObjectivePractice && Boolean(activity.practice_rules);
    const rawGoals = hasPracticeRules
      ? ((activity.practice_rules?.goals ?? []) as PracticeGoalWithReserve[])
      : [];

    // Fixed paper (fixed objective practice / programming practice / assessment)
    if (!hasPracticeRules) {
      if ((activity.question_ids?.length ?? 0) === 0) {
        setPublishGate({
          mode: "blocked",
          activity,
          reason: "empty_fixed",
          message: "当前尚未选入任何题目，请先进入编辑 / 组题后再发布。",
          issues: [],
        });
        return;
      }
      await updateActivityFlags(activity, { published: true }, `已发布「${activity.title}」`);
      return;
    }

    // Knowledge-point practice without goals
    if (rawGoals.length === 0) {
      setPublishGate({
        mode: "blocked",
        activity,
        reason: "empty_goals",
        message: "当前尚未配置任何知识点目标，请先进入编辑配置知识点与题数后再发布。",
        issues: [],
      });
      return;
    }

    // Knowledge-point practice: verify real-time available pool via backend preview API
    const goalsPayload: ActivityAssemblyGoalItem[] = rawGoals.map((g) => {
      const cleanedByKind: PracticeGoal["by_kind"] = {};
      for (const [k, v] of Object.entries(g.by_kind ?? {})) {
        if (k !== "python" && typeof v === "number" && Number.isFinite(v) && v > 0) {
          cleanedByKind[k as ObjectivePracticeKind] = Math.floor(v);
        }
      }
      const byKindSum = Object.values(cleanedByKind).reduce((sum, n) => sum + (n ?? 0), 0);
      const baseTotal = Math.max(Math.floor(g.total || 0), byKindSum);
      return {
        knowledge_point_id: g.knowledge_point_id,
        total: baseTotal,
        reserve: resolveGoalReserve(g),
        by_kind: cleanedByKind,
      };
    });

    let preview: ActivityAssemblyPreviewResponse;
    activityActionBusyRef.current = true;
    setUpdatingActivityId(activity.id);
    try {
      preview = await courseStudioApi.previewActivityAssembly(courseId, {
        chapter_id: activity.chapter_id,
        category: "objective_practice",
        mode: "goals",
        difficulty: "all",
        knowledge_point_ids: goalsPayload.map((g) => g.knowledge_point_id),
        include_untagged: false,
        goals: goalsPayload,
      });
    } catch (cause) {
      toast.add({
        title: "发布前题池核验失败",
        description: errorMessage(cause),
        type: "error",
      });
      return;
    } finally {
      activityActionBusyRef.current = false;
      setUpdatingActivityId(null);
    }

    const toIssue = (row: ActivityPreviewGoalRow): PublishGateGoalIssue => {
      const baseRequired = row.required_total;
      const reserve = row.reserve ?? 0;
      const recommendedTotal = row.target_pool_total ?? baseRequired + reserve;
      const byKindShortage = Object.values(row.by_kind_shortages ?? {}).reduce(
        (sum, n) => sum + (n ?? 0),
        0,
      );
      return {
        knowledgePointId: row.knowledge_point_id,
        title: cleanGraphLabel(row.title) || `知识点 #${row.knowledge_point_id}`,
        available: row.available_ready,
        baseRequired,
        reserve,
        recommendedTotal,
        byKindShortage,
        draftCount: row.available_draft,
      };
    };

    // Case 1: Any KP fails base per-round requirement (or required by_kind quota) -> BLOCK publish
    const baseShortIssues = preview.goal_rows
      .filter((row) => {
        const byKindShort = Object.values(row.by_kind_shortages ?? {}).reduce(
          (sum, n) => sum + (n ?? 0),
          0,
        );
        return row.available_ready < row.required_total || byKindShort > 0;
      })
      .map(toIssue);

    if (baseShortIssues.length > 0) {
      setPublishGate({
        mode: "blocked",
        activity,
        reason: "base_shortage",
        message: "以下知识点的可用题数未满足每轮基础题数要求，请先补题或调整配置后再发布：",
        issues: baseShortIssues,
      });
      return;
    }

    // Cross-KP distinct-question check: base allocation itself is infeasible due to shared questions
    if (!preview.ok && Array.isArray(preview.feasible_goals)) {
      const feasibleByKp = new Map(
        preview.feasible_goals.map((g) => [g.knowledge_point_id, g]),
      );
      const crossKpIssues = preview.goal_rows
        .filter((row) => {
          const feasible = feasibleByKp.get(row.knowledge_point_id);
          return !feasible || feasible.total < row.required_total;
        })
        .map(toIssue);

      if (crossKpIssues.length > 0) {
        setPublishGate({
          mode: "blocked",
          activity,
          reason: "cross_kp_shortage",
          message:
            preview.global_error ||
            "所选知识点共享题目较多，去重后无法同时满足以下知识点的每轮基础题数，请先补题或调整配置：",
          issues: crossKpIssues,
        });
        return;
      }
    }

    // Case 2: Base met, but supplementary pool (base + reserve) is short -> Degraded publish confirmation
    const reserveShortIssues = preview.goal_rows
      .filter((row) => {
        const recommended = row.target_pool_total ?? row.required_total + (row.reserve ?? 0);
        return row.available_ready < recommended || row.shortage > 0;
      })
      .map(toIssue);

    if (!preview.ok || reserveShortIssues.length > 0) {
      setPublishGate({
        mode: "degraded",
        activity,
        message:
          "全部已选知识点均已满足每轮基础题数，但以下知识点的巩固 / 补星补充池题数不足。确认降级发布后，答错巩固或补星抽新题时可能复用已有题目。",
        issues:
          reserveShortIssues.length > 0
            ? reserveShortIssues
            : preview.goal_rows.map(toIssue),
      });
      return;
    }

    // Case 3: Full base + supplementary pool satisfied -> Publish directly
    await updateActivityFlags(activity, { published: true }, `已发布「${activity.title}」`);
  }

  async function handleConfirmDegradedPublish() {
    if (!publishGate || publishGate.mode !== "degraded") return;
    const target = publishGate.activity;
    const ok = await updateActivityFlags(
      target,
      { published: true },
      `已降级发布「${target.title}」`,
    );
    if (ok) {
      setPublishGate(null);
    }
  }

  function handlePrepTodoAction(todo: ChapterPrepTodoItem) {
    if (!activeChapter || !todo.actionKind) return;
    switch (todo.actionKind) {
      case "upload_deck":
        openUploadDialog(activeChapter.id);
        break;
      case "open_deck_script":
        if (todo.materialId) openDeckById(todo.materialId, null, "script");
        break;
      case "open_deck_inserted":
        if (todo.materialId) openDeckById(todo.materialId, null, "inserted");
        break;
      case "create_practice":
        setWizardState({ open: true, editing: null, initialKind: "objective" });
        break;
      case "create_assessment":
        setWizardState({ open: true, editing: null, initialKind: "assessment" });
        break;
      case "publish_activity": {
        const target = chapterActivities.find((a) => a.id === todo.activityId);
        if (target) {
          void requestPublishActivity(target);
        }
        break;
      }
      case "open_release":
        openReleaseForChapter(activeChapter.id);
        break;
      case "open_jobs":
        setTasksOpen(true);
        break;
    }
  }

  async function handleEnterTown(chapter: Chapter) {
    if (onOpenTownPreview) {
      onOpenTownPreview(chapter.id);
      return;
    }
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

  function scrollToStage(stageNum: 1 | 2 | 3) {
    document
      .getElementById(`stage-${stageNum}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Deck switcher & reading rule lookup in Focus Mode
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

  const focusMaterialTask = useMemo(() => {
    if (!activeMaterial || !focusChapter) return null;
    if (activeChapter && focusChapter.id === activeChapter.id) {
      return (
        (materialTasks.data?.items ?? []).find((t) => t.material_id === activeMaterial.id) ??
        null
      );
    }
    return null;
  }, [activeMaterial, focusChapter, activeChapter, materialTasks.data?.items]);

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

  // Render Activity Row (D4)
  function renderActivityRow(activity: Activity) {
    const isAssessment = activity.kind === "assessment";
    const isProgramming =
      activity.kind === "practice" && activity.practice_kind === "programming";
    const isObjectiveGoal =
      activity.kind === "practice" && !isProgramming && Boolean(activity.practice_rules);
    const isRequired = isAssessment || activity.required !== false;
    const isPublished = activity.published !== false;
    const meta = formatActivityConciseMeta(activity);
    const kindLabel = isAssessment
      ? "测验"
      : isProgramming
        ? "编程"
        : isObjectiveGoal
          ? "客观 · 按知识点"
          : "客观 · 固定题单";
    const rowBusy = updatingActivityId === activity.id;

    return (
      <>
        <Badge
          variant={isAssessment ? "info" : "outline"}
          className="h-6 shrink-0 px-2 text-[11px] font-medium"
        >
          {kindLabel}
        </Badge>

        <div className="min-w-0 flex-1 space-y-0.5">
          <button
            type="button"
            onClick={() =>
              setWizardState({
                open: true,
                editing: activity,
                initialKind: isAssessment
                  ? "assessment"
                  : isProgramming
                    ? "programming"
                    : "objective",
              })
            }
            title={activity.title}
            className="block max-w-full truncate text-left text-sm font-medium text-foreground transition-colors hover:text-primary hover:underline"
          >
            {activity.title}
          </button>
          <p className="text-xs text-muted-foreground tabular-nums">{meta}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {/* 1-click 必做 | 选做 toggle for practices; fixed 必做 for assessments */}
          {isAssessment ? (
            <Badge
              variant="info"
              className="h-6 px-2 text-[11px]"
              title="章末测验固定必做"
            >
              必做
            </Badge>
          ) : (
            <div
              role="group"
              aria-label={`${activity.title}必做或选做`}
              title="必做计入门槛；选做可补星"
              className="inline-flex items-center rounded-md border bg-muted/40 p-0.5 text-[11px]"
            >
              <button
                type="button"
                disabled={rowBusy}
                aria-pressed={isRequired}
                onClick={() => {
                  if (!isRequired) {
                    void updateActivityFlags(
                      activity,
                      { required: true },
                      `已将「${activity.title}」设为必做`,
                    );
                  }
                }}
                className={cn(
                  "rounded px-2 py-0.5 font-medium transition-colors",
                  isRequired
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                必做
              </button>
              <button
                type="button"
                disabled={rowBusy}
                aria-pressed={!isRequired}
                onClick={() => {
                  if (isRequired) {
                    void updateActivityFlags(
                      activity,
                      { required: false },
                      `已将「${activity.title}」设为选做`,
                    );
                  }
                }}
                className={cn(
                  "rounded px-2 py-0.5 font-medium transition-colors",
                  !isRequired
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                选做
              </button>
            </div>
          )}

          {/* Publish switch */}
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-[11px] text-muted-foreground select-none">
            <Switch
              size="sm"
              checked={isPublished}
              disabled={rowBusy}
              aria-label={`切换「${activity.title}」发布状态`}
              onCheckedChange={(checked) => {
                if (checked) {
                  void requestPublishActivity(activity);
                } else {
                  void updateActivityFlags(
                    activity,
                    { published: false },
                    `已将「${activity.title}」设为草稿`,
                  );
                }
              }}
            />
            <span
              className={
                isPublished
                  ? "font-medium text-emerald-700 dark:text-emerald-400"
                  : undefined
              }
            >
              {isPublished ? "已发布" : "草稿"}
            </span>
          </label>

          {/* Preview questions */}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={`预览题目：${activity.title}`}
            title="预览题目"
            onClick={() => setPreviewActivity(activity)}
          >
            <Eye />
          </Button>

          {/* Primary Edit / Assemble button opening ActivityWizardModal */}
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              setWizardState({
                open: true,
                editing: activity,
                initialKind: isAssessment
                  ? "assessment"
                  : isProgramming
                    ? "programming"
                    : "objective",
              })
            }
          >
            <Pencil /> {isAssessment ? "编辑 / 换题" : "编辑 / 组题"}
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
              <DropdownMenuItem
                variant="destructive"
                onClick={() => activityDelete.ask([activity])}
              >
                <Trash2 /> 删除…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </>
    );
  }

  // Initial loading state (only when no course/material snapshot is available yet)
  if (
    view === "chapter" &&
    !activeMaterial &&
    !course.data &&
    !matResource.data &&
    course.loading &&
    matResource.loading
  ) {
    return <WorkspaceSkeleton />;
  }

  const topError =
    course.error ||
    matResource.error ||
    previewError ||
    (!materialEditor.open ? materialEditor.error : "");

  const showFocusMode = Boolean(activeMaterial);
  const showKpsFullWidth = !showFocusMode && view === "kps" && Boolean(activeChapter);

  const activeChapterRefRelease =
    activeChapter && refReleaseByChapter ? refReleaseByChapter.get(activeChapter.id) : undefined;
  const activeChapterRefState = refClassroom
    ? chapterReleaseState(activeChapterRefRelease)
    : null;
  const activeChapterRefMeta = activeChapterRefState
    ? RELEASE_BADGE_META[activeChapterRefState]
    : null;
  const ActiveRefReleaseIcon = activeChapterRefMeta?.icon;

  const activeMapVisual = activeChapter ? resolveChapterMapVisual(activeChapter) : null;
  const groupedPrepTodos = prepSummary ? groupChapterPrepTodos(prepSummary.todos) : [];
  const visiblePrepEntries = prepShowAll
    ? groupedPrepTodos
    : groupedPrepTodos.slice(0, 5);
  const hiddenPrepTodoCount =
    prepShowAll || groupedPrepTodos.length <= 5
      ? 0
      : groupedPrepTodos.slice(5).reduce((sum, entry) => {
          if (entry.kind === "item") return sum + 1;
          return sum + entry.items.length;
        }, 0);
  const stageNameMap: Record<1 | 2 | 3, string> = {
    1: "课件准备",
    2: "练习与测验",
    3: "开放安排",
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {(topError || missingMaterialNotice) && (
        <div className="shrink-0 space-y-2 border-b bg-background px-6 py-3 lg:px-10">
          <ErrorNotice message={topError} />

          {missingMaterialNotice && (
            <Alert variant="warning">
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
        </div>
      )}

      <DeleteSelection actions={materialDelete} />
      <DeleteSelection actions={activityDelete} />

      {/* ================================================================= */}
      {/* 1. Full-Width Deck Focus Mode (D6 + D7 + D8)                       */}
      {/* ================================================================= */}
      {showFocusMode && activeMaterial ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
          {/* Single compact Focus Top Bar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={exitDeckFocus}
                title="返回（快捷键 Esc）"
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
                          {formatChapterLabel(focusChapter.title, focusChapterNumber, " · ")}
                        </button>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                    </>
                  )}
                  <BreadcrumbItem className="min-w-0">
                    <BreadcrumbPage className="max-w-72 truncate text-xs font-semibold sm:max-w-md">
                      {activeMaterial.title}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                {activeMaterial.kind.trim().toLowerCase() === "presentation" ? "PPT" : "PDF"}
              </Badge>
              {focusMaterialTask ? (
                <Badge
                  variant={focusMaterialTask.task_role === "required" ? "info" : "secondary"}
                  className="h-5 px-1.5 text-[10px]"
                >
                  {focusMaterialTask.task_role === "required" ? "必做" : "选做"}
                </Badge>
              ) : !focusChapter ? (
                <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                  未归章
                </Badge>
              ) : null}
              {activeMaterial.status !== "ready" && (
                <Badge
                  variant={
                    activeMaterial.status === "failed" || activeMaterial.status === "missing"
                      ? "destructive"
                      : "secondary"
                  }
                  className="h-5 px-1.5 text-[10px]"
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
                  本章课件 {focusDeckIdx + 1} / {focusDeckList.length}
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
              readingRuleLabel={
                focusMaterialTask ? formatReadingRuleConcise(focusMaterialTask.rule) : null
              }
              onEditReadingRule={
                focusMaterialTask ? () => setFocusRuleTask(focusMaterialTask) : undefined
              }
              requestedTab={requestedTab}
              onConsumeIntent={consumeRequestedTab}
              requestedFocusPanel={requestedFocusPanel}
              onConsumeFocusPanel={consumeRequestedFocusPanel}
              requestedPage={requestedPage}
              onConsumePageIntent={consumeRequestedPage}
              onOpenTasks={() => {
                refreshTasks();
                setTasksOpen(true);
              }}
              onExtractKnowledge={() => void extractMaterialKnowledge(activeMaterial)}
              onKnowledgeUpdated={reloadKnowledge}
              onOpenChapterKps={
                focusChapter
                  ? () => {
                      appliedDeepLinkRef.current = null;
                      setSelectedMaterialId(null);
                      setSelectedChapterId(focusChapter.id);
                      setKpsInitialOnlyZero(false);
                      setView("kps");
                      syncLocalNavigation("kps", { chapter: String(focusChapter.id), view: "kps" });
                    }
                  : undefined
              }
              taskRevision={taskRev}
              onPreview={previewMaterial}
              onListen={(mat, pageNo) => setListening({ material: mat, initialPage: pageNo ?? null })}
              onOpenVideo={(matId) => {
                appliedDeepLinkRef.current = null;
                setSelectedMaterialId(null);
                setView("videos");
                syncLocalNavigation("videos", { material: String(matId) });
              }}
              onEdit={editMaterial}
              onDelete={askDeleteMaterial}
              onRetry={(m) => void retryMaterial(m)}
            />
          </Suspense>
        </div>
      ) : showKpsFullWidth && activeChapter ? (
        /* =============================================================== */
        /* 2. Full-Width Chapter Knowledge Points View (D9)                 */
        /* =============================================================== */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background px-6 py-5 lg:px-10 lg:py-7">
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
              initialOnlyZero={kpsInitialOnlyZero}
              onBack={() => selectChapter(activeChapter.id)}
              onOpenFullGraph={() => selectSideView("graph")}
              onJumpDeckPage={(matId, pageNo) => openDeckById(matId, pageNo)}
              onOpenAssessments={onOpenAssessments}
              onOpenInbox={onOpenInbox}
              onReloadKnowledge={reloadKnowledge}
              onStudioJobSubmitted={() => studioJobs.refresh()}
            />
          </Suspense>
        </div>
      ) : (
        /* =============================================================== */
        /* 3. Split Studio Layout (D1 Rail + D2–D5 Blueprint / Full Views)  */
        /* =============================================================== */
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
          <div
            aria-hidden={!railOpen || undefined}
            inert={!railOpen || undefined}
            className={cn(
              "flex shrink-0 flex-col transition-[width,opacity,max-height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:h-full lg:min-h-0 lg:overflow-hidden",
              railOpen
                ? "max-h-[56vh] opacity-100 lg:max-h-none lg:w-68"
                : "pointer-events-none max-h-0 overflow-hidden opacity-0 lg:w-0",
            )}
          >
            <ChapterNavRail
              chapters={chapters}
              materials={materials}
              activeView={view}
              selectedChapterId={activeChapter?.id ?? null}
              selectedMaterialId={selectedMaterialId}
              activeClassrooms={activeClassrooms}
              refClassroomId={refClassroom?.id ?? null}
              onSelectRefClassroom={setRefClassroomId}
              prepByChapterId={prepByChapterId}
              videosByMaterialId={videosByMaterialId}
              liveVideoJobsByMaterialId={liveVideoJobsByMaterialId}
              totalKnowledgePoints={totalKnowledgePoints}
              attentionVideosCount={attentionVideosCount}
              unassignedCount={unassignedMaterials.length}
              releaseByChapter={refReleaseByChapter}
              releaseClassroomName={refClassroom?.name ?? null}
              reorderingChapter={reorderingChapter}
              onSelectChapter={selectChapter}
              onSelectDeck={(mat, chId) =>
                openDeckFocus(mat, { chapterId: chId, fromView: "chapter" })
              }
              onSelectView={selectSideView}
              onAddChapter={() => setChapterDialog({ open: true, editing: null })}
              onBatchImport={openBatchImportDialog}
              onMoveChapter={(ch, dir) => void handleMoveChapter(ch, dir)}
              onUploadToChapter={openUploadDialog}
              onOpenRelease={openReleaseForChapter}
              onDropFilesToChapter={handleDropFilesToChapter}
              onCollapse={() => setRailOpen(false)}
            />
          </div>

          {!railOpen && (
            <div className="flex shrink-0 items-center border-b bg-muted/15 px-3 py-1.5 lg:w-10 lg:flex-col lg:border-r lg:border-b-0 lg:px-0 lg:pt-3">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="展开章节目录"
                      className="size-7 text-muted-foreground hover:text-foreground"
                      onClick={() => setRailOpen(true)}
                    />
                  }
                >
                  <PanelLeftOpen className="size-4" />
                </TooltipTrigger>
                <TooltipContent side="right">展开章节目录（快捷键 [）</TooltipContent>
              </Tooltip>
            </div>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
            {view === "graph" ? (
              <div className="min-h-0 flex-1 overflow-hidden">
                <Suspense fallback={<GraphSkeleton />}>
                  <KnowledgeGraph courseId={courseId} initialReview={initialReview} />
                </Suspense>
              </div>
            ) : view === "videos" ? (
              <div className="min-h-0 flex-1 overflow-hidden">
                <Suspense fallback={<WorkspaceSkeleton />}>
                  <VideosPage
                    courseId={courseId}
                    routeSearch={routeSearch}
                    onOpenCourseware={(matId) => openDeckById(matId)}
                  />
                </Suspense>
              </div>
            ) : view === "unassigned" ? (
              <UnassignedMaterialsView
                materials={unassignedMaterials}
                chapters={chapters}
                onAssignToChapter={handleAssignUnassigned}
                onOpenDeck={(mat) =>
                  openDeckFocus(mat, { chapterId: null, fromView: "unassigned" })
                }
                onPreview={(mat) => void previewMaterial(mat)}
                onEdit={editMaterial}
                onDelete={askDeleteMaterial}
                onUpload={() => openUploadDialog()}
              />
            ) : !activeChapter ? (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-12 lg:px-10">
                <Empty
                  title="当前课程还没有章节"
                  description="可一次上传整门课的多份 PPT/PDF，系统将按文件名自动识别并创建章节，也可手动新建第一章。"
                >
                  <div className="flex flex-wrap justify-center gap-2.5">
                    <Button type="button" onClick={openBatchImportDialog}>
                      <FolderUp /> 批量导入多份 PPT（自动建章）
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setChapterDialog({ open: true, editing: null })}
                    >
                      <Plus /> 手动新建第一章
                    </Button>
                  </div>
                </Empty>
              </div>
            ) : (
              /* Single-Page Chapter Planning Canvas */
              <section
                key={activeChapter.id}
                aria-label={formatChapterLabel(activeChapter.title, activeChapterNumber)}
                className="min-h-0 flex-1 overflow-y-auto px-6 py-5 pb-12 lg:px-10 lg:py-7 [scrollbar-width:thin]"
              >
                <div className="mx-auto w-full max-w-[1160px] space-y-6">
                  {/* D5 Streamlined Borderless Chapter Header */}
                  <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="flex min-w-0 items-center gap-2.5 text-xl font-bold tracking-tight text-foreground">
                          {!hasChapterPrefix(activeChapter.title) && (
                            <Badge
                              variant="secondary"
                              className="h-6 shrink-0 px-2 text-xs font-semibold tabular-nums"
                            >
                              第 {activeChapterNumber} 章
                            </Badge>
                          )}
                          <span className="min-w-0 truncate">{activeChapter.title}</span>
                        </h2>
                        {refClassroom && activeChapterRefMeta && ActiveRefReleaseIcon && (
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            className="h-auto rounded-full p-0 hover:bg-transparent"
                            title="前往章节安排调整"
                            onClick={() => openReleaseForChapter(activeChapter.id)}
                          >
                            <Badge
                              variant={activeChapterRefMeta.variant}
                              className="h-5.5 gap-1 px-2 text-[11px] transition-opacity hover:opacity-85"
                            >
                              <ActiveRefReleaseIcon className="size-3 shrink-0" aria-hidden="true" />
                              <span>
                                {refClassroom.name} · {activeChapterRefMeta.label}
                              </span>
                            </Badge>
                          </Button>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        按学生的学习路径编排：先读课件与知识点，再做练习，达星级门槛后解锁章末测验。
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {taskJobs.length > 0 && (
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() => {
                            refreshTasks();
                            setTasksOpen(true);
                          }}
                        >
                          <ListTodo /> 制作任务 {taskJobs.length}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        disabled={(!refClassroom && !onOpenTownPreview) || enteringTown}
                        title={
                          refClassroom
                            ? `以「${refClassroom.name}」体验本章学镇`
                            : "请先创建活跃班级后再体验本章"
                        }
                        onClick={() => void handleEnterTown(activeChapter)}
                      >
                        <ExternalLink /> {enteringTown ? "进入中…" : "体验本章"}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="outline"
                              aria-label="更多章节操作"
                            />
                          }
                        >
                          <MoreHorizontal />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-36">
                          <DropdownMenuItem
                            onClick={() =>
                              setChapterDialog({ open: true, editing: activeChapter })
                            }
                          >
                            <Pencil /> 修改章名
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setMapChapter(activeChapter)}>
                            <MapIcon /> 章节地图
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setDeletingChapter(activeChapter)}
                          >
                            <Trash2 /> 删除章节…
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </header>

                  {/* D2 Borderless Prep Check-up Strip: 3 Clickable Stage Pills + % + Lightweight Todos */}
                  {prepSummary && (
                    <section aria-label="本章备课度" className="space-y-3 border-b pb-5">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="flex flex-wrap items-center gap-2">
                          {prepSummary.stages.map((st, idx) => (
                            <div key={st.key} className="flex items-center gap-2">
                              {idx > 0 && (
                                <ChevronRight
                                  className="size-3.5 text-muted-foreground/50"
                                  aria-hidden="true"
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => scrollToStage(st.key)}
                                title={`定位到第 ${st.key} 部分`}
                                className={cn(
                                  "flex items-center gap-2 rounded-full px-3 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  st.done
                                    ? "bg-emerald-50/90 hover:bg-emerald-100/70 dark:bg-emerald-950/35 dark:hover:bg-emerald-950/55"
                                    : st.todoCount > 0
                                      ? "bg-amber-50/90 hover:bg-amber-100/60 dark:bg-amber-950/30 dark:hover:bg-amber-950/50"
                                      : "bg-muted/50 hover:bg-muted/80",
                                )}
                              >
                                <span
                                  className={cn(
                                    "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums",
                                    st.done
                                      ? "bg-emerald-600 text-white"
                                      : st.todoCount > 0
                                        ? "bg-amber-500/20 text-amber-800 dark:text-amber-200"
                                        : "bg-background text-muted-foreground",
                                  )}
                                >
                                  {st.done ? <Check className="size-3" /> : st.key}
                                </span>
                                <span className="flex items-baseline gap-1.5">
                                  <span className="text-xs font-semibold text-foreground">
                                    {st.label}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground tabular-nums">
                                    {st.done
                                      ? "已就绪"
                                      : st.key === 3
                                        ? "未开放"
                                        : st.todoCount > 0
                                          ? `${st.passed}/${st.total} 类 · ${st.todoCount} 项待办`
                                          : `${st.passed}/${st.total} 类`}
                                  </span>
                                </span>
                              </button>
                            </div>
                          ))}
                        </div>

                        <div
                          className="flex flex-col items-end gap-0.5"
                          title="按 6 类核心备课准备实时计算（课件导入、讲稿梳理、配音、随堂测试、练习、测验），不含班级开放状态"
                        >
                          <div className="flex items-baseline gap-1.5">
                            <strong
                              className={cn(
                                "text-3xl leading-none font-bold tracking-tight tabular-nums",
                                prepSummary.percent === 100
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-foreground",
                              )}
                            >
                              {prepSummary.percent}%
                            </strong>
                            <span className="text-xs font-medium text-muted-foreground">
                              本章备课度
                            </span>
                          </div>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {formatPrepProgressSummary(prepSummary)}
                          </span>
                        </div>
                      </div>

                      {prepSummary.todos.length === 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50/60 px-3 py-2 text-xs font-medium text-emerald-700 dark:bg-emerald-950/25 dark:text-emerald-400">
                          <span className="inline-flex items-center gap-2">
                            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                            <span>
                              {prepSummary.releaseReady
                                ? `本章备课已就绪（已完成 ${prepSummary.doneCount}/${prepSummary.totalCount} 类准备），且参考班已配置开放安排。`
                                : `本章备课已就绪（已完成 ${prepSummary.doneCount}/${prepSummary.totalCount} 类准备）。`}
                            </span>
                          </span>
                          {!prepSummary.releaseReady && prepSummary.releaseTodo && (
                            <span className="inline-flex flex-wrap items-center gap-2 font-normal text-muted-foreground">
                              <span>{prepSummary.releaseTodo.text}</span>
                              {prepSummary.releaseTodo.actionKind &&
                                prepSummary.releaseTodo.actionLabel && (
                                  <Button
                                    type="button"
                                    size="xs"
                                    variant="outline"
                                    onClick={() =>
                                      prepSummary.releaseTodo &&
                                      handlePrepTodoAction(prepSummary.releaseTodo)
                                    }
                                  >
                                    <CalendarDays /> {prepSummary.releaseTodo.actionLabel}
                                  </Button>
                                )}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <ul className="divide-y divide-border/70 border-t border-border/70">
                            {visiblePrepEntries.map((entry) => {
                              if (entry.kind === "deck_group") {
                                const deckKind = (
                                  entry.materialKind ??
                                  materialsById.get(entry.materialId)?.kind ??
                                  ""
                                )
                                  .trim()
                                  .toLowerCase();
                                const isPptDeck =
                                  deckKind === "presentation" ||
                                  (!deckKind && /\.pptx?$/i.test(entry.materialTitle));
                                return (
                                  <li
                                    key={entry.key}
                                    data-prep-group="deck"
                                    className="space-y-1.5 px-1 py-2.5 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span
                                          className={cn(
                                            "size-2 shrink-0 rounded-full",
                                            entry.level === "danger"
                                              ? "bg-destructive"
                                              : entry.level === "warn"
                                                ? "bg-amber-500"
                                                : "bg-sky-500",
                                          )}
                                          aria-hidden="true"
                                        />
                                        {isPptDeck ? (
                                          <Presentation
                                            data-deck-icon="presentation"
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <FileText
                                            data-deck-icon="pdf"
                                            className="size-3.5 shrink-0 text-muted-foreground"
                                            aria-hidden="true"
                                          />
                                        )}
                                        <span
                                          className="truncate font-semibold text-foreground"
                                          title={entry.materialTitle}
                                        >
                                          {entry.materialTitle}
                                        </span>
                                        <Badge
                                          variant="secondary"
                                          className="h-4.5 px-1.5 text-[10px] font-normal tabular-nums"
                                        >
                                          {entry.items.length} 项待办
                                        </Badge>
                                      </div>
                                      <span className="shrink-0 text-[11px] text-muted-foreground">
                                        {stageNameMap[entry.stage]}
                                        {entry.level === "danger" ? " · 异常" : ""}
                                      </span>
                                    </div>
                                    <ul className="ml-4 space-y-1 border-l border-border/70 pl-3">
                                      {entry.items.map((todo) => {
                                        const ActionIcon = getPrepTodoActionIcon(todo);
                                        return (
                                          <li
                                            key={todo.key}
                                            className="flex flex-wrap items-center gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-muted/35"
                                          >
                                            <div className="min-w-0 flex-1">
                                              <div className="font-medium text-foreground">
                                                {todo.shortText ?? todo.text}
                                              </div>
                                              {todo.sub && (
                                                <div className="text-[11px] text-muted-foreground">
                                                  {todo.sub}
                                                </div>
                                              )}
                                            </div>
                                            {todo.actionKind && todo.actionLabel && (
                                              <Button
                                                type="button"
                                                size="xs"
                                                variant={
                                                  todo.level === "danger"
                                                    ? "destructive"
                                                    : "outline"
                                                }
                                                onClick={() => handlePrepTodoAction(todo)}
                                              >
                                                <ActionIcon /> {todo.actionLabel}
                                              </Button>
                                            )}
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  </li>
                                );
                              }

                              if (entry.kind === "waiting_deck_group") {
                                return (
                                  <li
                                    key={entry.key}
                                    data-prep-group="waiting-deck"
                                    className="space-y-1.5 bg-muted/25 px-2.5 py-2 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Badge
                                          variant="secondary"
                                          className="h-5 px-1.5 text-[11px] font-medium"
                                        >
                                          {entry.badgeLabel}
                                        </Badge>
                                        <span className="text-[11px] text-muted-foreground">
                                          导入课件后即可依次完成以下 {entry.items.length} 项
                                        </span>
                                      </div>
                                      <span className="shrink-0 text-[11px] text-muted-foreground">
                                        {stageNameMap[entry.stage]}
                                      </span>
                                    </div>
                                    <ul className="space-y-1 pl-1">
                                      {entry.items.map((todo) => (
                                        <li
                                          key={todo.key}
                                          className="flex items-start gap-2 text-[11px]"
                                        >
                                          <span
                                            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
                                            aria-hidden="true"
                                          />
                                          <div className="min-w-0 flex-1">
                                            <span className="font-medium text-foreground/85">
                                              {todo.shortText ?? todo.text}
                                            </span>
                                            {todo.sub && (
                                              <span className="ml-1.5 text-muted-foreground">
                                                · {todo.sub}
                                              </span>
                                            )}
                                          </div>
                                        </li>
                                      ))}
                                    </ul>
                                  </li>
                                );
                              }

                              const todo = entry.item;
                              const ActionIcon = getPrepTodoActionIcon(todo);
                              return (
                                <li
                                  key={todo.key}
                                  className="flex flex-wrap items-center gap-2.5 px-1 py-2 text-xs transition-colors hover:bg-muted/30"
                                >
                                  <span
                                    className={cn(
                                      "size-2 shrink-0 rounded-full",
                                      todo.level === "danger"
                                        ? "bg-destructive"
                                        : todo.level === "warn"
                                          ? "bg-amber-500"
                                          : "bg-sky-500",
                                    )}
                                    aria-hidden="true"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="font-medium text-foreground">{todo.text}</div>
                                    {todo.sub && (
                                      <div className="text-[11px] text-muted-foreground">
                                        {todo.sub}
                                      </div>
                                    )}
                                  </div>
                                  <span className="shrink-0 text-[11px] text-muted-foreground">
                                    {stageNameMap[todo.stage]}
                                    {todo.level === "info"
                                      ? " · 建议"
                                      : todo.level === "danger"
                                        ? " · 异常"
                                        : ""}
                                  </span>
                                  {todo.actionKind && todo.actionLabel && (
                                    <Button
                                      type="button"
                                      size="xs"
                                      variant={todo.level === "danger" ? "destructive" : "outline"}
                                      onClick={() => handlePrepTodoAction(todo)}
                                    >
                                      <ActionIcon /> {todo.actionLabel}
                                    </Button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                          {groupedPrepTodos.length > 5 && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="w-full text-muted-foreground"
                              onClick={() => setPrepShowAll((prev) => !prev)}
                            >
                              {prepShowAll ? <ChevronUp /> : <ChevronDown />}
                              <span>
                                {prepShowAll
                                  ? "收起待办"
                                  : `展开其余 ${hiddenPrepTodoCount} 项待办`}
                              </span>
                            </Button>
                          )}
                        </div>
                      )}
                    </section>
                  )}

                  {/* D3 Stage 1 — 1 · 教学资料 */}
                  <section id="stage-1" aria-label="教学资料" className="space-y-3.5 border-b pb-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary tabular-nums">
                          1
                        </span>
                        <h3 className="text-base font-semibold tracking-tight text-foreground">
                          教学资料
                        </h3>
                        <span className="text-xs text-muted-foreground">
                          PPT / PDF 课件计 0–3★
                        </span>
                      </div>
                      {/* EXACT action order: 管理知识点 -> 关联已有资料 -> 上传课件 / 资料 */}
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => openKpsView(false)}
                        >
                          <Network />
                          <span>管理知识点 ({activeChapterKps.length})</span>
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
                      </div>
                    </div>

                    <div className="space-y-3">
                      <ErrorNotice message={materialTasks.error} />
                      {chapterDecks.length === 0 ? (
                        <div className="rounded-lg border border-dashed py-6">
                          <Empty
                            title="本章还没有课件"
                            description="上传 PPT 或 PDF 后默认设为必做、读完整份，支持精编口播讲稿与随堂小测。"
                          >
                            <div className="flex flex-wrap justify-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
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
                        <ChapterDecksList
                          courseId={courseId}
                          chapterId={activeChapter.id}
                          allTasks={materialTasks.data?.items ?? []}
                          materialsById={materialsById}
                          chapterMaterials={chapterMaterials}
                          videosByMaterialId={videosByMaterialId}
                          liveVideoJobsByMaterialId={liveVideoJobsByMaterialId}
                          onReload={reloadAll}
                          onOpenDeck={(mat) =>
                            openDeckFocus(mat, { chapterId: activeChapter.id, fromView: "chapter" })
                          }
                          onOpenDeckPanel={(mat, panel) =>
                            openDeckFocus(mat, {
                              chapterId: activeChapter.id,
                              panel,
                              fromView: "chapter",
                            })
                          }
                          onPreview={(mat) => void previewMaterial(mat)}
                          onEditMaterial={editMaterial}
                          onRetryMaterial={(mat) => void retryMaterial(mat)}
                          onDetachMaterial={(mat) =>
                            void handleDetachMaterial(mat, activeChapter.id)
                          }
                          onDeleteMaterial={askDeleteMaterial}
                        />
                      )}

                      {/* Reference materials — ONLY render when count > 0, collapsible */}
                      {referenceMaterials.length > 0 && (
                        <Collapsible
                          open={refsOpen}
                          onOpenChange={setRefsOpen}
                          className="border-b border-border/60"
                        >
                          <CollapsibleTrigger
                            type="button"
                            className="flex w-full items-center justify-between gap-2 px-1 py-2 text-left text-xs font-medium text-foreground transition-colors hover:text-primary"
                          >
                            <span className="inline-flex items-center gap-2">
                              <FolderOpen className="size-3.5 text-muted-foreground" />
                              <span>参考资料 · {referenceMaterials.length} 份</span>
                              <span className="font-normal text-muted-foreground">
                                视频与文本，不计星
                              </span>
                            </span>
                            <ChevronDown
                              className={cn(
                                "size-3.5 text-muted-foreground transition-transform duration-150",
                                refsOpen && "rotate-180",
                              )}
                            />
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <ul className="divide-y divide-border/60 border-t border-border/60 pb-1">
                              {referenceMaterials.map((mat) => {
                                const isVideo = mat.kind.trim().toLowerCase() === "video";
                                return (
                                  <li
                                    key={mat.id}
                                    className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 text-xs transition-colors hover:bg-muted/30"
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                                        {isVideo ? "视频" : "文本"}
                                      </Badge>
                                      <span className="truncate font-medium text-foreground">
                                        {mat.title}
                                      </span>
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
                                    <div className="flex shrink-0 items-center gap-1">
                                      {isVideo ? (
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="outline"
                                          onClick={() => {
                                            setView("videos");
                                            syncLocalNavigation("videos", {
                                              material: String(mat.id),
                                            });
                                          }}
                                        >
                                          <Film /> 在视频管理查看
                                        </Button>
                                      ) : (
                                        <Button
                                          type="button"
                                          size="xs"
                                          variant="outline"
                                          disabled={mat.status !== "ready"}
                                          onClick={() => void previewMaterial(mat)}
                                        >
                                          <Eye /> 预览
                                        </Button>
                                      )}
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="ghost"
                                        onClick={() =>
                                          void handleDetachMaterial(mat, activeChapter.id)
                                        }
                                      >
                                        <Unlink /> 移出本章
                                      </Button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          </CollapsibleContent>
                        </Collapsible>
                      )}
                    </div>
                  </section>

                  {/* D4 Stage 2 — 2 · 练习与测验 (Grouped Practices + Boss Assessments) */}
                  <section id="stage-2" aria-label="练习与测验" className="space-y-4 border-b pb-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary tabular-nums">
                          2
                        </span>
                        <h3 className="text-base font-semibold tracking-tight text-foreground">
                          练习与测验
                        </h3>
                        <span className="text-xs text-muted-foreground">
                          练习计 0–3★；章末测验全部判完后解锁下一章
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            setWizardState({
                              open: true,
                              editing: null,
                              initialKind: "objective",
                            })
                          }
                        >
                          <Plus /> 客观练习
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            setWizardState({
                              open: true,
                              editing: null,
                              initialKind: "programming",
                            })
                          }
                        >
                          <Code2 /> 编程练习
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() =>
                            setWizardState({
                              open: true,
                              editing: null,
                              initialKind: "assessment",
                            })
                          }
                        >
                          <Award /> 章末测验
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {/* Group 1: 闯关练习 */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                          <span>闯关练习 · {chapterPractices.length}</span>
                        </div>
                        {chapterPractices.length === 0 ? (
                          <div className="rounded-lg border border-dashed px-4 py-4 text-center text-xs text-muted-foreground">
                            还没有练习。客观练习可按知识点自动抽题，编程练习在浏览器评测公开样例。
                          </div>
                        ) : (
                          <SortableActivities
                            items={chapterPractices}
                            allItems={chapterActivities}
                            courseId={courseId}
                            chapterId={activeChapter.id}
                            reload={reloadCourse}
                            renderRow={renderActivityRow}
                            listClassName="divide-y border-y"
                            rowClassName="flex flex-wrap items-center gap-2.5 px-2 py-2.5 transition-colors hover:bg-muted/35"
                          />
                        )}
                      </div>

                      {/* Group 2: 章末测验（Boss） */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                          <span>
                            章末测验（Boss）· 达到 {prepSummary?.effectiveThreshold ?? 0}★ 解锁
                          </span>
                        </div>
                        {chapterAssessments.length === 0 ? (
                          <div className="rounded-lg border border-dashed px-4 py-4 text-center text-xs text-muted-foreground">
                            没有章末测验。学生达到门槛后直接通关本章。
                          </div>
                        ) : (
                          <SortableActivities
                            items={chapterAssessments}
                            allItems={chapterActivities}
                            courseId={courseId}
                            chapterId={activeChapter.id}
                            reload={reloadCourse}
                            renderRow={renderActivityRow}
                            listClassName="divide-y border-y"
                            rowClassName="flex flex-wrap items-center gap-2.5 px-2 py-2.5 transition-colors hover:bg-muted/35"
                          />
                        )}
                      </div>
                    </div>
                  </section>

                  {/* D5 Stage 3 — 3 · 门槛、地图与章节安排 (3-Card Summary Grid) */}
                  <section
                    id="stage-3"
                    aria-label="门槛、地图与章节安排"
                    className="space-y-4"
                  >
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary tabular-nums">
                        3
                      </span>
                      <h3 className="text-base font-semibold tracking-tight text-foreground">
                        门槛、地图与章节安排
                      </h3>
                      <span className="text-xs text-muted-foreground">
                        攒多少星进考场、在哪张地图上学、哪个班什么时候能进
                      </span>
                    </div>

                    <div className="grid gap-4 lg:grid-cols-3">
                      {/* Card 1: 星级门槛 */}
                      <Card size="sm" className="flex flex-col justify-between">
                        <CardHeader className="pb-2">
                          <div className="flex items-center gap-1.5">
                            <Star className="size-4 text-amber-500" aria-hidden="true" />
                            <CardTitle className="text-sm">星级门槛</CardTitle>
                          </div>
                          <CardAction>
                            <Badge variant="outline">
                              {prepSummary?.thresholdTierLabel ?? "标准"}
                            </Badge>
                          </CardAction>
                        </CardHeader>
                        <CardContent className="flex flex-1 flex-col justify-between gap-4">
                          <div className="space-y-3">
                            <div className="flex items-baseline gap-1.5 pt-0.5 tabular-nums">
                              <span className="text-4xl leading-none font-bold tracking-tight text-foreground">
                                {prepSummary?.effectiveThreshold ?? 0}
                              </span>
                              <span className="inline-flex items-baseline gap-1 text-base font-medium text-muted-foreground">
                                <span className="text-muted-foreground/70">/</span>
                                <span>{prepSummary?.maxStars ?? 0}</span>
                                <Star
                                  className="size-4 shrink-0 self-center fill-amber-400 text-amber-500"
                                  aria-hidden="true"
                                />
                              </span>
                            </div>
                            <Progress
                              value={
                                prepSummary && prepSummary.maxStars > 0
                                  ? Math.round(
                                      (prepSummary.effectiveThreshold / prepSummary.maxStars) * 100,
                                    )
                                  : 0
                              }
                              indicatorClassName="bg-amber-500"
                            />
                            <p className="text-xs leading-relaxed text-muted-foreground tabular-nums">
                              必做 {prepSummary?.requiredCount ?? 0} 项（满星{" "}
                              {prepSummary?.maxStars ?? 0}★）· 选做 {prepSummary?.optionalCount ?? 0}{" "}
                              项可补星 ·{" "}
                              <span className="whitespace-nowrap">
                                测验 {chapterAssessments.length} 场
                              </span>
                            </p>
                            {prepSummary?.thresholdOutOfRange && (
                              <p className="text-xs font-medium text-destructive">
                                保存值超过满星，现在按 {prepSummary.maxStars}★ 生效
                              </p>
                            )}
                            {chapterAssessments.length === 0 && (
                              <p className="text-xs text-muted-foreground">
                                没有已发布测验：达到门槛就通关本章
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              onClick={() => setThresholdDialogOpen(true)}
                            >
                              <SlidersHorizontal /> 调整门槛
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => setStarRulesOpen(true)}
                            >
                              <Star /> 计星规则
                            </Button>
                          </div>
                        </CardContent>
                      </Card>

                      {/* Card 2: 章节地图 */}
                      <Card size="sm" className="flex flex-col justify-between">
                        <CardHeader className="pb-2">
                          <div className="flex items-center gap-1.5">
                            <MapIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                            <CardTitle className="text-sm">章节地图</CardTitle>
                          </div>
                          <CardAction>
                            <Badge variant={activeMapVisual?.isFixed ? "info" : "outline"}>
                              {activeMapVisual?.isFixed ? "首章固定" : "可定制"}
                            </Badge>
                          </CardAction>
                        </CardHeader>
                        <CardContent className="flex flex-1 flex-col justify-between gap-4">
                          <div className="space-y-2.5">
                            {/* 5-color theme palette swatch */}
                            <div
                              aria-hidden="true"
                              className="flex h-2.5 w-full overflow-hidden rounded-full"
                            >
                              {(activeMapVisual?.swatches ?? THEME_SWATCHES.spring_academy).map(
                                (color, idx) => (
                                  <span
                                    key={idx}
                                    className="flex-1"
                                    style={{ backgroundColor: color }}
                                  />
                                ),
                              )}
                            </div>
                            <div className="text-base font-semibold text-foreground">
                              {activeMapVisual?.name ?? "动态地图"}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {activeMapVisual?.meta}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              onClick={() => setMapChapter(activeChapter)}
                            >
                              <MapIcon />
                              {activeMapVisual?.isFixed ? "查看地图" : "设置地图"}
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={(!refClassroom && !onOpenTownPreview) || enteringTown}
                              onClick={() => void handleEnterTown(activeChapter)}
                            >
                              <ExternalLink /> 体验本章
                            </Button>
                          </div>
                        </CardContent>
                      </Card>

                      {/* Card 3: 各班章节安排 */}
                      <Card size="sm" className="flex flex-col justify-between">
                        <CardHeader className="pb-2">
                          <div className="flex items-center gap-1.5">
                            <CalendarDays
                              className="size-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <CardTitle className="text-sm">各班章节安排</CardTitle>
                          </div>
                          <CardAction>
                            <span className="text-[11px] text-muted-foreground">每个班单独安排</span>
                          </CardAction>
                        </CardHeader>
                        <CardContent className="flex flex-1 flex-col justify-between gap-4">
                          {activeClassrooms.length === 0 ? (
                            <p className="text-xs text-muted-foreground">还没有在教班级。</p>
                          ) : !releasesLoaded ? (
                            <p className="text-xs text-muted-foreground">正在加载各班开放状态…</p>
                          ) : (
                            <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
                              {activeClassrooms.map((room) => {
                                const release = (releasesByClassroom.get(room.id) ?? []).find(
                                  (r) => r.chapter_id === activeChapter.id,
                                );
                                const state = chapterReleaseState(release);
                                const meta = RELEASE_BADGE_META[state];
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
                                    <Badge variant={meta.variant}>{meta.label}</Badge>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          <div className="pt-1">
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
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Shared Modals                                                      */}
      {/* ================================================================= */}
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
          <MaterialDialog
            editor={materialEditor}
            course={course}
            autoBatchMode={materialDialogAutoBatch}
          />
        )}

        {activeChapter && wizardState.open && (
          <ActivityWizardModal
            open={wizardState.open}
            courseId={courseId}
            chapterId={activeChapter.id}
            editing={wizardState.editing}
            initialKind={wizardState.initialKind}
            onOpenChange={(next) => {
              if (!next) setWizardState((prev) => ({ ...prev, open: false }));
            }}
            onSaved={reloadCourse}
            onOpenCoursewarePage={(matId, pageNo) => openDeckById(matId, pageNo)}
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
            key={`${courseId}:${listening.material.id}`}
            courseId={courseId}
            materialId={listening.material.id}
            title={listening.material.title}
            initialPage={listening.initialPage}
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

      {thresholdDialogOpen && activeChapter && prepSummary && (
        <ChapterThresholdDialog
          chapter={activeChapter}
          chapterNumber={activeChapterNumber}
          requiredCount={prepSummary.requiredCount}
          maxStars={prepSummary.maxStars}
          onClose={() => setThresholdDialogOpen(false)}
          onSaved={reloadCourse}
        />
      )}

      {starRulesOpen && (
        <Dialog open onOpenChange={(next) => !next && setStarRulesOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>章节计星规则</DialogTitle>
              <DialogDescription>
                学生完成课件阅读、随堂小测与闯关练习获得星级，达到门槛后解锁章末测验。
              </DialogDescription>
            </DialogHeader>
            <StarRulesContent />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStarRulesOpen(false)}>
                <Check /> 知道了
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {focusRuleTask && focusChapter && (
        <MaterialOptions
          item={focusRuleTask}
          onSave={async (updated) => {
            await api.put(
              `/teacher/chapters/${focusChapter.id}/material-tasks/${updated.material_id}`,
              {
                task_role: updated.task_role,
                rule: updated.rule,
              },
            );
            toast.add({ title: "阅读要求已更新", type: "success" });
            reloadMaterialTasks();
          }}
          onClose={() => setFocusRuleTask(null)}
        />
      )}

      {previewActivity && activeChapter && (
        <ActivityQuestionsPreviewDialog
          courseId={courseId}
          chapterId={activeChapter.id}
          activity={previewActivity}
          chapterPoints={activeChapterKps}
          onClose={() => setPreviewActivity(null)}
          onEdit={() => {
            openActivityWizard(previewActivity);
          }}
        />
      )}

      {publishGate && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && updatingActivityId !== publishGate.activity.id) {
              setPublishGate(null);
            }
          }}
        >
          <DialogContent
            className="sm:max-w-lg"
            showCloseButton={updatingActivityId !== publishGate.activity.id}
          >
            <DialogHeader>
              <div className="flex items-start gap-3 pr-6">
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg border",
                    publishGate.mode === "blocked"
                      ? "border-destructive/20 bg-destructive/10 text-destructive"
                      : "border-amber-300/70 bg-amber-50 text-amber-700 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-300",
                  )}
                >
                  <AlertTriangle className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 space-y-1">
                  <DialogTitle>
                    {publishGate.mode === "blocked"
                      ? `暂不可发布「${publishGate.activity.title}」`
                      : `降级发布确认 · ${publishGate.activity.title}`}
                  </DialogTitle>
                  <DialogDescription>{publishGate.message}</DialogDescription>
                </div>
              </div>
            </DialogHeader>

            {publishGate.issues.length > 0 && (
              <ul className="max-h-60 space-y-1.5 overflow-y-auto rounded-lg border bg-muted/25 p-3 text-xs [scrollbar-width:thin]">
                {publishGate.issues.map((item) => (
                  <li
                    key={item.knowledgePointId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-foreground" title={item.title}>
                        {item.title}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        {publishGate.mode === "blocked" ? (
                          <>
                            每轮需基础 {item.baseRequired} 题
                            {item.byKindShortage > 0
                              ? ` · 指定题型缺 ${item.byKindShortage} 题`
                              : ""}
                            {item.draftCount > 0 ? ` · 另有 ${item.draftCount} 道待审草稿` : ""}
                          </>
                        ) : (
                          <>
                            基础 {item.baseRequired} + 补充池 {item.reserve} 题
                            {item.draftCount > 0 ? ` · 另有 ${item.draftCount} 道待审草稿` : ""}
                          </>
                        )}
                      </div>
                    </div>
                    <Badge
                      variant={publishGate.mode === "blocked" ? "destructive" : "warning"}
                      className="shrink-0 tabular-nums"
                    >
                      {publishGate.mode === "blocked"
                        ? `可用 ${item.available} 题 / 需基础 ${item.baseRequired} 题`
                        : `可用 ${item.available} / 推荐 ${item.recommendedTotal} 题`}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}

            <DialogFooter className="flex-wrap gap-2">
              {publishGate.mode === "blocked" ? (
                <>
                  <Button type="button" variant="outline" onClick={() => setPublishGate(null)}>
                    <X /> 关闭
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      const target = publishGate.activity;
                      setPublishGate(null);
                      openActivityWizard(target);
                    }}
                  >
                    <Pencil />
                    {publishGate.reason === "empty_fixed" ? "去编辑 / 组题" : "去编辑 / 补题"}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={updatingActivityId === publishGate.activity.id}
                    onClick={() => setPublishGate(null)}
                  >
                    <X /> 取消
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={updatingActivityId === publishGate.activity.id}
                    onClick={() => {
                      const target = publishGate.activity;
                      setPublishGate(null);
                      openActivityWizard(target);
                    }}
                  >
                    <Pencil /> 去补题
                  </Button>
                  <Button
                    type="button"
                    disabled={updatingActivityId === publishGate.activity.id}
                    onClick={() => void handleConfirmDegradedPublish()}
                  >
                    {updatingActivityId === publishGate.activity.id ? (
                      <LoaderCircle
                        className="animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <Send />
                    )}
                    {updatingActivityId === publishGate.activity.id
                      ? "发布中…"
                      : "确认降级发布"}
                  </Button>
                </>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {taskCommands.feedback}
    </div>
  );
}
