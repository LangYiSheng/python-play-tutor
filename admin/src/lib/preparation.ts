import type { ChapterPrepCheckKey } from "@/features/chapter-studio/chapter-prep-summary";
import type { OnboardingSummary } from "@/pages/course-guide";
import type { ChapterRelease } from "./chapter-release";
import type { CourseStudioJobKind, CourseVideoItem } from "./course-studio-api";
import type { ChapterMaterialTask } from "./types";

export interface ChapterReadiness {
  id: number;
  title: string;
  order_index: number;
  percent: number;
  done_count: number;
  todo_count: number;
  checks: Record<ChapterPrepCheckKey, boolean>;
}

export interface PreparationSummary {
  chapters: ChapterReadiness[];
  releases_by_classroom: Record<string, ChapterRelease[]>;
}

export interface OverviewSummary extends PreparationSummary {
  onboarding: OnboardingSummary;
  draft_activity_count: number;
  failed_job_count: number;
  failed_jobs: {
    id: string;
    kind: CourseStudioJobKind;
    status: "failed" | "interrupted";
    message: string;
    error: string;
  }[];
  review_summary: {
    total: number;
    material_count: number;
    narration_count: number;
    question_count: number;
  };
}

export interface StudioSummary extends PreparationSummary {
  videos: CourseVideoItem[];
  material_tasks_by_chapter: Record<string, ChapterMaterialTask[]>;
}

export function releaseMap(summary: PreparationSummary | null) {
  return new Map(
    Object.entries(summary?.releases_by_classroom ?? {}).map(([id, releases]) => [Number(id), releases]),
  );
}
