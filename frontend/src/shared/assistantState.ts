import type { AnswerValue } from "../../../shared/questions";
import type { JsonValue } from "../../../shared/interactiveValues";
import type { SubmissionStatus } from './types';

export interface AssistantLocalRun {
  question_id: string;
  run_id: string;
  code: string;
  completed_at: string;
  duration_ms: number;
  cases: { stdout: string; error: string; status: SubmissionStatus }[];
  error: string;
  stopped: boolean;
}
export interface AssistantFeedback {
  local_run?: AssistantLocalRun;
  displayed?: 'local_run' | 'submission';
  selected_case?: number;
}
export interface InlineExerciseState {
  chapter_id: number;
  inserted_page_id: number;
  question_id: string;
}
export type InlineExerciseContext = InlineExerciseState;
export interface AssistantState extends AssistantFeedback {
  material_id?: number;
  page_no?: number;
  video_time?: number;
  question_id?: string;
  round_id?: string;
  round_item_id?: number;
  inline_exercise?: InlineExerciseState;
  answer?: AnswerValue;
  code?: string;
  interactive_state?: { available: true; value: JsonValue } | { available: false };
}
export type ReadInteractiveState = (questionId: string) => Promise<JsonValue>;
