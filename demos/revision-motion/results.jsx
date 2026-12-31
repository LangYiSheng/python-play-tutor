import React, { useState } from "react";
import { ArrowRight, Check, ChevronDown, History, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { QTypeTag } from "@/features/assessments/studio-v2-shared";
import { Pager } from "./studio.jsx";

function Original({ part, field }) {
  const [open, setOpen] = useState(false);
  const code = field.name === "代码";
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className="rf-spot" aria-label={"查看" + field.name + "原文，" + part.after}>{part.after}</PopoverTrigger>
    <PopoverContent side="top" align="start" sideOffset={9} collisionPadding={14} className="rf-note">
      <PopoverTitle><History size={14} />{field.name}原文
        <button aria-label="关闭原文" onClick={() => setOpen(false)}><X size={15} /></button>
      </PopoverTitle>
      {code ? <pre>{part.before}</pre> : <p>{part.before}</p>}
    </PopoverContent>
  </Popover>;
}

function Words({ field, side, mode }) {
  return field.parts.map((part, i) => {
    if (typeof part === "string") return part;
    if (mode === "spots") return <Original key={i} part={part} field={field} />;
    if (mode === "rows") {
      return <mark className="rf-ink" key={i} data-side={side}>{part[side]}</mark>;
    }
    return part[side];
  });
}

function TextBlock({ field, side, mode }) {
  const words = <Words {...{field, side, mode}} />;
  const original = mode === "rows" && field.changed;
  if (field.name === "代码") {
    const lines = field.before.split("\n");
    const current = field.after.split("\n");
    // In the interleaved version shared lines appear only once.
    const from = lines.findIndex((text, i) => text !== current[i]);
    const until = lines.findLastIndex((text, i) => text !== current[i]);
    return <div className="rf-code">
      <header>python</header>
      <pre>{original ? <>
        {current.slice(0, from).map((line, i) => <div key={i}>{line}</div>)}
        <div data-side="before"><small>原</small>{lines.slice(from, until + 1).join("\n")}</div>
        <div data-side="after"><small>改</small>{current.slice(from, until + 1).join("\n")}</div>
        {current.slice(until + 1).map((line, i) => <div key={i}>{line}</div>)}
      </> : words}</pre>
    </div>;
  }
  return <div className={field.name === "题干" ? "rf-stem" : "rf-explain"}>
    {original && <div className="rf-previous"><small>原</small>
      <div><Words field={field} mode={mode} side="before" /></div></div>}
    <div className={original ? "rf-rewrite" : ""}>{original && <small>改</small>}<div>{words}</div></div>
  </div>;
}

function Item({ field, slot, side, mode }) {
  const key = slot.answer[side];
  const actual = slot.options.find(option => option.key === key);
  if (field.key) {
    const was = mode === "rows" && slot.answer.changed && slot.answer.before === field.key;
    return <div className="rf-choice" data-correct={field.key === key}>
      <b>{field.key}</b><TextBlock {...{ field, side, mode }} />
      {field.key === key && <Check size={15} aria-label="正确选项" />}
      {was && <small>原答案</small>}
    </div>;
  }
  if (field === slot.answer) return <div className="rf-key">
    <span>参考答案</span>
    {mode === "rows" && field.changed && <><s>{field.before}</s><ArrowRight size={13} /></>}
    <b><Words {...{field, side, mode}} /></b>
    {actual && actual[side].length < 18 && <strong>{actual[side]}</strong>}
  </div>;
  return <TextBlock {...{field, side, mode}} />;
}

function Comparison({ slot, mode }) {
  const [answer, reveal] = useState(true);
  const side = mode === "before" ? "before" : "after";
  function fieldRow(field) {
    return <div className="rf-row" key={field.name} data-field={field.name}>
      <Item {...{slot, field, mode, side}} />
    </div>;
  }
  return <div className="rf-document" data-mode={mode}>
    {fieldRow(slot.stem)}
    {slot.code && fieldRow(slot.code)}
    {slot.options.length > 0 && <div className="rf-choices">{slot.options.map(fieldRow)}</div>}
    <section className="rf-solution">
      <button className="rf-disclose" aria-expanded={answer} onClick={() => reveal(!answer)}>
        答案与解析<ChevronDown size={14} /></button>
      {answer && <>{fieldRow(slot.answer)}{fieldRow(slot.explanation)}</>}
    </section>
  </div>;
}

export function Results({ sample, selectSample, slot, view, setView, decision, instruction }) {
  const mode = decision || view;
  const { answer, q } = slot;
  return <section className="wf-scroll rf-result">
    <div className="wf-editor rf-result-paper">
      <div className="rf-result-head">
        <Pager {...{sample, selectSample}} />
        {!decision ? <div className="rm-states" role="group" aria-label="显示内容">
          {[["rows", "对照"], ["spots", "改后"]].map(([v, name]) =>
            <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{name}</button>)}
        </div> : <strong className="rf-decision"><Check size={15} />{decision === "after" ? "已采用修改" : "已保留原题"}</strong>}
      </div>
      <div className="rf-result-meta">
        <QTypeTag kind={q.kind} /><span>顺序结构执行流程</span>
        <span className="rm-link">课件第 {q.page} 页</span>
      </div>
      {!decision && <>
        {instruction}
        <div className="rf-summary">
          {view === "rows" ? <><span>改动</span><b>{slot.changes.map(f => f.name).join("、")}</b></> :
            <span className="rf-tip">点蓝色文字看原文</span>}
          <span className="rf-answer-change" data-changed={answer.changed}>
            {answer.changed && view === "spots" ? <>新答案 <b>{answer.after}</b></> : answer.changed ? <>答案 <s>{answer.before}</s><ArrowRight size={13} aria-label="改为" />
              <b>{answer.after}</b></> : <>答案不变 · {answer.after}</>}
          </span>
        </div>
      </>}
      <Comparison {...{slot, mode}} />
    </div>
  </section>;
}
