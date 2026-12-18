import { api, errorMessage, scoped } from "@/lib/api";
import { toast } from "@/components/ui/toast";
import { useDraft } from "@/lib/drafts";
import { newId } from "@/lib/id";
import type {
  Activity,
  AssessmentAmendmentSummary,
  Course,
  ObjectivePracticeKind,
  PracticeGoal,
  PracticeRules,
} from "@/lib/types";
import { useRef, useState, type FormEvent } from "react";

export function formatAmendmentSummary(summary?: AssessmentAmendmentSummary | null): string | null {
  if (!summary) return null;
  if (summary.paused_practices) return `题目已保存，${summary.paused_practices} 个练习因题量不足转为草稿`;
  const reopened = Math.max(0, summary.reopened_students ?? 0);
  const recalculated = Math.max(0, summary.recalculated_students ?? 0);
  const drafts = Math.max(0, summary.draft_students ?? 0);
  const added = Math.max(0, summary.added_count ?? 0);
  const modified = Math.max(0, summary.modified_count ?? 0);
  const removed = Math.max(0, summary.removed_count ?? 0);

  const changeParts: string[] = [];
  if (added > 0) changeParts.push(`新增 ${added} 题`);
  if (modified > 0) changeParts.push(`修改 ${modified} 题`);
  if (removed > 0) changeParts.push(`移除 ${removed} 题`);
  const changeDetail = changeParts.length > 0 ? `（${changeParts.join("、")}）` : "";

  const impacts: string[] = [];
  if (reopened > 0) {
    impacts.push(`已为 ${reopened} 名已交卷学生重发变更题（保留未变题答案与成绩）`);
  }
  if (recalculated > 0) {
    impacts.push(`已为 ${recalculated} 名学生按剩余题自动重算成绩`);
  }
  if (drafts > 0) {
    impacts.push(`已同步更新 ${drafts} 份作答草稿`);
  }

  if (impacts.length === 0) return null;
  const prefix = changeDetail ? `测验变更${changeDetail}：` : "";
  return `${prefix}${impacts.join("；")}。`;
}

function sanitizePracticeRules(raw: PracticeRules | null | undefined): PracticeRules {
  if (!raw?.goals) return { goals: [] };
  return {
    student_max_percent: raw.student_max_percent,
    goals: raw.goals.map((goal) => {
      const by_kind: PracticeGoal["by_kind"] = {};
      for (const [k, v] of Object.entries(goal.by_kind ?? {})) {
        if (k !== "python" && typeof v === "number" && v > 0) {
          by_kind[k as ObjectivePracticeKind] = v;
        }
      }
      return {
        knowledge_point_id: goal.knowledge_point_id,
        total: goal.total ?? 0,
        by_kind,
      };
    }),
  };
}

export function useActivityEditor(
  courseId: number,
  onSaved: () => void,
  course: Course | null,
  chapterId: number,
) {
  const [editing, setEditing] = useState<Activity | null>(null),
    [open, setOpen] = useState(false),
    [questionMode, setQuestionMode] = useState(false),
    [title, setTitle] = useState(""),
    [id, setId] = useState(""),
    [chapter, setChapter] = useState(0),
    [kind, setKind] = useState<Activity["kind"]>("practice"),
    [pointIds, setPointIds] = useState<number[]>([]),
    [rules, setRules] = useState<PracticeRules>({ goals: [] }),
    [practiceMode, setPracticeMode] = useState<"fixed" | "goals">("goals"),
    [published, setPublished] = useState(true),
    [practiceKind, setPracticeKind] = useState<"objective" | "programming">("objective"),
    [required, setRequired] = useState(true),
    [selected, setSelected] = useState<string[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  useDraft(open && dirty);
  const saving = useRef(false);
  const goalPractice = kind === "practice" && practiceKind === "objective" && practiceMode === "goals";
  function setEditorOpen(next: boolean) {
    if (saving.current) return;
    if (!next) {
      setDirty(false);
    }
    setOpen(next);
  }
  function markDirty() {
    setDirty(true);
  }
  function edit(a: Activity | null, pick = false, category: "objective" | "programming" | "assessment" = "objective") {
    const nextKind = a?.kind ?? (category === "assessment" ? "assessment" : "practice");
    const nextPracticeKind = a?.practice_kind ?? (category === "programming" ? "programming" : "objective");
    setEditing(a);
    setId(a?.id ?? newId("activity"));
    const chapterTitle = course?.chapters.find(item => item.id === chapterId)?.title;
    const categoryLabel = { objective: "客观题练习", programming: "编程题练习", assessment: "测验" }[category];
    setTitle(a?.title ?? [chapterTitle, categoryLabel].filter(Boolean).join(" "));
    setChapter(chapterId);
    setKind(nextKind);
    setPointIds(a?.knowledge_point_ids ?? []);
    setRules(nextPracticeKind === "objective" ? sanitizePracticeRules(a?.practice_rules) : { goals: [] });
    setPracticeMode(
      nextKind !== "practice" || nextPracticeKind === "programming" || (a ? !a.practice_rules : false)
        ? "fixed"
        : "goals",
    );
    setPublished(a?.published ?? true);
    setPracticeKind(nextPracticeKind);
    setRequired(a?.required ?? true);
    setSelected(a?.question_ids ?? []);
    setQuestionMode(pick);
    setError("");
    setDirty(false);
    setOpen(true);
  }
  async function submitSave() {
    if (saving.current) return;
    if (!title.trim()) { setError("请在「活动信息」中填写活动名称。"); return; }
    const cleanRules = sanitizePracticeRules(rules);
    if (goalPractice) {
      if (!cleanRules.goals.length) {
        setError("请至少选择一个本章知识点。");
        return;
      }
      const emptyGoal = cleanRules.goals.find(
        goal => !goal.total && !Object.values(goal.by_kind).some(count => (count ?? 0) > 0),
      );
      if (emptyGoal) {
        const point = course?.knowledge_points.find(item => item.id === emptyGoal.knowledge_point_id);
        setError(`请为“${point?.title ?? "知识点"}”填写每轮出题数或题型数量。`);
        return;
      }
    }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const body = {
        title,
        ...(kind === "practice" && { practice_kind: practiceKind }),
        published,
        required: kind === "assessment" || required,
        ...((kind === "assessment" || (kind === "practice" && !goalPractice)) &&
          (!editing || editing.practice_rules || selected.length !== editing.question_ids.length || selected.some((qid, i) => qid !== editing.question_ids[i])) &&
          { question_ids: selected }),
        knowledge_point_ids: goalPractice ? cleanRules.goals.map(goal => goal.knowledge_point_id) : pointIds,
        ...(goalPractice && { practice_rules: cleanRules, published }),
        ...(kind === "practice" && !goalPractice && { practice_rules: null }),
      };
      if (editing) {
        const result = await api.put<{ amendment_summary?: AssessmentAmendmentSummary | null } | null>(
          scoped(
            `/teacher/activities/${encodeURIComponent(id)}`,
            courseId,
          ),
          body,
        );
        const notice = formatAmendmentSummary(result?.amendment_summary);
        toast.add({
          title: notice ?? "活动已保存",
          type: "success",
        });
      } else {
        await api.post(scoped("/teacher/activities", courseId), {
          id,
          chapter_id: chapter,
          kind,
          ...body,
        });
      }
      setOpen(false);
      setDirty(false);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    return submitSave();
  }
  return {
    courseId,
    editing,
    setEditing,
    open,
    setOpen: setEditorOpen,
    questionMode,
    setQuestionMode,
    title,
    setTitle,
    id,
    setId,
    chapter,
    setChapter,
    kind,
    setKind,
    pointIds,
    setPointIds,
    goalPractice,
    practiceMode,
    setPracticeMode,
    rules,
    setRules,
    published,
    setPublished,
    practiceKind,
    required,
    setRequired,
    selected,
    setSelected,
    error,
    setError,
    busy,
    dirty,
    markDirty,
    edit,
    save,
  };
}
