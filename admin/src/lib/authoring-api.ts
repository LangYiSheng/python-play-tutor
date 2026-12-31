import { api } from "./api";
import type { Question } from "./types";

export type AuthoringOrigin = "bank" | "lesson" | "objective" | "programming" | "assessment" | "goals";
export type AuthoringDifficulty = "easy" | "medium" | "hard" | "balanced";
export type AuthoringRef =
  | { kind: "point"; point_id: number }
  | { kind: "page" | "quote"; material_id: number; page_no: number; quote?: string; revision?: string };

export interface AuthoringSlotInput {
  id: string;
  chapter_id: number;
  point_id: number | null;
  kind: Question["kind"];
  coding_type?: "fill_code" | "debug" | "design";
  after_page_no?: number;
  note?: string;
  refs?: AuthoringRef[];
}
export interface AuthoringInput {
  request_id: string;
  title: string;
  origin: AuthoringOrigin;
  source: "all_new" | "bank_first";
  difficulty: AuthoringDifficulty;
  requirements: string;
  refs?: AuthoringRef[];
  material_id?: number;
  slots: AuthoringSlotInput[];
  context?: Record<string, unknown>;
  // Omit for a full run, pass [] to save or select just the slots to start.
  generate_ids?: string[];
}

export type AuthoringQuestion = Pick<Question,
  "id" | "kind" | "title" | "prompt" | "options" | "samples" | "source" | "chapter_ids" |
  "knowledge_point_ids" | "hints" | "starter_code" | "structure" | "answer"
>;
export type AuthoringEdit = Partial<Pick<AuthoringQuestion, "title" | "prompt" | "options" | "answer" | "hints">> & { explanation?: string };
export interface AuthoringChecks {
  verification?: "computed" | "manual" | "sandbox" | null;
  ai_review?: { status: "matched" | "attention"; reason?: string } | null;
  blocked_reason?: string | null;
  warnings: string[];
}
export interface AuthoringSlot extends AuthoringSlotInput, AuthoringChecks {
  topic: string;
  evidence_pages?: { material_id: number; page_no: number; excerpt?: boolean; focus?: boolean }[];
  reviewing?: boolean;
  revising?: boolean;
  retrying?: boolean;
  attempts?: number;
  replacement?: boolean;
  has_held_draft?: boolean;
  revision_refs?: AuthoringRef[];
  revision_round?: number;
  revision_history?: { round: number; note: string }[];
  previous_suggestion?: AuthoringQuestion | null;
  suggestion_checks?: AuthoringChecks | null;
  angle: string;
  version: number;
  status: "pending" | "queued" | "running" | "review" | "failed" | "approved" | "cancelled";
  question?: AuthoringQuestion | null;
  suggestion?: AuthoringQuestion | null;
  question_id?: string | null;
  checked: boolean;
  skipped: boolean;
  duplicate?: { id?: string | null; prompt: string; exact: boolean } | null;
  error: string;
}
export interface AuthoringSummary {
  chapter_id?: number | null;
  id: string;
  title: string;
  origin: AuthoringOrigin;
  status: "draft" | "queued" | "running" | "review" | "failed" | "done" | "cancelled";
  total: number;
  completed: number;
  retrying?: number;
  failed: number;
  approved: number;
  review: number;
  checked: number;
  created_at: string;
  updated_at: string;
  revision: number;
}
export interface AuthoringJob extends AuthoringSummary, Omit<AuthoringInput,"title" | "origin" | "slots" | "generate_ids"> {
  plan_revision?: number;
  earlier_requirements?: Array<Pick<AuthoringInput, "requirements" | "difficulty" | "refs"> & { slot_ids: string[] }>;
  slots: AuthoringSlot[];
  usage: { requests: number; input: number; cached: number | null; output: number };
}
export interface AuthoringTemplate { id:string; title:string; text:string; revision:number }
export interface AuthoringPage { material_id:number; page_no:number; text:string; revision:string; needs_digest?:boolean }
export interface AuthoringAction {
  expected_revision?: number;
  expected_plan_revision?: number;
  action: "generate" | "retry" | "regenerate" | "cancel" | "stop" | "check" | "uncheck" |
    "skip" | "unskip" | "keep" | "revise" | "replace" | "accept" | "discard" | "edit" | "approve" | "save" | "ai_review";
  // Always send the versions displayed to the teacher. Only selected slots are affected.
  slots: { id:string; version:number }[];
  request_id: string;
  context?: Record<string, unknown>;
  // Only unsubmitted items follow changes to requirements.
  plan?: Pick<AuthoringInput,"requirements"|"refs"|"difficulty"|"slots">;
  note?: string;
  refs?: AuthoringRef[];
  edit?: AuthoringEdit;
  omit_rounds?: number[];
}

const base = (course: number) => `/teacher/courses/${course}/authoring`;
export const authoringApi = {
  create: (course:number, input:AuthoringInput) =>
    api.post<AuthoringJob>(`${base(course)}/jobs`, input),
  list: (course:number, signal?:AbortSignal) =>
    api.get<{ jobs:AuthoringSummary[] }>(`${base(course)}/jobs`, signal),
  detail: (course:number, id:string, signal?:AbortSignal) =>
    api.get<AuthoringJob>(`${base(course)}/jobs/${encodeURIComponent(id)}`, signal),
  act: (course:number, id:string, input: AuthoringAction) =>
    api.post<AuthoringJob>(`${base(course)}/jobs/${encodeURIComponent(id)}/actions`, input),
  pages: (course:number, material:number, signal?:AbortSignal) =>
    api.get<{pages: AuthoringPage[]}>(`${base(course)}/materials/${material}/pages`, signal),
  templates: (course:number, signal?:AbortSignal) =>
    api.get<{templates: AuthoringTemplate[]}>(`${base(course)}/templates`, signal),
  saveTemplate: (course:number, input:{id?:string;title:string;text:string;revision?:number}) =>
    api.post<AuthoringTemplate>(`${base(course)}/templates`, input),
};
