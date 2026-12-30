import { createContext, useContext, useLayoutEffect, useRef, type ComponentType, type ReactNode } from "react";
import type { Activity, QuestionCandidate } from "@/lib/types";
import type { AuthoringSlotInput, AuthoringSummary } from "@/lib/authoring-api";
import type { ActivityAssemblyMode, ActivityPlan } from "@/lib/course-studio-api";
import type { InsertedPageSnapshot } from "@/lib/material-blocks-api";
import type { PaperSettings } from "./use-assessment-paper";
import type { FixedPosition } from "./fixed-composition";
import type { PlanMinutes } from "./activity-plan";
import type { ProgrammingTierKey } from "./wizard-v2-shared-ui";

export type ActivityKind = "objective" | "programming" | "assessment";
export interface LessonDraft {
  insertedPageId: number | null;
  afterPageNo: number;
  title: string;
  knowledgePointId: number | null;
  reviewPageNo: number | null;
  existingQuestionIds: string[];
  expectedPage?: InsertedPageSnapshot;
}

export interface PlanSelection {
  title: string;
  source: "all_new" | "bank_first";
  slots: AuthoringSlotInput[];
  initial?: unknown;
}

interface SharedPlanProps {
  courseId: number;
  chapterId?: number;
  initial?: unknown;
  onNext: (plan: PlanSelection) => void;
  onClose: () => void;
  busy?: boolean;
}
export interface BankPlanProps extends SharedPlanProps {
  pointId?: number;
  kind?: string;
}
export interface LessonPlanProps extends SharedPlanProps {
  pageNo: number;
  draft?: LessonDraft;
  materialId: number;
}

export interface BankProps {
  courseId: number;
  routeSearch?: string;
  onOpenCoursewarePage?: (materialId: number, pageNo?: number | null) => void;
  onOpenChapterActivity?: (chapterId: number, activityId?: string | null) => void;
}

export type AssemblyState = PaperSettings & {
  mode: ActivityAssemblyMode;
  selected: string[];
  manual: boolean;
  allocation: ActivityPlan | null;
  minutes: PlanMinutes;
  programmingTier: ProgrammingTierKey;
  codingFillCounts: Record<"fill_code" | "debug" | "design", number>;
  estimated: number;
  totalTargetCount: number;
  vacancies: Record<string, number>;
  fixedPlan?: FixedPosition[];
  freshOnly?: boolean;
  sourceLocked?: boolean;
};

export interface AuthoringPlan {
  state: AssemblyState;
  ready: boolean;
  busy: boolean;
  publishable: boolean;
  reason: string;
  gaps: number;
  prepare: (replace?: boolean) => void;
  save?: (publish: boolean) => Promise<void>;
  error?: string;
  published?: boolean;
  questions?: QuestionCandidate[];
}
export interface AuthoringFlow {
  production?: boolean;
  newActivityId?: string;
  initial?: AssemblyState;
  initialMode?: ActivityAssemblyMode;
  open: (kind: ActivityKind, activity?: Activity | null, chapterId?: number) => void;
  prepare: (request: object, state: AssemblyState) => void;
  switchMode: (state: AssemblyState) => void;
  Bank: ComponentType<BankProps>;
  DrawQuestion: ComponentType<{ id: string; showAnswers: boolean }>;
  Frame: ComponentType<{ plan: AuthoringPlan; children: ReactNode }>;
  Tools: ComponentType;
  TryLesson: ComponentType<{ id: string; courseId?: number; materialId?: number }>;
  lessonResult?: { seq: number; pageId: number | null; ids: string[] };
  launchLesson: (pageNo: number, draft?: LessonDraft, materialId?: number) => void;
  InboxPane: ComponentType<{ tab: "review" | "jobs"; close: () => void }>;
  queue: { count: number; running: unknown[]; total: number; decks: { id: number }[];
    jobs?: AuthoringSummary[] };
  resumeJob?: (id: string) => void;
  requestedDeck: number | null;
  requestDeck: (id: number | null) => void;
  instanceKey: string;
  heading?: Pick<AssemblyState, "title" | "required" | "studentMaxPercent">;
  launch: (source: "bank" | "kp", point?: number, options?: { chapterId?: number; kind?: string }) => void;
  revision: number;
}

// Preview and authenticated sessions provide separate implementations. A missing
// provider leaves the original editor available for standalone or legacy callers.
export const AuthoringContext = createContext<AuthoringFlow | null>(null);
export function useAuthoringFlow() {
  return useContext(AuthoringContext);
}

export function AuthoringFrame({ plan, children }: { plan: AuthoringPlan | null; children: ReactNode }) {
  const flow = useAuthoringFlow();
  return flow && plan ? <flow.Frame plan={plan}>{children}</flow.Frame> : children;
}

export function useInitialAssembly(initial: AssemblyState | undefined, restore: (state: AssemblyState) => void) {
  const mount = useRef({ initial, restore });
  useLayoutEffect(() => {
    const { initial: state, restore: apply } = mount.current;
    if (state) apply(state);
  }, []);
}
