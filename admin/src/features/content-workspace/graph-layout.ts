import type { Question } from "@/lib/types";
export { taskStage as jobStage, taskTitle as jobTitle } from "./task-presentation";

export type ChapterNode = { id: number; title: string };
export type MaterialNode = { id: number; title: string; kind: string; status: string; chapter_ids: number[] };
export type GraphData = { title: string; chapters: ChapterNode[]; materials: MaterialNode[] };
export type QuestionNode = Pick<Question, "id" | "title" | "kind" | "status">;
export type Job = {
  material_id: number; kind: string; stage: string; queued: boolean; done: number; total: number;
  id?: number | null; run_id?: number | null; started_at?: string | null; percent?: number | null;
  status?: string; running?: boolean; failed?: { page_no?: number; error?: string }[];
  retried?: boolean; superseded?: boolean;
  cancellable?: boolean; retryable?: boolean; retry_note?: string; message?: string;
  progress_unit?: "groups" | "pages" | "steps" | null; position?: string; diagnostic?: string;
  stage_index?: number | null; stage_total?: number | null; stages?: string[]; queue_dismissed?: boolean;
};
// Old jobs without a run record have at most one row per material. A negative key
// keeps those nodes distinct from durable (positive) run IDs.
export const taskNodeId = (job: Job) => job.run_id ?? -job.material_id;
export function pageRanges(pages: number[]) {
  const ranges: [number, number][] = [];
  for (const page of [...new Set(pages)].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && last[1] + 1 === page) last[1] = page;
    else ranges.push([page, page]);
  }
  return ranges.map(([first, last]) => first === last ? first : first + "–" + last).join("、");
}
