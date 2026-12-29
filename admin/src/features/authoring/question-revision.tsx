import { useState } from "react";
import { Check, PencilLine, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AuthoringEdit, AuthoringQuestion, AuthoringSlot } from "@/lib/authoring-api";
import { Composer, hasMissing, type PageCitation, type Prompt } from "./composer";
import { answerValues, explanationOf, QuestionNotices, QuestionView } from "./question";
import type { Workflow } from "./use-workflow";
import "./question-revision.css";

interface RevisionProps {
  session: Workflow;
  slot: AuthoringSlot;
  close: () => void;
  number: number;
}

export function ManualEdit({ slot, session, close }: RevisionProps) {
  const q = slot.question!;
  const boolean = q.kind === "boolean";
  const multiple = q.kind === "multiple_choice";
  const choice = multiple || q.kind === "single_choice";
  const answers = answerValues(q.answer);
  const [options, setOptions] = useState(boolean ? ["正确", "错误"] : q.options || []);
  const [selected, select] = useState(() => options.flatMap((option, index) => answers.some(answer =>
    answer === option || (!options.includes(answer) && answer === String.fromCharCode(index + 65))) ? [index] : []));
  const [prompt, setPrompt] = useState(q.prompt);
  const [title, setTitle] = useState(q.title);
  const [fill, setFill] = useState(answers.join("\n"));
  const [explanation, explain] = useState(explanationOf(q));
  const choices = options.map(o => o.trim());
  const valid = title.trim() && prompt.trim() && explanation.trim() && (q.kind === "fill" ? fill.trim() :
    selected.length >= (multiple ? 2 : 1) && choices.every(Boolean) && new Set(choices).size === choices.length);

  function toggle(index: number) {
    if (!multiple) return select([index]);
    select(prev => prev.includes(index) ? prev.filter(i => i !== index) : [...prev, index]);
  }

  async function save() {
    const values = fill.split(/\n/).map(item => item.trim()).filter(Boolean);
    const answer = multiple ? choices.filter((_, i) => selected.includes(i))
      : boolean ? selected[0] === 0 : choice ? choices[selected[0]] : values.length > 1 ? values : values[0];
    const edit: AuthoringEdit = {
      title: title.trim(), prompt: prompt.trim(), explanation: explanation.trim(),
      answer, ...(choice ? { options: choices } : {}),
    };
    if (await session.action("edit", [slot], { edit })) close();
  }

  return <>
    <section className="wf-scroll">
      <div className="wf-editor">
        <h3>手动改题</h3>
        <QuestionNotices slot={slot} />
        <label className="wf-field">题目名称
          <Input maxLength={200} value={title} onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="wf-field">题干
          <Textarea maxLength={30000} rows={5} value={prompt} onChange={e => setPrompt(e.target.value)} />
        </label>
        {options.length ? <div className="wf-field">
          {boolean ? "正确答案" : "选项与正确答案"}
          <div className={boolean ? "flex gap-2" : "space-y-2"}>
            {options.map((option, i) => {
              const label = boolean ? option : String.fromCharCode(65 + i);
              return <div key={i} className="wf-line">
                <Button size={boolean ? "default" : "icon"} variant={selected.includes(i) ? "default" : "outline"}
                  aria-pressed={selected.includes(i)} aria-label={boolean ? label : "正确选项 " + label}
                  onClick={() => toggle(i)}>{label}</Button>
                {!boolean && <Input aria-label={"选项 " + label} value={option}
                  onChange={e => setOptions(options.map((item, j) => i === j ? e.target.value : item))} />}
              </div>;
            })}
          </div>
        </div> : <label className="wf-field">
          参考答案
          <Textarea rows={2} value={fill} onChange={e => setFill(e.target.value)} />
        </label>}
        <label className="wf-field">解析
          <Textarea rows={4} maxLength={2000} value={explanation} onChange={e => explain(e.target.value)} />
        </label>
        {!valid && <p className="wf-reminder">
          {multiple && selected.length < 2 ? "请至少选择两个正确答案。" : "请补全题目、答案和解析，并确保选项各不相同。"}
        </p>}
      </div>
    </section>
    <DialogFooter className="wf-footer">
      <Button variant="outline" disabled={!!session.busy} onClick={close}>取消</Button>
      <Button disabled={!valid || !!session.busy} onClick={() => void save()}>保存并验题</Button>
    </DialogFooter>
  </>;
}

const suggestions = [
  ["换个场景", "换成贴近学生生活的场景，保留考点。"],
  ["补充解析", "补充关键推理步骤和常见易错点。"],
  ["降低难度", "降低难度，减少推理步骤。"],
  ["提高难度", "提高难度，增加边界条件的考查。"],
];

export function AIEdit({ slot, number, session, close, prompt, setPrompt, citation }: RevisionProps & {
  prompt: Prompt; setPrompt: (prompt: Prompt) => void; citation: PageCitation;
}) {
  const disabled = !!session.busy;
  const valid = (prompt.text.trim() || prompt.refs.length) && !hasMissing(prompt);
  async function revise() {
    if (await session.action("revise", [slot], { note: prompt.text, refs: prompt.refs })) close();
  }
  return <>
    <div className="wf-scroll">
      <div className="wf-editor qr-original">
        <h3>第 {number} 题 · 原题</h3>
        <QuestionNotices slot={slot} />
        <QuestionView question={slot.question!} blocked={!!slot.blocked_reason} meta={slot.topic} />
      </div>
    </div>
    <div className="qr-request">
      <div className="wf-editor">
        <PencilLine className="qr-pen" aria-hidden />
        <Composer label="修改要求" hint="想怎么改这道题？按 @ 引用资料" value={prompt} change={setPrompt}
          compact disabled={disabled} slot={slot} citation={citation} extra={<>
            {suggestions.map(([label, text]) => {
              const pressed = prompt.text.includes(text);
              return <Button key={label} size="sm" variant="ghost" aria-pressed={pressed}
                disabled={disabled || (!pressed && prompt.text.length + text.length > 1500)}
                onClick={() => setPrompt({ ...prompt, text: pressed ? prompt.text.replace(text, "") : prompt.text + text })}>
                {label}
              </Button>;
            })}
            <div className="qr-actions">
              <Button size="sm" variant="ghost" disabled={disabled} onClick={close}>取消</Button>
              <Button size="sm" disabled={disabled || !valid} onClick={() => void revise()}>
                <Sparkles />生成修改建议
              </Button>
            </div>
          </>} />
      </div>
    </div>
  </>;
}

export function CompareSuggestion({ session, slot, number }: Omit<RevisionProps, "close">) {
  const [old, showOld] = useState(false);
  const views: [string, AuthoringQuestion][] = [
    ["修改建议", slot.suggestion!], ["原题", slot.question!],
  ];
  return <>
    <section className="wf-scroll">
      <div className="wf-editor qr-results">
        <div className="wf-line">
          <h3>第 {number} 题 · 修改建议</h3>
          <Button size="sm" variant="outline" className="ml-auto" aria-expanded={old} onClick={() => showOld(!old)}>
            {old ? "收起原题" : "对比原题"}
          </Button>
        </div>
        <div className={old ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,310px),1fr))] gap-5" : ""}>
          {views.slice(0, old ? 2 : 1).map(([label, question]) => <section key={label} className="min-w-0 space-y-3">
            {old && <h4 className="text-sm font-semibold">{label}</h4>}
            {question === slot.question && <QuestionNotices slot={slot} />}
            <QuestionView question={question} blocked={question === slot.question && !!slot.blocked_reason} meta={slot.topic} />
          </section>)}
        </div>
      </div>
    </section>
    <DialogFooter className="wf-footer">
      <Button variant="outline" disabled={!!session.busy} onClick={() => void session.action("discard", [slot])}>
        <X />保留原题
      </Button>
      <Button disabled={!!session.busy} onClick={() => void session.action("accept", [slot])}>
        <Check />采用修改
      </Button>
    </DialogFooter>
  </>;
}
