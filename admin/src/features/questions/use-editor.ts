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
import { approveDraft } from "./approve-drafts";
import { orderDraft } from "./code-order";
import { readCasebook, upgradeComparison, upgradeOrder, type Casebook } from "./casebook";
import { isStructuredKind } from "../../../../shared/questions";
import { isStructuredV2, unknownStructure } from "../../../../shared/structuredQuestions";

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

// Keep the form independent of the historical answer encoding. Old packages
// and partially authored drafts can still arrive without a normalized key.
export function editorQuestion(q: Question): Question {
  const d = q.definition;
  if (!d || d.schema_version !== 1 || d.kind !== q.kind) return q;
  const key = q.answer_key;
  const answer = key?.answer;
  const out: Question = {
    ...q,
    chapter_ids: d.chapter_ids ?? q.chapter_ids,
    knowledge_point_ids: d.knowledge_point_ids ?? q.knowledge_point_ids,
    hidden_cases: key?.hidden_cases ?? q.hidden_cases,
  };
  const fields = answer && typeof answer === "object" ? answer as Record<string, unknown> : {};
  switch (d.kind) {
    case "single_choice":
    case "multiple_choice": {
      const choices = d.body.choices;
      out.options = choices.map(c => c.text);
      const selected = (id: unknown) => choices.find(c => c.id === id)?.text;
      if (d.kind === "single_choice") out.answer = selected(fields.choice_id) ?? q.answer;
      if (d.kind === "multiple_choice" && Array.isArray(fields.choice_ids)) {
        const texts = fields.choice_ids.map(selected);
        if (texts.every(text => text !== undefined)) out.answer = texts;
      }
      break;
    }
    case "boolean":
      if (typeof fields.value === "boolean") out.answer = fields.value;
      break;
    case "fill":
      if (Array.isArray(fields.blanks) && Array.isArray(fields.blanks[0]?.accepted)) {
        out.answer = fields.blanks[0].accepted;
      }
      break;
    case "python":
      out.samples = d.body.samples;
      out.starter_code = d.body.starter_code;
      out.answer = answer ?? q.answer;
      break;
    case "code_input":
    case "code_order":
    case "code_compare":
      out.answer = answer ?? q.answer;
      if ("goal" in d.body || ("blocks" in d.body && d.body.blocks) || ("programs" in d.body && d.body.programs)) out.structure = d.body;
      break;
  }
  return out;
}

function readCasebooks(question?: Question | null) {
  return {
    code_input: readCasebook("code_input", question),
    code_order: readCasebook("code_order", question),
    code_compare: readCasebook("code_compare", question),
  };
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
    [codingType, setCodingType] = useState<CodingType>("design"),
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
    [casebooks, setCasebooks] = useState(() => readCasebooks()),
    [casebookRunning, setCasebookRunning] = useState(false),
    [chapterIds, setChapterIds] = useState<number[]>([]),
    [pointIds, setPointIds] = useState<number[]>([]),
    [referenceMaterial, setReferenceMaterial] = useState<number | null>(null),
    [referencePage, setReferencePage] = useState(""),
    [cases, setCases] = useState<Case[]>([]),
    [samples, setSamples] = useState<Case[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [aiInstruction, setAiInstruction] = useState(""),
    [aiBusy, setAiBusy] = useState(false),
    [dirty, setDirty] = useState(false);
  useDraft(open && dirty);
  const casebook = isStructuredKind(kind) ? casebooks[kind] : undefined;
  const unsupported = unknownStructure(editing?.structure);
  function setCasebook(next: Casebook) {
    setCasebooks(current => ({ ...current, [next.kind]: next }));
    setError("");
    setDirty(true);
  }
  const activeSave = useRef<AbortController | null>(null);
  const aiEpoch = useRef(0);
  useEffect(() => {
    const epochRef = aiEpoch;
    return () => {
      activeSave.current?.abort();
      epochRef.current += 1;
    };
  }, [courseId]);

  const edit = useCallback((original: Question | null) => {
    if (activeSave.current) return;
    const q = original && editorQuestion(original);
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
    setCodingType(q?.kind === "python" ? readCodingType(q.source) || "design" : "design");
    setUsage(readQuestionUsage(q?.source));
    setHints(q?.hints?.join("\n") ?? "");
    setStarterCode(q?.starter_code ?? "");
    setReferenceSolution(q?.kind === "python" ? readReferenceSolution(q.answer) : "");
    setKind(q?.kind ?? "single_choice");
    setStatus(q?.status ?? "ready");
    setOptions(q?.options?.length ? q.options : [...DEFAULT_CHOICE_OPTIONS]);
    const legacy = !isStructuredV2(q?.structure) && !unknownStructure(q?.structure) ? q : null;
    setOrder(orderDraft(legacy));
    setComparison(comparisonDraft(legacy));
    setCasebooks(readCasebooks(q));
    setCasebookRunning(false);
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
    opts?: { keepOpen?: boolean; asCopy?: boolean },
  ): Promise<boolean> {
    if (activeSave.current || casebookRunning || unsupported) return false;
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
      // A clean quick-review action needs no full-form write. Re-read the
      // server's current example and bind verification to its fingerprint.
      if ((casebook || kind === "code_compare") && editing?.kind === kind && editing.status !== "ready" &&
          !opts?.asCopy && !dirty && overrideStatus === "ready") {
        await approveDraft(courseId, { id, title, status: editing.status, needs_example_run: !casebook && !comparison.verified }, saving.signal);
        if (saving.signal.aborted) return false;
        setStatus("ready");
        if (!opts?.keepOpen) setOpen(false);
        onSaved();
        return true;
      }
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
      if (kind === "python") source.coding_type = codingType;
      else delete source.coding_type;
      if (!isStructuredKind(kind)) {
        if (usage === "assessment") source.usage = "assessment";
        else delete source.usage;
      } else {
        delete source.usage;
      }

      if (!casebook && kind === "code_compare" && targetStatus === "ready" && !comparison.verified) {
        throw new Error("请先在浏览器运行示例，确认两个返回值不同，再设为可用。");
      }
      if (casebook && editing?.kind === kind && !isStructuredV2(editing.structure) &&
          !opts?.asCopy && targetStatus !== "ready" && !casebook.verification) {
        throw new Error("升级原题前，请先点击「一键验证全部用例」，也可以另存为新题。");
      }
      const fields = editorPayload(kind, {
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
        casebook,
        allowEmptyAnswer: targetStatus !== "ready",
      });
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
      if (editing && !opts?.asCopy) {
        const result = await api.put<{ amendment_summary?: AssessmentAmendmentSummary | null } | null>(
          scoped(`/teacher/questions/${encodeURIComponent(id)}`, courseId),
          body,
        );
        const notice = formatAmendmentSummary(result?.amendment_summary);
        if (notice) {
          toast.add({ title: notice, type: "success" });
        } else if (!opts?.keepOpen) {
          toast.add({ title: "题目已保存", type: "success" });
        }
      } else {
        await api.post(scoped("/teacher/questions", courseId), {
          id: opts?.asCopy ? newId("question") : id,
          ...body,
        });
        if (opts?.asCopy) toast.add({ title: "已另存为新题，原题和已有活动保持不变", type: "success" });
      }
      if (saving.signal.aborted) return false;
      setTitle(resolvedTitle);
      setStatus(targetStatus);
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
      if (casebook?.verification) setCasebook({ ...casebook, verification: undefined });
      setTitle(value);
      setTitleTouched(Boolean(value.trim()));
    },
    prompt,
    setPrompt: (value: string) => {
      if (casebook?.verification) setCasebook({ ...casebook, verification: undefined });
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
      setAnswer(questionEditors[value].restore(null));
    },
    status,
    setStatus,
    options,
    setOptions,
    answer,
    setAnswer,
    courseId,
    comparison,
    setComparison,
    order,
    setOrder,
    casebook,
    setCasebook,
    casebookRunning,
    setCasebookRunning,
    unsupported,
    upgrade: () => {
      if (kind === "code_order") setCasebook(upgradeOrder(order));
      if (kind === "code_compare") setCasebook(upgradeComparison(comparison));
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
