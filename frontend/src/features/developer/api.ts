import { api } from "../../shared/api";
import type {
  CheckpointInput,
  ContentDestination,
  ExperienceOverview,
  LandmarkKey,
  OpenContentInput,
} from "./types";

/** Bind requests to the identity's class before any asynchronous work begins. */
export function experienceApi(classroomId: number, teacherPreview: boolean) {
  const base = `${teacherPreview ? "/teacher-town" : "/dev"}/experience`;
  const scope = { classroom_id: classroomId };
  const query = `?classroom_id=${classroomId}`;

  return {
    overview: () => api.get<ExperienceOverview>(`${base}${query}`),
    openContent: (body: OpenContentInput) =>
      api.post<ContentDestination>(`${base}/open`, { ...scope, ...body }),
    demoPassMutation: (enabled: boolean) => ({
      path: `${base}/demo-pass`,
      body: { ...scope, enabled },
    }),
    jumpChapterMutation: (chapterId: number, landmark: LandmarkKey = "south_gate") => ({
      path: `${base}/chapter`,
      body: { ...scope, chapter_id: chapterId, landmark },
    }),
    warpMutation: (landmark: LandmarkKey, chapterId?: number) => ({
      path: `${base}/warp`,
      body: { ...scope, landmark, ...(chapterId !== undefined ? { chapter_id: chapterId } : {}) },
    }),
    resetChaptersMutation: (chapterIds: number[]) => {
      if (!chapterIds.length) throw new Error("请至少选择一个要重置的章节");
      return { path: `${base}/reset-chapters`, body: { ...scope, chapter_ids: [...chapterIds] } };
    },
    resetActivityMutation: (activityId: string) => ({
      path: `${base}/reset-activity`,
      body: { ...scope, activity_id: activityId },
    }),
    saveCheckpoint: (body: CheckpointInput) =>
      api.post(`${base}/checkpoints`, { ...scope, ...body }),
    previewCheckpoint: (id: string) =>
      api.get<{ expected: string; name: string }>(`${base}/checkpoints/${id}/preview${query}`),
    deleteCheckpoint: (id: string) =>
      api.request(`${base}/checkpoints/${id}${query}`, { method: "DELETE" }),
    restoreMutation: (id: string, expected: string) => ({
      path: `${base}/checkpoints/${id}/restore`,
      body: { ...scope, expected },
      restore: true,
    }),
    spawnMutation: () => ({ path: `${base}/spawn`, body: scope }),
  };
}
