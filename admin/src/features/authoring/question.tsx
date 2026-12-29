import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/common";
import { QTypeTag } from "@/features/assessments/studio-v2-shared";
import { QuestionMarkdown } from "@/features/questions/question-markdown";
import { StructuredPreview } from "@/features/questions/structured-preview";
import { editorQuestion } from "@/features/questions/use-editor";
import type { Question } from "@/lib/types";
import type { AuthoringQuestion, AuthoringSlot } from "@/lib/authoring-api";
import { scoped } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { readReferenceSolution } from "../../../../shared/codingQuestions";
import { isStructuredKind } from "../../../../shared/questions";
import "./workflow.css";
import "./motion.css";

export function Pager({ page, count, set, disabled }: {
  page: number; count: number; set: (n: number) => void; disabled?: boolean;
}) {
  if (count <= 10) return null;
  const pages = Math.ceil(count / 10);
  return <div className="wf-line wf-pager">
    <span className="wf-meta">共 {count} 项</span>
    <Button size="icon-sm" variant="outline" aria-label="上一页" disabled={disabled || !page}
      onClick={() => set(page - 1)}><ArrowLeft /></Button>
    {page + 1} / {pages}
    <Button size="icon-sm" variant="outline" aria-label="下一页" disabled={disabled || page + 1 >= pages}
      onClick={() => set(page + 1)}><ArrowRight /></Button>
  </div>;
}

export function answerValues(answer: unknown): string[] {
  const value = answer && typeof answer === "object" && "value" in answer ? answer.value : answer;
  return (Array.isArray(value) ? value : [value]).map(item => {
    if (typeof item === "boolean") return item ? "正确" : "错误";
    return typeof item === "string" || typeof item === "number" ? String(item) : "";
  }).filter(Boolean);
}

export function explanationOf(q: AuthoringQuestion | Question) {
  const text = ("answer_key" in q && q.answer_key?.explanation) || q.source?.explanation;
  return typeof text === "string" ? text.trim() : "";
}

export function QuestionNotices({ slot }: { slot: AuthoringSlot }) {
  const reason = slot.blocked_reason?.trim();
  const warnings = [...new Set(slot.warnings.map(item => item.trim()).filter(item =>
    item && item !== reason && !/^(?:请人工核对|请核对本题的答案和解析)[。.!！]?$/.test(item)))];
  return <>
    {reason && <ErrorNotice message={"这道题需要修改后才能通过。" + reason} />}
    {warnings.length > 0 && <ul className="space-y-1 text-sm text-amber-800 dark:text-amber-300">
      {warnings.map(warning => <li key={warning}>{warning}</li>)}
    </ul>}
  </>;
}

interface ViewProps {
  question: Question | AuthoringQuestion;
  showAnswers?: boolean;
  meta?: ReactNode;
  hideType?: boolean;
  blocked?: boolean;
}

// Earlier drafts sometimes store bare list mutations between lines of prose.
// Keep existing fenced Markdown and inline references untouched.
function promptMarkdown(text: string) {
  if (/^\s*(?:~{3}|`{3})/m.test(text)) return text;
  const list = /^[a-zA-Z_]\w*\s*=\s*(?:\[.*\]|list\(.*\))$/;
  const mutation = /^(?:(?:[a-zA-Z_]\w*\s*=\s*)?[a-zA-Z_]\w*\.(?:pop|remove|clear|append|insert|extend|sort|reverse)\(.*\)|del\s+[a-zA-Z_]\w*\[.*\])$/;
  const output = /^print\(.*\)$/;
  const lines = text.split(/\r?\n/);
  const result: string[] = [];
  let inList = false;
  for (const line of lines) {
    const trimmed = line.trim();
    const code: boolean = list.test(trimmed) || mutation.test(trimmed) || (inList && output.test(trimmed));
    if (code !== inList) result.push(code ? "~~~python" : "~~~");
    result.push(line);
    inList = code;
  }
  if (inList) result.push("~~~");
  return result.join("\n");
}

export function QuestionView({ question, showAnswers = true, ...rest }: ViewProps) {
  const q = "status" in question ? editorQuestion(question) : question;
  return <QuestionContent key={q.id + String(showAnswers)} question={q} showAnswers={showAnswers} {...rest} />;
}

function QuestionContent({ question: q, showAnswers, meta, hideType, blocked }: ViewProps) {
  const [reveal, setReveal] = useState(showAnswers);
  const structured = isStructuredKind(q.kind);
  const coding = q.kind === "python";
  const answers = structured || coding ? [] : answerValues(q.answer);
  const choices = q.kind === "boolean" ? ["正确", "错误"] : q.options ?? [];
  const explanation = explanationOf(q);
  const code = coding && reveal && readReferenceSolution(q.answer);
  const format = (pos: number) => String.fromCharCode(pos + 65);
  const matches = (answer: string, pos: number) =>
    choices[pos] === answer || (!choices.includes(answer) && answer === format(pos));

  return <div className="wf-question">
    {(!hideType || meta) && <div className="wf-line flex-wrap">
      {!hideType && <QTypeTag kind={coding ? String(q.source?.coding_type ?? "design") : q.kind} />}
      {meta && <span className="wf-meta">{meta}</span>}
    </div>}
    <QuestionMarkdown content={promptMarkdown(q.prompt || q.title)} className="text-base font-medium" />
    {structured && <StructuredPreview question={q} showAnswer={!!reveal && !blocked} />}
    {coding && q.starter_code?.trim() && <>
      <b>初始代码</b>
      <pre>{q.starter_code}</pre>
    </>}
    {choices.map((choice, i) => {
      const correct = !blocked && reveal && answers.some(answer => matches(answer, i));
      return <div key={i} className="wf-choice cursor-default" data-correct={!!correct}>
        <span>{format(i)}</span>
        <div className="min-w-0 whitespace-pre-wrap break-words">{choice}</div>
        {correct && <Check className="ml-auto" aria-label="正确选项" />}
      </div>;
    })}
    {q.samples?.map((sample, i) => <div key={i} className="space-y-1">
      <b>公开样例 {i + 1}</b>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="min-w-0"><span className="wf-meta">输入</span><pre>{sample.input || "（无输入）"}</pre></div>
        <div className="min-w-0"><span className="wf-meta">输出</span><pre>{sample.expected_output ?? sample.output}</pre></div>
      </div>
    </div>)}
    <div className="wf-solution" data-blocked={!!blocked}>
      <Button variant="ghost" size="sm" className="-ml-2.5" aria-expanded={!!reveal} onClick={() => setReveal(!reveal)}>
        {blocked ? <>原标答案{reveal ? <ChevronUp /> : <ChevronDown />}</> :
          reveal ? <><Check />参考答案<ChevronUp /></> : <><Eye />查看答案与解析<ChevronDown /></>}
      </Button>
      {reveal && <>
        {!!answers.length && <div className="wf-answer-key">
          {answers.map((answer, i) => {
            const pos = choices.findIndex((_, j) => matches(answer, j));
            return <span key={i}>{pos >= 0 && <b>{format(pos)}</b>}{pos >= 0 ? choices[pos] : answer}</span>;
          })}
        </div>}
        {code && <pre className="wf-sorted-code"><code>{code}</code></pre>}
        {explanation && <QuestionMarkdown content={explanation} compact muted />}
      </>}
    </div>
  </div>;
}

export function StoredQuestion({ courseId, id, showAnswers }: {
  courseId: number; id: string; showAnswers?: boolean;
}) {
  const { data, loading, error } = useResource<Question>(
    scoped("/teacher/questions/" + encodeURIComponent(id), courseId),
  );
  if (loading) return <p role="status" className="wf-meta">正在读取题目…</p>;
  return data ? <QuestionView question={data} showAnswers={showAnswers} /> : <ErrorNotice message={error} />;
}
