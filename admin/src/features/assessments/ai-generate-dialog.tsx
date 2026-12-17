import { Fragment, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Code2,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { DialogSkeleton } from "@/components/skeletons";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { cleanGraphLabel } from "@/features/content-workspace/studio-graph-layout";
import { codingTypeLabels } from "@/features/questions/types";
import { errorMessage } from "@/lib/api";
import {
  courseStudioApi,
  type ActivityInventoryPoint,
  type CodingExerciseDifficulty,
  type CodingExerciseUsage,
  type ExerciseDifficulty,
  type KnowledgeChapter,
  type KnowledgePointItem,
  type PointQuotaPayload,
} from "@/lib/course-studio-api";
import { materialKindLabel } from "@/lib/material-kind";
import { cn } from "cn";
import {
  allocateStudioCounts,
  buildStudioPointQuotaPlan,
  clampCustomMixRatios,
  formatMixBreakdown,
  MAX_POINT_QUOTAS_PER_BATCH,
  QTypeTag,
  QuestionMixBar,
  QuestionMixRecipeControl,
  STUDIO_MIX_PRESETS,
  STUDIO_OBJ_KEYS,
  PRACTICE_OBJ_KEYS,
  practiceTotal as sumObjectiveCounts,
  type PracticeCounts as ObjectiveCounts,
  type PracticeObjectiveKey,
  STUDIO_OBJ_META,
  StudioSplitColumns,
  type StudioMixPresetKey,
  type StudioMixRatios,
  type StudioObjectiveKey,
} from "./studio-v2-shared";

type GenerateCategory = "objective" | "coding";
type ObjectiveMode = "chapter" | "points";

type CodingCounts = {
  fill_code: number;
  debug: number;
  design: number;
};

const ZERO_COUNTS: ObjectiveCounts = {
  single: 0,
  multiple: 0,
  true_false: 0,
  fill_blank: 0,
};

const DEFAULT_MIX_PRESET: StudioMixPresetKey = "choice_mix";
const DEFAULT_MIX_RATIOS: StudioMixRatios = {
  ...STUDIO_MIX_PRESETS.choice_mix.ratios,
};
const DEFAULT_CHAPTER_TOTAL = 10;
const MAX_CHAPTER_PER_TYPE = 20;
const MAX_CHAPTER_TOTAL = MAX_CHAPTER_PER_TYPE * STUDIO_OBJ_KEYS.length;
const MAX_CODING_TOTAL = 12;
const MAX_CODING_POINTS = 20;

const CHAPTER_SCALE_PRESETS: readonly { total: number; label: string }[] = [
  { total: 6, label: "精简 6 题" },
  { total: 10, label: "标准 10 题" },
  { total: 16, label: "强化 16 题" },
];

const POINT_PER_KP_PRESETS: readonly { count: number; label: string }[] = [
  { count: 1, label: "每点 1 题保底" },
  { count: 5, label: "每点 5 题（1/5 满配）" },
];

const DEFAULT_CODING_COUNTS: CodingCounts = {
  fill_code: 1,
  debug: 1,
  design: 1,
};

const CODING_PRESETS: readonly { label: string; counts: CodingCounts }[] = [
  { label: "均衡 3 题（各 1）", counts: { fill_code: 1, debug: 1, design: 1 } },
  { label: "标准 6 题（各 2）", counts: { fill_code: 2, debug: 2, design: 2 } },
  { label: "专项 3 道填空", counts: { fill_code: 3, debug: 0, design: 0 } },
  { label: "专项 3 道改错", counts: { fill_code: 0, debug: 3, design: 0 } },
];

const USAGE_OPTIONS: readonly {
  value: CodingExerciseUsage;
  label: string;
  desc: string;
}[] = [
  { value: "both", label: "通用", desc: "练习与测验均可用" },
  { value: "assessment", label: "测验专用", desc: "日常练习自动避开" },
];

const OBJECTIVE_TYPE_HINTS: Record<PracticeObjectiveKey, string> = {
  single: "四选一单选",
  multiple: "多项选择",
  true_false: "对错判断",
  fill_blank: "单空填空",
  code_order: "按用例验证参考排法，允许多种正确顺序",
  code_input: "按知识点优先出错误发现，其次目标结果、异常触发",
  code_compare: "学生选择正确程序并输入一个反例",
};

const CODING_TYPE_FIELDS: readonly {
  key: keyof CodingCounts;
  label: string;
  hint: string;
}[] = [
  {
    key: "fill_code",
    label: codingTypeLabels.fill_code,
    hint: "补全锁定框架内的核心填空区",
  },
  {
    key: "debug",
    label: codingTypeLabels.debug,
    hint: "定位并修复预设典型代码错误",
  },
  {
    key: "design",
    label: codingTypeLabels.design,
    hint: "依据输入输出规范独立编程",
  },
];

function coreCounts({ single, multiple, true_false, fill_blank }: ObjectiveCounts): StudioMixRatios {
  return { single, multiple, true_false, fill_blank };
}

function isSameCodingCounts(a: CodingCounts, b: CodingCounts): boolean {
  return (
    a.fill_code === b.fill_code &&
    a.debug === b.debug &&
    a.design === b.design
  );
}

function allocateChapterCounts(
  total: number,
  ratios: StudioMixRatios,
): ObjectiveCounts {
  const clamped = Math.max(0, Math.min(MAX_CHAPTER_TOTAL, Math.floor(total) || 0));
  const alloc = allocateStudioCounts(clamped, ratios, STUDIO_OBJ_KEYS);
  const capped: ObjectiveCounts = { ...alloc };
  let overflow = 0;
  for (const key of STUDIO_OBJ_KEYS) {
    if (capped[key] > MAX_CHAPTER_PER_TYPE) {
      overflow += capped[key] - MAX_CHAPTER_PER_TYPE;
      capped[key] = MAX_CHAPTER_PER_TYPE;
    }
  }
  while (overflow > 0) {
    const candidate = STUDIO_OBJ_KEYS.filter(
      (key) => capped[key] < MAX_CHAPTER_PER_TYPE && (ratios[key] ?? 0) > 0,
    ).sort((a, b) => (ratios[b] ?? 0) - (ratios[a] ?? 0))[0];
    if (!candidate) break;
    capped[candidate] += 1;
    overflow -= 1;
  }
  return capped;
}

function quotasFromPlan(
  planQuotas: PointQuotaPayload[],
): Record<number, ObjectiveCounts> {
  const next: Record<number, ObjectiveCounts> = {};
  for (const item of planQuotas) {
    next[item.knowledge_point_id] = {
      single: item.single,
      multiple: item.multiple,
      true_false: item.true_false,
      fill_blank: item.fill_blank,
    };
  }
  return next;
}

function formatCodingBreakdown(counts: CodingCounts): string {
  const parts: string[] = [];
  for (const field of CODING_TYPE_FIELDS) {
    const val = counts[field.key];
    if (val > 0) parts.push(`${field.label} ${val}`);
  }
  return parts.join(" · ");
}

function UsageSegmentedCards({
  value,
  disabled,
  onChange,
}: {
  value: CodingExerciseUsage;
  disabled: boolean;
  onChange: (next: CodingExerciseUsage) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">教学用途</span>
      </div>
      <div
        role="radiogroup"
        aria-label="教学用途"
        className="grid grid-cols-2 gap-1.5"
      >
        {USAGE_OPTIONS.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              className={cn(
                "flex min-h-8 flex-col items-start justify-center rounded-lg border px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
                active
                  ? "border-primary bg-muted/60 text-foreground ring-1 ring-primary"
                  : "border-border bg-background text-foreground hover:bg-muted/40",
              )}
            >
              <span className="whitespace-nowrap text-xs font-medium leading-tight">
                {opt.label}
              </span>
              <span className="mt-0.5 whitespace-nowrap text-[11px] leading-tight text-muted-foreground">
                {opt.desc}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function QuotaMiniBlocks({ counts }: { counts: ObjectiveCounts }) {
  const total = sumObjectiveCounts(counts);
  if (total <= 0) {
    return <span className="text-xs text-muted-foreground/60">—</span>;
  }
  const MAX_VISIBLE_BLOCKS = 12;
  const blocks: { key: PracticeObjectiveKey; idx: number }[] = [];
  for (const key of PRACTICE_OBJ_KEYS) {
    for (let i = 0; i < (counts[key] ?? 0); i += 1) {
      blocks.push({ key, idx: i });
    }
  }
  const shown =
    blocks.length > MAX_VISIBLE_BLOCKS
      ? blocks.slice(0, MAX_VISIBLE_BLOCKS - 1)
      : blocks;
  const overflow = blocks.length - shown.length;

  return (
    <div
      className="flex flex-wrap items-center gap-0.5"
      aria-label={`本次新增 ${total} 题`}
    >
      {shown.map((b) => (
        <span
          key={`${b.key}-${b.idx}`}
          title={STUDIO_OBJ_META[b.key].label}
          className="inline-block size-2.5 shrink-0 rounded-[2px]"
          style={{ backgroundColor: STUDIO_OBJ_META[b.key].colorVar }}
        />
      ))}
      {overflow > 0 && (
        <span className="ml-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
          +{overflow}
        </span>
      )}
    </div>
  );
}

function AiGenerateStudioBody({
  courseId,
  initialChapterId,
  initialKnowledgePointIds,
  onClose,
  onSubmitted,
}: {
  courseId: number;
  initialChapterId?: number;
  initialKnowledgePointIds?: number[];
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [chapters, setChapters] = useState<KnowledgeChapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [chapterId, setChapterId] = useState("");
  const [materialId, setMaterialId] = useState("all");

  const [category, setCategory] = useState<GenerateCategory>("objective");
  const [mode, setMode] = useState<ObjectiveMode>("chapter");

  // Objective recipe & counts state
  const [mixPreset, setMixPreset] = useState<StudioMixPresetKey>(DEFAULT_MIX_PRESET);
  const [mixRatios, setMixRatios] = useState<StudioMixRatios>(DEFAULT_MIX_RATIOS);
  const [customRatios, setCustomRatios] = useState<StudioMixRatios>(DEFAULT_MIX_RATIOS);
  const [singleHitZeroHint, setSingleHitZeroHint] = useState(false);

  const [allCounts, setCounts] = useState<ObjectiveCounts>(() =>
    allocateChapterCounts(DEFAULT_CHAPTER_TOTAL, DEFAULT_MIX_RATIOS),
  );
  const [chapterCountsCustomized, setChapterCountsCustomized] = useState(false);
  const [difficulty, setDifficulty] = useState<ExerciseDifficulty>("balanced");
  const [objectiveUsage, setObjectiveUsage] = useState<CodingExerciseUsage>("both");

  // Per-point objective quota state
  const [perPointCount, setPerPointCount] = useState(1);
  const [allQuotas, setQuotas] = useState<Record<number, ObjectiveCounts>>({});
  const includesPractice = objectiveUsage !== "assessment";
  const objectiveKeys = includesPractice ? PRACTICE_OBJ_KEYS : STUDIO_OBJ_KEYS;
  const counts: ObjectiveCounts = includesPractice ? allCounts : coreCounts(allCounts);
  const quotas = useMemo<Record<number, ObjectiveCounts>>(() => includesPractice ? allQuotas :
    Object.fromEntries(Object.entries(allQuotas).map(([id, row]) => [id, coreCounts(row)])),
    [allQuotas, includesPractice]);
  const [pointsManuallyAdjusted, setPointsManuallyAdjusted] = useState(false);
  const [preselectedPointIds, setPreselectedPointIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [pointSearch, setPointSearch] = useState("");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [onlyConfigured, setOnlyConfigured] = useState(false);

  // Optional existing inventory state (gracefully degrades if unavailable)
  const [inventoryByPoint, setInventoryByPoint] =
    useState<Record<number, ActivityInventoryPoint> | null>(null);

  // Coding generation state
  const [codingCounts, setCodingCounts] = useState<CodingCounts>(DEFAULT_CODING_COUNTS);
  const [codingDifficulty, setCodingDifficulty] =
    useState<CodingExerciseDifficulty>("balanced");
  const [codingUsage, setCodingUsage] = useState<CodingExerciseUsage>("both");
  const [codingPointIds, setCodingPointIds] = useState<number[]>([]);
  const [codingPointSearch, setCodingPointSearch] = useState("");
  const [syntaxNote, setSyntaxNote] = useState("");
  const [enableBlindSolve, setEnableBlindSolve] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const initialKpKey = (initialKnowledgePointIds ?? []).join(",");

  useEffect(() => {
    const controller = new AbortController();
    courseStudioApi
      .listKnowledge(courseId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const list = Array.isArray(res?.chapters) ? res.chapters : [];
        setChapters(list);
        const preferred =
          (initialChapterId
            ? list.find((ch) => ch.id === initialChapterId)
            : undefined) ??
          list.find((ch) => ch.materials.some((m) => m.pages > 0)) ??
          list[0];
        if (preferred) {
          setChapterId(String(preferred.id));
          if (initialKpKey) {
            const requested = new Set(
              initialKpKey
                .split(",")
                .map(Number)
                .filter((n) => Number.isSafeInteger(n) && n > 0),
            );
            const matchedIds = preferred.points
              .map((pt) => pt.id)
              .filter((id) => requested.has(id));
            if (matchedIds.length > 0) {
              setPreselectedPointIds(new Set(matchedIds));
              setCodingPointIds(matchedIds.slice(0, MAX_CODING_POINTS));
              setMode("points");
              const plan = buildStudioPointQuotaPlan(
                matchedIds.map((id) => ({ id, count: 1 })),
                DEFAULT_MIX_RATIOS,
              );
              setQuotas(quotasFromPlan(plan.quotas));
            }
          }
        }
        setLoading(false);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(e));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [courseId, initialChapterId, initialKpKey]);

  const currentChapter = useMemo(
    () => chapters.find((ch) => String(ch.id) === chapterId) ?? null,
    [chapters, chapterId],
  );
  const chapterPoints = useMemo(
    () => currentChapter?.points ?? [],
    [currentChapter],
  );
  const usableMaterials = useMemo(
    () => (currentChapter?.materials ?? []).filter((m) => m.pages > 0),
    [currentChapter],
  );

  // Optional best-effort load of chapter question inventory (silent fallback on error/empty)
  useEffect(() => {
    if (!currentChapter || currentChapter.points.length === 0) {
      setInventoryByPoint((prev) => (prev === null ? prev : null));
      return;
    }
    const controller = new AbortController();
    const invCategory =
      category === "coding"
        ? "programming_practice"
        : objectiveUsage === "assessment"
          ? "assessment"
          : "objective_practice";
    const assessmentOnly =
      category === "objective" && objectiveUsage === "assessment";

    courseStudioApi
      .getActivityInventory(
        courseId,
        currentChapter.id,
        invCategory,
        "all",
        controller.signal,
        assessmentOnly,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res && Array.isArray(res.points) && res.points.length > 0) {
          const next: Record<number, ActivityInventoryPoint> = {};
          for (const pt of res.points) {
            if (typeof pt?.id === "number") next[pt.id] = pt;
          }
          setInventoryByPoint(Object.keys(next).length > 0 ? next : null);
        } else {
          setInventoryByPoint((prev) => (prev === null ? prev : null));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInventoryByPoint((prev) => (prev === null ? prev : null));
        }
      });

    return () => controller.abort();
  }, [courseId, currentChapter, category, objectiveUsage]);

  const sections = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const pt of chapterPoints) {
      const sec = pt.section.trim() ? cleanGraphLabel(pt.section) : "未分节";
      if (!seen.has(sec)) {
        seen.add(sec);
        out.push(sec);
      }
    }
    return out;
  }, [chapterPoints]);

  const filteredPoints = useMemo(() => {
    const term = pointSearch.trim().toLowerCase();
    return chapterPoints.filter((pt) => {
      const sec = pt.section.trim() ? cleanGraphLabel(pt.section) : "未分节";
      if (sectionFilter !== "all" && sec !== sectionFilter) return false;
      if (onlyConfigured) {
        const q = quotas[pt.id] ?? ZERO_COUNTS;
        if (sumObjectiveCounts(q) === 0) return false;
      }
      if (!term) return true;
      return (
        pt.title.toLowerCase().includes(term) ||
        pt.section.toLowerCase().includes(term) ||
        sec.toLowerCase().includes(term)
      );
    });
  }, [chapterPoints, pointSearch, sectionFilter, onlyConfigured, quotas]);

  const groupedFiltered = useMemo(() => {
    const map = new Map<string, KnowledgePointItem[]>();
    for (const pt of filteredPoints) {
      const sec = pt.section.trim() ? cleanGraphLabel(pt.section) : "未分节";
      const list = map.get(sec) ?? [];
      list.push(pt);
      map.set(sec, list);
    }
    return Array.from(map.entries());
  }, [filteredPoints]);

  const groupedCodingPoints = useMemo(() => {
    const term = codingPointSearch.trim().toLowerCase();
    const map = new Map<string, KnowledgePointItem[]>();
    for (const pt of chapterPoints) {
      const sec = pt.section.trim() ? cleanGraphLabel(pt.section) : "未分节";
      if (
        term &&
        !pt.title.toLowerCase().includes(term) &&
        !pt.section.toLowerCase().includes(term) &&
        !sec.toLowerCase().includes(term)
      ) {
        continue;
      }
      const list = map.get(sec) ?? [];
      list.push(pt);
      map.set(sec, list);
    }
    return Array.from(map.entries());
  }, [chapterPoints, codingPointSearch]);

  const chapterTotal = sumObjectiveCounts(counts);

  const activePointQuotas = useMemo(
    () =>
      chapterPoints
        .map((pt) => {
          const q = quotas[pt.id] ?? ZERO_COUNTS;
          return {
            knowledge_point_id: pt.id,
            ...q,
            sum: sumObjectiveCounts(q),
          };
        })
        .filter((item) => item.sum > 0),
    [chapterPoints, quotas],
  );

  const typeTotals = useMemo(
    () =>
      activePointQuotas.reduce<ObjectiveCounts>(
        (acc, item) => ({
          single: acc.single + item.single,
          multiple: acc.multiple + item.multiple,
          true_false: acc.true_false + item.true_false,
          fill_blank: acc.fill_blank + item.fill_blank,
          code_order: (acc.code_order ?? 0) + (item.code_order ?? 0),
          code_input: (acc.code_input ?? 0) + (item.code_input ?? 0),
          code_compare: (acc.code_compare ?? 0) + (item.code_compare ?? 0),
        }),
        ZERO_COUNTS,
      ),
    [activePointQuotas],
  );

  const totalQuotaQuestions = sumObjectiveCounts(typeTotals);
  const activeObjectiveTotal =
    mode === "chapter" ? chapterTotal : totalQuotaQuestions;
  const totalCodingQuestions =
    codingCounts.fill_code + codingCounts.debug + codingCounts.design;
  const plannedBatchCount =
    activePointQuotas.length > 0
      ? Math.ceil(activePointQuotas.length / MAX_POINT_QUOTAS_PER_BATCH)
      : 0;

  const hasPointFilter =
    sectionFilter !== "all" || pointSearch.trim() !== "" || onlyConfigured;
  const visibleQuotaTotal = useMemo(
    () =>
      filteredPoints.reduce(
        (sum, pt) => sum + sumObjectiveCounts(quotas[pt.id] ?? ZERO_COUNTS),
        0,
      ),
    [filteredPoints, quotas],
  );

  const maxInventoryExisting = useMemo(() => {
    if (!inventoryByPoint) return 0;
    const maxVal = Math.max(
      0,
      ...Object.values(inventoryByPoint).map((item) => item.ready_total),
    );
    return Math.max(5, maxVal);
  }, [inventoryByPoint]);

  function applyRecipeToActivePoints(
    nextRatios: StudioMixRatios,
    sourcePoints: KnowledgePointItem[],
    currentQuotas: Record<number, ObjectiveCounts>,
  ): Record<number, ObjectiveCounts> {
    const activeEntries = sourcePoints
      .map((pt) => ({
        id: pt.id,
        count: sumObjectiveCounts(coreCounts(currentQuotas[pt.id] ?? ZERO_COUNTS)),
      }))
      .filter((entry) => entry.count > 0);
    if (activeEntries.length === 0) return currentQuotas;
    const plan = buildStudioPointQuotaPlan(activeEntries, nextRatios);
    const next = { ...currentQuotas };
    for (const quota of plan.quotas) {
      const id = quota.knowledge_point_id;
      next[id] = { ...next[id], ...coreCounts(quota) };
    }
    return next;
  }

  function applyUniformPerPoint(
    targetPoints: KnowledgePointItem[],
    countEach: number,
    ratios: StudioMixRatios,
    replaceAll: boolean,
  ) {
    const safeCount = Math.max(0, Math.min(20, Math.floor(countEach) || 0));
    const plan = buildStudioPointQuotaPlan(
      targetPoints.map((pt) => ({ id: pt.id, count: safeCount })),
      ratios,
    );
    const mapped = quotasFromPlan(plan.quotas);
    if (replaceAll) {
      setQuotas(mapped);
      setPointsManuallyAdjusted(false);
    } else {
      setQuotas((prev) => {
        const next = { ...prev };
        for (const pt of targetPoints) {
          if (mapped[pt.id]) {
            next[pt.id] = mapped[pt.id];
          } else {
            delete next[pt.id];
          }
        }
        return next;
      });
    }
  }

  function handleChapterChange(nextChapterId: string) {
    setError("");
    setChapterId(nextChapterId);
    setMaterialId("all");
    setPointSearch("");
    setSectionFilter("all");
    setOnlyConfigured(false);
    setCodingPointIds([]);
    setCodingPointSearch("");
    setPreselectedPointIds(new Set());
    const nextCh = chapters.find((ch) => String(ch.id) === nextChapterId);
    if (!nextCh || nextCh.points.length === 0) {
      setMode("chapter");
      setQuotas({});
      setPointsManuallyAdjusted(false);
      return;
    }
    if (mode === "points") {
      applyUniformPerPoint(nextCh.points, perPointCount, mixRatios, true);
    } else {
      setQuotas({});
      setPointsManuallyAdjusted(false);
    }
  }

  function handleModeSwitch(nextMode: ObjectiveMode) {
    if (nextMode === mode) return;
    setError("");
    setMode(nextMode);
    if (
      nextMode === "points" &&
      chapterPoints.length > 0 &&
      totalQuotaQuestions === 0
    ) {
      applyUniformPerPoint(chapterPoints, perPointCount, mixRatios, true);
    }
  }

  function handleChapterScaleChange(nextTotal: number) {
    const clamped = Math.max(0, Math.min(MAX_CHAPTER_TOTAL, Math.floor(nextTotal) || 0));
    setCounts((prev) => {
      const order = includesPractice ? Math.min(prev.code_order ?? 0, clamped) : 0;
      const compare = includesPractice ? Math.min(prev.code_compare ?? 0, clamped - order) : 0;
      const input = includesPractice ? Math.min(prev.code_input ?? 0, clamped - order - compare) : 0;
      const next = { ...prev, ...allocateChapterCounts(clamped - order - compare - input, mixRatios) };
      if (includesPractice && prev.code_input) next.code_input = input;
      if (includesPractice && prev.code_order) next.code_order = order;
      if (includesPractice && prev.code_compare) next.code_compare = compare;
      return next;
    });
    setChapterCountsCustomized(false);
  }

  function handleChapterTypeCountChange(
    key: PracticeObjectiveKey,
    nextValue: number,
  ) {
    const clamped = Math.max(0, Math.min(MAX_CHAPTER_PER_TYPE, Math.floor(nextValue) || 0));
    setCounts((prev) => ({ ...prev, [key]: clamped }));
    setChapterCountsCustomized(true);
  }

  function handlePerPointChange(nextCount: number) {
    const clamped = Math.max(1, Math.min(20, Math.floor(nextCount) || 1));
    setPerPointCount(clamped);
    if (chapterPoints.length > 0) {
      applyUniformPerPoint(chapterPoints, clamped, mixRatios, true);
    }
  }

  function handleSelectMixPreset(
    nextPreset: StudioMixPresetKey,
    presetRatios?: StudioMixRatios,
  ) {
    const nextRatios =
      nextPreset === "custom"
        ? customRatios
        : presetRatios ?? STUDIO_MIX_PRESETS.choice_mix.ratios;
    setMixPreset(nextPreset);
    setMixRatios(nextRatios);
    if (nextPreset !== "custom") setSingleHitZeroHint(false);

    if (mode === "chapter") {
      if (chapterTotal > 0) {
        setCounts((prev) => ({ ...prev, ...allocateChapterCounts(sumObjectiveCounts(coreCounts(prev)), nextRatios) }));
        setChapterCountsCustomized(false);
      }
    } else {
      setQuotas((prev) =>
        applyRecipeToActivePoints(nextRatios, chapterPoints, prev),
      );
    }
  }

  function handleChangeCustomMixField(
    field: Exclude<StudioObjectiveKey, "single">,
    rawValue: number,
  ) {
    const { ratios: nextRatios, singleHitZero } = clampCustomMixRatios(
      customRatios,
      field,
      rawValue,
    );
    setMixPreset("custom");
    setCustomRatios(nextRatios);
    setMixRatios(nextRatios);
    setSingleHitZeroHint(singleHitZero);

    if (mode === "chapter") {
      if (chapterTotal > 0) {
        setCounts((prev) => ({ ...prev, ...allocateChapterCounts(sumObjectiveCounts(coreCounts(prev)), nextRatios) }));
        setChapterCountsCustomized(false);
      }
    } else {
      setQuotas((prev) =>
        applyRecipeToActivePoints(nextRatios, chapterPoints, prev),
      );
    }
  }

  function updateQuota(
    pointId: number,
    field: PracticeObjectiveKey,
    value: number,
  ) {
    const clamped = Math.max(0, Math.min(20, Math.floor(value) || 0));
    setQuotas((prev) => ({
      ...prev,
      [pointId]: {
        ...(prev[pointId] ?? ZERO_COUNTS),
        [field]: clamped,
      },
    }));
    setPointsManuallyAdjusted(true);
  }

  function rebalanceSinglePoint(pointId: number) {
    const current = quotas[pointId] ?? ZERO_COUNTS;
    const rowSum = sumObjectiveCounts(coreCounts(current));
    const target = sumObjectiveCounts(current) > 0 ? rowSum : perPointCount;
    const allocated = allocateStudioCounts(target, mixRatios, STUDIO_OBJ_KEYS);
    setQuotas((prev) => ({
      ...prev,
      [pointId]: { ...prev[pointId], ...allocated },
    }));
  }

  function handleFillVisibleWithRecipe() {
    if (submitting || filteredPoints.length === 0) return;
    applyUniformPerPoint(
      filteredPoints,
      perPointCount,
      mixRatios,
      !hasPointFilter,
    );
  }

  function handleClearVisible() {
    if (submitting) return;
    if (!hasPointFilter) {
      setQuotas({});
      setPointsManuallyAdjusted(false);
      return;
    }
    setQuotas((prev) => {
      const next = { ...prev };
      for (const pt of filteredPoints) {
        delete next[pt.id];
      }
      return next;
    });
    setPointsManuallyAdjusted(true);
  }

  function updateCodingCount(field: keyof CodingCounts, value: number) {
    const clamped = Math.max(0, Math.min(MAX_CODING_TOTAL, Math.floor(value) || 0));
    setCodingCounts((prev) => ({ ...prev, [field]: clamped }));
  }

  function toggleCodingPoint(pointId: number) {
    setCodingPointIds((prev) => {
      if (prev.includes(pointId)) return prev.filter((id) => id !== pointId);
      if (prev.length >= MAX_CODING_POINTS) return prev;
      return [...prev, pointId];
    });
  }

  function isUniformPerPoint(target: number): boolean {
    if (chapterPoints.length === 0 || pointsManuallyAdjusted) return false;
    return chapterPoints.every(
      (pt) => sumObjectiveCounts(quotas[pt.id] ?? ZERO_COUNTS) === target,
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!currentChapter || submitting) return;
    setError("");
    const matNum = materialId !== "all" ? Number(materialId) : undefined;

    if (category === "coding") {
      if (totalCodingQuestions <= 0) {
        setError("请至少设置一种编程题形式的生成数量。");
        return;
      }
      if (totalCodingQuestions > MAX_CODING_TOTAL) {
        setError("单次 AI 编程出题最多生成 12 道，请调小数量或分批生成。");
        return;
      }
      setSubmitting(true);
      try {
        await courseStudioApi.generateCodingExercises(courseId, currentChapter.id, {
          ...(matNum ? { material_id: matNum } : {}),
          counts: codingCounts,
          difficulty: codingDifficulty,
          usage: codingUsage,
          ...(codingPointIds.length > 0
            ? { knowledge_point_ids: codingPointIds }
            : {}),
          ...(syntaxNote.trim()
            ? { allowed_syntax_note: syntaxNote.trim() }
            : {}),
          enable_blind_solve: enableBlindSolve,
        });
        toast.add({
          title: `已提交 AI 编程出题任务（${totalCodingQuestions} 道，自动沙箱验题）`,
          type: "success",
        });
        onSubmitted();
        onClose();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "chapter") {
      if (chapterTotal <= 0) {
        setError("请至少设置一种客观题生成数量。");
        return;
      }
      setSubmitting(true);
      try {
        await courseStudioApi.generateExercises(courseId, currentChapter.id, {
          ...(matNum ? { material_id: matNum } : {}),
          ...(difficulty !== "balanced" ? { difficulty } : {}),
          ...(objectiveUsage !== "both" ? { usage: objectiveUsage } : {}),
          counts,
        });
        toast.add({
          title: `已提交 AI 智能出题任务（${chapterTotal} 道客观题草稿）`,
          type: "success",
        });
        onSubmitted();
        onClose();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Points mode: build exact quotas and split into <=60 batches using buildStudioPointQuotaPlan when uniform or preserving exact cell values
    const pointQuotas: PointQuotaPayload[] = chapterPoints
      .map((pt) => {
        const q = quotas[pt.id] ?? ZERO_COUNTS;
        return { knowledge_point_id: pt.id, ...q };
      })
      .filter((item) => sumObjectiveCounts(item) > 0);

    if (pointQuotas.length === 0) {
      setError("请至少为一个知识点配置不少于 1 道客观题。");
      return;
    }

    const batches: PointQuotaPayload[][] = [];
    for (let i = 0; i < pointQuotas.length; i += MAX_POINT_QUOTAS_PER_BATCH) {
      batches.push(pointQuotas.slice(i, i + MAX_POINT_QUOTAS_PER_BATCH));
    }

    setSubmitting(true);
    let submittedBatches = 0;
    try {
      for (const batch of batches) {
        await courseStudioApi.generateExercises(courseId, currentChapter.id, {
          ...(matNum ? { material_id: matNum } : {}),
          ...(difficulty !== "balanced" ? { difficulty } : {}),
          ...(objectiveUsage !== "both" ? { usage: objectiveUsage } : {}),
          point_quotas: batch,
        });
        submittedBatches += 1;
      }
      if (batches.length > 1) {
        toast.add({
          title: `已分 ${batches.length} 批提交 AI 智能出题任务（共 ${pointQuotas.length} 个知识点 · ${totalQuotaQuestions} 道草稿）`,
          type: "success",
        });
      } else {
        toast.add({
          title: `已提交 AI 智能出题任务（${pointQuotas.length} 个知识点 · ${totalQuotaQuestions} 道草稿）`,
          type: "success",
        });
      }
      onSubmitted();
      onClose();
    } catch (e) {
      if (submittedBatches > 0) {
        onSubmitted();
        setError(
          `前 ${submittedBatches}/${batches.length} 批已提交，第 ${submittedBatches + 1} 批提交失败：${errorMessage(e)}`,
        );
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const chapterBreakdown = formatMixBreakdown(counts);
  const codingBreakdown = formatCodingBreakdown(codingCounts);

  const footerSummary = useMemo(() => {
    if (category === "coding") {
      if (totalCodingQuestions > MAX_CODING_TOTAL) {
        return `当前共 ${totalCodingQuestions} 道编程题，超出单次 ${MAX_CODING_TOTAL} 题上限`;
      }
      if (totalCodingQuestions === 0) {
        return "请至少设置 1 道 Python 编程题";
      }
      return `共 ${totalCodingQuestions} 道编程题草稿${codingBreakdown ? ` · ${codingBreakdown}` : ""} · 自动沙箱验题`;
    }
    if (mode === "chapter") {
      if (chapterTotal === 0) return "请至少设置 1 道客观题";
      return `共 ${chapterTotal} 道客观题草稿${chapterBreakdown ? ` · ${chapterBreakdown}` : ""}`;
    }
    if (totalQuotaQuestions === 0) {
      return "请至少为一个知识点配置 1 道客观题";
    }
    const batchSuffix =
      plannedBatchCount > 1 ? ` · 自动分 ${plannedBatchCount} 批提交` : "";
    return `共 ${totalQuotaQuestions} 道草稿 · 覆盖 ${activePointQuotas.length} 个知识点${batchSuffix}`;
  }, [
    category,
    totalCodingQuestions,
    codingBreakdown,
    mode,
    chapterTotal,
    chapterBreakdown,
    totalQuotaQuestions,
    activePointQuotas.length,
    plannedBatchCount,
  ]);

  const leftPane = (
    <>
      {/* 1. 题型大类双卡 */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={category === "objective"}
          disabled={submitting}
          onClick={() => {
            setError("");
            setCategory("objective");
          }}
          className={cn(
            "flex flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            category === "objective"
              ? "border-primary bg-muted/60 text-foreground ring-1 ring-primary"
              : "border-border bg-background text-foreground hover:bg-muted/40",
          )}
        >
          <div className="flex w-full items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold">
              <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
              客观题
            </span>
            <span className="text-xs font-semibold text-foreground tabular-nums">
              {activeObjectiveTotal} 题
            </span>
          </div>
          <span className="whitespace-nowrap text-[11px] text-muted-foreground">
            基础题 / 代码排序 / 代码辨析
          </span>
        </button>

        <button
          type="button"
          aria-pressed={category === "coding"}
          disabled={submitting}
          onClick={() => {
            setError("");
            setCategory("coding");
          }}
          className={cn(
            "flex flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            category === "coding"
              ? "border-primary bg-muted/60 text-foreground ring-1 ring-primary"
              : "border-border bg-background text-foreground hover:bg-muted/40",
          )}
        >
          <div className="flex w-full items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-foreground">
              <Code2
                className="size-3.5 shrink-0 text-foreground"
                aria-hidden="true"
              />
              Python 编程题
            </span>
            <span className="text-xs font-semibold text-foreground tabular-nums">
              {totalCodingQuestions} 题
            </span>
          </div>
          <span className="whitespace-nowrap text-[11px] text-muted-foreground">
            自动沙箱验题
          </span>
        </button>
      </div>

      {/* 2. 教学用途（仅后端真实支持的两项） */}
      <UsageSegmentedCards
        value={category === "coding" ? codingUsage : objectiveUsage}
        disabled={submitting}
        onChange={(next) => {
          if (category === "coding") {
            setCodingUsage(next);
          } else {
            setObjectiveUsage(next);
          }
        }}
      />

      {category === "objective" ? (
        <>
          {/* 3. 出题方式与规模 */}
          <div className="space-y-2 rounded-lg border border-border bg-card p-3">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-0.5">
              <button
                type="button"
                aria-pressed={mode === "chapter"}
                disabled={submitting}
                onClick={() => handleModeSwitch("chapter")}
                className={cn(
                  "h-7 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
                  mode === "chapter"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                整章出题
              </button>
              <button
                type="button"
                aria-pressed={mode === "points"}
                disabled={submitting || chapterPoints.length === 0}
                onClick={() => handleModeSwitch("points")}
                className={cn(
                  "h-7 rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
                  mode === "points"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                按知识点配额（{chapterPoints.length}）
              </button>
            </div>

            {mode === "chapter" ? (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5">
                  {CHAPTER_SCALE_PRESETS.map((preset) => {
                    const active =
                      !chapterCountsCustomized && chapterTotal === preset.total;
                    return (
                      <Button
                        key={preset.label}
                        type="button"
                        size="sm"
                        variant={active ? "secondary" : "outline"}
                        aria-pressed={active}
                        disabled={submitting}
                        className={cn(
                          "h-7 px-2 text-xs whitespace-nowrap",
                          active &&
                            "border-primary bg-muted/70 text-foreground ring-1 ring-primary",
                        )}
                        onClick={() => handleChapterScaleChange(preset.total)}
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <Label
                    htmlFor="ai-chapter-total"
                    className="text-xs font-normal text-muted-foreground"
                  >
                    整章总题数
                  </Label>
                  <div className="inline-flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-xs"
                      aria-label="减少整章总题数"
                      disabled={submitting || chapterTotal <= 0}
                      onClick={() => handleChapterScaleChange(chapterTotal - 1)}
                    >
                      <Minus aria-hidden="true" />
                    </Button>
                    <Input
                      id="ai-chapter-total"
                      type="number"
                      min={0}
                      max={MAX_CHAPTER_TOTAL}
                      disabled={submitting}
                      value={chapterTotal}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        handleChapterScaleChange(Number(e.target.value) || 0)
                      }
                      className="h-7 w-14 px-1 text-center text-xs font-semibold tabular-nums"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-xs"
                      aria-label="增加整章总题数"
                      disabled={submitting || chapterTotal >= MAX_CHAPTER_TOTAL}
                      onClick={() => handleChapterScaleChange(chapterTotal + 1)}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  {POINT_PER_KP_PRESETS.map((preset) => {
                    const active = isUniformPerPoint(preset.count);
                    return (
                      <Button
                        key={preset.label}
                        type="button"
                        size="sm"
                        variant={active ? "secondary" : "outline"}
                        aria-pressed={active}
                        disabled={submitting || chapterPoints.length === 0}
                        className={cn(
                          "h-7 px-2 text-xs whitespace-nowrap",
                          active &&
                            "border-primary bg-muted/70 text-foreground ring-1 ring-primary",
                        )}
                        onClick={() => handlePerPointChange(preset.count)}
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    <Label
                      htmlFor="ai-per-point-count"
                      className="text-xs font-normal text-muted-foreground"
                    >
                      每知识点出题数
                    </Label>
                    {pointsManuallyAdjusted && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handlePerPointChange(perPointCount)}
                        className="text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        统一为 {perPointCount} 题
                      </button>
                    )}
                  </div>
                  <div className="inline-flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-xs"
                      aria-label="减少每知识点出题数"
                      disabled={submitting || perPointCount <= 1}
                      onClick={() => handlePerPointChange(perPointCount - 1)}
                    >
                      <Minus aria-hidden="true" />
                    </Button>
                    <Input
                      id="ai-per-point-count"
                      type="number"
                      min={1}
                      max={20}
                      disabled={submitting}
                      value={perPointCount}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        handlePerPointChange(Number(e.target.value) || 1)
                      }
                      className="h-7 w-14 px-1 text-center text-xs font-semibold tabular-nums"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-xs"
                      aria-label="增加每知识点出题数"
                      disabled={submitting || perPointCount >= 20}
                      onClick={() => handlePerPointChange(perPointCount + 1)}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4. 统一题型配方控制器 */}
          <div className="space-y-1.5 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                题型配比
              </span>
              <span className="text-[11px] text-muted-foreground">
                {includesPractice ? "仅调整基础题，代码题单独填写" : "切换即实时重算"}
              </span>
            </div>
            <QuestionMixRecipeControl
              preset={mixPreset}
              ratios={mixRatios}
              totalObjectiveCount={activeObjectiveTotal}
              plannedCounts={mode === "chapter" ? counts : typeTotals}
              disabled={submitting}
              singleHitZeroHint={singleHitZeroHint}
              onSelectPreset={handleSelectMixPreset}
              onChangeCustomField={handleChangeCustomMixField}
            />
          </div>

          {/* 5. 难度定位 & 资料范围（紧凑双列） */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label
                htmlFor="ai-gen-difficulty"
                className="text-xs font-medium text-muted-foreground"
              >
                难度定位
              </Label>
              <SelectField
                id="ai-gen-difficulty"
                value={difficulty}
                disabled={submitting}
                className="h-8 w-full bg-background text-xs"
                onValueChange={(v) => setDifficulty(v as ExerciseDifficulty)}
              >
                <option value="balanced">易中难都有（推荐）</option>
                <option value="foundational">基础巩固（核心概念）</option>
                <option value="challenging">综合拔高（边界追踪）</option>
              </SelectField>
            </div>
            <div className="space-y-1">
              <Label
                htmlFor="ai-gen-material"
                className="text-xs font-medium text-muted-foreground"
              >
                资料范围
              </Label>
              <SelectField
                id="ai-gen-material"
                value={materialId}
                disabled={submitting}
                className="h-8 w-full bg-background text-xs"
                onValueChange={setMaterialId}
              >
                <option value="all">本章全部资料</option>
                {usableMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}（{materialKindLabel(m.kind)} · {m.pages} 页）
                  </option>
                ))}
              </SelectField>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Coding mode: 难度定位 & 资料范围 */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label
                htmlFor="ai-coding-difficulty"
                className="text-xs font-medium text-muted-foreground"
              >
                难度定位
              </Label>
              <SelectField
                id="ai-coding-difficulty"
                value={codingDifficulty}
                disabled={submitting}
                className="h-8 w-full bg-background text-xs"
                onValueChange={(v) =>
                  setCodingDifficulty(v as CodingExerciseDifficulty)
                }
              >
                <option value="balanced">易中难混合</option>
                <option value="易">易（基础语法）</option>
                <option value="中">中（多步转换）</option>
                <option value="难">难（综合逻辑）</option>
              </SelectField>
            </div>
            <div className="space-y-1">
              <Label
                htmlFor="ai-gen-material"
                className="text-xs font-medium text-muted-foreground"
              >
                资料范围
              </Label>
              <SelectField
                id="ai-gen-material"
                value={materialId}
                disabled={submitting}
                className="h-8 w-full bg-background text-xs"
                onValueChange={setMaterialId}
              >
                <option value="all">本章全部资料</option>
                {usableMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}（{materialKindLabel(m.kind)} · {m.pages} 页）
                  </option>
                ))}
              </SelectField>
            </div>
          </div>

          {/* 4 组一键预设胶囊 */}
          <div className="space-y-1.5 rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                快捷题量预设
              </span>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                单次上限 {MAX_CODING_TOTAL} 题
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {CODING_PRESETS.map((preset) => {
                const active = isSameCodingCounts(codingCounts, preset.counts);
                return (
                  <Button
                    key={preset.label}
                    type="button"
                    size="sm"
                    variant={active ? "secondary" : "outline"}
                    aria-pressed={active}
                    disabled={submitting}
                    className={cn(
                      "h-8 justify-center px-2 text-xs whitespace-nowrap",
                      active &&
                        "border-primary bg-muted/70 text-foreground ring-1 ring-primary",
                    )}
                    onClick={() => setCodingCounts({ ...preset.counts })}
                  >
                    {preset.label}
                  </Button>
                );
              })}
            </div>
          </div>

          {/* 进阶约束（可折叠，默认展开） */}
          <div className="rounded-lg border border-border bg-card">
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
              className="flex h-8 w-full items-center justify-between px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/40"
            >
              <span>进阶约束</span>
              <ChevronDown
                className={cn(
                  "size-3.5 text-muted-foreground transition-transform",
                  !advancedOpen && "-rotate-90",
                )}
                aria-hidden="true"
              />
            </button>
            {advancedOpen && (
              <div className="space-y-2.5 border-t border-border px-3 py-2.5">
                <div className="space-y-1">
                  <Label
                    htmlFor="ai-coding-syntax-note"
                    className="text-xs font-normal text-muted-foreground"
                  >
                    防超纲语法说明（可选）
                  </Label>
                  <Input
                    id="ai-coding-syntax-note"
                    maxLength={400}
                    disabled={submitting}
                    value={syntaxNote}
                    placeholder="例如：仅限顺序结构，禁用 if / for / while / def"
                    className="h-8 bg-background text-xs"
                    onChange={(e) => setSyntaxNote(e.target.value)}
                  />
                </div>
                <label className="flex cursor-pointer items-start gap-2 text-xs leading-relaxed text-foreground">
                  <Checkbox
                    checked={enableBlindSolve}
                    disabled={submitting}
                    className="mt-0.5"
                    onCheckedChange={(checked) =>
                      setEnableBlindSolve(Boolean(checked))
                    }
                  />
                  <span>
                    启用独立盲做验题（模型仅看题干与样例独立求解并过全部用例，拦截题干歧义）
                  </span>
                </label>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );

  const rightPane =
    category === "coding" ? (
      <>
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4">
          <div className="flex items-center gap-2 min-w-0">
            <Code2
              className="size-4 shrink-0 text-foreground"
              aria-hidden="true"
            />
            <span className="truncate text-sm font-medium text-foreground">
              Python 编程题出题计划
            </span>
          </div>
          <Badge
            variant={
              totalCodingQuestions > MAX_CODING_TOTAL ? "destructive" : "secondary"
            }
            className="tabular-nums"
          >
            共 {totalCodingQuestions} / {MAX_CODING_TOTAL} 题
          </Badge>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {totalCodingQuestions > MAX_CODING_TOTAL && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
            >
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span>
                单次 AI 编程出题最多生成 {MAX_CODING_TOTAL} 道，当前合计{" "}
                {totalCodingQuestions} 道，请调小数量或分批生成。
              </span>
            </div>
          )}

          {/* 上半区：3 张编程题型配额卡 */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {CODING_TYPE_FIELDS.map((field) => {
              const val = codingCounts[field.key];
              return (
                <div
                  key={field.key}
                  className={cn(
                    "flex flex-col justify-between gap-3 rounded-lg border bg-card p-3.5",
                    val > 0 ? "border-foreground/25" : "border-border",
                  )}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Code2
                          className="size-4 shrink-0 text-foreground"
                          aria-hidden="true"
                        />
                        <Label
                          htmlFor={`ai-coding-count-${field.key}`}
                          className="text-sm font-semibold text-foreground"
                        >
                          {field.label}
                        </Label>
                      </span>
                      <span className="text-xs font-medium text-muted-foreground tabular-nums">
                        {val} 题
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {field.hint}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={`减少${field.label}数量`}
                      disabled={submitting || val <= 0}
                      onClick={() => updateCodingCount(field.key, val - 1)}
                    >
                      <Minus aria-hidden="true" />
                    </Button>
                    <Input
                      id={`ai-coding-count-${field.key}`}
                      type="number"
                      min={0}
                      max={MAX_CODING_TOTAL}
                      disabled={submitting}
                      value={val}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        updateCodingCount(field.key, Number(e.target.value) || 0)
                      }
                      className="h-8 flex-1 text-center text-sm font-semibold tabular-nums"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={`增加${field.label}数量`}
                      disabled={submitting || val >= MAX_CODING_TOTAL}
                      onClick={() => updateCodingCount(field.key, val + 1)}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-xs text-muted-foreground">
            每道编程题会自动执行参考答案回填输出、检验初始代码不会直接满分，并通过沙箱验题后入库为「待审核」草稿。
          </p>

          {/* 下半区：宽屏多列知识点多选池 */}
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/25 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-foreground">
                  聚焦知识点（可选，不选则按整章内容出题）
                </span>
                <Badge
                  variant={codingPointIds.length > 0 ? "secondary" : "outline"}
                  className="tabular-nums"
                >
                  已选 {codingPointIds.length} / {MAX_CODING_POINTS}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                {chapterPoints.length > 0 && (
                  <div className="relative w-44">
                    <Search
                      className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      aria-label="筛选编程聚焦知识点"
                      placeholder="搜索知识点或小节…"
                      value={codingPointSearch}
                      onChange={(e) => setCodingPointSearch(e.target.value)}
                      className="h-7 bg-background pl-7 text-xs"
                    />
                  </div>
                )}
                {codingPointIds.length > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => setCodingPointIds([])}
                  >
                    清空选择
                  </Button>
                )}
              </div>
            </div>

            {chapterPoints.length === 0 ? (
              <p className="p-6 text-center text-xs text-muted-foreground">
                本章暂未抽取知识点，AI 将直接依据所选章节课件内容命题。
              </p>
            ) : groupedCodingPoints.length === 0 ? (
              <p className="p-6 text-center text-xs text-muted-foreground">
                没有匹配的知识点。
              </p>
            ) : (
              <div className="space-y-4 p-4">
                {groupedCodingPoints.map(([section, pts]) => (
                  <div key={`code-sec:${section}`} className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
                      <span>{section}</span>
                      <span className="font-normal tabular-nums">
                        {pts.length} 个知识点
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {pts.map((pt) => {
                        const checked = codingPointIds.includes(pt.id);
                        const atLimit =
                          !checked && codingPointIds.length >= MAX_CODING_POINTS;
                        return (
                          <button
                            key={pt.id}
                            type="button"
                            disabled={submitting || atLimit}
                            aria-pressed={checked}
                            title={
                              atLimit
                                ? `单次最多聚焦 ${MAX_CODING_POINTS} 个知识点`
                                : pt.brief || pt.title
                            }
                            onClick={() => toggleCodingPoint(pt.id)}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
                              checked
                                ? "border-primary bg-muted/70 font-medium text-foreground ring-1 ring-primary"
                                : "border-border bg-background text-foreground hover:bg-muted/40",
                            )}
                          >
                            <span className="truncate">{pt.title}</span>
                            {pt.question_count > 0 && (
                              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                                已有 {pt.question_count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </>
    ) : mode === "chapter" ? (
      <>
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate text-sm font-medium text-foreground">
              整章出题计划
            </span>
            <Badge variant="secondary" className="tabular-nums">
              共 {chapterTotal} 题
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            {chapterCountsCustomized && chapterTotal > 0 && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={submitting}
                onClick={() => handleChapterScaleChange(chapterTotal)}
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                按左侧比例重算
              </Button>
            )}
            <span className="hidden text-xs text-muted-foreground sm:inline">
              审核通过后进入课程题库
            </span>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {/* 顶部汇总卡 */}
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground tabular-nums">
                  共 {chapterTotal} 道客观题草稿
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {objectiveKeys.filter((k) => (counts[k] ?? 0) > 0).map((k) => (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums"
                    >
                      <QTypeTag kind={k} />
                      <strong className="font-semibold text-foreground">
                        {counts[k]}
                      </strong>
                    </span>
                  ))}
                </div>
              </div>
              <Badge variant="outline" className="text-[11px]">
                {objectiveUsage === "assessment"
                  ? "测验专用 · 练习避开"
                  : "代码排序、辨析仅用于客观练习"}
              </Badge>
            </div>
            <QuestionMixBar counts={counts} heightClass="h-2" />
          </div>

          {/* 练习专用题型仅在通用模式显示。 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {objectiveKeys.map((key) => {
              const meta = STUDIO_OBJ_META[key];
              const val = counts[key] ?? 0;
              const pct =
                chapterTotal > 0 ? Math.round((val / chapterTotal) * 100) : 0;
              return (
                <div
                  key={key}
                  className={cn(
                    "space-y-3 rounded-lg border bg-card p-3.5",
                    val > 0 ? "border-foreground/20" : "border-border",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn("inline-block size-2 rounded-full", meta.dotClass)}
                      />
                      <Label
                        htmlFor={`ai-count-${key}`}
                        className="text-sm font-semibold text-foreground"
                      >
                        {meta.label}
                      </Label>
                      <span className="text-xs text-muted-foreground">
                        {OBJECTIVE_TYPE_HINTS[key]}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {pct}%
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={`减少${meta.label}数量`}
                      disabled={submitting || val <= 0}
                      onClick={() => handleChapterTypeCountChange(key, val - 1)}
                    >
                      <Minus aria-hidden="true" />
                    </Button>
                    <Input
                      id={`ai-count-${key}`}
                      type="number"
                      min={0}
                      max={MAX_CHAPTER_PER_TYPE}
                      disabled={submitting}
                      value={val}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) =>
                        handleChapterTypeCountChange(
                          key,
                          Number(e.target.value) || 0,
                        )
                      }
                      className="h-8 flex-1 text-center text-sm font-semibold tabular-nums"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      aria-label={`增加${meta.label}数量`}
                      disabled={submitting || val >= MAX_CHAPTER_PER_TYPE}
                      onClick={() => handleChapterTypeCountChange(key, val + 1)}
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* 本章真实知识点与课件一览 */}
          <div className="space-y-3 rounded-lg border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="text-xs font-semibold text-foreground">
                  本章命题依据与知识点一览
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {usableMaterials.length} 份可用课件 · {chapterPoints.length} 个知识点
                </span>
              </div>
              {chapterPoints.length > 0 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleModeSwitch("points")}
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  改为按知识点精准配额
                  <ChevronRight className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {usableMaterials.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {usableMaterials.map((m) => {
                  const selected =
                    materialId === "all" || String(m.id) === materialId;
                  return (
                    <Badge
                      key={m.id}
                      variant={selected ? "secondary" : "outline"}
                      className={cn(
                        "h-6 px-2 text-[11px]",
                        !selected && "opacity-50",
                      )}
                    >
                      {m.title}（{materialKindLabel(m.kind)} · {m.pages} 页）
                    </Badge>
                  );
                })}
              </div>
            )}

            {chapterPoints.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                本章尚未抽取知识点，AI 将直接基于所选章节课件内容进行整章命题。
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {chapterPoints.map((pt) => {
                  const inv = inventoryByPoint?.[pt.id];
                  const existingNum = inv ? inv.ready_total : pt.question_count;
                  return (
                    <span
                      key={pt.id}
                      title={pt.brief || pt.title}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2 py-1 text-xs text-foreground"
                    >
                      <span>{pt.title}</span>
                      {existingNum > 0 && (
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {existingNum} 题
                        </span>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </>
    ) : (
      <>
        {/* 客观题 · 按知识点配额模式：顶部工具条 */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-2.5">
          <div className="relative min-w-44 flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="筛选知识点配额"
              placeholder="搜索知识点名称或小节…"
              className="h-8 bg-background pl-8 text-xs"
              value={pointSearch}
              onChange={(e) => setPointSearch(e.target.value)}
            />
          </div>

          {sections.length > 1 && (
            <SelectField
              aria-label="按小节筛选"
              value={sectionFilter}
              onValueChange={setSectionFilter}
              className="h-8 w-40 bg-background text-xs"
            >
              <option value="all">全部小节（{sections.length}）</option>
              {sections.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </SelectField>
          )}

          <Button
            type="button"
            size="default"
            variant={onlyConfigured ? "secondary" : "outline"}
            aria-pressed={onlyConfigured}
            className="h-8 px-2.5 text-xs whitespace-nowrap"
            disabled={submitting}
            onClick={() => setOnlyConfigured((v) => !v)}
          >
            仅看已配（{activePointQuotas.length}）
          </Button>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="default"
              variant="outline"
              className="h-8 px-2.5 text-xs whitespace-nowrap"
              disabled={submitting || filteredPoints.length === 0}
              onClick={handleFillVisibleWithRecipe}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              按当前百分比一键填满
            </Button>
            <Button
              type="button"
              size="default"
              variant="ghost"
              className="h-8 px-2 text-xs whitespace-nowrap text-muted-foreground"
              disabled={
                submitting ||
                (hasPointFilter
                  ? visibleQuotaTotal === 0
                  : totalQuotaQuestions === 0)
              }
              onClick={handleClearVisible}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {hasPointFilter ? "清空当前筛选" : "清空"}
            </Button>
            {hasPointFilter && totalQuotaQuestions > visibleQuotaTotal && (
              <Button
                type="button"
                size="default"
                variant="ghost"
                className="h-8 px-2 text-xs whitespace-nowrap text-muted-foreground"
                disabled={submitting}
                onClick={() => {
                  setQuotas({});
                  setPointsManuallyAdjusted(false);
                }}
              >
                全部清空
              </Button>
            )}
          </div>
        </div>

        {/* 知识点出题计划表画布 */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="space-y-2 border-b border-border px-4 py-3">
              <QuestionMixBar counts={typeTotals} heightClass="h-2" />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                  <span>
                    {inventoryByPoint ? "灰条 = 已有 · " : ""}色块 = 本次新增
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
                    {objectiveKeys.map((k) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1 text-foreground"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "inline-block size-1.5 rounded-full",
                            STUDIO_OBJ_META[k].dotClass,
                          )}
                        />
                        {STUDIO_OBJ_META[k].shortLabel}{" "}
                        <strong className="font-semibold">{typeTotals[k] ?? 0}</strong>
                      </span>
                    ))}
                  </div>
                </div>
                <span className="font-medium text-foreground tabular-nums">
                  已配 {activePointQuotas.length} / {chapterPoints.length} 个知识点 · 共{" "}
                  {totalQuotaQuestions} 题
                </span>
              </div>
            </div>

            {activePointQuotas.length > MAX_POINT_QUOTAS_PER_BATCH && (
              <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                <Layers className="size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  当前已配置 {activePointQuotas.length} 个知识点，超过单批{" "}
                  {MAX_POINT_QUOTAS_PER_BATCH} 个上限；提交时将自动按顺序分{" "}
                  {plannedBatchCount} 批发送，不会遗漏任何知识点。
                </span>
              </div>
            )}

            {groupedFiltered.length === 0 ? (
              <p className="p-8 text-center text-xs text-muted-foreground">
                {onlyConfigured
                  ? "当前筛选下尚无已配额的知识点"
                  : "没有匹配的知识点"}
              </p>
            ) : (
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0 z-10 border-b border-border bg-muted/95 text-muted-foreground backdrop-blur-xs">
                  <tr>
                    <th
                      scope="col"
                      className="px-3 py-2 text-left font-medium"
                    >
                      知识点
                    </th>
                    <th
                      scope="col"
                      className="w-20 px-2 py-2 text-left font-medium whitespace-nowrap"
                    >
                      已有
                    </th>
                    <th
                      scope="col"
                      className="w-28 px-2 py-2 text-left font-medium whitespace-nowrap"
                    >
                      本次新增
                    </th>
                    {objectiveKeys.map((key) => (
                      <th
                        key={key}
                        scope="col"
                        className="w-16 px-1 py-2 text-center font-medium whitespace-nowrap"
                      >
                        <span className="inline-flex items-center gap-1">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "inline-block size-1.5 rounded-full",
                              STUDIO_OBJ_META[key].dotClass,
                            )}
                          />
                          {STUDIO_OBJ_META[key].shortLabel}
                        </span>
                      </th>
                    ))}
                    <th
                      scope="col"
                      className="w-24 px-3 py-2 text-right font-medium whitespace-nowrap"
                    >
                      小计
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {groupedFiltered.map(([section, pts]) => {
                    const secSum = pts.reduce(
                      (acc, pt) =>
                        acc + sumObjectiveCounts(quotas[pt.id] ?? ZERO_COUNTS),
                      0,
                    );
                    return (
                      <Fragment key={`sec:${section}`}>
                        <tr className="bg-muted/35">
                          <td
                            colSpan={4 + objectiveKeys.length}
                            className="px-3 py-1.5 text-[11px] font-semibold text-muted-foreground"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span>{section}</span>
                              <span className="font-normal tabular-nums">
                                {pts.length} 个知识点
                                {secSum > 0 ? ` · 本次 +${secSum} 题` : ""}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {pts.map((pt) => {
                          const q = quotas[pt.id] ?? ZERO_COUNTS;
                          const rowSum = sumObjectiveCounts(q);
                          const isPreselected = preselectedPointIds.has(pt.id);
                          const inv = inventoryByPoint?.[pt.id];
                          const invReady = inv?.ready_total ?? 0;
                          const invBarWidth =
                            maxInventoryExisting > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (invReady / maxInventoryExisting) * 100,
                                  ),
                                )
                              : 0;
                          return (
                            <tr
                              key={pt.id}
                              className={cn(
                                "transition-colors hover:bg-muted/30",
                                isPreselected
                                  ? "bg-accent/55"
                                  : rowSum > 0 && "bg-primary/[0.025]",
                              )}
                            >
                              <td className="px-3 py-2 align-middle">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="text-sm font-medium leading-snug text-foreground"
                                    title={pt.brief || pt.title}
                                  >
                                    {pt.title}
                                  </span>
                                  {isPreselected && (
                                    <Badge
                                      variant="secondary"
                                      className="h-4 px-1.5 text-[10px]"
                                    >
                                      已预选
                                    </Badge>
                                  )}
                                </div>
                              </td>
                              <td className="px-2 py-2 align-middle tabular-nums">
                                {inventoryByPoint ? (
                                  <div
                                    className="flex items-center gap-1.5"
                                    title={
                                      inv && inv.draft_total > 0
                                        ? `可用 ${inv.ready_total} 题 · 待审 ${inv.draft_total} 题`
                                        : `已有 ${invReady} 题`
                                    }
                                  >
                                    <div className="h-1.5 w-10 overflow-hidden rounded-full bg-muted">
                                      <div
                                        className="h-full rounded-full bg-muted-foreground/45"
                                        style={{ width: `${invBarWidth}%` }}
                                      />
                                    </div>
                                    <span className="text-muted-foreground">
                                      {invReady}
                                    </span>
                                  </div>
                                ) : (
                                  <span
                                    className={
                                      pt.question_count === 0
                                        ? "text-muted-foreground/60"
                                        : "text-muted-foreground"
                                    }
                                  >
                                    {pt.question_count}
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-2 align-middle">
                                <QuotaMiniBlocks counts={q} />
                              </td>
                              {objectiveKeys.map((key) => (
                                <td
                                  key={key}
                                  className="px-1 py-1.5 text-center align-middle"
                                >
                                  <Input
                                    aria-label={`${pt.title} ${STUDIO_OBJ_META[key].label}`}
                                    type="number"
                                    min={0}
                                    max={20}
                                    disabled={submitting}
                                    className={cn(
                                      "mx-auto h-7 w-14 px-1 text-center text-xs tabular-nums",
                                      (q[key] ?? 0) > 0 &&
                                        "border-primary/60 bg-primary/5 font-medium",
                                    )}
                                    value={q[key] ?? 0}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) =>
                                      updateQuota(
                                        pt.id,
                                        key,
                                        Number(e.target.value) || 0,
                                      )
                                    }
                                  />
                                </td>
                              ))}
                              <td className="px-3 py-1.5 text-right align-middle tabular-nums">
                                <div className="inline-flex items-center justify-end gap-1">
                                  {rowSum > 0 ? (
                                    <Badge
                                      variant="secondary"
                                      className="h-5 px-1.5 text-[11px] tabular-nums"
                                    >
                                      +{rowSum}
                                    </Badge>
                                  ) : (
                                    <span className="px-1 text-muted-foreground/60">
                                      0
                                    </span>
                                  )}
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    disabled={submitting}
                                    aria-label={`按当前百分比重算 ${pt.title}`}
                                    title="按当前百分比重算本行"
                                    onClick={() => rebalanceSinglePoint(pt.id)}
                                  >
                                    <RefreshCw aria-hidden="true" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </>
    );

  const primaryButtonLabel = submitting
    ? "提交中…"
    : category === "coding"
      ? totalCodingQuestions > 0
        ? `生成 ${totalCodingQuestions} 道并自动验题`
        : "生成并自动验题"
      : activeObjectiveTotal > 0
        ? `开始生成 ${activeObjectiveTotal} 道草稿`
        : "开始生成草稿";

  return (
    <form
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onSubmit={(e) => void submit(e)}
    >
      {/* Header：全弹窗唯一章节选择器（HI-08 / HI-20） */}
      <DialogHeader className="shrink-0 flex-row flex-wrap items-center justify-between gap-3 border-b border-border bg-popover px-5 py-3 pr-12">
        <div className="min-w-0 space-y-0.5">
          <DialogTitle>AI 智能出题</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            基于章节课件生成客观题或经沙箱验题的 Python 编程题草稿，审核通过后进入课程题库。
          </DialogDescription>
        </div>
        {!loading && chapters.length > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <Label
              htmlFor="ai-gen-chapter"
              className="text-xs font-medium whitespace-nowrap text-muted-foreground"
            >
              目标章节
            </Label>
            <SelectField
              id="ai-gen-chapter"
              value={chapterId}
              disabled={submitting}
              className="h-8 w-[min(280px,42vw)] bg-background text-xs font-medium"
              onValueChange={handleChapterChange}
            >
              {chapters.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {formatChapterLabel(ch.title, ch.order_index, " · ")}
                </option>
              ))}
            </SelectField>
          </div>
        )}
      </DialogHeader>

      {error && (
        <div className="shrink-0 border-b border-border bg-background px-5 py-2.5">
          <ErrorNotice message={error} />
        </div>
      )}

      {loading ? (
        <div className="flex-1 p-5">
          <DialogSkeleton rows={4} />
        </div>
      ) : chapters.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <p className="text-sm text-muted-foreground">
            请先在「章节与课件」中创建章节并上传课件。
          </p>
        </div>
      ) : (
        <StudioSplitColumns
          left={leftPane}
          right={rightPane}
          leftClassName="lg:w-[clamp(360px,28vw,396px)] gap-3 p-4"
        />
      )}

      <DialogFooter className="mx-0 mb-0 shrink-0 flex-row items-center justify-between gap-3 border-t border-border bg-muted/40 px-5 py-3 sm:justify-between">
        <span
          className={cn(
            "min-w-0 truncate text-xs tabular-nums",
            category === "coding" && totalCodingQuestions > MAX_CODING_TOTAL
              ? "font-medium text-destructive"
              : "text-muted-foreground",
          )}
        >
          {footerSummary}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={submitting}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            type="submit"
            size="lg"
            disabled={loading || submitting || !currentChapter}
          >
            {category === "coding" ? (
              <Code2 aria-hidden="true" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            {primaryButtonLabel}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function AiGenerateDialog({
  open,
  courseId,
  initialChapterId,
  initialKnowledgePointIds,
  onOpenChange,
  onSubmitted,
}: {
  open: boolean;
  courseId: number;
  initialChapterId?: number;
  initialKnowledgePointIds?: number[];
  onOpenChange: (open: boolean) => void;
  onSubmitted: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(86dvh,860px)] w-[96vw] max-w-[1280px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1280px]">
        {open && (
          <AiGenerateStudioBody
            courseId={courseId}
            initialChapterId={initialChapterId}
            initialKnowledgePointIds={initialKnowledgePointIds}
            onClose={() => onOpenChange(false)}
            onSubmitted={onSubmitted}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
