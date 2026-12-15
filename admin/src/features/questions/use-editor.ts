import { toast } from "@/components/ui/toast";
import { formatAmendmentSummary } from "@/features/activities/use-editor";
import { api, errorMessage, scoped } from "@/lib/api";
import { courseStudioApi } from "@/lib/course-studio-api";
import { useDraft } from "@/lib/drafts";
import { newId } from "@/lib/id";
import type { AssessmentAmendmentSummary, Question } from "@/lib/types";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Case, CodingType, QuestionUsage } from "./types";
import { editorPayload, questionEditors, type EditorAnswer } from "./editor-registry";
import {
  readCodingType,
  readQuestionUsage,
  readReferenceSolution,
} from "../../../../shared/codingQuestions";
import { comparisonDraft } from "./code-compare";
import { orderDraft } from "./code-order";
import { isStructuredKind } from "../../../../shared/questions";
import { interactiveExamples } from "../../../../shared/interactiveExamples";
import { isInteractiveValue } from "../../../../shared/interactiveValues";
import { validateInteractiveSource } from "./validate-interactive";

const emptyInteractiveSource = { html: "", css: "", js: "" };
const AI_EDITABLE_KINDS = new Set<Question["kind"]>([
  "single_choice",
  "multiple_choice",
  "boolean",
  "fill",
]);
const DEFAULT_CHOICE_OPTIONS = ["", "", "", ""];

function deriveTitle(promptText: string): string {
  const first = promptText.trim().split(/\r?\n/)[0]?.trim() ?? "";
  return first.slice(0, 120);
}

export function useQuestionEditor(courseId: number, onSaved: () => void) {
  const [editing, setEditing] = useState<Question | null>(null),
    [open, setOpen] = useState(false),
    [id, setId] = useState(""),
    [title, setTitle] = useState(""),
    [titleTouched, setTitleTouched] = useState(false),
    [prompt, setPrompt] = useState(""),
    [explanation, setExplanation] = useState(""),
    [difficulty, setDifficulty] = useState(""),
    [codingType, setCodingType] = useState<CodingType | "">(""),
    [usage, setUsage] = useState<QuestionUsage>("both"),
    [hints, setHints] = useState(""),
    [starterCode, setStarterCode] = useState(""),
    [referenceSolution, setReferenceSolution] = useState(""),
    [kind, setKind] = useState<Question["kind"]>("single_choice"),
    [status, setStatus] = useState<Question["status"]>("ready"),
    [options, setOptions] = useState<string[]>(() => [...DEFAULT_CHOICE_OPTIONS]),
    [answer, setAnswer] = useState<EditorAnswer>(""),
    [comparison, setComparison] = useState(() => comparisonDraft()),
    [order, setOrder] = useState(() => orderDraft()),
    [interactive, setInteractive] = useState(emptyInteractiveSource),
    [interactiveAnswer, setInteractiveAnswer] = useState<EditorAnswer>(""),
    [chapterIds, setChapterIds] = useState<number[]>([]),
    [pointIds, setPointIds] = useState<number[]>([]),
    [referenceMaterial, setReferenceMaterial] = useState<number | null>(null),
    [referencePage, setReferencePage] = useState(""),
    [cases, setCases] = useState<Case[]>([]),
    [samples, setSamples] = useState<Case[]>([]),
    [error, setError] = useState(""),
    [savedWarning, setSavedWarning] = useState(""),
    [busy, setBusy] = useState(false),
    [aiInstruction, setAiInstruction] = useState(""),
    [aiBusy, setAiBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  useDraft(open && dirty);
  const activeSave = useRef<AbortController | null>(null);
  const aiEpoch = useRef(0);
  useEffect(() => {
    const epochRef = aiEpoch;
    return () => {
      activeSave.current?.abort();
      epochRef.current += 1;
    };
  }, [courseId]);

  const edit = useCallback((q: Question | null) => {
    if (activeSave.current) return;
    setEditing(q);
    setId(q?.id ?? newId("question"));
    const nextTitle = q?.title ?? "";
    const nextPrompt = q?.prompt ?? "";
    const synced = !q || !nextTitle.trim() || nextTitle.trim() === deriveTitle(nextPrompt);
    setTitle(nextTitle);
    setTitleTouched(!synced);
    setPrompt(nextPrompt);
    setExplanation(
      typeof q?.source?.explanation === "string" ? q.source.explanation : "",
    );
    setDifficulty(
      typeof q?.source?.difficulty === "string" && ["易", "中", "难"].includes(q.source.difficulty)
        ? q.source.difficulty
        : "",
    );
    setCodingType(q?.kind === "python" ? readCodingType(q.source) : "");
    setUsage(
      q?.kind === "interactive"
        ? "both"
        : readQuestionUsage(q?.source),
    );
    setHints(q?.hints?.join("\n") ?? "");
    setStarterCode(q?.starter_code ?? "");
    setReferenceSolution(q?.kind === "python" ? readReferenceSolution(q.answer) : "");
    setKind(q?.kind ?? "single_choice");
    setStatus(q?.status ?? "ready");
    setOptions(q?.options?.length ? q.options : [...DEFAULT_CHOICE_OPTIONS]);
    setOrder(orderDraft(q));
    setComparison(comparisonDraft(q));
    setInteractive(
      q?.kind === "interactive"
        ? (q.interactive ?? emptyInteractiveSource)
        : emptyInteractiveSource,
    );
    setInteractiveAnswer(
      q?.kind === "interactive"
        ? questionEditors.interactive.restore(q.answer)
        : "",
    );
    const value =
      q?.answer &&
      typeof q.answer === "object" &&
      !Array.isArray(q.answer) &&
      "value" in q.answer
        ? (q.answer as { value: unknown }).value
        : q?.answer;
    setAnswer(questionEditors[q?.kind ?? "single_choice"].restore(value));
    setChapterIds(q?.chapter_ids ?? []);
    setPointIds(q?.knowledge_point_ids ?? []);
    setReferenceMaterial(
      typeof q?.source?.material_id === "number" ? q.source.material_id : null,
    );
    setReferencePage(
      typeof q?.source?.page_no === "number" ? String(q.source.page_no) : "",
    );
    setCases(
      q?.hidden_cases?.map((c) => ({
        input: c.input,
        expected_output: c.expected_output ?? c.output ?? "",
      })) ?? [],
    );
    setSamples(
      q?.samples?.map((c) => ({
        input: c.input,
        expected_output: c.output ?? c.expected_output ?? "",
      })) ?? [],
    );
    setError("");
    setSavedWarning("");
    setAiInstruction("");
    setAiBusy(false);
    aiEpoch.current += 1;
    setDirty(false);
    setOpen(true);
  }, []);

  const canAiEdit = Boolean(editing && editing.kind === kind && AI_EDITABLE_KINDS.has(kind));

  async function runAiEdit(): Promise<boolean> {
    if (!editing || !canAiEdit || busy || aiBusy) return false;
    const instruction = aiInstruction.trim();
    if (!instruction) {
      setError("请输入 AI 修改要求。");
      return false;
    }
    const epoch = ++aiEpoch.current;
    setError("");
    setAiBusy(true);
    try {
      const serialized = questionEditors[kind].serialize({
        answer,
        options,
        hints,
        starterCode,
        referenceSolution,
        codingType,
        samples,
        cases,
        editing,
        comparison,
        order,
        interactive,
      });
      const res = await courseStudioApi.aiEditQuestion(courseId, editing.id, {
        instruction,
        current: {
          prompt,
          options: Array.isArray(serialized.options) ? serialized.options : options,
          answer: serialized.answer,
          explanation,
          difficulty,
        },
      });
      if (aiEpoch.current !== epoch) return false;
      setPrompt(res.prompt);
      if (!titleTouched) {
        setTitle(res.title || deriveTitle(res.prompt));
      }
      if (kind === "single_choice" || kind === "multiple_choice") {
        setOptions(res.options.length ? res.options : ["", ""]);
      }
      setAnswer(questionEditors[kind].restore(res.answer));
      setExplanation(res.explanation);
      if (["易", "中", "难"].includes(res.difficulty)) {
        setDifficulty(res.difficulty);
      }
      setAiInstruction("");
      setDirty(true);
      toast.add({ title: "AI 已生成修改，请核对后保存", type: "success" });
      return true;
    } catch (e) {
      if (aiEpoch.current === epoch) setError(errorMessage(e));
      return false;
    } finally {
      if (aiEpoch.current === epoch) setAiBusy(false);
    }
  }

  async function commitSave(
    overrideStatus?: Question["status"],
    opts?: { keepOpen?: boolean },
  ): Promise<boolean> {
    if (activeSave.current) return false;
    const targetStatus = overrideStatus ?? status;
    const resolvedTitle = title.trim() || deriveTitle(prompt);
    if (!resolvedTitle || !prompt.trim()) {
      setError("请填写题干内容。");
      return false;
    }
    const saving = new AbortController();
    activeSave.current = saving;
    setError("");
    setBusy(true);
    try {
      const source = { ...(editing?.source ?? {}) };
      delete source.material_id;
      delete source.page_no;
      if (referenceMaterial !== null) {
        source.material_id = referenceMaterial;
        if (referencePage) source.page_no = Number(referencePage);
      }
      const trimmedExplanation = explanation.trim();
      if (trimmedExplanation) source.explanation = trimmedExplanation;
      else delete source.explanation;
      if (["易", "中", "难"].includes(difficulty)) source.difficulty = difficulty;
      else delete source.difficulty;
      if (kind === "python" && codingType) source.coding_type = codingType;
      else delete source.coding_type;
      if (!isStructuredKind(kind) && kind !== "interactive") {
        if (usage === "assessment") source.usage = "assessment";
        else delete source.usage;
      } else {
        delete source.usage;
      }

      const fields = editorPayload(kind, {
        answer: kind === "interactive" ? interactiveAnswer : answer,
        options,
        hints,
        starterCode,
        referenceSolution,
        codingType,
        samples,
        cases,
        editing,
        comparison,
        order,
        interactive,
      });
      if (kind === "interactive" && targetStatus === "ready" && fields.answer === null) {
        throw new Error("设为可用前，请填写非 null 的私有正确提交值。");
      }
      let warning = "";
      if (kind === "interactive") {
        if (!isInteractiveValue(fields.answer)) {
          throw new Error("私有正确提交值须为有效 JSON。");
        }
        try {
          await validateInteractiveSource(interactive, fields.answer, saving.signal);
        } catch (issue) {
          if (saving.signal.aborted || targetStatus === "ready") throw issue;
          const state = targetStatus === "draft" ? "草稿" : "停用题目";
          warning = `“${resolvedTitle}”已保存为${state}。设为可用前请修复：${errorMessage(issue)}`;
        }
      }
      if (saving.signal.aborted) return false;
      const body = {
        title: resolvedTitle,
        kind,
        prompt,
        chapter_ids: chapterIds,
        knowledge_point_ids: pointIds,
        source_type: editing?.source_type ?? "imported",
        status: targetStatus,
        ...fields,
        source,
      };
      if (editing) {
        const result = await api.put<{ amendment_summary?: AssessmentAmendmentSummary | null } | null>(
          scoped(`/teacher/questions/${encodeURIComponent(id)}`, courseId),
          body,
        );
        const notice = formatAmendmentSummary(result?.amendment_summary);
        if (notice) {
          toast.add({ title: notice, type: "success" });
        } else if (!opts?.keepOpen && !warning) {
          toast.add({ title: "题目已保存", type: "success" });
        }
      } else {
        await api.post(scoped("/teacher/questions", courseId), {
          id,
          ...body,
        });
      }
      if (saving.signal.aborted) return false;
      setTitle(resolvedTitle);
      setStatus(targetStatus);
      setSavedWarning(warning);
      setDirty(false);
      if (!opts?.keepOpen) setOpen(false);
      onSaved();
      return true;
    } catch (e) {
      if (!saving.signal.aborted) setError(errorMessage(e));
      return false;
    } finally {
      if (activeSave.current === saving) activeSave.current = null;
      if (!saving.signal.aborted) setBusy(false);
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    await commitSave();
  }

  return {
    editing,
    setEditing,
    open,
    setOpen,
    id,
    setId,
    title,
    setTitle: (value: string) => {
      setTitle(value);
      setTitleTouched(Boolean(value.trim()));
    },
    prompt,
    setPrompt: (value: string) => {
      setPrompt(value);
      if (!titleTouched) setTitle(deriveTitle(value));
    },
    explanation,
    setExplanation,
    difficulty,
    setDifficulty,
    codingType,
    setCodingType,
    usage,
    setUsage,
    hints,
    setHints,
    starterCode,
    setStarterCode,
    referenceSolution,
    setReferenceSolution,
    kind,
    setKind: (value: Question["kind"]) => {
      if (value === kind) return;
      setKind(value);
      if (isStructuredKind(value)) setUsage("both");
      if (value === "interactive") {
        setUsage("both");
      } else {
        setAnswer(questionEditors[value].restore(null));
      }
    },
    status,
    setStatus,
    options,
    setOptions,
    answer: kind === "interactive" ? interactiveAnswer : answer,
    setAnswer: kind === "interactive" ? setInteractiveAnswer : setAnswer,
    courseId,
    comparison,
    setComparison,
    order,
    setOrder,
    interactive,
    setInteractive,
    applyInteractiveExample: (exampleId: string) => {
      const example = interactiveExamples.find((item) => item.id === exampleId);
      if (
        !example ||
        !window.confirm(`使用“${example.title}”替换当前题名、题干、源码和正确提交值？`)
      ) {
        return;
      }
      setTitle(example.title);
      setTitleTouched(true);
      setPrompt(example.prompt);
      setInteractive(example.source);
      setInteractiveAnswer(JSON.stringify(example.target));
      setDirty(true);
    },
    chapterIds,
    setChapterIds,
    pointIds,
    setPointIds,
    referenceMaterial,
    setReferenceMaterial,
    referencePage,
    setReferencePage,
    cases,
    setCases,
    samples,
    setSamples,
    error,
    savedWarning,
    setError,
    busy,
    setBusy,
    aiInstruction,
    setAiInstruction,
    aiBusy,
    canAiEdit,
    runAiEdit,
    dirty,
    setDirty,
    edit,
    save,
    saveWithStatus: commitSave,
  };
}
