import type { CompareKeyV2, OrderKeyV2 } from "@/features/questions/casebook";
import { QuestionMarkdown } from "@/features/questions/question-markdown";
import type { AuthoringQuestion } from "@/lib/authoring-api";
import {
  displayProbe, displayReturn, goalText, inputHint, orderedStatements, orderSource,
  type InputReceipt, type Probe, type StructuredV2,
} from "../../../../shared/structuredQuestions";
import { promptMarkdown } from "./question-markdown";

/** Only separate explicit headings. Never split a code block or infer constraints. */
export function ProgramPrompt({ text }: { text: string }) {
  const markdown = promptMarkdown(text);
  const parts = markdown.split(/^(输入格式|输出格式|输入|输出|数据范围|边界约定|注意)[:：]/m);
  const fields: { title: string; value: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    fields.push({ title: parts[i], value: parts[i + 1].trim() });
  }
  if (markdown.includes("~~~") || markdown.includes("```") || !parts[0].trim() ||
    !fields.some(f => f.title.startsWith("输入")) || !fields.some(f => f.title.startsWith("输出")) ||
    fields.some(f => !f.value)) {
    return <QuestionMarkdown content={markdown} className="text-sm leading-relaxed" />;
  }
  return <>
    <QuestionMarkdown content={parts[0].trim()} className="text-base font-medium" />
    <dl className="wf-program-fields">
      {fields.map(({ title, value }, i) => <div key={i}>
        <dt>{title}</dt>
        <dd><QuestionMarkdown content={value} compact /></dd>
      </div>)}
    </dl>
  </>;
}

export function Samples({ rows }: { rows: AuthoringQuestion["samples"] }) {
  if (!rows?.length) return null;
  return <table className="wf-examples">
    <thead><tr><th scope="col">样例</th><th scope="col">输入</th><th scope="col">预期输出</th></tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>
      <th scope="row">{i + 1}</th>
      <td>{row.input || "（无输入）"}</td><td>{row.expected_output ?? row.output}</td>
    </tr>)}</tbody>
  </table>;
}

export function ProgramTask({ data }: { data: StructuredV2 }) {
  const hint = data.input.type === "stdin" ? "标准输入输出" : inputHint(data.input);
  const task = "blocks" in data ? (data.can_indent ? "排列代码并调整缩进" : "排列代码") :
    "programs" in data ? "选择正确程序，给出一组反例" : goalText(data.goal);
  return <section className="wf-program">
    <div className="wf-program-rule">
      <strong>{task}</strong>
      <span>{"parameter" in data && data.parameter && <><code>{data.parameter}</code> · </>}{hint}</span>
    </div>
    {"blocks" in data ? <>
      {data.layout === "body" && (data.setup !== undefined ?
        <>{data.setup && <pre>{data.setup}</pre>}<small>把结果存入 <code>result</code></small></> :
        <pre>def solve({data.parameter}):</pre>)}
      <ol className="wf-scramble">{data.blocks.map((block, i) => <li key={block.id}>
        <span>{i + 1}</span><code>{block.code}</code>
      </li>)}</ol>
      <Samples rows={data.tests.map(row => data.input.type === "stdin"
        ? { input: String(row.input), output: String(row.expected) }
        : { input: displayProbe(row.input, data.input), output: displayReturn(row.expected) })} />
    </> : "programs" in data ? <>
      {data.setup && <div><small>两段程序共用</small><pre>{data.setup}</pre></div>}
      <div className="wf-pair">{(["A", "B"] as const).map(id =>
        <div key={id}><small>程序 {id}</small><pre>{data.programs[id]}</pre></div>)}</div>
    </> : <pre>{[data.setup, data.code].filter(Boolean).join("\n")}</pre>}
  </section>;
}

export function ProgramAnswer({ data, answer }: { data: StructuredV2; answer: unknown }) {
  if (!answer) return null;
  if ("blocks" in data) {
    const { reference_order: ids, reference_indents: indent } = answer as OrderKeyV2;
    if (!ids?.length) return null;
    return <>
      <strong>一种排法 {ids.map(id => data.blocks.findIndex(b => b.id === id) + 1).join(" → ")}</strong>
      <pre>{"setup" in data
        ? [data.setup, orderedStatements(data, ids, indent)].filter(Boolean).join("\n")
        : orderSource(data, ids, indent)}</pre>
    </>;
  }
  if ("programs" in data) {
    const { program, example } = answer as CompareKeyV2;
    return <>
      <strong>程序 {program}</strong>
      {example && <div className="wf-line flex-wrap">
        <span>反例 <code>{displayProbe(example.input, data.input)}</code></span>
        {example.A !== undefined && example.B !== undefined &&
          <span>程序 A 得到 {displayReturn(example.A)}，程序 B 得到 {displayReturn(example.B)}</span>}
      </div>}
    </>;
  }
  const { witness, observed } = answer as { witness: Probe; observed?: InputReceipt["observation"] };
  return <>
    <div className="wf-line flex-wrap">
      {witness !== undefined && <strong>参考输入 <code>{displayProbe(witness, data.input)}</code></strong>}
      {observed && <span>{"actual" in observed ? "运行结果 " + displayReturn(observed.actual) : "触发 " + observed.error_type}</span>}
      {observed?.reference !== undefined && <span>正确结果 {displayReturn(observed.reference)}</span>}
    </div>
    {data.goal.type === "bug" && <><strong>标准程序</strong><pre>{data.goal.reference}</pre></>}
  </>;
}
