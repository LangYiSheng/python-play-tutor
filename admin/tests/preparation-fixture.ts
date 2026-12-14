import type { ChapterReadiness } from "@/lib/preparation";

export function readiness(id: number, flags: string, todoCount?: number): ChapterReadiness {
  const [deck, script, audio, inserted, practice, assessment] = [...flags].map((v) => v === "1");
  const done = flags.split("1").length - 1;
  return {
    id, title: "第" + id + "章", order_index: id, done_count: done,
    percent: Math.round(done * 100 / 6), todo_count: todoCount ?? 6 - done,
    checks: { deck, script, audio, inserted, practice, assessment },
  };
}

export function overview(onboarding: unknown, chapters = [readiness(1, "100011")], draftCount = 0) {
  return { onboarding, chapters, draft_activity_count: draftCount, failed_job_count: 0, failed_jobs: [],
    releases_by_classroom: {}, review_summary: { question_count: 0, narration_count: 0, material_count: 0, total: 0 } };
}

export function teachingTodo(label: string, material?: { id: number; title: string }, waiting = false) {
  return { label, material_id: material?.id ?? null, material_title: material?.title ?? null, requires_deck: waiting };
}

export function teachingChapter(id: number, title: string, flags = "111111", todos: ReturnType<typeof teachingTodo>[] = []) {
  const summary = readiness(id, flags, todos.length);
  return {
    ...summary, title, todo_items: todos, boss_star_threshold: null,
    required_material_count: Number(summary.checks.deck), optional_material_count: 0,
    required_practice_count: Number(summary.checks.practice), optional_practice_count: 0,
    assessment_count: Number(summary.checks.assessment), knowledge_point_count: 0,
  };
}
