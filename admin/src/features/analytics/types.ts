import { questionKindLabels, type QuestionKind } from "../../../../shared/questions";
import type { MistakeSource } from "./mistakes/types";

export * from "./mistakes/types";
export * from "./assistant/types";

export interface StageCount {
  completed: number;
  total: number;
}

export interface ChapterStageCount extends StageCount {
  task_count: number;
}

export interface ChapterFunnel {
  id: number;
  title: string;
  order_index: number;
  open_classrooms: number;
  target_students: number;
  threshold_stars?: number | null;
  required_max_stars?: number | null;
  average_stars?: number | null;
  unlocked_boss_count?: number | null;
  stages: Record<"reading" | "objective" | "programming" | "assessment", ChapterStageCount>;
}

export interface ClassroomInsight {
  id: number;
  name: string;
  status?: string;
  student_count: number;
  active_students: number;
  open_chapters: number;
  total_chapters: number;
  required_completed: number;
  required_total: number;
  assessment_submitted: number;
  assessment_expected: number;
  average_score: number | null;
  assistant_messages: number;
  assistant_questions?: number;
}

export interface DifficultQuestion {
  question_id: string;
  title: string;
  kind: string;
  chapter_title: string | null;
  attempts: number;
  learners: number;
  failed_attempts: number;
  accepted_learners: number;
  appended_count: number;
  first_wrong_learners?: number;
  unresolved_learners?: number;
  first_pass_rate?: number | null;
}

export interface AssistantHotspot {
  key: string;
  kind: "material" | "practice" | "learning";
  title: string;
  chapter_title: string | null;
  learners: number;
  sessions: number;
  messages: number;
  questions?: number;
}

export interface AssistantQuestionCounts {
  learning: number;
  practice: number;
  total: number;
}

export type AttentionReason = "not_started" | "below_threshold" | "lagging";

export interface AttentionStudentItem {
  user_id: number;
  student_id: string | null;
  name: string;
  classroom_id: number;
  classroom_name: string;
  reason: AttentionReason;
  required_completed: number;
  required_total: number;
  below_threshold_chapters: number;
  open_chapters: number;
}

export interface AttentionStudentsSummary {
  total: number;
  not_started: number;
  below_threshold: number;
  lagging: number;
  items: AttentionStudentItem[];
}

export interface AssessmentAverage {
  activity_id: string;
  title: string;
  chapter_id: number;
  chapter_title: string;
  expected_students: number;
  tested_students: number;
  graded_students: number;
  average_score: number | null;
  pass_count: number;
  pass_rate: number | null;
}

export interface ClassroomChapterProgress {
  classroom_id: number;
  classroom_name: string;
  student_count: number;
  chapter_id: number;
  chapter_title: string;
  chapter_order: number;
  stages: Record<"reading" | "objective" | "programming" | "assessment", ChapterStageCount>;
}

export interface InsightsScopeEcho {
  classroom_id: number | null;
  scope: "active" | "all";
  room_count: number;
  archived_only: boolean;
}

export interface InsightsOverview {
  name: string;
  teacher: string;
  scope?: InsightsScopeEcho;
  totals: Record<string, number>;
  usage: Record<string, number>;
  assistant: {
    learning: { sessions: number; messages: number };
    practice: { sessions: number; messages: number };
  };
  active_students?: number;
  assistant_students?: number;
  assistant_questions?: AssistantQuestionCounts;
  attention_students?: AttentionStudentsSummary;
  completion?: {
    required_completed: number;
    required_total: number;
    open_classroom_count: number;
    by_stage: Record<string, StageCount>;
  };
  assessment_summary?: {
    expected: number;
    submitted: number;
    graded: number;
    grading: number;
    reopened?: number;
    attention: number;
    average_score: number | null;
    pass_count: number;
  };
  assessment_averages?: AssessmentAverage[];
  classroom_chapters?: ClassroomChapterProgress[];
  chapters?: ChapterFunnel[];
  classrooms?: ClassroomInsight[];
  difficult_questions?: DifficultQuestion[];
  assistant_hotspots?: AssistantHotspot[];
}

export interface AnalyticsClassroomOption {
  id: number;
  name: string;
  status: string;
}

export interface AnalyticsChapterOption {
  id: number;
  title: string;
  order_index: number;
}

export interface PaginatedAnalytics<T> {
  total: number;
  page: number;
  size: number;
  items: T[];
}

export const mistakeSourceLabels: Record<MistakeSource, string> = {
  inline: "随堂练习",
  practice: "普通练习",
  assessment: "单元测验",
};

export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(rate)) return "—";
  const rounded = Math.round(rate * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

export interface ResourceProgress {
  material_id: number;
  read_count: number;
  read_total: number;
  seconds: number;
  required_seconds: number;
}

export interface ActivityStudentResult {
  current?: number;
  total?: number;
  unit?: string;
  resources?: ResourceProgress[];
  completed: boolean;
  stars?: number | null;
  max_stars?: number | null;
  rounds_count?: number;
  latest_accuracy?: number | null;
  repaired_count?: number;
  inline_exercise_total?: number;
  inline_exercise_answered?: number;
  inline_exercise_correct?: number;
  assessment_status?: string;
  reopened?: boolean;
  pending_amendment_count?: number;
  score?: number | null;
  correct_count?: number;
  submitted_at?: string | null;
  accepted?: number;
  assigned?: number;
  appended?: number;
  fraction?: number;
}

export interface ReportStudent {
  id: number;
  student_id: string;
  name: string;
  enrolled: boolean;
}

export type ReportActivityRole = "required" | "optional" | "boss" | "reference";

export interface ReportActivity {
  id: string;
  title: string;
  chapter: string;
  chapter_id?: number;
  chapter_order?: number;
  kind: string;
  material_kind?: string;
  task_role?: ReportActivityRole;
  required?: boolean;
  chapter_threshold_stars?: number | null;
  average_stars?: number | null;
  material_titles: Record<number, string>;
  published?: boolean;
  opened: boolean;
  initial_total?: number;
  completed: number;
  in_progress?: number;
  results: Record<number, ActivityStudentResult>;
}

export interface ReportChapterStarSummary {
  chapter_id: number;
  chapter: string;
  chapter_order?: number;
  opened: boolean;
  required_count: number;
  optional_count: number;
  required_max_stars: number;
  threshold_stars: number;
  boss_count?: number;
  met_threshold_count?: number;
  below_threshold_count?: number;
  skipped_required_count?: number;
}

export interface StudentChapterStarStatus {
  chapter_id: number;
  chapter: string;
  earned_stars: number;
  threshold_stars: number;
  required_max_stars: number;
  boss_unlocked: boolean;
  met_threshold: boolean;
  missing_required_titles?: string[];
}

export interface ClassroomActivityReport {
  total_chapters?: number;
  open_chapters?: number;
  chapter_stars?: ReportChapterStarSummary[];
  student_chapter_stars?: Record<number, StudentChapterStarStatus[]>;
  students: ReportStudent[];
  activities: ReportActivity[];
}

export type ReportActivityAvailability = "open" | "unpublished" | "chapter_unopened";

export function resolveActivityAvailability(
  a: Pick<ReportActivity, "opened" | "published">,
): ReportActivityAvailability {
  if (a.published === false) return "unpublished";
  if (!a.opened) return "chapter_unopened";
  return "open";
}

export function activityAvailabilityLabel(
  availability: ReportActivityAvailability,
): string {
  if (availability === "unpublished") return "未发布";
  if (availability === "chapter_unopened") return "章节未开放";
  return "已开放";
}

export function resolveActivityRole(
  a: Pick<ReportActivity, "kind" | "material_kind" | "task_role" | "required">,
): ReportActivityRole {
  if (a.kind === "assessment") return "boss";
  if (a.task_role === "reference") return "reference";
  if (
    a.kind === "reading" &&
    a.material_kind &&
    !["pdf", "presentation"].includes(a.material_kind.trim().toLowerCase())
  ) {
    return "reference";
  }
  if (a.task_role === "required" || a.task_role === "optional" || a.task_role === "boss") {
    return a.task_role;
  }
  return a.required !== false ? "required" : "optional";
}

export function isProcessStarActivity(
  a: Pick<ReportActivity, "kind" | "material_kind" | "task_role" | "required">,
): boolean {
  const role = resolveActivityRole(a);
  return role === "required" || role === "optional";
}

export function isRequiredActivity(
  a: Pick<ReportActivity, "kind" | "material_kind" | "task_role" | "required">,
): boolean {
  const role = resolveActivityRole(a);
  return role === "required" || role === "boss";
}

export function formatStarGlyphs(stars: number, maxStars = 3): string {
  const clamped = Math.max(0, Math.min(maxStars, Math.floor(stars)));
  if (clamped === 0) return "0★";
  return `${"★".repeat(clamped)}${"☆".repeat(Math.max(0, maxStars - clamped))}`;
}

export const taskKindLabels: Record<string, string> = {
  reading: "资料阅读",
  objective: "客观练习",
  programming: "编程练习",
  practice: "课程练习",
  assessment: "单元测验",
};

export const submissionStatusLabels: Record<string, string> = {
  accepted: "已通过",
  AC: "已通过",
  ac: "已通过",
  wrong_answer: "解答错误",
  wrong: "解答错误",
  runtime_error: "运行错误",
  compile_error: "语法错误",
  time_limit: "运行超时",
  memory_limit: "内存超限",
  prepared: "待评测",
  queued: "排队中",
  dispatching: "评测中",
  running: "运行中",
  infrastructure_error: "服务异常",
  submission_unknown: "待核查",
};

export function questionLabel(kind?: string | null): string {
  if (!kind) return "题目";
  return questionKindLabels[kind as QuestionKind] ?? kind;
}

export function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 100);
}

const CHAPTER_PREFIX_RE =
  /^(?:第\s*[0-9一二三四五六七八九十百千两〇零]+\s*(?:章|单元|讲|课)|Chapter\s+\d+)\s*[：:·\-—\s]*/i;

export function normalizeChapterTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return "";
  let current = trimmed;
  while (true) {
    const match = current.match(CHAPTER_PREFIX_RE);
    if (!match) break;
    const rest = current.slice(match[0].length).trim();
    if (!rest || !CHAPTER_PREFIX_RE.test(rest)) break;
    current = rest;
  }
  return current;
}

export function stripLeadingChapterPrefix(title: string): string {
  const normalized = normalizeChapterTitle(title);
  if (!normalized) return "";
  const match = normalized.match(CHAPTER_PREFIX_RE);
  if (!match) return normalized;
  const rest = normalized.slice(match[0].length).trim();
  return rest || normalized;
}

export function formatChapterLabel(title: string, order?: number | null): string {
  const normalized = normalizeChapterTitle(title);
  if (!normalized) {
    return typeof order === "number" && order > 0 ? `第 ${order} 章` : "";
  }
  if (CHAPTER_PREFIX_RE.test(normalized)) return normalized;
  if (typeof order === "number" && Number.isFinite(order) && order > 0) {
    return `第 ${order} 章 · ${normalized}`;
  }
  return normalized;
}

export function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m} 分 ${rem} 秒` : `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h} 小时 ${rm} 分` : `${h} 小时`;
}

export function gradeLabel(result?: ActivityStudentResult): string {
  if (result?.assessment_status === "reopened" || result?.reopened) return "待补答";
  if (result?.score != null) return String(result.score);
  if (result?.assessment_status === "attention") return "评测异常";
  return result?.assessment_status === "grading" ? "待判定" : "未交";
}

export function activityProgressSummary(result?: ActivityStudentResult): string {
  if (!result) return "未开始";
  if (result.assessment_status || result.reopened) {
    if (result.assessment_status === "reopened" || result.reopened) {
      return result.pending_amendment_count
        ? `待补答（${result.pending_amendment_count} 题）`
        : "待补答";
    }
    return result.score != null ? `${result.score} 分` : gradeLabel(result);
  }
  if (result.stars != null) {
    return `${result.stars}/${result.max_stars ?? 3}★`;
  }
  if (result.completed) return "已完成";
  if (result.accepted !== undefined) {
    return `已通过 ${result.accepted}${result.assigned ? ` / ${result.assigned}` : ""} 题`;
  }
  if (result.current !== undefined && result.total !== undefined) {
    return `${result.current} / ${result.total} ${result.unit ?? ""}`.trim();
  }
  if (result.fraction !== undefined) {
    return `${Math.round(result.fraction * 100)}%`;
  }
  return "进行中";
}
