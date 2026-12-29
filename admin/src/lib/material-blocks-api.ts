import type { CourseStudioJob } from "@/lib/course-studio-api";
import { api } from "@/lib/api";
import type { QuestionUsageFields } from "@/lib/types";

export type ObjectiveQuestionKind =
  | "single_choice"
  | "multiple_choice"
  | "boolean"
  | "fill";

export type ObjectiveQuestionAnswer = string | boolean | string[];

export const OBJECTIVE_KIND_LABELS: Record<ObjectiveQuestionKind, string> = {
  single_choice: "单选题",
  multiple_choice: "多选题",
  boolean: "判断题",
  fill: "填空题",
};

export function objectiveKindLabel(kind: string): string {
  return OBJECTIVE_KIND_LABELS[kind as ObjectiveQuestionKind] ?? kind;
}

export interface InsertedPageQuestion extends QuestionUsageFields {
  id: string;
  title: string;
  kind: ObjectiveQuestionKind;
  prompt: string;
  options: string[];
  status: string;
  difficulty?: string | null;
  explanation?: string | null;
  source_page_no?: number | null;
  knowledge_point_ids: number[];
  matched_knowledge_point?: boolean;
  activities?: { id: string; title: string; chapter_id: number; kind?: string }[];
}

export interface InsertedPageConfig {
  question_ids: string[];
  [key: string]: unknown;
}

export interface InsertedPageItem {
  id: number;
  material_id: number;
  after_page_no: number;
  sort_order: number;
  block_type: "exercise" | "code_playground" | string;
  title: string;
  knowledge_point_id: number | null;
  knowledge_point_title: string | null;
  review_page_no: number | null;
  config: InsertedPageConfig;
  questions: InsertedPageQuestion[];
  missing_question_ids: string[];
}

export interface InsertedPagesListResponse {
  material_id: number;
  total_pages: number;
  items: InsertedPageItem[];
}

export interface InsertedPageCreatePayload {
  after_page_no: number;
  sort_order?: number;
  block_type?: string;
  title?: string;
  knowledge_point_id?: number | null;
  review_page_no?: number | null;
  config: { question_ids: string[] };
}

export type InsertedPageUpdatePayload = Partial<InsertedPageCreatePayload>;

export interface InsertedPageReorderItem {
  id: number;
  after_page_no: number;
  sort_order: number;
}

export interface InsertedPageCleanupResponse {
  removed: number;
  realigned: number;
  items: InsertedPageItem[];
}

export interface CandidateQuestionsParams {
  knowledge_point_id?: number | null;
  kind?: string | null;
  search?: string;
  limit?: number;
}

export interface CandidateQuestionsResponse {
  items: InsertedPageQuestion[];
}

export interface InsertedPageRecommendation {
  knowledge_point_id: number;
  knowledge_point_title: string;
  section: string;
  pages: number[];
  after_page_no: number;
  review_page_no: number;
  title: string;
  already_exists: boolean;
  available_ready_count: number;
  recommended_questions: InsertedPageQuestion[];
  needs_ai_generation: boolean;
  existing_page_id?: number | null;
  existing_title?: string | null;
  existing_after_page_no?: number | null;
  existing_review_page_no?: number | null;
  ambiguous_existing_pages?: boolean;
  existing_questions?: InsertedPageQuestion[];
  candidate_questions?: InsertedPageQuestion[];
}

export interface RecommendInsertedPagesResponse {
  material_id: number;
  has_knowledge_points: boolean;
  recommendations: InsertedPageRecommendation[];
  batch_job_id?: string | null;
}

export interface InsertedPageSnapshot {
  after_page_no: number;
  title: string;
  knowledge_point_id: number | null;
  review_page_no: number | null;
  question_ids: string[];
}

export interface ApplyRecommendationItem extends InsertedPageSnapshot {
  inserted_page_id?: number | null;
  expected_page?: InsertedPageSnapshot | "empty";
}

export interface ApplyRecommendationsResponse {
  created: InsertedPageItem[];
  items: InsertedPageItem[];
}

export type AiDraftDifficulty = "easy" | "balanced" | "hard";

export interface AiDraftCounts {
  single: number;
  multiple: number;
  true_false: number;
  fill_blank: number;
}

export interface AiDraftPayload {
  knowledge_point_id?: number | null;
  page_nos?: number[] | null;
  after_page_no?: number | null;
  counts?: Partial<AiDraftCounts> | null;
  difficulty?: AiDraftDifficulty;
}

export interface AiDraftQuestion {
  temp_id: string;
  title: string;
  kind: ObjectiveQuestionKind;
  prompt: string;
  options: string[];
  answer: ObjectiveQuestionAnswer;
  explanation: string;
  difficulty: string;
  page_no?: number | null;
}

export interface AiDraftResponse {
  drafts: AiDraftQuestion[];
  skipped: number;
}

export interface BatchAiDraftTarget {
  knowledge_point_id: number;
  page_nos?: number[] | null;
  after_page_no?: number | null;
  missing_count: number;
  counts?: Partial<AiDraftCounts> | null;
}

export interface BatchSelection {
  knowledge_point_id: number;
  target_count: number;
  inserted_page_id?: number | null;
  bank_ids: string[];
  adopted: ApprovedQuestionInput[];
}

export interface BatchAiDraftPayload {
  selection: BatchSelection[];
  items: BatchAiDraftTarget[];
  difficulty?: AiDraftDifficulty;
}

export interface BatchAiDraftGroup {
  knowledge_point_id: number;
  knowledge_point_title: string;
  drafts: AiDraftQuestion[];
  skipped: number;
  error: string;
}

export interface BatchAiDraftResponse {
  job: CourseStudioJob;
  plan: BatchAiDraftPayload;
  groups: BatchAiDraftGroup[];
}

export interface ApproveAndInsertBatchResponse {
  created_questions: InsertedPageQuestion[];
  created_pages: InsertedPageItem[];
  items: InsertedPageItem[];
}

export interface ApprovedQuestionInput {
  title: string;
  kind: ObjectiveQuestionKind;
  prompt: string;
  options: string[];
  answer: ObjectiveQuestionAnswer;
  explanation: string;
  difficulty?: string;
  page_no?: number;
}

export interface ApproveAndInsertPayload {
  inserted_page_id?: number | null;
  after_page_no: number;
  title: string;
  knowledge_point_id?: number | null;
  review_page_no?: number | null;
  existing_question_ids: string[];
  approved_questions: ApprovedQuestionInput[];
}

export interface ApproveAndInsertResponse {
  created_questions: InsertedPageQuestion[];
  inserted_page: InsertedPageItem;
}

const base = (courseId: number, materialId: number) =>
  `/teacher/courses/${courseId}/materials/${materialId}/inserted-pages`;

export const materialBlocksApi = {
  list: (courseId: number, materialId: number, signal?: AbortSignal) =>
    api.get<InsertedPagesListResponse>(base(courseId, materialId), signal),

  tryQuestion: (courseId: number, materialId: number, id: string, answer: ObjectiveQuestionAnswer) =>
    api.post<{ correct: boolean }>(`${base(courseId, materialId)}/try-question`, { question_id: id, answer }),

  create: (courseId: number, materialId: number, body: InsertedPageCreatePayload) =>
    api.post<InsertedPageItem>(base(courseId, materialId), body),

  update: (courseId: number, materialId: number, pageId: number, body: InsertedPageUpdatePayload) =>
    api.put<InsertedPageItem>(`${base(courseId, materialId)}/${pageId}`, body),

  remove: (courseId: number, materialId: number, pageId: number) =>
    api.delete(`${base(courseId, materialId)}/${pageId}`),

  reorder: (courseId: number, materialId: number, items: InsertedPageReorderItem[]) =>
    api.put<InsertedPagesListResponse>(`${base(courseId, materialId)}/reorder`, { items }),

  candidateQuestions: (
    courseId: number,
    materialId: number,
    params?: CandidateQuestionsParams,
    signal?: AbortSignal,
  ) => {
    const query = new URLSearchParams();
    if (params?.knowledge_point_id) {
      query.set("knowledge_point_id", String(params.knowledge_point_id));
    }
    if (params?.kind && params.kind !== "all") {
      query.set("kind", params.kind);
    }
    if (params?.search?.trim()) {
      query.set("search", params.search.trim());
    }
    if (params?.limit) {
      query.set("limit", String(params.limit));
    }
    const qs = query.toString();
    return api.get<CandidateQuestionsResponse>(
      `${base(courseId, materialId)}/candidate-questions${qs ? `?${qs}` : ""}`,
      signal,
    );
  },

  recommend: (
    courseId: number,
    materialId: number,
    body?: { questions_per_page?: number; randomize?: boolean },
    signal?: AbortSignal,
  ) =>
    api.post<RecommendInsertedPagesResponse>(
      `${base(courseId, materialId)}/recommend`,
      body ?? {},
      signal,
    ),

  applyRecommendations: (
    courseId: number,
    materialId: number,
    items: ApplyRecommendationItem[],
  ) =>
    api.post<ApplyRecommendationsResponse>(
      `${base(courseId, materialId)}/apply-recommendations`,
      { items },
    ),

  aiDraft: (courseId: number, materialId: number, body: AiDraftPayload) =>
    api.post<AiDraftResponse>(`${base(courseId, materialId)}/ai-draft`, body),

  aiDraftBatch: (courseId: number, materialId: number, body: BatchAiDraftPayload) =>
    api.post<BatchAiDraftResponse>(`${base(courseId, materialId)}/ai-draft-batch/jobs`, body),

  batchReview: (courseId: number, materialId: number, id: string, signal?: AbortSignal) =>
    api.get<BatchAiDraftResponse>(`${base(courseId, materialId)}/ai-draft-batch/jobs/${encodeURIComponent(id)}`, signal),

  retryBatch: (courseId: number, materialId: number, id: string, pointId?: number) =>
    api.post<BatchAiDraftResponse>(
      `${base(courseId, materialId)}/ai-draft-batch/jobs/${encodeURIComponent(id)}/retry${pointId ? `?knowledge_point_id=${pointId}` : ""}`,
      {},
    ),

  approveAndInsert: (
    courseId: number,
    materialId: number,
    body: ApproveAndInsertPayload,
  ) =>
    api.post<ApproveAndInsertResponse>(
      `${base(courseId, materialId)}/approve-and-insert`,
      body,
    ),

  approveAndInsertBatch: (
    courseId: number,
    materialId: number,
    items: ApproveAndInsertPayload[],
    requestId?: string,
    draftJobId?: string,
  ) =>
    api.post<ApproveAndInsertBatchResponse>(
      `${base(courseId, materialId)}/approve-and-insert-batch`,
      { items, request_id: requestId, draft_job_id: draftJobId },
    ),

  deduplicate: (courseId: number, materialId: number) =>
    api.post<InsertedPageCleanupResponse>(
      `${base(courseId, materialId)}/deduplicate`,
      {},
    ),

  clearAll: (courseId: number, materialId: number) =>
    api.post<InsertedPageCleanupResponse>(
      `${base(courseId, materialId)}/clear`,
      {},
    ),
};
