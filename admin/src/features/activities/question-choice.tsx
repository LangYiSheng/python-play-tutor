import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { QuestionUsageBadges } from "@/components/question-usage-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { codingTypeLabels, kinds, type CodingType } from "@/features/questions/types";
import { scoped } from "@/lib/api";
import type { Question, QuestionCandidate } from "@/lib/types";
import { useResource } from "@/lib/use-resource";
import { readReferenceSolution } from "../../../../shared/codingQuestions";

function formatObjectiveAnswer(raw: unknown): string {
  const val =
    raw && typeof raw === "object" && !Array.isArray(raw) && "value" in raw
      ? (raw as { value: unknown }).value
      : raw;
  if (typeof val === "boolean") return val ? "正确" : "错误";
  if (Array.isArray(val)) {
    return val
      .filter(
        (item): item is string | number | boolean =>
          typeof item === "string" || typeof item === "number" || typeof item === "boolean",
      )
      .map((item) => (typeof item === "boolean" ? (item ? "正确" : "错误") : String(item).trim()))
      .filter(Boolean)
      .join("、");
  }
  if (typeof val === "string") return val.trim();
  if (typeof val === "number") return String(val);
  return "";
}

export function QuestionTags({ question }: { question: QuestionCandidate }) {
  return <span className="inline-flex flex-wrap items-center gap-1">
    <Badge variant="secondary">{kinds[question.kind]}</Badge>
    {question.kind === "python" && <Badge variant="outline">{codingTypeLabels[question.coding_type as CodingType] ?? "子类未标注"}</Badge>}
    <Badge variant="outline">{question.difficulty ? `难度：${question.difficulty}` : "难度未标注"}</Badge>
    {question.usage === "assessment" && <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800">测验专用</Badge>}
    {question.usage === "practice" && <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800">练习专用</Badge>}
    {question.usage === "inserted_page" && <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">随堂专用</Badge>}
    <QuestionUsageBadges source={question} prefix="已用于" compact />
  </span>;
}

export function QuestionChoice({question, courseId, checked, disabled, onChange}: {
  question: QuestionCandidate; courseId: number; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return <div className="space-y-2 py-3">
    <div className="flex items-start gap-2">
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
        <input className="mt-1" type="checkbox" aria-label={question.title} checked={checked} disabled={disabled}
          onChange={e => onChange(e.target.checked)}/>
        <span className="min-w-0 space-y-1.5"><strong className="block break-words font-medium">{question.title}</strong>
          <QuestionTags question={question}/></span>
      </label>
      <Button type="button" size="sm" variant="ghost" aria-expanded={expanded} aria-label={`${expanded ? "收起" : "展开"}${question.title}的详情`}
        onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronUp/> : <ChevronDown/>}详情</Button>
    </div>
    {question.kind === "python" && !expanded && question.prompt_preview && question.prompt_preview !== question.title &&
      <p className="line-clamp-2 whitespace-pre-line pl-5 text-sm text-muted-foreground">{question.prompt_preview}</p>}
    {expanded && <QuestionDetail courseId={courseId} questionId={question.id}/>}
  </div>;
}

export function QuestionDetail({courseId, questionId, showAnswer = false}: {courseId: number; questionId: string; showAnswer?: boolean}) {
  const detail = useResource<Question>(scoped(`/teacher/questions/${encodeURIComponent(questionId)}`, courseId));
  const q = detail.data;
  const objectiveAnswer = q && showAnswer && q.kind !== "python" && q.kind !== "interactive" ? formatObjectiveAnswer(q.answer) : "";
  const referenceSolution = q && showAnswer && q.kind === "python" ? readReferenceSolution(q.answer) : "";
  const explanation = q && showAnswer && typeof q.source?.explanation === "string" ? q.source.explanation.trim() : "";
  return <div className="space-y-2 border-l pl-3 text-sm">
      {detail.loading && <p role="status">正在读取题目…</p>}
      <ErrorNotice message={detail.error}/>
      {q && <>
        <p className="whitespace-pre-wrap break-words">{q.prompt}</p>
        {q.options?.length > 0 && <ol className="list-inside list-[upper-alpha]">{q.options.map((option, i) => <li key={i}>{option}</li>)}</ol>}
        {q.samples?.map((sample, i) => <div key={i} className="rounded bg-muted p-2">
          <strong>公开样例 {i + 1}</strong>
          <div>输入</div><pre className="whitespace-pre-wrap break-all">{sample.input}</pre>
          <div>输出</div><pre className="whitespace-pre-wrap break-all">{sample.expected_output ?? sample.output}</pre>
        </div>)}
        {showAnswer && q.kind === "python" && Boolean(q.starter_code?.trim()) && (
          <div className="rounded bg-muted p-2">
            <strong>初始代码</strong>
            <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-xs">{q.starter_code}</pre>
          </div>
        )}
        {showAnswer && referenceSolution.trim() && (
          <div className="rounded bg-emerald-50/70 p-2 text-emerald-950">
            <strong>参考答案代码</strong>
            <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-xs">{referenceSolution}</pre>
          </div>
        )}
        {showAnswer && objectiveAnswer && (
          <div className="rounded bg-emerald-50/70 px-2.5 py-1.5 text-xs text-emerald-950">
            <strong>参考答案：</strong>
            <span className="whitespace-pre-wrap break-words">{objectiveAnswer}</span>
          </div>
        )}
        {showAnswer && explanation && (
          <div className="rounded bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground">
            <strong className="text-foreground">答案解析：</strong>
            <span className="whitespace-pre-wrap break-words">{explanation}</span>
          </div>
        )}
      </>}
  </div>;
}
