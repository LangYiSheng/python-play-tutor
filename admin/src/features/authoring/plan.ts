import type { ActivityKind, AssemblyState, LessonDraft, PlanSelection } from "@/features/assessments/authoring-flow";
import type { PointQuotaPayload } from "@/lib/course-studio-api";
import type { Activity } from "@/lib/types";
import type {
  AuthoringAction, AuthoringDifficulty, AuthoringInput, AuthoringJob, AuthoringOrigin,
  AuthoringSlot, AuthoringSlotInput, AuthoringSummary,
} from "@/lib/authoring-api";

export type Destination =
  | { type: "activity"; chapterId: number; kind: ActivityKind; editing?: Activity | null; newId?: string }
  | { type: "lesson"; materialId: number; pageNo: number; draft?: LessonDraft }
  | { type: "bank"; chapterId?: number; pointId?: number; kind?: string };

export type Sheet = {
  entry: Destination;
  assembly?: AssemblyState;
  selection?: PlanSelection;
};

export type Requirements = NonNullable<AuthoringAction["plan"]>;
export type JobStep = "plan" | "work" | "final";
export const difficultyLabels: Record<AuthoringDifficulty, string> = {
  easy: "基础", medium: "适中", hard: "挑战", balanced: "混合",
};
export const originLabels: Record<AuthoringOrigin, string> = {
  bank: "智能题库", lesson: "随堂练习", objective: "固定题单",
  programming: "编程练习", assessment: "章末测验", goals: "按知识点抽题",
};

export const builtins = [
  { id: "builtin-1", title: "标准均衡", text: "结合本章课件，兼顾概念理解、代码阅读和实际应用。相邻题目使用不同的考查角度，解析说明关键推理步骤。" },
  { id: "builtin-2", title: "情境应用", text: "使用图书借阅、校园签到或社团活动等场景。让学生解决具体问题，避免单纯背诵概念。" },
  { id: "builtin-3", title: "易错诊断", text: "聚焦初学者容易忽略的边界条件。每个干扰项对应一种常见误解，在解析中说明出错原因。避免重复考查相同的代码片段。" },
  { id: "builtin-4", title: "综合挑战", text: "结合已学内容设计两步推理任务，重视边界值与反例，不引入后续章节的语法。" },
  { id: "builtin-5", title: "课堂小测", text: "使用简短题干和少量代码，每题仅考查一个知识点，控制在两分钟内完成。" },
];

const goals = {
  single: "single_choice", multiple: "multiple_choice", true_false: "boolean", fill_blank: "fill",
  code_order: "code_order", code_compare: "code_compare", code_input: "code_input",
} as const;

const kinds = Object.values(goals);

function kindFor(slot: string): Pick<AuthoringSlotInput, "kind" | "coding_type"> {
  if (slot === "fill_code" || slot === "debug" || slot === "design") return { kind: "python", coding_type: slot };
  if (slot === "python") return { kind: "python", coding_type: "design" };
  const kind = kinds.find(value => value === slot);
  if (!kind) throw new Error("配题方案中存在不支持的题型，请重新分配。");
  return { kind };
}

// The index is the original position in the teacher's ordered paper. Removing
// occupied positions from the generation request must never renumber vacancies.
export function activitySelection(chapterId: number, state: AssemblyState, request: object): PlanSelection {
  const slots: AuthoringSlotInput[] = [];
  const replace = "replace" in request && !!request.replace;
  if ("goals" in request) {
    for (const [point_id, quota] of request.goals as [number, PointQuotaPayload][]) {
      for (const key of Object.keys(goals) as (keyof typeof goals)[]) {
        for (let index = 0; index < (quota[key] ?? 0); index++) {
          slots.push({ id: "g-" + point_id + "-" + key + "-" + index, chapter_id: chapterId, point_id, kind: goals[key] });
        }
      }
    }
  } else if ("uncovered" in request) {
    for (const point_id of request.uncovered as number[]) {
      slots.push({ id: "u-" + point_id, chapter_id: chapterId, point_id, kind: "single_choice" });
    }
  } else {
    state.fixedPlan?.forEach(({ questionId, slot, pointId }, index) => {
      if (!replace && questionId) return;
      slots.push({ id: "p-" + index, chapter_id: chapterId, point_id: pointId, ...kindFor(slot) });
    });
  }
  return { title: state.title, source: replace || state.freshOnly ? "all_new" : "bank_first", slots };
}

export function approvedMap(job: Pick<AuthoringJob, "slots">): Record<string, string> {
  return Object.fromEntries(job.slots.flatMap(slot =>
    slot.status === "approved" && slot.question_id ? [[slot.id, slot.question_id]] : []));
}

export function fillActivity(state: AssemblyState, job: Pick<AuthoringJob, "slots">): AssemblyState {
  const accepted = approvedMap(job);
  const next = { ...state, reassembled: true, sourceLocked: false };
  if (state.mode === "goals") return { ...next, kpFillOverrides: {} };
  if (!state.fixedPlan) return next;
  const fixedPlan = state.fixedPlan.map((cell, index) => {
    const questionId = accepted["p-" + index];
    return questionId ? { ...cell, questionId } : cell;
  });
  for (const slot of job.slots) {
    if (slot.id.startsWith("u-") && accepted[slot.id] && !fixedPlan.some(cell => cell.questionId === accepted[slot.id])) {
      fixedPlan.push({ slot: slot.kind, pointId: slot.point_id, questionId: accepted[slot.id] });
    }
  }
  const selected = fixedPlan.flatMap(cell => cell.questionId ? [cell.questionId] : []);
  const vacancies: Record<string, number> = {};
  for (const cell of fixedPlan) {
    if (!cell.questionId) vacancies[cell.slot] = (vacancies[cell.slot] ?? 0) + 1;
  }
  return { ...next, fixedPlan, selected, vacancies, totalTargetCount: fixedPlan.length };
}

export function originFor({ entry, assembly }: Sheet): AuthoringOrigin {
  if (entry.type !== "activity") return entry.type;
  return assembly?.mode === "goals" ? "goals" : entry.kind;
}

export function startPlan(sheet: Sheet): Requirements {
  const level = sheet.assembly?.fillDiff;
  return {
    difficulty: level === "易" ? "easy" : level === "难" ? "hard" : "medium",
    requirements: (sheet.entry.type === "lesson" ? builtins[4] : builtins[0]).text,
    refs: [],
    slots: sheet.selection?.slots ?? [],
  };
}

export function planFor(job: AuthoringJob): Requirements {
  return {
    difficulty: job.difficulty, requirements: job.requirements, refs: job.refs ?? [],
    slots: job.slots.map(({ id, chapter_id, point_id, kind, coding_type, after_page_no, note, refs }) =>
      ({ id, chapter_id, point_id, kind, coding_type, after_page_no, note, refs })),
  };
}

// Persist navigation and the original assembly separately from the job.
// In particular, no answer keys, model responses or presentation data are copied.
export function sheetContext(sheet: Sheet, pending = true): Record<string, unknown> {
  return {
    version: 1, entry: sheet.entry, assembly: sheet.assembly,
    initial: sheet.selection?.initial,
    pending_return: pending && sheet.entry.type !== "bank",
  };
}

export function restoreSheet(job: AuthoringJob): Sheet {
  const context = job.context;
  const entry = context?.version === 1 && context.entry as Destination | undefined;
  const assembly = context?.assembly as AssemblyState | undefined;
  // A server-created task may have no UI context. It can still be reviewed
  // and approved in the bank; never guess a material or activity to update.
  const returning = context?.pending_return !== false;
  const valid = entry && (entry.type === "bank" ||
    (returning && entry.type === "lesson" && !!context?.initial && entry.materialId === job.material_id && job.origin === "lesson") ||
    (returning && entry.type === "activity" && !!assembly && !!entry.chapterId &&
      job.slots.every(slot => slot.chapter_id === entry.chapterId) &&
      job.origin === (assembly.mode === "goals" ? "goals" : entry.kind)));
  return {
    entry: valid ? entry : { type: "bank" },
    assembly: valid ? assembly : undefined,
    selection: { title: job.title, source: job.source, slots: planFor(job).slots, initial: context?.initial },
  };
}

export function createInput(
  sheet: Sheet, plan: Requirements, requestId: string, ids?: string[],
): AuthoringInput {
  return {
    ...plan, request_id: requestId, title: sheet.assembly?.title || sheet.selection?.title || originLabels[originFor(sheet)],
    source: sheet.selection?.source ?? (sheet.assembly?.freshOnly ? "all_new" : "bank_first"),
    origin: originFor(sheet), context: sheetContext(sheet), generate_ids: ids,
    material_id: sheet.entry.type === "lesson" ? sheet.entry.materialId : undefined,
  };
}

export function isActive(job: Pick<AuthoringSummary, "status">) {
  return job.status === "running" || job.status === "queued";
}

export function partialDraftProgress(job: AuthoringSummary) {
  if (job.status !== "draft" || !job.approved || job.approved >= job.total) return;
  return `已入库 ${job.approved} 题 · ${job.total - job.approved} 题未生成`;
}

export function stepFor(job: AuthoringJob): JobStep {
  if (!job.slots.length && job.status === "draft") return "plan";
  if (job.status === "done" && job.context?.pending_return && job.origin !== "lesson") return "final";
  return "work";
}

export function canGenerate(slot?: AuthoringSlot) {
  return !slot || slot.status === "pending" || slot.status === "failed" || slot.status === "cancelled";
}

export function requirementsFor(job: AuthoringJob, slot: AuthoringSlot) {
  return job.earlier_requirements?.find(group => group.slot_ids.includes(slot.id)) ?? job;
}

export function targets(slots: AuthoringSlot[]) {
  return slots.map(({ id, version }) => ({ id, version }));
}

export function canCheck(slot: AuthoringSlot) {
  return slot.status === "review" && !slot.blocked_reason && !slot.skipped && !slot.duplicate && !slot.suggestion && !!slot.question;
}

export function canApprove(slot: AuthoringSlot) {
  return canCheck(slot) && (slot.ai_review?.status !== "attention" || slot.checked);
}
