import { api, ApiError } from "../../shared/api";

export type SubmittedInlineAnswer = string | boolean | string[];
export type InlineAnswerValue = SubmittedInlineAnswer | null;

export interface StudentKnowledgeSegment {
  knowledge_point_id: number;
  title: string;
  section: string;
  pages: number[];
  start_page: number;
  end_page: number;
}

export interface StudentInlineAttempt {
  id: string;
  attempt_no: number;
  is_first_attempt: boolean;
  answer?: InlineAnswerValue;
  is_correct: boolean;
  status: "accepted" | "wrong_answer";
  feedback: { status: string; detail: string; explanation?: string };
  created_at: string;
  question_id?: string;
  inserted_page_id?: number | null;
}

export type InlineQuestionKind =
  | "single_choice"
  | "multiple_choice"
  | "boolean"
  | "fill";

export interface StudentInlineQuestion {
  id: string;
  title: string;
  kind: InlineQuestionKind;
  prompt: string;
  options: string[];
  hints?: string[];
  source_page_no?: number | null;
  latest_attempt: StudentInlineAttempt | null;
  attempt_count: number;
  ever_correct: boolean;
  first_attempt_correct?: boolean | null;
  had_wrong_attempt?: boolean;
}

export interface StudentInsertedPageProgress {
  total_questions: number;
  answered_questions: number;
  correct_questions: number;
  completed: boolean;
  all_correct: boolean;
  has_wrong: boolean;
}

export interface StudentInsertedPage {
  id: number;
  after_page_no: number;
  sort_order: number;
  block_type: "exercise" | string;
  title: string;
  knowledge_point_id: number | null;
  knowledge_point_title: string | null;
  review_page_no: number | null;
  questions: StudentInlineQuestion[];
  progress: StudentInsertedPageProgress;
}

export interface StudentInsertedPagesPayload {
  material_id: number;
  knowledge_segments: StudentKnowledgeSegment[];
  items: StudentInsertedPage[];
}

export interface SubmitInsertedPageRequest {
  classroom_id: number;
  chapter_id: number;
  question_id: string;
  answer: SubmittedInlineAnswer;
  idempotency_key: string;
}

export interface SubmitInsertedPageResult {
  attempt: StudentInlineAttempt;
  review_page_no: number | null;
  knowledge_point_id: number | null;
  knowledge_point_title: string | null;
  page_progress: StudentInsertedPageProgress;
  reading_stars?: number;
  chapter_stars_earned?: number;
  boss_unlocked?: boolean;
  inline_exercise_total?: number;
  inline_exercise_answered?: number;
  inline_exercise_correct?: number;
  reading_next_star_hint?: string | null;
}

type RawAttempt = Omit<StudentInlineAttempt, "status"> & {
  status?: "accepted" | "wrong_answer";
};

function normalizeAttempt(
  attempt: RawAttempt | null | undefined,
  fallbackAnswer?: InlineAnswerValue,
  fallbackPageId?: number,
  fallbackQuestionId?: string,
): StudentInlineAttempt | null {
  if (!attempt || typeof attempt !== "object") return null;
  const accepted =
    attempt.status === "accepted" ||
    attempt.is_correct === true ||
    attempt.feedback?.status === "accepted";
  return {
    ...attempt,
    ...(attempt.answer === undefined && fallbackAnswer !== undefined
      ? { answer: fallbackAnswer }
      : {}),
    ...(attempt.inserted_page_id === undefined && fallbackPageId !== undefined
      ? { inserted_page_id: fallbackPageId }
      : {}),
    ...(attempt.question_id === undefined && fallbackQuestionId !== undefined
      ? { question_id: fallbackQuestionId }
      : {}),
    is_correct: accepted,
    status: accepted ? "accepted" : "wrong_answer",
    feedback: {
      status: attempt.feedback?.status ?? (accepted ? "accepted" : "wrong_answer"),
      detail: attempt.feedback?.detail ?? "",
      ...(attempt.feedback?.explanation
        ? { explanation: attempt.feedback.explanation }
        : {}),
    },
  };
}

function emptyPayload(materialId: number): StudentInsertedPagesPayload {
  return {
    material_id: materialId,
    knowledge_segments: [],
    items: [],
  };
}

function shouldFallbackEmptyInsertedPages(cause: unknown): boolean {
  if (cause instanceof ApiError) {
    return cause.status === 404;
  }
  return (
    Boolean(cause) &&
    typeof cause === "object" &&
    "status" in (cause as object) &&
    (cause as { status?: unknown }).status === 404
  );
}

const VALID_INLINE_QUESTION_KINDS = new Set([
  "single_choice",
  "multiple_choice",
  "boolean",
  "fill",
]);

function isValidInsertedPageProgress(value: unknown): value is StudentInsertedPageProgress {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<StudentInsertedPageProgress>;
  return (
    typeof p.total_questions === "number" &&
    Number.isInteger(p.total_questions) &&
    p.total_questions >= 0 &&
    typeof p.answered_questions === "number" &&
    Number.isInteger(p.answered_questions) &&
    p.answered_questions >= 0 &&
    typeof p.correct_questions === "number" &&
    Number.isInteger(p.correct_questions) &&
    p.correct_questions >= 0 &&
    p.correct_questions <= p.answered_questions &&
    p.answered_questions <= p.total_questions &&
    typeof p.completed === "boolean" &&
    typeof p.all_correct === "boolean" &&
    typeof p.has_wrong === "boolean"
  );
}

function isValidInsertedPageQuestion(value: unknown): value is StudentInlineQuestion {
  if (!value || typeof value !== "object") return false;
  const q = value as Partial<StudentInlineQuestion>;
  if (
    typeof q.id !== "string" ||
    !q.id ||
    typeof q.kind !== "string" ||
    !VALID_INLINE_QUESTION_KINDS.has(q.kind) ||
    typeof q.prompt !== "string"
  ) {
    return false;
  }
  if (
    (q.kind === "single_choice" || q.kind === "multiple_choice") &&
    (!Array.isArray(q.options) || q.options.some((opt: unknown) => typeof opt !== "string"))
  ) {
    return false;
  }
  return true;
}

export async function fetchInsertedPages(
  materialId: number,
  classroomId: number | null | undefined,
  chapterId: number | null | undefined,
  signal?: AbortSignal,
): Promise<StudentInsertedPagesPayload> {
  if (!materialId || classroomId === null || classroomId === undefined) {
    return emptyPayload(materialId);
  }
  try {
    const query =
      typeof chapterId === "number" && chapterId > 0
        ? `classroom_id=${classroomId}&chapter_id=${chapterId}`
        : `classroom_id=${classroomId}`;
    const path = `/materials/${materialId}/inserted-pages?${query}`;
    const raw = await (signal
      ? api.get<Partial<StudentInsertedPagesPayload> | undefined>(path, signal)
      : api.get<Partial<StudentInsertedPagesPayload> | undefined>(path));
    if (
      !raw ||
      typeof raw !== "object" ||
      typeof raw.material_id !== "number" ||
      raw.material_id !== materialId ||
      (raw.knowledge_segments !== undefined && !Array.isArray(raw.knowledge_segments)) ||
      !Array.isArray(raw.items) ||
      raw.items.some(
        (page) =>
          !page ||
          typeof page !== "object" ||
          typeof page.id !== "number" ||
          typeof page.after_page_no !== "number" ||
          !Array.isArray(page.questions) ||
          page.questions.some((q) => !isValidInsertedPageQuestion(q)) ||
          !isValidInsertedPageProgress(page.progress),
      )
    ) {
      throw new Error("随堂练习数据格式异常，请重试");
    }
    const knowledgeSegments = Array.isArray(raw.knowledge_segments)
      ? raw.knowledge_segments
      : [];
    const items = raw.items.map((page) => ({
      ...page,
      questions: page.questions.map((question) => {
        const latest = normalizeAttempt(
          question.latest_attempt,
          undefined,
          page.id,
          question.id,
        );
        const attemptCount =
          typeof question.attempt_count === "number"
            ? question.attempt_count
            : latest
              ? latest.attempt_no
              : 0;
        let firstAttemptCorrect: boolean | null | undefined;
        if (
          typeof question.first_attempt_correct === "boolean" ||
          question.first_attempt_correct === null
        ) {
          firstAttemptCorrect = question.first_attempt_correct;
        } else if (latest !== null) {
          if (
            (attemptCount === 1 &&
              latest.attempt_no === 1 &&
              latest.is_first_attempt !== false) ||
            latest.attempt_no === 1 ||
            latest.is_first_attempt === true
          ) {
            firstAttemptCorrect = latest.is_correct;
          }
        }

        let hadWrongAttempt: boolean | undefined;
        if (typeof question.had_wrong_attempt === "boolean") {
          hadWrongAttempt = question.had_wrong_attempt;
        } else if (latest !== null && !latest.is_correct) {
          hadWrongAttempt = true;
        } else if (firstAttemptCorrect === false) {
          hadWrongAttempt = true;
        } else if (firstAttemptCorrect === true && attemptCount === 1) {
          hadWrongAttempt = false;
        }

        return {
          ...question,
          attempt_count: attemptCount,
          options: Array.isArray(question.options) ? question.options : [],
          latest_attempt: latest,
          ...(firstAttemptCorrect !== undefined
            ? { first_attempt_correct: firstAttemptCorrect }
            : {}),
          ...(hadWrongAttempt !== undefined
            ? { had_wrong_attempt: hadWrongAttempt }
            : {}),
        };
      }),
    }));
    return {
      material_id: raw.material_id,
      knowledge_segments: knowledgeSegments,
      items,
    };
  } catch (cause) {
    if (shouldFallbackEmptyInsertedPages(cause)) {
      return emptyPayload(materialId);
    }
    throw cause;
  }
}

export async function submitInsertedPageAnswer(
  materialId: number,
  pageId: number,
  payload: SubmitInsertedPageRequest,
): Promise<SubmitInsertedPageResult> {
  const result = await api.post<SubmitInsertedPageResult>(
    `/materials/${materialId}/inserted-pages/${pageId}/submit`,
    {
      classroom_id: payload.classroom_id,
      chapter_id: payload.chapter_id,
      question_id: payload.question_id,
      answer: payload.answer,
      idempotency_key: payload.idempotency_key,
    },
  );
  const normalizedAttempt = normalizeAttempt(
    result.attempt,
    payload.answer,
    pageId,
    payload.question_id,
  )!;
  return {
    ...result,
    attempt: normalizedAttempt,
  };
}
