import type {
  AnalyticsChapterOption,
  AnalyticsClassroomOption,
  PaginatedAnalytics,
} from "../types";

export type AssistantScene = "learning" | "practice";
export type AssistantSceneFilter = "all" | AssistantScene;
export type AssistantView =
  | "full"
  | "overview"
  | "pages"
  | "questions"
  | "students"
  | "messages";
export type AssistantTab = "overview" | "pages" | "questions" | "students" | "messages";
export type TrendRange = "7" | "30" | "all";
export type TrendGranularity = "day" | "week";
export type QuestionSourceFilter = "inline" | "practice";
export type PageSort = "questions" | "students" | "page" | "recent";
export type QuestionHotspotSort = "questions" | "students" | "recent";
export type StudentSort = "questions" | "recent" | "sessions";

export interface AssistantStatsSummary {
  total_questions: number;
  total_sessions: number;
  asking_students: number;
  enrolled_asking_students?: number;
  learning_questions: number;
  practice_questions: number;
  inline_exercise_questions: number;
  roster_students?: number;
  recent_7d_questions?: number;
  page_hotspot_count?: number;
  question_hotspot_count?: number;
}

export interface AssistantPageHotspot {
  material_id: number;
  material_title: string | null;
  page_no: number;
  chapter_title: string | null;
  question_count: number;
  student_count: number;
  session_count: number;
}

export interface AssistantPageHotspotItem extends AssistantPageHotspot {
  chapter_id: number | null;
  last_asked_at: string;
}

export interface AssistantQuestionHotspot {
  question_id: string;
  question_title: string | null;
  question_kind: string | null;
  source: QuestionSourceFilter;
  activity_title: string | null;
  material_id: number | null;
  page_no: number | null;
  chapter_title: string | null;
  question_count: number;
  student_count: number;
  session_count: number;
}

export interface AssistantQuestionHotspotItem extends AssistantQuestionHotspot {
  chapter_id: number | null;
  activity_id: string | null;
  last_asked_at: string;
}

export interface AssistantStudentStat {
  user_id: number;
  student_id: string | null;
  name: string;
  classroom_id: number;
  classroom_name: string;
  question_count: number;
  session_count: number;
  learning_count: number;
  practice_count: number;
  last_asked_at: string;
}

export interface AssistantStudentItem extends AssistantStudentStat {
  inline_count: number;
}

export interface AssistantMessageItem {
  id: string;
  session_id: string;
  created_at: string;
  user_id: number;
  student_id: string | null;
  student_name: string;
  classroom_id: number;
  classroom_name: string;
  scene: AssistantScene;
  material_id: number | null;
  material_title: string | null;
  page_no: number | null;
  activity_id: string | null;
  activity_title: string | null;
  question_id: string | null;
  question_title: string | null;
  is_inline_exercise: boolean;
  content: string;
  reply?: string | null;
  reply_status?: string | null;
}

export interface MaterialAskSummary {
  material_id: number;
  material_title: string;
  chapter_id: number | null;
  chapter_title: string | null;
  question_count: number;
  student_count: number;
  page_count: number;
  total_pages: number | null;
}

export interface PageHistogramPoint {
  page_no: number;
  question_count: number;
  student_count: number;
}

export interface ChapterAskSummary {
  chapter_id: number;
  chapter_title: string;
  chapter_order: number;
  question_count: number;
  student_count: number;
}

export interface TrendPoint {
  start: string;
  learning: number;
  inline: number;
  practice: number;
  students: number;
}

export interface TrendSeries {
  granularity: TrendGranularity;
  items: TrendPoint[];
}

export interface StudentBucket {
  key: string;
  label: string;
  count: number;
}

export interface AssistantStatsReport {
  course_id: number;
  classroom_id: number | null;
  scope?: "active" | "all";
  scene: AssistantSceneFilter;
  view?: AssistantView;
  classrooms: AnalyticsClassroomOption[];
  chapter_options?: AnalyticsChapterOption[];
  summary: AssistantStatsSummary;
  page_hotspots?: AssistantPageHotspot[];
  question_hotspots?: AssistantQuestionHotspot[];
  students?: AssistantStudentStat[];
  messages?: PaginatedAnalytics<AssistantMessageItem>;
  trend?: TrendSeries;
  chapters?: ChapterAskSummary[];
  materials?: MaterialAskSummary[];
  page_histogram?: PageHistogramPoint[] | null;
  page_items?: PaginatedAnalytics<AssistantPageHotspotItem>;
  question_items?: PaginatedAnalytics<AssistantQuestionHotspotItem>;
  student_items?: PaginatedAnalytics<AssistantStudentItem>;
  buckets?: StudentBucket[];
}
