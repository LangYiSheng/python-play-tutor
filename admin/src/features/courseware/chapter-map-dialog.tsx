import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  AlertTriangle,
  Copy,
  Dices,
  ExternalLink,
  LoaderCircle,
  Lock,
  Map as MapIcon,
  MapPin,
  Moon,
  RefreshCw,
  RotateCcw,
  Sun,
} from "lucide-react";
import {
  SCALE_MODES,
  THEME_LIST,
  THEME_MAP,
  buildChapterMapBundle,
  clearChapterPreviewCache,
  defaultThemeForChapterOrder,
  loadChapterAtlasManifest,
  loadFixedTownHubPreviewData,
  makeRandomChapterMapSeed,
  renderChapterMapPreview,
  type AtlasManifestLike,
  type ChapterCompiledMap,
  type ChapterMapConfig,
  type ChapterMapScaleMode,
  type ChapterMapThemeId,
  type FixedTownHubPreviewData,
  type GeneratedChapterMapBundle,
} from "../../../../shared/world/chapterMap";
import { ErrorNotice } from "@/components/common";
import { SelectField } from "@/components/select-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { ApiError, api, errorMessage } from "@/lib/api";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import { openTownPreview } from "@/lib/town-preview";
import type { Chapter, ChapterMapDetail, Classroom } from "@/lib/types";

interface FixedPreviewBundle extends FixedTownHubPreviewData {
  manifest: AtlasManifestLike;
}

interface LandmarkPin {
  id: string;
  label: string;
  x: number;
  y: number;
  tone: "core" | "shrine" | "gate";
}

const EDGE_LABELS: Record<"north" | "south" | "east" | "west", string> = {
  north: "北门",
  south: "南门",
  east: "东门",
  west: "西门",
};

const CORE_BUILDING_LABELS: Record<string, string> = {
  mayor_hall: "镇长考场",
  library: "小镇图书馆",
  workshop: "练习屋",
  arena: "编程实验室",
};

const SCALE_BUCKET_LABELS: Record<string, string> = {
  compact: "紧凑 (44×34 ~ 48×38)",
  standard: "标准 (54×42 ~ 58×46)",
  expansive: "开阔 (64×50 ~ 72×54)",
};

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export function chapterMapSummaryLabel(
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

function fallbackProceduralConfig(orderIndex: number): ChapterMapConfig {
  const theme = defaultThemeForChapterOrder(orderIndex);
  return {
    theme,
    scale_mode: "auto",
    seed: makeRandomChapterMapSeed(orderIndex, theme),
  };
}

function normalizeConfig(config: ChapterMapConfig | null): ChapterMapConfig | null {
  if (!config) return null;
  return {
    theme: config.theme,
    scale_mode: config.scale_mode,
    seed: config.seed.trim(),
  };
}

function configsEqual(a: ChapterMapConfig | null, b: ChapterMapConfig | null): boolean {
  const na = normalizeConfig(a);
  const nb = normalizeConfig(b);
  if (!na || !nb) return na === nb;
  return na.theme === nb.theme && na.scale_mode === nb.scale_mode && na.seed === nb.seed;
}

function buildPinsFromCompiled(compiled: ChapterCompiledMap | null): LandmarkPin[] {
  if (!compiled) return [];
  const pins: LandmarkPin[] = [];
  for (const b of compiled.buildings) {
    if (!b.core) continue;
    pins.push({
      id: `building-${b.id}`,
      label: CORE_BUILDING_LABELS[b.id] || b.label || b.id,
      x: b.anchor.x,
      y: b.anchor.y,
      tone: "core",
    });
  }
  const shrine = compiled.stage_points.teleport_shrine;
  if (shrine) {
    pins.push({
      id: "teleport_shrine",
      label: "传送晶柱",
      x: shrine.tile_x,
      y: shrine.tile_y,
      tone: "shrine",
    });
  }
  const entry = compiled.stage_points.entry;
  if (entry) {
    pins.push({
      id: "chapter_entry",
      label: `${EDGE_LABELS[entry.edge] ?? "南门"}入口`,
      x: entry.tile_x,
      y: entry.tile_y,
      tone: "gate",
    });
  }
  const exit = compiled.stage_points.exit;
  if (exit) {
    pins.push({
      id: "chapter_exit",
      label: `${EDGE_LABELS[exit.edge] ?? "东门"}出口`,
      x: exit.tile_x,
      y: exit.tile_y,
      tone: "gate",
    });
  }
  return pins;
}

interface FixedTownMetaLike {
  buildings?: Array<{
    id: string;
    label?: string;
    anchor?: { x: number; y: number };
    spriteX: number;
    spriteY: number;
  }>;
  stagePoints?: {
    shrine?: { tileX?: number; tileY?: number };
    entry?: { tileX?: number; tileY?: number };
    exit?: { tileX?: number; tileY?: number };
  };
}

function buildFixedHubPins(townMeta: Record<string, unknown> | null): LandmarkPin[] {
  const meta = townMeta as FixedTownMetaLike | null;
  if (!meta || !Array.isArray(meta.buildings)) {
    return [
      { id: "building-mayor_hall", label: "镇长考场", x: 28, y: 15, tone: "core" },
      { id: "building-library", label: "小镇图书馆", x: 12, y: 23, tone: "core" },
      { id: "building-workshop", label: "练习屋", x: 43, y: 22, tone: "core" },
      { id: "building-arena", label: "编程实验室", x: 36, y: 34, tone: "core" },
      { id: "teleport_shrine", label: "传送晶柱", x: 32, y: 21, tone: "shrine" },
      { id: "chapter_entry", label: "南门入口", x: 28, y: 42, tone: "gate" },
      { id: "chapter_exit", label: "东门出口", x: 54, y: 27, tone: "gate" },
    ];
  }
  const pins: LandmarkPin[] = [];
  for (const b of meta.buildings) {
    const label = CORE_BUILDING_LABELS[b.id];
    if (!label) continue;
    pins.push({
      id: `building-${b.id}`,
      label: b.label || label,
      x: b.anchor?.x ?? Math.floor(b.spriteX / 16),
      y: b.anchor?.y ?? Math.floor(b.spriteY / 16),
      tone: "core",
    });
  }
  const shrine = meta.stagePoints?.shrine;
  const entry = meta.stagePoints?.entry;
  const exit = meta.stagePoints?.exit;
  pins.push(
    {
      id: "teleport_shrine",
      label: "传送晶柱",
      x: shrine?.tileX ?? 32,
      y: shrine?.tileY ?? 21,
      tone: "shrine",
    },
    {
      id: "chapter_entry",
      label: "南门入口",
      x: entry?.tileX ?? 28,
      y: entry?.tileY ?? 42,
      tone: "gate",
    },
    {
      id: "chapter_exit",
      label: "东门出口",
      x: exit?.tileX ?? 54,
      y: exit?.tileY ?? 27,
      tone: "gate",
    },
  );
  return pins;
}

const PIN_EDGE_PAD_PX = 8;
const PIN_EDGE_BAND_X = 0.18;
const PIN_EDGE_BAND_Y = 0.14;

/**
 * 为 2D 地图预览上的地标气泡计算带水平与垂直安全边界钳位的定位样式：
 * 靠近四条边时自动向画布内侧锚定（0% ~ -100%）并预留 8px 内边距，防止左右/上下边缘气泡被裁切。
 */
export function computeLandmarkPinStyle(
  pin: Pick<LandmarkPin, "x" | "y">,
  mapWidth: number,
  mapHeight: number,
): CSSProperties {
  const safeW = Math.max(1, mapWidth);
  const safeH = Math.max(1, mapHeight);
  const u = Math.min(1, Math.max(0, (pin.x + 0.5) / safeW));
  const v = Math.min(1, Math.max(0, (pin.y + 0.5) / safeH));

  const tx =
    u < PIN_EDGE_BAND_X
      ? -(u / PIN_EDGE_BAND_X) * 50
      : u > 1 - PIN_EDGE_BAND_X
        ? -50 - ((u - (1 - PIN_EDGE_BAND_X)) / PIN_EDGE_BAND_X) * 50
        : -50;
  const ty =
    v < PIN_EDGE_BAND_Y
      ? -(v / PIN_EDGE_BAND_Y) * 50
      : v > 1 - PIN_EDGE_BAND_Y
        ? -50 - ((v - (1 - PIN_EDGE_BAND_Y)) / PIN_EDGE_BAND_Y) * 50
        : -50;

  return {
    left: `calc(${PIN_EDGE_PAD_PX}px + ${(u * 100).toFixed(2)}% - ${(u * 2 * PIN_EDGE_PAD_PX).toFixed(2)}px)`,
    top: `calc(${PIN_EDGE_PAD_PX}px + ${(v * 100).toFixed(2)}% - ${(v * 2 * PIN_EDGE_PAD_PX).toFixed(2)}px)`,
    transform: `translate(${tx.toFixed(2)}%, ${ty.toFixed(2)}%)`,
  };
}

const DIALOG_BUNDLE_CACHE = new Map<string, GeneratedChapterMapBundle>();

function getCachedDialogBundle(
  options: {
    chapterIndex: number;
    chapterTitle?: string;
    theme: ChapterMapThemeId;
    scaleMode: ChapterMapScaleMode;
    seed: string;
  },
  manifest: AtlasManifestLike,
): GeneratedChapterMapBundle {
  const key = `${options.chapterIndex}:${(options.chapterTitle ?? "").trim()}:${options.theme}:${options.scaleMode}:${options.seed}`;
  const hit = DIALOG_BUNDLE_CACHE.get(key);
  if (hit) {
    DIALOG_BUNDLE_CACHE.delete(key);
    DIALOG_BUNDLE_CACHE.set(key, hit);
    return hit;
  }
  const built = buildChapterMapBundle(options, manifest);
  DIALOG_BUNDLE_CACHE.set(key, built);
  while (DIALOG_BUNDLE_CACHE.size > 16) {
    const oldest = DIALOG_BUNDLE_CACHE.keys().next().value;
    if (oldest === undefined) break;
    DIALOG_BUNDLE_CACHE.delete(oldest);
  }
  return built;
}

export interface ChapterMapDialogProps {
  open: boolean;
  courseId: number;
  chapter: Chapter | null;
  classrooms?: Classroom[];
  defaultClassroomId?: number | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (detail: ChapterMapDetail) => void;
}

export function ChapterMapDialog({
  open,
  courseId,
  chapter,
  classrooms,
  defaultClassroomId,
  onOpenChange,
  onSaved,
}: ChapterMapDialogProps) {
  const [detail, setDetail] = useState<ChapterMapDetail | null>(null);
  const [draft, setDraft] = useState<ChapterMapConfig | null>(null);
  const [renderedSeed, setRenderedSeed] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [conflictError, setConflictError] = useState("");
  const [saving, setSaving] = useState(false);
  const [refreshingConflict, setRefreshingConflict] = useState(false);

  const [manifest, setManifest] = useState<AtlasManifestLike | null>(null);
  const [fixedPreview, setFixedPreview] = useState<FixedPreviewBundle | null>(null);
  const [assetError, setAssetError] = useState("");
  const [assetRetryKey, setAssetRetryKey] = useState(0);
  const [rendering, setRendering] = useState(false);

  const [timeOfDay, setTimeOfDay] = useState<"day" | "night">("day");
  const [showPins, setShowPins] = useState(true);
  const [enteringTown, setEnteringTown] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailReqSeqRef = useRef(0);

  const activeClassrooms = useMemo(
    () => (classrooms ?? []).filter((c) => c.status !== "archived" && c.status !== "deleted"),
    [classrooms],
  );
  const [selectedClassroomId, setSelectedClassroomId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    if (
      defaultClassroomId != null &&
      activeClassrooms.some((c) => c.id === defaultClassroomId)
    ) {
      setSelectedClassroomId(defaultClassroomId);
    } else {
      setSelectedClassroomId(activeClassrooms[0]?.id ?? null);
    }
  }, [open, defaultClassroomId, activeClassrooms]);

  const fetchDetail = useCallback(
    async (options?: { keepDraft?: boolean }) => {
      if (!chapter) return;
      const targetChapterId = chapter.id;
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;
      const seq = ++detailReqSeqRef.current;
      const isCurrent = () => !controller.signal.aborted && detailReqSeqRef.current === seq;
      const keepDraft = Boolean(options?.keepDraft);
      if (keepDraft) {
        setRefreshingConflict(true);
      } else {
        setLoading(true);
        setLoadError("");
        setSaveError("");
        setConflictError("");
      }
      try {
        const res = await api.get<ChapterMapDetail>(
          `/teacher/courses/${courseId}/chapters/${targetChapterId}/map`,
          controller.signal,
        );
        if (!isCurrent() || res.chapter_id !== targetChapterId) return;
        setDetail(res);
        setConflictError("");
        setSaveError("");
        if (!keepDraft) {
          if (res.map_mode === "procedural") {
            const nextDraft = res.map_config
              ? { ...res.map_config }
              : fallbackProceduralConfig(res.order_index);
            setDraft(nextDraft);
            setRenderedSeed(nextDraft.seed);
            setTimeOfDay(
              THEME_MAP[nextDraft.theme]?.defaultTime === "night" ? "night" : "day",
            );
          } else {
            setDraft(null);
            setRenderedSeed("");
            setTimeOfDay("day");
          }
        }
      } catch (cause) {
        if (!isCurrent() || isAbortError(cause)) return;
        if (keepDraft) {
          setSaveError(errorMessage(cause));
        } else {
          setLoadError(errorMessage(cause));
        }
      } finally {
        if (isCurrent()) {
          if (keepDraft) setRefreshingConflict(false);
          else setLoading(false);
        }
      }
    },
    [courseId, chapter],
  );

  useEffect(() => {
    if (!open || !chapter) {
      detailAbortRef.current?.abort();
      detailAbortRef.current = null;
      detailReqSeqRef.current += 1;
      setLoading(false);
      setRefreshingConflict(false);
      setDetail(null);
      setDraft(null);
      setRenderedSeed("");
      setLoadError("");
      setSaveError("");
      setConflictError("");
      return;
    }
    void fetchDetail();
    return () => {
      detailAbortRef.current?.abort();
    };
  }, [open, chapter, fetchDetail]);

  useEffect(() => {
    if (!draft) return;
    if (draft.seed === renderedSeed) return;
    const timer = window.setTimeout(() => setRenderedSeed(draft.seed), 80);
    return () => window.clearTimeout(timer);
  }, [draft, renderedSeed]);

  const isProcedural = detail?.map_mode === "procedural";
  const isFixedHub = detail?.map_mode === "fixed_hub";

  // Load preview atlas / fixed hub assets for canvas bird's-eye rendering
  useEffect(() => {
    if (!open || !detail) return;
    const controller = new AbortController();
    setAssetError("");
    if (detail.map_mode === "fixed_hub") {
      if (fixedPreview) return () => controller.abort();
      void Promise.all([
        loadFixedTownHubPreviewData(controller.signal),
        manifest ? Promise.resolve(manifest) : loadChapterAtlasManifest(controller.signal),
      ])
        .then(([fixedData, loadedManifest]) => {
          if (!controller.signal.aborted) {
            setFixedPreview({ ...fixedData, manifest: loadedManifest });
            setManifest(loadedManifest);
          }
        })
        .catch((cause) => {
          if (!controller.signal.aborted && !isAbortError(cause)) {
            setAssetError(errorMessage(cause));
          }
        });
    } else if (!manifest) {
      void loadChapterAtlasManifest(controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setManifest(data);
        })
        .catch((cause) => {
          if (!controller.signal.aborted && !isAbortError(cause)) {
            setAssetError(errorMessage(cause));
          }
        });
    }
    return () => controller.abort();
  }, [open, detail, fixedPreview, manifest, assetRetryKey]);

  const previewBundle = useMemo(() => {
    if (!detail || detail.map_mode !== "procedural" || !draft || !manifest) return null;
    const seed = (renderedSeed || draft.seed).trim() || "DEFAULT";
    try {
      return getCachedDialogBundle(
        {
          chapterIndex: Math.max(2, detail.order_index),
          chapterTitle: detail.title,
          theme: draft.theme,
          scaleMode: draft.scale_mode,
          seed,
        },
        manifest,
      );
    } catch {
      return null;
    }
  }, [detail, draft, renderedSeed, manifest]);

  const activeWidth = isFixedHub
    ? (fixedPreview?.townMeta.width ?? 56)
    : (previewBundle?.townMeta.width ?? detail?.map_compiled?.width ?? 58);
  const activeHeight = isFixedHub
    ? (fixedPreview?.townMeta.height ?? 44)
    : (previewBundle?.townMeta.height ?? detail?.map_compiled?.height ?? 44);

  // Render bird's-eye 2D canvas whenever bundle, fixed hub data, or day/night changes
  useEffect(() => {
    if (!open || !detail || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const controller = new AbortController();
    let active = true;

    const run = async () => {
      if (detail.map_mode === "fixed_hub") {
        if (!fixedPreview) return;
        setRendering(true);
        setAssetError("");
        try {
          await renderChapterMapPreview(canvas, {
            tiledMap: fixedPreview.tiledMap,
            townMeta: fixedPreview.townMeta,
            manifest: fixedPreview.manifest,
            bounds: {
              x: 0,
              y: 0,
              width: fixedPreview.townMeta.width,
              height: fixedPreview.townMeta.height,
            },
            timeOfDay,
            signal: controller.signal,
          });
        } catch (cause) {
          if (active && !controller.signal.aborted && !isAbortError(cause)) {
            setAssetError(errorMessage(cause));
          }
        } finally {
          if (active) setRendering(false);
        }
        return;
      }

      if (!previewBundle || !manifest) return;
      setRendering(true);
      setAssetError("");
      try {
        await renderChapterMapPreview(canvas, {
          tiledMap: previewBundle.tiledMap,
          townMeta: previewBundle.townMeta,
          manifest,
          bounds: {
            x: 0,
            y: 0,
            width: previewBundle.townMeta.width,
            height: previewBundle.townMeta.height,
          },
          timeOfDay,
          signal: controller.signal,
        });
      } catch (cause) {
        if (active && !controller.signal.aborted && !isAbortError(cause)) {
          setAssetError(errorMessage(cause));
        }
      } finally {
        if (active) setRendering(false);
      }
    };

    void run();
    return () => {
      active = false;
      controller.abort();
    };
  }, [open, detail, fixedPreview, previewBundle, manifest, timeOfDay, assetRetryKey]);

  const isDirty = useMemo(() => {
    if (!detail || detail.map_mode !== "procedural" || !draft) return false;
    return !configsEqual(draft, detail.map_config);
  }, [detail, draft]);

  const pins = useMemo(() => {
    if (!detail) return [];
    if (detail.map_mode === "fixed_hub") {
      return buildFixedHubPins(fixedPreview?.townMeta ?? null);
    }
    return buildPinsFromCompiled(previewBundle?.compiled ?? detail.map_compiled);
  }, [detail, fixedPreview, previewBundle]);

  const selectedThemeSpec = draft ? THEME_MAP[draft.theme] : null;
  const selectedScaleSpec = draft
    ? SCALE_MODES.find((item) => item.id === draft.scale_mode) ?? null
    : null;
  const resolvedScaleBucket = previewBundle?.townMeta.resolvedScaleBucket;

  function handleThemeChange(nextTheme: string) {
    const theme = nextTheme as ChapterMapThemeId;
    if (!THEME_MAP[theme]) return;
    setDraft((prev) => (prev ? { ...prev, theme } : prev));
    setTimeOfDay(THEME_MAP[theme].defaultTime === "night" ? "night" : "day");
    setSaveError("");
  }

  function handleScaleChange(nextScale: string) {
    const scale_mode = nextScale as ChapterMapScaleMode;
    setDraft((prev) => (prev ? { ...prev, scale_mode } : prev));
    setSaveError("");
  }

  function handleReroll() {
    if (!detail || !draft) return;
    const nextSeed = makeRandomChapterMapSeed(detail.order_index, draft.theme);
    setDraft((prev) => (prev ? { ...prev, seed: nextSeed } : prev));
    setRenderedSeed(nextSeed);
    setSaveError("");
  }

  function handleRestoreSaved() {
    if (!detail?.map_config) return;
    setDraft({ ...detail.map_config });
    setRenderedSeed(detail.map_config.seed);
    setTimeOfDay(
      THEME_MAP[detail.map_config.theme]?.defaultTime === "night" ? "night" : "day",
    );
    setSaveError("");
    setConflictError("");
  }

  async function handleCopySeed() {
    const value = draft?.seed.trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast.add({ title: "已复制随机种子", type: "success" });
    } catch {
      toast.add({ title: "复制失败，请手动选中种子复制", type: "warning" });
    }
  }

  async function handleApply() {
    if (
      !chapter ||
      !detail ||
      detail.chapter_id !== chapter.id ||
      detail.map_mode !== "procedural" ||
      !draft ||
      saving
    ) {
      return;
    }
    const targetChapterId = chapter.id;
    const seed = draft.seed.trim();
    if (!seed) {
      setSaveError("请填写随机种子后再应用。");
      return;
    }
    if (!manifest) {
      setSaveError("地图素材尚未加载完成，请稍候或重试加载。");
      return;
    }
    let applyBundle: GeneratedChapterMapBundle;
    try {
      applyBundle = getCachedDialogBundle(
        {
          chapterIndex: Math.max(2, detail.order_index),
          chapterTitle: detail.title,
          theme: draft.theme,
          scaleMode: draft.scale_mode,
          seed,
        },
        manifest,
      );
      setRenderedSeed(seed);
    } catch (cause) {
      setSaveError(errorMessage(cause) || "生成本章地图失败，请更换种子后重试。");
      return;
    }
    setSaving(true);
    setSaveError("");
    setConflictError("");
    try {
      const updated = await api.put<ChapterMapDetail>(
        `/teacher/courses/${courseId}/chapters/${targetChapterId}/map`,
        {
          map_config: {
            theme: draft.theme,
            scale_mode: draft.scale_mode,
            seed,
          },
          map_compiled: applyBundle.compiled,
          expected_revision: detail.map_revision,
        },
      );
      if (chapter.id !== targetChapterId) return;
      setDetail(updated);
      if (updated.map_config) {
        setDraft({ ...updated.map_config });
        setRenderedSeed(updated.map_config.seed);
      }
      toast.add({
        title: "已应用为本章地图",
        description:
          updated.active_student_count > 0
            ? `已通知更新，当前停留在本章室外的学生将自动定位至新中心广场。`
            : "学生进入本章后将体验到更新后的学镇风貌。",
        type: "success",
      });
      onSaved?.(updated);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setConflictError(
          errorMessage(cause) || "本章地图已被其他操作更新，请先刷新最新配置再应用。",
        );
      } else {
        setSaveError(errorMessage(cause));
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleEnterTown() {
    if (!detail || selectedClassroomId == null || enteringTown) return;
    setEnteringTown(true);
    try {
      await openTownPreview(selectedClassroomId, { chapterId: detail.chapter_id });
    } catch (cause) {
      toast.add({ title: errorMessage(cause), type: "error" });
    } finally {
      setEnteringTown(false);
    }
  }

  const entryEdge = previewBundle?.compiled.stage_points.entry.edge ?? detail?.map_compiled?.stage_points.entry.edge;
  const exitEdge = previewBundle?.compiled.stage_points.exit.edge ?? detail?.map_compiled?.stage_points.exit.edge;
  const cottageCount = Array.isArray(previewBundle?.townMeta.buildings)
    ? (previewBundle.townMeta.buildings as Array<{ core?: boolean }>).filter((b) => !b.core).length
    : null;
  const bridgeCount = Array.isArray(previewBundle?.townMeta.bridges)
    ? previewBundle.townMeta.bridges.length
    : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[90vh] overflow-y-auto sm:max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <MapIcon size={18} className="text-muted-foreground" aria-hidden="true" />
            <span>
              章节地图设置
              {chapter
                ? ` · ${formatChapterLabel(detail?.title ?? chapter.title, detail?.order_index ?? chapter.order_index)}`
                : ""}
            </span>
          </DialogTitle>
          <DialogDescription>
            {isFixedHub
              ? "课程首章使用经典青松学镇布局，保障首次进入的教学引导一致。"
              : "调整主题、规模或随机种子仅在本地即时预览；点击「应用为本章地图」后才会正式保存并对学生生效。"}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(280px,1fr)]" aria-busy="true">
            <Skeleton className="aspect-[58/44] w-full rounded-lg" />
            <div className="space-y-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          </div>
        ) : loadError ? (
          <div className="space-y-3 py-4">
            <ErrorNotice message={loadError} />
            <Button type="button" variant="outline" size="sm" onClick={() => void fetchDetail()}>
              <RefreshCw /> 重新加载
            </Button>
          </div>
        ) : detail ? (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(290px,1fr)]">
            {/* Left column: 2D canvas bird's-eye preview */}
            <div className="flex min-w-0 flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="tabular-nums">
                    {activeWidth} × {activeHeight} 格
                  </Badge>
                  {isFixedHub ? (
                    <Badge variant="secondary">经典固定主镇</Badge>
                  ) : isDirty ? (
                    <Badge
                      variant="outline"
                      className="border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600/70 dark:bg-amber-950/40 dark:text-amber-200"
                    >
                      预览草稿 · 未应用
                    </Badge>
                  ) : (
                    <Badge variant="secondary">当前已应用 · v{detail.map_revision}</Badge>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant={showPins ? "secondary" : "outline"}
                    aria-pressed={showPins}
                    onClick={() => setShowPins((v) => !v)}
                  >
                    <MapPin /> 地标标注
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label={timeOfDay === "day" ? "切换夜晚预览" : "切换白天预览"}
                    onClick={() => setTimeOfDay((v) => (v === "day" ? "night" : "day"))}
                  >
                    {timeOfDay === "day" ? <Moon /> : <Sun />}
                    {timeOfDay === "day" ? "夜晚" : "白天"}
                  </Button>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-lg border bg-muted/40">
                <div
                  className="relative w-full"
                  style={{ aspectRatio: `${activeWidth} / ${activeHeight}` }}
                >
                  <canvas
                    ref={canvasRef}
                    width={activeWidth * 16}
                    height={activeHeight * 16}
                    aria-label="章节地图鸟瞰预览"
                    role="img"
                    className="block h-full w-full [image-rendering:pixelated]"
                  />
                  {showPins &&
                    pins.map((pin) => (
                      <span
                        key={pin.id}
                        data-pin-id={pin.id}
                        className={`pointer-events-none absolute max-w-[calc(100%-16px)] truncate whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium shadow-sm ring-1 ${
                          pin.tone === "shrine"
                            ? "bg-teal-950/90 text-teal-100 ring-teal-400/60"
                            : pin.tone === "gate"
                              ? "bg-amber-950/90 text-amber-100 ring-amber-400/60"
                              : "bg-slate-950/85 text-white ring-white/25"
                        }`}
                        style={computeLandmarkPinStyle(pin, activeWidth, activeHeight)}
                      >
                        {pin.label}
                      </span>
                    ))}
                  {rendering && (
                    <div
                      role="status"
                      className="absolute right-2 bottom-2 flex items-center gap-1.5 rounded-md bg-background/90 px-2 py-1 text-xs text-muted-foreground shadow-sm ring-1 ring-border"
                    >
                      <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" />
                      正在渲染预览…
                    </div>
                  )}
                  {assetError && (
                    <div
                      role="alert"
                      className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/85 p-4 text-center text-xs text-muted-foreground"
                    >
                      <p>预览图集加载失败：{assetError}</p>
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          clearChapterPreviewCache();
                          setAssetRetryKey((n) => n + 1);
                        }}
                      >
                        <RefreshCw /> 重试加载
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>核心场馆：4 座齐备</span>
                {isProcedural && cottageCount !== null && <span>特色民居：{cottageCount} 座</span>}
                {isProcedural && bridgeCount !== null && <span>桥梁：{bridgeCount} 座</span>}
                {isProcedural && entryEdge && <span>入口：{EDGE_LABELS[entryEdge]}</span>}
                {isProcedural && exitEdge && <span>出口：{EDGE_LABELS[exitEdge]}</span>}
                {isFixedHub && <span>入口：南门 · 出口：东门</span>}
              </div>
            </div>

            {/* Right column: Controls (procedural) or locked explanation (fixed_hub) */}
            <div className="flex min-w-0 flex-col gap-4">
              {isFixedHub ? (
                <div className="space-y-3 rounded-lg border bg-muted/25 p-4">
                  <Badge variant="secondary" className="gap-1">
                    <Lock size={12} aria-hidden="true" />
                    课程首章固定主镇
                  </Badge>
                  <p className="text-sm leading-relaxed text-foreground">
                    第 1 章固定采用经典「青松学镇」主镇布局，确保新同学首次进入时的主线引导与地标方位稳定一致。
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    从第 2 章起，每个章节均可独立切换风貌主题、调整小镇规模并重新生成专属布局。
                  </p>
                  <dl className="grid grid-cols-2 gap-2 border-t pt-3 text-xs">
                    <div>
                      <dt className="text-muted-foreground">地图模式</dt>
                      <dd className="mt-0.5 font-medium text-foreground">固定主镇</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">地图尺寸</dt>
                      <dd className="mt-0.5 font-medium tabular-nums text-foreground">56 × 44 格</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">核心教学场馆</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        镇长考场、小镇图书馆、练习屋、编程实验室
                      </dd>
                    </div>
                  </dl>
                </div>
              ) : (
                draft && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="chapter-map-theme">风貌主题</Label>
                      <SelectField
                        id="chapter-map-theme"
                        aria-label="风貌主题"
                        className="w-full"
                        value={draft.theme}
                        disabled={saving}
                        onValueChange={handleThemeChange}
                      >
                        {THEME_LIST.map((theme) => (
                          <option key={theme.id} value={theme.id}>
                            {theme.name}
                          </option>
                        ))}
                      </SelectField>
                      {selectedThemeSpec && (
                        <p className="text-xs text-muted-foreground">{selectedThemeSpec.subtitle}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="chapter-map-scale">小镇规模</Label>
                      <SelectField
                        id="chapter-map-scale"
                        aria-label="小镇规模"
                        className="w-full"
                        value={draft.scale_mode}
                        disabled={saving}
                        onValueChange={handleScaleChange}
                      >
                        {SCALE_MODES.map((mode) => (
                          <option key={mode.id} value={mode.id}>
                            {mode.label}
                          </option>
                        ))}
                      </SelectField>
                      <p className="text-xs text-muted-foreground">
                        {selectedScaleSpec?.desc}
                        {draft.scale_mode === "auto" && resolvedScaleBucket
                          ? `（当前自动匹配：${SCALE_BUCKET_LABELS[resolvedScaleBucket] ?? resolvedScaleBucket}）`
                          : ""}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="chapter-map-seed">随机种子</Label>
                      <div className="flex items-center gap-1.5">
                        <Input
                          id="chapter-map-seed"
                          aria-label="随机种子"
                          value={draft.seed}
                          maxLength={64}
                          disabled={saving}
                          onChange={(e) => {
                            const nextSeed = e.target.value;
                            setDraft((prev) => (prev ? { ...prev, seed: nextSeed } : prev));
                            setSaveError("");
                          }}
                          className="font-mono text-xs"
                          placeholder="输入或随机生成种子"
                        />
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="outline"
                          aria-label="复制随机种子"
                          title="复制随机种子"
                          disabled={!draft.seed.trim()}
                          onClick={() => void handleCopySeed()}
                        >
                          <Copy />
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={saving}
                          onClick={handleReroll}
                        >
                          <Dices /> 重新随机生成
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={saving || !isDirty || !detail.map_config}
                          onClick={handleRestoreSaved}
                        >
                          <RotateCcw /> 恢复已保存配置
                        </Button>
                      </div>
                    </div>

                    {(detail.open_classroom_count > 0 || detail.active_student_count > 0) && (
                      <div
                        role="note"
                        className="flex items-start gap-2 rounded-md border border-amber-300/80 bg-amber-50/70 px-3 py-2.5 text-xs leading-relaxed text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
                      >
                        <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <p>
                          当前有 <strong>{detail.open_classroom_count}</strong> 个班级已开放本章
                          {detail.active_student_count > 0
                            ? `，约 ${detail.active_student_count} 名学生正停留在本章`
                            : ""}
                          。应用新地图后，室外学生将自动定位到新中心广场，室内阅读、练习与测验进度不受影响。
                        </p>
                      </div>
                    )}

                    {conflictError && (
                      <div
                        role="alert"
                        className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
                      >
                        <p>{conflictError}</p>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={refreshingConflict}
                          onClick={() => void fetchDetail({ keepDraft: true })}
                        >
                          {refreshingConflict ? (
                            <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                          ) : (
                            <RefreshCw />
                          )}
                          刷新最新配置
                        </Button>
                      </div>
                    )}

                    <ErrorNotice message={saveError} />
                  </>
                )
              )}
            </div>
          </div>
        ) : null}

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {detail && activeClassrooms.length > 0 && selectedClassroomId != null && (
              <>
                {activeClassrooms.length > 1 && (
                  <SelectField
                    aria-label="选择体验班级"
                    className="h-8 w-36 text-xs"
                    value={String(selectedClassroomId)}
                    disabled={enteringTown || saving}
                    onValueChange={(val) => setSelectedClassroomId(Number(val))}
                  >
                    {activeClassrooms.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </SelectField>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={enteringTown || saving}
                  aria-busy={enteringTown}
                  title={isDirty ? "实机体验将进入当前已应用的地图；如需体验新草稿请先点击应用" : undefined}
                  onClick={() => void handleEnterTown()}
                >
                  {enteringTown ? "正在进入本章…" : "进入本章实机体验"}
                  {enteringTown ? (
                    <LoaderCircle
                      data-icon="inline-end"
                      className="animate-spin motion-reduce:animate-none"
                    />
                  ) : (
                    <ExternalLink data-icon="inline-end" />
                  )}
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {isFixedHub ? "关闭" : "取消"}
            </Button>
            {isProcedural && (
              <Button
                type="button"
                disabled={saving || !isDirty || !draft?.seed.trim() || !previewBundle}
                aria-busy={saving}
                onClick={() => void handleApply()}
              >
                {saving && (
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                )}
                {saving ? "正在应用…" : "应用为本章地图"}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
