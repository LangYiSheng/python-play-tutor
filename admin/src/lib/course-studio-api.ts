import { useCallback, useEffect, useRef, useState } from "react";
import { api, download, errorMessage, fileBlob } from "@/lib/api";
import { useVisibilityPoll } from "@/lib/use-visibility-poll";
import type { PracticeGoal, QuestionUsageFields } from "@/lib/types";
import type { CodingType, CodingUsage } from "../../../shared/codingQuestions";

export type ScriptStylePreset = "natural" | "concise" | "conversational";

export interface ScriptStyleOptions {
  style_preset?: ScriptStylePreset;
  custom_style?: string;
  section_minutes?: number;
  chapter_minutes?: number;
  use_pacing?: boolean;
}

export interface PacingPreview {
  material_id: number;
  summary: string;
  total_chars: number;
  total_seconds: number;
  formatted_time: string;
  section_minutes: number;
  chapter_minutes: number;
  sections: {
    section: string;
    target_minutes: number;
    pages: number[];
    chars: number;
    budget: number;
    seconds: number;
  }[];
  pages: {
    page: number;
    section: string;
    kind: string;
    chars: number;
    budget: number;
    pauses: number;
    seconds: number;
    over: boolean;
    severe: boolean;
    under: boolean;
  }[];
}

export interface KnowledgePointItem {
  id: number;
  stable_id: string;
  chapter_id: number;
  title: string;
  section: string;
  brief: string;
  question_count: number;
  sources: { material_id: number; material_title: string; pages: number[] }[];
}

export interface KnowledgeChapter {
  id: number;
  stable_id: string;
  title: string;
  order_index: number;
  materials: { id: number; stable_id: string; title: string; kind: string; pages: number }[];
  points: KnowledgePointItem[];
}

export interface KnowledgeOverview {
  chapters: KnowledgeChapter[];
}

export type CourseStudioJobKind =
  | "knowledge_extract"
  | "exercises_generate"
  | "coding_exercises_generate"
  | "exam_fill_gaps"
  | "inserted_pages_generate"
  | "video_export";

export type CourseStudioJobStatus =
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface CourseStudioJob {
  id: string;
  course_instance_id: number;
  kind: CourseStudioJobKind;
  scope_key: string;
  status: CourseStudioJobStatus;
  progress: { done: number; total: number; message: string };
  result: Record<string, unknown> | null;
  error: string;
  cancel_requested: boolean;
  retried?: boolean;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PointQuotaPayload {
  knowledge_point_id: number;
  single: number;
  multiple: number;
  true_false: number;
  fill_blank: number;
  code_order?: number;
  code_compare?: number;
  code_input?: number;
}

export type ExerciseDifficulty = "balanced" | "foundational" | "challenging";

export interface ExerciseGeneratePayload {
  paper_mode?: "fixed" | "goals";
  paper_activity_id?: string;
  paper_batch_id?: string;
  material_id?: number;
  counts?: Record<string, number>;
  point_quotas?: PointQuotaPayload[];
  difficulty?: ExerciseDifficulty;
  usage?: CodingExerciseUsage;
}

export type CodingExerciseDifficulty = "balanced" | "易" | "中" | "难";
export type CodingExerciseUsage = CodingUsage;

export interface CodingExerciseGeneratePayload {
  material_id?: number;
  counts: Record<"fill_code" | "debug" | "design", number>;
  difficulty?: CodingExerciseDifficulty;
  usage?: CodingExerciseUsage;
  knowledge_point_ids?: number[];
  slot_point_ids?: Partial<Record<CodingType, (number | null)[]>>;
  allowed_syntax_note?: string;
  enable_blind_solve?: boolean;
}

export interface ExerciseValidateResult {
  ok: boolean;
  total: number;
  skipped_non_objective: number;
  errors: string[];
  warnings: string[];
}

export interface QuestionAiEditResult {
  prompt: string;
  title: string;
  options: string[];
  answer: unknown;
  explanation: string;
  difficulty: string;
}

export type ExamSectionType = "single" | "multiple" | "true_false" | "fill_blank";

export interface ExamSectionConfig {
  type: ExamSectionType;
  count: number;
  scoreEach: number;
}

export interface ExamGapsPayload {
  chapter_ids: number[];
  sections: ExamSectionConfig[];
  ab_mode: boolean;
  max_overlap_rate: number;
  include_unreviewed: boolean;
}

export interface ExamGapsResult {
  ok: boolean;
  totalShortage: number;
  byType: {
    type: string;
    label: string;
    count: number;
    needed: number;
    available: number;
    shortage: number;
  }[];
}

export interface ExamQuestionSnapshot extends QuestionUsageFields {
  uid: string;
  sourceId: string;
  chapter: string;
  type: ExamSectionType;
  score: number;
  question: string;
  options: Record<string, string>;
  answer: unknown;
  explanation: string;
  knowledge_points: string[];
  page: number;
  activities?: { id: string; title: string; chapter_id: number; kind?: string }[];
}

export interface ExamVariantStats {
  count: number;
  totalScore: number;
  byType: Record<string, { count: number; score: number }>;
  byChapter: Record<string, { count: number; score: number }>;
  coveredPoints: number;
}

export interface ExamRecord {
  id: string;
  stable_id: string;
  title: string;
  subtitle: string;
  examMode: string;
  durationMinutes: number;
  totalScore: number;
  abMode: boolean;
  maxOverlapRate: number;
  includeUnreviewed: boolean;
  chapters: string[];
  chapterWeights: Record<string, number>;
  sections: ExamSectionConfig[];
  variants: Record<string, { label: string; totalScore: number; questions: ExamQuestionSnapshot[] }>;
  stats: {
    overlapCount: number;
    overlapRate: number;
    variantA?: ExamVariantStats;
    variantB?: ExamVariantStats | null;
    knowledgeCoverage?: { covered: number; total: number };
  };
  createdAt: string;
  updatedAt: string;
}

export interface ExamCandidate extends QuestionUsageFields {
  id: string;
  difficulty?: string;
  chapter: string;
  type: ExamSectionType;
  question: string;
  options: Record<string, string>;
  answer: unknown;
  explanation: string;
  knowledge_points: string[];
  page: number;
  usedInOtherVariant: boolean;
  activities?: { id: string; title: string; chapter_id: number; kind?: string }[];
}

export type ActivityAssemblyCategory = "assessment" | "objective_practice" | "programming_practice";
export type ActivityAssemblyMode = "fixed" | "goals";
export type ActivityDifficultyFilter = "all" | "易" | "中" | "难";

export interface ActivityInventoryPoint {
  id: number;
  title: string;
  section: string;
  ready_total: number;
  draft_total: number;
  ready_by_slot: Record<string, number>;
  draft_by_slot: Record<string, number>;
}

export interface ActivitySummaryItem {
  id: string;
  title: string;
  kind: "practice" | "assessment";
  practice_kind?: "objective" | "programming" | null;
  required: boolean;
  published: boolean;
  mode: ActivityAssemblyMode;
  question_count: number;
  goal_count: number;
}

export interface ActivityInventoryResponse {
  seconds_by_slot?: Record<string, [number, number, number]>;
  chapter_id: number;
  chapter_title: string;
  category: ActivityAssemblyCategory;
  difficulty: ActivityDifficultyFilter;
  total_ready: number;
  total_draft: number;
  untagged_ready: number;
  untagged_draft: number;
  excluded_conflict_count?: number;
  ready_by_slot: Record<string, number>;
  draft_by_slot: Record<string, number>;
  untagged_ready_by_slot: Record<string, number>;
  untagged_draft_by_slot: Record<string, number>;
  points: ActivityInventoryPoint[];
  existing_activities: ActivitySummaryItem[];
}

export interface ActivityPlan {
  strategy: string;
  estimated_seconds: number;
  trimmed: number;
  rows: Array<{
    knowledge_point_id: number;
    slots: string[];
    draw: number;
    pool_by_kind: NonNullable<PracticeGoal["pool_by_kind"]>;
    reserve: number;
    pages: number[];
  }>;
}

export interface ActivityPreviewSlotRow {
  slot: string;
  label: string;
  requested: number;
  available_ready: number;
  available_draft: number;
  picked: number;
  shortage: number;
  ai_supported: boolean;
}

export interface ActivityAssemblyGoalItem extends PracticeGoal {
  reserve?: number;
}

export interface ActivityPreviewGoalRow {
  knowledge_point_id: number;
  title: string;
  required_total: number;
  reserve?: number;
  target_pool_total?: number;
  by_kind: Record<string, number>;
  available_ready: number;
  available_draft: number;
  shortage: number;
  by_kind_shortages: Record<string, number>;
  ready_by_kind: Record<string, number>;
  draft_by_kind: Record<string, number>;
}

export interface ActivityPreviewQuestion extends QuestionUsageFields {
  id: string;
  title: string;
  kind: string;
  slot: string;
  coding_type: string;
  difficulty: string;
  usage: string;
  has_samples: boolean;
  prompt_preview: string;
  knowledge_point_ids: number[];
  knowledge_point_titles: string[];
  can_approve?: boolean;
  needs_example_run?: boolean;
  activities?: { id: string; title: string; chapter_id: number; kind?: string }[];
}

export interface ActivityAssemblyPreviewResponse {
  ok: boolean;
  mode: ActivityAssemblyMode;
  category: ActivityAssemblyCategory;
  chapter_id: number;
  total_requested: number;
  total_picked: number;
  total_shortage: number;
  total_draft_available: number;
  global_error: string;
  knowledge_coverage: { covered: number; total: number };
  slot_rows: ActivityPreviewSlotRow[];
  goal_rows: ActivityPreviewGoalRow[];
  feasible_goals?: PracticeGoal[];
  questions: ActivityPreviewQuestion[];
  invalid_keep_question_ids?: string[];
  ai_objective_counts: Record<string, number>;
  ai_point_quotas: PointQuotaPayload[];
  ai_coding_counts: Record<string, number>;
  ai_knowledge_point_ids: number[];
}

export interface ActivityAssemblyPreviewPayload {
  chapter_id: number;
  category: ActivityAssemblyCategory;
  mode: ActivityAssemblyMode;
  difficulty?: ActivityDifficultyFilter;
  knowledge_point_ids?: number[];
  include_untagged?: boolean;
  quotas?: Record<string, number>;
  goals?: ActivityAssemblyGoalItem[];
  exclude_question_ids?: string[];
  keep_question_ids?: string[];
  seed?: number;
  assessment_only?: boolean;
}

export interface ActivityReplacementCandidatesPayload {
  chapter_id: number;
  category: ActivityAssemblyCategory;
  slot: string;
  knowledge_point_ids?: number[];
  include_untagged?: boolean;
  difficulty?: ActivityDifficultyFilter;
  exclude_question_ids?: string[];
  prefer_knowledge_point_ids?: number[];
  assessment_only?: boolean;
}

export interface ActivityAssemblyDraftsRequest {
  chapter_id: number;
  category: ActivityAssemblyCategory;
  knowledge_point_ids: number[];
  include_untagged?: boolean;
  difficulty?: ActivityDifficultyFilter;
  assessment_only?: boolean;
}

export interface ActivityAssemblyDraftsResponse {
  chapter_id: number;
  category: ActivityAssemblyCategory;
  total: number;
  items: ActivityPreviewQuestion[];
}

export interface VideoChapterMeta {
  page_no: number;
  title: string;
  start_sec: number;
  end_sec: number;
  text: string;
}

export interface VideoExportInfo {
  ready: boolean;
  stale: boolean;
  include_subtitles: boolean;
  page_count: number;
  total_pages: number;
  duration_seconds: number;
  size_bytes: number;
  chapters: VideoChapterMeta[];
  updated_at: string | null;
  stream_url: string;
  download_url: string;
  subtitles_url: string;
}

export interface CourseVideoChapter {
  id: number;
  title: string;
  order_index: number;
}

export interface CourseVideoItem {
  material_id: number;
  title: string;
  kind: string;
  source_type: "narrated_deck" | "uploaded_video";
  status: string;
  chapter_ids: number[];
  total_pages: number;
  playable_pages: number;
  accepted_pages: number;
  inserted_exercise_count?: number;
  estimated_seconds: number;
  size_bytes: number;
  export: VideoExportInfo | null;
  active_job: CourseStudioJob | null;
  media_url: string | null;
}

export interface CourseVideosResponse {
  ffmpeg_available: boolean;
  chapters: CourseVideoChapter[];
  items: CourseVideoItem[];
}

export interface VideoExportTriggerResponse {
  already_current: boolean;
  job: CourseStudioJob | null;
  export: VideoExportInfo | null;
}

export interface VideoExportBatchResponse {
  enqueued: CourseStudioJob[];
  skipped_ready: number;
  skipped_running: number;
  skipped_unready: number;
}

const root = (courseId: number) => `/teacher/courses/${courseId}/course-studio`;

async function downloadFrom(path: string, filename: string) {
  const blob = await fileBlob(path);
  download(blob, filename);
}

export const courseStudioApi = {
  previewPacing: (
    courseId: number,
    materialId: number,
    sectionMinutes = 10,
    chapterMinutes = 90,
  ) =>
    api.get<PacingPreview>(
      `${root(courseId)}/materials/${materialId}/pacing?section_minutes=${sectionMinutes}&chapter_minutes=${chapterMinutes}`,
    ),
  exportMaterial: (
    courseId: number,
    materialId: number,
    kind: "source" | "script",
    fmt: "docx" | "md",
    title: string,
  ) =>
    downloadFrom(
      `${root(courseId)}/materials/${materialId}/export?kind=${kind}&fmt=${fmt}`,
      `${title}-${kind === "source" ? "整理稿" : "口播讲稿"}.${fmt}`,
    ),
  listKnowledge: (courseId: number, signal?: AbortSignal) =>
    api.get<KnowledgeOverview>(`${root(courseId)}/knowledge`, signal),
  extractKnowledge: (courseId: number, chapterId: number, materialIds?: number[]) =>
    api.post<CourseStudioJob>(`${root(courseId)}/chapters/${chapterId}/knowledge/extract`, {
      ...(materialIds ? { material_ids: materialIds } : {}),
    }),
  exportKnowledge: (
    courseId: number,
    fmt: "xmind" | "xlsx" | "docx",
    chapterId?: number,
    label = "课程知识图谱",
  ) =>
    downloadFrom(
      `${root(courseId)}/knowledge/export?fmt=${fmt}${chapterId ? `&chapter_id=${chapterId}` : ""}`,
      `${label}.${fmt}`,
    ),
  generateExercises: (courseId: number, chapterId: number, body: ExerciseGeneratePayload) =>
    api.post<CourseStudioJob>(`${root(courseId)}/chapters/${chapterId}/exercises/generate`, body),
  generateCodingExercises: (courseId: number, chapterId: number, body: CodingExerciseGeneratePayload) =>
    api.post<CourseStudioJob>(`${root(courseId)}/chapters/${chapterId}/coding-exercises/generate`, body),
  validateExercises: (
    courseId: number,
    opts?: { chapterId?: number; status?: "all" | "ready" | "draft" },
  ) => {
    const q = new URLSearchParams();
    if (opts?.chapterId) q.set("chapter_id", String(opts.chapterId));
    if (opts?.status) q.set("status", opts.status);
    const qs = q.toString();
    return api.get<ExerciseValidateResult>(`${root(courseId)}/exercises/validate${qs ? `?${qs}` : ""}`);
  },
  exportExercises: (
    courseId: number,
    fmt: "xuexitong_xlsx" | "xuexitong_docx" | "xuexitong_txt" | "xlsx",
    opts?: { chapterId?: number; status?: "all" | "ready" | "draft"; label?: string },
  ) => {
    const q = new URLSearchParams({ fmt });
    if (opts?.chapterId) q.set("chapter_id", String(opts.chapterId));
    if (opts?.status) q.set("status", opts.status);
    const ext = fmt === "xuexitong_txt" ? "txt" : fmt === "xuexitong_docx" ? "docx" : "xlsx";
    const suffix =
      fmt === "xuexitong_xlsx"
        ? "学习通导入"
        : fmt === "xuexitong_docx" || fmt === "xuexitong_txt"
          ? "学习通智能导入"
          : "客观题汇总";
    return downloadFrom(`${root(courseId)}/exercises/export?${q}`, `${opts?.label ?? "课程题库"}-${suffix}.${ext}`);
  },
  aiEditQuestion: (
    courseId: number,
    questionId: string,
    body: {
      instruction: string;
      current?: {
        prompt?: string;
        options?: string[];
        answer?: unknown;
        explanation?: string;
        difficulty?: string;
      };
    },
  ) =>
    api.post<QuestionAiEditResult>(
      `${root(courseId)}/questions/${encodeURIComponent(questionId)}/ai-edit`,
      body,
    ),
  listExams: (courseId: number, signal?: AbortSignal) =>
    api.get<{ exams: ExamRecord[] }>(`${root(courseId)}/exams`, signal),
  getExam: (courseId: number, examId: string, signal?: AbortSignal) =>
    api.get<ExamRecord>(`${root(courseId)}/exams/${encodeURIComponent(examId)}`, signal),
  checkExamGaps: (courseId: number, body: ExamGapsPayload) =>
    api.post<ExamGapsResult>(`${root(courseId)}/exams/gaps`, body),
  createExam: (
    courseId: number,
    body: ExamGapsPayload & {
      title: string;
      subtitle?: string;
      exam_mode?: string;
      duration_minutes?: number;
      total_score: number;
      chapter_weights?: Record<number, number>;
    },
  ) => api.post<ExamRecord>(`${root(courseId)}/exams/generate`, body),
  fillExamGaps: (courseId: number, body: ExamGapsPayload & { multiplier?: number }) =>
    api.post<CourseStudioJob>(`${root(courseId)}/exams/fill-gaps`, body),
  patchExam: (courseId: number, examId: string, body: Record<string, unknown>) =>
    api.patch<ExamRecord>(`${root(courseId)}/exams/${encodeURIComponent(examId)}`, body),
  deleteExam: (courseId: number, examId: string) =>
    api.delete(`${root(courseId)}/exams/${encodeURIComponent(examId)}`),
  listExamCandidates: (courseId: number, examId: string, variant: "A" | "B", uid: string) =>
    api.get<{ candidates: ExamCandidate[] }>(
      `${root(courseId)}/exams/${encodeURIComponent(examId)}/candidates?variant=${variant}&uid=${encodeURIComponent(uid)}`,
    ),
  exportExam: (
    courseId: number,
    examId: string,
    kind: "student_docx" | "teacher_docx" | "blueprint_xlsx" | "xuexitong_xlsx" | "xuexitong_docx" | "xuexitong_txt" | "zip",
    variant: "A" | "B",
    title: string,
    abMode = true,
  ) => {
    const vTag = abMode ? `-${variant}卷` : "";
    const map: Record<typeof kind, string> = {
      student_docx: `${title}${vTag}-学生卷.docx`,
      teacher_docx: `${title}${vTag}-答案解析卷.docx`,
      blueprint_xlsx: `${title}-命题双向细目表.xlsx`,
      xuexitong_xlsx: `${title}${vTag}-学习通导入.xlsx`,
      xuexitong_docx: `${title}${vTag}-学习通智能导入.docx`,
      xuexitong_txt: `${title}${vTag}-学习通智能导入.txt`,
      zip: `${title}-试卷包.zip`,
    };
    return downloadFrom(
      `${root(courseId)}/exams/${encodeURIComponent(examId)}/export?kind=${kind}&variant=${variant}`,
      map[kind],
    );
  },
  listJobs: (courseId: number, limit = 20, signal?: AbortSignal) =>
    api.get<{ jobs: CourseStudioJob[] }>(`${root(courseId)}/jobs?workspace=true&limit=${limit}`, signal),
  retryJob: (courseId: number, jobId: string) =>
    api.post<CourseStudioJob>(`${root(courseId)}/jobs/${encodeURIComponent(jobId)}/retry`, {}),
  cancelJob: (courseId: number, jobId: string) =>
    api.post<CourseStudioJob>(`${root(courseId)}/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
  getActivityInventory: (
    courseId: number,
    chapterId: number,
    category: ActivityAssemblyCategory,
    difficulty: ActivityDifficultyFilter = "all",
    signal?: AbortSignal,
    assessmentOnly?: boolean,
  ) =>
    api.get<ActivityInventoryResponse>(
      `${root(courseId)}/activity-assembly/inventory?chapter_id=${chapterId}&category=${category}&difficulty=${encodeURIComponent(difficulty)}${assessmentOnly ? "&assessment_only=true" : ""}`,
      signal,
    ),
  planActivity: (courseId: number, body: {
    chapter_id: number;
    category: ActivityAssemblyCategory;
    mode: ActivityAssemblyMode;
    difficulty: "易" | "中" | "难";
    assessment_only: boolean;
    minutes: 10 | 20 | 30;
  }, signal?: AbortSignal) =>
    api.post<ActivityPlan>(`${root(courseId)}/activity-assembly/plan`, body, signal),
  previewActivityAssembly: (
    courseId: number,
    body: ActivityAssemblyPreviewPayload,
    signal?: AbortSignal,
  ) =>
    api.post<ActivityAssemblyPreviewResponse>(
      `${root(courseId)}/activity-assembly/preview`,
      body,
      signal,
    ),
  listActivityReplacementCandidates: (
    courseId: number,
    body: ActivityReplacementCandidatesPayload,
    signal?: AbortSignal,
  ) =>
    api.post<{ candidates: ActivityPreviewQuestion[] }>(
      `${root(courseId)}/activity-assembly/candidates`,
      body,
      signal,
    ),
  listActivityAssemblyDrafts: (
    courseId: number,
    body: ActivityAssemblyDraftsRequest,
    signal?: AbortSignal,
  ) =>
    api.post<ActivityAssemblyDraftsResponse>(
      `${root(courseId)}/activity-assembly/drafts`,
      body,
      signal,
    ),
  listVideos: (courseId: number, signal?: AbortSignal) =>
    api.get<CourseVideosResponse>(`${root(courseId)}/videos`, signal),
  exportMaterialVideo: (
    courseId: number,
    materialId: number,
    opts?: { include_subtitles?: boolean; force?: boolean },
  ) =>
    api.post<VideoExportTriggerResponse>(
      `${root(courseId)}/materials/${materialId}/video/export`,
      {
        include_subtitles: opts?.include_subtitles ?? true,
        force: opts?.force ?? false,
      },
    ),
  exportVideosBatch: (
    courseId: number,
    opts?: { material_ids?: number[]; include_subtitles?: boolean; force?: boolean },
  ) =>
    api.post<VideoExportBatchResponse>(`${root(courseId)}/videos/export-batch`, {
      ...(opts?.material_ids ? { material_ids: opts.material_ids } : {}),
      include_subtitles: opts?.include_subtitles ?? true,
      force: opts?.force ?? false,
    }),
  downloadVideoMp4: (courseId: number, materialId: number, title: string) =>
    downloadFrom(
      `${root(courseId)}/materials/${materialId}/video/file?download=1`,
      `${title}.mp4`,
    ),
  downloadVideoSubtitles: (courseId: number, materialId: number, title: string) =>
    downloadFrom(
      `${root(courseId)}/materials/${materialId}/video/subtitles`,
      `${title}.srt`,
    ),
};

const EMPTY_STUDIO_JOBS: CourseStudioJob[] = [];

export function isChapterAiFillJob(job: CourseStudioJob, chapterId: number): boolean {
  if (job.kind !== "exercises_generate" && job.kind !== "coding_exercises_generate") {
    return false;
  }
  if (!chapterId) return true;
  const scope = job.scope_key ?? "";
  if (scope) {
    const match = /^(?:chapter|ch):(\d+)(?::|$)/.exec(scope);
    if (match) return Number(match[1]) === chapterId;
  }
  const resultChapterId =
    job.result && typeof job.result.chapter_id === "number" ? job.result.chapter_id : null;
  if (resultChapterId !== null) return resultChapterId === chapterId;
  return true;
}

export function useCourseStudioJobs(
  courseId: number,
  onJobDone?: (job: CourseStudioJob) => void,
  onJobFailed?: (job: CourseStudioJob) => void,
) {
  const visitRef = useRef<{ courseId: number; visitId: number }>({
    courseId,
    visitId: 1,
  });
  if (visitRef.current.courseId !== courseId) {
    visitRef.current = { courseId, visitId: visitRef.current.visitId + 1 };
  }
  const currentVisitId = visitRef.current.visitId;
  const [snapshot, setSnapshot] = useState<{
    visitId: number;
    courseId: number;
    jobs: CourseStudioJob[];
    error: string;
    pollCount: number;
  }>(() => ({ visitId: currentVisitId, courseId, jobs: EMPTY_STUDIO_JOBS, error: "", pollCount: 0 }));
  const [tick, setTick] = useState(0);
  const doneRef = useRef<Set<string>>(new Set());
  const failedRef = useRef<Set<string>>(new Set());
  const initializedVisitRef = useRef<number | null>(null);
  const cbRef = useRef(onJobDone);
  const failCbRef = useRef(onJobFailed);
  useEffect(() => {
    cbRef.current = onJobDone;
    failCbRef.current = onJobFailed;
  }, [onJobDone, onJobFailed]);

  useEffect(() => {
    doneRef.current.clear();
    failedRef.current.clear();
    initializedVisitRef.current = null;
  }, [courseId, currentVisitId]);

  useVisibilityPoll(
    async (signal) => {
      const pollVisitId = currentVisitId;
      try {
        const res = await courseStudioApi.listJobs(courseId, 20, signal);
        if (signal.aborted || visitRef.current.visitId !== pollVisitId) return false;
        const list = Array.isArray(res?.jobs) ? res.jobs : EMPTY_STUDIO_JOBS;
        const shouldNotify = initializedVisitRef.current === pollVisitId;
        initializedVisitRef.current = pollVisitId;
        setSnapshot((prev) => ({
          visitId: pollVisitId,
          courseId,
          jobs: list,
          error: "",
          pollCount: (prev.visitId === pollVisitId ? prev.pollCount : 0) + 1,
        }));
        for (const job of list) {
          if (job.status === "done" && !doneRef.current.has(job.id)) {
            doneRef.current.add(job.id);
            if (shouldNotify) cbRef.current?.(job);
          } else if (
            (job.status === "failed" || job.status === "cancelled" || job.status === "interrupted")
            && !failedRef.current.has(job.id)
          ) {
            failedRef.current.add(job.id);
            if (shouldNotify) failCbRef.current?.(job);
          }
        }
        return list.some((j) => j.status === "queued" || j.status === "running");
      } catch (e) {
        const aborted =
          signal.aborted ||
          (typeof e === "object" && e !== null && "name" in e && (e as { name?: unknown }).name === "AbortError");
        if (!aborted && visitRef.current.visitId === pollVisitId) {
          setSnapshot((prev) => ({
            visitId: pollVisitId,
            courseId,
            jobs: prev.visitId === pollVisitId ? prev.jobs : EMPTY_STUDIO_JOBS,
            error: errorMessage(e),
            pollCount: (prev.visitId === pollVisitId ? prev.pollCount : 0) + 1,
          }));
        }
        throw e;
      }
    },
    {
      enabled: courseId > 0,
      intervalMs: 3000,
      scopeKey: `${courseId}:${currentVisitId}:${tick}`,
    },
  );

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const isCurrentSnapshot =
    courseId > 0 && snapshot.courseId === courseId && snapshot.visitId === currentVisitId;
  const jobs = isCurrentSnapshot ? snapshot.jobs : EMPTY_STUDIO_JOBS;
  const error = isCurrentSnapshot ? snapshot.error : "";
  const pollCount = isCurrentSnapshot ? snapshot.pollCount : 0;
  const activeCount = jobs.filter((j) => j.status === "queued" || j.status === "running").length;
  return { jobs, activeCount, error, pollCount, refresh };
}
