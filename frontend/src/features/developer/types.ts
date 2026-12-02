import type { Player, Workspace } from "../../shared/types";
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
  status: string;
  unlocked?: boolean;
  required_done?: number;
  required_total?: number;
  completed?: boolean;
}

export interface ExperienceOverview {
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
    questions: number;
  }[];
  checkpoints: { id: string; name: string; created_at: string; valid: boolean }[];
}

export interface OpenContentInput {
  kind: "material" | "activity";
  target: string;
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
}
