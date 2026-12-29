import { useState } from "react";
import { Check, Eye, RotateCcw } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { QuestionMarkdown } from "@/features/questions/question-markdown";
import { editorQuestion } from "@/features/questions/use-editor";
import { errorMessage, scoped } from "@/lib/api";
import { materialBlocksApi, type ObjectiveQuestionAnswer } from "@/lib/material-blocks-api";
import type { Question } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { QuestionView } from "../question";

export { LessonPlan } from "./plan";
export { insertApprovedLesson } from "./insert";

function Trial({ id, courseId, materialId }: { id: string; courseId: number; materialId: number }) {
  const resource = useResource<Question>(scoped("/teacher/questions/" + encodeURIComponent(id), courseId));
  const [selected, setSelected] = useState<number[]>([]);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [correct, setCorrect] = useState<boolean | null>(null);
  if (resource.loading) return <span role="status">正在读取题目…</span>;
  if (!resource.data) return <ErrorNotice message={resource.error} />;
  const q = editorQuestion(resource.data);
  const choices = q.kind === "boolean" ? ["正确", "错误"] : q.options;
  const multi = q.kind === "multiple_choice";
  const complete = q.kind === "fill" ? !!answer.trim() : selected.length > 0;
  const submitted = correct !== null;
  async function submit() {
    if (pending || !complete) return;
    const value: ObjectiveQuestionAnswer = multi ? selected.map((i) => choices[i]) :
      q.kind === "boolean" ? selected[0] === 0 : q.kind === "fill" ? answer : choices[selected[0]];
    setPending(true);
    setError("");
    try {
      const result = await materialBlocksApi.tryQuestion(courseId, materialId, id, value);
      setCorrect(result.correct);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      {submitted ? (
        <>
          <p role="status" className={correct ? "text-sm text-emerald-700" : "text-sm text-amber-700"}>
            {correct ? "回答正确" : "回答有误"} · 你的作答为 {q.kind === "fill" ? answer : selected.map((i) => choices[i]).join("、")}
          </p>
          <QuestionView question={q} />
        </>
      ) : (
        <>
          <QuestionMarkdown content={q.prompt || q.title} className="text-base font-medium" />
          {q.kind === "fill" ? <Input value={answer} aria-label="填写答案" placeholder="填写答案"
            disabled={pending} onChange={(e) => setAnswer(e.currentTarget.value)} /> : (
            <div className="space-y-2">
              {choices.map((choice, i) => {
                const active = selected.includes(i);
                const toggle = () => setSelected(multi ? active ? selected.filter((n) => n !== i) : [...selected, i] : [i]);
                return (
                  <label key={i} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-checked:bg-muted">
                    {multi ? <Checkbox aria-label={choice} checked={active} disabled={pending} onCheckedChange={toggle} />
                      : <input aria-label={choice} type="radio" name="trial-answer" className="mt-0.5" disabled={pending} checked={active} onChange={toggle} />}
                    <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{choice}</span>
                  </label>
                );
              })}
            </div>
          )}
        </>
      )}
      <ErrorNotice message={error} />
      <div className="flex justify-end">
        {submitted ? <Button variant="outline" onClick={() => { setSelected([]); setAnswer(""); setCorrect(null); }}>
          <RotateCcw />重新试做
        </Button> : <Button onClick={() => void submit()} disabled={pending || !complete}><Check />{pending ? "判题中…" : "提交答案"}</Button>}
      </div>
    </>
  );
}

export function TryLesson({ id, courseId, materialId }: { id: string; courseId?: number; materialId?: number }) {
  const [open, setOpen] = useState(false);
  if (!courseId || !materialId) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant="ghost" size="xs" />}><Eye />试做</DialogTrigger>
      <DialogContent forceRenderBackdrop className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogTitle>随堂练习</DialogTitle>
        <DialogDescription>教师试做，不计入学生成绩。</DialogDescription>
        {open && <Trial key={id} id={id} courseId={courseId} materialId={materialId} />}
      </DialogContent>
    </Dialog>
  );
}
