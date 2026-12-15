import type { QuestionStructure } from "../../../../../shared/structuredQuestions";
import type {
  AnalyticsChapterOption,
  AnalyticsClassroomOption,
  PaginatedAnalytics,
} from "../types";

export type MistakeSource = "inline" | "practice" | "assessment";
export type MistakeSourceFilter = "all" | MistakeSource;
export type MistakeInclude = "all" | "points" | "questions";
export type MistakeSort =
  | "unresolved"
  | "first_pass"
  | "correction"
  | "wrong_submissions";
export type StarFocus = "unresolved" | "first_wrong" | "first_pass" | "correction";
export type MistakesTab = "map" | "questions";

export interface MistakeSourceRate {
  attempts: number;
  wrong_attempts: number;
  error_rate: number;
}

export interface PairRates {
  pairs: number;
  first_pass_pairs: number;
  mastered_pairs: number;
  first_wrong_pairs: number;
  correctable_first_wrong_pairs: number;
  corrected_pairs: number;
  unresolved_pairs: number;
  first_pass_rate: number | null;
  final_mastery_rate: number | null;
  correction_rate: number | null;
}

export interface PointQuestionRef {
  question_id: string;
  title: string;
  kind: string;
  learners: number;
  unresolved_learners: number;
  first_pass_rate: number | null;
}

export interface MistakeSummary {
  total_wrong_attempts: number;
  total_attempts: number;
  overall_error_rate: number;
  affected_students: number;
  wrong_question_count: number;
  weak_kp_count: number;
  by_source: Record<MistakeSource, MistakeSourceRate>;
  students?: number;
  question_count?: number;
  first_wrong_students?: number;
  unresolved_students?: number;
  point_count?: number;
  unresolved_kp_count?: number;
  unlinked_question_count?: number;
  rates?: PairRates;
  by_source_rates?: Record<MistakeSource, PairRates>;
}

export interface MistakeKnowledgePoint {
  knowledge_point_id: number;
  knowledge_point_title: string;
  chapter_id: number;
  chapter_title: string;
  chapter_order?: number;
  retired?: boolean;
  low_sample?: boolean;
  material_id: number | null;
  material_title: string | null;
  pages: number[];
  review_page_no: number | null;
  total_attempts: number;
  wrong_attempts: number;
  error_rate: number;
  learners: number;
  wrong_learners: number;
  question_count: number;
  wrong_question_count?: number;
  first_wrong_learners?: number;
  unresolved_learners?: number;
  mastered_learners?: number;
  by_source: Record<MistakeSource, number>;
  rates?: PairRates;
  by_source_rates?: Record<MistakeSource, PairRates>;
  top_questions?: PointQuestionRef[];
}

export interface MistakeQuestionItem {
  question_id: string;
  title: string;
  kind: string;
  retired?: boolean;
  prompt: string;
  options: unknown[];
  structure?: QuestionStructure | null;
  answer?: string | boolean | string[] | null;
  difficulty: string;
  explanation: string;
  chapter_id: number | null;
  chapter_title: string | null;
  knowledge_points: Array<{ id: number; title: string }>;
  material_id: number | null;
  material_title: string | null;
  page_no: number | null;
  total_attempts: number;
  wrong_attempts: number;
  error_rate: number;
  learners: number;
  accepted_learners: number;
  wrong_learners: number;
  appended_count: number;
  sources: MistakeSource[];
  by_source: Record<MistakeSource, { attempts: number; wrong: number }>;
  low_sample?: boolean;
  first_wrong_learners?: number;
  unresolved_learners?: number;
  corrected_learners?: number;
  rates?: PairRates;
  by_source_rates?: Record<MistakeSource, PairRates>;
}

export interface MistakesReport {
  course_id: number;
  classroom_id: number | null;
  scope?: "active" | "all";
  source: MistakeSourceFilter;
  classrooms: AnalyticsClassroomOption[];
  chapters: AnalyticsChapterOption[];
  summary: MistakeSummary;
  knowledge_points: MistakeKnowledgePoint[];
  questions: PaginatedAnalytics<MistakeQuestionItem>;
}
