import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Check, ChevronDown, History, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { QuestionInlineMarkdown } from "@/features/questions/question-markdown";
import type { AuthoringQuestion } from "@/lib/authoring-api";
import { choiceKey, questionDiff } from "./question-diff";
import type { DiffLine } from "./revision-diff";

type Field = ReturnType<typeof questionDiff>[number];
type Run = { same: boolean; before: DiffLine[]; after: DiffLine[] };
type Block = { code: boolean; runs: Run[] };

function blocks(rows: DiffLine[]) {
  const result: Block[] = [];
  for (const row of rows) {
    let block = result.at(-1);
    if (!block || row.code !== block.code) {
      block = { code: row.code, runs: [] };
      result.push(block);
    }
    const same = row.action === "same";
    let run = block.runs.at(-1);
    if (!run || same !== run.same) {
      run = { same, before: [], after: [] };
      block.runs.push(run);
    }
    if (row.action !== "insert") run.before.push(row);
    if (row.action !== "delete") run.after.push(row);
  }
  // A short line move (e.g. read the input before calculating) reads more
  // naturally as one reordered fragment, keeping the full original on click.
  for (const { runs } of result) {
    for (let i = runs.length - 3; i >= 0; i--) {
      const [a, shared, b] = runs.slice(i, i + 3);
      if (!shared.same || shared.after.length > 3) continue;
      const removed = !a.after.length ? a.before : !b.after.length ? b.before : [];
      const added = !b.before.length ? b.after : !a.before.length ? a.after : [];
      if (!removed.length || removed.length !== added.length || removed.some((r, k) => r.text !== added[k].text)) continue;
      runs.splice(i, 3, {
        same: false, before: [...a.before, ...shared.before, ...b.before],
        after: [...a.after, ...shared.after, ...b.after],
      });
    }
  }
  return result;
}

function Original({ title, code, value, children }: {
  title: string; code?: boolean; value: string; children: ReactNode;
}) {
  const [open, set] = useState(false);
  const label = title + "原文";
  return <Popover open={open} onOpenChange={set}>
    <PopoverTrigger className="qr-peek" aria-label={"查看" + label}>{children}</PopoverTrigger>
    <PopoverContent side="top" align="start" sideOffset={8} className="qr-popover">
      <div className="wf-line">
        <History size={14} aria-hidden />
        <PopoverTitle>{label}</PopoverTitle>
        <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label="关闭原文" onClick={() => set(false)}><X /></Button>
      </div>
      {value ? code ? <pre><code>{value}</code></pre> : <div>{value}</div> : <p>此处为新增内容。</p>}
    </PopoverContent>
  </Popover>;
}

function value(row: DiffLine, marked: boolean, markdown: boolean) {
  if (!row.text) return <br />;
  const text = markdown && !row.code && /\*\*|\x60/.test(row.text)
    ? <QuestionInlineMarkdown text={row.text} /> : row.text;
  if (!marked) return text;
  if (typeof text !== "string" || !row.parts) return <mark>{text}</mark>;
  return row.parts.map((p, i) => p.changed ? <mark key={i}>{p.text}</mark> : p.text);
}

function Passage({ rows, title, result, markdown }: { rows: DiffLine[]; title: string; result: boolean; markdown: boolean }) {
  return blocks(rows).map(({ code, runs }, i) => {
    const name = code && (title === "题干" || title === "解析") ? "代码" : title;
    const Text = code ? "code" : "span";
    return <div className={code ? "qr-code" : "qr-paragraph"} key={i}>
      {code && title === "题干" && <div className="qr-lang">python</div>}
      {runs.map(({ same, before, after }, k) => {
        if (!same && result) {
          return <div key={k} data-change="revised" className="qr-row">
            <Original title={name} code={code} value={before.map(r => r.text).join("\n")}>
              {after.length ? after.map((r, j) =>
                <Text className="qr-value" key={j}>{value(r, true, markdown)}</Text>) :
                <span className="qr-deleted">查看删去的{before.length}行</span>}
            </Original>
          </div>;
        }
        function lineSet(items: DiffLine[], kind: DiffLine["action"]) {
          if (!items.length) return null;
          const Row = kind === "same" ? "div" : kind === "delete" ? "del" : "ins";
          return <Row className="qr-row" data-change={kind}>
            {kind !== "same" && <span className="qr-side">{kind === "delete" ? "原" : "改"}</span>}
            {items.map((r, j) => <Text className="qr-value" key={j}>{value(r, !same, markdown)}</Text>)}
          </Row>;
        }
        return <Fragment key={k}>
          {same ? lineSet(after, "same") : <>{lineSet(before, "delete")}{lineSet(after, "insert")}</>}
        </Fragment>;
      })}
    </div>;
  });
}

function changedParts(fields: Field[]) {
  const parts = new Set<string>();
  for (const { title, rows } of fields) {
    for (const row of rows) {
      if (row.action === "same") continue;
      parts.add(title === "题干" && row.code ? "代码" : title === "参考答案" ? "答案" : title);
    }
  }
  return [...parts];
}

function ChoiceAnswer({ field, letters, result, uncertain }: {
  field: Field; letters: string[]; result: boolean; uncertain: boolean;
}) {
  const old = field.rows.filter(r => r.action !== "insert").map(r => r.text).join("、");
  const latest = field.rows.filter(r => r.action !== "delete").map(r => r.text);
  const changed = field.rows.some(r => r.action !== "same");
  const value = <>{latest.map((text, i) => {
    const key = text.match(/^([A-Z])(?: · |$)/)?.[1] ?? letters[i];
    const label = text.startsWith(key + " · ") ? text.slice(4) : text === key ? "" : text;
    return <span key={i} className="qr-key-value">
      <b>{key}</b>{label && <> · {label}</>}
    </span>;
  })}</>;
  return <section className="qr-choice-answer" aria-label="参考答案" data-uncertain={uncertain}>
    <span>{uncertain ? "原标答案" : "参考答案"}</span>
    {!changed ? value : result ? <Original title="参考答案" value={old}>{value}</Original> : <>
      {old && <><del>{old}</del><ArrowRight size={13} aria-label="改为" /></>}
      <ins>{value}</ins>
    </>}
  </section>;
}

export function RevisionDocument({ before, after, result, uncertain }: {
  before: AuthoringQuestion; after: AuthoringQuestion; result: boolean; uncertain: boolean;
}) {
  const [reveal, setReveal] = useState(true);
  const fields = useMemo(() => questionDiff(before, after), [before, after]);
  const changes = changedParts(fields);
  const oldKey = choiceKey(before), newKey = choiceKey(after);
  const oldAnswer = oldKey.join("、"), newAnswer = newKey.join("、");
  const changedKey = oldAnswer !== newAnswer;
  const solution = ["参考答案", "解析", "标准程序"];
  function section(field: Field) {
    const { title, groups } = field;
    if (title === "参考答案" && newKey.length && field.rows.filter(r => r.action !== "delete").length === newKey.length) {
      return <ChoiceAnswer key={title} field={field} letters={newKey} result={result} uncertain={uncertain} />;
    }
    const choices = title === "选项";
    const markdown = ["题干", "解析", "提示"].includes(title);
    return <section key={title} className="qr-section" aria-label={title} data-field={title}>
      {!["题干", "选项", "解析", "参考答案"].includes(title) && <h4>{title}</h4>}
      {groups.map(({ label, rows }) => {
        const correct = choices && reveal && !uncertain && newKey.includes(label);
        const previous = choices && reveal && !result && oldKey.includes(label) && !newKey.includes(label);
        return <div className={choices ? "qr-option" : "qr-part"} key={label} data-correct={correct || undefined}>
          {label && <span className="qr-label">{label}</span>}
          <div className="qr-lines">
            <Passage rows={rows} title={choices ? "选项 " + label : title} result={result} markdown={markdown} />
          </div>
          {correct && <Check aria-label="正确选项" size={16} />}
          {previous && <small>原答案</small>}
        </div>;
      })}
    </section>;
  }
  return <div className="qr-document" data-mode={result ? "result" : "compare"}>
    <div className="qr-overview">
      {!changes.length ? <span>内容没有变化</span> : result
        ? <span>点蓝色文字看原文</span>
        : <span>改动 <strong>{changes.join("、")}</strong></span>}
      {reveal && newAnswer && <span className="qr-key">
        {uncertain ? "原标答案" : result ? "新答案" : changedKey ? "答案" : "答案不变"}
        {!result && changedKey && oldAnswer && <><s>{oldAnswer}</s><ArrowRight size={13} aria-label="改为" /></>}
        <b>{newAnswer}</b>
      </span>}
    </div>
    {fields.filter(f => !solution.includes(f.title)).map(section)}
    {fields.some(f => solution.includes(f.title)) && <section className="qr-answer">
      <Button size="sm" variant="ghost" className="-ml-2.5" aria-expanded={reveal} onClick={() => setReveal(!reveal)}>
        {uncertain ? "原标答案与解析" : "答案与解析"}<ChevronDown className={reveal ? "rotate-180" : ""} />
      </Button>
      {reveal && fields.filter(f => solution.includes(f.title)).map(section)}
    </section>}
  </div>;
}
