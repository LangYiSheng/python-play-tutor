import { useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Check, Diff, Eye, PencilLine, RotateCcw, Sparkles, X } from "lucide-react";
import { ErrorNotice } from "@/components/common";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { QTypeTag } from "@/features/assessments/studio-v2-shared";
import type { AuthoringEdit, AuthoringQuestion, AuthoringSlot } from "@/lib/authoring-api";
import { Composer, hasMissing, type PageCitation, type Prompt } from "./composer";
import { answerValues, explanationOf, QuestionNotices, QuestionView } from "./question";
import { Verification } from "./verification";
import { questionDiff } from "./question-diff";
import type { DiffLine } from "./revision-diff";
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
  { kind: "scene", label: "换个场景", text: "换成贴近学生生活的场景，保留原答案。", combined: "换成贴近学生生活的场景。" },
  { kind: "explain", label: "补充解析", text: "只补充解析中的关键推理步骤和常见易错点，保留原答案。", combined: "补充解析中的关键推理步骤和常见易错点。" },
  { kind: "level", label: "降低难度", text: "降低难度，减少推理步骤。" },
  { kind: "level", label: "提高难度", text: "提高难度，增加边界条件的考查。" },
];

// Keep custom instructions and reference placeholders. Opposing difficulty
// requests cannot coexist, and a combined rewrite is no longer explanation-only.
function shortcuts(value: string) {
  const choices = suggestions.map(s => ({
    ...s, current: [s.text, s.combined].find(phrase => phrase && value.includes(phrase)),
  }));
  return choices.map(choice => {
    const pressed = !!choice.current;
    const selected = choices.filter(item => {
      if (item === choice) return !pressed;
      if (item.kind === "level" && choice.kind === "level") return false;
      return !!item.current;
    });
    const hasLevel = selected.some(item => item.kind === "level");
    function phrase(item: typeof choice) {
      if (!selected.includes(item)) return "";
      const combine = hasLevel || (item.kind === "explain" && selected.length > 1);
      return combine && item.combined ? item.combined : item.text;
    }
    let text = value;
    for (const item of choices) {
      if (item.current) text = text.replace(item.current, phrase(item));
    }
    if (!pressed) {
      if (text && !/[。！!，,；;\n]$/.test(text)) text += "\n";
      text += phrase(choice);
    }
    return { label: choice.label, pressed, text };
  });
}

export function SlideLink({ question }: { question: AuthoringQuestion }) {
  const page = question.source?.page_no;
  const materialId = question.source?.material_id;
  if (typeof page !== "number" || typeof materialId !== "number") return null;
  return <button type="button" className="qr-slide-link" title="在课件对照中定位本题出处"
    onClick={() => window.dispatchEvent(new CustomEvent("authoring-locate-slide", { detail: { page, materialId } }))}>
    课件第 {page} 页<ArrowUpRight size={13} />
  </button>;
}

function History({ slot, omitted = [], toggle }: {
  slot: AuthoringSlot; omitted?: number[]; toggle?: (round: number) => void;
}) {
  const history = slot.revision_history;
  if (!history?.length) return null;
  return <details className="qr-history">
    <summary>{toggle ? "沿用要求" : "改题记录"} · {history.length - omitted.length} 条</summary>
    <ol>
      {history.map(({ round, note }) => <li key={round} data-omitted={omitted.includes(round)}>
        <span>第 {round} 轮</span>
        <p>{note}</p>
        {toggle && <Button size="sm" variant="ghost" onClick={() => toggle(round)}
          aria-label={(omitted.includes(round) ? "恢复" : "移除") + "第 " + round + " 轮要求"}>
          {omitted.includes(round) ? "恢复" : "移除"}
        </Button>}
      </li>)}
    </ol>
  </details>;
}

export function AIEdit({ slot, number, session, close, prompt, setPrompt, citation, replace }: RevisionProps & {
  prompt: Prompt; setPrompt: (prompt: Prompt) => void; citation: PageCitation; replace?: boolean;
}) {
  const disabled = !!session.busy;
  const [omitted, omit] = useState<number[]>([]);
  const draft = !replace && slot.suggestion;
  const question = draft || slot.question!;
  const checks = draft ? slot.suggestion_checks : slot;
  async function revise(value: Prompt) {
    if (disabled || hasMissing(value) || (!replace && !value.text.trim() && !value.refs.length)) return;
    const details = { note: value.text, refs: value.refs, ...(omitted.length ? { omit_rounds: omitted } : {}) };
    if (await session.action(replace ? "replace" : "revise", [slot], details)) close();
  }
  return <>
    <div className="wf-scroll">
      <div className="wf-editor qr-original">
        <div className="wf-line flex-wrap">
          <h3>第 {number} 题 · {replace ? "换一道" : draft ? "接着上一稿修改" : "原题"}</h3>
          {!replace && !!slot.revision_round && <span className="wf-meta">已改 {slot.revision_round} 轮</span>}
        </div>
        {replace && <p className="text-sm text-muted-foreground">
          保留题型、知识点、难度和整批要求。可调整下方的本题补充和引用，确认替换前会保留{slot.suggestion ? "当前修改稿和原题" : "原题"}。
        </p>}
        {checks && <QuestionNotices slot={checks} />}
        <QuestionView question={question} blocked={!!checks?.blocked_reason} disputed={checks?.ai_review?.status === "attention" && !slot.checked}
          meta={<>{[question.source?.difficulty, slot.topic].filter(Boolean).join(" · ")}<SlideLink question={question} />
            <Verification question={question} checks={checks} /></>} />
      </div>
    </div>
    <div className="qr-request">
      <div className="wf-editor">
        {!replace && <History slot={slot} omitted={omitted} toggle={round => {
          if (!disabled) omit(current => current.includes(round) ? current.filter(n => n !== round) : [...current, round]);
        }} />}
        <div className="relative">
          <PencilLine className="qr-pen" aria-hidden />
          <Composer label={replace ? "换题要求" : "修改要求"}
            hint={replace ? "本题补充，可留空。按 @ 引用资料" : draft ? "继续修改这一稿，按 @ 引用资料" : "想怎么改这道题？按 @ 引用资料"}
            value={prompt} change={setPrompt} limit={replace ? 500 : 1500} compact disabled={disabled} slot={slot}
            citation={citation} onCancel={close} onSend={revise} allowEmpty={replace}
            sendLabel={replace ? "生成新题" : "生成修改建议"} extra={!replace && <>
              {shortcuts(prompt.text).map(({ label, pressed, text }) =>
                <Button key={label} size="sm" variant="ghost" aria-pressed={pressed}
                  disabled={disabled || text.length > 1500} onClick={() => setPrompt({ ...prompt, text })}>
                  {label}
                </Button>)}
            </>} />
        </div>
      </div>
    </div>
  </>;
}

function RevisionLine({ row }: { row: DiffLine }) {
  const Text = row.code ? "code" : "span";
  const Revision = row.action === "delete" ? "del" : row.action === "insert" ? "ins" : "div";
  return <Revision className="qr-line" data-change={row.action} data-code={row.code}>
    <span className="qr-sign" aria-hidden>
      {row.action === "delete" ? "−" : row.action === "insert" ? "+" : ""}
    </span>
    {row.action !== "same" && <span className="sr-only">{row.action === "delete" ? "删除" : "新增"}</span>}
    {row.label && <span className="qr-label">{row.label}</span>}
    <Text className="qr-value">{row.parts?.map((part, i) => part.changed
      ? <mark key={i}>{part.text}</mark> : part.text) ?? row.text}</Text>
  </Revision>;
}

export function CompareSuggestion({ session, slot, number, edit }: {
  session: Pick<Workflow, "busy" | "action"> & Partial<Pick<Workflow, "suspend">>;
  slot: AuthoringSlot; number: number; edit?: (mode: "ai" | "replace") => void;
}) {
  const [result, showResult] = useState(false);
  const [original, compareOriginal] = useState(false);
  const [allFields, showAll] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  const { suggestion } = slot;
  const question = (!original && slot.previous_suggestion) || slot.question;
  const fields = useMemo(() => question && suggestion ? questionDiff(question, suggestion) : [], [question, suggestion]);
  if (!suggestion) return null;
  const comparing = !!question && !result;
  const rows = fields.flatMap(field => field.rows);
  const changed = fields.filter(field => field.rows.some(row => row.action !== "same"));
  const hidden = fields.filter(field => !changed.includes(field));
  const removed = rows.filter(row => row.action === "delete").length;
  const added = rows.filter(row => row.action === "insert").length;
  return <>
    <section className="wf-scroll" ref={panel}>
      <div className="wf-editor qr-results">
        <div className="wf-line qr-head">
          <h3>第 {number} 题 · {slot.replacement ? "新题" : "修改建议"}</h3>
          {!!slot.revision_round && <span className="wf-meta">第 {slot.revision_round} 轮</span>}
          <div className="wf-line ml-auto flex-wrap">
            {comparing && slot.previous_suggestion && <Button size="sm" variant="ghost" aria-controls={id}
              onClick={() => { compareOriginal(!original); if (panel.current) panel.current.scrollTop = 0; }}>
              {original ? "对比上一稿" : "对比原题"}
            </Button>}
            {question && <Button size="sm" variant="outline" aria-controls={id} onClick={() => {
              showResult(!result);
              if (panel.current) panel.current.scrollTop = 0;
            }}>
              {comparing ? <><Eye />显示结果</> : <><Diff />显示差异</>}
            </Button>}
          </div>
        </div>
        <ErrorNotice message={slot.error} />
        <History slot={slot} />
        <div id={id} role="region" aria-label={comparing ? "题目修改差异" : "修改后的题目"} className="qr-content">
          {slot.suggestion_checks && <QuestionNotices slot={slot.suggestion_checks} />}
          {comparing ? <div className="qr-diff">
            <div className="wf-line qr-overview">
              <QTypeTag kind={suggestion.kind === "python" ? String(suggestion.source?.coding_type ?? "design") : suggestion.kind} />
              <span className="wf-meta truncate">{slot.topic}</span>
              <SlideLink question={suggestion} />
              <Verification checks={slot.suggestion_checks} question={suggestion} />
              <span className="qr-legend">
                {removed + added ? <>
                  <span data-change="delete"><b aria-hidden>−</b> 删除 {removed} 行</span>
                  <span data-change="insert"><b aria-hidden>+</b> 新增 {added} 行</span>
                </> : "内容没有变化"}
              </span>
            </div>
            {slot.blocked_reason && <p className="my-2 text-sm text-muted-foreground">
              <strong className="mr-2">原题</strong>{slot.blocked_reason}
            </p>}
            {hidden.length > 0 && <button type="button" className="qr-unchanged"
              aria-expanded={allFields} onClick={() => showAll(!allFields)}>
              {allFields ? "收起未改内容" : "展开未改内容"}
              <span>{hidden.map(field => field.title).join("、")}</span>
            </button>}
            {(allFields ? fields : changed).map(({ title, rows }) => <section key={title} className="qr-field" aria-label={title}>
              <h4>{title}</h4>
              <div className="qr-lines">
                {rows.map((row, i) => <RevisionLine key={i} row={row} />)}
              </div>
            </section>)}
          </div> : <QuestionView question={suggestion} blocked={!!slot.suggestion_checks?.blocked_reason}
            disputed={slot.suggestion_checks?.ai_review?.status === "attention"}
            meta={<>{[suggestion.source?.difficulty, slot.topic].filter(Boolean).join(" · ")}
              <SlideLink question={suggestion} />
              <Verification question={suggestion} checks={slot.suggestion_checks} /></>} />}
        </div>
      </div>
    </section>
    <DialogFooter className="wf-footer qr-footer">
      {session.suspend && <Button variant="ghost" disabled={!!session.busy} className="mr-auto"
        onClick={() => session.suspend?.(true)}>暂存退出</Button>}
      {edit && !slot.replacement && <Button variant="ghost" disabled={!!session.busy} onClick={() => edit("replace")}>
        <RotateCcw />换一道
      </Button>}
      <Button variant="outline" disabled={!!session.busy} onClick={() => void session.action("discard", [slot])}>
        <X />{slot.has_held_draft ? "返回修改稿" : "保留原题"}
      </Button>
      {edit && <Button variant="outline" disabled={!!session.busy} onClick={() => edit("ai")}>
        <Sparkles />继续改题
      </Button>}
      <Button disabled={!!session.busy || !!slot.suggestion_checks?.blocked_reason} onClick={() => void session.action("accept", [slot])}>
        <Check />{slot.replacement ? "确认替换" : "采用修改"}
      </Button>
    </DialogFooter>
  </>;
}
