export const root = "/teacher/authoring-limits";
export const lanes = { generate: "生成题目", revise: "改题与换题", plan: "智能配题", review: "复审与独立求解" };
export type Lane = keyof typeof lanes;
export type Provider = { parallel: number; rpm: number; tpm: number };
export type TeacherCap = Provider & Record<Lane, number> & {
  teacher: number; job: number; interactive_reserve: number; teacher_day: number; course_day: number;
  providers: Record<string, Provider>;
};
export type TeacherSettings = { revision: number; limits: TeacherCap; providers: Record<string, string> };
export type StudentSettings = {
  revision: number; model_revision: number;
  daily: { user_daily_tokens: number; class_daily_tokens: number; class_daily_requests: number };
  limits: {
    enabled: boolean; user_daily_requests: number; context_window: number; compression_threshold: number;
    output_tokens: number; model_calls: number; tool_calls: number; timeout_seconds: number; request_tokens: number;
  };
};
export type View = "features" | "models" | "classes" | "students";
export type SortKey = "tokens" | "requests" | "budget" | "model_calls" | "failed" | "avg_ms";
export type Numbers = {
  requests: number; failed: number; missing: number; tokens: number | null; input: number | null;
  output: number | null; budget: number; avg_ms: number | null; model_calls: number;
  cached?: number | null; retries?: number; untracked?: number; students?: number; classes?: number; cooldown?: string | null;
};
export type Row = Numbers & {
  provider_id?: string; model?: string; lane?: Lane | "legacy"; classroom_id?: number;
  classroom?: string; course?: string; user_id?: number; student?: string; student_id?: string;
};
export type Metric = "requests" | "budget" | "tokens";
export type Series = Pick<Numbers, Metric> & { date: string };
export type Live = {
  active: Partial<Record<Lane, number>>; waiting: Partial<Record<Lane, number>>;
  parallel: number; lanes: Record<Lane, number>;
};
export type Report = {
  as_of: string; page: number; total: number; summary: Numbers; trend: Series[];
  rows: Row[]; providers?: Record<string, string>; live?: Live;
};
export function format(n?: number | null) {
  return n == null ? "—" : n.toLocaleString("zh-CN");
}
export function seconds(ms?: number | null) {
  return ms == null ? "—" : (ms / 1000).toFixed(2) + " 秒";
}
export function laneLabel(lane: Row["lane"]) {
  return lane && lane !== "legacy" ? lanes[lane] : "早期记录";
}
export function dayKey(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}
export function lastWeek() {
  const now = Date.now() + 8 * 3600000;
  return { start: dayKey(now - 6 * 86400000), end: dayKey(now) };
}
