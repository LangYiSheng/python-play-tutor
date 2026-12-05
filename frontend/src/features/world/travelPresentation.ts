import type { ChapterTravelPreview } from "../../game/world/types";
import type { TaskChapter } from "../../shared/chapterTasks";
import type { Chapter, ChapterTravel } from "../../shared/types";

export function isFirstVisit(i: {
  mode: ChapterTravel["mode"];
  targetId: number | null;
  currentId: number | null;
  seen: ReadonlySet<number>;
  task?: Pick<TaskChapter, "earned_stars" | "chapter_cleared"> | null;
}): boolean {
  if (i.mode === "prev_chapter") return false;
  if (i.targetId == null || i.targetId === i.currentId) return false;
  if (i.seen.has(i.targetId)) return false;
  if (!i.task) return false;
  return i.task.earned_stars === 0 && !i.task.chapter_cleared;
}

export function prewarmFor(
  ch?: Chapter | null,
): ChapterTravelPreview["prewarm"] {
  if (!ch || ch.map_mode !== "procedural" || !ch.map_config) return null;
  return {
    chapterId: ch.id,
    mapRevision: ch.map_revision ?? 0,
    orderIndex: ch.order_index,
    title: ch.title,
    config: ch.map_config,
  };
}
