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
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderOpen,
  FolderUp,
  GripVertical,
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
import { Separator } from "@/components/ui/separator";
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
import { ReplyMarkdown } from "@/features/analytics/assistant/reply-markdown";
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
import { readReferenceSolution } from "../../../../shared/codingQuestions";
import {
  defaultThemeForChapterOrder,
  SCALE_MODES,
  THEME_MAP,
} from "../../../../shared/world/chapterMap/themes";
import type { ChapterMapThemeId } from "../../../../shared/world/chapterMap/types";
import { ChapterNavRail } from "./chapter-nav-rail";
import { ChapterPrepSegments } from "./chapter-prep-segments";
import {
  computeChapterPrepSummary,
  getDeckVideoStatus,
  groupChapterPrepTodos,
  type ChapterPrepSummary,
  type ChapterPrepTodoItem,
} from "./chapter-prep-summary";
import { formatChapterLabel } from "./chapter-title";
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
  published: { icon: LockOpen, label: "已开放", variant: "secondary" as const },
  scheduled: { icon: Clock3, label: "定时开放", variant: "secondary" as const },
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
// Inline Modals: Threshold Editor, Star Rules, and Activity Questions Preview
// =========================================================================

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
                <StarRulesContent compact />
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
  knowledgePointIds: number[];
}

function formatPreviewOption(opt: unknown, index: number): { label: string; text: string } {
  const fallback = String.fromCharCode(65 + index);
  if (typeof opt === "string") return { label: fallback, text: opt };
  if (opt && typeof opt === "object") {
    const record = opt as Record<string, unknown>;
    const label =
      typeof record.key === "string"
        ? record.key
        : typeof record.label === "string"
          ? record.label
          : fallback;
    const text =
      typeof record.text === "string"
        ? record.text
        : typeof record.content === "string"
          ? record.content
          : typeof record.value === "string"
            ? record.value
            : JSON.stringify(opt);
    return { label, text };
  }
  return { label: fallback, text: String(opt ?? "") };
}

function unwrapPreviewAnswer(
  raw: unknown,
  kind: string,
): string | boolean | string[] | null {
  if (raw == null) return null;
  const value =
    typeof raw === "object" && !Array.isArray(raw) && "value" in raw
      ? (raw as { value: unknown }).value
      : raw;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (kind === "boolean") {
      const lower = trimmed.toLowerCase();
      if (lower === "true" || lower === "正确" || lower === "对" || lower === "是") {
        return true;
      }
      if (lower === "false" || lower === "错误" || lower === "错" || lower === "否") {
        return false;
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    const items = value
      .filter(
        (item): item is string | number =>
          (typeof item === "string" && item.trim().length > 0) || typeof item === "number",
      )
      .map((item) => String(item));
    return items.length > 0 ? items : null;
  }
  return null;
}

function resolvePreviewCorrectOptionIndexes(
  options: unknown[],
  formatted: { label: string; text: string }[],
  unwrappedAnswer: string | boolean | string[] | null,
  kind: string,
): Set<number> {
  const matched = new Set<number>();
  if (unwrappedAnswer === null || formatted.length === 0) return matched;

  if (typeof unwrappedAnswer === "boolean") {
    const expectedTokens = unwrappedAnswer
      ? new Set(["正确", "对", "true", "是"])
      : new Set(["错误", "错", "false", "否"]);
    formatted.forEach((item, idx) => {
      if (expectedTokens.has(item.text.trim().toLowerCase())) {
        matched.add(idx);
      }
    });
    return matched;
  }

  const targets = (Array.isArray(unwrappedAnswer) ? unwrappedAnswer : [unwrappedAnswer])
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (targets.length === 0) return matched;
  const targetSet = new Set(targets);

  formatted.forEach((item, idx) => {
    const rawOpt = options[idx];
    if (
      targetSet.has(item.text.trim()) ||
      (typeof rawOpt === "string" && targetSet.has(rawOpt.trim()))
    ) {
      matched.add(idx);
    }
  });

  if (matched.size === 0 && kind !== "boolean") {
    const upperTargets = new Set(targets.map((entry) => entry.toUpperCase()));
    formatted.forEach((item, idx) => {
      if (upperTargets.has(item.label.trim().toUpperCase())) {
        matched.add(idx);
      }
    });
  }

  return matched;
}

function extractQuestionExplanation(question: Question): string {
  const record = question as Question & { explanation?: unknown; analysis?: unknown };
  const source = question.source && typeof question.source === "object" ? question.source : null;
  const candidates = [
    record.explanation,
    record.analysis,
    source?.explanation,
    source?.analysis,
  ];
  for (const item of candidates) {
    if (typeof item === "string" && item.trim()) {
      return item.trim();
    }
  }
  return "";
}

function PreviewQuestionExpandedBody({
  question,
  fallbackPrompt,
  loading,
  error,
  onRetry,
}: {
  question?: Question;
  fallbackPrompt: string;
  loading: boolean;
  error?: string;
  onRetry: () => void;
}) {
  if (loading && !question) {
    return (
      <div
        role="status"
        className="mt-2.5 flex items-center gap-2 border-t pt-2.5 text-xs text-muted-foreground"
      >
        <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>正在加载题目详情…</span>
      </div>
    );
  }

  if (error && !question) {
    return (
      <div className="mt-2.5 space-y-2 border-t pt-2.5">
        <ErrorNotice message={error} />
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          <RefreshCw /> 重试加载
        </Button>
      </div>
    );
  }

  if (!question) return null;

  const isPython = question.kind === "python";
  const rawOptions = isPython
    ? []
    : Array.isArray(question.options) && question.options.length > 0
      ? question.options
      : question.kind === "boolean"
        ? ["正确", "错误"]
        : [];
  const formattedOptions = rawOptions.map((opt, idx) => formatPreviewOption(opt, idx));
  const unwrappedAnswer = isPython ? null : unwrapPreviewAnswer(question.answer, question.kind);
  const correctOptionIndexes = resolvePreviewCorrectOptionIndexes(
    rawOptions,
    formattedOptions,
    unwrappedAnswer,
    question.kind,
  );
  const showStandaloneAnswer =
    !isPython &&
    unwrappedAnswer !== null &&
    (formattedOptions.length === 0 || correctOptionIndexes.size === 0);
  const publicSamples = isPython && Array.isArray(question.samples) ? question.samples : [];
  const referenceSolution = isPython ? readReferenceSolution(question.answer).trim() : "";
  const explanation = extractQuestionExplanation(question);
  const promptText = question.prompt?.trim() ? question.prompt : fallbackPrompt;

  return (
    <div className="mt-2.5 space-y-3 border-t pt-2.5 text-xs">
      <div className="space-y-1">
        <h4 className="text-[11px] font-medium text-muted-foreground">完整题干</h4>
        <div className="min-w-0 rounded-md border bg-muted/20 p-2.5">
          {promptText.trim() ? (
            <ReplyMarkdown content={promptText} className="space-y-1.5 text-xs leading-relaxed" />
          ) : (
            <span className="text-muted-foreground">（无题干内容）</span>
          )}
        </div>
      </div>

      {formattedOptions.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-[11px] font-medium text-muted-foreground">选项与标准答案</h4>
          <ul className="space-y-1.5">
            {formattedOptions.map((item, idx) => {
              const isCorrect = correctOptionIndexes.has(idx);
              return (
                <li
                  key={`${item.label}-${idx}`}
                  data-correct={isCorrect ? "true" : undefined}
                  className={cn(
                    "flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs",
                    isCorrect
                      ? "border-foreground/30 bg-muted/45"
                      : "bg-background",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 font-mono font-semibold",
                      isCorrect
                        ? "text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {item.label}.
                  </span>
                  <div className="min-w-0 flex-1">
                    {item.text.trim() ? (
                      <ReplyMarkdown
                        content={item.text}
                        className="space-y-1 text-xs leading-relaxed"
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                  {isCorrect && (
                    <Badge
                      variant="secondary"
                      className="mt-0.5 shrink-0 gap-1 text-[11px] font-medium"
                    >
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      正确答案
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {showStandaloneAnswer && (
        <div className="space-y-1">
          <h4 className="text-[11px] font-medium text-muted-foreground">参考答案</h4>
          <div
            data-correct="true"
            className="flex flex-wrap items-center gap-2 rounded-md border border-foreground/30 bg-muted/45 px-2.5 py-2 text-xs"
          >
            <Badge
              variant="secondary"
              className="shrink-0 gap-1 text-[11px] font-medium"
            >
              <CheckCircle2 className="size-3" aria-hidden="true" />
              正确答案
            </Badge>
            <div className="min-w-0 flex-1">
              {typeof unwrappedAnswer === "boolean" ? (
                <span className="font-medium text-foreground">
                  {unwrappedAnswer ? "正确" : "错误"}
                </span>
              ) : Array.isArray(unwrappedAnswer) ? (
                <div className="flex flex-wrap gap-1.5">
                  {unwrappedAnswer.map((ans, idx) => (
                    <code
                      key={`${ans}-${idx}`}
                      className="rounded border bg-background px-1.5 py-0.5 font-mono text-xs text-foreground"
                    >
                      {ans}
                    </code>
                  ))}
                </div>
              ) : (
                <ReplyMarkdown
                  content={unwrappedAnswer}
                  className="space-y-1 text-xs leading-relaxed"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {isPython && (
        <div className="space-y-1.5">
          <h4 className="text-[11px] font-medium text-muted-foreground">公开样例</h4>
          {publicSamples.length > 0 ? (
            <div className="space-y-1.5">
              {publicSamples.map((sample, idx) => (
                <div
                  key={idx}
                  className="space-y-1 rounded-md border bg-muted/20 p-2.5 text-xs"
                >
                  <div className="font-medium text-foreground">公开样例 {idx + 1}</div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="min-w-0 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground">输入</span>
                      <pre className="m-0 overflow-x-auto rounded border bg-background px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground">
                        {sample.input || "（无输入）"}
                      </pre>
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground">期望输出</span>
                      <pre className="m-0 overflow-x-auto rounded border bg-background px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground">
                        {sample.expected_output ?? sample.output ?? ""}
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">暂无公开样例</p>
          )}
          {referenceSolution && (
            <div className="space-y-1 pt-1">
              <h4 className="text-[11px] font-medium text-muted-foreground">参考答案代码</h4>
              <pre className="m-0 overflow-x-auto rounded-md border bg-muted/35 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre text-foreground">
                {referenceSolution}
              </pre>
            </div>
          )}
        </div>
      )}

      <div className="space-y-1">
        <h4 className="text-[11px] font-medium text-muted-foreground">题目解析</h4>
        {explanation ? (
          <div className="min-w-0 rounded-md border bg-muted/15 p-2.5">
            <ReplyMarkdown
              content={explanation}
              className="space-y-1.5 text-xs leading-relaxed"
            />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">暂未填写题目解析</p>
        )}
      </div>
    </div>
  );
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
  const [selectedKpId, setSelectedKpId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [detailCache, setDetailCache] = useState<Record<string, Question>>({});
  const [detailLoading, setDetailLoading] = useState<Record<string, boolean>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});

  const detailCacheRef = useRef<Record<string, Question>>({});
  const inFlightRef = useRef<Map<string, AbortController>>(new Map());

  const isGoalPractice =
    activity.kind === "practice" &&
    activity.practice_kind !== "programming" &&
    Boolean(activity.practice_rules?.goals?.length);

  const kpTitleMap = useMemo(
    () => new Map(chapterPoints.map((kp) => [kp.id, cleanGraphLabel(kp.title)])),
    [chapterPoints],
  );

  useEffect(() => {
    const inFlight = inFlightRef.current;
    return () => {
      for (const ctrl of inFlight.values()) ctrl.abort();
      inFlight.clear();
    };
  }, [activity.id, courseId]);

  useEffect(() => {
    const controller = new AbortController();
    for (const ctrl of inFlightRef.current.values()) ctrl.abort();
    inFlightRef.current.clear();
    detailCacheRef.current = {};
    setSelectedKpId(null);
    setExpandedIds(new Set());
    setDetailCache({});
    setDetailLoading({});
    setDetailErrors({});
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
              knowledgePointIds: q.knowledge_point_ids,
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
              knowledgePointIds: hit.knowledge_point_ids,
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
          const seeded: Record<string, Question> = {};
          for (const res of fetched) {
            if (res.status === "fulfilled" && res.value) {
              const q = res.value;
              seeded[q.id] = q;
              out.push({
                id: q.id,
                title: q.title,
                kind: q.kind,
                prompt: q.prompt,
                difficulty:
                  typeof q.source?.difficulty === "string" ? q.source.difficulty : null,
                knowledgePointIds: q.knowledge_point_ids,
              });
            }
          }
          if (Object.keys(seeded).length > 0) {
            detailCacheRef.current = { ...detailCacheRef.current, ...seeded };
            setDetailCache((prev) => ({ ...prev, ...seeded }));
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
  }, [activity, chapterId, courseId, isGoalPractice]);

  const ensureQuestionDetail = useCallback(
    (qid: string) => {
      if (detailCacheRef.current[qid] || inFlightRef.current.has(qid)) return;
      const ctrl = new AbortController();
      inFlightRef.current.set(qid, ctrl);
      setDetailLoading((prev) => ({ ...prev, [qid]: true }));
      setDetailErrors((prev) => {
        if (!prev[qid]) return prev;
        const next = { ...prev };
        delete next[qid];
        return next;
      });
      api
        .get<Question>(
          scoped(`/teacher/questions/${encodeURIComponent(qid)}`, courseId),
          ctrl.signal,
        )
        .then((full) => {
          if (ctrl.signal.aborted || !full) return;
          detailCacheRef.current = { ...detailCacheRef.current, [qid]: full };
          setDetailCache((prev) => ({ ...prev, [qid]: full }));
        })
        .catch((cause) => {
          if (ctrl.signal.aborted) return;
          setDetailErrors((prev) => ({ ...prev, [qid]: errorMessage(cause) }));
        })
        .finally(() => {
          inFlightRef.current.delete(qid);
          if (!ctrl.signal.aborted) {
            setDetailLoading((prev) => {
              if (!prev[qid]) return prev;
              const next = { ...prev };
              delete next[qid];
              return next;
            });
          }
        });
    },
    [courseId],
  );

  const goalMatchCounts = useMemo(() => {
    const counts = new Map<number, number>();
    if (!isGoalPractice) return counts;
    for (const q of questions) {
      for (const kid of new Set(q.knowledgePointIds)) {
        counts.set(kid, (counts.get(kid) ?? 0) + 1);
      }
    }
    return counts;
  }, [isGoalPractice, questions]);

  const fixedKpFilters = useMemo(() => {
    if (isGoalPractice) return [];
    const counts = new Map<number, number>();
    for (const q of questions) {
      for (const kid of new Set(q.knowledgePointIds)) {
        counts.set(kid, (counts.get(kid) ?? 0) + 1);
      }
    }
    const ids = Array.from(counts.keys());
    if (ids.length < 2) return [];
    const chapterOrder = new Map(chapterPoints.map((kp, i) => [kp.id, i]));
    ids.sort((a, b) => (chapterOrder.get(a) ?? 9999) - (chapterOrder.get(b) ?? 9999));
    return ids.map((id) => ({
      id,
      title: kpTitleMap.get(id) ?? `知识点 #${id}`,
      count: counts.get(id) ?? 0,
    }));
  }, [isGoalPractice, questions, chapterPoints, kpTitleMap]);

  const filteredQuestions = useMemo(
    () =>
      selectedKpId === null
        ? questions
        : questions.filter((q) => q.knowledgePointIds.includes(selectedKpId)),
    [questions, selectedKpId],
  );

  const allVisibleExpanded =
    filteredQuestions.length > 0 && filteredQuestions.every((q) => expandedIds.has(q.id));

  function toggleExpand(qid: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(qid)) {
        next.delete(qid);
      } else {
        next.add(qid);
        ensureQuestionDetail(qid);
      }
      return next;
    });
  }

  function toggleExpandAllVisible() {
    if (allVisibleExpanded) {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        for (const q of filteredQuestions) next.delete(q.id);
        return next;
      });
      return;
    }
    setExpandedIds((prev) => {
      const next = new Set(prev);
      for (const q of filteredQuestions) {
        next.add(q.id);
        ensureQuestionDetail(q.id);
      }
      return next;
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>预览题目 · {activity.title}</DialogTitle>
          <DialogDescription>
            {isGoalPractice
              ? `按知识点自动抽题：共 ${(activity.practice_rules?.goals ?? []).length} 个知识点目标（点击知识点可筛选对应题池）`
              : `固定题单：共 ${activity.question_ids.length} 道题目`}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
          <ErrorNotice message={error} />

          {isGoalPractice && activity.practice_rules?.goals && (
            <div
              role="group"
              aria-label="按知识点筛选题目"
              className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/20 p-2.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={selectedKpId === null}
                title="查看全部题目"
                onClick={() => setSelectedKpId(null)}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selectedKpId === null
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                    : "border-border bg-background text-foreground/85 hover:border-primary/40 hover:bg-muted/50",
                )}
              >
                全部（{questions.length}）
              </button>
              {activity.practice_rules.goals.map((g) => {
                const kpId = g.knowledge_point_id;
                const active = selectedKpId === kpId;
                const kpName = kpTitleMap.get(kpId) ?? `知识点 #${kpId}`;
                const matchCount = goalMatchCounts.get(kpId) ?? 0;
                return (
                  <button
                    key={kpId}
                    type="button"
                    aria-pressed={active}
                    title="点击按该知识点筛选"
                    onClick={() => setSelectedKpId((prev) => (prev === kpId ? null : kpId))}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                        : "border-border bg-background text-foreground/85 hover:border-primary/40 hover:bg-muted/50",
                    )}
                  >
                    <span>{kpName}</span>
                    <span className={active ? "text-primary-foreground/85" : "text-muted-foreground"}>
                      · 每轮 {g.total} 题{!loading ? `（${matchCount}）` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {!isGoalPractice && !loading && fixedKpFilters.length >= 2 && (
            <div
              role="group"
              aria-label="按知识点筛选题目"
              className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/20 p-2.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={selectedKpId === null}
                title="查看全部题目"
                onClick={() => setSelectedKpId(null)}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selectedKpId === null
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                    : "border-border bg-background text-foreground/85 hover:border-primary/40 hover:bg-muted/50",
                )}
              >
                全部（{questions.length}）
              </button>
              {fixedKpFilters.map((kp) => {
                const active = selectedKpId === kp.id;
                return (
                  <button
                    key={kp.id}
                    type="button"
                    aria-pressed={active}
                    title="点击按该知识点筛选"
                    onClick={() => setSelectedKpId((prev) => (prev === kp.id ? null : kp.id))}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active
                        ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                        : "border-border bg-background text-foreground/85 hover:border-primary/40 hover:bg-muted/50",
                    )}
                  >
                    <span>{kp.title}</span>
                    <span className={active ? "text-primary-foreground/85" : "text-muted-foreground"}>
                      （{kp.count}）
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {loading ? (
            <TableSkeleton rows={4} />
          ) : questions.length === 0 ? (
            <Empty
              title={isGoalPractice ? "题池暂无匹配的可用题目" : "当前活动尚未配置题目"}
              description="可点击下方「编辑」进入向导选题或使用 AI 补题。"
            />
          ) : filteredQuestions.length === 0 ? (
            <Empty
              title="该知识点下暂无匹配题目"
              description="可切换其他知识点筛选，或查看全部题目。"
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSelectedKpId(null)}
              >
                查看全部题目
              </Button>
            </Empty>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground tabular-nums">
                <span>
                  {selectedKpId === null
                    ? `共 ${filteredQuestions.length} 道题目`
                    : `筛选结果：${filteredQuestions.length} / ${questions.length} 道题目`}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={toggleExpandAllVisible}
                >
                  {allVisibleExpanded ? <ChevronUp /> : <ChevronDown />}
                  {allVisibleExpanded ? "收起全部" : "展开全部"}
                </Button>
              </div>
              <ol className="space-y-2">
                {filteredQuestions.map((q, idx) => {
                  const isExpanded = expandedIds.has(q.id);
                  const kpBadges = q.knowledgePointIds
                    .map((kid) => {
                      const title = kpTitleMap.get(kid);
                      return title ? { id: kid, title } : null;
                    })
                    .filter((entry): entry is { id: number; title: string } => Boolean(entry));
                  return (
                    <li
                      key={q.id}
                      className="rounded-lg border bg-card p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 pt-0.5">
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
                          <span className="min-w-0 break-words font-semibold text-foreground">
                            {q.title}
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-expanded={isExpanded}
                          aria-label={`${isExpanded ? "收起详情" : "展开详情"}：${q.title}`}
                          className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => toggleExpand(q.id)}
                        >
                          {isExpanded ? <ChevronUp /> : <ChevronDown />}
                          {isExpanded ? "收起详情" : "展开详情"}
                        </Button>
                      </div>

                      {!isExpanded && q.prompt && (
                        <p className="mt-1.5 line-clamp-3 leading-relaxed text-muted-foreground whitespace-pre-wrap">
                          {q.prompt}
                        </p>
                      )}

                      {kpBadges.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {kpBadges.map((kp) => (
                            <span
                              key={kp.id}
                              className={cn(
                                "rounded px-1.5 py-0.5 text-[10px]",
                                selectedKpId === kp.id
                                  ? "bg-primary/12 font-medium text-primary"
                                  : "bg-muted/70 text-muted-foreground",
                              )}
                            >
                              {kp.title}
                            </span>
                          ))}
                        </div>
                      )}

                      {isExpanded && (
                        <PreviewQuestionExpandedBody
                          question={detailCache[q.id]}
                          fallbackPrompt={q.prompt}
                          loading={Boolean(detailLoading[q.id])}
                          error={detailErrors[q.id]}
                          onRetry={() => ensureQuestionDetail(q.id)}
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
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
            <Pencil /> 编辑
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

  const hasScriptStats = Boolean(
    videoInfo &&
      (!videoInfo.status || videoInfo.status === "ready") &&
      videoInfo.total_pages > 0,
  );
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
  const videoInlineClass =
    videoStatus.state === "failed"
      ? "font-medium text-destructive underline decoration-destructive/40 underline-offset-3 hover:text-destructive/80"
      : videoStatus.state === "stale"
        ? "font-medium text-[#B4691F] underline decoration-[#B4691F]/45 underline-offset-3 hover:text-[#7A4512] dark:text-amber-400 dark:hover:text-amber-300"
        : "text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-3";

  return (
    <li
      ref={drag.setNodeRef}
      style={{
        transform: CSS.Transform.toString(drag.transform),
        transition: drag.transition,
      }}
      data-dragging={drag.isDragging || undefined}
      className="group/row flex flex-wrap items-center gap-3 px-4 py-3.5 transition-colors hover:bg-muted/30 data-[dragging]:relative data-[dragging]:z-10 data-[dragging]:rounded-md data-[dragging]:bg-accent/80 data-[dragging]:shadow-sm"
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

      {/* Document icon */}
      <span
        aria-hidden="true"
        className="grid size-8.5 shrink-0 place-items-center rounded-lg bg-muted/70 text-muted-foreground"
      >
        {isPpt ? <Presentation className="size-4" /> : <FileText className="size-4" />}
      </span>

      {/* Main title + concise inline meta row */}
      <div className="min-w-0 flex-1 space-y-0.5">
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

        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
          <span>{isPpt ? "PPT" : "PDF"}</span>
          <span aria-hidden="true" className="text-border">
            ·
          </span>

          {/* Reading rule */}
          <button
            type="button"
            disabled={busy}
            onClick={() => onEditRule(task)}
            title="点击修改阅读要求"
            className="rounded-xs text-muted-foreground transition-colors hover:text-foreground hover:underline hover:underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {formatReadingRuleConcise(task.rule)}
          </button>

          {/* Script acceptance progress */}
          {hasScriptStats && (
            <>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              {material && isReady ? (
                <button
                  type="button"
                  data-script-status={isScriptDone ? "done" : "pending"}
                  onClick={() => onOpenDeckPanel(material, "script")}
                  className={cn(
                    "rounded-xs tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isScriptDone
                      ? "text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-3"
                      : "font-medium text-[#B4691F] underline decoration-[#B4691F]/45 underline-offset-3 hover:text-[#7A4512] dark:text-amber-400 dark:hover:text-amber-300",
                  )}
                >
                  讲稿 {acceptedPages}/{totalPages}
                  {unacceptedPages > 0 ? ` · ${unacceptedPages} 待审` : ""}
                </button>
              ) : (
                <span
                  data-script-status={isScriptDone ? "done" : "pending"}
                  className="text-muted-foreground tabular-nums"
                >
                  讲稿 {acceptedPages}/{totalPages}
                </span>
              )}
            </>
          )}

          {/* Inserted quiz count */}
          <span aria-hidden="true" className="text-border">
            ·
          </span>
          {material && isReady ? (
            <button
              type="button"
              onClick={() => onOpenDeckPanel(material, "inserted")}
              className={cn(
                "rounded-xs tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                inlineCount > 0
                  ? "text-muted-foreground hover:text-foreground hover:underline hover:underline-offset-3"
                  : "font-medium text-[#B4691F] underline decoration-[#B4691F]/45 underline-offset-3 hover:text-[#7A4512] dark:text-amber-400 dark:hover:text-amber-300",
              )}
            >
              {inlineCount > 0 ? `随堂 ${inlineCount} 题` : "无随堂"}
            </button>
          ) : (
            <span className="text-muted-foreground tabular-nums">
              {inlineCount > 0 ? `随堂 ${inlineCount} 题` : "无随堂"}
            </span>
          )}

          {/* Video status */}
          {material && isReady ? (
            <>
              <span aria-hidden="true" className="text-border">
                ·
              </span>
              <button
                type="button"
                onClick={() => onOpenDeckPanel(material, "video")}
                className={cn(
                  "rounded-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  videoInlineClass,
                )}
              >
                {videoChipLabel}
              </button>
            </>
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
              "rounded px-2 py-1 font-medium transition-colors",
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
              "rounded px-2 py-1 font-medium transition-colors",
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
            size="sm"
            variant="default"
            className="h-7.5 px-2.5 text-xs font-medium shadow-xs"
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
                size="icon-sm"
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
          <ul className="divide-y divide-border/70">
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
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenDeck(mat)}
                      >
                        <BookOpen /> 精编
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={mat.status !== "ready"}
                      onClick={() => onPreview(mat)}
                    >
                      <Eye /> 预览
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`编辑${mat.title}`}
                      onClick={() => onEdit(mat)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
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
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [practiceFilter, setPracticeFilter] = useState<
    "all" | "required" | "optional" | "draft"
  >("all");
  const [kpsInitialOnlyZero, setKpsInitialOnlyZero] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);
  const [chapterDialog, setChapterDialog] = useState<{
    open: boolean;
    editing: Chapter | null;
  }>({ open: false, editing: null });
  const [deletingChapter, setDeletingChapter] = useState<Chapter | null>(null);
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
    prevInitialViewRef.current = initialView;
    if (!initialView) return;
    const parsed = parseStudioRouteParams(routeSearch ?? location.search);
    const resolvedView: ChapterStudioView =
      initialView === "chapter" &&
      (parsed.view === "unassigned" || parsed.view === "kps")
        ? parsed.view
        : initialView;
    setView(resolvedView);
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
      } else if (initialView) {
        setView(initialView);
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

  // Sync videos & chapter material-tasks as soon as a converting deck finishes parsing
  // (or a newly uploaded ready deck first appears after initial load), without polling loops.
  const prevMaterialStatusesRef = useRef<{
    courseId: number;
    initialized: boolean;
    statuses: Map<number, Material["status"]>;
  }>({ courseId, initialized: false, statuses: new Map() });

  useEffect(() => {
    const prev = prevMaterialStatusesRef.current;
    const isSameCourse = prev.courseId === courseId;
    const wasInitialized = isSameCourse && prev.initialized;
    const hasLoadedMaterials = effectiveMaterialsPayload !== null;
    const nextStatuses = new Map<number, Material["status"]>();
    let shouldRefreshDeckDetails = false;

    for (const mat of materials) {
      nextStatuses.set(mat.id, mat.status);
      if (!wasInitialized) continue;
      const prevStatus = prev.statuses.get(mat.id);
      if (
        mat.status === "ready" &&
        (prevStatus === "queued" ||
          prevStatus === "processing" ||
          (prevStatus === undefined && isStarCoursewareKind(mat.kind)))
      ) {
        shouldRefreshDeckDetails = true;
      }
    }

    prevMaterialStatusesRef.current = {
      courseId,
      initialized: wasInitialized || hasLoadedMaterials,
      statuses: nextStatuses,
    };

    if (shouldRefreshDeckDetails) {
      reloadVideos();
      reloadMaterialTasks();
    }
  }, [
    courseId,
    effectiveMaterialsPayload,
    materials,
    reloadVideos,
    reloadMaterialTasks,
  ]);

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
    setChecklistOpen(false);
    setPracticeFilter("all");
    setView("chapter");
    syncLocalNavigation("chapter", { chapter: String(chapterId) });
  }

  function selectSideView(nextView: "graph" | "videos" | "unassigned") {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    setSelectedMaterialId(null);
    setView(nextView);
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

  const practiceCounts = useMemo(() => {
    let required = 0;
    let optional = 0;
    let draft = 0;
    for (const p of chapterPractices) {
      if (p.required !== false) required += 1;
      else optional += 1;
      if (p.published === false) draft += 1;
    }
    return {
      all: chapterPractices.length,
      required,
      optional,
      draft,
    };
  }, [chapterPractices]);

  const filteredPractices = useMemo(() => {
    if (practiceFilter === "required") {
      return chapterPractices.filter((p) => p.required !== false);
    }
    if (practiceFilter === "optional") {
      return chapterPractices.filter((p) => p.required === false);
    }
    if (practiceFilter === "draft") {
      return chapterPractices.filter((p) => p.published === false);
    }
    return chapterPractices;
  }, [chapterPractices, practiceFilter]);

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
          message: "当前尚未选入任何题目，请先进入编辑后再发布。",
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
    const isRequired = isAssessment || activity.required !== false;
    const isPublished = activity.published !== false;
    const meta = formatActivityConciseMeta(activity);
    const kindLabel = isAssessment ? "测验" : isProgramming ? "编程" : "客观";
    const rowBusy = updatingActivityId === activity.id;

    return (
      <>
        <Badge
          variant="secondary"
          className="h-6 shrink-0 border-border/70 bg-muted/65 px-2 text-[11px] font-medium text-foreground/85"
        >
          {kindLabel}
        </Badge>

        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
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
              className="min-w-0 max-w-full truncate text-left text-sm font-medium text-foreground transition-colors hover:text-primary hover:underline"
            >
              {activity.title}
            </button>
            {!isPublished && (
              <Badge
                variant="warning"
                data-draft-activity="true"
                className="h-5 shrink-0 border-[#B4691F]/30 bg-[#FAF4EC] px-1.5 text-[11px] font-semibold text-[#7A4512] dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
              >
                草稿
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">{meta}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {/* 1-click 必做 | 选做 toggle for practices; fixed 必做 for assessments */}
          {isAssessment ? (
            <span
              className="px-2 py-1 text-xs text-muted-foreground"
              title="章末测验固定必做"
            >
              必做
            </span>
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
                  "rounded px-2 py-1 font-medium transition-colors",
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
                  "rounded px-2 py-1 font-medium transition-colors",
                  !isRequired
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                选做
              </button>
            </div>
          )}

          {/* Warm amber solid Publish CTA ONLY on draft rows */}
          {!isPublished && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={rowBusy}
              className="border-transparent bg-[#B4691F] text-white shadow-none hover:bg-[#9A5818] hover:text-white dark:bg-amber-600 dark:hover:bg-amber-500"
              onClick={() => void requestPublishActivity(activity)}
            >
              发布
            </Button>
          )}

          {/* Preview questions */}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`预览题目：${activity.title}`}
            className="px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setPreviewActivity(activity)}
          >
            预览题目
          </Button>

          {/* Primary Edit button opening ActivityWizardModal */}
          <Button
            type="button"
            size="sm"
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
            编辑
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`更多操作：${activity.title}`}
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-36">
              {isPublished && (
                <>
                  <DropdownMenuItem
                    disabled={rowBusy}
                    onClick={() =>
                      void updateActivityFlags(
                        activity,
                        { published: false },
                        `已将「${activity.title}」设为草稿`,
                      )
                    }
                  >
                    <CirclePause /> 转为草稿
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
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

  const activeMapVisual = activeChapter ? resolveChapterMapVisual(activeChapter) : null;
  const groupedPrepTodos = prepSummary ? groupChapterPrepTodos(prepSummary.todos) : [];
  const visiblePrepEntries = prepShowAll
    ? groupedPrepTodos
    : groupedPrepTodos.slice(0, 4);
  const hiddenPrepTodoCount =
    prepShowAll || groupedPrepTodos.length <= 4
      ? 0
      : groupedPrepTodos.slice(4).reduce((sum, entry) => {
          if (entry.kind === "item") return sum + 1;
          return sum + entry.items.length;
        }, 0);
  const stageNameMap: Record<1 | 2 | 3, string> = {
    1: "课件准备",
    2: "练习与测验",
    3: "开放安排",
  };
  const activityRowClassName =
    "flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/30 has-[[data-draft-activity]]:bg-[#FAF4EC]/65 hover:has-[[data-draft-activity]]:bg-[#FAF4EC] dark:has-[[data-draft-activity]]:bg-amber-950/20";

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
                  size="sm"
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
                size="sm"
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
                  size="sm"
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
                  size="sm"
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
        <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
          <div
            aria-hidden={!railOpen || undefined}
            inert={!railOpen || undefined}
            className={cn(
              "flex shrink-0 flex-col transition-[width,opacity,max-height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none md:h-full md:min-h-0 md:overflow-hidden",
              railOpen
                ? "max-h-[56vh] opacity-100 md:max-h-none md:w-60 xl:w-68"
                : "pointer-events-none max-h-0 overflow-hidden opacity-0 md:w-0",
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
            <div className="flex shrink-0 items-center border-b bg-muted/15 px-3 py-1.5 md:w-10 md:flex-col md:border-r md:border-b-0 md:px-0 md:pt-3">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="展开章节目录"
                      className="text-muted-foreground hover:text-foreground"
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
                className="min-h-0 flex-1 overflow-y-auto px-6 py-6 pb-14 lg:px-10 lg:py-8 [scrollbar-width:thin]"
              >
                <div className="mx-auto w-full max-w-[1080px] space-y-7">
                  {/* Opus × Neon V1 Chapter Header: Breadcrumb + Serif Title + Inline Reference Classroom */}
                  <header className="space-y-2">
                    <nav
                      aria-label="面包屑"
                      className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted-foreground"
                    >
                      <span>课程内容</span>
                      <span aria-hidden="true" className="text-muted-foreground/45">
                        /
                      </span>
                      <span>备课与章节</span>
                      <span aria-hidden="true" className="text-muted-foreground/45">
                        /
                      </span>
                      <span className="tabular-nums">第 {activeChapterNumber} 章</span>
                    </nav>

                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <h2
                        style={{ fontFamily: "var(--font-heading)" }}
                        className="min-w-0 flex-1 font-serif text-2xl leading-snug font-bold tracking-tight text-foreground"
                      >
                        {formatChapterLabel(activeChapter.title, activeChapterNumber)}
                      </h2>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {taskJobs.length > 0 && (
                          <Button
                            type="button"
                            size="sm"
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
                          size="sm"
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
                                size="icon-sm"
                                variant="ghost"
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
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {activeClassrooms.length > 0 && refClassroom ? (
                        <>
                          <span className="font-medium text-muted-foreground">参考班</span>
                          <SelectField
                            aria-label="切换参考班级"
                            value={refClassroom.id}
                            onValueChange={(value) => {
                              const parsed = Number(value);
                              if (Number.isFinite(parsed) && parsed > 0) {
                                setRefClassroomId(parsed);
                              }
                            }}
                            className="h-6 w-auto max-w-60 gap-1 border-transparent bg-transparent px-1.5 py-0 text-xs font-medium text-foreground shadow-none hover:bg-muted/60"
                          >
                            {activeClassrooms.map((room) => (
                              <option key={room.id} value={room.id}>
                                {room.name}
                              </option>
                            ))}
                          </SelectField>
                          {activeChapterRefMeta && (
                            <>
                              <span aria-hidden="true" className="text-muted-foreground/45">
                                ·
                              </span>
                              <button
                                type="button"
                                title="前往章节安排调整"
                                aria-label={`${refClassroom.name} · ${activeChapterRefMeta.label}`}
                                onClick={() => openReleaseForChapter(activeChapter.id)}
                                className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "size-1.5 shrink-0 rounded-full",
                                    activeChapterRefState === "paused"
                                      ? "bg-[#B4691F] dark:bg-amber-500"
                                      : "bg-muted-foreground/70",
                                  )}
                                />
                                <span>{activeChapterRefMeta.label}</span>
                              </button>
                            </>
                          )}
                        </>
                      ) : (
                        <span>尚未创建教学班，建班后可配置本章开放安排</span>
                      )}
                    </div>
                  </header>

                  {/* Opus × Neon V1 Prep Readiness Strip: 6-Segment Thin Line + Summary + Checklist + Warm Amber Callout */}
                  {prepSummary && (
                    <section aria-label="本章备课度" className="space-y-3 border-b pb-6">
                      <ChapterPrepSegments
                        variant="header"
                        checks={prepSummary.checks}
                        doneCount={prepSummary.doneCount}
                        percent={prepSummary.percent}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-baseline gap-2 text-sm tabular-nums">
                          <strong className="font-semibold text-foreground">
                            {prepSummary.doneCount}/6 就绪
                          </strong>
                          <span aria-hidden="true" className="text-muted-foreground/50">
                            ·
                          </span>
                          <span className="font-medium text-muted-foreground">
                            {prepSummary.percent}%
                          </span>
                          {prepSummary.doneCount < prepSummary.totalCount ? (
                            <span className="text-xs font-medium text-[#B4691F] dark:text-amber-400">
                              还差 {prepSummary.totalCount - prepSummary.doneCount} 项
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">全部就绪</span>
                          )}
                        </div>

                        <button
                          type="button"
                          aria-expanded={checklistOpen}
                          aria-controls="chapter-prep-checklist"
                          onClick={() => setChecklistOpen((prev) => !prev)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span>查看 6 项检查</span>
                          <ChevronDown
                            className={cn(
                              "size-3.5 shrink-0 transition-transform duration-150",
                              checklistOpen && "rotate-180",
                            )}
                            aria-hidden="true"
                          />
                        </button>
                      </div>

                      {checklistOpen && (
                        <ul
                          id="chapter-prep-checklist"
                          aria-label="6 项备课检查清单"
                          className="grid gap-x-6 gap-y-2 rounded-lg border border-border/70 bg-muted/25 px-4 py-3 text-xs sm:grid-cols-2"
                        >
                          {prepSummary.checks.map((check) => (
                            <li key={check.key} className="flex min-w-0 items-center gap-2">
                              {check.done ? (
                                <Check
                                  className="size-3.5 shrink-0 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="inline-flex size-3.5 shrink-0 items-center justify-center"
                                >
                                  <span className="size-1.5 rounded-full bg-[#B4691F] dark:bg-amber-500" />
                                </span>
                              )}
                              <span
                                className={cn(
                                  "shrink-0 font-medium",
                                  check.done ? "text-muted-foreground" : "text-foreground",
                                )}
                              >
                                {check.label}
                              </span>
                              <span
                                className="min-w-0 truncate text-muted-foreground"
                                title={check.detail}
                              >
                                {check.detail}
                              </span>
                              {!check.done &&
                                check.todo?.actionKind &&
                                check.todo?.actionLabel && (
                                  <button
                                    type="button"
                                    onClick={() => handlePrepTodoAction(check.todo!)}
                                    className="ml-auto shrink-0 font-medium text-[#B4691F] underline decoration-[#B4691F]/40 underline-offset-2 transition-colors hover:text-[#7A4512] dark:text-amber-400 dark:hover:text-amber-300"
                                  >
                                    {check.todo.actionLabel}
                                  </button>
                                )}
                            </li>
                          ))}
                        </ul>
                      )}

                      {prepSummary.todos.length === 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/45 px-3.5 py-2.5 text-xs font-medium text-muted-foreground">
                          <span className="inline-flex items-center gap-2">
                            <CheckCircle2
                              className="size-4 shrink-0 text-foreground/60"
                              aria-hidden="true"
                            />
                            <span>
                              {prepSummary.releaseReady
                                ? "本章备课内容已全部就绪，当前参考班已配置开放安排。"
                                : "本章备课内容已就绪"}
                            </span>
                          </span>
                          {!prepSummary.releaseReady && prepSummary.releaseTodo && (
                            <span className="inline-flex flex-wrap items-center gap-2 font-normal text-muted-foreground">
                              <span>{prepSummary.releaseTodo.text}</span>
                              {prepSummary.releaseTodo.actionKind &&
                                prepSummary.releaseTodo.actionLabel && (
                                  <Button
                                    type="button"
                                    size="sm"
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
                      ) : prepSummary.todos.length === 1 ? (
                        (() => {
                          const soleTodo = prepSummary.todos[0];
                          return (
                            <div
                              data-prep-todo-callout="single"
                              className="flex flex-wrap items-center justify-between gap-3 rounded-r-lg border-l-[3px] border-l-[#B4691F] bg-[#FAF4EC] px-4 py-3 dark:border-l-amber-500 dark:bg-amber-950/20"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-medium text-[#7A4512] dark:text-amber-200">
                                  {soleTodo.text}
                                </div>
                                {soleTodo.sub && (
                                  <div className="mt-0.5 text-xs text-[#7A4512]/80 dark:text-amber-200/75">
                                    {soleTodo.sub}
                                  </div>
                                )}
                              </div>
                              {soleTodo.actionKind && soleTodo.actionLabel && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    soleTodo.level === "danger" ? "destructive" : "outline"
                                  }
                                  className={
                                    soleTodo.level === "danger"
                                      ? undefined
                                      : "border-transparent bg-foreground text-background shadow-none hover:bg-foreground/90 hover:text-background"
                                  }
                                  onClick={() => handlePrepTodoAction(soleTodo)}
                                >
                                  <span>{soleTodo.actionLabel}</span>
                                  <ArrowRight className="size-3.5" aria-hidden="true" />
                                </Button>
                              )}
                            </div>
                          );
                        })()
                      ) : (
                        <div
                          data-prep-todo-callout="grouped"
                          className="rounded-r-lg border-l-[3px] border-l-[#B4691F] bg-[#FAF4EC] px-4 py-3 dark:border-l-amber-500 dark:bg-amber-950/20"
                        >
                          <ul className="divide-y divide-[#B4691F]/15 dark:divide-amber-500/15">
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
                                    className="space-y-1.5 py-2.5 text-xs first:pt-0 last:pb-0"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex min-w-0 items-center gap-2">
                                        {isPptDeck ? (
                                          <Presentation
                                            data-deck-icon="presentation"
                                            className="size-3.5 shrink-0 text-[#7A4512]/80 dark:text-amber-300"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <FileText
                                            data-deck-icon="pdf"
                                            className="size-3.5 shrink-0 text-[#7A4512]/80 dark:text-amber-300"
                                            aria-hidden="true"
                                          />
                                        )}
                                        <span
                                          className="truncate font-semibold text-foreground"
                                          title={entry.materialTitle}
                                        >
                                          {entry.materialTitle}
                                        </span>
                                        <span className="rounded bg-[#B4691F]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#7A4512] tabular-nums dark:bg-amber-500/20 dark:text-amber-200">
                                          {entry.items.length} 项待办
                                        </span>
                                      </div>
                                      <span className="shrink-0 text-[11px] text-[#7A4512]/70 dark:text-amber-200/70">
                                        {stageNameMap[entry.stage]}
                                        {entry.level === "danger" ? " · 异常" : ""}
                                      </span>
                                    </div>
                                    <ul className="ml-4 space-y-1 border-l border-[#B4691F]/25 pl-3 dark:border-amber-500/25">
                                      {entry.items.map((todo) => {
                                        const ActionIcon = getPrepTodoActionIcon(todo);
                                        return (
                                          <li
                                            key={todo.key}
                                            className="flex flex-wrap items-center gap-2 rounded-md py-1"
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
                                                size="sm"
                                                variant={
                                                  todo.level === "danger"
                                                    ? "destructive"
                                                    : "outline"
                                                }
                                                className={
                                                  todo.level === "danger"
                                                    ? undefined
                                                    : "bg-background/90"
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
                                    className="space-y-1.5 py-2.5 text-xs first:pt-0 last:pb-0"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="rounded bg-[#B4691F]/12 px-1.5 py-0.5 text-[11px] font-medium text-[#7A4512] dark:bg-amber-500/20 dark:text-amber-200">
                                          {entry.badgeLabel}
                                        </span>
                                        <span className="text-[11px] text-[#7A4512]/75 dark:text-amber-200/75">
                                          导入课件后即可依次完成以下 {entry.items.length} 项
                                        </span>
                                      </div>
                                      <span className="shrink-0 text-[11px] text-[#7A4512]/70 dark:text-amber-200/70">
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
                                            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#B4691F]/55 dark:bg-amber-400/60"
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
                                  className="flex flex-wrap items-center gap-2.5 py-2 text-xs first:pt-0 last:pb-0"
                                >
                                  <span
                                    className={cn(
                                      "size-1.5 shrink-0 rounded-full",
                                      todo.level === "danger"
                                        ? "bg-destructive"
                                        : "bg-[#B4691F] dark:bg-amber-500",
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
                                  {todo.actionKind && todo.actionLabel && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant={todo.level === "danger" ? "destructive" : "outline"}
                                      className={
                                        todo.level === "danger" ? undefined : "bg-background/90"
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
                          {groupedPrepTodos.length > 4 && (
                            <div className="mt-2 border-t border-[#B4691F]/15 pt-2 dark:border-amber-500/15">
                              <button
                                type="button"
                                onClick={() => setPrepShowAll((prev) => !prev)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#7A4512] transition-colors hover:text-foreground dark:text-amber-200"
                              >
                                {prepShowAll ? (
                                  <ChevronUp className="size-3.5" />
                                ) : (
                                  <ChevronDown className="size-3.5" />
                                )}
                                <span>
                                  {prepShowAll
                                    ? "收起待办"
                                    : `展开其余 ${hiddenPrepTodoCount} 项待办`}
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  )}

                  {/* Carbon V2 Learning Journey Spine: ① 教学资料 -> ② 闯关练习 -> ★ 达标解锁线 -> ③ 章末测验 */}
                  <div data-learning-spine="true" className="space-y-6">
                    {/* Node ①: 教学资料 */}
                    <section
                      id="stage-1"
                      aria-label="教学资料"
                      className="relative space-y-3 pl-8 sm:pl-9"
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-6 -bottom-6 left-[11.5px] w-px bg-border"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 left-0 z-10 flex size-6 items-center justify-center rounded-full border border-foreground/55 bg-background font-mono text-xs font-semibold text-foreground tabular-nums shadow-2xs"
                      >
                        1
                      </span>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <h3 className="text-base font-semibold tracking-tight text-foreground">
                            教学资料
                          </h3>
                          <span className="text-xs text-muted-foreground">PPT / PDF 课件</span>
                        </div>
                        {/* EXACT action order: 管理知识点 -> 上传课件 / 资料 */}
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openKpsView(false)}
                          >
                            <Network />
                            <span>管理知识点 ({activeChapterKps.length})</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openUploadDialog(activeChapter.id)}
                          >
                            <Upload /> 上传课件 / 资料
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <ErrorNotice message={materialTasks.error} />
                        <div
                          className={cn(
                            "overflow-hidden rounded-xl border bg-card",
                            chapterDecks.length === 0 &&
                              referenceMaterials.length === 0 &&
                              "border-dashed",
                          )}
                        >
                          {chapterDecks.length === 0 ? (
                            <div className="py-6">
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
                                openDeckFocus(mat, {
                                  chapterId: activeChapter.id,
                                  fromView: "chapter",
                                })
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

                          {/* Reference materials attached smoothly at the bottom of Stage 1 card */}
                          {referenceMaterials.length > 0 && (
                            <Collapsible
                              open={refsOpen}
                              onOpenChange={setRefsOpen}
                              className="border-t border-border/70 bg-muted/20"
                            >
                              <CollapsibleTrigger
                                type="button"
                                className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
                              >
                                <ChevronRight
                                  className={cn(
                                    "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
                                    refsOpen && "rotate-90",
                                  )}
                                  aria-hidden="true"
                                />
                                <span className="text-foreground/85">
                                  参考资料 {referenceMaterials.length} 份
                                </span>
                                <span className="font-normal text-muted-foreground">
                                  （视频与文本，不计星）
                                </span>
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <ul className="divide-y divide-border/60 border-t border-border/60 bg-muted/10">
                                  {referenceMaterials.map((mat) => {
                                    const isVideo = mat.kind.trim().toLowerCase() === "video";
                                    return (
                                      <li
                                        key={mat.id}
                                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs transition-colors hover:bg-muted/30"
                                      >
                                        <div className="flex min-w-0 items-center gap-2">
                                          <Badge
                                            variant="outline"
                                            className="h-5 px-1.5 text-[10px]"
                                          >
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
                                              size="sm"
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
                                              size="sm"
                                              variant="outline"
                                              disabled={mat.status !== "ready"}
                                              onClick={() => void previewMaterial(mat)}
                                            >
                                              <Eye /> 预览
                                            </Button>
                                          )}
                                          <Button
                                            type="button"
                                            size="sm"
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
                      </div>
                    </section>

                    {/* Node ②: 闯关练习 */}
                    <section
                      id="stage-2"
                      aria-label="闯关练习"
                      className="relative space-y-3 pl-8 sm:pl-9"
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-6 -bottom-6 left-[11.5px] w-px bg-border"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 left-0 z-10 flex size-6 items-center justify-center rounded-full border border-foreground/55 bg-background font-mono text-xs font-semibold text-foreground tabular-nums shadow-2xs"
                      >
                        2
                      </span>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h3 className="text-base font-semibold tracking-tight text-foreground">
                            闯关练习
                          </h3>
                          {chapterPractices.length > 0 && (
                            <div
                              role="group"
                              aria-label="筛选闯关练习"
                              className="inline-flex items-center gap-0.5 rounded-lg bg-muted/70 p-0.5 text-xs tabular-nums"
                            >
                              {(
                                [
                                  { key: "all", label: `全部 ${practiceCounts.all}` },
                                  { key: "required", label: `必做 ${practiceCounts.required}` },
                                  { key: "optional", label: `选做 ${practiceCounts.optional}` },
                                  { key: "draft", label: `草稿 ${practiceCounts.draft}` },
                                ] as const
                              ).map((tab) => {
                                const active = practiceFilter === tab.key;
                                return (
                                  <button
                                    key={tab.key}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => setPracticeFilter(tab.key)}
                                    className={cn(
                                      "rounded-md px-2.5 py-1 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                      active
                                        ? "bg-background font-medium text-foreground shadow-2xs"
                                        : "text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    {tab.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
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
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setWizardState({
                                open: true,
                                editing: null,
                                initialKind: "programming",
                              })
                            }
                          >
                            <Plus /> 编程练习
                          </Button>
                        </div>
                      </div>

                      {chapterPractices.length === 0 ? (
                        <div className="rounded-xl border border-dashed bg-card px-4 py-5 text-center text-xs text-muted-foreground">
                          还没有练习。客观练习可按知识点自动抽题，编程练习在浏览器评测公开样例。
                        </div>
                      ) : practiceFilter === "all" ? (
                        <div className="overflow-hidden rounded-xl border bg-card">
                          <SortableActivities
                            items={chapterPractices}
                            allItems={chapterActivities}
                            courseId={courseId}
                            chapterId={activeChapter.id}
                            reload={reloadCourse}
                            renderRow={renderActivityRow}
                            listClassName="divide-y divide-border/70"
                            rowClassName={activityRowClassName}
                          />
                        </div>
                      ) : filteredPractices.length === 0 ? (
                        <div className="rounded-xl border bg-card px-4 py-5 text-center text-xs text-muted-foreground">
                          <span>当前筛选下暂无练习 · </span>
                          <button
                            type="button"
                            onClick={() => setPracticeFilter("all")}
                            className="font-medium text-foreground/85 underline decoration-border underline-offset-3 transition-colors hover:text-foreground"
                          >
                            查看全部练习
                          </button>
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-xl border bg-card">
                          <ul className="divide-y divide-border/70">
                            {filteredPractices.map((item) => (
                              <li key={item.id} className={activityRowClassName}>
                                {renderActivityRow(item)}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>

                    {/* Node ★: 达标解锁线 (directly between ② 闯关练习 and ③ 章末测验) */}
                    <section
                      id="stage-unlock-gate"
                      aria-label="达标解锁线"
                      className="relative pl-8 sm:pl-9"
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-6 -bottom-6 left-[11.5px] w-px bg-border"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute top-1/2 left-0.5 z-10 flex size-5 -translate-y-1/2 items-center justify-center rounded-full bg-foreground text-[10px] leading-none text-background shadow-2xs"
                      >
                        ★
                      </span>

                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-muted/25 px-4 py-2.5 text-xs">
                        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
                          <span className="text-foreground/90">
                            达标解锁线：集满{" "}
                            <strong className="font-semibold text-foreground tabular-nums">
                              {prepSummary?.effectiveThreshold ?? 0} /{" "}
                              {prepSummary?.maxStars ?? 0} ★
                            </strong>
                            （{prepSummary?.thresholdTierLabel ?? "标准"}）
                            {chapterAssessments.length > 0 ? "解锁章末测验" : "达标通关本章"}
                          </span>
                          <span className="text-muted-foreground tabular-nums">
                            必做 {prepSummary?.requiredCount ?? 0} 项满星{" "}
                            {prepSummary?.maxStars ?? 0}★ · 选做{" "}
                            {prepSummary?.optionalCount ?? 0} 项可补星
                          </span>
                          {prepSummary?.thresholdOutOfRange && (
                            <span className="font-medium text-destructive">
                              保存值超过满星，现在按 {prepSummary.maxStars}★ 生效
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setThresholdDialogOpen(true)}
                            className="rounded-xs text-xs font-medium text-foreground/80 underline decoration-border underline-offset-3 transition-colors hover:text-foreground hover:decoration-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            调整门槛
                          </button>
                          <button
                            type="button"
                            onClick={() => setStarRulesOpen(true)}
                            className="rounded-xs text-xs font-medium text-foreground/80 underline decoration-border underline-offset-3 transition-colors hover:text-foreground hover:decoration-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            计星规则
                          </button>
                        </div>
                      </div>
                    </section>

                    {/* Node ③: 章末测验 */}
                    <section
                      id="stage-3"
                      aria-label="章末测验"
                      className="relative space-y-3 pl-8 sm:pl-9"
                    >
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 left-0 z-10 flex size-6 items-center justify-center rounded-full border border-foreground/55 bg-background font-mono text-xs font-semibold text-foreground tabular-nums shadow-2xs"
                      >
                        3
                      </span>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <h3 className="text-base font-semibold tracking-tight text-foreground">
                            章末测验
                          </h3>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {chapterAssessments.length} 项（均必做）
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setWizardState({
                                open: true,
                                editing: null,
                                initialKind: "assessment",
                              })
                            }
                          >
                            <Plus /> 章末测验
                          </Button>
                        </div>
                      </div>

                      {chapterAssessments.length === 0 ? (
                        <div className="rounded-xl border border-dashed bg-card px-4 py-5 text-center text-xs text-muted-foreground">
                          还没有章末测验。学生完成一定量的练习和阅读后即可直接通关本章。
                        </div>
                      ) : (
                        <div className="overflow-hidden rounded-xl border bg-card">
                          <SortableActivities
                            items={chapterAssessments}
                            allItems={chapterActivities}
                            courseId={courseId}
                            chapterId={activeChapter.id}
                            reload={reloadCourse}
                            renderRow={renderActivityRow}
                            listClassName="divide-y divide-border/70"
                            rowClassName={activityRowClassName}
                          />
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Bottom Lightweight 2-Column Auxiliary Settings: 章节地图 & 各班章节安排 */}
                  <section
                    aria-label="章节地图与各班安排"
                    className="grid gap-4 border-t border-border/60 pt-5 md:grid-cols-2"
                  >
                    {/* Card 1: 章节地图 */}
                    <Card size="sm" className="flex min-w-0 flex-col justify-between">
                      <CardHeader className="pb-2">
                        <div className="flex items-center gap-1.5">
                          <MapIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                          <CardTitle className="text-sm">章节地图</CardTitle>
                        </div>
                        <CardAction>
                          <Badge variant={activeMapVisual?.isFixed ? "secondary" : "outline"}>
                            {activeMapVisual?.isFixed ? "首章固定" : "可定制"}
                          </Badge>
                        </CardAction>
                      </CardHeader>
                      <CardContent className="flex flex-1 flex-col justify-between gap-3.5">
                        <div className="space-y-2">
                          <div
                            aria-hidden="true"
                            className="flex h-2 w-full overflow-hidden rounded-full"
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
                          <div className="text-sm font-semibold text-foreground">
                            {activeMapVisual?.name ?? "动态地图"}
                          </div>
                          <p className="text-xs text-muted-foreground">{activeMapVisual?.meta}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setMapChapter(activeChapter)}
                          >
                            <MapIcon />
                            {activeMapVisual?.isFixed ? "查看地图" : "设置地图"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={(!refClassroom && !onOpenTownPreview) || enteringTown}
                            onClick={() => void handleEnterTown(activeChapter)}
                          >
                            <ExternalLink /> 体验本章
                          </Button>
                        </div>
                      </CardContent>
                    </Card>

                    {/* Card 2: 各班章节安排 */}
                    <Card size="sm" className="flex min-w-0 flex-col justify-between">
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
                      <CardContent className="flex min-w-0 flex-1 flex-col justify-between gap-3.5">
                        {activeClassrooms.length === 0 ? (
                          <p className="text-xs text-muted-foreground">还没有在教班级。</p>
                        ) : !releasesLoaded ? (
                          <p className="text-xs text-muted-foreground">正在加载各班开放状态…</p>
                        ) : (
                          <ul className="max-h-32 space-y-1.5 overflow-x-hidden overflow-y-auto pr-1 [scrollbar-width:thin]">
                            {activeClassrooms.map((room) => {
                              const release = (releasesByClassroom.get(room.id) ?? []).find(
                                (r) => r.chapter_id === activeChapter.id,
                              );
                              const state = chapterReleaseState(release);
                              const meta = RELEASE_BADGE_META[state];
                              return (
                                <li
                                  key={room.id}
                                  className="flex min-w-0 items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1 overflow-hidden">
                                    <span
                                      className="block truncate font-medium text-foreground"
                                      title={room.name}
                                    >
                                      {room.name}
                                    </span>
                                    {state === "scheduled" && release?.opens_at && (
                                      <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
                                        {formatTimestamp(release.opens_at)}
                                      </span>
                                    )}
                                  </div>
                                  <Badge
                                    variant={meta.variant}
                                    className={cn(
                                      "shrink-0 whitespace-nowrap",
                                      state === "published" &&
                                        "border-border/80 bg-muted/60 text-foreground/75",
                                    )}
                                  >
                                    {meta.label}
                                  </Badge>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        <div className="pt-0.5">
                          {onOpenRelease ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => onOpenRelease(activeChapter.id)}
                            >
                              <CalendarDays /> 去章节安排
                            </Button>
                          ) : (
                            <ButtonLink
                              size="sm"
                              variant="outline"
                              href={`/teacher/teaching?course=${courseId}&chapter=${activeChapter.id}`}
                            >
                              <CalendarDays /> 去章节安排
                            </ButtonLink>
                          )}
                        </div>
                      </CardContent>
                    </Card>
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
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Star className="size-4 fill-amber-400 text-amber-500" aria-hidden="true" />
                章节计星规则
              </DialogTitle>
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
                    {publishGate.reason === "empty_fixed" ? "去编辑" : "去编辑 / 补题"}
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
