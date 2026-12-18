import type { PublicQuestionDefinition } from "../../../shared/questionDefinition";
import type { QuestionKind } from "../../../shared/questions";
import type { QuestionStructure } from "../../../shared/structuredQuestions";
import type {
  ChapterCompiledMap,
  ChapterMapConfig,
  ChapterMapMode,
} from "../../../shared/world/chapterMap";
export interface User {
  id: number;
  student_id: string;
  name: string;
  role: "student" | "teacher" | "admin";
  must_change_password: boolean;
}
export interface Classroom {
  course_id: number;
  id: number;
  name: string;
  teacher_id: number;
  teacher_name?: string;
  join_code?: string;
  status?: "active" | "archived" | "deleted";
}
export interface Student {
  id: number;
  student_id: string;
  name: string;
  must_change_password: boolean;
  disabled: boolean;
}
export interface StudentPreview {
  student_id: string;
  name: string;
  action: "create" | "existing" | "bind";
}
export interface AuthResult {
  access_token: string;
  user: User;
}
export interface CourseInstance {
  id: number;
  teacher_id: number;
  teacher_name?: string;
  package_id: string;
  name: string;
  package_version: string;
  revision: number;
}
export interface Chapter {
  id: number;
  title: string;
  order_index: number;
  owner_id: number | null;
  boss_star_threshold?: number | null;
  map_mode?: ChapterMapMode;
  map_config?: ChapterMapConfig | null;
  map_revision?: number;
}
export interface ChapterMapDetail {
  chapter_id: number;
  course_id: number;
  title: string;
  order_index: number;
  map_mode: ChapterMapMode;
  map_revision: number;
  course_revision: number;
  map_config: ChapterMapConfig | null;
  map_compiled: ChapterCompiledMap | null;
  open_classroom_count: number;
  active_student_count: number;
}
export interface Point {
  id: number;
  chapter_id: number;
  title: string;
  content: Record<string, unknown>;
  owner_id: number | null;
}
export type ObjectivePracticeKind = Exclude<QuestionKind, "python">;
export type MaterialTaskRole = "required" | "optional" | "reference";

export interface ReadingTaskRule {
  scope?: "all" | "range" | "count";
  start_page?: number;
  end_page?: number;
  count?: number;
  minimum_seconds?: number;
}

export interface ChapterMaterialTask {
  material_id: number;
  title: string;
  kind: string;
  task_role: MaterialTaskRole;
  rule: ReadingTaskRule;
  order_index: number;
  inline_exercise_count?: number;
  inline_question_count?: number;
  has_inline_exercises?: boolean;
  page_count?: number;
}

export interface AssessmentAmendmentSummary {
  paused_practices?: number;
  affected_students: number;
  reopened_students: number;
  recalculated_students: number;
  draft_students: number;
  added_count: number;
  modified_count: number;
  removed_count: number;
}

export interface Activity {
  id: string;
  chapter_id: number;
  title: string;
  kind: "lesson" | "reading" | "practice" | "assessment";
  npc_key: string | null;
  assistant_allowed: boolean;
  knowledge_point_ids: number[];
  question_ids: string[];
  required?: boolean;
  order_index?: number;
  practice_kind?: "objective" | "programming";
  practice_rules?: PracticeRules | null;
  published?: boolean;
  owner_id: number | null;
}
export interface PracticeGoal {
  pool_by_kind?: Partial<Record<ObjectivePracticeKind, number>>;
  knowledge_point_id: number;
  total: number;
  by_kind: Partial<Record<ObjectivePracticeKind, number>>;
}
export interface PracticeRules {
  target_seconds?: number;
  student_max_percent?: number;
  goals: PracticeGoal[];
}
export interface Course {
  chapters: Chapter[];
  knowledge_points: Point[];
  activities: Activity[];
  npcs: { key: string; name: string }[];
}
export type MaterialKind =
  | "pdf"
  | "presentation"
  | "video"
  | "markdown"
  | "text"
  | (string & {});

export type MaterialStatus =
  | "ready"
  | "queued"
  | "processing"
  | "failed"
  | "missing"
  | (string & {});

export interface Material {
  id: number;
  title: string;
  kind: MaterialKind;
  status: MaterialStatus;
  error?: string;
  chapter_ids: number[];
  owner_id: number | null;
  has_file?: boolean;
}
export interface QuestionUsageRef {
  kind: "assessment" | "practice" | "inserted_page";
  id: string;
  title: string;
  chapter_id: number | null;
  material_id: number | null;
  after_page_no: number | null;
}

export interface QuestionUsageFields {
  usages: QuestionUsageRef[];
  used_in_assessment: boolean;
  used_in_practice: boolean;
  used_in_inserted_page: boolean;
}

export interface Question extends QuestionUsageFields {
  definition?: PublicQuestionDefinition & {
    chapter_ids: number[];
    knowledge_point_ids: number[];
    references: { material_id: number | null; page_nos: number[]; page_ids: string[] }[];
  };
  answer_key?: {
    answer: unknown;
    release: "after_grading";
    hidden_cases: Question["hidden_cases"];
    explanation?: string | null;
  };
  structure?: QuestionStructure | null;
  hints?: string[];
  starter_code?: string;
  id: string;
  title: string;
  kind: QuestionKind;
  prompt: string;
  options: string[];
  answer: unknown;
  hidden_cases: { input: string; expected_output?: string; output?:string }[];
  samples: { input: string; output?: string; expected_output?:string }[];
  source: Record<string, unknown>;
  source_type: "imported" | "ai_generated";
  status: "draft" | "ready" | "disabled";
  chapter_ids: number[];
  knowledge_point_ids: number[];
  owner_id: number | null;
  content_revision?: number;
  activities?: { id: string; title: string; chapter_id: number; kind?: string }[];
}

export type QuestionCandidate = Pick<
  Question,
  "id" | "title" | "kind" | "status" | "owner_id" | "knowledge_point_ids" | "activities"
> &
  QuestionUsageFields & {
    has_samples: boolean;
    conflicts_with_practice?: boolean;
    conflicts_with_assessment?: boolean;
    prompt_preview?: string;
    difficulty?: string | null;
    coding_type?: string | null;
    usage?: string | null;
  };
