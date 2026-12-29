import { createContext, useContext, useLayoutEffect, useRef, type ComponentType, type ReactNode } from "react";
import type { Activity } from "@/lib/types";
import type { ActivityAssemblyMode, ActivityPlan } from "@/lib/course-studio-api";
import type { PaperSettings } from "./use-assessment-paper";
import type { FixedPosition } from "./fixed-composition";
import type { PlanMinutes } from "./activity-plan";
import type { ProgrammingTierKey } from "./wizard-v2-shared-ui";

export type ActivityKind = "objective" | "programming" | "assessment";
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
}
export interface AuthoringFlow {
  initial?: AssemblyState;
  initialMode?: ActivityAssemblyMode;
  open: (kind: ActivityKind, activity?: Activity | null) => void;
  prepare: (request: object, state: AssemblyState) => void;
  switchMode: (state: AssemblyState) => void;
  Bank: ComponentType<{ courseId: number; routeSearch?: string }>;
  DrawQuestion: ComponentType<{ id: string; showAnswers: boolean }>;
  Frame: ComponentType<{ plan: AuthoringPlan; children: ReactNode }>;
  Tools: ComponentType;
  TryLesson: ComponentType<{ id: string }>;
  lessonResult?: { seq: number; pageId: number | null; ids: string[] };
  launchLesson: (pageNo: number, draft?: {
    insertedPageId: number | null;
    afterPageNo: number;
    title: string;
    knowledgePointId: number | null;
    reviewPageNo: number | null;
    existingQuestionIds: string[];
  }) => void;
  InboxPane: ComponentType<{ tab: "review" | "jobs"; close: () => void }>;
  queue: { count: number; running: unknown[]; total: number; decks: { id: number }[] };
  requestedDeck: number | null;
  requestDeck: (id: number | null) => void;
  instanceKey: string;
  heading?: Pick<AssemblyState, "title" | "required" | "studentMaxPercent">;
  launch: (source: "bank" | "kp", point?: number) => void;
  revision: number;
}

// The normal teacher application has no provider. The branch preview supplies
// the local question service and coordinates tasks across authoring windows.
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
