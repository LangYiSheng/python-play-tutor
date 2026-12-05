import type { Player, Workspace, World } from "../../shared/types";
import type { ExperienceClientState } from "../../shared/devTools";

export type DeveloperTab = "stage" | "content" | "progress" | "map-debug";

export type LandmarkKey =
  | "south_gate"
  | "crystal_pillar"
  | "east_gate"
  | "library"
  | "workshop"
  | "arena"
  | "mayor_hall";

export interface ExperienceLandmark {
  key: LandmarkKey;
  label: string;
  description: string;
}

export interface ExperienceChapter {
  id: number;
  order_index?: number;
  title: string;
  available: boolean;
  accessible?: boolean;
  status: string;
  unlocked?: boolean;
  earned_stars?: number;
  threshold_stars?: number | null;
  required_done?: number;
  required_total?: number;
  completed?: boolean;
}

export interface ExperienceOverview {
  demo_pass?: boolean;
  current_chapter_id?: number | null;
  player?: Player;
  landmarks?: ExperienceLandmark[];
  chapters: ExperienceChapter[];
  materials: {
    id: number;
    title: string;
    kind: string;
    status: string;
    pages: number;
    chapters: number[];
  }[];
  activities: {
    id: string;
    chapter_id: number;
    title: string;
    kind: string;
    published: boolean;
    draft_preview?: boolean;
    demo_bypassed?: boolean;
    locked?: boolean;
    lock_reason?: string | null;
    questions: number;
  }[];
  checkpoints: { id: string; name: string; created_at: string; valid: boolean }[];
}

export interface OpenContentInput {
  kind: "material" | "activity";
  target: string;
  chapter_id?: number;
  page_no: number;
  question_no: number;
  video_time: number;
}

export interface CheckpointInput {
  request_id: string;
  name: string;
  client_state: ExperienceClientState;
}

export interface ContentDestination {
  workspace: Workspace;
  world?: World;
}
