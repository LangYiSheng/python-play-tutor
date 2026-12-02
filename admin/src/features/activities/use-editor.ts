import { ApiError, api, errorMessage, scoped } from "@/lib/api";
import { toast } from "@/components/ui/toast";
import { useDraft } from "@/lib/drafts";
import { newId } from "@/lib/id";
import type { Activity, Course, PracticeRules } from "@/lib/types";
import { useState, type FormEvent } from "react";

export interface ClearRecordsPrompt {
  message: string;
  clear_records_token: string;
  classrooms: { id: number; name: string }[];
  stale?: boolean;
  student_count: number;
  attempt_count: number;
  submission_count: number;
  session_count: number;
  progress_count: number;
}

function parseClearPrompt(error: unknown): ClearRecordsPrompt | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const detail = error.detail;
  if (!detail || typeof detail !== "object") return null;
  const record = detail as Record<string, unknown>;
  if (record.code !== "confirm_clear_records" || typeof record.message !== "string" ||
      typeof record.clear_records_token !== "string" || !Array.isArray(record.classrooms) ||
      !record.classrooms.every(room => room && typeof room.id === "number" && typeof room.name === "string")) {
    return null;
  }
  return {
    message: record.message,
    clear_records_token: record.clear_records_token,
    classrooms: record.classrooms,
    stale: record.stale === true,
    student_count: typeof record.student_count === "number" ? record.student_count : 0,
    attempt_count: typeof record.attempt_count === "number" ? record.attempt_count : 0,
    submission_count: typeof record.submission_count === "number" ? record.submission_count : 0,
    session_count: typeof record.session_count === "number" ? record.session_count : 0,
    progress_count: typeof record.progress_count === "number" ? record.progress_count : 0,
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
    [clearPrompt, setClearPrompt] = useState<ClearRecordsPrompt | null>(null),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  useDraft(open && dirty);
  const goalPractice = kind === "practice" && practiceMode === "goals";
  function edit(a: Activity | null, pick = false, category: "objective" | "programming" | "assessment" = "objective") {
    setEditing(a);
    setId(a?.id ?? newId("activity"));
    const chapterTitle = course?.chapters.find(item => item.id === chapterId)?.title;
    const categoryLabel = { objective: "客观题练习", programming: "编程题练习", assessment: "测验" }[category];
    setTitle(a?.title ?? [chapterTitle, categoryLabel].filter(Boolean).join(" "));
    setChapter(chapterId);
    setKind(a?.kind ?? (category === "assessment" ? "assessment" : "practice"));
    setPointIds(a?.knowledge_point_ids ?? []);
    setRules(structuredClone(a?.practice_rules ?? { goals: [] }));
    setPracticeMode((a ? !a.practice_rules : category === "programming") ? "fixed" : "goals");
    setPublished(a?.published ?? true);
    setPracticeKind(a?.practice_kind ?? (category === "programming" ? "programming" : "objective"));
    setRequired(a?.required ?? true);
    setSelected(a?.question_ids ?? []);
    setQuestionMode(pick);
    setError("");
    setClearPrompt(null);
    setDirty(false);
    setOpen(true);
  }
  async function submitSave(clearExistingRecords = false) {
    if (!title.trim()) { setError("请在「活动信息」中填写活动名称。"); return; }
    if (goalPractice) {
      if (!rules.goals.length) {
        setError("请至少选择一个本章知识点。");
        return;
      }
      const emptyGoal = rules.goals.find(goal => !goal.total && !Object.values(goal.by_kind).some(count => count > 0));
      if (emptyGoal) {
        const point = course?.knowledge_points.find(item => item.id === emptyGoal.knowledge_point_id);
        setError(`请为“${point?.title ?? "知识点"}”填写答对总数或题型数量。`);
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const body = {
        title,
        ...(kind === "practice" && { practice_kind: practiceKind }),
        published,
        required: kind === "assessment" || required,
        ...((kind === "assessment" || (kind === "practice" && !goalPractice)) &&
          (!editing || selected.length !== editing.question_ids.length || selected.some((qid, i) => qid !== editing.question_ids[i])) &&
          { question_ids: selected }),
        knowledge_point_ids: goalPractice ? rules.goals.map(goal => goal.knowledge_point_id) : pointIds,
        ...(goalPractice && { practice_rules: rules, published }),
        ...(kind === "practice" && practiceMode === "fixed" && { practice_rules: null }),
        ...(editing && clearExistingRecords && clearPrompt ? { clear_existing_records: true, clear_records_token: clearPrompt.clear_records_token } : {}),
      };
      if (editing)
        await api.put(
          scoped(
            `/teacher/activities/${encodeURIComponent(id)}`,
            courseId,
          ),
          body,
        );
      else
        await api.post(scoped("/teacher/activities", courseId), {
          id,
          chapter_id: chapter,
          kind,
          ...body,
        });
      if (clearExistingRecords) {
        toast.add({ title: "已清除原有记录并保存修改。", type: "success" });
      }
      setClearPrompt(null);
      setOpen(false);
      setDirty(false);
      onSaved();
    } catch (e) {
      const prompt = parseClearPrompt(e);
      if (prompt) {
        setClearPrompt({ ...prompt, stale: clearExistingRecords || prompt.stale });
      } else {
        setClearPrompt(null);
        setError(errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  }
  function save(e: FormEvent) {
    e.preventDefault();
    return submitSave(false);
  }
  function confirmClearAndSave() {
    if (clearPrompt) return submitSave(true);
  }
  return {
    courseId,
    editing,
    setEditing,
    open,
    setOpen,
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
    practiceKind, required, setRequired,
    selected,
    setSelected,
    error,
    setError,
    clearPrompt,
    setClearPrompt,
    busy,
    setBusy,
    dirty,
    setDirty,
    edit,
    save,
    confirmClearAndSave,
  };
}
