import type {
  ActivityAssemblyCategory,
  ActivityAssemblyGoalItem,
  ActivityAssemblyMode,
  ActivityAssemblyPreviewResponse,
  ActivityDifficultyFilter,
  ActivityPreviewQuestion,
} from "@/lib/course-studio-api";
import type { PracticeGoal } from "@/lib/types";

export const ASSEMBLY_DRAFT_PREFIX = "pythontopia-assembly-draft:";
export const ASSEMBLY_DRAFT_DEBOUNCE_MS = 300;

const VALID_CATEGORIES = new Set<ActivityAssemblyCategory>([
  "assessment",
  "objective_practice",
  "programming_practice",
]);

const VALID_MODES = new Set<ActivityAssemblyMode>(["fixed", "goals"]);

const VALID_DIFFICULTIES = new Set<ActivityDifficultyFilter>(["all", "易", "中", "难"]);

export interface AssemblyDraftSnapshot {
  v: 1;
  chapterId: number;
  category: ActivityAssemblyCategory;
  mode: ActivityAssemblyMode;
  difficulty: ActivityDifficultyFilter;
  splitCoding: boolean;
  title: string;
  titleEdited: boolean;
  publishNow: boolean;
  required: boolean;
  selectedKpIds: number[];
  includeUntagged: boolean;
  quotas: Record<string, number>;
  goalsMap: Record<number, ActivityAssemblyGoalItem>;
  studentMaxPercent?: number;
  step: 1 | 2;
  preview: ActivityAssemblyPreviewResponse | null;
  draftQuestions: ActivityPreviewQuestion[];
  manuallyEdited: boolean;
}

interface PendingDraftWrite {
  snapshot: AssemblyDraftSnapshot;
  timerId: ReturnType<typeof setTimeout>;
}

const pendingDraftWrites = new Map<number, PendingDraftWrite>();

export function assemblyDraftKey(courseId: number): string {
  return `${ASSEMBLY_DRAFT_PREFIX}${courseId}`;
}

function persistAssemblyDraftImmediate(courseId: number, snapshot: AssemblyDraftSnapshot): void {
  try {
    sessionStorage.setItem(assemblyDraftKey(courseId), JSON.stringify(snapshot));
  } catch {
    // Ignore quota or restricted storage errors.
  }
}

export function cancelAssemblyDraftWrite(courseId?: number): void {
  if (courseId !== undefined) {
    const pending = pendingDraftWrites.get(courseId);
    if (pending) {
      clearTimeout(pending.timerId);
      pendingDraftWrites.delete(courseId);
    }
    return;
  }
  for (const pending of pendingDraftWrites.values()) {
    clearTimeout(pending.timerId);
  }
  pendingDraftWrites.clear();
}

export function flushAssemblyDraft(courseId?: number): void {
  if (courseId !== undefined) {
    const pending = pendingDraftWrites.get(courseId);
    if (!pending) return;
    clearTimeout(pending.timerId);
    pendingDraftWrites.delete(courseId);
    persistAssemblyDraftImmediate(courseId, pending.snapshot);
    return;
  }
  const entries = [...pendingDraftWrites.entries()];
  pendingDraftWrites.clear();
  for (const [id, pending] of entries) {
    clearTimeout(pending.timerId);
    persistAssemblyDraftImmediate(id, pending.snapshot);
  }
}

export function scheduleAssemblyDraftWrite(
  courseId: number,
  snapshot: AssemblyDraftSnapshot,
  delayMs: number = ASSEMBLY_DRAFT_DEBOUNCE_MS,
): void {
  const existing = pendingDraftWrites.get(courseId);
  if (existing) {
    clearTimeout(existing.timerId);
  }
  if (delayMs <= 0) {
    pendingDraftWrites.delete(courseId);
    persistAssemblyDraftImmediate(courseId, snapshot);
    return;
  }
  const timerId = setTimeout(() => {
    const current = pendingDraftWrites.get(courseId);
    if (!current || current.timerId !== timerId) return;
    pendingDraftWrites.delete(courseId);
    persistAssemblyDraftImmediate(courseId, current.snapshot);
  }, delayMs);
  pendingDraftWrites.set(courseId, { snapshot, timerId });
}

export function clearAssemblyDraftStorage(): void {
  cancelAssemblyDraftWrite();
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(ASSEMBLY_DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
}

export function removeAssemblyDraft(courseId: number): void {
  cancelAssemblyDraftWrite(courseId);
  try {
    sessionStorage.removeItem(assemblyDraftKey(courseId));
  } catch {
    // Ignore storage access errors.
  }
}

export function writeAssemblyDraft(courseId: number, snapshot: AssemblyDraftSnapshot): void {
  cancelAssemblyDraftWrite(courseId);
  persistAssemblyDraftImmediate(courseId, snapshot);
}

function parseQuotas(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      out[k] = Math.floor(v);
    }
  }
  return out;
}

function parseGoalsMap(raw: unknown): Record<number, ActivityAssemblyGoalItem> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<number, ActivityAssemblyGoalItem> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const kpId = Number(key);
    if (!Number.isSafeInteger(kpId) || kpId <= 0) continue;
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const total = typeof obj.total === "number" && Number.isFinite(obj.total) ? Math.max(0, Math.floor(obj.total)) : 0;
    const reserve =
      typeof obj.reserve === "number" && Number.isFinite(obj.reserve)
        ? Math.min(500, Math.max(0, Math.floor(obj.reserve)))
        : 2;
    const byKind: PracticeGoal["by_kind"] = {};
    if (obj.by_kind && typeof obj.by_kind === "object" && !Array.isArray(obj.by_kind)) {
      for (const [k, cnt] of Object.entries(obj.by_kind as Record<string, unknown>)) {
        if (k !== "python" && typeof cnt === "number" && Number.isFinite(cnt) && cnt > 0) {
          (byKind as Record<string, number>)[k] = Math.floor(cnt);
        }
      }
    }
    out[kpId] = {
      knowledge_point_id: kpId,
      total,
      reserve,
      by_kind: byKind,
    };
  }
  return out;
}

function isPreviewQuestion(raw: unknown): raw is ActivityPreviewQuestion {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const q = raw as Record<string, unknown>;
  return (
    typeof q.id === "string"
    && q.id.length > 0
    && typeof q.title === "string"
    && typeof q.kind === "string"
    && typeof q.slot === "string"
    && typeof q.coding_type === "string"
    && typeof q.difficulty === "string"
    && typeof q.usage === "string"
    && typeof q.has_samples === "boolean"
    && typeof q.prompt_preview === "string"
    && Array.isArray(q.knowledge_point_ids)
    && Array.isArray(q.knowledge_point_titles)
  );
}

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

function isPreviewResponse(raw: unknown): raw is ActivityAssemblyPreviewResponse {
  if (!isPlainObject(raw)) return false;
  const kc = raw.knowledge_coverage;
  return (
    typeof raw.ok === "boolean"
    && VALID_MODES.has(raw.mode as ActivityAssemblyMode)
    && VALID_CATEGORIES.has(raw.category as ActivityAssemblyCategory)
    && typeof raw.chapter_id === "number"
    && typeof raw.total_shortage === "number"
    && typeof raw.total_draft_available === "number"
    && isPlainObject(kc)
    && typeof kc.covered === "number"
    && typeof kc.total === "number"
    && Array.isArray(raw.slot_rows)
    && Array.isArray(raw.goal_rows)
    && Array.isArray(raw.questions)
    && raw.questions.every(isPreviewQuestion)
    && isPlainObject(raw.ai_objective_counts)
    && Array.isArray(raw.ai_point_quotas)
    && isPlainObject(raw.ai_coding_counts)
    && Array.isArray(raw.ai_knowledge_point_ids)
  );
}

export function readAssemblyDraft(courseId: number): AssemblyDraftSnapshot | null {
  flushAssemblyDraft(courseId);
  try {
    const raw = sessionStorage.getItem(assemblyDraftKey(courseId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.v !== 1) return null;
    if (
      typeof parsed.chapterId !== "number"
      || !Number.isSafeInteger(parsed.chapterId)
      || parsed.chapterId <= 0
    ) {
      return null;
    }
    if (!VALID_CATEGORIES.has(parsed.category as ActivityAssemblyCategory)) return null;
    const category = parsed.category as ActivityAssemblyCategory;
    if (!VALID_MODES.has(parsed.mode as ActivityAssemblyMode)) return null;
    const mode: ActivityAssemblyMode =
      category === "objective_practice" ? (parsed.mode as ActivityAssemblyMode) : "fixed";
    const difficulty = VALID_DIFFICULTIES.has(parsed.difficulty as ActivityDifficultyFilter)
      ? (parsed.difficulty as ActivityDifficultyFilter)
      : "all";
    const quotas = parseQuotas(parsed.quotas);
    const goalsMap = parseGoalsMap(parsed.goalsMap);
    if (!quotas || !goalsMap) return null;
    if (!Array.isArray(parsed.selectedKpIds)) return null;
    const selectedKpIds = parsed.selectedKpIds.filter(
      (id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0,
    );
    const rawPreview = isPreviewResponse(parsed.preview) ? parsed.preview : null;
    const preview = rawPreview && rawPreview.mode === mode ? rawPreview : null;
    const step: 1 | 2 = parsed.step === 2 && preview !== null ? 2 : 1;
    const draftQuestions = Array.isArray(parsed.draftQuestions)
      ? parsed.draftQuestions.filter(isPreviewQuestion)
      : [];

    return {
      v: 1,
      chapterId: parsed.chapterId,
      category,
      mode,
      difficulty,
      splitCoding: Boolean(parsed.splitCoding),
      title: typeof parsed.title === "string" ? parsed.title : "",
      titleEdited: Boolean(parsed.titleEdited),
      publishNow: typeof parsed.publishNow === "boolean" ? parsed.publishNow : true,
      required: typeof parsed.required === "boolean" ? parsed.required : true,
      selectedKpIds,
      includeUntagged: Boolean(parsed.includeUntagged),
      quotas,
      goalsMap,
      studentMaxPercent: typeof parsed.studentMaxPercent === "number" ? parsed.studentMaxPercent : undefined,
      step,
      preview,
      draftQuestions,
      manuallyEdited: Boolean(parsed.manuallyEdited),
    };
  } catch {
    return null;
  }
}

export function loadInitialAssemblyDraft(
  courseId: number,
  initialChapterId?: number,
  initialCategory?: ActivityAssemblyCategory,
): AssemblyDraftSnapshot | null {
  const saved = readAssemblyDraft(courseId);
  if (!saved) return null;
  if (initialChapterId !== undefined && saved.chapterId !== initialChapterId) {
    return null;
  }
  if (initialCategory !== undefined && saved.category !== initialCategory) {
    return null;
  }
  return saved;
}
