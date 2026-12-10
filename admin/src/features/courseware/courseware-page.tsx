import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { BookOpen, Eye, Headphones, HelpCircle, Link2, ListTodo, Map as MapIcon, PanelLeftOpen, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { Empty, ErrorNotice } from "@/components/common";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { SelectField } from "@/components/select-field";
import { DeleteSelection, useTableDelete } from "@/components/table-delete";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CurriculumDialog } from "@/features/content-workspace/curriculum-dialog";
import { useTaskCommands } from "@/features/content-workspace/task-queue";
import type { TaskSnapshot } from "@/features/content-workspace/task-presentation";
import { formatChapterLabel } from "@/features/chapter-studio/chapter-title";
import {
  hasActiveCourseGraphTasks,
  useGraphData,
} from "@/features/content-workspace/use-graph-data";
import { MaterialDialog } from "@/features/materials/editor-dialog";
import { MaterialViewer } from "@/features/materials/material-viewer";
import { NarrationPlayer } from "@/features/materials/narration/player";
import type { MaterialPreview } from "@/features/materials/types";
import { useMaterialEditor } from "@/features/materials/use-editor";
import { api, errorMessage, scoped } from "@/lib/api";
import { courseStudioApi, useCourseStudioJobs, type KnowledgeOverview, type CourseStudioJob } from "@/lib/course-studio-api";
import { materialKindLabel } from "@/lib/material-kind";
import type { Chapter, Classroom, Course, Material } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import { ChapterMapDialog, chapterMapSummaryLabel } from "./chapter-map-dialog";
import { ChapterTree } from "./chapter-tree";
import { CoursewareTourDialog, type CoursewareTourTarget } from "./courseware-tour";
import { DropImportOverlay, filterUploadableCourseFiles, uploadMaterialsBatch } from "./drop-import-overlay";
import { MaterialTasksDialog } from "./material-tasks-dialog";
import { MaterialWorkspace } from "./material-workspace";

type MaterialsPayload = Material[] | { items: Material[]; total: number; page: number };

function AttachMaterial({ chapter, materials, onClose, onAttached }: {
  chapter: Chapter; materials: Material[]; onClose: () => void; onAttached: () => void;
}) {
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choices = materials.filter(material => !material.chapter_ids.includes(chapter.id));
  async function attach(event: FormEvent) {
    event.preventDefault();
    if (!choice || busy) return;
    setBusy(true);
    setError("");
    const targetMaterial = choices.find((m) => String(m.id) === choice);
    const taskRole =
      targetMaterial && ["pdf", "presentation"].includes(targetMaterial.kind)
        ? "optional"
        : "reference";
    try {
      await api.put(`/teacher/chapters/${chapter.id}/material-tasks/${choice}`, {
        task_role: taskRole, rule: {}, order_index: materials.length + 1,
      });
      onAttached();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader>
        <DialogTitle>关联已有资料</DialogTitle>
        <DialogDescription>{chapter.title}</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={attach}>
        <ErrorNotice message={error} />
        {choices.length ? <SelectField aria-label="选择课程资料" value={choice} onValueChange={setChoice} disabled={busy}>
          <option value="">选择课程资料</option>
          {choices.map(material => <option key={material.id} value={material.id}>{material.title}</option>)}
        </SelectField> : <p className="hint">没有可关联的资料。</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button type="submit" disabled={!choice || busy}><Link2 />关联资料</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function parseCoursewareRouteParams(search: string): {
  materialId: number | null;
  pageNo: number | null;
  tab: CoursewareTourTarget | null;
} {
  const params = new URLSearchParams(search);
  const rawMaterial = Number(params.get("material"));
  const rawPage = Number(params.get("page"));
  const rawTab = params.get("tab");
  const tab: CoursewareTourTarget | null =
    rawTab === "source" || rawTab === "script" || rawTab === "voice" || rawTab === "inserted"
      ? rawTab
      : null;
  return {
    materialId: Number.isSafeInteger(rawMaterial) && rawMaterial > 0 ? rawMaterial : null,
    pageNo: Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : null,
    tab,
  };
}

export function CoursewarePage({
  courseId,
  routeSearch,
  classrooms,
  defaultClassroomId,
  onOpenVideo,
}: {
  courseId: number;
  routeSearch?: string;
  classrooms?: Classroom[];
  defaultClassroomId?: number | null;
  onOpenVideo?: (materialId: number) => void;
}) {
  return (
    <CoursewareInner
      key={courseId}
      courseId={courseId}
      routeSearch={routeSearch}
      classrooms={classrooms}
      defaultClassroomId={defaultClassroomId}
      onOpenVideo={onOpenVideo}
    />
  );
}

function CoursewareInner({
  courseId,
  routeSearch,
  classrooms,
  defaultClassroomId,
  onOpenVideo,
}: {
  courseId: number;
  routeSearch?: string;
  classrooms?: Classroom[];
  defaultClassroomId?: number | null;
  onOpenVideo?: (materialId: number) => void;
}) {
  const course = useResource<Course>(scoped("/teacher/catalog?view=chapters", courseId));
  const matResource = useResource<MaterialsPayload>(scoped("/teacher/materials", courseId));
  const knowledge = useResource<KnowledgeOverview>(`/teacher/courses/${courseId}/course-studio/knowledge`);
  const reloadMatResource = matResource.reload;
  const reloadKnowledge = knowledge.reload;
  const [taskRev, setTaskRev] = useState(0);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [extractBusy, setExtractBusy] = useState(false);
  const taskList = useGraphData<TaskSnapshot[]>(
    scoped("/teacher/course-graph/tasks", courseId),
    taskRev,
    4000,
    { shouldPoll: hasActiveCourseGraphTasks },
  );
  const refreshTasks = useCallback(() => setTaskRev((n) => n + 1), []);
  const taskCommands = useTaskCommands(courseId, refreshTasks);
  const handleCourseStudioJobDone = useCallback(
    (job: CourseStudioJob) => {
      if (job.kind === "knowledge_extract") {
        reloadKnowledge();
        const created = typeof job.result?.created === "number" ? job.result.created : null;
        const updated = typeof job.result?.updated === "number" ? job.result.updated : 0;
        toast.add({
          title:
            created !== null
              ? `课件知识点已更新（新增 ${created} 个${updated > 0 ? `，更新 ${updated} 个` : ""}）`
              : "课件知识点抽取完成",
          type: "success",
        });
      }
    },
    [reloadKnowledge],
  );
  const handleCourseStudioJobFailed = useCallback((job: CourseStudioJob) => {
    if (job.kind === "knowledge_extract" && job.status !== "cancelled") {
      toast.add({
        title: "课件知识点抽取失败",
        description: job.error || "请检查 AI 模型配置后重试",
        type: "error",
      });
    }
  }, []);
  const studioJobs = useCourseStudioJobs(courseId, handleCourseStudioJobDone, handleCourseStudioJobFailed);
  const [query, setQuery] = useState("");
  const [selectedChapterId, setSelectedChapterId] = useState<number | null>(null);
  const [selectedMaterialId, setSelectedMaterialId] = useState<number | null>(null);
  const [attachChapter, setAttachChapter] = useState<Chapter | null>(null);
  const [mapChapter, setMapChapter] = useState<Chapter | null>(null);
  const [chapterDialog, setChapterDialog] = useState<{ open: boolean; editing: Chapter | null }>({
    open: false,
    editing: null,
  });
  const [previewData, setPreviewData] = useState<MaterialPreview | null>(null);
  const [listening, setListening] = useState<{
    material: Material;
    initialPage?: number | null;
  } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchSkipped, setBatchSkipped] = useState<{ filename: string; reason: string }[]>([]);
  const [treeOpen, setTreeOpen] = useState(true);
  const [tourOpen, setTourOpen] = useState(false);
  const [requestedTab, setRequestedTab] = useState<{ tab: CoursewareTourTarget; seq: number } | null>(null);
  const [requestedPage, setRequestedPage] = useState<{ pageNo: number; seq: number } | null>(null);
  const [missingMaterialNotice, setMissingMaterialNotice] = useState<{
    materialId: number;
    pageNo: number | null;
  } | null>(null);
  const [urlSearch, setUrlSearch] = useState(() => routeSearch ?? location.search);
  const appliedDeepLinkRef = useRef<string | null>(null);
  const cancelledPreviewForLinkRef = useRef<string | null>(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    if (routeSearch !== undefined) {
      setUrlSearch(routeSearch);
    }
  }, [routeSearch]);

  useEffect(() => {
    const onPopState = () => {
      appliedDeepLinkRef.current = null;
      cancelledPreviewForLinkRef.current = null;
      setUrlSearch(location.search);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  function toggleTree(next?: boolean) {
    setTreeOpen((prev) => (next === undefined ? !prev : next));
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.key !== "[") return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
          Boolean(target.closest("[role='dialog']")))
      ) {
        return;
      }
      event.preventDefault();
      toggleTree();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const materials: Material[] = useMemo(
    () =>
      Array.isArray(effectiveMaterialsPayload)
        ? effectiveMaterialsPayload
        : (effectiveMaterialsPayload?.items ?? []),
    [effectiveMaterialsPayload],
  );
  const chapters = course.data?.chapters ?? [];

  const reloadMaterials = useCallback(() => {
    materialsReloadGenRef.current += 1;
    setPolledMaterialsSnapshot(null);
    reloadMatResource();
  }, [reloadMatResource]);

  function reloadAll() {
    course.reload();
    reloadMaterials();
    knowledge.reload();
  }

  const editor = useMaterialEditor(courseId, reloadAll);
  const chapterDelete = useTableDelete<Chapter>(
    (ch) => scoped(`/teacher/chapters/${ch.id}`, courseId),
    () => {
      setSelectedChapterId(null);
      setSelectedMaterialId(null);
      reloadAll();
    },
    { courseId, kind: () => "chapter" },
  );
  const deletingMaterialIds = useRef<Set<number>>(new Set());
  const materialDelete = useTableDelete<Material>(
    (m) => scoped(`/teacher/materials/${m.id}`, courseId),
    () => {
      setSelectedMaterialId((curr) => (curr !== null && deletingMaterialIds.current.has(curr) ? null : curr));
      deletingMaterialIds.current.clear();
      reloadAll();
    },
    { courseId, kind: () => "material" },
  );
  function askDeleteMaterial(m: Material) {
    deletingMaterialIds.current = new Set([m.id]);
    materialDelete.ask([m]);
  }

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

  const activeMaterial = materials.find((m) => m.id === selectedMaterialId) ?? null;
  const activeChapterId = selectedChapterId ?? chapters[0]?.id ?? null;
  const activeChapter = chapters.find((c) => c.id === activeChapterId) ?? null;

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
    if (finishedAny) {
      reloadKnowledge();
    }
  }, [taskJobs, reloadKnowledge]);
  const knowledgeChapters = useMemo(
    () => (Array.isArray(knowledge.data?.chapters) ? knowledge.data.chapters : []),
    [knowledge.data],
  );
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
  const chapterPoints = useMemo(() => {
    if (!activeMaterial) return [];
    return knowledgeChapters
      .filter((ch) => activeMaterial.chapter_ids.includes(ch.id))
      .flatMap((ch) => ch.points ?? []);
  }, [activeMaterial, knowledgeChapters]);
  const extractingKnowledge =
    extractBusy ||
    studioJobs.jobs.some(
      (j) => j.kind === "knowledge_extract" && (j.status === "queued" || j.status === "running"),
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
      toast.add({ title: `已提交「${mat.title}」知识点抽取，完成后自动刷新`, type: "success" });
      studioJobs.refresh();
    } catch (e) {
      toast.add({ title: errorMessage(e), type: "error" });
    } finally {
      setExtractBusy(false);
    }
  }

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
    } catch (e) {
      if (
        controller.signal.aborted ||
        previewSeqRef.current !== seq ||
        (typeof e === "object" &&
          e !== null &&
          "name" in e &&
          (e as { name?: unknown }).name === "AbortError")
      ) {
        return;
      }
      setPreviewError(errorMessage(e));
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
    } catch (e) {
      setPreviewError(errorMessage(e));
    } finally {
      setPreviewBusy(false);
    }
  }

  const consumeRequestedTab = useCallback((seq: number) => {
    setRequestedTab((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  const consumeRequestedPage = useCallback((seq: number) => {
    setRequestedPage((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  const clearDeepLinkLocation = useCallback(() => {
    setMissingMaterialNotice(null);
    setRequestedPage(null);
    const url = new URL(location.href);
    url.searchParams.delete("material");
    url.searchParams.delete("page");
    const nextSearch = url.search;
    history.replaceState(history.state, "", `${url.pathname}${nextSearch}`);
    appliedDeepLinkRef.current = null;
    cancelledPreviewForLinkRef.current = null;
    setUrlSearch(nextSearch);
  }, []);

  useEffect(() => {
    const { materialId, pageNo, tab } = parseCoursewareRouteParams(urlSearch);
    if (!materialId) {
      appliedDeepLinkRef.current = null;
      cancelledPreviewForLinkRef.current = null;
      setMissingMaterialNotice(null);
      return;
    }
    const linkKey = `${courseId}:${materialId}:${pageNo ?? ""}:${tab ?? ""}:${urlSearch}`;
    if (appliedDeepLinkRef.current === linkKey) return;
    if (cancelledPreviewForLinkRef.current !== linkKey) {
      cancelledPreviewForLinkRef.current = linkKey;
      cancelPreviewRequest();
    }
    if (matResource.loading || matResource.data === null || matResource.error) return;
    const target = materials.find((m) => m.id === materialId);
    if (!target) {
      appliedDeepLinkRef.current = linkKey;
      cancelPreviewRequest();
      setSelectedMaterialId(null);
      setRequestedPage(null);
      toggleTree(true);
      setMissingMaterialNotice({ materialId, pageNo });
      return;
    }
    appliedDeepLinkRef.current = linkKey;
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    if (tab && ["pdf", "presentation"].includes(target.kind)) {
      setRequestedTab((prev) => ({ tab, seq: (prev?.seq ?? 0) + 1 }));
    } else {
      setRequestedTab(null);
    }
    setSelectedMaterialId(target.id);
    if (target.chapter_ids[0] !== undefined) {
      setSelectedChapterId(target.chapter_ids[0]);
    }
    if (["pdf", "presentation"].includes(target.kind)) {
      toggleTree(false);
      reloadKnowledge();
    }
    if (pageNo !== null) {
      setRequestedPage((prev) => ({ pageNo, seq: (prev?.seq ?? 0) + 1 }));
    }
  }, [courseId, urlSearch, materials, matResource.loading, matResource.data, matResource.error, reloadKnowledge, cancelPreviewRequest]);

  function openMaterial(mat: Material, cid?: number | null, preserveIntent = false) {
    cancelPreviewRequest();
    setMissingMaterialNotice(null);
    if (!preserveIntent) {
      setRequestedTab(null);
      setRequestedPage(null);
    }
    setSelectedMaterialId(mat.id);
    if (cid !== undefined && cid !== null) setSelectedChapterId(cid);
    if (["pdf", "presentation"].includes(mat.kind)) {
      toggleTree(false);
      knowledge.reload();
    }
  }

  function openUpload(chapterId?: number) {
    editor.edit(null);
    if (chapterId) editor.setChapterIds([chapterId]);
  }

  function hasDraggedFiles(e: DragEvent) {
    return Array.from(e.dataTransfer?.types ?? []).includes("Files");
  }

  async function handleDroppedFiles(files: File[]) {
    if (files.length === 0 || batchBusy || editor.open) return;
    const { allowed } = filterUploadableCourseFiles(files);
    if (allowed.length === 0) return;
    setBatchBusy(true);
    setPreviewError("");
    setBatchSkipped([]);
    try {
      const hasDeck = allowed.some((f) => /\.(ppt|pptx|pdf)$/i.test(f.name));
      const targetIds = hasDeck ? [] : activeChapter ? [activeChapter.id] : [];
      const res = await uploadMaterialsBatch(courseId, allowed, targetIds);
      const chapterCount = res.created_chapters?.length ?? 0;
      const chapterNote = chapterCount > 0 ? `，自动新建 ${chapterCount} 个章节` : "";
      const skippedNote = res.skipped.length > 0 ? `（跳过 ${res.skipped.length} 项）` : "";
      toast.add({ title: `已导入 ${res.created.length} 份资料${chapterNote}${skippedNote}`, type: "success" });
      if (res.skipped.length > 0) setBatchSkipped(res.skipped);
      reloadAll();
    } catch (e) {
      const msg = errorMessage(e);
      setPreviewError(msg);
      toast.add({ title: msg, type: "error" });
    } finally {
      setBatchBusy(false);
    }
  }

  const chapterMaterials = activeChapter ? materials.filter((m) => m.chapter_ids.includes(activeChapter.id)) : [];
  const dropTargetLabel = activeChapter
    ? `PPT / PDF 自动按名称新建章节；其他资料归入「${formatChapterLabel(activeChapter.title, activeChapter.order_index, " · ")}」`
    : "PPT / PDF 自动按名称新建章节；其他资料进入未归类";

  function handleChapterTourNavigate(target: CoursewareTourTarget) {
    const candidate =
      chapterMaterials.find((m) => ["pdf", "presentation"].includes(m.kind) && m.status === "ready") ??
      materials.find((m) => ["pdf", "presentation"].includes(m.kind) && m.status === "ready") ??
      null;
    if (!candidate) {
      toast.add({
        title: "当前还没有已就绪的 PDF / PPT 课件",
        description: "请先上传或拖入课件文件，解析完成后即可体验该步骤。",
        type: "info",
      });
      return;
    }
    setRequestedTab((prev) => ({ tab: target, seq: (prev?.seq ?? 0) + 1 }));
    openMaterial(candidate, candidate.chapter_ids[0] ?? activeChapterId, true);
  }

  return (
    <div
      className="flex flex-1 min-h-0 flex-col gap-3 lg:h-full lg:overflow-hidden"
      onDragEnter={(e) => {
        if (editor.open || !hasDraggedFiles(e)) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(e) => {
        if (editor.open || !hasDraggedFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (editor.open || !hasDraggedFiles(e)) return;
        e.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={(e) => {
        if (editor.open || !hasDraggedFiles(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragActive(false);
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length > 0) void handleDroppedFiles(dropped);
      }}
    >
      <DropImportOverlay visible={dragActive} targetLabel={dropTargetLabel} />

      <ErrorNotice message={course.error || matResource.error || previewError || (!editor.open ? editor.error : "")} />
      {missingMaterialNotice && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50/80 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <span>
            目标课件（#{missingMaterialNotice.materialId}
            {missingMaterialNotice.pageNo ? ` · 第 ${missingMaterialNotice.pageNo} 页` : ""}
            ）已移除或不可用，无法直接定位。
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => history.back()}>
              返回
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={clearDeepLinkLocation}>
              清除定位
            </Button>
          </div>
        </div>
      )}
      {batchBusy && (
        <p role="status" className="shrink-0 rounded-md border bg-muted/30 px-4 py-2 text-sm">
          正在批量导入资料并解析文件，请稍候…
        </p>
      )}
      {batchSkipped.length > 0 && (
        <div role="status" className="shrink-0 rounded-md border bg-muted/30 px-4 py-2.5 text-xs space-y-1">
          <div className="flex items-center justify-between gap-2 font-medium text-sm">
            <span>以下 {batchSkipped.length} 个文件未导入（已自动跳过）</span>
            <Button size="icon-xs" variant="ghost" aria-label="关闭跳过提示" onClick={() => setBatchSkipped([])}>
              <X />
            </Button>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-muted-foreground">
            {batchSkipped.map((item, i) => (
              <li key={`${item.filename}-${i}`}>
                {item.filename}：{item.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      <DeleteSelection actions={chapterDelete} />
      <DeleteSelection actions={materialDelete} />

      {course.loading && matResource.loading ? (
        <WorkspaceSkeleton />
      ) : chapters.length === 0 && materials.length === 0 ? (
        <div className="surface p-8 text-center">
          <Empty
            title="当前课程还没有章节或课件"
            description="可直接将一个或多个 PDF / PPTX / MD / MP4 课件拖入本页面批量导入。"
          />
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={() => setChapterDialog({ open: true, editing: null })}>
              <Plus /> 创建第一章
            </Button>
            <Button variant="outline" onClick={() => openUpload()}>
              <Upload /> 上传资料
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
          <div
            aria-hidden={!treeOpen || undefined}
            inert={!treeOpen || undefined}
            className={`flex shrink-0 flex-col transition-[width,opacity,max-height,margin] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:h-full lg:min-h-0 lg:overflow-hidden ${
              treeOpen
                ? "mb-3 max-h-[60vh] opacity-100 lg:mb-0 lg:mr-3 lg:max-h-none lg:w-60"
                : "pointer-events-none mb-0 max-h-0 overflow-hidden opacity-0 lg:mr-0 lg:w-0"
            }`}
          >
            <ChapterTree
              chapters={chapters}
              materials={materials}
              query={query}
              onQueryChange={setQuery}
              selectedChapterId={activeMaterial ? null : activeChapterId}
              selectedMaterialId={activeMaterial?.id ?? null}
              onSelectChapter={(cid) => {
                cancelPreviewRequest();
                setMissingMaterialNotice(null);
                setRequestedTab(null);
                setSelectedChapterId(cid);
                setSelectedMaterialId(null);
              }}
              onSelectMaterial={(mat, cid) => openMaterial(mat, cid)}
              onAddChapter={() => setChapterDialog({ open: true, editing: null })}
              onEditChapter={(ch) => setChapterDialog({ open: true, editing: ch })}
              onOpenChapterMap={setMapChapter}
              onDeleteChapter={(ch) => chapterDelete.ask([ch])}
              onUploadMaterial={openUpload}
              onEditMaterial={editor.edit}
              onDeleteMaterial={askDeleteMaterial}
              onPreviewMaterial={(mat) => void previewMaterial(mat)}
              onListenMaterial={(mat) => setListening({ material: mat, initialPage: null })}
              onExtractKnowledge={(mat) => void extractMaterialKnowledge(mat)}
              onRetryMaterial={(mat) => void retryMaterial(mat)}
              onCollapse={() => toggleTree(false)}
            />
          </div>

          {activeMaterial ? (
            <MaterialWorkspace
              key={activeMaterial.id}
              courseId={courseId}
              material={activeMaterial}
              chapters={chapters}
              materialPoints={materialPoints}
              chapterPoints={chapterPoints}
              extractingKnowledge={extractingKnowledge}
              taskCount={taskJobs.length}
              busy={previewBusy}
              treeOpen={treeOpen}
              requestedTab={requestedTab}
              onConsumeIntent={consumeRequestedTab}
              requestedPage={requestedPage}
              onConsumePageIntent={consumeRequestedPage}
              onToggleTree={() => toggleTree()}
              onOpenTasks={() => {
                refreshTasks();
                setTasksOpen(true);
              }}
              onExtractKnowledge={() => void extractMaterialKnowledge(activeMaterial)}
              onKnowledgeUpdated={knowledge.reload}
              taskRevision={taskRev}
              onPreview={previewMaterial}
              onListen={(mat, pageNo) => setListening({ material: mat, initialPage: pageNo ?? null })}
              onOpenVideo={onOpenVideo}
              onEdit={editor.edit}
              onDelete={askDeleteMaterial}
              onRetry={(m) => void retryMaterial(m)}
            />
          ) : activeChapter ? (
            <section key={activeChapter.id} className="page-enter flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5" aria-label={activeChapter.title}>
              <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div className="flex items-center gap-2">
                  {!treeOpen && (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      aria-label="展开章节目录"
                      onClick={() => toggleTree(true)}
                    >
                      <PanelLeftOpen /> 展开目录
                    </Button>
                  )}
                  <BookOpen size={18} />
                  <h2 className="text-lg font-semibold">
                    {formatChapterLabel(activeChapter.title, activeChapter.order_index, " · ")}
                  </h2>
                  <Badge variant="secondary">{chapterMaterials.length} 份资料</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={taskJobs.length > 0 ? "secondary" : "outline"}
                    onClick={() => {
                      refreshTasks();
                      setTasksOpen(true);
                    }}
                  >
                    <ListTodo /> 制作任务{taskJobs.length > 0 ? ` ${taskJobs.length}` : ""}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setChapterDialog({ open: true, editing: activeChapter })}>
                    <Pencil /> 编辑章节
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setMapChapter(activeChapter)}>
                    <MapIcon /> 章节地图 · {chapterMapSummaryLabel(activeChapter)}
                  </Button>
                  <ButtonLink size="sm" variant="outline" href={`/teacher/activities?course=${courseId}&chapter=${activeChapter.id}`}>管理本章学习任务</ButtonLink>
                  <Button size="sm" variant="outline" onClick={() => setAttachChapter(activeChapter)}><Link2 />关联已有资料</Button>
                  <Button size="sm" onClick={() => openUpload(activeChapter.id)}>
                    <Upload /> 上传资料到此章
                  </Button>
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
              </header>
              {chapterMaterials.length === 0 ? (
                <Empty title="本章暂无资料，请在左上方上传课件或切换到已有课件" />
              ) : (
                <ul className="divide-y rounded-md border">
                  {chapterMaterials.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left hover:underline font-medium"
                        onClick={() => openMaterial(m)}
                      >
                        {m.title}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">{materialKindLabel(m.kind)}</span>
                        {!["pdf", "presentation"].includes(m.kind) && (
                          <Badge variant="outline" className="ml-2 h-4.5 px-1.5 text-[10px] font-normal text-muted-foreground">
                            参考资料 · 不计星
                          </Badge>
                        )}
                      </button>
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="outline" onClick={() => openMaterial(m)}>
                          打开工作区
                        </Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`预览${m.title}`} onClick={() => void previewMaterial(m)}>
                          <Eye />
                        </Button>
                        {["pdf", "presentation"].includes(m.kind) && m.status === "ready" && (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`试听${m.title}`}
                            onClick={() => setListening({ material: m, initialPage: null })}
                          >
                            <Headphones />
                          </Button>
                        )}
                        <Button size="icon-sm" variant="ghost" aria-label={`编辑${m.title}`} onClick={() => editor.edit(m)}>
                          <Pencil />
                        </Button>
                        <Button size="icon-sm" variant="ghost" aria-label={`删除${m.title}`} onClick={() => askDeleteMaterial(m)}>
                          <Trash2 />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : (
            <section className="flex-1 space-y-3 p-6">
              {!treeOpen && (
                <Button type="button" size="xs" variant="secondary" onClick={() => toggleTree(true)}>
                  <PanelLeftOpen /> 展开目录
                </Button>
              )}
              <Empty title="请在左侧选择章节或课件" />
            </section>
          )}
        </div>
      )}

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
      <MaterialDialog editor={editor} course={course} />
      {attachChapter && <AttachMaterial chapter={attachChapter} materials={materials}
        onClose={() => setAttachChapter(null)} onAttached={() => { setAttachChapter(null); reloadAll(); }} />}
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
      {taskCommands.feedback}
      <MaterialTasksDialog
        open={tasksOpen}
        onOpenChange={setTasksOpen}
        jobs={taskJobs}
        error={taskList?.error}
        materials={materials}
        onSelectMaterial={(mid) => {
          const target = materials.find((m) => m.id === mid);
          if (target) openMaterial(target, target.chapter_ids[0] ?? null);
        }}
        request={taskCommands.request}
      />
      <CoursewareTourDialog
        open={tourOpen}
        onOpenChange={setTourOpen}
        onNavigateStep={handleChapterTourNavigate}
      />
      <ChapterMapDialog
        open={Boolean(mapChapter)}
        courseId={courseId}
        chapter={mapChapter}
        classrooms={classrooms}
        defaultClassroomId={defaultClassroomId}
        onOpenChange={(next) => {
          if (!next) setMapChapter(null);
        }}
        onSaved={() => course.reload()}
      />
    </div>
  );
}
