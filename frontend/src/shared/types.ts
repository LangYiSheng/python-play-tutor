import type { GradingReceipt, PublicQuestionDefinition } from "../../../shared/questionDefinition";
import type { QuestionKind, AnswerValue } from "../../../shared/questions";
import type { PublicTest, QuestionStructure, ReturnValue } from "../../../shared/structuredQuestions";
import type {
  ChapterMapConfig,
  ChapterMapMode,
  ChapterMapWorldPayload,
} from "../../../shared/world/chapterMap";
import type {
  CottageDecorState,
  MarketAppearance,
  MarketOverview,
  MarketWallet,
} from "./marketTypes";

export type UserRole = "student" | "teacher" | "admin";

export interface User {
  id: number;
  student_id: string;
  name: string;
  role: UserRole;
  dev_tools_enabled?: boolean;
  town_preview?: boolean;
  must_change_password?: boolean;
}

export interface Classroom {
  id: number;
  name: string;
  course_name?: string | null;
  teacher_id: number;
  teacher_name?: string;
  join_code?: string;
}

export interface Player {
  map_key: string;
  tile_x: number;
  tile_y: number;
  direction: string;
  map_revision?: number;
  relocated?: boolean;
}

export interface PendingAmendment {
  chapter_id: number;
  chapter_title: string;
  activity_ids: string[];
  pending_question_count: number;
}

export interface WorldPositionResponse extends Player {
  relocated?: boolean;
  relocated_reason?: string | null;
  world?: World;
}

export interface WorldTransitionResponse {
  player: Player;
  world: World;
  relocated?: boolean;
}

export interface WorldChapterTravelResponse {
  player: Player;
  world: World;
  current_chapter_id: number | null;
  relocated?: boolean;
}

export interface ChapterTasksResponse {
  demo_pass?: boolean;
  pending_amendment?: PendingAmendment | null;
  chapters: import("./chapterTasks").TaskChapter[];
  player_position?: Player & { chapter_id: number | null };
  wallet?: MarketWallet;
}

export interface StoryDialogue {
  id: string;
  text: string;
  speaker?: string;
  portrait?: string;
  choices?: { id: string; label: string }[];
}

export interface Npc {
  key: string;
  stable_id?: string;
  name: string;
  map_key: string;
  tile_x: number;
  tile_y: number;
  portrait: string;
  direction: string;
  sprite: { id: string; url: string; frame_width: number; frame_height: number };
}

export interface Chapter {
  id: number;
  title: string;
  order_index: number;
  available: boolean;
  map_mode?: ChapterMapMode;
  map_config?: ChapterMapConfig | null;
  map_revision?: number;
}

export interface CharacterIdentity {
  key: string;
  name: string;
  portrait: string;
  sprite: Npc["sprite"];
}

export interface World {
  demo_pass?: boolean;
  relocated?: boolean;
  relocated_reason?: string | null;
  pending_amendment?: PendingAmendment | null;
  current_chapter_id?: number | null;
  unlocked_chapter_ids?: number[];
  default_role: CharacterIdentity | null;
  player: Player;
  npcs: Npc[];
  chapters: Chapter[];
  flags: string[];
  building_access?: Record<string, BuildingAccess>;
  building_unlock?: string[];
  chapter_map?: ChapterMapWorldPayload | null;
  market?: MarketOverview | null;
  wallet?: MarketWallet | null;
  appearance?: MarketAppearance | null;
  cottage_decor?: CottageDecorState | null;
}

export interface BuildingAccess {
  enabled: boolean;
  unlocked: boolean;
  can_enter: boolean;
  blocked_message: string;
}

export interface Page {
  id: string | number;
  page_no: number;
  title: string;
  text: string;
}

export type MaterialKind = "pdf" | "presentation" | "video" | "text";
export type MaterialStatus = "queued" | "processing" | "ready" | "failed" | "missing";

export interface Material {
  id: number;
  title: string;
  kind: MaterialKind;
  status: MaterialStatus;
  pages: Page[];
  media_url?: string | null;
  notice?: string;
  chapter_id?: number;
  chapter_ids?: number[];
  duration_seconds?: number | null;
  task_role?: "required" | "optional" | "reference";
}

export interface Question {
  definition?: PublicQuestionDefinition;
  content_revision?: number;
  structure?: QuestionStructure | null;
  hints?: string[];
  starter_code?: string;
  source?: Record<string, unknown>;
  id: string;
  title: string;
  kind: QuestionKind;
  prompt: string;
  options: string[];
  samples: { input: string; output: string }[];
}

export type QuestionOutlineState =
  | "unanswered"
  | "answered"
  | "accepted"
  | "wrong"
  | "pending";

export interface WeakKnowledgePoint {
  id: number;
  title: string;
  wrong_count: number;
}

export interface PracticeRoundItemFeedback extends StructuredFeedback {
  status?: SubmissionStatus;
  detail?: string;
  correct_answer?: string;
  explanation?: string;
  author_nickname?: string;
  source_material_id?: number | null;
  source_page_no?: number | null;
}

export interface PracticeRoundItemPayload {
  question_revision?: number | null;
  id: number;
  position: number;
  slot_index: number;
  depth: 0 | 1;
  parent_item_id: number | null;
  question_id: string;
  knowledge_point_id: number | null;
  source_material_id: number | null;
  source_page_no: number | null;
  status: "unanswered" | "accepted" | "wrong";
  submission_id: string | null;
  submitted_answer?: AnswerValue;
  feedback?: PracticeRoundItemFeedback | null;
  repaired?: boolean;
}

export interface PracticeRoundPayload {
  id: string;
  mode: "standard" | "weak_recovery" | "arena";
  round_no: number;
  status: "in_progress" | "completed" | "abandoned";
  grants_stars: boolean;
  base_round_id: string | null;
  correct_count: number;
  total_count: number;
  answered_count: number;
  stars_earned: number | null;
  base_effective_correct?: number | null;
  base_total_count?: number | null;
  items: PracticeRoundItemPayload[];
  filters?: ArenaFilters;
}

export interface StartPracticeRoundResponse {
  round: PracticeRoundPayload;
  questions: Question[];
  best_stars: number;
}

export interface CodingQuestionProgress {
  passed_count: number;
  total_count: number;
  accepted: boolean;
}

export interface CodingProgress {
  passed_ratio: number;
  accepted_count: number;
  total_count: number;
  by_question: Record<string, CodingQuestionProgress>;
}

export type ArenaDifficulty = "易" | "中" | "难";

export interface ArenaFilters {
  chapter_ids?: number[];
  knowledge_point_ids?: number[];
  difficulty?: ArenaDifficulty | null;
  kinds?: QuestionKind[];
}

export interface ArenaSessionPayload extends PracticeRoundPayload {
  mode: "arena";
  grants_stars: false;
  filters?: ArenaFilters;
}

export interface ArenaOptionsResponse {
  chapters: { id: number; title: string; order_index?: number }[];
  knowledge_points: { id: number; chapter_id: number; title: string }[];
  difficulties: ArenaDifficulty[];
  kinds: QuestionKind[];
  active_session: ArenaSessionPayload | null;
  active_questions?: Question[];
}

export interface ArenaBatchResponse {
  session: ArenaSessionPayload;
  questions: Question[];
  exhausted: boolean;
}

export interface ArenaSubmitResponse extends Submission {
  grants_stars: false;
  submission?: Submission;
  item?: PracticeRoundItemPayload;
  session?: ArenaSessionPayload;
}

export type ActivityKind = "practice" | "assessment";

export interface Activity {
  knowledge_points?: { id: number; title: string }[];
  role: CharacterIdentity | null;
  id: string;
  chapter_id: number;
  title: string;
  kind: ActivityKind;
  npc_key: string | null;
  assistant_allowed: boolean;
  questions: Question[];
  practice_mode?: "fixed" | "knowledge";
  best_stars?: number;
  active_round?: PracticeRoundPayload | null;
  latest_round?: PracticeRoundPayload | null;
  can_restart?: boolean;
  can_weak_recovery?: boolean;
  repairable_count?: number;
  recovery_unavailable_reason?: "no_unseen" | "insufficient_for_star" | null;
  recovery_unseen_count?: number;
  weak_knowledge_points?: WeakKnowledgePoint[];
  coding_progress?: CodingProgress | null;
}

export type SubmissionStatus =
  | "prepared"
  | "dispatching"
  | "submission_unknown"
  | "queued"
  | "running"
  | "accepted"
  | "wrong_answer"
  | "time_limit"
  | "memory_limit"
  | "compile_error"
  | "runtime_error"
  | "infrastructure_error";

export interface PublicSampleResult {
  status: Exclude<
    SubmissionStatus,
    "prepared" | "dispatching" | "submission_unknown"
  >;
  stdout: string;
  stderr: string;
  compile_output: string;
}

export interface StructuredFeedback {
  input_expected?: ReturnValue;
  program_correct?: boolean;
  probe_valid?: boolean;
  cases?: (PublicTest & {
    status: "accepted" | "wrong_answer" | "runtime_error" | "compile_error";
    actual?: ReturnValue;
    error_type?: string;
    A?: ReturnValue;
    B?: ReturnValue;
  })[];
}

export interface SubmissionFeedback extends StructuredFeedback {
  source?: "browser_practice";
  passed_count?: number;
  total_count?: number;
  detail?: string;
  explanation?: string;
  author_nickname?: string;
  correct_answer?: string;
  source_material_id?: number | null;
  source_page_no?: number | null;
  status?: SubmissionStatus;
  samples?: PublicSampleResult[];
}

export interface ChapterStarsReceipt {
  earned_stars: number;
  threshold_stars: number;
  boss_unlocked: boolean;
}

export interface Submission {
  question_revision?: number | null;
  grading?: GradingReceipt;
  id: string;
  activity_id: string;
  question_id: string;
  mode: "run" | "submit";
  status: SubmissionStatus;
  feedback: SubmissionFeedback;
  created_at: string;
  round_id?: string | null;
  round_item_id?: number | null;
  practice_mode?: "standard" | "weak_recovery" | "arena" | null;
  appended_item?: PracticeRoundItemPayload | null;
  appended_question?: Question | null;
  round_settled?: boolean;
  stars_earned?: number;
  best_stars?: number;
  base_effective_correct?: number | null;
  base_total_count?: number | null;
  chapter_stars?: number | ChapterStarsReceipt | null;
  coding_progress?: CodingProgress | null;
  round?: PracticeRoundPayload | null;
}

export interface AssessmentAnswer {
  question_id: string;
  answer?: AnswerValue;
  code?: string | null;
}

export interface AssessmentWeakTask {
  id: string;
  title: string;
  kind: import("./chapterTasks").TaskKind;
  stars: number;
  max_stars: number;
  next_star_hint?: string | null;
}

export interface AssessmentPreparationChecklist {
  earned_stars: number;
  threshold_stars: number;
  weak_tasks: AssessmentWeakTask[];
}

export interface AssessmentKnowledgeScore {
  id: number;
  title: string;
  correct_count: number;
  total_count: number;
}

export interface AssessmentAttempt {
  id: string | null;
  status: "draft" | "reopened" | "grading" | "graded" | "attention";
  revision: number;
  expected_question_revisions?: Record<string, number>;
  locked: boolean;
  question_ids: string[];
  locked_question_ids?: string[];
  editable_question_ids?: string[];
  amended_reasons?: Record<string, "added" | "modified">;
  answers: AssessmentAnswer[];
  results: Submission[];
  correct_count: number;
  total: number;
  score: number | null;
  max_score: 100;
  completed: boolean;
  passed: boolean;
  preparation_checklist?: AssessmentPreparationChecklist | null;
  weak_knowledge_points?: WeakKnowledgePoint[];
  knowledge_point_scores?: AssessmentKnowledgeScore[];
}

export type TeleportMode = "map_teleport" | "statue";
export type NavigationRequest =
  | string
  | { target: string; chapterId?: number; travelMode?: TeleportMode };

export interface ChapterTravel {
  mode: TeleportMode | "next_chapter" | "prev_chapter";
  chapterId?: number;
  followUpTarget?: string;
}

export type SettingsTab =
  | "account"
  | "interface"
  | "learning"
  | "controls"
  | "updates"
  | "about";

export type Workspace =
  | {
      kind: "taskList";
      category: Exclude<import("./chapterTasks").TaskKind, "reading">;
      chapter_id?: number;
    }
  | {
      kind: "practice";
      activity_id: string;
      page_no?: number;
      question_no?: number;
      video_time?: number;
    }
  | {
      kind: "arena";
      chapter_id?: number;
      knowledge_point_ids?: number[];
      difficulty?: ArenaDifficulty | null;
    }
  | {
      kind: "material";
      material_id: number;
      chapter_id?: number;
      page_no?: number;
      video_time?: number;
    }
  | { kind: "library"; scope?: "all" | "chapter"; chapter_id?: number }
  | { kind: "journal"; chapter_id?: number }
  | { kind: "marketTailor" }
  | { kind: "marketPets" }
  | { kind: "marketCottage" }
  | { kind: "creation"; center?: boolean; chapter?: number; draft?: string }
  | { kind: "marketGallery"; initialTab?: "frames" | "trophies" }
  | { kind: "marketZen" }
  | { kind: "marketPlaza"; initialTab?: "bounty" | "ranking" | "photoWall" }
  | { kind: "settings"; tab?: SettingsTab }
  | {
      kind: "teleport" | "classroom" | "map" | "developer";
    }
  | null;
